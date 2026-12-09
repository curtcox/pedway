// Data snapshots: immutable sets of the map's data files, named by content hash.
// Shared by the browser (loading) and by the scripts (building, checking, staging).
//
//   data/current.json                  { format, version, snapshot: "<id>" }
//   data/snapshots/<id>.json           the snapshot manifest
//   data/store/<layer>/<sha256>.geojson one file per distinct content, never edited
//
// See docs/data-history.md.
import { DATA_LAYERS, DATA_SCHEMA } from './data-layers.js';
import { isCID, ALIAS_NAME } from './kit.js';

export const CURRENT_FORMAT = 'pedway-data-current';
export const SNAPSHOT_FORMAT = 'pedway-data-snapshot';
export const SNAPSHOT_INDEX_FORMAT = 'pedway-data-index';
export const SNAPSHOT_ID = /^\d{4}-\d{2}-\d{2}(-\d{1,3})?$/;
const SHA256 = /^[0-9a-f]{64}$/;
// Optional layers (the self-hosted base map) may be missing from older snapshots.
const REQUIRED_KEYS = DATA_LAYERS.filter(layer => !layer.optional).map(layer => layer.key);

const fail = message => { throw new Error(message); };
const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const LAYER_EXT = Object.fromEntries(DATA_LAYERS.map(layer => [layer.key, layer.file.endsWith('.json') ? 'json' : 'geojson']));
export const storePath = (layer, sha256) => `store/${layer}/${sha256}.${LAYER_EXT[layer] ?? 'geojson'}`;
export const snapshotPath = id => `snapshots/${id}.json`;

export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Reads ?data=<id> from a query string. Rejects malformed ids without touching the network. */
export function parseDataParam(search = '') {
  const raw = new URLSearchParams(search).get('data');
  if (raw === null || raw === '') return { id: null, error: null };
  if (!SNAPSHOT_ID.test(raw)) return { id: null, error: `“${raw}” is not a valid data snapshot id (YYYY-MM-DD).` };
  return { id: raw, error: null };
}

/** Builds a link to the same map viewing snapshot `id`, or the latest snapshot when `id` is null/empty. */
export function snapshotLink(href, id = null) {
  const url = new URL(href);
  if (id) {
    if (!SNAPSHOT_ID.test(id)) fail(`“${id}” is not a valid data snapshot id (YYYY-MM-DD).`);
    url.searchParams.set('data', id);
  } else {
    url.searchParams.delete('data');
  }
  return url.href;
}

/** Validates data/index.json, the optional list of snapshots served for ?data=<id>. */
export function validateSnapshotIndex(value) {
  if (!plain(value) || value.format !== SNAPSHOT_INDEX_FORMAT || value.version !== 1) fail('data/index.json is not a Pedway snapshot index.');
  if (typeof value.current !== 'string' || !SNAPSHOT_ID.test(value.current)) fail('data/index.json names no valid current snapshot.');
  if (!Array.isArray(value.snapshots)) fail('data/index.json needs a snapshots list.');
  const snapshots = value.snapshots.map(entry => {
    if (!plain(entry) || typeof entry.id !== 'string' || !SNAPSHOT_ID.test(entry.id)) fail('data/index.json has an invalid snapshot entry.');
    for (const key of ['built', 'osmBase']) {
      if (entry[key] !== undefined && typeof entry[key] !== 'string') fail(`data/index.json ${entry.id}: ${key} must be text.`);
    }
    return { id: entry.id, ...(entry.built ? { built: entry.built } : {}), ...(entry.osmBase ? { osmBase: entry.osmBase } : {}) };
  });
  return { format: SNAPSHOT_INDEX_FORMAT, version: 1, current: value.current, snapshots };
}

/** Fetches data/index.json if the deployment serves historical snapshots; returns null when absent. */
export async function fetchSnapshotIndex(baseUrl, { fetch = globalThis.fetch } = {}) {
  try {
    const response = await fetch(new URL('index.json', baseUrl), { cache: 'no-cache' });
    if (!response.ok) return null;
    return validateSnapshotIndex(await response.json());
  } catch { return null; }
}

/** Checks data/current.json and returns the snapshot id it names. */
export function readCurrent(value) {
  if (!plain(value) || value.format !== CURRENT_FORMAT || value.version !== 1) fail('data/current.json is not a Pedway data pointer.');
  if (typeof value.snapshot !== 'string' || !SNAPSHOT_ID.test(value.snapshot)) fail('data/current.json names no valid snapshot.');
  return value.snapshot;
}
export const makeCurrent = id => ({ format: CURRENT_FORMAT, version: 1, snapshot: id });

function validateHashbinRefs(entry, where) {
  if (entry.cid !== undefined && !isCID(entry.cid)) fail(`${where} has an invalid HashBin cid.`);
  if (entry.cids !== undefined) {
    if (!Array.isArray(entry.cids) || !entry.cids.length || !entry.cids.every(isCID)) fail(`${where} cids must be a list of valid HashBin CIDs.`);
  }
  if (entry.cid !== undefined && entry.cids !== undefined) fail(`${where} cannot have both cid and cids.`);
}

/**
 * Checks a snapshot manifest's shape. It does not check the files themselves, or
 * whether this app accepts the manifest's schema: see acceptsSchema.
 */
