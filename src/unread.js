// Unread posts in channels (docs/services-plan.md, U). Worked out on this device only: for
// each channel, the newest message id the viewer has seen there, and the posts kept since
// from the people they follow. Pure functions, shared by the app and tests.
import { decodePost, parseChannel } from './channels.js';
import { decodeShare } from './shares.js';
import { counted } from './text.js';

/** A channel never opened counts only its posts from this long ago, so following someone does not light up a month. */
export const FIRST_WINDOW_MS = 7 * 86400e3;
/** At most this many channels are watched for new posts: each one costs its owners a request. */
export const MAX_WATCHED = 50;

/**
 * Unread counts by channel, as a Map channel → count (only channels with any).
 * envelopes: kept SubEtha envelopes. lastRead: { channel: newest id seen }. A post counts
 * when it is a Pedway post by a followed, unmuted handle other than the viewer's own, not
 * hidden, newer than lastRead (or, for a channel never read, from the last 7 days). A post
 * sent twice counts once.
 */
export function unreadCounts(envelopes, { lastRead = {}, follows = [], mutes = [], hidden = [], hiddenKinds = [], handle = null, now = Date.now() } = {}) {
  const people = new Set(follows), muted = new Set(mutes), gone = new Set(hidden), masked = new Set(hiddenKinds), seen = new Set(), counts = new Map();
  for (const envelope of envelopes) {
    // Posts and shares (SH) count alike; a share sent to followers counts in 'shared'.
    const post = decodePost(envelope) ?? decodeShare(envelope);
    if (!post || !people.has(post.handle) || muted.has(post.handle) || post.handle === handle || gone.has(post.id)) continue;
    if (post.item && masked.has(post.item.kind)) continue;
    const key = `${post.handle}/${post.item?.id ?? post.share.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const read = lastRead[post.channel];
    const fresh = read ? post.id > read : Number.isFinite(post.time) && now - post.time * 1000 <= FIRST_WINDOW_MS;
    if (fresh) counts.set(post.channel, (counts.get(post.channel) ?? 0) + 1);
  }
  return counts;
}

/** "9+" past nine, so a badge stays small. */
export const badgeText = count => (count > 9 ? '9+' : String(count));

/** "3 unread posts at Macy's", for a badge's accessible name. */
export function unreadLabel(count, name = null) {
  return `${counted(count, 'unread post')}${name ? ` at ${name}` : ''}`;
}

/**
 * The channels to watch, most important first and at most MAX_WATCHED: those the map
 * names (its pins' channels), those followed, then those with kept posts, newest first.
 * Topics have no place on the map, so they are watched only when followed.
 */
export function watchedChannels({ named = [], followed = [], kept = [], limit = MAX_WATCHED } = {}) {
  const out = [];
  for (const channel of [...named, ...followed, ...kept]) {
    if (out.length >= limit) break;
    if (!parseChannel(channel) || out.includes(channel)) continue;
    if (parseChannel(channel).kind === 'topic' && !followed.includes(channel)) continue;
    out.push(channel);
  }
  return out;
}

/** The total over every channel, for the toolbar and the app's icon. */
export const totalUnread = counts => [...counts.values()].reduce((sum, count) => sum + count, 0);
