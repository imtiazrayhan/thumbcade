// GET /feed.json: the score of each game, from 14 days of event counts in
// TrimStats. The CDN keeps the answer for an hour, so this function and the
// TrimStats API run a few times each hour, not for each visitor.
import { catalog } from './_lib/catalog.js';
import { readCounts } from './_lib/counts.js';
import { buildFeed } from './_lib/scoring.js';
import { connection } from './_lib/trimstats.js';

const EMPTY = { generatedAt: null, games: {} };
const KEEP = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

export async function GET() {
  const conn = connection();
  const known = catalog();
  // No key is set: there are no scores, and the browser uses the estimate in each game manifest.
  if (!conn) return Response.json(EMPTY, { headers: { 'cache-control': KEEP } });
  try {
    if (!known) throw new Error('the game manifests are not in this deployment');
    const { games, site } = await readCounts(conn, [...known.keys()]);
    const { feed } = buildFeed(games, site, (slug) => known.get(slug)?.prior ?? 0.5);
    return Response.json(feed, { headers: { 'cache-control': KEEP } });
  } catch (err) {
    console.error('feed: could not read the event counts', err);
    // Not an answer to keep. The browser ignores it and uses the scores that it has.
    return Response.json(EMPTY, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
