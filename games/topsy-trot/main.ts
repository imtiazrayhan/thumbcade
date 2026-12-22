import { TAU, circle, clamp, createGame, lerp, line, star, vgrad, type Game } from '@thumbcade/kit';

/** Screen x of the piglet. The world moves, the piglet does not. */
const PX = 92;
/** Radius of the piglet as drawn, and the smaller radius that can touch a thorn. */
const R = 17;
const RC = 12;
/** Seconds to cross the tunnel. It is the same on every screen, so the game is too. */
const T_FLIP = 0.3;
/** Width of one thorn. */
const SP_W = 24;
/** Where the grass is: the sky and the score are above this line. */
const SURF = 98;
/** A flip this short before a thorn is a close one. */
const CLOSE = 0.24;

const THORN = 0;
const BURR = 1;
const STAR = 2;

interface Ob {
  kind: number;
  /** Left edge. For a star, the middle. */
  x: number;
  w: number;
  /** 0 is the floor, 1 is the ceiling. */
  side: number;
  passed: boolean;
  close: boolean;
  /** The demo player lets this star go. */
  skip: boolean;
}

let obs: Ob[] = [];
/** The side the piglet stands on, or flies to. */
let side = 0;
/** Seconds since the flip started. Below zero, the piglet is on its feet. */
let flipT = -1;
/** A tap in the air waits this long for the landing. */
let buffer = 0;
let squash = 0;
let scroll = 0;
/** Seconds since the first touch. The speed comes from this. */
let heat = 0;
let begun = false;
let spawnX = 0;
/** The side where the player probably is after the last thorn. */
let expect = 0;
let lastStar = false;
let groups = 0;
let passes = 0;
let trot = 0;
// Layout. The tunnel is taller on a tall screen, and everything in it grows with it.
let H = 165;
let D = 135;
let thornH = 40;
let burrR = 28;
let floorY = 330;
let ceilY = 165;
// Demo player.
let demoLead = 0.3;
let demoWait = 0;

const hash = (n: number): number => {
  const s = Math.sin(n * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
};

const level = (): number => clamp(heat / 60, 0, 1);
const speed = (): number => 175 + 255 * Math.pow(level(), 0.85) + Math.max(0, heat - 60) * 1.2;

function layout(g: Game): void {
  H = lerp(165, 236, clamp((g.h - 480) / 320, 0, 1));
  D = H - 2 * R;
  thornH = H * 0.24;
  burrR = H * 0.17;
  const mid = Math.max(g.h * 0.52, SURF + 62 + H / 2);
  ceilY = mid - H / 2;
  floorY = mid + H / 2;
}

/** Height over the floor, `t` seconds into a flip to side `to`. */
function altFor(to: number, t: number): number {
  if (t < 0) return to === 1 ? D : 0;
  const p = Math.min(1, (t / T_FLIP) * (t / T_FLIP));
  return to === 1 ? p * D : (1 - p) * D;
}

/** True if the piglet at height `y` touches a thorn or a burr, with the world moved `shift` to the left. */
function hits(y: number, shift: number): boolean {
  for (const o of obs) {
    if (o.kind === STAR) continue;
    const ox = o.x - shift;
    if (ox > PX + 30 || ox + o.w < PX - 30) continue;
    if (o.kind === BURR) {
      if (Math.hypot(ox + o.w / 2 - PX, R + y - H / 2) < (o.w / 2) * 0.86 + RC) return true;
      continue;
    }
    const alt = o.side === 0 ? y : D - y;
    if (alt > thornH) continue;
    // Five points on the rim of the piglet that faces the thorns.
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.5;
      const rel = PX + RC * Math.sin(a) - ox;
      if (rel < 0 || rel > o.w) continue;
      const m = rel % SP_W;
      const tall = thornH * (1 - Math.abs(m - SP_W / 2) / (SP_W / 2));
      if (R + alt - RC * Math.cos(a) < tall - 2) return true;
    }
  }
  return false;
}

