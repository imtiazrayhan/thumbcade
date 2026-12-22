# Thumbcade blueprint

Dec 22, 2026 · @Imtiaz Rayhan

## Summary

Thumbcade is a free website of mini games in a vertical feed. A visitor opens thumbcade.com, plays the first game in less than 2 seconds, and swipes to get the next game. There is no login, no sign-up, and no install.

The main decisions are:

- **One codebase.** A responsive web app gives the mobile web version and the desktop version. There are no native apps in the first year.
- **Own games first.** Thumbcade starts with 30 small games that follow one technical contract. Licensed catalogs load too slowly for a swipe feed.
- **Two entry points.** The feed is the product. Each game also has an indexed page, and those pages bring search traffic into the feed.
- **Ads after traffic.** The site starts without ads. Ads between games start when the site has stable daily traffic.
- **Local data only.** Scores, likes, and history stay in the browser. The server keeps anonymous event counts only.

The largest risk is game supply, not the feed. The feed is 2 weeks of work. A catalog of games that people play again is the long task.

## Product principles and scope

Each principle is a rule that settles design arguments.

1. **Play in 2 seconds.** The first game is playable before the visitor makes a decision. There is no home page, no menu, and no splash screen.
2. **One thumb.** A person can play each game with one thumb in portrait mode. A game that needs two hands or landscape mode does not go into the feed.
3. **Ten seconds to understand.** A game teaches its rule in the first 10 seconds of play. There are no tutorials with text.
4. **Sessions of 30 to 90 seconds.** A round is short. The end of a round is the natural time to swipe.
5. **No account, ever, for play.** A nickname for leaderboards can come later. It stays optional.
6. **Each game is light.** A game is smaller than 500 KB and starts in less than 1 second on a mid-range phone.

**In scope for version 1:** the feed, 30 games, game pages, category pages, local high scores, likes, a share link, and analytics.

**Not in scope for version 1:** accounts, global leaderboards, multiplayer, user submissions, native apps, and in-game purchases.

## Mobile web experience

The mobile screen has two parts: a game stage and a bottom bar. The stage fills the screen above the bar. The bar is 56 px high and is always visible.

**The gesture rule.** Many games use swipes, and the feed also uses swipes. These two must not conflict. The rule is: during play, the stage belongs to the game, and the bar belongs to the feed. A swipe up on the bar, or a tap on the Next button, always moves to the next game.

### Card states

| State | What the visitor sees | Who gets touches in the stage | How to move to the next game |
| --- | --- | --- | --- |
| Preview | Poster image, a short loop of gameplay, and “Tap to play” | The feed | Swipe up at any location |
| Playing | The live game | The game | Swipe up on the bar, or tap Next |
| Round end | Score, best score, Play again, and Next | The feed | Swipe up at any location, or tap Next |

### Bottom bar

From left to right: game name, Like, Share, Mute, and a large Next button on the right side. The Next button is in the thumb zone for right-hand use. A setting moves it to the left side.

### Behavior rules

- **First visit.** The first card opens in the Preview state with the game already loaded. One tap starts play.
- **Sound.** Sound is off until the first tap, because browsers block audio before a touch. The Mute setting stays for all games.
- **Viewport.** The layout uses `100dvh` and safe-area insets. `overscroll-behavior: none` stops pull-to-refresh during play.
- **Orientation.** The feed is portrait only. In landscape, a message tells the visitor to turn the phone.
- **Back button.** The feed changes the URL with `replaceState`. One Back press leaves the site and does not step through 40 games.
- **Hint.** On the first visit, an arrow on the bar shows the swipe one time. It does not show again.
- **Top overlay.** A small logo and a menu icon show in Preview and Round end states only. The menu opens categories and liked games.
- **Home screen.** After 5 games, a small prompt offers “Add to Home Screen”. The site has a web app manifest and works as a PWA.

## Desktop web experience

The desktop layout puts the same portrait stage in the center of the screen with one panel on each side. The games do not stretch to fill a wide screen. One build of each game works on phone and desktop.

| Area | Width | Content |
| --- | --- | --- |
| Left panel | 240 px | Logo, categories, search, liked games |
| Stage | 9:16, as high as the window, 480 px maximum | The game, with Previous and Next arrows at its right edge |
| Right panel | 320 px | Game name, how to play, controls, best score, Like, Share, similar games, and one ad slot later |

### Controls

| Input | Action |
| --- | --- |
| Arrow Down or J | Next game |
| Arrow Up or K | Previous game |
| Space or Enter | Start, or play again |
| M | Mute |
| Mouse wheel outside the stage | Move the feed |
| Mouse wheel on the stage | Move the feed in Preview and Round end states only |

