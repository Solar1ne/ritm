import { activityCalendar } from './consistency.js';
import { dateLabel, plural } from './format.js';

const metrics = {
  sleep: { label: 'Сон', title: 'Среднее время сна', unit: 'ч', note: 'Среднее по дням с записью сна. Для каждого дня берём последнюю отметку сна в дневнике.' },
  fatigue: { label: 'Усталость', title: 'Средняя усталость', unit: 'из 10', note: 'Среднее по дням с оценкой усталости. Для каждого дня берём последнюю оценку в дневнике, по шкале от 1 до 10.' },
  workouts: { label: 'Тренировки', title: 'Записано тренировок', unit: '', note: 'Учитываются тренировки из раздела «Моё движение», добавленные вручную или из файла. Отметка о выполнении плана сама по себе тренировку сюда не добавляет.' },
  minutes: { label: 'Минуты', title: 'Длительность записанных тренировок', unit: 'мин', note: 'Сумма минут из раздела «Моё движение», записанных вручную или из файла. Длительность занятий по плану в сумму не входит.' },
};
const periods = [7, 28];
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const averageMetric = metric => metric === 'sleep' || metric === 'fatigue';

function summarize(days, metric) {
  let count = 0, sum = 0;
  const average = averageMetric(metric);
  for (const day of days) {
    if (average) {
      if (!Number.isFinite(day[metric])) continue;
      sum += day[metric];
    } else {
      if (!day.workouts.length) continue;
      sum += metric === 'workouts' ? day.workouts.length : day.workouts.reduce((total, workout) => total + workout.minutes, 0);
    }
    count++;
  }
  return { from: days[0].date, through: days.at(-1).date, count, length: days.length, value: average ? (count ? sum / count : null) : sum };
}

export function comparePeriods(state, period, metric) {
  if (!periods.includes(period) || !Object.hasOwn(metrics, metric)) throw new RangeError('Unknown comparison');
  const today = state?.today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const asDate = new Date(`${today}T12:00:00Z`);
  if (!Number.isFinite(asDate.getTime()) || asDate.toISOString().slice(0, 10) !== today) return null;
  // The existing calendar resolves multiple entries per day and keeps plan
  // completions separate from recorded workouts. Exclude today's partial data.
  const days = activityCalendar(state, period === 7 ? 30 : 90).slice(-(period * 2 + 1), -1);
  const priorDays = days.slice(0, period), recentDays = days.slice(period);
  const prior = summarize(priorDays, metric), recent = summarize(recentDays, metric);
  const delta = prior.count && recent.count ? recent.value - prior.value : null;
  const step = period === 7 ? 1 : 7;
  const buckets = [];
  for (let i = 0; i < period; i += step) {
    buckets.push({ prior: summarize(priorDays.slice(i, i + step), metric), recent: summarize(recentDays.slice(i, i + step), metric) });
  }
  return { prior, recent, delta, buckets };
}

function formattedRange(group, full = false) {
  // Always include years in detailed date ranges, including windows over New Year.
  const sameYear = group.from.slice(0, 4) === group.through.slice(0, 4);
  const opts = { day: 'numeric', month: 'short' };
  if (group.from === group.through) return dateLabel(group.from, full ? { ...opts, year: 'numeric' } : opts);
  return `${dateLabel(group.from, full && !sameYear ? { ...opts, year: 'numeric' } : opts)} – ${dateLabel(group.through, full ? { ...opts, year: 'numeric' } : opts)}`;
}

function quantity(value, metric) {
  if (value == null) return '—';
  const unit = metrics[metric].unit;
  return number.format(value) + (unit ? ' ' + unit : '');
}

function coverage(group, metric) {
  return `${group.count} из ${group.length} ${plural(group.length, ['дня', 'дней', 'дней'])} ${averageMetric(metric) ? 'с отметкой' : 'с тренировками'}`;
}

function periodStat(label, group, metric, current) {
  return `<div class="trends-stat${current ? ' is-recent' : ''}"><dt>${label}</dt>
    <dd class="trends-quantity">${quantity(group.value, metric)}</dd>
    <dd class="trends-dates">${formattedRange(group, true)}</dd>
    <dd class="trends-count">${coverage(group, metric)}</dd></div>`;
}

function diffText(delta, metric) {
  if (delta == null) return 'Для сравнения нужны записи в обоих периодах.';
  if (delta === 0) return 'Без изменений';
  const magnitude = Math.abs(delta);
  const sign = delta > 0 ? '+' : '−';
  const display = number.format(magnitude);
  const unit = metric === 'fatigue' ? (Number.isInteger(magnitude) ? plural(magnitude, ['балл', 'балла', 'баллов']) : 'балла')
    : metric === 'workouts' ? 'трен.' : metrics[metric].unit;
  if (magnitude < 0.05) return `${delta > 0 ? 'Рост' : 'Снижение'} менее чем на 0,1 ${unit}`;
  return `Изменение за период <strong>${sign}${display} ${unit}</strong>`;
}

