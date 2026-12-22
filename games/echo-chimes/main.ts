import { approach, circle, clamp, createGame, fillRR, line, ring, rrect, vgrad, type Game } from '@thumbcade/kit';

const N = 5;
/** Width of the strip that belongs to one chime. A tap anywhere in the strip rings it. */
const STRIP = 72;
const BAR_W = 46;
const RAIL_Y = 140;
const CORD = 26;
/** Each chime has its own color and its own number of dots, from 1 to 5. */
const COLORS = ['#ff6f61', '#ffb23e', '#5fdc97', '#52c4ff', '#b993ff'];

/** Seconds between a tune that was right and the start of the next one. */
const CHEER_TIME = 0.7;

const LISTEN = 0;
const REPEAT = 1;
const CHEER = 2;

let seq: number[] = [];
let phase = LISTEN;
/** Notes played so far while the game plays, or notes repeated so far on the turn of the player. */
let step = 0;
/** Seconds until the next thing happens. */
let wait = 0;
let angle: number[] = [];
let swing: number[] = [];
let lit: number[] = [];
/** Seconds since each chime rang, for the wave that leaves it. */
let rang: number[] = [];
/** 1 while the game plays its tune and the chimes are dim. 0 on the turn of the player. */
let dim = 1;
let cheerIn = 0;
let turnAge = 0;
let missed = -1;
let wanted = -1;
let demoWait = 0;

const barX = (i: number): number => STRIP * (i + 0.5);
/** The low notes hang on the long bars, as on a real set of chimes. */
const barLen = (g: Game, i: number): number => Math.min(470, (g.h - RAIL_Y - CORD - 44) * 0.9) * (1 - i * 0.105);
/** Seconds from one note to the next. A longer tune plays faster. */
const gap = (): number => Math.max(0.3, 0.5 - (seq.length - 2) * 0.02);

function strike(g: Game, i: number): void {
  // The two chimes at the sides swing to the middle first, so they stay on the screen.
  const way = i === 0 ? -1 : i === N - 1 ? 1 : g.chance(0.5) ? 1 : -1;
  swing[i] = clamp((swing[i] ?? 0) + way * 0.45, -0.6, 0.6);
  lit[i] = 1;
  rang[i] = 0;
  // A bell: a pure tone, and the octave over it, more quiet and more short.
  const f = g.sfx.note(i + 5);
  g.sfx.tone({ f, d: 0.75, type: 'sine', v: 0.36 });
  g.sfx.tone({ f: f * 2, d: 0.4, type: 'sine', v: 0.13 });
}

function grow(g: Game): void {
  let next = g.int(0, N - 1);
  const m = seq.length;
  // Not the same chime three times in a row.
  if (m >= 2 && seq[m - 1] === next && seq[m - 2] === next) next = (next + g.int(1, N - 1)) % N;
  seq.push(next);
}

function finger(ctx: CanvasRenderingContext2D, x: number, y: number, t: number): void {
  const p = (t % 1.1) / 1.1;
  const press = p < 0.3 ? Math.sin((p / 0.3) * Math.PI) : 0;
  ctx.globalAlpha = (1 - p) * 0.8;
  ring(ctx, x, y, 16 + p * 30, 3, '#fff');
  ctx.globalAlpha = 1;
  ring(ctx, x, y, 18.5 - press * 4, 3, 'rgba(0,0,0,0.28)');
  circle(ctx, x, y, 16 - press * 4, 'rgba(255,255,255,0.94)');
}

