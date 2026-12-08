import { test, expect } from '@playwright/test';
import { blankTiles, open, build, snapshot, written, popup } from './helpers.js';
import { MEDIA_MAP } from './fixtures.js';

test.beforeEach(({ page }) => blankTiles(page));

// MEDIA_MAP: m1, a photo at Macy's by Alice (Nov 28, 5:05 PM); n1, a note (5:30 PM);
// v1, a video link (Nov 29, 9:00 AM). Zoomed out, all three are in view.
async function openPanel(page, doc = MEDIA_MAP) {
  await open(page);
  await open(page, await build(page, { ...doc, map: { ...doc.map, view: { c: [41.8839, -87.6271], z: 15 } } }));
  await page.evaluate(() => pedway.data.loaded);
  await page.locator('#media-panel-open').click();
  await expect(page.locator('#media-panel')).toBeVisible();
}
const listed = page => page.locator('#media-list button').evaluateAll(buttons => buttons.map(button => button.dataset.media));
const markers = page => page.locator('.media-marker').evaluateAll(list => list.map(marker => marker.dataset.media).sort());
async function showFilters(page) {
  const details = page.locator('#media-filters');
  if (!await details.evaluate(node => node.open)) await details.locator('summary').click();
}

test('the Media panel lists what is in view, oldest first, and an item shows on the map when chosen', async ({ page, isMobile }) => {
  await openPanel(page);
  await expect(page.locator('#media-panel-open')).toHaveText('Media (3)');
  await expect(page.locator('#media-panel-open')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('#media-count')).toHaveText('3 of 3 in view');
  expect(await listed(page)).toEqual(['m1', 'n1', 'v1']);
  await expect(page.locator('#media-list [data-media="m1"]')).toContainText("Photo at Macy's");
  await expect(page.locator('#media-list [data-media="m1"]')).toContainText('Sat, Nov 28, 2026, 5:05 PM · Alice (@alice)');
  await expect(page.locator('#media-list [data-media="m1"]')).toBeFocused();

  // Arrow keys move along the list; Enter shows the item.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#media-list [data-media="n1"]')).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.locator('#media-list [data-media="v1"]')).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(popup(page).locator('.media-popup[data-media="n1"]')).toBeVisible();

  // Moving the map changes what is in view.
  await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
  await page.evaluate(() => { pedway.map.closePopup(); pedway.map.setView([41.8786, -87.6251], 18, { animate: false }); });
  // On a phone the sheet steps aside to show the chosen item.
  if (isMobile) {
    await expect(page.locator('#media-panel')).toBeHidden();
    await page.locator('#media-panel-open').click();
  }
  await expect(page.locator('#media-count')).toHaveText('0 of 3 in view');
  await expect(page.locator('#media-empty')).toContainText('Nothing matches in the current view.');
  await showFilters(page);
  await page.locator('#filter-where').selectOption('all');
  await expect(page.locator('#media-count')).toHaveText('3 of 3');
  // Anywhere on this map widens only the list: every marker stays.
  expect(await markers(page)).toEqual(['m1', 'n1', 'v1']);

  await page.keyboard.press('Escape');
  await expect(page.locator('#media-panel')).toBeHidden();
  await expect(page.locator('#media-panel-open')).toBeFocused();
});

test('kind, level and publisher filters hide markers, travel in the link, and Clear filters undoes them', async ({ page }) => {
  await openPanel(page);
  await showFilters(page);
  for (const kind of ['audio', 'video', 'text', 'link']) await page.locator(`#filter-kind-${kind}`).uncheck();
  // The last kind cannot be unchecked: something always stays chosen.
  await page.locator('#filter-kind-photo').click();
  await expect(page.locator('#filter-kind-photo')).toBeChecked();
  expect(await listed(page)).toEqual(['m1']);
  expect(await markers(page)).toEqual(['m1']);
  await expect(page.locator('#media-panel-open')).toHaveClass(/filtered/);
  await expect(page.locator('#media-filters summary')).toHaveText('Filters (on)');
  expect((await snapshot(page)).map.filter).toEqual({ kinds: ['photo'] });

  await page.locator('#filter-kind-text').check();
  await page.locator('#filter-kind-video').check();
  await page.locator('#filter-level').selectOption('pedway');
  expect(await markers(page)).toEqual([]);
  await page.locator('#filter-level').selectOption('any');
  const people = page.locator('#filter-people');
  await expect(people.locator('label')).toHaveText(['Only people I follow (this device only)', 'Alice (@alice)', 'No name given']);
  await people.getByLabel('Alice (@alice)').uncheck();
  expect(await listed(page)).toEqual(['n1', 'v1']);
  expect((await snapshot(page)).map.filter).toEqual({ kinds: ['photo', 'video', 'text'], by: [''] });

  // A link with the filter opens filtered, with the controls showing it.
  const link = await written(page);
  await page.goto('about:blank');
  await open(page, link);
  expect(await markers(page)).toEqual(['n1', 'v1']);
  await page.locator('#media-panel-open').click();
  await showFilters(page);
  await expect(page.locator('#filter-kind-audio')).not.toBeChecked();
  await expect(people.getByLabel('Alice (@alice)')).not.toBeChecked();
  await page.locator('#filter-clear').click();
  expect(await markers(page)).toEqual(['m1', 'n1', 'v1']);
  expect('filter' in (await snapshot(page)).map).toBe(false);
  await expect(page.locator('#filter-clear')).toBeDisabled();
});

