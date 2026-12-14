import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type Response, type Route } from '@playwright/test';

import longPage from './fixtures/creator-page-long.json';

// Back to a list that "Load more" grew draws every page it had loaded, at the place the reader left
// (owner, 2026-12-14: Back from a post opened in Studio's Post Library drew its first page under
// "Load more posts"; the audit found the same in the lists below). Each test loads a list's second
// page, scrolls to its last item, leaves the page and comes Back. Before the fix each came back at
// its first page, the place cut short (Studio's Post Library has its own spec,
// studio-back-keeps-loaded-posts.spec.ts).
//
// Since the same day each of these lists asks for its next page by itself as the reader scrolls
// near its end (`useLoadMoreOnScroll`), with its button kept: so each test reaches its second page
// by scrolling, with no press, and Alerts, whose older alerts still come by "Load older alerts", by
// its button. tests/e2e/lists-load-on-scroll.spec.ts holds the rest of that rule.

const ORIGIN = 'http://127.0.0.1:3100';
const USER_ID = 'workflow-user';
// In `next dev` a page compiles on its first request, and a page whose server reads fail offline
// (Templates' list) waits for them.
const COLD_PAGE = { timeout: 60_000 };
const PICTURE = fs.readFileSync(path.join(__dirname, 'fixtures/red.png'));

test.describe.configure({ timeout: 180_000 });

const number = (n: number) => String(n).padStart(2, '0');

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

