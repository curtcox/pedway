// Reading what a photo, sound or video file says about itself before it is added
// to a map: the camera's time and position (EXIF), whether a video records where it
// was made, what kind a link points at, and which places are near a point.
// Pure functions over bytes and data, so they run under node:test too.
import { OSM_ID } from './identifiers.js';

/** HashBin's browser upload limit (docs/media-and-chat.md, M3). Files above it go in as links. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Photos are re-saved at most this many pixels on their long side. */
export const MAX_PHOTO_SIDE = 2048;

const ascii = (view, offset, length) => {
  let text = '';
  for (let i = 0; i < length && offset + i < view.byteLength; i++) {
    const code = view.getUint8(offset + i);
    if (code === 0) break;
    text += String.fromCharCode(code);
  }
  return text;
};

// One TIFF directory: tag → { type, count, offset of its value }.
function directory(view, tiff, at, little) {
  const entries = new Map();
  if (at < 0 || tiff + at + 2 > view.byteLength) return entries;
  const count = view.getUint16(tiff + at, little);
  const SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
  for (let i = 0; i < count; i++) {
    const entry = tiff + at + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little), type = view.getUint16(entry + 2, little), n = view.getUint32(entry + 4, little);
    const size = (SIZES[type] ?? 1) * n;
    entries.set(tag, { type, count: n, at: size <= 4 ? entry + 8 : tiff + view.getUint32(entry + 8, little) });
  }
  return entries;
}
const rational = (view, at, little) => { const d = view.getUint32(at + 4, little); return d ? view.getUint32(at, little) / d : NaN; };
function degrees(view, entry, little) {
  if (!entry || entry.type !== 5 || entry.count < 3 || entry.at + 24 > view.byteLength) return NaN;
  const [d, m, s] = [0, 8, 16].map(step => rational(view, entry.at + step, little));
  return d + m / 60 + s / 3600;
}

/**
 * What a JPEG's EXIF block says: { time: 'YYYY-MM-DDTHH:MM:SS' (camera clock, no zone),
 * offset: '+HH:MM' when the camera wrote one, lat, lon }. Any field may be missing;
 * a file that is not a JPEG, or has no EXIF, gives {}.
 */
export function readExif(buffer) {
  try {
    const view = new DataView(buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
    if (view.getUint16(0) !== 0xffd8) return {};
    let at = 2;
    while (at + 4 <= view.byteLength) {
      const marker = view.getUint16(at), length = view.getUint16(at + 2);
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return {};
      if (marker === 0xffe1 && ascii(view, at + 4, 4) === 'Exif') return exifBlock(view, at + 10);
      at += 2 + length;
    }
  } catch { /* damaged or truncated: treat as no EXIF */ }
  return {};
}
function exifBlock(view, tiff) {
  const order = view.getUint16(tiff);
  if (order !== 0x4949 && order !== 0x4d4d) return {};
  const little = order === 0x4949;
  const ifd0 = directory(view, tiff, view.getUint32(tiff + 4, little), little);
  const pointer = tag => ifd0.has(tag) ? view.getUint32(ifd0.get(tag).at, little) : -1;
  const exif = directory(view, tiff, pointer(0x8769), little), gps = directory(view, tiff, pointer(0x8825), little);
  const text = (dir, tag) => dir.has(tag) && dir.get(tag).type === 2 ? ascii(view, dir.get(tag).at, dir.get(tag).count).trim() : '';
  const result = {};
  const stamp = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(text(exif, 0x9003) || text(ifd0, 0x0132));
  if (stamp && stamp[1] !== '0000') result.time = `${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4]}:${stamp[5]}:${stamp[6]}`;
  const offset = text(exif, 0x9011);
  if (/^[+-]\d{2}:\d{2}$/.test(offset)) result.offset = offset;
  const lat = degrees(view, gps.get(2), little), lon = degrees(view, gps.get(4), little);
  if (Number.isFinite(lat) && Number.isFinite(lon) && !(lat === 0 && lon === 0)) {
    result.lat = text(gps, 1) === 'S' ? -lat : lat;
    result.lon = text(gps, 3) === 'W' ? -lon : lon;
  }
  return result;
}

// Metadata atoms in MP4 and QuickTime files that hold where a video was made:
// ©xyz (ISO 6709 in udta), loci (3GPP), and Apple's com.apple.quicktime.location.ISO6709 key.
const LOCATION_MARKS = [[0xa9, 0x78, 0x79, 0x7a], [...'loci'].map(c => c.charCodeAt(0)), [...'location.ISO6709'].map(c => c.charCodeAt(0))];
/** True when an MP4 or QuickTime file's metadata (its moov box) records a location. */
export function videoHasLocation(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.length) {
    let size = view.getUint32(at), header = 8;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (size === 1) { if (at + 16 > bytes.length) break; size = Number(view.getBigUint64(at + 8)); header = 16; }
    else if (size === 0) size = bytes.length - at;
    if (size < header) break;
    if (type === 'moov') return LOCATION_MARKS.some(mark => contains(bytes.subarray(at + header, Math.min(bytes.length, at + size)), mark));
    at += size;
  }
  return false;
}
function contains(bytes, mark) {
  outer: for (let i = 0; i + mark.length <= bytes.length; i++) {
    for (let j = 0; j < mark.length; j++) if (bytes[i + j] !== mark[j]) continue outer;
    return true;
  }
  return false;
}

