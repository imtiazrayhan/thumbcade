#!/usr/bin/env node
/**
 * Prints the report: the score, start rate, median round time, replay rate and
 * quality gate of each game, and the site numbers that the blueprint has targets
 * for. It reads 14 days of event counts from TrimStats.
 *
 *   npm run report
 *
 * It needs TRIMSTATS_API_KEY, from the environment or from .env.local.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/games.mjs';

for (const name of ['.env.local', '.env']) {
  const file = path.join(ROOT, name);
  if (fs.existsSync(file)) process.loadEnvFile(file);
}
process.chdir(ROOT);

const { catalog } = await import('../api/_lib/catalog.js');
const { readCounts } = await import('../api/_lib/counts.js');
const { buildFeed } = await import('../api/_lib/scoring.js');
const { connection } = await import('../api/_lib/trimstats.js');

const conn = connection();
if (!conn) {
  console.error('TRIMSTATS_API_KEY is not set. Make a key with the read scope in TrimStats (Workspace, then API keys), and put it in .env.local.');
  process.exit(1);
}
const known = catalog();
if (!known) {
  console.error('No game manifests in /games.');
  process.exit(1);
}

try {
  const { games, site } = await readCounts(conn, [...known.keys()], { report: true });
  const { report } = buildFeed(games, site, (slug) => known.get(slug)?.prior ?? 0.5);
  console.log(JSON.stringify(report, null, 2));
} catch (err) {
  console.error(`Could not read the event counts: ${err?.message ?? err}`);
  process.exit(1);
}
