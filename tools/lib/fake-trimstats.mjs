// A stand-in for the TrimStats Stats API, for the tests. A test gives it a list
// of custom events, and it answers `GET /v1/sites/{site}/events/properties` the
// way TrimStats does: for each property of an event, the most frequent values
// with their counts. While it is installed, no request leaves the machine.

export const FAKE_KEY = 'ts_live_test_key';
const HOST = 'https://collect.trimstats.com';
/** TrimStats gives this many properties of an event at most, and this many values of a property. */
const MAX_KEYS = 20;
const MAX_VALUES = 25;

const today = () => new Date().toISOString().slice(0, 10);

function breakdown(events) {
  const keys = new Map();
  for (const e of events) {
    for (const [key, value] of Object.entries(e.props ?? {})) {
      // TrimStats does not count a property with no value.
      if (value === null || value === undefined) continue;
      if (!keys.has(key)) keys.set(key, { events: 0, values: new Map() });
      const k = keys.get(key);
      const n = e.count ?? 1;
      k.events += n;
      k.values.set(String(value), (k.values.get(String(value)) ?? 0) + n);
    }
  }
  return [...keys]
    .sort((a, b) => b[1].events - a[1].events)
    .slice(0, MAX_KEYS)
    .map(([key, k]) => ({
      key,
      events: k.events,
      distinctValues: k.values.size,
      values: [...k.values]
        .sort((a, b) => b[1] - a[1])
        .slice(0, MAX_VALUES)
        .map(([value, events]) => ({ value, visitors: 1, events })),
    }));
}

/**
 * Puts the stand-in in the place of `fetch`.
 *
 * @param {{ name: string, props?: Record<string, unknown>, day?: string, count?: number }[]} [events]
 *   `day` is a UTC day as 2026-12-22, and today if it is absent. `count` is the number of equal events.
 * @returns The stand-in. Add to `events`, set `status` to make each answer an error,
 *   read `requests`, and call `restore()` at the end.
 */
export function fakeTrimStats(events = []) {
  const original = globalThis.fetch;
  const fake = {
    events,
    status: 200,
    /** One entry for each request: the address, and the Authorization header. */
    requests: [],
    restore() {
      globalThis.fetch = original;
    },
  };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    if (url.origin !== HOST) throw new Error(`A test asked for ${url.origin}. Only the TrimStats stand-in is allowed.`);
    const authorization = new Headers(init.headers).get('authorization');
    fake.requests.push({ url, authorization });
    if (fake.status !== 200) return Response.json({ error: 'stand-in error' }, { status: fake.status });
    if (authorization !== `Bearer ${FAKE_KEY}`) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (!/^\/v1\/sites\/[0-9a-f-]{36}\/events\/properties$/.test(url.pathname)) return Response.json({ error: 'Not found' }, { status: 404 });
    const name = url.searchParams.get('eventName');
    const from = url.searchParams.get('from');
    const to = url.searchParams.get('to');
    const inRange = fake.events.filter((e) => {
      const day = e.day ?? today();
      return e.name === name && day >= from && day <= to;
    });
    return Response.json({ eventName: name, range: { from, to }, properties: breakdown(inRange) });
  };
  return fake;
}
