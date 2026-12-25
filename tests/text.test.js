import test from 'node:test';
import assert from 'node:assert/strict';
import { counted, usd } from '../src/text.js';
import { chicagoText } from '../src/chicago-time.js';
import { limitMessage, normalizeMap, LIMITS } from '../src/doc.js';

test('counts and prices read well', () => {
  assert.deepEqual([0, 1, 2].map(n => counted(n, 'post')), ['0 posts', '1 post', '2 posts']);
  assert.deepEqual([1, 2].map(n => counted(n, 'person', 'people')), ['1 person', '2 people']);
  assert.equal(usd(0.00125), '$0.0013');
});

test('times are said in Chicago’s, wherever the reader is', () => {
  assert.equal(chicagoText('2026-12-12T02:30:00Z', { month: 'short', day: 'numeric' }), 'Dec 11');
});

test('a map that is full says so the same way when it is read and when something is added', () => {
  assert.equal(limitMessage('media'), `A map can have at most ${LIMITS.media} media items.`);
  for (const key of ['pins', 'media', 'events']) {
    assert.throws(() => normalizeMap({ [key]: Array(LIMITS[key] + 1).fill({}) }), { message: limitMessage(key) });
  }
});
