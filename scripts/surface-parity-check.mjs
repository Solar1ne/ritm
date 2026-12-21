import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { landmarks, visit } from './telegram-navigation-check.mjs';
import { routes } from '../frontend/static/views.js';

const viewport = { width:390, height:844 };
const digest = text => createHash('sha256').update(text).digest('hex');
const todayMeetings = page => page.locator('#main[data-section=overview]').getByRole('link', {name:'Мои встречи', exact:true});

async function exportDiary(mini) {
  await mini.getByRole('button', {name:'Настройки и данные'}).click();
  await mini.getByRole('button', {name:'Скачать', exact:true}).click();
  const chooser = mini.getByRole('dialog', {name:'Сохранить файл'});
  await chooser.locator('summary').click();
  await chooser.locator('[data-file=copy]:enabled').waitFor();
  const backup = Buffer.from(await chooser.getByLabel('Содержимое файла').inputValue());
  await chooser.getByRole('button', {name:'Закрыть сохранение'}).click();
  await mini.keyboard.press('Escape');
  return backup;
}

async function restoreDiary(page, backup) {
  await page.locator('#welcome-title').waitFor();
  await page.getByRole('button', {name:'Настройки и данные'}).click();
  await page.locator('#dialog [data-action=restore]').click();
  await page.locator('#restore-preview-form input[type=file]').setInputFiles({
    name:'rhythm.json', mimeType:'application/json', buffer:backup,
  });
  await page.locator('#restore-preview-form button[type=submit]').click();
  await page.locator('#restore-save-form button[type=submit]').click();
  await page.locator('#dialog').waitFor({state:'hidden'});
}

async function diaryState(page, base) {
  const response = await page.context().request.get(base + '/api/state');
  assert.equal(response.status(), 200);
  return response.json();
}

// Workout history is portable. An import receipt belongs to the identity that
// submitted its job, even after a different identity restores the diary.
async function checkImportReceipts(base, source, sourceState, copies, storage) {
  const jobs = (page, state, path = '') => page.context().request.get(base + '/api/import/jobs' + path, {
    headers:{'X-Rhythm-Session':state.sessionBinding},
  });
  const original = await jobs(source, sourceState);
  if (storage === 'file') {
    assert.equal(original.status(), 404);
    return 'synchronous file backend';
  }
  assert.equal(storage, 'postgresql');
  assert.equal(original.status(), 200);
  const {jobs:receipts} = await original.json();
  assert.equal(receipts.length, 1);
  const [receipt] = receipts;
  assert.equal(receipt.status, 'done');
  assert.equal(receipt.imported, 2);
  await visit(source, 'activities');
  const item = source.locator('.import-history [data-job-status="done"]');
  await item.waitFor();
  assert.equal(await item.getAttribute('data-job-id'), receipt.jobId);
  assert.match(await item.innerText(), /Добавлено: 2/);
  for (const [page, state] of copies) {
    const list = await jobs(page, state);
    assert.equal(list.status(), 200);
    assert.deepEqual((await list.json()).jobs, []);
    const lookup = await jobs(page, state, '/' + encodeURIComponent(receipt.jobId));
    assert.equal(lookup.status(), 404, 'A restored diary must not grant access to another owner’s receipt');
  }
  return 'one completed receipt visible to its submitting owner; both restored identities have empty queues and receive 404 for that receipt';
}

