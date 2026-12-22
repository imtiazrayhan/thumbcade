import { TAU, circle, clamp, createGame, dist, ease, lerp, line, lives, ring, vgrad, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** Targets until the sway, the size and the clock are at their hardest. */
const RAMP = 20;
const FLY_TIME = 0.12;
const STUCK_TIME = 0.55;
const MOVE_TIME = 0.4;
/** Ring sizes as a share of the target radius. */
const BULL = 0.24;
const INNER = 0.58;

const AIM = 0;
const FLY = 1;
const STUCK = 2;
const MOVE = 3;

interface Wave {
  f: number;
  p: number;
  a: number;
}

let hearts = MAX_LIVES;
/** Targets that are done, hit or not. */
let done = 0;
let bulls = 0;
let phase = AIM;
let phaseT = 0;
let tx = 0;
let ty = 0;
let R = 60;
let oldX = 0;
let oldY = 0;
let oldR = 0;
let timeMax = 5;
let timeLeft = 5;
let swayT = 0;
let amp = 40;
let wavesX: Wave[] = [];
let wavesY: Wave[] = [];
/** The gust pushes the crosshair away. A spring brings it back. */
let gx = 0;
let gy = 0;
let gvx = 0;
let gvy = 0;
let gustAt = -1;
let gustT = 0;
let gustDX = 1;
let gustDY = 0;
let shotX = 0;
let shotY = 0;
let hitKind = 0;
let swingT = 9;
let swingDir = 1;
let stars: Array<{ x: number; y: number; s: number; p: number }> = [];
let trail: number[] = [];
let demoWait = 0;
let demoLag = 0.1;
let demoSkill = 0.8;
let demoFire = -1;

const level = (): number => clamp(done / RAMP, 0, 1);
const bowX = (g: Game): number => g.w / 2;
const bowY = (g: Game): number => g.h - 58;

/** Where the crosshair is at sway time `t`. */
function cross(g: Game, t = swayT): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const w of wavesX) x += Math.sin(w.f * t + w.p) * w.a;
  for (const w of wavesY) y += Math.sin(w.f * t + w.p) * w.a;
  return {
    x: clamp(tx + x * amp + gx, 12, g.w - 12),
    y: clamp(ty + y * amp * 0.85 + gy, 24, g.h - 140),
  };
}

function waves(g: Game, f: number): Wave[] {
  return [
    { f: f * g.range(0.9, 1.1), p: g.range(0, TAU), a: 0.6 },
    { f: f * g.range(1.5, 1.9), p: g.range(0, TAU), a: 0.4 },
    { f: f * g.range(2.6, 3.2), p: g.range(0, TAU), a: 0.25 },
  ];
}

function nextTarget(g: Game, first: boolean): void {
  const k = level();
  oldX = tx;
  oldY = ty;
  oldR = first ? 0 : R;
  R = first ? 64 : lerp(60, 36, k) * g.range(0.94, 1.06);
  const yMin = 146 + R;
  const yMax = Math.max(yMin + 8, g.h * 0.6 - R * 0.3);
  if (first) {
    tx = g.w / 2;
    ty = lerp(yMin, yMax, 0.45);
  } else {
    for (let i = 0; i < 8; i++) {
      tx = g.range(R + 26, g.w - R - 26);
      ty = g.range(yMin, yMax);
      if (dist(tx, ty, oldX, oldY) > 70) break;
    }
  }
  // The first sway stays inside the target: a first shot cannot miss.
  amp = first ? 44 : lerp(50, 92, k);
  const f = first ? 0.9 : lerp(1.05, 2.25, k);
  wavesX = waves(g, f);
  wavesY = waves(g, f * 1.13);
  timeMax = first ? 6 : lerp(5, 2.5, k);
  timeLeft = timeMax;
  gustAt = !first && done >= 7 && g.chance(lerp(0.3, 0.65, k)) ? g.range(0.5, timeMax * 0.55) : -1;
  gx = 0;
  gy = 0;
  gvx = 0;
  gvy = 0;
  trail = [];
  demoWait = first ? g.range(1.0, 1.4) : g.range(0.35, 0.8);
  demoLag = g.range(0.08, 0.16);
  demoSkill = g.range(0.5, 1.0);
  demoFire = -1;
}

