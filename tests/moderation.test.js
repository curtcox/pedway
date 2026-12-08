import test from 'node:test';
import assert from 'node:assert/strict';
import { exportModeration, parseModeration, mergeModeration, moderationSummary } from '../src/moderation.js';

const ULID = n => `01JD5Z8W3V6X0M3K9Q2T4R7B${String(n).padStart(2, '0')}`;

test('moderation lists export and parse cleanly, dropping invalid entries', () => {
  const exported = exportModeration({
    mutes: ['alice', 'alice', 'BAD HANDLE!'],
    hidden: [ULID(1), 'not-a-ulid'],
    hiddenItems: ['m1', 'bad id!'],
    hiddenKinds: ['video', 'video', 'unknown'],
  });
  assert.deepEqual(exported, {
    pedway: 'moderation',
    v: 1,
    mutes: ['alice'],
    hidden: [ULID(1)],
    hiddenItems: ['m1'],
    hiddenKinds: ['video'],
  });
  assert.deepEqual(parseModeration(JSON.stringify(exported)), {
    mutes: ['alice'],
    hidden: [ULID(1)],
    hiddenItems: ['m1'],
    hiddenKinds: ['video'],
  });
});

test('parseModeration rejects invalid JSON, wrong version and oversized files', () => {
  assert.throws(() => parseModeration('{not json'), /valid JSON/);
  assert.throws(() => parseModeration(JSON.stringify({ pedway: 'other', v: 1 })), /not a Pedway moderation list/);
  assert.throws(() => parseModeration(JSON.stringify({ pedway: 'moderation', v: 2 })), /not a Pedway moderation list/);
  assert.throws(() => parseModeration('x'.repeat(300 * 1024)), /too large/);
});

test('mergeModeration merges or replaces lists and summarizes them in plain English', () => {
  const current = { mutes: ['alice'], hidden: [ULID(1)], hiddenItems: ['m1'], hiddenKinds: ['video'] };
  const incoming = { mutes: ['alice', 'bob'], hidden: [ULID(2)], hiddenItems: ['m2'], hiddenKinds: ['audio'] };
  const merged = mergeModeration(current, incoming, { mode: 'merge' });
  assert.deepEqual(merged, {
    mutes: ['alice', 'bob'],
    hidden: [ULID(1), ULID(2)],
    hiddenItems: ['m1', 'm2'],
    hiddenKinds: ['video', 'audio'],
  });
  const replaced = mergeModeration(current, incoming, { mode: 'replace' });
  assert.deepEqual(replaced, {
    mutes: ['alice', 'bob'],
    hidden: [ULID(2)],
    hiddenItems: ['m2'],
    hiddenKinds: ['audio'],
  });
  assert.equal(moderationSummary(merged), '2 muted people, 2 hidden posts, 2 hidden map items, 2 hidden media kinds');
  assert.equal(moderationSummary({ mutes: ['alice'] }), '1 muted person');
  assert.equal(moderationSummary({}), 'nothing');
});
