import { expect, test, type Page } from '@playwright/test';

/**
 * The agents' setup page (`/mcp`): what only a browser can say of it. Its first address goes on
 * working, hash included, and the tabs stay in reach while the cards that follow them are read.
 * The words of each tab are `mcp-page.test.tsx`'s, and how they fit a phone `public-pages-polish.spec.ts`'s.
 */

const COLD_PAGE = { timeout: 45_000 };

test.describe.configure({ timeout: 180_000 });

const APPS = ['Claude', 'ChatGPT', 'Claude Code', 'Codex', 'Cursor'];

/** As wide as the font GitHub's Linux runner falls back to, on a Mac and on the runner alike. */
const WIDE_FONT = 'Verdana, "DejaVu Sans", sans-serif';

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

/** Presses a tab until its setup shows: a press has to reach the page's script, not the server's HTML. */
async function firstPress(page: Page, name: string, setup: string) {
  await expect(async () => {
    await tab(page, name).click();
    await expect(page.locator(setup)).toBeVisible({ timeout: 1_000 });
  }).toPass(COLD_PAGE);
}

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
  // A card of the second row: with one of the first in the middle, the end of the setup is still at the
  // top of the window, and the browser keeps that in its place and not the cards.
  const card = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Post what you made' }) });
  await expect(card.getByRole('link', { name: /^Try in Claude/ })).toBeVisible(COLD_PAGE);
  await firstPress(page, 'Cursor', '#setup-cursor');
  await tab(page, 'Claude').click();

  await card.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const header = (await page.locator('header.app-shell-header').boundingBox())!;
  const tabs = (await page.getByRole('tablist', { name: 'Your app' }).boundingBox())!;
  expect(Math.abs(tabs.y - (header.y + header.height)), 'the tabs sit right under the top bar').toBeLessThanOrEqual(1);
  const before = (await card.boundingBox())!.y;

  await tab(page, 'ChatGPT').click();
  await expect(card.getByRole('link', { name: /^Try in ChatGPT/ })).toHaveAttribute('href', /^https:\/\/chatgpt\.com\/\?q=Post/);
  await expect(page).toHaveURL(/#chatgpt$/);
  await expect.poll(async () => Math.abs((await card.boundingBox())!.y - before), { message: 'the card moved by' }).toBeLessThanOrEqual(2);
});

// The buttons of a card differ from app to app. Where they went onto a second row for one app and
// not for another, each row of cards grew and pushed the next one down under the reader.
test('the prompt cards keep their height from app to app, in a wide font too', async ({ page }) => {
  await page.goto('/mcp', COLD_PAGE);
  await firstPress(page, 'Cursor', '#setup-cursor');
  const cards = page.getByRole('list').filter({ has: page.getByRole('heading', { name: 'Make an ad' }) });

  for (const font of ['its own font', 'a wide font']) {
    if (font === 'a wide font') await page.addStyleTag({ content: `* { font-family: ${WIDE_FONT} !important; }` });
    for (const width of [320, 390, 768, 1024, 1100, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const heights: Record<string, number> = {};
      for (const name of APPS) {
        await tab(page, name).click();
        await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
        heights[name] = Math.round((await cards.boundingBox())!.height);
      }
      const all = Object.values(heights);
      expect.soft(Math.max(...all) - Math.min(...all), `${width}px in ${font}: ${JSON.stringify(heights)}`).toBeLessThanOrEqual(1);
    }
  }
});

test('on a phone each picture is there by the time it is scrolled to', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/mcp', COLD_PAGE);
  const pictures = page.locator('main img:visible');
  await expect(pictures).toHaveCount(6, COLD_PAGE); // The example's, and one for each prompt.
  for (const picture of await pictures.all()) {
    await picture.scrollIntoViewIfNeeded();
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), {
      message: `${await picture.getAttribute('alt')}: loaded`,
    }).toBe(true);
  }
});
