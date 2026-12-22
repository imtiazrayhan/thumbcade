// The feed shell. It is the only part of the site that talks to everything
// else: it orders the games, loads them in sandboxed iframes, owns the swipe,
// keeps scores in localStorage and counts anonymous events.
import type { FeedData, FeedGame } from '../data/catalog';
import { adBreak, countGamePlayed } from './ads';
import { scoreBand, track, type CardState, type NextMethod } from './analytics';
import { FeedOrder, refreshScores } from './order';
import { firstVisit, flush, remember, save, state } from './store';
import { esc, icon, infoHtml, miniCard, similarTo } from './templates';

interface Boot {
  data: FeedData;
  first: string;
  el: HTMLElement;
  q: MessageEvent[];
  off(): void;
}

interface Card {
  slot: number;
  game: FeedGame;
  el: HTMLElement;
  frame: HTMLIFrameElement;
  video: HTMLVideoElement | null;
  state: CardState;
  /** The game sent `ready`. */
  ready: boolean;
  /** The visitor tapped play before the game was ready. */
  wantPlay: boolean;
  score: number;
  /** When this card became the active card. */
  shownAt: number;
  roundAt: number;
  /** Rounds started while this card was on the screen. */
  rounds: number;
  /** Buttons of the round-end panel do nothing before this time, so a tap meant for the game does not hit them. */
  guardUntil: number;
}

const boot = (window as unknown as { __tcBoot: Boot }).__tcBoot;
const data = boot.data;
const games = data.games;
const bySlug = new Map(games.map((g) => [g.slug, g]));

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;
const app = $('app');
const stage = $('stage');
const trackEl = $('track');
const bar = $('bar');
const infoBody = $('info-body');
const toastEl = $('toast');

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const desktop = matchMedia('(min-width: 900px)');
const connection = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
/** On a slow connection or with Data Saver on, show posters only. */
const lite = connection?.saveData === true || /(^|-)2g$/.test(connection?.effectiveType ?? '');

const cards = new Map<number, Card>();
const order = new FeedOrder(games, boot.first);
let pos = 0;
let moving = false;
let dragPx = 0;
let navigated = false;

const active = (): Card => cards.get(pos)!;

// ------------------------------------------------------------------ cards

function coverHtml(g: FeedGame): string {
  return `<div class="cover">${g.poster ? `<img class="poster" alt="" decoding="async" src="${esc(g.poster)}">` : ''}</div>`;
}

function veilHtml(g: FeedGame): string {
  return (
    `<div class="veil">` +
    `<button class="cta" type="button">${icon.play}<span class="cta-label">Tap to play</span></button>` +
    `<div class="caption"><b>${esc(g.title)}</b><span>${esc(g.description)}</span></div>` +
    `<div class="result" role="group" aria-label="Round over">` +
    `<p class="r-badge">New best</p>` +
    `<p class="r-label">Score</p><p class="r-score">0</p>` +
    `<p class="r-best">Best <b>0</b></p>` +
    `<button class="btn primary" type="button" data-act="again">${icon.replay}<span>Play again</span></button>` +
    `<div class="r-row">` +
    `<button class="btn" type="button" data-act="share">${icon.share}<span>Share</span></button>` +
    `<button class="btn" type="button" data-act="next"><span>Next</span>${icon.up}</button>` +
    `</div></div></div>`
  );
}

