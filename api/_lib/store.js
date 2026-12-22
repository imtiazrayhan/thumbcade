// The counter store. Upstash Redis from the Vercel Marketplace: connecting it to
// the project sets the environment variables below, and no other setup is needed.
import { Redis } from '@upstash/redis';
import { MemoryStore } from './memory.js';

let client;

/** The Redis client, or null if no store is connected. The site works with no store; it only counts nothing. */
export function redis() {
  if (client !== undefined) return client;
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (url && token) client = new Redis({ url, token });
  // For local work and the tests only: counts in memory, gone when the process stops.
  else if (process.env.TC_MEMORY_STORE === '1' && !process.env.VERCEL) client = new MemoryStore();
  else client = null;
  return client;
}

/** Counters for one game on one day. */
export const gameKey = (day, slug) => `tc:g:${day}:${slug}`;
/** Counters for the whole site on one day. */
export const dayKey = (day) => `tc:d:${day}`;
/** An estimate of the number of visits on one day. A HyperLogLog keeps no list of values. */
export const visitsKey = (day) => `tc:v:${day}`;
/** Slugs that had events, for a deployment that cannot read the game manifests. */
export const SLUGS_KEY = 'tc:slugs';
/** The scores that /feed.json serves. */
export const FEED_KEY = 'tc:feed';
/** The latest daily report, for people. */
export const REPORT_KEY = 'tc:report';

/** Day counters are deleted after this time. The daily job reads 14 days. */
export const TTL_SECONDS = 45 * 86400;

/** A UTC day as 20261222. `offset` 1 is yesterday. */
export function dayStamp(offset = 0, now = Date.now()) {
  return new Date(now - offset * 86400000).toISOString().slice(0, 10).replace(/-/g, '');
}
