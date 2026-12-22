import { bar, circle, clamp, createGame, ease, fillRR, font, line, rrect, vgrad, type Game } from '@thumbcade/kit';

type Op = '+' | '−' | '×';

interface Sum {
  a: number;
  b: number;
  op: Op;
  /** The result on the card. It can be wrong. */
  shown: number;
  truth: number;
}

const INK = '#1b2256';
const SOFT_INK = '#7d82b3';
const PAPER = '#fff6e3';
const YES = '#2ecf8e';
const YES_DARK = '#188a5d';
const NO = '#ff5c74';
const NO_DARK = '#c2314e';
const GOLD = '#ffc93c';
const PAD = 12;
const BAR_Y = 104;
const CARD_W = 316;
/** Seconds for the first sum. A new player must have time to read the screen. */
const FIRST_LIMIT = 10;

let cur: Sum = { a: 1, b: 1, op: '+', shown: 2, truth: 2 };
/** The card that was just answered, on its way off the screen. */
let gone: { sum: Sum; dir: number; t: number } | null = null;
let cardIn = 1;
let limit = FIRST_LIMIT;
let left = FIRST_LIMIT;
let streak = 0;
/** How many sums in a row were all true, or all false. */
let run = 0;
let pressL = 0;
let pressR = 0;
/** The pointer that is down gave an answer already. */
let spent = false;
let tickIn = 0;
let demoWait = 0;
let demoSlip = false;

const isTrue = (): boolean => cur.shown === cur.truth;
const limitAt = (n: number): number => (n === 0 ? FIRST_LIMIT : 1.4 + 2.1 * Math.exp(-n / 22));
const btnH = (g: Game): number => clamp(g.h * 0.25, 118, 176);
const btnTop = (g: Game): number => g.h - PAD - btnH(g);
const cardH = (g: Game): number => clamp(btnTop(g) - BAR_Y - 70, 130, 250);
const cardY = (g: Game): number => (BAR_Y + 14 + btnTop(g)) / 2 - 4;

function makeSum(g: Game, level: number): Sum {
  let a: number;
  let b: number;
  let op: Op;
  if (level === 2) {
    op = '×';
    a = g.int(2, 9);
    b = g.int(2, 5);
    if (g.chance(0.5)) [a, b] = [b, a];
  } else {
    op = g.chance(0.5) ? '+' : '−';
    if (level === 0) {
      // Within 10.
      a = op === '+' ? g.int(1, 9) : g.int(2, 10);
      b = op === '+' ? g.int(1, 10 - a) : g.int(1, a - 1);
    } else if (level === 1) {
      // Within 20, and across 10 most of the time.
      a = op === '+' ? g.int(4, 14) : g.int(11, 20);
      b = op === '+' ? g.int(Math.max(3, 11 - a), 20 - a) : g.int(3, a - 3);
    } else {
      // Two digits.
      a = op === '+' ? g.int(12, 78) : g.int(31, 99);
      b = op === '+' ? g.int(11, 99 - a) : g.int(12, a - 11);
    }
  }
  const truth = op === '+' ? a + b : op === '−' ? a - b : a * b;
  return { a, b, op, shown: truth, truth };
}

/** A wrong result that looks possible: off by 1, 2 or 10, or with its two digits swapped. */
function wrongResult(g: Game, s: Sum): number {
  const t = s.truth;
  const opts: number[] = [];
  const add = (v: number): void => {
    // "9 − 4 = 12" is too easy to see. The wrong result stays on the correct side of the numbers.
    const fits = s.op === '−' ? v < s.a : v > Math.max(s.a, s.b);
    if (v >= 0 && v !== t && fits && !opts.includes(v)) opts.push(v);
  };
  add(t + 1);
  add(t - 1);
  add(t + 2);
  add(t - 2);
  if (t >= 10) {
    add(t + 10);
    add(t - 10);
  }
  if (t >= 12 && t < 100 && t % 10 !== 0) add((t % 10) * 10 + Math.floor(t / 10));
  return g.pick(opts);
}

function nextSum(g: Game): void {
  const n = g.score;
  let level = n < 6 ? 0 : n < 14 ? 1 : n < 24 ? 2 : 3;
  // Some sums come from the level before, so a new level is not a wall.
  if (level > 0 && g.chance(0.3)) level--;
  const last = cur;
  let s = makeSum(g, level);
  while (s.a === last.a && s.b === last.b && s.op === last.op) s = makeSum(g, level);
  // About half of the sums are true, and never more than three of one kind in a row.
  const wasTrue = last.shown === last.truth;
  let truth = g.chance(0.5);
  if (run >= 3) truth = !wasTrue;
  run = run > 0 && truth === wasTrue ? run + 1 : 1;
  if (!truth) s.shown = wrongResult(g, s);
  cur = s;
  cardIn = 0;
  limit = limitAt(n);
  left = limit;
  tickIn = 0;
  demoWait = g.range(0.45, 0.9);
  // The demo player goes too fast now and then, like a person does.
  demoSlip = n >= 14 && g.chance(0.04);
}

