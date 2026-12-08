#!/usr/bin/env node
// Data history H4: HashBin mirror for snapshots, manifests and raw Overpass parts.
// HashBin is always a mirror, never the only copy (docs/data-history.md).
//
//   node scripts/hashbin-mirror.mjs upload [--data <id>] [--raw <dir-or-tar.gz>] [--alias pedway-data] [--months 3] [--max-cents 500] [--dry-run]
//   node scripts/hashbin-mirror.mjs renew [--months 3] [--min-days 30] [--max-cents 500] [--dry-run] [--force]
//
// Credentials come from HASHBIN_TOKEN (never printed or logged).
// Optional overrides: HASHBIN_API_BASE (default https://hashbin.org), HASHBIN_CONTENT_BASE (default https://256t.us).
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeCID, verify, isCID, cidLength, decode64 } from '../src/kit.js';
import { sha256Hex, validateManifest, snapshotPath } from '../src/data-snapshot.js';
import { DATA_DIR, currentId, listSnapshots, readManifest } from './snapshots.mjs';
import { unpackRawArchive } from './pack-release.mjs';

export const DEFAULT_API_BASE = 'https://hashbin.org';
export const DEFAULT_CONTENT_BASE = 'https://256t.us';
export const DEFAULT_ALIAS = 'pedway-data';
export const DEFAULT_RETENTION_MONTHS = 3;
export const PART_BYTES = 1024 * 1024; // 1 MiB, HashBin's default maxUploadBytes

const trimSlash = url => url.replace(/\/+$/, '');
const writeJson = (file, value) => fs.writeFile(file, JSON.stringify(value, null, 2) + '\n');

/** Splits bytes into chunks of at most partBytes (always at least one chunk for empty input). */
export function splitParts(bytes, partBytes = PART_BYTES) {
  const buf = bytes instanceof Uint8Array ? bytes : Buffer.from(bytes);
  if (buf.length <= partBytes) return [buf];
  const parts = [];
  for (let offset = 0; offset < buf.length; offset += partBytes) {
    parts.push(buf.subarray(offset, Math.min(buf.length, offset + partBytes)));
  }
  return parts;
}

/** Computes { cid } for single-part data (<= partBytes) or { cids: [...] } for multi-part data. */
export async function computeParts(bytes, partBytes = PART_BYTES) {
  const parts = splitParts(bytes, partBytes);
  if (parts.length === 1) return { cid: await computeCID(parts[0]) };
  const cids = [];
  for (const part of parts) cids.push(await computeCID(part));
  return { cids };
}

