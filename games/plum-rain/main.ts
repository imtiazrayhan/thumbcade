import { TAU, approach, circle, clamp, createGame, lerp, line, lives, star, vgrad, type Game } from '@thumbcade/kit';

const PLUM = 0;
const GOLD = 1;
const BURR = 2;

const MAX_LIVES = 3;
/** Seconds of play until the fall is at its base hardest. After that it still creeps up. */
const RAMP = 60;
/** Half the width of the mouth of the basket. */
const HALF = 38;
/** Where a fruit hangs before it drops. */
const BRANCH = 132;
/** Seconds of play before the first gust of wind. */
const WIND_FROM = 25;

interface Fruit {
  kind: number;
  x: number;
  y: number;
  /** Speed now, and the speed it settles at. */
  vy: number;
  v: number;
  r: number;
  rot: number;
  spin: number;
  /** Seconds left on the branch. The player reads the next drop from this. */
  hang: number;
  age: number;
  /** True after the fruit went below the mouth of the basket. */
  past: boolean;
  /** Demo player: does it see this fruit, and how far off its aim is. */
  seen: boolean;
  err: number;
}

interface Stain {
  x: number;
  life: number;
}

interface Streak {
  x: number;
  y: number;
  len: number;
  speed: number;
}

let fruits: Fruit[] = [];
let stains: Stain[] = [];
let streaks: Streak[] = [];
let bx = 180;
let tx = 180;
let squash = 0;
let hearts = MAX_LIVES;
let run = 0;
let spawned = 0;
let spawnIn = 0;
let heat = 0;
let lastX = 180;
let lastBurr = false;
let inBasket = 0;
let gustDir = 1;
let gustT = 0;
let gustLen = 0;
let gustIn = 0;
let ground = 600;
let rim = 558;
let demoX = 180;

const level = (): number => clamp(heat / RAMP, 0, 1);
const extra = (): number => Math.max(0, heat - RAMP);

function layout(g: Game): void {
  ground = g.h - 40;
  rim = ground - 42;
}

/** How much of the gust shows (the streaks), from 0 to 1. */
const gustShow = (): number => (gustT >= gustLen ? 0 : clamp(gustT / 0.5, 0, 1) * clamp((gustLen - gustT) / 0.5, 0, 1));
/** Sideways push on the fruit, from -1 to 1. The streaks come half a second before the push. */
const gustPush = (): number =>
  gustT >= gustLen ? 0 : gustDir * clamp((gustT - 0.5) / 0.6, 0, 1) * clamp((gustLen - gustT) / 0.5, 0, 1);

function spawn(g: Game): void {
  const k = level();
  spawned++;
  let kind = PLUM;
  // No burr before the 6th fruit, and never two in a row.
  if (spawned > 5 && !lastBurr && g.chance(lerp(0.17, 0.3, k))) kind = BURR;
  else if (spawned > 3 && g.chance(0.08)) kind = GOLD;
  lastBurr = kind === BURR;

  let x: number;
  if (spawned === 1) {
    // The first plum falls straight into the basket. It shows the rule with no touch.
    x = bx;
  } else if (kind === BURR) {
    // A burr falls where the basket probably is.
    x = lastX + g.range(-64, 64);
  } else if (spawned <= 4) {
    x = bx + g.range(-70, 70);
  } else {
    const reach = lerp(140, 300, k);
    x = lastX + g.range(-reach, reach);
  }
  x = clamp(x, 26, g.w - 26);
  if (kind !== BURR) lastX = x;

  // The same time to fall on a short screen and on a tall one.
  const tall = (rim - BRANCH) / 426;
  const v = (lerp(205, 375, k) + Math.min(150, extra() * 2.5)) * tall * (kind === GOLD ? 1.12 : 1);
  fruits.push({
    kind,
    x,
    y: BRANCH,
    vy: v * 0.35,
    v,
    r: kind === BURR ? 16 : 15,
    rot: g.range(-0.3, 0.3),
    spin: kind === BURR ? g.range(2.5, 4.5) * (g.chance(0.5) ? 1 : -1) : g.range(-0.8, 0.8),
    hang: spawned === 1 ? 0.45 : lerp(0.6, 0.3, k),
    age: 0,
    past: false,
    seen: kind === BURR || !g.chance(0.012 + 0.05 * k + Math.min(0.08, extra() * 0.003)),
    err: g.range(-1, 1) * (8 + 22 * k),
  });
}

