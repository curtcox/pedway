import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { blankTiles, open, snapshot, build, written, popup, menu } from './helpers.js';

import { CID, MEDIA_MAP } from './fixtures.js';

test.beforeEach(({ page }) => blankTiles(page));

async function openMedia(page, id) {
  await page.evaluate(id => pedway.media.open(id), id);
  await expect(page.locator(`.leaflet-popup .media-popup[data-media="${id}"]`).last()).toBeVisible();
  await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
}

test('a link’s media items show as markers whose popups say what, when, where and who, and load nothing', async ({ page }) => {
  const contacted = [];
  page.on('request', request => { const { hostname } = new URL(request.url()); if (hostname === '256t.us' || hostname.endsWith('example.com')) contacted.push(request.url()); });
  await open(page);
  await open(page, await build(page, MEDIA_MAP));
  await expect(page.locator('.media-marker')).toHaveCount(3);
  await expect(page.locator('.media-marker[data-media="m1"]')).toHaveAttribute('title', 'Photo, Sat, Nov 28, 2026, 5:05 PM');

  await openMedia(page, 'm1');
  const body = popup(page).locator('.media-popup');
  await expect(body.locator('h3')).toHaveText("Photo at Macy's");
  await expect(body.locator('time')).toHaveText('Sat, Nov 28, 2026, 5:05 PM');
  await expect(body.locator('time')).toHaveAttribute('datetime', '2026-11-28T17:05:00-06:00');
  await expect(body.locator('.media-level')).toHaveText('At street level');
  await expect(body.locator('.media-by')).toHaveText('By Alice (@alice), as named in this map');
  await expect(body.locator('.media-text strong')).toHaveText('up');
  await expect(body.locator('.media-details')).toHaveText('1600 × 1200 · 793 KB');
  const link = body.locator('a.media-link');
  await expect(link).toHaveText('Open photo');
  await expect(link).toHaveAttribute('href', `https://256t.us/${CID}.jpg`);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(body.locator('.media-open')).toContainText('on 256t.us');

  await openMedia(page, 'n1');
  await expect(popup(page).locator('.media-popup h3')).toHaveText('Note');
  await expect(popup(page).locator('.media-popup time')).toHaveText('Sat, Nov 28, 2026, 5:30 PM');
  await expect(popup(page).locator('.media-popup a.media-link')).toHaveCount(0);
  await openMedia(page, 'v1');
  await expect(popup(page).locator('.media-popup a.media-link')).toHaveText('Open video');
  await expect(popup(page).locator('.media-popup .media-details')).toHaveText('0:42');
  // A shared map never makes its viewers contact the hosts its media lives on.
  expect(contacted).toEqual([]);
});

test('removing a media item and switching the media layer off both go into the link', async ({ page }) => {
  await open(page);
  await open(page, await build(page, MEDIA_MAP));
  await openMedia(page, 'n1');
  await popup(page).locator('.media-remove').click();
  await expect(page.locator('.media-marker')).toHaveCount(2);
  expect((await snapshot(page)).map.media.map(item => item.id)).toEqual(['m1', 'v1']);

  await page.locator('#layers-open').click();
  await expect(page.locator('#layers-map')).toHaveText('On this map');
  await page.locator('#layer-media').uncheck();
  await expect(page.locator('.media-marker')).toHaveCount(0);
  await page.locator('#layers-open').click();
  await expect(page.locator('#layers-panel')).toBeHidden();
  const href = await written(page);
  await open(page, href);
  expect((await snapshot(page)).map.layers.media).toBe(false);
  await expect(page.locator('.media-marker')).toHaveCount(0);
  await page.locator('#layers-open').click();
  await page.locator('#layer-media').check();
  await expect(page.locator('.media-marker')).toHaveCount(2);
  await expect(page.locator('.media-marker[data-media="v1"]')).toHaveCount(1);
});

test('media goes out in GeoJSON and comes back when the file is opened', async ({ page }) => {
  await open(page);
  await open(page, await build(page, MEDIA_MAP));
  await written(page);
  const doc = await snapshot(page);
  await menu(page, 'export-open');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-geojson').click()]);
  await expect(page.locator('#export-status')).toHaveText('Downloaded 3 media items as GeoJSON.');
  await page.locator('#export-dialog .fk-close').click();
  const text = await fs.readFile(await download.path(), 'utf8');
  expect(JSON.parse(text).features.map(f => f.properties.name)).toEqual(['Photo', 'Note', 'Video']);

  await open(page, './');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), menu(page, 'file-open')]);
  await chooser.setFiles({ name: 'windows.geojson', mimeType: 'application/geo+json', buffer: Buffer.from(text) });
  await expect.poll(() => snapshot(page)).toEqual(doc);
  await expect(page.locator('.media-marker')).toHaveCount(3);
});
