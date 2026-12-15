import path from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * Studio's failed runs behind a filter of their own (owner, 2026-12-15: "make the failed ones
 * behind a filter like we did for mobile ones"). They sat in a strip under the grid, so the
 * owner's Studio drew 65 cards under "49 CREATIONS TOTAL". Now All and the media filters draw no
 * failed run, a "Failed (N)" filter holds them, and an alert's failed run (`?generation=`) opens
 * that filter in the address, where Next's router reads it, so the card the details close onto is
 * on screen. Studio reads its data from the browser, so page.route answers each request; nothing
 * here reads Supabase on the server.
 */

const COLD_PAGE = { timeout: 45_000 };
test.describe.configure({ timeout: 120_000 });

const PICTURE = path.join(__dirname, 'fixtures/blue.png');

const FINISHED = {
  id: 'gen-e2e-studio-finished',
  output_url: 'https://cdn.example.com/e2e/window-still.png',
  status: 'succeeded',
  created_at: '2026-12-14T10:00:00.000Z',
  completed_at: '2026-12-14T10:00:30.000Z',
  duration: 30,
  cost: 1,
  category: 'image',
  model: 'nano-banana-2',
  title: 'Window light study',
  description: '',
  prompt: 'A product still lit like a window display, soft morning light, 85mm',
  origin: 'creation',
  input_media: [],
  paywallPrefill: null,
  linked_post_id: null,
  archived_at: null,
};

const FAILED = {
  id: 'gen-e2e-studio-failed',
  output_url: null,
  status: 'failed',
  created_at: '2026-12-13T10:00:00.000Z',
  completed_at: '2026-12-13T10:01:00.000Z',
  duration: 60,
  cost: 40,
  refunded: true,
  category: 'video',
  model: 'veo3_fast',
  title: 'Neon street',
  description: '',
  prompt: 'A neon street at night, rain on the asphalt, slow dolly forward',
  origin: 'creation',
  error_message: 'The model could not finish this run.',
  input_media: [],
  paywallPrefill: null,
  linked_post_id: null,
  archived_at: null,
};

const PROFILE = {
  id: 'workflow-user',
  username: 'maya-k',
  suggestedUsername: 'maya-k',
  displayName: 'Maya K',
  bio: null,
  avatarUrl: null,
  coverUrl: null,
  websiteUrl: null,
  twitterHandle: null,
  instagramHandle: null,
  tiktokHandle: null,
  location: null,
  // owner_profile_counts: one finished creation, one failed run.
  stats: { creations: 1, failedCreations: 1, archivedCreations: 0, posts: 0, archivedPosts: 0, saved: 0 },
};

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

const address = (page: Page) => {
  const url = new URL(page.url());
  return `${url.pathname}${url.search}`;
};
const failedCard = (page: Page) => page.getByTestId(`failed-card-${FAILED.id}`);
const failedFilter = (page: Page) => page.getByRole('link', { name: 'Failed (1)' });

