import path from 'node:path';

import { expect, test } from '@playwright/test';

/**
 * In the Hood's page (src/components/templates/InTheHoodClient.tsx) as it is drawn: the character's
 * picture stands where it was asked for, with the line on whose photo may be used, and the page never
 * runs off a narrow phone. What a scene is started from is `src/__tests__/in-the-hood-client.test.tsx`'s,
 * and the length and quality rows are Anime Studio's spec's. Signed out, as that one is.
 */

const COLD_PAGE = { timeout: 45_000 };
const CONSENT = 'Use a photo of yourself, or of someone who agreed.';

test.describe.configure({ timeout: 120_000 });

test('a picture of the character is drawn in the box, and taken out again', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/templates/in-the-hood', COLD_PAGE);
  await expect(page.getByRole('heading', { level: 1, name: 'In the Hood' })).toBeVisible(COLD_PAGE);
  // The page's script runs once a choice takes; a picture chosen before it would be lost.
  await expect(async () => {
    await page.getByRole('radio', { name: '5 seconds', exact: true }).click();
    await expect(page.getByRole('radio', { name: '5 seconds', exact: true })).toBeChecked({ timeout: 500 });
  }).toPass(COLD_PAGE);
  await expect(page.getByText(CONSENT)).toHaveCount(0);

  await page.getByLabel('Add a picture').setInputFiles(path.join(__dirname, 'fixtures', 'red.png'));
  const chosen = page.getByAltText('Your picture');
  await expect(chosen).toBeVisible();
  expect(await chosen.evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth))).toBeGreaterThan(0);
  await expect(page.getByText(CONSENT)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Remove the picture' }).click();
  await expect(chosen).toHaveCount(0);
  await expect(page.getByText('Add a picture', { exact: true })).toBeVisible();
});
