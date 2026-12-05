import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inviteActions, meetingMarkers, meetingProximity, socialMarkers } from '../static/social-map.js';
import { cityMatches, isMeetingsHash, shownGyms } from '../static/gym-finder.js';

const now = Date.parse('2026-12-01T12:00:00Z');
const at = offset => new Date(now + offset).toISOString();
const venue = { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 };

test('only the meetings view of the gym route opts into the social map', () => {
  for (const hash of ['#gyms?view=meetings', '#gyms?tgWebAppVersion=8.0&view=meetings']) {
    assert.equal(isMeetingsHash(hash), true, hash);
  }
  for (const hash of ['', '#gyms', '#gyms?', '#gyms?view=friends', '#overview?view=meetings',
    '#gyms?next=view%3Dmeetings', '#gyms?view=meetings?extra']) {
    assert.equal(isMeetingsHash(hash), false, hash);
  }
});

test('meetings distinguish an explicit gym check-in from an approximate or expired location', t => {
  t.mock.method(Date, 'now', () => now);
  const accepted = { status: 'accepted', place: venue };
  const shared = { kind: 'gym', place: venue, lat: venue.lat, lon: venue.lon, expiresAt: at(1) };
  assert.equal(meetingProximity(accepted, shared), 'Друг отметился в этом зале');
  assert.match(meetingProximity(accepted, { ...shared, kind: 'live' }), /меньше 100 м/);
  assert.match(meetingProximity(accepted, { ...shared, kind: 'live', lat: venue.lat + 0.02 }), /2,2 км/);
  assert.equal(meetingProximity(accepted, { ...shared, expiresAt: at(0) }), '');
  assert.equal(meetingProximity({ ...accepted, status: 'cancelled' }, shared), '');
  assert.equal(meetingProximity(accepted), '');
});

test('only friends with unexpired consent have a pin, with no tracking or account fields', t => {
  t.mock.method(Date, 'now', () => now);
  const position = { kind: 'live', lat: venue.lat, lon: venue.lon, shareId: 'private-share', expiresAt: at(1) };
  const checkin = { ...position, kind: 'gym', place: { ...venue, address: 'internal address' } };
  const friends = [
    { id: 'f-live', name: 'Лена', presence: { ...position, place: venue } },
    { id: 'f-gym', name: 'Денис', presence: checkin },
    { id: 'f-at-deadline', presence: { ...checkin, expiresAt: at(0) } },
    { id: 'f-expired', presence: { ...checkin, expiresAt: at(-1) } },
    { id: 'f-without-consent' },
  ];
  assert.deepEqual(socialMarkers({ friends, presence: checkin }), [
    { id: 'friend:f-live', kind: 'friend', name: 'Лена', lat: position.lat, lon: position.lon },
    { id: 'friend:f-gym', kind: 'friend', name: 'Денис', lat: position.lat, lon: position.lon, placeId: venue.id, placeName: venue.name },
  ]);
  assert.deepEqual(socialMarkers(null), []);
});

