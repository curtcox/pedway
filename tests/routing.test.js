// Pedway graph.json snapshot layer and walking directions routing (docs/map-layers.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { DATA_DIR, currentId, readSnapshot } from '../scripts/snapshots.mjs';
import { DATA_LAYERS } from '../src/data-layers.js';
import { checkLayerText } from '../scripts/check-data.mjs';
import { findPedwayRoute, routeLatLngs, formatDistance, nodeTitle } from '../src/routing.js';

const current = await readSnapshot(DATA_DIR, await currentId());
const graph = JSON.parse(current.texts.graph);
const graphLayer = DATA_LAYERS.find(layer => layer.key === 'graph');

test('committed snapshot includes a valid pedway-graph layer', () => {
  assert.equal(graph.format, 'pedway-graph');
  assert.equal(graph.version, 1);
  assert.ok(graph.nodes.length >= 100);
  assert.ok(graph.edges.length >= 100);
  assert.deepEqual(checkLayerText(graphLayer, current.texts.graph), []);

  // Malformed graphs are rejected by checkLayerText.
  const bad = structuredClone(graph);
  bad.nodes[0].ll = [-74, 40.7];
  bad.edges[0].b = 999999;
  const errors = checkLayerText(graphLayer, JSON.stringify(bad)).join('\n');
  assert.match(errors, /outside Chicago/);
  assert.match(errors, /unknown endpoint/);
});

test('findPedwayRoute finds a walking route on the committed Pedway graph with steps and geometry', () => {
  const clark = graph.nodes.find(n => n.stops?.includes('CTA:Clark/Lake'));
  const lake = graph.nodes.find(n => n.stops?.includes('CTA:Lake'));
  assert.ok(clark && lake && clark.id !== lake.id, 'Clark/Lake and Lake are distinct nodes in the Pedway graph');
  const route = findPedwayRoute(graph, clark.id, lake.id);
  assert.equal(route.reachable, true);
  assert.ok(route.totalM > 100 && route.totalM < 2500, `route is ${route.totalM} m`);
  assert.ok(route.walkMin >= 1);
  assert.equal(route.nodeIds[0], clark.id);
  assert.equal(route.nodeIds.at(-1), lake.id);
  assert.equal(route.steps[0].kind, 'start');
  assert.equal(route.steps.at(-1).kind, 'arrive');
  assert.ok(route.steps.length >= 3);
  const segs = routeLatLngs(route, graph);
  assert.equal(segs.length, route.edges.length);
  for (const seg of segs) {
    assert.ok(seg.latlngs.length >= 2);
    for (const [lat, lon] of seg.latlngs) assert.ok(lat > 41.8 && lat < 41.95 && lon > -87.7 && lon < -87.5);
  }
  const same = findPedwayRoute(graph, clark.id, clark.id);
  assert.equal(same.reachable, true);
  assert.equal(same.totalM, 0);
  assert.equal(formatDistance(140), '140 m');
  assert.equal(formatDistance(1250), '1.3 km');
});

test('step-free, gap-avoiding and disconnected routing return clear hints', () => {
  const synthetic = {
    format: 'pedway-graph', version: 1,
    nodes: [
      { id: 1, ll: [-87.630, 41.885], grid: [0, 0], stops: ['CTA:Start'] },
      { id: 2, ll: [-87.629, 41.885], grid: [1, 0], place: 'Mid Building' },
      { id: 3, ll: [-87.628, 41.885], grid: [2, 0], stops: ['CTA:End'] },
      { id: 4, ll: [-87.627, 41.885], grid: [3, 0], place: 'Across Gap' },
      { id: 5, ll: [-87.635, 41.880], grid: [0, 5], place: 'Isolated' },
    ],
    edges: [
      { a: 1, b: 2, m: 60, level: 'below', steps: true, ways: ['w1'] },
      { a: 1, b: 3, m: 150, level: 'below', ways: ['w2'] },
      { a: 2, b: 3, m: 60, level: 'below', ways: ['w3'] },
      { a: 3, b: 4, m: 45, level: 'below', gap: true, ways: [] },
    ],
  };
  // Normal route takes the shorter 120 m path via stairs.
  const normal = findPedwayRoute(synthetic, 1, 3);
  assert.equal(normal.reachable, true);
  assert.equal(normal.totalM, 120);
  assert.equal(normal.stepsCount, 1);

  // Step-free avoids stairs and takes the 150 m corridor instead.
  const stepFree = findPedwayRoute(synthetic, 1, 3, { avoidSteps: true });
  assert.equal(stepFree.reachable, true);
  assert.equal(stepFree.totalM, 150);
  assert.equal(stepFree.stepsCount, 0);

  // When only a stair route exists (1 -> 2), avoidSteps explains the alternative.
  const blockedByStairs = findPedwayRoute({ ...synthetic, edges: [synthetic.edges[0]] }, 1, 2, { avoidSteps: true });
  assert.equal(blockedByStairs.reachable, false);
  assert.equal(blockedByStairs.reason, 'steps-required');
  assert.match(blockedByStairs.message, /No step-free Pedway route.*60 m/);

  // Gap required when allowGaps: false.
  const noGap = findPedwayRoute(synthetic, 3, 4, { allowGaps: false });
  assert.equal(noGap.reachable, false);
  assert.equal(noGap.reason, 'gap-required');
  assert.match(noGap.message, /unmapped gap/);

  // Disconnected component reports straight-line distance.
  const disconnected = findPedwayRoute(synthetic, 1, 5);
  assert.equal(disconnected.reachable, false);
  assert.equal(disconnected.reason, 'disconnected');
  assert.ok(disconnected.straightLineM > 400);
  assert.match(disconnected.message, /Not connected on the Pedway/);
});
