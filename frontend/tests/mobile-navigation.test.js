import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultShortcuts, readShortcuts, saveShortcuts, telegramStartDestination, validShortcuts } from '../static/mobile-navigation.js';
import { routes } from '../static/views.js';

test('Telegram meetings start respects explicit routes and ignores other launch values', () => {
  for (const fragment of ['', '#tgWebAppVersion=8.0']) {
    assert.deepEqual(telegramStartDestination('start_param=meetings', fragment, routes), { route: 'gyms?view=meetings', checkin: false });
  }
  for (const fragment of ['#gyms', '#gyms?tgWebAppVersion=8.0', '#overview', '#journal']) {
    assert.equal(telegramStartDestination('start_param=meetings', fragment, routes), null);
  }
  for (const start of ['', 'gyms?view=meetings', 'https://example.com', 'unknown']) {
    assert.equal(telegramStartDestination(new URLSearchParams({ start_param: start }), '', routes), null);
  }
});

test('navigation preferences reject invalid route sets before writing to storage', () => {
  const invalid = [null, 'week', ['week', 'journal'], ['week', 'week', 'journal'],
    ['week', 'journal', 'overview'], ['week', 'journal', '__proto__'], ['week', 'journal', 3],
    ['week', 'journal', 'removed-route'], [...defaultShortcuts, 'assistant']];
  for (const selection of invalid) {
    assert.equal(validShortcuts(selection, routes), false);
    assert.throws(() => saveShortcuts(selection, routes), /Выберите три разных раздела/);
  }
});

test('legacy and malformed storage fall back to independent copies of the standard tabs', t => {
  let stored = null;
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {configurable:true, value:{localStorage:{getItem:() => stored}}});
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else delete globalThis.window;
  });
  for (stored of [null, '{', '"week"', '["week","journal","deleted"]']) {
    const tabs = readShortcuts(routes);
    assert.deepEqual(tabs, defaultShortcuts);
    tabs.reverse();
    assert.deepEqual(readShortcuts(routes), ['week','journal','insights']);
  }
});
