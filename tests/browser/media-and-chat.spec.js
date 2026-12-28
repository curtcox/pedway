import { test, expect } from '@playwright/test';
import { blankTiles, open, build, snapshot, popup, menu, openAddMedia } from './helpers.js';
import { computeCID } from '../../vendor/fragment-kit-v0.12.1/src/core/cid.js';

const ULID = n => `01JD5Z8W3V6X0M3K9Q2T4R7C${String(n).padStart(2, '0')}`.replace(/[ILOU]/g, 'A');
const VIEWER_KEY = 'pedway.viewer.v1';
const MACYS = { channel: 'p-w114824291', place: 'w114824291', title: "Macy's", lat: 41.88386, lon: -87.62693 };
const setViewer = (page, settings) => page.addInitScript(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [VIEWER_KEY, settings]);

function postEnvelope(id, handle, channel, item, extra = {}) {
  const { by, ...rest } = item;
  return { id, time: Math.floor(Date.now() / 1000) - 300, event: 'message', topic: `@${handle}/pedway_${channel}`, title: 'x', content_type: 'application/json',
    message: JSON.stringify({ ...rest, ...(by ? { by } : {}) }), ...extra };
}

async function fakeServices(context, { topics = {}, whoami = { handle: 'me' } } = {}) {
  const log = { posts: [], uploads: new Map(), retentions: [], polls: [] };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Message-Id, X-Cost-Micros' };
  await context.route('https://subetha.us/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (url.pathname === '/v1/whoami') return route.fulfill({ headers: cors, json: whoami });
    if (url.pathname.startsWith('/v1/topics/') && req.method() === 'PUT') {
      const name = decodeURIComponent(url.pathname.slice('/v1/topics/'.length)), { policy } = JSON.parse(req.postData());
      (topics[name] ??= { posts: [] }).status = policy.public_read ? 200 : 403;
      return route.fulfill({ headers: cors, json: { name, policy } });
    }
    if (req.method() === 'POST' && url.pathname === '/') {
      const body = JSON.parse(req.postData());
      if (req.headers()['x-dry-run'] === '1') return route.fulfill({ headers: cors, json: { price_microdollars: 100 } });
      log.posts.push(body);
      const env = { id: ULID(50 + log.posts.length), time: Math.floor(Date.now() / 1000), event: 'message', ...body };
      (topics[body.topic] ??= { status: 200, posts: [] }).posts.push(env);
      return route.fulfill({ headers: cors, json: env });
    }
    const names = decodeURIComponent(url.pathname).slice(1).replace(/\/json$/, '').split(',');
    if (url.searchParams.get('poll') === '1') {
      log.polls.push(names[0]);
      const topic = topics[names[0]];
      if (!topic) return route.fulfill({ status: 404, headers: cors, json: { error: 'not_found' } });
      if (topic.status === 403) return route.fulfill({ status: 403, headers: cors, json: { error: 'forbidden' } });
      return route.fulfill({ headers: cors, contentType: 'application/x-ndjson', body: topic.posts.map(p => JSON.stringify(p) + '\n').join('') });
    }
    return route.fulfill({ headers: cors, contentType: 'application/x-ndjson', body: '' });
  });
  await context.route('https://hashbin.org/**', async route => {
    const req = route.request(), url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (url.pathname === '/api/payments/calculate') return route.fulfill({ headers: cors, json: { cost_cents: 1 } });
    if (url.pathname === '/api/content' && req.method() === 'POST') {
      const bytes = req.postDataBuffer();
      const cid = await computeCID(new Uint8Array(bytes));
      const months = Number(url.searchParams.get('retention_months') ?? 3);
      log.retentions.push(months);
      const extended = log.uploads.has(cid);
      log.uploads.set(cid, bytes);
      const expiresAt = months === 12 ? '2027-12-09T00:00:00Z' : months === 1 ? '2027-01-09T00:00:00Z' : '2027-03-09T00:00:00Z';
      return route.fulfill({ status: extended ? 200 : 201, headers: cors, json: { cid, cost_cents: 1, expires_at: expiresAt } });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: 'not_found' } });
  });
  await context.route('https://256t.us/**', async route => {
    const url = new URL(route.request().url());
    const cid = url.pathname.slice(1).split('.')[0];
    const bytes = log.uploads.get(cid);
    if (!bytes) return route.fulfill({ status: 404, headers: cors });
    return route.fulfill({ status: 200, headers: cors, body: bytes });
  });
  const frameHtml = `<!doctype html><meta charset="utf-8"><title>devicebasedauth.org</title><script>
  let port = null, connected = false, manifest = null;
  const send = m => port.postMessage(m);
  const audiences = () => (manifest?.grants ?? []).map(g => g.aud);
  addEventListener('message', event => {
    if (event.data?.dba !== 'frame' || !event.ports[0]) return;
    port = event.ports[0];
    port.onmessage = async ({ data: m }) => {
      if (m.type === 'hello') return send({ type: 'ready', v: 1, embedder: event.origin, release: '1.2-test', storage: 'persistent' });
      if (m.type === 'status') return send({ type: 'status', state: connected ? 'active' : 'none', audiences: connected ? audiences() : [], grants: [], expires_at: 0, shared_origin: false });
      if (m.type === 'connect') { manifest = m.manifest; connected = true; send({ type: 'connected', audiences: audiences(), grants: [], expires_at: 0 }); return; }
      if (m.type === 'request') {
        const res = await fetch(m.url, { method: m.method, headers: m.headers, body: m.body });
        const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
        send({ type: 'head', id: m.id, status: res.status, headers });
        send({ type: 'chunk', id: m.id, bytes: new Uint8Array(await res.arrayBuffer()) });
        send({ type: 'end', id: m.id });
      }
    };
  });
  </script>`;
  await context.route('https://devicebasedauth.org/**', route => route.fulfill({ contentType: 'text/html', body: frameHtml }));
  return log;
}