function base64Url(text: string) {
  return Buffer.from(text).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const user = {
  id: USER_ID,
  aud: 'authenticated',
  role: 'authenticated',
  email: 'workflow-user@example.com',
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: { name: 'Workflow User' },
  identities: [],
  is_anonymous: false,
  created_at: '2026-01-01T00:00:00.000Z',
};

/** The E2E user, with a session the browser's Supabase client reads (as alerts-loading-list.spec.ts signs in). */
async function signIn(page: Page) {
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({ sub: USER_ID, exp: 4_102_444_800, role: 'authenticated', aud: 'authenticated' }));
  const session = {
    access_token: `${header}.${payload}.c2lnbmF0dXJl`,
    refresh_token: 'e2e-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 4_102_444_800,
    user,
  };
  await page.context().addCookies([
    { name: 'sb-example-auth-token', value: `base64-${base64Url(JSON.stringify(session))}`, url: ORIGIN },
    { name: 'e2e-auth', value: USER_ID, url: ORIGIN },
    { name: 'mb_name_step_shown', value: USER_ID, url: ORIGIN },
  ]);
  await page.route('https://example.supabase.co/auth/v1/user*', (route) => route.fulfill({ json: user }));
  await page.route('https://example.supabase.co/rest/v1/profiles*', (route) => {
    const row = { display_name: 'Workflow User', avatar_url: null, credits: 617, username: null };
    const accept = route.request().headers().accept ?? '';
    return route.fulfill({ json: accept.includes('vnd.pgrst.object') ? row : [row] });
  });
  await page.route('https://example.supabase.co/storage/v1/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: PICTURE }));
}

const PROFILE = {
  id: USER_ID,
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
};

/** Studio's own reads, for a Studio drawn on another section. */
async function answerStudio(page: Page) {
  await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
  await page.route('**/api/profile', (route) => json(route, PROFILE));
  await page.route('**/api/posts?**', (route) => json(route, { posts: [], pageInfo: { hasMore: false, nextOffset: null } }));
  await page.route('**/api/generations?**', (route) => json(route, { generations: [] }));
}

/**
 * Turns the wheel over the page, a few times a second, until `last` is drawn: the list asks for its
 * next page by itself as its end comes within 600 px of the window. Its button is there all the way
 * (`loadMore`), and nothing presses it.
 */
async function scrollUntilDrawn(page: Page, last: Locator, loadMore: Locator) {
  await expect(loadMore.first()).toBeAttached();
  await page.mouse.move(640, 450);
  for (let turn = 0; turn < 40 && await last.count() === 0; turn += 1) {
    await page.mouse.wheel(0, 1_200);
    await page.waitForTimeout(250);
  }
  await expect(last).toBeVisible();
}

/** Leaves the page by the side menu: a client navigation that unmounts the list, as opening an item does. */
async function leaveBySideMenu(page: Page, listPath: RegExp) {
  await page.getByRole('link', { name: 'AI agents' }).first().click();
  await expect(page).not.toHaveURL(listPath, COLD_PAGE);
}

/**
 * Scrolls `last` into view and notes the place; `leave` leaves the page; Back. Then waits for the
 * first-page read the list sends as it is drawn again (`refreshed`, when it sends one) and a moment
 * for whatever it does with the answer, and expects every item back and the place kept.
 */
async function leaveAndComeBack(page: Page, {
  items,
  last,
  count,
  loadMore,
  leave,
  listPath,
  refreshed,
}: {
  items: Locator;
  last: Locator;
  count: number;
  loadMore: Locator;
  leave: () => Promise<void>;
  listPath: RegExp;
  refreshed?: (response: Response) => boolean;
}) {
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await leave();
  const refresh = refreshed ? page.waitForResponse(refreshed, COLD_PAGE) : null;
  await page.goBack();
  await expect(page).toHaveURL(listPath, COLD_PAGE);
  await refresh;
  await page.waitForTimeout(600);

  await expect(items).toHaveCount(count);
  await expect(loadMore).toHaveCount(0);
  await expect(last).toBeInViewport();
}

test('Studio Creations: Back keeps every creation loaded and the place', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const creations = Array.from({ length: 40 }, (_, index) => {
    const at = new Date(Date.UTC(2026, 9, 30, 10) - index * 3_600_000).toISOString();
    return {
      id: `gen-back-${number(index + 1)}`,
      output_url: 'https://cdn.example.com/e2e/window-still.png',
      status: 'succeeded',
      created_at: at,
      completed_at: at,
      duration: 30,
      cost: 1,
      category: 'image',
      model: 'nano-banana-2',
      title: `Back creation ${index + 1}`,
      description: '',
      prompt: 'A product still lit like a window display',
      origin: 'creation',
      input_media: [],
      paywallPrefill: null,
      linked_post_id: null,
      archived_at: null,
    };
  });
  await page.route('**/cdn.example.com/**', (route) => route.fulfill({ status: 404, body: '' }));
  await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
  await page.route('**/api/profile', (route) => json(route, PROFILE));
  await page.route('**/api/posts?**', (route) => json(route, { posts: [], pageInfo: { hasMore: false, nextOffset: null } }));
  await page.route('**/api/generations?**', (route) => {
    const cursor = Number(new URL(route.request().url()).searchParams.get('cursor') ?? '0');
    const slice = creations.slice(cursor, cursor + 36);
    const next = cursor + slice.length;
    const hasMore = next < creations.length;
    return json(route, { generations: slice, pagination: { limit: 36, hasMore, nextCursor: hasMore ? String(next) : null } });
  });

  await page.goto('/creations', COLD_PAGE);
  await expect(page.getByTestId('creation-card-gen-back-01')).toBeVisible(COLD_PAGE);
  const last = page.getByTestId('creation-card-gen-back-40');
  await scrollUntilDrawn(page, last, page.getByRole('button', { name: 'Load more creations' }));

  await leaveAndComeBack(page, {
    items: page.locator('[data-testid^="creation-card-"]'),
    last,
    count: 40,
    loadMore: page.getByRole('button', { name: 'Load more creations' }),
    leave: () => leaveBySideMenu(page, /\/creations/),
    listPath: /\/creations$/,
    refreshed: (response) => response.url().includes('/api/generations?') && !response.url().includes('cursor='),
  });
});

