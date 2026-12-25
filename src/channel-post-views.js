// How a channel's posts look in its dialog: a post, a shared map, pin or event (SH), and one
// still waiting in the outbox. What their buttons do is passed in.
import { element } from './kit.js';
import { shareName } from './shares.js';
import { eventTimeText } from './events.js';
import { KIND_NAMES, publisherName, mediaUrl } from './media.js';
import { formatTime } from './chicago-time.js';
import { renderRich, personLink } from './mentions.js';
import { fileCard, showFile } from './media-view.js';
import { getFollows, getHandle } from './viewer-settings.js';

function button(label, className, onclick, about = null) {
  const made = element('button', label, { type: 'button', className, ...(about ? { 'aria-label': about } : {}) });
  made.onclick = onclick;
  return made;
}
/** A button that adds something to the map once; add() says whether it was new. */
function addButton(label, className, done, add) {
  return button(label, className, ({ currentTarget: made }) => { made.disabled = true; made.textContent = add() ? done : 'Already on the map'; });
}
function richText(markdown, className = 'media-text') {
  const body = element('div', null, { className });
  body.append(renderRich(markdown));
  return body;
}
/** The note of a shared pin or event, saying so when the post holds only its start. */
const sharedNote = (md, cut) => md ? [richText(md, 'media-text channel-share-note'),
  ...(cut ? [element('p', 'The rest of the note is in the map.', { className: 'media-hint' })] : [])] : [];
function postHead(name, handle, ...rest) {
  const head = element('p', null, { className: 'channel-post-head' });
  const verified = element('span', null, { className: 'channel-verified', title: 'SubEtha published this in this account; the handle cannot be forged.' });
  verified.append(personLink(handle), ' on SubEtha');
  head.append(element('strong', name), ' ', verified, ...rest);
  return head;
}

/**
 * files shows media (src/media-view.js), loading into media, { urls, controllers }.
 * find(id) is a post shown now; canReply() is whether this viewer can post here.
 */
export function createPostViews({ files, media, find, canReply, onReply, onSave, onHide, onFollow, onMute, onDiscard, onOpenMap, onAddPin, onAddEvent }) {
  const actionsOf = buttons => { const row = element('div', null, { className: 'channel-post-actions' }); row.append(...buttons); return row; };
  const hideButton = (post, what) => button('Hide', 'channel-hide', () => onHide(post), `Hide this ${what} by @${post.handle}`);
  const followButton = ({ handle }) => handle === getHandle() || getFollows().includes(handle) ? []
    : [button(`Follow @${handle}`, 'channel-follow-person', () => onFollow(handle))];

  // A shared map opens with Open; a shared pin or event can be added to the map open now.
  function shareView(post) {
    const { share } = post, name = shareName(share);
    const li = element('li', null, { className: 'channel-post channel-share', 'data-post': post.id, 'data-share': share.kind });
    li.append(postHead(share.by?.name ?? `@${post.handle}`, post.handle, ' shared'), element('p', name, { className: 'channel-share-name' }));
    if (share.comment) li.append(richText(share.comment));
    if (share.kind === 'event') li.append(element('p', eventTimeText(share.event), { className: 'event-when' }));
    li.append(...sharedNote((share.pin ?? share.event)?.md, share.cut));
    const add = { pin: () => onAddPin(share.pin), event: () => onAddEvent(share.event) }[share.kind];
    li.append(actionsOf([
      ...(share.link ? [button('Open', 'channel-share-open', () => onOpenMap(share.link), `Open ${name}`)] : []),
      ...(add ? [addButton('Add to my map', 'channel-share-add', 'Added to the map', add)] : []),
      hideButton(post, 'share'), ...followButton(post)]));
    return li;
  }
  function answeredText(id) {
    const answered = find(id);
    if (!answered) return 'Replying to an earlier post';
    if (answered.share) return `Replying to ${shareName(answered.share)}`;
    const { item } = answered;
    return `Replying to ${publisherName(item.by)}: ${(item.text ?? KIND_NAMES[item.kind]).slice(0, 80)}`;
  }
  function itemView(post) {
    const { item } = post;
    const li = element('li', null, { className: 'channel-post', 'data-post': post.id });
    li.append(postHead(publisherName(item.by), post.handle, ' · ', element('time', formatTime(item.time), { datetime: item.time })));
    if (post.re) li.append(element('p', answeredText(post.re), { className: 'channel-re' }));
    if (item.kind !== 'text') li.append(element('p', KIND_NAMES[item.kind], { className: 'channel-kind' }));
    if (item.text) li.append(richText(item.text));
    if (mediaUrl(item)) {
      const slot = element('div', null, { className: 'media-slot' }), card = fileCard(item);
      li.append(slot, card);
      showFile(item, slot, card, { ...files, localFile: null }, media);
    }
    li.append(actionsOf([
      ...(canReply() ? [button('Reply', 'channel-reply', () => onReply(post))] : []),
      addButton('Save to map', 'channel-save', 'Saved to map', () => onSave(item)),
      hideButton(post, 'post'), ...followButton(post),
      ...(post.handle !== getHandle() ? [button(`Mute @${post.handle}`, 'channel-mute', () => onMute(post.handle))] : [])]));
    return li;
  }
  function pendingView(entry) {
    const failed = entry.state === 'failed';
    const li = element('li', null, { className: `channel-post channel-pending${failed ? ' channel-failed' : ''}`, 'data-pending': entry.id });
    const head = element('p', null, { className: 'channel-post-head' });
    head.append(element('strong', (entry.item ? publisherName(entry.item.by) : entry.share.by?.name) || `@${entry.handle}`), ' · ',
      element('span', failed ? `Not sent: ${entry.error}` : 'Waiting to send from this device', { className: 'channel-pending-state' }));
    const body = element('div', null, { className: 'media-text' });
    body.append(entry.share ? shareName(entry.share) : renderRich(entry.item.text || KIND_NAMES[entry.item.kind]));
    li.append(head, body, actionsOf([button('Discard', 'channel-discard', () => onDiscard(entry.id), 'Discard this unsent post')]));
    return li;
  }
  return { postView: post => post.share ? shareView(post) : itemView(post), pendingView };
}
