import { TAU, approach, bar, circle, clamp, createGame, dist, fillRR, lerp, line, poly, ring, rrect, star, vgrad, type Game } from '@thumbcade/kit';

/** Seconds on a full clock. */
const MAX_TIME = 10;
const TILE = '#f8efd8';
/** Every tile of a board has the same ink. Color is never the difference. */
const INKS = ['#1f3b73', '#c2412d', '#0f7a66', '#6a3fa3', '#b25a12', '#2b2b33'];

// The glyph families. Each one has its own kind of difference.
const ARROW = 0; // turned
const FLAG = 1; // mirrored
const LOOP = 2; // a gap in a ring
const DOTS = 3; // one dot more or less
const POLY = 4; // one corner more or less
const FACE = 5; // a different mouth or eye
const STAR = 6; // one point more or less
const FAMILIES = 7;

/** Where the dots go on a 3 by 3 grid, for each count from 0 to 9. */
const PIPS: ReadonlyArray<ReadonlyArray<number>> = [
  [],
  [4],
  [0, 8],
  [0, 4, 8],
  [0, 2, 6, 8],
  [0, 2, 4, 6, 8],
  [0, 2, 3, 5, 6, 8],
  [0, 2, 3, 4, 5, 6, 8],
  [0, 1, 2, 3, 5, 6, 7, 8],
  [0, 1, 2, 3, 4, 5, 6, 7, 8],
];

let n = 2;
let fam = -1;
let odd = 0;
/** What every tile shows, and what the odd tile shows. The meaning depends on the family. */
let base = 0;
let other = 0;
/** The same on all tiles of a board: a turn, the place of the gap, a sub-style. */
let shared = 0;
let style = 0;
let ink = INKS[0]!;
/** Seconds since this board appeared. */
let age = 0;
let delay: number[] = [];
let marked: boolean[] = [];
let wobble: number[] = [];
let left = MAX_TIME;
let shown = MAX_TIME;
let gained = 0;
let streak = 0;
let pitch = 0;
let bx = 0;
let by = 0;
let ping = { x: 0, y: 0, t: 1 };
let demoAt = 0;
let demoMiss = -1;

function layout(g: Game): void {
  const size = Math.min(g.w - 32, g.h - 150);
  pitch = Math.min(size / n, 116);
  bx = (g.w - pitch * n) / 2;
  by = (126 + g.h - 14) / 2 - (pitch * n) / 2;
}

function center(i: number): { x: number; y: number } {
  return { x: bx + ((i % n) + 0.5) * pitch, y: by + (Math.floor(i / n) + 0.5) * pitch };
}

function tileAt(x: number, y: number): number {
  const c = Math.floor((x - bx) / pitch);
  const r = Math.floor((y - by) / pitch);
  return c < 0 || c >= n || r < 0 || r >= n ? -1 : r * n + c;
}

/** A new board. The tiles pop in as a ripple from the point `fromX`, `fromY`. */
function deal(g: Game, fromX: number, fromY: number, instant: boolean): void {
  const s = g.score;
  n = s < 2 ? 2 : s < 6 ? 3 : s < 12 ? 4 : 5;
  // How small the difference is, from 0 (plain) to 3 (subtle).
  const lvl = s < 3 ? 0 : s < 8 ? 1 : s < 16 ? 2 : 3;
  const sign = g.chance(0.5) ? 1 : -1;
  let f = fam;
  while (f === fam) f = g.int(0, FAMILIES - 1);
  // The first board is the plainest one there is.
  fam = s === 0 ? ARROW : f;
  let c = ink;
  while (c === ink) c = g.pick(INKS);
  ink = c;
  odd = g.int(0, n * n - 1);
  shared = 0;
  style = 0;

  if (fam === ARROW) {
    base = s === 0 ? 0 : g.int(0, 3) * (Math.PI / 2);
    const turn = [Math.PI, Math.PI / 2, Math.PI / 4, Math.PI / 6][lvl]!;
    other = base + (s === 0 ? Math.PI / 2 : turn * sign);
  } else if (fam === FLAG) {
    base = sign;
    other = -sign;
    style = g.int(0, 1);
    shared = lvl >= 2 ? g.int(0, 3) * (Math.PI / 2) : 0;
  } else if (fam === LOOP) {
    base = g.int(0, 1);
    other = 1 - base;
    shared = g.range(0, TAU);
    style = [1.3, 0.95, 0.7, 0.5][lvl]!;
  } else if (fam === DOTS) {
    base = g.int([1, 3, 4, 6][lvl]!, [3, 4, 6, 8][lvl]!);
    other = base + (base === 1 ? 1 : sign);
  } else if (fam === POLY) {
    base = g.int([3, 3, 4, 5][lvl]!, [4, 4, 5, 6][lvl]!);
    other = base + (base === 3 ? 1 : sign);
  } else if (fam === FACE) {
    // 0 smiles. 1 frowns, 2 has a flat mouth, 3 winks.
    base = 0;
    other = lvl === 0 ? 1 : lvl === 1 ? g.int(1, 2) : lvl === 2 ? 2 : 3;
  } else {
    base = g.int([4, 4, 5, 6][lvl]!, [5, 5, 6, 6][lvl]!);
    other = base + (base === 4 ? 1 : sign);
  }

  layout(g);
  age = 0;
  delay = [];
  marked = [];
  wobble = [];
  for (let i = 0; i < n * n; i++) {
    const p = center(i);
    delay.push(instant ? -1 : (dist(p.x, p.y, fromX, fromY) / 420) * 0.13);
    marked.push(false);
    wobble.push(0);
  }

  // The demo player needs more time on a bigger grid, and now and then it picks a wrong tile first.
  demoAt = lerp(0.5, 1.3, (n - 2) / 3) * g.range(0.85, 1.15);
  demoMiss = n > 2 && g.chance(0.07) ? (odd + g.int(1, n * n - 1)) % (n * n) : -1;
}