test('Studio Unlocked recipes: Back keeps every recipe loaded and the place', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await answerStudio(page);
  const unlocks = Array.from({ length: 30 }, (_, index) => {
    const n = number(index + 1);
    return {
      unlockId: `unlock-back-${n}`,
      bundleId: `bundle-back-${n}`,
      postId: `post-back-${n}`,
      title: `Unlocked recipe ${n}`,
      previewText: 'A recipe unlocked for the spec.',
      accessMode: 'free',
      priceUsdCents: 0,
      purchasedAt: new Date(Date.UTC(2026, 10, 30, 10) - index * 3_600_000).toISOString(),
      purchasePriceUsdCents: 0,
      paidWith: 'free',
      paidAmountSubunits: null,
      paidCurrency: null,
      hasNewerRevision: false,
      retired: false,
      tombstoned: false,
      detached: false,
      isNsfw: false,
      post: { title: `Unlocked recipe ${n}`, mediaUrl: null, mediaKind: null, previewUrl: null },
      creator: { username: 'spec-creator', displayName: 'Spec Creator' },
    };
  });
  await page.route('**/api/me/unlocks?**', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? '0');
    const items = unlocks.slice(offset, offset + 24);
    const next = offset + items.length;
    const hasMore = next < unlocks.length;
    return json(route, { items, pageInfo: { total: unlocks.length, hasMore, nextOffset: hasMore ? next : null } });
  });

  await page.goto('/creations?view=unlocks', COLD_PAGE);
  await expect(page.locator('a[href="/unlocks/unlock-back-01"]')).toBeVisible(COLD_PAGE);
  const loadMore = page.getByRole('button', { name: 'Load more', exact: true });
  const last = page.locator('a[href="/unlocks/unlock-back-30"]');
  await scrollUntilDrawn(page, last, loadMore);

  // Offline, an unlock's own page cannot read its entitlement and sends the reader straight back to
  // Studio; leaving by the side menu unmounts the library the same way.
  await leaveAndComeBack(page, {
    items: page.locator('a[href^="/unlocks/"]'),
    last,
    count: 30,
    loadMore,
    leave: () => leaveBySideMenu(page, /\/creations/),
    listPath: /\/creations\?view=unlocks$/,
    refreshed: (response) => response.url().includes('/api/me/unlocks?offset=0'),
  });
});

test('Alerts: Back from an alert keeps the older alerts loaded and the place', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const alerts = Array.from({ length: 60 }, (_, index) => {
    const at = new Date(Date.UTC(2026, 10, 16, 12) - index * 3_600_000).toISOString();
    return {
      id: `back-alert-${number(index + 1)}`,
      type: 'generation_completed',
      category: 'social',
      title: `Alert ${number(index + 1)}`,
      body: 'Someone saved your post.',
      deepLink: '/terms',
      isRead: true,
      eventCount: 1,
      createdAt: at,
      updatedAt: at,
    };
  });
  await page.route(/\/api\/mobile\/notifications(\?|$)/, (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('limit') === '1') return json(route, { success: true, notifications: [], unreadCount: 0 });
    const beforeId = params.get('beforeId');
    const start = beforeId ? alerts.findIndex((alert) => alert.id === beforeId) + 1 : 0;
    return json(route, { success: true, notifications: alerts.slice(start, start + 50), unreadCount: 0 });
  });

  await page.goto('/notifications', COLD_PAGE);
  await expect(page.getByText('Alert 01', { exact: true })).toBeVisible(COLD_PAGE);
  const loadMore = page.getByRole('button', { name: 'Load older alerts' });
  await loadMore.click();
  const last = page.getByText('Alert 60', { exact: true });
  await expect(last).toBeVisible();

  await leaveAndComeBack(page, {
    items: page.getByText(/^Alert \d+$/),
    last,
    count: 60,
    loadMore,
    leave: async () => {
      await last.click();
      await expect(page).toHaveURL(/\/terms/, COLD_PAGE);
    },
    listPath: /\/notifications$/,
    refreshed: (response) => response.url().includes('/api/mobile/notifications?limit=50'),
  });
});

