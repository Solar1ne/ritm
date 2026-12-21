import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function block(css, selector) {
  return css.match(new RegExp(`${selector} \\{[^}]*\\}`))?.[0] ?? '';
}

test('exercise catalog keeps scope labels, the filter form, the count, and the detail copy', () => {
  const js = staticFile('exercises.js');
  for (const text of [
    'Все упражнения',
    'В зале',
    'data-action="exercise-scope"',
    'id="exercise-filter-form"',
    'Найдено:',
    'Пока ничего не нашлось',
    'Как выполнять',
    'Как упростить',
    'Закрыть',
    'Смотреть технику',
  ]) {
    assert.ok(js.includes(text), text);
  }
  assert.match(js, /data-action="exercise-open"/);
});

test('exercise catalog grid breakpoints stay in exercises.css', () => {
  const css = staticFile('exercises.css');
  assert.match(css, /repeat\(3/);
  assert.match(css, /min-width:\s*1450px[\s\S]*?repeat\(4/);
  assert.match(css, /max-width:\s*1120px[\s\S]*?repeat\(2/);
  assert.match(css, /max-width:\s*600px[\s\S]*?\.exercise-card-copy > p \{[^}]*display:\s*none/);
  assert.match(css, /\.exercise-card \.button::after \{[^}]*inset:\s*0/);
  assert.doesNotMatch(staticFile('design.css'), /\.exercise-grid \{[^}]*repeat\(/);
});

test('design.css marks the pressed exercise scope with an accent plate', () => {
  const pressed = block(staticFile('design.css'), String.raw`\.exercise-scopes button\[aria-pressed=true\]`);
  assert.match(pressed, /background:\s*var\(--accent-soft\)/);
  assert.match(pressed, /border-color:\s*var\(--accent\)|border:\s*1px solid var\(--accent\)|text-decoration:\s*underline|border-bottom:[^;]*var\(--accent\)/);
});

test('design.css uses two equal technique columns above 760px', () => {
  const css = staticFile('design.css');
  assert.match(
    css,
    /@media \(min-width:\s*761px\) \{[\s\S]*?\.exercise-technique \{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)/,
  );
});

test('design.css paints the easier plate as a success card', () => {
  const easier = block(staticFile('design.css'), String.raw`\.exercise-easier`);
  assert.match(easier, /background:\s*var\(--success-soft\)/);
  assert.match(easier, /color:\s*var\(--ink\)/);
  assert.match(easier, /border:\s*1px solid var\(--line\)/);
  assert.match(easier, /border-radius:\s*12px/);
});

test('exercise cards already use a 12px surface, so design.css does not restyle them', () => {
  const catalog = block(staticFile('exercises.css'), String.raw`\.exercise-card`);
  const radius = staticFile('theme.css').match(/--radius:\s*([^;]+)/)?.[1]?.trim();
  assert.equal(radius, '12px');
  assert.match(catalog, /border:\s*1px solid var\(--line\)/);
  assert.match(catalog, /border-radius:\s*var\(--radius\)/);
  assert.match(catalog, /background:\s*var\(--surface\)/);
  assert.equal(block(staticFile('design.css'), String.raw`\.exercise-card`), '');
});
