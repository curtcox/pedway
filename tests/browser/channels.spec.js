import { test, expect } from '@playwright/test';
import { blankTiles, open, build, snapshot, written, popup } from './helpers.js';

// Stand-ins for SubEtha and devicebasedauth.org's frame. SubEtha answers each topic as a
// real relay would: posts for a topic someone posted to, 404 for one nobody has, 403 for one
// its owner has not made public. The frame keeps the protocol (spec/frame.md, v1): it shows
// itself to ask, and the test approves there, as the person would.
const ULID = n => `01JD5Z8W3V6X0M3K9Q2T4R7B${String(n).padStart(2, '0')}`.replace(/[ILOU]/g, 'A');
const VIEWER_KEY = 'pedway.viewer.v1';   // src/viewer-settings.js

function postEnvelope(id, handle, channel, item, extra = {}) {
  const { by, ...rest } = item;
  return { id, time: 1764371100, event: 'message', topic: `@${handle}/pedway_${channel}`, title: 'x', content_type: 'application/json',
    message: JSON.stringify({ ...rest, ...(by ? { by } : {}), ...extra }) };
}
async function fakeSubEtha(context, { topics = {}, stream = {}, whoami = { handle: 'me' } } = {}) {
  const log = { polls: [], streams: [], posts: [] };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Message-Id' };
  await context.route('https://subetha.us/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (url.pathname === '/v1/whoami') return route.fulfill({ headers: cors, json: whoami });
    if (request.method() === 'POST' && url.pathname === '/') {
      const body = JSON.parse(request.postData());
      log.posts.push({ body, headers: request.headers() });
      const envelope = { id: ULID(90 + log.posts.length), time: 1764371200, event: 'message', ...body };
      (topics[body.topic] ??= { status: 403, posts: [] }).posts.push(envelope);
      return route.fulfill({ headers: cors, json: envelope });
    }
    const names = decodeURIComponent(url.pathname).slice(1).replace(/\/json$/, '').split(',');
    if (url.searchParams.get('poll') === '1') {
      log.polls.push(names[0]);
      const topic = topics[names[0]];
      if (!topic) return route.fulfill({ status: 404, headers: cors, json: { error: 'not_found' } });
      if (topic.status === 403) return route.fulfill({ status: 403, headers: cors, json: { error: 'forbidden' } });
      return route.fulfill({ headers: cors, contentType: 'application/x-ndjson', body: topic.posts.map(post => JSON.stringify(post) + '\n').join('') });
    }
    log.streams.push(names);
    const more = stream[names.join(',')]?.splice(0) ?? [];
    return route.fulfill({ headers: cors, contentType: 'application/x-ndjson', body: more.map(post => JSON.stringify(post) + '\n').join('') });
  });
  return log;
}
const FAKE_FRAME = `<!doctype html><meta charset="utf-8"><title>devicebasedauth.org</title>
<p>Pedway Tools asks to post on SubEtha.</p><button id="approve">Approve</button> <button id="decline">Decline</button>
<script>
let port = null, connected = false, grants = null;
const send = message => port.postMessage(message);
addEventListener('message', event => {
  if (event.data?.dba !== 'frame' || !event.ports[0]) return;
  port = event.ports[0];
  port.onmessage = async ({ data: m }) => {
    if (m.type === 'connect') { grants = m.grants; document.body.dataset.grants = JSON.stringify(m.grants); send({ type: 'show', height: 140 }); }
    if (m.type === 'request') {
      if (!connected) return send({ type: 'error', id: m.id, code: 'not_connected', message: 'x' });
      const response = await fetch(m.url, { method: m.method, headers: m.headers, body: m.body });
      const headers = {}; response.headers.forEach((value, key) => { headers[key] = value; });
      send({ type: 'head', id: m.id, status: response.status, headers });
      send({ type: 'chunk', id: m.id, bytes: new Uint8Array(await response.arrayBuffer()) });
      send({ type: 'end', id: m.id });
    }
  };
});
document.querySelector('#approve').onclick = () => { connected = true; send({ type: 'hide' }); send({ type: 'connected', audiences: ['subetha.us'], grants, expires_at: 0 }); };
document.querySelector('#decline').onclick = () => { send({ type: 'hide' }); send({ type: 'error', code: 'consent_declined', message: 'x' }); };
</script>`;
async function fakeFrame(context) {
  const loads = [];
  await context.route('https://devicebasedauth.org/**', route => { loads.push(route.request().url()); return route.fulfill({ contentType: 'text/html', body: FAKE_FRAME }); });
  return loads;
}

