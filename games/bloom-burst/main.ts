import { TAU, circle, clamp, createGame, dist, ease, hsl, lerp, lives, ring, star, type Game } from '@thumbcade/kit';

const MAX_LIVES = 3;
/** Seconds of play until the show is at its base hardest. After that it still creeps up. */
const RAMP = 44;
/** A touch this near to a rocket bursts it. */
const TOUCH = 36;
const HUES = [348, 42, 190, 276, 130, 18] as const;

const WAIT = 0;
const RISE = 1;
const HANG = 2;
const FALL = 3;

const PEONY = 0;
const RINGS = 1;
const WILLOW = 2;

/** Share of the rise time after which a burst is perfect, and after which it is good. */
const PERFECT_FROM = 0.8;
const GOOD_FROM = 0.55;

interface Rocket {
  phase: number;
  /** Seconds in this phase. Below zero in WAIT: the time until launch. */
  t: number;
  x0: number;
  ax: number;
  ay: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  rise: number;
  hang: number;
  drift: number;
  curve: number;
  ph: number;
  hue: number;
  wave: number;
  /** Seconds until a bloom next to it sets it off. Below zero: no fuse. */
  fuse: number;
  link: number;
  /** The first rocket of the round waits at the top until it is burst. */
  first: boolean;
  /** Demo player: the share of the rise at which it taps, and whether it sees this rocket at all. */
  demoAt: number;
  blind: boolean;
}

interface Bloom {
  x: number;
  y: number;
  t: number;
  life: number;
  r: number;
  hue: number;
  style: number;
  rot: number;
  n: number;
}

let rockets: Rocket[] = [];
let blooms: Bloom[] = [];
let hearts = MAX_LIVES;
let heat = 0;
let waves = 0;
let waveIn = 0;
/** True after the first rocket is burst. The show starts then. */
let begun = false;
/** Seconds after a dud in which more duds cost nothing. A group that falls together costs one heart, not three. */
let grace = 0;
let base = 600;
let demoWait = 0;

const level = (): number => clamp(heat / RAMP, 0, 1);
const extra = (): number => Math.max(0, heat - RAMP);

function layout(g: Game): void {
  base = g.h - 26;
}

function rocket(g: Game, ax: number, ay: number, delay: number, wave: number): Rocket {
  const k = level();
  const x0 = clamp(ax + g.range(-55, 55), 20, g.w - 20);
  return {
    phase: WAIT,
    t: -delay,
    x0,
    ax,
    ay,
    x: x0,
    y: base - 18,
    vx: 0,
    vy: 0,
    rise: (lerp(1.35, 0.9, k) - Math.min(0.2, extra() * 0.008)) * g.range(0.93, 1.07),
    hang: lerp(0.5, 0.16, k),
    drift: g.range(-22, 22),
    // Later rockets do not fly straight.
    curve: k > 0.35 ? g.range(-1, 1) * 22 * k : 0,
    ph: g.range(0, TAU),
    hue: g.pick(HUES),
    wave,
    fuse: -1,
    link: 0,
    first: false,
    demoAt: g.range(0.7, 0.99),
    blind: g.chance(0.04 + 0.1 * k + Math.min(0.1, extra() * 0.004)),
  };
}

function launchWave(g: Game): void {
  const k = level();
  waves++;
  let n: number;
  if (waves === 1) n = 2;
  else if (waves === 2) n = 1;
  else if (waves === 3) n = 3;
  else {
    const r = g.rnd();
    const one = lerp(0.4, 0.25, k);
    const two = one + lerp(0.38, 0.33, k);
    const three = two + lerp(0.2, 0.27, k);
    n = r < one ? 1 : r < two ? 2 : r < three ? 3 : 4;
  }
  const top = 160;
  const low = Math.max(top + 70, g.h * 0.52);
  const cx = g.range(64, g.w - 64);
  const cy = g.range(top + 20, low - 20);
  const turn = g.range(0, TAU);
  // Later, one rocket of a group now and then starts late.
  const late = n >= 2 && k > 0.4 && g.chance(0.35) ? g.int(0, n - 1) : -1;
  for (let i = 0; i < n; i++) {
    const a = turn + (i * TAU) / n;
    // The groups get looser, so one bloom does not always reach all of a group.
    const d = n === 1 ? 0 : g.range(lerp(24, 34, k), lerp(40, 60, k));
    const ax = clamp(cx + Math.cos(a) * d, 26, g.w - 26);
    const ay = clamp(cy + Math.sin(a) * d * 0.9, top, low);
    rockets.push(rocket(g, ax, ay, i === late ? g.range(0.35, 0.5) : g.range(0, 0.22), waves));
  }
}

