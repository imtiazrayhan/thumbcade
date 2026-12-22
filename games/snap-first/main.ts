import { TAU, circle, clamp, createGame, ease, font, lerp, line, lives, ring, vgrad, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** A reaction under this share of the rival's time is a lightning snap. */
const LIGHTNING = 0.6;
/** Seconds for a tongue to reach the pad, and to come back. */
const OUT = 0.07;
const BACK = 0.17;
/** Seconds for a bug to drop onto the pad. */
const DROP = 0.07;

const WAIT = 0;
const GO = 1;
const WASP_ON = 2;
const DONE = 3;

const FLY = 1;
const WASP = 2;

interface Tongue {
  /** 0 is the player, 1 is the rival. */
  who: number;
  age: number;
  /** The bug it brings back, or 0. */
  carry: number;
}

let hearts = MAX_LIVES;
/** Flies that are decided: won or lost. */
let flies = 0;
let state = GO;
let wait = 0;
/** Seconds since the fly landed. */
let goT = 0;
let waspT = 0;
let doneT = 0;
let rivalTime = 0.75;
/** Wasps that still come before the next fly. */
let wasps = 0;
/** After a mistake, taps do nothing for a moment. */
let lock = 0;
let streak = 0;
/** The first fly waits on the pad until the first tap. */
let first = true;
let bug = 0;
let bugAge = 0;
let bugFrom = 0;
/** A wasp that leaves: seconds since it took off. Below zero, there is none. */
let away = -1;
let tongues: Tongue[] = [];
let ripple = 9;
/** Moods from 1 to 0: the player's frog is glad or hurt, the rival is glad. */
let joy = 0;
let hurt = 0;
let gloat = 0;
let sulk = 0;
/** The last reaction times in milliseconds, for the two labels. Zero shows nothing. */
let myMs = 0;
let rivalMs = 0;
// Demo player.
let demoAt = 0;
let demoSting = -1;

interface Lay {
  ry: number;
  py: number;
  my: number;
  s: number;
}

function lay(g: Game): Lay {
  const ry = Math.max(168, g.h * 0.26);
  const py = g.h - 92;
  return { ry, py, my: lerp(ry, py, 0.48) - 4, s: 1 + ((g.h - 480) / 320) * 0.25 };
}

/** The rival gets faster with each fly. It never gets much under 0.2 s. */
const rivalBase = (n: number): number => 0.2 + 0.55 * Math.pow(0.86, n);

function land(g: Game, kind: number): void {
  bug = kind;
  bugAge = 0;
  bugFrom = g.range(0, TAU);
  ripple = 0;
  if (kind === FLY) {
    g.sfx.tone({ f: 1500, to: 2000, d: 0.05, type: 'square', v: 0.12 });
    g.sfx.tick();
  } else {
    g.sfx.tone({ f: 170, to: 140, d: 0.32, type: 'sawtooth', v: 0.16 });
    g.sfx.tone({ f: 176, to: 150, d: 0.32, type: 'square', v: 0.07 });
  }
}

function nextFly(g: Game): void {
  const n = flies;
  state = WAIT;
  // The first waits are short. After that, a wait can end at any moment.
  wait = n < 3 ? g.range(0.9, 1.7) : (1 + Math.min(2.5, -Math.log(1 - g.rnd() * 0.93))) * lerp(1, 0.8, Math.min(n / 15, 1));
  wasps = n >= 3 && g.chance(Math.min(0.5, 0.28 + n * 0.012)) ? 1 : 0;
  if (wasps && n >= 10 && g.chance(0.22)) wasps = 2;
}

function loseHeart(g: Game): void {
  hearts--;
  streak = 0;
  hurt = 1;
  g.flash('#ff2d55', 0.2);
  g.shake(7);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function win(g: Game, L: Lay): void {
  const cx = g.w / 2;
  const fast = !first && goT < rivalTime * LIGHTNING;
  streak++;
  g.add(fast ? 2 : 1);
  if (!first) {
    myMs = Math.max(1, Math.round(goT * 1000));
    rivalMs = Math.round(rivalTime * 1000);
    g.pop(cx, L.py - 78 * L.s, `${myMs} ms`, '#fff', 26);
  }
  if (fast) {
    g.pop(cx, L.my - 54, 'Lightning +2', '#ffe14a', 22);
    g.flash('#fff', 0.18);
    g.sfx.coin();
  }
  g.sfx.pop();
  g.sfx.blip(Math.min(streak - 1, 9));
  g.haptic(fast ? 18 : 10);
  g.burst(cx, L.my, fast ? '#ffe14a' : '#bff7c9', { n: fast ? 16 : 9, speed: 180, life: 0.4, size: 4, grav: 0 });
  tongues.push({ who: 0, age: 0, carry: FLY });
  bug = 0;
  joy = 1;
  sulk = 1;
  first = false;
  flies++;
  state = DONE;
  doneT = 0.8;
}

function rivalWins(g: Game, L: Lay): void {
  tongues.push({ who: 1, age: 0, carry: FLY });
  bug = 0;
  gloat = 1;
  myMs = 0;
  rivalMs = Math.round(rivalTime * 1000);
  g.pop(g.w / 2, L.ry + 62 * L.s, `${rivalMs} ms`, '#ffb07a', 22);
  g.sfx.whoosh();
  flies++;
  state = DONE;
  doneT = 0.9;
  loseHeart(g);
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string | CanvasGradient, rot = 0): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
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

function drawPad(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, color: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, 0.6);
  ctx.rotate(rot);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, r, 0.2, TAU - 0.2);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(12,60,40,0.55)';
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.13)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 7; i++) {
    const a = 0.2 + (i / 7) * (TAU - 0.4);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * r * 0.84, Math.sin(a) * r * 0.84);
    ctx.stroke();
  }
  ctx.restore();
}

