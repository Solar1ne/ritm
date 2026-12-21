import { addDays, dateLabel, escapeHTML as esc, monday, plural, shortDays } from './format.js';
import { icon } from './icons.js';

const errorBox = '<div class="form-error" id="form-error" role="alert"></div>';
const times = number => plural(number, ['день', 'дня', 'дней']);
const range = start => `${dateLabel(start, { day: 'numeric', month: 'short' })} — ${dateLabel(addDays(start, 6), { day: 'numeric', month: 'short', year: 'numeric' })}`;
function habitID() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function habitCard(habit, start, state) {
  const current = start === monday(state.today);
  const dates = new Set(habit.dates || []);
  const days = shortDays.map((label, i) => {
    const date = addDays(start, i), checked = dates.has(date);
    const disabled = habit.archived || date < habit.startDate || date > state.today || date < state.historyEditableFrom;
    return { date, checked, button: `<button class="habit-day" data-action="habit-check" data-id="${esc(habit.id)}" data-date="${date}" data-done="${!checked}" aria-label="${esc(habit.name)}, ${dateLabel(date)}" aria-pressed="${checked}" ${date === state.today ? 'aria-current="date"' : ''} ${disabled ? 'disabled' : ''}><span>${label}</span><b>${checked ? icon('check') : Number(date.slice(-2))}</b></button>` };
  });
  const count = days.filter(day => day.checked).length;
  return `<article class="habit-card"><div class="habit-card-head"><h2>${esc(habit.name)}</h2><button type="button" class="icon-button" data-action="habit-edit" data-id="${esc(habit.id)}" aria-label="Настроить привычку ${esc(habit.name)}">${icon('settings')}</button></div>
    <p class="habit-progress">${current ? `<strong>${count} из ${habit.weeklyTarget}</strong> · ${!habit.archived && count >= habit.weeklyTarget ? 'цель выполнена' : 'дней на этой неделе'}` : `<strong>${count} ${times(count)}</strong> с отметкой за неделю`}</p>
    <div class="habit-week" role="group" aria-label="Отметки за неделю">${days.map(day => day.button).join('')}</div>
    <div class="habit-card-foot"><span>С ${dateLabel(habit.startDate, { day:'numeric', month:'short', year:'numeric' })}</span><span>Всего · ${dates.size} ${times(dates.size)}</span></div></article>`;
}

