// A small static file server for the tools. No dependencies.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

async function fileAt(root, urlPath) {
  const clean = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, '');
  const candidates = [clean, path.join(clean, 'index.html'), `${clean}.html`];
  for (const c of candidates) {
    const file = path.join(root, c);
    if (!file.startsWith(root)) continue;
    try {
      const stat = await fs.stat(file);
      if (stat.isFile()) return file;
    } catch {
      /* try the next one */
    }
  }
  return null;
}

/**
 * @param {object} options
 * @param {string} options.root Folder to serve.
 * @param {(req: http.IncomingMessage, res: http.ServerResponse, url: URL) => Promise<boolean> | boolean} [options.handle]
 *   Runs before the file lookup. Return true if it answered the request.
 * @param {number} [options.port] 0 picks a free port.
 */
export async function startServer({ root, handle, port = 0 }) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (handle && (await handle(req, res, url))) return;
      const file = await fileAt(root, url.pathname);
      if (!file) {
        const notFound = await fileAt(root, '/404.html');
        res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
        res.end(notFound ? await fs.readFile(notFound) : 'Not found');
        return;
      }
      const data = await fs.readFile(file);
      const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
      // Video needs range requests in Safari, and it is cheap to support.
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
        res.writeHead(206, {
          'content-type': type,
          'content-range': `bytes ${start}-${end}/${data.length}`,
          'accept-ranges': 'bytes',
          'content-length': end - start + 1,
        });
        res.end(data.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, { 'content-type': type, 'content-length': data.length, 'accept-ranges': 'bytes' });
      res.end(data);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(err?.stack ?? err));
    }
  });
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  return {
    origin: `http://127.0.0.1:${address.port}`,
    port: address.port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
