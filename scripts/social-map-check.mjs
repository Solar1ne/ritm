// Two isolated browser contexts register fresh synthetic accounts on the local Go server.
// Public tile images are intercepted. The test never contacts a map provider or Telegram.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = new URL(process.env.RHYTHM_URL || 'http://127.0.0.1:18782').origin;
assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(origin).hostname), 'Local test diary required');
const output = process.env.RHYTHM_EVIDENCE_DIR
  ? resolve(process.env.RHYTHM_EVIDENCE_DIR) : await mkdtemp(join(tmpdir(), 'ritm-social-map-'));
await mkdir(output, {recursive:true});
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNf8AAAAASUVORK5CYII=', 'base64');
const checks = [];

async function freshMember(browser, name, engine) {
  const geo = {latitude:56.71348, longitude:31.61521};
  const ctx = await browser.newContext({viewport:{width:engine === 'webkit' ? 390 : 1120, height:820},
    timezoneId:'UTC', locale:'ru-RU', reducedMotion:'reduce', serviceWorkers:'block', geolocation:geo});
  await ctx.grantPermissions(['geolocation'], {origin});
  const metrics = {tiles:0, external:[], errors:[], commands:[], reads:0};
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) return route.continue();
    if (url.origin === 'https://tile.openstreetmap.org') {
      metrics.tiles++;
      assert.ok(!route.request().headers().cookie && !route.request().headers()['x-rhythm-session']);
      return route.fulfill({contentType:'image/png',body:pixel});
    }
    metrics.external.push(url.origin);
    return route.abort();
  });
  const seed = await ctx.request.get(origin + '/api/state');
  assert.equal(seed.status(), 200);
  const guest = await seed.json();
  assert.equal(guest.identity, 'guest');
  const headers = session => ({Origin:origin, 'X-Rhythm-Session':session});
  const profile = await ctx.request.post(origin + '/api/profile', {headers:headers(guest.sessionBinding), data:{
    revision:guest.revision, profile:{name,goal:'tone',experience:'beginner',days:[0,2,4],minutes:35},
  }});
  assert.equal(profile.status(),200);
  const reg = await ctx.request.post(origin + '/api/auth/register', {headers:headers(guest.sessionBinding), data:{
    login:'qa-map-' + randomBytes(7).toString('hex'),password:randomBytes(24).toString('hex'),
    keepGuestData:true,revision:(await profile.json()).revision,
  }});
  assert.equal(reg.status(),200);
  const account = await reg.json();
  const socialState = async () => {
    const reply = await ctx.request.get(origin + '/api/social', {headers:headers(account.sessionBinding)});
    assert.equal(reply.status(),200); return reply.json();
  };
  await ctx.addInitScript(() => {
    window.qaGeoCalls = 0;
    const geolocation = navigator.geolocation;
    const get = geolocation.getCurrentPosition.bind(geolocation);
    geolocation.getCurrentPosition = (...args) => { window.qaGeoCalls++; return get(...args); };
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(7500);
  page.on('pageerror', err => metrics.errors.push(err.name));
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/api/social') return;
    if (request.method() === 'POST') metrics.commands.push(request.postDataJSON().type);
    else metrics.reads++;
  });
  await page.clock.install();
  await page.goto(origin + (engine === 'webkit' ? '/mini' : '/') + '#gyms');
  const finder = page.locator('#main[data-section=gyms]');
  await finder.locator('.gym-map-country').first().waitFor({state:'attached'});
  const action = type => finder.locator(`[data-social="${type}"]`);
  const layer = name => finder.locator(`button[data-layer="${name}"]`);
  async function submit(type, click) {
    const ok = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/social' &&
      reply.request().method()==='POST' && reply.request().postDataJSON().type === type);
    await click();
    const response = await ok;
    assert.equal(response.status(),200, type + ' HTTP status');
    return await response.json();
  }
  async function refresh() {
    const response = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/social' && reply.request().method()==='GET');
    await action('refresh').click();
    assert.equal((await response).status(),200);
  }
  const geoCalls = () => page.evaluate(() => window.qaGeoCalls);
  return {ctx,page,metrics,finder,action,layer,submit,refresh,geoCalls,socialState,account};
}

