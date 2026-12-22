// The feed order. The server gives each game a score one time each day; the
// browser makes the order for this visitor from that score and local history.
// There is no server call for a swipe.
import type { FeedGame } from '../data/catalog';
import { skippedLately, state } from './store';

/** Scores from /feed.json, which the daily job writes. */
export interface Scores {
  generatedAt: string | null;
  /** `out` is true for a game that failed the quality gate: it has a page, and the feed does not show it. */
  games: Record<string, { score: number; startRate: number; plays: number; out?: boolean }>;
}

const CACHE = 'tc:feed';
const CACHE_AGE = 6 * 3_600_000;
/** A game with fewer plays than this is new and gets a share of the slots. */
const NEW_PLAYS = 500;
/** A liked game comes back after this number of other games. */
const LIKED_GAP = 20;
/** The quality gate does not make the feed smaller than this. */
const MIN_FEED = 6;

let scores: Scores = { generatedAt: null, games: {} };
let fetchedAt = 0;

try {
  const raw = localStorage.getItem(CACHE);
  if (raw) {
    const cached = JSON.parse(raw) as { t: number; data: Scores };
    scores = cached.data;
    fetchedAt = cached.t;
  }
} catch {
  /* no cache */
}

/** Get new scores in the background. The order of the current session does not wait for them. */
export function refreshScores(): void {
  if (Date.now() - fetchedAt < CACHE_AGE) return;
  fetch('/feed.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data: Scores | null) => {
      if (!data || typeof data.games !== 'object') return;
      scores = data;
      fetchedAt = Date.now();
      try {
        localStorage.setItem(CACHE, JSON.stringify({ t: fetchedAt, data }));
      } catch {
        /* no storage */
      }
    })
    .catch(() => {
      /* offline: keep the old scores */
    });
}

const scoreOf = (g: FeedGame): number => scores.games[g.slug]?.score ?? g.prior;
const startRateOf = (g: FeedGame): number => scores.games[g.slug]?.startRate ?? g.prior;
const isNew = (g: FeedGame): boolean => {
  const s = scores.games[g.slug];
  // With no data at all, no game is "new": there is nothing to learn the difference from.
  return s !== undefined && s.plays < NEW_PLAYS;
};

export class FeedOrder {
  /** Slugs by slot, from slot 0. */
  readonly seq: string[] = [];
  private readonly games: FeedGame[];
  private readonly bySlug: Map<string, FeedGame>;
  private readonly top: FeedGame[];
  /** Games from earlier visits, so the first slots of a new visit are not a repeat of the last ones. */
  private readonly before: string[];

  constructor(all: FeedGame[], first: string) {
    // The quality gate: after 500 plays, a game with short rounds or few replays leaves the feed.
    const passed = all.filter((g) => scores.games[g.slug]?.out !== true);
    const games = passed.length >= Math.min(MIN_FEED, all.length) ? passed : all;
    this.games = games;
    // All games, so that a link to a game outside the feed still works.
    this.bySlug = new Map(all.map((g) => [g.slug, g]));
    this.top = [...games].sort((a, b) => startRateOf(b) - startRateOf(a));
    this.before = state.seen.slice(-LIKED_GAP);
    this.seq.push(first);
  }

  /** Slug for a slot. Makes the order up to that slot if it does not exist yet. */
  at(slot: number): string {
    while (this.seq.length <= slot) this.seq.push(this.pick());
    return this.seq[slot]!;
  }

  /** Put a game in the next slot, for a jump from a link or the search. */
  insertAfter(slot: number, slug: string): void {
    this.seq.length = slot + 1;
    this.seq.push(slug);
  }

  /** Number of other games shown since this one. Infinity if it was never shown. */
  private gap(slug: string): number {
    const history = this.before.concat(this.seq);
    const last = history.lastIndexOf(slug);
    return last < 0 ? Infinity : history.length - 1 - last;
  }

  private pick(): string {
    const slot = this.seq.length;
    const prev = this.bySlug.get(this.seq[slot - 1] ?? '');
    const n = this.games.length;
    // Do not repeat a game until this number of other games passed.
    const rest = Math.min(8, Math.max(0, n - 2));

    const fits = (g: FeedGame, rule: { type: boolean; skip: boolean; gap: boolean }): boolean =>
      (!rule.gap || this.gap(g.slug) >= rest) &&
      (!rule.skip || !skippedLately(g.slug)) &&
      (!rule.type || !prev || g.category !== prev.category);

    // Rule 2: two games of the same type do not come one after the other.
    // Rule 4: a game skipped in less than 3 seconds does not return for 7 days.
    // Each step drops one rule, so a small catalog never leaves a slot empty.
    const pool = (filter: (g: FeedGame) => boolean = () => true, gap = true): FeedGame[] => {
      for (const [type, skip] of [[true, true], [false, true], [false, false]] as const) {
        const list = this.games.filter((g) => filter(g) && fits(g, { type, skip, gap }));
        if (list.length) return list;
      }
      return [];
    };

    // Rule 1: slots 1 to 3 hold the three games with the highest start rate.
    if (slot < 3) {
      const list = pool(
        (g) => this.top.indexOf(g) < 3 && !this.seq.includes(g.slug) && !skippedLately(g.slug),
        false,
      );
      if (list.length) return list.sort((a, b) => startRateOf(b) - startRateOf(a))[0]!.slug;
    }

    // Rule 5: a liked game returns after 20 other games.
    const wait = Math.min(LIKED_GAP, n - 1);
    const due = pool((g) => {
      const gap = this.gap(g.slug);
      return state.liked[g.slug] !== undefined && gap !== Infinity && gap >= wait;
    });
    if (due.length) return due.sort((a, b) => this.gap(b.slug) - this.gap(a.slug))[0]!.slug;

    // Rule 3: one slot in each five holds a new game, so that new games get data.
    if (slot % 5 === 4) {
      const fresh = pool(isNew);
      if (fresh.length) return weighted(fresh).slug;
    }

    // Rule 6: all other slots are a weighted random selection by score.
    const list = pool();
    if (list.length) return weighted(list).slug;
    // A catalog of one or two games.
    return (this.games.find((g) => g.slug !== prev?.slug) ?? this.games[0]!).slug;
  }
}

function weighted(list: FeedGame[]): FeedGame {
  const weights = list.map((g) => Math.max(0.05, scoreOf(g)));
  let r = Math.random() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) {
    r -= weights[i]!;
    if (r <= 0) return list[i]!;
  }
  return list[list.length - 1]!;
}
