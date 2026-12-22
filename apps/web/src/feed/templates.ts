// HTML that both the build and the browser make. One template, two callers:
// Astro writes it into the page for search engines, and the feed writes it
// again each time the active game changes. No DOM access in this file.
import type { FeedData, FeedGame } from '../data/catalog';

export const esc = (s: string | number): string =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const svg = (body: string, size = 24): string =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const icon = {
  heart: svg('<path class="fillable" d="M12 20.5s-7.5-4.6-7.5-10A4.5 4.5 0 0 1 12 7.6 4.5 4.5 0 0 1 19.5 10.5c0 5.4-7.5 10-7.5 10z"/>'),
  share: svg('<path d="M12 15V4m0 0L8 8m4-4 4 4M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/>'),
  soundOn: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
  soundOff: svg('<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z"/><path d="m16 9.5 5 5m0-5-5 5"/>'),
  up: svg('<path d="m6 14 6-6 6 6"/>'),
  down: svg('<path d="m6 10 6 6 6-6"/>'),
  menu: svg('<path d="M4 7h16M4 12h16M4 17h16"/>'),
  close: svg('<path d="m6 6 12 12M18 6 6 18"/>'),
  replay: svg('<path d="M4 12a8 8 0 1 0 2.6-5.9M4 4.5v4.5h4.5"/>'),
  play: `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.900l10.5-6.5a1 1 0 0 0 0-1.8L9.5 4.6A1 1 0 0 0 8 5.5z"/></svg>`,
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>'),
  info: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.7v.100"/>'),
  phone: svg('<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>'),
};

/** The logo mark: an arcade button with a swipe-up arrow on it. */
export const logoMark = (size = 28): string =>
  `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#ffd23f"/><path d="M9.5 18.5 16 12l6.5 6.5" fill="none" stroke="#17130a" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16" cy="23.5" r="2.1" fill="#17130a"/></svg>`;

const TOUCH: Record<FeedGame['input'], string> = {
  tap: 'Tap the game.',
  hold: 'Touch and hold, then let go.',
  drag: 'Drag your finger across the game.',
  swipe: 'Swipe in the direction you want to go.',
  aim: 'Pull back, aim, and let go.',
};

const MOUSE: Record<FeedGame['input'], string> = {
  tap: 'Click the game.',
  hold: 'Hold the mouse button down, then release it.',
  drag: 'Drag with the mouse.',
  swipe: 'Drag with the mouse in the direction you want to go.',
  aim: 'Drag back with the mouse, aim, and release.',
};

export const gameUrl = (slug: string): string => `/g/${slug}`;

/** Games of the same type first, then games that share a tag, then the best of the rest. */
export function similarTo(game: Pick<FeedGame, 'slug' | 'category' | 'tags'>, pool: FeedGame[], count = 4): FeedGame[] {
  const score = (g: FeedGame): number =>
    (g.category === game.category ? 10 : 0) + g.tags.filter((t) => game.tags.includes(t)).length * 3 + g.prior;
  return pool
    .filter((g) => g.slug !== game.slug)
    .sort((a, b) => score(b) - score(a))
    .slice(0, count);
}

/** A small card that links to a game. On desktop the feed plays the preview loop on hover. */
export function miniCard(g: FeedGame): string {
  const media = g.poster
    ? `<img src="${esc(g.poster)}" alt="" loading="lazy" decoding="async" width="90" height="160">`
    : '';
  return (
    `<a class="mini" href="${gameUrl(g.slug)}" data-jump="${esc(g.slug)}"${g.preview ? ` data-preview="${esc(g.preview)}"` : ''} style="--theme:${esc(g.theme)}">` +
    `<span class="mini-media">${media}</span>` +
    `<span class="mini-text"><b>${esc(g.title)}</b><span>${esc(g.description)}</span></span></a>`
  );
}

export interface InfoOptions {
  /** Use an h1 for the title. True on a game page, where the game is the subject of the page. */
  h1?: boolean;
  best?: number;
  liked?: boolean;
}

/** The info panel for one game: the right panel on desktop, the "About" sheet on a phone. */
export function infoHtml(g: FeedGame, data: FeedData, similar: FeedGame[], o: InfoOptions = {}): string {
  const cat = data.categories.find((c) => c.id === g.category);
  const tag = o.h1 ? 'h1' : 'h2';
  const keys = g.arrows
    ? 'This game uses the arrow keys. Press J for the next game and K for the game before.'
    : 'Press J or the down arrow for the next game, and K or the up arrow for the game before.';
  return (
    `<p class="eyebrow"><a href="/c/${esc(g.category)}">${esc(cat?.name ?? g.category)}</a></p>` +
    `<${tag} class="g-title">${esc(g.title)}</${tag}>` +
    `<p class="g-desc">${esc(g.description)}</p>` +
    `<div class="g-row">` +
    `<div class="g-best"><span>Your best</span><b data-best>${o.best ? esc(o.best) : '–'}</b></div>` +
    `<button class="chip" type="button" data-act="like" aria-pressed="${o.liked ? 'true' : 'false'}">${icon.heart}<span>Like</span></button>` +
    `<button class="chip" type="button" data-act="share">${icon.share}<span>Share</span></button>` +
    `</div>` +
    `<h3>How to play</h3><p>${esc(g.howToPlay)}</p>` +
    `<h3>Controls</h3><ul class="controls">` +
    `<li><b>Touch</b> ${TOUCH[g.input]}</li>` +
    `<li><b>Mouse</b> ${MOUSE[g.input]}</li>` +
    `<li><b>Keys</b> Space starts a round. M turns the sound off and on. ${keys}</li>` +
    `</ul>` +
    (similar.length ? `<h3>More like this</h3><div class="minis">${similar.map(miniCard).join('')}</div>` : '')
  );
}
