import test from 'node:test';
import assert from 'node:assert/strict';
import { type, defaultMap, normalizeMediaItem, mediaLocation, LIMITS } from '../src/doc.js';
import { mediaUrl, mediaHost, mediaDetails, formatDuration, formatSize, publisherName, mediaTitle, linkCard, cardLabel } from '../src/media.js';
import { formatTime } from '../src/chicago-time.js';
import { toGeoJSON, fromGeoJSON, geoJSONMap, mergeMedia, skippedNote } from '../src/files.js';
import { config } from '../src/config.js';
import { createUrlState } from '../vendor/fragment-kit-v0.12.1/src/index.js';

// A real 256t CID: SHA-512 of 100 zero bytes, with its length prefix.
const CID = 'AAAAAABk8gb08O8JuQg38dFaB8bPS9KR2BdmP5-FoPxDQewZkQcZrVcbYQKjZq6EjNDxh9Da75EuBYmLgsNSE81JpF7o4A';
const photo = { id: 'm01JD5Z8W3V6X', kind: 'photo', src: { cid: CID, ext: 'jpg', type: 'image/jpeg', size: 812345 }, w: 1600, h: 1200,
  at: 'dp3wnph5u', level: 'pedway', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', by: { name: 'Alice', handle: 'alice' },
  text: 'Holiday windows are up.' };
const note = { id: 'n1', kind: 'text', at: 'dp3wn', time: '2026-11-28T23:05Z', text: 'Meet by the **clock**.' };
const clip = { id: 'v1', kind: 'video', src: { url: 'https://www.youtube.com/watch?v=abc', type: 'video/mp4' }, dur: 42.04, at: 'dp3wnph5v', time: '2026-11-29T09:00:00-06:00' };

test('a media item normalizes to itself, with only the fields it has', () => {
  assert.deepEqual(normalizeMediaItem(photo), photo);
  assert.deepEqual(normalizeMediaItem(note), note);
  assert.deepEqual(normalizeMediaItem(clip), { ...clip, dur: 42 });
  assert.deepEqual(normalizeMediaItem({ ...note, by: {} }), note, 'an empty publisher is dropped');
});

test('maps carry media, default to none, and older links without media still open', () => {
  assert.deepEqual(defaultMap().media, []);
  assert.deepEqual(type.normalize({ src: '', map: { pins: [] } }).map.media, []);
  const doc = type.normalize({ src: 'Windows', map: { media: [photo, note, clip] } });
  assert.equal(doc.map.media.length, 3);
  assert.equal(type.isDefault(doc), false);
  assert.deepEqual(type.normalize(doc), doc);
});

test('media items round-trip through a link', () => {
  const urlState = createUrlState({ config, type, location: null, history: null });
  const doc = type.normalize({ src: 'Windows', map: { media: [photo, note, clip] } });
  const intent = urlState.parse(urlState.build(doc).href);
  assert.deepEqual(intent.doc, doc);
});

