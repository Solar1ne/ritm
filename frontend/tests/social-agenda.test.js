import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountSocialMap } from '../static/social-map.js';

test('the friends panel orders actionable invitations, moves them at their start and honors the next server snapshot', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = new EventTarget();
  const start = Date.parse('2026-12-01T12:00:00Z');
  let now = start, scheduled;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => { scheduled = { callback, delay }; return 0; });

  const place = { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 };
  const at = ms => new Date(start + ms).toISOString();
  const invite = (id, status, ms, incoming = true) => ({ id, friendId: 'friend', incoming, status, startsAt: at(ms), place });
  const friends = [{ id: 'friend', name: 'Лена', presence: { kind: 'gym', place, expiresAt: at(250) } }];
  let invitations = [
    invite('outgoing', 'pending', 100, false), invite('reply-z', 'pending', 50), invite('reply-later', 'pending', 50),
    invite('missed', 'pending', -1),
    invite('declined', 'declined', 75), invite('accepted', 'accepted', 25), invite('at-start', 'accepted', 0),
    invite('cancelled', 'cancelled', 150, false), invite('reply-first', 'pending', 25),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: () => ({ friends, invitations }) }));
  const nodes = new Map(), handlers = new Map();
  const panel = {
    addEventListener(type, handler) { handlers.set(type, handler); },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, value: '', writes: 0,
        set innerHTML(markup) { this.markup = markup; this.writes++; }, get innerHTML() { return this.markup; },
      });
      return nodes.get(selector);
    },
  };
  let pins, venue;
  const map = mountSocialMap(panel, { getState: () => ({ identity: 'account' }),
    pinsChanged(next) { pins = next; }, getVenue: id => venue?.id === id ? venue : undefined });
  t.after(() => { map.destroy(); globalThis.document = previousDocument; });
  const click = (social, id) => handlers.get('click')({ target: { closest: () => ({ dataset: { social, id } }) } });
  const list = group => panel.querySelector(`[data-meeting-group=${group}] ul`);
  const ids = group => [...list(group).innerHTML.matchAll(/data-meeting-id="([^"]+)"/g)].map(match => match[1]);
  const history = panel.querySelector('[data-meeting-group=history]');
  map.activate();
  await click('refresh');
  assert.deepEqual(ids('reply'), ['reply-first', 'reply-later', 'reply-z']);
  assert.deepEqual(ids('upcoming'), ['accepted', 'outgoing']);
  assert.deepEqual(ids('history'), ['cancelled', 'declined', 'at-start', 'missed']);
  assert.match(list('upcoming').innerHTML, /Друг отметился в этом зале/);
  assert.match(list('history').innerHTML, /Срок ответа истёк/);
  assert.match(list('history').innerHTML, /Время встречи наступило/);
  const readsBeforeVenue = fetch.mock.callCount();
  await click('venue', 'reply-first');
  assert.match(list('reply').innerHTML, /destination=55.75%2C37.61/);
  assert.doesNotMatch(list('reply').innerHTML, /Улица Парка/);
  venue = {...place, address:'Улица Парка, 5'};
  map.venueDetailsReady();
  assert.match(list('reply').innerHTML, /Улица Парка, 5/);
  await click('venue', 'accepted');
  assert.doesNotMatch(list('reply').innerHTML, /data-venue-link="directions"/);
  assert.match(list('upcoming').innerHTML, /Улица Парка, 5/);
  assert.equal(fetch.mock.callCount(), readsBeforeVenue, 'looking at the venue only reads local data');
  assert.deepEqual([...list('history').innerHTML.matchAll(/data-social="plan-again" data-id="([^"]+)"/g)].map(match => match[1]),
    ['cancelled', 'declined']);
  const field = panel.querySelector('[name=when]');
  field.focus = () => { globalThis.document.activeElement = field; };
  field.value = '2026-12-02T18:00';
  const beforePlanning = fetch.mock.callCount();
  await click('plan-again', 'cancelled');
  assert.equal(panel.querySelector('[data-place]').textContent, place.name);
  assert.equal(panel.querySelector('select[name=friend]').value, 'friend');
  assert.equal(globalThis.document.activeElement, field);
  assert.equal(field.value, '2026-12-02T18:00');
  assert.equal(fetch.mock.callCount(), beforePlanning, 'planning again only opens the local draft');
  globalThis.document.activeElement = undefined;
  assert.doesNotMatch(list('history').innerHTML, /Друг отметился|data-social="(?:calendar|acceptInvite|declineInvite|cancelInvite)"/);
  assert.equal(scheduled.delay, 25);

  history.open = true;
  const before = ['reply', 'upcoming', 'history'].map(group => list(group).writes);
  invitations = [...invitations].reverse();
  await click('refresh');
  assert.deepEqual(['reply', 'upcoming', 'history'].map(group => list(group).writes), before);
  assert.equal(history.open, true);

  now += scheduled.delay;
  scheduled.callback();
  assert.deepEqual(ids('reply'), ['reply-later', 'reply-z']);
  assert.deepEqual(ids('upcoming'), ['outgoing']);
  assert.ok(ids('history').includes('accepted') && ids('history').includes('reply-first'));
  assert.match(list('history').innerHTML, /Улица Парка, 5/, 'the opened venue follows its meeting into history');
  assert.doesNotMatch(list('history').innerHTML, /Друг отметился|data-social="(?:calendar|acceptInvite|declineInvite|cancelInvite)"/);
  assert.equal(history.open, true);
  const requests = fetch.mock.callCount();
  await click('acceptInvite', 'reply-first');
  assert.equal(fetch.mock.callCount(), requests, 'an expired response button must not submit a command');

  invitations = [];
  await click('refresh');
  assert.equal(panel.querySelector('[data-invitations]').hidden, true);
  assert.deepEqual(ids('history'), []);
  invitations = [invite('accepted', 'accepted', 25)];
  await click('refresh');
  assert.doesNotMatch(list('history').innerHTML, /data-venue-link="directions"/, 'a removed meeting clears its disclosure');
  assert.ok(pins.every(pin => pin.kind !== 'meeting'));
});