/** Fetches one 256t CID from contentBase (or decodes inline <= 64 B) and verifies its CID. */
export async function fetchCidBytes(cid, { contentBase = DEFAULT_CONTENT_BASE, fetchImpl = fetch } = {}) {
  if (!isCID(cid)) throw new Error(`Invalid HashBin CID: ${cid}`);
  const expectedLength = cidLength(cid);
  if (expectedLength <= 64) {
    const inline = decode64(cid.slice(8), 64);
    await verify(cid, inline);
    return Buffer.from(inline);
  }
  const url = `${trimSlash(contentBase)}/${cid}`;
  const response = await fetchImpl(url, { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow' });
  if (response.status === 404) throw new Error(`HashBin does not have CID ${cid} (expired or not mirrored).`);
  if (!response.ok) throw new Error(`HashBin gateway ${url} answered HTTP ${response.status}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length !== expectedLength) throw new Error(`HashBin CID ${cid}: expected ${expectedLength} bytes, got ${bytes.length}.`);
  await verify(cid, bytes);
  return Buffer.from(bytes);
}

/** Fetches a single-part (cid) or multi-part (cids) file from HashBin and checks SHA-256 and size. */
export async function fetchFileFromHashbin(entry, { contentBase = DEFAULT_CONTENT_BASE, fetchImpl = fetch, label = 'file' } = {}) {
  const cids = entry.cids ? entry.cids : entry.cid ? [entry.cid] : null;
  if (!cids) throw new Error(`${label}: manifest has no HashBin cid or cids.`);
  const chunks = [];
  for (const cid of cids) chunks.push(await fetchCidBytes(cid, { contentBase, fetchImpl }));
  const bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
  if (entry.bytes !== undefined && bytes.length !== entry.bytes) {
    throw new Error(`${label}: expected ${entry.bytes} bytes from HashBin, got ${bytes.length}.`);
  }
  if (entry.sha256 && await sha256Hex(bytes) !== entry.sha256) {
    throw new Error(`${label}: HashBin content does not match manifest sha256.`);
  }
  return bytes;
}

/**
 * Reads a snapshot from local store when present, falling back to HashBin CIDs recorded in
 * the manifest for any missing store file. Every file is verified against its CID and SHA-256.
 */
export async function fetchSnapshotFromHashbin(dataDir, id, {
  contentBase = process.env.HASHBIN_CONTENT_BASE || DEFAULT_CONTENT_BASE,
  fetchImpl = fetch,
  readLocal = true,
} = {}) {
  const manifest = await readManifest(dataDir, id);
  const texts = {};
  const fetchedFromHashbin = [];
  for (const [layer, file] of Object.entries(manifest.files)) {
    let bytes = null;
    if (readLocal) {
      try {
        const local = await fs.readFile(path.join(dataDir, file.path));
        if (await sha256Hex(local) === file.sha256) bytes = local;
      } catch { /* missing locally: fetch from HashBin */ }
    }
    if (!bytes) {
      bytes = await fetchFileFromHashbin(file, { contentBase, fetchImpl, label: `Snapshot ${id} ${layer}` });
      fetchedFromHashbin.push(layer);
    }
    texts[layer] = bytes.toString('utf8');
  }
  return { manifest, texts, fetchedFromHashbin };
}

/** Checks whether a CID is currently present on HashBin and extracts its expiry header if sent. */
async function probeCid(cid, { contentBase = DEFAULT_CONTENT_BASE, fetchImpl = fetch } = {}) {
  if (cidLength(cid) <= 64) return { exists: true, inline: true, expiresAt: null };
  const response = await fetchImpl(`${trimSlash(contentBase)}/${cid}`, { method: 'HEAD', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (response.status === 404) return { exists: false, inline: false, expiresAt: null };
  if (!response.ok) throw new Error(`HashBin HEAD ${cid} failed (HTTP ${response.status}).`);
  const rawExp = response.headers.get('x-expires-at') ?? response.headers.get('expires') ?? null;
  const parsed = rawExp && Number.isFinite(Date.parse(rawExp)) ? new Date(Date.parse(rawExp)).toISOString() : null;
  return { exists: true, inline: false, expiresAt: parsed };
}

/** Quotes the price in cents for storing sizeBytes for retentionMonths on HashBin. */
export async function quoteUpload(sizeBytes, retentionMonths, { apiBase = DEFAULT_API_BASE, fetchImpl = fetch } = {}) {
  if (sizeBytes <= 64) return 0;
  const response = await fetchImpl(`${trimSlash(apiBase)}/api/payments/calculate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ size_bytes: sizeBytes, retention_months: retentionMonths }),
  });
  if (!response.ok) throw new Error(`HashBin price quote failed (HTTP ${response.status}).`);
  const json = await response.json();
  if (!Number.isSafeInteger(json?.cost_cents) || json.cost_cents < 0) throw new Error('HashBin returned an invalid price quote.');
  return json.cost_cents;
}

