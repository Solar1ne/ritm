const minute = 60_000;
const day = 24 * 60 * minute;
const pad = value => String(value).padStart(2, '0');

// datetime-local uses the device clock. Only the API payload uses UTC.
export function localMinute(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function meetingDateLabel(startsAt, now = Date.now()) {
  const start = new Date(startsAt);
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = start.toDateString();
  const clock = start.toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  if (date === today.toDateString()) return 'Сегодня, ' + clock;
  if (date === tomorrow.toDateString()) return 'Завтра, ' + clock;
  return start.toLocaleString('ru', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function meetingTimeRange(now = Date.now()) {
  // Native pickers compare wall-clock strings, which repeat when clocks go back.
  // Limit their dates and validate the exact instant on submission.
  return {
    min: localMinute(new Date(now)).slice(0, 10) + 'T00:00',
    max: localMinute(new Date(now + 30 * day)).slice(0, 10) + 'T23:59',
  };
}

export function suggestedMeetingTime(choice, now = Date.now()) {
  if (choice === 'hour') return new Date(Math.floor(now / minute) * minute + 60 * minute);
  if (choice !== 'tomorrow') return null;
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(19, 0, 0, 0);
  return next;
}

export function meetingStart(value, now = Date.now(), suggestion = null) {
  const fromShortcut = suggestion && localMinute(suggestion) === value;
  let date = fromShortcut ? suggestion : new Date(value);
  if (localMinute(date) !== value) return null;
  if (date.getTime() <= now && !fromShortcut) {
    // When the earlier occurrence has passed, the same minute may still be ahead.
    const offsetChange = new Date(date.getTime() + day).getTimezoneOffset() - date.getTimezoneOffset();
    const later = new Date(date.getTime() + offsetChange * minute);
    if (offsetChange > 0 && localMinute(later) === value) date = later;
  }
  return date.getTime() > now && date.getTime() <= now + 30 * day ? date.toISOString() : null;
}
