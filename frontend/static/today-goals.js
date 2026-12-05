import { dateLabel, escapeHTML as esc, plural } from './format.js';
import { reportButton } from './weekly-report.js';
import { icon } from './icons.js';
import { movementGoalSummary } from './movement-goal.js';

export function todayGoals(state) {
  const { today } = state;
  if (!today) return '';
  const active = (state.habits || []).filter(habit => !habit.archived && habit.startDate <= today);
  const progress = state.movementProgress?.[0];
  const movement = progress?.goal ? movementGoalSummary(progress) : '';
  const complete = active.filter(habit => (habit.dates || []).includes(today)).length;
  const rows = active.slice(0, 3).map(habit => {
    const done = (habit.dates || []).includes(today);
    return `<button type="button" class="today-habit" data-action="habit-check" data-id="${esc(habit.id)}" data-date="${esc(today)}" data-done="${!done}" aria-pressed="${done}"><span class="today-habit-mark" aria-hidden="true">${icon(done ? 'check' : 'plus')}</span><span>${esc(habit.name)}</span></button>`;
  }).join('');
  const more = active.length > 3 ? `Все привычки (${active.length})` : 'Мои привычки';
  return `<section class="panel today-goals" aria-labelledby="today-goals-title">
    <div class="section-title"><h2 id="today-goals-title">Мои цели</h2>${state.ai?.configured ? '<button type="button" class="button outline" data-action="coach-week-review">Обсудить неделю с ИИ</button>' : reportButton}</div>
    <div class="today-goals-grid"><div class="today-goal-group"><h3>Привычки на сегодня</h3>
      ${active.length ? `<p class="small-print">${dateLabel(today)} · ${complete} из ${active.length} отмечено</p><div class="today-habit-list">${rows}</div><a class="text-link" href="#habits">${more} ${icon('arrow')}</a>` : '<p>Выберите действие, которое хочется повторять несколько раз в неделю.</p><button type="button" class="button outline" data-action="habit-add">Создать привычку</button>'}</div>
    <div class="today-goal-group"><h3>Движение за неделю</h3>
      ${movement ? `<p class="today-goal-value">${esc(movement)}</p>${progress.goal.metric === 'distance' && progress.missingDistance ? `<p class="small-print">Без дистанции: ${progress.missingDistance} ${plural(progress.missingDistance, ['запись', 'записи', 'записей'])}.</p>` : ''}` : '<p>Задайте, сколько хотите двигаться. Записи тренировок обновят результат.</p>'}
      <a class="text-link" href="#activities">${movement ? 'Открыть тренировки' : 'Выбрать цель'} ${icon('arrow')}</a></div></div></section>`;
}
