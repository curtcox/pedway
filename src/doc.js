// The shareable map document: everything a link carries.
import { encodeGeohash, decodeGeohash, GEOHASH_PATTERN } from './geo/geohash.js';
import { LOOP_CENTER, DEFAULT_ZOOM, MIN_ZOOM, MAX_ZOOM, CHICAGO_BOUNDS } from './map-defaults.js';
import { OVERLAY_DEFAULTS } from './map-layers.js';
import { isCID } from './kit.js';

export const LAYERS = Object.freeze({
  pedway: true, access: true, cta: true, metra: true, restroom: true,
  food: false, store: false, museum: false, park: false, media: true, events: true, posts: true, unread: true,
  green: true, water: true, streets: true, rail: true, buildings: true, labels: true,
});
// Where the base map comes from (BASE_MODES in map-layers.js).
export const BASES = Object.freeze(['both', 'local', 'osm', 'none']);
// Coordinate overlays: latitude/longitude, geohash, USNG, and the address grid with corners.
export const OVERLAYS = OVERLAY_DEFAULTS;
export const LEVELS = Object.freeze(['both', 'pedway', 'street']);
export const ICONS = Object.freeze(['pin', 'star', 'door', 'train', 'food', 'restroom', 'info', 'flag']);
export const DEFAULT_PIN = Object.freeze({ label: '', icon: 'pin', color: '#c0392b', md: '' });
export const LIMITS = Object.freeze({ title: 120, pins: 200, label: 80, md: 10000, id: 16,
  media: 200, mediaId: 32, mediaText: 1000, name: 80, url: 2000, filterBy: 50, follow: 50, events: 100, eventMd: 2000 });
// Media items: photos, sounds, videos, text and links tied to a time and a place (docs/media-and-chat.md).
export const MEDIA_KINDS = Object.freeze(['photo', 'audio', 'video', 'text', 'link']);
export const MEDIA_LEVELS = Object.freeze(['pedway', 'street']);
// The MIME family each kind's file must belong to, when the item says its type.
const KIND_TYPES = Object.freeze({ photo: 'image/', audio: 'audio/', video: 'video/' });
const ID = /^[A-Za-z0-9_-]+$/, COLOR = /^#[0-9a-f]{6}$/;
const MIME = /^[a-z]+\/[a-z0-9.+-]{1,60}$/, EXT = /^[a-z0-9]{1,8}$/, HANDLE = /^[A-Za-z0-9_-]{1,64}$/;
// An OpenStreetMap node, way or relation id, as the data snapshot writes them (w114824291 is Macy's).
const OSM_ID = /^[nwr][1-9][0-9]{0,12}$/;
// A SubEtha channel topic in Pedway's namespace (src/channels.js), and a message id (a ULID).
const POST_TOPIC = /^@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/pedway_(?:[pgst]-[A-Za-z0-9-]{1,54}|shared)$/;
const MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const SUBETHA_HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
// A date and time with its offset from UTC, to the minute or the second.
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/;

