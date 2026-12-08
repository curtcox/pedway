// Pedway schematic: octilinear grid layout, line-aware label placement and SVG rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DATA_DIR, currentId, readSnapshot } from '../scripts/snapshots.mjs';
import { buildSchematic, renderSchematicSvg, segmentIntersectsBox } from '../src/schematic.js';

const current = await readSnapshot(DATA_DIR, await currentId());
const features = key => current.texts[key] ? JSON.parse(current.texts[key]).features : [];

test('segmentIntersectsBox tells crossing segments from disjoint ones', () => {
  const box = [10, 10, 30, 20];
  assert.equal(segmentIntersectsBox(0, 15, 40, 15, box), true, 'horizontal pass-through');
  assert.equal(segmentIntersectsBox(15, 0, 15, 30, box), true, 'vertical pass-through');
  assert.equal(segmentIntersectsBox(0, 0, 40, 30, box), true, 'diagonal pass-through');
  assert.equal(segmentIntersectsBox(0, 0, 5, 5, box), false, 'disjoint');
  assert.equal(segmentIntersectsBox(0, 25, 40, 25, box), false, 'parallel below');
});

test('buildSchematic lays out the committed snapshot on an octilinear grid with unique cells and no crossings', () => {
  const schematic = buildSchematic({
    pedway: features('pedway'),
    access: features('access'),
    cta: features('cta'),
    metra: features('metra'),
    buildings: features('buildings'),
    snapshotId: current.manifest.id,
    attribution: current.manifest.attribution,
  });
  const { stats, graph, layout } = schematic;
  assert.equal(graph.format, 'pedway-graph');
  assert.equal(graph.version, 1);
  assert.equal(graph.snapshot, current.manifest.id);
  assert.ok(stats.nodes > 50 && stats.edges > 50);
  // Every node gets its own integer grid cell.
  const cells = new Set(graph.nodes.map(n => n.grid.join(',')));
  assert.equal(cells.size, graph.nodes.length, 'no two diagram nodes share a grid cell');
  for (const n of graph.nodes) {
    assert.ok(Number.isInteger(n.grid[0]) && Number.isInteger(n.grid[1]), 'grid coordinates are integers');
  }
  // Every rendered segment is strictly octilinear (exact multiple of 45°).
  assert.equal(stats.octilinearSegments, stats.totalSegments, 'every rendered segment is strictly octilinear');
  assert.equal(stats.crossingsLayout, 0, 'no corridor crossings introduced');
  // Every station is placed and labelled without overlap.
  assert.ok(stats.stationsPlaced >= 12);
  assert.equal(stats.stationLabelsPlaced, stats.stationLabelsTotal, 'all stations labelled');
  assert.ok(stats.placeLabelsPlaced >= 45, 'most buildings labelled');
  assert.ok(stats.labelsClearOfLines >= Math.floor((stats.stationLabelsPlaced + stats.placeLabelsPlaced) * 0.7), 'most labels avoid crossing lines');
  assert.ok(layout.nodes.some(n => n.stops.some(s => s.name === 'Clark/Lake')));

  const svg = renderSchematicSvg(schematic);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<polyline /);
  assert.match(svg, /Clark\/Lake/);
  assert.match(svg, /OpenStreetMap/);
});

test('buildSchematic still works on snapshots without a buildings layer', () => {
  const schematic = buildSchematic({
    pedway: features('pedway'),
    access: features('access'),
    cta: features('cta'),
    metra: features('metra'),
    buildings: [],
    snapshotId: '2026-11-24',
  });
  assert.equal(schematic.stats.placeLabelsTotal, 0);
  assert.equal(schematic.stats.octilinearSegments, schematic.stats.totalSegments);
  assert.equal(schematic.stats.stationLabelsPlaced, schematic.stats.stationLabelsTotal);
});