/** Uploads one chunk (<= PART_BYTES) to HashBin within a spending budget, verifying the returned CID. */
export async function uploadChunk(bytes, {
  apiBase = DEFAULT_API_BASE,
  contentBase = DEFAULT_CONTENT_BASE,
  token = null,
  contentType = 'application/octet-stream',
  retentionMonths = DEFAULT_RETENTION_MONTHS,
  budget = { maxCents: 500, spentCents: 0 },
  dryRun = false,
  skipExisting = true,
  fetchImpl = fetch,
} = {}) {
  const data = bytes instanceof Uint8Array ? bytes : Buffer.from(bytes);
  if (data.length > PART_BYTES) throw new Error(`Chunk exceeds ${PART_BYTES} bytes; split before uploading.`);
  const cid = await computeCID(data);
  if (data.length <= 64) return { cid, costCents: 0, uploaded: false, inline: true, expiresAt: null };

  if (skipExisting) {
    const status = await probeCid(cid, { contentBase, fetchImpl });
    if (status.exists) return { cid, costCents: 0, uploaded: false, skipped: true, expiresAt: status.expiresAt };
  }

  const costCents = await quoteUpload(data.length, retentionMonths, { apiBase, fetchImpl });
  if (budget.spentCents + costCents > budget.maxCents) {
    const err = new Error(`Spending cap reached: next upload needs ${costCents}¢ (${budget.spentCents}¢ spent of ${budget.maxCents}¢ max).`);
    err.code = 'budget_exceeded';
    throw err;
  }
  if (dryRun) {
    budget.spentCents += costCents;
    return { cid, costCents, uploaded: false, dryRun: true, expiresAt: null };
  }
  if (!token) throw new Error('HASHBIN_TOKEN is required to upload to HashBin (use --dry-run to quote without uploading).');

  const query = `?retention_months=${encodeURIComponent(retentionMonths)}&max_cost_cents=${encodeURIComponent(costCents)}`;
  const response = await fetchImpl(`${trimSlash(apiBase)}/api/content${query}`, {
    method: 'POST',
    headers: { 'content-type': contentType, authorization: `Bearer ${token}` },
    body: data,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`HashBin upload failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}.`);
  }
  const json = await response.json();
  if (json?.cid !== cid) throw new Error(`HashBin returned CID ${json?.cid}, expected ${cid}.`);
  const charged = Number.isSafeInteger(json?.cost_cents) ? json.cost_cents : costCents;
  budget.spentCents += charged;
  return { cid, costCents: charged, uploaded: true, extended: response.status === 200, expiresAt: json?.expires_at ?? null };
}

/** Points a HashBin personal alias (e.g. pedway-data) at a manifest CID. */
export async function updateAlias(aliasName, cid, { apiBase = DEFAULT_API_BASE, token = null, dryRun = false, fetchImpl = fetch } = {}) {
  if (!isCID(cid)) throw new Error(`Cannot point alias ${aliasName} at invalid CID ${cid}.`);
  if (dryRun) return { alias: aliasName, cid, updated: false, dryRun: true };
  if (!token) throw new Error('HASHBIN_TOKEN is required to update a HashBin alias.');
  const response = await fetchImpl(`${trimSlash(apiBase)}/api/user/aliases/personal/${encodeURIComponent(aliasName)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ cid }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Updating HashBin alias ${aliasName} failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ''}.`);
  }
  return { alias: aliasName, cid, updated: true };
}

/** Uploads a potentially multi-part buffer (> PART_BYTES split into 1 MiB parts). */
async function uploadFileParts(bytes, options) {
  const parts = splitParts(bytes, options.partBytes ?? PART_BYTES);
  const results = [];
  for (const part of parts) results.push(await uploadChunk(part, options));
  const ref = results.length === 1 ? { cid: results[0].cid } : { cids: results.map(r => r.cid) };
  const expiresAt = results.map(r => r.expiresAt).filter(Boolean).sort()[0] ?? null;
  return { ref, results, expiresAt };
}

/**
 * Mirrors one snapshot's store files, optional raw Overpass replies (split at 1 MiB),
 * and the updated manifest itself to HashBin, updating alias `pedway-data` → manifest CID.
 */
