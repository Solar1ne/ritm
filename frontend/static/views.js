import { defaultShortcuts } from './mobile-navigation.js';
import { reportButton } from './weekly-report.js';
import { icon } from './icons.js';
import { dailyHistory, historySummary } from './progress.js';
import { consistencyView } from './consistency-ui.js';
import { escapeHTML as esc, dayNames, shortDays, goals, isoDate, monday, addDays, dateLabel, weekLabel, samplePlan, latestWellbeing, sessionIcon, plural } from './format.js';

export const routes = {
  gyms: { title: 'Карта залов', icon: 'pin' },
  overview: { title: 'Сегодня', icon: 'home' }, week: { title: 'План недели', icon: 'calendar' }, journal: { title: 'Мой дневник', icon: 'book' },
  habits: { title: 'Привычки', icon: 'check' }, insights: { title: 'Прогресс', icon: 'chart' }, activities: { title: 'Моё движение', icon: 'run' }, exercises: { title: 'Упражнения', icon: 'strength' }, wellness: { title: 'Измерения', icon: 'heart' }, nutrition: { title: 'Питание', icon: 'plate' }, assistant: { title: 'Помощник', icon: 'spark' }, about: { title: 'Как работает Ритм', icon: 'info' }, lab: { title: 'Лаборатория Ритма', icon: 'flask' },
};
const actionButton = (action, text, glyph = 'plus', classes = 'primary') => `<button class="button ${classes}" data-action="${action}" aria-label="${esc(text)}">${icon(glyph)}<span class="button-label">${text}</span></button>`;
const empty = (title, text, action, label, glyph = 'leaf') => `<div class="empty-state">${icon(glyph)}<h2>${title}</h2><p>${text}</p>${actionButton(action, label)}</div>`;
const heading = (title, subtitle, action = '', date = '') => `<div class="page-heading"><div><h1>${title}</h1>${date ? `<p class="heading-date">${date}</p>` : ''}${subtitle ? `<p class="subtitle">${subtitle}</p>` : ''}</div>${action}</div>`;
function meetingsLink(identity, style) {
  if (identity !== 'account' && identity !== 'telegram') return '';
  return `<a class="${style}" href="#gyms?view=meetings">${icon('calendar')}Мои встречи</a>`;
}
const compactTitle = { gyms: 'Залы', overview: 'Сегодня', week: 'План', journal: 'Дневник', habits: 'Привычки',
  insights: 'Прогресс', activities: 'Движение', exercises: 'Техника', wellness: 'Замеры',
  nutrition: 'Питание', assistant: 'Помощник', about: 'О Ритме', lab: 'PoC' };

const navLink = (key, active, mobile = false, aiEnabled = false) => `<a href="#${key}" class="${mobile ? '' : 'nav-link'} ${key === active ? 'active' : ''}" ${key === active ? 'aria-current="page"' : ''}>${icon(routes[key].icon)}<span>${mobile ? compactTitle[key] : routes[key].title}</span>${key === 'assistant' && aiEnabled ? '<span class="nav-badge" aria-hidden="true">AI</span>' : ''}</a>`;

export function shell(state, route, content, options = {}) {
  const name = state.profile?.name || 'Мой профиль';
  return `<div class="shell">
    <aside class="sidebar" aria-label="Навигация"><a class="brand" href="#overview" aria-label="Ритм — главная"><div><span class="wordmark">ритм<span>.</span></span><p class="brand-caption">Дневник активности</p></div></a>
      <p class="nav-caption" id="nav-diary">Мой дневник</p><nav aria-labelledby="nav-diary">${['overview', 'week', 'journal', 'habits', 'insights', 'assistant'].map(key => navLink(key, route, false, state.ai?.configured)).join('')}</nav>
      <p class="nav-caption nav-group" id="nav-tools">Инструменты</p><nav aria-labelledby="nav-tools">${['activities', 'exercises', 'gyms', 'wellness', 'nutrition'].map(key => navLink(key, route)).join('')}</nav>
      <div class="nav-divider"></div><nav aria-label="О проекте">${['about', 'lab'].map(key => navLink(key, route)).join('')}</nav>
      <div class="sidebar-bottom">
      <button class="account" data-action="settings"><span class="avatar">${esc(state.profile?.name?.[0]?.toUpperCase() || 'Р')}</span><span><p>${esc(name)}</p><small>${state.identity === 'telegram' ? 'Подключён Telegram' : state.identity === 'account' ? 'Аккаунт Ритма' : 'Гостевой дневник'}</small></span>${icon('settings')}</button></div>
    </aside><div class="workspace"><header class="topbar"><div class="breadcrumb"><span class="crumb-parent">Личный ритм</span><span class="crumb-separator">/</span><span class="crumb-active">${routes[route].title}</span></div>
      <div class="top-actions"><span class="top-date">${dateLabel(state.today || isoDate(), { weekday: 'long', day: 'numeric', month: 'long' })}</span>${state.accountsEnabled && state.identity === 'guest' ? '<button class="button outline account-entry" data-action="account-login">Войти</button>' : state.identity === 'telegram' ? '<span class="pill green">Telegram</span>' : ''}<button class="icon-button" data-action="settings" aria-label="Настройки и данные">${icon('settings')}</button></div></header>
      ${options.error ? `<div class="notice error" role="alert">${icon('retry')}<span>${esc(options.error)}</span><button class="button outline" data-action="retry">Повторить</button></div>` : ''}
      ${options.stale ? `<div class="notice warning" role="alert">${icon('clock')}<span>${esc(options.stale)}${options.lastSuccess ? ` Последнее обновление: ${esc(options.lastSuccess.toLocaleString('ru-RU'))}.` : ''}</span><button class="button outline" data-action="retry">Обновить данные</button></div>` : ''}
      ${state.accountsEnabled && state.identity === 'guest' && (state.entries?.length || state.workouts?.length || state.bodyEntries?.length || state.habits?.length || state.movementGoals?.length) ? `<div class="notice guest-access">${icon('shield')}<span>Гостевой дневник доступен в этом браузере.</span><button class="button outline" data-action="account-register">Сохранить доступ</button></div>` : ''}
      ${options.preview ? `<div class="notice neutral">${icon('telegram')}<span>Предпросмотр Mini App. Для входа через Telegram откройте приложение из меню вашего бота.</span></div>` : ''}
      ${options.draft ? `<div class="notice warning">${icon('book')}<span>Есть несохранённая отметка. Дневник пока не обновлён.</span><button class="button outline" data-action="draft">Открыть черновик</button></div>` : ''}
      <main id="main" class="page" data-section="${esc(route)}" tabindex="-1">${content}</main><footer class="bottom-note"><span>Ритм · Дневник активности</span><div><a data-action="public-page" href="/privacy.html">Конфиденциальность</a><a data-action="public-page" href="/support.html">Помощь</a></div></footer></div>
      <nav class="mobile-nav" aria-label="Основная навигация">${['overview', ...(options.shortcuts || defaultShortcuts)].map(key => navLink(key, route, true)).join('')}<button data-action="menu" class="${route !== 'overview' && !(options.shortcuts || defaultShortcuts).includes(route) ? 'active' : ''}" aria-label="Ещё, все разделы" aria-haspopup="dialog">${icon('plus')}<span>Ещё</span></button></nav></div>`;
}

