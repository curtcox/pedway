import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchMediaFile, createMediaPublisher, MAX_SHOW_BYTES } from '../src/hashbin-media.js';
import { computeCID } from '../vendor/fragment-kit-v0.6.0/src/core/cid.js';
import { encode64 } from '../vendor/fragment-kit-v0.6.0/src/core/bytes.js';

const BYTES = new Uint8Array(1000).map((_, i) => i % 251);
const photo = async (bytes = BYTES) => ({ id: 'm1', kind: 'photo', at: 'dp3wq08p0', time: '2026-11-28T17:05:00-06:00',
  src: { cid: await computeCID(bytes), ext: 'jpg', type: 'image/jpeg', size: bytes.length } });
const served = (body, status = 200) => async (url, options) => { served.calls.push([url, options]); return new Response(body, { status }); };
served.calls = [];

test('a published file is fetched from 256t.us without credentials and checked against its CID', async () => {
  const item = await photo();
  served.calls = [];
  const blob = await fetchMediaFile(item, { fetch: served(BYTES) });
  assert.equal(blob.type, 'image/jpeg');
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), BYTES);
  const [[url, options]] = served.calls;
  assert.equal(url, `https://256t.us/${item.src.cid}.jpg`);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
});

test('a file that is not the one the map names, missing or unreachable, is refused with a reason', async () => {
  const item = await photo();
  const changed = BYTES.slice(); changed[10] ^= 1;
  await assert.rejects(fetchMediaFile(item, { fetch: served(changed) }), /does not match the one this map names/);
  await assert.rejects(fetchMediaFile(item, { fetch: served(new Uint8Array(2000)) }), /does not match the one this map names/, 'too long');
  await assert.rejects(fetchMediaFile(item, { fetch: served('gone', 404) }), /does not have this file/);
  await assert.rejects(fetchMediaFile(item, { fetch: served('', 500) }), /HTTP 500/);
  await assert.rejects(fetchMediaFile(item, { fetch: async () => { throw new TypeError('Failed to fetch'); } }), /Could not reach HashBin/);
  const abort = Object.assign(new Error('stopped'), { name: 'AbortError' });
  await assert.rejects(fetchMediaFile(item, { fetch: async () => { throw abort; } }), error => error === abort, 'an abort passes through');
});

test('a tiny file comes from its CID alone, and a huge one is not fetched to show here', async () => {
  const tiny = await photo(Uint8Array.from([1, 2, 3]));
  const blob = await fetchMediaFile(tiny, { fetch: () => assert.fail('no fetch') });
  assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [1, 2, 3]);
  const size = MAX_SHOW_BYTES + 1, prefix = new Uint8Array(6);
  for (let i = 5, n = size; i >= 0; i--, n = Math.floor(n / 256)) prefix[i] = n % 256;
  const huge = { ...tiny, src: { ...tiny.src, cid: encode64(prefix) + 'A'.repeat(86) } };
  await assert.rejects(fetchMediaFile(huge, { fetch: () => assert.fail('no fetch') }), /too large to show here/);
});

function fakes({ publish, callback } = {}) {
  const calls = { publish: [], marked: [] };
  const client = {
    publish(blob, options) { calls.publish.push([blob, options]); return publish(blob, options); },
    handlePublishCallback: async ({ hash }) => callback(hash),
  };
  const hashbin = { init: async () => client };
  const store = Promise.resolve({ markPublished: async cid => { calls.marked.push(cid); } });
  return { calls, hashbin, store };
}

test('publishing sends the file to HashBin under its name and type, and notes it once the CID matches', async () => {
  const item = await photo();
  const blob = new Blob([BYTES], { type: 'image/jpeg' });
  const { calls, hashbin, store } = fakes({ publish: async () => ({ cid: item.src.cid }) });
  const publisher = createMediaPublisher({ hashbin, store, enabled: true });
  assert.equal(publisher.ready, false);
  await assert.rejects(publisher.publish(item, blob, {}), /still loading/);
  await publisher.prepare();
  assert.equal(publisher.ready, true);
  assert.deepEqual(await publisher.publish(item, blob, { src: 'Map' }), { cid: item.src.cid });
  const [[sent, options]] = calls.publish;
  assert.equal(sent, blob);
  assert.deepEqual(options, { contentType: 'image/jpeg', fileName: 'm1.jpg', clientState: { kind: 'media', cid: item.src.cid, snapshot: { src: 'Map' } } });
  assert.deepEqual(calls.marked, [item.src.cid]);
});

