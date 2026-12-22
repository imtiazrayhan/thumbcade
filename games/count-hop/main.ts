import { TAU, bar, circle, clamp, createGame, ease, fillRR, lerp, poly, ring, text, vgrad, type Game } from '@thumbcade/kit';

/** Seconds on the clock at the start. It never holds more than this. */
const CLOCK = 30;
const PENALTY = 2;
/** Stones on each board. A short screen stops at fewer stones. */
const SIZES = [4, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12];
const BAR_X = 60;
const BAR_W = 240;
const BAR_Y = 106;
const SIGN_Y = 140;
const SIGN_TIME = 1.1;
const LEFT = 48;
const RIGHT = 312;
const TOP = 196;

const PLAY = 0;
const CLEAR = 1;

const MINT = '#b8f5d0';
const AMBER = '#ffb36b';
const CORAL = '#ff8a73';

interface Stone {
  /** Place in the pond, from 0 to 1 on each axis. */
  nx: number;
  ny: number;
  x: number;
  y: number;
  n: number;
  done: boolean;
  /** Wrong-tap wobble, from 1 to 0. */
  wobble: number;
  spin: number;
}

interface Ripple {
  x: number;
  y: number;
  t: number;
  big: boolean;
}

let stones: Stone[] = [];
/** Stone indexes in the order that the player must tap them. */
let order: number[] = [];
let nextI = 0;
let board = 0;
let down = false;
let clean = true;
let radius = 34;
let phase = PLAY;
let phaseT = 0;
/** From 0 to 1 while a new board comes up out of the water. */
let appear = 1;
/** Seconds left of the large direction sign. It shows when the direction of the count changes. */
let signT = 0;
let left = CLOCK;
let gain = 0;
let gainN = 0;
let tickIn = 0;
let ripples: Ripple[] = [];
let bug = { fx: 180, fy: 0, tx: 180, ty: 0, t: 1, dir: 1, land: 0 };
let demoWait = 0;

const bottom = (g: Game): number => g.h - 110;
const padY = (g: Game): number => g.h - 44;

function maxStones(g: Game): number {
  return g.h < 560 ? 8 : g.h < 700 ? 10 : 12;
}

/** Put the stones at their places for this screen height, and find the largest radius that keeps them apart. */
function settle(g: Game): void {
  let nearest = 999;
  for (const s of stones) {
    s.x = lerp(LEFT, RIGHT, s.nx);
    s.y = lerp(TOP, bottom(g), s.ny);
  }
  for (let i = 0; i < stones.length; i++) {
    for (let j = i + 1; j < stones.length; j++) {
      nearest = Math.min(nearest, Math.hypot(stones[i]!.x - stones[j]!.x, stones[i]!.y - stones[j]!.y));
    }
  }
  const most = stones.length <= 5 ? 40 : stones.length <= 8 || g.h > 680 ? 36 : 32;
  radius = clamp((nearest - 9) / 2, 20, most);
}

function scatter(g: Game, count: number): Array<{ nx: number; ny: number }> {
  const w = RIGHT - LEFT;
  const h = bottom(g) - TOP;
  let best: Array<{ nx: number; ny: number }> = [];
  let bestGap = -1;
  // Several tries. Keep the one where the two nearest stones are farthest apart.
  for (let attempt = 0; attempt < 6; attempt++) {
    const spots: Array<{ nx: number; ny: number }> = [];
    let gap = 999;
    for (let k = 0; k < count; k++) {
      let pick = { nx: g.rnd(), ny: g.rnd() };
      let pickGap = -1;
      for (let c = 0; c < 36; c++) {
        const cand = { nx: g.rnd(), ny: g.rnd() };
        let d = 999;
        for (const s of spots) d = Math.min(d, Math.hypot((cand.nx - s.nx) * w, (cand.ny - s.ny) * h));
        if (d > pickGap) {
          pickGap = d;
          pick = cand;
        }
      }
      spots.push(pick);
      if (k > 0) gap = Math.min(gap, pickGap);
    }
    if (gap > bestGap) {
      bestGap = gap;
      best = spots;
    }
  }
  return best;
}

