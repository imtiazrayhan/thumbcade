import { TAU, approach, circle, clamp, createGame, dist, fillRR, hsl, lerp, line, ring, star, vgrad, type Game } from '@thumbcade/kit';

/** The moth is light: it falls more slowly than a stone. */
const GRAV = 620;
/** Share of gravity on the first flight. The moth flutters, so a new player has time to hold again. */
const FIRST_FLIGHT = 0.35;
const STEP = 1 / 120;
const MIN_ROPE = 70;
const VMAX = 560;
/** Lanterns passed until the gaps, the heights and the silk are at their hardest. */
const RAMP = 28;
/** A swing always gets enough push to rise to this angle, and never rises past the second one. */
const E_PUSH = GRAV * (1 - Math.cos(1.1));
const E_CAP = GRAV * (1 - Math.cos(1.35));
/** A release between these angles on the way up is a clean one. */
const CLEAN_LO = 0.61;
const CLEAN_HI = 0.96;

interface Lantern {
  x: number;
  y: number;
  x0: number;
  y0: number;
  /** 0 hangs still, 1 bobs up and down, 2 sways from side to side. */
  sway: number;
  ph: number;
  hue: number;
  passed: boolean;
  lit: number;
}

interface Star {
  x: number;
  y: number;
  got: boolean;
}

let lanterns: Lantern[] = [];
let stars: Star[] = [];
let made = 0;
let passed = 0;
let mx = 0;
let my = 0;
let vx = 0;
let vy = 0;
/** The lantern that holds the silk, the rope length, the angle from straight down and its rate. */
let on: Lantern | null = null;
let rope = 100;
let th = 0;
let om = 0;
/** Seconds of hold on this lantern. The flame burns the silk. */
let hang = 0;
let burnt: Lantern | null = null;
let wantHold = false;
let firstThrow = true;
/** Lanterns the player has hooked from the air in this round. */
let hooks = 0;
let pending = false;
let camX = 0;
let acc = 0;
let clock = 0;
let heading = 0;
let trail: number[] = [];
let trailT = 0;
let cleans = 0;
let bokeh: Array<{ x: number; y: number; r: number; p: number }> = [];
let demoAt = 0;
let demoRel = 0.8;

const level = (): number => clamp(passed / RAMP, 0, 1);
/** After the main ramp, the game still gets a little harder for a long time. */
const late = (): number => clamp((passed - RAMP) / 60, 0, 1);
/** How far the silk can go. Long at first, so a late hold still connects. */
const reach = (): number => lerp(245, 180, level()) - 26 * late();
const burnTime = (): number => lerp(4, 2.3, level()) - 0.5 * late();
const waterY = (g: Game): number => g.h - 34;

function addLantern(g: Game): void {
  const i = made++;
  const k = clamp(i / (RAMP + 2), 0, 1);
  const prev = lanterns[lanterns.length - 1];
  const gap = i < 3 ? 168 : lerp(170, 232, k) + g.range(-12, 12);
  const x = prev ? prev.x0 + gap : 150;
  const top = Math.max(152, g.h * 0.27);
  const bottom = Math.max(top + 40, g.h * 0.42);
  const spread = i < 2 ? 0 : lerp(10, 48, k);
  let y = clamp((top + bottom) / 2 + g.range(-spread, spread), top, bottom);
  if (prev) y = clamp(y, prev.y0 - 60, prev.y0 + 60);
  const sway = i >= 10 && g.chance(lerp(0.15, 0.5, k)) ? g.int(1, 2) : 0;
  lanterns.push({ x, y, x0: x, y0: y, sway, ph: g.range(0, TAU), hue: g.pick([8, 18, 28, 38, 345]), passed: false, lit: 0 });
  // A star hangs where a good flight goes: between two lanterns and below them.
  if (prev && i >= 2 && g.chance(0.5)) {
    stars.push({ x: x - gap / 2 + g.range(-12, 12), y: Math.max(prev.y0, y) + g.range(70, 112), got: false });
  }
}

/** The lantern that a hold would connect to now: the nearest one ahead, above the moth and in reach. */
function target(g: Game): Lantern | null {
  let best: Lantern | null = null;
  let bd = reach();
  const behind = lerp(60, 20, level());
  for (const l of lanterns) {
    if (l === burnt || l.x < mx - behind || l.y > my - 10) continue;
    const d = dist(mx, my, l.x, l.y);
    // The silk is never so long that the swing would dip into the pond.
    if (d <= bd && d <= waterY(g) - 16 - l.y) {
      bd = d;
      best = l;
    }
  }
  return best;
}

