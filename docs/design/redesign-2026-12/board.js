// Доска макетов: общие части каркаса и иконки. Пути иконок скопированы из frontend/static/icons.js без изменений.
const P = {
  home: '<path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M16 3v4M8 3v4M3 11h18m-13 4h.01M12 15h.01M16 15h.01"/>',
  book: '<path d="M4 3h13a3 3 0 0 1 3 3v15H6a3 3 0 0 1-3-3V4a1 1 0 0 1 1-1zm-1 15a3 3 0 0 1 3-3h14M8 7h7M8 10h5"/>',
  chart: '<path d="M4 3v17h17M8 15l4-5 4 2 5-7"/>',
  spark: '<path d="m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5zM20 2v4m-2-2h4"/>',
  flask: '<path d="M9 3h6m-5 0v7l-6 9a1.3 1.3 0 0 0 1 2h14a1.3 1.3 0 0 0 1-2l-6-9V3M7 15h10"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  moon: '<path d="M20 14A9 9 0 0 1 10 4a9 9 0 1 0 10 10Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8L21 9h-8z"/>',
  strength: '<path d="m6 6 12 12M3 8l5-5M2 5l3-3m11 19 5-5m-2 6 3-3M4 10l6-6m4 16 6-6"/>',
  run: '<circle cx="15" cy="4" r="2"/><path d="m12 8 4 5 4 1M12 8l-4 3H4m8-3-2 7 5 3-2 4m-3-7-3 5H3"/>',
  leaf: '<path d="M20 3C7 2 3 8 5 14s12 8 15-11ZM4 21l10-11"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6z"/><path d="m8 12 3 3 5-6"/>',
  telegram: '<path d="m3 10 18-7-4 18-5-6-4 3 1-6zM9 12l12-9"/>',
  retry: '<path d="M3 4v6h6m-5-1a8 8 0 1 1-1 7"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/><path d="M4 12h4l2-4 3 8 2-4h5"/>',
  scale: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M7 8a7 7 0 0 1 10 0l-2 4H9L7 8Z"/><path d="m12 10 2-3"/>',
  pin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.7"/>',
  plate: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="5"/><path d="M1 4v6m2-6v6m-2-3h2M2 10v10M23 4v16"/>',
};
const ic = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${P[name] || P.leaf}</svg>`;

// Маршруты в порядке views.js. Иконки «Упражнения» и «Как работает Ритм» заменены на существующие strength и info (см. ТЗ, раздел 4.3).
const ROUTES = [
  ['overview', 'Сегодня', 'home', 1, 'Сегодня'],
  ['week', 'План недели', 'calendar', 1, 'План'],
  ['journal', 'Мой дневник', 'book', 1, 'Дневник'],
  ['habits', 'Привычки', 'check', 1, 'Привычки'],
  ['insights', 'Прогресс', 'chart', 1, 'Прогресс'],
  ['assistant', 'Помощник', 'spark', 1, 'Помощник'],
  ['activities', 'Моё движение', 'run', 2, 'Движение'],
  ['exercises', 'Упражнения', 'strength', 2, 'Техника'],
  ['gyms', 'Карта залов', 'pin', 2, 'Залы'],
  ['wellness', 'Измерения', 'heart', 2, 'Замеры'],
  ['nutrition', 'Питание', 'plate', 2, 'Питание'],
  ['about', 'Как работает Ритм', 'info', 3, 'О Ритме'],
  ['lab', 'Лаборатория Ритма', 'flask', 3, 'PoC'],
];
const IDENTITY = { guest: 'Гостевой дневник', account: 'Аккаунт Ритма', telegram: 'Подключён Telegram' };

function sidebar(el) {
  const active = el.dataset.active || 'overview';
  const ai = el.dataset.ai === '1';
  const name = el.dataset.name || 'Мой профиль';
  const identity = el.dataset.identity || 'account';
  const link = ([id, title, icon]) => `<a class="nav-link${id === active ? ' active' : ''}">${ic(icon)}${title}${id === 'assistant' && ai ? '<span class="badge">AI</span>' : ''}</a>`;
  const group = (g) => ROUTES.filter((r) => r[3] === g).map(link).join('');
  el.innerHTML = `<div class="wordmark">ритм<span>.</span></div><p class="brand-caption">Дневник активности</p>
    <p class="nav-caption">Мой дневник</p>${group(1)}<p class="nav-caption">Инструменты</p>${group(2)}<div class="nav-divider"></div>${group(3)}
    <div class="account"><span class="avatar">${name === 'Мой профиль' ? 'Р' : name[0]}</span><div class="grow"><p>${name}</p><small>${IDENTITY[identity]}</small></div>${ic('settings')}</div>`;
}

function topbar(el) {
  const crumb = el.dataset.crumb || 'Сегодня';
  const identity = el.dataset.identity || 'account';
  const date = el.dataset.date || 'среда, 16 декабря';
  el.innerHTML = `<div class="crumbs">Личный ритм <span>/</span> <b>${crumb}</b></div>
    <div class="top-actions"><span class="top-date">${date}</span>
    ${identity === 'guest' ? '<button class="btn btn-secondary btn-sm">Войти</button>' : ''}
    ${identity === 'telegram' ? '<span class="pill success">Telegram</span>' : ''}
    <span class="icon-btn" aria-label="Настройки и данные">${ic('settings')}</span></div>`;
}

function mobileTop(el) {
  const identity = el.dataset.identity || 'account';
  el.innerHTML = `<div class="wordmark">ритм<span>.</span></div><span class="grow"></span>
    ${identity === 'guest' ? '<button class="btn btn-secondary btn-sm">Войти</button>' : ''}
    ${identity === 'telegram' ? '<span class="pill success">Telegram</span>' : ''}
    <span class="icon-btn plain" aria-label="Настройки и данные">${ic('settings')}</span>`;
}

function mobileNav(el) {
  const active = el.dataset.active || 'overview';
  const tabs = (el.dataset.tabs || 'week,journal,insights').split(',');
  const items = ['overview', ...tabs].map((id) => ROUTES.find((r) => r[0] === id));
  const inBar = items.some((r) => r[0] === active);
  el.innerHTML = items.map(([id, , icon, , short]) => `<a class="${id === active ? 'active' : ''}">${ic(icon)}${short}</a>`).join('')
    + `<a class="${inBar ? '' : 'active'}">${ic('plus')}Ещё</a>`;
}

function footer(el) {
  el.innerHTML = '<span>Ритм · Дневник активности</span><span><a>Конфиденциальность</a><a>Помощь</a></span>';
}

function dialogClose(el) { el.innerHTML = ic('close'); el.classList.add('icon-btn', 'plain'); el.setAttribute('aria-label', 'Закрыть'); }

document.querySelectorAll('[data-i]').forEach((el) => { el.outerHTML = ic(el.dataset.i, el.className); });
document.querySelectorAll('aside.sidebar').forEach(sidebar);
document.querySelectorAll('header.topbar').forEach(topbar);
document.querySelectorAll('header.m-top').forEach(mobileTop);
document.querySelectorAll('nav.m-nav').forEach(mobileNav);
document.querySelectorAll('footer.footer').forEach(footer);
document.querySelectorAll('.x').forEach(dialogClose);
document.querySelectorAll('[data-icons-grid]').forEach((el) => {
  el.innerHTML = Object.keys(P).map((n) => `<div class="stack g4" style="align-items:center;font-size:12px;color:var(--muted)">${ic(n, 'i-lg')}<span>${n}</span></div>`).join('');
});
document.documentElement.dataset.ready = '1';
