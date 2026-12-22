#!/usr/bin/env node
/**
 * Makes the favicon, the app icons and the default share image from the logo.
 * Run it only when the logo changes: the files it writes are in git.
 *
 *   node tools/make-icons.mjs
 */
import sharp from 'sharp';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './lib/games.mjs';

const PUBLIC = path.join(ROOT, 'apps/web/public');
const YELLOW = '#ffd23f';
const INK = '#17130a';
const BG = '#0c0b12';

/** The mark: an arcade button with a swipe-up arrow. `pad` is the empty space around the glyph, as a share of the size. */
const glyph = (x, y, size) => {
  const s = size / 32;
  return (
    `<g transform="translate(${x} ${y}) scale(${s})">` +
    `<path d="M9.5 18.5 16 12l6.5 6.5" fill="none" stroke="${INK}" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="16" cy="23.5" r="2.1" fill="${INK}"/></g>`
  );
};

const rounded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="${YELLOW}"/>${glyph(0, 0, 32)}</svg>`;
// Full bleed, with the glyph inside the safe zone: Android and iOS cut their own shape.
const bleed = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${YELLOW}"/>${glyph(5, 5, 22)}</svg>`;

const png = (svg, size) => sharp(Buffer.from(svg), { density: 72 * (size / 32) * 4 }).resize(size, size).png().toBuffer();

/** A .ico file can hold a PNG as it is. */
function ico(pngData, size) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header.writeUInt8(size, 6);
  header.writeUInt8(size, 7);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(pngData.length, 14);
  header.writeUInt32LE(22, 18);
  return Buffer.concat([header, pngData]);
}

await fs.mkdir(path.join(PUBLIC, 'icons'), { recursive: true });
await fs.writeFile(path.join(PUBLIC, 'favicon.svg'), rounded + '\n');
await fs.writeFile(path.join(PUBLIC, 'favicon.ico'), ico(await png(rounded, 32), 32));
await fs.writeFile(path.join(PUBLIC, 'icons/icon-192.png'), await png(rounded, 192));
await fs.writeFile(path.join(PUBLIC, 'icons/icon-512.png'), await png(rounded, 512));
await fs.writeFile(path.join(PUBLIC, 'icons/maskable-512.png'), await png(bleed, 512));
await fs.writeFile(path.join(PUBLIC, 'icons/apple-touch-icon.png'), await png(bleed, 180));

// The share image for pages that have no game of their own.
const og = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
  <defs><radialGradient id="g" cx="0.5" cy="0.4" r="0.8"><stop offset="0" stop-color="#221f33"/><stop offset="1" stop-color="${BG}"/></radialGradient></defs>
  <rect width="1200" height="630" fill="url(#g)"/>
  <rect x="110" y="205" width="150" height="150" rx="42" fill="${YELLOW}"/>
  ${glyph(110, 205, 150)}
  <text x="300" y="312" font-family="Arial Rounded MT Bold, Helvetica Neue, Arial, sans-serif" font-weight="800" font-size="118" letter-spacing="-4" fill="#f5f4fa">thumbcade</text>
  <text x="114" y="452" font-family="Helvetica Neue, Arial, sans-serif" font-weight="700" font-size="46" fill="#a8a6ba">Free mini games, one swipe apart.</text>
  <text x="114" y="512" font-family="Helvetica Neue, Arial, sans-serif" font-size="34" fill="#716f85">No install. No login. Tap to play.</text>
</svg>`;
await sharp(Buffer.from(og)).jpeg({ quality: 86, mozjpeg: true }).toFile(path.join(PUBLIC, 'og.jpg'));

console.log('Wrote favicon.svg, favicon.ico, icons/*.png and og.jpg to apps/web/public/.');
