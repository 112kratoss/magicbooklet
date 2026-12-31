import { expect, test, type Page } from '@playwright/test';

/**
 * The agents' setup page (`/mcp`): what only a browser can say of it. Its first address goes on
 * working, hash included, and the tabs stay in reach while the cards that follow them are read.
 * The words of each tab are `mcp-page.test.tsx`'s, and how they fit a phone `public-pages-polish.spec.ts`'s.
 */

const COLD_PAGE = { timeout: 45_000 };

test.describe.configure({ timeout: 180_000 });

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

test('the first address opens the new one, on the app its hash names and from the top', async ({ page, request }) => {
  await page.goto('/developers/mcp?from=plugin#codex', COLD_PAGE);
  await expect(page).toHaveURL(/\/mcp\?from=plugin#codex$/);
  await expect(tab(page, 'Codex')).toHaveAttribute('aria-selected', 'true', COLD_PAGE);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Create images and videos inside Codex');
  await expect(page.locator('#setup-codex')).toBeVisible();
  await expect(page.locator('#setup-claude')).toBeHidden();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // For good, so a search engine moves its entry; and the posting connector's page under it stays.
  const moved = await request.get('/developers/mcp', { maxRedirects: 0, timeout: 0 });
  expect(moved.status()).toBe(308);
  expect(moved.headers().location).toBe('/mcp');
  expect((await request.get('/developers/mcp/posting', { maxRedirects: 0, timeout: 0 })).status()).toBe(200);
});

test('on a desktop the tabs stay under the top bar, and changing app there changes the cards and not the place', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/mcp', COLD_PAGE);
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Make an ad' }) });
  await expect(card.getByRole('link', { name: /^Try in Claude/ })).toBeVisible(COLD_PAGE);
  // The click has to reach the page's script, not the server's HTML.
  await expect(async () => {
    await tab(page, 'Cursor').click();
    await expect(page.locator('#setup-cursor')).toBeVisible({ timeout: 1_000 });
  }).toPass(COLD_PAGE);
  await tab(page, 'Claude').click();

  await card.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const header = (await page.locator('header.app-shell-header').boundingBox())!;
  const tabs = (await page.getByRole('tablist', { name: 'Your app' }).boundingBox())!;
  expect(Math.abs(tabs.y - (header.y + header.height)), 'the tabs sit right under the top bar').toBeLessThanOrEqual(1);
  const before = (await card.boundingBox())!.y;

  await tab(page, 'ChatGPT').click();
  await expect(card.getByRole('link', { name: /^Try in ChatGPT/ })).toHaveAttribute('href', /^https:\/\/chatgpt\.com\/\?q=Plan/);
  await expect(page).toHaveURL(/#chatgpt$/);
  await expect.poll(async () => Math.abs((await card.boundingBox())!.y - before), { message: 'the card moved by' }).toBeLessThanOrEqual(2);
});

test('on a phone each picture is there by the time it is scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/mcp', COLD_PAGE);
  const pictures = page.locator('main img:visible');
  await expect(pictures).toHaveCount(7, COLD_PAGE); // The example's, and one for each prompt.
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), {
      message: `${await picture.getAttribute('alt')}: loaded`,
    }).toBe(true);
  }
});