test('a cancelled, mismatched or redirected publish is not noted as published', async () => {
  const item = await photo();
  const blob = new Blob([BYTES], { type: 'image/jpeg' });
  for (const [answer, expected] of [
    [() => Promise.reject(new Error('access_denied')), /cancelled on HashBin/],
    [() => Promise.reject(new Error('Publish window closed.')), /window was closed/],
    [async () => ({ cid: (await photo(Uint8Array.from([9]))).src.cid }), /saved something other than this file/],
  ]) {
    const { calls, hashbin, store } = fakes({ publish: answer });
    const publisher = createMediaPublisher({ hashbin, store, enabled: true });
    await publisher.prepare();
    await assert.rejects(publisher.publish(item, blob, {}), expected);
    assert.deepEqual(calls.marked, []);
  }
  const { calls, hashbin, store } = fakes({ publish: async () => ({ redirected: true, state: 'x' }) });
  const publisher = createMediaPublisher({ hashbin, store, enabled: true });
  await publisher.prepare();
  assert.deepEqual(await publisher.publish(item, blob, {}), { redirected: true });
  assert.deepEqual(calls.marked, []);
  await assert.rejects(publisher.publish(item, new Blob([BYTES.slice(1)]), {}), /not the file this map names/);
  assert.equal(calls.publish.length, 1, 'a copy of the wrong size never reaches HashBin');
});

test('without a client ID nothing is loaded', async () => {
  const { hashbin, store } = fakes();
  hashbin.init = () => assert.fail('the SDK is not loaded');
  const publisher = createMediaPublisher({ hashbin, store, enabled: false });
  assert.equal(publisher.enabled, false);
  await assert.rejects(publisher.prepare(), /not set up/);
});

test('HashBin’s answer by redirect brings back the map, and notes the file only when it matches', async () => {
  const item = await photo();
  const snapshot = { src: 'Map' };
  let answer;
  const { calls, hashbin, store } = fakes({ callback: async () => answer() });
  const publisher = createMediaPublisher({ hashbin, store, enabled: true });
  answer = async () => ({ cid: item.src.cid, clientState: { kind: 'media', cid: item.src.cid, snapshot } });
  assert.deepEqual(await publisher.callback('#hashbin_publish=s&cid=x'), { cid: item.src.cid, snapshot });
  assert.deepEqual(calls.marked, [item.src.cid]);

  answer = async () => { throw Object.assign(new Error('access_denied'), { clientState: { kind: 'media', cid: item.src.cid, snapshot } }); };
  assert.deepEqual(await publisher.callback('#hashbin_publish=s&error=access_denied'), { error: 'The file was not published: it was cancelled on HashBin.', snapshot });
  answer = async () => ({ cid: 'other', clientState: { kind: 'media', cid: item.src.cid, snapshot } });
  assert.match((await publisher.callback('#x')).error, /saved something other than this file/);
  assert.equal((await publisher.callback('#x')).snapshot, snapshot);
  answer = async () => ({ cid: item.src.cid, clientState: { kind: 'map', snapshot } });
  assert.deepEqual(await publisher.callback('#hashbin_publish=s&cid=x'), { kind: 'map', cid: item.src.cid, snapshot });
  answer = async () => ({ cid: item.src.cid, clientState: { snapshot } });
  assert.deepEqual(await publisher.callback('#x'), { error: 'Saving maps to HashBin is not set up for Pedway Tools yet.', snapshot: null });
  answer = async () => { throw new Error('Publish transaction not found.'); };
  assert.deepEqual(await publisher.callback('#x'), { error: 'This page has no record of that HashBin save. Publish the file again from its popup.', snapshot: null });
  assert.deepEqual(calls.marked, [item.src.cid]);
});

test('without a client ID, files up to 1 MiB and raw archives publish through DBA HashBin', async () => {
  const item = await photo();
  const blob = new Blob([BYTES], { type: 'image/jpeg' });
  const marked = [], published = [];
  const store = Promise.resolve({ markPublished: async cid => { marked.push(cid); } });
  const services = {
    available: true, connected: false,
    hashbin: { limit: 1024 * 1024 },
    async reconnect() { this.connected = true; return true; },
    async connect() { this.connected = true; return true; },
    async publishBlob(data, opts) {
      const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
      const cid = await computeCID(bytes);
      published.push({ size: bytes.length, contentType: opts.contentType, cid });
      return { cid, size: bytes.length };
    },
  };
  const publisher = createMediaPublisher({ hashbin: { init: () => assert.fail('no popup SDK') }, store, enabled: false, services });
  assert.equal(publisher.enabled, true);
  assert.equal(publisher.popupEnabled, false);
  assert.equal(publisher.dbaEnabled, true);
  assert.equal(publisher.canPublish(BYTES.length), true);
  assert.equal(publisher.canPublish(2 * 1024 * 1024), false);
  assert.deepEqual(await publisher.publish(item, blob, {}), { cid: item.src.cid });
  assert.deepEqual(marked, [item.src.cid]);
  const raw = await publisher.publishRaw('{"archive":true}', { contentType: 'application/json' });
  assert.equal(raw.cid, await computeCID(new TextEncoder().encode('{"archive":true}')));
  assert.equal(published.length, 2);
});
