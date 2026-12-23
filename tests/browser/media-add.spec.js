import { test, expect } from '@playwright/test';
import { blankTiles, open, snapshot, written, popup, openAddMedia } from './helpers.js';
import { exifSegment } from '../exif-fixture.js';

test.beforeEach(({ page }) => blankTiles(page));
// Macy's on State Street: the building w114824291 in the data.
const MACYS = [41.88386, -87.62693];

async function start(page) {
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  await page.evaluate(([lat, lon]) => { pedway.map.setView([lat, lon], 17, { animate: false }); }, MACYS);
  await openAddMedia(page);
  await expect(page.locator('#media-dialog #media-choose')).toBeVisible();
}
const added = async page => (await snapshot(page)).map.media;

// A small JPEG drawn in the page, with a camera's EXIF block (time and position) put in.
async function cameraPhoto(page, exif) {
  const bytes = await page.evaluate(async segment => {
    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 48;
    const context = canvas.getContext('2d');
    context.fillStyle = '#c0392b'; context.fillRect(0, 0, 64, 48);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    const jpeg = new Uint8Array(await blob.arrayBuffer());
    return [...jpeg.subarray(0, 2), ...segment, ...jpeg.subarray(2)];
  }, [...exifSegment(exif)]);
  return Buffer.from(bytes);
}

