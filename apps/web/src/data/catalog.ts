// The catalog that tools/build-games.mjs writes. Pages are built from it, and a
// small copy of it travels in the HTML for the feed.
import raw from '../generated/catalog.json';

export { similarTo } from '../feed/templates';

export interface Category {
  id: string;
  name: string;
  short: string;
  blurb: string;
}

export interface GameEntry {
  slug: string;
  title: string;
  description: string;
  howToPlay: string;
  category: string;
  tags: string[];
  input: 'tap' | 'hold' | 'drag' | 'swipe' | 'aim';
  version: string;
  added: string;
  theme: string;
  accent: string;
  arrows: boolean;
  prior: number;
  hash: string;
  src: string;
  poster: string | null;
  preview: string | null;
  og: string | null;
  size: { bundle: number; raw: number; poster: number; preview: number };
}

/** What the feed needs in the browser. Short enough to send inside the page. */
export interface FeedGame {
  slug: string;
  title: string;
  description: string;
  howToPlay: string;
  category: string;
  tags: string[];
  input: GameEntry['input'];
  added: string;
  theme: string;
  accent: string;
  arrows: boolean;
  prior: number;
  src: string;
  poster: string | null;
  preview: string | null;
}

export interface FeedData {
  games: FeedGame[];
  categories: Array<Pick<Category, 'id' | 'name' | 'short'>>;
  /** Slug that must be in slot 1. Set on a game page. */
  forced: string | null;
}

const data = raw as unknown as { categories: Category[]; games: GameEntry[] };

export const categories: Category[] = data.categories;

/** All games, best first by the editor's estimate. Real scores replace this order in the browser. */
export const games: GameEntry[] = [...data.games].sort(
  (a, b) => b.prior - a.prior || a.title.localeCompare(b.title),
);

export const gameBySlug = (slug: string): GameEntry | undefined => games.find((g) => g.slug === slug);

export const categoryById = (id: string): Category | undefined => categories.find((c) => c.id === id);

/** Categories that have one game or more. */
export const liveCategories: Category[] = categories.filter((c) => games.some((g) => g.category === c.id));

export const gamesIn = (categoryId: string): GameEntry[] => games.filter((g) => g.category === categoryId);

export const newestGames: GameEntry[] = [...games].sort(
  (a, b) => b.added.localeCompare(a.added) || a.title.localeCompare(b.title),
);

export function toFeedGame(g: GameEntry): FeedGame {
  return {
    slug: g.slug,
    title: g.title,
    description: g.description,
    howToPlay: g.howToPlay,
    category: g.category,
    tags: g.tags,
    input: g.input,
    added: g.added,
    theme: g.theme,
    accent: g.accent,
    arrows: g.arrows,
    prior: g.prior,
    src: g.src,
    poster: g.poster,
    preview: g.preview,
  };
}

export function feedData(forced: string | null = null): FeedData {
  return {
    games: games.map(toFeedGame),
    categories: liveCategories.map(({ id, name, short }) => ({ id, name, short })),
    forced,
  };
}
