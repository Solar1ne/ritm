import test from 'node:test';
import assert from 'node:assert/strict';
import { movementGoalSummary, movementGoalView } from '../static/movement-goal.js';

const current = { weekStart: '2026-10-12', goal: { metric: 'distance', kind: 'run', target: 10 }, actual: 7.5, missingDistance: 1 };

test('movement renders progress, missing measurements and the actual historical goals', () => {
  const history = { weekStart: '2026-10-05', goal: { metric: 'count', target: 2 }, actual: 3 };
  const html = movementGoalView({ movementProgress: [current, history] });
  assert.equal(movementGoalSummary(current), '7,5 из 10 км · Бег');
  assert.equal(movementGoalSummary(history), '3 из 2 трен. · Все виды движения');
  assert.match(html, /Осталось 2,5 км/);
  assert.match(html, /без дистанции за эту неделю: 1/);
  assert.match(html, /Достигнута/);
  assert.match(html, /<summary>Прошлые недели/);
});

test('clearing keeps previous weeks visible and an over-target value fills the bar', () => {
  assert.match(movementGoalView({ movementProgress: [ { weekStart: '2026-10-19', goal: null, actual: 0 }, current ] }), /Задать цель[\s\S]+Прошлые недели/);
  const html = movementGoalView({ movementProgress: [{ ...current, actual: 11.5 }] });
  assert.match(html, /max="10" value="10"/);
  assert.match(html, /Цель достигнута/);
  assert.equal(movementGoalSummary(null), '');
});