export function sectionMenu(active, shortcuts = defaultShortcuts) {
  const descriptions = { gyms: 'Спортивные залы и встречи', week: 'Расписание занятий', journal: 'Сон и самочувствие', insights: 'История и динамика', activities: 'Тренировки и импорт', exercises: 'Техника движений', wellness: 'Показатели тела', nutrition: 'Меню и покупки', habits: 'Отметки и цели', assistant: 'Вопросы по дневнику', about: 'Возможности Ритма', lab: 'Проверка адаптации' };
  const remaining = Object.keys(routes).filter(key => key !== 'overview' && !shortcuts.includes(key));
  return `<nav class="section-menu" aria-label="Все разделы Ритма">${remaining.map(key => `<a href="#${key}" data-action="menu-route" data-route="${key}" ${key === active ? 'aria-current="page"' : ''}><span class="section-menu-icon">${icon(routes[key].icon)}</span><strong>${routes[key].title}</strong><span>${descriptions[key]}</span></a>`).join('')}</nav>
    <div class="menu-actions"><button class="button outline" data-action="edit-shortcuts">${icon('settings')}Настроить вкладки</button>
    <button class="button ghost" data-action="settings">${icon('user')}Аккаунт и настройки</button></div>`;
}

export function shortcutForm(shortcuts) {
  return `<form id="shortcut-form"><div class="shortcut-slots">${shortcuts.map((selected, i) => `
    <label class="field"><span class="field-label">Вкладка ${i + 1}</span><select name="tab">${Object.entries(routes)
      .filter(([key]) => key !== 'overview').map(([key, route]) => `<option value="${key}" ${key === selected ? 'selected' : ''}>${route.title}</option>`).join('')}</select></label>`).join('')}</div>
    <div class="form-error" role="alert"></div><div class="dialog-actions">
    <button type="button" class="button outline" data-action="default-shortcuts">По умолчанию</button>
    <button type="submit" class="button primary">Сохранить вкладки</button></div></form>`;
}

function welcome(state) {
  const example = samplePlan(state.today);
  const days = shortDays.map((label, day) => {
    const session = example.sessions.find(item => item.day === day);
    return `<li class="${session ? 'training-day' : 'rest-day'}">
      <span>${label}</span>${session ? icon(sessionIcon(session.kind)) : '<span class="rest-mark" aria-hidden="true">—</span>'}
      <span class="sr-only">${session ? `${esc(session.title)}, ${session.minutes} мин` : 'Отдых'}</span>
    </li>`;
  }).join('');
  const tools = [
    ['assistant', 'spark', 'Помощник', state.ai?.configured
      ? 'Обсудите неделю с ИИ или запишите день одной фразой.'
      : 'Разберитесь, как устроен план и почему меняется нагрузка.'],
    ['nutrition', 'plate', 'Питание', 'Подберите блюда и соберите список покупок.'],
    ['wellness', 'heart', 'Измерения', 'Сохраняйте показатели и наблюдайте за изменениями.'],
  ];
  return `<section class="welcome" aria-labelledby="welcome-title">
    <div class="welcome-cover">
      <picture class="welcome-photo" aria-hidden="true">
        <source media="(max-width: 700px)" srcset="/forest-run-small.webp">
        <img src="/forest-run.webp" width="1404" height="936" alt="" fetchpriority="high">
      </picture>
      <div class="welcome-intro">
        <h1 id="welcome-title">План тренировок на неделю</h1>
        <p class="welcome-description">Выберите цель и дни занятий. После тренировки отметьте, как она прошла. Ритм учтёт это в плане на следующую неделю.</p>
        <div class="welcome-actions">
          <button class="button primary" data-action="profile">Создать мой план ${icon('arrow')}</button>
          <a class="text-link" href="#week">Посмотреть пример</a>
          ${meetingsLink(state.identity, 'text-link')}
        </div>
        ${state.identity === 'guest' ? '<p class="welcome-note">Можно начать без регистрации.</p>' : ''}
      </div>
    </div>
    <div class="welcome-schedule">
      <div class="schedule-caption"><h2>Пример недели</h2><p>${example.sessions.length} ${plural(example.sessions.length, ['занятие', 'занятия', 'занятий'])} и дни отдыха</p></div>
      <ol class="example-days" aria-label="Пример расписания по дням">${days}</ol>
    </div>
  </section>
  <section class="welcome-explore" aria-labelledby="explore-title">
    <h2 id="explore-title">Инструменты дневника</h2>
    <div class="welcome-features">${tools.map(([route, glyph, title, description]) => `
      <a href="#${route}"><span class="feature-icon">${icon(glyph)}</span>
        <div><h3>${title}</h3><p>${description}</p></div>${icon('arrow', 'feature-arrow')}</a>`).join('')}
    </div>
  </section>`;
}

