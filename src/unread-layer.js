// Unread posts on the map (docs/services-plan.md, U): a small count at each channel's place,
// which opens the channel. The counts come from src/unread.js; where a channel is comes
// from locate(channel), the same lookup channel posts use.
import { element } from './kit.js';
import { badgeText, unreadLabel } from './unread.js';

/**
 * group: the Leaflet layer group the badges draw in (the 'unread' map layer).
 * locate(channel) → [lat, lon] or null; nameOf(channel) → a name or null; onOpen(channel).
 */
export function createUnreadLayer(L, map, group, { locate, nameOf = async () => null, onOpen }) {
  const markers = new Map();   // channel → marker
  let drawing = 0;

  function icon(count, label) {
    return L.divIcon({ className: 'unread-badge-icon', iconSize: null,
      html: `<button type="button" class="unread-badge" aria-label="${label.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)}">${badgeText(count)}</button>` });
  }

  return {
    /** Draws counts (a Map channel → count), replacing what was there. */
    async render(counts) {
      const turn = ++drawing;
      const placed = await Promise.all([...counts].map(async ([channel, count]) => {
        const [at, name] = await Promise.all([locate(channel).catch(() => null), nameOf(channel).catch(() => null)]);
        return { channel, count, at, name };
      }));
      if (turn !== drawing) return;
      const keep = new Set();
      for (const { channel, count, at, name } of placed) {
        if (!at || !count) continue;
        keep.add(channel);
        const label = unreadLabel(count, name);
        let marker = markers.get(channel);
        if (!marker) {
          marker = L.marker(at, { icon: icon(count, label), keyboard: false, riseOnHover: true, zIndexOffset: 500 });
          // The button inside takes the click, so the map does not.
          marker.on('click', () => onOpen(channel));
          markers.set(channel, marker);
          marker.addTo(group);
        } else {
          marker.setLatLng(at).setIcon(icon(count, label));
        }
        marker.unreadCount = count;
      }
      for (const [channel, marker] of markers) if (!keep.has(channel)) { marker.remove(); markers.delete(channel); }
    },
    /** The count drawn for a channel, or 0 (for tests). */
    count(channel) { return markers.get(channel)?.unreadCount ?? 0; },
  };
}

/** The number of unread posts on the Channels button and the app's icon. */
export function createUnreadCount() {
  let shown = -1;
  return {
    show(total, button) {
      button?.replaceChildren('Channels', ...(total ? [element('span', String(total), { className: 'menu-count', 'aria-hidden': 'true' })] : []));
      if (total) button?.setAttribute('aria-label', `Channels, ${total} unread`); else button?.removeAttribute('aria-label');
      if (total === shown) return;
      shown = total;
      if (total) void navigator.setAppBadge?.(total)?.catch(() => {}); else void navigator.clearAppBadge?.()?.catch(() => {});
    },
  };
}
