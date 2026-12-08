import { test, expect } from '@playwright/test';
import { blankTiles, open } from './helpers.js';

test.beforeEach(({ page }) => blankTiles(page));

test('the Pedway diagram opens from Layers, renders the octilinear SVG, and jumps to stations and entrances on the map', async ({ page }) => {
  await open(page);
  await page.evaluate(() => pedway.data.loaded);

  await page.locator('#layers-open').click();
  await expect(page.locator('#layers-panel')).toBeVisible();
  await page.locator('#diagram-open').click();
  await expect(page.locator('#layers-panel')).toBeHidden();
  await expect(page.locator('#diagram-panel')).toBeVisible();

  // Wait for the SVG diagram to render.
  const svg = page.locator('#diagram-stage svg.diagram-svg');
  await expect(svg).toBeVisible();
  expect(await svg.locator('polyline').count()).toBeGreaterThan(50);
  expect(await svg.locator('.diagram-station').count()).toBeGreaterThanOrEqual(10);

  // Zoom in and reset adjust the SVG viewBox.
  const initialBox = await svg.getAttribute('viewBox');
  await page.locator('#diagram-zoom-in').click();
  const zoomedBox = await svg.getAttribute('viewBox');
  expect(zoomedBox).not.toBe(initialBox);
  await page.locator('#diagram-zoom-reset').click();
  expect(await svg.getAttribute('viewBox')).toBe(initialBox);

  // Clicking a station in the list opens that station on the map with its popup.
  const clarkBtn = page.locator('#diagram-list button', { hasText: 'Clark/Lake' }).first();
  await expect(clarkBtn).toBeVisible();
  await clarkBtn.click();
  await expect(page.locator('.leaflet-popup .data-popup h3').last()).toHaveText('Clark/Lake');
  await expect(page.locator('.leaflet-popup .data-popup').last()).toContainText('Connects to the Pedway');

  // Reopen if mobile sheet stepped aside, then pick an entrance from the list.
  if (await page.locator('#diagram-panel').isHidden()) {
    await page.locator('#layers-open').click();
    await page.locator('#diagram-open').click();
    await expect(page.locator('#diagram-panel')).toBeVisible();
  }
  await page.locator('#diagram-filter').selectOption('entrance');
  const firstEntrance = page.locator('#diagram-list button').first();
  await expect(firstEntrance).toBeVisible();
  await firstEntrance.click();
  await expect(page.locator('.leaflet-popup .data-popup').last()).toBeVisible();
  await expect(page.locator('.leaflet-popup .data-popup h3').last()).not.toHaveText('Clark/Lake');

  // Verify the optional precomputed graph.json snapshot layer loads lazily when the snapshot ships it,
  // and that older snapshots (compat runs) still build a pedway-graph on the fly for walking directions.
  const graphState = await page.evaluate(async () => ({
    hasGraphLayer: Boolean(pedway.data.snapshot?.files?.graph),
    loadedFormat: (await pedway.data.graph())?.format ?? null,
    diagramFormat: pedway.diagram.graph?.format ?? null,
  }));
  expect(graphState.loadedFormat).toBe(graphState.hasGraphLayer ? 'pedway-graph' : null);
  expect(graphState.diagramFormat).toBe('pedway-graph');

  // Reopen if mobile sheet stepped aside after picking the entrance, then test Walking directions.
  if (await page.locator('#diagram-panel').isHidden()) {
    await page.locator('#layers-open').click();
    await page.locator('#diagram-open').click();
    await expect(page.locator('#diagram-panel')).toBeVisible();
  }
  await page.locator('#diagram-route-details summary').click();
  const fromOption = await page.locator('#diagram-route-from option', { hasText: 'Clark/Lake' }).first().getAttribute('value');
  const toOption = await page.locator('#diagram-route-to option', { hasText: 'Lake' }).filter({ hasNotText: 'Clark/Lake' }).first().getAttribute('value');
  await page.locator('#diagram-route-from').selectOption(fromOption);
  await page.locator('#diagram-route-to').selectOption(toOption);
  await expect(page.locator('#diagram-route-summary')).toContainText('min');
  expect(await page.locator('#diagram-route-steps li').count()).toBeGreaterThanOrEqual(3);
  expect(await svg.locator('.diagram-route-edge').count()).toBeGreaterThanOrEqual(1);
  await expect(page.locator('#route-clear-status')).toBeVisible();

  // Swap reverses start and destination; Clear removes the route highlight.
  await page.locator('#diagram-route-swap').click();
  expect(await page.locator('#diagram-route-from').inputValue()).toBe(toOption);
  await page.locator('#diagram-route-clear').click();
  await expect(page.locator('#diagram-route-summary')).toHaveText('');
  expect(await svg.locator('.diagram-route-edge').count()).toBe(0);

  // Close with Escape when open.
  if (await page.locator('#diagram-panel').isVisible()) {
    await page.locator('#diagram-close').focus();
    await page.keyboard.press('Escape');
    await expect(page.locator('#diagram-panel')).toBeHidden();
  }
});