async function prepareDiaries(web, mini, source, base) {
  const backup = await exportDiary(source);
  await web.goto(base);
  await Promise.all([restoreDiary(web, backup), restoreDiary(mini, backup)]);
  const [guest, telegram, original] = await Promise.all([web, mini, source].map(page => diaryState(page, base)));
  assert.deepEqual([guest.identity, telegram.identity, original.identity], ['guest', 'telegram', 'telegram']);
  const health = await web.context().request.get(base + '/api/health');
  assert.equal(health.status(), 200);
  const receipts = await checkImportReceipts(base, source, original, [[web, guest], [mini, telegram]], (await health.json()).storage);

  await web.locator('#main[data-section=overview] .today-focus').waitFor();
  assert.equal(await todayMeetings(web).count(), 0, 'Guests should not see the meetings shortcut on Today');
  const registration = await web.context().request.post(base + '/api/auth/register', {
    headers:{Origin:new URL(base).origin, 'X-Rhythm-Session':guest.sessionBinding},
    data:{login:'qa-parity-' + randomBytes(7).toString('hex'), password:randomBytes(24).toString('hex'),
      keepGuestData:true, revision:guest.revision},
  });
  assert.equal(registration.status(), 200);
  const account = await diaryState(web, base);
  assert.equal(account.identity, 'account');
  assert.equal(new Set([guest, account, telegram, original].map(state => state.sessionBinding)).size, 4);
  for (const field of ['profile', 'entries', 'workouts', 'habits', 'mealSelections', 'favoriteRecipeIds', 'reminder']) {
    for (const copy of [guest, account, telegram]) assert.deepEqual(copy[field], original[field], 'Portable diary field ' + field);
  }
  return receipts;
}

async function snapshot(page, route) {
  await visit(page, route);
  await page.locator('#main').locator(landmarks[route]).first().waitFor();
  // Playwright's previous menu click leaves a mouse over whichever control
  // happens to occupy that spot in this identity's viewport after navigation.
  await page.mouse.move(0, 0);
  if (route === 'about') {
    const native = new URL(page.url()).pathname === '/mini';
    const entry = page.locator('#main [data-host-entry]');
    assert.equal((await entry.innerText()).trim(), native ? 'Вернуться в дневник' : 'Открыть предпросмотр');
    assert.equal(await entry.getAttribute('href'), native ? '#overview' : '/mini');
  }
  await page.evaluate(async () => {
    await document.fonts.ready;
    window.scrollTo(0, 0);
  });
  return page.locator('#main').evaluate(main => {
    const frame = main.getBoundingClientRect();
    // Account controls and Telegram identity live outside <main>. Measure
    // product components relative to their shared content origin.
    const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === 'visible';
    const bounds = el => {
      const rect = el.getBoundingClientRect();
      return [rect.x - frame.x, rect.y - frame.y, rect.width, rect.height].map(Math.round);
    };
    const appearance = el => {
      const css = getComputedStyle(el);
      return [css.color, css.backgroundColor, css.fontFamily, css.fontSize, css.fontWeight, css.borderRadius];
    };
    const elements = selector => [...main.querySelectorAll(selector)].filter(visible);
    const entry = main.querySelector('[data-host-entry]');
    const controls = elements('a, button, input, select, textarea, summary, video, [role=tab]').filter(el => el !== entry).map(el => ({
      tag:el.localName, action:el.dataset.action || '', href:el.getAttribute('href'),
      label:el.getAttribute('aria-label') || el.innerText?.trim() || el.name || '',
      pressed:el.getAttribute('aria-pressed'), disabled:el.matches(':disabled'), bounds:bounds(el), style:appearance(el),
    }));
    return {
      text:entry ? main.innerText.replace(entry.innerText, '[host entry]') : main.innerText,
      width:Math.round(frame.width),
      overflow:document.documentElement.scrollWidth > innerWidth + 1,
      headings:elements('h1,h2,h3').map(el => ({text:el.innerText, bounds:bounds(el), style:appearance(el)})),
      panels:[...main.children].filter(visible).map(el => ({bounds:bounds(el), style:appearance(el)})),
      controls, navigation:[...document.querySelectorAll('.mobile-nav a')].map(a => a.hash),
    };
  });
}

function sameElement(a, b) {
  if (!a?.bounds || !b?.bounds) return isDeepStrictEqual(a, b);
  const {bounds:boxA, ...restA} = a, {bounds:boxB, ...restB} = b;
  // A fractional page origin can round an otherwise
  // identical frame to the adjacent CSS pixel. Text and styling stay exact.
  return isDeepStrictEqual(restA, restB) && boxA.every((n, i) => Math.abs(n - boxB[i]) <= 1);
}

