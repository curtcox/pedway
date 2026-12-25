// Opening a channel by its name alone (docs/media-and-chat.md, C2, C6 and C8): finds where it
// is and what it is called, then opens its dialog there.
import { parseChannel, parseRoomTopic } from './channels.js';
import { SHARED } from './identifiers.js';
import { locateChannel, channelTitle } from './channel-places.js';

/**
 * channels is the channel dialog (src/channel-view.js), or null where there are none; data
 * the map's data layers; spotName(channel) what this viewer calls a spot. centre() is where
 * the viewer looks, goTo(at) moves there, and onOpening() closes what is in the way.
 */
export function createChannelOpener({ channels, data, spotName, centre, goTo, onOpening = () => {} }) {
  const find = channel => locateChannel(channel, id => data.feature(id).catch(() => null));
  async function openAt(channel, { move, room = null }) {
    await data.loaded.catch(() => {});
    const { kind, key } = parseChannel(channel);
    const found = await find(channel).catch(() => null);
    const [lat, lon] = found ? [found.lat, found.lon] : centre();
    onOpening();
    if (move && found) goTo([lat, lon]);
    channels.open({ channel, title: channelTitle(channel, kind === 'spot' ? spotName(channel) : found?.name), place: kind === 'place' ? key : null, lat, lon,
      ...(room ? { room: room.topic, owner: room.owner } : {}) });
  }
  return {
    /** Opens any channel: a place's, an area's, a spot's, a topic's or 'shared'. move: centre the map on it. */
    async openChannel(channel, { move = false } = {}) {
      if (!channels) return;
      if (channel === SHARED) {
        const [lat, lon] = centre();
        onOpening();
        channels.open({ channel: SHARED, title: 'Shared with you', place: null, lat, lon });
      } else if (parseChannel(channel)) await openAt(channel, { move });
    },
    /** Opens a hosted room at '@owner/pedway_<channel>'. */
    async openRoom(topic, { move = false } = {}) {
      const room = parseRoomTopic(topic);
      if (room && channels) await openAt(room.channel, { move, room });
    },
    /** Where a channel is, as [lat, lon], or null: a topic is nowhere. */
    async locate(channel) { const found = await find(channel); return found ? [found.lat, found.lon] : null; },
    /** A channel's own name, or null where it has none. */
    async channelName(channel) { return parseChannel(channel)?.kind === 'spot' ? spotName(channel) : (await find(channel))?.name ?? null; },
  };
}
