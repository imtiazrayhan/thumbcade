#!/usr/bin/env node
/**
 * Preview capture. Records each game while it plays itself (`?demo=1`) and
 * writes three files next to the game source:
 *
 *   preview.mp4   a 4 second muted loop, 300 KB maximum
 *   poster.webp   the first frame of the loop, 40 KB maximum
 *   og.jpg        the share image for the game page, 1200 x 630
 *
 *   node tools/capture-previews.mjs               all games
 *   node tools/capture-previews.mjs tall-order    one game or more
 *   node tools/capture-previews.mjs --missing     only games with a missing file
 *
 * The demo is stepped one frame at a time, so the result does not depend on how
 * fast this computer is, and the same seed always gives the same clip.
 * It needs ffmpeg with libx264. Run `npm run build:games` first.
 *
 * A game can set the start and the seed in game.json:
 *   "capture": { "from": 2, "seed": 7 }
 */
import { chromium } from 'playwright';
import sharp from 'sharp';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BUDGET, GAMES_DIR, OUT_DIR, exists, formatBytes, listSlugs, readCategories, readManifest } from './lib/games.mjs';

const FPS = 30;
const SECONDS = 4;
const VIEW = { width: 360, height: 640 };
const VIDEO = { width: 540, height: 960 };
const POSTER = { width: 720, height: 1280 };

const args = process.argv.slice(2);
const missingOnly = args.includes('--missing');
const only = args.filter((a) => !a.startsWith('--'));

