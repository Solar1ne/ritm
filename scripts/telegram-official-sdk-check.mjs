// Run through telegram_official_sdk.py with previously downloaded, verified SDK bytes.
import assert from 'node:assert/strict';
import { createHash, randomInt } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, webkit } from 'playwright';
import { checkMeetingsLaunch, signedLaunchData } from './telegram-sdk-check.mjs';

const sdkURL = 'https://telegram.org/js/telegram-web-app.js?65';
const sdkSHA256 = 'baa788a6f686f4238db1b82ce8e76470930af7411b18b521ebb95a2c1480a267';
const sdk = await readFile(process.env.RHYTHM_QA_TELEGRAM_SDK);
assert.equal(createHash('sha256').update(sdk).digest('hex'), sdkSHA256, 'Unexpected SDK bytes; verify the official file');
const origin = process.env.RHYTHM_URL, key = process.env.RHYTHM_QA_TELEGRAM_SIGNING_KEY;
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.ok(key?.startsWith('qa-only-'));
const output = resolve(process.env.RHYTHM_EVIDENCE_DIR);
const viewport = {width:390, height:844};

function launchURL(section, data) {
  const fields = new URLSearchParams({tgWebAppPlatform:'ios', tgWebAppVersion:'8.0'});
  if (data !== undefined) fields.set('tgWebAppData', data);
  return origin + '/mini#' + (section ? section + '?' : '') + fields;
}

async function client(browser, {bridge = true, failFirst = false} = {}) {
  const ctx = await browser.newContext({viewport, locale:'ru-RU', reducedMotion:'reduce', serviceWorkers:'block'});
  const observed = {loads:0, external:[], errors:[], auth:[], stateReads:0};
  // Only the low-level native message transport is simulated. The SDK creates
  // Telegram.WebApp, parses the fragment and dispatches events itself.
  if (bridge) await ctx.addInitScript(() => {
    window.sdkBridgeEvents = [];
    window.TelegramWebviewProxy = {postEvent(type, data) {
      window.sdkBridgeEvents.push({type, data:JSON.parse(data || '{}')});
    }};
  });
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.href === sdkURL) {
      observed.loads++;
      if (failFirst && observed.loads === 1) return route.abort('failed');
      return route.fulfill({contentType:'application/javascript', body:sdk});
    }
    if (url.origin === origin) return route.continue();
    observed.external.push(url.origin);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => observed.errors.push(e.name));
  page.on('response', r => {
    const path = new URL(r.url()).pathname;
    if (path === '/api/auth/telegram') observed.auth.push(r.status());
    if (path === '/api/state') observed.stateReads++;
  });
  return {ctx, page, observed, async close() {
    await ctx.close();
    assert.deepEqual(observed.external, [], 'Unexpected external browser request');
    assert.deepEqual(observed.errors, []);
  }};
}

async function launch(page, url, expected) {
  const auth = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/telegram');
  await page.goto(url);
  assert.equal((await auth).status(), expected);
}

async function nativeEvent(page, type, data = {}) {
  await page.evaluate(([name, body]) => window.Telegram.WebView.receiveEvent(name, body), [type, data]);
}

