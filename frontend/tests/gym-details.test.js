import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gymDetailsFromTags, gymVisitContent, renderGymDetails } from '../static/gym-details.js';
import { shownGyms } from '../static/gym-finder.js';

test('visiting details use source tags and a telephone or website only when usable', () => {
  const d = gymDetailsFromTags({sport:'fitness;yoga;fitness;unknown', opening_hours:'Mo-Fr 07:00-20:00; Sa,Su off',
    'contact:website':'javascript:invalid', website:'www.example.com', 'contact:phone':'+7 (999) 123-45-67; +7 999 000 00 00',
    wheelchair:'limited'});
  assert.deepEqual(d, {openingHours:'Mo-Fr 07:00-20:00; Sa,Su off', website:'https://www.example.com/',
    phone:'+7 (999) 123-45-67', sports:['fitness','yoga'], wheelchair:'limited'});
  const html = renderGymDetails(d);
  for (const text of ['Пн-Пт 07:00-20:00','Сб,Вс закрыто','Фитнес, Йога','Частично доступен на коляске',
    'href="tel:+79991234567"', 'rel="noopener noreferrer"']) assert.ok(html.includes(text), text);
  assert.match(renderGymDetails({openingHours:'24/7'}), /Круглосуточно/);
  assert.equal(renderGymDetails({}), '');
  for (const value of [undefined, null, '', []]) assert.deepEqual(gymDetailsFromTags(value), {});
});

test('both the offline catalogue and live results escape untrusted visiting data', () => {
  const bad = {phone:'+1(123); onclick="danger"', wheelchair:'<img>', openingHours:'<svg onload=alert(1)>',
    sports:['<script>','toString']};
  for (const website of ['javascript:alert(1)', '//invalid.com', 'data:text/html,test', 'https://user:pass@example.com/']) {
    const html = renderGymDetails({...bad, website});
    assert.ok(html.includes('&lt;svg'));
    assert.doesNotMatch(html, /href=|<svg|<img|<script>/);
  }
  assert.equal(renderGymDetails({openingHours:'abc\nxyz', phone:'123'}), '');
});

test('catalogue and live records can be searched by activity without losing saved details', () => {
  const gym = {id:'node/3', name:'Зал', city:'Астана', sports:['yoga'], openingHours:'24/7'};
  const matches = shownGyms([gym], [{id:gym.id, name:'Студия'}], null, 'астана йога');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].openingHours, '24/7');
  assert.equal(matches[0].name, 'Студия');
});

test('meeting directions use the saved point even when the matched club has new coordinates', () => {
  const place = {id:'way/7', name:'Club', lat:0, lon:-1.125};
  const gym = {id:place.id, lat:1, lon:2, address:'Улица <Парка>, 5', openingHours:'24/7'};
  const visit = gymVisitContent(place, gym);
  assert.match(visit.info, /Улица &lt;Парка&gt;, 5/);
  assert.match(visit.info, /Круглосуточно/);
  assert.match(visit.info, /https:\/\/www.openstreetmap.org\/way\/7/);
  assert.match(visit.directions, /destination=0%2C-1.125"/);
  for (const other of [undefined, {...gym,id:'way/8'}]) {
    const snapshot = gymVisitContent(place, other);
    assert.equal(snapshot.directions, visit.directions);
    assert.doesNotMatch(snapshot.info, /Парка|Часы работы/);
    assert.match(snapshot.info, /0.00000, -1.12500/);
  }
  const malformed = gymVisitContent({id:'invalid',lat:91,lon:NaN});
  assert.equal(malformed.directions, '');
  assert.doesNotMatch(malformed.info, /href=|NaN/);
});

test('each bundled gym links to its OSM object and the local selection covers the demonstration cities', () => {
  const venues = JSON.parse(readFileSync(new URL('../static/gyms-world.json', import.meta.url), 'utf8'));
  assert.equal(new Set(venues.map(v => v.id)).size, venues.length);
  for (const venue of venues) {
    assert.match(venue.id, /^node\/[1-9]\d*$/);
    assert.equal(venue.source, 'https://www.openstreetmap.org/' + venue.id);
    assert.ok(Math.abs(venue.lat) <= 90 && Math.abs(venue.lon) <= 180);
    if (venue.website) assert.match(renderGymDetails(venue), /Сайт клуба/);
  }
  for (const city of ['Москва','Санкт-Петербург','Астана','Алматы','Калининград']) {
    assert.ok(venues.some(g => g.city === city && g.openingHours && g.website), city);
  }
});
