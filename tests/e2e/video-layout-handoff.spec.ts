import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * Layout Studio's hand-off into the video creator (2026-12-20; src/lib/layout-handoff-client.ts).
 * The studio opens `/create-video?layout=<export id>&layoutOf=<layout id>` with the model and the
 * shape the clip was made for. The creator reads the export from the server, fetches its clip, and
 * takes it as the first reference video, marked as the layout.
 *
 * The export's read and the clip's link are stood in for here: the E2E server has no database and
 * no store. What only a browser shows: the clip arriving beside the creator's own words, the mark
 * and the model's lines going on by themselves, the length and shape the settings read, and the
 * address losing the hand-off so a reload does not take the clip twice.
 */

const COLD_PAGE = { timeout: 45_000 };
const EVIDENCE_DIR = process.env.LAYOUT_STUDIO_EVIDENCE_DIR;
// ffmpeg's test pattern, 5 s: what the clip's link answers with.
const CLIP = fs.readFileSync(path.join(__dirname, 'fixtures', 'clip-5s.mp4'));
const SEEDANCE_LINES = 'Video 1 is the layout reference: a plain grey 3D blocking of this shot. Follow its camera path, framing, positions and timing. Take no colour, material or lighting from it.';
const HAND_OFF = '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9';

test.describe.configure({ timeout: 180_000 });
test.use({ video: EVIDENCE_DIR ? { mode: 'on', size: { width: 1280, height: 720 } } : 'off' });

function base64url(value: string) {
  return Buffer.from(value).toString('base64url');
}

// The E2E user (src/lib/e2e-auth.ts) as Supabase's auth describes them to the browser.
const user = {
  id: 'workflow-user',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'workflow-user@example.com',
  is_anonymous: false,
  app_metadata: { provider: 'email', providers: ['email'] },
  user_metadata: {},
  identities: [],
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
};
const EXPIRES_AT = Math.floor(Date.now() / 1000) + 365 * 24 * 3600;
const session = {
  access_token: [
    base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' })),
    base64url(JSON.stringify({
      sub: user.id, aud: 'authenticated', role: 'authenticated', exp: EXPIRES_AT,
      email: user.email, is_anonymous: false, session_id: 'e2e-session',
    })),
    'e2e-signature',
  ].join('.'),
  token_type: 'bearer',
  expires_in: 365 * 24 * 3600,
  expires_at: EXPIRES_AT,
  refresh_token: 'e2e-refresh-token',
  user,
};

/** Signs the browser in with a made-up session, as the creator specs that start a run do. */
async function signIn(context: BrowserContext, clipFetches: string[]) {
  await context.addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  const cookie = `sb-example-auth-token=base64-${base64url(JSON.stringify(session))}`;
  await context.addInitScript((value) => {
    document.cookie = `${value}; path=/; SameSite=Lax`;
  }, cookie);
  await context.route('https://example.supabase.co/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/auth/v1/token') return route.fulfill({ json: session });
    // The clip itself, at the fresh link the read-url step gave.
    if (pathname.startsWith('/storage/v1/object/sign/uploads/')) {
      clipFetches.push(pathname);
      return route.fulfill({ status: 200, contentType: 'video/mp4', body: CLIP });
    }
    if (pathname === '/rest/v1/profiles') {
      const row = { display_name: 'E2E Creator', avatar_url: null, credits: 500 };
      const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
      return route.fulfill({ json: single ? row : [row] });
    }
    if (pathname.startsWith('/rest/v1/')) {
      const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
      return route.fulfill(single ? { status: 406, json: {} } : { json: [] });
    }
    return route.fulfill({ status: 404, json: {} });
  });
}

type Run = { modelId?: string; catalogRevision?: string; settings?: Record<string, unknown>; inputMetadata?: { slots?: Record<string, { durationsSeconds?: number[] }> } };

const exportRecord = {
  id: 'export-1',
  projectId: 'layout-1',
  docVersion: 3,
  sceneId: 'scene-1',
  shotId: 'shot-1',
  durationS: 5,
  fps: 24,
  aspect: '16:9',
  width: 1280,
  height: 720,
  frameCount: 120,
  clipPath: 'uploads/workflow-user/street-crossing-layout.mp4',
  clipContentType: 'video/mp4',
  clipBytes: CLIP.length,
  firstFramePath: null,
  lastFramePath: null,
  createdAt: '2026-12-20T10:00:00.000Z',
  clipAvailable: true,
};

