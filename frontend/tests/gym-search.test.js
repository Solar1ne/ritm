import {test} from 'node:test';
import assert from 'node:assert/strict';
import {distanceMetres, findNearbyGyms} from '../static/gym-search.js';

const centre = {lat:52.52, lon:13.405};
const node = (id, lat, lon, extraTags = {}) => ({type:'node', id, lat, lon, tags:{leisure:'fitness_centre', ...extraTags}});
const ok = elements => Response.json({elements});

test('displayed distance is measured in metres and follows the shortest arc across the date line', () => {
  assert.equal(distanceMetres(centre, centre), 0);
  assert.equal(Math.round(distanceMetres({lat:0,lon:179.999}, {lat:0,lon:-179.999})), 222);
});

test('only a rounded centre goes to the fixed Overpass endpoint with no session or geolocation headers', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => ok([]));
  assert.deepEqual(await findNearbyGyms({lat:52.52021, lon:13.40537}), []);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(url, 'https://maps.vk.com/osm/tools/overpass/api/interpreter');
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.redirect, 'error');
  assert.equal(options.headers, undefined);
  const query = options.body.get('data');
  assert.match(query, /around:3000,52\.52,13\.405\)/);
  assert.match(query, /timeout:12/);
  assert.match(query, /fitness_centre/);
  assert.match(query, /out center 150;/);
  assert.doesNotMatch(query, /52\.52021|13\.40537/);
});

test('nodes and polygon centres become real nearby places with stable links and optional addresses', async t => {
  const tags = {name:'Fitness A', 'name:ru':'Зал А', 'addr:city':'Berlin', 'addr:country':'DE', 'addr:street':'Hauptstraße', 'addr:housenumber':'12'};
  t.mock.method(globalThis, 'fetch', async () => ok([
    node(7, 52.526, 13.405),
    {type:'way', id:7, center:centre, tags},
    {type:'relation', id:3, center:{lat:52.523, lon:13.405}, tags:{name:'Studio', 'addr:full':'Адрес из OSM'}},
    {type:'way', id:7, center:centre, tags},
    node(11, 51, 14), node(-1, 52.52, 13.405), node(33, NaN, 13.405),
    {type:'way', id:12, tags}, {type:'x', id:5, center:centre}, null,
  ]));
  const gyms = await findNearbyGyms(centre);
  assert.deepEqual(gyms.map(g => g.id), ['way/7','relation/3','node/7']);
  assert.deepEqual(gyms[0], {id:'way/7', name:'Зал А', ...centre, source:'https://www.openstreetmap.org/way/7', address:'Hauptstraße, 12', city:'Berlin', country:'DE'});
  assert.equal(gyms[1].address, 'Адрес из OSM');
  assert.equal(gyms[2].name, 'Спортзал без названия');
  assert.equal(gyms[2].address, undefined);
});

test('radius and result cap apply across the antimeridian and include coordinates equal to zero', async t => {
  const places = Array.from({length:75}, (_, i) => node(i + 1, 0, -180 + (74 - i) / 10000));
  places.push(node(98, 0, -178), node(99, 0, 0));
  t.mock.method(globalThis, 'fetch', async () => ok(places));
  const gyms = await findNearbyGyms({lat:0, lon:179.999});
  assert.equal(gyms.length, 50);
  assert.equal(gyms[0].id, 'node/75');
  assert.ok(gyms.every(g => g.lat === 0 && g.lon < -179.99));
});

test('invalid coordinates and an already cancelled search never make a network request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
  for (const point of [null, {}, {lat:91,lon:0}, {lat:0,lon:-181}, {lat:'52.520);out;',lon:0}]) {
    await assert.rejects(findNearbyGyms(point), /точку на карте/);
  }
  await assert.rejects(findNearbyGyms(centre, {signal:AbortSignal.abort()}), {name:'AbortError'});
  assert.equal(fetch.mock.callCount(), 0);
});

test('a provider outage, rate limit or partial result cannot be presented as an empty search', async t => {
  const replies = [
    [() => new Response(null, {status:429}), /Подождите минуту/],
    [() => new Response(null, {status:504}), /временно недоступен/],
    [() => Response.json({remark:'timed out', elements:[]}), /неполные данные/],
    [() => Response.json({}), /неполные данные/],
    [() => new Response('unavailable'), /получить данные/],
    [() => Promise.reject(new TypeError('network')), /получить данные/],
  ];
  const fetch = t.mock.method(globalThis, 'fetch');
  for (const [reply, message] of replies) {
    fetch.mock.mockImplementation(reply);
    await assert.rejects(findNearbyGyms(centre), message);
  }
  assert.equal(fetch.mock.callCount(), replies.length);
});

test('leaving the map cancels the HTTP request and the network deadline gives a distinct error', async t => {
  t.mock.method(globalThis, 'fetch', (_, {signal}) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), {once:true});
  }));
  const caller = new AbortController();
  const first = findNearbyGyms(centre, {signal:caller.signal});
  caller.abort();
  await assert.rejects(first, {name:'AbortError'});

  let deadline;
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    assert.equal(ms, 30000);
    deadline = callback;
  });
  const second = findNearbyGyms(centre);
  deadline();
  await assert.rejects(second, /слишком много времени/);
});