const drawJpeg = page => page.evaluate(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 48; canvas.height = 36;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0f766e'; ctx.fillRect(0, 0, 48, 36);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return [...new Uint8Array(await blob.arrayBuffer())];
});

test.beforeEach(({ page }) => blankTiles(page));

test('C2 & M5: Follow from a map item popup, and filter by “Only people I follow” without writing to the link', async ({ page, context }) => {
  await fakeServices(context);
  const doc = {
    src: 'Media follow test',
    map: {
      view: { c: [MACYS.lat, MACYS.lon], z: 15 },
      media: [
        { id: 'm1', kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', by: { name: 'Alice', handle: 'alice' }, text: 'From Alice' },
        { id: 'm2', kind: 'text', at: 'dp3wq08p2', time: '2026-11-28T17:10:00-06:00', by: { name: 'Bob', handle: 'bob' }, text: 'From Bob' },
      ],
    },
  };
  await open(page);
  await open(page, await build(page, doc));
  await page.evaluate(() => pedway.media.open('m1'));
  const followBtn = popup(page).locator('.media-follow');
  await expect(followBtn).toHaveText('Follow @alice');
  await followBtn.click();
  await expect(followBtn).toHaveText('Following @alice');

  await page.locator('#media-panel-open').click();
  await page.locator('#media-filters summary').click();
  await expect(page.locator('#media-list li')).toHaveCount(2);
  await page.locator('#filter-following').check();
  await expect(page.locator('#media-list li')).toHaveCount(1);
  await expect(page.locator('#media-list')).toContainText('From Alice');
  // Viewer-side toggle never enters map.filter in the link.
  expect((await snapshot(page)).map.filter).toBeUndefined();
});

test('C5: Hide a kind across map media and channels, hide a map item, and export/import moderation lists', async ({ page, context }) => {
  await fakeServices(context);
  const doc = {
    src: 'Moderation test',
    map: {
      view: { c: [MACYS.lat, MACYS.lon], z: 17 },
      media: [
        { id: 'v1', kind: 'video', src: { url: 'https://video.example.com/clip.mp4' }, at: 'dp3wq08p0', time: '2026-11-28T17:05:00-06:00', text: 'A clip' },
        { id: 't1', kind: 'text', at: 'dp3wq08p2', time: '2026-11-28T17:10:00-06:00', text: 'A note' },
      ],
    },
  };
  await open(page);
  await open(page, await build(page, doc));
  await expect(page.locator('.media-marker')).toHaveCount(2);

  // Hide video kind in Moderation dialog.
  await menu(page, 'moderation-open');
  await page.locator('#moderation-hide-video').check();
  await page.keyboard.press('Escape');
  await expect(page.locator('.media-marker')).toHaveCount(1);

  // Hide the remaining map item on this device.
  await page.evaluate(() => pedway.media.open('t1'));
  await popup(page).locator('.media-hide').click();
  await expect(page.locator('.media-marker')).toHaveCount(0);
  // The map link still carries both items (viewer-side only).
  expect((await snapshot(page)).map.media).toHaveLength(2);

  // Import a moderation list file (manual preview + Merge confirmation).
  await menu(page, 'moderation-open');
  const fileJson = JSON.stringify({ pedway: 'moderation', v: 1, mutes: ['spammer'], hidden: [], hiddenItems: [], hiddenKinds: ['audio'] });
  await page.locator('#moderation-import-input').setInputFiles({ name: 'list.json', mimeType: 'application/json', buffer: Buffer.from(fileJson) });
  await expect(page.locator('#moderation-import-box')).toBeVisible();
  await expect(page.locator('#moderation-import-summary')).toContainText('1 muted person, 1 hidden media kind');
  await page.locator('#moderation-import-merge').click();
  await expect(page.locator('#moderation-mutes')).toContainText('@spammer');
  await expect(page.locator('#moderation-hide-video')).toBeChecked();
  await expect(page.locator('#moderation-hide-audio')).toBeChecked();
});

test('C3: Attach a photo (uploaded via DBA HashBin) or link in a channel, and open an area channel', async ({ page, context }) => {
  const log = await fakeServices(context);
  await setViewer(page, { handle: 'me' });
  await open(page);
  page.on('dialog', dialog => dialog.accept());

  // Open area channel from Channels dialog.
  await menu(page, 'channels-open');
  await page.locator('#channels-area-here').click();
  await expect(page.locator('#channel-dialog')).toBeVisible();
  await expect(page.locator('#channel-dialog h2')).toContainText('Area');

  // Attach and post a link.
  await page.locator('#channel-attach-link').click();
  await page.locator('#channel-link-url').fill('https://example.com/guide');
  await page.locator('#channel-text').fill('Pedway guide');
  await page.locator('#channel-send').click();
  await expect(page.locator('#channel-posts')).toContainText('Pedway guide');
  await expect(page.locator('#channel-posts')).toContainText('Link to example.com');

  // Attach and post a photo (uploads via DBA HashBin automatically).
  await page.locator('#channel-photo-input').setInputFiles({ name: 'pic.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await drawJpeg(page)) });
  await expect(page.locator('#channel-attach-preview')).toBeVisible();
  await page.locator('#channel-text').fill('Blue square photo');
  await page.locator('#channel-send').click();
  await expect(page.locator('#channel-posts')).toContainText('Blue square photo');
  expect(log.uploads.size).toBe(1);
  await page.keyboard.press('Escape');

  // Post an existing map media item directly to a channel from its popup.
  const doc = {
    src: 'Item to post',
    map: {
      view: { c: [MACYS.lat, MACYS.lon], z: 17 },
      media: [{ id: 'lnk1', kind: 'link', src: { url: 'https://example.com/map-item' }, at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', text: 'Shared from map' }],
    },
  };
  await open(page, await build(page, doc));
  await page.evaluate(() => pedway.media.open('lnk1'));
  await popup(page).locator('.media-post-channel').click();
  await expect(page.locator('#share-post-dialog')).toBeVisible();
  await page.locator('#share-post-send').click();
  await expect(page.locator('#channel-dialog')).toBeVisible();
  await expect(page.locator('#channel-posts')).toContainText('Shared from map');
});

test('C6: Host a shared room and open/join a hosted room with Follow on posts', async ({ page, context }) => {
  const roomTopic = '@alice/pedway_t-regulars';
  await fakeServices(context, {
    topics: {
      [roomTopic]: {
        status: 200,
        posts: [
          postEnvelope(ULID(1), 'alice', 't-regulars', { id: 'r1', kind: 'text', at: 'dp3wq', time: '2026-11-28T17:05:00-06:00', text: 'Welcome!' }, { topic: roomTopic, publisher: 'bob' }),
        ],
      },
    },
  });
  await setViewer(page, { handle: 'me' });
  await open(page);

  // Check hosted room setup section in a channel.
  await page.evaluate(place => pedway.channels.open(place), MACYS);
  await page.locator('#channel-host summary').click();
  await page.locator('#channel-host-publishers').fill('bob, carol');
  await expect(page.locator('#channel-host-policy')).toContainText('"allowed_publishers"');
  await expect(page.locator('#channel-host-policy')).toContainText('"@bob"');
  await page.keyboard.press('Escape');

  // Open a hosted room via #room= link, follow @bob from his post, and join the room.
  await open(page, `./#room=${roomTopic}`);
  await expect(page.locator('#channel-dialog h2')).toHaveText('#regulars: hosted room');
  await expect(page.locator('#channel-posts')).toContainText('Welcome!');
  await page.locator('.channel-follow-person').click();
  await expect(page.locator('#channel-state')).toContainText('Following @bob');
  await page.locator('#channel-join-room').click();
  await expect(page.locator('#channel-join-room')).toHaveText('Joined this room');
  await page.keyboard.press('Escape');
  await menu(page, 'channels-open');
  await expect(page.locator('#channels-rooms')).toContainText('#regulars (hosted by @alice)');
});

test('C7: Bulk Save filtered posts to map, and Archive my posts to HashBin into profile', async ({ page, context }) => {
  const log = await fakeServices(context, {
    topics: {
      '@me/pedway_p-w114824291': {
        status: 200,
        posts: [
          postEnvelope(ULID(1), 'me', 'p-w114824291', { id: 'p1', kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', text: 'My first post' }),
          postEnvelope(ULID(2), 'me', 'p-w114824291', { id: 'p2', kind: 'text', at: 'dp3wq08p2', place: 'w114824291', time: '2026-11-28T17:10:00-06:00', text: 'My second post' }),
        ],
      },
    },
  });
  await setViewer(page, { handle: 'me', posted: ['p-w114824291'] });
  await open(page);
  page.on('dialog', dialog => dialog.accept());

  // Open channel so the 2 posts are kept locally.
  await page.evaluate(place => pedway.channels.open(place), MACYS);
  await expect(page.locator('#channel-posts .channel-post')).toHaveCount(2);
  await page.keyboard.press('Escape');

  // Bulk Save to map from the Media panel.
  await page.locator('#media-panel-open').click();
  await page.locator('#media-filters summary').click();
  await page.locator('#filter-where').selectOption('all');
  await expect(page.locator('#media-save-posts')).toHaveText('Save 2 posts to map');
  await page.locator('#media-save-posts').click();
  await expect(page.locator('#media-bulk-status')).toContainText('Saved 2 posts to this map');
  expect((await snapshot(page)).map.media).toHaveLength(2);
  await page.locator('#media-panel-close').click();

  // Archive my posts to HashBin from Channels dialog -> updates profile archive CID.
  await menu(page, 'channels-open');
  await page.locator('#profile-archive').click();
  await expect(page.locator('#profile-state')).toContainText('Archived 2 posts to HashBin');
  await expect(page.locator('#profile-archive-open')).toBeVisible();
  expect(log.uploads.size).toBe(1);

  // Open the archived map from the profile's button -> loads the 2 archived posts as a map!
  await page.locator('#profile-archive-open').click();
  await expect(page.locator('#map-title')).toHaveValue('@me’s Pedway archive');
  expect((await snapshot(page)).map.media.map(item => item.id)).toEqual(['p1', 'p2']);
});

test('SH + HashBin via DBA: Save short #<cid> link in Share dialog and share a long map to a channel', async ({ page, context }) => {
  const log = await fakeServices(context);
  await setViewer(page, { handle: 'me' });
  const doc = {
    src: 'DBA HashBin Map',
    map: {
      view: { c: [MACYS.lat, MACYS.lon], z: 16 },
      pins: [{ id: 'p1', at: 'dp3wq08p0', label: 'Meet here', icon: 'star', color: '#c0392b', md: 'By the **Macy’s** doors.' }],
    },
  };
  await open(page);
  await open(page, await build(page, doc));
  page.on('dialog', dialog => dialog.accept());

  // 1. Save short link (HashBin) in Share dialog.
  await page.locator('#share-open').click();
  await expect(page.locator('#share-hashbin')).toBeVisible();
  await page.locator('#share-hashbin').click();
  await expect(page.locator('#share-status')).toHaveText('Short link ready.');
  const shortHref = await page.locator('#share-link').inputValue();
  const shortHash = new URL(shortHref).hash;
  expect(shortHash).toMatch(/^#[A-Za-z0-9_-]{8,}$/);
  expect(shortHash.startsWith('#v1.')).toBe(false);
  expect(log.uploads.size).toBe(1);
  await page.keyboard.press('Escape');

  // Opening the short #<cid> link loads back the exact same map read-only from 256t.us.
  await open(page, `./${shortHash}`);
  await expect(page.locator('#map-title')).toHaveValue('DBA HashBin Map');
  expect((await snapshot(page)).map.pins.map(p => p.label)).toEqual(['Meet here']);

  // 2. Build a long map whose #v1. fragment exceeds SubEtha's 4,096-byte message limit.
  const longPins = Array.from({ length: 45 }, (_, i) => ({
    id: `p${i + 1}`,
    at: 'dp3wq08p0',
    label: `Stop ${i + 1} with unique token ${Math.sin(i + 1).toString(36).slice(2)}`,
    icon: 'pin',
    color: '#c0392b',
    md: `Unique details for stop ${i + 1}: ` + Array.from({ length: 18 }, (_, j) => ((i * 73 + j * 37) % 997).toString(36)).join(' '),
  }));
  const longDoc = { src: 'Very long Pedway tour', map: { view: { c: [MACYS.lat, MACYS.lon], z: 16 }, pins: longPins } };
  const longUrl = await build(page, longDoc);
  expect(new URL(longUrl).hash.length).toBeGreaterThan(4000);
  await open(page, longUrl);

  // Share -> Post to a channel automatically saves to HashBin and posts the short #<cid> link.
  await page.locator('#share-open').click();
  await expect(page.locator('.share-note')).toContainText('Save a short HashBin link');
  await page.locator('#share-post').click();
  await expect(page.locator('#share-post-dialog')).toBeVisible();
  await expect(page.locator('#share-post-dialog .media-hint')).toContainText('save it to HashBin first');
  await page.locator('#share-post-send').click();

  // Channel opens and posts the short #<cid> map share.
  await expect(page.locator('#channel-dialog')).toBeVisible();
  await expect.poll(() => log.posts.filter(p => p.topic === '@me/pedway_shared').length).toBe(1);
  const posted = log.posts.find(p => p.topic === '@me/pedway_shared');
  const body = JSON.parse(posted.message);
  expect(body.pedway).toBe('share');
  expect(body.kind).toBe('map');
  expect(body.link).toMatch(/^#[A-Za-z0-9_-]{8,}$/);
  expect(body.link.startsWith('#v1.')).toBe(false);
  expect(log.uploads.size).toBe(2);
});

test('HashBin retention picker (1/3/12 months) and renewal UI for local media and short links', async ({ page, context }) => {
  // The fake HashBin's dates are fixed, and a file that expires within 14 days opens its renewal panel by itself.
  await page.clock.install({ time: new Date('2026-12-09T00:00:00Z') });
  const log = await fakeServices(context);
  await setViewer(page, { handle: 'me' });
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  page.on('dialog', dialog => dialog.accept());

  // Add a local photo via Add media.
  await openAddMedia(page);
  await page.locator('#media-photo-input').setInputFiles({ name: 'pedway.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await drawJpeg(page)) });
  await page.locator('#media-text').fill('Blue skylight');
  await page.locator('#media-save').click();
  await expect(page.locator('#media-dialog')).toBeHidden();

  // Select 1 month retention and publish via DBA HashBin.
  const local = popup(page).locator('.media-local');
  const retention = local.locator('.media-retention');
  await expect(retention).toHaveValue('3');
  await retention.selectOption('1');
  await local.locator('.media-publish-button').click();
  await expect(local.locator('.media-details')).toHaveText('Published to HashBin. Anyone with this map can now open it.');
  await expect(local.locator('.media-retention-info')).toContainText('Jan');
  expect(log.retentions).toEqual([1]);

  // Renew the published photo for 12 months from its popup.
  const renew = local.locator('.media-renew');
  await expect(renew).toBeVisible();
  await renew.locator('summary').click();
  await renew.locator('.media-retention').selectOption('12');
  await renew.locator('.media-renew-button').click();
  await expect(renew.locator('.media-renew-status')).toHaveText('Renewed on HashBin for 12 months.');
  await expect(local.locator('.media-retention-info')).toContainText('Dec');
  expect(log.retentions).toEqual([1, 12]);
  const [item] = (await snapshot(page)).map.media;
  const stored = await page.evaluate(async cid => {
    const f = await (await pedway.mediaStore).file(cid);
    return { published: f.published, retentionMonths: f.retentionMonths, expiresAt: f.expiresAt };
  }, item.src.cid);
  expect(stored).toEqual({ published: true, retentionMonths: 12, expiresAt: '2027-12-09T00:00:00Z' });

  // Also check retention picker in Share dialog.
  await page.evaluate(() => { pedway.map.closePopup(); });
  await page.locator('#share-open').click();
  await expect(page.locator('#share-retention')).toHaveValue('3');
  await page.locator('#share-retention').selectOption('12');
  await page.locator('#share-hashbin').click();
  await expect(page.locator('#share-status')).toHaveText('Short link ready.');
  await expect(page.locator('.share-note')).toContainText('Dec');
  expect(log.retentions).toEqual([1, 12, 12]);
});
