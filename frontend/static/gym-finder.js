import { escapeHTML as esc, plural } from './format.js';
import { icon } from './icons.js';
import { mountSocialMap } from './social-map.js';
import { distanceMetres, findNearbyGyms } from './gym-search.js';

const pageSize = 12;
const regions = new Intl.DisplayNames(['ru'], { type: 'region' });
const normalized = text => String(text || '').toLocaleLowerCase('ru').replaceAll('ё', 'е')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[-‐‑–]/g, ' ').trim();

export function cityMatches(cities, input) {
  const query = normalized(input);
  if (query.length < 2) return [];
  const matches = [];
  for (const [index, [name, other]] of cities.entries()) {
    const words = [normalized(name), normalized(other)];
    const rank = words.includes(query) ? 0 : words.some(word => word.startsWith(query)) ? 1 : 2;
    if (rank !== 2 || words.some(word => word.includes(query))) matches.push({ index, rank });
  }
  return matches.sort((a, b) => a.rank - b.rank).slice(0, 5).map(match => match.index);
}

export function shownGyms(catalog, nearby, area, query) {
  const unique = new Map(catalog.map(gym => [gym.id, gym]));
  for (const gym of nearby) {
    const stored = unique.get(gym.id);
    unique.set(gym.id, { ...stored, ...gym, city: gym.city || stored?.city, country: gym.country || stored?.country });
  }
  const needle = normalized(query);
  const items = [...unique.values()].filter(gym =>
    !needle || [gym.name, gym.city, gym.country, gym.address].some(value => normalized(value).includes(needle)));
  if (!area || needle) return items;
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
  return response.json();
}

