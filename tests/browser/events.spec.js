import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { blankTiles, open, build, snapshot, written, popup } from './helpers.js';

test.beforeEach(({ page }) => blankTiles(page));
test.use({ contextOptions: { reducedMotion: 'reduce' } });

const EVENT = { id: 'e1', title: 'Lunch on the Pedway', start: '2099-12-12T12:00:00-06:00', end: '2099-12-12T13:30:00-06:00', at: 'dp3wq08p0', md: 'Meet at **the clock**.' };
// Add event is in the toolbar on wide screens, and in the More menu on phones.
async function addEvent(page) {
  if (await page.locator('#event-add').isVisible()) return page.locator('#event-add').click();
  await page.locator('.fk-more').click();
  await page.locator('#fk-more-drawer button', { hasText: 'Add event' }).click();
}
async function openEvent(page, id) {
  await page.evaluate(id => pedway.events.open(id), id);
  await expect(popup(page).locator(`.event-popup[data-event="${id}"]`)).toBeVisible();
  await page.waitForFunction(() => !pedway.map._panAnim?._inProgress && !pedway.map._animatingZoom);
}
async function audit(page, include) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include(include).analyze();
  expect(violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('Add event puts an event on the map, in the link, with its Chicago time', async ({ page }) => {
  await open(page);
  await addEvent(page);
  await expect(page.locator('#event-dialog')).toBeVisible();
  await expect(page.locator('#event-delete')).toBeHidden();
  await audit(page, '#event-dialog');
  await page.locator('#event-save').click();
  await expect(page.locator('#event-error')).toHaveText('An event needs a title.');
  await page.locator('#event-title').fill('Holiday walk');
  await page.locator('#event-start').fill('2099-12-24T17:00');
  await page.locator('#event-end').fill('2099-12-24T16:00');
  await page.locator('#event-save').click();
  await expect(page.locator('#event-error')).toHaveText('The event ends before it starts.');
  await page.locator('#event-end').fill('2099-12-24T19:00');
  await page.locator('#event-save').click();
  await expect(page.locator('#event-dialog')).toBeHidden();
  const [event] = (await snapshot(page)).map.events;
  expect(event).toMatchObject({ id: 'e1', title: 'Holiday walk', start: '2099-12-24T17:00:00-06:00', end: '2099-12-24T19:00:00-06:00', md: '' });
  await expect(popup(page).locator('.event-when')).toHaveText('Thu, Dec 24, 2099, 5:00 PM to 7:00 PM');
  await expect(page.locator('.event-marker[data-event="e1"]')).toHaveCount(1);

  // It is in the link: whoever opens it sees the event.
  const link = await written(page);
  await page.evaluate(() => localStorage.clear());
  await open(page, './');
  await open(page, link);
  await expect(page.locator('.event-marker[data-event="e1"]')).toHaveCount(1);
});

test('an event’s popup downloads a calendar file, edits, moves to its channel and deletes', async ({ page }) => {
  await open(page);
  await open(page, await build(page, { src: 'Events', map: { view: { c: [41.88386, -87.62693], z: 17 }, events: [EVENT] } }));
  await openEvent(page, 'e1');
  const body = popup(page).locator('.event-popup');
  await expect(body.locator('h3')).toHaveText('Lunch on the Pedway');
  await expect(body.locator('.pin-note strong')).toHaveText('the clock');
  await audit(page, '.leaflet-popup');
  const [download] = await Promise.all([page.waitForEvent('download'), body.getByRole('button', { name: 'Add to calendar: Lunch on the Pedway' }).click()]);
  expect(download.suggestedFilename()).toBe('lunch-on-the-pedway.ics');
  const text = await (await download.createReadStream()).toArray().then(chunks => Buffer.concat(chunks).toString());
  expect(text).toContain('DTSTART:20991212T180000Z');
  expect(text).toContain('SUMMARY:Lunch on the Pedway');
  expect(text).toMatch(/URL:http.*#/);

  // Channel opens a spot channel at the event, kept with it.
  await body.getByRole('button', { name: 'Channel: Lunch on the Pedway' }).click();
  await expect(page.locator('#channel-dialog h2')).toHaveText('Lunch on the Pedway: channel');
  expect((await snapshot(page)).map.events[0].ch).toBe('s-dp3wq08p0');
  await page.keyboard.press('Escape');

  await openEvent(page, 'e1');
  await popup(page).getByRole('button', { name: 'Edit Lunch on the Pedway' }).click();
  await expect(page.locator('#event-start')).toHaveValue('2099-12-12T12:00');
  await page.locator('#event-title').fill('Late lunch');
  await page.locator('#event-save').click();
  expect((await snapshot(page)).map.events[0].title).toBe('Late lunch');
  await openEvent(page, 'e1');
  await popup(page).getByRole('button', { name: 'Edit Late lunch' }).click();
  await page.locator('#event-delete').click();
  expect((await snapshot(page)).map.events).toBeUndefined();
});

test('the Events layer switch hides events, and a past event is marked over', async ({ page }) => {
  await open(page);
  await open(page, await build(page, { src: 'Events', map: { view: { c: [41.88386, -87.62693], z: 17 }, events: [{ ...EVENT, start: '2020-01-01T12:00:00-06:00', end: undefined }] } }));
  await expect(page.locator('.event-marker.event-past')).toHaveCount(1);
  await openEvent(page, 'e1');
  await expect(popup(page)).toContainText('This event is over.');
  await page.locator('#layers-open').click();
  await page.getByRole('checkbox', { name: 'Events' }).uncheck();
  await expect(page.locator('.event-marker')).toHaveCount(0);
  expect((await snapshot(page)).map.layers.events).toBe(false);
});