function makeCard(slot: number, el?: HTMLElement): Card {
  const game = bySlug.get(order.at(slot))!;
  if (!el) {
    el = document.createElement('section');
    el.className = 'card';
    el.dataset.slug = game.slug;
    el.dataset.state = 'loading';
    el.style.setProperty('--theme', game.theme);
    el.innerHTML =
      `<iframe class="game" sandbox="allow-scripts" allow="autoplay" title="${esc(game.title)}" src="${esc(game.src)}"></iframe>` +
      coverHtml(game);
    trackEl.appendChild(el);
  }
  el.insertAdjacentHTML('beforeend', veilHtml(game));
  const card: Card = {
    slot,
    game,
    el,
    frame: el.querySelector('iframe')!,
    video: null,
    state: 'loading',
    ready: false,
    wantPlay: false,
    score: 0,
    shownAt: 0,
    roundAt: 0,
    rounds: 0,
    guardUntil: 0,
  };
  const veil = el.querySelector<HTMLElement>('.veil')!;
  veil.addEventListener('pointerdown', (e) => dragStart(e, true, veil));
  veil.addEventListener('click', (e) => onVeilClick(card, e));
  cards.set(slot, card);
  place(card, false);
  // A game that never loads must not trap the visitor on a dead card.
  window.setTimeout(() => {
    if (!card.ready && cards.get(card.slot) === card) {
      card.el.classList.add('failed');
      label(card, 'Swipe up to skip');
    }
  }, 9000);
  return card;
}

function place(card: Card, animate: boolean): void {
  const d = card.slot - pos;
  const s = card.el.style;
  card.el.classList.toggle('anim', animate);
  if (reduced.matches) {
    // "Reduce motion" is on: the cards fade and do not slide.
    s.transform = 'none';
    s.opacity = d === 0 ? '1' : '0';
    s.zIndex = d === 0 ? '1' : '0';
  } else {
    s.transform = `translate3d(0, calc(${d * 100}% + ${d === 0 || Math.abs(d) === 1 ? dragPx : 0}px), 0)`;
  }
  card.el.inert = d !== 0;
}

function placeAll(animate: boolean): void {
  for (const c of cards.values()) place(c, animate);
}

function setState(card: Card, s: CardState): void {
  card.state = s;
  card.el.dataset.state = s;
  if (card.slot === pos) app.dataset.state = s;
}

function label(card: Card, text: string): void {
  const el = card.el.querySelector('.cta-label');
  if (el) el.textContent = text;
}

function post(card: Card, type: string, payload?: unknown): void {
  card.frame.contentWindow?.postMessage({ tc: 1, type, data: payload }, '*');
}

/** Keep three live games at most: the one before, the active one and the next one. */
function sync(): void {
  for (const [slot, card] of cards) {
    if (Math.abs(slot - pos) > 1) {
      card.el.remove();
      cards.delete(slot);
    }
  }
  for (const slot of [pos, pos + 1, pos - 1]) {
    if (slot >= 0 && !cards.has(slot)) makeCard(slot);
  }
  // Card N+2 gets its poster and preview into the cache, and no iframe.
  const later = bySlug.get(order.at(pos + 2));
  if (later?.poster) new Image().src = later.poster;
  if (later?.preview && !lite) {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = later.preview;
  }
}

// ------------------------------------------------------------------ preview loop

function playPreview(card: Card): void {
  if (lite || !card.game.preview || (card.state !== 'preview' && card.state !== 'loading')) return;
  if (!card.video) {
    const v = document.createElement('video');
    v.className = 'preview';
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.disablePictureInPicture = true;
    v.src = card.game.preview;
    card.el.querySelector('.cover')!.appendChild(v);
    v.addEventListener('playing', () => v.classList.add('on'), { once: true });
    card.video = v;
  }
  // Low Power Mode on an iPhone refuses autoplay. The poster stays, which is fine.
  card.video.play().catch(() => {});
}

function stopPreview(card: Card): void {
  card.video?.pause();
}

// ------------------------------------------------------------------ rounds

function play(card: Card): void {
  if (card.state === 'playing') return;
  if (!card.ready) {
    card.wantPlay = true;
    label(card, 'Loading…');
    return;
  }
  card.wantPlay = false;
  stopPreview(card);
  if (card.state === 'paused') {
    post(card, 'resume');
  } else {
    const again = card.state === 'over';
    post(card, again ? 'restart' : 'play');
    if (again) track({ t: 'replay', g: card.game.slug });
    else track({ t: 'start', g: card.game.slug, slot: card.slot + 1, dt: Math.round(performance.now() - card.shownAt) });
    card.rounds++;
    card.roundAt = performance.now();
    card.score = 0;
    state.plays++;
    save();
  }
  setState(card, 'playing');
  showScore(card);
  hideHint();
  // Keys go to the focused frame. Give the game the focus so Space reaches it.
  card.frame.focus({ preventScroll: true });
}

