#!/usr/bin/env node
// Audits a committed Pedway data snapshot for OpenStreetMap data-quality gaps:
//   1. Disconnected Pedway components and unmapped corridor gaps (TASKS.md ^osm-gaps)
//   2. Entrance and lift metadata quality: missing OSM names, hours, levels, wheelchair tags (TASKS.md ^osm-entrances)
// Purely offline: reads only the committed snapshot under data/.
//   node scripts/osm-audit.mjs [--snapshot <id>] [--json]
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, currentId, readSnapshot } from './snapshots.mjs';
import { buildSchematic } from '../src/schematic.js';
import { findAccessBuilding } from '../src/access-enrichment.js';

const LAT0 = 41.8837, LON0 = -87.6278, M_LAT = 111_320, M_LON = 111_320 * Math.cos(LAT0 * Math.PI / 180);
const toXY = ([lon, lat]) => [(lon - LON0) * M_LON, (lat - LAT0) * M_LAT];
const distXY = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round5 = n => Math.round(n * 1e5) / 1e5;
const osmMapLink = ([lon, lat], zoom = 19) => `https://www.openstreetmap.org/#map=${zoom}/${round5(lat)}/${round5(lon)}`;
const osmObjLink = osm => osm ? `https://www.openstreetmap.org/${osm}` : null;

function featureCentroid(geometry) {
  const ring = geometry?.type === 'Polygon' ? geometry.coordinates[0] : geometry?.type === 'MultiPolygon' ? geometry.coordinates[0][0] : null;
  if (!ring?.length) return null;
  return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
}

/**
 * Pure audit of a snapshot's Pedway network gaps and entrance metadata quality.
 */
