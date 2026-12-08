import { test, expect, type Page } from '@playwright/test';

// Smoke tests: the production build starts, the map renders and the main flows work.
// External data (tiles, bulletins, weather) is loaded live, so assertions stay coarse.

/** Fail the test on uncaught exceptions in the page. */
function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function openApp(page: Page, path = '/') {
  await page.goto(path);
  await page.waitForFunction(() => performance.getEntriesByName('firno:map-idle').length > 0, null, { timeout: 90_000 });
}

test('app starts and renders the map', async ({ page }) => {
  const errors = trackErrors(page);
  await openApp(page);
  await expect(page.locator('.maplibregl-canvas')).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Bereiche' })).toBeVisible();
  await expect(page.getByRole('combobox').or(page.getByPlaceholder(/suchen/i)).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('tabs switch between map layers, tours and planning', async ({ page }) => {
  const errors = trackErrors(page);
  await openApp(page);
  const tabs = page.getByRole('tablist', { name: 'Bereiche' });
  await tabs.getByRole('tab', { name: /Touren/ }).click();
  await expect(page.getByText('Deine Touren an einem Ort')).toBeVisible();
  await tabs.getByRole('tab', { name: /Planen/ }).click();
  await expect(page.getByRole('heading', { name: 'Tour planen' })).toBeVisible();
  await tabs.getByRole('tab', { name: /Karte/ }).click();
  await expect(page.getByText('Gelände', { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('each tab has its own URL; tab, map view and base map survive a reload; back goes to the previous tab', async ({ page }) => {
  const errors = trackErrors(page);
  await openApp(page, '/?grundkarte=winter#12.50/47.50000/11.00000');
  const tabs = page.getByRole('tablist', { name: 'Bereiche' });
  await tabs.getByRole('tab', { name: /Planen/ }).click();
  await expect(page).toHaveURL(/\/planen\?.*grundkarte=winter.*#12\.50\/47\.50000\/11\.00000/);
  await page.reload();
  await page.waitForFunction(() => performance.getEntriesByName('firno:map-idle').length > 0, null, { timeout: 90_000 });
  await expect(page.getByRole('heading', { name: 'Tour planen' })).toBeVisible();
  await expect(page).toHaveURL(/#12\.50\/47\.50000\/11\.00000/);
  await tabs.getByRole('tab', { name: /Touren/ }).click();
  await expect(page).toHaveURL(/\/touren\?/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Tour planen' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('legal and info pages load', async ({ page }) => {
  for (const [path, title] of [['/impressum', /Impressum/], ['/quellen', /Quellen/], ['/hilfe', /Hilfe/]] as const) {
    await page.goto(path);
    await expect(page.locator('#page-title')).toHaveText(title);
  }
});

test.describe('desktop only', () => {
  test.skip(({ isMobile }) => isMobile, 'drawing on the map is covered on desktop');

  test('toggling a layer is remembered after reload', async ({ page }) => {
    await openApp(page);
    const slope = page.getByRole('checkbox', { name: /Hangneigung/ });
    await expect(slope).not.toBeChecked();
    await slope.check();
    await page.reload();
    await page.waitForFunction(() => performance.getEntriesByName('firno:map-idle').length > 0, null, { timeout: 90_000 });
    await expect(page.getByRole('checkbox', { name: /Hangneigung/ })).toBeChecked();
  });

  test('draw a straight route, get a walking-time forecast and insert an anchor point', async ({ page }) => {
    const errors = trackErrors(page);
    await openApp(page);
    await page.getByRole('tablist', { name: 'Bereiche' }).getByRole('tab', { name: /Planen/ }).click();
    await page.getByRole('button', { name: 'Route zeichnen' }).click();
    // Straight lines: no dependency on the external router (the routing choice appears once drawing starts)
    await page.getByRole('group', { name: 'Wegführung' }).getByRole('button', { name: 'Gerade' }).click();
    const map = page.locator('.maplibregl-canvas');
    const box = (await map.boundingBox())!;
    await map.click({ position: { x: box.width * 0.35, y: box.height * 0.6 } });
    await map.click({ position: { x: box.width * 0.6, y: box.height * 0.4 } });
    await expect(page.getByText(/Gehzeit-Prognose/i)).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.profile svg[role="img"]')).toBeVisible();
    // A click on the drawn route inserts a draggable anchor point between start and finish
    await expect(page.locator('.wp')).toHaveCount(2);
    await map.click({ position: { x: box.width * 0.475, y: box.height * 0.5 } });
    await expect(page.locator('.wp')).toHaveCount(3);
    await expect(page.locator('.wp').nth(1)).toHaveText('1');
    expect(errors).toEqual([]);
  });
});