function pause(card: Card): void {
  if (card.state !== 'playing') return;
  post(card, 'pause');
  setState(card, 'paused');
  label(card, 'Tap to continue');
}

function roundOver(card: Card, score: number): void {
  if (card.state !== 'playing' && card.state !== 'paused') return;
  const slug = card.game.slug;
  const before = state.best[slug] ?? 0;
  const isBest = score > before;
  if (isBest) state.best[slug] = score;
  card.score = score;
  card.guardUntil = performance.now() + 450;
  const r = card.el.querySelector<HTMLElement>('.result')!;
  r.querySelector('.r-score')!.textContent = String(score);
  r.querySelector('.r-best b')!.textContent = String(Math.max(before, score));
  r.classList.toggle('best', isBest && score > 0);
  setState(card, 'over');
  track({
    t: 'gameover',
    g: slug,
    rt: Math.round((performance.now() - card.roundAt) / 1000),
    sb: scoreBand(score),
  });
  countGamePlayed();
  save();
  if (card.slot !== pos) return;
  showScore(card);
  renderInfo(card.game);
  window.setTimeout(() => {
    if (card.state === 'over' && card.slot === pos && !app.classList.contains('sheet')) {
      card.el.querySelector<HTMLElement>('[data-act=again]')?.focus({ preventScroll: true });
    }
  }, 460);
  if (!state.hint) showHint();
  else maybeOfferInstall();
}

function onVeilClick(card: Card, e: MouseEvent): void {
  if (suppressClick || card.slot !== pos) return;
  const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
  if (card.state === 'over') {
    if (!act || performance.now() < card.guardUntil) return;
    if (act === 'again') play(card);
    else if (act === 'next') go(1, 'button');
    else if (act === 'share') void share(card.game, card.score);
    return;
  }
  // In the preview, one tap anywhere starts play.
  play(card);
}

// ------------------------------------------------------------------ messages from games

function onMessage(e: MessageEvent): void {
  const m = e.data as { tc?: number; type?: string; data?: unknown } | null;
  if (!m || m.tc !== 1 || typeof m.type !== 'string') return;
  let card: Card | undefined;
  for (const c of cards.values()) {
    if (c.frame.contentWindow === e.source) card = c;
  }
  if (!card) return;
  const isActive = card.slot === pos;
  switch (m.type) {
    case 'ready':
      card.ready = true;
      card.el.classList.remove('failed');
      post(card, 'mute', state.muted);
      if (card.state === 'loading') setState(card, 'preview');
      label(card, 'Tap to play');
      if (card.wantPlay && isActive) play(card);
      // The first game is ready: now the next one can load without slowing it.
      if (card.slot === 0 && cards.size === 1) sync();
      break;
    case 'score': {
      const n = toScore(m.data);
      if (n !== null && card.state === 'playing') {
        card.score = n;
        if (isActive) showScore(card);
      }
      break;
    }
    case 'gameover': {
      const n = toScore(m.data);
      roundOver(card, n ?? card.score);
      break;
    }
    case 'haptic':
      if (isActive && typeof m.data === 'number' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(Math.min(Math.max(m.data, 0), 80));
        } catch {
          /* not allowed */
        }
      }
      break;
    case 'save':
      try {
        if (JSON.stringify(m.data ?? null).length <= 4096) {
          state.saves[card.game.slug] = m.data ?? null;
          save();
        }
      } catch {
        /* not JSON */
      }
      break;
    case 'load':
      post(card, 'loaded', state.saves[card.game.slug] ?? null);
      break;
    case 'key':
      if (isActive && typeof m.data === 'string') onKey(m.data);
      break;
  }
}