test('Profile: Back keeps every post loaded and the place', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const posts = Array.from({ length: 30 }, (_, index) => {
    const at = new Date(Date.UTC(2026, 11, 10, 12) - index * 3_600_000).toISOString();
    const id = `profile-back-post-${number(index + 1)}`;
    return {
      id,
      generationId: null,
      visibility: 'public',
      archivedAt: null,
      mediaUrl: null,
      mediaKind: null,
      title: `Profile post ${number(index + 1)}`,
      description: '',
      prompt: '',
      body: `What post ${number(index + 1)} says.`,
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
  });
  await page.route('**/api/profile', (route) => json(route, PROFILE));
  await page.route('**/api/showcase/saved-media?**', (route) => json(route, { items: [], pageInfo: { hasMore: false, nextOffset: null } }));
  await page.route('**/api/posts?**', (route) => {
    const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? '0');
    const items = posts.slice(offset, offset + 24);
    const next = offset + items.length;
    const hasMore = next < posts.length;
    return json(route, { posts: items, pageInfo: { hasMore, nextOffset: hasMore ? next : null } });
  });

  await page.goto('/profile', COLD_PAGE);
  const loadMore = page.getByRole('button', { name: 'Load more posts' });
  await expect(loadMore).toBeVisible(COLD_PAGE);
  const last = page.locator('main').getByText('Profile post 30', { exact: true });
  await scrollUntilDrawn(page, last, loadMore);

  await leaveAndComeBack(page, {
    items: page.locator('main').getByText(/^Profile post \d+$/),
    last,
    count: 30,
    loadMore,
    leave: () => leaveBySideMenu(page, /\/profile/),
    listPath: /\/profile/,
    refreshed: (response) => response.url().includes('/api/posts?') && response.url().includes('offset=0'),
  });
});

test("A creator's page: Back keeps every post loaded and the place", async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const pictures = `https://example.supabase.co/storage/v1/object/public/showcase_media/${longPage.creator.id}`;
  // The page's first 24 come from its server render (the stub); the browser asks for the rest.
  const laterPosts = Array.from({ length: longPage.postCount - longPage.pageSize }, (_, index) => {
    const n = longPage.pageSize + index + 1;
    const picture = `${pictures}/long-${number(n)}`;
    return {
      id: `${longPage.postIdPrefix}${number(n)}`,
      mediaUrl: `${picture}.display.e2e5a9e0.webp`,
      mediaKind: 'image',
      mediaItems: [{
        id: `e2e-long-page-cover-${number(n)}`,
        url: `${picture}.display.e2e5a9e0.webp`,
        previewUrl: `${picture}.preview.e2e5a9e0.webp`,
        previewThumbhash: null,
        previewStatus: 'ready',
        previewCacheKey: `post-media:e2e-long-page-cover-${number(n)}`,
        gridReady: true,
        mediaKind: 'image',
        contentType: 'image/png',
        originalName: `long-${number(n)}.png`,
        width: 1080,
        height: 1350,
        durationSeconds: null,
        sortOrder: 0,
      }],
      model: null,
      title: `${longPage.titlePrefix}${number(n)}`,
      prompt: `A picture for the long creator page, number ${number(n)}.`,
      body: '',
      category: 'image',
      creationMode: null,
      postFormat: 'media',
      saveCount: 0,
      remixCount: 0,
      commentCount: 0,
      createdAt: new Date(Date.UTC(2026, 11, 1, 10, 0, 0) - (n - 1) * 60_000).toISOString(),
      creator: {
        id: longPage.creator.id,
        username: longPage.creator.username,
        name: longPage.creator.display_name,
        avatar: null,
      },
      isSaved: false,
      generationId: null,
      canRemix: false,
    };
  });
  await page.route(`**/api/creators/${longPage.creator.username}?**`, (route) => json(route, {
    items: laterPosts,
    pageInfo: { hasMore: false, limit: 24, offset: 24, nextOffset: null, nextLimit: null },
  }));

  await page.goto(`/creators/${longPage.creator.username}`, COLD_PAGE);
  const first = page.getByRole('button', { name: `Open ${longPage.titlePrefix}01` }).first();
  await expect(first).toBeVisible(COLD_PAGE);
  const last = page.getByRole('button', { name: `Open ${longPage.titlePrefix}30` }).first();
  // The grid asks for its next page as its end comes near, or by its button.
  for (let attempt = 0; attempt < 10 && await last.count() === 0; attempt += 1) {
    await page.mouse.wheel(0, 2_000);
    await page.waitForTimeout(250);
  }
  await expect(last).toBeVisible();

  await leaveAndComeBack(page, {
    items: page.getByRole('button', { name: new RegExp(`^Open ${longPage.titlePrefix}\\d+$`) }),
    last,
    count: longPage.postCount,
    loadMore: page.getByRole('button', { name: 'Load more', exact: true }),
    leave: () => leaveBySideMenu(page, /\/creators\//),
    listPath: new RegExp(`/creators/${longPage.creator.username}$`),
  });
});

