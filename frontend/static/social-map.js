import { request } from './api.js';
import { escapeHTML as esc } from './format.js';
import { distanceMetres } from './gym-search.js';

const fresh = presence => presence && Date.parse(presence.expiresAt) > Date.now();
const time = value => new Date(value).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
const dateTime = value => new Date(value).toLocaleString('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const statusName = { pending: 'Ждём ответа', accepted: 'Встреча подтверждена', declined: 'Предложение отклонено', cancelled: 'Встреча отменена' };

export function socialMarkers(state) {
  return (state?.friends || []).filter(friend => fresh(friend.presence)).map(friend => ({
    id: 'friend:' + friend.id, kind: 'friend', name: friend.name || 'Друг', lat: friend.presence.lat, lon: friend.presence.lon,
  }));
}
export function meetingMarkers(state, now = Date.now()) {
  const venues = new Map();
  for (const invite of state?.invitations || []) {
    if (!['pending','accepted'].includes(invite.status) || !(Date.parse(invite.startsAt) > now)) continue;
    const id = 'meeting:' + invite.place.id;
    venues.set(id, { ...invite.place, id, kind: 'meeting' });
  }
  return [...venues.values()];
}
export function inviteActions(invite, now = Date.now()) {
  if (!(Date.parse(invite.startsAt) > now)) return [];
  if (invite.status === 'accepted') return invite.incoming ? [['declineInvite','Не смогу прийти']] : [['cancelInvite','Отменить приглашение']];
  if (invite.status !== 'pending') return [];
  return invite.incoming ? [['acceptInvite','Принять'], ['declineInvite','Отклонить']] : [['cancelInvite','Отменить приглашение']];
}
function locate() {
  if (!navigator.geolocation || !window.isSecureContext) return Promise.reject(new Error('Для геопозиции откройте Ритм по HTTPS или отметьтесь в зале.'));
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(
    ({ coords }) => resolve({ lat: +coords.latitude.toFixed(3), lon: +coords.longitude.toFixed(3) }),
    error => reject(new Error(error.code === 1 ? 'Доступ к геопозиции закрыт. Можно выбрать зал вручную.' : 'Не удалось определить положение. Попробуйте ещё раз или выберите зал.')),
    { enableHighAccuracy: false, timeout: 8000, maximumAge: 10000 }));
}

