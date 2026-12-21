import { request } from './api.js';
import { escapeHTML as esc } from './format.js';
import { gymVisitContent } from './gym-details.js';
import { friendInitial, friendInitialHtml } from './gym-map.js';
import { icon } from './icons.js';
import { distanceMetres } from './gym-search.js';
import { canSaveMeeting, meetingCalendarFile } from './social-calendar.js';
import { localMinute, meetingDateLabel, meetingStart, meetingTimeRange, suggestedMeetingTime } from './meeting-time.js';

const pollInterval = 15000;
const fresh = (presence, now = Date.now()) => presence && Date.parse(presence.expiresAt) > now;
const checkinPlace = presence => presence?.kind === 'gym' && presence.place?.id && presence.place.name ? presence.place : null;
const time = value => new Date(value).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
const dateTime = value => new Date(value).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const statusName = { pending: 'Ждём ответа', accepted: 'Встреча подтверждена', declined: 'Предложение отклонено', cancelled: 'Встреча отменена' };
const pendingOrAccepted = invite => invite.status === 'pending' || invite.status === 'accepted';
const byStart = (a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || a.id.localeCompare(b.id);
const meetingPoint = place => ({ ...place, id: 'meeting:' + place.id, kind: 'meeting' });

export function socialMarkers(state, now = Date.now()) {
  return (state?.friends || []).filter(friend => fresh(friend.presence, now)).map(({ id, name, presence }) => {
    const pin = { id: 'friend:' + id, kind: 'friend', name: name || 'Друг', lat: presence.lat, lon: presence.lon };
    // Non-enumerable: an empty name stays labelled «Друг» without changing the public pin shape.
    const initial = friendInitial(name);
    if (initial) Object.defineProperty(pin, 'initial', { value: initial });
    const place = checkinPlace(presence);
    if (place) {
      pin.placeId = place.id;
      pin.placeName = place.name;
    }
    return pin;
  });
}
export function meetingMarkers(state, now = Date.now()) {
  const venues = new Map();
  for (const invite of state?.invitations || []) {
    if (pendingOrAccepted(invite) && Date.parse(invite.startsAt) > now) venues.set(invite.place.id, invite.place);
  }
  return Array.from(venues.values(), meetingPoint);
}
export function meetingProximity(invite, presence) {
  if (invite.status !== 'accepted' || !fresh(presence)) return '';
  if (presence.kind === 'gym' && presence.place?.id === invite.place.id) return 'Друг отметился в этом зале';
  const metres = distanceMetres(presence, invite.place);
  const distance = metres < 100 ? 'меньше 100 м'
    : (metres / 1000).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' км';
  return 'От отметки друга до зала · ' + distance + ' по прямой';
}

export function inviteActions(invite, now = Date.now()) {
  if (!(Date.parse(invite.startsAt) > now)) return [];
  if (invite.status === 'accepted') return invite.incoming ? [['declineInvite','Не смогу прийти']] : [['cancelInvite','Отменить приглашение']];
  if (invite.status !== 'pending') return [];
  return invite.incoming ? [['acceptInvite','Принять'], ['declineInvite','Отклонить']] : [['cancelInvite','Отменить приглашение']];
}

function groupInvitations(invitations, now) {
  const groups = { reply: [], upcoming: [], history: [] };
  for (const invite of invitations) {
    const future = Date.parse(invite.startsAt) > now;
    if (future && invite.incoming && invite.status === 'pending') groups.reply.push(invite);
    else if (future && pendingOrAccepted(invite)) groups.upcoming.push(invite);
    else groups.history.push(invite);
  }
  groups.reply.sort(byStart);
  groups.upcoming.sort(byStart);
  groups.history.sort((a, b) => byStart(b, a));
  return groups;
}

function canPlanAgain(invite, now = Date.now()) {
  return invite && (invite.status === 'cancelled' || invite.status === 'declined') && Date.parse(invite.startsAt) > now;
}

function invitationRow(invite, friend, group, now, visit) {
  const name = friend?.name || 'Друг';
  const id = esc(invite.id);
  const responseButtons = inviteActions(invite, now).map(([action, label]) => {
    const style = action === 'acceptInvite' ? 'button primary' : 'text-link';
    return `<button class="${style}" data-social="${action}" data-id="${id}">${label}</button>`;
  }).join('');
  const proximity = group === 'upcoming' ? meetingProximity(invite, friend?.presence) : '';
  let status = statusName[invite.status];
  if (group === 'history' && invite.status === 'pending') status = 'Срок ответа истёк';
  if (group === 'history' && invite.status === 'accepted') status = 'Время встречи наступило';
  return `<li data-meeting-id="${id}" tabindex="-1"><strong>${esc(invite.place.name)}</strong>
    <time datetime="${esc(invite.startsAt)}" title="${esc(dateTime(invite.startsAt))}">${esc(meetingDateLabel(invite.startsAt, now))}</time>
    <small>${invite.incoming ? 'Отправитель' : 'Получатель'} · ${esc(name)}</small>
    ${group === 'reply' ? '' : `<span class="meeting-status" data-status="${esc(invite.status)}">${esc(status || '')}</span>`}
    ${proximity ? `<small>${esc(proximity)}</small>` : ''}<div>
    ${group === 'reply' ? responseButtons : ''}
    ${Date.parse(invite.startsAt) > now ? `<button class="text-link" data-social="meeting" data-id="${id}">Место встречи</button>` : ''}
    ${friend && canPlanAgain(invite, now) ? `<button class="text-link" data-social="plan-again" data-id="${id}">Выбрать новое время</button>` : ''}
    ${canSaveMeeting(invite, now) ? `<button class="text-link" data-social="calendar" data-id="${id}">В календарь</button>` : ''}
    ${group === 'reply' ? '' : responseButtons}
    <button type="button" class="text-link meeting-venue-toggle" data-social="venue" data-id="${id}" aria-controls="meeting-venue-${id}" aria-expanded="${Boolean(visit)}">О зале и маршрут ${icon('chevron')}</button></div>
    <div class="meeting-venue-info" id="meeting-venue-${id}"${visit ? '' : ' hidden'}>${visit ? visit.info + visit.directions : ''}</div></li>`;
}

function locate() {
  if (!navigator.geolocation || !window.isSecureContext) return Promise.reject(new Error('Для геопозиции откройте Ритм по HTTPS или отметьтесь в зале.'));
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ lat: +coords.latitude.toFixed(3), lon: +coords.longitude.toFixed(3) }),
    error => reject(new Error(error.code === 1 ? 'Доступ к геопозиции закрыт. Можно выбрать зал вручную.' : 'Не удалось определить положение. Попробуйте ещё раз или выберите зал.')),
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 10000 }));
}

