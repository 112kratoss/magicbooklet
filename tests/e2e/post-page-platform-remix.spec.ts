import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';

import { readRemixLinkTarget } from '../../ugc-mobile/lib/platform-remix/platform-remix';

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
// Second review of #1180: the words before the recipe is had say a link is what it brings ("Remix
// link · Free"); every state of the Remix is one width, so Save does not move when the link arrives;
// the focus goes to the link once, for the press that took the recipe.
//
// Third review of #1180: a site's name is never cut short (its end says whose site it is). Fourth:
// nor broken over two lines (the first then read as another site's). The name is drawn as one piece
// on one line, on the narrowest phone too, and a host that cannot be is not said at all.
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

/** The words of the Remix for a viewer without the free recipe, as a screen reader is given them. */
const TAKE = `Remix link · Free. Gets the free recipe of ${POST.title}, which holds a link to remix it on another site`;

/** The API calls a test saw, by method and path. */
type ApiCalls = string[];

/**
 * Every API call unanswered offline, but the reader's own read of the recipe (what `recipe` answers
 * at that moment) and, where `takes` is given, the claim of the free recipe.
 */
async function answerApi(
  page: Page,
  options: { recipe?: () => Record<string, unknown> | Promise<Record<string, unknown>>; takes?: () => void } = {},
): Promise<ApiCalls> {
  const calls: ApiCalls = [];
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    calls.push(`${request.method()} ${pathname}`);
    if (options.recipe && request.method() === 'GET' && pathname === `/api/posts/${POST.id}/resource-bundle`) {
      return route.fulfill({ json: { success: true, bundle: await options.recipe() } });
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

/** The words the Remix shows, apart from the room it keeps for the other things it can say. */
function shownWords(remix: Locator) {
  return remix.locator('[data-platform-remix-words] > span:not([aria-hidden])');
}

/** Where Save stands in the row, to the pixel: the first thing beside the Remix. */
async function saveLeft(page: Page) {
  const box = await postColumn(page).getByRole('button', { name: `Save ${POST.title}` }).boundingBox();
  return Math.round(box!.x);
}

/** The reader's own read of the recipe, as the page receives it. */
function recipeRead(page: Page) {
  return page.waitForResponse((response) => (
    response.request().method() === 'GET'
    && new URL(response.url()).pathname === `/api/posts/${POST.id}/resource-bundle`
  ), COLD_PAGE);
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
  // Nor does the recipe's own route send it to a viewer without the recipe: what it tells them is
  // that a remix link is there, and for which pictures.
  const told = await visitorRecipe(page);
  expect(told.resources).toBeNull();
  expect(JSON.stringify(told)).not.toContain(SITE);
  expect((told.lockedPreview as { itemPreviews: Array<{ type: string }> }).itemPreviews.map((item) => item.type)).toEqual(['remix_link']);

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  await expect.poll(() => hydrationCommitted(page), COLD_PAGE).toBe(true);

  // What it brings is said before anything is taken: a link, not a remix made here.
  const take = postColumn(page).getByRole('button', { name: TAKE });
  await expect(take).toBeVisible();
  await expect(shownWords(take)).toHaveText('Remix link · Free');
  await expect(take).toHaveAttribute('title', 'The recipe holds a link to remix this on another site');
  await expect(platformRemix(page)).toHaveCount(0);
  expect(await page.content()).not.toContain(SITE);
});

test('a reader who has the recipe gets a Remix that names the site and opens it in a new tab', async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const recipe = { ...await visitorRecipe(page), viewerCanAccess: true, viewerHasPurchased: true, resources: storedResources() };
  await signIn(context, baseURL!, READER);
  // Their read of the recipe is held until the row has been measured without it.
  let answerRead = () => {};
  const readHeld = new Promise<void>((resolve) => { answerRead = resolve; });
  const calls = await answerApi(page, { recipe: async () => { await readHeld; return recipe; } });
  // The platform itself, answered here: nothing of this run leaves the machine.
  await context.route(`https://${SITE}/**`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>The platform</title>' }));

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  // While their read is out the Remix is held: the open one, inert, with room kept for the link.
  await expect.poll(() => hydrationCommitted(page), COLD_PAGE).toBe(true);
  const held = postColumn(page).getByRole('button', { name: 'Remix', exact: true });
  await expect(held).toBeDisabled(COLD_PAGE);
  const saveWhileHeld = await saveLeft(page);
  const heldWidth = Math.round((await held.boundingBox())!.width);

  answerRead();
  const remix = platformRemix(page);
  await expect(remix).toBeVisible(COLD_PAGE);
  await expect(shownWords(remix)).toHaveText(`Remix on ${SITE_NAME}`);
  // The link takes the held button's place and its width: Save has not moved (it moved about 109 px,
  // and a press on it as the read landed fell on the link out).
  expect(await saveLeft(page)).toBe(saveWhileHeld);
  expect(Math.round((await remix.boundingBox())!.width)).toBe(heldWidth);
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

  // On a phone the row wraps under it: nothing runs off the side. (Each control is measured: the
  // page clips what overflows its side, so its own scroll width says nothing.)
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(remix).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  for (const control of [remix, postColumn(page).getByRole('button', { name: `Save ${POST.title}` })]) {
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
  }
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

  // Their own read of the recipe has landed and says they have not got it: only then is it offered.
  // (Waited for by the read itself: the offer is also drawn once a session check outlasts its deadline.)
  const firstRead = recipeRead(page);
  await page.goto(PATH);
  await firstRead;
  const take = postColumn(page).getByRole('button', { name: TAKE });
  await expect(take).toBeEnabled(COLD_PAGE);
  await expect(platformRemix(page)).toHaveCount(0);
  const saveBefore = await saveLeft(page);

  await take.click();

  const remix = platformRemix(page);
  await expect(remix).toBeVisible();
  await expect(remix).toBeFocused();
  await expect(remix).toHaveAttribute('href', LINK);
  // The button became the link in its own place: nothing beside it moved.
  expect(await saveLeft(page)).toBe(saveBefore);
  // The picture's frame keeps a status of its own, so this one is found by its words.
  await expect(postColumn(page).getByRole('status').filter({ hasText: 'The recipe is yours' }))
    .toHaveText('The recipe is yours.');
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
  // An action, where "Remix link in the recipe" read as a note.
  const remix = postColumn(page).getByRole('link', { name: 'Go to remix link' });
  await expect(remix).toBeVisible(COLD_PAGE);
  await expect(remix).toHaveAttribute('href', '#recipe');
  // No site is named for it, anywhere in the row.
  await expect(postColumn(page).getByRole('link', { name: /^Remix on / })).toHaveCount(0);

  // The press lands on the link itself, the recipe's own item, ready to open: it went to the top of
  // the recipe, however far down the link was.
  await remix.click();
  const inRecipe = page.locator('#recipe').getByRole('link', { name: 'Open remix' });
  await expect(inRecipe).toHaveAttribute('href', 'https://192.168.1.10/project');
  await expect(inRecipe).toBeFocused();
  await expect(inRecipe).toBeInViewport();
});

// Fifth review of #1180: where the recipe has not drawn the link, a line under the row says which
// of the recipe's controls shows it. The browser's own jump to the recipe put that line behind the
// page's top bar, so only a screen reader had it. The row is brought to the middle of the window,
// its line on screen under the bar, with the recipe and the control it names below.
for (const [width, height] of [[1280, 800], [390, 780]] as const) {
  test(`a link only in the version the reader took: the line saying so is on screen after the press, at ${width} wide`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width, height });
    // The recipe as it stands holds a prompt and no link; the version the reader took holds the link.
    const taken = storedResources();
    taken.items[0].externalUrl = 'https://192.168.1.10/project';
    const current = storedResources();
    current.items = [{
      ...current.items[0], id: 'prompt-1', type: 'prompt', title: 'Prompt', externalUrl: null as unknown as string,
      textContent: 'A night street in the rain' as unknown as null,
    }];
    const visitor = await visitorRecipe(page);
    const recipe = {
      ...visitor,
      viewerCanAccess: true,
      viewerHasPurchased: true,
      resources: current,
      purchasedRevision: {
        revisionNumber: 1,
        purchasedAt: '2026-12-24T10:00:00.000Z',
        title: 'The recipe',
        summary: '',
        previewText: '',
        accessMode: 'free',
        priceUsdCents: 0,
        mediaItems: [],
        resources: taken,
      },
    };
    await signIn(context, baseURL!, READER);
    await answerApi(page, { recipe: () => recipe });

    await page.goto(PATH);
    await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
    const remix = postColumn(page).getByRole('link', { name: 'Go to remix link' });
    await expect(remix).toBeVisible(COLD_PAGE);
    // The recipe has not drawn the link: it shows the latest version, which has none.
    await expect(page.locator('#recipe [data-recipe-remix-link]')).toHaveCount(0);

    await remix.click();
    const line = postColumn(page).getByRole('status').filter({ hasText: 'The remix link is in the recipe' });
    // The one control that shows it, by its own name; never the picture filter this page does not have.
    await expect(line).toHaveText('The remix link is in the recipe: choose “The version you unlocked” to see it.');
    // Every letter of the line is in the window, under the sticky top bar and not behind it.
    await expect(line).toBeInViewport({ ratio: 1 });
    const placed = await line.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const bar = document.querySelector('.app-shell-header')?.getBoundingClientRect();
      const top = document.elementFromPoint(box.left + 4, box.top + box.height / 2);
      return { top: box.top, barBottom: bar ? bar.bottom : 0, hit: Boolean(top && (top === element || element.contains(top))) };
    });
    expect(placed.top, 'the line starts under the top bar').toBeGreaterThanOrEqual(placed.barBottom);
    expect(placed.hit, 'nothing is drawn over the line').toBe(true);

    // The control it names is the recipe's own, and choosing it draws the link.
    await page.locator('#recipe').getByRole('button', { name: 'The version you unlocked' }).click();
    await expect(page.locator('#recipe [data-recipe-remix-link]')).toHaveAttribute('href', 'https://192.168.1.10/project');
    // The line has stopped being true, and goes. (Emptied earlier, when the button lost the focus,
    // it moved the control under the press and the press was lost.)
    await expect(postColumn(page).getByText('The remix link is in the recipe', { exact: false })).toHaveCount(0);
    // The next press finds the link and lands on it.
    await remix.click();
    await expect(page.locator('#recipe [data-recipe-remix-link]')).toBeFocused();
  });
}

