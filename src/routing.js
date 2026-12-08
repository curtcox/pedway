// Pure Pedway graph routing and walking directions (docs/map-layers.md, "Pedway schematic").
// Works on any pedway-graph (loaded from the optional graph.json snapshot layer or buildSchematic).

const LAT0 = 41.8837, M_LAT = 111_320, M_LON = 111_320 * Math.cos(LAT0 * Math.PI / 180);
export const WALK_SPEED_MPS = 1.25; // ~75 m/min indoor walking speed

const LEVELS = { below: 'below ground', street: 'at street level', above: 'above street level' };

/** Straight-line distance in metres between two [lon, lat] points in downtown Chicago. */
export function distanceMeters([lon1, lat1], [lon2, lat2]) {
  return Math.round(Math.hypot((lon2 - lon1) * M_LON, (lat2 - lat1) * M_LAT));
}

/** Human-readable distance ("140 m" or "1.2 km"). */
export function formatDistance(metres) {
  const m = Math.max(0, Math.round(metres));
  if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${m} m`;
}

/** Human-readable label for a graph node, or null for an unnamed junction. */
export function nodeTitle(node) {
  if (!node) return null;
  if (node.stops?.length) return node.stops.map(s => (typeof s === 'string' ? s.replace(/^(CTA|Metra):/, '') : s.name)).join(' · ');
  if (node.place) return node.place;
  if (node.entrances) return node.entrances > 1 ? `Pedway entrances (${node.entrances})` : 'Pedway entrance';
  return null;
}

/** Shortest path on graph using Dijkstra. Returns { nodeIds, edges } or null. */
function shortestPath(nodesById, adj, fromId, toId, { avoidSteps = false, allowGaps = true, gapPenaltyM = 40 } = {}) {
  if (!nodesById.has(fromId) || !nodesById.has(toId)) return null;
  if (fromId === toId) return { nodeIds: [fromId], edges: [] };
  const dist = new Map([[fromId, 0]]);
  const prev = new Map();
  const visited = new Set();
  const queue = [{ id: fromId, d: 0 }];

  while (queue.length) {
    // Simple priority pull (graph has ~140 nodes, so linear scan is <0.05 ms).
    let bestIdx = 0;
    for (let i = 1; i < queue.length; i++) if (queue[i].d < queue[bestIdx].d) bestIdx = i;
    const { id: u, d } = queue.splice(bestIdx, 1)[0];
    if (visited.has(u)) continue;
    visited.add(u);
    if (u === toId) break;
    for (const step of adj.get(u) ?? []) {
      const e = step.edge;
      if (avoidSteps && e.steps) continue;
      if (!allowGaps && e.gap) continue;
      const cost = d + Math.max(1, e.m ?? 0) + (e.gap ? gapPenaltyM : 0);
      if (cost < (dist.get(step.to) ?? Infinity)) {
        dist.set(step.to, cost);
        prev.set(step.to, { from: u, edge: e, reverse: step.reverse });
        queue.push({ id: step.to, d: cost });
      }
    }
  }
  if (!prev.has(toId)) return null;
  const nodeIds = [toId];
  const edges = [];
  let cur = toId;
  while (cur !== fromId) {
    const p = prev.get(cur);
    const pts = p.edge.pts?.length ? (p.reverse ? [...p.edge.pts].reverse() : p.edge.pts) : [];
    edges.push({
      from: p.from, to: cur, m: p.edge.m ?? 0, level: p.edge.level ?? 'below',
      gap: Boolean(p.edge.gap), steps: Boolean(p.edge.steps), ways: p.edge.ways ?? [], pts,
    });
    nodeIds.push(p.from);
    cur = p.from;
  }
  nodeIds.reverse();
  edges.reverse();
  return { nodeIds, edges };
}

/**
 * Finds the shortest Pedway route between two graph nodes and formats step-by-step walking hints.
 * Options: { avoidSteps: false, allowGaps: true, gapPenaltyM: 40 }.
 */
export function findPedwayRoute(graph, fromId, toId, { avoidSteps = false, allowGaps = true, gapPenaltyM = 40 } = {}) {
  const nodes = graph?.nodes ?? [], graphEdges = graph?.edges ?? [];
  const nodesById = new Map(nodes.map(n => [n.id, n]));
  const start = nodesById.get(fromId), end = nodesById.get(toId);
  if (!start || !end) return { reachable: false, reason: 'not-found', message: 'Choose a start and destination on the Pedway.' };

  const straightLineM = distanceMeters(start.ll, end.ll);
  const fromName = nodeTitle(start) ?? 'Start', toName = nodeTitle(end) ?? 'Destination';
  if (fromId === toId) {
    return {
      reachable: true, from: fromId, to: toId, fromName, toName,
      nodeIds: [fromId], edges: [], totalM: 0, walkMin: 0, gaps: 0, gapM: 0, stepsCount: 0,
      levels: [], straightLineM: 0,
      steps: [{ kind: 'arrive', nodeId: fromId, m: 0, text: `Already at ${fromName}.` }],
    };
  }

  const adj = new Map(nodes.map(n => [n.id, []]));
  for (const edge of graphEdges) {
    adj.get(edge.a)?.push({ to: edge.b, edge, reverse: false });
    adj.get(edge.b)?.push({ to: edge.a, edge, reverse: true });
  }

  const path = shortestPath(nodesById, adj, fromId, toId, { avoidSteps, allowGaps, gapPenaltyM });
  if (!path) {
    if (avoidSteps) {
      const withSteps = shortestPath(nodesById, adj, fromId, toId, { avoidSteps: false, allowGaps, gapPenaltyM });
      if (withSteps) {
        const m = withSteps.edges.reduce((s, e) => s + e.m, 0);
        return {
          reachable: false, reason: 'steps-required', from: fromId, to: toId, fromName, toName, straightLineM, withStepsM: m,
          message: `No step-free Pedway route in the data (a route with stairs is ${formatDistance(m)}).`,
        };
      }
    }
    if (!allowGaps) {
      const withGaps = shortestPath(nodesById, adj, fromId, toId, { avoidSteps, allowGaps: true, gapPenaltyM });
      if (withGaps) {
        const m = withGaps.edges.reduce((s, e) => s + e.m, 0);
        return {
          reachable: false, reason: 'gap-required', from: fromId, to: toId, fromName, toName, straightLineM, withGapsM: m,
          message: `Requires crossing an unmapped gap (~${formatDistance(m)} total with gap).`,
        };
      }
    }
    return {
      reachable: false, reason: 'disconnected', from: fromId, to: toId, fromName, toName, straightLineM,
      message: `Not connected on the Pedway in OpenStreetMap (~${formatDistance(straightLineM)} straight line — walk at street level).`,
    };
  }

  const totalM = path.edges.reduce((s, e) => s + e.m, 0);
  const gapEdges = path.edges.filter(e => e.gap);
  const gapM = gapEdges.reduce((s, e) => s + e.m, 0);
  const stepsCount = path.edges.filter(e => e.steps).length;
  const levels = [...new Set(path.edges.map(e => e.level))];
  const walkMin = totalM === 0 ? 0 : Math.max(1, Math.round(totalM / (WALK_SPEED_MPS * 60)));

  // Collapse consecutive corridor edges of the same type & level into clear walking steps.
  const steps = [{ kind: 'start', nodeId: fromId, m: 0, text: `Start at ${fromName}` }];
  const edgeKind = e => (e.gap ? 'gap' : e.steps ? 'stairs' : 'walk');
  let run = null;
  const flush = () => {
    if (!run) return;
    const targetName = nodeTitle(nodesById.get(run.toNodeId));
    const via = [...new Set(run.via)].filter(name => name && name !== fromName && name !== targetName);
    const viaText = via.length ? ` via ${via.slice(0, 3).join(', ')}${via.length > 3 ? ` (+${via.length - 3})` : ''}` : '';
    const toText = targetName && run.toNodeId !== fromId ? ` to ${targetName}` : '';
    let text;
    if (run.kind === 'gap') {
      text = `Cross unmapped gap (~${formatDistance(run.m)})${toText} — follow building signs or street level`;
    } else if (run.kind === 'stairs') {
      text = `Take stairs (~${formatDistance(run.m)}, ${LEVELS[run.level] ?? run.level})${toText}`;
    } else {
      text = `Walk ~${formatDistance(run.m)} ${LEVELS[run.level] ?? run.level}${viaText}${toText}`;
    }
    steps.push({ kind: run.kind, level: run.level, m: run.m, fromNodeId: run.fromNodeId, toNodeId: run.toNodeId, via, text });
    run = null;
  };
  for (const e of path.edges) {
    const k = edgeKind(e);
    if (run && run.kind === k && (k === 'gap' || run.level === e.level)) {
      const mid = nodeTitle(nodesById.get(e.from));
      if (mid) run.via.push(mid);
      run.toNodeId = e.to;
      run.m += e.m;
    } else {
      flush();
      run = { kind: k, level: e.level, m: e.m, fromNodeId: e.from, toNodeId: e.to, via: [] };
    }
  }
  flush();
  steps.push({ kind: 'arrive', nodeId: toId, m: 0, text: `Arrive at ${toName}` });

  return {
    reachable: true, from: fromId, to: toId, fromName, toName,
    nodeIds: path.nodeIds, edges: path.edges, totalM, walkMin,
    gaps: gapEdges.length, gapM, stepsCount, levels, straightLineM, steps,
  };
}

/**
 * Geographic polyline segments for drawing a route on the Leaflet map.
 * Returns [{ gap, steps, level, latlngs: [[lat, lon], ...] }].
 */
export function routeLatLngs(route, graph) {
  if (!route?.reachable || !route.edges?.length) return [];
  const byId = new Map((graph?.nodes ?? []).map(n => [n.id, n]));
  const out = [];
  for (const e of route.edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const coords = [a.ll, ...(e.pts ?? []), b.ll].map(([lon, lat]) => [lat, lon]);
    out.push({ gap: e.gap, steps: e.steps, level: e.level, latlngs: coords });
  }
  return out;
}
