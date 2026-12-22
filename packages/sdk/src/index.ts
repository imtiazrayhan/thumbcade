/**
 * Thumbcade SDK — the only channel between a game and the feed.
 *
 * A game runs in `<iframe sandbox="allow-scripts">`, so it has no storage, no
 * cookies and no access to the parent page. Everything goes through
 * `postMessage`, and the feed decides what to do with each message.
 *
 *   Game → feed: ready, start, score, gameover, haptic, save, load, key
 *   Feed → game: play, pause, resume, mute, restart, loaded
 */

export type FeedMessage = 'play' | 'pause' | 'resume' | 'mute' | 'restart';
export type GameMessage =
  | 'ready'
  | 'start'
  | 'score'
  | 'gameover'
  | 'haptic'
  | 'save'
  | 'load'
  | 'key';

/** Wire format. `tc: 1` is the protocol version and the namespace. */
export interface Envelope {
  tc: 1;
  type: string;
  data?: unknown;
}

type Handler = (data: any) => void;

const embedded = typeof window !== 'undefined' && window.parent !== window;
const handlers: Record<string, Handler[]> = {};
let loadWaiters: Array<(data: unknown) => void> = [];

function post(type: GameMessage, data?: unknown): void {
  if (!embedded) return;
  // The feed's origin is unknown to a sandboxed frame, and nothing here is secret.
  window.parent.postMessage({ tc: 1, type, data } satisfies Envelope, '*');
}

if (typeof window !== 'undefined') {
  window.addEventListener('message', (e: MessageEvent) => {
    if (e.source !== window.parent) return;
    const m = e.data as Envelope | null;
    if (!m || m.tc !== 1 || typeof m.type !== 'string') return;
    if (m.type === 'loaded') {
      const waiters = loadWaiters;
      loadWaiters = [];
      for (const w of waiters) w(m.data ?? null);
      return;
    }
    const list = handlers[m.type];
    if (list) for (const fn of list.slice()) fn(m.data);
  });
}

export const tc = {
  /** True when the game runs inside the feed. False when opened directly. */
  embedded,

  /** Listen for a feed message. `mute` passes a boolean. */
  on(type: FeedMessage, fn: Handler): void {
    (handlers[type] ||= []).push(fn);
  },

  /** The game is loaded and shows its first frame. Send this one time. */
  ready(): void {
    post('ready');
  },

  /** The visitor started a round. */
  start(): void {
    post('start');
  },

  /** The current score, for the feed overlay. */
  score(points: number): void {
    post('score', points);
  },

  /** The round ended. */
  gameover(points: number): void {
    post('gameover', points);
  },

  /** Ask the feed for a short vibration. Android only. */
  haptic(ms = 10): void {
    post('haptic', ms);
  },

  /** Keep a small JSON value for this game. The feed stores it. 4 KB maximum. */
  save(data: unknown): void {
    post('save', data);
  },

  /** Read the value that `save` kept. Resolves with `null` if there is none. */
  load<T = unknown>(): Promise<T | null> {
    if (!embedded) return Promise.resolve(null);
    return new Promise((resolve) => {
      loadWaiters.push(resolve as (data: unknown) => void);
      post('load');
      // The feed always answers; this only protects a game from waiting forever.
      setTimeout(() => resolve(null), 1500);
    });
  },

  /**
   * Hand a key press to the feed. Keys go to the focused frame, so the feed
   * never sees them while a game has focus unless the game passes them on.
   */
  key(key: string): void {
    post('key', key);
  },
};

export type Thumbcade = typeof tc;
