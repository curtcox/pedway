// Validates the data snapshots: data/current.json, every manifest in
// data/snapshots/, every file in data/store/ (hash, shape, properties, Chicago
// bounds, size limits) and that no store file is left unreferenced.
//   node scripts/check-data.mjs
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHICAGO_BOUNDS } from '../src/map-defaults.js';
import { DATA_LAYERS, POI_CATEGORIES } from '../src/data-layers.js';
import { OSM_ID } from '../src/identifiers.js';
import { readCurrent, acceptsSchema, sha256Hex } from '../src/data-snapshot.js';
import { DATA_DIR, listSnapshots, readManifest } from './snapshots.mjs';

const [[S, W], [N, E]] = CHICAGO_BOUNDS;
const MAX_BYTES = 300 * 1024;

function inBounds([lon, lat]) { return Number.isFinite(lat) && Number.isFinite(lon) && lat >= S && lat <= N && lon >= W && lon <= E; }
const isPoint = p => Array.isArray(p) && p.length === 2 && typeof p[0] === 'number';
// Coordinates nest one level per geometry type: a point, a line of points, a polygon of rings, …
const DEPTH = { Point: 0, LineString: 1, MultiLineString: 2, Polygon: 2, MultiPolygon: 3 };
/** Why a geometry's coordinates are malformed or outside Chicago, or null. */
function checkShape({ type, coordinates }) {
  const points = [];
  const walk = (value, depth) => {
    if (depth === 0) { if (!isPoint(value)) return false; points.push(value); return true; }
    return Array.isArray(value) && value.length > 0 && value.every(child => walk(child, depth - 1));
  };
  if (!walk(coordinates, DEPTH[type])) return 'bad coordinates';
  const lines = type === 'LineString' ? [coordinates] : type === 'MultiLineString' ? coordinates : [];
  const rings = type === 'Polygon' ? coordinates : type === 'MultiPolygon' ? coordinates.flat() : [];
  if (lines.some(line => line.length < 2)) return 'a line needs two points';
  if (rings.some(ring => ring.length < 4 || ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1])) return 'a ring must be closed, with four points or more';
  return points.every(inBounds) ? null : 'coordinates outside Chicago';
}

/** Checks one data file's text against its layer's rules (the current schema). */
export function checkLayerText(layer, text, name = layer.file) {
  const errors = [];
  const maxBytes = layer.maxBytes ?? MAX_BYTES;
  if (Buffer.byteLength(text) > maxBytes) errors.push(`${name}: larger than ${maxBytes / 1024} KB`);
  let data;
  try { data = JSON.parse(text); } catch (error) { errors.push(`${name}: not JSON (${error.message})`); return errors; }
  if (layer.format === 'pedway-graph') {
    if (data.format !== 'pedway-graph' || data.version !== 1) { errors.push(`${name}: not a pedway-graph v1 file`); return errors; }
    if (!/OpenStreetMap/.test(data.attribution ?? '')) errors.push(`${name}: attribution missing`);
    if (!Array.isArray(data.nodes) || data.nodes.length < (layer.minNodes ?? 1)) errors.push(`${name}: too few nodes`);
    if (!Array.isArray(data.edges) || data.edges.length < (layer.minEdges ?? 1)) errors.push(`${name}: too few edges`);
    const nodeIds = new Set();
    for (const node of data.nodes ?? []) {
      if (!Number.isInteger(node?.id)) { errors.push(`${name}: node missing integer id`); continue; }
      if (nodeIds.has(node.id)) errors.push(`${name}: duplicate node id ${node.id}`);
      nodeIds.add(node.id);
      if (!isPoint(node.ll) || !inBounds(node.ll)) errors.push(`${name} node ${node.id}: coordinates outside Chicago`);
      if (!Array.isArray(node.grid) || node.grid.length !== 2 || !Number.isInteger(node.grid[0]) || !Number.isInteger(node.grid[1])) {
        errors.push(`${name} node ${node.id}: grid must be two integers`);
      }
    }
    for (const [i, edge] of (data.edges ?? []).entries()) {
      if (!nodeIds.has(edge?.a) || !nodeIds.has(edge?.b)) errors.push(`${name} edge ${i}: unknown endpoint`);
      if (!Number.isFinite(edge?.m) || edge.m < 0) errors.push(`${name} edge ${i}: bad length`);
      if (!['below', 'street', 'above'].includes(edge?.level)) errors.push(`${name} edge ${i}: bad level`);
      if (edge?.pts !== undefined && (!Array.isArray(edge.pts) || !edge.pts.every(p => isPoint(p) && inBounds(p)))) {
        errors.push(`${name} edge ${i}: bad pts`);
      }
    }
    return errors;
  }
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) { errors.push(`${name}: not a FeatureCollection`); return errors; }
  if (!/OpenStreetMap/.test(data.attribution ?? '')) errors.push(`${name}: attribution missing`);
  if (data.features.length < layer.minFeatures) errors.push(`${name}: only ${data.features.length} features, expected at least ${layer.minFeatures}`);
  const ids = new Set();
  for (const [i, feature] of data.features.entries()) {
    const where = `${name} feature ${feature?.id ?? i}`;
    if (feature?.type !== 'Feature') { errors.push(`${where}: not a Feature`); continue; }
    if (!(layer.id ?? OSM_ID).test(feature.id ?? '')) errors.push(`${where}: id must look like ${layer.id ? layer.id.source : 'n123, w123 or r123'}`);
    if (ids.has(feature.id)) errors.push(`${where}: duplicate id`);
    ids.add(feature.id);
    const { geometry, properties } = feature;
    const types = [layer.geometry].flat();
    if (!types.includes(geometry?.type)) { errors.push(`${where}: geometry must be ${types.join(' or ')}`); continue; }
    const shapeError = checkShape(geometry);
    if (shapeError) errors.push(`${where}: ${shapeError}`);
    if (!properties || typeof properties !== 'object') { errors.push(`${where}: no properties`); continue; }
    for (const [key, check] of Object.entries(layer.properties)) {
      const value = properties[key];
      if (check.required && value === undefined) errors.push(`${where}: ${key} is required`);
      if (value !== undefined && check.values && !check.values.includes(value)) errors.push(`${where}: ${key} is “${value}”`);
      if (value !== undefined && check.type === 'string' && (typeof value !== 'string' || value.length > 200)) errors.push(`${where}: ${key} must be short text`);
      if (value !== undefined && check.type === 'list' && (!Array.isArray(value) || !value.every(v => typeof v === 'string'))) errors.push(`${where}: ${key} must be a list of text`);
      if (value !== undefined && check.type === 'boolean' && typeof value !== 'boolean') errors.push(`${where}: ${key} must be true or false`);
      if (value !== undefined && check.type === 'number' && !Number.isFinite(value)) errors.push(`${where}: ${key} must be a number`);
    }
    for (const key of Object.keys(properties)) if (!(key in layer.properties)) errors.push(`${where}: unexpected property ${key}`);
  }
  if (layer.key === 'poi') for (const category of POI_CATEGORIES) {
    const count = data.features.filter(feature => feature?.properties?.category === category.key).length;
    if (count < category.minFeatures) errors.push(`${name}: only ${count} ${category.key} places, expected at least ${category.minFeatures}`);
  }
  return errors;
}

