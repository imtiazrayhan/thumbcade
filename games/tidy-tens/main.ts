import { bar, circle, clamp, createGame, ease, fillRR, lerp, line, ring, rrect, text, vgrad, type Game } from '@thumbcade/kit';

const COLS = 5;
const PITCH = 68;
const SIZE = 60;
const LEFT = (360 - COLS * PITCH) / 2;
const GRID_TOP = 162;
/** Seconds on the clock at the start. It never holds more than this. */
const CLOCK = 45;
const PENALTY = 2;
/** A pair inside this many seconds of the last pair keeps the streak. */
const WINDOW = 2;
/** From this streak, each pair scores 2. */
const HOT = 3;
const BAR_X = 60;
const BAR_W = 240;
const BAR_Y = 106;
const MARK_Y = 137;

const GOLD = '#ffd166';
const CORAL = '#ff7f6e';
const INK = '#21133f';
/** One color for each number, 1 to 9. The number is the signal: the color only helps the eye. */
const COLORS = ['', '#58cdf2', '#6aa6f8', '#5cd3a6', '#acdf63', '#ffd166', '#ffa552', '#ff7b7b', '#f58ade', '#bda0ff'];
const SHADES = ['', '#2f8fb3', '#3d6fbd', '#2f9471', '#6f9f2f', '#c99a2b', '#c9701f', '#c44a4a', '#b450a0', '#7f62c9'];

interface Tile {
  v: number;
  /** How far the tile still has to fall, in units. */
  drop: number;
  vy: number;
  /** Wrong-pair shake, from 1 to 0. */
  shake: number;
}

interface Link {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  t: number;
}

let tiles: Tile[] = [];
let rows = 6;
let pitchY = PITCH;
let top = GRID_TOP;
/** Index of the tile that the player holds, or -1. */
let sel = -1;
let selT = 0;
let pairs = 0;
let streak = 0;
let lastPair = -99;
let left = CLOCK;
let gain = 0;
let tickIn = 0;
let links: Link[] = [];
let hintA = 0;
let hintB = 1;
let demoWait = 0;
let demoB = -1;

function layout(g: Game): void {
  const room = g.h - GRID_TOP - 18;
  pitchY = Math.min(PITCH, room / rows);
  top = GRID_TOP + (room - rows * pitchY) * 0.7;
}

const cx = (i: number): number => LEFT + ((i % COLS) + 0.5) * PITCH;
const cy = (i: number): number => top + (Math.floor(i / COLS) + 0.5) * pitchY;

function tileAt(x: number, y: number): number {
  const c = Math.floor((x - LEFT) / PITCH);
  const r = Math.floor((y - top) / pitchY);
  return c < 0 || c >= COLS || r < 0 || r >= rows ? -1 : r * COLS + c;
}

const fits = (a: number, b: number): boolean => a !== b && tiles[a]!.v + tiles[b]!.v === 10;

/** The streak that still counts now. It ends when the window runs out. */
const live = (g: Game): number => (g.time - lastPair <= WINDOW ? streak : 0);

function hasPair(): boolean {
  const n = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const t of tiles) n[t.v] = n[t.v]! + 1;
  for (let v = 1; v <= 4; v++) if (n[v]! > 0 && n[10 - v]! > 0) return true;
  return n[5]! >= 2;
}

/**
 * The number for a new tile. A number whose partner waits in the cupboard is more likely,
 * so the pairs do not dry up in a long round. `n` holds how many tiles of each number there are.
 */
function newValue(g: Game, n: number[]): number {
  const w = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  let total = 0;
  for (let v = 1; v <= 9; v++) {
    const need = v === 5 ? n[5]! % 2 : Math.max(0, n[10 - v]! - n[v]!);
    w[v] = 1 + need * 1.5;
    total += w[v]!;
  }
  let r = g.rnd() * total;
  for (let v = 1; v <= 9; v++) {
    r -= w[v]!;
    if (r <= 0) return v;
  }
  return 9;
}

/** Give a number to each empty place. An empty place is a tile with the number 0. */
function fill(g: Game, fresh: number[]): void {
  const n = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (const t of tiles) n[t.v] = n[t.v]! + 1;
  for (const i of fresh) {
    const v = newValue(g, n);
    tiles[i]!.v = v;
    n[v] = n[v]! + 1;
  }
  ensurePair(g, fresh);
}

