// Share dialog: the current map's link, ready to copy or hand to the system share sheet.
import { createDialog, element } from './kit.js';

export function createShare({ urlState, getSnapshot, onQr, onPost = null, navigator = globalThis.navigator }) {
  const ui = createDialog('Share this map', { id: 'share-dialog' });
  const field = element('textarea', null, { readonly: '', 'aria-label': 'Share link', id: 'share-link', rows: 4 });
  const copy = element('button', 'Copy link', { type: 'button', id: 'share-copy' });
  const system = element('button', 'Share…', { type: 'button', id: 'share-system' });
  const qr = element('button', 'QR code', { type: 'button', id: 'share-qr' });
  const status = element('p', '', { role: 'status', id: 'share-status' });
  const note = element('p', 'Everything on the map travels inside the link itself. Nothing is uploaded.', { className: 'share-note' });
  system.hidden = typeof navigator?.share !== 'function';
  let href = '';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(href); status.textContent = 'Copied.'; }
    catch { field.focus(); field.select(); status.textContent = 'Select the link and copy it.'; }
  };
  system.onclick = async () => {
    try { await navigator.share({ title: document.title, url: href }); }
    catch (error) { if (error?.name !== 'AbortError') status.textContent = error.message; }
  };
  qr.onclick = () => { ui.dialog.close(); onQr(href); };
  // SubEtha (docs/services-plan.md, SH): the map's link as a post in a channel, or to followers.
  const post = element('button', 'Post to a channel', { type: 'button', id: 'share-post' });
  post.onclick = () => { ui.dialog.close(); onPost(href); };
  ui.body.append(note, field, copy, system, qr, ...(onPost ? [post] : []), status);
  return { ...ui, open() { href = urlState.build(getSnapshot()).href; field.value = href; status.textContent = ''; ui.open(); } };
}
