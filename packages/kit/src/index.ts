/**
 * Thumbcade kit — the shared runtime for games.
 *
 * A game gives `createGame` a definition: how to start a round, update it,
 * draw it, and react to one pointer. The kit does everything that is the same
 * in all games: canvas scaling, the frame loop, input mapping, sound, effects,
 * the score display, the SDK messages, and the self-playing demo mode that the
 * preview capture records.
 */
import { tc } from '@thumbcade/sdk';
import { Sfx } from './audio';
import { Fx, type BurstOptions } from './fx';
import { circle, font, ring } from './draw';
import { TAU, clamp, ease, mulberry32 } from './math';

export * from './math';
export * from './draw';
export { Sfx } from './audio';
export { Fx } from './fx';
export type { BurstOptions } from './fx';
export type { ToneOptions, NoiseOptions } from './audio';

export type Dir = 'up' | 'down' | 'left' | 'right';
export type Hint = 'tap' | 'hold' | 'drag' | 'swipe' | 'aim';
export type GameState = 'idle' | 'playing' | 'over';

export interface GameDef {
  /** Background color. It also fills the space around the play area if the frame has an unusual shape. */
  bg: string;
  /**
   * A moving finger that shows the control until the first touch.
   * This is how a game teaches its input with no text.
   */
  hint?: Hint;
  /** Where the hint shows. The default is the lower middle of the screen. */
  hintAt?(g: Game): { x: number; y: number };
  /** Set to false if the game draws its own score. */
  hud?: boolean;
  hudColor?: string;
  /** Space and Enter act as a touch in the middle of the screen. Use it only if the touch position does not matter. */
  space?: boolean;
  /** Arrow keys act as swipes. The feed then keeps only J and K for navigation during play. */
  arrows?: boolean;

  /** Runs one time, before the first round. */
  init?(g: Game): void;
  /** Reset everything for a new round. Runs before each round, and one time at load to draw the first frame. */
  start(g: Game): void;
  /** Advance the round. `dt` is in seconds and is never more than 0.05. Runs only while the state is `playing`. */
  update(g: Game, dt: number): void;
  /** Draw one frame. Coordinates go from 0 to `g.w` and 0 to `g.h`. */
  draw(g: Game, ctx: CanvasRenderingContext2D): void;

  down?(g: Game, x: number, y: number): void;
  move?(g: Game, x: number, y: number): void;
  up?(g: Game, x: number, y: number): void;
  swipe?(g: Game, dir: Dir): void;
  /**
   * The touch ended, but the player did not lift the finger: the feed paused the
   * game, the tab went away, or the system took the touch. Undo what `down`
   * started. If a game has no `cancel`, the kit calls `up`.
   */
  cancel?(g: Game): void;

  /**
   * Self-play for `?demo=1`. Runs before `update` on each frame.
   * Use `g.press`, `g.moveTo`, `g.release` and `g.flick` to act like a player.
   */
  demo?(g: Game, dt: number): void;
  /** The play area changed size. */
  resize?(g: Game): void;
}

export interface Game {
  /** Width of the play area. Always 360. */
  readonly w: number;
  /** Height of the play area. From 480 to 800, by the shape of the screen. Lay out relative to this. */
  readonly h: number;
  readonly ctx: CanvasRenderingContext2D;
  readonly state: GameState;
  /** Seconds played in this round. */
  readonly time: number;
  /** True in the self-playing demo mode. */
  readonly demo: boolean;
  /** True after the first touch of the round. */
  readonly touched: boolean;
  readonly pointer: { x: number; y: number; down: boolean };
  /** Setting this updates the score display and tells the feed. */
  score: number;

  readonly sfx: Sfx;
  readonly fx: Fx;

  /** Add points. The same as `g.score += n`. */
  add(n?: number): void;
  /**
   * End the round. The kit freezes the game, plays the end effect, and then
   * reports the final score to the feed. `time` is the softer ending for a
   * round that the clock ended.
   */
  over(kind?: 'fail' | 'time'): void;
  /** Short vibration, in milliseconds. Android only. */
  haptic(ms?: number): void;

