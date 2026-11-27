import { escapeHTML as esc } from './format.js';
import { request } from './api.js';

const labels = { pending: 'Ожидает выдачи', queued: 'В очереди', processing: 'Обрабатывается', done: 'Завершён', failed: 'Ошибка импорта' };
function ongoing(job) { return ['pending', 'queued', 'processing'].includes(job.status); }

export function importReceipt(job) {
  let detail = '';
  if (job.status === 'processing') detail = `Попытка ${job.attempt}.`;
  if (job.status === 'done') detail = `Добавлено: ${job.imported}. Уже в дневнике: ${job.duplicates}.`;
  if (job.status === 'failed') detail = `Код: ${job.errorCode || 'import_failed'}. Проверьте файл и запустите новый импорт.`;
  return `<li data-job-id="${esc(job.jobId)}" data-job-status="${esc(job.status)}"><strong>${esc(labels[job.status] || 'Статус неизвестен')}</strong> <span>${esc(detail)}</span><small>Задание <code>${esc(job.jobId)}</code></small></li>`;
}

// Owner-scoped receipts are always loaded from the server. Leaving the page or
// changing identity invalidates in-flight reads and stops the polling timer.
export function createImportHistory(ctx) {
  let jobs = [], error = '', visible = false, generation = 0, timer = null;
  function reset() {
    generation++;
    clearTimeout(timer);
    jobs = []; visible = false; error = '';
  }
  function view() {
    if (!jobs.length && !error) return '';
    const alert = error ? `<p role="alert">${esc(error)} <button type="button" class="text-link" data-action="import-status-retry">Повторить</button></p>` : '';
    return `<section class="panel import-history"><h2>Импорт тренировок</h2>${alert}<ul aria-live="polite">${jobs.map(importReceipt).join('')}</ul></section>`;
  }
  function draw() { if (visible) ctx.showImportHistory(view()); }
  async function reload() {
    if (!visible) return;
    clearTimeout(timer);
    const version = ++generation;
    try {
      const result = await request('/api/import/jobs');
      if (version !== generation) return;
      const fresh = result.jobs;
      const justFinished = fresh.some(job => job.status === 'done' && !jobs.some(old => old.jobId === job.jobId && old.status === 'done'));
      const changed = error || JSON.stringify(fresh) !== JSON.stringify(jobs);
      error = ''; jobs = fresh;
      if (changed) draw();
      if (justFinished) await ctx.refreshDiary();
    } catch (cause) {
      if (version !== generation || cause.code === 'stale_session') return;
      if (cause.code === 'session_changed') { ctx.onError(cause); return; }
      error = 'Не удалось получить статус импорта.'; draw();
    } finally {
      if (version === generation && visible && (error || jobs.some(ongoing))) timer = setTimeout(reload, error ? 5000 : 1200);
    }
  }
  function setVisible(value) {
    if (visible === value) return;
    visible = value;
    clearTimeout(timer); generation++;
    if (visible) void reload();
  }
  function accepted(job) {
    clearTimeout(timer); generation++;
    jobs = [job, ...jobs.filter(item => item.jobId !== job.jobId)].slice(0, 20);
    error = ''; draw();
    if (visible) {
      if (job.status === 'done') void ctx.refreshDiary();
      void reload();
    }
  }
  return { view, reset, setVisible, reload, accepted };
}
