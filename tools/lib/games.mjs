// Shared by the tools: where things are, the budgets, and how to read and check a game manifest.
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const GAMES_DIR = path.join(ROOT, 'games');
export const OUT_DIR = path.join(ROOT, 'apps/web/public/games');
export const GENERATED_DIR = path.join(ROOT, 'apps/web/src/generated');
export const WEB_DIST = path.join(ROOT, 'apps/web/dist');

const KB = 1024;

/** Performance budgets from the blueprint. A build that exceeds one does not ship. */
export const BUDGET = {
  /** Game bundle, compressed. */
  bundle: 500 * KB,
  /** What a game may download before its first frame. One file, so the same number as the bundle check uses. */
  firstFrame: 150 * KB,
  poster: 40 * KB,
  preview: 300 * KB,
  /** Feed shell: HTML, CSS and JavaScript, compressed. */
  shell: 60 * KB,
};

export const INPUTS = ['tap', 'hold', 'drag', 'swipe', 'aim'];
const REQUIRED = ['slug', 'title', 'description', 'howToPlay', 'category', 'tags', 'input', 'version', 'poster', 'preview'];

export async function readCategories() {
  return JSON.parse(await fs.readFile(path.join(GAMES_DIR, 'categories.json'), 'utf8'));
}

export async function exists(file) {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

/** Slugs of all game folders. A folder is a game if it has a game.json file. */
export async function listSlugs() {
  const entries = await fs.readdir(GAMES_DIR, { withFileTypes: true });
  const slugs = [];
  for (const e of entries) {
    if (e.isDirectory() && (await exists(path.join(GAMES_DIR, e.name, 'game.json')))) slugs.push(e.name);
  }
  return slugs.sort();
}

export async function readManifest(slug) {
  const file = path.join(GAMES_DIR, slug, 'game.json');
  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    throw new Error(`games/${slug}/game.json is not valid JSON: ${err.message}`);
  }
  return manifest;
}

/** Returns a list of problems. An empty list means the manifest is correct. */
export function checkManifest(slug, m, categories) {
  const problems = [];
  for (const key of REQUIRED) {
    if (m[key] === undefined || m[key] === '') problems.push(`"${key}" is missing`);
  }
  if (m.slug !== slug) problems.push(`"slug" is "${m.slug}" but the folder is "${slug}"`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) problems.push('the slug must be lowercase letters, digits and hyphens');
  if (m.category && !categories.some((c) => c.id === m.category)) {
    problems.push(`"category" is "${m.category}", but must be one of: ${categories.map((c) => c.id).join(', ')}`);
  }
  if (m.input && !INPUTS.includes(m.input)) problems.push(`"input" is "${m.input}", but must be one of: ${INPUTS.join(', ')}`);
  if (m.tags && (!Array.isArray(m.tags) || m.tags.length === 0)) problems.push('"tags" must be a list with one tag or more');
  if (m.version && !/^\d+\.\d+\.\d+$/.test(m.version)) problems.push('"version" must look like 1.0.0');
  if (m.added && !/^\d{4}-\d{2}-\d{2}$/.test(m.added)) problems.push('"added" must look like 2026-12-22');
  if (m.prior !== undefined && !(m.prior >= 0 && m.prior <= 1)) problems.push('"prior" must be from 0 to 1');
  if (m.description && m.description.length > 220) problems.push('"description" is longer than 220 characters');
  return problems;
}

export function formatBytes(n) {
  return n >= KB * KB ? `${(n / KB / KB).toFixed(2)} MB` : `${(n / KB).toFixed(1)} KB`;
}
