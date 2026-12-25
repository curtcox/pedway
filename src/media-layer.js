// Draws a map document's media items as markers with popups (docs/media-and-chat.md).
// What a popup shows of the item's file comes from src/media-view.js.
import { element } from './kit.js';
import { mediaLocation } from './doc.js';
import { KIND_NAMES, mediaUrl, mediaTitle, publisherName } from './media.js';
import { formatTime } from './chicago-time.js';
import { HANDLE } from './identifiers.js';
import { renderRich } from './mentions.js';
import { locationView } from './location-view.js';
import { externalLinks } from './external.js';
import { MEDIA_ICONS, fileCard, showFile } from './media-view.js';
export { MEDIA_ICONS, autoLoadControl } from './media-view.js';

function icon(L, item, markerClass = '') {
  return L.divIcon({ html: `<span class="media-icon" data-kind="${item.kind}">${MEDIA_ICONS[item.kind]}</span>`,
    className: `media-marker${markerClass ? ' ' + markerClass : ''}`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
}

// A channel post's publisher is the account SubEtha published it in; a map item's is a claim.
export const byLine = (item, verified) => verified ? `By ${publisherName(item.by)}, on SubEtha` : `By ${publisherName(item.by)}, as named in this map`;

function popup(item, { placeName, onRemove, onHide, onFollow, canFollow, onPostChannel, onView, onRemind, canRemind, files, view, verified, actions: extra }) {
  const body = element('div', null, { className: verified ? 'media-popup post-popup' : 'media-popup', 'data-media': item.id });
  const heading = element('h3', KIND_NAMES[item.kind]);
  // This browser's own copy of the file shows here, under the heading.
  const slot = element('div', null, { className: 'media-slot' });
  body.append(heading, slot);
  // The place's name comes from the data snapshot, which may still be loading.
  if (item.place) void placeName(item.place).then(name => { if (name) heading.textContent = `${KIND_NAMES[item.kind]} at ${name}`; });
  body.append(element('p', null, { className: 'media-when' }));
  body.lastChild.append(element('time', formatTime(item.time), { datetime: item.time }));
  if (item.level) body.append(element('p', item.level === 'pedway' ? 'In the Pedway' : 'At street level', { className: 'media-level' }));
  const by = publisherName(item.by);
  if (by) body.append(element('p', byLine(item, verified), { className: 'media-by' }));
  if (item.text) {
    const note = element('div', null, { className: 'media-text' });
    note.append(renderRich(item.text));
    body.append(note);
  }
  const card = mediaUrl(item) ? fileCard(item) : null;
  if (card) body.append(card);
  showFile(item, slot, card, files, view);
  const [lat, lon] = mediaLocation(item);
  body.append(locationView(lat, lon), externalLinks(lat, lon, KIND_NAMES[item.kind]));
  const actions = element('div', null, { className: 'media-actions' });
  if (onView) {
    const open = element('button', 'View', { type: 'button', className: 'media-view', 'aria-label': `View ${KIND_NAMES[item.kind].toLowerCase()} larger, with the others on this map` });
    open.onclick = () => onView(item.id);
    actions.append(open);
  }
  if (onRemind && canRemind()) {
    const remind = element('button', 'Remind me', { type: 'button', className: 'media-remind', 'aria-label': `Remind me: ${mediaTitle(item)}` });
    remind.onclick = () => { view.close(); onRemind(item); };
    actions.append(remind);
  }
  // Following from a map item or post with a SubEtha handle (C2).
  const handle = item.by?.handle?.toLowerCase();
  if (onFollow && handle && HANDLE.test(handle) && canFollow(handle)) {
    const follow = element('button', `Follow @${handle}`, { type: 'button', className: 'media-follow' });
    follow.onclick = () => { onFollow(handle); follow.disabled = true; follow.textContent = `Following @${handle}`; };
    actions.append(follow);
  }
  if (onPostChannel) {
    const post = element('button', 'Post to channel', { type: 'button', className: 'media-post-channel', 'aria-label': `Post to channel: ${mediaTitle(item)}` });
    post.onclick = () => { view.close(); onPostChannel(item); };
    actions.append(post);
  }
  if (extra) actions.append(...extra(item));
  if (onHide) {
    const hide = element('button', 'Hide', { type: 'button', className: 'media-hide', 'aria-label': `Hide ${mediaTitle(item)} on this device` });
    hide.onclick = () => onHide(item.id);
    actions.append(hide);
  }
  if (onRemove) {
    const remove = element('button', 'Remove from map', { type: 'button', className: 'media-remove' });
    remove.onclick = () => onRemove(item.id);
    actions.append(remove);
  }
  body.append(actions);
  return body;
}

/**
 * group: the layer group the Layers panel shows and hides (data.groups.get('media')).
 * files: how files are found, loaded and published (showFile in src/media-view.js).
 * onView(id) opens the media viewer at an item (M6). For channel posts (src/post-layer.js):
 * verified says the publisher is SubEtha's, actions(item) adds the post's own buttons, and
 * markerClass styles their markers apart; onRemove is then null. onRemind(item) is Remind me,
 * shown while canRemind() says scheduling is available.
 */
export function createMediaLayer(L, map, group, { placeName, onRemove = null, onHide = null, onFollow = null, canFollow = () => false, onPostChannel = null, onView = null, onRemind = null, canRemind = () => true, files = {}, verified = false, actions = null, markerClass = '' }) {
  const markers = new Map(), signatures = new Map(), urls = new Set(), controllers = new Set();
  let open = null;
  map.on('popupopen', event => { open = event.popup; });
  // Leaflet sizes and pans a popup when it opens; content that arrives later (a file from
  // IndexedDB or HashBin) is fitted with the same steps. Popup.update() would rebuild it.
  const relayout = () => {
    if (!open?.isOpen() || !open._contentNode?.querySelector('.media-popup')) return;
    open._updateLayout(); open._updatePosition(); open._adjustPan();
    if (open._contentNode.classList.contains('leaflet-popup-scrolled')) open._contentNode.tabIndex = 0;
    else open._contentNode.removeAttribute('tabindex');
  };
  const options = { placeName, onRemove, onHide, onFollow, canFollow, onPostChannel, onView, onRemind, canRemind, files, view: { urls, controllers, relayout, close: () => map.closePopup() }, verified, actions };
  // Object URLs for previews live as long as their popup, and so do downloads.
  map.on('popupclose', () => {
    for (const url of urls) URL.revokeObjectURL(url);
    for (const controller of controllers) controller.abort();
    urls.clear(); controllers.clear();
  });
  return {
    render(items) {
      // A popup taller than the map leaves room for it would slide under the controls or push
      // its own marker out of view on a phone, so its content scrolls instead (110 px top
      // auto-pan padding + ~90 px popup chrome + 30 px bottom padding).
      const maxHeight = Math.max(200, map.getSize().y - 230);
      const keep = new Set();
      for (const item of items) {
        keep.add(item.id);
        const sig = JSON.stringify(item);
        // Keep unchanged markers in place so background refreshes never close an open popup.
        if (markers.has(item.id) && signatures.get(item.id) === sig) continue;
        if (markers.has(item.id)) { group.removeLayer(markers.get(item.id)); markers.delete(item.id); signatures.delete(item.id); }
        const name = mediaTitle(item);
        const marker = L.marker(mediaLocation(item), { icon: icon(L, item, markerClass), title: name, alt: name, keyboard: true })
          .bindPopup(() => popup(item, options), { minWidth: 200, maxWidth: 300, maxHeight }).addTo(group);
        // The element exists only while the layer is on the map, so mark it each time it is added.
        marker.on('add', () => marker.getElement()?.setAttribute('data-media', item.id));
        marker.getElement()?.setAttribute('data-media', item.id);
        markers.set(item.id, marker);
        signatures.set(item.id, sig);
      }
      for (const [id, marker] of markers) {
        if (!keep.has(id)) { group.removeLayer(marker); markers.delete(id); signatures.delete(id); }
      }
    },
    open(id) { markers.get(id)?.openPopup(); },
    location(id) { return markers.get(id)?.getLatLng(); },
    get size() { return markers.size; },
  };
}