async function verify(engine, browser) {
  const members = [];
  const pass = label => { checks.push({engine,label}); console.log(engine,'PASS',label); };
  try {
    const a = await freshMember(browser,'Лада',engine); members.push(a);
    const b = await freshMember(browser,'Денис',engine); members.push(b);
    for (const member of members) {
      assert.equal(member.metrics.reads,0);
      assert.equal(await member.geoCalls(),0);
      await member.layer('friends').click();
      await member.finder.locator('[data-visibility]').getByText('Вы скрыты с карты').waitFor();
      assert.equal(member.metrics.tiles,0);
      assert.deepEqual(member.metrics.commands,[]);
    }
    pass('Public map requests no social state; opening Friends starts hidden without GPS or street tile requests.');

    const code = await a.submit('createCode', () => a.action('code').click());
    const codeText = await a.finder.locator('[data-code]').textContent();
    assert.ok(code.code && codeText.includes(code.code));
    assert.ok(!(await a.socialState()).code);
    const accept = b.finder.locator('[data-social-form=redeem]');
    await accept.locator('input').fill(code.code);
    await b.submit('redeemCode', () => accept.locator('button').click());
    await a.refresh();
    await a.finder.locator('[data-friends]').getByText('Денис').waitFor();
    await b.finder.locator('[data-friends]').getByText('Лада').waitFor();
    for (const member of members) assert.equal((await member.socialState()).friends[0].presence,undefined);
    pass('One-use code creates mutual friendship. Names appear in both diaries, positions stay private.');

    await a.action('choose').click();
    const venue = a.finder.locator('[data-venue-id]').first();
    await venue.click();
    const card = a.page.locator('#dialog');
    const gymName = await card.locator('#dialog-title').innerText();
    await card.locator('[data-action=gym-meet]').click();
    await a.finder.locator('[data-place]').getByText(gymName,{exact:true}).waitFor();
    await a.submit('shareGym', () => a.action('checkin').click());
    await b.refresh();
    await b.finder.locator('[data-friends]').getByText(gymName,{exact:true}).waitFor();
    await b.action('point').click();
    await b.finder.locator('.gym-map-pin.is-friend').waitFor();
    assert.equal(b.metrics.tiles,0);
    const invite = a.finder.locator('[data-social-form=invite]');
    const start = await a.page.evaluate(() => new Date(Date.now()+3600*1000).toISOString().slice(0,16));
    await invite.locator('[name=when]').fill(start);
    await a.submit('invite', () => invite.locator('button').click());
    await b.refresh();
    await b.submit('acceptInvite', () => b.action('acceptInvite').click());
    await a.refresh();
    for (const member of members) await member.finder.locator('[data-invitations]').getByText('Встреча подтверждена').waitFor();
    assert.equal(await a.geoCalls(),0);
    await b.action('meeting').click();
    await b.finder.getByRole('button',{name:'Место встречи: ' + gymName,exact:true}).waitFor();
    await b.finder.getByRole('button',{name:'Друг на карте: Лада',exact:true}).waitFor();
    await b.finder.locator('.gym-map-city-note').waitFor();
    assert.ok(await b.finder.locator('.gym-map-graticule').count()>0);
    assert.ok(await b.finder.locator('.leaflet-control-scale-line').innerText());
    assert.equal(b.metrics.tiles,0);
    // Capture the recipient's synthetic view. It contains no pairing code,
    // session binding or live device coordinates.
    await b.finder.locator('.gym-layout').screenshot({path:join(output,engine+'-meeting.png')});
    pass('A real catalog gym can be shared for one hour and a meeting confirmed by the second member without location permission.');

    await a.submit('cancelInvite', () => a.action('cancelInvite').click());
    await b.refresh();
    await b.finder.locator('[data-invitations]').getByText('Встреча отменена').waitFor();
    assert.equal(await b.finder.locator('.gym-map-pin.is-meeting').count(),0);
    const later = await a.page.evaluate(() => new Date(Date.now()+2*3600*1000).toISOString().slice(0,16));
    await invite.locator('[name=when]').fill(later);
    await a.submit('invite', () => invite.locator('button').click());
    await b.refresh();
    await b.submit('acceptInvite', () => b.action('acceptInvite').click());
    await b.submit('declineInvite', () => b.action('declineInvite').click());
    await a.refresh();
    await a.finder.locator('[data-invitations]').getByText('Предложение отклонено').waitFor();
    assert.equal(await a.finder.locator('.gym-map-pin.is-meeting').count(),0);
    pass('After acceptance, the host can cancel and the guest can withdraw. Both changes remove the meeting pin from the other map.');

    const location = await a.submit('shareLive', () => a.action('startLive').click());
    assert.equal(location.presence.kind,'live');
    assert.equal(location.presence.lat,56.713); assert.equal(location.presence.lon,31.615);
    assert.ok(location.presence.shareId);
    assert.equal(Date.parse(location.presence.expiresAt)-Date.parse(location.presence.updatedAt),15*60*1000);
    assert.ok(await a.geoCalls()>0);
    const liveUpdate = a.page.waitForResponse(reply => new URL(reply.url()).pathname==='/api/social' &&
      reply.request().method()==='POST' && reply.request().postDataJSON().type==='updateLive');
    await a.page.clock.runFor(16000);
    assert.equal((await liveUpdate).status(),200);
    await b.refresh();
    const visible = (await b.socialState()).friends[0].presence;
    assert.equal(visible.kind,'live'); assert.equal(visible.shareId,undefined);
    await b.action('point').click();
    assert.equal(b.metrics.tiles,0);
    await b.finder.locator('.gym-map-pin.is-friend').waitFor();
    pass('Explicit 15-minute sharing uses browser geolocation, rounds coordinates and renews the point without exposing the private share ID or requesting third-party tiles.');

    await a.layer('gyms').click();
    const before = [await a.geoCalls(),a.metrics.commands.length,a.metrics.reads];
    await a.page.clock.runFor(32000);
    assert.deepEqual([await a.geoCalls(),a.metrics.commands.length,a.metrics.reads],before);
    await a.layer('friends').click();
    await a.action('hide').waitFor();
    await a.submit('stopSharing', () => a.action('hide').click());
    await b.refresh();
    await b.finder.locator('[data-friends]').getByText('Нет открытой отметки').waitFor();
    assert.equal(await b.finder.locator('.gym-map-pin.is-friend').count(),0);
    pass('Returning to public gyms stops geolocation and social polling. Hiding removes the point from the friend map.');

    a.page.once('dialog', dialog => dialog.accept());
    await a.submit('removeFriend', () => a.action('remove').click());
    await b.refresh();
    for (const member of members) {
      assert.deepEqual((await member.socialState()).friends,[]);
      assert.equal(await member.finder.locator('[data-invitations] li').count(),0);
    }
    pass('Removing the friendship also removes its meetings from both accounts.');

    // Re-link so a stale tab holds real private data at the moment another tab signs out.
    const nextCode = await a.submit('createCode', () => a.action('code').click());
    await accept.locator('input').fill(nextCode.code);
    await b.submit('redeemCode', () => accept.locator('button').click());
    await b.finder.locator('[data-friends]').getByText('Лада').waitFor();
    const logout = await b.ctx.request.post(origin+'/api/auth/logout',{headers:{Origin:origin,'X-Rhythm-Session':b.account.sessionBinding},data:{}});
    assert.equal(logout.status(),200);
    await b.action('refresh').click();
    await b.finder.locator('[data-friends]').getByText('Лада').waitFor({state:'hidden'});
    assert.equal(await b.finder.locator('.gym-map-pin.is-friend').count(),0);
    assert.equal(await b.geoCalls(),0);
    for (const member of members) { assert.deepEqual(member.metrics.external,[]); assert.deepEqual(member.metrics.errors,[]); }
    pass('A stale WebView clears its private social view after another tab logs out; no external location or diary traffic.');
  } finally { await Promise.all(members.map(member => member.ctx.close())); }
}

const engines = process.argv.slice(2);
for (const name of engines.length ? engines : ['chromium','webkit']) {
  assert.ok(['chromium','webkit'].includes(name));
  const browser = name === 'chromium' ? await chromium.launch({channel:'chrome'}) : await webkit.launch();
  try { await verify(name, browser); } finally { await browser.close(); }
}
await writeFile(join(output,'social-map.json'),JSON.stringify({origin,checks},null,2));
console.log('Evidence:',join(output,'social-map.json'));