function toScore(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(Math.max(Math.round(v), 0), 1e9) : null;
}

// ------------------------------------------------------------------ moving the feed

function enter(card: Card): void {
  card.shownAt = performance.now();
  app.dataset.state = card.state;
  const g = card.game;
  $('b-title').textContent = g.title;
  showScore(card);
  setLiked(g.slug);
  renderInfo(g);
  document.title = `${g.title} · Thumbcade`;
  // replaceState, not pushState: one Back press leaves the site and does not step through every game.
  if (navigated) history.replaceState(null, '', `/g/${g.slug}`);
  track({ t: 'impression', g: g.slug, slot: card.slot + 1 });
  remember(g.slug);
  playPreview(card);
}

function leave(card: Card): void {
  const onCard = performance.now() - card.shownAt;
  const st = card.state;
  if (st !== 'over') {
    track({ t: 'skip', g: card.game.slug, toc: Math.round(onCard), st });
    // Skipped in less than 3 seconds: do not show this game again for 7 days.
    if ((st === 'preview' || st === 'loading') && onCard < 3000 && card.rounds === 0) {
      state.skipped[card.game.slug] = Date.now();
      save();
    }
  }
  card.wantPlay = false;
  pause(card);
  stopPreview(card);
}

function go(delta: 1 | -1, method: NextMethod): void {
  if (moving) return;
  if (pos + delta < 0) {
    dragPx = 0;
    placeAll(true);
    return;
  }
  closeSheets();
  const from = active();
  leave(from);
  if (delta === 1) track({ t: 'next', m: method });
  navigated = true;
  pos += delta;
  if (!cards.has(pos)) makeCard(pos);
  dragPx = 0;
  moving = true;
  placeAll(true);
  enter(active());
  hideHint();
  window.setTimeout(
    () => {
      moving = false;
      for (const c of cards.values()) c.el.classList.remove('anim');
      sync();
      if (delta === 1) {
        void adBreak(
          () => pause(active()),
          () => {},
        );
      }
    },
    reduced.matches ? 220 : 280,
  );
}

/** Go to one game now: from a link in a panel, the search, or the liked list. */
function jump(slug: string): void {
  if (!bySlug.has(slug)) return;
  closeSheets();
  if (slug === active().game.slug || moving) return;
  order.insertAfter(pos, slug);
  const next = cards.get(pos + 1);
  if (next) {
    next.el.remove();
    cards.delete(pos + 1);
  }
  go(1, 'link');
}

// ------------------------------------------------------------------ swipe

interface Drag {
  id: number;
  x0: number;
  y0: number;
  t0: number;
  dy: number;
  on: boolean;
  down: boolean;
  el: HTMLElement;
}

let drag: Drag | null = null;
let suppressClick = false;

/** `down` allows a swipe down to the game before. The bar only swipes up. */
function dragStart(e: PointerEvent, down: boolean, el: HTMLElement): void {
  suppressClick = false;
  if (moving || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, t0: e.timeStamp, dy: 0, on: false, down, el };
}

window.addEventListener('pointermove', (e) => {
  const d = drag;
  if (!d || e.pointerId !== d.id) return;
  const dy = e.clientY - d.y0;
  if (!d.on) {
    if (Math.abs(dy) < 10 || Math.abs(dy) < Math.abs(e.clientX - d.x0)) return;
    d.on = true;
    suppressClick = true;
    // A mouse that leaves the bar goes over the game iframe, and its events
    // would be lost. Capture keeps them coming here.
    try {
      d.el.setPointerCapture(d.id);
    } catch {
      /* the pointer is gone */
    }
  }
  const blocked = dy > 0 && (!d.down || pos === 0);
  d.dy = blocked ? dy * 0.2 : dy;
  dragPx = d.dy;
  if (!reduced.matches) placeAll(false);
});

