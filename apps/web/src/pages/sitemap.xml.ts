// The sitemap, written again at each build from the list of games.
import type { APIRoute } from 'astro';
import { games, liveCategories, newestGames } from '../data/catalog';

export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('https://thumbcade.com');
  const latest = newestGames[0]?.added;
  const entries: Array<{ path: string; lastmod?: string; priority: string }> = [
    { path: '/', lastmod: latest, priority: '1.0' },
    ...games.map((g) => ({ path: `/g/${g.slug}`, lastmod: g.added, priority: '0.8' })),
    ...liveCategories.map((c) => ({ path: `/c/${c.id}`, lastmod: latest, priority: '0.6' })),
    { path: '/new', lastmod: latest, priority: '0.6' },
    { path: '/top', lastmod: latest, priority: '0.6' },
    { path: '/about', priority: '0.3' },
    { path: '/privacy', priority: '0.2' },
    { path: '/terms', priority: '0.2' },
  ];
  const body =
    '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    entries
      .map(
        (e) =>
          `  <url><loc>${new URL(e.path, base).href}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}<priority>${e.priority}</priority></url>`,
      )
      .join('\n') +
    '\n</urlset>\n';
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
};
