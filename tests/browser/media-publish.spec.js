import { test, expect } from '@playwright/test';
import { blankTiles, open, build, snapshot, written, popup, openAddMedia, menu } from './helpers.js';

// Pedway has no HashBin client ID yet, so these tests give the app one, and stand in for
// HashBin's publish window: it takes the bytes from the app, as HashBin does, and the test
// approves or cancels there, as the poster would.
const CLIENT_ID = 'pedway-test';
async function withClientId(context) {
  await context.route('**/src/config.js', async route => {
    const response = await route.fetch();
    route.fulfill({ response, body: (await response.text()).replace("hashbinClientId: ''", `hashbinClientId: '${CLIENT_ID}'`) });
  });
}
const FAKE_HASHBIN = `<!doctype html><meta charset="utf-8"><title>HashBin</title>
<p id="type"></p><button id="approve">Pay and publish</button> <button id="cancel">Cancel</button>
<script>
const state = new URLSearchParams(location.search).get('state');
let bytes = null;
const b64 = value => btoa(String.fromCharCode(...value)).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
async function cid(content) {
  const prefix = new Uint8Array(6);
  for (let i = 5, n = content.length; i >= 0; i--, n = Math.floor(n / 256)) prefix[i] = n % 256;
  return b64(prefix) + b64(content.length <= 64 ? content : new Uint8Array(await crypto.subtle.digest('SHA-512', content)));
}
const answer = message => { opener.postMessage({ type: 'hashbin:publish:result', state, ...message }, '*'); setTimeout(() => window.close(), 50); };
addEventListener('message', event => {
  if (event.data?.type !== 'hashbin:publish:request' || event.data.state !== state) return;
  bytes = event.data.bytes;
  document.querySelector('#type').textContent = event.data.contentType + ' ' + bytes.length;
  document.body.dataset.received = 'true';
});
document.querySelector('#approve').onclick = async () => answer({ cid: await cid(bytes) });
document.querySelector('#cancel').onclick = () => answer({ error: 'access_denied' });
opener.postMessage({ type: 'hashbin:publish:ready', state }, '*');
</script>`;
async function fakeHashBin(context) {
  const asked = [];
  await context.route('https://hashbin.org/**', route => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: FAKE_HASHBIN });
  });
  return asked;
}
// Macy's on State Street, the building w114824291 in the data.
const MACYS = [41.88386, -87.62693];

// A small JPEG drawn in the page.
const drawJpeg = page => page.evaluate(async () => {
  const canvas = document.createElement('canvas');
  canvas.width = 64; canvas.height = 48;
  const context = canvas.getContext('2d');
  context.fillStyle = '#2e86c1'; context.fillRect(0, 0, 64, 48);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return [...new Uint8Array(await blob.arrayBuffer())];
});

