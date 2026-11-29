import test from 'node:test';
import assert from 'node:assert/strict';
import { sendOutcome, pruneKeys, LIMITS } from '../src/channel-store.js';

test('a post that SubEtha took leaves the outbox; one it refuses for good is marked; anything else waits', () => {
  assert.equal(sendOutcome({ status: 200 }), 'sent');
  for (const status of [0, 402, 408, 429, 500, 503]) assert.equal(sendOutcome({ status }), 'retry', String(status));
  assert.equal(sendOutcome({ status: 401 }), 'connect');
  for (const status of [400, 403, 404, 409, 413, 422]) assert.equal(sendOutcome({ status }), 'failed', String(status));
  // Frame errors: offline or a stalled gate waits; a lost or refused credential needs a click.
  for (const error of ['network_error', 'gate_timeout', 'aborted', 'storage_unavailable']) assert.equal(sendOutcome({ error }), 'retry', error);
  for (const error of ['not_connected', 'revoked', 'enrollment_expired', 'consent_declined']) assert.equal(sendOutcome({ error }), 'connect', error);
});

test('kept posts are dropped after 30 days or past the size cap, oldest first; files go least recently used first', () => {
  const now = Date.parse('2026-11-29T12:00:00Z'), day = 86400e3;
  const posts = [{ key: 'old', time: now - 31 * day, bytes: 10 }, { key: 'a', time: now - day, bytes: 600 }, { key: 'b', time: now - 2 * day, bytes: 300 }, { key: 'c', time: now - 3 * day, bytes: 200 }];
  assert.deepEqual(pruneKeys(posts, { now, maxAge: LIMITS.postAge, maxBytes: 1000 }).sort(), ['c', 'old'], 'a and b fit in 1,000 bytes; c does not; old is too old');
  assert.deepEqual(pruneKeys(posts, { now, maxAge: LIMITS.postAge }), ['old']);
  assert.deepEqual(pruneKeys(posts, { now, maxAge: Infinity, maxBytes: 10 }).sort(), ['a', 'b', 'c'], 'the newest that fit are kept, even past a larger one');
  assert.deepEqual(pruneKeys([], { now }), []);
  assert.equal(LIMITS.postAge, 30 * day);
});