function encode(frames, crf, outFile) {
  return new Promise((resolve, reject) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'png', '-i', '-',
        '-vf', `scale=${VIDEO.width}:${VIDEO.height}:flags=lanczos`,
        '-c:v', 'libx264', '-profile:v', 'main', '-pix_fmt', 'yuv420p',
        '-preset', 'veryslow', '-crf', String(crf),
        // The whole index goes to the start of the file, so the loop plays before the download ends.
        '-movflags', '+faststart', '-an', outFile,
      ],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    );
    let err = '';
    ff.stderr.on('data', (d) => (err += d));
    ff.on('error', (e) => reject(new Error(`Could not run ffmpeg: ${e.message}`)));
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed: ${err.trim()}`))));
    for (const frame of frames) ff.stdin.write(frame);
    ff.stdin.end();
  });
}

async function writePoster(frame, outFile) {
  // Lower the quality until the file is inside the budget.
  for (const quality of [88, 80, 72, 64, 56, 48, 40]) {
    const data = await sharp(frame).resize(POSTER.width, POSTER.height).webp({ quality, effort: 6 }).toBuffer();
    if (data.length <= BUDGET.poster || quality === 40) {
      await fs.writeFile(outFile, data);
      return data.length;
    }
  }
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function ogPage(manifest, category, frame) {
  const img = `data:image/png;base64,${frame.toString('base64')}`;
  return `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0}
    body{width:1200px;height:630px;display:flex;align-items:center;gap:64px;padding:0 84px;overflow:hidden;
      font-family:ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",system-ui,sans-serif;color:#fff;
      background:radial-gradient(120% 120% at 20% 30%, ${manifest.theme ?? '#222'}, #0c0b12 85%)}
    .text{flex:1;min-width:0}
    .cat{display:inline-block;padding:6px 16px;border-radius:99px;background:${manifest.accent ?? '#ffd23f'};color:#17130a;font-size:24px;font-weight:800}
    h1{margin:22px 0 18px;font-size:96px;line-height:1;letter-spacing:-4px;font-weight:800}
    p{font-size:32px;line-height:1.3;color:rgba(255,255,255,.82);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
    .brand{display:flex;align-items:center;gap:12px;margin-top:34px;font-size:30px;font-weight:800;letter-spacing:-1px}
    .mark{width:44px;height:44px;border-radius:13px;background:#ffd23f}
    .phone{flex:none;width:290px;height:516px;border-radius:34px;overflow:hidden;border:6px solid rgba(255,255,255,.16);
      box-shadow:0 40px 90px rgba(0,0,0,.6);transform:rotate(4deg)}
    .phone img{width:100%;height:100%;object-fit:cover;display:block}
  </style><div class="text"><span class="cat">${esc(category)}</span><h1>${esc(manifest.title)}</h1><p>${esc(manifest.description)}</p>
  <div class="brand"><span class="mark"></span>Play free on thumbcade</div></div>
  <div class="phone"><img src="${img}"></div>`;
}

const categories = await readCategories();
let slugs = (await listSlugs()).filter((s) => only.length === 0 || only.includes(s));
if (missingOnly) {
  const keep = [];
  for (const slug of slugs) {
    const dir = path.join(GAMES_DIR, slug);
    const m = await readManifest(slug);
    const all = await Promise.all([m.poster, m.preview, 'og.jpg'].map((f) => exists(path.join(dir, f))));
    if (all.includes(false)) keep.push(slug);
  }
  slugs = keep;
}
if (slugs.length === 0) {
  console.log('Nothing to capture.');
  process.exit(0);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
let failed = 0;

for (const slug of slugs) {
  const manifest = await readManifest(slug);
  const dir = path.join(GAMES_DIR, slug);
  const from = manifest.capture?.from ?? 2;
  const seed = manifest.capture?.seed ?? 7;
  const built = path.join(OUT_DIR, slug, 'index.html');
  if (!(await exists(built))) {
    console.error(`FAIL  ${slug}: not built. Run \`npm run build:games\`.`);
    failed++;
    continue;
  }

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${pathToFileURL(built).href}?demo=1&capture=1&seed=${seed}`);
  // Play up to the start of the recording.
  await page.evaluate((n) => {
    for (let i = 0; i < n; i++) window.__tc.step(1 / 60);
  }, Math.round(from * 60));

  const frames = [];
  for (let i = 0; i < FPS * SECONDS; i++) {
    frames.push(await page.screenshot({ type: 'png' }));
    await page.evaluate(() => {
      window.__tc.step(1 / 60);
      window.__tc.step(1 / 60);
    });
  }
  await page.close();
  if (errors.length) {
    console.error(`FAIL  ${slug}: ${errors[0]}`);
    failed++;
    continue;
  }

  // Raise the compression until the loop is inside the budget.
  const previewFile = path.join(dir, manifest.preview);
  let previewBytes = 0;
  for (const crf of [21, 24, 27, 30, 33, 36, 40]) {
    await encode(frames, crf, previewFile);
    previewBytes = (await fs.stat(previewFile)).size;
    if (previewBytes <= BUDGET.preview) break;
  }

  const posterBytes = await writePoster(frames[0], path.join(dir, manifest.poster));

  const og = await context.newPage();
  await og.setViewportSize({ width: 1200, height: 630 });
  const categoryName = categories.find((c) => c.id === manifest.category)?.name ?? manifest.category;
  await og.setContent(ogPage(manifest, categoryName, frames[Math.floor(frames.length * 0.5)]));
  const ogData = await og.screenshot({ type: 'jpeg', quality: 84, clip: { x: 0, y: 0, width: 1200, height: 630 } });
  // The page is drawn at 2x. A share image is 1200 x 630.
  await sharp(ogData).resize(1200, 630).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(dir, 'og.jpg'));
  await og.close();

  const over = previewBytes > BUDGET.preview || posterBytes > BUDGET.poster;
  if (over) failed++;
  console.log(
    `${over ? 'FAIL' : 'ok  '}  ${slug.padEnd(16)} preview ${formatBytes(previewBytes).padStart(9)}   poster ${formatBytes(posterBytes).padStart(8)}`,
  );
}

await browser.close();
if (failed) {
  console.error(`\n${failed} game${failed === 1 ? '' : 's'} failed.`);
  process.exit(1);
}
console.log('\nRun `npm run build:games` to put the new files into the site.');
