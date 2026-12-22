#!/usr/bin/env node
/**
 * End-to-end test of the built site, in a real browser.
 *
 *   npm run build && npm run test:e2e
 *   npm run test:e2e -- --shots     also save screenshots to tools/.tmp/e2e/
 *
 * It plays through the feed as a phone and as a desktop, and checks the rules
 * of the blueprint: card states, the gesture rule, three live iframes at most,
 * the Back button, local scores, keyboard control, pages, and the events.
 */
import { chromium, devices, webkit } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readCounts } from '../api/_lib/counts.js';
import { buildFeed } from '../api/_lib/scoring.js';
import { FAKE_KEY, fakeTrimStats } from './lib/fake-trimstats.mjs';
import { ROOT } from './lib/games.mjs';
import { serveSite } from './serve.mjs';

const shots = process.argv.includes('--shots');
const shotDir = path.join(ROOT, 'tools/.tmp/e2e');
if (shots) await fs.mkdir(shotDir, { recursive: true });

// A test run never reads the real TrimStats: with no key, feed.json has no scores.
delete process.env.TRIMSTATS_API_KEY;
const server = await serveSite(0);
// `--webkit` runs the same tests in the engine of Safari. Install it one time: npx playwright install webkit
const useWebkit = process.argv.includes('--webkit');
const browser = await (useWebkit ? webkit : chromium).launch();
const PHONE = devices[useWebkit ? 'iPhone 14' : 'Pixel 7'];

// The analytics script comes from another server. Each test browser gets an empty
// script in its place, so a test run sends nothing to the real service. The events
// of the feed then stay in the list that waits for that script, where a test can
// read them.
const ANALYTICS = 'https://collect.trimstats.com/';
const analyticsRequests = [];
const newContext = browser.newContext.bind(browser);
browser.newContext = async (options) => {
  const context = await newContext(options);
  await context.route(ANALYTICS + '**', (route) => {
    analyticsRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/javascript', body: '' });
  });
  return context;
};
/** The events that the page gave to TrimStats, oldest first. */
const sentEvents = (page) =>
  page.evaluate(() => Array.from(window.trimstats?.q ?? [], (call) => ({ command: call[0], name: call[1], props: call[2] ?? {} })));

const results = [];
let current = '';

function check(ok, what, detail = '') {
  results.push({ ok: !!ok, what: `${current}: ${what}`, detail });
  if (!ok) console.log(`  FAIL  ${what}${detail ? `  (${detail})` : ''}`);
}

const shot = async (page, name) => {
  if (shots) await page.screenshot({ path: path.join(shotDir, `${name}.png`) });
};

/**
 * Collects the errors of a page. One message is not an error of the site: in
 * WebKit, Playwright adds an empty style sheet to each frame for a screenshot,
 * and the Content Security Policy of a game refuses it, which is correct.
 */
function watchErrors(page) {
  const errors = [];
  const fromScreenshot = (text) => shots && useWebkit && text.startsWith('Refused to apply a stylesheet');
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !fromScreenshot(m.text()) && errors.push(m.text()));
  return errors;
}

const appState = (page) => page.evaluate(() => document.getElementById('app').dataset.state);
const activeSlug = (page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('.card')];
    return cards.find((c) => !c.inert)?.dataset.slug ?? null;
  });
const waitState = (page, state, timeout = 4000) =>
  page
    .waitForFunction((s) => document.getElementById('app').dataset.state === s, state, { timeout })
    .then(() => true)
    .catch(() => false);
const settle = (page) => page.waitForTimeout(420);
/** The iframe of the card on the screen. */
const activeFrame = async (page) => {
  const handle = await page.evaluateHandle(() => [...document.querySelectorAll('.card')].find((c) => !c.inert).querySelector('iframe'));
  return handle.asElement().contentFrame();
};
/** Ends the round of the game on the screen, as if the player lost. */
const endRound = async (page) => {
  const frame = await activeFrame(page);
  // The feed shows "playing" a moment before the game gets the message. Wait for the game.
  await frame.waitForFunction(() => window.__tc.state() === 'playing', null, { timeout: 4000 });
  await frame.evaluate(() => window.__tc.end());
};

