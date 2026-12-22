import { TAU } from './math';

export const FONT =
  'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

export const font = (size: number, weight = 800): string => `${weight} ${size}px ${FONT}`;

type Ctx = CanvasRenderingContext2D;

export function text(
  ctx: Ctx,
  str: string | number,
  x: number,
  y: number,
  size: number,
  color = '#fff',
  align: CanvasTextAlign = 'center',
  weight = 800,
): void {
  ctx.font = font(size, weight);
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(String(str), x, y);
}

/** Path of a rounded rectangle. Call fill() or stroke() after it. */
export function rrect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, rr);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export function fillRR(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, color: string | CanvasGradient): void {
  rrect(ctx, x, y, w, h, r);
  ctx.fillStyle = color;
  ctx.fill();
}

export function circle(ctx: Ctx, x: number, y: number, r: number, color: string | CanvasGradient): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
  ctx.fillStyle = color;
  ctx.fill();
}

export function ring(ctx: Ctx, x: number, y: number, r: number, width: number, color: string): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

export function line(ctx: Ctx, x1: number, y1: number, x2: number, y2: number, width: number, color: string): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  ctx.stroke();
}

/** Path of a regular polygon. */
export function poly(ctx: Ctx, x: number, y: number, r: number, sides: number, rot = -Math.PI / 2): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * TAU;
    const px = x + Math.cos(a) * r;
    const py = y + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** Path of a star. `inner` is the inner radius as a share of `r`. */
export function star(ctx: Ctx, x: number, y: number, r: number, points = 5, inner = 0.48, rot = -Math.PI / 2): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = rot + (i / (points * 2)) * TAU;
    const rad = i % 2 === 0 ? r : r * inner;
    const px = x + Math.cos(a) * rad;
    const py = y + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/** Path of a heart, `size` wide. */
export function heart(ctx: Ctx, x: number, y: number, size: number): void {
  const s = size / 2;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.9);
  ctx.bezierCurveTo(x - s * 1.6, y - s * 0.1, x - s * 0.8, y - s * 1.2, x, y - s * 0.4);
  ctx.bezierCurveTo(x + s * 0.8, y - s * 1.2, x + s * 1.6, y - s * 0.1, x, y + s * 0.9);
  ctx.closePath();
}

/** A row of hearts for lives. Lost lives show as outlines, so color is not the only signal. */
export function lives(ctx: Ctx, x: number, y: number, left: number, max: number, color = '#ff5a7a'): void {
  for (let i = 0; i < max; i++) {
    heart(ctx, x + i * 22, y, 16);
    if (i < left) {
      ctx.fillStyle = color;
      ctx.fill();
    } else {
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.stroke();
    }
  }
}

/** Vertical gradient from `top` to `bottom` over the range y0..y1. */
export function vgrad(ctx: Ctx, y0: number, y1: number, top: string, bottom: string): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, top);
  g.addColorStop(1, bottom);
  return g;
}

/** A horizontal bar, for timers. `t` is the filled share from 0 to 1. */
export function bar(ctx: Ctx, x: number, y: number, w: number, h: number, t: number, color: string, back = 'rgba(255,255,255,0.14)'): void {
  fillRR(ctx, x, y, w, h, h / 2, back);
  const fw = Math.max(0, Math.min(1, t)) * w;
  if (fw > 0.5) fillRR(ctx, x, y, Math.max(h, fw), h, h / 2, color);
}
