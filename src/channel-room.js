// Opening topics to readers in SubEtha's console, and hosted rooms (docs/media-and-chat.md, C6):
// a topic whose owner lets other handles post to it.
import { element } from './kit.js';
import { SUBETHA_ORIGIN, topicName, hostedPolicy, roomFragment } from './channels.js';
import { linkRow } from './mentions.js';
import { copyText } from './location-view.js';

/** The policy a public channel topic needs, set once per topic in SubEtha's console. */
export const PUBLIC_POLICY = Object.freeze({ public_read: true, retention_s: 30 * 86400, daily_cap_micros: 100000, monthly_cap_micros: 1000000 });
export const consoleLink = () => element('a', 'SubEtha console', { href: `${SUBETHA_ORIGIN}/console/`, target: '_blank', rel: 'noopener noreferrer' });

function copyPolicyButton(attributes, policy) {
  const copy = element('button', 'Copy the policy', { type: 'button', ...attributes });
  copy.onclick = async () => { copy.textContent = await copyText(policy()) ? 'Copied' : 'Copy failed'; };
  return copy;
}

/** What to do once, in SubEtha's console, before others can read a topic. */
export function setupView(topic) {
  const policy = JSON.stringify(PUBLIC_POLICY, null, 2);
  const where = element('p', 'In the ');
  where.append(consoleLink(), ', open Topics, choose this topic, and set its policy to:');
  return [element('p', `Only you can read ${topic} so far. SubEtha keeps a new topic private, and only its console can open it up, once per topic.`),
    where, element('pre', policy, { className: 'channel-policy' }), copyPolicyButton({ className: 'channel-setup-copy' }, () => policy),
    element('p', 'Your account pays when people read it; the daily and monthly caps (10¢ and $1 here) bound that.', { className: 'media-hint' })];
}

/** "Host a shared room here": the policy a room's owner sets, and the link to share. onOpenRoom(topic) opens it. */
export function createHostPanel({ onOpenRoom = null }) {
  const panel = element('details', null, { className: 'channel-people channel-host', id: 'channel-host', hidden: '' });
  const intro = element('p', 'A hosted room lets other SubEtha handles post to one topic you own, so everyone shares one thread and your account pays fan-out. Set allowed_publishers in the SubEtha console:', { className: 'media-hint' });
  const label = element('label', 'Allowed publishers (SubEtha handles, separated by commas)', { for: 'channel-host-publishers' });
  const publishers = element('input', null, { id: 'channel-host-publishers', type: 'text', autocomplete: 'off', spellcheck: 'false', placeholder: 'bob, carol' });
  const policy = element('pre', '', { className: 'channel-policy', id: 'channel-host-policy' });
  const where = element('p', 'In the ');
  where.append(consoleLink(), ', open Topics, choose your topic for this channel, and set its policy to the JSON above.');
  const share = linkRow({ id: 'channel-host-link', label: 'Link to your hosted room' });
  const open = onOpenRoom ? element('button', 'Open as hosted room', { type: 'button', id: 'channel-host-open' }) : null;
  panel.append(element('summary', 'Host a shared room here'), intro, label, publishers, policy,
    copyPolicyButton({ id: 'channel-host-copy' }, () => policy.textContent), where, share.row, ...(open ? [open] : []));
  let topic = null;
  const showPolicy = () => { policy.textContent = JSON.stringify(hostedPolicy(publishers.value.split(/[\s,]+/).filter(Boolean), PUBLIC_POLICY), null, 2); };
  publishers.oninput = showPolicy;
  if (open) open.onclick = () => { if (topic) onOpenRoom(topic); };
  return {
    element: panel,
    /** For handle's own topic of a channel; channel null hides the panel. */
    show(handle, channel) {
      topic = handle && channel ? topicName(handle, channel) : null;
      panel.hidden = !topic;
      if (!topic) return;
      showPolicy();
      share.set(new URL(roomFragment(topic), location.href).href);
    },
  };
}
