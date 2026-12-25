import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ids from '../src/identifiers.js';
import { slugify, topicChannel, topicName, parseChannel, parseTopic, parseRoomTopic, encodePost, decodePost } from '../src/channels.js';
import { normalizeMediaItem } from '../src/doc.js';

const ULID = '01JDZ4M6Q8R9S0T1V2W3X4Y5Z6';
const note = { id: 'n1', kind: 'text', at: 'dp3wmbx', time: '2026-11-28T17:05:00-06:00', text: 'Hi' };
const from = topic => normalizeMediaItem({ ...note, from: { topic, id: ULID } }).from.topic;

test('a topic channel is exactly what slugify makes, up to SubEtha’s 64-character topic names', () => {
  const longest = 'x'.repeat(ids.SLUG_MAX);
  assert.equal(`${ids.TOPIC_PREFIX}t-${longest}`.length, 64);
  for (const name of ['Lost & Found!', 'x'.repeat(200), '7 a.m. walkers', 'Café']) assert.match(topicChannel(name), ids.CHANNEL);
  for (const slug of ['a', 'lost-and-found', longest]) {
    assert.equal(slugify(slug), slug);
    assert.deepEqual(parseChannel(`t-${slug}`), { kind: 'topic', key: slug });
  }
  for (const slug of ['', 'Lost', '-lost', 'lost-', 'lost--found', 'lost_found', `${longest}x`]) {
    assert.doesNotMatch(`t-${slug}`, ids.CHANNEL, slug);
    assert.equal(parseChannel(`t-${slug}`), null, slug);
  }
});

test('documents, settings and channels agree on which topics are Pedway’s', () => {
  const channels = { good: ['p-w114824291', 'g-dp3wmbx', 's-dp3wq08p0', 't-regulars', `t-${'x'.repeat(ids.SLUG_MAX)}`],
    bad: ['p-Macys', 'p-w0', 'g-dp3', 'g-dp3wmba', 's-dp3wmbx', 't-Regulars', 't-a--b', `t-${'x'.repeat(ids.SLUG_MAX + 1)}`, 'profile', 'reminders'] };
  for (const channel of channels.good) {
    const topic = `@alice/pedway_${channel}`;
    assert.match(channel, ids.CHANNEL);
    assert.match(topic, ids.ROOM_TOPIC);
    assert.equal(from(topic), topic);
    assert.equal(parseRoomTopic(topic).channel, channel);
    assert.equal(ids.LOCATED_CHANNEL.test(channel), !channel.startsWith('t-'), channel);
  }
  for (const channel of channels.bad) {
    const topic = `@alice/pedway_${channel}`;
    assert.doesNotMatch(channel, ids.CHANNEL, channel);
    assert.doesNotMatch(topic, ids.ROOM_TOPIC, topic);
    assert.throws(() => from(topic), /needs a Pedway channel/, topic);
    assert.equal(parseRoomTopic(topic), null, topic);
  }
  // Posts can also be shared with followers, but that is no room.
  assert.equal(from('@alice/pedway_shared'), '@alice/pedway_shared');
  assert.match(ids.SHARED, ids.CHANNEL);
  assert.doesNotMatch('@alice/pedway_shared', ids.ROOM_TOPIC);
  assert.equal(parseTopic('@alice/pedway_shared').kind, ids.SHARED);
});

test('a post in the channel with the longest name is read back', () => {
  const topic = topicName('alice', topicChannel('x'.repeat(200)));
  const { message } = encodePost(note);
  assert.equal(decodePost({ id: ULID, topic, event: 'message', message })?.item.from.topic, topic);
});

test('handles, message ids, places and geohashes', () => {
  const cases = [
    [ids.HANDLE, ['a', 'alice', 'a-1', 'x'.repeat(39)], ['', '-a', 'a-', 'Alice', 'a_b', 'x'.repeat(40)]],
    [ids.MESSAGE_ID, [ULID, ULID.toLowerCase()], ['', ULID.slice(1), `${ULID.slice(1)}I`]],
    [ids.OSM_ID, ['n1', 'w114824291', 'r9'], ['w0', 'x1', 'w', 'node/1']],
    [ids.GEOHASH, ['d', 'dp3wmbx'], ['', 'dp3a', 'x'.repeat(13)]],
    [ids.PLACED_GEOHASH, ['dp3wm', 'dp3wmbxyz'], ['dp3w', 'dp3wa']],
    [ids.MAP_ID, ['p1', 'x'.repeat(16)], ['', 'a b', 'x'.repeat(17)]],
    [ids.ITEM_ID, ['m1', 'x'.repeat(32)], ['', 'x'.repeat(33)]],
  ];
  for (const [pattern, good, bad] of cases) {
    for (const value of good) assert.match(value, pattern);
    for (const value of bad) assert.doesNotMatch(value, pattern);
  }
});

// The grammar is written once (AGENTS.md): a copy elsewhere drifts, as doc.js and viewer-settings.js once did.
const FRAGMENTS = {
  'a SubEtha handle': /\{0,37\}/,
  'a message id (ULID)': /\[[^\]]*HJKMNP-TV/i,
  'an OpenStreetMap id': /\[(?:nwr|nrw|wnr|wrn|rnw|rwn)\]/,
  'a geohash': /\[(?:0-9|0123456789)(?:b-hjk|bcdefghjk)/,
  'a channel': /\[[pgst]{2,4}\]\)?-\(|pedway_\(/,
};
test('the identifier grammar is written only in src/identifiers.js', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url)), found = [];
  for (const dir of ['src', 'scripts']) {
    for (const file of await fs.readdir(path.join(root, dir), { recursive: true })) {
      if (!/\.m?js$/.test(file) || path.join(dir, file) === path.join('src', 'identifiers.js')) continue;
      const lines = (await fs.readFile(path.join(root, dir, file), 'utf8')).split('\n');
      lines.forEach((line, i) => {
        for (const [what, pattern] of Object.entries(FRAGMENTS)) if (pattern.test(line)) found.push(`${dir}/${file}:${i + 1} writes ${what}: import it from src/identifiers.js`);
      });
    }
  }
  assert.deepEqual(found, []);
});

test('the guard would have caught the copies it replaced', () => {
  const copies = ['/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/', '/^[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26}$/', '/^[nwr][1-9][0-9]{0,12}$/',
    '/^[0-9b-hjkmnp-z]{5,12}$/', '/^[0123456789bcdefghjkmnpqrstuvwxyz]{1,12}$/', '/^([pgst])-(.+)$/', '/pedway_(?:[pgst]-[A-Za-z0-9-]{1,54}|shared)$/'];
  for (const copy of copies) assert.ok(Object.values(FRAGMENTS).some(pattern => pattern.test(copy)), copy);
});
