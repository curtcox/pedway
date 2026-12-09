// Pure octilinear Pedway schematic layout and SVG renderer (docs/map-layers.md, "Pedway schematic").
// Shared by the browser's Diagram view (src/diagram-view.js) and scripts/pedway-schematic.mjs.

const LAT0 = 41.8837, LON0 = -87.6278, M_LAT = 111_320, M_LON = 111_320 * Math.cos(LAT0 * Math.PI / 180);
const toXY = ([lon, lat]) => [(lon - LON0) * M_LON, (lat - LAT0) * M_LAT];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const round6 = v => Math.round(v * 1e6) / 1e6;

const DIRS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
export const LEVEL_COLORS = Object.freeze({ below: '#1d5fa7', above: '#c25e00', street: '#2e7d32' });

const isOctilinear = (a, b) => {
  const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
  return dx === 0 || dy === 0 || dx === dy;
};

const ccw = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

function segmentsCross(p1, p2, p3, p4) {
  const d1 = ccw(p1, p2, p3), d2 = ccw(p1, p2, p4);
  const d3 = ccw(p3, p4, p1), d4 = ccw(p3, p4, p2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}

function pointStrictlyOnSegment(p, a, b) {
  if ((p[0] === a[0] && p[1] === a[1]) || (p[0] === b[0] && p[1] === b[1])) return false;
  if (ccw(a, b, p) !== 0) return false;
  return p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}

function angleDiff(a, b) {
  let d = Math.abs(a - b) % (2 * Math.PI);
  return d > Math.PI ? 2 * Math.PI - d : d;
}

// Liang-Barsky test: whether segment (x1,y1)-(x2,y2) intersects box [minX, minY, maxX, maxY].
export function segmentIntersectsBox(x1, y1, x2, y2, [minX, minY, maxX, maxY]) {
  const dx = x2 - x1, dy = y2 - y1;
  let t0 = 0, t1 = 1;
  const clip = (p, q) => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
    return true;
  };
  return clip(-dx, x1 - minX) && clip(dx, maxX - x1) && clip(-dy, y1 - minY) && clip(dy, maxY - y1);
}

const boxesOverlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