/** Seconds until the piglet hits something, with or without a flip now. For the demo player. */
function firstHit(flipNow: boolean, horizon: number): number {
  const v = speed();
  let s = side;
  let ft = flipT;
  if (flipNow) {
    s = 1 - s;
    ft = 0;
  }
  for (let t = 0; t <= horizon; t += 1 / 60) {
    if (hits(altFor(s, ft), v * t)) return t;
    if (ft >= 0) {
      ft += 1 / 60;
      if (ft >= T_FLIP) ft = -1;
    }
  }
  return Infinity;
}

function thorn(x: number, s: number, n: number): Ob {
  return { kind: THORN, x, w: n * SP_W, side: s, passed: false, close: false, skip: false };
}

function spawnPattern(g: Game): void {
  const k = level();
  const v = speed();
  let x = spawnX;
  if (!begun) {
    // Before the first touch there are only stars, on the ceiling. Nothing can hurt.
    obs.push({ kind: STAR, x, w: 0, side: 1, passed: false, close: false, skip: false });
    spawnX = x + v * 0.85;
    return;
  }
  const count = (): number => 1 + (g.chance(0.25 + 0.45 * k) ? 1 : 0) + (k > 0.35 && g.chance(0.25) ? 1 : 0);
  const rest = v * lerp(1.0, 0.46, k);
  const gap = v * lerp(0.45, 0.14, k) + 10;

  if (groups >= 2 && !lastStar && g.chance(0.3)) {
    // A star on the other side. Often a thorn waits behind it on that side, so the way back must be quick.
    const s = 1 - expect;
    x += v * 0.25;
    obs.push({ kind: STAR, x, w: 0, side: s, passed: false, close: false, skip: g.chance(0.15) });
    lastStar = true;
    if (g.chance(0.6)) {
      x += v * lerp(0.62, 0.42, k);
      const t = thorn(x, s, 1 + (g.chance(k * 0.5) ? 1 : 0));
      obs.push(t);
      x += t.w;
    }
    spawnX = x + rest;
    return;
  }
  lastStar = false;
  groups++;

  // Most thorns grow where the player is, so they force a flip.
  const s = g.chance(0.75) ? expect : 1 - expect;
  const r = g.rnd();
  if (groups <= 2) {
    const t = thorn(x, s, 1);
    obs.push(t);
    x += t.w;
    expect = 1 - s;
  } else if (k > 0.3 && r < 0.2) {
    // A burr in the middle of the tunnel, with thorns behind it. The flip must come before the burr.
    x += v * 0.25;
    obs.push({ kind: BURR, x, w: burrR * 2, side: 0, passed: false, close: false, skip: false });
    x += burrR * 2 + v * 0.06;
    const t = thorn(x, s, count());
    obs.push(t);
    x += t.w;
    expect = 1 - s;
  } else if (k > 0.45 && r < 0.3 + 0.2 * k) {
    // Three groups, on one side and the other in turn.
    for (let i = 0; i < 3; i++) {
      const t = thorn(x, i % 2 ? 1 - s : s, i === 1 ? 1 : count());
      obs.push(t);
      x += t.w + (i < 2 ? gap : 0);
    }
    expect = 1 - s;
  } else if (k > 0.1 && r < 0.5 + 0.45 * k) {
    // Two groups: a flip, and a flip back at once.
    const a = thorn(x, s, count());
    obs.push(a);
    x += a.w + gap;
    const b = thorn(x, 1 - s, count());
    obs.push(b);
    x += b.w;
    expect = s;
  } else {
    const t = thorn(x, s, count());
    obs.push(t);
    x += t.w;
    expect = 1 - s;
  }
  spawnX = x + rest;
}

function flip(g: Game): void {
  // A flip just before the next thorn on this side is a close one. The point comes when the thorn is passed.
  const v = speed();
  for (const o of obs) {
    if (o.kind !== THORN || o.side !== side) continue;
    const lead = (o.x - (PX + RC)) / v;
    if (lead <= 0) continue;
    if (lead < CLOSE) o.close = true;
    break;
  }
  side = 1 - side;
  flipT = 0;
  buffer = 0;
  g.sfx.tone({ f: side ? 300 : 560, to: side ? 560 : 300, d: 0.13, type: 'triangle', v: 0.2 });
  g.haptic(8);
}

