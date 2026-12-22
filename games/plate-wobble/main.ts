import { TAU, circle, clamp, createGame, ease, lerp, lives, poly, text, vgrad, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** Seconds of play until the plates lose spin at the base hardest rate. After that it still creeps up. */
const RAMP = 70;
/** Poles in the order they join: two at the front, then three at the back. */
const POLE_X = [121, 239, 180, 62, 298] as const;
const BACK = [false, false, true, true, true] as const;
/** Seconds of play at which each pole gets its first plate. */
const JOIN = [0, 0, 5, 14, 26] as const;
const BAND = ['#3fa7ff', '#ff5a7a', '#3ddc97', '#ffb84d', '#b07bff'] as const;
/** Above this energy a plate is steady. Below it the wobble grows until the plate falls at 0. */
const STEADY = 0.6;
/** Wobble from which a tap scores 1, and from which it is a save and scores 2. */
const FAIR = 0.15;
const SAVE = 0.7;

const NONE = 0;
const COMING = 1;
const SPIN = 2;
const FALL = 3;

interface Plate {
  state: number;
  /** Spin energy from 1 to 0. */
  e: number;
  /** Energy lost each second. */
  rate: number;
  /** Angle of the pattern, and phase of the wobble. */
  ang: number;
  phase: number;
  /** Progress of a new plate on its way down, 0 to 1. */
  t: number;
  /** Seconds before a new plate comes. */
  wait: number;
  /** The plate after it left the pole. */
  fx: number;
  fy: number;
  fvx: number;
  fvy: number;
  frot: number;
  fspin: number;
  /** Spin-up effect, 1 to 0, and whether that tap scored. */
  flash: number;
  /** Demo player: the wobble at which it taps. More than 1: it does not see this plate. */
  demoAt: number;
}

let plates: Plate[] = [];
let hearts = MAX_LIVES;
let heat = 0;
let chain = 0;
let rattleIn = 0;
let floor = 600;
let backY = 200;
let frontY = 360;
let demoWait = 0;

const level = (): number => clamp(heat / RAMP, 0, 1);
const wob = (p: Plate): number => clamp((STEADY - p.e) / STEADY, 0, 1);
const poleY = (i: number): number => (BACK[i] ? backY : frontY);
const size = (i: number): number => (BACK[i] ? 0.86 : 1);

function layout(g: Game): void {
  floor = g.h - 36;
  backY = Math.max(176, g.h * 0.34);
  frontY = backY + (floor - backY) * 0.43;
}

function respin(g: Game, p: Plate): void {
  const k = level();
  const life = lerp(4.2, 2.5, k) - Math.min(0.9, Math.max(0, heat - RAMP) * 0.02);
  p.e = 1;
  // Not all plates slow down at the same rate, so the order to tap them in changes.
  p.rate = g.range(0.78, 1.3) / life;
  p.demoAt = g.chance(0.015 + 0.075 * k) ? 2 : g.range(0.55, 0.85);
}

function blank(): Plate {
  return {
    state: NONE,
    e: 1,
    rate: 0.2,
    ang: 0,
    phase: 0,
    t: 0,
    wait: 0,
    fx: 0,
    fy: 0,
    fvx: 0,
    fvy: 0,
    frot: 0,
    fspin: 0,
    flash: 0,
    demoAt: 0.7,
  };
}

/** The plate under a touch. The plate itself counts first, then its pole. */
function plateAt(x: number, y: number): number {
  let best = -1;
  let bestD = 1e9;
  // Front plates are over the back poles, so they win a touch that is on both.
  for (let i = 0; i < plates.length; i++) {
    if (plates[i]!.state !== SPIN) continue;
    const dx = Math.abs(x - POLE_X[i]!);
    const dy = Math.abs(y - poleY(i));
    if (dx > 53 * size(i) || dy > 32) continue;
    const d = dx + dy * 2 + (BACK[i] ? 12 : 0);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  if (best >= 0) return best;
  for (let i = 0; i < plates.length; i++) {
    if (plates[i]!.state !== SPIN) continue;
    if (y < poleY(i) - 34 || y > floor + 30) continue;
    const d = Math.abs(x - POLE_X[i]!);
    if (d < 30 && d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

function spinUp(g: Game, i: number): void {
  const p = plates[i]!;
  const w = wob(p);
  const x = POLE_X[i]!;
  const y = poleY(i);
  p.flash = 1;
  respin(g, p);
  g.sfx.tone({ f: 260, to: 820, d: 0.16, type: 'triangle', v: 0.13 });
  if (w >= SAVE) {
    chain++;
    g.add(2);
    g.sfx.good();
    g.haptic(18);
    g.pop(x, y - 44, 'Save! +2', '#ffe14a', 22);
    g.burst(x, y, '#ffe14a', { n: 12, speed: 210, grav: 0, life: 0.4, size: 4 });
  } else if (w >= FAIR) {
    chain++;
    g.add(1);
    g.sfx.blip(Math.min(chain - 1, 9));
    g.haptic(10);
    g.burst(x, y, '#fff', { n: 6, speed: 150, grav: 0, life: 0.3, size: 3 });
  } else {
    // The plate was steady. A tap is safe, but it scores nothing.
    g.sfx.tick();
  }
}

function tip(i: number): void {
  const p = plates[i]!;
  const s = size(i);
  const side = Math.cos(p.phase) >= 0 ? 1 : -1;
  p.state = FALL;
  p.fx = POLE_X[i]! + side * 10 * s;
  p.fy = poleY(i);
  p.fvx = side * 85;
  p.fvy = -60;
  p.frot = side * 0.4;
  p.fspin = side * 6;
}

function smash(g: Game, i: number): void {
  const p = plates[i]!;
  p.state = NONE;
  p.wait = 1.3;
  chain = 0;
  hearts--;
  g.burst(p.fx, floor - 2, '#fff4e0', { n: 18, speed: 240, life: 0.65, size: 5, square: true });
  g.sfx.noise({ d: 0.22, v: 0.3, f: 5200 });
  g.sfx.tone({ f: 1500, to: 500, d: 0.12, type: 'square', v: 0.07 });
  g.flash('#ff2d55', 0.2);
  g.shake(8);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

// ---------------------------------------------------------------- drawing

function drawDisc(ctx: CanvasRenderingContext2D, rx: number, ry: number, s: number, band: string, ang: number, hot: number): void {
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(0, 5 * s, rx * 0.96, ry * 0.92, 0, 0, TAU);
  ctx.fill();
  const body = ctx.createLinearGradient(0, -ry, 0, ry);
  body.addColorStop(0, '#ffffff');
  body.addColorStop(1, '#e6d3b6');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#bfa583';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 0.74, ry * 0.7, 0, 0, TAU);
  ctx.lineWidth = 3 * s;
  ctx.strokeStyle = band;
  ctx.stroke();
  ctx.fillStyle = 'rgba(80,50,20,0.1)';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx * 0.42, ry * 0.4, 0, 0, TAU);
  ctx.fill();
  // Three marks on the rim go round with the spin, so the speed is easy to see.
  for (let j = 0; j < 3; j++) {
    const a = ang + (j * TAU) / 3;
    circle(ctx, Math.cos(a) * rx * 0.89, Math.sin(a) * ry * 0.87, 2.7 * s, band);
  }
  if (hot > 0) {
    ctx.fillStyle = `rgba(255,60,95,${0.32 * hot})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
    ctx.fill();
  }
}

function drawPole(ctx: CanvasRenderingContext2D, x: number, topX: number, topY: number, s: number, dim: boolean): void {
  ctx.fillStyle = dim ? '#5b4532' : '#8a6238';
  ctx.beginPath();
  ctx.moveTo(x - 13 * s, floor + 2);
  ctx.lineTo(x - 7 * s, floor - 9 * s);
  ctx.lineTo(x + 7 * s, floor - 9 * s);
  ctx.lineTo(x + 13 * s, floor + 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(x, floor - 8 * s);
  ctx.quadraticCurveTo(x, (floor + topY) / 2, topX, topY);
  ctx.lineWidth = 3.6 * s;
  ctx.lineCap = 'round';
  ctx.strokeStyle = dim ? '#77603f' : '#e9cc93';
  ctx.stroke();
}

function drawPlate(g: Game, ctx: CanvasRenderingContext2D, i: number): void {
  const p = plates[i]!;
  const s = size(i);
  const x = POLE_X[i]!;
  const y = poleY(i);
  const band = BAND[i]!;

  if (p.state === NONE || p.state === FALL) {
    drawPole(ctx, x, x, y, s, true);
    if (p.state === FALL) {
      ctx.save();
      ctx.translate(p.fx, p.fy);
      ctx.rotate(p.frot);
      drawDisc(ctx, 45 * s, 10 * s, s, band, p.ang, 1);
      ctx.restore();
    }
    return;
  }

  if (p.state === COMING) {
    drawPole(ctx, x, x, y, s, true);
    const t = ease.outCubic(clamp(p.t, 0, 1));
    ctx.save();
    ctx.globalAlpha = clamp(p.t * 3, 0, 1);
    ctx.translate(x, y - 2 - (1 - t) * 170);
    drawDisc(ctx, 45 * s, 13 * s, s, band, p.ang, 0);
    ctx.restore();
    ctx.globalAlpha = 1;
    return;
  }

  const w = wob(p);
  const tilt = Math.sin(p.phase) * w * 0.42;
  const dx = Math.cos(p.phase) * w * 10 * s;
  const rx = 45 * s;
  const ry = (13 + Math.cos(p.phase + 1) * w * 5) * s;
  const px = x + dx;
  const py = y - 2;

  // Light on the plate.
  const glow = ctx.createRadialGradient(px, py, 4, px, py, 76 * s);
  glow.addColorStop(0, 'rgba(255,236,190,0.2)');
  glow.addColorStop(1, 'rgba(255,236,190,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(px - 80, py - 80, 160, 160);

  drawPole(ctx, x, px, py + 3, s, false);

  // Marks at the two sides of the plate show how far it swings.
  if (w > 0.2) {
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(255,255,255,${0.2 + 0.5 * w})`;
    const reach = rx + 7 + w * 5;
    const lift = 5 + w * 13;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(px + side * reach, py - lift);
      ctx.quadraticCurveTo(px + side * (reach + 5), py, px + side * reach, py + lift);
      ctx.stroke();
      if (w > 0.6) {
        ctx.beginPath();
        ctx.moveTo(px + side * (reach + 8), py - lift * 0.6);
        ctx.quadraticCurveTo(px + side * (reach + 12), py, px + side * (reach + 8), py + lift * 0.6);
        ctx.stroke();
      }
    }
  }

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(tilt);
  drawDisc(ctx, rx, ry, s, band, p.ang, w >= SAVE ? 0.5 + Math.sin(g.time * 22) * 0.5 : 0);
  if (p.flash > 0) {
    // The tap: a ring that grows from the plate.
    const grow = 1 + (1 - p.flash) * 0.5;
    ctx.globalAlpha = p.flash;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * grow, ry * grow, 0, 0, TAU);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  ctx.restore();

  if (w >= SAVE) {
    // The warning: this plate is about to fall.
    const bob = Math.sin(g.time * 14) * 2;
    const wy = py - 34 * s + bob;
    poly(ctx, px, wy + 2, 15, 3);
    ctx.fillStyle = '#ffe14a';
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffe14a';
    ctx.stroke();
    text(ctx, '!', px, wy + 3, 16, '#3a1747');
  }
}

function drawStage(g: Game, ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = vgrad(ctx, 0, floor, '#43194f', '#1b0c28');
  ctx.fillRect(0, 0, g.w, g.h);
  // A cone of light for each plate that spins.
  for (let i = 0; i < plates.length; i++) {
    if (plates[i]!.state !== SPIN) continue;
    const x = POLE_X[i]!;
    const y = poleY(i);
    const beam = ctx.createLinearGradient(0, 70, 0, y + 10);
    beam.addColorStop(0, 'rgba(255,236,190,0.1)');
    beam.addColorStop(1, 'rgba(255,236,190,0)');
    ctx.fillStyle = beam;
    ctx.beginPath();
    ctx.moveTo(x - 12, 0);
    ctx.lineTo(x + 12, 0);
    ctx.lineTo(x + 66, y + 10);
    ctx.lineTo(x - 66, y + 10);
    ctx.fill();
  }
  // The boards of the stage.
  ctx.fillStyle = vgrad(ctx, floor, g.h, '#7a4d2a', '#3d2615');
  ctx.fillRect(0, floor, g.w, g.h - floor);
  ctx.fillStyle = '#b07a44';
  ctx.fillRect(0, floor, g.w, 3);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let x = 44; x < g.w; x += 68) ctx.fillRect(x, floor + 3, 2, g.h - floor);
}

function drawCurtain(g: Game, ctx: CanvasRenderingContext2D): void {
  // Drapes at the two sides.
  for (const side of [0, 1]) {
    const x = side === 0 ? 0 : g.w - 14;
    const drape = ctx.createLinearGradient(x, 0, x + 14, 0);
    drape.addColorStop(side === 0 ? 0 : 1, '#8a2346');
    drape.addColorStop(side === 0 ? 1 : 0, '#4a1128');
    ctx.fillStyle = drape;
    ctx.fillRect(x, 0, 14, floor);
  }
  // The valance at the top, with a gold edge.
  ctx.fillStyle = vgrad(ctx, 0, 110, '#9c2a50', '#5c1530');
  ctx.fillRect(0, 0, g.w, 82);
  for (let i = 0; i < 8; i++) {
    const cx = i * 45 + 22.5;
    ctx.beginPath();
    ctx.arc(cx, 82, 22.5, 0, Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.16)';
  for (let i = 0; i <= 8; i++) ctx.fillRect(i * 45 - 2, 0, 4, 84);
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#e6b35a';
  for (let i = 0; i < 8; i++) {
    ctx.beginPath();
    ctx.arc(i * 45 + 22.5, 82, 21, 0.12, Math.PI - 0.12);
    ctx.stroke();
  }
}

createGame({
  bg: '#1b0c28',
  hint: 'tap',

  hintAt() {
    // A little under the first plate, so the finger does not hide it.
    return { x: POLE_X[0] + 12, y: frontY + 30 };
  },

  start(g) {
    layout(g);
    plates = [];
    for (let i = 0; i < POLE_X.length; i++) plates.push(blank());
    hearts = MAX_LIVES;
    heat = 0;
    chain = 0;
    rattleIn = 0;
    demoWait = g.range(0.9, 1.15);
    // Two plates at the start. The first one wobbles already: it is the one to tap.
    for (let i = 0; i < 2; i++) {
      const p = plates[i]!;
      p.state = SPIN;
      respin(g, p);
      p.rate = 1 / 4;
      p.phase = g.range(0, TAU);
    }
    plates[0]!.e = 0.3;
    plates[0]!.demoAt = 0.6;
    plates[1]!.e = 0.72;
    plates[1]!.demoAt = 0.62;
  },

  resize: layout,

  update(g, dt) {
    layout(g);
    if (g.touched) heat += dt;
    let worst = 0;
    for (let i = 0; i < plates.length; i++) {
      const p = plates[i]!;
      p.flash = Math.max(0, p.flash - dt * 3.2);
      if (p.state === NONE) {
        if (heat < JOIN[i]!) continue;
        p.wait -= dt;
        if (p.wait <= 0) {
          p.state = COMING;
          p.t = 0;
          g.sfx.whoosh();
        }
      } else if (p.state === COMING) {
        p.t += dt / 0.42;
        p.ang += 14 * dt;
        if (p.t >= 1) {
          p.state = SPIN;
          p.phase = g.range(0, TAU);
          respin(g, p);
          p.flash = 1;
          g.sfx.tone({ f: 1320, d: 0.14, type: 'sine', v: 0.13 });
        }
      } else if (p.state === FALL) {
        p.fvy += 1100 * dt;
        p.fx += p.fvx * dt;
        p.fy += p.fvy * dt;
        p.frot += p.fspin * dt;
        if (p.fy >= floor - 6) {
          smash(g, i);
          if (g.state !== 'playing') return;
        }
      } else {
        p.e -= p.rate * dt;
        // Nothing can fall before the first touch. The first plate stops just inside the save zone.
        if (!g.touched) p.e = Math.max(p.e, i === 0 ? 0.15 : 0.64);
        const w = wob(p);
        p.ang += (3 + 15 * p.e) * dt;
        p.phase += (5.5 + 4 * w) * dt;
        if (w > worst) worst = w;
        if (p.e <= 0) {
          tip(i);
          g.sfx.tone({ f: 700, to: 220, d: 0.3, type: 'sine', v: 0.12 });
        }
      }
    }
    // The rattle of the plate that is nearest to its fall. It gets faster and higher.
    rattleIn -= dt;
    if (worst > 0.25 && rattleIn <= 0) {
      rattleIn = lerp(0.3, 0.085, worst);
      g.sfx.tone({ f: lerp(480, 1400, worst), d: 0.022, type: 'triangle', v: 0.035 + 0.075 * worst });
    }
  },

  draw(g, ctx) {
    layout(g);
    drawStage(g, ctx);
    for (let i = 0; i < plates.length; i++) if (BACK[i]) drawPlate(g, ctx, i);
    for (let i = 0; i < plates.length; i++) if (!BACK[i]) drawPlate(g, ctx, i);
    drawCurtain(g, ctx);
    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g, x, y) {
    const i = plateAt(x, y);
    if (i >= 0) spinUp(g, i);
  },

  demo(g, dt) {
    demoWait -= dt;
    if (demoWait > 0) return;
    // One thumb: tap the plate that is furthest past the point where this player reacts.
    let pick = -1;
    let most = 0;
    for (let i = 0; i < plates.length; i++) {
      const p = plates[i]!;
      if (p.state !== SPIN) continue;
      const late = wob(p) - p.demoAt;
      if (late >= 0 && (pick < 0 || late > most)) {
        pick = i;
        most = late;
      }
    }
    if (pick < 0) return;
    g.press(POLE_X[pick]! + g.range(-16, 16), poleY(pick) + g.range(-6, 10));
    g.release();
    demoWait = g.range(0.22, 0.36);
  },
});
