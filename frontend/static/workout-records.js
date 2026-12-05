import { formatPace, personalRecords, workoutKinds } from './activity-metrics.js';
import { escapeHTML as esc, plural, timeZone } from './format.js';
import { icon } from './icons.js';

const labels = {
  duration: 'Самая долгая тренировка',
  distance: 'Самая большая дистанция',
  pace: 'Лучший средний темп',
};

export function recordValue(metric, value) {
  if (metric === 'distance') {
    if (value === 0) return 'менее 1 м';
    return value < 1000 ? `${value} м` : `${(value / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 })} км`;
  }
  if (metric === 'pace') return value ? `${formatPace(value / 60)} мин/км` : 'менее 1 с/км';
  if (value === 0) return 'менее 1 с';
  const hours = Math.floor(value / 3600), minutes = Math.floor(value % 3600 / 60), seconds = value % 60;
  return [hours && `${hours} ч`, minutes && `${minutes} мин`, seconds && `${seconds} с`].filter(Boolean).join(' ');
}

export function workoutStartFormatter(zone = timeZone()) {
  const day = new Intl.DateTimeFormat('ru-RU', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  const time = new Intl.DateTimeFormat('ru-RU', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return workout => {
    const savedDate = day.format(new Date(workout.date + 'T12:00:00Z'));
    const instant = Date.parse(workout.startedAt);
    if (!Number.isFinite(instant)) return savedDate;
    const clock = time.format(instant);
    // A date-only CSV row is persisted at local midnight. Its actual start time is unknown.
    if (workout.source === 'csv' && clock === '00:00') return savedDate;
    return `${savedDate}, ${clock}`;
  };
}

function recordRow(metric, best, formatStart) {
  const sources = best.workouts.map(workout => {
    const stamp = esc(formatStart(workout));
    return `<button type="button" class="record-source" data-action="workout-source" data-id="${esc(workout.id)}"
      aria-label="Показать тренировку в журнале: ${stamp}">${stamp}${icon('arrow')}</button>`;
  });
  const others = sources.length - 1;
  return `<div class="record-row" data-record="${metric}">
    <dt>${labels[metric]}</dt><dd><strong>${recordValue(metric, best.value)}</strong>
    ${sources[0]}${others ? `<details class="record-ties"><summary>Ещё ${others} с таким результатом</summary>${sources.slice(1).join('')}</details>` : ''}</dd>
  </div>`;
}

export function workoutRecordsView(workouts, today, formatStart) {
  const groups = personalRecords(workouts, today);
  if (!groups.length) return '';
  return `<section class="panel workout-records" aria-labelledby="record-heading">
    <h2 id="record-heading">Личные рекорды</h2>
    <p class="panel-description">За всю историю по каждому виду движения. Нажмите на дату, чтобы открыть тренировку.</p>
    ${groups.map((sport, index) => `<details class="record-sport" data-sport="${sport.kind}" ${index === 0 ? 'open' : ''}>
      <summary><strong>${esc(workoutKinds[sport.kind])}</strong><span>${sport.count} ${plural(sport.count, ['тренировка','тренировки','тренировок'])}</span></summary>
      <dl>${Object.keys(labels).filter(metric => sport[metric]).map(metric => recordRow(metric, sport[metric], formatStart)).join('')}</dl>
      ${sport.pace ? '<p class="small-print">Темп рассчитан за всю пробежку по её длительности и дистанции.</p>' : ''}
    </details>`).join('')}
  </section>`;
}
