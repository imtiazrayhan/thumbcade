import { approach, circle, clamp, createGame, fillRR, lerp, line, lives, vgrad, type Game } from '@thumbcade/kit';

type Ctx = CanvasRenderingContext2D;

const MAX_LIVES = 3;
/** The wire is a smooth curve through one point for each 48 units of its length. */
const SEG = 48;
/** The first part of the wire has no bends. */
const STRAIGHT = 120;
const LO = 52;
const HI = 308;
/** Seconds of movement until the speed and the bends are at their hardest. */
const RAMP = 70;
/** The ring gets smaller in steps. These are its sizes and the seconds at which each one starts. */
const RINGS = [30, 26, 23, 20, 17.5, 15.5];
const STEP_AT = [0, 10, 21, 33, 46, 60];
/** Seconds from one bead to the next, at the speed of the moment. */
const BEAD_GAP = 1.05;
/** A bead that passes this near to the middle of the ring is a steady one. */
const STEADY = 0.35;

interface Bead {
  /** Position along the wire. */
  s: number;
  x: number;
}

let pts: number[] = [];
let beads: Bead[] = [];
let lastDx = 0;
let nextBead = 0;
/** How far the wire has moved through the ring. */
let scroll = 0;
let heat = 0;
let ringX = 180;
let ringR = RINGS[0]!;
let ringStep = 0;
let stepFx = 0;
let hearts = MAX_LIVES;
let grace = 0;
let streak = 0;
let dragging = false;
let anchorX = 0;
let anchorRing = 0;
/** After a pause in the middle of a drag, the wire waits for the next touch. */
let frozen = false;
let tickIn = 0;
let squeeze = 0;
let demoDown = false;
let demoWait = 0;
let demoX = 180;
let demoP = 0;

const ringY = (g: Game): number => g.h * 0.58;
const level = (): number => clamp(heat / RAMP, 0, 1);
const speed = (): number => lerp(105, 310, level());
/** How far the wire can be from the middle of the ring before it touches. */
const room = (): number => ringR - 5.5;

const at = (i: number): number => (i < 0 ? 180 : pts[Math.min(i, pts.length - 1)]!);

/** Where the wire is, at a distance `s` along it. A smooth curve through the points. */
function wireX(s: number): number {
  const f = s / SEG;
  const i = Math.floor(f);
  const t = f - i;
  const p0 = at(i - 1);
  const p1 = at(i);
  const p2 = at(i + 1);
  const p3 = at(i + 2);
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t);
}

/** Make more wire, to a little past the top of the screen. */
function extend(g: Game): void {
  const need = Math.ceil((scroll + g.h) / SEG) + 4;
  while (pts.length < need) {
    const i = pts.length;
    const s = i * SEG;
    let x = 180;
    if (s > STRAIGHT) {
      // The bend is limited by a slope. The slope times the speed is how fast the ring must move,
      // so the worst bend is always one that a thumb can follow.
      const max = (lerp(0.3, 1, level()) * SEG) / 1.3;
      let dx = clamp(lastDx * 0.5 + g.range(-1, 1) * max, -max, max);
      const prev = pts[i - 1]!;
      if (prev + dx < LO || prev + dx > HI) dx = -dx;
      x = clamp(prev + dx, LO, HI);
      lastDx = x - prev;
    }
    pts.push(x);
    if (s >= nextBead) {
      beads.push({ s, x });
      nextBead = s + Math.max(SEG * 2, speed() * BEAD_GAP);
    }
  }
}

function touch(g: Game, off: number): void {
  const y = ringY(g);
  hearts--;
  streak = 0;
  grace = 1;
  g.burst(ringX + Math.sign(off) * (ringR - 3), y, '#fff3a8', { n: 18, speed: 300, size: 3, life: 0.4, grav: 300 });
  g.flash('#ff2d55', 0.25);
  g.shake(9);
  g.haptic(50);
  g.sfx.tone({ f: 96, d: 0.32, type: 'sawtooth', v: 0.3 });
  g.sfx.tone({ f: 101, d: 0.32, type: 'square', v: 0.14 });
  g.sfx.noise({ d: 0.12, v: 0.2, f: 5000 });
  if (hearts <= 0) g.over();
}