test('a note is added at the place it is near, with its time and author, and goes into the link', async ({ page }) => {
  await start(page);
  await page.locator('#media-note').click();
  await expect(page.locator('#media-form')).toBeVisible();
  await expect(page.locator('#media-text')).toBeFocused();
  await expect(page.locator('#media-place')).toHaveValue('w114824291');
  await expect(page.locator('#media-place option:checked')).toHaveText(/^Macy's(?: \(\d+ m\))?$/);
  await page.locator('#media-text').fill('Windows are **up**.');
  await page.locator('#media-time').fill('2026-11-28T17:05');
  await page.locator('#media-level').selectOption('street');
  await page.locator('#media-by').fill('Alice');
  await page.locator('#media-save').click();
  await expect(page.locator('#media-dialog')).toBeHidden();

  const [item] = await added(page);
  expect(item).toMatchObject({ kind: 'text', place: 'w114824291', level: 'street', time: '2026-11-28T17:05:00-06:00', by: { name: 'Alice' }, text: 'Windows are **up**.' });
  expect(item.at).toHaveLength(9);
  await expect(popup(page).locator('.media-popup h3')).toHaveText("Note at Macy's");
  const href = await written(page);
  await open(page, href);
  expect(await added(page)).toEqual([item]);

  // The name is remembered for next time, in this browser only.
  await openAddMedia(page);
  await page.locator('#media-note').click();
  await expect(page.locator('#media-by')).toHaveValue('Alice');
});

test('a note needs text, and a location must be in Chicago', async ({ page }) => {
  await start(page);
  await page.locator('#media-note').click();
  await page.locator('#media-save').click();
  await expect(page.locator('#media-form')).toBeVisible();
  expect(await added(page)).toEqual([]);
  await page.locator('#media-text').fill('Hello');
  await page.locator('#media-location').fill('40.75, -73.98');
  await page.locator('#media-location').press('Tab');
  await expect(page.locator('#media-location-error')).toHaveText('Media must be in the Chicago area.');
  await page.locator('#media-save').click();
  await expect(page.locator('#media-location')).toHaveAttribute('aria-invalid', 'true');
  await page.locator('#media-at-centre').click();
  await expect(page.locator('#media-location-error')).toHaveText('');
  await page.locator('#media-coarse').check();
  await page.locator('#media-save').click();
  const [item] = await added(page);
  expect(item.at).toHaveLength(7);
});

test('a pasted link guesses what it shows and stays a link', async ({ page }) => {
  await start(page);
  await page.locator('#media-link').click();
  await page.locator('#media-url').fill('https://www.youtube.com/watch?v=abc');
  await expect(page.locator('#media-kind')).toHaveValue('video');
  await page.locator('#media-url').fill('https://example.com/story');
  await expect(page.locator('#media-kind')).toHaveValue('link');
  await page.locator('#media-kind').selectOption('photo');
  await page.locator('#media-save').click();
  const [item] = await added(page);
  expect(item).toMatchObject({ kind: 'photo', src: { url: 'https://example.com/story' } });
  await expect(popup(page).locator('a.media-link')).toHaveAttribute('href', 'https://example.com/story');
});

test('a photo takes the camera’s time, offers its position, loses its camera data, and stays in this browser', async ({ page }) => {
  const contacted = [];
  page.on('request', request => { if (new URL(request.url()).hostname === '256t.us') contacted.push(request.url()); });
  await start(page);
  const photo = await cameraPhoto(page, { time: '2026:11:28 17:05:09', lat: 41.8826, lon: -87.6403 });
  await page.locator('#media-photo-input').setInputFiles({ name: 'IMG_0001.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect(page.locator('#media-form')).toBeVisible();
  await expect(page.locator('#media-preview img')).toBeVisible();
  await expect(page.locator('#media-preview .media-details')).toContainText('Photo · 64 × 48');
  await expect(page.locator('#media-time')).toHaveValue('2026-11-28T17:05');
  await expect(page.locator('#media-time-note')).toContainText('From the photo');
  // The camera's position is offered, never used unasked.
  await expect(page.locator('#media-place')).toHaveValue('w114824291');
  await page.locator('#media-at-photo').click();
  await expect(page.locator('#media-location')).toHaveValue('41.882600, -87.640300');
  await page.locator('#media-at-centre').click();
  await page.locator('#media-text').fill('Holiday windows');
  await page.locator('#media-save').click();
  await expect(page.locator('#media-dialog')).toBeHidden();

  const [item] = await added(page);
  expect(item).toMatchObject({ kind: 'photo', place: 'w114824291', time: '2026-11-28T17:05:09-06:00', w: 64, h: 48, src: { ext: 'jpg', type: 'image/jpeg' } });
  // The map names the file by its CID; this browser holds the bytes, without the camera's EXIF.
  const stored = await page.evaluate(async cid => {
    const { readExif } = await import('./src/media-input.js');
    const { verify } = await import('./vendor/fragment-kit-v0.12.0/src/core/cid.js');
    const blob = await (await pedway.mediaStore).get(cid);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return { exif: readExif(bytes.buffer), size: bytes.length, type: blob.type, verified: await verify(cid, bytes) };
  }, item.src.cid);
  expect(stored).toEqual({ exif: {}, size: item.src.size, type: 'image/jpeg', verified: true });

  const local = popup(page).locator('.media-popup .media-local');
  await expect(local.locator('img')).toBeVisible();
  await expect(local).toContainText('Kept only in this browser');
  await expect(popup(page).locator('.media-popup a.media-link')).toBeHidden();
  expect(contacted).toEqual([]);
});

test('a video that records its location is refused; Back returns to the choices', async ({ page }) => {
  await start(page);
  const box = (type, body) => { const size = 8 + body.length; return [size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255, ...Buffer.from(type, 'latin1'), ...body]; };
  const mov = Buffer.from([...box('ftyp', [...Buffer.from('qt  ')]), ...box('moov', box('udta', box('©xyz', [...Buffer.from('+41.88-087.62/')])))]);
  await page.locator('#media-file-input').setInputFiles({ name: 'IMG_0002.MOV', mimeType: 'video/quicktime', buffer: mov });
  await expect(page.locator('#media-choose-error')).toContainText('records where it was made');
  await expect(page.locator('#media-choose')).toBeVisible();
  await page.locator('#media-file-input').setInputFiles({ name: 'big.mp3', mimeType: 'audio/mpeg', buffer: Buffer.alloc(5 * 1024 * 1024 + 1) });
  await expect(page.locator('#media-choose-error')).toContainText('at most 5.0 MB');

  await page.locator('#media-note').click();
  await page.locator('#media-back').click();
  await expect(page.locator('#media-choose')).toBeVisible();
  await expect(page.locator('#media-form')).toBeHidden();
  await page.locator('#media-cancel').isHidden();
});
