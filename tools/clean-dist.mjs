// Astro writes new pages over the old output and leaves the rest. Without this step, the
// page of a game that was renamed or removed stays in apps/web/dist from an earlier build.
import fs from 'node:fs/promises';
import { WEB_DIST } from './lib/games.mjs';

await fs.rm(WEB_DIST, { recursive: true, force: true });
