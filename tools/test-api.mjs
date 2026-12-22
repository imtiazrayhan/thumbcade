#!/usr/bin/env node
/**
 * Tests of the functions in /api, with the store in memory. No browser and no network.
 *
 *   npm run test:api
 *
 * It checks the score formula, the quality gate, what the event endpoint
 * accepts and refuses, and the full loop: events, counters, daily job, feed.json.
 */
process.env.TC_MEMORY_STORE = '1';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.KV_REST_API_URL;

const { POST: postEvents } = await import('../api/events.js');
const { GET: getFeed } = await import('../api/feed.js');
const { runDailyJob } = await import('../api/_lib/job.js');
const { buildFeed, medianGamesPerSession, medianRoundTime, medianSessionMinutes, rtBucket, scoreGame } = await import('../api/_lib/scoring.js');
const { catalog } = await import('../api/_lib/catalog.js');
const { dayKey, dayStamp, gameKey, redis } = await import('../api/_lib/store.js');

let passed = 0;
const failed = [];
function check(ok, what, detail = '') {
  if (ok) passed++;
  else failed.push(`${what}${detail ? `  (${detail})` : ''}`);
}
const near = (a, b, eps = 0.002) => Math.abs(a - b) <= eps;
const send = (body) => postEvents(new Request('http://x/api/events', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }));

// ---------------------------------------------------------------- scoring

check(rtBucket(0) === 0 && rtBucket(4.9) === 0 && rtBucket(5) === 1 && rtBucket(89) === 17 && rtBucket(90) === 18 && rtBucket(4000) === 18, 'round times go to 5 second buckets, with one bucket for 90 s and more');
check(medianRoundTime({}) === null, 'no rounds gives no median');
check(near(medianRoundTime({ rt4: 10 }), 22.5, 0.01), 'the median of rounds in one bucket is the middle of the bucket', String(medianRoundTime({ rt4: 10 })));
check(medianRoundTime({ rt18: 5 }) === 90, 'rounds of 90 s and more have a median of 90');
{
  const m = medianRoundTime({ rt1: 10, rt6: 10, rt12: 1 });
  check(m >= 30 && m <= 35, 'the median is in the bucket that holds the middle round', String(m));
}

// With a lot of data the score is the formula of the blueprint, almost exactly.
{
  const n = 1_000_000;
  const s = scoreGame({ imp: n, start: n * 0.6, over: n * 0.6, replay: n * 0.3, like: n * 0.06, rt9: n * 0.6 }, 0.1);
  // start rate 0.6, median 47.5 s of 90, replay rate 0.5, like rate 0.1
  const expected = 0.4 * 0.6 + 0.3 * (47.5 / 90) + 0.2 * 0.5 + 0.1 * 0.1;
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
  const long = scoreGame({ imp: 5000, start: 3000, over: 3000, replay: 1500, rt18: 3000 }, 0.5);
  check(long.score <= 1 && near(long.detail.medianSeconds, 90, 0.01), 'play time stops at 90 seconds');
}

// The quality gate: after 500 plays, median 20 s or more and replay rate 25% or more.
{
  const base = { imp: 2000, start: 600, over: 600 };
  check(scoreGame({ imp: 100, start: 60, over: 60, replay: 1, rt0: 60 }).detail.gate === 'pending', 'the gate waits for 500 plays');
  check(scoreGame({ ...base, replay: 200, rt6: 600 }).detail.gate === 'pass', 'a game with long rounds and replays passes the gate');
  check(scoreGame({ ...base, replay: 200, rt1: 600 }).detail.gate === 'fail', 'a game with a median round of less than 20 s fails the gate');
  check(scoreGame({ ...base, replay: 60, rt6: 600 }).detail.gate === 'fail', 'a game with a replay rate of less than 25% fails the gate');
}

