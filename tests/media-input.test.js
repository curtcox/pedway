import test from 'node:test';
import assert from 'node:assert/strict';
import { readExif, videoHasLocation, kindOfUrl, kindOfType, typeOfFile, extensionFor, baseType, nearbyPlaces, MAX_FILE_BYTES } from '../src/media-input.js';
import { cameraTime, newMediaId } from '../src/media.js';
import { fromChicagoWall, toChicagoWall, chicagoOffsetMinutes } from '../src/chicago-time.js';
import { maxSeconds } from '../src/media-capture.js';
import { normalizeMediaItem, LIMITS } from '../src/doc.js';
import { exifSegment, withExif } from './exif-fixture.js';

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

test('EXIF gives the camera’s time, its offset and where the photo was taken, in either byte order', () => {
  for (const little of [true, false]) {
    const read = readExif(withExif(JPEG, exifSegment({ time: '2026:11:28 17:05:09', offset: '-06:00', lat: 41.883861, lon: -87.626931, little })).buffer);
    assert.equal(read.time, '2026-11-28T17:05:09');
    assert.equal(read.offset, '-06:00');
    assert.ok(Math.abs(read.lat - 41.883861) < 1e-6 && Math.abs(read.lon - -87.626931) < 1e-6, JSON.stringify(read));
  }
  assert.deepEqual(readExif(withExif(JPEG, exifSegment({ time: '2026:11:28 17:05:09' })).buffer), { time: '2026-11-28T17:05:09' });
});

test('files without EXIF, or with damaged EXIF, give nothing rather than failing', () => {
  assert.deepEqual(readExif(JPEG.buffer), {});
  assert.deepEqual(readExif(new TextEncoder().encode('not a jpeg').buffer), {});
  assert.deepEqual(readExif(new ArrayBuffer(0)), {});
  const segment = exifSegment({ time: '2026:11:28 17:05:09', lat: 41.88, lon: -87.62 });
  const truncated = withExif(JPEG, segment).slice(0, 40);
  assert.doesNotThrow(() => readExif(truncated.buffer));
  assert.deepEqual(readExif(withExif(JPEG, exifSegment({ time: '0000:00:00 00:00:00' })).buffer), {}, 'an unset camera clock');
});

test('a camera time without an offset is read as Chicago time, across daylight saving', () => {
  assert.equal(cameraTime({ time: '2026-11-28T17:05:09', offset: '-06:00' }), '2026-11-28T17:05:09-06:00');
  assert.equal(cameraTime({ time: '2026-11-28T17:05:09' }), '2026-11-28T17:05:09-06:00');
  assert.equal(cameraTime({ time: '2026-07-04T21:30:00' }), '2026-07-04T21:30:00-05:00');
  assert.equal(cameraTime({}), null);
  assert.equal(chicagoOffsetMinutes(Date.UTC(2026, 0, 1)), -360);
  assert.equal(chicagoOffsetMinutes(Date.UTC(2026, 6, 1)), -300);
});

test('Chicago wall time and instants convert both ways', () => {
  assert.equal(fromChicagoWall('2026-11-28T17:05'), '2026-11-28T17:05:00-06:00');
  assert.equal(fromChicagoWall('2026-11-01T01:30'), '2026-11-01T01:30:00-05:00', 'the repeated hour reads as the first one');
  assert.equal(toChicagoWall('2026-11-28T23:05:00Z'), '2026-11-28T17:05');
  assert.equal(toChicagoWall('2026-07-05T02:30:00Z'), '2026-07-04T21:30');
  for (const wall of ['2026-03-07T23:59', '2026-03-08T03:00', '2026-12-31T23:59']) assert.equal(toChicagoWall(fromChicagoWall(wall)), wall);
  assert.throws(() => fromChicagoWall('tomorrow'), /Time must look like/);
  // Every converted time is one a media item accepts.
  assert.doesNotThrow(() => normalizeMediaItem({ id: 'n1', kind: 'text', at: 'dp3wq08p0', time: fromChicagoWall('2026-11-28T17:05'), text: 'x' }));
});

test('new media ids are short, valid and different', () => {
  const ids = new Set(Array.from({ length: 200 }, () => newMediaId()));
  assert.equal(ids.size, 200);
  for (const id of ids) assert.ok(/^[a-z0-9]+$/.test(id) && id.length <= LIMITS.mediaId, id);
  assert.equal(newMediaId(0, () => 0), 'm0000000');
});

// MP4 boxes: size, type, payload.
const box = (type, ...payload) => {
  const body = payload.flatMap(part => [...(typeof part === 'string' ? new TextEncoder().encode(part) : part)]);
  const size = 8 + body.length;
  return Uint8Array.from([(size >>> 24) & 0xff, (size >>> 16) & 0xff, (size >>> 8) & 0xff, size & 0xff, ...new TextEncoder().encode(type), ...body]);
};
const file = (...boxes) => Uint8Array.from(boxes.flatMap(b => [...b]));

