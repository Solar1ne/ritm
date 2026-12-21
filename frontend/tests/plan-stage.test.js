import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { addDays, monday } from '../static/format.js';
import { journal, week } from '../static/views.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

const today = '2026-12-16';
const weekStart = monday(today);

function session(overrides = {}) {
  return {
    id: 'session-1',
    date: today,
    day: 2,
    kind: 'strength',
    title: 'Силовая тренировка',
    minutes: 45,
    status: 'planned',
    detailsKnown: true,
    ...overrides,
  };
}

function planState(sessions, extra = {}) {
  return {
    profile: { name: 'Анна', goal: 'tone' },
    today,
    currentWeekStart: weekStart,
    entries: [],
    weeks: [],
    plan: { weekStart, totalMinutes: 45, sessions },
    ...extra,
  };
}

function row(html) {
  const match = html.match(/<article class="session-row">[\s\S]*?<\/article>/);
  assert.ok(match, 'session row');
  return match[0];
}

test('an unmarked current-week session uses a primary mark button and keeps the ghost adapt button', () => {
  const html = row(week(planState([session()])));
  assert.match(html, /<button class="button primary" data-action="session" data-id="session-1">Отметить<\/button>/);
  assert.match(html, /<button class="button ghost" data-action="variant-open" data-id="session-1">Подстроить занятие<\/button>/);
  assert.equal([...html.matchAll(/<button /g)].length, 2);
});

test('a current session without a status still uses the primary mark button', () => {
  const item = session();
  delete item.status;
  const html = row(week(planState([item])));
  assert.match(html, /<button class="button primary" data-action="session" data-id="session-1">Отметить<\/button>/);
  assert.doesNotMatch(html, /Подстроить занятие/);
});

test('a completed session uses the green change button', () => {
  const html = row(week(planState([session({ status: 'done' })])));
  assert.match(html, /<button class="button green" data-action="session" data-id="session-1">✓ Выполнено · изменить<\/button>/);
  assert.doesNotMatch(html, /Подстроить занятие|button primary/);
});

test('a missed session uses an outline change button', () => {
  const html = row(week(planState([session({ status: 'missed' })])));
  assert.match(html, /<button class="button outline" data-action="session" data-id="session-1">Пропущено · изменить<\/button>/);
  assert.doesNotMatch(html, /Подстроить занятие/);
});

test('a future or example session offers details as an outline button', () => {
  const future = row(week(planState([session({ id: 'later', date: addDays(today, 2), day: 4 })])));
  assert.match(future, /<button class="button outline" data-action="session" data-id="later">Подробнее<\/button>/);
  const demo = week({ profile: null, today, entries: [], currentWeekStart: weekStart });
  assert.match(demo, /<button class="button outline" data-action="session"[^>]*>Подробнее<\/button>/);
  assert.doesNotMatch(demo, />Отметить</);
});

test('next-week rows use a status pill and do not add a session button', () => {
  const nextSession = session({ id: 'next-1', date: addDays(weekStart, 7), day: 0 });
  const nextPlan = { weekStart: addDays(weekStart, 7), totalMinutes: 45, sessions: [nextSession] };
  const proposed = row(week(planState([], { nextPlan }), true));
  assert.match(proposed, /<span class="pill green">На рассмотрение<\/span>/);
  assert.doesNotMatch(proposed, /<button/);
  const saved = row(week(planState([], { acceptedNextPlan: nextPlan }), true));
  assert.match(saved, /<span class="pill green">Сохранено<\/span>/);
  assert.doesNotMatch(saved, /data-action="session"/);
  assert.match(saved, /<button class="button ghost" data-action="variant-open" data-id="next-1">Подстроить занятие<\/button>/);
});

test('design.css fills the pressed week tab and does not retarget the report tabs', () => {
  const css = staticFile('design.css');
  const rule = css.match(/\.tabs \.tab\[aria-pressed=true\] \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /background:\s*var\(--accent-soft\)/);
  assert.match(rule, /border-bottom:\s*2px solid var\(--accent\)/);
  assert.doesNotMatch(rule, /weekly-report-tabs/);
});

