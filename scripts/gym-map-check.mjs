// The Go diary and all local map assets are real. No external tile or Overpass traffic is needed.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const origin = new URL(process.env.RHYTHM_URL || 'http://127.0.0.1:8080').origin;
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Local test diary required');
const output = process.env.RHYTHM_EVIDENCE_DIR
  ? resolve(process.env.RHYTHM_EVIDENCE_DIR) : await mkdtemp(join(tmpdir(), 'ritm-gym-map-'));
await mkdir(output, { recursive: true });
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jNf8AAAAASUVORK5CYII=', 'base64');
const checks = [];
const fixtureID = 'node/1987654321';
const fixtureName = 'Зал проверки области';

async function verify(browser, engine, {width, height}) {
  const mobile = width <= 390;
  const ctx = await browser.newContext({ viewport: {width, height}, locale:'ru-RU', reducedMotion:'reduce', serviceWorkers:'block' });
  const errors = [], requests = [], transportErrors = [];
  let tiles = 0;
  const profileName = 'UI fixture карта ' + engine + ' ' + width;
  const record = async () => {
    const response = await ctx.request.get(origin + '/api/state');
    assert.equal(response.status(), 200);
    return response.json();
  };
  const pass = label => { checks.push({engine, width, label}); console.log(engine, width, 'PASS', label); };
  try {
    await ctx.route('https://tile.openstreetmap.org/**', route => {
      tiles++;
      return route.fulfill({ contentType:'image/png', body:pixel });
    });
    await ctx.route('**/osm/tools/overpass/api/interpreter', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const query = new URLSearchParams(request.postData() || url.search).get('data');
      requests.push(query);
      if (request.headers()['x-rhythm-session'] || request.headers().cookie) transportErrors.push('Diary credentials sent to Overpass');
      const centre = query?.match(/\(around:3000,([\d.-]+),([\d.-]+)\)/);
      if (!centre) { transportErrors.push('The query did not bound its area'); return route.abort(); }
      if (requests.length === 1) return route.fulfill({ status:503, contentType:'application/json', body:'{}' });
      return route.fulfill({ json:{ elements:[{type:'node', id:1987654321, lat:Number(centre[1]), lon:Number(centre[2]),
        tags:{name:fixtureName, leisure:'fitness_centre', 'addr:city':'Москва'}}] } });
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(11000);
    page.on('pageerror', e => errors.push(e.message));
    const original = await record();
    assert.equal(original.profile, null, 'Use an isolated guest');
    assert.ok(original.sessionBinding);
    await page.goto(origin + (mobile ? '/mini' : '/') + '#week');
    const week = page.locator('#main[data-section=week]');
    await week.getByRole('link', {name:'Найти зал', exact:true}).click();
    const finder = page.locator('#main[data-section=gyms]');
    const map = finder.getByRole('region', {name:'Интерактивная карта спортивных залов'});
    const venues = finder.locator('[data-venue-id]');
    const nearby = finder.locator('[data-nearby]');
    const dialog = page.locator('#dialog');
    await map.locator('.gym-map-country').first().waitFor({state:'attached'});
    await map.locator('.gym-map-pin.is-group').first().waitFor();
    await venues.first().waitFor();
    assert.ok(await nearby.isDisabled(), 'Zoom into a neighbourhood before querying');
    assert.equal(requests.length, 0);
    assert.equal(tiles, 0, 'The world atlas renders locally');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'World screen fits the viewport');
    assert.ok(await map.locator('.leaflet-control-attribution').isVisible());
    await page.screenshot({path:join(output, engine + '-' + width + '-world.png')});
    pass('Week opens the local world atlas with clustered markers and attribution');

    const input = finder.locator('#gym-query');
    await input.fill('Москва');
    const suggestion = finder.locator('[data-city-index]').filter({hasText:'Москва'}).first();
    await suggestion.waitFor();
    assert.equal(await venues.count(), 12, 'Moscow search returns the curated local selection');
    await suggestion.click();
    await finder.locator('#gym-results-title').getByText(/Москва/).waitFor();
    const button = venues.first();
    const id = await button.getAttribute('data-venue-id');
    const name = await button.locator('strong').innerText();
    await button.click();
    await dialog.getByRole('heading', {name, exact:true}).waitFor();
    const source = dialog.getByRole('link', {name:/OpenStreetMap/});
    assert.equal(await source.getAttribute('href'), 'https://www.openstreetmap.org/' + id);
    const catalog = await (await ctx.request.get(origin + '/gyms-world.json')).json();
    const gym = catalog.find(g => g.id === id);
    const directions = new URL(await dialog.getByRole('link', {name:/Маршрут/}).getAttribute('href'));
    assert.equal(directions.searchParams.get('destination'), gym.lat + ',' + gym.lon);
    assert.equal(requests.length, 0, 'Typing, city selection and details issue no live area queries');
    await dialog.getByRole('button', {name:'Закрыть', exact:true}).click();
    const marker = map.locator('[data-gym-id="' + id + '"]');
    await marker.press('Enter');
    await dialog.getByRole('heading', {name, exact:true}).waitFor();
    pass('City search, a saved venue and its keyboard marker open the same source and directions');

    await dialog.getByRole('button', {name:'Записать силовую', exact:true}).click();
    const profile = dialog.locator('#profile-form');
    await profile.locator('[name=name]').fill(profileName);
    await profile.locator('[type=submit]').click();
    const workout = dialog.locator('#workout-form');
    await workout.waitFor();
    assert.equal(await workout.locator('[name=kind]').inputValue(), 'strength');
    await workout.locator('[name=minutes]').fill('25');
    await workout.locator('[type=submit]').click();
    await dialog.waitFor({state:'hidden'});
    const saved = await record();
    assert.equal(saved.workouts.length, 1);
    assert.equal(saved.workouts[0].kind, 'strength');
    assert.equal(saved.workouts[0].minutes, 25);
    pass('A guest creates a profile from a venue and saves one strength workout to the Go diary');

    // Saving a profile can re-render the shell. Select the live area explicitly again.
    await input.fill('Москва');
    await suggestion.click();
    assert.equal(requests.length, 0);
    await nearby.click();
    await finder.locator('[data-live-status]').getByText(/недоступен|повторите|попробуйте/i).waitFor();
    assert.equal(requests.length, 1);
    assert.ok(await venues.count() > 0, 'Local gyms remain usable after the failed request');
    await nearby.click();
    await finder.locator('[data-venue-id="' + fixtureID + '"]').getByText(fixtureName).waitFor();
    assert.equal(requests.length, 2, 'The manual retry sends one more query');
    assert.equal(requests[0], requests[1]);
    assert.deepEqual(transportErrors, []);
    assert.ok(tiles > 0, 'Street detail is requested after zooming');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Area results fit the viewport');
    pass('Explicit area search survives a failed provider, then one retry adds a nearby venue');

    await page.goBack();
    await week.waitFor();
    assert.equal(await page.locator('.gym-map.leaflet-container').count(), 0);
    if (mobile) {
      await page.getByRole('button', {name:'Ещё, все разделы'}).click();
      const route = dialog.locator('a[href="#gyms"]');
      assert.ok(await route.getAttribute('href'));
      await route.click();
    } else await week.getByRole('link', {name:'Найти зал', exact:true}).click();
    await map.locator('.gym-map-pin.is-group').first().waitFor();
    assert.equal(await map.count(), 1);
    assert.equal(await finder.locator('[data-venue-id="' + fixtureID + '"]').count(), 0);
    assert.equal(requests.length, 2);
    assert.deepEqual(errors, []);
    pass('Going back and re-entering creates one clean map, including the Mini App section menu');
  } finally {
    try {
      const state = await record();
      if (state.profile?.name === profileName) {
        const response = await ctx.request.delete(origin + '/api/data', {
          headers:{Origin:origin, 'X-Rhythm-Session':state.sessionBinding}, data:{revision:state.revision},
        });
        assert.equal(response.status(), 200, 'Remove only this synthetic guest diary');
      }
    } finally { await ctx.close(); }
  }
}

const engines = process.argv.slice(2);
for (const engine of engines.length ? engines : ['chromium', 'webkit']) {
  assert.ok(['chromium', 'webkit'].includes(engine));
  const launcher = engine === 'chromium' ? chromium : webkit;
  const browser = await launcher.launch(engine === 'chromium' ? {channel:'chrome'} : {});
  try {
    for (const viewport of [{width:1440, height:1000}, {width:390, height:844}, {width:320, height:568}]) await verify(browser, engine, viewport);
  } finally { await browser.close(); }
}
await writeFile(join(output, 'gym-map.json'), JSON.stringify({origin, checks}, null, 2));
console.log('Evidence', output);