function bucketValue(bucket, metric) {
  return bucket.count ? quantity(bucket.value, metric) : 'Нет записей';
}

function chart(buckets, metric) {
  const maximum = Math.max(1, ...buckets.flatMap(pair => [pair.prior.value, pair.recent.value]));
  const bar = (item, series) => {
    if (!item.count) return '<span class="trends-gap">—</span>';
    if (item.value === 0) return `<span class="trends-zero ${series}"></span>`;
    return `<span class="trends-bar ${series}" style="height:${item.value / maximum * 100}%"></span>`;
  };
  const isDaily = buckets[0].recent.length === 1;
  const title = isDaily ? 'По дням' : 'По неделям';
  return `<div class="trends-chart">
    <div class="trends-chart-head"><h3>${title}</h3><p class="trends-legend"><span>Прошлый</span><span>Последний</span></p></div>
    <div class="trends-plot" aria-hidden="true"><div class="trends-axis"><span>${number.format(maximum)}</span><span>0</span></div>${buckets.map(({ prior, recent }, index) => `<div class="trends-column"><div class="trends-pair">${bar(prior, 'prior')}${bar(recent, 'recent')}</div><span>${isDaily ? dateLabel(recent.from, { weekday: 'short' }) : `Нед. ${index + 1}`}</span></div>`).join('')}</div>
    <details class="trends-details"><summary>Даты и значения ${isDaily ? 'по дням' : 'по неделям'}</summary>
    <table><caption>${metrics[metric].title}</caption><thead><tr><th scope="col">Прошлый период</th><th scope="col">Последний период</th></tr></thead><tbody>
    ${buckets.map(pair => `<tr>${[pair.prior, pair.recent].map(item => `<td><span>${formattedRange(item, true)}</span><strong>${bucketValue(item, metric)}</strong>${isDaily ? '' : `<small>${coverage(item, metric)}</small>`}</td>`).join('')}</tr>`).join('')}
    </tbody></table></details></div>`;
}

export function createTrends({ getState, render }) {
  let period = 7, metric = 'sleep';
  function reset() { period = 7; metric = 'sleep'; }
  function handleClick(action, button) {
    if (action !== 'trends-period' && action !== 'trends-metric') return false;
    const value = action === 'trends-period' ? Number(button.dataset.days) : button.dataset.metric;
    if (action === 'trends-period' ? !periods.includes(value) || period === value : !Object.hasOwn(metrics, value) || metric === value) return true;
    if (action === 'trends-period') period = value;
    else metric = value;
    render();
    button.ownerDocument?.querySelector(`[data-action="${action}"][aria-pressed="true"]`)?.focus({ preventScroll: true });
    return true;
  }
  function view() {
    const result = comparePeriods(getState(), period, metric);
    if (!result) return '<section class="panel trends"><h2>Сравнение периодов</h2><p>Ожидаем календарную дату сервера.</p></section>';
    const emptyLink = !result.prior.count && !result.recent.count
      ? (averageMetric(metric) ? '<a class="button ghost" href="#journal">Открыть дневник</a>' : '<a class="button ghost" href="#activities">Открыть тренировки</a>') : '';
    return `<section class="panel trends" data-metric="${metric}" aria-labelledby="trends-title"><header class="trends-head"><div><h2 id="trends-title">Сравнение периодов</h2><p>Два периода по ${period} дней. Последний закончился вчера.</p></div>
      <div class="trends-period" role="group" aria-label="Длина сравниваемых периодов">${periods.map(days => `<button type="button" data-action="trends-period" data-days="${days}" aria-pressed="${days === period}">${days} дней</button>`).join('')}</div></header>
      <div class="trends-metrics" role="group" aria-label="Показатель для сравнения">${Object.entries(metrics).map(([key, def]) => `<button type="button" data-action="trends-metric" data-metric="${key}" aria-pressed="${key === metric}">${def.label}</button>`).join('')}</div>
      <div class="trends-body"><div class="trends-reading"><h3>${metrics[metric].title}</h3><dl class="trends-summary">${periodStat('Последний период', result.recent, metric, true)}${periodStat('Прошлый период', result.prior, metric, false)}</dl>
      <p class="trends-delta" role="status">${diffText(result.delta, metric)}</p>${emptyLink}</div>${chart(result.buckets, metric)}</div>
      <p class="trends-note">${metrics[metric].note} Прочерк означает, что за эти дни нет записей.</p></section>`;
  }
  return { view, handleClick, reset };
}
