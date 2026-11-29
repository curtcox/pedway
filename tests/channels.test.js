import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify, placeChannel, areaChannel, topicChannel, topicName, parseTopic, channelOf, encodePost, decodePost, MAX_MESSAGE_BYTES } from '../src/channels.js';
import { normalizeMediaItem, type } from '../src/doc.js';

const ID = '01JD5Z8W3V6X0M3K9Q2T4R7B1C', OTHER = '01JD5Z8W3V6X0M3K9Q2T4R7B1D';
const photo = { id: 'm1', kind: 'photo', src: { url: 'https://example.com/a.jpg', type: 'image/jpeg' }, at: 'dp3wq08p0', level: 'street',
  place: 'w114824291', time: '2026-11-28T17:05:00-06:00', by: { name: 'Alice', handle: 'mallory' }, text: 'Holiday windows are up.' };
const envelope = (fields = {}) => ({ id: ID, time: 1764371100, event: 'message', topic: '@alice/pedway_p-w114824291', content_type: 'application/json',
  message: JSON.stringify(encodePost(photo).message ? JSON.parse(encodePost(photo).message) : {}), ...fields });

test('channels are topics of one name in each publisher’s own pedway namespace', () => {
  assert.equal(topicName('alice', placeChannel('w114824291')), '@alice/pedway_p-w114824291');
  assert.equal(topicName('alice', areaChannel('dp3wmbx')), '@alice/pedway_g-dp3wmbx');
  assert.equal(topicName('alice', topicChannel('Lost & Found!')), '@alice/pedway_t-lost-found');
  assert.equal(topicName('alice', 'profile'), '@alice/pedway_profile');
  assert.equal(slugify('  Café   Events — Block 37 '), 'cafe-events-block-37');
  assert.ok(topicName('alice', topicChannel('x'.repeat(200))).split('/')[1].length <= 64, 'long names are cut to fit');
  assert.throws(() => topicName('Alice', 'p-w1'), /lower-case/);
  assert.throws(() => topicName('-alice', 'p-w1'), /lower-case/);
  assert.throws(() => placeChannel('Macys'), /OpenStreetMap id/);
  assert.throws(() => areaChannel('dp3wm'), /7-character geohash/);
  assert.throws(() => topicChannel('!!!'), /needs a name/);
});

test('a topic says whose it is and which channel, and other topics are not channels', () => {
  assert.deepEqual(parseTopic('@alice/pedway_p-w114824291'), { handle: 'alice', channel: 'p-w114824291', kind: 'place', key: 'w114824291' });
  assert.deepEqual(parseTopic('@alice/pedway_g-dp3wmbx'), { handle: 'alice', channel: 'g-dp3wmbx', kind: 'area', key: 'dp3wmbx' });
  assert.deepEqual(parseTopic('@alice/pedway_t-lost-found'), { handle: 'alice', channel: 't-lost-found', kind: 'topic', key: 'lost-found' });
  assert.deepEqual(parseTopic('@alice/pedway_reminders'), { handle: 'alice', channel: 'reminders', kind: 'reminders', key: null });
  for (const topic of ['@alice/doorbell', '@alice/pedway-pro_p-w1', '@alice/pedway_p-Macys', '@alice/pedway_g-dp3', '@alice/pedway_t-Lost', 't_mfrggzdfmztwq2lknnwg23tpoa', 'pedway_p-w1'])
    assert.equal(parseTopic(topic), null, topic);
});

test('an item goes to its place’s channel, or to the area around it', () => {
  assert.equal(channelOf(photo), 'p-w114824291');
  assert.equal(channelOf({ ...photo, place: undefined }), 'g-dp3wq08');
  assert.throws(() => channelOf({ ...photo, place: undefined, at: 'dp3wq' }), /too rough/);
});

test('a post is the item as JSON, without the handle, with a readable title and tags', () => {
  const post = encodePost(photo, { placeName: "Macy's" });
  assert.equal(post.content_type, 'application/json');
  assert.equal(post.title, "Alice: Photo at Macy's");
  assert.deepEqual(post.tags, ['photo', 'p-w114824291', 'dp3wq08']);
  const body = JSON.parse(post.message);
  assert.deepEqual(body.by, { name: 'Alice' }, 'the handle comes from the topic, never the body');
  assert.equal('from' in body, false);
  assert.equal(JSON.parse(encodePost(photo, { re: OTHER }).message).re, OTHER);
  assert.equal(encodePost({ ...photo, by: { handle: 'alice' } }).title, 'Someone: Photo');
  assert.throws(() => encodePost(photo, { re: 'nope' }), /id of the message/);
  // A long link and 1,000 characters of text, three bytes each in UTF-8, pass the item's own limits but not SubEtha's.
  const long = { ...photo, src: { url: `https://example.com/${'a'.repeat(1900)}.jpg` }, text: '€'.repeat(1000) };
  assert.throws(() => encodePost(long), new RegExp(`at most ${MAX_MESSAGE_BYTES}`));
});

test('a post read back takes its publisher’s handle from the topic and records where it came from', () => {
  const post = decodePost(envelope());
  assert.equal(post.handle, 'alice');
  assert.equal(post.channel, 'p-w114824291');
  assert.deepEqual(post.item.by, { name: 'Alice', handle: 'alice' }, 'not mallory, whatever the body said');
  assert.deepEqual(post.item.from, { topic: '@alice/pedway_p-w114824291', id: ID });
  assert.deepEqual(normalizeMediaItem(post.item), post.item, 'it is a valid map item, ready to save');
  assert.equal(decodePost(envelope({ message: encodePost(photo, { re: OTHER }).message })).re, OTHER);
  const forged = JSON.stringify({ ...JSON.parse(encodePost(photo).message), by: { name: 'Bob', handle: 'bob' }, from: { topic: '@bob/pedway_p-w1', id: OTHER } });
  assert.deepEqual(decodePost(envelope({ message: forged })).item.from, { topic: '@alice/pedway_p-w114824291', id: ID });
  // Anything that is not a Pedway post is skipped, never shown.
  for (const bad of [null, envelope({ event: 'keepalive' }), envelope({ content_type: 'text/plain' }), envelope({ topic: '@alice/doorbell' }),
    envelope({ topic: '@alice/pedway_profile' }), envelope({ id: 'x' }), envelope({ message: '{' }), envelope({ message: '[1]' }),
    envelope({ message: JSON.stringify({ kind: 'photo' }) }), envelope({ message: JSON.stringify({ ...photo, re: 'x' }) }),
    envelope({ message: JSON.stringify({ ...photo, script: '<x>' }) })])
    assert.equal(decodePost(bad), null, JSON.stringify(bad)?.slice(0, 120));
});

test('a map can carry a community list of handles to follow, left out when empty', () => {
  assert.deepEqual(type.normalize({ src: '', map: { follow: ['alice', 'block-37', 'alice'] } }).map.follow, ['alice', 'block-37']);
  assert.equal('follow' in type.normalize({ src: '', map: { follow: [] } }).map, false);
  for (const follow of [['@alice'], ['Alice'], 'alice', Array.from({ length: 51 }, (_, i) => 'h' + i)])
    assert.throws(() => type.normalize({ src: '', map: { follow } }), /follow must be a list/, JSON.stringify(follow).slice(0, 40));
});
