import { TAU, bar, circle, clamp, createGame, ease, fillRR, hsl, line, ring, rrect, star, vgrad, type Game } from '@thumbcade/kit';

const COLS = 5;
const ROWS = 7;
const COUNT = COLS * ROWS;
/** Seconds on the clock at the start. The clock never holds more than this. */
const ROUND = 30;
/** Each new sheet has its own color. Gold bubbles also have a star, so color is not their only sign. */
const HUES = [330, 190, 265, 150];

interface Bubble {
  popped: boolean;
  gold: boolean;
  /** Seconds since the pop, for the squish. */
  t: number;
  /** From 1 to 0 after a neighbor pops: the bubble shivers. */
  wob: number;
  /** Angle of the creases on the flat mark. */
  rot: number;
}

let bubbles: Bubble[] = [];
let left = COUNT;
let clock = ROUND;
let sheets = 0;
/** Seconds since this sheet appeared. Its bubbles pop in row by row. */
let sheetAge = 0;
/** Seconds until the next sheet, after a sheet is empty. Zero while a sheet is in play. */
let cleared = 0;
let chain = 0;
let chainT = 0;
let lastX = 0;
let lastY = 0;
let hue = 330;
let pitch = 64;
let sx = 0;
let sy = 0;
let trail: Array<{ x: number; y: number; t: number }> = [];
let fx = 0;
let fy = 0;
let demoOrder: number[] = [];
let demoSheet = -1;

function layout(g: Game): void {
  pitch = Math.min(64, (g.h - 140) / ROWS);
  sx = (g.w - COLS * pitch) / 2;
  sy = 122 + (g.h - 136 - ROWS * pitch) / 2;
}

const bx = (i: number): number => sx + ((i % COLS) + 0.5) * pitch;
const by = (i: number): number => sy + (Math.floor(i / COLS) + 0.5) * pitch;
/** When bubble `i` of a new sheet starts to appear. */
const bornAt = (i: number): number => Math.floor(i / COLS) * 0.03 + (i % COLS) * 0.015;

function newSheet(g: Game, instant: boolean): void {
  bubbles = [];
  for (let i = 0; i < COUNT; i++) bubbles.push({ popped: false, gold: false, t: 1, wob: 0, rot: g.range(0, TAU) });
  for (let k = g.int(3, 5); k > 0; k--) bubbles[g.int(0, COUNT - 1)]!.gold = true;
  left = COUNT;
  sheetAge = instant ? 9 : 0;
  cleared = 0;
  hue = HUES[sheets % HUES.length]!;
}

function pop(g: Game, i: number): void {
  const b = bubbles[i]!;
  const x = bx(i);
  const y = by(i);
  b.popped = true;
  b.t = 0;
  left--;
  // Pops close together in time climb in pitch, and no two sound the same.
  chain = chainT > 0 ? chain + 1 : 0;
  chainT = 0.5;
  const k = 1 + Math.min(chain, 16) * 0.025 + g.range(-0.05, 0.05);
  g.sfx.tone({ f: 500 * k, to: 1080 * k, d: 0.07, type: 'sine', v: 0.3 });
  g.sfx.noise({ d: 0.04, v: 0.13, f: 4200 });
  if (b.gold) {
    g.add(3);
    g.sfx.tone({ f: 1319, d: 0.16, type: 'triangle', v: 0.16, at: 0.03 });
    g.haptic(16);
    g.pop(x, y - pitch * 0.4, '+3', '#ffe27a', 24);
    g.burst(x, y, '#ffd23f', { n: 12, speed: 200, size: 4, life: 0.5, grav: 380 });
    g.burst(x, y, '#fff', { n: 5, speed: 120, size: 3, life: 0.4, grav: 380 });
  } else {
    g.add(1);
    g.haptic(8);
    g.burst(x, y, hsl(hue, 100, 82), { n: 6, speed: 150, size: 3.5, life: 0.38, grav: 420 });
  }
  // The bubbles next to it shiver.
  const c = i % COLS;
  const r = Math.floor(i / COLS);
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const cc = c + dc;
      const rr = r + dr;
      if (cc < 0 || cc >= COLS || rr < 0 || rr >= ROWS) continue;
      const n = bubbles[rr * COLS + cc]!;
      if (!n.popped) n.wob = 1;
    }
  }
  if (left === 0) finish(g);
}

