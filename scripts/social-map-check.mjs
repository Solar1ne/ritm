// Three isolated browser contexts register fresh synthetic accounts on the local Go server.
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
const socialURL = '**/api/social';
const meetingsHash = '#gyms?view=meetings';
const meetingsName = {name:'Мои встречи', exact:true};
const emptyMeetings = finder => finder.locator('[data-meetings-status]').filter({hasText:/^Пока нет встреч\./});

async function freshMember(browser, name, engine) {
  const geo = {latitude:56.71348, longitude:31.61521};
  const ctx = await browser.newContext({viewport:{width:engine === 'webkit' ? 390 : 1120, height:820},
    timezoneId:'UTC', locale:'ru-RU', reducedMotion:'reduce', serviceWorkers:'block', geolocation:geo});
  await ctx.grantPermissions(['geolocation'], {origin});
  const metrics = {tiles:0, external:[], errors:[], commands:[], reads:0};
  await ctx.route(url => url.origin !== origin, route => {
    const url = new URL(route.request().url());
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
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async value => { window.qaCopiedCode = value; },
    } });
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
  async function refresh(trigger = () => action('refresh').click()) {
    const [response] = await Promise.all([
      page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/social' && reply.request().method()==='GET'),
      trigger(),
    ]);
    assert.equal(response.status(),200);
  }
  const geoCalls = () => page.evaluate(() => window.qaGeoCalls);
  return {ctx,page,metrics,finder,action,layer,submit,refresh,geoCalls,socialState,account};
}

async function openMeetings(member, navigate) {
  const {page, finder} = member;
  const link = page.locator('#main').getByRole('link', meetingsName);
  if (!navigate) assert.equal(await link.getAttribute('href'), meetingsHash);
  await member.refresh(navigate || (() => link.click()));
  await page.waitForURL(url => url.hash === meetingsHash);
  await finder.getByRole('heading', meetingsName).and(page.locator(':focus')).waitFor();
  assert.equal(await member.layer('friends').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.title(), 'Мои встречи · Ритм');
}