function attach(g: Game, l: Lantern): void {
  const dx = mx - l.x;
  const dy = my - l.y;
  on = l;
  rope = Math.max(Math.hypot(dx, dy), MIN_ROPE);
  th = Math.atan2(dx, dy);
  // Only the speed along the arc stays. The rope takes the rest.
  om = (vx * Math.cos(th) - vy * Math.sin(th)) / rope;
  hang = 0;
  l.lit = 1;
  g.sfx.tone({ f: 620, to: 930, d: 0.08, type: 'sine', v: 0.2 });
  g.haptic(8);
}

function release(g: Game, snapped: boolean): void {
  if (!on) return;
  vx = rope * om * Math.cos(th);
  vy = -rope * om * Math.sin(th);
  const sx = mx - camX;
  if (snapped) {
    burnt = on;
    g.sfx.noise({ d: 0.12, v: 0.2, f: 2400 });
    g.sfx.tone({ f: 300, to: 160, d: 0.14, type: 'sawtooth', v: 0.12 });
    g.burst(sx, my - 20, '#ff9a4a', { n: 10, speed: 120, life: 0.35, size: 3 });
    g.pop(sx, my - 34, 'Snap', '#ffb27a', 18);
    cleans = 0;
  } else if (om > 0 && th >= CLEAN_LO && th <= CLEAN_HI) {
    // Let go on the way up, near the top of the swing: the moth gets a little more speed.
    vx *= 1.1;
    vy *= 1.1;
    cleans++;
    g.add(1);
    g.sfx.blip(Math.min(cleans + 1, 9));
    g.burst(sx, my, '#fff3b0', { n: 12, speed: 170, life: 0.4, grav: 0, size: 3 });
    g.pop(sx, my - 26, 'Clean +1', '#fff3b0', 18);
  } else {
    cleans = 0;
    g.sfx.whoosh();
  }
  on = null;
  pending = false;
  firstThrow = false;
}

function stepWorld(g: Game): void {
  clock += STEP;
  for (const l of lanterns) {
    if (l.sway === 1) l.y = l.y0 + Math.sin(clock * 1.7 + l.ph) * 16;
    else if (l.sway === 2) l.x = l.x0 + Math.sin(clock * 1.5 + l.ph) * 14;
  }

  if (on) {
    om -= (GRAV / rope) * Math.sin(th) * STEP;
    // Energy of the swing for each unit of rope. The moth beats its wings on the way forward if the swing is weak.
    const e = 0.5 * rope * om * om + GRAV * (1 - Math.cos(th));
    if (om > 0 && e < E_PUSH) om += (520 / rope) * STEP;
    else if (e > E_CAP) om *= 1 - 2 * STEP;
    th += om * STEP;
    mx = on.x + rope * Math.sin(th);
    my = on.y + rope * Math.cos(th);
    vx = rope * om * Math.cos(th);
    vy = -rope * om * Math.sin(th);
    if (pending) {
      // The first throw waits for a good moment, so the first try cannot fail.
      if (om > 0 && th >= 0.72) release(g, false);
    } else if (g.pointer.down && !firstThrow) {
      // The first lantern does not burn the silk: a new player can hold it as long as they like.
      hang += STEP;
      if (hang >= burnTime()) release(g, true);
    }
  } else {
    vy += GRAV * (hooks === 0 ? FIRST_FLIGHT : 1) * STEP;
    const sp = Math.hypot(vx, vy);
    if (sp > VMAX) {
      vx *= VMAX / sp;
      vy *= VMAX / sp;
    }
    if (my < 34 && vy < 0) vy *= 0.9;
    mx += vx * STEP;
    my += vy * STEP;
    if (wantHold) {
      const l = target(g);
      if (l) {
        attach(g, l);
        hooks++;
      }
    }
    if (my > waterY(g) + 4) {
      const sx = mx - camX;
      g.burst(sx, waterY(g), '#a9a1ff', { n: 18, speed: 210, life: 0.6, grav: 500, size: 4 });
      g.sfx.noise({ d: 0.3, v: 0.25, f: 1200 });
      g.over();
      return;
    }
  }

  for (const l of lanterns) {
    if (l.passed || l === on || mx < l.x + 24) continue;
    l.passed = true;
    passed++;
    g.add(1);
    g.sfx.tone({ f: 520 + Math.min(passed, 12) * 22, d: 0.07, type: 'triangle', v: 0.16 });
  }
  for (const s of stars) {
    if (s.got || dist(mx, my, s.x, s.y) > 26) continue;
    s.got = true;
    g.add(2);
    g.sfx.coin();
    g.haptic(12);
    g.burst(s.x - camX, s.y, '#ffd23f', { n: 12, speed: 170, life: 0.45, grav: 200, size: 4 });
    g.pop(s.x - camX, s.y - 22, '+2', '#ffd23f', 20);
  }
}

