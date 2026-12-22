import { approach, circle, clamp, createGame, ease, fillRR, lerp, line, ring, star, vgrad, type Game } from '@thumbcade/kit';

const LANE_W = 100;
const ROAD_X = 30;
const OB_W = 74;
const OB_H = 42;
/** Half the size of the runner for collisions. A little smaller than the drawing, to be kind. */
const PW = 13;
const PH = 17;
const STEP_TIME = 0.09;
const MINT = '#3df2b0';
const GOLD = '#ffd84a';

interface Row {
  y: number;
  blocked: boolean[];
  passed: boolean;
  /** The runner left a blocked lane at the last moment. This pays one time. */
  close: boolean;
}

interface Star {
  lane: number;
  y: number;
}

let rows: Row[] = [];
let stars: Star[] = [];
let lane = 1;
let px = 0;
let fromX = 0;
let stepT = 1;
let lean = 0;
let speed = 260;
/** Seconds of running. The speed comes from this, so the wait before the first touch does not count. */
let run = 0;
/** 0 to 1. The road slows to a stop in front of the first block until the first touch. */
let pace = 1;
let scroll = 0;
let spawned = 0;
/** The side of the first star, and so the side the hint shows: -1 is left, 1 is right. */
let teach = 1;
let downLane = 1;
let tapDir = 0;
let swiped = false;
let demoWait = 0;
let demoIntent = false;
let demoHeld = false;

const laneX = (i: number): number => ROAD_X + LANE_W * (i + 0.5);
const runnerY = (g: Game): number => g.h * 0.78;
/** Things come out of a haze at the top, so nothing covers the score. */
const haze = (y: number): number => clamp((y - 64) / 56, 0, 1);

function addRow(g: Game): void {
  const prev = rows[rows.length - 1];
  const n = spawned++;
  const blocked = [false, false, false];
  let gap = lerp(350, 250, clamp((speed - 260) / 380, 0, 1)) * g.range(0.94, 1.1);

  if (n === 0) {
    // The first block is in the lane of the runner, so the first lesson is "step away".
    blocked[1] = true;
  } else if (n === 1) {
    // The second block is where the first star was, so a player who took the star steps again.
    blocked[1 + teach] = true;
  } else if (prev && n >= 6 && g.chance(Math.min(0.62, (n - 5) * 0.045))) {
    // Two lanes blocked. How far is the open lane from the worst open lane of the row before?
    let free = g.int(0, 2);
    let far = 0;
    for (let p = 0; p < 3; p++) if (!prev.blocked[p]) far = Math.max(far, Math.abs(p - free));
    if (far > 1) {
      // Early, the open lane is never more than one step away. Later a two-step dodge can come, with more room.
      if (n < 16) free = 1;
      else gap *= 1.45;
    }
    blocked[0] = blocked[1] = blocked[2] = true;
    blocked[free] = false;
  } else {
    // More often than not the block comes for the lane the runner is in, so nobody can stand still.
    blocked[g.chance(0.55) ? lane : g.int(0, 2)] = true;
  }

  const y = prev ? prev.y - gap : 130 + (g.h - 480) * 0.1;
  rows.push({ y, blocked, passed: false, close: false });

  if (n === 0) {
    stars.push({ lane: 1 + teach, y });
  } else if (n === 1) {
    stars.push({ lane: 1, y });
  } else {
    const r = g.rnd();
    if (r < 0.4) {
      const open = [0, 1, 2].filter((i) => !blocked[i]);
      stars.push({ lane: g.pick(open), y });
    } else if (r < 0.62 && n > 3) {
      // A star between two rows: a quick step out and back.
      stars.push({ lane: g.int(0, 2), y: y + gap / 2 });
    }
  }
}

function step(g: Game, d: number): void {
  const to = clamp(lane + d, 0, 2);
  if (to === lane) {
    // At the edge of the road. A small lean shows that the touch arrived.
    lean = d * 0.5;
    return;
  }
  const py = runnerY(g);
  // A step out of a blocked lane with the block almost there earns a point.
  for (const r of rows) {
    if (r.passed || r.close || !r.blocked[lane]) continue;
    const d0 = py - PH - (r.y + OB_H / 2);
    if (d0 >= 0 && d0 < speed * 0.15) {
      r.close = true;
      g.add(1);
      g.pop(px, py - 44, 'Close +1', '#fff', 17);
    }
  }
  lane = to;
  fromX = px;
  stepT = 0;
  lean = d;
  g.sfx.tap();
  g.haptic(8);
  g.burst(px, py + 12, 'rgba(255,255,255,0.5)', { n: 4, speed: 70, size: 3, life: 0.3, grav: 0 });
}

