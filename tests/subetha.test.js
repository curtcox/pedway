import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLines, sinceOf, pollTopic, streamTopics } from '../src/subetha.js';

const ID1 = '01JD5Z8W3V6X0M3K9Q2T4R7B1C', ID2 = '01JD5Z8W3V6X0M3K9Q2T4R7B1D';
const TOPIC = '@alice/pedway_p-w114824291';
const line = (id, extra = {}) => JSON.stringify({ id, event: 'message', topic: TOPIC, message: '{}', ...extra }) + '\n';

test('NDJSON lines become envelopes, and junk is skipped', () => {
  assert.deepEqual(parseLines(`${line(ID1)}not json\n[1]\n\n${line(ID2)}`).map(value => value.id), [ID1, ID2]);
  assert.equal(sinceOf(ID1), ID1);
  assert.equal(sinceOf(null), 'all');
  assert.equal(sinceOf('../x'), 'all', 'only a message id goes into the address');
});

test('a poll asks SubEtha without credentials and says why a topic has nothing', async () => {
  const asked = [];
  const answer = status => async (url, options) => { asked.push([url, options]); return new Response(status === 200 ? line(ID1) : '{}', { status }); };
  const ok = await pollTopic(TOPIC, { since: ID2, fetch: answer(200) });
  assert.equal(ok.status, 'ok');
  assert.deepEqual(ok.envelopes.map(value => value.id), [ID1]);
  assert.equal(asked[0][0], `https://subetha.us/${TOPIC}/json?poll=1&since=${ID2}`);
  assert.equal(asked[0][1].credentials, 'omit');
  assert.equal(asked[0][1].referrerPolicy, 'no-referrer');
  assert.equal((await pollTopic(TOPIC, { fetch: answer(404) })).status, 'missing');
  assert.equal((await pollTopic(TOPIC, { fetch: answer(403) })).status, 'private');
  assert.equal((await pollTopic(TOPIC, { fetch: answer(500) })).status, 'error');
  assert.equal(asked.at(-1)[0].endsWith('since=all'), true);
  const offline = await pollTopic(TOPIC, { fetch: async () => { throw new TypeError('offline'); } });
  assert.deepEqual([offline.status, offline.message], ['error', 'Could not reach SubEtha.']);
});

test('a stream delivers messages as they arrive and resumes after the newest one when it drops', async () => {
  const controller = new AbortController(), asked = [], got = [], states = [];
  const chunks = [[line(ID1).slice(0, 20), line(ID1).slice(20) + JSON.stringify({ event: 'keepalive' }) + '\n'], [line(ID2)]];
  const fetch = async url => {
    asked.push(url);
    const parts = chunks.shift();
    if (!parts) { controller.abort(); throw new DOMException('aborted', 'AbortError'); }
    return new Response(new ReadableStream({ start(stream) { for (const part of parts) stream.enqueue(new TextEncoder().encode(part)); stream.close(); } }));
  };
  await streamTopics([TOPIC, '@bob/pedway_p-w114824291'], { fetch, signal: controller.signal, wait: async () => {},
    onEnvelope: envelope => got.push(envelope.id), onState: state => states.push(state) });
  assert.deepEqual(got, [ID1, ID2], 'a line split across chunks arrives whole; keepalives are not messages');
  assert.equal(asked[0], `https://subetha.us/${TOPIC},@bob/pedway_p-w114824291/json`);
  assert.equal(asked[1], `https://subetha.us/${TOPIC},@bob/pedway_p-w114824291/json?since=${ID1}`);
  assert.equal(asked[2], `https://subetha.us/${TOPIC},@bob/pedway_p-w114824291/json?since=${ID2}`);
  assert.deepEqual(states, ['live', 'waiting', 'live', 'waiting', 'closed']);
});