{
  const { feed, report } = buildFeed(
    { good: { imp: 2000, start: 600, over: 600, replay: 200, rt6: 600 }, short: { imp: 2000, start: 600, over: 600, replay: 200, rt1: 600 }, young: { imp: 50, start: 20, over: 20, rt0: 20 } },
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
  const { feed, report } = buildFeed({ a: { imp: 10, start: 5 } }, { imp1: 10, start1: 7, sessions: 20, dsf1: 5, visits: 18, imp: 10, skipfast: 2 }, () => 0.5);
  check(Object.keys(feed.games.a).sort().join() === 'plays,score,startRate', 'feed.json carries score, start rate and plays for each game');
  check(report.site.firstCardStartRate === 0.7 && report.site.returnedNextDay === 0.25 && report.site.skipFastRate === 0.2, 'the report has the numbers of the first two weeks', JSON.stringify(report.site));
}

// ---------------------------------------------------------------- the event endpoint

const games = catalog();
check(games && games.size >= 3, 'the functions can read the game manifests', String(games?.size));
const [slugA, slugB] = [...games.keys()];
const db = redis();
const today = dayStamp();
const sid = '0123456789abcdef';

check((await send('not json')).status === 400, 'bad JSON is refused with 400');
check((await send({ nothing: true })).status === 400, 'a body with no events is refused with 400');
check((await send('x'.repeat(20_000))).status === 413, 'a body that is too large is refused with 413');

check((await send({ sid, dsf: 1, vd: 2, fresh: true, events: [
  { t: 'impression', g: slugA, slot: 1 },
  { t: 'start', g: slugA, slot: 1, n: 1 },
  { t: 'gameover', g: slugA, rt: 42, sb: 3 },
  { t: 'replay', g: slugA },
  { t: 'like', g: slugA },
  { t: 'share', g: slugA },
  { t: 'next', m: 'swipe' },
  { t: 'impression', g: slugB, slot: 2 },
  { t: 'skip', g: slugB, st: 'preview', toc: 1200 },
  { t: 'skip', g: slugA, st: 'playing', toc: 900 },
  { t: 'ad', k: 'interstitial', r: 'shown' },
  { t: 'time', m: 1 },
] })).status === 204, 'a correct batch is accepted with 204');

const a = db.hgetall(gameKey(today, slugA));
const b = db.hgetall(gameKey(today, slugB));
const site = db.hgetall(dayKey(today));
check(a.imp === 1 && a.start === 1 && a.over === 1 && a.replay === 1 && a.like === 1 && a.share === 1, 'each event adds one to its counter', JSON.stringify(a));
check(a.rt8 === 1 && a.sb3 === 1, 'a round time goes to its bucket, and a score to its range', JSON.stringify(a));
check(b.skip === 1 && b.skipfast === 1, 'a skip in less than 3 s from the preview counts as a fast skip', JSON.stringify(b));
check(a.skip === 1 && a.skipfast === undefined, 'a skip during play is not a fast skip');
await send({ sid, events: [{ t: 'skip', g: slugB, st: 'preview' }] });
check(db.hgetall(gameKey(today, slugB)).skip === 2 && db.hgetall(gameKey(today, slugB)).skipfast === 1, 'a skip with no time is not a fast skip');
check(site.imp1 === 1 && site.start1 === 1 && site.gs1 === 1 && site.next_swipe === 1 && site.sessions === 1 && site.dsf1 === 1 && site.vd2 === 1 && site.ad_interstitial_shown === 1 && site.sm1 === 1, 'the site counters get the first-card, session and method counts', JSON.stringify(site));

// Things that must count nothing.
const before = JSON.stringify([...db.hashes]);
await send({ sid, events: [
  { t: 'impression', g: 'no-such-game', slot: 1 },
  { t: 'impression', g: '../../etc/passwd' },
  { t: 'impression', g: 42 },
  { t: 'gameover', g: slugA },
  { t: 'gameover', g: slugA, rt: 'long' },
  { t: 'skip', g: slugA, st: 'made-up', toc: 10 },
  { t: 'next', m: 'teleport' },
  { t: 'time', m: 6 },
  { t: 'time', m: 'sm1' },
  { t: 'time' },
  { t: 'ad', k: 'popup', r: 'shown' },
  { t: 'made-up' },
  null,
  'text',
] });
check(JSON.stringify([...db.hashes]) === before, 'unknown games, unknown event types and bad values count nothing');
check(db.hashes.size === 3, 'the store has keys for known games only', [...db.hashes.keys()].join(' '));

await send({ sid: 'fedcba9876543210', events: Array.from({ length: 80 }, () => ({ t: 'impression', g: slugB, slot: 3 })) });
check(db.hgetall(gameKey(today, slugB)).imp === 51, 'one batch counts 50 events at most', String(db.hgetall(gameKey(today, slugB)).imp));
await send({ sid: 'not a session value', events: [{ t: 'next', m: 'key' }] });
check(db.pfcount(`tc:v:${today}`) === 2, 'a visit is counted one time for each session value, and a bad value is not counted', String(db.pfcount(`tc:v:${today}`)));

// ---------------------------------------------------------------- the daily job and feed.json

const empty = await (await getFeed()).json();
check(empty.generatedAt === null && Object.keys(empty.games).length === 0, 'feed.json is empty before the first daily job');

// Counts from 3 days ago must be inside the 14 day window, and counts from 20 days ago outside it.
db.hincrby(gameKey(dayStamp(3), slugA), 'imp', 400);
db.hincrby(gameKey(dayStamp(3), slugA), 'start', 300);
db.hincrby(gameKey(dayStamp(20), slugB), 'imp', 100_000);

const report = await runDailyJob();
check(report && Object.keys(report.games).length === games.size, 'the daily job scores each game of the catalog', `${Object.keys(report?.games ?? {}).length} of ${games.size}`);
check(report.games[slugA].impressions === 401, 'the daily job adds the days of the window', String(report.games[slugA].impressions));
check(report.games[slugB].impressions === 51, 'the daily job does not read days outside the window', String(report.games[slugB].impressions));
check(report.site.visits === 2 && report.site.firstCardStartRate === 1, 'the daily job reports the site numbers', JSON.stringify(report.site));

const response = await getFeed();
const feed = await response.json();
check(/s-maxage=\d+/.test(response.headers.get('cache-control')), 'feed.json lets the CDN keep the answer');
check(typeof feed.generatedAt === 'string' && Object.keys(feed.games).length === games.size, 'feed.json has a score for each game after the daily job');
check(feed.games[slugA].startRate > feed.games[slugB].startRate, 'a game that people start gets a higher start rate than a game that people skip', `${feed.games[slugA].startRate} and ${feed.games[slugB].startRate}`);
check(Object.values(feed.games).every((g) => g.score >= 0 && g.score <= 1), 'each score is from 0 to 1');

console.log(`${passed} of ${passed + failed.length} checks passed.`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f}`);
  process.exit(1);
}
