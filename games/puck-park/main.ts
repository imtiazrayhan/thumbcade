import { TAU, circle, clamp, createGame, dist, ease, fillRR, lerp, line, lives, ring, vgrad, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** Inner edges of the side cushions, and the far end of the board. */
const BL = 34;
const BR = 326;
const TOP = 132;
const PUCK_R = 15;
const PEG_R = 10;
const MAX_PULL = 126;
const MIN_PULL = 14;
/** The puck loses this much speed each second. */
const FRICTION = 520;
const STEP = 1 / 120;
const BOUNCE = 0.8;
/** Score at which the ring is smallest and moves most. */
const RAMP = 34;
/** Zones of the ring, as a share of its radius. */
const BULL = 0.3;
const INNER = 0.62;

const READY = 0;
const SLIDE = 1;
const FALL = 2;
const RESULT = 3;

interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface Peg {
  x: number;
  y: number;
  fx: number;
}

let hearts = MAX_LIVES;
/** Shots that are finished. */
let shots = 0;
let phase = READY;
let phaseT = 0;
const puck: Body = { x: 0, y: 0, vx: 0, vy: 0 };
const ghost: Body = { x: 0, y: 0, vx: 0, vy: 0 };
let pegs: Peg[] = [];
let rx0 = 180;
let ry = 300;
let rr = 44;
let ringAmp = 0;
let ringSpeed = 1;
let ringT = 0;
let ringPulse = 0;
let lastKind = 0;
let side = 1;
let aiming = false;
let moved = false;
let downX = 0;
let downY = 0;
let ax = 0;
let ay = 0;
let pullX = 0;
let pullY = 0;
let acc = 0;
/** The new puck slides in from the near end: 0 to 1. */
let inT = 1;
let slideSound = 0;
let floorY = 600;
/** True after the puck fell off the far end, until the next puck comes. */
let gone = false;
let demoStage = 0;
let demoT = 0;
let demoDur = 0.6;
let demoPX = 0;
let demoPY = 0;

const level = (g: Game): number => clamp(g.score / RAMP, 0, 1);
const startY = (g: Game): number => g.h - 150;
/** A full pull sends the puck a little past the far end. */
const reach = (g: Game): number => (startY(g) - TOP) * 1.12;
const ringX = (): number => rx0 + Math.sin(ringT * ringSpeed) * ringAmp;
const armed = (): boolean => Math.hypot(pullX, pullY) >= MIN_PULL && pullY > 6;
/** How much the ghost helps: all of it for three shots, then it fades out. */
const help = (): number => (shots < 3 ? 1 : shots === 3 ? 0.55 : shots === 4 ? 0.25 : 0);

/** The distance the puck travels grows in a straight line with the pull. */
function launch(g: Game, b: Body, qx: number, qy: number): void {
  const len = Math.hypot(qx, qy) || 1;
  const v = Math.sqrt(2 * FRICTION * clamp(len / MAX_PULL, 0, 1) * reach(g));
  b.vx = (-qx / len) * v;
  b.vy = (-qy / len) * v;
}

/**
 * One step of the puck. With `g`, it is the real puck and makes sounds.
 * Returns 0 while the puck moves, 1 when it stops, 2 when it leaves the far end.
 */
function stepBody(b: Body, g: Game | null): number {
  const sp = Math.hypot(b.vx, b.vy);
  if (sp < 4) {
    b.vx = 0;
    b.vy = 0;
    return 1;
  }
  const ns = Math.max(0, sp - FRICTION * STEP);
  b.vx *= ns / sp;
  b.vy *= ns / sp;
  b.x += b.vx * STEP;
  b.y += b.vy * STEP;
  let wall = false;
  if (b.x < BL + PUCK_R) {
    b.x = BL + PUCK_R;
    if (b.vx < 0) {
      b.vx *= -BOUNCE;
      wall = true;
    }
  } else if (b.x > BR - PUCK_R) {
    b.x = BR - PUCK_R;
    if (b.vx > 0) {
      b.vx *= -BOUNCE;
      wall = true;
    }
  }
  if (b.y > floorY - PUCK_R) {
    b.y = floorY - PUCK_R;
    if (b.vy > 0) {
      b.vy *= -BOUNCE;
      wall = true;
    }
  }
  if (wall && g && sp > 40) {
    g.sfx.tone({ f: 170, to: 110, d: 0.07, type: 'triangle', v: clamp(sp / 900, 0.08, 0.3) });
    g.haptic(8);
    g.burst(b.x, b.y, '#f3d9b0', { n: 4, speed: 70, life: 0.25, grav: 0, size: 3 });
  }
  for (const p of pegs) {
    const dx = b.x - p.x;
    const dy = b.y - p.y;
    const d = Math.hypot(dx, dy);
    const min = PUCK_R + PEG_R;
    if (d >= min || d === 0) continue;
    const nx = dx / d;
    const ny = dy / d;
    b.x = p.x + nx * min;
    b.y = p.y + ny * min;
    const vn = b.vx * nx + b.vy * ny;
    if (vn >= 0) continue;
    b.vx -= (1 + BOUNCE) * vn * nx;
    b.vy -= (1 + BOUNCE) * vn * ny;
    if (g) {
      p.fx = 1;
      g.sfx.tone({ f: 520, to: 380, d: 0.06, type: 'square', v: clamp(sp / 1400, 0.05, 0.16) });
      g.haptic(8);
    }
  }
  return b.y < TOP ? 2 : 0;
}

/** Where a pull would send the puck. Returns the same codes as `stepBody`. */
function predict(g: Game, qx: number, qy: number, out: Body): number {
  out.x = g.w / 2;
  out.y = startY(g);
  launch(g, out, qx, qy);
  for (let i = 0; i < 900; i++) {
    const r = stepBody(out, null);
    if (r) return r;
  }
  return 1;
}

function newRing(g: Game): void {
  const k = level(g);
  const sy = startY(g);
  rr = shots === 0 ? 46 : lerp(44, 26, k);
  const yMin = TOP + rr + 12;
  const yMax = Math.max(yMin + 6, sy - Math.max(96, rr + 60));
  if (shots === 0) {
    // The first ring is straight ahead, at a middle distance.
    rx0 = g.w / 2;
    ry = lerp(yMin, yMax, 0.5);
  } else {
    side = -side;
    const old = ry;
    rx0 = g.w / 2 + side * g.range(16, (BR - BL) / 2 - rr - 8);
    for (let i = 0; i < 8; i++) {
      ry = g.range(yMin, yMax);
      if (Math.abs(ry - old) > (yMax - yMin) * 0.22) break;
    }
  }
  ringAmp = g.score >= 10 ? Math.max(0, Math.min(lerp(14, 40, k), rx0 - BL - rr - 4, BR - rr - 4 - rx0)) : 0;
  ringSpeed = lerp(1.1, 1.9, k);
  ringT = g.range(0, TAU);

  pegs = [];
  const want = g.score < 6 ? 0 : g.score < 16 ? 1 : g.score < 26 ? g.int(1, 2) : g.int(2, 3);
  const dx = rx0 - g.w / 2;
  const dy = ry - sy;
  const len = Math.hypot(dx, dy) || 1;
  for (let i = 0; i < 12 && pegs.length < want; i++) {
    // Next to the straight line from the puck to the ring, never on it.
    const t = g.range(0.28, 0.78);
    const off = (g.chance(0.5) ? 1 : -1) * (PUCK_R + PEG_R + g.range(8, 46));
    const x = clamp(g.w / 2 + dx * t + (-dy / len) * off, BL + PEG_R + 6, BR - PEG_R - 6);
    const y = sy + dy * t + (dx / len) * off;
    if (y < TOP + 20 || dist(x, y, g.w / 2, sy) < 74) continue;
    if (dist(x, y, rx0, ry) < rr + ringAmp + PEG_R + PUCK_R + 4) continue;
    if (pegs.some((p) => dist(x, y, p.x, p.y) < 44)) continue;
    pegs.push({ x, y, fx: 0 });
  }
}

function resetPuck(g: Game): void {
  puck.x = g.w / 2;
  puck.y = startY(g);
  puck.vx = 0;
  puck.vy = 0;
  aiming = false;
  gone = false;
  pullX = 0;
  pullY = 0;
  acc = 0;
  demoStage = 0;
  demoT = g.range(0.45, 0.8);
}

function miss(g: Game, word: string, x: number, y: number): void {
  lastKind = 0;
  hearts--;
  g.pop(x, y, word, '#ffb3c0', 20);
  g.flash('#ff2d55', 0.18);
  g.shake(6);
  g.haptic(40);
  phase = RESULT;
  phaseT = 0;
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function settle(g: Game): void {
  const x = ringX();
  const d = dist(puck.x, puck.y, x, ry);
  const kind = d <= rr * BULL ? 3 : d <= rr * INNER ? 2 : d <= rr ? 1 : 0;
  if (kind === 0) {
    miss(g, 'Miss', puck.x, puck.y - 30);
    return;
  }
  lastKind = kind;
  phase = RESULT;
  phaseT = 0;
  ringPulse = 1;
  g.add(kind);
  g.haptic(kind === 3 ? 22 : 12);
  if (kind === 3) {
    g.sfx.good();
    g.pop(puck.x, puck.y - 34, 'Perfect +3', '#ffd23f', 24);
    g.burst(puck.x, puck.y, '#ffd23f', { n: 20, speed: 200, life: 0.5, grav: 0, size: 4 });
  } else {
    g.sfx.blip(kind === 2 ? 4 : 1);
    g.pop(puck.x, puck.y - 32, `+${kind}`, '#fff', 22);
    g.burst(puck.x, puck.y, kind === 2 ? '#7ff0dc' : '#ffffff', { n: 10, speed: 140, life: 0.4, grav: 0, size: 3 });
  }
}

function setPull(x: number, y: number): void {
  let dx = x - ax;
  let dy = y - ay;
  const d = Math.hypot(dx, dy);
  if (d > MAX_PULL) {
    dx *= MAX_PULL / d;
    dy *= MAX_PULL / d;
  }
  pullX = dx;
  pullY = dy;
}

function drawBoard(g: Game, ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = vgrad(ctx, 0, g.h, '#1a2740', '#0f1726');
  ctx.fillRect(0, 0, g.w, g.h);
  // The drop past the far end.
  ctx.fillStyle = vgrad(ctx, TOP - 34, TOP, 'rgba(0,0,0,0)', 'rgba(0,0,0,0.5)');
  ctx.fillRect(BL - 14, TOP - 34, BR - BL + 28, 34);

  ctx.fillStyle = vgrad(ctx, TOP, g.h, '#e3b376', '#bd864a');
  ctx.fillRect(BL, TOP, BR - BL, g.h - TOP);
  for (let x = BL + 73; x < BR; x += 73) line(ctx, x, TOP, x, g.h, 1.5, 'rgba(95,55,20,0.16)');
  for (let y = TOP + 40; y < g.h; y += 120) {
    line(ctx, BL + 73 * ((y / 40) % 3), y, BL + 73 * ((y / 40) % 3) + 73, y, 1.5, 'rgba(95,55,20,0.12)');
  }
  // The far edge has no cushion: a pale line, then nothing.
  line(ctx, BL, TOP + 1.5, BR, TOP + 1.5, 3, 'rgba(255,240,210,0.7)');

  // Cushions at the two sides and at the near end.
  for (const x of [BL - 14, BR]) {
    ctx.fillStyle = '#5c3419';
    ctx.fillRect(x, TOP, 14, g.h - TOP);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fillRect(x + (x < 100 ? 9 : 2), TOP, 3, g.h - TOP);
  }
  ctx.fillStyle = '#5c3419';
  ctx.fillRect(BL - 14, floorY, BR - BL + 28, g.h - floorY);
  // Marks each 50 units from the puck, to judge the distance.
  const sy = startY(g);
  for (let y = sy - 50; y > TOP + 8; y -= 50) {
    line(ctx, BL + 2, y, BL + 10, y, 2, 'rgba(95,55,20,0.4)');
    line(ctx, BR - 10, y, BR - 2, y, 2, 'rgba(95,55,20,0.4)');
  }
  line(ctx, BL + 4, sy + 30, BR - 4, sy + 30, 2, 'rgba(95,55,20,0.28)');
  ring(ctx, g.w / 2, sy, PUCK_R + 5, 1.5, 'rgba(95,55,20,0.22)');
}

function drawRing(g: Game, ctx: CanvasRenderingContext2D): void {
  const x = ringX();
  if (ringAmp > 0) {
    // A short track shows that this ring moves.
    line(ctx, rx0 - ringAmp, ry, rx0 + ringAmp, ry, 2, 'rgba(95,55,20,0.25)');
  }
  circle(ctx, x, ry, rr, 'rgba(255,255,255,0.3)');
  ring(ctx, x, ry, rr - 1.5, 3, '#fff');
  circle(ctx, x, ry, rr * INNER, 'rgba(22,160,145,0.6)');
  ring(ctx, x, ry, rr * INNER, 1.5, 'rgba(10,80,75,0.6)');
  circle(ctx, x, ry, rr * BULL, '#ffd23f');
  ring(ctx, x, ry, rr * BULL, 1.5, 'rgba(110,70,0,0.6)');
  if (ringPulse > 0) {
    ctx.globalAlpha = ringPulse;
    ring(ctx, x, ry, rr + (1 - ringPulse) * 26, 4, lastKind === 3 ? '#ffd23f' : '#fff');
    ctx.globalAlpha = 1;
  }
}

function drawPuck(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  const r = PUCK_R * s;
  circle(ctx, x + 2, y + 4, r, 'rgba(0,0,0,0.3)');
  circle(ctx, x, y, r, '#c2314f');
  circle(ctx, x, y - 1.5, r - 1.5, '#ea4f6c');
  circle(ctx, x, y - 1.5, r * 0.55, '#d63d5b');
  // A pale arc of light on the rim. The puck must not look like a small target.
  ctx.beginPath();
  ctx.arc(x, y - 1.5, r - 4.5, Math.PI * 1.05, Math.PI * 1.6);
  ctx.lineWidth = 2.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.stroke();
}

createGame({
  bg: '#141d30',
  hint: 'aim',

  hintAt(g) {
    return { x: g.w / 2, y: startY(g) };
  },

  start(g) {
    hearts = MAX_LIVES;
    shots = 0;
    phase = READY;
    phaseT = 0;
    side = g.chance(0.5) ? 1 : -1;
    floorY = g.h - 10;
    ringPulse = 0;
    lastKind = 0;
    inT = 1;
    slideSound = 0;
    resetPuck(g);
    newRing(g);
  },

  resize(g) {
    floorY = g.h - 10;
    if (phase === READY && !aiming) puck.y = startY(g);
  },

  update(g, dt) {
    ringT += dt;
    ringPulse = Math.max(0, ringPulse - dt * 2.2);
    inT = Math.min(1, inT + dt * 4);
    for (const p of pegs) p.fx = Math.max(0, p.fx - dt * 4);

    if (phase === SLIDE) {
      acc += dt;
      while (acc >= STEP && phase === SLIDE) {
        acc -= STEP;
        const r = stepBody(puck, g);
        if (r === 2) {
          phase = FALL;
          phaseT = 0;
          g.sfx.tone({ f: 300, to: 70, d: 0.4, type: 'sine', v: 0.2 });
        } else if (r === 1) {
          g.sfx.tone({ f: 120, to: 90, d: 0.05, type: 'sine', v: 0.12 });
          settle(g);
        }
      }
      slideSound -= dt;
      const sp = Math.hypot(puck.vx, puck.vy);
      if (phase === SLIDE && slideSound <= 0 && sp > 30) {
        slideSound = 0.07;
        g.sfx.noise({ d: 0.08, v: 0.02 + 0.07 * clamp(sp / 700, 0, 1), f: 700 + 1900 * clamp(sp / 700, 0, 1) });
      }
    } else if (phase === FALL) {
      phaseT += dt;
      puck.y += puck.vy * dt * 0.5;
      puck.x += puck.vx * dt * 0.5;
      if (phaseT >= 0.45) {
        gone = true;
        g.sfx.thud();
        miss(g, 'Too far', clamp(puck.x, 70, g.w - 70), TOP + 26);
      }
    } else if (phase === RESULT) {
      phaseT += dt;
      if (phaseT >= 0.8) {
        shots++;
        phase = READY;
        phaseT = 0;
        inT = 0;
        resetPuck(g);
        newRing(g);
      }
    }
  },

  draw(g, ctx) {
    drawBoard(g, ctx);
    drawRing(g, ctx);

    for (const p of pegs) {
      circle(ctx, p.x + 2, p.y + 3, PEG_R, 'rgba(0,0,0,0.3)');
      circle(ctx, p.x, p.y, PEG_R + p.fx * 3, '#2c3a4e');
      ring(ctx, p.x, p.y, PEG_R - 2.5, 2, p.fx > 0 ? '#fff' : '#7f93ad');
      line(ctx, p.x - 3, p.y, p.x + 3, p.y, 2, '#7f93ad');
      line(ctx, p.x, p.y - 3, p.x, p.y + 3, 2, '#7f93ad');
    }

    const sy = startY(g);
    const live = aiming && armed();
    if (aiming) {
      const len = Math.hypot(pullX, pullY);
      const p = clamp(len / MAX_PULL, 0, 1);
      if (live) {
        const ux = -pullX / len;
        const uy = -pullY / len;
        const h = help();
        const code = h > 0 ? predict(g, pullX, pullY, ghost) : 0;
        // The direction, as dots. Its length grows with the power.
        const reachDots = 34 + p * 150;
        for (let d = PUCK_R + 10; d < reachDots; d += 13) {
          ctx.globalAlpha = 0.85 * (1 - (d / reachDots) * 0.6);
          circle(ctx, puck.x + ux * d, puck.y + uy * d, 2.6, '#fff');
        }
        ctx.globalAlpha = 1;
        if (h > 0 && code === 1) {
          // The ghost: where the puck would stop.
          ctx.globalAlpha = h * 0.9;
          ctx.setLineDash([5, 5]);
          ring(ctx, ghost.x, ghost.y, PUCK_R, 2.5, '#fff');
          ctx.setLineDash([]);
          circle(ctx, ghost.x, ghost.y, 3, '#fff');
          ctx.globalAlpha = 1;
        } else if (h > 0 && code === 2) {
          ctx.globalAlpha = h * 0.9;
          line(ctx, ghost.x - 8, TOP - 14, ghost.x + 8, TOP + 2, 3.5, '#ff5a7a');
          line(ctx, ghost.x + 8, TOP - 14, ghost.x - 8, TOP + 2, 3.5, '#ff5a7a');
          ctx.globalAlpha = 1;
        }
      }
      // The pull: a band from the puck back to the thumb.
      const col = p > 0.93 ? '#ff8f5a' : '#fff';
      ctx.globalAlpha = live ? 0.9 : 0.4;
      line(ctx, puck.x, puck.y, puck.x + pullX * 0.62, puck.y + pullY * 0.62, 5, col);
      circle(ctx, puck.x + pullX * 0.62, puck.y + pullY * 0.62, 8, col);
      ctx.globalAlpha = 1;
      // Power bar on the left edge of the board.
      const bh = 112;
      const by = sy + 44 - bh;
      fillRR(ctx, BL + 7, by, 9, bh, 4.5, 'rgba(60,30,10,0.4)');
      if (p > 0.02) fillRR(ctx, BL + 7, by + bh * (1 - p), 9, bh * p, 4.5, p > 0.93 ? '#ff8f5a' : '#fff');
    }

    if (phase === FALL) {
      const t = clamp(phaseT / 0.45, 0, 1);
      ctx.globalAlpha = 1 - t;
      drawPuck(ctx, puck.x, puck.y, 1 - t * 0.55);
      ctx.globalAlpha = 1;
    } else if (!gone) {
      const slide = (1 - ease.outCubic(inT)) * 150;
      const back = aiming ? 0.1 : 0;
      drawPuck(ctx, puck.x + pullX * back, puck.y + pullY * back + slide, 1);
    }

    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g, x, y) {
    if (phase !== READY || inT < 1) return;
    aiming = true;
    moved = false;
    downX = x;
    downY = y;
    // The pull is measured from the touch. A touch near the bottom edge still has room for a full pull.
    ax = x;
    ay = Math.min(y, g.h - MAX_PULL - 8);
    setPull(x, y);
    g.sfx.tick();
  },

  move(g, x, y) {
    if (!aiming) return;
    if (!moved && Math.hypot(x - downX, y - downY) > 6) moved = true;
    setPull(x, y);
  },

  up(g) {
    if (!aiming) return;
    aiming = false;
    // A tap is not a shot. A shot needs a pull.
    if (!moved || !armed()) {
      pullX = 0;
      pullY = 0;
      return;
    }
    launch(g, puck, pullX, pullY);
    pullX = 0;
    pullY = 0;
    phase = SLIDE;
    acc = 0;
    slideSound = 0;
    g.sfx.whoosh();
    g.haptic(12);
  },

  cancel() {
    // The feed paused the game in the middle of an aim. The puck stays where it is.
    aiming = false;
    pullX = 0;
    pullY = 0;
  },

  demo(g, dt) {
    if (phase !== READY || inT < 1) return;
    demoT -= dt;
    if (demoStage === 0) {
      if (demoT > 0) return;
      // Find the pull that stops the puck in the ring, then add the error of a human hand.
      demoDur = g.range(0.55, 0.72);
      const far = dist(puck.x, puck.y, rx0, ry);
      const tAll = demoDur + Math.sqrt((2 * far) / FRICTION);
      const tx = rx0 + Math.sin((ringT + tAll) * ringSpeed) * ringAmp;
      const a0 = Math.atan2(ry - puck.y, tx - puck.x);
      const p0 = far / reach(g);
      let best = 1e9;
      let ba = a0;
      let bp = p0;
      for (let da = -0.3; da <= 0.301; da += 0.03) {
        for (let dp = -0.12; dp <= 0.121; dp += 0.02) {
          const p = clamp(p0 + dp, 0.06, 1);
          const code = predict(g, -Math.cos(a0 + da) * p * MAX_PULL, -Math.sin(a0 + da) * p * MAX_PULL, ghost);
          const err = code === 2 ? 1e6 : dist(ghost.x, ghost.y, tx, ry) + (Math.abs(da) + Math.abs(dp)) * 6;
          if (err < best) {
            best = err;
            ba = a0 + da;
            bp = p;
          }
        }
      }
      const k = level(g);
      // With the ghost on the board, the hand is much more exact.
      const wild = (g.chance(0.04 + 0.08 * k) ? 2.2 : 1) * (shots < 3 ? 0.35 : shots < 5 ? 0.7 : 1);
      const ea = (g.range(-1, 1) + g.range(-1, 1)) * (0.02 + 0.025 * k) * wild;
      const ep = (g.range(-1, 1) + g.range(-1, 1)) * (0.03 + 0.04 * p0 + 0.025 * k) * wild;
      const p = clamp(bp + ep, 0.08, 1);
      demoPX = -Math.cos(ba + ea) * p * MAX_PULL;
      demoPY = -Math.sin(ba + ea) * p * MAX_PULL;
      demoStage = 1;
      demoT = demoDur;
      g.press(puck.x + g.range(-6, 6), puck.y + g.range(-4, 8));
      return;
    }
    const t = ease.inOut(clamp(1 - demoT / demoDur, 0, 1));
    g.moveTo(ax + demoPX * t, ay + demoPY * t);
    if (demoT <= 0) {
      demoStage = 0;
      g.release();
    }
  },
});