export function mountGymFinder(outlet, { openDialog, closeDialog, dialogHeader, getState, onSessionChanged }) {
  const element = document.createElement('section');
  element.className = 'gym-finder';
  element.innerHTML = `<header class="page-heading"><div><h1>Карта залов и друзей</h1><p class="subtitle">Найдите зал, пригласите друга и договоритесь о тренировке.</p></div></header>
    <div class="period-switch gym-switch" role="group" aria-label="Слой карты"><button type="button" data-layer="gyms" aria-pressed="true">Спортзалы</button><button type="button" data-layer="friends" aria-pressed="false">Друзья</button></div>
    <div class="gym-searchbar"><label for="gym-query">Город или название зала</label>
      <div class="gym-searchline"><input id="gym-query" type="search" autocomplete="off" maxlength="120" placeholder="Москва, World Class" aria-controls="gym-cities gym-results">
      <button type="button" class="button outline" data-world>Весь мир</button></div>
      <div id="gym-cities" class="gym-cities"></div></div>
    <div class="gym-layout"><div class="gym-map-column"><div class="gym-canvas" id="gym-canvas"></div>
      <div class="gym-area-bar"><button type="button" class="button primary" data-nearby disabled>Найти залы здесь</button>
      <p class="small-print" data-area-hint>Выберите город или приблизьте карту до района.</p></div>
      <p data-live-status role="status" class="gym-status"></p></div>
      <section class="gym-directory" aria-labelledby="gym-results-title"><div class="gym-results-heading"><h2 id="gym-results-title">Залы на карте</h2><span data-gym-count aria-live="polite"></span></div>
      <div id="gym-results"></div></section><section class="gym-directory gym-social" hidden aria-label="Друзья на карте"></section></div>
    <p class="gym-credit">Данные залов · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© участники OpenStreetMap</a>. <a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">Города — Natural Earth</a>.</p>`;
  outlet.replaceWith(element);
  const one = selector => element.querySelector(selector);
  const input = one('#gym-query'), canvas = one('.gym-canvas'), nearbyButton = one('[data-nearby]');
  const lifetime = new AbortController();
  let map, initialView, desiredView, pending, selected, area, catalog = [], nearby = [], cities = [], matches = [];
  let layer = 'gyms', friendPins = [], meetingPoint;
  const social = mountSocialMap(one('.gym-social'), {
    getState, onSessionChanged, chooseGym: () => { switchLayer('gyms'); input.focus(); },
    pinsChanged: pins => {
      if (JSON.stringify(friendPins) !== JSON.stringify(pins)) {
        friendPins = pins;
        if (layer === 'friends') {
          if (selected && !pins.some(pin => pin.id === selected)) {
            selected = meetingPoint = undefined;
            if (map && initialView) map.flyTo(initialView.lat, initialView.lon, initialView.zoom);
          }
          paintPins();
        }
      }
    },
    focusPoint(point) {
      meetingPoint = point.kind === 'meeting' && !friendPins.some(pin => pin.id === point.id) ? point : null;
      selected = point.id;
      paintPins(); moveTo(point.lat, point.lon, point.kind === 'friend' ? 10 : 12); map?.select(point.id);
      canvas.focus({ preventScroll: true }); canvas.scrollIntoView({ block: 'nearest' });
    },
  });
  let searchCentre;
  let limit = pageSize, loading = true, catalogFailed = false, citiesFailed = false;
  const notice = message => { one('[data-live-status]').textContent = message; };

  function switchLayer(next) {
    if (layer === next) return;
    cancelSearch();
    if (layer === 'friends') desiredView = undefined;
    layer = next;
    const friends = next === 'friends';
    map?.setPrivateView(friends);
    selected = undefined; meetingPoint = undefined;
    element.querySelectorAll('[data-layer]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.layer === next)));
    one('.gym-directory:not(.gym-social)').hidden = friends;
    one('.gym-social').hidden = !friends;
    one('.gym-area-bar').hidden = friends;
    one('.gym-searchbar').hidden = friends;
    if (friends) social.activate(); else social.deactivate();
    paintPins();
  }
  function paintPins() {
    map?.setGyms(layer === 'friends' ? [...friendPins, ...(meetingPoint ? [meetingPoint] : [])] : matches);
    map?.select(selected ?? null);
  }
  function updateNearby() {
    const close = map && map.getView().zoom >= 11;
    nearbyButton.disabled = !close || Boolean(pending);
    one('[data-area-hint]').textContent = close ? 'Радиус 3 км. Центр карты будет отправлен в VK Maps (Overpass).'
      : 'Выберите город или приблизьте карту до района.';
  }

  function draw() {
    const query = input.value.trim();
    const suggestions = cityMatches(cities, query);
    one('#gym-cities').innerHTML = suggestions.map(index => {
      const [name, , code] = cities[index];
      return `<button type="button" data-city-index="${index}">${icon('pin')}${esc(name)}${code ? ' · ' + esc(regions.of(code)) : ''}</button>`;
    }).join('');
    matches = shownGyms(catalog, nearby, area, query);
    one('#gym-results-title').textContent = query ? 'Найденные залы' : area?.label || 'Залы на карте';
    one('[data-gym-count]').textContent = loading && !matches.length ? '' : countLabel(matches.length);
    const cards = matches.slice(0, limit).map(gym => {
      const where = locationLabel(gym) || gym.address;
      const sub = [where, Number.isFinite(gym.metres) && distanceLabel(gym.metres)].filter(Boolean).join(' · ');
      return `<li><button type="button" data-venue-id="${esc(gym.id)}"><span><strong>${esc(gym.name)}</strong>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('arrow')}</button></li>`;
    }).join('');
    const empty = loading ? 'Открываем каталог…' : (area && !query ? 'В подборке для этого района пока пусто. Нажмите «Найти залы здесь» для поиска по карте.' : 'Совпадений в каталоге нет. Выберите другой город или найдите залы в районе на карте.');
    one('#gym-results').innerHTML = (catalogFailed || citiesFailed ? `<p role="status">${catalogFailed ? 'Не удалось загрузить каталог залов.' : 'Не удалось загрузить справочник городов.'}</p><button class="button outline" data-retry-local>Повторить загрузку</button>` : '') +
      (cards ? `<ul class="gym-list">${cards}</ul>` : `<p class="gym-empty">${empty}</p>`) +
      (matches.length > limit ? '<button type="button" class="text-link gym-more" data-more>Показать ещё</button>' : '');
    paintPins();
    updateNearby();
  }

  function cancelSearch() {
    pending?.abort();
    pending = searchCentre = undefined;
    notice('');
  }
  async function loadLocal() {
    loading = true; catalogFailed = citiesFailed = false;
    draw();
    const signal = lifetime.signal;
    const [venues, places] = await Promise.allSettled([localData('/gyms-world.json', signal), localData('/gym-cities.json', signal)]);
    if (signal.aborted) return;
    if (venues.status === 'fulfilled') catalog = venues.value; else catalogFailed = true;
    if (places.status === 'fulfilled') { cities = places.value; map?.setCities(cities); } else citiesFailed = true;
    loading = false;
    draw();
  }
  function moveTo(lat, lon, zoom) {
    desiredView = { lat, lon, zoom };
    map?.flyTo(lat, lon, zoom);
  }
  function showVenue(id, trigger) {
    if (layer === 'friends') {
      const pin = friendPins.find(item => item.id === id) || meetingPoint;
      if (pin) {
        map?.select(pin.id);
        openDialog(dialogHeader(pin.name, pin.kind === 'friend' ? 'Отметка друга' : 'Место встречи'), canvas);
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
      nearby = found; selected = undefined; limit = pageSize; input.value = '';
      area = { ...centre, radius: 3000, label: 'В радиусе 3 км' };
      draw();
      notice(found.length ? 'Поиск по OpenStreetMap завершён.' : 'В этом районе OpenStreetMap не вернул залов.');
    } catch (error) {
      if (!request.signal.aborted) notice(error.message);
    } finally {
      if (pending === request) { pending = searchCentre = undefined; updateNearby(); }
    }
  }

  element.addEventListener('input', event => {
    if (event.target !== input) return;
    cancelSearch(); limit = pageSize; selected = undefined; draw();
  });
  element.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-layer')) switchLayer(button.dataset.layer);
    else if (button.hasAttribute('data-city-index')) {
      const [name, , , lat, lon] = cities[Number(button.dataset.cityIndex)];
      cancelSearch(); input.value = ''; limit = pageSize; selected = undefined;
      area = { lat, lon, radius: 25000, label: name + ' · до 25 км' };
      moveTo(lat, lon, 12); draw(); nearbyButton.focus({ preventScroll: true });
    } else if (button.hasAttribute('data-world')) {
      cancelSearch(); input.value = ''; selected = area = desiredView = undefined; limit = pageSize; nearby = [];
      if (map) map.flyTo(initialView.lat, initialView.lon, initialView.zoom);
      draw(); input.focus({ preventScroll: true });
    } else if (button.hasAttribute('data-more')) {
      const firstNew = limit;
      limit += pageSize; draw(); element.querySelectorAll('[data-venue-id]')[firstNew]?.focus();
    } else if (button.hasAttribute('data-venue-id')) showVenue(button.dataset.venueId, button);
    else if (button.hasAttribute('data-nearby')) void loadNearby();
    else if (button.hasAttribute('data-retry-local')) void loadLocal();
  });
  async function startMap() {
    try {
      const { createGymMap } = await import('./gym-map.js');
      if (lifetime.signal.aborted) return;
      const instance = await createGymMap(canvas, { onSelect: id => showVenue(id), onMove(view) {
        if (pending && searchCentre && distanceMetres(view, searchCentre) > 500) {
          cancelSearch(); notice('Центр карты изменился. Можно повторить поиск в новом районе.');
        }
        updateNearby();
      } });
      if (lifetime.signal.aborted) { instance.destroy(); return; }
      map = instance;
      initialView = map.getView();
      map.setCities(cities);
      map.setPrivateView(layer === 'friends');
      if (desiredView && layer === 'gyms') map.flyTo(desiredView.lat, desiredView.lon, desiredView.zoom);
      draw();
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
  void startMap(); void loadLocal();
  return { element,
    meet() {
      const gym = matches.find(item => item.id === selected);
      if (!gym) return;
      closeDialog(); social.pick(gym); switchLayer('friends');
      one('[data-layer="friends"]').focus({ preventScroll: true });
    },
    destroy() { lifetime.abort(); pending?.abort(); social.destroy(); map?.destroy(); },
  };
}