/** 'video/webm;codecs=vp8,opus' → 'video/webm'. */
export const baseType = type => String(type ?? '').split(';')[0].trim().toLowerCase();
const EXT_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
const TYPE_EXTS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a',
  'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/webm': 'webm', 'audio/wav': 'wav', 'audio/flac': 'flac', 'video/mp4': 'mp4',
  'video/quicktime': 'mov', 'video/webm': 'webm' };
/** The file name's extension, lower case, when it is one this app knows. */
export function extensionOf(name) {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(String(name ?? ''))?.[1]?.toLowerCase();
  return ext && EXT_TYPES[ext] ? ext : '';
}
/** A file's type from its own type, or failing that its name. */
export const typeOfFile = (type, name) => baseType(type) || EXT_TYPES[extensionOf(name)] || '';
/** The extension 256t.us should serve a type with (it picks the Content-Type from it). */
export const extensionFor = type => TYPE_EXTS[baseType(type)] ?? '';
/** photo, audio or video for a MIME type; null for anything else. */
export function kindOfType(type) {
  const family = baseType(type).split('/')[0];
  return { image: 'photo', audio: 'audio', video: 'video' }[family] ?? null;
}

const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com)$/i, AUDIO_HOSTS = /(^|\.)(soundcloud\.com)$/i, PHOTO_HOSTS = /(^|\.)(flickr\.com)$/i;
/** What a pasted link most likely shows: photo, audio, video, or a plain link. */
export function kindOfUrl(value) {
  let url;
  try { url = new URL(value); } catch { return 'link'; }
  const fromType = kindOfType(EXT_TYPES[extensionOf(url.pathname)] ?? '');
  if (fromType) return fromType;
  if (VIDEO_HOSTS.test(url.hostname)) return 'video';
  if (AUDIO_HOSTS.test(url.hostname)) return 'audio';
  if (PHOTO_HOSTS.test(url.hostname)) return 'photo';
  return 'link';
}

// Distances in metres on Chicago's latitude: good to a few metres across downtown.
const metres = (lat1, lon1, lat2, lon2) => Math.hypot((lat1 - lat2) * 111000, (lon1 - lon2) * 82800);
function inside([lon, lat], ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
function polygons(geometry) {
  if (geometry.type === 'Polygon') return [geometry.coordinates];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates;
  return [];
}
// How far a feature is from a point: 0 inside a building, else to its nearest corner or its point.
function distanceTo(feature, lat, lon) {
  const { geometry } = feature;
  if (geometry.type === 'Point') return metres(lat, lon, geometry.coordinates[1], geometry.coordinates[0]);
  let best = Infinity;
  for (const polygon of polygons(geometry)) {
    if (inside([lon, lat], polygon[0])) return 0;
    for (const [plon, plat] of polygon[0]) best = Math.min(best, metres(lat, lon, plat, plon));
  }
  return best;
}

/**
 * Named places near a point, nearest first: [{ id, name, distance }]. features are
 * GeoJSON features with an id and properties.name (places, stations, entrances,
 * buildings); a point inside a building counts as 0 m from it.
 */
export function nearbyPlaces(features, lat, lon, { within = 150, limit = 12 } = {}) {
  // One OSM object can be both a place (a point) and a building (its outline): keep the nearer reading.
  const best = new Map();
  for (const feature of features) {
    const name = feature?.properties?.name, id = feature?.id;
    if (!name || typeof id !== 'string' || !OSM_ID.test(id)) continue;
    const distance = Math.round(distanceTo(feature, lat, lon));
    if (distance <= within && !(best.get(id)?.distance <= distance)) best.set(id, { id, name, distance });
  }
  return [...best.values()].sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name)).slice(0, limit);
}
