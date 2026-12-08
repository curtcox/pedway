import test from 'node:test';
import assert from 'node:assert/strict';
import { type, normalizeFilter } from '../src/doc.js';
import { matches, filterMedia, timeRange, chicagoMidnight, chicagoMinutes, inDaytime, publisherKey, metresBetween, isFiltering } from '../src/media-filter.js';
import { encodeGeohash } from '../src/geo/geohash.js';

const MACYS = [41.88386, -87.62693], CLARK_LAKE = [41.88574, -87.63089];
const at = ([lat, lon]) => encodeGeohash(lat, lon, 9);
const item = (id, fields = {}) => ({ id, kind: 'text', at: at(MACYS), time: '2026-11-28T17:05:00-06:00', text: 'x', ...fields });
const items = [
  item('a', { kind: 'photo', src: { url: 'https://example.com/a.jpg' }, place: 'w114824291', level: 'street', by: { name: 'Alice', handle: 'alice' } }),
  item('b', { time: '2026-11-28T09:00:00-06:00', by: { name: 'Bob' } }),
  item('c', { kind: 'video', src: { url: 'https://example.com/c.mp4' }, at: at(CLARK_LAKE), time: '2026-11-27T23:30:00-06:00', level: 'pedway' }),
  item('d', { time: '2026-11-28T23:05Z' }),   // 17:05 in Chicago, written in UTC
];
const ids = (filter, context) => filterMedia(items, filter, context).map(value => value.id);

test('filters are checked like any other part of the map, and an empty one is left out', () => {
  assert.deepEqual(normalizeFilter({ kinds: ['video', 'photo'] }), { kinds: ['photo', 'video'] }, 'kinds in a fixed order');
  assert.deepEqual(normalizeFilter({ kinds: ['photo', 'audio', 'video', 'text', 'link'] }), {}, 'every kind is no filter');
  const doc = type.normalize({ src: '', map: { filter: {} } });
  assert.equal('filter' in doc.map, false);
  assert.deepEqual(type.normalize({ src: '', map: { filter: { when: 'today', level: 'pedway' } } }).map.filter, { when: 'today', level: 'pedway' });
  assert.deepEqual(normalizeFilter({ where: 'near', near: 'dp3wq08', r: 250 }), { where: 'near', near: 'dp3wq08', r: 250 });
  assert.deepEqual(normalizeFilter({ by: ['@alice', 'Bob', '@alice', ''] }), { by: ['@alice', 'Bob', ''] });
  const bad = [
    [{ kinds: [] }, /Filter kinds/], [{ kinds: ['gif'] }, /Filter kinds/], [{ when: 'year' }, /Filter when/],
    [{ when: 'today', from: '2026-11-28T00:00:00-06:00' }, /either when or from/],
    [{ from: '2026-11-28T00:00:00' }, /Filter from must look like/], [{ from: '2026-11-29T00:00Z', to: '2026-11-28T00:00Z' }, /before to/],
    [{ daytime: ['17:00'] }, /daytime/], [{ daytime: ['17:00', '17:00'] }, /daytime/], [{ daytime: ['24:00', '01:00'] }, /daytime/],
    [{ where: 'view' }, /Filter where/], [{ place: 'w1' }, /place exactly when/], [{ where: 'place' }, /place exactly when/],
    [{ where: 'place', place: 'Macys' }, /OpenStreetMap id/], [{ where: 'near', near: 'dp3wq08' }, /Filter r/],
    [{ where: 'near', near: 'zzzzz', r: 100 }, /outside the Chicago area/], [{ where: 'near', near: 'dp3wq08', r: 9 }, /Filter r/],
    [{ r: 100 }, /near and r exactly when/], [{ level: 'roof' }, /Filter level/], [{ by: [] }, /Filter by/],
    [{ by: Array.from({ length: 51 }, (_, i) => 'n' + i) }, /Filter by/], [{ mute: ['@bob'] }, /Unknown filter field: mute/],
  ];
  for (const [input, message] of bad) assert.throws(() => normalizeFilter(input), message, JSON.stringify(input));
});

test('kinds, levels and publishers narrow the list, and the list runs oldest first', () => {
  assert.deepEqual(ids({}), ['c', 'b', 'a', 'd'], 'oldest first; a tie is broken by id');
  assert.deepEqual(ids({ kinds: ['photo', 'video'] }), ['c', 'a']);
  assert.deepEqual(ids({ level: 'pedway' }), ['c']);
  assert.deepEqual(ids({ by: ['@alice', 'Bob'] }), ['b', 'a']);
  assert.deepEqual(ids({ by: [''] }), ['c', 'd'], 'items that name nobody');
  assert.equal(publisherKey({ name: 'Alice', handle: 'alice' }), '@alice');
  assert.equal(publisherKey({ name: 'Bob' }), 'Bob');
  assert.equal(publisherKey(undefined), '');
});

