#!/usr/bin/env node
/**
 * Makes the folder for a new game, with a manifest and a small game that runs.
 *
 *   npm run new-game -- sky-hop "Sky Hop" arcade
 *
 * Then: npm run dev, and open /games/sky-hop/index.html
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { GAMES_DIR, exists, readCategories } from './lib/games.mjs';

const [slug, title, category = 'arcade'] = process.argv.slice(2);
const categories = await readCategories();
const ids = categories.map((c) => c.id);

if (!slug || !title) {
  console.error(`Usage: npm run new-game -- <slug> "<Title>" [${ids.join('|')}]`);
  process.exit(1);
}
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) {
  console.error('The slug must be lowercase letters, digits and hyphens, for example sky-hop.');
  process.exit(1);
}
if (!ids.includes(category)) {
  console.error(`The category must be one of: ${ids.join(', ')}.`);
  process.exit(1);
}
const dir = path.join(GAMES_DIR, slug);
if (await exists(dir)) {
  console.error(`games/${slug} is there already.`);
  process.exit(1);
}

const manifest = {
  slug,
  title,
  description: 'One sentence that says what the player does. Search engines and the game page show it.',
  howToPlay: 'Tap to do the thing. Say how a round ends.',
  category,
  tags: [category],
  input: 'tap',
  version: '1.0.0',
  added: new Date().toISOString().slice(0, 10),
  theme: '#1b2a4a',
  accent: '#ffd23f',
  prior: 0.5,
  poster: 'poster.webp',
  preview: 'preview.mp4',
};

const main = `import { TAU, circle, createGame } from '@thumbcade/kit';

// A dot moves around a ring. Tap when it is in the bright part. Replace all of this.
const R = 110;
const TOP = TAU * 0.75;
const WINDOW = 0.45;

let angle = 0;
let speed = 0;

/** How far the dot is from the top of the ring, in radians. */
const off = () => Math.abs(((angle - TOP + TAU * 1.5) % TAU) - TAU / 2);

createGame({
  bg: '${manifest.theme}',
  hint: 'tap',
  space: true,

  start(g) {
    angle = g.range(0, TAU);
    speed = 2;
  },

  update(g, dt) {
    angle = (angle + speed * dt) % TAU;
  },

  down(g) {
    if (off() < WINDOW) {
      g.add(1);
      speed += 0.25;
      g.sfx.blip(g.score);
      g.burst(g.w / 2, g.h / 2 - R, '${manifest.accent}');
    } else {
      g.over();
    }
  },

  // The game plays itself for the preview video. Make it a good player, not a perfect one.
  demo(g) {
    if (off() < 0.12) g.press(g.w / 2, g.h / 2);
  },

  draw(g, ctx) {
    const cx = g.w / 2;
    const cy = g.h / 2;
    ctx.fillStyle = '${manifest.theme}';
    ctx.fillRect(0, 0, g.w, g.h);
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.18)';
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.stroke();
    ctx.strokeStyle = '${manifest.accent}';
    ctx.beginPath();
    ctx.arc(cx, cy, R, TOP - WINDOW, TOP + WINDOW);
    ctx.stroke();
    circle(ctx, cx + Math.cos(angle) * R, cy + Math.sin(angle) * R, 13, '#fff');
  },
});
`;

await fs.mkdir(dir, { recursive: true });
await fs.writeFile(path.join(dir, 'game.json'), JSON.stringify(manifest, null, 2) + '\n');
await fs.writeFile(path.join(dir, 'main.ts'), main);

console.log(`Made games/${slug}/ with game.json and main.ts.

Next:
  1. npm run dev                      then open /games/${slug}/index.html
  2. Write the game. games/README.md is the guide.
  3. npm run check:contract -- ${slug}
  4. npm run capture -- ${slug}       makes the preview, the poster and the share image
  5. npm run build`);
