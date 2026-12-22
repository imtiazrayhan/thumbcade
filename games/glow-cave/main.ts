import { circle, clamp, createGame, lerp, star, vgrad, type Game } from '@thumbcade/kit';

/** Width of one slice of cave wall. */
const COL = 20;
const FLY_X = 104;
const FLY_R = 9;

interface Column {
  /** Middle of the gap. */
  c: number;
  gap: number;
  /** A star to collect, as an offset from the middle. Null if there is none or it is taken. */
  star: number | null;
}

let cols: Column[] = [];
/** Pixels the first column is already past the left edge. */
let offset = 0;
let dist = 0;
let bonus = 0;
let y = 0;
let vy = 0;
let holding = false;
let flying = false;
let mid = 0;
let aim = 0;
let aimFor = 0;
let sinceStar = 0;
let trail: Array<{ x: number; y: number }> = [];
let wing = 0;

const speedAt = (d: number): number => Math.min(150 + d * 0.011, 270);
const gapAt = (d: number): number => Math.max(128, 290 - d * 0.013);

function addColumn(g: Game): void {
  const d = dist + cols.length * COL;
  const gap = gapAt(d);
  const lo = gap / 2 + 26;
  const hi = g.h - gap / 2 - 26;
  if (--aimFor <= 0) {
    // Pick a new place for the tunnel to head to. The bends get sharper with distance.
    const swing = Math.min(70 + d * 0.02, 260);
    aim = clamp(mid + g.range(-swing, swing), lo, hi);
    aimFor = g.int(6, 14);
  }
  const maxStep = Math.min(5 + d * 0.0011, 13);
  mid = clamp(mid + clamp((aim - mid) * 0.25, -maxStep, maxStep), lo, hi);
  let s: number | null = null;
  if (d > 500 && ++sinceStar > 22 && g.chance(0.12)) {
    s = g.range(-gap * 0.26, gap * 0.26);
    sinceStar = 0;
  }
  cols.push({ c: mid, gap, star: s });
}

/** Top and bottom wall at a screen x, between two columns. */
function wallsAt(x: number): { top: number; bot: number } {
  const f = (x + offset) / COL;
  const i = clamp(Math.floor(f), 0, cols.length - 2);
  const t = clamp(f - i, 0, 1);
  const a = cols[i]!;
  const b = cols[i + 1]!;
  return {
    top: lerp(a.c - a.gap / 2, b.c - b.gap / 2, t),
    bot: lerp(a.c + a.gap / 2, b.c + b.gap / 2, t),
  };
}

createGame({
  bg: '#1a0f2e',
  hint: 'hold',
  space: true,

  start(g) {
    cols = [];
    offset = 0;
    dist = 0;
    bonus = 0;
    mid = g.h / 2;
    aim = mid;
    aimFor = 16;
    sinceStar = 0;
    y = g.h / 2;
    vy = 0;
    holding = false;
    // The firefly waits in the air until the first touch, so nobody crashes before they know the control.
    flying = g.demo;
    trail = [];
    while (cols.length * COL < g.w + COL * 3) addColumn(g);
  },

  update(g, dt) {
    wing += dt * 22;
    if (!flying) {
      y = g.h / 2 + Math.sin(g.time * 3) * 6;
      return;
    }
    const speed = speedAt(dist);
    dist += speed * dt;
    offset += speed * dt;
    while (offset >= COL) {
      offset -= COL;
      cols.shift();
      addColumn(g);
    }

    vy = clamp(vy + (holding ? -900 : 700) * dt, -290, 320);
    y += vy * dt;

    for (const p of trail) p.x -= speed * dt;
    trail.push({ x: FLY_X, y });
    if (trail.length > 14) trail.shift();

    // Stars.
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i]!;
      if (c.star === null) continue;
      const sx = i * COL - offset;
      if (Math.hypot(sx - FLY_X, c.c + c.star - y) < 22) {
        c.star = null;
        bonus += 5;
        g.sfx.coin();
        g.haptic(12);
        g.burst(sx, y, '#ffe066', { n: 12, speed: 150, grav: 0, life: 0.4 });
        g.pop(sx, y - 22, '+5', '#ffe066', 20);
      }
    }
    g.score = Math.floor(dist / 40) + bonus;

    const walls = wallsAt(FLY_X);
    if (y - FLY_R < walls.top || y + FLY_R > walls.bot) {
      g.burst(FLY_X, y, '#ffe066', { n: 26, speed: 260, life: 0.7 });
      g.burst(FLY_X, y, '#fff', { n: 10, speed: 140, life: 0.5 });
      g.over();
    }
  },

  draw(g, ctx) {
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#2a1650', '#150a26');
    ctx.fillRect(0, 0, g.w, g.h);

    // Walls.
    for (const side of [-1, 1]) {
      ctx.beginPath();
      // The outer edge is off the screen, so its outline does not show.
      const edge = side < 0 ? -12 : g.h + 12;
      ctx.moveTo(-COL, edge);
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i]!;
        ctx.lineTo(i * COL - offset, c.c + (side * c.gap) / 2);
      }
      ctx.lineTo(cols.length * COL, edge);
      ctx.closePath();
      ctx.fillStyle = '#0b0518';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#8a5cff';
      ctx.stroke();
    }

    // Stars.
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i]!;
      if (c.star === null) continue;
      star(ctx, i * COL - offset, c.c + c.star, 11 + Math.sin(g.time * 6 + i) * 1.5, 5, 0.5, g.time * 2);
      ctx.fillStyle = '#ffe066';
      ctx.fill();
    }

    if (g.state === 'over') return;

    // Firefly: a glow, a trail and two wings.
    for (let i = 0; i < trail.length; i++) {
      const p = trail[i]!;
      const k = (i + 1) / trail.length;
      ctx.globalAlpha = k * 0.35;
      circle(ctx, p.x, p.y, FLY_R * k, '#ffe066');
    }
    ctx.globalAlpha = 1;
    const glow = ctx.createRadialGradient(FLY_X, y, 2, FLY_X, y, 46);
    glow.addColorStop(0, 'rgba(255,224,102,0.5)');
    glow.addColorStop(1, 'rgba(255,224,102,0)');
    circle(ctx, FLY_X, y, 46, glow);
    const flap = Math.sin(wing) * 5;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.beginPath();
    ctx.ellipse(FLY_X - 3, y - 9 - flap / 2, 5, 9 + flap, -0.5, 0, Math.PI * 2);
    ctx.ellipse(FLY_X + 4, y - 9 - flap / 2, 5, 9 + flap, 0.5, 0, Math.PI * 2);
    ctx.fill();
    circle(ctx, FLY_X, y, FLY_R, '#ffe066');
    circle(ctx, FLY_X + 3, y - 2, 2.2, '#3a2a00');
  },

  down() {
    holding = true;
    flying = true;
  },

  up() {
    holding = false;
  },

  demo(g) {
    // Look a little ahead and steer to the middle of the gap.
    const ahead = wallsAt(FLY_X + 46);
    const want = (ahead.top + ahead.bot) / 2 + 6;
    const soon = y + vy * 0.16;
    if (soon > want && !g.pointer.down) g.press(g.w / 2, g.h / 2);
    else if (soon < want && g.pointer.down) g.release();
  },
});
