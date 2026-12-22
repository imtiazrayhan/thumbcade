import { TAU, clamp, createGame, ease, fillRR, lerp, line, lives, ring, rrect, vgrad, type Game } from '@thumbcade/kit';

const COLS = 3;
const ROWS = 4;
const MAX_LIVES = 3;
const PITCH_X = 108;
const LEFT = 18;
/** Seconds of play until the pace is at its hardest. */
const RAMP = 52;
/** A bolt tapped in this first share of its life is still white-hot and scores 2. */
const HOT = 0.3;

const EMPTY = 0;
const BOLT = 1;
const DECOY = 2;

const FX_ZAP = 1;
const FX_LOST = 2;
const FX_PRESS = 3;

/** Outline of the bolt, in a box from -1 to 1. */
const BOLT_SHAPE: ReadonlyArray<readonly [number, number]> = [
  [0.12, -1],
  [-0.52, 0.14],
  [-0.04, 0.14],
  [-0.24, 1],
  [0.54, -0.2],
  [0.06, -0.2],
  [0.4, -1],
];

interface Pad {
  kind: number;
  /** Seconds before the charge runs out. */
  left: number;
  life: number;
  age: number;
  /** Seconds before the pad can charge again, so nothing new appears under a thumb that is on its way. */
  rest: number;
  /** Effect timer from 1 to 0, and which effect it is. */
  fx: number;
  fxKind: number;
  spin: number;
  /** Demo player: the age at which it taps this bolt. Below zero, it lets the bolt run out. */
  demoAt: number;
}

let pads: Pad[] = [];
let hearts = MAX_LIVES;
let streak = 0;
let spawns = 0;
let spawnIn = 0;
let heat = 0;
/** Index of the first bolt while it is still there. After that, -1. */
let first = -1;
let pitchY = PITCH_X;
let top = 0;
let demoWait = 0;

const level = (): number => clamp(heat / RAMP, 0, 1);

function layout(g: Game): void {
  pitchY = Math.min(118, (g.h - 150) / ROWS);
  top = 128 + (g.h - 146 - ROWS * pitchY) / 2;
}

function center(i: number): { x: number; y: number } {
  return { x: LEFT + ((i % COLS) + 0.5) * PITCH_X, y: top + (Math.floor(i / COLS) + 0.5) * pitchY };
}

function padAt(x: number, y: number): number {
  const c = Math.floor((x - LEFT) / PITCH_X);
  const r = Math.floor((y - top) / pitchY);
  return c < 0 || c >= COLS || r < 0 || r >= ROWS ? -1 : r * COLS + c;
}

function clear(p: Pad, kind: number): void {
  p.kind = EMPTY;
  p.rest = 0.35;
  p.fx = 1;
  p.fxKind = kind;
}

function spawn(g: Game): void {
  const free: number[] = [];
  let decoys = 0;
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i]!;
    if (p.kind === DECOY) decoys++;
    if (p.kind === EMPTY && p.rest <= 0) free.push(i);
  }
  if (free.length === 0) return;
  const k = level();
  const p = pads[g.pick(free)]!;
  spawns++;
  // No decoys at the start. A new player learns the bolts first.
  const decoy = spawns > 6 && decoys < 2 && g.chance(Math.min(0.22, (spawns - 6) * 0.02));
  p.kind = decoy ? DECOY : BOLT;
  p.life = decoy ? lerp(1.5, 1.0, k) : lerp(1.7, 0.8, k);
  p.left = p.life;
  p.age = 0;
  p.fx = 0;
  // The demo player is a little slow, and now and then it does not see a bolt at all.
  p.demoAt = decoy || g.chance(0.012 + 0.045 * k) ? -1 : g.range(0.2, 0.45);
}

function zap(g: Game, i: number): void {
  const p = pads[i]!;
  const c = center(i);
  const hot = p.age < p.life * HOT;
  streak++;
  g.add(hot ? 2 : 1);
  g.sfx.blip(Math.min(streak - 1, 9));
  g.sfx.noise({ d: 0.05, v: 0.1, f: 6000 });
  g.haptic(hot ? 16 : 10);
  g.burst(c.x, c.y, hot ? '#ffffff' : '#ffe14a', { n: hot ? 16 : 10, speed: 230, grav: 0, life: 0.35, size: 4 });
  if (hot) g.pop(c.x, c.y - 30, '+2', '#fff', 22);
  clear(p, FX_ZAP);
  p.spin = g.rnd() * TAU;
  if (i === first) {
    first = -1;
    spawnIn = 0.4;
  }
}

