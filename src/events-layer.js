// A map's events on the map (docs/services-plan.md, E1): a calendar marker each, whose popup
// gives the Chicago time, the place, the note, Add to calendar, and the event's channel.
import { element } from './kit.js';
import { pinLocation, inChicago } from './doc.js';
import { renderRich } from './mentions.js';
import { eventTimeText, isPast, eventCalendar, calendarFileName } from './events.js';

/**
 * group: the 'events' map layer's group. placeName(id) names a place; link() is the map's
 * address for calendar entries. onEdit(id), onMove(id, lat, lon), onChannel(id), onShare(id)
 * and onRemind(id) are the popup's buttons (null leaves one out).
 */
export function createEventLayer(L, map, group, { placeName = async () => null, link = () => null, onEdit, onMove, onChannel = null, onShare = null, onRemind = null, canRemind = () => true }) {
  const markers = new Map(), signatures = new Map();
  function icon(event) {
    const node = element('span', '▦', { className: 'event-icon', 'aria-hidden': 'true' });
    return L.divIcon({ html: node, className: `event-marker${isPast(event) ? ' event-past' : ''}`, iconSize: [28, 28], iconAnchor: [14, 14], popupAnchor: [0, -14] });
  }
  function popup(event) {
    const body = element('div', null, { className: 'event-popup', 'data-event': event.id });
    body.append(element('h3', event.title), element('p', eventTimeText(event), { className: 'event-when' }));
    if (isPast(event)) body.append(element('p', 'This event is over.', { className: 'media-hint' }));
    const where = element('p', '', { className: 'event-where' });
    if (event.place) void placeName(event.place).then(name => { if (name) where.textContent = `At ${name}`; });
    body.append(where);
    if (event.md) { const note = element('div', null, { className: 'pin-note' }); note.append(renderRich(event.md)); body.append(note); }
    const actions = element('div', null, { className: 'media-actions' });
    const calendar = element('button', 'Add to calendar', { type: 'button', className: 'event-calendar', 'aria-label': `Add to calendar: ${event.title}` });
    calendar.onclick = async () => {
      const text = eventCalendar(event, { place: event.place ? await placeName(event.place) : null, link: link() });
      const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
      const anchor = element('a', null, { href: url, download: calendarFileName(event) });
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10e3);
    };
    actions.append(calendar);
    const button = (text, className, label, handler) => {
      if (!handler) return;
      const node = element('button', text, { type: 'button', className, 'aria-label': label });
      node.onclick = () => { map.closePopup(); handler(event.id); };
      actions.append(node);
    };
    button('Remind me', 'event-remind', `Remind me: ${event.title}`, isPast(event) || !canRemind() ? null : onRemind);
    button('Channel', 'event-channel', `Channel: ${event.title}`, onChannel);
    button('Share', 'event-share', `Share ${event.title} on SubEtha`, onShare);
    button('Edit', 'event-edit', `Edit ${event.title}`, onEdit);
    body.append(actions);
    return body;
  }
  return {
    render(events) {
      const keep = new Set();
      for (const event of events) {
        keep.add(event.id);
        const sig = JSON.stringify([event, isPast(event)]);
        // Keep unchanged markers in place so re-renders never close an open popup.
        if (markers.has(event.id) && signatures.get(event.id) === sig) continue;
        if (markers.has(event.id)) { group.removeLayer(markers.get(event.id)); markers.delete(event.id); signatures.delete(event.id); }
        const name = `${event.title}, ${eventTimeText(event)}`;
        const marker = L.marker(pinLocation(event), { icon: icon(event), title: name, alt: name, keyboard: true, draggable: true, autoPan: true })
          .bindPopup(() => popup(event), { minWidth: 220, maxWidth: 300 }).addTo(group);
        marker.on('add', () => marker.getElement()?.setAttribute('data-event', event.id));
        marker.getElement()?.setAttribute('data-event', event.id);
        marker.on('dragend', () => {
          const { lat, lng } = marker.getLatLng();
          if (inChicago(lat, lng)) onMove(event.id, lat, lng); else marker.setLatLng(pinLocation(event));
        });
        markers.set(event.id, marker);
        signatures.set(event.id, sig);
      }
      for (const [id, marker] of markers) {
        if (!keep.has(id)) { group.removeLayer(marker); markers.delete(id); signatures.delete(id); }
      }
    },
    open(id) { markers.get(id)?.openPopup(); },
    location(id) { return markers.get(id)?.getLatLng() ?? null; },
  };
}
