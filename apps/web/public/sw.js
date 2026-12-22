// Thumbcade service worker. Small on purpose.
//
// It makes repeat visits fast and keeps the site usable on a bad connection:
//   - pages: network first, and the saved copy if the network fails
//   - files with a version in the URL (scripts, posters, previews): saved copy first
//
// Game bundles load in sandboxed iframes, which a service worker does not
// control. The browser's own HTTP cache keeps them.

const VERSION = 'tc-1';
const PAGES = `${VERSION}-pages`;
const ASSETS = `${VERSION}-assets`;
const MAX_ASSETS = 120;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(PAGES)
      .then((cache) => cache.add('/'))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (const key of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(key);
}

async function pageFirstNetwork(request) {
  const cache = await caches.open(PAGES);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return (await cache.match(request)) || (await cache.match('/')) || Response.error();
  }
}

async function assetFirstCache(request) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // Video comes in ranges (status 206). The Cache API cannot keep those.
  if (response.status === 200) {
    cache.put(request, response.clone());
    trim(ASSETS, MAX_ASSETS);
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/feed.json') return;

  // Only the page itself. A game iframe must never get a saved copy of the feed in place of its game.
  if (request.mode === 'navigate' && request.destination === 'document') {
    event.respondWith(pageFirstNetwork(request));
    return;
  }
  const versioned = url.pathname.startsWith('/_astro/') || (url.pathname.startsWith('/games/') && url.searchParams.has('v'));
  if (versioned && !request.headers.has('range')) {
    event.respondWith(assetFirstCache(request));
  }
});
