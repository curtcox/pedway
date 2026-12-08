// Archives beyond 30 days (docs/media-and-chat.md, C7): builds a Pedway map document
// from a publisher's own posts so it can be downloaded as a file or published to HashBin
// and linked from their profile topic.
import { decodePost } from './channels.js';
import { LIMITS, mediaLocation, defaultMap, normalizeMediaItem } from './doc.js';
import { LOOP_CENTER, DEFAULT_ZOOM } from './map-defaults.js';

/**
 * Collects one handle's posts from SubEtha envelopes, oldest first, deduplicated by item id,
 * keeping the newest LIMITS.media (200) items when there are more.
 */
export function archiveItems(envelopes, handle) {
  const byId = new Map();
  for (const envelope of envelopes) {
    const post = decodePost(envelope);
    if (!post || post.handle !== handle) continue;
    // If a post was retried and appeared twice with the same item id, keep the newer envelope.
    const prev = byId.get(post.item.id);
    if (!prev || post.id > prev.id) byId.set(post.item.id, post);
  }
  const ordered = [...byId.values()]
    .sort((a, b) => Date.parse(a.item.time) - Date.parse(b.item.time) || (a.id < b.id ? -1 : 1));
  const dropped = Math.max(0, ordered.length - LIMITS.media);
  const items = ordered.slice(-LIMITS.media).map(post => normalizeMediaItem(post.item));
  return { items, dropped };
}

/**
 * Builds a Pedway map document holding `handle`'s posts, ready to serialize with
 * urlState.documents.serialize(doc) or export as GeoJSON. Returns { doc, count, dropped }.
 */
export function buildArchiveDoc({ envelopes = [], handle, name = '' } = {}) {
  const { items, dropped } = archiveItems(envelopes, handle);
  const title = (name ? `${name}’s Pedway archive` : `@${handle}’s Pedway archive`).slice(0, LIMITS.title);
  let center = [...LOOP_CENTER];
  if (items.length) {
    let lat = 0, lon = 0;
    for (const item of items) { const [y, x] = mediaLocation(item); lat += y; lon += x; }
    center = [Math.round((lat / items.length) * 1e5) / 1e5, Math.round((lon / items.length) * 1e5) / 1e5];
  }
  const map = { ...defaultMap(), view: { c: center, z: DEFAULT_ZOOM }, media: items };
  return { doc: { src: title, map }, count: items.length, dropped };
}
