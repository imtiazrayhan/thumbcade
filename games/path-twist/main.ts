import { TAU, approach, bar, circle, clamp, createGame, ease, fillRR, lerp, line, ring, rrect, vgrad, type Game } from '@thumbcade/kit';

/** Seconds on the clock at the start. The clock never holds more than this. */
const CLOCK = 40;
const SIZE = 288;
const LEFT = 30;
const FLOW_TIME = 0.6;
const SLIDE_TIME = 0.32;

// Directions: 0 up, 1 right, 2 down, 3 left. A tile keeps its open sides as bits, bit `1 << dir`.
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];
const RIGHT = 2;
const LEFTWARD = 8;

const STRAIGHT = 0;
const CORNER = 1;
const TEE = 2;
const END = 3;
/** Open sides of each piece before it is turned. */
const BASE = [5, 3, 7, 1];

const PLAY = 0;
const FLOW = 1;
const SLIDE = 2;

interface Tile {
  kind: number;
  /** Quarter turns to the right. */
  rot: number;
  /** Angle that the picture still has to turn, in radians. It runs to zero. */
  spin: number;
  /** Sides that the answer needs open. Zero for a tile that is not on the answer path. */
  need: number;
  lit: boolean;
  glow: number;
}

interface Board {
  n: number;
  tiles: Tile[];
  /** Row of the spark source on the left edge, and row of the lamp on the right edge. */
  src: number;
  lamp: number;
  path: number[];
  done: boolean;
}

let board: Board;
let old: Board | null = null;
let phase = PLAY;
let phaseT = 0;
let clock = CLOCK;
let solved = 0;
/** Seconds spent on this grid, and the time that still earns the bonus. */
let gridT = 0;
let par = 5;
let litCount = 0;
/** Cells from the source to the lamp, for the run of the current. */
let route: number[] = [];
let boardY = 132;
let demoWait = 0;
let lastTick = 0;
const from = new Int16Array(25);

const turned = (m: number, r: number): number => ((m << r) | (m >> (4 - r))) & 15;
const sides = (t: Tile): number => turned(BASE[t.kind]!, t.rot);
const wrong = (t: Tile): boolean => (sides(t) & t.need) !== t.need;

/** Lights every tile that is joined to the source. True if the lamp is joined too. */
function flood(b: Board): boolean {
  const { n, tiles } = b;
  for (const t of tiles) t.lit = false;
  litCount = 0;
  const first = b.src * n;
  if (!(sides(tiles[first]!) & LEFTWARD)) return false;
  const queue = [first];
  tiles[first]!.lit = true;
  from[first] = -1;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q]!;
    const m = sides(tiles[i]!);
    litCount++;
    for (let d = 0; d < 4; d++) {
      if (!(m & (1 << d))) continue;
      const x = (i % n) + DX[d]!;
      const y = Math.floor(i / n) + DY[d]!;
      if (x < 0 || y < 0 || x >= n || y >= n) continue;
      const j = y * n + x;
      const t = tiles[j]!;
      if (t.lit || !(sides(t) & (1 << ((d + 2) % 4)))) continue;
      t.lit = true;
      from[j] = i;
      queue.push(j);
    }
  }
  const last = tiles[b.lamp * n + n - 1]!;
  return last.lit && (sides(last) & RIGHT) !== 0;
}