export function mountSocialMap(panel, { getState, pinsChanged, chooseGym, focusPoint, onSessionChanged }) {
  const identity = getState().identity;
  const signedIn = identity === 'account' || identity === 'telegram';
  let active = false, disposed = false, state, selectedGym, chosenFriend, code, timer, expiryTimer;
  let revision = 0, gpsEpoch = 0, broadcasting = false, locating = false, reading = false, writing = false;
  const one = selector => panel.querySelector(selector);
  const writeText = (selector, text) => { const el = one(selector); if (el) el.textContent = text; };
  const safe = () => !disposed && active;
  const message = text => writeText('[data-social-message]', text);
  const publicPlace = gym => ({ id: gym.id, name: gym.name, lat: gym.lat, lon: gym.lon });
  panel.innerHTML = signedIn ? `<h2>Друзья на карте</h2>
    <div data-invitations></div>
    <section><h3>Мои друзья</h3><div data-friends></div>
    <button type="button" class="text-link" data-social="code">Создать код дружбы</button><output data-code></output>
    <form data-social-form="redeem"><label>Код от друга<input name="code" maxlength="160" autocomplete="off" required></label><button class="button outline">Добавить друга</button></form></section>
    <section><h3>Совместная тренировка</h3><p data-place>Выберите на карте зал для встречи.</p>
    <button type="button" class="text-link" data-social="choose">Выбрать зал</button>
    <div data-at-gym hidden><button type="button" class="button outline" data-social="checkin">Я в этом зале · на 1 час</button>
    <form data-social-form="invite"><label>Кого пригласить<select name="friend" required></select></label>
    <label>Когда · местное время<input type="datetime-local" name="when" required></label>
    <button class="button primary">Пригласить на тренировку</button></form></div>
    </section>
    <section><h3>Моя отметка</h3>
    <p class="gym-social-status" data-visibility>Загружаем видимость…</p>
    <p>Вашу отметку видят только подтверждённые друзья. Геопозиция обновляется, пока открыта эта вкладка.</p>
    <div class="gym-social-actions"><button type="button" class="button outline" data-social="startLive">Делиться на 15 минут</button><button type="button" class="button outline" data-social="hide" hidden>Скрыться с карты</button></div>
    </section>
    <p role="status" data-social-message></p><button type="button" class="text-link" data-social="refresh">Обновить</button>` :
    `<h2>Друзья на карте</h2><p>Войдите, чтобы добавить друга по коду, отметить зал и договориться о тренировке.</p>
    <button type="button" class="button primary" data-action="account-login">Войти</button>`;

  function paint() {
    if (!active || !signedIn) return;
    const friends = state?.friends || [], presence = fresh(state?.presence) ? state.presence : null;
    const sharing = presence?.kind === 'live';
    if (!sharing) broadcasting = false;
    one('[data-social="startLive"]').disabled = writing || locating;
    one('[data-social="startLive"]').hidden = Boolean(sharing && broadcasting);
    one('[data-social="startLive"]').textContent = sharing ? 'Продолжить обновление точки' : 'Делиться на 15 минут';
    one('[data-social="hide"]').hidden = !presence && !locating;
    one('[data-social="hide"]').disabled = writing;
    writeText('[data-visibility]', locating ? 'Определяем ваше положение…' : presence ?
      (sharing ? (broadcasting ? 'Геопозиция видна друзьям' : 'Обновление на паузе · видна последняя точка') : 'В зале «' + presence.place.name + '»') + ' до ' + time(presence.expiresAt) :
      state ? 'Вы скрыты с карты' : 'Проверяем состояние карты…');
    if (code && Date.parse(code.expiresAt) <= Date.now()) code = undefined;
    writeText('[data-code]', code ? code.value + ' · до ' + time(code.expiresAt) : '');
    if (selectedGym) writeText('[data-place]', selectedGym.name);
    one('[data-at-gym]').hidden = !selectedGym;
    const list = friends.map(friend => {
      const current = fresh(friend.presence) ? friend.presence : null;
      const where = current?.kind === 'gym' ? current.place.name : current ? 'Геопозиция · ' + time(current.updatedAt || current.expiresAt) : 'Нет открытой отметки';
      return `<li><strong>${esc(friend.name || 'Друг')}</strong><small>${esc(where)}</small><div>
        ${current ? `<button class="text-link" data-social="point" data-id="${esc(friend.id)}">На карте</button>` : ''}
        <button class="text-link" data-social="plan" data-id="${esc(friend.id)}">Позвать в зал</button>
        <button class="text-link" data-social="remove" data-id="${esc(friend.id)}">Удалить из друзей</button></div></li>`;
    }).join('');
    replace('[data-friends]', list ? '<ul>' + list + '</ul>' : '<p>Обменяйтесь одноразовым кодом, чтобы добавить первого друга.</p>');
    const select = one('select[name=friend]'), previous = chosenFriend || select.value;
    replace('select[name=friend]', friends.map(f => `<option value="${esc(f.id)}">${esc(f.name || 'Друг')}</option>`).join(''));
    if (friends.some(friend => friend.id === previous)) select.value = previous;
    one('[data-social-form=invite]').hidden = !friends.length;
    const invitations = (state?.invitations || []).map(invite => {
      const name = friends.find(friend => friend.id === invite.friendId)?.name || 'Друг';
      const actions = inviteActions(invite);
      const friend = friends.find(item => item.id === invite.friendId);
      const visible = invite.status === 'accepted' && fresh(friend?.presence);
      const km = visible ? (distanceMetres(friend.presence, invite.place) / 1000).toLocaleString('ru', { maximumFractionDigits: 1 }) : '';
      const proximity = visible ? `<small>От отметки друга до зала · ${esc(km)} км по прямой</small>` : '';
      return `<li><strong>${esc(invite.place.name)}</strong><small>${esc(invite.incoming ? name + ' приглашает' : 'Вы пригласили: ' + name)} · ${esc(dateTime(invite.startsAt))}</small><span>${esc(statusName[invite.status] || '')}</span>${proximity}<div>
        <button class="text-link" data-social="meeting" data-id="${esc(invite.id)}">Место встречи</button>
        ${actions.map(([key,label]) => `<button class="text-link" data-social="${key}" data-id="${esc(invite.id)}">${label}</button>`).join('')}</div></li>`;
    }).join('');
    replace('[data-invitations]', invitations ? '<h3>Приглашения</h3><ul>' + invitations + '</ul>' : '');
    pinsChanged([...socialMarkers(state), ...meetingMarkers(state)]);
    clearTimeout(expiryTimer);
    const deadlines = [state?.presence?.expiresAt, code?.expiresAt, ...friends.map(friend => friend.presence?.expiresAt),
      ...(state?.invitations || []).map(invite => invite.startsAt)]
      .map(value => Date.parse(value)).filter(value => value > Date.now());
    if (deadlines.length) expiryTimer = setTimeout(paint, Math.max(1, Math.min(...deadlines) - Date.now() + 1));
  }
  function replace(selector, html) {
    const node = one(selector);
    if (node.dataset.markup === html) return;
    node.innerHTML = html; node.dataset.markup = html;
  }
  function handleError(error) {
    if (disposed || error.code === 'stale_session') return;
    if (error.status === 401 || error.code === 'session_changed' || error.code === 'social_account_required') {
      pauseGPS(); code = state = undefined; pinsChanged([]); onSessionChanged(); return;
    }
    message(error.message);
  }
  async function refresh() {
    if (!safe() || document.hidden || !signedIn || writing || reading) return;
    const read = {}; reading = read;
    const version = revision;
    try {
      const next = await request('/api/social');
      if (safe() && version === revision) { state = next; paint(); }
    } catch (error) {
      if (safe() && version === revision) {
        if (state) { state = { ...state, friends: [], invitations: [] }; paint(); }
        handleError(error);
      }
    } finally { if (reading === read) reading = false; }
  }
  async function command(action, success) {
    if (disposed || writing || !active) return false;
    const version = ++revision;
    writing = true;
    try {
      const next = await request('/api/social', action);
      if (disposed || version !== revision) return false;
      state = next;
      if (next.code) code = { value: next.code, expiresAt: next.codeExpiresAt };
      if (safe()) { message(success); paint(); }
      return true;
    } catch (error) { if (safe() && version === revision) handleError(error); return false; }
    finally {
      writing = false;
      if (safe()) { paint(); if (revision !== version) void refresh(); }
    }
  }
  async function sendLocation(start) {
    if (!safe() || locating || writing || document.hidden) return;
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

  panel.addEventListener('click', async event => {
    const button = event.target.closest('[data-social]');
    if (!button || !safe()) return;
    const action = button.dataset.social, id = button.dataset.id;
    if (action === 'choose') chooseGym();
    if (action === 'plan') {
      chosenFriend = id;
      if (!selectedGym) { chooseGym(); return; }
      paint(); one('[name=when]').focus();
    }
    if (action === 'refresh') { message(''); await refresh(); }
    if (action === 'code') await command({type:'createCode'}, 'Передайте код только тому, кого хотите добавить.');
    if (action === 'startLive') await sendLocation(true);
    if (action === 'hide') { pauseGPS(); await command({type:'stopSharing'}, 'Вы скрыты с карты.'); }
    if (action === 'checkin' && selectedGym) {
      pauseGPS(); await command({type:'shareGym', place:publicPlace(selectedGym), minutes:60}, 'Друзья видят вашу отметку в зале.');
    }
    if (action === 'point') {
      const marker = socialMarkers(state).find(item => item.id === 'friend:' + id);
      if (marker) focusPoint(marker);
    }
    if (action === 'meeting') {
      const invite = state?.invitations.find(item => item.id === id);
      if (invite) focusPoint({ ...invite.place, id: 'meeting:' + invite.place.id, kind: 'meeting' });
    }
    if (action === 'remove' && window.confirm('Удалить друга и закрыть ему доступ к вашей отметке?')) {
      await command({type:'removeFriend',friendId:id}, 'Друг удалён.');
    }
    if (['acceptInvite','declineInvite','cancelInvite'].includes(action)) {
      await command({type:action,invitationId:id}, 'Статус приглашения обновлён.');
    }
  });
  panel.addEventListener('change', event => {
    if (event.target.name === 'friend') chosenFriend = event.target.value;
  });
  panel.addEventListener('submit', async event => {
    const form = event.target.closest('[data-social-form]');
    if (!form) return;
    event.preventDefault();
    const data = new FormData(form);
    if (form.dataset.socialForm === 'redeem') {
      if (await command({type:'redeemCode',code:String(data.get('code')).trim()}, 'Теперь вы друзья.')) form.reset();
    } else if (selectedGym) {
      const start = new Date(data.get('when'));
      if (!(start > new Date())) { message('Выберите будущее время встречи.'); return; }
      if (await command({type:'invite',friendId:data.get('friend'),place:publicPlace(selectedGym),startsAt:start.toISOString()}, 'Приглашение отправлено внутри Ритма.')) form.reset();
    }
  });
  const visibility = () => {
    if (document.hidden) pauseGPS();
    else if (active) { paint(); void refresh(); }
  };
  document.addEventListener('visibilitychange', visibility);
  return {
    activate() {
      if (active) return;
      active = true;
      if (signedIn) {
        paint(); void refresh();
        timer = setInterval(() => {
          if (document.hidden) return;
          paint(); if (broadcasting) void sendLocation(false); else void refresh();
        }, 15000);
      }
    },
    deactivate() {
      active = false; revision++; reading = false; pauseGPS(); clearInterval(timer); clearTimeout(expiryTimer); code = state = undefined; pinsChanged([]);
    },
    pick(gym) { selectedGym = gym; paint(); },
    destroy() {
      disposed = true; active = false; pauseGPS(); clearInterval(timer); clearTimeout(expiryTimer);
      document.removeEventListener('visibilitychange', visibility);
    },
  };
}
