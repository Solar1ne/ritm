import assert from 'node:assert/strict';
import test from 'node:test';
import { personalRecords } from '../static/activity-metrics.js';
import { recordValue, workoutStartFormatter } from '../static/workout-records.js';
import { createFeatures } from '../static/features.js';

const today = '2026-11-28';
const workout = (id, overrides = {}) => ({
  id, date: today, startedAt: '2026-11-28T08:00:00Z',
  kind: 'run', source: 'csv', minutes: 30, distanceMeters: 5000, ...overrides,
});

test('records use each saved sport separately across the full server-dated history', () => {
  const past = workout('long', { date: '2025-02-18', minutes: 60, distanceMeters: 8000 });
  const run = workout('fast');
  const ride = workout('ride', { kind: 'cycling', minutes: 120, distanceMeters: 40000 });
  const invalid = [
    workout('tomorrow', { date: '2026-11-29' }), workout('fake-day', { date: '2026-09-31' }),
    workout('impossible', { minutes: 1550 }), workout('too-old', { date: '1969-12-31' }),
    workout('unknown', { kind: 'toString' }), null,
  ];
  const items = [ride, run, past, ...invalid];
  const original = structuredClone(items);
  const [running, cycling] = personalRecords(items, today);
  assert.deepEqual([running.kind, cycling.kind], ['run', 'cycling']);
  assert.equal(running.count, 2);
  assert.deepEqual(running.duration, { value: 3600, workouts: [past] });
  assert.deepEqual(running.distance, { value: 8000, workouts: [past] });
  assert.deepEqual(running.pace, { value: 360, workouts: [run] });
  assert.equal(cycling.distance.value, 40000);
  assert.equal(cycling.pace, null);
  assert.deepEqual(personalRecords(items, undefined), []);
  assert.deepEqual(personalRecords(items, '2026-02-30'), []);
  assert.deepEqual(items, original);
});

test('equal displayed records keep every source and removing a winner reveals the previous best', () => {
  const old = workout('old', { minutes: 20, distanceMeters: 2700 });
  const a = workout('a'), b = workout('b', { distanceMeters: 5000.2 });
  const [sport] = personalRecords([old, a, b], today);
  for (const key of ['duration','distance','pace']) assert.deepEqual(sport[key].workouts, [a,b]);
  assert.equal(personalRecords([old, b], today)[0].distance.workouts[0].id, 'b');
  assert.deepEqual(personalRecords([old], today)[0].distance, { value: 2700, workouts: [old] });
  assert.deepEqual(personalRecords([], today), []);
});

test('missing and zero distance never produce a distance or pace record; units remain explicit', () => {
  for (const distanceMeters of [undefined, null, 0, -1, Infinity, 1000001]) {
    const [sport] = personalRecords([workout('unknown', { distanceMeters })], today);
    assert.equal(sport.duration.value, 1800);
    assert.equal(sport.distance, null);
    assert.equal(sport.pace, null);
  }
  assert.equal(recordValue('duration', 3905), '1 ч 5 мин 5 с');
  assert.equal(recordValue('distance', 999), '999 м');
  assert.equal(recordValue('distance', 12501), '12,501 км');
  assert.equal(recordValue('pace', 359), '5:59 мин/км');
  assert.equal(recordValue('distance', 0), 'менее 1 м');
});

test('records link to the precise saved row, render its start in the application zone and escape IDs', () => {
  const w = workout('with"quote', { startedAt: '2026-11-27T21:30:00Z' });
  const state = { today, timeZone: 'Europe/Moscow', workouts: [w] };
  const html = createFeatures({getState: () => state}).activities();
  assert.match(html, /Личные рекорды/);
  assert.match(html, /data-action="workout-source" data-id="with&quot;quote"/);
  assert.match(html, /id="workout-source-with&quot;quote"/);
  assert.match(workoutStartFormatter(state.timeZone)(w), /28 нояб.*2026.*00:30/);
  const midnight = { ...w, startedAt: '2026-11-27T21:00:00Z' };
  assert.doesNotMatch(workoutStartFormatter(state.timeZone)(midnight), /00:00/);
  assert.match(workoutStartFormatter(state.timeZone)({ ...midnight, source: 'manual' }), /00:00/);
  assert.doesNotMatch(html, /data-id="with"quote"/);
});