/** A random path that does not cross itself, from the left edge to the right edge. */
function makePath(g: Game, n: number, lo: number, hi: number): { path: number[]; src: number; lamp: number } {
  for (let attempt = 0; attempt < 80; attempt++) {
    const src = g.int(0, n - 1);
    const lamp = g.int(0, n - 1);
    const goal = lamp * n + n - 1;
    const seen = new Uint8Array(n * n);
    const path = [src * n];
    seen[src * n] = 1;
    let steps = 0;
    const walk = (): boolean => {
      const cur = path[path.length - 1]!;
      if (cur === goal) return path.length >= lo;
      if (path.length >= hi || ++steps > 500) return false;
      const dirs = [0, 1, 2, 3];
      for (let i = 3; i > 0; i--) {
        const j = g.int(0, i);
        const t = dirs[i]!;
        dirs[i] = dirs[j]!;
        dirs[j] = t;
      }
      for (const d of dirs) {
        const x = (cur % n) + DX[d]!;
        const y = Math.floor(cur / n) + DY[d]!;
        if (x < 0 || y < 0 || x >= n || y >= n) continue;
        const j = y * n + x;
        if (seen[j]) continue;
        seen[j] = 1;
        path.push(j);
        if (walk()) return true;
        path.pop();
        seen[j] = 0;
      }
      return false;
    };
    if (walk()) return { path, src, lamp };
  }
  // Almost never: a straight line along the top row.
  const path: number[] = [];
  for (let i = 0; i < n; i++) path.push(i);
  return { path, src: 0, lamp: 0 };
}

function dirTo(n: number, a: number, b: number): number {
  const dx = (b % n) - (a % n);
  const dy = Math.floor(b / n) - Math.floor(a / n);
  return dy < 0 ? 0 : dx > 0 ? 1 : dy > 0 ? 2 : 3;
}

function makeBoard(g: Game): Board {
  const n = solved < 4 ? 4 : 5;
  let lo: number;
  let hi: number;
  if (solved === 0) [lo, hi] = [4, 5];
  else if (n === 4) [lo, hi] = [4 + solved, 6 + solved * 1.5];
  else if (solved < 7) [lo, hi] = [7, 10];
  else if (solved < 10) [lo, hi] = [9, 13];
  else [lo, hi] = [11, 17];
  const made = makePath(g, n, lo, Math.floor(hi));
  const { path } = made;

  const tiles: Tile[] = [];
  for (let i = 0; i < n * n; i++) {
    tiles.push({ kind: g.pick([STRAIGHT, CORNER, CORNER, TEE, END, END]), rot: g.int(0, 3), spin: 0, need: 0, lit: false, glow: 0 });
  }
  const answer: number[] = [];
  for (let k = 0; k < path.length; k++) {
    const i = path[k]!;
    const t = tiles[i]!;
    const back = k === 0 ? LEFTWARD : 1 << dirTo(n, i, path[k - 1]!);
    const on = k === path.length - 1 ? RIGHT : 1 << dirTo(n, i, path[k + 1]!);
    t.need = back | on;
    t.kind = t.need === 5 || t.need === 10 ? STRAIGHT : CORNER;
    // Later grids have some T-pieces on the path. The third arm goes nowhere.
    if (solved >= 2 && g.chance(0.18)) t.kind = TEE;
    let r = 0;
    while ((turned(BASE[t.kind]!, r) & t.need) !== t.need) r++;
    answer.push(r);
    t.rot = g.int(0, 3);
  }
  if (solved === 0) {
    // The first grid is almost done: only 2 or 3 tiles on the path point the wrong way.
    for (let k = 0; k < path.length; k++) tiles[path[k]!]!.rot = answer[k]!;
    const order = path.map((_c, k) => k);
    for (let i = order.length - 1; i > 0; i--) {
      const j = g.int(0, i);
      const t = order[i]!;
      order[i] = order[j]!;
      order[j] = t;
    }
    const count = g.int(2, 3);
    for (let c = 0; c < count; c++) {
      const k = order[c]!;
      const t = tiles[path[k]!]!;
      t.rot = (answer[k]! + (t.kind === STRAIGHT ? 1 : g.int(1, 3))) % 4;
    }
  }

  const b: Board = { n, tiles, src: made.src, lamp: made.lamp, path, done: false };
  // A grid must not start with the lamp lit.
  const firstTile = tiles[path[0]!]!;
  for (let tries = 0; tries < 4 && flood(b); tries++) firstTile.rot = (firstTile.rot + 1) % 4;
  flood(b);
  for (const t of tiles) t.glow = t.lit ? 1 : 0;
  par = 1.8 + path.length * 0.5;
  return b;
}

