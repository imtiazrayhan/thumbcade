import { TAU, bar, circle, clamp, createGame, fillRR, lerp, line, ring, vgrad, type Dir, type Game } from '@thumbcade/kit';

const COLS = 6;
const MAX_ROWS = 9;
/** Seconds on the clock at the start. The clock never holds more than this. */
const CLOCK = 40;
/** Cells per second on the ice. */
const SPEED = 20;
const CHEER_TIME = 0.65;

const DIRS: readonly Dir[] = ['up', 'right', 'down', 'left'];
const DX = [0, 1, 0, -1];
const DY = [-1, 0, 1, 0];

const ICE = 0;
const ROCK = 1;
const REEDS = 2;

const PLAY = 0;
const CHEER = 1;

interface Trail {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  life: number;
}

let rows = 7;
const pond = new Uint8Array(COLS * MAX_ROWS);
const dist = new Int8Array(COLS * MAX_ROWS);
const dist2 = new Int8Array(COLS * MAX_ROWS);
const first = new Int8Array(COLS * MAX_ROWS);

let duck = 0;
let nest = 0;
/** Position of the duckling in cells, for the drawing. */
let px = 0;
let py = 0;
let facing = 1;
let sliding = false;
let slideFrom = 0;
let slideTo = 0;
let slideDir = 0;
let slideT = 0;
let slideDur = 0.2;
/** One more move can wait while the duckling slides. */
let queued = -1;
/** True after this touch made its one move. */
let usedTouch = false;
/** The slide went over the nest and did not stop there. */
let passed = false;
let squash = 0;
let squashDir = 0;
let nestShake = 0;
let moves = 0;
/** The fewest moves that solve this pond. */
let par = 1;
let solved = 0;
let clock = CLOCK;
let lastTick = 0;
/** True after the first move of the round. The clock waits for it. */
let began = false;
let phase = PLAY;
let phaseT = 0;
/** A new pond fades in. */
let fresh = 0;
let hintDir = 1;
let trails: Trail[] = [];
let tapX = 0;
let tapY = 0;
let tapT = 0;
let demoWait = 0;

let cell = 54;
let bx = 18;
let by = 126;

function layout(g: Game): void {
  cell = Math.min(54, Math.floor((g.h - 146) / rows));
  bx = (g.w - cell * COLS) / 2;
  by = 128 + Math.max(0, (g.h - 146 - cell * rows) * 0.45);
}

const cx = (c: number): number => bx + ((c % COLS) + 0.5) * cell;
const cy = (c: number): number => by + (Math.floor(c / COLS) + 0.5) * cell;

/** Where a slide from `pos` in direction `d` stops. The same cell if the way is shut. */
function slideEnd(pos: number, d: number): number {
  let x = pos % COLS;
  let y = Math.floor(pos / COLS);
  for (;;) {
    const nx = x + DX[d]!;
    const ny = y + DY[d]!;
    if (nx < 0 || ny < 0 || nx >= COLS || ny >= rows || pond[ny * COLS + nx] !== ICE) break;
    x = nx;
    y = ny;
  }
  return y * COLS + x;
}

/** Fewest slides from `start` to each cell where the duckling can stop. `lead` gets the first move of that way. */
function search(start: number, out: Int8Array, lead?: Int8Array): void {
  out.fill(-1);
  out[start] = 0;
  const queue = [start];
  for (let q = 0; q < queue.length; q++) {
    const c = queue[q]!;
    for (let d = 0; d < 4; d++) {
      const e = slideEnd(c, d);
      if (e === c || out[e]! >= 0) continue;
      out[e] = out[c]! + 1;
      if (lead) lead[e] = c === start ? d : lead[c]!;
      queue.push(e);
    }
  }
}

