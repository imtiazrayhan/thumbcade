import { bar, circle, clamp, createGame, fillRR, font, line, ring, rrect, vgrad, type Game } from '@thumbcade/kit';
import { PUZZLES } from './words';

/** Seconds on the clock at the start. The clock never holds more than this. */
const ROUND = 45;
const BONUS = 3;
const SKIP_COST = 3;
const GAP = 6;
const BAR_Y = 104;
const SPRING = 420;
const DAMP = 30;

const FACE = '#fff2d6';
const LIP = '#d9a35c';
const INK = '#4b1730';
const GOLD = '#ffc24b';
const RED = '#ff6b6b';

type Phase = 'play' | 'check' | 'good' | 'bad';

interface Tile {
  ch: string;
  /** Place in the tray. */
  home: number;
  /** Place in the row of slots, or -1 while the tile is in the tray. */
  slot: number;
  x: number;
  y: number;
  a: number;
  vx: number;
  vy: number;
  va: number;
  /** Rest angle in the tray, so the tray looks a little untidy. */
  tilt: number;
  /** Seconds before the tile starts to fall in. */
  wait: number;
}

/** A tile of the last word, on its way off the screen. */
interface Leaver {
  ch: string;
  size: number;
  x: number;
  y: number;
  a: number;
  vx: number;
  vy: number;
  va: number;
  grav: number;
  life: number;
  max: number;
}

let tiles: Tile[] = [];
let leavers: Leaver[] = [];
/** Every accepted word for these tiles. The first one is the word the hint and the demo use. */
let answers: string[] = [];
let used = new Set<number>();
let clock = ROUND;
let phase: Phase = 'play';
let phaseT = 0;
let skipPress = 0;
let gain = 0;
let demoWait = 0;
let demoPlan = '';

const sizeFor = (n: number): number => Math.min(62, Math.floor((336 - (n - 1) * GAP) / n));
const slotY = (g: Game): number => g.h * 0.36 + 8;
const trayY = (g: Game): number => g.h * 0.6 + 6;
const skipY = (g: Game): number => g.h * 0.835;
const colX = (g: Game, n: number, i: number): number => g.w / 2 + (i - (n - 1) / 2) * (sizeFor(n) + GAP);
const restX = (g: Game, t: Tile): number => colX(g, tiles.length, t.slot >= 0 ? t.slot : t.home);
const restY = (g: Game, t: Tile): number => (t.slot >= 0 ? slotY(g) : trayY(g));

/** The first empty slot from the left, or -1 if the row is full. */
function freeSlot(): number {
  for (let s = 0; s < tiles.length; s++) {
    if (!tiles.some((t) => t.slot === s)) return s;
  }
  return -1;
}

/** Sends the tiles of the old word away. A solved word flies up. A skipped word falls. */
function clearTiles(g: Game, solved: boolean): void {
  const size = sizeFor(tiles.length);
  for (const t of tiles) {
    const life = solved ? 0.3 : 0.7;
    leavers.push({
      ch: t.ch,
      size,
      x: t.x,
      y: t.y,
      a: t.a,
      vx: solved ? 0 : g.range(-90, 90),
      vy: solved ? -160 : g.range(-260, -120),
      va: solved ? 0 : g.range(-5, 5),
      grav: solved ? -1400 : 1900,
      life,
      max: life,
    });
  }
  tiles = [];
}

function newWord(g: Game, settled: boolean): void {
  const len = g.score < 12 ? 4 : g.score < 32 ? 5 : 6;
  const pool = PUZZLES[len - 4]!;
  // No word comes twice in one round.
  let idx = g.int(0, pool.length - 1);
  for (let i = 0; i < pool.length && used.has(len * 1000 + idx); i++) idx = (idx + 1) % pool.length;
  used.add(len * 1000 + idx);
  answers = pool[idx]!;
  const word = answers[0]!;

  // Mix the letters. The tray must never show a correct word.
  const order = [...word];
  for (let tries = 0; tries < 60; tries++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = g.int(0, i);
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    if (!answers.includes(order.join(''))) break;
  }

  tiles = order.map((ch, i) => {
    const tilt = g.range(-0.09, 0.09);
    const x = colX(g, len, i);
    // The first word of a round is in the tray already. Each word after that tumbles in from above.
    return settled
      ? { ch, home: i, slot: -1, x, y: trayY(g), a: tilt, vx: 0, vy: 0, va: 0, tilt, wait: 0 }
      : { ch, home: i, slot: -1, x: x + g.range(-34, 34), y: -40 - g.range(0, 50), a: g.range(-1.7, 1.7), vx: 0, vy: 0, va: 0, tilt, wait: 0.05 + i * 0.05 };
  });
  if (!settled) g.sfx.whoosh();

  demoPlan = word;
  // The demo player spells a word wrongly now and then, like a person does.
  if (g.score >= 12 && g.chance(0.12)) {
    const i = g.int(0, len - 2);
    const swapped = word.slice(0, i) + word[i + 1]! + word[i]! + word.slice(i + 2);
    if (!answers.includes(swapped)) demoPlan = swapped;
  }
  demoWait = g.range(0.5, 0.75);
}

