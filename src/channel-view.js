// A channel (docs/media-and-chat.md, C2, C3 and C5): the posts about one place, area or
// topic from the people this viewer follows, live while open, with replies, and posting
// through Fragment Kit's services and the devicebasedauth.org frame (src/services.js).
// Reading public channels needs no account. This module reads the channel, connects this
// viewer and sends; its parts are the posts' looks (channel-post-views.js), writing one
// (channel-compose.js), who is followed (channel-people.js), hosted rooms (channel-room.js)
// and what waits to be sent (outbox.js).
import { createDialog, element } from './kit.js';
import { topicName, encodePost, decodePost, parseTopic, parseChannel, roomFragment } from './channels.js';
import { HANDLE, SHARED, PROFILE } from './identifiers.js';
import { encodeShare, decodeShare, shareName } from './shares.js';
import { pollTopic, streamTopics } from './subetha.js';
import { KIND_NAMES, newMediaId } from './media.js';
import { linkRow, shareHref } from './mentions.js';
import { ownProfile, profileDue } from './profiles.js';
import { createOutbox, failureText, isProfile } from './outbox.js';
import { createChannelPeople, follow, mute } from './channel-people.js';
import { createHostPanel, consoleLink, setupView } from './channel-room.js';
import { createPostViews } from './channel-post-views.js';
import { createComposer, signed } from './channel-compose.js';
import { getFollows, getMutes, getHidden, setHidden, getHiddenKinds, getHandle, setHandle, getPublisher,
  getChannels, setChannels, getPosted, addPosted, getProfileAuto, getProfileSent, setProfileSent, getProfileArchive, getSpotNames, getRooms, setRooms } from './viewer-settings.js';
import { counted, usd } from './text.js';

// What went wrong, with a link to the service's own page for errors that need the person there (fixed kit URLs).
function errorText(error) {
  const url = error?.code === 'payment_required' ? error.depositUrl : error?.linkUrl;
  if (!url) return [failureText(error)];
  return [`${error.message} `, element('a', `Open ${new URL(url).hostname}`, { href: url, target: '_blank', rel: 'noopener noreferrer' })];
}
const at = handle => `@${handle}`;
/** Where a post was written, as the outbox keeps it, so its channel can open again. */
const placeOf = ({ channel, place = null, title, lat, lon, kind }) => ({ channel, place, title, lat, lon, kind });

/** The heading of a channel's dialog, and what it says about the channel. */
function describeChannel({ kind, title, room, owner }) {
  if (room) return [`${title}: hosted room`, `Hosted room at ${room}. ${at(owner)} hosts this shared thread and pays for readers. SubEtha keeps posts up to 30 days.`];
  if (kind === SHARED) return [title, 'Maps, pins and events the people you follow shared with the people who follow them. SubEtha keeps them up to 30 days.'];
  const topic = kind === 'topic';
  return [topic ? title : `${title}: channel`,
    `${topic ? 'Posts in' : 'Posts about'} ${title} from the people you follow. SubEtha keeps them up to 30 days. What you post here is public.`];
}
/** Why a topic shows no posts, by what reading it gave. */
function unreadText({ status, message }, { room, handle }) {
  if (room) return { missing: `No posts in ${room} yet.`, private: `${room} is not public yet.`, error: `${room}: ${message}` }[status];
  if (status === 'error') return `${at(handle)}: ${message}`;
  const mine = handle === getHandle();
  return status === 'missing' ? (mine ? 'You have not posted here yet.' : `${at(handle)} has not posted here.`)
    : mine ? 'Your posts here are not public yet.' : `${at(handle)}’s posts here are not public.`;
}

/**
 * services is Pedway's view of Fragment Kit's services (src/services.js), or null where
 * posting is unavailable. onSave(item) adds a post to the map; onSuggest(handles)
 * puts a community list into it. onProfile({ state, error }) reports this viewer's profile;
 * onSentProfile(handle, envelope) passes on one SubEtha took. complete(kind, query, place)
 * resolves [{ text, label }] completing a # or @ word being typed.
 */
