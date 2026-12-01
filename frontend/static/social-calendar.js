export function canSaveMeeting(invite, now = Date.now()) {
  return invite?.status === 'accepted' && Date.parse(invite.startsAt) > now;
}

const utcStamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const escapeText = text => text.replaceAll('\\', '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[,;]/g, char => '\\' + char);

function foldLine(line) {
  const encoder = new TextEncoder();
  let folded = '', width = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (width + bytes > 75) {
      folded += '\r\n ';
      width = 1;
    }
    folded += char;
    width += bytes;
  }
  return folded;
}

export function meetingCalendarFile(invite, now = Date.now()) {
  if (!canSaveMeeting(invite, now)) return null;
  const start = utcStamp(new Date(invite.startsAt));
  const { name, lat, lon } = invite.place;
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Rhythm//Training meeting//RU', 'BEGIN:VEVENT',
    'UID:' + escapeText(invite.id) + '@meetings.rhythm.local', 'DTSTAMP:' + utcStamp(new Date(now)), 'DTSTART:' + start,
    'SUMMARY:Совместная тренировка', 'LOCATION:' + escapeText(name),
    'GEO:' + lat.toFixed(6) + ';' + lon.toFixed(6), 'CLASS:PRIVATE', 'END:VEVENT', 'END:VCALENDAR',
  ];
  return {
    blob: new Blob([lines.map(foldLine).join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' }),
    name: `rhythm-meeting-${start}.ics`,
  };
}
