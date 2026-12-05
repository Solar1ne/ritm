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

test('an evicted active job is reconciled by ID; a temporary error retries the original receipt', async () => {
  const original = globalThis.fetch;
  const active = { jobId: 'first', status: 'processing', attempt: 1 };
  const newer = Array.from({ length: 20 }, (_, i) => ({ jobId: 'new-' + i, status: 'failed' }));
  let reads = 0, refreshes = 0, isOutOfPage = false;
  const history = createImportHistory({ showImportHistory() {}, refreshDiary: () => { refreshes++; }, onError: assert.fail });
  try {
    globalThis.fetch = async path => {
      if (path === '/api/import/jobs') return ok(isOutOfPage ? newer : [active]);
      assert.equal(path, '/api/import/jobs/first');
      if (++reads === 1) throw new Error('temporary network failure');
      return { ok: true, json: async () => ({ ...active, status: 'done', imported: 2, duplicates: 0 }) };
    };
    history.setVisible(true);
    await history.reload();
    isOutOfPage = true;
    await history.reload();
    assert.match(history.view(), /data-job-id="first" data-job-status="processing"/);
    assert.match(history.view(), /Повторить/);
    await history.reload();
    assert.match(history.view(), /data-job-id="first" data-job-status="done"/);
    assert.doesNotMatch(history.view(), /role="alert"/);
    await history.reload();
    assert.equal(reads, 2);
    assert.equal(refreshes, 1);
  } finally { history.reset(); resetSessionBinding(); globalThis.fetch = original; }
});

test('a missing job is retired on owner-scoped 404 and a late detail read is discarded across accounts', async () => {
  const original = globalThis.fetch, updates = [];
  let historyPage = [{ jobId: 'cleared-job', status: 'queued' }], resolveLate, details = 0;
  const history = createImportHistory({ showImportHistory: html => updates.push(html), refreshDiary: assert.fail, onError: assert.fail });
  try {
    globalThis.fetch = async path => {
      if (path === '/api/import/jobs') return ok(historyPage);
      details++;
      if (path === '/api/import/jobs/cleared-job') return { ok: false, status: 404, json: async () => ({ error: { code: 'not_found' } }) };
      return new Promise(resolve => { resolveLate = resolve; });
    };
    history.setVisible(true);
    await history.reload();
    historyPage = [];
    await history.reload();
    await history.reload();
    assert.equal(details, 1);
    assert.equal(history.view(), '');

    historyPage = [{ jobId: 'old-owner', status: 'processing' }];
    await history.reload();
    historyPage = [];
    const pending = history.reload();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(typeof resolveLate, 'function');
    history.reset();
    updates.length = 0;
    resolveLate({ ok: true, json: async () => ({ jobId: 'old-owner', status: 'done' }) });
    await pending;
    assert.equal(history.view(), '');
    assert.deepEqual(updates, []);
  } finally { history.reset(); resetSessionBinding(); globalThis.fetch = original; }
});

test('terminal result refresh is retried after the diary request failed and then consumed once', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  const history = createImportHistory({ showImportHistory() {}, refreshDiary: () => ++calls > 1, onError: assert.fail });
  try {
    globalThis.fetch = async () => ok([{ jobId: 'done', status: 'done', imported: 1, duplicates: 0 }]);
    history.setVisible(true);
    await history.reload();
    assert.match(history.view(), /Не удалось обновить тренировки/);
    await history.reload();
    await history.reload();
    assert.doesNotMatch(history.view(), /role="alert"/);
    assert.equal(calls, 2);
  } finally { history.reset(); resetSessionBinding(); globalThis.fetch = original; }
});

test('failure guidance distinguishes exhausted attempts from file and capacity errors', () => {
  for (const [code, guidance] of [['attempts_exhausted', /Повторите импорт позже/], ['invalid_file', /CSV или TCX/], ['capacity', /Освободите место/]]) {
    assert.match(importReceipt({ jobId: 'job', status: 'failed', errorCode: code }), guidance);
  }
});
