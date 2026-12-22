import { TAU, approach, circle, clamp, createGame, ease, fillRR, hsl, lerp, line, lives, vgrad, type Game } from '@thumbcade/kit';

type Ctx = CanvasRenderingContext2D;

const MAX_LIVES = 3;
/** The nozzle is in the middle of the stall. */
const NX = 180;
/** Fill of a new, limp balloon. Fill 1 is the largest balloon that fits on the screen. */
const START = 0.14;
/** No air moves in the first part of a hold, so a short tap does nothing at all. */
const DEAD = 0.12;
/** A balloon tied off this near to its burst size is a daring one. */
const DARING = 0.92;
/** Seconds for one stroke of the pump handle. */
const STROKE = 0.26;
const HUES = [352, 24, 46, 140, 190, 262, 318];

interface Shape {
  /** Width and height of the body, as a share of the radius. */
  wx: number;
  hy: number;
  /** How far above the middle the widest point is. More makes a pear. */
  t: number;
}

const SHAPES: readonly Shape[] = [
  { wx: 1, hy: 1.1, t: 0.12 },
  { wx: 0.74, hy: 1.42, t: 0.1 },
  { wx: 0.98, hy: 1.22, t: 0.32 },
];

const READY = 0;
const PUMP = 1;
const GAP = 2;

interface Balloon {
  fill: number;
  /** The fill at which it bursts. The player cannot see it. */
  burst: number;
  /** The fill of the dashed ring. A balloon tied off below it is too small. */
  min: number;
  /** Fill per second while the pump runs. */
  speed: number;
  /** The share of the burst size at which the warning signs start. */
  signAt: number;
  hue: number;
  shape: Shape;
  age: number;
  passed: boolean;
  marks: number[];
}

interface Flyer {
  x: number;
  y: number;
  vy: number;
  r: number;
  hue: number;
  shape: Shape;
  age: number;
  /** A balloon that was let go too small. It shoots away and goes flat. */
  zip: boolean;
  rot: number;
  phase: number;
}

let b: Balloon;
let stage = READY;
let held = false;
let holdT = 0;
let strokeT = 0;
let handle = 0;
let creakIn = 0;
let gap = 0;
let hearts = MAX_LIVES;
/** Balloons done in this round: tied off, burst or lost. */
let count = 0;
let streak = 0;
let lastHue = -1;
let ringFx = 0;
let flyers: Flyer[] = [];
/** After a balloon is tied off, the outline of its burst size shows for a moment. */
let ghostT = 0;
let ghostR = 0;
let ghostShape: Shape = SHAPES[0]!;
let demoQ = 0.9;
let demoLag = 0;
let demoWait = 0;

const nozzleY = (g: Game): number => g.h * 0.84;
const counterY = (g: Game): number => nozzleY(g) + 16;

/** Radius of a balloon of this shape at fill 1. */
function cap(g: Game, s: Shape): number {
  const room = Math.min(nozzleY(g) - 138, 340);
  return Math.min(room / (2 * s.hy), 132 / s.wx);
}

/** How strong the warning signs are, from 0 to 1. */
const stress = (): number => clamp((b.fill / b.burst - b.signAt) / (1 - b.signAt), 0, 1);

function newBalloon(g: Game): void {
  const first = count === 0;
  let hue = g.pick(HUES);
  if (hue === lastHue) hue = HUES[(HUES.indexOf(hue) + g.int(1, HUES.length - 1)) % HUES.length]!;
  lastHue = hue;
  const burst = first ? 0.72 : g.range(0.62, 1);
  // The ring moves toward the burst size as the round goes on, so the safe range gets narrow.
  const minQ = first ? 0.45 : Math.min(0.9, 0.52 + 0.016 * count + g.range(-0.04, 0.04));
  const marks: number[] = [];
  for (let i = 0; i < 6; i++) marks.push((i < 3 ? 0 : Math.PI) + g.range(-0.9, 0.9));
  b = {
    fill: START,
    burst,
    min: burst * minQ,
    speed: first ? 0.26 : Math.min(1.15, 0.27 + 0.02 * count),
    signAt: first ? 0.5 : Math.min(0.88, 0.6 + 0.013 * count),
    hue,
    shape: first ? SHAPES[0]! : g.pick(SHAPES),
    age: 0,
    passed: false,
    marks,
  };
  ringFx = 0;
  creakIn = 0;
  // The demo player aims near the burst size and lets go a little early or a little late.
  demoQ = Math.max(minQ + 0.03, g.range(0.85, 0.97));
  demoLag = g.range(-0.04, 0.1);
  demoWait = g.range(0.25, 0.5);
}

