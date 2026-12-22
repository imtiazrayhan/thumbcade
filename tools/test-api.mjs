#!/usr/bin/env node
/**
 * Tests of the code in /api, with a stand-in for TrimStats. No browser and no network.
 *
 *   npm run test:api
 *
 * It checks the score formula, the quality gate, how the event counts of
 * TrimStats become the counts of the formula, and what feed.json answers.
 */
import { FAKE_KEY, fakeTrimStats } from './lib/fake-trimstats.mjs';

// Never the real service: no key from the environment, and `fetch` goes to the stand-in.
delete process.env.TRIMSTATS_API_KEY;
delete process.env.TRIMSTATS_SITE_ID;
const trimstats = fakeTrimStats();

const { GET: getFeed } = await import('../api/feed.js');
const { WINDOW_DAYS, dayStamp, readCounts } = await import('../api/_lib/counts.js');
const { ROUND_MARKS, buildFeed, medianGamesPerSession, medianRoundTime, medianSessionMinutes, scoreGame } = await import('../api/_lib/scoring.js');
const { catalog } = await import('../api/_lib/catalog.js');
const { connection } = await import('../api/_lib/trimstats.js');

let passed = 0;
const failed = [];
function check(ok, what, detail = '') {
  if (ok) passed++;
  else failed.push(`${what}${detail ? `  (${detail})` : ''}`);
}
const near = (a, b, eps = 0.002) => Math.abs(a - b) <= eps;
/** The counts of `n` rounds that each lasted `seconds`. */
const rounds = (n, seconds) => ({ over: n, ...Object.fromEntries(ROUND_MARKS.filter((m) => seconds >= m).map((m) => [`rt${m}`, n])) });

// ---------------------------------------------------------------- scoring

check(medianRoundTime({}) === null, 'no rounds gives no median');
check(near(medianRoundTime(rounds(10, 25)), 25, 0.01), 'the median of rounds between two marks is the middle of the two', String(medianRoundTime(rounds(10, 25))));
check(medianRoundTime(rounds(5, 200)) === 90, 'rounds of 90 s and more have a median of 90');
check(near(medianRoundTime(rounds(8, 2)), 2.5, 0.01), 'rounds that reach no mark have a median of less than 5 s', String(medianRoundTime(rounds(8, 2))));
{
  // 10 rounds of 7 s, 10 rounds of 35 s and 1 round of 70 s: the middle round is one of 35 s.
  const m = medianRoundTime({ over: 21, rt5: 21, rt10: 11, rt15: 11, rt20: 11, rt30: 11, rt45: 1, rt60: 1 });
  check(m >= 30 && m <= 45, 'the median is between the marks that hold the middle round', String(m));
}
check(medianRoundTime({ over: 10, rt5: 10, rt10: 10, rt15: 10, rt20: 5 }) === 20, 'if half of the rounds reach a mark, the median is that mark', String(medianRoundTime({ over: 10, rt5: 10, rt10: 10, rt15: 10, rt20: 5 })));

// With a lot of data the score is the formula of the blueprint, almost exactly.
{
  const n = 1_000_000;
  const s = scoreGame({ imp: n, start: n * 0.6, replay: n * 0.3, like: n * 0.06, ...rounds(n * 0.6, 50) }, 0.1);
  // start rate 0.6, median 52.5 s of 90, replay rate 0.5, like rate 0.1
  const expected = 0.4 * 0.6 + 0.3 * (52.5 / 90) + 0.2 * 0.5 + 0.1 * 0.1;
  check(near(s.score, expected), 'score = 0.4 start rate + 0.3 play time + 0.2 replay rate + 0.1 like rate', `${s.score} and ${expected.toFixed(4)}`);
  check(near(s.startRate, 0.6), 'the start rate is starts divided by impressions');
}
{
  const none = scoreGame({}, 0.7);
  const few = scoreGame({ imp: 4, start: 0 }, 0.7);
  const many = scoreGame({ imp: 4000, start: 0 }, 0.7);
  check(near(none.startRate, 0.7), 'a game with no data uses the estimate of its manifest');
  check(few.startRate > 0.6 && many.startRate < 0.01, 'a small number of impressions moves the score a small amount only', `${few.startRate}, ${many.startRate}`);
  check(scoreGame({}, 0.8).score > scoreGame({}, 0.4).score, 'a higher estimate gives a higher first score');
}
{
  const long = scoreGame({ imp: 5000, start: 3000, replay: 1500, ...rounds(3000, 200) }, 0.5);
  check(long.score <= 1 && near(long.detail.medianSeconds, 90, 0.01), 'play time stops at 90 seconds');
}