async function swipe(page, from, to) {
  const steps = 6;
  if (useWebkit) {
    // No real touch gestures here: send the pointer events that a finger would make.
    await page.evaluate(
      async ({ from, to, steps }) => {
        const fire = (target, type, x, y) =>
          target.dispatchEvent(
            new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0 }),
          );
        const target = document.elementFromPoint(from.x, from.y);
        fire(target, 'pointerdown', from.x, from.y);
        for (let i = 1; i <= steps; i++) {
          fire(target, 'pointermove', from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps);
          await new Promise((r) => setTimeout(r, 12));
        }
        fire(target, 'pointerup', to.x, to.y);
      },
      { from, to, steps },
    );
    return;
  }
  const client = await page.context().newCDPSession(page);
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await page.waitForTimeout(12);
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

// ------------------------------------------------------------------ phone

async function phone() {
  current = 'phone';
  console.log('Phone');
  const context = await browser.newContext({ ...PHONE });
  const page = await context.newPage();
  const errors = watchErrors(page);

  const t0 = Date.now();
  await page.goto(server.origin + '/');
  check(await waitState(page, 'preview'), 'the first card reaches the preview state');
  const playable = Date.now() - t0;
  check(playable < 2000, 'the first game is playable in less than 2 seconds', `${playable} ms`);
  const first = await activeSlug(page);
  check(!!first, 'the first card has a game');
  check((await page.title()).includes('Thumbcade'), 'the page has a title');
  check(page.url() === server.origin + '/', 'the address stays "/" on the first card');
  await page.waitForTimeout(500);
  await shot(page, 'phone-1-preview');

  const size = page.viewportSize();
  const mid = { x: size.width / 2, y: size.height * 0.45 };
  const barY = size.height - 28;

  // Preview: one tap anywhere starts play.
  await page.touchscreen.tap(mid.x, mid.y);
  check(await waitState(page, 'playing'), 'one tap starts play');
  check(await page.evaluate(() => getComputedStyle(document.getElementById('top')).visibility === 'hidden'), 'the top overlay hides during play');
  await page.waitForTimeout(700);
  await shot(page, 'phone-2-playing');

  // The gesture rule: during play the stage belongs to the game. A swipe on it must not move the feed.
  await swipe(page, { x: mid.x, y: size.height * 0.6 }, { x: mid.x, y: size.height * 0.2 });
  await settle(page);
  check((await activeSlug(page)) === first, 'a swipe on the stage during play does not change the game');

  // Round end.
  if ((await appState(page)) !== 'playing') await page.touchscreen.tap(mid.x, mid.y);
  await waitState(page, 'playing');
  await endRound(page);
  check(await waitState(page, 'over'), 'the end of a round shows the round-end card');
  check(await page.locator('#hint .h-touch').isVisible(), 'the first-visit hint shows the swipe on a phone');
  await page.waitForTimeout(600);
  await shot(page, 'phone-3-over');
  const best = await page.evaluate((slug) => JSON.parse(localStorage.getItem('tc:v1')).best[slug], first);
  const shownScore = await page.evaluate(() => [...document.querySelectorAll('.card')].find((c) => !c.inert).querySelector('.r-score').textContent);
  check(/^\d+$/.test(shownScore), 'the round-end card shows the score', shownScore);
  check(best === undefined || typeof best === 'number', 'the best score is kept in local storage');

  // Play again.
  await page.locator('.card:not([inert]) [data-act=again]').tap();
  check(await waitState(page, 'playing'), '"Play again" starts a new round');

  // Next button on the bar: always moves on, even during play.
  const historyBefore = await page.evaluate(() => history.length);
  await page.locator('#b-next').tap();
  await settle(page);
  const second = await activeSlug(page);
  check(second && second !== first, 'the Next button moves to a different game during play');
  check(page.url() === `${server.origin}/g/${second}`, 'the address changes to the game page', page.url());
  check((await page.evaluate(() => history.length)) === historyBefore, 'the feed does not add history entries');
  check(await waitState(page, 'preview'), 'the next game is ready when it arrives');

  // Swipe up on the bar.
  await page.touchscreen.tap(mid.x, mid.y);
  await waitState(page, 'playing');
  await swipe(page, { x: size.width * 0.3, y: barY }, { x: size.width * 0.3, y: barY - 260 });
  await settle(page);
  const third = await activeSlug(page);
  check(third && third !== second, 'a swipe up on the bar moves to the next game during play');
  check((await page.locator('iframe.game').count()) <= 3, 'three live game iframes at most', String(await page.locator('iframe.game').count()));

  // Different types back to back are not permitted.
  const cats = await page.evaluate(() => {
    const data = JSON.parse(document.getElementById('tc-data').textContent);
    return Object.fromEntries(data.games.map((g) => [g.slug, g.category]));
  });
  check(cats[first] !== cats[second] && cats[second] !== cats[third], 'two games of the same type do not come one after the other', `${cats[first]}, ${cats[second]}, ${cats[third]}`);

  // Swipe down on a preview card goes back, and that game waits where it stopped.
  await swipe(page, { x: mid.x, y: size.height * 0.3 }, { x: mid.x, y: size.height * 0.7 });
  await settle(page);
  check((await activeSlug(page)) === second, 'a swipe down goes to the game before');
  check((await appState(page)) === 'paused', 'a game left during a round waits as paused');
  await shot(page, 'phone-4-paused');
  await page.touchscreen.tap(mid.x, mid.y);
  check(await waitState(page, 'playing'), 'a tap continues the paused round');
  await endRound(page);
  check(await waitState(page, 'over'), 'the continued round ends');
  // The first-visit hint shows one time, at the first round end.
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('tc:v1')).hint === true), 'the swipe hint was shown on the first visit');

  // Swipe up anywhere on the round-end card.
  await swipe(page, { x: mid.x, y: size.height * 0.7 }, { x: mid.x, y: size.height * 0.3 });
  await settle(page);
  check((await activeSlug(page)) === third, 'a swipe up anywhere on the round-end card moves on');

  // Like, and the liked list in the menu.
  await page.locator('#b-like').tap();
  check((await page.locator('#b-like').getAttribute('aria-pressed')) === 'true', 'Like turns on');
  await page.locator('#menu-btn').tap();
  await page.waitForTimeout(350);
  check(await page.locator('#menu.open').count(), 'the menu opens');
  check((await page.locator('#liked .mini').count()) === 1, 'the liked game is in the menu');
  await shot(page, 'phone-5-menu');
  await page.locator('#menu [data-close]').tap();
  await page.waitForTimeout(300);

  // About sheet: the game text.
  await page.locator('#b-name').tap();
  await page.waitForTimeout(350);
  check(await page.locator('#info.open').count(), 'the game name opens the About sheet');
  check((await page.locator('#info-body .g-title').textContent()).length > 0, 'the About sheet has the game name');
  await shot(page, 'phone-6-about');
  await page.locator('#info [data-close]').tap();
  await page.waitForTimeout(300);

  // Mute stays for all games.
  await page.locator('#b-mute').tap();
  check((await page.locator('#b-mute').getAttribute('aria-pressed')) === 'true', 'Mute turns on');
  // Local storage is written a moment after a change, not on each one.
  await page.waitForTimeout(400);
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('tc:v1')).muted === true), 'Mute is kept in local storage');

  // Each event goes to TrimStats as a custom event: a name and a few properties.
  const events = await sentEvents(page);
  check(events.length > 0 && events.every((e) => e.command === 'event' && typeof e.name === 'string'), 'the feed gives its events to TrimStats', `${events.length} events`);
  const names = new Set(events.map((e) => e.name));
  check(['impression', 'start', 'gameover', 'replay', 'skip', 'next', 'like'].every((n) => names.has(n)), 'the events have the names of the blueprint', [...names].join(', '));
  const known = /^(game|slot|nth|wait|score_band|lasted_\d+s|state|on_card|fast_game|method|kind|result|minute|days_since_first|visit_days)$/;
  const other = events.flatMap((e) => Object.keys(e.props).filter((k) => !known.test(k)));
  check(other.length === 0, 'an event carries a game, a state or a range, and no ID', other.join());
  const sessions = events.filter((e) => e.name === 'session');
  check(sessions.length === 1 && sessions[0].props.days_since_first === '0' && sessions[0].props.visit_days === '1', 'one event marks the start of the visit', JSON.stringify(sessions));
  const firstStart = events.find((e) => e.name === 'start');
  check(firstStart?.props.slot === 1 && firstStart.props.nth === 1 && events.find((e) => e.name === 'impression')?.props.slot === 1, 'the first impression and the first start carry slot 1', JSON.stringify(firstStart));
  const over = events.find((e) => e.name === 'gameover');
  check(over && Number.isInteger(over.props.score_band) && !('score' in over.props), 'a score leaves as a range, not as a number', JSON.stringify(over));

  // The same events, counted the way TrimStats counts them, give feed.json its scores.
  {
    const trimstats = fakeTrimStats(events);
    const { games } = await readCounts({ key: FAKE_KEY, site: '00000000-0000-0000-0000-000000000000' }, [first, second, third]);
    trimstats.restore();
    const { feed } = buildFeed(games, {}, () => 0.5);
    check(games[first].imp === 1 && games[first].start === 1 && games[first].over === 1 && games[first].replay === 1, 'the counts of the first game come from its events', JSON.stringify(games[first]));
    check(games[second].start === 1 && games[second].over === 1 && games[third].like === 1, 'the counts of the other games come from their events', `${JSON.stringify(games[second])} ${JSON.stringify(games[third])}`);
    check(feed.games[first].plays === 2 && feed.games[third].plays === 0, 'the scores count the plays of each game', JSON.stringify(feed.games));
  }

  // A reload opens the game of the address, and the liked game and best score are still there.
  await page.reload();
  await waitState(page, 'preview');
  check((await activeSlug(page)) === third, 'a reload opens the game in the address');
  check((await page.locator('#b-like').getAttribute('aria-pressed')) === 'true', 'the like is still there after a reload');

  check(errors.length === 0, 'no errors in the console', errors.slice(0, 3).join(' | '));
  await context.close();
}

