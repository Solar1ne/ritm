import assert from 'node:assert/strict';
import test from 'node:test';
import { overview } from '../static/views.js';

test('Today links signed-in members to meetings before and after creating a plan', () => {
  const plan = { weekStart: '2026-10-19', totalMinutes: 0, sessions: [] };
  for (const identity of ['guest', 'account', 'telegram']) {
    for (const diary of [{ profile: null, plan: null }, { profile: { goal: 'strength' }, plan }]) {
      const html = overview({ ...diary, today: '2026-10-22', entries: [], identity });
      const links = html.match(/href="#gyms\?view=meetings"/g) || [];
      assert.equal(links.length, identity === 'guest' ? 0 : 1, `${identity}, profile=${Boolean(diary.profile)}`);
    }
  }
});