function drawFly(ctx: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const flap = Math.sin(t * 70) * 0.35;
  ctx.save();
  ctx.translate(x, y);
  ellipse(ctx, 0, 9, 9, 3, 'rgba(0,0,0,0.25)');
  ellipse(ctx, -9, -7, 11, 6, 'rgba(226,244,255,0.8)', -0.55 + flap);
  ellipse(ctx, 9, -7, 11, 6, 'rgba(226,244,255,0.8)', 0.55 - flap);
  circle(ctx, 0, 0, 8.5, '#191924');
  circle(ctx, -3.4, -3.2, 2.5, '#ff6b6b');
  circle(ctx, 3.4, -3.2, 2.5, '#ff6b6b');
  ctx.restore();
}

/** The wasp is long, striped and pointed. It does not look like the round fly. */
function drawWasp(ctx: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  ctx.save();
  ctx.translate(x, y + Math.sin(t * 46) * 1.2);
  ellipse(ctx, 2, 12, 16, 4, 'rgba(0,0,0,0.25)');
  ctx.rotate(-0.25);
  tri(ctx, -3, -5, -20, -24, 5, -15, 'rgba(226,244,255,0.75)');
  tri(ctx, 2, -5, 24, -21, 11, -3, 'rgba(226,244,255,0.75)');
  tri(ctx, 16, -4.5, 16, 4.5, 31, 0, '#191924');
  ellipse(ctx, 3, 0, 17, 9.5, '#ffd23f');
  ctx.fillStyle = '#191924';
  ctx.fillRect(-4, -9, 5, 18);
  ctx.fillRect(5, -9.3, 5, 18.6);
  ctx.fillRect(13.5, -7, 4, 14);
  circle(ctx, -15, 0, 7.5, '#191924');
  line(ctx, -18, -5, -25, -14, 2, '#191924');
  line(ctx, -14, -6, -17, -16, 2, '#191924');
  circle(ctx, -18, -1.5, 2, '#ff6b6b');
  ctx.restore();
}

function drawBug(ctx: CanvasRenderingContext2D, kind: number, x: number, y: number, t: number): void {
  if (kind === FLY) drawFly(ctx, x, y, t);
  else drawWasp(ctx, x, y, t);
}

/** The player's frog, seen from behind and a little from above. */
function drawMine(g: Game, ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  const hop = joy > 0 ? Math.sin((1 - joy) * Math.PI) * 12 : 0;
  const flinch = hurt > 0 ? Math.sin(g.time * 50) * 3 * hurt : 0;
  const breath = Math.sin(g.time * 3) * 0.6;
  ctx.save();
  ctx.translate(x + flinch, y - hop * s);
  ctx.scale(s, s);
  for (const side of [-1, 1]) {
    ellipse(ctx, side * 39, 14, 23, 14, '#2c8a45', side * 0.5);
    ellipse(ctx, side * 54, 28, 14, 6, '#3aa655', side * 0.15);
  }
  ellipse(ctx, 0, 4, 41 + breath, 33, vgrad(ctx, -28, 36, '#5fd077', '#2c8a45'));
  ellipse(ctx, 0, 8, 7, 24, 'rgba(255,255,255,0.13)');
  circle(ctx, -19, 10, 5.5, 'rgba(16,84,42,0.5)');
  circle(ctx, 17, 16, 6.5, 'rgba(16,84,42,0.5)');
  circle(ctx, 21, -4, 4, 'rgba(16,84,42,0.5)');
  ellipse(ctx, 0, -22, 31, 20, '#5fd077');
  for (const side of [-1, 1]) {
    circle(ctx, side * 17, -38, 12, '#5fd077');
    circle(ctx, side * 17, -41, 8, '#fff');
    circle(ctx, side * 17, hurt > 0 ? -39 : -44.5, 3.8, '#10231a');
  }
  ctx.restore();
}

