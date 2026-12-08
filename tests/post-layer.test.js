import test from 'node:test';
import assert from 'node:assert/strict';
import { postsToShow, postItem } from '../src/post-layer.js';

const ULID = n => `01JD5Z8W3V6X0M3K9Q2T4R7B${String(n).padStart(2, '0')}`;
const envelope = (n, handle, extra = {}) => ({ id: ULID(n), time: 1, event: 'message', topic: `@${handle}/pedway_p-w114824291`, content_type: 'application/json',
  message: JSON.stringify({ id: `i${n}`, kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', text: `post ${n}` }), ...extra });

test('the map shows posts by followed or own handles, never muted ones or hidden posts, once each, oldest first', () => {
  const list = [envelope(3, 'alice'), envelope(1, 'alice'), envelope(2, 'bob'), envelope(4, 'carol'), envelope(5, 'me'), envelope(1, 'alice'),
    envelope(6, 'alice', { topic: '@alice/doorbell' }), envelope(7, 'alice', { content_type: 'text/plain' })];
  const ids = settings => postsToShow(list, settings).map(post => post.id);
  assert.deepEqual(ids({ follows: ['alice', 'bob'] }), [ULID(1), ULID(2), ULID(3)]);
  assert.deepEqual(ids({ follows: ['alice', 'bob'], handle: 'me' }), [ULID(1), ULID(2), ULID(3), ULID(5)], 'your own posts');
  assert.deepEqual(ids({ follows: ['alice', 'bob'], mutes: ['bob'] }), [ULID(1), ULID(3)]);
  assert.deepEqual(ids({ follows: ['alice', 'bob'], hidden: [ULID(3)] }), [ULID(1), ULID(2)]);
  assert.deepEqual(ids({}), [], 'nobody followed, nothing shown');
  const [post] = postsToShow(list, { follows: ['alice'] });
  assert.equal(postItem(post).id, ULID(1), 'shown under its message id, so it never clashes with the map’s items');
  assert.equal(post.item.id, 'i1', 'saving it keeps the item as posted');
  assert.deepEqual(postItem(post).by, { handle: 'alice' });
  assert.deepEqual(ids({ follows: ['alice', 'bob'], hiddenKinds: ['text'] }), [], 'hidden media kinds are left out');
});
