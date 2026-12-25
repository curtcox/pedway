// Enriches Pedway access points (entrances, elevators, station entrances) with
// the containing or nearest named building from the downtown buildings layer
// (TASKS-done.md ^entrance-enrichment). Pure functions shared by build-data.mjs, the browser and audits.

/** Maximum distance (metres) from an access point to a named building wall. */
export const ACCESS_BUILDING_MAX_M = 15;
const ACCESS_KINDS = Object.freeze({ entrance: 'Entrance', elevator: 'Elevator', station: 'Station entrance' });
const toM = ([lon, lat]) => [lon * 82800, lat * 111000];

/** Point-to-segment distance in local Chicago metres. */
function segmentDistanceM(pt, a, b) {
  const [px, py] = toM(pt), [ax, ay] = toM(a), [bx, by] = toM(b);
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInRing(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (((yi > pt[1]) !== (yj > pt[1])) && (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}

/** Whether `[lon, lat]` lies inside a GeoJSON Polygon or MultiPolygon (excluding holes). */
export function pointInPolygon(pt, geometry) {
  if (!geometry) return false;
  const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
  return polys.some(rings => rings.length > 0 && pointInRing(pt, rings[0]) && !rings.slice(1).some(hole => pointInRing(pt, hole)));
}

/** Shortest distance in metres from `[lon, lat]` to any ring edge of a Polygon/MultiPolygon. */
export function distanceToPolygonM(pt, geometry) {
  const polys = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  let best = Infinity;
  for (const rings of polys) {
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) best = Math.min(best, segmentDistanceM(pt, ring[i - 1], ring[i]));
    }
  }
  return best;
}

function bboxOf(geometry) {
  const polys = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const rings of polys) for (const ring of rings) for (const [lon, lat] of ring) {
    if (lon < minLon) minLon = lon;
    if (lat < minLat) minLat = lat;
    if (lon > maxLon) maxLon = lon;
    if (lat > maxLat) maxLat = lat;
  }
  return [minLon, minLat, maxLon, maxLat];
}

function prepareBuildings(buildings) {
  return buildings
    .filter(b => b?.properties?.name && (b.geometry?.type === 'Polygon' || b.geometry?.type === 'MultiPolygon'))
    .map(b => ({ feature: b, name: b.properties.name, pedway: Boolean(b.properties.pedway), id: String(b.id ?? ''), box: bboxOf(b.geometry) }))
    .sort((a, b) => Number(b.pedway) - Number(a.pedway) || a.id.localeCompare(b.id));
}

/**
 * Finds the containing or nearest named building within `maxDistanceM` for an access point `[lon, lat]`.
 * Prefers containing buildings, then `pedway: true` buildings within 2 m of the closest wall.
 */
export function findAccessBuilding(pt, buildings, { maxDistanceM = ACCESS_BUILDING_MAX_M } = {}) {
  const list = Array.isArray(buildings) && buildings[0]?.box ? buildings : prepareBuildings(buildings ?? []);
  const padLon = maxDistanceM / 82800 + 1e-5, padLat = maxDistanceM / 111000 + 1e-5;
  for (const entry of list) {
    const [minLon, minLat, maxLon, maxLat] = entry.box;
    if (pt[0] < minLon || pt[0] > maxLon || pt[1] < minLat || pt[1] > maxLat) continue;
    if (pointInPolygon(pt, entry.feature.geometry)) return { name: entry.name, id: entry.id, inside: true, distanceM: 0 };
  }
  let best = null;
  for (const entry of list) {
    const [minLon, minLat, maxLon, maxLat] = entry.box;
    if (pt[0] < minLon - padLon || pt[0] > maxLon + padLon || pt[1] < minLat - padLat || pt[1] > maxLat + padLat) continue;
    const distanceM = distanceToPolygonM(pt, entry.feature.geometry);
    if (distanceM > maxDistanceM) continue;
    if (!best || distanceM < best.distanceM - 2 || (Math.abs(distanceM - best.distanceM) <= 2 && entry.pedway && !best.pedway)
      || (Math.abs(distanceM - best.distanceM) <= 2 && entry.pedway === best.pedway && distanceM < best.distanceM)) {
      best = { name: entry.name, id: entry.id, inside: false, distanceM: Math.round(distanceM * 10) / 10, pedway: entry.pedway };
    }
  }
  return best ? { name: best.name, id: best.id, inside: best.inside, distanceM: best.distanceM } : null;
}

/**
 * Returns a copy of `accessFeatures` with `properties.building` populated from the containing
 * or nearest named building whenever absent. Never overwrites OSM `properties.name`.
 */
export function enrichAccessFeatures(accessFeatures, buildingFeatures, { maxDistanceM = ACCESS_BUILDING_MAX_M } = {}) {
  const prepared = prepareBuildings(buildingFeatures ?? []);
  if (!prepared.length) return accessFeatures;
  return accessFeatures.map(feature => {
    if (feature.properties?.building || !feature.geometry?.coordinates) return feature;
    const match = findAccessBuilding(feature.geometry.coordinates, prepared, { maxDistanceM });
    if (!match) return feature;
    return { ...feature, properties: { ...feature.properties, building: match.name } };
  });
}

/** Human-readable label for an access point: its OSM name, else "Kind — Building", else "Kind". */
export function accessDisplayName(properties = {}) {
  const kind = ACCESS_KINDS[properties.kind] ?? 'Entrance';
  if (properties.name) return properties.name;
  if (properties.building) return `${kind} — ${properties.building}`;
  return kind;
}
