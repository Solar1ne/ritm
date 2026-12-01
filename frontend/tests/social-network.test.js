import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localMinute } from '../static/meeting-time.js';
import { mountSocialMap } from '../static/social-map.js';

const now = Date.parse('2026-12-01T10:00:00Z');
const later = new Date(now + 3_600_000);
const gym = { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 };
const empty = { friends: [], invitations: [] };
const friend = { id: 'f1', name: 'Лена', presence: { kind: 'live', lat: 51.123, lon: 32.456, expiresAt: later.toISOString() } };
const other = { id: 'f2', name: 'Павел' };
const snapshot = {
  friends: [friend, other], presence: { kind: 'gym', place: gym, expiresAt: later.toISOString() },
  invitations: [{ id: 'i1', friendId: friend.id, status: 'pending', incoming: true, place: gym, startsAt: later.toISOString() }],
};
const unavailable = { error: { code: 'social_unavailable', message: 'Карта друзей временно недоступна.' } };

function friendsPanel(t) {
  const previous = { document: globalThis.document, FormData: globalThis.FormData };
  globalThis.document = new EventTarget();
  globalThis.FormData = class {
    constructor(form) { this.elements = form.elements; }
    get(name) { return this.elements[name]?.value; }
  };
  const requests = [], nodes = new Map(), handlers = new Map();
  let payload = empty, status = 200, poll, pins;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setInterval', callback => { poll = callback; return 0; });
  t.mock.method(globalThis, 'fetch', async (path, { method, body }) => {
    assert.equal(path, '/api/social');
    requests.push(body ? JSON.parse(body) : method);
    if (payload instanceof Error) throw payload;
    const result = payload;
    return { ok: status === 200, status, json: () => result };
  });
  function node(selector) {
    if (selector === '[name=friend]') selector = 'select[name=friend]';
    if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, value: '', focus() {} });
    return nodes.get(selector);
  }
  const panel = { querySelector: node, addEventListener(type, handler) { handlers.set(type, handler); } };
  const map = mountSocialMap(panel, { getState: () => ({ identity: 'account' }), pinsChanged(next) { pins = next; } });
  t.after(() => { map.destroy(); Object.assign(globalThis, previous); });
  function click(social, id) {
    const button = node('[data-social="' + social + '"]');
    Object.assign(button.dataset, { social, id });
    return handlers.get('click')({ target: { closest: () => button } });
  }
  function submit(name) {
    const form = node('[data-social-form=' + name + ']');
    form.dataset.socialForm = name;
    form.elements = { friend: node('[name=friend]'), when: node('[name=when]'), code: node('[name=code]') };
    return handlers.get('submit')({ target: { closest: () => form }, preventDefault() {} });
  }
  function selectFriend(value) {
    node('[name=friend]').value = value;
    handlers.get('change')({ target: { name: 'friend', value } });
  }
  return { map, node, click, submit, selectFriend, requests, pins: () => pins, tick: () => poll(),
    reply(value, httpStatus = 200) { payload = value; status = httpStatus; } };
}

