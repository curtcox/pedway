// Place and topic channels on SubEtha (docs/media-and-chat.md, C1). There is no shared
// account: a channel is a naming convention. Everyone who posts about Macy's posts to a
// topic of the same name in their own account, and the channel a viewer sees is the merge
// of that topic across the handles they follow. Pure functions, shared by the app and tests.
import { normalizeMediaItem } from './doc.js';
import { KIND_NAMES, publisherName } from './media.js';

export const NAMESPACE = 'pedway';
export const SUBETHA_ORIGIN = 'https://subetha.us';
/** SubEtha keeps a message's body to this many bytes. */
export const MAX_MESSAGE_BYTES = 4096;
// SubEtha's handles and topic names (its spec/schema/message.schema.json).
export const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const TOPIC = /^@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([A-Za-z0-9_-]{1,64})$/;
const MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const OSM_ID = /^[nwr][1-9][0-9]{0,12}$/, GEOHASH7 = /^[0-9bcdefghjkmnpqrstuvwxyz]{7}$/;
const PREFIX = `${NAMESPACE}_`;
// The longest slug that still fits SubEtha's 64-character topic names.
const SLUG_MAX = 64 - PREFIX.length - 2;

/** 'Lost & Found!' → 'lost-found'. */
export function slugify(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
}

/** Channels within a publisher's namespace: a place, an area with no place, or a topic. */
export const placeChannel = osmId => { if (!OSM_ID.test(osmId)) throw new Error('A place channel needs an OpenStreetMap id.'); return `p-${osmId}`; };
export const areaChannel = geohash => { if (!GEOHASH7.test(geohash)) throw new Error('An area channel needs a 7-character geohash.'); return `g-${geohash}`; };
export const topicChannel = name => { const slug = slugify(name); if (!slug) throw new Error('A topic channel needs a name.'); return `t-${slug}`; };
export const PROFILE = 'profile', REMINDERS = 'reminders';

/** '@alice/pedway_p-w114824291'. */
export function topicName(handle, channel) {
  if (!HANDLE.test(handle)) throw new Error('A SubEtha handle is 1 to 39 lower-case letters, digits and hyphens.');
  const topic = `@${handle}/${PREFIX}${channel}`;
  if (!TOPIC.test(topic)) throw new Error(`Not a SubEtha topic name: ${topic}`);
  return topic;
}

/**
 * '@alice/pedway_p-w114824291' → { handle: 'alice', channel: 'p-w114824291', kind: 'place', key: 'w114824291' }.
 * kind is 'place', 'area', 'topic', 'profile' or 'reminders'. Null for any other topic.
 */
export function parseTopic(topic) {
  const match = TOPIC.exec(String(topic));
  if (!match || !match[2].startsWith(PREFIX)) return null;
  const handle = match[1], channel = match[2].slice(PREFIX.length);
  if (channel === PROFILE || channel === REMINDERS) return { handle, channel, kind: channel, key: null };
  const [, kind, key] = /^([pgt])-(.+)$/.exec(channel) ?? [];
  if (kind === 'p' && OSM_ID.test(key)) return { handle, channel, kind: 'place', key };
  if (kind === 'g' && GEOHASH7.test(key)) return { handle, channel, kind: 'area', key };
  if (kind === 't' && key === slugify(key)) return { handle, channel, kind: 'topic', key };
  return null;
}

/** The channel an item belongs in: its place, else the ~150 m area around it. */
export function channelOf(item) {
  if (item.place) return placeChannel(item.place);
  if (item.at.length < 7) throw new Error('This item’s location is too rough for an area channel. Choose a place for it.');
  return areaChannel(item.at.slice(0, 7));
}

const bytes = text => new TextEncoder().encode(text).length;

/**
 * The SubEtha message for an item: its JSON as the body, plus a plain title and tags so
 * ordinary ntfy clients show something readable. re is the id of the message it answers.
 * The publisher's handle is left out: readers take it from the topic, where it cannot be
 * forged. placeName names the item's place for the title, when known.
 */
export function encodePost(item, { re = null, placeName = null } = {}) {
  const { from, ...rest } = normalizeMediaItem(item);
  if (rest.by) {
    const { handle, ...by } = rest.by;
    if (by.name) rest.by = by; else delete rest.by;
  }
  if (re !== null && !MESSAGE_ID.test(re)) throw new Error('A reply names the id of the message it answers.');
  const message = JSON.stringify(re ? { ...rest, re } : rest);
  if (bytes(message) > MAX_MESSAGE_BYTES) throw new Error(`This post is ${bytes(message)} bytes; a channel post can be at most ${MAX_MESSAGE_BYTES}. Shorten the text.`);
  const who = rest.by?.name ?? 'Someone', where = placeName ? ` at ${placeName}` : '';
  return {
    title: `${who}: ${KIND_NAMES[rest.kind]}${where}`.slice(0, 256),
    message,
    content_type: 'application/json',
    tags: [rest.kind, channelOf(rest), rest.at.slice(0, 7)],
  };
}

/**
 * A SubEtha envelope back as a media item, or null when it is not a Pedway post. Posts are
 * untrusted: the body is checked like any map item, and its publisher's handle is the
 * topic's, so a post can name only the account it was published in. from records where it
 * came from, so a copy saved into a map can be checked again while SubEtha keeps it.
 */
export function decodePost(envelope) {
  if (!envelope || typeof envelope !== 'object' || (envelope.event && envelope.event !== 'message')) return null;
  const topic = parseTopic(envelope.topic);
  if (!topic || topic.kind === PROFILE || topic.kind === REMINDERS) return null;
  if (envelope.content_type !== 'application/json' || typeof envelope.message !== 'string' || !MESSAGE_ID.test(envelope.id ?? '')) return null;
  let body;
  try { body = JSON.parse(envelope.message); } catch { return null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { re = null, from, ...fields } = body;
  if (re !== null && !MESSAGE_ID.test(re)) return null;
  let item;
  try {
    item = normalizeMediaItem({ ...fields, by: { ...(fields.by?.name ? { name: fields.by.name } : {}), handle: topic.handle },
      from: { topic: envelope.topic, id: envelope.id } });
  } catch { return null; }
  return { id: envelope.id, topic: envelope.topic, handle: topic.handle, channel: topic.channel, time: envelope.time ?? null, re, item };
}

/** "Alice (@alice)": a post's publisher, whose handle SubEtha vouches for. */
export const postAuthor = post => publisherName(post.item.by);
