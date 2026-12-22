// Event counts. Each event goes to TrimStats, the analytics service of the site,
// as a custom event: a name and a few properties. A property is the game, a
// state or a range. Nothing that a visitor typed is in an event. TrimStats adds
// the page address and its own random visitor ID: the privacy page says so.
//
// The names and the properties are a contract with api/_lib/counts.js, which
// reads the counts for the feed scores. Change the two files together.
import { daysSinceFirst, state } from './store';

export type CardState = 'loading' | 'preview' | 'playing' | 'paused' | 'over';
export type NextMethod = 'swipe' | 'button' | 'key' | 'wheel' | 'link';

type Event =
  | { t: 'impression'; g: string; slot: number }
  | { t: 'start'; g: string; slot: number; dt: number }
  | { t: 'gameover'; g: string; rt: number; sb: number }
  | { t: 'replay'; g: string }
  | { t: 'skip'; g: string; toc: number; st: CardState }
  | { t: 'next'; m: NextMethod }
  | { t: 'like'; g: string }
  | { t: 'share'; g: string }
  | { t: 'ad'; k: 'interstitial' | 'rewarded'; r: 'shown' | 'nofill' };

type Props = Record<string, string | number | boolean>;

declare global {
  interface Window {
    /** TrimStats. The tag in Analytics.astro makes it, in production builds only, so `npm run dev` sends nothing. */
    trimstats?: (command: 'event', name: string, props?: Props) => void;
  }
}

function send(name: string, props?: Props): void {
  try {
    window.trimstats?.('event', name, props);
  } catch {
    /* an analytics error must not stop the feed */
  }
}

/**
 * A time as a range of seconds, such as "3-10s". TrimStats lists the values of
 * a property, so a range is easier to read there than a number.
 */
function secondsRange(ms: number, edges: readonly number[]): string {
  let from = 0;
  for (const to of edges) {
    if (ms < to * 1000) return from === 0 ? `<${to}s` : `${from}-${to}s`;
    from = to;
  }
  return `${from}s+`;
}

/**
 * Round time. TrimStats counts the values of one property at a time, so it
 * cannot count "rounds of this game in this time range". A `gameover` event
 * names its game one more time for each of these seconds that the round lasted,
 * and the median round time of a game comes from those counts.
 * The same list is in api/_lib/scoring.js.
 */
const ROUND_MARKS = [5, 10, 15, 20, 30, 45, 60, 90];

/** Rounds started since the page loaded. "Games in a session" comes from the counts of this number. */
let started = 0;

export function track(e: Event): void {
  switch (e.t) {
    case 'impression':
      send('impression', { game: e.g, slot: e.slot });
      break;
    case 'start':
      started++;
      send('start', { game: e.g, slot: e.slot, nth: Math.min(started, 30), wait: secondsRange(e.dt, [1, 3, 10]) });
      break;
    case 'gameover': {
      const props: Props = { game: e.g, score_band: e.sb };
      for (const mark of ROUND_MARKS) if (e.rt >= mark) props[`lasted_${mark}s`] = e.g;
      send('gameover', props);
      break;
    }
    case 'skip': {
      const props: Props = { game: e.g, state: e.st, on_card: secondsRange(e.toc, [3, 10, 30]) };
      // Left in less than 3 seconds and never played. The game name is the value, to count fast skips by game.
      if (e.toc < 3000 && (e.st === 'preview' || e.st === 'loading')) props.fast_game = e.g;
      send('skip', props);
      break;
    }
    case 'replay':
    case 'like':
    case 'share':
      send(e.t, { game: e.g });
      break;
    case 'next':
      send('next', { method: e.m });
      break;
    case 'ad':
      send('ad', { kind: e.k, result: e.r });
      break;
  }
}

/** Scores leave the browser as a band, not as a number. */
export function scoreBand(score: number): number {
  const edges = [1, 5, 10, 20, 50, 100, 250];
  let band = 0;
  while (band < edges.length && score >= edges[band]!) band++;
  return band;
}

// One time for each new tab: a `session` event with two ranges that show if
// people return. How old the first visit of this visitor is, and on how many
// different days they came.
try {
  if (!sessionStorage.getItem('tc:tab')) {
    sessionStorage.setItem('tc:tab', '1');
    const since = Math.max(0, daysSinceFirst());
    const days = Math.max(1, state.days);
    send('session', {
      days_since_first: since <= 1 ? String(since) : since <= 7 ? '2-7' : since <= 30 ? '8-30' : '31+',
      visit_days: days <= 2 ? String(days) : days <= 7 ? '3-7' : '8+',
    });
  }
} catch {
  /* no storage: the session is not counted */
}

// Session time: the tab sends a `time` event one time when it passes each of
// these minutes on the screen. The median session time comes from the counts
// of the tabs that reached each mark. The same list is in api/_lib/scoring.js.
const MINUTE_MARKS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30];
let onScreenMs = 0;
let lastMark = 0;
let visibleSince = document.visibilityState === 'visible' ? performance.now() : -1;
try {
  const saved = JSON.parse(sessionStorage.getItem('tc:time') ?? 'null') as { ms: number; mark: number } | null;
  if (saved && Number.isFinite(saved.ms) && Number.isFinite(saved.mark)) {
    onScreenMs = saved.ms;
    lastMark = saved.mark;
  }
} catch {
  /* no storage */
}

function clock(): void {
  const now = performance.now();
  if (visibleSince >= 0) onScreenMs += now - visibleSince;
  visibleSince = document.visibilityState === 'visible' ? now : -1;
  for (const m of MINUTE_MARKS) {
    if (m > lastMark && onScreenMs >= m * 60_000) {
      lastMark = m;
      send('time', { minute: m });
    }
  }
  try {
    sessionStorage.setItem('tc:time', JSON.stringify({ ms: Math.round(onScreenMs), mark: lastMark }));
  } catch {
    /* no storage */
  }
}
window.setInterval(clock, 15_000);
document.addEventListener('visibilitychange', clock);
window.addEventListener('pagehide', clock);
