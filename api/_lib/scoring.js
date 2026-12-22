// The game score, from event counts. No I/O in this file, so it is easy to test.
//
//   score = 0.4 * start rate + 0.3 * play time + 0.2 * replay rate + 0.1 * like rate
//
// Start rate is the share of previews that become a round. Play time is the
// median round time as a value from 0 to 1, with a limit at 90 seconds.

/**
 * Round time is counted at these seconds: `rt20` is the number of rounds that
 * lasted 20 seconds or more. The same list is in apps/web/src/feed/analytics.ts.
 */
export const ROUND_MARKS = [5, 10, 15, 20, 30, 45, 60, 90];
export const PLAY_TIME_LIMIT = 90;

/** A game needs this many plays before the quality gate judges it. */
export const GATE_PLAYS = 500;
export const GATE_MEDIAN_SECONDS = 20;
export const GATE_REPLAY_RATE = 0.25;

/** With few impressions the score leans on the editor's estimate. This is the number of impressions that count as much as that estimate. */
const PRIOR_WEIGHT = 40;

/**
 * Median round time in seconds, from `over` (all rounds) and the counts of the
 * rounds that reached each mark. Null if there are no rounds.
 */
export function medianRoundTime(counts) {
  const total = counts.over ?? 0;
  if (total <= 0) return null;
  const half = total / 2;
  // `above` rounds lasted `from` seconds or more. It is always more than half here.
  let from = 0;
  let above = total;
  for (const mark of ROUND_MARKS) {
    const reached = Math.min(above, counts[`rt${mark}`] ?? 0);
    if (reached <= half) {
      // The median is between the two marks. Place it there in proportion.
      return from + ((above - half) / (above - reached)) * (mark - from);
    }
    from = mark;
    above = reached;
  }
  return PLAY_TIME_LIMIT;
}

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const round = (v, digits = 4) => Number(v.toFixed(digits));

/**
 * @param {Record<string, number>} c Counts for one game, added over the days of the window.
 * @param {number} prior The editor's estimate, 0 to 1.
 */
export function scoreGame(c, prior = 0.5) {
  const imp = c.imp ?? 0;
  const start = c.start ?? 0;
  const over = c.over ?? 0;
  const replay = c.replay ?? 0;
  const like = c.like ?? 0;
  const median = medianRoundTime(c);

  const seen = {
    startRate: imp > 0 ? clamp01(start / imp) : null,
    playTime: median !== null ? clamp01(median / PLAY_TIME_LIMIT) : null,
    replayRate: over > 0 ? clamp01(replay / over) : null,
    likeRate: start > 0 ? clamp01(like / start) : null,
  };
  // What a game with this estimate would be expected to do, before there is data.
  const expected = { startRate: prior, playTime: prior, replayRate: prior * 0.5, likeRate: 0.05 };
  const trust = imp / (imp + PRIOR_WEIGHT);
  const mix = (key) => (seen[key] === null ? expected[key] : trust * seen[key] + (1 - trust) * expected[key]);

  const startRate = mix('startRate');
  const playTime = mix('playTime');
  const replayRate = mix('replayRate');
  const likeRate = mix('likeRate');
  const plays = start + replay;

  let gate = 'pending';
  // `partial` is set if some counts of this game are too low (see counts.js). The gate then waits.
  if (plays >= GATE_PLAYS && !c.partial) {
    const pass = (median ?? 0) >= GATE_MEDIAN_SECONDS && (seen.replayRate ?? 0) >= GATE_REPLAY_RATE;
    gate = pass ? 'pass' : 'fail';
  }

  return {
    score: round(0.4 * startRate + 0.3 * playTime + 0.2 * replayRate + 0.1 * likeRate),
    startRate: round(startRate),
    plays,
    detail: {
      impressions: imp,
      medianSeconds: median === null ? null : round(median, 1),
      replayRate: seen.replayRate === null ? null : round(seen.replayRate),
      likeRate: seen.likeRate === null ? null : round(seen.likeRate),
      skipFastRate: imp > 0 ? round(clamp01((c.skipfast ?? 0) / imp)) : null,
      gate,
    },
  };
}

/** A tab reports one time when it passes each of these minutes on the screen. */
export const MINUTE_MARKS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30];

/**
 * Median session time in minutes, from the counts of sessions that reached each mark.
 * The answer is the last mark that half of the sessions reached: 4 means "4 minutes or more", 0 means "less than 1 minute".
 */
export function medianSessionMinutes(day) {
  const sessions = day.sessions ?? 0;
  if (sessions === 0) return null;
  let reached = 0;
  for (const m of MINUTE_MARKS) {
    if ((day[`sm${m}`] ?? 0) < sessions / 2) break;
    reached = m;
  }
  return reached;
}

/** Median of "games started in a session", from the counts of sessions that reached their nth game. */
export function medianGamesPerSession(day) {
  const sessions = day.gs1 ?? 0;
  if (sessions === 0) return null;
  for (let n = 1; n <= 30; n++) {
    // gs(n+1) sessions went on to another game. If that is less than half, the median is n.
    if ((day[`gs${n + 1}`] ?? 0) < sessions / 2) return n;
  }
  return 30;
}

/**
 * @param {Record<string, Record<string, number>>} games Counts by slug.
 * @param {Record<string, number>} site Counts for the whole site.
 * @param {(slug: string) => number} priorOf
 */
export function buildFeed(games, site, priorOf, now = new Date()) {
  const feed = { generatedAt: now.toISOString(), games: {} };
  const report = { generatedAt: feed.generatedAt, site: {}, games: {} };
  for (const [slug, counts] of Object.entries(games)) {
    const s = scoreGame(counts, priorOf(slug));
    feed.games[slug] = { score: s.score, startRate: s.startRate, plays: s.plays };
    // A game that fails the quality gate leaves the feed. Its page stays, and the report names it.
    if (s.detail.gate === 'fail') feed.games[slug].out = true;
    report.games[slug] = { score: s.score, startRate: s.startRate, plays: s.plays, ...s.detail };
  }
  const imp1 = site.imp1 ?? 0;
  report.site = {
    sessions: site.sessions ?? 0,
    // Targets from the blueprint, in this order: 60% or more, 6 or more, 4 or more, 30% or less, 15% or more.
    firstCardStartRate: imp1 > 0 ? round(clamp01((site.start1 ?? 0) / imp1)) : null,
    medianGamesPerSession: medianGamesPerSession(site),
    medianSessionMinutes: medianSessionMinutes(site),
    skipFastRate: (site.imp ?? 0) > 0 ? round(clamp01((site.skipfast ?? 0) / site.imp)) : null,
    returnedNextDay: (site.sessions ?? 0) > 0 ? round(clamp01((site.dsf1 ?? 0) / site.sessions)) : null,
  };
  return { feed, report };
}
