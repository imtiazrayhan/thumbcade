import { bar, clamp, createGame, ease, fillRR, font, lerp, line, lives, rrect, text, vgrad, type Game } from '@thumbcade/kit';
import { W4, W5, W6 } from './words';

interface Entry {
  word: string;
  /** Index of the missing letter. */
  gap: number;
  /** Letters that can be wrong keys. None of them makes a real word in the gap. */
  wrong: string;
}

const parse = (list: string): Entry[] =>
  list.split(' ').map((e) => {
    const i = e.search(/\d/);
    return { word: e.slice(0, i).toUpperCase(), gap: Number(e[i]), wrong: e.slice(i + 1).toUpperCase() };
  });

/** Words of 4, 5 and 6 letters. */
const LISTS = [parse(W4), parse(W5), parse(W6)];

const MAX_LIVES = 3;
const KEY_W = 150;
const KEY_GAP_X = 16;
const KEY_GAP_Y = 14;
const KEY_LEFT = (360 - KEY_W * 2 - KEY_GAP_X) / 2;
const BAR_X = 60;
const BAR_W = 240;
const BAR_Y = 106;
/** An answer in this first share of the time is quick and scores 2. */
const QUICK = 1 / 3;

const ASK = 0;
const RIGHT = 1;
const WRONG = 2;
/** Seconds that the answer stays on the board before the next word. */
const HOLD_RIGHT = 0.46;
const HOLD_WRONG = 1.05;

const CHALK = '#f4f7ee';
const YELLOW = '#ffd873';
const CORAL = '#ff8a73';
const MINT = '#7fe6ae';
const BOARD_DARK = '#0c2f25';

let cur: Entry = LISTS[0]![0]!;
let keys: string[] = [];
let right = 0;
let phase = ASK;
let phaseT = 0;
/** Seconds since the word was complete on the board. */
let age = 0;
let intro = 0;
let left = 0;
let limit = 6;
let hearts = MAX_LIVES;
let solved = 0;
let misses = 0;
let streak = 0;
let tickIn = 0;
/** The wrong key that the player touched, or -1. */
let picked = -1;
let quick = false;
let keyFx = [0, 0, 0, 0];
let used = new Set<string>();
let demoAt = 0;
let demoKey = 0;

let keyH = 80;
let keysTop = 400;
let wordY = 250;

function layout(g: Game): void {
  keyH = clamp(g.h * 0.135, 64, 96);
  const bottom = clamp(g.h * 0.07, 22, 70);
  keysTop = g.h - keyH * 2 - KEY_GAP_Y - bottom;
  wordY = (158 + keysTop) / 2 + 4;
}

function keyRect(i: number): { x: number; y: number; w: number; h: number } {
  return {
    x: KEY_LEFT + (i % 2) * (KEY_W + KEY_GAP_X),
    y: keysTop + Math.floor(i / 2) * (keyH + KEY_GAP_Y),
    w: KEY_W,
    h: keyH,
  };
}

/** Size of one letter place and the left edge of the word. */
function wordBox(n: number): { size: number; pitch: number; x0: number } {
  const size = n <= 4 ? 70 : n === 5 ? 58 : 50;
  const pitch = size + (n <= 4 ? 10 : 7);
  return { size, pitch, x0: 180 - ((n - 1) * pitch) / 2 };
}

function gapX(): number {
  const b = wordBox(cur.word.length);
  return b.x0 + cur.gap * b.pitch;
}

/** The clock does not run on the first word until the player touches the screen. */
const waiting = (g: Game): boolean => solved === 0 && misses === 0 && !g.touched;

