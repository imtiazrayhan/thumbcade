#!/usr/bin/env node
/**
 * Contract check. Loads each built game the way the feed does, in a sandboxed
 * iframe, and fails if the game breaks a rule of the game contract.
 *
 *   node tools/check-contract.mjs                 all games
 *   node tools/check-contract.mjs tall-order      one game or more
 *
 * For each game it checks:
 *   1. `ready` arrives, in less than 1 second.
 *   2. `play` gives `start`. `pause` stops the clock. `resume` starts it again.
 *   3. The end of a round gives `gameover` with a number.
 *   4. `restart` gives a new round with score 0, with no page reload.
 *   5. The game makes no network request.
 *   6. 90 seconds of self-play in demo mode: no error, and the demo scores points.
 *   7. 60 seconds of random input: no error.
 *
 * Run `npm run build:games` first.
 */
import { chromium, webkit } from 'playwright';
import { OUT_DIR, listSlugs } from './lib/games.mjs';
import { startServer } from './lib/server.mjs';

const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const slugs = (await listSlugs()).filter((s) => only.length === 0 || only.includes(s));
if (slugs.length === 0) {
  console.error('No games to check.');
  process.exit(1);
}

const HARNESS = `<!doctype html><meta charset="utf-8"><title>harness</title>
<style>html,body{margin:0;height:100%}iframe{border:0;width:360px;height:640px;display:block}</style>
<script>
  window.log = [];
  window.t0 = performance.now();
  const slug = new URLSearchParams(location.search).get('slug');
  addEventListener('message', (e) => {
    const m = e.data;
    if (m && m.tc === 1) window.log.push({ type: m.type, data: m.data, t: performance.now() - window.t0 });
  });
  addEventListener('DOMContentLoaded', () => {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('allow', 'autoplay');
    f.src = '/' + slug + '/index.html';
    document.body.appendChild(f);
    window.send = (type, data) => f.contentWindow.postMessage({ tc: 1, type, data }, '*');
  });
</script>`;

const server = await startServer({
  root: OUT_DIR,
  handle(req, res, url) {
    if (url.pathname !== '/__harness') return false;
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(HARNESS);
    return true;
  },
});

// `--webkit` checks the games in the engine of Safari. Install it one time: npx playwright install webkit
const browser = await (process.argv.includes('--webkit') ? webkit : chromium).launch();
const context = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;