const fail = message => { throw new Error(message); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const round = (value, places) => Math.round(value * 10 ** places) / 10 ** places;
function only(value, keys, what) {
  // A field this version does not know usually means a map made with a newer version.
  for (const key of Object.keys(value)) if (!keys.includes(key)) fail(`Unknown ${what} field: ${key}. If this map was made with a newer version of Pedway Tools, reload the page to update.`);
}
export function inChicago(lat, lon) {
  const [[south, west], [north, east]] = CHICAGO_BOUNDS;
  return lat >= south && lat <= north && lon >= west && lon <= east;
}
function text(value, max, what) {
  if (value === undefined) return '';
  if (typeof value !== 'string') fail(`${what} must be text.`);
  if (value.length > max) fail(`${what} is longer than ${max} characters.`);
  return value;
}

export function defaultMap() {
  return { view: { c: [...LOOP_CENTER], z: DEFAULT_ZOOM }, level: 'both', base: 'both', layers: { ...LAYERS }, overlays: { ...OVERLAYS }, pins: [], media: [], gps: false };
}

function normalizeView(view = {}) {
  if (!plain(view)) fail('Map view must be an object.');
  only(view, ['c', 'z'], 'view');
  const c = view.c ?? LOOP_CENTER, z = view.z ?? DEFAULT_ZOOM;
  if (!Array.isArray(c) || c.length !== 2 || !c.every(Number.isFinite)) fail('Map centre must be [latitude, longitude].');
  if (!inChicago(c[0], c[1])) fail('Map centre is outside the Chicago area.');
  if (!Number.isInteger(z) || z < MIN_ZOOM || z > MAX_ZOOM) fail(`Zoom must be a whole number from ${MIN_ZOOM} to ${MAX_ZOOM}.`);
  return { c: [round(c[0], 5), round(c[1], 5)], z };
}

// A record of on/off switches: only known keys, each true or false, defaults filled in.
function normalizeSwitches(value = {}, defaults, what) {
  if (!plain(value)) fail(`${what[0].toUpperCase()}${what.slice(1)}s must be an object.`);
  only(value, Object.keys(defaults), what);
  const result = { ...defaults };
  for (const [key, on] of Object.entries(value)) {
    if (typeof on !== 'boolean') fail(`${what[0].toUpperCase()}${what.slice(1)} ${key} must be true or false.`);
    result[key] = on;
  }
  return result;
}

export const PIN_CHANNEL = /^(?:p-[nwr][1-9][0-9]{0,12}|g-[0-9b-hjkmnp-z]{7}|s-[0-9b-hjkmnp-z]{9})$/;
export function normalizePin(pin) {
  if (!plain(pin)) fail('Each pin must be an object.');
  only(pin, ['id', 'at', 'label', 'icon', 'color', 'md', 'ch'], 'pin');
  if (typeof pin.id !== 'string' || !ID.test(pin.id) || pin.id.length > LIMITS.id) fail('Pin id must be 1 to 16 letters, digits, - or _.');
  if (typeof pin.at !== 'string' || !GEOHASH_PATTERN.test(pin.at) || pin.at.length < 5) fail(`Pin ${pin.id} needs a geohash location of at least 5 characters.`);
  const { lat, lon } = decodeGeohash(pin.at);
  if (!inChicago(lat, lon)) fail(`Pin ${pin.id} is outside the Chicago area.`);
  const icon = pin.icon ?? DEFAULT_PIN.icon, color = (pin.color ?? DEFAULT_PIN.color).toLowerCase();
  if (!ICONS.includes(icon)) fail(`Pin ${pin.id} has an unknown icon.`);
  if (!COLOR.test(color)) fail(`Pin ${pin.id} colour must look like #rrggbb.`);
  // A pin's channel (docs/services-plan.md, C8): a place, area or spot, so whoever opens the map finds it.
  if (pin.ch !== undefined && (typeof pin.ch !== 'string' || !PIN_CHANNEL.test(pin.ch))) fail(`Pin ${pin.id} channel must be a place, area or spot channel.`);
  return { id: pin.id, at: pin.at, label: text(pin.label, LIMITS.label, 'Pin label'), icon, color, md: text(pin.md, LIMITS.md, 'Pin note'),
    ...(pin.ch ? { ch: pin.ch } : {}) };
}

function wholeNumber(value, max, what) {
  if (!Number.isInteger(value) || value < 1 || value > max) fail(`${what} must be a whole number from 1 to ${max}.`);
  return value;
}
// Where a media item's file is: a HashBin CID, or any other http(s) link.
function normalizeSource(src, kind, id) {
  if (!plain(src)) fail(`Media ${id} source must be an object.`);
  const type = src.type;
  if (type !== undefined && (typeof type !== 'string' || !MIME.test(type))) fail(`Media ${id} type must look like image/jpeg.`);
  if (type && KIND_TYPES[kind] && !type.startsWith(KIND_TYPES[kind])) fail(`Media ${id} is a ${kind} but its type is ${type}.`);
  if (src.cid !== undefined) {
    if (kind === 'link') fail(`Media ${id} is a link, so it needs a url, not a cid.`);
    only(src, ['cid', 'ext', 'type', 'size'], 'media source');
    if (!isCID(src.cid)) fail(`Media ${id} has an invalid HashBin CID.`);
    if (src.ext !== undefined && (typeof src.ext !== 'string' || !EXT.test(src.ext))) fail(`Media ${id} extension must be 1 to 8 lower-case letters or digits.`);
    const result = { cid: src.cid };
    if (src.ext !== undefined) result.ext = src.ext;
    if (type !== undefined) result.type = type;
    if (src.size !== undefined) result.size = wholeNumber(src.size, 2 ** 40, `Media ${id} size`);
    return result;
  }
  only(src, ['url', 'type'], 'media source');
  if (typeof src.url !== 'string' || src.url.length > LIMITS.url) fail(`Media ${id} needs a cid or a url of at most ${LIMITS.url} characters.`);
  let url;
  try { url = new URL(src.url); } catch { fail(`Media ${id} url is not a valid link.`); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') fail(`Media ${id} url must start with https:// or http://.`);
  if (url.username || url.password) fail(`Media ${id} url must not hold a user name or password.`);
  return type === undefined ? { url: src.url } : { url: src.url, type };
}

export function normalizeMediaItem(item) {
  if (!plain(item)) fail('Each media item must be an object.');
  only(item, ['id', 'kind', 'src', 'w', 'h', 'dur', 'at', 'level', 'place', 'time', 'by', 'text', 'from'], 'media');
  if (typeof item.id !== 'string' || !ID.test(item.id) || item.id.length > LIMITS.mediaId) fail(`Media id must be 1 to ${LIMITS.mediaId} letters, digits, - or _.`);
  const id = item.id;
  if (!MEDIA_KINDS.includes(item.kind)) fail(`Media ${id} kind must be ${MEDIA_KINDS.join(', ')}.`);
  if (typeof item.at !== 'string' || !GEOHASH_PATTERN.test(item.at) || item.at.length < 5) fail(`Media ${id} needs a geohash location of at least 5 characters.`);
  const { lat, lon } = decodeGeohash(item.at);
  if (!inChicago(lat, lon)) fail(`Media ${id} is outside the Chicago area.`);
  if (typeof item.time !== 'string' || !TIME.test(item.time) || !Number.isFinite(Date.parse(item.time))) fail(`Media ${id} time must look like 2026-11-28T17:05:00-06:00.`);
  const result = { id, kind: item.kind };
  if (item.src !== undefined) result.src = normalizeSource(item.src, item.kind, id);
  else if (item.kind !== 'text') fail(`Media ${id} is a ${item.kind}, so it needs a source.`);
  if (item.w !== undefined) result.w = wholeNumber(item.w, 100000, `Media ${id} width`);
  if (item.h !== undefined) result.h = wholeNumber(item.h, 100000, `Media ${id} height`);
  if (item.dur !== undefined) {
    if (!Number.isFinite(item.dur) || item.dur <= 0 || item.dur > 86400) fail(`Media ${id} duration must be up to 86,400 seconds.`);
    result.dur = round(item.dur, 1);
  }
  result.at = item.at;
  if (item.level !== undefined) {
    if (!MEDIA_LEVELS.includes(item.level)) fail(`Media ${id} level must be pedway or street.`);
    result.level = item.level;
  }
  if (item.place !== undefined) {
    if (typeof item.place !== 'string' || !OSM_ID.test(item.place)) fail(`Media ${id} place must be an OpenStreetMap id such as w114824291.`);
    result.place = item.place;
  }
  result.time = item.time;
  if (item.by !== undefined) {
    if (!plain(item.by)) fail(`Media ${id} publisher must be an object.`);
    only(item.by, ['name', 'handle'], 'media publisher');
    const by = {};
    if (item.by.name !== undefined) by.name = text(item.by.name, LIMITS.name, 'Publisher name');
    if (item.by.handle !== undefined) {
      if (typeof item.by.handle !== 'string' || !HANDLE.test(item.by.handle)) fail(`Media ${id} handle must be 1 to 64 letters, digits, - or _.`);
      by.handle = item.by.handle;
    }
    if (by.name || by.handle) result.by = by;
  }
  const caption = text(item.text, LIMITS.mediaText, 'Media text');
  if (caption) result.text = caption;
  else if (item.kind === 'text') fail(`Media ${id} is text, so it needs some.`);
  // The channel post an item was saved from (docs/media-and-chat.md, C1): in a map this is
  // the map author's claim, which the app can check against SubEtha while it keeps the post.
  if (item.from !== undefined) {
    if (!plain(item.from)) fail(`Media ${id} from must be an object.`);
    only(item.from, ['topic', 'id'], 'media from');
    if (typeof item.from.topic !== 'string' || !POST_TOPIC.test(item.from.topic)) fail(`Media ${id} from needs a Pedway channel such as @alice/pedway_p-w114824291.`);
    if (typeof item.from.id !== 'string' || !MESSAGE_ID.test(item.from.id)) fail(`Media ${id} from needs a SubEtha message id.`);
    result.from = { topic: item.from.topic, id: item.from.id };
  }
  return result;
}

// What the Media panel shows (docs/media-and-chat.md, M5). Every field is optional and an
// empty filter is left out of the map, so maps without one keep their links.
export const FILTER_WHEN = Object.freeze(['hour', 'today', 'week']);
export const FILTER_WHERE = Object.freeze(['all', 'place', 'near']);   // absent: the current view
export const FILTER_RADII = Object.freeze({ min: 10, max: 5000 });
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
export function normalizeFilter(filter = {}) {
  if (!plain(filter)) fail('Media filter must be an object.');
  only(filter, ['kinds', 'when', 'from', 'to', 'daytime', 'where', 'place', 'near', 'r', 'level', 'by'], 'filter');
  const result = {};
  if (filter.kinds !== undefined) {
    if (!Array.isArray(filter.kinds) || !filter.kinds.length || !filter.kinds.every(kind => MEDIA_KINDS.includes(kind))) fail(`Filter kinds must be a list of ${MEDIA_KINDS.join(', ')}.`);
    // In a fixed order, and left out when every kind is chosen.
    const kinds = MEDIA_KINDS.filter(kind => filter.kinds.includes(kind));
    if (kinds.length < MEDIA_KINDS.length) result.kinds = kinds;
  }
  if (filter.when !== undefined) {
    if (!FILTER_WHEN.includes(filter.when)) fail(`Filter when must be ${FILTER_WHEN.join(', ')}.`);
    if (filter.from !== undefined || filter.to !== undefined) fail('A filter has either when or from and to, not both.');
    result.when = filter.when;
  }
  for (const key of ['from', 'to']) {
    if (filter[key] === undefined) continue;
    if (typeof filter[key] !== 'string' || !TIME.test(filter[key]) || !Number.isFinite(Date.parse(filter[key]))) fail(`Filter ${key} must look like 2026-11-28T17:05:00-06:00.`);
    result[key] = filter[key];
  }
  if (result.from && result.to && Date.parse(result.from) >= Date.parse(result.to)) fail('Filter from must be before to.');
  if (filter.daytime !== undefined) {
    const daytime = filter.daytime;
    if (!Array.isArray(daytime) || daytime.length !== 2 || !daytime.every(clock => typeof clock === 'string' && CLOCK.test(clock)) || daytime[0] === daytime[1]) fail('Filter daytime must be two different times such as ["17:00", "19:30"].');
    result.daytime = [...daytime];
  }
  if (filter.where !== undefined) {
    if (!FILTER_WHERE.includes(filter.where)) fail(`Filter where must be ${FILTER_WHERE.join(', ')}.`);
    result.where = filter.where;
  }
  if ((filter.place !== undefined) !== (result.where === 'place')) fail('A filter has a place exactly when where is place.');
  if (filter.place !== undefined) {
    if (typeof filter.place !== 'string' || !OSM_ID.test(filter.place)) fail('Filter place must be an OpenStreetMap id such as w114824291.');
    result.place = filter.place;
  }
  if ((filter.near !== undefined || filter.r !== undefined) !== (result.where === 'near')) fail('A filter has near and r exactly when where is near.');
  if (result.where === 'near') {
    if (typeof filter.near !== 'string' || !GEOHASH_PATTERN.test(filter.near) || filter.near.length < 5) fail('Filter near needs a geohash of at least 5 characters.');
    const { lat, lon } = decodeGeohash(filter.near);
    if (!inChicago(lat, lon)) fail('Filter near is outside the Chicago area.');
    if (!Number.isInteger(filter.r) || filter.r < FILTER_RADII.min || filter.r > FILTER_RADII.max) fail(`Filter r must be a whole number of metres from ${FILTER_RADII.min} to ${FILTER_RADII.max}.`);
    result.near = filter.near; result.r = filter.r;
  }
  if (filter.level !== undefined) {
    if (!MEDIA_LEVELS.includes(filter.level)) fail('Filter level must be pedway or street.');
    result.level = filter.level;
  }
  if (filter.by !== undefined) {
    // '@handle', a name, or '' for items that name nobody (publisherKey in src/media-filter.js).
    if (!Array.isArray(filter.by) || !filter.by.length || filter.by.length > LIMITS.filterBy || !filter.by.every(key => typeof key === 'string' && key.length <= LIMITS.name + 1)) fail(`Filter by must be a list of 1 to ${LIMITS.filterBy} publishers.`);
    result.by = [...new Set(filter.by)];
  }
  return result;
}

// Events (docs/services-plan.md, E1): a title, a start (and maybe an end) with its UTC offset,
// a place on the map, a note, and maybe the channel where it is talked about.
export function normalizeEvent(event) {
  if (!plain(event)) fail('Each event must be an object.');
  only(event, ['id', 'title', 'start', 'end', 'at', 'place', 'md', 'ch'], 'event');
  if (typeof event.id !== 'string' || !ID.test(event.id) || event.id.length > LIMITS.id) fail('Event id must be 1 to 16 letters, digits, - or _.');
  const id = event.id;
  const title = text(event.title, LIMITS.title, `Event ${id} title`).trim();
  if (!title) fail(`Event ${id} needs a title.`);
  const when = key => {
    const value = event[key];
    if (typeof value !== 'string' || !TIME.test(value) || !Number.isFinite(Date.parse(value))) fail(`Event ${id} ${key} must look like 2026-11-28T17:05:00-06:00.`);
    return value;
  };
  const result = { id, title, start: when('start') };
  if (event.end !== undefined) {
    result.end = when('end');
    if (Date.parse(result.end) < Date.parse(result.start)) fail(`Event ${id} ends before it starts.`);
  }
  if (typeof event.at !== 'string' || !GEOHASH_PATTERN.test(event.at) || event.at.length < 5) fail(`Event ${id} needs a geohash location of at least 5 characters.`);
  const { lat, lon } = decodeGeohash(event.at);
  if (!inChicago(lat, lon)) fail(`Event ${id} is outside the Chicago area.`);
  result.at = event.at;
  if (event.place !== undefined) {
    if (typeof event.place !== 'string' || !OSM_ID.test(event.place)) fail(`Event ${id} place must be an OpenStreetMap id such as w114824291.`);
    result.place = event.place;
  }
  result.md = text(event.md, LIMITS.eventMd, `Event ${id} note`);
  if (event.ch !== undefined) {
    if (typeof event.ch !== 'string' || !PIN_CHANNEL.test(event.ch)) fail(`Event ${id} channel must be a place, area or spot channel.`);
    result.ch = event.ch;
  }
  return result;
}

export function normalizeMap(map = {}) {
  if (!plain(map)) fail('Map must be an object.');
  only(map, ['view', 'level', 'base', 'layers', 'overlays', 'pins', 'media', 'events', 'filter', 'follow', 'gps'], 'map');
  const level = map.level ?? 'both', base = map.base ?? 'both';
  if (!LEVELS.includes(level)) fail('Level must be both, pedway or street.');
  if (!BASES.includes(base)) fail(`Base map must be ${BASES.join(', ')}.`);
  const pins = map.pins ?? [];
  if (!Array.isArray(pins)) fail('Pins must be a list.');
  if (pins.length > LIMITS.pins) fail(`A map can have at most ${LIMITS.pins} pins.`);
  const normalized = pins.map(normalizePin), ids = new Set(normalized.map(pin => pin.id));
  if (ids.size !== normalized.length) fail('Pin ids must be unique.');
  const media = map.media ?? [];
  if (!Array.isArray(media)) fail('Media must be a list.');
  if (media.length > LIMITS.media) fail(`A map can have at most ${LIMITS.media} media items.`);
  const items = media.map(normalizeMediaItem);
  if (new Set(items.map(item => item.id)).size !== items.length) fail('Media ids must be unique.');
  const eventList = map.events ?? [];
  if (!Array.isArray(eventList)) fail('Events must be a list.');
  if (eventList.length > LIMITS.events) fail(`A map can have at most ${LIMITS.events} events.`);
  const events = eventList.map(normalizeEvent);
  if (new Set(events.map(event => event.id)).size !== events.length) fail('Event ids must be unique.');
  if (map.gps !== undefined && typeof map.gps !== 'boolean') fail('gps must be true or false.');
  const filter = normalizeFilter(map.filter);
  // A community list (docs/media-and-chat.md, C2): SubEtha handles the map suggests following.
  const follow = map.follow ?? [];
  if (!Array.isArray(follow) || follow.length > LIMITS.follow || !follow.every(handle => typeof handle === 'string' && SUBETHA_HANDLE.test(handle))) fail(`follow must be a list of at most ${LIMITS.follow} SubEtha handles such as alice.`);
  return { view: normalizeView(map.view), level, base, layers: normalizeSwitches(map.layers, LAYERS, 'layer'),
    overlays: normalizeSwitches(map.overlays, OVERLAYS, 'overlay'), pins: normalized, media: items, ...(events.length ? { events } : {}),
    ...(Object.keys(filter).length ? { filter } : {}), ...(follow.length ? { follow: [...new Set(follow)] } : {}), gps: map.gps ?? false };
}

export const type = Object.freeze({
  type: 'pedway-map',
  settingsKeys: [],
  fileName: 'pedway-map.json',
  contentType: 'application/json',
  // src is the map's title.
  normalize(value) {
    if (!plain(value)) fail('A map document must be an object.');
    only(value, ['src', 'map'], 'document');
    return { src: text(value.src, LIMITS.title, 'Title'), map: normalizeMap(value.map) };
  },
  isDefault(doc) {
    return JSON.stringify(doc.map) === JSON.stringify(normalizeMap(defaultMap()));
  },
});

export function pinAt(lat, lon, fields = {}) {
  return normalizePin({ ...DEFAULT_PIN, ...fields, at: encodeGeohash(lat, lon, 9) });
}
export function pinLocation(pin) { const { lat, lon } = decodeGeohash(pin.at); return [lat, lon]; }
export function mediaLocation(item) { const { lat, lon } = decodeGeohash(item.at); return [lat, lon]; }
