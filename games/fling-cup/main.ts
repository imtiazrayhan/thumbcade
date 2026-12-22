import { approach, circle, clamp, createGame, ease, fillRR, lerp, line, lives, vgrad, type Game } from '@thumbcade/kit';

const GRAV = 1300;
const BALL_R = 13;
const RIM_R = 5;
const CUP_D = 54;
const MAX_PULL = 165;
/** A pull shorter than this is a touch by mistake. The ball stays on the pad. */
const MIN_PULL = 14;
/** Launch speed for each unit of pull. */
const POWER = 8.6;
/** The ball moves back by this share of the pull. */
const DRAW = 0.3;
/** Fixed step of the physics, so a fast ball cannot pass through a rim. */
const STEP = 1 / 120;
/** Seconds of flight that the dots show. The first shots show more, so the first points are easy to aim. */
const PREVIEW = 0.45;
const PREVIEW_FIRST = 0.85;
const MAX_LIVES = 3;
const BALL = '#ffb03a';
const CUP = '#ff6b8a';

let flying = false;
/** The last ball fell. There is no ball to draw. */
let lost = false;
let bx = 0;
let by = 0;
let vx = 0;
let vy = 0;
let spin = 0;
let dragging = false;
let ax = 0;
let ay = 0;
let pullX = 0;
let pullY = 0;
/** No rim and no wall touched in this flight. */
let clean = true;
/**
 * The ball has been higher than the rims in this flight. On the way up it passes behind the cup,
 * which is why a cup right above the pad is possible. Only a ball that comes down from above
 * can touch the rims or go in.
 */
let over = false;
/** A rim is solid for the ball from the moment the ball is over the cup and clear of that rim. */
let solidL = false;
let solidR = false;
let flightT = 0;
let acc = 0;
let left = MAX_LIVES;
/** Seconds since the ball showed on the pad. */
let born = 1;
let made = 0;

// The cup goes from one place to the next, then slides around its home.
let home = 0;
let fy = 0;
let cupW = 0;
let fromX = 0;
let fromFy = 0;
let fromW = 0;
let moveT = 1;
let amp = 0;
let omega = 0;
let phase = 0;
let cx = 0;
let cvx = 0;
/** Seconds until the cup leaves for a new place, after a point. */
let relocate = 0;
/** The ball that went in, as an offset from the cup. It stays in the cup for a moment. */
let sunk: { x: number; y: number; t: number } | null = null;
let flashL = 0;
let flashR = 0;
/** The cup dips under the weight of a ball that went in. */
let dip = 0;
let wallL = 0;
let wallR = 0;
let trail: Array<{ x: number; y: number }> = [];

let demoStage = 0;
let demoT = 0;
let demoThink = 0.9;
let demoAX = 0;
let demoAY = 0;
let demoEX = 0;
let demoEY = 0;
let demoLob = 70;

const padX = (g: Game): number => g.w / 2;
/** The room under the pad is for the thumb: a pull that starts on the ball can reach each cup. */
const padY = (g: Game): number => g.h * 0.76;
/** Height of the rims. The cup stays under the score and in the top half. */
const cupY = (g: Game): number =>
  lerp(Math.max(150, g.h * 0.24), g.h * 0.47, lerp(fromFy, fy, ease.inOut(moveT)));
const cupWidth = (): number => lerp(fromW, cupW, ease.inOut(moveT));
/** The pull is long enough, and it sends the ball up. */
const armed = (): boolean => Math.hypot(pullX, pullY) >= MIN_PULL && pullY > 6;

function newBall(g: Game): void {
  flying = false;
  dragging = false;
  pullX = 0;
  pullY = 0;
  born = 0;
  trail = [];
  bx = padX(g);
  by = padY(g);
}

function placeCup(g: Game): void {
  const s = g.score;
  // Start from where the cup is now, also if it was still on its way.
  const k = ease.inOut(moveT);
  fromX = cx;
  fromFy = lerp(fromFy, fy, k);
  fromW = lerp(fromW, cupW, k);
  cupW = Math.max(BALL_R * 4.4, 104 - s * 1.8);
  // From 5 points the cup slides, a little wider and faster with each point.
  amp = s < 5 ? 0 : Math.min(26 + (s - 5) * 5, 84) * (g.chance(0.5) ? 1 : -1);
  omega = Math.min(1.15 + Math.max(0, s - 5) * 0.08, 2.9);
  // Room for a ball between the cup and the side wall, so a ball cannot rest there.
  const margin = cupW / 2 + 42 + Math.abs(amp);
  for (let i = 0; i < 10; i++) {
    home = g.range(margin, g.w - margin);
    fy = g.rnd();
    if (Math.abs(home - cx) > 64 || Math.abs(fy - fromFy) > 0.4) break;
  }
  moveT = 0;
  phase = 0;
}

