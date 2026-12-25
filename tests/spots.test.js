import test from 'node:test';
import assert from 'node:assert/strict';
import { spotChannel, parseChannel, parseTopic, channelWord, parseChannelWord, channelLabel, shareFragment, parseShareFragment, encodeProfile, decodeProfile } from '../src/channels.js';
import { normalizePin, pinAt } from '../src/doc.js';
import { toGeoJSON, fromGeoJSON } from '../src/files.js';
import { locateChannel, channelTitle } from '../src/channel-places.js';
import { type } from '../src/doc.js';

const SPOT = 's-dp3wq08p0';

test('a spot channel is a point about 5 m across, with no place in the data', async () => {
  assert.equal(spotChannel('dp3wq08p0'), SPOT);
  assert.throws(() => spotChannel('dp3wq08'), /9-character/);
  assert.deepEqual(parseChannel(SPOT), { kind: 'spot', key: 'dp3wq08p0' });
  assert.equal(parseTopic(`@alice/pedway_${SPOT}`).kind, 'spot');
  assert.equal(channelLabel(SPOT), '#Spot dp3wq08p0');
  assert.equal(channelLabel(SPOT, 'Bench'), '#Bench');
  assert.equal(channelWord(SPOT, 'Bench by the fountain'), `bench-by-the-fountain~${SPOT}`);
  assert.deepEqual(parseChannelWord(`bench~${SPOT}`), { channel: SPOT, word: 'bench' });
  assert.deepEqual(parseShareFragment(shareFragment({ channels: [{ channel: SPOT, name: 'Bench' }] })).channels, [{ channel: SPOT, word: 'bench' }]);
  const where = await locateChannel(SPOT, async () => null);
  assert.ok(Math.abs(where.lat - 41.8838) < 0.001 && Math.abs(where.lon + 87.627) < 0.002, JSON.stringify(where));
});

test('profiles carry the names of the spots they list, and only those', () => {
  const sent = encodeProfile({ posts: [SPOT, 'p-w1'], names: { [SPOT]: '  Bench  by the fountain ', 's-dp3wq08p1': 'Not listed', 'p-w1': 'Not a spot' } });
  assert.deepEqual(JSON.parse(sent.message).names, { [SPOT]: 'Bench by the fountain' });
  const read = decodeProfile({ id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', topic: '@alice/pedway_profile', message: sent.message });
  assert.deepEqual(read.names, { [SPOT]: 'Bench by the fountain' });
  assert.equal(JSON.parse(encodeProfile({ posts: ['p-w1'] }).message).names, undefined);
  const forged = decodeProfile({ id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', topic: '@alice/pedway_profile', message: JSON.stringify({ pedway: 'profile', v: 1, posts: [], follows: [], names: [1] }) });
  assert.deepEqual(forged.names, {});
});

test('a pin may name its channel: a place, area or spot', () => {
  const pin = pinAt(41.8838, -87.6271, { id: 'p1', label: 'Bench' });
  assert.equal('ch' in pin, false);
  assert.equal(normalizePin({ ...pin, ch: SPOT }).ch, SPOT);
  assert.equal(normalizePin({ ...pin, ch: 'g-dp3wq08' }).ch, 'g-dp3wq08');
  assert.throws(() => normalizePin({ ...pin, ch: 't-trains' }), /channel/);
  assert.throws(() => normalizePin({ ...pin, ch: 5 }), /channel/);
});

test('a pin’s channel survives GeoJSON', () => {
  const doc = type.normalize({ src: 'Spots', map: { pins: [pinAt(41.8838, -87.6271, { id: 'p1', label: 'Bench', ch: SPOT })] } });
  const back = fromGeoJSON(JSON.parse(JSON.stringify(toGeoJSON(doc))));
  assert.equal(back.pins[0].ch, SPOT);
  const stray = toGeoJSON(doc); stray.features[0].properties.pedwayChannel = 'nonsense';
  assert.equal('ch' in fromGeoJSON(stray).pins[0], false);
});

test('a channel is headed by its name where it has one, else by what it is', () => {
  assert.equal(channelTitle(SPOT, 'Piano'), 'Piano');
  assert.equal(channelTitle(SPOT), 'Spot dp3wq08p0');
  assert.equal(channelTitle('g-dp3wq08'), 'Area dp3wq08');
  assert.equal(channelTitle('t-lost-and-found', 'ignored'), '#lost-and-found');
});