// The quality gate: after 500 plays, median 20 s or more and replay rate 25% or more.
{
  const base = { imp: 2000, start: 600 };
  check(scoreGame({ imp: 100, start: 60, replay: 1, ...rounds(60, 2) }).detail.gate === 'pending', 'the gate waits for 500 plays');
  check(scoreGame({ ...base, replay: 200, ...rounds(600, 32) }).detail.gate === 'pass', 'a game with long rounds and replays passes the gate');
  check(scoreGame({ ...base, replay: 200, ...rounds(600, 7) }).detail.gate === 'fail', 'a game with a median round of less than 20 s fails the gate');
  check(scoreGame({ ...base, replay: 60, ...rounds(600, 32) }).detail.gate === 'fail', 'a game with a replay rate of less than 25% fails the gate');
  check(scoreGame({ ...base, replay: 200, over: 600, rt5: 600, rt10: 600, rt15: 600, rt20: 300 }).detail.gate === 'pass', 'a median round of 20 s exactly passes the gate');
  check(scoreGame({ ...base, replay: 60, ...rounds(600, 7), partial: 1 }).detail.gate === 'pending', 'the gate waits for a game with counts that are not complete');
}

{
  const { feed, report } = buildFeed(
    {
      good: { imp: 2000, start: 600, replay: 200, ...rounds(600, 32) },
      short: { imp: 2000, start: 600, replay: 200, ...rounds(600, 7) },
      young: { imp: 50, start: 20, ...rounds(20, 2) },
    },
    {},
    () => 0.5,
  );
  check(feed.games.short.out === true && !('out' in feed.games.good) && !('out' in feed.games.young), 'feed.json marks only a game that failed the gate, so that the feed leaves it out', JSON.stringify(feed.games));
  check(report.games.short.gate === 'fail' && report.games.young.gate === 'pending', 'the report names the gate result of each game');
}
check(medianSessionMinutes({}) === null, 'no sessions gives no median session time');
check(medianSessionMinutes({ sessions: 100, sm1: 40 }) === 0, 'a median session of less than 1 minute reads as 0');
check(medianSessionMinutes({ sessions: 100, sm1: 90, sm2: 80, sm3: 70, sm4: 55, sm5: 30 }) === 4, 'the median session time is the last minute mark that half of the sessions reached', String(medianSessionMinutes({ sessions: 100, sm1: 90, sm2: 80, sm3: 70, sm4: 55, sm5: 30 })));
check(medianGamesPerSession({}) === null, 'no sessions gives no median of games per session');
check(medianGamesPerSession({ gs1: 100, gs2: 80, gs3: 60, gs4: 40, gs5: 10 }) === 3, 'the median of games per session comes from the counts of sessions that reached each game', String(medianGamesPerSession({ gs1: 100, gs2: 80, gs3: 60, gs4: 40, gs5: 10 })));
{
  const { feed, report } = buildFeed({ a: { imp: 10, start: 5 } }, { imp1: 10, start1: 7, sessions: 20, dsf1: 5, imp: 10, skipfast: 2 }, () => 0.5);
  check(Object.keys(feed.games.a).sort().join() === 'plays,score,startRate', 'feed.json carries score, start rate and plays for each game');
  check(report.site.sessions === 20 && report.site.firstCardStartRate === 0.7 && report.site.returnedNextDay === 0.25 && report.site.skipFastRate === 0.2, 'the report has the numbers of the first two weeks', JSON.stringify(report.site));
}

// ---------------------------------------------------------------- feed.json with no key

const games = catalog();
check(games && games.size >= 3, 'the functions can read the game manifests', String(games?.size));
const slugs = [...games.keys()];
const [slugA, slugB, slugC] = slugs;

check(connection() === null, 'with no key there is no connection to TrimStats');
{
  const response = await getFeed();
  const feed = await response.json();
  check(response.status === 200 && feed.generatedAt === null && Object.keys(feed.games).length === 0, 'with no key feed.json is empty, and the browser uses the estimates');
  check(trimstats.requests.length === 0, 'with no key nothing asks TrimStats');
}