export function createChannelView({ services = null, store = Promise.resolve(null), files, onSave, onSuggest = null, onOutbox = () => {}, onKept = () => {}, onSettings = () => {},
  onProfile = () => {}, onSentProfile = () => {}, onRead = () => {}, onOpenMap = () => {}, onAddPin = () => {}, onAddEvent = () => {}, onPostLater = null, onModeration = null, onOpenRoom = null, complete = null }) {
  // The close event comes a moment after closing; a channel opened again by then keeps going.
  const ui = createDialog('Channel', { id: 'channel-dialog', onClose: () => { if (!ui.dialog.open) stop(); } });
  const heading = ui.dialog.querySelector('h2');
  ui.body.classList.add('channel-body');
  const about = element('p', '', { className: 'channel-about' });

  // This channel: follow it (or join a hosted room), and share a link to it.
  const tools = element('div', null, { className: 'channel-tools' });
  const followChannel = element('button', 'Follow this channel', { type: 'button', id: 'channel-follow-channel', 'aria-pressed': 'false' });
  const joinRoom = element('button', 'Join this room', { type: 'button', id: 'channel-join-room', 'aria-pressed': 'false', hidden: '' });
  const share = linkRow({ id: 'channel-link', label: 'Link to this channel' });
  tools.append(followChannel, joinRoom, share.row);

  const state = element('p', '', { className: 'channel-state', id: 'channel-state', role: 'status' });
  const report = text => { state.textContent = text; };
  const notes = element('ul', null, { className: 'channel-notes', id: 'channel-notes' });
  const list = element('ol', null, { className: 'channel-posts', id: 'channel-posts', 'aria-label': 'Posts, oldest first' });
  const empty = element('p', '', { className: 'channel-empty', id: 'channel-empty' });

  // Posting needs a devicebasedauth.org device linked to a SubEtha account, and the kit's
  // services; the frame's approval panel is the kit's own dialog.
  const frame = services?.available ? services : null;
  const compose = element('form', null, { className: 'channel-compose', id: 'channel-compose' });
  const who = element('p', '', { className: 'channel-who', id: 'channel-who' });
  const connect = element('button', 'Connect to post', { type: 'button', id: 'channel-connect' });
  const connectNote = element('p', '', { className: 'media-hint', id: 'channel-connect-note' });
  const sendState = element('p', '', { className: 'channel-send-state', id: 'channel-send-state', role: 'status' });
  const say = (...parts) => sendState.replaceChildren(...parts.filter(part => part !== ''));
  const setup = element('div', null, { className: 'channel-setup', id: 'channel-setup', hidden: '' });

  let place = null, controller = null, hiddenKindCount = 0;
  const pending = new Map();   // 'share' or 'media' → queues the last one asked for, once this viewer has connected
  const posts = new Map();   // message id → decoded post
  const media = { urls: new Set(), controllers: new Set(), relayout: () => {} };
  const isRoom = () => Boolean(place?.room);
  // Whether the frame has connected in this page: its credential outlives the page, but each
  // page asks it again (from a click; it answers at once when nothing new is asked).
  const isConnected = () => Boolean(frame?.connected);

  const people = createChannelPeople({ onSuggest, onModeration, say: report, onChange: () => { renderPeople(); void load(); } });
  const host = createHostPanel({ onOpenRoom });
  const composer = createComposer({ place: () => place, say, files, complete, canPostLater: Boolean(onPostLater) });
  const outbox = createOutbox({ store, publish: frame && ((...args) => frame.publish(...args)), read: pollTopic, onChange: onOutbox });
  const views = createPostViews({ files, media, onSave, onAddPin, onAddEvent,
    find: id => posts.get(id),
    canReply: () => Boolean(frame && getHandle() && (!isRoom() || place.owner === getHandle())),
    onReply: post => composer.reply(post),
    onHide: post => { setHidden([...getHidden(), post.id]); posts.delete(post.id); render(); onSettings(); report('Hidden on this device.'); },
    onFollow: handle => { follow(handle); renderPeople(); render(); report(`Following ${at(handle)}.`); },
    onMute: handle => { mute(handle); renderPeople(); void load(); report(`${at(handle)} is muted on this device.`); },
    onDiscard: async id => { await outbox.remove(id); render(); },
    onOpenMap: link => { ui.dialog.close(); onOpenMap(link); },
  });
  compose.append(who, connect, connectNote, composer.element, sendState, setup);
  ui.body.append(about, tools, people.element, host.element, state, notes, list, empty, ...(frame ? [compose] : []));

  function stop() {
    controller?.abort(); controller = null;
    for (const url of media.urls) URL.revokeObjectURL(url);
    for (const download of media.controllers) download.abort();
    media.urls.clear(); media.controllers.clear();
  }
  const topicOf = handle => topicName(handle, place.channel);
  const readers = () => {
    const mutes = new Set(getMutes()), mine = getHandle();
    return [...new Set([...getFollows(), ...(mine ? [mine] : [])])].filter(handle => !mutes.has(handle));
  };
  // Follows and mutes change what the map shows too: this follows every change.
  function renderPeople() { onSettings(); people.render(); }
  /** The topic this viewer's posts here go to, or null where they cannot post. */
  function ownTopic() {
    const handle = getHandle();
    if (!place || !handle) return null;
    return isRoom() ? (place.owner === handle ? place.room : null) : topicOf(handle);
  }
  function render() {
    const shown = [...posts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const mine = ownTopic();
    const waiting = mine ? outbox.entries.filter(entry => entry.topic === mine && !isProfile(entry)) : [];
    list.replaceChildren(...shown.map(views.postView), ...waiting.map(views.pendingView));
    empty.hidden = shown.length + waiting.length > 0;
    // What shows in an open channel counts as read (U).
    if (place && !isRoom() && ui.dialog.open && shown.length) onRead(place.channel, shown.at(-1).id);
    empty.textContent = isRoom() ? 'No posts in this hosted room yet.'
      : readers().length ? 'No posts here yet from the people you follow.' : 'Follow someone to see their posts here.';
    renderTools();
  }
  // Keeps what arrived from SubEtha on this device, so the channel reads offline (C4).
  // onKept passes them on to the map's channel posts (src/post-layer.js).
  const keep = envelopes => { void store.then(kept => kept?.keep(envelopes)).catch(() => {}); onKept(envelopes); };
  // A post, or a shared map or pin (SH), by its own id: a second copy of one shows once.
  const keyOf = post => post.item?.id ?? post.share.id;
  function add(envelope) {
    const post = decodePost(envelope) ?? decodeShare(envelope);
    const expectedTopic = isRoom() ? place.room : (post ? topicOf(post.handle) : null);
    if (!post || post.topic !== expectedTopic || posts.has(post.id)) return false;
    // A post sent twice (its first answer lost) shows once.
    if ([...posts.values()].some(other => other.handle === post.handle && keyOf(other) === keyOf(post))) return false;
    if (getMutes().includes(post.handle) || getHidden().includes(post.id)) return false;
    if (post.item && getHiddenKinds().includes(post.item.kind)) { hiddenKindCount++; return false; }
    posts.set(post.id, post);
    return true;
  }

  async function load() {
    if (!place) return;
    controller?.abort();
    const current = controller = new AbortController();
    posts.clear(); hiddenKindCount = 0; render(); notes.replaceChildren();
    const topicsToRead = isRoom() ? [place.room] : readers().map(topicOf);
    const handles = isRoom() ? [place.owner] : readers();
    if (!topicsToRead.length) { state.textContent = ''; return; }
    state.textContent = 'Loading posts…';
    // First what this device kept, then only what is newer from SubEtha.
    const kept = await store.then(value => value?.posts(topicsToRead) ?? []).catch(() => []);
    if (current.signal.aborted) return;
    for (const envelope of kept) add(envelope);
    render();
    const newest = topic => kept.filter(envelope => envelope.topic === topic).map(envelope => envelope.id).sort().at(-1) ?? null;
    const results = await Promise.all(topicsToRead.map(topic => pollTopic(topic, { since: newest(topic), signal: current.signal }).catch(() => null)));
    if (current.signal.aborted) return;
    if (results.every(result => !result || result.status === 'error')) {
      state.textContent = kept.length ? 'Offline: showing the posts kept on this device.' : 'Offline: nothing kept on this device for this place yet.';
      return;
    }
    const live = [];
    results.forEach((result, index) => {
      if (!result) return;
      const handle = handles[index];
      if (result.status === 'ok') { live.push(result.topic); keep(result.envelopes); for (const envelope of result.envelopes) add(envelope); return; }
      notes.append(element('li', unreadText(result, { room: place.room, handle })));
      if (handle === getHandle() && result.status === 'private') void showSetup(result.topic);
    });
    if (hiddenKindCount) notes.append(element('li', `${counted(hiddenKindCount, 'post')} hidden by your media kind settings.`));
    render();
    if (!live.length) { state.textContent = ''; return; }
    const lastId = [...posts.keys()].sort().at(-1) ?? null;
    void streamTopics(live, { lastId, signal: current.signal,
      onEnvelope: envelope => { if (add(envelope)) { keep([envelope]); render(); } },
      onState: value => { if (!current.signal.aborted) state.textContent = { live: 'Live', waiting: 'Reconnecting…', closed: '' }[value]; } });
  }

  function renderTools() {
    if (!place) return;
    if (isRoom()) {
      followChannel.hidden = true; joinRoom.hidden = false;
      const joined = getRooms().includes(place.room);
      joinRoom.textContent = joined ? 'Joined this room' : 'Join this room';
      joinRoom.setAttribute('aria-pressed', String(joined));
      return;
    }
    followChannel.hidden = false; joinRoom.hidden = true;
    const following = getChannels().includes(place.channel);
    followChannel.textContent = following ? 'Following this channel' : 'Follow this channel';
    followChannel.setAttribute('aria-pressed', String(following));
  }
  joinRoom.onclick = () => {
    if (!isRoom()) return;
    const joined = getRooms().includes(place.room);
    setRooms(joined ? getRooms().filter(value => value !== place.room) : [...getRooms(), place.room]);
    renderTools(); onSettings();
    state.textContent = joined ? 'Left this hosted room.' : 'Joined this hosted room (listed under Channels).';
  };
  // A click, so a profile that changes can be sent at once when this browser has connected before.
  followChannel.onclick = () => {
    const following = getChannels().includes(place.channel);
    setChannels(following ? getChannels().filter(value => value !== place.channel) : [...getChannels(), place.channel]);
    renderTools(); onSettings();
    state.textContent = following ? 'You no longer follow this channel.' : 'Following: its posts from the people you follow show on the map wherever they are.';
    void publishProfile({ click: Boolean(getHandle()) }).catch(error => say(error.message));
  };

  function renderCompose() {
    if (!frame) return;
    const handle = getHandle();
    const guestRoom = Boolean(isRoom() && handle && place.owner !== handle);
    who.textContent = !handle ? 'Posting needs a SubEtha account linked to devicebasedauth.org. Reading never does.'
      : guestRoom ? `Connected as ${at(handle)}. Posting as an invited publisher to ${at(place.owner)}’s hosted room waits on cross-account room posting in SubEtha.`
        : `Posting as ${at(handle)}`;
    // Once known, the handle needs no Connect: posting connects. Posts that wait do need one.
    connect.hidden = Boolean(handle) && !(outbox.summary().waiting && !isConnected());
    connect.textContent = handle ? 'Connect to send' : 'Connect to post';
    connectNote.textContent = handle ? '' : consentText();
    composer.element.hidden = !handle || place?.kind === SHARED || guestRoom;
    composer.render(place);
    // Hosted room setup (C6): for connected owners on normal channels.
    host.show(handle, place && place.kind !== SHARED && !isRoom() ? place.channel : null);
  }
  // What connecting agrees to, from the kit's own description of the request.
  function consentText() {
    const info = frame.describe();
    const sites = info.destinations.map(d => `${new URL(d.origin).hostname} (${d.names})`).join(' and ');
    return `Connecting asks devicebasedauth.org to approve this browser for ${sites}, with caps of $${info.budget.day.toFixed(2)} a day and $${info.budget.month.toFixed(2)} a month.`
      + ` Posts of 1¢ or less go without asking each time. Your SubEtha account pays for your posts and for people reading them.${info.sharedOrigin ? ' This address is shared with other sites on github.io.' : ''}`;
  }
  async function ensureConnected() {
    if (isConnected()) return;
    if (!(await frame.reconnect())) await frame.connect();
  }
  /** This viewer's handle from SubEtha; null, saying what to do, when the account is not ready to post. */
  async function askHandle() {
    try {
      const handle = await frame.whoami();
      if (!HANDLE.test(handle ?? '')) throw new Error('SubEtha sent a handle Pedway cannot use.');
      return handle;
    } catch (error) {
      if (error?.code === 'not_linked' || error?.code === 'unauthorized') {
        say('SubEtha does not know this device yet. Link devicebasedauth.org once in the ', consoleLink(), ' (Devices → Link devicebasedauth.org), then connect again.');
      } else if (error?.code === 'no_handle') {
        say('Your SubEtha account has no handle yet. Choose one in the ', consoleLink(), ', then connect again.');
      } else throw error;
      return null;
    }
  }
  async function linkAccount() {
    connect.disabled = true;
    say('Waiting for devicebasedauth.org…');
    try {
      await ensureConnected();
      const handle = await askHandle();
      if (!handle) return;
      setHandle(handle);
      onSettings();
      say(`Connected as ${at(handle)}.`);
      renderCompose(); void load();
      composer.focus();
      await publishProfile();
      const asked = [...pending.values()]; pending.clear();
      for (const queueIt of asked) await queueIt();
      void flush();
    } catch (error) { say(...errorText(error)); }
    finally { connect.disabled = false; }
  }
  connect.onclick = () => linkAccount();

  /** Opens one of this viewer's topics to readers where Pedway may (topics:setup); false otherwise or when SubEtha refused. */
  async function openTopic(topic) {
    if (!services?.canOpenTopics) return false;
    try { return await services.openTopic(topic); } catch { return false; }
  }
  async function showSetup(topic) {
    if (await openTopic(topic)) {
      setup.replaceChildren(element('p', `Opened ${topic} to everyone: people who follow you see your posts here now. SubEtha keeps them 30 days; your account pays when they are read, at most 10¢ a day and $1 a month.`, { id: 'channel-opened' }));
      setup.hidden = false;
      return;
    }
    setup.replaceChildren(...setupView(topic));
    setup.querySelector('.channel-setup-copy').id = 'channel-setup-copy';
    setup.hidden = false;
  }

  function reportProfile() {
    const entry = outbox.profile;
    if (entry) onProfile(entry.state === 'failed' ? { state: 'failed', error: entry.error } : { state: 'waiting' });
  }

  /**
   * Puts this viewer's profile in the outbox when it changed or SubEtha would soon drop it
   * (C2). From a click, it is sent at once (connecting first); otherwise with the next send.
   * force sends it even if nothing changed; send: false only queues it (from within a send).
   */
  async function publishProfile({ click = false, force = false, send = true } = {}) {
    const handle = getHandle();
    if (!frame || !handle || (!force && !getProfileAuto())) return false;
    const message = ownProfile({ name: getPublisher(), posts: getPosted(), follows: getChannels(), names: getSpotNames(), archive: getProfileArchive() });
    const queued = outbox.profile;
    if (!force && !(queued ? queued.body.message !== message.message : profileDue(message, getProfileSent()))) return false;
    for (const entry of outbox.entries.filter(isProfile)) await outbox.remove(entry.id);
    const topic = topicName(handle, PROFILE);
    await outbox.queue({ id: `profile-${newMediaId()}`, kind: 'profile', topic, handle, body: { topic, ...message } });
    onProfile({ state: 'waiting' });
    if (!send) return true;
    // The frame's approval panel shows only in this dialog; elsewhere, connect only a browser
    // that needs no approval (it answers at once).
    if (click && !isConnected() && frame.consented) await frame.reconnect().catch(() => false);
    if (isConnected()) await flush();
    return true;
  }

  /** Whether a topic just posted to is still closed to readers. */
  const isPrivate = async (topic, since) => (await pollTopic(topic, { since }).catch(() => null))?.status === 'private';
  async function onSent(entry, envelope) {
    if (isProfile(entry)) {
      setProfileSent({ message: entry.body.message, at: Date.now() });
      onSentProfile(entry.handle, { ...envelope, content_type: 'application/json', message: entry.body.message });
      const closed = await isPrivate(entry.topic, envelope.id) && !(await openTopic(entry.topic));
      onProfile({ state: closed ? 'private' : 'sent' });
      return;
    }
    keep([envelope]);
    // Profiles list the channels their handle posts to.
    const channel = parseTopic(entry.topic)?.channel;
    if (channel && !getPosted().includes(channel)) { addPosted(channel); await publishProfile({ send: false }); }
    if (place && entry.topic === topicOf(getHandle() ?? entry.handle) && add(envelope)) render();
    if (place && entry.topic === topicOf(entry.handle)) {
      say('Posted.');
      // A topic is private until its owner opens it up in SubEtha's console.
      if (await isPrivate(entry.topic, envelope.id)) await showSetup(entry.topic);
    }
  }
  function onStopped(entry, error, outcome) {
    const { waiting } = outbox.summary();
    if (isProfile(entry) && !waiting) return reportProfile();
    const waits = waiting === 1 ? 'Your post waits' : `${waiting} posts wait`;
    if (error?.code === 'price') say(`${error.message} ${waits} on this device: Send now asks you first.`);
    else if (error?.depositUrl || error?.linkUrl) say(...errorText(error), ` ${waits} on this device.`);
    else say(outcome === 'connect' ? `${waits} on this device. Connect to send.` : `Offline? ${waits} on this device and will be sent when SubEtha can be reached.`);
    renderCompose();
  }
  /** Sends what waits, oldest first, until something stops it. confirm(cost): from a click, asks before a dear post. */
  async function flush({ confirm = null } = {}) {
    if (!frame) return;
    await outbox.flush({ confirm, onSent, onStopped, onFailed: () => { reportProfile(); render(); } });
    render();
  }
  /** From a click: connects if need be, then sends what waits. waits says what is left behind when connecting fails. */
  async function sendNow(waits) {
    say('Posting…');
    try { await ensureConnected(); } catch (error) { say(...errorText(error), waits); return; }
    await flush();
  }
  // Coming back online, and every minute while posts wait, try again.
  addEventListener('online', () => { if (isConnected()) void flush(); if (ui.dialog.open) void load(); });
  setInterval(() => { if (isConnected() && (outbox.summary().waiting || outbox.profile) && navigator.onLine !== false) void flush(); }, 60e3);

  /** Queues queueIt() and sends it, or keeps it until this viewer has connected, which asking says. */
  async function sendOrConnect(what, queueIt, asking) {
    if (getHandle()) { await queueIt(); await sendNow(' It waits on this device.'); return; }
    pending.set(what, queueIt);
    say(asking);
    connect.hidden = false;
    connect.focus();
  }
  async function queueShare(channel, shared) {
    const handle = getHandle(), topic = topicName(handle, channel), body = signed(shared);
    await outbox.queue({ id: shared.id, topic, handle, share: body, body: { topic, ...encodeShare(body) }, place: channel === SHARED ? null : placeOf(place) });
    render();
  }
  async function queueMediaPost(channel, { from: _, ...item }) {
    const handle = getHandle(), topic = topicName(handle, channel), body = signed({ ...item, id: newMediaId() });
    await outbox.queue({ id: body.id, topic, handle, item: body, body: { topic, ...encodePost(body, { channel, placeName: place?.title ?? null }) }, place: placeOf(place) });
    render();
  }
  composer.later.onclick = async () => {
    const post = composer.read();
    if (!post) { if (composer.isEmpty) { say('Write the post first.'); composer.focus(); } return; }
    composer.later.disabled = true;
    try {
      if (!(await composer.publishAttachment(post.item))) return;
      const { content_type: _, ...content } = post.message;
      const summary = (post.item.text || KIND_NAMES[post.item.kind]).slice(0, 60);
      const done = await onPostLater({ id: post.item.id, topic: topicOf(getHandle()), content, label: `${place.title}: ${summary}`, channel: place.channel });
      if (done) { composer.clear(); say('Scheduled. See More → Scheduled.'); }
    } catch (error) { say(error.message); }
    finally { composer.later.disabled = false; }
  };
  compose.onsubmit = async event => {
    event.preventDefault();
    const post = composer.read();
    if (!post) return;
    const { item, message } = post;
    composer.send.disabled = true;
    try {
      if (!(await composer.publishAttachment(item))) return;
      const handle = getHandle(), topic = isRoom() ? place.room : topicOf(handle);
      await outbox.queue({ id: item.id, topic, handle, item, body: { topic, ...message },
        place: { ...placeOf(place), ...(isRoom() ? { room: place.room, owner: place.owner } : {}) } });
      composer.clear(); render();
      await sendNow(' Your post waits on this device.');
    } catch (error) { say(error.message); }
    finally { composer.send.disabled = false; }
  };

  void outbox.refresh();

  return {
    /**
     * place: { channel, title, lat, lon, place (an OSM id, or null), room? ('@owner/pedway_…'), owner? }.
     * A topic's title is '#lost-and-found' and its lat and lon are where the viewer is looking.
     */
    open(next) {
      stop();
      const kind = next.channel === SHARED ? SHARED : parseChannel(next.channel)?.kind ?? 'place';
      place = { ...next, kind }; composer.detach();
      [heading.textContent, about.textContent] = describeChannel(place);
      tools.hidden = kind === SHARED;
      people.element.hidden = isRoom();
      if (isRoom()) share.set(new URL(roomFragment(next.room), location.href).href);
      else if (kind !== SHARED) share.set(shareHref({ channels: [{ channel: next.channel, name: kind === 'place' || kind === 'spot' ? next.title : null }] }));
      say(''); setup.hidden = true;
      renderPeople(); renderCompose();
      people.element.open = !isRoom() && !getFollows().length;
      ui.open();
      void load();
    },
    close() { ui.dialog.close(); },
    get isOpen() { return ui.dialog.open; },
    get channel() { return place?.channel ?? null; },
    get room() { return place?.room ?? null; },
    publishProfile,
    /** Posts an existing map media item to the open channel (C3), publishing its local file to HashBin first if needed. */
    async postMedia(item) {
      if (!frame) { say('Posting is not available in this copy of Pedway Tools.'); return false; }
      try {
        encodePost(item, { channel: place?.channel, placeName: place?.title ?? null });
        const local = item.src?.cid ? await files?.localFile?.(item.src.cid).catch(() => null) : null;
        if (local && !local.published) {
          say('Publishing media file to HashBin…');
          if ((await files.onPublish(item, local.blob))?.redirected) return true;
        }
      } catch (error) { say(error.message); return false; }
      const { channel } = place;
      await sendOrConnect('media', () => queueMediaPost(channel, item), 'Connect to post this media item.');
      return true;
    },
    /**
     * Posts a shared map or pin (SH) to the channel open now, or to 'shared' (the viewer's
     * followers). It waits in the outbox like any post; with no handle yet, it waits for
     * Connect in this dialog. Resolves false with a reason in the dialog when it cannot be one.
     */
    async share(shared) {
      try { encodeShare(signed(shared)); }
      catch (error) { say(error.message); return false; }
      if (!frame) { say('Posting is not available in this copy of Pedway Tools.'); return false; }
      const { channel } = place;
      await sendOrConnect('share', () => queueShare(channel, shared), `Connect to post ${shareName(shared).replace(/^(Map|Pin|Event)/, kind => kind.toLowerCase())}.`);
      return true;
    },
    /** Follows, mutes or channels changed elsewhere. */
    refresh() { if (ui.dialog.open) { renderPeople(); renderTools(); void load(); } },
    /** { waiting, failed }: how many posts wait in the outbox. */
    get outbox() { return outbox.summary(); },
    /** From a click (the status bar): sends what waits, connecting first in its channel if need be. */
    async sendWaiting() {
      const waiting = (await outbox.refresh()).filter(entry => !isProfile(entry));
      const first = waiting.find(entry => entry.state !== 'failed') ?? waiting[0];
      if (!first) return;
      if (first.place && (!ui.dialog.open || place?.channel !== first.place.channel)) this.open(first.place);
      if (first.state === 'failed') return;
      try { await ensureConnected(); } catch (error) { say(...errorText(error)); return; }
      await flush({ confirm: async cost => globalThis.confirm(`Sending costs ${usd(cost)} a post. Send?`) });
    },
  };
}
