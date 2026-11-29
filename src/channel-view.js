// A place's channel (docs/media-and-chat.md, C2, C3 and C5): the posts about one place
// from the people this viewer follows, live while open, with replies, and posting through
// the devicebasedauth.org frame. Reading public channels needs no account.
import { createDialog, element } from '../vendor/fragment-kit-v0.5.0/src/index.js';
import { encodeGeohash } from './geo/geohash.js';
import { SUBETHA_ORIGIN, HANDLE, topicName, encodePost, decodePost } from './channels.js';
import { pollTopic, streamTopics } from './subetha.js';
import { sendOutcome } from './channel-store.js';
import { KIND_NAMES, formatTime, fromChicagoWall, toChicagoWall, newMediaId, publisherName, mediaUrl } from './media.js';
import { renderMarkdown } from './markdown.js';
import { fileCard, showFile } from './media-view.js';
import { getFollows, setFollows, getMutes, setMutes, getHidden, setHidden, getHandle, setHandle, getPublisher } from './viewer-settings.js';
import { copyText } from './location-view.js';

export const CONSOLE_URL = `${SUBETHA_ORIGIN}/console/`;
/** What Pedway asks devicebasedauth.org for: its own namespace on SubEtha, with a monthly cap. */
export const GRANTS = Object.freeze([{ audience: 'subetha.us', actions: ['subetha:publish', 'subetha:subscribe'],
  resources: ['@me/pedway_*'], limits: { spend_usd_per_month: 1 } }]);
/** The policy a public channel topic needs, set once per topic in SubEtha's console. */
export const PUBLIC_POLICY = Object.freeze({ public_read: true, retention_s: 30 * 86400, daily_cap_micros: 100000, monthly_cap_micros: 1000000 });
const ERRORS = {
  insufficient_balance: 'Your SubEtha balance is too low to post. Add funds in the SubEtha console.',
  no_funded_owner: 'Your SubEtha balance is too low to post. Add funds in the SubEtha console.',
  spend_cap_exceeded: 'This month’s spending cap for Pedway Tools is reached.',
  forbidden: 'SubEtha refused: your devicebasedauth.org device may not post here.',
  topic_paused: 'This channel is paused in your SubEtha console.',
  rate_limited: 'Posting too fast. Wait a moment and try again.',
  message_too_large: 'This post is too long for a channel.',
};
const at = handle => `@${handle}`;

/**
 * createFrame({ container }) makes the devicebasedauth.org frame (src/dba-frame.js), or is
 * null where posting is unavailable. onSave(item) adds a post to the map; onSuggest(handles)
 * puts a community list into it.
 */
