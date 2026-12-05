import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePeriods, createTrends } from '../static/trends.js';

test('uses contiguous completed calendar dates across New Year and excludes today and older records', () => {
  const state = { today: '2025-01-04', entries: [
    { date: '2024-12-20', sleep: 18 }, { date: '2024-12-21', sleep: 8 },
    { date: '2024-12-27', sleep: 4 }, { date: '2024-12-28', sleep: 0 },
    { date: '2025-01-03', sleep: 8 }, { date: '2025-01-04', sleep: 24 },
  ] };
  const comparison = comparePeriods(state, 7, 'sleep');
  assert.deepEqual(comparison.prior, { from: '2024-12-21', through: '2024-12-27', count: 2, length: 7, value: 6 });
  assert.deepEqual(comparison.recent, { from: '2024-12-28', through: '2025-01-03', count: 2, length: 7, value: 4 });
  assert.equal(comparison.delta, -2);
  assert.equal(comparison.buckets.length, 7);
  assert.equal(comparison.buckets[0].recent.value, 0);
  assert.equal(comparison.buckets[1].recent.value, null);
});

test('daily measurements use the last non-null value of each field and keep both denominators independent', () => {
  const state = { today: '2024-03-02', entries: [
    { date: '2024-02-28', sleep: 6, fatigue: 2 }, { date: '2024-02-28', sleep: 0, fatigue: null },
    { date: '2024-02-29', sleep: 8 }, { date: '2024-02-29', fatigue: 4 }, { date: '2024-03-01', fatigue: 3 },
  ] };
  const sleep = comparePeriods(state, 28, 'sleep'), fatigue = comparePeriods(state, 28, 'fatigue');
  assert.equal(sleep.recent.value, 4);
  assert.equal(sleep.recent.count, 2);
  assert.equal(fatigue.recent.value, 3);
  assert.equal(fatigue.recent.count, 3);
  assert.equal(sleep.delta, null);
  assert.equal(sleep.buckets.length, 4);
  assert.equal(sleep.buckets[3].recent.from, '2024-02-24');
  assert.equal(sleep.buckets[3].recent.through, '2024-03-01');
  assert.equal(sleep.buckets[3].recent.value, 4);
  assert.equal(sleep.buckets[3].prior.value, null);
});

test('weekly summaries weight observed days equally even with sparse, unevenly populated weeks', () => {
  const comparison = comparePeriods({ today:'2024-03-02', entries:[
    { date:'2024-02-04', sleep:6 }, { date:'2024-02-24', sleep:9 }, { date:'2024-02-25', sleep:9 }, { date:'2024-02-26', sleep:8 },
  ] }, 28, 'sleep');
  assert.equal(comparison.recent.value, 8);
});

test('workout aggregates count recorded sessions, not plan check-ins, and preserve distinct days and gaps', () => {
  const state = { today: '2026-11-18', entries: [{ date: '2026-11-16', status: 'done', sessionId: 'planned' }], workouts: [
    { date: '2026-11-09', source: 'csv', minutes: 15 }, { date: '2026-11-16', source: 'tcx', minutes: 20, sessionId: 'planned' },
    { date: '2026-11-16', source: 'manual', minutes: 10 }, { date: '2026-11-18', source: 'csv', minutes: 100 },
  ] };
  const count = comparePeriods(state, 7, 'workouts'), minutes = comparePeriods(state, 7, 'minutes');
  assert.equal(count.recent.value, 2);
  assert.equal(count.recent.count, 1);
  assert.equal(count.delta, 1);
  assert.equal(minutes.prior.value, 15);
  assert.equal(minutes.recent.value, 30);
  assert.equal(minutes.delta, 15);
  assert.equal(minutes.buckets[0].recent.count, 0);
  assert.equal(comparePeriods({ today: state.today }, 7, 'minutes').delta, null);
});

test('requires a valid server date and known inputs, never falls back to this device clock', () => {
  for (const today of [undefined, null, '', '2026-02-29', '2024-13-99', '2026-11-18T10:00:00Z']) {
    assert.equal(comparePeriods({ today }, 7, 'sleep'), null);
  }
  assert.throws(() => comparePeriods({ today: '2026-11-18' }, 30, 'sleep'), RangeError);
  assert.throws(() => comparePeriods({ today: '2026-11-18' }, 7, 'constructor'), RangeError);
});

test('switching period or metric redraws read-only data; scope reset restores the default and gaps have a text alternative', () => {
  let renders = 0, state = { today:'2026-11-18' };
  const trends = createTrends({ getState: () => state, render: () => renders++ });
  assert.match(trends.view(), /0 из 7 дней с отметкой/);
  assert.match(trends.view(), /Даты и значения по дням/);
  assert.equal(trends.handleClick('trends-period', { dataset: { days: '28' } }), true);
  assert.equal(trends.handleClick('trends-metric', { dataset: { metric: 'minutes' } }), true);
  assert.match(trends.view(), /data-days="28" aria-pressed="true"/);
  assert.match(trends.view(), /data-metric="minutes" aria-pressed="true"/);
  assert.match(trends.view(), /0 из 28 дней с тренировками/);
  assert.match(trends.view(), /Даты и значения по неделям/);
  assert.match(trends.view(), /Нет записей/);
  for (const value of ['bogus','constructor','__proto__','minutes']) trends.handleClick('trends-metric', { dataset: { metric: value } });
  assert.equal(trends.handleClick('history-period', { dataset: {} }), false);
  assert.equal(renders, 2);
  trends.reset();
  assert.match(trends.view(), /data-days="7" aria-pressed="true"/);
  assert.match(trends.view(), /data-metric="sleep" aria-pressed="true"/);
  state = {};
  assert.match(trends.view(), /Ожидаем календарную дату сервера/);
});
