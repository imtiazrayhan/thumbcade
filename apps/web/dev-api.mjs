// Runs the functions from /api inside `astro dev`, so the event endpoint and
// feed.json work locally with no Vercel CLI. In production Vercel serves them.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api');
const ROUTES = {
  '/api/events': 'events.js',
  '/api/feed': 'feed.js',
  '/feed.json': 'feed.js',
};

export function devApi() {
  return {
    name: 'thumbcade-dev-api',
    hooks: {
      'astro:server:setup'({ server }) {
        server.middlewares.use(async (req, res, next) => {
          const url = new URL(req.url ?? '/', 'http://localhost');
          const file = ROUTES[url.pathname];
          if (!file) return next();
          try {
            const mod = await import(`${pathToFileURL(path.join(API_DIR, file)).href}?t=${Date.now()}`);
            const handler = mod[req.method ?? 'GET'];
            if (!handler) {
              res.statusCode = 405;
              return res.end();
            }
            const chunks = [];
            for await (const chunk of req) chunks.push(chunk);
            const request = new Request(`http://${req.headers.host}${req.url}`, {
              method: req.method,
              headers: req.headers,
              body: chunks.length ? Buffer.concat(chunks) : undefined,
            });
            const response = await handler(request);
            res.statusCode = response.status;
            response.headers.forEach((value, key) => res.setHeader(key, value));
            res.end(Buffer.from(await response.arrayBuffer()));
          } catch (err) {
            res.statusCode = 500;
            res.end(String(err?.stack ?? err));
          }
        });
      },
    },
  };
}
