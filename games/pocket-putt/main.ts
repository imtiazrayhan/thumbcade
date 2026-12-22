import { circle, clamp, createGame, ease, fillRR, line, ring, rrect, vgrad, type Game } from '@thumbcade/kit';

const BALL_R = 8;
const CUP_R = 13;
/** The ball drops when its middle is this close to the middle of the cup... */
const DROP_R = 12;
/** ...and it is not faster than this. A faster ball rides the rim and leaves. */
const DROP_SPEED = 260;
/** Fixed time step of the physics. The demo player tests its shots with the same steps. */
const STEP = 1 / 240;
const MAX_PULL = 120;
const MIN_PULL = 12;
const MAX_SPEED = 940;
const FRICTION = 210;
const DRAG = 0.55;
const BOUNCE = 0.78;
const STOP = 6;
/** The felt. The bottom edge depends on the height of the screen. */
const GX0 = 14;
const GX1 = 346;
const GY0 = 124;
const CORNER = 26;
const BLOCK_R = 7;
/** Smallest space between two blocks, or a block and an edge. The ball is 16 wide. */
const GAP = 26;
const BANK_START = 5;
const BANK_MAX = 7;
/** Physics steps from the moment the demo player picks a shot to the moment it lets go. */
const DEMO_LEAD = 164;
/** How far off the demo player can be: the angle in radians, the power as a share. */
const DEMO_AIM_ERR = 0.05;
const DEMO_POWER_ERR = 0.05;

const GOLD = '#ffd95a';
const FLAG = '#ff5d6c';

const NONE = 0;
const HIT = 1;
const LIP = 2;
const SUNK = 3;

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** The ball is on the rim of the cup, too fast to drop. */
  lip: boolean;
}

interface Block {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Not 0 for a block that moves from side to side, between `lo` and `hi`. */
  vx: number;
  lo: number;
  hi: number;
}

interface Hole {
  cx: number;
  cy: number;
  blocks: Block[];
}

let ball: Body = { x: 0, y: 0, vx: 0, vy: 0, lip: false };
let hole: Hole = { cx: 0, cy: 0, blocks: [] };
/** The hole before this one, while it slides out. */
let old: Hole | null = null;
let slide = 1;
/** Bottom edge of the felt. */
let gy1 = 0;
let bank = BANK_START;
let strokes = 0;
let holes = 0;
/** A putt is on its way. */
let live = false;
/** Seconds since the ball dropped, or -1. */
let sinkT = -1;
let sinkX = 0;
let sinkY = 0;
let aiming = false;
let ax = 0;
let ay = 0;
let px = 0;
let py = 0;
let acc = 0;
let bankPop = 0;
let trail: Array<{ x: number; y: number }> = [];
let demoStage = 0;
let demoT = 0;
let demoThink = 0;
let demoPx = 0;
let demoPy = 0;

function stepBlocks(blocks: Block[], dt: number): void {
  for (const k of blocks) {
    if (k.vx === 0) continue;
    k.x += k.vx * dt;
    if (k.x > k.hi) {
      k.x = k.hi;
      k.vx = -Math.abs(k.vx);
    } else if (k.x < k.lo) {
      k.x = k.lo;
      k.vx = Math.abs(k.vx);
    }
  }
}

