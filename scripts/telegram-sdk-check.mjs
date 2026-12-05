import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';

export function signedLaunchData(token, userID, startParam) {
  const fields = new URLSearchParams({
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({id:userID, first_name:'QA'}),
  });
  if (startParam !== undefined) fields.set('start_param', startParam);
  fields.sort();
  const secret = createHmac('sha256', 'WebAppData').update(token).digest();
  const check = [...fields].map(([key, value]) => key + '=' + value).join('\n');
  fields.set('hash', createHmac('sha256', secret).update(check).digest('hex'));
  return fields.toString();
}

export async function checkMeetingsLaunch(page, pressBack) {
  const agenda = page.locator('[data-invitations]');
  await agenda.locator('[data-meetings-heading]:focus').waitFor();
  await agenda.getByText(/^Пока нет встреч\./).waitFor();
  assert.equal(new URL(page.url()).hash, '#gyms?view=meetings');
  assert.equal(await page.evaluate(() => window.Telegram.WebApp.BackButton.isVisible), true);
  await pressBack();
  await page.locator('#main[data-section=overview]').waitFor();
  assert.equal(new URL(page.url()).hash, '#overview');
  assert.equal(await page.evaluate(() => window.Telegram.WebApp.BackButton.isVisible), false);
}

export async function checkSDKRecovery(browser, base, host, signedData) {
  const sdk = 'https://telegram.org/js/telegram-web-app.js?65';
  const preview = await browser.newContext();
  try {
    let sdkRequests = 0;
    await preview.route(sdk, route => { sdkRequests++; return route.abort(); });
    const page = await preview.newPage();
    const bootstrap = page.waitForResponse(r => new URL(r.url()).pathname === '/api/state');
    await page.goto(base + '/mini#overview');
    assert.equal((await bootstrap).status(), 200);
    await page.getByText('Предпросмотр Mini App.', {exact:false}).waitFor();
    assert.equal(sdkRequests, 0, 'A regular browser preview must be independent of Telegram');
  } finally { await preview.close(); }

  const native = await browser.newContext();
  try {
    let paused;
    const firstAttempt = new Promise(resolve => { paused = resolve; });
    let sdkRequests = 0;
    await native.route(sdk, async route => {
      if (++sdkRequests === 1) { paused(route); return; }
      // The SDK reads location.hash when its script actually executes.
      await route.fulfill({
        contentType:'application/javascript',
        body:'(' + host.toString() + ')( {data:new URLSearchParams(location.hash.split("?")[1]).get("tgWebAppData"),version:"8.0"} );',
      });
    });
    const page = await native.newPage();
    let stateReads = 0, authCalls = 0, sentOriginal = false;
    page.on('request', r => {
      const path = new URL(r.url()).pathname;
      if (path === '/api/state') stateReads++;
      if (path === '/api/auth/telegram') {
        authCalls++;
        sentOriginal = r.postDataJSON().initData === signedData;
      }
    });
    const params = new URLSearchParams({tgWebAppPlatform:'ios',tgWebAppData:signedData,tgWebAppVersion:'8.0'});
    await page.goto(base + '/mini#overview?' + params, {waitUntil:'domcontentloaded'});
    const pending = await firstAttempt;
    await page.evaluate(() => { location.hash = 'week'; });
    await page.waitForFunction(() => location.hash.startsWith('#week?tgWebApp'));
    await pending.abort();
    const retry = page.getByRole('button',{name:'Повторить',exact:true});
    await retry.waitFor();
    assert.equal(new URL(page.url()).hash, '#week');
    assert.equal(stateReads, 0);
    assert.equal(authCalls, 0);
    assert.equal(await page.getByText('Предпросмотр Mini App.',{exact:false}).count(), 0);
    // Section changes after the failure must survive the retry as well.
    await page.evaluate(() => { location.hash = 'journal'; });
    await page.waitForFunction(() => location.hash === '#journal');
    const auth = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/telegram');
    await retry.click();
    assert.equal((await auth).status(), 200);
    await page.waitForFunction(() => document.title.startsWith('Мой дневник'));
    assert.equal(new URL(page.url()).hash, '#journal');
    assert.equal(sdkRequests, 2);
    assert.equal(authCalls, 1);
    assert.ok(sentOriginal, 'Retry must send the original signed payload');
    assert.equal(stateReads, 0);
  } finally { await native.close(); }
}
