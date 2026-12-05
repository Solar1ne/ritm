import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSocialMap } from '../static/social-map.js';

const now = Date.parse('2026-12-01T10:00:00Z');
const empty = { friends: [], invitations: [] };
const issue = (code, expires = now + 30 * 60_000) => ({ ...empty, code, codeExpiresAt: new Date(expires).toISOString() });

async function friendsPanel(t, clipboard, createCode) {
  const previousDocument = globalThis.document;
  const document = globalThis.document = new EventTarget();
  t.mock.getter(globalThis, 'navigator', () => ({ clipboard }));
  const clock = t.mock.method(Date, 'now', () => now);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (path, { body }) => {
    assert.equal(path, '/api/social');
    const action = body && JSON.parse(body);
    requests.push(action?.type || 'read');
    if (action) assert.deepEqual(action, { type: 'createCode' });
    const result = action ? await createCode() : empty;
    return { ok: true, json: () => result };
  });
  const nodes = new Map(), listeners = new Map();
  const panel = {
    addEventListener(type, handler) { listeners.set(type, handler); },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, value: '', textContent: '' });
      return nodes.get(selector);
    },
  };
  const field = panel.querySelector('[data-code]');
  const create = panel.querySelector('[data-social="code"]');
  create.focus = t.mock.fn();
  field.focus = t.mock.fn();
  field.select = t.mock.fn();
  const click = (action, isTrusted = true) => {
    const button = panel.querySelector('[data-social="' + action + '"]');
    button.dataset.social = action;
    return listeners.get('click')({ isTrusted, target: { closest: () => button } });
  };
  const map = mountSocialMap(panel, { getState: () => ({ identity: 'account' }), pinsChanged() {} });
  t.after(() => { map.destroy(); globalThis.document = previousDocument; });
  map.activate();
  await click('refresh');
  return { map, click, clock, document, requests, field, create, card: panel.querySelector('[data-code-card]'),
    expiry: panel.querySelector('[data-code-expiry]'), status: panel.querySelector('[data-code-status]') };
}

test('only an explicit copy click writes the issued code, without its label, deadline or another social request', async t => {
  const writeText = t.mock.fn(async () => {});
  const code = 'G7BR3KJW4C5QUDSYEU2A';
  const ui = await friendsPanel(t, { writeText }, () => issue(code));
  await ui.click('code');
  assert.equal(ui.card.hidden, false);
  assert.equal(ui.field.value, code);
  assert.match(ui.expiry.textContent, /^Действует до /);
  await ui.click('refresh');
  await ui.click('copyCode', false);
  assert.equal(writeText.mock.callCount(), 0);
  await ui.click('copyCode');
  assert.deepEqual(writeText.mock.calls.map(call => call.arguments), [[code]]);
  assert.equal(ui.status.textContent, 'Код скопирован.');
  assert.deepEqual(ui.requests, ['read', 'createCode', 'read']);

  ui.document.activeElement = ui.field;
  ui.clock.mock.mockImplementation(() => now + 30 * 60_000);
  await ui.click('copyCode');
  assert.equal(writeText.mock.callCount(), 1);
  assert.equal(ui.field.value, '');
  assert.equal(ui.expiry.textContent, '');
  assert.equal(ui.card.hidden, true);
  assert.match(ui.status.textContent, /истёк/);
  assert.equal(ui.create.focus.mock.callCount(), 1);
});

for (const [mode, clipboard] of [
  ['unavailable', undefined],
  ['denied', { async writeText() { throw new Error('Permission denied'); } }],
]) {
  test('manual copying focuses and selects the code when clipboard access is ' + mode, async t => {
    const ui = await friendsPanel(t, clipboard, () => issue('MYCODE'));
    await ui.click('code');
    await ui.click('copyCode');
    assert.equal(ui.field.value, 'MYCODE');
    assert.equal(ui.field.focus.mock.callCount(), 1);
    assert.equal(ui.field.select.mock.callCount(), 1);
    assert.match(ui.status.textContent, /выделен.*Копировать/);
    assert.deepEqual(ui.requests, ['read', 'createCode']);
  });
}

test('rotation drops the old code immediately and a delayed clipboard refusal cannot select its replacement', async t => {
  const copy = Promise.withResolvers(), replacement = Promise.withResolvers();
  const writeText = t.mock.fn(() => copy.promise);
  const codes = [issue('FIRST'), replacement.promise];
  const ui = await friendsPanel(t, { writeText }, () => codes.shift());
  await ui.click('code');
  const pendingCopy = ui.click('copyCode');
  const generating = ui.click('code');
  assert.equal(ui.card.hidden, true);
  assert.equal(ui.field.value, '');
  await ui.click('copyCode');
  assert.equal(writeText.mock.callCount(), 1);

  replacement.resolve(issue('SECOND'));
  await generating;
  copy.reject(new Error('Permission denied'));
  await pendingCopy;
  assert.equal(ui.field.value, 'SECOND');
  assert.equal(ui.status.textContent, '');
  assert.equal(ui.field.focus.mock.callCount(), 0);
  assert.equal(ui.field.select.mock.callCount(), 0);
});

test('only the latest copy attempt in the visible document can report success or move focus', async t => {
  const first = Promise.withResolvers(), second = Promise.withResolvers();
  const attempts = [first.promise, second.promise, Promise.resolve()];
  const writeText = t.mock.fn(() => attempts.shift());
  const ui = await friendsPanel(t, { writeText }, () => issue('MYCODE'));
  await ui.click('code');
  const beforeHiding = ui.click('copyCode');
  ui.document.hidden = true;
  ui.document.dispatchEvent(new Event('visibilitychange'));
  await ui.click('copyCode');
  assert.equal(writeText.mock.callCount(), 1);
  ui.document.hidden = false;
  ui.document.dispatchEvent(new Event('visibilitychange'));
  first.resolve();
  await beforeHiding;
  assert.equal(ui.status.textContent, '');

  const retry = ui.click('copyCode');
  await ui.click('copyCode');
  second.reject(new Error('Permission denied'));
  await retry;
  assert.equal(ui.status.textContent, 'Код скопирован.');
  assert.equal(ui.field.focus.mock.callCount(), 0);
});

test('leaving Friends erases the visible code and ignores both pending clipboard and issuance results', async t => {
  const copy = Promise.withResolvers(), replacement = Promise.withResolvers();
  const writeText = t.mock.fn(() => copy.promise);
  const codes = [issue('FIRST'), replacement.promise];
  const ui = await friendsPanel(t, { writeText }, () => codes.shift());
  await ui.click('code');
  const pendingCopy = ui.click('copyCode');
  ui.map.deactivate();
  assert.equal(ui.field.value, '');
  assert.equal(ui.card.hidden, true);
  ui.map.activate();
  copy.resolve();
  await pendingCopy;
  assert.equal(ui.status.textContent, '');

  const generating = ui.click('code');
  ui.map.destroy();
  replacement.resolve(issue('SECOND'));
  await generating;
  await ui.click('copyCode');
  assert.equal(ui.field.value, '');
  assert.equal(ui.card.hidden, true);
  assert.equal(writeText.mock.callCount(), 1);
});