async function verify(browser, engine) {
  const checks = [];
  const pass = text => { checks.push(text); console.log(engine + ' PASS ' + text); };
  const user = randomInt(100_000_000, 900_000_000);
  const signed = () => signedLaunchData(key, user);
  const preview = await client(browser, {bridge:false});
  try {
    await preview.page.goto(origin + '/mini');
    await preview.page.getByText('Предпросмотр Mini App.', {exact:false}).waitFor();
    assert.equal(preview.observed.loads, 0);
    assert.deepEqual(preview.observed.auth, []);
    pass('Ordinary preview does not request the SDK');
  } finally { await preview.close(); }

  const meetings = await client(browser);
  try {
    const {page} = meetings;
    await launch(page, launchURL('', signedLaunchData(key, user, 'meetings')), 200);
    await checkMeetingsLaunch(page, () => nativeEvent(page, 'back_button_pressed'));
    pass('Signed startapp=meetings opens My Meetings and native Back returns to Today');
  } finally { await meetings.close(); }

  const first = await client(browser);
  try {
    const {page} = first, data = signed();
    await launch(page, launchURL('', data), 200);
    await page.getByRole('button', {name:'Создать мой план', exact:true}).click();
    const name = page.getByLabel('Как к вам обращаться?');
    await name.fill('Дневник SDK');
    await name.focus();
    const sdkParsed = await page.evaluate(expected => {
      const {WebApp:app} = window.Telegram;
      return app.initData === expected && app.version === '8.0' && app.platform === 'ios';
    }, data);
    assert.equal(sdkParsed, true);
    assert.equal(first.observed.loads, 1);
    const events = await page.evaluate(() => window.sdkBridgeEvents);
    for (const type of ['web_app_ready','web_app_expand']) assert.ok(events.some(e => e.type === type), type);
    assert.ok(events.some(e => e.type === 'web_app_setup_back_button' && e.data.is_visible));
    pass('Verified raw launch, native ready/expand and BackButton events');

    await nativeEvent(page, 'theme_changed', {theme_params:{bg_color:'#171717', text_color:'#ffffff'}});
    await nativeEvent(page, 'viewport_changed', {height:790, is_state_stable:true, is_expanded:true});
    await nativeEvent(page, 'safe_area_changed', {top:18, bottom:14, left:0, right:0});
    await nativeEvent(page, 'content_safe_area_changed', {top:7, bottom:0, left:0, right:0});
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark' &&
      window.Telegram.WebApp.viewportStableHeight === 790 && getComputedStyle(document.querySelector('.workspace')).paddingTop === '25px');
    assert.equal(await name.inputValue(), 'Дневник SDK');
    assert.equal(await name.evaluate(el => el === document.activeElement), true);
    await nativeEvent(page, 'back_button_pressed');
    await page.locator('#dialog').waitFor({state:'hidden'});
    pass('Native theme, viewport and safe-area events update the app; Back dismisses the form');

    await page.getByRole('button', {name:'Создать мой план', exact:true}).click();
    await name.fill('Дневник SDK');
    await page.locator('#profile-form [type=submit]').click();
    await page.locator('#dialog').waitFor({state:'hidden'});
    await page.getByRole('button', {name:'Отметить день', exact:true}).click();
    await page.getByLabel('Сколько часов вы спали?').fill('7.5');
    await page.locator('#entry-form [type=submit]').click();
    await page.locator('#dialog').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({path:resolve(output, engine + '-overview.png')});
    pass('A Telegram identity saves a real profile and diary entry at 390px');
    await page.getByRole('button', {name:'Ещё, все разделы'}).click();
    await page.locator('#dialog a[href="#gyms"]').click();
    await page.locator('#gym-query').waitFor();
    const socialRead = page.waitForResponse(r => new URL(r.url()).pathname === '/api/social' && r.request().method() === 'GET');
    await page.getByRole('button', {name:'Друзья', exact:true}).click();
    assert.equal((await socialRead).status(), 200);
    await page.getByText('Вы скрыты с карты', {exact:true}).waitFor();
    await nativeEvent(page, 'back_button_pressed');
    await page.locator('#main[data-section=overview]').waitFor();
    pass('Signed Telegram opens the private friends map, starts hidden and returns to Today with native Back');
  } finally { await first.close(); }

  const next = await client(browser);
  try {
    const {page, observed} = next;
    assert.equal((await next.ctx.cookies()).length, 0);
    await launch(page, launchURL('journal', signed()), 200);
    const entry = page.locator('.journal-entry').first();
    await entry.waitFor();
    assert.match(await entry.innerText(), /7[,.]5/);
    await nativeEvent(page, 'back_button_pressed');
    await page.waitForFunction(() => location.hash === '#overview');
    pass('New cookie-free WebView reopens the diary through a signed section link');

    await page.goto('about:blank'); // New document in the same tab keeps the SDK’s origin-scoped sessionStorage.
    await page.goto(launchURL('', undefined));
    await page.getByText('Telegram не передал данные для входа.', {exact:false}).waitFor();
    assert.deepEqual(observed.auth, [200]);
    assert.equal(await page.locator('.journal-entry,.today-focus').count(), 0);
    const forged = new URLSearchParams(signed());
    forged.set('hash', '0'.repeat(64));
    await page.goto('about:blank');
    await launch(page, launchURL('journal', forged.toString()), 401);
    await page.getByRole('button', {name:'Повторить', exact:true}).waitFor();
    assert.equal(await page.locator('.journal-entry,.today-focus').count(), 0);
    assert.equal(observed.stateReads, 0);
    pass('A missing signature and a forged signature cannot expose a cached diary');
  } finally { await next.close(); }

  const retry = await client(browser, {failFirst:true});
  try {
    const {page, observed} = retry;
    await page.goto(launchURL('overview', signed()));
    const again = page.getByRole('button', {name:'Повторить', exact:true});
    await again.waitFor();
    await page.evaluate(() => { location.hash = 'week'; });
    const auth = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/telegram');
    await again.click();
    assert.equal((await auth).status(), 200);
    await page.waitForFunction(() => document.title.startsWith('План недели') && location.hash === '#week');
    assert.equal(observed.loads, 2);
    assert.equal(observed.stateReads, 0);
    pass('A failed SDK download and changed route recover using the original signed launch');
  } finally { await retry.close(); }
  return checks;
}

const evidence = {sdkURL, sha256:sdkSHA256, viewport, bridge:'simulated native transport', engines:{}};
for (const engine of process.argv.slice(2)) {
  const browser = engine === 'chromium' ? await chromium.launch({channel:'chrome'}) : await webkit.launch();
  try { evidence.engines[engine] = {version:browser.version(), checks:await verify(browser, engine)}; }
  finally { await browser.close(); }
}
await writeFile(resolve(output, 'official-sdk.json'), JSON.stringify(evidence, null, 2));
