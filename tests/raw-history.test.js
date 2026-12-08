// Data history H3: raw Overpass inputs, Release archives and hash-verified rebuilds.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { validateManifest } from '../src/data-snapshot.js';
import { DATA_DIR, currentId, readSnapshot, writeSnapshot, describeRaw } from '../scripts/snapshots.mjs';
import { buildFromRaw, rebuildFromRaw, downloadReleaseRaw, groupsInRaw } from '../scripts/build-data.mjs';
import { packDataArchive, packRawArchive, unpackRawArchive } from '../scripts/pack-release.mjs';

const current = await readSnapshot(DATA_DIR, await currentId());

// Minimal synthetic Overpass replies in the Loop for deterministic round-trip testing.
const RAW_REPLIES = {
  pedway: JSON.stringify({
    osm3s: { timestamp_osm_base: '2099-05-01T08:00:00Z' },
    elements: [
      {
        type: 'way', id: 1001, nodes: [2001, 2002],
        tags: { name: 'Chicago Pedway', highway: 'corridor', level: '-1', wheelchair: 'yes' },
        geometry: [{ lat: 41.8837, lon: -87.6278 }, { lat: 41.8842, lon: -87.6278 }],
      },
      { type: 'node', id: 2001, lat: 41.8837, lon: -87.6278, tags: { entrance: 'yes', name: 'Block 37' } },
      { type: 'node', id: 2002, lat: 41.8842, lon: -87.6278, tags: { highway: 'elevator', wheelchair: 'yes' } },
    ],
  }),
  cta: JSON.stringify({
    osm3s: { timestamp_osm_base: '2099-05-01T07:55:00Z' },
    elements: [
      { type: 'node', id: 3001, lat: 41.8838, lon: -87.6277, tags: { railway: 'station', name: 'Lake', wheelchair: 'yes' } },
      { type: 'relation', id: 4001, tags: { route: 'subway', name: 'CTA Red Line', ref: 'Red' } },
      { type: 'relation', id: 4001, members: [{ type: 'node', ref: 3002 }] },
      { type: 'node', id: 3002, lat: 41.8838, lon: -87.6277 },
    ],
  }),
  metra: JSON.stringify({
    osm3s: { timestamp_osm_base: '2099-05-01T08:05:00Z' },
    elements: [
      { type: 'node', id: 5001, lat: 41.8841, lon: -87.6242, tags: { railway: 'station', name: 'Millennium Station' } },
      { type: 'relation', id: 6001, tags: { route: 'train', name: 'Metra Electric', ref: 'ME' } },
      { type: 'relation', id: 6001, members: [{ type: 'node', ref: 5002 }] },
      { type: 'node', id: 5002, lat: 41.8841, lon: -87.6242 },
    ],
  }),
  poi: JSON.stringify({
    osm3s: { timestamp_osm_base: '2099-05-01T08:10:00Z' },
    elements: [
      { type: 'node', id: 7001, lat: 41.8838, lon: -87.6277, tags: { amenity: 'cafe', name: 'Pedway Coffee', level: '-1' } },
      { type: 'node', id: 7002, lat: 41.8840, lon: -87.6276, tags: { amenity: 'toilets' } },
    ],
  }),
};

test('validateManifest accepts valid raw input hashes and rejects bad ones', async () => {
  const raw = await describeRaw(RAW_REPLIES);
  const valid = { ...structuredClone(current.manifest), raw };
  assert.deepEqual(validateManifest(valid).raw, raw);

  assert.throws(() => validateManifest({ ...structuredClone(current.manifest), raw: [] }), /raw must be an object/);
  assert.throws(() => validateManifest({ ...structuredClone(current.manifest), raw: { '../bad': raw.poi } }), /bad raw file name/);
  assert.throws(() => validateManifest({ ...structuredClone(current.manifest), raw: { poi: { sha256: 'not-hex', bytes: 10 } } }), /needs a sha256/);
  assert.throws(() => validateManifest({ ...structuredClone(current.manifest), raw: { poi: { sha256: raw.poi.sha256, bytes: -1 } } }), /needs a bytes count/);
});

