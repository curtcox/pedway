// A channel (docs/media-and-chat.md, C2, C3 and C5): the posts about one place, area or
// topic from the people this viewer follows, live while open, with replies, and posting
// through Fragment Kit's services and the devicebasedauth.org frame (src/services.js).
// Reading public channels needs no account. Posts and this viewer's profile (C2) are sent
// through the outbox (C4).
import { createDialog, element, computeCID } from './kit.js';
import { encodeGeohash } from './geo/geohash.js';
import { SUBETHA_ORIGIN, ulidAt, topicName, encodePost, decodePost, parseTopic, parseChannel, hostedPolicy, roomFragment } from './channels.js';
import { HANDLE, SHARED, PROFILE } from './identifiers.js';
import { encodeShare, decodeShare, shareName } from './shares.js';
import { eventTimeText } from './events.js';
import { pollTopic, streamTopics } from './subetha.js';
import { errorOutcome } from './services.js';
import { KIND_NAMES, formatSize, newMediaId, publisherName, mediaUrl } from './media.js';
import { formatTime, fromChicagoWall, toChicagoWall } from './chicago-time.js';
import { kindOfUrl } from './media-input.js';
import { preparePhoto, prepareRecordingFile } from './media-capture.js';
import { renderRich, personLink, linkRow, shareHref } from './mentions.js';
import { ownProfile, profileDue } from './profiles.js';
import { fileCard, showFile } from './media-view.js';
import { getFollows, setFollows, getMutes, setMutes, getHidden, setHidden, getHiddenKinds, getHandle, setHandle, getPublisher,
  getChannels, setChannels, getPosted, addPosted, getProfileAuto, getProfileSent, setProfileSent, getProfileArchive, getSpotNames, getRooms, setRooms } from './viewer-settings.js';
import { copyText } from './location-view.js';
import { counted, usd } from './text.js';

export const CONSOLE_URL = `${SUBETHA_ORIGIN}/console/`;
/** The policy a public channel topic needs, set once per topic in SubEtha's console. */
export const PUBLIC_POLICY = Object.freeze({ public_read: true, retention_s: 30 * 86400, daily_cap_micros: 100000, monthly_cap_micros: 1000000 });
const ERRORS = {
  payment_required: 'Your SubEtha balance is too low to post. Add funds in the SubEtha console.',
  budget: 'This month’s spending cap for Pedway Tools is reached.',
  forbidden: 'SubEtha refused: your devicebasedauth.org device may not post here.',
  rate_limited: 'Posting too fast. Wait a moment and try again.',
  too_large: 'This post is too long for a channel.',
};
// A button opening the service's own page, for errors that need the person there (fixed kit URLs).
function errorText(error) {
  const url = error?.code === 'payment_required' ? error.depositUrl : error?.linkUrl;
  if (!url) return [ERRORS[error?.code] ?? error?.message ?? 'Something went wrong.'];
  return [`${error.message} `, element('a', `Open ${new URL(url).hostname}`, { href: url, target: '_blank', rel: 'noopener noreferrer' })];
}
const at = handle => `@${handle}`;
const isProfile = entry => entry.kind === 'profile';

