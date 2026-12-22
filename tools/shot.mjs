#!/usr/bin/env node
/**
 * Screenshots of a game playing itself, for a quick look while you build it.
 *
 *   node tools/shot.mjs tall-order            frames at 1, 4, 10 and 25 seconds of demo play
 *   node tools/shot.mjs tall-order 2 6 30     frames at the times you give
 *   node tools/shot.mjs tall-order --idle     the first frame, before play starts
 *
 * Files go to tools/.tmp/shots/. Run `npm run build:games` first.
 */
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OUT_DIR, ROOT } from './lib/games.mjs';

const args = process.argv.slice(2);
const slug = args.find((a) => !a.startsWith('--') && Number.isNaN(Number(a)));
const idle = args.includes('--idle');
const times = args.map(Number).filter((n) => !Number.isNaN(n));
if (!slug) {
  console.error('Usage: node tools/shot.mjs <slug> [seconds ...] [--idle]');
  process.exit(1);
}
const stops = times.length ? times.sort((a, b) => a - b) : [1, 4, 10, 25];
const outDir = path.join(ROOT, 'tools/.tmp/shots');
await fs.mkdir(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

const file = pathToFileURL(path.join(OUT_DIR, slug, 'index.html')).href;
if (idle) {
  // A demo that never gets a frame: this is what the feed shows under the poster.
  await page.goto(`${file}?demo=1&capture=1&seed=7`);
  const out = path.join(outDir, `${slug}-idle.png`);
  await page.screenshot({ path: out });
  console.log(out);
} else {
  await page.goto(`${file}?demo=1&capture=1&seed=7`);
  let t = 0;
  let rounds = 0;
  let best = 0;
  for (const stop of stops) {
    const stats = await page.evaluate(
      ({ from, to }) => {
        let rounds = 0;
        let best = 0;
        let was = window.__tc.state();
        for (let t = from; t < to; t += 1 / 60) {
          window.__tc.step(1 / 60);
          const now = window.__tc.state();
          if (was === 'playing' && now === 'over') rounds++;
          best = Math.max(best, window.__tc.score());
          was = now;
        }
        return { rounds, best, score: window.__tc.score(), state: window.__tc.state() };
      },
      { from: t, to: stop },
    );
    t = stop;
    rounds += stats.rounds;
    best = Math.max(best, stats.best);
    const out = path.join(outDir, `${slug}-${String(stop).padStart(3, '0')}s.png`);
    await page.screenshot({ path: out });
    console.log(`${out}   score ${stats.score}, ${stats.state}`);
  }
  console.log(`Demo: ${rounds} round(s) ended in ${t} s, best score ${best}.`);
}
if (errors.length) console.error(`Errors:\n  ${errors.join('\n  ')}`);
await browser.close();
process.exit(errors.length ? 1 : 0);
