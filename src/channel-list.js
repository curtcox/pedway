// Channels (docs/media-and-chat.md, C2): the channels this viewer follows, opening one by
// name, sharing them as a link, this viewer's profile, and what a shared link offers.
import { createDialog, element } from './kit.js';
import { parseChannelWord, parseShareFragment, channelLabel, topicName, PROFILE } from './channels.js';
import { channelLink, personLink, linkRow, shareHref } from './mentions.js';
import { getChannels, setChannels, getFollows, setFollows, getMutes, setMutes, getHandle, getProfileAuto, setProfileAuto, getProfileSent, getPosted } from './viewer-settings.js';
import { formatTime } from './media.js';

/**
 * onOpen(channel) opens a channel; nameOf(channel) resolves a place channel's name;
 * publish() sends the profile now (from a click); setupView(topic) explains the console
 * step; onSettings() says follows or channels changed.
 */
export function createChannelList({ onOpen, nameOf, publish, setupView, onSettings = () => {}, unreadOf = () => 0, onShared = null }) {
  const ui = createDialog('Channels', { id: 'channels-dialog' });
  ui.body.classList.add('channels-body');

  // Shared with this viewer by a link.
  const offer = element('section', null, { className: 'channels-offer', id: 'channels-offer', hidden: '', 'aria-labelledby': 'channels-offer-heading' });

  const mineHeading = element('h3', 'Channels you follow', { id: 'channels-mine-heading' });
  const mine = element('ul', null, { className: 'channel-list', id: 'channels-mine', 'aria-labelledby': 'channels-mine-heading' });
  const none = element('p', 'None yet. Follow a channel from its page, or open one by name below.', { className: 'media-hint', id: 'channels-none' });
  const why = element('p', 'Posts in them from the people you follow show on the map wherever they are.', { className: 'media-hint' });

  const form = element('form', null, { className: 'channel-follow-form', id: 'channels-go-form' });
  const input = element('input', null, { id: 'channels-go-name', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: '#lost-and-found', 'aria-describedby': 'channels-go-note' });
  form.append(element('label', 'Open a channel', { for: 'channels-go-name' }), input, element('button', 'Open', { type: 'submit', id: 'channels-go' }));
  const formNote = element('p', 'A topic such as #lost-and-found, or a channel link someone shared.', { className: 'media-hint', id: 'channels-go-note' });
  form.onsubmit = event => {
    event.preventDefault();
    const value = input.value.trim();
    const shared = value.includes('#') && /^https?:/.test(value) ? parseShareFragment(new URL(value).hash) : null;
    const word = shared ? null : parseChannelWord(value.replace(/^#/, '').trim().replace(/\s+/g, '-'));
    const channel = shared?.channels[0]?.channel ?? word?.channel;
    if (!channel) { formNote.textContent = 'That is not a channel name. Try a word or two, such as lost and found.'; return; }
    input.value = ''; formNote.textContent = 'A topic such as #lost-and-found, or a channel link someone shared.';
    ui.dialog.close(); onOpen(channel);
  };

  const shareHeading = element('h3', 'Share', { id: 'channels-share-heading' });
  const shareTitle = element('input', null, { id: 'channels-share-title', type: 'text', maxlength: 80, placeholder: 'Pedway regulars' });
  const withPeople = element('input', null, { id: 'channels-share-people', type: 'checkbox' });
  const shareLink = linkRow({ id: 'channels-share-link', label: 'Link to these channels' });
  const shareForm = element('div', null, { className: 'channels-share' });
  const titleRow = element('p', null);
  titleRow.append(element('label', 'Name the list (optional) ', { for: 'channels-share-title' }), shareTitle);
  const peopleRow = element('p', null, { className: 'channels-share-people' });
  peopleRow.append(withPeople, element('label', ' With the people you follow', { for: 'channels-share-people' }));
  shareForm.append(titleRow, peopleRow, shareLink.row);

  const profileHeading = element('h3', 'Your profile', { id: 'channels-profile-heading' });
  const profileAbout = element('p', '', { id: 'channels-profile-about' });
  const auto = element('input', null, { id: 'profile-auto', type: 'checkbox' });
  const autoRow = element('p', null);
  autoRow.append(auto, element('label', ' Publish it as the channels I post to and follow change', { for: 'profile-auto' }));
  const publishNow = element('button', 'Publish now', { type: 'button', id: 'profile-publish' });
  const profileState = element('p', '', { className: 'channel-state', id: 'profile-state', role: 'status' });
  const profileSetup = element('div', null, { className: 'channel-setup', id: 'profile-setup', hidden: '' });
  const profile = element('section', null, { className: 'channels-profile', 'aria-labelledby': 'channels-profile-heading' });
  profile.append(profileHeading, profileAbout, autoRow, publishNow, profileState, profileSetup);
  auto.onchange = () => { setProfileAuto(auto.checked); renderProfile(); };
  publishNow.onclick = async () => {
    publishNow.disabled = true; profileState.textContent = 'Publishing…';
    try { await publish(); } catch (error) { profileState.textContent = error.message; } finally { publishNow.disabled = false; }
  };

  // Maps and pins the people you follow shared with their followers (SH).
  const sharedButton = onShared ? element('button', 'Shared with you', { type: 'button', id: 'channels-shared' }) : null;
  if (sharedButton) sharedButton.onclick = () => onShared();
  ui.body.append(offer, ...(sharedButton ? [sharedButton] : []), mineHeading, mine, none, why, form, formNote, shareHeading, shareForm, profile);

  // Place channels' names, resolved once.
  const names = new Map();
  const named = async channel => {
    if (!names.has(channel)) names.set(channel, channel.startsWith('t-') ? Promise.resolve(null) : nameOf(channel).catch(() => null));
    return names.get(channel);
  };
  async function updateShare() {
    const channels = await Promise.all(getChannels().map(async channel => ({ channel, name: await named(channel) })));
    const people = withPeople.checked ? getFollows() : [];
    shareLink.set(channels.length || people.length ? shareHref({ channels, people, title: shareTitle.value.trim() }) : '');
  }
  shareTitle.oninput = withPeople.onchange = () => void updateShare();

  function renderMine() {
    if (sharedButton) {
      const count = unreadOf('shared');
      sharedButton.textContent = count ? `Shared with you (${count} new)` : 'Shared with you';
    }
    const channels = getChannels().filter(channel => channel !== 'shared');
    mineHeading.textContent = `Channels you follow (${channels.length})`;
    none.hidden = channels.length > 0;
    shareHeading.hidden = shareForm.hidden = !channels.length && !getFollows().length;
    mine.replaceChildren(...channels.slice().reverse().map(channel => {
      const li = element('li', null);
      const link = channelLink(channel), unread = unreadOf(channel);
      const remove = element('button', 'Unfollow', { type: 'button', 'aria-label': `Unfollow ${channelLabel(channel)}` });
      void named(channel).then(name => { if (name) remove.setAttribute('aria-label', `Unfollow ${channelLabel(channel, name)}`); });
      remove.onclick = () => { setChannels(getChannels().filter(value => value !== channel)); onSettings(); render(); };
      li.append(link, ...(unread ? [element('span', `${unread} unread`, { className: 'channel-unread' })] : []), remove);
      return li;
    }));
    void updateShare();
  }

  let status = null;   // what the channel view last said about the profile
  function renderProfile() {
    const handle = getHandle();
    auto.checked = getProfileAuto();
    profile.hidden = false;
    if (!handle) {
      profileAbout.textContent = 'Connect in a place’s channel to post. Your profile then lists the channels you post to and follow (never people), so the people who follow you find them.';
      autoRow.hidden = publishNow.hidden = true; profileState.textContent = ''; profileSetup.hidden = true;
      return;
    }
    autoRow.hidden = publishNow.hidden = false;
    profileAbout.replaceChildren(`It lists the ${getPosted().length} channel${getPosted().length === 1 ? '' : 's'} you posted to and the ${getChannels().length} you follow, never people. It is public: `, personLink(handle), '.');
    const sent = getProfileSent();
    const text = { waiting: 'Waiting to send from this device.', private: null, failed: status?.error ? `Not sent: ${status.error}` : 'Not sent.' }[status?.state];
    profileState.textContent = text ?? (sent ? `Last published ${formatTime(new Date(sent.at).toISOString())}.` : 'Not published yet.');
    if (status?.state === 'private') {
      profileState.textContent = 'Published, but only you can read it so far.';
      profileSetup.replaceChildren(...setupView(topicName(handle, PROFILE)));
      profileSetup.hidden = false;
    } else profileSetup.hidden = true;
  }

  function showOffer(shared) {
    offer.replaceChildren();
    if (!shared) { offer.hidden = true; return; }
    const title = shared.title ? `Shared with you: ${shared.title}` : 'Shared with you';
    offer.append(element('h3', title, { id: 'channels-offer-heading' }));
    const freshChannels = () => shared.channels.map(value => value.channel).filter(channel => !getChannels().includes(channel));
    const freshPeople = () => shared.people.filter(handle => !getFollows().includes(handle));
    if (shared.channels.length) {
      const list = element('ul', null, { className: 'channel-list', id: 'channels-offer-channels', 'aria-label': 'Shared channels' });
      list.append(...shared.channels.map(({ channel, word }) => {
        const li = element('li', null);
        li.append(channelLink(channel, { text: channel.startsWith('t-') ? null : `#${word}` }));
        return li;
      }));
      offer.append(list);
    }
    if (shared.people.length) {
      const list = element('ul', null, { className: 'channel-list', id: 'channels-offer-people', 'aria-label': 'Shared people' });
      list.append(...shared.people.map(handle => { const li = element('li', null); li.append(personLink(handle)); return li; }));
      offer.append(list);
    }
    const all = element('button', 'Follow these', { type: 'button', id: 'channels-offer-follow' });
    const done = element('p', '', { className: 'media-hint', role: 'status' });
    const sync = () => { all.hidden = !freshChannels().length && !freshPeople().length; };
    all.onclick = () => {
      const channels = freshChannels(), people = freshPeople();
      setChannels([...getChannels(), ...channels]);
      setFollows([...getFollows(), ...people]);
      setMutes(getMutes().filter(handle => !people.includes(handle)));
      onSettings(); render(); sync();
      const parts = [channels.length && `${channels.length} channel${channels.length === 1 ? '' : 's'}`, people.length && `${people.length} ${people.length === 1 ? 'person' : 'people'}`].filter(Boolean);
      done.textContent = `Now following ${parts.join(' and ')}.`;
    };
    sync();
    offer.append(all, done);
    offer.hidden = false;
  }

  function render() { renderMine(); renderProfile(); }

  return {
    /** shared: a link's { people, channels, title } to offer, or nothing. */
    open(shared = null) { showOffer(shared); render(); ui.open(); },
    close() { ui.dialog.close(); },
    get isOpen() { return ui.dialog.open; },
    /** The channel view's word on the profile: { state: 'waiting' | 'sent' | 'private' | 'failed', error }. */
    profileStatus(value) { status = value; if (ui.dialog.open) renderProfile(); },
    refresh() { if (ui.dialog.open) render(); },
  };
}