function tri(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineTo(x3, y3);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string | CanvasGradient, rot = 0): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

/** Calls `fn` for each item of a layer that scrolls at `factor` times the speed of the world. */
function layer(factor: number, spacing: number, fn: (i: number, x: number) => void): void {
  const off = scroll * factor;
  const i0 = Math.floor(off / spacing) - 1;
  const n = Math.ceil(360 / spacing) + 3;
  for (let i = i0; i < i0 + n; i++) fn(i, i * spacing - off + hash(i * 1.7) * spacing * 0.6);
}

function drawPiglet(g: Game, ctx: CanvasRenderingContext2D, x: number, y: number, alt: number): void {
  const air = flipT >= 0;
  // On the ceiling the piglet is upside down. In the air it rolls over.
  const turn = Math.cos((alt / D) * Math.PI);
  const sy = (turn < 0 ? -1 : 1) * Math.max(0.22, Math.abs(turn));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale((R / 15) * (1 + squash * 0.22), (R / 15) * sy * (1 - squash * 0.26));
  ctx.translate(0, squash * 4);
  // Tail.
  ctx.strokeStyle = '#ff7fa8';
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(-18, -3, 4, 0.4, TAU * 0.86);
  ctx.stroke();
  // Legs. They trot in two pairs.
  for (let i = 0; i < 4; i++) {
    const lx = -9 + i * 6.3;
    const sw = air ? 0 : Math.sin(trot + (i % 2) * Math.PI) * 3.2;
    const lift = air ? 4 : Math.max(0, Math.cos(trot + (i % 2) * Math.PI)) * 2.5;
    line(ctx, lx, 9, lx + sw, 15.2 - lift, 4.2, i % 2 ? '#f0719b' : '#ff8fb3');
    circle(ctx, lx + sw, 15.4 - lift, 2.3, '#b9456f');
  }
  // Body, ears, snout and eye.
  tri(ctx, -5, -11, -1, -21, 4, -12, '#f0719b');
  circle(ctx, 0, 0, 15, vgrad(ctx, -15, 15, '#ffb3cc', '#ff8fb3'));
  tri(ctx, 2, -12, 9, -21, 12, -9, '#ff8fb3');
  tri(ctx, 5, -12, 9, -18, 10.5, -10.5, '#ffd0de');
  ellipse(ctx, 13.5, 2.5, 6.5, 5.6, '#ff7fa8');
  circle(ctx, 12, 2.5, 1.3, '#a83a64');
  circle(ctx, 15.6, 2.5, 1.3, '#a83a64');
  circle(ctx, 6, -4.5, 2.8, '#2a1420');
  circle(ctx, 6.9, -5.4, 1, '#fff');
  ellipse(ctx, 2, 4.5, 4, 2.4, 'rgba(255,80,130,0.35)');
  ctx.restore();
}

function drawThorns(ctx: CanvasRenderingContext2D, o: Ob): void {
  const base = o.side === 0 ? floorY : ceilY;
  const dir = o.side === 0 ? -1 : 1;
  for (let i = 0; i < o.w / SP_W; i++) {
    const bx = o.x + i * SP_W;
    const mx = bx + SP_W / 2;
    tri(ctx, bx, base, bx + SP_W, base, mx, base + dir * thornH, '#6a2a6e');
    tri(ctx, bx, base, mx, base, mx, base + dir * thornH, '#9a4aa0');
    tri(ctx, mx - 3.5, base + dir * (thornH - 11), mx + 3.5, base + dir * (thornH - 11), mx, base + dir * thornH, '#ffd9f2');
  }
  ellipse(ctx, o.x + o.w / 2, base, o.w / 2 + 5, 5, '#4e1d52');
}

