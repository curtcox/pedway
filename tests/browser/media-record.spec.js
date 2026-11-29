import { test, expect } from '@playwright/test';
import { blankTiles, open, snapshot, popup, openAddMedia } from './helpers.js';

// Recording needs a microphone and camera. Chromium can fake both; the others cannot here.
test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium can fake a microphone and camera.');
test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }, permissions: ['microphone', 'camera'] });
test.beforeEach(({ page }) => blankTiles(page));

for (const kind of ['audio', 'video']) {
  test(`recording ${kind === 'audio' ? 'sound' : 'video'} adds it to the map, kept in this browser`, async ({ page }) => {
    await open(page);
    await page.evaluate(() => { pedway.map.setView([41.88386, -87.62693], 17, { animate: false }); });
    await openAddMedia(page);
    await page.locator(`#media-record-${kind}`).click();
    await expect(page.locator('#media-recorder')).toBeVisible();
    await page.locator('#media-save').click();
    await expect(page.locator('#media-error')).toHaveText('Record something first.');
    await page.locator('#media-record-start').click();
    await expect(page.locator('#media-record-start')).toHaveText('Stop');
    if (kind === 'video') await expect(page.locator('#media-live')).toBeVisible();
    await expect(page.locator('#media-record-clock')).toContainText('0:02');
    await page.locator('#media-record-start').click();
    await expect(page.locator('#media-record-start')).toHaveText('Record again');
    await expect(page.locator(`#media-preview ${kind}`)).toBeVisible();
    await page.locator('#media-save').click();
    await expect(page.locator('#media-dialog')).toBeHidden();
    const [item] = (await snapshot(page)).map.media;
    expect(item.kind).toBe(kind);
    expect(item.src.type).toMatch(new RegExp(`^${kind}/(webm|mp4)$`));
    expect(item.dur).toBeGreaterThan(1.5);
    if (kind === 'video') expect(item.w).toBeGreaterThan(0);
    await expect(popup(page).locator(`.media-local ${kind}`)).toBeVisible();
  });
}
