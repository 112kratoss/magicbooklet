import path from 'node:path';

import { expect, test } from '@playwright/test';

/**
 * Manga to anime's page (src/components/templates/MangaToAnimeClient.tsx) as it is drawn: pages picked
 * several at once stand in story order as tiles that wrap, each one moved or taken out from its own
 * buttons, and the page never runs off a narrow phone. What a scene is started from is
 * `src/__tests__/manga-to-anime-client.test.tsx`'s, and the length and quality rows are Anime Studio's
 * spec's. Signed out, as that one is.
 */

const COLD_PAGE = { timeout: 45_000 };
const HINT = 'Up to 4 pages, in story order.';
const picture = (name: string) => path.join(__dirname, 'fixtures', name);

test.describe.configure({ timeout: 120_000 });

test('pages are picked together, drawn in order, moved and taken out, on a phone and a laptop', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto('/templates/manga-to-anime', COLD_PAGE);
  await expect(page.getByRole('heading', { level: 1, name: 'Manga to anime' })).toBeVisible(COLD_PAGE);
  // The page's script runs once a choice takes; pages chosen before it would be lost.
  await expect(async () => {
    await page.getByRole('radio', { name: '5 seconds', exact: true }).click();
    await expect(page.getByRole('radio', { name: '5 seconds', exact: true })).toBeChecked({ timeout: 500 });
  }).toPass(COLD_PAGE);
  await expect(page.getByText(HINT)).toBeVisible();

  // The looks: a picture of each, square and drawn, side by side on the narrowest phone, chosen by its picture or by key.
  const looks = page.getByRole('radiogroup', { name: 'Choose a style' });
  await expect(looks.getByRole('radio', { name: '3D film' })).toBeChecked();
  const pictures = await looks.locator('img').all();
  expect(pictures).toHaveLength(2);
  const boxes = await Promise.all(pictures.map(async (image) => {
    await image.scrollIntoViewIfNeeded();
    expect(await image.evaluate((node: HTMLImageElement) => node.decode().then(() => node.naturalWidth))).toBeGreaterThan(0);
    return (await image.boundingBox())!;
  }));
  for (const box of boxes) expect(Math.abs(box.width - box.height)).toBeLessThan(1);
  expect(Math.abs(boxes[0].x - boxes[1].x)).toBeGreaterThan(boxes[0].width);
  // The one picked has a border in the brand's colour, and only that one.
  const borders = () => looks.locator('img').evaluateAll((images) => images.map((image) => getComputedStyle(image.parentElement!).borderTopColor));
  await expect.poll(borders).toEqual(['rgb(255, 122, 89)', 'rgba(0, 0, 0, 0)']);
  await pictures[1].click();
  await expect(looks.getByRole('radio', { name: 'Anime' })).toBeChecked();
  await expect.poll(borders).toEqual(['rgba(0, 0, 0, 0)', 'rgb(255, 122, 89)']);
  await page.keyboard.press('ArrowLeft');
  await expect(looks.getByRole('radio', { name: '3D film' })).toBeChecked();

  // The language they speak: the browser's own list, opening on Japanese, as tall as a finger needs.
  const languages = page.getByLabel('Spoken language');
  await expect(languages).toHaveValue('ja');
  await expect(languages.locator('option')).toHaveText(['Japanese', 'English', 'Korean', 'Mandarin Chinese', 'Spanish', 'French', 'German', 'Hindi']);
  await languages.selectOption({ label: 'Korean' });
  await expect(languages).toHaveValue('ko');
  expect((await languages.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Picked in one go, in the order their names count up.
  await page.getByLabel('Add pages').setInputFiles([picture('red.png'), picture('blue.png')]);
  const tiles = page.getByRole('list', { name: 'Your pages' }).getByRole('img');
  await expect(tiles).toHaveCount(2);
  for (const tile of await tiles.all()) {
    expect(await tile.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBeGreaterThan(0);
  }
  await expect(page.getByText(HINT)).toBeVisible();
  const first = await page.getByRole('img', { name: 'Page 1' }).getAttribute('src');
  await page.getByRole('button', { name: 'Move page 2 earlier' }).click();
  await expect(page.getByRole('img', { name: 'Page 2' })).toHaveAttribute('src', first!);

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `runs off at ${width} px`).toBeLessThanOrEqual(0);
    // The tile beside the pages for more of them is as big as a page's frame.
    const added = await page.getByText('Add pages', { exact: true }).boundingBox();
    const frame = await page.getByRole('img', { name: 'Page 1' }).locator('xpath=..').boundingBox();
    expect(Math.abs(added!.height - frame!.height), `tiles of two heights at ${width} px`).toBeLessThan(1);
    expect(Math.abs(added!.width - frame!.width), `tiles of two widths at ${width} px`).toBeLessThan(1);
    // A look's picture stays a tile on a laptop.
    expect((await pictures[0].boundingBox())!.width, `a look's tile at ${width} px`).toBeLessThanOrEqual(140);
  }

  await page.getByRole('button', { name: 'Remove page 1' }).click();
  await page.getByRole('button', { name: 'Remove page 1' }).click();
  await expect(tiles).toHaveCount(0);
  await expect(page.getByText(HINT)).toBeVisible();
});
