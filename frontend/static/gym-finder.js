import { escapeHTML as esc, plural } from './format.js';
import { icon } from './icons.js';
import { mountSocialMap } from './social-map.js';
import { mountFriendsAtPlace } from './gym-friends-at-place.js';
import { distanceMetres, findNearbyGyms } from './gym-search.js';

const pageSize = 12;
const regions = new Intl.DisplayNames(['ru'], { type: 'region' });
const normalized = text => String(text || '').toLocaleLowerCase('ru').replaceAll('ё', 'е')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-‐‑–]/g, ' ').trim();

const cityKey = text => normalized(text).replace(/[\s.ʼ’'‒—―−]+/g, '');
const russianLetters = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function cityRank(word, query) {
  if (word === query) return 0;
  if (word.startsWith(query)) return 1;
  return word.includes(query) ? 2 : Infinity;
}

export function cityMatches(cities, input) {
  const query = cityKey(input);
  if (query.length < 2) return [];
  const latin = /^[a-z]+$/.test(query);
  const matches = [];
  for (const [index, [name, other, country]] of cities.entries()) {
    const otherKey = cityKey(other);
    const direct = Math.min(cityRank(cityKey(name), query), cityRank(otherKey, query));
    let alias = Infinity;
    if (latin && direct > 0) {
      if (country === 'RU') {
        const transliteration = name.toLowerCase().replace(/[а-яё]/g, letter => russianLetters[letter]);
        alias = cityRank(cityKey(transliteration), query);
      }
      if (/^st\.?[\s-]/i.test(other)) alias = Math.min(alias, cityRank('saint' + otherKey.slice(2), query));
      if (/^saint[\s-]/i.test(other)) alias = Math.min(alias, cityRank('st' + otherKey.slice(5), query));
    }
    const rank = Math.min(direct, alias);
    if (Number.isFinite(rank)) matches.push({ index, rank, derived: alias < direct });
  }
  return matches.sort((a, b) => a.rank - b.rank || a.derived - b.derived).slice(0, 5).map(match => match.index);
}

export function shownGyms(catalog, nearby, area, query) {
  const unique = new Map(catalog.map(gym => [gym.id, gym]));
  for (const gym of nearby) {
    const stored = unique.get(gym.id);
    unique.set(gym.id, { ...stored, ...gym, city: gym.city || stored?.city, country: gym.country || stored?.country });
  }
  const needle = normalized(query);
  const words = needle.match(/[\p{L}\p{N}]+/gu) || [needle];
  const items = [...unique.values()].filter(gym => {
    if (!needle) return true;
    const text = normalized([gym.name, gym.address, gym.city, gym.country].join(' '));
    return words.every(word => text.includes(word));
  });
  if (!area) return items;
  return items.map(gym => ({ ...gym, metres: distanceMetres(area, gym) }))
    .filter(gym => gym.metres <= area.radius).sort((a, b) => a.metres - b.metres);
}

const locationLabel = gym => [gym.city, gym.country].filter(Boolean).join(', ');
const countLabel = n => n + ' ' + plural(n, ['зал', 'зала', 'залов']);
const distanceLabel = metres => metres < 1000 ? Math.round(metres) + ' м'
  : (metres / 1000).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' км';

async function localData(path, signal) {
  const response = await fetch(path, { credentials: 'omit', signal });
  if (!response.ok) throw new Error('catalog');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('catalog');
  return rows;
}

export function isMeetingsHash(hash) {
  const prefix = '#gyms?';
  return hash.startsWith(prefix) && new URLSearchParams(hash.slice(prefix.length)).get('view') === 'meetings';
}

export function mountGymFinder(outlet, { openDialog, closeDialog, dialogHeader, saveFile, getState, onSessionChanged, onChooseGyms }) {
  const element = document.createElement('section');
  element.className = 'gym-finder';
  element.innerHTML = `<header class="page-heading"><div><h1>Карта залов и друзей</h1><p class="subtitle">Найдите зал, пригласите друга и договоритесь о тренировке.</p></div>
    <a class="button outline gym-meetings-link" href="#gyms?view=meetings">${icon('calendar')}Мои встречи</a></header>
    <div class="period-switch gym-switch" role="group" aria-label="Слой карты"><button type="button" data-layer="gyms" aria-pressed="true">Спортзалы</button><button type="button" data-layer="friends" aria-pressed="false">Друзья</button></div>
    <div class="gym-searchbar"><label for="gym-query">Город, название зала или адрес</label>
      <div class="gym-searchline"><input id="gym-query" type="search" autocomplete="off" maxlength="120" placeholder="Москва, World Class" aria-controls="gym-cities gym-results" aria-describedby="gym-search-scope">
      <button type="button" class="button outline" data-world>Весь мир</button></div>
      <small id="gym-search-scope" class="small-print"></small>
      <div id="gym-cities" class="gym-cities" role="group" aria-label="Перейти к городу"></div></div>
    <div class="gym-layout"><div class="gym-map-column"><div class="gym-canvas" id="gym-canvas"></div>
      <section id="gym-friends-at-place" data-gym-friends aria-labelledby="gym-friends-place-name" hidden>
        <header><div><h3 id="gym-friends-place-name"></h3><p></p></div>
        <button type="button" data-close-gym-friends aria-label="Закрыть список">${icon('close')}</button></header>
        <ul></ul>
      </section>
      <div class="gym-area-bar"><button type="button" class="button primary" data-nearby disabled>Найти залы здесь</button>
      <p class="small-print" data-area-hint>Выберите город или приблизьте карту до района.</p></div>
      <p data-live-status role="status" class="gym-status"></p></div>
      <section class="gym-directory" aria-labelledby="gym-results-title"><div class="gym-results-heading"><h2 id="gym-results-title">Залы на карте</h2><span data-gym-count aria-live="polite"></span></div>
      <div data-local-recovery hidden><p role="status"></p><button type="button" class="button outline" data-retry-local>Повторить загрузку</button></div>
      <div id="gym-results"></div></section><section class="gym-directory gym-social" hidden aria-label="Друзья на карте"></section></div>
    <p class="gym-credit">Данные залов · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© участники OpenStreetMap</a>. <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">Города — Natural Earth</a>.</p>`;
  outlet.replaceWith(element);
  const one = selector => element.querySelector(selector);
  const input = one('#gym-query'), canvas = one('.gym-canvas'), nearbyButton = one('[data-nearby]');
  const meetingsLink = one('.gym-meetings-link');
  const lifetime = new AbortController();
  const catalog = { path: '/gyms-world.json', label: 'каталог залов', state: 'idle', rows: [] };
  const cities = { path: '/gym-cities.json', label: 'справочник городов', state: 'idle', rows: [] };
  let map, initialView, desiredView, pending, selected, area, nearby = [], matches = [];
  let layer = 'gyms', friendPins = [];
  const friendGroup = mountFriendsAtPlace(one('[data-gym-friends]'), {
    canvas,
    onChange(placeId) {
      map?.setOpenFriendGroup(placeId);
      if (!placeId || !map || map.getView().zoom >= 12) return;
      const member = friendPins.find(pin => pin.kind === 'friend' && pin.placeId === placeId);
      if (member) moveTo(member.lat, member.lon, 12);
    },
    chooseFriend: id => showVenue(id),
    inviteFriend: (id, placeId) => social.planAtCheckin(id.slice('friend:'.length), placeId),
  });
  const social = mountSocialMap(one('.gym-social'), {
    getState, saveFile, onSessionChanged, chooseGym: () => { chooseGyms(); input.focus(); },
    pinsChanged: pins => {
      if (JSON.stringify(friendPins) !== JSON.stringify(pins)) {
        friendPins = pins;
        if (layer === 'friends') {
          if (selected && !pins.some(pin => pin.id === selected)) {
            selected = desiredView = undefined;
            if (map && initialView) map.flyTo(initialView.lat, initialView.lon, initialView.zoom);
          }
          paintPins();
          friendGroup.update(pins);
        }
      }
    },
    focusPoint(point) {
      friendGroup.close();
      selected = point.id;
      moveTo(point.lat, point.lon, point.kind === 'friend' ? 10 : 12); map?.select(point.id);
      canvas.focus({ preventScroll: true }); canvas.scrollIntoView({ block: 'nearest' });
    },
  });
  let searchCentre;
  let limit = pageSize;
  const notice = message => { one('[data-live-status]').textContent = message; };

  function switchLayer(next) {
    if (layer === next) return;
    friendGroup.close();
    cancelSearch();
    if (layer === 'friends') desiredView = undefined;
    layer = next;
    const friends = next === 'friends';
    if (friends) map?.setPrivateView(true);
    selected = undefined;
    one('[data-venue-id][aria-current]')?.removeAttribute('aria-current');
    element.querySelectorAll('[data-layer]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.layer === next)));
    one('.gym-directory:not(.gym-social)').hidden = friends;
    one('.gym-social').hidden = !friends;
    one('.gym-area-bar').hidden = friends;
    one('.gym-searchbar').hidden = friends;
    if (!friends) meetingsLink.removeAttribute('aria-current');
    if (friends) social.activate(); else social.deactivate();
    paintPins();
    // Drop private pins before the map restores its public viewport and street tiles.
    if (!friends) map?.setPrivateView(false);
  }
  function chooseGyms() {
    switchLayer('gyms');
    onChooseGyms?.();
  }
  function openMeetings() {
    meetingsLink.setAttribute('aria-current', 'location');
    social.openMeetings();
  }
  function paintPins() {
    map?.setGyms(layer === 'friends' ? friendPins : matches);
    map?.select(selected ?? null);
  }
  function updateNearby() {
    const close = map && map.getView().zoom >= 11;
    nearbyButton.disabled = !close || Boolean(pending);
    one('[data-area-hint]').textContent = close ? 'Радиус 3 км. Центр карты будет отправлен в VK Maps (Overpass).'
      : 'Выберите город или приблизьте карту до района.';
  }

  function drawCities() {
    const suggestions = cityMatches(cities.rows, input.value);
    one('#gym-cities').innerHTML = suggestions.map(index => {
      const [name, , code] = cities.rows[index];
      return `<button type="button" data-city-index="${index}">${icon('pin')}${esc(name)}${code ? ' · ' + esc(regions.of(code)) : ''}</button>`;
    }).join('');
  }
  function drawResults() {
    const query = input.value.trim();
    matches = shownGyms(catalog.rows, nearby, area, query);
    one('#gym-search-scope').textContent = area ? 'Область поиска залов · ' + area.label : 'Поиск залов по всему миру';
    one('#gym-results-title').textContent = area?.label || (query ? 'Найденные залы' : 'Залы на карте');
    one('[data-gym-count]').textContent = catalog.state !== 'ready' && !matches.length ? '' : countLabel(matches.length);
    const cards = matches.slice(0, limit).map(gym => {
      const sub = [locationLabel(gym), gym.address, Number.isFinite(gym.metres) && distanceLabel(gym.metres)].filter(Boolean).join(' · ');
      return `<li><button type="button" data-venue-id="${esc(gym.id)}"${gym.id === selected ? ' aria-current="location"' : ''}><span><strong>${esc(gym.name)}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('arrow')}</button></li>`;
    }).join('');
    let empty = 'Совпадений в каталоге нет. Выберите другой город или найдите залы в районе на карте.';
    if (catalog.state === 'loading') empty = 'Открываем каталог…';
    else if (catalog.state === 'failed') empty = '';
    else if (area) empty = query ? 'В выбранной области совпадений нет. Измените запрос или выберите «Весь мир».'
      : 'В подборке для этого района пока пусто. Нажмите «Найти залы здесь» для поиска по карте.';
    one('#gym-results').innerHTML = (cards ? `<ul class="gym-list">${cards}</ul>` : empty && `<p class="gym-empty">${empty}</p>`) +
      (matches.length > limit ? '<button type="button" class="text-link gym-more" data-more>Показать ещё</button>' : '');
    if (layer === 'gyms') paintPins();
    updateNearby();
  }
  function draw() { drawCities(); drawResults(); }

  function cancelSearch() {
    pending?.abort();
    pending = searchCentre = undefined;
    notice('');
  }
  function drawRecovery() {
    const failed = [catalog, cities].filter(source => source.state === 'failed');
    const recovery = one('[data-local-recovery]');
    recovery.hidden = !failed.length;
    recovery.querySelector('p').textContent = failed.length ? 'Не удалось загрузить ' + failed.map(source => source.label).join(' и ') + '.' : '';
  }
  async function loadSource(source) {
    if (source.state === 'ready' || source.state === 'loading') return;
    source.state = 'loading';
    drawRecovery();
    if (source === catalog) drawResults();
    const signal = lifetime.signal;
    try {
      const rows = await localData(source.path, signal);
      if (signal.aborted) return;
      source.rows = rows;
      source.state = 'ready';
    } catch {
      if (signal.aborted) return;
      source.state = 'failed';
    }
    drawRecovery();
    if (source === catalog) drawResults();
    else if (source.state === 'ready') { map?.setCities(cities.rows); drawCities(); }
  }
  function loadLocal() { void loadSource(catalog); void loadSource(cities); }
  function moveTo(lat, lon, zoom) {
    desiredView = { lat, lon, zoom };
    map?.flyTo(lat, lon, zoom);
  }
  function showVenue(id, trigger) {
    if (layer === 'friends') {
      friendGroup.close();
      const pin = friendPins.find(item => item.id === id);
      if (pin) {
        selected = pin.id;
        map?.select(selected);
        social.focusPin(pin);
      }
      return;
    }
    const gym = matches.find(item => item.id === id);
    if (!gym) return;
    selected = gym.id;
    moveTo(gym.lat, gym.lon, 15);
    map?.select(gym.id);
    const destination = encodeURIComponent(gym.lat + ',' + gym.lon);
    const row = [...element.querySelectorAll('[data-venue-id]')].find(item => item.dataset.venueId === id);
    one('[data-venue-id][aria-current]')?.removeAttribute('aria-current');
    row?.setAttribute('aria-current', 'location');
    openDialog(`${dialogHeader(gym.name, locationLabel(gym))}
      ${gym.address ? `<p class="gym-detail-address">${icon('pin')}${esc(gym.address)}</p>` : ''}
      <p class="small-print">Координаты зала: ${gym.lat.toFixed(5)}, ${gym.lon.toFixed(5)}.</p>
      <p><a class="text-link" href="https://www.openstreetmap.org/${esc(gym.id)}" target="_blank" rel="noopener noreferrer">Карточка OpenStreetMap ${icon('arrow')}</a></p>
      <div class="dialog-actions"><button type="button" class="button outline" data-action="gym-meet">Встретиться здесь</button><button type="button" class="button outline" data-action="gym-workout">Записать силовую</button>
      <a class="button primary" href="https://www.google.com/maps/dir/?api=1&amp;destination=${destination}" target="_blank" rel="noopener noreferrer">Маршрут в Google Maps ${icon('arrow')}</a></div>`, trigger || row || canvas);
  }

  async function loadNearby() {
    if (!map || map.getView().zoom < 11 || pending) return;
    const centre = map.getView();
    const request = new AbortController();
    pending = request; searchCentre = centre;
    updateNearby();
    notice('Ищем залы в радиусе 3 км…');
    try {
      const found = await findNearbyGyms(centre, { signal: request.signal });
      if (request.signal.aborted) return;
      nearby = found; selected = undefined; limit = pageSize;
      area = { ...centre, radius: 3000, label: 'В радиусе 3 км' };
      draw();
      notice(found.length ? 'Поиск по OpenStreetMap завершён.' : 'В этом районе OpenStreetMap не вернул залов.');
    } catch (error) {
      if (!request.signal.aborted) notice(error.message);
    } finally {
      if (pending === request) { pending = searchCentre = undefined; updateNearby(); }
    }
  }

  meetingsLink.addEventListener('click', event => {
    if (!isMeetingsHash(location.hash) || event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openMeetings();
  });
  element.addEventListener('input', event => {
    if (event.target !== input) return;
    cancelSearch(); limit = pageSize; selected = undefined; draw();
  });
  element.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.layer === 'gyms') chooseGyms();
    else if (button.dataset.layer === 'friends') switchLayer('friends');
    else if (button.hasAttribute('data-city-index')) {
      const [name, , , lat, lon] = cities.rows[Number(button.dataset.cityIndex)];
      cancelSearch(); input.value = ''; limit = pageSize; selected = undefined;
      area = { lat, lon, radius: 25000, label: name + ' · до 25 км' };
      moveTo(lat, lon, 12); draw(); input.focus({ preventScroll: true });
    } else if (button.hasAttribute('data-world')) {
      cancelSearch(); input.value = ''; selected = area = desiredView = undefined; limit = pageSize; nearby = [];
      if (map) map.flyTo(initialView.lat, initialView.lon, initialView.zoom);
      draw(); input.focus({ preventScroll: true });
    } else if (button.hasAttribute('data-more')) {
      const firstNew = limit;
      limit += pageSize; draw(); element.querySelectorAll('[data-venue-id]')[firstNew]?.focus();
    } else if (button.hasAttribute('data-venue-id')) showVenue(button.dataset.venueId, button);
    else if (button.hasAttribute('data-nearby')) void loadNearby();
    else if (button.hasAttribute('data-retry-local')) {
      input.focus({ preventScroll: true });
      loadLocal();
    }
  });
  async function startMap() {
    try {
      const { createGymMap } = await import('./gym-map.js');
      if (lifetime.signal.aborted) return;
      const instance = await createGymMap(canvas, {
        onSelect: id => showVenue(id),
        onFriendGroup(placeId) {
          if (layer === 'friends') friendGroup.open(placeId, friendPins);
        },
        onMove(view) {
          if (pending && searchCentre && distanceMetres(view, searchCentre) > 500) {
            cancelSearch(); notice('Центр карты изменился. Можно повторить поиск в новом районе.');
          }
          updateNearby();
        },
      });
      if (lifetime.signal.aborted) { instance.destroy(); return; }
      map = instance;
      initialView = map.getView();
      map.setCities(cities.rows);
      map.setPrivateView(layer === 'friends');
      if (desiredView && (layer === 'gyms' || selected)) map.flyTo(desiredView.lat, desiredView.lon, desiredView.zoom);
      paintPins(); updateNearby();
    } catch {
      if (!lifetime.signal.aborted) {
        canvas.textContent = 'Не удалось открыть карту. Список залов и маршруты доступны ниже. ';
        const again = document.createElement('button');
        again.type = 'button'; again.className = 'text-link'; again.textContent = 'Повторить';
        again.onclick = () => { canvas.replaceChildren(); void startMap(); };
        canvas.append(again);
      }
    }
  }
  void startMap(); loadLocal();
  return { element,
    setLayer: switchLayer,
    openMeetings,
    meet() {
      const gym = matches.find(item => item.id === selected);
      if (!gym) return;
      closeDialog(); social.pick(gym); switchLayer('friends');
      const tab = one('[data-layer="friends"]');
      tab.focus({ preventScroll: true });
      void social.focusPlanner(tab);
    },
    destroy() { lifetime.abort(); pending?.abort(); friendGroup.close(); social.destroy(); map?.destroy(); },
  };
}
