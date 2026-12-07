// Pins shared over SubEtha by the people this viewer follows (docs/services-plan.md, SH):
// on the map beside channel posts, with Add to my map. They never join the map's link
// until added, when they become ordinary pins.
import { element } from './kit.js';
import { pinLocation } from './doc.js';
import { decodeShare, shareName } from './shares.js';
import { renderRich, personLink } from './mentions.js';
import { GLYPHS } from './pins.js';

/** The shared pins to show: from followed, unmuted handles, not hidden, each once (newest copy). */
export function sharedPinsToShow(envelopes, { follows = [], mutes = [], hidden = [], handle = null } = {}) {
  const people = new Set([...follows, ...(handle ? [handle] : [])]), muted = new Set(mutes), gone = new Set(hidden), seen = new Map();
  for (const envelope of envelopes) {
    const found = decodeShare(envelope);
    if (found?.share.kind !== 'pin' || !people.has(found.handle) || muted.has(found.handle) || gone.has(found.id)) continue;
    const key = `${found.handle}/${found.share.id}`;
    if (!seen.has(key) || seen.get(key).id < found.id) seen.set(key, found);
  }
  return [...seen.values()];
}

export function createSharedPins(L, map, group, { onAdd, onOpenMap, onHide }) {
  const markers = new Map();
  function icon(pin) {
    const node = element('span', GLYPHS[pin.icon] ?? GLYPHS.pin, { className: 'pin-icon', 'data-icon': pin.icon, 'aria-hidden': 'true' });
    node.style.setProperty('--pin-color', pin.color);
    return L.divIcon({ html: node, className: 'pin-marker shared-pin-marker', iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
  }
  function popup(found) {
    const { share } = found;
    const body = element('div', null, { className: 'shared-pin-popup', 'data-share': found.id });
    const by = element('p', null, { className: 'media-by' });
    by.append('Shared by ', share.by?.name ? `${share.by.name} (` : '', personLink(found.handle), share.by?.name ? ')' : '', ', on SubEtha');
    body.append(element('h3', shareName(share)), by);
    if (share.comment) { const text = element('div', null, { className: 'media-text' }); text.append(renderRich(share.comment)); body.append(text); }
    if (share.pin.md) { const note = element('div', null, { className: 'pin-note' }); note.append(renderRich(share.pin.md)); body.append(note); }
    const add = element('button', 'Add to my map', { type: 'button', className: 'shared-pin-add' });
    add.onclick = () => { add.disabled = true; add.textContent = onAdd(share.pin) ? 'Added to the map' : 'Already on the map'; };
    const buttons = [add];
    if (share.link) {
      const open = element('button', 'Open its map', { type: 'button', className: 'shared-pin-open' });
      open.onclick = () => { map.closePopup(); onOpenMap(share.link); };
      buttons.push(open);
    }
    const hide = element('button', 'Hide', { type: 'button', className: 'shared-pin-hide', 'aria-label': `Hide this pin shared by @${found.handle}` });
    hide.onclick = () => { map.closePopup(); onHide(found.id); };
    buttons.push(hide);
    body.append(element('div', null, { className: 'media-actions' }));
    body.lastChild.append(...buttons);
    return body;
  }
  return {
    render(list) {
      const keep = new Set(list.map(found => found.id));
      for (const [id, marker] of markers) if (!keep.has(id)) { marker.remove(); markers.delete(id); }
      for (const found of list) {
        if (markers.has(found.id)) continue;
        const name = `${shareName(found.share)}, shared by @${found.handle}`;
        const marker = L.marker(pinLocation(found.share.pin), { icon: icon(found.share.pin), title: name, alt: name, keyboard: true })
          .bindPopup(() => popup(found), { minWidth: 200, maxWidth: 300 }).addTo(group);
        marker.getElement()?.setAttribute('data-share', found.id);
        markers.set(found.id, marker);
      }
    },
    open(id) { markers.get(id)?.openPopup(); },
    get size() { return markers.size; },
  };
}
