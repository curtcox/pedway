// What a link opens. app.js decides when; this decides what, with no page to draw on.
import { counted } from './text.js';

const NO_CHANNELS = 'This copy of Pedway Tools contacts no other server, so it has no channels. Open the link on curtcox.github.io/pedway instead.';
const NO_HASHBIN = 'This copy of Pedway Tools contacts no other server, so it cannot open maps saved to HashBin. Open the link on curtcox.github.io/pedway instead.';

/**
 * How a link that shares people and channels (C2) opens: its one room, person or
 * channel by itself, or a list of all it names. A title or a mix needs the list.
 */
export function sharedView({ room, people, channels, title }) {
  if (room) return { view: 'room', room };
  if (!title && people.length === 1 && !channels.length) return { view: 'person', person: people[0] };
  if (!title && channels.length === 1 && !people.length) return { view: 'channel', channel: channels[0].channel };
  return { view: 'list' };
}
/** Refuses a shared link in a copy that has no channels. */
export function requireChannels(channels) {
  if (!channels) throw new Error(NO_CHANNELS);
}

/** The map an address names: `{ doc, published }`, where `published` is HashBin's answer to a save. */
export async function openIntent(intent, { examples, store, publisher, hashbin, blankMap, setStatus }) {
  const openers = {
    source: () => ({ doc: intent.doc }),
    example() {
      const example = examples.find(value => value.id === intent.id);
      if (!example) throw new Error(`There is no example map called “${intent.id}”.`);
      return { doc: example.document };
    },
    async cid() {
      if (!hashbin) throw new Error(NO_HASHBIN);
      setStatus('Loading saved map…');
      return { doc: await store.load(intent.cid) };
    },
    // HashBin answered by redirect, because the browser blocked its window.
    async publish() {
      if (!publisher.popupEnabled) throw new Error('Saving to HashBin is not set up for Pedway Tools yet.');
      const published = await publisher.callback(intent.hash);
      if (!published.snapshot) throw new Error(published.error);
      return { doc: published.snapshot, published };
    },
  };
  const { doc, published = null } = await (Object.hasOwn(openers, intent.kind) ? openers[intent.kind]() : { doc: blankMap() });
  return { doc, published };
}

/** How the library's Recent list records it: links and CIDs are logged, examples and blank maps are not. */
export function recentEntry({ kind, cid }) {
  if (kind === 'cid') return { kind: 'cid', source: cid };
  return kind === 'source' ? { kind: 'link', source: cid } : { record: false };
}

/** The people a community list (C2) suggests that are not followed yet, and what to say, or null. */
export function followOffer(suggested = [], follows = []) {
  const handles = suggested.filter(handle => !follows.includes(handle));
  if (!handles.length) return null;
  const names = handles.slice(0, 3).map(handle => '@' + handle).join(', ') + (handles.length > 3 ? ` and ${handles.length - 3} more` : '');
  return { handles, offer: `This map suggests following ${names} on its place channels. `,
    done: `Following ${handles.length === 1 ? '@' + handles[0] : counted(handles.length, 'person', 'people')}. Their posts show in place channels.` };
}

/** What to show after HashBin saved something: the map's short link, or the media item it was for. */
export function publishedView({ kind, cid, error }, media) {
  if (kind === 'map' && !error) return { status: 'Saved map to HashBin.', cid };
  return { status: error ?? 'Published to HashBin. Anyone with this map can now open the file.',
    item: media.find(value => value.src?.cid && value.src.cid === cid) ?? null };
}

/**
 * The address to show for what was opened, or null to leave it. An example or a finished save
 * becomes a link to the map itself; a link opened from elsewhere keeps this page's own path.
 */
export function addressFor(kind, href, here, mapHref) {
  if (kind === 'example' || kind === 'publish') return mapHref();
  if (href === here) return null;
  const incoming = new URL(href), address = new URL(here);
  address.search = incoming.search; address.hash = incoming.hash;
  return address.href;
}