const centroid = g => {
  const ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
  return [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
};

function octilinearElbows(pa, pb) {
  const dx = pb[0] - pa[0], dy = pb[1] - pa[1];
  const m = Math.min(Math.abs(dx), Math.abs(dy));
  const sx = Math.sign(dx), sy = Math.sign(dy);
  return [
    [pa[0] + sx * m, pa[1] + sy * m],
    [pb[0] - sx * m, pb[1] - sy * m],
  ];
}

/**
 * Builds the contracted Pedway graph, lays it out on an octilinear integer grid,
 * routes edges cleanly along multiples of 45°, and places station and building
 * labels clear of both other labels and corridor lines.
 */
export function buildSchematic({
  pedway = [], access = [], cta = [], metra = [], buildings = [],
  snapshotId = '', attribution = '© OpenStreetMap contributors, ODbL 1.0',
  gap = 60, merge = 30, snap = 5, stationReach = 120, entranceReach = 20, cell = 58,
} = {}) {
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();

  // ---- 1. Graph from the Pedway ways ----
  const nodes = [];   // { id, xy, ll, stops, entrances, accessPoints, place, placeId, placeLl }
  const snapGrid = new Map();
  const snapKey = ([x, y]) => `${Math.floor(x / snap)},${Math.floor(y / snap)}`;
  function nodeAt(ll) {
    const xy = toXY(ll), [cx, cy] = snapKey(xy).split(',').map(Number);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const n of snapGrid.get(`${cx + dx},${cy + dy}`) ?? []) if (dist(n.xy, xy) <= snap) return n;
    }
    const n = { id: nodes.length, xy, ll, stops: [], entrances: 0, accessPoints: [], place: null, placeId: null, placeLl: null };
    nodes.push(n);
    const k = snapKey(xy);
    snapGrid.set(k, [...(snapGrid.get(k) ?? []), n]);
    return n;
  }

  let edges = [];
  for (const f of pedway) {
    const coords = f.geometry?.coordinates ?? [];
    for (let i = 1; i < coords.length; i++) {
      const a = nodeAt(coords[i - 1]), b = nodeAt(coords[i]);
      if (a !== b) edges.push({ a: a.id, b: b.id, length: dist(a.xy, b.xy), level: f.properties?.level ?? 'below', kind: f.properties?.kind ?? 'corridor', gap: false, steps: f.properties?.kind === 'steps', ways: [f.id], pts: [] });
    }
  }
  const rawCounts = { ways: pedway.length, nodes: nodes.length, edges: edges.length };

  // ---- 2. Join pieces within gap metres (unmapped passages through buildings) ----
  const parent = nodes.map((_, i) => i);
  const find = i => parent[i] === i ? i : (parent[i] = find(parent[i]));
  for (const e of edges) parent[find(e.a)] = find(e.b);
  const piecesBefore = new Set(nodes.map(n => find(n.id))).size;
  const candidates = [];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    if (find(i) === find(j)) continue;
    const d = dist(nodes[i].xy, nodes[j].xy);
    if (d <= gap) candidates.push({ a: i, b: j, d });
  }
  candidates.sort((p, q) => p.d - q.d);
  let gaps = 0;
  for (const c of candidates) {
    if (find(c.a) === find(c.b)) continue;
    parent[find(c.a)] = find(c.b);
    edges.push({ a: c.a, b: c.b, length: c.d, level: 'below', kind: 'gap', gap: true, steps: false, ways: [], pts: [] });
    gaps++;
  }
  const piecesAfter = new Set(nodes.map(n => find(n.id))).size;

  // ---- 3. Attach stations, entrances and named Pedway buildings ----
  const nearest = (ll, reach) => {
    const xy = toXY(ll);
    let best = null, bestD = reach;
    for (const n of nodes) { const d = dist(n.xy, xy); if (d <= bestD) { best = n; bestD = d; } }
    return best;
  };
  const stations = new Map();
  let stationsTotal = 0;
  for (const [system, list] of [['CTA', cta], ['Metra', metra]]) {
    for (const f of list.filter(item => item.properties?.pedway)) {
      stationsTotal++;
      const n = nearest(f.geometry.coordinates, stationReach);
      if (!n) continue;
      const key = `${system}:${f.properties.name}`;
      if (stations.has(key)) {
        const existing = stations.get(key);
        for (const line of f.properties.lines ?? []) if (!existing.lines.includes(line)) existing.lines.push(line);
        continue;
      }
      const stop = { id: f.id, name: f.properties.name, system, lines: [...(f.properties.lines ?? [])], ll: f.geometry.coordinates, node: n.id };
      stations.set(key, stop);
      n.stops.push(stop);
    }
  }
  for (const f of access) {
    const n = nearest(f.geometry.coordinates, entranceReach);
    if (n) {
      n.entrances++;
      n.accessPoints.push({
        id: f.id, name: f.properties?.name || null,
        ...(f.properties?.building ? { building: f.properties.building } : {}),
        kind: f.properties?.kind || 'entrance', ll: f.geometry.coordinates,
      });
    }
  }
  for (const f of buildings.filter(item => item.properties?.pedway && item.properties?.name)) {
    const ll = centroid(f.geometry);
    const n = nearest(ll, 40);
    if (n && !n.stops.length && !n.place) { n.place = f.properties.name; n.placeId = f.id; n.placeLl = ll; }
  }

  // ---- 4. Merge short edges and contract unmarked degree-2 chains ----
  const alias = new Map();
  const real = id => alias.has(id) ? real(alias.get(id)) : id;
  for (const e of [...edges].sort((p, q) => p.length - q.length)) {
    if (e.length >= merge) break;
    const a = nodes[real(e.a)], b = nodes[real(e.b)];
    if (a === b || (a.stops.length && b.stops.length) || dist(a.xy, b.xy) >= merge) continue;
    const [into, from] = b.stops.length || (b.place && !a.place) ? [b, a] : [a, b];
    if (!into.stops.length && !from.stops.length) into.xy = [(into.xy[0] + from.xy[0]) / 2, (into.xy[1] + from.xy[1]) / 2];
    into.stops.push(...from.stops);
    into.entrances += from.entrances;
    into.accessPoints.push(...from.accessPoints);
    if (!into.place && from.place) { into.place = from.place; into.placeId = from.placeId; into.placeLl = from.placeLl; }
    from.stops = []; from.entrances = 0; from.accessPoints = []; from.place = null; from.placeId = null; from.placeLl = null;
    alias.set(from.id, into.id);
  }
  edges = edges.map(e => ({ ...e, a: real(e.a), b: real(e.b) })).filter(e => e.a !== e.b);

  const keep = n => n.stops.length || n.entrances || n.place;
  function buildAdj() {
    const adj = new Map(nodes.map(n => [n.id, []]));
    edges.forEach((e, i) => { adj.get(e.a).push(i); adj.get(e.b).push(i); });
    return adj;
  }
  for (let changed = true; changed;) {
    changed = false;
    let adj = buildAdj();
    const dead = new Set();
    for (const n of nodes) {
      const list = adj.get(n.id);
      if (list.length === 1 && !keep(n) && edges[list[0]].length < 25) { dead.add(list[0]); changed = true; }
    }
    if (dead.size) { edges = edges.filter((_, i) => !dead.has(i)); adj = buildAdj(); }
    for (const n of nodes) {
      const list = adj.get(n.id);
      if (list.length !== 2 || keep(n)) continue;
      const [e1, e2] = list.map(i => edges[i]);
      if (!e1 || !e2 || e1 === e2 || (e1.level !== e2.level && !(e1.gap || e2.gap))) continue;
      const other1 = e1.a === n.id ? e1.b : e1.a, other2 = e2.a === n.id ? e2.b : e2.a;
      if (other1 === other2) continue;
      const pts1 = e1.a === other1 ? (e1.pts ?? []) : [...(e1.pts ?? [])].reverse();
      const pts2 = e2.a === n.id ? (e2.pts ?? []) : [...(e2.pts ?? [])].reverse();
      edges[list[0]] = {
        a: other1, b: other2, length: e1.length + e2.length,
        level: e1.gap ? e2.level : e1.level, kind: e1.kind === e2.kind ? e1.kind : 'corridor',
        gap: e1.gap || e2.gap, steps: Boolean(e1.steps || e2.steps),
        ways: [...new Set([...e1.ways, ...e2.ways])],
        pts: [...pts1, n.ll, ...pts2],
      };
      edges[list[1]] = null;
      edges = edges.filter(Boolean);
      adj = buildAdj();
      changed = true;
    }
  }
  const seenPairs = new Set();
  edges = edges.filter(e => {
    const k = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
    if (seenPairs.has(k)) return false;
    seenPairs.add(k);
    return true;
  });
  const used = new Set(edges.flatMap(e => [e.a, e.b]));
  const kept = nodes.filter(n => used.has(n.id));
  const byId = new Map(kept.map(n => [n.id, n]));

  // ---- 5. Octilinear integer grid layout ----
  const adjMap = new Map(kept.map(n => [n.id, []]));
  for (const e of edges) { adjMap.get(e.a).push({ to: e.b, edge: e }); adjMap.get(e.b).push({ to: e.a, edge: e }); }

  // Find connected components sorted largest first.
  const visited = new Set(), components = [];
  for (const n of kept) {
    if (visited.has(n.id)) continue;
    const comp = [], stack = [n.id];
    visited.add(n.id);
    while (stack.length) {
      const u = stack.pop();
      comp.push(u);
      for (const { to } of adjMap.get(u)) if (!visited.has(to)) { visited.add(to); stack.push(to); }
    }
    components.push(comp);
  }
  components.sort((a, b) => b.length - a.length);

  const pos = new Map();        // node id → [gx, gy] integer grid cell
  const occupied = new Map();   // "gx,gy" → node id
  const cellKey = ([gx, gy]) => `${gx},${gy}`;
  const geoGrid = n => [n.xy[0] / cell, n.xy[1] / cell];
  const targetSteps = e => Math.max(1, Math.min(4, Math.round(e.length / cell)));

  function placeNode(id, p) {
    if (pos.has(id)) occupied.delete(cellKey(pos.get(id)));
    pos.set(id, p);
    occupied.set(cellKey(p), id);
  }

  function nearestFreeCell(gx0, gy0) {
    const rx = Math.round(gx0), ry = Math.round(gy0);
    if (!occupied.has(`${rx},${ry}`)) return [rx, ry];
    for (let r = 1; r <= 20; r++) {
      let best = null, bestD = Infinity;
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = rx + dx, y = ry + dy;
        if (occupied.has(`${x},${y}`)) continue;
        const d = Math.hypot(x - gx0, y - gy0);
        if (d < bestD) { bestD = d; best = [x, y]; }
      }
      if (best) return best;
    }
    return [rx, ry];
  }

  // Score placing `nodeId` at integer cell `cand`, considering all already-placed neighbors and edges.
  function scoreCell(nodeId, cand, placedEdges) {
    const node = byId.get(nodeId);
    const ideal = geoGrid(node);
    let score = dist(cand, ideal) * 0.9;
    const neighbors = adjMap.get(nodeId).filter(({ to }) => pos.has(to));
    for (const { to, edge } of neighbors) {
      const pu = pos.get(to), nu = byId.get(to);
      if (!isOctilinear(pu, cand)) score += 22;
      const realA = Math.atan2(node.xy[1] - nu.xy[1], node.xy[0] - nu.xy[0]);
      const gridA = Math.atan2(cand[1] - pu[1], cand[0] - pu[0]);
      score += angleDiff(realA, gridA) * 7;
      score += Math.abs(dist(pu, cand) - targetSteps(edge)) * 1.4;
      for (const pe of placedEdges) {
        if (pe.a === nodeId || pe.b === nodeId || pe.a === to || pe.b === to) continue;
        if (segmentsCross(pu, cand, pos.get(pe.a), pos.get(pe.b))) score += 140;
      }
      for (const [oid, op] of pos) {
        if (oid === nodeId || oid === to) continue;
        if (pointStrictlyOnSegment(op, pu, cand)) score += 95;
      }
    }
    return score;
  }

  const placedEdges = [];
  for (const comp of components) {
    // Anchor at the station with highest degree, else highest-degree node in the component.
    const anchor = [...comp].sort((a, b) => {
      const na = byId.get(a), nb = byId.get(b);
      return (nb.stops.length - na.stops.length) || (adjMap.get(b).length - adjMap.get(a).length) || (a - b);
    })[0];
    const [ax, ay] = geoGrid(byId.get(anchor));
    placeNode(anchor, nearestFreeCell(ax, ay));

    const queue = [anchor];
    const queued = new Set([anchor]);
    while (queue.length) {
      const u = queue.shift();
      const nextList = adjMap.get(u)
        .filter(({ to }) => !pos.has(to))
        .sort((p, q) => (byId.get(q.to).stops.length - byId.get(p.to).stops.length) || (p.edge.length - q.edge.length));
      for (const { to, edge } of nextList) {
        if (pos.has(to)) continue;
        const pu = pos.get(u);
        const candidatesMap = new Map();
        const addCand = (gx, gy) => {
          const k = `${gx},${gy}`;
          if (!occupied.has(k) && !candidatesMap.has(k)) candidatesMap.set(k, [gx, gy]);
        };
        // Octilinear rays from every already-placed neighbor of `to`.
        const placedNeighbors = adjMap.get(to).filter(({ to: other }) => pos.has(other));
        for (const { to: other } of placedNeighbors) {
          const po = pos.get(other);
          for (const [dx, dy] of DIRS) for (let k = 1; k <= 5; k++) addCand(po[0] + dx * k, po[1] + dy * k);
        }
        // Fallback neighborhood around geographic grid position.
        const [gx0, gy0] = geoGrid(byId.get(to));
        const rx = Math.round(gx0), ry = Math.round(gy0);
        for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) addCand(rx + dx, ry + dy);
        if (!candidatesMap.size) addCand(...nearestFreeCell(gx0, gy0));

        let best = null, bestScore = Infinity;
        for (const cand of candidatesMap.values()) {
          const s = scoreCell(to, cand, placedEdges);
          if (s < bestScore) { bestScore = s; best = cand; }
        }
        placeNode(to, best);
        for (const { to: other, edge: incident } of placedNeighbors) placedEdges.push(incident);
        if (!queued.has(to)) { queued.add(to); queue.push(to); }
      }
    }
  }

  // Local integer grid refinement (coordinate descent).
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (const n of kept) {
      const cur = pos.get(n.id);
      let best = cur, bestScore = scoreCell(n.id, cur, edges);
      for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) {
        if (dx === 0 && dy === 0) continue;
        const cand = [cur[0] + dx, cur[1] + dy];
        if (occupied.has(cellKey(cand))) continue;
        const s = scoreCell(n.id, cand, edges);
        if (s + 0.05 < bestScore) { bestScore = s; best = cand; }
      }
      if (best !== cur) { placeNode(n.id, best); moved = true; }
    }
    if (!moved) break;
  }

  // ---- 6. Octilinear edge routing (straight when octilinear, 45° elbow otherwise) ----
  const routes = edges.map(e => {
    const pa = pos.get(e.a), pb = pos.get(e.b);
    if (isOctilinear(pa, pb)) return { edge: e, points: [pa, pb], bent: false };
    const [e1, e2] = octilinearElbows(pa, pb);
    const midGeo = [(byId.get(e.a).xy[0] + byId.get(e.b).xy[0]) / (2 * cell), (byId.get(e.a).xy[1] + byId.get(e.b).xy[1]) / (2 * cell)];
    const elbowScore = elbow => {
      let s = dist(elbow, midGeo);
      if (occupied.has(cellKey(elbow))) s += 60;
      for (const other of edges) {
        if (other === e || other.a === e.a || other.b === e.a || other.a === e.b || other.b === e.b) continue;
        const oa = pos.get(other.a), ob = pos.get(other.b);
        if (segmentsCross(pa, elbow, oa, ob)) s += 100;
        if (segmentsCross(elbow, pb, oa, ob)) s += 100;
      }
      return s;
    };
    const elbow = elbowScore(e1) <= elbowScore(e2) ? e1 : e2;
    return { edge: e, points: [pa, elbow, pb], bent: true };
  });

  // ---- 7. Convert grid units to SVG coordinates and place labels against lines + labels ----
  const STEP = 68, PAD = 180;
  const allPts = [...pos.values(), ...routes.flatMap(r => r.points)];
  const gMinX = allPts.length ? Math.min(...allPts.map(p => p[0])) : 0;
  const gMaxX = allPts.length ? Math.max(...allPts.map(p => p[0])) : 1;
  const gMinY = allPts.length ? Math.min(...allPts.map(p => p[1])) : 0;
  const gMaxY = allPts.length ? Math.max(...allPts.map(p => p[1])) : 1;
  const toSvg = ([gx, gy]) => [PAD + (gx - gMinX) * STEP, PAD + (gMaxY - gy) * STEP];
  const width = Math.max(480, (gMaxX - gMinX) * STEP + PAD * 2);
  const height = Math.max(360, (gMaxY - gMinY) * STEP + PAD * 2);

  const svgPos = new Map(kept.map(n => [n.id, toSvg(pos.get(n.id))]));
  const svgRoutes = routes.map(r => ({
    ...r,
    svgPoints: r.points.map(toSvg),
  }));
  const allSegments = [];
  for (const r of svgRoutes) {
    for (let i = 1; i < r.svgPoints.length; i++) {
      allSegments.push({ a: r.edge.a, b: r.edge.b, p1: r.svgPoints[i - 1], p2: r.svgPoints[i] });
    }
  }
  const allNodeSvg = kept.map(n => ({ id: n.id, pt: svgPos.get(n.id) }));

  const placedBoxes = [];
  let labelsClearOfLines = 0;

  // Test 8 compass label slots around (x, y); reject overlaps with placed labels and avoid lines/nodes.
  function placeLabel(nodeId, x, y, text, fontSize, offset) {
    const w = text.length * fontSize * 0.58 + 8, h = fontSize * 1.25;
    const slots = [
      { lx: x + offset, ly: y, anchor: 'start', bx: x + offset, by: y - h / 2, pref: 0 },
      { lx: x - offset, ly: y, anchor: 'end', bx: x - offset - w, by: y - h / 2, pref: 0.5 },
      { lx: x + offset, ly: y - offset * 0.9, anchor: 'start', bx: x + offset, by: y - offset * 0.9 - h / 2, pref: 1.5 },
      { lx: x + offset, ly: y + offset * 0.9, anchor: 'start', bx: x + offset, by: y + offset * 0.9 - h / 2, pref: 1.5 },
      { lx: x - offset, ly: y - offset * 0.9, anchor: 'end', bx: x - offset - w, by: y - offset * 0.9 - h / 2, pref: 2 },
      { lx: x - offset, ly: y + offset * 0.9, anchor: 'end', bx: x - offset - w, by: y + offset * 0.9 - h / 2, pref: 2 },
      { lx: x, ly: y - offset - h * 0.4, anchor: 'middle', bx: x - w / 2, by: y - offset - h * 0.9, pref: 2.5 },
      { lx: x, ly: y + offset + h * 0.5, anchor: 'middle', bx: x - w / 2, by: y + offset, pref: 2.5 },
    ];
    let best = null, bestScore = Infinity, bestHits = 0;
    for (const slot of slots) {
      const box = [slot.bx, slot.by, slot.bx + w, slot.by + h];
      if (placedBoxes.some(b => boxesOverlap(box, b))) continue;
      let lineHits = 0, nodeHits = 0;
      const padBox = [box[0] - 3, box[1] - 2, box[2] + 3, box[3] + 2];
      for (const seg of allSegments) {
        if (segmentIntersectsBox(seg.p1[0], seg.p1[1], seg.p2[0], seg.p2[1], padBox)) lineHits++;
      }
      for (const other of allNodeSvg) {
        if (other.id === nodeId) continue;
        if (other.pt[0] >= padBox[0] && other.pt[0] <= padBox[2] && other.pt[1] >= padBox[1] && other.pt[1] <= padBox[3]) nodeHits++;
      }
      const score = nodeHits * 100 + lineHits * 30 + slot.pref;
      if (score < bestScore) { bestScore = score; best = { x: slot.lx, y: slot.ly + fontSize * 0.34, anchor: slot.anchor, box, lineHits }; bestHits = lineHits; }
    }
    if (!best) return null;
    placedBoxes.push(best.box);
    if (bestHits === 0) labelsClearOfLines++;
    return best;
  }

  const stationText = n => n.stops.map(s => `${s.name} (${s.system === 'CTA' ? s.lines.join(', ') : 'Metra'})`).join(' · ');
  const stationNodes = kept.filter(n => n.stops.length).sort((a, b) => a.id - b.id);
  const placeNodes = kept.filter(n => n.place && !n.stops.length).sort((a, b) => a.id - b.id);
  const entranceNodes = kept.filter(n => n.entrances && !n.stops.length).sort((a, b) => a.id - b.id);

  const stationLabels = stationNodes.map(n => {
    const [x, y] = svgPos.get(n.id), text = stationText(n);
    return { node: n, x, y, text, at: placeLabel(n.id, x, y, text, 19, 18) };
  });
  const placeLabels = placeNodes.map(n => {
    const [x, y] = svgPos.get(n.id);
    return { node: n, x, y, text: n.place, at: placeLabel(n.id, x, y, n.place, 15, 12) };
  });

  // ---- 8. Metrics ----
  const countCrossings = where => {
    let count = 0;
    for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
      const e = edges[i], f = edges[j];
      if (e.a === f.a || e.a === f.b || e.b === f.a || e.b === f.b) continue;
      if (segmentsCross(where(e.a), where(e.b), where(f.a), where(f.b))) count++;
    }
    return count;
  };
  let routeCrossings = 0;
  for (let i = 0; i < allSegments.length; i++) for (let j = i + 1; j < allSegments.length; j++) {
    const s1 = allSegments[i], s2 = allSegments[j];
    if (s1.a === s2.a || s1.a === s2.b || s1.b === s2.a || s1.b === s2.b) continue;
    if (segmentsCross(s1.p1, s1.p2, s2.p1, s2.p2)) routeCrossings++;
  }
  const directOctilinear = routes.filter(r => !r.bent).length;
  const octilinearSegments = allSegments.filter(s => {
    const dx = Math.abs(s.p2[0] - s.p1[0]), dy = Math.abs(s.p2[1] - s.p1[1]);
    return dx < 0.01 || dy < 0.01 || Math.abs(dx - dy) < 0.01;
  }).length;
  const layoutMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started;

  const graph = {
    format: 'pedway-graph', version: 1, ...(snapshotId ? { snapshot: snapshotId } : {}), attribution,
    nodes: kept.map(n => ({
      id: n.id, ll: n.ll.map(round6), grid: pos.get(n.id),
      ...(n.stops.length ? { stops: n.stops.map(s => `${s.system}:${s.name}`) } : {}),
      ...(n.entrances ? { entrances: n.entrances } : {}),
      ...(n.place ? { place: n.place } : {}),
    })),
    edges: edges.map(e => ({
      a: e.a, b: e.b, m: Math.round(e.length), level: e.level,
      ...(e.gap ? { gap: true } : {}), ...(e.steps || e.kind === 'steps' ? { steps: true } : {}),
      ...(e.pts?.length ? { pts: e.pts.map(p => p.map(round6)) } : {}),
      ways: e.ways,
    })),
  };

  return {
    snapshotId, attribution, graph,
    layout: {
      width, height, legendY: height + 30, totalHeight: height + 96,
      nodes: kept.map(n => ({
        id: n.id, x: svgPos.get(n.id)[0], y: svgPos.get(n.id)[1], ll: n.ll,
        stops: n.stops, entrances: n.entrances, accessPoints: n.accessPoints,
        place: n.place, placeId: n.placeId, placeLl: n.placeLl,
      })),
      routes: svgRoutes, stationLabels, placeLabels, entranceNodes,
    },
    stats: {
      rawCounts, piecesBefore, piecesAfter, gaps,
      stationsPlaced: stations.size, stationsTotal,
      entrances: kept.reduce((s, n) => s + n.entrances, 0),
      entrancesTotal: access.length,
      merged: alias.size,
      nodes: kept.length, edges: edges.length,
      directOctilinear, totalSegments: allSegments.length, octilinearSegments,
      crossingsGeo: countCrossings(id => byId.get(id).xy),
      crossingsLayout: routeCrossings,
      stationLabelsPlaced: stationLabels.filter(l => l.at).length,
      stationLabelsTotal: stationLabels.length,
      placeLabelsPlaced: placeLabels.filter(l => l.at).length,
      placeLabelsTotal: placeLabels.length,
      labelsClearOfLines, layoutMs,
    },
  };
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const f1 = n => n.toFixed(1);

