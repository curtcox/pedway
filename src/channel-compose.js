// Writing a post in a channel's dialog: its text, an attached photo, recording or link (C3),
// and the post it answers. Sending it is src/channel-view.js's and the outbox's.
import { element, computeCID } from './kit.js';
import { encodeGeohash } from './geo/geohash.js';
import { encodePost } from './channels.js';
import { KIND_NAMES, formatSize, newMediaId, publisherName } from './media.js';
import { fromChicagoWall, toChicagoWall } from './chicago-time.js';
import { kindOfUrl } from './media-input.js';
import { preparePhoto, prepareRecordingFile } from './media-capture.js';
import { createWordSuggestions } from './word-suggestions.js';
import { getHandle, getPublisher } from './viewer-settings.js';

/** A post or share with the name this viewer publishes under, if they set one. */
export const signed = body => { const name = getPublisher(); return name ? { ...body, by: { name } } : body; };

/**
 * place() is the open channel's place; say(text) shows what is happening; files publishes
 * attachments; complete(kind, query, place) completes # and @; canPostLater adds Post later.
 */
export function createComposer({ place, say, files, complete = null, canPostLater = false }) {
  const writing = element('div', null, { className: 'channel-writing' });
  const replying = element('p', '', { className: 'channel-replying', id: 'channel-replying', hidden: '' });
  const cancelReply = element('button', 'Not a reply', { type: 'button', id: 'channel-reply-cancel' });
  const textLabel = element('label', 'Post', { for: 'channel-text' });
  const text = element('textarea', null, { id: 'channel-text', rows: 3, maxlength: 1000 });
  const suggestions = createWordSuggestions(text, { id: 'channel-suggestions', complete: complete && ((kind, query) => complete(kind, query, place())) });

  const attachRow = element('div', null, { className: 'channel-attach-bar', id: 'channel-attach-bar' });
  const attachPhoto = element('button', 'Attach photo', { type: 'button', id: 'channel-attach-photo' });
  const attachFile = element('button', 'Attach sound or video', { type: 'button', id: 'channel-attach-file' });
  const attachLink = element('button', 'Attach link', { type: 'button', id: 'channel-attach-link' });
  const photoInput = element('input', null, { type: 'file', id: 'channel-photo-input', accept: 'image/*', hidden: '', 'aria-label': 'Choose a photo to attach' });
  const fileInput = element('input', null, { type: 'file', id: 'channel-file-input', accept: 'audio/*,video/*', hidden: '', 'aria-label': 'Choose a sound or video file to attach' });
  attachRow.append(attachPhoto, attachFile, attachLink, photoInput, fileInput);

  const linkBox = element('div', null, { className: 'channel-attach-link-box', id: 'channel-link-box', hidden: '' });
  const linkUrl = element('input', null, { id: 'channel-link-url', type: 'url', placeholder: 'https://…', autocomplete: 'off', spellcheck: 'false' });
  const linkKind = element('select', null, { id: 'channel-link-kind' });
  for (const [value, label] of [['link', 'Link'], ['photo', 'Photo'], ['audio', 'Sound'], ['video', 'Video']]) linkKind.append(element('option', label, { value }));
  const linkRemove = element('button', 'Remove link', { type: 'button', id: 'channel-link-remove' });
  linkBox.append(element('label', 'Link address', { for: 'channel-link-url' }), linkUrl, element('label', 'Kind', { for: 'channel-link-kind' }), linkKind, linkRemove);

  const preview = element('div', null, { className: 'channel-attach-preview', id: 'channel-attach-preview', hidden: '' });
  const attachInfo = element('p', '', { className: 'media-details', id: 'channel-attach-info' });
  const attachRemove = element('button', 'Remove attachment', { type: 'button', id: 'channel-attach-remove' });
  preview.append(attachInfo, attachRemove);

  const submitRow = element('div', null, { className: 'channel-submit-row' });
  const send = element('button', 'Post', { type: 'submit', id: 'channel-send' });
  // Post later (E3): cronly posts it at a time, or again and again.
  const later = element('button', 'Post later…', { type: 'button', id: 'channel-post-later' });
  submitRow.append(send, ...(canPostLater ? [later] : []));
  writing.append(replying, textLabel, text, suggestions.element, attachRow, linkBox, preview, submitRow);

  let replyTo = null;
  let attachment = null;   // null | { mode: 'file', media, blob, published } | { mode: 'link' }

  function setReply(post) {
    replyTo = post;
    replying.hidden = !post;
    if (post) replying.replaceChildren(`Replying to ${publisherName(post.item.by)} `, cancelReply);
  }
  cancelReply.onclick = () => { setReply(null); text.focus(); };

  function clearAttachment() {
    attachment = null;
    linkBox.hidden = true; linkUrl.value = ''; linkKind.value = 'link';
    preview.hidden = true; attachInfo.textContent = '';
  }
  const uploadLimit = () => files?.publisher?.maxBytes || 1024 * 1024;
  attachPhoto.onclick = () => photoInput.click();
  attachFile.onclick = () => fileInput.click();
  attachLink.onclick = () => {
    clearAttachment();
    attachment = { mode: 'link' };
    linkBox.hidden = false;
    linkUrl.focus();
  };
  linkUrl.oninput = () => { if (linkUrl.value.trim()) linkKind.value = kindOfUrl(linkUrl.value.trim()); };
  linkRemove.onclick = attachRemove.onclick = () => { clearAttachment(); text.focus(); };
  /** Attaches the chosen file: prepare(file, { maxBytes }) makes it ready, describe(prepared) says what it is. */
  function onChoose(input, progress, prepare, describe) {
    input.onchange = async () => {
      const file = input.files?.[0]; input.value = '';
      if (!file) return;
      say(progress);
      try {
        const prepared = await prepare(file, { maxBytes: uploadLimit() });
        const { bytes, ext, type, w, h, dur } = prepared;
        const cid = await computeCID(bytes);
        clearAttachment();
        attachment = { mode: 'file', blob: new Blob([bytes], { type }), published: false,
          media: { kind: prepared.kind ?? 'photo', src: { cid, ext, type, size: bytes.length }, ...(w ? { w, h } : {}), ...(dur ? { dur } : {}) } };
        attachInfo.textContent = `${describe(prepared)} Uploaded to HashBin when posted.`;
        preview.hidden = false;
        say('');
      } catch (error) { say(error.message); }
    };
  }
  onChoose(photoInput, 'Preparing photo…', preparePhoto,
    ({ w, h, bytes }) => `Photo attached (${w} × ${h}, ${formatSize(bytes.length)}, EXIF stripped).`);
  onChoose(fileInput, 'Checking file…', prepareRecordingFile,
    ({ kind, bytes }) => `${KIND_NAMES[kind]} attached (${formatSize(bytes.length)}).`);

  return {
    element: writing, send, later,
    focus() { text.focus(); },
    /** Nothing written or attached yet. */
    get isEmpty() { return !text.value.trim() && !attachment; },
    reply(post) { setReply(post); text.focus(); },
    /** Another channel opened: what is attached and the post answered belonged to the last one. */
    detach() { setReply(null); clearAttachment(); },
    /** The post was taken. */
    clear() { text.value = ''; setReply(null); clearAttachment(); suggestions.hide(); },
    render(where) {
      attachPhoto.hidden = attachFile.hidden = !files?.publisher?.enabled;
      textLabel.textContent = where?.kind === 'topic' ? `Post in ${where.title}` : `Post about ${where?.title ?? 'this place'}`;
    },
    /** The post being written, as an item and its SubEtha message; null (saying why) when it cannot be one. */
    read() {
      const body = text.value.trim(), where = place();
      if (!getHandle() || (!body && !attachment)) return null;
      // A topic's posts carry only a rough location (about 5 km), so they stay off the map.
      const base = signed({ id: newMediaId(), at: encodeGeohash(where.lat, where.lon, where.kind === 'topic' ? 5 : 9), ...(where.place ? { place: where.place } : {}),
        time: fromChicagoWall(toChicagoWall(Date.now())), ...(body ? { text: body } : {}) });
      let media = { kind: 'text' };
      if (attachment?.mode === 'link') {
        const url = linkUrl.value.trim();
        if (!url) { say('Enter a link address, or remove the link.'); linkUrl.focus(); return null; }
        media = { kind: linkKind.value, src: { url } };
      } else if (attachment) media = attachment.media;
      const item = { ...base, ...media };
      try { return { item, message: encodePost(item, { channel: where.channel, re: replyTo?.id ?? null, placeName: where.title }) }; }
      catch (error) { say(error.message); return null; }
    },
    /** Uploads an attached file to HashBin before posting or scheduling (C3, S2); false when the browser leaves for HashBin. */
    async publishAttachment(item) {
      if (attachment?.mode !== 'file' || attachment.published) return true;
      say('Publishing attachment to HashBin…');
      const result = await files.onPublish(item, attachment.blob);
      if (result?.redirected) return false;
      attachment.published = true;
      return true;
    },
  };
}
