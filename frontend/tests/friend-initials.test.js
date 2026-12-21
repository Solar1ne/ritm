import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { icon } from '../static/icons.js';
import * as gymMap from '../static/gym-map.js';
import { mountFriendsAtPlace } from '../static/gym-friends-at-place.js';
import { mountSocialMap, socialMarkers } from '../static/social-map.js';

const place = { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 };
const later = new Date(Date.now() + 3_600_000).toISOString();
const atGym = { kind: 'gym', place, lat: place.lat, lon: place.lon, expiresAt: later };
const userIcon = icon('user');

function friend(id, name, presence = atGym) {
  return { id, name, presence };
}

test('Анна shows А in the friends list, the venue panel, and a single map pin', async t => {
  const list = await friendsList(t, [friend('anna', 'Анна', null), friend('blank', '')]);
  assert.match(list, /data-friend-id="anna"[^>]*>[\s\S]*class="friend-initial"[^>]*aria-hidden="true"[^>]*>А<\/span>[\s\S]*<strong>Анна<\/strong>/);
  assert.match(list, /data-friend-id="blank"[^>]*>[\s\S]*<strong>Друг<\/strong>/);
  assert.ok(list.includes(userIcon));
  assert.doesNotMatch(list.slice(list.indexOf('data-friend-id="blank"')), /friend-initial/);

  const pins = socialMarkers({ friends: [friend('anna', 'Анна'), friend('blank', '')] });
  const panel = venuePanel(pins);
  assert.match(panel, /data-group-friend="friend:anna"[\s\S]*class="friend-initial"[^>]*aria-hidden="true"[^>]*>А<\/span>[\s\S]*<span>Анна<\/span>/);
  assert.match(panel, /data-group-friend="friend:blank"[\s\S]*<span>Друг<\/span>/);
  assert.ok(panel.includes(userIcon));
  const blankRow = panel.slice(panel.indexOf('data-group-friend="friend:blank"'));
  assert.doesNotMatch(blankRow, /friend-initial/);
  assert.match(panel, /aria-label="Позвать на тренировку · Анна"/);
  assert.match(panel, /aria-label="Позвать на тренировку · Друг"/);

  assert.equal(typeof gymMap.markerFace, 'function');
  const anna = pins.find(pin => pin.id === 'friend:anna');
  const blank = pins.find(pin => pin.id === 'friend:blank');
  const { markerFace } = gymMap;
  const single = markerFace({ kind: 'friend', gyms: [anna] });
  assert.equal(single.label, 'Друг на карте: Анна');
  assert.match(single.html, /^<span aria-hidden="true"><span class="friend-initial" aria-hidden="true">А<\/span><\/span>$/);
  assert.doesNotMatch(single.label, /friend-initial|^А$/);

  const unnamed = markerFace({ kind: 'friend', gyms: [blank] });
  assert.equal(unnamed.label, 'Друг на карте: Друг');
  assert.equal(unnamed.html, `<span aria-hidden="true">${userIcon}</span>`);

  const room = markerFace({ kind: 'friend', placeId: place.id, gyms: [anna, blank] });
  assert.equal(room.label, 'Друзья в зале: Зал у парка (2)');
  assert.equal(room.html, `<span aria-hidden="true">${userIcon}2</span>`);

  const cluster = markerFace({ kind: 'friend', gyms: [anna, blank] });
  assert.equal(cluster.label, 'Приблизить группу друзей (2)');
  assert.equal(cluster.html, '<span aria-hidden="true">2</span>');
});

test('the friend initial circle uses the accent tokens', () => {
  const css = readFileSync(new URL('../static/gym-map.css', import.meta.url), 'utf8');
  assert.match(css, /\.friend-initial\s*\{[^}]*background:\s*var\(--accent-soft\);[^}]*color:\s*var\(--accent\);/s);
});

async function friendsList(t, friends) {
  const previous = globalThis.document;
  globalThis.document = new EventTarget();
  const nodes = new Map();
  let markup = '';
  function node() {
    return {
      dataset: {}, value: '', hidden: false, disabled: false, textContent: '',
      contains: () => false, focus() {}, addEventListener() {},
    };
  }
  const friendsNode = node();
  Object.defineProperty(friendsNode, 'innerHTML', {
    set(value) { markup = value; },
    get() { return markup; },
  });
  const panel = {
    querySelector(selector) {
      if (selector === '[data-friends]') return friendsNode;
      if (!nodes.has(selector)) nodes.set(selector, node());
      return nodes.get(selector);
    },
    addEventListener() {},
  };
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ friends, invitations: [] }) }));
  const social = mountSocialMap(panel, { getState: () => ({ identity: 'account' }), pinsChanged() {} });
  t.after(() => { social.destroy(); globalThis.document = previous; });
  social.activate();
  await new Promise(resolve => setImmediate(resolve));
  return markup;
}

function venuePanel(pins) {
  const previous = globalThis.document;
  globalThis.document = new EventTarget();
  const list = {
    innerHTML: '',
    replaceChildren() {},
    contains: () => false,
    addEventListener() {},
    querySelector() { return { focus() {} }; },
  };
  const panel = {
    hidden: true,
    contains: () => false,
    addEventListener() {},
    querySelector(selector) {
      if (selector === 'h3') return { textContent: '' };
      if (selector === 'p') return { textContent: '' };
      if (selector === 'ul') return list;
      return { addEventListener() {} };
    },
  };
  const canvas = { querySelector: () => null, focus() {} };
  const view = mountFriendsAtPlace(panel, { canvas, onChange() {}, chooseFriend() {}, inviteFriend() {} });
  view.open(place.id, pins);
  globalThis.document = previous;
  return list.innerHTML;
}
