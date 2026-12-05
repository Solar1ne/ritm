import test from 'node:test';
import assert from 'node:assert/strict';
import { todayGoals } from '../static/today-goals.js';
import { weeklyReport, reportText, reportDialog } from '../static/weekly-report.js';
import { createCoach } from '../static/coach.js';

const state = {
  today: '2026-01-02', profile: { name: 'PRIVATE USER' }, sessionBinding: 'PRIVATE SESSION',
  habits: [
    { id: 'a', name: '<img src=x>', startDate: '2025-12-30', dates: ['2025-12-30', '2026-01-02'] },
    { id: 'b', name: 'PRIVATE HABIT', archived: true, startDate: '2025-12-26', dates: ['2025-12-28', '2026-01-01'] },
    { id: 'c', name: 'FUTURE HABIT', startDate: '2026-01-05', dates: [] },
  ],
  entries: [
    { date: '2025-12-30', sleep: 8 }, { date: '2025-12-30', sleep: 6, fatigue: 4 },
    { date: '2025-12-31', sleep: 0, sessionId: 'x', status: 'done' }, { date: '2026-01-04', sleep: 14 },
  ],
  workouts: [{ date: '2025-12-29', minutes: 15 }, { date: '2026-01-05', minutes: 60 }],
  movementProgress: [{ weekStart: '2025-12-29', goal: { metric: 'distance', kind: 'walk', target: 10 }, actual: 0, missingDistance: 1 }],
};

test('weekly recap uses observed days, includes archived checks and stops at server today', () => {
  const report = weeklyReport(state);
  assert.equal(report.start, '2025-12-29');
  assert.equal(report.through, '2026-01-02');
  const text = reportText(report);
  for (const value of ['записано минут: 15', 'занятий по плану: 1', '3 ч · дней с данными: 2', '4 из 10 · дней с данными: 1', 'Отметки привычек: 3', 'без дистанции: 1']) assert.ok(text.includes(value), value);
  assert.doesNotMatch(text, /PRIVATE|<img|FUTURE|undefined/);
  assert.equal(weeklyReport(state, 1).through, '2025-12-28');
  assert.match(reportText(weeklyReport(state, 1)), /Средний сон: Нет отметок/);
  for (const offset of [-1, 4, 1.1, NaN]) assert.equal(weeklyReport(state, offset), null);
  assert.doesNotMatch(reportDialog(state, 1, () => ''), /PRIVATE|<img/);
});

test('today links use explicit desired marks and exclude private archives and future habits', () => {
  const html = todayGoals(state);
  assert.match(html, /data-action="habit-check" data-id="a" data-date="2026-01-02" data-done="false" aria-pressed="true"/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.match(html, /1 из 1 отмечено/);
  assert.doesNotMatch(html, /<img|PRIVATE|FUTURE|coach-week-review/);
  assert.match(html, /week-report-open/);
  assert.match(todayGoals({ ...state, habits: [], ai: { configured: true } }), /coach-week-review/);
});

test('weekly AI shortcut opens an editable review without contacting the provider', async () => {
  const destinations = [];
  const coach = createCoach({ getState: () => ({ ...state, ai: { configured: true } }), navigate: route => destinations.push(route) });
  await coach.handleClick('coach-week-review', { dataset: {} });
  assert.deepEqual(destinations, ['assistant']);
  assert.match(coach.view(), /data-task="review" aria-pressed="true"/);
  assert.match(coach.view(), /Как идёт моя неделя/);
  assert.doesNotMatch(coach.view(), /PRIVATE HABIT/);
});