function newBoard(g: Game): void {
  const count = Math.min(maxStones(g), SIZES[Math.min(board, SIZES.length - 1)]!);
  // The first three boards count 1, 2, 3. After that the numbers have gaps, and later some boards count down.
  const wasDown = down;
  down = board === 6 || (board > 6 && !wasDown && g.chance(0.45));
  const numbers: number[] = [];
  if (board < 3) {
    for (let i = 1; i <= count; i++) numbers.push(i);
  } else {
    const top = Math.min(99, count * 3 + (board - 3) * 5);
    while (numbers.length < count) {
      const n = g.int(1, top);
      if (!numbers.includes(n)) numbers.push(n);
    }
  }
  const spots = scatter(g, count);
  stones = spots.map((p, i) => ({
    nx: p.nx,
    ny: p.ny,
    x: 0,
    y: 0,
    n: numbers[i]!,
    done: false,
    wobble: 0,
    spin: g.rnd() * TAU,
  }));
  settle(g);
  order = stones.map((_, i) => i).sort((a, b) => (down ? stones[b]!.n - stones[a]!.n : stones[a]!.n - stones[b]!.n));
  nextI = 0;
  clean = true;
  phase = PLAY;
  phaseT = 0;
  appear = 0;
  if (down !== wasDown) signT = SIGN_TIME;
  demoWait = g.range(0.55, 0.8) + (board === 0 ? 0.5 : 0);
}

function bugPos(): { x: number; y: number; lift: number } {
  const t = ease.inOut(clamp(bug.t, 0, 1));
  const far = Math.hypot(bug.tx - bug.fx, bug.ty - bug.fy);
  const lift = Math.sin(clamp(bug.t, 0, 1) * Math.PI) * clamp(far * 0.3, 16, 60);
  return { x: lerp(bug.fx, bug.tx, t), y: lerp(bug.fy, bug.ty, t), lift };
}

function hopTo(x: number, y: number): void {
  const p = bugPos();
  bug.fx = p.x;
  bug.fy = p.y;
  bug.tx = x;
  bug.ty = y;
  bug.t = 0;
  if (Math.abs(x - p.x) > 4) bug.dir = x > p.x ? 1 : -1;
}

function stoneAt(x: number, y: number): number {
  let pick = -1;
  let best = radius + 16;
  for (let i = 0; i < stones.length; i++) {
    const s = stones[i]!;
    const d = Math.hypot(x - s.x, y - s.y);
    if (d < best) {
      best = d;
      pick = i;
    }
  }
  return pick;
}

function tap(g: Game, x: number, y: number): void {
  const i = phase === PLAY ? stoneAt(x, y) : -1;
  if (i < 0 || stones[i]!.done) {
    // Water. Nothing is lost.
    if (y > BAR_Y + 40) ripples.push({ x, y, t: 0, big: false });
    g.sfx.tone({ f: 300, to: 180, d: 0.06, type: 'sine', v: 0.1 });
    return;
  }
  const s = stones[i]!;
  if (i !== order[nextI]) {
    s.wobble = 1;
    clean = false;
    left -= PENALTY;
    g.sfx.bad();
    g.shake(6);
    g.haptic(30);
    g.flash('#ff3b2f', 0.12);
    g.pop(s.x, s.y - radius - 12, '-2s', CORAL, 22);
    return;
  }
  s.done = true;
  hopTo(s.x, s.y);
  nextI++;
  g.add(1);
  g.sfx.blip(Math.min(nextI - 1, 9));
  g.haptic(9);
  g.burst(s.x, s.y, '#e6fdff', { n: 8, speed: 130, life: 0.35, grav: 0, size: 3 });
  ripples.push({ x: s.x, y: s.y, t: 0, big: true });
  if (nextI < stones.length) return;

  // The board is clear.
  const bonus = clean ? 3 : 2;
  g.add(bonus);
  g.sfx.good();
  g.pop(s.x, s.y - radius - 30, clean ? '+3 Clean' : '+2', clean ? '#ffffff' : MINT, 24);
  // Each clear gives time back, but less on each second board. In the end the clock wins.
  const back = Math.max(1, 5 - Math.floor(board / 2));
  left = Math.min(CLOCK, left + back);
  gain = 1;
  gainN = back;
  board++;
  phase = CLEAR;
  phaseT = 0;
}

