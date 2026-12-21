import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function block(css, selector) {
  return css.match(new RegExp(`${selector} \\{[^}]*\\}`))?.[0] ?? '';
}

test('gym finder keeps the layer switch, the query, and the venue list copy', () => {
  const js = staticFile('gym-finder.js');
  for (const text of ['Спортзалы', 'Друзья', 'data-layer', '#gym-query', 'Найти залы здесь', 'Залы на карте']) {
    assert.ok(js.includes(text), text);
  }
});

test('social map keeps the reply group and the meeting headings', () => {
  const js = staticFile('social-map.js');
  for (const text of [
    'data-meeting-group="reply"',
    'Нужен ваш ответ',
    'Ближайшие встречи',
    'Завершённые приглашения',
  ]) {
    assert.ok(js.includes(text), text);
  }
  assert.match(js, /data-status="\$\{esc\(invite\.status\)\}"/);
});

test('design.css fills the pressed gym layer and cards each venue row', () => {
  const css = staticFile('design.css');
  const pressed = block(css, String.raw`\.gym-switch button\[aria-pressed=true\]`);
  assert.match(pressed, /background:\s*var\(--accent-soft\)/);
  assert.match(pressed, /border:\s*1px solid var\(--accent\)/);
  const list = block(css, String.raw`\.gym-list`);
  assert.match(list, /display:\s*grid/);
  assert.match(list, /gap:\s*8px/);
  const row = block(css, String.raw`\.gym-list li`);
  assert.match(row, /background:\s*var\(--surface\)/);
  assert.match(row, /border:\s*1px solid var\(--line\)/);
  assert.match(row, /border-radius:\s*12px/);
});

test('design.css stripes reply meetings and draws status as an ink pill', () => {
  const css = staticFile('design.css');
  const reply = block(css, String.raw`\[data-meeting-group="reply"\]`);
  assert.match(reply, /border-left:\s*4px solid var\(--accent\)/);
  const replyRow = block(css, String.raw`\.gym-social \[data-meeting-group="reply"\] li`);
  assert.match(replyRow, /border-inline-start:\s*0/);
  const status = block(css, String.raw`\.meeting-status`);
  assert.match(status, /background:\s*var\(--surface-2\)/);
  assert.match(status, /color:\s*var\(--ink\)/);
  assert.match(status, /border-radius:\s*999px/);
  const size = Number(status.match(/font-size:\s*(\d+(?:\.\d+)?)px/)?.[1]);
  assert.ok(size >= 13, `meeting-status font-size is ${size}`);
  const anyStatus = block(css, String.raw`\.meeting-status\[data-status\]`);
  assert.match(anyStatus, /background:\s*var\(--surface-2\)/);
  assert.match(anyStatus, /color:\s*var\(--ink\)/);
});

test('the gym dialog already has padding, so design.css does not add a detail wrapper', () => {
  const finder = staticFile('gym-finder.js');
  assert.match(finder, /\$\{visit\.info\}/);
  assert.doesNotMatch(finder, /class="gym-detail"/);
  assert.match(staticFile('styles.css'), /dialog \{[^}]*padding:\s*29px/);
  assert.match(staticFile('premium.css'), /dialog \{[^}]*padding:\s*32px/);
  assert.doesNotMatch(block(staticFile('design.css'), 'dialog'), /padding:\s*0/);
});
