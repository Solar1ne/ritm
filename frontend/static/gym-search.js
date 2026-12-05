import { gymDetailsFromTags } from './gym-details.js';

// Public worldwide Overpass instance listed by OpenStreetMap. Only an explicit
// area search calls it; application cookies and diary headers stay on our origin.
const endpoint = 'https://maps.vk.com/osm/tools/overpass/api/interpreter';
const radiusMetres = 3000;
const candidateLimit = 150;
const resultLimit = 50;

function validPoint(point) {
  return Number.isFinite(point?.lat) && Math.abs(point.lat) <= 90
    && Number.isFinite(point.lon) && Math.abs(point.lon) <= 180;
}

// Great-circle distance between two latitude/longitude points, including across the date line.
export function distanceMetres(a, b) {
  const radians = Math.PI / 180;
  const halfLat = (b.lat - a.lat) * radians / 2;
  const halfLon = (b.lon - a.lon) * radians / 2;
  const h = Math.sin(halfLat) ** 2 + Math.cos(a.lat * radians) * Math.cos(b.lat * radians) * Math.sin(halfLon) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function readGyms(payload, centre) {
  if (!Array.isArray(payload?.elements) || payload.remark) {
    throw new Error('Сервис карты вернул неполные данные. Повторите поиск позже.');
  }
  const gyms = new Map();
  for (const element of payload.elements.slice(0, candidateLimit)) {
    if (!['node', 'way', 'relation'].includes(element?.type) || !Number.isSafeInteger(element.id) || element.id < 1) continue;
    const point = element.type === 'node' ? element : element.center;
    if (!validPoint(point)) continue;
    const distance = distanceMetres(centre, point);
    if (distance > radiusMetres) continue;
    const id = element.type + '/' + element.id;
    if (gyms.has(id)) continue;
    const tag = key => typeof element.tags?.[key] === 'string' ? element.tags[key].trim() : '';
    const name = tag('name:ru') || tag('name') || 'Спортзал без названия';
    const address = tag('addr:full') || [tag('addr:street') || tag('addr:place'), tag('addr:housenumber')].filter(Boolean).join(', ');
    const city = tag('addr:city'), country = tag('addr:country');
    const gym = {id, name, lat:point.lat, lon:point.lon, source:'https://www.openstreetmap.org/' + id,
      ...gymDetailsFromTags(element.tags)};
    if (address) gym.address = address;
    if (city) gym.city = city;
    if (country) gym.country = country;
    gyms.set(id, {distance, gym});
  }
  return [...gyms.values()].sort((a, b) => a.distance - b.distance).slice(0, resultLimit).map(entry => entry.gym);
}

export async function findNearbyGyms(centre, {signal} = {}) {
  if (!validPoint(centre)) throw new Error('Выберите точку на карте для поиска залов.');
  if (signal?.aborted) throw new DOMException('Поиск отменён.', 'AbortError');
  // Send only a rounded map centre (about 110 m precision in latitude).
  const point = {lat:Number(centre.lat.toFixed(3)), lon:Number(centre.lon.toFixed(3))};
  const around = `(around:${radiusMetres},${point.lat},${point.lon})`;
  const query = `[out:json][timeout:12];(nwr[leisure=fitness_centre]${around};nwr[leisure=sports_centre][sport~"(^|;)(fitness|bodybuilding|weightlifting|powerlifting|crossfit)(;|$)"]${around};);out center ${candidateLimit};`;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, {once:true});
  // Allow the service to queue the query before its server-side execution deadline.
  const timer = setTimeout(abort, 30000);
  try {
    let response, payload;
    try {
      response = await fetch(endpoint, {method:'POST', body:new URLSearchParams({data:query}), credentials:'omit',
        referrerPolicy:'no-referrer', redirect:'error', signal:controller.signal});
      if (response.ok) payload = await response.json();
    } catch {
      if (signal?.aborted) throw new DOMException('Поиск отменён.', 'AbortError');
      if (controller.signal.aborted) throw new Error('Поиск занял слишком много времени. Попробуйте ещё раз.');
      throw new Error('Не удалось получить данные карты. Проверьте соединение и повторите поиск.');
    }
    if (response.status === 429) throw new Error('Слишком много запросов к карте. Подождите минуту и повторите поиск.');
    if (!response.ok) throw new Error('Сервис поиска залов временно недоступен. Попробуйте позже.');
    return readGyms(payload, point);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
