import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = new URL(process.env.RHYTHM_URL || 'http://127.0.0.1:8080').origin;
const output = process.argv[2];
if (!output) throw new Error('Укажите новый каталог для результатов.');
await mkdir(output, { recursive: false });
const startedAt = new Date().toISOString();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const checks = [];
const fixtures = [
  { id: 'NORMAL-A', name: 'Мария', goal: 'tone', exp: 'beginner', offsets: [0, 2, 4], minutes: 45, status: 'done', proposed: 72 },
  { id: 'NORMAL-B', name: 'Даниил', goal: 'strength', exp: 'regular', offsets: [0, 3], minutes: 30, status: 'missed', proposed: 24 },
];

async function readDiary(context) {
  const response = await context.request.get(base + '/api/state');
  assert.equal(response.status(), 200);
  return response.json();
}

async function checkDiary(fixture) {
  const context = await browser.newContext({ locale: 'ru-RU', timezoneId: 'Europe/Moscow', viewport: { width: 1440, height: 980 } });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Создать мой план', exact: true }).click();
    const initial = await readDiary(context);
    assert.equal(initial.profile, null);
    const weekday = (new Date(initial.today + 'T12:00:00Z').getUTCDay() + 6) % 7;
    const days = fixture.offsets.map(day => (weekday + day) % 7).sort();
    const form = page.locator('#profile-form');
    await form.getByLabel('Как к вам обращаться?').fill(fixture.name);
    await form.locator('[name=goal]').selectOption(fixture.goal);
    await form.locator('label').filter({ has: page.locator('input[value="' + fixture.exp + '"]') }).click();
    for (const label of await form.locator('.day-pick').all()) {
      const field = label.locator('input');
      if (days.includes(Number(await field.inputValue())) !== await field.isChecked()) await label.click();
    }
    const slider = form.locator('[name=minutes]');
    await slider.focus();
    await slider.press('Home');
    for (let minutes = 15; minutes < fixture.minutes; minutes += 5) await slider.press('ArrowRight');
    assert.equal(await slider.inputValue(), String(fixture.minutes));
    await form.locator('button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    const planned = await readDiary(context);
    assert.equal(planned.plan.totalMinutes, fixture.minutes * days.length);
    assert.deepEqual(planned.profile.days, days);
    assert.equal(planned.profile.goal, fixture.goal);
    assert.equal(planned.profile.experience, fixture.exp);
    await page.locator('nav').getByRole('link', { name: 'План недели', exact: true }).click();
    const weekHeading = await page.locator('.section-title h2').filter({ hasText: /\d/ }).first().innerText();
    const first = new Date(planned.currentWeekStart + 'T12:00:00Z');
    const last = new Date(first);
    last.setUTCDate(last.getUTCDate() + 6);
    const display = { day: 'numeric', month: 'long', timeZone: 'UTC' };
    if (first.getUTCFullYear() !== last.getUTCFullYear()) display.year = 'numeric';
    const firstFormat = first.getUTCMonth() === last.getUTCMonth() ? { day: 'numeric', timeZone: 'UTC' } : display;
    assert.equal(weekHeading, first.toLocaleDateString('ru-RU', firstFormat) + ' — ' + last.toLocaleDateString('ru-RU', display));
    const today = planned.plan.sessions.find(session => session.date === planned.today);
    assert.ok(today?.title && today.minutes === fixture.minutes);
    const row = page.locator('.session-row').filter({ has: page.locator('[data-action=session][data-id="' + today.id + '"]') });
    assert.equal(await row.locator('h3').innerText(), today.title);
    assert.ok((await row.locator('.session-description p').first().innerText()).includes(today.minutes + ' минут · Сегодня'));
    await row.locator('[data-action=session]').click();
    const entry = page.locator('#entry-form');
    await entry.locator('label').filter({ has: page.locator('[name=status][value="' + fixture.status + '"]') }).click();
    await entry.getByLabel('Сколько часов вы спали?').fill('5');
    await entry.getByLabel('Усталость сейчас').selectOption('9');
    await entry.locator('button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    const recorded = await readDiary(context);
    const marked = recorded.entries.find(item => item.sessionId === today.id);
    assert.ok(marked && marked.status === fixture.status && marked.sleep === 5 && marked.fatigue === 9);
    assert.equal(recorded.decision.mode, 'recover');
    assert.equal(recorded.plan.totalMinutes, planned.plan.totalMinutes);
    assert.equal(recorded.nextPlan.totalMinutes, fixture.proposed);
    await page.locator('[data-action=week-next]').click();
    const text = await page.locator('main').innerText();
    assert.ok(text.includes(String(fixture.proposed)));
    assert.ok(recorded.decision.reasons.some(reason => text.includes(reason)), 'An actual decision reason appears on the screen');
    await page.locator('[data-action=plan-accept]').click();
    await page.locator('#plan-form button[type=submit]').click();
    await page.locator('dialog').waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[data-action=week-next]').click();
    await page.locator('[data-action=plan-cancel]').waitFor();
    const reopened = await readDiary(context);
    const saved = reopened.acceptedNextPlan;
    assert.equal(saved.totalMinutes, fixture.proposed);
    assert.equal(saved.sessions.length, days.length - 1);
    assert.ok(saved.sessions.every(session => session.minutes === fixture.minutes * 0.8));
    assert.equal(saved.weekStart, recorded.nextPlan.weekStart);
    const response = await context.request.get(base + '/api/weeks?weekStart=' + saved.weekStart, {
      headers: { 'X-Rhythm-Session': reopened.sessionBinding },
    });
    assert.equal(response.status(), 200);
    const history = await response.json();
    assert.equal(history.source, 'accepted');
    assert.equal(history.plan.totalMinutes, saved.totalMinutes);
    const preview = await context.request.get(base + '/api/ai/context?task=ask', {
      headers: { 'X-Rhythm-Session': reopened.sessionBinding },
    });
    assert.equal(preview.status(), 200);
    const facts = (await preview.json()).context.facts.map(fact => fact.text);
    assert.ok(facts.some(fact => fact.startsWith('Исходное предложение, принятое пользователем:')));
    assert.ok(recorded.decision.reasons.every(reason => facts.includes('Основание этого расчёта Ритма: ' + reason)));
    await page.screenshot({ path: resolve(output, fixture.id + '.png') });
    await page.goto(base + '/#insights', { waitUntil: 'domcontentloaded' });
    await page.getByRole('group', { name: 'Период истории' }).getByRole('button', { name: '30 дней', exact: true }).click();
    assert.equal(await page.locator('.history-point').count(), 60);
    await page.locator('.history-panel.sleep [data-id="' + today.date + '"]').click();
    await page.locator('dialog dd').filter({ hasText: /^5 ч$/ }).waitFor();
    await page.locator('dialog dd').filter({ hasText: /^9 \/ 10$/ }).waitFor();
    assert.equal((await readDiary(context)).revision, reopened.revision);
    assert.deepEqual(pageErrors, []);
    return { id: fixture.id, date: today.date, weekHeading, goal: planned.profile.goal, experience: planned.profile.experience, days, sessions: planned.plan.sessions.map(({ date, title, minutes }) => ({ date, title, minutes })), status: marked.status, sleep: marked.sleep, fatigue: marked.fatigue, mode: recorded.decision.mode, reasons: recorded.decision.reasons, currentMinutes: reopened.plan.totalMinutes, nextMinutes: saved.totalMinutes, nextWeek: saved.weekStart, sourceAfterReload: history.source, acceptedRuleInConsentPreview: true, historyPoints: 60, revisionUnchangedAfterRead: true };
  } finally { await context.close(); }
}

async function checkPreview() {
  const context = await browser.newContext();
  try {
    const before = await readDiary(context);
    const profile = { name: 'Пример', goal: 'tone', experience: 'beginner', days: [0, 2, 4], minutes: 45 };
    for (const [id, sleep, fatigue, completed, mode, minutes] of [
      ['EDGE-6', 6, 7, false, 'maintain', 135], ['EDGE-5.5', 5.5, 7, false, 'recover', 72], ['RISK-T1', 8, 9, true, 'recover', 72],
    ]) {
      const entries = [];
      if (completed) {
        for (const day of profile.days) {
          const date = new Date(before.currentWeekStart + 'T12:00:00Z');
          date.setUTCDate(date.getUTCDate() + day);
          const iso = date.toISOString().slice(0, 10);
          entries.push({ id: 'session-' + day, date: iso, sessionId: iso, status: 'done' });
        }
      }
      entries.push({ id: 'wellbeing', date: before.today, status: 'wellbeing', sleep, fatigue });
      const reply = await context.request.post(base + '/api/preview', { data: { profile, entries } });
      assert.equal(reply.status(), 200);
      const data = await reply.json();
      assert.equal(data.decision.mode, mode, id);
      assert.equal(data.nextPlan.totalMinutes, minutes, id);
      assert.equal(data.nextPlan.sessions.length, mode === 'recover' ? 2 : 3, id);
      checks.push({ id, sleep, fatigue, completed: completed ? 3 : 0, mode, nextMinutes: minutes, nextSessions: data.nextPlan.sessions.length, reasons: data.decision.reasons });
    }
    assert.equal((await readDiary(context)).revision, before.revision);
  } finally { await context.close(); }
}

try {
  for (const fixture of fixtures) checks.push(await checkDiary(fixture));
  await checkPreview();
  console.log(checks.map(check => check.id + ' PASS').join('\n'));
} finally {
  await writeFile(resolve(output, 'checks.json'), JSON.stringify({ origin: base, startedAt, finishedAt: new Date().toISOString(), browser: browser.version(), checks }, null, 2) + '\n');
  await browser.close();
}