function tapTile(g: Game, t: Tile): void {
  if (t.slot >= 0) {
    t.slot = -1;
    g.sfx.tap();
    return;
  }
  const s = freeSlot();
  if (s < 0) return;
  t.slot = s;
  // One note higher for each letter in the row.
  g.sfx.tone({ f: g.sfx.note(s + 3), d: 0.09, type: 'triangle', v: 0.26 });
  g.haptic(8);
  if (freeSlot() < 0) {
    // Wait until the last tile is in its slot, then judge the word.
    phase = 'check';
    phaseT = 0;
  }
}

function judge(g: Game): void {
  const n = tiles.length;
  let word = '';
  for (let s = 0; s < n; s++) word += tiles.find((t) => t.slot === s)?.ch ?? '';
  phaseT = 0;
  if (answers.includes(word)) {
    phase = 'good';
    g.add(n);
    clock = Math.min(ROUND, clock + BONUS);
    gain = 1;
    g.sfx.good();
    g.haptic(20);
    for (const t of tiles) g.burst(restX(g, t), slotY(g), GOLD, { n: 6, speed: 200, life: 0.5 });
    g.pop(g.w / 2, slotY(g) - sizeFor(n) / 2 - 22, `+${n}`, '#fff', 28);
  } else {
    phase = 'bad';
    g.sfx.bad();
    g.haptic(30);
  }
}

function skip(g: Game): void {
  skipPress = 1;
  clock -= SKIP_COST;
  g.pop(g.w / 2 + 52, skipY(g) - 4, `−${SKIP_COST}s`, RED, 20);
  g.haptic(12);
  clearTiles(g, false);
  newWord(g, false);
}

function drawTile(ctx: CanvasRenderingContext2D, ch: string, x: number, y: number, a: number, size: number, face: string): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  const r = size * 0.2;
  fillRR(ctx, -size / 2 + 1, -size / 2 + 7, size - 2, size, r, 'rgba(20,4,12,0.28)');
  fillRR(ctx, -size / 2, -size / 2 + 5, size, size - 1, r, LIP);
  fillRR(ctx, -size / 2, -size / 2, size, size - 1, r, face);
  ctx.font = font(size * 0.58);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = INK;
  ctx.fillText(ch.toUpperCase(), 0, size * 0.03);
  ctx.restore();
}

/** The button for a new word: two curved arrows. */
function drawSkip(ctx: CanvasRenderingContext2D, x: number, y: number, press: number): void {
  ctx.save();
  ctx.translate(x, y);
  circle(ctx, 0, 5, 29, 'rgba(20,4,12,0.35)');
  ctx.translate(0, press * 4);
  circle(ctx, 0, 0, 29, '#7a2748');
  ring(ctx, 0, 0, 29, 2.5, 'rgba(255,255,255,0.28)');
  const end = -0.25;
  for (let k = 0; k < 2; k++) {
    ctx.rotate(Math.PI);
    ctx.beginPath();
    ctx.arc(0, 0, 12, end - 2.2, end);
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    // The point of the arrow, at the end of the arc.
    const px = Math.cos(end) * 12;
    const py = Math.sin(end) * 12;
    const tx = -Math.sin(end);
    const ty = Math.cos(end);
    ctx.beginPath();
    ctx.moveTo(px + tx * 8, py + ty * 8);
    ctx.lineTo(px + ty * 7 - tx, py - tx * 7 - ty);
    ctx.lineTo(px - ty * 7 - tx, py + tx * 7 - ty);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
  }
  ctx.restore();
}

