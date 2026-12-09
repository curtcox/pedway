import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { blankTiles, open, openPin, menu, openAddMedia } from './helpers.js';
import { MEDIA_MAP } from './fixtures.js';

test.beforeEach(({ page }) => blankTiles(page));
// Without fades, popups are fully opaque when axe checks their contrast.
test.use({ contextOptions: { reducedMotion: 'reduce' } });

// Fails on any WCAG 2.2 A/AA problem axe finds, and lists them readably.
async function audit(page, include) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  if (include) builder = builder.include(include);
  const { violations } = await builder.analyze();
  const report = violations.map(v => `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes.slice(0, 5).map(n => n.target.join(' ')).join('\n  ')}`);
  expect(report, report.join('\n')).toEqual([]);
}

test('the map page has no WCAG A/AA problems', async ({ page }) => {
  await open(page, './?example=stations');
  await page.evaluate(() => pedway.data.loaded);
  await audit(page);
});

test('the layers panel, a pin popup and the pin editor have no WCAG A/AA problems', async ({ page }) => {
  await open(page, './?example=meet');
  await page.evaluate(() => pedway.data.loaded);
  await page.locator('#layers-open').click();
  await audit(page, '.layers-control');
  await page.keyboard.press('Escape');
  await openPin(page, 'meet');
  await audit(page, '.leaflet-popup');
  await page.locator('.leaflet-popup .pin-edit').click();
  await expect(page.locator('#pin-dialog')).toBeVisible();
  await audit(page, '#pin-dialog');
});

test('a media popup has no WCAG A/AA problems, asking whether to load from HashBin', async ({ page }) => {
  // With Load media automatically set to Ask each time, the popup asks before loading.
  // The viewer settings' key (src/viewer-settings.js), predating the kit's storage prefix.
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ autoload: 'ask' })), 'pedway.viewer.v1');
  await open(page);
  // Only the photo: on a phone the other markers can sit under the popup's close button,
  // which axe counts as crowded touch targets though the popup covers them.
  const doc = { ...MEDIA_MAP, map: { ...MEDIA_MAP.map, media: MEDIA_MAP.map.media.slice(0, 1) } };
  await open(page, await page.evaluate(doc => pedway.urlState.build(doc).href, doc));
  await page.evaluate(() => Promise.all([pedway.data.loaded, pedway.mediaStore]));
  await page.evaluate(() => pedway.media.open('m1'));
  await expect(page.locator('.leaflet-popup .media-popup h3').last()).toHaveText("Photo at Macy's");
  await expect(page.locator('.leaflet-popup .media-ask').last()).toBeVisible();
  await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
  await audit(page, '.leaflet-popup');
});

test('the Media panel and its filters have no WCAG A/AA problems', async ({ page }) => {
  await open(page);
  await open(page, await page.evaluate(doc => pedway.urlState.build(doc).href, { ...MEDIA_MAP, map: { ...MEDIA_MAP.map, view: { c: [41.8839, -87.6271], z: 15 }, filter: { where: 'all', daytime: ['09:00', '18:00'] } } }));
  await page.evaluate(() => pedway.data.loaded);
  await page.locator('#media-panel-open').click();
  await page.locator('#media-filters summary').click();
  await expect(page.locator('#media-list button')).toHaveCount(3);
  await audit(page, '#media-panel');
  await audit(page, '.media-panel-control');
});

test('the Pedway diagram panel has no WCAG A/AA problems', async ({ page }) => {
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  await page.locator('#layers-open').click();
  await page.locator('#diagram-open').click();
  await expect(page.locator('#diagram-stage svg.diagram-svg')).toBeVisible();
  await page.locator('#diagram-route-details summary').click();
  const fromOption = await page.locator('#diagram-route-from option', { hasText: 'Clark/Lake' }).first().getAttribute('value');
  const toOption = await page.locator('#diagram-route-to option', { hasText: 'Lake' }).filter({ hasNotText: 'Clark/Lake' }).first().getAttribute('value');
  await page.locator('#diagram-route-from').selectOption(fromOption);
  await page.locator('#diagram-route-to').selectOption(toOption);
  await expect(page.locator('#diagram-route-summary')).toContainText('min');
  await audit(page, '#diagram-panel');
});

