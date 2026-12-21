import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import creationPost from './fixtures/creation-post.json';

// The lists that asked for each next page only by a press ask by themselves now, as the reader
// scrolls near their end, as Home and Marketplace do (owner, 2026-12-14: "is there any other section
// where we need to manually click to load more posts?"). One hook does it for every one of them
// (`useLoadMoreOnScroll`), and each keeps its button for a failed page, for keyboard users and for a
// browser without IntersectionObserver. back-keeps-loaded-lists.spec.ts and
// studio-back-keeps-loaded-posts.spec.ts reach the second page of Studio's Creations, Post Library
// and Unlocked recipes, the profile's posts, Templates, Help & Support's Updates and Alerts by
// scrolling, and come Back to all of it; this spec draws Search, a post's remixes and its comments,
// the wait for a scroll of the reader's own, and a page that fails.

const COLD_PAGE = { timeout: 60_000 };
test.describe.configure({ timeout: 180_000 });

const pad = (n: number) => String(n).padStart(2, '0');

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

/** Turns the wheel with the pointer at `at`, a few times a second, until `drawn` is on the page. */
async function scrollUntil(page: Page, drawn: Locator, at: { x: number; y: number }, delta = 1_200) {
  await page.mouse.move(at.x, at.y);
  for (let turn = 0; turn < 40 && await drawn.count() === 0; turn += 1) {
    await page.mouse.wheel(0, delta);
    await page.waitForTimeout(250);
  }
  await expect(drawn).toBeAttached();
}

test.describe('Search results', () => {
  const emptyPage = { items: [], nextCursor: null };
  const PAGE = 8;
  const TOTAL = 24;

  const post = (index: number) => ({
    id: `scroll-post-${pad(index)}`,
    title: `Harbor ${pad(index)}`,
    saveCount: 0,
    commentCount: 0,
    createdAt: '2026-11-12T10:00:00.000Z',
    creator: { name: 'Luna Studio', username: 'luna' },
    mediaKind: 'image',
    mediaUrl: null,
    mediaItems: [{ id: `m-${index}`, url: '', previewUrl: null, mediaKind: 'image', width: 800, height: index % 2 ? 1200 : 800, sortOrder: 0 }],
  });

  test.beforeEach(async ({ page }) => {
    // The typeahead offers nothing and the starter is switched off, as in public-search.spec.ts.
    await page.route((url) => url.pathname === '/api/search/suggest', (route) => json(route, {
      query: '', normalizedQuery: '', creators: [], entities: [], completions: [],
    }));
    await page.route((url) => url.pathname === '/api/search/starter', (route) => json(route, { entities: [], creators: [], searches: [] }));
  });

  test('asks for nothing before the reader scrolls, then for each next page once, without a press', async ({ page }) => {
    const cursors: (string | null)[] = [];
    await page.route((url) => url.pathname === '/api/search', (route) => {
      const url = new URL(route.request().url());
      const cursor = url.searchParams.get('cursor');
      cursors.push(cursor);
      const start = cursor ? Number(cursor) : 0;
      const next = start + PAGE < TOTAL ? String(start + PAGE) : null;
      return json(route, {
        query: url.searchParams.get('q') ?? '',
        normalizedQuery: url.searchParams.get('q') ?? '',
        type: 'posts',
        creators: emptyPage,
        posts: { items: Array.from({ length: PAGE }, (_, index) => post(start + index)), nextCursor: next },
        recipes: emptyPage,
      });
    });
    // A window tall enough that the first page's end is within reach from the start.
    await page.setViewportSize({ width: 1280, height: 1600 });
    await page.goto('/search?q=harbor&type=posts', COLD_PAGE);
    await expect(page.getByText('Harbor 07', { exact: true })).toBeVisible(COLD_PAGE);
    const showMore = page.getByRole('button', { name: 'Show more' });
    await expect(showMore).toBeVisible();
    expect((await showMore.boundingBox())!.y, 'the list ends within 600 px of the window').toBeLessThan(1600 + 600);
    await page.waitForTimeout(1_500);
    expect(cursors).toEqual([null]);

    // The reader's own scroll: each page is asked for once as the list's end comes near, until the
    // list ends, and Show more is never pressed.
    await scrollUntil(page, page.getByText(`Harbor ${pad(TOTAL - 1)}`, { exact: true }), { x: 640, y: 800 }, 300);
    await expect(showMore).toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(cursors).toEqual([null, '8', '16']);
  });
});