/** Draw one glyph at the origin. `v` is `base` or `other`, and `s` is half the size. */
function glyph(ctx: CanvasRenderingContext2D, v: number, s: number): void {
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineJoin = 'round';
  if (fam === ARROW) {
    ctx.rotate(v);
    ctx.beginPath();
    ctx.moveTo(0, -0.74 * s);
    ctx.lineTo(0.56 * s, -0.08 * s);
    ctx.lineTo(0.2 * s, -0.08 * s);
    ctx.lineTo(0.2 * s, 0.7 * s);
    ctx.lineTo(-0.2 * s, 0.7 * s);
    ctx.lineTo(-0.2 * s, -0.08 * s);
    ctx.lineTo(-0.56 * s, -0.08 * s);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 0.1 * s;
    ctx.stroke();
  } else if (fam === FLAG) {
    ctx.rotate(shared);
    ctx.scale(v, 1);
    ctx.beginPath();
    if (style === 0) {
      // A flag on a pole.
      ctx.moveTo(-0.36 * s, -0.7 * s);
      ctx.lineTo(0.62 * s, -0.3 * s);
      ctx.lineTo(-0.36 * s, 0.1 * s);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 0.08 * s;
      ctx.stroke();
      line(ctx, -0.4 * s, -0.7 * s, -0.4 * s, 0.72 * s, 0.17 * s, ink);
    } else {
      // A boot.
      ctx.moveTo(-0.44 * s, -0.68 * s);
      ctx.lineTo(-0.02 * s, -0.68 * s);
      ctx.lineTo(-0.02 * s, 0.24 * s);
      ctx.lineTo(0.58 * s, 0.24 * s);
      ctx.lineTo(0.58 * s, 0.66 * s);
      ctx.lineTo(-0.44 * s, 0.66 * s);
      ctx.closePath();
      ctx.fill();
      ctx.lineWidth = 0.12 * s;
      ctx.stroke();
    }
  } else if (fam === LOOP) {
    ctx.beginPath();
    if (v) ctx.arc(0, 0, 0.56 * s, shared + style / 2, shared + TAU - style / 2);
    else ctx.arc(0, 0, 0.56 * s, 0, TAU);
    ctx.lineWidth = 0.3 * s;
    ctx.lineCap = 'butt';
    ctx.stroke();
  } else if (fam === DOTS) {
    for (const k of PIPS[v] ?? []) {
      circle(ctx, ((k % 3) - 1) * 0.52 * s, (Math.floor(k / 3) - 1) * 0.52 * s, 0.17 * s, ink);
    }
  } else if (fam === POLY) {
    poly(ctx, 0, v === 3 ? 0.12 * s : 0, 0.72 * s, v);
    ctx.fill();
    ctx.lineWidth = 0.12 * s;
    ctx.stroke();
  } else if (fam === FACE) {
    circle(ctx, 0, 0, 0.78 * s, ink);
    circle(ctx, -0.27 * s, -0.17 * s, 0.1 * s, TILE);
    if (v === 3) line(ctx, 0.14 * s, -0.17 * s, 0.4 * s, -0.17 * s, 0.1 * s, TILE);
    else circle(ctx, 0.27 * s, -0.17 * s, 0.1 * s, TILE);
    ctx.beginPath();
    if (v === 1) ctx.arc(0, 0.58 * s, 0.36 * s, 1.2 * Math.PI, 1.8 * Math.PI);
    else if (v === 2) {
      ctx.moveTo(-0.27 * s, 0.33 * s);
      ctx.lineTo(0.27 * s, 0.33 * s);
    } else ctx.arc(0, 0.08 * s, 0.36 * s, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.lineWidth = 0.11 * s;
    ctx.lineCap = 'round';
    ctx.strokeStyle = TILE;
    ctx.stroke();
  } else {
    star(ctx, 0, 0, 0.8 * s, v, 0.5);
    ctx.fill();
    ctx.lineWidth = 0.08 * s;
    ctx.stroke();
  }
}

function tap(g: Game, i: number): void {
  const p = center(i);
  if (i === odd) {
    streak++;
    g.add(1);
    // The clock gives a little less back as the score grows, so no round lasts for ever.
    left = Math.min(MAX_TIME, left + Math.max(0.8, 1.5 - Math.max(0, g.score - 12) * 0.035));
    gained = 1;
    g.sfx.blip(Math.min(streak - 1, 9));
    g.haptic(12);
    g.burst(p.x, p.y, ink, { n: 10, speed: 210, grav: 320, life: 0.45, square: true });
    g.burst(p.x, p.y, TILE, { n: 8, speed: 150, grav: 320, life: 0.4, square: true });
    ping = { x: p.x, y: p.y, t: 0 };
    deal(g, p.x, p.y, false);
  } else if (!marked[i]) {
    streak = 0;
    marked[i] = true;
    wobble[i] = 1;
    left = Math.max(0, left - 2);
    g.sfx.bad();
    g.shake(6);
    g.haptic(30);
    g.pop(p.x, p.y - pitch * 0.3, '-2s', '#ff9c8a', 20);
  }
}

createGame({
  bg: '#10302a',
  hint: 'tap',

  hintAt() {
    // In the corner of the tile, so the finger does not hide the glyph.
    const p = center(odd);
    return { x: p.x + pitch * 0.3, y: p.y + pitch * 0.3 };
  },

  start(g) {
    fam = -1;
    left = MAX_TIME;
    shown = MAX_TIME;
    gained = 0;
    streak = 0;
    ping = { x: 0, y: 0, t: 1 };
    deal(g, g.w / 2, g.h / 2, true);
  },

  resize: layout,

  update(g, dt) {
    age += dt;
    gained = Math.max(0, gained - dt * 3);
    ping.t += dt * 3;
    for (let i = 0; i < wobble.length; i++) wobble[i] = Math.max(0, wobble[i]! - dt * 2.5);
    shown = approach(shown, left, 14, dt);
    // The clock waits for the first touch.
    if (!g.touched) return;
    const before = left;
    left -= dt;
    if (left < 3 && Math.ceil(left) < Math.ceil(before) && left > 0) g.sfx.tick();
    if (left <= 0) {
      left = 0;
      shown = 0;
      g.over('time');
    }
  },

  draw(g, ctx) {
    layout(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#174238', '#0a1f1b');
    ctx.fillRect(0, 0, g.w, g.h);

    // The clock: a small dial and a bar.
    const low = left < 3;
    const bh = low ? 10 + Math.sin(g.time * 14) * 1.5 : 10;
    bar(ctx, 81, 105 - bh / 2, 224, bh, shown / MAX_TIME, low ? '#ff7a66' : '#ffc857');
    if (gained > 0) {
      ctx.globalAlpha = gained * 0.7;
      bar(ctx, 81, 100, 224, 10, shown / MAX_TIME, '#fff', 'rgba(0,0,0,0)');
      ctx.globalAlpha = 1;
    }
    ring(ctx, 63, 105, 8, 2.5, 'rgba(255,255,255,0.75)');
    line(ctx, 63, 105, 63, 100.5, 2, 'rgba(255,255,255,0.75)');
    line(ctx, 63, 105, 66.5, 105, 2, 'rgba(255,255,255,0.75)');

    const size = pitch - Math.max(6, pitch * 0.09);
    const r = size * 0.2;
    for (let i = 0; i < n * n; i++) {
      const k = clamp((age - delay[i]!) / 0.17, 0, 1);
      if (k <= 0) continue;
      const p = center(i);
      const w = wobble[i]!;
      ctx.save();
      ctx.translate(p.x + Math.sin(w * 30) * 5 * w, p.y);
      // A small overshoot. More than this and the big tiles of the first boards touch.
      const sc = 1 + 2 * Math.pow(k - 1, 3) + Math.pow(k - 1, 2);
      ctx.scale(sc, sc);
      // A tile that was a wrong guess goes dim, so nobody taps it two times.
      if (marked[i]) ctx.globalAlpha = 0.4;
      fillRR(ctx, -size / 2, -size / 2 + 4, size, size, r, '#061512');
      fillRR(ctx, -size / 2, -size / 2, size, size, r, TILE);
      glyph(ctx, i === odd ? other : base, size * 0.38);
      ctx.restore();
    }

    if (ping.t < 1) {
      ctx.globalAlpha = 1 - ping.t;
      ring(ctx, ping.x, ping.y, 24 + ping.t * 70, 5 * (1 - ping.t) + 1, '#fff');
      ctx.globalAlpha = 1;
    }

    if (g.state === 'over') {
      // Show the tile that was the answer.
      const p = center(odd);
      rrect(ctx, p.x - size / 2 - 4, p.y - size / 2 - 4, size + 8, size + 8, r + 3);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#ffc857';
      ctx.stroke();
    }
  },

  down(g, x, y) {
    const i = tileAt(x, y);
    if (i >= 0) tap(g, i);
  },

  demo(g) {
    if (demoMiss >= 0 && age >= demoAt * 0.7) {
      const p = center(demoMiss);
      demoMiss = -1;
      demoAt = age + g.range(0.45, 0.7);
      g.press(p.x + g.range(-8, 8), p.y + g.range(-8, 8));
      g.release();
    } else if (age >= demoAt) {
      const p = center(odd);
      g.press(p.x + g.range(-8, 8), p.y + g.range(-8, 8));
      g.release();
    }
  },
});