test('design.css lays out the session row and wraps its actions on a narrow screen', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.session-date \{[^}]*font-size:\s*22px/);
  assert.match(css, /\.session-symbol \{[^}]*border-radius:\s*50%/);
  assert.match(css, /\.session-row \{[^}]*grid-template-columns:[^;]*minmax\(0,\s*1fr\)[^;]*auto/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.session-buttons \{[^}]*grid-column:\s*1 \/ -1[^}]*flex-wrap:\s*wrap[^}]*max-width:\s*100%/);
});

test('design.css marks the selected journal filter chip', () => {
  const css = staticFile('design.css');
  assert.match(css, /#journal \.journal-filter button\[aria-pressed=true\][^{]*\{[^}]*background:\s*var\(--accent-soft\)/);
  assert.match(css, /#journal \.journal-filter button\[aria-pressed=true\][^{]*\{[^}]*border-color:\s*var\(--accent\)/);
  const empty = journal({ entries: [], today, profile: { goal: 'tone' } });
  assert.match(empty, /Место для наблюдений/);
  assert.match(empty, /aria-pressed="true">Все отметки/);
  const filtered = journal({ entries: [{ id: 'a', date: today, status: 'wellbeing' }], today, profile: { goal: 'tone' } }, 'workout');
  assert.match(filtered, /Нет отметок по фильтрам/);
});

test('design.css styles habit cards, marked days, today, and inactive days', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.habit-card \{[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)[^}]*border-radius:\s*12px/);
  assert.match(css, /\.habit-day\[aria-pressed=true\] \{[^}]*background:\s*var\(--success-soft\)/);
  assert.match(css, /\.habit-day\[aria-current=date\] \{[^}]*box-shadow:\s*inset 0 -3px 0 var\(--accent\)/);
  assert.match(css, /\.habit-day:disabled \{[^}]*opacity:\s*\.5/);
  const habits = staticFile('habits.js');
  assert.match(habits, /class="button danger-outline" data-action="habit-delete"/);
  assert.match(habits, /class="button danger" type="submit">Удалить с отметками/);
  assert.doesNotMatch(habits, /opacity:\s*\.5/);
});

test('variant radios are cards and plan dialogs keep their labels', () => {
  const css = staticFile('design.css');
  assert.match(css, /#variant-apply-form \.variant-choice \{[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)[^}]*border-radius:\s*12px/);
  assert.match(css, /#variant-apply-form \.variant-choice:has\(input:checked\) \{[^}]*background:\s*var\(--accent-soft\)[^}]*border-color:\s*var\(--accent\)/);
  const variants = staticFile('variants.js');
  assert.match(variants, /id="variant-options-form"/);
  assert.match(variants, /Показать варианты/);
  assert.match(variants, /id="variant-apply-form"/);
  assert.match(variants, /class="variant-choice"/);
  assert.match(variants, /Выбрать это занятие/);
  const features = staticFile('features.js');
  const reminders = features.slice(features.indexOf('id="reminder-form"'), features.indexOf('id="reminder-form"') + 900);
  assert.match(reminders, /Сохранить настройки/);
  const plan = features.slice(features.indexOf("case 'plan-accept'"), features.indexOf("case 'entry-delete'"));
  assert.match(plan, /class="button \$\{action === 'plan-cancel' \? 'danger-outline' : 'primary'\}">\$\{action === 'plan-accept' \? 'Принять план' : 'Отменить принятие'\}/);
  const deleting = features.slice(features.indexOf("case 'entry-delete'"), features.indexOf("case 'calendar-download'"));
  assert.match(deleting, /class="button outline" data-action="close">Оставить<\/button><button type="submit" class="button danger">Удалить запись<\/button>/);
});
