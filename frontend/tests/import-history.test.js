import test from 'node:test';
import assert from 'node:assert/strict';
import { createImportHistory, importReceipt } from '../static/import-history.js';
import { resetSessionBinding } from '../static/api.js';

const ok = jobs => ({ ok: true, json: async () => ({ jobs }) });

test('activity page resumes a finished import and refreshes the diary after a reload', async () => {
  const oldFetch = globalThis.fetch;
  const updates = [];
  let refreshed = 0;
  const history = createImportHistory({ showImportHistory: html => updates.push(html), refreshDiary: () => refreshed++, onError: assert.fail });
  try {
    globalThis.fetch = async path => {
      assert.equal(path, '/api/import/jobs');
      return ok([{ jobId: 'abc', status: 'done', imported: 2, duplicates: 1 }]);
    };
    history.setVisible(true);
    await history.reload();
    assert.equal(refreshed, 1);
    assert.match(updates.at(-1), /Добавлено: 2. Уже в дневнике: 1/);
    await history.reload();
    assert.equal(refreshed, 1, 'existing completed receipt does not repeatedly fetch the diary');
  } finally { history.reset(); resetSessionBinding(); globalThis.fetch = oldFetch; }
});

test('a delayed receipt list from the old owner cannot update the new account', async () => {
  const oldFetch = globalThis.fetch;
  const pending = [];
  const updates = [];
  const history = createImportHistory({ showImportHistory: html => updates.push(html), refreshDiary: assert.fail, onError: assert.fail });
  try {
    globalThis.fetch = () => new Promise(resolve => pending.push(resolve));
    history.setVisible(true);
    const before = history.reload();
    history.reset();
    pending.forEach(resolve => resolve(ok([{ jobId: 'private-id', status: 'processing', attempt: 1 }])));
    await before;
    assert.equal(history.view(), '');
    assert.deepEqual(updates, []);
  } finally { history.reset(); resetSessionBinding(); globalThis.fetch = oldFetch; }
});

test('terminal errors and IDs are escaped and show a recoverable state', () => {
  const html = importReceipt({ jobId: '<private>', status: 'failed', errorCode: '<bad-input>' });
  assert.match(html, /Ошибка импорта/);
  assert.doesNotMatch(html, /<private>|<bad-input>/);
  assert.match(html, /&lt;bad-input&gt;/);
});