function todayFocus(state, plan, completed, today) {
  const session = plan?.sessions.find(item => item.date === today);
  const wellbeing = state.entries.find(entry => entry.date === today && entry.status === 'wellbeing');
  let title, description, action;
  if (session) {
    title = session.status === 'done' ? 'На сегодня — готово' : esc(session.title);
    if (session.status === 'done') description = 'Занятие отмечено в дневнике.';
    else if (session.status === 'missed') description = 'Пропуск отмечен. Он поможет скорректировать следующую неделю.';
    else description = session.detailsKnown === false ? 'Длительность занятия в прежнем расписании не сохранена.' : `${session.minutes} минут в вашем расписании.`;
    const planned = session.status === 'planned';
    action = `<button class="button ${planned ? 'primary' : 'outline'} focus-action" data-action="session" data-id="${esc(session.id)}">${icon(planned ? 'check' : 'book')}${planned ? 'Отметить занятие' : 'Изменить отметку'}</button>`;
  } else if (wellbeing) {
    title = 'Самочувствие записано';
    const summary = [];
    if (wellbeing.sleep != null) summary.push(`Сон — ${esc(wellbeing.sleep.toLocaleString('ru-RU'))} ч`);
    if (wellbeing.fatigue != null) summary.push(`Усталость — ${esc(wellbeing.fatigue)} из 10`);
    description = summary.join(' · ');
    action = `<button class="button outline focus-action" data-action="entry-edit" data-id="${esc(wellbeing.id)}">${icon('book')}Изменить отметку</button>`;
  } else {
    title = plan ? 'Сегодня — день отдыха' : 'Как вы сегодня?';
    description = plan ? 'Сегодня занятий нет. Можно записать, как вы спали и как себя чувствуете.' : 'Можно записать сон и самочувствие в дневник.';
    action = actionButton('checkin', 'Записать самочувствие', 'plus', 'primary focus-action');
  }
  const total = plan?.sessions.length || 0;
  const percent = total ? Math.round(completed / total * 100) : 0;
  const next = plan?.sessions.find(item => item.date > today && item.status === 'planned');
  const tone = session?.status === 'done' ? 'done' : session?.status === 'missed' ? 'missed' : session ? 'planned' : wellbeing ? 'logged' : 'rest';
  return `<section class="today-focus" data-tone="${tone}" aria-label="Ваш фокус на сегодня"><div class="focus-copy"><p class="eyebrow">${icon(session ? sessionIcon(session.kind) : 'sun')}Сегодня</p><h2>${title}</h2><p class="focus-description">${description}</p><div class="focus-actions">${action}${plan ? `<a href="#week" class="focus-link">План недели ${icon('arrow')}</a>` : ''}${meetingsLink(state.identity, 'focus-link')}</div></div>
    ${plan ? `<div class="week-completion"><span class="completion-label">Занятия за неделю</span><div class="completion-ring" role="img" aria-label="Выполнено ${completed} из ${total} запланированных занятий за неделю"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-track" cx="60" cy="60" r="51"/>${percent ? `<circle class="ring-fill" cx="60" cy="60" r="51" pathLength="100" stroke-dasharray="${percent} 100" transform="rotate(-90 60 60)"/>` : ''}</svg><div class="ring-label"><strong>${completed}<span> / ${total}</span></strong><small>выполнено</small></div></div>${next ? `<p>Далее · ${dateLabel(next.date, { weekday: 'short', day: 'numeric', month: 'short' })}${next.detailsKnown === false ? '' : ` · ${next.minutes} мин`}</p>` : ''}</div>` : ''}</section>`;
}

function sessionRow(session, demo, showNext, accepted, today) {
  const canAdapt = !demo && (!showNext || accepted) && session.status === 'planned' && session.detailsKnown !== false && session.date >= today;
  const actionClass = session.status === 'done' ? 'green' : session.status === 'missed' || demo || session.date > today ? 'outline' : 'primary';
  const primary = showNext ? `<span class="pill green">${accepted ? 'Сохранено' : 'На рассмотрение'}</span>` : `<button class="button ${actionClass}" data-action="session" data-id="${esc(session.id)}">${session.status === 'done' ? '✓ Выполнено · изменить' : session.status === 'missed' ? 'Пропущено · изменить' : demo || session.date > today ? 'Подробнее' : 'Отметить'}</button>`;
  return `<article class="session-row"><div class="session-date">${dateLabel(session.date, { day: 'numeric' })}<small>${shortDays[session.day]}</small></div><span class="session-symbol ${esc(session.kind)}">${icon(sessionIcon(session.kind))}</span><div class="session-description"><h3>${esc(session.title)}</h3><p>${session.detailsKnown === false ? 'Длительность не сохранена' : `${session.minutes} минут`} · ${showNext ? accepted ? 'Принятый план' : 'Предложение' : session.date === today ? 'Сегодня' : dateLabel(session.date, { weekday: 'long' })}</p>${session.variantId ? `<p class="variant-caption">Ваш вариант · исходно ${session.originalMinutes} мин</p>` : ''}</div><div class="session-buttons">${primary}${canAdapt ? `<button class="button ghost" data-action="variant-open" data-id="${esc(session.id)}">Подстроить занятие</button>` : ''}</div></article>`;
}