export function auditSnapshot({ pedway = [], access = [], cta = [], metra = [], buildings = [], snapshotId = '', gapM = 60, snapM = 5 } = {}) {
  // ---- 1. Raw Pedway components (snapping vertices within snapM) ----
  const verts = [];
  const snapGrid = new Map();
  const snapKey = ([x, y]) => `${Math.floor(x / snapM)},${Math.floor(y / snapM)}`;
  function vertAt(ll) {
    const xy = toXY(ll), [cx, cy] = snapKey(xy).split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const v of snapGrid.get(`${cx + dx},${cy + dy}`) ?? []) if (distXY(v.xy, xy) <= snapM) return v;
    }
    const v = { id: verts.length, xy, ll, ways: new Set() };
    verts.push(v);
    const key = snapKey(xy);
    snapGrid.set(key, [...(snapGrid.get(key) ?? []), v]);
    return v;
  }
  const parent = [];
  const find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => { parent[find(a)] = find(b); };
  const wayEdges = [];
  for (const f of pedway) {
    const coords = f.geometry?.coordinates ?? [];
    let wayLen = 0;
    const ids = [];
    for (let i = 0; i < coords.length; i++) {
      const v = vertAt(coords[i]);
      v.ways.add(f.id);
      if (parent.length <= v.id) parent.push(v.id);
      ids.push(v.id);
      if (i > 0) {
        const len = distXY(verts[ids[i - 1]].xy, v.xy);
        wayLen += len;
        union(ids[i - 1], v.id);
      }
    }
    if (ids.length) wayEdges.push({ id: f.id, osm: f.properties?.osm, root: ids[0], len: wayLen, ll: coords[0] });
  }

  // Group vertices and ways by raw connected component.
  const compMap = new Map();
  for (const v of verts) {
    const r = find(v.id);
    if (!compMap.has(r)) compMap.set(r, { root: r, verts: [], ways: new Set(), lengthM: 0, sampleOsm: null, stations: [], buildings: [] });
    compMap.get(r).verts.push(v);
  }
  for (const w of wayEdges) {
    const c = compMap.get(find(w.root));
    if (!c) continue;
    c.ways.add(w.id);
    c.lengthM += w.len;
    if (!c.sampleOsm && w.osm) c.sampleOsm = w.osm;
  }

  // Attach stations and named Pedway buildings to their nearest raw component.
  const nearestComp = (ll, maxM) => {
    const xy = toXY(ll);
    let best = null, bestD = maxM;
    for (const c of compMap.values()) {
      for (const v of c.verts) {
        const d = distXY(v.xy, xy);
        if (d <= bestD) { bestD = d; best = c; }
      }
    }
    return best;
  };
  for (const f of [...cta, ...metra].filter(s => s.properties?.pedway)) {
    const c = nearestComp(f.geometry.coordinates, 120);
    if (c && !c.stations.includes(f.properties.name)) c.stations.push(f.properties.name);
  }
  for (const f of buildings.filter(b => b.properties?.pedway && b.properties?.name)) {
    const ll = featureCentroid(f.geometry);
    if (!ll) continue;
    const c = nearestComp(ll, 40);
    if (c && !c.buildings.includes(f.properties.name)) c.buildings.push(f.properties.name);
  }

  const rawComponents = [...compMap.values()]
    .sort((a, b) => b.lengthM - a.lengthM || b.verts.length - a.verts.length)
    .map((c, idx) => {
      const center = [
        c.verts.reduce((s, v) => s + v.ll[0], 0) / c.verts.length,
        c.verts.reduce((s, v) => s + v.ll[1], 0) / c.verts.length,
      ];
      return {
        index: idx + 1,
        root: c.root,
        ways: c.ways.size,
        lengthM: Math.round(c.lengthM),
        stations: c.stations.sort(),
        buildings: c.buildings.sort(),
        center: [round5(center[0]), round5(center[1])],
        mapUrl: osmMapLink(center, 18),
        osmUrl: osmObjLink(c.sampleOsm),
        _verts: c.verts,
      };
    });

  // ---- 2. Bridged gaps (<= gapM) & remaining disconnected pieces ----
  const schematic = buildSchematic({ pedway, access, cta, metra, buildings, snapshotId, gap: gapM, snap: snapM });
  const nodeById = new Map(schematic.graph.nodes.map(n => [n.id, n]));
  const bridgedGaps = schematic.graph.edges
    .filter(e => e.gap)
    .map(e => {
      const a = nodeById.get(e.a), b = nodeById.get(e.b);
      const mid = [(a.ll[0] + b.ll[0]) / 2, (a.ll[1] + b.ll[1]) / 2];
      const labelOf = n => n.stops?.[0]?.name ?? n.place ?? n.accessPoints?.[0]?.building ?? n.accessPoints?.[0]?.name ?? `node ${n.id}`;
      return {
        distanceM: Math.round(e.m),
        from: labelOf(a),
        to: labelOf(b),
        midpoint: [round5(mid[0]), round5(mid[1])],
        mapUrl: osmMapLink(mid, 19),
      };
    })
    .sort((a, b) => a.distanceM - b.distanceM);

  // Merge raw components connected by <= gapM to find remaining islands vs the main Loop network.
  const bParent = rawComponents.map((_, i) => i);
  const bFind = i => (bParent[i] === i ? i : (bParent[i] = bFind(bParent[i])));
  const pairDist = (ca, cb) => {
    let best = { d: Infinity, va: null, vb: null };
    for (const va of ca._verts) for (const vb of cb._verts) {
      const d = distXY(va.xy, vb.xy);
      if (d < best.d) best = { d, va, vb };
    }
    return best;
  };
  for (let i = 0; i < rawComponents.length; i++) {
    for (let j = i + 1; j < rawComponents.length; j++) {
      if (pairDist(rawComponents[i], rawComponents[j]).d <= gapM) bParent[bFind(j)] = bFind(i);
    }
  }
  const islandMap = new Map();
  for (let i = 0; i < rawComponents.length; i++) {
    const r = bFind(i);
    if (!islandMap.has(r)) islandMap.set(r, { ways: 0, lengthM: 0, stations: new Set(), buildings: new Set(), verts: [] });
    const isl = islandMap.get(r), c = rawComponents[i];
    isl.ways += c.ways;
    isl.lengthM += c.lengthM;
    for (const s of c.stations) isl.stations.add(s);
    for (const b of c.buildings) isl.buildings.add(b);
    isl.verts.push(...c._verts);
  }
  const islands = [...islandMap.values()].sort((a, b) => b.lengthM - a.lengthM);
  const mainIsland = islands[0];
  const disconnectedIslands = islands.slice(1).map((isl, idx) => {
    let best = { d: Infinity, va: null, vb: null };
    for (const va of isl.verts) for (const vb of mainIsland.verts) {
      const d = distXY(va.xy, vb.xy);
      if (d < best.d) best = { d, va, vb };
    }
    const mid = best.va && best.vb ? [(best.va.ll[0] + best.vb.ll[0]) / 2, (best.va.ll[1] + best.vb.ll[1]) / 2] : isl.verts[0].ll;
    return {
      index: idx + 1,
      ways: isl.ways,
      lengthM: isl.lengthM,
      stations: [...isl.stations].sort(),
      buildings: [...isl.buildings].sort(),
      distanceToMainM: Math.round(best.d),
      gapMidpoint: [round5(mid[0]), round5(mid[1])],
      mapUrl: osmMapLink(mid, 18),
    };
  }).sort((a, b) => a.distanceToMainM - b.distanceToMainM);

  // ---- 3. Entrance & lift data quality ----
  const byKind = { entrance: 0, elevator: 0, station: 0 };
  let withOsmName = 0, withBuilding = 0, withHours = 0, withLevel = 0, withWheelchair = 0;
  const accessNeedsWork = [];
  for (const f of access) {
    const p = f.properties ?? {};
    byKind[p.kind] = (byKind[p.kind] ?? 0) + 1;
    if (p.name) withOsmName++;
    const building = p.building ?? findAccessBuilding(f.geometry.coordinates, buildings)?.name ?? null;
    if (building) withBuilding++;
    if (p.hours) withHours++;
    if (p.level) withLevel++;
    if (p.wheelchair) withWheelchair++;
    const missing = [];
    if (!p.name) missing.push('name');
    if (!p.hours) missing.push('opening_hours');
    if (!p.wheelchair && p.kind !== 'elevator') missing.push('wheelchair');
    if (missing.length) {
      accessNeedsWork.push({
        id: f.id,
        kind: p.kind,
        name: p.name ?? null,
        building,
        missing,
        osmUrl: osmObjLink(p.osm),
        mapUrl: osmMapLink(f.geometry.coordinates, 19),
      });
    }
  }

  // ---- 4. Corridor metadata quality ----
  const waysWithHours = pedway.filter(f => f.properties?.hours).length;
  const waysWithWheelchair = pedway.filter(f => f.properties?.wheelchair).length;

  return {
    snapshotId,
    pedway: {
      ways: pedway.length,
      waysWithHours,
      waysWithWheelchair,
      rawComponents: rawComponents.length,
      islandsAfterBridging: islands.length,
      bridgedGaps,
      disconnectedIslands,
      components: rawComponents.map(({ _verts, ...rest }) => rest),
    },
    access: {
      total: access.length,
      byKind,
      withOsmName,
      withBuilding,
      withHours,
      withLevel,
      withWheelchair,
      unmatchedBuilding: access.length - withBuilding,
      needsWork: accessNeedsWork,
    },
  };
}

