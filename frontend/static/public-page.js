import { escapeHTML } from './format.js';
import { icon } from './icons.js';

const pages = new Map([['/privacy.html', 'Данные и приватность'], ['/support.html', 'Помощь с Ритмом']]);

// Standalone pages and the in-app reader share the same public HTML. Only text
// and the two internal navigation links are copied into the application dialog.
export async function openPublicPage(path, dialog, openDialog, dialogHeader) {
  const title = pages.get(path);
  if (!title) return;
  openDialog(dialogHeader(title) + '<div class="public-reader" role="status">Загружаем…</div>');
  const reader = dialog.querySelector('.public-reader');
  try {
    const response = await fetch(path, {credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'});
    if (!response.ok) throw new Error('page');
    const main = new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('main');
    if (!main?.querySelector('h1')) throw new Error('content');
    if (!dialog.open || !reader.isConnected) return;
    const blocks = [...main.children].map(el => {
      const text = escapeHTML(el.textContent);
      if (el.tagName === 'H2') return `<h3>${text}</h3>`;
      if (el.tagName !== 'P') return '';
      const target = el.querySelector('a')?.getAttribute('href');
      if (pages.has(target)) return `<a class="button outline" href="${target}" data-action="public-page">${text}</a>`;
      return `<p>${text}</p>`;
    });
    reader.removeAttribute('role');
    reader.innerHTML = blocks.join('');
  } catch {
    if (!dialog.open || !reader.isConnected) return;
    reader.innerHTML = `<div class="notice error" role="alert">${icon('retry')}<span>Не удалось загрузить страницу. Проверьте соединение.</span><a class="button outline" href="${path}" data-action="public-page">Повторить</a></div>`;
  }
}