export function weekStrip(plan, interactive = true, currentDay = isoDate()) {
  return `<div class="week-strip" tabindex="0" role="group" aria-label="Календарь недели. На небольшом экране прокручивается по горизонтали.">${shortDays.map((name, day) => {
    const date = addDays(plan.weekStart, day), session = plan.sessions.find(item => item.date === date), today = date === currentDay;
    const tag = session && interactive ? 'button' : 'div';
    const label = `${dayNames[day]}, ${dateLabel(date)}, ${session ? `${esc(session.title)}, ${session.detailsKnown === false ? 'длительность не сохранена' : session.minutes + ' минут'}` : 'отдых'}`;
    return `<${tag} class="day ${today ? 'today' : ''} ${session ? `kind-${esc(session.kind)} ${esc(session.status)}` : 'rest'}" ${tag === 'button' ? `data-action="session" data-id="${date}" aria-label="${label}"` : `aria-label="${label}"`}${today ? ' aria-current="date"' : ''}>
      <div class="day-top"><span class="day-name">${name}</span><span class="day-number">${new Date(`${date}T12:00:00Z`).getUTCDate()}</span>${today ? '<span class="today-dot" aria-hidden="true"></span>' : ''}</div>
      <span class="day-icon">${icon(session ? sessionIcon(session.kind) : 'sun')}</span><span class="day-title">${session ? ({ strength: 'Силовая', run: 'Лёгкий бег', walk: 'Прогулка', mobility: 'Подвижность' })[session.kind] || esc(session.title) : 'Отдых'}</span><span class="day-minutes">${session ? `${session.detailsKnown === false ? 'Время неизвестно' : `${session.minutes} мин`}${session.status === 'done' ? ' · готово' : session.status === 'missed' ? ' · пропуск' : ''}` : 'Восстановление'}</span></${tag}>`;
  }).join('')}</div>`;
}

export function overview(state, goalsView = '') {
  if (!state.profile) return welcome(state);
  const plan = state.plan, decision = state.decision;
  const today = state.today || isoDate();
  const done = plan?.sessions.filter(session => session.status === 'done').length || 0;
  const signal = latestWellbeing(state.entries, 'sleep');
  const date = dateLabel(today, { weekday: 'long', day: 'numeric', month: 'long' });
  const title = state.profile.name ? `Привет, ${esc(state.profile.name)}` : 'Мой день';
  return `${heading(title, esc(goals[state.profile.goal]), actionButton('checkin', 'Отметить день', 'plus', 'outline daily-checkin'), date)}
    ${todayFocus(state, plan, done, today)}
    <section class="stats overview-stats" aria-label="План в цифрах">${plan ? `<div class="stat"><p class="stat-label">${icon('calendar')}Занятия</p><p class="stat-value">${plan.sessions.length}<span>${plural(plan.sessions.length, ['занятие', 'занятия', 'занятий'])}</span></p><p class="stat-foot">${done} из ${plan.sessions.length} выполнено</p></div>
    <div class="stat"><p class="stat-label">${icon('clock')}Время по плану</p><p class="stat-value">${plan.totalMinutes}<span>мин / нед</span></p><p class="stat-foot">${plan.sessions.some(session => session.detailsKnown === false) ? 'Сумма известных длительностей' : 'На эту неделю'}</p></div>` : ''}
    <div class="stat"><p class="stat-label">${icon('moon')}Последний сон</p><p class="stat-value">${signal ? esc(signal.sleep.toLocaleString('ru-RU')) : '—'}<span>${signal ? 'ч' : 'нет отметок'}</span></p>${signal ? `<p class="stat-foot">${dateLabel(signal.date)}</p>` : ''}</div></section>
    <section><div class="section-title"><h2>Ваша неделя${plan ? ` <span class="meta">${weekLabel(plan.weekStart)}</span>` : ''}</h2>${plan ? `<a class="text-link" href="#week">Весь план ${icon('arrow')}</a>` : ''}</div>${plan ? weekStrip(plan, true, today) : `<div class="notice"><span>Расписание недели пока недоступно.</span>${actionButton('retry', 'Обновить данные', 'retry', 'outline')}</div>`}</section>
    ${goalsView}
    <a class="companion-entry" href="#assistant"><span class="companion-symbol" aria-hidden="true">${icon('spark')}</span><span class="companion-copy"><span class="eyebrow">ВАШ ПЕРСОНАЛЬНЫЙ ПОМОЩНИК</span><strong>Больше ясности в каждом шаге</strong><span>Разобрать неделю · задать вопрос · записать одной фразой</span></span><span class="companion-action"><span class="pill neutral">${state.ai?.configured ? 'AI подключён' : 'AI · подключение впереди'}</span>${icon('arrow')}</span></a>
    <div class="dashboard-lower"><section class="panel"><div class="section-title"><h2>Как вы сегодня?</h2><span class="pill neutral">30 секунд для себя</span></div><p class="panel-description">Прислушайтесь к себе. Мы учтём это в следующем плане.</p><div class="checkin-options">${[{ value: 2, label: 'Полон сил' }, { value: 4, label: 'Хорошо' }, { value: 6, label: 'Средне' }, { value: 9, label: 'Устал' }].map(mood => `<button class="mood-button" data-action="mood" data-value="${mood.value}"><span class="mood-face" aria-hidden="true">${mood.value}</span><span>${mood.label}</span></button>`).join('')}</div><p class="checkin-foot">${icon('shield')}Только вы решаете, чем поделиться</p></section>
    <section class="panel adapt-panel"><span class="icon-badge">${icon('spark')}</span><h3>${decision && !['start', 'maintain'].includes(decision.mode) ? esc(decision.title) : 'План меняется вместе с вами'}</h3><p>${decision && !['start', 'maintain'].includes(decision.mode) ? esc(decision.reasons[0]) : 'Меньше сна или больше усталости? Ритм предложит снизить нагрузку и объяснит каждое изменение.'}</p><a href="#week" class="text-link">Посмотреть предложение ${icon('arrow')}</a></section></div>`;
}