/** Put a rocket on its way up. `u` is the share of the rise time that is over. It slows down as it nears the top. */
function climb(r: Rocket, u: number): void {
  r.y = lerp(base - 18, r.ay, 1 - (1 - u) * (1 - u));
  r.x = lerp(r.x0, r.ax, u) + Math.sin(u * Math.PI * 1.5 + r.ph) * r.curve * (1 - u);
}

/** 3 for a burst at the top of the path, 2 for a good one, 1 for early or late. */
function quality(r: Rocket): number {
  if (r.phase === HANG) return 3;
  if (r.phase === RISE) {
    const u = r.t / r.rise;
    return u >= PERFECT_FROM ? 3 : u >= GOOD_FROM ? 2 : 1;
  }
  return r.t < 0.1 ? 3 : r.t < 0.32 ? 2 : 1;
}

/** Burst a rocket. `q` is the quality of the tap, or 0 if another bloom set it off. */
function explode(g: Game, i: number, q: number): void {
  const r = rockets[i]!;
  rockets.splice(i, 1);
  const link = q === 0 ? r.link : 0;
  const size = q === 3 ? 84 : q === 2 ? 64 : q === 1 ? 44 : 58;
  // In a chain the first rocket gives 1, the next 2, and so on.
  const pts = q === 0 ? Math.min(link, 5) : q;
  g.add(pts);
  if (r.first) begun = true;

  const style = q === 1 ? PEONY : g.pick([PEONY, PEONY, RINGS, WILLOW]);
  blooms.push({
    x: r.x,
    y: r.y,
    t: 0,
    life: style === WILLOW ? 1.35 : 0.95,
    r: size,
    hue: style === WILLOW ? 44 : r.hue,
    style,
    rot: g.range(0, TAU),
    n: q === 3 ? 22 : 16,
  });

  g.sfx.noise({ d: 0.3, v: q === 3 ? 0.3 : q === 1 ? 0.14 : 0.2, f: 900 });
  g.sfx.tone({ f: 120, to: 45, d: 0.26, type: 'sine', v: q === 1 ? 0.12 : 0.22 });
  g.sfx.noise({ d: 0.22, v: 0.07, f: 7000, at: 0.1 });
  if (q === 3) {
    g.sfx.good();
    g.haptic(20);
    g.flash(hsl(r.hue, 100, 80), 0.1);
    g.pop(clamp(r.x, 66, g.w - 66), r.y - size * 0.55, 'Perfect +3', '#fff', 22);
  } else if (q === 0) {
    g.sfx.blip(Math.min(link + 2, 9));
    g.haptic(10);
    g.pop(clamp(r.x, 20, g.w - 20), r.y - 28, `+${pts}`, hsl(r.hue, 100, 80), 18 + Math.min(link, 4) * 2);
  } else {
    g.sfx.blip(q);
    g.haptic(12);
    g.pop(clamp(r.x, 20, g.w - 20), r.y - 30, `+${pts}`, q === 2 ? '#fff' : 'rgba(255,255,255,0.7)', q === 2 ? 22 : 18);
  }

  // The bloom lights the fuse of every rocket inside it.
  for (const o of rockets) {
    if (o.phase === WAIT || o.fuse >= 0) continue;
    const d = dist(o.x, o.y, r.x, r.y);
    if (d <= size + 6) {
      o.fuse = 0.09 + (0.08 * d) / size;
      o.link = link + 1;
    }
  }
}

function dud(g: Game, i: number): void {
  const r = rockets[i]!;
  rockets.splice(i, 1);
  g.burst(r.x, r.y, '#8a8fa8', { n: 9, speed: 80, life: 0.5, size: 4, grav: -60 });
  g.sfx.noise({ d: 0.25, v: 0.16, f: 500 });
  if (grace > 0) return;
  grace = 0.9;
  hearts--;
  g.flash('#ff2d55', 0.18);
  g.shake(6);
  g.haptic(40);
  if (hearts <= 0) g.over();
  else g.sfx.bad();
}

