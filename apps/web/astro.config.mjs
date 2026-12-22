import { defineConfig } from 'astro/config';
import { devApi } from './dev-api.mjs';

// The public address, for canonical links, the sitemap and share images.
// SITE_URL wins. On Vercel the default is the production domain of the project.
const site =
  process.env.SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : 'https://thumbcade.com');

// Static output: every page is an HTML file made at build time.
// The only server code is the three functions in /api at the repository root.
export default defineConfig({
  site,
  output: 'static',
  trailingSlash: 'never',
  compressHTML: true,
  devToolbar: { enabled: false },
  build: {
    format: 'directory',
    // One request for the feed: the CSS travels inside the HTML.
    inlineStylesheets: 'always',
  },
  integrations: [devApi()],
  vite: {
    build: { target: 'es2020' },
  },
});
