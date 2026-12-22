#!/usr/bin/env node
/**
 * Builds each game into one self-contained index.html.
 *
 *   games/{slug}/main.ts + kit + SDK  →  apps/web/public/games/{slug}/index.html
 *
 * The script is inline on purpose. A game runs in a sandboxed iframe with an
 * opaque origin, where a module script from a second file is a cross-origin
 * request. One file needs no CORS, makes one request, and lets a Content
 * Security Policy forbid every network call the game could try to make.
 *
 * It also writes apps/web/src/generated/catalog.json, which the site builds its
 * pages from.
 *
 *   node tools/build-games.mjs               build all games
 *   node tools/build-games.mjs tall-order    build one game or more, and leave the catalog as it is
 *   node tools/build-games.mjs --watch       build, then build again on each change
 */
import { build } from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { watch } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  GAMES_DIR,
  GENERATED_DIR,
  OUT_DIR,
  ROOT,
  checkManifest,
  exists,
  formatBytes,
  listSlugs,
  readCategories,
  readManifest,
} from './lib/games.mjs';

const watchMode = process.argv.includes('--watch');
/** Slugs on the command line: build only these, and leave the catalog as it is. */
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const sha256 = (data) => crypto.createHash('sha256').update(data);

const STYLE =
  'html,body{margin:0;height:100%;overflow:hidden;background:BG;touch-action:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}' +
  'canvas{display:block;width:100%;height:100%;touch-action:none;outline:none}';

function page({ title, bg, js }) {
  const style = STYLE.replace('BG', bg);
  // Hashes, not 'unsafe-inline': only this script and this style can run.
  const csp = [
    "default-src 'none'",
    `script-src 'sha256-${sha256(js).digest('base64')}'`,
    `style-src 'sha256-${sha256(style).digest('base64')}'`,
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">' +
    `<meta http-equiv="Content-Security-Policy" content="${csp}">` +
    '<meta name="robots" content="noindex">' +
    `<title>${escapeHtml(title)}</title><style>${style}</style></head>` +
    `<body><canvas id="c"></canvas><script>${js}</script></body></html>\n`
  );
}

async function buildGame(slug, categories) {
  const dir = path.join(GAMES_DIR, slug);
  const manifest = await readManifest(slug);
  const problems = checkManifest(slug, manifest, categories);
  if (problems.length) throw new Error(`games/${slug}/game.json:\n  - ${problems.join('\n  - ')}`);

  const entry = (await exists(path.join(dir, 'main.ts'))) ? 'main.ts' : 'main.js';
  const result = await build({
    entryPoints: [path.join(dir, entry)],
    bundle: true,
    minify: true,
    format: 'iife',
    target: ['es2020'],
    write: false,
    legalComments: 'none',
    logLevel: 'silent',
    absWorkingDir: ROOT,
  });
  // The text "</script" inside the code would end the inline script element.
  const js = result.outputFiles[0].text.trim().replace(/<\/script/gi, '<\\/script');
  const html = page({ title: manifest.title, bg: manifest.theme ?? '#111', js });

  const out = path.join(OUT_DIR, slug);
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, 'index.html'), html);

  // Media is made by `npm run capture` and lives next to the game source.
  const media = {};
  const hash = sha256(html);
  for (const [key, file] of [
    ['poster', manifest.poster],
    ['preview', manifest.preview],
    ['og', 'og.jpg'],
  ]) {
    const src = path.join(dir, file);
    if (await exists(src)) {
      const data = await fs.readFile(src);
      hash.update(data);
      await fs.writeFile(path.join(out, file), data);
      media[key] = { file, bytes: data.length };
    } else {
      await fs.rm(path.join(out, file), { force: true });
    }
  }
  const v = hash.digest('hex').slice(0, 10);

  return {
    slug,
    title: manifest.title,
    description: manifest.description,
    howToPlay: manifest.howToPlay,
    category: manifest.category,
    tags: manifest.tags,
    input: manifest.input,
    version: manifest.version,
    added: manifest.added ?? '2026-12-22',
    theme: manifest.theme ?? '#111111',
    accent: manifest.accent ?? '#ffd23f',
    arrows: manifest.arrows === true,
    prior: manifest.prior ?? 0.5,
    hash: v,
    src: `/games/${slug}/index.html?v=${v}`,
    poster: media.poster ? `/games/${slug}/${media.poster.file}?v=${v}` : null,
    preview: media.preview ? `/games/${slug}/${media.preview.file}?v=${v}` : null,
    og: media.og ? `/games/${slug}/og.jpg` : null,
    size: {
      bundle: zlib.gzipSync(html, { level: 9 }).length,
      raw: Buffer.byteLength(html),
      poster: media.poster?.bytes ?? 0,
      preview: media.preview?.bytes ?? 0,
    },
  };
}

async function buildAll() {
  const started = Date.now();
  const categories = await readCategories();
  const all = await listSlugs();
  const slugs = only.length ? all.filter((s) => only.includes(s)) : all;
  if (slugs.length === 0) throw new Error(only.length ? `No game named ${only.join(', ')} in games/.` : 'No games found in games/.');

  const games = [];
  const failures = [];
  for (const slug of slugs) {
    try {
      games.push(await buildGame(slug, categories));
    } catch (err) {
      const detail = err.errors?.length
        ? err.errors.map((e) => `${e.location?.file ?? ''}:${e.location?.line ?? ''} ${e.text}`).join('\n  ')
        : err.message;
      failures.push(`${slug}: ${detail}`);
    }
  }

  if (only.length === 0) {
    // Remove the output of a game that no longer exists.
    if (await exists(OUT_DIR)) {
      for (const e of await fs.readdir(OUT_DIR, { withFileTypes: true })) {
        if (e.isDirectory() && !slugs.includes(e.name)) await fs.rm(path.join(OUT_DIR, e.name), { recursive: true });
      }
    }
    await fs.mkdir(GENERATED_DIR, { recursive: true });
    await fs.writeFile(
      path.join(GENERATED_DIR, 'catalog.json'),
      JSON.stringify({ categories, games }, null, 2) + '\n',
    );
  }

  for (const g of games) {
    const media = `${g.poster ? 'poster' : 'NO POSTER'}, ${g.preview ? 'preview' : 'NO PREVIEW'}`;
    console.log(`  ${g.slug.padEnd(16)} ${formatBytes(g.size.bundle).padStart(9)} gzip   ${media}`);
  }
  console.log(`Built ${games.length} game${games.length === 1 ? '' : 's'} in ${Date.now() - started} ms.`);
  if (failures.length) {
    console.error(`\n${failures.length} game${failures.length === 1 ? '' : 's'} did not build:\n- ${failures.join('\n- ')}`);
    return false;
  }
  return true;
}

const ok = await buildAll();
if (!watchMode) {
  process.exit(ok ? 0 : 1);
} else {
  console.log('Watching games/ and packages/ for changes.');
  let timer = null;
  let busy = false;
  const again = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (busy) return again();
      busy = true;
      try {
        await buildAll();
      } catch (err) {
        console.error(err.message);
      }
      busy = false;
    }, 120);
  };
  for (const dir of [GAMES_DIR, path.join(ROOT, 'packages')]) {
    watch(dir, { recursive: true }, (_event, file) => {
      // Media files change when the capture tool runs. They need a new build too.
      if (file && !file.includes('node_modules')) again();
    });
  }
}
