// The daily job: read 14 days of counts, score each game, write feed.json.
import { catalog } from './catalog.js';
import { buildFeed } from './scoring.js';
import { FEED_KEY, REPORT_KEY, SLUGS_KEY, dayKey, dayStamp, gameKey, redis, visitsKey } from './store.js';

export const WINDOW_DAYS = 14;

function add(into, counts) {
  if (!counts) return;
  for (const [field, value] of Object.entries(counts)) {
    const n = Number(value);
    if (Number.isFinite(n)) into[field] = (into[field] ?? 0) + n;
  }
}

/** Returns the report, or null if no store is connected. */
export async function runDailyJob(now = Date.now()) {
  const db = redis();
  if (!db) return null;

  const known = catalog();
  const slugs = known ? [...known.keys()] : await db.smembers(SLUGS_KEY);
  const days = Array.from({ length: WINDOW_DAYS }, (_, i) => dayStamp(i, now));

  const read = db.pipeline();
  for (const day of days) {
    read.hgetall(dayKey(day));
    read.pfcount(visitsKey(day));
    for (const slug of slugs) read.hgetall(gameKey(day, slug));
  }
  const rows = await read.exec();

  const games = Object.fromEntries(slugs.map((slug) => [slug, {}]));
  const site = { visits: 0 };
  let i = 0;
  for (let d = 0; d < days.length; d++) {
    add(site, rows[i++]);
    site.visits += Number(rows[i++]) || 0;
    for (const slug of slugs) {
      const counts = rows[i++];
      add(games[slug], counts);
      // The site totals for impressions and fast skips come from the games.
      site.imp = (site.imp ?? 0) + (Number(counts?.imp) || 0);
      site.skipfast = (site.skipfast ?? 0) + (Number(counts?.skipfast) || 0);
    }
  }

  const { feed, report } = buildFeed(games, site, (slug) => known?.get(slug)?.prior ?? 0.5, new Date(now));
  await db.pipeline().set(FEED_KEY, feed).set(REPORT_KEY, report).exec();
  return report;
}
