import { TAU, approach, bar, circle, clamp, createGame, ease, lerp, line, lives, poly, rrect, text, vgrad, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** Seconds to answer. The first stage has no limit. */
const PICK_TIME = 4;
/** An answer this soon after the cups stop scores 2. */
const QUICK = 1;
/** How far a cup rises to show what is below it, for a cup of full size. */
const LIFT = 46;
/** How far a cup leaves the row when it goes around another cup. */
const ARC = 27;
const CUP_H = 68;

const PEEK = 0;
const LOWER = 1;
const MIX = 2;
const PICK = 3;
const REVEAL = 4;

interface Cup {
  slot: number;
  x: number;
  /** Offset toward the player during a swap. Below zero, the cup is behind the row. */
  dz: number;
  lift: number;
  liftTo: number;
  from: number;
  to: number;
  sign: number;
  moving: boolean;
}

let cups: Cup[] = [];
/** Index of the cup that hides the marble. */
let marble = 0;
let phase = PEEK;
let phaseT = 0;
let phaseFor = 0;
let stage = 1;
let hearts = MAX_LIVES;
let streak = 0;
let movesLeft = 0;
let moving = false;
let moveT = 0;
let moveDur = 0.5;
/** The last plain swap, so that the same two cups do not swap back at once. */
let lastPair = -1;
let size = 1;
let cupsY = 0;
let demoAt = -1;
let demoPick = 0;

const gapFor = (n: number): number => (n <= 3 ? 104 : n === 4 ? 84 : 68);
const sizeFor = (n: number): number => (n <= 3 ? 1 : n === 4 ? 0.86 : 0.72);
const slotX = (slot: number, n: number): number => 180 + (slot - (n - 1) / 2) * gapFor(n);
const swapTime = (): number => lerp(0.5, 0.16, clamp((stage - 1) / 14, 0, 1));
const cupsFor = (): number => (stage >= 12 ? 5 : stage >= 6 ? 4 : 3);

function go(next: number, seconds = 0): void {
  phase = next;
  phaseT = 0;
  phaseFor = seconds;
}

function mixed(g: Game, n: number): number[] {
  const a: number[] = [];
  for (let i = 0; i < n; i++) a.push(i);
  for (let i = n - 1; i > 0; i--) {
    const j = g.int(0, i);
    const t = a[i]!;
    a[i] = a[j]!;
    a[j] = t;
  }
  return a;
}

/** Starts the next move of the mix: a swap of two cups, or later two swaps or a three-way turn at the same time. */
function startMove(g: Game): void {
  const n = cups.length;
  const bySlot: number[] = [];
  for (let i = 0; i < n; i++) bySlot[cups[i]!.slot] = i;

  let plan: Array<[number, number]>;
  const many = stage >= 5 && g.chance(Math.min(0.5, 0.2 + (stage - 5) * 0.03));
  if (many) {
    const o = mixed(g, n);
    plan =
      n >= 4 && g.chance(0.55)
        ? [
            [o[0]!, o[1]!],
            [o[1]!, o[0]!],
            [o[2]!, o[3]!],
            [o[3]!, o[2]!],
          ]
        : [
            [o[0]!, o[1]!],
            [o[1]!, o[2]!],
            [o[2]!, o[0]!],
          ];
    lastPair = -1;
  } else {
    let a = 0;
    let b = 0;
    let key = -1;
    do {
      // The cup with the marble moves in most swaps. A mix that leaves it alone is no test.
      a = g.chance(0.6) ? cups[marble]!.slot : g.int(0, n - 1);
      b = g.int(0, n - 1);
      key = Math.min(a, b) * 8 + Math.max(a, b);
    } while (a === b || key === lastPair);
    lastPair = key;
    plan = [
      [a, b],
      [b, a],
    ];
  }

  let far = 1;
  for (let k = 0; k < plan.length; k++) {
    const [from, to] = plan[k]!;
    const c = cups[bySlot[from]!]!;
    c.from = from;
    c.to = to;
    // One cup goes in front and the other goes behind. The third cup of a three-way turn stays near the row.
    c.sign = plan.length === 3 && k === 2 ? 0.35 : k % 2 === 0 ? 1 : -1;
    c.moving = true;
    far = Math.max(far, Math.abs(to - from));
  }
  moveDur = swapTime() * (0.82 + 0.18 * far);
  moveT = 0;
  moving = true;
  g.sfx.noise({ d: moveDur * 0.7, v: 0.05, f: 1500 });
}

/** The player gave an answer, or the time ran out (`i` below zero). */
function answer(g: Game, i: number): void {
  const c = cups[marble]!;
  c.liftTo = 1;
  const top = cupsY - (CUP_H + LIFT + 14) * size;
  if (i === marble) {
    const quick = phaseT <= QUICK;
    streak++;
    g.add(quick ? 2 : 1);
    g.sfx.good();
    g.haptic(quick ? 16 : 10);
    g.burst(c.x, cupsY - 12 * size, quick ? '#ffffff' : '#7df0dc', { n: quick ? 18 : 11, speed: 210, life: 0.45, size: 4 });
    g.pop(clamp(c.x, 70, g.w - 70), top, quick ? 'Quick +2' : '+1', quick ? '#fff' : '#ffe9a8', quick ? 24 : 22);
    go(REVEAL, 0.55);
  } else {
    if (i >= 0) cups[i]!.liftTo = 1;
    hearts--;
    streak = 0;
    g.sfx.bad();
    g.shake(7);
    g.flash('#ff2d55', 0.18);
    g.haptic(40);
    if (i < 0) g.pop(clamp(c.x, 60, g.w - 60), top, 'Too slow', '#ffd0d8', 20);
    go(REVEAL, 0.95);
  }
}

function nextStage(g: Game, won: boolean): void {
  // A wrong answer keeps the stage. The player tries the same speed again with one heart less.
  if (won) stage++;
  for (let i = 0; i < cups.length; i++) if (i !== marble) cups[i]!.liftTo = 0;
  let wait = 0.2;
  while (cups.length < cupsFor()) {
    // The new cup comes in from the right and the row closes up.
    cups.push({ slot: cups.length, x: g.w + 60, dz: 0, lift: 0, liftTo: 0, from: 0, to: 0, sign: 1, moving: false });
    wait = 0.6;
    g.sfx.whoosh();
  }
  go(PEEK, wait);
}

function cupBody(ctx: CanvasRenderingContext2D, rw: number, tw: number, h: number, ry: number, s: number): void {
  ctx.beginPath();
  ctx.moveTo(-rw, 0);
  ctx.bezierCurveTo(-rw, -h * 0.6, -tw - 5 * s, -h * 0.95, -tw, -h);
  ctx.lineTo(tw, -h);
  ctx.bezierCurveTo(tw + 5 * s, -h * 0.95, rw, -h * 0.6, rw, 0);
  ctx.ellipse(0, 0, rw, ry, 0, 0, Math.PI);
  ctx.closePath();
}

/** A tea cup that stands upside down, seen a little from above. `yb` is where the rim touches the cloth. */
function drawCup(ctx: CanvasRenderingContext2D, x: number, yb: number, s: number, lift: number): void {
  const rw = 39 * s;
  const tw = 25 * s;
  const h = CUP_H * s;
  const ry = 9 * s;

  ctx.fillStyle = `rgba(40,6,10,${0.3 - lift * 0.14})`;
  ctx.beginPath();
  ctx.ellipse(x + 5 * s, yb + 4 * s, rw * (1.08 - lift * 0.2), ry * 1.25, 0, 0, TAU);
  ctx.fill();

  ctx.save();
  ctx.translate(x, yb - lift * LIFT * s);
  ctx.rotate(-0.1 * lift);

  ctx.beginPath();
  ctx.arc(rw * 0.8, -h * 0.5, 15 * s, -1.25, 1.25);
  ctx.lineWidth = 7 * s;
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#dcc9a6';
  ctx.stroke();

  const shade = ctx.createLinearGradient(-rw, 0, rw, 0);
  shade.addColorStop(0, '#fffaec');
  shade.addColorStop(0.55, '#f4e6c9');
  shade.addColorStop(1, '#c9b18c');
  cupBody(ctx, rw, tw, h, ry, s);
  ctx.fillStyle = shade;
  ctx.fill();

  // The painted band bends with the side of the cup.
  ctx.save();
  cupBody(ctx, rw, tw, h, ry, s);
  ctx.clip();
  const by = -h * 0.44;
  ctx.beginPath();
  ctx.ellipse(0, by, rw * 1.1, ry * 1.2, 0, 0, Math.PI);
  ctx.lineWidth = 12 * s;
  ctx.strokeStyle = '#2d5bcc';
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, by + 10.5 * s, rw * 1.1, ry * 1.2, 0, 0, Math.PI);
  ctx.lineWidth = 2.6 * s;
  ctx.strokeStyle = '#f0a437';
  ctx.stroke();
  for (let i = -2; i <= 2; i++) {
    const dx = i * 14 * s;
    const k = dx / (rw * 1.1);
    circle(ctx, dx, by + Math.sqrt(Math.max(0, 1 - k * k)) * ry * 1.2, 2.5 * s, '#fffaec');
  }
  ctx.fillStyle = 'rgba(70,40,10,0.16)';
  ctx.fillRect(rw * 0.35, -h, rw, h + ry);
  ctx.restore();

  // The foot of the cup is on top now.
  ctx.beginPath();
  ctx.ellipse(0, -h, tw, 5.5 * s, 0, 0, TAU);
  ctx.fillStyle = '#fffdf5';
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(0, -h, tw * 0.66, 3.3 * s, 0, 0, TAU);
  ctx.fillStyle = '#dccaa8';
  ctx.fill();
  line(ctx, -rw * 0.62, -h * 0.16, -tw * 0.8, -h * 0.84, 4.5 * s, 'rgba(255,255,255,0.6)');
  ctx.restore();
}