/** Bars that grow or shrink, and an arrow: count up, or count down. */
function drawSign(ctx: CanvasRenderingContext2D, cx: number, cy: number, s: number, isDown: boolean): void {
  const color = isDown ? AMBER : MINT;
  const x0 = cx - 31 * s;
  ctx.fillStyle = color;
  for (let i = 0; i < 4; i++) {
    const h = (6 + (isDown ? 3 - i : i) * 5) * s;
    ctx.fillRect(x0 + i * 10 * s, cy + 10 * s - h, 7 * s, h);
  }
  const ax = x0 + 46 * s;
  ctx.beginPath();
  ctx.moveTo(ax, cy - 7 * s);
  ctx.lineTo(ax + 12 * s, cy);
  ctx.lineTo(ax, cy + 7 * s);
  ctx.closePath();
  ctx.fill();
}

function drawLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, turn: number, alpha: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, r, 0.28, TAU - 0.28);
  ctx.closePath();
  ctx.fillStyle = '#0b3f52';
  ctx.fill();
  ctx.translate(-2, -4);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, r, 0.28, TAU - 0.28);
  ctx.closePath();
  ctx.fillStyle = '#3fae6a';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  for (let i = 1; i <= 4; i++) {
    const a = 0.28 + (i / 5) * (TAU - 0.56);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * r * 0.82, Math.sin(a) * r * 0.82);
    ctx.stroke();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawStone(g: Game, ctx: CanvasRenderingContext2D, s: Stone, i: number): void {
  // Stones come up one after the other, and go under together when the board is clear.
  let k = ease.outBack(clamp(appear * (1 + stones.length * 0.09) - i * 0.09, 0, 1));
  if (phase === CLEAR) k = 1 - ease.inCubic(clamp(phaseT / 0.28, 0, 1));
  if (k <= 0.01) return;
  const r = radius * k * (s.done ? 0.9 : 1);
  const x = s.x + Math.sin(s.wobble * 24) * s.wobble * 7;
  const y = s.y + (s.done ? 3 : Math.sin(g.time * 1.6 + s.spin) * 1.5);
  const sides = down ? 6 : 0;

  const shape = (cx: number, cy: number, rr: number): void => {
    if (sides) poly(ctx, cx, cy, rr * 1.1, sides, s.spin * 0.08 + Math.PI / 6);
    else {
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, TAU);
    }
  };

  if (s.done) {
    // Under the water now: flat, dark and with a faint number.
    ctx.globalAlpha = 0.55;
    shape(x, y, r);
    ctx.fillStyle = '#0d4a60';
    ctx.fill();
    // The stone under the cricket shows no number: the two would mix.
    if (i !== order[nextI - 1]) {
      ctx.globalAlpha = 0.4;
      text(ctx, s.n, x, y + 1, r * (s.n > 9 ? 0.78 : 0.95), '#bfe9f2');
    }
    ctx.globalAlpha = 1;
    return;
  }

  shape(x + 2, y + 7, r);
  ctx.fillStyle = 'rgba(4,38,54,0.5)';
  ctx.fill();
  shape(x, y, r);
  ctx.fillStyle = down ? vgrad(ctx, y - r, y + r, '#5e7399', '#33456b') : vgrad(ctx, y - r, y + r, '#f6efdc', '#b9ab8d');
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = down ? AMBER : 'rgba(255,255,255,0.55)';
  ctx.stroke();
  // A lighter patch on top, so the stone looks round.
  ctx.globalAlpha = down ? 0.12 : 0.4;
  ctx.beginPath();
  ctx.ellipse(x - r * 0.2, y - r * 0.42, r * 0.5, r * 0.22, -0.3, 0, TAU);
  ctx.fillStyle = '#fff';
  ctx.fill();
  ctx.globalAlpha = 1;
  text(ctx, s.n, x, y + 2, r * (s.n > 9 ? 0.82 : 1), down ? '#fff5e3' : '#2a3340');

  if (s.wobble > 0) {
    ctx.globalAlpha = s.wobble;
    ring(ctx, x, y, r + 4, 4, CORAL);
    ctx.globalAlpha = 1;
  }
}

