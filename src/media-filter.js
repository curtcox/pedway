// Which of a map's media items a filter matches (docs/media-and-chat.md, M5). Pure
// functions, shared by the Media panel, the map layer and the unit tests. A filter lives
// in the map document as map.filter (normalizeFilter in src/doc.js), so it travels in links.
import { decodeGeohash } from './geo/geohash.js';
import { fromChicagoWall, toChicagoWall } from './chicago-time.js';

const HOUR = 3600e3, DAY = 24 * HOUR;

/** The key a publisher is filtered by: '@alice' for a handle, else the name, else '' (no name). */
export function publisherKey(by) {
  if (by?.handle) return '@' + by.handle;
  return by?.name ?? '';
}

/** Midnight in Chicago at the start of the day `days` after the Chicago day holding ms. */
export function chicagoMidnight(ms, days = 0) {
  const [y, m, d] = toChicagoWall(ms).slice(0, 10).split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  return Date.parse(fromChicagoWall(`${day}T00:00`));
}

/** The instants a filter's time covers, [from, to) in ms; either end may be infinite. */
// "In the last hour" and "in the last 7 days" end now, give or take a camera clock a minute fast.
export function timeRange(filter, now = Date.now()) {
  switch (filter.when) {
    case 'hour': return [now - HOUR, now + 60e3];
    case 'today': return [chicagoMidnight(now), chicagoMidnight(now, 1)];
    case 'week': return [now - 7 * DAY, now + 60e3];
    default: return [filter.from ? Date.parse(filter.from) : -Infinity, filter.to ? Date.parse(filter.to) : Infinity];
  }
}

/** Minutes since Chicago midnight at an instant: 17:05 → 1025. */
export function chicagoMinutes(time) {
  const [h, m] = toChicagoWall(time).slice(11, 16).split(':').map(Number);
  return h * 60 + m;
}
const minutesOf = clock => { const [h, m] = clock.split(':').map(Number); return h * 60 + m; };
/** Whether a clock time falls in [start, end); a window like 22:00–02:00 runs past midnight. */
export function inDaytime(minutes, [start, end]) {
  const a = minutesOf(start), b = minutesOf(end);
  return a < b ? minutes >= a && minutes < b : minutes >= a || minutes < b;
}

/** Metres between two points, close enough for a city (equirectangular). */
export function metresBetween([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180, x = (lon2 - lon1) * rad * Math.cos(((lat1 + lat2) / 2) * rad), y = (lat2 - lat1) * rad;
  return Math.hypot(x, y) * 6371e3;
}

/**
 * Whether an item matches. inView(lat, lon) answers for the default where (the current
 * view); pass null to ignore it, as the map does (a marker outside the view is not drawn
 * anyway). now is the viewer's clock, for when: 'hour' and the like. onlyFollowing is a
 * viewer-side toggle (never in map.filter) matching only followed or own handles.
 */
export function matches(item, filter = {}, { now = Date.now(), inView = null, onlyFollowing = false, follows = [], handle = null } = {}) {
  if (filter.kinds && !filter.kinds.includes(item.kind)) return false;
  const at = Date.parse(item.time), [from, to] = timeRange(filter, now);
  if (at < from || at >= to) return false;
  if (filter.daytime && !inDaytime(chicagoMinutes(item.time), filter.daytime)) return false;
  if (filter.level && item.level !== filter.level) return false;
  if (filter.by && !filter.by.includes(publisherKey(item.by))) return false;
  if (onlyFollowing) {
    const who = item.by?.handle;
    if (!who || (who !== handle && !follows.includes(who))) return false;
  }
  const { lat, lon } = decodeGeohash(item.at);
  switch (filter.where) {
    case 'all': break;
    case 'place': if (item.place !== filter.place) return false; break;
    case 'near': {
      const centre = decodeGeohash(filter.near);
      if (metresBetween([lat, lon], [centre.lat, centre.lon]) > filter.r) return false;
      break;
    }
    default: if (inView && !inView(lat, lon)) return false;
  }
  return true;
}

/** The matching items, oldest first (ties by id, so the order never shifts). */
export function filterMedia(items, filter, context) {
  return items.filter(item => matches(item, filter, context)).sort((a, b) => Date.parse(a.time) - Date.parse(b.time) || (a.id < b.id ? -1 : 1));
}

/** Whether a filter hides any markers: everything but where: 'all' (the list's own scope) does. */
export function isFiltering(filter = {}) {
  return Object.keys(filter).some(key => key !== 'where') || filter.where === 'place' || filter.where === 'near';
}
