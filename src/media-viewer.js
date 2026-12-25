// The media viewer (docs/media-and-chat.md, M6): one item at a time, larger than its
// popup, with Previous and Next through the items the map shows, in the filter's order.
// Arrow keys step through them, and so does a swipe across the picture on a phone.
import { createDialog, element } from './kit.js';
import { mediaLocation } from './doc.js';
import { KIND_NAMES, mediaUrl, publisherName } from './media.js';
import { formatTime } from './chicago-time.js';
import { HANDLE } from './identifiers.js';
import { renderRich } from './mentions.js';
import { locationView } from './location-view.js';
import { externalLinks } from './external.js';
import { fileCard, showFile } from './media-view.js';
import { byLine } from './media-layer.js';

// Keys that belong to the control that has focus, not to the viewer.
const OWN_KEYS = 'input, select, textarea, audio, video, summary, [contenteditable="true"]';

/** files: as for the map layer (showFile in src/media-view.js). onShowOnMap(id) closes nothing itself. */
export function createMediaViewer({ placeName, files, onShowOnMap, onFollow = null, canFollow = () => false, isPost = () => false }) {
  const urls = new Set(), controllers = new Set();
  const release = () => {
    for (const url of urls) URL.revokeObjectURL(url);
    for (const controller of controllers) controller.abort();
    urls.clear(); controllers.clear();
  };
  const ui = createDialog('Media', { id: 'media-viewer', onClose: release });
  const heading = ui.dialog.querySelector('h2');
  ui.body.classList.add('media-viewer-body');
  const stage = element('div', null, { className: 'media-viewer-stage' });
  const info = element('div', null, { className: 'media-viewer-info' });
  const nav = element('div', null, { className: 'media-viewer-nav', role: 'group', 'aria-label': 'Move between items' });
  const previous = element('button', 'Previous', { type: 'button', id: 'media-viewer-previous' });
  const next = element('button', 'Next', { type: 'button', id: 'media-viewer-next' });
  const position = element('p', '', { className: 'media-viewer-position', id: 'media-viewer-position', 'aria-live': 'polite' });
  const onMap = element('button', 'Show on map', { type: 'button', id: 'media-viewer-map' });
  nav.append(previous, position, next);
  ui.body.append(stage, nav, info);

  let items = [], index = 0, revision = 0;
  function show(at) {
    index = Math.max(0, Math.min(items.length - 1, at));
    const item = items[index], current = ++revision;
    release();
    const kind = KIND_NAMES[item.kind];
    heading.textContent = kind;
    if (item.place) void placeName(item.place).then(name => { if (name && current === revision) heading.textContent = `${kind} at ${name}`; });
    ui.dialog.dataset.media = item.id;

    // The file, as large as fits; a note's text is the item itself.
    const slot = element('div', null, { className: 'media-slot' });
    stage.replaceChildren(slot);
    if (item.kind === 'text') {
      const note = element('div', null, { className: 'media-viewer-note' });
      note.append(renderRich(item.text));
      stage.append(note);
    }
    const card = mediaUrl(item) ? fileCard(item) : null;
    if (card) stage.append(card);
    // A channel post's file was never added in this browser.
    showFile(item, slot, card, isPost(item.id) ? { ...files, localFile: null } : files, { urls, controllers, relayout: () => {} });

    const details = [element('p', null, { className: 'media-when' })];
    details[0].append(element('time', formatTime(item.time), { datetime: item.time }));
    if (item.level) details.push(element('p', item.level === 'pedway' ? 'In the Pedway' : 'At street level', { className: 'media-level' }));
    const by = publisherName(item.by);
    if (by) details.push(element('p', byLine(item, isPost(item.id)), { className: 'media-by' }));
    if (item.text && item.kind !== 'text') {
      const caption = element('div', null, { className: 'media-text' });
      caption.append(renderRich(item.text));
      details.push(caption);
    }
    const [lat, lon] = mediaLocation(item);
    const footer = element('div', null, { className: 'media-actions' });
    footer.append(onMap);
    const handle = item.by?.handle?.toLowerCase();
    if (onFollow && handle && HANDLE.test(handle) && canFollow(handle)) {
      const follow = element('button', `Follow @${handle}`, { type: 'button', className: 'media-follow' });
      follow.onclick = () => { onFollow(handle); follow.disabled = true; follow.textContent = `Following @${handle}`; };
      footer.append(follow);
    }
    info.replaceChildren(...details, locationView(lat, lon), externalLinks(lat, lon, kind), footer);

    position.textContent = `${index + 1} of ${items.length}`;
    previous.disabled = index === 0;
    next.disabled = index === items.length - 1;
    nav.hidden = items.length < 2;
  }

  previous.onclick = () => show(index - 1);
  next.onclick = () => show(index + 1);
  onMap.onclick = () => { const id = items[index].id; ui.dialog.close(); onShowOnMap(id); };
  ui.dialog.addEventListener('keydown', event => {
    if (event.target.closest?.(OWN_KEYS) || event.altKey || event.ctrlKey || event.metaKey) return;
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step || items.length < 2) return;
    event.preventDefault();
    show(index + step);
    // Keep focus on a button that still works at either end. (Safari does not focus a
    // clicked button, so focus may be on the dialog itself.)
    const active = document.activeElement;
    if (!active || active.disabled || active === ui.dialog || !ui.dialog.contains(active)) (next.disabled ? previous : next).focus();
  });
  // A sideways swipe across the picture steps too; a mostly vertical one scrolls.
  let swipe = null;
  stage.addEventListener('pointerdown', event => { if (event.pointerType !== 'mouse') swipe = { x: event.clientX, y: event.clientY }; });
  stage.addEventListener('pointerup', event => {
    if (!swipe) return;
    const dx = event.clientX - swipe.x, dy = event.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) show(index + (dx < 0 ? 1 : -1));
  });
  stage.addEventListener('pointercancel', () => { swipe = null; });

  return {
    /** list: the items to step through, in order; id: the one to show first. */
    open(list, id) {
      items = list.length ? list : [];
      if (!items.length) return;
      const at = items.findIndex(item => item.id === id);
      ui.open();
      show(at < 0 ? 0 : at);
      (nav.hidden || next.disabled ? onMap : next).focus();
    },
    close() { ui.dialog.close(); },
    get isOpen() { return ui.dialog.open; },
    get current() { return items[index]?.id ?? null; },
  };
}
