// Ads are off at launch. This file holds the rules, so that turning ads on
// later is one provider and one flag, and the rules are already tested.
//
// The limits are Thumbcade decisions and are more strict than the Google
// policy for H5 games:
//   - no ad before the visitor played 3 games
//   - one interstitial for each 6 games at most
//   - 120 seconds minimum between two ads
//   - never during a round: the feed asks only at the swipe between two games
import { track } from './analytics';

export interface AdProvider {
  /** Show a full-screen ad. Resolves with true if an ad was shown. */
  interstitial(): Promise<boolean>;
}

const MIN_GAMES_FIRST = 3;
const GAMES_BETWEEN = 6;
const SECONDS_BETWEEN = 120;

let provider: AdProvider | null = null;
let gamesPlayed = 0;
let gamesAtLastAd = 0;
let lastAdAt = 0;

/** Connect an ad network. Until this is called, no ad ever shows. */
export function setAdProvider(p: AdProvider): void {
  provider = p;
}

export function countGamePlayed(): void {
  gamesPlayed++;
}

/**
 * The feed calls this at the swipe from one game to the next. `pause` and
 * `resume` stop and restart the games around the ad.
 */
export async function adBreak(pause: () => void, resume: () => void): Promise<void> {
  if (!provider) return;
  if (gamesPlayed < MIN_GAMES_FIRST) return;
  if (gamesPlayed - gamesAtLastAd < GAMES_BETWEEN && gamesAtLastAd > 0) return;
  if (lastAdAt && (Date.now() - lastAdAt) / 1000 < SECONDS_BETWEEN) return;
  pause();
  let shown = false;
  try {
    shown = await provider.interstitial();
  } catch {
    shown = false;
  }
  if (shown) {
    gamesAtLastAd = gamesPlayed;
    lastAdAt = Date.now();
  }
  track({ t: 'ad', k: 'interstitial', r: shown ? 'shown' : 'nofill' });
  resume();
}
