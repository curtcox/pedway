import test from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS } from '../src/doc.js';
import { nextId, isFull, withAdded, savedPostsText, channelsNamed, spotNameIn } from '../src/map-items.js';
import { createChannelOpener } from '../src/channel-opener.js';
import { reminderFor, reminderText } from '../src/reminders.js';
import { postArchive } from '../src/archive.js';

const many = (count, make) => Array.from({ length: count }, (_, i) => make(i));

test('a new pin or event takes the next free id', () => {
  assert.equal(nextId({ pins: [] }, 'pins'), 'p1');
  assert.equal(nextId({ pins: [{ id: 'p1' }, { id: 'p3' }] }, 'pins'), 'p4', 'p3 is taken');
  assert.equal(nextId({}, 'events'), 'e1', 'a map without events');
});

test('something shared is added once, with an id of this map’s own', () => {
  const map = { pins: [{ id: 'p1', at: 'dp3wq08p0', label: 'Piano' }], media: [{ id: 'm1' }] };
  assert.deepEqual(withAdded(map, 'pins', { at: 'dp3wq08p0', label: 'Piano', md: 'other' }), { there: true });
  assert.deepEqual(withAdded(map, 'pins', { at: 'dp3wq08p0', label: 'Desk' }).list.at(-1), { at: 'dp3wq08p0', label: 'Desk', id: 'p2' });
  const event = { title: 'Lunch', start: '2099-12-12T12:00:00-06:00', at: 'dp3wq08p0' };
  assert.deepEqual(withAdded(map, 'events', event).list, [{ ...event, id: 'e1' }]);
  assert.deepEqual(withAdded(map, 'media', { id: 'm1' }), { there: true });
  assert.deepEqual(withAdded(map, 'media', { id: 'm2' }).list, [{ id: 'm1' }, { id: 'm2' }], 'a post keeps its id');
  assert.equal(map.pins.length, 1, 'the map itself is not changed');
});

test('a full map takes no more, but still knows what it has', () => {
  for (const key of ['pins', 'media', 'events']) {
    const map = { [key]: many(LIMITS[key], i => ({ id: `x${i}`, at: `at${i}`, title: `t${i}` })) };
    assert.ok(isFull(map, key));
    assert.deepEqual(withAdded(map, key, { id: 'new', at: 'new' }), { full: true });
    assert.deepEqual(withAdded(map, key, { ...map[key][0] }), { there: true });
  }
});

test('saving posts says what was saved and what did not fit', () => {
  assert.equal(savedPostsText({ total: 3, added: 0, dropped: 0 }), 'All 3 posts already on this map.');
  assert.equal(savedPostsText({ total: 1, added: 1, dropped: 0 }), 'Saved 1 post to this map.');
  assert.equal(savedPostsText({ total: 5, added: 2, dropped: 3 }), `Saved 2 posts to this map; 3 did not fit under the ${LIMITS.media}-item limit.`);
});

const SPOT = 's-dp3wq08p0';
test('a map names its channels, and a spot by its pin, then its event', () => {
  const map = { pins: [{ id: 'p1', ch: SPOT, label: '' }, { id: 'p2' }], events: [{ id: 'e1', ch: SPOT, title: 'Concert' }] };
  assert.deepEqual(channelsNamed(map), [SPOT, SPOT]);
  assert.equal(spotNameIn(map, SPOT), 'Concert');
  assert.equal(spotNameIn({ ...map, pins: [{ ch: SPOT, label: 'Piano' }] }, SPOT), 'Piano');
  assert.equal(spotNameIn({ pins: [] }, SPOT), null);
});

test('a channel opens at its place with its name, or where the viewer looks', async () => {
  const opened = [], moves = [];
  const place = { properties: { name: 'Block 37' }, geometry: { type: 'Point', coordinates: [-87.628, 41.8836] } };
  const opener = createChannelOpener({ channels: { open: value => opened.push(value) }, spotName: () => 'Piano', centre: () => [41.9, -87.6], goTo: at => moves.push(at),
    data: { loaded: Promise.reject(new Error('offline')), feature: async id => id === 'w1' ? place : null } });
  await opener.openChannel('p-w1', { move: true });
  assert.deepEqual(opened.pop(), { channel: 'p-w1', title: 'Block 37', place: 'w1', lat: 41.8836, lon: -87.628 });
  assert.deepEqual(moves, [[41.8836, -87.628]]);
  await opener.openChannel('t-lost-and-found', { move: true });
  assert.deepEqual(opened.pop(), { channel: 't-lost-and-found', title: '#lost-and-found', place: null, lat: 41.9, lon: -87.6 });
  await opener.openChannel('shared');
  assert.equal(opened.pop().title, 'Shared with you');
  await opener.openRoom('@alice/pedway_p-w1');
  assert.deepEqual([opened[0].room, opened[0].owner, opened.pop().title], ['@alice/pedway_p-w1', 'alice', 'Block 37']);
  assert.equal(moves.length, 1, 'a topic is nowhere to move to');
  await opener.openChannel('nonsense'); await opener.openRoom('nonsense');
  assert.equal(opened.length, 0);
  assert.equal(await opener.channelName(SPOT), 'Piano');
  assert.equal(await opener.channelName('p-w2'), null);
  assert.equal(await opener.locate('t-lost-and-found'), null);
  await createChannelOpener({ channels: null }).openChannel('p-w1');
});

test('a reminder about a post takes its first line, and its time only when that is well ahead', () => {
  const now = Date.parse('2026-12-24T12:00:00-06:00');
  const post = { kind: 'text', at: 'dp3wq08p0', text: '\n## **Lunch** downtown\nmore', time: '2026-12-24T18:00:00-06:00' };
  assert.deepEqual(reminderFor(post, now), { text: 'Lunch downtown', at: 'dp3wq08p0', due: now + 6 * 3600e3 });
  assert.deepEqual(reminderFor({ kind: 'photo', at: 'dp3wq08p0', time: '2026-12-24T12:30:00-06:00' }, now), { text: 'Photo', at: 'dp3wq08p0' });
  assert.equal(reminderText({ text: 'Lunch', place: 'Block 37', due: now }).replace(/\s/g, ' '), 'Reminder: Lunch at Block 37, Thu 12:00 PM.');
});

test('an archive with no posts is refused, in words', () => {
  assert.throws(() => postArchive({ envelopes: [], handle: 'me', name: '' }), /No posts by @me are kept on this device yet\./);
});