// ---------------------------------------------------------------- the counts from TrimStats

process.env.TRIMSTATS_API_KEY = FAKE_KEY;
const conn = connection();

// The events of the browser, as apps/web/src/feed/analytics.ts sends them.
const round = (game, seconds, band = 3) => ({ name: 'gameover', props: { game, score_band: band, ...Object.fromEntries(ROUND_MARKS.filter((m) => seconds >= m).map((m) => [`lasted_${m}s`, game])) } });
trimstats.events.push(
  { name: 'session', props: { days_since_first: '1', visit_days: '2' } },
  { name: 'session', props: { days_since_first: '0', visit_days: '1' }, count: 3 },
  { name: 'impression', props: { game: slugA, slot: 1 } },
  { name: 'start', props: { game: slugA, slot: 1, nth: 1, wait: '1-3s' } },
  round(slugA, 42),
  { name: 'replay', props: { game: slugA } },
  round(slugA, 12),
  { name: 'like', props: { game: slugA } },
  { name: 'share', props: { game: slugA } },
  { name: 'next', props: { method: 'swipe' } },
  { name: 'impression', props: { game: slugB, slot: 2 } },
  { name: 'skip', props: { game: slugB, state: 'preview', on_card: '<3s', fast_game: slugB } },
  { name: 'skip', props: { game: slugA, state: 'playing', on_card: '<3s' } },
  { name: 'impression', props: { game: slugB, slot: 3 }, count: 50 },
  { name: 'time', props: { minute: 1 }, count: 3 },
  { name: 'time', props: { minute: 2 } },
  // Counts from 3 days ago are inside the 14 day window, and counts from 20 days ago are outside it.
  { name: 'impression', props: { game: slugA, slot: 4 }, day: dayStamp(3), count: 400 },
  { name: 'start', props: { game: slugA, slot: 4, nth: 2, wait: '<1s' }, day: dayStamp(3), count: 300 },
  { name: 'impression', props: { game: slugB, slot: 9 }, day: dayStamp(20), count: 100_000 },
  // Anyone can send an event with a made-up game name. It must count nothing for a game.
  { name: 'impression', props: { game: 'no-such-game', slot: 7 }, count: 7 },
  { name: 'impression', props: { game: '__proto__', slot: 7 } },
  { name: 'start', props: { game: 'constructor', slot: 7, nth: 9 } },
);

{
  const before = trimstats.requests.length;
  const { games: counts, site } = await readCounts(conn, slugs, { report: true });
  const asked = trimstats.requests.slice(before);
  const a = counts[slugA];
  const b = counts[slugB];
  check(a.imp === 401 && a.start === 301 && a.over === 2 && a.replay === 1 && a.like === 1, 'each event of a game adds one to its count, over the days of the window', JSON.stringify(a));
  check(a.rt5 === 2 && a.rt10 === 2 && a.rt15 === 1 && a.rt30 === 1 && a.rt45 === undefined, 'a round is counted at each mark that it reached', JSON.stringify(a));
  check(b.imp === 51, 'days outside the window are not counted', String(b.imp));
  check(b.skip === 1 && b.skipfast === 1 && a.skip === 1 && a.skipfast === undefined, 'a fast skip is counted for its game, and a skip during play is not a fast skip', `${JSON.stringify(b)} ${JSON.stringify(a)}`);
  check(Object.keys(counts).join() === slugs.join() && Object.keys(counts[slugC]).length === 0 && site.imp === 452, 'made-up game names count nothing for a game, and a game with no events has no counts', Object.keys(counts).join());
  check(site.imp1 === 1 && site.start1 === 1 && site.gs1 === 1 && site.gs2 === 300, 'the site counts have the first card and the games of a session', JSON.stringify(site));
  check(site.sessions === 4 && site.dsf1 === 1 && site.sm1 === 3 && site.sm2 === 1 && site.skipfast === 1, 'the site counts have the sessions, the minute marks and the fast skips', JSON.stringify(site));

  check(asked.length === 8 && asked.every((r) => r.authorization === `Bearer ${FAKE_KEY}`), 'the report asks TrimStats one time for each event name, with the key in a header', String(asked.length));
  check(asked.every((r) => !r.url.search.includes(FAKE_KEY)), 'the key is never in an address');
  const days = asked.map((r) => `${r.url.searchParams.get('from')} ${r.url.searchParams.get('to')} ${r.url.searchParams.get('timezone')}`);
  check(new Set(days).size === 1 && days[0] === `${dayStamp(WINDOW_DAYS - 1)} ${dayStamp(0)} UTC`, 'each request is for the 14 days that end today, in UTC', days[0]);
}
{
  process.env.TRIMSTATS_SITE_ID = '11111111-2222-3333-4444-555555555555';
  const before = trimstats.requests.length;
  await readCounts(connection(), slugs);
  const asked = trimstats.requests.slice(before);
  check(asked.length === 5 && asked.every((r) => r.url.pathname.includes('11111111-2222-3333-4444-555555555555')), 'the feed asks for 5 event names, and TRIMSTATS_SITE_ID sets the site', String(asked.length));
  delete process.env.TRIMSTATS_SITE_ID;
}