function passBead(g: Game, bd: Bead): void {
  const y = ringY(g);
  const o = Math.abs(bd.x - ringX) / room();
  if (o >= 1) {
    // The wire was out of the ring. The bead is lost.
    g.burst(bd.x, y, 'rgba(255,255,255,0.4)', { n: 5, speed: 80, size: 3, life: 0.3, grav: 0 });
    return;
  }
  if (o <= STEADY) {
    streak++;
    g.add(2);
    g.pop(ringX, y - 34, '+2', '#ffe14a', 22);
    g.sfx.blip(Math.min(streak, 9));
    g.burst(bd.x, y, '#ffe14a', { n: 12, speed: 190, size: 4, life: 0.4, grav: 0 });
    g.haptic(12);
  } else {
    streak = 0;
    g.add(1);
    g.sfx.tone({ f: 620, d: 0.07, type: 'triangle', v: 0.22 });
    g.burst(bd.x, y, '#ffffff', { n: 6, speed: 130, size: 3, life: 0.3, grav: 0 });
    g.haptic(6);
  }
}

function wirePath(ctx: Ctx, g: Game, dx: number, dy: number): void {
  const y0 = ringY(g);
  ctx.beginPath();
  for (let y = -12; y <= g.h + 12; y += 6) {
    const x = wireX(scroll + (y0 - y)) + dx;
    if (y === -12) ctx.moveTo(x, y + dy);
    else ctx.lineTo(x, y + dy);
  }
}

