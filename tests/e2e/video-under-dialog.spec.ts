import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';

/**
 * A clip under an open dialog is not handed the page back (review of #1096, 2026-12-16). On the
 * remix page the viewer's result plays; "View original" opens the original creation in a dialog,
 * whose clip pauses the result's. Once the viewer paused the original's clip, the hand-back
 * (`useInlineMediaPlayback`) started the result again behind the dialog, with sound. The result
 * now waits until the dialog closes, and plays again then.
 *
 * Offline, as creator-publish.spec.ts runs it: the quotes, the start, the run's status, the
 * remix's source and the creation's details are answered here, with a made-up session. Both clips
 * are a VP9 WebM, which Playwright's Chromium plays (it plays no H.264), answered with ranges as
 * Storage answers them (feed-video-player.spec.ts).
 */

const COLD_PAGE = { timeout: 45_000 };
const PROMPT = 'A paper boat drifting across a sunlit pond, gentle ripples, soft morning light, slow push-in.';
const CLIP = fs.readFileSync(path.join(__dirname, 'fixtures/feed-clip-8s.webm'));
const RESULT_URL = 'https://cdn.example.test/result.webm';
const ORIGINAL_URL = 'https://cdn.example.test/original.webm';

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 180_000 });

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

async function signIn(context: BrowserContext) {
  await context.addCookies([{ name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' }]);
  const cookie = `sb-example-auth-token=base64-${base64url(JSON.stringify(session))}`;
  await context.addInitScript((value) => {
    document.cookie = `${value}; path=/; SameSite=Lax`;
  }, cookie);
  await context.route('https://example.supabase.co/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (pathname === '/auth/v1/token') return route.fulfill({ json: session });
    const single = (route.request().headers().accept ?? '').includes('vnd.pgrst.object');
    if (pathname === '/rest/v1/profiles') {
      const row = { display_name: 'E2E Creator', avatar_url: null, credits: 25 };
      return route.fulfill({ json: single ? row : [row] });
    }
    if (pathname.startsWith('/rest/v1/')) return route.fulfill(single ? { status: 406, json: {} } : { json: [] });
    return route.fulfill({ status: 404, json: {} });
  });
}

/** Answers a byte range as Storage does, so the player can seek; the whole file otherwise. */
function fulfillMedia(route: Route, body: Buffer) {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '');
  if (!range) {
    return route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Content-Length': String(body.length) },
      body,
    });
  }
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
  return route.fulfill({
    status: 206,
    headers: {
      'Content-Type': 'video/webm',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${body.length}`,
      'Content-Length': String(end - start + 1),
    },
    body: body.subarray(start, end + 1),
  });
}

type Run = { modelId?: string; catalogRevision?: string; settings?: Record<string, unknown> };

/** A remix of a video post whose run ends with a result clip, both clips served. */
async function answerRemixRun(page: Page) {
  await page.route('**/api/**', (route) => {
    const headers = { ...route.request().headers() };
    delete headers.authorization;
    return route.continue({ headers });
  });
  // Production's Seedance 2 Mini at 5 seconds.
  const quote = (run: Run) => ({
    modelId: run.modelId ?? 'unknown',
    catalogRevision: run.catalogRevision ?? 'unknown',
    normalizedSettings: run.settings ?? {},
    costCredits: 19,
  });
  await page.route('**/api/generation-models/quote', (route) => route.fulfill({ json: quote(route.request().postDataJSON() as Run) }));
  await page.route('**/api/generation-models/quotes', (route) => {
    const { quotes } = route.request().postDataJSON() as { quotes: Run[] };
    return route.fulfill({ json: { quotes: quotes.map((run) => ({ ok: true, quote: quote(run) })) } });
  });
  await page.route('**/api/generations**', (route) => (route.request().method() === 'POST'
    ? route.fulfill({
      json: {
        success: true,
        predictionId: 'pred-e2e',
        generationId: 'gen-e2e',
        status: 'processing',
        remainingCredits: 6,
        cost: 19,
        catalogRevision: 'e2e',
        modelId: 'seedance-2-mini',
      },
    })
    : route.fulfill({
      json: {
        generations: [{
          id: 'gen-e2e',
          title: 'Kung fu cats (remix)',
          prompt: PROMPT,
          model: 'seedance-2-mini',
          category: 'video',
          output_url: RESULT_URL,
        }],
      },
    })));
  await page.route('**/api/generate-video?id=**', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.fulfill({ json: { status: 'succeeded', output: RESULT_URL, timing: null } });
  });
  await page.route('https://cdn.example.test/**', (route) => fulfillMedia(route, CLIP));
  await page.route('**/api/profile', (route) => route.fulfill({
    json: { id: 'workflow-user', username: 'paper-maker', displayName: 'Paper Maker', avatarUrl: null, credits: 6 },
  }));
  await page.route('**/api/profile/follow**', (route) => route.fulfill({ json: { following: false } }));
  await page.route('**/api/remix-source?**', (route) => route.fulfill({
    json: {
      generation: { id: 'gen-cats', title: 'Kung fu cats', prompt: PROMPT, category: 'video', model: 'seedance-2-mini' },
      result: { mediaType: 'video', url: ORIGINAL_URL },
      inputs: {},
      workflowSettings: { model: 'seedance-2-mini', duration: 5, aspectRatio: '16:9', resolution: '480p', sound: false },
      restoreIssues: [],
    },
  }));
  await page.route('**/api/showcase/posts/post-cats', (route) => route.fulfill({
    json: {
      success: true,
      item: { id: 'post-cats', title: 'Kung fu cats', creator: { id: 'creator-fluffy', username: 'fluffy', name: 'Fluffy', avatar: null } },
    },
  }));
}

function isPlaying(video: Locator) {
  return video.evaluate((element: HTMLVideoElement) => !element.paused && element.readyState >= 2);
}

function isPaused(video: Locator) {
  return video.evaluate((element: HTMLVideoElement) => element.paused);
}

/** Counts the clip's starts from now on. */
async function countStarts(video: Locator) {
  await video.evaluate((element: HTMLVideoElement) => {
    const counted = element as HTMLVideoElement & { e2eStarts?: number };
    counted.e2eStarts = 0;
    element.addEventListener('play', () => { counted.e2eStarts = (counted.e2eStarts ?? 0) + 1; });
  });
  return () => video.evaluate((element: HTMLVideoElement) => (element as HTMLVideoElement & { e2eStarts?: number }).e2eStarts ?? 0);
}

test('the remix page’s result waits under “Original Creation” once its clip is paused, and plays again as it closes', async ({ page, context }) => {
  await signIn(context);
  await answerRemixRun(page);
  await page.goto('/create-video?remix=gen-cats&remixPost=post-cats', COLD_PAGE);
  // The remix fills the prompt. Only the page's script enables Generate, once the page has
  // hydrated and its own quote is in (.claude/rules/e2e.md).
  await expect(page.getByRole('textbox', { name: 'Prompt' })).toHaveValue(PROMPT, COLD_PAGE);
  const generate = page.getByRole('button', { name: 'Generate · 19 credits' });
  await expect(generate).toBeEnabled(COLD_PAGE);
  await generate.click();
  await expect(page.getByRole('region', { name: 'Result' }).getByRole('heading', { name: 'Done' })).toBeVisible({ timeout: 30_000 });

  const result = page.locator(`video[src="${RESULT_URL}"]`);
  await expect.poll(() => isPlaying(result), { timeout: 15_000, message: 'the result plays by itself' }).toBe(true);

  await page.getByRole('button', { name: 'View original' }).click();
  const dialog = page.getByRole('dialog', { name: 'Original Creation' });
  const original = dialog.locator('video');
  await expect.poll(() => isPlaying(original), { timeout: 15_000, message: 'the original plays in the dialog' }).toBe(true);
  await expect.poll(() => isPaused(result), { message: 'the original’s start pauses the result' }).toBe(true);
  await page.screenshot({ path: test.info().outputPath('original-playing.png') });

  // The viewer pauses the original's clip. The hand-back waits 300 ms; nothing starts the result
  // behind the dialog in five times that.
  const resultStarts = await countStarts(result);
  await original.evaluate((element: HTMLVideoElement) => element.pause());
  await page.waitForTimeout(1_500);
  expect(await resultStarts(), 'the result stays paused under the dialog').toBe(0);
  expect(await isPaused(result)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('original-paused.png') });

  // Closed, the dialog takes its clip with it, and the result plays again.
  await dialog.getByRole('button', { name: 'Close preview' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => isPlaying(result), { timeout: 5_000, message: 'the result plays again once the dialog is closed' }).toBe(true);
});