/** Middle of the balloon on the nozzle. */
function middle(g: Game): { x: number; y: number; r: number } {
  const r = b.fill * cap(g, b.shape);
  return { x: NX, y: nozzleY(g) - 8 - r * b.shape.hy, r };
}

function finish(pause: number): void {
  count++;
  stage = GAP;
  gap = pause;
  // The next balloon needs a new press. A thumb that is still down from this one does not start it.
  held = false;
}

function tie(g: Game): void {
  const m = middle(g);
  const q = b.fill / b.burst;
  const minQ = b.min / b.burst;
  const pts = q >= DARING ? 3 : q >= (minQ + DARING) / 2 ? 2 : 1;
  streak = pts > 1 ? streak + 1 : 0;
  g.add(pts);
  const top = m.y - m.r * b.shape.hy - 18;
  if (pts === 3) {
    g.pop(NX, top, '+3 Daring!', '#fff3a8', 28);
    g.sfx.good();
    g.burst(NX, m.y, '#fff3a8', { n: 16, speed: 240, grav: 0, life: 0.5, size: 4 });
    g.haptic(24);
  } else {
    g.pop(NX, top, `+${pts}`, '#fff', 24);
    g.sfx.blip(pts === 2 ? 3 + Math.min(streak, 5) : 0);
    g.haptic(12);
  }
  g.sfx.whoosh();
  flyers.push({ x: m.x, y: m.y, vy: -30, r: m.r, hue: b.hue, shape: b.shape, age: 0, zip: false, rot: 0, phase: g.range(0, TAU) });
  ghostT = 0.8;
  ghostR = b.burst * cap(g, b.shape);
  ghostShape = b.shape;
  finish(0.5);
}

