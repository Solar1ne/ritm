import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { icon } from '../static/icons.js';
import { shell } from '../static/views.js';

const staticFile = (name) => readFileSync(new URL(`../static/${name}`, import.meta.url), 'utf8');

function shellNotices(html) {
  const start = html.indexOf('<div class="notice');
  const end = html.indexOf('<main ');
  assert.ok(start !== -1 && end > start, 'shell notices sit before the page');
  return [...html.slice(start, end).matchAll(/<div class="([^"]*)"([^>]*)>([\s\S]*?)<\/div>/g)].map((match) => ({
    className: match[1],
    attrs: match[2],
    body: match[3],
  }));
}

test('shell shows five frame notices in order with their icons and actions', () => {
  const html = shell({
    identity: 'guest',
    accountsEnabled: true,
    entries: [{ id: 'saved' }],
    profile: { name: 'Илья' },
    today: '2026-12-16',
  }, 'journal', '<p>Содержимое</p>', {
    error: 'Telegram SDK не загрузился. Проверьте соединение и нажмите «Повторить».',
    stale: 'Не удалось обновить данные. Показана последняя полученная версия.',
    lastSuccess: new Date('2026-12-16T06:41:00Z'),
    preview: true,
    draft: true,
  });
  const notices = shellNotices(html);
  assert.deepEqual(notices.map((item) => item.className), [
    'notice error',
    'notice warning',
    'notice guest-access',
    'notice neutral',
    'notice warning',
  ]);
  assert.match(notices[0].attrs, /role="alert"/);
  assert.ok(notices[0].body.includes(icon('retry')));
  assert.match(notices[0].body, /data-action="retry">Повторить</);
  assert.match(notices[1].attrs, /role="alert"/);
  assert.ok(notices[1].body.includes(icon('clock')));
  assert.match(notices[1].body, /data-action="retry">Обновить данные</);
  assert.ok(notices[2].body.includes(icon('shield')));
  assert.match(notices[2].body, /Гостевой дневник доступен в этом браузере\./);
  assert.match(notices[2].body, /data-action="account-register">Сохранить доступ</);
  assert.ok(notices[3].body.includes(icon('telegram')));
  assert.match(notices[3].body, /Предпросмотр Mini App\. Для входа через Telegram откройте приложение из меню вашего бота\./);
  assert.doesNotMatch(notices[3].body, /<button/);
  assert.ok(notices[4].body.includes(icon('book')));
  assert.match(notices[4].body, /Есть несохранённая отметка\. Дневник пока не обновлён\./);
  assert.match(notices[4].body, /data-action="draft">Открыть черновик</);
});

test('offline page keeps its copy, theme colors, and Golos Text', () => {
  const html = staticFile('offline.html');
  assert.match(html, /Для дневника нужно соединение/);
  assert.match(html, /откройте Ритм снова/);
  assert.match(html, /#f5f6f8/);
  assert.match(html, /#172333/);
  assert.match(html, /#244db4/);
  const dark = html.slice(html.indexOf('prefers-color-scheme:dark'));
  assert.match(dark, /#131920/);
  assert.match(dark, /#abc2ff/);
  assert.match(html, /font-family:\s*'Golos Text'/);
  assert.match(html, /url\('\/fonts\/GolosText-variable\.ttf'\)/);
});

test('the open Rhythm link does not wrap, and the reader error stays an error notice', () => {
  const css = staticFile('public-pages.css');
  for (const name of ['privacy.html', 'support.html']) {
    assert.match(staticFile(name), /<a href="\/">← Открыть Ритм<\/a>/);
  }
  assert.match(css, /a\[href="\/"\]\s*\{[^}]*white-space:\s*nowrap/);
  assert.doesNotMatch(css, /(?:body|main)\s*\{[^}]*white-space:\s*nowrap/);
  const reader = staticFile('public-page.js');
  assert.match(reader, /class="notice error"/);
  assert.match(reader, /class="button outline"[^>]*>Повторить/);
  assert.match(reader, /icon\('retry'\)/);
});

test('design.css frames the desktop shell, phone sheet, and service states', () => {
  const css = staticFile('design.css');
  assert.match(css, /\.shell \{[^}]*grid-template-columns:\s*240px minmax\(0,\s*1fr\)/);
  assert.match(css, /\.sidebar \{[^}]*var\(--rail\)/);
  assert.match(css, /\.nav-link\.active \{[^}]*var\(--rail-active\)/);
  assert.match(css, /\.topbar \{[^}]*height:\s*72px/);
  assert.match(css, /\.workspace \{[^}]*min-width:\s*0/);
  assert.match(css, /\.notice \{[^}]*flex-wrap:\s*wrap/);
  assert.match(css, /\.notice > \.icon \{[^}]*width:\s*20px[^}]*height:\s*20px/);
  assert.match(css, /\.notice \.button \{[^}]*min-height:\s*36px/);
  assert.match(css, /\.notice\.neutral \{[^}]*var\(--surface-2\)[^}]*var\(--ink\)/);
  assert.match(css, /dialog \{[^}]*max-width:\s*640px/);
  assert.match(css, /\.boot \{[^}]*var\(--bg\)[^}]*var\(--ink\)/);
  assert.match(css, /\.connection-state \{[^}]*var\(--surface\)[^}]*var\(--ink\)/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?\.topbar \{[^}]*height:\s*60px/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?body \.workspace \{[^}]*padding-bottom:\s*calc\(112px \+ var\(--mini-bottom/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?body \.toast \{[^}]*bottom:\s*calc\(96px \+ var\(--mini-bottom/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*?body dialog \{[^}]*inset:\s*auto 0 0 0[^}]*width:\s*100%[^}]*margin:\s*0[^}]*border-radius:\s*16px 16px 0 0/);
  assert.match(css, /@media \(max-width: 520px\) and \(max-height: 680px\) \{[\s\S]*?\.section-menu a > span:last-child \{[^}]*display:\s*none/);
});
