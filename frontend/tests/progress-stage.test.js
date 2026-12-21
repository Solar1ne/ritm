import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { insights } from '../static/views.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function rule(css, selector) {
  return css.match(new RegExp(`${selector} \\{[^}]*\\}`))?.[0] ?? '';
}

const progressState = {
  today: '2026-10-22',
  currentWeekStart: '2026-10-19',
  profile: { name: 'Пример', days: [0], minutes: 45 },
  entries: [],
  weeks: [],
  workouts: [],
  sessionAdjustments: [],
  plan: { weekStart: '2026-10-19', totalMinutes: 45, sessions: [] },
};

test('insights keeps the progress heading, wellbeing history, and the 30-day period', () => {
  const html = insights(progressState);
  assert.match(html, /Ваш прогресс/);
  assert.match(html, /История самочувствия/);
  assert.match(html, /data-action="history-period"/);
  assert.match(html, /data-days="30"/);
});

test('trends keeps the comparison table, period labels, status line, and zero marker', () => {
  const trends = staticFile('trends.js');
  assert.match(trends, /<details class="trends-details">/);
  assert.match(trends, /Последний период/);
  assert.match(trends, /Прошлый период/);
  assert.match(trends, /role="status"/);
  assert.match(trends, /class="trends-zero \$\{series\}"/);
  assert.match(trends, /class="trends-bar \$\{series\}"/);
});

test('the day dialog keeps a primary mark button and an outline close button', () => {
  const app = staticFile('app.js');
  assert.match(app, /<button class="button outline" data-action="close">Закрыть просмотр<\/button>/);
  assert.match(app, /<button class="button primary" data-action="checkin">Отметить сегодня<\/button>/);
});

test('design.css draws three stat cells in one card with a 28/32 value', () => {
  const css = staticFile('design.css');
  const stats = rule(css, '\\.stats');
  assert.match(stats, /display:\s*grid/);
  assert.match(stats, /grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(stats, /background:\s*var\(--surface\)/);
  assert.match(stats, /border:\s*1px solid var\(--line\)/);
  assert.match(stats, /border-radius:\s*12px/);
  assert.match(rule(css, '\\.stat \\+ \\.stat'), /border-left:\s*1px solid var\(--line\)/);
  const value = rule(css, '\\.stat-value');
  assert.match(value, /font-size:\s*28px/);
  assert.match(value, /line-height:\s*32px/);
  for (const selector of ['\\.stat-label', '\\.stat-foot']) {
    const block = rule(css, selector);
    const size = Number(block.match(/font-size:\s*(\d+(?:\.\d+)?)px/)?.[1]);
    assert.ok(size >= 13, `${selector} is ${size}px`);
  }
});

test('design.css fills only the recent comparison period and outlines the prior bar', () => {
  const css = staticFile('design.css');
  assert.match(rule(css, '\\.trends-stat\\.is-recent'), /background:\s*var\(--accent-soft\)/);
  assert.equal(rule(css, '\\.trends-stat'), '', 'the adjacent period has no accent-soft fill');
  const recent = rule(css, '\\.trends-bar\\.recent');
  const prior = rule(css, '\\.trends-bar\\.prior');
  assert.match(recent, /background:\s*var\(--accent\)/);
  assert.match(prior, /background:\s*transparent/);
  assert.match(prior, /border:\s*1px solid var\(--accent\)/);
  assert.doesNotMatch(rule(css, '\\.trends-zero'), /background:\s*var\(--accent\)/);
  assert.match(staticFile('trends.js'), /class="panel trends" data-metric="\$\{metric\}"/);
  assert.match(css, /\.trends\[data-metric="sleep"\] \.trends-bar\.recent \{[^}]*background:\s*var\(--series-sleep\)/);
  assert.match(css, /\.trends\[data-metric="sleep"\] \.trends-bar\.prior \{[^}]*border-color:\s*var\(--series-sleep\)/);
  assert.match(css, /\.trends\[data-metric="sleep"\] \.trends-stat\.is-recent \{[^}]*var\(--series-sleep\)/);
});

test('design.css lays out the activity calendar and colors its day statuses', () => {
  const css = staticFile('design.css');
  const layout = rule(css, '\\.consistency-layout');
  assert.match(layout, /grid-template-columns:\s*minmax\(0,\s*1\.55fr\)\s+minmax\(0,\s*1fr\)/);
  assert.match(css, /@media \(max-width: 1180px\) \{[\s\S]*?\.consistency-layout \{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  const day = rule(css, '\\.consistency-day');
  assert.match(day, /min-width:\s*44px/);
  assert.match(day, /min-height:\s*52px/);
  assert.match(rule(css, '\\.consistency-status-done'), /background:\s*var\(--success-soft\)/);
  assert.match(rule(css, '\\.consistency-status-missed'), /background:\s*var\(--warning-soft\)/);
  const rest = rule(css, '\\.consistency-status-rest');
  assert.match(rest, /border:\s*1px dashed var\(--line\)/);
  assert.match(rule(css, '\\.consistency-status-unknown'), /background:\s*var\(--surface-2\)/);
  assert.match(rule(css, '\\.consistency-day\\[aria-current=date\\]'), /border:\s*2px solid var\(--accent\)/);
  assert.match(rule(css, '\\.consistency-day-detail'), /padding:\s*16px 0/);
});

test('sleep and fatigue bars still use the series tokens', () => {
  const css = staticFile('design.css');
  assert.match(rule(css, '\\.history-bar'), /background:\s*var\(--series-sleep\)/);
  assert.match(rule(css, '\\.fatigue \\.history-bar'), /background:\s*var\(--series-fatigue\)/);
});
