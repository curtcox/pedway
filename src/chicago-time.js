// Every time the app says or asks for is Chicago's, wherever the reader is: the one place
// that names the time zone. Pure functions, shared by the app and the unit tests.
export const TIME_ZONE = 'America/Chicago';

/** A moment (ms or a date text) in words, with Intl.DateTimeFormat's options. */
export const chicagoText = (time, options) => new Date(time).toLocaleString('en-US', { timeZone: TIME_ZONE, ...options });

const chicago = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, weekday: 'short', month: 'short', day: 'numeric',
  year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** The item's time as Chicago clock time: "Sat, Nov 28, 2026, 5:05 PM", the same in every browser. */
export function formatTime(time) {
  const part = Object.fromEntries(chicago.formatToParts(new Date(time)).map(({ type, value }) => [type, value]));
  return `${part.weekday}, ${part.month} ${part.day}, ${part.year}, ${part.hour}:${part.minute} ${part.dayPeriod}`;
}

// Chicago clock time and the instants it names. A datetime-local field shows wall
// time with no zone, and an item's time must carry its offset (docs/media-and-chat.md).
const offsets = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' });
const walls = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** Chicago's offset from UTC at an instant, in minutes (-360 in winter, -300 in summer). */
export function chicagoOffsetMinutes(ms) {
  const name = offsets.formatToParts(new Date(ms)).find(part => part.type === 'timeZoneName').value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  return match ? (match[1] === '-' ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}
const offsetText = minutes => `${minutes < 0 ? '-' : '+'}${String(Math.floor(Math.abs(minutes) / 60)).padStart(2, '0')}:${String(Math.abs(minutes) % 60).padStart(2, '0')}`;
/** '2026-11-28T17:05' (Chicago wall time, seconds optional) → '2026-11-28T17:05:00-06:00'. */
export function fromChicagoWall(wall) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(wall);
  if (!match) throw new Error('Time must look like 2026-11-28T17:05.');
  const [, y, mo, d, h, mi, s = '00'] = match;
  const asUtc = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  let offset = chicagoOffsetMinutes(asUtc);
  offset = chicagoOffsetMinutes(asUtc - offset * 60000);
  return `${y}-${mo}-${d}T${h}:${mi}:${s}${offsetText(offset)}`;
}
/** An instant as Chicago wall time for a datetime-local field: '2026-11-28T17:05'. */
export function toChicagoWall(time) {
  const part = Object.fromEntries(walls.formatToParts(new Date(time)).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}
