// The native Telegram UI is simulated. Authentication, cookies, HTTP writes and reads use the real Go service.
import assert from 'node:assert/strict';
import { checkMobileNavigation, saveMiniHabit } from './telegram-navigation-check.mjs';
import { checkSurfaceParity } from './surface-parity-check.mjs';
import { checkMeetingsLaunch, checkSDKRecovery, signedLaunchData } from './telegram-sdk-check.mjs';
import { checkMiniFiles } from './telegram-files-check.mjs';
import { checkMiniTraining } from './telegram-training-check.mjs';
import { checkSignedMeetings } from './telegram-meetings-check.mjs';
import { checkInlinePlayback, inspectCheckpoints, openExerciseGIF } from './exercise-media-check.mjs';
import { EXERCISES } from '../frontend/static/exercises-data.js';
import { checkReopenedGroceries, checkSeparateGroceries, saveMiniGroceries } from './telegram-grocery-check.mjs';
import { breakfastID, changeBreakfastFavorite, expectFavoritesEmpty, showFavoriteBreakfast } from './recipe-favorites-check.mjs';
import { randomInt } from 'node:crypto';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.RHYTHM_URL;
assert.equal(new URL(base).hostname, '127.0.0.1');
const token = process.env.RHYTHM_QA_TELEGRAM_SIGNING_KEY;
assert.ok(token?.startsWith('qa-only-'), 'A disposable QA signing key is required.');
const output = resolve(process.env.RHYTHM_EVIDENCE_DIR);
await mkdir(output, {recursive:true});
const user = randomInt(100_000_000, 900_000_000);

const initData = userID => signedLaunchData(token, userID);

// Telegram 6.8 rejects an arbitrary header color. Telegram 8 additionally exposes
// native insets. Fail as those clients would if the integration uses the wrong method.
function host({data, version}) {
  let back;
  const events = new Map();
  const atLeast = wanted => {
    const [major, minor] = version.split('.').map(Number), [a, b] = wanted.split('.').map(Number);
    return major > a || (major === a && minor >= b);
  };
  const app = {
    initData:data, platform:'ios', colorScheme:'light', isVersionAtLeast:atLeast,
    onEvent(name, fn) { events.set(name, fn); }, expand() {}, ready() {},
    setHeaderColor(color) {
      if (!atLeast('6.9') && color !== 'bg_color' && color !== 'secondary_bg_color') throw Error('Unsupported legacy header color');
    },
    setBackgroundColor() {}, setBottomBarColor() {}, HapticFeedback:{notificationOccurred() {}},
    BackButton:{
      isVisible:false, onClick(fn) { back = fn; }, show() { this.isVisible = true; }, hide() { this.isVisible = false; },
    },
  };
  window.Telegram = {WebApp:app};
  window.qaHost = {
    back:() => back(),
    dark:() => { app.colorScheme = 'dark'; events.get('themeChanged')(); },
  };
}