// Third review of #1180: a site with no name of its own is called by its host, and to keep a long
// one inside a phone's row the pill cut its words short from the right, the end that says whose site
// it is: "Remix on higgsfield.ai.remix-logi…" opened another domain. Fourth review: left to wrap, it
// broke at a hyphen ("Remix on kling.ai-" above "app.example.com") or at the line's end ("…ww.co"
// above a lone "m"). A host the button says is drawn as one piece on one line, on the narrowest
// phones too, and the rule says none that would not fit.
for (const [what, host] of [
  ['a name with hyphens', 'my-ai-studio.example.co'],
  ['wide letters', 'mwmwmwmwmwmw.com'],
  // The widest the rule says in the Mac's and iPhone's letters: nineteen of the widest digit.
  ['the widest digits', '8888888888888888888.co'],
] as const) {
  test(`a site's name is drawn whole, on one line, on a phone: ${what}`, async ({ page, context, baseURL }) => {
    // As wide a name as the rule says.
    expect(readRemixLinkTarget(`https://${host}/project`)?.site).toBe(host);
    const resources = storedResources();
    resources.items[0].externalUrl = `https://${host}/project`;
    const recipe = { ...await visitorRecipe(page), viewerCanAccess: true, viewerHasPurchased: true, resources };
    await signIn(context, baseURL!, READER);
    await answerApi(page, { recipe: () => recipe });

    for (const width of [390, 360, 320]) {
      await page.setViewportSize({ width, height: 780 });
      await page.goto(PATH);
      await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
      const remix = postColumn(page).getByRole('link', { name: `Remix on ${host}, outside Magic Booklet` });
      await expect(remix).toBeVisible(COLD_PAGE);
      const words = shownWords(remix);
      await expect(words).toHaveText(`Remix on ${host}`);
      const name = words.locator('[data-platform-remix-site]');
      await expect(name).toHaveText(host);
      // The name is one piece on one line, every letter of it on screen inside the pill: not
      // broken, clipped, ended with an ellipsis or pushed past the row.
      const drawn = await name.evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const lines = new Set(Array.from(range.getClientRects()).map((rect) => Math.round(rect.top)));
        const letters = range.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          lines: lines.size,
          left: letters.left,
          right: letters.right,
          clipped: element.scrollWidth > element.clientWidth + 1,
          cut: style.textOverflow === 'ellipsis' || style.overflowX === 'hidden' || style.overflowX === 'clip',
        };
      });
      const pill = (await remix.boundingBox())!;
      const row = (await postColumn(page).boundingBox())!;
      const pageWidth = await page.evaluate(() => document.documentElement.clientWidth);
      expect(drawn.lines, `lines of the name at ${width}`).toBe(1);
      expect(drawn.clipped, `clipped at ${width}`).toBe(false);
      expect(drawn.cut, `cut at ${width}`).toBe(false);
      expect(drawn.left, `name at ${width}`).toBeGreaterThanOrEqual(pill.x);
      expect(drawn.right, `name at ${width}`).toBeLessThanOrEqual(pill.x + pill.width + 0.5);
      expect(pill.x, `pill at ${width}`).toBeGreaterThanOrEqual(row.x - 0.5);
      expect(pill.x + pill.width, `pill at ${width}`).toBeLessThanOrEqual(Math.min(pageWidth, row.x + row.width) + 0.5);
      // Two lines at most ("Remix on", then the name), inside the pill's own height.
      expect(pill.height, `pill's height at ${width}`).toBeLessThanOrEqual(45);
      // Its arrow is still drawn inside it.
      const arrow = (await remix.locator('svg').last().boundingBox())!;
      expect(arrow.x + arrow.width).toBeLessThanOrEqual(pill.x + pill.width);
    }
  });
}

