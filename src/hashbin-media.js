// Media files and HashBin (docs/media-and-chat.md, M3): publishing a file this browser
// holds, and fetching a published one back. Either way the bytes are checked against
// the CID the map names, so a viewer sees exactly the file its author added.
import { cidLength, verify } from './kit.js';
import { decode64, readResponse } from './kit.js';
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

/** The largest file HashBin through devicebasedauth.org accepts (Fragment Kit 0.6.0). */
export const DBA_UPLOAD_BYTES = 1024 * 1024;

/**
 * Publishes media files (and archives) to HashBin: through the kit's HashBinStore window
 * when Pedway has a client ID (up to 5 MiB), or through devicebasedauth.org's hashbin
 * service (up to 1 MiB, no client ID needed). store: a promise of the media store.
 */
export function createMediaPublisher({ hashbin, store, enabled = false, services = null, confirm = null }) {
  let client = null, preparing = null;
  const markPublished = async cid => { await (await store)?.markPublished(cid); };
  const hasPopup = () => Boolean(enabled);
  const hasDba = () => Boolean(services?.available && services?.hashbin);
  const dbaLimit = () => services?.hashbin?.limit ?? DBA_UPLOAD_BYTES;
  async function ensureDbaConnected() {
    if (services.connected) return;
    if (!(await services.reconnect())) await services.connect();
  }
  return {
    get popupEnabled() { return hasPopup(); },
    get dbaEnabled() { return hasDba(); },
    get enabled() { return hasPopup() || hasDba(); },
    get maxBytes() { return hasPopup() ? AUTO_LOAD_BYTES : hasDba() ? dbaLimit() : 0; },
    canPublish(size = 0) { return hasPopup() || (hasDba() && size <= dbaLimit()); },
    get ready() { return hasPopup() ? Boolean(client) : hasDba(); },
    /** Loads the SDK before a click when using the popup; resolves at once for DBA. */
    prepare() {
      if (hasPopup()) {
        if (client) return Promise.resolve(client);
        preparing ??= hashbin.init().then(value => (client = value)).finally(() => { preparing = null; });
        return preparing;
      }
      if (hasDba()) return Promise.resolve(services.hashbin);
      return Promise.reject(new Error('Publishing to HashBin is not set up for Pedway Tools yet.'));
    },
    /**
     * Not async: HashBin's popup window must open during the click when popupEnabled.
     * Falls back to DBA (up to 1 MiB) when no client ID is configured.
     * Resolves { cid } once published, or { redirected } as the page leaves.
     */
    publish(item, blob, snapshot, { confirm: ask = confirm } = {}) {
      const { cid, type, ext } = item.src;
      if (blob.size !== cidLength(cid)) return Promise.reject(new Error('This browser’s copy is not the file this map names.'));
      if (hasPopup()) {
        if (!client) return Promise.reject(new Error('HashBin is still loading. Try again.'));
        return client.publish(blob, { contentType: type, fileName: `${item.id}.${ext}`, clientState: { kind: 'media', cid, snapshot } }).then(async result => {
          if (result.redirected) return { redirected: true };
          if (result.cid !== cid) throw new Error('Published CID does not match content.');
          await markPublished(cid);
          return { cid };
        }).catch(error => { throw new Error(message(error)); });
      }
      if (!hasDba()) return Promise.reject(new Error('Publishing to HashBin is not set up for Pedway Tools yet.'));
      if (blob.size > dbaLimit()) return Promise.reject(new Error(`Files over ${formatSize(dbaLimit())} need HashBin’s own publish window, which is not set up for Pedway Tools yet.`));
      return (async () => {
        try {
          await ensureDbaConnected();
          const result = await services.publishBlob(blob, { contentType: type || 'application/octet-stream', confirm: ask });
          if (result.cid !== cid) throw new Error('Published CID does not match content.');
          await markPublished(cid);
          return { cid };
        } catch (error) { throw new Error(message(error)); }
      })();
    },
    /**
     * Publishes raw bytes or text (such as a map document or C7 archive) to HashBin via DBA
     * (up to 1 MiB) or the popup SDK (when configured). Resolves { cid } or { redirected }.
     */
    async publishRaw(data, { kind = 'archive', contentType = 'application/json', fileName = 'archive.json', snapshot = null, confirm: ask = confirm } = {}) {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
      if (hasDba() && bytes.length <= dbaLimit()) {
        try {
          await ensureDbaConnected();
          const result = await services.publishBlob(bytes, { contentType, confirm: ask });
          return { cid: result.cid };
        } catch (error) { throw new Error(message(error)); }
      }
      if (hasPopup()) {
        const sdk = await this.prepare();
        try {
          const result = await sdk.publish(new Blob([bytes], { type: contentType }), { contentType, fileName, clientState: { kind, snapshot } });
          if (result.redirected) return { redirected: true };
          return { cid: result.cid };
        } catch (error) { throw new Error(message(error)); }
      }
      if (hasDba()) throw new Error(`Files over ${formatSize(dbaLimit())} need HashBin’s own publish window, which is not set up for Pedway Tools yet.`);
      throw new Error('Publishing to HashBin is not set up for Pedway Tools yet.');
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
        if (clientState?.kind === 'map') return { kind: 'map', cid, snapshot: clientState.snapshot ?? null };
        if (clientState?.kind !== 'media') throw new Error('Saving maps to HashBin is not set up for Pedway Tools yet.');
        if (cid !== clientState.cid) throw new Error('Published CID does not match content.');
        await markPublished(cid);
        return { cid, snapshot: clientState.snapshot ?? null };
      } catch (error) {
        const kept = state ?? error?.clientState;
        return { error: message(error), snapshot: kept?.kind === 'media' || kept?.kind === 'map' ? kept.snapshot ?? null : null };
      }
    },
  };
}