function differences(web, mini) {
  const result = [];
  if (web.overflow || mini.overflow) result.push({field:'horizontal overflow'});
  for (const field of Object.keys(web)) {
    const a = web[field], b = mini[field];
    if (isDeepStrictEqual(a, b)) continue;
    if (Array.isArray(a)) {
      const index = Array.from({length:Math.max(a.length, b.length)}, (_, i) => i)
        .find(i => !sameElement(a[i], b[i]));
      if (index !== undefined) result.push({field, index, web:a[index], telegram:b[index]});
    } else if (field === 'text') {
      const aLines = a.split('\n'), bLines = b.split('\n');
      const index = aLines.findIndex((line, i) => line !== bLines[i]);
      result.push({field, index, web:aLines[index], telegram:bLines[index]});
    } else result.push({field, web:a, telegram:b});
  }
  return result;
}

// Both clients should produce the same results from real HTTP reads/actions.
async function interact(page, telegram) {
  const results = {};
  await visit(page, 'week');
  await page.locator('#main [data-action=week-next]').click();
  await page.locator('[data-action=week-next][aria-pressed=true]').waitFor();
  results.nextPlan = await page.locator('#main').innerText();
  await page.locator('[data-action=week-current]').click();

  await visit(page, 'insights');
  await page.locator('#main [data-action=week-report-open]').first().click();
  await page.locator('#dialog [data-action=week-report-open][data-offset="1"]').click();
  results.report = await page.locator('#dialog .weekly-report-rows').innerText();
  assert.ok(results.report.trim());
  await page.keyboard.press('Escape');

  await visit(page, 'wellness');
  await page.locator('[data-action=measurement-tab][data-kind=body]').click();
  await page.locator('[data-action=measurement-add]').first().click();
  assert.equal(await page.locator('#measurement-form input[name=weightKg]').isVisible(), true);
  results.measurementFields = await page.locator('#measurement-form [name]').evaluateAll(fields => fields.map(field => field.name));
  await page.keyboard.press('Escape');
  await page.locator('[data-action=measurement-tab][data-kind=hrv]').click();

  await visit(page, 'assistant');
  await page.locator('[data-action=assistant-ask]').first().click();
  results.rulesAnswer = await page.locator('.assistant-answer .answer-text').innerText();
  assert.ok(results.rulesAnswer.trim());

  await visit(page, 'lab');
  await page.locator('#main [data-action=lab-all]').click();
  await page.locator('.lab-result').getByText('5/5 пройдено', {exact:true}).waitFor();
  results.scenarios = await page.locator('.lab-result .results-list li').count();
  assert.equal(results.scenarios, 5);
  const original = page.url();
  const dialog = page.locator('#dialog');
  await page.locator('footer a[href="/privacy.html"]').click();
  await dialog.getByRole('heading', {name:'Данные и приватность', exact:true}).waitFor();
  await dialog.locator('a[href="/support.html"]').click();
  await dialog.getByRole('heading', {name:'Помощь с Ритмом', exact:true}).waitFor();
  await dialog.locator('a[href="/privacy.html"]').waitFor();
  results.help = await dialog.locator('.public-reader').innerText();
  await dialog.locator('a[href="/privacy.html"]').click();
  await dialog.locator('a[href="/support.html"]').waitFor();
  results.privacy = await dialog.locator('.public-reader').innerText();
  if (telegram) await page.evaluate(() => window.qaHost.back());
  else await page.keyboard.press('Escape');
  await dialog.waitFor({state:'hidden'});
  assert.equal(page.url(), original);
  return results;
}

async function checkHostInsets(page, output) {
  await visit(page, 'overview');
  // Telegram's SDK publishes these four CSS variables on safe-area updates.
  const workspacePadding = () => page.locator('.workspace').evaluate(el => {
    const css = getComputedStyle(el);
    return [css.paddingTop, css.paddingLeft, css.paddingBottom].map(parseFloat);
  });
  const initial = await workspacePadding();
  await page.evaluate(() => {
    window.qaHost.dark();
    const css = document.documentElement.style;
    css.setProperty('--tg-safe-area-inset-top', '20px');
    css.setProperty('--tg-content-safe-area-inset-top', '8px');
    css.setProperty('--tg-safe-area-inset-left', '9px');
    css.setProperty('--tg-safe-area-inset-bottom', '18px');
  });
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  assert.deepEqual(await workspacePadding(), [initial[0] + 28, initial[1] + 9, initial[2] + 18]);
  assert.ok(await page.locator('.mobile-nav').evaluate(el => parseFloat(getComputedStyle(el).paddingBottom) >= 18));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({path:resolve(output, 'telegram-safe-area-dark.png')});
  await page.reload(); // Restore the host's default light theme and zero insets.
  await page.locator('#main [data-action=checkin]').first().waitFor();
}

