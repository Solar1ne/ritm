import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { overview } from '../static/views.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function around(source, needle, before = 280, after = 120) {
  const at = source.indexOf(needle);
  assert.notEqual(at, -1, needle);
  return source.slice(Math.max(0, at - before), at + needle.length + after);
}

test('guest welcome uses a primary plan button, the example link, and the forest photo', () => {
  const html = overview({ profile: null, identity: 'guest', entries: [], today: '2026-12-16' });
  assert.match(html, /<button class="button primary" data-action="profile">Создать мой план/);
  assert.match(html, /<a class="text-link" href="#week">Посмотреть пример<\/a>/);
  assert.match(html, /Можно начать без регистрации\./);
  const source = html.match(/<source\b[^>]*>/)?.[0] ?? '';
  const image = html.match(/<img\b[^>]*>/)?.[0] ?? '';
  assert.match(source, /srcset="\/forest-run-small\.webp"/);
  assert.match(image, /src="\/forest-run\.webp"/);
});

test('session preview notice is neutral and keeps the planning sentence', () => {
  const nearby = around(staticFile('app.js'), 'Ритм планирует тип и длительность активности.');
  assert.match(nearby, /class="notice neutral"/);
  assert.match(nearby, /icon\('info'\)/);
  assert.match(nearby, /Ритм планирует тип и длительность активности\. Конкретные упражнения выбирайте из знакомой вам программы\./);
});

test('design.css keeps the phone check-in control an icon so its label cannot widen the page', () => {
  const css = staticFile('design.css');
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.page-heading > \.button\.daily-checkin \{[^}]*max-width:\s*44px/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.page-heading > \.button\.daily-checkin \.button-label \{[^}]*display:\s*none/);
});

test('design.css places the welcome photo, example cells, and diary tools', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.welcome-cover \{[^}]*overflow-x:\s*hidden/);
  assert.match(css, /\.welcome-photo \{[^}]*grid-column:\s*2/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.welcome-cover \{[^}]*flex-direction:\s*column/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.welcome-photo \{[^}]*order:\s*-1/);
  assert.match(css, /\.example-days \.training-day \{[^}]*var\(--accent-soft\)/);
  assert.match(css, /\.example-days \.rest-day \{[^}]*var\(--surface-2\)/);
  assert.match(css, /\.welcome-features a \{[^}]*background:\s*var\(--surface\)/);
  assert.match(css, /\.welcome-features a \{[^}]*border:\s*1px solid var\(--line\)/);
  assert.match(css, /\.welcome-features a \{[^}]*border-radius:\s*12px/);
  assert.match(css, /\.welcome-features a \{[^}]*grid-template-columns:\s*auto minmax\(0,\s*1fr\) auto/);
});

test('design.css sizes profile fields, day buttons, experience cards, and the duration value', () => {
  const css = staticFile('design.css');
  assert.match(css, /#profile-form input:not\(\[type=checkbox\]\):not\(\[type=radio\]\):not\(\[type=range\]\)[^,{]*\{[^}]*height:\s*44px/);
  assert.match(css, /#profile-form select \{[^}]*height:\s*44px/);
  assert.match(css, /#profile-form \.day-pick span \{[^}]*width:\s*44px[^}]*height:\s*44px/);
  assert.match(css, /#profile-form \.day-pick input:checked \+ span \{[^}]*background:\s*var\(--accent\)/);
  assert.match(css, /#profile-form \.segment span \{[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)[^}]*border-radius:\s*12px/);
  assert.match(css, /#profile-form \.segment input:checked \+ span \{[^}]*background:\s*var\(--accent-soft\)[^}]*border-color:\s*var\(--accent\)/);
  assert.match(css, /#profile-form \.range-head \{[^}]*display:\s*flex[^}]*justify-content:\s*space-between/);
  assert.match(css, /#profile-form \.range-head output \{[^}]*margin-left:\s*auto/);
});

test('design.css marks the chosen chip and enlarges the session status cards', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.metric-presets button\[aria-pressed=true\] \{[^}]*background:\s*var\(--accent-soft\)[^}]*border-color:\s*var\(--accent\)/);
  assert.match(css, /#entry-form \.segment span \{[^}]*min-height:\s*56px[^}]*background:\s*var\(--surface\)[^}]*border:\s*1px solid var\(--line\)[^}]*border-radius:\s*12px/);
  assert.match(css, /#entry-form \.segment input:checked \+ span \{[^}]*background:\s*var\(--accent-soft\)[^}]*border-color:\s*var\(--accent\)/);
  const app = staticFile('app.js');
  const entry = around(app, 'id="entry-form"', 40);
  const form = app.slice(app.indexOf('id="entry-form"'), app.indexOf('function sessionDialog'));
  assert.ok(form.indexOf('id="form-error"') < form.indexOf('class="dialog-actions"'));
  assert.match(form, /name="sleep"/);
  assert.match(form, /name="fatigue"/);
  assert.match(form, /name="status" value="done"/);
  assert.match(form, /name="status" value="missed"/);
  assert.match(entry, /id="entry-form"/);
});

test('design.css fills the active week segment and stacks six report rows', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.weekly-report-tabs button\[aria-pressed=true\] \{[^}]*background:\s*var\(--accent-soft\)/);
  assert.match(css, /\.weekly-report-rows \{[^}]*display:\s*grid[^}]*grid-template-columns:\s*1fr 1fr/);
  assert.match(css, /@media \(max-width: 760px\) \{\s*\.weekly-report-rows \{[^}]*grid-template-columns:\s*1fr\s*;/);
  const report = staticFile('weekly-report.js');
  assert.match(report, /data-offset="\$\{i\}"/);
  assert.match(report, /aria-pressed="\$\{i === offset\}"/);
  assert.match(report, /data-action="week-report-download"/);
});

test('profile editing keeps the info notice and a primary submit button last', () => {
  const app = staticFile('app.js');
  const form = app.slice(app.indexOf('<form id="profile-form">'), app.indexOf('function updateProfilePreview'));
  assert.match(form, /<form id="profile-form">\$\{state\.profile \? '<div class="notice"><span>Изменения попадут в новое предложение на следующую неделю\./);
  assert.doesNotMatch(form, /<div class="notice (?:neutral|warning|error|success)">/);
  const actions = form.slice(form.indexOf('class="dialog-actions"'));
  assert.match(actions, /class="button outline" data-action="close">Пока не сейчас<\/button><button class="button primary" type="submit">/);
  assert.ok(form.indexOf('id="form-error"') < form.indexOf('class="dialog-actions"'));
});