createGame({
  bg: '#3a1226',
  hint: 'tap',

  hintAt(g) {
    // The first letter of the word.
    const first = tiles.find((t) => t.slot < 0 && t.ch === answers[0]?.[0]);
    return first ? { x: restX(g, first), y: trayY(g) + 4 } : { x: g.w / 2, y: trayY(g) };
  },

  start(g) {
    leavers = [];
    used = new Set();
    clock = ROUND;
    phase = 'play';
    phaseT = 0;
    skipPress = 0;
    gain = 0;
    newWord(g, true);
  },

  update(g, dt) {
    skipPress = Math.max(0, skipPress - dt * 5);
    gain = Math.max(0, gain - dt * 2.2);

    // The clock waits while a solved word has its moment.
    if (phase !== 'good') {
      const before = clock;
      clock -= dt;
      if (clock <= 0) {
        clock = 0;
        g.over('time');
        return;
      }
      if (clock < 10 && Math.ceil(clock) !== Math.ceil(before)) g.sfx.tick();
    }

    phaseT += dt;
    if (phase === 'check' && phaseT >= 0.16) {
      judge(g);
    } else if (phase === 'good' && phaseT >= 0.5) {
      clearTiles(g, true);
      newWord(g, false);
      phase = 'play';
    } else if (phase === 'bad' && phaseT >= 0.42) {
      for (const t of tiles) t.slot = -1;
      phase = 'play';
      demoPlan = answers[0]!;
      demoWait = 0.45;
    }

    // Each tile is on a spring to its place, so it lands with a small bounce.
    for (const t of tiles) {
      if (t.wait > 0) {
        t.wait -= dt;
        continue;
      }
      const tx = restX(g, t);
      const ty = restY(g, t);
      const ta = t.slot >= 0 ? 0 : t.tilt;
      const h = dt / 2;
      for (let i = 0; i < 2; i++) {
        t.vx += ((tx - t.x) * SPRING - t.vx * DAMP) * h;
        t.vy += ((ty - t.y) * SPRING - t.vy * DAMP) * h;
        t.va += ((ta - t.a) * SPRING - t.va * DAMP) * h;
        t.x += t.vx * h;
        t.y += t.vy * h;
        t.a += t.va * h;
      }
    }
    for (let i = leavers.length - 1; i >= 0; i--) {
      const l = leavers[i]!;
      l.life -= dt;
      l.vy += l.grav * dt;
      l.x += l.vx * dt;
      l.y += l.vy * dt;
      l.a += l.va * dt;
      if (l.life <= 0) leavers.splice(i, 1);
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#571b38', '#210a17');
    ctx.fillRect(0, 0, g.w, g.h);

    const n = answers[0]!.length;
    const size = sizeFor(n);
    const sy = slotY(g);
    const ty = trayY(g);
    const over = g.state === 'over';

    // Clock: a small clock face and a bar.
    const low = clock < 10;
    const tint = low ? RED : GOLD;
    ring(ctx, 42, BAR_Y + 5, 8, 2.5, tint);
    line(ctx, 42, BAR_Y + 5, 42, BAR_Y + 0.5, 2.5, tint);
    line(ctx, 42, BAR_Y + 5, 45.5, BAR_Y + 5, 2.5, tint);
    bar(ctx, 60, BAR_Y - gain * 1.5, g.w - 100, 10 + gain * 3, clock / ROUND, gain > 0 ? '#ffe08a' : tint);

    // The tray, with a hollow for each tile.
    fillRR(ctx, g.w / 2 - 172, ty - size / 2 - 12, 344, size + 30, 22, 'rgba(20,4,12,0.3)');
    for (let i = 0; i < n; i++) {
      fillRR(ctx, colX(g, n, i) - size / 2, ty - size / 2 + 2, size, size, size * 0.2, 'rgba(20,4,12,0.3)');
    }

    // The slots. The next one to fill has a brighter edge.
    const next = over ? -1 : freeSlot();
    const wobble = phase === 'bad' ? Math.sin(phaseT * 46) * 9 * (1 - phaseT / 0.42) : 0;
    for (let i = 0; i < n; i++) {
      rrect(ctx, colX(g, n, i) - size / 2 + wobble, sy - size / 2, size, size + 4, size * 0.2);
      ctx.fillStyle = 'rgba(20,4,12,0.28)';
      ctx.fill();
      ctx.lineWidth = i === next ? 3 : 2;
      ctx.strokeStyle = i === next ? 'rgba(255,255,255,0.7)' : 'rgba(255,255,255,0.22)';
      ctx.stroke();
    }

    if (over) {
      // The round is over: show the word, so nobody leaves without the answer.
      const word = answers[0]!;
      for (let i = 0; i < n; i++) drawTile(ctx, word[i]!, colX(g, n, i), sy, 0, size, '#ffe08a');
    } else {
      for (const l of leavers) {
        ctx.globalAlpha = clamp((l.life / l.max) * 1.5, 0, 1);
        drawTile(ctx, l.ch, l.x, l.y, l.a, l.size, FACE);
      }
      ctx.globalAlpha = 1;
      for (const t of tiles) {
        let dx = 0;
        let dy = 0;
        let face = FACE;
        if (t.slot >= 0 && phase === 'bad') dx = wobble;
        if (t.slot >= 0 && phase === 'good') {
          // A wave of small jumps along the row.
          dy = -Math.sin(clamp((phaseT - t.slot * 0.045) / 0.26, 0, 1) * Math.PI) * 18;
          face = '#ffe08a';
        }
        drawTile(ctx, t.ch, t.x + dx, t.y + dy, t.a, size, face);
      }
    }

    drawSkip(ctx, g.w / 2, skipY(g), skipPress);
  },

  down(g, x, y) {
    if (phase !== 'play') return;
    if (Math.hypot(x - g.w / 2, y - skipY(g)) < 38) {
      skip(g);
      return;
    }
    // Test against the place where a tile rests, not where it is now, so a fast tap on a moving tile still counts.
    const half = sizeFor(tiles.length) / 2 + GAP / 2;
    for (const t of tiles) {
      if (Math.abs(x - restX(g, t)) <= half && Math.abs(y - restY(g, t)) <= half + 8) {
        tapTile(g, t);
        return;
      }
    }
  },

  demo(g, dt) {
    if (g.pointer.down) {
      g.release();
      return;
    }
    if (phase !== 'play') return;
    demoWait -= dt;
    if (demoWait > 0) return;
    const want = demoPlan[tiles.filter((t) => t.slot >= 0).length];
    const t = tiles.find((c) => c.slot < 0 && c.ch === want);
    if (!t) return;
    g.press(restX(g, t), trayY(g));
    demoWait = g.range(0.25, 0.36);
  },
});
