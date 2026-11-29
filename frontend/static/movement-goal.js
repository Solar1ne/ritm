import { escapeHTML as esc, weekLabel } from './format.js';
import { workoutKinds } from './activity-metrics.js';

const metrics = {
  minutes: { label: 'Время', unit: 'мин', targetLabel: 'Минут в неделю', min: 1, max: 10080, step: 1, example: 90 },
  distance: { label: 'Дистанция', unit: 'км', targetLabel: 'Километров в неделю', min: 0.01, max: 7000, step: 0.01, example: 10 },
  count: { label: 'Количество тренировок', unit: 'трен.', targetLabel: 'Тренировок в неделю', min: 1, max: 500, step: 1, example: 3 },
};
const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const sport = kind => workoutKinds[kind] || 'Все виды движения';

export function movementGoalSummary(progress) {
  if (!progress?.goal) return '';
  const { goal, actual } = progress;
  return `${format.format(actual)} из ${format.format(goal.target)} ${metrics[goal.metric].unit} · ${sport(goal.kind)}`;
}

function weekResult(p) {
  if (!p.goal) return '<span class="movement-goal-muted">Без цели</span>';
  return `<span>${esc(movementGoalSummary(p))}</span><strong>${p.actual >= p.goal.target ? 'Достигнута' : 'Не достигнута'}</strong>`;
}

export function movementGoalView(current) {
  const [p, ...previous] = current.movementProgress || [];
  const heading = '<h2 id="movement-goal-title">Недельная цель</h2>';
  const history = previous.some(w => w.goal) ? `<details class="movement-goal-history"><summary>Прошлые недели</summary><ul>${previous.map(w => `<li><span>${weekLabel(w.weekStart)}</span>${weekResult(w)}</li>`).join('')}</ul></details>` : '';
  if (!p?.goal) {
    return `<section class="panel movement-goal" aria-labelledby="movement-goal-title"><div class="movement-goal-head"><div>${heading}<p>Выберите время, дистанцию или число тренировок на неделю.</p></div><button type="button" class="button outline" data-action="movement-goal-edit">Задать цель</button></div>${history}</section>`;
  }
  const { goal, actual } = p;
  const unit = metrics[goal.metric].unit;
  const remaining = Math.max(0, goal.target - actual);
  const progress = Math.min(actual, goal.target);
  return `<section class="panel movement-goal" aria-labelledby="movement-goal-title">
    <div class="movement-goal-head"><div>${heading}<p>${esc(sport(goal.kind))} · ${weekLabel(p.weekStart)}</p></div><button type="button" class="button outline" data-action="movement-goal-edit">Изменить цель</button></div>
    <div class="movement-goal-metrics"><p><strong>${format.format(actual)}</strong> из ${format.format(goal.target)} ${unit}</p><span>${remaining > 0 ? `Осталось ${remaining < 0.01 ? 'меньше 0,01' : format.format(remaining)} ${unit}` : 'Цель достигнута'}</span></div>
    <progress max="${goal.target}" value="${progress}" aria-label="Недельная цель" aria-valuetext="${esc(movementGoalSummary(p))}"></progress>
    ${p.missingDistance ? `<p class="movement-goal-note">Тренировки без дистанции за эту неделю: ${p.missingDistance}. В сумму вошли только известные километры.</p>` : ''}
    ${history}</section>`;
}

export function createMovementGoal(ctx) {
  let command = null;
  function open(clear = false) {
    const current = ctx.getState();
    if (!current.profile) { ctx.profileDialog(() => open(clear)); return; }
    const goal = current.movementProgress?.[0]?.goal;
    command = { revision: current.revision, weekStart: current.currentWeekStart, binding: current.sessionBinding };
    const errorBox = '<div class="form-error" id="form-error" role="alert"></div>';
    if (clear) {
      ctx.openDialog(ctx.dialogHeader('Снять недельную цель?', 'Прошлые недели сохранят свои цели. Записанные тренировки останутся в истории движения.') +
        `<form id="movement-goal-clear-form">${errorBox}<div class="dialog-actions"><button type="button" class="button outline" data-action="close">Отмена</button><button type="submit" class="button danger">Снять цель</button></div></form>`);
      return;
    }
    const metric = goal?.metric || 'minutes', settings = metrics[metric];
    ctx.openDialog(ctx.dialogHeader('Недельная цель', 'Считаем записанные и импортированные тренировки с понедельника. Цель повторяется каждую неделю, пока вы её не измените.') +
      `<form id="movement-goal-form">
      <label class="field"><span class="field-label">Что отслеживать</span><select name="metric">${Object.entries(metrics).map(([id, m]) => `<option value="${id}" ${id === metric ? 'selected' : ''}>${m.label}</option>`).join('')}</select></label>
      <label class="field"><span class="field-label" id="goal-target-label">${settings.targetLabel}</span><input type="number" name="target" required min="${settings.min}" max="${settings.max}" step="${settings.step}" value="${goal?.target ?? ''}" placeholder="${settings.example}"></label>
      <label class="field"><span class="field-label">Вид движения</span><select name="kind"><option value="">Все виды движения</option>${Object.entries(workoutKinds).map(([key,label]) => `<option value="${key}" ${key === goal?.kind ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
      ${errorBox}<div class="dialog-actions">${goal ? '<button type="button" class="button ghost" data-action="movement-goal-clear">Снять цель</button>' : ''}<button type="button" class="button outline" data-action="close">Отмена</button><button type="submit" class="button primary">Сохранить цель</button></div></form>`);
    const form = document.getElementById('movement-goal-form');
    form.elements.metric.addEventListener('change', () => {
      const selected = metrics[form.elements.metric.value];
      Object.assign(form.elements.target, { min: selected.min, max: selected.max, step: selected.step, placeholder: selected.example, value: '' });
      form.querySelector('#goal-target-label').textContent = selected.targetLabel;
    });
  }

  async function submit(form) {
    if (!command || command.binding !== ctx.getState().sessionBinding) throw new Error('Откройте свою недельную цель заново.');
    const { revision, weekStart } = command;
    const clear = form.id === 'movement-goal-clear-form';
    const payload = { revision, weekStart };
    if (!clear) {
      const data = new FormData(form);
      payload.goal = { metric: data.get('metric'), kind: data.get('kind'), target: Number(data.get('target')) };
    }
    if (await ctx.mutate('/api/movement-goal', payload, clear ? 'DELETE' : 'POST', clear ? 'Недельная цель снята.' : 'Недельная цель сохранена.')) command = null;
  }
  return { open, submit, reset: () => { command = null; } };
}
