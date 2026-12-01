import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSocialMap } from '../static/social-map.js';

const start = Date.parse('2026-12-01T10:00:00Z');
const gym = { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 };
const gymPresence = { kind: 'gym', place: gym, lat: gym.lat, lon: gym.lon, expiresAt: new Date(start + 3_600_000).toISOString() };
const lena = { id: 'lena', name: 'Лена', presence: gymPresence };
const denis = { id: 'denis', name: 'Денис' };
const settle = () => new Promise(resolve => setImmediate(resolve));

async function friendsPanel(t, friends) {
  const previous = { document: globalThis.document, CSS: globalThis.CSS };
  const document = globalThis.document = new EventTarget();
  globalThis.CSS = { escape: value => value };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'], now: start });
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    if (!friends) throw new Error('offline');
    return { ok: true, json: () => ({ friends, invitations: [] }) };
  });
  const rows = new Map(), nodes = new Map(), listeners = new Map();
  function node(dataset = {}, friendRow) {
    return {
      dataset, friendRow, value: '',
      focus() { document.activeElement = this; },
      contains: () => false,
      closest(selector) { return selector === '[data-friend-id]' ? this.friendRow : null; },
      get isConnected() { return !this.friendRow || rows.get(this.friendRow.dataset.friendId) === this.friendRow; },
    };
  }
  document.activeElement = document.body = node();
  const list = {
    dataset: {},
    contains: item => Boolean(item?.friendRow && item.isConnected),
    set innerHTML(markup) {
      if (this.contains(document.activeElement)) document.activeElement = document.body;
      rows.clear();
      for (const [, id, content] of markup.matchAll(/data-friend-id="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g)) {
        const row = node({ friendId: id }), actions = new Map();
        row.friendRow = row;
        row.querySelector = selector => actions.get(selector) || null;
        rows.set(id, row);
        for (const [tag, action] of content.matchAll(/<button\b[^>]*?data-social="([^"]+)"[^>]*>/g)) {
          const placeId = tag.match(/data-place-id="([^"]+)"/)?.[1];
          actions.set(`[data-social="${action}"]`, node({ social: action, placeId }, row));
        }
      }
    },
  };
  const panel = {
    querySelector(selector) {
      if (selector === '[data-friends]') return list;
      const friendId = selector.match(/^\[data-friend-id="([^"]+)"\]$/)?.[1];
      if (friendId) return rows.get(friendId) || null;
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
    addEventListener(type, handler) { listeners.set(type, handler); },
  };
  const map = mountSocialMap(panel, { getState: () => ({ identity: 'account' }), pinsChanged() {} });
  t.after(() => { map.destroy(); Object.assign(globalThis, previous); });
  map.activate();
  await settle();
  return {
    map, document, fetch, row: id => rows.get(id), field: selector => panel.querySelector(selector),
    async poll(next) {
      friends = next;
      t.mock.timers.tick(15_000);
      await settle();
    },
    click(social, id, placeId) {
      const button = { dataset: { social, id, placeId } };
      return listeners.get('click')({ target: { closest: () => button } });
    },
  };
}

test('polling preserves the focused friend action or row and leaves the meeting form alone', async t => {
  const ui = await friendsPanel(t, [lena, denis]);
  const row = () => ui.row(lena.id);
  const here = () => row().querySelector('[data-social="meet-at-checkin"]');
  const neighborAtGym = { ...denis, presence: gymPresence };
  const original = here();
  original.focus();
  await ui.poll([lena, neighborAtGym]);
  assert.equal(original.isConnected, false);
  assert.equal(ui.document.activeElement, here());

  await ui.poll([{ ...lena, presence: { ...gymPresence, place: { ...gym, id: 'way/31' } } }, denis]);
  assert.equal(ui.document.activeElement, row(), 'the action for another venue requires a new choice');
  await ui.poll([lena, denis]);
  assert.equal(ui.document.activeElement, row());
  here().focus();
  await ui.poll([{ ...lena, presence: null }, denis]);
  assert.equal(ui.document.activeElement, row(), 'the focused check-in action disappeared');
  await ui.poll([denis]);
  assert.equal(ui.document.activeElement, ui.field('[data-social="refresh"]'));

  const when = ui.field('[name=when]');
  when.value = '2026-12-02T18:00';
  when.focus();
  await ui.poll([lena, denis]);
  assert.equal(ui.document.activeElement, when);
  assert.equal(when.value, '2026-12-02T18:00');
  here().focus();
  await ui.poll(undefined);
  assert.equal(ui.document.activeElement, ui.field('[data-social="refresh"]'));
  assert.equal(ui.document.activeElement.textContent, 'Повторить загрузку');
});

test('planning from a pin or friend card opens the current gym draft only while its check-in is active', async t => {
  const expiresAt = new Date(start + 100).toISOString();
  const live = { ...denis, presence: { ...gymPresence, kind: 'live' } };
  const ui = await friendsPanel(t, [{ ...lena, presence: { ...gymPresence, expiresAt } }, live]);
  const previousWindow = globalThis.window;
  globalThis.window = { isSecureContext: true };
  t.after(() => { globalThis.window = previousWindow; });
  const geolocate = t.mock.fn();
  t.mock.getter(globalThis, 'navigator', () => ({ geolocation: { getCurrentPosition: geolocate } }));
  const when = ui.field('[name=when]');
  when.value = '2026-12-02T18:00';
  ui.document.hidden = true;
  assert.equal(ui.map.planAtCheckin(lena.id, gym.id), false);
  ui.document.hidden = false;
  assert.equal(ui.map.planAtCheckin(live.id, gym.id), false);
  assert.equal(ui.map.planAtCheckin(lena.id, 'way/31'), false);
  assert.equal(ui.map.planAtCheckin('removed', gym.id), false);
  assert.equal(ui.map.planAtCheckin(lena.id, gym.id), true);
  assert.equal(ui.field('select[name=friend]').value, lena.id);
  assert.equal(ui.field('[data-place]').textContent, gym.name);
  assert.equal(ui.document.activeElement, when);
  assert.equal(when.value, '2026-12-02T18:00');

  ui.row(lena.id).focus();
  await ui.click('meet-at-checkin', lena.id, gym.id);
  assert.equal(ui.document.activeElement, when);
  t.mock.timers.tick(100);
  assert.equal(ui.map.planAtCheckin(lena.id, gym.id), false);
  ui.map.deactivate();
  assert.equal(ui.map.planAtCheckin(lena.id, gym.id), false);
  assert.equal(ui.fetch.mock.callCount(), 1);
  assert.equal(geolocate.mock.callCount(), 0);
});
