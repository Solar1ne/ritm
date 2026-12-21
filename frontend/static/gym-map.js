import { escapeHTML as esc } from './format.js';
import { icon } from './icons.js';

const worldBounds = [[-59, -178], [79, 178]];
const streetZoom = 7;
const pinStyles = {
  gym: { icon: 'strength', single: '', group: 'залов', anchor: [21, 21], priority: 0 },
  friend: { icon: 'user', single: 'Друг на карте: ', group: 'друзей', anchor: [5, 37], placeAnchor: [39, 39], priority: 500 },
  meeting: { icon: 'calendar', single: 'Место встречи: ', group: 'встреч', anchor: [30, 12], priority: 300 },
};
const oceans = [
  { name: 'Тихий океан', at: [-12, -127] },
  { name: 'Атлантический океан', at: [22, -39] },
  { name: 'Индийский океан', at: [-26, 74] },
];

async function fetchWorld() {
  const response = await fetch('/map-assets/world-110m.geojson');
  if (!response.ok) throw new Error('Не удалось загрузить очертания стран.');
  return response.json();
}

// Immutable public geography is shared by map instances, including concurrent
// mounts. A failed transfer can be retried on the next visit.
let worldRequest;
function worldData() {
  if (!worldRequest) worldRequest = fetchWorld().catch(error => {
    worldRequest = undefined;
    throw error;
  });
  return worldRequest;
}

export function friendInitial(name) {
  return name?.[0]?.toUpperCase() || '';
}

export function friendInitialHtml(name) {
  const letter = friendInitial(name);
  if (!letter) return '';
  return `<span class="friend-initial" aria-hidden="true">${esc(letter)}</span>`;
}

export function markerFace(group) {
  const venues = group.gyms;
  const gym = venues[0];
  const clustered = venues.length > 1;
  const style = pinStyles[group.kind];
  const letter = group.kind === 'friend' && !clustered && !group.placeId ? friendInitialHtml(gym.initial) : '';
  const symbol = letter || (!clustered || group.placeId ? icon(style.icon) : '');
  let label = style.single + gym.name;
  if (group.placeId) label = `Друзья в зале: ${gym.placeName} (${venues.length})`;
  else if (clustered) label = `Приблизить группу ${style.group} (${venues.length})`;
  return { label, html: `<span aria-hidden="true">${symbol}${clustered ? venues.length : ''}</span>` };
}

export function markerGroups(map, gyms) {
  const places = new Map(), pins = [];
  for (const gym of gyms) {
    const kind = gym.kind === 'friend' || gym.kind === 'meeting' ? gym.kind : 'gym';
    const placeId = kind === 'friend' ? gym.placeId : undefined;
    const samePlace = places.get(placeId);
    if (samePlace) {
      samePlace.gyms.push(gym);
      samePlace.placeId = placeId;
    } else {
      const group = { kind, gyms: [gym] };
      pins.push(group);
      if (placeId) places.set(placeId, group);
    }
  }
  if (map.getZoom() >= 11) return pins;

  // Keep the roster of a shared public venue accessible even on the world map.
  const groups = [];
  for (const pin of pins) {
    if (pin.placeId) { groups.push(pin); continue; }
    const [gym] = pin.gyms;
    const point = map.project([gym.lat, gym.lon]);
    const neighbor = groups.find(group => group.kind === pin.kind && !group.placeId && group.point.distanceTo(point) < 33);
    if (neighbor) neighbor.gyms.push(gym);
    else groups.push({ ...pin, point });
  }
  return groups;
}

