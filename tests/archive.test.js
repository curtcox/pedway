import test from 'node:test';
import assert from 'node:assert/strict';
import { archiveItems, buildArchiveDoc } from '../src/archive.js';
import { encodePost, ulidAt } from '../src/channels.js';
import { type } from '../src/state.js';

const NOW = Date.UTC(2026, 11, 7, 18);
let seq = 0;
function post(handle, channel, id, time, extra = {}) {
  const idStr = ulidAt(NOW + ++seq * 1000).slice(0, 22) + String(seq).padStart(4, '0');
  const item = { id, kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time, text: `Post ${id}`, ...extra };
  return { id: idStr, time: Math.floor(NOW / 1000) + seq, event: 'message', topic: `@${handle}/pedway_${channel}`, message: encodePost(item).message };
}

test('buildArchiveDoc collects only this handle’s posts, deduped, oldest first, as a valid map', () => {
  const envelopes = [
    post('alice', 'p-w114824291', 'p2', '2026-11-29T12:00:00-06:00'),
    post('bob', 'p-w114824291', 'b1', '2026-11-28T12:00:00-06:00'),
    post('alice', 'p-w114824291', 'p1', '2026-11-28T12:00:00-06:00'),
    post('alice', 'p-w114824291', 'p1', '2026-11-28T12:00:00-06:00'), // retry duplicate
    { id: ulidAt(NOW), event: 'message', topic: '@alice/pedway_profile', message: '{"pedway":"profile","v":1}' },
  ];
  const { doc, count, dropped } = buildArchiveDoc({ envelopes, handle: 'alice', name: 'Alice' });
  assert.equal(count, 2);
  assert.equal(dropped, 0);
  assert.equal(doc.src, 'Alice’s Pedway archive');
  assert.deepEqual(doc.map.media.map(item => item.id), ['p1', 'p2']);
  assert.equal(doc.map.media[0].by.handle, 'alice');
  assert.equal(doc.map.media[0].from.topic, '@alice/pedway_p-w114824291');
  // The built archive normalizes cleanly as a Pedway map document.
  const normalized = type.normalize(doc);
  assert.equal(normalized.map.media.length, 2);
});

test('archiveItems caps at 200 items, keeping the newest and reporting dropped count', () => {
  const envelopes = Array.from({ length: 205 }, (_, i) => {
    const day = String(Math.floor(i / 24) + 1).padStart(2, '0');
    const hour = String(i % 24).padStart(2, '0');
    return post('alice', 'p-w114824291', `p${String(i).padStart(3, '0')}`, `2026-11-${day}T${hour}:00:00-06:00`);
  });
  const { items, dropped } = archiveItems(envelopes, 'alice');
  assert.equal(items.length, 200);
  assert.equal(dropped, 5);
  assert.equal(items[0].id, 'p005');
  assert.equal(items.at(-1).id, 'p204');
});