function crash(g: Game): void {
  const py = runnerY(g);
  g.burst(px, py, MINT, { n: 24, speed: 270, life: 0.7 });
  g.burst(px, py, '#fff', { n: 12, speed: 150, life: 0.5 });
  g.over();
}

/** A block with teeth on all sides and an angry face. */
function drawBlock(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const hw = OB_W / 2 - 6;
  const hh = OB_H / 2 - 6;
  const t = 7;
  const nx = 5;
  const ny = 3;
  fillRR(ctx, x - hw - 2, y - hh + 5, hw * 2 + 8, hh * 2 + 8, 8, 'rgba(0,0,0,0.3)');
  ctx.beginPath();
  ctx.moveTo(x - hw, y - hh);
  for (let i = 0; i < nx; i++) {
    const x0 = x - hw + (i * 2 * hw) / nx;
    ctx.lineTo(x0 + hw / nx, y - hh - t);
    ctx.lineTo(x0 + (2 * hw) / nx, y - hh);
  }
  for (let i = 0; i < ny; i++) {
    const y0 = y - hh + (i * 2 * hh) / ny;
    ctx.lineTo(x + hw + t, y0 + hh / ny);
    ctx.lineTo(x + hw, y0 + (2 * hh) / ny);
  }
  for (let i = 0; i < nx; i++) {
    const x0 = x + hw - (i * 2 * hw) / nx;
    ctx.lineTo(x0 - hw / nx, y + hh + t);
    ctx.lineTo(x0 - (2 * hw) / nx, y + hh);
  }
  for (let i = 0; i < ny; i++) {
    const y0 = y + hh - (i * 2 * hh) / ny;
    ctx.lineTo(x - hw - t, y0 - hh / ny);
    ctx.lineTo(x - hw, y0 - (2 * hh) / ny);
  }
  ctx.closePath();
  ctx.fillStyle = '#ff4d6d';
  ctx.fill();
  fillRR(ctx, x - hw + 3, y - hh + 3, hw * 2 - 6, hh * 2 - 6, 6, '#a3123c');
  line(ctx, x - 17, y - 5, x - 6, y, 4, '#fff');
  line(ctx, x + 17, y - 5, x + 6, y, 4, '#fff');
}

/** The runner from above: shoes, hands, a body with a pack, and a cap. It runs up the screen. */
function drawRunner(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const stride = Math.sin(scroll * 0.05) * 7 * Math.min(1, pace * 2);
  const move = Math.abs(lean);
  ctx.save();
  ctx.translate(x, y);
  const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 44);
  glow.addColorStop(0, 'rgba(61,242,176,0.28)');
  glow.addColorStop(1, 'rgba(61,242,176,0)');
  circle(ctx, 0, 0, 44, glow);
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath();
  ctx.ellipse(4, 9, 21, 23, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.rotate(lean * 0.3);
  // A step stretches the runner sideways for a moment.
  ctx.scale(1.3 * (1 + move * 0.16), 1.3 * (1 - move * 0.1));
  fillRR(ctx, -11, -7 + stride, 9, 16, 4.5, '#eafff7');
  fillRR(ctx, 2, -7 - stride, 9, 16, 4.5, '#eafff7');
  circle(ctx, -15, -2 - stride * 0.8, 5, '#1fb98a');
  circle(ctx, 15, -2 + stride * 0.8, 5, '#1fb98a');
  fillRR(ctx, -13, -12, 26, 25, 10, MINT);
  fillRR(ctx, -8, 3, 16, 9, 4, '#16916c');
  circle(ctx, 0, -5, 9.5, '#fff');
  ctx.beginPath();
  ctx.ellipse(0, -11, 7.5, 5, 0, Math.PI, 0);
  ctx.fillStyle = GOLD;
  ctx.fill();
  ctx.restore();
}

