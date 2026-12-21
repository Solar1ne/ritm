import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { overview, routes } from '../static/views.js';

const staticRoot = fileURL(import.meta.url, '../static/');
const theme = readFileSync(join(staticRoot, 'theme.css'), 'utf8');

function fileURL(from, path) {
  return new URL(path, from).pathname;
}

function cssFiles(dir = staticRoot, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'map-assets') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) cssFiles(path, out);
    else if (entry.name.endsWith('.css')) out.push(path);
  }
  return out;
}

test('theme keeps one semantic token layer for both themes', () => {
  for (const token of ['--surface-2:', '--series-sleep:', '--series-fatigue:', '--map-land:', '--map-water:', '--map-gym:', '--map-friend:', '--map-meeting:', '--overlay:', '--elevation:']) {
    assert.equal(theme.split(token).length - 1 >= 2, true, token);
  }
  assert.doesNotMatch(theme, /--(?:green|forest|cream|copper|yellow)\s*:/);
  assert.match(theme, /:root\[data-theme='dark'\][\s\S]*--surface-2:\s*#26313e/);
  assert.match(theme, /:root\.system-theme[\s\S]*--surface-2:\s*#26313e/);
  assert.match(theme, /:root \{[^}]*--series-sleep:\s*#3e6a74;/);
  assert.match(theme, /:root\[data-theme='dark'\] \{[^}]*--series-sleep:\s*#86a8ad;/);
  assert.match(theme, /:root\.system-theme \{[^}]*--series-sleep:\s*#86a8ad;/);
  assert.doesNotMatch(theme, /--series-sleep:\s*var\(--accent\)/);
});

test('interface CSS uses semantic colors and stays on the type scale', () => {
  const legacy = /var\(--(?:green|forest|cream|copper|yellow)[\w-]*\)|#708b81|#ce896d|#8e3d1c/i;
  for (const path of cssFiles()) {
    const css = readFileSync(path, 'utf8');
    assert.doesNotMatch(css, legacy, path);
    for (const match of css.matchAll(/font(?:-size)?\s*:\s*[^;{}]*?(\d*\.?\d+)\s*(px|rem)/g)) {
      const pixels = Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
      const open = css.lastIndexOf('{', match.index);
      const selector = css.slice(css.lastIndexOf('}', open) + 1, open);
      const floor = selector.includes('mobile-nav') ? 12 : 13;
      assert.ok(pixels + 0.01 >= floor, `${path} has ${match[0]} below ${floor}px`);
    }
  }
});

test('section icons, mood values and account actions follow the redesign', () => {
  assert.equal(routes.exercises.icon, 'strength');
  assert.equal(routes.about.icon, 'info');
  assert.equal(routes.lab.title, 'Лаборатория Ритма');
  const views = readFileSync(join(staticRoot, 'views.js'), 'utf8');
  assert.match(views, /lab: 'PoC'/);
  assert.match(views, /icon\('strength'\)\}Техника упражнений/);
  assert.doesNotMatch(views, /[☀☺◔☾]/);
  const html = overview({ profile: { name: 'Илья', goal: 'tone' }, entries: [], identity: 'account', ai: {} });
  assert.match(html, /class="button outline daily-checkin"/);
  assert.match(html, /data-value="2"/);
  assert.match(html, />2</);
  const account = readFileSync(join(staticRoot, 'account.js'), 'utf8');
  assert.doesNotMatch(account, /maxlength="256"/);
  assert.match(account, /maxlength="128"/);
  assert.match(account, /class="button danger">Удалить аккаунт навсегда/);
  assert.match(account, /class="button danger-outline" data-action="account-delete"/);
  const app = readFileSync(join(staticRoot, 'app.js'), 'utf8');
  assert.match(app, /<h3>Лаборатория Ритма<\/h3>/);
  assert.match(app, /class="button danger-outline" data-action="delete-confirm"/);
  const habits = readFileSync(join(staticRoot, 'habits.js'), 'utf8');
  assert.match(habits, /class="button danger-outline" data-action="habit-delete"/);
  assert.match(habits, /class="button danger" type="submit">Удалить с отметками/);
});

test('bookmark lives with the other icons and Prata is gone', () => {
  const icons = readFileSync(join(staticRoot, 'icons.js'), 'utf8');
  assert.match(icons, /bookmark:/);
  const nutrition = readFileSync(join(staticRoot, 'nutrition.js'), 'utf8');
  assert.match(nutrition, /icon\('bookmark'/);
  assert.doesNotMatch(nutrition, /M6 4\.5A1\.5/);
  assert.equal(existsSync(join(staticRoot, 'fonts/Prata-Regular.ttf')), false);
  assert.equal(existsSync(join(staticRoot, 'fonts/Prata-OFL.txt')), false);
  assert.doesNotMatch(readFileSync(join(staticRoot, 'fonts/README.md'), 'utf8'), /Prata/);
});