function makePond(g: Game): void {
  const cells = COLS * rows;
  const want = solved === 0 ? 1 : solved < 3 ? 2 : solved < 7 ? 3 : solved < 12 ? 4 : 5;
  let made = false;
  for (let d = want; d >= 1 && !made; d--) {
    for (let attempt = 0; attempt < 120 && !made; attempt++) {
      pond.fill(ICE);
      const count = g.int(Math.round(cells * 0.12), Math.round(cells * 0.2));
      for (let i = 0; i < count; i++) pond[g.int(0, cells - 1)] = g.chance(0.3) ? REEDS : ROCK;
      const start = g.int(0, cells - 1);
      if (pond[start] !== ICE) continue;
      search(start, dist);
      const options: number[] = [];
      for (let c = 0; c < cells; c++) if (dist[c] === d) options.push(c);
      if (options.length === 0) continue;
      const goal = g.pick(options);
      // No dead ends: from each cell where the duckling can stop, the nest is still in reach.
      let open = true;
      for (let c = 0; c < cells && open; c++) {
        if (dist[c]! < 0) continue;
        search(c, dist2);
        if (dist2[goal]! < 0) open = false;
      }
      if (!open) continue;
      duck = start;
      nest = goal;
      par = d;
      made = true;
    }
  }
  if (!made) {
    // Almost never: an empty pond and one slide to the right.
    pond.fill(ICE);
    duck = 0;
    nest = COLS - 1;
    par = 1;
  }
  px = duck % COLS;
  py = Math.floor(duck / COLS);
  search(duck, dist, first);
  hintDir = first[nest]!;
  sliding = false;
  queued = -1;
  moves = 0;
  squash = 0;
  nestShake = 0;
  trails = [];
}

function tryMove(g: Game, d: number): void {
  if (phase !== PLAY) return;
  if (sliding) {
    queued = d;
    return;
  }
  if (DX[d] !== 0) facing = DX[d]!;
  const end = slideEnd(duck, d);
  if (end === duck) {
    // A rock or the bank is in the way. The duckling leans into it and stays.
    squash = 0.6;
    squashDir = d;
    g.sfx.tone({ f: 170, to: 120, d: 0.06, type: 'triangle', v: 0.16 });
    return;
  }
  began = true;
  moves++;
  sliding = true;
  slideFrom = duck;
  slideTo = end;
  slideDir = d;
  slideT = 0;
  passed = false;
  const len = Math.abs((end % COLS) - (duck % COLS)) + Math.abs(Math.floor(end / COLS) - Math.floor(duck / COLS));
  slideDur = 0.07 + len / SPEED;
  g.sfx.noise({ d: slideDur, v: 0.08, f: 3200 });
}

function arrive(g: Game): void {
  sliding = false;
  duck = slideTo;
  px = duck % COLS;
  py = Math.floor(duck / COLS);
  squash = 1;
  squashDir = slideDir;
  trails.push({ x1: cx(slideFrom), y1: cy(slideFrom), x2: cx(duck), y2: cy(duck), life: 1 });
  const x = cx(duck);
  const y = cy(duck);
  g.sfx.thud();
  g.haptic(8);
  g.burst(x + DX[slideDir]! * cell * 0.4, y + DY[slideDir]! * cell * 0.4, '#ffffff', { n: 7, speed: 110, life: 0.35, size: 3 });

  if (duck === nest) {
    const perfect = moves <= par;
    clock = Math.min(CLOCK, clock + lerp(4, 1, clamp(solved / 10, 0, 1)));
    solved++;
    g.add(perfect ? 2 : 1);
    g.sfx.good();
    g.sfx.tone({ f: 1500, to: 2100, d: 0.07, type: 'sine', v: 0.14, at: 0.08 });
    g.sfx.tone({ f: 1700, to: 2400, d: 0.07, type: 'sine', v: 0.14, at: 0.2 });
    g.haptic(perfect ? 18 : 12);
    g.burst(x, y, '#ffe27a', { n: perfect ? 18 : 10, speed: 190, life: 0.5, size: 4, grav: 0 });
    g.pop(clamp(x, 76, g.w - 76), y - cell * 0.75, perfect ? 'Perfect +2' : '+1', perfect ? '#fff' : '#ffe27a', perfect ? 23 : 22);
    queued = -1;
    phase = CHEER;
    phaseT = 0;
  } else if (queued >= 0) {
    const d = queued;
    queued = -1;
    tryMove(g, d);
  }
}

