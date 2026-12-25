import test from 'node:test';
import assert from 'node:assert/strict';
import { createOutbox, failureText, isProfile } from '../src/outbox.js';
import { encodePost } from '../src/channels.js';
import { typedWord } from '../src/word-suggestions.js';

const TOPIC = '@me/pedway_g-dp3wq08';
const item = id => ({ id, kind: 'text', at: 'dp3wq08p0', time: '2026-12-24T12:00:00-06:00', text: 'Found a glove' });
const entry = id => ({ id, topic: TOPIC, handle: 'me', item: item(id), body: { topic: TOPIC, ...encodePost(item(id)) } });
const failing = code => async () => { throw Object.assign(new Error(`no: ${code}`), { code }); };
/** The channel store's outbox, in memory. */
function fakeStore(fields = {}) {
  const rows = new Map();
  let clock = 0;
  return { rows, outbox: async () => [...rows.values()], queue: async value => { rows.set(value.id, { ...value, created: ++clock, state: 'waiting' }); },
    update: async (id, change) => { rows.set(id, { ...rows.get(id), ...change }); }, unqueue: async id => { rows.delete(id); }, ...fields };
}
const nothing = async () => ({ status: 'ok', envelopes: [] });

test('the outbox sends oldest first, each entry once, and reports what waits', async () => {
  const sent = [], counts = [];
  const outbox = createOutbox({ store: Promise.resolve(fakeStore()), read: nothing, publish: async (topic, body) => ({ id: `id-${JSON.parse(body.message).id}` }), onChange: count => counts.push(count.waiting) });
  await outbox.queue(entry('a')); await outbox.queue(entry('b'));
  assert.deepEqual(outbox.summary(), { waiting: 2, failed: 0 });
  await Promise.all([1, 2].map(() => outbox.flush({ onSent: (one, envelope) => sent.push([one.id, envelope.id, envelope.topic]) })));
  assert.deepEqual(sent, [['a', 'id-a', TOPIC], ['b', 'id-b', TOPIC]], 'two flushes at once are one');
  assert.deepEqual(outbox.summary(), { waiting: 0, failed: 0 });
  assert.equal(counts.at(-1), 0);
});

test('a refused post is kept as failed and the next is sent; a lost connection stops the rest', async () => {
  const store = fakeStore();
  let codes = ['too_large', null];
  const publish = async () => { const code = codes.shift(); if (code) throw Object.assign(new Error('no'), { code }); return { id: 'x' }; };
  const outbox = createOutbox({ store: Promise.resolve(store), read: nothing, publish });
  await outbox.queue(entry('a')); await outbox.queue(entry('b'));
  const events = [];
  const hooks = { onSent: one => events.push(`sent ${one.id}`), onFailed: one => events.push(`failed ${one.id}`), onStopped: (one, error, outcome) => events.push(`${outcome} ${one.id}`) };
  await outbox.flush(hooks);
  assert.deepEqual(events, ['failed a', 'sent b']);
  assert.deepEqual(outbox.summary(), { waiting: 0, failed: 1 });
  assert.equal(outbox.entries[0].error, 'This post is too long for a channel.');
  events.length = 0; codes = ['network_error', null];
  await outbox.queue(entry('c')); await outbox.queue(entry('d'));
  await outbox.flush(hooks);
  assert.deepEqual(events, ['retry c']);
  assert.deepEqual(outbox.summary(), { waiting: 2, failed: 1 });
});

test('a post whose answer was lost is looked for before it is sent again', async () => {
  let published = 0;
  const publish = async () => { published++; return failing('network_error')(); };
  const envelope = { id: '01KCZ0000000000000000000AB', time: 1798135200, event: 'message', topic: TOPIC, ...encodePost(item('a')) };
  const outbox = createOutbox({ store: Promise.resolve(fakeStore()), publish, read: async () => ({ status: 'ok', envelopes: [envelope] }) });
  await outbox.queue(entry('a'));
  await outbox.flush();
  assert.equal(outbox.entries[0].attempted, true);
  const sent = [];
  await outbox.flush({ onSent: (one, found) => sent.push(found.id) });
  assert.equal(published, 1);
  assert.deepEqual(sent, ['01KCZ0000000000000000000AB']);
});

test('a post waits in memory when this browser cannot store it', async () => {
  for (const store of [Promise.resolve(null), Promise.reject(new Error('blocked')), Promise.resolve(fakeStore({ queue: failing('QuotaExceededError') }))]) {
    const outbox = createOutbox({ store, read: nothing, publish: async () => ({ id: 'x' }) });
    await outbox.queue(entry('a'));
    assert.deepEqual(outbox.summary(), { waiting: 1, failed: 0 });
    if (await store.then(value => value !== null, () => false)) {
      const sent = [];
      await outbox.flush({ onSent: one => sent.push(one.id) });
      assert.deepEqual(sent, ['a']);
    }
    await outbox.remove('a');
    assert.equal(outbox.entries.length, 0);
  }
});

test('a profile waits here without counting as a post', async () => {
  const outbox = createOutbox({ store: Promise.resolve(null), read: nothing });
  await outbox.queue({ id: 'profile-1', kind: 'profile', topic: '@me/pedway_profile', handle: 'me', body: {} });
  assert.deepEqual(outbox.summary(), { waiting: 0, failed: 0 });
  assert.ok(isProfile(outbox.profile));
  await outbox.flush();
  assert.ok(outbox.profile, 'nothing is sent where posting is unavailable');
});

test('failures are explained by code, then by their own message', () => {
  assert.match(failureText({ code: 'budget', message: 'x' }), /spending cap/);
  assert.equal(failureText(new Error('Odd')), 'Odd');
  assert.equal(failureText(null), 'Something went wrong.');
});

test('a # or @ word is completed where the caret ends it', () => {
  assert.deepEqual(typedWord('See #pian'), { sigil: '#', query: 'pian', start: 4 });
  assert.deepEqual(typedWord('(@al and more', 4), { sigil: '@', query: 'al', start: 1 });
  assert.deepEqual(typedWord('#'), { sigil: '#', query: '', start: 0 });
  assert.equal(typedWord('me@example'), null);
  assert.equal(typedWord('See #piano now'), null);
});