/** Checks every snapshot under dir. Warnings (snapshots this app cannot read) go to onWarning. */
export async function checkData(dir = DATA_DIR, { onWarning = () => {} } = {}) {
  const errors = [];
  let current = null;
  try { current = readCurrent(JSON.parse(await fs.readFile(path.join(dir, 'current.json'), 'utf8'))); }
  catch (error) { errors.push(`current.json: ${error.code === 'ENOENT' ? 'missing' : error.message}`); }
  const ids = await listSnapshots(dir);
  if (!ids.length) errors.push('snapshots: there are none');
  if (current && !ids.includes(current)) errors.push(`current.json: names ${current}, which does not exist`);
  const referenced = new Set(), checked = new Map();
  for (const id of ids) {
    let manifest;
    try { manifest = await readManifest(dir, id); } catch (error) { errors.push(error.message); continue; }
    if (manifest.previous && !ids.includes(manifest.previous)) errors.push(`Snapshot ${id}: previous snapshot ${manifest.previous} does not exist`);
    const problem = acceptsSchema(manifest);
    if (problem && id === current) errors.push(`Snapshot ${id} is current but ${problem}`);
    else if (problem) onWarning(`Snapshot ${id} ${problem}; this app cannot build it.`);
    for (const [key, file] of Object.entries(manifest.files)) {
      referenced.add(file.path);
      if (!checked.has(file.path)) {
        let bytes;
        try { bytes = await fs.readFile(path.join(dir, file.path)); } catch { checked.set(file.path, [`${file.path}: missing`]); }
        if (bytes) {
          const fileErrors = [];
          if (await sha256Hex(bytes) !== file.sha256) fileErrors.push(`${file.path}: does not match its hash`);
          const layer = DATA_LAYERS.find(entry => entry.key === key);
          // Content rules exist only for the schema this app reads.
          if (layer && !problem) fileErrors.push(...checkLayerText(layer, bytes.toString('utf8'), `${key} ${file.sha256.slice(0, 12)}`));
          checked.set(file.path, fileErrors);
        }
      }
      for (const error of checked.get(file.path)) errors.push(`Snapshot ${id}: ${error}`);
    }
    if (!problem) for (const key of Object.keys(manifest.files)) {
      if (!DATA_LAYERS.some(layer => layer.key === key)) errors.push(`Snapshot ${id}: unknown layer ${key}`);
    }
  }
  for (const layer of await fs.readdir(path.join(dir, 'store')).catch(() => [])) {
    for (const name of await fs.readdir(path.join(dir, 'store', layer)).catch(() => [])) {
      if (!referenced.has(`store/${layer}/${name}`)) errors.push(`store/${layer}/${name}: not part of any snapshot`);
    }
  }
  return [...new Set(errors)];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errors = await checkData(DATA_DIR, { onWarning: message => console.warn(message) });
  for (const error of errors.slice(0, 50)) console.error(error);
  if (errors.length) { console.error(`${errors.length} problem(s).`); process.exit(1); }
  console.log('Data check passed.');
}
