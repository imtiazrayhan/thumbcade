// Anonymous event counts. No cookie, no visitor ID, nothing that follows a
// person from one visit to the next. The server adds numbers to counters.
import { daysSinceFirst, state } from './store';

export type CardState = 'loading' | 'preview' | 'playing' | 'paused' | 'over';
export type NextMethod = 'swipe' | 'button' | 'key' | 'wheel' | 'link';

type Event =
  | { t: 'impression'; g: string; slot: number }
  | { t: 'start'; g: string; slot: number; dt: number }
  | { t: 'gameover'; g: string; rt: number; sb: number }
  | { t: 'replay'; g: string }
  | { t: 'skip'; g: string; toc: number; st: CardState }
  | { t: 'next'; m: NextMethod }
  | { t: 'like'; g: string }
  | { t: 'share'; g: string }
  | { t: 'ad'; k: 'interstitial' | 'rewarded'; r: 'shown' | 'nofill' }
  | { t: 'time'; m: number };

const ENDPOINT = '/api/events';
const FLUSH_MS = 10_000;
const MAX_BATCH = 25;

/** A random value for this tab. The browser discards it when the tab closes. */
function sessionValue(): string {
  try {
    let sid = sessionStorage.getItem('tc:sid');
    if (!sid) {
      const bytes = crypto.getRandomValues(new Uint8Array(8));
      sid = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem('tc:sid', sid);
      sessionStorage.setItem('tc:new', '1');
    }
    return sid;
  } catch {
    return 'none';
  }
}

const sid = sessionValue();
let queue: Event[] = [];
let timer = 0;
/** Rounds started in this tab. The server builds "games per session" from it with no ID. */
let started = 0;

function isNewSession(): boolean {
  try {
    if (sessionStorage.getItem('tc:new') === '1') {
      sessionStorage.removeItem('tc:new');
      return true;
    }
  } catch {
    /* no storage */
  }
  return false;
}

export function flushEvents(): void {
  clearTimeout(timer);
  timer = 0;
  if (queue.length === 0) return;
  const body = JSON.stringify({
    sid,
    // Two numbers give cohort data with no identifier: how old this visitor's
    // first visit is, and on how many different days they came.
    dsf: daysSinceFirst(),
    vd: state.days,
    fresh: isNewSession(),
    events: queue,
  });
  queue = [];
  try {
    // sendBeacon still works while the page closes. A Blob keeps the content type simple.
    if (navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
  } catch {
    /* fall through to fetch */
  }
  fetch(ENDPOINT, { method: 'POST', body, keepalive: true }).catch(() => {});
}

export function track(event: Event): void {
  if (event.t === 'start') started++;
  queue.push(event.t === 'start' ? ({ ...event, n: started } as Event) : event);
  if (queue.length >= MAX_BATCH) flushEvents();
  else if (!timer) timer = window.setTimeout(flushEvents, FLUSH_MS);
}

/** Scores go to the server as a band, not as a number. */
export function scoreBand(score: number): number {
  const edges = [1, 5, 10, 20, 50, 100, 250];
  let band = 0;
  while (band < edges.length && score >= edges[band]!) band++;
  return band;
}

// Session time with no ID: the tab says one time when it passes each of these
// minutes on the screen. The server counts the tabs that reached each mark, and
// the median session time comes from those counts.
const MINUTE_MARKS = [1, 2, 3, 4, 5, 7, 10, 15, 20, 30];
let onScreenMs = 0;
let lastMark = 0;
let visibleSince = document.visibilityState === 'visible' ? performance.now() : -1;
try {
  const saved = JSON.parse(sessionStorage.getItem('tc:time') ?? 'null') as { ms: number; mark: number } | null;
  if (saved && Number.isFinite(saved.ms) && Number.isFinite(saved.mark)) {
    onScreenMs = saved.ms;
    lastMark = saved.mark;
  }
} catch {
  /* no storage */
}

function clock(): void {
  const now = performance.now();
  if (visibleSince >= 0) onScreenMs += now - visibleSince;
  visibleSince = document.visibilityState === 'visible' ? now : -1;
  for (const m of MINUTE_MARKS) {
    if (m > lastMark && onScreenMs >= m * 60_000) {
      lastMark = m;
      track({ t: 'time', m });
    }
  }
  try {
    sessionStorage.setItem('tc:time', JSON.stringify({ ms: Math.round(onScreenMs), mark: lastMark }));
  } catch {
    /* no storage */
  }
}
window.setInterval(clock, 15_000);

document.addEventListener('visibilitychange', () => {
  clock();
  if (document.visibilityState === 'hidden') flushEvents();
});
window.addEventListener('pagehide', () => {
  clock();
  flushEvents();
});
