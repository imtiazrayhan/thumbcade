import { TAU, circle, clamp, createGame, fillRR, lerp, poly, star, vgrad, type Dir, type Game } from '@thumbcade/kit';

const COLS = 12;
const CELL = 28;
const BOARD_X = (360 - COLS * CELL) / 2;
/** How round the noodle bends at a corner. */
const BEND = 11;
const NOODLE = '#ffd35c';
const CRUST = '#d98a1c';
const STAR = '#7ef0ff';
const STAR_TIME = 5.5;

interface Cell {
  x: number;
  y: number;
}

const VEC: Record<Dir, Cell> = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};
const OPP: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };
const DIRS: Dir[] = ['up', 'right', 'down', 'left'];

let rowsN = 18;
let boardY = 110;
/** The noodle, head first. The head is on its way to cell 0 and gets there when `prog` is 1. */
let body: Cell[] = [];
/** The cell the tail left on the last step. The tail end slides from here. */
let tailFrom: Cell = { x: 0, y: 0 };
let dir: Dir = 'right';
let queue: Dir[] = [];
let prog = 1;
let moving = false;
let grow = 0;
let eaten = 0;
let steps = 0;
let food: Cell = { x: 0, y: 0 };
let bonus: Cell | null = null;
let bonusT = 0;
/** Lumps that travel down the noodle after a meal, as a distance from the head in cells. */
let gulps: number[] = [];
let chew = 0;
let demoStep = -1;
let demoAt = 0.6;

const cellX = (c: Cell): number => BOARD_X + (c.x + 0.5) * CELL;
const cellY = (c: Cell): number => boardY + (c.y + 0.5) * CELL;
const same = (a: Cell, b: Cell | null): boolean => b !== null && a.x === b.x && a.y === b.y;
const pace = (): number => Math.min(11, 6 + eaten * 0.18);

function freeCell(g: Game): Cell {
  const taken = (c: Cell): boolean => same(c, food) || same(c, bonus) || body.some((b) => same(b, c));
  const head = body[0]!;
  for (let i = 0; i < 80; i++) {
    const c = { x: g.int(0, COLS - 1), y: g.int(0, rowsN - 1) };
    if (taken(c)) continue;
    // The first few dumplings are a short way from the head, so the round starts with quick points.
    const far = Math.abs(c.x - head.x) + Math.abs(c.y - head.y);
    if (eaten <= 4 && i < 60 && (far < 3 || far > 7)) continue;
    return c;
  }
  for (let y = 0; y < rowsN; y++) {
    for (let x = 0; x < COLS; x++) if (!taken({ x, y })) return { x, y };
  }
  return { x: 0, y: 0 };
}

function reset(g: Game): void {
  // The board fills the space under the score, so the number of rows comes from the height.
  const top = 104;
  const space = g.h - 14 - top;
  rowsN = Math.floor(space / CELL);
  boardY = top + (space - rowsN * CELL) / 2;

  const row = Math.floor(rowsN / 2);
  body = [4, 3, 2, 1].map((x) => ({ x, y: row }));
  tailFrom = { x: 1, y: row };
  dir = 'right';
  queue = [];
  prog = 1;
  // The noodle waits for the first swipe, so nobody hits a wall before they know the control.
  moving = g.demo;
  grow = 0;
  eaten = 0;
  steps = 0;
  bonus = null;
  bonusT = 0;
  gulps = [];
  chew = 0;
  demoStep = -1;
  demoAt = 0.6;
  // The first dumpling is near and needs one turn.
  food = { x: 7, y: row - 3 };
}

