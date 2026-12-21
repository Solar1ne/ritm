import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createWellness } from '../static/wellness.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function block(css, selector) {
  return css.match(new RegExp(`(?:^|[\\n{}])\\s*${selector} \\{[^}]*\\}`))?.[0] ?? '';
}

function mediaRule(css, width, selector) {
  const re = new RegExp(`@media \\(max-width: ${width}px\\) \\{`, 'g');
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

test('wellness.js keeps measurement tabs, the add button, and history periods', () => {
  const js = staticFile('wellness.js');
  for (const text of ['История HRV', 'Состав тела', 'data-action="measurement-tab"', 'Добавить измерение', 'Вся история']) {
    assert.ok(js.includes(text), text);
  }
  assert.match(js, /\[30, 90, 0\][\s\S]*period \+ ' дней'/);
  assert.match(js, /class="button primary" data-action="measurement-add"/);
  assert.match(js, /class="measurement-row"/);
});

test('the wellness view shows 30 days, the full history, and a measurement row', () => {
  const state = {
    profile: {},
    revision: 1,
    sessionBinding: 'a',
    today: '2026-10-17',
    historyEditableFrom: '2026-07-20',
    hrvEntries: [
      { id: 'a', date: '2026-10-10', valueMs: 40, metric: 'rmssd', window: 'overnight', source: 'Часы A' },
      { id: 'b', date: '2026-10-17', valueMs: 43, metric: 'rmssd', window: 'overnight', source: 'Часы A' },
    ],
    bodyEntries: [],
  };
  const html = createWellness({
    getState: () => state,
    dialogHeader: () => '',
    openDialog() {},
    closeDialog() {},
    render() {},
    toast() {},
    navigate() {},
    profileDialog() {},
    isBusy: () => false,
    mutate: async () => true,
  }).view();
  assert.match(html, /История HRV/);
  assert.match(html, /Состав тела/);
  assert.match(html, /data-action="measurement-tab"/);
  assert.match(html, /class="button primary" data-action="measurement-add"[^>]*>[\s\S]*Добавить измерение/);
  assert.match(html, />30 дней</);
  assert.match(html, />Вся история</);
  assert.match(html, /class="measurement-row"/);
  assert.match(html, /class="measurement-line"/);
  assert.match(html, /class="measurement-point"/);
});

test('styles.css still draws the measurement series in accent', () => {
  const css = staticFile('styles.css');
  assert.match(css, /\.measurement-line \{ stroke:var\(--accent\)/);
  assert.match(css, /\.measurement-point \{ fill:var\(--accent\)/);
});

test('nutrition.js keeps plate guidance, server copy, and the meal markup', () => {
  const js = staticFile('nutrition.js');
  assert.match(js, /Как собрать тарелку/);
  assert.match(js, /recipeNotice/);
  assert.match(js, /Источники/);
  assert.match(js, /class="meal-week"/);
  assert.match(js, /class="meal-day"/);
  assert.match(js, /<span>сегодня<\/span>/);
  assert.match(js, /Ещё не выбран/);
  assert.match(js, /class="recipe-card"/);
});

test('design.css cards each measurement row', () => {
  const css = staticFile('design.css');
  const records = block(css, String.raw`\.measurement-records`);
  assert.match(records, /display:\s*grid/);
  assert.match(records, /gap:\s*8px/);
  const row = block(css, String.raw`\.measurement-row`);
  assert.match(row, /background:\s*var\(--surface\)/);
  assert.match(row, /border:\s*1px solid var\(--line\)/);
  assert.match(row, /border-radius:\s*12px/);
  assert.match(row, /padding-inline:\s*16px/);
});

test('design.css scrolls meal days from 760px and outlines today', () => {
  const css = staticFile('design.css');
  const week = mediaRule(css, 760, String.raw`\.meal-week`);
  assert.match(week, /display:\s*grid/);
  assert.match(week, /grid-auto-flow:\s*column/);
  assert.match(week, /grid-auto-columns:\s*minmax\(220px,\s*max-content\)/);
  assert.match(week, /overflow-x:\s*auto/);
  assert.match(week, /min-width:\s*0/);
  const day = mediaRule(css, 760, String.raw`\.meal-day`);
  assert.match(day, /min-width:\s*220px/);
  assert.match(day, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  const dialogDay = mediaRule(css, 760, String.raw`dialog \.meal-day`);
  assert.match(dialogDay, /min-width:\s*220px/);
  assert.match(dialogDay, /grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  const today = block(css, String.raw`\.meal-day:has\(h3 > span\)`);
  assert.match(today, /border:\s*2px solid var\(--accent\)/);
});

test('design.css gives recipe cards a 12px line surface', () => {
  const card = block(staticFile('design.css'), String.raw`\.recipe-card`);
  assert.match(card, /border-radius:\s*12px/);
  assert.match(card, /border:\s*1px solid var\(--line\)/);
  assert.match(card, /background:\s*var\(--surface\)/);
});

test('the narrow add-measurement button stays a circle and recipe photos stay put', () => {
  const css = staticFile('design.css');
  assert.doesNotMatch(css, /measurement-add/);
  assert.match(staticFile('premium.css'), /\[data-action=measurement-add\] \{[^}]*border-radius:50%/);
  assert.match(staticFile('styles.css'), /\[data-action="measurement-add"\] \{[^}]*width:44px; height:44px/);
  const marker = css.indexOf('/* recipe photos */');
  assert.ok(marker > 0);
  assert.equal(marker, css.lastIndexOf('/* recipe photos */'));
  assert.match(css.slice(marker), /\.recipe-photo/);
  assert.doesNotMatch(css.slice(0, marker), /recipe-photo/);
});
