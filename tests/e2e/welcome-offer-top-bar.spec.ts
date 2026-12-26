import { expect, test, type Page } from '@playwright/test';

// The top bar's "Sign in · 25 free credits" names the welcome program's own amount (owner,
// 2026-12-27), asked of /api/credits/welcome/offer and kept in the browser. The figure is drawn by
// the style sheet from the root element, so a later page opens on the amount last told instead of
// 25 and then a change. The first test asks the real route, which reads the server stub's program
// (25); the second gives the route's answers itself.

// In `next dev` a page compiles on its first request.
const COLD_PAGE = { timeout: 60_000 };

test.describe.configure({ timeout: 180_000 });

const pill = (page: Page) => page.locator('header a[aria-label^="Sign in"]').first();
const drawnFigure = (page: Page) => pill(page).locator('.welcome-offer-figure')
  .evaluate((figure) => getComputedStyle(figure, '::before').content);

test('the route says the program’s amount to anyone, and lets the edge keep it', async ({ request }) => {
  const response = await request.get('/api/credits/welcome/offer', COLD_PAGE);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ credits: 25 });
  expect(response.headers()['cache-control']).toBe('public, max-age=0, s-maxage=60, stale-while-revalidate=60');
});

test('a visitor reads the amount the server gives, and the next page opens on it', async ({ page }) => {
  let offer: { credits: number | null } = { credits: 60 };
  let asked = 0;
  await page.route('**/api/credits/welcome/offer', (route) => {
    asked += 1;
    return route.fulfill({ json: offer });
  });
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto('/support', COLD_PAGE);
  await expect(page.getByRole('link', { name: 'Sign in for 60 free credits' }).first()).toBeVisible(COLD_PAGE);
  expect(await drawnFigure(page)).toBe('"60"');
  // The figure and the word after it are one piece of text to a reader's eye.
  const gap = await pill(page).locator('.welcome-offer-figure').evaluate((figure) => {
    const word = document.createRange();
    word.selectNodeContents(figure.nextSibling!);
    return word.getBoundingClientRect().left - figure.getBoundingClientRect().right;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThan(8);

  // The next document, before any of the page's script: the amount this browser was told.
  await page.route('**/_next/static/**/*.js*', (route) => route.abort());
  await page.reload({ waitUntil: 'domcontentloaded' });
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--welcome-offer-credits'))).toBe('"60"');
  await page.unroute('**/_next/static/**/*.js*');
  await page.reload(COLD_PAGE);
  await expect(page.getByRole('link', { name: 'Sign in for 60 free credits' }).first()).toBeVisible(COLD_PAGE);
  // Told less than five minutes ago, so not asked again.
  expect(asked).toBe(1);

  // The program is switched off, and the browser's answer is old: the bar promises nothing.
  offer = { credits: null };
  await page.evaluate(() => localStorage.setItem('magicbooklet.welcome-offer.v1', '{"credits":60,"at":0}'));
  await page.reload(COLD_PAGE);
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true })).toBeVisible(COLD_PAGE);
  await expect(pill(page)).toHaveText('Sign in');
  expect(asked).toBe(2);
});