test('future pending and accepted meetings at one gym share a pin distinct from a friend pin', t => {
  t.mock.method(Date, 'now', () => now);
  const meeting = (status, offset, place = venue) => ({ status, startsAt: at(offset), place });
  const secondVenue = { ...venue, id: 'way/17' };
  const state = {
    friends: [{ id: venue.id, name: 'Друг', presence: { ...venue, expiresAt: at(1000) } }],
    invitations: [
      meeting('pending', 100),
      meeting('accepted', 200),
      meeting('accepted', 300, secondVenue),
      meeting('declined', 300, { ...venue, id: 'node/declined' }),
      meeting('cancelled', 300, { ...venue, id: 'node/cancelled' }),
      meeting('pending', -1, { ...venue, id: 'node/past' }),
      meeting('accepted', 0, { ...venue, id: 'node/at-start' }),
    ],
  };
  const meetings = meetingMarkers(state, now);
  assert.deepEqual(meetings, [
    { ...venue, id: 'meeting:node/17', kind: 'meeting' },
    { ...secondVenue, id: 'meeting:way/17', kind: 'meeting' },
  ]);
  const ids = [...socialMarkers(state), ...meetings].map(pin => pin.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(venue.id, 'node/17');
  assert.deepEqual(meetingMarkers(undefined, now), []);
});

test('meeting controls respect the participant, invitation status and exact start time', () => {
  for (const [incoming, status, expected] of [
    [true, 'pending', ['acceptInvite','declineInvite']],
    [false, 'pending', ['cancelInvite']],
    [true, 'accepted', ['declineInvite']],
    [false, 'accepted', ['cancelInvite']],
    [true, 'cancelled', []],
    [false, 'declined', []],
  ]) {
    const invite = { incoming, status, startsAt: at(1) };
    assert.deepEqual(inviteActions(invite, now).map(([action]) => action), expected);
    assert.deepEqual(inviteActions(invite, now + 1), []);
    assert.deepEqual(inviteActions(invite, now + 2), []);
  }
});

test('city finder searches Russian and Latin aliases, ranks exact matches first and caps suggestions', () => {
  const cities = [
    ['Новая Москва', 'Novaya Moskva'], ['Московский', 'Moskovskiy'], ['Москва', 'Moscow'],
    ['Санкт-Петербург', 'Saint Petersburg'], ['Сан-Паулу', 'São Paulo'], ['Орёл', 'Oryol'],
  ];
  assert.deepEqual(cityMatches(cities, 'Москва'), [2,0]);
  assert.deepEqual(cityMatches(cities, 'MOSCOW'), [2]);
  assert.deepEqual(cityMatches(cities, 'санкт петер'), [3]);
  assert.deepEqual(cityMatches(cities, ' SAO PAULO '), [4]);
  assert.deepEqual(cityMatches(cities, 'орел'), [5]);
  assert.deepEqual(cityMatches(cities, 'м'), []);
  assert.deepEqual(cityMatches(Array.from({ length: 10 }, (_, n) => ['Москва ' + n, 'Moscow ' + n]), 'мос'), [0,1,2,3,4]);
});

test('local and live POIs merge by OSM identity while preserving local place names and live coordinates', () => {
  const stored = { ...venue, city: 'Москва', country: 'Россия' };
  const live = { ...venue, name: 'Новое название', lat: 55.752, city: '', address: 'Новый Арбат' };
  const other = { ...venue, id: 'way/17' };
  const result = shownGyms([stored, other], [live], null, '');
  assert.equal(result.length, 2);
  assert.deepEqual(result[0], { ...stored, ...live, city: 'Москва', country: 'Россия' });
  assert.equal(result[1].id, 'way/17');
  assert.deepEqual(shownGyms([stored], [live], null, 'АРБАТ').map(item => item.id), ['node/17']);
  assert.equal(stored.name, 'Зал у парка');
  assert.equal(live.city, '');
});

test('area searches keep matching gyms within the radius and sort them by distance', () => {
  const origin = { lat: 0, lon: 0 };
  const exact = { ...origin, id: 'node/1', name: 'Атлетика' };
  const near = { ...origin, lat: .005, id: 'node/2', name: 'Атлетика Парк' };
  const far = { ...origin, lat: .1, id: 'node/3', name: 'Атлетика Вокзал' };
  const all = [far, near, exact];
  const area = { ...origin, radius: 1000 };
  for (const query of ['', 'АТЛЕТИКА']) {
    const shown = shownGyms(all, [], area, query);
    assert.deepEqual(shown.map(gym => gym.id), [exact.id, near.id]);
    assert.equal(shown[0].metres, 0);
    assert.equal(Math.round(shown[1].metres), 556);
    assert.deepEqual(shownGyms(all, [], { ...area, radius: 0 }, query).map(gym => gym.id), [exact.id]);
  }
  assert.deepEqual(shownGyms(all, [], area, 'вокзал'), []);
  assert.deepEqual(shownGyms(all, [], undefined, 'вокзал'), [far]);
  assert.equal('metres' in near, false);
});

test('all query words can match the name and address of one merged venue in any order', () => {
  const stored = { ...venue, name: 'Café-Fit', city: 'Москва', country: 'Россия' };
  const live = { ...venue, name: stored.name, address: 'улица Зелёная, 12' };
  const other = { ...venue, id: 'node/18', name: 'Café-Fit', address: 'улица Зелёная, 38' };
  const area = { ...venue, radius: 3000 };
  for (const scope of [undefined, area]) {
    const results = shownGyms([other, stored], [live], scope, ' 12, москва / fit CAFÉ зеленая ');
    assert.deepEqual(results.map(gym => gym.id), [stored.id]);
    assert.deepEqual(shownGyms([other, stored], [live], scope, 'Россия 38'), []);
  }
});
