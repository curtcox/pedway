import test from 'node:test';
import assert from 'node:assert/strict';
import { searchPlaces } from '../src/search-places.js';
import { DATA_LAYERS, SEARCH_LAYERS, SCHEMATIC_LAYERS, CORNER_LAYER, ENTRANCE_LAYER, schematicFeatures } from '../src/data-layers.js';
import { pinAt } from '../src/doc.js';

const point = (properties, lon = -87.63, lat = 41.88) => ({ properties, geometry: { type: 'Point', coordinates: [lon, lat] } });

test('search names pins, then stations, entrances and places, and skips what has no name', () => {
  const features = {
    cta: [point({ name: 'Clark/Lake', lines: ['Blue', 'Green'] })],
    metra: [point({ name: 'Millennium Station' })],
    access: [point({ kind: 'elevator', name: 'Block 37' }), point({ kind: 'entrance', building: 'Macy’s' }), point({ kind: 'station' })],
    poi: [point({ kind: 'cafe', name: 'Beans', pedway: true }), point({ kind: 'toilets' }), point({ kind: 'mystery', name: 'Odd' })],
  };
  const places = searchPlaces([pinAt(41.881, -87.631, { id: 'p1', label: 'Meet' }), pinAt(41.881, -87.631, { id: 'p2' })], key => features[key]);
  assert.deepEqual(places.map(place => place.detail), ['Pin on this map', 'CTA Blue, Green', 'Metra', 'Pedway elevator', 'Pedway entrance', 'Café, on the Pedway', 'mystery']);
  assert.equal(places[1].name, 'Clark/Lake');
  assert.match(places[4].name, /Macy’s/, 'an entrance goes by its building');
  assert.deepEqual([places[1].lat, places[1].lon], [41.88, -87.63]);
  assert.deepEqual(searchPlaces([], () => undefined), [], 'nothing loaded yet');
});

test('the data layers say what each is used for', () => {
  // Stations come first, so one wins over an entrance of the same name.
  assert.deepEqual(SEARCH_LAYERS, ['cta', 'metra', 'access', 'poi']);
  assert.deepEqual(SCHEMATIC_LAYERS, ['pedway', 'access', 'cta', 'metra', 'buildings']);
  assert.deepEqual([CORNER_LAYER, ENTRANCE_LAYER], ['intersections', 'access']);
  assert.deepEqual(schematicFeatures(key => [key]), { pedway: ['pedway'], access: ['access'], cta: ['cta'], metra: ['metra'], buildings: ['buildings'] });
  for (const role of ['corners', 'entrances']) assert.equal(DATA_LAYERS.filter(layer => layer[role]).length, 1, role);
});