export function week(state, showNext = false, history = null) {
  const demo = !state.profile, accepted = state.acceptedNextPlan, today = state.today || isoDate();
  const currentPlan = history ? history.plan : state.plan;
  const plan = (showNext ? accepted || state.nextPlan : currentPlan) || (demo ? samplePlan(today) : null);
  const isHistory = !showNext && history && history.weekStart !== state.currentWeekStart;
  const decision = state.decision;
  const weeks = [...(state.weeks || [])].filter(w => w.weekStart <= state.currentWeekStart).sort((a,b) => b.weekStart.localeCompare(a.weekStart));
  const navigation = `${heading('План недели', '', actionButton('profile', demo ? 'Создать мой план' : 'Настроить', 'settings', 'outline'))}
    <div class="feature-toolbar"><a class="button outline" href="#exercises">${icon('strength')}Техника упражнений</a><a class="button outline" href="#gyms">${icon('pin')}Найти зал</a></div>
    ${demo ? '<div class="notice"><span>Это пример недели. Настройте цель и дни, чтобы создать собственный план.</span><button class="button primary" data-action="profile">Начать</button></div>' : ''}
    <div class="tabs" role="group" aria-label="Неделя плана"><button class="tab ${!showNext && !isHistory ? 'active' : ''}" data-action="week-current" aria-pressed="${!showNext && !isHistory}">Эта неделя</button><button class="tab ${showNext ? 'active' : ''}" data-action="week-next" aria-pressed="${showNext}" ${demo ? 'disabled' : ''}>${accepted ? 'Следующая · принята' : 'Предложение на следующую'}</button></div>
    ${weeks.length > 1 ? `<label class="week-picker"><span>История расписаний</span><select id="week-select" aria-label="Выбрать сохранённую неделю">${weeks.map(w => `<option value="${esc(w.weekStart)}" ${(history?.weekStart || plan?.weekStart) === w.weekStart ? 'selected' : ''}>${weekLabel(w.weekStart)}${w.weekStart === state.currentWeekStart ? ' · текущая' : ''}</option>`).join('')}</select></label>` : ''}`;
  if (!plan) {
    const message = showNext ? 'Предложение на следующую неделю пока недоступно.' : 'Расписание выбранной недели пока недоступно.';
    const action = isHistory ? actionButton('week-current', 'К текущей неделе', 'calendar', 'outline') : actionButton('retry', 'Обновить данные', 'retry', 'outline');
    return `${navigation}<div class="notice"><span>${message}</span>${action}</div>`;
  }
  return `${navigation}
    <div class="section-title"><h2>${weekLabel(plan.weekStart)}</h2><span class="pill neutral">${plan.totalMinutes} ${plan.sessions.some(s => s.detailsKnown === false) ? 'известных' : ''} минут · ${plan.sessions.length} ${plural(plan.sessions.length, ['занятие','занятия','занятий'])}</span></div>${weekStrip(plan, !showNext, today)}
    ${isHistory ? `<p class="small-print">Сохранённое расписание: настройки сегодняшнего профиля его не меняют. ${history.source === 'legacy' ? 'В прежней версии не все детали сохранялись — неизвестная длительность обозначена явно.' : ''}</p>` : ''}
    <div class="session-list">${plan.sessions.map(session => sessionRow(session, demo, showNext, accepted, today)).join('')}</div>
    ${!demo ? `<div class="feature-toolbar">${showNext ? `<button class="button ${accepted ? 'outline' : 'primary'}" data-action="${accepted ? 'plan-cancel' : 'plan-accept'}">${icon(accepted ? 'close' : 'check')}${accepted ? 'Выбрать другой план' : 'Принять эту неделю'}</button>` : ''}${!showNext || accepted ? `<button class="button outline" data-action="calendar-download" data-week="${esc(plan.weekStart)}">${icon('download')} В календарь</button>` : ''}<button class="button ghost" data-action="reminders">${icon('clock')} Напоминания</button></div>` : ''}
    ${accepted && showNext ? '<div class="notice"><span>Этот план начнётся в понедельник. Новые отметки могут изменить предложение, но принятые занятия сохранятся. До начала недели можно отменить принятие.</span></div>' : decision && !isHistory ? `<section class="decision-summary"><div><p class="eyebrow">ПОЧЕМУ ИМЕННО ТАК</p><h3>${esc(decision.title)}</h3><p>${decision.reasons.map(esc).join(' ')}</p><p class="small-print">Предложение пересчитывается от ваших настроек. Чтобы начать по нему следующую неделю, примите план.</p></div><div class="decision-numbers">${decision.beforeMinutes} → ${decision.afterMinutes}<small>минут в следующем плане</small></div></section>` : ''}`;
}