const browser = await chromium.launch({channel:'chrome', headless:true});
const errors = [], checks = [];
async function openMini(data, version, section = 'overview') {
  const ctx = await browser.newContext({viewport:{width:390, height:844}, locale:'ru-RU', reducedMotion:'reduce'});
  await ctx.addInitScript(host, {data, version});
  const page = await ctx.newPage();
  page.on('pageerror', error => errors.push(error.name));
  const auth = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/telegram');
  const launchParams = new URLSearchParams({tgWebAppPlatform:'ios', tgWebAppVersion:version, tgWebAppData:data});
  await page.goto(base + '/mini#' + (section ? section + '?' : '') + launchParams);
  const response = await auth;
  return {ctx, page, response};
}
const state = async ctx => {
  const response = await ctx.request.get(base + '/api/state');
  assert.equal(response.status(), 200);
  return response.json();
};
const check = title => { checks.push(title); console.log('PASS ' + title); };
try {
  const meetings = await openMini(signedLaunchData(token, user, 'meetings'), '8.0', '');
  try {
    assert.equal(meetings.response.status(), 200);
    await checkMeetingsLaunch(meetings.page, () => meetings.page.evaluate(() => window.qaHost.back()));
    check('Signed startapp=meetings opens My Meetings and native Back returns to Today');
  } finally { await meetings.ctx.close(); }

  const first = await openMini(initData(user), '6.8');
  assert.equal(first.response.status(), 200);
  const page = first.page;
  await page.getByRole('button', {name:'Создать мой план', exact:true}).click();
  const name = page.getByLabel('Как к вам обращаться?');
  await name.fill('QA Telegram');
  await name.focus();
  await page.evaluate(() => window.qaHost.dark());
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.equal(await name.inputValue(), 'QA Telegram');
  assert.equal(await name.evaluate(e => e === document.activeElement), true);
  assert.equal(await page.evaluate(() => window.Telegram.WebApp.BackButton.isVisible), true);
  await page.evaluate(() => window.qaHost.back());
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.waitForFunction(() => !window.Telegram.WebApp.BackButton.isVisible);
  check('Telegram 6.8 authenticates and a theme change keeps the open form and focus; native Back dismisses it');
  await page.getByRole('button', {name:'Создать мой план', exact:true}).click();
  await name.fill('QA Telegram');
  await page.locator('#profile-form button[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  await page.getByRole('button', {name:'Отметить день', exact:true}).click();
  await page.getByLabel('Сколько часов вы спали?').fill('7.5');
  await page.locator('#entry-form button[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
  const saved = await state(first.ctx);
  assert.equal(saved.identity, 'telegram');
  assert.equal(saved.profile.name, 'QA Telegram');
  assert.equal(saved.entries.length, 1);
  assert.equal(saved.entries[0].sleep, 7.5);
  check('Telegram user creates a plan and saves a wellbeing entry through the mobile forms');
  await page.locator('.mobile-nav a[href="#week"]').click();
  await page.locator('.mobile-nav a[href="#journal"]').click();
  await page.waitForFunction(() => document.title.startsWith('Мой дневник'));
  await page.evaluate(() => window.qaHost.back());
  await page.waitForFunction(() => location.hash === '#week');
  await page.waitForFunction(() => document.title.startsWith('План недели'));
  check('Native Back returns from the journal to the previously opened week');
  await checkMiniTraining(page, saved.today, output);
  await saveMiniGroceries(page, output);
  await checkMiniFiles(page);
  check('Mini App prepares CSV for an explicit OS share, handles cancellation, exports private JSON locally and writes an ICS file');
  await saveMiniHabit(page, saved.today);
  const withWorkouts = await state(first.ctx);
  assert.deepEqual(withWorkouts.habits[0].dates, [saved.today]);
  assert.deepEqual(withWorkouts.favoriteRecipeIds, [breakfastID]);
  assert.equal(withWorkouts.mealSelections[0].recipeId, breakfastID);
  assert.deepEqual(withWorkouts.mealSelections[0].purchasedIngredients, ['Ягоды']);
  check('A Telegram shopper saves a breakfast, checks berries and filters the list to products still needed');
  assert.equal(withWorkouts.workouts.length, 2);
  check('Signed Mini App imports workouts, shows equal lifetime records and opens their source in the same mobile route');
  await first.ctx.close();

  const exercises = await openMini(initData(user), '8.0', 'exercises');
  try {
    assert.equal(exercises.response.status(), 200);
    const screen = exercises.page;
    const openSquat = screen.locator('.exercise-card [data-action="exercise-open"][data-id="squat"]');
    await openSquat.click();
    await checkInlinePlayback(screen, 'squat');
    await screen.locator('dialog').evaluate(dialog => { dialog.scrollTop = 0; });
    await screen.screenshot({path:resolve(output,'exercise-technique-390.png')});
    await openExerciseGIF(screen, 'squat');
    await screen.screenshot({path:resolve(output,'exercise-gif-390.png')});
    await screen.setViewportSize({width:320, height:700});
    const modal = screen.locator('dialog');
    assert.equal(await modal.evaluate(dialog => dialog.scrollWidth > dialog.clientWidth + 1), false);
    assert.equal(await modal.locator('img[src$="squat.gif"]').isVisible(), true);
    await inspectCheckpoints(screen, EXERCISES.find(exercise => exercise.id === 'squat'), resolve(output, 'squat-comparison-320.png'));
    assert.equal(await modal.evaluate(dialog => dialog.scrollWidth > dialog.clientWidth + 1), false);
    assert.equal(await screen.evaluate(() => window.Telegram.WebApp.BackButton.isVisible), true);
    await screen.evaluate(() => window.qaHost.back());
    await modal.waitFor({state:'hidden'});
    assert.equal(new URL(screen.url()).hash.split('?')[0], '#exercises');
    await screen.setViewportSize({width:390, height:844});
    const filters = screen.locator('[data-action="exercise-filters"]');
    await filters.click();
    await screen.getByLabel('Инвентарь', {exact:true}).selectOption('chair');
    await filters.click();
    const chairExercises = EXERCISES.filter(item => item.equipment.includes('chair'));
    assert.ok(chairExercises.length >= 2);
    assert.equal(await screen.locator('.exercise-card').count(), chairExercises.length);
    await screen.locator('.exercise-card [data-id="sit-to-stand"]').click();
    await inspectCheckpoints(screen, chairExercises.find(item => item.id === 'sit-to-stand'));
    await modal.locator('[data-checkpoint="1"]').click();
    await modal.evaluate(dialog => { dialog.scrollTop = 0; });
    await screen.screenshot({ path:resolve(output, 'chair-technique-390.png') });
    await modal.locator('[data-checkpoint-zoom]').click();
    await modal.locator('[data-checkpoint-image]').evaluate(img => img.decode());
    await screen.screenshot({ path:resolve(output, 'chair-transfer-closeup-390.png') });
    await screen.evaluate(() => window.qaHost.back());
    await modal.waitFor({state:'hidden'});
    assert.equal(await screen.locator('.exercise-card').count(), chairExercises.length);
    await filters.click();
    await screen.getByLabel('Инвентарь', {exact:true}).selectOption('');
    await filters.click();
    const gym = screen.getByRole('button', {name:'В зале', exact:true});
    await gym.click();
    assert.equal(await screen.locator('.exercise-card').count(), 7);
    await screen.getByRole('searchbox', {name:'Найти упражнение'}).fill('армейский');
    await screen.locator('.exercise-card [data-id="barbell-overhead-press"]').click();
    await inspectCheckpoints(screen, EXERCISES.find(item => item.id === 'barbell-overhead-press'));
    await screen.evaluate(() => window.qaHost.back());
    await modal.waitFor({state:'hidden'});
    assert.equal(await gym.getAttribute('aria-pressed'), 'true');
    assert.equal(await screen.locator('.exercise-card').count(), 1);
    await screen.getByRole('searchbox', {name:'Найти упражнение'}).fill('');
    await screen.getByRole('button', {name:'Все упражнения', exact:true}).click();
    await openSquat.click();
    assert.equal(await screen.locator('.exercise-detail video').evaluate(video => video.paused && video.currentTime === 0), true);
    assert.equal((await state(exercises.ctx)).revision, withWorkouts.revision);
    check('Signed exercise deep link plays and seeks inline at 390px; at 320px it opens its GIF and native Back returns to the catalog');
    check('A Telegram user can filter exercises by chair, inspect annotated positions and return to the same results');
    check('Signed Telegram opens the gym collection and all three barbell press checkpoints; native Back preserves the selection');
  } finally { await exercises.ctx.close(); }

  const second = await openMini(initData(user), '8.0', 'journal');
  assert.equal(second.response.status(), 200);
  await second.page.locator('.journal-entry').first().waitFor();
  const reopened = await state(second.ctx);
  assert.equal(reopened.revision, withWorkouts.revision);
  assert.deepEqual(reopened.workouts, withWorkouts.workouts);
  assert.deepEqual(reopened.habits, withWorkouts.habits);
  assert.deepEqual(reopened.favoriteRecipeIds, withWorkouts.favoriteRecipeIds);
  assert.equal(reopened.entries[0].id, saved.entries[0].id);
  assert.equal(reopened.profile.name, saved.profile.name);
  await second.page.evaluate(() => window.qaHost.back());
  await second.page.waitForFunction(() => location.hash === '#overview');
  check('A fresh webview with no cookies reopens the same saved Telegram diary; Back on a deep link stays in the Mini App');
  await checkReopenedGroceries(second.page);
  check('A fresh signed launch reopens the saved grocery list with the same checked ingredient');
  const restored = await openMini(initData(user + 3), '8.0');
  try {
    assert.equal(restored.response.status(), 200);
    await checkSurfaceParity({ browser, mini:restored.page, source:second.page, base, output });
  } finally { await restored.ctx.close(); }
  check('Web and signed Mini App match on every product route at the same viewport, with independent copies of the same populated diary');
  await checkMobileNavigation(second.page, browser, base, output, check);
  assert.equal((await state(second.ctx)).revision, reopened.revision);
  const other = await openMini(initData(user + 1), '8.0');
  assert.equal(other.response.status(), 200);
  const separate = await state(other.ctx);
  assert.equal(separate.identity, 'telegram');
  assert.equal(separate.profile, null);
  assert.equal(separate.entries.length, 0);
  assert.equal(separate.workouts.length, 0);
  assert.deepEqual(separate.favoriteRecipeIds, []);
  assert.deepEqual(separate.habits, []);
  check('A habit checked in the signed Mini App survives a new WebView and stays private to its owner');
  check('A second Telegram identity has an independent empty diary');
  assert.equal(separate.mealSelections.length, 0);
  await checkSeparateGroceries(other.page);
  const otherMenu = await state(other.ctx);
  assert.deepEqual(otherMenu.mealSelections[0].purchasedIngredients, ['Тыквенные семечки']);
  const firstMenu = await state(second.ctx);
  assert.equal(firstMenu.revision, reopened.revision);
  assert.deepEqual(firstMenu.mealSelections, reopened.mealSelections);
  check('Two Telegram shoppers saving the same recipe can check different products independently');
  await showFavoriteBreakfast(second.page);
  await changeBreakfastFavorite(second.page, false);
  await expectFavoritesEmpty(second.page);
  assert.equal(await second.page.locator('[data-action="nutrition-jump-favorites"]').count(), 0);
  const removed = await state(second.ctx);
  assert.deepEqual(removed.favoriteRecipeIds, []);
  assert.deepEqual(removed.mealSelections, firstMenu.mealSelections);
  check('A recipe saved from Favorites survives a fresh signed launch, stays private to its owner, and can be unbookmarked without changing the menu or purchases');
  await checkSignedMeetings(second.page, other.page,
    () => openMini(signedLaunchData(token, user + 1, 'meetings'), '8.0', ''), check);

  // A rejected launch must never adopt an existing cookie or load a private diary.
  const invalid = new URLSearchParams(initData(user));
  invalid.set('auth_date', '0');
  const rejected = await openMini(invalid.toString(), '8.0');
  assert.equal(rejected.response.status(), 401);
  await rejected.page.getByRole('button', {name:'Повторить',exact:true}).waitFor();
  assert.equal(await rejected.page.locator('.journal-entry,.today-focus').count(), 0);
  check('Invalid signed launch stays on the retry screen');
  const missing = await browser.newContext();
  await missing.addInitScript(host, {data:initData(user), version:'8.0'});
  const missingPage = await missing.newPage();
  let privateRequests = 0;
  missingPage.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) privateRequests++; });
  await missingPage.goto(base + '/mini#tgWebAppPlatform=ios&tgWebAppVersion=8.0');
  await missingPage.getByText('Telegram не передал данные для входа.', {exact:false}).waitFor();
  assert.equal(privateRequests, 0);
  assert.equal(await missingPage.getByRole('button', {name:'Войти',exact:true}).count(), 0);
  check('A new launch missing initData cannot reuse an earlier SDK identity');
  await checkSDKRecovery(browser, base, host, initData(user + 2));
  check('A web preview needs no Telegram SDK; failed native loading stays locked and Retry preserves the original signed launch across section changes');
  assert.deepEqual(errors, []);
  await writeFile(resolve(output,'browser.json'), JSON.stringify({scope:'Local Go server, signed synthetic launch, simulated Telegram client',checks,errors}, null, 2));
} finally {
  await browser.close();
}
