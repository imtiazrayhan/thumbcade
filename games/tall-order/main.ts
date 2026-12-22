import { approach, createGame, ease, fillRR, hsl, rrect, vgrad, type Game } from '@thumbcade/kit';

const SLAB_H = 34;
const BASE_W = 210;
/** How far the sliding slab travels from the middle, each way. */
const REACH = 172;
/** A drop this close to exact counts as exact. */
const PERFECT = 5;

interface Slab {
  x: number;
  w: number;
  hue: number;
  /** Seconds since it landed, for the squash effect. */
  age: number;
}

interface Chunk {
  x: number;
  y: number;
  w: number;
  vx: number;
  vy: number;
  rot: number;
  spin: number;
  hue: number;
}

let slabs: Slab[] = [];
let chunks: Chunk[] = [];
let mx = 0;
let mw = BASE_W;
let dir = 1;
let speed = 0;
let cam = 0;
let streak = 0;
let hue0 = 0;
let glow = 0;
let demoAim = 0;

const top = (): Slab => slabs[slabs.length - 1]!;
const hueAt = (i: number): number => (hue0 + i * 11) % 360;
/** Screen y of the top edge of slab `i`. Slab 0 is the base. */
const slabY = (g: Game, i: number): number => g.h * 0.6 - i * SLAB_H + cam;

function launch(g: Game): void {
  const n = slabs.length;
  mw = top().w;
  dir = n % 2 === 0 ? 1 : -1;
  mx = g.w / 2 - dir * REACH;
  speed = Math.min(150 + n * 6, 430);
  // The demo player aims a little off most of the time, like a person does.
  demoAim = g.chance(0.45) ? g.range(-2, 2) : g.range(-16, 16);
}

function drop(g: Game): void {
  const t = top();
  const off = mx - t.x;
  const overlap = mw - Math.abs(off);
  const n = slabs.length;
  const y = slabY(g, n);

  if (overlap <= 0) {
    chunks.push({ x: mx, y, w: mw, vx: dir * 60, vy: 0, rot: 0, spin: dir * 1.5, hue: hueAt(n) });
    g.over();
    return;
  }

  if (Math.abs(off) <= PERFECT) {
    streak++;
    // Three exact drops in a row give some width back.
    const w = streak >= 3 ? Math.min(BASE_W, mw + 12) : mw;
    slabs.push({ x: t.x, w, hue: hueAt(n), age: 0 });
    glow = 1;
    g.sfx.blip(Math.min(streak, 9));
    g.burst(t.x - w / 2, y + SLAB_H / 2, '#fff', { n: 7, speed: 120, grav: 200 });
    g.burst(t.x + w / 2, y + SLAB_H / 2, '#fff', { n: 7, speed: 120, grav: 200 });
    if (streak >= 2) g.pop(t.x, y - 16, `Perfect x${streak}`, '#fff', 18);
    g.haptic(18);
  } else {
    streak = 0;
    const side = Math.sign(off);
    slabs.push({ x: t.x + off / 2, w: overlap, hue: hueAt(n), age: 0 });
    chunks.push({
      x: t.x + off / 2 + side * (overlap / 2 + Math.abs(off) / 2),
      y,
      w: Math.abs(off),
      vx: side * 70,
      vy: -40,
      rot: 0,
      spin: side * 3,
      hue: hueAt(n),
    });
    g.sfx.thud();
    g.haptic(10);
  }
  g.add(1);
  launch(g);
}

function drawSlab(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, hue: number, squash = 1): void {
  const hgt = (SLAB_H - 2) * squash;
  const yy = y + (SLAB_H - 2) - hgt;
  fillRR(ctx, x - w / 2, yy, w, hgt, 7, hsl(hue, 72, 56));
  fillRR(ctx, x - w / 2, yy, w, Math.min(9, hgt), 7, hsl(hue, 85, 70));
}

createGame({
  bg: '#171130',
  hint: 'tap',
  space: true,

  start(g) {
    hue0 = g.int(0, 359);
    slabs = [{ x: g.w / 2, w: BASE_W, hue: hueAt(0), age: 1 }];
    chunks = [];
    cam = 0;
    streak = 0;
    glow = 0;
    launch(g);
  },

  update(g, dt) {
    mx += dir * speed * dt;
    if (mx > g.w / 2 + REACH) {
      mx = g.w / 2 + REACH;
      dir = -1;
    } else if (mx < g.w / 2 - REACH) {
      mx = g.w / 2 - REACH;
      dir = 1;
    }
    cam = approach(cam, (slabs.length - 1) * SLAB_H, 7, dt);
    glow = Math.max(0, glow - dt * 2.5);
    for (const s of slabs) s.age += dt;
    for (let i = chunks.length - 1; i >= 0; i--) {
      const c = chunks[i]!;
      c.vy += 1500 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.rot += c.spin * dt;
      if (c.y > g.h + 80) chunks.splice(i, 1);
    }
  },

  draw(g, ctx) {
    const n = slabs.length;
    // The sky stays in blue and violet, whatever color the slabs are, and drifts as the tower grows.
    const sky = 225 + Math.sin(n * 0.12) * 35;
    ctx.fillStyle = vgrad(ctx, 0, g.h, hsl(sky, 48, 22), hsl(sky + 30, 55, 9));
    ctx.fillRect(0, 0, g.w, g.h);

    // The column under the base, so the tower stands on something.
    const baseY = slabY(g, 0);
    if (baseY < g.h) {
      ctx.fillStyle = hsl(hueAt(0), 40, 26);
      ctx.fillRect(g.w / 2 - BASE_W / 2 + 10, baseY + SLAB_H - 4, BASE_W - 20, g.h);
    }

    for (let i = 0; i < n; i++) {
      const y = slabY(g, i);
      if (y > g.h + SLAB_H) continue;
      const s = slabs[i]!;
      const squash = s.age < 0.25 ? 0.72 + 0.28 * ease.outBack(s.age / 0.25) : 1;
      drawSlab(ctx, s.x, y, s.w, s.hue, squash);
    }

    if (glow > 0) {
      const t = top();
      ctx.globalAlpha = glow * 0.8;
      rrect(ctx, t.x - t.w / 2 - 3, slabY(g, n - 1) - 3, t.w + 6, SLAB_H + 4, 9);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    if (g.state !== 'over') {
      const y = slabY(g, n);
      // A faint guide where the slab will land.
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(top().x - top().w / 2, y, top().w, SLAB_H - 2);
      drawSlab(ctx, mx, y, mw, hueAt(n));
    }

    for (const c of chunks) {
      ctx.save();
      ctx.translate(c.x, c.y + SLAB_H / 2);
      ctx.rotate(c.rot);
      fillRR(ctx, -c.w / 2, -SLAB_H / 2, c.w, SLAB_H - 2, 5, hsl(c.hue, 60, 44));
      ctx.restore();
    }
  },

  down(g) {
    drop(g);
  },

  demo(g, dt) {
    const target = top().x + demoAim;
    const before = mx - dir * speed * dt - target;
    const after = mx - target;
    if (before === 0 || before * after < 0) g.press(g.w / 2, g.h / 2);
  },
});