/** The grid must always hold a pair. If it does not, one of the new tiles becomes the partner of another tile. */
function ensurePair(g: Game, fresh: number[]): void {
  for (let n = 0; n < 20 && !hasPair(); n++) {
    const i = g.pick(fresh);
    let j = g.int(0, tiles.length - 1);
    if (j === i) j = (j + 1) % tiles.length;
    tiles[i]!.v = 10 - tiles[j]!.v;
  }
}

function findPair(g: Game): [number, number] {
  // Three random tiles with a partner. Take the one whose partner is nearest: that is how the eye works.
  let best: [number, number] = [-1, -1];
  let bestD = 1e9;
  for (let n = 0; n < 3; n++) {
    const a = g.int(0, tiles.length - 1);
    for (let k = 0; k < tiles.length; k++) {
      const i = (a + k) % tiles.length;
      let near = -1;
      let nearD = 1e9;
      for (let j = 0; j < tiles.length; j++) {
        if (!fits(i, j)) continue;
        const d = Math.hypot(cx(i) - cx(j), cy(i) - cy(j));
        if (d < nearD) {
          nearD = d;
          near = j;
        }
      }
      if (near < 0) continue;
      if (nearD < bestD) {
        bestD = nearD;
        best = [i, near];
      }
      break;
    }
  }
  return best;
}

function removePair(g: Game, a: number, b: number): void {
  const fresh: number[] = [];
  for (let c = 0; c < COLS; c++) {
    // The tiles above a hole drop down.
    let write = rows - 1;
    for (let r = rows - 1; r >= 0; r--) {
      const i = r * COLS + c;
      if (i === a || i === b) continue;
      const t = tiles[i]!;
      if (write !== r) {
        t.drop += (write - r) * pitchY;
        tiles[write * COLS + c] = t;
      }
      write--;
    }
    // New tiles fall in from above the shelf.
    const missing = write + 1;
    for (let r = write; r >= 0; r--) {
      const i = r * COLS + c;
      tiles[i] = { v: 0, drop: missing * pitchY + 10, vy: 0, shake: 0 };
      fresh.push(i);
    }
  }
  fill(g, fresh);
}

function pick(g: Game, i: number): void {
  if (sel < 0) {
    sel = i;
    selT = 0;
    g.sfx.tap();
    g.haptic(6);
    return;
  }
  if (sel === i) {
    // The same tile again: let it go.
    sel = -1;
    g.sfx.tone({ f: 260, to: 190, d: 0.06, type: 'triangle', v: 0.14 });
    return;
  }
  const a = sel;
  sel = -1;
  const ax = cx(a);
  const ay = cy(a);
  const bx = cx(i);
  const by = cy(i);
  if (!fits(a, i)) {
    tiles[a]!.shake = 1;
    tiles[i]!.shake = 1;
    streak = 0;
    lastPair = -99;
    left -= PENALTY;
    g.sfx.bad();
    g.shake(6);
    g.haptic(30);
    g.flash('#ff3b2f', 0.12);
    g.pop(bx, Math.max(by - 40, top + 26), '-2s', CORAL, 22);
    return;
  }

  streak = g.time - lastPair <= WINDOW ? streak + 1 : 1;
  lastPair = g.time;
  pairs++;
  const hot = streak >= HOT;
  g.add(hot ? 2 : 1);
  g.sfx.blip(Math.min(streak - 1, 9));
  if (streak === HOT) g.sfx.coin();
  g.haptic(hot ? 16 : 10);
  g.burst(ax, ay, COLORS[tiles[a]!.v]!, { n: 9, speed: 190, life: 0.4, size: 5, square: true });
  g.burst(bx, by, COLORS[tiles[i]!.v]!, { n: 9, speed: 190, life: 0.4, size: 5, square: true });
  // A pair in the top row: the points stay inside the cupboard, clear of the streak mark.
  g.pop((ax + bx) / 2, Math.max(Math.min(ay, by) - 34, top + 26), hot ? '+2' : '+1', '#ffffff', hot ? 30 : 22);
  links.push({ x1: ax, y1: ay, x2: bx, y2: by, t: 0 });
  left = Math.min(CLOCK, left + lerp(0.9, 0.25, clamp(pairs / 40, 0, 1)));
  gain = 1;
  removePair(g, a, i);
}

