// GET /feed.json: the scores that the daily job wrote. The CDN keeps the answer
// for an hour, so this function runs a few times each hour, not for each visitor.
import { FEED_KEY, redis } from './_lib/store.js';

const EMPTY = { generatedAt: null, games: {} };

export async function GET() {
  let feed = null;
  const db = redis();
  if (db) {
    try {
      feed = await db.get(FEED_KEY);
    } catch (err) {
      console.error('feed: could not read the scores', err);
    }
  }
  return Response.json(feed ?? EMPTY, {
    headers: {
      // With no scores the browser uses the estimate in each game manifest.
      'cache-control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
    },
  });
}