/** Push the ball out of a round thing and bounce it. Returns the speed of the hit, or 0. */
function bounce(qx: number, qy: number, r: number, e: number): number {
  const dx = bx - qx;
  const dy = by - qy;
  const d = Math.hypot(dx, dy);
  const min = BALL_R + r;
  if (d >= min || d === 0) return 0;
  const nx = dx / d;
  const ny = dy / d;
  bx = qx + nx * min;
  by = qy + ny * min;
  // The cup can move, so the bounce is in the frame of the cup.
  const vn = (vx - cvx) * nx + vy * ny;
  if (vn >= 0) return 0;
  vx -= (1 + e) * vn * nx;
  vy -= (1 + e) * vn * ny;
  return -vn;
}

function sink(g: Game): void {
  const y = cupY(g);
  made++;
  if (clean) {
    g.add(2);
    g.pop(cx, y - 36, 'Swish +2', '#fff', 24);
    g.sfx.good();
    g.flash('#fff', 0.1);
    g.burst(cx, y + 6, '#fff', { n: 18, speed: 230, life: 0.6 });
    g.burst(cx, y + 6, BALL, { n: 10, speed: 160, life: 0.5 });
    g.haptic(25);
  } else {
    g.add(1);
    g.pop(cx, y - 32, '+1', BALL, 22);
    g.sfx.blip(Math.min(made, 8));
    g.burst(cx, y + 6, BALL, { n: 12, speed: 170, life: 0.5 });
    g.haptic(12);
  }
  sunk = { x: bx - cx, y: by - y, t: 0 };
  dip = 1;
  relocate = 0.45;
  newBall(g);
}

function miss(g: Game): void {
  left--;
  flying = false;
  g.sfx.bad();
  g.shake(6);
  g.haptic(30);
  g.burst(clamp(bx, 16, g.w - 16), g.h - 4, '#fff', { n: 10, speed: 170, life: 0.5 });
  if (left <= 0) {
    lost = true;
    g.over();
    return;
  }
  newBall(g);
}

function substep(g: Game): void {
  const before = cx;
  if (moveT < 1) moveT = Math.min(1, moveT + STEP / 0.55);
  else phase += omega * STEP;
  cx = lerp(fromX, home, ease.inOut(moveT)) + amp * Math.sin(phase);
  cvx = (cx - before) / STEP;
  if (!flying) return;

  flightT += STEP;
  vy += GRAV * STEP;
  bx += vx * STEP;
  by += vy * STEP;
  spin += (vx / BALL_R) * STEP;

  if (bx < BALL_R && vx < 0) {
    bx = BALL_R;
    vx *= -0.7;
    wallL = 1;
    clean = false;
    g.sfx.tone({ f: 190, to: 120, d: 0.08, v: 0.25 });
  } else if (bx > g.w - BALL_R && vx > 0) {
    bx = g.w - BALL_R;
    vx *= -0.7;
    wallR = 1;
    clean = false;
    g.sfx.tone({ f: 190, to: 120, d: 0.08, v: 0.25 });
  }

  const y = cupY(g);
  const hw = cupWidth() / 2;
  // All of the ball is higher than the rims.
  if (by < y - BALL_R) over = true;
  if (over) {
    const inside = Math.abs(bx - cx) < lerp(hw, hw * 0.78, clamp((by - y) / CUP_D, 0, 1)) - 3;
    // The middle of the ball is under the rims and between the sides: it is in.
    if (inside && vy > 0 && by > y + 8 && by < y + CUP_D - 6) {
      sink(g);
      return;
    }
    const reach = BALL_R + RIM_R;
    if (Math.hypot(bx - (cx - hw), by - y) >= reach) solidL = true;
    if (Math.hypot(bx - (cx + hw), by - y) >= reach) solidR = true;
    const hitL = solidL ? bounce(cx - hw, y, RIM_R, 0.6) : 0;
    const hitR = solidR ? bounce(cx + hw, y, RIM_R, 0.6) : 0;
    if (hitL > 0) flashL = 1;
    if (hitR > 0) flashR = 1;
    const hit = Math.max(hitL, hitR);
    if (hit > 0) {
      clean = false;
      if (hit > 70) {
        g.sfx.tone({ f: 760 + Math.min(hit, 900) * 0.4, d: 0.07, type: 'triangle', v: Math.min(0.3, 0.08 + hit / 2500) });
        g.burst(hitL > 0 ? cx - hw : cx + hw, y, '#fff', { n: 4, speed: 90, size: 3, life: 0.3 });
        g.haptic(6);
      }
    }
    // Too low to touch a rim, and not in the cup: the ball went past. From here it is behind the
    // cup again, so it cannot come in through the side.
    if (by > y + reach && !inside) {
      over = false;
      solidL = false;
      solidR = false;
    }
  }

  // Off the bottom is a miss. The clock is for a ball that will not come down, which should not happen.
  if (by > g.h + BALL_R + 30 || flightT > 7) miss(g);
}

