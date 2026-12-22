#!/usr/bin/env node
/**
 * Size check. The budgets of the blueprint are release conditions: a build that
 * exceeds one does not ship.
 *
 *   node tools/check-size.mjs             check the built site
 *   node tools/check-size.mjs --no-media  do not fail for a missing poster or preview
 *
 * Run `npm run build:games` and `npm run build:web` first. `npm run build` does all three.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { BUDGET, GENERATED_DIR, WEB_DIST, exists, formatBytes } from './lib/games.mjs';

const allowNoMedia = process.argv.includes('--no-media');
const problems = [];
const gzip = (data) => zlib.gzipSync(data, { level: 9 }).length;
const pad = (s, n) => String(s).padStart(n);

const catalogFile = path.join(GENERATED_DIR, 'catalog.json');
if (!(await exists(catalogFile))) {
  console.error('No catalog. Run `npm run build:games` first.');
  process.exit(1);
}
const { games } = JSON.parse(await fs.readFile(catalogFile, 'utf8'));

console.log('Games                 bundle     poster    preview');
for (const g of games) {
  const flags = [];
  if (g.size.bundle > BUDGET.bundle) {
    problems.push(`${g.slug}: the bundle is ${formatBytes(g.size.bundle)}, and the limit is ${formatBytes(BUDGET.bundle)}`);
    flags.push('bundle');
  } else if (g.size.bundle > BUDGET.firstFrame) {
    // One file is the whole game, so this is also what downloads before the first frame.
    problems.push(`${g.slug}: ${formatBytes(g.size.bundle)} must download before the first frame, and the limit is ${formatBytes(BUDGET.firstFrame)}`);
    flags.push('first frame');
  }
  if (!g.poster) {
    if (!allowNoMedia) problems.push(`${g.slug}: no poster. Run \`npm run capture -- ${g.slug}\``);
    flags.push('no poster');
  } else if (g.size.poster > BUDGET.poster) {
    problems.push(`${g.slug}: the poster is ${formatBytes(g.size.poster)}, and the limit is ${formatBytes(BUDGET.poster)}`);
    flags.push('poster');
  }
  if (!g.preview) {
    if (!allowNoMedia) problems.push(`${g.slug}: no preview. Run \`npm run capture -- ${g.slug}\``);
    flags.push('no preview');
  } else if (g.size.preview > BUDGET.preview) {
    problems.push(`${g.slug}: the preview is ${formatBytes(g.size.preview)}, and the limit is ${formatBytes(BUDGET.preview)}`);
    flags.push('preview');
  }
  console.log(
    `  ${g.slug.padEnd(16)} ${pad(formatBytes(g.size.bundle), 9)}  ${pad(g.poster ? formatBytes(g.size.poster) : '-', 9)}  ${pad(g.preview ? formatBytes(g.size.preview) : '-', 9)}${flags.length ? `   <- ${flags.join(', ')}` : ''}`,
  );
}

// The feed shell: the HTML of the feed page and each script and style sheet it loads.
const indexFile = path.join(WEB_DIST, 'index.html');
if (!(await exists(indexFile))) {
  problems.push('apps/web/dist/index.html is missing. Run `npm run build:web`.');
} else {
  const html = await fs.readFile(indexFile, 'utf8');
  const parts = [{ name: 'index.html', bytes: gzip(html) }];
  const refs = new Set();
  for (const m of html.matchAll(/<script[^>]+src="([^"]+)"/g)) refs.add(m[1]);
  for (const m of html.matchAll(/<link[^>]+rel="(?:stylesheet|modulepreload)"[^>]+href="([^"]+)"/g)) refs.add(m[1]);
  const seen = new Set();
  const follow = async (ref) => {
    if (!ref.startsWith('/') || seen.has(ref)) return;
    seen.add(ref);
    const file = path.join(WEB_DIST, ref.split('?')[0]);
    if (!(await exists(file))) return;
    const data = await fs.readFile(file);
    parts.push({ name: path.basename(file), bytes: gzip(data) });
    // Scripts that this script imports.
    if (file.endsWith('.js')) {
      for (const m of data.toString().matchAll(/from\s*["'](\.[^"']+)["']|import\s*\(?["'](\.[^"']+)["']/g)) {
        await follow(path.posix.join(path.posix.dirname(ref), m[1] ?? m[2]));
      }
    }
  };
  for (const ref of refs) await follow(ref);

  const total = parts.reduce((sum, p) => sum + p.bytes, 0);
  console.log('\nFeed shell (compressed)');
  for (const p of parts) console.log(`  ${p.name.padEnd(52)} ${pad(formatBytes(p.bytes), 9)}`);
  console.log(`  ${'total'.padEnd(52)} ${pad(formatBytes(total), 9)}   limit ${formatBytes(BUDGET.shell)}`);
  if (total > BUDGET.shell) {
    problems.push(`the feed shell is ${formatBytes(total)}, and the limit is ${formatBytes(BUDGET.shell)}`);
  }
}

if (problems.length) {
  console.error(`\n${problems.length} size problem${problems.length === 1 ? '' : 's'}:`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('\nAll sizes are inside the budgets.');