export async function mirrorSnapshot({
  dataDir = DATA_DIR,
  id = null,
  rawPath = null,
  alias = DEFAULT_ALIAS,
  retentionMonths = DEFAULT_RETENTION_MONTHS,
  maxCents = 500,
  partBytes = PART_BYTES,
  dryRun = false,
  writeManifest = !dryRun,
  apiBase = process.env.HASHBIN_API_BASE || DEFAULT_API_BASE,
  contentBase = process.env.HASHBIN_CONTENT_BASE || DEFAULT_CONTENT_BASE,
  token = process.env.HASHBIN_TOKEN || null,
  fetchImpl = fetch,
} = {}) {
  const snapshotId = id ?? await currentId(dataDir);
  const manifest = structuredClone(await readManifest(dataDir, snapshotId));
  const budget = { maxCents, spentCents: 0 };
  const uploaded = [], skipped = [];
  const expiries = [];

  for (const [layer, file] of Object.entries(manifest.files)) {
    const bytes = await fs.readFile(path.join(dataDir, file.path));
    if (await sha256Hex(bytes) !== file.sha256) throw new Error(`Snapshot ${snapshotId}: ${file.path} does not match its hash.`);
    const contentType = file.path.endsWith('.geojson') ? 'application/geo+json' : 'application/json';
    const { ref, results, expiresAt } = await uploadFileParts(bytes, {
      apiBase, contentBase, token, contentType, retentionMonths, budget, dryRun, skipExisting: true, partBytes, fetchImpl,
    });
    delete file.cid; delete file.cids;
    Object.assign(file, ref);
    if (expiresAt) expiries.push(expiresAt);
    for (const r of results) (r.uploaded ? uploaded : skipped).push({ kind: 'layer', layer, ...r });
  }

  if (rawPath) {
    const stat = await fs.stat(rawPath);
    const tmp = stat.isDirectory() ? null : await fs.mkdtemp(path.join(os.tmpdir(), 'pedway-mirror-raw-'));
    try {
      const rawDir = stat.isDirectory() ? rawPath : tmp;
      if (tmp) await unpackRawArchive(rawPath, tmp);
      const rawFiles = (await fs.readdir(rawDir)).filter(name => name.endsWith('.json')).sort();
      manifest.raw ??= {};
      for (const name of rawFiles) {
        const key = name.slice(0, -5);
        const bytes = await fs.readFile(path.join(rawDir, name));
        const sha = await sha256Hex(bytes);
        if (manifest.raw[key]) {
          if (manifest.raw[key].sha256 !== sha || manifest.raw[key].bytes !== bytes.length) {
            throw new Error(`Snapshot ${snapshotId}: raw file ${name} does not match manifest.raw.`);
          }
        } else {
          manifest.raw[key] = { sha256: sha, bytes: bytes.length };
        }
        const { ref, results, expiresAt } = await uploadFileParts(bytes, {
          apiBase, contentBase, token, contentType: 'application/json', retentionMonths, budget, dryRun, skipExisting: true, partBytes, fetchImpl,
        });
        delete manifest.raw[key].cid; delete manifest.raw[key].cids;
        Object.assign(manifest.raw[key], ref);
        if (expiresAt) expiries.push(expiresAt);
        for (const r of results) (r.uploaded ? uploaded : skipped).push({ kind: 'raw', name: key, ...r });
      }
    } finally {
      if (tmp) await fs.rm(tmp, { recursive: true, force: true });
    }
  }

  const prevHb = manifest.hashbin ?? {};
  const unchangedMirror = uploaded.length === 0 && prevHb.mirroredAt && prevHb.alias === (alias ?? undefined) && prevHb.retentionMonths === retentionMonths;
  manifest.hashbin = unchangedMirror ? prevHb : {
    ...(alias ? { alias } : {}),
    retentionMonths,
    mirroredAt: new Date().toISOString(),
    ...(expiries.length ? { expiresAt: expiries.sort()[0] } : {}),
  };
  validateManifest(manifest, snapshotId);

  // Upload the manifest JSON itself (containing all layer and raw CIDs), then point the alias at it.
  const manifestText = JSON.stringify(manifest, null, 2) + '\n';
  const manifestUpload = await uploadChunk(Buffer.from(manifestText, 'utf8'), {
    apiBase, contentBase, token, contentType: 'application/json', retentionMonths, budget, dryRun, skipExisting: true, fetchImpl,
  });
  (manifestUpload.uploaded ? uploaded : skipped).push({ kind: 'manifest', snapshot: snapshotId, ...manifestUpload });

  let aliasResult = null;
  if (alias) {
    aliasResult = await updateAlias(alias, manifestUpload.cid, { apiBase, token, dryRun, fetchImpl });
  }
  if (writeManifest) {
    await writeJson(path.join(dataDir, snapshotPath(snapshotId)), manifest);
  }
  return {
    id: snapshotId,
    manifest,
    manifestCid: manifestUpload.cid,
    alias: aliasResult,
    uploaded,
    skipped,
    spentCents: budget.spentCents,
    dryRun,
  };
}

/**
 * Checks all mirrored CIDs referenced by snapshots in dataDir and re-uploads (extends) any
 * that are missing or expiring within minDays, strictly within maxCents.
 */
