import { test } from 'node:test';
import assert from 'node:assert/strict';
import { meetingCalendarFile } from '../static/social-calendar.js';
import { mountSocialMap } from '../static/social-map.js';

const now = Date.parse('2026-12-01T20:01:02.345Z');
const meeting = {
  id: 'i_MEETING', friendId: 'private-link', incoming: true, status: 'accepted', startsAt: '2026-12-02T01:15:00+03:00',
  place: { id: 'node/17', name: 'Зал у парка', lat: 55.75, lon: 37.61 },
};

test('calendar contains only the meeting identity, UTC time and public venue; UTF-8 lines unfold intact', async () => {
  const prefix = 'Спортзал 🏋 '.repeat(9);
  const name = prefix + 'А, Б; В\\Г\r\nBEGIN:VALARM';
  const invite = { ...meeting, place: { ...meeting.place, name }, diaryId: 'private-diary', presence: { lat: 11, lon: 22 } };
  const file = meetingCalendarFile(invite, now);
  assert.equal(file.name, 'rhythm-meeting-20261201T221500Z.ics');
  assert.equal(file.blob.type, 'text/calendar;charset=utf-8');
  const text = await file.blob.text();
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75);
  assert.deepEqual(text.replaceAll('\r\n ', '').split('\r\n'), [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Rhythm//Training meeting//RU', 'BEGIN:VEVENT',
    'UID:i_MEETING@meetings.rhythm.local', 'DTSTAMP:20261201T200102Z', 'DTSTART:20261201T221500Z',
    'SUMMARY:Совместная тренировка', 'LOCATION:' + prefix + 'А\\, Б\\; В\\\\Г\\nBEGIN:VALARM',
    'GEO:55.750000;37.610000', 'CLASS:PRIVATE', 'END:VEVENT', 'END:VCALENDAR', '',
  ]);
  const otherParticipant = meetingCalendarFile({ ...meeting, incoming: false, friendId: 'other-link' }, now + 1000);
  assert.match(await otherParticipant.blob.text(), /\r\nUID:i_MEETING@meetings\.rhythm\.local\r\n/);
});

test('only an accepted meeting strictly after the export time produces a file', () => {
  for (const status of ['pending', 'cancelled', 'declined']) {
    assert.equal(meetingCalendarFile({ ...meeting, status }, now), null);
  }
  for (const startsAt of [new Date(now).toISOString(), new Date(now - 1).toISOString(), 'bad-date']) {
    assert.equal(meetingCalendarFile({ ...meeting, startsAt }, now), null);
  }
  assert.equal(meetingCalendarFile(undefined, now), null);
});

test('Friends exports from the current invitation and stops when the other participant cancels or the panel closes', async t => {
  const previousDocument = globalThis.document;
  globalThis.document = new EventTarget();
  t.after(() => { globalThis.document = previousDocument; });
  t.mock.method(Date, 'now', () => now);
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (_, delay) => { delays.push(delay); return 0; });
  const distant = { ...meeting, startsAt: new Date(now + 29 * 86400000).toISOString() };
  let latest = { friends: [], invitations: [distant] };
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: () => latest }));
  const nodes = new Map(), listeners = new Map(), files = [];
  const panel = {
    addEventListener(type, handler) { listeners.set(type, handler); },
    querySelector(selector) {
      if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, value: '' });
      return nodes.get(selector);
    },
  };
  const map = mountSocialMap(panel, { getState: () => ({ identity: 'account' }), pinsChanged() {}, saveFile: (...args) => files.push(args) });
  const click = action => listeners.get('click')({ target: { closest: () => ({ dataset: { social: action, id: meeting.id } }) } });
  const invitations = panel.querySelector('[data-meeting-group=upcoming] ul');
  try {
    map.activate();
    await click('refresh');
    assert.match(invitations.innerHTML, /data-social="calendar"/);
    assert.match(invitations.innerHTML, /data-social="declineInvite"/);
    assert.ok(delays.every(ms => ms <= 2_147_483_647), 'a meeting in 29 days must not overflow the browser timer');
    await click('calendar');
    assert.equal(files.length, 1);
    assert.match(await files[0][0].text(), /\r\nDTSTART:20261230T200102Z\r\n/);

    latest = { friends: [], invitations: [{ ...distant, status: 'cancelled' }] };
    await click('calendar');
    assert.equal(files.length, 1);
    assert.doesNotMatch(invitations.innerHTML, /data-social="calendar"/);
    assert.match(panel.querySelector('[data-meeting-group=history] ul').innerHTML, /Встреча отменена/);

    let respond;
    latest = new Promise(resolve => { respond = resolve; });
    const pending = click('calendar');
    map.deactivate();
    respond({ friends: [], invitations: [distant] });
    await pending;
    assert.equal(files.length, 1);
  } finally { map.destroy(); }
});