// ---------------------------------------------------------------- drawing

/** Roofs of the town: x, width, height, kind of roof. */
const TOWN: ReadonlyArray<readonly [number, number, number, number]> = [
  [-6, 40, 30, 1],
  [32, 28, 50, 2],
  [60, 44, 26, 0],
  [102, 24, 44, 1],
  [124, 36, 58, 2],
  [158, 52, 30, 0],
  [208, 24, 48, 1],
  [230, 40, 34, 2],
  [268, 30, 56, 1],
  [296, 42, 28, 0],
  [334, 34, 42, 2],
];

function drawTown(ctx: CanvasRenderingContext2D, g: Game): void {
  ctx.fillStyle = '#11163c';
  ctx.beginPath();
  ctx.ellipse(70, base + 30, 210, 96, 0, 0, TAU);
  ctx.ellipse(310, base + 40, 190, 88, 0, 0, TAU);
  ctx.fill();
  // Trees on the hills.
  ctx.fillStyle = '#0c1030';
  for (let i = 0; i < 7; i++) {
    const x = 18 + i * 54 + ((i * 13) % 9);
    circle(ctx, x, base - 50 - ((i * 17) % 22), 11 + (i % 3) * 3, '#0c1030');
  }
  ctx.fillStyle = '#070919';
  for (const [x, w, h, roof] of TOWN) {
    const top = base - h;
    ctx.fillRect(x, top, w, h + 2);
    ctx.beginPath();
    if (roof === 1) {
      ctx.moveTo(x - 3, top);
      ctx.lineTo(x + w / 2, top - w * 0.42);
      ctx.lineTo(x + w + 3, top);
      ctx.fill();
    } else if (roof === 2) {
      ctx.moveTo(x - 2, top);
      ctx.lineTo(x + w * 0.25, top - 11);
      ctx.lineTo(x + w * 0.75, top - 11);
      ctx.lineTo(x + w + 2, top);
      ctx.fill();
    } else {
      ctx.fillRect(x + w * 0.62, top - 12, 7, 12);
    }
  }
  ctx.fillRect(0, base, g.w, g.h - base);
  ctx.fillStyle = '#ffd98a';
  for (let b = 0; b < TOWN.length; b++) {
    const [x, w, h] = TOWN[b]!;
    const cols = Math.floor((w - 8) / 9);
    const rows = Math.floor((h - 8) / 12);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((b * 7 + r * 5 + c * 3) % 4 === 0) ctx.fillRect(x + 6 + c * 9, base - h + 7 + r * 12, 4, 6);
      }
    }
  }
}

function drawRocket(ctx: CanvasRenderingContext2D, g: Game, r: Rocket): void {
  if (r.phase === WAIT) return;
  const falling = r.phase === FALL;
  const sp = Math.hypot(r.vx, r.vy);
  // The tail: it points back along the path.
  if (sp > 20) {
    const ux = r.vx / sp;
    const uy = r.vy / sp;
    const len = Math.min(58, sp * 0.1);
    ctx.lineCap = 'round';
    if (falling) {
      // A rocket on its way down only smokes.
      for (let j = 1; j <= 3; j++) {
        circle(ctx, r.x - ux * len * j * 0.45 + Math.sin(g.time * 9 + j + r.ph) * 3, r.y - uy * len * j * 0.45, 3 + j, `rgba(150,155,180,${0.3 - j * 0.07})`);
      }
    } else {
      for (let j = 0; j < 3; j++) {
        ctx.beginPath();
        ctx.moveTo(r.x - ux * len * (j / 3), r.y - uy * len * (j / 3));
        ctx.lineTo(r.x - ux * len * ((j + 1) / 3), r.y - uy * len * ((j + 1) / 3));
        ctx.lineWidth = 4.6 - j * 1.3;
        ctx.strokeStyle = `rgba(255,214,140,${0.8 - j * 0.25})`;
        ctx.stroke();
      }
      // Sparks that drop off the tail.
      for (let j = 0; j < 3; j++) {
        const f = (g.time * 3.1 + j * 0.37 + r.ph) % 1;
        circle(ctx, r.x - ux * len * (0.4 + f) + Math.sin(j * 5 + r.ph) * 4, r.y - uy * len * (0.4 + f) + f * 8, 1.6 * (1 - f) + 0.4, `rgba(255,190,110,${0.8 * (1 - f)})`);
      }
    }
  }
  const q = quality(r);
  if (q === 3) {
    // The moment to tap: a star that twinkles round the rocket.
    const pulse = 0.5 + Math.sin(g.time * 16 + r.ph) * 0.5;
    star(ctx, r.x, r.y, 15 + pulse * 5, 4, 0.26, g.time * 2 + r.ph);
    ctx.fillStyle = `rgba(255,255,255,${0.75 + pulse * 0.25})`;
    ctx.fill();
    ring(ctx, r.x, r.y, 17 + pulse * 2, 1.5, 'rgba(255,255,255,0.35)');
  } else if (q === 2 && !falling) {
    ring(ctx, r.x, r.y, 12, 2, 'rgba(255,255,255,0.45)');
  }
  circle(ctx, r.x, r.y, 12, hsl(r.hue, 100, 70, falling ? 0.1 : 0.22));
  circle(ctx, r.x, r.y, 7.5, hsl(r.hue, 100, 72, falling ? 0.15 : 0.45));
  circle(ctx, r.x, r.y, falling ? 3.4 : 4.4, falling ? '#ff8a66' : '#fff6dc');
}

