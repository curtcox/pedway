// Viewer-side moderation lists (docs/media-and-chat.md, C5): exporting and importing
// muted handles, hidden channel posts, hidden map items, and hidden media kinds.
// Lists are shared manually as files and never applied automatically.
import { MEDIA_KINDS } from './doc.js';

const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{1,32}$/;
const KIND_SET = new Set(MEDIA_KINDS);

export const MODERATION_LIMITS = Object.freeze({ mutes: 500, hidden: 1000, hiddenItems: 1000 });
export const MAX_MODERATION_BYTES = 256 * 1024;

const cleanList = (values, pattern, limit) => Array.isArray(values)
  ? [...new Set(values.filter(value => typeof value === 'string' && pattern.test(value)))].slice(-limit)
  : [];
const cleanKinds = values => Array.isArray(values)
  ? [...new Set(values.filter(value => typeof value === 'string' && KIND_SET.has(value)))]
  : [];

/** Builds the JSON object written by Export lists (.json). */
export function exportModeration({ mutes = [], hidden = [], hiddenItems = [], hiddenKinds = [] } = {}) {
  return {
    pedway: 'moderation',
    v: 1,
    mutes: cleanList(mutes, HANDLE, MODERATION_LIMITS.mutes),
    hidden: cleanList(hidden, MESSAGE_ID, MODERATION_LIMITS.hidden),
    hiddenItems: cleanList(hiddenItems, ITEM_ID, MODERATION_LIMITS.hiddenItems),
    hiddenKinds: cleanKinds(hiddenKinds),
  };
}

/**
 * Reads an exported moderation file. Throws a clear message if it is not a Pedway
 * moderation list; unknown or invalid entries inside valid arrays are silently skipped.
 */
export function parseModeration(text) {
  if (typeof text !== 'string' || text.length > MAX_MODERATION_BYTES) throw new Error('This file is too large to be a moderation list.');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.pedway !== 'moderation' || data.v !== 1) {
    throw new Error('This file is not a Pedway moderation list.');
  }
  return {
    mutes: cleanList(data.mutes, HANDLE, MODERATION_LIMITS.mutes),
    hidden: cleanList(data.hidden, MESSAGE_ID, MODERATION_LIMITS.hidden),
    hiddenItems: cleanList(data.hiddenItems, ITEM_ID, MODERATION_LIMITS.hiddenItems),
    hiddenKinds: cleanKinds(data.hiddenKinds),
  };
}

/** Merges or replaces current lists with imported ones, within each list's limit. */
export function mergeModeration(current, incoming, { mode = 'merge' } = {}) {
  if (mode === 'replace') {
    return {
      mutes: cleanList(incoming.mutes, HANDLE, MODERATION_LIMITS.mutes),
      hidden: cleanList(incoming.hidden, MESSAGE_ID, MODERATION_LIMITS.hidden),
      hiddenItems: cleanList(incoming.hiddenItems, ITEM_ID, MODERATION_LIMITS.hiddenItems),
      hiddenKinds: cleanKinds(incoming.hiddenKinds),
    };
  }
  return {
    mutes: cleanList([...(current.mutes ?? []), ...(incoming.mutes ?? [])], HANDLE, MODERATION_LIMITS.mutes),
    hidden: cleanList([...(current.hidden ?? []), ...(incoming.hidden ?? [])], MESSAGE_ID, MODERATION_LIMITS.hidden),
    hiddenItems: cleanList([...(current.hiddenItems ?? []), ...(incoming.hiddenItems ?? [])], ITEM_ID, MODERATION_LIMITS.hiddenItems),
    hiddenKinds: cleanKinds([...(current.hiddenKinds ?? []), ...(incoming.hiddenKinds ?? [])]),
  };
}

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Plain-English summary of what a moderation list contains, for the import confirmation. */
export function moderationSummary({ mutes = [], hidden = [], hiddenItems = [], hiddenKinds = [] } = {}) {
  const parts = [
    mutes.length && plural(mutes.length, 'muted person', 'muted people'),
    hidden.length && plural(hidden.length, 'hidden post'),
    hiddenItems.length && plural(hiddenItems.length, 'hidden map item'),
    hiddenKinds.length && plural(hiddenKinds.length, 'hidden media kind'),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'nothing';
}