test('raw replies pack into Release archives and rebuild with matching manifest hashes', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-h3-'));
  try {
    const dataDir = path.join(dir, 'data');
    const rawDir = path.join(dir, 'raw');
    const releaseDir = path.join(dir, 'release');
    // Seed with the current snapshot so base layers stay from previous when rebuilding core,poi.
    await writeSnapshot(dataDir, current.texts, { id: current.manifest.id });

    // Build core+poi from raw replies, saving raw files and recording their SHA-256 in the manifest.
    assert.deepEqual(groupsInRaw(Object.keys(RAW_REPLIES)), ['core', 'poi']);
    const { texts, osmBase } = buildFromRaw(RAW_REPLIES, { groups: ['core', 'poi'], keptTexts: current.texts });
    assert.equal(osmBase, '2099-05-01T07:55:00Z', 'picks oldest timestamp_osm_base');
    const raw = await describeRaw(RAW_REPLIES);
    const snapshot = await writeSnapshot(dataDir, texts, { id: '2099-05-01', osmBase, raw });
    assert.equal(snapshot.id, '2099-05-01');
    assert.deepEqual(snapshot.raw, raw);

    await fs.mkdir(rawDir, { recursive: true });
    for (const [name, text] of Object.entries(RAW_REPLIES)) await fs.writeFile(path.join(rawDir, `${name}.json`), text);

    // Pack data-<id>.tar.gz and raw-<id>.tar.gz.
    const dataArchive = path.join(releaseDir, 'data-2099-05-01.tar.gz');
    const rawArchive = path.join(releaseDir, 'raw-2099-05-01.tar.gz');
    await packDataArchive(dataDir, '2099-05-01', dataArchive);
    await packRawArchive(dataDir, '2099-05-01', rawDir, rawArchive);

    const dataEntries = execFileSync('tar', ['-tzf', dataArchive], { encoding: 'utf8' });
    assert.match(dataEntries, /current\.json/);
    assert.match(dataEntries, /snapshots\/2099-05-01\.json/);
    assert.match(dataEntries, /store\/pedway\//);

    // Download via releaseUrl stand-in and rebuild from raw-<id>.tar.gz: hashes must match byte for byte.
    const rawBytes = await fs.readFile(rawArchive);
    const downloaded = await downloadReleaseRaw('2099-05-01', path.join(dir, 'dl'), {
      releaseUrl: 'https://example.test/releases/download/data-2099-05-01/raw-2099-05-01.tar.gz',
      fetchImpl: async () => new Response(rawBytes, { status: 200 }),
    });
    const rebuilt = await rebuildFromRaw({ rawPath: downloaded, snapshotId: '2099-05-01', dataDir });
    assert.equal(rebuilt.matched, true);
    assert.deepEqual(rebuilt.diffs, []);
    assert.equal(rebuilt.osmBase, '2099-05-01T07:55:00Z');
    for (const [layer, entry] of Object.entries(snapshot.files)) {
      assert.equal(rebuilt.files[layer].sha256, entry.sha256, `${layer} hash matches`);
    }

    // Materialize into an output folder and verify it is a valid snapshot.
    const outDir = path.join(dir, 'rebuilt-out');
    await rebuildFromRaw({ rawPath: rawArchive, snapshotId: '2099-05-01', dataDir, out: outDir });
    const outSnap = await readSnapshot(outDir, '2099-05-01');
    assert.equal(outSnap.manifest.files.pedway.sha256, snapshot.files.pedway.sha256);

    // Tampered raw file is rejected both when packing and when rebuilding.
    await fs.writeFile(path.join(rawDir, 'poi.json'), RAW_REPLIES.poi + ' ');
    await assert.rejects(packRawArchive(dataDir, '2099-05-01', rawDir, path.join(releaseDir, 'bad.tar.gz')), /does not match/);
    await assert.rejects(rebuildFromRaw({ rawPath: rawDir, snapshotId: '2099-05-01', dataDir }), /does not match/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('unpackRawArchive refuses archives with path traversal or unexpected entries', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-tar-'));
  try {
    const evilSrc = path.join(dir, 'src');
    await fs.mkdir(path.join(evilSrc, 'sub'), { recursive: true });
    await fs.writeFile(path.join(evilSrc, 'sub/poi.json'), '{}');
    const archive = path.join(dir, 'evil.tar.gz');
    execFileSync('tar', ['-czf', archive, '-C', evilSrc, 'sub/poi.json']);
    await assert.rejects(unpackRawArchive(archive, path.join(dir, 'out')), /unexpected archive entry/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