function finish(g: Game): void {
  sheets++;
  // An empty sheet gives time back, but less each time, so the clock wins in the end.
  const extra = Math.max(1, 3 - Math.max(0, sheets - 2) * 0.5);
  clock = Math.min(ROUND, clock + extra);
  cleared = 0.4;
  g.add(10);
  g.sfx.good();
  g.haptic(30);
  g.flash('#fff', 0.2);
  const my = sy + (ROWS * pitch) / 2;
  g.pop(g.w / 2, my, '+10', '#fff', 46);
  g.pop(g.w - 29, 118, `+${extra}s`, '#9ff5dc', 18);
  for (let k = 0; k < 5; k++) {
    g.burst(sx + (k + 0.5) * pitch, my + g.range(-pitch * 2.5, pitch * 2.5), k % 2 ? '#fff' : '#ffd23f', {
      n: 9,
      speed: 260,
      size: 4,
      life: 0.7,
      grav: 300,
      square: true,
    });
  }
}

/** Pop the bubble under a point, if there is one. */
function touch(g: Game, x: number, y: number): boolean {
  const c = Math.floor((x - sx) / pitch);
  const r = Math.floor((y - sy) / pitch);
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS || cleared > 0) return false;
  const i = r * COLS + c;
  const b = bubbles[i]!;
  if (b.popped || sheetAge < bornAt(i) + 0.1) return false;
  if (Math.hypot(x - bx(i), y - by(i)) > pitch * 0.47) return false;
  pop(g, i);
  return true;
}

function drawBubble(ctx: CanvasRenderingContext2D, b: Bubble, r: number, body: CanvasGradient, gold: CanvasGradient): void {
  circle(ctx, 0, r * 0.16, r, 'rgba(0,0,0,0.28)');
  circle(ctx, 0, 0, r, b.gold ? gold : body);
  // A soft light low on the right, and a bright glint high on the left: this is what makes it look fat.
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.72, 0.3, 1.2);
  ctx.lineWidth = r * 0.1;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.3)';
  ctx.stroke();
  if (b.gold) {
    star(ctx, 0, r * 0.04, r * 0.5, 5, 0.5);
    ctx.fillStyle = '#fffbe6';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.ellipse(-r * 0.38, -r * 0.44, r * 0.24, r * 0.13, -0.6, 0, TAU);
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fill();
}