/** What to do once, in SubEtha's console, before others can read a topic. */
export function setupView(topic) {
  const policy = JSON.stringify(PUBLIC_POLICY, null, 2);
  const copy = element('button', 'Copy the policy', { type: 'button', className: 'channel-setup-copy' });
  copy.onclick = async () => { copy.textContent = await copyText(policy) ? 'Copied' : 'Copy failed'; };
  const where = element('p', 'In the ');
  where.append(element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ', open Topics, choose this topic, and set its policy to:');
  return [element('p', `Only you can read ${topic} so far. SubEtha keeps a new topic private, and only its console can open it up, once per topic.`),
    where, element('pre', policy, { className: 'channel-policy' }), copy,
    element('p', 'Your account pays when people read it; the daily and monthly caps (10¢ and $1 here) bound that.', { className: 'media-hint' })];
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
  const modButton = onModeration ? element('button', 'Moderation & lists…', { type: 'button', id: 'channel-moderation' }) : null;
  if (modButton) modButton.onclick = () => onModeration();
  people.append(peopleSummary, followList, followForm, followNote, ...(onSuggest ? [suggest, suggestNote] : []), muteHeading, muteList, ...(modButton ? [modButton] : []));

  // This channel: follow it (or join a hosted room), and share a link to it.
  const tools = element('div', null, { className: 'channel-tools' });
  const followChannel = element('button', 'Follow this channel', { type: 'button', id: 'channel-follow-channel', 'aria-pressed': 'false' });
  const joinRoom = element('button', 'Join this room', { type: 'button', id: 'channel-join-room', 'aria-pressed': 'false', hidden: '' });
  const share = linkRow({ id: 'channel-link', label: 'Link to this channel' });
  tools.append(followChannel, joinRoom, share.row);

  // Hosted rooms (C6): let a room owner set allowed_publishers in SubEtha's console and share the room link.
  const hostBox = element('details', null, { className: 'channel-people channel-host', id: 'channel-host', hidden: '' });
  hostBox.append(element('summary', 'Host a shared room here'));
  const hostIntro = element('p', 'A hosted room lets other SubEtha handles post to one topic you own, so everyone shares one thread and your account pays fan-out. Set allowed_publishers in the SubEtha console:', { className: 'media-hint' });
  const hostPubsLabel = element('label', 'Allowed publishers (SubEtha handles, separated by commas)', { for: 'channel-host-publishers' });
  const hostPubs = element('input', null, { id: 'channel-host-publishers', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'bob, carol' });
  const hostPolicyPre = element('pre', '', { className: 'channel-policy', id: 'channel-host-policy' });
  const hostCopy = element('button', 'Copy the policy', { type: 'button', id: 'channel-host-copy' });
  const hostConsole = element('p', 'In the ');
  hostConsole.append(element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ', open Topics, choose your topic for this channel, and set its policy to the JSON above.');
  const hostShare = linkRow({ id: 'channel-host-link', label: 'Link to your hosted room' });
  const hostOpen = onOpenRoom ? element('button', 'Open as hosted room', { type: 'button', id: 'channel-host-open' }) : null;
  hostBox.append(hostIntro, hostPubsLabel, hostPubs, hostPolicyPre, hostCopy, hostConsole, hostShare.row, ...(hostOpen ? [hostOpen] : []));
  const updateHostPolicy = () => {
    const handles = hostPubs.value.split(/[\s,]+/).filter(Boolean);
    hostPolicyPre.textContent = JSON.stringify(hostedPolicy(handles, PUBLIC_POLICY), null, 2);
  };
  hostPubs.oninput = updateHostPolicy;
  hostCopy.onclick = async () => { hostCopy.textContent = await copyText(hostPolicyPre.textContent) ? 'Copied' : 'Copy failed'; };
  if (hostOpen) hostOpen.onclick = () => { const handle = getHandle(); if (handle && place) onOpenRoom(topicName(handle, place.channel)); };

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

  // Attaching media or a link to a channel post (C3).
  const attachRow = element('div', null, { className: 'channel-attach-bar', id: 'channel-attach-bar' });
  const attachPhotoBtn = element('button', 'Attach photo', { type: 'button', id: 'channel-attach-photo' });
  const attachFileBtn = element('button', 'Attach sound or video', { type: 'button', id: 'channel-attach-file' });
  const attachLinkBtn = element('button', 'Attach link', { type: 'button', id: 'channel-attach-link' });
  const photoInput = element('input', null, { type: 'file', id: 'channel-photo-input', accept: 'image/*', hidden: '', 'aria-label': 'Choose a photo to attach' });
  const fileInput = element('input', null, { type: 'file', id: 'channel-file-input', accept: 'audio/*,video/*', hidden: '', 'aria-label': 'Choose a sound or video file to attach' });
  attachRow.append(attachPhotoBtn, attachFileBtn, attachLinkBtn, photoInput, fileInput);

  const linkBox = element('div', null, { className: 'channel-attach-link-box', id: 'channel-link-box', hidden: '' });
  const linkUrl = element('input', null, { id: 'channel-link-url', type: 'url', placeholder: 'https://…', autocomplete: 'off', spellcheck: 'false' });
  const linkKind = element('select', null, { id: 'channel-link-kind' });
  for (const [value, label] of [['link', 'Link'], ['photo', 'Photo'], ['audio', 'Sound'], ['video', 'Video']]) linkKind.append(element('option', label, { value }));
  const linkRemove = element('button', 'Remove link', { type: 'button', id: 'channel-link-remove' });
  linkBox.append(element('label', 'Link address', { for: 'channel-link-url' }), linkUrl, element('label', 'Kind', { for: 'channel-link-kind' }), linkKind, linkRemove);

  const attachPreview = element('div', null, { className: 'channel-attach-preview', id: 'channel-attach-preview', hidden: '' });
  const attachInfo = element('p', '', { className: 'media-details', id: 'channel-attach-info' });
  const attachRemove = element('button', 'Remove attachment', { type: 'button', id: 'channel-attach-remove' });
  attachPreview.append(attachInfo, attachRemove);

  const send = element('button', 'Post', { type: 'submit', id: 'channel-send' });
  const sendState = element('p', '', { className: 'channel-send-state', id: 'channel-send-state', role: 'status' });
  const setup = element('div', null, { className: 'channel-setup', id: 'channel-setup', hidden: '' });
  const writing = element('div', null, { className: 'channel-writing' });
  // Post later (E3): cronly posts it at a time, or again and again.
  const later = element('button', 'Post later…', { type: 'button', id: 'channel-post-later' });
  const submitRow = element('div', null, { className: 'channel-submit-row' });
  submitRow.append(send, ...(onPostLater ? [later] : []));
  writing.append(replying, textLabel, text, attachRow, linkBox, attachPreview, submitRow);
  compose.append(who, connect, connectNote, writing, sendState, setup);
  // Posting needs the kit's services; the frame's approval panel is the kit's own dialog.
  const frame = services?.available ? services : null;
  // Completing a # or @ word being typed (C2): nearby places, followed channels and people.
  const suggestions = element('ul', null, { className: 'channel-suggestions', id: 'channel-suggestions', hidden: '', 'aria-label': 'Suggestions' });
  writing.insertBefore(suggestions, attachRow);
  ui.body.append(about, tools, people, hostBox, state, notes, list, empty, ...(frame ? [compose] : []));

  let place = null, controller = null, replyTo = null, hiddenKindCount = 0;
  let attachment = null;   // null | { mode: 'file', kind, cid, ext, type, size, blob, w?, h?, dur?, published } | { mode: 'link' }
  let pendingShare = null, pendingMedia = null;   // waiting for this viewer to connect
  const isRoom = () => Boolean(place?.room);
  // Whether the frame has connected in this page: its credential outlives the page, but each
  // page asks it again (from a click; it answers at once when nothing new is asked).
  const isConnected = () => Boolean(frame?.connected);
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
      li.append(personLink(handle), remove);
      return li;
    }));
    muteHeading.hidden = muteList.hidden = !mutes.length;
    muteList.replaceChildren(...mutes.map(handle => {
      const li = element('li', null);
      const unmute = element('button', 'Unmute', { type: 'button', 'aria-label': `Unmute ${at(handle)}` });
      unmute.onclick = () => { setMutes(getMutes().filter(value => value !== handle)); renderPeople(); load(); };
      li.append(personLink(handle), unmute);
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

  // A shared map opens with Open; a shared pin can be added to the map open now.
  function shareView(post) {
    const { share } = post;
    const li = element('li', null, { className: 'channel-post channel-share', 'data-post': post.id, 'data-share': share.kind });
    const head = element('p', null, { className: 'channel-post-head' });
    const verified = element('span', null, { className: 'channel-verified', title: 'SubEtha published this in this account; the handle cannot be forged.' });
    verified.append(personLink(post.handle), ' on SubEtha');
    head.append(element('strong', share.by?.name ?? at(post.handle)), ' ', verified, ' shared');
    li.append(head, element('p', shareName(share), { className: 'channel-share-name' }));
    if (share.comment) { const body = element('div', null, { className: 'media-text' }); body.append(renderRich(share.comment)); li.append(body); }
    if (share.kind === 'pin' && share.pin.md) {
      const note = element('div', null, { className: 'media-text channel-share-note' }); note.append(renderRich(share.pin.md));
      li.append(note);
      if (share.cut) li.append(element('p', 'The rest of the note is in the map.', { className: 'media-hint' }));
    }
    const actions = element('div', null, { className: 'channel-post-actions' });
    if (share.link) {
      const open = element('button', 'Open', { type: 'button', className: 'channel-share-open', 'aria-label': `Open ${shareName(share)}` });
      open.onclick = () => { ui.dialog.close(); onOpenMap(share.link); };
      actions.append(open);
    }
    if (share.kind === 'event') {
      li.append(element('p', eventTimeText(share.event), { className: 'event-when' }));
      if (share.event.md) {
        const note = element('div', null, { className: 'media-text channel-share-note' }); note.append(renderRich(share.event.md));
        li.append(note);
        if (share.cut) li.append(element('p', 'The rest of the note is in the map.', { className: 'media-hint' }));
      }
      const addEvent = element('button', 'Add to my map', { type: 'button', className: 'channel-share-add' });
      addEvent.onclick = () => { addEvent.disabled = true; addEvent.textContent = onAddEvent(share.event) ? 'Added to the map' : 'Already on the map'; };
      actions.append(addEvent);
    }
    if (share.kind === 'pin') {
      const addPin = element('button', 'Add to my map', { type: 'button', className: 'channel-share-add' });
      addPin.onclick = () => { addPin.disabled = true; addPin.textContent = onAddPin(share.pin) ? 'Added to the map' : 'Already on the map'; };
      actions.append(addPin);
    }
    const hide = element('button', 'Hide', { type: 'button', className: 'channel-hide', 'aria-label': `Hide this share by ${at(post.handle)}` });
    hide.onclick = () => { setHidden([...getHidden(), post.id]); posts.delete(post.id); render(); onSettings(); state.textContent = 'Hidden on this device.'; };
    actions.append(hide);
    if (post.handle !== getHandle() && !getFollows().includes(post.handle)) {
      const follow = element('button', `Follow ${at(post.handle)}`, { type: 'button', className: 'channel-follow-person' });
      follow.onclick = () => { setFollows([...getFollows(), post.handle]); setMutes(getMutes().filter(value => value !== post.handle)); renderPeople(); render(); state.textContent = `Following ${at(post.handle)}.`; };
      actions.append(follow);
    }
    li.append(actions);
    return li;
  }
  function postView(post) {
    if (post.share) return shareView(post);
    const li = element('li', null, { className: 'channel-post', 'data-post': post.id });
    const head = element('p', null, { className: 'channel-post-head' });
    const name = publisherName(post.item.by);
    const verified = element('span', null, { className: 'channel-verified', title: 'SubEtha published this in this account; the handle cannot be forged.' });
    verified.append(personLink(post.handle), ' on SubEtha');
    head.append(element('strong', name), ' ', verified,
      ' · ', element('time', formatTime(post.item.time), { datetime: post.item.time }));
    li.append(head);
    if (post.re) {
      const answered = posts.get(post.re);
      const what = answered?.share ? shareName(answered.share) : answered ? `${publisherName(answered.item.by)}: ${(answered.item.text ?? KIND_NAMES[answered.item.kind]).slice(0, 80)}` : null;
      li.append(element('p', what ? `Replying to ${what}` : 'Replying to an earlier post', { className: 'channel-re' }));
    }
    if (post.item.kind !== 'text') li.append(element('p', KIND_NAMES[post.item.kind], { className: 'channel-kind' }));
    if (post.item.text) { const body = element('div', null, { className: 'media-text' }); body.append(renderRich(post.item.text)); li.append(body); }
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
    const canPostHere = Boolean(frame && getHandle() && (!isRoom() || place.owner === getHandle()));
    actions.append(...(canPostHere ? [reply] : []), save, hide);
    if (post.handle !== getHandle()) {
      if (!getFollows().includes(post.handle)) {
        const follow = element('button', `Follow ${at(post.handle)}`, { type: 'button', className: 'channel-follow-person' });
        follow.onclick = () => { setFollows([...getFollows(), post.handle]); setMutes(getMutes().filter(value => value !== post.handle)); renderPeople(); render(); state.textContent = `Following ${at(post.handle)}.`; };
        actions.append(follow);
      }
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
    head.append(element('strong', (entry.item ? publisherName(entry.item.by) : entry.share.by?.name) || at(entry.handle)), ' · ',
      element('span', entry.state === 'failed' ? `Not sent: ${entry.error}` : 'Waiting to send from this device', { className: 'channel-pending-state' }));
    const body = element('div', null, { className: 'media-text' });
    body.append(entry.share ? shareName(entry.share) : renderRich(entry.item.text || KIND_NAMES[entry.item.kind]));
    const discard = element('button', 'Discard', { type: 'button', className: 'channel-discard', 'aria-label': 'Discard this unsent post' });
    discard.onclick = async () => { await removeEntry(entry.id); render(); };
    const actions = element('div', null, { className: 'channel-post-actions' });
    actions.append(discard);
    li.append(head, body, actions);
    return li;
  }
  function render() {
    const shown = [...posts.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
    const mine = place && getHandle() ? (isRoom() ? (place.owner === getHandle() ? place.room : null) : topicOf(getHandle())) : null;
    const pending = mine ? waiting.filter(entry => entry.topic === mine && !isProfile(entry)) : [];
    list.replaceChildren(...shown.map(postView), ...pending.map(pendingView));
    empty.hidden = shown.length + pending.length > 0;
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
      const mine = handle === getHandle();
      const text = isRoom()
        ? { missing: `No posts in ${place.room} yet.`, private: `${place.room} is not public yet.`, error: `${place.room}: ${result.message}` }[result.status]
        : { missing: mine ? 'You have not posted here yet.' : `${at(handle)} has not posted here.`,
            private: mine ? 'Your posts here are not public yet.' : `${at(handle)}’s posts here are not public.`,
            error: `${at(handle)}: ${result.message}` }[result.status];
      notes.append(element('li', text));
      if (mine && result.status === 'private') void showSetup(result.topic);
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
    void publishProfile({ click: Boolean(getHandle()) }).catch(error => { sendState.textContent = error.message; });
  };

  // # and @ completion: the word before the caret, if it is one being typed.
  let suggestToken = 0;
  function typedWord() {
    const before = text.value.slice(0, text.selectionStart ?? text.value.length);
    const match = /(^|[\s(])([#@])([A-Za-z0-9-]*)$/.exec(before);
    return match ? { sigil: match[2], query: match[3], start: before.length - match[3].length - 1 } : null;
  }
  function hideSuggestions() { suggestions.hidden = true; suggestions.replaceChildren(); }
  async function showSuggestions() {
    const word = complete ? typedWord() : null, token = ++suggestToken;
    if (!word) return hideSuggestions();
    const found = await complete(word.sigil === '#' ? 'channel' : 'person', word.query, place).catch(() => []);
    if (token !== suggestToken) return;
    if (!found.length) return hideSuggestions();
    suggestions.replaceChildren(...found.slice(0, 6).map(({ text: insert, label }) => {
      const li = element('li', null);
      const button = element('button', label, { type: 'button', className: 'channel-suggestion' });
      button.onclick = () => {
        const end = text.selectionStart ?? text.value.length;
        text.value = `${text.value.slice(0, word.start)}${insert} ${text.value.slice(end)}`;
        const caret = word.start + insert.length + 1;
        hideSuggestions(); text.focus(); text.setSelectionRange(caret, caret);
      };
      button.onkeydown = event => {
        const buttons = [...suggestions.querySelectorAll('button')], index = buttons.indexOf(button);
        if (event.key === 'ArrowDown') { event.preventDefault(); buttons[Math.min(index + 1, buttons.length - 1)].focus(); }
        if (event.key === 'ArrowUp') { event.preventDefault(); (index ? buttons[index - 1] : text).focus(); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideSuggestions(); text.focus(); }
      };
      li.append(button);
      return li;
    }));
    suggestions.hidden = false;
  }
  text.addEventListener('input', () => void showSuggestions());
  text.addEventListener('keydown', event => {
    if (suggestions.hidden) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); suggestions.querySelector('button')?.focus(); }
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideSuggestions(); }
  });

  function showReply() {
    replying.hidden = !replyTo;
    if (replyTo) replying.replaceChildren(`Replying to ${publisherName(replyTo.item.by)} `, cancelReply);
  }
  cancelReply.onclick = () => { replyTo = null; showReply(); text.focus(); };

  // Attachment controls (C3): photo, sound/video (uploaded to HashBin), or external link.
  function clearAttachment() {
    attachment = null;
    linkBox.hidden = true; linkUrl.value = ''; linkKind.value = 'link';
    attachPreview.hidden = true; attachInfo.textContent = '';
  }
  const canUploadFiles = () => Boolean(files?.publisher?.enabled);
  const uploadLimit = () => files?.publisher?.maxBytes || 1024 * 1024;
  attachPhotoBtn.onclick = () => photoInput.click();
  attachFileBtn.onclick = () => fileInput.click();
  attachLinkBtn.onclick = () => {
    clearAttachment();
    attachment = { mode: 'link' };
    linkBox.hidden = false;
    linkUrl.focus();
  };
  linkUrl.oninput = () => { if (linkUrl.value.trim()) linkKind.value = kindOfUrl(linkUrl.value.trim()); };
  linkRemove.onclick = () => { clearAttachment(); text.focus(); };
  attachRemove.onclick = () => { clearAttachment(); text.focus(); };
  photoInput.onchange = async () => {
    const file = photoInput.files?.[0]; photoInput.value = '';
    if (!file) return;
    sendState.textContent = 'Preparing photo…';
    try {
      const prepared = await preparePhoto(file, { maxBytes: uploadLimit() });
      const cid = await computeCID(prepared.bytes);
      const blob = new Blob([prepared.bytes], { type: prepared.type });
      clearAttachment();
      attachment = { mode: 'file', kind: 'photo', cid, ext: prepared.ext, type: prepared.type, size: prepared.bytes.length, w: prepared.w, h: prepared.h, blob, published: false };
      attachInfo.textContent = `Photo attached (${prepared.w} × ${prepared.h}, ${formatSize(prepared.bytes.length)}, EXIF stripped). Uploaded to HashBin when posted.`;
      attachPreview.hidden = false;
      sendState.textContent = '';
    } catch (error) { sendState.textContent = error.message; }
  };
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0]; fileInput.value = '';
    if (!file) return;
    sendState.textContent = 'Checking file…';
    try {
      const prepared = await prepareRecordingFile(file, { maxBytes: uploadLimit() });
      const cid = await computeCID(prepared.bytes);
      const blob = new Blob([prepared.bytes], { type: prepared.type });
      clearAttachment();
      attachment = { mode: 'file', kind: prepared.kind, cid, ext: prepared.ext, type: prepared.type, size: prepared.bytes.length,
        ...(prepared.w ? { w: prepared.w, h: prepared.h } : {}), ...(prepared.dur ? { dur: prepared.dur } : {}), blob, published: false };
      attachInfo.textContent = `${KIND_NAMES[prepared.kind]} attached (${formatSize(prepared.bytes.length)}). Uploaded to HashBin when posted.`;
      attachPreview.hidden = false;
      sendState.textContent = '';
    } catch (error) { sendState.textContent = error.message; }
  };

  function renderCompose() {
    if (!frame) return;
    const handle = getHandle();
    const guestRoom = Boolean(isRoom() && handle && place.owner !== handle);
    who.textContent = !handle ? 'Posting needs a SubEtha account linked to devicebasedauth.org. Reading never does.'
      : guestRoom ? `Connected as ${at(handle)}. Posting as an invited publisher to ${at(place.owner)}’s hosted room waits on cross-account room posting in SubEtha.`
        : `Posting as ${at(handle)}`;
    // Once known, the handle needs no Connect: posting connects. Posts that wait do need one.
    connect.hidden = Boolean(handle) && !(summary().waiting && !isConnected());
    connect.textContent = handle ? 'Connect to send' : 'Connect to post';
    connectNote.textContent = handle ? '' : consentText();
    writing.hidden = !handle || place?.kind === SHARED || guestRoom;
    attachPhotoBtn.hidden = attachFileBtn.hidden = !canUploadFiles();
    textLabel.textContent = place?.kind === 'topic' ? `Post in ${place.title}` : `Post about ${place?.title ?? 'this place'}`;
    // Hosted room setup (C6): show for connected owners on normal channels.
    const showHost = Boolean(handle && place && place.kind !== SHARED && !isRoom());
    hostBox.hidden = !showHost;
    if (showHost) {
      updateHostPolicy();
      hostShare.set(new URL(roomFragment(topicName(handle, place.channel)), location.href).href);
    }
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
  async function linkAccount() {
    connect.disabled = true;
    sendState.textContent = 'Waiting for devicebasedauth.org…';
    try {
      await ensureConnected();
      let handle;
      try { handle = await frame.whoami(); }
      catch (error) {
        if (error?.code === 'not_linked' || error?.code === 'unauthorized') {
          sendState.replaceChildren('SubEtha does not know this device yet. Link devicebasedauth.org once in the ',
            element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ' (Devices → Link devicebasedauth.org), then connect again.');
          return;
        }
        if (error?.code === 'no_handle') {
          sendState.replaceChildren('Your SubEtha account has no handle yet. Choose one in the ',
            element('a', 'SubEtha console', { href: CONSOLE_URL, target: '_blank', rel: 'noopener noreferrer' }), ', then connect again.');
          return;
        }
        throw error;
      }
      if (!HANDLE.test(handle ?? '')) throw new Error('SubEtha sent a handle Pedway cannot use.');
      setHandle(handle);
      onSettings();
      sendState.textContent = `Connected as ${at(handle)}.`;
      renderCompose(); load();
      text.focus();
      await publishProfile();
      if (pendingShare) { const waitingShare = pendingShare; pendingShare = null; await queueShare(waitingShare); }
      if (pendingMedia) { const waitingMedia = pendingMedia; pendingMedia = null; await queueMediaPost(waitingMedia); }
      void flush();
    } catch (error) {
      sendState.replaceChildren(...errorText(error));
    } finally { connect.disabled = false; }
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

  // The outbox: every post waits here until SubEtha takes it, so one written underground is
  // sent when the connection comes back. A send whose answer was lost is checked before it is
  // tried again (sentBefore), and readers drop a second copy of one item (src/channels.js).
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
  // Counts posts only: a profile waiting goes with the next post, or the next click that connects.
  const summary = () => {
    const posts = waiting.filter(entry => !isProfile(entry));
    return { waiting: posts.filter(entry => entry.state !== 'failed').length, failed: posts.filter(entry => entry.state === 'failed').length };
  };
  const profileWaiting = () => waiting.find(entry => isProfile(entry)) ?? null;
  function reportProfile() {
    const entry = profileWaiting();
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
    const queued = profileWaiting();
    if (!force && !(queued ? queued.body.message !== message.message : profileDue(message, getProfileSent()))) return false;
    for (const entry of waiting.filter(isProfile)) await removeEntry(entry.id);
    const topic = topicName(handle, PROFILE);
    await queueEntry({ id: `profile-${newMediaId()}`, kind: 'profile', topic, handle, body: { topic, ...message } });
    onProfile({ state: 'waiting' });
    if (!send) return true;
    // The frame's approval panel shows only in this dialog; elsewhere, connect only a browser
    // that needs no approval (it answers at once).
    if (click && !isConnected() && frame.consented) await frame.reconnect().catch(() => false);
    if (isConnected()) await flush();
    return true;
  }

  /**
   * Whether an entry whose last send lost its answer reached SubEtha after all: its topic is
   * read (publicly when it can be) for the same item, or the same profile text.
   */
  async function sentBefore(entry) {
    if (!entry.attempted) return null;
    const found = await pollTopic(entry.topic, { since: entry.before ?? null }).catch(() => null);
    if (found?.status !== 'ok') return null;
    return found.envelopes.find(envelope => isProfile(entry) ? envelope.message === entry.body.message
      : entry.share ? decodeShare(envelope)?.share.id === entry.share.id : decodePost(envelope)?.item.id === entry.item.id) ?? null;
  }
  /** Sends what waits, oldest first, until something stops it. confirm(cost): from a click, asks before a dear post. */
  function flush({ confirm = null } = {}) {
    if (!frame) return Promise.resolve();
    flushing ??= (async () => {
      // Each entry once, oldest first, including any queued meanwhile (a profile after a post).
      const tried = new Set();
      for (let entry; (entry = (await refreshOutbox()).find(value => value.state !== 'failed' && !tried.has(value.id)));) {
        tried.add(entry.id);
        let outcome, answer = {}, failure = null;
        try {
          const earlier = await sentBefore(entry);
          if (earlier) answer = earlier;
          else {
            // Marked first: if the answer is lost, the next try looks for the post before sending again.
            await updateEntry(entry.id, { attempted: true, before: ulidAt(Date.now() - 60e3) });
            const sent = await frame.publish(entry.topic, entry.body, { confirm });
            if (!sent.id) throw Object.assign(new Error('SubEtha took the post without saying its id.'), { code: 'unavailable' });
            answer = { id: sent.id, time: Math.floor(Date.now() / 1000), event: 'message', title: entry.body.title, message: entry.body.message, tags: entry.body.tags };
          }
          outcome = 'sent';
        } catch (error) {
          failure = error;
          outcome = errorOutcome(error);
          answer = { message: error.message };
        }
        if (outcome === 'sent' && isProfile(entry)) {
          await removeEntry(entry.id);
          setProfileSent({ message: entry.body.message, at: Date.now() });
          onSentProfile(entry.handle, { ...answer, topic: entry.topic, content_type: 'application/json', message: entry.body.message });
          const check = await pollTopic(entry.topic, { since: answer.id }).catch(() => null);
          const opened = check?.status === 'private' && await openTopic(entry.topic);
          onProfile({ state: check?.status === 'private' && !opened ? 'private' : 'sent' });
          continue;
        }
        if (outcome === 'sent') {
          await removeEntry(entry.id);
          const envelope = { ...answer, topic: entry.topic };
          keep([envelope]);
          // Profiles list the channels their handle posts to.
          const channel = parseTopic(entry.topic)?.channel;
          if (channel && !getPosted().includes(channel)) { addPosted(channel); await publishProfile({ send: false }); }
          if (place && entry.topic === topicOf(getHandle() ?? entry.handle) && add(envelope)) render();
          if (place && entry.topic === topicOf(entry.handle)) {
            sendState.textContent = 'Posted.';
            // A topic is private until its owner opens it up in SubEtha's console.
            const check = await pollTopic(entry.topic, { since: answer.id }).catch(() => null);
            if (check?.status === 'private') await showSetup(entry.topic);
          }
          continue;
        }
        if (outcome === 'failed') { await updateEntry(entry.id, { state: 'failed', error: ERRORS[failure?.code] ?? answer.message ?? 'SubEtha refused it.' }); reportProfile(); render(); continue; }
        await updateEntry(entry.id, { error: answer.message ?? null });
        if (isProfile(entry) && !summary().waiting) { reportProfile(); break; }
        const count = summary().waiting;
        const waits = count === 1 ? 'Your post waits' : `${count} posts wait`;
        if (failure?.code === 'price') sendState.textContent = `${failure.message} ${waits} on this device: Send now asks you first.`;
        else if (failure?.depositUrl || failure?.linkUrl) sendState.replaceChildren(...errorText(failure), ` ${waits} on this device.`);
        else sendState.textContent = outcome === 'connect' ? `${waits} on this device. Connect to send.`
          : `Offline? ${waits} on this device and will be sent when SubEtha can be reached.`;
        renderCompose();
        break;
      }
      render();
    })().finally(() => { flushing = null; });
    return flushing;
  }
  // Coming back online, and every minute while posts wait, try again.
  addEventListener('online', () => { if (isConnected()) void flush(); if (ui.dialog.open) void load(); });
  setInterval(() => { if (isConnected() && (summary().waiting || profileWaiting()) && navigator.onLine !== false) void flush(); }, 60e3);

  async function queueShare({ channel, share: shared }) {
    const handle = getHandle(), name = getPublisher();
    const body = { ...shared, ...(name ? { by: { name } } : {}) };
    const message = encodeShare(body);
    const topic = topicName(handle, channel);
    const where = channel === SHARED ? null : { channel: place.channel, place: place.place ?? null, title: place.title, lat: place.lat, lon: place.lon, kind: place.kind };
    await queueEntry({ id: shared.id, topic, handle, share: body, body: { topic, ...message }, place: where });
    render();
  }
  async function queueMediaPost({ channel, item }) {
    const handle = getHandle(), name = getPublisher();
    const { from, ...rest } = item;
    const body = { ...rest, id: newMediaId(), ...(name ? { by: { name } } : {}) };
    const message = encodePost(body, { placeName: place?.title ?? null });
    const topic = topicName(handle, channel);
    const where = { channel: place.channel, place: place.place ?? null, title: place.title, lat: place.lat, lon: place.lon, kind: place.kind };
    await queueEntry({ id: body.id, topic, handle, item: body, body: { topic, ...message }, place: where });
    render();
  }
  // The post being written, as an item and its SubEtha message; null (saying why) when it cannot be one.
  function composed() {
    const body = text.value.trim();
    if (!getHandle()) return null;
    if (!body && !attachment) return null;
    const name = getPublisher();
    // A topic's posts carry only a rough location (about 5 km), so they stay off the map.
    const base = { id: newMediaId(), at: encodeGeohash(place.lat, place.lon, place.kind === 'topic' ? 5 : 9), ...(place.place ? { place: place.place } : {}),
      time: fromChicagoWall(toChicagoWall(Date.now())), ...(name ? { by: { name } } : {}), ...(body ? { text: body } : {}) };
    let item;
    if (attachment?.mode === 'link') {
      const url = linkUrl.value.trim();
      if (!url) { sendState.textContent = 'Enter a link address, or remove the link.'; linkUrl.focus(); return null; }
      item = { ...base, kind: linkKind.value, src: { url } };
    } else if (attachment?.mode === 'file') {
      item = { ...base, kind: attachment.kind, src: { cid: attachment.cid, ext: attachment.ext, type: attachment.type, size: attachment.size },
        ...(attachment.w ? { w: attachment.w, h: attachment.h } : {}), ...(attachment.dur ? { dur: attachment.dur } : {}) };
    } else {
      item = { ...base, kind: 'text' };
    }
    try { return { item, message: encodePost(item, { re: replyTo?.id ?? null, placeName: place.title }) }; }
    catch (error) { sendState.textContent = error.message; return null; }
  }
  // Uploads an attached local file to HashBin before posting or scheduling (C3, S2).
  async function publishAttachment(item) {
    if (attachment?.mode !== 'file' || attachment.published) return true;
    sendState.textContent = 'Publishing attachment to HashBin…';
    const result = await files.onPublish(item, attachment.blob);
    if (result?.redirected) return false;
    attachment.published = true;
    return true;
  }
  later.onclick = async () => {
    const post = composed();
    if (!post) { if (!text.value.trim() && !attachment) { sendState.textContent = 'Write the post first.'; text.focus(); } return; }
    later.disabled = true;
    try {
      if (!(await publishAttachment(post.item))) return;
      const { content_type, ...content } = post.message;
      const summaryText = (post.item.text || KIND_NAMES[post.item.kind]).slice(0, 60);
      const done = await onPostLater({ id: post.item.id, topic: topicOf(getHandle()), content, label: `${place.title}: ${summaryText}`, channel: place.channel });
      if (done) { text.value = ''; replyTo = null; clearAttachment(); showReply(); hideSuggestions(); sendState.textContent = 'Scheduled. See More → Scheduled.'; }
    } catch (error) { sendState.textContent = error.message; }
    finally { later.disabled = false; }
  };
  compose.onsubmit = async event => {
    event.preventDefault();
    const handle = getHandle();
    const post = composed();
    if (!post) return;
    const { item, message } = post;
    send.disabled = true;
    try {
      if (!(await publishAttachment(item))) { send.disabled = false; return; }
    } catch (error) { sendState.textContent = error.message; send.disabled = false; return; }
    const topic = isRoom() ? place.room : topicOf(handle);
    await queueEntry({ id: item.id, topic, handle, item, body: { topic, ...message },
      place: { channel: place.channel, place: place.place ?? null, title: place.title, lat: place.lat, lon: place.lon, kind: place.kind, ...(isRoom() ? { room: place.room, owner: place.owner } : {}) } });
    text.value = ''; replyTo = null; clearAttachment(); showReply(); hideSuggestions(); render();
    sendState.textContent = 'Posting…';
    try { await ensureConnected(); }
    catch (error) { sendState.replaceChildren(...errorText(error), ' Your post waits on this device.'); send.disabled = false; return; }
    await flush();
    send.disabled = false;
  };

  void refreshOutbox();

  return {
    /**
     * place: { channel, title, lat, lon, place (an OSM id, or null), room? ('@owner/pedway_…'), owner? }.
     * A topic's title is '#lost-and-found' and its lat and lon are where the viewer is looking.
     */
    open(next) {
      stop();
      const kind = next.channel === SHARED ? SHARED : parseChannel(next.channel)?.kind ?? 'place';
      place = { ...next, kind }; replyTo = null; clearAttachment();
      heading.textContent = next.room ? `${next.title}: hosted room` : kind === 'topic' || kind === SHARED ? next.title : `${next.title}: channel`;
      about.textContent = next.room
        ? `Hosted room at ${next.room}. ${at(next.owner)} hosts this shared thread and pays for readers. SubEtha keeps posts up to 30 days.`
        : kind === SHARED
          ? 'Maps, pins and events the people you follow shared with the people who follow them. SubEtha keeps them up to 30 days.'
          : `${kind === 'topic' ? `Posts in ${next.title}` : `Posts about ${next.title}`} from the people you follow. SubEtha keeps them up to 30 days. What you post here is public.`;
      tools.hidden = kind === SHARED;
      people.hidden = Boolean(next.room);
      if (next.room) share.set(new URL(roomFragment(next.room), location.href).href);
      else if (kind !== SHARED) share.set(shareHref({ channels: [{ channel: next.channel, name: kind === 'place' || kind === 'spot' ? next.title : null }] }));
      sendState.textContent = ''; setup.hidden = true; showReply();
      renderPeople(); renderCompose();
      people.open = !next.room && !getFollows().length;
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
      if (!frame) { sendState.textContent = 'Posting is not available in this copy of Pedway Tools.'; return false; }
      try { encodePost(item, { placeName: place?.title ?? null }); }
      catch (error) { sendState.textContent = error.message; return false; }
      if (item.src?.cid && files?.localFile) {
        const local = await files.localFile(item.src.cid).catch(() => null);
        if (local && !local.published) {
          sendState.textContent = 'Publishing media file to HashBin…';
          try {
            const result = await files.onPublish(item, local.blob);
            if (result?.redirected) return true;
          } catch (error) { sendState.textContent = error.message; return false; }
        }
      }
      const waitingMedia = { channel: place.channel, item };
      if (!getHandle()) {
        pendingMedia = waitingMedia;
        sendState.textContent = 'Connect to post this media item.';
        connect.hidden = false;
        connect.focus();
        return true;
      }
      await queueMediaPost(waitingMedia);
      sendState.textContent = 'Posting…';
      try { await ensureConnected(); }
      catch (error) { sendState.replaceChildren(...errorText(error), ' It waits on this device.'); return true; }
      await flush();
      return true;
    },
    /**
     * Posts a shared map or pin (SH) to the channel open now, or to 'shared' (the viewer's
     * followers). It waits in the outbox like any post; with no handle yet, it waits for
     * Connect in this dialog. Resolves false with a reason in the dialog when it cannot be one.
     */
    async share(shared) {
      try { encodeShare({ ...shared, ...(getPublisher() ? { by: { name: getPublisher() } } : {}) }); }
      catch (error) { sendState.textContent = error.message; return false; }
      if (!frame) { sendState.textContent = 'Posting is not available in this copy of Pedway Tools.'; return false; }
      const waitingShare = { channel: place.channel, share: shared };
      if (!getHandle()) {
        pendingShare = waitingShare;
        sendState.textContent = `Connect to post ${shareName(shared).replace(/^(Map|Pin|Event)/, kind => kind.toLowerCase())}.`;
        connect.hidden = false;
        connect.focus();
        return true;
      }
      await queueShare(waitingShare);
      sendState.textContent = 'Posting…';
      try { await ensureConnected(); }
      catch (error) { sendState.replaceChildren(...errorText(error), ' It waits on this device.'); return true; }
      await flush();
      return true;
    },
    /** Follows, mutes or channels changed elsewhere. */
    refresh() { if (ui.dialog.open) { renderPeople(); renderTools(); void load(); } },
    /** { waiting, failed }: how many posts wait in the outbox. */
    get outbox() { return summary(); },
    /** From a click (the status bar): sends what waits, connecting first in its channel if need be. */
    async sendWaiting() {
      const posts = (await refreshOutbox()).filter(entry => !isProfile(entry));
      const first = posts.find(entry => entry.state !== 'failed') ?? posts[0];
      if (!first) return;
      if (first.place && (!ui.dialog.open || place?.channel !== first.place.channel)) this.open(first.place);
      if (!first || first.state === 'failed') return;
      try { await ensureConnected(); } catch (error) { sendState.replaceChildren(...errorText(error)); return; }
      await flush({ confirm: async cost => globalThis.confirm(`Sending costs ${usd(cost)} a post. Send?`) });
    },
  };
}
