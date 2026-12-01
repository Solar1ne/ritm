import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markerGroups } from '../static/gym-map.js';

const point = { lat: 55.75, lon: 37.61 };
const gym = { placeId: 'node/17', placeName: 'Зал у парка' };
const anotherGym = { ...gym, placeId: 'way/17' };
const friend = (id, place) => ({ id: 'friend:' + id, kind: 'friend', name: id, ...point, ...place });

function groupsAt(zoom, pins) {
  const map = {
    getZoom: () => zoom,
    project([lat, lon]) {
      const x = lon * 1000, y = lat * 1000;
      return { x, y, distanceTo: p => Math.hypot(x - p.x, y - p.y) };
    },
  };
  return markerGroups(map, pins).map(group => [group.kind, group.placeId, group.gyms.map(pin => pin.id)]);
}

for (const zoom of [0, 10.75, 11, 19]) {
  test('friends checked into the same public place share one marker at zoom ' + zoom, () => {
    const pins = [
      friend('А', gym), friend('Б', anotherGym), friend('В'),
      { ...point, id: 'meeting:node/17', kind: 'meeting', ...gym },
      { ...point, id: 'node/17', ...gym },
      { ...friend('Г', gym), lon: 37.66 }, friend('Д', anotherGym), friend('Е', gym),
    ];
    assert.deepEqual(groupsAt(zoom, pins), [
      ['friend', gym.placeId, ['friend:А', 'friend:Г', 'friend:Е']],
      ['friend', anotherGym.placeId, ['friend:Б', 'friend:Д']],
      ['friend', undefined, ['friend:В']],
      ['meeting', undefined, ['meeting:node/17']],
      ['gym', undefined, ['node/17']],
    ]);
  });
}

test('ordinary overview clusters zoom apart, including coincident GPS and single gym check-ins', () => {
  const pins = [
    friend('А'), friend('Б', gym), friend('В', anotherGym), { ...friend('Г'), lat: 55.8 },
    { ...point, kind: 'meeting', id: 'meeting:1' }, { ...point, id: 'gym:1' },
    { ...point, kind: 'meeting', id: 'meeting:2' }, { ...point, id: 'gym:2' },
  ];
  assert.deepEqual(groupsAt(10.75, pins), [
    ['friend', undefined, ['friend:А', 'friend:Б', 'friend:В']],
    ['friend', undefined, ['friend:Г']],
    ['meeting', undefined, ['meeting:1', 'meeting:2']],
    ['gym', undefined, ['gym:1', 'gym:2']],
  ]);
  assert.deepEqual(groupsAt(11, pins), pins.map(pin => [pin.kind || 'gym', undefined, [pin.id]]));
});

test('refreshing a shared place down to a single or empty snapshot drops the former group', () => {
  const first = friend('А', gym), second = friend('Б', gym);
  assert.deepEqual(groupsAt(19, [first, second]), [['friend', gym.placeId, [first.id, second.id]]]);
  assert.deepEqual(groupsAt(19, [second]), [['friend', undefined, [second.id]]]);
  assert.deepEqual(groupsAt(19, []), []);
});
