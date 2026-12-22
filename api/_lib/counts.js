// The event counts that the score formula needs, read from TrimStats.
//
// The browser sends the events (apps/web/src/feed/analytics.ts). The names and
// the properties there are a contract with this file. Change the two together.
import { MINUTE_MARKS, ROUND_MARKS } from './scoring.js';
import { eventCounts } from './trimstats.js';

/** The scores come from the events of this many days, with today. */
export const WINDOW_DAYS = 14;

/** The feed scores need these events. */
const FEED_EVENTS = ['impression', 'start', 'gameover', 'replay', 'like'];
/** The report also has the numbers of the blueprint, which need these. */
const REPORT_EVENTS = ['skip', 'session', 'time'];

/** A UTC day as 2026-12-22. `offset` 1 is yesterday. */
export function dayStamp(offset = 0, now = Date.now()) {
  return new Date(now - offset * 86400000).toISOString().slice(0, 10);
}

/**
 * @param {{ key: string, site: string }} conn From `connection()` in trimstats.js.
 * @param {string[]} slugs The games of the catalog. A game name that is not in this list counts nothing.
 * @param {{ report?: boolean, now?: number }} [options] With `report`, the answer also has the counts that only the report uses.
 * @returns {Promise<{ games: Record<string, Record<string, number>>, site: Record<string, number> }>}
 *   Counts by game, and counts for the whole site, with the names that scoring.js uses.
 */
export async function readCounts(conn, slugs, { report = false, now = Date.now() } = {}) {
  const names = report ? [...FEED_EVENTS, ...REPORT_EVENTS] : FEED_EVENTS;
  const from = dayStamp(WINDOW_DAYS - 1, now);
  const to = dayStamp(0, now);
  const answers = await Promise.all(names.map((name) => eventCounts(conn, name, from, to)));
  /** One property of one event. Undefined if no event carried it. */
  const prop = (event, key) => answers[names.indexOf(event)]?.get(key);

  const games = Object.fromEntries(slugs.map((slug) => [slug, {}]));
  // TrimStats gives the 25 most frequent values of a property. With more games
  // than that, a game can be absent from a list: its count is then small and not
  // known, and it reads as zero here. `partial` marks the game, and the quality
  // gate waits for it: a count that is too low must not remove a game from the feed.
  const partial = new Set();
  const byGame = (field, counts) => {
    for (const slug of slugs) {
      const n = counts?.values.get(slug);
      if (n) games[slug][field] = n;
      else if (counts && !counts.complete) partial.add(slug);
    }
  };
  byGame('imp', prop('impression', 'game'));
  byGame('start', prop('start', 'game'));
  byGame('over', prop('gameover', 'game'));
  // A `gameover` event names its game one more time for each mark that the round reached.
  for (const mark of ROUND_MARKS) byGame(`rt${mark}`, prop('gameover', `lasted_${mark}s`));
  byGame('replay', prop('replay', 'game'));
  byGame('like', prop('like', 'game'));
  if (report) {
    byGame('skip', prop('skip', 'game'));
    // A fast skip names its game in `fast_game`.
    byGame('skipfast', prop('skip', 'fast_game'));
  }
  for (const slug of partial) games[slug].partial = 1;
  if (partial.size) console.warn(`counts: TrimStats left these games out of a list, so some of their counts are too low: ${[...partial].join(', ')}`);

  const valueOf = (counts, value) => counts?.values.get(String(value)) ?? 0;
  const sum = (field) => slugs.reduce((total, slug) => total + (games[slug][field] ?? 0), 0);
  // The site counts are for the report. `imp` is the sum of the games. The counts
  // by slot and by session are for all events, also those with a made-up game name:
  // TrimStats counts the values of one property at a time.
  const site = {
    imp: sum('imp'),
    // The first card of a visit is slot 1.
    imp1: valueOf(prop('impression', 'slot'), 1),
    start1: valueOf(prop('start', 'slot'), 1),
  };
  // "This tab reached its nth game."
  for (let n = 1; n <= 30; n++) site[`gs${n}`] = valueOf(prop('start', 'nth'), n);
  if (report) {
    site.skipfast = sum('skipfast');
    // "This tab passed m minutes on the screen."
    for (const m of MINUTE_MARKS) site[`sm${m}`] = valueOf(prop('time', 'minute'), m);
    // One `session` event for each new tab. It always carries `days_since_first`.
    const sinceFirst = prop('session', 'days_since_first');
    site.sessions = sinceFirst?.events ?? 0;
    site.dsf1 = valueOf(sinceFirst, 1);
  }
  return { games, site };
}