for (const [what, host] of [
  ['a platform\'s host and a hyphen at its start', 'kling.ai-app.example.com'],
  ['a platform\'s host and a dot at its start', 'higgsfield.ai.go.example'],
  ['too wide for one line', 'wwwmmmwwwmmmwwwmmmww.com'],
  // Fifth review of #1180: a listed host at the start, letter for letter, with more glued on.
  ['a platform\'s host with letters glued on', 'kling.aiapp.com'],
  ['"www" glued to a platform\'s host', 'wwwhiggsfield.ai'],
] as const) {
  test(`a host that could read as another site's is not said, and the Remix leads to its link: ${what}`, async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    expect(readRemixLinkTarget(`https://${host}/project`)).toBeNull();
    const resources = storedResources();
    resources.items[0].externalUrl = `https://${host}/project`;
    const recipe = { ...await visitorRecipe(page), viewerCanAccess: true, viewerHasPurchased: true, resources };
    await signIn(context, baseURL!, READER);
    await answerApi(page, { recipe: () => recipe });

    await page.goto(PATH);
    await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
    await expect(postColumn(page).getByRole('link', { name: 'Go to remix link' })).toBeVisible(COLD_PAGE);
    // No site is named on the Remix, and no part of that host is drawn in the row.
    await expect(postColumn(page).getByRole('link', { name: /^Remix on / })).toHaveCount(0);
    await expect(postColumn(page).locator('[data-platform-remix-site]:visible')).toHaveCount(0);
    await expect(postColumn(page).getByText(host, { exact: false })).toHaveCount(0);
  });
}

