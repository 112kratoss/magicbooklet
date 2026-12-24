import { expect, test, type BrowserContext, type Page } from '@playwright/test';

import remixLinkPost from './fixtures/upload-post-recipe-remix-link.json';

// Owner, 2026-12-24: a post of media made elsewhere has no creation of ours, so its post page drew no
// Remix at all (post-page-no-remix-without-creation.spec.ts). Where its recipe holds a remix link,
// the address on the platform that made it, that link is the post's Remix. Here a picture made on
// another platform, whose free recipe is one remix link, is drawn for a visitor, a reader who has the
// recipe, a reader who takes it from the Remix itself, and its creator.
//
// The link is the recipe's: a viewer without the recipe is sent no address, and the press that takes
// the recipe opens nothing. It names the site, and the next press goes there.
//
// The dev server answers the post's reads (support/supabase-server-stub.cjs). A signed-in reader's own
// read of the recipe is answered here with the dev server's own answer to a visitor, given the access
// that reader has.

// In `next dev` a page compiles on its first request.
const COLD_PAGE = { timeout: 45_000 };

test.describe.configure({ timeout: 180_000 });

const POST = remixLinkPost.post;
const PATH = `/showcase/${POST.id}`;
const LINK = remixLinkPost.bundle.resource_items[0].externalUrl;
/** The site the link opens, and what the button calls it: the platform's own name. */
const SITE = 'higgsfield.ai';
const SITE_NAME = 'Higgsfield';

/** The E2E user, who is not the post's creator. */
const READER = { id: 'workflow-user', email: 'workflow-user@example.com', name: 'Workflow User' };
const CREATOR = {
  id: remixLinkPost.creator.id,
  email: 'upload-recipe-creator@example.com',
  name: remixLinkPost.creator.display_name,
};

function base64Url(text: string) {
  return Buffer.from(text).toString('base64url');
}

/**
 * Signed in as a browser is: a session cookie for the placeholder project, and Supabase's auth and
 * the account's profile answered to the browser. No E2E bypass, which would sign in its own user.
 */
async function signIn(context: BrowserContext, origin: string, account: typeof READER) {
  const user = {
    id: account.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: account.email,
    is_anonymous: false,
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: { name: account.name },
    identities: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({
    sub: user.id, aud: 'authenticated', role: 'authenticated', exp: 4_102_444_800, session_id: 'e2e-session',
  }));
  const session = {
    access_token: `${header}.${payload}.c2lnbmF0dXJl`,
    refresh_token: 'e2e-refresh-token',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: 4_102_444_800,
    user,
  };
  await context.addCookies([
    { name: 'sb-example-auth-token', value: `base64-${base64Url(JSON.stringify(session))}`, url: origin },
  ]);
  await context.route('https://example.supabase.co/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/auth/v1/token') return route.fulfill({ json: session });
    const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
    if (pathname === '/rest/v1/profiles') {
      const profile = { display_name: account.name, avatar_url: null, credits: 22, promotional_credits: 0 };
      return route.fulfill({ json: single ? profile : [profile] });
    }
    if (pathname.startsWith('/rest/v1/')) return route.fulfill(single ? { status: 406, json: {} } : { json: [] });
    return route.fulfill({ status: 404, json: {} });
  });
}

/** The recipe as the dev server answers a visitor through its route. */
async function visitorRecipe(page: Page): Promise<Record<string, unknown>> {
  const response = await page.request.get(`/api/posts/${POST.id}/resource-bundle`, { timeout: 0 });
  const body = await response.text();
  expect(response.status(), body).toBe(200);
  return (JSON.parse(body) as { bundle: Record<string, unknown> }).bundle;
}

/** The recipe as it stores it, which a reader who has it is given. */
function storedResources() {
  return {
    promptText: null,
    notesMarkdown: null,
    workflowShareUrl: null,
    workflowSnapshot: null,
    attachments: [],
    allowRemix: false,
    sections: [],
    items: remixLinkPost.bundle.resource_items.map((item, index) => ({
      scope: { kind: 'all' },
      role: 'other',
      sectionId: null,
      description: null,
      textContent: null,
      storagePath: null,
      contentType: null,
      sizeBytes: null,
      workflowSnapshot: null,
      isPrimary: index === 0,
      remixUse: 'none',
      ...item,
    })),
  };
}

/** The API calls a test saw, by method and path. */
type ApiCalls = string[];

/**
 * Every API call unanswered offline, but the reader's own read of the recipe (what `recipe` answers
 * at that moment) and, where `takes` is given, the claim of the free recipe.
 */
