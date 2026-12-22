// The list of games, read from the manifests in /games. vercel.json adds those
// files to each function with `includeFiles`.
import fs from 'node:fs';
import path from 'node:path';

let cache;

/** Map of slug to { category, prior, added }. Null if the manifests are not in this deployment. */
export function catalog() {
  if (cache !== undefined) return cache;
  cache = null;
  try {
    const dir = path.join(process.cwd(), 'games');
    const map = new Map();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, 'game.json');
      if (!fs.existsSync(file)) continue;
      const m = JSON.parse(fs.readFileSync(file, 'utf8'));
      map.set(m.slug, { category: m.category, prior: typeof m.prior === 'number' ? m.prior : 0.5, added: m.added ?? null });
    }
    if (map.size > 0) cache = map;
  } catch {
    cache = null;
  }
  return cache;
}

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
