import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localMinute, meetingDateLabel, meetingStart, meetingTimeRange, suggestedMeetingTime } from '../static/meeting-time.js';

test('meeting cards label dates on the device calendar across New Year and the 25-hour autumn day', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const now = Date.parse('2026-11-01T04:05:00Z');
    assert.equal(meetingDateLabel('2026-11-02T04:55:00Z', now), 'Сегодня, 23:55');
    assert.equal(meetingDateLabel('2026-11-02T05:10:00Z', now), 'Завтра, 00:10');
    assert.match(meetingDateLabel('2026-11-03T14:17:00Z', now), /вт.*3 нояб.*09:17/);
    assert.equal(meetingDateLabel('2027-01-01T05:10:00Z', Date.parse('2027-01-01T04:50:00Z')), 'Завтра, 00:10');
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('shortcuts fill local time across midnight and the year boundary', () => {
  const now = new Date(2026, 11, 31, 23, 45, 28).getTime();
  assert.equal(localMinute(suggestedMeetingTime('hour', now)), '2027-01-01T00:45');
  assert.equal(localMinute(suggestedMeetingTime('tomorrow', now)), '2027-01-01T19:00');
  const expected = new Date(2027, 0, 1, 19, 0);
  assert.equal(meetingStart('2027-01-01T19:00', now), expected.toISOString());
});

test('the picker limits calendar dates and submission enforces the exact 30-day server horizon', () => {
  const now = new Date(2026, 8, 1, 14, 30, 59).getTime();
  const end = now + 30 * 86400000;
  assert.deepEqual(meetingTimeRange(now), { min: '2026-09-01T00:00', max: '2026-10-01T23:59' });
  assert.equal(meetingStart(localMinute(new Date(end)), now), new Date(end - 59000).toISOString());
  for (const value of [localMinute(new Date(now)), localMinute(new Date(end + 60000)), '', '2026-09-31T12:00', '2026-09-02T12:00Z']) {
    assert.equal(meetingStart(value, now), null);
  }
});

test('a repeated local minute preserves the instant of the shortcut; a missing spring minute is rejected', () => {
  const priorZone = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const now = Date.parse('2026-11-01T05:30:45Z');
    const chosen = suggestedMeetingTime('hour', now);
    assert.equal(localMinute(chosen), '2026-11-01T01:30');
    assert.equal(meetingStart(localMinute(chosen), now, chosen), '2026-11-01T06:30:00.000Z');
    assert.equal(meetingStart('2026-11-01T01:20', now), '2026-11-01T06:20:00.000Z');
    assert.equal(meetingStart('2026-03-08T02:30', Date.parse('2026-03-07T10:00:00Z')), null);
  } finally {
    if (priorZone === undefined) delete process.env.TZ;
    else process.env.TZ = priorZone;
  }
});