function drawBug(ctx: CanvasRenderingContext2D): void {
  const p = bugPos();
  const air = bug.t < 1;
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + 7, 15 - p.lift * 0.1, 5, 0, 0, TAU);
  ctx.fillStyle = '#04202c';
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.translate(p.x, p.y - p.lift);
  ctx.scale(bug.dir, 1);
  // A short squash when it lands.
  ctx.scale(1 + bug.land * 0.18, 1 - bug.land * 0.22);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Back legs: folded on a stone, straight in the air.
  ctx.strokeStyle = '#3f8f2f';
  ctx.lineWidth = 4;
  ctx.beginPath();
  if (air) {
    ctx.moveTo(-6, 0);
    ctx.lineTo(-20, 6);
    ctx.lineTo(-30, 14);
  } else {
    ctx.moveTo(-5, -1);
    ctx.lineTo(-15, -15);
    ctx.lineTo(-21, 6);
  }
  ctx.stroke();
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(5, 2);
  ctx.lineTo(9, 8);
  ctx.moveTo(-1, 3);
  ctx.lineTo(0, 9);
  ctx.stroke();

  // Body, wing line and head.
  ctx.beginPath();
  ctx.ellipse(-2, -3, 14, 7.5, -0.12, 0, TAU);
  ctx.fillStyle = '#8fdd52';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(-4, -6, 10, 3.5, -0.12, Math.PI, TAU);
  ctx.fillStyle = '#c9f58f';
  ctx.fill();
  circle(ctx, 11, -6, 6.5, '#a6ea66');
  circle(ctx, 13, -8, 2.6, '#fff');
  circle(ctx, 13.8, -8, 1.3, '#10301a');
  // Antennae.
  ctx.strokeStyle = '#3f8f2f';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(13, -12);
  ctx.quadraticCurveTo(20, -24, 28, -22);
  ctx.moveTo(11, -12);
  ctx.quadraticCurveTo(14, -26, 22, -28);
  ctx.stroke();
  ctx.restore();
}

