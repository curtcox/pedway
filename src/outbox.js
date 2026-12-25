// The outbox (docs/media-and-chat.md, C4): every post waits here until SubEtha takes it, so
// one written underground is sent when the connection comes back. A send whose answer was lost
// is checked before it is tried again, and readers drop a second copy of one item
// (src/channels.js). This viewer's profile (C2) waits here too, but does not count as a post.
import { ulidAt, decodePost } from './channels.js';
import { decodeShare } from './shares.js';
import { errorOutcome } from './services.js';

const ERRORS = {
  payment_required: 'Your SubEtha balance is too low to post. Add funds in the SubEtha console.',
  budget: 'This month’s spending cap for Pedway Tools is reached.',
  forbidden: 'SubEtha refused: your devicebasedauth.org device may not post here.',
  rate_limited: 'Posting too fast. Wait a moment and try again.',
  too_large: 'This post is too long for a channel.',
};
/** Why SubEtha did not take a post, for people. */
export const failureText = (error, fallback = 'Something went wrong.') => ERRORS[error?.code] ?? error?.message ?? fallback;
export const isProfile = entry => entry.kind === 'profile';

/** Whether an envelope read from an entry's topic is that entry. */
function isEntry(entry, envelope) {
  if (isProfile(entry)) return envelope.message === entry.body.message;
  if (entry.share) return decodeShare(envelope)?.share.id === entry.share.id;
  return decodePost(envelope)?.item.id === entry.item.id;
}

/**
 * store is a promise of the channel store, or of null where IndexedDB is unavailable.
 * publish(topic, body, { confirm }) sends to SubEtha; read(topic, { since }) reads a topic.
 * onChange({ waiting, failed }) follows every change.
 */
export function createOutbox({ store, publish = null, read, onChange = () => {} }) {
  let entries = [], flushing = null;
  const memory = new Map();   // what IndexedDB did not take, for as long as the page is open

  // Counts posts only: a profile waiting goes with the next post, or the next click that connects.
  const summary = () => {
    const posts = entries.filter(entry => !isProfile(entry));
    return { waiting: posts.filter(entry => entry.state !== 'failed').length, failed: posts.filter(entry => entry.state === 'failed').length };
  };
  async function refresh() {
    const kept = await store.catch(() => null);
    const stored = await kept?.outbox().catch(() => []) ?? [];
    entries = [...stored, ...memory.values()].sort((a, b) => a.created - b.created);
    onChange(summary());
    return entries;
  }
  async function queue(entry) {
    const kept = await store.catch(() => null);
    const remember = () => memory.set(entry.id, { ...entry, created: Date.now(), state: 'waiting' });
    try { if (kept) await kept.queue(entry); else remember(); } catch { remember(); }
    await refresh();
  }
  async function update(id, fields) {
    if (memory.has(id)) memory.set(id, { ...memory.get(id), ...fields });
    else await (await store)?.update(id, fields);
    await refresh();
  }
  async function remove(id) {
    memory.delete(id);
    await (await store.catch(() => null))?.unqueue(id).catch(() => {});
    await refresh();
  }
  /** The envelope of an entry whose last send lost its answer but reached SubEtha after all, or null. */
  async function sentBefore(entry) {
    if (!entry.attempted) return null;
    const found = await read(entry.topic, { since: entry.before ?? null }).catch(() => null);
    return found?.status === 'ok' ? found.envelopes.find(envelope => isEntry(entry, envelope)) ?? null : null;
  }
  async function send(entry, confirm) {
    const earlier = await sentBefore(entry);
    if (earlier) return earlier;
    // Marked first: if the answer is lost, the next try looks for the post before sending again.
    await update(entry.id, { attempted: true, before: ulidAt(Date.now() - 60e3) });
    const sent = await publish(entry.topic, entry.body, { confirm });
    if (!sent.id) throw Object.assign(new Error('SubEtha took the post without saying its id.'), { code: 'unavailable' });
    return { id: sent.id, time: Math.floor(Date.now() / 1000), event: 'message', title: entry.body.title, message: entry.body.message, tags: entry.body.tags };
  }
  async function sendAll({ confirm, onSent, onFailed, onStopped }) {
    // Each entry once, oldest first, including any queued meanwhile (a profile after a post).
    const tried = new Set();
    for (let entry; (entry = (await refresh()).find(value => value.state !== 'failed' && !tried.has(value.id)));) {
      tried.add(entry.id);
      let answer;
      try { answer = await send(entry, confirm); }
      catch (error) {
        const outcome = errorOutcome(error);
        if (outcome === 'failed') {
          await update(entry.id, { state: 'failed', error: failureText(error, 'SubEtha refused it.') });
          onFailed(entry);
          continue;
        }
        await update(entry.id, { error: error.message ?? null });
        onStopped(entry, error, outcome);
        return;
      }
      await remove(entry.id);
      await onSent(entry, { ...answer, topic: entry.topic });
    }
  }

  return {
    refresh, queue, remove, summary,
    get entries() { return entries; },
    /** This viewer's profile, if it waits here. */
    get profile() { return entries.find(isProfile) ?? null; },
    /**
     * Sends what waits, oldest first, until something stops it; one run at a time.
     * confirm(cost), from a click, asks before a dear post. onSent(entry, envelope),
     * onFailed(entry) when SubEtha refused one for good, onStopped(entry, error, outcome)
     * when the rest must wait; outcome is 'connect' or 'retry'.
     */
    flush({ confirm = null, onSent = () => {}, onFailed = () => {}, onStopped = () => {} } = {}) {
      if (!publish) return Promise.resolve();
      flushing ??= sendAll({ confirm, onSent, onFailed, onStopped }).finally(() => { flushing = null; });
      return flushing;
    },
  };
}
