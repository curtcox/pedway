import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeShare, decodeShare, normalizeShare, shareName, shareLinkTooLong, SHARE_NOTE } from '../src/shares.js';
import { parseTopic, decodePost, MAX_MESSAGE_BYTES } from '../src/channels.js';
import { sharedPinsToShow } from '../src/shared-pins.js';
import { unreadCounts } from '../src/unread.js';
import { serviceName } from '../src/services.js';

const ID = '01JD5Z8W3V6X0M3K9Q2T4R7B1C';
const PIN = { at: 'dp3wq08p0', label: 'Bench', icon: 'star', color: '#C0392B', md: 'Shade after 3.' };
const envelope = (share, topic = '@alice/pedway_shared', id = ID) => ({ id, time: 1764371100, event: 'message', topic, ...encodeShare(share) });

test('followers read shares in @handle/pedway_shared', () => {
  assert.deepEqual(parseTopic('@alice/pedway_shared'), { handle: 'alice', channel: 'shared', kind: 'shared', key: null });
  assert.equal(serviceName('@me/pedway_shared'), 'shared');
});

test('a shared map is its title and its link’s fragment, and opens nowhere but in Pedway', () => {
  const sent = encodeShare({ kind: 'map', id: 'm1', title: 'Lunch  route', link: 'https://curtcox.github.io/pedway/#v1.abc', by: { name: 'Alice' }, comment: 'Try this' });
  assert.equal(sent.title, 'Alice shared Map: Lunch route');
  assert.deepEqual(sent.tags, ['share', 'map']);
  const found = decodeShare(envelope({ kind: 'map', id: 'm1', title: 'Lunch route', link: '#v1.abc' }));
  assert.deepEqual(found.share, { kind: 'map', id: 'm1', title: 'Lunch route', link: '#v1.abc' });
  assert.equal(found.handle, 'alice');
  assert.equal(shareName(found.share), 'Map: Lunch route');
  assert.throws(() => normalizeShare({ kind: 'map', id: 'm1' }), /needs its link/);
  assert.throws(() => normalizeShare({ kind: 'map', id: 'm1', link: 'javascript:alert(1)' }), /Pedway link/);
  assert.throws(() => encodeShare({ kind: 'map', id: 'm1', title: 't'.repeat(120), comment: 'c'.repeat(280), link: '#' + 'a'.repeat(3990) }), new RegExp(`can hold ${MAX_MESSAGE_BYTES}`));
});

test('a shared pin is checked like a map’s pin, its note cut to 1,000 characters', () => {
  const found = decodeShare(envelope({ kind: 'pin', id: 'm2', pin: { ...PIN, md: 'x'.repeat(SHARE_NOTE + 5), ch: 's-dp3wq08p0' }, link: '#v1.abc' }));
  assert.equal(found.share.pin.md.length, SHARE_NOTE);
  assert.equal(found.share.cut, true);
  assert.equal(found.share.pin.color, '#c0392b');
  assert.equal(found.share.pin.ch, 's-dp3wq08p0');
  assert.equal('id' in found.share.pin, false);
  assert.throws(() => normalizeShare({ kind: 'pin', id: 'm2', pin: { ...PIN, at: 'u4pruydqq' } }), /Chicago/);
});

test('shares are not posts, and posts are not shares; forged shares are dropped', () => {
  const shared = envelope({ kind: 'pin', id: 'm2', pin: PIN }, '@alice/pedway_p-w114824291');
  assert.equal(decodePost(shared), null);
  assert.ok(decodeShare(shared));
  assert.equal(decodeShare({ ...shared, message: JSON.stringify({ pedway: 'share', v: 1, kind: 'pin', id: 'm2', pin: { ...PIN, icon: 'skull' } }) }), null);
  assert.equal(decodeShare({ ...shared, message: JSON.stringify({ pedway: 'share', v: 2, kind: 'map', id: 'm1', link: '#x' }) }), null);
  assert.equal(decodeShare({ ...shared, topic: '@alice/pedway_profile' }), null);
  assert.equal(decodeShare({ ...shared, content_type: 'text/plain' }), null);
});

test('shared pins show from followed people, once each; shares count as unread', () => {
  const one = envelope({ kind: 'pin', id: 'm2', pin: PIN }), again = envelope({ kind: 'pin', id: 'm2', pin: PIN }, '@alice/pedway_shared', '01JD5Z8W3V6X0M3K9Q2T4R7B1D');
  const stranger = envelope({ kind: 'pin', id: 'm3', pin: PIN }, '@eve/pedway_shared');
  const map = envelope({ kind: 'map', id: 'm4', link: '#v1.abc' }, '@alice/pedway_shared', '01JD5Z8W3V6X0M3K9Q2T4R7B1E');
  const shown = sharedPinsToShow([one, again, stranger, map], { follows: ['alice'] });
  assert.deepEqual(shown.map(found => found.id), ['01JD5Z8W3V6X0M3K9Q2T4R7B1D']);
  assert.deepEqual(sharedPinsToShow([one], { follows: ['alice'], mutes: ['alice'] }), []);
  const counts = unreadCounts([one, again, stranger, map], { follows: ['alice'], now: 1764371100e3 });
  assert.deepEqual([...counts], [['shared', 2]]);
});

test('shareLinkTooLong identifies map shares whose fragment exceeds SubEtha’s message limit', () => {
  assert.equal(shareLinkTooLong({ kind: 'map', id: 'm1', title: 'Short', link: '#v1.abc' }), false);
  assert.equal(shareLinkTooLong({ kind: 'map', id: 'm1', title: 'Short', link: '#' + 'a'.repeat(4005) }), true);
  assert.equal(shareLinkTooLong({ kind: 'map', id: 'm1', title: 't'.repeat(120), comment: 'c'.repeat(280), link: '#' + 'a'.repeat(3990) }), true);
  assert.equal(shareLinkTooLong({ kind: 'pin', id: 'm2', pin: PIN }), false);
});