// Macy's, as a channel's place.
const MACYS = { channel: 'p-w114824291', place: 'w114824291', title: "Macy's", lat: 41.88386, lon: -87.62693 };
const item = (id, text, extra = {}) => ({ id, kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', text, ...extra });
const setViewer = (page, settings) => page.addInitScript(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [VIEWER_KEY, settings]);
async function openChannel(page) {
  await page.evaluate(place => pedway.channels.open(place), MACYS);
  await expect(page.locator('#channel-dialog')).toBeVisible();
}
const shown = page => page.locator('#channel-posts .channel-post').evaluateAll(list => list.map(post => post.dataset.post));

test.beforeEach(({ page }) => blankTiles(page));

test('a place’s channel shows the posts of the people you follow, with handles from SubEtha, live', async ({ page, context }) => {
  const frameLoads = await fakeFrame(context);
  const log = await fakeSubEtha(context, {
    topics: {
      '@alice/pedway_p-w114824291': { posts: [
        postEnvelope(ULID(1), 'alice', 'p-w114824291', item('a1', 'Holiday windows are **up**.', { by: { name: 'Alice', handle: 'mallory' } })),
        postEnvelope(ULID(2), 'alice', 'p-w114824291', item('a2', 'Not a post'), {}),
        { id: ULID(3), event: 'message', topic: '@alice/pedway_p-w114824291', content_type: 'text/plain', message: 'from an ntfy client' }] },
      '@carol/pedway_p-w114824291': { status: 403, posts: [] },
    },
    stream: { '@alice/pedway_p-w114824291': [postEnvelope(ULID(5), 'alice', 'p-w114824291', item('a5', 'Line is short now'), { re: ULID(1) })] },
  });
  await setViewer(page, { follows: ['alice', 'bob', 'carol'] });
  await open(page);
  await openChannel(page);
  await expect(page.locator('#channel-dialog h2')).toHaveText("Macy's: channel");
  await expect(page.locator('#channel-people summary')).toHaveText('People you follow (3)');
  await expect(page.locator('#channel-notes li')).toHaveText(['@bob has not posted here.', '@carol’s posts here are not public.']);
  // The live stream brings a reply after the polls.
  await expect.poll(() => shown(page)).toEqual([ULID(1), ULID(2), ULID(5)]);
  const first = page.locator(`[data-post="${ULID(1)}"]`);
  await expect(first.locator('.channel-post-head')).toContainText('Alice (@alice) @alice on SubEtha');
  await expect(first.locator('.media-text strong')).toHaveText('up');
  await expect(page.locator(`[data-post="${ULID(5)}"] .channel-re`)).toHaveText('Replying to Alice (@alice): Holiday windows are **up**.');
  expect(log.polls.sort()).toEqual(['@alice/pedway_p-w114824291', '@bob/pedway_p-w114824291', '@carol/pedway_p-w114824291']);
  expect(log.streams[0]).toEqual(['@alice/pedway_p-w114824291']);
  // Reading needs no account, so devicebasedauth.org is never contacted.
  expect(frameLoads).toEqual([]);
  await expect(page.locator('#channel-who')).toContainText('Reading never does.');
});

test('Hide, Mute and Unfollow stay on this device; Save to map copies a post with where it came from', async ({ page, context }) => {
  await fakeFrame(context);
  await fakeSubEtha(context, { topics: {
    '@alice/pedway_p-w114824291': { posts: [postEnvelope(ULID(1), 'alice', 'p-w114824291', item('a1', 'Windows', { by: { name: 'Alice' } }))] },
    '@bob/pedway_p-w114824291': { posts: [postEnvelope(ULID(2), 'bob', 'p-w114824291', item('b1', 'Spam spam'))] },
  } });
  await setViewer(page, { follows: ['alice', 'bob'] });
  await open(page);
  await openChannel(page);
  await expect.poll(() => shown(page)).toEqual([ULID(1), ULID(2)]);

  await page.locator(`[data-post="${ULID(1)}"] .channel-save`).click();
  await expect(page.locator(`[data-post="${ULID(1)}"] .channel-save`)).toHaveText('Saved to map');
  const [saved] = (await snapshot(page)).map.media;
  expect(saved).toEqual({ ...item('a1', 'Windows'), by: { name: 'Alice', handle: 'alice' }, from: { topic: '@alice/pedway_p-w114824291', id: ULID(1) } });

  await page.locator(`[data-post="${ULID(2)}"] .channel-mute`).click();
  await expect.poll(() => shown(page)).toEqual([ULID(1)]);
  await expect(page.locator('#channel-mutes')).toContainText('@bob');
  await page.locator(`[data-post="${ULID(1)}"] .channel-hide`).click();
  await expect.poll(() => shown(page)).toEqual([]);
  const settings = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), VIEWER_KEY);
  expect(settings.mutes).toEqual(['bob']);
  expect(settings.hidden).toEqual([ULID(1)]);
  // None of it is in the map's link.
  const link = JSON.stringify(await snapshot(page));
  expect(link).not.toContain('bob');

  await page.locator('#channel-people summary').click();
  await page.getByRole('button', { name: 'Unfollow @alice' }).click();
  await expect(page.locator('#channel-people summary')).toHaveText('People you follow (1)');
  await page.locator('#channel-follow-handle').fill('@Dana');
  await page.locator('#channel-follow').click();
  await expect(page.locator('#channel-follows')).toContainText('@dana');
});