function drawRock(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, flip: number): void {
  ctx.fillStyle = 'rgba(30,80,120,0.22)';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.3, s * 0.42, s * 0.12, 0, 0, TAU);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(flip, 1);
  ctx.beginPath();
  ctx.moveTo(-0.38 * s, 0.28 * s);
  ctx.quadraticCurveTo(-0.48 * s, -0.08 * s, -0.2 * s, -0.3 * s);
  ctx.quadraticCurveTo(0.06 * s, -0.46 * s, 0.3 * s, -0.22 * s);
  ctx.quadraticCurveTo(0.5 * s, 0.04 * s, 0.38 * s, 0.28 * s);
  ctx.closePath();
  ctx.fillStyle = '#62738f';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-0.3 * s, 0.1 * s);
  ctx.quadraticCurveTo(-0.34 * s, -0.12 * s, -0.16 * s, -0.24 * s);
  ctx.quadraticCurveTo(0.02 * s, -0.32 * s, 0.1 * s, -0.12 * s);
  ctx.quadraticCurveTo(-0.08 * s, 0.02 * s, -0.3 * s, 0.1 * s);
  ctx.closePath();
  ctx.fillStyle = '#8496b3';
  ctx.fill();
  // Snow on top.
  ctx.beginPath();
  ctx.moveTo(-0.27 * s, -0.22 * s);
  ctx.quadraticCurveTo(0.03 * s, -0.52 * s, 0.33 * s, -0.18 * s);
  ctx.quadraticCurveTo(0.2 * s, -0.22 * s, 0.12 * s, -0.16 * s);
  ctx.quadraticCurveTo(0.0 * s, -0.26 * s, -0.1 * s, -0.17 * s);
  ctx.quadraticCurveTo(-0.2 * s, -0.25 * s, -0.27 * s, -0.22 * s);
  ctx.closePath();
  ctx.fillStyle = '#f4fbff';
  ctx.fill();
  ctx.restore();
}

function drawReeds(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, t: number, seed: number): void {
  ctx.fillStyle = 'rgba(30,80,120,0.2)';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.32, s * 0.4, s * 0.1, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#f4fbff';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.24, s * 0.36, s * 0.15, 0, 0, TAU);
  ctx.fill();
  for (let i = 0; i < 4; i++) {
    const dx = (i - 1.5) * s * 0.17;
    const lean = Math.sin(t * 1.4 + seed + i * 1.9) * s * 0.03 + (i - 1.5) * s * 0.04;
    const top = y - s * (0.3 + ((i * 7 + seed) % 3) * 0.06);
    line(ctx, x + dx, y + s * 0.24, x + dx + lean, top, 2.4, '#4f7445');
    ctx.fillStyle = '#7a4a22';
    ctx.beginPath();
    ctx.ellipse(x + dx + lean * 0.8, top + s * 0.13, s * 0.055, s * 0.13, lean * 0.02, 0, TAU);
    ctx.fill();
  }
}

function drawNest(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, home: boolean, t: number): void {
  if (home) {
    const glow = ctx.createRadialGradient(x, y, s * 0.1, x, y, s * 0.95);
    glow.addColorStop(0, 'rgba(255,226,122,0.75)');
    glow.addColorStop(1, 'rgba(255,226,122,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - s, y - s, s * 2, s * 2);
  } else {
    // A turning dashed ring marks the place to stop.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(t * 0.9);
    ctx.setLineDash([s * 0.2, s * 0.16]);
    ctx.lineDashOffset = 0;
    ring(ctx, 0, 0, s * 0.47 + Math.sin(t * 4) * 1.2, 2.5, 'rgba(255,255,255,0.85)');
    ctx.setLineDash([]);
    ctx.restore();
  }
  ctx.fillStyle = '#74491b';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.07, s * 0.38, s * 0.28, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#c9963f';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.02, s * 0.38, s * 0.27, 0, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#5a3611';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.03, s * 0.25, s * 0.16, 0, 0, TAU);
  ctx.fill();
  // Straw around the rim.
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + 0.2;
    const rx = Math.cos(a) * s * 0.32;
    const ry = Math.sin(a) * s * 0.22 + s * 0.02;
    const tx = -Math.sin(a) * s * 0.1;
    const ty = Math.cos(a) * s * 0.07;
    line(ctx, x + rx - tx, y + ry - ty, x + rx + tx, y + ry + ty + (i % 2) * 2, 2, i % 3 === 0 ? '#8a5a22' : '#ecc873');
  }
}

