#!/usr/bin/env node
/**
 * Serves the built site the way production does: the static files from
 * apps/web/dist, and the functions from /api.
 *
 *   npm run build && npm run preview
 *   PORT=5000 npm run preview
 *
 * With no Redis variables in the environment the event endpoint accepts
 * events and counts nothing, the same as an unconnected deployment.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, WEB_DIST, exists } from './lib/games.mjs';
import { startServer } from './lib/server.mjs';

const ROUTES = {
  '/api/events': 'events.js',
  '/api/feed': 'feed.js',
  '/feed.json': 'feed.js',
};

/** Runs a function from /api for a Node request. Used by the preview server and by the tests. */
export async function handleApi(req, res, url) {
  const file = ROUTES[url.pathname];
  if (!file) return false;
  const mod = await import(pathToFileURL(path.join(ROOT, 'api', file)).href);
  const handler = mod[req.method ?? 'GET'];
  if (!handler) {
    res.writeHead(405);
    res.end();
    return true;
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = new Request(`http://${req.headers.host}${req.url}`, {
    method: req.method,
    headers: req.headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
  const response = await handler(request);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
  return true;
}

/**
 * The header rules of vercel.json, so the preview and the tests get the same
 * response headers as production. It knows the two things those rules use:
 * `(.*)` in a path, and a `has` condition on a query parameter.
 */
async function headerRules() {
  const config = JSON.parse(await fs.readFile(path.join(ROOT, 'vercel.json'), 'utf8'));
  return (config.headers ?? []).map((rule) => ({
    pattern: new RegExp(`^${rule.source.replace(/[.+?^${}|[\]\\]/g, '\\$&').replace(/\(\\\.\*\)/g, '.*')}$`),
    query: (rule.has ?? []).filter((h) => h.type === 'query').map((h) => h.key),
    headers: rule.headers,
  }));
}

export async function serveSite(port = 0) {
  if (!(await exists(path.join(WEB_DIST, 'index.html')))) {
    throw new Error('apps/web/dist is empty. Run `npm run build` first.');
  }
  const rules = await headerRules();
  return startServer({
    root: WEB_DIST,
    port,
    async handle(req, res, url) {
      for (const rule of rules) {
        if (rule.pattern.test(url.pathname) && rule.query.every((key) => url.searchParams.has(key))) {
          for (const h of rule.headers) res.setHeader(h.key, h.value);
        }
      }
      return handleApi(req, res, url);
    },
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await serveSite(Number(process.env.PORT) || 4321);
  console.log(`Thumbcade preview: ${server.origin}`);
}
