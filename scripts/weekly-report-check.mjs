import { importedState } from './import-check-helpers.mjs';
// The diary, goal, check-in, report and downloaded file use the real local app.
// Only the provider-availability flag can be enabled synthetically for AI navigation.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { addDays } from '../frontend/static/format.js';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.RHYTHM_URL || 'http://127.0.0.1:18081';
assert.ok(['127.0.0.1','localhost'].includes(new URL(base).hostname));
const evidence = process.env.RHYTHM_EVIDENCE_DIR;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', acceptDownloads: true });
const page = await ctx.newPage();
page.setDefaultTimeout(10000);
const checks = [], errors = [], modelRequests = [];
const mark = description => { checks.push(description); console.log('PASS', description); };
const profileName = 'UI fixture Недельный отчёт';
const habitName = 'Личное название для проверки';
page.on('pageerror', error => errors.push(error.message));
page.on('request', req => {
  const url = new URL(req.url());
  if (url.pathname.startsWith('/api/ai/') || (url.origin !== base && ['fetch', 'xhr'].includes(req.resourceType()))) {
    modelRequests.push(req.method() + ' ' + url.pathname);
  }
});
async function state() {
  const response = await ctx.request.get(base + '/api/state');
  assert.equal(response.status(), 200);
  return response.json();
}
async function write(path, current, fields, method = 'POST') {
  const response = await ctx.request.fetch(base + path, {
    method, headers: { Origin: base, 'X-Rhythm-Session': current.sessionBinding },
    data: { revision: current.revision, ...fields },
  });
  if (path === '/api/import') return importedState(ctx, base, current, response);
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}
async function downloadReport(expectedStart) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Скачать отчёт (.txt)' }).click(),
  ]);
  assert.equal(download.suggestedFilename(), `ritm-week-${expectedStart}.txt`);
  const body = await text(await download.createReadStream());
  assert.ok(!body.includes(profileName));
  assert.ok(!body.includes(habitName));
  return body;
}
async function fits() {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
    (!document.querySelector('dialog[open]') || document.querySelector('dialog[open]').scrollWidth <= innerWidth)), '390px content overflow');
}
try {
  let current = await write('/api/profile', await state(), { profile: { name: profileName, goal: 'tone', experience: 'beginner', days: [0, 2, 4], minutes: 30 } });
  const week = current.currentWeekStart, previous = addDays(week, -7), today = current.today;
  current = await write('/api/entries', current, { entry: { id: 'report-plan-mark', date: week, sessionId: week, status: 'done', sleep: 7.5, fatigue: 3 } });
  current = await write('/api/import', current, { format: 'csv', content: `id,date,kind,minutes\nthis-week,${today},walking,27\nlast-week,${previous},running,42\n` });
  current = await write('/api/habits', current, { habit: { id: randomUUID(), name: habitName, startDate: today, weeklyTarget: 3 } });
  current = await write('/api/movement-goal', current, { weekStart: week, goal: { metric: 'minutes', target: 60, kind: 'walk' } });

  await page.goto(base + '/#overview', { waitUntil: 'networkidle' });
  const card = page.getByRole('region', { name: 'Мои цели' });
  assert.match(await card.innerText(), /27 из 60 мин · Прогулка/);
  await card.getByRole('button', { name: habitName }).click();
  await card.locator('[data-action=habit-check][aria-pressed=true]').waitFor();
  assert.deepEqual((await state()).habits[0].dates, [today]);
  await page.reload({ waitUntil: 'networkidle' });
  await card.locator('[data-action=habit-check][aria-pressed=true]').waitFor();
  await fits();
  mark('Today updates a real habit and retains both check-in and weekly movement progress after reload on mobile');

  await page.goto(base + '/#insights', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Отчёт за неделю', exact: true }).click();
  await page.locator('.weekly-report-rows').waitFor();
  await fits();
  let report = await downloadReport(week);
  for (const line of [`${week} — ${today}`, 'Тренировки в журнале: 1 · записано минут: 27', 'Выполнено занятий по плану: 1', 'Средний сон: 7,5 ч · дней с данными: 1', 'Средняя усталость: 3 из 10 · дней с данными: 1', 'Отметки привычек: 1', 'Цель движения: 27 из 60 мин · Прогулка']) {
    assert.ok(report.split('\n').includes(line), line);
  }
  await page.locator('.weekly-report-tabs [data-offset="1"]').click();
  await page.locator('.weekly-report-tabs [data-offset="1"][aria-pressed=true]').waitFor();
  report = await downloadReport(previous);
  assert.match(report, /Тренировки в журнале: 1 · записано минут: 42/);
  assert.match(report, /Выполнено занятий по плану: 0/);
  assert.match(report, /Отметки привычек: 0/);
  assert.match(report, /Средний сон: Нет отметок/);
  assert.ok(!report.includes('Цель движения'));
  await page.getByRole('dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();
  await page.getByRole('dialog').waitFor({ state: 'hidden' });
  mark('Downloaded weekly text matches both selected weeks and excludes the profile name and habit title');

  if (!current.ai?.configured) {
    await page.route(base + '/api/state', async route => {
      const response = await route.fetch(), body = await response.json();
      await route.fulfill({ response, json: { ...body, ai: { ...body.ai, configured: true } } });
    });
  }
  // A fresh navigation loads the current provider-availability flag as a real app launch would.
  await page.goto(base + '/#overview');
  await page.reload({ waitUntil: 'networkidle' });
  await card.getByRole('button', { name: 'Обсудить неделю с ИИ' }).click();
  await page.waitForURL(base + '/#assistant');
  await page.locator('.coach-task[data-task=review][aria-pressed=true]').waitFor();
  const message = await page.locator('#coach-form [name=message]').inputValue();
  assert.match(message, /движении и привычках/);
  assert.match(message, /следующий шаг/);
  assert.equal(await page.getByRole('dialog').count(), 0);
  await fits();
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator('.coach-task[data-task=ask][aria-pressed=true]').waitFor();
  assert.equal(await page.locator('#coach-form [name=message]').inputValue(), '');
  assert.deepEqual(modelRequests, []);
  assert.deepEqual(errors, []);
  mark('Weekly review opens a prefilled AI task, never sends a request, and clears the draft after reload');
  if (evidence) {
    await mkdir(evidence, { recursive: true });
    await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ passed: true, checks }, null, 2));
  }
} finally {
  try {
    const current = await state();
    if (current.profile?.name === profileName) await write('/api/data', current, {}, 'DELETE');
  } finally { await browser.close(); }
}