export function mountSocialMap(panel, { getState, pinsChanged, chooseGym, focusPoint, onSessionChanged, saveFile, getVenue }) {
  const identity = getState().identity;
  const signedIn = identity === 'account' || identity === 'telegram';
  let active = false, disposed = false, state, selectedGym, chosenFriend, code, timer, expiryTimer;
  let loadFailed = false, draftRecipient, meetingsOpen = false, openVenueMeeting;
  let revision = 0, gpsEpoch = 0, broadcasting = false, locating = false, reading = false, writing = false;
  const one = selector => panel.querySelector(selector);
  const writeText = (selector, text) => { const el = one(selector); if (el && el.textContent !== text) el.textContent = text; };
  const safe = () => !disposed && active;
  const message = text => writeText('[data-social-message]', text);
  let focusedMeeting, timeSuggestion;
  const publicPlace = gym => ({ id: gym.id, name: gym.name, lat: gym.lat, lon: gym.lon });
  const guestIntro = 'Войдите, чтобы добавить друга по коду, отметить зал и договориться о тренировке.';
  const meetingsHeading = `<h3 id="gym-meetings-title" data-meetings-heading tabindex="-1" aria-describedby="gym-meetings-status"${signedIn ? '' : ' hidden'}>Мои встречи</h3>`;
  panel.innerHTML = signedIn ? `<header class="gym-social-heading"><h2>Друзья на карте</h2>
    <button type="button" class="text-link" data-social="refresh">Обновить</button></header>
    <p role="status" data-social-message></p>
    <section data-invitations aria-labelledby="gym-meetings-title" hidden>${meetingsHeading}
      <p id="gym-meetings-status" data-meetings-status role="status" hidden></p>
      <button type="button" class="button outline" data-social="retry-meetings" hidden>Повторить загрузку встреч</button>
      <section data-meeting-group="reply" hidden><h4 class="meeting-group-title">Нужен ваш ответ</h4><ul></ul></section>
      <section data-meeting-group="upcoming" hidden><h4 class="meeting-group-title">Ближайшие встречи</h4><ul></ul></section>
      <details data-meeting-group="history" hidden><summary class="meeting-group-title">Завершённые приглашения</summary><ul></ul></details>
    </section>
    <section><h3>Мои друзья</h3><div data-friends></div>
    <button type="button" class="text-link" data-social="code">Создать код дружбы</button>
    <div data-code-card hidden>
      <label>Одноразовый код дружбы<input type="text" data-code readonly autocomplete="off" spellcheck="false" aria-describedby="friend-code-expiry"></label>
      <small id="friend-code-expiry" data-code-expiry></small>
      <button type="button" class="button outline" data-social="copyCode">Скопировать код</button>
    </div><p role="status" data-code-status></p>
    <form data-social-form="redeem"><label>Код от друга<input name="code" maxlength="160" autocomplete="off" required></label><button type="submit" class="button outline">Добавить друга</button></form></section>
    <section><h3>Совместная тренировка</h3><p data-place>Выберите на карте зал для встречи.</p>
    <button type="button" class="text-link" data-social="choose">Выбрать зал</button>
    <div data-at-gym hidden><button type="button" class="button outline" data-social="checkin">Я в этом зале · на 1 час</button>
    <form data-social-form="invite"><label>Кого пригласить<select name="friend" required></select></label>
    <label>Когда · местное время<input type="datetime-local" name="when" required></label>
    <div class="meeting-time-options" role="group" aria-label="Быстрый выбор времени">
      <button type="button" class="button outline" data-social="suggest-time" data-choice="hour">Через час</button>
      <button type="button" class="button outline" data-social="suggest-time" data-choice="tomorrow">Завтра в 19:00</button>
    </div>
    <button type="submit" class="button primary">Пригласить на тренировку</button></form></div>
    </section>
    <section><h3>Моя отметка</h3>
    <p class="gym-social-status" data-visibility>Загружаем видимость…</p>
    <p>Вашу отметку видят только подтверждённые друзья. Геопозиция обновляется, пока открыта эта вкладка.</p>
    <div class="gym-social-actions"><button type="button" class="button outline" data-social="startLive">Делиться на 15 минут</button><button type="button" class="button outline" data-social="hide" hidden>Скрыться с карты</button></div>
    </section>` :
    `<h2>Друзья на карте</h2><section data-invitations aria-labelledby="gym-meetings-title">${meetingsHeading}
      <p id="gym-meetings-status" data-meetings-status>${guestIntro}</p>
      <button type="button" class="button primary" data-action="account-login">Войти</button></section>`;

  const expiredCodeMessage = 'Срок кода истёк. Создайте новый код дружбы.';
  let copyAttempt = 0;
  function setFriendCode(next, notice = '') {
    code = fresh(next) ? next : undefined;
    if (!signedIn) return;
    one('[data-code]').value = code?.value || '';
    one('[data-code-card]').hidden = !code;
    writeText('[data-code-expiry]', code ? 'Действует до ' + time(code.expiresAt) : '');
    writeText('[data-social="code"]', code ? 'Заменить код дружбы' : 'Создать код дружбы');
    writeText('[data-code-status]', next && !code ? expiredCodeMessage : notice);
  }
  function currentCode() {
    if (code && !fresh(code)) {
      const focused = document.activeElement;
      const restoreFocus = focused === one('[data-code]') || focused === one('[data-social="copyCode"]');
      setFriendCode(undefined, expiredCodeMessage);
      if (restoreFocus && !document.hidden) one('[data-social="code"]').focus({ preventScroll: true });
    }
    return code;
  }
  async function copyFriendCode() {
    const current = currentCode();
    if (!current || document.hidden) return;
    const attempt = ++copyAttempt;
    const stillCurrent = () => attempt === copyAttempt && safe() && !document.hidden && currentCode() === current;
    try {
      await navigator.clipboard.writeText(current.value);
      if (stillCurrent()) writeText('[data-code-status]', 'Код скопирован.');
    } catch {
      if (!stillCurrent()) return;
      const field = one('[data-code]');
      field.focus();
      field.select();
      writeText('[data-code-status]', 'Код выделен. Выберите «Копировать» в меню устройства или нажмите Ctrl+C (⌘C на Mac).');
    }
  }

  function publishPins(now = Date.now()) {
    const pins = [...socialMarkers(state, now), ...meetingMarkers(state, now)];
    if (focusedMeeting) {
      const current = state?.invitations.find(invite => invite.id === focusedMeeting.id && Date.parse(invite.startsAt) > now);
      const movedToHistory = current && pendingOrAccepted(focusedMeeting) && !pendingOrAccepted(current);
      if (!current || movedToHistory) {
        focusedMeeting = undefined;
      } else {
        focusedMeeting = current;
        const point = meetingPoint(current.place);
        const index = pins.findIndex(pin => pin.id === point.id);
        if (index < 0) pins.push(point);
        else pins[index] = point;
      }
    }
    pinsChanged(pins);
  }

  function paint() {
    if (!active || !signedIn) return;
    const now = Date.now();
    const friends = state?.friends || [], presence = fresh(state?.presence, now) ? state.presence : null;
    const sharing = presence?.kind === 'live';
    if (!sharing) broadcasting = false;
    const writesDisabled = !state || writing;
    one('[data-social="code"]').disabled = writesDisabled;
    one('[data-social="checkin"]').disabled = writesDisabled;
    one('[data-social-form=redeem] button[type=submit]').disabled = writesDisabled;
    one('[data-social-form=invite] button[type=submit]').disabled = writing || !friends.length;
    one('[data-social="startLive"]').disabled = writesDisabled || locating;
    one('[data-social="startLive"]').hidden = Boolean(sharing && broadcasting);
    one('[data-social="startLive"]').textContent = sharing ? 'Продолжить обновление точки' : 'Делиться на 15 минут';
    one('[data-social="hide"]').hidden = !presence && !locating && !loadFailed;
    one('[data-social="hide"]').disabled = writing;
    writeText('[data-social="refresh"]', loadFailed ? 'Повторить загрузку' : 'Обновить');
    writeText('[data-visibility]', locating ? 'Определяем ваше положение…' : presence ?
      (sharing ? (broadcasting ? 'Геопозиция видна друзьям' : 'Обновление на паузе · видна последняя точка') : 'В зале «' + presence.place.name + '»') + ' до ' + time(presence.expiresAt) :
      state ? 'Вы скрыты с карты' : loadFailed ? 'Не удалось проверить, видна ли ваша отметка друзьям. Её можно скрыть сейчас.' : 'Проверяем состояние карты…');
    if (selectedGym) writeText('[data-place]', selectedGym.name);
    Object.assign(one('[name=when]'), meetingTimeRange());
    one('[data-at-gym]').hidden = !selectedGym;
    const list = friends.map(friend => {
      const current = fresh(friend.presence, now) ? friend.presence : null;
      const place = checkinPlace(current);
      const where = place ? place.name : current ? 'Геопозиция · ' + time(current.updatedAt || current.expiresAt) : 'Нет открытой отметки';
      return `<li tabindex="-1" data-friend-id="${esc(friend.id)}">${friendInitialHtml(friend.name) || icon('user')}<strong>${esc(friend.name || 'Друг')}</strong><small>${esc(where)}</small><div>
        ${current ? `<button class="text-link" data-social="point" data-id="${esc(friend.id)}">На карте</button>` : ''}
        ${place ? `<button class="text-link" data-social="meet-at-checkin" data-id="${esc(friend.id)}" data-place-id="${esc(place.id)}">Встретиться здесь</button>` : ''}
        <button class="text-link" data-social="plan" data-id="${esc(friend.id)}">Позвать в зал</button>
        <button class="text-link" data-social="remove" data-id="${esc(friend.id)}">Удалить из друзей</button></div></li>`;
    }).join('');
    const emptyList = state ? 'Обменяйтесь одноразовым кодом, чтобы добавить первого друга.'
      : loadFailed ? 'Список друзей временно недоступен.' : 'Загружаем список друзей…';
    replaceFriends(list ? '<ul>' + list + '</ul>' : '<p>' + emptyList + '</p>');
    const select = one('select[name=friend]');
    if (!chosenFriend && friends.length === 1) chosenFriend = friends[0].id;
    const recipients = !state && draftRecipient ? [draftRecipient] : friends;
    const options = recipients.map(f => `<option value="${esc(f.id)}">${esc(f.name || 'Друг')}</option>`).join('');
    replace('select[name=friend]', '<option value="" disabled>Выберите друга</option>' + options);
    select.value = recipients.some(f => f.id === chosenFriend) ? chosenFriend : '';
    select.disabled = !friends.length;
    one('[data-social-form=invite]').hidden = Boolean(state && !friends.length && !chosenFriend && !one('[name=when]').value);
    paintInvitations(friends, now);
    publishPins(now);
    clearTimeout(expiryTimer);
    const deadlines = [state?.presence?.expiresAt, currentCode()?.expiresAt, ...friends.map(friend => friend.presence?.expiresAt),
      ...(state?.invitations || []).map(invite => invite.startsAt)]
      .map(value => Date.parse(value)).filter(value => value > now);
    const delay = Math.min(...deadlines) - Date.now();
    if (delay <= pollInterval) expiryTimer = setTimeout(paint, Math.max(1, delay));
  }

  function replaceFriends(markup) {
    const focused = document.activeElement;
    const previousRow = focused && one('[data-friends]').contains(focused) ? focused.closest('[data-friend-id]') : null;
    replace('[data-friends]', markup);
    if (!previousRow || focused.isConnected) return;
    const row = one(`[data-friend-id="${CSS.escape(previousRow.dataset.friendId)}"]`);
    const action = focused.dataset.social;
    const control = action && row?.querySelector(`[data-social="${CSS.escape(action)}"]`);
    const target = control && control.dataset.placeId === focused.dataset.placeId ? control : row;
    (target || one('[data-social="refresh"]')).focus({ preventScroll: true });
  }

  function paintMeetingsStatus() {
    if (!signedIn) {
      one('[data-meetings-heading]').hidden = !meetingsOpen;
      writeText('[data-meetings-status]', meetingsOpen ? 'Войдите, чтобы увидеть свои встречи и пригласить друга на тренировку.' : guestIntro);
      return;
    }
    const hasInvitations = Boolean(state?.invitations?.length);
    one('[data-invitations]').hidden = !meetingsOpen && !hasInvitations;
    let text = '';
    if (meetingsOpen && !hasInvitations) {
      if (state) {
        const addFriend = state.friends?.length ? '' : 'Добавьте друга по коду. ';
        text = 'Пока нет встреч. ' + addFriend + 'Выберите зал на карте, нажмите «Встретиться здесь» и пригласите друга на удобное время.';
      } else {
        text = loadFailed ? 'Не удалось загрузить встречи.' : 'Загружаем встречи…';
      }
    }
    one('[data-meetings-status]').hidden = !text;
    writeText('[data-meetings-status]', text);
    one('[data-social="retry-meetings"]').hidden = !(meetingsOpen && loadFailed);
  }

  function paintInvitations(friends, now) {
    const invitations = state?.invitations || [];
    if (openVenueMeeting && !invitations.some(item => item.id === openVenueMeeting)) openVenueMeeting = undefined;
    const groups = groupInvitations(invitations, now);
    const friendsByID = new Map(friends.map(friend => [friend.id, friend]));
    const root = one('[data-invitations]'), summary = one('[data-meeting-group=history] > summary');
    const focused = safe() && !document.hidden ? document.activeElement : null;
    const focusedRow = focused && root.contains(focused) ? focused.closest('[data-meeting-id]') : null;
    for (const [group, items] of Object.entries(groups)) {
      const selector = `[data-meeting-group=${group}]`;
      one(selector).hidden = !items.length;
      replace(selector + ' ul', items.map(invite => {
        const visit = invite.id === openVenueMeeting ? gymVisitContent(invite.place, getVenue?.(invite.place.id)) : null;
        return invitationRow(invite, friendsByID.get(invite.friendId), group, now, visit);
      }).join(''));
    }
    const title = 'Завершённые приглашения · ' + groups.history.length;
    if (summary.textContent !== title) summary.textContent = title;
    paintMeetingsStatus();
    const fallback = meetingsOpen ? '[data-meetings-heading]' : '[data-social="refresh"]';
    if (focusedRow && !focused.isConnected) {
      const row = one(`[data-meeting-id="${CSS.escape(focusedRow.dataset.meetingId)}"]`);
      const { social: action, venueLink } = focused.dataset;
      const target = row?.closest('details:not([open])')?.querySelector('summary') ||
        (action && row?.querySelector(`[data-social="${CSS.escape(action)}"]`)) ||
        (venueLink && row?.querySelector(`[data-venue-link="${CSS.escape(venueLink)}"]`)) || row;
      (target || one(fallback)).focus({ preventScroll: true });
    } else if ((focused === summary && !groups.history.length) ||
      (focused === one('[data-social="retry-meetings"]') && !loadFailed)) {
      one(fallback).focus({ preventScroll: true });
    }
  }
  function replace(selector, html) {
    const node = one(selector);
    if (node.dataset.markup === html) return;
    node.innerHTML = html; node.dataset.markup = html;
  }
  function handleError(error, failedRead = false) {
    if (disposed) return;
    if (error.status === 401 || ['stale_session', 'session_changed', 'social_account_required'].includes(error.code)) {
      loadFailed = false; draftRecipient = undefined;
      pauseGPS(); setFriendCode(); state = undefined; paint();
      if (error.code !== 'stale_session') onSessionChanged();
      return;
    }
    if (failedRead) {
      if (state) {
        const friend = state.friends.find(item => item.id === chosenFriend);
        draftRecipient = friend && { id: friend.id, name: friend.name };
      }
      pauseGPS();
      state = undefined;
      loadFailed = true;
      paint();
    }
    message(error.message + (failedRead && selectedGym ? ' Черновик встречи остаётся в форме.' : ''));
  }
  function refresh() {
    if (!safe() || document.hidden || !signedIn || writing) return;
    if (reading) return reading;
    const version = revision;
    const read = request('/api/social').then(next => {
      if (!safe() || version !== revision) return;
      if (loadFailed) {
        const removed = draftRecipient && !next.friends.some(friend => friend.id === draftRecipient.id);
        message(removed ? 'Карта друзей обновлена. Выбранного друга больше нет в списке.' : 'Карта друзей обновлена.');
      }
      loadFailed = false; draftRecipient = undefined;
      state = next; paint();
      return next;
    }).catch(error => {
      if (safe() && version === revision) handleError(error, true);
    }).finally(() => { if (reading === read) reading = false; });
    reading = read;
    return read;
  }
  async function command(action, success) {
    const canStopSharing = loadFailed && action.type === 'stopSharing';
    if (!safe() || writing || (!state && !canStopSharing)) return false;
    const version = ++revision;
    writing = true;
    paint();
    try {
      const { code: issued, codeExpiresAt, ...next } = await request('/api/social', action);
      if (disposed || version !== revision) return false;
      loadFailed = false; draftRecipient = undefined;
      state = next;
      if (action.type === 'createCode' && issued) setFriendCode({ value: issued, expiresAt: codeExpiresAt });
      if (safe()) message(success);
      return true;
    } catch (error) { if (safe() && version === revision) handleError(error); return false; }
    finally {
      writing = false;
      if (safe()) { paint(); if (revision !== version) void refresh(); }
    }
  }
  async function sendLocation(start) {
    if (!safe() || !state || locating || writing || document.hidden) return;
    const epoch = gpsEpoch;
    const shareId = fresh(state?.presence) && state.presence.kind === 'live' ? state.presence.shareId : undefined;
    locating = true; paint();
    try {
      const coords = await locate();
      if (epoch !== gpsEpoch || !safe() || document.hidden) return;
      const updating = Boolean(shareId);
      if (updating && state.presence?.shareId !== shareId) return;
      if (!start && !updating) { broadcasting = false; return; }
      const ok = await command(updating ? { type: 'updateLive', shareId, ...coords } : { type:'shareLive', minutes:15, ...coords },
        'Точка обновлена для ваших друзей.');
      if (epoch === gpsEpoch && ok && safe()) broadcasting = true;
      if (!ok) broadcasting = false;
    } catch (error) {
      if (safe() && epoch === gpsEpoch) { broadcasting = false; message(error.message); }
    } finally { if (epoch === gpsEpoch) locating = false; if (safe()) paint(); }
  }
  function pauseGPS() { gpsEpoch++; broadcasting = locating = false; }

  function planAtCheckin(friendId, placeId) {
    if (!safe() || document.hidden || !state) return false;
    const presence = state.friends.find(friend => friend.id === friendId)?.presence;
    const place = fresh(presence) && checkinPlace(presence);
    if (!place || place.id !== placeId) {
      paint();
      message('Отметка друга изменилась. Выберите зал для встречи.');
      return false;
    }
    selectedGym = publicPlace(place);
    chosenFriend = friendId;
    paint();
    one('[name=when]').focus();
    return true;
  }

  panel.addEventListener('click', async event => {
    const button = event.target.closest('[data-social]');
    if (!button || !safe()) return;
    const action = button.dataset.social, id = button.dataset.id;
    if (action === 'choose') chooseGym();
    if (action === 'suggest-time') {
      const field = one('[name=when]');
      timeSuggestion = suggestedMeetingTime(button.dataset.choice);
      if (!timeSuggestion) return;
      field.value = localMinute(timeSuggestion);
      field.focus();
    }
    if (action === 'plan-again') {
      const invite = state?.invitations.find(item => item.id === id);
      if (!canPlanAgain(invite) || !state.friends.some(friend => friend.id === invite.friendId)) return;
      chosenFriend = invite.friendId;
      selectedGym = publicPlace(invite.place);
      paint();
      one('[name=when]').focus();
    }
    if (action === 'meet-at-checkin') planAtCheckin(id, button.dataset.placeId);
    if (action === 'plan') {
      if (!state?.friends.some(friend => friend.id === id)) return;
      chosenFriend = id;
      if (!selectedGym) { chooseGym(); return; }
      paint(); one('[name=when]').focus();
    }
    if (action === 'refresh' || (action === 'retry-meetings' && meetingsOpen && loadFailed)) {
      if (!loadFailed) message('');
      await refresh();
    }
    if (action === 'code' && state && !writing) {
      setFriendCode();
      await command({ type: 'createCode' }, 'Передайте код только тому, кого хотите добавить.');
    }
    if (action === 'copyCode' && event.isTrusted) await copyFriendCode();
    if (action === 'startLive') await sendLocation(true);
    if (action === 'hide') { pauseGPS(); await command({type:'stopSharing'}, 'Вы скрыты с карты.'); }
    if (action === 'checkin' && selectedGym) {
      pauseGPS(); await command({type:'shareGym', place:publicPlace(selectedGym), minutes:60}, 'Друзья видят вашу отметку в зале.');
    }
    if (action === 'point') {
      const marker = socialMarkers(state).find(item => item.id === 'friend:' + id);
      if (marker) {
        focusedMeeting = undefined;
        focusPoint(marker);
        publishPins();
      }
    }
    if (action === 'venue' && state?.invitations.some(invite => invite.id === id)) {
      openVenueMeeting = openVenueMeeting === id ? undefined : id;
      paintInvitations(state.friends, Date.now());
    }
    if (action === 'meeting') {
      const invite = state?.invitations.find(item => item.id === id);
      const now = Date.now();
      if (!invite || !(Date.parse(invite.startsAt) > now)) { paint(); return; }
      focusedMeeting = invite;
      focusPoint(meetingPoint(invite.place));
      publishPins(now);
    }
    if (action === 'calendar') {
      button.disabled = true;
      try {
        const latest = await refresh();
        if (!latest || !safe() || document.hidden || state !== latest) return;
        const file = meetingCalendarFile(latest.invitations.find(invite => invite.id === id));
        if (!file) { message('Сохранить можно только подтверждённую будущую встречу.'); return; }
        saveFile(file.blob, file.name);
        message('Откройте файл в календаре. Если встречу отменят, удалите событие из календаря вручную.');
      } catch {
        message('Не удалось сохранить файл встречи. Попробуйте ещё раз.');
      } finally { button.disabled = false; }
    }
    if (action === 'remove' && state?.friends.some(friend => friend.id === id) && window.confirm('Удалить друга и закрыть ему доступ к вашей отметке?')) {
      await command({type:'removeFriend',friendId:id}, 'Друг удалён.');
    }
    if (['acceptInvite','declineInvite','cancelInvite'].includes(action)) {
      if (!state) return;
      const invite = state.invitations.find(item => item.id === id);
      if (!invite || !inviteActions(invite).some(([key]) => key === action)) {
        paint(); message('Этот ответ на приглашение уже недоступен.'); return;
      }
      const feedback = {
        acceptInvite: 'Вы приняли приглашение.',
        declineInvite: invite.status === 'accepted' ? 'Вы сообщили, что не сможете прийти.' : 'Вы отклонили приглашение.',
        cancelInvite: 'Вы отменили встречу.',
      };
      await command({type:action,invitationId:id}, feedback[action]);
    }
  });
  panel.addEventListener('input', event => {
    if (event.target.name === 'when') timeSuggestion = undefined;
  });
  panel.addEventListener('change', event => {
    if (event.target.name === 'friend') chosenFriend = event.target.value;
  });
  panel.addEventListener('submit', async event => {
    const form = event.target.closest('[data-social-form]');
    if (!form) return;
    event.preventDefault();
    if (!safe() || !state || writing) return;
    const data = new FormData(form);
    if (form.dataset.socialForm === 'redeem') {
      if (await command({type:'redeemCode',code:String(data.get('code')).trim()}, 'Теперь вы друзья.')) form.reset();
    } else if (selectedGym) {
      const recipient = data.get('friend');
      if (!state?.friends.some(friend => friend.id === recipient)) {
        message('Выберите друга для приглашения.'); one('[name=friend]').focus(); return;
      }
      const value = data.get('when');
      const startsAt = meetingStart(value, Date.now(), timeSuggestion);
      if (!startsAt) { message('Выберите местное время в ближайшие 30 дней.'); one('[name=when]').focus(); return; }
      const place = publicPlace(selectedGym);
      const sent = await command({type:'invite', friendId:recipient, place, startsAt}, 'Приглашение отправлено внутри Ритма.');
      if (sent && selectedGym?.id === place.id && form.elements.friend.value === recipient && form.elements.when.value === value) {
        form.elements.when.value = '';
        timeSuggestion = undefined;
      }
    }
  });
  const visibility = () => {
    if (document.hidden) { copyAttempt++; pauseGPS(); }
    else if (active) { paint(); void refresh(); }
  };
  document.addEventListener('visibilitychange', visibility);
  return {
    activate() {
      if (active || disposed) return;
      active = true;
      if (signedIn) {
        paint(); void refresh();
        timer = setInterval(() => {
          if (document.hidden) return;
          paint(); if (broadcasting) void sendLocation(false); else void refresh();
        }, pollInterval);
      }
    },
    venueDetailsReady() {
      if (safe() && openVenueMeeting && state) paintInvitations(state.friends, Date.now());
    },
    openMeetings() {
      if (!safe()) return;
      meetingsOpen = true;
      paintMeetingsStatus();
      if (document.hidden) return;
      const heading = one('[data-meetings-heading]');
      heading.focus({ preventScroll: true });
      heading.scrollIntoView({ block: 'start', behavior: 'instant' });
    },
    deactivate() {
      if (disposed) return;
      loadFailed = false; draftRecipient = undefined; message('');
      active = false; meetingsOpen = false; revision++; reading = false; pauseGPS(); clearInterval(timer); clearTimeout(expiryTimer); setFriendCode(); state = undefined; publishPins();
      if (signedIn) paintInvitations([], Date.now()); else paintMeetingsStatus();
    },
    async focusPlanner(trigger) {
      if (!safe() || document.hidden) return;
      if (!signedIn) { one('[data-action="account-login"]').focus(); return; }
      const latest = state || await refresh();
      if (!safe() || document.hidden || document.activeElement !== trigger) return;
      if (!latest) { one('[data-social="refresh"]').focus(); return; }
      if (!latest.friends.length) { one('[data-social="code"]').focus(); return; }
      const recipient = one('[name=friend]');
      (recipient.value ? one('[name=when]') : recipient).focus();
    },
    planAtCheckin,
    focusPin(pin) {
      if (!safe() || !state) return;
      const now = Date.now();
      if (focusedMeeting && pin.id !== 'meeting:' + focusedMeeting.place.id) focusedMeeting = undefined;
      publishPins(now);
      let row;
      if (pin.kind === 'friend') {
        row = one('[data-friend-id="' + CSS.escape(pin.id.slice('friend:'.length)) + '"]');
      } else {
        const invite = focusedMeeting || state.invitations.filter(item => 'meeting:' + item.place.id === pin.id &&
          pendingOrAccepted(item) && Date.parse(item.startsAt) > now).sort(byStart)[0];
        if (invite) row = one('[data-meeting-id="' + CSS.escape(invite.id) + '"]');
      }
      if (!row) return;
      const details = row.closest('details');
      if (details) details.open = true;
      row.focus();
    },
    pick(gym) { selectedGym = gym; paint(); },
    destroy() {
      if (disposed) return;
      disposed = true; active = false; pauseGPS(); clearInterval(timer); clearTimeout(expiryTimer); setFriendCode();
      document.removeEventListener('visibilitychange', visibility);
      state = undefined;
      panel.textContent = '';
    },
  };
}