function dragEnd(e: PointerEvent): void {
  const d = drag;
  if (!d || e.pointerId !== d.id) return;
  drag = null;
  if (!d.on) return;
  // A touch drag often sends no click at all. Clear the flag soon, or it would eat the next real click.
  window.setTimeout(() => (suppressClick = false), 60);
  const limit = Math.min(90, stage.clientHeight * 0.16);
  const speed = d.dy / Math.max(1, e.timeStamp - d.t0);
  const up = d.dy < -limit || (speed < -0.45 && d.dy < -24);
  const dn = d.down && pos > 0 && (d.dy > limit || (speed > 0.45 && d.dy > 24));
  if (e.type === 'pointerup' && up) go(1, 'swipe');
  else if (e.type === 'pointerup' && dn) go(-1, 'swipe');
  else {
    dragPx = 0;
    placeAll(true);
  }
}
window.addEventListener('pointerup', dragEnd);
window.addEventListener('pointercancel', dragEnd);

bar.addEventListener('pointerdown', (e) => dragStart(e, false, bar));
// A drag that ends on a button must not press it.
for (const el of [bar, stage]) {
  el.addEventListener(
    'click',
    (e) => {
      if (suppressClick) {
        e.stopPropagation();
        e.preventDefault();
        suppressClick = false;
      }
    },
    true,
  );
}

// ------------------------------------------------------------------ wheel and keys

let wheelSum = 0;
let wheelAt = 0;
let wheelLocked = false;

window.addEventListener(
  'wheel',
  (e) => {
    // Panels scroll in the normal way. A wheel over a live game never gets here: the iframe keeps it.
    if ((e.target as HTMLElement).closest('.panel-scroll')) return;
    const now = e.timeStamp;
    const gap = now - wheelAt;
    wheelAt = now;
    if (wheelLocked) {
      // A trackpad keeps sending events after the fingers lift. Wait for them to stop.
      if (gap < 140) return;
      wheelLocked = false;
    }
    if (gap > 220) wheelSum = 0;
    wheelSum += e.deltaY;
    if (Math.abs(wheelSum) > 60) {
      go(wheelSum > 0 ? 1 : -1, 'wheel');
      wheelSum = 0;
      wheelLocked = true;
    }
  },
  { passive: true },
);

function primary(card: Card): void {
  if (card.state === 'over') {
    if (performance.now() >= card.guardUntil) play(card);
  } else if (card.state !== 'playing') {
    play(card);
  }
}

function onKey(key: string): boolean {
  switch (key) {
    case 'ArrowDown':
    case 'j':
      go(1, 'key');
      return true;
    case 'ArrowUp':
    case 'k':
      go(-1, 'key');
      return true;
    case ' ':
    case 'Enter':
      primary(active());
      return true;
    case 'm':
      setMuted(!state.muted);
      return true;
    case 'escape':
      if (app.classList.contains('sheet')) closeSheets();
      else pause(active());
      return true;
  }
  return false;
}

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest('input, textarea, select')) {
    if (e.key === 'Escape') (t as HTMLInputElement).blur();
    return;
  }
  // Space and Enter on a focused button or link press that control.
  if ((e.key === ' ' || e.key === 'Enter') && t.closest('button, a, summary')) return;
  // A game that uses the arrow keys keeps them during a round. If the page has
  // the focus and not the game, give the focus back and do not move the feed.
  const now = active();
  if (now.state === 'playing' && now.game.arrows && e.key.startsWith('Arrow')) {
    e.preventDefault();
    now.frame.focus({ preventScroll: true });
    return;
  }
  const key = e.key === 'Escape' ? 'escape' : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (onKey(key)) e.preventDefault();
});

// ------------------------------------------------------------------ bar

function showScore(card: Card): void {
  const el = $('b-score');
  const show = card.state === 'playing' || card.state === 'paused';
  el.hidden = !show;
  if (show) el.textContent = String(card.score);
}

function setLiked(slug: string): void {
  const on = state.liked[slug] !== undefined;
  $('b-like').setAttribute('aria-pressed', String(on));
  infoBody.querySelector('[data-act=like]')?.setAttribute('aria-pressed', String(on));
}