createGame({
  bg: '#5c2f1e',
  // The score is on a light sky with white clouds, so it is dark.
  hudColor: '#17324d',
  hint: 'tap',
  space: true,

  hintAt(g) {
    layout(g);
    return { x: g.w * 0.68, y: Math.min(g.h - 44, floorY + (g.h - floorY) * 0.5) };
  },

  start(g) {
    layout(g);
    obs = [];
    side = 0;
    flipT = -1;
    buffer = 0;
    squash = 0;
    scroll = 0;
    heat = 0;
    begun = false;
    spawnX = 250;
    expect = 0;
    lastStar = false;
    groups = 0;
    passes = 0;
    trot = 0;
    demoLead = 0.3;
    demoWait = 0.9;
    // The first stars are there from the first frame.
    while (spawnX < 400) spawnPattern(g);
  },

  resize: layout,

  update(g, dt) {
    layout(g);
    const v = speed();
    if (begun) heat += dt;
    scroll += v * dt;
    trot += dt * (9 + v * 0.03);
    squash = Math.max(0, squash - dt * 6);
    buffer -= dt;
    if (flipT >= 0) {
      flipT += dt;
      if (flipT >= T_FLIP) {
        flipT = -1;
        squash = 1;
        g.sfx.tone({ f: 150, to: 90, d: 0.07, type: 'sine', v: 0.22 });
        g.burst(PX, side === 0 ? floorY - 2 : ceilY + 2, '#d9c7a0', { n: 5, speed: 70, life: 0.3, size: 3, grav: side === 0 ? 120 : -120 });
        if (buffer > 0) flip(g);
      }
    }

    for (const o of obs) o.x -= v * dt;
    spawnX -= v * dt;
    while (spawnX < 400) spawnPattern(g);

    const alt = altFor(side, flipT);
    for (const o of obs) {
      if (o.passed) continue;
      if (o.kind === STAR) {
        if (Math.hypot(o.x - PX, (o.side === 1 ? D : 0) - alt) < 26) {
          o.passed = true;
          g.add(2);
          g.sfx.coin();
          g.haptic(12);
          const sy = floorY - R - (o.side === 1 ? D : 0);
          g.burst(PX + 6, sy, '#ffe14a', { n: 10, speed: 160, life: 0.4, size: 4, grav: 0 });
          g.pop(PX + 34, sy + (o.side === 1 ? 26 : -26), '+2', '#ffe14a', 20);
        }
      } else if (o.x + o.w < PX - RC) {
        o.passed = true;
        passes++;
        g.add(1);
        g.sfx.blip(passes % 8);
        if (o.close) {
          g.add(1);
          g.pop(PX + 40, floorY - H / 2, '+1 Close', '#fff', 18);
          g.sfx.tone({ f: 1320, d: 0.09, type: 'square', v: 0.1, at: 0.05 });
        }
      }
    }
    obs = obs.filter((o) => o.x + o.w > -70 && !(o.kind === STAR && (o.passed || o.x < -30)));

    if (hits(alt, 0)) {
      g.burst(PX, floorY - R - alt, '#ff8fb3', { n: 20, speed: 240, life: 0.7, size: 5, grav: 300 });
      g.flash('#fff', 0.3);
      g.over();
    }
  },

  draw(g, ctx) {
    layout(g);
    const t = g.time;

    // Above ground: the sky, clouds, hills and grass. The score is here.
    ctx.fillStyle = vgrad(ctx, 0, SURF, '#2a7fd0', '#8fd0fa');
    ctx.fillRect(0, 0, g.w, SURF);
    layer(0.05, 170, (i, x) => {
      const cy = 26 + hash(i * 3.1) * 34;
      ellipse(ctx, x, cy, 30, 9, 'rgba(255,255,255,0.4)');
      ellipse(ctx, x + 16, cy - 7, 18, 9, 'rgba(255,255,255,0.4)');
    });
    layer(0.14, 140, (i, x) => ellipse(ctx, x, SURF + 6, 86, 20 + hash(i * 5.3) * 14, '#8ecf6a'));

    // The earth, above and below the tunnel.
    ctx.fillStyle = vgrad(ctx, SURF, ceilY, '#b96a3e', '#9a5230');
    ctx.fillRect(0, SURF, g.w, ceilY - SURF);
    ctx.fillStyle = vgrad(ctx, floorY, g.h, '#93502f', '#55291a');
    ctx.fillRect(0, floorY, g.w, g.h - floorY);
    for (let y = floorY + 46; y < g.h; y += 58) {
      ctx.fillStyle = 'rgba(40,16,8,0.16)';
      ctx.fillRect(0, y, g.w, 16);
    }
    layer(1, 64, (i, x) => {
      // Stones in the earth.
      const above = ceilY - SURF - 26;
      if (above > 6) ellipse(ctx, x, SURF + 16 + hash(i * 2.9) * above, 5 + hash(i * 7.7) * 6, 4 + hash(i * 4.1) * 3, 'rgba(70,32,16,0.35)');
      const below = g.h - floorY - 30;
      ellipse(ctx, x + 22, floorY + 22 + hash(i * 6.1) * below, 6 + hash(i * 1.3) * 9, 4 + hash(i * 8.3) * 5, 'rgba(30,12,6,0.3)');
      ellipse(ctx, x - 14, floorY + 22 + hash(i * 9.7) * below, 4, 3, 'rgba(255,220,180,0.12)');
    });
    layer(1, 410, (i, x) => {
      // Now and then something old lies deep in the earth: a bone or a gem.
      const by = floorY + 44 + hash(i * 5.5) * Math.max(0, g.h - floorY - 80);
      if (i % 2) {
        line(ctx, x - 13, by, x + 13, by + 5, 5, 'rgba(255,236,210,0.5)');
        for (const e of [-1, 1]) {
          circle(ctx, x + e * 14, by + (e > 0 ? 5 : 0) - 3, 4, 'rgba(255,236,210,0.5)');
          circle(ctx, x + e * 14, by + (e > 0 ? 5 : 0) + 3, 4, 'rgba(255,236,210,0.5)');
        }
      } else {
        ctx.beginPath();
        ctx.moveTo(x, by - 11);
        ctx.lineTo(x + 9, by - 2);
        ctx.lineTo(x, by + 11);
        ctx.lineTo(x - 9, by - 2);
        ctx.closePath();
        ctx.fillStyle = 'rgba(120,235,255,0.55)';
        ctx.fill();
        tri(ctx, x, by - 11, x + 9, by - 2, x, by - 2, 'rgba(220,250,255,0.5)');
      }
    });
    ctx.fillStyle = '#6fbf4a';
    ctx.fillRect(0, SURF - 4, g.w, 9);
    layer(1, 13, (i, x) => tri(ctx, x - 4, SURF - 2, x + 4, SURF - 2, x + (hash(i * 3.3) - 0.5) * 8, SURF - 9 - hash(i * 2.2) * 8, i % 3 ? '#6fbf4a' : '#8fd65e'));

    // The tunnel, with roots and mushrooms on the far wall.
    ctx.fillStyle = vgrad(ctx, ceilY, floorY, '#164a4c', '#0e2b33');
    ctx.fillRect(0, ceilY, g.w, H);
    layer(0.5, 92, (i, x) => {
      ctx.strokeStyle = 'rgba(8,24,28,0.55)';
      ctx.lineWidth = 5 + hash(i * 4.4) * 5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, ceilY);
      ctx.quadraticCurveTo(x + (hash(i * 6.6) - 0.5) * 60, ceilY + H * 0.5, x + (hash(i * 2.6) - 0.5) * 40, ceilY + H * (0.6 + hash(i * 3.9) * 0.4));
      ctx.stroke();
      if (i % 2 === 0) {
        const mx = x + 40;
        const glow = 0.5 + Math.sin(t * 2 + i) * 0.2;
        circle(ctx, mx, floorY - 16, 16, `rgba(120,255,220,${glow * 0.12})`);
        line(ctx, mx, floorY, mx, floorY - 12, 3, 'rgba(160,240,220,0.5)');
        ellipse(ctx, mx, floorY - 14, 8, 5, `rgba(120,255,220,${glow * 0.7})`);
      }
    });
    layer(1.5, 120, (i, x) => {
      const ly = ceilY + 20 + hash(i * 5.9) * (H - 40);
      line(ctx, x, ly, x + 22, ly, 2, 'rgba(255,255,255,0.08)');
    });
    // The edges of the tunnel: hanging roots above, pebbles and tufts below.
    ctx.fillStyle = '#7a3d22';
    ctx.fillRect(0, ceilY - 6, g.w, 6);
    ctx.fillStyle = '#a65b33';
    ctx.fillRect(0, floorY, g.w, 6);
    layer(1, 34, (i, x) => {
      const len = 6 + hash(i * 3.7) * 16;
      line(ctx, x, ceilY, x + Math.sin(t * 2 + i) * 1.5, ceilY + len, 2.5, '#7a3d22');
      tri(ctx, x + 12, floorY + 1, x + 20, floorY + 1, x + 16 + (hash(i * 8.8) - 0.5) * 5, floorY - 5 - hash(i * 1.9) * 5, '#3f8f5a');
    });

    for (const o of obs) {
      if (o.x > g.w + 40) continue;
      if (o.kind === THORN) {
        drawThorns(ctx, o);
      } else if (o.kind === BURR) {
        const bx = o.x + o.w / 2;
        const by = ceilY + H / 2 + Math.sin(t * 3 + o.x * 0.01) * 2;
        line(ctx, bx, ceilY, bx, by, 2, '#7a3d22');
        star(ctx, bx, by, burrR, 11, 0.62, t * 0.8);
        ctx.fillStyle = '#6a2a6e';
        ctx.fill();
        circle(ctx, bx, by, burrR * 0.5, '#9a4aa0');
        circle(ctx, bx - burrR * 0.14, by - burrR * 0.14, burrR * 0.2, 'rgba(255,217,242,0.5)');
      } else if (!o.passed) {
        const sy = floorY - R - (o.side === 1 ? D : 0) + Math.sin(t * 5 + o.x * 0.02) * 2;
        circle(ctx, o.x, sy, 17, 'rgba(255,225,74,0.2)');
        star(ctx, o.x, sy, 11.5, 5, 0.5, -Math.PI / 2 + Math.sin(t * 2) * 0.2);
        ctx.fillStyle = '#ffe14a';
        ctx.fill();
        circle(ctx, o.x - 2.5, sy - 3, 2.2, 'rgba(255,255,255,0.8)');
      }
    }

    const alt = altFor(side, flipT);
    if (g.state !== 'over') drawPiglet(g, ctx, PX, floorY - R - alt, alt);
  },

  down(g) {
    if (!begun) {
      // The thorns start now, with room before the first one.
      begun = true;
      obs = obs.filter((o) => o.x < 380);
      spawnX = Math.max(spawnX, 520);
      expect = 1 - side;
    }
    if (flipT < 0) flip(g);
    else buffer = 0.12;
  },

  demo(g, dt) {
    const tap = (): void => {
      g.press(g.w * 0.68, g.h * 0.85);
      g.release();
      // The lead time for the next thorn. Now and then it is too short, more often at high speed.
      const k = level();
      demoLead = g.chance(0.012 + 0.1 * k * k) ? g.range(0.07, 0.13) : g.range(0.2, 0.4);
    };
    if (!begun) {
      demoWait -= dt;
      if (demoWait <= 0) tap();
      return;
    }
    if (flipT >= 0) return;
    const stay = firstHit(false, 0.9);
    const go = firstHit(true, 0.9);
    if (stay < demoLead) {
      // A thorn comes on this side. Flip when the landing is clear, or at the last moment.
      if (go > stay + 0.2 || stay < 0.17) tap();
      return;
    }
    // A star on the other side: go for it if the flip is safe.
    const v = speed();
    for (const o of obs) {
      if (o.kind !== STAR || o.passed || o.skip || o.side === side) continue;
      const lead = (o.x - PX) / v;
      if (lead > 0.3 && lead < 0.42 && go > 0.62) tap();
      break;
    }
  },
});
