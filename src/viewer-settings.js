// Settings that belong to whoever is looking at the map, not to the map itself.
// They stay in this browser and never travel in shared links.
import { FORMAT_IDS, DEFAULT_FORMAT } from './geo/formats.js';

const KEY = 'pedway.viewer.v1';
function read() {
  try { const value = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return value && typeof value === 'object' ? value : {}; }
  catch { return {}; }
}
function write(changes) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...read(), ...changes })); } catch { /* private mode: keep it for this page only */ }
}

let format = FORMAT_IDS.includes(read().format) ? read().format : DEFAULT_FORMAT;
export const getFormat = () => format;
export function setFormat(id) {
  if (!FORMAT_IDS.includes(id)) return;
  format = id; write({ format: id });
}

// The layers and view this viewer last chose start every new, blank map.
// A shared link carries its own and overrides these.
export function getLayerDefaults() {
  const { layers, level, overlays, base } = read();
  const record = value => value && typeof value === 'object' ? value : null;
  return { layers: record(layers), overlays: record(overlays), level: typeof level === 'string' ? level : null, base: typeof base === 'string' ? base : null };
}
export function setLayerDefaults({ layers, level, overlays, base }) { write({ layers, level, overlays, base }); }

// The name this viewer last put on media they added (docs/media-and-chat.md, M2).
export function getPublisher() { const { publisher } = read(); return typeof publisher === 'string' ? publisher.slice(0, 80) : ''; }
export function setPublisher(name) { write({ publisher: String(name ?? '').slice(0, 80) }); }

// Whether HashBin media loads without a tap (docs/media-and-chat.md, M4): 'never' (the
// default), 'hashbin' (as soon as a popup opens) or 'ask' (once per page). Other hosts
// always wait for a tap.
export const AUTOLOAD = Object.freeze(['never', 'hashbin', 'ask']);
export function getAutoLoad() { const { autoload } = read(); return AUTOLOAD.includes(autoload) ? autoload : 'never'; }
export function setAutoLoad(value) { if (AUTOLOAD.includes(value)) write({ autoload: value }); }