function lose(g: Game): void {
  hearts--;
  streak = 0;
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function pop(g: Game): void {
  const m = middle(g);
  const free = count === 0;
  g.burst(m.x, m.y, hsl(b.hue, 86, 60), { n: 26, speed: 340, size: 6, life: 0.9, grav: 520, square: true });
  g.burst(m.x, m.y, '#fff', { n: 12, speed: 260, size: 4, life: 0.6, grav: 380, square: true });
  g.sfx.noise({ d: 0.22, v: 0.5, f: 3200 });
  g.sfx.tone({ f: 240, to: 70, d: 0.16, type: 'square', v: 0.2 });
  g.flash('#fff', 0.3);
  g.shake(9);
  g.haptic(45);
  finish(0.8);
  // The first balloon of a round shows what a burst is, at no cost.
  if (free) g.pop(m.x, m.y, 'Pop!', '#fff', 26);
  else lose(g);
}

function tooSmall(g: Game): void {
  const m = middle(g);
  g.pop(NX, m.y - m.r * b.shape.hy - 18, 'Too small', '#ffb3c1', 22);
  g.sfx.tone({ f: 300, to: 90, d: 0.5, type: 'sawtooth', v: 0.14 });
  g.shake(4);
  g.haptic(30);
  flyers.push({ x: m.x, y: m.y, vy: 0, r: m.r, hue: b.hue, shape: b.shape, age: 0, zip: true, rot: -1.2, phase: g.range(-2, 2) });
  finish(0.7);
  lose(g);
}

function balloonPath(ctx: Ctx, x: number, y: number, r: number, s: Shape): void {
  const w = r * s.wx;
  const h = r * s.hy;
  const t = s.t;
  const k = h * (1 - t) * 0.552;
  ctx.beginPath();
  ctx.moveTo(x, y + h);
  ctx.bezierCurveTo(x + w * 0.55 * (1 - t), y + h, x + w, y + h * (0.45 - t), x + w, y - h * t);
  ctx.bezierCurveTo(x + w, y - h * t - k, x + w * 0.552, y - h, x, y - h);
  ctx.bezierCurveTo(x - w * 0.552, y - h, x - w, y - h * t - k, x - w, y - h * t);
  ctx.bezierCurveTo(x - w, y + h * (0.45 - t), x - w * 0.55 * (1 - t), y + h, x, y + h);
  ctx.closePath();
}

/** One balloon with its knot. `s` is the stress: the skin goes pale and stretch marks show. */
function drawBalloon(ctx: Ctx, x: number, y: number, r: number, shape: Shape, hue: number, s: number, marks: number[] | null): void {
  const w = r * shape.wx;
  const h = r * shape.hy;
  const light = lerp(57, 82, s);
  const sat = lerp(88, 56, s);
  // The knot.
  ctx.beginPath();
  ctx.moveTo(x, y + h - 3);
  ctx.lineTo(x - 5 - r * 0.02, y + h + 6);
  ctx.lineTo(x + 5 + r * 0.02, y + h + 6);
  ctx.closePath();
  ctx.fillStyle = hsl(hue, sat, light - 22);
  ctx.fill();

  const grad = ctx.createRadialGradient(x - w * 0.35, y - h * 0.45, r * 0.08, x, y, Math.max(w, h) * 1.15);
  grad.addColorStop(0, hsl(hue, sat, Math.min(96, light + 18)));
  grad.addColorStop(0.5, hsl(hue, sat, light));
  grad.addColorStop(1, hsl(hue, sat, light - 22));
  balloonPath(ctx, x, y, r, shape);
  ctx.fillStyle = grad;
  ctx.fill();
  if (s > 0) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = `rgba(255,255,255,${0.5 * s})`;
    ctx.stroke();
  }

  if (marks && s > 0.05) {
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(255,255,255,${0.75 * s})`;
    for (let i = 0; i < marks.length; i++) {
      // More marks appear as the skin gets tighter.
      if (s < i * 0.13) break;
      const a = marks[i]!;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const my = y - h * shape.t;
      ctx.beginPath();
      ctx.moveTo(x + ca * w * 0.5, my + sa * h * 0.5);
      ctx.quadraticCurveTo(x + ca * w * 0.72 - sa * 5, my + sa * h * 0.72 + ca * 5, x + ca * w * 0.9, my + sa * h * 0.84);
      ctx.stroke();
    }
  }

  // The shine.
  ctx.save();
  ctx.translate(x - w * 0.42, y - h * 0.5);
  ctx.rotate(0.5);
  ctx.scale(1, 1.9);
  circle(ctx, 0, 0, r * 0.11, 'rgba(255,255,255,0.6)');
  ctx.restore();
  circle(ctx, x - w * 0.2, y - h * 0.78, r * 0.045, 'rgba(255,255,255,0.5)');
}

function drawStall(g: Game, ctx: Ctx): void {
  const ny = nozzleY(g);
  const cy = counterY(g);
  // The front of the stall, in stripes.
  ctx.fillStyle = '#f6e9d3';
  ctx.fillRect(0, cy, g.w, g.h - cy);
  ctx.fillStyle = '#d9456d';
  for (let x = -15; x < g.w; x += 60) ctx.fillRect(x, cy, 30, g.h - cy);
  ctx.fillStyle = vgrad(ctx, cy, cy + 34, 'rgba(40,16,50,0.45)', 'rgba(40,16,50,0)');
  ctx.fillRect(0, cy, g.w, 34);
  fillRR(ctx, -10, cy - 6, g.w + 20, 13, 6, '#4b2a55');
  fillRR(ctx, -10, cy - 6, g.w + 20, 4, 2, '#6b3f73');

  // The pump: a barrel, a handle that goes up and down, and a hose to the nozzle.
  const px = 60;
  const base = cy - 6;
  const bh = Math.min(64, g.h * 0.1);
  ctx.beginPath();
  ctx.moveTo(px + 13, base - 14);
  ctx.bezierCurveTo(px + 64, base - 14, NX - 66, base + 3, NX - 10, base - 3);
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#241c3d';
  ctx.stroke();
  const hy = base - bh - 12 - 22 * (1 - handle);
  line(ctx, px, hy, px, base - bh, 4, '#d6d0ea');
  fillRR(ctx, px - 23, hy - 5, 46, 10, 5, '#ffcf5c');
  const metal = ctx.createLinearGradient(px - 13, 0, px + 13, 0);
  metal.addColorStop(0, '#2f9d96');
  metal.addColorStop(0.35, '#8ff0e2');
  metal.addColorStop(1, '#23807d');
  fillRR(ctx, px - 13, base - bh, 26, bh, 6, metal);
  fillRR(ctx, px - 16, base - bh - 3, 32, 8, 3, '#241c3d');
  fillRR(ctx, px - 26, base - 7, 52, 8, 3, '#241c3d');

  ctx.beginPath();
  ctx.moveTo(NX - 11, base);
  ctx.lineTo(NX - 4, ny - 1);
  ctx.lineTo(NX + 4, ny - 1);
  ctx.lineTo(NX + 11, base);
  ctx.closePath();
  ctx.fillStyle = '#3d3463';
  ctx.fill();
  fillRR(ctx, NX - 15, base - 5, 30, 7, 3, '#241c3d');
}

/** The fair behind the stall: a big wheel that turns slowly, and a string of lights across the sky. */
function drawFair(g: Game, ctx: Ctx): void {
  const cy = counterY(g);
  const wx = 286;
  const wr = Math.min(74, g.h * 0.12);
  const wy = cy - wr - 26;
  const dark = 'rgba(24,14,58,0.42)';
  ctx.lineCap = 'round';
  line(ctx, wx, wy, wx - wr * 0.55, cy, 5, dark);
  line(ctx, wx, wy, wx + wr * 0.55, cy, 5, dark);
  ctx.beginPath();
  ctx.arc(wx, wy, wr, 0, TAU);
  ctx.lineWidth = 4;
  ctx.strokeStyle = dark;
  ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = g.time * 0.12 + (i / 8) * TAU;
    const x = wx + Math.cos(a) * wr;
    const y = wy + Math.sin(a) * wr;
    line(ctx, wx, wy, x, y, 2, dark);
    fillRR(ctx, x - 7, y, 14, 11, 4, dark);
    circle(ctx, x, y, 2.2, i % 2 ? 'rgba(255,207,92,0.75)' : 'rgba(255,140,170,0.75)');
  }
  circle(ctx, wx, wy, 6, dark);

  const ly = 130;
  ctx.beginPath();
  ctx.moveTo(-10, ly);
  ctx.quadraticCurveTo(g.w / 2, ly + 76, g.w + 10, ly);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.stroke();
  for (let i = 0; i < 10; i++) {
    const t = (i + 0.5) / 10;
    const x = -10 + (g.w + 20) * t;
    const y = ly + 152 * t * (1 - t) + 5;
    const on = 0.75 + 0.25 * Math.sin(g.time * 2.4 + i * 1.9);
    const hue = HUES[i % HUES.length]!;
    circle(ctx, x, y, 10, hsl(hue, 95, 70, 0.14 * on));
    circle(ctx, x, y, 3.6, hsl(hue, 95, 74, 0.55 + 0.4 * on));
  }
}

function drawFlyer(ctx: Ctx, f: Flyer): void {
  if (f.zip) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.rotate(f.rot + Math.PI / 2);
    drawBalloon(ctx, 0, 0, f.r, f.shape, f.hue, 0, null);
    ctx.restore();
    return;
  }
  // The string hangs from the knot and sways.
  const by = f.y + f.r * f.shape.hy + 6;
  const sway = Math.sin(f.age * 3 + f.phase) * 7;
  ctx.beginPath();
  ctx.moveTo(f.x, by);
  ctx.bezierCurveTo(f.x + sway, by + 16, f.x - sway, by + 32, f.x + sway * 0.5, by + 50);
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.stroke();
  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(Math.sin(f.age * 2.2 + f.phase) * 0.09);
  drawBalloon(ctx, 0, 0, f.r, f.shape, f.hue, 0, null);
  ctx.restore();
}

createGame({
  bg: '#1d1a4a',
  hint: 'hold',
  space: true,

  hintAt(g) {
    const cy = counterY(g);
    return { x: g.w * 0.74, y: cy + (g.h - cy) * 0.52 };
  },

  start(g) {
    stage = READY;
    held = false;
    holdT = 0;
    strokeT = 0;
    handle = 0;
    gap = 0;
    hearts = MAX_LIVES;
    count = 0;
    streak = 0;
    lastHue = -1;
    flyers = [];
    ghostT = 0;
    newBalloon(g);
    // The first balloon is there from the first frame, at full size.
    b.age = 1;
  },

  update(g, dt) {
    ghostT = Math.max(0, ghostT - dt);
    ringFx = Math.max(0, ringFx - dt * 2.5);

    for (let i = flyers.length - 1; i >= 0; i--) {
      const f = flyers[i]!;
      f.age += dt;
      if (f.zip) {
        // It shoots off in loops and goes flat.
        f.rot += (5 + f.phase) * dt;
        f.x += Math.cos(f.rot) * 300 * dt;
        f.y += (Math.sin(f.rot) * 220 - 190) * dt;
        f.r *= Math.exp(-2.6 * dt);
        if (f.r < 4 || f.age > 1.4) flyers.splice(i, 1);
      } else {
        f.vy = approach(f.vy, -175, 1.8, dt);
        f.y += f.vy * dt;
        f.x += Math.sin(f.age * 1.6 + f.phase) * 18 * dt;
        if (f.y < -f.r * f.shape.hy - 70) flyers.splice(i, 1);
      }
    }

    const pumping = stage === PUMP;
    handle = pumping ? 0.5 - 0.5 * Math.cos((strokeT / STROKE) * TAU) : approach(handle, 0, 12, dt);

    if (stage === GAP) {
      gap -= dt;
      if (gap > 0) return;
      newBalloon(g);
      stage = held ? PUMP : READY;
      holdT = 0;
      strokeT = 0;
      return;
    }

    b.age += dt;
    if (!pumping) return;
    holdT += dt;
    const before = Math.floor(strokeT / STROKE + 0.5);
    strokeT += dt;
    if (holdT < DEAD) return;

    b.fill += b.speed * dt;
    const q = b.fill / b.burst;
    // One puff for each stroke of the pump. The pitch goes up as the balloon fills.
    if (Math.floor(strokeT / STROKE + 0.5) !== before) g.sfx.noise({ d: 0.09, v: 0.1, f: 600 + q * 1100 });

    if (!b.passed && b.fill >= b.min) {
      b.passed = true;
      ringFx = 1;
      g.sfx.tone({ f: 880, d: 0.09, type: 'sine', v: 0.2 });
      g.haptic(8);
    }

    // The rubber creaks, faster and higher, as the balloon gets near its burst size.
    const s = stress();
    creakIn -= dt;
    if (s > 0 && creakIn <= 0) {
      const f = lerp(420, 1500, s) * g.range(0.95, 1.05);
      g.sfx.tone({ f, to: f * 1.15, d: 0.05, type: 'sawtooth', v: 0.05 + 0.11 * s });
      if (s > 0.55) g.haptic(5);
      creakIn = lerp(0.3, 0.07, s) * g.range(0.8, 1.2);
    }

    if (b.fill >= b.burst) pop(g);
  },

  draw(g, ctx) {
    const ny = nozzleY(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#1d1a4a', '#b0456f');
    ctx.fillRect(0, 0, g.w, g.h);
    const glow = ctx.createRadialGradient(NX, ny - 110, 10, NX, ny - 110, 300);
    glow.addColorStop(0, 'rgba(255,196,128,0.22)');
    glow.addColorStop(1, 'rgba(255,196,128,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, g.w, g.h);
    for (let i = 0; i < 16; i++) {
      const x = (i * 97 + 31) % 360;
      const y = 104 + ((i * 131) % Math.max(60, Math.round(ny - 240)));
      ctx.globalAlpha = 0.25 + 0.2 * Math.sin(g.time * 1.3 + i * 2.1);
      circle(ctx, x, y, 1.2 + (i % 3) * 0.5, '#fff');
    }
    ctx.globalAlpha = 1;
    drawFair(g, ctx);

    for (const f of flyers) drawFlyer(ctx, f);
    drawStall(g, ctx);

    if (ghostT > 0) {
      // How big the last balloon could have been.
      ctx.globalAlpha = Math.min(1, ghostT / 0.5) * 0.55;
      balloonPath(ctx, NX, ny - 8 - ghostR * ghostShape.hy, ghostR, ghostShape);
      ctx.setLineDash([2, 7]);
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    if (stage !== GAP) {
      const s = stress();
      const pumping = stage === PUMP;
      const grow = ease.outBack(clamp(b.age / 0.28, 0, 1));
      const breath = pumping ? 1 + 0.012 * Math.sin((strokeT / STROKE) * TAU) : 1;
      const r = b.fill * cap(g, b.shape) * grow * breath;
      // The tremble. It is small when the pump is at rest and strong when the air goes in.
      const amp = s * s * (pumping ? 5 : 1.2);
      const x = NX + Math.sin(g.time * 71) * amp;
      const y = ny - 8 - r * b.shape.hy + Math.cos(g.time * 57) * amp * 0.6;
      fillRR(ctx, NX - 3.5, ny - 9, 7, 9, 2, hsl(b.hue, 70, 36));
      drawBalloon(ctx, x, y, r, b.shape, b.hue, s, b.marks);

      // The ring: the balloon must be at least this big.
      const rr = b.min * cap(g, b.shape);
      balloonPath(ctx, NX, ny - 8 - rr * b.shape.hy, rr, b.shape);
      ctx.lineCap = 'butt';
      if (!b.passed) {
        ctx.setLineDash([8, 7]);
        ctx.lineDashOffset = -g.time * 16;
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.8)';
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      } else {
        ctx.lineWidth = 2 + ringFx * 5;
        ctx.strokeStyle = ringFx > 0 ? `rgba(160,255,190,${0.3 + ringFx * 0.6})` : 'rgba(255,255,255,0.3)';
        ctx.stroke();
      }
    }

    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g) {
    if (held) return;
    held = true;
    g.sfx.tone({ f: 190, to: 140, d: 0.04, type: 'triangle', v: 0.16 });
    if (stage === READY) {
      stage = PUMP;
      holdT = 0;
      strokeT = 0;
    }
  },

  up(g) {
    held = false;
    if (stage !== PUMP) return;
    stage = READY;
    // A tap moved no air. Nothing happens.
    if (holdT < DEAD) return;
    if (b.fill >= b.min) tie(g);
    else if (count === 0) g.sfx.tone({ f: 330, to: 260, d: 0.08, type: 'sine', v: 0.14 });
    else tooSmall(g);
  },

  // A pause in the middle of a hold must not tie the balloon off. It keeps its air, and the next hold goes on.
  cancel() {
    held = false;
    if (stage === PUMP) stage = READY;
  },

  demo(g, dt) {
    if (stage === READY && !held) {
      demoWait -= dt;
      if (demoWait <= 0) g.press(g.w * 0.74 + g.range(-12, 12), counterY(g) + 30);
    } else if (stage === PUMP && b.fill >= demoQ * b.burst + demoLag * b.speed) {
      g.release();
    }
  },
});