const journalTypes = [
  ['all', 'Все отметки'], ['workout', 'Занятия'], ['wellbeing', 'Самочувствие'],
];

const journalTitles = { done: 'Занятие выполнено', missed: 'Занятие пропущено', wellbeing: 'Моё самочувствие' };

function journalEntry(entry, editableFrom) {
  const day = dateLabel(entry.date);
  return `<article class="journal-entry">
    <div class="journal-date"><time datetime="${esc(entry.date)}">${day}<br>${dateLabel(entry.date, { weekday: 'long' })}</time></div>
    <h2 tabindex="-1">${journalTitles[entry.status] || 'Отметка'}</h2>
    <div class="journal-signals">
      ${entry.sleep != null ? `<span>${icon('moon')}${esc(entry.sleep)} ч</span>` : ''}
      ${entry.fatigue != null ? `<span>${icon('bolt')}${esc(entry.fatigue)}/10</span>` : ''}
    </div>
    <div class="journal-actions">
      ${entry.date >= editableFrom ? `<button class="button ghost" data-action="entry-edit" data-id="${esc(entry.id)}">Изменить</button>` : ''}
      <button class="icon-button" data-action="entry-delete" data-id="${esc(entry.id)}" aria-label="Удалить отметку за ${day}">${icon('close')}</button>
    </div></article>`;
}

export const journalPageSize = 30;

export function journal(state, filter = 'all', date = '', limit = journalPageSize) {
  // Entries on the same date retain reverse insertion order after the stable date sort.
  const entries = state.entries.filter(entry => (!date || entry.date === date)
    && (filter === 'all' || (filter === 'wellbeing' ? entry.status === 'wellbeing' : entry.status !== 'wellbeing')));
  entries.reverse().sort((a, b) => b.date.localeCompare(a.date));
  let results;
  if (entries.length) {
    const visible = entries.slice(0, limit);
    const more = visible.length < entries.length
      ? `<button class="button outline journal-more" data-action="journal-more">Показать ещё · ${visible.length} из ${entries.length}</button>` : '';
    results = `<div class="journal-list">${visible.map(entry => journalEntry(entry, state.historyEditableFrom || '')).join('')}</div>${more}`;
  } else if (date || (filter !== 'all' && state.entries.length)) {
    results = empty('Нет отметок по фильтрам', 'Можно выбрать другую дату или показать все записи.', 'journal-reset', 'Показать все отметки', 'book');
  } else {
    results = empty('Место для наблюдений', 'Запишите сон, усталость или результат занятия.', state.profile ? 'checkin' : 'profile', state.profile ? 'Добавить отметку' : 'Создать мой план', 'book');
  }
  return `${heading('Мой дневник', 'Сон, самочувствие и результаты занятий.', actionButton('checkin', 'Добавить отметку'))}
    <div class="journal-tools">
      <div class="period-switch journal-filter" role="group" aria-label="Тип записей">${journalTypes.map(([value,label]) => `<button data-action="journal-filter" data-filter="${value}" aria-pressed="${filter === value}">${label}</button>`).join('')}</div>
      <form id="journal-date-form">
        <label for="journal-date">Дата отметки</label><input type="date" name="day" id="journal-date" value="${esc(date)}" max="${esc(state.today || isoDate())}">
        <button class="button outline" type="submit">Показать</button>
        ${date ? '<button class="button ghost" type="button" data-action="journal-clear-date">Все даты</button>' : ''}
      </form>
    </div>
    ${results}
    <p class="small-print">Отметки за последние 90 дней можно исправить. Старые доступны для просмотра и удаления. Тренировки находятся в разделе «Моё движение».</p>`;
}

function historyChart(history, field, title, unit, average) {
  const maximum = field === 'sleep' ? Math.max(10, ...history.map(day => day.sleep ?? 0)) : 10;
  const hasData = history.some(day => day[field] != null);
  const value = average == null ? '—' : average.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  return `<section class="panel history-panel ${field}"><div class="section-title"><h2>${icon(field === 'sleep' ? 'moon' : 'bolt')} ${title}</h2><span class="history-average">${value} <small>${unit} в среднем</small></span></div><p class="panel-description">${field === 'sleep' ? 'Последняя отметка сна за каждый день.' : 'Последняя отметка усталости за каждый день.'}</p>
    <div class="history-chart ${history.length === 30 ? 'month' : ''}" role="group" aria-label="${title} за ${history.length} дней">${history.map((day, i) => {
      const number = day[field], label = dateLabel(day.date, { day: 'numeric', month: 'short' });
      return `<button class="history-point ${number == null ? 'unknown' : ''}" data-action="history-day" data-id="${day.date}" title="${label}: ${number == null ? 'нет отметки' : `${number} ${unit}`}"><span class="history-value">${number == null ? '—' : number}</span><span class="history-track"><span class="history-bar" style="height:${number == null ? 0 : Math.max(3, number / maximum * 100)}%"></span>${number == null ? '<span class="unknown-mark" aria-hidden="true">·</span>' : ''}</span><span class="history-date">${history.length === 7 ? dateLabel(day.date, { weekday: 'short' }) : i % 7 === 0 || i === history.length - 1 ? Number(day.date.slice(-2)) : ''}</span><span class="sr-only"> · ${label}, ${number == null ? 'нет отметки' : `${title.toLowerCase()} ${number} ${unit}`}</span></button>`;
    }).join('')}</div><p class="chart-key">${hasData ? 'Нажмите на день, чтобы посмотреть отметки.' : 'Здесь появятся ваши отметки. Пропуски остаются пустыми.'}</p></section>`;
}