function drawBloom(ctx: CanvasRenderingContext2D, g: Game, b: Bloom): void {
  const p = b.t / b.life;
  const open = ease.outCubic(Math.min(1, p * 2.2));
  const fade = p < 0.5 ? 1 : Math.max(0, (1 - p) / 0.5);
  const d = b.r * open;
  const sag = (b.style === WILLOW ? 78 : 22) * p * p;

  // The glow in the air round the bloom.
  const glow = ctx.createRadialGradient(b.x, b.y, 2, b.x, b.y, b.r * 1.5);
  glow.addColorStop(0, hsl(b.hue, 100, 70, 0.34 * fade * fade));
  glow.addColorStop(1, hsl(b.hue, 100, 70, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(b.x - b.r * 1.5, b.y - b.r * 1.5, b.r * 3, b.r * 3);
  if (b.t < 0.12) circle(ctx, b.x, b.y, b.r * 0.4 * (1 - b.t / 0.12) + 4, `rgba(255,255,255,${0.9 * (1 - b.t / 0.12)})`);

  ctx.lineCap = 'round';
  if (b.style === WILLOW) {
    // Long gold trails that hang down.
    ctx.globalAlpha = fade;
    ctx.strokeStyle = hsl(44, 100, 66);
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < b.n; i++) {
      const a = b.rot + (i * TAU) / b.n;
      const f = 0.78 + 0.22 * (((i * 7) % 5) / 4);
      const ex = Math.cos(a) * d * f;
      const ey = Math.sin(a) * d * f + sag * (1 + (i % 3) * 0.35);
      ctx.moveTo(b.x + ex * 0.3, b.y + ey * 0.22);
      ctx.quadraticCurveTo(b.x + ex * 0.85, b.y + ey * 0.55, b.x + ex, b.y + ey);
    }
    ctx.stroke();
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath();
    for (let i = 0; i < b.n; i++) {
      const a = b.rot + (i * TAU) / b.n;
      const f = 0.78 + 0.22 * (((i * 7) % 5) / 4);
      const x = b.x + Math.cos(a) * d * f;
      const y = b.y + Math.sin(a) * d * f + sag * (1 + (i % 3) * 0.35);
      ctx.moveTo(x + 2.2, y);
      ctx.arc(x, y, 2.2, 0, TAU);
    }
    ctx.fill();
  } else {
    if (b.style === PEONY) {
      // Streaks from the middle with a bright dot at each end.
      ctx.globalAlpha = fade * 0.75;
      ctx.strokeStyle = hsl(b.hue, 100, 62);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < b.n; i++) {
        const a = b.rot + (i * TAU) / b.n;
        const f = 0.84 + 0.16 * (((i * 5) % 4) / 3);
        ctx.moveTo(b.x + Math.cos(a) * d * f * 0.62, b.y + Math.sin(a) * d * f * 0.62 + sag * 0.6);
        ctx.lineTo(b.x + Math.cos(a) * d * f, b.y + Math.sin(a) * d * f + sag);
      }
      ctx.stroke();
    }
    // The dots. Near the end they flicker.
    ctx.fillStyle = hsl(b.hue, 100, 74);
    ctx.beginPath();
    for (let i = 0; i < b.n; i++) {
      if (p > 0.55 && Math.sin(g.time * 34 + i * 1.7) < -0.15) continue;
      const a = b.rot + (i * TAU) / b.n;
      const f = b.style === RINGS ? 1 : 0.84 + 0.16 * (((i * 5) % 4) / 3);
      const x = b.x + Math.cos(a) * d * f;
      const y = b.y + Math.sin(a) * d * f + sag;
      ctx.moveTo(x + 2.8, y);
      ctx.arc(x, y, 2.8, 0, TAU);
    }
    ctx.globalAlpha = fade;
    ctx.fill();
    // A smaller shell inside, in a second color.
    const inner = Math.round(b.n * 0.55);
    ctx.fillStyle = b.style === RINGS ? hsl((b.hue + 150) % 360, 100, 76) : '#fff6dc';
    ctx.beginPath();
    for (let i = 0; i < inner; i++) {
      if (p > 0.45 && Math.sin(g.time * 30 + i * 2.3) < 0) continue;
      const a = b.rot + 0.3 + (i * TAU) / inner;
      const x = b.x + Math.cos(a) * d * 0.5;
      const y = b.y + Math.sin(a) * d * 0.5 + sag * 0.7;
      ctx.moveTo(x + 2, y);
      ctx.arc(x, y, 2, 0, TAU);
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

createGame({
  bg: '#060920',
  hint: 'tap',

  hintAt(g) {
    const r = rockets.find((o) => o.first);
    // A little under the rocket, so the finger does not hide it.
    return r ? { x: r.ax + 14, y: r.ay + 26 } : { x: g.w / 2, y: g.h * 0.45 };
  },

  start(g) {
    layout(g);
    rockets = [];
    blooms = [];
    hearts = MAX_LIVES;
    heat = 0;
    waves = 0;
    waveIn = 0.25;
    begun = false;
    grace = 0;
    // The first rocket is in the air in the first frame. It waits at the top until it is burst.
    const r = rocket(g, g.w / 2 + g.range(-24, 24), Math.max(190, g.h * 0.4), 0, 0);
    r.phase = RISE;
    r.rise = 1.3;
    r.t = r.rise * 0.42;
    r.first = true;
    r.blind = false;
    r.hue = 42;
    r.curve = 0;
    climb(r, 0.42);
    r.vy = -220;
    rockets.push(r);
    demoWait = r.rise * 0.58 + g.range(0.3, 0.45);
  },

  resize: layout,

  update(g, dt) {
    layout(g);
    grace -= dt;
    for (let i = blooms.length - 1; i >= 0; i--) {
      blooms[i]!.t += dt;
      if (blooms[i]!.t >= blooms[i]!.life) blooms.splice(i, 1);
    }

    for (let i = rockets.length - 1; i >= 0; i--) {
      const r = rockets[i]!;
      const ox = r.x;
      const oy = r.y;
      if (r.phase === WAIT) {
        r.t += dt;
        if (r.t < 0) continue;
        r.phase = RISE;
        r.t = 0;
        g.sfx.noise({ d: 0.22, v: 0.05, f: 2600 });
      }
      if (r.phase === RISE) {
        r.t += dt;
        const u = Math.min(1, r.t / r.rise);
        climb(r, u);
        if (u >= 1) {
          r.phase = HANG;
          r.t = 0;
        }
      } else if (r.phase === HANG) {
        if (!r.first) r.t += dt;
        r.x = r.ax + Math.sin(g.time * 5 + r.ph) * 1.5;
        r.y = r.ay + Math.sin(g.time * 7 + r.ph) * 1.2;
        if (r.t >= r.hang) {
          r.phase = FALL;
          r.t = 0;
        }
      } else {
        r.t += dt;
        r.y = r.ay + 230 * r.t * r.t;
        r.x = r.ax + r.drift * r.t;
      }
      r.vx = (r.x - ox) / dt;
      r.vy = (r.y - oy) / dt;

      if (r.fuse >= 0) {
        r.fuse -= dt;
        if (r.fuse < 0) explode(g, i, 0);
      } else if (r.phase === FALL && (r.t >= lerp(1, 0.62, level()) || r.y >= base - 46)) {
        dud(g, i);
        if (g.state !== 'playing') return;
      }
    }

    // The show starts after the first rocket is burst.
    if (!begun) return;
    heat += dt;
    waveIn -= dt;
    if (waveIn <= 0 && rockets.length < 12) {
      launchWave(g);
      waveIn = (lerp(1.25, 0.66, level()) - Math.min(0.2, extra() * 0.008)) * g.range(0.85, 1.15);
    }
  },

  draw(g, ctx) {
    layout(g);
    const sky = ctx.createLinearGradient(0, 0, 0, base);
    sky.addColorStop(0, '#050819');
    sky.addColorStop(0.6, '#151a4d');
    sky.addColorStop(1, '#3a2b63');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, g.w, g.h);

    // Stars and a thin moon.
    for (let i = 0; i < 42; i++) {
      const x = (i * 97 + 31) % g.w;
      const y = (i * 61 + 17) % Math.max(1, base - 90);
      const a = 0.25 + 0.3 * (0.5 + 0.5 * Math.sin(g.time * 1.7 + i * 2.1));
      ctx.fillStyle = `rgba(255,255,255,${a})`;
      ctx.fillRect(x, y, i % 5 === 0 ? 2 : 1.3, i % 5 === 0 ? 2 : 1.3);
    }
    circle(ctx, 306, 150, 15, '#f3ecd2');
    circle(ctx, 300, 146, 14, '#0c1133');

    ctx.globalCompositeOperation = 'lighter';
    for (const b of blooms) drawBloom(ctx, g, b);
    ctx.globalCompositeOperation = 'source-over';
    for (const r of rockets) drawRocket(ctx, g, r);

    drawTown(ctx, g);
    // The blooms light the roofs a little.
    let light = 0;
    let hue = 0;
    for (const b of blooms) {
      const f = Math.max(0, 1 - b.t / (b.life * 0.6)) * (b.r / 84);
      if (f > light) {
        light = f;
        hue = b.hue;
      }
    }
    if (light > 0) {
      const lit = ctx.createLinearGradient(0, base - 90, 0, g.h);
      lit.addColorStop(0, hsl(hue, 100, 70, 0));
      lit.addColorStop(1, hsl(hue, 100, 70, 0.15 * light));
      ctx.fillStyle = lit;
      ctx.fillRect(0, base - 90, g.w, g.h - base + 90);
    }

    lives(ctx, g.w / 2 - 22, 108, hearts, MAX_LIVES);
  },

  down(g, x, y) {
    // The nearest rocket wins the touch.
    let pick = -1;
    let near = TOUCH;
    for (let i = 0; i < rockets.length; i++) {
      const r = rockets[i]!;
      if (r.phase === WAIT || r.fuse >= 0) continue;
      const d = dist(x, y, r.x, r.y);
      if (d <= near) {
        near = d;
        pick = i;
      }
    }
    if (pick >= 0) {
      explode(g, pick, quality(rockets[pick]!));
    } else {
      // A tap on empty sky: a small sparkle, and no penalty.
      g.burst(x, y, '#cfe0ff', { n: 5, speed: 70, life: 0.25, size: 2.5, grav: 0 });
      g.sfx.tick();
    }
  },

  demo(g, dt) {
    demoWait -= dt;
    if (demoWait > 0) return;
    let pick = -1;
    let most = -1;
    for (let i = 0; i < rockets.length; i++) {
      const r = rockets[i]!;
      if (r.phase === WAIT || r.fuse >= 0 || r.blind) continue;
      const u = r.phase === RISE ? r.t / r.rise : 1;
      if (u < r.demoAt) continue;
      // Count the rockets that this bloom would set off.
      let n = 0;
      let coming = false;
      for (const o of rockets) {
        if (o === r || o.fuse >= 0) continue;
        if (o.phase !== WAIT && dist(o.x, o.y, r.x, r.y) < 70) n++;
        else if (o.wave === r.wave && (o.phase === WAIT || o.phase === RISE)) coming = true;
      }
      // While this rocket still hangs, wait for the others of its group to come up.
      const spare = r.phase === RISE || (r.phase === HANG && r.hang - r.t > 0.14);
      if (coming && spare && !r.first) continue;
      if (n > most) {
        most = n;
        pick = i;
      }
    }
    if (pick < 0) return;
    const r = rockets[pick]!;
    g.press(r.x + g.range(-16, 16), r.y + g.range(-16, 16));
    g.release();
    demoWait = g.range(0.22, 0.4);
  },
});
