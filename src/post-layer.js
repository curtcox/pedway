// Channel posts on the map (docs/media-and-chat.md, C3): the posts this browser holds from
// the people the viewer follows (kept from the channels they read, up to 30 days, and new
// ones as they arrive), drawn like media items but apart from the map: they never go into
// its link unless the viewer saves one. Once per page, channels in view are asked for
// anything newer: those with kept posts, and those the profiles of followed people say
// they post to (C2). Channels the viewer follows are asked wherever they are.
import { element } from './kit.js';
import { mediaLocation } from './doc.js';
import { decodePost, topicName } from './channels.js';
import { pollTopic, streamTopics } from './subetha.js';
import { createMediaLayer } from './media-layer.js';
import { getFollows, getMutes, getHidden, getHiddenKinds, getHandle, setHidden, setMutes, getChannels } from './viewer-settings.js';

/**
 * The posts to show from kept envelopes: Pedway posts by followed (or own), unmuted handles,
 * not hidden, not a hidden kind (C5), and placed closer than a topic post's rough 5-character location.
 */
export function postsToShow(envelopes, { follows = [], mutes = [], hidden = [], hiddenKinds = [], handle = null } = {}) {
  const people = new Set([...follows, ...(handle ? [handle] : [])]), muted = new Set(mutes), gone = new Set(hidden), masked = new Set(hiddenKinds);
  const posts = new Map();
  for (const envelope of envelopes) {
    const post = decodePost(envelope);
    if (!post || posts.has(post.id) || !people.has(post.handle) || muted.has(post.handle) || gone.has(post.id) || masked.has(post.item.kind) || post.item.at.length < 7) continue;
    posts.set(post.id, post);
  }
  return [...posts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}
/** A post as a media item the map, panel and viewer can show: keyed by its message id. */
export const postItem = post => ({ ...post.item, id: post.id });
const MAX_REFRESH = 10;   // channels in view asked at once; each costs its owner one request
const MAX_FOLLOWED = 20;  // topics of followed channels asked per page
const MAX_STREAMED = 50;  // topics one live stream carries for unread counts (src/unread.js)

/**
 * store: a promise of the channel store (src/channel-store.js). onChannel(place) opens a
 * channel; onSave(item) saves a post into the map; onChange() says the posts changed.
 * profiles: src/profiles.js; locate(channel) resolves where a place or area channel is
 * ([lat, lon], or null).
 */
export function createPostLayer(L, map, group, { store, placeName, files, onView, onChannel, onSave, onChange, onRemind = null, canRemind = () => true, profiles = null, locate = async () => null, fetch = globalThis.fetch }) {
  const envelopes = new Map();
  let posts = new Map();
  const refreshed = new Set(), present = new Set();
  let watching = null;   // the live stream for watched channels: { key, controller }
  const settings = () => ({ follows: getFollows(), mutes: getMutes(), hidden: getHidden(), hiddenKinds: getHiddenKinds(), handle: getHandle() });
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
  const layer = createMediaLayer(L, map, group, { placeName, files: { ...files, localFile: null }, onView, onRemind, canRemind, verified: true, actions, markerClass: 'post-marker' });

  async function remember(list) {
    if (!list.length) return;
    let added = false;
    for (const envelope of list) {
      if (!envelopes.has(envelope.id)) added = true;
      envelopes.set(envelope.id, envelope);
    }
    if (added) recompute();
  }

  // Declared before the return: a const after it would never be initialized.
  function readers() {
    const muted = new Set(getMutes()), mine = getHandle();
    return [...new Set([...getFollows(), ...(mine ? [mine] : [])])].filter(handle => !muted.has(handle));
  }
  const newestKept = topic => [...envelopes.values()].filter(envelope => envelope.topic === topic).map(envelope => envelope.id).sort().at(-1) ?? null;
  async function ask(topics) {
    const todo = [...new Set(topics)].filter(topic => !refreshed.has(topic));
    if (!todo.length) return;
    for (const topic of todo) refreshed.add(topic);
    const results = await Promise.all(todo.map(topic => pollTopic(topic, { since: newestKept(topic), fetch }).catch(() => null)));
    results.forEach((result, index) => { if (result?.status === 'ok') present.add(todo[index]); });
    const fresh = results.filter(result => result?.status === 'ok').flatMap(result => result.envelopes);
    // A channel that could not be reached is asked again next time.
    results.forEach((result, index) => { if (!result || result.status === 'error') refreshed.delete(todo[index]); });
    if (!fresh.length) return;
    void (await store)?.keep(fresh).catch(() => {});
    await remember(fresh);
  }

  return {
    /** Shows what this browser kept, then asks the channels in view for anything newer. */
    async load() {
      await remember(await (await store)?.allPosts().catch(() => []) ?? []);
    },
    /** Every envelope this layer holds, shown or not, for unread counts. */
    envelopes() { return [...envelopes.values()]; },
    /**
     * Keeps these channels up to date for unread counts (U): each is asked once per page
     * from the people who post there, then one live stream carries those that answered.
     * Calling it again with other channels replaces the stream.
     */
    async watch(channels) {
      const handles = readers(), topics = [];
      // Shares to followers ('shared') are not listed in profiles: every followed handle is asked.
      for (const channel of channels) for (const handle of profiles && channel !== 'shared' ? profiles.postersOf(channel, handles) : handles) topics.push(topicName(handle, channel));
      const list = [...new Set(topics)].slice(0, MAX_STREAMED);
      const key = [...list].sort().join(',');
      if (watching?.key === key) return;
      watching?.controller.abort();
      watching = null;
      if (!list.length) return;
      const controller = new AbortController(), mine = watching = { key, controller };
      await ask(list.filter(topic => !refreshed.has(topic)));
      const live = list.filter(topic => present.has(topic));
      if (watching !== mine || !live.length) return;
      const lastId = live.map(newestKept).filter(Boolean).sort().at(-1) ?? null;
      void streamTopics(live, { lastId, signal: controller.signal, fetch,
        onEnvelope: envelope => { if (envelopes.has(envelope.id)) return; void store.then(kept => kept?.keep([envelope])).catch(() => {}); void remember([envelope]); } });
    },
    /** Stops the live stream. */
    unwatch() { watching?.controller.abort(); watching = null; },
    /** Envelopes that arrived elsewhere (a channel open in its dialog). */
    add(list) {
      for (const envelope of list) if (envelope?.topic) { refreshed.add(envelope.topic); present.add(envelope.topic); }
      void remember(list);
    },
    /** Follows, mutes or hidden posts changed. */
    refilter() { recompute(); },
    /** The posts to show, as media items keyed by message id. */
    items() { return [...posts.values()].map(postItem); },
    post(id) { return posts.get(id) ?? null; },
    render(items) { layer.render(items); },
    open(id) { layer.open(id); },
    location(id) { return layer.location(id); },
    /**
     * Asks each channel in view, once per page, for posts newer than the newest kept: those
     * with a kept post, and those followed people's profiles say they post to.
     */
    async refreshInView() {
      const bounds = map.getBounds(), topics = new Set();
      for (const post of posts.values()) if (!refreshed.has(post.topic) && bounds.contains(mediaLocation(post.item))) topics.add(post.topic);
      for (const handle of readers()) {
        for (const channel of profiles?.get(handle)?.posts ?? []) {
          const topic = topicName(handle, channel);
          if (refreshed.has(topic) || topics.has(topic)) continue;
          const where = await locate(channel).catch(() => null);
          if (where && bounds.contains(where)) topics.add(topic);
        }
      }
      await ask([...topics].slice(0, MAX_REFRESH));
    },
    /**
     * Asks the channels this viewer follows, once per page, wherever they are: each from the
     * followed people whose profile lists it, or whose profile is not known.
     */
    async refreshFollowed() {
      const handles = readers(), topics = [];
      for (const channel of getChannels()) {
        for (const handle of profiles ? profiles.postersOf(channel, handles) : handles) {
          const topic = topicName(handle, channel);
          if (!refreshed.has(topic)) topics.push(topic);
        }
      }
      await ask(topics.slice(0, MAX_FOLLOWED));
    },
  };
}