async function verify(engine, browser) {
  const members = [];
  const pass = label => { checks.push({engine,label}); console.log(engine,'PASS',label); };
  try {
    const a = await freshMember(browser,'Лада',engine); members.push(a);
    const b = await freshMember(browser,'Денис',engine); members.push(b);
    const todayLink = b.page.getByRole('link', {name:'Сегодня', exact:true});
    await todayLink.click();
    const overview = b.page.locator('#main[data-section=overview]');
    await overview.getByRole('link', meetingsName).waitFor();
    let statusBeforeRead;
    await a.page.route(socialURL, async route => {
      try { statusBeforeRead = await a.finder.locator('[data-meetings-status]').innerText(); }
      finally { await route.continue(); }
    }, {times:1});
    for (const member of members) {
      await member.page.clock.fastForward(16000);
      assert.equal(member.metrics.reads,0);
      assert.equal(await member.geoCalls(),0);
      await openMeetings(member);
      await member.finder.locator('[data-visibility]').getByText('Вы скрыты с карты').waitFor();
      await emptyMeetings(member.finder).waitFor();
      assert.equal(member.metrics.tiles,0);
      assert.deepEqual(member.metrics.commands,[]);
    }
    assert.equal(statusBeforeRead, 'Загружаем встречи…');
    pass('Today and the public map make no social requests. Each Meetings link focuses the private list and shows an empty state only after the server replies, without sharing location.');

    const code = await a.submit('createCode', () => a.action('code').click());
    const codeText = await a.finder.locator('[data-code]').inputValue();
    assert.ok(code.code && codeText === code.code);
    assert.equal(await a.page.evaluate(() => window.qaCopiedCode), undefined);
    await a.action('copyCode').click();
    assert.equal(await a.page.evaluate(() => window.qaCopiedCode), code.code);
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
    await a.page.waitForFunction(() => document.activeElement?.name === 'when');
    await a.submit('shareGym', () => a.action('checkin').click());
    await b.refresh();
    await b.finder.locator('[data-friends]').getByText(gymName,{exact:true}).waitFor();
    const readsBeforeToday = b.metrics.reads;
    await todayLink.click();
    await overview.getByRole('link', meetingsName).waitFor();
    const invite = a.finder.locator('[data-social-form=invite]');
    await invite.getByRole('button', {name:'Через час'}).click();
    const expectedStart = await invite.locator('[name=when]').inputValue();
    const sent = await a.submit('invite', () => invite.getByRole('button', {name:'Пригласить на тренировку'}).click());
    assert.equal(Date.parse(sent.invitations[0].startsAt), Date.parse(expectedStart + ':00Z'));
    await b.page.clock.fastForward(16000);
    assert.equal(b.metrics.reads, readsBeforeToday);
    await openMeetings(b);
    const invitations = b.finder.locator('[data-invitations]');
    const reply = invitations.locator('[data-meeting-group=reply]');
    const meetingRow = `[data-meeting-id="${sent.invitations[0].id}"]`;
    const incoming = reply.locator(meetingRow);
    const acceptMeeting = incoming.getByRole('button', {name:'Принять', exact:true});
    await acceptMeeting.waitFor();
    await openMeetings(b, () => b.page.reload());
    await acceptMeeting.waitFor();
    const historyLength = await b.page.evaluate(() => history.length);
    const readsBeforeRepeat = b.metrics.reads;
    await b.finder.getByRole('link', meetingsName).click();
    await invitations.getByRole('heading', meetingsName).and(b.page.locator(':focus')).waitFor();
    assert.equal(await b.page.evaluate(() => history.length), historyLength);
    assert.equal(b.metrics.reads, readsBeforeRepeat);
    if (engine === 'webkit') {
      const position = await acceptMeeting.evaluate(button => {
        const bounds = button.getBoundingClientRect();
        const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
        const navTop = document.querySelector('.mobile-nav').getBoundingClientRect().top;
        return {y, navTop, reachable:button.contains(document.elementFromPoint(x, y))};
      });
      assert.ok(position.y > 0 && position.y < position.navTop && position.reachable,
        'The recipient must be able to tap Accept above the mobile navigation: ' + JSON.stringify(position));
    }
    assert.equal(await incoming.getByRole('button').first().innerText(), 'Принять');
    assert.equal(Date.parse(await incoming.locator('time').getAttribute('datetime')), Date.parse(sent.invitations[0].startsAt));
    const recipientDay = await b.page.evaluate(() => new Date().toISOString().slice(0,10));
    const relativeDay = expectedStart.slice(0,10) === recipientDay ? 'Сегодня' : 'Завтра';
    assert.equal(await incoming.locator('time').innerText(), relativeDay + ', ' + expectedStart.slice(-5));
    await incoming.getByText('Отправитель · Лада', {exact:true}).waitFor();
    const place = sent.invitations[0].place;
    const visited = (await (await b.ctx.request.get(origin + '/gyms-world.json')).json()).find(gym => gym.id === place.id);
    assert.ok(visited.address && visited.openingHours);
    const venueToggle = incoming.getByRole('button', {name:'О зале и маршрут', exact:true});
    const beforeVenue = [b.metrics.commands.length, b.metrics.tiles, b.metrics.external.length];
    await venueToggle.focus();
    await venueToggle.press('Enter');
    await incoming.getByText(visited.address, {exact:true}).waitFor();
    await incoming.getByText('Часы работы', {exact:true}).waitFor();
    const directions = incoming.getByRole('link', {name:/Маршрут в Google Maps/});
    const destination = new URL(await directions.getAttribute('href'));
    assert.equal(destination.searchParams.get('destination'), place.lat + ',' + place.lon);
    assert.equal(destination.searchParams.has('origin'), false);
    assert.equal(await venueToggle.getAttribute('aria-expanded'), 'true');
    assert.equal(await b.layer('friends').getAttribute('aria-pressed'), 'true');
    assert.deepEqual([b.metrics.commands.length, b.metrics.tiles, b.metrics.external.length], beforeVenue);
    assert.ok(await incoming.evaluate(row => row.scrollWidth <= row.clientWidth + 1));
    await incoming.screenshot({path:join(output,engine+'-meeting-venue.png')});
    pass('A recipient opens the club guide and route from the invitation without a tile, external request or social command.');
    await invitations.screenshot({path:join(output,engine+'-my-meetings.png')});
    await reply.screenshot({path:join(output,engine+'-incoming.png')});
    await b.submit('acceptInvite', () => acceptMeeting.click());
    await a.refresh();
    const confirmed = invitations.locator('[data-meeting-group=upcoming]').locator(meetingRow).getByText('Встреча подтверждена');
    await confirmed.waitFor();
    const confirmedRow = confirmed.locator('..');
    assert.equal(await confirmedRow.getByRole('button', {name:'О зале и маршрут'}).getAttribute('aria-expanded'), 'true');
    await confirmedRow.getByRole('link', {name:/Маршрут в Google Maps/}).waitFor();
    const publicReads = b.metrics.reads;
    await b.layer('gyms').click();
    await b.page.waitForURL(url => url.hash === '#gyms');
    await b.finder.locator('.gym-searchbar').waitFor();
    assert.equal(await b.layer('gyms').getAttribute('aria-pressed'), 'true');
    assert.equal(await b.page.title(), 'Карта залов · Ритм');
    assert.equal(await b.finder.locator('.gym-social').isVisible(), false);
    assert.equal(await b.finder.locator('.gym-map-pin.is-friend, .gym-map-pin.is-meeting').count(), 0);
    await b.page.clock.fastForward(16000);
    assert.equal(b.metrics.reads, publicReads);
    await openMeetings(b, () => b.page.goBack());
    await confirmed.waitFor();
    pass('An invitation sent while the recipient is on Today appears on entry and after reloading the URL. Public gyms clear the private view and stop polling. Reopening Meetings finds the accepted invitation.');

    await b.action('point').click();
    await b.finder.locator('.gym-map-pin.is-friend').waitFor();
    assert.equal(b.metrics.tiles,0);
    await b.finder.getByRole('button', {name:'Друг на карте: Лада',exact:true}).press('Enter');
    const friend = b.finder.locator('[data-friend-id]').filter({hasText:'Лада'});
    assert.equal(await friend.evaluate(row => row === document.activeElement), true);
    await friend.locator('[data-social=meet-at-checkin]').click();
    const planned = b.finder.locator('[data-social-form=invite]');
    assert.equal(await planned.locator('option:checked').innerText(), 'Лада');
    assert.equal(await b.finder.locator('[data-place]').innerText(), gymName);
    assert.equal(await planned.locator('[name=when]').evaluate(field => field === document.activeElement), true);
    await planned.getByRole('button', {name:'Завтра в 19:00'}).click();
    assert.match(await planned.locator('[name=when]').inputValue(), /T19:00$/);
    assert.ok(!b.metrics.commands.includes('invite'));
    pass('A friend marker opens the right card. Their gym check-in preselects the public venue and the person without sending a message.');

    for (const member of members) await member.finder.locator('[data-invitations]').getByText('Встреча подтверждена').waitFor();
    await b.finder.locator('[data-invitations]').getByText('Друг отметился в этом зале').waitFor();
    assert.equal(await a.geoCalls(),0);
    await b.action('meeting').click();
    const meetingPin = b.finder.getByRole('button',{name:'Место встречи: ' + gymName,exact:true});
    await meetingPin.press('Enter');
    assert.equal(await b.page.evaluate(() => document.activeElement?.dataset.meetingId), sent.invitations[0].id);
    await b.finder.getByRole('button',{name:'Друг на карте: Лада',exact:true}).waitFor();
    await b.finder.locator('.gym-map-city-note').waitFor();
    assert.ok(await b.finder.locator('.gym-map-graticule').count()>0);
    assert.ok(await b.finder.locator('.leaflet-control-scale-line').innerText());
    assert.equal(b.metrics.tiles,0);
    // Capture the recipient's synthetic view. It contains no pairing code,
    // session binding or live device coordinates.
    await b.finder.locator('.gym-layout').screenshot({path:join(output,engine+'-meeting.png')});
    pass('A real catalog gym can be shared for one hour and a meeting confirmed by the second member without location permission.');

    const draftTime = await planned.locator('[name=when]').inputValue();
    const draftFriend = await planned.locator('select').inputValue();
    const writesBeforeOutage = b.metrics.commands.length;
    const unavailable = route => route.request().method() === 'GET'
      ? route.fulfill({status:503, json:{error:{message:'Данные временно недоступны.'}}}) : route.fallback();
    await b.page.route(socialURL, unavailable);
    try {
      await b.action('refresh').click();
      await b.finder.getByRole('button', {name:'Повторить загрузку', exact:true}).waitFor();
      await invitations.getByText('Не удалось загрузить встречи.', {exact:true}).waitFor();
      assert.equal(await emptyMeetings(b.finder).isVisible(), false);
      await b.finder.locator('[data-friends]').getByText('Список друзей временно недоступен.').waitFor();
      assert.equal(await b.finder.locator('.gym-map-pin.is-friend, .gym-map-pin.is-meeting').count(), 0);
      assert.equal(await planned.isVisible(), true);
      assert.equal(await planned.locator('[name=when]').inputValue(), draftTime);
      assert.equal(await planned.locator('select').inputValue(), draftFriend);
      assert.equal(await planned.getByRole('button', {name:'Пригласить на тренировку'}).isDisabled(), true);
    } finally { await b.page.unroute(socialURL, unavailable); }
    await b.refresh(() => invitations.getByRole('button', {name:'Повторить загрузку встреч', exact:true}).click());
    await b.finder.locator('[data-meeting-group=upcoming]').getByText('Встреча подтверждена').waitFor();
    assert.equal(await planned.locator('select').inputValue(), draftFriend);
    assert.equal(await planned.locator('[name=when]').inputValue(), draftTime);
    assert.equal(await planned.getByRole('button', {name:'Пригласить на тренировку'}).isEnabled(), true);
    assert.equal(b.metrics.commands.length, writesBeforeOutage);
    pass('During an API outage private markers disappear; the draft remains visible and blocked. Retrying restores the verified recipient without submitting the draft.');

    const uids = [];
    for (const member of members) {
      const expected = (await member.socialState()).invitations[0];
      const saved = member.page.waitForEvent('download');
      await member.finder.getByRole('button', {name:'В календарь'}).click();
      const download = await saved;
      assert.match(download.suggestedFilename(), /^rhythm-meeting-[0-9TZ]+\.ics$/);
      const data = [];
      for await (const chunk of await download.createReadStream()) data.push(chunk);
      const file = Buffer.concat(data).toString('utf8').replaceAll('\r\n ', '');
      assert.ok(file.includes('LOCATION:' + gymName));
      assert.ok(file.includes('GEO:' + expected.place.lat.toFixed(6) + ';' + expected.place.lon.toFixed(6)));
      assert.ok(file.includes('DTSTART:' + new Date(expected.startsAt).toISOString().replaceAll(/[-:]/g, '').slice(0, 15) + 'Z'));
      assert.ok(!file.includes(expected.friendId) && !file.includes(member.account.sessionBinding));
      uids.push(file.split('\r\n').find(line => line.startsWith('UID:')));
    }
    assert.ok(uids[0]); assert.equal(uids[0], uids[1]);
    pass('Both calendar downloads include the public venue, one stable UID and the agreed start.');

    await a.submit('cancelInvite', () => a.action('cancelInvite').click());
    await b.refresh();
    const closed = b.finder.locator('[data-meeting-group=history]');
    if (!await closed.evaluate(group => group.open)) await closed.locator('summary').click();
    await closed.getByText('Встреча отменена').waitFor();
    assert.equal(await b.finder.locator('.gym-map-pin.is-meeting').count(),0);
    assert.equal(await b.action('calendar').count(),0);
    const hostHistory = a.finder.locator('[data-meeting-group=history]');
    await hostHistory.locator('summary').click();
    const writesBeforePlanning = a.metrics.commands.length;
    await hostHistory.getByRole('button', {name:'Выбрать новое время'}).click();
    assert.equal(await invite.locator('select option:checked').innerText(), 'Денис');
    assert.equal(await a.finder.locator('[data-place]').innerText(), gymName);
    assert.equal(await invite.locator('[name=when]').evaluate(field => field === document.activeElement), true);
    assert.equal(a.metrics.commands.length, writesBeforePlanning);
    const later = await a.page.evaluate(() => new Date(Date.now()+2*3600*1000).toISOString().slice(0,16));
    await invite.locator('[name=when]').fill(later);
    const replanned = await a.submit('invite', () => invite.getByRole('button', {name:'Пригласить на тренировку'}).click());
    assert.ok(replanned.invitations.some(item => item.id === sent.invitations[0].id && item.status === 'cancelled'));
    assert.ok(replanned.invitations.some(item => item.id !== sent.invitations[0].id && item.status === 'pending' &&
      item.place.id === sent.invitations[0].place.id && item.friendId === sent.invitations[0].friendId &&
      Date.parse(item.startsAt) === Date.parse(later + ':00Z')));
    pass('A cancelled meeting opens a new draft for the same recipient and gym. Only explicit submission creates the new invitation.');
    await b.refresh();
    await b.submit('acceptInvite', () => b.action('acceptInvite').click());
    await b.submit('declineInvite', () => b.action('declineInvite').click());
    await a.refresh();
    const history = a.finder.locator('[data-meeting-group=history]');
    if (!await history.evaluate(group => group.open)) await history.locator('summary').click();
    await history.getByText('Предложение отклонено').waitFor();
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
    await a.page.route(socialURL, unavailable);
    try {
      await a.layer('friends').click();
      await a.finder.getByRole('button', {name:'Повторить загрузку', exact:true}).waitFor();
      assert.equal((await a.socialState()).presence.kind, 'live');
      const stopped = await a.submit('stopSharing', () => a.action('hide').click());
      assert.equal(stopped.presence, undefined);
      assert.equal((await a.socialState()).presence, undefined);
    } finally { await a.page.unroute(socialURL, unavailable); }
    await b.refresh();
    await b.finder.locator('[data-friends]').getByText('Нет открытой отметки').waitFor();
    assert.equal(await b.finder.locator('.gym-map-pin.is-friend').count(),0);
    pass('Returning to public gyms stops geolocation and social polling. Even if the next read fails, explicitly hiding revokes the live point for the other account.');

    const thirdName = 'МарияИзКлубаСовместныхТренировок';
    const c = await freshMember(browser, thirdName, engine); members.push(c);
    await c.layer('friends').click();
    const extraCode = await c.submit('createCode', () => c.action('code').click());
    await accept.locator('input').fill(extraCode.code);
    await b.submit('redeemCode', () => accept.locator('button').click());
    assert.equal(await planned.locator('option:checked').innerText(), 'Лада');
    const retainedTime = await planned.locator('[name=when]').inputValue();
    const originalViewport = b.page.viewportSize();
    await b.page.setViewportSize({width:320,height:originalViewport.height});
    const thirdCard = b.finder.locator('[data-friend-id]').filter({hasText:thirdName});
    assert.ok(await thirdCard.evaluate(row => row.scrollWidth <= row.clientWidth + 1));
    assert.ok(await planned.evaluate(form => form.scrollWidth <= form.clientWidth + 1));
    assert.ok(await b.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await b.page.setViewportSize(originalViewport);

    const archived = closed.locator('[data-meeting-id]').first();
    const archivedId = await archived.getAttribute('data-meeting-id');
    await archived.getByRole('button', {name:'Место встречи'}).click();
    await meetingPin.waitFor();
    await c.action('choose').click();
    await c.finder.locator('[data-venue-id]').nth(1).click();
    await c.page.locator('#dialog [data-action=gym-meet]').click();
    const sharedPlace = (await c.submit('shareGym', () => c.action('checkin').click())).presence.place;
    assert.notEqual(sharedPlace.name, gymName);
    await meetingPin.focus();
    const refreshOnPoll = () => b.refresh(() => b.page.clock.fastForward(15000));
    await refreshOnPoll();
    await b.finder.getByRole('button', {name:'Друг на карте: ' + thirdName,exact:true}).waitFor({state:'attached'});
    assert.equal(await meetingPin.evaluate(pin => pin === document.activeElement), true);
    await meetingPin.press('Enter');
    assert.equal(await b.page.evaluate(() => document.activeElement?.dataset.meetingId), archivedId);

    a.page.once('dialog', dialog => dialog.accept());
    await a.submit('removeFriend', () => a.action('remove').click());
    await b.refresh();
    assert.deepEqual((await a.socialState()).friends, []);
    assert.deepEqual((await b.socialState()).friends.map(person => person.name), [thirdName]);
    assert.equal(await b.finder.locator('[data-invitations] li').count(), 0);
    assert.equal(await a.finder.locator('[data-invitations] li').count(), 0);
    await meetingPin.waitFor({state:'detached'});
    pass('The manually selected place of a closed meeting survives an unrelated check-in and disappears as soon as the friendship ends.');
    assert.equal(await planned.locator('select').inputValue(), '');
    assert.equal(await planned.locator('[name=when]').inputValue(), retainedTime);
    const outgoing = b.metrics.commands.filter(type => type === 'invite').length;
    await planned.getByRole('button', {name:'Пригласить на тренировку'}).click();
    assert.equal(await planned.evaluate(form => form.checkValidity()), false);
    assert.equal(b.metrics.commands.filter(type => type === 'invite').length, outgoing);
    pass('Removing the intended recipient clears the choice in an open draft and removes shared meetings. Another friend cannot silently replace them.');

    // Both of the viewer's friends now check in at the same public venue.
    const nextCode = await a.submit('createCode', () => a.action('code').click());
    await accept.locator('input').fill(nextCode.code);
    await b.submit('redeemCode', () => accept.locator('button').click());
    await b.finder.locator('[data-friends]').getByText('Лада').waitFor();
    await a.action('choose').click();
    await a.finder.locator(`[data-venue-id="${sharedPlace.id}"]`).click();
    await a.page.locator('#dialog [data-action=gym-meet]').click();
    await a.submit('shareGym', () => a.action('checkin').click());
    await b.refresh();
    const groupPin = b.finder.locator(`[data-friend-place-id="${sharedPlace.id}"]`);
    const groupPanel = b.finder.locator('[data-gym-friends]');
    const groupMember = id => groupPanel.locator(`[data-group-friend="friend:${id}"]`);
    const groupInvite = id => groupPanel.locator(`[data-invite-group-friend="friend:${id}"]`);
    const ladaId = await friend.getAttribute('data-friend-id');
    const thirdId = await thirdCard.getAttribute('data-friend-id');
    const writesBeforeGroup = b.metrics.commands.length;

    await groupPin.click();
    await groupPanel.waitFor();
    await refreshOnPoll();
    await groupPanel.getByRole('heading', {name:sharedPlace.name, exact:true}).waitFor();
    assert.equal(await b.finder.locator('.gym-map-pin.is-friend').count(), 1);
    assert.equal(await groupPin.getAttribute('aria-expanded'), 'true');
    assert.equal(await groupPanel.locator('[data-group-friend]').count(), 2);
    for (const [id, name] of [[ladaId, 'Лада'], [thirdId, thirdName]]) {
      assert.ok((await groupMember(id).innerText()).includes(name));
      assert.equal(await groupInvite(id).innerText(), 'Позвать');
    }
    if (engine === 'webkit') {
      await b.page.setViewportSize({width:320, height:originalViewport.height});
      const overflowing = await groupPanel.evaluate(panel => [panel, ...panel.querySelectorAll('ul, li, button')]
        .filter(node => node.scrollWidth > node.clientWidth + 1).map(node => node.tagName));
      assert.deepEqual(overflowing, [], 'The roster and long friend name must fit a 320 px viewport');
      assert.ok(await b.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await b.page.setViewportSize(originalViewport);
    }
    await b.finder.locator('.gym-map-column').screenshot({path:join(output, engine + '-friends-at-place.png')});
    const closeGroup = groupPanel.getByRole('button', {name:'Закрыть список', exact:true});
    await closeGroup.and(groupPanel.locator('[data-close-gym-friends]')).click();
    await groupPanel.waitFor({state:'hidden'});

    await b.finder.getByRole('button', {name:'Приблизить карту', exact:true}).click();
    await groupPin.press('Enter');
    assert.equal(await groupPanel.evaluate(panel => panel.contains(document.activeElement)), true);
    await b.page.keyboard.press('Escape');
    await groupPanel.waitFor({state:'hidden'});
    assert.equal(await groupPin.evaluate(pin => pin === document.activeElement), true);
    assert.equal(await groupPin.getAttribute('aria-expanded'), 'false');

    async function checkDraft(recipient) {
      await groupPanel.waitFor({state:'hidden'});
      assert.equal(await planned.locator('select').inputValue(), recipient);
      assert.equal(await b.finder.locator('[data-place]').innerText(), sharedPlace.name);
      assert.equal(await planned.locator('[name=when]').inputValue(), retainedTime);
      assert.equal(await planned.locator('[name=when]').evaluate(field => field === document.activeElement), true);
      assert.equal(b.metrics.commands.length, writesBeforeGroup);
    }
    assert.equal(await b.finder.locator('[data-place]').innerText(), gymName);
    assert.notEqual(await planned.locator('select').inputValue(), thirdId);
    assert.ok(retainedTime);
    await groupPin.press('Space');
    await groupInvite(thirdId).click();
    await checkDraft(thirdId);
    await groupPin.click();
    await groupMember(ladaId).press('Enter');
    assert.equal(await friend.evaluate(row => row === document.activeElement), true);
    await friend.getByRole('button', {name:'Встретиться здесь', exact:true}).click();
    await checkDraft(ladaId);
    pass('A shared gym opens both named friends by pointer or keyboard. Escape restores marker focus. The invite shortcut and the friend card each open the intended draft with its original time and no POST.');

    const remaining = b.finder.getByRole('button', {name:'Друг на карте: Лада', exact:true});
    async function checkGroupCloses(withdraw) {
      await groupPin.press('Enter');
      await groupPanel.waitFor();
      await withdraw();
      await refreshOnPoll();
      await groupPanel.waitFor({state:'hidden'});
      await groupPin.waitFor({state:'detached'});
      await remaining.waitFor();
      assert.equal(await remaining.getAttribute('data-gym-id'), 'friend:' + ladaId);
      assert.equal(await b.finder.locator('.gym-map-pin.is-friend').count(), 1);
      assert.equal(await groupMember(thirdId).count(), 0);
    }
    await checkGroupCloses(() => c.submit('stopSharing', () => c.action('hide').click()));
    await thirdCard.getByText('Нет открытой отметки').waitFor();
    await c.submit('shareGym', () => c.action('checkin').click());
    await b.refresh();
    c.page.once('dialog', dialog => dialog.accept());
    await checkGroupCloses(() => c.submit('removeFriend', () => c.action('remove').click()));
    await thirdCard.waitFor({state:'detached'});
    assert.equal(b.metrics.commands.length, writesBeforeGroup);
    assert.equal(b.metrics.tiles, 0);
    pass('Hiding a check-in and revoking friendship each close the open list on the next poll and leave only the other friend’s marker.');

    const logout = await b.ctx.request.post(origin+'/api/auth/logout',{headers:{Origin:origin,'X-Rhythm-Session':b.account.sessionBinding},data:{}});
    assert.equal(logout.status(),200);
    await b.action('refresh').click();
    await b.finder.locator('[data-friends]').getByText('Лада').waitFor({state:'hidden'});
    assert.equal(await b.finder.locator('.gym-map-pin.is-friend').count(),0);
    assert.equal(await b.geoCalls(),0);
    pass('A stale WebView clears its private social view after another tab logs out; no external location or diary traffic.');

    assert.equal(new URL(b.page.url()).hash, meetingsHash);
    const guestReads = b.metrics.reads, guestWrites = b.metrics.commands.length;
    const [guest] = await Promise.all([
      b.page.waitForResponse(response => new URL(response.url()).pathname === '/api/state'),
      b.page.reload(),
    ]);
    assert.equal((await guest.json()).identity, 'guest');
    await b.finder.getByRole('heading', meetingsName).and(b.page.locator(':focus')).waitFor();
    assert.equal(await b.layer('friends').getAttribute('aria-pressed'), 'true');
    await invitations.getByRole('button', {name:'Войти', exact:true}).click();
    await b.page.locator('#account-login-form').waitFor();
    await b.page.clock.fastForward(16000);
    assert.equal(b.metrics.reads, guestReads);
    assert.equal(b.metrics.commands.length, guestWrites);
    assert.equal(await b.finder.locator('[data-meeting-id], [data-friend-id], .gym-map-pin.is-friend, .gym-map-pin.is-meeting').count(), 0);
    assert.equal(await b.geoCalls(),0);
    for (const member of members) { assert.deepEqual(member.metrics.external,[]); assert.deepEqual(member.metrics.errors,[]); }
    pass('A guest who loads the Meetings URL can open the sign-in form without a private request, marker or invitation.');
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
