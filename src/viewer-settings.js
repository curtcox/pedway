// Settings that belong to whoever is looking at the map, not to the map itself.
// They stay in this browser and never travel in shared links.
import { FORMAT_IDS, DEFAULT_FORMAT } from './geo/formats.js';
import { MEDIA_KINDS } from './doc.js';
import { isCID } from './kit.js';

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

// Channels (docs/media-and-chat.md, C2 and C5): whom this viewer follows and mutes, posts
// they hid, and the SubEtha handle they post as. None of it travels in links.
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/, MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const list = (value, pattern, max) => Array.isArray(value) ? [...new Set(value.filter(entry => typeof entry === 'string' && pattern.test(entry)))].slice(-max) : [];
export const getFollows = () => list(read().follows, HANDLE, 500);
export const setFollows = handles => write({ follows: list(handles, HANDLE, 500) });
export const getMutes = () => list(read().mutes, HANDLE, 500);
export const setMutes = handles => write({ mutes: list(handles, HANDLE, 500) });
// The most recent 1,000 hidden posts; SubEtha keeps posts 30 days at most, so older ones go.
export const getHidden = () => list(read().hidden, MESSAGE_ID, 1000);
export const setHidden = ids => write({ hidden: list(ids, MESSAGE_ID, 1000) });
// Hidden map media items, hidden media kinds, and the viewer-side "only people I follow" toggle (C5, M5).
const ITEM_ID = /^[A-Za-z0-9_-]{1,32}$/;
export const getHiddenItems = () => list(read().hiddenItems, ITEM_ID, 1000);
export const setHiddenItems = ids => write({ hiddenItems: list(ids, ITEM_ID, 1000) });
const KIND_SET = new Set(MEDIA_KINDS);
export const getHiddenKinds = () => {
  const { hiddenKinds } = read();
  return Array.isArray(hiddenKinds) ? [...new Set(hiddenKinds.filter(kind => typeof kind === 'string' && KIND_SET.has(kind)))] : [];
};
export const setHiddenKinds = kinds => write({ hiddenKinds: [...new Set((kinds ?? []).filter(kind => typeof kind === 'string' && KIND_SET.has(kind)))] });
export const getOnlyFollowing = () => read().onlyFollowing === true;
export const setOnlyFollowing = on => write({ onlyFollowing: Boolean(on) });
// Hosted rooms this viewer joined (C6): full SubEtha topics such as '@alice/pedway_t-regulars'.
const ROOM_TOPIC = /^@[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/pedway_(?:p-[nwr][1-9][0-9]{0,12}|g-[0-9b-hjkmnp-z]{7}|s-[0-9b-hjkmnp-z]{9}|t-[a-z0-9](?:[a-z0-9-]{0,53}[a-z0-9])?)$/;
export const getRooms = () => list(read().rooms, ROOM_TOPIC, 50);
export const setRooms = rooms => write({ rooms: list(rooms, ROOM_TOPIC, 50) });
// Latest archive CID for this viewer's profile (C7).
export function getProfileArchive() { const { profileArchive } = read(); return typeof profileArchive === 'string' && isCID(profileArchive) ? profileArchive : null; }
export function setProfileArchive(cid) { write({ profileArchive: typeof cid === 'string' && isCID(cid) ? cid : null }); }
export function getHandle() { const { handle } = read(); return typeof handle === 'string' && HANDLE.test(handle) ? handle : null; }
export function setHandle(handle) { write({ handle: HANDLE.test(handle ?? '') ? handle : null }); }

// Channels this viewer follows and posts to (C2), oldest first. Both go into their profile.
const CHANNEL = /^(?:shared|p-[nwr][1-9][0-9]{0,12}|g-[0-9b-hjkmnp-z]{7}|s-[0-9b-hjkmnp-z]{9}|t-[a-z0-9](?:[a-z0-9-]{0,53}[a-z0-9])?)$/;
export const getChannels = () => list(read().channels, CHANNEL, 100);
export const setChannels = channels => write({ channels: list(channels, CHANNEL, 100) });
export const getPosted = () => list(read().posted, CHANNEL, 100);
/** Puts a channel last (most recent) in the list of those this viewer posted to. */
export const addPosted = channel => write({ posted: list([...getPosted().filter(value => value !== channel), channel], CHANNEL, 100) });
// Whether the profile is published as follows and posts change (the default), and what was last sent.
export const getProfileAuto = () => read().profileAuto !== false;
export const setProfileAuto = on => write({ profileAuto: Boolean(on) });
export function getProfileSent() {
  const { profileSent } = read();
  return profileSent && typeof profileSent.message === 'string' && Number.isFinite(profileSent.at) ? profileSent : null;
}
export const setProfileSent = sent => write({ profileSent: sent ? { message: String(sent.message), at: Number(sent.at) } : null });

// Names this viewer gave spot channels (C8): spots have none in the data. Sent in the profile.
const SPOT = /^s-[0-9b-hjkmnp-z]{9}$/, NAMES_LIMIT = 100;
export function getSpotNames() {
  const { spotNames } = read();
  if (!spotNames || typeof spotNames !== 'object') return {};
  return Object.fromEntries(Object.entries(spotNames).filter(([channel, name]) => SPOT.test(channel) && typeof name === 'string' && name.trim()).map(([c, n]) => [c, n.trim().slice(0, 80)]));
}
export function setSpotName(channel, name) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!SPOT.test(channel) || !clean) return false;
  const current = getSpotNames();
  if (current[channel] === clean) return false;
  delete current[channel];
  write({ spotNames: Object.fromEntries([...Object.entries(current), [channel, clean]].slice(-NAMES_LIMIT)) });
  return true;
}

// Unread posts (docs/services-plan.md, U): the newest message id seen in each channel. It
// stays on this device; nothing about reading travels anywhere.
const READ_LIMIT = 300;
export function getLastRead() {
  const { lastRead } = read();
  if (!lastRead || typeof lastRead !== 'object') return {};
  return Object.fromEntries(Object.entries(lastRead).filter(([channel, id]) => CHANNEL.test(channel) && MESSAGE_ID.test(id)));
}
/** Marks a channel read up to id; an older id changes nothing. Keeps the most recently read channels. */
export function markRead(channel, id) {
  if (!CHANNEL.test(channel) || !MESSAGE_ID.test(id ?? '')) return false;
  const current = getLastRead();
  if (current[channel] && current[channel] >= id) return false;
  delete current[channel];
  const entries = [...Object.entries(current), [channel, id]].slice(-READ_LIMIT);
  write({ lastRead: Object.fromEntries(entries) });
  return true;
}