/** The rival is a toad that faces the player: wide, brown, with heavy brows. */
function drawRival(g: Game, ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  const hop = gloat > 0 ? Math.abs(Math.sin((1 - gloat) * TAU)) * 7 : 0;
  ctx.save();
  ctx.translate(x, y - hop * s);
  ctx.scale(s, s);
  for (const side of [-1, 1]) ellipse(ctx, side * 34, 10, 17, 13, '#9c5320', side * -0.4);
  ellipse(ctx, 0, 4, 37, 28, '#c26a28');
  ellipse(ctx, 0, 13, 24, 17, '#f1cd92');
  for (const side of [-1, 1]) ellipse(ctx, side * 20, 29, 11, 5.5, '#b05e24');
  ellipse(ctx, 0, -14, 36, 22, '#d17a30');
  circle(ctx, -24, -6, 3, 'rgba(120,60,20,0.5)');
  circle(ctx, 26, -10, 3.5, 'rgba(120,60,20,0.5)');
  circle(ctx, 12, -24, 2.5, 'rgba(120,60,20,0.5)');
  const beaten = sulk > 0.3;
  for (const side of [-1, 1]) {
    circle(ctx, side * 17, -31, 12, '#d17a30');
    circle(ctx, side * 17, -31, 8.5, '#fff');
    circle(ctx, side * 17, beaten ? -31 : -27.5, 4, '#1c120a');
    if (beaten) line(ctx, side * 27, -37, side * 8, -43, 3.5, '#6f3812');
    else line(ctx, side * 27, -43, side * 8, -36, 3.5, '#6f3812');
  }
  ctx.strokeStyle = '#6b3310';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  if (gloat > 0.2) {
    ctx.ellipse(0, -5, 17, 8, 0, 0, Math.PI);
    ctx.closePath();
    ctx.fillStyle = '#7a2a1a';
    ctx.fill();
  } else if (beaten) {
    ctx.arc(0, 2, 16, Math.PI * 1.2, Math.PI * 1.8);
  } else {
    ctx.arc(0, -16, 19, Math.PI * 0.22, Math.PI * 0.78);
  }
  ctx.stroke();
  ctx.restore();
}

function drawReed(ctx: CanvasRenderingContext2D, x: number, base: number, tall: number, sway: number): void {
  ctx.strokeStyle = '#1f6a4a';
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x, base);
  ctx.quadraticCurveTo(x + sway * 0.3, base - tall * 0.6, x + sway, base - tall);
  ctx.stroke();
  ellipse(ctx, x + sway * 0.86, base - tall * 0.9, 5, 13, '#6b4426', sway * 0.012);
}