  /** Seeded random number from 0 to 1. Always use this and not Math.random, so demo rounds repeat. */
  rnd(): number;
  range(lo: number, hi: number): number;
  /** Whole number from `lo` to `hi`, the two limits included. */
  int(lo: number, hi: number): number;
  pick<T>(list: readonly T[]): T;
  chance(p: number): boolean;

  shake(amount: number): void;
  flash(color?: string, alpha?: number): void;
  burst(x: number, y: number, color: string, o?: BurstOptions): void;
  /** Floating text such as "+1". */
  pop(x: number, y: number, str: string, color?: string, size?: number): void;

  // Demo-mode input. These call the same handlers as a real pointer.
  press(x: number, y: number): void;
  moveTo(x: number, y: number): void;
  release(): void;
  flick(dir: Dir): void;
}

const BASE_W = 360;
const MIN_H = 480;
const MAX_H = 800;
/** Seconds between the end of a round and the report to the feed. The end effect plays in this time. */
const OVER_DELAY = 0.8;
const SWIPE_DISTANCE = 22;
const FEED_KEYS = new Set(['j', 'k', 'm', 'escape']);
const ARROWS: Record<string, Dir> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

export function createGame(def: GameDef): Game {
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo') === '1';
  /** The preview capture steps frames by hand, so each recorded frame is exact. */
  const capture = params.get('capture') === '1';
  const standalone = !tc.embedded && !demo;
  const baseSeed = Number(params.get('seed')) || ((Date.now() ^ (Math.random() * 0x7fffffff)) >>> 0);

  let canvas = document.getElementById('c') as HTMLCanvasElement | null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'c';
    document.body.appendChild(canvas);
  }
  const cv = canvas;
  const ctx = cv.getContext('2d', { alpha: false })!;

  const sfx = new Sfx();
  sfx.enabled = !demo;
  const fx = new Fx();

  let rnd = mulberry32(baseSeed);
  let round = 0;
  let w = BASE_W;
  let h = 640;
  let scale = 1;
  let dpr = 1;
  let ox = 0;
  let oy = 0;
  let state: GameState = 'idle';
  let time = 0;
  let touched = false;
  let score = 0;
  let scoreDirty = false;
  let hudPop = 0;
  let overT = 0;
  let reported = false;
  let running = false;
  let feedPaused = false;
  let raf = 0;
  let last = 0;
  let pointerId: number | null = null;
  let swipeX = 0;
  let swipeY = 0;
  let keyHeld = false;
  const pointer = { x: BASE_W / 2, y: 320, down: false };

  // ---------------------------------------------------------------- layout

  function layout(): void {
    const cw = cv.clientWidth || window.innerWidth || BASE_W;
    const ch = cv.clientHeight || window.innerHeight || 640;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.max(1, Math.round(cw * dpr));
    cv.height = Math.max(1, Math.round(ch * dpr));
    const natural = (BASE_W * ch) / cw;
    if (natural < MIN_H) {
      // Wider than 3:4. Fit the height and center the play area.
      h = MIN_H;
      scale = ch / MIN_H;
    } else if (natural > MAX_H) {
      h = MAX_H;
      scale = cw / BASE_W;
    } else {
      h = natural;
      scale = cw / BASE_W;
    }
    w = BASE_W;
    ox = (cw - w * scale) / 2;
    oy = (ch - h * scale) / 2;
  }

  // ---------------------------------------------------------------- rounds

  function newRound(): void {
    round++;
    rnd = mulberry32(baseSeed + round * 7919);
    fx.reset();
    fx.setRandom(rnd);
    time = 0;
    score = 0;
    scoreDirty = false;
    hudPop = 0;
    touched = false;
    overT = 0;
    reported = false;
    pointer.down = false;
    pointerId = null;
    keyHeld = false;
    state = 'idle';
    def.start(g);
  }

  function beginRound(): void {
    state = 'playing';
    tc.start();
    tc.score(0);
  }

  function restart(): void {
    newRound();
    beginRound();
    run();
  }

  function report(): void {
    reported = true;
    tc.gameover(score);
  }

  // ---------------------------------------------------------------- loop

  function run(): void {
    if (running || capture) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stop(): void {
    running = false;
    cancelAnimationFrame(raf);
  }

  function frame(now: number): void {
    if (!running) return;
    raf = requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (dt <= 0) return;
    if (dt > 0.05) dt = 0.05;
    tick(dt);
  }

  function tick(dt: number): void {
    if (state === 'playing') {
      if (demo && def.demo) def.demo(g, dt);
      time += dt;
      def.update(g, dt);
    } else if (state === 'over') {
      overT += dt;
      if (!reported && overT >= OVER_DELAY) report();
      if (reported && demo && overT >= OVER_DELAY + 0.5) {
        newRound();
        beginRound();
      } else if (reported && !demo && !standalone && !fx.busy && overT > OVER_DELAY + 0.4) {
        // Nothing moves any more. Stop drawing until the feed restarts the round.
        render();
        stop();
        return;
      }
    }
    if (scoreDirty) {
      scoreDirty = false;
      tc.score(score);
    }
    if (hudPop > 0) hudPop = Math.max(0, hudPop - dt * 5);
    fx.update(dt);
    render();
  }

  function render(): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = def.bg;
    ctx.fillRect(0, 0, cv.width, cv.height);
    const k = scale * dpr;
    ctx.setTransform(k, 0, 0, k, (ox + fx.shakeX * scale) * dpr, (oy + fx.shakeY * scale) * dpr);
    const boxed = ox > 0.5 || oy > 0.5;
    if (boxed) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      ctx.clip();
    }
    def.draw(g, ctx);
    ctx.globalAlpha = 1;
    fx.draw(ctx);
    drawHud();
    drawHint();
    fx.drawFlash(ctx, w, h);
    if (standalone && state === 'over' && reported) drawRetry();
    if (boxed) ctx.restore();
  }

  function drawHud(): void {
    if (def.hud === false) return;
    const s = 1 + hudPop * 0.28;
    ctx.save();
    ctx.translate(w / 2, 62);
    ctx.scale(s, s);
    ctx.font = font(54);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillText(String(score), 0, 3);
    ctx.fillStyle = def.hudColor ?? '#fff';
    ctx.fillText(String(score), 0, 0);
    ctx.restore();
  }

  function drawRetry(): void {
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillRect(0, 0, w, h);
    ctx.font = font(26);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    ctx.fillText('Tap to play again', w / 2, h / 2);
  }

  function finger(x: number, y: number, r: number, alpha: number): void {
    ctx.globalAlpha = alpha;
    ring(ctx, x, y, r + 2.5, 3, 'rgba(0,0,0,0.28)');
    circle(ctx, x, y, r, 'rgba(255,255,255,0.94)');
    ctx.globalAlpha = 1;
  }

  function drawHint(): void {
    if (!def.hint || touched || demo || state !== 'playing') return;
    const at = def.hintAt ? def.hintAt(g) : { x: w / 2, y: h * 0.8 };
    const fade = Math.min(1, time * 3);
    const t = time;
    if (def.hint === 'tap') {
      const p = (t % 1.1) / 1.1;
      const press = p < 0.3 ? Math.sin((p / 0.3) * Math.PI) : 0;
      ctx.globalAlpha = fade * (1 - p) * 0.8;
      ring(ctx, at.x, at.y, 16 + p * 30, 3, '#fff');
      finger(at.x, at.y, 16 - press * 4, fade);
    } else if (def.hint === 'hold') {
      const p = (t % 2) / 2;
      const held = p < 0.7;
      if (held) {
        ctx.globalAlpha = fade * 0.9;
        ctx.beginPath();
        ctx.arc(at.x, at.y, 27, -Math.PI / 2, -Math.PI / 2 + (p / 0.7) * TAU);
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#fff';
        ctx.stroke();
      }
      finger(at.x, at.y, held ? 13 : 17, fade * (held ? 1 : 0.6));
    } else if (def.hint === 'drag') {
      const dx = Math.sin(t * 2.6) * 62;
      ctx.globalAlpha = fade * 0.35;
      ctx.beginPath();
      ctx.moveTo(at.x - 62, at.y);
      ctx.lineTo(at.x + 62, at.y);
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      finger(at.x + dx, at.y, 15, fade);
    } else if (def.hint === 'swipe') {
      const cycle = t % 4;
      const dirs: Array<[number, number]> = [[0, -1], [1, 0], [0, 1], [-1, 0]];
      const [dx, dy] = dirs[Math.floor(cycle)]!;
      const p = cycle % 1;
      const d = ease.outCubic(Math.min(1, p / 0.6)) * 52;
      ctx.globalAlpha = fade * 0.4 * (1 - p);
      ctx.beginPath();
      ctx.moveTo(at.x, at.y);
      ctx.lineTo(at.x + dx * d, at.y + dy * d);
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      finger(at.x + dx * d, at.y + dy * d, 15, fade * (p > 0.7 ? (1 - p) / 0.3 : 1));
    } else {
      // aim: pull back from a point, then let go.
      const p = (t % 1.7) / 1.7;
      const pull = ease.outCubic(Math.min(1, p / 0.6)) * 58;
      const gone = p > 0.75;
      if (!gone) {
        ctx.globalAlpha = fade * 0.55;
        ctx.setLineDash([3, 8]);
        ctx.beginPath();
        ctx.moveTo(at.x, at.y);
        ctx.lineTo(at.x - pull * 0.35, at.y + pull);
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        ctx.setLineDash([]);
      }
      finger(at.x - pull * 0.35, at.y + pull, 15, fade * (gone ? (1 - p) / 0.25 : 1));
    }
    ctx.globalAlpha = 1;
  }

  // ---------------------------------------------------------------- input

  const accepting = (): boolean => state === 'playing' && !demo && (running || capture);

  function inputDown(x: number, y: number): void {
    pointer.x = x;
    pointer.y = y;
    pointer.down = true;
    touched = true;
    swipeX = x;
    swipeY = y;
    def.down?.(g, x, y);
  }

  function inputMove(x: number, y: number): void {
    pointer.x = x;
    pointer.y = y;
    def.move?.(g, x, y);
    if (pointer.down && def.swipe) {
      const dx = x - swipeX;
      const dy = y - swipeY;
      if (Math.hypot(dx, dy) >= SWIPE_DISTANCE) {
        // Start the next swipe from here, so one long drag can turn many times.
        swipeX = x;
        swipeY = y;
        def.swipe(g, Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up');
      }
    }
  }

  function inputUp(): void {
    if (!pointer.down) return;
    pointer.down = false;
    def.up?.(g, pointer.x, pointer.y);
  }

  /** The touch was taken away. A game that aims with a drag must not fire the shot for this. */
  function inputCancel(): void {
    if (!pointer.down) return;
    pointer.down = false;
    if (def.cancel) def.cancel(g);
    else def.up?.(g, pointer.x, pointer.y);
  }

  function toPlay(e: PointerEvent): { x: number; y: number } {
    const r = cv.getBoundingClientRect();
    return {
      x: clamp((e.clientX - r.left - ox) / scale, 0, w),
      y: clamp((e.clientY - r.top - oy) / scale, 0, h),
    };
  }

  cv.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    sfx.unlock();
    if (standalone && state === 'over' && reported) {
      restart();
      return;
    }
    // One pointer only. A second finger does nothing.
    if (pointerId !== null || !accepting()) return;
    pointerId = e.pointerId;
    try {
      cv.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is already gone */
    }
    const p = toPlay(e);
    inputDown(p.x, p.y);
  });

  cv.addEventListener('pointermove', (e) => {
    if (!accepting()) return;
    // A mouse moves without a button down. Games that follow the pointer need that.
    if (pointerId !== null && e.pointerId !== pointerId) return;
    if (pointerId === null && e.pointerType !== 'mouse') return;
    const p = toPlay(e);
    inputMove(p.x, p.y);
  });

  const onPointerEnd = (e: PointerEvent): void => {
    if (e.pointerId !== pointerId) return;
    pointerId = null;
    if (state !== 'playing') pointer.down = false;
    else if (e.type === 'pointercancel') inputCancel();
    else inputUp();
  };
  cv.addEventListener('pointerup', onPointerEnd);
  cv.addEventListener('pointercancel', onPointerEnd);
  cv.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const key = e.key;
    const dir = ARROWS[key];
    if (dir) {
      e.preventDefault();
      if (def.arrows && def.swipe && accepting()) {
        touched = true;
        def.swipe(g, dir);
      } else if (!e.repeat) {
        tc.key(key);
      }
      return;
    }
    if (key === ' ' || key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (def.space && accepting()) {
        sfx.unlock();
        keyHeld = true;
        inputDown(w / 2, h / 2);
      } else if (standalone && state === 'over' && reported) {
        restart();
      } else if (!accepting()) {
        tc.key(key);
      }
      return;
    }
    const lower = key.toLowerCase();
    if (FEED_KEYS.has(lower) && !e.repeat) tc.key(lower);
  });

  window.addEventListener('keyup', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && keyHeld) {
      keyHeld = false;
      if (state === 'playing') inputUp();
    }
  });

  // ---------------------------------------------------------------- game object

  const g: Game = {
    get w() {
      return w;
    },
    get h() {
      return h;
    },
    ctx,
    get state() {
      return state;
    },
    get time() {
      return time;
    },
    demo,
    get touched() {
      return touched;
    },
    pointer,
    get score() {
      return score;
    },
    set score(v: number) {
      const next = Math.max(0, Math.round(v));
      if (next === score) return;
      if (next > score) hudPop = 1;
      score = next;
      scoreDirty = true;
    },
    sfx,
    fx,
    add(n = 1) {
      g.score = score + n;
    },
    over(kind = 'fail') {
      if (state !== 'playing') return;
      state = 'over';
      overT = 0;
      reported = false;
      pointer.down = false;
      pointerId = null;
      keyHeld = false;
      if (kind === 'time') {
        sfx.timeup();
        g.haptic(30);
      } else {
        sfx.lose();
        fx.shake(11);
        g.haptic(60);
      }
    },
    haptic(ms = 12) {
      if (!demo) tc.haptic(ms);
    },
    rnd: () => rnd(),
    range: (lo, hi) => lo + rnd() * (hi - lo),
    int: (lo, hi) => Math.floor(lo + rnd() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(rnd() * list.length)]!,
    chance: (p) => rnd() < p,
    shake: (amount) => fx.shake(amount),
    flash: (color, alpha) => fx.flash(color, alpha),
    burst: (x, y, color, o) => fx.burst(x, y, color, o),
    pop: (x, y, str, color, size) => fx.text(x, y, str, color, size),
    press(x, y) {
      if (state === 'playing') inputDown(x, y);
    },
    moveTo(x, y) {
      if (state !== 'playing') return;
      pointer.x = x;
      pointer.y = y;
      def.move?.(g, x, y);
    },
    release() {
      if (state === 'playing') inputUp();
    },
    flick(dir) {
      if (state === 'playing') def.swipe?.(g, dir);
    },
  };

  // ---------------------------------------------------------------- feed messages

  tc.on('play', () => {
    feedPaused = false;
    sfx.unlock();
    if (state === 'over') newRound();
    if (state === 'idle') beginRound();
    run();
  });
  tc.on('restart', () => {
    feedPaused = false;
    sfx.unlock();
    restart();
  });
  tc.on('pause', () => {
    feedPaused = true;
    if (state === 'playing') inputCancel();
    pointerId = null;
    stop();
    sfx.suspend();
  });
  tc.on('resume', () => {
    feedPaused = false;
    sfx.unlock();
    if (state !== 'idle') run();
  });
  tc.on('mute', (muted) => sfx.setMuted(!!muted));

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (state === 'playing') inputCancel();
      pointerId = null;
      stop();
      sfx.suspend();
    } else if (!feedPaused && state !== 'idle') {
      sfx.unlock();
      run();
    }
  });

  const onResize = (): void => {
    const oldH = h;
    layout();
    if (h !== oldH) {
      // Before the first round, lay the round out again for the new size. A game
      // that keeps positions from `start` would be wrong after the address bar of a phone moves.
      if (state === 'idle') def.start(g);
      def.resize?.(g);
    }
    if (!running) render();
  };
  window.addEventListener('resize', onResize);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(onResize).observe(cv);

  // ---------------------------------------------------------------- start

  layout();
  def.init?.(g);
  newRound();
  render();

  // Tools use this hook: the contract check ends a round with it, and the
  // preview capture steps the demo one frame at a time.
  (window as any).__tc = {
    g,
    step: (dt: number) => tick(dt),
    end: () => g.over(),
    restart: () => {
      newRound();
      beginRound();
    },
    state: () => state,
    score: () => score,
    time: () => time,
  };

  if (demo || standalone) {
    beginRound();
    run();
  }
  tc.ready();
  return g;
}