async function addPhoto(page, { publishing = true } = {}) {
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  await page.evaluate(([lat, lon]) => { pedway.map.setView([lat, lon], 17, { animate: false }); }, MACYS);
  await openAddMedia(page);
  await expect(page.locator('#media-choose .media-hint')).toContainText(publishing ? 'until you publish it to HashBin from its popup' : 'For now they are kept only in this browser');
  await page.locator('#media-photo-input').setInputFiles({ name: 'windows.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(await drawJpeg(page)) });
  await page.locator('#media-text').fill('Holiday windows');
  await page.locator('#media-save').click();
  await expect(page.locator('#media-dialog')).toBeHidden();
  const [item] = (await snapshot(page)).map.media;
  await expect(popup(page).locator('.media-local img')).toBeVisible();
  return item;
}

test.describe('publishing', () => {
  test.beforeEach(async ({ page, context }) => { await blankTiles(page); await withClientId(context); });

  test('a photo added here is published from its popup, approved in HashBin’s window, and then opens for anyone', async ({ page, context }) => {
    const asked = await fakeHashBin(context);
    const item = await addPhoto(page);
    const local = popup(page).locator('.media-local');
    await expect(local).toContainText('Kept only in this browser');
    await expect(popup(page).locator('a.media-link')).toBeHidden();
    const publish = local.getByRole('button', { name: 'Publish to HashBin' });
    await expect(publish).toBeEnabled();
    expect(asked).toEqual([]);

    const [hashbin] = await Promise.all([context.waitForEvent('page'), publish.click()]);
    await expect(hashbin.locator('body')).toHaveAttribute('data-received', 'true');
    await expect(hashbin.locator('#type')).toHaveText(`image/jpeg ${item.src.size}`);
    const url = new URL(asked[0]);
    expect(url.pathname).toBe('/publish');
    expect(url.searchParams.get('client_id')).toBe(CLIENT_ID);
    await expect(local.locator('.media-publish-status')).toHaveText('Waiting for HashBin…');
    await hashbin.locator('#approve').click();

    await expect(local.locator('.media-details')).toHaveText('Published to HashBin. Anyone with this map can now open it.');
    await expect(local.locator('.media-publish')).toHaveCount(0);
    await expect(popup(page).locator('a.media-link')).toHaveAttribute('href', `https://256t.us/${item.src.cid}.jpg`);
    expect(await page.evaluate(async cid => (await (await pedway.mediaStore).file(cid)).published, item.src.cid)).toBe(true);
    // The map is unchanged: it named the file by its CID from the start.
    expect((await snapshot(page)).map.media).toEqual([item]);

    await page.evaluate(() => { pedway.map.closePopup(); });
    await page.evaluate(id => pedway.media.open(id), item.id);
    await expect(popup(page).locator('.media-local')).toContainText('Published to HashBin. This browser keeps its own copy too.');
    await expect(popup(page).locator('.media-publish-button')).toHaveCount(0);
  });

  test('a publish cancelled in HashBin’s window leaves the file in this browser, ready to try again', async ({ page, context }) => {
    await fakeHashBin(context);
    const item = await addPhoto(page);
    const local = popup(page).locator('.media-local');
    const [hashbin] = await Promise.all([context.waitForEvent('page'), local.getByRole('button', { name: 'Publish to HashBin' }).click()]);
    await expect(hashbin.locator('body')).toHaveAttribute('data-received', 'true');
    await hashbin.locator('#cancel').click();
    await expect(local.locator('.media-publish-status')).toHaveText('The file was not published: it was cancelled on HashBin.');
    await expect(local.getByRole('button', { name: 'Publish to HashBin' })).toBeEnabled();
    await expect(local.locator('.media-details')).toContainText('Kept only in this browser');
    expect(await page.evaluate(async cid => (await (await pedway.mediaStore).file(cid)).published, item.src.cid)).toBe(false);
  });

  test('when HashBin answers by redirect, the map comes back and the file is marked as published', async ({ page }) => {
    const item = await addPhoto(page);
    // A real redirect loads the page afresh. Here the page stays, so first let its debounced
    // link write land: one still pending could replace the fragment the test goes to.
    await page.evaluate(() => { pedway.map.closePopup(); });
    await written(page);
    const map = await snapshot(page);
    // What the SDK keeps for a redirect, and the address HashBin sends the viewer back to.
    const href = await page.evaluate(async ({ item, map, clientId }) => {
      const { createStorage } = await import('./vendor/fragment-kit-v0.12.1/src/core/storage.js');
      const { encode64 } = await import('./vendor/fragment-kit-v0.12.1/src/core/bytes.js');
      const blob = await (await pedway.mediaStore).get(item.src.cid);
      const bytes = encode64(new Uint8Array(await blob.arrayBuffer()));
      createStorage({ prefix: 'pedway', kind: 'sessionStorage' }).setItem(`hashbin:publish:${clientId}:s1`,
        JSON.stringify({ bytes, clientState: { kind: 'media', cid: item.src.cid, snapshot: map }, createdAt: Date.now() }));
      return `./#hashbin_publish=s1&cid=${item.src.cid}`;
    }, { item, map, clientId: CLIENT_ID });
    await open(page, href);
    await expect(page.locator('#app-status')).toHaveText('Published to HashBin. Anyone with this map can now open the file.');
    await expect(popup(page).locator('.media-local')).toContainText('Published to HashBin');
    expect((await snapshot(page)).map.media).toEqual([item]);
    expect(await page.evaluate(() => pedway.urlState.parse(location.href).kind)).toBe('source');
  });

  test('About lists hashbin.org once files can be published', async ({ page }) => {
    await open(page);
    await menu(page, 'about-open');
    await expect(page.locator('#about-dialog')).toContainText('hashbin.org — Publishing a file you added');
  });
});

test.describe('showing a published file', () => {
  test.beforeEach(({ page }) => blankTiles(page));

  async function publishedMap(page, serve, { autoload = null, media = [] } = {}) {
    await open(page);
    if (autoload) {
      await page.locator('#layers-open').click();
      await page.locator('#media-autoload').selectOption(autoload);
      await page.locator('#layers-open').click();
    }
    const bytes = await drawJpeg(page);
    const cid = await page.evaluate(async bytes => (await import('./vendor/fragment-kit-v0.12.1/src/core/cid.js')).computeCID(Uint8Array.from(bytes)), bytes);
    const fetched = [];
    await page.route('https://256t.us/**', route => {
      fetched.push(route.request().url());
      return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: serve(Buffer.from(bytes)) });
    });
    const doc = { src: 'Windows', map: { view: { c: MACYS, z: 17 }, media: [
      { id: 'p1', kind: 'photo', src: { cid, ext: 'jpg', type: 'image/jpeg', size: bytes.length }, at: 'dp3wq08p0', time: '2026-11-28T17:05:00-06:00', text: 'Windows' },
      ...media.map(item => item.kind === 'photo' && !item.src ? { ...item, src: { cid, ext: 'jpg', type: 'image/jpeg' } } : item)] } };
    await open(page, await build(page, doc));
    await page.evaluate(() => pedway.media.open('p1'));
    return { cid, fetched };
  }

  test('a file someone else published loads only when asked, checked against its CID', async ({ page }) => {
    const { cid, fetched } = await publishedMap(page, bytes => bytes);
    const show = popup(page).getByRole('button', { name: 'Show photo here' });
    await expect(show).toBeVisible();
    await expect(popup(page).locator('.media-publish-button')).toHaveCount(0);
    expect(fetched).toEqual([]);
    await show.click();
    await expect(popup(page).locator('.media-remote img')).toBeVisible();
    await expect(popup(page).locator('.media-remote')).toContainText('Checked: this is the file the map names.');
    expect(fetched).toEqual([`https://256t.us/${cid}.jpg`]);
  });

  test('Load media automatically, From HashBin: a HashBin file loads as its popup opens; other hosts still wait for a tap', async ({ page }) => {
    const other = [];
    page.on('request', request => { if (new URL(request.url()).hostname.endsWith('example.com')) other.push(request.url()); });
    const { cid, fetched } = await publishedMap(page, bytes => bytes, { autoload: 'hashbin', media: [
      { id: 'l1', kind: 'video', src: { url: 'https://video.example.com/carols.mp4' }, at: 'dp3wq08p2', time: '2026-11-28T18:00:00-06:00' }] });
    await expect(popup(page).locator('.media-remote img')).toBeVisible();
    await expect(popup(page).locator('.media-card-label')).toHaveText('Photo file on HashBin (256t.us)');
    expect(fetched).toEqual([`https://256t.us/${cid}.jpg`]);
    await page.evaluate(() => pedway.media.open('l1'));
    const card = popup(page).locator('.media-popup[data-media="l1"] .media-card');
    await expect(card.locator('.media-card-label')).toHaveText('Video file on video.example.com');
    await expect(card).toContainText('Nothing is loaded from video.example.com until you open it.');
    await expect(card.locator('.media-show')).toHaveCount(0);
    expect(other).toEqual([]);
    // The choice is this browser's: it is still there after a reload, and never in the link.
    expect(JSON.stringify(await page.evaluate(() => pedway.snapshot()))).not.toContain('autoload');
    await page.reload();
    await page.locator('#layers-open').click();
    await expect(page.locator('#media-autoload')).toHaveValue('hashbin');
  });

  test('Load media automatically, Ask each time: asks once per page, and Not now leaves the button', async ({ page }) => {
    const { fetched } = await publishedMap(page, bytes => bytes, { autoload: 'ask', media: [
      { id: 'p2', kind: 'photo', at: 'dp3wq08p2', time: '2026-11-28T18:00:00-06:00' }] });
    const ask = popup(page).locator('.media-ask');
    await expect(ask).toContainText('Show photos, sound and video from HashBin (256t.us) while this page is open?');
    expect(fetched).toEqual([]);
    await ask.getByRole('button', { name: 'Not now' }).click();
    await expect(popup(page).getByRole('button', { name: 'Show photo here' })).toBeFocused();
    await page.evaluate(() => pedway.media.open('p2'));
    await expect(popup(page).locator('.media-popup[data-media="p2"] .media-show')).toBeVisible();
    await expect(popup(page).locator('.media-ask')).toBeHidden();
    expect(fetched).toEqual([]);

    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await page.evaluate(() => pedway.data.loaded);
    await page.evaluate(() => pedway.media.open('p1'));
    await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
    await popup(page).locator('.media-ask').getByRole('button', { name: 'Show them' }).click();
    await expect(popup(page).locator('.media-remote img')).toBeVisible();
    await page.evaluate(() => pedway.media.open('p2'));
    await expect(popup(page).locator('.media-popup[data-media="p2"] .media-remote img')).toBeVisible();
    // p2 is the same file as p1, so it comes from the copy kept when p1 arrived.
    expect(fetched).toHaveLength(1);
  });

  test('a file shown once is kept on this device and shows again without a connection', async ({ page }) => {
    const { fetched } = await publishedMap(page, bytes => bytes);
    await popup(page).getByRole('button', { name: 'Show photo here' }).click();
    await expect(popup(page).locator('.media-remote img')).toBeVisible();
    expect(fetched).toHaveLength(1);
    // Kept once it arrived (in the background), then the connection goes.
    await expect.poll(() => page.evaluate(async () => {
      const { openChannelStore } = await import('./src/channel-store.js');
      return Boolean(await (await openChannelStore()).file(pedway.snapshot().map.media[0].src.cid));
    })).toBe(true);
    await page.route('https://256t.us/**', route => route.abort('internetdisconnected'));
    await page.reload();
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await page.evaluate(() => pedway.media.open('p1'));
    await popup(page).getByRole('button', { name: 'Show photo here' }).click();
    await expect(popup(page).locator('.media-remote img')).toBeVisible();
    expect(fetched).toHaveLength(1);
  });

  test('a file that does not match its CID is not shown', async ({ page }) => {
    await publishedMap(page, bytes => { const changed = Buffer.from(bytes); changed[changed.length - 10] ^= 1; return changed; });
    await popup(page).getByRole('button', { name: 'Show photo here' }).click();
    await expect(popup(page).locator('.media-show-status')).toHaveText('The file HashBin sent does not match the one this map names, so it is not shown.');
    await expect(popup(page).locator('.media-remote img')).toHaveCount(0);
    await expect(popup(page).getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  test('without a client ID, files up to 1 MB publish through DBA and About lists hashbin.org', async ({ page }) => {
    await addPhoto(page, { publishing: true });
    await expect(popup(page).locator('.media-local')).toContainText('Kept only in this browser');
    await expect(popup(page).locator('.media-publish-button')).toBeEnabled();
    await expect(popup(page).locator('.media-publish')).toContainText('devicebasedauth.org (up to 1 MB)');
    await page.evaluate(() => { pedway.map.closePopup(); });
    await menu(page, 'about-open');
    await expect(page.locator('#about-dialog')).toContainText('256t.us');
    await expect(page.locator('#about-dialog')).toContainText('hashbin.org');
  });
});