test('Connect approves this browser at devicebasedauth.org; a post goes through the frame and asks for the console step once', async ({ page, context }) => {
  await fakeFrame(context);
  const log = await fakeSubEtha(context, { topics: {
    '@alice/pedway_p-w114824291': { posts: [postEnvelope(ULID(1), 'alice', 'p-w114824291', item('a1', 'Windows', { by: { name: 'Alice' } }))] } } });
  await setViewer(page, { follows: ['alice'], publisher: 'Pat' });
  await open(page);
  await openChannel(page);
  await expect.poll(() => shown(page)).toEqual([ULID(1)]);
  await expect(page.locator('#channel-text')).toBeHidden();

  await page.locator('#channel-connect').click();
  const frame = page.frameLocator('#channel-dialog iframe.dba-frame');
  await expect(page.locator('#channel-dialog iframe.dba-frame')).toBeVisible();
  const grants = JSON.parse(await frame.locator('body').getAttribute('data-grants'));
  expect(grants).toEqual([{ audience: 'subetha.us', actions: ['subetha:publish', 'subetha:subscribe'], resources: ['@me/pedway_*'], limits: { spend_usd_per_month: 1 } }]);
  await frame.locator('#approve').click();
  await expect(page.locator('#channel-dialog iframe.dba-frame')).toBeHidden();
  await expect(page.locator('#channel-who')).toHaveText('Posting as @me');

  await page.locator(`[data-post="${ULID(1)}"] .channel-reply`).click();
  await expect(page.locator('#channel-replying')).toContainText('Replying to Alice (@alice)');
  await page.locator('#channel-text').fill('Thanks, heading over.');
  await page.locator('#channel-send').click();
  await expect(page.locator('#channel-send-state')).toHaveText('Posted.');
  const [{ body, headers }] = log.posts;
  expect(body.topic).toBe('@me/pedway_p-w114824291');
  expect(body.title).toBe("Pat: Note at Macy's");
  expect(body.content_type).toBe('application/json');
  const message = JSON.parse(body.message);
  expect(message).toMatchObject({ kind: 'text', place: 'w114824291', by: { name: 'Pat' }, text: 'Thanks, heading over.', re: ULID(1) });
  expect(headers['idempotency-key']).toBe(`pedway-${message.id}`);
  await expect.poll(() => shown(page)).toEqual([ULID(1), ULID(91)]);
  // The new topic is private until its owner opens it in SubEtha's console.
  await expect(page.locator('#channel-setup')).toContainText('Only you can read @me/pedway_p-w114824291 so far.');
  await expect(page.locator('#channel-setup .channel-policy')).toContainText('"public_read": true');
  expect(JSON.parse(await page.evaluate(key => localStorage.getItem(key), VIEWER_KEY)).handle).toBe('me');
});

test('a place popup opens its channel, and a map can suggest people to follow', async ({ page, context }) => {
  await fakeSubEtha(context);
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  // The first named station: its popup has a Channel button.
  const name = await page.evaluate(() => {
    let found = null;
    pedway.data.groups.get('cta').eachLayer(layer => layer.eachLayer?.(marker => {
      if (!found && marker.feature?.properties.name) { found = marker; }
    }));
    pedway.map.setView(found.getLatLng(), 17, { animate: false });
    found.openPopup();
    return found.feature.properties.name;
  });
  await popup(page).getByRole('button', { name: `Channel: posts about ${name}` }).click();
  await expect(page.locator('#channel-dialog h2')).toHaveText(`${name}: channel`);
  await expect(page.locator('#channel-empty')).toHaveText('Follow someone to see their posts here.');
  await page.locator('#channel-follow-handle').fill('alice');
  await page.locator('#channel-follow').click();
  await page.locator('#channel-suggest').click();
  await page.keyboard.press('Escape');
  expect((await snapshot(page)).map.follow).toEqual(['alice']);

  // Someone else opens the link: the map offers to follow.
  const link = await written(page);
  await page.evaluate(key => localStorage.removeItem(key), VIEWER_KEY);
  await page.goto('about:blank');
  await open(page, link);
  await expect(page.locator('#app-status')).toContainText('This map suggests following @alice on its place channels.');
  await page.locator('#follow-offer').click();
  await expect(page.locator('#app-status')).toHaveText('Following @alice. Their posts show in place channels.');
  expect(JSON.parse(await page.evaluate(key => localStorage.getItem(key), VIEWER_KEY)).follows).toEqual(['alice']);
});
