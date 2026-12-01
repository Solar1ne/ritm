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

function friendsPanel(t, identity = 'account') {
  const previous = { document: globalThis.document, FormData: globalThis.FormData };
  const document = globalThis.document = new EventTarget();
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
    if (!nodes.has(selector)) nodes.set(selector, {
      dataset: {}, value: '', contains: () => false,
      focus(options) { this.focusOptions = options; document.activeElement = this; },
      scrollIntoView: t.mock.fn(),
    });
    return nodes.get(selector);
  }
  const panel = { querySelector: node, addEventListener(type, handler) { handlers.set(type, handler); } };
  const onSessionChanged = t.mock.fn();
  const map = mountSocialMap(panel, { getState: () => ({ identity }), pinsChanged(next) { pins = next; }, onSessionChanged });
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
  return { map, node, click, submit, selectFriend, requests, document, onSessionChanged, pins: () => pins, tick: () => poll(),
    reply(value, httpStatus = 200) { payload = value; status = httpStatus; } };
}

test('opening My Meetings immediately focuses and scrolls to the heading only on explicit entry', async t => {
  const ui = friendsPanel(t);
  const root = ui.node('[data-invitations]'), heading = ui.node('[data-meetings-heading]');
  const status = ui.node('[data-meetings-status]'), when = ui.node('[name=when]');
  const response = Promise.withResolvers();
  ui.reply(response.promise);
  ui.map.openMeetings();
  assert.equal(ui.document.activeElement, undefined);
  ui.map.activate();
  assert.equal(root.hidden, true, 'the ordinary Friends view waits for an invitation');
  ui.map.openMeetings();
  assert.equal(root.hidden, false);
  assert.equal(ui.document.activeElement, heading);
  assert.deepEqual(heading.focusOptions, { preventScroll: true });
  assert.deepEqual(heading.scrollIntoView.mock.calls.map(call => call.arguments), [[{ block: 'start', behavior: 'instant' }]]);
  assert.equal(status.textContent, 'Загружаем встречи…');
  const loading = ui.click('refresh');
  when.focus();
  response.resolve(empty);
  await loading;
  assert.equal(ui.document.activeElement, when);
  assert.equal(heading.scrollIntoView.mock.callCount(), 1);
  assert.match(status.textContent, /Пока нет встреч.*друга по коду.*Встретиться здесь/);
  assert.equal(status.hidden, false);
  ui.map.openMeetings();
  assert.equal(ui.document.activeElement, heading);
  assert.equal(heading.scrollIntoView.mock.callCount(), 2);
  await ui.click('retry-meetings');
  assert.deepEqual(ui.requests, ['GET']);
  ui.map.deactivate();
  assert.equal(root.hidden, true);
  ui.map.activate();
  await ui.click('refresh');
  assert.equal(root.hidden, true);
  assert.equal(heading.scrollIntoView.mock.callCount(), 2);
});

test('My Meetings clears private rows on failure, offers a retry and respects the next snapshot', async t => {
  const ui = friendsPanel(t, 'telegram');
  const root = ui.node('[data-invitations]'), heading = ui.node('[data-meetings-heading]');
  const status = ui.node('[data-meetings-status]'), retry = ui.node('[data-social="retry-meetings"]');
  const rows = ui.node('[data-meeting-group=reply] ul');
  ui.reply(snapshot);
  ui.map.activate();
  await ui.click('refresh');
  ui.map.openMeetings();
  assert.match(rows.innerHTML, /data-meeting-id="i1"/);
  assert.equal(status.hidden, true);
  ui.reply(unavailable, 503);
  await ui.click('refresh');
  assert.equal(ui.document.activeElement, heading);
  assert.equal(rows.innerHTML, '');
  assert.equal(root.hidden, false);
  assert.equal(status.textContent, 'Не удалось загрузить встречи.');
  assert.equal(retry.hidden, false);
  ui.reply({ ...empty, friends: [other] });
  retry.focus();
  await ui.click('retry-meetings');
  assert.equal(ui.document.activeElement, heading, 'the retry button is now hidden');
  assert.equal(retry.hidden, true);
  assert.match(status.textContent, /Пока нет встреч.*пригласите друга/);
  assert.doesNotMatch(status.textContent, /друга по коду/);
  assert.deepEqual(ui.requests, ['GET', 'GET', 'GET']);
});

test('revocation and navigation discard meeting details while pending reads finish', async t => {
  const ui = friendsPanel(t);
  const rows = ui.node('[data-meeting-group=reply] ul');
  ui.reply(snapshot);
  ui.map.activate();
  ui.map.openMeetings();
  await ui.click('refresh');
  ui.reply({ error: { code: 'session' } }, 401);
  await ui.click('refresh');
  assert.equal(ui.onSessionChanged.mock.callCount(), 1);
  assert.equal(rows.innerHTML, '');
  assert.deepEqual(ui.pins(), []);
  assert.doesNotMatch(ui.node('[data-meetings-status]').textContent, /Пока нет встреч/);

  for (const leave of ['deactivate', 'destroy']) {
    const response = Promise.withResolvers();
    ui.reply(response.promise);
    ui.map.activate();
    ui.map.openMeetings();
    const read = ui.click('refresh');
    ui.map[leave]();
    response.resolve(snapshot);
    await read;
    assert.equal(rows.innerHTML, '');
    const previous = ui.node('[name=when]');
    previous.focus();
    ui.map.openMeetings();
    assert.equal(ui.document.activeElement, previous);
  }
  ui.map.activate();
  assert.deepEqual(ui.requests, ['GET', 'GET', 'GET', 'GET']);
});

test('guests can reach the meeting sign-in prompt without a social request', async t => {
  const ui = friendsPanel(t, 'guest');
  const heading = ui.node('[data-meetings-heading]'), status = ui.node('[data-meetings-status]');
  ui.map.activate();
  ui.map.openMeetings();
  assert.equal(heading.hidden, false);
  assert.equal(ui.document.activeElement, heading);
  assert.match(status.textContent, /Войдите.*свои встречи/);
  await ui.click('refresh');
  ui.map.deactivate();
  ui.map.activate();
  assert.equal(heading.hidden, true);
  assert.match(status.textContent, /добавить друга по коду/);
  assert.deepEqual(ui.requests, []);
});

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
