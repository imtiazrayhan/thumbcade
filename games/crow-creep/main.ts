import { TAU, bar, circle, clamp, createGame, fillRR, font, lerp, line, lives, star, vgrad, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** Seconds of daylight when the bar is full. */
const DAY_MAX = 14;
/** Share of the field that the crow walks in one second. */
const WALK = 0.145;
/** Where the corn cobs lie, as a share of the field. */
const COBS = [0.16, 0.32, 0.48, 0.64, 0.8];
/** A stop this short before the stare is a close one, and scores a point. */
const CLOSE = 0.2;
/** The scarecrow spins round in the last part of its tell. */
const SPIN = 0.12;
const BACK_TIME = 0.18;
const WIPE = 0.8;

const AWAY = 0;
const TELL = 1;
const STARE = 2;
const BACK = 3;

type RGB = readonly [number, number, number];
const mix = (a: RGB, b: RGB, t: number): string =>
  `rgb(${Math.round(lerp(a[0], b[0], t))},${Math.round(lerp(a[1], b[1], t))},${Math.round(lerp(a[2], b[2], t))})`;

let hearts = MAX_LIVES;
let day = DAY_MAX;
let field = 0;
/** Where the crow is: 0 at the bottom of the field, 1 at the sack. */
let pos = 0;
let held = false;
let stun = 0;
/** From 1 to 0 while the screen changes to the next field. */
let wipe = 0;
let wiped = false;
let phase = AWAY;
let phaseT = 0;
let tellLen = 0.9;
/** The stare that comes next is the quick second look. */
let second = false;
/** The scarecrow does nothing until the crow has moved a little. */
let armed = false;
/** The first stare of a round costs no heart. */
let lesson = true;
/** After a catch, the next look does not come at once. */
let mercy = false;
/** From 0 (the back of the scarecrow) to 1 (its face). */
let facing = 0;
let taken: boolean[] = [];
let streak = 0;
/** Seconds of walking with no stop. */
let walkT = 0;
/** Seconds since the crow stopped after a real walk. */
let stopAge = 9;
let step = 0;
let stepSound = 0;
let shown = 0;
let scorePop = 0;
let peck = 0;
// Demo player.
let demoWait = 0;
let demoRel = -1;

const tellFor = (f: number): number => Math.max(0.33, 0.9 * Math.pow(0.84, f));
const giveFor = (f: number): number => Math.max(1.1, 2.4 - 0.3 * f);

interface Lay {
  horizon: number;
  /** The sack. */
  top: number;
  /** Where the crow stands at the sack, and where it starts. */
  end: number;
  bot: number;
  s: number;
}

function lay(g: Game): Lay {
  const s = 1 + ((g.h - 480) / 320) * 0.28;
  const horizon = clamp(g.h * 0.2, 96, 150);
  const top = horizon + 70 * s;
  return { horizon, top, end: top + 30 * s, bot: g.h - 58, s };
}

function gap(g: Game): number {
  const k = Math.min(field / 5, 1);
  return g.range(lerp(1.3, 0.6, k), lerp(2.8, 3.0, k));
}

function startTell(g: Game, quick: boolean): void {
  phase = TELL;
  tellLen = quick ? Math.max(0.3, tellFor(field) * 0.7) : lesson ? 1.15 : tellFor(field);
  phaseT = tellLen;
  second = quick;
  demoRel = -1;
  // A dry creak: the post turns.
  g.sfx.tone({ f: 190, to: 320, d: Math.min(0.2, tellLen * 0.5), type: 'sawtooth', v: 0.12 });
  g.sfx.tone({ f: 880, d: 0.05, type: 'square', v: 0.08, at: 0.02 });
}

function caught(g: Game, x: number, y: number): void {
  if (!lesson) hearts--;
  stun = 0.95;
  mercy = true;
  pos = Math.max(0, pos - 0.13);
  walkT = 0;
  stopAge = 9;
  streak = 0;
  // The scarecrow keeps its eyes on the crow for a moment, so the player sees why. The crow cannot move in that time.
  phaseT = 0.55;
  second = false;
  g.burst(x, y, '#1d1b2e', { n: 12, speed: 170, life: 0.6, size: 5, grav: 260 });
  g.pop(x, y - 44, 'Spotted!', '#ffe14a', 22);
  g.flash('#ffe14a', 0.25);
  g.shake(8);
  g.haptic(40);
  g.sfx.noise({ d: 0.16, v: 0.2, f: 2400 });
  g.sfx.tone({ f: 520, to: 300, d: 0.16, type: 'sawtooth', v: 0.2 });
  g.sfx.tone({ f: 470, to: 260, d: 0.18, type: 'sawtooth', v: 0.2, at: 0.17 });
  if (hearts <= 0) g.over();
}

function nextField(g: Game): void {
  field++;
  pos = 0;
  taken = COBS.map(() => false);
  phase = AWAY;
  phaseT = g.range(0.9, 1.8);
  facing = 0;
  second = false;
  stopAge = 9;
  walkT = 0;
}

function ellipse(ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, color: string): void {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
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

function drawStalks(g: Game, ctx: CanvasRenderingContext2D, L: Lay, dusk: number): void {
  const stem = mix([74, 140, 54], [38, 70, 60], dusk);
  const leaf = mix([110, 178, 66], [54, 92, 72], dusk);
  let row = 0;
  for (let y = L.top - 4; y < g.h + 34; y += 30) {
    row++;
    for (let j = 0; j < 8; j++) {
      const side = j < 4 ? -1 : 1;
      const k = j % 4;
      const seed = row * 7.31 + j * 3.17;
      const x = g.w / 2 + side * (g.w / 2 - 12 - k * 30 - (Math.sin(seed * 5.1) + 1) * 4);
      const tall = 36 + Math.sin(seed * 2.3) * 6;
      const sway = Math.sin(g.time * 1.3 + seed) * 2.5;
      line(ctx, x, y, x + sway, y - tall, 3, stem);
      ctx.strokeStyle = leaf;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x + sway * 0.4, y - tall * 0.45);
      ctx.quadraticCurveTo(x - 10, y - tall * 0.75, x - 14 + sway, y - tall * 0.5);
      ctx.moveTo(x + sway * 0.7, y - tall * 0.7);
      ctx.quadraticCurveTo(x + 10, y - tall * 1.02, x + 15 + sway, y - tall * 0.78);
      ctx.stroke();
      if (j % 3 === row % 3) ellipse(ctx, x + sway * 0.6 + 3, y - tall * 0.56, 3, 6, '#f3c545');
    }
  }
}

function drawCob(ctx: CanvasRenderingContext2D, x: number, y: number, t: number, s: number): void {
  ctx.save();
  ctx.translate(x, y + Math.sin(t) * 1.5);
  ctx.scale(s, s);
  circle(ctx, 0, 0, 16, 'rgba(255,236,140,0.25)');
  ctx.rotate(-0.4);
  tri(ctx, -9, 12, 0, -2, -3, 14, '#4f9a37');
  tri(ctx, 9, 12, 0, -2, 3, 14, '#62b043');
  fillRR(ctx, -5.5, -12, 11, 21, 5.5, '#ffd23f');
  ctx.fillStyle = 'rgba(190,118,18,0.5)';
  for (let r = 0; r < 4; r++) for (let c = 0; c < 2; c++) ctx.fillRect(-3.4 + c * 4, -8.5 + r * 4.4, 2.6, 2.6);
  ctx.restore();
}

function drawSack(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ellipse(ctx, 0, 14, 24, 6, 'rgba(0,0,0,0.22)');
  fillRR(ctx, -18, -10, 36, 26, 9, '#b98a4e');
  fillRR(ctx, -10, -19, 20, 12, 5, '#c99a5c');
  ellipse(ctx, 0, -18, 9, 3.5, '#ffd23f');
  line(ctx, -9, -9, 9, -9, 2.5, '#7b5326');
  ctx.strokeStyle = 'rgba(90,58,24,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-10, -2);
  ctx.lineTo(-6, 10);
  ctx.moveTo(4, -3);
  ctx.lineTo(7, 11);
  ctx.stroke();
  ctx.restore();
}

function drawScarecrow(g: Game, ctx: CanvasRenderingContext2D, L: Lay, crowAt: number): void {
  const x = g.w / 2;
  const telling = phase === TELL;
  const shake = telling ? Math.sin(g.time * 46) * 0.05 : 0;
  ctx.save();
  ctx.translate(x, L.horizon);
  ctx.scale(L.s, L.s);
  ellipse(ctx, 0, 47, 34, 8, '#80511f');
  fillRR(ctx, -4, -6, 8, 54, 3, '#6b4423');
  ctx.rotate(shake);
  const sx = Math.cos(facing * Math.PI);
  const front = sx < 0;
  ctx.scale(Math.max(0.12, Math.abs(sx)), 1);

  // The cross bar, the straw hands and the shirt.
  line(ctx, -56, -4, 56, -4, 7, '#6b4423');
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) line(ctx, side * 54, -4, side * (66 + (k % 2) * 3), -4 + (k - 1) * 7, 2.5, '#f0cf6a');
  }
  const shirt = front ? '#c8553d' : '#a8452f';
  fillRR(ctx, -50, -12, 100, 16, 7, shirt);
  fillRR(ctx, -19, -14, 38, 42, 8, shirt);
  for (let k = -2; k <= 2; k++) tri(ctx, k * 8 - 5, 26, k * 8 + 5, 26, k * 8, 35, shirt);
  for (let k = -2; k <= 2; k++) line(ctx, k * 8, 30, k * 8 + (k % 2 ? 2 : -2), 40, 2, '#f0cf6a');
  if (front) {
    circle(ctx, 0, 2, 2.6, '#3b2a1a');
    circle(ctx, 0, 13, 2.6, '#3b2a1a');
  } else {
    fillRR(ctx, -11, -2, 15, 13, 2, '#e9b44c');
    ctx.strokeStyle = '#3b2a1a';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(-9, 0, 11, 9);
    ctx.setLineDash([]);
  }

  // The head and the hat. The hat jumps a little during the tell.
  const hop = telling ? Math.abs(Math.sin(g.time * 30)) * 4 : 0;
  circle(ctx, 0, -32, 17, '#e6c98f');
  if (front) {
    const look = clamp((crowAt - L.horizon) / 400, 0, 1);
    for (const side of [-1, 1]) {
      circle(ctx, side * 7, -34, 6.5, '#fff');
      circle(ctx, side * 7, -33 + look * 2.5, 3.2, '#22160c');
    }
    tri(ctx, -3, -29, 3, -29, 0, -22, '#e8873a');
    ctx.strokeStyle = '#3b2a1a';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-8, -20);
    for (let k = 1; k <= 4; k++) ctx.lineTo(-8 + k * 4, -20 + (k % 2 ? 3 : 0));
    ctx.stroke();
  } else {
    line(ctx, -6, -24, 6, -22, 2, 'rgba(90,58,24,0.5)');
    line(ctx, -2, -40, 3, -30, 2, 'rgba(90,58,24,0.4)');
  }
  ctx.translate(0, -hop);
  ellipse(ctx, 0, -43, 28, 7, '#5b3a22');
  fillRR(ctx, -14, -66, 28, 24, 6, '#5b3a22');
  ctx.fillStyle = '#e9b44c';
  ctx.fillRect(-14, -51, 28, 5);
  ctx.restore();

  if (telling) {
    // The warning: a spiky mark with "!" next to the hat.
    const k = 1 + Math.sin(g.time * 24) * 0.12;
    const mx = x + 44 * L.s;
    const my = L.horizon - 46 * L.s;
    star(ctx, mx, my, 17 * k * L.s, 9, 0.68, g.time * 2);
    ctx.fillStyle = '#ffe14a';
    ctx.fill();
    ctx.font = font(22 * L.s);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#3b1f0a';
    ctx.fillText('!', mx, my + 1);
  }
}

