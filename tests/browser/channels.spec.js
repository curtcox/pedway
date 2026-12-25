import { test, expect } from '@playwright/test';
import { blankTiles, open, build, snapshot, written, popup, openPin, menu } from './helpers.js';

// Stand-ins for SubEtha and devicebasedauth.org's frame. SubEtha answers each topic as a
// real relay would: posts for a topic someone posted to, 404 for one nobody has, 403 for one
// its owner has not made public. The frame keeps the protocol (spec/frame.md, v1): it shows
// itself to ask, and the test approves there, as the person would.
const ULID = n => `01JD5Z8W3V6X0M3K9Q2T4R7B${String(n).padStart(2, '0')}`.replace(/[ILOU]/g, 'A');
const VIEWER_KEY = 'pedway.viewer.v1';   // src/viewer-settings.js

function postEnvelope(id, handle, channel, item, extra = {}) {
  const { by, ...rest } = item;
  return { id, time: Math.floor(Date.now() / 1000) - 3600, event: 'message', topic: `@${handle}/pedway_${channel}`, title: 'x', content_type: 'application/json',
    message: JSON.stringify({ ...rest, ...(by ? { by } : {}), ...extra }) };
}
async function fakeSubEtha(context, { topics = {}, stream = {}, whoami = { handle: 'me' } } = {}) {
  // down: SubEtha cannot be reached; refuse: { status, json } answers the next posts.
  const log = { polls: [], streams: [], posts: [], policies: {}, prices: 0, down: false, refuse: null };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Message-Id, X-Cost-Micros' };
  await context.route('https://subetha.us/**', async route => {
    const request = route.request(), url = new URL(request.url());
    if (log.down) return route.abort('internetdisconnected');
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    if (url.pathname === '/v1/whoami') return route.fulfill({ headers: cors, json: whoami });
    if (url.pathname === '/v1/prices') { log.prices++; return route.fulfill({ headers: cors, json: { skus: { deliver_push: { price_nanos: { standard: 1000 } }, endpoint_day: { price_nanos: { standard: 500 } } } } }); }
    // topics:setup: an app device sets the part of its own topic's policy SubEtha lets it.
    if (url.pathname.startsWith('/v1/topics/') && request.method() === 'PUT') {
      if (log.refusePolicy) return route.fulfill({ status: 403, headers: cors, json: { error: 'forbidden' } });
      const name = decodeURIComponent(url.pathname.slice('/v1/topics/'.length)), { policy } = JSON.parse(request.postData());
      log.policies[name] = policy;
      (topics[name] ??= { posts: [] }).status = policy.public_read ? 200 : 403;
      return route.fulfill({ headers: cors, json: { name, policy } });
    }
    if (request.method() === 'POST' && url.pathname === '/') {
      const body = JSON.parse(request.postData());
      // A dry run is the price of a send (Fragment Kit asks before every paid send).
      if (request.headers()['x-dry-run'] === '1') { log.quotes = (log.quotes ?? 0) + 1; return route.fulfill({ headers: cors, json: { price_microdollars: log.price ?? 100 } }); }
      if (log.refuse) return route.fulfill({ status: log.refuse.status, headers: cors, json: log.refuse.json });
      log.posts.push({ body, headers: request.headers() });
      const envelope = { id: ULID(90 + log.posts.length), time: Math.floor(Date.now() / 1000), event: 'message', ...body };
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
<p>Pedway Tools asks to use SubEtha and cronly.</p><button id="approve">Approve</button> <button id="decline">Decline</button>
<script>
// The frame protocol (v1, release 1.2) as Fragment Kit speaks it: hello and ready, a connect
// carrying the app's manifest, status, and requests. Like the real frame, a credential
// approved once is kept, and connect then answers at once.
let port = null, embedder = null, connected = false, manifest = null;
const KEPT = 'approved';
const remembered = () => localStorage.getItem(KEPT) === 'yes';
const send = message => port.postMessage(message);
const audiences = () => (manifest?.grants ?? []).map(grant => grant.aud);
const status = () => send({ type: 'status', state: connected ? 'active' : 'none', audiences: connected ? audiences() : [], grants: [], expires_at: 0, shared_origin: false });
const approved = () => { connected = true; send({ type: 'connected', audiences: audiences(), grants: [], expires_at: 0 }); status(); };
addEventListener('message', event => {
  if (event.data?.dba !== 'frame' || !event.ports[0]) return;
  port = event.ports[0]; embedder = event.origin;
  port.onmessage = async ({ data: m }) => {
    if (m.type === 'hello') return send({ type: 'ready', v: 1, embedder, release: '1.2-test', storage: 'persistent' });
    if (m.type === 'status') return status();
    if (m.type === 'disconnect') { connected = false; return; }
    if (m.type === 'connect') {
      manifest = m.manifest; document.body.dataset.manifest = JSON.stringify(m.manifest);
      if (remembered()) return approved();
      return send({ type: 'show', height: 140 });
    }
    if (m.type === 'request') {
      if (!connected) return send({ type: 'error', id: m.id, code: 'not_connected', message: 'x' });
      let response;
      try { response = await fetch(m.url, { method: m.method, headers: m.headers, body: m.body }); }
      catch { return send({ type: 'error', id: m.id, code: 'network_error', message: 'x' }); }
      const headers = {}; response.headers.forEach((value, key) => { headers[key] = value; });
      send({ type: 'head', id: m.id, status: response.status, headers });
      send({ type: 'chunk', id: m.id, bytes: new Uint8Array(await response.arrayBuffer()) });
      send({ type: 'end', id: m.id });
    }
  };
});
document.querySelector('#approve').onclick = () => { localStorage.setItem(KEPT, 'yes'); send({ type: 'hide' }); approved(); };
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
// What was asked of channel topics; profiles (C2) and what followed people shared with their
// followers (SH) are read alongside them.
const channelPolls = log => log.polls.filter(topic => !topic.endsWith('/pedway_profile') && !topic.endsWith('/pedway_shared'));
// The posts sent to channel topics, and the id the stand-in gave the nth of them.
const channelPosts = log => log.posts.filter(post => !post.body.topic.endsWith('/pedway_profile'));
const postedId = (log, n = 0) => ULID(91 + log.posts.indexOf(channelPosts(log)[n]));
const shown = page => page.locator('#channel-posts .channel-post[data-post]').evaluateAll(list => list.map(post => post.dataset.post));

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
  expect(channelPolls(log).sort()).toEqual(['@alice/pedway_p-w114824291', '@bob/pedway_p-w114824291', '@carol/pedway_p-w114824291']);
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

test('Connect approves this browser at devicebasedauth.org; a post goes through the frame and, when SubEtha will not open its channel, asks for the console step', async ({ page, context }) => {
  await fakeFrame(context);
  const log = await fakeSubEtha(context, { topics: {
    '@alice/pedway_p-w114824291': { posts: [postEnvelope(ULID(1), 'alice', 'p-w114824291', item('a1', 'Windows', { by: { name: 'Alice' } }))] } } });
  log.refusePolicy = true;
  await setViewer(page, { follows: ['alice'], publisher: 'Pat' });
  await open(page);
  await openChannel(page);
  await expect.poll(() => shown(page)).toEqual([ULID(1)]);
  await expect(page.locator('#channel-text')).toBeHidden();

  await page.locator('#channel-connect').click();
  const frame = page.frameLocator('#fk-dba-frame iframe.fk-dba-frame');
  await expect(page.locator('#fk-dba-frame iframe.fk-dba-frame')).toBeVisible();
  const manifest = JSON.parse(await frame.locator('body').getAttribute('data-manifest'));
  expect(manifest).toMatchObject({ dba_app: 1, name: 'Pedway Tools', budget_usd_per_month: 2 });
  expect(manifest.grants.map(grant => [grant.aud, grant.resources])).toEqual([['cronly.org', ['job:pedway--*', 'action:pedway--*']], ['subetha.us', ['@me/pedway_*']], ['hashbin.org', undefined]]);
  await frame.locator('#approve').click();
  await expect(page.locator('#fk-dba-frame iframe.fk-dba-frame')).toBeHidden();
  await expect(page.locator('#channel-who')).toHaveText('Posting as @me');

  await page.locator(`[data-post="${ULID(1)}"] .channel-reply`).click();
  await expect(page.locator('#channel-replying')).toContainText('Replying to Alice (@alice)');
  await page.locator('#channel-text').fill('Thanks, heading over.');
  await page.locator('#channel-send').click();
  await expect(page.locator('#channel-send-state')).toHaveText('Posted.');
  const [{ body, headers }] = channelPosts(log);
  expect(body.topic).toBe('@me/pedway_p-w114824291');
  expect(body.title).toBe("Pat: Note at Macy's");
  const message = JSON.parse(body.message);
  expect(message).toMatchObject({ kind: 'text', place: 'w114824291', by: { name: 'Pat' }, text: 'Thanks, heading over.', re: ULID(1) });
  expect(headers['idempotency-key']).toBeTruthy();
  // Every send is priced first (the profile can still be between its price and its send).
  await expect.poll(() => log.quotes === log.posts.length).toBe(true);
  await expect.poll(() => shown(page)).toEqual([ULID(1), postedId(log)]);
  // SubEtha refused to open it, so it stays private until its owner opens it in SubEtha's console.
  await expect(page.locator('#channel-setup')).toContainText('Only you can read @me/pedway_p-w114824291 so far.');
  await expect(page.locator('#channel-setup .channel-policy')).toContainText('"public_read": true');
  expect(JSON.parse(await page.evaluate(key => localStorage.getItem(key), VIEWER_KEY)).handle).toBe('me');
});

test('the first post opens the channel to readers itself, through topics:setup', async ({ page, context }) => {
  await fakeFrame(context);
  const log = await fakeSubEtha(context);
  await approvedBefore(page);
  await setViewer(page, { handle: 'me', publisher: 'Pat' });
  await open(page);
  await openChannel(page);
  await page.locator('#channel-text').fill('Market opens at nine');
  await page.locator('#channel-send').click();
  await expect(page.locator('#channel-setup')).toContainText('Opened @me/pedway_p-w114824291 to everyone');
  await expect(page.locator('#channel-setup .channel-policy')).toHaveCount(0);
  expect(log.policies['@me/pedway_p-w114824291']).toEqual({ public_read: true, retention_s: 30 * 86400, daily_cap_micros: 100000, monthly_cap_micros: 1000000 });
  // The device asked for the action when it connected; SubEtha's reminders topic stays private.
  const manifest = JSON.parse(await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('body').getAttribute('data-manifest'));
  expect(JSON.stringify(manifest.grants.find(grant => grant.aud === 'subetha.us'))).toContain('topics:setup');
  expect(Object.keys(log.policies).every(name => !name.endsWith('/pedway_reminders'))).toBe(true);
});

test('a topic channel takes posts and replies, which carry only a rough location', async ({ page, context }) => {
  await fakeFrame(context);
  const topic = '@me/pedway_t-lost-and-found';
  const { place, ...found } = item('a1', 'Found a glove', { at: 'dp3wq' });
  const log = await fakeSubEtha(context, { topics: { '@alice/pedway_t-lost-and-found': { posts: [postEnvelope(ULID(1), 'alice', 't-lost-and-found', found)] } } });
  await approvedBefore(page);
  await setViewer(page, { handle: 'me', publisher: 'Pat', follows: ['alice'] });
  await open(page);
  await menu(page, 'channels-open');
  await page.locator('#channels-go-name').fill('#lost-and-found');
  await page.locator('#channels-go-name').press('Enter');
  await expect(page.locator('#channel-dialog h2')).toHaveText('#lost-and-found');
  await expect.poll(() => shown(page)).toEqual([ULID(1)]);
  await page.locator('#channel-text').fill('Lost a grey scarf');
  await page.locator('#channel-send').click();
  await expect(page.locator('#channel-setup')).toContainText(`Opened ${topic} to everyone`);
  await expect(page.locator('#channel-posts')).toContainText('Lost a grey scarf');

  await page.locator(`[data-post="${ULID(1)}"] .channel-reply`).click();
  await page.locator('#channel-text').fill('That is mine');
  await page.locator('#channel-send').click();
  await expect.poll(() => channelPosts(log).length).toBe(2);
  await expect.poll(() => shown(page)).toEqual([ULID(1), postedId(log, 0), postedId(log, 1)]);
  const [first, reply] = channelPosts(log).map(({ body }) => ({ ...body, message: JSON.parse(body.message) }));
  expect(first).toMatchObject({ topic, title: 'Pat: Note at #lost-and-found', message: { kind: 'text', text: 'Lost a grey scarf' } });
  expect(first.message.at).toMatch(/^[0-9a-z]{5}$/);
  expect(first.message).not.toHaveProperty('place');
  expect(first.tags).toEqual(['text', 't-lost-and-found', first.message.at]);
  expect(reply).toMatchObject({ topic, message: { text: 'That is mine', re: ULID(1) } });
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

test.describe('offline', () => {
  const ALICE = { '@alice/pedway_p-w114824291': { posts: [postEnvelope(ULID(1), 'alice', 'p-w114824291', item('a1', 'Windows', { by: { name: 'Alice' } }))] } };
  // Approves this browser once, as Connect does; after that, posting connects by itself.
  async function connect(page) {
    await page.locator('#channel-connect').click();
    await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('#approve').click();
    await expect(page.locator('#channel-who')).toHaveText('Posting as @me');
  }
  const pending = page => page.locator('#channel-posts .channel-pending');
  const sendNow = page => page.locator('#outbox-send').evaluate(button => button.click());

  test('a post written without a connection waits in the outbox and goes when SubEtha is back', async ({ page, context }) => {
    await fakeFrame(context);
    const log = await fakeSubEtha(context, { topics: { ...ALICE } });
    await setViewer(page, { follows: ['alice'] });
    await open(page);
    await openChannel(page);
    await connect(page);

    log.down = true;
    await page.locator('#channel-text').fill('Escalator to the Pedway is out');
    await page.locator('#channel-send').click();
    await expect(pending(page)).toHaveCount(1);
    await expect(pending(page)).toContainText('Waiting to send from this device');
    await expect(page.locator('#channel-send-state')).toContainText('Your post waits on this device and will be sent when SubEtha can be reached.');
    await expect(page.locator('#outbox-status')).toContainText('1 post waiting to send');
    expect(log.posts).toEqual([]);

    log.down = false;
    await page.evaluate(() => dispatchEvent(new Event('online')));
    await expect(pending(page)).toHaveCount(0);
    await expect.poll(() => shown(page)).toEqual([ULID(1), postedId(log)]);
    await expect(page.locator('#outbox-status')).toHaveAttribute('hidden', '');
    expect(channelPosts(log)).toHaveLength(1);
  });

  test('waiting posts outlast a reload; Send now connects again and sends them', async ({ page, context }) => {
    await fakeFrame(context);
    const log = await fakeSubEtha(context, { topics: { ...ALICE } });
    // This browser knows its handle from an earlier visit, so Post connects by itself.
    await setViewer(page, { follows: ['alice'], handle: 'me' });
    await open(page);
    await openChannel(page);
    log.down = true;
    await page.locator('#channel-text').fill('Meet at the clock');
    await page.locator('#channel-send').click();
    await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('#approve').click();
    await expect(pending(page)).toHaveCount(1);
    await expect(page.locator('#outbox-status')).toContainText('1 post waiting to send');

    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await expect(page.locator('#outbox-status')).toContainText('1 post waiting to send');
    log.down = false;
    await sendNow(page);
    await expect(page.locator('#channel-dialog h2')).toHaveText("Macy's: channel");
    await expect.poll(() => channelPosts(log).length).toBe(1);
    await expect(page.locator('#outbox-status')).toHaveAttribute('hidden', '');
    expect(channelPosts(log).map(post => JSON.parse(post.body.message).text)).toEqual(['Meet at the clock']);
  });

  test('a post SubEtha refuses for good says why, and can be discarded', async ({ page, context }) => {
    await fakeFrame(context);
    const log = await fakeSubEtha(context, { topics: { ...ALICE } });
    await setViewer(page, { follows: ['alice'] });
    await open(page);
    await openChannel(page);
    await connect(page);
    log.refuse = { status: 413, json: { error: 'message_too_large', http: 413, message: 'too large' } };
    await page.locator('#channel-text').fill('Too long, says the relay');
    await page.locator('#channel-send').click();
    await expect(pending(page)).toContainText('Not sent: This post is too long for a channel.');
    await expect(page.locator('#outbox-status')).toContainText('1 not sent');
    await pending(page).getByRole('button', { name: 'Discard this unsent post' }).click();
    await expect(pending(page)).toHaveCount(0);
    await expect(page.locator('#outbox-status')).toHaveAttribute('hidden', '');
  });

  test('a channel read once reads offline from what this device kept', async ({ page, context }) => {
    const log = await fakeSubEtha(context, { topics: { ...ALICE } });
    await setViewer(page, { follows: ['alice'] });
    await open(page);
    await openChannel(page);
    await expect.poll(() => shown(page)).toEqual([ULID(1)]);
    await page.keyboard.press('Escape');

    log.down = true;
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await openChannel(page);
    await expect.poll(() => shown(page)).toEqual([ULID(1)]);
    await expect(page.locator('#channel-state')).toHaveText('Offline: showing the posts kept on this device.');
    // Back online, only what is newer is asked for.
    log.down = false;
    const before = log.polls.length;
    await page.keyboard.press('Escape');
    await openChannel(page);
    await expect.poll(() => log.polls.length).toBeGreaterThan(before);
  });
});

test('unread posts show as a count at their channel’s place until the channel is opened', async ({ page, context }) => {
  const topic = '@alice/pedway_p-w114824291';
  const topics = { [topic]: { posts: [postEnvelope(ULID(1), 'alice', MACYS.channel, item('a1', 'One')), postEnvelope(ULID(2), 'alice', MACYS.channel, item('a2', 'Two'))] } };
  const stream = {};
  const log = await fakeSubEtha(context, { topics, stream });
  // Set once, so what is read survives the reload below.
  await page.addInitScript(([key, value]) => { if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value)); },
    [VIEWER_KEY, { follows: ['alice'], channels: [MACYS.channel] }]);
  await open(page);
  const badge = page.locator('.unread-badge');
  await expect(badge).toHaveText('2');
  await expect(badge).toHaveAttribute('aria-label', /^2 unread posts/);
  await expect(page.locator('#channels-open')).toHaveAttribute('aria-label', 'Channels, 2 unread');
  // The followed channel is kept live, in one stream.
  await expect.poll(() => log.streams.some(names => names.includes(topic))).toBe(true);

  await badge.click();
  await expect(page.locator('#channel-dialog h2')).toContainText('channel');
  await expect.poll(() => shown(page)).toContain(ULID(2));
  await expect(badge).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#channels-open')).not.toHaveAttribute('aria-label', /unread/);

  // Read stays read after a reload; a new post arriving live counts.
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  stream[topic] = [postEnvelope(ULID(3), 'alice', MACYS.channel, item('a3', 'Three'))];
  await expect(badge).toHaveText('1', { timeout: 15000 });
  // The Channels list says so too.
  await page.evaluate(() => pedway.channelList.open());
  await expect(page.locator('#channels-dialog .channel-unread')).toHaveText('1 unread');
});

test('a pin opens a channel at its spot, which the map then carries with its unread count', async ({ page, context }) => {
  const SPOT = 's-dp3wq08p0';
  const spotPost = postEnvelope(ULID(5), 'alice', SPOT, { id: 'b1', kind: 'text', at: 'dp3wq08p0', time: '2026-11-28T17:05:00-06:00', text: 'Shade here' });
  await fakeSubEtha(context, { topics: { [`@alice/pedway_${SPOT}`]: { posts: [spotPost] } } });
  await setViewer(page, { follows: ['alice'] });
  await open(page);
  const href = await build(page, { src: 'Spots', map: { view: { c: [41.88386, -87.62693], z: 17 }, pins: [{ id: 'p1', at: 'dp3wq08p0', label: 'Bench' }] } });
  await open(page, href);
  await openPin(page, 'p1');
  await popup(page).getByRole('button', { name: 'Open a channel here, at Bench' }).click();
  await expect(page.locator('#channel-dialog h2')).toHaveText('Bench: channel');
  await expect.poll(() => shown(page)).toContain(ULID(5));
  expect((await snapshot(page)).map.pins[0].ch).toBe(SPOT);
  await page.keyboard.press('Escape');

  // Whoever opens the map's link sees the pin's channel, and its posts unread there.
  await written(page);
  // A fresh viewer who follows alice (the init script sets that again on reload).
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.unread-badge')).toHaveAttribute('aria-label', '1 unread post at Bench');
  await openPin(page, 'p1');
  await expect(popup(page).getByRole('button', { name: 'Channel: Bench' })).toBeVisible();
});

test.describe('sharing maps and pins', () => {
  const PIN = { id: 'p1', at: 'dp3wq08p0', label: 'Bench', md: 'Shade after 3.' };
  const shareEnvelope = (id, handle, channel, share) => ({ id, time: Math.floor(Date.now() / 1000) - 600, event: 'message', topic: `@${handle}/pedway_${channel}`,
    title: 'x', message: JSON.stringify({ pedway: 'share', v: 1, ...share }) });

  test('a pin is shared with the people who follow you, from its popup', async ({ page, context }) => {
    await fakeFrame(context);
    const log = await fakeSubEtha(context);
    await setViewer(page, { handle: 'me', publisher: 'Pat' });
    await open(page);
    await open(page, await build(page, { src: 'Benches', map: { view: { c: [41.88386, -87.62693], z: 17 }, pins: [PIN] } }));
    await openPin(page, 'p1');
    await popup(page).getByRole('button', { name: 'Share Bench on SubEtha' }).click();
    await expect(page.locator('#share-post-what')).toHaveText('Pin: Bench');
    await expect(page.locator('#share-post-where option').first()).toHaveText('The people who follow you');
    await page.locator('#share-post-comment').fill('Good for lunch');
    await page.locator('#share-post-send').click();
    await expect(page.locator('#channel-dialog h2')).toHaveText('Shared with you');
    await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('#approve').click();
    await expect.poll(() => log.posts.filter(post => post.body.topic === '@me/pedway_shared').length).toBe(1);
    const sent = log.posts.find(post => post.body.topic === '@me/pedway_shared').body;
    expect(sent.title).toBe('Pat shared Pin: Bench');
    expect(JSON.parse(sent.message)).toMatchObject({ pedway: 'share', v: 1, kind: 'pin', comment: 'Good for lunch', by: { name: 'Pat' },
      pin: { at: 'dp3wq08p0', label: 'Bench', md: 'Shade after 3.' } });
    expect(JSON.parse(sent.message).link).toBeUndefined();
  });

  test('a pin whose note is too long to share whole carries its map', async ({ page, context }) => {
    await fakeFrame(context);
    const log = await fakeSubEtha(context);
    await approvedBefore(page);
    await setViewer(page, { handle: 'me' });
    await open(page);
    await open(page, await build(page, { src: 'Benches', map: { view: { c: [41.88386, -87.62693], z: 17 }, pins: [{ ...PIN, md: 'Shade. '.repeat(200) }] } }));
    await openPin(page, 'p1');
    await popup(page).getByRole('button', { name: 'Share Bench on SubEtha' }).click();
    await page.locator('#share-post-send').click();
    await expect.poll(() => log.posts.filter(post => post.body.topic === '@me/pedway_shared').length).toBe(1);
    const body = JSON.parse(log.posts.find(post => post.body.topic === '@me/pedway_shared').body.message);
    expect(body.cut).toBe(true);
    expect([...body.pin.md].length).toBeLessThanOrEqual(1000);
    expect(body.link).toMatch(/^#v1\./);
  });

  test('a map is posted to a channel from Share', async ({ page, context }) => {
    await fakeFrame(context);
    const log = await fakeSubEtha(context);
    await setViewer(page, { handle: 'me', channels: [MACYS.channel] });
    await open(page);
    await open(page, await build(page, { src: 'Lunch route', map: { pins: [PIN] } }));
    await page.locator('#share-open').click();
    await page.locator('#share-post').click();
    await page.locator('#share-post-where').selectOption(MACYS.channel);
    await page.locator('#share-post-send').click();
    await expect(page.locator('#channel-dialog h2')).toHaveText("Macy's: channel");
    await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('#approve').click();
    await expect.poll(() => channelPosts(log).length).toBe(1);
    const body = JSON.parse(channelPosts(log)[0].body.message);
    expect(channelPosts(log)[0].body.topic).toBe('@me/pedway_p-w114824291');
    expect(body).toMatchObject({ kind: 'map', title: 'Lunch route' });
    expect(body.link).toMatch(/^#/);
    // It shows in the channel as a card that opens the map.
    await expect(page.locator('#channel-posts .channel-share[data-share="map"]')).toContainText('Map: Lunch route');
  });

  test('what the people you follow shared shows under Shared with you, and pins on the map', async ({ page, context }) => {
    const mapLink = await (async () => { await open(page); return new URL(await build(page, { src: 'Alice’s map', map: { pins: [{ id: 'q1', at: 'dp3wq0bp0', label: 'Fountain' }] } })).hash; })();
    await fakeSubEtha(context, { topics: { '@alice/pedway_shared': { posts: [
      shareEnvelope(ULID(11), 'alice', 'shared', { kind: 'map', id: 'm1', title: 'Alice’s map', link: mapLink, by: { name: 'Alice' } }),
      shareEnvelope(ULID(12), 'alice', 'shared', { kind: 'pin', id: 'm2', pin: { at: 'dp3wq08p0', label: 'Bench', icon: 'star', color: '#2563eb', md: '' } }),
    ] } } });
    await setViewer(page, { follows: ['alice'] });
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    const marker = page.locator(`.shared-pin-marker[data-share="${ULID(12)}"]`);
    await expect(marker).toHaveCount(1);
    await expect(page.locator('#channels-open')).toHaveAttribute('aria-label', 'Channels, 2 unread');
    await page.evaluate(() => pedway.channelList.open());
    await expect(page.locator('#channels-shared')).toHaveText('Shared with you (2 new)');
    await page.locator('#channels-shared').click();
    await expect(page.locator('#channel-dialog h2')).toHaveText('Shared with you');
    await expect(page.locator('#channel-compose .channel-writing')).toBeHidden();
    await page.locator(`[data-post="${ULID(12)}"] .channel-share-add`).click();
    await expect(page.locator(`[data-post="${ULID(12)}"] .channel-share-add`)).toHaveText('Added to the map');
    expect((await snapshot(page)).map.pins.map(pin => pin.label)).toEqual(['Bench']);
    await page.locator(`[data-post="${ULID(11)}"] .channel-share-open`).click();
    await expect.poll(async () => (await snapshot(page)).src).toBe('Alice’s map');
    await expect(page.locator('#channels-open')).not.toHaveAttribute('aria-label', /unread/);
    // Back returns to the map it was opened from.
    await page.goBack();
    await expect.poll(async () => (await snapshot(page)).map.pins.map(pin => pin.label)).toEqual(['Bench']);
  });
});

// cronly, as the frame reaches it: prices, actions, jobs, runs and cron explanations.
async function fakeCronly(context) {
  const log = { actions: {}, jobs: {}, removed: [], quotes: 0, runs: {}, once: {} };
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Cost-Micros' };
  await context.route('https://cronly.org/**', async route => {
    const request = route.request(), url = new URL(request.url()), method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: { ...cors, 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' } });
    const [, kind, name, extra] = /^\/api\/(actions|jobs|cron|runs)(?:\/([^/]+))?(?:\/(.+))?$/.exec(url.pathname) ?? [];
    const full = name && decodeURIComponent(name);
    // One-time runs (cronly's docs/one-shot-runs.md): a quote names the job's definition and the run's price.
    if (kind === 'jobs' && extra === 'once' && method === 'POST') {
      const body = JSON.parse(request.postData());
      if (url.searchParams.get('dry_run') === '1') { log.quotes++; return route.fulfill({ headers: cors, json: { quote_microdollars: 100, execution_quote_microdollars: 50, definition_hash: 'def1' } }); }
      const id = `run${String(Object.keys(log.once).length).padStart(13, '0')}`;
      log.once[id] = { job: full, body, state: 'scheduled' };
      return route.fulfill({ headers: cors, json: { once: { id, at: body.at, state: 'scheduled' }, execution_quote_microdollars: 50 } });
    }
    const onceId = kind === 'jobs' && /^once\/(.+)$/.exec(extra ?? '')?.[1];
    if (onceId && url.searchParams.get('dry_run') !== '1') {
      const run = log.once[onceId];
      if (method === 'DELETE') run.state = 'cancelled';
      return route.fulfill({ headers: cors, json: { once: { id: onceId, at: run.body.at, state: run.state } } });
    }
    if (url.searchParams.get('dry_run') === '1') { log.quotes++; return route.fulfill({ headers: cors, json: { price_microdollars: 50, sufficient: true } }); }
    if (kind === 'cron') return route.fulfill({ headers: cors, json: { explanation: 'At 09:00 on Monday.', next_fires: [] } });
    if (kind === 'actions' && method === 'PUT') { log.actions[full] = JSON.parse(request.postData()); return route.fulfill({ headers: cors, json: { ok: true } }); }
    if (kind === 'jobs' && method === 'PUT') { log.jobs[full] = JSON.parse(request.postData()); return route.fulfill({ headers: cors, json: { ok: true } }); }
    if (kind === 'jobs' && method === 'DELETE') { delete log.jobs[full]; log.removed.push(full); return route.fulfill({ headers: cors, json: { ok: true } }); }
    if (kind === 'jobs' && extra === 'pause') { log.jobs[full].enabled = false; return route.fulfill({ headers: cors, json: { ok: true } }); }
    if (kind === 'jobs' && !full) return route.fulfill({ headers: cors, json: { items: Object.entries(log.jobs).map(([job, value]) => ({ name: job, value, runtime: null })) } });
    if (kind === 'runs') return route.fulfill({ headers: cors, json: { items: log.runs[url.searchParams.get('job')] ?? [] } });
    return route.fulfill({ status: 404, headers: cors, json: { error: 'not_found' } });
  });
  return log;
}
// A browser that approved Pedway at devicebasedauth.org before: the frame answers at once.
// (The frame's own key, KEPT in FAKE_FRAME, is not one of Pedway's.)
const approvedBefore = page => page.addInitScript(([frameKey, appKey]) => {
  localStorage.setItem(location.origin === 'https://devicebasedauth.org' ? frameKey : appKey, 'yes');
}, ['approved', 'pedway.services-consented']);

test.describe('reminders and scheduled posts', () => {
  const LUNCH = { id: 'e1', title: 'Lunch on the Pedway', start: '2099-12-12T12:00:00-06:00', at: 'dp3wq08p0' };

  test('Remind me on an event saves a one-time cronly job that posts to your private reminders topic', async ({ page, context }) => {
    await fakeFrame(context);
    await fakeSubEtha(context);
    const cronly = await fakeCronly(context);
    await setViewer(page, { handle: 'me' });
    await open(page);
    await open(page, await build(page, { src: 'Lunch', map: { view: { c: [41.88386, -87.62693], z: 17 }, events: [LUNCH] } }));
    await page.evaluate(() => pedway.events.open('e1'));
    await popup(page).getByRole('button', { name: 'Remind me: Lunch on the Pedway' }).click();
    await expect(page.locator('#remind-text')).toHaveValue('Lunch on the Pedway');
    await expect(page.locator('#remind-when')).toHaveValue('2099-12-12T12:00');
    await expect(page.locator('#remind-lead')).toHaveValue('1h');
    await page.locator('#remind-save').click();
    await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('#approve').click();
    await expect(page.locator('#app-status')).toContainText('Reminder saved: Lunch on the Pedway, 2099-12-12 12:00');
    const [name] = Object.keys(cronly.jobs);
    expect(name).toMatch(/^pedway--r-m[0-9a-z]+$/);
    expect(cronly.jobs[name]).toMatchObject({ action: name, cron: '0 11 12 12 *', timezone: 'America/Chicago', missed: 'run_once' });
    const action = cronly.actions[name];
    expect(action).toMatchObject({ type: 'http', method: 'POST', url: 'https://subetha.us/', headers: { Authorization: '{{dba.subetha.us}}' } });
    const body = JSON.parse(action.body);
    expect(body).toMatchObject({ topic: '@me/pedway_reminders', title: 'Reminder: Lunch on the Pedway', tags: ['reminder'] });
    expect(JSON.parse(body.message)).toMatchObject({ pedway: 'reminder', v: 1, text: 'Lunch on the Pedway', due: '2099-12-12T18:00:00.000Z', at: 'dp3wq08p0' });
    // It carries the map, so Show opens it from any device.
    expect(JSON.parse(body.message).link).toMatch(/^#v1\./);
    // Each save was priced first: the action and the job.
    expect(cronly.quotes).toBe(2);

    // Scheduled lists it, and Cancel removes it from cronly.
    await page.evaluate(() => document.getElementById('scheduled-open').click());
    const row = page.locator(`#scheduled-list [data-job="${name.replace('pedway--', '')}"]`);
    await expect(row).toContainText('Reminder: Lunch on the Pedway');
    await row.getByRole('button', { name: 'Cancel: Lunch on the Pedway' }).click();
    await expect(page.locator('#scheduled-status')).toHaveText('Lunch on the Pedway is cancelled.');
    expect(cronly.removed).toEqual([name]);
    await expect(page.locator('#scheduled-empty')).toBeVisible();
  });

  test('a reminder within 30 days is one cronly one-time run, which Cancel cancels', async ({ page, context }) => {
    await fakeFrame(context);
    await fakeSubEtha(context);
    const cronly = await fakeCronly(context);
    await approvedBefore(page);
    await setViewer(page, { handle: 'me' });
    await open(page);
    const due = Math.ceil((Date.now() + 3 * 86400e3) / 3600e3) * 3600e3;
    const wall = new Date(due).toLocaleString('sv-SE', { timeZone: 'America/Chicago' }).slice(0, 16).replace(' ', 'T');
    await page.evaluate(() => document.getElementById('scheduled-open').click());
    await page.locator('#scheduled-remind').click();
    await page.locator('#remind-text').fill('Farmers market');
    await page.locator('#remind-when').fill(wall);
    await page.locator('#remind-lead').selectOption('0');
    await page.locator('#remind-save').click();
    await expect(page.locator('#app-status')).toContainText('Reminder saved: Farmers market');
    const [name] = Object.keys(cronly.jobs);
    // A job with no schedule of its own, and one run at the time, in UTC.
    expect(cronly.jobs[name]).toMatchObject({ action: name, cron: null, enabled: true });
    const [[id, run]] = Object.entries(cronly.once);
    expect(run).toMatchObject({ job: name, state: 'scheduled', body: { at: new Date(due).toISOString(), definition_hash: 'def1', execution_limit_microdollars: 50 } });
    // Priced first: the action, the job and the run.
    expect(cronly.quotes).toBe(3);

    await page.evaluate(() => document.getElementById('scheduled-open').click());
    const row = page.locator(`#scheduled-list [data-job="${name.replace('pedway--', '')}"]`);
    await expect(row).toContainText('Reminder: Farmers market');
    // Pausing would make cronly refuse the run, so a one-time reminder has no Pause.
    await expect(row.locator('.scheduled-pause')).toHaveCount(0);
    await row.getByRole('button', { name: 'Cancel: Farmers market' }).click();
    await expect(page.locator('#scheduled-status')).toHaveText('Farmers market is cancelled.');
    expect(cronly.once[id].state).toBe('cancelled');
    expect(cronly.removed).toEqual([name]);
  });

  test('Post later schedules a channel post that repeats every week', async ({ page, context }) => {
    await fakeFrame(context);
    await fakeSubEtha(context);
    const cronly = await fakeCronly(context);
    await approvedBefore(page);
    await setViewer(page, { handle: 'me', publisher: 'Pat' });
    await open(page);
    await openChannel(page);
    await page.locator('#channel-text').fill('Market opens at nine');
    await page.locator('#channel-post-later').click();
    await expect(page.locator('#post-later-what')).toHaveText("Macy's: Market opens at nine");
    await page.locator('#post-later-how').selectOption('week');
    await page.locator('#post-later-save').click();
    await expect(page.locator('#post-later-status')).toHaveText('Choose at least one day of the week.');
    await page.locator('#post-later-day-1').check();
    await page.locator('#post-later-save').click();
    await expect(page.locator('#post-later-dialog')).toBeHidden();
    await expect(page.locator('#channel-send-state')).toHaveText('Scheduled. See More → Scheduled.');
    await expect(page.locator('#channel-text')).toHaveValue('');
    const [name] = Object.keys(cronly.jobs);
    expect(name).toMatch(/^pedway--p-m[0-9a-z]+$/);
    expect(cronly.jobs[name]).toMatchObject({ cron: '0 9 * * 1', timezone: 'America/Chicago', missed: 'skip' });
    const body = JSON.parse(cronly.actions[name].body);
    expect(body.topic).toBe('@me/pedway_p-w114824291');
    expect(JSON.parse(body.message)).toMatchObject({ kind: 'text', place: 'w114824291', text: 'Market opens at nine', by: { name: 'Pat' } });
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.getElementById('scheduled-open').click());
    await expect(page.locator('#scheduled-list .scheduled-item')).toContainText('Every Mon at 9:00 AM');
  });

  test('Remind me is on places, media items and posts, and leaves out what has no time', async ({ page, context }) => {
    await fakeFrame(context);
    await fakeSubEtha(context);
    const cronly = await fakeCronly(context);
    await approvedBefore(page);
    await setViewer(page, { handle: 'me' });
    await open(page);
    const market = item('m1', '**Market** opens\nAll week', { time: '2099-12-12T09:00:00-06:00' });
    await open(page, await build(page, { src: 'Market', map: { view: { c: [41.88386, -87.62693], z: 17 }, media: [market] } }));
    // A media item: its note's first line, at its time, an hour ahead.
    await page.evaluate(() => pedway.media.open('m1'));
    await popup(page).locator('.media-remind').click();
    await expect(page.locator('#remind-text')).toHaveValue('Market opens');
    await expect(page.locator('#remind-when')).toHaveValue('2099-12-12T09:00');
    await expect(page.locator('#remind-lead')).toHaveValue('1h');
    await page.keyboard.press('Escape');

    // A place: its name and spot, and a time to choose.
    await page.evaluate(() => pedway.data.loaded);
    const name = await page.evaluate(() => {
      let found = null;
      pedway.data.groups.get('cta').eachLayer(layer => layer.eachLayer?.(marker => { if (!found && marker.feature?.properties.name) found = marker; }));
      pedway.map.setView(found.getLatLng(), 17, { animate: false });
      found.openPopup();
      return found.feature.properties.name;
    });
    await popup(page).getByRole('button', { name: `Remind me: ${name}` }).click();
    await expect(page.locator('#remind-text')).toHaveValue(name);
    await expect(page.locator('#remind-when')).toHaveValue('');
    await page.locator('#remind-when').fill('2099-12-13T08:00');
    await page.locator('#remind-save').click();
    await expect(page.locator('#app-status')).toContainText(`Reminder saved: ${name}, 2099-12-13 08:00`);
    const [job] = Object.keys(cronly.jobs);
    expect(cronly.jobs[job].cron).toBe('0 8 13 12 *');
    expect(JSON.parse(JSON.parse(cronly.actions[job].body).message).at).toMatch(/^[0-9b-hjkmnp-z]{9}$/);
  });

  test('Remind me is left out where scheduling is not available', async ({ page }) => {
    await page.route('**/src/services.js', async route => {
      const body = (await (await route.fetch()).text()).replace(/export async function openServices\(/, 'export async function openServices() { throw new Error("off"); }\nasync function unused(');
      await route.fulfill({ contentType: 'text/javascript', body });
    });
    await open(page);
    await open(page, await build(page, { src: 'Benches', map: { view: { c: [41.88386, -87.62693], z: 17 }, pins: [{ id: 'p1', at: 'dp3wq08p0', label: 'Bench' }] } }));
    await openPin(page, 'p1');
    await expect(popup(page).getByRole('button', { name: 'Share Bench on SubEtha' })).toBeVisible();
    await expect(popup(page).getByRole('button', { name: /^Remind me/ })).toHaveCount(0);
  });

  test('a reminder sent while away shows when the app opens, with Show', async ({ page, context }) => {
    await fakeFrame(context);
    const due = new Date(Date.now() + 3600e3).toISOString();
    const reminder = { id: ULID(40), time: Math.floor(Date.now() / 1000), event: 'message', topic: '@me/pedway_reminders', title: 'Reminder: Lunch',
      message: JSON.stringify({ pedway: 'reminder', v: 1, text: 'Lunch', due, at: 'dp3wq08p0', place: "Macy's" }) };
    await fakeSubEtha(context, { topics: { '@me/pedway_reminders': { posts: [reminder] } } });
    await fakeCronly(context);
    await approvedBefore(page);
    await setViewer(page, { handle: 'me' });
    await open(page);
    await expect(page.locator('#app-status')).toContainText("Reminder: Lunch at Macy's");
    await page.locator('#reminder-show').click();
    await expect.poll(() => page.evaluate(() => pedway.map.getZoom())).toBeGreaterThanOrEqual(17);
  });

  test('Scheduled quotes notifications only after connecting', async ({ page, context }) => {
    await fakeFrame(context);
    const subetha = await fakeSubEtha(context);
    await fakeCronly(context);
    await setViewer(page, { handle: 'me' });
    await open(page);
    const supported = await page.evaluate(() => Boolean(pedway.services?.push?.status().supported));
    test.skip(!supported, 'Web Push is unavailable in this browser');
    await page.evaluate(() => document.getElementById('scheduled-open').click());
    await expect(page.locator('#scheduled-connect')).toBeVisible();
    expect(subetha.prices).toBe(0);
    await page.locator('#scheduled-notify').click();
    await expect(page.locator('#scheduled-status')).toHaveText('Connect first to turn on notifications.');
    await page.locator('#scheduled-connect').click();
    await page.frameLocator('#fk-dba-frame iframe.fk-dba-frame').locator('#approve').click();
    await expect(page.locator('#scheduled-connect')).toBeHidden();
    await expect.poll(() => subetha.prices).toBe(1);
  });

  test('an event’s spot channel is watched for unread posts when its map opens', async ({ page, context }) => {
    const SPOT = 's-dp3wq08p0';
    const spotPost = postEnvelope(ULID(45), 'alice', SPOT, { id: 'e45', kind: 'text', at: 'dp3wq08p0', time: '2026-11-28T17:05:00-06:00', text: 'Table by the east door' });
    await fakeSubEtha(context, { topics: { [`@alice/pedway_${SPOT}`]: { posts: [spotPost] } } });
    await setViewer(page, { follows: ['alice'] });
    await open(page);
    const href = await build(page, { src: 'Lunch', map: { view: { c: [41.88386, -87.62693], z: 17 }, events: [{ ...LUNCH, ch: SPOT }] } });
    await open(page, href);
    await expect(page.locator('.unread-badge')).toHaveAttribute('aria-label', '1 unread post at Lunch on the Pedway');
  });
});

test.describe('posts on the map', () => {
  const ALICE_POST = postEnvelope(ULID(1), 'alice', 'p-w114824291', item('a1', 'Windows are up', { by: { name: 'Alice' } }));
  const marker = (page, id) => page.locator(`.post-marker[data-media="${id}"]`);
  async function readChannel(page) {
    await openChannel(page);
    await expect.poll(() => shown(page)).toContain(ULID(1));
    await page.keyboard.press('Escape');
  }
  async function openPost(page, id) {
    await page.evaluate(id => pedway.posts.open(id), id);
    await expect(popup(page).locator(`.post-popup[data-media="${id}"]`)).toBeVisible();
    await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
  }

  test('posts read in a channel show on the map with their own popup, and in the Media panel', async ({ page, context }) => {
    await fakeSubEtha(context, { topics: { '@alice/pedway_p-w114824291': { posts: [ALICE_POST] } } });
    await setViewer(page, { follows: ['alice'] });
    await open(page);
    await readChannel(page);
    await expect(marker(page, ULID(1))).toHaveCount(1);
    await openPost(page, ULID(1));
    const body = popup(page).locator('.post-popup');
    await expect(body.locator('h3')).toHaveText("Note at Macy's");
    await expect(body.locator('.media-by')).toHaveText('By Alice (@alice), on SubEtha');
    await expect(body.locator('.media-remove')).toHaveCount(0);
    await expect(body.getByRole('button', { name: 'Mute @alice' })).toBeVisible();

    // View shows it with the map's own items, and says where its handle comes from.
    await body.locator('.media-view').click();
    await expect(page.locator('#media-viewer .media-by')).toHaveText('By Alice (@alice), on SubEtha');
    await page.keyboard.press('Escape');

    // Channel opens the thread it came from.
    await openPost(page, ULID(1));
    await popup(page).locator('.post-channel').click();
    await expect(page.locator('#channel-dialog h2')).toHaveText("Macy's: channel");
    await page.keyboard.press('Escape');

    // The Media panel lists it, marked, and its filters apply to it.
    await page.locator('#media-panel-open').click();
    await page.locator('#media-filters summary').click();
    await page.locator('#filter-where').selectOption('all');
    await expect(page.locator(`#media-list [data-media="${ULID(1)}"]`)).toContainText('Alice (@alice) · channel post');
    await page.locator('#filter-kind-text').uncheck();
    await expect(marker(page, ULID(1))).toHaveCount(0);
    // None of it is in the map's link.
    expect(JSON.stringify((await snapshot(page)).map)).not.toContain(ULID(1));
  });

  test('kept posts show after a reload, and their channels in view are asked for newer ones', async ({ page, context }) => {
    const topics = { '@alice/pedway_p-w114824291': { posts: [ALICE_POST] } };
    const log = await fakeSubEtha(context, { topics });
    await setViewer(page, { follows: ['alice'] });
    await open(page);
    await readChannel(page);
    topics['@alice/pedway_p-w114824291'].posts.push(postEnvelope(ULID(2), 'alice', 'p-w114824291', item('a2', 'Now a line')));
    // Unload the first page before resetting log.polls so no pending timer from it fires during reload.
    await page.goto('about:blank');
    log.polls.length = 0;

    await open(page);
    await expect(marker(page, ULID(1))).toHaveCount(1);
    await page.evaluate(() => { pedway.map.setView([41.88386, -87.62693], 16, { animate: false }); });
    await expect(marker(page, ULID(2))).toHaveCount(1);
    expect(channelPolls(log)).toEqual(['@alice/pedway_p-w114824291']);
    // Once per channel per page: moving again asks nobody.
    await page.evaluate(() => { pedway.map.setView([41.884, -87.627], 17, { animate: false }); });
    await page.waitForTimeout(1500);
    expect(channelPolls(log)).toHaveLength(1);
  });

  test('Hide and Mute from a post’s popup take it off the map; Save to map copies it into the link', async ({ page, context }) => {
    await fakeSubEtha(context, { topics: {
      '@alice/pedway_p-w114824291': { posts: [ALICE_POST] },
      '@bob/pedway_p-w114824291': { posts: [postEnvelope(ULID(2), 'bob', 'p-w114824291', item('b1', 'Spam'))] } } });
    await setViewer(page, { follows: ['alice', 'bob'] });
    await open(page);
    await readChannel(page);
    await expect(page.locator('.post-marker')).toHaveCount(2);

    await openPost(page, ULID(1));
    await popup(page).locator('.post-save').click();
    await expect(popup(page).locator('.post-save')).toHaveText('Saved to map');
    expect((await snapshot(page)).map.media.map(value => value.id)).toEqual(['a1']);
    await popup(page).locator('.post-hide').click();
    await expect(marker(page, ULID(1))).toHaveCount(0);
    await openPost(page, ULID(2));
    await popup(page).getByRole('button', { name: 'Mute @bob' }).click();
    await expect(page.locator('.post-marker')).toHaveCount(0);

    // The layer switch hides them all, and stays this map's choice.
    await page.evaluate(key => { const value = JSON.parse(localStorage.getItem(key)); localStorage.setItem(key, JSON.stringify({ ...value, hidden: [], mutes: [] })); }, VIEWER_KEY);
    await page.evaluate(() => pedway.posts.refilter());
    await expect(page.locator('.post-marker')).toHaveCount(2);
    await page.locator('#layers-open').click();
    await page.locator('#layer-posts').uncheck();
    await expect(page.locator('.post-marker')).toHaveCount(0);
    expect((await snapshot(page)).map.layers.posts).toBe(false);
  });
});