// ------------------------------------------------------------------ reduced motion

async function reducedMotion() {
  current = 'reduce motion';
  console.log('Reduce motion');
  const context = await browser.newContext({ ...PHONE, reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto(server.origin + '/');
  await waitState(page, 'preview');
  const first = await activeSlug(page);
  await page.locator('#b-next').tap();
  await settle(page);
  check((await activeSlug(page)) !== first, 'the feed moves');
  const transforms = await page.evaluate(() => [...document.querySelectorAll('.card')].map((c) => c.style.transform));
  check(transforms.every((t) => t === 'none'), 'cards fade and do not slide', transforms.join(' '));
  await context.close();
}

// ------------------------------------------------------------------ rules that need a special visitor

async function special() {
  current = 'special cases';
  console.log('Special cases');

  // Data Saver: posters only, no preview video.
  {
    const context = await browser.newContext({ ...PHONE });
    const page = await context.newPage();
    await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g' } }));
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    await page.waitForTimeout(900);
    check((await page.locator('video').count()) === 0, 'with Data Saver on, the feed loads no preview video');
    check((await page.locator('.card:not([inert]) img.poster').count()) === 1, 'with Data Saver on, the card shows its poster');
    await page.touchscreen.tap(200, 400);
    check(await waitState(page, 'playing'), 'with Data Saver on, a tap still starts play');
    await context.close();
  }

  // Without Data Saver the preview loop plays, muted.
  {
    const context = await browser.newContext({ ...PHONE });
    const page = await context.newPage();
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    const playing = await page
      .waitForFunction(() => {
        const v = document.querySelector('.card:not([inert]) video');
        return v && !v.paused && v.muted && v.currentTime > 0;
      }, null, { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    check(playing, 'the preview loop of the first card plays with no sound');

    // A phone on its side: a message covers the feed, and the round waits.
    await page.touchscreen.tap(200, 400);
    await waitState(page, 'playing');
    await page.setViewportSize({ width: 800, height: 380 });
    await page.waitForTimeout(300);
    check(await page.locator('#rotate').isVisible(), 'a phone on its side shows the "turn your phone" message');
    check((await appState(page)) === 'paused', 'the round waits while the phone is on its side');
    await page.setViewportSize(PHONE.viewport);
    await page.waitForTimeout(200);
    check(!(await page.locator('#rotate').isVisible()), 'the message goes away when the phone is upright again');

    // A hidden tab pauses the round.
    await page.touchscreen.tap(200, 400);
    await waitState(page, 'playing');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    check(await waitState(page, 'paused'), 'the round waits while the tab is hidden');

    // "Add to Home Screen" comes after 5 games, one time.
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      const offer = new Event('beforeinstallprompt');
      offer.prompt = () => {
        window.__installAsked = true;
        return Promise.resolve();
      };
      window.dispatchEvent(offer);
    });
    check(!(await page.locator('#prompt').isVisible()), 'no install prompt before 5 games');
    for (let i = 0; i < 6; i++) {
      const state = await appState(page);
      if (state === 'over') await page.locator('.card:not([inert]) [data-act=again]').tap();
      else await page.touchscreen.tap(200, 400);
      await waitState(page, 'playing');
      await endRound(page);
      await waitState(page, 'over');
      await page.waitForTimeout(520);
    }
    check(await page.locator('#prompt').isVisible(), 'the install prompt shows after 5 games');
    await shot(page, 'phone-7-install');
    await page.locator('#prompt [data-install]').tap();
    check(!(await page.locator('#prompt').isVisible()), 'the install prompt closes');
    check(await page.evaluate(() => window.__installAsked === true), 'the Add button asks the browser to install the site');
    check(await page.evaluate(() => JSON.parse(localStorage.getItem('tc:v1')).a2hs === true), 'the install prompt does not show a second time');

    // "Next button on the left" moves the button.
    const before = (await page.locator('#b-next').boundingBox()).x;
    await page.locator('#menu-btn').tap();
    await page.locator('label.switch:has(#set-left)').tap();
    await page.locator('#menu [data-close]').tap();
    await page.waitForTimeout(350);
    const after = (await page.locator('#b-next').boundingBox()).x;
    check(before > 150 && after < 60, 'the setting moves the Next button to the left', `${Math.round(before)} to ${Math.round(after)}`);
    await shot(page, 'phone-8-next-left');
    await context.close();
  }

  // Session time: the tab reports one time when it passes a minute mark, with no ID.
  {
    const context = await browser.newContext({ ...PHONE });
    const page = await context.newPage();
    await page.clock.install();
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    await page.clock.runFor(130_000);
    await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await page.clock.runFor(500);
    const marks = (await sentEvents(page)).filter((e) => e.name === 'time').map((e) => e.props.minute);
    check(marks.join() === '1,2', 'the tab reports each minute mark of the session one time', marks.join());
    await context.close();
  }

  // Feed order: the best game first, and a game skipped in less than 3 seconds stays away.
  {
    const context = await browser.newContext({ ...PHONE });
    const page = await context.newPage();
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    const games = await page.evaluate(() => JSON.parse(document.getElementById('tc-data').textContent).games);
    const best = [...games].sort((a, b) => b.prior - a.prior)[0].slug;
    const first = await activeSlug(page);
    check(first === best, 'a new visitor gets the game with the best start rate first', `${first}, and the best is ${best}`);
    await page.locator('#b-next').tap();
    await settle(page);
    await page.waitForTimeout(400);
    check(await page.evaluate((slug) => typeof JSON.parse(localStorage.getItem('tc:v1')).skipped[slug] === 'number', first), 'a game left in less than 3 seconds is marked as skipped');
    // Stay on the second game for more than 3 seconds, so it is not a skip.
    const second = await activeSlug(page);
    await page.waitForTimeout(3100);
    await page.locator('#b-next').tap();
    await settle(page);
    await page.waitForTimeout(400);
    check(await page.evaluate((slug) => JSON.parse(localStorage.getItem('tc:v1')).skipped[slug] === undefined, second), 'a game left after 3 seconds is not marked as skipped');
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    const seen = [await activeSlug(page)];
    for (let i = 0; i < Math.min(6, games.length - 3); i++) {
      await page.waitForTimeout(3050);
      await page.locator('#b-next').tap();
      await settle(page);
      seen.push(await activeSlug(page));
    }
    check(!seen.includes(first), 'a skipped game does not come back in the next visit', seen.join(', '));
    check(new Set(seen).size === seen.length, 'the feed does not repeat a game while others are left', seen.join(', '));
    // A direct link still opens a skipped game.
    await page.goto(`${server.origin}/g/${first}`);
    await waitState(page, 'preview');
    check((await activeSlug(page)) === first, 'the page of a skipped game still opens that game');
    await context.close();
  }

  // A second visit does not start with the same game, and a game that failed the quality gate is not in the feed.
  {
    const context = await browser.newContext({ ...PHONE });
    const page = await context.newPage();
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    const games = await page.evaluate(() => JSON.parse(document.getElementById('tc-data').textContent).games);
    const byPrior = [...games].sort((a, b) => b.prior - a.prior).map((g) => g.slug);
    const firstVisit = await activeSlug(page);
    await page.waitForTimeout(3100);
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    const secondVisit = await activeSlug(page);
    check(secondVisit !== firstVisit && byPrior.slice(0, 3).includes(secondVisit), 'a second visit starts with a different one of the three best games', `${firstVisit}, then ${secondVisit}`);

    // Scores in the cache say that the best game failed the gate.
    const failed = byPrior[0];
    await page.evaluate(
      ({ games, failed }) => {
        const data = { generatedAt: new Date().toISOString(), games: {} };
        for (const g of games) data.games[g.slug] = { score: g.prior, startRate: g.prior, plays: 900 };
        data.games[failed].out = true;
        localStorage.setItem('tc:feed', JSON.stringify({ t: Date.now(), data }));
        const state = JSON.parse(localStorage.getItem('tc:v1'));
        state.seen = [];
        localStorage.setItem('tc:v1', JSON.stringify(state));
      },
      { games, failed },
    );
    await page.goto(server.origin + '/');
    await waitState(page, 'preview');
    const seen = [await activeSlug(page)];
    for (let i = 0; i < games.length; i++) {
      await page.waitForTimeout(3050);
      await page.locator('#b-next').tap();
      await settle(page);
      seen.push(await activeSlug(page));
    }
    check(!seen.includes(failed), 'a game that failed the quality gate is not in the feed', seen.join(', '));
    await page.goto(`${server.origin}/g/${failed}`);
    await waitState(page, 'preview');
    check((await activeSlug(page)) === failed, 'a game that failed the quality gate keeps its page');
    await context.close();
  }

  // A game that uses the arrow keys keeps them during a round.
  {
    const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
    const page = await context.newPage();
    const data = await (await context.request.get(server.origin + '/')).text();
    const games = JSON.parse(/<script type="application\/json" id="tc-data">(.*?)<\/script>/s.exec(data)[1]).games;
    const arrows = games.find((g) => g.arrows);
    if (!arrows) {
      check(true, 'no game uses the arrow keys');
    } else {
      await page.goto(`${server.origin}/g/${arrows.slug}`);
      await waitState(page, 'preview');
      await page.keyboard.press('Space');
      await waitState(page, 'playing');
      await (await activeFrame(page)).waitForFunction(() => window.__tc.state() === 'playing');
      for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) await page.keyboard.press(key);
      await settle(page);
      check((await activeSlug(page)) === arrows.slug, `the arrow keys stay with ${arrows.title} during a round`);
      // The same with the focus on the page and not on the game.
      await page.evaluate(() => document.getElementById('b-like').focus());
      await page.keyboard.press('ArrowDown');
      await settle(page);
      check((await activeSlug(page)) === arrows.slug, 'the arrow keys stay with the game when the page has the focus');
      await page.keyboard.press('j');
      await settle(page);
      check((await activeSlug(page)) !== arrows.slug, 'J still moves to the next game');
    }
    await context.close();
  }
}

// ------------------------------------------------------------------ desktop

async function desktop() {
  current = 'desktop';
  console.log('Desktop');
  const context = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await context.newPage();
  const errors = watchErrors(page);

  const data = await (await context.request.get(`${server.origin}/sitemap.xml`)).text();
  const slug = /\/g\/([a-z0-9-]+)</.exec(data)?.[1];
  await page.goto(`${server.origin}/g/${slug}`);
  check(await waitState(page, 'preview'), 'the game page reaches the preview state');
  check((await activeSlug(page)) === slug, 'a game page opens the feed with that game in slot 1');
  check((await page.locator('h1.g-title').count()) === 1, 'the game page has one h1 with the game name');
  const ld = await page.locator('script[type="application/ld+json"]').allTextContents();
  const types = ld.map((t) => JSON.parse(t)['@type']);
  check(types.includes('VideoGame') && types.includes('BreadcrumbList'), 'the game page has VideoGame and BreadcrumbList data', types.join(', '));
  check(await page.locator('#menu').isVisible(), 'the left panel shows');
  check(await page.locator('#info').isVisible(), 'the right panel shows');
  const box = await page.locator('#phone').boundingBox();
  check(box.width <= 480 && Math.abs(box.x + box.width / 2 - (240 + (1360 - 240 - 320) / 2)) < 2, 'the stage is 480 px wide at most and in the middle', `${Math.round(box.width)} px`);
  await page.waitForTimeout(500);
  await shot(page, 'desktop-1-preview');

  // Keyboard: Space starts.
  await page.keyboard.press('Space');
  check(await waitState(page, 'playing'), 'Space starts a round');
  await page.waitForTimeout(300);
  // The game has the focus now. J must still reach the feed.
  await page.keyboard.press('j');
  await settle(page);
  const second = await activeSlug(page);
  check(second !== slug, 'J moves to the next game while a game has the focus');
  await page.keyboard.press('k');
  await settle(page);
  check((await activeSlug(page)) === slug, 'K moves to the game before');
  await page.keyboard.press('ArrowDown');
  await settle(page);
  check((await activeSlug(page)) === second, 'Arrow Down moves to the next game');
  await page.keyboard.press('m');
  check((await page.locator('#b-mute').getAttribute('aria-pressed')) === 'true', 'M turns the sound off');

  // Click starts, and Space or Enter on the round-end card plays again.
  await page.locator('.card:not([inert]) .veil').click({ position: { x: 100, y: 200 } });
  check(await waitState(page, 'playing'), 'a click starts a round');
  await endRound(page);
  check(await waitState(page, 'over'), 'the end of a round shows the round-end card');
  check(await page.locator('#hint .h-keys').isVisible(), 'the first-visit hint names the keys, because a mouse cannot swipe');
  await page.waitForTimeout(700);
  await shot(page, 'desktop-2-over');
  await page.keyboard.press('Enter');
  check(await waitState(page, 'playing'), 'Enter on the round-end card plays again');
  await endRound(page);
  check(await waitState(page, 'over'), 'the second round ends too');
  await page.waitForTimeout(600);
  await page.keyboard.press('Space');
  check(await waitState(page, 'playing'), 'Space on the round-end card plays again');
  await endRound(page);
  await waitState(page, 'over');
  await page.waitForTimeout(600);

  // Mouse wheel next to the stage moves the feed. Over a panel it scrolls the panel.
  const before = await activeSlug(page);
  await page.mouse.move(box.x - 60, 420);
  await page.mouse.wheel(0, 240);
  await settle(page);
  const afterWheel = await activeSlug(page);
  check(afterWheel !== before, 'the mouse wheel next to the stage moves the feed');
  await page.waitForTimeout(300);
  await page.mouse.move(120, 700);
  await page.mouse.wheel(0, 240);
  await settle(page);
  check((await activeSlug(page)) === afterWheel, 'the mouse wheel over a panel does not move the feed');
  // On the stage it moves the feed too, because this card is not in play.
  await page.waitForTimeout(300);
  await page.mouse.move(box.x + box.width / 2, 400);
  await page.mouse.wheel(0, 240);
  await settle(page);
  check((await activeSlug(page)) !== afterWheel, 'the mouse wheel on a card that is not in play moves the feed');

  // Arrows at the edge of the stage.
  const here = await activeSlug(page);
  await page.locator('#a-prev').click();
  await settle(page);
  check((await activeSlug(page)) !== here, 'the Previous arrow works');

  // Search and jump.
  await page.locator('#search').fill('a');
  const found = page.locator('#results .mini').first();
  check(await found.count(), 'the search finds games');
  const target = await found.getAttribute('data-jump');
  await found.click();
  await settle(page);
  check((await activeSlug(page)) === target || target === here, 'a search result opens that game in the feed');

  check(errors.length === 0, 'no errors in the console', errors.slice(0, 3).join(' | '));
  await context.close();
}

// ------------------------------------------------------------------ pages and endpoints

async function pages() {
  current = 'pages';
  console.log('Pages and endpoints');
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  const request = context.request;
  const get = (p) => request.get(server.origin + p);

  const sitemap = await (await get('/sitemap.xml')).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  check(urls.length > 10, 'the sitemap lists the pages', `${urls.length} addresses`);
  let bad = 0;
  let noAnalytics = 0;
  for (const u of urls) {
    const r = await get(u);
    const html = await r.text();
    const tags = html.match(/<script[^>]+src="https:\/\/collect\.trimstats\.com\/t\.js"[^>]*>/g) ?? [];
    if (tags.length !== 1 || !/\sdefer[\s>]/.test(tags[0]) || !/data-site="pk_[a-z0-9_]+"/.test(tags[0])) {
      noAnalytics++;
      console.log(`        ${u}: ${tags.length} analytics tags`);
    }
    if (r.status() !== 200 || !/<title>[^<]+<\/title>/.test(html) || !/<meta name="description" content="[^"]{20,}"/.test(html) || !/<link rel="canonical"/.test(html)) {
      bad++;
      console.log(`        ${u}: status ${r.status()}`);
    }
  }
  check(bad === 0, 'each page in the sitemap answers 200 and has a title, a description and a canonical link');
  check(noAnalytics === 0, 'each page in the sitemap has the analytics script one time, with defer and the site key');
  const gameDoc = await (await get('/games/tall-order/index.html')).text();
  check(!gameDoc.includes('trimstats'), 'a game document has no analytics script');

  const robots = await (await get('/robots.txt')).text();
  check(robots.includes('Sitemap:'), 'robots.txt names the sitemap');
  const manifest = await (await get('/manifest.webmanifest')).json();
  check(manifest.display === 'standalone' && manifest.icons.length >= 2, 'the web app manifest is complete');
  for (const icon of manifest.icons) check((await get(icon.src)).status() === 200, `the icon ${icon.src} exists`);
  check((await get('/sw.js')).status() === 200, 'the service worker file exists');
  check((await get('/no-such-page')).status() === 404, 'an unknown address answers 404');

  const feed = await get('/feed.json');
  check(feed.status() === 200 && typeof (await feed.json()).games === 'object', '/feed.json answers with scores');

  // A list page in a browser.
  const page = await context.newPage();
  const cat = urls.find((u) => u.startsWith('/c/'));
  await page.goto(server.origin + cat);
  check((await page.locator('.grid .tile').count()) > 0, 'a category page shows a grid of games');
  await shot(page, 'page-category');
  await page.goto(server.origin + '/top');
  await shot(page, 'page-top');
  const href = await page.locator('.grid .tile').first().getAttribute('href');
  check(/^\/g\//.test(href), 'a tile links to a game page');
  check(
    analyticsRequests.length > 0 && analyticsRequests.every((u) => u === ANALYTICS + 't.js'),
    'the browser asks for the analytics script, and the tests send nothing to the real service',
    `${analyticsRequests.length} requests`,
  );
  await context.close();
}

try {
  await phone();
  await reducedMotion();
  await special();
  await desktop();
  await pages();
} catch (err) {
  current = 'test run';
  check(false, 'the test run did not crash', err.stack ?? String(err));
}

await browser.close();
await server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed.`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL  ${f.what}${f.detail ? `\n        ${f.detail}` : ''}`);
  process.exit(1);
}
