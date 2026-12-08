// Place and topic channels on SubEtha (docs/media-and-chat.md, C1). There is no shared
// account: a channel is a naming convention. Everyone who posts about Macy's posts to a
// topic of the same name in their own account, and the channel a viewer sees is the merge
// of that topic across the handles they follow. Pure functions, shared by the app and tests.
import { normalizeMediaItem } from './doc.js';
import { KIND_NAMES, publisherName } from './media.js';
import { isCID } from './kit.js';

export const NAMESPACE = 'pedway';
export const SUBETHA_ORIGIN = 'https://subetha.us';
/** SubEtha keeps a message's body to this many bytes. */
export const MAX_MESSAGE_BYTES = 4096;
// SubEtha's handles and topic names (its spec/schema/message.schema.json).
export const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const TOPIC = /^@([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\/([A-Za-z0-9_-]{1,64})$/;
const MESSAGE_ID = /^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/;
const OSM_ID = /^[nwr][1-9][0-9]{0,12}$/, GEOHASH7 = /^[0-9bcdefghjkmnpqrstuvwxyz]{7}$/, GEOHASH9 = /^[0-9bcdefghjkmnpqrstuvwxyz]{9}$/;
const PREFIX = `${NAMESPACE}_`;
// The longest slug that still fits SubEtha's 64-character topic names.
const SLUG_MAX = 64 - PREFIX.length - 2;

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/**
 * The smallest message id (a ULID) SubEtha could give at time ms, for reading only what
 * arrived after a moment (since=) without knowing an id.
 */
export function ulidAt(ms) {
  let time = Math.max(0, Math.floor(ms)), head = '';
  for (let i = 0; i < 10; i++) { head = CROCKFORD[time % 32] + head; time = Math.floor(time / 32); }
  return head + '0'.repeat(16);
}

/** 'Lost & Found!' → 'lost-found'; "Macy's" → 'macys'. */
export function slugify(text) {
  return String(text).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX).replace(/-+$/, '');
}

/** Channels within a publisher's namespace: a place, an area with no place, or a topic. */
export const placeChannel = osmId => { if (!OSM_ID.test(osmId)) throw new Error('A place channel needs an OpenStreetMap id.'); return `p-${osmId}`; };
export const areaChannel = geohash => { if (!GEOHASH7.test(geohash)) throw new Error('An area channel needs a 7-character geohash.'); return `g-${geohash}`; };
/** A spot: a point with no place in the data, about 5 m across (docs/services-plan.md, C8). */
export const spotChannel = geohash => { if (!GEOHASH9.test(geohash)) throw new Error('A spot channel needs a 9-character geohash.'); return `s-${geohash}`; };
export const topicChannel = name => { const slug = slugify(name); if (!slug) throw new Error('A topic channel needs a name.'); return `t-${slug}`; };
export const PROFILE = 'profile', REMINDERS = 'reminders', SHARED = 'shared';

/** '@alice/pedway_p-w114824291'. */
export function topicName(handle, channel) {
  if (!HANDLE.test(handle)) throw new Error('A SubEtha handle is 1 to 39 lower-case letters, digits and hyphens.');
  const topic = `@${handle}/${PREFIX}${channel}`;
  if (!TOPIC.test(topic)) throw new Error(`Not a SubEtha topic name: ${topic}`);
  return topic;
}

/**
 * '@alice/pedway_p-w114824291' → { handle: 'alice', channel: 'p-w114824291', kind: 'place', key: 'w114824291' }.
 * kind is 'place', 'area', 'spot', 'topic', 'profile', 'reminders' or 'shared'. Null for any other topic.
 */
export function parseTopic(topic) {
  const match = TOPIC.exec(String(topic));
  if (!match || !match[2].startsWith(PREFIX)) return null;
  const handle = match[1], channel = match[2].slice(PREFIX.length);
  if (channel === PROFILE || channel === REMINDERS || channel === SHARED) return { handle, channel, kind: channel, key: null };
  const parsed = parseChannel(channel);
  return parsed ? { handle, channel, ...parsed } : null;
}

/** 'p-w114824291' → { kind: 'place', key: 'w114824291' }; 'area', 'spot' and 'topic' likewise. Null otherwise. */
export function parseChannel(channel) {
  const [, kind, key] = /^([pgst])-(.+)$/.exec(String(channel)) ?? [];
  if (kind === 'p' && OSM_ID.test(key)) return { kind: 'place', key };
  if (kind === 'g' && GEOHASH7.test(key)) return { kind: 'area', key };
  if (kind === 's' && GEOHASH9.test(key)) return { kind: 'spot', key };
  if (kind === 't' && key.length <= SLUG_MAX && key === slugify(key)) return { kind: 'topic', key };
  return null;
}

/** The channel an item belongs in: its place, else the ~150 m area around it. */
export function channelOf(item) {
  if (item.place) return placeChannel(item.place);
  if (item.at.length < 7) throw new Error('This item’s location is too rough for an area channel. Choose a place for it.');
  return areaChannel(item.at.slice(0, 7));
}

const bytes = text => new TextEncoder().encode(text).length;
// Posts sent through Fragment Kit's services carry no content type (its send takes only a
// title, message and tags); older ones say application/json. Either way the body is checked.
const jsonBody = envelope => (envelope.content_type === undefined || envelope.content_type === 'application/json')
  && typeof envelope.message === 'string' && envelope.message.startsWith('{') && MESSAGE_ID.test(envelope.id ?? '');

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
  if (!jsonBody(envelope)) return null;
  let body;
  try { body = JSON.parse(envelope.message); } catch { return null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { re = null, from, ...fields } = body;
  if (re !== null && !MESSAGE_ID.test(re)) return null;
  let item;
  // On a hosted room (C6), SubEtha vouches for the outer envelope's publisher handle; on a
  // normal topic only the topic's owner can publish. body.by.handle is never trusted.
  const publisher = typeof envelope.publisher === 'string' && HANDLE.test(envelope.publisher.replace(/^@/, ''))
    ? envelope.publisher.replace(/^@/, '') : topic.handle;
  try {
    item = normalizeMediaItem({ ...fields, by: { ...(fields.by?.name ? { name: fields.by.name } : {}), handle: publisher },
      from: { topic: envelope.topic, id: envelope.id } });
  } catch { return null; }
  return { id: envelope.id, topic: envelope.topic, handle: publisher, owner: topic.handle, channel: topic.channel, time: envelope.time ?? null, re, item };
}

/** "Alice (@alice)": a post's publisher, whose handle SubEtha vouches for. */
export const postAuthor = post => publisherName(post.item.by);

// Mentions and links (C2). A person is @alice. A channel is #lost-and-found (a topic), or a
// readable word and the place's id, #macys~w114824291, or #area~g-dp3wmbx for an area: the
// word keeps text readable and the id keeps it pointing at exactly one place.
const PLACE_REF = '(?:g-[0-9b-hjkmnp-z]{7}|s-[0-9b-hjkmnp-z]{9}|[nwr][1-9][0-9]{0,12})';
const WORD = `[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:~${PLACE_REF})?`;
const HANDLE_TEXT = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?';
const MENTION = new RegExp(`(^|[^A-Za-z0-9_@#&/.~-])(?:@(${HANDLE_TEXT})|#(${WORD}))(?![A-Za-z0-9_~@-])`, 'g');
export const MAX_SHARED = Object.freeze({ people: 50, channels: 100 });

/** How a channel is written after '#': lost-and-found, macys~w114824291, area~g-dp3wmbx or bench~s-dp3wq08p0. */
export function channelWord(channel, name = null) {
  const parsed = parseChannel(channel);
  if (!parsed) throw new Error(`Not a channel: ${channel}`);
  if (parsed.kind === 'topic') return parsed.key;
  const slug = slugify(name ?? '').slice(0, 40).replace(/-+$/, '') || parsed.kind;
  return `${slug}~${parsed.kind === 'place' ? parsed.key : channel}`;
}

/** 'macys~w114824291' → { channel: 'p-w114824291', word: 'macys' }; null when it names no channel. */
export function parseChannelWord(text) {
  const match = new RegExp(`^(${'[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?'})(?:~(${PLACE_REF}))?$`).exec(String(text));
  if (!match) return null;
  const word = slugify(match[1]);
  if (match[2]) return { channel: /^[gs]-/.test(match[2]) ? match[2] : `p-${match[2]}`, word };
  // A topic needs a letter, so "#1" in a sentence is not one.
  if (!word || !/[a-z]/.test(word) || word.length > SLUG_MAX) return null;
  return { channel: `t-${word}`, word };
}

/**
 * Text split around its mentions: { text } for plain runs, { text, handle } for @alice and
 * { text, channel, word } for a #channel.
 */
export function parseMentions(text) {
  const source = String(text ?? ''), parts = [];
  let last = 0;
  for (const match of source.matchAll(MENTION)) {
    const start = match.index + match[1].length, whole = match[0].slice(match[1].length);
    let part = null;
    if (match[2]) { const handle = match[2].toLowerCase(); if (HANDLE.test(handle)) part = { text: whole, handle }; }
    else { const found = parseChannelWord(match[3]); if (found) part = { text: whole, ...found }; }
    if (!part) continue;
    if (start > last) parts.push({ text: source.slice(last, start) });
    parts.push(part);
    last = start + whole.length;
  }
  if (last < source.length) parts.push({ text: source.slice(last) });
  return parts;
}

/**
 * The fragment of a link that shares people and channels: '#@alice' for one person, else
 * '#channels=lost-and-found,macys~w114824291&people=alice,bob&title=Pedway%20regulars'.
 * channels: [{ channel, name }] (name words a place's channel) or channel names.
 */
export function shareFragment({ people = [], channels = [], title = '' } = {}) {
  const handles = [...new Set(people)].filter(handle => HANDLE.test(handle)).slice(0, MAX_SHARED.people);
  const words = [...new Map(channels.map(value => typeof value === 'string' ? { channel: value } : value)
    .filter(value => parseChannel(value.channel)).map(value => [value.channel, channelWord(value.channel, value.name)])).values()].slice(0, MAX_SHARED.channels);
  if (handles.length === 1 && !words.length && !title) return `#@${handles[0]}`;
  const parts = [...(words.length ? [`channels=${words.join(',')}`] : []), ...(handles.length ? [`people=${handles.join(',')}`] : []),
    ...(title ? [`title=${encodeURIComponent(String(title).slice(0, 80))}`] : [])];
  return parts.length ? `#${parts.join('&')}` : '';
}

/** A hosted room topic ('@alice/pedway_t-regulars') parsed as { owner, channel, kind, key, topic }, or null. */
export function parseRoomTopic(topic) {
  const parsed = parseTopic(String(topic ?? '').trim());
  if (!parsed || parsed.kind === PROFILE || parsed.kind === REMINDERS || parsed.kind === SHARED) return null;
  return { owner: parsed.handle, channel: parsed.channel, kind: parsed.kind, key: parsed.key, topic: topicName(parsed.handle, parsed.channel) };
}

/** The SubEtha topic policy JSON for a hosted room (C6), adding allowed_publishers. */
export function hostedPolicy(publishers = [], base = { public_read: true, retention_s: 30 * 86400, daily_cap_micros: 100000, monthly_cap_micros: 1000000 }) {
  const allowed = [...new Set(publishers.map(value => String(value ?? '').trim().replace(/^@/, '').toLowerCase()).filter(handle => HANDLE.test(handle)))];
  return { ...base, allowed_publishers: allowed.map(handle => `@${handle}`) };
}

/** The fragment of a link that opens a hosted room (C6): '#room=@alice/pedway_t-regulars'. */
export function roomFragment(topic) {
  const parsed = parseRoomTopic(topic);
  if (!parsed) throw new Error('A hosted room link needs a Pedway channel topic.');
  return `#room=${parsed.topic}`;
}

/** A shared link's fragment back as { people, channels: [{ channel, word }], title, room? }, or null when it is not one. */
export function parseShareFragment(hash) {
  const fragment = String(hash ?? '').replace(/^#/, '');
  if (fragment.startsWith('@')) {
    const handle = fragment.slice(1).toLowerCase();
    return HANDLE.test(handle) ? { people: [handle], channels: [], title: '' } : null;
  }
  if (fragment.startsWith('room=')) {
    const room = parseRoomTopic(decodeURIComponent(fragment.slice(5)));
    return room ? { people: [], channels: [], room: room.topic, title: '' } : null;
  }
  if (!/^(?:channels|people|title)=/.test(fragment)) return null;
  let params;
  try { params = new URLSearchParams(fragment); } catch { return null; }
  if (!params.has('channels') && !params.has('people')) return null;
  const split = key => (params.get(key) ?? '').split(',').map(value => value.trim()).filter(Boolean);
  const people = [...new Set(split('people').map(value => value.replace(/^@/, '').toLowerCase()))].filter(handle => HANDLE.test(handle)).slice(0, MAX_SHARED.people);
  const seen = new Set(), channels = [];
  for (const word of split('channels')) {
    const found = parseChannelWord(word.replace(/^#/, ''));
    if (found && !seen.has(found.channel)) { seen.add(found.channel); channels.push(found); }
  }
  if (!people.length && !channels.length) return null;
  return { people, channels: channels.slice(0, MAX_SHARED.channels), title: (params.get('title') ?? '').slice(0, 80) };
}

// Profiles (C2): the latest message in @alice/pedway_profile says what Alice is called, the
// channels she posts to and those she follows. It never lists people.
export const PROFILE_LIST = 100;

/** Names given to spot channels, for those listed: { 's-dp3wq08p0': 'Bench by the fountain' }. */
function spotNamesOf(names, listed) {
  const out = {};
  for (const channel of listed) {
    const value = names?.[channel];
    if (parseChannel(channel)?.kind !== 'spot' || typeof value !== 'string') continue;
    const clean = value.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (clean) out[channel] = clean;
  }
  return out;
}

/** The SubEtha message for a profile, its lists cut (oldest first) to fit 4,096 bytes. */
export function encodeProfile({ name = '', posts = [], follows = [], names = {}, archive = null } = {}) {
  const valid = list => [...new Set(list.filter(channel => parseChannel(channel)))].slice(-PROFILE_LIST);
  const archiveCid = typeof archive === 'string' && isCID(archive) ? archive : null;
  const body = { pedway: 'profile', v: 1, ...(name ? { name: String(name).slice(0, 80) } : {}), posts: valid(posts), follows: valid(follows),
    ...(archiveCid ? { archive: archiveCid } : {}) };
  // Spots have no name in the data: the profile carries the names their poster gave them (C8).
  const spotNames = spotNamesOf(names, [...body.posts, ...body.follows]);
  if (Object.keys(spotNames).length) body.names = spotNames;
  while (bytes(JSON.stringify(body)) > MAX_MESSAGE_BYTES) {
    if (body.names && Object.keys(body.names).length) { delete body.names[Object.keys(body.names)[0]]; continue; }
    (body.posts.length >= body.follows.length ? body.posts : body.follows).shift();
  }
  if (body.names && !Object.keys(body.names).length) delete body.names;
  return { title: `${body.name ?? 'Someone'}: Pedway profile`.slice(0, 256), message: JSON.stringify(body), content_type: 'application/json', tags: ['profile'] };
}

/** A profile envelope as { id, handle, time, name, posts, follows, names, archive }, or null when it is not one. */
export function decodeProfile(envelope) {
  if (!envelope || typeof envelope !== 'object' || (envelope.event && envelope.event !== 'message')) return null;
  const topic = parseTopic(envelope.topic);
  if (topic?.kind !== PROFILE || !jsonBody(envelope)) return null;
  let body;
  try { body = JSON.parse(envelope.message); } catch { return null; }
  if (!body || body.pedway !== 'profile' || body.v !== 1) return null;
  const valid = list => Array.isArray(list) ? [...new Set(list.filter(channel => typeof channel === 'string' && parseChannel(channel)))].slice(-PROFILE_LIST) : [];
  const name = typeof body.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  const posts = valid(body.posts), follows = valid(body.follows);
  const names = body.names && typeof body.names === 'object' && !Array.isArray(body.names) ? spotNamesOf(body.names, [...posts, ...follows]) : {};
  const archive = typeof body.archive === 'string' && isCID(body.archive) ? body.archive : null;
  return { id: envelope.id, handle: topic.handle, time: envelope.time ?? null, name, posts, follows, names, archive };
}

/** How a channel reads in lists: "#Macy's" (given its place's name), "#lost-and-found", "#Area dp3wmbx". */
export function channelLabel(channel, name = null) {
  const parsed = parseChannel(channel);
  if (!parsed) return channel;
  if (parsed.kind === 'topic') return `#${parsed.key}`;
  if (name) return `#${name}`;
  return { area: `#Area ${parsed.key}`, spot: `#Spot ${parsed.key}` }[parsed.kind] ?? `#Place ${parsed.key}`;
}