function eat(g: Game): void {
  const h = body[0]!;
  if (same(h, food)) {
    eaten++;
    grow++;
    g.add(1);
    chew = 1;
    gulps.push(0);
    g.sfx.blip((eaten - 1) % 10);
    g.haptic(10);
    g.burst(cellX(h), cellY(h), '#fff6e6', { n: 9, speed: 120, grav: 0, life: 0.35, size: 4 });
    food = freeCell(g);
    if (eaten % 5 === 0) {
      bonus = freeCell(g);
      bonusT = STAR_TIME;
    }
  }
  if (bonus && same(h, bonus)) {
    g.add(3);
    chew = 1;
    g.sfx.coin();
    g.haptic(14);
    g.burst(cellX(h), cellY(h), STAR, { n: 14, speed: 170, grav: 0, life: 0.45 });
    g.pop(cellX(h), cellY(h) - 22, '+3', STAR, 22);
    bonus = null;
  }
}

/** Wall, or a part of the noodle that will still be there after the next step. */
function blockedAt(x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= COLS || y >= rowsN) return true;
  const n = body.length - (grow > 0 ? 0 : 1);
  for (let i = 0; i < n; i++) if (body[i]!.x === x && body[i]!.y === y) return true;
  return false;
}

function die(g: Game): void {
  // Keep the head in the last good cell for the last frame.
  prog = 1;
  const every = Math.max(1, Math.ceil(body.length / 30));
  for (let i = 0; i < body.length; i += every) {
    g.burst(cellX(body[i]!), cellY(body[i]!), i % 2 ? NOODLE : '#fff', { n: 4, speed: 150, life: 0.6, size: 4 });
  }
  g.over();
}

/** The head is in the middle of a cell. Turn if a turn waits, then start the next step. */
function arrive(g: Game): void {
  eat(g);
  const turn = queue.shift();
  if (turn && turn !== OPP[dir]) dir = turn;
  const h = body[0]!;
  const nx = h.x + VEC[dir].x;
  const ny = h.y + VEC[dir].y;
  if (blockedAt(nx, ny)) {
    die(g);
    return;
  }
  body.unshift({ x: nx, y: ny });
  if (grow > 0) {
    grow--;
    tailFrom = body[body.length - 1]!;
  } else {
    tailFrom = body.pop()!;
  }
  steps++;
}

// ---------------------------------------------------------------- demo player

/**
 * Shortest way from the head of `snake` to a cell, as a list of cell numbers from the first step
 * to the target. A cell under the body opens when the tail has moved past it.
 */
function route(snake: Cell[], extra: number, tx: number, ty: number): number[] | null {
  const total = COLS * rowsN;
  const n = snake.length;
  const opens = new Int16Array(total);
  for (let i = 0; i < n; i++) opens[snake[i]!.y * COLS + snake[i]!.x] = n - i + extra;
  const from = new Int16Array(total).fill(-1);
  const far = new Int16Array(total).fill(-1);
  const start = snake[0]!.y * COLS + snake[0]!.x;
  const goal = ty * COLS + tx;
  if (goal === start) return null;
  const q = [start];
  far[start] = 0;
  for (let qi = 0; qi < q.length && far[goal] === -1; qi++) {
    const c = q[qi]!;
    const cx = c % COLS;
    const cy = (c - cx) / COLS;
    const d = far[c]! + 1;
    for (const k of DIRS) {
      const nx = cx + VEC[k].x;
      const ny = cy + VEC[k].y;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= rowsN) continue;
      const i = ny * COLS + nx;
      if (far[i] !== -1 || opens[i]! > d) continue;
      far[i] = d;
      from[i] = c;
      q.push(i);
    }
  }
  if (far[goal] === -1) return null;
  const path: number[] = [];
  for (let c = goal; c !== start; c = from[c]!) path.push(c);
  return path.reverse();
}

/** Number of cells the head of `snake` can get to. */
function room(snake: Cell[]): number {
  const seen = new Uint8Array(COLS * rowsN);
  for (const c of snake) seen[c.y * COLS + c.x] = 1;
  const q = [snake[0]!];
  let count = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const c = q[qi]!;
    for (const k of DIRS) {
      const nx = c.x + VEC[k].x;
      const ny = c.y + VEC[k].y;
      if (nx < 0 || ny < 0 || nx >= COLS || ny >= rowsN || seen[ny * COLS + nx]) continue;
      seen[ny * COLS + nx] = 1;
      count++;
      q.push({ x: nx, y: ny });
    }
  }
  return count;
}

