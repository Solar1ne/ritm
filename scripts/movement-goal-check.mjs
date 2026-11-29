import { importedState } from './import-check-helpers.mjs';
// Run against an isolated, local Rhythm server with synthetic guest diaries.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { addDays } from '../frontend/static/format.js';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.RHYTHM_URL || 'http://127.0.0.1:18081';
assert.ok(['127.0.0.1', 'localhost'].includes(new URL(base).hostname));
const evidence = process.env.RHYTHM_EVIDENCE_DIR;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const contexts = [], errors = [], checks = [];
const check = name => { checks.push(name); console.log('PASS', name); };
async function send(ctx, path, method = 'GET', current, data = {}) {
  const response = await ctx.request.fetch(base + path, {
    method,
    ...(current ? { headers: { Origin: base, 'X-Rhythm-Session': current.sessionBinding } } : {}),
    ...(method === 'GET' ? {} : { data: { revision: current.revision, ...data } }),
  });
  if (path === '/api/import') return importedState(ctx, base, current, response);
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}
try {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, reducedMotion: 'reduce' }); contexts.push(ctx);
  const page = await ctx.newPage(); page.setDefaultTimeout(8500);
  page.on('pageerror', err => errors.push(err.message));
  let state = await send(ctx, '/api/state');
  state = await send(ctx, '/api/profile', 'POST', state, { profile: { name: 'UI fixture Недельная цель', goal: 'tone', experience: 'beginner', minutes: 45, days: [0, 2, 4] } });
  const day = state.today;
  const csv = `id,date,kind,minutes,distance\ngoal-run,${day},running,20,2500\ngoal-missing,${day},running,20,\ngoal-walk,${day},walking,20,3000\n`;
  await send(ctx, '/api/import', 'POST', state, { format: 'csv', content: csv });
  await page.goto(base + '/#activities', { waitUntil: 'networkidle' });
  const card = page.locator('.movement-goal');
  const edit = () => card.locator('[data-action=movement-goal-edit]').click();
  const save = async () => { await page.locator('#movement-goal-form button[type=submit]').click(); await page.locator('dialog').waitFor({ state: 'hidden' }); };
  await edit();
  await page.getByLabel('Что отслеживать').selectOption('distance');
  await page.getByLabel('Километров в неделю').fill('5');
  await page.getByLabel('Вид движения').selectOption('run');
  await save();
  assert.match(await card.innerText(), /Осталось 2,5 км/);
  assert.match(await card.innerText(), /без дистанции за эту неделю: 1/);
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await card.getByRole('progressbar').getAttribute('aria-valuetext'), '2,5 из 5 км · Бег');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check('Mobile diary retains sport-specific distance after reload and identifies unknown distance');
  await edit();
  await page.getByLabel('Что отслеживать').selectOption('count');
  await page.getByLabel('Тренировок в неделю').fill('2');
  await page.getByLabel('Вид движения').selectOption('');
  await save();
  assert.match(await card.innerText(), /Цель достигнута/);
  assert.equal(await card.getByRole('progressbar').getAttribute('aria-valuetext'), '3 из 2 трен. · Все виды движения');
  check('Changing metric and sports recomputes progress from existing workouts');

  const exported = await send(ctx, '/api/export', 'GET', await send(ctx, '/api/state'));
  const previous = addDays(exported.currentWeekStart, -7);
  exported.movementGoals.unshift({ weekStart: previous, goal: { metric: 'minutes', target: 60, kind: 'walk' } });
  const destination = await browser.newContext(); contexts.push(destination);
  let restored = await send(destination, '/api/restore', 'POST', await send(destination, '/api/state'), { backup: exported });
  restored = await send(destination, '/api/import', 'POST', restored, { format: 'csv', content: `id,date,kind,minutes\nprevious,${previous},walking,65\n` });
  assert.equal(restored.movementProgress[1].actual, 65);
  const second = await destination.newPage(); second.on('pageerror', err => errors.push(err.message));
  await second.goto(base + '/#activities', { waitUntil: 'networkidle' });
  await second.locator('.movement-goal summary').click();
  assert.match(await second.locator('.movement-goal-history').innerText(), /65 из 60 мин · Прогулка/);
  await second.getByRole('button', { name: 'Изменить цель' }).click();
  await second.locator('[data-action=movement-goal-clear]').click();
  await second.locator('#movement-goal-clear-form button[type=submit]').click();
  await second.getByRole('button', { name: 'Задать цель' }).waitFor();
  await second.locator('.movement-goal summary').click();
  assert.match(await second.locator('.movement-goal-history').innerText(), /65 из 60 мин/);
  assert.equal((await send(ctx, '/api/state')).movementProgress[0].goal.metric, 'count');
  check('Restore, historical results and confirmed clear preserve prior targets and isolate accounts');
  assert.deepEqual(errors, []);
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ passed: true, checks }, null, 2));
  }
} finally {
  try {
    for (const ctx of contexts) {
      const state = await send(ctx, '/api/state');
      if (state.profile?.name === 'UI fixture Недельная цель') await send(ctx, '/api/data', 'DELETE', state);
    }
  } finally { await browser.close(); }
}
