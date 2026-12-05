import { importedState } from './import-check-helpers.mjs';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { addDays, monday } from '../frontend/static/format.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.RHYTHM_URL || 'http://127.0.0.1:18081';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const out = process.env.RHYTHM_EVIDENCE_DIR || await mkdtemp(join(tmpdir(), 'rhythm-trends-'));
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const errors = [], writes = [], checks = [];
const source = await browser.newContext(), target = await browser.newContext();
const page = await target.newPage();
page.on('pageerror', e => errors.push(e.message));
const check = label => { checks.push(label); console.log('PASS', label); };
async function current(context) {
  const response = await context.request.get(`${base}/api/state`);
  assert.equal(response.status(), 200);
  return response.json();
}
async function post(context, path, before, fields) {
  const response = await context.request.post(base + path, { headers: { Origin: base, 'X-Rhythm-Session': before.sessionBinding }, data: { revision: before.revision, ...fields } });
  if (path === '/api/import') return importedState(context, base, before, response);
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}
try {
  const name = 'UI fixture Тренды';
  const sourceState = await post(source, '/api/profile', await current(source), { profile: { name, goal: 'tone', experience: 'beginner', days: [0, 2, 4], minutes: 45 } });
  const response = await source.request.get(base + '/api/export', { headers: { 'X-Rhythm-Session': sourceState.sessionBinding } });
  assert.equal(response.status(), 200);
  const backup = await response.json(), date = offset => addDays(sourceState.today, offset);
  backup.entries = [[-33, 3, 2], [-8, 6, 4], [-7, 0, 6], [-2, 8, 4], [0, 24, 10]].map(([i, sleep, fatigue]) =>
    ({ id: 'trends' + i, date: date(i), status:'wellbeing', sleep, fatigue }));
  const template = backup.weeks[0];
  backup.weeks = [...new Set(backup.entries.map(entry => monday(entry.date)))].sort().map(weekStart => {
    const week = structuredClone(template);
    week.weekStart = week.plan.weekStart = weekStart;
    for (const session of week.plan.sessions) session.id = session.date = addDays(weekStart, session.day);
    return week;
  });
  const state = await post(target, '/api/restore', await current(target), { backup });
  const csv = `id,date,kind,minutes\ntrends-prior,${date(-8)},walking,15\ntrends-first,${date(-2)},walking,20\ntrends-second,${date(-2)},running,10\n`;
  await post(target, '/api/import', state, { format:'csv', content:csv, completePlanned:false });
  const before = await current(target);
  page.on('request', req => { if (new URL(req.url()).origin === base && !['GET','HEAD'].includes(req.method())) writes.push(req.url()); });
  await page.goto(base + '/#insights', { waitUntil:'networkidle' });
  const panel = page.getByRole('region', { name:'Сравнение периодов' });
  const quantities = panel.locator('.trends-quantity');
  const select = async label => {
    const button = panel.getByRole('button', { name:label, exact:true });
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await button.evaluate(b => b === document.activeElement), true);
  };
  await panel.waitFor();
  assert.deepEqual(await quantities.allTextContents(), ['4 ч','6 ч']);
  assert.deepEqual(await panel.locator('.trends-count').allTextContents(), ['2 из 7 дней с отметкой','1 из 7 дней с отметкой']);
  await panel.locator('summary').click();
  assert.equal(await panel.locator('tbody tr').count(), 7);
  assert.match(await panel.locator('tbody tr').first().innerText(), /0 ч/);
  assert.match(await panel.locator('tbody').innerText(), /Нет записей/);
  check('Sleep includes a recorded zero, excludes today, displays coverage and exact values for sparse weeks');
  await select('Усталость');
  assert.deepEqual(await quantities.allTextContents(), ['5 из 10','4 из 10']);
  await select('Тренировки');
  assert.deepEqual(await quantities.allTextContents(), ['2','1']);
  await select('Минуты');
  assert.deepEqual(await quantities.allTextContents(), ['30 мин','15 мин']);
  await select('28 дней');
  assert.deepEqual(await quantities.allTextContents(), ['45 мин','0 мин']);
  assert.match(await panel.getByRole('status').innerText(), /нужны записи в обоих периодах/);
  await select('Сон');
  assert.deepEqual(await quantities.allTextContents(), ['4,7 ч','3 ч']);
  await panel.locator('summary').click();
  assert.equal(await panel.locator('tbody tr').count(), 4);
  check('All four metrics update in place; monthly comparison uses four seven-day buckets and retains keyboard focus');
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({ width, height:900 });
    await panel.scrollIntoViewIfNeeded();
    assert.equal(await panel.evaluate(p => p.scrollWidth <= p.clientWidth + 1), true, 'panel overflow at ' + width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'page overflow at ' + width);
    assert.equal(await panel.getByRole('button').evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44 && node.getBoundingClientRect().width >= 44)), true);
    if (width === 390 || width === 1440) {
      await panel.locator('summary').click();
      await panel.screenshot({ path:resolve(out, 'trends-' + width + '.png') });
      await panel.locator('summary').click();
    }
  }
  await page.emulateMedia({colorScheme:'dark'});
  await page.locator('html[data-theme=dark]').waitFor();
  await panel.screenshot({ path:resolve(out, 'trends-dark.png') });
  check('Graph and exact-value table fit mobile and desktop viewports at 320/390/768/1440px');
  assert.deepEqual(await current(target), before);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  check('Browsing is read-only and produces no page errors');
  await writeFile(resolve(out, 'browser.json'), JSON.stringify({ checks, errors, writes }, null, 2) + '\n');
} finally {
  try {
    for (const context of [target,source]) {
      const record = await current(context);
      if (record.profile?.name !== 'UI fixture Тренды') continue;
      const cleaned = await context.request.delete(base + '/api/data', { headers: { 'X-Rhythm-Session':record.sessionBinding }, data:{ revision:record.revision } });
      assert.equal(cleaned.status(), 200);
    }
  } finally { await browser.close(); }
}