/** Answers the page's API: the export's read (as `exportAnswer` says), the clip's link, and prices. */
async function answerApi(page: Page, exportAnswer: 'there' | 'gone' | 'missing') {
  const quoted: Run[] = [];
  const exportReads: string[] = [];
  const quote = (run: Run) => ({
    modelId: run.modelId ?? 'unknown',
    catalogRevision: run.catalogRevision ?? 'unknown',
    normalizedSettings: run.settings ?? {},
    costCredits: Number(run.settings?.duration ?? 5),
  });
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname, search } = new URL(request.url());
    if (pathname === '/api/layouts/layout-1/exports') {
      exportReads.push(search);
      // As the real route: it knows the account by this header alone, and reads no cookie.
      if (request.headers().authorization !== 'Bearer e2e-access-token') {
        return route.fulfill({ status: 401, json: { error: 'Unauthorized', code: 'UNAUTHORIZED' } });
      }
      if (exportAnswer === 'gone') {
        return route.fulfill({ status: 410, json: { error: 'This export’s clip is no longer stored. Export the shot again.', code: 'LAYOUT_EXPORT_CLIP_GONE', export: { ...exportRecord, clipAvailable: false } } });
      }
      if (exportAnswer === 'missing') return route.fulfill({ status: 404, json: { error: 'Export not found.', code: 'LAYOUT_EXPORT_NOT_FOUND' } });
      return route.fulfill({ json: { export: exportRecord } });
    }
    if (pathname === '/api/uploads/media/read-url') {
      const storagePath = (request.postDataJSON() as { storagePath: string }).storagePath;
      return route.fulfill({ json: { success: true, signedUrl: `https://example.supabase.co/storage/v1/object/sign/${storagePath}?token=read`, expiresInSeconds: 600 } });
    }
    if (pathname === '/api/generation-models/quote') {
      const run = request.postDataJSON() as Run;
      quoted.push(run);
      return route.fulfill({ json: quote(run) });
    }
    if (pathname === '/api/generation-models/quotes') {
      const { quotes } = request.postDataJSON() as { quotes: Run[] };
      return route.fulfill({ json: { quotes: quotes.map((run) => ({ ok: true, quote: quote(run) })) } });
    }
    const headers = { ...request.headers() };
    delete headers.authorization;
    return route.continue({ headers });
  });
  return { quoted, exportReads };
}

const promptBox = (page: Page) => page.getByRole('textbox', { name: 'Prompt' });
const clips = (page: Page) => page.getByRole('list', { name: 'Reference videos' });
const settingsChip = (page: Page) => page.getByRole('button', { name: /^Generation settings: / });
const clipOrder = (page: Page) => clips(page).getByRole('listitem').evaluateAll((tiles) => tiles.map((tile) => (
  `${tile.querySelector('p')?.textContent ?? ''}${tile.hasAttribute('data-layout-clip') ? '*' : ''}`
)));

/**
 * What the browser has saved of the creator's form: the draft's prompt, and the names of the
 * clips in every saved list. The draft is written half a second after the last change and the
 * clips as they are taken, so a test waits for what it needs to be there, not for a while.
 */
function savedForm(page: Page) {
  return page.evaluate(async () => {
    const saved = { prompt: null as string | null, clips: [] as string[] };
    const databases = await indexedDB.databases();
    if (!databases.some((database) => database.name === 'magicbooklet-persisted-media')) return saved;
    return new Promise<typeof saved>((resolve, reject) => {
      const open = indexedDB.open('magicbooklet-persisted-media');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        if (!open.result.objectStoreNames.contains('keyvaluepairs')) {
          open.result.close();
          resolve(saved);
          return;
        }
        const cursor = open.result.transaction('keyvaluepairs', 'readonly').objectStore('keyvaluepairs').openCursor();
        cursor.onerror = () => reject(cursor.error);
        cursor.onsuccess = () => {
          const at = cursor.result;
          if (!at) {
            open.result.close();
            resolve(saved);
            return;
          }
          const value = at.value as { draft?: { prompt?: unknown } } | Array<{ displayName?: unknown }>;
          if (Array.isArray(value)) saved.clips.push(...value.flatMap((item) => (typeof item?.displayName === 'string' ? [item.displayName] : [])));
          else if (typeof value?.draft?.prompt === 'string') saved.prompt = value.draft.prompt;
          at.continue();
        };
      };
    });
  });
}
/** The clip the hand-off brought is among what the browser has saved of the form. */
const clipIsSaved = (page: Page) => expect.poll(async () => (await savedForm(page)).clips, { timeout: 15_000 }).toContain('Layout clip');

/**
 * The page has done what it does as its saved files come back, which is when it would take a
 * hand-off: the saved clip is drawn, two frames have passed, and a request sent after them has
 * been answered, so one sent before them has reached this test.
 */
async function pageHasSettled(page: Page) {
  await expect.poll(() => clipOrder(page), COLD_PAGE).toContain('Layout clip*');
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await page.evaluate(() => fetch('/favicon.ico', { cache: 'no-store' }).then(() => null, () => null));
}

