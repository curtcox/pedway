import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEvent, type, LIMITS } from '../src/doc.js';
import { eventTimeText, eventCalendar, calendarFileName, inOrder, isPast } from '../src/events.js';
import { toGeoJSON, fromGeoJSON, geoJSONMap, mergeEvents } from '../src/files.js';
import { encodeShare, decodeShare, shareName } from '../src/shares.js';

const EVENT = { id: 'e1', title: 'Lunch on the Pedway', start: '2026-12-12T12:00:00-06:00', end: '2026-12-12T13:30:00-06:00', at: 'dp3wq08p0',
  place: 'w114824291', md: 'Meet at the clock.', ch: 's-dp3wq08p0' };

test('events are checked like pins, with times that carry their offset', () => {
  assert.deepEqual(normalizeEvent(EVENT), EVENT);
  const { end, place, ch, md, ...plain } = EVENT;
  assert.deepEqual(normalizeEvent(plain), { ...plain, md: '' });
  assert.throws(() => normalizeEvent({ ...EVENT, title: '  ' }), /needs a title/);
  assert.throws(() => normalizeEvent({ ...EVENT, start: '2026-12-12 12:00' }), /start must look like/);
  assert.throws(() => normalizeEvent({ ...EVENT, end: '2026-12-12T11:00:00-06:00' }), /ends before it starts/);
  assert.throws(() => normalizeEvent({ ...EVENT, at: 'u4pruydqq' }), /outside the Chicago area/);
  assert.throws(() => normalizeEvent({ ...EVENT, ch: 't-trains' }), /channel/);
  assert.throws(() => normalizeEvent({ ...EVENT, md: 'x'.repeat(LIMITS.eventMd + 1) }), /longer than/);
  assert.throws(() => normalizeEvent({ ...EVENT, rsvp: true }), /rsvp/);
});

test('a map holds up to 100 events with unique ids, and says nothing of events when it has none', () => {
  const doc = type.normalize({ src: 'x', map: { events: [EVENT] } });
  assert.deepEqual(doc.map.events, [EVENT]);
  assert.equal('events' in type.normalize({ src: 'x' }).map, false);
  assert.throws(() => type.normalize({ src: 'x', map: { events: [EVENT, EVENT] } }), /unique/);
  assert.throws(() => type.normalize({ src: 'x', map: { events: Array.from({ length: 101 }, (_, i) => ({ ...EVENT, id: `e${i}` })) } }), /at most 100/);
});

test('an event’s time reads in Chicago time, its end without the date when it is the same day', () => {
  assert.equal(eventTimeText(EVENT), 'Sat, Dec 12, 2026, 12:00 PM to 1:30 PM');
  assert.equal(eventTimeText({ ...EVENT, end: '2026-12-13T01:00:00-06:00' }), 'Sat, Dec 12, 2026, 12:00 PM to Sun, Dec 13, 2026, 1:00 AM');
  assert.equal(eventTimeText({ ...EVENT, end: undefined }), 'Sat, Dec 12, 2026, 12:00 PM');
  const later = { ...EVENT, id: 'e2', start: '2026-12-20T12:00:00-06:00', end: undefined }, over = { ...EVENT, id: 'e0', start: '2026-01-01T12:00:00-06:00', end: undefined };
  const now = Date.parse('2026-12-07T12:00:00-06:00');
  assert.equal(isPast(over, now), true);
  assert.deepEqual(inOrder([later, over, EVENT], now).map(event => event.id), ['e1', 'e2', 'e0']);
});

test('Add to calendar makes an .ics file in the browser, escaped and folded', () => {
  const text = eventCalendar({ ...EVENT, title: 'Lunch; on, the Pedway', md: 'Line one\nLine two ' + 'x'.repeat(80) }, { place: "Macy's", link: 'https://curtcox.github.io/pedway/#v1.abc', now: 0 });
  const lines = text.split('\r\n');
  assert.ok(text.endsWith('\r\n'));
  assert.ok(lines.includes('DTSTART:20261212T180000Z'));
  assert.ok(lines.includes('DTEND:20261212T193000Z'));
  assert.ok(lines.includes('SUMMARY:Lunch\\; on\\, the Pedway'));
  assert.ok(lines.includes("LOCATION:Macy's"));
  assert.ok(lines.includes('URL:https://curtcox.github.io/pedway/#v1.abc'));
  assert.ok(lines.some(line => line.startsWith('DESCRIPTION:Line one\\nLine two')));
  assert.ok(lines.every(line => new TextEncoder().encode(line).length <= 75));
  assert.ok(lines.some(line => line.startsWith(' ')), 'the long description is folded');
  // No end: an hour.
  assert.ok(eventCalendar({ ...EVENT, end: undefined }, { now: 0 }).includes('DTEND:20261212T190000Z'));
  assert.equal(calendarFileName(EVENT), 'lunch-on-the-pedway.ics');
});

test('events travel through GeoJSON as pedwayEvent points', () => {
  const doc = type.normalize({ src: 'Events', map: { events: [EVENT] } });
  const read = fromGeoJSON(JSON.parse(JSON.stringify(toGeoJSON(doc))));
  assert.deepEqual(read.events, [EVENT]);
  assert.deepEqual(geoJSONMap(read).map.events, [EVENT]);
  const merged = mergeEvents([EVENT], [EVENT, { ...EVENT, title: 'Dinner' }]);
  assert.equal(merged.added, 1);
  assert.deepEqual(merged.events.map(event => event.id), ['e1', 'e2']);
  const broken = toGeoJSON(doc); broken.features[0].properties.pedwayEvent.start = 'soon';
  assert.equal(fromGeoJSON(broken).skipped.badEvent, 1);
});

test('an event can be shared as a post of its own kind', () => {
  const { id, ...event } = EVENT;
  const sent = encodeShare({ kind: 'event', id: 'm9', event: { ...event, md: 'x'.repeat(1200) }, link: '#v1.abc' });
  assert.equal(sent.title, 'Someone shared Event: Lunch on the Pedway');
  const found = decodeShare({ id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', topic: '@alice/pedway_p-w114824291', ...sent });
  assert.equal(found.share.event.md.length, 1000);
  assert.equal(found.share.cut, true);
  assert.equal(found.share.event.start, EVENT.start);
  assert.equal('id' in found.share.event, false);
  assert.equal(shareName(found.share), 'Event: Lunch on the Pedway');
});