/** Where the cup will be in `t` seconds, if it stays at its home. */
function cupAhead(t: number): number {
  return home + amp * Math.sin(phase + omega * t);
}

/** The pull that drops the ball into the cup, for a release in `lead` seconds. */
function solve(g: Game, lead: number): { x: number; y: number } {
  let qx = 0;
  let qy = 80;
  // The start of the flight depends on the pull, so close in on the answer in a few rounds.
  for (let i = 0; i < 5; i++) {
    const x0 = padX(g) + qx * DRAW;
    const y0 = padY(g) + qy * DRAW;
    const ty = cupY(g) + 6;
    // A lob with its top well above the rims, so the ball comes down steep between them.
    const top = ty - demoLob;
    const up = Math.sqrt((2 * (y0 - top)) / GRAV);
    const t = up + Math.sqrt((2 * demoLob) / GRAV);
    qx = -(cupAhead(lead + t) - x0) / t / POWER;
    qy = (GRAV * up) / POWER;
  }
  return { x: qx, y: qy };
}

function drawBall(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number, stretch: number, size: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(size * (1 + stretch), size * (1 - stretch * 0.55));
  ctx.rotate(-angle);
  circle(ctx, 0, 0, BALL_R, '#d9730d');
  circle(ctx, 0, 0, BALL_R - 2.2, BALL);
  // A seam that turns with the ball.
  ctx.beginPath();
  ctx.arc(Math.cos(spin) * 14, Math.sin(spin) * 14, 15, spin + Math.PI - 0.72, spin + Math.PI + 0.72);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#d9730d';
  ctx.stroke();
  circle(ctx, -4, -5, 3.4, 'rgba(255,255,255,0.75)');
  ctx.restore();
}

/** The outline of the cup: straight sides that lean in, and a round bottom. */
function cupPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number): void {
  const hw = w / 2;
  const bw = hw * 0.78;
  ctx.beginPath();
  ctx.moveTo(x - hw, y);
  ctx.arcTo(x - bw, y + CUP_D, x + bw, y + CUP_D, 13);
  ctx.arcTo(x + bw, y + CUP_D, x + hw, y, 13);
  ctx.lineTo(x + hw, y);
}