function lose(g: Game): void {
  bulls = 0;
  hearts--;
  g.flash('#ff2d55', 0.18);
  g.shake(6);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function land(g: Game): void {
  const d = dist(shotX, shotY, tx, ty);
  hitKind = d <= R * BULL ? 3 : d <= R * INNER ? 2 : d <= R ? 1 : 0;
  phase = STUCK;
  phaseT = 0;
  if (hitKind === 0) {
    g.pop(shotX, shotY - 18, 'Miss', '#ff9db0', 20);
    g.burst(shotX, shotY, '#aab6e8', { n: 6, speed: 90, life: 0.3, grav: 0, size: 3 });
    lose(g);
    return;
  }
  swingT = 0;
  swingDir = shotX >= tx ? 1 : -1;
  g.sfx.thud();
  g.haptic(hitKind === 3 ? 20 : 10);
  g.add(hitKind);
  if (hitKind === 3) {
    bulls++;
    g.sfx.blip(Math.min(bulls - 1, 9));
    g.pop(shotX, shotY - 26, 'Bull +3', '#ffd23f', 24);
    g.burst(shotX, shotY, '#ffd23f', { n: 18, speed: 210, life: 0.45, grav: 240, size: 4 });
    if (bulls % 3 === 0) {
      g.add(1);
      g.sfx.good();
      g.pop(tx, ty - R - 30, 'Streak +1', '#fff', 20);
    }
  } else {
    bulls = 0;
    g.sfx.tone({ f: hitKind === 2 ? 520 : 390, d: 0.09, type: 'triangle', v: 0.2 });
    g.pop(shotX, shotY - 22, `+${hitKind}`, '#fff', 22);
    g.burst(shotX, shotY, hitKind === 2 ? '#ff8a73' : '#f4ead2', { n: 9, speed: 150, life: 0.35, grav: 240, size: 3 });
  }
}

function hill(ctx: CanvasRenderingContext2D, g: Game, y: number, a: number, f: number, p: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(0, g.h);
  for (let x = 0; x <= g.w; x += 12) ctx.lineTo(x, y + Math.sin(x * f + p) * a + Math.sin(x * f * 2.3 + p * 2) * a * 0.35);
  ctx.lineTo(g.w, g.h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawBack(g: Game, ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = vgrad(ctx, 0, g.h, '#18204f', '#3b2c5f');
  ctx.fillRect(0, 0, g.w, g.h);
  const glow = ctx.createRadialGradient(300, 150, 6, 300, 150, 150);
  glow.addColorStop(0, 'rgba(255,236,190,0.28)');
  glow.addColorStop(1, 'rgba(255,236,190,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, g.w, g.h);
  circle(ctx, 300, 150, 17, '#ffeec6');
  circle(ctx, 293, 145, 4, 'rgba(0,0,0,0.06)');
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + 0.3 * Math.sin(g.time * 1.7 + s.p);
    circle(ctx, s.x, s.y * g.h, s.s, '#fff');
  }
  ctx.globalAlpha = 1;
  hill(ctx, g, g.h * 0.69, 24, 0.013, 1.2, '#2b2657');
  hill(ctx, g, g.h * 0.78, 18, 0.021, 4, '#211d47');
  ctx.fillStyle = vgrad(ctx, g.h - 86, g.h, '#191638', '#0e0c24');
  ctx.fillRect(0, g.h - 86, g.w, 86);
}

function drawTarget(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, sway: number): void {
  if (r < 2) return;
  const cx = x + sway;
  // Two cords go up past the top of the screen.
  line(ctx, cx - r * 0.5, y - r * 0.8, x - r * 0.34, -10, 2, 'rgba(255,255,255,0.22)');
  line(ctx, cx + r * 0.5, y - r * 0.8, x + r * 0.34, -10, 2, 'rgba(255,255,255,0.22)');
  circle(ctx, cx + 3, y + 6, r + 5, 'rgba(0,0,0,0.28)');
  circle(ctx, cx, y, r + 5, '#a97a3e');
  // Straw rim.
  ctx.strokeStyle = 'rgba(70,40,10,0.35)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < 28; i++) {
    const a = (i / 28) * TAU;
    ctx.moveTo(cx + Math.cos(a) * (r + 0.5), y + Math.sin(a) * (r + 0.5));
    ctx.lineTo(cx + Math.cos(a + 0.12) * (r + 5), y + Math.sin(a + 0.12) * (r + 5));
  }
  ctx.stroke();
  circle(ctx, cx, y, r, '#f4ead2');
  ring(ctx, cx, y, r * 0.8, 1.5, 'rgba(60,40,30,0.18)');
  circle(ctx, cx, y, r * INNER, '#ef5d50');
  ring(ctx, cx, y, r * INNER, 2, 'rgba(70,20,20,0.45)');
  ring(ctx, cx, y, r * (INNER + BULL) * 0.5, 1.2, 'rgba(70,20,20,0.25)');
  circle(ctx, cx, y, r * BULL, '#ffd23f');
  ring(ctx, cx, y, r * BULL, 2, 'rgba(90,60,0,0.55)');
  circle(ctx, cx - r * 0.3, y - r * 0.34, r * 0.5, 'rgba(255,255,255,0.07)');
}

/** An arrow from the tail to the tip. */
function arrow(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, head: boolean): void {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  line(ctx, x1, y1, x2, y2, 3, '#e9d9b8');
  // Feathers at the tail.
  ctx.fillStyle = '#5fd1c4';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 + ca * 11, y1 + sa * 11);
    ctx.lineTo(x1 - ca * 3 - sa * 6 * side, y1 - sa * 3 + ca * 6 * side);
    ctx.closePath();
    ctx.fill();
  }
  if (!head) return;
  ctx.fillStyle = '#cfd6e6';
  ctx.beginPath();
  ctx.moveTo(x2 + ca * 9, y2 + sa * 9);
  ctx.lineTo(x2 - sa * 5, y2 + ca * 5);
  ctx.lineTo(x2 + sa * 5, y2 - ca * 5);
  ctx.closePath();
  ctx.fill();
}

