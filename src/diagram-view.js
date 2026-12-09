// Interactive Pedway schematic diagram panel (docs/map-layers.md, "Pedway schematic"):
// sits beside the map (or as a sheet on phones), reached from the Layers panel.
// Clicking a station, building or entrance on the diagram or in its list opens that place on the map.
import { element } from './kit.js';
import { buildSchematic, LEVEL_COLORS } from './schematic.js';
import { findPedwayRoute, formatDistance } from './routing.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PHONE = '(max-width: 767px)';

function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  if (text !== null) node.textContent = text;
  return node;
}

const f1 = n => n.toFixed(1);

function stationSummary(stops) {
  return stops.map(s => `${s.name} (${s.system === 'CTA' ? s.lines.join(', ') : 'Metra'})`).join(' · ');
}

function entranceLabel(node) {
  const named = node.accessPoints.find(p => p.name);
  if (named) return node.entrances > 1 ? `${named.name} (+${node.entrances - 1})` : named.name;
  const byBuilding = node.accessPoints.find(p => p.building);
  const kind = (byBuilding ?? node.accessPoints[0])?.kind;
  const base = kind === 'elevator' ? 'Elevator' : kind === 'station' ? 'Station entrance' : 'Entrance';
  if (byBuilding) return node.entrances > 1 ? `${base} — ${byBuilding.building} (+${node.entrances - 1})` : `${base} — ${byBuilding.building}`;
  return node.entrances > 1 ? `${base} (${node.entrances})` : base;
}

/**
 * container: element holding the map (#app).
 * loadData: async () => ({ pedway, access, cta, metra, buildings, graph, snapshotId, attribution })
 * onPick: ({ kind, id, title, detail, lat, lon }) => void
 * onOpen: optional () => void called when the panel opens (e.g. to close another side panel).
 * onRoute: optional (route, graph) => void called whenever walking directions update or clear.
 */
