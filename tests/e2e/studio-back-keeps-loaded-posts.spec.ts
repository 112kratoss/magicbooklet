import { expect, test, type Page, type Route } from '@playwright/test';

// Back to Studio's Post Library from a post's View live drew only its first page again (owner,
// 2026-12-14: "i then clicked the view live and then i pressback, then it shows ... the button
// load more"). Studio drew every post it had loaded from its saved snapshot, then its refresh read
// the first page and put that page in the list's place: the posts after it were gone, Load more
// came back, and the place the browser kept on the page was past the end of the shorter list.
// Studio reads its data from the browser, so page.route answers each request; the post page View
// live opens reads Supabase on the server, which the placeholder project cannot answer, so it
// draws its error card, which is enough to leave Studio and come back.

const COLD_PAGE = { timeout: 45_000 };
test.describe.configure({ timeout: 180_000 });

const STUDIO_POSTS = '/creations?view=posts';
// The page size Studio asks for (CREATIONS_POSTS_PAGE_SIZE).
const PAGE_SIZE = 36;
const POST_COUNT = 40;

function ownerPost(index: number) {
  const id = `e2e-studio-back-post-${String(index + 1).padStart(2, '0')}`;
  // Newest first, an hour apart, as the owner list orders them.
  const at = new Date(Date.UTC(2026, 11, 10, 12) - index * 60 * 60 * 1000).toISOString();
  return {
    id,
    generationId: null,
    visibility: 'public',
    archivedAt: null,
    mediaUrl: null,
    mediaKind: null,
    title: `Studio back post ${index + 1}`,
    description: '',
    prompt: '',
    body: `Post ${index + 1} of the Post Library.`,
    category: 'image',
    postFormat: 'text',
    sourceKind: 'external',
    sourceTool: null,
    sourceLabel: 'External',
    createdAt: at,
    updatedAt: at,
    publicPath: `/showcase/${id}`,
    ownerPath: `/post/${id}/edit`,
    resourcePath: null,
    canShare: false,
    bundle: null,
  };
}

const POSTS = Array.from({ length: POST_COUNT }, (_, index) => ownerPost(index));
const LAST_POST = POSTS[POST_COUNT - 1];

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

function answerPostsPage(route: Route) {
  const url = new URL(route.request().url());
  const offset = Number(url.searchParams.get('offset') ?? '0');
  const limit = Number(url.searchParams.get('limit') ?? String(PAGE_SIZE));
  const posts = POSTS.slice(offset, offset + limit);
  const nextOffset = offset + posts.length;
  const hasMore = nextOffset < POSTS.length;
  return json(route, { posts, pageInfo: { hasMore, nextOffset: hasMore ? nextOffset : null } });
}

const isFirstPostsPage = (url: string) => {
  const parsed = new URL(url);
  return parsed.pathname === '/api/posts' && parsed.searchParams.get('offset') === '0';
};

const loadMore = (page: Page) => page.getByRole('button', { name: 'Load more posts' });
const card = (page: Page, id: string) => page.getByTestId(`post-card-${id}`);

test.describe("Back to Studio's Post Library", () => {
  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
      { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
    ]);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
    await page.route('**/api/generations?**', (route) => json(route, { generations: [] }));
    await page.route('**/api/posts?**', answerPostsPage);
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  test('keeps every page it had loaded, and the place on it', async ({ page }, testInfo) => {
    // Warm the post page View live opens, so its compile is not spent inside a wait below.
    await page.request.get(LAST_POST.publicPath, { timeout: 0 });
    await page.goto(STUDIO_POSTS);

    await expect(card(page, POSTS[0].id)).toBeVisible(COLD_PAGE);
    await expect(card(page, POSTS[PAGE_SIZE].id)).toHaveCount(0);
    // The second page comes by itself as the reader scrolls near the list's end (since
    // 2026-12-14, `useLoadMoreOnScroll`), with Load more there and not pressed.
    await expect(loadMore(page)).toBeAttached();
    await page.mouse.move(640, 450);
    for (let turn = 0; turn < 40 && await card(page, LAST_POST.id).count() === 0; turn += 1) {
      await page.mouse.wheel(0, 1_200);
      await page.waitForTimeout(250);
    }
    await expect(card(page, LAST_POST.id)).toBeVisible();
    await expect(loadMore(page)).toHaveCount(0);

    await card(page, LAST_POST.id).scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath('studio-before-view-live.png') });

    await card(page, LAST_POST.id).getByRole('link', { name: 'View live' }).click();
    await expect(page).toHaveURL(new RegExp(`/showcase/${LAST_POST.id}`), COLD_PAGE);

    // The refresh Studio makes as it mounts again: the checks below read the list once it is in.
    const refreshed = page.waitForResponse((response) => isFirstPostsPage(response.url()), COLD_PAGE);
    await page.goBack();
    await expect(page).toHaveURL(STUDIO_POSTS, COLD_PAGE);
    await refreshed;
    // The refresh's render after its answer.
    await page.waitForTimeout(500);
    await page.screenshot({ path: testInfo.outputPath('studio-after-back.png') });

    await expect(card(page, LAST_POST.id)).toHaveCount(1);
    await expect(page.locator('[data-testid^="post-card-"]')).toHaveCount(POST_COUNT);
    await expect(loadMore(page)).toHaveCount(0);
    // The browser's restored place is still on the post View live was pressed on.
    await expect(card(page, LAST_POST.id)).toBeInViewport();
  });
});
