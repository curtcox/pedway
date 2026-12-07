// Draws a map document's pins as draggable markers with markdown popups.
import { element } from './kit.js';
import { pinLocation, inChicago } from './doc.js';
import { renderRich } from './mentions.js';
import { locationView } from './location-view.js';
import { externalLinks } from './external.js';

export const GLYPHS = Object.freeze({ pin: '●', star: '★', door: '⇲', train: 'T', food: '🍴', restroom: 'WC', info: 'i', flag: '⚑' });
export const ICON_NAMES = Object.freeze({ pin: 'Dot', star: 'Star', door: 'Entrance', train: 'Train', food: 'Food', restroom: 'Restroom', info: 'Info', flag: 'Flag' });

function icon(L, pin) {
  const node = element('span', GLYPHS[pin.icon] ?? GLYPHS.pin, { className: 'pin-icon', 'data-icon': pin.icon, 'aria-hidden': 'true' });
  node.style.setProperty('--pin-color', pin.color);
  return L.divIcon({ html: node, className: 'pin-marker', iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
}

function popup(pin, onEdit, onChannel, onShare, onRemind, canRemind) {
  const body = element('div', null, { className: 'pin-popup', 'data-pin': pin.id });
  body.append(element('h3', pin.label || 'Pin'));
  if (pin.md) { const note = element('div', null, { className: 'pin-note' }); note.append(renderRich(pin.md)); body.append(note); }
  body.append(locationView(...pinLocation(pin)), externalLinks(...pinLocation(pin), pin.label));
  const actions = element('div', null, { className: 'media-actions' });
  const edit = element('button', 'Edit', { type: 'button', className: 'pin-edit' });
  edit.onclick = () => onEdit(pin.id);
  actions.append(edit);
  // The pin's channel, or a new one at this spot (docs/services-plan.md, C8).
  if (onChannel) {
    const channel = element('button', pin.ch ? 'Channel' : 'Open a channel here', { type: 'button', className: 'pin-channel',
      'aria-label': pin.ch ? `Channel: ${pin.label || 'this pin'}` : `Open a channel here, at ${pin.label || 'this pin'}` });
    channel.onclick = () => onChannel(pin.id);
    actions.append(channel);
  }
  if (onRemind && canRemind()) {
    const remind = element('button', 'Remind me', { type: 'button', className: 'pin-remind', 'aria-label': `Remind me: ${pin.label || 'this pin'}` });
    remind.onclick = () => onRemind(pin.id);
    actions.append(remind);
  }
  if (onShare) {
    const share = element('button', 'Share', { type: 'button', className: 'pin-share', 'aria-label': `Share ${pin.label || 'this pin'} on SubEtha` });
    share.onclick = () => onShare(pin.id);
    actions.append(share);
  }
  body.append(actions);
  return body;
}

export function createPinLayer(L, map, { onEdit, onMove, onChannel = null, onShare = null, onRemind = null, canRemind = () => true }) {
  const group = L.layerGroup().addTo(map), markers = new Map();
  return {
    group,
    render(pins) {
      group.clearLayers(); markers.clear();
      const maxHeight = Math.max(240, map.getSize().y - 150);
      for (const pin of pins) {
        const name = pin.label || 'Pin';
        const marker = L.marker(pinLocation(pin), { icon: icon(L, pin), title: name, alt: name, keyboard: true, draggable: true, autoPan: true })
          .bindPopup(() => popup(pin, onEdit, onChannel, onShare, onRemind, canRemind), { minWidth: 200, maxWidth: 300, maxHeight }).addTo(group);
        marker.getElement()?.setAttribute('data-pin', pin.id);
        marker.on('dragend', () => {
          const { lat, lng } = marker.getLatLng();
          if (inChicago(lat, lng)) onMove(pin.id, lat, lng);
          else marker.setLatLng(pinLocation(pin));
        });
        markers.set(pin.id, marker);
      }
    },
    open(id) { markers.get(id)?.openPopup(); },
    close() { map.closePopup(); },
  };
}
