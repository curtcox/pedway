import { test, expect } from '@playwright/test';
import { blankTiles, open, build, popup } from './helpers.js';
import { MEDIA_MAP } from './fixtures.js';

test.beforeEach(({ page }) => blankTiles(page));

async function openMap(page, doc = MEDIA_MAP) {
  await open(page);
  await open(page, await build(page, doc));
  await page.evaluate(() => pedway.data.loaded);
}
async function view(page, id) {
  await page.evaluate(id => pedway.media.open(id), id);
  await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
  await popup(page).locator(`.media-popup[data-media="${id}"] .media-view`).click();
  await expect(page.locator('#media-viewer')).toBeVisible();
}
const viewer = page => page.locator('#media-viewer');

test('View opens an item larger, and Previous, Next and the arrow keys step through the map’s items', async ({ page }) => {
  const contacted = [];
  page.on('request', request => { const { hostname } = new URL(request.url()); if (hostname === '256t.us' || hostname.endsWith('example.com')) contacted.push(request.url()); });
  await openMap(page);
  await view(page, 'm1');
  await expect(viewer(page).locator('h2')).toHaveText("Photo at Macy's");
  await expect(viewer(page)).toHaveAttribute('data-media', 'm1');
  await expect(page.locator('#media-viewer-position')).toHaveText('1 of 3');
  await expect(page.locator('#media-viewer-previous')).toBeDisabled();
  await expect(page.locator('#media-viewer-next')).toBeFocused();
  await expect(viewer(page).locator('.media-when time')).toHaveText('Sat, Nov 28, 2026, 5:05 PM');
  await expect(viewer(page).locator('.media-by')).toHaveText('By Alice (@alice), as named in this map');
  await expect(viewer(page).locator('.media-text strong')).toHaveText('up');
  await expect(viewer(page).locator('.media-card-label')).toHaveText('Photo file on HashBin (256t.us)');
  await expect(viewer(page).getByRole('button', { name: 'Show photo here' })).toBeVisible();
  await expect(viewer(page).locator('.open-in summary')).toHaveText('Open in…');

  await page.locator('#media-viewer-next').click();
  await expect(viewer(page).locator('h2')).toHaveText('Note');
  await expect(viewer(page).locator('.media-viewer-note')).toHaveText('Meet by the clock.');
  await expect(page.locator('#media-viewer-position')).toHaveText('2 of 3');
  await page.keyboard.press('ArrowRight');
  await expect(viewer(page).locator('h2')).toHaveText('Video');
  await expect(viewer(page).locator('.media-card-label')).toHaveText('Video file on video.example.com');
  await expect(page.locator('#media-viewer-next')).toBeDisabled();
  await expect(page.locator('#media-viewer-previous')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#media-viewer-position')).toHaveText('3 of 3');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#media-viewer-position')).toHaveText('2 of 3');

  // Show on map closes the viewer and opens the item's popup.
  await page.locator('#media-viewer-map').click();
  await expect(viewer(page)).toBeHidden();
  await expect(popup(page).locator('.media-popup[data-media="n1"]')).toBeVisible();
  expect(contacted).toEqual([]);
});

test('the viewer steps only through what the filter shows, and Escape closes it', async ({ page }) => {
  await openMap(page, { ...MEDIA_MAP, map: { ...MEDIA_MAP.map, filter: { kinds: ['photo', 'video'] } } });
  await view(page, 'v1');
  await expect(page.locator('#media-viewer-position')).toHaveText('2 of 2');
  await page.locator('#media-viewer-previous').click();
  await expect(viewer(page)).toHaveAttribute('data-media', 'm1');
  await page.keyboard.press('Escape');
  await expect(viewer(page)).toBeHidden();
});

test('a sideways swipe across the picture steps through items; a vertical one does not', async ({ page }) => {
  await openMap(page);
  await view(page, 'n1');
  const stage = viewer(page).locator('.media-viewer-stage');
  const swipe = async (dx, dy) => {
    await stage.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 300, clientY: 200 });
    await stage.dispatchEvent('pointerup', { pointerType: 'touch', clientX: 300 + dx, clientY: 200 + dy });
  };
  await swipe(-120, 10);
  await expect(page.locator('#media-viewer-position')).toHaveText('3 of 3');
  await swipe(20, 160);
  await expect(page.locator('#media-viewer-position')).toHaveText('3 of 3');
  await swipe(120, -5);
  await expect(page.locator('#media-viewer-position')).toHaveText('2 of 3');
});

test('a HashBin file shows in the viewer when asked, checked against its CID', async ({ page }) => {
  await open(page);
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 48;
    canvas.getContext('2d').fillRect(0, 0, 64, 48);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    return [...new Uint8Array(await blob.arrayBuffer())];
  });
  const cid = await page.evaluate(async bytes => (await import('./vendor/fragment-kit-v0.12.1/src/core/cid.js')).computeCID(Uint8Array.from(bytes)), bytes);
  await page.route('https://256t.us/**', route => route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: Buffer.from(bytes) }));
  await openMap(page, { src: 'One photo', map: { view: { c: [41.88386, -87.62693], z: 17 }, media: [
    { id: 'p1', kind: 'photo', src: { cid, ext: 'jpg', type: 'image/jpeg' }, at: 'dp3wq08p0', time: '2026-11-28T17:05:00-06:00' }] } });
  await view(page, 'p1');
  await expect(viewer(page).locator('.media-viewer-nav')).toBeHidden();
  await expect(page.locator('#media-viewer-map')).toBeFocused();
  await viewer(page).getByRole('button', { name: 'Show photo here' }).click();
  await expect(viewer(page).locator('.media-remote img')).toBeVisible();
  await expect(viewer(page).locator('.media-remote')).toContainText('Checked: this is the file the map names.');
});