/** Half of the ring. The far half goes behind the wire and the near half goes in front of it. */
function ringHalf(ctx: Ctx, y: number, near: boolean, width: number, color: string): void {
  ctx.beginPath();
  ctx.ellipse(ringX, y, ringR, ringR * 0.36, 0, near ? 0 : Math.PI, near ? Math.PI : Math.PI * 2);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

createGame({
  bg: '#0c1a2c',
  hint: 'drag',

  hintAt(g) {
    return { x: g.w / 2, y: g.h * 0.89 };
  },

  start(g) {
    pts = [];
    beads = [];
    lastDx = 0;
    nextBead = STRAIGHT + SEG;
    scroll = 0;
    heat = 0;
    ringX = 180;
    ringStep = 0;
    ringR = RINGS[0]!;
    stepFx = 0;
    hearts = MAX_LIVES;
    grace = 0;
    streak = 0;
    dragging = false;
    frozen = false;
    tickIn = 0;
    squeeze = 0;
    demoDown = false;
    demoWait = g.range(0.4, 0.6);
    demoX = 180;
    demoP = g.range(0, 6);
    extend(g);
  },

  update(g, dt) {
    squeeze = Math.max(0, squeeze - dt * 5);
    stepFx = Math.max(0, stepFx - dt * 1.8);
    grace = Math.max(0, grace - dt);
    // The wire does not move before the first touch.
    const moving = g.touched && !frozen;
    const y = ringY(g);

    if (moving) {
      heat += dt;
      scroll += speed() * dt;
      extend(g);

      let step = 0;
      while (step < STEP_AT.length - 1 && heat >= STEP_AT[step + 1]!) step++;
      if (step !== ringStep) {
        ringStep = step;
        stepFx = 1;
        g.pop(ringX, y - 44, 'Tighter', '#9fe8ff', 18);
        g.sfx.tone({ f: 760, to: 420, d: 0.18, type: 'square', v: 0.12 });
        g.haptic(18);
      }

      while (beads.length > 0 && beads[0]!.s <= scroll) passBead(g, beads.shift()!);
    }

    ringR = approach(ringR, RINGS[ringStep]!, 7, dt);
    ringX = clamp(ringX, ringR + 4, g.w - ringR - 4);
    if (!moving || grace > 0) return;

    const off = wireX(scroll) - ringX;
    const d = Math.abs(off) / room();
    if (d >= 1) {
      touch(g, off);
    } else if (d > 0.6) {
      // A tick that gets faster as the gap gets small.
      tickIn -= dt;
      if (tickIn <= 0) {
        const k = (d - 0.6) / 0.4;
        g.sfx.tone({ f: 900 + k * 900, d: 0.02, type: 'square', v: 0.05 + k * 0.07 });
        tickIn = lerp(0.16, 0.045, k);
      }
    }
  },

  draw(g, ctx) {
    const y = ringY(g);
    const wx = wireX(scroll);
    const off = wx - ringX;
    const d = clamp(Math.abs(off) / room(), 0, 1);
    const side = off < 0 ? -1 : 1;
    const hot = grace > 0 ? 1 : clamp((d - 0.45) / 0.55, 0, 1);

    // The back board. Its dots move with the wire, so the speed shows.
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#16324e', '#0a1424');
    ctx.fillRect(0, 0, g.w, g.h);
    ctx.fillStyle = 'rgba(255,255,255,0.055)';
    for (let py = (scroll % 36) - 36; py < g.h + 36; py += 36) {
      for (let px = 18; px < g.w; px += 36) ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
    }
    // The frame of the toy: two rails with bolts.
    ctx.fillStyle = '#07101d';
    ctx.fillRect(0, 0, 10, g.h);
    ctx.fillRect(g.w - 10, 0, 10, g.h);
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    ctx.fillRect(10, 0, 1.5, g.h);
    ctx.fillRect(g.w - 11.5, 0, 1.5, g.h);
    for (let py = (scroll % 72) - 72; py < g.h + 72; py += 72) {
      circle(ctx, 5, py, 2.5, '#2c4a6c');
      circle(ctx, g.w - 5, py, 2.5, '#2c4a6c');
    }
    const lamp = ctx.createRadialGradient(ringX, y, 10, ringX, y, 170);
    lamp.addColorStop(0, hot > 0.5 ? 'rgba(255,120,110,0.16)' : 'rgba(120,200,255,0.14)');
    lamp.addColorStop(1, 'rgba(120,200,255,0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, g.w, g.h);

    // The wire: a shadow on the board, a dark edge, the metal and a line of light.
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    wirePath(ctx, g, 6, 8);
    ctx.lineWidth = 8;
    ctx.strokeStyle = 'rgba(0,0,0,0.28)';
    ctx.stroke();

    const blink = grace > 0 && Math.sin(g.time * 34) > 0;
    const brass = `rgb(255,${Math.round(lerp(196, 84, hot))},${Math.round(lerp(92, 104, hot))})`;
    const brassDark = `rgb(${Math.round(lerp(150, 170, hot))},${Math.round(lerp(100, 40, hot))},${Math.round(lerp(40, 60, hot))})`;
    ctx.globalAlpha = blink ? 0.35 : 1;
    ringHalf(ctx, y + 9, true, 6, 'rgba(0,0,0,0.25)');
    ringHalf(ctx, y, false, 5, brassDark);
    ctx.globalAlpha = 1;

    wirePath(ctx, g, 0, 0);
    ctx.lineWidth = 16;
    ctx.strokeStyle = 'rgba(140,210,255,0.07)';
    ctx.stroke();
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#4c5a70';
    ctx.stroke();
    ctx.lineWidth = 4.6;
    ctx.strokeStyle = '#c3cddb';
    ctx.stroke();
    wirePath(ctx, g, -1.2, 0);
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.stroke();

    for (const bd of beads) {
      const by = y - (bd.s - scroll);
      if (by < -14) break;
      circle(ctx, bd.x, by, 11, 'rgba(255,214,90,0.22)');
      circle(ctx, bd.x, by, 6.5, '#ffd65a');
      circle(ctx, bd.x - 2, by - 2, 2, 'rgba(255,255,255,0.85)');
    }

    // The wire comes out of the dark at the top, behind the score.
    ctx.fillStyle = vgrad(ctx, 0, 150, 'rgba(22,50,78,0.92)', 'rgba(22,50,78,0)');
    ctx.fillRect(0, 0, g.w, 150);

    // The gap lights up where the wire is near the ring, and sparks jump across it.
    if (hot > 0 && grace <= 0) {
      const gx = ringX + side * (ringR - 2);
      const glow = ctx.createRadialGradient(gx, y, 1, gx, y, 30);
      glow.addColorStop(0, `rgba(255,243,168,${0.75 * hot})`);
      glow.addColorStop(1, 'rgba(255,243,168,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(gx - 30, y - 30, 60, 60);
      if (d > 0.72) {
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = `rgba(255,255,255,${(d - 0.72) / 0.28})`;
        for (let k = 0; k < 2; k++) {
          const j = Math.sin(g.time * 83 + k * 2.4) * 4;
          const sy = y + (k ? 3 : -3);
          ctx.beginPath();
          ctx.moveTo(wx + side * 3, sy);
          ctx.lineTo((wx + gx) / 2, sy + j);
          ctx.lineTo(gx, sy - j * 0.5);
          ctx.stroke();
        }
      }
    }

    // The handle of the ring, and the near half of the ring in front of the wire.
    const hx = ringX + ringR * 0.8;
    const hy = y + ringR * 0.3;
    ctx.globalAlpha = blink ? 0.35 : 1;
    line(ctx, hx, hy, hx + 30, hy + 104, 5, '#aab6c8');
    ctx.save();
    ctx.translate(hx + 30, hy + 104);
    ctx.rotate(-0.28);
    const sq = 1 - squeeze * 0.08;
    fillRR(ctx, -9 * sq, -4, 18 * sq, 62, 8, '#e8496f');
    fillRR(ctx, -9 * sq, 8, 18 * sq, 5, 2, '#b72f55');
    fillRR(ctx, -9 * sq, 20, 18 * sq, 5, 2, '#b72f55');
    fillRR(ctx, -9 * sq, 32, 18 * sq, 5, 2, '#b72f55');
    if (frozen) {
      ctx.globalAlpha = 0.5 + 0.4 * Math.sin(g.time * 6);
      ctx.beginPath();
      ctx.arc(0, 27, 24, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = blink ? 0.35 : 1;
    ringHalf(ctx, y, true, 5.5, brass);
    ctx.beginPath();
    ctx.ellipse(ringX, y - 1, ringR, ringR * 0.36, 0, Math.PI * 0.2, Math.PI * 0.55);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.stroke();
    ctx.globalAlpha = 1;

    if (stepFx > 0) {
      // The ring just got smaller: a band of light closes in on it.
      ctx.globalAlpha = stepFx;
      ctx.beginPath();
      ctx.ellipse(ringX, y, ringR + stepFx * 26, (ringR + stepFx * 26) * 0.36, 0, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#9fe8ff';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g, x) {
    dragging = true;
    frozen = false;
    anchorX = x;
    anchorRing = ringX;
    squeeze = 1;
    g.sfx.tone({ f: 480, to: 380, d: 0.04, type: 'triangle', v: 0.14 });
  },

  move(g, x) {
    // The ring moves by as much as the thumb moves. The thumb can stay low and not hide the ring.
    if (dragging) ringX = clamp(anchorRing + (x - anchorX), ringR + 4, g.w - ringR - 4);
  },

  up() {
    dragging = false;
  },

  // The feed took the thumb away. The wire waits for the next touch.
  cancel() {
    dragging = false;
    frozen = true;
  },

  demo(g, dt) {
    const y = g.h * 0.89;
    if (!demoDown) {
      demoWait -= dt;
      if (demoWait > 0) return;
      g.press(g.w / 2 + g.range(-20, 20), y);
      demoDown = true;
      demoX = ringX;
      return;
    }
    // Look a little way up the wire and follow it, with the lag and the unsteady hand of a person.
    const k = level();
    const aim = wireX(scroll + speed() * 0.09);
    const shake = Math.sin(g.time * 2.7 + demoP) * (3 + 4 * k) + Math.sin(g.time * 6.1 + demoP * 2) * (1.5 + 2.5 * k);
    demoX = approach(demoX, aim + shake, 9, dt);
    g.moveTo(anchorX + (demoX - anchorRing), y);
  },
});
