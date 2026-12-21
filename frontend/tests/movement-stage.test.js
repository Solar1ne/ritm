import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { activitiesView } from '../static/workouts.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

const today = '2026-12-16';

function toolbarOf(html) {
  const toolbar = html.match(/<div class="feature-toolbar">[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.ok(toolbar, 'feature toolbar');
  return toolbar;
}

test('the movement toolbar leads with one primary record button and keeps the empty state', () => {
  const html = activitiesView({ today, workouts: [], movementProgress: [] });
  assert.match(html, /<h2>Пока нет тренировок<\/h2>/);
  assert.match(html, /Запишите первое занятие или загрузите файл с тренировки\./);
  const toolbar = toolbarOf(html);
  assert.match(toolbar, /<button class="button primary" data-action="workout-new">[\s\S]*Записать тренировку<\/button>/);
  assert.match(toolbar, /<button class="button outline" data-action="import-open">Импорт тренировок<\/button>/);
  assert.match(toolbar, /<button class="button ghost" data-action="import-template">[\s\S]*Шаблон CSV<\/button>/);
  assert.match(toolbar, /<a class="button outline" href="#gyms">[\s\S]*Найти зал<\/a>/);
  assert.equal([...toolbar.matchAll(/class="button primary"/g)].length, 1);
  const record = toolbar.indexOf('Записать тренировку');
  const importing = toolbar.indexOf('Импорт тренировок');
  const template = toolbar.indexOf('Шаблон CSV');
  const gym = toolbar.indexOf('Найти зал');
  assert.ok(record < importing && importing < template && template < gym, 'record, import, template, gym link');
});

test('an activity row places the symbol, the text, and both actions together', () => {
  const html = activitiesView({
    today,
    workouts: [{
      id: 'run-1',
      kind: 'run',
      date: '2026-12-15',
      startedAt: '2026-12-15T07:40:00+03:00',
      minutes: 32,
      distanceMeters: 5200,
      source: 'tcx',
    }],
  });
  const row = html.match(/<article class="activity-row">[\s\S]*?<\/article>/)?.[0] ?? '';
  assert.match(row, /class="session-symbol"/);
  assert.match(row, /id="workout-source-run-1"/);
  assert.match(row, /class="button ghost" type="button" data-action="workout-repeat" data-id="run-1" aria-label="Повторить:/);
  assert.match(row, /Повторить<\/button>/);
  assert.match(row, /aria-label="Удалить тренировку за [^"]+" data-action="workout-delete" data-id="run-1"/);
  const symbol = row.indexOf('session-symbol');
  const text = row.indexOf('<h3');
  const actions = row.indexOf('class="activity-actions"');
  const repeat = row.indexOf('workout-repeat');
  const remove = row.indexOf('workout-delete');
  assert.ok(symbol < text && text < actions && actions < repeat && repeat < remove, 'symbol, text, actions');
});

test('movement-goal.js keeps set, edit, clear, and the danger confirmation', () => {
  const source = staticFile('movement-goal.js');
  assert.match(source, /data-action="movement-goal-edit">Задать цель/);
  assert.match(source, /data-action="movement-goal-edit">Изменить цель/);
  assert.match(source, /class="button ghost" data-action="movement-goal-clear">Снять цель/);
  assert.match(source, /id="movement-goal-clear-form"/);
  assert.match(source, /class="button danger">Снять цель/);
  assert.match(source, /<summary>Прошлые недели<\/summary>/);
  assert.match(source, /<progress /);
});

test('deleting a workout still offers Оставить and a danger Удалить запись', () => {
  const features = staticFile('features.js');
  const block = features.slice(features.indexOf("case 'entry-delete'"), features.indexOf("case 'calendar-download'"));
  assert.match(block, /Удалить тренировку\?/);
  assert.match(block, /class="button outline" data-action="close">Оставить<\/button><button type="submit" class="button danger">Удалить запись<\/button>/);
});

test('workout, goal, and import forms keep their field names', () => {
  const workouts = staticFile('workouts.js');
  const form = workouts.slice(workouts.indexOf('<form id="workout-form">'), workouts.indexOf('</form>') + 7);
  for (const name of ['kind', 'date', 'startTime', 'minutes', 'distanceKm']) {
    assert.match(form, new RegExp(`name="${name}"`));
  }
  const goal = staticFile('movement-goal.js');
  const goalForm = goal.slice(goal.indexOf('id="movement-goal-form"'), goal.indexOf('id="movement-goal-form"') + 900);
  assert.match(goalForm, /name="metric"/);
  assert.match(goalForm, /name="target"/);
  assert.match(goalForm, /name="kind"/);
  const features = staticFile('features.js');
  assert.match(features, /id="import-preview-form"/);
  assert.match(features, /name="file"/);
  assert.match(features, /id="import-save-form"/);
  assert.match(features, /name="completePlanned"/);
});

test('design.css styles the activity row, goal card, import cards, and the clear action', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.session-symbol \{[^}]*width:\s*40px[^}]*height:\s*40px[^}]*border-radius:\s*50%/);
  assert.match(css, /\.activity-row \{[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\) auto/);
  assert.match(css, /\.activity-row \.session-symbol \{[^}]*width:\s*40px[^}]*height:\s*40px[^}]*border-radius:\s*50%/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.activity-actions \{[^}]*grid-column:\s*1 \/ -1[^}]*flex-wrap:\s*wrap[^}]*max-width:\s*100%/);
  assert.match(css, /\[data-section="activities"\] \.feature-toolbar a\[href="#gyms"\] \{[^}]*margin-left:\s*auto/);
  assert.match(css, /\.movement-goal \{[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)[^}]*border-radius:\s*12px/);
  assert.match(css, /\.movement-goal progress \{[^}]*color:\s*var\(--success\)/);
  assert.match(css, /\.movement-goal progress::-webkit-progress-value \{[^}]*background:\s*var\(--success\)/);
  assert.match(css, /\.movement-goal progress::-moz-progress-bar \{[^}]*background:\s*var\(--success\)/);
  assert.match(css, /\.import-history \{[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)/);
  assert.match(css, /\.import-history li \{[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)/);
  assert.match(css, /\.import-history li strong \{[^}]*border-radius:\s*999px/);
  assert.match(css, /\[data-action=movement-goal-clear\][^{]*\{[^}]*color:\s*var\(--error\)/);
});

test('design.css keeps a single three-cell stats rule for progress and running', () => {
  const css = staticFile('design.css');
  const blocks = css.match(/\.stats \{[^}]*\}/g) || [];
  assert.equal(blocks.length, 1);
  assert.match(blocks[0], /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
});