/** Renders a buildSchematic() result to a standalone accessible SVG string. */
export function renderSchematicSvg(schematic) {
  const { layout, snapshotId, attribution } = schematic;
  const { width, totalHeight, legendY, routes, stationLabels, placeLabels, entranceNodes, nodes } = layout;
  const byId = new Map(nodes.map(n => [n.id, n]));
  const pointsAttr = pts => pts.map(([x, y]) => `${f1(x)},${f1(y)}`).join(' ');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.round(width)} ${Math.round(totalHeight)}" font-family="system-ui, sans-serif">`,
    `<title>Chicago Pedway schematic</title>`,
    `<rect width="100%" height="100%" fill="#fbfaf7"/>`,
    ...routes.map(r => `<polyline points="${pointsAttr(r.svgPoints)}" fill="none" stroke="${LEVEL_COLORS[r.edge.level] ?? '#666'}" stroke-width="${r.edge.gap ? 5 : 9}" stroke-linecap="round" stroke-linejoin="round"${r.edge.gap ? ' stroke-dasharray="4 10"' : ''}/>`),
    ...entranceNodes.map(n => {
      const p = byId.get(n.id);
      return `<circle cx="${f1(p.x)}" cy="${f1(p.y)}" r="6" fill="#fff" stroke="#333" stroke-width="3"/>`;
    }),
    ...placeLabels.map(({ x, y, text, at }) => `<circle cx="${f1(x)}" cy="${f1(y)}" r="4.5" fill="#333"/>` + (at ? `<text x="${f1(at.x)}" y="${f1(at.y)}" text-anchor="${at.anchor}" font-size="15" fill="#444">${esc(text)}</text>` : '')),
    ...stationLabels.map(({ x, y, text, at }) => `<rect x="${f1(x - 11)}" y="${f1(y - 11)}" width="22" height="22" rx="5" fill="#fff" stroke="#111" stroke-width="4"/>` + (at ? `<text x="${f1(at.x)}" y="${f1(at.y)}" text-anchor="${at.anchor}" font-size="19" font-weight="600" fill="#111">${esc(text)}</text>` : '')),
    `<g font-size="19" fill="#333" transform="translate(30 ${Math.round(legendY)})">`,
    ...Object.entries(LEVEL_COLORS).map(([level, color], i) => `<line x1="${i * 210}" y1="0" x2="${i * 210 + 38}" y2="0" stroke="${color}" stroke-width="9" stroke-linecap="round"/><text x="${i * 210 + 48}" y="7">${level === 'below' ? 'Below ground' : level === 'above' ? 'Above ground' : 'Street level'}</text>`),
    `<line x1="640" y1="0" x2="680" y2="0" stroke="${LEVEL_COLORS.below}" stroke-width="5" stroke-dasharray="4 10"/><text x="690" y="7">Gap in the data</text>`,
    `<circle cx="880" cy="0" r="6" fill="#fff" stroke="#333" stroke-width="3"/><text x="896" y="7">Entrance</text>`,
    `<text x="0" y="45" font-size="15" fill="#555">Schematic, not to scale. ${esc(attribution)}.${snapshotId ? ` Snapshot ${esc(snapshotId)}.` : ''}</text></g>`,
    `</svg>`,
  ].join('\n');
}
