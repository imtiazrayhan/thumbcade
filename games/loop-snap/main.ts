import { TAU, angleDiff, circle, createGame, font, poly, vgrad, type Game } from '@thumbcade/kit';

const R = 118;
const TRACK = 26;
const DOT = 13;

let angle = 0;
let dir = 1;
let speed = 0;
let gate = 0;
let half = 0;
let inside = false;
let streak = 0;
let pulse = 0;
let trail: number[] = [];
let demoAt = 0;

const cx = (g: Game): number => g.w / 2;
const cy = (g: Game): number => g.h * 0.47;

function placeGate(g: Game): void {
  // Put the gate ahead of the dot, far enough to give time to react.
  gate = angle + dir * g.range(1.5, 4.3);
  half = Math.max(0.19, 0.36 - g.score * 0.004);
  inside = false;
  demoAt = g.chance(0.4) ? g.range(-0.05, 0.05) : g.range(-half * 0.75, half * 0.75);
}

function hit(g: Game, off: number): void {
  const perfect = Math.abs(off) < half * 0.3;
  streak = perfect ? streak + 1 : 0;
  g.add(perfect ? 2 : 1);
  pulse = 1;
  const px = cx(g) + Math.cos(angle) * R;
  const py = cy(g) + Math.sin(angle) * R;
  g.burst(px, py, perfect ? '#fff' : '#ffd23f', { n: perfect ? 18 : 10, speed: 190, grav: 0, life: 0.45 });
  if (perfect) g.pop(px, py - 26, '+2', '#fff', 22);
  g.sfx.blip(perfect ? Math.min(streak + 2, 11) : 0);
  g.haptic(perfect ? 20 : 10);
  dir = -dir;
  speed = Math.min(2.3 + g.score * 0.075, 6.4);
  placeGate(g);
}

createGame({
  bg: '#0c2630',
  hud: false,
  hint: 'tap',
  space: true,

  start(g) {
    angle = -Math.PI / 2;
    dir = g.chance(0.5) ? 1 : -1;
    speed = 2.3;
    streak = 0;
    pulse = 0;
    trail = [];
    placeGate(g);
  },

  update(g, dt) {
    angle += dir * speed * dt;
    pulse = Math.max(0, pulse - dt * 3);
    trail.push(angle);
    if (trail.length > 9) trail.shift();

    const off = angleDiff(gate, angle);
    const reach = half + 0.05;
    if (Math.abs(off) <= reach) {
      inside = true;
    } else if (inside) {
      inside = false;
      // The dot went through the gate with no tap. Before the first hit this is
      // free, so a new player can watch a lap and understand the rule.
      if (g.score > 0) g.over();
    }
  },

  draw(g, ctx) {
    const x = cx(g);
    const y = cy(g);
    ctx.fillStyle = vgrad(ctx, 0, g.h, '#12384a', '#081a22');
    ctx.fillRect(0, 0, g.w, g.h);

    // Track.
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(x, y, R, 0, TAU);
    ctx.lineWidth = TRACK;
    ctx.strokeStyle = 'rgba(255,255,255,0.1)';
    ctx.stroke();

    // Gate: a bright arc with a marker outside the ring, so it does not rely on color.
    ctx.beginPath();
    ctx.arc(x, y, R, gate - half, gate + half);
    ctx.lineWidth = TRACK + 6;
    ctx.strokeStyle = '#ffd23f';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, R, gate - half * 0.3, gate + half * 0.3);
    ctx.lineWidth = TRACK + 6;
    ctx.strokeStyle = '#fff3c4';
    ctx.stroke();
    const mxr = R + TRACK / 2 + 16;
    poly(ctx, x + Math.cos(gate) * mxr, y + Math.sin(gate) * mxr, 8, 3, gate + Math.PI);
    ctx.fillStyle = '#ffd23f';
    ctx.fill();

    // Dot and its trail.
    for (let i = 0; i < trail.length; i++) {
      const a = trail[i]!;
      const k = (i + 1) / trail.length;
      ctx.globalAlpha = k * 0.3;
      circle(ctx, x + Math.cos(a) * R, y + Math.sin(a) * R, DOT * k, '#fff');
    }
    ctx.globalAlpha = 1;
    if (g.state !== 'over') {
      const px = x + Math.cos(angle) * R;
      const py = y + Math.sin(angle) * R;
      circle(ctx, px, py, DOT + 4, 'rgba(0,0,0,0.25)');
      circle(ctx, px, py, DOT, '#fff');
      circle(ctx, px, py, DOT * 0.45, '#ff5a7a');
    }

    // Score in the middle of the ring.
    const s = 1 + pulse * 0.22;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);
    ctx.font = font(76);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText(String(g.score), 0, 4);
    ctx.restore();
  },

  down(g) {
    const off = angleDiff(gate, angle);
    if (Math.abs(off) <= half + 0.05) hit(g, off);
    else g.over();
  },

  demo(g, dt) {
    const off = angleDiff(gate, angle) * dir;
    // Tap when the dot reaches the point the demo player aims for.
    if (off >= demoAt && off - speed * dt < demoAt) g.press(g.w / 2, g.h / 2);
  },
});
