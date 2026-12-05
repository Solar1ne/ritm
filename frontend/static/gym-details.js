import { escapeHTML as esc } from './format.js';
import { icon } from './icons.js';

const activities = new Map(Object.entries({
  fitness: 'Фитнес', bodybuilding: 'Бодибилдинг', weightlifting: 'Тяжёлая атлетика',
  powerlifting: 'Пауэрлифтинг', crossfit: 'Кроссфит', gym: 'Тренажёрный зал',
  gymnastics: 'Гимнастика', yoga: 'Йога', pilates: 'Пилатес', stretching: 'Стретчинг',
  swimming: 'Плавание', tennis: 'Теннис', running: 'Бег', boxing: 'Бокс',
  aerobics: 'Аэробика', trx: 'TRX', zumba: 'Зумба', climbing: 'Скалолазание',
}));
const accessibility = new Map([
  ['yes', 'Доступен на коляске'], ['limited', 'Частично доступен на коляске'],
  ['no', 'Вход недоступен на коляске'],
]);
const scheduleWords = {Mo:'Пн', Tu:'Вт', We:'Ср', Th:'Чт', Fr:'Пт', Sa:'Сб', Su:'Вс', PH:'праздники', off:'закрыто'};

function textTag(value, maxLength) {
  return typeof value === 'string' && value.trim().length <= maxLength &&
    !/[\p{Cc}]/u.test(value) ? value.trim() : '';
}

function clubWebsite(value) {
  const text = textTag(value, 500);
  if (!text || /\s/.test(text)) return '';
  try {
    const url = new URL(text.startsWith('www.') ? 'https://' + text : text);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
        !url.hostname.includes('.') || url.hostname.endsWith('.local')) return '';
    return url.href;
  } catch { return ''; }
}

function clubPhone(value) {
  return textTag(value, 160).split(';').map(part => part.trim()).find(part =>
    /^\+?[\d ()-]+$/.test(part) && /^\d{7,15}$/.test(part.replace(/\D/g, ''))) || '';
}

export function gymDetailsFromTags(tags = {}) {
  const details = {};
  if (!tags || typeof tags !== 'object') return details;
  const hours = textTag(tags.opening_hours, 320);
  const website = clubWebsite(tags['contact:website']) || clubWebsite(tags.website);
  const phone = clubPhone(tags['contact:phone']) || clubPhone(tags.phone);
  const sports = [...new Set(textTag(tags.sport, 180).toLowerCase().split(';').map(s => s.trim()))]
    .filter(sport => activities.has(sport));
  if (hours) details.openingHours = hours;
  if (website) details.website = website;
  if (phone) details.phone = phone;
  if (sports.length) details.sports = sports;
  if (accessibility.has(tags.wheelchair)) details.wheelchair = tags.wheelchair;
  return details;
}

export function gymActivityNames(gym) {
  return Array.isArray(gym.sports) ? gym.sports.map(s => activities.get(s)).filter(Boolean) : [];
}

function scheduleLabel(value) {
  if (value === '24/7') return 'Круглосуточно';
  return value.split(';').map(part => part.trim().replace(/\b(Mo|Tu|We|Th|Fr|Sa|Su|PH|off)\b/g, word => scheduleWords[word]))
    .filter(Boolean).map(part => '<span>' + esc(part) + '</span>').join('');
}

export function renderGymDetails(gym) {
  const hours = textTag(gym.openingHours, 320);
  const sports = gymActivityNames(gym).join(', ');
  const access = accessibility.get(gym.wheelchair);
  const rows = [
    ['Часы работы', hours && scheduleLabel(hours)],
    ['Направления', sports && esc(sports)],
    ['Доступность', access && esc(access)],
  ].filter(([, value]) => value);
  const website = clubWebsite(gym.website), phone = clubPhone(gym.phone);
  const contacts = [];
  if (website) contacts.push('<a class="text-link" data-venue-link="website" href="' + esc(website) + '" target="_blank" rel="noopener noreferrer">Сайт клуба ↗</a>');
  if (phone) contacts.push('<a class="text-link" data-venue-link="phone" href="tel:' + phone.replace(/[^\d+]/g, '') + '">' + esc(phone) + '</a>');
  return (rows.length ? '<dl class="gym-visit-facts">' + rows.map(([label, value]) =>
    '<div><dt>' + label + '</dt><dd>' + value + '</dd></div>').join('') + '</dl>' : '') +
    (contacts.length ? '<div class="gym-visit-contacts">' + contacts.join('') + '</div>' : '');
}

// Meetings retain the point the two people agreed on. Catalogue updates supply visiting details only.
export function gymVisitContent(place, venue) {
  const details = venue && venue.id === place.id ? venue : {};
  const point = Number.isFinite(place.lat) && Math.abs(place.lat) <= 90 &&
    Number.isFinite(place.lon) && Math.abs(place.lon) <= 180;
  const source = /^(node|way|relation)\/[1-9]\d*$/.test(place.id) ? 'https://www.openstreetmap.org/' + place.id : '';
  const info = [
    details.address && '<p class="gym-detail-address">' + icon('pin') + esc(details.address) + '</p>',
    renderGymDetails(details),
    point && '<p class="small-print">Координаты зала: ' + place.lat.toFixed(5) + ', ' + place.lon.toFixed(5) + '.</p>',
    source && '<p><a class="text-link" data-venue-link="source" href="' + source + '" target="_blank" rel="noopener noreferrer">Карточка OpenStreetMap ' + icon('arrow') + '</a></p>',
  ].filter(Boolean).join('');
  const destination = point && encodeURIComponent(place.lat + ',' + place.lon);
  const directions = destination ? '<a class="button primary gym-directions" data-venue-link="directions" href="https://www.google.com/maps/dir/?api=1&amp;destination=' +
    destination + '" target="_blank" rel="noopener noreferrer">Маршрут в Google Maps ' + icon('arrow') + '</a>' : '';
  return { info, directions };
}