test('the media viewer has no WCAG A/AA problems', async ({ page }) => {
  await open(page);
  await open(page, await page.evaluate(doc => pedway.urlState.build(doc).href, MEDIA_MAP));
  await page.evaluate(() => pedway.data.loaded);
  await page.evaluate(() => pedway.viewer.open(pedway.snapshot().map.media, 'm1'));
  await expect(page.locator('#media-viewer h2')).toHaveText("Photo at Macy's");
  await audit(page, '#media-viewer');
  await page.locator('#media-viewer-next').click();
  await expect(page.locator('#media-viewer h2')).toHaveText('Note');
  await audit(page, '#media-viewer');
});

test('a place channel has no WCAG A/AA problems', async ({ page, context }) => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  const post = { id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', time: 1764371100, event: 'message', topic: '@alice/pedway_p-w114824291', content_type: 'application/json',
    message: JSON.stringify({ id: 'a1', kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', by: { name: 'Alice' }, text: 'Windows are up' }) };
  await context.route('https://subetha.us/**', route => route.request().url().includes('/@bob/') ? route.fulfill({ status: 404, headers: cors, body: '{}' })
    : route.fulfill({ headers: cors, contentType: 'application/x-ndjson', body: route.request().url().includes('poll=1') ? JSON.stringify(post) + '\n' : '' }));
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ follows: ['alice', 'bob'], mutes: ['carol'] })), 'pedway.viewer.v1');
  await open(page);
  await page.evaluate(() => pedway.channels.open({ channel: 'p-w114824291', place: 'w114824291', title: "Macy's", lat: 41.88386, lon: -87.62693 }));
  await expect(page.locator('#channel-posts .channel-post')).toHaveCount(1);
  await page.locator('#channel-people summary').click();
  await audit(page, '#channel-dialog');
});

test('sharing on SubEtha, its shared view, unread badges and shared pins have no WCAG A/AA problems', async ({ page, context }) => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  const share = { id: '01JD5Z8W3V6X0M3K9Q2T4R7B1D', time: Math.floor(Date.now() / 1000) - 60, event: 'message', topic: '@alice/pedway_shared',
    message: JSON.stringify({ pedway: 'share', v: 1, kind: 'pin', id: 'm2', comment: 'Shade', pin: { at: 'dp3wmbx00', label: 'Bench', icon: 'star', color: '#2563eb', md: 'After 3' } }) };
  const post = { id: '01JD5Z8W3V6X0M3K9Q2T4R7B1C', time: Math.floor(Date.now() / 1000) - 60, event: 'message', topic: '@alice/pedway_p-w114824291',
    message: JSON.stringify({ id: 'a1', kind: 'text', at: 'dp3wq08p0', place: 'w114824291', time: '2026-11-28T17:05:00-06:00', text: 'Windows are up' }) };
  await context.route('https://subetha.us/**', route => {
    const url = route.request().url(), body = url.includes('pedway_shared') ? share : url.includes('pedway_p-w114824291') ? post : null;
    if (url.includes('poll=1') && !body) return route.fulfill({ status: 404, headers: cors, body: '{}' });
    return route.fulfill({ headers: cors, contentType: 'application/x-ndjson', body: url.includes('poll=1') ? JSON.stringify(body) + '\n' : '' });
  });
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ follows: ['alice'], channels: ['p-w114824291'] })), 'pedway.viewer.v1');
  await open(page, './?example=meet');
  await expect(page.locator('.unread-badge')).toHaveCount(1);
  await expect(page.locator('.shared-pin-marker')).toHaveCount(1);
  await audit(page, '.leaflet-marker-pane');
  await page.evaluate(() => pedway.channelList.open());
  await audit(page, '#channels-dialog');
  await page.locator('#channels-shared').click();
  await expect(page.locator('#channel-posts .channel-share')).toHaveCount(1);
  await audit(page, '#channel-dialog');
  await page.keyboard.press('Escape');
  await page.locator('#share-open').click();
  await page.locator('#share-post').click();
  await expect(page.locator('#share-post-dialog')).toBeVisible();
  await audit(page, '#share-post-dialog');
});