async function answerApi(page: Page, options: { recipe?: () => Record<string, unknown>; takes?: () => void } = {}): Promise<ApiCalls> {
  const calls: ApiCalls = [];
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    calls.push(`${request.method()} ${pathname}`);
    if (options.recipe && request.method() === 'GET' && pathname === `/api/posts/${POST.id}/resource-bundle`) {
      return route.fulfill({ json: { success: true, bundle: options.recipe() } });
    }
    if (options.takes && request.method() === 'POST' && pathname === `/api/posts/${POST.id}/resource-bundle/unlock-free`) {
      options.takes();
      return route.fulfill({ json: { success: true } });
    }
    return route.fulfill({ status: 503, json: { error: 'Not answered offline' } });
  });
  return calls;
}

/**
 * Whether the document's React root has committed its hydration, which only the page's script does
 * (login-typed-before-script.spec.ts says why the root's record is the sign).
 */
function hydrationCommitted(page: Page) {
  return page.evaluate(() => {
    type HostRoot = { stateNode?: { current?: { memoizedState?: { isDehydrated?: boolean } } } };
    const key = Object.keys(document).find((name) => name.startsWith('__reactContainer$'));
    const root = key ? (document as unknown as Record<string, HostRoot>)[key] : undefined;
    return root?.stateNode?.current?.memoizedState?.isDehydrated === false;
  });
}

/** The post's own column, whose last row holds its Remix ahead of Save. */
function postColumn(page: Page) {
  return page.getByTestId('media-detail-document');
}

function platformRemix(page: Page) {
  return postColumn(page).getByRole('link', { name: `Remix on ${SITE_NAME}, at ${SITE}, outside Magic Booklet` });
}


test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('a visitor is offered the Remix of a post made elsewhere with its free recipe, and is sent no link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await answerApi(page);

  const document = await page.request.get(PATH, { timeout: 0 });
  // The page is one cached render for everyone: the address reaches only who has the recipe.
  expect(await document.text()).not.toContain(SITE);

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  await expect.poll(() => hydrationCommitted(page), COLD_PAGE).toBe(true);

  const take = postColumn(page).getByRole('button', { name: `Get the free recipe of ${POST.title}, with its remix link` });
  await expect(take).toBeVisible();
  await expect(take).toHaveText('Remix · Free');
  await expect(platformRemix(page)).toHaveCount(0);
  expect(await page.content()).not.toContain(SITE);
});

