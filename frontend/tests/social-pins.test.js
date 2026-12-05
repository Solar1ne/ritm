import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSocialMap } from '../static/social-map.js';

const start = Date.parse('2026-12-01T10:00:00Z');
const place = { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 };
const pinId = 'meeting:' + place.id;
const friend = { id: 'friend', name: 'Лена' };
const at = offset => new Date(start + offset).toISOString();
const invite = (id, status, offset = 3600000) => ({ id, friendId: friend.id, status, place, startsAt: at(offset) });

async function friendsMap(t, invitations) {
  const savedDocument = globalThis.document, savedCSS = globalThis.CSS;
  globalThis.document = new EventTarget();
  globalThis.CSS = { escape: value => value };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: start });
  let state = { friends: [friend], invitations }, pins, mapFocus, focusedRow;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!state) throw new Error('offline');
    return { ok: true, json: () => state };
  });
  const listeners = new Map(), nodes = new Map();
  const panel = {
    addEventListener(type, handler) { listeners.set(type, handler); },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, value: '' });
      return nodes.get(selector);
    },
  };
  const history = panel.querySelector('[data-meeting-group=history]');
  function row(selector, id, group) {
    nodes.set(selector, { closest: () => group, focus: () => { focusedRow = id; } });
  }
  for (const item of invitations) {
    row('[data-meeting-id="' + item.id + '"]', item.id, ['declined', 'cancelled'].includes(item.status) ? history : null);
  }
  row('[data-friend-id="friend"]', friend.id, null);
  const social = mountSocialMap(panel, {
    getState: () => ({ identity: 'account' }),
    pinsChanged(next) { pins = next; },
    focusPoint(point) { mapFocus = point.id; },
  });
  t.after(() => { social.destroy(); globalThis.document = savedDocument; globalThis.CSS = savedCSS; });
  const click = (action, id) => listeners.get('click')({ target: { closest: () => ({ dataset: { social: action, id } }) } });
  social.activate();
  await click('refresh');
  return {
    social, history, click,
    ids: () => pins.map(pin => pin.id),
    mapFocus: () => mapFocus,
    focusPin(id) { focusedRow = undefined; social.focusPin(pins.find(pin => pin.id === id)); return focusedRow; },
    async refresh(next) { state = next; await click('refresh'); },
  };
}

for (const status of ['declined', 'cancelled']) {
  test('the explicitly opened ' + status + ' venue follows its invitation even when the automatic pins stay empty', async t => {
    const chosen = invite('chosen', status);
    const other = invite('other', status);
    const ui = await friendsMap(t, [chosen, other]);
    assert.deepEqual(ui.ids(), []);
    await ui.click('meeting', chosen.id);
    assert.equal(ui.mapFocus(), pinId);
    assert.deepEqual(ui.ids(), [pinId]);

    const present = { ...friend, presence: { kind: 'live', lat: 55, lon: 38, expiresAt: at(60000) } };
    await ui.refresh({ friends: [present], invitations: [other, chosen] });
    assert.deepEqual(ui.ids(), ['friend:friend', pinId]);
    await ui.refresh({ friends: [friend], invitations: [chosen, other] });
    assert.deepEqual(ui.ids(), [pinId]);

    await ui.refresh({ friends: [friend], invitations: [other] });
    assert.deepEqual(ui.ids(), [], 'another archived invitation at this venue must not retain the pin');
    await ui.refresh({ friends: [friend], invitations: [chosen, other] });
    assert.deepEqual(ui.ids(), [], 'a later snapshot requires a new explicit choice');
  });
}

test('one shared venue pin opens the chosen invitation, reopens history and falls back to the next meeting', async t => {
  const late = invite('late', 'accepted', 90000);
  const soon = invite('soon', 'pending', 60000);
  const closed = invite('closed', 'cancelled');
  const ui = await friendsMap(t, [late, soon, closed]);
  assert.deepEqual(ui.ids(), [pinId]);
  assert.equal(ui.focusPin(pinId), soon.id);
  await ui.click('meeting', late.id);
  assert.equal(ui.focusPin(pinId), late.id);
  await ui.click('meeting', closed.id);
  assert.deepEqual(ui.ids(), [pinId]);
  for (let attempt = 0; attempt < 2; attempt++) {
    ui.history.open = false;
    await ui.refresh({ friends: [friend], invitations: [closed, soon, late] });
    assert.equal(ui.focusPin(pinId), closed.id);
    assert.equal(ui.history.open, true);
  }
  await ui.refresh({ friends: [friend], invitations: [late, soon] });
  assert.deepEqual(ui.ids(), [pinId]);
  assert.equal(ui.focusPin(pinId), soon.id);
});

test('a selected history point expires at the start without waiting for the next social response', async t => {
  const closed = invite('closed', 'declined', 100);
  const ui = await friendsMap(t, [closed]);
  await ui.click('meeting', closed.id);
  t.mock.timers.tick(99);
  assert.deepEqual(ui.ids(), [pinId]);
  t.mock.timers.tick(1);
  assert.deepEqual(ui.ids(), []);
  await ui.click('meeting', closed.id);
  assert.deepEqual(ui.ids(), [], 'a stale location button cannot restore an expired pin');
});

test('selecting another friend or venue releases the previous explicit history point', async t => {
  const first = invite('first', 'cancelled');
  const second = { ...invite('second', 'declined'), place: { ...place, id: 'way/42' } };
  const present = { ...friend, presence: { kind: 'live', lat: 55, lon: 38, expiresAt: at(60000) } };
  const ui = await friendsMap(t, [first, second]);
  await ui.refresh({ friends: [present], invitations: [first, second] });
  await ui.click('meeting', first.id);
  await ui.click('point', friend.id);
  assert.deepEqual(ui.ids(), ['friend:friend']);
  await ui.click('meeting', first.id);
  assert.equal(ui.focusPin('friend:friend'), friend.id);
  assert.deepEqual(ui.ids(), ['friend:friend']);
  await ui.click('meeting', first.id);
  await ui.click('meeting', second.id);
  assert.deepEqual(ui.ids(), ['friend:friend', 'meeting:way/42']);
});

test('cancelling an active selection removes the pin until the user opens its history row', async t => {
  const active = invite('chosen', 'pending');
  const ui = await friendsMap(t, [active]);
  await ui.click('meeting', active.id);
  await ui.refresh({ friends: [friend], invitations: [{ ...active, status: 'accepted' }] });
  assert.deepEqual(ui.ids(), [pinId]);
  await ui.refresh({ friends: [friend], invitations: [{ ...active, status: 'cancelled' }] });
  assert.deepEqual(ui.ids(), []);
  await ui.click('meeting', active.id);
  assert.deepEqual(ui.ids(), [pinId]);
});

test('losing the social snapshot or leaving Friends clears the selection until the venue is chosen again', async t => {
  const closed = invite('closed', 'declined');
  const snapshot = { friends: [friend], invitations: [closed] };
  const ui = await friendsMap(t, [closed]);
  for (const next of [undefined, { friends: [], invitations: [] }]) {
    await ui.click('meeting', closed.id);
    assert.deepEqual(ui.ids(), [pinId]);
    await ui.refresh(next);
    assert.deepEqual(ui.ids(), []);
    await ui.refresh(snapshot);
    assert.deepEqual(ui.ids(), []);
  }
  await ui.click('meeting', closed.id);
  ui.social.deactivate();
  assert.deepEqual(ui.ids(), []);
  ui.social.activate();
  await ui.click('refresh');
  assert.deepEqual(ui.ids(), []);
});