test("a post's remixes: the dialog's list brings its next page as the reader scrolls it", async ({ page }) => {
  const remixes = Array.from({ length: 30 }, (_, index) => ({
    id: `e2e-scroll-remix-${pad(index + 1)}`,
    title: `Remix ${pad(index + 1)}`,
    creator: { id: 'e2e-remixer', username: 'remixer', name: 'Remixer', avatar: null },
    mediaKind: null,
    mediaUrl: null,
    mediaItems: [],
    createdAt: '2026-12-01T10:00:00.000Z',
  }));
  const offsets: number[] = [];
  await page.route(`**/api/showcase/posts/${creationPost.post.id}/remixes**`, (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? '0');
    offsets.push(offset);
    const items = remixes.slice(offset, offset + 24);
    const next = offset + items.length;
    const hasMore = next < remixes.length;
    return json(route, { items, pageInfo: { hasMore, nextOffset: hasMore ? next : null } });
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  // The post page draws from the server stub (fixtures/creation-post.json), its count among them.
  await page.goto(`/showcase/${creationPost.post.id}`, COLD_PAGE);
  const count = page.getByRole('button', { name: '1 remix' });
  await expect(count).toBeVisible(COLD_PAGE);
  const dialog = page.getByRole('dialog', { name: 'Remixes' });
  // A press before the page's script has hydrated does nothing: pressed until it opens.
  await expect(async () => {
    if (!await dialog.isVisible()) await count.click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(dialog.getByText('Remix 24', { exact: true })).toBeAttached();
  await expect(dialog.getByRole('button', { name: 'Show more' })).toBeAttached();
  await page.waitForTimeout(1_000);
  expect(offsets).toEqual([0]);

  const box = (await dialog.boundingBox())!;
  await scrollUntil(page, dialog.getByText('Remix 30', { exact: true }), { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 400);
  await expect(dialog.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  expect(offsets).toEqual([0, 24]);
});

// The post page's thread, a panel in the rail whose list scrolls inside it (owner, 2026-12-14: web
// comments load on scroll, as the app's sheet does). A feed card's thread keeps its press
// (post-comments-component.test.tsx).
test("a post's comments: the rail's thread brings its next comments as the reader scrolls it", async ({ page }) => {
  const author = { id: 'e2e-commenter', username: 'commenter', displayName: 'Commenter', avatarUrl: null };
  const thread = Array.from({ length: 45 }, (_, index) => ({
    id: `e2e-scroll-comment-${pad(index + 1)}`,
    parentId: null,
    body: `Comment ${pad(index + 1)}`,
    status: 'active',
    createdAt: '2026-12-01T10:00:00.000Z',
    replyCount: 0,
    author,
    likeCount: 0,
    viewerReaction: null,
    editedAt: null,
    hearted: false,
    pinned: false,
  }));
  const offsets: number[] = [];
  await page.route(`**/api/showcase/posts/${creationPost.post.id}/comments**`, (route) => {
    const params = new URL(route.request().url()).searchParams;
    const offset = Number(params.get('offset') ?? '0');
    const limit = Number(params.get('limit') ?? '20');
    offsets.push(offset);
    const comments = thread.slice(offset, offset + limit);
    const next = offset + comments.length;
    const hasMore = next < thread.length;
    return json(route, {
      postId: creationPost.post.id,
      postCreatorId: creationPost.creator.id,
      commentCount: thread.length,
      comments,
      pageInfo: { hasMore, nextOffset: hasMore ? next : null, limit, offset },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/showcase/${creationPost.post.id}`, COLD_PAGE);
  const panel = page.getByTestId('canonical-post-comments');
  await expect(panel.getByText('Comment 20', { exact: true })).toBeAttached(COLD_PAGE);
  await expect(panel.getByRole('button', { name: 'Load more comments' })).toBeAttached();
  // The panel scrolls its own list here; the window does not.
  expect(await panel.locator('.post-comments__scroll').evaluate((box) => getComputedStyle(box).overflowY)).toBe('auto');
  await page.waitForTimeout(1_000);
  expect(offsets).toEqual([0]);

  const box = (await panel.boundingBox())!;
  await scrollUntil(page, panel.getByText('Comment 45', { exact: true }), { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 400);
  await expect(panel.getByRole('button', { name: 'Load more comments' })).toHaveCount(0);
  expect(offsets).toEqual([0, 20, 40]);
});

// Home's phone sent 225 failing requests in 5.5 s before #878 gave its Load more these waits; every
// list on the hook keeps them (load-more-policy.ts).
test('Templates: a page that fails is asked for again after 2 s, then 8 s more, then only by its button', async ({ page }) => {
  await page.context().addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  const templates = Array.from({ length: 60 }, (_, index) => ({
    id: `e2e-scroll-template-${pad(index + 1)}`,
    slug: `e2e-scroll-template-${pad(index + 1)}`,
    name: `Scroll template ${pad(index + 1)}`,
    description: 'A template for the spec.',
    category: 'Creative',
    thumbnailUrl: null,
    videoUrl: null,
    creator: null,
    inputSlots: [],
    outputKind: 'video',
    status: 'active',
    useCount: 0,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }));
  const failing = { now: true };
  const asks: number[] = [];
  // Offline the page's server read fails, and the catalog reads its first page itself.
  await page.route('**/api/templates?**', (route) => {
    const cursor = Number(new URL(route.request().url()).searchParams.get('cursor') ?? '0');
    if (cursor > 0) {
      asks.push(Date.now());
      if (failing.now) return json(route, { error: 'Templates are busy.' }, 503);
    }
    const slice = templates.slice(cursor, cursor + 48);
    const next = cursor + slice.length;
    return json(route, { templates: slice, nextCursor: next < templates.length ? String(next) : null });
  });
  await page.route(/\/api\/templates$/, (route) => json(route, { templates: templates.slice(0, 48), nextCursor: '48' }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/templates', COLD_PAGE);
  await expect(page.locator('a[href="/templates/e2e-scroll-template-01"]').first()).toBeVisible(COLD_PAGE);

  // To the end of the grid: the next page is asked for by itself, and fails.
  await page.mouse.move(640, 450);
  for (let turn = 0; turn < 40 && asks.length === 0; turn += 1) {
    await page.mouse.wheel(0, 1_200);
    await page.waitForTimeout(250);
  }
  await expect.poll(() => asks.length).toBe(1);
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  // The page is asked for while the grid's end is still up to 600 px below the window
  // (LOAD_MORE_ROOT_MARGIN), so where the button lands depends on the page's height: the reader
  // turns the wheel on to it. The hook asks again only after its wait, however the page scrolls.
  const onScreen = () => tryAgain.evaluate((button) => {
    const { top, bottom } = button.getBoundingClientRect();
    return top >= 0 && bottom <= window.innerHeight;
  });
  for (let turn = 0; turn < 8 && !(await onScreen()); turn += 1) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(150);
  }
  await expect(tryAgain).toBeInViewport();

  // The list's end in reach the whole time: asked twice more by itself, then no more.
  await expect.poll(() => asks.length, { timeout: 15_000 }).toBe(3);
  const waits = [asks[1] - asks[0], asks[2] - asks[1]];
  expect(waits[0]).toBeGreaterThanOrEqual(2_000);
  expect(waits[0]).toBeLessThan(4_000);
  expect(waits[1]).toBeGreaterThanOrEqual(8_000);
  expect(waits[1]).toBeLessThan(11_000);
  await page.waitForTimeout(5_000);
  expect(asks).toHaveLength(3);

  // The button asks, and brings the page.
  failing.now = false;
  await tryAgain.click();
  await expect(page.locator('a[href="/templates/e2e-scroll-template-60"]').first()).toBeVisible();
  expect(asks).toHaveLength(4);
  await expect(page.getByRole('button', { name: /^(Try again|Load more templates)$/ })).toHaveCount(0);
});
