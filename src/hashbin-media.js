// Media files and HashBin (docs/media-and-chat.md, M3): publishing a file this browser
// holds, and fetching a published one back. Either way the bytes are checked against
// the CID the map names, so a viewer sees exactly the file its author added.
import { cidLength, verify } from '../vendor/fragment-kit-v0.5.0/src/core/cid.js';
import { decode64, readResponse } from '../vendor/fragment-kit-v0.5.0/src/core/bytes.js';
import { mediaUrl, formatSize } from './media.js';

/** The largest file a popup fetches to show in place; larger ones open on their host. */
export const MAX_SHOW_BYTES = 50 * 1024 * 1024;

/** The largest file that loads without a tap, when the viewer's setting allows (M4): the upload limit. */
export const AUTO_LOAD_BYTES = 5 * 1024 * 1024;
export const autoLoadable = item => Boolean(item.src?.cid) && cidLength(item.src.cid) <= AUTO_LOAD_BYTES;

/** A published file's bytes as a Blob, checked against its CID. Throws a message for the viewer. */
export async function fetchMediaFile(item, { fetch = globalThis.fetch, signal } = {}) {
  const { cid, type } = item.src;
  const size = cidLength(cid);
  if (size > MAX_SHOW_BYTES) throw new Error(`This file is ${formatSize(size)}, too large to show here. Open it instead.`);
  let bytes;
  if (size <= 64) bytes = decode64(cid.slice(8), 64);
  else {
    let response;
    try {
      response = await fetch(mediaUrl(item), { signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow' });
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new Error('Could not reach HashBin. Check the connection and try again.');
    }
    if (response.status === 404) throw new Error('HashBin does not have this file. Its author may not have published it yet, or it has expired.');
    if (!response.ok) throw new Error(`HashBin could not send this file (HTTP ${response.status}).`);
    try { bytes = await readResponse(response, size); } catch { throw new Error('The file HashBin sent does not match the one this map names, so it is not shown.'); }
  }
  try { await verify(cid, bytes); } catch { throw new Error('The file HashBin sent does not match the one this map names, so it is not shown.'); }
  return new Blob([bytes], { type });
}

const MESSAGES = {
  access_denied: 'The file was not published: it was cancelled on HashBin.',
  'Publish window closed.': 'HashBin’s window was closed before the file was published.',
  'Publish approval timed out.': 'HashBin’s window waited too long. Try again.',
  'Popup required for documents above 512 KiB. Enable popups and retry.': 'Allow pop-ups for this site to publish a file this size, then try again.',
  'Publish transaction not found.': 'This page has no record of that HashBin save. Publish the file again from its popup.',
  'Publish transaction expired.': 'That HashBin save took too long. Publish the file again from its popup.',
  'Published CID does not match content.': 'HashBin saved something other than this file, so it is not marked as published.',
};
const message = error => MESSAGES[error?.message] ?? error?.message ?? 'HashBin could not publish the file.';

/**
 * Publishes media files through the kit's HashBinStore (its SDK client keeps no
 * credentials on this origin). The viewer approves and pays for each file in HashBin's
 * own window. store: a promise of the media store (src/media-store.js).
 */
export function createMediaPublisher({ hashbin, store, enabled }) {
  let client = null, preparing = null;
  const markPublished = async cid => { await (await store)?.markPublished(cid); };
  return {
    get enabled() { return Boolean(enabled); },
    get ready() { return Boolean(client); },
    /** Loads the SDK before a click, so publish() can open HashBin's window within it. */
    prepare() {
      if (!enabled) return Promise.reject(new Error('Publishing to HashBin is not set up for Pedway Tools yet.'));
      if (client) return Promise.resolve(client);
      preparing ??= hashbin.init().then(value => (client = value)).finally(() => { preparing = null; });
      return preparing;
    },
    /**
     * Not async: HashBin's window must open during the click. snapshot is the map, which
     * comes back with the viewer if the browser blocks the window and HashBin answers by
     * redirect instead. Resolves { cid } once published, or { redirected } as the page leaves.
     */
    publish(item, blob, snapshot) {
      if (!client) return Promise.reject(new Error('HashBin is still loading. Try again.'));
      const { cid, type, ext } = item.src;
      if (blob.size !== cidLength(cid)) return Promise.reject(new Error('This browser’s copy is not the file this map names.'));
      return client.publish(blob, { contentType: type, fileName: `${item.id}.${ext}`, clientState: { kind: 'media', cid, snapshot } }).then(async result => {
        if (result.redirected) return { redirected: true };
        if (result.cid !== cid) throw new Error('Published CID does not match content.');
        await markPublished(cid);
        return { cid };
      }).catch(error => { throw new Error(message(error)); });
    },
    /**
     * HashBin's answer when it returned by redirect (#hashbin_publish=…): { cid, snapshot }
     * once published, or { error, snapshot } with the map as it was, when there is one.
     */
    async callback(hash) {
      let state = null;
      try {
        const sdk = await this.prepare();
        const { cid, clientState } = await sdk.handlePublishCallback({ hash });
        state = clientState;
        if (clientState?.kind !== 'media') throw new Error('Saving maps to HashBin is not set up for Pedway Tools yet.');
        if (cid !== clientState.cid) throw new Error('Published CID does not match content.');
        await markPublished(cid);
        return { cid, snapshot: clientState.snapshot ?? null };
      } catch (error) {
        const kept = state ?? error?.clientState;
        return { error: message(error), snapshot: kept?.kind === 'media' ? kept.snapshot ?? null : null };
      }
    },
  };
}
