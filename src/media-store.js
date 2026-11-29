// Files added to a map but not yet published, kept in this browser (IndexedDB) under
// their HashBin CID. A map names a file by its CID from the moment it is added; until
// it is published (docs/media-and-chat.md, M3) only this browser holds the bytes.
import { computeCID } from '../vendor/fragment-kit-v0.5.0/src/core/cid.js';

const NAME = 'pedway-media', STORE = 'files';

function request(value) {
  return new Promise((resolve, reject) => { value.onsuccess = () => resolve(value.result); value.onerror = () => reject(value.error); });
}

/** Opens the store. Resolves null where IndexedDB is unavailable (some private windows). */
export async function openMediaStore({ indexedDB = globalThis.indexedDB } = {}) {
  if (!indexedDB) return null;
  let db;
  try {
    const opening = indexedDB.open(NAME, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: 'cid' });
    db = await request(opening);
  } catch { return null; }
  const run = (mode, work) => {
    const transaction = db.transaction(STORE, mode);
    const result = request(work(transaction.objectStore(STORE)));
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(result);
      transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error('Could not keep the file in this browser.'));
    });
  };
  return {
    /** Keeps the bytes and returns their CID. */
    async put(bytes, type) {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(await bytes.arrayBuffer());
      const cid = await computeCID(data);
      await run('readwrite', store => store.put({ cid, type, bytes: data, added: Date.now() }));
      return cid;
    },
    /** The file as a Blob, or null when this browser does not hold it. */
    async get(cid) {
      const record = await run('readonly', store => store.get(cid)).catch(() => null);
      return record ? new Blob([record.bytes], { type: record.type }) : null;
    },
    async has(cid) { return (await run('readonly', store => store.count(cid)).catch(() => 0)) > 0; },
    async remove(cid) { await run('readwrite', store => store.delete(cid)); },
  };
}