/** One step for a ball on a hole. Returns what happened: NONE, HIT, LIP or SUNK. */
function stepBall(b: Body, h: Hole, y1: number, dt: number): number {
  let ev = NONE;
  const sp = Math.hypot(b.vx, b.vy);
  if (sp > 0) {
    const ns = sp - (FRICTION + DRAG * sp) * dt;
    if (ns < STOP) {
      b.vx = 0;
      b.vy = 0;
    } else {
      b.vx *= ns / sp;
      b.vy *= ns / sp;
    }
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;

  // Round corners first: the ball reaches the curve before it reaches the straight edges.
  const left = b.x < GX0 + CORNER;
  const top = b.y < GY0 + CORNER;
  if ((left || b.x > GX1 - CORNER) && (top || b.y > y1 - CORNER)) {
    const cx = left ? GX0 + CORNER : GX1 - CORNER;
    const cy = top ? GY0 + CORNER : y1 - CORNER;
    const dx = b.x - cx;
    const dy = b.y - cy;
    const d = Math.hypot(dx, dy);
    const lim = CORNER - BALL_R;
    if (d > lim) {
      const nx = dx / d;
      const ny = dy / d;
      b.x = cx + nx * lim;
      b.y = cy + ny * lim;
      const vn = b.vx * nx + b.vy * ny;
      if (vn > 0) {
        b.vx -= (1 + BOUNCE) * vn * nx;
        b.vy -= (1 + BOUNCE) * vn * ny;
        ev = HIT;
      }
    }
  }
  if (b.x < GX0 + BALL_R) {
    b.x = GX0 + BALL_R;
    if (b.vx < 0) {
      b.vx *= -BOUNCE;
      ev = HIT;
    }
  } else if (b.x > GX1 - BALL_R) {
    b.x = GX1 - BALL_R;
    if (b.vx > 0) {
      b.vx *= -BOUNCE;
      ev = HIT;
    }
  }
  if (b.y < GY0 + BALL_R) {
    b.y = GY0 + BALL_R;
    if (b.vy < 0) {
      b.vy *= -BOUNCE;
      ev = HIT;
    }
  } else if (b.y > y1 - BALL_R) {
    b.y = y1 - BALL_R;
    if (b.vy > 0) {
      b.vy *= -BOUNCE;
      ev = HIT;
    }
  }

  // Blocks are rounded rectangles: a smaller rectangle with a border of BLOCK_R around it.
  const min = BALL_R + BLOCK_R;
  for (const k of h.blocks) {
    const hx = k.w / 2 - BLOCK_R;
    const hy = k.h / 2 - BLOCK_R;
    const qx = clamp(b.x, k.x - hx, k.x + hx);
    const qy = clamp(b.y, k.y - hy, k.y + hy);
    let dx = b.x - qx;
    let dy = b.y - qy;
    let d = Math.hypot(dx, dy);
    if (d >= min) continue;
    if (d < 0.0001) {
      // The middle of the ball is inside. Push it out through the nearest side.
      dx = hx - Math.abs(b.x - k.x) < hy - Math.abs(b.y - k.y) ? (b.x < k.x ? -1 : 1) : 0;
      dy = dx === 0 ? (b.y < k.y ? -1 : 1) : 0;
      d = 1;
    }
    const nx = dx / d;
    const ny = dy / d;
    b.x = qx + nx * min;
    b.y = qy + ny * min;
    // Speed against the block, so a moving block pushes a ball that is at rest.
    const vn = (b.vx - k.vx) * nx + b.vy * ny;
    if (vn < 0) {
      b.vx -= (1 + BOUNCE) * vn * nx;
      b.vy -= (1 + BOUNCE) * vn * ny;
      ev = HIT;
    }
  }

  const dx = h.cx - b.x;
  const dy = h.cy - b.y;
  const d = Math.hypot(dx, dy);
  const v = Math.hypot(b.vx, b.vy);
  if (d < DROP_R) {
    if (!b.lip) {
      if (v <= DROP_SPEED) return SUNK;
      // Too fast: the ball turns to the side of the cup and loses speed.
      b.lip = true;
      const turn = Math.sign(b.vx * dy - b.vy * dx) * 0.55 * (d / DROP_R);
      const c = Math.cos(turn) * 0.72;
      const s = Math.sin(turn) * 0.72;
      const nvx = b.vx * c - b.vy * s;
      b.vy = b.vx * s + b.vy * c;
      b.vx = nvx;
      ev = LIP;
    }
  } else {
    if (d > DROP_R + 3) b.lip = false;
    if (d < CUP_R + 6 && v > 0 && v < 170) {
      // A slow ball next to the rim leans in.
      b.vx += (dx / d) * 520 * dt;
      b.vy += (dy / d) * 520 * dt;
    }
  }
  return ev;
}

function makeHole(g: Game): void {
  const n = holes;
  gy1 = g.h - 14;
  const height = gy1 - GY0;
  const bx = n === 0 ? g.w / 2 : g.w / 2 + g.range(-90, 90);
  const by = gy1 - 66;
  // The cup moves closer to the edges as the holes go on.
  const edge = n < 1 ? 80 : n < 4 ? 50 : 34;
  const cx = n === 0 ? g.w / 2 + g.range(-50, 50) : g.range(GX0 + edge, GX1 - edge);
  const cy = GY0 + g.range(Math.max(36, edge * 0.8), Math.min(100, height * 0.2));

  // Blocks stay in the band between the cup and the ball, so the two never start inside one.
  const blocks: Block[] = [];
  const want = n < 1 ? 0 : n < 2 ? 1 : n < 4 ? 2 : n < 8 ? 3 : 4;
  const y0 = cy + 46;
  const y1 = by - 46;
  if (n >= 4 && y1 - y0 > 60) {
    const w = 62;
    const lo = GX0 + 24 + w / 2;
    const hi = GX1 - 24 - w / 2;
    const vx = Math.min(100, 40 + n * 5) * (g.chance(0.5) ? 1 : -1);
    blocks.push({ x: g.range(lo, hi), y: g.range(y0 + 11, y1 - 11), w, h: 22, vx, lo, hi });
  }

  /** Tries to add one block. `role` 1 goes on the line from the ball to the cup, 2 goes under the cup, 0 goes anywhere. */
  const place = (role: number): boolean => {
    for (let tries = 0; tries < 14; tries++) {
      const kind = role === 2 ? 0 : g.int(0, 2);
      const w = kind === 0 ? g.range(72, role === 2 ? 104 : 120 + Math.min(n, 10) * 5) : kind === 1 ? 24 : 46;
      const h = kind === 0 ? 24 : kind === 1 ? g.range(56, 90) : 46;
      if (y1 - y0 < h) continue;
      let x = g.range(GX0, GX1);
      let y = g.range(y0, y1);
      if (role === 1) {
        const t = g.range(0.3, 0.6);
        x = bx + (cx - bx) * t + g.range(-14, 14);
        y = by + (cy - by) * t;
      } else if (role === 2) {
        x = cx + g.range(-24, 24);
        y = y0;
      }
      x = clamp(x, GX0 + GAP + w / 2, GX1 - GAP - w / 2);
      y = clamp(y, y0 + h / 2, y1 - h / 2);
      // The ball must fit between two blocks, and between a block and an edge.
      // Nothing shares the lane of a moving block, so it can never trap the ball.
      const clear = blocks.every((k) => {
        const apartY = Math.abs(y - k.y) > (h + k.h) / 2 + GAP;
        return k.vx !== 0 ? apartY : apartY || Math.abs(x - k.x) > (w + k.w) / 2 + GAP;
      });
      if (clear) {
        blocks.push({ x, y, w, h, vx: 0, lo: x, hi: x });
        return true;
      }
    }
    return false;
  };
  // The straight line is too easy, so the first block goes on it. Later a second one guards the cup.
  if (blocks.length < want) place(1);
  if (n >= 3 && blocks.length < want) place(2);
  while (blocks.length < want && place(0));

  hole = { cx, cy, blocks };
  ball = { x: bx, y: by, vx: 0, vy: 0, lip: false };
  trail = [];
  strokes = 0;
  live = false;
  acc = 0;
}

function sink(g: Game): void {
  const ace = strokes === 1;
  g.add(ace ? 2 : 1);
  bank = Math.min(BANK_MAX, bank + 2);
  bankPop = 1;
  live = false;
  aiming = false;
  sinkT = 0;
  sinkX = ball.x;
  sinkY = ball.y;
  g.burst(hole.cx, hole.cy, ace ? GOLD : '#fff', { n: ace ? 24 : 12, speed: 180, life: 0.5, grav: 0 });
  g.pop(clamp(hole.cx, 56, g.w - 56), hole.cy - 28, ace ? 'Ace +2' : '+1', ace ? GOLD : '#fff', ace ? 26 : 22);
  if (ace) g.sfx.good();
  else g.sfx.coin();
  g.haptic(ace ? 25 : 15);
}

const canAim = (): boolean => sinkT < 0 && slide >= 1 && !live && bank > 0;

function putt(g: Game): void {
  const d = Math.hypot(px, py);
  const speed = (d / MAX_PULL) * MAX_SPEED;
  ball.vx = (-px / d) * speed;
  ball.vy = (-py / d) * speed;
  bank--;
  strokes++;
  bankPop = 1;
  live = true;
  g.sfx.tone({ f: 170 + speed * 0.14, to: 90, d: 0.09, type: 'triangle', v: 0.3 });
  g.sfx.noise({ d: 0.04, v: 0.1, f: 2600 });
  g.haptic(10);
}

/** Runs one shot to its end. Returns -1 if it drops, or how far from the cup the ball stops. */
function tryShot(vx: number, vy: number, blocks: Block[]): number {
  const b: Body = { x: ball.x, y: ball.y, vx, vy, lip: false };
  const h: Hole = { cx: hole.cx, cy: hole.cy, blocks: blocks.map((k) => ({ ...k })) };
  for (let i = 0; i < 1100; i++) {
    stepBlocks(h.blocks, STEP);
    if (stepBall(b, h, gy1, STEP) === SUNK) return -1;
    if (b.vx === 0 && b.vy === 0) break;
  }
  return Math.hypot(h.cx - b.x, h.cy - b.y);
}

/**
 * The demo player tries a fan of shots with the real physics and takes the best
 * one. Then it adds an error, because a thumb is never exact.
 */
function planShot(g: Game): void {
  const future = hole.blocks.map((k) => ({ ...k }));
  for (let i = 0; i < DEMO_LEAD; i++) stepBlocks(future, STEP);
  const base = Math.atan2(hole.cy - ball.y, hole.cx - ball.x);
  const powers = [0.22, 0.3, 0.4, 0.5, 0.6, 0.72, 0.85, 1];
  const angles = 73;
  const mid = (angles - 1) / 2;
  const res: number[] = [];
  for (let i = 0; i < angles; i++) {
    const a = base + (i - mid) * 0.035;
    for (const p of powers) res.push(tryShot(Math.cos(a) * p * MAX_SPEED, Math.sin(a) * p * MAX_SPEED, future));
  }
  const np = powers.length;
  const sunk = (i: number, j: number): number => (i >= 0 && i < angles && j >= 0 && j < np && res[i * np + j]! < 0 ? 1 : 0);
  let best = 0;
  let bestCost = Infinity;
  for (let i = 0; i < angles; i++) {
    for (let j = 0; j < np; j++) {
      const r = res[i * np + j]!;
      // A straight shot is better than a bounce. A shot that still drops when it is
      // a little off is better than one that only just drops.
      const safe = sunk(i - 1, j) + sunk(i + 1, j) + sunk(i, j - 1) + sunk(i, j + 1);
      const cost = r < 0 ? Math.abs(i - mid) * 1.5 - safe * 3 : 200 + r;
      if (cost < bestCost) {
        bestCost = cost;
        best = i * np + j;
      }
    }
  }
  // The first hole is easy and the demo player is careful. After that its thumb is less exact.
  const err = holes === 0 ? 0.008 : DEMO_AIM_ERR;
  const a = base + (Math.floor(best / np) - mid) * 0.035 + g.range(-err, err);
  const pull = clamp(powers[best % np]! * (1 + g.range(-DEMO_POWER_ERR, DEMO_POWER_ERR)), 0.12, 1) * MAX_PULL;
  demoPx = -Math.cos(a) * pull;
  demoPy = -Math.sin(a) * pull;
}

function drawHole(ctx: CanvasRenderingContext2D, h: Hole, ox: number): void {
  // Rails for the moving blocks, so it is clear which ones move.
  for (const k of h.blocks) {
    if (k.vx === 0) continue;
    ctx.setLineDash([2, 9]);
    line(ctx, k.lo - k.w / 2 + ox + 6, k.y, k.hi + k.w / 2 + ox - 6, k.y, 4, 'rgba(5,40,28,0.3)');
    ctx.setLineDash([]);
  }

  circle(ctx, h.cx + ox, h.cy + 1.5, CUP_R + 2.5, 'rgba(255,255,255,0.2)');
  circle(ctx, h.cx + ox, h.cy, CUP_R, '#0a231b');
  circle(ctx, h.cx + ox, h.cy + 3, CUP_R - 4, '#061712');

  for (const k of h.blocks) {
    const x = k.x - k.w / 2 + ox;
    const y = k.y - k.h / 2;
    const moving = k.vx !== 0;
    fillRR(ctx, x + 2, y + 6, k.w, k.h, BLOCK_R, 'rgba(5,40,28,0.35)');
    fillRR(ctx, x, y + 3, k.w, k.h, BLOCK_R, moving ? '#c58f1f' : '#b9692f');
    fillRR(ctx, x, y - 1, k.w, k.h, BLOCK_R, moving ? '#ffcf4a' : '#f0a25a');
    fillRR(ctx, x + 4, y + 2, k.w - 8, 4, 2, 'rgba(255,255,255,0.3)');
    if (moving) {
      // Two arrow heads: this block moves from side to side.
      for (const s of [-1, 1]) {
        const cx = k.x + ox + s * 15;
        ctx.beginPath();
        ctx.moveTo(cx - s * 4, k.y - 6);
        ctx.lineTo(cx + s * 3, k.y - 1);
        ctx.lineTo(cx - s * 4, k.y + 4);
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#7a5200';
        ctx.stroke();
      }
    }
  }

  // Flag.
  line(ctx, h.cx + ox, h.cy, h.cx + ox, h.cy - 31, 2.5, '#f6f3ea');
  ctx.beginPath();
  ctx.moveTo(h.cx + ox + 1, h.cy - 32);
  ctx.lineTo(h.cx + ox + 20, h.cy - 25.5);
  ctx.lineTo(h.cx + ox + 1, h.cy - 19);
  ctx.closePath();
  ctx.fillStyle = FLAG;
  ctx.fill();
}

createGame({
  bg: '#0b2a26',
  hint: 'aim',

  hintAt() {
    return { x: ball.x, y: ball.y };
  },

  start(g) {
    bank = BANK_START;
    holes = 0;
    old = null;
    slide = 1;
    sinkT = -1;
    aiming = false;
    px = 0;
    py = 0;
    bankPop = 0;
    demoStage = 0;
    demoT = 0;
    demoThink = 0.5;
    makeHole(g);
  },

  update(g, dt) {
    bankPop = Math.max(0, bankPop - dt * 4);

    if (sinkT >= 0) {
      sinkT += dt;
      if (sinkT >= 0.45) {
        // The next hole slides in from the right.
        sinkT = -1;
        old = hole;
        holes++;
        makeHole(g);
        slide = 0;
        g.sfx.whoosh();
      }
      return;
    }
    if (slide < 1) {
      slide = Math.min(1, slide + dt / 0.5);
      if (slide >= 1) old = null;
      return;
    }

    let hit = false;
    acc += dt;
    while (acc >= STEP) {
      acc -= STEP;
      stepBlocks(hole.blocks, STEP);
      const ev = stepBall(ball, hole, gy1, STEP);
      if (ev === SUNK) {
        sink(g);
        return;
      }
      if (ev !== NONE) hit = true;
    }
    const v = Math.hypot(ball.vx, ball.vy);
    if (hit && v > 30) {
      g.sfx.tone({ f: 200 + v * 0.3, d: 0.05, type: 'triangle', v: clamp(v / 1500, 0.05, 0.3) });
      if (v > 300) g.haptic(6);
    }
    if (v > 0) {
      trail.push({ x: ball.x, y: ball.y });
      if (trail.length > 7) trail.shift();
    } else if (trail.length) {
      trail.shift();
    }

    if (live && v === 0) {
      live = false;
      // The ball is at rest and it is not in the cup. With no strokes left, the round is over.
      if (bank <= 0) g.over();
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#12403a', '#071c1a');
    ctx.fillRect(0, 0, g.w, g.h);

    // Stroke bank: one small ball for each stroke left, and a ring for each empty place.
    for (let i = 0; i < BANK_MAX; i++) {
      const x = g.w / 2 + (i - (BANK_MAX - 1) / 2) * 18;
      if (i < bank) circle(ctx, x, 103, 5.5 * (i === bank - 1 ? 1 + bankPop * 0.5 : 1), '#fff');
      else ring(ctx, x, 103, 4.5, 1.5, 'rgba(255,255,255,0.32)');
    }

    // The green: a dark border, then the felt with mowing stripes.
    const w = GX1 - GX0;
    const h = gy1 - GY0;
    fillRR(ctx, GX0 - 7, GY0 - 7, w + 14, h + 18, CORNER + 7, '#06302a');
    fillRR(ctx, GX0 - 7, GY0 - 7, w + 14, h + 14, CORNER + 7, '#0f5a45');
    ctx.save();
    rrect(ctx, GX0, GY0, w, h, CORNER);
    ctx.fillStyle = vgrad(ctx, GY0, gy1, '#35b877', '#27a068');
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    for (let y = GY0; y < gy1; y += 84) ctx.fillRect(GX0, y, w, 42);

    const e = ease.inOut(slide);
    if (old) drawHole(ctx, old, -e * g.w);
    const ox = (1 - e) * g.w;
    drawHole(ctx, hole, ox);

    // Aim: dots along the first part of the path, with the first bounce. More power gives more dots.
    const pull = Math.hypot(px, py);
    if (aiming && pull >= MIN_PULL && g.state === 'playing') {
      const power = pull / MAX_PULL;
      const b: Body = { x: ball.x, y: ball.y, vx: (-px / pull) * power * MAX_SPEED, vy: (-py / pull) * power * MAX_SPEED, lip: false };
      const ghost: Hole = { cx: hole.cx, cy: hole.cy, blocks: hole.blocks.map((k) => ({ ...k })) };
      const dots = 4 + Math.round(power * 9);
      let gone = 0;
      let next = 18;
      let hits = 0;
      let n = 0;
      for (let i = 0; i < 500 && n < dots; i++) {
        const lx = b.x;
        const ly = b.y;
        stepBlocks(ghost.blocks, STEP);
        const ev = stepBall(b, ghost, gy1, STEP);
        if (ev === HIT) hits++;
        if (ev === SUNK || hits > 1 || (b.vx === 0 && b.vy === 0)) break;
        gone += Math.hypot(b.x - lx, b.y - ly);
        if (gone >= next) {
          next += 18;
          n++;
          ctx.globalAlpha = 0.95 - (n / dots) * 0.55;
          circle(ctx, b.x, b.y, 3.6 - (n / dots) * 1.4, '#fff');
        }
      }
      ctx.globalAlpha = 1;
      // The pull, drawn at the ball like a rubber band.
      const hx = ball.x + (px / pull) * (BALL_R + 6 + power * 34);
      const hy = ball.y + (py / pull) * (BALL_R + 6 + power * 34);
      line(ctx, ball.x, ball.y, hx, hy, 4, 'rgba(255,255,255,0.45)');
      ring(ctx, hx, hy, 6, 3, power >= 1 ? GOLD : '#fff');
    }

    // Ball.
    if (sinkT >= 0) {
      // It rolls over the rim and drops.
      const t = clamp(sinkT / 0.3, 0, 1);
      const x = sinkX + (hole.cx - sinkX) * ease.outCubic(t);
      const y = sinkY + (hole.cy - sinkY) * ease.outCubic(t);
      ctx.globalAlpha = 1 - t * 0.75;
      circle(ctx, x, y, BALL_R * (1 - t * 0.45), '#fff');
      ctx.globalAlpha = 1;
    } else {
      for (let i = 0; i < trail.length; i++) {
        const p = trail[i]!;
        ctx.globalAlpha = ((i + 1) / trail.length) * 0.22;
        circle(ctx, p.x, p.y, BALL_R * 0.8, '#fff');
      }
      ctx.globalAlpha = 1;
      circle(ctx, ball.x + ox + 2, ball.y + 4, BALL_R, 'rgba(5,40,28,0.35)');
      circle(ctx, ball.x + ox, ball.y, BALL_R, '#e4ece8');
      circle(ctx, ball.x + ox - 1.5, ball.y - 1.5, BALL_R - 2.5, '#fff');
    }
    ctx.restore();
  },

  down(g, x, y) {
    if (!canAim()) return;
    aiming = true;
    ax = x;
    ay = y;
    px = 0;
    py = 0;
  },

  move(g, x, y) {
    if (!aiming) return;
    px = x - ax;
    py = y - ay;
    const d = Math.hypot(px, py);
    if (d > MAX_PULL) {
      px *= MAX_PULL / d;
      py *= MAX_PULL / d;
    }
  },

  up(g) {
    if (!aiming) return;
    aiming = false;
    // A very short drag is a change of mind, not a putt.
    if (canAim() && Math.hypot(px, py) >= MIN_PULL) putt(g);
  },

  // The feed paused the game in the middle of an aim. That is not a putt.
  cancel() {
    aiming = false;
    px = 0;
    py = 0;
  },

  demo(g, dt) {
    if (demoStage === 0) {
      if (!canAim()) {
        demoT = 0;
        return;
      }
      demoT += dt;
      if (demoT < demoThink) return;
      planShot(g);
      demoStage = 1;
      demoT = 0;
      g.press(g.w / 2, g.h * 0.55);
      return;
    }
    // Pull back in half a second, with a small wobble that settles, then hold and let go.
    demoT += dt;
    const t = Math.min(1, demoT / 0.5);
    const k = ease.outCubic(t);
    const wob = (Math.sin(demoT * 11) * (1 - t) * 16) / Math.max(1, Math.hypot(demoPx, demoPy));
    g.moveTo(g.w / 2 + demoPx * k - demoPy * wob, g.h * 0.55 + demoPy * k + demoPx * wob);
    if (demoT >= 0.68) {
      g.release();
      demoStage = 0;
      demoT = 0;
      demoThink = g.range(0.35, 0.6);
    }
  },

  resize(g) {
    // Keep the hole in the same relative places on the new height.
    const k = (g.h - 14 - GY0) / (gy1 - GY0);
    const fit = (y: number): number => GY0 + (y - GY0) * k;
    ball.y = fit(ball.y);
    hole.cy = Math.max(GY0 + 34, fit(hole.cy));
    for (const b of hole.blocks) b.y = fit(b.y);
    gy1 = g.h - 14;
  },
});