test('a clip handed over from Layout Studio arrives as the layout: first, marked, with the model’s lines, length and shape', async ({ page, context }) => {
  const clipFetches: string[] = [];
  await signIn(context, clipFetches);
  const { quoted, exportReads } = await answerApi(page, 'there');
  await page.goto(HAND_OFF, COLD_PAGE);

  // The clip is in the strip, named, first and the one marked.
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1, COLD_PAGE);
  expect(await clipOrder(page)).toEqual(['Layout clip*']);
  await expect(page.getByRole('button', { name: 'Unmark layout: Layout clip', exact: true })).toBeVisible();
  // On the model the studio made it for, whose lines stand in the prompt box.
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5');
  // The lines, and under them the blank line the creator's own words go on.
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n`);
  await expect(page.getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.', { exact: true })).toBeVisible();
  // The run takes the clip's length and the studio's shape.
  await expect(settingsChip(page)).toHaveAccessibleName(/ · 5s/);
  await expect(settingsChip(page)).toHaveAccessibleName(/16:9/);
  await expect(page.getByText('Duration set to 5s, the clip’s length.', { exact: true })).toBeVisible();
  await expect.poll(() => quoted.at(-1)?.inputMetadata?.slots?.videoReferences?.durationsSeconds ?? null).toEqual([5]);
  expect(quoted.at(-1)?.modelId).toBe('seedance-2-5');

  // Read once, from the layout's own route and the upload area's link.
  expect(exportReads).toEqual(['?export=export-1']);
  expect(clipFetches).toEqual(['/storage/v1/object/sign/uploads/workflow-user/street-crossing-layout.mp4']);
  // The address keeps the model and the shape and loses the hand-off.
  await expect(page).toHaveURL(/\/create-video\?model=seedance-2-5&aspectRatio=16%3A9$/);
  if (EVIDENCE_DIR) {
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    await clips(page).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(EVIDENCE_DIR, '16-creator-with-layout-clip.png') });
  }

  // The creator's own words go under the lines, and a reload keeps the clip and its mark without
  // reading the hand-off again: the clip is the browser's saved one by then.
  const withWords = `${SEEDANCE_LINES}\n\nA courier runs through a night market.`;
  await promptBox(page).fill(withWords);
  // The draft is written half a second after the last change: waited for, not guessed at.
  await expect.poll(async () => (await savedForm(page)).prompt, { timeout: 15_000 }).toBe(withWords);
  await clipIsSaved(page);
  await page.reload(COLD_PAGE);
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1, COLD_PAGE);
  await expect(promptBox(page)).toHaveValue(withWords);
  expect(await clipOrder(page)).toEqual(['Layout clip*']);
  expect(exportReads).toHaveLength(1);
  expect(clipFetches).toHaveLength(1);
});

test('a film’s clip is said to have cuts in it', async ({ page, context }) => {
  await signIn(context, []);
  await answerApi(page, 'there');
  await page.goto(`${HAND_OFF}&layoutFilm=1`, COLD_PAGE);
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1, COLD_PAGE);
  await expect(promptBox(page)).toHaveValue(/^Video 1 is the layout reference: a plain grey 3D blocking of this film, cut from shot to shot\. Follow its cuts, camera paths, /);
  await expect(page).toHaveURL(/\/create-video\?model=seedance-2-5&aspectRatio=16%3A9$/);
});

test('a hand-off whose clip is gone, or that is not the account’s, says so and adds nothing', async ({ page, context }) => {
  await signIn(context, []);
  await answerApi(page, 'gone');
  await page.goto(HAND_OFF, COLD_PAGE);
  await expect(page.getByText('That layout clip is no longer stored. Export it again in Layout Studio.', { exact: true })).toBeVisible(COLD_PAGE);
  await expect(clips(page)).toHaveCount(0);
  await expect(promptBox(page)).toHaveValue('');
  // The page is the creator all the same, on the model the link named.
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5');

  await page.unroute('**/api/**');
  await answerApi(page, 'missing');
  await page.goto(HAND_OFF, COLD_PAGE);
  await expect(page.getByText('That layout clip was not found in your account.', { exact: true })).toBeVisible(COLD_PAGE);
  await expect(clips(page)).toHaveCount(0);
});

test('a link with half a hand-off says so, reads nothing, and loses the half', async ({ page, context }) => {
  await signIn(context, []);
  const { exportReads } = await answerApi(page, 'there');
  // The export with no layout to read it under: a link cut short, or put together by hand.
  await page.goto('/create-video?layout=export-1&model=seedance-2-5', COLD_PAGE);
  await expect(page.getByText('That layout link is incomplete. Open the clip from Layout Studio again.', { exact: true })).toBeVisible(COLD_PAGE);
  await expect(page).toHaveURL(/\/create-video\?model=seedance-2-5$/);
  await expect(clips(page)).toHaveCount(0);
  expect(exportReads).toEqual([]);
  // The page is the creator all the same, on the model the link named.
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5');
});

test('a visitor opening a hand-off is sent to sign in, and back to it', async ({ page }) => {
  await page.goto(HAND_OFF, COLD_PAGE);
  await expect(page).toHaveURL(/\/login\?returnUrl=/, COLD_PAGE);
  const returnUrl = new URL(page.url()).searchParams.get('returnUrl');
  expect(returnUrl).toContain('layout=export-1');
  expect(returnUrl).toContain('layoutOf=layout-1');
});

// Inferred by the review of the whole feature (2026-12-24) and never seen: the hand-off is taken
// out of the address once it is read, by a write the router is not told of. Whether the page a
// Back returns to still carries it, and reads the export again, is what this asks.
test('a hand-off that was taken is not taken again by Back to the creator', async ({ page, context }) => {
  const clipFetches: string[] = [];
  await signIn(context, clipFetches);
  const { exportReads } = await answerApi(page, 'there');
  await page.goto(HAND_OFF, COLD_PAGE);
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1, COLD_PAGE);
  await expect(page).toHaveURL(/\/create-video\?model=seedance-2-5&aspectRatio=16%3A9$/);
  expect(exportReads).toHaveLength(1);

  // The clip is the browser's saved one before the page is left.
  await clipIsSaved(page);

  // Away to another page of the app by a link, and Back.
  await page.request.get('/templates', { timeout: 0 });
  await page.locator('a[href="/templates"]').first().click();
  await expect(page).toHaveURL(/\/templates$/, COLD_PAGE);
  await page.goBack();
  await expect(page).toHaveURL(/\/create-video\?model=seedance-2-5&aspectRatio=16%3A9$/, COLD_PAGE);
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5', COLD_PAGE);
  await expect(promptBox(page)).toBeVisible();
  // Past the moment a hand-off is taken, had the page taken one: its saved files are back.
  await pageHasSettled(page);
  expect(exportReads).toHaveLength(1);
  expect(clipFetches).toHaveLength(1);
  // The clip the page holds is the one it saved, once.
  expect(await clipOrder(page)).toEqual(['Layout clip*']);
  await expect(page.getByText('Getting your layout clip…', { exact: true })).toHaveCount(0);

  // And Forward, then Back once more: the same.
  await page.goForward();
  await expect(page).toHaveURL(/\/templates$/, COLD_PAGE);
  await page.goBack();
  await expect(promptBox(page)).toBeVisible(COLD_PAGE);
  await pageHasSettled(page);
  expect(exportReads).toHaveLength(1);
  expect(await clipOrder(page)).toEqual(['Layout clip*']);
});

// The review of that fix (2026-12-24): a clip that was handed over to a model that takes none
// waits, and is marked as the layout when the creator picks a model that follows one. What says
// it waits was the page's own memory, which Back draws afresh; taken again by Back it used to be
// found again, and once Back took nothing the clip was an ordinary one for good.
test('a handed-over clip that waits for a model that follows one still waits after Back to the creator', async ({ page, context }) => {
  const clipFetches: string[] = [];
  await signIn(context, clipFetches);
  const { exportReads } = await answerApi(page, 'there');
  await page.goto('/create-video?layout=export-1&layoutOf=layout-1&model=kling-3.0-video&aspectRatio=16%3A9', COLD_PAGE);
  const waits = page.getByText(/takes no reference clip\. Pick a model that does to use your layout clip\.$/);
  await expect(waits).toBeVisible(COLD_PAGE);
  await expect(page).toHaveURL(/\/create-video\?model=kling-3\.0-video&aspectRatio=16%3A9$/);
  expect(exportReads).toHaveLength(1);
  // The clip is the browser's saved one before the page is left.
  await clipIsSaved(page);

  // Away to another page of the app by a link, and Back.
  await page.request.get('/templates', { timeout: 0 });
  await page.locator('a[href="/templates"]').first().click();
  await expect(page).toHaveURL(/\/templates$/, COLD_PAGE);
  await page.goBack();
  await expect(page).toHaveURL(/\/create-video\?model=kling-3\.0-video&aspectRatio=16%3A9$/, COLD_PAGE);
  await expect(promptBox(page)).toBeVisible(COLD_PAGE);
  // It still says what the clip waits for, and has read nothing again.
  await expect(waits).toBeVisible(COLD_PAGE);
  expect(exportReads).toHaveLength(1);

  // A model that follows a layout clip: the clip is marked as the layout, with the model's lines.
  await page.locator('button[aria-haspopup="listbox"]').click();
  await page.getByRole('option', { name: /Seedance 2\.5/ }).first().click();
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1, COLD_PAGE);
  expect(await clipOrder(page)).toEqual(['Layout clip*']);
  await expect.poll(() => promptBox(page).inputValue()).toContain(SEEDANCE_LINES);
});
