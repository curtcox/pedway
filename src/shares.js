// Maps and pins shared over SubEtha (docs/services-plan.md, SH). A share is a channel post
// of its own kind: { pedway: 'share', v: 1, kind: 'map' | 'pin', ... }. It never becomes part
// of a map document as it is: Add to my map turns a pin share into a pin, and a map share
// opens like any link. Shares go to a channel, or to @<handle>/pedway_shared, which the
// people who follow that handle read as "Shared with you". Pure functions, shared by tests.
import { normalizePin, normalizeEvent, LIMITS } from './doc.js';
import { parseTopic, MAX_MESSAGE_BYTES } from './channels.js';
import { ITEM_ID, PROFILE, REMINDERS } from './identifiers.js';

/** A pin's note travels cut to this; the map's link, when there is one, has the rest. */
export const SHARE_NOTE = 1000;
/** What the poster adds when sharing. */
export const SHARE_COMMENT = 280;
const bytes = text => new TextEncoder().encode(text).length;
const clean = (value, max) => typeof value === 'string' ? [...value.replace(/\r\n?/g, '\n')].slice(0, max).join('').trim() : '';
const oneLine = (value, max) => clean(value, max * 2).replace(/\s+/g, ' ').slice(0, max);
// A map's link is kept as its fragment only, so it can open nowhere but in Pedway.
const fragmentOf = link => {
  if (typeof link !== 'string') return null;
  const hash = link.startsWith('#') ? link : (() => { try { return new URL(link).hash; } catch { return ''; } })();
  return /^#[A-Za-z0-9._~!$&'()*+,;=:@/?%-]{1,4000}$/.test(hash) ? hash : null;
};

/**
 * The body of a share, checked: { kind, id, title, link, comment, by, pin }. Throws when
 * it cannot be one. map: { title, link }; pin: { pin, link (optional) }.
 */
export function normalizeShare(share) {
  if (!share || typeof share !== 'object') throw new Error('A share is an object.');
  const { kind, id } = share;
  if (kind !== 'map' && kind !== 'pin' && kind !== 'event') throw new Error('A share is of a map, a pin or an event.');
  if (typeof id !== 'string' || !ITEM_ID.test(id)) throw new Error('A share needs an id.');
  const out = { kind, id };
  const title = oneLine(share.title, LIMITS.title), comment = clean(share.comment, SHARE_COMMENT), by = oneLine(share.by?.name, LIMITS.name);
  if (title) out.title = title;
  if (comment) out.comment = comment;
  if (by) out.by = { name: by };
  const link = share.link == null ? null : fragmentOf(share.link);
  if (share.link != null && !link) throw new Error('A shared map’s link must be a Pedway link.');
  if (kind === 'map' && !link) throw new Error('A shared map needs its link.');
  if (link) out.link = link;
  if (kind === 'pin') {
    const source = share.pin ?? {};
    const md = typeof source.md === 'string' ? source.md : '';
    const pin = normalizePin({ id: 'shared', at: source.at, label: source.label ?? '', icon: source.icon, color: source.color,
      md: [...md].slice(0, SHARE_NOTE).join(''), ...(source.ch ? { ch: source.ch } : {}) });
    delete pin.id;
    out.pin = pin;
    if ([...md].length > SHARE_NOTE || share.cut === true) out.cut = true;
  }
  if (kind === 'event') {
    const source = share.event ?? {};
    const md = typeof source.md === 'string' ? source.md : '';
    const { end, place, ch } = source;
    const event = normalizeEvent({ id: 'shared', title: source.title, start: source.start, at: source.at, md: [...md].slice(0, SHARE_NOTE).join(''),
      ...(end ? { end } : {}), ...(place ? { place } : {}), ...(ch ? { ch } : {}) });
    delete event.id;
    out.event = event;
    if ([...md].length > SHARE_NOTE || share.cut === true) out.cut = true;
  }
  return out;
}

/** The SubEtha message for a share: its JSON, with a plain title and tags for ordinary clients. */
export function encodeShare(share) {
  const body = normalizeShare(share);
  const message = JSON.stringify({ pedway: 'share', v: 1, ...body });
  if (bytes(message) > MAX_MESSAGE_BYTES) {
    throw new Error(body.kind === 'map'
      ? `This map’s link is ${bytes(message)} bytes; a post can hold ${MAX_MESSAGE_BYTES}. Remove some pins or notes, or share the link another way.`
      : `This ${body.kind} is too large to post. Shorten its note.`);
  }
  return { title: `${body.by?.name ?? 'Someone'} shared ${shareName(body)}`.slice(0, 256), message, tags: ['share', body.kind] };
}

/** A SubEtha envelope as { id, topic, handle, channel, time, share }, or null when it is not a share. */
export function decodeShare(envelope) {
  if (!envelope || typeof envelope !== 'object' || (envelope.event && envelope.event !== 'message')) return null;
  const topic = parseTopic(envelope.topic);
  if (!topic || topic.kind === PROFILE || topic.kind === REMINDERS) return null;
  if (envelope.content_type !== undefined && envelope.content_type !== 'application/json') return null;
  if (typeof envelope.message !== 'string' || !envelope.message.startsWith('{')) return null;
  let body;
  try { body = JSON.parse(envelope.message); } catch { return null; }
  if (!body || body.pedway !== 'share' || body.v !== 1) return null;
  let share;
  try { share = normalizeShare(body); } catch { return null; }
  return { id: envelope.id, topic: envelope.topic, handle: topic.handle, channel: topic.channel, time: envelope.time ?? null, share };
}

/** True when a share's map link would exceed SubEtha's 4,096-byte post limit. */
export function shareLinkTooLong(share) {
  if (!share || typeof share !== 'object' || typeof share.link !== 'string') return false;
  const hash = share.link.startsWith('#') ? share.link : (() => { try { return new URL(share.link).hash; } catch { return ''; } })();
  if (!hash.startsWith('#')) return false;
  if (hash.length > 4000) return true;
  try { encodeShare(share); return false; } catch (error) { return /can hold|too large/i.test(error.message); }
}

/** "Map: Lunch route" or "Pin: Bench", for headings and accessible names. */
export const shareName = share => share.kind === 'map' ? `Map: ${share.title || 'Untitled map'}`
  : share.kind === 'event' ? `Event: ${share.event.title}` : `Pin: ${share.pin.label || 'Pin'}`;