/** The direction the demo player wants for the step after the head arrives. */
function plan(): Dir {
  const head = body[0]!;
  const targets: Cell[] = bonus ? [bonus, food] : [food];
  for (const t of targets) {
    const path = route(body, grow, t.x, t.y);
    if (!path) continue;
    if (t === bonus && path.length > bonusT * pace() - 1) continue;
    // After the meal the noodle must still be able to get to its tail. If it cannot, the way is a trap.
    const after: Cell[] = [];
    for (let i = path.length - 1; i >= 0; i--) after.push({ x: path[i]! % COLS, y: Math.floor(path[i]! / COLS) });
    for (const c of body) after.push(c);
    after.length = Math.min(after.length, body.length + grow + 1);
    const tail = after[after.length - 1]!;
    if (route(after, 0, tail.x, tail.y)) {
      const first = path[0]!;
      const fx = first % COLS;
      const fy = Math.floor(first / COLS);
      return DIRS.find((k) => head.x + VEC[k].x === fx && head.y + VEC[k].y === fy) ?? dir;
    }
  }
  // No safe meal. Stay alive: keep the tail in reach, and stay far from it so there is room to wait.
  let best = dir;
  let bestScore = -1;
  for (const k of DIRS) {
    if (k === OPP[dir]) continue;
    const nx = head.x + VEC[k].x;
    const ny = head.y + VEC[k].y;
    if (blockedAt(nx, ny)) continue;
    const after = [{ x: nx, y: ny }, ...body];
    if (grow === 0) after.pop();
    const tail = after[after.length - 1]!;
    const back = route(after, 0, tail.x, tail.y);
    const score = back ? 1000 + back.length : room(after);
    if (score > bestScore) {
      bestScore = score;
      best = k;
    }
  }
  return best;
}

// ---------------------------------------------------------------- drawing

interface Pt {
  x: number;
  y: number;
}

/** The middle line of the noodle, from the moving head to the moving end of the tail. */
function spine(): Pt[] {
  const t = clamp(prog, 0, 1);
  const n = body.length;
  const neck = body[1]!;
  const pts: Pt[] = [{ x: lerp(cellX(neck), cellX(body[0]!), t), y: lerp(cellY(neck), cellY(body[0]!), t) }];
  for (let i = 1; i < n; i++) pts.push({ x: cellX(body[i]!), y: cellY(body[i]!) });
  const end = body[n - 1]!;
  if (!same(tailFrom, end)) pts.push({ x: lerp(cellX(tailFrom), cellX(end), t), y: lerp(cellY(tailFrom), cellY(end), t) });
  return pts;
}

/** One thick line through the points, with a round bend at each corner. */
function strokeSpine(ctx: CanvasRenderingContext2D, pts: Pt[], width: number, color: string): void {
  const last = pts.length - 1;
  ctx.beginPath();
  ctx.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < last; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const c = pts[i + 1]!;
    // The two end parts are short while the noodle moves. The bend cannot be longer than they are.
    const inLen = Math.hypot(b.x - a.x, b.y - a.y) * (i === 1 ? 1 : 0.5);
    const outLen = Math.hypot(c.x - b.x, c.y - b.y) * (i === last - 1 ? 1 : 0.5);
    ctx.arcTo(b.x, b.y, c.x, c.y, Math.min(BEND, inLen, outLen));
  }
  ctx.lineTo(pts[last]!.x, pts[last]!.y);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