test.describe("Studio's failed runs, behind the Failed filter", () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
      { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
    ]);
    await page.route('https://cdn.example.com/**', (route) => (
      route.request().url().endsWith('.png') ? route.fulfill({ path: PICTURE }) : route.fulfill({ status: 404 })
    ));
    await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
    await page.route('**/api/profile', (route) => json(route, PROFILE));
    await page.route('**/api/posts?**', (route) => json(route, { posts: [] }));
    // Studio's list, and the read of one run an alert's address names.
    await page.route('**/api/generations?**', (route) => {
      const id = new URL(route.request().url()).searchParams.get('id');
      return json(route, { generations: id ? [FINISHED, FAILED].filter((run) => run.id === id) : [FINISHED, FAILED] });
    });
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('All draws no failed run, and the Failed filter draws it alone', async ({ page }) => {
    await page.goto('/creations');
    await expect(page.getByText(FINISHED.title, { exact: true })).toBeVisible(COLD_PAGE);
    await expect(failedFilter(page)).toBeVisible();
    await expect(failedCard(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^Failed/ })).toHaveCount(0);

    await failedFilter(page).click();
    await expect.poll(() => address(page)).toBe('/creations?media=failed');
    await expect(failedCard(page)).toBeVisible();
    await expect(failedCard(page).getByText(FAILED.error_message)).toBeVisible();
    await expect(failedFilter(page)).toHaveAttribute('aria-current', 'true');
    await expect(page.getByText(FINISHED.title, { exact: true })).toHaveCount(0);
  });

  test("an alert's failed run opens the Failed filter, where its card is once the details close", async ({ page }) => {
    await page.goto(`/creations?generation=${FAILED.id}`);
    const details = page.getByRole('dialog', { name: FAILED.title });
    await expect(details).toBeVisible(COLD_PAGE);
    // The filter joins the address in place: Next's router reads it, as a refresh would.
    await expect.poll(() => address(page)).toBe(`/creations?generation=${FAILED.id}&media=failed`);
    await expect(failedFilter(page)).toHaveAttribute('aria-current', 'true');

    await details.getByRole('button', { name: 'Close preview' }).click();
    await expect(details).toBeHidden();
    await expect.poll(() => address(page)).toBe('/creations?media=failed');
    await expect(failedCard(page)).toBeVisible();
    await expect(page.getByText(FINISHED.title, { exact: true })).toHaveCount(0);
  });

  // Review of #1091: Studio's list asks for its next page by itself once the reader has scrolled
  // (`useLoadMoreOnScroll`), and its scroll gate was one list for every filter. Failures are few, so
  // under Failed a page that lands rarely moves the list's end out of reach: a scroll under All,
  // then Failed, read the whole library a page after another, about 28 requests for 1,000 runs.
  test.describe('in a library of many pages', () => {
    const LAST_PAGE = 6;
    const run = (index: number, status: 'succeeded' | 'failed') => ({
      ...(status === 'failed' ? FAILED : FINISHED),
      id: `gen-e2e-studio-many-${index}`,
      title: `${status === 'failed' ? 'Failed run' : 'Library still'} ${index}`,
      created_at: new Date(Date.UTC(2026, 11, 14, 12) - index * 60_000).toISOString(),
    });
    // The first page: 33 finished and the library's 3 failed runs; then pages of finished ones only.
    const pageRuns = (page: number) => (page === 1
      ? [...Array.from({ length: 33 }, (_, i) => run(i, 'succeeded')), ...[33, 34, 35].map((i) => run(i, 'failed'))]
      : Array.from({ length: 36 }, (_, i) => run((page - 1) * 36 + i, 'succeeded')));
    let pagesAsked: string[] = [];

    test.beforeEach(async ({ page }) => {
      pagesAsked = [];
      await page.route('**/api/profile', (route) => json(route, {
        ...PROFILE,
        stats: { ...PROFILE.stats, creations: 33 + (LAST_PAGE - 1) * 36, failedCreations: 3 },
      }));
      await page.route('**/api/generations?**', (route) => {
        const cursor = new URL(route.request().url()).searchParams.get('cursor');
        if (cursor) pagesAsked.push(cursor);
        const number = cursor ? Number(cursor.replace('e2e-page-', '')) : 1;
        return json(route, {
          generations: pageRuns(number),
          pagination: number < LAST_PAGE
            ? { limit: 36, hasMore: true, nextCursor: `e2e-page-${number + 1}` }
            : { limit: 36, hasMore: false, nextCursor: null },
        });
      });
    });

    test('a scroll under All does not page the Failed filter by itself', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto('/creations');
      await expect(page.getByText('Library still 0', { exact: true })).toBeVisible(COLD_PAGE);
      // A turn of the wheel of the reader's own, far from All's end.
      await page.mouse.move(640, 500);
      await page.mouse.wheel(0, 400);
      await page.getByRole('link', { name: 'Failed (3)' }).click();
      await expect.poll(() => address(page)).toBe('/creations?media=failed');
      await expect(page.getByTestId('failed-card-gen-e2e-studio-many-33')).toBeVisible();
      // Failed's end is in reach, and stays there whatever a page of finished runs brings.
      await page.waitForTimeout(3_000);
      expect(pagesAsked).toEqual([]);
    });

    test('under Failed, each page waits for a scroll of the reader\'s own', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto('/creations?media=failed');
      await expect(page.getByTestId('failed-card-gen-e2e-studio-many-33')).toBeVisible(COLD_PAGE);
      await page.waitForTimeout(1_500);
      expect(pagesAsked).toEqual([]);

      await page.mouse.move(640, 500);
      await page.mouse.wheel(0, 200);
      await expect.poll(() => pagesAsked).toEqual(['e2e-page-2']);
      // The page brought no failed run, so the end is still in reach: no page more without a scroll.
      await page.waitForTimeout(3_000);
      expect(pagesAsked).toEqual(['e2e-page-2']);

      await page.mouse.wheel(0, 200);
      await expect.poll(() => pagesAsked).toEqual(['e2e-page-2', 'e2e-page-3']);
      // The button still asks for one page.
      await page.getByRole('button', { name: 'Load more creations' }).click();
      await expect.poll(() => pagesAsked).toEqual(['e2e-page-2', 'e2e-page-3', 'e2e-page-4']);
    });
  });
});
