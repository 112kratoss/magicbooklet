import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

/**
 * A preview dialog shows its whole clip or picture (owner, 2026-12-26: "the preview option from here
 * seems broken"). The frame around it shrank to its 320px minimum as soon as the dialog's words ran
 * past its height, and cut the rest off: a wide clip lost its top, its bottom and half its controls.
 * The dialog scrolls, so its frame keeps the media's height. Vitest has no layout to measure it by.
 */

const COLD_PAGE = { timeout: 45_000 };
// The window of the report: tall enough that the media may stand above the frame's minimum.
const WINDOW = { width: 1376, height: 865 };
test.describe.configure({ timeout: 120_000 });
test.use({ viewport: WINDOW });

const CLIP = readFileSync(path.join(__dirname, 'fixtures/feed-clip-8s.webm'));
const SQUARE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const CREATION = {
  id: 'gen-e2e-whole-preview',
  output_url: 'https://cdn.example.com/e2e/duel.webm',
  status: 'succeeded',
  created_at: '2026-12-26T10:00:00.000Z',
  completed_at: '2026-12-26T10:03:14.000Z',
  duration: 194,
  cost: 177,
  category: 'video',
  model: 'kling-4.5-preview',
  title: 'Rooftop duel',
  description: '',
  prompt: Array.from({ length: 30 }, (_, line) => `Shot ${line + 1}: the two fighters trade blows across the roof.`).join('\n'),
  origin: 'creation',
  input_media: [],
  paywallPrefill: null,
  linked_post_id: null,
  archived_at: null,
};

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

/** How far the media runs past the top and the bottom of the frame that clips it. */
function cutOff(media: Locator) {
  return media.evaluate((element) => {
    const frame = element.closest('.preview-modal-media')!.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    return { top: Math.max(0, Math.round(frame.top - box.top)), bottom: Math.max(0, Math.round(box.bottom - frame.bottom)) };
  });
}

const heightOf = (media: Locator) => media.evaluate((element) => element.getBoundingClientRect().height);

test.beforeEach(async ({ context }) => {
  await context.addCookies([
    // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
    { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
  ]);
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test("a creation's details show its whole clip, controls included, above a long prompt", async ({ page }) => {
  await page.route('https://cdn.example.com/**', (route) => route.fulfill({ status: 200, contentType: 'video/webm', body: CLIP }));
  await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
  await page.route('**/api/generations?**', (route) => json(route, { generations: [CREATION] }));
  await page.route('**/api/posts?**', (route) => json(route, { posts: [] }));
  await page.goto('/creations', COLD_PAGE);

  const details = page.getByTestId(`creation-card-${CREATION.id}`).getByRole('button', { name: 'Details', exact: true });
  await expect(details).toBeEnabled(COLD_PAGE);
  await details.click();

  const dialog = page.getByRole('dialog', { name: CREATION.title });
  const clip = dialog.locator('video');
  await expect.poll(() => clip.evaluate((video: HTMLVideoElement) => video.videoWidth)).toBe(320);
  // Taller than the frame's minimum, or nothing could be cut off and the check would say nothing.
  expect(await heightOf(clip)).toBeGreaterThan(320);
  expect(await cutOff(clip)).toEqual({ top: 0, bottom: 0 });
  // What no longer fits is reached by scrolling the dialog, not lost.
  expect(await dialog.evaluate((panel) => panel.scrollHeight > panel.clientHeight)).toBe(true);
});

test("a creator's reference details show the whole picture", async ({ page }: { page: Page }) => {
  const quotes: unknown[] = [];
  await page.route('**/api/generation-models/quote', async (route) => {
    const request = (route.request().postDataJSON() ?? {}) as { modelId?: string; catalogRevision?: string };
    quotes.push(request);
    await json(route, {
      modelId: request.modelId ?? 'unknown', catalogRevision: request.catalogRevision ?? 'unknown', normalizedSettings: {}, costCredits: 19,
    });
  });
  await page.goto('/create-video?model=seedance-2-5', COLD_PAGE);
  // The page's first quote says its own script runs: a file given before that is lost.
  await expect.poll(() => quotes.length, COLD_PAGE).toBeGreaterThan(0);

  const references = page.getByRole('radio', { name: 'References' });
  if (!(await references.isChecked())) {
    await page.getByRole('group', { name: 'Inputs' }).getByText('References', { exact: true }).click();
  }
  await page.getByLabel('Add images', { exact: true }).setInputFiles({ name: 'one.png', mimeType: 'image/png', buffer: SQUARE_PNG });
  await page.getByRole('button', { name: 'Preview Element 1' }).click();

  const picture = page.getByRole('dialog', { name: 'Reference details' }).locator('.preview-modal-visual');
  await expect.poll(() => heightOf(picture)).toBeGreaterThan(320);
  expect(await cutOff(picture)).toEqual({ top: 0, bottom: 0 });
});