async function checkGame(slug) {
  const problems = [];
  const notes = [];
  const errors = [];
  const fail = (msg) => problems.push(msg);

  // ---- 1 to 5: the message contract, in a sandboxed iframe ----
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const gameRequests = [];
  page.on('request', (r) => {
    if (r.frame() !== page.mainFrame()) gameRequests.push(r.url());
  });

  const seen = (type, from = 0) => page.evaluate(([t, i]) => window.log.slice(i).find((m) => m.type === t) ?? null, [type, from]);
  const logSize = () => page.evaluate(() => window.log.length);
  const waitFor = async (type, from, timeout) => {
    try {
      await page.waitForFunction(([t, i]) => window.log.slice(i).some((m) => m.type === t), [type, from], { timeout });
      return await seen(type, from);
    } catch {
      return null;
    }
  };
  const send = (type, data) => page.evaluate(([t, d]) => window.send(t, d), [type, data]);

  await page.goto(`${server.origin}/__harness?slug=${slug}`);
  const ready = await waitFor('ready', 0, 5000);
  if (!ready) {
    fail('no `ready` message in 5 seconds');
  } else {
    notes.push(`ready ${Math.round(ready.t)} ms`);
    if (ready.t > 1000) fail(`\`ready\` took ${Math.round(ready.t)} ms. The limit is 1000 ms.`);
    const frame = page.frames().find((f) => f !== page.mainFrame());
    const inGame = (fn) => frame.evaluate(fn);

    await send('mute', true);
    let mark = await logSize();
    await send('play');
    if (!(await waitFor('start', mark, 1500))) fail('`play` did not give a `start` message');
    await sleep(250);
    if ((await inGame(() => window.__tc.state())) !== 'playing') fail('the game is not in the playing state after `play`');

    await send('pause');
    await sleep(80);
    const pausedAt = await inGame(() => window.__tc.time());
    await sleep(250);
    if ((await inGame(() => window.__tc.time())) !== pausedAt) fail('the game clock still runs after `pause`');

    await send('resume');
    await sleep(250);
    if (!((await inGame(() => window.__tc.time())) > pausedAt)) fail('the game clock does not run after `resume`');

    mark = await logSize();
    await inGame(() => window.__tc.end());
    const over = await waitFor('gameover', mark, 3000);
    if (!over) fail('the end of the round did not give a `gameover` message');
    else if (typeof over.data !== 'number' || !Number.isFinite(over.data)) fail('`gameover` did not carry a number');

    mark = await logSize();
    await send('restart');
    if (!(await waitFor('start', mark, 1500))) fail('`restart` did not give a `start` message');
    await sleep(120);
    const after = await inGame(() => ({ state: window.__tc.state(), score: window.__tc.score() }));
    if (after.state !== 'playing') fail('the game is not in the playing state after `restart`');
    if (after.score !== 0) fail(`the score is ${after.score} after \`restart\`. It must be 0.`);

    const extra = gameRequests.filter((u) => !u.includes(`/${slug}/index.html`));
    if (extra.length) fail(`the game made network requests: ${extra.slice(0, 3).join(', ')}`);
  }
  await page.close();

  // ---- 6: self-play ----
  const demo = await context.newPage();
  demo.on('pageerror', (e) => errors.push(`demo: ${e.message}`));
  await demo.goto(`${server.origin}/${slug}/index.html?demo=1&capture=1&seed=11`);
  const soak = await demo.evaluate(() => {
    let rounds = 0;
    let best = 0;
    let total = 0;
    let was = window.__tc.state();
    for (let i = 0; i < 90 * 60; i++) {
      window.__tc.step(1 / 60);
      const now = window.__tc.state();
      if (was === 'playing' && now === 'over') {
        rounds++;
        total += window.__tc.score();
      }
      best = Math.max(best, window.__tc.score());
      was = now;
    }
    return { rounds, best, mean: rounds ? total / rounds : null };
  });
  if (soak.best <= 0) fail('the demo scored no points in 90 seconds. The demo player does not work.');
  notes.push(`demo best ${soak.best}, ${soak.rounds} round${soak.rounds === 1 ? '' : 's'} in 90 s`);
  await demo.close();

  // ---- 7: random input ----
  const fuzz = await context.newPage();
  fuzz.on('pageerror', (e) => errors.push(`random input: ${e.message}`));
  await fuzz.goto(`${server.origin}/${slug}/index.html?capture=1&seed=5`);
  const mash = await fuzz.evaluate(() => {
    const tc = window.__tc;
    const g = tc.g;
    let s = 12345;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const dirs = ['up', 'down', 'left', 'right'];
    let rounds = 0;
    let frames = 0;
    for (let i = 0; i < 60 * 60; i++) {
      if (tc.state() === 'over') {
        rounds++;
        tc.restart();
      }
      const r = rnd();
      if (r < 0.06) g.press(rnd() * g.w, rnd() * g.h);
      else if (r < 0.1) g.moveTo(rnd() * g.w, rnd() * g.h);
      else if (r < 0.15) g.release();
      else if (r < 0.17) g.flick(dirs[Math.floor(rnd() * 4)]);
      tc.step(1 / 60);
      frames++;
    }
    return { rounds, seconds: frames / 60 };
  });
  notes.push(`random input: ${mash.rounds} round${mash.rounds === 1 ? '' : 's'} in 60 s`);
  await fuzz.close();

  for (const e of [...new Set(errors)]) fail(`error in the game: ${e}`);
  return { problems, notes };
}

console.log(`Contract check: ${slugs.length} game${slugs.length === 1 ? '' : 's'}\n`);
for (const slug of slugs) {
  const { problems, notes } = await checkGame(slug);
  if (problems.length) {
    failed++;
    console.log(`FAIL  ${slug}`);
    for (const p of problems) console.log(`      - ${p}`);
  } else {
    console.log(`ok    ${slug.padEnd(16)} ${notes.join(' · ')}`);
  }
}

await browser.close();
await server.close();
if (failed) {
  console.error(`\n${failed} of ${slugs.length} games broke the contract.`);
  process.exit(1);
}
console.log(`\nAll ${slugs.length} games obey the contract.`);
