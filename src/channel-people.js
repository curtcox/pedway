// Whom this viewer follows and mutes, as listed in a channel's dialog (docs/media-and-chat.md,
// C2 and C5), and the changes a post's buttons make to those lists.
import { element } from './kit.js';
import { HANDLE } from './identifiers.js';
import { personLink } from './mentions.js';
import { getFollows, setFollows, getMutes, setMutes } from './viewer-settings.js';

export const unmute = handle => setMutes(getMutes().filter(value => value !== handle));
export const mute = handle => setMutes([...getMutes(), handle]);
export const unfollow = handle => setFollows(getFollows().filter(value => value !== handle));
/** Following someone ends muting them. */
export function follow(handle) { setFollows([...getFollows(), handle]); unmute(handle); }

/**
 * onChange() follows a change made here, whose posts must load again; say(text) reports
 * a problem; onSuggest(handles) puts them in the map; onModeration() opens the full lists.
 */
export function createChannelPeople({ onChange, say, onSuggest = null, onModeration = null }) {
  const people = element('details', null, { className: 'channel-people', id: 'channel-people' });
  const heading = element('summary', 'People you follow');
  const followList = element('ul', null, { className: 'channel-handles', id: 'channel-follows' });
  const muteList = element('ul', null, { className: 'channel-handles', id: 'channel-mutes' });
  const muteHeading = element('p', 'Muted', { className: 'channel-subhead' });
  const form = element('form', null, { className: 'channel-follow-form' });
  const input = element('input', null, { id: 'channel-follow-handle', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'alice', 'aria-describedby': 'channel-follow-note' });
  form.append(element('label', 'Follow a SubEtha handle', { for: 'channel-follow-handle' }), input, element('button', 'Follow', { type: 'submit', id: 'channel-follow' }));
  const note = element('p', 'There is no directory: you see the posts of the people you follow, here and at every place.', { className: 'media-hint', id: 'channel-follow-note' });
  const suggest = element('button', 'Suggest these people in this map', { type: 'button', id: 'channel-suggest' });
  const suggestNote = element('p', '', { className: 'media-hint', role: 'status' });
  suggest.onclick = () => { onSuggest?.(getFollows()); suggestNote.textContent = 'The map’s link now offers whoever opens it to follow them.'; };
  const moderation = onModeration ? element('button', 'Moderation & lists…', { type: 'button', id: 'channel-moderation' }) : null;
  if (moderation) moderation.onclick = () => onModeration();
  people.append(heading, followList, form, note, ...(onSuggest ? [suggest, suggestNote] : []), muteHeading, muteList, ...(moderation ? [moderation] : []));

  const row = (handle, label, remove) => {
    const li = element('li', null);
    const button = element('button', label, { type: 'button', 'aria-label': `${label} @${handle}` });
    button.onclick = () => { remove(handle); onChange(); };
    li.append(personLink(handle), button);
    return li;
  };
  form.onsubmit = event => {
    event.preventDefault();
    const handle = input.value.trim().replace(/^@/, '').toLowerCase();
    if (!HANDLE.test(handle)) return say('A SubEtha handle is 1 to 39 letters, digits and hyphens, such as alice.');
    follow(handle);
    input.value = '';
    onChange();
  };
  return {
    element: people,
    render() {
      const follows = getFollows(), mutes = getMutes();
      heading.textContent = `People you follow (${follows.length})`;
      suggest.hidden = !follows.length; suggestNote.textContent = '';
      followList.replaceChildren(...follows.map(handle => row(handle, 'Unfollow', unfollow)));
      muteHeading.hidden = muteList.hidden = !mutes.length;
      muteList.replaceChildren(...mutes.map(handle => row(handle, 'Unmute', unmute)));
    },
  };
}