createGame({
  bg: '#0f2e24',
  hint: 'aim',

  hintAt(g) {
    return { x: padX(g), y: padY(g) };
  },

  start(g) {
    flying = false;
    lost = false;
    vx = 0;
    vy = 0;
    spin = 0;
    clean = true;
    over = false;
    solidL = false;
    solidR = false;
    flightT = 0;
    acc = 0;
    left = MAX_LIVES;
    made = 0;
    // The first cup is low and wide, a little to one side.
    cupW = 104;
    fromW = cupW;
    home = g.w / 2 + (g.chance(0.5) ? 1 : -1) * g.range(44, 72);
    fy = 0.8;
    fromFy = fy;
    fromX = home;
    cx = home;
    cvx = 0;
    moveT = 1;
    amp = 0;
    omega = 0;
    phase = 0;
    relocate = 0;
    sunk = null;
    flashL = 0;
    flashR = 0;
    dip = 0;
    wallL = 0;
    wallR = 0;
    demoStage = 0;
    demoT = 0;
    // The first throw of the demo waits a little, so the preview shows the aim and then the throw.
    demoThink = 0.9;
    newBall(g);
    born = 1;
  },

  update(g, dt) {
    born += dt;
    flashL = Math.max(0, flashL - dt * 5);
    flashR = Math.max(0, flashR - dt * 5);
    dip = Math.max(0, dip - dt * 4);
    wallL = Math.max(0, wallL - dt * 4);
    wallR = Math.max(0, wallR - dt * 4);
    if (sunk) sunk.t += dt;
    if (relocate > 0) {
      relocate -= dt;
      if (relocate <= 0) {
        sunk = null;
        placeCup(g);
        g.sfx.whoosh();
      }
    }

    acc += dt;
    while (acc >= STEP && g.state === 'playing') {
      acc -= STEP;
      substep(g);
    }

    if (flying) {
      trail.push({ x: bx, y: by });
      if (trail.length > 9) trail.shift();
    } else if (!lost) {
      // On the pad, the ball follows the pull, and goes back if the pull is dropped.
      bx = approach(bx, padX(g) + pullX * DRAW, 40, dt);
      by = approach(by, padY(g) + pullY * DRAW, 40, dt);
    }
  },

  draw(g, ctx) {
    const px = padX(g);
    const py = padY(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#17483a', '#0a2019');
    ctx.fillRect(0, 0, g.w, g.h);
    // A soft light high up, where the cup is.
    const glow = ctx.createRadialGradient(g.w / 2, g.h * 0.3, 10, g.w / 2, g.h * 0.3, g.h * 0.55);
    glow.addColorStop(0, 'rgba(90,220,170,0.2)');
    glow.addColorStop(1, 'rgba(90,220,170,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, g.w, g.h);
    // A grid of dots, to judge distance against.
    ctx.fillStyle = 'rgba(255,255,255,0.09)';
    for (let y = 124; y < g.h; y += 40) {
      for (let x = 20; x < g.w; x += 40) ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    // The side walls, which the ball bounces off.
    ctx.fillStyle = `rgba(255,255,255,${0.1 + wallL * 0.5})`;
    ctx.fillRect(0, 0, 4, g.h);
    ctx.fillStyle = `rgba(255,255,255,${0.1 + wallR * 0.5})`;
    ctx.fillRect(g.w - 4, 0, 4, g.h);

    // The launch pad: a post, a plate, and two pins that hold the band.
    fillRR(ctx, px - 5, py + 20, 10, g.h, 5, '#1d5a48');
    fillRR(ctx, px - 31, py + BALL_R + 2, 62, 10, 5, '#2f8a70');
    fillRR(ctx, px - 31, py - 8, 7, 26, 3.5, '#3fae8e');
    fillRR(ctx, px + 24, py - 8, 7, 26, 3.5, '#3fae8e');

    const y = cupY(g) + Math.sin(dip * Math.PI) * 5;
    const w = cupWidth();
    // Between frames the physics is a part of a step behind. Draw a little ahead to keep the motion smooth.
    const cupX = cx + cvx * acc;

    // Where the ball will start to go.
    if (dragging && armed()) {
      let x = px + pullX * DRAW;
      let yy = py + pullY * DRAW;
      let pvx = -pullX * POWER;
      let pvy = -pullY * POWER;
      const n = Math.round(lerp(PREVIEW_FIRST, PREVIEW, clamp(g.score / 8, 0, 1)) / STEP);
      for (let i = 1; i <= n; i++) {
        pvy += GRAV * STEP;
        x += pvx * STEP;
        yy += pvy * STEP;
        if ((x < BALL_R && pvx < 0) || (x > g.w - BALL_R && pvx > 0)) pvx *= -0.7;
        if (i % 6 === 0) {
          const k = i / n;
          ctx.globalAlpha = 0.9 - k * 0.6;
          circle(ctx, x, yy, 4.4 - k * 2, '#fff');
        }
      }
      ctx.globalAlpha = 1;
    }

    // Until the first point, an arrow shows the way in.
    if (made === 0 && g.state !== 'over') {
      const bob = Math.sin(g.time * 5) * 3;
      ctx.globalAlpha = 0.6;
      ctx.beginPath();
      ctx.moveTo(cupX - 9, y - 30 + bob);
      ctx.lineTo(cupX, y - 21 + bob);
      ctx.lineTo(cupX + 9, y - 30 + bob);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const ball = (): void => {
      if (lost) return;
      if (flying) {
        for (let i = 0; i < trail.length; i++) {
          const p = trail[i]!;
          const k = (i + 1) / trail.length;
          ctx.globalAlpha = k * 0.22;
          circle(ctx, p.x, p.y, BALL_R * k, BALL);
        }
        ctx.globalAlpha = 1;
        const sp = Math.hypot(vx, vy);
        drawBall(ctx, bx + vx * acc, by + vy * acc, Math.atan2(vy, vx), Math.min(0.16, sp / 9000), 1);
        // A ball above the screen shows as a mark at the top edge.
        if (by < -BALL_R) {
          ctx.beginPath();
          ctx.moveTo(bx, 6);
          ctx.lineTo(bx - 8, 18);
          ctx.lineTo(bx + 8, 18);
          ctx.closePath();
          ctx.fillStyle = BALL;
          ctx.fill();
        }
      } else {
        // The band goes from the pins to the ball.
        const pull = Math.hypot(pullX, pullY) / MAX_PULL;
        const band = dragging && armed() ? '#fff3d6' : 'rgba(255,243,214,0.6)';
        line(ctx, px - 27.5, py - 4, bx, by + 2, 3, band);
        line(ctx, px + 27.5, py - 4, bx, by + 2, 3, band);
        const size = ease.outBack(Math.min(1, born / 0.25));
        drawBall(ctx, bx, by, Math.atan2(pullY, pullX), dragging ? pull * 0.22 : 0, size);
      }
    };

    // A ball on its way up is behind the cup. A ball that comes down is in front of it.
    const behind = flying && !over;
    if (behind) ball();
    cupPath(ctx, cupX, y, w);
    ctx.fillStyle = vgrad(ctx, y, y + CUP_D, '#c2496b', '#8b2c4a');
    ctx.fill();
    if (sunk) {
      // The ball drops to the bottom of the cup and fades.
      const k = ease.outCubic(Math.min(1, sunk.t / 0.16));
      ctx.globalAlpha = clamp(1 - (sunk.t - 0.25) / 0.2, 0, 1);
      drawBall(ctx, cupX + lerp(sunk.x, 0, k), y + lerp(sunk.y, CUP_D - BALL_R - 5, k), 0, 0, 1);
      ctx.globalAlpha = 1;
    }
    cupPath(ctx, cupX, y, w);
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = CUP;
    ctx.stroke();
    line(ctx, cupX - w / 2 + 12, y + 12, cupX - w / 2 + 16, y + CUP_D - 16, 4, 'rgba(255,255,255,0.28)');
    circle(ctx, cupX - w / 2, y, RIM_R + 1.5 + flashL * 4, '#fff');
    circle(ctx, cupX + w / 2, y, RIM_R + 1.5 + flashR * 4, '#fff');
    if (!behind) ball();

    lives(ctx, g.w / 2 - 22, 106, left, MAX_LIVES, CUP);
  },

  down(g, x, y) {
    if (flying || lost) return;
    // The touch can be at any place. The pull is measured from here.
    dragging = true;
    ax = x;
    ay = y;
    pullX = 0;
    pullY = 0;
    g.sfx.tick();
  },

  move(_g, x, y) {
    if (!dragging) return;
    let dx = x - ax;
    let dy = y - ay;
    const d = Math.hypot(dx, dy);
    if (d > MAX_PULL) {
      dx *= MAX_PULL / d;
      dy *= MAX_PULL / d;
    }
    pullX = dx;
    pullY = dy;
  },

  up(g) {
    if (!dragging) return;
    dragging = false;
    if (armed()) {
      bx = padX(g) + pullX * DRAW;
      by = padY(g) + pullY * DRAW;
      vx = -pullX * POWER;
      vy = -pullY * POWER;
      flying = true;
      clean = true;
      over = false;
      solidL = false;
      solidR = false;
      flightT = 0;
      trail = [];
      g.sfx.tone({ f: 300, to: 700, d: 0.12, type: 'triangle', v: 0.22 });
      g.sfx.whoosh();
      g.haptic(10);
    }
    pullX = 0;
    pullY = 0;
  },

  // The feed paused the game in the middle of a pull. The ball goes back to the pad.
  cancel() {
    dragging = false;
    pullX = 0;
    pullY = 0;
  },

  demo(g, dt) {
    if (flying || lost) {
      demoStage = 0;
      demoT = 0;
      return;
    }
    demoT += dt;
    if (demoStage === 0) {
      // Wait until the cup is in its new place, then look at it for a moment.
      if (moveT < 1 || relocate > 0) demoT = 0;
      if (demoT < demoThink) return;
      demoStage = 1;
      demoT = 0;
      demoAX = padX(g) + g.range(-24, 24);
      demoAY = padY(g) - g.range(50, 76);
      demoLob = g.range(62, 92);
      // The error of a hand: small most of the time, and the first throw is a careful one.
      const e = made === 0 ? 0.7 : g.chance(0.7) ? 1.5 : 3.6;
      demoEX = g.range(-e, e);
      demoEY = g.range(-e, e) * 1.5;
      g.press(demoAX, demoAY);
      return;
    }
    const pullTime = 0.5;
    const hold = 0.18;
    const aim = solve(g, Math.max(0, pullTime + hold - demoT));
    const k = ease.outCubic(Math.min(1, demoT / pullTime));
    g.moveTo(demoAX + (aim.x + demoEX) * k, demoAY + (aim.y + demoEY) * k);
    if (demoT >= pullTime + hold) {
      g.release();
      demoStage = 0;
      demoT = 0;
      demoThink = g.range(0.3, 0.6);
    }
  },
});