test('time ranges are Chicago days, whatever offset items were written with, across DST', () => {
  const now = Date.parse('2026-11-28T17:30:00-06:00');
  assert.deepEqual(ids({ when: 'today' }, { now }), ['b', 'a', 'd'], 'the 23:30 the night before is not today');
  assert.deepEqual(ids({ when: 'hour' }, { now }), ['a', 'd']);
  assert.deepEqual(ids({ when: 'week' }, { now }), ['c', 'b', 'a', 'd']);
  assert.deepEqual(ids({ when: 'week' }, { now: Date.parse('2026-11-28T12:00:00-06:00') }), ['c', 'b'], 'the last 7 days end now');
  assert.deepEqual(ids({ from: '2026-11-28T00:00:00-06:00', to: '2026-11-28T12:00:00-06:00' }), ['b']);
  assert.deepEqual(ids({ to: '2026-11-28T00:00:00-06:00' }), ['c'], 'an open start');
  // Chicago's midnight is 05:00 UTC in summer and 06:00 UTC in winter; the day DST ends has 25 hours.
  assert.equal(new Date(chicagoMidnight(Date.parse('2026-07-04T12:00:00-05:00'))).toISOString(), '2026-07-04T05:00:00.000Z');
  const [from, to] = timeRange({ when: 'today' }, Date.parse('2026-11-01T12:00:00-06:00'));
  assert.equal(new Date(from).toISOString(), '2026-11-01T05:00:00.000Z');
  assert.equal((to - from) / 3600e3, 25);
  // Just after midnight UTC is still the evening before in Chicago.
  assert.equal(new Date(chicagoMidnight(Date.parse('2026-11-29T01:00Z'))).toISOString(), '2026-11-28T06:00:00.000Z');
});

test('“at this time of day” matches across days, and a window can run past midnight', () => {
  assert.equal(chicagoMinutes('2026-11-28T23:05Z'), 17 * 60 + 5);
  assert.equal(chicagoMinutes('2026-07-04T22:05Z'), 17 * 60 + 5, 'summer time');
  assert.deepEqual(ids({ daytime: ['17:00', '18:00'] }), ['a', 'd']);
  assert.deepEqual(ids({ daytime: ['23:00', '10:00'] }), ['c', 'b']);
  assert.equal(inDaytime(60, ['23:00', '02:00']), true);
  assert.equal(inDaytime(2 * 60, ['23:00', '02:00']), false, 'the end is not included');
});

test('where: the view by default, the whole map, a place, or a radius around a point', () => {
  const inView = lat => lat < 41.885;   // Macy's is in view, Clark/Lake is not
  assert.deepEqual(ids({}, { inView }), ['b', 'a', 'd']);
  assert.deepEqual(ids({ where: 'all' }, { inView }), ['c', 'b', 'a', 'd']);
  assert.deepEqual(ids({ where: 'place', place: 'w114824291' }, { inView }), ['a']);
  const metres = metresBetween(MACYS, CLARK_LAKE);
  assert.ok(metres > 350 && metres < 450, `${metres} m from Macy's to Clark/Lake`);
  assert.deepEqual(ids({ where: 'near', near: at(CLARK_LAKE), r: 100 }, { inView }), ['c'], 'near ignores the view');
  assert.deepEqual(ids({ where: 'near', near: at(CLARK_LAKE), r: 500 }), ['c', 'b', 'a', 'd']);
  assert.equal(matches(items[2], {}, { inView: null }), true, 'without inView, the view does not count');
});

test('a filter hides markers unless it only widens the list to the whole map', () => {
  assert.equal(isFiltering({}), false);
  assert.equal(isFiltering({ where: 'all' }), false);
  assert.equal(isFiltering({ where: 'place', place: 'w1' }), true);
  assert.equal(isFiltering({ kinds: ['photo'] }), true);
});

test('viewer-side “only people I follow” keeps followed and own handles without changing map.filter', () => {
  assert.deepEqual(ids({}, { onlyFollowing: true, follows: ['alice'] }), ['a']);
  assert.deepEqual(ids({}, { onlyFollowing: true, follows: [], handle: 'alice' }), ['a']);
  assert.deepEqual(ids({}, { onlyFollowing: true, follows: ['bob'] }), []);
});