export async function renewMirror({
  dataDir = DATA_DIR,
  retentionMonths = DEFAULT_RETENTION_MONTHS,
  minDays = 30,
  maxCents = 500,
  partBytes = PART_BYTES,
  dryRun = false,
  force = false,
  now = Date.now(),
  apiBase = process.env.HASHBIN_API_BASE || DEFAULT_API_BASE,
  contentBase = process.env.HASHBIN_CONTENT_BASE || DEFAULT_CONTENT_BASE,
  token = process.env.HASHBIN_TOKEN || null,
  fetchImpl = fetch,
} = {}) {
  const budget = { maxCents, spentCents: 0 };
  const thresholdMs = now + minDays * 86400e3;
  const seen = new Map(); // cid -> { bytes, contentType, label }

  for (const id of await listSnapshots(dataDir)) {
    const manifest = await readManifest(dataDir, id);
    for (const [layer, file] of Object.entries(manifest.files)) {
      const cids = file.cids ?? (file.cid ? [file.cid] : []);
      if (!cids.length) continue;
      let local = null;
      try { local = await fs.readFile(path.join(dataDir, file.path)); } catch { /* pruned locally */ }
      if (!local) continue;
      const parts = splitParts(local, partBytes);
      if (parts.length !== cids.length) continue;
      const contentType = file.path.endsWith('.geojson') ? 'application/geo+json' : 'application/json';
      for (let i = 0; i < cids.length; i++) {
        if (!seen.has(cids[i])) seen.set(cids[i], { bytes: parts[i], contentType, label: `${id}/${layer}${cids.length > 1 ? `#${i}` : ''}` });
      }
    }
    if (manifest.hashbin) {
      const rawManifest = await fs.readFile(path.join(dataDir, snapshotPath(id)));
      const cid = await computeCID(rawManifest);
      if (!seen.has(cid)) seen.set(cid, { bytes: rawManifest, contentType: 'application/json', label: `${id}/manifest` });
    }
  }

  const renewed = [], kept = [], missing = [];
  let budgetExhausted = false;
  for (const [cid, entry] of seen.entries()) {
    const status = await probeCid(cid, { contentBase, fetchImpl });
    if (status.inline) { kept.push({ cid, label: entry.label, reason: 'inline' }); continue; }
    const expiringSoon = status.expiresAt ? Date.parse(status.expiresAt) <= thresholdMs : false;
    const needsRenew = force || !status.exists || expiringSoon;
    if (!needsRenew) {
      kept.push({ cid, label: entry.label, expiresAt: status.expiresAt });
      continue;
    }
    try {
      const result = await uploadChunk(entry.bytes, {
        apiBase, contentBase, token, contentType: entry.contentType, retentionMonths, budget, dryRun, skipExisting: false, fetchImpl,
      });
      renewed.push({ cid, label: entry.label, wasMissing: !status.exists, ...result });
    } catch (error) {
      if (error.code === 'budget_exceeded') { budgetExhausted = true; missing.push({ cid, label: entry.label, reason: 'budget_exceeded' }); break; }
      throw error;
    }
  }
  return { checked: seen.size, renewed, kept, missing, spentCents: budget.spentCents, budgetExhausted, dryRun };
}

function option(args, name, fallback = null) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  const value = args[i + 1];
  return value && !value.startsWith('--') ? value : fallback;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...args] = process.argv.slice(2);
  try {
    const months = Number(option(args, '--months', String(DEFAULT_RETENTION_MONTHS)));
    const maxCents = Number(option(args, '--max-cents', '500'));
    const dryRun = args.includes('--dry-run');
    if (command === 'upload') {
      const id = option(args, '--data', null);
      const rawPath = option(args, '--raw', null);
      const alias = args.includes('--no-alias') ? null : option(args, '--alias', DEFAULT_ALIAS);
      const result = await mirrorSnapshot({ id, rawPath, alias, retentionMonths: months, maxCents, dryRun });
      console.log(`Snapshot ${result.id}: manifest CID ${result.manifestCid}, ${result.uploaded.length} uploaded, ${result.skipped.length} skipped, ${result.spentCents}¢${dryRun ? ' (dry run)' : ''}.`);
    } else if (command === 'renew') {
      const minDays = Number(option(args, '--min-days', '30'));
      const force = args.includes('--force');
      const result = await renewMirror({ retentionMonths: months, minDays, maxCents, dryRun, force });
      console.log(`Checked ${result.checked} CIDs: ${result.renewed.length} renewed, ${result.kept.length} kept, ${result.spentCents}¢${result.budgetExhausted ? ' (stopped at budget cap)' : ''}${dryRun ? ' (dry run)' : ''}.`);
    } else {
      throw new Error('Usage: node scripts/hashbin-mirror.mjs <upload|renew> [--data <id>] [--raw <path>] [--months 3] [--max-cents 500] [--dry-run]');
    }
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
