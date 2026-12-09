// Share dialog: the current map's link, ready to copy, hand to the system share sheet,
// post to a channel, or save as a short HashBin link (#<cid>, up to 1 MiB via DBA).
import { createDialog, element } from './kit.js';
import { RETENTION_MONTHS, DEFAULT_RETENTION_MONTHS, formatRetention, describeExpiry } from './hashbin-media.js';

const LONG_LINK_CHARS = 3500;

export function createShare({ urlState, getSnapshot, onQr, onPost = null, onSaveHashbin = null, showRetention = true, navigator = globalThis.navigator }) {
  const ui = createDialog('Share this map', { id: 'share-dialog' });
  const field = element('textarea', null, { readonly: '', 'aria-label': 'Share link', id: 'share-link', rows: 4 });
  const copy = element('button', 'Copy link', { type: 'button', id: 'share-copy' });
  const system = element('button', 'Share…', { type: 'button', id: 'share-system' });
  const qr = element('button', 'QR code', { type: 'button', id: 'share-qr' });
  const saveHashbin = element('button', 'Save short link (HashBin)', { type: 'button', id: 'share-hashbin' });
  const retention = element('select', null, { id: 'share-retention' });
  for (const months of RETENTION_MONTHS) retention.append(element('option', formatRetention(months), { value: String(months) }));
  retention.value = String(DEFAULT_RETENTION_MONTHS);
  const retentionLabel = element('label', null, { className: 'share-retention-label', for: 'share-retention' });
  retentionLabel.append(element('span', 'Keep short link for'), retention);
  const status = element('p', '', { role: 'status', id: 'share-status' });
  const note = element('p', '', { className: 'share-note' });
  const actions = element('div', null, { className: 'share-actions' });
  system.hidden = typeof navigator?.share !== 'function';
  let href = '', currentDoc = null;
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(href); status.textContent = 'Copied.'; }
    catch { field.focus(); field.select(); status.textContent = 'Select the link and copy it.'; }
  };
  system.onclick = async () => {
    try { await navigator.share({ title: document.title, url: href }); }
    catch (error) { if (error?.name !== 'AbortError') status.textContent = error.message; }
  };
  qr.onclick = () => { ui.dialog.close(); onQr(href); };
  saveHashbin.onclick = async () => {
    if (!onSaveHashbin || !currentDoc) return;
    saveHashbin.disabled = true;
    status.textContent = 'Saving map to HashBin…';
    const retentionMonths = Number(retention.value);
    try {
      const result = await onSaveHashbin(currentDoc, { retentionMonths });
      if (result?.redirected) { status.textContent = 'Opening HashBin to save this map…'; return; }
      href = result.href;
      field.value = href;
      const expiry = describeExpiry(result?.expiresAt, { retentionMonths: result?.retentionMonths ?? retentionMonths });
      note.textContent = `Saved to HashBin${expiry ? ` (${expiry.text.replace(/\.$/, '')})` : ''}. Anyone with this short link can open the map read-only.`;
      status.textContent = 'Short link ready.';
      saveHashbin.textContent = 'Saved to HashBin';
    } catch (error) {
      status.textContent = error?.message ?? 'Could not save this map to HashBin.';
      saveHashbin.disabled = false;
    }
  };
  // SubEtha (docs/services-plan.md, SH): the map's link as a post in a channel, or to followers.
  const post = element('button', 'Post to a channel', { type: 'button', id: 'share-post' });
  post.onclick = () => { ui.dialog.close(); onPost(href); };
  actions.append(copy, system, qr, ...(onSaveHashbin ? [saveHashbin] : []), ...(onPost ? [post] : []));
  ui.body.append(note, field, ...(onSaveHashbin && showRetention ? [retentionLabel] : []), actions, status);
  return {
    ...ui,
    open({ cid = null, message = '' } = {}) {
      currentDoc = getSnapshot();
      const built = urlState.build(currentDoc).href;
      href = cid ? new URL('#' + cid, built).href : built;
      field.value = href;
      status.textContent = message;
      saveHashbin.disabled = Boolean(cid);
      retentionLabel.hidden = Boolean(cid);
      saveHashbin.textContent = cid ? 'Saved to HashBin' : 'Save short link (HashBin)';
      if (cid) {
        note.textContent = 'Saved to HashBin (kept for 3 months by default). Anyone with this short link can open the map read-only.';
      } else if (href.length > LONG_LINK_CHARS) {
        note.textContent = onSaveHashbin
          ? `This link is ${href.length.toLocaleString('en-US')} characters. Save a short HashBin link for QR codes and channels, or export as a file.`
          : `This link is ${href.length.toLocaleString('en-US')} characters. Export as a file if another app cuts it off.`;
      } else {
        note.textContent = 'Everything on the map travels inside the link itself. Nothing is uploaded.';
      }
      ui.open();
    },
  };
}