function nextWord(g: Game): void {
  let size = 0;
  const r = g.rnd();
  if (solved >= 20) size = r < 0.1 ? 0 : r < 0.5 ? 1 : 2;
  else if (solved >= 12) size = r < 0.15 ? 0 : r < 0.85 ? 1 : 2;
  else if (solved >= 5) size = r < 0.6 ? 1 : 0;
  const list = LISTS[size]!;
  let e = g.pick(list);
  for (let n = 0; n < 30 && used.has(e.word); n++) e = g.pick(list);
  used.add(e.word);
  cur = e;

  // Three wrong keys and the right key, in a random order.
  const pool = e.wrong.split('');
  keys = [];
  while (keys.length < 3 && pool.length > 0) keys.push(pool.splice(g.int(0, pool.length - 1), 1)[0]!);
  right = g.int(0, keys.length);
  keys.splice(right, 0, e.word[e.gap]!);

  const level = clamp(solved / 34, 0, 1);
  limit = lerp(6, 2.2, level) + (e.word.length - 4) * 0.2;
  left = limit;
  phase = ASK;
  phaseT = 0;
  age = 0;
  intro = 0;
  picked = -1;
  quick = false;
  tickIn = 0;

  // The demo player reads the word first. A long word takes longer, and now and then it picks a wrong key.
  demoAt = g.range(0.5, 1.2) + (e.word.length - 4) * 0.2 + (solved === 0 ? 0.5 : 0);
  demoKey = right;
  if (g.chance(0.03 + 0.08 * level)) demoKey = (right + g.int(1, 3)) % 4;
}

