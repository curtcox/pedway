import test from 'node:test';
import assert from 'node:assert/strict';
import { unreadCounts, badgeText, unreadLabel, watchedChannels, totalUnread, FIRST_WINDOW_MS } from '../src/unread.js';
import { encodePost, ulidAt } from '../src/channels.js';

const NOW = Date.UTC(2026, 11, 7, 18);
const item = (id, extra = {}) => ({ id, kind: 'text', at: 'dp3wq08p0', level: 'street', place: 'w114824291', time: '2026-12-07T12:00:00-06:00', text: 'Hi', ...extra });
let counter = 0;
// An envelope from handle in channel, ms before NOW; ids grow with time like SubEtha's.
function post(handle, channel, ago, id = `n${++counter}`) {
  const ms = NOW - ago, ulid = ulidAt(ms).slice(0, 22) + String(counter).padStart(4, '0');
  return { id: ulid, time: Math.floor(ms / 1000), event: 'message', topic: `@${handle}/pedway_${channel}`, message: encodePost(item(id)).message };
}

test('counts followed people’s posts newer than the last one read', () => {
  const old = post('alice', 'p-w114824291', 3600e3), fresh = post('alice', 'p-w114824291', 60e3), bob = post('bob', 'g-dp3wq08', 60e3);
  const counts = unreadCounts([old, fresh, bob], { follows: ['alice', 'bob'], lastRead: { 'p-w114824291': old.id }, now: NOW });
  assert.deepEqual([...counts], [['p-w114824291', 1], ['g-dp3wq08', 1]]);
  assert.equal(totalUnread(counts), 2);
});

test('a channel never read counts only its last week', () => {
  const recent = post('alice', 'p-w1', 86400e3), stale = post('alice', 'p-w1', FIRST_WINDOW_MS + 3600e3);
  assert.deepEqual([...unreadCounts([recent, stale], { follows: ['alice'], now: NOW })], [['p-w1', 1]]);
});

test('own, muted, hidden, unfollowed and repeated posts do not count', () => {
  const mine = post('me', 'p-w1', 60e3), muted = post('mal', 'p-w1', 60e3), stranger = post('eve', 'p-w1', 60e3), hidden = post('alice', 'p-w1', 60e3);
  const once = post('alice', 'p-w1', 50e3, 'same'), twice = post('alice', 'p-w1', 40e3, 'same');
  const notPost = { ...post('alice', 'p-w1', 30e3), message: 'plain text' };
  const counts = unreadCounts([mine, muted, stranger, hidden, once, twice, notPost],
    { follows: ['alice', 'me', 'mal'], mutes: ['mal'], hidden: [hidden.id], handle: 'me', now: NOW });
  assert.deepEqual([...counts], [['p-w1', 1]]);
  assert.deepEqual([...unreadCounts([once], { follows: ['alice'], hiddenKinds: ['text'], now: NOW })], [], 'hidden kinds do not count as unread');
});

test('badges stay small and say what they count', () => {
  assert.equal(badgeText(3), '3');
  assert.equal(badgeText(12), '9+');
  assert.equal(unreadLabel(1), '1 unread post');
  assert.equal(unreadLabel(3, 'Macy’s'), '3 unread posts at Macy’s');
});

test('watched channels: the map’s first, then followed, then kept; topics only when followed', () => {
  assert.deepEqual(watchedChannels({ named: ['p-w1'], followed: ['g-dp3wq08', 't-trains'], kept: ['p-w1', 't-other', 'p-w2', 'not a channel'] }),
    ['p-w1', 'g-dp3wq08', 't-trains', 'p-w2']);
  assert.equal(watchedChannels({ kept: Array.from({ length: 80 }, (_, i) => `p-w${i}`) }).length, 50);
});

test('reading is kept per channel, newest id only', async () => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const { getLastRead, markRead } = await import('../src/viewer-settings.js');
  const a = ulidAt(NOW - 1000), b = ulidAt(NOW);
  assert.equal(markRead('p-w1', b), true);
  assert.equal(markRead('p-w1', a), false, 'an older id changes nothing');
  assert.equal(markRead('s-dp3wq08p0', a), true, 'spot channels are channels');
  assert.equal(markRead('nonsense', a), false);
  assert.deepEqual(getLastRead(), { 'p-w1': b, 's-dp3wq08p0': a });
});