function solve(g: Game): void {
  const b = board;
  route = [];
  for (let i = b.lamp * b.n + b.n - 1; i >= 0; i = from[i]!) route.push(i);
  route.reverse();
  b.done = true;
  const quick = gridT <= par;
  clock = Math.min(CLOCK, clock + lerp(3.5, 0.8, clamp(solved / 9, 0, 1)));
  solved++;
  g.add(quick ? 2 : 1);
  g.sfx.good();
  g.haptic(quick ? 18 : 12);
  const ly = boardY + (b.lamp + 0.5) * (SIZE / b.n);
  g.burst(g.w - 21, ly, '#ffe27a', { n: quick ? 20 : 12, speed: 220, life: 0.5, size: 4, grav: 0 });
  g.pop(g.w - 72, ly - 34, quick ? 'Quick +2' : '+1', quick ? '#fff' : '#ffe27a', quick ? 24 : 22);
  phase = FLOW;
  phaseT = 0;
}

/** One piece of path, drawn before it is turned. `hub` adds the round joint in the middle. */
function drawPiece(ctx: CanvasRenderingContext2D, kind: number, s: number, color: string, width: number, hub: boolean): void {
  // The solid piece goes a little past the edge of the tile, so that it meets the piece on the next tile.
  const r = s / 2 + (hub ? 0.5 : 0);
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  // One path and one stroke, so a see-through color does not get darker where the arms meet.
  ctx.beginPath();
  ctx.moveTo(0, -r);
  if (kind === STRAIGHT) {
    ctx.lineTo(0, r);
  } else if (kind === CORNER) {
    ctx.lineTo(0, 0);
    ctx.lineTo(r, 0);
  } else if (kind === TEE) {
    ctx.lineTo(0, r);
    ctx.moveTo(0, 0);
    ctx.lineTo(r, 0);
  } else {
    ctx.lineTo(0, 0);
  }
  ctx.stroke();
  if (hub && kind === END) circle(ctx, 0, 0, width * 0.95, color);
}