// Review of #1180: the creator's Remix is held, inert, for their own read of the recipe, and nothing
// let it go when that read failed: a Remix at full colour that took no press stood in the row for good.
test("the creator's held Remix goes when their own read of the recipe fails", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(context, baseURL!, CREATOR);
  // Every API call is unanswered offline, their read of the recipe among them.
  const calls = await answerApi(page);

  // Their read itself is waited for: Try again is drawn for a slow session check too, through which
  // the Remix stays held.
  const failedRead = recipeRead(page);
  await page.goto(PATH);
  expect((await failedRead).status()).toBe(503);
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
  // Every frame from the document's first is asked whether the offer of the recipe is on screen:
  // looked for only once the link was drawn, it could have come and gone on the way.
  await page.addInitScript(() => {
    const seen = { offered: false, frames: 0 };
    (window as unknown as { __remixOffer: typeof seen }).__remixOffer = seen;
    const look = () => {
      seen.frames += 1;
      // The words on show, not the room each state of the Remix keeps unseen for the others.
      for (const words of document.querySelectorAll('[data-platform-remix-words] > span')) {
        if (words.textContent?.includes('Remix link ·') && words.checkVisibility({ visibilityProperty: true })) seen.offered = true;
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });

  await page.goto(PATH);
  await expect(page.getByRole('heading', { level: 1, name: POST.title })).toBeVisible(COLD_PAGE);
  await expect(page.locator('#recipe').getByText('Your recipe', { exact: true })).toBeVisible(COLD_PAGE);
  const remix = platformRemix(page);
  await expect(remix).toBeVisible(COLD_PAGE);
  await expect(remix).toHaveAttribute('href', LINK);
  // Their own recipe was never offered to them on the way, in any frame.
  const watched = await page.evaluate(() => (window as unknown as { __remixOffer: { offered: boolean; frames: number } }).__remixOffer);
  expect(watched.frames).toBeGreaterThan(0);
  expect(watched.offered).toBe(false);
  await expect(postColumn(page).getByRole('button', { name: /free recipe/i })).toHaveCount(0);
  expect(calls.filter((call) => call.endsWith('/unlock-free'))).toEqual([]);
});
