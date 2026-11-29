// Draws a map document's media items as markers with popups. Nothing is loaded from
// another server unasked: a popup links to the item's file, and offers to show a
// HashBin file in place, checked against its CID (docs/media-and-chat.md, M3 and M4).
import { element } from '../vendor/fragment-kit-v0.5.0/src/index.js';
import { mediaLocation } from './doc.js';
import { KIND_NAMES, mediaUrl, mediaHost, mediaDetails, mediaTitle, publisherName, formatTime } from './media.js';
import { renderMarkdown } from './markdown.js';
import { locationView } from './location-view.js';
import { externalLinks } from './external.js';

// Fixed icons, one per kind. Only these constant strings become markup.
const SVG = path => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="${path}" fill="currentColor"/></svg>`;
export const MEDIA_ICONS = Object.freeze({
  photo: SVG('M9 4 7.2 6H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-3.2L15 4H9zm3 4.5a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9zm0 2a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'),
  audio: SVG('M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM6 10a1 1 0 0 0-2 0 8 8 0 0 0 7 7.9V21H8v2h8v-2h-3v-3.1a8 8 0 0 0 7-7.9 1 1 0 0 0-2 0 6 6 0 0 1-12 0z'),
  video: SVG('M3 5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3.2l5 3.2V7l-5 3.2V7a2 2 0 0 0-2-2H3z'),
  text: SVG('M4 3a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h3v4l5-4h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H4zm3 5h10v2H7V8zm0 4h7v2H7v-2z'),
  link: SVG('M10.6 13.4a1 1 0 0 1 0-1.4l3.5-3.5a3 3 0 1 1 4.2 4.2l-2 2-1.4-1.4 2-2a1 1 0 1 0-1.4-1.4L12 13.4a1 1 0 0 1-1.4 0zM13.4 10.6a1 1 0 0 1 0 1.4l-3.5 3.5a3 3 0 1 1-4.2-4.2l2-2 1.4 1.4-2 2a1 1 0 1 0 1.4 1.4L12 10.6a1 1 0 0 1 1.4 0z'),
});

function icon(L, item) {
  return L.divIcon({ html: `<span class="media-icon" data-kind="${item.kind}">${MEDIA_ICONS[item.kind]}</span>`,
    className: 'media-marker', iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
}

function mediaElement(item, url) {
  return item.kind === 'photo' ? element('img', null, { src: url, alt: item.text ? `Photo: ${item.text.slice(0, 120)}` : 'Photo' })
    : element(item.kind === 'video' ? 'video' : 'audio', null, { src: url, controls: '', preload: 'metadata', playsinline: '' });
}

// A file this browser holds (it was added here) is shown from its own copy. Until it is
// published only this browser has it, and its author can publish it from here.
function localPreview(item, body, { localFile, publisher, onPublish, urls }, otherwise) {
  void localFile(item.src.cid).catch(() => null).then(file => {
    if (!body.isConnected) return;
    if (!file) return otherwise();
    const url = URL.createObjectURL(file.blob);
    urls.add(url);
    const box = element('div', null, { className: 'media-local' });
    const note = element('p', file.published ? 'Published to HashBin. This browser keeps its own copy too.'
      : 'Kept only in this browser. People you share this map with cannot open it until it is published to HashBin.', { className: 'media-details' });
    box.append(mediaElement(item, url), note);
    body.querySelector('h3').after(box);
    const open = body.querySelector('.media-open');
    if (file.published || !open) return;
    open.hidden = true;
    if (publisher?.enabled) box.append(publishControls(item, file.blob, { publisher, onPublish, done: () => {
      note.textContent = 'Published to HashBin. Anyone with this map can now open it.';
      open.hidden = false;
    } }));
  }).catch(() => {});
}

function publishControls(item, blob, { publisher, onPublish, done }) {
  const box = element('div', null, { className: 'media-publish' });
  const button = element('button', 'Publish to HashBin', { type: 'button', className: 'media-publish-button' });
  const status = element('p', '', { className: 'media-publish-status', role: 'status' });
  box.append(button, element('p', 'HashBin shows the file, how long it keeps it and its price, and you approve it there. It is paid from your own HashBin balance.', { className: 'media-hint' }), status);
  // HashBin's window must open in the click itself, so its code is loaded beforehand.
  if (!publisher.ready) {
    button.disabled = true;
    publisher.prepare().then(() => { button.disabled = false; }, error => { status.textContent = error.message; });
  }
  button.onclick = () => {
    button.disabled = true;
    status.textContent = 'Waiting for HashBin…';
    onPublish(item, blob).then(result => {
      if (result?.redirected) return;
      box.remove();
      done();
    }, error => { status.textContent = error.message; button.disabled = false; });
  };
  return box;
}

// A published file is fetched only when the viewer asks, then checked against its CID.
function showHere(item, body, { fetchFile, urls, controllers }) {
  const open = body.querySelector('.media-open');
  if (!open) return;
  const box = element('div', null, { className: 'media-remote' });
  const button = element('button', `Show ${KIND_NAMES[item.kind].toLowerCase()} here`, { type: 'button', className: 'media-show' });
  const status = element('p', '', { className: 'media-show-status', role: 'status' });
  box.append(button, status);
  open.before(box);
  button.onclick = () => {
    const controller = new AbortController();
    controllers.add(controller);
    button.disabled = true;
    status.textContent = `Loading from ${mediaHost(item)}…`;
    fetchFile(item, { signal: controller.signal }).then(blob => {
      if (!body.isConnected) return;
      const url = URL.createObjectURL(blob);
      urls.add(url);
      box.replaceChildren(mediaElement(item, url), element('p', 'Checked: this is the file the map names.', { className: 'media-details' }));
    }, error => {
      if (error?.name === 'AbortError') return;
      status.textContent = error.message;
      button.disabled = false;
      button.textContent = 'Try again';
    }).finally(() => controllers.delete(controller));
  };
}

function popup(item, options) {
  const { placeName, onRemove, localFile, fetchFile } = options;
  const body = element('div', null, { className: 'media-popup', 'data-media': item.id });
  const heading = element('h3', KIND_NAMES[item.kind]);
  body.append(heading);
  // The place's name comes from the data snapshot, which may still be loading.
  if (item.place) void placeName(item.place).then(name => { if (name) heading.textContent = `${KIND_NAMES[item.kind]} at ${name}`; });
  body.append(element('p', null, { className: 'media-when' }));
  body.lastChild.append(element('time', formatTime(item.time), { datetime: item.time }));
  if (item.level) body.append(element('p', item.level === 'pedway' ? 'In the Pedway' : 'At street level', { className: 'media-level' }));
  const by = publisherName(item.by);
  if (by) body.append(element('p', `By ${by}, as named in this map`, { className: 'media-by' }));
  if (item.text) {
    const note = element('div', null, { className: 'media-text' });
    note.append(renderMarkdown(item.text));
    body.append(note);
  }
  const url = mediaUrl(item);
  if (url) {
    const details = mediaDetails(item);
    if (details) body.append(element('p', details, { className: 'media-details' }));
    const open = element('p', null, { className: 'media-open' });
    open.append(element('a', item.kind === 'link' ? 'Open link' : `Open ${KIND_NAMES[item.kind].toLowerCase()}`,
      { href: url, target: '_blank', rel: 'noopener noreferrer', className: 'media-link' }), ` on ${mediaHost(item)}`);
    body.append(open);
  }
  if (item.src?.cid) {
    const remote = () => { if (fetchFile) showHere(item, body, options); };
    if (localFile) localPreview(item, body, options, remote);
    else remote();
  }
  const [lat, lon] = mediaLocation(item);
  body.append(locationView(lat, lon), externalLinks(lat, lon, KIND_NAMES[item.kind]));
  const remove = element('button', 'Remove from map', { type: 'button', className: 'media-remove' });
  remove.onclick = () => onRemove(item.id);
  body.append(remove);
  return body;
}

/**
 * group: the layer group the Layers panel shows and hides (data.groups.get('media')).
 * localFile(cid) → { blob, published } | null for files this browser holds;
 * fetchFile(item, { signal }) → a checked Blob from HashBin (null where the app contacts
 * no other server); publisher and onPublish(item, blob) publish a file held here.
 */
export function createMediaLayer(L, map, group, { placeName, onRemove, localFile = null, fetchFile = null, publisher = null, onPublish = null }) {
  const markers = new Map(), urls = new Set(), controllers = new Set();
  const options = { placeName, onRemove, localFile, fetchFile, publisher, onPublish, urls, controllers };
  // Object URLs for previews live as long as their popup, and so do downloads.
  map.on('popupclose', () => {
    for (const url of urls) URL.revokeObjectURL(url);
    for (const controller of controllers) controller.abort();
    urls.clear(); controllers.clear();
  });
  return {
    render(items) {
      group.clearLayers(); markers.clear();
      for (const item of items) {
        const name = mediaTitle(item);
        const marker = L.marker(mediaLocation(item), { icon: icon(L, item), title: name, alt: name, keyboard: true })
          .bindPopup(() => popup(item, options), { minWidth: 200, maxWidth: 300 }).addTo(group);
        // The element exists only while the layer is on the map, so mark it each time it is added.
        marker.on('add', () => marker.getElement()?.setAttribute('data-media', item.id));
        marker.getElement()?.setAttribute('data-media', item.id);
        markers.set(item.id, marker);
      }
    },
    open(id) { markers.get(id)?.openPopup(); },
    location(id) { return markers.get(id)?.getLatLng(); },
    get size() { return markers.size; },
  };
}