export function createHabits(ctx) {
  let selectedWeek = '', archiveOpen = false, command = null;
  const state = ctx.getState;
  const habits = () => state().habits || [];
  function reset() { selectedWeek = ''; archiveOpen = false; command = null; }
  function bounds() {
    const current = monday(state().today);
    const first = habits().reduce((date, h) => h.startDate < date ? h.startDate : date, state().today);
    return { current, first: monday(first) };
  }
  function view() {
    const { current, first } = bounds();
    const week = selectedWeek >= first && selectedWeek <= current ? selectedWeek : current;
    const active = habits().filter(h => !h.archived);
    const archived = habits().filter(h => h.archived);
    const maximum = state().limits?.habits;
    const full = maximum && habits().length >= maximum;
    const visible = list => list.filter(h => h.startDate <= addDays(week, 6)).map(h => habitCard(h, week, state())).join('');
    return `<div class="page-heading"><div><h1>Мои привычки</h1><p class="subtitle">Выберите свой ритм и отмечайте дни выполнения.</p></div><button class="button primary" data-action="habit-add" aria-label="Добавить привычку" ${full ? 'disabled' : ''}>${icon('plus')}<span>Добавить привычку</span></button></div>
      ${full ? `<p class="notice">Сохранено ${maximum} привычек. Для новой привычки освободите место в настройках одной из них.</p>` : ''}
      ${habits().length ? `<div class="habit-week-nav"><div><span>Календарь привычек</span><h2>${range(week)}</h2></div><div class="habit-week-controls"><button class="icon-button habit-back" data-action="habit-week" data-week="${addDays(week,-7)}" aria-label="Предыдущая неделя" ${week <= first ? 'disabled' : ''}>${icon('chevron')}</button>${week < current ? `<button class="text-link" data-action="habit-week" data-week="${current}">Текущая</button>` : ''}<button class="icon-button" data-action="habit-week" data-week="${addDays(week,7)}" aria-label="Следующая неделя" ${week >= current ? 'disabled' : ''}>${icon('chevron')}</button></div></div>` : ''}
      <div class="habit-grid">${visible(active) || `<div class="habit-empty">${icon('leaf')}<h2>${!habits().length ? 'Какое действие вы хотите повторять?' : 'Активных привычек на этой неделе нет'}</h2><p>${!habits().length ? 'Например, выйти на прогулку три дня в неделю. Название и частоту выбираете вы.' : archived.length ? 'Привычку можно вернуть из архива или добавить новую.' : 'Выберите другую неделю, чтобы посмотреть отметки.'}</p></div>`}</div>
      ${archived.length ? `<section class="habit-archive"><button class="button outline" data-action="habit-archive-list" aria-expanded="${archiveOpen}">Архив привычек · ${archived.length}</button>${archiveOpen ? `<div class="habit-grid">${visible(archived) || '<p>Архивные привычки начались позже этой недели.</p>'}</div>` : ''}</section>` : ''}`;
  }
  function snapshot(mode, habit) {
    return { mode, revision: state().revision, binding: state().sessionBinding, id: habit?.id ?? habitID() };
  }
  function editor(habit) {
    if (!state().profile) { ctx.profileDialog(() => editor(habit)); return; }
    command = snapshot('edit', habit);
    const target = habit?.weeklyTarget ?? 3;
    ctx.openDialog(`${ctx.dialogHeader(habit ? 'Настройки привычки' : 'Новая привычка')}<form id="habit-form">
      <label class="field"><span class="field-label">Название привычки</span><input name="name" maxlength="60" required value="${esc(habit?.name || '')}" placeholder="Например, прогулка после обеда"></label>
      <label class="field"><span class="field-label">Цель на неделю</span><select name="weeklyTarget" required>${[1,2,3,4,5,6,7].map(n => `<option value="${n}" ${n === target ? 'selected' : ''}>${n} ${times(n)} в неделю</option>`).join('')}</select></label>
      <label class="field"><span class="field-label">Дата начала</span><input type="date" name="startDate" required ${habit ? 'readonly' : `min="${state().historyEditableFrom}" max="${state().today}"`} value="${esc(habit?.startDate || state().today)}"></label>
      ${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Отмена</button><button class="button primary" type="submit">Сохранить привычку</button></div>
      ${habit ? `<div class="habit-manage"><button type="button" class="button outline" data-action="habit-archive" data-id="${esc(habit.id)}">${habit.archived ? 'Вернуть из архива' : 'В архив'}</button><button type="button" class="button danger-outline" data-action="habit-delete" data-id="${esc(habit.id)}">Удалить привычку</button></div>` : ''}</form>`);
  }
  function currentCommand() {
    if (command && command.binding === state().sessionBinding && command.revision === state().revision) return true;
    ctx.toast('Данные обновились. Откройте настройки привычки ещё раз.'); return false;
  }
  const settings = h => ({ id:h.id, name:h.name, weeklyTarget:h.weeklyTarget, startDate:h.startDate, archived:h.archived });
  async function handleClick(action, button) {
    if (!action.startsWith('habit-')) return false;
    if (ctx.isBusy()) return true;
    const { id, date, done, week } = button.dataset || {};
    const habit = habits().find(h => h.id === id);
    switch (action) {
      case 'habit-add': editor(); break;
      case 'habit-edit': if (habit) editor(habit); break;
      case 'habit-archive-list': archiveOpen = !archiveOpen; ctx.render(); document.querySelector('[data-action="habit-archive-list"]')?.focus(); break;
      case 'habit-week': {
        const { current, first } = bounds();
        if (week >= first && week <= current && monday(week) === week) { selectedWeek = week; ctx.render(); document.querySelector('.habit-week-controls button:not(:disabled)')?.focus(); }
        break;
      }
      case 'habit-check': {
        if (!habit || habit.archived || date < habit.startDate || date < state().historyEditableFrom || date > state().today || !['true','false'].includes(done)) break;
        const saved = await ctx.mutate('/api/habits/check', { revision:state().revision, id, date, done:done === 'true' }, 'POST', done === 'true' ? 'День отмечен.' : 'Отметка снята.');
        if (saved) document.querySelector(`[data-action="habit-check"][data-id="${id}"][data-date="${date}"]`)?.focus({preventScroll:true});
        break;
      }
      case 'habit-archive': {
        if (!habit || !currentCommand() || command.id !== id) break;
        if (await ctx.mutate('/api/habits', { revision:command.revision, habit:{...settings(habit),archived:!habit.archived} }, 'POST', habit.archived ? 'Привычка снова активна.' : 'Привычка и её отметки сохранены в архиве.')) command = null;
        break;
      }
      case 'habit-delete': {
        if (!habit || !currentCommand() || command.id !== id) break;
        command = snapshot('delete', habit);
        ctx.openDialog(`${ctx.dialogHeader('Удалить привычку?', habit.name)}<p>Все отметки этой привычки будут удалены. В архиве отметки сохраняются.</p><form id="habit-delete-form">${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Отмена</button><button class="button danger" type="submit">Удалить с отметками</button></div></form>`); break;
      }
    }
    return true;
  }
  async function handleSubmit(event) {
    const form = event.target, deleting = form.id === 'habit-delete-form';
    if (form.id !== 'habit-form' && !deleting) return false;
    event.preventDefault();
    if (ctx.isBusy() || !currentCommand() || command.mode !== (deleting ? 'delete' : 'edit')) return true;
    const { id, revision } = command;
    if (deleting) {
      if (await ctx.mutate('/api/habits', {revision, id}, 'DELETE', 'Привычка удалена.')) command = null;
    } else {
      const data = new FormData(form);
      const habit = { id, name:String(data.get('name')).trim(), weeklyTarget:Number(data.get('weeklyTarget')), startDate:data.get('startDate'), archived:habits().find(h => h.id === id)?.archived ?? false };
      if (await ctx.mutate('/api/habits', {revision, habit}, 'POST', 'Привычка сохранена.')) command = null;
    }
    return true;
  }
  return { view, handleClick, handleSubmit, reset };
}
