import { addDays, dateLabel, escapeHTML as esc, monday } from './format.js';
import { dailyHistory, historySummary } from './progress.js';
import { movementGoalSummary } from './movement-goal.js';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const weekCount = 4;

export function weeklyReport(state, offset = 0) {
  if (!state.today || !Number.isInteger(offset) || offset < 0 || offset >= weekCount) return null;
  const start = addDays(monday(state.today), -7 * offset);
  const end = addDays(start, 6);
  const through = end < state.today ? end : state.today;
  const inRange = date => date >= start && date <= through;
  const summary = historySummary(dailyHistory(state.entries, 7, end).filter(day => inRange(day.date)));
  const workouts = (state.workouts || []).filter(workout => inRange(workout.date));
  const minutes = workouts.reduce((total, workout) => total + workout.minutes, 0);
  const observations = (average, days, unit) => days ? `${number.format(average)} ${unit} · дней с данными: ${days}` : 'Нет отметок';
  const marks = (state.habits || []).reduce((total, habit) => total + (habit.dates || []).filter(inRange).length, 0);
  const progress = state.movementProgress?.find(week => week.weekStart === start);
  const rows = [
    ['Тренировки в журнале', `${workouts.length} · записано минут: ${number.format(minutes)}`],
    ['Выполнено занятий по плану', String(summary.completed)],
    ['Средний сон', observations(summary.averageSleep, summary.sleepDays, 'ч')],
    ['Средняя усталость', observations(summary.averageFatigue, summary.fatigueDays, 'из 10')],
    ['Отметки привычек', String(marks)],
  ];
  if (progress?.goal) {
    let value = movementGoalSummary(progress);
    if (progress.goal.metric === 'distance' && progress.missingDistance) value += ` · записей без дистанции: ${progress.missingDistance}`;
    rows.push(['Цель движения', value]);
  }
  return { start, through, rows };
}

const reportNote = 'Тренировка и отметка плана могут относиться к одному занятию. Средние рассчитаны только по дням с отметками.';
export const reportButton = '<button type="button" class="button outline" data-action="week-report-open">Отчёт за неделю</button>';

export function reportText(report) {
  return ['Ритм · Отчёт за неделю', `${report.start} — ${report.through}`, '', ...report.rows.map(([label, value]) => `${label}: ${value}`), '', reportNote, ''].join('\n');
}

export function reportDialog(state, offset, header) {
  const report = weeklyReport(state, offset);
  if (!report) return '';
  const tabs = Array.from({ length: weekCount }, (_, i) => {
    const start = addDays(monday(state.today), -7 * i);
    const label = i === 0 ? 'Эта неделя' : `С ${dateLabel(start, { day: 'numeric', month: 'short' })}`;
    return `<button type="button" data-action="week-report-open" data-offset="${i}" class="tab ${i === offset ? 'active' : ''}" aria-pressed="${i === offset}">${label}</button>`;
  }).join('');
  return `${header('Отчёт за неделю', `${dateLabel(report.start)} — ${dateLabel(report.through, { day: 'numeric', month: 'long', year: 'numeric' })}`)}
    <div class="tabs weekly-report-tabs" role="group" aria-label="Неделя отчёта">${tabs}</div>
    <dl class="weekly-report-rows">${report.rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>
    <p class="small-print">${reportNote}</p><div class="dialog-actions"><button type="button" class="button primary" data-action="week-report-download" data-offset="${offset}">Скачать отчёт (.txt)</button></div>`;
}