function drawBoard(g: Game, ctx: CanvasRenderingContext2D, b: Board, shift: number, live: boolean): void {
  const s = SIZE / b.n;
  const lampOn = b.done;
  ctx.save();
  ctx.translate(shift, 0);

  fillRR(ctx, LEFT - 9, boardY - 9, SIZE + 18, SIZE + 18, 20, '#081222');
  rrect(ctx, LEFT - 9, boardY - 9, SIZE + 18, SIZE + 18, 20);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(120,160,255,0.16)';
  ctx.stroke();

  // The spark source on the left and the lamp on the right, each with a short lead to the grid.
  const sy = boardY + (b.src + 0.5) * s;
  const ly = boardY + (b.lamp + 0.5) * s;
  const width = s * 0.2;
  line(ctx, 15, sy, LEFT + 1, sy, width, '#ffd45e');
  line(ctx, LEFT + SIZE - 1, ly, g.w - 30, ly, width, lampOn ? '#ffd45e' : '#465880');

  for (let i = 0; i < b.tiles.length; i++) {
    const t = b.tiles[i]!;
    const cx = LEFT + ((i % b.n) + 0.5) * s;
    const cy = boardY + (Math.floor(i / b.n) + 0.5) * s;
    // The current runs from the source to the lamp: each tile on the route flashes in its turn.
    let flash = 0;
    if (lampOn && live && phase === FLOW) {
      const k = route.indexOf(i);
      if (k >= 0) flash = clamp(1 - Math.abs(phaseT - (k / route.length) * 0.4 - 0.06) / 0.16, 0, 1);
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(t.rot * (Math.PI / 2) + t.spin);
    const pad = 2.5;
    fillRR(ctx, -s / 2 + pad, -s / 2 + pad, s - pad * 2, s - pad * 2, s * 0.16, t.glow > 0.5 ? '#22345c' : '#17233f');
    if (t.glow > 0.02) {
      ctx.globalAlpha = t.glow * 0.26;
      drawPiece(ctx, t.kind, s, '#ffd45e', width * 2, false);
      ctx.globalAlpha = 1;
    }
    drawPiece(ctx, t.kind, s, '#465880', width, true);
    if (t.glow > 0.02) {
      ctx.globalAlpha = t.glow;
      drawPiece(ctx, t.kind, s, '#ffd45e', width, true);
      ctx.globalAlpha = 1;
    }
    if (flash > 0) {
      ctx.globalAlpha = flash;
      drawPiece(ctx, t.kind, s, '#ffffff', width * 1.25, true);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  // Source: a round cell with a bolt.
  circle(ctx, 15, sy, 12.5, '#ffd45e');
  ctx.beginPath();
  ctx.moveTo(17, sy - 8);
  ctx.lineTo(11, sy + 1);
  ctx.lineTo(15, sy + 1);
  ctx.lineTo(13, sy + 8);
  ctx.lineTo(19, sy - 1);
  ctx.lineTo(15, sy - 1);
  ctx.closePath();
  ctx.fillStyle = '#3a2a05';
  ctx.fill();

  // Lamp: dark glass until the path is complete.
  const lx = g.w - 21;
  if (lampOn) {
    const shine = ctx.createRadialGradient(lx, ly, 4, lx, ly, 54);
    shine.addColorStop(0, 'rgba(255,226,122,0.6)');
    shine.addColorStop(1, 'rgba(255,226,122,0)');
    ctx.fillStyle = shine;
    ctx.fillRect(lx - 54, ly - 54, 108, 108);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU + g.time * 0.8;
      line(ctx, lx + Math.cos(a) * 18, ly - 2 + Math.sin(a) * 18, lx + Math.cos(a) * 24, ly - 2 + Math.sin(a) * 24, 2.5, '#ffe27a');
    }
  } else if (live && phase === PLAY && gridT < par) {
    // The ring around the lamp is the time that still earns the bonus.
    ctx.beginPath();
    ctx.arc(lx, ly - 2, 18, -Math.PI / 2, -Math.PI / 2 + (1 - gridT / par) * TAU);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.stroke();
  }
  fillRR(ctx, lx - 6, ly + 8, 12, 9, 2.5, '#7384a6');
  line(ctx, lx - 6, ly + 12.5, lx + 6, ly + 12.5, 1.5, '#4a5878');
  circle(ctx, lx, ly - 2, 13, lampOn ? '#fff3b8' : '#25345a');
  ring(ctx, lx, ly - 2, 13, 2.5, lampOn ? '#ffd45e' : '#6c7ea8');
  ctx.beginPath();
  ctx.moveTo(lx - 5, ly + 5);
  ctx.lineTo(lx - 3, ly - 3);
  ctx.lineTo(lx, ly + 1);
  ctx.lineTo(lx + 3, ly - 3);
  ctx.lineTo(lx + 5, ly + 5);
  ctx.lineWidth = 1.8;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = lampOn ? '#f0a437' : '#6c7ea8';
  ctx.stroke();
  ctx.restore();
}

createGame({
  bg: '#0d1930',
  hint: 'tap',

  hintAt() {
    // The finger is on a tile of the path that points the wrong way.
    const b = board;
    const s = SIZE / b.n;
    let i = b.path[0]!;
    for (const c of b.path) {
      if (wrong(b.tiles[c]!)) {
        i = c;
        break;
      }
    }
    return { x: LEFT + ((i % b.n) + 0.5) * s + 12, y: boardY + (Math.floor(i / b.n) + 0.5) * s + 16 };
  },

  start(g) {
    boardY = Math.max(132, g.h * 0.5 - 130);
    solved = 0;
    clock = CLOCK;
    gridT = 0;
    phase = PLAY;
    phaseT = 0;
    old = null;
    route = [];
    lastTick = 0;
    board = makeBoard(g);
    demoWait = g.range(0.7, 1);
  },

  update(g, dt) {
    phaseT += dt;
    for (const t of board.tiles) {
      t.spin = approach(t.spin, 0, 26, dt);
      t.glow = approach(t.glow, t.lit ? 1 : 0, 14, dt);
    }
    if (phase === PLAY) {
      // The clock waits for the first touch.
      if (!g.touched) return;
      gridT += dt;
      clock -= dt;
      if (clock <= 0) {
        clock = 0;
        g.over('time');
      } else if (clock < 5 && Math.ceil(clock) !== lastTick) {
        lastTick = Math.ceil(clock);
        g.sfx.tick();
      }
    } else if (phase === FLOW) {
      if (phaseT >= FLOW_TIME) {
        old = board;
        board = makeBoard(g);
        gridT = 0;
        phase = SLIDE;
        phaseT = 0;
        g.sfx.whoosh();
      }
    } else if (phaseT >= SLIDE_TIME) {
      old = null;
      phase = PLAY;
      phaseT = 0;
      demoWait = g.range(0.5, 0.9);
    }
  },

  draw(g, ctx) {
    boardY = Math.max(132, g.h * 0.5 - 130);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#13254a', '#070d1c');
    ctx.fillRect(0, 0, g.w, g.h);
    // Faint dots, like a board with holes for parts.
    ctx.fillStyle = 'rgba(140,170,255,0.07)';
    for (let y = 18; y < g.h; y += 28) {
      for (let x = 12 + ((y / 28) % 2) * 14; x < g.w; x += 28) ctx.fillRect(x, y, 2, 2);
    }

    const low = clock < 8;
    bar(ctx, 40, 104, 280, 8, clock / CLOCK, low ? '#ff8f5a' : '#7fd4ff');

    if (phase === SLIDE && old) {
      const e = ease.outCubic(clamp(phaseT / SLIDE_TIME, 0, 1));
      drawBoard(g, ctx, old, -(g.w + 30) * e, false);
      drawBoard(g, ctx, board, (g.w + 30) * (1 - e), true);
    } else {
      drawBoard(g, ctx, board, 0, true);
    }

    // One small lamp for each grid that is done, where the screen has room below the grid.
    const py = boardY + SIZE + 40;
    if (py < g.h - 14) {
      const shown = Math.min(solved, 12);
      for (let i = 0; i < 12; i++) {
        const x = g.w / 2 + (i - 5.5) * 22;
        if (i < shown) circle(ctx, x, py, 5, '#ffd45e');
        else ring(ctx, x, py, 4.5, 1.5, 'rgba(140,170,255,0.25)');
      }
    }
  },

  down(g, x, y) {
    if (phase !== PLAY) return;
    const b = board;
    const s = SIZE / b.n;
    const col = Math.floor((x - LEFT) / s);
    const row = Math.floor((y - boardY) / s);
    if (col < 0 || row < 0 || col >= b.n || row >= b.n) return;
    const t = b.tiles[row * b.n + col]!;
    t.rot = (t.rot + 1) % 4;
    t.spin -= Math.PI / 2;
    const before = litCount;
    const done = flood(b);
    g.sfx.tone({ f: 520, to: 380, d: 0.04, type: 'square', v: 0.07 });
    g.haptic(8);
    // A turn that joins more tiles to the source gets a higher note for each new tile.
    if (litCount > before) g.sfx.blip(Math.min(litCount - 1, 9));
    if (done) solve(g);
  },

  demo(g, dt) {
    if (phase !== PLAY) return;
    demoWait -= dt;
    if (demoWait > 0) return;
    const b = board;
    const s = SIZE / b.n;
    for (const c of b.path) {
      if (!wrong(b.tiles[c]!)) continue;
      let i = c;
      // Now and then the demo player turns the tile next to the one it wanted.
      if (g.chance(0.05)) i = clamp(c + g.pick([-1, 1]), 0, b.tiles.length - 1);
      g.press(LEFT + ((i % b.n) + 0.5) * s + g.range(-9, 9), boardY + (Math.floor(i / b.n) + 0.5) * s + g.range(-9, 9));
      g.release();
      demoWait = g.range(0.28, 0.55);
      return;
    }
  },
});