function toggleLike(): void {
  const slug = active().game.slug;
  if (state.liked[slug] !== undefined) {
    delete state.liked[slug];
  } else {
    state.liked[slug] = Date.now();
    track({ t: 'like', g: slug });
    const b = $('b-like');
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
  }
  save();
  setLiked(slug);
  renderLiked();
}

function setMuted(muted: boolean): void {
  state.muted = muted;
  save();
  $('b-mute').setAttribute('aria-pressed', String(muted));
  $('b-mute').setAttribute('aria-label', muted ? 'Turn sound on' : 'Turn sound off');
  $<HTMLInputElement>('set-mute').checked = muted;
  for (const c of cards.values()) if (c.ready) post(c, 'mute', muted);
}

function setNextLeft(left: boolean): void {
  state.nextLeft = left;
  save();
  app.classList.toggle('next-left', left);
  $<HTMLInputElement>('set-left').checked = left;
}

async function share(g: FeedGame, score?: number): Promise<void> {
  const url = `${location.origin}/g/${g.slug}`;
  const text =
    score !== undefined && score > 0
      ? `I got ${score} in ${g.title}. Can you beat me?`
      : `Play ${g.title} on Thumbcade. No install, no sign-up.`;
  track({ t: 'share', g: g.slug });
  try {
    if (navigator.share) {
      await navigator.share({ title: g.title, text, url });
      return;
    }
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Link copied');
  } catch (err) {
    // The visitor closed the share sheet: that is not an error.
    if ((err as DOMException)?.name !== 'AbortError') toast('Could not share');
  }
}

let toastTimer = 0;
function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove('on'), 2200);
}

$('b-like').addEventListener('click', toggleLike);
$('b-share').addEventListener('click', () => {
  const c = active();
  void share(c.game, c.state === 'over' ? c.score : undefined);
});
$('b-mute').addEventListener('click', () => setMuted(!state.muted));
$('b-next').addEventListener('click', () => go(1, 'button'));
$('a-next').addEventListener('click', () => go(1, 'button'));
$('a-prev').addEventListener('click', () => go(-1, 'button'));
$('b-name').addEventListener('click', () => openSheet('info'));
$('menu-btn').addEventListener('click', () => openSheet('menu'));
$<HTMLInputElement>('set-left').addEventListener('change', (e) => setNextLeft((e.target as HTMLInputElement).checked));
$<HTMLInputElement>('set-mute').addEventListener('change', (e) => setMuted((e.target as HTMLInputElement).checked));

// ------------------------------------------------------------------ panels

function renderInfo(g: FeedGame): void {
  infoBody.innerHTML = infoHtml(g, data, similarTo(g, games), {
    h1: g.slug === data.forced,
    best: state.best[g.slug],
    liked: state.liked[g.slug] !== undefined,
  });
  infoBody.scrollTop = 0;
}

function renderLiked(): void {
  const liked = Object.entries(state.liked)
    .sort((a, b) => b[1] - a[1])
    .map(([slug]) => bySlug.get(slug))
    .filter((g): g is FeedGame => !!g);
  $('liked-box').hidden = liked.length === 0;
  $('liked').innerHTML = liked.map(miniCard).join('');
}

function openSheet(id: 'menu' | 'info'): void {
  if (desktop.matches) {
    $(id).querySelector<HTMLElement>('.panel-scroll')?.focus({ preventScroll: true });
    return;
  }
  closeSheets();
  pause(active());
  $(id).classList.add('open');
  app.classList.add('sheet');
  $(id).querySelector<HTMLElement>('[data-close]')?.focus({ preventScroll: true });
}

function closeSheets(): void {
  if (!app.classList.contains('sheet')) return;
  app.classList.remove('sheet');
  $('menu').classList.remove('open');
  $('info').classList.remove('open');
}