test('Templates: Back keeps every template loaded and the place', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const templates = Array.from({ length: 60 }, (_, index) => ({
    id: `e2e-back-template-${number(index + 1)}`,
    slug: `e2e-back-template-${number(index + 1)}`,
    name: `Back template ${number(index + 1)}`,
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
  // Offline the page's server read fails, and the catalog reads its first page itself.
  await page.route('**/api/templates?**', (route) => {
    const cursor = Number(new URL(route.request().url()).searchParams.get('cursor') ?? '0');
    const slice = templates.slice(cursor, cursor + 48);
    const next = cursor + slice.length;
    return json(route, { templates: slice, nextCursor: next < templates.length ? String(next) : null });
  });
  await page.route(/\/api\/templates$/, (route) => json(route, { templates: templates.slice(0, 48), nextCursor: '48' }));

  await page.goto('/templates', COLD_PAGE);
  await expect(page.locator('a[href="/templates/e2e-back-template-01"]').first()).toBeVisible(COLD_PAGE);
  const loadMore = page.getByRole('button', { name: 'Load more templates' });
  const last = page.locator('a[href="/templates/e2e-back-template-60"]').first();
  await scrollUntilDrawn(page, last, loadMore);

  await leaveAndComeBack(page, {
    items: page.locator('a[href^="/templates/e2e-back-template-"]'),
    last,
    count: 60,
    loadMore,
    leave: () => leaveBySideMenu(page, /\/templates$/),
    listPath: /\/templates$/,
    refreshed: (response) => /\/api\/templates$/.test(new URL(response.url()).pathname) && !response.url().includes('cursor='),
  });
});

test('Help & Support Updates: Back keeps every update loaded and the place', async ({ page }) => {
  await signIn(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const updates = Array.from({ length: 30 }, (_, index) => ({
    id: `e2e-back-update-${number(index + 1)}`,
    kind: index % 2 === 0 ? 'announcement' : 'shipped',
    title: `Update ${number(index + 1)}`,
    body: `What changed in update ${number(index + 1)}.`,
    createdAt: new Date(Date.UTC(2026, 11, 10, 12) - index * 86_400_000).toISOString(),
    commentCount: 0,
    commentsLocked: false,
    reactions: {},
    myReaction: null,
  }));
  await page.route('**/api/support/updates**', (route) => {
    const cursor = Number(new URL(route.request().url()).searchParams.get('cursor') ?? '0');
    const slice = updates.slice(cursor, cursor + 20);
    const next = cursor + slice.length;
    return json(route, {
      updates: slice,
      nextCursor: next < updates.length ? String(next) : null,
      latestAt: cursor === 0 ? updates[0].createdAt : null,
    });
  });

  await page.goto('/support?tab=updates', COLD_PAGE);
  await expect(page.getByText('Update 01', { exact: true })).toBeVisible(COLD_PAGE);
  const loadMore = page.getByRole('button', { name: 'Show more', exact: true });
  const last = page.getByText('Update 30', { exact: true });
  await scrollUntilDrawn(page, last, loadMore);

  await leaveAndComeBack(page, {
    items: page.getByText(/^Update \d+$/),
    last,
    count: 30,
    loadMore,
    leave: () => leaveBySideMenu(page, /\/support/),
    listPath: /\/support\?tab=updates$/,
    refreshed: (response) => response.url().includes('/api/support/updates') && !response.url().includes('cursor='),
  });
});
