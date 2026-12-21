import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { about, lab, routes } from '../static/views.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function block(css, selector) {
  return css.match(new RegExp(`(?:^|[\\n{}])\\s*${selector} \\{[^}]*\\}`))?.[0] ?? '';
}

function mediaRule(css, query, selector) {
  const re = new RegExp(query, 'g');
  for (const match of css.matchAll(re)) {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    for (; end < css.length && depth > 0; end += 1) {
      if (css[end] === '{') depth += 1;
      else if (css[end] === '}') depth -= 1;
    }
    const found = block(css.slice(start, end - 1), selector);
    if (found) return found;
  }
  return '';
}

test('coach.js keeps the assistant copy and the task control', () => {
  const js = staticFile('coach.js');
  for (const text of [
    'AI пока не подключён',
    'Записать день',
    'Проверить и отправить',
    'data-action="coach-task"',
    'Что увидит AI',
    'Проверьте запись',
  ]) {
    assert.ok(js.includes(text), text);
  }
  assert.match(js, /aria-pressed="\$\{key === task\}"/);
});

test('views.js keeps about and lab copy, the primary check, and the warning pill', () => {
  const js = staticFile('views.js');
  for (const text of ['Как работает Ритм', 'Лаборатория Ритма', 'Проверить 5 сценариев', 'Критический конфликт']) {
    assert.ok(js.includes(text), text);
  }
  assert.equal(routes.about.title, 'Как работает Ритм');
  assert.equal(routes.about.icon, 'info');
  assert.equal(routes.lab.title, 'Лаборатория Ритма');
  assert.match(js, /lab: 'PoC'/);
  assert.match(js, /class="button primary" data-action="lab-all"/);
  assert.match(js, /data-action="lab-one"/);
  assert.match(js, /i === 3 \? 'orange' : 'neutral'/);
  const html = lab();
  assert.match(html, /class="button primary" data-action="lab-all"[^>]*>[\s\S]*Проверить 5 сценариев/);
  assert.equal(
    [...html.matchAll(/class="pill (orange|neutral)"/g)].map((match) => match[1]).join(','),
    'neutral,neutral,neutral,orange,neutral',
  );
  assert.match(html, /class="pill orange"[\s\S]*Критический конфликт/);
});

test('about steps keep their text and sit in one group', () => {
  const html = about();
  for (const text of [
    'Задайте свой ритм',
    'Цель, опыт, удобные дни и длительность занятия. Из них складывается базовый недельный план.',
    'Отмечайте реальность',
    'Выполнили или пропустили занятие, сколько спали, насколько устали. Короткая запись — вместо длинного отчёта.',
    'Понимайте каждое изменение',
    'Недосып и сильная усталость имеют приоритет. Два пропуска упрощают расписание. Полное выполнение при хорошем восстановлении позволяет предложить небольшой прогресс.',
    'Оставайтесь автором своего плана',
    'Следующая неделя — отдельное предложение. Оно не меняет прошлые занятия и не увеличивает нагрузку при каждом нажатии.',
  ]) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /<div class="about-steps">(?:<section class="about-step">[\s\S]*?<\/section>){4}<\/div>/);
});

test('design.css paints pressed coach tasks and cards the task', () => {
  const css = staticFile('design.css');
  const task = block(css, String.raw`\.coach-task`);
  assert.match(task, /background:\s*var\(--surface\)/);
  assert.match(task, /border:\s*1px solid var\(--line\)/);
  assert.match(task, /min-height:\s*56px/);
  const pressed = block(css, String.raw`\.coach-task\[aria-pressed=true\]`);
  assert.match(pressed, /background:\s*var\(--accent-soft\)/);
  assert.match(pressed, /border:\s*1px solid var\(--accent\)/);
  assert.match(pressed, /border-radius:\s*12px/);
});

test('design.css cards about steps and pairs them above 760px', () => {
  const css = staticFile('design.css');
  const step = block(css, String.raw`\.about-step`);
  assert.match(step, /background:\s*var\(--surface\)/);
  assert.match(step, /border:\s*1px solid var\(--line\)/);
  assert.match(step, /border-radius:\s*12px/);
  const wide = mediaRule(css, String.raw`@media \(min-width: 761px\) \{`, String.raw`\.about-steps`);
  assert.match(wide, /display:\s*grid/);
  assert.match(wide, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test('design.css lays lab scenarios in a row, as a list under 760px, and keeps the warning pill', () => {
  const css = staticFile('design.css');
  const grid = block(css, String.raw`\.lab-grid`);
  assert.match(grid, /display:\s*grid/);
  assert.match(grid, /grid-template-columns:\s*repeat\(5,\s*minmax\(0,\s*1fr\)\)/);
  const narrow = mediaRule(css, String.raw`@media \(max-width: 760px\) \{`, String.raw`\.lab-grid`);
  assert.match(narrow, /grid-template-columns:\s*1fr/);
  const pill = block(css, String.raw`\.pill\.orange`);
  assert.match(pill, /background:\s*var\(--warning-soft\)/);
  assert.match(pill, /color:\s*var\(--warning\)/);
});