// Keep diary facts, session authentication and context preparation on the Go
// server. The provider's capability and answer are local browser fixtures.
async function checkAIConsent(page, surface, output) {
  const provider = {configured:true, provider:'DeepSeek', model:'local-test'};
  let calls = 0;
  const status = async (route, field) => {
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    await route.fulfill({response, json:{...await response.json(), [field]:provider}});
  };
  const statePath = surface === 'telegram' ? '**/api/auth/telegram' : '**/api/state';
  const contextPath = '**/api/ai/context?*';
  const responsePath = '**/api/ai/respond';
  await page.route(statePath, route => status(route, 'ai'));
  await page.route(contextPath, route => status(route, 'status'));
  await page.route(responsePath, async route => {
    calls++;
    const request = route.request().postDataJSON();
    assert.equal(request.consent, true);
    assert.equal(request.task, 'review');
    assert.ok(request.contextToken);
    await route.fulfill({json:{
      provider:'DeepSeek · тест', revision:request.revision, facts:[],
      result:{title:'Проверка итогов недели', summary:'Ответ локального тестового провайдера.', insights:[], nextAction:'plan'},
    }});
  });
  try {
    await visit(page, 'assistant');
    await page.reload();
    await page.locator('[data-action=coach-task][data-task=review]').click();
    await page.locator('#coach-form button[type=submit]').click();
    const consent = page.locator('#coach-consent-form');
    const checkbox = consent.locator('input[name=consent]');
    assert.equal(await checkbox.isChecked(), false);
    const facts = await page.locator('.ai-consent-preview .evidence-list li').allTextContents();
    assert.ok(facts.length > 0);
    await consent.locator('[type=submit]').click();
    assert.equal(calls, 0);
    await page.screenshot({path:resolve(output, surface + '-ai-consent.png')});
    await checkbox.check();
    await consent.locator('[type=submit]').click();
    await page.locator('.coach-answer').getByRole('heading', {name:'Проверка итогов недели'}).waitFor();
    assert.equal(calls, 1);
    return facts;
  } finally {
    for (const path of [statePath, contextPath, responsePath]) await page.unroute(path);
    await page.reload();
    await page.locator('[data-action=rules-helper]').waitFor();
  }
}

