import test from 'node:test';
import assert from 'node:assert/strict';
import { pointInPolygon, distanceToPolygonM, findAccessBuilding, enrichAccessFeatures, accessDisplayName } from '../src/access-enrichment.js';
import { auditSnapshot, formatAuditMarkdown } from '../scripts/osm-audit.mjs';
import { DATA_DIR, currentId, readSnapshot } from '../scripts/snapshots.mjs';

const SQUARE = {
  type: 'Polygon',
  coordinates: [[[-87.6280, 41.8830], [-87.6270, 41.8830], [-87.6270, 41.8840], [-87.6280, 41.8840], [-87.6280, 41.8830]]],
};
const SQUARE_WITH_HOLE = {
  type: 'Polygon',
  coordinates: [
    SQUARE.coordinates[0],
    [[-87.6277, 41.8833], [-87.6273, 41.8833], [-87.6273, 41.8837], [-87.6277, 41.8837], [-87.6277, 41.8833]],
  ],
};

test('pointInPolygon and distanceToPolygonM handle interiors, holes and wall distances', () => {
  assert.equal(pointInPolygon([-87.6275, 41.8835], SQUARE), true);
  assert.equal(pointInPolygon([-87.6285, 41.8835], SQUARE), false);
  assert.equal(pointInPolygon([-87.6275, 41.8835], SQUARE_WITH_HOLE), false);
  assert.equal(pointInPolygon([-87.6279, 41.8835], SQUARE_WITH_HOLE), true);
  // 0.0001° lat north of the northern wall is ~11.1 m even midway along an 83 m wall.
  const d = distanceToPolygonM([-87.6275, 41.8841], SQUARE);
  assert.ok(d > 10 && d < 12, `expected ~11.1 m, got ${d}`);
});

test('findAccessBuilding and enrichAccessFeatures match buildings without clobbering OSM names', () => {
  const buildings = [
    { type: 'Feature', id: 'w1', properties: { name: "Macy's", pedway: true }, geometry: SQUARE },
    { type: 'Feature', id: 'w2', properties: { name: 'Unnamed Neighbor' }, geometry: {
      type: 'Polygon',
      coordinates: [[[-87.6280, 41.88412], [-87.6270, 41.88412], [-87.6270, 41.8845], [-87.6280, 41.8845], [-87.6280, 41.88412]]],
    } },
  ];
  // Inside Macy's
  const inside = findAccessBuilding([-87.6275, 41.8835], buildings);
  assert.equal(inside.name, "Macy's");
  assert.equal(inside.inside, true);
  // Within 15 m of Macy's wall (and ~6.7 m from both walls -> prefers pedway: true)
  const near = findAccessBuilding([-87.6275, 41.88406], buildings);
  assert.equal(near.name, "Macy's");
  assert.equal(near.inside, false);
  // Far away -> null
  assert.equal(findAccessBuilding([-87.6350, 41.8835], buildings), null);

  const access = [
    { type: 'Feature', id: 'n1', properties: { kind: 'entrance', osm: 'node/1' }, geometry: { type: 'Point', coordinates: [-87.6275, 41.8835] } },
    { type: 'Feature', id: 'n2', properties: { kind: 'elevator', name: 'State St Lift', osm: 'node/2' }, geometry: { type: 'Point', coordinates: [-87.6275, 41.8835] } },
    { type: 'Feature', id: 'n3', properties: { kind: 'entrance', osm: 'node/3' }, geometry: { type: 'Point', coordinates: [-87.6350, 41.8835] } },
  ];
  const enriched = enrichAccessFeatures(access, buildings);
  assert.equal(enriched[0].properties.building, "Macy's");
  assert.equal(enriched[0].properties.name, undefined);
  assert.equal(enriched[1].properties.name, 'State St Lift');
  assert.equal(enriched[1].properties.building, "Macy's");
  assert.equal(enriched[2].properties.building, undefined);
});

test('accessDisplayName formats OSM names, matched buildings and bare kinds cleanly', () => {
  assert.equal(accessDisplayName({ kind: 'entrance', name: 'Block 37 North', building: 'Block 37' }), 'Block 37 North');
  assert.equal(accessDisplayName({ kind: 'entrance', building: "Macy's" }), "Entrance — Macy's");
  assert.equal(accessDisplayName({ kind: 'elevator', building: 'Blue Cross-Blue Shield Tower' }), 'Elevator — Blue Cross-Blue Shield Tower');
  assert.equal(accessDisplayName({ kind: 'station', building: 'Consumers Building' }), 'Station entrance — Consumers Building');
  assert.equal(accessDisplayName({ kind: 'elevator' }), 'Elevator');
});

test('the committed snapshot enriches access points with building names and passes the OSM audit', async () => {
  const id = await currentId(DATA_DIR);
  const { texts } = await readSnapshot(DATA_DIR, id);
  const parse = key => (texts[key] ? JSON.parse(texts[key]).features : []);
  const access = parse('access');
  const withBuilding = access.filter(f => f.properties.building);
  assert.ok(withBuilding.length >= 95, `expected >= 95 enriched access points, got ${withBuilding.length}`);
  assert.ok(withBuilding.some(f => f.properties.building === "Macy's"));

  const report = auditSnapshot({
    pedway: parse('pedway'),
    access,
    cta: parse('cta'),
    metra: parse('metra'),
    buildings: parse('buildings'),
    snapshotId: id,
  });
  assert.equal(report.snapshotId, id);
  assert.ok(report.pedway.rawComponents >= 2);
  assert.ok(report.pedway.bridgedGaps.length >= 1);
  assert.ok(report.pedway.disconnectedIslands.length >= 1);
  assert.equal(report.access.total, access.length);
  assert.equal(report.access.withBuilding, withBuilding.length);

  const md = formatAuditMarkdown(report);
  assert.match(md, /Pedway OSM Data Quality Audit/);
  assert.match(md, /Unmapped gaps bridged by the schematic/);
  assert.match(md, /Remaining disconnected Pedway pieces/);
  assert.match(md, /Entrances & lifts metadata quality/);
  assert.match(md, /https:\/\/www\.openstreetmap\.org\/node\//);
});
