// Events in maps (docs/services-plan.md, E1): how an event's time reads, and the calendar
// file Add to calendar downloads, made in the browser with no service. Pure functions.
import { formatTime, toChicagoWall } from './chicago-time.js';
import { pinLocation } from './doc.js';

/** An event with no end lasts this long in calendars. */
export const DEFAULT_LENGTH_MS = 3600e3;

/** "Sat, Dec 12, 2026, 5:00 PM to 7:00 PM", in Chicago time; the end's date only when it differs. */
export function eventTimeText(event) {
  const start = formatTime(event.start);
  if (!event.end) return start;
  const sameDay = toChicagoWall(event.start).slice(0, 10) === toChicagoWall(event.end).slice(0, 10);
  const end = formatTime(event.end);
  return `${start} to ${sameDay ? end.replace(/^.*, /, '') : end}`;
}

/** Whether an event is over at now (its end, or its start when it has none). */
export const isPast = (event, now = Date.now()) => Date.parse(event.end ?? event.start) < now;

/** Events in time order, those still to come first. */
export function inOrder(events, now = Date.now()) {
  const byStart = (a, b) => Date.parse(a.start) - Date.parse(b.start);
  return [...events.filter(event => !isPast(event, now)).sort(byStart), ...events.filter(event => isPast(event, now)).sort(byStart)];
}

const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const escape = value => String(value).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// RFC 5545 lines are folded at 75 octets.
function fold(line) {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out = [];
  let current = '', size = 0;
  for (const char of line) {
    const width = new TextEncoder().encode(char).length;
    if (size + width > (out.length ? 74 : 75)) { out.push(current); current = ''; size = 0; }
    current += char; size += width;
  }
  out.push(current);
  return out.join('\r\n ');
}

/**
 * The .ics text for an event. place: its place's name, when known; link: the map's address,
 * so the calendar entry leads back to it. now stamps the file.
 */
export function eventCalendar(event, { place = null, link = null, now = Date.now() } = {}) {
  const [lat, lon] = pinLocation(event);
  const start = Date.parse(event.start), end = event.end ? Date.parse(event.end) : start + DEFAULT_LENGTH_MS;
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Pedway Tools//Events//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${event.id}-${stamp(start)}@pedway`,
    `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
    `SUMMARY:${escape(event.title)}`,
    ...(event.md ? [`DESCRIPTION:${escape(event.md)}`] : []),
    `LOCATION:${escape(place ?? `${lat.toFixed(5)}, ${lon.toFixed(5)}`)}`,
    `GEO:${lat.toFixed(6)};${lon.toFixed(6)}`,
    ...(link ? [`URL:${link}`] : []),
    'END:VEVENT', 'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** A file name for an event's calendar file: "lunch-on-the-pedway.ics". */
export const calendarFileName = event => `${event.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'event'}.ics`;
