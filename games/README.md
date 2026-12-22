# How to build a Thumbcade game

A game is one folder in `games/`. It has a manifest and one source file:

```
games/tall-order/
  game.json      the manifest
  main.ts        the game
  poster.webp    made by `npm run capture`
  preview.mp4    made by `npm run capture`
  og.jpg         made by `npm run capture`
```

`npm run build:games` turns each folder into one self-contained `index.html`. The feed loads that file in `<iframe sandbox="allow-scripts">`.

Start a new game with `npm run new-game -- my-slug "My Title" arcade`, or copy one of these:

| Game | Shows how to |
| --- | --- |
| `tall-order` | React to a tap, keep a streak, move a camera |
| `loop-snap` | Draw the score yourself, and give a new player a free first try |
| `glow-cave` | Use hold and release, wait for the first touch, scroll a world |

## Rules of the contract

The contract check (`npm run check:contract`) fails the build if a game breaks one of the rules marked with a check mark.

- ✓ **Starts in less than 1 second.** The `ready` message arrives in less than 1000 ms.
- ✓ **Obeys the feed.** `play`, `pause`, `resume`, `restart` and `mute` work. The kit does this for you.
- ✓ **No network.** No requests of any kind. A Content Security Policy blocks them, so a request is an error.
- ✓ **Restarts with no reload.** `start()` resets all state. Keep nothing from the round before.
- ✓ **Size.** 500 KB maximum after compression. A normal game is 7 to 12 KB.
- **Portrait, one thumb.** One pointer. No multi-touch, and no control that needs a keyboard.
- **Not permitted:** ads, links, `localStorage`, cookies, `alert`, and assets loaded from a URL.
- **Original.** A known mechanic is fine. The name, the art and the sounds must be your own.

## Rules of design

These come from the product principles. They are what makes a game worth a swipe.

1. **Ten seconds to understand.** No tutorial text. Set `hint` so a finger shows the control, and make the first seconds safe. `glow-cave` waits for the first touch. `loop-snap` lets the dot pass the gate for free until the first hit.
2. **Rounds of 30 to 90 seconds.** Start easy and raise the speed all the time. A good player must lose in the end.
3. **Each touch gets an answer.** A sound, a burst, a number that pops. Use `g.sfx`, `g.burst`, `g.pop`, `g.shake` and `g.haptic`.
4. **Reward a good touch more than an acceptable one.** Streaks and "perfect" hits are why people play again.
5. **Do not use color as the only signal.** A bad thing has a different shape from a good thing.
6. **Lay out from `g.h`.** The width is always 360. The height is from 480 to 800, by the shape of the screen. Put things at `g.h * 0.6`, not at `384`.
7. **Leave the top 100 units for the score**, unless you draw the score yourself.

## A game in 30 lines

```ts
import { circle, createGame, type Game } from '@thumbcade/kit';

let x = 0;
let speed = 0;

createGame({
  bg: '#10202b',
  hint: 'tap',
  space: true,

  start(g) {
    x = 0;
    speed = 120;
  },

  update(g, dt) {
    x += speed * dt;
    if (x > g.w) g.over();
  },

  draw(g, ctx) {
    ctx.fillStyle = '#10202b';
    ctx.fillRect(0, 0, g.w, g.h);
    circle(ctx, x, g.h / 2, 20, '#ffd23f');
  },

  down(g) {
    x = 0;
    speed += 15;
    g.add(1);
    g.sfx.blip();
  },

  demo(g) {
    if (x > g.w * 0.7) g.press(g.w / 2, g.h / 2);
  },
});
```

## The definition

| Field | Use |
| --- | --- |
| `bg` | Background color. Also fills the space around the play area on a screen with an unusual shape. |
| `hint` | `'tap'`, `'hold'`, `'drag'`, `'swipe'` or `'aim'`. A moving finger that shows until the first touch. |
| `hintAt(g)` | Where the hint shows. The default is the lower middle. |
| `hud` | `false` if you draw the score yourself. |
| `space` | `true` if Space and Enter can act as a touch. Use it only if the position of the touch does not matter. |
| `arrows` | `true` if the arrow keys act as swipes. |
| `start(g)` | Reset everything for a new round. It also runs one time at load, to draw the first frame. |
| `update(g, dt)` | Advance the round. `dt` is in seconds, 0.05 at most. Runs only while the round is live. |
| `draw(g, ctx)` | Draw one frame. Runs after the round ends too, so the last frame stays on the screen. |
| `down`, `move`, `up` | The pointer, in play coordinates. `down` fires at the touch, not at the release. |
| `swipe(g, dir)` | Fires after 22 units of movement. One long drag can fire many times. |
| `cancel(g)` | The touch ended but the finger did not lift: the feed paused the game or the tab went away. Undo what `down` started. A game that aims with a drag needs it, so that a pause does not fire the shot. With no `cancel`, the kit calls `up`. |
| `demo(g, dt)` | The self-playing player for the preview. It is required. See below. |