createGame({
  bg: '#3a0f38',
  hint: 'drag',

  hintAt(g) {
    layout(g);
    return { x: g.w / 2, y: sy + pitch * 3.5 };
  },

  start(g) {
    layout(g);
    sheets = 0;
    clock = ROUND;
    chain = 0;
    chainT = 0;
    trail = [];
    demoSheet = -1;
    newSheet(g, true);
  },

  resize: layout,

  update(g, dt) {
    sheetAge += dt;
    chainT -= dt;
    for (const b of bubbles) {
      b.t += dt;
      b.wob = Math.max(0, b.wob - dt * 3.5);
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      const p = trail[i]!;
      p.t += dt;
      if (p.t > 0.25) trail.splice(i, 1);
    }
    if (cleared > 0) {
      cleared -= dt;
      if (cleared <= 0) newSheet(g, false);
    }
    // The clock waits for the first touch.
    if (!g.touched) return;
    const before = clock;
    clock -= dt;
    if (clock < 5 && clock > 0 && Math.ceil(clock) < Math.ceil(before)) g.sfx.tick();
    if (clock <= 0) {
      clock = 0;
      g.over('time');
    }
  },

  draw(g, ctx) {
    layout(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#4a1245', '#1d0720');
    ctx.fillRect(0, 0, g.w, g.h);

    // The clock: a small dial and a bar.
    const low = clock < 5;
    const bh = low ? 10 + Math.sin(g.time * 14) * 1.5 : 10;
    bar(ctx, 81, 105 - bh / 2, 224, bh, clock / ROUND, low ? '#ff7a66' : '#8ff5dc');
    ring(ctx, 63, 105, 8, 2.5, 'rgba(255,255,255,0.75)');
    line(ctx, 63, 105, 63, 100.5, 2, 'rgba(255,255,255,0.75)');
    line(ctx, 63, 105, 66.5, 105, 2, 'rgba(255,255,255,0.75)');

    // The sheet.
    rrect(ctx, sx - 9, sy - 9, COLS * pitch + 18, ROWS * pitch + 18, 26);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.14)';
    ctx.stroke();

    const R = pitch * 0.43;
    // One gradient for all bubbles: each bubble is drawn at the origin of its own transform.
    const body = ctx.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R);
    body.addColorStop(0, hsl(hue, 100, 88));
    body.addColorStop(0.5, hsl(hue, 92, 68));
    body.addColorStop(1, hsl(hue, 78, 48));
    const gold = ctx.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.1, 0, 0, R);
    gold.addColorStop(0, '#fff3b0');
    gold.addColorStop(0.5, '#ffcf3d');
    gold.addColorStop(1, '#e0920f');
    const flat = hsl(hue, 45, 20);
    const edge = hsl(hue, 50, 38);

    for (let i = 0; i < COUNT; i++) {
      const b = bubbles[i]!;
      const grow = clamp((sheetAge - bornAt(i)) / 0.22, 0, 1);
      if (grow <= 0) continue;
      ctx.save();
      ctx.translate(bx(i), by(i));
      if (b.popped) {
        // The flat mark lands with a small splat.
        const k = clamp(b.t / 0.2, 0, 1);
        const s = 1 + (1 - ease.outCubic(k)) * 0.35;
        ctx.scale(s, s);
        circle(ctx, 0, 0, R * 0.88, flat);
        ring(ctx, 0, 0, R * 0.88, 2, b.gold ? '#a8771a' : edge);
        // Creases in the flat plastic, at uneven angles.
        for (let j = 0; j < 3; j++) {
          const a = b.rot + j * 1.9 + j * j * 0.25;
          const far = R * (0.4 + j * 0.1);
          line(ctx, Math.cos(a) * R * 0.14, Math.sin(a) * R * 0.14, Math.cos(a) * far, Math.sin(a) * far, 2, edge);
        }
        if (k < 1) {
          ctx.globalAlpha = 1 - k;
          ring(ctx, 0, 0, R * (0.75 + k * 0.5), 3, '#fff');
          ctx.globalAlpha = 1;
        }
        if (b.t < 0.09) {
          // For an instant the bubble is still there, squashed wide and flat.
          const q = b.t / 0.09;
          ctx.globalAlpha = 1 - q;
          ctx.scale((1.1 + q * 0.2) / s, (1.1 - q * 0.65) / s);
          circle(ctx, 0, 0, R, b.gold ? gold : body);
          ctx.globalAlpha = 1;
        }
      } else {
        const s = ease.outBack(grow) * (1 + Math.sin(b.wob * 20) * 0.07 * b.wob);
        ctx.scale(s, s);
        drawBubble(ctx, b, R, body, gold);
      }
      ctx.restore();
    }

    // The path of the thumb.
    for (const p of trail) {
      ctx.globalAlpha = (1 - p.t / 0.25) * 0.35;
      circle(ctx, p.x, p.y, 11 * (1 - p.t / 0.25) + 3, '#fff');
    }
    ctx.globalAlpha = 1;
  },

  down(g, x, y) {
    lastX = x;
    lastY = y;
    trail.push({ x, y, t: 0 });
    // A tap on a flat mark still gets a small answer.
    if (!touch(g, x, y)) g.sfx.tone({ f: 170, to: 120, d: 0.05, type: 'triangle', v: 0.1 });
  },

  move(g, x, y) {
    if (!g.pointer.down) return;
    // Check points all along the path, so a fast thumb misses nothing.
    const steps = Math.max(1, Math.ceil(Math.hypot(x - lastX, y - lastY) / 6));
    for (let k = 1; k <= steps; k++) {
      touch(g, lastX + ((x - lastX) * k) / steps, lastY + ((y - lastY) * k) / steps);
    }
    lastX = x;
    lastY = y;
    trail.push({ x, y, t: 0 });
  },

  demo(g, dt) {
    // Between two sheets the thumb lifts.
    if (cleared > 0 || sheetAge < 0.45) {
      if (g.pointer.down) g.release();
      return;
    }
    if (demoSheet !== sheets) {
      // Sweep the rows like a snake, and start from the other end on each new sheet.
      demoSheet = sheets;
      demoOrder = [];
      for (let k = 0; k < ROWS; k++) {
        const r = sheets % 2 ? ROWS - 1 - k : k;
        for (let j = 0; j < COLS; j++) demoOrder.push(r * COLS + (k % 2 ? COLS - 1 - j : j));
      }
    }
    while (demoOrder.length && bubbles[demoOrder[0]!]!.popped) demoOrder.shift();
    if (demoOrder.length === 0) return;
    const i = demoOrder[0]!;
    const tx = bx(i);
    const ty = by(i) + Math.sin(g.time * 7) * pitch * 0.07;
    if (!g.pointer.down) {
      fx = tx - pitch * 0.2;
      fy = ty;
      g.press(fx, fy);
      return;
    }
    // Not quite steady, as a thumb moves. A sheet takes about 7 seconds.
    const reach = pitch * (4.1 + Math.sin(g.time * 2.3) * 0.8) * dt;
    const d = Math.hypot(tx - fx, ty - fy);
    if (d <= reach) {
      fx = tx;
      fy = ty;
    } else {
      fx += ((tx - fx) / d) * reach;
      fy += ((ty - fy) / d) * reach;
    }
    g.moveTo(fx, fy);
  },
});