export async function createGymMap(element, { onSelect, onMove, onFriendGroup } = {}) {
  const [L, world] = await Promise.all([import('./map-assets/leaflet-1.9.4/leaflet.esm.js'), worldData()]);
  if (!element.isConnected) throw new DOMException('Карта уже закрыта.', 'AbortError');
  element.classList.add('gym-map');
  element.setAttribute('role', 'region');
  element.setAttribute('aria-label', 'Интерактивная карта спортивных залов');
  const map = L.map(element, {
    minZoom: 0, maxZoom: 19, zoomSnap: 0.25, zoomDelta: 1,
    maxBounds: [[-85.05, -180], [85.05, 180]], maxBoundsViscosity: 1,
    zoomControl: false, attributionControl: false, scrollWheelZoom: false,
    zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false,
  });
  const enableWheel = () => map.scrollWheelZoom.enable();
  const leaveMap = event => {
    if (!element.contains(event.relatedTarget)) map.scrollWheelZoom.disable();
  };
  element.addEventListener('focusin', enableWheel);
  element.addEventListener('focusout', leaveMap);
  const worldPane = map.createPane('worldAtlas');
  worldPane.style.zIndex = '175';
  const labelPane = map.createPane('atlasLabels');
  labelPane.style.zIndex = '180';
  labelPane.setAttribute('aria-hidden', 'true');
  const labels = L.layerGroup().addTo(map);
  const graticule = L.layerGroup().addTo(map);
  const countries = world.features.map(feature => feature.properties)
    .sort((a, b) => a.rank - b.rank || a.minZoom - b.minZoom);
  const worldLayer = L.geoJSON(world, {
    pane: 'worldAtlas', interactive: false,
    style: { className: 'gym-map-country', weight: 0.8, opacity: 1, fillOpacity: 1 },
  });
  worldLayer.addTo(map);
  map.fitBounds(worldBounds, { animate: false, padding: [6, 6] });

  L.control.zoom({
    position: 'topright', zoomInTitle: 'Приблизить карту', zoomOutTitle: 'Отдалить карту',
  }).addTo(map);
  L.control.scale({ imperial: false, maxWidth: 75 }).addTo(map);
  const attribution = L.control.attribution({ prefix: false }).addTo(map);
  attribution.addAttribution('<a href="https://www.naturalearthdata.com/" target="_blank" rel="noopener noreferrer">Natural Earth</a>');
  // Both the bundled gym coordinates and the detailed tiles use OSM data.
  attribution.addAttribution('© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors');

  const streets = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, noWrap: true, updateWhenIdle: true, updateWhenZooming: false, keepBuffer: 0,
    referrerPolicy: 'origin',
  });
  const tileNotice = L.DomUtil.create('div', 'gym-map-tile-notice', element);
  tileNotice.hidden = true;
  const privateNotice = L.DomUtil.create('div', 'gym-map-private-note', element);
  privateNotice.textContent = 'Уличная подложка отключена для защиты геопозиции';
  privateNotice.hidden = true;
  const cityNote = L.DomUtil.create('div', 'gym-map-city-note', element);
  cityNote.hidden = true;
  const noticeText = document.createElement('span');
  noticeText.setAttribute('role', 'status');
  noticeText.textContent = 'Уличная карта загружена не полностью.';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Повторить';
  retry.addEventListener('click', () => streets.redraw());
  tileNotice.append(noticeText, retry);
  L.DomEvent.disableClickPropagation(tileNotice);
  const failedTiles = new Set();
  function updateNotice() {
    tileNotice.hidden = !map.hasLayer(streets) || !failedTiles.size;
  }
  streets.on('tileerror', ({ tile }) => {
    tile.classList.add('gym-map-failed-tile');
    failedTiles.add(tile);
    updateNotice();
  });
  streets.on('tileunload', ({ tile }) => {
    failedTiles.delete(tile);
    updateNotice();
  });

  const markers = L.layerGroup().addTo(map);
  let gyms = [], cities = [], selected, openFriendPlace, publicView, destroyed = false;
  function drawPrivateGrid() {
    graticule.clearLayers();
    if (!publicView || map.getZoom() < 7) return;
    const bounds = map.getBounds();
    const west = bounds.getWest(), east = bounds.getEast(), south = bounds.getSouth(), north = bounds.getNorth();
    const interval = (east - west) / Math.max(2, map.getSize().x / 95);
    if (interval <= 0) return;
    const unit = 10 ** Math.floor(Math.log10(interval));
    const step = [1, 2, 5, 10].find(factor => factor * unit >= interval) * unit;
    const line = coords => L.polyline(coords, { pane: 'atlasLabels', interactive: false,
      className: 'gym-map-graticule', weight: 1, dashArray: '2 5' }).addTo(graticule);
    for (let x = Math.ceil(west / step) * step; x < east; x += step) line([[south, x], [north, x]]);
    for (let y = Math.ceil(south / step) * step; y < north; y += step) line([[y, west], [y, east]]);
  }
  function privateCities() {
    cityNote.hidden = true;
    if (!publicView || map.getZoom() < 4 || !cities.length) return [];
    const centre = map.getCenter(), bounds = map.getBounds().pad(0.1);
    const visible = [];
    let nearest, distance = Infinity;
    for (const city of cities) {
      if (bounds.contains(city.at)) visible.push(city);
      const metres = map.distance(centre, city.at);
      if (metres < distance) { distance = metres; nearest = city; }
    }
    if (nearest && distance < 200000) {
      const value = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 }).format(distance / 1000);
      cityNote.textContent = distance < 300 ? nearest.name : `${nearest.name} · ${value} км от центра карты`;
      cityNote.hidden = false;
    }
    return visible;
  }
  function drawLabels() {
    labels.clearLayers();
    drawPrivateGrid();
    const zoom = map.getZoom();
    const settlements = privateCities();
    if (zoom >= streetZoom && !publicView) return;
    const occupied = gyms.map(gym => {
      const point = map.project([gym.lat, gym.lon]);
      return L.bounds(point.subtract([17, 17]), point.add([17, 17]));
    });
    const candidates = [...settlements, ...oceans, ...countries.filter(country => zoom >= country.minZoom)];
    let citiesShown = 0;
    for (const { name, at, rank, isCity } of candidates) {
      if (isCity && citiesShown >= 45) continue;
      if (zoom >= streetZoom && !isCity) continue;
      const width = Math.max(34, name.length * 6.8), point = map.project(at);
      const bounds = L.bounds(point.subtract([width / 2 + 3, 10]), point.add([width / 2 + 3, 10]));
      if (occupied.some(other => bounds.intersects(other))) continue;
      occupied.push(bounds);
      if (isCity) citiesShown++;
      const text = document.createElement('span');
      text.textContent = name;
      const icon = L.divIcon({ className: 'gym-map-label' + (isCity ? ' is-city' : rank ? '' : ' is-ocean'), html: text,
        iconSize: [width, 18], iconAnchor: [width / 2, 9] });
      L.marker(at, { pane: 'atlasLabels', icon, interactive: false, keyboard: false }).addTo(labels);
    }
  }
  function paintMarkerState() {
    const selectedGym = selected == null ? undefined : gyms.find(gym => String(gym.id) === String(selected));
    markers.eachLayer(marker => {
      const pin = marker.getElement();
      const placeId = pin?.dataset.friendPlaceId;
      if (!placeId && !pin?.dataset.gymId) return;
      const active = Boolean(selectedGym && (placeId
        ? selectedGym.kind === 'friend' && selectedGym.placeId === placeId
        : pin.dataset.gymId === String(selectedGym.id)));
      pin.classList.toggle('is-selected', active);
      if (placeId) {
        pin.setAttribute('aria-expanded', String(openFriendPlace === placeId));
        pin.setAttribute('aria-current', active ? 'location' : 'false');
      } else pin.setAttribute('aria-pressed', String(active));
      marker.setZIndexOffset(active ? 1000 : pinStyles[pin.dataset.pinKind].priority);
      const tooltip = marker.getTooltip();
      if (active && tooltip?.getContent().textContent !== selectedGym.name) {
        const label = document.createElement('span');
        label.textContent = selectedGym.name;
        marker.bindTooltip(label, { permanent: true, direction: 'auto', offset: [16, 0] });
      } else if (!active && tooltip) marker.unbindTooltip();
    });
  }
  function drawGyms() {
    const focused = document.activeElement;
    const focusedPin = element.contains(focused) ? focused.closest('.gym-map-pin') : null;
    const focusedId = focusedPin?.dataset.gymId, focusedPlace = focusedPin?.dataset.friendPlaceId;
    let nextFocus;
    markers.clearLayers();
    for (const group of markerGroups(map, gyms)) {
      const venues = group.gyms;
      const gym = venues[0];
      const clustered = venues.length > 1;
      const bounds = clustered && !group.placeId && L.latLngBounds(venues.map(item => [item.lat, item.lon]));
      const position = bounds ? bounds.getCenter() : [gym.lat, gym.lon];
      const style = pinStyles[group.kind];
      const face = markerFace(group);
      const marker = L.marker(position, {
        title: face.label, alt: face.label, zIndexOffset: style.priority,
        icon: L.divIcon({ className: 'gym-map-pin is-' + group.kind, iconSize: [42, 42], iconAnchor: group.placeId ? style.placeAnchor : style.anchor,
          html: face.html }),
      }).addTo(markers);
      const pin = marker.getElement();
      pin.dataset.pinKind = group.kind;
      pin.dataset.name = group.placeId ? gym.placeName : gym.name;
      pin.setAttribute('aria-label', face.label);
      if (clustered) pin.classList.add('is-group');
      else pin.dataset.gymId = String(gym.id);
      if (group.placeId) {
        pin.classList.add('is-friend-place');
        pin.dataset.friendPlaceId = group.placeId;
        pin.setAttribute('aria-controls', 'gym-friends-at-place');
      }
      const samePin = focusedId && venues.some(item => String(item.id) === focusedId);
      const samePlace = focusedPlace && group.kind === 'friend' && gym.placeId === focusedPlace;
      if (!bounds && (samePin || samePlace) && map.getBounds().contains(position)) nextFocus = pin;
      const activate = () => {
        if (!pin.isConnected) return;
        if (group.placeId) onFriendGroup?.(group.placeId);
        else if (bounds) {
          const zoom = Math.min(13, Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds, false, [64, 64])));
          map.setView(position, zoom, { animate: false });
          element.focus({ preventScroll: true });
        } else onSelect?.(gym.id);
      };
      marker.on('click', activate);
      pin.addEventListener('keydown', event => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        event.stopPropagation();
        activate();
      });
    }
    paintMarkerState();
    drawLabels();
    if (focusedPin && !focusedPin.isConnected) {
      (nextFocus || element).focus({ preventScroll: true });
    }
  }
  function zoomChanged() {
    const showStreets = !publicView && map.getZoom() >= streetZoom;
    if (showStreets && !map.hasLayer(streets)) streets.addTo(map);
    else if (!showStreets && map.hasLayer(streets)) streets.remove();
    updateNotice();
    drawGyms();
  }
  function getView() {
    const { lat, lng } = map.getCenter().wrap();
    return { lat, lon: lng, zoom: map.getZoom() };
  }
  map.on('zoomend', zoomChanged);
  const moveEnded = () => {
    if (publicView) drawLabels();
    onMove?.(getView());
  };
  map.on('moveend', moveEnded);
  const observer = new ResizeObserver(() => map.invalidateSize({ pan: false, debounceMoveend: true }));
  observer.observe(element);
  drawLabels();
  return {
    getView,
    setCities(rows) {
      cities = rows.map(([name, , , lat, lon]) => ({ name, at: [lat, lon], isCity: true }));
      if (publicView) drawLabels();
    },
    setGyms(items) {
      gyms = items.filter(gym => Number.isFinite(gym.lat) && Number.isFinite(gym.lon) &&
        Math.abs(gym.lat) <= 90 && Math.abs(gym.lon) <= 180);
      drawGyms();
    },
    select(id) { selected = id; paintMarkerState(); },
    setOpenFriendGroup(placeId) { openFriendPlace = placeId; paintMarkerState(); },
    flyTo(lat, lon, zoom) { map.setView([lat, lon], zoom, { animate: false }); },
    setPrivateView(enabled) {
      if (enabled === Boolean(publicView)) return;
      if (enabled) publicView = getView();
      else {
        // Restore the last public viewport before permitting any external
        // tiles, even if a friend was just viewed at street level.
        map.setView([publicView.lat, publicView.lon], publicView.zoom, { animate: false });
        publicView = undefined;
      }
      privateNotice.hidden = !enabled;
      zoomChanged();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      observer.disconnect();
      element.removeEventListener('focusin', enableWheel);
      element.removeEventListener('focusout', leaveMap);
      map.off('zoomend', zoomChanged);
      map.off('moveend', moveEnded);
      map.remove();
      tileNotice.remove();
      privateNotice.remove();
      cityNote.remove();
      element.classList.remove('gym-map');
    },
  };
}
