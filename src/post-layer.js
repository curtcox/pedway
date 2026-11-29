// Channel posts on the map (docs/media-and-chat.md, C3): the posts this browser holds from
// the people the viewer follows (kept from the channels they read, up to 30 days, and new
// ones as they arrive), drawn like media items but apart from the map: they never go into
// its link unless the viewer saves one. Channels with posts in view are asked once per page
// for anything newer.
import { element } from '../vendor/fragment-kit-v0.5.0/src/index.js';
import { mediaLocation } from './doc.js';
import { decodePost } from './channels.js';
import { pollTopic } from './subetha.js';
import { createMediaLayer } from './media-layer.js';
import { getFollows, getMutes, getHidden, getHandle, setHidden, setMutes } from './viewer-settings.js';

/** The posts to show from kept envelopes: Pedway posts by followed (or own), unmuted handles, not hidden. */
export function postsToShow(envelopes, { follows = [], mutes = [], hidden = [], handle = null } = {}) {
  const people = new Set([...follows, ...(handle ? [handle] : [])]), muted = new Set(mutes), gone = new Set(hidden);
  const posts = new Map();
  for (const envelope of envelopes) {
    const post = decodePost(envelope);
    if (!post || posts.has(post.id) || !people.has(post.handle) || muted.has(post.handle) || gone.has(post.id)) continue;
    posts.set(post.id, post);
  }
  return [...posts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}
/** A post as a media item the map, panel and viewer can show: keyed by its message id. */
export const postItem = post => ({ ...post.item, id: post.id });
const MAX_REFRESH = 10;   // channels asked at once; each costs its owner one request

/**
 * store: a promise of the channel store (src/channel-store.js). onChannel(place) opens a
 * channel; onSave(item) saves a post into the map; onChange() says the posts changed.
 */
export function createPostLayer(L, map, group, { store, placeName, files, onView, onChannel, onSave, onChange, fetch = globalThis.fetch }) {
  const envelopes = new Map();
  let posts = new Map();
  const refreshed = new Set();
  const settings = () => ({ follows: getFollows(), mutes: getMutes(), hidden: getHidden(), handle: getHandle() });
  function recompute() {
    posts = new Map(postsToShow([...envelopes.values()], settings()).map(post => [post.id, post]));
    onChange();
  }

  function actions(item) {
    const post = posts.get(item.id);
    if (!post) return [];
    const channel = element('button', 'Channel', { type: 'button', className: 'post-channel', 'aria-label': 'Channel: the thread this was posted in' });
    channel.onclick = async () => {
      const [lat, lon] = mediaLocation(post.item);
      const name = post.item.place ? await placeName(post.item.place) : null;
      map.closePopup();
      onChannel({ channel: post.channel, place: post.item.place ?? null, title: name ?? 'This area', lat, lon });
    };
    const save = element('button', 'Save to map', { type: 'button', className: 'post-save' });
    save.onclick = () => { save.disabled = true; save.textContent = onSave(post.item) ? 'Saved to map' : 'Already on the map'; };
    const hide = element('button', 'Hide', { type: 'button', className: 'post-hide', 'aria-label': `Hide this post by @${post.handle}` });
    hide.onclick = () => { map.closePopup(); setHidden([...getHidden(), post.id]); recompute(); };
    const buttons = [channel, save, hide];
    if (post.handle !== getHandle()) {
      const mute = element('button', `Mute @${post.handle}`, { type: 'button', className: 'post-mute' });
      mute.onclick = () => { map.closePopup(); setMutes([...getMutes(), post.handle]); recompute(); };
      buttons.push(mute);
    }
    return buttons;
  }
  const layer = createMediaLayer(L, map, group, { placeName, files: { ...files, localFile: null }, onView, verified: true, actions, markerClass: 'post-marker' });

  async function remember(list) {
    if (!list.length) return;
    for (const envelope of list) envelopes.set(envelope.id, envelope);
    recompute();
  }

  return {
    /** Shows what this browser kept, then asks the channels in view for anything newer. */
    async load() {
      await remember(await (await store)?.allPosts().catch(() => []) ?? []);
    },
    /** Envelopes that arrived elsewhere (a channel open in its dialog). */
    add(list) { void remember(list); },
    /** Follows, mutes or hidden posts changed. */
    refilter() { recompute(); },
    /** The posts to show, as media items keyed by message id. */
    items() { return [...posts.values()].map(postItem); },
    post(id) { return posts.get(id) ?? null; },
    render(items) { layer.render(items); },
    open(id) { layer.open(id); },
    location(id) { return layer.location(id); },
    /**
     * Asks each channel with a kept post in view, once per page, for posts newer than the
     * newest kept. Channels never read on this device are not found this way.
     */
    async refreshInView() {
      const bounds = map.getBounds(), newest = new Map();
      for (const post of posts.values()) {
        if (refreshed.has(post.topic) || !bounds.contains(mediaLocation(post.item))) continue;
        if (!newest.has(post.topic) || post.id > newest.get(post.topic)) newest.set(post.topic, post.id);
      }
      const topics = [...newest.keys()].slice(0, MAX_REFRESH);
      for (const topic of topics) refreshed.add(topic);
      const results = await Promise.all(topics.map(topic => pollTopic(topic, { since: newest.get(topic), fetch }).catch(() => null)));
      const fresh = results.filter(result => result?.status === 'ok').flatMap(result => result.envelopes);
      // A channel that could not be reached is asked again next time.
      results.forEach((result, index) => { if (!result || result.status === 'error') refreshed.delete(topics[index]); });
      if (!fresh.length) return;
      void (await store)?.keep(fresh).catch(() => {});
      await remember(fresh);
    },
  };
}
