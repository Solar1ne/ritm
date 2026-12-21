import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function settingsDialogSource() {
  const js = staticFile('app.js');
  const start = js.indexOf('function settingsDialog()');
  const end = js.indexOf('function deleteDialog()');
  assert.ok(start >= 0 && end > start, 'settingsDialog');
  return js.slice(start, end);
}

function headingAt(source, title) {
  return source.indexOf(`class="settings-group">${title}`);
}

test('settingsDialog shows the four group headings in order', () => {
  const source = settingsDialogSource();
  const headings = [...source.matchAll(/<(?:h2|p) class="settings-group">([^<]+)<\/(?:h2|p)>/g)].map((match) => match[1]);
  assert.deepEqual(headings, ['План', 'Данные', 'Разделы', 'Приложение']);
});

test('settings rows stay in their groups and clear-diary follows how Rhythm works', () => {
  const source = settingsDialogSource();
  const titles = [...source.matchAll(/<h3>([^<$]+)<\/h3>/g)].map((match) => match[1]);
  assert.deepEqual(titles, [
    'Цель и расписание',
    'Напоминания',
    'Скачать мои данные',
    'Восстановить копию',
    'Моё движение',
    'Техника упражнений',
    'Измерения',
    'Питание',
    'Помощник по плану',
    'Лаборатория Ритма',
    'Как работает Ритм',
    'Помощь и возможности',
    'Ритм на телефоне',
    'Очистить дневник',
  ]);
  const plan = headingAt(source, 'План');
  const data = headingAt(source, 'Данные');
  const sections = headingAt(source, 'Разделы');
  const app = headingAt(source, 'Приложение');
  const goal = source.indexOf('<h3>Цель и расписание</h3>');
  const reminders = source.indexOf('<h3>Напоминания</h3>');
  const download = source.indexOf('<h3>Скачать мои данные</h3>');
  const restore = source.indexOf('<h3>Восстановить копию</h3>');
  const movement = source.indexOf('<h3>Моё движение</h3>');
  const about = source.indexOf('<h3>Как работает Ритм</h3>');
  const help = source.indexOf('<h3>Помощь и возможности</h3>');
  const install = source.indexOf('<h3>Ритм на телефоне</h3>');
  const clear = source.indexOf('<h3>Очистить дневник</h3>');
  const note = source.indexOf('class="small-print"');
  assert.ok(plan < goal && goal < reminders && reminders < data, 'plan group');
  assert.ok(data < download && download < restore && restore < sections, 'data group');
  assert.ok(sections < movement && movement < about && about < app, 'sections group');
  assert.ok(app < help && help < install && install < clear && clear < note, 'app group, then clear, then timezone');
});

test('settingsDialog keeps its actions and calls data usage inside Данные', () => {
  const source = settingsDialogSource();
  for (const action of [
    'profile',
    'reminders',
    'export',
    'restore',
    'activities',
    'exercise-library',
    'wellness-open',
    'nutrition-open',
    'assistant',
    'lab-open',
    'about',
    'product-help',
    'install',
    'delete-confirm',
  ]) {
    assert.match(source, new RegExp(`data-action="${action}"`), action);
  }
  assert.match(source, /class="button danger-outline" data-action="delete-confirm"/);
  const data = headingAt(source, 'Данные');
  const sections = headingAt(source, 'Разделы');
  const usage = source.indexOf('dataUsageView(state)');
  assert.ok(data >= 0 && usage > data && sections > usage, 'dataUsageView(state) inside Данные');
});

test('the account block stays ahead of the plan group', () => {
  const source = settingsDialogSource();
  const plan = headingAt(source, 'План');
  for (const text of ['Мой аккаунт', 'Сеанс Telegram', 'Сохранить свой ритм', 'Уже есть аккаунт? Войти']) {
    const at = source.indexOf(text);
    assert.ok(at >= 0 && at < plan, text);
  }
});

test('design.css gives the settings group heading 13px muted type and a top margin', () => {
  const css = staticFile('design.css');
  const rule = css.match(/\.settings-group \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /font-size:\s*13px/);
  assert.match(rule, /color:\s*var\(--muted\)/);
  assert.match(rule, /margin-top:\s*\d+px/);
  assert.match(css, /\.settings-item:has\(> \.button\.danger-outline\) \{[^}]*border:\s*1px solid var\(--error\)/);
  assert.doesNotMatch(css, /\.settings-item\b[^{]*\{[^}]*(?:min-height|height)\s*:\s*(?:[0-3]?\d|4[0-3])px/);
});