function drawDuck(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, face: number, sx: number, sy: number, hop: number): void {
  ctx.fillStyle = 'rgba(30,80,120,0.25)';
  ctx.beginPath();
  ctx.ellipse(x, y + s * 0.31, s * 0.3 * (1 - hop / s), s * 0.09, 0, 0, TAU);
  ctx.fill();
  ctx.save();
  ctx.translate(x, y + s * 0.3 - hop);
  ctx.scale(face * sx, sy);
  ctx.translate(0, -s * 0.3);
  // Feet.
  ctx.fillStyle = '#ff8a2b';
  ctx.beginPath();
  ctx.ellipse(-0.09 * s, 0.29 * s, 0.07 * s, 0.035 * s, 0, 0, TAU);
  ctx.ellipse(0.1 * s, 0.29 * s, 0.07 * s, 0.035 * s, 0, 0, TAU);
  ctx.fill();
  // Tail.
  ctx.beginPath();
  ctx.moveTo(-0.24 * s, 0.0 * s);
  ctx.lineTo(-0.4 * s, -0.1 * s);
  ctx.lineTo(-0.28 * s, 0.12 * s);
  ctx.closePath();
  ctx.fillStyle = '#f5bd2c';
  ctx.fill();
  // Body.
  ctx.fillStyle = '#ffd23f';
  ctx.beginPath();
  ctx.ellipse(-0.03 * s, 0.07 * s, 0.29 * s, 0.23 * s, 0, 0, TAU);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-0.08 * s, 0.09 * s, 0.14 * s, 0.1 * s, -0.3, 0, TAU);
  ctx.fillStyle = '#f5bd2c';
  ctx.fill();
  // Head.
  circle(ctx, 0.13 * s, -0.18 * s, 0.19 * s, '#ffe066');
  ctx.beginPath();
  ctx.moveTo(0.28 * s, -0.22 * s);
  ctx.lineTo(0.45 * s, -0.15 * s);
  ctx.lineTo(0.28 * s, -0.09 * s);
  ctx.closePath();
  ctx.fillStyle = '#ff8a2b';
  ctx.fill();
  circle(ctx, 0.19 * s, -0.23 * s, 0.038 * s, '#2b1a05');
  circle(ctx, 0.2 * s, -0.245 * s, 0.013 * s, '#fff');
  // A tuft of down on the head.
  line(ctx, 0.08 * s, -0.36 * s, 0.03 * s, -0.43 * s, 2, '#ffe066');
  line(ctx, 0.12 * s, -0.37 * s, 0.12 * s, -0.45 * s, 2, '#ffe066');
  ctx.restore();
}

/** The game's own hint: a finger that swipes in the direction of the answer. */
function drawHint(g: Game, ctx: CanvasRenderingContext2D): void {
  const fade = Math.min(1, g.time * 3);
  const p = (g.time % 1.5) / 1.5;
  const go = Math.min(1, p / 0.55);
  const d = (1 - Math.pow(1 - go, 3)) * 64;
  const ox = DX[hintDir]! * d;
  const oy = DY[hintDir]! * d;
  const x0 = g.w / 2 - DX[hintDir]! * 32;
  const y0 = Math.min(g.h * 0.82, by + rows * cell - 50) - DY[hintDir]! * 32;
  const out = p > 0.7 ? Math.max(0, (1 - p) / 0.3) : 1;
  ctx.globalAlpha = fade * 0.45 * out;
  line(ctx, x0, y0, x0 + ox, y0 + oy, 10, '#fff');
  ctx.globalAlpha = fade * out;
  ring(ctx, x0 + ox, y0 + oy, 17.5, 3, 'rgba(0,0,0,0.28)');
  circle(ctx, x0 + ox, y0 + oy, 15, 'rgba(255,255,255,0.94)');
  ctx.globalAlpha = 1;
}