export function formatAuditMarkdown(report) {
  const lines = [
    `# Pedway OSM Data Quality Audit (${report.snapshotId || 'snapshot'})`,
    '',
    '## Pedway connectivity & gaps',
    `- Ways: **${report.pedway.ways}** (opening_hours: ${report.pedway.waysWithHours}, wheelchair: ${report.pedway.waysWithWheelchair})`,
    `- Connected pieces: **${report.pedway.rawComponents}** raw → **${report.pedway.islandsAfterBridging}** after bridging gaps ≤ 60 m`,
    '',
  ];
  if (report.pedway.bridgedGaps.length) {
    lines.push('### Unmapped gaps bridged by the schematic (≤ 60 m)', '');
    lines.push('| Distance | Between | OSM link |', '| ---: | --- | --- |');
    for (const g of report.pedway.bridgedGaps) {
      lines.push(`| ${g.distanceM} m | ${g.from} ↔ ${g.to} | ${g.mapUrl} |`);
    }
    lines.push('');
  }
  if (report.pedway.disconnectedIslands.length) {
    lines.push('### Remaining disconnected Pedway pieces', '');
    lines.push('| Dist to main | Ways | Length | Stations / buildings | OSM link |', '| ---: | ---: | ---: | --- | --- |');
    for (const isl of report.pedway.disconnectedIslands) {
      const places = [...new Set([...isl.stations, ...isl.buildings])].slice(0, 4).join(', ') || '(unnamed)';
      lines.push(`| ${isl.distanceToMainM} m | ${isl.ways} | ${isl.lengthM} m | ${places} | ${isl.mapUrl} |`);
    }
    lines.push('');
  }
  const a = report.access;
  lines.push(
    '## Entrances & lifts metadata quality',
    `- Total access points: **${a.total}** (entrances: ${a.byKind.entrance ?? 0}, elevators: ${a.byKind.elevator ?? 0}, station entrances: ${a.byKind.station ?? 0})`,
    `- With OSM \`name\`: **${a.withOsmName}/${a.total}**`,
    `- Matched to a named building: **${a.withBuilding}/${a.total}** (${a.unmatchedBuilding} unmatched)`,
    `- With \`opening_hours\`: **${a.withHours}/${a.total}**`,
    `- With \`level\`: **${a.withLevel}/${a.total}** · With \`wheelchair\`: **${a.withWheelchair}/${a.total}**`,
    '',
  );
  const top = a.needsWork.filter(item => item.building).slice(0, 20);
  if (top.length) {
    lines.push('### Sample access points with matched building missing OSM tags (first 20)', '');
    lines.push('| Node | Kind | Matched building | Missing tags | OSM |', '| --- | --- | --- | --- | --- |');
    for (const item of top) {
      lines.push(`| ${item.id} | ${item.kind} | ${item.building} | ${item.missing.join(', ')} | ${item.osmUrl ?? item.mapUrl} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const snapIdx = args.indexOf('--snapshot');
  const snapshotId = snapIdx >= 0 ? args[snapIdx + 1] : await currentId(DATA_DIR);
  const { texts } = await readSnapshot(DATA_DIR, snapshotId);
  const parse = key => (texts[key] ? JSON.parse(texts[key]).features : []);
  const report = auditSnapshot({
    pedway: parse('pedway'),
    access: parse('access'),
    cta: parse('cta'),
    metra: parse('metra'),
    buildings: parse('buildings'),
    snapshotId,
  });
  console.log(asJson ? JSON.stringify(report, null, 2) : formatAuditMarkdown(report));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => { console.error(error.message); process.exit(1); });
}