test('videos that record where they were made are found, wherever the metadata says it', () => {
  const xyz = Uint8Array.from([0xa9, 0x78, 0x79, 0x7a, 0, 0, 0, 0]);
  assert.equal(videoHasLocation(file(box('ftyp', 'isom'), box('moov', box('udta', box('©xyz', '+41.8838-087.6269/')).subarray(0), xyz), box('mdat', 'xxxx'))), true);
  assert.equal(videoHasLocation(file(box('ftyp', 'qt  '), box('mdat', 'xxxx'), box('moov', box('meta', box('keys', 'mdta', 'com.apple.quicktime.location.ISO6709'))))), true, 'Apple’s key, with moov last');
  assert.equal(videoHasLocation(file(box('ftyp', '3gp4'), box('moov', box('udta', box('loci', '....'))))), true);
  assert.equal(videoHasLocation(file(box('ftyp', 'isom'), box('moov', box('mvhd', '....')), box('mdat', 'loci ISO6709'))), false, 'media bytes are not metadata');
  assert.equal(videoHasLocation(new TextEncoder().encode('not a video at all')), false);
  assert.equal(videoHasLocation(new Uint8Array(0)), false);
});

test('types, extensions and kinds come from files and links', () => {
  assert.equal(baseType('video/webm;codecs=vp8,opus'), 'video/webm');
  assert.equal(typeOfFile('', 'clip.MOV'), 'video/quicktime');
  assert.equal(typeOfFile('audio/mpeg', 'x.bin'), 'audio/mpeg');
  assert.equal(typeOfFile('', 'notes.txt'), '');
  assert.equal(extensionFor('audio/mp4'), 'm4a');
  assert.equal(extensionFor('video/webm;codecs=vp9'), 'webm');
  assert.equal(kindOfType('image/heic'), 'photo');
  assert.equal(kindOfType('application/pdf'), null);
  assert.equal(kindOfUrl('https://example.com/window.JPG'), 'photo');
  assert.equal(kindOfUrl('https://example.com/carols.mp3?x=1'), 'audio');
  assert.equal(kindOfUrl('https://youtu.be/abc'), 'video');
  assert.equal(kindOfUrl('https://www.youtube.com/watch?v=abc'), 'video');
  assert.equal(kindOfUrl('https://soundcloud.com/a/b'), 'audio');
  assert.equal(kindOfUrl('https://www.flickr.com/photos/a/1'), 'photo');
  assert.equal(kindOfUrl('https://example.com/story'), 'link');
  assert.equal(kindOfUrl('not a url'), 'link');
});

test('recordings stop in time to stay under the upload limit', () => {
  assert.equal(MAX_FILE_BYTES, 5 * 1024 * 1024);
  assert.ok(maxSeconds('video') >= 50 && maxSeconds('video') <= 70, String(maxSeconds('video')));
  assert.ok(maxSeconds('audio') >= 600, String(maxSeconds('audio')));
});

test('nearby places come nearest first, inside a building counts as there, and one object is listed once', () => {
  const macys = { type: 'Feature', id: 'w114824291', properties: { name: 'Macy’s' }, geometry: { type: 'Polygon', coordinates: [[
    [-87.627701, 41.884386], [-87.627676, 41.883332], [-87.626408, 41.883343], [-87.62644, 41.884394], [-87.627701, 41.884386]]] } };
  const macysPoint = { type: 'Feature', id: 'w114824291', properties: { name: 'Macy’s' }, geometry: { type: 'Point', coordinates: [-87.62693, 41.88386] } };
  const cafe = { type: 'Feature', id: 'n1', properties: { name: 'Café' }, geometry: { type: 'Point', coordinates: [-87.6262, 41.8839] } };
  const far = { type: 'Feature', id: 'n2', properties: { name: 'Far' }, geometry: { type: 'Point', coordinates: [-87.64, 41.88] } };
  const unnamed = { type: 'Feature', id: 'n3', properties: {}, geometry: { type: 'Point', coordinates: [-87.6269, 41.8838] } };
  const label = { type: 'Feature', id: 'l846', properties: { name: 'Not an OSM id' }, geometry: { type: 'Point', coordinates: [-87.6269, 41.8838] } };
  const found = nearbyPlaces([macysPoint, cafe, far, unnamed, label, macys], 41.8838, -87.6270);
  assert.deepEqual(found.map(place => [place.id, place.distance]), [['w114824291', 0], ['n1', 67]]);
  assert.deepEqual(nearbyPlaces([cafe], 41.8838, -87.6270, { within: 50 }), []);
  assert.equal(nearbyPlaces([...Array(30)].map((_, i) => ({ ...cafe, id: 'n' + (i + 10) })), 41.8838, -87.6270).length, 12);
});
