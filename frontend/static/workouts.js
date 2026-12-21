import { workoutRecordsView, workoutStartFormatter } from './workout-records.js';
import { icon } from './icons.js';
import { movementGoalView } from './movement-goal.js';
import { workoutKinds, runningMetrics, runPace, formatPace } from './activity-metrics.js';
import { escapeHTML as esc, dateLabel, isoDate, timeZone } from './format.js';

export { workoutKinds } from './activity-metrics.js';

export function workoutSourceLabel(source) {
  if (source === 'manual') return 'Записано вручную';
  if (source === 'csv' || source === 'tcx') return source.toUpperCase();
  return source || 'Источник не указан';
}

export function workoutForm(current, previous, now = new Date()) {
  const zone = current.timeZone || timeZone();
  const clock = current.today === isoDate(now, zone)
    ? new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now) : '';
  const kind = previous?.kind ?? 'walk';
  const distance = previous?.distanceMeters == null ? '' : previous.distanceMeters / 1000;
  return `<form id="workout-form">
    <label class="field"><span class="field-label">Вид тренировки</span><select name="kind">${Object.entries(workoutKinds).map(([value, label]) => `<option value="${value}"${value === kind ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    <label class="field"><span class="field-label">Дата тренировки</span><input type="date" name="date" min="1970-01-01" max="${esc(current.today)}" value="${esc(current.today)}" required></label>
    <label class="field"><span class="field-label">Время начала · ${esc(zone)}</span><input type="time" name="startTime" value="${clock}" required></label>
    <label class="field"><span class="field-label">Длительность, мин</span><input type="number" name="minutes" inputmode="decimal" min="0" max="1440" step="any" value="${esc(previous?.minutes ?? '')}" required></label>
    <label class="field"><span class="field-label">Дистанция, км · по желанию</span><input type="number" name="distanceKm" inputmode="decimal" min="0" max="1000" step="any" value="${esc(distance)}"></label>
    <div id="form-error" class="form-error" role="alert"></div><div class="dialog-actions"><button type="button" class="button outline" data-action="close">Отмена</button><button type="submit" class="button primary">Сохранить тренировку</button></div>
  </form>`;
}

export function activitiesView(current, importHistory = '') {
  const items = [...(current.workouts || [])].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const formatStart = workoutStartFormatter(current.timeZone);
  const metrics = runningMetrics(items, current.today);
  const number = (value, digits = 1) => value.toLocaleString('ru-RU', { maximumFractionDigits: digits });
  const stats = metrics.from ? `<div class="section-title"><h2>Бег за 30 дней <span class="meta">${dateLabel(metrics.from)} — ${dateLabel(metrics.through)}</span></h2></div>
    <section class="stats" aria-label="Записанные пробежки за последние 30 дней">
      <div class="stat"><p class="stat-label">${icon('run')}Пробежки</p><p class="stat-value">${metrics.totalRuns}<span>всего</span></p><p class="stat-foot">Записано минут: ${number(metrics.totalMinutes)}</p></div>
      <div class="stat"><p class="stat-label">${icon('chart')}Известная дистанция</p><p class="stat-value">${metrics.knownDistanceMeters == null ? '—' : number(metrics.knownDistanceMeters / 1000, 2)}<span>км</span></p><p class="stat-foot">${metrics.knownDistanceMeters == null ? 'Нет записанной дистанции' : metrics.missingDistanceRuns ? `${metrics.missingDistanceRuns} без дистанции` : `Записей с дистанцией: ${metrics.knownDistanceRuns}`}</p></div>
      <div class="stat"><p class="stat-label">${icon('clock')}Средний темп</p><p class="stat-value">${formatPace(metrics.paceMinutesPerKm)}</p><p class="stat-foot">${metrics.paceMinutesPerKm == null ? 'Темп появится с дистанцией' : `мин/км · записей: ${metrics.paceRuns}`}</p></div>
    </section><p class="small-print">Средний темп — сумма записанных минут пробежек с положительной дистанцией, делённая на их суммарную дистанцию. Время без движения отдельно не выделяется.</p>` : '<p class="small-print">Статистика появится после получения текущей даты сервера.</p>';
  return `<header class="page-heading"><h1>Моё движение</h1></header><div class="feature-toolbar"><button class="button primary" data-action="workout-new">${icon('plus')} Записать тренировку</button><button class="button outline" data-action="import-open">Импорт тренировок</button><button class="button ghost" data-action="import-template">${icon('download')} Шаблон CSV</button><a class="button outline" href="#gyms">${icon('pin')} Найти зал</a></div>
    <p class="small-print">CSV по шаблону Ритма или TCX v2, до 100 тренировок и 1 МиБ за раз. Это импорт файла, без подключения к аккаунту часов. FIT не поддерживается.</p>
    <div id="import-history">${importHistory}</div>${movementGoalView(current)}
    ${stats}
    ${workoutRecordsView(items, current.today, formatStart)}
    ${items.length ? `<div class="activity-list">${items.map(item => {
      const pace = runPace(item);
      const distance = item.distanceMeters == null ? 'Дистанция не указана' : `${number(item.distanceMeters / 1000, 2)} км`;
      return `<article class="activity-row"><span class="session-symbol">${icon(item.kind === 'run' ? 'run' : item.kind === 'strength' ? 'strength' : 'leaf')}</span><div><h3 tabindex="-1" id="workout-source-${esc(item.id)}">${esc(workoutKinds[item.kind] || 'Активность')}</h3><p>${esc(formatStart(item))} · ${number(item.minutes)} мин · ${distance}${pace == null ? '' : ` · ${formatPace(pace)} мин/км`}</p><small>${esc(workoutSourceLabel(item.source))} · ${item.sessionId ? 'Связано с занятием в плане' : 'Отдельная активность'}</small></div><div class="activity-actions"><button class="button ghost" type="button" data-action="workout-repeat" data-id="${esc(item.id)}" aria-label="Повторить: ${esc(workoutKinds[item.kind])}, ${dateLabel(item.date)}">Повторить</button><button class="icon-button" aria-label="Удалить тренировку за ${dateLabel(item.date)}" data-action="workout-delete" data-id="${esc(item.id)}">${icon('close')}</button></div></article>`;
    }).join('')}</div>` : '<div class="empty-state"><h2>Пока нет тренировок</h2><p>Запишите первое занятие или загрузите файл с тренировки.</p></div>'}
    <p class="small-print">В статистику входит длительность записанных тренировок. Выполнение занятий по плану отмечается отдельно.</p>`;
}
