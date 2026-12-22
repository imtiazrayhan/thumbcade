// TrimStats holds the event counts: the browser sends each event there as a
// custom event. This file reads the counts back with the TrimStats Stats API.
// It needs an API key with the read scope, in TRIMSTATS_API_KEY.

const API = 'https://collect.trimstats.com/v1';
/** The Thumbcade site in TrimStats. An ID, not a secret. TRIMSTATS_SITE_ID replaces it, for a copy of the site with its own TrimStats site. */
const SITE_ID = 'e6e2209f-ff29-4a0f-b57d-bc796c677d27';
const TIMEOUT_MS = 8000;

/** The key and the site, or null if no key is set. The site works with no key; the feed then has no scores. */
export function connection() {
  const key = process.env.TRIMSTATS_API_KEY;
  if (!key) return null;
  return { key, site: process.env.TRIMSTATS_SITE_ID || SITE_ID };
}

/**
 * The counts of one custom event, by the values of each of its properties.
 * Days are UTC days, and `from` and `to` are both in the range.
 *
 * `complete` is false if TrimStats left values out: it gives the 25 most
 * frequent values of a property.
 *
 * @param {{ key: string, site: string }} conn
 * @param {string} eventName
 * @param {string} from A day, as 2026-12-22.
 * @param {string} to
 * @returns {Promise<Map<string, { events: number, complete: boolean, values: Map<string, number> }>>} By property name.
 */
export async function eventCounts(conn, eventName, from, to) {
  const url = new URL(`${API}/sites/${conn.site}/events/properties`);
  url.search = String(new URLSearchParams({ eventName, from, to, timezone: 'UTC' }));
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${conn.key}`, accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`TrimStats answered ${response.status} for the event "${eventName}"`);
  const body = await response.json();

  const properties = new Map();
  for (const p of Array.isArray(body?.properties) ? body.properties : []) {
    if (typeof p?.key !== 'string' || !Array.isArray(p.values)) continue;
    const values = new Map();
    for (const v of p.values) {
      const n = Number(v?.events);
      if (Number.isFinite(n) && n > 0) values.set(String(v.value), n);
    }
    properties.set(p.key, {
      events: Number(p.events) || 0,
      complete: !(Number(p.distinctValues) > p.values.length),
      values,
    });
  }
  return properties;
}
