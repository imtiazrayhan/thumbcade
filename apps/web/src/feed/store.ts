// Everything Thumbcade knows about a visitor lives here, in localStorage on
// their own device. Nothing in this file is sent to a server.

const KEY = 'tc:v1';
const DAY = 86_400_000;

export interface LocalState {
  v: 1;
  /** Day number of the first visit. */
  first: number;
  /** Day number of the latest visit. */
  lastDay: number;
  /** Number of different days with a visit. */
  days: number;
  /** Rounds started, all time. */
  plays: number;
  best: Record<string, number>;
  /** Slug to the time of the like. */
  liked: Record<string, number>;
  /** Slug to the time of a skip in less than 3 seconds. */
  skipped: Record<string, number>;
  /** The latest games shown, oldest first. */
  seen: string[];
  /** Data that games keep through the SDK `save` call. */
  saves: Record<string, unknown>;
  muted: boolean;
  /** The Next button is on the left side. */
  nextLeft: boolean;
  /** The swipe hint was shown. */
  hint: boolean;
  /** The Home Screen prompt was shown. */
  a2hs: boolean;
}

export const today = (): number => Math.floor(Date.now() / DAY);

function fresh(): LocalState {
  const d = today();
  return {
    v: 1,
    first: d,
    lastDay: d,
    days: 1,
    plays: 0,
    best: {},
    liked: {},
    skipped: {},
    seen: [],
    saves: {},
    muted: false,
    nextLeft: false,
    hint: false,
    a2hs: false,
  };
}

function read(): LocalState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalState>;
      if (parsed && parsed.v === 1) return { ...fresh(), ...parsed };
    }
  } catch {
    /* private mode, or the data is damaged: start again */
  }
  return fresh();
}

export const state: LocalState = read();

/** True if this is the first page load of this visitor's first visit. */
export const firstVisit = state.plays === 0 && state.seen.length === 0;

{
  const d = today();
  if (d !== state.lastDay) {
    state.lastDay = d;
    state.days += 1;
  }
  // Old skips do not matter after 7 days.
  for (const [slug, t] of Object.entries(state.skipped)) {
    if (Date.now() - t > 7 * DAY) delete state.skipped[slug];
  }
}

let timer = 0;

export function save(): void {
  if (timer) return;
  timer = window.setTimeout(flush, 250);
}

export function flush(): void {
  clearTimeout(timer);
  timer = 0;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage is full or blocked: the session still works */
  }
}

export const daysSinceFirst = (): number => today() - state.first;

export function skippedLately(slug: string): boolean {
  const t = state.skipped[slug];
  return t !== undefined && Date.now() - t < 7 * DAY;
}

export function remember(slug: string): void {
  state.seen.push(slug);
  if (state.seen.length > 80) state.seen.splice(0, state.seen.length - 80);
  save();
}
