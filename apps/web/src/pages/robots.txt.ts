import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('https://thumbcade.com');
  // The game bundles are not pages. Each game has a real page at /g/{slug}.
  const body = `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /games/*/index.html\n\nSitemap: ${new URL('/sitemap.xml', base).href}\n`;
  return new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
};