function drawCrow(g: Game, ctx: CanvasRenderingContext2D, x: number, y: number, s: number, walking: boolean): void {
  const flap = stun > 0;
  const bob = walking ? Math.abs(Math.sin(step)) * 3 : 0;
  const stiff = phase === STARE && !walking && !flap;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ellipse(ctx, 0, 21, 16, 5, 'rgba(0,0,0,0.28)');
  ctx.translate(0, -bob - (flap ? 10 + Math.sin(g.time * 22) * 3 : 0) + (peck > 0 ? -Math.sin(peck * 18) * 4 : 0));
  ctx.rotate(walking ? Math.sin(step) * 0.1 : flap ? Math.sin(g.time * 26) * 0.2 : 0);
  const foot = walking ? Math.sin(step) * 3 : 0;
  line(ctx, -5, 14, -7 + foot, 21, 2.6, '#f2a03d');
  line(ctx, 5, 14, 7 - foot, 21, 2.6, '#f2a03d');
  tri(ctx, -9, 8, 9, 8, 0, 27, '#14121f');
  if (flap) {
    const up = Math.sin(g.time * 30) * 9;
    tri(ctx, -8, -6, -36, -12 - up, -12, 12, '#2a2842');
    tri(ctx, 8, -6, 36, -12 - up, 12, 12, '#2a2842');
  }
  ellipse(ctx, 0, 0, 14, 18, '#1d1b2e');
  ellipse(ctx, -5, 1, 6, 13, '#2a2842');
  ellipse(ctx, 5, 1, 6, 13, '#2a2842');
  ellipse(ctx, -3, -8, 5, 5, 'rgba(120,130,255,0.18)');
  circle(ctx, 0, -20, 10, '#1d1b2e');
  tri(ctx, 7, -24, 19, -20, 7, -16, '#f2a03d');
  circle(ctx, 4, -22, stiff ? 3.6 : 2.7, '#fff');
  circle(ctx, 4.6, -22, 1.3, '#111');
  ctx.restore();
}

