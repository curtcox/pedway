// Profiles (docs/media-and-chat.md, C2). A handle's @alice/pedway_profile topic holds its
// name, the channels it posts to and those it follows; its latest message counts. The map
// reads the profiles of the people the viewer follows (once per page each) to find their
// channels in view, and a person's page reads theirs when opened. This viewer's own is
// sent through the channel outbox (src/channel-view.js).
import { topicName, decodeProfile, encodeProfile } from './channels.js';
import { PROFILE } from './identifiers.js';
import { pollTopic } from './subetha.js';

/** SubEtha keeps a message 30 days, so a profile unchanged for 20 is sent again. */
export const RESEND_MS = 20 * 86400e3;

/** Whether this viewer's profile (a SubEtha message) needs sending, given what was last sent. */
export function profileDue(message, sent, now = Date.now()) {
  return !sent || sent.message !== message.message || now - sent.at > RESEND_MS;
}
export const ownProfile = ({ name, posts, follows, names, archive }) => encodeProfile({ name, posts, follows, names, archive });

/** The newest valid profile among envelopes, or null. */
export function newestProfile(envelopes) {
  let best = null;
  for (const envelope of envelopes) {
    const profile = decodeProfile(envelope);
    if (profile && (!best || profile.id > best.profile.id)) best = { profile, envelope };
  }
  return best;
}

/** store: a promise of the channel store. */
export function createProfiles({ store, fetch = globalThis.fetch }) {
  const profiles = new Map(), asked = new Map(), statuses = new Map();
  const loaded = (async () => {
    const kept = await (await store)?.profiles().catch(() => []) ?? [];
    for (const envelope of kept) { const profile = decodeProfile(envelope); if (profile) profiles.set(profile.handle, profile); }
  })();

  function remember(handle, found) {
    if (!found || found.profile.handle !== handle) return false;
    const known = profiles.get(handle);
    if (known && known.id >= found.profile.id) return false;
    profiles.set(handle, found.profile);
    void store.then(kept => kept?.keepProfile(handle, found.envelope)).catch(() => {});
    return true;
  }

  /**
   * Asks SubEtha for a handle's newer profile, once per page unless again. Resolves
   * { profile (null if none is known), status: 'ok' | 'missing' | 'private' | 'error' }.
   */
  function read(handle, { again = false } = {}) {
    if (!again && asked.has(handle)) return asked.get(handle);
    const task = (async () => {
      await loaded;
      const result = await pollTopic(topicName(handle, PROFILE), { since: profiles.get(handle)?.id ?? null, fetch }).catch(() => null);
      const status = result?.status ?? 'error';
      if (status === 'ok') remember(handle, newestProfile(result.envelopes));
      // One that could not be reached is asked again next time.
      if (status === 'error') asked.delete(handle);
      statuses.set(handle, status);
      return { profile: profiles.get(handle) ?? null, status };
    })();
    asked.set(handle, task);
    return task;
  }

  return {
    loaded,
    get: handle => profiles.get(handle) ?? null,
    status: handle => statuses.get(handle) ?? null,
    read,
    readAll: handles => Promise.all(handles.map(handle => read(handle))),
    /** A profile this page just sent (its envelope as SubEtha returned it). */
    sent(handle, envelope) { const found = newestProfile([envelope]); if (remember(handle, found)) asked.delete(handle); },
    /**
     * Who to read a channel from, among these handles: those whose profile says they post
     * there, and those whose profile is not known (they may post anywhere).
     */
    /** What the followed people's profiles call a spot channel, or null. */
    spotName(channel, handles) { for (const handle of handles) { const name = profiles.get(handle)?.names?.[channel]; if (name) return name; } return null; },
    postersOf(channel, handles) { return handles.filter(handle => { const profile = profiles.get(handle); return !profile || profile.posts.includes(channel); }); },
  };
}
