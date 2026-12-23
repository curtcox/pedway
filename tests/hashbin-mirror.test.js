// Data history H4: HashBin mirror upload, 1 MiB chunking, alias update, renewal,
// and byte-for-byte identical staging from HashBin with data/store deleted.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCID } from '../src/kit.js';
import { validateManifest } from '../src/data-snapshot.js';
import { DATA_DIR, currentId, readSnapshot, writeSnapshot } from '../scripts/snapshots.mjs';
import { checkData } from '../scripts/check-data.mjs';
import { stage } from '../scripts/stage.mjs';
import { walk } from '../vendor/fragment-kit-v0.12.1/tools/lib.mjs';
import {
  splitParts, computeParts, fetchFileFromHashbin, fetchSnapshotFromHashbin,
  mirrorSnapshot, renewMirror, DEFAULT_ALIAS,
} from '../scripts/hashbin-mirror.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const current = await readSnapshot(DATA_DIR, await currentId());

/** In-memory HashBin API + 256t.us gateway stand-in matching HashBin's HTTP contract. */
function fakeHashbin({ costPerUpload = 2, expiresAt = '2027-06-01T00:00:00.000Z' } = {}) {
  const store = new Map();       // cid -> { bytes: Buffer, contentType, expiresAt }
  const aliases = new Map();     // alias -> cid
  const log = { uploads: 0, quotes: 0, heads: 0, gets: 0, aliases: [] };
  const apiBase = 'https://hashbin.example';
  const contentBase = 'https://256t.example';

  async function fetchImpl(url, init = {}) {
    const parsed = new URL(url);
    const method = (init.method ?? 'GET').toUpperCase();
    if (parsed.origin === contentBase) {
      const cid = parsed.pathname.slice(1);
      const entry = store.get(cid);
      if (method === 'HEAD') {
        log.heads++;
        if (!entry) return new Response(null, { status: 404 });
        return new Response(null, { status: 200, headers: entry.expiresAt ? { 'x-expires-at': entry.expiresAt } : {} });
      }
      log.gets++;
      if (!entry) return new Response('not found', { status: 404 });
      return new Response(entry.bytes, { status: 200, headers: { 'content-type': entry.contentType } });
    }
    if (parsed.origin === apiBase) {
      if (parsed.pathname === '/api/payments/calculate' && method === 'POST') {
        log.quotes++;
        return new Response(JSON.stringify({ cost_cents: costPerUpload }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (parsed.pathname === '/api/content' && method === 'POST') {
        if (init.headers?.authorization !== 'Bearer test-secret') return new Response('unauthorized', { status: 401 });
        const maxCost = Number(parsed.searchParams.get('max_cost_cents'));
        if (maxCost < costPerUpload) return new Response(JSON.stringify({ error: 'max_cost_exceeded' }), { status: 409 });
        const bytes = Buffer.from(init.body);
        const cid = await computeCID(bytes);
        const existed = store.has(cid);
        const exp = typeof expiresAt === 'function' ? expiresAt(cid) : expiresAt;
        store.set(cid, { bytes, contentType: init.headers?.['content-type'] ?? 'application/octet-stream', expiresAt: exp });
        log.uploads++;
        return new Response(JSON.stringify({ cid, cost_cents: costPerUpload, expires_at: exp }), { status: existed ? 200 : 201, headers: { 'content-type': 'application/json' } });
      }
      if (parsed.pathname.startsWith('/api/user/aliases/personal/') && method === 'PUT') {
        if (init.headers?.authorization !== 'Bearer test-secret') return new Response('unauthorized', { status: 401 });
        const name = decodeURIComponent(parsed.pathname.slice('/api/user/aliases/personal/'.length));
        const body = JSON.parse(init.body);
        aliases.set(name, body.cid);
        log.aliases.push({ name, cid: body.cid });
        return new Response(JSON.stringify({ alias: { name, cid: body.cid } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
    }
    return new Response('not found', { status: 404 });
  }
  return { store, aliases, log, apiBase, contentBase, fetchImpl };
}

test('validateManifest accepts valid HashBin cid, cids and metadata, and rejects bad ones', async () => {
  const cid1 = await computeCID(Buffer.from('part-1-' + 'a'.repeat(80)));
  const cid2 = await computeCID(Buffer.from('part-2-' + 'b'.repeat(80)));
  const valid = structuredClone(current.manifest);
  valid.files.pedway.cid = cid1;
  valid.raw = { big: { sha256: 'a'.repeat(64), bytes: 1500000, cids: [cid1, cid2] } };
  valid.hashbin = { alias: DEFAULT_ALIAS, retentionMonths: 3, mirroredAt: '2026-12-08T12:00:00Z' };
  assert.equal(validateManifest(valid).id, current.manifest.id);

  const badCid = structuredClone(valid);
  badCid.files.pedway.cid = 'not-a-cid';
  assert.throws(() => validateManifest(badCid), /invalid HashBin cid/);

  const both = structuredClone(valid);
  both.files.pedway.cids = [cid1];
  assert.throws(() => validateManifest(both), /cannot have both cid and cids/);

  const badAlias = structuredClone(valid);
  badAlias.hashbin.alias = 'BAD..ALIAS';
  assert.throws(() => validateManifest(badAlias), /bad hashbin alias/);
});

test('mirrorSnapshot uploads store files, splits >1 MiB raw files into cids parts, updates alias, and stages byte-for-byte with data/store deleted', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-h4-'));
  const outLocal = path.relative(root, await fs.mkdtemp(path.join(root, '.stage-h4-local-')));
  const outHashbin = path.relative(root, await fs.mkdtemp(path.join(root, '.stage-h4-remote-')));
  try {
    const dataDir = path.join(work, 'data');
    await writeSnapshot(dataDir, current.texts, { id: current.manifest.id, osmBase: current.manifest.osmBase, attribution: current.manifest.attribution });

    // Add a synthetic raw directory with a small reply and a >1 MiB reply (split at 256 KiB here to keep test fast).
    const rawDir = path.join(work, 'raw');
    await fs.mkdir(rawDir, { recursive: true });
    const smallRaw = Buffer.from(JSON.stringify({ elements: [{ id: 1 }] }));
    const bigRaw = Buffer.alloc(600 * 1024, 0x42);
    await fs.writeFile(path.join(rawDir, 'pedway.json'), smallRaw);
    await fs.writeFile(path.join(rawDir, 'water.json'), bigRaw);

    const hb = fakeHashbin({ costPerUpload: 2 });
    const partBytes = 256 * 1024; // 256 KiB parts to exercise multi-part on both buildings and raw water.json

    // Dry run quotes without uploading or modifying the manifest.
    const dry = await mirrorSnapshot({
      dataDir, id: current.manifest.id, rawPath: rawDir, partBytes, dryRun: true, maxCents: 1000,
      apiBase: hb.apiBase, contentBase: hb.contentBase, fetchImpl: hb.fetchImpl,
    });
    assert.equal(dry.dryRun, true);
    assert.equal(hb.log.uploads, 0);
    assert.ok(dry.spentCents > 0);

    // Real mirror upload.
    const mirrored = await mirrorSnapshot({
      dataDir, id: current.manifest.id, rawPath: rawDir, partBytes, maxCents: 1000,
      apiBase: hb.apiBase, contentBase: hb.contentBase, token: 'test-secret', fetchImpl: hb.fetchImpl,
    });
    assert.equal(mirrored.alias.alias, DEFAULT_ALIAS);
    assert.equal(hb.aliases.get(DEFAULT_ALIAS), mirrored.manifestCid);
    assert.ok(mirrored.manifest.files.buildings.cids.length > 1, 'large layer split into multiple parts');
    assert.ok(mirrored.manifest.files.cta.cid, 'small layer has single cid');
    assert.equal(mirrored.manifest.raw.water.cids.length, 3, '600 KiB raw split into three 256 KiB parts');
    assert.ok(mirrored.manifest.raw.pedway.cid, 'small raw reply has single cid');
    assert.deepEqual(await checkData(dataDir), [], 'mirrored dataDir still passes data:check');

    // Reassembling the multi-part raw file from HashBin reproduces exact bytes.
    const reassembled = await fetchFileFromHashbin(mirrored.manifest.raw.water, { contentBase: hb.contentBase, fetchImpl: hb.fetchImpl });
    assert.equal(Buffer.compare(reassembled, bigRaw), 0);

    // Second upload skips every already-present CID and costs 0¢.
    const uploadsBefore = hb.log.uploads;
    const second = await mirrorSnapshot({
      dataDir, id: current.manifest.id, rawPath: rawDir, partBytes, maxCents: 1000,
      apiBase: hb.apiBase, contentBase: hb.contentBase, token: 'test-secret', fetchImpl: hb.fetchImpl,
    });
    assert.equal(second.uploaded.length, 0, 'all layer and raw CIDs already exist');
    assert.equal(hb.log.uploads, uploadsBefore + 0, 'no redundant uploads');

    // 1. Stage normally from local dataDir (with data/store intact).
    await stage(outLocal, { dataDir, data: current.manifest.id });

    // 2. Delete data/store completely!
    await fs.rm(path.join(dataDir, 'store'), { recursive: true, force: true });
    await assert.rejects(stage(outHashbin, { dataDir, data: current.manifest.id }), /ENOENT/, 'normal stage fails without store');

    // 3. Stage with --from-hashbin: must rebuild the EXACT same site byte for byte!
    await stage(outHashbin, { dataDir, data: current.manifest.id, fromHashbin: true, contentBase: hb.contentBase, fetchImpl: hb.fetchImpl });

    const filesA = (await walk(path.join(root, outLocal))).sort();
    const filesB = (await walk(path.join(root, outHashbin))).sort();
    assert.deepEqual(filesB, filesA, 'staged file lists match identically');
    for (const rel of filesA) {
      const a = await fs.readFile(path.join(root, outLocal, rel));
      const b = await fs.readFile(path.join(root, outHashbin, rel));
      assert.equal(Buffer.compare(a, b), 0, `${rel} is byte-for-byte identical`);
    }

    // 4. Tampered bytes from HashBin are refused by CID verification.
    const ctaCid = mirrored.manifest.files.cta.cid;
    hb.store.get(ctaCid).bytes = Buffer.from(hb.store.get(ctaCid).bytes);
    hb.store.get(ctaCid).bytes[0] ^= 0xff;
    await assert.rejects(
      fetchSnapshotFromHashbin(dataDir, current.manifest.id, { contentBase: hb.contentBase, fetchImpl: hb.fetchImpl }),
      /does not match its CID/,
    );
  } finally {
    await fs.rm(work, { recursive: true, force: true });
    await fs.rm(path.join(root, outLocal), { recursive: true, force: true });
    await fs.rm(path.join(root, outHashbin), { recursive: true, force: true });
  }
});

test('renewMirror renews missing or expiring CIDs within maxCents and skips fresh ones', async () => {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-h4-renew-'));
  try {
    const dataDir = path.join(work, 'data');
    await writeSnapshot(dataDir, current.texts, { id: current.manifest.id });
    const now = Date.parse('2026-12-08T12:00:00Z');
    const soon = new Date(now + 10 * 86400e3).toISOString();
    const far = new Date(now + 80 * 86400e3).toISOString();

    const hb = fakeHashbin({ costPerUpload: 3, expiresAt: far });
    const mirrored = await mirrorSnapshot({
      dataDir, id: current.manifest.id, maxCents: 500,
      apiBase: hb.apiBase, contentBase: hb.contentBase, token: 'test-secret', fetchImpl: hb.fetchImpl,
    });

    // Nothing needs renewal when everything expires in 80 days (> 30 days threshold).
    const none = await renewMirror({
      dataDir, minDays: 30, maxCents: 500, now,
      apiBase: hb.apiBase, contentBase: hb.contentBase, token: 'test-secret', fetchImpl: hb.fetchImpl,
    });
    assert.equal(none.renewed.length, 0);
    assert.equal(none.kept.length, none.checked);

    // Expire one CID soon and delete another from the mock store.
    const pedwayCid = mirrored.manifest.files.pedway.cid;
    const ctaCid = mirrored.manifest.files.cta.cid;
    hb.store.get(pedwayCid).expiresAt = soon;
    hb.store.delete(ctaCid);

    // Budget cap of 4¢ allows only 1 renewal (3¢) and stops cleanly before the 2nd!
    const capped = await renewMirror({
      dataDir, minDays: 30, maxCents: 4, now,
      apiBase: hb.apiBase, contentBase: hb.contentBase, token: 'test-secret', fetchImpl: hb.fetchImpl,
    });
    assert.equal(capped.renewed.length, 1);
    assert.equal(capped.spentCents, 3);
    assert.equal(capped.budgetExhausted, true);

    // With a higher budget, the remaining CID is renewed too.
    const rest = await renewMirror({
      dataDir, minDays: 30, maxCents: 50, now,
      apiBase: hb.apiBase, contentBase: hb.contentBase, token: 'test-secret', fetchImpl: hb.fetchImpl,
    });
    assert.equal(rest.renewed.length, 1);
    assert.equal(rest.budgetExhausted, false);
    assert.ok(hb.store.has(ctaCid), 'missing CID restored on HashBin');
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
});

test('splitParts and computeParts handle small and large buffers cleanly', async () => {
  const small = Buffer.from('hello');
  assert.equal(splitParts(small, 10).length, 1);
  assert.ok((await computeParts(small, 10)).cid);
  const big = Buffer.alloc(25, 7);
  assert.equal(splitParts(big, 10).length, 3);
  assert.equal((await computeParts(big, 10)).cids.length, 3);
});
