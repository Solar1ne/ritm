import test from 'node:test';
import assert from 'node:assert/strict';
import { journal, journalPageSize } from '../static/views.js';
import { addDays } from '../static/format.js';

test('older records are searchable across pages and entries on one date appear latest first', () => {
  const today = '2026-11-18';
  const old = addDays(today, -94);
  const entries = [
    { id: 'old-workout', status: 'done', date: old },
    { id: 'old-checkin', status: 'wellbeing', fatigue: 3, date: old },
    ...Array.from({ length: journalPageSize }, (_, i) => ({ id: `recent-${i}`, date: addDays(today, -i), status: 'wellbeing' })),
  ];
  const state = { entries, today, historyEditableFrom: addDays(today, -89) };
  const first = journal(state);
  assert.match(first, /data-action="journal-more"/);
  assert.equal([...first.matchAll(/<h2 tabindex="-1">Моё самочувствие<\/h2>/g)].length, journalPageSize);
  assert.doesNotMatch(first, /data-id="old-workout"/);
  const expanded = journal(state, 'all', '', 2 * journalPageSize);
  assert.match(expanded, /data-id="old-checkin"[\s\S]*data-id="old-workout"/);
  assert.doesNotMatch(expanded, /data-action="journal-more"/);
  const filtered = journal(state, 'workout', old);
  assert.match(filtered, /data-action="entry-delete" data-id="old-workout"/);
  assert.doesNotMatch(filtered, /old-checkin|recent-|entry-edit|journal-more/);
  assert.equal(entries[0].id, 'old-workout');
});