export function createChannelView({ createFrame = null, store = Promise.resolve(null), files, onSave, onSuggest = null, onOutbox = () => {}, onKept = () => {}, onSettings = () => {} }) {
  // The close event comes a moment after closing; a channel opened again by then keeps going.
  const ui = createDialog('Channel', { id: 'channel-dialog', onClose: () => { if (!ui.dialog.open) stop(); } });
  const heading = ui.dialog.querySelector('h2');
  ui.body.classList.add('channel-body');
  const about = element('p', '', { className: 'channel-about' });

  // People: whom this viewer follows here, and whom they muted.
  const people = element('details', null, { className: 'channel-people', id: 'channel-people' });
  const peopleSummary = element('summary', 'People you follow');
  const followList = element('ul', null, { className: 'channel-handles', id: 'channel-follows' });
  const muteList = element('ul', null, { className: 'channel-handles', id: 'channel-mutes' });
  const muteHeading = element('p', 'Muted', { className: 'channel-subhead' });
  const followForm = element('form', null, { className: 'channel-follow-form' });
  const followInput = element('input', null, { id: 'channel-follow-handle', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'alice', 'aria-describedby': 'channel-follow-note' });
  const followLabel = element('label', 'Follow a SubEtha handle', { for: 'channel-follow-handle' });
  const followButton = element('button', 'Follow', { type: 'submit', id: 'channel-follow' });
  const followNote = element('p', 'There is no directory: you see the posts of the people you follow, here and at every place.', { className: 'media-hint', id: 'channel-follow-note' });
  followForm.append(followLabel, followInput, followButton);
  const suggest = element('button', 'Suggest these people in this map', { type: 'button', id: 'channel-suggest' });
  const suggestNote = element('p', '', { className: 'media-hint', role: 'status' });
  suggest.onclick = () => { onSuggest?.(getFollows()); suggestNote.textContent = 'The map’s link now offers whoever opens it to follow them.'; };
  people.append(peopleSummary, followList, followForm, followNote, ...(onSuggest ? [suggest, suggestNote] : []), muteHeading, muteList);

  const state = element('p', '', { className: 'channel-state', id: 'channel-state', role: 'status' });
  const notes = element('ul', null, { className: 'channel-notes', id: 'channel-notes' });
  const list = element('ol', null, { className: 'channel-posts', id: 'channel-posts', 'aria-label': 'Posts, oldest first' });
  const empty = element('p', '', { className: 'channel-empty', id: 'channel-empty' });

  // Compose: posting needs a devicebasedauth.org device linked to a SubEtha account.
  const compose = element('form', null, { className: 'channel-compose', id: 'channel-compose' });
  const who = element('p', '', { className: 'channel-who', id: 'channel-who' });
  const connect = element('button', 'Connect to post', { type: 'button', id: 'channel-connect' });
  const connectNote = element('p', '', { className: 'media-hint', id: 'channel-connect-note' });
  const replying = element('p', '', { className: 'channel-replying', id: 'channel-replying', hidden: '' });
  const cancelReply = element('button', 'Not a reply', { type: 'button', id: 'channel-reply-cancel' });
  const textLabel = element('label', 'Post', { for: 'channel-text' });
  const text = element('textarea', null, { id: 'channel-text', rows: 3, maxlength: 1000 });
  const send = element('button', 'Post', { type: 'submit', id: 'channel-send' });
  const sendState = element('p', '', { className: 'channel-send-state', id: 'channel-send-state', role: 'status' });
  const setup = element('div', null, { className: 'channel-setup', id: 'channel-setup', hidden: '' });
  const writing = element('div', null, { className: 'channel-writing' });
  writing.append(replying, textLabel, text, send);
  compose.append(who, connect, connectNote, writing, sendState, setup);
  // The frame's own panel (approving this browser) shows in the dialog: outside a modal
  // dialog the page is inert, so it could not be used.
  const frame = createFrame?.({ container: compose }) ?? null;
  ui.body.append(about, people, state, notes, list, empty, ...(frame ? [compose] : []));

  let place = null, controller = null, replyTo = null;
  // Whether the frame has connected in this page: its credential outlives the page, but each
  // page asks it again (from a click; it answers at once when nothing new is asked).
  let connected = false;
  // The outbox (C4): posts written here, oldest first, until SubEtha takes them.
  let waiting = [], flushing = null;
  const memoryOutbox = new Map();   // where IndexedDB is unavailable, for as long as the page is open
  const posts = new Map();   // message id → decoded post
  const urls = new Set(), controllers = new Set();
  const view = { urls, controllers, relayout: () => {} };

  function stop() {
    controller?.abort(); controller = null;
    for (const url of urls) URL.revokeObjectURL(url);
    for (const download of controllers) download.abort();
    urls.clear(); controllers.clear();
  }
  const topicOf = handle => topicName(handle, place.channel);
  const readers = () => {
    const mutes = new Set(getMutes()), mine = getHandle();
    return [...new Set([...getFollows(), ...(mine ? [mine] : [])])].filter(handle => !mutes.has(handle));
  };

  // Follows and mutes change what the map shows too: renderPeople follows every change.
  function renderPeople() {
    onSettings();
    const follows = getFollows(), mutes = getMutes();
    peopleSummary.textContent = `People you follow (${follows.length})`;
    suggest.hidden = !follows.length; suggestNote.textContent = '';
    followList.replaceChildren(...follows.map(handle => {
      const li = element('li', null);
      const remove = element('button', 'Unfollow', { type: 'button', 'aria-label': `Unfollow ${at(handle)}` });
      remove.onclick = () => { setFollows(getFollows().filter(value => value !== handle)); renderPeople(); load(); };
      li.append(element('span', at(handle)), remove);
      return li;
    }));
    muteHeading.hidden = muteList.hidden = !mutes.length;
    muteList.replaceChildren(...mutes.map(handle => {
      const li = element('li', null);
      const unmute = element('button', 'Unmute', { type: 'button', 'aria-label': `Unmute ${at(handle)}` });
      unmute.onclick = () => { setMutes(getMutes().filter(value => value !== handle)); renderPeople(); load(); };
      li.append(element('span', at(handle)), unmute);
      return li;
    }));
  }
  followForm.onsubmit = event => {
    event.preventDefault();
    const handle = followInput.value.trim().replace(/^@/, '').toLowerCase();
    if (!HANDLE.test(handle)) { state.textContent = 'A SubEtha handle is 1 to 39 letters, digits and hyphens, such as alice.'; return; }
    setFollows([...getFollows(), handle]);
    setMutes(getMutes().filter(value => value !== handle));
    followInput.value = '';
    renderPeople(); load();
  };

  function postView(post) {
    const li = element('li', null, { className: 'channel-post', 'data-post': post.id });
    const head = element('p', null, { className: 'channel-post-head' });
    const name = publisherName(post.item.by);
    head.append(element('strong', name), ' ', element('span', `${at(post.handle)} on SubEtha`, { className: 'channel-verified', title: 'SubEtha published this in this account; the handle cannot be forged.' }),
      ' · ', element('time', formatTime(post.item.time), { datetime: post.item.time }));
    li.append(head);
    if (post.re) {
      const answered = posts.get(post.re);
      li.append(element('p', answered ? `Replying to ${publisherName(answered.item.by)}: ${(answered.item.text ?? KIND_NAMES[answered.item.kind]).slice(0, 80)}` : 'Replying to an earlier post', { className: 'channel-re' }));
    }
    if (post.item.kind !== 'text') li.append(element('p', KIND_NAMES[post.item.kind], { className: 'channel-kind' }));
    if (post.item.text) { const body = element('div', null, { className: 'media-text' }); body.append(renderMarkdown(post.item.text)); li.append(body); }
    if (mediaUrl(post.item)) {
      const slot = element('div', null, { className: 'media-slot' }), card = fileCard(post.item);
      li.append(slot, card);
      showFile(post.item, slot, card, { ...files, localFile: null }, view);
    }
    const actions = element('div', null, { className: 'channel-post-actions' });
    const reply = element('button', 'Reply', { type: 'button', className: 'channel-reply' });
    reply.onclick = () => { replyTo = post; showReply(); text.focus(); };
    const save = element('button', 'Save to map', { type: 'button', className: 'channel-save' });
    save.onclick = () => { save.disabled = true; save.textContent = onSave(post.item) ? 'Saved to map' : 'Already on the map'; };
    const hide = element('button', 'Hide', { type: 'button', className: 'channel-hide', 'aria-label': `Hide this post by ${at(post.handle)}` });
    hide.onclick = () => { setHidden([...getHidden(), post.id]); posts.delete(post.id); render(); onSettings(); state.textContent = 'Hidden on this device.'; };
    actions.append(...(frame && getHandle() ? [reply] : []), save, hide);
    if (post.handle !== getHandle()) {
      const mute = element('button', `Mute ${at(post.handle)}`, { type: 'button', className: 'channel-mute' });
      mute.onclick = () => { setMutes([...getMutes(), post.handle]); renderPeople(); load(); state.textContent = `${at(post.handle)} is muted on this device.`; };
      actions.append(mute);
    }
    li.append(actions);
    return li;
  }
  function pendingView(entry) {
    const li = element('li', null, { className: `channel-post channel-pending${entry.state === 'failed' ? ' channel-failed' : ''}`, 'data-pending': entry.id });
    const head = element('p', null, { className: 'channel-post-head' });
    head.append(element('strong', publisherName(entry.item.by) || at(entry.handle)), ' · ',
      element('span', entry.state === 'failed' ? `Not sent: ${entry.error}` : 'Waiting to send from this device', { className: 'channel-pending-state' }));
    const body = element('div', null, { className: 'media-text' });
    body.append(renderMarkdown(entry.item.text ?? ''));
    const discard = element('button', 'Discard', { type: 'button', className: 'channel-discard', 'aria-label': 'Discard this unsent post' });
    discard.onclick = async () => { await removeEntry(entry.id); render(); };
    const actions = element('div', null, { className: 'channel-post-actions' });
    actions.append(discard);
    li.append(head, body, actions);
    return li;
  }
  function render() {
    const shown = [...posts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const mine = place && getHandle() ? topicOf(getHandle()) : null;
    const pending = waiting.filter(entry => entry.topic === mine);
    list.replaceChildren(...shown.map(postView), ...pending.map(pendingView));
    empty.hidden = shown.length + pending.length > 0;
    empty.textContent = readers().length ? 'No posts here yet from the people you follow.' : 'Follow someone to see their posts here.';
  }
  // Keeps what arrived from SubEtha on this device, so the channel reads offline (C4).
  // onKept passes them on to the map's channel posts (src/post-layer.js).
  const keep = envelopes => { void store.then(kept => kept?.keep(envelopes)).catch(() => {}); onKept(envelopes); };
  function add(envelope) {
    const post = decodePost(envelope);
    if (!post || post.topic !== topicOf(post.handle) || posts.has(post.id)) return false;
    if (getMutes().includes(post.handle) || getHidden().includes(post.id)) return false;
    posts.set(post.id, post);
    return true;
  }

  async function load() {
    if (!place) return;
    controller?.abort();
    const current = controller = new AbortController();
    posts.clear(); render(); notes.replaceChildren();
    const handles = readers();
    if (!handles.length) { state.textContent = ''; return; }
    state.textContent = 'Loading posts…';
    // First what this device kept, then only what is newer from SubEtha.
    const kept = await store.then(value => value?.posts(handles.map(topicOf)) ?? []).catch(() => []);
    if (current.signal.aborted) return;
    for (const envelope of kept) add(envelope);
    render();
    const newest = topic => kept.filter(envelope => envelope.topic === topic).map(envelope => envelope.id).sort().at(-1) ?? null;
    const results = await Promise.all(handles.map(handle => pollTopic(topicOf(handle), { since: newest(topicOf(handle)), signal: current.signal }).catch(() => null)));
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
      const mine = handle === getHandle();
      const text = { missing: mine ? 'You have not posted here yet.' : `${at(handle)} has not posted here.`,
        private: mine ? 'Your posts here are not public yet.' : `${at(handle)}’s posts here are not public.`,
        error: `${at(handle)}: ${result.message}` }[result.status];
      notes.append(element('li', text));
      if (mine && result.status === 'private') showSetup(result.topic);
    });
    render();
    if (!live.length) { state.textContent = ''; return; }
    const lastId = [...posts.keys()].sort().at(-1) ?? null;
    void streamTopics(live, { lastId, signal: current.signal,
      onEnvelope: envelope => { if (add(envelope)) { keep([envelope]); render(); } },
      onState: value => { if (!current.signal.aborted) state.textContent = { live: 'Live', waiting: 'Reconnecting…', closed: '' }[value]; } });
  }

  function showReply() {
    replying.hidden = !replyTo;
    if (replyTo) replying.replaceChildren(`Replying to ${publisherName(replyTo.item.by)} `, cancelReply);
  }
  cancelReply.onclick = () => { replyTo = null; showReply(); text.focus(); };

  function renderCompose() {
    if (!frame) return;
    const handle = getHandle();
    who.textContent = handle ? `Posting as ${at(handle)}` : 'Posting needs a SubEtha account linked to devicebasedauth.org. Reading never does.';
    // Once known, the handle needs no Connect: posting connects. Posts that wait do need one.
    connect.hidden = Boolean(handle) && !(summary().waiting && !connected);
    connect.textContent = handle ? 'Connect to send' : 'Connect to post';
    connectNote.textContent = handle ? '' : 'devicebasedauth.org asks you to approve this browser, with a $1 monthly cap. Your SubEtha account pays for your posts and for people reading them.';
    writing.hidden = !handle;
    textLabel.textContent = `Post about ${place?.title ?? 'this place'}`;
  }
  async function ensureConnected() {
    if (connected) return;
    await frame.connect(GRANTS, 'Pedway Tools');
    connected = true;
  }
  async function linkAccount() {
    connect.disabled = true;
    sendState.textContent = 'Waiting for devicebasedauth.org…';
    try {
      await ensureConnected();
      const response = await frame.fetch(`${SUBETHA_ORIGIN}/v1/whoami`);
      if (!response.ok) {
        sendState.replaceChildren('SubEtha does not know this device yet. Link devicebasedauth.org once in the ',
          element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ' (Devices → Link devicebasedauth.org), then connect again.');
        return;
      }
      const { handle } = await response.json();
      if (!handle || !HANDLE.test(handle)) {
        sendState.replaceChildren('Your SubEtha account has no handle yet. Choose one in the ',
          element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ', then connect again.');
        return;
      }
      setHandle(handle);
      onSettings();
      sendState.textContent = `Connected as ${at(handle)}.`;
      renderCompose(); load();
      text.focus();
      void flush();
    } catch (error) {
      sendState.textContent = error.message;
    } finally { connect.disabled = false; }
  }
  connect.onclick = () => linkAccount();

  function showSetup(topic) {
    const policy = JSON.stringify(PUBLIC_POLICY, null, 2);
    const copy = element('button', 'Copy the policy', { type: 'button', id: 'channel-setup-copy' });
    copy.onclick = async () => { copy.textContent = await copyText(policy) ? 'Copied' : 'Copy failed'; };
    setup.replaceChildren(
      element('p', `Only you can read ${topic} so far. SubEtha keeps a new topic private, and only its console can open it up, once per place.`),
      (() => { const p = element('p', 'In the '); p.append(element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ', open Topics, choose this topic, and set its policy to:'); return p; })(),
      element('pre', policy, { className: 'channel-policy' }), copy,
      element('p', 'Your account pays when people read it; the daily and monthly caps (10¢ and $1 here) bound that.', { className: 'media-hint' }));
    setup.hidden = false;
  }

  // The outbox: every post waits here until SubEtha takes it, so one written underground is
  // sent when the connection comes back. Its Idempotency-Key makes a retry after a lost
  // answer return the post SubEtha already has instead of a second one.
  async function refreshOutbox() {
    const kept = await store.catch(() => null);
    waiting = kept ? await kept.outbox().catch(() => [...memoryOutbox.values()]) : [...memoryOutbox.values()];
    onOutbox(summary());
    return waiting;
  }
  async function queueEntry(entry) {
    const kept = await store.catch(() => null);
    try { if (kept) await kept.queue(entry); else memoryOutbox.set(entry.id, { ...entry, created: Date.now(), state: 'waiting' }); }
    catch { memoryOutbox.set(entry.id, { ...entry, created: Date.now(), state: 'waiting' }); }
    await refreshOutbox();
  }
  async function updateEntry(id, fields) {
    if (memoryOutbox.has(id)) memoryOutbox.set(id, { ...memoryOutbox.get(id), ...fields });
    else await (await store)?.update(id, fields);
    await refreshOutbox();
  }
  async function removeEntry(id) {
    memoryOutbox.delete(id);
    await (await store.catch(() => null))?.unqueue(id).catch(() => {});
    await refreshOutbox();
  }
  const summary = () => ({ waiting: waiting.filter(entry => entry.state !== 'failed').length, failed: waiting.filter(entry => entry.state === 'failed').length });

  /** Sends what waits, oldest first, until something stops it. */
  function flush() {
    if (!frame) return Promise.resolve();
    flushing ??= (async () => {
      for (const entry of await refreshOutbox()) {
        if (entry.state === 'failed') continue;
        let outcome, answer = {};
        try {
          const response = await frame.fetch(`${SUBETHA_ORIGIN}/`, { method: 'POST', body: JSON.stringify(entry.body),
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': `pedway-${entry.id}` } });
          answer = await response.json().catch(() => ({}));
          outcome = sendOutcome({ status: response.status });
          if (outcome === 'sent') connected = true;
        } catch (error) {
          outcome = sendOutcome({ error: error.code ?? 'network_error' });
          answer = { message: error.message };
        }
        if (outcome === 'sent') {
          await removeEntry(entry.id);
          const envelope = { ...answer, topic: entry.topic };
          keep([envelope]);
          if (place && entry.topic === topicOf(getHandle() ?? entry.handle) && add(envelope)) render();
          if (place && entry.topic === topicOf(entry.handle)) {
            sendState.textContent = 'Posted.';
            // A topic is private until its owner opens it up in SubEtha's console.
            const check = await pollTopic(entry.topic, { since: answer.id });
            if (check.status === 'private') showSetup(entry.topic);
          }
          continue;
        }
        if (outcome === 'failed') { await updateEntry(entry.id, { state: 'failed', error: ERRORS[answer.error] ?? answer.message ?? 'SubEtha refused it.' }); render(); continue; }
        if (outcome === 'connect') connected = false;
        await updateEntry(entry.id, { error: answer.message ?? null });
        const count = summary().waiting;
        sendState.textContent = outcome === 'connect' ? `${count === 1 ? 'Your post waits' : `${count} posts wait`} on this device. Connect to send.`
          : `Offline? ${count === 1 ? 'Your post waits' : `${count} posts wait`} on this device and will be sent when SubEtha can be reached.`;
        renderCompose();
        break;
      }
      render();
    })().finally(() => { flushing = null; });
    return flushing;
  }
  // Coming back online, and every minute while posts wait, try again.
  addEventListener('online', () => { if (connected) void flush(); if (ui.dialog.open) void load(); });
  setInterval(() => { if (connected && summary().waiting && navigator.onLine !== false) void flush(); }, 60e3);

  compose.onsubmit = async event => {
    event.preventDefault();
    const handle = getHandle();
    const body = text.value.trim();
    if (!handle || !body) return;
    const name = getPublisher();
    const item = { id: newMediaId(), kind: 'text', at: encodeGeohash(place.lat, place.lon, 9), ...(place.place ? { place: place.place } : {}),
      time: fromChicagoWall(toChicagoWall(Date.now())), ...(name ? { by: { name } } : {}), text: body };
    let message;
    try { message = encodePost(item, { re: replyTo?.id ?? null, placeName: place.title }); } catch (error) { sendState.textContent = error.message; return; }
    const topic = topicOf(handle);
    await queueEntry({ id: item.id, topic, handle, item, body: { topic, ...message },
      place: { channel: place.channel, place: place.place ?? null, title: place.title, lat: place.lat, lon: place.lon } });
    text.value = ''; replyTo = null; showReply(); render();
    sendState.textContent = 'Posting…';
    send.disabled = true;
    try { await ensureConnected(); }
    catch (error) { sendState.textContent = `${error.message} Your post waits on this device.`; send.disabled = false; return; }
    await flush();
    send.disabled = false;
  };

  void refreshOutbox();

  return {
    /** place: { channel, title, lat, lon, place (an OSM id, or null for an area) }. */
    open(next) {
      stop();
      place = next; replyTo = null;
      heading.textContent = `${next.title}: channel`;
      about.textContent = `Posts about ${next.title} from the people you follow. SubEtha keeps them up to 30 days. What you post here is public.`;
      sendState.textContent = ''; setup.hidden = true; showReply();
      renderPeople(); renderCompose();
      people.open = !getFollows().length;
      ui.open();
      void load();
    },
    close() { ui.dialog.close(); },
    get isOpen() { return ui.dialog.open; },
    /** { waiting, failed }: how many posts wait in the outbox. */
    get outbox() { return summary(); },
    /** From a click (the status bar): sends what waits, connecting first in its channel if need be. */
    async sendWaiting() {
      const first = (await refreshOutbox()).find(entry => entry.state !== 'failed') ?? waiting[0];
      if (!first) return;
      if (!ui.dialog.open || place?.channel !== first.place.channel) this.open(first.place);
      if (!first || first.state === 'failed') return;
      try { await ensureConnected(); } catch (error) { sendState.textContent = error.message; return; }
      await flush();
    },
  };
}