createGame({
  bg: '#12304a',
  arrows: true,

  start(g) {
    rows = g.h < 560 ? 7 : g.h < 700 ? 8 : 9;
    layout(g);
    solved = 0;
    clock = CLOCK;
    lastTick = 0;
    began = false;
    phase = PLAY;
    phaseT = 0;
    fresh = 0;
    facing = 1;
    usedTouch = false;
    tapT = 0;
    makePond(g);
    demoWait = g.range(0.8, 1.1);
  },

  update(g, dt) {
    phaseT += dt;
    squash = Math.max(0, squash - dt * 5.5);
    nestShake = Math.max(0, nestShake - dt * 3);
    fresh = Math.max(0, fresh - dt * 4);
    tapT = Math.max(0, tapT - dt * 3);
    for (let i = trails.length - 1; i >= 0; i--) {
      trails[i]!.life -= dt * 0.9;
      if (trails[i]!.life <= 0) trails.splice(i, 1);
    }

    if (phase === CHEER) {
      if (phaseT >= CHEER_TIME) {
        makePond(g);
        phase = PLAY;
        phaseT = 0;
        fresh = 1;
        // The demo player looks at a new pond for longer when the answer has more moves.
        demoWait = g.range(0.5, 0.9) + par * 0.35;
        g.sfx.whoosh();
      }
      return;
    }

    if (sliding) {
      slideT += dt / slideDur;
      const t = Math.min(1, slideT);
      px = lerp(slideFrom % COLS, slideTo % COLS, t);
      py = lerp(Math.floor(slideFrom / COLS), Math.floor(slideTo / COLS), t);
      // The nest is on the way but the slide does not stop there.
      if (!passed && slideTo !== nest) {
        const nx = nest % COLS;
        const ny = Math.floor(nest / COLS);
        const over =
          DX[slideDir] !== 0
            ? ny === py && (px - nx) * DX[slideDir]! >= 0 && ((slideFrom % COLS) - nx) * DX[slideDir]! < 0
            : nx === px && (py - ny) * DY[slideDir]! >= 0 && (Math.floor(slideFrom / COLS) - ny) * DY[slideDir]! < 0;
        if (over) {
          passed = true;
          nestShake = 1;
          g.sfx.tone({ f: 900, to: 300, d: 0.16, type: 'sine', v: 0.14 });
          g.pop(clamp(cx(nest), 60, g.w - 60), cy(nest) - cell * 0.6, 'Slid past!', '#ffffff', 16);
          g.burst(cx(nest), cy(nest), '#ecc873', { n: 5, speed: 90, life: 0.4, size: 3 });
        }
      }
      if (t >= 1) arrive(g);
    }

    if (!began) return;
    clock -= dt;
    if (clock <= 0) {
      clock = 0;
      g.over('time');
    } else if (clock < 5 && Math.ceil(clock) !== lastTick) {
      lastTick = Math.ceil(clock);
      g.sfx.tick();
    }
  },

  draw(g, ctx) {
    layout(g);
    const w = cell * COLS;
    const h = cell * rows;
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#1d4468', '#0b2136');
    ctx.fillRect(0, 0, g.w, g.h);
    // Slow snow in the air.
    for (let i = 0; i < 26; i++) {
      const x = (i * 73 + Math.sin(g.time * 0.5 + i) * 10) % g.w;
      const y = (i * 137 + g.time * (9 + (i % 5) * 4)) % g.h;
      circle(ctx, x, y, 1.2 + (i % 3) * 0.6, 'rgba(255,255,255,0.22)');
    }

    // The bank of snow, and the ice inside it.
    fillRR(ctx, bx - 13, by - 13, w + 26, h + 26, 28, '#eef7fd');
    fillRR(ctx, bx - 6, by - 4, w + 12, h + 12, 21, '#c2dcee');
    fillRR(ctx, bx - 2, by - 2, w + 4, h + 4, 17, vgrad(ctx, by, by + h, '#c6ecfa', '#8ecbe9'));
    ctx.save();
    ctx.beginPath();
    ctx.rect(bx - 2, by - 2, w + 4, h + 4);
    ctx.clip();
    // Skate marks in the ice.
    ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = bx + ((i * 97) % w);
      const y = by + ((i * 59) % h);
      line(ctx, x, y, x + 26 + (i % 4) * 12, y - 9 - (i % 3) * 5, 1.5, 'rgba(255,255,255,0.4)');
    }
    // A small mark where four cells meet, so that the eye can count cells.
    ctx.fillStyle = 'rgba(40,110,160,0.28)';
    for (let r = 1; r < rows; r++) {
      for (let c = 1; c < COLS; c++) ctx.fillRect(bx + c * cell - 1.5, by + r * cell - 1.5, 3, 3);
    }
    for (const t of trails) {
      ctx.globalAlpha = t.life * 0.55;
      line(ctx, t.x1, t.y1 + cell * 0.26, t.x2, t.y2 + cell * 0.26, 5, '#ffffff');
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    const home = phase === CHEER;
    const shake = Math.sin(nestShake * 30) * nestShake * 4;
    drawNest(ctx, cx(nest) + shake, cy(nest), cell, home, g.time);

    // The duckling goes in its row, so that a rock below it is in front of it.
    const dx = bx + (px + 0.5) * cell;
    const dy = by + (py + 0.5) * cell;
    let sx = 1;
    let sy = 1;
    if (sliding) {
      if (DX[slideDir] !== 0) [sx, sy] = [1.12, 0.92];
      else [sx, sy] = [0.92, 1.12];
    } else if (squash > 0) {
      const q = squash * squash * 0.24;
      if (DX[squashDir] !== 0) [sx, sy] = [1 - q, 1 + q * 0.8];
      else [sx, sy] = [1 + q * 0.8, 1 - q];
    }
    const hop = home ? Math.abs(Math.sin(phaseT * 11)) * cell * 0.16 * (1 - phaseT / CHEER_TIME) : 0;
    const duckRow = Math.round(py);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < COLS; c++) {
        const i = r * COLS + c;
        const kind = pond[i]!;
        if (kind === ROCK) drawRock(ctx, cx(i), cy(i), cell, i % 2 === 0 ? 1 : -1);
        else if (kind === REEDS) drawReeds(ctx, cx(i), cy(i), cell, g.time, i);
      }
      if (r === duckRow) drawDuck(ctx, dx, dy, cell, facing, sx, sy, hop);
    }

    if (fresh > 0) {
      ctx.globalAlpha = fresh * 0.8;
      fillRR(ctx, bx - 2, by - 2, w + 4, h + 4, 17, '#ffffff');
      ctx.globalAlpha = 1;
    }
    if (tapT > 0) {
      ctx.globalAlpha = tapT * 0.6;
      ring(ctx, tapX, tapY, 10 + (1 - tapT) * 20, 2.5, '#fff');
      ctx.globalAlpha = 1;
    }

    // The clock, and one pip for each move of the shortest answer.
    bar(ctx, 30, 104, 214, 8, clock / CLOCK, clock < 8 ? '#ff8f5a' : '#9fe3ff');
    const lost = moves > par;
    for (let i = 0; i < par; i++) {
      const x = g.w - 34 - (par - 1 - i) * 15;
      if (!lost && i >= moves) circle(ctx, x, 108, 5, '#ffe27a');
      else ring(ctx, x, 108, 4.2, 1.8, lost ? 'rgba(255,255,255,0.28)' : 'rgba(255,226,122,0.6)');
    }

    if (!began && !g.demo && g.state === 'playing') drawHint(g, ctx);
  },

  down(_g, x, y) {
    usedTouch = false;
    tapX = x;
    tapY = y;
    tapT = 1;
  },

  swipe(g, dir) {
    // One long drag can fire many swipes. One touch makes one move.
    if (g.pointer.down) {
      if (usedTouch) return;
      usedTouch = true;
    }
    tryMove(g, DIRS.indexOf(dir));
  },

  demo(g, dt) {
    if (phase !== PLAY || sliding) return;
    demoWait -= dt;
    if (demoWait > 0) return;
    search(duck, dist, first);
    let d = dist[nest]! > 0 ? first[nest]! : g.int(0, 3);
    // Now and then the demo player picks a way that does not help.
    if (began && g.chance(0.12)) d = g.int(0, 3);
    g.flick(DIRS[d]!);
    demoWait = g.range(0.4, 0.8);
  },
});