createGame({
  bg: '#0d3340',
  hint: 'tap',
  space: true,

  hintAt(g) {
    return { x: g.w * 0.78, y: g.h * 0.7 };
  },

  start() {
    hearts = MAX_LIVES;
    flies = 0;
    // The first fly sits on the pad from the first frame.
    state = GO;
    first = true;
    bug = FLY;
    bugAge = 1;
    bugFrom = 0;
    wait = 0;
    goT = 0;
    waspT = 0;
    doneT = 0;
    rivalTime = rivalBase(0);
    wasps = 0;
    lock = 0;
    streak = 0;
    away = -1;
    tongues = [];
    ripple = 9;
    joy = 0;
    hurt = 0;
    gloat = 0;
    sulk = 0;
    myMs = 0;
    rivalMs = 0;
    demoAt = 0.95;
    demoSting = -1;
  },

  update(g, dt) {
    const L = lay(g);
    lock = Math.max(0, lock - dt);
    bugAge += dt;
    ripple += dt;
    joy = Math.max(0, joy - dt * 2.2);
    hurt = Math.max(0, hurt - dt * 2.5);
    gloat = Math.max(0, gloat - dt * 1.4);
    sulk = Math.max(0, sulk - dt * 1.3);
    if (away >= 0) {
      away += dt;
      if (away > 0.5) away = -1;
    }
    for (const t of tongues) t.age += dt;
    tongues = tongues.filter((t) => t.age < OUT + BACK);

    if (state === WAIT) {
      wait -= dt;
      if (wait > 0) return;
      if (wasps > 0) {
        wasps--;
        land(g, WASP);
        state = WASP_ON;
        waspT = 0.8;
        // Now and then the demo player falls for a wasp, as a person does.
        demoSting = flies >= 6 && g.chance(0.06) ? g.range(0.25, 0.4) : -1;
      } else {
        land(g, FLY);
        state = GO;
        goT = 0;
        rivalTime = rivalBase(flies) * g.range(0.92, 1.08);
        demoAt = g.range(0.2, 0.36);
      }
    } else if (state === GO) {
      // The first fly is free: the rival waits for the first tap of the player.
      if (first) return;
      goT += dt;
      if (goT >= rivalTime) rivalWins(g, L);
    } else if (state === WASP_ON) {
      waspT -= dt;
      if (waspT <= 0) {
        bug = 0;
        away = 0;
        state = WAIT;
        wait = g.range(0.7, 1.8);
      }
    } else {
      doneT -= dt;
      if (doneT <= 0) nextFly(g);
    }
  },

  draw(g, ctx) {
    const L = lay(g);
    const cx = g.w / 2;
    const t = g.time;

    // The pond, with a pool of evening light in the middle.
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#14505f', '#0a2733');
    ctx.fillRect(0, 0, g.w, g.h);
    const glow = ctx.createRadialGradient(cx, L.my, 10, cx, L.my, 250);
    glow.addColorStop(0, 'rgba(140,235,215,0.22)');
    glow.addColorStop(1, 'rgba(140,235,215,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, g.w, g.h);
    ctx.lineWidth = 2;
    for (let i = 0; i < 7; i++) {
      const wx = (i * 97 + 40) % g.w;
      const wy = 130 + ((i * 151) % Math.max(1, g.h - 200));
      const p = (t * 0.25 + i * 0.37) % 1;
      ctx.strokeStyle = `rgba(190,245,235,${0.12 * (1 - p)})`;
      ctx.beginPath();
      ctx.ellipse(wx, wy, 10 + p * 30, (10 + p * 30) * 0.35, 0, 0, TAU);
      ctx.stroke();
    }
    drawPad(ctx, 44, L.my - 86, 26, 1.2, '#2c7a4c');
    drawPad(ctx, 322, L.my + 96, 30, 3.6, '#2c7a4c');
    drawPad(ctx, 58, L.ry - 34, 20, 5, '#2a7046');
    drawPad(ctx, 50, L.py - 70, 18, 2.4, '#2a7046');
    for (let i = 0; i < 3; i++) {
      drawReed(ctx, 14 + i * 13, L.my + 40 + i * 22, 74 + i * 12, Math.sin(t * 1.2 + i) * 6);
      drawReed(ctx, g.w - 14 - i * 12, L.ry + 86 + i * 20, 70 + i * 14, Math.sin(t * 1.1 + i * 2) * 6);
    }

    // The rival on its pad.
    drawPad(ctx, cx, L.ry + 22 * L.s, 62 * L.s, 0.9, '#3c9c58');
    drawRival(g, ctx, cx, L.ry, L.s * 0.9);

    // The pad in the middle, where everything lands.
    const padR = 50 * L.s;
    if (ripple < 0.7) {
      const p = ripple / 0.7;
      ctx.strokeStyle = `rgba(220,255,245,${0.55 * (1 - p)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(cx, L.my, padR * (1 + p * 0.7), padR * 0.6 * (1 + p * 0.7), 0, 0, TAU);
      ctx.stroke();
    }
    drawPad(ctx, cx, L.my, padR, 2.2, '#48b166');
    ellipse(ctx, cx - padR * 0.62, L.my - padR * 0.2, 9, 6, '#ff9ec4');
    ellipse(ctx, cx - padR * 0.62, L.my - padR * 0.24, 5, 3.4, '#ffd6e7');

    // The bug on the pad. It drops in from the side in a moment.
    const by = L.my - 8;
    if (bug) {
      const d = 1 - ease.outCubic(clamp(bugAge / DROP, 0, 1));
      drawBug(ctx, bug, cx + Math.cos(bugFrom) * d * 240, by - Math.abs(Math.sin(bugFrom)) * d * 200 - d * 60, t);
      if (bug === WASP) {
        ctx.setLineDash([5, 6]);
        ring(ctx, cx, by, 30 + Math.sin(t * 12) * 2, 2.5, 'rgba(255,90,110,0.75)');
        ctx.setLineDash([]);
      }
    }
    if (away >= 0) drawWasp(ctx, cx + away * 520, by - away * 420, t);

    // The tongues. The rival's is drawn over the rival, the player's goes under the player's head.
    for (const tg of tongues) {
      const ext = tg.age < OUT ? tg.age / OUT : Math.max(0, 1 - (tg.age - OUT) / BACK);
      const fy = tg.who === 0 ? L.py - 34 * L.s : L.ry + 2 * L.s;
      const ty = lerp(fy, by, ext);
      line(ctx, cx, fy, cx, ty, 9, tg.who === 0 ? '#ff7fa5' : '#ff9b7a');
      circle(ctx, cx, ty, 7.5, tg.who === 0 ? '#ff9fbd' : '#ffb59a');
      if (tg.carry) drawBug(ctx, tg.carry, cx, tg.age < OUT ? by : ty, t);
    }

    // The player's frog on its pad.
    drawPad(ctx, cx, L.py + 28 * L.s, 84 * L.s, 4.1, '#3c9c58');
    drawMine(g, ctx, cx, L.py, L.s);

    // Fireflies.
    for (let i = 0; i < 6; i++) {
      // They stay near the banks, so nobody takes one for a fly on the pad.
      const fx = (i % 2 ? 46 : g.w - 46) + Math.sin(t * (0.3 + i * 0.05) + i * 2.1) * 34;
      const fy = g.h * 0.55 + Math.cos(t * (0.24 + i * 0.04) + i * 1.3) * g.h * 0.36;
      const a = 0.35 + Math.sin(t * 2 + i * 1.7) * 0.3;
      circle(ctx, fx, fy, 5, `rgba(255,240,150,${a * 0.25})`);
      circle(ctx, fx, fy, 1.8, `rgba(255,246,190,${a})`);
    }

    lives(ctx, cx - 22, 108, hearts, MAX_LIVES);

    // The reaction times of the last fly.
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    if (rivalMs) {
      ctx.font = font(12, 700);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillText('RIVAL', g.w - 16, L.ry - 16);
      ctx.font = font(17);
      ctx.fillStyle = '#ffb07a';
      ctx.fillText(`${rivalMs} ms`, g.w - 16, L.ry + 2);
    }
    if (myMs) {
      ctx.font = font(12, 700);
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      ctx.fillText('YOU', g.w - 16, L.py - 16);
      ctx.font = font(17);
      ctx.fillStyle = '#bff7c9';
      ctx.fillText(`${myMs} ms`, g.w - 16, L.py + 2);
    }
  },

  down(g) {
    const L = lay(g);
    const cx = g.w / 2;
    if (state === GO) {
      win(g, L);
    } else if (state === DONE || lock > 0) {
      g.sfx.tone({ f: 170, to: 130, d: 0.04, type: 'triangle', v: 0.1 });
    } else if (state === WASP_ON) {
      // The tongue takes the wasp. That hurts.
      tongues.push({ who: 0, age: 0, carry: WASP });
      bug = 0;
      state = WAIT;
      wait = g.range(0.9, 1.6);
      lock = 0.6;
      g.pop(cx, L.py - 78 * L.s, 'Ouch!', '#ff8a9c', 24);
      g.burst(cx, L.my, '#ffd23f', { n: 10, speed: 170, life: 0.4, size: 4 });
      g.sfx.noise({ d: 0.12, v: 0.2, f: 3000 });
      loseHeart(g);
    } else {
      // Nothing is on the pad: a false start.
      tongues.push({ who: 0, age: 0, carry: 0 });
      wait = g.range(1.0, 2.0);
      lock = 0.5;
      g.pop(cx, L.py - 78 * L.s, 'Too soon!', '#ff8a9c', 24);
      g.sfx.whoosh();
      loseHeart(g);
    }
  },

  demo(g, dt) {
    if (state === GO) {
      demoAt -= dt;
      if (demoAt > 0) return;
    } else if (state === WASP_ON && demoSting >= 0) {
      demoSting -= dt;
      if (demoSting > 0) return;
      demoSting = -1;
    } else {
      return;
    }
    g.press(g.w * 0.78, g.h * 0.7);
    g.release();
  },
});
