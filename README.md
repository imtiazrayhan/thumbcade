# Thumbcade

A free website of mini games in a vertical feed. Tap to play, swipe for the next game. No login, no install.

This repository holds the whole product: the feed, the game pages, the games, the function for the feed scores and the build tools. The design comes from `Thumbcade blueprint.md`. Where this README and the blueprint differ, the section [Differences from the blueprint](#differences-from-the-blueprint) says why.

## Start

You need Node.js 22 or later.

```sh
npm install
npm run dev
```

Open the address that Astro prints. To work on one game alone, open `/games/{slug}/index.html`.

The tests and the preview capture use a browser and ffmpeg. Install them one time:

```sh
npx playwright install chromium-headless-shell
npx playwright install webkit      # only for the `--webkit` test runs
brew install ffmpeg                # only for `npm run capture`
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Builds the games, builds them again on each change, and runs the site with live reload. |
| `npm run build` | Builds the games and the site into `apps/web/dist`, then checks the size budgets. Vercel runs this. |
| `npm run preview` | Serves the built site with the functions and the production headers, on port 4321. |
| `npm run check` | Everything: types, function tests, build, contract check, end-to-end tests. Run it before a release. |
| `npm run check:types` | TypeScript check of the kit, the SDK, the games and the feed. |
| `npm run check:contract` | Loads each game in a sandboxed frame and checks the game contract. Add slugs to check only those games, and `-- --webkit` for the engine of Safari. |
| `npm run check:size` | Checks each bundle, poster and preview, and the feed shell, against the budgets. |
| `npm run test:api` | Tests the code in `api/` with a stand-in for TrimStats. |
| `npm run report` | Prints the numbers of each game and of the site, from 14 days of event counts in TrimStats. It needs `TRIMSTATS_API_KEY`. |
| `npm run test:e2e` | Plays through the built site as a phone and as a desktop. `-- --shots` saves screenshots to `tools/.tmp/e2e/`. `-- --webkit` uses the engine of Safari. |
| `npm run capture` | Records the preview loop, the poster and the share image of each game. `-- --missing` does only games that lack one. |
| `npm run new-game -- sky-hop "Sky Hop" arcade` | Makes the folder for a new game, with a small game that runs. |
| `npm run shot -- tall-order 3 8` | Screenshots of a game after 3 and 8 seconds of self-play, to `tools/.tmp/shots/`. |
| `npm run icons` | Makes the favicon, the app icons and the default share image again. |

## Layout

```
apps/web/        The site (Astro, static output): the feed, game pages, list pages, text pages
  src/feed/      The feed, in plain TypeScript: order rules, cards, gestures, keys, local scores, events
  src/pages/     /, /g/{slug}, /c/{category}, /new, /top, /about, /privacy, /terms, sitemap, robots, manifest
api/             One Vercel Function: the feed scores, from the event counts in TrimStats
packages/sdk/    The message contract between a game and the feed
packages/kit/    The shared game runtime: canvas, loop, input, sound, effects, demo mode
games/{slug}/    One folder for each game: main.ts, game.json, and the captured media
tools/           Build, checks, preview capture, tests
vercel.json      Build settings, headers, and the rewrite for /feed.json
```

## How it works

**A game** is one TypeScript file that gives the kit a definition: how to start a round, update it, draw it and react to one pointer. The build turns it into one self-contained `index.html` of 6 to 10 KB compressed, with a Content Security Policy that forbids every network request. `games/README.md` is the guide for writing one.

**The feed** shows one game for each screen. Each game runs in an `<iframe sandbox="allow-scripts">`, so it has its own origin and cannot read the cookies, the storage or the page of the site. The feed and the game talk through `postMessage` only: the game sends `ready`, `start`, `score`, `gameover` and `haptic`, and the feed sends `play`, `pause`, `resume`, `mute` and `restart`. Three iframes are live at most: the current game, the next one, and the one before.

**The order** of the feed is made in the browser from `/feed.json` and the local history: the three games with the best start rate come first (the one this visitor saw longest ago leads), two games of the same type never come one after the other, one slot in five is for a new game, a game skipped in less than 3 seconds stays away for 7 days, and a liked game returns after 20 others. The rules are in `apps/web/src/feed/order.ts`.

**The score** of a game is `0.4 × start rate + 0.3 × play time + 0.2 × replay rate + 0.1 × like rate`. `/feed.json` reads 14 days of event counts from TrimStats and gives the scores. Until a game has data, its score comes from `prior` in its `game.json`. The formula is in `api/_lib/scoring.js`.

**The quality gate**: after 500 plays, a game stays in the feed only if its median round is 20 seconds or more and its replay rate is 25% or more. `/feed.json` marks a game that fails, and the feed then leaves it out. Its page stays online, and `npm run report` names it, so you can repair it or remove it. The gate never makes the feed smaller than 6 games.

**Local data**: best scores, likes, settings and the recent history stay in the browser's local storage. There are no accounts and no cookies.

**Analytics** are in TrimStats, an analytics service. Its script tag is in `apps/web/src/components/Analytics.astro`, and the shared page head loads it in production builds only, so `npm run dev` sends nothing. It runs on the pages of the site and never inside a game. It reports traffic sources, page speed, code errors and clicks that do nothing, and it carries the events of the feed. There is no Thumbcade server that keeps events, and no database.

**Events**: the feed gives each event (`session`, `impression`, `start`, `gameover`, `replay`, `skip`, `next`, `like`, `share`, `ad`, `time`) to TrimStats as a custom event, with `window.trimstats('event', name, properties)`. The code is in `apps/web/src/feed/analytics.ts`. A property is the game, a state or a range: a score leaves the browser as a band, and a time as a range of seconds. A `session` event marks a new tab, with two ranges (days since the first visit, number of visit days) that show if people return. For the session time, a tab sends a `time` event when it passes 1, 2, 3 minutes and so on. In TrimStats, open an event in the Overview to see the counts of each property.

Four facts to know about the events:

- **The visitor ID.** In `first-party` mode the TrimStats script keeps a random visitor ID in the browser's local storage and sends it with each page view and each event. So TrimStats can show the events of one visit together. The privacy page says so.
- **The quota.** Each event counts toward the monthly events of the TrimStats plan. A swipe past a game is three events (`impression`, `skip`, `next`), and a played round is two more (`start`, `gameover`).
- **One property at a time.** TrimStats counts the values of one property, and cannot count "rounds of this game in this time range". So a `gameover` event names its game one more time for each mark that the round reached (`lasted_5s` to `lasted_90s`), and the median round time of a game comes from those counts. A fast skip names its game in `fast_game` for the same reason.
- **25 values.** TrimStats lists the 25 most frequent values of a property. With more than 25 games, a game can be absent from a list. Its count there reads as zero, the quality gate does not judge it, and a game with no listed impressions gets the score of its `prior`. `/feed.json` logs a warning that names those games.

TrimStats counts a page view only when a page loads or `history.pushState` runs. The feed changes the address with `replaceState`, so a swipe to the next game is not a page view there. The `impression` events count the games that were shown.

**Ads** are off. The rules of the blueprint (no ad before the third game, one for each six games at most, 120 seconds apart, only at a round end) are ready in `apps/web/src/feed/ads.ts`. To turn ads on, give `setAdProvider` a function that shows one.

## Add a game

```sh
npm run new-game -- sky-hop "Sky Hop" arcade
npm run dev                          # open /games/sky-hop/index.html
npm run check:contract -- sky-hop
npm run capture -- sky-hop           # preview.mp4, poster.webp and og.jpg, into games/sky-hop/
npm run build
```

Commit the three media files with the game. The build copies them into the site, and it fails if a game has no poster or preview, or if a file is over its budget.

## Deploy on Vercel

`vercel.json` holds all settings. The project root is the repository root.

1. **Make the project.** Import the Git repository at vercel.com/new, or run `vercel` in this folder. Change no build settings: the file sets the build command (`npm run build`) and the output folder (`apps/web/dist`).
2. **Add the TrimStats key.** The feed scores come from the TrimStats Stats API. In TrimStats, open Workspace, then API keys, and make a key with the read scope, for the Thumbcade site only. Add it to the project:
   ```sh
   vercel env add TRIMSTATS_API_KEY production
   ```
   Deploy again after you add it. With no key the site works the same: the events still go to TrimStats, `/feed.json` has no scores, and the feed order uses the `prior` of each game. This key is a secret. The site key in `Analytics.astro` (`pk_live_…`) is public and is a different thing. The ID of the TrimStats site is in `api/_lib/trimstats.js`, and `TRIMSTATS_SITE_ID` replaces it.
3. **Set the address.** Canonical links, the sitemap and share images use `SITE_URL`. If it is not set, the build uses the production domain of the Vercel project. When you add your own domain, set `SITE_URL=https://your-domain` for Production and deploy again.
4. **Read the report.** Put the same key in `.env.local` as `TRIMSTATS_API_KEY`, then:
   ```sh
   npm run report
   ```
   It prints the score, start rate, median round time, replay rate and quality gate of each game, and the site numbers (start rate of the first card, games in a session, session time, fast skips, visitors who returned the next day).

### What runs where

| Part | On Vercel |
| --- | --- |
| Pages, feed shell, game bundles, posters, previews | Static files from the CDN. Files with a version in the address are cached for one year. |
| Events | No function. The browser sends them to TrimStats. |
| `GET /feed.json` | Rewrite to the function `api/feed.js`, which reads the event counts from TrimStats and gives the scores. The CDN keeps the answer for one hour. If TrimStats does not answer, the function answers 503 and the browser keeps the scores that it has. |
| Event counts | TrimStats. |

## Budgets

The build fails if one of these is exceeded. The limits are in `tools/lib/games.mjs`.

| What | Limit |
| --- | --- |
| Game bundle, compressed | 500 KB, and 150 KB before the first frame |
| Poster | 40 KB |
| Preview loop | 300 KB |
| Feed shell (HTML, CSS and JavaScript, compressed) | 60 KB |
| Live iframes | 3 |
| Time from load to a playable game | 2 seconds (checked by the end-to-end test) |

## Differences from the blueprint

The blueprint names Cloudflare services. This build runs on Vercel, with the same design.

| Blueprint | Here | Why |
| --- | --- | --- |
| Cloudflare Pages and R2 | Vercel static output | One deployment holds the site and the games. |
| Games on a second origin | Same deployment, in `sandbox="allow-scripts"` iframes, plus a `Content-Security-Policy: sandbox` response header | A sandboxed frame gets its own opaque origin, so the isolation is the same and there is one domain to run. To move the games to a second domain later, change `src` in `tools/build-games.mjs`. |
| Worker for events, Analytics Engine | TrimStats custom events, sent by the browser | One analytics service holds all the counts, so there is no event endpoint and no database to run. |
| Scheduled Worker that writes `feed.json` | `/feed.json` is a function that reads the counts when the CDN asks, one time each hour | With no database, a job has no place to write the scores. |
| No visitor identifier | TrimStats keeps a random visitor ID in local storage, and the ID goes with each event | The site owner chose TrimStats for all analytics. The privacy page names it. |
| Game bundle of several files | One `index.html` for each game | A sandboxed frame cannot load a module from a second file without CORS. One file also means one request. |

## Before the launch

- The site name and the game names had a first trademark screen on 22 December 2026: the US register (USPTO) and a web search for games with the same name. Five of the first 13 games got new names after it. The 17 games added later that day got their names after the same screen, and their mechanics are old, generic ones (statues, the shell game, the steady-hand wire, shuffleboard and others). This screen is not a legal clearance, it did not cover registers outside the US, and no patent database was searched. Get a clearance for `Thumbcade` in your main countries before a public launch.
- `apps/web/src/data/site.ts` holds the contact address shown on the About, Privacy and Terms pages. It is `hello@thumbcade.com` now. Change it to an address that you read.
- The Privacy and Terms pages say what the code does. Have a lawyer read them for the countries you launch in.
- The blueprint plans a soft launch with paid traffic and a go or no-go decision from the numbers. `npm run report` prints those numbers.