function drawBow(g: Game, ctx: CanvasRenderingContext2D, aimX: number, aimY: number, drawn: boolean): void {
  const bx = bowX(g);
  const by = bowY(g);
  const pull = drawn ? 20 : 0;
  ctx.save();
  ctx.translate(bx, by);
  ctx.rotate(Math.atan2(aimY - by, aimX - bx));
  line(ctx, 2, -46, -pull, 0, 1.5, 'rgba(255,255,255,0.7)');
  line(ctx, 2, 46, -pull, 0, 1.5, 'rgba(255,255,255,0.7)');
  ctx.beginPath();
  ctx.moveTo(2, -46);
  ctx.quadraticCurveTo(34, 0, 2, 46);
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#3b2412';
  ctx.stroke();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#c98f52';
  ctx.stroke();
  line(ctx, 17, -9, 17, 9, 8, '#7a4a2a');
  if (drawn) arrow(ctx, -pull, 0, -pull + 54, 0, true);
  ctx.restore();
}

createGame({
  bg: '#161a3a',
  hint: 'tap',
  space: true,

  hintAt(g) {
    return { x: g.w * 0.74, y: g.h * 0.76 };
  },

  start(g) {
    hearts = MAX_LIVES;
    done = 0;
    bulls = 0;
    swayT = 0;
    swingT = 9;
    gustT = 0;
    hitKind = 0;
    tx = g.w / 2;
    ty = g.h * 0.4;
    stars = [];
    for (let i = 0; i < 26; i++) stars.push({ x: g.range(0, g.w), y: g.range(0.02, 0.62), s: g.range(0.7, 1.6), p: g.range(0, TAU) });
    nextTarget(g, true);
    phase = AIM;
    phaseT = 0;
  },

  update(g, dt) {
    phaseT += dt;
    swingT += dt;
    gustT -= dt;
    if (phase === AIM || phase === MOVE) {
      swayT += dt;
      gvx += (-16 * gx - 3.2 * gvx) * dt;
      gvy += (-16 * gy - 3.2 * gvy) * dt;
      gx += gvx * dt;
      gy += gvy * dt;
      const c = cross(g);
      trail.push(c.x, c.y);
      if (trail.length > 20) trail.splice(0, 2);
    }
    if (phase === AIM) {
      // The clock of the first target waits for the first touch.
      if (g.touched) timeLeft -= dt;
      if (gustAt >= 0 && phaseT >= gustAt) {
        gustAt = -1;
        gustT = 0.8;
        const a = g.range(0, TAU);
        gustDX = Math.cos(a);
        gustDY = Math.sin(a) * 0.6;
        const push = lerp(210, 300, level());
        gvx += gustDX * push;
        gvy += gustDY * push;
        g.sfx.whoosh();
      }
      if (timeLeft <= 0) {
        g.pop(tx, ty, 'Too slow', '#ff9db0', 22);
        done++;
        lose(g);
        if (g.state !== 'playing') return;
        nextTarget(g, false);
        phase = MOVE;
        phaseT = 0;
      }
    } else if (phase === FLY) {
      if (phaseT >= FLY_TIME) land(g);
    } else if (phase === STUCK) {
      if (phaseT >= STUCK_TIME) {
        done++;
        nextTarget(g, false);
        phase = MOVE;
        phaseT = 0;
      }
    } else if (phaseT >= MOVE_TIME) {
      phase = AIM;
      phaseT = 0;
    }
  },

  draw(g, ctx) {
    drawBack(g, ctx);

    if (gustT > 0) {
      const p = 1 - gustT / 0.8;
      ctx.lineCap = 'round';
      for (let i = 0; i < 7; i++) {
        const sx = ((i * 97 + 40) % 320) + 20 + gustDX * (p - 0.5) * 240;
        const sy = 150 + ((i * 61) % (g.h * 0.45)) + gustDY * (p - 0.5) * 240;
        ctx.globalAlpha = Math.sin(p * Math.PI) * 0.45;
        line(ctx, sx, sy, sx + gustDX * 46, sy + gustDY * 46, 2.5, '#fff');
      }
      ctx.globalAlpha = 1;
    }

    const sway = Math.sin(swingT * 11) * 7 * Math.exp(-swingT * 3.5) * swingDir;
    if (phase === MOVE) {
      const p = phaseT / MOVE_TIME;
      drawTarget(ctx, oldX, oldY, oldR * (1 - ease.outCubic(clamp(p / 0.45, 0, 1))), 0);
      drawTarget(ctx, tx, ty, R * ease.outBack(clamp((p - 0.25) / 0.75, 0, 1)), 0);
    } else {
      drawTarget(ctx, tx, ty, R, sway);
    }

    if (phase === AIM) {
      const frac = clamp(timeLeft / timeMax, 0, 1);
      const low = frac < 0.3;
      ring(ctx, tx + sway, ty, R + 12, 4, 'rgba(255,255,255,0.12)');
      ctx.beginPath();
      ctx.arc(tx + sway, ty, R + 12, -Math.PI / 2 + (1 - frac) * TAU, -Math.PI / 2 + TAU);
      ctx.lineWidth = low ? 5 + Math.sin(g.time * 24) : 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = low ? '#ff8f5a' : '#fff';
      ctx.stroke();
    }

    const c = cross(g);
    const bx = bowX(g);
    const by = bowY(g);
    if (phase === STUCK) {
      const dx = bx - shotX;
      const dy = by - shotY;
      const d = Math.hypot(dx, dy) || 1;
      if (hitKind > 0) {
        // The arrow stays in the target and moves with it.
        circle(ctx, shotX + sway, shotY, 3, 'rgba(40,20,10,0.6)');
        arrow(ctx, shotX + sway + (dx / d) * 30, shotY + (dy / d) * 30, shotX + sway, shotY, false);
      } else {
        // A miss flies on into the night.
        const p = clamp(phaseT / 0.3, 0, 1);
        ctx.globalAlpha = 1 - p;
        const len = 24 * (1 - p * 0.7);
        arrow(ctx, shotX + (dx / d) * len, shotY + (dy / d) * len - p * 14, shotX, shotY - p * 14, true);
        ctx.globalAlpha = 1;
      }
    } else if (phase === FLY) {
      const p = ease.outCubic(clamp(phaseT / FLY_TIME, 0, 1));
      const hx = lerp(bx, shotX, p);
      const hy = lerp(by, shotY, p);
      const dx = bx - shotX;
      const dy = by - shotY;
      const d = Math.hypot(dx, dy) || 1;
      const len = lerp(54, 30, p);
      ctx.globalAlpha = 0.35;
      line(ctx, bx, by, hx, hy, 2, '#fff');
      ctx.globalAlpha = 1;
      arrow(ctx, hx + (dx / d) * len, hy + (dy / d) * len, hx, hy, true);
    }

    drawBow(g, ctx, phase === FLY || phase === STUCK ? shotX : c.x, phase === FLY || phase === STUCK ? shotY : c.y, phase === AIM || phase === MOVE);

    if (phase === AIM || phase === MOVE) {
      const a = phase === MOVE ? clamp(phaseT / MOVE_TIME, 0, 1) * 0.6 : 1;
      for (let i = 0; i + 1 < trail.length; i += 2) {
        ctx.globalAlpha = a * (i / trail.length) * 0.3;
        circle(ctx, trail[i]!, trail[i + 1]!, 2.5, '#fff');
      }
      ctx.globalAlpha = a;
      ring(ctx, c.x, c.y, 14, 5.5, 'rgba(10,10,30,0.55)');
      ring(ctx, c.x, c.y, 14, 2.5, '#fff');
      for (let i = 0; i < 4; i++) {
        const ca = Math.cos((i * TAU) / 4);
        const sa = Math.sin((i * TAU) / 4);
        line(ctx, c.x + ca * 9, c.y + sa * 9, c.x + ca * 21, c.y + sa * 21, 5.5, 'rgba(10,10,30,0.55)');
        line(ctx, c.x + ca * 9, c.y + sa * 9, c.x + ca * 21, c.y + sa * 21, 2.5, '#fff');
      }
      circle(ctx, c.x, c.y, 3.5, 'rgba(10,10,30,0.6)');
      circle(ctx, c.x, c.y, 2.2, '#ffd23f');
      ctx.globalAlpha = 1;
    }

    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g) {
    if (phase !== AIM) {
      g.sfx.tick();
      return;
    }
    const c = cross(g);
    shotX = c.x;
    shotY = c.y;
    phase = FLY;
    phaseT = 0;
    g.sfx.tone({ f: 240, to: 130, d: 0.09, type: 'triangle', v: 0.22 });
    g.sfx.noise({ d: 0.1, v: 0.12, f: 3200 });
    g.haptic(8);
  },

  demo(g, dt) {
    if (phase !== AIM) return;
    if (demoFire >= 0) {
      demoFire -= dt;
      if (demoFire <= 0) {
        demoFire = -1;
        g.press(g.w / 2, g.h * 0.8);
        g.release();
      }
      return;
    }
    if (phaseT < demoWait) return;
    // It decides on what it sees now, and the arrow leaves a moment later: the drift in that moment is its error.
    const c = cross(g);
    const d = dist(c.x, c.y, tx, ty);
    const frac = timeLeft / timeMax;
    const want = frac < 0.1 ? R * 1.3 : frac < 0.32 ? R * 0.8 : R * INNER * demoSkill;
    if (d < want) demoFire = demoLag;
  },
});