## The game object

| Member | Use |
| --- | --- |
| `g.w`, `g.h` | Size of the play area. |
| `g.time` | Seconds played in this round. |
| `g.score`, `g.add(n)` | The score. Setting it updates the display and tells the feed. |
| `g.over()` | End the round with the failure effect. `g.over('time')` is the softer ending for a round the clock ended. |
| `g.state` | `'idle'`, `'playing'` or `'over'`. |
| `g.pointer` | `{ x, y, down }`. |
| `g.touched` | True after the first touch of the round. |
| `g.demo` | True in demo mode. |
| `g.rnd()`, `g.range(a, b)`, `g.int(a, b)`, `g.pick(list)`, `g.chance(p)` | Seeded random numbers. Do not use `Math.random`, or the preview changes on each capture. |
| `g.sfx` | Sound. Presets: `tap`, `blip(step)`, `good`, `bad`, `pop`, `coin`, `tick`, `whoosh`, `thud`. Or `tone({ f, to, d, type, v })` and `noise({ d, v, f })`. |
| `g.burst(x, y, color, { n, speed, size, life, grav, square })` | Particles. |
| `g.pop(x, y, text, color, size)` | Text that rises and fades. |
| `g.shake(amount)`, `g.flash(color, alpha)` | Screen effects. |
| `g.haptic(ms)` | Vibration. Android only. |

Drawing helpers from the kit: `text`, `font`, `rrect`, `fillRR`, `circle`, `ring`, `line`, `poly`, `star`, `heart`, `lives`, `bar`, `vgrad`, `hsl`.
Math helpers: `clamp`, `lerp`, `dist`, `approach`, `angleDiff`, `ease`, `TAU`.

## Demo mode

`index.html?demo=1` makes the game play itself. The preview loop and the poster are recordings of this mode, so it decides how the game looks in the feed.

- `demo(g, dt)` runs before `update` on each frame. Act with `g.press(x, y)`, `g.moveTo(x, y)`, `g.release()` and `g.flick(dir)`. These call your `down`, `move`, `up` and `swipe`.
- Play like a good person, not like a machine. Add a small error and a reaction delay. Score points early: the capture records seconds 2 to 6 by default.
- The contract check fails if the demo scores no points in 90 seconds.

## The manifest

```json
{
  "slug": "tall-order",
  "title": "Tall Order",
  "description": "One or two sentences. 220 characters maximum. Shows in search results and the info panel.",
  "howToPlay": "A short paragraph. What to do, how to score, and how the round ends.",
  "category": "reflex",
  "tags": ["timing", "stacking"],
  "input": "tap",
  "version": "1.0.0",
  "poster": "poster.webp",
  "preview": "preview.mp4",
  "added": "2026-12-22",
  "theme": "#171130",
  "accent": "#ffb84d"
}
```

- `category`: `reflex`, `puzzle`, `arcade`, `physics`, `word` or `toys`. The list is in `games/categories.json`.
- `input`: `tap`, `hold`, `drag`, `swipe` or `aim`.
- `theme`: the main background color. The feed shows it before the poster loads.
- `accent`: one bright color from the game, for the game page.
- `arrows`: `true` if the game uses the arrow keys. The feed then keeps J and K for navigation.
- `prior`: 0 to 1. Your estimate of how good the game is. The feed uses it until there is real data. The default is 0.5.
- `capture`: optional. `{ "from": 2, "seed": 7 }` sets the second where the preview recording starts and the random seed.

## Commands

| Command | Use |
| --- | --- |
| `npm run build:games` | Build all games and the catalog. |
| `node tools/build-games.mjs my-slug` | Build one game. |
| `node tools/shot.mjs my-slug 1 5 20 60` | Screenshots of the demo at those seconds, in `tools/.tmp/shots/`. |
| `node tools/shot.mjs my-slug --idle` | The first frame, before play starts. |
| `node tools/check-contract.mjs my-slug` | The contract check for one game. |
| `npm run check:types` | TypeScript check. |
| `npm run capture -- my-slug` | Record the poster, the preview loop and the share image. Commit the three files. |
| `npm run dev` | The site with all games, with a new build on each change. |

To play one game alone, open `apps/web/public/games/my-slug/index.html` in a browser.