function drawTile(ctx: CanvasRenderingContext2D, i: number, t: Tile, lift: number): void {
  const h = Math.min(SIZE, pitchY - 8);
  const x = cx(i) - SIZE / 2 + Math.sin(t.shake * 26) * t.shake * 6;
  const y = cy(i) - h / 2 - t.drop - lift * 6;
  // The dark side under the face makes a thick block.
  fillRR(ctx, x, y + 5 + lift * 3, SIZE, h, 14, SHADES[t.v]!);
  fillRR(ctx, x, y, SIZE, h, 14, COLORS[t.v]!);
  fillRR(ctx, x + 6, y + 5, SIZE - 12, h * 0.3, 9, 'rgba(255,255,255,0.3)');
  text(ctx, t.v, x + SIZE / 2, y + h / 2 + 2, Math.min(38, h * 0.66), INK);
  if (lift > 0) {
    rrect(ctx, x - 2, y - 2, SIZE + 4, h + 4, 16);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  if (t.shake > 0) {
    ctx.globalAlpha = t.shake * 0.5;
    fillRR(ctx, x, y, SIZE, h, 14, '#ff2d2d');
    ctx.globalAlpha = 1;
  }
}

createGame({
  bg: '#2a1a58',
  hint: 'tap',

  hintAt() {
    // On the corner of the tile, so that the finger does not hide the number.
    return { x: cx(hintA) + 19, y: cy(hintA) + 21 };
  },

  start(g) {
    rows = clamp(Math.floor((g.h - GRID_TOP - 18) / PITCH), 4, 7);
    layout(g);
    tiles = [];
    const all: number[] = [];
    for (let i = 0; i < rows * COLS; i++) {
      tiles.push({ v: 0, drop: 0, vy: 0, shake: 0 });
      all.push(i);
    }
    fill(g, all);
    sel = -1;
    selT = 0;
    pairs = 0;
    streak = 0;
    lastPair = -99;
    left = CLOCK;
    gain = 0;
    tickIn = 0;
    links = [];
    demoWait = 0.9;
    demoB = -1;

    // The first move: a pair near the thumb, low in the grid, with the two tiles close together.
    let bestCost = 1e9;
    for (let i = 0; i < tiles.length; i++) {
      for (let j = 0; j < tiles.length; j++) {
        if (!fits(i, j)) continue;
        const cost = Math.hypot(cx(i) - 180, cy(i) - (top + rows * pitchY * 0.62)) + Math.hypot(cx(i) - cx(j), cy(i) - cy(j));
        if (cost < bestCost) {
          bestCost = cost;
          hintA = i;
          hintB = j;
        }
      }
    }
  },

  resize: layout,

  update(g, dt) {
    selT += dt;
    gain = Math.max(0, gain - dt * 3);
    for (const t of tiles) {
      t.shake = Math.max(0, t.shake - dt * 2.8);
      if (t.drop > 0) {
        t.vy += 2600 * dt;
        t.drop -= t.vy * dt;
        if (t.drop <= 0) {
          t.drop = 0;
          t.vy = 0;
        }
      }
    }
    for (const l of links) l.t += dt / 0.25;
    links = links.filter((l) => l.t < 1);

    // The clock waits for the first touch.
    if (pairs === 0 && !g.touched) return;
    left -= dt;
    if (left <= 0) {
      left = 0;
      sel = -1;
      g.over('time');
      return;
    }
    if (left < 6) {
      tickIn -= dt;
      if (tickIn <= 0) {
        tickIn = 0.25;
        g.sfx.tick();
      }
    }
  },

  draw(g, ctx) {
    layout(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#3f2880', '#190e3b');
    ctx.fillRect(0, 0, g.w, g.h);
    const bottom = top + rows * pitchY;
    // The cupboard: a dark back, a shelf under each row, and a post on each side.
    fillRR(ctx, LEFT - 8, top - 8, COLS * PITCH + 16, rows * pitchY + 18, 18, 'rgba(10,4,30,0.45)');
    for (let r = 1; r <= rows; r++) {
      const y = top + r * pitchY;
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(LEFT - 4, y - 1, COLS * PITCH + 8, 6);
      ctx.fillStyle = '#5a3fa8';
      ctx.fillRect(LEFT - 4, y - 4, COLS * PITCH + 8, 5);
      ctx.fillStyle = 'rgba(255,255,255,0.14)';
      ctx.fillRect(LEFT - 4, y - 4, COLS * PITCH + 8, 1.5);
    }

    // The clock.
    const frac = clamp(left / CLOCK, 0, 1);
    bar(ctx, BAR_X, BAR_Y, BAR_W, 10, frac, frac < 0.15 ? CORAL : gain > 0 ? '#ffffff' : '#9fe7ff');

    // The streak mark: three lamps fill, then each pair scores double while the line under them lasts.
    const run = live(g);
    const hot = run >= HOT;
    const beat = hot ? 1 + Math.sin(g.time * 12) * 0.05 : 1;
    ctx.save();
    ctx.translate(180, MARK_Y);
    ctx.scale(beat, beat);
    fillRR(ctx, -62, -15, 124, 30, 15, hot ? 'rgba(255,209,102,0.22)' : 'rgba(10,4,30,0.4)');
    if (hot) {
      rrect(ctx, -62, -15, 124, 30, 15);
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = GOLD;
      ctx.stroke();
    }
    for (let k = 0; k < HOT; k++) {
      const on = run > k;
      circle(ctx, -42 + k * 19, -2, 6.5, on ? GOLD : 'rgba(255,255,255,0.16)');
      if (on) circle(ctx, -44 + k * 19, -4, 2, 'rgba(255,255,255,0.7)');
    }
    text(ctx, '\u00d72', 34, -1, 19, hot ? GOLD : 'rgba(255,255,255,0.28)');
    if (run > 0) {
      const w = 96 * clamp(1 - (g.time - lastPair) / WINDOW, 0, 1);
      ctx.fillStyle = hot ? GOLD : 'rgba(255,255,255,0.5)';
      ctx.fillRect(-48, 9, w, 2.5);
    }
    ctx.restore();

    // Tiles. New ones come in from above, so nothing may show over the top of the cupboard.
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top - 9, g.w, bottom - top + 30);
    ctx.clip();
    for (let i = 0; i < tiles.length; i++) if (i !== sel) drawTile(ctx, i, tiles[i]!, 0);
    if (sel >= 0) drawTile(ctx, sel, tiles[sel]!, ease.outBack(clamp(selT / 0.12, 0, 1)));
    ctx.restore();

    // The first move only: show which tiles go with which.
    if (pairs === 0 && g.state === 'playing') {
      const p = (g.time * 1.1) % 1;
      for (let i = 0; i < tiles.length; i++) {
        if (sel < 0 ? i !== hintB : !fits(sel, i)) continue;
        ctx.globalAlpha = (1 - p) * 0.9;
        const s = SIZE / 2 + 4 + p * 12;
        rrect(ctx, cx(i) - s, cy(i) - s, s * 2, s * 2, 16 + p * 6);
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

    // A flash of light joins the two tiles of a pair.
    for (const l of links) {
      ctx.globalAlpha = 1 - l.t;
      line(ctx, l.x1, l.y1, l.x2, l.y2, 10 * (1 - l.t) + 2, '#ffffff');
      ring(ctx, l.x1, l.y1, 20 + l.t * 26, 3, '#ffffff');
      ring(ctx, l.x2, l.y2, 20 + l.t * 26, 3, '#ffffff');
    }
    ctx.globalAlpha = 1;
  },

  down(g, x, y) {
    const i = tileAt(x, y);
    if (i >= 0) pick(g, i);
  },

  demo(g, dt) {
    if (g.pointer.down) {
      g.release();
      return;
    }
    demoWait -= dt;
    if (demoWait > 0) return;
    let i: number;
    if (sel < 0) {
      const p: [number, number] = pairs === 0 ? [hintA, hintB] : findPair(g);
      i = p[0];
      demoB = p[1];
    } else {
      i = demoB;
      // Now and then it adds wrong and takes a tile next to the right one.
      if ((g.time > 8 && g.chance(0.04)) || i < 0 || !fits(sel, i)) {
        const other = g.int(0, tiles.length - 1);
        i = other === sel ? (other + 1) % tiles.length : other;
      }
    }
    if (i < 0) return;
    g.press(cx(i) + g.range(-12, 12), cy(i) + g.range(-12, 12));
    demoWait = g.range(0.35, 0.7);
  },
});