test('media normalization rejects bad or hostile input', () => {
  const bad = [
    [{ ...photo, id: '<img>' }, /Media id/],
    [{ ...photo, id: 'x'.repeat(LIMITS.mediaId + 1) }, /Media id/],
    [{ ...photo, kind: 'hologram' }, /kind must be/],
    [{ ...photo, at: 'u4pruydqq' }, /outside the Chicago area/],
    [{ ...photo, at: 'dp3w' }, /at least 5/],
    [{ ...photo, time: 'yesterday' }, /time must look like/],
    [{ ...photo, time: '2026-11-28T17:05:00' }, /time must look like/, 'a time without its offset is ambiguous'],
    [{ ...photo, time: '2026-13-45T17:05:00Z' }, /time must look like/],
    [{ ...photo, src: undefined }, /needs a source/],
    [{ ...photo, src: { cid: 'not-a-cid' } }, /invalid HashBin CID/],
    [{ ...photo, src: { cid: CID, ext: 'JPG!' } }, /extension/],
    [{ ...photo, src: { cid: CID, type: 'audio/mpeg' } }, /is a photo but its type is audio\/mpeg/],
    [{ ...photo, src: { cid: CID, onload: 'x' } }, /Unknown media source field/],
    [{ ...photo, src: { url: 'javascript:alert(1)' } }, /must start with https/],
    [{ ...photo, src: { url: 'data:image/png;base64,AAAA' } }, /must start with https/],
    [{ ...photo, src: { url: 'https://user:secret@example.com/a.jpg' } }, /user name or password/],
    [{ ...photo, src: { url: 'https://example.com/' + 'a'.repeat(LIMITS.url) } }, /at most/],
    [{ ...photo, src: { url: 'not a url' } }, /not a valid link/],
    [{ ...clip, kind: 'link', src: { cid: CID } }, /needs a url, not a cid/],
    [{ ...photo, w: 0 }, /width/],
    [{ ...photo, h: 1.5 }, /height/],
    [{ ...clip, dur: -1 }, /duration/],
    [{ ...photo, level: 'roof' }, /level must be/],
    [{ ...photo, place: 'Macy’s' }, /place must be an OpenStreetMap id/],
    [{ ...photo, by: { name: 'x'.repeat(LIMITS.name + 1) } }, /longer than/],
    [{ ...photo, by: { handle: '@alice' } }, /handle/],
    [{ ...photo, by: { email: 'a@b.c' } }, /Unknown media publisher field/],
    [{ ...photo, text: 'x'.repeat(LIMITS.mediaText + 1) }, /longer than/],
    [{ ...note, text: '' }, /needs some/],
    [{ ...photo, from: '@alice/pedway_p-w114824291' }, /from must be an object/],
    [{ ...photo, from: { topic: '@alice/other', id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C' } }, /from needs a Pedway channel/],
    [{ ...photo, from: { topic: '@alice/pedway_p-w114824291', id: 'x' } }, /from needs a SubEtha message id/],
    [{ ...photo, from: { topic: '@alice/pedway_p-w114824291', id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', by: 'x' } }, /Unknown media from field: by/],
    [{ ...photo, shared: true }, /Unknown media field: shared\. If this map was made with a newer version/],
  ];
  for (const [input, message, why] of bad) assert.throws(() => normalizeMediaItem(input), message, why ?? JSON.stringify(input).slice(0, 80));
  assert.throws(() => type.normalize({ src: '', map: { media: [photo, photo] } }), /Media ids must be unique/);
  assert.throws(() => type.normalize({ src: '', map: { media: {} } }), /Media must be a list/);
  assert.throws(() => type.normalize({ src: '', map: { media: Array.from({ length: LIMITS.media + 1 }, (_, i) => ({ ...note, id: 'n' + i })) } }), /at most 200 media/);
});

test('a CID item points at HashBin’s content host; links point at themselves', () => {
  assert.equal(mediaUrl(photo), `https://256t.us/${CID}.jpg`);
  assert.equal(mediaHost(photo), '256t.us');
  assert.equal(mediaUrl({ ...photo, src: { cid: CID } }), `https://256t.us/${CID}`);
  assert.equal(mediaUrl(clip), 'https://www.youtube.com/watch?v=abc');
  assert.equal(mediaHost(clip), 'www.youtube.com');
  assert.equal(mediaUrl(note), null);
});

test('each link gets a card that says what it is and where it is, before anything loads', () => {
  const link = (url, extra = {}) => linkCard({ kind: 'link', src: { url, ...extra } });
  assert.deepEqual(linkCard(photo), { kind: 'hashbin', host: '256t.us', file: 'photo' });
  assert.equal(cardLabel(linkCard(photo)), 'Photo file on HashBin (256t.us)');
  assert.deepEqual(link('https://subetha.us/file/abc123.mp3'), { kind: 'attachment', host: 'subetha.us', file: 'audio' });
  assert.equal(link('https://subetha.us/alice/pedway_t-events').kind, 'link', 'only /file/ is an attachment');
  assert.deepEqual(link('https://example.com/a/b/clip.MP4?x=1'), { kind: 'file', host: 'example.com', file: 'video' });
  assert.deepEqual(link('https://example.com/get?id=7', { type: 'image/png' }), { kind: 'file', host: 'example.com', file: 'photo' });
  assert.equal(cardLabel(link('https://example.com/song.ogg')), 'Sound file on example.com');
  for (const [url, site] of [['https://www.youtube.com/watch?v=abc', 'YouTube'], ['https://youtu.be/abc', 'YouTube'], ['https://vimeo.com/1', 'Vimeo'],
    ['https://flic.kr/p/x', 'Flickr'], ['https://photos.app.goo.gl/x', 'Google Photos'], ['https://www.icloud.com/sharedalbum/#x', 'iCloud'],
    ['https://www.dropbox.com/s/x/a.jpg', 'Dropbox'], ['https://on.soundcloud.com/x', 'SoundCloud'], ['https://archive.org/details/x', 'Internet Archive']]) {
    assert.equal(link(url).site, site, url);
    assert.equal(link(url).kind, 'site', 'a site is a site even when the address ends like a file');
  }
  assert.equal(cardLabel(link('https://youtu.be/abc')), 'YouTube (youtu.be)');
  assert.equal(link('https://notyoutube.com/x').kind, 'link', 'a look-alike host is not the site');
  assert.equal(cardLabel(link('https://example.org/page')), 'Link to example.org');
  assert.equal(linkCard(note), null);
});

test('times show as Chicago clock time, whatever offset the item was written with', () => {
  assert.equal(formatTime('2026-11-28T17:05:00-06:00'), 'Sat, Nov 28, 2026, 5:05 PM');
  assert.equal(formatTime('2026-11-28T23:05Z'), 'Sat, Nov 28, 2026, 5:05 PM');
  assert.equal(formatTime('2026-07-04T21:30:00-05:00'), 'Sat, Jul 4, 2026, 9:30 PM', 'summer time');
  assert.equal(mediaTitle(photo), 'Photo, Sat, Nov 28, 2026, 5:05 PM');
});

test('sizes, durations and publishers read naturally', () => {
  assert.equal(formatDuration(42), '0:42');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.equal(formatSize(900), '900 bytes');
  assert.equal(formatSize(812345), '793 KB');
  assert.equal(formatSize(5 * 1024 ** 2), '5.0 MB');
  assert.equal(mediaDetails(photo), '1600 × 1200 · 793 KB');
  assert.equal(mediaDetails(clip), '0:42');
  assert.equal(mediaDetails(note), '');
  assert.equal(publisherName(photo.by), 'Alice (@alice)');
  assert.equal(publisherName({ handle: 'bob' }), '@bob');
  assert.equal(publisherName({ name: 'Carol' }), 'Carol');
  assert.equal(publisherName(undefined), '');
});

test('media goes out as GeoJSON points and comes back as the same items', () => {
  const doc = type.normalize({ src: 'Windows', map: { media: [photo, note, clip] } });
  const geojson = JSON.parse(JSON.stringify(toGeoJSON(doc)));
  assert.equal(geojson.features.length, 3);
  const [first] = geojson.features;
  assert.equal(first.id, photo.id);
  assert.equal(first.properties.name, 'Photo');
  assert.equal(first.properties.description, photo.text);
  assert.equal(first.properties.url, `https://256t.us/${CID}.jpg`);
  assert.equal(first.properties.time, photo.time);
  assert.equal(first.properties.place, 'w114824291');
  assert.equal(first.properties.publisher, 'Alice');
  const [lat, lon] = mediaLocation(photo);
  assert.deepEqual(first.geometry.coordinates, [Math.round(lon * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
  const read = fromGeoJSON(geojson);
  assert.deepEqual(read.pins, []);
  assert.deepEqual(read.media, doc.map.media, 'a coarse geohash (the note’s) survives too');
  assert.deepEqual(geoJSONMap(read, {}).map.media, doc.map.media);
});

test('damaged media in GeoJSON is left out and counted, never turned into a pin', () => {
  const geojson = toGeoJSON(type.normalize({ src: '', map: { media: [photo] } }));
  geojson.features.push({ type: 'Feature', id: 'bad', geometry: { type: 'Point', coordinates: [-87.63, 41.88] },
    properties: { pedwayMedia: { kind: 'photo', time: 'soon', src: { cid: CID } } } });
  const read = fromGeoJSON(geojson);
  assert.equal(read.media.length, 1);
  assert.equal(read.pins.length, 0);
  assert.equal(read.skipped.badMedia, 1);
  assert.equal(skippedNote(read.skipped), 'Left out 1 media item this version cannot read.');
});

test('adding imported media skips items already on the map and renames clashing ids', () => {
  const other = { ...note, text: 'Another note' };
  const { media, added, dropped } = mergeMedia([photo, note], [photo, other]);
  assert.equal(added, 1);
  assert.equal(dropped, 0);
  assert.deepEqual(media.map(item => item.id), [photo.id, 'n1', 'm3']);
  assert.equal(media[2].text, 'Another note');
  const full = Array.from({ length: LIMITS.media }, (_, i) => ({ ...note, id: 'n' + i, text: 'x' + i }));
  assert.deepEqual(mergeMedia(full, [photo]), { media: full, added: 0, dropped: 1 });
});
