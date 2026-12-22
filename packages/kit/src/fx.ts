import { TAU } from './math';
import { font } from './draw';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  size: number;
  color: string;
  grav: number;
  square: boolean;
  rot: number;
}

interface FloatText {
  x: number;
  y: number;
  str: string;
  color: string;
  size: number;
  life: number;
}

export interface BurstOptions {
  /** Number of particles. */
  n?: number;
  speed?: number;
  size?: number;
  life?: number;
  /** Downward pull in units per second squared. */
  grav?: number;
  square?: boolean;
}

const MAX_PARTICLES = 220;

/** Particles, floating text, screen shake and flash. The kit updates and draws these. */
export class Fx {
  shakeX = 0;
  shakeY = 0;
  private ps: Particle[] = [];
  private texts: FloatText[] = [];
  private shakeAmt = 0;
  private flashA = 0;
  private flashC = '#fff';
  private rnd: () => number = Math.random;

  /** True while something is still moving on the screen. */
  get busy(): boolean {
    return this.ps.length > 0 || this.texts.length > 0 || this.shakeAmt > 0.1 || this.flashA > 0.01;
  }

  setRandom(rnd: () => number): void {
    this.rnd = rnd;
  }

  reset(): void {
    this.ps.length = 0;
    this.texts.length = 0;
    this.shakeAmt = 0;
    this.shakeX = this.shakeY = 0;
    this.flashA = 0;
  }

  burst(x: number, y: number, color: string, o: BurstOptions = {}): void {
    const n = o.n ?? 12;
    const speed = o.speed ?? 170;
    for (let i = 0; i < n && this.ps.length < MAX_PARTICLES; i++) {
      const a = this.rnd() * TAU;
      const s = speed * (0.35 + this.rnd() * 0.65);
      const life = (o.life ?? 0.55) * (0.6 + this.rnd() * 0.4);
      this.ps.push({
        x,
        y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        life,
        max: life,
        size: (o.size ?? 5) * (0.6 + this.rnd() * 0.6),
        color,
        grav: o.grav ?? 380,
        square: o.square ?? false,
        rot: this.rnd() * TAU,
      });
    }
  }

  /** Text that rises and fades: "+1", "Perfect". */
  text(x: number, y: number, str: string, color = '#fff', size = 22): void {
    this.texts.push({ x, y, str, color, size, life: 0.8 });
  }

  shake(amount: number): void {
    this.shakeAmt = Math.max(this.shakeAmt, amount);
  }

  flash(color = '#fff', alpha = 0.35): void {
    this.flashC = color;
    this.flashA = Math.max(this.flashA, alpha);
  }

  update(dt: number): void {
    for (let i = this.ps.length - 1; i >= 0; i--) {
      const p = this.ps[i]!;
      p.life -= dt;
      if (p.life <= 0) {
        this.ps.splice(i, 1);
        continue;
      }
      p.vy += p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += dt * 6;
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i]!;
      t.life -= dt;
      t.y -= 46 * dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }
    if (this.shakeAmt > 0.1) {
      this.shakeX = (this.rnd() * 2 - 1) * this.shakeAmt;
      this.shakeY = (this.rnd() * 2 - 1) * this.shakeAmt;
      this.shakeAmt *= Math.pow(0.0015, dt);
    } else {
      this.shakeAmt = 0;
      this.shakeX = this.shakeY = 0;
    }
    if (this.flashA > 0) this.flashA = Math.max(0, this.flashA - dt * 1.8);
  }

  draw(ctx: CanvasRenderingContext2D): void {
    for (const p of this.ps) {
      const k = p.life / p.max;
      ctx.globalAlpha = Math.min(1, k * 1.6);
      ctx.fillStyle = p.color;
      const s = p.size * (0.5 + k * 0.5);
      if (p.square) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-s, -s, s * 2, s * 2);
        ctx.restore();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, s, 0, TAU);
        ctx.fill();
      }
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const t of this.texts) {
      const k = t.life / 0.8;
      ctx.globalAlpha = Math.min(1, k * 2);
      ctx.font = font(t.size * (1 + (1 - k) * 0.15));
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,0.35)';
      ctx.strokeText(t.str, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.str, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  drawFlash(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    if (this.flashA <= 0.01) return;
    ctx.globalAlpha = this.flashA;
    ctx.fillStyle = this.flashC;
    ctx.fillRect(0, 0, w, h);
    ctx.globalAlpha = 1;
  }
}
