#!/usr/bin/env node
/**
 * Development: builds the games, builds them again on each change, and runs the
 * site with live reload.
 *
 *   npm run dev
 *   npm run dev -- --port 5000
 *
 * Open the address that Astro prints. To work on one game alone, open
 * /games/{slug}/index.html: a game runs outside the feed too.
 */
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './lib/games.mjs';

const WEB = path.join(ROOT, 'apps/web');
const BUILD = path.join(ROOT, 'tools/build-games.mjs');

let watcher = null;
let astro = null;
/** Astro can start its server as a background process and return, for example when no terminal is attached. */
let astroInBackground = false;
let stopping = false;

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  watcher?.kill();
  if (astro?.exitCode === null) astro.kill();
  if (astroInBackground) spawnSync('npx', ['astro', 'dev', 'stop'], { cwd: WEB, stdio: 'inherit' });
  process.exit(code);
}

// The site reads the catalog at start, so the games must build one time first.
// A game with an error does not stop development: the watcher reports it again after each change.
spawnSync(process.execPath, [BUILD], { cwd: ROOT, stdio: 'inherit' });

watcher = spawn(process.execPath, [BUILD, '--watch'], { cwd: ROOT, stdio: 'inherit' });
watcher.on('exit', (code) => stop(code ?? 1));

astro = spawn('npx', ['astro', 'dev', ...process.argv.slice(2)], { cwd: WEB, stdio: 'inherit' });
astro.on('exit', (code) => {
  if (stopping) return;
  if (code === 0) {
    astroInBackground = true;
    console.log('The site runs in the background. Press Ctrl+C here to stop it and the game watcher.');
    return;
  }
  stop(code ?? 1);
});

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