export function insights(state, days = 7, activityDays = 30, comparison = '') {
  const history = dailyHistory(state.entries, days, state.today), summary = historySummary(history);
  const range = history.length;
  const completed = state.plan?.sessions.filter(session => session.status === 'done') || [];
  const minutes = completed.reduce((sum, session) => sum + session.minutes, 0);
  return `${heading('Ваш прогресс', 'Тренировки, сон и самочувствие за выбранный период.', actionButton('checkin', 'Добавить отметку'))}
    ${state.profile ? reportButton : ''}
    ${comparison}
    <div class="history-toolbar"><div><h2>История самочувствия</h2><p>${dateLabel(history[0].date, { day: 'numeric', month: 'short' })} — ${dateLabel(history.at(-1).date, { day: 'numeric', month: 'short' })}</p></div><div class="period-switch" role="group" aria-label="Период истории">${[7, 30].map(value => `<button data-action="history-period" data-days="${value}" aria-pressed="${range === value}">${value} дней</button>`).join('')}</div></div>
    <section class="stats" aria-label="Итоги выбранного периода"><div class="stat"><p class="stat-label">${icon('check')}Занятий выполнено</p><p class="stat-value">${summary.completed}<span>за ${range} дней</span></p><p class="stat-foot">По сохранённым отметкам занятий</p></div><div class="stat"><p class="stat-label">${icon('book')}Дней с отметками</p><p class="stat-value">${summary.loggedDays}<span>из ${range}</span></p><p class="stat-foot">Каждый день считается один раз</p></div><div class="stat"><p class="stat-label">${icon('moon')}Средний сон</p><p class="stat-value">${summary.averageSleep == null ? '—' : summary.averageSleep.toLocaleString('ru-RU', { maximumFractionDigits: 1 })}<span>${summary.sleepDays ? 'часов' : 'нет данных'}</span></p><p class="stat-foot">${summary.sleepDays} ${plural(summary.sleepDays, ['день', 'дня', 'дней'])} с отметкой сна</p></div></section>
    ${consistencyView(state, activityDays)}
    <div class="two-col history-panels">${historyChart(history, 'sleep', 'Сон', 'ч', summary.averageSleep)}${historyChart(history, 'fatigue', 'Усталость', '/ 10', summary.averageFatigue)}</div>
    <div class="progress-note">${icon('leaf')}<p>${state.plan ? `По текущему плану недели: <strong>${completed.length} из ${state.plan.sessions.length}</strong> занятий выполнено · <strong>${minutes} ${completed.some(s => s.detailsKnown === false) ? 'известных минут' : 'минут'}</strong>. ${completed.some(s => s.detailsKnown === false) ? 'У части прежних занятий длительность не сохранена.' : ''}` : 'Создайте свой план, чтобы начать отмечать занятия.'} Дни отдыха не требуют отметки о тренировке.</p></div>
    <p class="small-print">В графиках — последние известные показатели каждого дня. Дни без данных не считаются нулём. Текущие настройки плана не используются для расчёта длительности прошлых занятий.</p>`;
}

export function about(mini = false) {
  return `${heading('Как работает Ритм', '')}
    <section class="about-intro"><h2>Хороший план учитывает<br>не только цель, но и жизнь.</h2><p>Вместо разрозненных заметок и расписаний — один цикл. Вы задаёте ориентир, отмечаете факты и видите, что стоит изменить на следующей неделе.</p></section>
    <div class="about-steps">${[{ title: 'Задайте свой ритм', text: 'Цель, опыт, удобные дни и длительность занятия. Из них складывается базовый недельный план.' }, { title: 'Отмечайте реальность', text: 'Выполнили или пропустили занятие, сколько спали, насколько устали. Короткая запись — вместо длинного отчёта.' }, { title: 'Понимайте каждое изменение', text: 'Недосып и сильная усталость имеют приоритет. Два пропуска упрощают расписание. Полное выполнение при хорошем восстановлении позволяет предложить небольшой прогресс.' }, { title: 'Оставайтесь автором своего плана', text: 'Следующая неделя — отдельное предложение. Оно не меняет прошлые занятия и не увеличивает нагрузку при каждом нажатии.' }].map((step, i) => `<section class="about-step"><span class="step-number">0${i + 1}</span><div><h3>${step.title}</h3><p>${step.text}</p></div></section>`).join('')}</div>
    <div class="two-col" style="margin-top:25px"><section class="panel"><div class="section-title"><h2>${icon('shield')} Предсказуемые правила</h2></div><p class="panel-description">Решение принимает проверяемый алгоритм с фиксированными приоритетами. Для расчёта плана не нужны LLM и внешний сервис.</p><a class="button ghost" href="#lab">Проверить на примерах ${icon('arrow')}</a></section><section class="panel"><div class="section-title"><h2>${icon('telegram')} Ритм в Telegram</h2></div><p class="panel-description">Тот же план и дневник в Mini App. Вход проверяется сервером по подписи Telegram. Для подключения нужны ваш бот и HTTPS-адрес приложения.</p><a class="button ghost" data-host-entry href="${mini ? '#overview' : '/mini'}">${mini ? 'Вернуться в дневник' : 'Открыть предпросмотр'} ${icon('arrow')}</a></section></div>
    <p class="small-print">Это исследовательский PoC. Пороги адаптации демонстрационные и ещё не прошли экспертную проверку. Ритм не диагностирует заболевания и не заменяет индивидуальную программу специалиста.</p>`;
}

