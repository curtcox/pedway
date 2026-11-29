// What channels keep in this browser (docs/media-and-chat.md, C4), in IndexedDB:
//   outbox  posts written here and not yet sent, sent in order when SubEtha can be reached;
//   posts   the last 30 days of followed channels, so a channel reads offline underground;
//   files   HashBin files the viewer opened (already checked against their CID);
//   profiles the latest profile message of each handle read (C2).
// posts and files are capped in size; the oldest (least recently used, for files) go first.

const NAME = 'pedway-channels';
export const LIMITS = Object.freeze({ postAge: 30 * 86400e3, postBytes: 5 * 1024 ** 2, fileBytes: 50 * 1024 ** 2 });

/**
 * What to do with an outbox entry after a send: 'sent', 'retry' later (offline, rate limited,
 * out of funds, the relay failing), 'connect' (the frame needs a click to connect again), or
 * 'failed' for good (SubEtha refuses this post as it is). error is the frame's code, if any.
 */
export function sendOutcome({ status = 0, error = null } = {}) {
  if (error) return ['not_connected', 'revoked', 'enrollment_expired', 'consent_declined'].includes(error) ? 'connect' : 'retry';
  if (status >= 200 && status < 300) return 'sent';
  if (status === 401) return 'connect';
  if (status === 402 || status === 408 || status === 429 || status >= 500 || status === 0) return 'retry';
  return 'failed';
}

/**
 * The keys to delete so that what is left is younger than maxAge and, newest kept first,
 * fits in maxBytes. records: [{ key, time (ms: when it was made, or last used), bytes }].
 */
export function pruneKeys(records, { now = Date.now(), maxAge = Infinity, maxBytes = Infinity } = {}) {
  const doomed = [];
  let total = 0;
  for (const record of [...records].sort((a, b) => b.time - a.time)) {
    if (now - record.time > maxAge || total + record.bytes > maxBytes) doomed.push(record.key);
    else total += record.bytes;
  }
  return doomed;
}

function request(value) {
  return new Promise((resolve, reject) => { value.onsuccess = () => resolve(value.result); value.onerror = () => reject(value.error); });
}

/** Opens the store. Resolves null where IndexedDB is unavailable (some private windows). */
export async function openChannelStore({ indexedDB = globalThis.indexedDB, now = () => Date.now() } = {}) {
  if (!indexedDB) return null;
  let db;
  try {
    const opening = indexedDB.open(NAME, 2);
    opening.onupgradeneeded = event => {
      const upgrade = opening.result;
      if (event.oldVersion < 1) {
        upgrade.createObjectStore('outbox', { keyPath: 'id' });
        upgrade.createObjectStore('posts', { keyPath: 'id' }).createIndex('topic', 'topic');
        upgrade.createObjectStore('files', { keyPath: 'cid' });
      }
      if (event.oldVersion < 2) upgrade.createObjectStore('profiles', { keyPath: 'handle' });
    };
    db = await request(opening);
  } catch { return null; }
  const run = (name, mode, work) => {
    const transaction = db.transaction(name, mode);
    const result = work(transaction.objectStore(name));
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('Could not keep this in the browser.'));
    });
  };
  const all = name => run(name, 'readonly', store => store.getAll());

  async function prune() {
    const posts = await all('posts');
    const stale = pruneKeys(posts.map(post => ({ key: post.id, time: post.kept, bytes: post.bytes })), { now: now(), maxAge: LIMITS.postAge, maxBytes: LIMITS.postBytes });
    if (stale.length) await run('posts', 'readwrite', store => { for (const key of stale) store.delete(key); });
    const files = await run('files', 'readonly', store => store.getAll());
    const unused = pruneKeys(files.map(file => ({ key: file.cid, time: file.used, bytes: file.bytes.byteLength })), { maxBytes: LIMITS.fileBytes });
    if (unused.length) await run('files', 'readwrite', store => { for (const key of unused) store.delete(key); });
  }
  void prune().catch(() => {});

  return {
    // The outbox, oldest first.
    async outbox() { return (await all('outbox')).sort((a, b) => a.created - b.created); },
    queue(entry) { return run('outbox', 'readwrite', store => store.put({ ...entry, created: entry.created ?? now(), state: 'waiting' })); },
    update(id, fields) {
      return run('outbox', 'readwrite', store => { const get = store.get(id); get.onsuccess = () => { if (get.result) store.put({ ...get.result, ...fields }); }; });
    },
    unqueue(id) { return run('outbox', 'readwrite', store => store.delete(id)); },

    /** Keeps envelopes as they arrived; a message's time is when SubEtha took it. */
    keep(envelopes) {
      if (!envelopes.length) return Promise.resolve();
      return run('posts', 'readwrite', store => {
        for (const envelope of envelopes) {
          const text = JSON.stringify(envelope);
          store.put({ id: envelope.id, topic: envelope.topic, envelope, bytes: text.length, kept: Number.isFinite(envelope.time) ? envelope.time * 1000 : now() });
        }
      });
    },
    /** The kept envelopes of these topics, within the last 30 days. */
    async posts(topics) {
      const lists = await Promise.all(topics.map(topic => run('posts', 'readonly', store => store.index('topic').getAll(topic))));
      return lists.flat().filter(record => now() - record.kept <= LIMITS.postAge).map(record => record.envelope);
    },
    /** Every kept envelope within the last 30 days, for the map's channel posts. */
    async allPosts() {
      return (await all('posts')).filter(record => now() - record.kept <= LIMITS.postAge).map(record => record.envelope);
    },
    forget(ids) { return run('posts', 'readwrite', store => { for (const id of ids) store.delete(id); }); },

    /** A file the viewer opened before, or null; using it keeps it longest. */
    async file(cid) {
      const record = await run('files', 'readonly', store => store.get(cid)).catch(() => null);
      if (!record) return null;
      void run('files', 'readwrite', store => store.put({ ...record, used: now() })).catch(() => {});
      return new Blob([record.bytes], { type: record.type });
    },
    async keepFile(cid, blob) {
      if (blob.size > LIMITS.fileBytes / 4) return;   // one file never crowds out the rest
      const bytes = new Uint8Array(await blob.arrayBuffer());
      await run('files', 'readwrite', store => store.put({ cid, type: blob.type, bytes, used: now() }));
      await prune();
    },
    prune,

    /** The latest kept profile envelope of each handle. */
    async profiles() { return (await all('profiles')).map(record => record.envelope); },
    /** Keeps a profile envelope unless a newer one of the same handle is kept. */
    keepProfile(handle, envelope) {
      return run('profiles', 'readwrite', store => {
        const get = store.get(handle);
        get.onsuccess = () => { if (!get.result || get.result.envelope.id < envelope.id) store.put({ handle, envelope }); };
      });
    },
  };
}