function answer(g: Game, saysTrue: boolean): void {
  if (saysTrue) pressR = 1;
  else pressL = 1;
  if (saysTrue !== isTrue()) {
    g.over();
    return;
  }
  streak++;
  g.add(1);
  // The notes rise for the first ten answers, then go around the top of the scale.
  g.sfx.blip(streak < 10 ? streak : 5 + (streak % 5));
  g.haptic(10);
  g.burst(saysTrue ? g.w * 0.75 : g.w * 0.25, btnTop(g) + btnH(g) / 2, '#fff', { n: 8, speed: 170, life: 0.35, grav: 0 });
  gone = { sum: cur, dir: saysTrue ? 1 : -1, t: 0 };
  nextSum(g);
}

function checkMark(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, width: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x - s, y + s * 0.08);
  ctx.lineTo(x - s * 0.32, y + s * 0.72);
  ctx.lineTo(x + s, y - s * 0.66);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

function crossMark(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, width: number, color: string): void {
  line(ctx, x - s, y - s, x + s, y + s, width, color);
  line(ctx, x - s, y + s, x + s, y - s, width, color);
}

/**
 * One card, drawn around the point 0, 0. `stamp` marks the sum as true or false.
 * `fix` strikes a wrong result and writes the correct one under it.
 */
function drawCard(ctx: CanvasRenderingContext2D, h: number, s: Sum, stamp: boolean, fix: boolean): void {
  fillRR(ctx, -CARD_W / 2, -h / 2 + 7, CARD_W, h, 26, 'rgba(6,8,40,0.3)');
  fillRR(ctx, -CARD_W / 2, -h / 2, CARD_W, h, 26, PAPER);

  const parts = [String(s.a), s.op, String(s.b), '=', String(s.shown)];
  let size = 64;
  let gap = 0;
  let widths: number[] = [];
  let total = 0;
  // Two-digit sums are long. Make the text smaller until it fits the card.
  for (;;) {
    ctx.font = font(size);
    gap = size * 0.24;
    // The signs are drawn as shapes, so they all have the same weight and width.
    widths = parts.map((p, i) => (i % 2 === 1 ? size * 0.5 : ctx.measureText(p).width));
    total = widths.reduce((sum, w) => sum + w, 0) + gap * (parts.length - 1);
    if (total <= CARD_W - 44 || size <= 30) break;
    size -= 2;
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let x = -total / 2;
  const wrong = s.shown !== s.truth;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const w = widths[i]!;
    if (i % 2 === 1) {
      const mx = x + w / 2;
      const r = w / 2 - size * 0.06;
      const lw = size * 0.13;
      if (p === '=') {
        line(ctx, mx - r, -size * 0.12, mx + r, -size * 0.12, lw, SOFT_INK);
        line(ctx, mx - r, size * 0.12, mx + r, size * 0.12, lw, SOFT_INK);
      } else if (p === '×') {
        line(ctx, mx - r * 0.78, -r * 0.78, mx + r * 0.78, r * 0.78, lw, SOFT_INK);
        line(ctx, mx - r * 0.78, r * 0.78, mx + r * 0.78, -r * 0.78, lw, SOFT_INK);
      } else {
        line(ctx, mx - r, 0, mx + r, 0, lw, SOFT_INK);
        if (p === '+') line(ctx, mx, -r, mx, r, lw, SOFT_INK);
      }
    } else {
      ctx.fillStyle = INK;
      ctx.fillText(p, x, 2);
    }
    if (i === parts.length - 1 && fix && wrong) {
      line(ctx, x - 5, size * 0.16, x + w + 5, -size * 0.12, 6, NO);
      ctx.font = font(size * 0.62);
      ctx.textAlign = 'center';
      ctx.fillStyle = YES_DARK;
      ctx.fillText(String(s.truth), x + w / 2, size * 0.86);
    }
    x += w + gap;
  }

  if (stamp) {
    const bx = CARD_W / 2 - 34;
    const by = -h / 2 + 34;
    circle(ctx, bx, by, 21, wrong ? NO : YES);
    if (wrong) crossMark(ctx, bx, by, 8, 5, '#fff');
    else checkMark(ctx, bx, by + 1, 10, 5, '#fff');
  }
}

