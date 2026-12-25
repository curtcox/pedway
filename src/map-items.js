// Adding things to a map's lists of pins, media and events, and what those lists say about
// channels. Everything here takes a map and returns new values; src/app.js applies them.
import { LIMITS } from './doc.js';
import { counted } from './text.js';

// A list's id prefix (none: its items bring their own), and when two items are the same thing.
const LISTS = {
  pins: { prefix: 'p', same: (a, b) => a.at === b.at && a.label === b.label },
  events: { prefix: 'e', same: (a, b) => a.title === b.title && a.start === b.start && a.at === b.at },
  media: { prefix: null, same: (a, b) => a.id === b.id },
};
const listOf = (map, key) => map[key] ?? [];

export const isFull = (map, key) => listOf(map, key).length >= LIMITS[key];

/** The next free id for a new pin or event: 'p3' for a third pin. */
export function nextId(map, key) {
  const list = listOf(map, key), { prefix } = LISTS[key], ids = new Set(list.map(item => item.id));
  let n = list.length + 1;
  while (ids.has(prefix + n)) n++;
  return prefix + n;
}

/** Adds something shared or posted: { list } with it, { there: true } when the map has it already, or { full: true }. */
export function withAdded(map, key, item) {
  const list = listOf(map, key), { prefix, same } = LISTS[key];
  if (list.some(value => same(value, item))) return { there: true };
  if (isFull(map, key)) return { full: true };
  return { list: [...list, prefix ? { ...item, id: nextId(map, key) } : item] };
}

/** What saving total posts into a map did, for people. */
export function savedPostsText({ total, added, dropped }) {
  if (!added && !dropped) return `All ${counted(total, 'post')} already on this map.`;
  const parts = [added && `Saved ${counted(added, 'post')} to this map`, dropped && `${dropped} did not fit under the ${LIMITS.media}-item limit`];
  return `${parts.filter(Boolean).join('; ')}.`;
}

/** The channels a map's pins and events name. */
export const channelsNamed = map => [...listOf(map, 'pins'), ...listOf(map, 'events')].map(item => item.ch).filter(Boolean);
/** What a map calls a spot channel: the label of its pin or the title of its event, or null. */
export const spotNameIn = (map, channel) => listOf(map, 'pins').find(pin => pin.ch === channel && pin.label)?.label
  ?? listOf(map, 'events').find(event => event.ch === channel && event.title)?.title ?? null;