/** A point on the spine, `d` cells from the head. */
function along(pts: Pt[], d: number): Pt {
  const i = clamp(Math.floor(d), 0, pts.length - 2);
  const a = pts[i]!;
  const b = pts[i + 1]!;
  const t = clamp(d - i, 0, 1);
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

/** The same, but pulled to the inside of a bend, where the round corner of the noodle is. */
function alongBend(pts: Pt[], d: number): Pt {
  const a = along(pts, d - 0.35);
  const b = along(pts, d);
  const c = along(pts, d + 0.35);
  return { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
}

function drawNoodle(g: Game, ctx: CanvasRenderingContext2D): void {
  const pts = spine();
  const head = pts[0]!;
  const dead = g.state === 'over';
  if (dead) ctx.globalAlpha = 0.5;

  // Shadow, crust, noodle, shine: four lines on the same path.
  ctx.save();
  ctx.translate(0, 4);
  strokeSpine(ctx, pts, 19, 'rgba(0,0,0,0.25)');
  ctx.restore();
  strokeSpine(ctx, pts, 20, CRUST);
  for (const d of gulps) {
    const p = alongBend(pts, d);
    circle(ctx, p.x, p.y, 13, CRUST);
  }
  circle(ctx, head.x, head.y, 13.5, CRUST);
  strokeSpine(ctx, pts, 15, NOODLE);
  for (const d of gulps) {
    const p = alongBend(pts, d);
    circle(ctx, p.x, p.y, 10.5, NOODLE);
  }
  circle(ctx, head.x, head.y, 11, NOODLE);
  strokeSpine(ctx, pts, 4, 'rgba(255,255,255,0.3)');

  // Face. The eyes look where the noodle goes.
  const v = VEC[dir];
  const sx = -v.y;
  const sy = v.x;
  for (const side of [-1, 1]) {
    const ex = head.x + v.x * 2.5 + sx * side * 5.5;
    const ey = head.y + v.y * 2.5 + sy * side * 5.5;
    if (dead) {
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#5a2a10';
      ctx.beginPath();
      ctx.moveTo(ex - 2.5, ey - 2.5);
      ctx.lineTo(ex + 2.5, ey + 2.5);
      ctx.moveTo(ex + 2.5, ey - 2.5);
      ctx.lineTo(ex - 2.5, ey + 2.5);
      ctx.stroke();
    } else {
      circle(ctx, ex, ey, 4.4, '#fff');
      circle(ctx, ex + v.x * 1.6, ey + v.y * 1.6, 2.3, '#3a1608');
    }
  }
  if (chew > 0 && !dead) circle(ctx, head.x + v.x * 8, head.y + v.y * 8, 3.2 * chew, '#7a2f12');
  ctx.globalAlpha = 1;
}

/** A soup dumpling from above: a round body with folds that turn in to a knot. */
function drawDumpling(ctx: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const bob = Math.sin(t * 4.2) * 2.2;
  const yy = y - 1 + bob;
  ctx.fillStyle = 'rgba(0,0,0,0.32)';
  ctx.beginPath();
  ctx.ellipse(x, y + 11, 10 - bob, 3.4, 0, 0, TAU);
  ctx.fill();
  circle(ctx, x, yy, 12.5, '#d9b27c');
  circle(ctx, x, yy - 0.8, 11.3, '#fff8ec');
  ctx.strokeStyle = '#d3ab74';
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * 3, yy + Math.sin(a) * 3);
    ctx.quadraticCurveTo(
      x + Math.cos(a + 0.45) * 6,
      yy + Math.sin(a + 0.45) * 6,
      x + Math.cos(a + 0.7) * 8.8,
      yy + Math.sin(a + 0.7) * 8.8,
    );
    ctx.stroke();
  }
  circle(ctx, x, yy, 2.6, '#e6c99b');
}