createGame({
  bg: '#0d1b3d',
  hint: 'tap',
  arrows: true,

  hintAt(g) {
    return { x: g.w / 2 + teach * 100, y: g.h * 0.89 };
  },

  start(g) {
    rows = [];
    stars = [];
    lane = 1;
    px = laneX(1);
    fromX = px;
    stepT = 1;
    lean = 0;
    speed = 260;
    run = 0;
    pace = 1;
    scroll = 0;
    spawned = 0;
    teach = g.chance(0.5) ? 1 : -1;
    downLane = 1;
    tapDir = 0;
    swiped = false;
    demoWait = 0;
    demoIntent = false;
    demoHeld = false;
    while (rows.length === 0 || rows[rows.length - 1]!.y > -80) addRow(g);
  },

  update(g, dt) {
    const py = runnerY(g);
    if (!g.touched && !g.demo) {
      // The road eases to a stop in front of the first block. Nobody crashes before they know the control.
      const first = rows[0];
      const d = first ? py - PH - (first.y + OB_H / 2) : 999;
      pace = clamp((d - 56) / 150, 0, 1);
    } else {
      pace = Math.min(1, pace + dt * 5);
    }
    run += dt * pace;
    speed = Math.min(640, 260 + run * 6.4);
    const dy = speed * pace * dt;
    scroll += dy;

    if (stepT < 1) stepT = Math.min(1, stepT + dt / STEP_TIME);
    px = lerp(fromX, laneX(lane), ease.outCubic(stepT));
    lean = approach(lean, 0, 12, dt);

    for (let i = stars.length - 1; i >= 0; i--) {
      const s = stars[i]!;
      s.y += dy;
      if (Math.abs(s.y - py) < 28 && Math.abs(laneX(s.lane) - px) < 34) {
        stars.splice(i, 1);
        g.add(3);
        g.sfx.coin();
        g.haptic(12);
        g.burst(laneX(s.lane), s.y, GOLD, { n: 12, speed: 160, grav: 0, life: 0.4 });
        g.pop(laneX(s.lane), py - 40, '+3', GOLD, 22);
      } else if (s.y > g.h + 40) {
        stars.splice(i, 1);
      }
    }

    for (const r of rows) {
      r.y += dy;
      if (r.passed) continue;
      if (r.y - OB_H / 2 > py + PH) {
        r.passed = true;
        g.add(1);
        g.sfx.tone({ f: 500 + Math.min(run, 60) * 6, d: 0.05, type: 'triangle', v: 0.12 });
        continue;
      }
      if (Math.abs(r.y - py) >= OB_H / 2 + PH - 3) continue;
      for (let i = 0; i < 3; i++) {
        if (r.blocked[i] && Math.abs(laneX(i) - px) < OB_W / 2 + PW - 4) {
          crash(g);
          return;
        }
      }
    }
    while (rows.length > 0 && rows[0]!.y > g.h + 60) rows.shift();
    while (rows.length === 0 || rows[rows.length - 1]!.y > -80) addRow(g);
  },

  draw(g, ctx) {
    const py = runnerY(g);
    const roadW = LANE_W * 3;
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#0a1330', '#13265c');
    ctx.fillRect(0, 0, g.w, g.h);
    ctx.fillStyle = 'rgba(120,160,255,0.07)';
    ctx.fillRect(ROAD_X, 0, roadW, g.h);

    // Lane marks and the blocks of the curb move with the road. They are what shows the speed.
    const off = scroll % 72;
    for (let y = off - 72; y < g.h; y += 72) {
      fillRR(ctx, ROAD_X + LANE_W - 3, y, 6, 34, 3, 'rgba(255,255,255,0.22)');
      fillRR(ctx, ROAD_X + LANE_W * 2 - 3, y, 6, 34, 3, 'rgba(255,255,255,0.22)');
      ctx.fillStyle = '#5b86ff';
      ctx.fillRect(ROAD_X - 8, y, 8, 36);
      ctx.fillRect(ROAD_X + roadW, y, 8, 36);
      ctx.fillStyle = '#22387f';
      ctx.fillRect(ROAD_X - 8, y + 36, 8, 36);
      ctx.fillRect(ROAD_X + roadW, y + 36, 8, 36);
    }
    // Low posts next to the road pass faster than the road, for depth.
    const off2 = (scroll * 1.25) % 150;
    for (let y = off2 - 150; y < g.h; y += 150) {
      fillRR(ctx, 4, y, 10, 26, 5, 'rgba(111,155,255,0.3)');
      fillRR(ctx, g.w - 14, y + 75, 10, 26, 5, 'rgba(111,155,255,0.3)');
    }

    // Streaks of air, more of them as the road gets faster.
    const fast = clamp((speed * pace - 300) / 340, 0, 1);
    if (fast > 0) {
      ctx.fillStyle = '#fff';
      for (let i = 0; i < 7; i++) {
        const sy = ((scroll * 1.7 + i * 173) % (g.h + 160)) - 80;
        ctx.globalAlpha = fast * 0.16 * haze(sy);
        ctx.fillRect(ROAD_X + 14 + ((i * 97) % (roadW - 28)), sy, 2, 46 + fast * 40);
      }
      ctx.globalAlpha = 1;
    }

    for (const s of stars) {
      const a = haze(s.y);
      if (a <= 0) continue;
      const x = laneX(s.lane);
      const pulse = Math.sin(g.time * 7 + s.lane) * 1.5;
      ctx.globalAlpha = a * 0.55;
      ring(ctx, x, s.y, 21 + pulse, 2, '#ffe9a0');
      ctx.globalAlpha = a;
      star(ctx, x, s.y, 15 + pulse, 5, 0.5, -Math.PI / 2 + Math.sin(g.time * 2.4) * 0.25);
      ctx.fillStyle = GOLD;
      ctx.fill();
      star(ctx, x, s.y - 1, 7, 5, 0.5, -Math.PI / 2 + Math.sin(g.time * 2.4) * 0.25);
      ctx.fillStyle = '#fff3b0';
      ctx.fill();
    }
    for (const r of rows) {
      const a = haze(r.y);
      if (a <= 0) continue;
      ctx.globalAlpha = a;
      for (let i = 0; i < 3; i++) if (r.blocked[i]) drawBlock(ctx, laneX(i), r.y);
    }
    ctx.globalAlpha = 1;

    if (g.state === 'over') return;

    // A streak behind a step.
    if (stepT < 1) {
      ctx.globalAlpha = (1 - stepT) * 0.4;
      fillRR(ctx, Math.min(fromX, px), py - 11, Math.abs(px - fromX), 22, 11, MINT);
      ctx.globalAlpha = 1;
    }
    drawRunner(ctx, px, py);
  },

  down(g, x) {
    downLane = lane;
    tapDir = x < g.w / 2 ? -1 : 1;
    swiped = false;
    step(g, tapDir);
  },

  swipe(g, dir) {
    if (dir !== 'left' && dir !== 'right') return;
    const d = dir === 'left' ? -1 : 1;
    if (g.pointer.down) {
      // A swipe starts with a touch, and the touch made a step already. One gesture is one step:
      // if the swipe goes the other way, take the step of the touch back first.
      if (swiped) return;
      swiped = true;
      if (d === tapDir) return;
      lane = downLane;
      fromX = px;
      stepT = 0;
    }
    step(g, d);
  },

  demo(g, dt) {
    if (demoHeld) {
      g.release();
      demoHeld = false;
    }
    demoWait -= dt;
    const py = runnerY(g);
    const ahead = rows.filter((r) => !r.passed);
    const r0 = ahead[0];
    const r1 = ahead[1];
    /** Seconds until the front of a row reaches the runner. */
    const eta = (r: Row): number => (py - PH - (r.y + OB_H / 2)) / speed;

    // A star is worth a step if its lane is clear until then, and there is time to get out after it.
    let want = lane;
    let soonest = 9;
    for (const s of stars) {
      const ts = (py - s.y) / speed;
      const steps = Math.abs(s.lane - lane);
      if (ts < 0.1 || ts > 1.1 || ts >= soonest || steps * 0.19 + 0.12 > ts) continue;
      let ok = true;
      for (const r of ahead) {
        if (r.y >= s.y - OB_H) {
          if (r.blocked[s.lane] || (steps === 2 && r.blocked[1] && eta(r) < 0.5)) ok = false;
        } else {
          let need = 3;
          for (let i = 0; i < 3; i++) if (!r.blocked[i]) need = Math.min(need, Math.abs(i - s.lane));
          if (need * 0.2 + 0.16 > eta(r) - ts) ok = false;
          break;
        }
      }
      if (ok) {
        soonest = ts;
        want = s.lane;
      }
    }

    if (r0) {
      if (r0.blocked[lane]) {
        // Get out. Take the nearest open lane. If two are as near, take the one the next row leaves open.
        if (r0.blocked[want] || want === lane) {
          let best = 9;
          for (let i = 0; i < 3; i++) {
            if (r0.blocked[i]) continue;
            const cost = Math.abs(i - lane) + (r1 && r1.blocked[i] ? 0.5 : 0);
            if (cost < best) {
              best = cost;
              want = i;
            }
          }
          // A person does not move the moment a block shows. Wait until it is near enough to matter.
          if (eta(r0) > 0.62 + Math.abs(want - lane) * 0.2) want = lane;
        }
      } else if (r0.blocked[want]) {
        want = lane;
      } else if (want === lane && r1 && r1.blocked[lane] && eta(r1) < 0.7) {
        // Safe from this row. Get ready for the next one, if a lane is open in the two rows.
        for (let i = 0; i < 3; i++) {
          if (!r0.blocked[i] && !r1.blocked[i] && Math.abs(i - lane) === 1) want = i;
        }
      }
    }

    if (want === lane) {
      demoIntent = false;
      return;
    }
    if (!demoIntent) {
      demoIntent = true;
      demoWait = Math.max(demoWait, g.range(0.12, 0.26));
    }
    if (demoWait > 0) return;
    const d = Math.sign(want - lane);
    // Do not step into a block that is next to the runner at this moment.
    for (const r of ahead) if (r.blocked[lane + d] && eta(r) < 0.16) return;
    g.press(g.w / 2 + d * g.range(60, 130), g.h * g.range(0.7, 0.9));
    demoHeld = true;
    demoWait = g.range(0.12, 0.19);
  },
});