function drawMarble(ctx: CanvasRenderingContext2D, x: number, yb: number, s: number): void {
  const r = 10.5 * s;
  const y = yb - r + 2 * s;
  ctx.fillStyle = 'rgba(40,6,10,0.35)';
  ctx.beginPath();
  ctx.ellipse(x + 2 * s, yb + 3 * s, r * 1.05, r * 0.4, 0, 0, TAU);
  ctx.fill();
  const glass = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  glass.addColorStop(0, '#d6fff6');
  glass.addColorStop(0.45, '#25c2ae');
  glass.addColorStop(1, '#0a5d68');
  circle(ctx, x, y, r, glass);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.58, 0.5, 2.6);
  ctx.lineWidth = 2.2 * s;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,225,130,0.85)';
  ctx.stroke();
  circle(ctx, x - r * 0.36, y - r * 0.4, r * 0.2, 'rgba(255,255,255,0.9)');
}

function drawRoom(g: Game, ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = vgrad(ctx, 0, g.h, '#2e1f58', '#130c2b');
  ctx.fillRect(0, 0, g.w, g.h);

  // Soft lights far behind the table.
  for (let i = 0; i < 9; i++) {
    const x = 20 + ((i * 97) % 330);
    const y = 24 + ((i * 53) % Math.max(60, cupsY - 150));
    const r = 14 + ((i * 7) % 16);
    const a = 0.05 + 0.03 * Math.sin(g.time * 0.9 + i * 1.7);
    circle(ctx, x, y, r, i % 3 === 0 ? `rgba(255,190,120,${a})` : `rgba(150,170,255,${a})`);
  }

  // A row of small flags between the score and the table.
  const fy = lerp(124, 176, clamp((g.h - 480) / 320, 0, 1));
  ctx.beginPath();
  ctx.moveTo(-10, fy - 8);
  ctx.quadraticCurveTo(g.w / 2, fy + 16, g.w + 10, fy - 8);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.stroke();
  const flags = ['#f0a437', '#2d9c8f', '#d1503a', '#f4e6c9'];
  for (let i = 0; i < 8; i++) {
    const t = (i + 0.5) / 8;
    const x = t * g.w;
    const y = fy - 8 + 24 * 2 * t * (1 - t) + 1;
    ctx.beginPath();
    ctx.moveTo(x - 11, y);
    ctx.lineTo(x + 11, y);
    ctx.lineTo(x + Math.sin(g.time * 1.3 + i) * 1.5, y + 21);
    ctx.closePath();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = flags[i % flags.length]!;
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // The table, with a cloth of small diamonds.
  const ty = cupsY - 98;
  ctx.save();
  rrect(ctx, -34, ty, g.w + 68, g.h - ty + 60, 48);
  ctx.fillStyle = vgrad(ctx, ty, g.h, '#d4553c', '#7c1f22');
  ctx.fill();
  ctx.clip();
  ctx.fillStyle = 'rgba(255,225,190,0.09)';
  for (let row = 0; ty + 30 + row * 40 < g.h + 20; row++) {
    for (let col = -1; col < 10; col++) {
      poly(ctx, col * 44 + (row % 2) * 22, ty + 30 + row * 40, 9, 4);
      ctx.fill();
    }
  }
  const shadow = ctx.createLinearGradient(0, ty, 0, ty + 26);
  shadow.addColorStop(0, 'rgba(255,220,190,0.28)');
  shadow.addColorStop(1, 'rgba(255,220,190,0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(0, ty, g.w, 26);
  ctx.restore();
}

createGame({
  bg: '#2a1b4f',
  hint: 'tap',

  hintAt() {
    // The finger shows only when it is time to answer. On the first stage it points at the right cup.
    if (phase !== PICK) return { x: -90, y: -90 };
    return { x: cups[marble]!.x + 14 * size, y: cupsY - 20 * size };
  },

  start(g) {
    cupsY = g.h * 0.62;
    stage = 1;
    hearts = MAX_LIVES;
    streak = 0;
    size = 1;
    moving = false;
    movesLeft = 0;
    lastPair = -1;
    demoAt = -1;
    cups = [];
    for (let i = 0; i < 3; i++) {
      cups.push({ slot: i, x: slotX(i, 3), dz: 0, lift: 0, liftTo: 0, from: 0, to: 0, sign: 1, moving: false });
    }
    marble = g.int(0, 2);
    // The round opens with the marble in view under a raised cup.
    cups[marble]!.lift = 1;
    cups[marble]!.liftTo = 1;
    go(PEEK, 0.75);
  },

  update(g, dt) {
    phaseT += dt;
    const n = cups.length;
    size = approach(size, sizeFor(n), 10, dt);
    for (const c of cups) {
      c.lift = approach(c.lift, c.liftTo, 16, dt);
      if (!c.moving) {
        c.x = approach(c.x, slotX(c.slot, n), 13, dt);
        c.dz = 0;
      }
    }

    if (phase === PEEK) {
      if (phaseT >= phaseFor) {
        for (const c of cups) c.liftTo = 0;
        g.sfx.thud();
        go(LOWER, 0.26);
      }
    } else if (phase === LOWER) {
      if (phaseT >= phaseFor) {
        movesLeft = Math.min(14, stage + 1);
        moving = false;
        go(MIX);
      }
    } else if (phase === MIX) {
      if (!moving) {
        if (movesLeft <= 0) {
          demoAt = -1;
          g.sfx.tick();
          go(PICK);
        } else {
          startMove(g);
        }
      } else {
        moveT += dt / moveDur;
        const t = Math.min(1, moveT);
        const e = ease.inOut(t);
        for (const c of cups) {
          if (!c.moving) continue;
          c.x = lerp(slotX(c.from, n), slotX(c.to, n), e);
          c.dz = c.sign * Math.sin(Math.PI * t) * ARC;
          if (t >= 1) {
            c.slot = c.to;
            c.moving = false;
            c.dz = 0;
          }
        }
        if (t >= 1) {
          moving = false;
          movesLeft--;
        }
      }
    } else if (phase === PICK) {
      if (stage > 1 && phaseT >= PICK_TIME) answer(g, -1);
    } else if (phaseT >= phaseFor) {
      if (hearts <= 0) g.over();
      else nextStage(g, streak > 0);
    }
  },

  draw(g, ctx) {
    cupsY = g.h * 0.62;
    drawRoom(g, ctx);
    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);

    // Cups that are behind the row go first.
    const order = cups.map((_c, i) => i).sort((a, b) => cups[a]!.dz - cups[b]!.dz);
    for (const i of order) {
      const c = cups[i]!;
      const s = size * (1 + c.dz * 0.004);
      const yb = cupsY + c.dz;
      if (i === marble && c.lift > 0.03) drawMarble(ctx, c.x, yb, s);
      drawCup(ctx, c.x, yb, s, c.lift);
    }

    if (phase === PICK) {
      // A mark over each cup says that it is time to choose.
      const a = Math.min(1, phaseT * 6);
      for (let i = 0; i < cups.length; i++) {
        const c = cups[i]!;
        const y = cupsY - (CUP_H + 24) * size + Math.sin(g.time * 5 + i * 0.9) * 3;
        text(ctx, '?', c.x, y, 24 * size, `rgba(255,255,255,${0.85 * a})`);
      }
      if (stage > 1) {
        const left = 1 - phaseT / PICK_TIME;
        bar(ctx, 70, cupsY + 44, 220, 8, left, left < 0.3 ? '#ff8f5a' : '#ffe9a8', 'rgba(0,0,0,0.22)');
      }
    }
    text(ctx, `STAGE ${stage}`, g.w / 2, cupsY + 76, 13, 'rgba(255,235,215,0.5)');
  },

  down(g, x, y) {
    if (phase !== PICK) {
      // The cups still move. The touch gets a small sound and no more.
      g.sfx.tone({ f: 150, to: 115, d: 0.05, type: 'triangle', v: 0.1 });
      return;
    }
    if (y < cupsY - (CUP_H + 40) * size || y > cupsY + 50) return;
    let pick = -1;
    let best = gapFor(cups.length) / 2 + 4;
    for (let i = 0; i < cups.length; i++) {
      const d = Math.abs(x - cups[i]!.x);
      if (d < best) {
        best = d;
        pick = i;
      }
    }
    if (pick >= 0) answer(g, pick);
  },

  demo(g) {
    if (phase !== PICK) return;
    if (demoAt < 0) {
      demoAt = g.range(0.4, 0.9) + (g.chance(0.25) ? g.range(0.2, 0.5) : 0);
      demoPick = marble;
      // The demo player follows the marble, but it loses track more often when the cups are fast.
      if (g.chance(0.05 + 0.03 * stage)) {
        do demoPick = g.int(0, cups.length - 1);
        while (demoPick === marble);
      }
    }
    if (phaseT < demoAt) return;
    g.press(cups[demoPick]!.x + g.range(-9, 9), cupsY - 30 * size + g.range(-12, 12));
    g.release();
  },
});
