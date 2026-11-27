import { escapeHTML as esc } from './format.js';
import { request } from './api.js';

const labels = { pending: 'Ожидает выдачи', queued: 'В очереди', processing: 'Обрабатывается', done: 'Завершён', failed: 'Ошибка импорта' };
const failureHelp = new Map([
  ['invalid_file', 'Проверьте формат CSV или TCX и содержимое файла перед повторной загрузкой.'],
  ['invalid_workouts', 'Проверьте даты и параметры тренировок через предварительный просмотр файла.'],
  ['conflict', 'Уже сохранённая тренировка расходится с данными файла. Сравните записи и исправьте файл перед повторной загрузкой.'],
  ['capacity', 'В дневнике достигнут лимит записей. Освободите место и загрузите файл снова.'],
  ['attempts_exhausted', 'Сервис исчерпал попытки обработки. Повторите импорт позже. При повторной ошибке сообщите номер задания.'],
]);
function ongoing(job) { return ['pending', 'queued', 'processing'].includes(job.status); }

export function importReceipt(job) {
  let detail = '';
  if (job.status === 'processing') detail = `Попытка ${job.attempt}.`;
  if (job.status === 'done') detail = `Добавлено: ${job.imported}. Уже в дневнике: ${job.duplicates}.`;
  if (job.status === 'failed') {
    const help = failureHelp.get(job.errorCode) || 'При обращении за помощью укажите номер задания и код ошибки.';
    detail = `${help} Код: ${job.errorCode || 'import_failed'}.`;
  }
  return `<li data-job-id="${esc(job.jobId)}" data-job-status="${esc(job.status)}"><strong>${esc(labels[job.status] || 'Статус неизвестен')}</strong> <span>${esc(detail)}</span><small>Задание <code>${esc(job.jobId)}</code></small></li>`;
}

// Owner-scoped receipts are always loaded from the server. Leaving the page or
// changing identity invalidates in-flight reads and stops the polling timer.
export function createImportHistory(ctx) {
  let jobs = [], error = '', visible = false, generation = 0, timer = null, diaryNeedsRefresh = false;
  function reset() {
    generation++;
    clearTimeout(timer);
    jobs = []; visible = false; error = ''; diaryNeedsRefresh = false;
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
      // A long-running job can finish between two pages and fall outside the
      // history limit. Resolve each such known receipt before retiring its poll.
      const listed = new Set(result.jobs.map(job => job.jobId));
      const missing = jobs.filter(job => ongoing(job) && !listed.has(job.jobId));
      const recovered = await Promise.all(missing.map(async job => {
        try { return await request('/api/import/jobs/' + encodeURIComponent(job.jobId)); }
        catch (cause) { if (cause.status === 404) return null; throw cause; }
      }));
      if (version !== generation) return;
      const fresh = [...recovered.filter(Boolean), ...result.jobs];
      if (fresh.some(job => job.status === 'done' && !jobs.some(old => old.jobId === job.jobId && old.status === 'done'))) diaryNeedsRefresh = true;
      const changed = error || JSON.stringify(fresh) !== JSON.stringify(jobs);
      error = ''; jobs = fresh;
      if (changed) draw();
      if (diaryNeedsRefresh) {
        const refreshed = await ctx.refreshDiary();
        if (version !== generation) return;
        diaryNeedsRefresh = refreshed === false;
        if (diaryNeedsRefresh) {
          error = 'Импорт завершён. Не удалось обновить тренировки в дневнике.'; draw();
        }
      }
    } catch (cause) {
      if (version !== generation || cause.code === 'stale_session') return;
      if (cause.code === 'session_changed') { ctx.onError(cause); return; }
      if (!error) { error = 'Не удалось получить статус импорта.'; draw(); }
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
    if (job.status === 'done' && !jobs.some(old => old.jobId === job.jobId && old.status === 'done')) diaryNeedsRefresh = true;
    const retained = jobs.filter(item => item.jobId !== job.jobId);
    jobs = [job, ...retained.filter(ongoing), ...retained.filter(item => !ongoing(item)).slice(0, 19)];
    error = ''; draw();
    if (visible) void reload();
  }
  return { view, reset, setVisible, reload, accepted };
}