app.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (t.closest('[data-close]')) {
    closeSheets();
    return;
  }
  const link = t.closest<HTMLAnchorElement>('a[data-jump]');
  if (link && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    e.preventDefault();
    jump(link.dataset.jump!);
    return;
  }
  const act = t.closest<HTMLElement>('.panel [data-act]')?.dataset.act;
  if (act === 'like') toggleLike();
  else if (act === 'share') void share(active().game);
});

// Hover preview: a game card in a panel plays its loop under the mouse.
app.addEventListener('mouseover', (e) => {
  const mini = (e.target as HTMLElement).closest<HTMLElement>('.mini[data-preview]');
  if (!mini || lite || mini.querySelector('video') || !matchMedia('(hover: hover)').matches) return;
  const v = document.createElement('video');
  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  v.src = mini.dataset.preview!;
  mini.querySelector('.mini-media')!.appendChild(v);
  v.play().catch(() => {});
  mini.addEventListener('mouseleave', () => v.remove(), { once: true });
});

const search = $<HTMLInputElement>('search');
search.addEventListener('input', () => {
  const q = search.value.trim().toLowerCase();
  const results = $('results');
  if (!q) {
    results.hidden = true;
    results.innerHTML = '';
    return;
  }
  const found = games.filter((g) =>
    `${g.title} ${g.tags.join(' ')} ${data.categories.find((c) => c.id === g.category)?.name ?? ''}`.toLowerCase().includes(q),
  );
  results.hidden = false;
  results.innerHTML = found.length ? found.slice(0, 6).map(miniCard).join('') : '<p class="empty">No game with that name.</p>';
});

// ------------------------------------------------------------------ first-visit hint and Home Screen prompt

const hintEl = $('hint');
let hintTimer = 0;

/** On the first visit, an arrow on the bar shows the swipe one time. */
function showHint(): void {
  state.hint = true;
  save();
  hintEl.hidden = false;
  clearTimeout(hintTimer);
  hintTimer = window.setTimeout(hideHint, 7000);
}

function hideHint(): void {
  hintEl.hidden = true;
}

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}
let installEvent: InstallEvent | null = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvent = e as InstallEvent;
});

/** After 5 games, offer "Add to Home Screen" one time. */
function maybeOfferInstall(): void {
  if (state.a2hs || state.plays < 5) return;
  const standalone =
    matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  if (standalone) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (!installEvent && !ios) return;
  state.a2hs = true;
  save();
  const box = $('prompt');
  box.querySelector('.p-text')!.textContent = installEvent
    ? 'Add Thumbcade to your Home Screen and open it with one tap.'
    : 'Add Thumbcade to your Home Screen: tap the Share button, then “Add to Home Screen”.';
  box.querySelector<HTMLElement>('[data-install]')!.hidden = !installEvent;
  box.hidden = false;
}

$('prompt').addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  if (!t.closest('button')) return;
  $('prompt').hidden = true;
  if (t.closest('[data-install]')) {
    try {
      void installEvent?.prompt();
    } catch {
      /* the browser took the offer back */
    }
  }
});

// ------------------------------------------------------------------ page life

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    pause(active());
    flush();
  }
});
window.addEventListener('pagehide', flush);
// A phone turned on its side shows a message. The round waits.
matchMedia('(orientation: landscape) and (max-height: 500px)').addEventListener('change', (e) => {
  if (e.matches) pause(active());
});
reduced.addEventListener('change', () => placeAll(false));

// ------------------------------------------------------------------ start

makeCard(0, boot.el);
boot.off();
window.addEventListener('message', onMessage);
for (const e of boot.q) onMessage(e);
setMuted(state.muted);
setNextLeft(state.nextLeft);
renderLiked();
enter(active());
if (firstVisit) save();

// If the first game is slow, still start the next one after a moment.
window.setTimeout(() => {
  if (cards.size === 1) sync();
}, 1500);
const idle: (fn: () => void) => void =
  'requestIdleCallback' in window ? (fn) => window.requestIdleCallback(fn, { timeout: 4000 }) : (fn) => window.setTimeout(fn, 1500);
idle(() => {
  refreshScores();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
});
