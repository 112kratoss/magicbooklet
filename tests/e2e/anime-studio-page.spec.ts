import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

/**
 * Anime Studio's page (src/components/templates/AnimeStudioClient.tsx) as it is drawn: every length
 * can be read at the widths the page is opened at, and an end frame takes its place beside the start
 * frame. What a scene is started from is `src/__tests__/anime-studio-client.test.tsx`'s. Signed out,
 * since the box is the same and asks the server for nothing.
 *
 * On 2026-12-22 the live page drew Length and Quality side by side in half a column, and beside the
 * open sidebar the lengths read "5 s", "1…" and "1…".
 */

const COLD_PAGE = { timeout: 45_000 };
const picture = (name: string) => path.join(__dirname, 'fixtures', name);

test.describe.configure({ timeout: 120_000 });

async function openStudio(page: Page) {
  await page.goto('/templates/anime-studio', COLD_PAGE);
  await expect(page.getByRole('heading', { level: 1, name: 'Anime Studio' })).toBeVisible(COLD_PAGE);
}

test('every length and quality can be read, on a phone and beside the sidebar', async ({ page }) => {
  await openStudio(page);
  // Five lengths and two qualities, each a label that is cut short when it does not fit.
  const labels = page.getByRole('radio').locator('.truncate');
  await expect(labels).toHaveCount(7);
  for (const width of [320, 360, 390, 768, 1010, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const cut = await labels.evaluateAll(
      (drawn) => drawn.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent),
    );
    expect(cut, `cut short at ${width} px`).toEqual([]);
  }
});

test('an end frame is offered beside the start frame, in a place its picture fits', async ({ page }) => {
  await openStudio(page);
  // The page's script runs once a choice takes; a picture chosen before it would be lost.
  await expect(async () => {
    await page.getByRole('radio', { name: '45 seconds' }).click();
    await expect(page.getByRole('radio', { name: '45 seconds' })).toBeChecked({ timeout: 500 });
  }).toPass(COLD_PAGE);
  // The words in the place itself: the line over it names the end frame too.
  const place = page.getByText('Add an end frame', { exact: true });
  await expect(place).toHaveCount(0);

  await page.getByLabel('Add a picture').setInputFiles(picture('red.png'));
  await expect(page.getByAltText('Your start frame')).toBeVisible();
  const offered = await place.boundingBox();
  const length = await page.getByRole('radiogroup', { name: 'Length' }).boundingBox();

  await page.getByLabel('Add an end frame').setInputFiles(picture('blue.png'));
  const end = page.getByAltText('Your end frame');
  await expect(end).toBeVisible();
  expect(await end.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBeGreaterThan(0);
  const drawn = await end.boundingBox();
  // The picture is drawn inside a one-pixel border, and nothing under it moves.
  expect(Math.abs(drawn!.width - offered!.width)).toBeLessThanOrEqual(3);
  expect(await page.getByRole('radiogroup', { name: 'Length' }).boundingBox()).toEqual(length);

  await page.getByRole('button', { name: 'Remove the start frame' }).click();
  await expect(end).toHaveCount(0);
  await expect(page.getByText('Add a picture', { exact: true })).toBeVisible();
});

test('a long idea is kept whole and counted, in a box that stops growing', async ({ page }) => {
  await openStudio(page);
  const field = page.getByLabel('Your idea');
  const rule = 'The sky turns black and he throws a bolt of lightning that splits the island.\n';
  const near = rule.repeat(254);
  const over = rule.repeat(262);
  // The page's script runs once the count is there; words filled in before it would not be counted.
  await expect(async () => {
    await field.fill('');
    await field.fill(near);
    await expect(page.getByText(/^19,\d\d\d of 20,000 characters$/)).toBeVisible({ timeout: 500 });
  }).toPass(COLD_PAGE);
  await field.fill(over);
  await expect(field).toHaveValue(over);
  await expect(page.getByText(/^Your text is \d+ characters too long\.$/)).toBeVisible();
  for (const width of [360, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect((await field.boundingBox())!.height, `at ${width} px`).toBeLessThanOrEqual(288);
  }
});