for (const retained of [true, false]) {
  test('a failed refresh preserves the local meeting draft when the intended recipient ' +
      (retained ? 'is still a friend' : 'has since been removed'), async t => {
    const ui = friendsPanel(t);
    ui.reply(snapshot);
    ui.map.activate();
    assert.match(ui.node('[data-friends]').innerHTML, /Загружаем/);
    assert.equal(ui.node('[data-social="code"]').disabled, true);
    await ui.click('refresh');
    ui.map.pick(gym);
    ui.selectFriend(friend.id);
    const when = ui.node('[name=when]'), recipient = ui.node('[name=friend]');
    const send = ui.node('[data-social-form=invite] button[type=submit]');
    when.value = localMinute(later);
    ui.node('[name=code]').value = 'UNSENT';
    assert.deepEqual(ui.pins().map(pin => pin.kind), ['friend', 'meeting']);

    ui.reply(unavailable, 503);
    await ui.click('refresh');
    assert.match(ui.node('[data-friends]').innerHTML, /Список друзей временно недоступен/);
    assert.doesNotMatch(ui.node('[data-friends]').innerHTML, /первого друга|Лена|Павел/);
    assert.match(ui.node('[data-social-message]').textContent, /временно недоступна/);
    assert.equal(ui.node('[data-social="refresh"]').textContent, 'Повторить загрузку');
    assert.match(ui.node('[data-visibility]').textContent, /Не удалось проверить/);
    assert.equal(ui.node('[data-invitations]').hidden, true);
    assert.equal(ui.node('[data-meeting-group=reply] ul').innerHTML, '');
    assert.deepEqual(ui.pins(), []);
    assert.equal(ui.node('[data-place]').textContent, gym.name);
    assert.equal(ui.node('[data-social-form=invite]').hidden, false);
    assert.equal(recipient.value, friend.id);
    assert.match(recipient.innerHTML, /Лена/);
    assert.doesNotMatch(recipient.innerHTML, /Павел|51\.123|32\.456/);
    assert.equal(recipient.disabled, true);
    assert.equal(when.value, localMinute(later));
    assert.equal(send.disabled, true);
    assert.equal(ui.node('[data-social-form=redeem] button[type=submit]').disabled, true);
    for (const action of ['code', 'startLive', 'checkin']) {
      assert.equal(ui.node('[data-social="' + action + '"]').disabled, true);
      await ui.click(action);
    }
    await ui.click('acceptInvite', 'i1');
    await ui.click('remove', friend.id);
    await ui.submit('invite');
    await ui.submit('redeem');
    assert.deepEqual(ui.requests, ['GET', 'GET']);
    assert.equal(ui.node('[name=code]').value, 'UNSENT');

    ui.reply(new TypeError('offline'));
    ui.tick();
    await ui.click('refresh');
    assert.match(ui.node('[data-social-message]').textContent, /Нет связи с сервером/);
    assert.equal(recipient.value, friend.id);
    const current = retained ? { ...empty, friends: [{ id: friend.id, name: 'Елена' }] } : { ...empty, friends: [other] };
    ui.reply(current);
    ui.tick();
    await ui.click('refresh');
    assert.deepEqual(ui.requests, ['GET', 'GET', 'GET', 'GET']);
    assert.equal(ui.node('[data-social="refresh"]').textContent, 'Обновить');
    assert.match(ui.node('[data-social-message]').textContent, /Карта друзей обновлена/);
    assert.deepEqual(ui.pins(), []);
    assert.equal(when.value, localMinute(later));
    assert.equal(recipient.disabled, false);
    assert.equal(send.disabled, false);
    if (retained) {
      assert.equal(recipient.value, friend.id);
      assert.match(recipient.innerHTML, /Елена/);
      await ui.submit('invite');
      assert.deepEqual(ui.requests.at(-1), { type: 'invite', friendId: friend.id, place: gym, startsAt: later.toISOString() });
      assert.equal(when.value, '');
    } else {
      assert.equal(recipient.value, '');
      assert.match(ui.node('[data-social-message]').textContent, /друга больше нет/);
      await ui.submit('invite');
      assert.equal(when.value, localMinute(later));
      assert.ok(ui.requests.every(request => request === 'GET'));
    }
  });
}

test('a failed first read leaves visibility unknown and allows an explicit request to stop sharing', async t => {
  const ui = friendsPanel(t);
  ui.reply(unavailable, 503);
  ui.map.activate();
  await ui.click('refresh');
  const hide = ui.node('[data-social="hide"]');
  assert.equal(hide.hidden, false);
  assert.doesNotMatch(ui.node('[data-visibility]').textContent, /Вы скрыты/);
  await ui.click('hide');
  assert.deepEqual(ui.requests, ['GET', { type: 'stopSharing' }]);
  assert.equal(hide.hidden, false);
  assert.equal(hide.disabled, false);
  ui.tick();
  await ui.click('refresh');
  assert.deepEqual(ui.requests, ['GET', { type: 'stopSharing' }, 'GET']);

  const response = Promise.withResolvers();
  ui.reply(response.promise);
  const stopped = ui.click('hide');
  assert.equal(hide.disabled, true);
  await ui.click('hide');
  ui.tick();
  response.resolve(empty);
  await stopped;
  assert.deepEqual(ui.requests, ['GET', { type: 'stopSharing' }, 'GET', { type: 'stopSharing' }]);
  assert.equal(hide.hidden, true);
  assert.equal(ui.node('[data-visibility]').textContent, 'Вы скрыты с карты');
  assert.match(ui.node('[data-friends]').innerHTML, /добавить первого друга/);
  assert.equal(ui.node('[data-social="refresh"]').textContent, 'Обновить');
});

test('a location acquired after a failed read is discarded and recovery keeps automatic GPS paused', async t => {
  const ui = friendsPanel(t), previousWindow = globalThis.window;
  globalThis.window = { isSecureContext: true };
  t.after(() => { globalThis.window = previousWindow; });
  const gps = t.mock.fn();
  t.mock.getter(globalThis, 'navigator', () => ({ geolocation: { getCurrentPosition: gps } }));
  const sharing = { ...empty, presence: { kind: 'live', shareId: 'old-share', expiresAt: later.toISOString() } };
  ui.reply(sharing);
  ui.map.activate();
  await ui.click('refresh');
  const locating = ui.click('startLive');
  assert.equal(gps.mock.callCount(), 1);
  ui.reply(unavailable, 503);
  await ui.click('refresh');
  gps.mock.calls[0].arguments[0]({ coords: { latitude: 51.123, longitude: 32.456 } });
  await locating;
  await ui.click('startLive');
  ui.reply(sharing);
  ui.tick();
  await ui.click('refresh');
  assert.match(ui.node('[data-visibility]').textContent, /Обновление на паузе/);
  ui.tick();
  await ui.click('refresh');
  assert.deepEqual(ui.requests, ['GET', 'GET', 'GET', 'GET']);
  assert.equal(gps.mock.callCount(), 1);
});