function treeLine(ctx: CanvasRenderingContext2D, g: Game, base: number, par: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(0, g.h);
  for (let sx = 0; sx <= g.w; sx += 8) {
    const wx = sx + camX * par;
    ctx.lineTo(sx, base + Math.sin(wx * 0.011) * 22 + Math.sin(wx * 0.027 + 1) * 10 - Math.abs(Math.sin(wx * 0.06)) * 9);
  }
  ctx.lineTo(g.w, g.h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawLantern(ctx: CanvasRenderingContext2D, x: number, l: Lantern): void {
  const y = l.y;
  line(ctx, x + (l.x0 - l.x) * 0.6, -10, x, y - 50, 1.5, 'rgba(255,255,255,0.24)');
  const glow = ctx.createRadialGradient(x, y - 26, 4, x, y - 26, 62);
  glow.addColorStop(0, hsl(l.hue, 95, 66, 0.4 + l.lit * 0.3));
  glow.addColorStop(1, hsl(l.hue, 95, 66, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(x - 64, y - 90, 128, 128);
  fillRR(ctx, x - 8, y - 52, 16, 7, 2, '#241530');
  ctx.beginPath();
  ctx.ellipse(x, y - 26, 17, 21, 0, 0, TAU);
  ctx.fillStyle = vgrad(ctx, y - 47, y - 5, hsl(l.hue, 92, 64), hsl(l.hue - 8, 86, 46));
  ctx.fill();
  ctx.strokeStyle = 'rgba(110,30,10,0.3)';
  ctx.lineWidth = 1.2;
  for (const rx of [6, 12]) {
    ctx.beginPath();
    ctx.ellipse(x, y - 26, rx, 21, 0, 0, TAU);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(x, y - 24, 7, 12, 0, 0, TAU);
  ctx.fillStyle = `rgba(255,246,205,${0.5 + l.lit * 0.4})`;
  ctx.fill();
  fillRR(ctx, x - 7, y - 8, 14, 6, 2, '#241530');
  circle(ctx, x, y, 3, '#ffe9b0');
}

function wing(ctx: CanvasRenderingContext2D, s: number): void {
  ctx.beginPath();
  ctx.moveTo(5, 0);
  ctx.quadraticCurveTo(15, -12 * s, 9, -22 * s);
  ctx.quadraticCurveTo(-4, -26 * s, -7, -12 * s);
  ctx.quadraticCurveTo(-8, -4 * s, -3, 0);
  ctx.closePath();
  ctx.fillStyle = '#efe6ff';
  ctx.fill();
  ctx.strokeStyle = 'rgba(70,45,110,0.4)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // The small back wing.
  ctx.beginPath();
  ctx.moveTo(-2, 0);
  ctx.quadraticCurveTo(-10, -4 * s, -15, -13 * s);
  ctx.quadraticCurveTo(-19, -5 * s, -10, 0);
  ctx.closePath();
  ctx.fillStyle = '#d9c9f7';
  ctx.fill();
  circle(ctx, 4, -14 * s, 3, '#b79be6');
}

function drawMoth(ctx: CanvasRenderingContext2D, x: number, y: number, ang: number, flap: number): void {
  const halo = ctx.createRadialGradient(x, y, 2, x, y, 40);
  halo.addColorStop(0, 'rgba(255,244,214,0.3)');
  halo.addColorStop(1, 'rgba(255,244,214,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(x - 40, y - 40, 80, 80);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.scale(1.35, 1.35);
  const s = 0.5 + 0.5 * Math.abs(Math.sin(flap));
  wing(ctx, s);
  ctx.scale(1, -1);
  wing(ctx, s);
  ctx.scale(1, -1);
  // Feelers, body and head.
  ctx.strokeStyle = '#fff1cf';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(11, -2);
  ctx.quadraticCurveTo(17, -5, 19, -10);
  ctx.moveTo(11, 2);
  ctx.quadraticCurveTo(17, 5, 19, 10);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, 0, 10, 5, 0, 0, TAU);
  ctx.fillStyle = '#fff1cf';
  ctx.fill();
  line(ctx, -3, -4, -3, 4, 1.5, 'rgba(150,100,60,0.5)');
  line(ctx, -7, -3, -7, 3, 1.5, 'rgba(150,100,60,0.5)');
  circle(ctx, 10, 0, 4.5, '#ffe2a8');
  circle(ctx, 12, -2.2, 1.2, '#3a2540');
  circle(ctx, 12, 2.2, 1.2, '#3a2540');
  ctx.restore();
}

createGame({
  bg: '#1b1446',
  hint: 'hold',
  space: true,

  start(g) {
    lanterns = [];
    stars = [];
    made = 0;
    passed = 0;
    burnt = null;
    wantHold = false;
    firstThrow = true;
    hooks = 0;
    pending = false;
    acc = 0;
    clock = 0;
    heading = 0;
    trail = [];
    trailT = 0;
    cleans = 0;
    while (made < 5) addLantern(g);
    // The moth hangs on the first lantern and swings. It cannot fall before the first touch.
    on = lanterns[0]!;
    rope = 128;
    th = -0.9;
    om = 0;
    hang = 0;
    mx = on.x + rope * Math.sin(th);
    my = on.y + rope * Math.cos(th);
    vx = 0;
    vy = 0;
    camX = on.x - 150;
    bokeh = [];
    for (let i = 0; i < 16; i++) bokeh.push({ x: g.range(0, 400), y: g.range(0.1, 0.8), r: g.range(1.2, 3), p: g.range(0, TAU) });
    demoAt = g.range(0.4, 0.7);
    demoRel = g.range(0.66, 0.92);
  },

  update(g, dt) {
    acc += dt;
    while (acc >= STEP) {
      acc -= STEP;
      stepWorld(g);
      if (g.state !== 'playing') return;
    }
    const last = lanterns[lanterns.length - 1]!;
    if (last.x0 < camX + g.w + 320) addLantern(g);
    if (lanterns.length > 9 && lanterns[0]!.x0 < camX - 260 && lanterns[0] !== on) lanterns.shift();
    if (stars.length > 0 && stars[0]!.x < camX - 100) stars.shift();
    for (const l of lanterns) l.lit = Math.max(l === on ? 0.6 : 0, l.lit - dt * 2);

    // On a lantern the camera rests on the lantern. In flight it follows the moth.
    const want = Math.min(on ? on.x - 150 : mx - 150, mx - 30);
    camX = approach(camX, want, 5, dt);
    // On the silk the moth looks along the swing. In flight it looks where it goes.
    heading = approach(heading, on ? clamp(-th, -1.1, 1.1) : clamp(Math.atan2(vy, Math.abs(vx) + 70), -1, 1), 12, dt);
    trailT -= dt;
    if (trailT <= 0) {
      trailT = 0.035;
      trail.push(mx, my);
      if (trail.length > 28) trail.splice(0, 2);
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#1b1446', '#4b2358');
    ctx.fillRect(0, 0, g.w, g.h);
    // A big moon low over the trees.
    const wy = waterY(g);
    const mnY = wy - 150;
    const moon = ctx.createRadialGradient(250, mnY, 10, 250, mnY, 190);
    moon.addColorStop(0, 'rgba(255,214,190,0.32)');
    moon.addColorStop(1, 'rgba(255,214,190,0)');
    ctx.fillStyle = moon;
    ctx.fillRect(0, 0, g.w, g.h);
    circle(ctx, 250, mnY, 46, '#f6cfc0');
    circle(ctx, 236, mnY - 14, 9, 'rgba(120,70,90,0.1)');
    circle(ctx, 266, mnY + 12, 13, 'rgba(120,70,90,0.08)');
    for (const b of bokeh) {
      const x = ((((b.x - camX * 0.25) % 400) + 400) % 400) - 20;
      ctx.globalAlpha = 0.25 + 0.25 * Math.sin(clock * 1.3 + b.p);
      circle(ctx, x, b.y * g.h, b.r, '#ffe9b0');
    }
    ctx.globalAlpha = 1;
    treeLine(ctx, g, wy - 96, 0.15, '#2a1a52');
    treeLine(ctx, g, wy - 52, 0.4, '#201243');

    // The pond. The lanterns throw their light on it.
    ctx.fillStyle = vgrad(ctx, wy, g.h, '#1a0f3a', '#0b0620');
    ctx.fillRect(0, wy, g.w, g.h - wy);
    for (const l of lanterns) {
      const x = l.x - camX;
      if (x < -30 || x > g.w + 30) continue;
      ctx.fillStyle = hsl(l.hue, 90, 62, 0.22);
      for (let j = 0; j < 3; j++) {
        ctx.beginPath();
        ctx.ellipse(x + Math.sin(clock * 2 + j * 2 + l.ph) * 3, wy + 8 + j * 9, 13 - j * 3, 2.2, 0, 0, TAU);
        ctx.fill();
      }
    }
    ctx.strokeStyle = 'rgba(190,175,255,0.4)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let sx = 0; sx <= g.w; sx += 10) {
      const y = wy + Math.sin((sx + camX) * 0.05 + clock * 2) * 1.8;
      if (sx === 0) ctx.moveTo(sx, y);
      else ctx.lineTo(sx, y);
    }
    ctx.stroke();

    const aim = on ? null : target(g);
    for (const l of lanterns) {
      const x = l.x - camX;
      if (x < -70 || x > g.w + 70) continue;
      drawLantern(ctx, x, l);
      if (l === aim) {
        // A hold will connect to this one.
        ctx.setLineDash([7, 6]);
        ctx.lineDashOffset = -clock * 30;
        ring(ctx, x, l.y - 26, 30 + Math.sin(clock * 8) * 2, 2.5, '#fff');
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      }
    }

    for (const s of stars) {
      if (s.got) continue;
      const x = s.x - camX;
      if (x < -20 || x > g.w + 20) continue;
      circle(ctx, x, s.y, 16, 'rgba(255,210,63,0.16)');
      star(ctx, x, s.y, 10 + Math.sin(clock * 5 + s.x) * 1.2, 5, 0.5, clock * 0.8);
      ctx.fillStyle = '#ffd23f';
      ctx.fill();
    }

    const sx = mx - camX;
    if (aim) {
      ctx.globalAlpha = 0.3;
      ctx.setLineDash([3, 7]);
      line(ctx, sx, my, aim.x - camX, aim.y, 2, '#fff');
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    if (on) {
      // The silk. It glows orange and shakes when the flame is near.
      const f = g.pointer.down ? clamp(hang / burnTime(), 0, 1) : 0;
      const hot = clamp((f - 0.5) / 0.5, 0, 1);
      const ax = on.x - camX;
      const jx = hot > 0 ? Math.sin(clock * 70) * hot * 1.6 : 0;
      line(ctx, ax, on.y, sx + jx, my, 1.8 + hot, hot > 0 ? hsl(lerp(45, 14, hot), 100, 68) : 'rgba(255,255,255,0.9)');
      if (hot > 0) {
        const p = clamp(f * 1.02, 0, 1);
        circle(ctx, lerp(ax, sx, p), lerp(on.y, my, p), 3 + Math.sin(clock * 40), '#ffb347');
      }
    }

    for (let i = 0; i + 1 < trail.length; i += 2) {
      ctx.globalAlpha = (i / trail.length) * 0.35;
      circle(ctx, trail[i]! - camX, trail[i + 1]!, 1.2 + (i / trail.length) * 2, '#fff3d0');
    }
    ctx.globalAlpha = 1;
    drawMoth(ctx, sx, my, heading, clock * (on ? 9 : 30));
  },

  down(g) {
    wantHold = true;
    // A hold on a lantern keeps the moth on it. A hold in the air waits for a lantern to come in reach.
    if (on) pending = false;
    if (on || !target(g)) g.sfx.tick();
  },

  up(g) {
    wantHold = false;
    if (!on) return;
    if (firstThrow && !(om > 0 && th >= CLEAN_LO)) pending = true;
    else release(g, false);
  },

  cancel() {
    // The feed paused the game during a hold. The moth stays on its lantern until the next release.
    wantHold = false;
  },

  demo(g, dt) {
    demoAt -= dt;
    if (on) {
      if (!g.pointer.down) {
        if (demoAt <= 0 && !pending) {
          g.press(g.w / 2, g.h * 0.8);
          demoRel = g.range(0.66, 0.9);
        }
        return;
      }
      // Let go on the way up. If the silk is nearly gone, any forward moment will do.
      const hot = hang > burnTime() * 0.82;
      if (om > 0 && (th >= demoRel || (hot && th > 0.25))) {
        g.release();
        const k = level();
        demoAt = g.range(0.14, 0.36) + (g.chance(0.012 + 0.1 * k * k) ? g.range(0.22, 0.5) : 0);
      }
      return;
    }
    if (!g.pointer.down && demoAt <= 0 && target(g)) {
      g.press(g.w / 2, g.h * 0.8);
      // Most releases are clean. Some are early and flat, some are late and high.
      demoRel = g.chance(0.6) ? g.range(0.64, 0.94) : g.chance(0.5) ? g.range(0.4, 0.6) : g.range(0.97, 1.06);
    }
  },
});