test('Scheduled, Remind me and Post later have no WCAG A/AA problems', async ({ page, context }) => {
  const cors = { 'Access-Control-Allow-Origin': '*' };
  await context.route('https://subetha.us/**', route => route.fulfill({ status: 404, headers: cors, body: '{}' }));
  await page.addInitScript(key => localStorage.setItem(key, JSON.stringify({ handle: 'me' })), 'pedway.viewer.v1');
  await open(page);
  await page.evaluate(() => document.getElementById('scheduled-open').click());
  await expect(page.locator('#scheduled-connect')).toBeVisible();
  await audit(page, '#scheduled-dialog');
  await page.locator('#scheduled-remind').click();
  await expect(page.locator('#remind-dialog')).toBeVisible();
  await page.locator('#remind-save').click();
  await expect(page.locator('#remind-status')).toHaveText('Say what to remind you of.');
  await audit(page, '#remind-dialog');
  await page.keyboard.press('Escape');
  await page.evaluate(() => pedway.channels.open({ channel: 'p-w114824291', place: 'w114824291', title: "Macy's", lat: 41.88386, lon: -87.62693 }));
  await page.locator('#channel-text').fill('Market opens at nine');
  await page.locator('#channel-post-later').click();
  await page.locator('#post-later-how').selectOption('week');
  await audit(page, '#post-later-dialog');
  await page.locator('#post-later-how').selectOption('cron');
  await audit(page, '#post-later-dialog');
});

test('the Add media dialog has no WCAG A/AA problems at either step', async ({ page }) => {
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  await openAddMedia(page);
  await expect(page.locator('#media-choose')).toBeVisible();
  await audit(page, '#media-dialog');
  await page.locator('#media-link').click();
  await expect(page.locator('#media-form')).toBeVisible();
  await expect(page.locator('#media-place option')).not.toHaveCount(0);
  await audit(page, '#media-dialog');
});

test('data popups have no WCAG A/AA problems', async ({ page }) => {
  await open(page, './?example=stations');
  await page.evaluate(() => pedway.data.loaded);
  for (const name of ['Clark/Lake', 'Millennium Station']) {
    await page.evaluate(name => {
      for (const key of ['cta', 'metra']) pedway.data.groups.get(key).eachLayer(geo => geo.eachLayer(shape => {
        if (shape.feature.properties.name === name) shape.openPopup();
      }));
    }, name);
    await expect(page.locator('.leaflet-popup .data-popup h3').last()).toHaveText(name);
    // Audit once the popup's auto-pan has finished: mid-pan, Leaflet's close button can overlap the map controls.
    await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
    await audit(page, '.leaflet-popup');
  }
});

test('the share, export and more dialogs have no WCAG A/AA problems', async ({ page }) => {
  await open(page, './?example=stations');
  await page.locator('#share-open').click();
  await expect(page.locator('dialog[open]')).toBeVisible();
  await audit(page, 'dialog[open]');
  await page.keyboard.press('Escape');
  await menu(page, 'export-open');
  await expect(page.locator('#export-dialog')).toBeVisible();
  await audit(page, '#export-dialog');
  await page.keyboard.press('Escape');
  await menu(page, 'moderation-open');
  await expect(page.locator('#moderation-dialog')).toBeVisible();
  await audit(page, '#moderation-dialog');
});

test('the examples page has no WCAG A/AA problems', async ({ page }) => {
  await page.goto('./examples.html');
  await expect(page.locator('a').first()).toBeVisible();
  await audit(page);
});

test('the about dialog explains data, privacy and keyboard use', async ({ page }) => {
  await page.route('**/data/index.json', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({
      format: 'pedway-data-index', version: 1, current: '2026-12-09',
      snapshots: [{ id: '2026-12-09' }, { id: '2026-11-24' }],
    }),
  }));
  await open(page);
  await page.evaluate(() => pedway.data.loaded);
  await menu(page, 'about-open');
  const dialog = page.locator('#about-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('OpenStreetMap');
  await expect(dialog).toContainText('Keyboard');
  await expect(page.locator('#about-snapshot-select')).toBeVisible();
  for (const link of await dialog.locator('a').all()) await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await audit(page, '#about-dialog');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('reduced motion turns off map animation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  expect(await page.evaluate(() => [pedway.map.options.zoomAnimation, pedway.map.options.fadeAnimation])).toEqual([false, false]);
  await page.locator('.leaflet-control-zoom-in').click();
  expect(await page.evaluate(() => pedway.map._animatingZoom)).toBeFalsy();
});

test('pins and the search suggestions can be reached and used with the keyboard', async ({ page }) => {
  await open(page, './?example=meet');
  await page.evaluate(() => pedway.data.loaded);
  const marker = page.locator('.leaflet-marker-icon.pin-marker').first();
  await expect(marker).toHaveAttribute('tabindex', '0');
  await expect(marker).toHaveAttribute('role', 'button');
  await marker.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.leaflet-popup .pin-popup')).toBeVisible();
  await page.locator('#search-input').fill('Clark');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.search-option').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('#search-input')).toBeFocused();
  await expect(page.locator('#search-results')).toBeHidden();
});