test('time filters: presets, a range, the timeline’s handles, and a time of day across days', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-28T17:40:00-06:00'));
  await openPanel(page);
  await showFilters(page);
  await page.locator('#filter-when').selectOption('hour');
  expect(await listed(page)).toEqual(['m1', 'n1']);
  await page.locator('#filter-when').selectOption('today');
  expect(await listed(page)).toEqual(['m1', 'n1']);
  expect((await snapshot(page)).map.filter).toEqual({ when: 'today' });

  await page.locator('#filter-when').selectOption('range');
  await expect(page.locator('#filter-from')).toBeVisible();
  await page.locator('#filter-from').fill('2026-11-28T17:10');
  expect(await listed(page)).toEqual(['n1', 'v1']);
  expect((await snapshot(page)).map.filter).toEqual({ from: '2026-11-28T17:10:00-06:00' });
  await page.locator('#filter-to').fill('2026-11-29T08:00');
  expect(await listed(page)).toEqual(['n1']);

  // The timeline's handles are sliders: moved by keyboard, they set the range too.
  await page.locator('#filter-when').selectOption('any');
  await expect(page.locator('#media-timeline .media-timeline-ticks span')).toHaveCount(3);
  await page.locator('#filter-end').focus();
  await page.keyboard.press('PageDown');
  await expect(page.locator('#filter-when')).toHaveValue('range');
  expect(await listed(page)).toEqual(['m1', 'n1']);
  expect(Object.keys((await snapshot(page)).map.filter)).toEqual(['to']);
  await expect(page.locator('#media-timeline .media-timeline-ticks span.in')).toHaveCount(2);

  await page.locator('#filter-when').selectOption('any');
  await page.locator('#filter-daytime').check();
  await page.locator('#filter-day-from').fill('17:00');
  await page.locator('#filter-day-to').fill('17:15');
  expect(await listed(page)).toEqual(['m1']);
  expect((await snapshot(page)).map.filter).toEqual({ daytime: ['17:00', '17:15'] });
  await page.locator('#filter-daytime').uncheck();
  expect(await listed(page)).toEqual(['m1', 'n1', 'v1']);
});

test('where: at a place from the items, or within a radius of the map centre', async ({ page }) => {
  await openPanel(page);
  await showFilters(page);
  await page.locator('#filter-where').selectOption('place');
  await expect(page.locator('#filter-place option')).toHaveText(["Macy's"]);
  expect(await listed(page)).toEqual(['m1']);
  expect(await markers(page)).toEqual(['m1']);
  expect((await snapshot(page)).map.filter).toEqual({ where: 'place', place: 'w114824291' });

  await page.evaluate(() => { pedway.map.setView([41.88386, -87.62693], 15, { animate: false }); });
  await page.locator('#filter-where').selectOption('near');
  await page.locator('#filter-radius').selectOption('100');
  expect(await listed(page)).toEqual(['m1']);
  await page.locator('#filter-radius').selectOption('1000');
  expect(await listed(page)).toEqual(['m1', 'n1', 'v1']);
  const { filter } = (await snapshot(page)).map;
  expect(filter.where).toBe('near');
  expect(filter.near).toHaveLength(7);
  expect(filter.r).toBe(1000);
});

test('an item added while a filter would hide it clears the filter', async ({ page }) => {
  await openPanel(page);
  await showFilters(page);
  await page.locator('#filter-level').selectOption('pedway');
  await page.evaluate(() => pedway.mediaEditor.open());
  await page.locator('#media-note').click();
  await page.locator('#media-text').fill('Lost umbrella at the info desk');
  await page.locator('#media-save').click();
  await expect(page.locator('#app-status')).toHaveText('The media filters were cleared to show what you added.');
  expect('filter' in (await snapshot(page)).map).toBe(false);
  await expect(page.locator('.media-marker')).toHaveCount(4);
});