function drawChime(g: Game, ctx: CanvasRenderingContext2D, i: number): void {
  const len = barLen(g, i);
  const glow = lit[i]!;
  const color = COLORS[i]!;
  // Dim while the game plays, except the chime that rings.
  const bright = 1 - dim * 0.34 * (1 - glow);
  ctx.save();
  ctx.translate(barX(i), RAIL_Y);
  ctx.rotate(angle[i]!);
  line(ctx, 0, 0, 0, CORD + 12, 2, 'rgba(255,236,200,0.6)');

  const t = rang[i]!;
  if (t < 0.5) {
    // A wave leaves the bar when it rings.
    const e = t * 44;
    ctx.globalAlpha = (1 - t / 0.5) * 0.5;
    rrect(ctx, -BAR_W / 2 - e, CORD - e, BAR_W + e * 2, len + e * 2, 20 + e);
    ctx.lineWidth = 3;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  if (glow > 0.01) {
    ctx.globalAlpha = glow * 0.25;
    fillRR(ctx, -BAR_W / 2 - 8, CORD - 8, BAR_W + 16, len + 16, 28, color);
  }

  ctx.globalAlpha = bright;
  fillRR(ctx, -BAR_W / 2, CORD, BAR_W, len, 20, color);
  fillRR(ctx, -BAR_W / 2 + 6, CORD + 14, 7, len - 28, 3.5, 'rgba(255,255,255,0.32)');
  fillRR(ctx, BAR_W / 2 - 11, CORD + 14, 5, len - 28, 2.5, 'rgba(0,0,0,0.13)');
  if (glow > 0.01) {
    ctx.globalAlpha = glow * 0.6;
    fillRR(ctx, -BAR_W / 2, CORD, BAR_W, len, 20, '#fff');
    ctx.globalAlpha = bright;
  }
  // The hole for the cord, and the dots.
  circle(ctx, 0, CORD + 13, 4, 'rgba(40,20,10,0.55)');
  const mid = CORD + len * 0.5 + 8;
  for (let k = 0; k <= i; k++) circle(ctx, 0, mid + (k - i / 2) * 17, 5.5, 'rgba(40,20,10,0.6)');
  ctx.restore();
}

/** A row of small dots, one for each note of the tune. It shows how far the tune is, and whose turn it is. */
function drawSteps(g: Game, ctx: CanvasRenderingContext2D): void {
  const m = seq.length;
  const sp = Math.min(20, 290 / m);
  const r = Math.min(5, sp * 0.3);
  const x0 = g.w / 2 - ((m - 1) * sp) / 2;
  for (let k = 0; k < m; k++) {
    const x = x0 + k * sp;
    let y = 110;
    if (phase === CHEER) y -= Math.max(0, Math.sin((CHEER_TIME - wait) * 12 - k * 0.6)) * 5;
    if (k < step || phase === CHEER) {
      // Cream while the game plays. Gold and a little bigger when the player repeats.
      if (phase === LISTEN) circle(ctx, x, y, r, '#f3dcb8');
      else circle(ctx, x, y, r + 1, '#ffc145');
    } else {
      ring(ctx, x, y, r - 1, 2, 'rgba(255,236,200,0.4)');
      if (phase === REPEAT && k === step && g.state === 'playing') {
        // The next note to repeat pulses: it is your turn.
        const p = (turnAge * 1.6) % 1;
        ctx.globalAlpha = 1 - p;
        ring(ctx, x, y, r + p * 8, 2, '#fff');
        ctx.globalAlpha = 1;
      }
    }
  }
}

createGame({
  bg: '#2a1a12',
  hint: 'tap',

  hintAt(g) {
    // Nothing to tap while the game plays its tune. The hint waits out of view.
    if (phase !== REPEAT) return { x: -90, y: -90 };
    const i = seq[0]!;
    return { x: barX(i), y: RAIL_Y + CORD + barLen(g, i) * 0.72 };
  },

  start(g) {
    seq = [];
    grow(g);
    grow(g);
    phase = LISTEN;
    step = 0;
    wait = 0.5;
    angle = [0, 0, 0, 0, 0];
    swing = [0, 0, 0, 0, 0];
    lit = [0, 0, 0, 0, 0];
    rang = [9, 9, 9, 9, 9];
    dim = 0;
    cheerIn = 0;
    turnAge = 0;
    missed = -1;
    wanted = -1;
    demoWait = 0;
  },

  update(g, dt) {
    for (let i = 0; i < N; i++) {
      // Each chime is a small pendulum.
      swing[i] = swing[i]! + (-70 * angle[i]! - 3.2 * swing[i]!) * dt;
      angle[i] = angle[i]! + swing[i]! * dt;
      lit[i] = Math.max(0, lit[i]! - dt * 2.6);
      rang[i] = rang[i]! + dt;
    }
    dim = approach(dim, phase === LISTEN ? 1 : 0, 10, dt);
    if (cheerIn > 0) {
      cheerIn -= dt;
      if (cheerIn <= 0) g.sfx.good();
    }

    if (phase === LISTEN) {
      wait -= dt;
      if (wait > 0) return;
      if (step < seq.length) {
        strike(g, seq[step]!);
        step++;
        wait = step < seq.length ? gap() : gap() * 0.8;
      } else {
        phase = REPEAT;
        step = 0;
        turnAge = 0;
        demoWait = 0.4;
      }
    } else if (phase === REPEAT) {
      turnAge += dt;
    } else {
      wait -= dt;
      if (wait > 0) return;
      grow(g);
      phase = LISTEN;
      step = 0;
      wait = 0.25;
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#44291a', '#150c08');
    ctx.fillRect(0, 0, g.w, g.h);
    const lamp = ctx.createRadialGradient(g.w / 2, 90, 10, g.w / 2, 90, 340);
    lamp.addColorStop(0, 'rgba(255,190,110,0.22)');
    lamp.addColorStop(1, 'rgba(255,190,110,0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, g.w, g.h);

    // The cords that hold the rail.
    line(ctx, 40, -4, 40, RAIL_Y, 2.5, 'rgba(255,236,200,0.4)');
    line(ctx, g.w - 40, -4, g.w - 40, RAIL_Y, 2.5, 'rgba(255,236,200,0.4)');

    drawSteps(g, ctx);
    for (let i = 0; i < N; i++) drawChime(g, ctx, i);

    fillRR(ctx, 12, RAIL_Y - 5, g.w - 24, 18, 9, 'rgba(0,0,0,0.3)');
    fillRR(ctx, 12, RAIL_Y - 9, g.w - 24, 18, 9, '#c8894a');
    fillRR(ctx, 18, RAIL_Y - 7, g.w - 36, 5, 2.5, '#e6b072');
    for (let i = 0; i < N; i++) circle(ctx, barX(i), RAIL_Y, 3.5, '#6f4423');

    if (g.state === 'over' && missed >= 0) {
      // After a wrong tap: a cross under the chime you tapped, and a frame on the chime it was.
      const y = RAIL_Y + CORD + barLen(g, missed) + 24;
      line(ctx, barX(missed) - 9, y - 9, barX(missed) + 9, y + 9, 5, '#ff5a5a');
      line(ctx, barX(missed) + 9, y - 9, barX(missed) - 9, y + 9, 5, '#ff5a5a');
      rrect(ctx, barX(wanted) - BAR_W / 2 - 6, RAIL_Y + CORD - 6, BAR_W + 12, barLen(g, wanted) + 12, 26);
      ctx.lineWidth = 4;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }

    // The kit hides its hint after the first touch. A player who touched the screen while the
    // tune played still gets a finger on the first chime, on the first turn.
    if (!g.demo && g.touched && g.state === 'playing' && phase === REPEAT && g.score === 0 && step === 0) {
      const i = seq[0]!;
      finger(ctx, barX(i), RAIL_Y + CORD + barLen(g, i) * 0.72, turnAge);
    }
  },

  down(g, x) {
    // Taps do nothing while the game plays its tune.
    if (phase !== REPEAT) return;
    const i = clamp(Math.floor(x / STRIP), 0, N - 1);
    const want = seq[step]!;
    strike(g, i);
    if (i !== want) {
      missed = i;
      wanted = want;
      g.over();
      return;
    }
    step++;
    g.haptic(10);
    const y = RAIL_Y + CORD + barLen(g, i) * 0.5;
    g.burst(barX(i), y, COLORS[i]!, { n: 6, speed: 120, grav: 160, life: 0.4 });
    if (step < seq.length) return;
    // The whole tune was right.
    g.add(1);
    phase = CHEER;
    wait = CHEER_TIME;
    cheerIn = 0.2;
    g.haptic(24);
    for (let k = 0; k < N; k++) {
      g.burst(barX(k), RAIL_Y + CORD + barLen(g, k), COLORS[k]!, { n: 7, speed: 170, grav: 260, life: 0.6 });
    }
  },

  demo(g, dt) {
    if (phase !== REPEAT) return;
    demoWait -= dt;
    if (demoWait > 0) return;
    let i = seq[step]!;
    // A long tune is hard to remember. The demo player slips now and then, as a person does.
    if (seq.length >= 8 && g.chance((seq.length - 7) * 0.02)) i = (i + g.int(1, N - 1)) % N;
    g.press(barX(i) + g.range(-12, 12), RAIL_Y + CORD + barLen(g, i) * g.range(0.35, 0.8));
    g.release();
    demoWait = g.range(0.3, 0.4);
  },
});