test('a reader who has the recipe gets a Remix that names the site and opens it in a new tab', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = { ...await visitorRecipe(page), viewerCanAccess: true, viewerHasPurchased: true, resources: storedResources() };
  await signIn(context, baseURL!, READER);
  const calls = await answerApi(page, { recipe: () => recipe });
  // The platform itself, answered here: nothing of this run leaves the machine.
  await context.route(`https://${SITE}/**`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>The platform</title>' }));

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  const remix = platformRemix(page);
  await expect(remix).toBeVisible(COLD_PAGE);
  await expect(remix).toHaveText(`Remix on ${SITE_NAME}`);
  await expect(remix).toHaveAttribute('title', `Opens ${SITE} in a new tab`);
  await expect(remix).toHaveAttribute('href', LINK);
  await expect(remix).toHaveAttribute('rel', 'noopener noreferrer');
  // The only Remix in the row: the app's own has nothing to start from here.
  await expect(postColumn(page).getByRole('button', { name: /^Remix/ })).toHaveCount(0);

  const [tab] = await Promise.all([page.waitForEvent('popup'), remix.click()]);
  await tab.waitForLoadState();
  expect(tab.url()).toBe(LINK);
  // The page it opens is handed neither this window nor the address it came from.
  expect(await tab.evaluate(() => [window.opener === null, document.referrer])).toEqual([true, '']);
  expect(page.url()).toContain(PATH);
  expect(calls.filter((call) => call.includes('/api/showcase/remix') || call.includes('unlock-free'))).toEqual([]);

  // On a phone the row wraps under it: nothing runs off the side.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(remix).toBeVisible();
  const box = await remix.boundingBox();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('a reader takes the free recipe from the Remix, which then names the site and opens nothing by itself', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const locked = await visitorRecipe(page);
  let taken = false;
  await signIn(context, baseURL!, READER);
  const calls = await answerApi(page, {
    recipe: () => (taken
      ? { ...locked, viewerCanAccess: true, viewerHasPurchased: true, resources: storedResources() }
      : locked),
    takes: () => { taken = true; },
  });
  let tabs = 0;
  context.on('page', () => { tabs += 1; });

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  // Their own read of the recipe has landed and says they have not got it: only then is it offered.
  const take = postColumn(page).getByRole('button', { name: `Get the free recipe of ${POST.title}, with its remix link` });
  await expect(take).toBeEnabled(COLD_PAGE);
  await expect(platformRemix(page)).toHaveCount(0);

  await take.click();

  const remix = platformRemix(page);
  await expect(remix).toBeVisible();
  await expect(remix).toBeFocused();
  await expect(remix).toHaveAttribute('href', LINK);
  // The picture's frame keeps a status of its own, so this one is found by its words.
  await expect(postColumn(page).getByRole('status').filter({ hasText: 'The recipe is yours' }))
    .toHaveText(`The recipe is yours. Remix on ${SITE_NAME} opens its link.`);
  // The recipe under the post is theirs now too.
  await expect(page.locator('#recipe').getByText('Unlocked', { exact: true })).toBeVisible();
  // One claim, and no remix of ours: there is no creation to start one from.
  expect(calls.filter((call) => call.endsWith('/unlock-free'))).toHaveLength(1);
  expect(calls.filter((call) => call.includes('/api/showcase/remix'))).toEqual([]);
  // And no tab: the reader is shown where the link leads before anything goes there.
  expect(tabs).toBe(0);
  expect(page.url()).toContain(PATH);
});

// Review of #1180: the Remix was offered with the recipe wherever the recipe counts a remix link, and
// drawn afterwards only for a link the button names. Where the link is an address it will not name
// (here a bare number), the Remix a viewer was offered went once the recipe was theirs.
test('a reader whose recipe holds a link the button will not name gets a Remix that leads to the recipe', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const resources = storedResources();
  resources.items[0].externalUrl = 'https://192.168.1.10/project';
  const recipe = { ...await visitorRecipe(page), viewerCanAccess: true, viewerHasPurchased: true, resources };
  await signIn(context, baseURL!, READER);
  await answerApi(page, { recipe: () => recipe });

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  const remix = postColumn(page).getByRole('link', { name: 'Remix link in the recipe' });
  await expect(remix).toBeVisible(COLD_PAGE);
  await expect(remix).toHaveAttribute('href', '#recipe');
  // No site is named for it, anywhere in the row.
  await expect(postColumn(page).getByRole('link', { name: /^Remix on / })).toHaveCount(0);

  await remix.click();
  await expect(page).toHaveURL(/#recipe$/);
  await expect(page.locator('#recipe')).toBeInViewport();
  // The link itself is there, as the recipe's own item.
  await expect(page.locator('#recipe').getByRole('link', { name: 'Open remix' })).toHaveAttribute('href', 'https://192.168.1.10/project');
});

// Review of #1180: the creator's Remix is held, inert, for their own read of the recipe, and nothing
// let it go when that read failed: a Remix at full colour that took no press stood in the row for good.
test("the creator's held Remix goes when their own read of the recipe fails", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(context, baseURL!, CREATOR);
  // Every API call is unanswered offline, their read of the recipe among them.
  const calls = await answerApi(page);

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  // The recipe's panel says the read failed, which only the page's script does, after the read.
  await expect(page.locator('#recipe').getByRole('button', { name: 'Try again' })).toBeVisible(COLD_PAGE);
  expect(calls.filter((call) => call === `GET /api/posts/${POST.id}/resource-bundle`).length).toBeGreaterThan(0);
  await expect(postColumn(page).getByRole('button', { name: /^Remix/ })).toHaveCount(0);
  await expect(postColumn(page).getByRole('link', { name: /^Remix/ })).toHaveCount(0);
});

test("the post's creator gets the same Remix once their own read of the recipe brings its link", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = { ...await visitorRecipe(page), viewerCanAccess: true, viewerIsOwner: true, resources: storedResources() };
  await signIn(context, baseURL!, CREATOR);
  const calls = await answerApi(page, { recipe: () => recipe });

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  await expect(page.locator('#recipe').getByText('Your recipe', { exact: true })).toBeVisible(COLD_PAGE);
  const remix = platformRemix(page);
  await expect(remix).toBeVisible(COLD_PAGE);
  await expect(remix).toHaveAttribute('href', LINK);
  // Their own recipe was never offered to them on the way.
  await expect(postColumn(page).getByRole('button', { name: /free recipe/i })).toHaveCount(0);
  expect(calls.filter((call) => call.endsWith('/unlock-free'))).toEqual([]);
});