function hurt(g: Game, i: number): void {
  const c = center(i);
  clear(pads[i]!, FX_LOST);
  if (i === first) first = -1;
  hearts--;
  streak = 0;
  g.burst(c.x, c.y, '#ff5a7a', { n: 10, speed: 150, life: 0.4 });
  g.flash('#ff2d55', 0.2);
  g.shake(7);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function boltPath(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.beginPath();
  for (let i = 0; i < BOLT_SHAPE.length; i++) {
    const p = BOLT_SHAPE[i]!;
    if (i === 0) ctx.moveTo(x + p[0] * s, y + p[1] * s);
    else ctx.lineTo(x + p[0] * s, y + p[1] * s);
  }
  ctx.closePath();
}

function drawPad(g: Game, ctx: CanvasRenderingContext2D, p: Pad, cx: number, cy: number): void {
  const press = p.fxKind === FX_PRESS || p.fxKind === FX_ZAP ? p.fx : 0;
  const w = (PITCH_X - 12) * (1 - press * 0.05);
  const h = (pitchY - 12) * (1 - press * 0.05);
  const x = cx - w / 2;
  const y = cy - h / 2;
  const m = Math.min(w, h);

  if (p.kind === BOLT) fillRR(ctx, x - 5, y - 5, w + 10, h + 10, 25, 'rgba(255,225,74,0.13)');
  fillRR(ctx, x, y + 5, w, h, 20, '#050819');
  fillRR(ctx, x, y, w, h, 20, p.kind === BOLT ? '#2c3da6' : p.kind === DECOY ? '#3d1a5e' : '#1b2668');
  fillRR(ctx, x + 6, y + 5, w - 12, h * 0.28, 14, 'rgba(255,255,255,0.04)');

  if (p.kind === EMPTY) {
    ring(ctx, cx, cy, m * 0.17, 3, 'rgba(255,255,255,0.06)');
  } else if (p.kind === BOLT) {
    const grow = ease.outBack(clamp(p.age / 0.16, 0, 1));
    const frac = clamp(p.left / p.life, 0, 1);
    const low = frac < 0.3;
    const r = m * 0.41;
    rrect(ctx, x + 1.5, y + 1.5, w - 3, h - 3, 19);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffe14a';
    ctx.stroke();
    // The ring is the timer: it unwinds from the top until nothing is left.
    ring(ctx, cx, cy, r, 5, 'rgba(255,255,255,0.12)');
    ctx.beginPath();
    ctx.arc(cx, cy, r, -Math.PI / 2 + (1 - frac) * TAU, -Math.PI / 2 + TAU);
    ctx.lineWidth = low ? 6 + Math.sin(g.time * 26) : 5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = low ? '#ff8f5a' : '#ffe14a';
    ctx.stroke();
    const s = m * 0.25 * grow;
    boltPath(ctx, cx + 1.5, cy + 3, s);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fill();
    boltPath(ctx, cx, cy, s);
    ctx.fillStyle = p.age < p.life * HOT ? '#ffffff' : '#ffe14a';
    ctx.fill();
  } else {
    // The decoy: a cross inside a dashed frame. It differs from a bolt in shape, not only in color.
    const grow = ease.outBack(clamp(p.age / 0.16, 0, 1));
    ctx.globalAlpha = clamp(p.left / 0.25, 0, 1);
    rrect(ctx, x + 5, y + 5, w - 10, h - 10, 16);
    ctx.setLineDash([9, 8]);
    ctx.lineWidth = 3;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = 'rgba(255,79,123,0.6)';
    ctx.stroke();
    ctx.setLineDash([]);
    const s = m * 0.2 * grow;
    line(ctx, cx - s, cy - s, cx + s, cy + s, m * 0.12, '#ff4f7b');
    line(ctx, cx + s, cy - s, cx - s, cy + s, m * 0.12, '#ff4f7b');
    ctx.globalAlpha = 1;
  }

  if (p.fx <= 0) return;
  if (p.fxKind === FX_ZAP) {
    // A short flash of light, then sparks that jump out of the pad.
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = p.fx * p.fx * 0.8;
    fillRR(ctx, x, y, w, h, 20, '#fff3a8');
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.min(1, p.fx * 1.6);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#fff3a8';
    const reach = m * (0.35 + (1 - p.fx) * 0.5);
    for (let j = 0; j < 5; j++) {
      const a = p.spin + (j / 5) * TAU;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.beginPath();
      ctx.moveTo(cx + ca * reach * 0.5, cy + sa * reach * 0.5);
      ctx.lineTo(cx + ca * reach * 0.7 - sa * 6, cy + sa * reach * 0.7 + ca * 6);
      ctx.lineTo(cx + ca * reach * 0.85 + sa * 5, cy + sa * reach * 0.85 - ca * 5);
      ctx.lineTo(cx + ca * reach, cy + sa * reach);
      ctx.stroke();
    }
  } else if (p.fxKind === FX_LOST) {
    ctx.globalAlpha = p.fx * 0.75;
    fillRR(ctx, x, y, w, h, 20, '#ff3b62');
  } else {
    ctx.globalAlpha = p.fx * 0.3;
    fillRR(ctx, x, y, w, h, 20, '#000');
  }
  ctx.globalAlpha = 1;
}

createGame({
  bg: '#0b1233',
  hint: 'tap',

  hintAt() {
    // A little off the middle of the pad, so the finger does not hide the bolt.
    const c = center(first < 0 ? 7 : first);
    return { x: c.x + 20, y: c.y + pitchY * 0.2 };
  },

  start(g) {
    layout(g);
    pads = [];
    for (let i = 0; i < COLS * ROWS; i++) {
      pads.push({ kind: EMPTY, left: 0, life: 1, age: 0, rest: 0, fx: 0, fxKind: 0, spin: 0, demoAt: -1 });
    }
    hearts = MAX_LIVES;
    streak = 0;
    spawns = 1;
    spawnIn = 0;
    heat = 0;
    demoWait = 0;
    // The first bolt is there from the first frame, in the middle rows where the thumb is.
    first = g.int(3, 8);
    const p = pads[first]!;
    p.kind = BOLT;
    p.life = 3;
    p.left = 3;
    p.age = 1;
    p.demoAt = 1 + g.range(0.5, 0.7);
  },

  resize: layout,

  update(g, dt) {
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i]!;
      p.fx = Math.max(0, p.fx - dt * 3.5);
      p.rest -= dt;
      if (p.kind === EMPTY) continue;
      p.age += dt;
      p.left -= dt;
      // The ring of the first bolt stops near the middle until the first touch.
      // A new player sees the timer, but cannot lose a life before they know the rule.
      if (i === first && !g.touched) p.left = Math.max(p.left, p.life * 0.45);
      if (p.left > 0) continue;
      if (p.kind === BOLT) {
        hurt(g, i);
        if (g.state !== 'playing') return;
      } else {
        // A decoy that nobody touched goes away with no harm.
        p.kind = EMPTY;
        p.rest = 0.35;
      }
    }

    // Nothing else appears while the first bolt waits.
    if (first >= 0) return;
    heat += dt;
    spawnIn -= dt;
    if (spawnIn <= 0) {
      spawn(g);
      spawnIn = lerp(0.95, 0.33, level()) * g.range(0.85, 1.15);
    }
  },

  draw(g, ctx) {
    layout(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#152060', '#070a22');
    ctx.fillRect(0, 0, g.w, g.h);
    const gy = top + (ROWS * pitchY) / 2;
    const glow = ctx.createRadialGradient(g.w / 2, gy, 20, g.w / 2, gy, 300);
    glow.addColorStop(0, 'rgba(90,150,255,0.18)');
    glow.addColorStop(1, 'rgba(90,150,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, g.w, g.h);

    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);

    for (let i = 0; i < pads.length; i++) {
      const c = center(i);
      drawPad(g, ctx, pads[i]!, c.x, c.y);
    }
  },

  down(g, x, y) {
    const i = padAt(x, y);
    if (i < 0) return;
    const p = pads[i]!;
    if (p.kind === BOLT) {
      zap(g, i);
    } else if (p.kind === DECOY) {
      // A decoy that appeared this instant under a moving thumb does not count.
      if (p.age > 0.1) hurt(g, i);
    } else {
      p.fx = 1;
      p.fxKind = FX_PRESS;
      g.sfx.tone({ f: 150, to: 110, d: 0.05, type: 'triangle', v: 0.14 });
    }
  },

  demo(g, dt) {
    demoWait -= dt;
    if (demoWait > 0) return;
    // Tap the bolt that has waited longest past the reaction time. One thumb: one tap at a time.
    let pick = -1;
    let most = 0;
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i]!;
      if (p.kind !== BOLT || p.demoAt < 0) continue;
      const late = p.age - p.demoAt;
      if (late >= 0 && (pick < 0 || late > most)) {
        pick = i;
        most = late;
      }
    }
    if (pick < 0) return;
    const c = center(pick);
    g.press(c.x + g.range(-14, 14), c.y + g.range(-12, 12));
    g.release();
    demoWait = g.range(0.13, 0.2);
  },
});
