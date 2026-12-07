// "Post to a channel" (docs/services-plan.md, SH): where a map or pin goes on SubEtha. The
// choices: the people who follow you, the channel of the pin or the map's area, the
// channels you follow, or any #name. Posting itself happens in the channel's dialog.
import { createDialog, element } from './kit.js';
import { parseChannelWord, channelLabel, SHARED } from './channels.js';
import { SHARE_COMMENT, shareName } from './shares.js';

/**
 * choices(context) resolves [{ channel, label }] for what is being shared; onPost(channel,
 * comment) posts it. open({ share, context }) shows the dialog for one share.
 */
export function createSharePost({ choices, onPost }) {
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
  const post = element('button', 'Post', { type: 'submit', id: 'share-post-send' });
  const status = element('p', '', { role: 'status', id: 'share-post-status' });
  const note = element('p', 'What you post is public on SubEtha for 30 days. Shared with your followers, it shows to the people who follow you, under Shared with you.', { className: 'media-hint' });
  form.append(whereLabel, where, otherRow, commentLabel, comment, post, status, note);
  ui.body.append(what, form);
  let current = null;
  where.onchange = () => { otherRow.hidden = where.value !== 'other'; if (!otherRow.hidden) other.focus(); };
  form.onsubmit = async event => {
    event.preventDefault();
    let channel = where.value;
    if (channel === 'other') {
      const found = parseChannelWord(other.value.trim().replace(/^#/, ''));
      if (!found) { status.textContent = 'Name a channel, such as #lost-and-found.'; other.focus(); return; }
      channel = found.channel;
    }
    ui.dialog.close();
    await onPost(channel, comment.value.trim(), current);
  };
  return {
    ...ui,
    async open({ share, context }) {
      current = share;
      what.textContent = shareName(share);
      status.textContent = ''; comment.value = ''; other.value = ''; otherRow.hidden = true;
      const list = [{ channel: SHARED, label: 'The people who follow you' }, ...(await choices(context))];
      const seen = new Set();
      where.replaceChildren(...list.filter(choice => !seen.has(choice.channel) && seen.add(choice.channel))
        .map(choice => element('option', choice.label ?? channelLabel(choice.channel), { value: choice.channel })),
        element('option', 'Another channel…', { value: 'other' }));
      ui.open();
    },
  };
}