export const scenarios = [
  { id: 'recovery', title: 'Нужна передышка', text: 'Сон 5 часов, усталость 9 из 10. Даем восстановлению приоритет.', expected: '135 → 72 мин · 2 занятия', mode: 'recover', total: 72, sleep: 5, fatigue: 9, icon: 'moon' },
  { id: 'missed', title: 'Неделя пошла не по плану', text: 'Два занятия пропущены. План становится проще, без наказания нагрузкой.', expected: '3 → 2 занятия · 90 мин', mode: 'simplify', total: 90, status: 'missed', count: 2, sleep: 8, fatigue: 3, icon: 'calendar' },
  { id: 'progress', title: 'Есть силы двигаться дальше', text: 'Все занятия выполнены, сон 8 часов, усталость 3 из 10.', expected: '45 → 47 мин · небольшой прогресс', mode: 'progress', total: 141, status: 'done', count: 3, sleep: 8, fatigue: 3, icon: 'chart' },
  { id: 'conflict', title: 'Всё сделал, но очень устал', text: 'План выполнен полностью, но усталость 9 из 10. Восстановление важнее прогресса.', expected: '135 → 72 мин · приоритет восстановления', mode: 'recover', total: 72, status: 'done', count: 3, sleep: 8, fatigue: 9, icon: 'shield' },
  { id: 'empty', title: 'Пока нет истории', text: 'Нет отметок — нет оснований менять нагрузку. Сохраняем базовый план.', expected: '135 → 135 мин · без изменений', mode: ['start', 'maintain'], total: 135, icon: 'leaf' },
];
export function scenarioPayload(scenario) {
  const start = monday(), days = [0, 2, 4];
  const entries = Array.from({ length: scenario.count || 0 }, (_, i) => ({ id: `scenario-${scenario.id}-${i}`, date: addDays(start, days[i]), sessionId: addDays(start, days[i]), status: scenario.status }));
  if (scenario.sleep != null) entries.push({ id: `scenario-${scenario.id}-wellbeing`, date: addDays(start, 6), status: 'wellbeing', sleep: scenario.sleep, fatigue: scenario.fatigue });
  return { profile: { name: 'Пример', goal: 'tone', experience: 'beginner', days, minutes: 45 }, entries };
}
export function lab(result = null, busy = false) {
  const results = result?.results || [], passes = results.filter(r => r.pass).length;
  return `${heading('Лаборатория Ритма', 'Посмотрите, как правила работают на искусственных сценариях.')}
    <section class="lab-summary"><div><h2>${icon('flask')} Проверяем главное допущение</h2><p>При конфликте сигналов восстановление всегда важнее прогресса.</p></div><button class="button primary" data-action="lab-all" ${busy ? 'disabled' : ''}>${icon(busy ? 'clock' : 'check')}${busy ? 'Проверяем…' : 'Проверить 5 сценариев'}</button></section>
    <div class="lab-grid">${scenarios.map((scenario, i) => `<button class="scenario ${result?.selected === scenario.id ? 'selected' : ''}" data-action="lab-one" data-id="${scenario.id}" ${busy ? 'disabled' : ''}><span class="pill ${i === 3 ? 'orange' : 'neutral'}">${icon(scenario.icon)} ${i === 3 ? 'Критический конфликт' : `Сценарий 0${i + 1}`}</span><h3>${scenario.title}</h3><p>${scenario.text}</p><p class="expected">${scenario.expected} ${icon('arrow')}</p></button>`).join('')}</div>
    ${result ? `<section class="lab-result" aria-live="polite"><div class="result-title"><span class="pill ${passes === results.length ? 'green' : 'orange'}">${passes}/${results.length} пройдено</span><h3>Результат реального вызова API</h3></div>${result.decision ? `<p class="panel-description">${esc(result.decision.reasons.join(' '))}</p><div class="decision-numbers" style="margin-top:15px">${result.decision.beforeMinutes} → ${result.decision.afterMinutes}<small style="text-align:left">минут в предложении</small></div>` : ''}<ul class="results-list">${results.map(r => `<li><span>${esc(r.title)}</span><span class="${r.pass ? 'result-pass' : 'result-fail'}">${r.pass ? '✓ Совпало' : 'Не совпало'} · ${r.elapsed.toFixed(1)} мс</span></li>`).join('')}</ul><button class="button ghost" data-action="lab-download">${icon('download')} Скачать результаты</button><p class="small-print">Время включает HTTP и обработку в браузере. Это одиночные вызовы, не нагрузочный тест и не p95. Дневник не изменён.</p></section>` : ''}
    <div class="proof-table-wrap"><table class="proof-table"><caption class="eyebrow" style="text-align:left">Почему правила, а не LLM в основном сценарии</caption><thead><tr><th>Свойство</th><th>Правила Ритма</th><th>LLM-only, исходная альтернатива</th></tr></thead><tbody><tr><td>Результат на тех же данных</td><td>Детерминированный</td><td>Зависит от модели и конфигурации</td></tr><tr><td>Доступность внешнего API</td><td>Не требуется</td><td>Внешняя зависимость</td></tr><tr><td>Причины изменения</td><td>Привязаны к сработавшим правилам</td><td>Требуют отдельной проверки</td></tr><tr><td>Экспертная проверка</td><td>Ещё нужна</td><td>Ещё нужна</td></tr></tbody></table></div>
    <p class="small-print">Эта страница проверяет 5 наглядных сценариев. Полная программа RAT и 5000 измерений запускаются командой <code>go run ./cmd/rat</code>. Пользовательская ценность, медицинская безопасность и удержание этими тестами не доказаны.</p>`;
}
