// A person (docs/media-and-chat.md, C2): what @alice's profile says (the channels she posts
// to and follows), Follow and Mute, and a link to share her. Opened from @alice in text,
// from a post's handle, and from links like …/pedway/#@alice.
import { createDialog, element } from './kit.js';
import { channelLink, linkRow, shareHref } from './mentions.js';
import { getFollows, setFollows, getMutes, setMutes, getHandle, getChannels, setChannels } from './viewer-settings.js';

/** profiles: src/profiles.js. onSettings() says follows, mutes or followed channels changed. */
export function createPersonView({ profiles, onSettings = () => {}, onOpenArchive = null }) {
  const ui = createDialog('Person', { id: 'person-dialog' });
  const heading = ui.dialog.querySelector('h2');
  ui.body.classList.add('person-body');
  const name = element('p', '', { className: 'person-name', id: 'person-name' });
  const state = element('p', '', { className: 'channel-state', id: 'person-state', role: 'status' });
  const actions = element('div', null, { className: 'person-actions' });
  const follow = element('button', 'Follow', { type: 'button', id: 'person-follow' });
  const mute = element('button', 'Mute', { type: 'button', id: 'person-mute' });
  actions.append(follow, mute);
  const archiveSection = element('div', null, { className: 'person-archive', id: 'person-archive', hidden: '' });
  const postsHeading = element('h3', 'Posts in', { id: 'person-posts-heading' });
  const postsList = element('ul', null, { className: 'channel-list', id: 'person-posts', 'aria-labelledby': 'person-posts-heading' });
  const followsHeading = element('h3', 'Follows', { id: 'person-channels-heading' });
  const followsList = element('ul', null, { className: 'channel-list', id: 'person-channels', 'aria-labelledby': 'person-channels-heading' });
  const followAll = element('button', 'Follow these channels too', { type: 'button', id: 'person-follow-channels' });
  const share = linkRow({ id: 'person-link', label: 'Link to this person' });
  const note = element('p', 'A profile lists channels, never people. Anyone can read it.', { className: 'media-hint' });
  ui.body.append(name, state, actions, archiveSection, postsHeading, postsList, followsHeading, followsList, followAll, share.row, note);

  let handle = null, token = 0;
  const at = value => `@${value}`;

  function renderButtons() {
    const following = getFollows().includes(handle), muted = getMutes().includes(handle), mine = handle === getHandle();
    follow.hidden = mute.hidden = mine;
    follow.textContent = following ? 'Unfollow' : 'Follow';
    follow.setAttribute('aria-label', `${following ? 'Unfollow' : 'Follow'} ${at(handle)}`);
    mute.textContent = muted ? 'Unmute' : 'Mute';
    mute.setAttribute('aria-label', `${muted ? 'Unmute' : 'Mute'} ${at(handle)}`);
  }
  follow.onclick = () => {
    const following = getFollows().includes(handle);
    setFollows(following ? getFollows().filter(value => value !== handle) : [...getFollows(), handle]);
    if (!following) setMutes(getMutes().filter(value => value !== handle));
    renderButtons(); onSettings();
    state.textContent = following ? `You no longer follow ${at(handle)}.` : `Following ${at(handle)}: their posts show in channels and on the map.`;
  };
  mute.onclick = () => {
    const muted = getMutes().includes(handle);
    setMutes(muted ? getMutes().filter(value => value !== handle) : [...getMutes(), handle]);
    renderButtons(); onSettings();
    state.textContent = muted ? `${at(handle)} is no longer muted.` : `${at(handle)} is muted on this device.`;
  };

  const item = channel => { const li = element('li', null); li.append(channelLink(channel)); return li; };
  function renderProfile(profile) {
    name.textContent = profile?.name ?? '';
    name.hidden = !profile?.name;
    archiveSection.hidden = !profile?.archive;
    if (profile?.archive) {
      const openBtn = onOpenArchive ? element('button', 'Open archive map', { type: 'button', id: 'person-archive-open' }) : null;
      if (openBtn) openBtn.onclick = () => { ui.dialog.close(); onOpenArchive(profile.archive); };
      const raw = element('a', 'View on HashBin (256t.us)', { href: `https://256t.us/${profile.archive}`, target: '_blank', rel: 'noopener noreferrer' });
      archiveSection.replaceChildren(element('h3', 'Post archive'), element('p', 'Posts archived beyond SubEtha’s 30-day window on HashBin.', { className: 'media-hint' }),
        ...(openBtn ? [openBtn, ' '] : []), raw);
    } else archiveSection.replaceChildren();
    postsHeading.hidden = postsList.hidden = !profile?.posts.length;
    postsList.replaceChildren(...(profile?.posts ?? []).slice().reverse().map(item));
    followsHeading.hidden = followsList.hidden = !profile?.follows.length;
    followsList.replaceChildren(...(profile?.follows ?? []).slice().reverse().map(item));
    const fresh = (profile?.follows ?? []).filter(channel => !getChannels().includes(channel));
    followAll.hidden = !fresh.length;
    followAll.onclick = () => {
      setChannels([...getChannels(), ...fresh]); followAll.hidden = true; onSettings();
      state.textContent = `Following ${fresh.length === 1 ? 'that channel' : `those ${fresh.length} channels`}.`;
    };
  }

  return {
    async open(next) {
      handle = next;
      const mine = handle === getHandle();
      heading.textContent = mine ? `${at(handle)} (you)` : at(handle);
      share.set(shareHref({ people: [handle] }));
      renderButtons();
      renderProfile(profiles.get(handle));
      state.textContent = 'Reading the profile…';
      ui.open();
      const current = ++token;
      const { profile, status } = await profiles.read(handle);
      if (current !== token) return;
      renderProfile(profile);
      state.textContent = profile ? '' : {
        missing: mine ? 'You have no profile yet: it is published when you post or follow a channel.' : `${at(handle)} has no Pedway profile yet.`,
        private: mine ? 'Your profile is not public yet (see Channels).' : `${at(handle)}’s profile is not public.`,
        error: 'Could not reach SubEtha to read the profile.',
        ok: `${at(handle)} has no Pedway profile yet.`,
      }[status];
    },
    close() { ui.dialog.close(); },
    get isOpen() { return ui.dialog.open; },
    get handle() { return handle; },
  };
}