function hurt(g: Game): void {
  hearts--;
  run = 0;
  g.flash('#ff2d55', 0.2);
  g.shake(7);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

function catchFruit(g: Game, f: Fruit): void {
  squash = 1;
  if (f.kind === BURR) {
    g.sfx.noise({ d: 0.14, v: 0.22, f: 2400 });
    g.burst(f.x, rim, '#a5562e', { n: 12, speed: 200, life: 0.45, size: 4 });
    hurt(g);
    return;
  }
  run++;
  inBasket++;
  if (f.kind === GOLD) {
    g.add(3);
    g.sfx.coin();
    g.haptic(18);
    g.pop(f.x, rim - 28, '+3', '#ffe27a', 26);
    g.burst(f.x, rim, '#ffd23f', { n: 14, speed: 190, life: 0.5, size: 4 });
  } else {
    g.add(1);
    g.sfx.blip(Math.min(run - 1, 9));
    g.haptic(10);
    g.burst(f.x, rim, '#c08bff', { n: 7, speed: 130, life: 0.35, size: 3.5 });
  }
  if (run % 10 === 0) {
    g.add(5);
    g.sfx.good();
    g.pop(bx, rim - 58, `${run} in a row +5`, '#fff', 22);
    g.burst(bx, rim - 8, '#fff', { n: 18, speed: 250, life: 0.6, size: 4, square: true });
    g.flash('#fff', 0.12);
  }
}

function land(g: Game, f: Fruit): void {
  if (f.kind === BURR) {
    g.burst(f.x, ground, '#7fb36a', { n: 5, speed: 90, life: 0.3, size: 3 });
    g.sfx.tone({ f: 130, to: 80, d: 0.06, type: 'triangle', v: 0.1 });
    return;
  }
  if (f.kind === GOLD) {
    // A golden plum is a bonus. To miss it costs nothing but the streak.
    run = 0;
    g.burst(f.x, ground, '#ffd23f', { n: 8, speed: 120, life: 0.4, size: 3 });
    g.sfx.tone({ f: 300, to: 160, d: 0.12, type: 'triangle', v: 0.12 });
    return;
  }
  stains.push({ x: f.x, life: 1 });
  g.burst(f.x, ground, '#9a52e0', { n: 12, speed: 170, life: 0.45, size: 4 });
  g.sfx.noise({ d: 0.12, v: 0.2, f: 900 });
  hurt(g);
}

// ---------------------------------------------------------------- drawing

function drawPlum(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number, gold: boolean): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  const body = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
  body.addColorStop(0, gold ? '#fff8cc' : '#e2bdff');
  body.addColorStop(0.45, gold ? '#ffd23f' : '#9a52e0');
  body.addColorStop(1, gold ? '#c48412' : '#4c2190');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.ellipse(0, 0, r * 0.94, r, 0, 0, TAU);
  ctx.fill();
  // The crease down one side.
  ctx.strokeStyle = gold ? 'rgba(140,90,0,0.45)' : 'rgba(40,10,80,0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(r * 0.95, 0, r * 1.25, Math.PI * 0.83, Math.PI * 1.17);
  ctx.stroke();
  line(ctx, 0, -r * 0.9, r * 0.14, -r * 1.36, 2.2, '#5a3b1c');
  ctx.fillStyle = '#6fd07a';
  ctx.beginPath();
  ctx.ellipse(r * 0.6, -r * 1.24, r * 0.46, r * 0.2, -0.5, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function drawBurr(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number): void {
  star(ctx, x + 1.5, y + 2.5, r, 11, 0.55, rot);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fill();
  star(ctx, x, y, r, 11, 0.55, rot);
  ctx.fillStyle = '#b5623a';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#3d1808';
  ctx.stroke();
  circle(ctx, x, y, r * 0.4, '#6e3216');
  circle(ctx, x - r * 0.12, y - r * 0.13, r * 0.13, '#e3a97f');
}

function drawBasket(ctx: CanvasRenderingContext2D): void {
  const w = HALF * (1 + squash * 0.09);
  const top = rim + squash * 5;
  const bot = ground - 1;
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(bx, bot + 3, w * 0.86, 6, 0, 0, TAU);
  ctx.fill();
  // The dark inside of the basket, then the plums that are in it.
  ctx.fillStyle = '#4d2e12';
  ctx.beginPath();
  ctx.ellipse(bx, top, w, 9, 0, 0, TAU);
  ctx.fill();
  const n = Math.min(5, inBasket);
  for (let i = 0; i < n; i++) {
    const px = bx + (i - (n - 1) / 2) * 13;
    const py = top + (i % 2) * 2.5;
    circle(ctx, px, py, 8, '#8a49d1');
    circle(ctx, px - 2.5, py - 3, 2.2, '#dab6ff');
  }
  // The front: it is a little narrower at the base.
  ctx.beginPath();
  ctx.moveTo(bx - w, top);
  ctx.lineTo(bx - w * 0.76, bot - 7);
  ctx.quadraticCurveTo(bx - w * 0.74, bot, bx - w * 0.58, bot);
  ctx.lineTo(bx + w * 0.58, bot);
  ctx.quadraticCurveTo(bx + w * 0.74, bot, bx + w * 0.76, bot - 7);
  ctx.lineTo(bx + w, top);
  ctx.ellipse(bx, top, w, 9, 0, 0, Math.PI);
  ctx.closePath();
  ctx.fillStyle = vgrad(ctx, top, bot, '#e6ab5e', '#a2622a');
  ctx.fill();
  // The weave.
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(92,50,12,0.4)';
  for (let j = 1; j <= 3; j++) {
    const t = j / 4;
    const y = lerp(top, bot, t) + 5;
    const half = w * lerp(1, 0.76, t) - 2;
    ctx.beginPath();
    ctx.moveTo(bx - half, y - 4);
    ctx.quadraticCurveTo(bx, y + 4, bx + half, y - 4);
    ctx.stroke();
  }
  for (let j = -2; j <= 2; j++) {
    ctx.beginPath();
    ctx.moveTo(bx + j * w * 0.36, top + 9 - Math.abs(j) * 1.6);
    ctx.lineTo(bx + j * w * 0.28, bot - 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.ellipse(bx, top, w, 9, 0, 0, Math.PI);
  ctx.lineWidth = 4.5;
  ctx.strokeStyle = '#f7d394';
  ctx.stroke();
}

function drawCanopy(ctx: CanvasRenderingContext2D, w: number, sway: number): void {
  ctx.fillStyle = '#0b2d26';
  ctx.fillRect(0, 0, w, 84);
  for (let i = -1; i <= 9; i++) {
    circle(ctx, i * 44 + 8 + sway, 86 + (i % 2 === 0 ? 0 : 10), 36, '#0b2d26');
  }
  for (let i = -1; i <= 9; i++) {
    circle(ctx, i * 46 + 28 + sway * 1.5, 52 + (i % 3) * 9, 30, '#134a38');
  }
  for (let i = -1; i <= 8; i++) {
    circle(ctx, i * 52 + 14 + sway * 2, 22 + (i % 2) * 12, 24, '#1b6146');
    circle(ctx, i * 52 + 6 + sway * 2, 14 + (i % 2) * 12, 7, 'rgba(160,230,170,0.16)');
  }
  // Plums that are not ripe yet. They are only there to look at.
  const deco = [34, 96, 150, 228, 286, 338];
  for (let i = 0; i < deco.length; i++) {
    const x = deco[i]! + sway * 1.5;
    const y = 96 + (i % 3) * 9;
    circle(ctx, x, y, 6.5, '#5b2f9c');
    circle(ctx, x - 2, y - 2, 1.8, '#b48be8');
  }
}

createGame({
  bg: '#0f3b4c',
  hint: 'drag',

  hintAt(g) {
    return { x: g.w / 2, y: g.h - 20 };
  },

  start(g) {
    layout(g);
    fruits = [];
    stains = [];
    streaks = [];
    bx = g.w / 2;
    tx = bx;
    demoX = bx;
    lastX = bx;
    squash = 0;
    hearts = MAX_LIVES;
    run = 0;
    spawned = 0;
    spawnIn = 0.9;
    heat = 0;
    lastBurr = false;
    inBasket = 0;
    gustDir = 1;
    gustT = 0;
    gustLen = 0;
    gustIn = 0;
    // The first plum is on the branch in the first frame.
    spawn(g);
  },

  resize: layout,

  update(g, dt) {
    layout(g);
    const k = level();
    tx = clamp(tx, HALF - 6, g.w - HALF + 6);
    bx = approach(bx, tx, 34, dt);
    squash = Math.max(0, squash - dt * 6);
    for (let i = stains.length - 1; i >= 0; i--) {
      stains[i]!.life -= dt * 0.4;
      if (stains[i]!.life <= 0) stains.splice(i, 1);
    }

    // Wind. The streaks show first, then the push starts.
    if (gustT < gustLen) {
      gustT += dt;
      for (const s of streaks) {
        s.x += s.speed * gustDir * dt;
        if (s.x > g.w + 80) s.x = -80;
        if (s.x < -80) s.x = g.w + 80;
      }
    } else if (heat > WIND_FROM) {
      gustIn -= dt;
      if (gustIn <= 0) {
        gustDir = g.chance(0.5) ? 1 : -1;
        gustLen = g.range(2.8, 3.8);
        gustT = 0;
        gustIn = g.range(5, 8);
        streaks = [];
        for (let i = 0; i < 9; i++) {
          streaks.push({
            x: g.range(-60, g.w + 60),
            y: g.range(BRANCH + 10, rim - 20),
            len: g.range(26, 60),
            speed: g.range(380, 560),
          });
        }
        g.sfx.whoosh();
      }
    }
    const push = gustPush() * lerp(70, 115, k);

    for (let i = fruits.length - 1; i >= 0; i--) {
      const f = fruits[i]!;
      f.age += dt;
      if (f.hang > 0) {
        f.hang -= dt;
        continue;
      }
      f.vy = approach(f.vy, f.v, 4, dt);
      f.y += f.vy * dt;
      f.x = clamp(f.x + push * dt, 14, g.w - 14);
      f.rot += f.spin * dt;
      if (!f.past && f.y >= rim) {
        f.past = true;
        // A plum on the edge counts. A burr on the edge does not.
        const reach = f.kind === BURR ? HALF - 7 : HALF + 6;
        if (Math.abs(f.x - bx) <= reach) {
          fruits.splice(i, 1);
          catchFruit(g, f);
          if (g.state !== 'playing') return;
          continue;
        }
      }
      if (f.y >= ground + 4) {
        fruits.splice(i, 1);
        land(g, f);
        if (g.state !== 'playing') return;
      }
    }

    // After the first plum, the tree waits for the first touch.
    if (!g.touched && spawned >= 1) return;
    heat += dt;
    spawnIn -= dt;
    if (spawnIn <= 0) {
      spawn(g);
      spawnIn = (lerp(1.02, 0.54, k) - Math.min(0.16, extra() * 0.004)) * g.range(0.85, 1.15);
      // Later, two fruits now and then come close together.
      if (k > 0.45 && g.chance(0.2 * k)) spawnIn = 0.16;
    }
  },

  draw(g, ctx) {
    layout(g);
    const sway = gustPush() * 4 + Math.sin(g.time * 1.3) * 1.5;
    ctx.fillStyle = vgrad(ctx, 0, ground, '#0f3b4c', '#6cc7a0');
    ctx.fillRect(0, 0, g.w, g.h);
    // A low sun and two far hills.
    const sun = ctx.createRadialGradient(g.w * 0.76, ground - 70, 6, g.w * 0.76, ground - 70, 150);
    sun.addColorStop(0, 'rgba(255,244,190,0.75)');
    sun.addColorStop(0.2, 'rgba(255,236,170,0.3)');
    sun.addColorStop(1, 'rgba(255,236,170,0)');
    ctx.fillStyle = sun;
    ctx.fillRect(0, ground - 230, g.w, 240);
    ctx.fillStyle = '#3f9d86';
    ctx.beginPath();
    ctx.ellipse(70, ground + 30, 190, 96, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#2f8672';
    ctx.beginPath();
    ctx.ellipse(310, ground + 40, 170, 86, 0, 0, TAU);
    ctx.fill();

    // Thin clouds that drift.
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let i = 0; i < 3; i++) {
      const cx = ((i * 150 + g.time * (5 + i * 2)) % (g.w + 200)) - 100;
      const cy = BRANCH + 50 + i * (rim - BRANCH) * 0.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 74 - i * 10, 11, 0, 0, TAU);
      ctx.ellipse(cx + 40, cy + 8, 52, 8, 0, 0, TAU);
      ctx.fill();
    }

    const show = gustShow();
    if (show > 0) {
      ctx.lineCap = 'round';
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = `rgba(255,255,255,${0.4 * show})`;
      for (const s of streaks) {
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.quadraticCurveTo(s.x + s.len * 0.5 * gustDir, s.y - 4, s.x + s.len * gustDir, s.y);
        ctx.stroke();
      }
    }

    // The grass.
    ctx.fillStyle = vgrad(ctx, ground, g.h, '#2d7a4c', '#123a29');
    ctx.fillRect(0, ground, g.w, g.h - ground);
    ctx.fillStyle = '#3d9a5c';
    for (let i = 0; i < 26; i++) {
      const x = i * 14.5 + ((i * 7) % 5);
      const tall = 7 + ((i * 5) % 7);
      ctx.beginPath();
      ctx.moveTo(x - 4, ground + 1);
      ctx.lineTo(x + sway * 0.5, ground - tall);
      ctx.lineTo(x + 4, ground + 1);
      ctx.fill();
    }
    for (const s of stains) {
      ctx.fillStyle = `rgba(122,62,196,${0.7 * s.life})`;
      ctx.beginPath();
      ctx.ellipse(s.x, ground + 7, 17, 5, 0, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(s.x + 15, ground + 11, 5, 2.2, 0, 0, TAU);
      ctx.fill();
    }

    drawCanopy(ctx, g.w, sway);

    for (const f of fruits) {
      let x = f.x;
      let y = f.y;
      let r = f.r;
      if (f.hang > 0) {
        // On the branch: it grows, then it shakes before it lets go.
        r *= clamp(f.age / 0.2, 0.3, 1);
        x += Math.sin(f.age * 34) * clamp(1.6 - f.hang * 3, 0, 1.6);
        y -= 4 * clamp(f.hang, 0, 1);
      }
      if (f.kind === BURR) {
        drawBurr(ctx, x, y, r, f.rot);
      } else {
        if (f.kind === GOLD) {
          ctx.globalAlpha = 0.5 + Math.sin(g.time * 9) * 0.2;
          star(ctx, x, y, r * 1.9, 4, 0.28, g.time * 2);
          ctx.fillStyle = '#fff6b8';
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        drawPlum(ctx, x, y, r, f.rot, f.kind === GOLD);
      }
    }

    drawBasket(ctx);
    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g, x) {
    tx = x;
  },

  move(g, x) {
    // A mouse moves the basket with no button down.
    tx = x;
  },

  demo(g, dt) {
    if (!g.pointer.down) g.press(demoX, g.h - 26);
    // Go for the plum that is lowest and still above the basket.
    let best: Fruit | null = null;
    for (const f of fruits) {
      if (f.kind === BURR || !f.seen || f.past) continue;
      if (!best || f.y > best.y) best = f;
    }
    let goal = best ? best.x + best.err : demoX;
    // Step out from under a burr that is about to arrive.
    for (const f of fruits) {
      if (f.kind !== BURR || f.past || f.hang > 0) continue;
      const eta = (rim - f.y) / Math.max(60, f.vy);
      if (eta < 0.42 && Math.abs(f.x - goal) < HALF + 12) {
        goal = f.x + (goal >= f.x ? 1 : -1) * (HALF + 20);
      }
    }
    demoX = approach(demoX, clamp(goal, HALF, g.w - HALF), 8.5, dt);
    g.moveTo(demoX, g.h - 26);
  },
});
