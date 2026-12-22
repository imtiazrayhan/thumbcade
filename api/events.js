// POST /api/events: the event endpoint. It adds numbers to counters and keeps
// nothing about a visitor. The browser sends a batch as text, so that
// navigator.sendBeacon can post it with no preflight request.
import { SLUG_PATTERN, catalog } from './_lib/catalog.js';
import { MINUTE_MARKS, rtBucket } from './_lib/scoring.js';
import { SLUGS_KEY, TTL_SECONDS, dayKey, dayStamp, gameKey, redis, visitsKey } from './_lib/store.js';

const MAX_BYTES = 16_000;
const MAX_EVENTS = 50;
const MAX_UNKNOWN_SLUGS = 300;
const NEXT_METHODS = new Set(['swipe', 'button', 'key', 'wheel', 'link']);
const CARD_STATES = new Set(['loading', 'preview', 'playing', 'paused']);

const done = (status) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });
const int = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : null);

export async function POST(request) {
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return done(413);
    body = JSON.parse(text);
  } catch {
    return done(400);
  }
  if (!body || !Array.isArray(body.events)) return done(400);

  const db = redis();
  // No store is connected: accept the batch and count nothing.
  if (!db) return done(204);

  const known = catalog();
  // The manifests are normally in the deployment. If they are not, the store keeps
  // the list of games itself, with a limit, so that made-up names cannot fill it.
  let learned = null;
  const newSlugs = new Set();
  if (!known) {
    try {
      learned = new Set(await db.smembers(SLUGS_KEY));
    } catch (err) {
      console.error('events: could not read the list of games', err);
      return done(503);
    }
  }
  const day = dayStamp();
  const site = dayKey(day);
  const pipe = db.pipeline();
  const touched = new Set();
  const inc = (key, field) => {
    pipe.hincrby(key, field, 1);
    touched.add(key);
  };
  const gameOf = (e) => {
    const slug = e?.g;
    if (typeof slug !== 'string' || slug.length > 40 || !SLUG_PATTERN.test(slug)) return null;
    if (known) {
      if (!known.has(slug)) return null;
    } else if (!learned.has(slug)) {
      if (learned.size >= MAX_UNKNOWN_SLUGS) return null;
      learned.add(slug);
      newSlugs.add(slug);
    }
    return gameKey(day, slug);
  };

  for (const e of body.events.slice(0, MAX_EVENTS)) {
    if (!e || typeof e.t !== 'string') continue;
    switch (e.t) {
      case 'impression': {
        const key = gameOf(e);
        if (!key) break;
        inc(key, 'imp');
        if (e.slot === 1) inc(site, 'imp1');
        break;
      }
      case 'start': {
        const key = gameOf(e);
        if (!key) break;
        inc(key, 'start');
        if (e.slot === 1) inc(site, 'start1');
        // "This tab reached its nth game." The daily job reads games per session from these counts.
        const n = int(e.n, 1, 30);
        if (n) inc(site, `gs${n}`);
        break;
      }
      case 'gameover': {
        const key = gameOf(e);
        const rt = int(e.rt, 0, 3600);
        if (!key || rt === null) break;
        inc(key, 'over');
        inc(key, `rt${rtBucket(rt)}`);
        const band = int(e.sb, 0, 7);
        if (band !== null) inc(key, `sb${band}`);
        break;
      }
      case 'replay': {
        const key = gameOf(e);
        if (key) inc(key, 'replay');
        break;
      }
      case 'skip': {
        const key = gameOf(e);
        if (!key || !CARD_STATES.has(e.st)) break;
        inc(key, 'skip');
        // Left in less than 3 seconds and never played.
        const onCard = int(e.toc, 0, 3_600_000);
        if (onCard !== null && onCard < 3000 && (e.st === 'preview' || e.st === 'loading')) inc(key, 'skipfast');
        break;
      }
      case 'like':
      case 'share': {
        const key = gameOf(e);
        if (key) inc(key, e.t);
        break;
      }
      case 'next':
        if (NEXT_METHODS.has(e.m)) inc(site, `next_${e.m}`);
        break;
      case 'time':
        // "This tab passed m minutes on the screen."
        if (MINUTE_MARKS.includes(e.m)) inc(site, `sm${e.m}`);
        break;
      case 'ad':
        if ((e.k === 'interstitial' || e.k === 'rewarded') && (e.r === 'shown' || e.r === 'nofill')) {
          inc(site, `ad_${e.k}_${e.r}`);
        }
        break;
    }
  }

  if (body.fresh === true) {
    // One time for each new tab: a visit, how old the visitor's first visit is, and their number of visit days.
    inc(site, 'sessions');
    const dsf = int(body.dsf, 0, 100_000);
    if (dsf !== null) inc(site, dsf === 0 ? 'dsf0' : dsf === 1 ? 'dsf1' : dsf <= 7 ? 'dsf7' : dsf <= 30 ? 'dsf30' : 'dsfmore');
    const vd = int(body.vd, 1, 100_000);
    if (vd !== null) inc(site, vd === 1 ? 'vd1' : vd === 2 ? 'vd2' : vd <= 7 ? 'vd7' : 'vdmore');
  }
  if (typeof body.sid === 'string' && /^[0-9a-f]{16}$/.test(body.sid)) {
    pipe.pfadd(visitsKey(day), body.sid);
    touched.add(visitsKey(day));
  }

  if (touched.size === 0) return done(204);
  for (const key of touched) pipe.expire(key, TTL_SECONDS);

  if (newSlugs.size) pipe.sadd(SLUGS_KEY, ...newSlugs);

  try {
    await pipe.exec();
  } catch (err) {
    console.error('events: the store did not accept the batch', err);
    return done(503);
  }
  return done(204);
}
