import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';

export async function importedState(ctx, base, state, response) {
  if (state.importMode !== 'queued') {
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  }
  assert.equal(response.status(), 202, await response.text());
  const { jobId } = await response.json();
  assert.ok(jobId);
  const url = base + '/api/import/jobs/' + encodeURIComponent(jobId);
  const headers = { 'X-Rhythm-Session': state.sessionBinding };
  for (let i = 0; i < 100; i++) {
    const result = await ctx.request.get(url, { headers });
    assert.equal(result.status(), 200);
    const job = await result.json();
    assert.equal(job.jobId, jobId);
    assert.notEqual(job.status, 'failed', job.errorCode);
    if (job.status === 'done') {
      assert.equal(job.processCount, 1);
      const snapshot = await ctx.request.get(base + '/api/state', { headers });
      assert.equal(snapshot.status(), 200);
      return snapshot.json();
    }
    await wait(150);
  }
  throw new Error('The workout worker did not finish job ' + jobId);
}

export async function confirmImport(page) {
  const [response] = await Promise.all([
    page.waitForResponse(item => new URL(item.url()).pathname === '/api/import' && item.request().method() === 'POST'),
    page.locator('#import-save-form button[type=submit]').click(),
  ]);
  await page.locator('dialog').waitFor({ state: 'hidden' });
  if (response.status() === 200) return;
  assert.equal(response.status(), 202);
  const job = await response.json();
  assert.match(job.jobId, /^[a-zA-Z0-9_-]+$/);
  await page.locator(`[data-job-id="${job.jobId}"][data-job-status="done"]`).waitFor();
}
