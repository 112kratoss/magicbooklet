import { expect, test, type Page } from '@playwright/test';

// Home keeps the lane the reader left in the tab's session (src/lib/showcase-client-cache.ts) and
// brings it back when the feed mounts again, so Back to Home lands among the posts they had. Home
// can also come back as a new document: its address loaded again, or Back from another site once
// the browser has let the page go. React then takes over the server's HTML, which holds the
// server's page one, and the kept lane drawn in its place failed the hydration (React's #418): React
// threw the HTML away and drew the page again in the browser (review of #1098, 2026-12-16). The
// lane the server drew is now hydrated as drawn, and the kept lane is drawn straight after.
//
// Signed out: offline the feed's server read fails, so the server draws the lane loading and the
// feed asks `/api/showcase/feed` from the browser, which this spec answers, as
// feed-drops-gone-posts.spec.ts does. A lane drawn loading by the server is the plainest case of a
// kept lane longer than the server's page; a server page one shorter than the kept lane is
// `feed-client-hydration.test.tsx`'s.

test.use({ viewport: { width: 1440, height: 900 } });

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

const SLOW_PAGE = { timeout: 45_000 };

// 1×1 PNG: an image that loads.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const TITLES = ['Kept lane, first post', 'Kept lane, second post', 'Kept lane, third post'];

function mediaPath(postId: string, file: string) {
  return `/api/media?${new URLSearchParams({ bucket: 'post_media', path: `private-posts/${postId}/${file}` })}`;
}

function feedItem(title: string, index: number) {
  const id = `0f1c2d3e-0000-4000-8000-00000000077${index}`;
  return {
    isNsfw: false,
    nsfwRevealed: false,
    id,
    mediaUrl: mediaPath(id, 'photo.jpg'),
    mediaKind: 'image',
    mediaItems: [{
      id: `${id}-media`,
      mediaKey: 'media-1',
      url: mediaPath(id, 'photo.jpg'),
      previewUrl: mediaPath(id, 'photo.preview.webp'),
      displayUrl: null,
      previewThumbhash: '3lcOJBCq+IqoaX2XR4jRb6QEdw==',
      previewStatus: 'ready',
      gridReady: true,
      mediaKind: 'image',
      contentType: 'image/jpeg',
      originalName: 'photo.jpg',
      width: 898,
      height: 1598,
      durationSeconds: null,
      sortOrder: 0,
    }],
    model: 'external',
    title,
    prompt: '',
    body: '',
    category: 'image',
    creationMode: null,
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-11-14T13:38:04.953Z',
    creator: { id: 'e2e-feed-creator', username: 'e2e-feed-creator', name: 'Feed Creator', avatar: null },
    isSaved: false,
    sourceKind: 'external',
    sourceTool: null,
    sourceToolSlug: null,
    sourceTools: [],
    generationId: null,
    asset: null,
    canRemix: false,
  };
}

/** Answers the feed with the lane's three posts; returns how many times the page asked for it. */
async function answerFeed(page: Page) {
  const asked = { count: 0 };
  await page.route('**/api/showcase/feed?*', (route) => {
    asked.count += 1;
    return route.fulfill({
      json: {
        items: TITLES.map(feedItem),
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
        // A ranked session, as For you's page one carries: the lane has its own page one, and the
        // guest's is not asked for again.
        feedSessionId: 'e2e-kept-lane-session',
      },
    });
  });
  await page.route((url) => url.pathname === '/api/media', (route) => route.fulfill({
    status: 200,
    contentType: 'image/png',
    body: PIXEL,
  }));
  return asked;
}

function laneCards(page: Page) {
  return page.locator('[data-feed-lane-list] article');
}

/** How many posts the tab keeps of Home's For you lane (0 before the feed has written it). */
function keptPostCount(page: Page) {
  return page.evaluate(() => {
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index) ?? '';
      if (!key.startsWith('magicbooklet:showcase:') || !key.includes(':home-feed:')) continue;
      const kept = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { feed?: { items?: unknown[] } } | null;
      return kept?.feed?.items?.length ?? 0;
    }
    return 0;
  });
}

const isHydrationError = (text: string) => /Hydration failed|didn't match the client/i.test(text);

test('Home loaded again by its address hydrates, then brings back the lane the reader left', async ({ page }) => {
  test.slow();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const asked = await answerFeed(page);

  await page.goto('/');
  await expect(laneCards(page)).toHaveCount(TITLES.length, SLOW_PAGE);
  // Kept once the lane has been quiet for a second (FeedClient's snapshot).
  await expect.poll(() => keptPostCount(page), SLOW_PAGE).toBe(TITLES.length);

  // A full load of another page, then Home's address: a new document, not Back inside the app.
  await page.goto('/developers/mcp');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible(SLOW_PAGE);
  const askedBefore = asked.count;
  errors.length = 0;
  await page.goto('/');

  // The lane as it was left, drawn once React has the page: the server drew it loading.
  await expect(laneCards(page)).toHaveCount(TITLES.length, SLOW_PAGE);
  for (const title of TITLES) {
    await expect(laneCards(page).filter({ has: page.getByRole('heading', { name: title }) })).toHaveCount(1);
  }
  // A late hydration error has its time to arrive.
  await page.waitForTimeout(1500);
  expect(errors.filter(isHydrationError)).toEqual([]);
  // Shown as kept, not asked for again.
  expect(asked.count).toBe(askedBefore);
});
