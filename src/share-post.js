// "Post to a channel" (docs/services-plan.md, SH): where a map or pin goes on SubEtha. The
// choices: the people who follow you, the channel of the pin or the map's area, the
// channels you follow, or any #name. Posting itself happens in the channel's dialog.
import { createDialog, element } from './kit.js';
import { parseChannelWord, channelLabel } from './channels.js';
import { SHARED } from './identifiers.js';
import { SHARE_COMMENT, shareName, shareLinkTooLong } from './shares.js';
import { mediaTitle } from './media.js';

/**
 * choices(context) resolves [{ channel, label }] for what is being shared; onPost(channel,
 * comment, share) posts a map/pin/event share; onPostMedia(channel, item) posts a map media
 * item (C3); onPublishMap() saves the current map to HashBin and resolves { cid } when a
 * map share's #v1. link is too long for SubEtha's 4,096-byte message limit.
 */
export function createSharePost({ choices, onPost, onPostMedia = null, onPublishMap = null }) {
  const ui = createDialog('Post to a channel', { id: 'share-post-dialog' });
  const what = element('p', '', { className: 'share-post-what', id: 'share-post-what' });
  const form = element('form', null, { className: 'share-post-form' });
  const whereLabel = element('label', 'Where', { for: 'share-post-where' });
  const where = element('select', null, { id: 'share-post-where' });
  const otherLabel = element('label', 'Channel name', { for: 'share-post-other' });
  const other = element('input', null, { id: 'share-post-other', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: '#lost-and-found' });
  const otherRow = element('div', null, { className: 'share-post-other', hidden: '' });
  otherRow.append(otherLabel, other);
  const commentLabel = element('label', 'Say something (optional)', { for: 'share-post-comment' });
  const comment = element('textarea', null, { id: 'share-post-comment', rows: 2, maxlength: SHARE_COMMENT });
  const commentRow = element('div', null, { className: 'share-post-comment' });
  commentRow.append(commentLabel, comment);
  const post = element('button', 'Post', { type: 'submit', id: 'share-post-send' });
  const status = element('p', '', { role: 'status', id: 'share-post-status' });
  const note = element('p', 'What you post is public on SubEtha for 30 days. Shared with your followers, it shows to the people who follow you, under Shared with you.', { className: 'media-hint' });
  form.append(whereLabel, where, otherRow, commentRow, post, status, note);
  ui.body.append(what, form);
  let current = null, currentMedia = null;
  where.onchange = () => { otherRow.hidden = where.value !== 'other'; if (!otherRow.hidden) other.focus(); };
  form.onsubmit = async event => {
    event.preventDefault();
    let channel = where.value;
    if (channel === 'other') {
      const found = parseChannelWord(other.value.trim().replace(/^#/, ''));
      if (!found) { status.textContent = 'Name a channel, such as #lost-and-found.'; other.focus(); return; }
      channel = found.channel;
    }
    if (currentMedia) {
      ui.dialog.close();
      await onPostMedia?.(channel, currentMedia);
      return;
    }
    const text = comment.value.trim();
    let share = current;
    if (shareLinkTooLong({ ...share, ...(text ? { comment: text } : {}) })) {
      if (!onPublishMap) {
        status.textContent = 'This map’s link is too long for a SubEtha post. Remove some pins or notes, or export as a file.';
        return;
      }
      post.disabled = true;
      status.textContent = 'Saving map to HashBin…';
      try {
        const result = await onPublishMap();
        if (result?.redirected) { status.textContent = 'Opening HashBin to save this map…'; return; }
        share = { ...share, link: `#${result.cid}` };
      } catch (error) {
        status.textContent = error?.message ?? 'Could not save this map to HashBin.';
        post.disabled = false;
        return;
      } finally {
        post.disabled = false;
      }
    }
    ui.dialog.close();
    await onPost(channel, text, share);
  };
  return {
    ...ui,
    async open({ share = null, media = null, context = {} }) {
      current = share; currentMedia = media;
      what.textContent = media ? mediaTitle(media) : shareName(share);
      commentRow.hidden = Boolean(media);
      const longMap = Boolean(share && shareLinkTooLong(share));
      note.textContent = media
        ? 'What you post is public on SubEtha for 30 days. If this file is only in your browser so far, it will be published to HashBin first.'
        : longMap && onPublishMap
          ? 'This map’s link is too long for a SubEtha post, so Pedway will save it to HashBin first and post its short link. What you post is public on SubEtha for 30 days.'
          : 'What you post is public on SubEtha for 30 days. Shared with your followers, it shows to the people who follow you, under Shared with you.';
      status.textContent = ''; comment.value = ''; other.value = ''; otherRow.hidden = true; post.disabled = false;
      const list = [...(media ? [] : [{ channel: SHARED, label: 'The people who follow you' }]), ...(await choices(context))];
      const seen = new Set();
      where.replaceChildren(...list.filter(choice => !seen.has(choice.channel) && seen.add(choice.channel))
        .map(choice => element('option', choice.label ?? channelLabel(choice.channel), { value: choice.channel })),
        element('option', 'Another channel…', { value: 'other' }));
      ui.open();
    },
  };
}