async function checkLabButtonContrast(page) {
  const ratio = await page.locator('.lab-summary .button.primary').evaluate(button => {
    const luminance = color => {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map(value => Number(value) / 255);
      const [r, g, b] = channels.map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const css = getComputedStyle(button);
    const [low, high] = [luminance(css.color), luminance(css.backgroundColor)].sort((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  });
  assert.ok(ratio >= 4.5, `Lab action contrast is ${ratio.toFixed(2)}:1, expected at least 4.5:1`);
}

async function compareRoutes(web, mini, dir, suffix, results) {
  for (const route of Object.keys(routes)) {
    const [a, b] = await Promise.all([snapshot(web, route), snapshot(mini, route)]);
    if (route === 'lab') await Promise.all([web, mini].map(checkLabButtonContrast));
    const screenshots = ['web', 'telegram'].map(surface => surface + suffix + '-' + route + '.png');
    await Promise.all([web, mini].map((page, i) =>
      page.screenshot({path:resolve(dir, screenshots[i]), animations:'disabled'})));
    results.push({
      route, title:routes[route].title, headings:a.headings.length, controls:a.controls.length,
      differences:differences(a, b), screenshots,
      pageTextSHA256:digest(a.text), controlsSHA256:digest(JSON.stringify(a.controls)),
    });
  }
}

async function checkAppearance(page, theme) {
  const html = page.locator('html');
  await page.locator('html[data-theme="' + theme + '"]').waitFor();
  const paint = await html.evaluate(root => {
    const css = getComputedStyle(root);
    return {controls:css.colorScheme, background:css.getPropertyValue('--bg').trim(),
      toolbar:document.querySelector('meta[name="theme-color"]').content};
  });
  assert.equal(paint.controls, theme);
  assert.equal(paint.toolbar, paint.background);
  return paint;
}

async function enableDarkAppearance(web, mini) {
  await visit(web, 'exercises');
  const search = web.getByRole('searchbox');
  await search.fill('мост');
  await web.emulateMedia({colorScheme:'dark'});
  const dark = await checkAppearance(web, 'dark');
  assert.equal(await search.inputValue(), 'мост');
  assert.equal(await search.evaluate(el => document.activeElement === el), true);
  await search.fill('');

  // Telegram may deliberately choose the opposite theme to its host OS.
  await mini.emulateMedia({colorScheme:'dark'});
  await checkAppearance(mini, 'light');
  await mini.evaluate(() => window.qaHost.dark());
  await mini.emulateMedia({colorScheme:'light'});
  assert.deepEqual(await checkAppearance(mini, 'dark'), dark);
}

export async function checkSurfaceParity({browser, mini, source, base, output}) {
  const dir = resolve(output, 'surface-parity');
  await mkdir(dir, {recursive:true});
  const context = await browser.newContext({viewport, locale:'ru-RU', colorScheme:'light', reducedMotion:'reduce'});
  const evidence = {
    scope:'Chromium, local Go API, light and dark themes. Registered website account and signed synthetic Telegram iOS host.',
    viewport, routes:[], darkRoutes:[], interactions:[],
    hostDifferences:['Independent identity and account controls', 'Telegram native Back and safe-area insets', 'Browser download or Telegram file save dialog'],
  };
  try {
    const web = await context.newPage();
    const errors = [];
    web.on('pageerror', error => errors.push(error.message));
    await mini.setViewportSize(viewport);
    evidence.importReceipts = await prepareDiaries(web, mini, source, base);
    // Compare two independently restored diaries after a fresh launch.
    await Promise.all([web.reload(), mini.reload()]);
    await Promise.all([web, mini].map(async page => {
      const link = todayMeetings(page);
      await link.waitFor();
      assert.equal(await link.getAttribute('href'), '#gyms?view=meetings');
    }));
    assert.deepEqual(Object.keys(landmarks).sort(), Object.keys(routes).sort(), 'Add a product landmark for every route');
    await compareRoutes(web, mini, dir, '', evidence.routes);
    await enableDarkAppearance(web, mini);
    await compareRoutes(web, mini, dir, '-dark', evidence.darkRoutes);
    const [webResults, miniResults] = await Promise.all([interact(web, false), interact(mini, true)]);
    assert.deepEqual(webResults, miniResults, 'Interactions should return the same facts on each client');
    const [webFacts, miniFacts] = await Promise.all([checkAIConsent(web, 'web', dir), checkAIConsent(mini, 'telegram', dir)]);
    assert.deepEqual(webFacts, miniFacts, 'Identical diaries should disclose the same facts to a provider');
    await checkHostInsets(mini, dir);
    assert.deepEqual(errors, []);
    evidence.interactions = ['One JSON export restored independently in the website and a new Telegram identity', 'Next-week plan preview', 'Prior weekly report',
      'Today shows My Meetings to the registered website account and Telegram member after guest access was checked',
      'Body measurement form', 'Diary question answered via rules', 'Five laboratory scenarios via API',
      'Same AI context, opt-in and answer with an isolated synthetic provider on both clients',
      'Privacy and help readers preserve the route and native Back', 'Telegram theme and safe-area change'];
    assert.deepEqual([...evidence.routes, ...evidence.darkRoutes].filter(route => route.differences.length).map(route => route.route), [],
      'Surface differences are recorded in ' + resolve(dir, 'results.json'));
  } finally {
    await context.close();
    await writeFile(resolve(dir, 'results.json'), JSON.stringify(evidence, null, 2));
  }
}