function miss(g: Game, key: number): void {
  phase = WRONG;
  phaseT = 0;
  picked = key;
  misses++;
  streak = 0;
  hearts--;
  if (key >= 0) keyFx[key] = 1;
  const r = keyRect(key >= 0 ? key : right);
  g.burst(r.x + r.w / 2, r.y + r.h / 2, CORAL, { n: 10, speed: 150, life: 0.4 });
  g.flash('#ff3b2f', 0.18);
  g.shake(7);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function answer(g: Game, key: number): void {
  if (phase !== ASK || intro < 0.6) return;
  if (key !== right) {
    miss(g, key);
    return;
  }
  phase = RIGHT;
  phaseT = 0;
  quick = limit - left <= limit * QUICK;
  streak++;
  solved++;
  keyFx[key] = 1;
  g.add(quick ? 2 : 1);
  g.sfx.blip(Math.min(streak - 1, 9));
  if (quick) g.sfx.tone({ f: 1320, to: 1760, d: 0.12, type: 'triangle', v: 0.12, at: 0.06 });
  g.haptic(quick ? 16 : 10);
  const x = gapX();
  g.burst(x, wordY, quick ? '#ffffff' : YELLOW, { n: quick ? 18 : 10, speed: 210, life: 0.45, size: 4, grav: 300 });
  g.pop(x, wordY - 62, quick ? '+2 Quick' : '+1', quick ? '#ffffff' : YELLOW, quick ? 24 : 22);
}

function check(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x - s, y);
  ctx.lineTo(x - s * 0.3, y + s * 0.7);
  ctx.lineTo(x + s, y - s * 0.7);
  ctx.lineWidth = s * 0.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

function cross(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, color: string): void {
  line(ctx, x - s, y - s, x + s, y + s, s * 0.5, color);
  line(ctx, x + s, y - s, x - s, y + s, s * 0.5, color);
}

function drawWord(g: Game, ctx: CanvasRenderingContext2D): void {
  const n = cur.word.length;
  const b = wordBox(n);
  const hold = phase === RIGHT ? HOLD_RIGHT : HOLD_WRONG;
  // The answered word slides away in the last moment of its hold.
  const out = phase !== ASK && g.state === 'playing' ? clamp((phaseT - (hold - 0.14)) / 0.14, 0, 1) : 0;

  // Writing lines, like a school board.
  ctx.globalAlpha = 0.16;
  ctx.setLineDash([10, 9]);
  line(ctx, 24, wordY - b.size * 0.72, 336, wordY - b.size * 0.72, 2, CHALK);
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.26;
  line(ctx, 24, wordY + b.size * 0.66, 336, wordY + b.size * 0.66, 2.5, CHALK);
  ctx.globalAlpha = 1;

  ctx.save();
  ctx.translate(-out * 60, 0);
  for (let i = 0; i < n; i++) {
    const x = b.x0 + i * b.pitch;
    // The letters arrive one after the other.
    const k = clamp(intro * (1 + n * 0.18) - i * 0.18, 0, 1);
    if (k <= 0) continue;
    const pop = ease.outBack(k);
    ctx.globalAlpha = Math.min(1, k * 2) * (1 - out);

    if (i !== cur.gap) {
      ctx.save();
      ctx.translate(x, wordY + (1 - pop) * 14);
      ctx.rotate(((i * 37) % 5) * 0.012 - 0.024);
      text(ctx, cur.word[i]!, 2, 3, b.size, 'rgba(0,0,0,0.22)');
      text(ctx, cur.word[i]!, 0, 0, b.size, CHALK);
      ctx.restore();
      continue;
    }

    // The gap: a dashed box that pulses until it has its letter.
    const w = b.size * 0.92;
    const h = b.size * 1.14;
    const beat = phase === ASK ? 0.5 + 0.5 * Math.sin(g.time * 6) : 0;
    if (phase === ASK) {
      fillRR(ctx, x - w / 2 - 4, wordY - h / 2 - 4, w + 8, h + 8, 16, `rgba(255,216,115,${0.1 + beat * 0.12})`);
      fillRR(ctx, x - w / 2, wordY - h / 2, w, h, 12, 'rgba(8,36,28,0.55)');
      rrect(ctx, x - w / 2, wordY - h / 2, w, h, 12);
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = -g.time * 14;
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = YELLOW;
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      const good = phase === RIGHT;
      const color = good ? YELLOW : CORAL;
      fillRR(ctx, x - w / 2, wordY - h / 2, w, h, 12, good ? 'rgba(255,216,115,0.16)' : 'rgba(255,138,115,0.16)');
      rrect(ctx, x - w / 2, wordY - h / 2, w, h, 12);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = color;
      ctx.stroke();
      const s = good ? 1 + (1 - clamp(phaseT / 0.2, 0, 1)) * 0.5 : 1;
      ctx.save();
      ctx.translate(x, wordY);
      ctx.scale(s, s);
      text(ctx, cur.word[i]!, 2, 3, b.size, 'rgba(0,0,0,0.25)');
      text(ctx, cur.word[i]!, 0, 0, b.size, color);
      ctx.restore();
    }
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function drawKey(ctx: CanvasRenderingContext2D, i: number): void {
  const r = keyRect(i);
  const isRight = phase !== ASK && i === right;
  const isPicked = phase === WRONG && i === picked;
  const fx = keyFx[i]!;
  const press = phase === ASK ? 0 : isRight || isPicked ? 1 : 0;
  const dx = isPicked ? Math.sin(fx * 22) * fx * 7 : 0;
  const dy = press * 4;
  const dim = phase !== ASK && !isRight && !isPicked;

  ctx.globalAlpha = dim ? 0.45 : 1;
  // A painted wooden block. The dark edge under it shows how far it is pressed.
  fillRR(ctx, r.x + dx, r.y + 7, r.w, r.h, 18, BOARD_DARK);
  const top = isRight ? '#a6f2c8' : isPicked ? '#ffab99' : '#ffe08f';
  const bottom = isRight ? '#5fd597' : isPicked ? '#f2705c' : '#f0ad3a';
  fillRR(ctx, r.x + dx, r.y + dy, r.w, r.h, 18, vgrad(ctx, r.y + dy, r.y + dy + r.h, top, bottom));
  fillRR(ctx, r.x + dx + 8, r.y + dy + 6, r.w - 16, r.h * 0.3, 11, 'rgba(255,255,255,0.28)');
  rrect(ctx, r.x + dx + 5, r.y + dy + 5, r.w - 10, r.h - 10, 14);
  ctx.lineWidth = 2;
  ctx.strokeStyle = 'rgba(90,52,8,0.2)';
  ctx.stroke();
  const size = Math.min(48, r.h * 0.6);
  text(ctx, keys[i] ?? '', r.x + dx + r.w / 2, r.y + dy + r.h / 2 + 2, size, isRight ? '#0f4f33' : isPicked ? '#6b1408' : '#4a2a05');

  // A mark with a shape, so that the result does not depend on color.
  if (isRight) check(ctx, r.x + dx + r.w - 26, r.y + dy + 24, 9, '#0f4f33');
  if (isPicked) cross(ctx, r.x + dx + r.w - 26, r.y + dy + 24, 7, '#6b1408');
  ctx.globalAlpha = 1;
}

createGame({
  bg: '#12493a',
  hint: 'tap',

  hintAt() {
    const r = keyRect(right);
    // Low and to the right, so that the finger does not hide the letter.
    return { x: r.x + r.w * 0.78, y: r.y + r.h * 0.74 };
  },

  start(g) {
    layout(g);
    hearts = MAX_LIVES;
    solved = 0;
    misses = 0;
    streak = 0;
    keyFx = [0, 0, 0, 0];
    used = new Set();
    nextWord(g);
    // The first word is on the board from the first frame.
    intro = 1;
  },

  resize: layout,

  update(g, dt) {
    intro = Math.min(1, intro + dt / 0.3);
    for (let i = 0; i < 4; i++) keyFx[i] = Math.max(0, keyFx[i]! - dt * 2.2);
    phaseT += dt;

    if (phase !== ASK) {
      if (phaseT >= (phase === RIGHT ? HOLD_RIGHT : HOLD_WRONG)) nextWord(g);
      return;
    }
    if (intro < 1) return;
    age += dt;
    if (waiting(g)) return;
    left -= dt;
    if (left <= 0) {
      left = 0;
      miss(g, -1);
      return;
    }
    if (left < limit * 0.3) {
      tickIn -= dt;
      if (tickIn <= 0) {
        tickIn = 0.22;
        g.sfx.tick();
      }
    }
  },

  draw(g, ctx) {
    layout(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#1d6a53', '#0d3329');
    ctx.fillRect(0, 0, g.w, g.h);
    // Light on the middle of the board, and old chalk that was wiped away.
    const glow = ctx.createRadialGradient(180, wordY, 20, 180, wordY, 260);
    glow.addColorStop(0, 'rgba(190,255,220,0.16)');
    glow.addColorStop(1, 'rgba(190,255,220,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, g.w, g.h);
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    for (let i = 0; i < 5; i++) {
      ctx.save();
      ctx.translate(60 + i * 70, 150 + ((i * 131) % (g.h - 260)));
      ctx.rotate(-0.5 + i * 0.3);
      ctx.fillRect(-70, -13, 140, 26);
      ctx.restore();
    }
    // The ledge of the board, behind the blocks.
    fillRR(ctx, 10, keysTop + keyH * 2 + KEY_GAP_Y + 4, 340, 12, 6, 'rgba(6,28,22,0.6)');

    // The clock. The bright part at the end is the time for a quick answer.
    const frac = clamp(left / limit, 0, 1);
    const fast = frac >= 1 - QUICK;
    bar(ctx, BAR_X, BAR_Y, BAR_W, 10, frac, frac < 0.3 ? CORAL : fast ? '#ffffff' : YELLOW);
    ctx.fillStyle = 'rgba(12,47,37,0.75)';
    ctx.fillRect(BAR_X + BAR_W * (1 - QUICK) - 1.5, BAR_Y - 3, 3, 16);
    lives(ctx, g.w / 2 - 22, BAR_Y + 30, hearts, MAX_LIVES, CORAL);

    drawWord(g, ctx);
    for (let i = 0; i < 4; i++) drawKey(ctx, i);
  },

  down(g, x, y) {
    for (let i = 0; i < 4; i++) {
      const r = keyRect(i);
      if (x >= r.x - 8 && x <= r.x + r.w + 8 && y >= r.y - 7 && y <= r.y + r.h + 7) {
        answer(g, i);
        return;
      }
    }
  },

  demo(g) {
    if (g.pointer.down) {
      g.release();
      return;
    }
    if (phase !== ASK || age < demoAt) return;
    const r = keyRect(demoKey);
    g.press(r.x + r.w / 2 + g.range(-30, 30), r.y + r.h / 2 + g.range(-12, 12));
  },
});