createGame({
  bg: '#8f5c26',
  hint: 'hold',
  hud: false,
  space: true,

  hintAt(g) {
    return { x: g.w * 0.76, y: g.h * 0.84 };
  },

  start(g) {
    hearts = MAX_LIVES;
    day = DAY_MAX;
    field = 0;
    pos = 0;
    held = false;
    stun = 0;
    wipe = 0;
    wiped = false;
    phase = AWAY;
    phaseT = 0;
    tellLen = 0.9;
    second = false;
    armed = false;
    lesson = true;
    mercy = false;
    facing = 0;
    taken = COBS.map(() => false);
    streak = 0;
    walkT = 0;
    stopAge = 9;
    step = 0;
    stepSound = 0;
    shown = 0;
    scorePop = 0;
    peck = 0;
    demoWait = 0.5;
    demoRel = -1;
  },

  update(g, dt) {
    const L = lay(g);
    const cx = g.w / 2;
    scorePop = Math.max(0, scorePop - dt * 5);
    if (g.score !== shown) {
      shown = g.score;
      scorePop = 1;
    }
    peck = Math.max(0, peck - dt);
    stun = Math.max(0, stun - dt);

    if (wipe > 0) {
      // The change to the next field. The clock and the scarecrow wait.
      wipe = Math.max(0, wipe - dt / WIPE);
      if (wipe <= 0.5 && !wiped) {
        wiped = true;
        nextField(g);
      }
      return;
    }

    const walking = held && stun <= 0;
    if (walking) {
      pos += WALK * dt;
      walkT += dt;
      step += dt * 13;
      stepSound -= dt;
      if (stepSound <= 0) {
        stepSound = 0.17;
        g.sfx.tone({ f: 250, to: 180, d: 0.025, type: 'triangle', v: 0.07 });
      }
    } else {
      walkT = 0;
      stopAge += dt;
    }
    const y = lerp(L.bot, L.end, pos);

    // The scarecrow.
    if (!armed) {
      if (pos >= 0.1) {
        armed = true;
        startTell(g, false);
      }
    } else if (phase === AWAY) {
      phaseT -= dt;
      if (phaseT <= 0) startTell(g, second);
    } else if (phase === TELL) {
      phaseT -= dt;
      facing = clamp(1 - phaseT / SPIN, 0, 1);
      if (phaseT <= 0) {
        phase = STARE;
        phaseT = second ? 0.55 : 0.95 + 0.05 * Math.min(field, 5) + g.range(0, 0.25);
        facing = 1;
        g.sfx.thud();
        g.sfx.tone({ f: 96, to: 62, d: 0.3, type: 'sawtooth', v: 0.14 });
        if (!walking && stopAge <= CLOSE && stun <= 0) {
          g.add(1);
          g.pop(cx, y - 46 * L.s, '+1 Close!', '#fff', 20);
          g.sfx.coin();
          g.haptic(14);
        }
      }
    } else if (phase === STARE) {
      if (walking) {
        caught(g, cx, y);
        lesson = false;
        if (g.state !== 'playing') return;
      } else {
        phaseT -= dt;
        if (phaseT <= 0) {
          phase = BACK;
          phaseT = BACK_TIME;
          lesson = false;
        }
      }
    } else {
      phaseT -= dt;
      facing = clamp(phaseT / BACK_TIME, 0, 1);
      if (phaseT <= 0) {
        facing = 0;
        phase = AWAY;
        // From the third field, the scarecrow sometimes looks again at once.
        const again = !second && !mercy && field >= 2 && g.chance(Math.min(0.6, 0.3 + (field - 2) * 0.1));
        second = again;
        phaseT = again ? g.range(0.22, 0.45) : Math.max(gap(g), mercy ? 1.4 : 0);
        mercy = false;
      }
    }

    // Corn on the way, and the sack at the top.
    for (let i = 0; i < COBS.length; i++) {
      if (taken[i] || pos < COBS[i]!) continue;
      taken[i] = true;
      streak++;
      g.add(1);
      day = Math.min(DAY_MAX, day + giveFor(field));
      const cy = lerp(L.bot, L.end, COBS[i]!);
      g.sfx.blip(Math.min(streak - 1, 9));
      g.burst(cx, cy, '#ffd23f', { n: 8, speed: 130, life: 0.4, size: 4 });
      g.pop(cx + 26, cy - 8, '+1', '#fff', 18);
      g.haptic(8);
    }
    if (pos >= 1) {
      pos = 1;
      g.add(3);
      day = Math.min(DAY_MAX, day + 1);
      peck = 0.35;
      g.sfx.good();
      g.burst(cx, L.top - 8 * L.s, '#ffd23f', { n: 18, speed: 190, life: 0.6, size: 4, grav: 420 });
      g.pop(cx, L.top - 34 * L.s, '+3', '#ffe14a', 26);
      g.haptic(20);
      wipe = 1;
      wiped = false;
      phase = AWAY;
      facing = 0;
      return;
    }

    // Daylight. It does not run before the first touch.
    if (g.touched) {
      day -= dt;
      if (day <= 0) {
        day = 0;
        g.over('time');
      }
    }
  },

  draw(g, ctx) {
    const L = lay(g);
    const cx = g.w / 2;
    const dusk = 1 - clamp(day / DAY_MAX, 0, 1);
    const walking = held && stun <= 0 && wipe <= 0 && g.state === 'playing';

    // Sky, sun and hills. The sun goes down with the daylight.
    ctx.fillStyle = vgrad(ctx, 0, L.horizon + 10, mix([86, 176, 240], [44, 36, 92], dusk), mix([255, 236, 176], [255, 132, 78], dusk));
    ctx.fillRect(0, 0, g.w, L.horizon + 10);
    const sunY = lerp(L.horizon * 0.45, L.horizon + 2, dusk);
    circle(ctx, 292, sunY, 30, `rgba(255,236,150,${0.25 + dusk * 0.15})`);
    circle(ctx, 292, sunY, 19, mix([255, 244, 184], [255, 150, 80], dusk));
    ctx.fillStyle = mix([112, 158, 96], [58, 62, 92], dusk);
    ctx.beginPath();
    ctx.moveTo(0, L.horizon + 10);
    ctx.lineTo(0, L.horizon - 8);
    ctx.quadraticCurveTo(70, L.horizon - 30, 150, L.horizon - 4);
    ctx.quadraticCurveTo(250, L.horizon - 34, 360, L.horizon - 10);
    ctx.lineTo(360, L.horizon + 10);
    ctx.fill();

    // The field, with a path up the middle.
    ctx.fillStyle = vgrad(ctx, L.horizon, g.h, '#d7a04a', '#8f5c26');
    ctx.fillRect(0, L.horizon, g.w, g.h - L.horizon);
    ctx.fillStyle = 'rgba(255,226,160,0.2)';
    ctx.beginPath();
    ctx.moveTo(cx - 20, L.horizon + 40 * L.s);
    ctx.lineTo(cx + 20, L.horizon + 40 * L.s);
    ctx.lineTo(cx + 52, g.h);
    ctx.lineTo(cx - 52, g.h);
    ctx.fill();
    for (let fy = L.top + 12; fy < g.h; fy += 26) line(ctx, 0, fy, g.w, fy, 2, 'rgba(96,54,20,0.16)');
    drawStalks(g, ctx, L, dusk);

    for (let i = 0; i < COBS.length; i++) {
      if (!taken[i]) drawCob(ctx, cx, lerp(L.bot, L.end, COBS[i]!), g.time * 3 + i, L.s);
    }
    // Evening comes over the field.
    ctx.fillStyle = `rgba(30,16,70,${dusk * 0.34})`;
    ctx.fillRect(0, L.horizon, g.w, g.h - L.horizon);

    // What the scarecrow sees. It is on the screen only while a move would be seen.
    if (facing > 0.5) {
      const a = (facing - 0.5) * 2;
      const eye = L.horizon - 34 * L.s;
      ctx.fillStyle = `rgba(255,240,150,${0.3 * a})`;
      ctx.beginPath();
      ctx.moveTo(cx - 12, eye);
      ctx.lineTo(cx + 12, eye);
      ctx.lineTo(g.w + 70, g.h);
      ctx.lineTo(-70, g.h);
      ctx.fill();
      ctx.fillStyle = `rgba(255,250,210,${0.26 * a})`;
      ctx.beginPath();
      ctx.moveTo(cx - 6, eye);
      ctx.lineTo(cx + 6, eye);
      ctx.lineTo(cx + 84, g.h);
      ctx.lineTo(cx - 84, g.h);
      ctx.fill();
    }

    const y = lerp(L.bot, L.end, pos);
    drawScarecrow(g, ctx, L, y);
    drawSack(ctx, cx, L.top, L.s);
    drawCrow(g, ctx, cx, y, L.s * 1.05, walking);
    if (wipe > 0) {
      ctx.fillStyle = `rgba(22,12,34,${(1 - Math.abs(wipe - 0.5) * 2) * 0.95})`;
      ctx.fillRect(0, 0, g.w, g.h);
    }

    // The daylight bar, the score and the hearts.
    const low = day < DAY_MAX * 0.25;
    bar(ctx, 20, 11, g.w - 40, 9, day / DAY_MAX, low && Math.sin(g.time * 14) > 0 ? '#ff7a4a' : '#ffd23f', 'rgba(20,10,40,0.35)');
    ctx.save();
    ctx.translate(22, 48);
    ctx.scale(1 + scorePop * 0.25, 1 + scorePop * 0.25);
    ctx.font = font(40);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.fillText(String(g.score), 0, 3);
    ctx.fillStyle = '#fff';
    ctx.fillText(String(g.score), 0, 0);
    ctx.restore();
    lives(ctx, 30, 82, hearts, MAX_LIVES);
  },

  down() {
    held = true;
  },

  up() {
    // Only a stop after a real walk can be a close one.
    stopAge = walkT >= 0.3 ? 0 : 9;
    held = false;
  },

  cancel() {
    held = false;
    stopAge = 9;
  },

  demo(g, dt) {
    if (wipe > 0 || stun > 0) {
      if (held) g.release();
      demoWait = g.range(0.2, 0.4);
      return;
    }
    if (phase === TELL) {
      if (demoRel < 0) {
        // Seconds after the start of the tell at which the thumb lifts. A bold player waits for the last moment.
        const react = g.range(0.22, 0.4);
        demoRel = g.chance(0.5) ? Math.max(react, tellLen - g.range(0.05, 0.17)) : react + g.range(0, 0.2);
      }
      if (held && tellLen - phaseT >= demoRel) g.release();
    } else if (phase === STARE) {
      demoWait = g.range(0.2, 0.42);
    } else if (!held) {
      demoWait -= dt;
      if (demoWait <= 0) g.press(g.w * 0.76, g.h * 0.84);
    }
  },
});