### Rules for desktop

- **Input mapping.** The SDK changes a click to a tap and a mouse drag to a touch drag. Each game gets one input model and works on the two versions.
- **Keyboard conflict.** If a game uses the arrow keys, the feed uses J and K only during play.
- **Below 900 px width,** the side panels close and the layout becomes the mobile layout.
- **Hover preview.** A similar game in the right panel plays its preview loop on hover.

## Game supply

Thumbcade builds its first 30 games itself, because no external source gives games that start in 1 second and fit a portrait feed.

| Source | When | Use | Problem |
| --- | --- | --- | --- |
| Own games | Launch | The feed | Cost is development time: 1 to 2 days for each game with AI-assisted coding |
| Licensed catalogs | After launch, as a test | Game pages only, not the feed | The games bring their own loading screens and ads, and many are landscape |
| Developer submissions | After the feed has stable traffic | The feed, after review | Needs a review queue and, later, a revenue share |

**Licensed catalogs.** GameDistribution, GamePix, GameMonetize, Famobi, and Playgama each supply a hosted library through a JavaScript embed, and the catalog sells the ads. Playgama states a revenue share of up to 50% for partner sites. That figure is the vendor’s own claim. The other vendors do not show a headline figure ([Playgama comparison](https://playgama.com/blog/business-faqs/how-can-i-add-free-games-to/)). These catalogs can add depth to search pages. They do not go into the feed.

### Launch mix

| Type | Games | Input |
| --- | --- | --- |
| Reflex and timing | 8 | Tap |
| Puzzle | 6 | Tap or drag |
| Arcade | 6 | Tap, hold, or swipe |
| Physics and aim | 5 | Drag and release |
| Word and number | 3 | Tap |
| Unusual toys | 2 | Any |

### Rules for the catalog

- **Original names and art.** A game can use a known mechanic. It cannot use the name, art, or sounds of a known game. This document is not legal advice.
- **Quality gate.** After 500 plays, a game stays in the feed if its median play time is 20 seconds or more and its replay rate is 25% or more. If not, the team repairs it or removes it.
- **Cadence.** Two new games each week after launch. A feed without new games loses its repeat visitors.

## Game contract

Each game is a static bundle that obeys one set of rules and talks to the feed through a small SDK. This contract lets the feed start, pause, and score all games in the same way.

### Technical rules

- **Bundle.** One `index.html` with its scripts and assets. No build step on the server.
- **Size.** 500 KB maximum after compression. 150 KB maximum before the first frame shows.
- **Network.** No external requests. All assets are in the bundle.
- **Layout.** Portrait. The canvas scales from 320 x 480 to 480 x 854 and keeps its ratio.
- **Input.** One pointer. No multi-touch and no keyboard-only controls.
- **Speed.** 60 frames each second on a mid-range Android phone.
- **Restart.** A new round starts without a page reload.
- **Not permitted.** Own ads, external links, direct storage access, and pop-up dialogs.

### SDK messages

The SDK is approximately 2 KB and uses `postMessage` between the game iframe and the feed.

| Direction | Message | Meaning |
| --- | --- | --- |
| Game to feed | `ready` | The game is loaded and shows its first frame |
| Game to feed | `start` | The visitor started a round |
| Game to feed | `score` | The current score, for the overlay |
| Game to feed | `gameover` | The round ended, with the final score |
| Game to feed | `haptic` | Request a short vibration |
| Feed to game | `play` | The card is active and the game can accept input |
| Feed to game | `pause` and `resume` | The card left or returned to the screen, or an ad is open |
| Feed to game | `mute` | Set sound on or off |
| Feed to game | `restart` | Start a new round |

The SDK also gives `save` and `load`. The feed stores the data, because a sandboxed iframe on a different origin cannot keep its own storage reliably.

```js
import { tc } from './thumbcade-sdk.js';

tc.on('play', startLoop);
tc.on('pause', stopLoop);
tc.on('mute', (on) => audio.setMuted(on));
tc.ready();

function endRound(points) {
  tc.gameover(points);
}
```

### Manifest

Each game has a `game.json` file with these fields: `slug`, `title`, `description`, `howToPlay`, `category`, `tags`, `input`, `version`, `poster`, and `preview`. The preview is a muted video loop of 3 to 4 seconds and 300 KB maximum.

## Architecture and stack

The site is static files and one small event endpoint. The browser does the feed work, so there is no application server and no database at launch.

*Diagram: The browser builds the feed. The servers send files and count events. (Thumbcade architecture · 2 zones, 7 parts)*

+ Visitor browser
  + Local storage · Scores, likes, history · Stays on the device
  + Feed shell · Order, preload, overlays · Calls the ads
  + Game iframe · Sandboxed, one game · Talks through the SDK
+ Cloudflare
  + Daily job · Scores the games · Writes feed.json
  + Static pages · HTML for all pages · feed.json
  + Event endpoint · Anonymous counts · No visitor ID
  + Game files · Game bundles · Posters, previews
+ Local storage ↔ Feed shell
+ Feed shell ↔ Game iframe
+ Static pages → Feed shell: HTML, feed.json
+ Feed shell → Event endpoint: event batches
+ Game files → Game iframe: bundle, media
+ Event endpoint → Daily job: event counts, one time each day
+ Daily job → Static pages

The feed shell is the only part that talks to all other parts. A game cannot reach storage, the network, or the ads directly.

### Stack

| Part | Selection | Reason |
| --- | --- | --- |
| Pages and feed shell | Astro with TypeScript, static output | Small JavaScript, and one HTML file for each game page |
| Hosting | Cloudflare Pages on thumbcade.com | Static hosting on a CDN |
| Game files and media | Cloudflare R2 behind the CDN, on games.thumbcade.com | A separate origin keeps game code away from the main site |
| Game isolation | `<iframe sandbox="allow-scripts">` | A game cannot read cookies, storage, or the parent page |
| Event endpoint | Cloudflare Worker and Workers Analytics Engine | Counts events without a database |
| Daily job | Cloudflare Worker on a cron schedule | Calculates game scores and writes `feed.json` |
| Visitor data | `localStorage` in the browser | No accounts and no server-side visitor records |

Confirm the limits of the Cloudflare free plans before launch. No cost figure is in this blueprint.

### Repository

```
thumbcade/
  apps/web/          feed shell, game pages, category pages
  packages/sdk/      thumbcade-sdk.js
  packages/kit/      shared helpers for games: loop, input, audio, scaling
  games/{slug}/      index.html, game.json, assets
  tools/             contract check, size check, preview capture
```

### Build pipeline

1. **Contract check.** A Playwright script loads each game, waits for `ready`, sends `play`, `pause`, and `restart`, and fails the build if a message is missing.
2. **Size check.** The build fails if a bundle, poster, or preview exceeds its budget.
3. **Preview capture.** Each game has a demo mode at `?demo=1` in which the game plays itself. Playwright records 4 seconds, and ffmpeg makes the preview loop and the poster.
4. **Deploy.** The build writes the static pages and the sitemap, then uploads the game files.

## Feed logic

Version 1 has no machine learning and no server call for each swipe. A daily job gives each game a score, and the browser makes the order for each visitor.

### Game score

A daily job calculates the score from event counts and writes one `feed.json` file to the CDN.

```latex
\text{score} = 0.4 \cdot \text{start rate} + 0.3 \cdot \text{play time} + 0.2 \cdot \text{replay rate} + 0.1 \cdot \text{like rate}
```

Start rate is the share of previews that become a round. Play time is the median round time, as a value from 0 to 1 with a limit at 90 seconds.

### Order rules in the browser

1. Slots 1 to 3 hold the three games with the highest start rate. The first impression decides if the visitor stays.
2. Two games of the same type do not come one after the other.
3. One slot in each five holds a new game with less than 500 plays, so that new games get data.
4. A game that the visitor skipped in less than 3 seconds does not return for 7 days.
5. A liked game returns after 20 other games.
6. All other slots use a weighted random selection by score.

### Preload rules

- When card N is active, the feed loads the game for card N+1 to its `ready` state and pauses it.
- The feed loads only the poster and the preview for card N+2.
- A maximum of 3 game iframes are alive: N-1, N, and N+1. The feed removes all others to release memory.
- On a slow connection or with Data Saver on, the feed loads posters only and does not load previews.

### Later versions

Version 2 adds a taste profile by game type, calculated in the browser from local history. A server-side recommender is not necessary below 500 games.

## SEO and page structure

Each game has a static, indexed page, and each page opens the feed with that game in slot 1. Search brings the visitor to one game, and the feed keeps the visitor on the site.

| URL | Page | Purpose |
| --- | --- | --- |
| `/` | The feed | Direct and repeat visits |
| `/g/{slug}` | Game page: the stage, plus description, how to play, controls, and similar games | Search traffic for each game |
| `/c/{category}` | Grid of games in one type | Search traffic for types, and internal links |
| `/new` and `/top` | Lists | Internal links and new content signals |
| `/about`, `/privacy`, `/terms` | Static pages | Trust and ad network approval |

### Page rules

- **Static generation.** The build makes all pages as HTML from the `game.json` files. No page needs a server at request time.
- **Text in the HTML.** On mobile, the game text is in an “About” panel that opens from the game name. The text is in the HTML at load, so search engines can read it.
- **Structured data.** Each game page has `VideoGame` and `BreadcrumbList` schema.
- **Share data.** The Open Graph image is the game poster. A shared link shows the game, not a generic logo.
- **Sitemap.** The build writes `sitemap.xml` again at each deploy.

### Traffic plan

- **Search.** Poki and CrazyGames own the head terms. Thumbcade targets the long tail: one page for each game mechanic and each type, and the names of its own games.
- **Score shares.** The Round end screen has a Share button. The message is “I got 42 in {game}. Can you beat me?” with a link to the game page.
- **Short video.** Each game already has a preview loop. The same clips go to TikTok, Reels, and Shorts with the URL on the screen. This channel fits a swipe product better than search does.

## Monetization

Thumbcade starts without ads and adds full-screen ads between games after the traffic is stable. Ads at launch make the site slower and make the first retention data less clear.

| Stage | Revenue source | Where it shows |
| --- | --- | --- |
| Launch | None | Not applicable |
| Stable daily traffic | Interstitial ads through Google H5 Games Ads | Between two games, at the swipe |
| Same stage | Rewarded ads | Round end: “Watch an ad to continue” in games where a continue is logical |
| Same stage | Display ad | Desktop right panel only |
| Later | Sponsored game: a brand pays for a game in the feed, with a “Sponsored” label | One feed slot |

### Google H5 Games Ads

- **Access.** The product is by application. Google says that any publisher that owns an H5 games website can apply, and that approval is not sure ([AdSense H5 Games Ads](https://adsense.google.com/start/h5-games-ads/)).
- **Formats.** Interstitial and rewarded ads, called with the `adBreak()` function of the Ad Placement API.
- **Policy.** Full-screen ads are permitted at natural transitions, which include the change between a games catalog and one game. They are not permitted during continuous play, immediately after a different full-screen ad, or after each user action ([Google publisher policy](https://support.google.com/publisherpolicies/answer/11975916)).

The swipe between two games is a natural transition, so the feed design agrees with this policy.

### Thumbcade ad rules

These limits are Thumbcade decisions. They are more strict than the Google policy.

- No ad before the visitor has played 3 games.
- One interstitial for each 6 games at most, with a minimum of 120 seconds between two ads.
- No ad during a round.
- The feed calls the ad, not the game. The feed sends `pause` to the game before the ad and `resume` after it.
- A rewarded ad shows only after the visitor taps the offer.

### Revenue model

No revenue figure is in this blueprint, because the ad price for this traffic is unknown before a test. The estimate formula is:

```latex
\text{daily revenue} = \text{sessions} \times \frac{\text{games per session}}{6} \times \text{fill rate} \times \frac{\text{eCPM}}{1000}
```

## Analytics and target metrics

Thumbcade measures each card with anonymous events and no visitor identifier on the server. The numbers below are first targets to test. They are not industry data.

| Metric | First target |
| --- | --- |
| Time from page open to a playable game, 4G, 75th percentile | 2 seconds or less |
| Start rate of the first card | 60% or more |
| Games played in a session, median | 6 or more |
| Session time, median | 4 minutes or more |
| Cards skipped in less than 3 seconds | 30% or less |
| Visitors who return the next day | 15% or more |

### Events

| Event | Data |
| --- | --- |
| `impression` | Game, slot number |
| `start` | Game, time from impression |
| `gameover` | Game, round time, score band |
| `replay` | Game |
| `skip` | Game, time on card, card state |
| `next` | Method: bar swipe, button, or key |
| `like` and `share` | Game |
| `ad` | Type, shown or not filled |

### Privacy design

- The browser keeps the history, the likes, and the first-visit date in `localStorage`.
- Each event batch carries a random session value that the browser discards when the tab closes.
- For retention, the browser sends two values with the session: days since first visit, and number of visit days. The server gets cohort data without an identifier.
- The event endpoint is a Cloudflare Worker that writes counts to Workers Analytics Engine.

## Performance budgets

Speed is the product, so each budget is a release condition. A build that exceeds a budget does not ship.

| Item | Budget |
| --- | --- |
| Feed shell: HTML, CSS, and JavaScript, compressed | 60 KB |
| Poster image, AVIF or WebP | 40 KB |
| Preview loop | 300 KB |
| Game bundle, compressed | 500 KB |
| Largest Contentful Paint, 4G, 75th percentile | 1.5 seconds |
| First game playable | 2.0 seconds |
| Swipe to a playable next game | 300 ms |
| Interaction to Next Paint | 200 ms |
| Live game iframes | 3 |
| Frame rate in games and in the swipe animation | 60 frames each second |

### Test devices

- One mid-range Android phone that is 3 years old, with Chrome.
- One small iPhone, with Safari. Safari needs separate tests for audio start, viewport height, and video autoplay.
- One laptop with Chrome, Safari, and Firefox.

Safari on iPhone does not support the Vibration API, so haptic feedback works on Android only.

## Legal and compliance

The launch version collects no personal data, which keeps the legal work small until ads start. This section is not legal advice.

| Topic | At launch | Before ads start |
| --- | --- | --- |
| Privacy policy and terms | Publish the two pages | Update them for ad partners |
| Consent | Not necessary for local scores and likes; confirm for your markets | Visitors in the EEA, the UK, and Switzerland need a consent banner. Confirm the current Google rule for consent platforms |
| Children | Do not design or market the site for children less than 13 years old | Get legal advice on child-directed rules such as COPPA, because mini games attract children |
| Game IP | Original names, art, and sounds only | Same |
| Brand | Do a trademark search for “Thumbcade” | Register the mark if the site grows |
| Assets | Use only fonts, sounds, and libraries with a clear license | Same |
| Submissions | Not applicable | License terms for developers, and a takedown procedure |

### Accessibility

- The Mute control is always visible.
- The feed obeys the “reduce motion” system setting and changes the swipe animation to a fade.
- No game uses color as the only signal.
- On desktop, a visitor can do all feed actions with the keyboard.

## Roadmap

The plan reaches a public launch in 5 weeks and has a gate at the end of each phase. A phase does not start until the gate before it passes.

| Phase | Time | Work | Gate to pass |
| --- | --- | --- | --- |
| 1. Foundation | Week 1 | Repository, SDK, game template, 3 games, feed prototype on a phone | Swipe to a playable next game in 300 ms on the test Android phone |
| 2. Build | Weeks 2 to 4 | Complete feed for mobile and desktop, 30 games, game pages, category pages, analytics | All performance budgets pass, and 30 games pass the contract |
| 3. Soft launch | Week 5 | Small audiences from X, Reddit, and direct shares. Repair what the data shows | On 1,000 sessions: start rate 60% or more, and a median of 6 games or more in a session |
| 4. Growth | Weeks 6 to 12 | 2 new games each week, short video channel, score shares, Home Screen prompt, Product Hunt launch | 1,000 sessions each day for 14 days |
| 5. Revenue | Month 4 and later | Application for H5 Games Ads, rewarded ads, sponsored games, a test of licensed catalogs on game pages, developer submissions | Ad revenue is more than the cost of new games |

**Stop rule.** If the median is less than 3 games in a session after 1,000 sessions, the games are the problem. Stop traffic work and repair the games first.

## Risks and open decisions

Game quality is the risk that can stop the project. The other risks have a known control.

| Risk | Effect | Control |
| --- | --- | --- |
| The games are not fun | Visitors swipe 3 times and leave | The quality gate, the stop rule, and 2 new games each week |
| Feed swipes conflict with game swipes | Visitors lose a round by accident | The gesture rule, and a test with 5 people before launch |
| Search traffic comes slowly | A new domain competes with Poki and CrazyGames | Short video and score shares are the first channels |
| Apps and TikTok Mini Games own the habit | Visitors do not return to a website | Links that open a game in one tap, and the Home Screen prompt |
| Google does not approve the ad application | No interstitial revenue | Sponsored games, and a different ad network for games |
| Safari on iPhone behaves differently | Audio, viewport, or video defects | Safari tests from week 1 |
| A game is too near to a known game | A takedown request | Original names and art, and a check before each release |

### Open decisions

- [ ] Game code: plain Canvas 2D with a small shared helper library, or a game engine. The size budget favors plain Canvas.
- [ ] Who builds the 30 launch games, and who builds 2 games each week after launch.
- [ ] Trademark search for “Thumbcade”.
- [ ] The traffic level that starts the ad application. The proposal is 1,000 sessions each day for 14 days.
- [ ] Global leaderboards with an optional nickname in version 2, or not.

## Sources

- [AdSense H5 Games Ads](https://adsense.google.com/start/h5-games-ads/): eligibility and formats.
- [Google publisher policy for H5 games](https://support.google.com/publisherpolicies/answer/11975916): where full-screen ads are permitted.
- [Playgama comparison of game catalogs](https://playgama.com/blog/business-faqs/how-can-i-add-free-games-to/): embed models and the stated revenue share. This is a vendor page.