function drawButton(ctx: CanvasRenderingContext2D, g: Game, right: boolean, press: number, state: number): void {
  const w = (g.w - PAD * 3) / 2;
  const h = btnH(g) - 8;
  const x = right ? PAD * 2 + w : PAD;
  const y = btnTop(g);
  const d = press * 6;
  // After the round, the wrong choice goes pale and the correct one gets a ring.
  const alpha = state < 0 ? 0.4 : 1;
  ctx.globalAlpha = alpha;
  fillRR(ctx, x, y + 8, w, h, 30, right ? YES_DARK : NO_DARK);
  fillRR(ctx, x, y + d, w, h, 30, right ? YES : NO);
  ctx.globalAlpha = alpha * 0.16;
  fillRR(ctx, x + 9, y + d + 8, w - 18, h * 0.34, 22, '#fff');
  ctx.globalAlpha = alpha;
  const cx = x + w / 2;
  const cy = y + d + h / 2;
  const s = Math.min(30, h * 0.24);
  // The two buttons have different shapes on them, not only different colors.
  if (right) checkMark(ctx, cx, cy + 2, s * 1.15, 13, '#fff');
  else crossMark(ctx, cx, cy, s, 13, '#fff');
  ctx.globalAlpha = 1;
  if (state > 0) {
    rrect(ctx, x - 4, y - 4, w + 8, h + 16, 33);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
  }
}

createGame({
  bg: '#141a4a',
  hint: 'tap',
  arrows: true,

  hintAt(g) {
    return { x: isTrue() ? g.w * 0.75 : g.w * 0.25, y: btnTop(g) + btnH(g) * 0.5 };
  },

  start(g) {
    cur = { a: 0, b: 0, op: '+', shown: 0, truth: 0 };
    gone = null;
    streak = 0;
    run = 0;
    pressL = 0;
    pressR = 0;
    spent = false;
    nextSum(g);
    cardIn = 1;
  },

  update(g, dt) {
    cardIn = Math.min(1, cardIn + dt / 0.22);
    if (gone) {
      gone.t += dt / 0.28;
      if (gone.t >= 1) gone = null;
    }
    pressL = Math.max(0, pressL - dt * 6);
    pressR = Math.max(0, pressR - dt * 6);

    left -= dt;
    if (left <= 0) {
      left = 0;
      g.over();
      return;
    }
    if (left < limit * 0.3) {
      tickIn -= dt;
      if (tickIn <= 0) {
        tickIn = 0.2;
        g.sfx.tick();
      }
    }
  },

  draw(g, ctx) {
    const over = g.state === 'over';
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#222c80', '#0d1238');
    ctx.fillRect(0, 0, g.w, g.h);
    // Squared paper, very faint.
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let x = 30; x < g.w; x += 30) ctx.fillRect(x, 0, 1, g.h);
    for (let y = 30; y < g.h; y += 30) ctx.fillRect(0, y, g.w, 1);

    const frac = clamp(left / limit, 0, 1);
    bar(ctx, 40, BAR_Y, g.w - 80, 10, frac, frac < 0.3 ? NO : GOLD);

    // The deck under the card.
    const h = cardH(g);
    const y = cardY(g);
    fillRR(ctx, g.w / 2 - CARD_W / 2 + 22, y - h / 2 + 14, CARD_W - 44, h, 26, 'rgba(255,246,227,0.22)');
    fillRR(ctx, g.w / 2 - CARD_W / 2 + 11, y - h / 2 + 7, CARD_W - 22, h, 26, 'rgba(255,246,227,0.5)');

    // The new card comes up from the deck.
    const k = ease.outBack(cardIn);
    ctx.save();
    ctx.translate(g.w / 2, y + (1 - k) * 12);
    ctx.scale(0.9 + 0.1 * k, 0.9 + 0.1 * k);
    drawCard(ctx, h, cur, over, over);
    ctx.restore();

    // The answered card flies off to the side of the button that was used.
    if (gone) {
      const t = ease.inCubic(gone.t);
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.translate(g.w / 2 + gone.dir * (gone.t * 150 + t * 260), y - gone.t * 26);
      ctx.rotate(gone.dir * gone.t * 0.42);
      drawCard(ctx, h, gone.sum, true, false);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    drawButton(ctx, g, false, pressL, over ? (isTrue() ? -1 : 1) : 0);
    drawButton(ctx, g, true, pressR, over ? (isTrue() ? 1 : -1) : 0);
  },

  down(g, x, y) {
    spent = false;
    if (y < btnTop(g) - 8) return;
    spent = true;
    answer(g, x > g.w / 2);
  },

  swipe(g, dir) {
    if (dir !== 'left' && dir !== 'right') return;
    // One touch gives one answer. A tap on a button that slides a little must not answer the next sum too.
    if (g.pointer.down && spent) return;
    spent = true;
    answer(g, dir === 'right');
  },

  demo(g, dt) {
    if (g.pointer.down) {
      g.release();
      return;
    }
    demoWait -= dt;
    if (demoWait > 0) return;
    const says = demoSlip ? !isTrue() : isTrue();
    g.press(says ? g.w * 0.75 : g.w * 0.25, btnTop(g) + btnH(g) / 2);
  },
});
