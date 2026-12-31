import test from 'node:test';
import assert from 'node:assert/strict';
import { openIntent, sharedView, requireChannels, recentEntry, followOffer, publishedView, addressFor } from '../src/open-link.js';

const blank = { src: '' }, saved = { src: 'Saved' };
const deps = over => ({ examples: [{ id: 'loop', document: { src: 'Loop' } }], store: { load: async cid => ({ src: cid }) },
  publisher: { popupEnabled: true, callback: async () => ({ snapshot: saved, kind: 'map', cid: 'C' }) }, hashbin: true,
  blankMap: () => blank, setStatus() {}, ...over });

test('each kind of address opens its own map', async () => {
  const open = async (intent, over) => (await openIntent(intent, deps(over))).doc;
  assert.deepEqual(await open({ kind: 'source', doc: saved }), saved);
  assert.deepEqual(await open({ kind: 'example', id: 'loop' }), { src: 'Loop' });
  assert.equal(await open({ kind: 'blank' }), blank);
  assert.equal(await open({ kind: 'constructor' }), blank);
  const said = [];
  assert.deepEqual(await open({ kind: 'cid', cid: 'AAA' }, { setStatus: text => said.push(text) }), { src: 'AAA' });
  assert.deepEqual(said, ['Loading saved map…']);
  await assert.rejects(open({ kind: 'example', id: 'gone' }), /no example map called “gone”/);
  await assert.rejects(open({ kind: 'cid', cid: 'AAA' }, { hashbin: false }), /cannot open maps saved to HashBin/);
});
test('a save that HashBin answers by redirect gives back the map, or its error', async () => {
  assert.deepEqual(await openIntent({ kind: 'publish', hash: '#x' }, deps()), { doc: saved, published: { snapshot: saved, kind: 'map', cid: 'C' } });
  await assert.rejects(openIntent({ kind: 'publish' }, deps({ publisher: { popupEnabled: false } })), /not set up/);
  await assert.rejects(openIntent({ kind: 'publish' }, deps({ publisher: { popupEnabled: true, callback: async () => ({ error: 'Cancelled' }) } })), /^Error: Cancelled$/);
});
test('a shared link opens one room, person or channel by itself, and lists the rest', () => {
  const view = over => sharedView({ people: [], channels: [], ...over });
  assert.deepEqual(view({ room: 'r', people: ['a'] }), { view: 'room', room: 'r' });
  assert.deepEqual(view({ people: ['ana'] }), { view: 'person', person: 'ana' });
  assert.deepEqual(view({ channels: [{ channel: 'c' }] }), { view: 'channel', channel: 'c' });
  for (const over of [{ people: ['a', 'b'] }, { people: ['a'], channels: [{ channel: 'c' }] }, { people: ['a'], title: 'Us' }, { channels: [{ channel: 'c' }], title: 'Us' }]) assert.deepEqual(view(over), { view: 'list' });
  assert.throws(() => requireChannels(null), /has no channels/);
  assert.doesNotThrow(() => requireChannels({}));
});
test('only links and CIDs are logged as recent', () => {
  assert.deepEqual(recentEntry({ kind: 'cid', cid: 'AAA' }), { kind: 'cid', source: 'AAA' });
  assert.equal(recentEntry({ kind: 'source' }).kind, 'link');
  for (const kind of ['example', 'blank', 'publish']) assert.deepEqual(recentEntry({ kind }), { record: false });
});
test('a map suggests only people who are not followed yet', () => {
  assert.equal(followOffer(undefined, []), null);
  assert.equal(followOffer(['ana'], ['ana']), null);
  const one = followOffer(['ana', 'bo'], ['bo']);
  assert.deepEqual(one.handles, ['ana']);
  assert.match(one.done, /^Following @ana\./);
  const many = followOffer(['a', 'b', 'c', 'd', 'e']);
  assert.match(many.offer, /following @a, @b, @c and 2 more on/);
  assert.match(many.done, /^Following 5 people\./);
});
test('after a save, the map gets a short link and a file opens its item', () => {
  const item = { id: 'm1', src: { cid: 'C' } };
  assert.deepEqual(publishedView({ kind: 'map', cid: 'C' }, [item]), { status: 'Saved map to HashBin.', cid: 'C' });
  assert.equal(publishedView({ kind: 'media', cid: 'C' }, [{ id: 'm0' }, item]).item, item);
  assert.deepEqual(publishedView({ kind: 'map', error: 'Refused' }, [{ id: 'm0' }]), { status: 'Refused', item: null });
});
test('the address follows what was opened', () => {
  const here = 'https://x.org/pedway/?a=1#old', map = () => 'https://x.org/pedway/#map';
  assert.equal(addressFor('example', here, here, map), map());
  assert.equal(addressFor('publish', here, here, map), map());
  assert.equal(addressFor('source', here, here, map), null);
  assert.equal(addressFor('cid', 'https://y.org/else/?b=2#new', here, map), 'https://x.org/pedway/?b=2#new');
});