// ---------------------------------------------------------------- feed.json

{
  const response = await getFeed();
  const feed = await response.json();
  check(response.status === 200 && /s-maxage=\d+/.test(response.headers.get('cache-control')), 'feed.json lets the CDN keep the answer');
  check(typeof feed.generatedAt === 'string' && Object.keys(feed.games).length === games.size, 'feed.json has a score for each game of the catalog', `${Object.keys(feed.games).length} of ${games.size}`);
  check(feed.games[slugA].startRate > feed.games[slugB].startRate, 'a game that people start gets a higher start rate than a game that people skip', `${feed.games[slugA].startRate} and ${feed.games[slugB].startRate}`);
  check(feed.games[slugA].plays === 302, 'plays are starts and replays', String(feed.games[slugA].plays));
  check(Object.values(feed.games).every((g) => g.score >= 0 && g.score <= 1), 'each score is from 0 to 1');
}

// TrimStats does not answer, or it limits the requests: no scores, and nothing for the CDN to keep.
const errorLog = console.error;
console.error = () => {};
for (const status of [500, 429, 401]) {
  trimstats.status = status;
  const response = await getFeed();
  const feed = await response.json();
  check(response.status === 503 && response.headers.get('cache-control') === 'no-store' && Object.keys(feed.games).length === 0, `if TrimStats answers ${status}, feed.json answers 503 and the CDN does not keep it`, String(response.status));
}
trimstats.status = 200;
console.error = errorLog;

// ---------------------------------------------------------------- more games than TrimStats lists

{
  // 30 games. TrimStats gives the 25 most frequent values of a property, so 5 games are absent from each list.
  const many = Array.from({ length: 30 }, (_, i) => `game-${String(i + 1).padStart(2, '0')}`);
  const fake = fakeTrimStats();
  many.forEach((game, i) => {
    // game-01 has the most events, and game-30 the least. All have short rounds and no replays.
    const n = 3000 - i * 50;
    fake.events.push({ name: 'impression', props: { game, slot: 2 }, count: n * 2 }, { name: 'start', props: { game, slot: 2, nth: 1 }, count: n }, { ...round(game, 7), count: n });
  });
  const warnLog = console.warn;
  const warnings = [];
  console.warn = (text) => warnings.push(text);
  const { games: counts } = await readCounts(conn, many);
  console.warn = warnLog;
  fake.restore();
  const { feed } = buildFeed(counts, {}, () => 0.5);
  check(counts['game-01'].imp === 6000 && !counts['game-01'].partial && feed.games['game-01'].out === true, 'a game that TrimStats lists has its counts, and the gate judges it');
  check(counts['game-30'].imp === undefined && counts['game-30'].partial === 1, 'a game that TrimStats left out of a list is marked', JSON.stringify(counts['game-30']));
  check(!('out' in feed.games['game-30']) && near(feed.games['game-30'].startRate, 0.5), 'the gate does not judge that game, and its score comes from the estimate', JSON.stringify(feed.games['game-30']));
  check(warnings.length === 1 && warnings[0].includes('game-30') && !warnings[0].includes('game-25,'), 'a warning names the games that TrimStats left out', warnings[0]);
}

trimstats.restore();
console.log(`${passed} of ${passed + failed.length} checks passed.`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