export function validateManifest(manifest, id = manifest?.id) {
  if (!plain(manifest) || manifest.format !== SNAPSHOT_FORMAT || manifest.version !== 1) fail(`Snapshot ${id}: not a Pedway data snapshot.`);
  if (typeof manifest.id !== 'string' || !SNAPSHOT_ID.test(manifest.id)) fail(`Snapshot ${id}: bad id.`);
  if (manifest.id !== id) fail(`Snapshot ${id}: manifest says it is ${manifest.id}.`);
  if (!Number.isInteger(manifest.schema) || manifest.schema < 1) fail(`Snapshot ${id}: schema must be a whole number.`);
  if (manifest.previous !== undefined && (typeof manifest.previous !== 'string' || !SNAPSHOT_ID.test(manifest.previous))) fail(`Snapshot ${id}: bad previous snapshot.`);
  for (const key of ['built', 'osmBase', 'attribution']) {
    if (manifest[key] !== undefined && typeof manifest[key] !== 'string') fail(`Snapshot ${id}: ${key} must be text.`);
  }
  if (manifest.migratedFrom !== undefined && (!Number.isInteger(manifest.migratedFrom) || manifest.migratedFrom >= manifest.schema)) fail(`Snapshot ${id}: migratedFrom must be an older schema.`);
  if (manifest.hashbin !== undefined) {
    if (!plain(manifest.hashbin)) fail(`Snapshot ${id}: hashbin must be an object.`);
    const { alias, manifestCid, retentionMonths, mirroredAt, expiresAt } = manifest.hashbin;
    if (alias !== undefined && (typeof alias !== 'string' || !ALIAS_NAME.test(alias) || alias.includes('..') || isCID(alias))) fail(`Snapshot ${id}: bad hashbin alias.`);
    if (manifestCid !== undefined && !isCID(manifestCid)) fail(`Snapshot ${id}: bad hashbin manifestCid.`);
    if (retentionMonths !== undefined && (!Number.isInteger(retentionMonths) || retentionMonths < 1 || retentionMonths > 120)) fail(`Snapshot ${id}: bad hashbin retentionMonths.`);
    for (const key of ['mirroredAt', 'expiresAt']) {
      if (manifest.hashbin[key] !== undefined && typeof manifest.hashbin[key] !== 'string') fail(`Snapshot ${id}: hashbin.${key} must be text.`);
    }
  }
  if (manifest.raw !== undefined) {
    if (!plain(manifest.raw)) fail(`Snapshot ${id}: raw must be an object.`);
    for (const [name, file] of Object.entries(manifest.raw)) {
      if (!/^[a-z][a-z0-9-]{0,31}$/.test(name)) fail(`Snapshot ${id}: bad raw file name.`);
      if (!plain(file) || !SHA256.test(file.sha256 ?? '')) fail(`Snapshot ${id}: raw ${name} needs a sha256.`);
      if (!Number.isInteger(file.bytes) || file.bytes < 0) fail(`Snapshot ${id}: raw ${name} needs a bytes count.`);
      validateHashbinRefs(file, `Snapshot ${id}: raw ${name}`);
    }
  }
  if (!plain(manifest.files)) fail(`Snapshot ${id}: no files.`);
  for (const [layer, file] of Object.entries(manifest.files)) {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(layer)) fail(`Snapshot ${id}: bad layer name.`);
    if (!plain(file) || !SHA256.test(file.sha256 ?? '')) fail(`Snapshot ${id}: ${layer} needs a sha256.`);
    // The path is derived, never trusted: a manifest cannot point outside the store.
    if (file.path !== storePath(layer, file.sha256)) fail(`Snapshot ${id}: ${layer} path must be ${storePath(layer, file.sha256)}.`);
    if (!Number.isInteger(file.bytes) || file.bytes < 0 || !Number.isInteger(file.features) || file.features < 0) fail(`Snapshot ${id}: ${layer} needs bytes and features counts.`);
    validateHashbinRefs(file, `Snapshot ${id}: ${layer}`);
  }
  return manifest;
}

/** Whether this version of the app can read a snapshot, and what it is missing if not. */
export function acceptsSchema(manifest) {
  if (!DATA_SCHEMA.accepts.includes(manifest.schema)) return `uses data schema ${manifest.schema}; this app reads ${DATA_SCHEMA.accepts.join(' or ')}`;
  const missing = REQUIRED_KEYS.filter(key => !manifest.files[key]);
  return missing.length ? `has no ${missing.join(', ')} data` : null;
}

/**
 * Loads the current (or a named) snapshot's manifest over HTTP. Resolves with the
 * manifest and file(key), which fetches one layer's file the first time it is asked
 * for, so a single bad file leaves the others usable and unused layers cost nothing.
 * Each file must match its SHA-256 when the browser can hash (secure contexts).
 */
export async function fetchSnapshot(baseUrl, { id = null, fetch = globalThis.fetch } = {}) {
  const json = async (path, options) => {
    const response = await fetch(new URL(path, baseUrl), options);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json();
  };
  // current.json changes with each deployment; revalidate it so it never names a snapshot that is gone.
  const snapshot = id ?? readCurrent(await json('current.json', { cache: 'no-cache' }));
  const manifest = validateManifest(await json(snapshotPath(snapshot)), snapshot);
  const problem = acceptsSchema(manifest);
  if (problem) throw new Error(`Data snapshot ${snapshot} ${problem}.`);
  const canHash = Boolean(globalThis.crypto?.subtle);
  const loading = new Map();
  const load = async key => {
    if (!manifest.files[key]) throw new Error(`Data snapshot ${snapshot} has no ${key} data.`);
    const { path, sha256 } = manifest.files[key];
    const response = await fetch(new URL(path, baseUrl));
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    const bytes = await response.arrayBuffer();
    if (canHash && await sha256Hex(bytes) !== sha256) throw new Error(`${key} data does not match its snapshot.`);
    return JSON.parse(new TextDecoder().decode(bytes));
  };
  const file = key => {
    if (!loading.has(key)) loading.set(key, load(key));
    return loading.get(key);
  };
  return { manifest, file, has: key => Boolean(manifest.files[key]) };
}