createGame({
  bg: '#0f5a70',
  hint: 'tap',

  hintAt() {
    const s = stones[order[0] ?? 0];
    return s ? { x: s.x + radius * 0.64, y: s.y + radius * 0.7 } : { x: 180, y: 320 };
  },

  start(g) {
    board = 0;
    down = false;
    left = CLOCK;
    gain = 0;
    tickIn = 0;
    signT = 0;
    ripples = [];
    newBoard(g);
    // The first board is there from the first frame.
    appear = 1;
    bug = { fx: 180, fy: padY(g), tx: 180, ty: padY(g), t: 1, dir: 1, land: 0 };
  },

  resize(g) {
    settle(g);
  },

  update(g, dt) {
    appear = Math.min(1, appear + dt / 0.32);
    signT = Math.max(0, signT - dt);
    gain = Math.max(0, gain - dt * 1.1);
    for (const s of stones) s.wobble = Math.max(0, s.wobble - dt * 2.6);
    for (const r of ripples) r.t += dt * 1.6;
    ripples = ripples.filter((r) => r.t < 1);
    if (bug.t < 1) {
      bug.t += dt / 0.2;
      if (bug.t >= 1) {
        bug.t = 1;
        bug.land = 1;
      }
    }
    bug.land = Math.max(0, bug.land - dt * 5);

    if (phase === CLEAR) {
      phaseT += dt;
      if (phaseT >= 0.3) {
        newBoard(g);
        hopTo(180, padY(g));
      }
      return;
    }
    // The clock waits for the first touch of the round, for a new board to come up, and for the large sign.
    if (appear < 1 || signT > 0 || (board === 0 && nextI === 0 && !g.touched)) return;
    left -= dt;
    if (left <= 0) {
      left = 0;
      g.over('time');
      return;
    }
    if (left < 5) {
      tickIn -= dt;
      if (tickIn <= 0) {
        tickIn = 0.25;
        g.sfx.tick();
      }
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#22939a', '#0a3f5c');
    ctx.fillRect(0, 0, g.w, g.h);
    // Light on the water.
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    for (let i = 0; i < 7; i++) {
      const y = 170 + (i * (g.h - 190)) / 6;
      ctx.beginPath();
      for (let x = -20; x <= 380; x += 20) {
        const yy = y + Math.sin(x * 0.03 + g.time * 0.8 + i * 1.7) * 5;
        if (x === -20) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    drawLeaf(ctx, 16, g.h - 30, 46, 0.4, 0.55);
    drawLeaf(ctx, 352, 178, 34, 2.6, 0.5);
    drawLeaf(ctx, 180, padY(g) + 6, 34, -Math.PI / 2 + Math.sin(g.time * 0.7) * 0.05, 1);

    for (const r of ripples) {
      ctx.globalAlpha = (1 - r.t) * 0.5;
      ring(ctx, r.x, r.y, (r.big ? radius : 6) + r.t * (r.big ? 26 : 22), 2.5, '#dffbff');
    }
    ctx.globalAlpha = 1;

    // The first stone of the first board pulses until the player taps it.
    if (board === 0 && nextI === 0 && phase === PLAY) {
      const s = stones[order[0]!]!;
      const p = (g.time * 0.9) % 1;
      ctx.globalAlpha = (1 - p) * 0.8;
      ring(ctx, s.x, s.y, radius + 4 + p * 18, 3.5, '#ffffff');
      ctx.globalAlpha = 1;
    }
    for (let i = 0; i < stones.length; i++) if (stones[i]!.done) drawStone(g, ctx, stones[i]!, i);
    for (let i = 0; i < stones.length; i++) if (!stones[i]!.done) drawStone(g, ctx, stones[i]!, i);
    drawBug(ctx);

    // The clock, and the sign that shows the direction of the count.
    const frac = clamp(left / CLOCK, 0, 1);
    bar(ctx, BAR_X, BAR_Y, BAR_W, 10, frac, frac < 0.2 ? CORAL : gain > 0 ? '#ffffff' : MINT);
    if (gain > 0) {
      ctx.globalAlpha = Math.min(1, gain * 2.5);
      text(ctx, `+${gainN}s`, BAR_X + BAR_W + 9, BAR_Y + 5, 16, MINT, 'left');
      ctx.globalAlpha = 1;
    }
    // A new direction: the sign shows large over the pond, and then flies up to its place.
    const p = 1 - signT / SIGN_TIME;
    const fly = signT > 0 ? ease.inOut(clamp((p - 0.5) / 0.5, 0, 1)) : 1;
    const cy = lerp((TOP + bottom(g)) / 2, SIGN_Y, fly);
    const k = lerp(2.7, 1, fly);
    ctx.globalAlpha = signT > 0 ? clamp(p / 0.12, 0, 1) : 1;
    fillRR(ctx, 180 - 46 * k, cy - 17 * k, 92 * k, 34 * k, 17 * k, down ? `rgba(80,40,0,${lerp(0.82, 0.5, fly)})` : `rgba(4,38,54,${lerp(0.82, 0.42, fly)})`);
    drawSign(ctx, 180, cy, k, down);
    ctx.globalAlpha = 1;
  },

  down(g, x, y) {
    tap(g, x, y);
  },

  demo(g, dt) {
    if (g.pointer.down) {
      g.release();
      return;
    }
    if (phase !== PLAY || appear < 1) return;
    demoWait -= dt;
    if (demoWait > 0) return;
    let i = order[nextI]!;
    // Now and then it reads a number wrong and takes the next one in the count.
    if (nextI < stones.length - 1 && g.chance(0.03)) i = order[nextI + 1]!;
    const s = stones[i]!;
    g.press(s.x + g.range(-0.35, 0.35) * radius, s.y + g.range(-0.35, 0.35) * radius);
    demoWait = g.range(0.3, 0.6) + stones.length * 0.028;
  },
});
