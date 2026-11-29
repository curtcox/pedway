// What a media item says about itself, in words: pure functions shared by the map
// layer, the file export and the unit tests (docs/media-and-chat.md).

export const CONTENT_HOST = '256t.us';
export const KIND_NAMES = Object.freeze({ photo: 'Photo', audio: 'Sound', video: 'Video', text: 'Note', link: 'Link' });

/** The address of the item's file: HashBin's content host for a CID, or its own link. Null for text. */
export function mediaUrl(item) {
  if (!item.src) return null;
  if (item.src.cid) return `https://${CONTENT_HOST}/${item.src.cid}${item.src.ext ? '.' + item.src.ext : ''}`;
  return item.src.url;
}

/** The host a viewer would contact by opening the item's file. */
export function mediaHost(item) {
  const url = mediaUrl(item);
  return url ? new URL(url).hostname : null;
}

const chicago = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', month: 'short', day: 'numeric',
  year: 'numeric', hour: 'numeric', minute: '2-digit' });
/** The item's time as Chicago clock time: "Sat, Nov 28, 2026, 5:05 PM", the same in every browser. */
export function formatTime(time) {
  const part = Object.fromEntries(chicago.formatToParts(new Date(time)).map(({ type, value }) => [type, value]));
  return `${part.weekday}, ${part.month} ${part.day}, ${part.year}, ${part.hour}:${part.minute} ${part.dayPeriod}`;
}

/** 42 → "0:42", 3725 → "1:02:05". */
export function formatDuration(seconds) {
  const whole = Math.round(seconds), h = Math.floor(whole / 3600), m = Math.floor(whole / 60) % 60, s = whole % 60;
  const pad = value => String(value).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** 812345 → "793 KB". */
export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** "Photo · 1600 × 1200 · 793 KB", or "" when the item says nothing more than its kind. */
export function mediaDetails(item) {
  const parts = [];
  if (item.w && item.h) parts.push(`${item.w} × ${item.h}`);
  if (item.dur) parts.push(formatDuration(item.dur));
  if (item.src?.size) parts.push(formatSize(item.src.size));
  return parts.join(' · ');
}

/** Who published it, as a map's author named them: "Alice (@alice)", or "". */
export function publisherName(by) {
  if (!by) return '';
  if (by.name && by.handle) return `${by.name} (@${by.handle})`;
  return by.name || `@${by.handle}`;
}

/** The marker's accessible name: "Photo, Sat, Nov 28, 2026, 5:05 PM". */
export function mediaTitle(item) { return `${KIND_NAMES[item.kind]}, ${formatTime(item.time)}`; }

// Chicago clock time and the instants it names. A datetime-local field shows wall
// time with no zone, and an item's time must carry its offset (docs/media-and-chat.md).
const offsets = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', timeZoneName: 'longOffset' });
const walls = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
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
/** The time a camera recorded, with its own offset when it wrote one, else read as Chicago time. */
export function cameraTime({ time, offset } = {}) {
  if (!time) return null;
  return offset ? `${time}${offset}` : fromChicagoWall(time);
}
/** A new media item id: 'm' and the time, then randomness, so items made on two phones never clash. */
export function newMediaId(now = Date.now(), random = Math.random) {
  return 'm' + now.toString(36) + Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0');
}
