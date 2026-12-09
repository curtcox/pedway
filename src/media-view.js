// What shows a media item's file, shared by its map popup and the media viewer
// (docs/media-and-chat.md, M3, M4 and M6). Nothing is loaded from another server unasked:
// a file this browser holds shows from its own copy, a HashBin file loads on request or
// by the viewer's setting and is checked against its CID, and other links open in a tab.
import { element } from './kit.js';
import { KIND_NAMES, mediaUrl, mediaHost, mediaDetails, linkCard, cardLabel } from './media.js';
import { RETENTION_MONTHS, DEFAULT_RETENTION_MONTHS, formatRetention, describeExpiry } from './hashbin-media.js';
import { AUTOLOAD, getAutoLoad, setAutoLoad } from './viewer-settings.js';

// Fixed icons, one per kind. Only these constant strings become markup.
const SVG = path => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="${path}" fill="currentColor"/></svg>`;
export const MEDIA_ICONS = Object.freeze({
  photo: SVG('M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'),
  audio: SVG('M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM6 10a1 1 0 0 0-2 0 8 8 0 0 0 7 7.9V21H8v2h8v-2h-3v-3.1a8 8 0 0 0 7-7.9 1 1 0 0 0-2 0 6 6 0 0 1-12 0z'),
  video: SVG('M3 5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.2l5 3.2V7l-5 3.2V7a2 2 0 0 0-2-2H3z'),
  text: SVG('M4 3a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3v4l5-4h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H4zm3 5h10v2H7V8zm0 4h7v2H7v-2z'),
  link: SVG('M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a3 3 0 1 1 4.2 4.2l-2 2-1.4-1.4 2-2a1 1 0 1 0-1.4-1.4L12 13.4a1 1 0 0 1-1.4 0zM13.4 10.6a1 1 0 0 1 0 1.4l-3.5 3.5a3 3 0 1 1-4.2-4.2l2-2 1.4 1.4-2 2a1 1 0 1 0 1.4 1.4L12 10.6a1 1 0 0 1 1.4 0z'),
});

// relayout() fits the open popup to content that arrived after it opened.
function mediaElement(item, url, relayout) {
  const media = item.kind === 'photo' ? element('img', null, { src: url, alt: item.text ? `Photo: ${item.text.slice(0, 120)}` : 'Photo' })
    : element(item.kind === 'video' ? 'video' : 'audio', null, { src: url, controls: '', preload: 'metadata', playsinline: '' });
  media.addEventListener(item.kind === 'photo' ? 'load' : 'loadedmetadata', relayout, { once: true });
  return media;
}

function retentionSelect(selected = DEFAULT_RETENTION_MONTHS) {
  const select = element('select', null, { className: 'media-retention' });
  for (const months of RETENTION_MONTHS) select.append(element('option', formatRetention(months), { value: String(months) }));
  select.value = String(RETENTION_MONTHS.includes(selected) ? selected : DEFAULT_RETENTION_MONTHS);
  const label = element('label', null, { className: 'media-retention-label' });
  label.append(element('span', 'Keep on HashBin for'), select);
  return { label, select };
}

function updateExpiryLine(el, info) {
  const described = describeExpiry(info?.expiresAt, { retentionMonths: info?.retentionMonths });
  el.textContent = described?.text ?? '';
  el.hidden = !described;
  el.classList.toggle('media-retention-warn', Boolean(described?.expiringSoon));
  return described;
}

function renewControls(item, blob, { file, publisher, onPublish, onRenewed, relayout }) {
  const details = element('details', null, { className: 'media-renew' });
  const expiry = describeExpiry(file?.expiresAt, { retentionMonths: file?.retentionMonths });
  if (expiry?.expiringSoon) details.open = true;
  details.append(element('summary', 'Renew on HashBin'));
  const inner = element('div', null, { className: 'media-renew-body' });
  const picker = publisher.popupEnabled === false ? retentionSelect(file?.retentionMonths) : null;
  const button = element('button', 'Renew on HashBin', { type: 'button', className: 'media-renew-button' });
  const status = element('p', '', { className: 'media-renew-status', role: 'status' });
  const hint = publisher.popupEnabled === false
    ? 'Extends how long HashBin keeps this file and asks before paying from your HashBin balance.'
    : 'Opens HashBin to extend how long it keeps this file, paid from your own HashBin balance.';
  if (picker) inner.append(picker.label);
  inner.append(button, element('p', hint, { className: 'media-hint' }), status);
  details.append(inner);
  details.addEventListener('toggle', relayout);
  if (!publisher.ready) {
    button.disabled = true;
    publisher.prepare().then(() => { button.disabled = false; }, error => { status.textContent = error.message; });
  }
  button.onclick = () => {
    button.disabled = true;
    status.textContent = 'Waiting for HashBin…';
    const options = picker ? { retentionMonths: Number(picker.select.value) } : undefined;
    onPublish(item, blob, options).then(result => {
      button.disabled = false;
      if (result?.redirected) return;
      onRenewed(result);
      status.textContent = result?.retentionMonths
        ? `Renewed on HashBin for ${formatRetention(result.retentionMonths)}.`
        : 'Renewed on HashBin.';
      relayout();
    }, error => { status.textContent = error.message; button.disabled = false; });
  };
  return details;
}

// A file this browser holds (it was added here) is shown from its own copy. Until it is
// published only this browser has it, and its author can publish it from here.
function localPreview(item, slot, card, { localFile, publisher, onPublish }, { urls, relayout }, otherwise) {
  void localFile(item.src.cid).catch(() => null).then(file => {
    if (!slot.isConnected) return;
    if (!file) return otherwise();
    const url = URL.createObjectURL(file.blob);
    urls.add(url);
    const box = element('div', null, { className: 'media-local' });
    const note = element('p', file.published ? 'Published to HashBin. This browser keeps its own copy too.'
      : 'Kept only in this browser. People you share this map with cannot open it until it is published to HashBin.', { className: 'media-details' });
    const retentionInfo = element('p', '', { className: 'media-retention-info', hidden: '' });
    if (file.published) updateExpiryLine(retentionInfo, file);
    box.append(mediaElement(item, url, relayout), note, retentionInfo);
    slot.append(box);
    relayout();
    const open = card;
    const canPublish = publisher?.canPublish ? publisher.canPublish(file.blob.size) : Boolean(publisher?.enabled);
    const attachRenew = info => {
      if (!canPublish || !onPublish) return;
      box.append(renewControls(item, file.blob, {
        file: info, publisher, onPublish, relayout,
        onRenewed: result => { updateExpiryLine(retentionInfo, result); },
      }));
    };
    if (file.published) {
      attachRenew(file);
      relayout();
      return;
    }
    if (!open) return;
    open.hidden = true;
    if (canPublish) box.append(publishControls(item, file.blob, { publisher, onPublish, done: result => {
      note.textContent = 'Published to HashBin. Anyone with this map can now open it.';
      updateExpiryLine(retentionInfo, result);
      open.hidden = false;
      attachRenew(result);
      relayout();
    } }));
    else if (publisher?.enabled) {
      box.append(element('p', 'Files over 1.0 MB need HashBin’s own publish window, which is not set up for Pedway Tools yet.', { className: 'media-hint' }));
    }
    relayout();
  }).catch(() => {});
}

function publishControls(item, blob, { publisher, onPublish, done }) {
  const box = element('div', null, { className: 'media-publish' });
  const picker = publisher.popupEnabled === false ? retentionSelect() : null;
  const button = element('button', 'Publish to HashBin', { type: 'button', className: 'media-publish-button' });
  const status = element('p', '', { className: 'media-publish-status', role: 'status' });
  const hint = publisher.popupEnabled === false
    ? 'Uploads through devicebasedauth.org (up to 1 MB) and asks before paying from your HashBin balance.'
    : 'HashBin shows the file, how long it keeps it and its price, and you approve it there. It is paid from your own HashBin balance.';
  if (picker) box.append(picker.label);
  box.append(button, element('p', hint, { className: 'media-hint' }), status);
  // HashBin's window must open in the click itself, so its code is loaded beforehand.
  if (!publisher.ready) {
    button.disabled = true;
    publisher.prepare().then(() => { button.disabled = false; }, error => { status.textContent = error.message; });
  }
  button.onclick = () => {
    button.disabled = true;
    status.textContent = 'Waiting for HashBin…';
    const options = picker ? { retentionMonths: Number(picker.select.value) } : undefined;
    onPublish(item, blob, options).then(result => {
      if (result?.redirected) return;
      box.remove();
      done(result);
    }, error => { status.textContent = error.message; button.disabled = false; });
  };
  return box;
}

// A published file is fetched only when the viewer asks, or their setting says to (M4),
// then checked against its CID.
function showHere(item, slot, card, { fetchFile, autoLoad, asked }, { urls, controllers, relayout }) {
  const box = element('div', null, { className: 'media-remote' });
  const button = element('button', `Show ${KIND_NAMES[item.kind].toLowerCase()} here`, { type: 'button', className: 'media-show' });
  const status = element('p', '', { className: 'media-show-status', role: 'status' });
  box.append(button, status);
  card.querySelector('.media-open').before(box);
  const load = () => {
    const controller = new AbortController();
    controllers.add(controller);
    button.disabled = true;
    status.textContent = `Loading from ${mediaHost(item)}…`;
    fetchFile(item, { signal: controller.signal }).then(blob => {
      if (!card.isConnected) return;
      const url = URL.createObjectURL(blob);
      urls.add(url);
      box.replaceChildren(mediaElement(item, url, relayout), element('p', 'Checked: this is the file the map names.', { className: 'media-details' }));
      relayout();
    }, error => {
      if (error?.name === 'AbortError') return;
      status.textContent = error.message;
      button.disabled = false;
      button.textContent = 'Try again';
    }).finally(() => controllers.delete(controller));
  };
  button.onclick = load;
  queueMicrotask(relayout);
  const mode = autoLoad?.(item) ?? 'never';
  if (mode === 'hashbin' || (mode === 'ask' && asked.answer === true)) load();
  else if (mode === 'ask' && asked.answer === null) {
    // Asked once per page: the answer covers every HashBin file opened until the page closes.
    button.hidden = true;
    const question = element('div', null, { className: 'media-ask', role: 'group', 'aria-label': 'Load media from HashBin' });
    const yes = element('button', 'Show them', { type: 'button', className: 'media-ask-yes' });
    const no = element('button', 'Not now', { type: 'button', className: 'media-ask-no' });
    question.append(element('p', `Show photos, sound and video from HashBin (${mediaHost(item)}) while this page is open? Each file is checked against this map.`), yes, ' ', no);
    box.prepend(question);
    // Hidden, not removed: Leaflet takes a click on a detached element for a click on the map,
    // which would close the popup.
    yes.onclick = () => { asked.answer = true; question.hidden = true; button.hidden = false; load(); };
    no.onclick = () => { asked.answer = false; question.hidden = true; button.hidden = false; button.focus(); };
  }
}

// The card for an item's file says what and where it is before anything is loaded (M4).
export function fileCard(item) {
  const url = mediaUrl(item), card = linkCard(item);
  const box = element('div', null, { className: 'media-card', 'data-card': card.kind });
  box.append(element('p', cardLabel(card), { className: 'media-card-label' }));
  const details = mediaDetails(item);
  if (details) box.append(element('p', details, { className: 'media-details' }));
  const open = element('p', null, { className: 'media-open' });
  open.append(element('a', item.kind === 'link' ? 'Open link' : `Open ${KIND_NAMES[item.kind].toLowerCase()}`,
    { href: url, target: '_blank', rel: 'noopener noreferrer', className: 'media-link' }), ` on ${card.host}`);
  box.append(open);
  if (card.kind !== 'hashbin') box.append(element('p', `Opens in a new tab. Nothing is loaded from ${card.host} until you open it.`, { className: 'media-hint' }));
  return box;
}

/** The viewer's choice of when HashBin media loads, for the Layers panel. It stays in this browser. */
export function autoLoadControl() {
  const names = { never: 'Never', hashbin: 'From HashBin', ask: 'Ask each time' };
  const select = element('select', null, { id: 'media-autoload' });
  for (const value of AUTOLOAD) select.append(element('option', names[value], { value }));
  select.value = getAutoLoad();
  select.onchange = () => setAutoLoad(select.value);
  const label = element('label', null, { className: 'layer-level', for: 'media-autoload' });
  label.append(element('span', 'Load media automatically'), select);
  const box = element('div', null, { className: 'media-autoload' });
  box.append(label, element('p', 'HashBin files are checked against the map. Files on other sites always wait for a tap. This choice stays in this browser.', { className: 'layers-note' }));
  return box;
}

/**
 * Shows the file of an item with a HashBin CID in slot (a copy this browser holds) or in
 * its card (one fetched from HashBin). files is shared by the popup and the viewer:
 * { localFile(cid) → { blob, published } | null, fetchFile(item, { signal }) → a checked Blob
 * (null where the app contacts no other server), autoLoad(item) → 'never' | 'hashbin' | 'ask',
 * asked: { answer } (Ask each time's answer for this page), publisher, onPublish(item, blob) }.
 * view: { urls, controllers, relayout } belong to the popup or viewer showing it.
 */
export function showFile(item, slot, card, files, view) {
  if (!item.src?.cid || !card) return;
  const remote = () => { if (files.fetchFile) showHere(item, slot, card, files, view); };
  if (files.localFile) localPreview(item, slot, card, files, view, remote);
  else remote();
}