createGame({
  bg: '#3a1218',
  hint: 'swipe',
  arrows: true,

  start(g) {
    reset(g);
  },

  resize(g) {
    // The frame can change size before the round starts. A round that moves keeps its board.
    if (g.state === 'idle' || (g.state === 'playing' && !moving)) reset(g);
  },

  update(g, dt) {
    chew = Math.max(0, chew - dt * 4);
    if (!moving) return;
    for (let i = gulps.length - 1; i >= 0; i--) {
      gulps[i] = gulps[i]! + dt * 18;
      if (gulps[i]! > body.length) gulps.splice(i, 1);
    }
    if (bonus) {
      bonusT -= dt;
      if (bonusT <= 0) {
        g.burst(cellX(bonus), cellY(bonus), STAR, { n: 6, speed: 60, grav: 0, life: 0.3, size: 3 });
        bonus = null;
      }
    }
    prog += pace() * dt;
    // The mouth is on the food a little before the head is in the middle of the cell.
    if (prog >= 0.55) eat(g);
    while (prog >= 1 && g.state === 'playing') {
      prog -= 1;
      arrive(g);
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#4a1a20', '#2a0c12');
    ctx.fillRect(0, 0, g.w, g.h);

    // The board: a dark tray with a faint check.
    const bw = COLS * CELL;
    const bh = rowsN * CELL;
    fillRR(ctx, BOARD_X - 7, boardY - 7, bw + 14, bh + 14, 16, '#6b2a2a');
    fillRR(ctx, BOARD_X - 4, boardY - 4, bw + 8, bh + 8, 13, '#24090e');
    for (let y = 0; y < rowsN; y++) {
      for (let x = y % 2; x < COLS; x += 2) {
        fillRR(ctx, BOARD_X + x * CELL + 1, boardY + y * CELL + 1, CELL - 2, CELL - 2, 6, 'rgba(255,220,190,0.055)');
      }
    }

    drawDumpling(ctx, cellX(food), cellY(food), g.time);

    if (bonus) {
      const x = cellX(bonus);
      const y = cellY(bonus);
      // The ring is the time that is left. The star flashes when the time is almost up.
      const blink = bonusT < 1.5 && Math.floor(bonusT * 8) % 2 === 0;
      ctx.globalAlpha = blink ? 0.4 : 1;
      ctx.beginPath();
      ctx.arc(x, y, 13, -Math.PI / 2, -Math.PI / 2 + (bonusT / STAR_TIME) * TAU);
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(126,240,255,0.6)';
      ctx.stroke();
      star(ctx, x, y, 10 + Math.sin(g.time * 8) * 1.2, 5, 0.5, -Math.PI / 2 + Math.sin(g.time * 3) * 0.3);
      ctx.fillStyle = STAR;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    drawNoodle(g, ctx);

    // Before the first swipe, three small arrows show the ways the noodle can go.
    if (!moving && g.state !== 'over') {
      const h = body[0]!;
      const beat = 0.5 + 0.5 * Math.sin(g.time * 5);
      ctx.fillStyle = `rgba(255,255,255,${0.35 + beat * 0.4})`;
      for (const k of DIRS) {
        if (k === OPP[dir]) continue;
        const r = 23 + beat * 4;
        poly(ctx, cellX(h) + VEC[k].x * r, cellY(h) + VEC[k].y * r, 6, 3, Math.atan2(VEC[k].y, VEC[k].x));
        ctx.fill();
      }
    }
  },

  swipe(g, d) {
    moving = true;
    const last = queue.length > 0 ? queue[queue.length - 1]! : dir;
    // The same way again changes nothing. A turn back into the body is not possible.
    if (d === last || d === OPP[last] || queue.length >= 2) return;
    queue.push(d);
    g.sfx.tick();
  },

  demo(g, dt) {
    // One decision for each cell, made a little before the head gets there, like a person does.
    if (demoStep === steps || (prog < demoAt && prog + pace() * dt < 1)) return;
    demoStep = steps;
    demoAt = g.range(0.58, 0.8);
    const want = plan();
    if (want !== dir) g.flick(want);
  },
});