export function createDiagramView(map, { container, loadData, onPick, onOpen = null, onRoute = null }) {
  let schematic = null, routingGraph = null, loading = null, selectedId = null, returnFocus = null;
  let baseBox = null, viewBox = null, filterKind = 'station', activeRoute = null;

  const panel = element('aside', null, { id: 'diagram-panel', className: 'diagram-panel', hidden: '', 'aria-labelledby': 'diagram-title' });
  const head = element('div', null, { className: 'diagram-head' });
  const title = element('h2', 'Pedway diagram', { id: 'diagram-title' });
  const close = element('button', 'Close', { type: 'button', id: 'diagram-close', 'aria-label': 'Close the Pedway diagram' });
  head.append(title, close);

  const controls = element('div', null, { className: 'diagram-controls' });
  const zoomIn = element('button', 'Zoom in', { type: 'button', id: 'diagram-zoom-in' });
  const zoomOut = element('button', 'Zoom out', { type: 'button', id: 'diagram-zoom-out' });
  const zoomReset = element('button', 'Fit', { type: 'button', id: 'diagram-zoom-reset' });
  const status = element('p', '', { id: 'diagram-status', className: 'diagram-status', role: 'status', 'aria-live': 'polite' });
  controls.append(zoomIn, zoomOut, zoomReset);

  const stage = element('div', null, { className: 'diagram-stage', id: 'diagram-stage' });
  const legend = element('ul', null, { className: 'diagram-legend', 'aria-label': 'Diagram key' });
  for (const [cls, label] of [
    ['below', 'Below ground'], ['above', 'Above ground'], ['street', 'Street level'],
    ['gap', 'Gap in the data'], ['station', 'Station'], ['entrance', 'Entrance'],
  ]) {
    const item = element('li', null, { className: `diagram-key diagram-key-${cls}` });
    item.append(element('span', '', { className: 'diagram-key-mark', 'aria-hidden': 'true' }), element('span', label));
    legend.append(item);
  }

  // Interactive Pedway walking directions using the precomputed graph.json (or schematic graph).
  const routeDetails = element('details', null, { id: 'diagram-route-details', className: 'diagram-route' });
  const routeHeading = element('summary', 'Walking directions');
  const routeForm = element('div', null, { className: 'diagram-route-controls' });
  const fromSelect = element('select', null, { id: 'diagram-route-from', 'aria-label': 'Start place' });
  const toSelect = element('select', null, { id: 'diagram-route-to', 'aria-label': 'Destination place' });
  const fromLabel = element('label', null, { className: 'diagram-route-field', for: 'diagram-route-from' });
  fromLabel.append(element('span', 'From'), fromSelect);
  const toLabel = element('label', null, { className: 'diagram-route-field', for: 'diagram-route-to' });
  toLabel.append(element('span', 'To'), toSelect);
  const routeBtns = element('div', null, { className: 'diagram-route-actions' });
  const swapBtn = element('button', 'Swap', { type: 'button', id: 'diagram-route-swap', 'aria-label': 'Swap start and destination' });
  const stepFreeInput = element('input', null, { type: 'checkbox', id: 'diagram-route-stepfree' });
  const stepFreeLabel = element('label', null, { className: 'diagram-route-check', for: 'diagram-route-stepfree' });
  stepFreeLabel.append(stepFreeInput, element('span', 'Avoid stairs'));
  const clearBtn = element('button', 'Clear', { type: 'button', id: 'diagram-route-clear', hidden: '' });
  routeBtns.append(swapBtn, stepFreeLabel, clearBtn);
  const routeSummary = element('p', '', { id: 'diagram-route-summary', className: 'diagram-route-summary', role: 'status', 'aria-live': 'polite' });
  const routeSteps = element('ol', null, { id: 'diagram-route-steps', className: 'diagram-route-steps', hidden: '' });
  routeForm.append(fromLabel, toLabel, routeBtns, routeSummary, routeSteps);
  routeDetails.append(routeHeading, routeForm);

  const listWrap = element('div', null, { className: 'diagram-places' });
  const listHead = element('div', null, { className: 'diagram-places-head' });
  const filterSelect = element('select', null, { id: 'diagram-filter', 'aria-label': 'Show places in list' });
  for (const [value, text] of [['station', 'Stations'], ['building', 'Buildings'], ['entrance', 'Entrances'], ['all', 'All places']]) {
    filterSelect.append(element('option', text, { value }));
  }
  const filterLabel = element('label', null, { className: 'diagram-filter-label', for: 'diagram-filter' });
  filterLabel.append(element('span', 'Places'), filterSelect);
  listHead.append(filterLabel);
  const list = element('ul', null, { id: 'diagram-list', className: 'diagram-list' });
  listWrap.append(listHead, list);

  const note = element('p', 'Schematic, not to scale. Click a station, building or entrance to show it on the map.', { className: 'diagram-note' });
  panel.append(head, controls, status, stage, legend, routeDetails, listWrap, note);
  container.append(panel);

  let svgNode = null, routeOverlay = null;
  let targets = [];            // [{ nodeId, kind, id, title, detail, lat, lon }]
  let targetByNode = new Map();
  let routePointsByEdge = new Map(); // "minId-maxId" -> svgPoints

  function applyViewBox() {
    if (!svgNode || !viewBox) return;
    svgNode.setAttribute('viewBox', viewBox.map(v => v.toFixed(1)).join(' '));
  }
  function zoomBy(factor) {
    if (!viewBox || !baseBox) return;
    const [x, y, w, h] = viewBox;
    const minW = baseBox[2] / 5, maxW = baseBox[2];
    const nw = Math.max(minW, Math.min(maxW, w * factor));
    const nh = nw * (baseBox[3] / baseBox[2]);
    const cx = x + w / 2, cy = y + h / 2;
    const nx = Math.max(baseBox[0], Math.min(baseBox[0] + baseBox[2] - nw, cx - nw / 2));
    const ny = Math.max(baseBox[1], Math.min(baseBox[1] + baseBox[3] - nh, cy - nh / 2));
    viewBox = [nx, ny, nw, nh];
    applyViewBox();
  }
  zoomIn.onclick = () => zoomBy(0.7);
  zoomOut.onclick = () => zoomBy(1 / 0.7);
  zoomReset.onclick = () => { if (baseBox) { viewBox = [...baseBox]; applyViewBox(); } };

  function highlight(nodeId) {
    selectedId = nodeId;
    if (svgNode) {
      for (const el of svgNode.querySelectorAll('.diagram-selected')) el.classList.remove('diagram-selected');
      if (nodeId !== null) {
        const hit = svgNode.querySelector(`[data-node-id="${nodeId}"]`);
        hit?.classList.add('diagram-selected');
      }
    }
    for (const btn of list.querySelectorAll('button')) {
      btn.setAttribute('aria-current', btn.dataset.nodeId === String(nodeId) ? 'true' : 'false');
    }
  }

  function pick(target) {
    if (!target) return;
    highlight(target.nodeId);
    status.textContent = `Showing ${target.title} on the map.`;
    onPick(target);
    if (globalThis.matchMedia?.(PHONE).matches) setOpen(false);
  }

  function buildTargets(built) {
    const out = [];
    const mapByNode = new Map();
    for (const n of built.layout.nodes) {
      if (n.stops.length) {
        const first = n.stops[0];
        const target = {
          nodeId: n.id, kind: 'station', id: first.id,
          title: n.stops.map(s => s.name).join(' · '),
          detail: stationSummary(n.stops),
          lat: first.ll[1], lon: first.ll[0],
        };
        out.push(target); mapByNode.set(n.id, target);
      } else if (n.place) {
        const ll = n.placeLl ?? n.ll;
        const target = {
          nodeId: n.id, kind: 'building', id: n.placeId,
          title: n.place,
          detail: n.entrances ? `Building on the Pedway · ${n.entrances} entrance${n.entrances === 1 ? '' : 's'}` : 'Building on the Pedway',
          lat: ll[1], lon: ll[0],
        };
        out.push(target); mapByNode.set(n.id, target);
      } else if (n.entrances) {
        const first = n.accessPoints[0];
        const ll = first?.ll ?? n.ll;
        const target = {
          nodeId: n.id, kind: 'entrance', id: first?.id ?? null,
          title: entranceLabel(n),
          detail: 'Pedway entrance',
          lat: ll[1], lon: ll[0],
        };
        out.push(target); mapByNode.set(n.id, target);
      }
    }
    const order = { station: 0, building: 1, entrance: 2 };
    out.sort((a, b) => (order[a.kind] - order[b.kind]) || a.title.localeCompare(b.title));
    return { out, mapByNode };
  }

  function renderList() {
    const shown = filterKind === 'all' ? targets : targets.filter(t => t.kind === filterKind);
    list.replaceChildren(...shown.map(target => {
      const li = element('li');
      const btn = element('button', null, { type: 'button', className: 'diagram-list-item', 'data-node-id': String(target.nodeId) });
      if (selectedId === target.nodeId) btn.setAttribute('aria-current', 'true');
      btn.append(
        element('span', target.title, { className: 'diagram-list-title' }),
        element('span', target.detail, { className: 'diagram-list-detail' }),
      );
      btn.onclick = () => pick(target);
      li.append(btn);
      return li;
    }));
  }
  filterSelect.onchange = () => { filterKind = filterSelect.value; renderList(); };

  function populateRouteSelects() {
    const groups = [
      ['Stations', targets.filter(t => t.kind === 'station')],
      ['Buildings', targets.filter(t => t.kind === 'building')],
      ['Entrances', targets.filter(t => t.kind === 'entrance')],
    ];
    for (const select of [fromSelect, toSelect]) {
      const prev = select.value;
      select.replaceChildren(element('option', 'Choose a place…', { value: '' }));
      for (const [label, items] of groups) {
        if (!items.length) continue;
        const group = element('optgroup', null, { label });
        for (const item of items) group.append(element('option', item.title, { value: String(item.nodeId) }));
        select.append(group);
      }
      if (prev) select.value = prev;
    }
  }

  function renderRouteSvg(route) {
    if (!routeOverlay || !svgNode) return;
    routeOverlay.replaceChildren();
    for (const el of svgNode.querySelectorAll('.diagram-route-end')) el.classList.remove('diagram-route-end');
    if (!route?.reachable || !route.edges?.length) return;
    for (const e of route.edges) {
      const key = `${Math.min(e.from, e.to)}-${Math.max(e.from, e.to)}`;
      const pts = routePointsByEdge.get(key);
      if (!pts) continue;
      const points = pts.map(([x, y]) => `${f1(x)},${f1(y)}`).join(' ');
      routeOverlay.append(
        svgEl('polyline', { points, fill: 'none', stroke: '#ffffff', 'stroke-width': e.gap ? 10 : 15, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
        svgEl('polyline', { points, fill: 'none', stroke: '#d81b60', 'stroke-width': e.gap ? 6 : 10, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-dasharray': e.gap ? '5 9' : null, class: 'diagram-route-edge' }),
      );
    }
    for (const id of [route.from, route.to]) {
      svgNode.querySelector(`[data-node-id="${id}"]`)?.classList.add('diagram-route-end');
    }
  }

  function clearRoute() {
    activeRoute = null;
    fromSelect.value = '';
    toSelect.value = '';
    clearBtn.hidden = true;
    routeSummary.textContent = '';
    routeSteps.replaceChildren();
    routeSteps.hidden = true;
    renderRouteSvg(null);
    onRoute?.(null, routingGraph);
  }

  function updateRoute() {
    if (!routingGraph) return;
    const fromVal = fromSelect.value, toVal = toSelect.value;
    if (!fromVal || !toVal) {
      activeRoute = null;
      clearBtn.hidden = !fromVal && !toVal;
      routeSummary.textContent = '';
      routeSteps.replaceChildren();
      routeSteps.hidden = true;
      renderRouteSvg(null);
      onRoute?.(null, routingGraph);
      return;
    }
    const route = findPedwayRoute(routingGraph, Number(fromVal), Number(toVal), { avoidSteps: stepFreeInput.checked });
    activeRoute = route;
    clearBtn.hidden = false;
    if (!route.reachable) {
      routeSummary.textContent = route.message;
      routeSteps.replaceChildren();
      routeSteps.hidden = true;
      renderRouteSvg(null);
      onRoute?.(null, routingGraph);
      return;
    }
    const extras = [
      route.gaps ? `${route.gaps} unmapped gap${route.gaps === 1 ? '' : 's'} (${formatDistance(route.gapM)})` : null,
      route.stepsCount ? `${route.stepsCount} stair segment${route.stepsCount === 1 ? '' : 's'}` : null,
    ].filter(Boolean);
    routeSummary.textContent = route.totalM === 0
      ? `Already at ${route.fromName}.`
      : `${formatDistance(route.totalM)} (~${route.walkMin} min)${extras.length ? ` · ${extras.join(', ')}` : ''}.`;
    const nodeById = new Map(routingGraph.nodes.map(n => [n.id, n]));
    routeSteps.replaceChildren(...route.steps.map(step => {
      const li = element('li');
      const nodeId = step.toNodeId ?? step.nodeId;
      const btn = element('button', step.text, { type: 'button', className: 'diagram-route-step', 'data-step-kind': step.kind });
      btn.onclick = () => {
        const target = targetByNode.get(nodeId);
        if (target) return pick(target);
        const node = nodeById.get(nodeId);
        if (node) {
          onPick({ kind: 'junction', id: null, title: step.text, detail: 'Pedway corridor', lat: node.ll[1], lon: node.ll[0] });
          if (globalThis.matchMedia?.(PHONE).matches) setOpen(false);
        }
      };
      li.append(btn);
      return li;
    }));
    routeSteps.hidden = false;
    renderRouteSvg(route);
    onRoute?.(route, routingGraph);
  }
  fromSelect.onchange = updateRoute;
  toSelect.onchange = updateRoute;
  stepFreeInput.onchange = updateRoute;
  swapBtn.onclick = () => { const a = fromSelect.value; fromSelect.value = toSelect.value; toSelect.value = a; updateRoute(); };
  clearBtn.onclick = clearRoute;

  function renderSvg(built) {
    const { width, height, routes, stationLabels, placeLabels, entranceNodes, nodes } = built.layout;
    const byId = new Map(nodes.map(n => [n.id, n]));
    routePointsByEdge = new Map(routes.map(r => [`${Math.min(r.edge.a, r.edge.b)}-${Math.max(r.edge.a, r.edge.b)}`, r.svgPoints]));
    baseBox = [0, 0, width, height];
    viewBox = [...baseBox];
    const svg = svgEl('svg', {
      viewBox: baseBox.map(v => v.toFixed(1)).join(' '),
      class: 'diagram-svg',
      role: 'img',
      'aria-label': `Schematic diagram of the Chicago Pedway with ${built.stats.stationsPlaced} stations and ${built.stats.entrances} entrances`,
    });
    svg.append(svgEl('title', {}, 'Chicago Pedway schematic'));
    svg.append(svgEl('rect', { width: '100%', height: '100%', fill: '#fbfaf7' }));

    const edgeGroup = svgEl('g', { class: 'diagram-edges' });
    for (const r of routes) {
      edgeGroup.append(svgEl('polyline', {
        points: r.svgPoints.map(([x, y]) => `${f1(x)},${f1(y)}`).join(' '),
        fill: 'none',
        stroke: LEVEL_COLORS[r.edge.level] ?? '#666',
        'stroke-width': r.edge.gap ? 5 : 9,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
        'stroke-dasharray': r.edge.gap ? '4 10' : null,
      }));
    }
    svg.append(edgeGroup);
    routeOverlay = svgEl('g', { class: 'diagram-route-layer' });
    svg.append(routeOverlay);

    const nodeGroup = svgEl('g', { class: 'diagram-nodes' });
    for (const n of entranceNodes) {
      if (n.place) continue; // buildings with entrances render in placeLabels below
      const p = byId.get(n.id);
      const g = svgEl('g', { class: 'diagram-hit diagram-entrance', 'data-node-id': n.id });
      g.append(svgEl('circle', { cx: f1(p.x), cy: f1(p.y), r: 13, fill: 'transparent' }));
      g.append(svgEl('circle', { class: 'diagram-mark', cx: f1(p.x), cy: f1(p.y), r: 6, fill: '#fff', stroke: '#333', 'stroke-width': 3 }));
      nodeGroup.append(g);
    }
    for (const { node, x, y, text, at } of placeLabels) {
      const g = svgEl('g', { class: 'diagram-hit diagram-building', 'data-node-id': node.id });
      g.append(svgEl('circle', { cx: f1(x), cy: f1(y), r: 13, fill: 'transparent' }));
      g.append(svgEl('circle', { class: 'diagram-mark', cx: f1(x), cy: f1(y), r: node.entrances ? 6 : 4.5, fill: node.entrances ? '#fff' : '#333', stroke: '#333', 'stroke-width': node.entrances ? 3 : 0 }));
      if (at) g.append(svgEl('text', { x: f1(at.x), y: f1(at.y), 'text-anchor': at.anchor, 'font-size': 15, fill: '#333' }, text));
      nodeGroup.append(g);
    }
    for (const { node, x, y, text, at } of stationLabels) {
      const g = svgEl('g', { class: 'diagram-hit diagram-station', 'data-node-id': node.id });
      g.append(svgEl('rect', { class: 'diagram-mark', x: f1(x - 11), y: f1(y - 11), width: 22, height: 22, rx: 5, fill: '#fff', stroke: '#111', 'stroke-width': 4 }));
      if (at) g.append(svgEl('text', { x: f1(at.x), y: f1(at.y), 'text-anchor': at.anchor, 'font-size': 19, 'font-weight': 600, fill: '#111' }, text));
      nodeGroup.append(g);
    }
    svg.append(nodeGroup);

    // Drag to pan when zoomed in; click a marker/label to jump to that place on the map.
    let drag = null, dragged = false;
    svg.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !viewBox || !baseBox || viewBox[2] >= baseBox[2] - 1) return;
      drag = { x: event.clientX, y: event.clientY, box: [...viewBox] };
      dragged = false;
      svg.setPointerCapture?.(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      if (!drag) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (Math.hypot(dx, dy) > 4) dragged = true;
      const rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const scaleX = drag.box[2] / rect.width, scaleY = drag.box[3] / rect.height;
      const nx = Math.max(baseBox[0], Math.min(baseBox[0] + baseBox[2] - drag.box[2], drag.box[0] - dx * scaleX));
      const ny = Math.max(baseBox[1], Math.min(baseBox[1] + baseBox[3] - drag.box[3], drag.box[1] - dy * scaleY));
      viewBox = [nx, ny, drag.box[2], drag.box[3]];
      applyViewBox();
    });
    svg.addEventListener('pointerup', () => { drag = null; });
    svg.addEventListener('click', event => {
      if (dragged) { dragged = false; return; }
      const hit = event.target?.closest?.('[data-node-id]');
      if (!hit) return;
      pick(targetByNode.get(Number(hit.dataset.nodeId)));
    });

    svgNode = svg;
    stage.replaceChildren(svg);
  }

  async function ensureBuilt() {
    if (schematic) return schematic;
    if (!loading) {
      status.textContent = 'Building diagram…';
      loading = (async () => {
        const input = await loadData();
        const built = buildSchematic(input);
        schematic = built;
        routingGraph = input.graph?.format === 'pedway-graph' && input.graph.nodes?.length === built.graph.nodes.length ? input.graph : built.graph;
        const builtTargets = buildTargets(built);
        targets = builtTargets.out;
        targetByNode = builtTargets.mapByNode;
        renderSvg(built);
        populateRouteSelects();
        renderList();
        status.textContent = `${built.stats.stationsPlaced} stations, ${built.stats.placeLabelsTotal} buildings and ${built.stats.entrances} entrances on the Pedway.`;
        return built;
      })().catch(error => {
        loading = null;
        status.textContent = 'Could not build the Pedway diagram.';
        throw error;
      });
    }
    return loading;
  }

  function setOpen(open) {
    const wasOpen = !panel.hidden;
    if (open && !wasOpen) {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      onOpen?.();
    }
    panel.hidden = !open;
    map.invalidateSize();
    if (open) {
      void ensureBuilt().catch(() => {});
      close.focus();
    } else if (wasOpen && returnFocus?.isConnected) {
      returnFocus.focus();
      returnFocus = null;
    }
  }

  close.onclick = () => setOpen(false);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { event.preventDefault(); setOpen(false); }
  });

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    isOpen: () => !panel.hidden,
    ready: () => ensureBuilt(),
    clearRoute,
    get route() { return activeRoute; },
    get graph() { return routingGraph; },
    get schematic() { return schematic; },
  };
}
