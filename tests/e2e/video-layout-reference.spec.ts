import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type BrowserContext, type Page } from '@playwright/test';

/**
 * A reference video marked as the run's layout on the video creator (2026-12-20;
 * ugc-mobile/lib/layout-reference, src/lib/creator-layout-reference.ts).
 *
 * The rules are unit-tested. What only a browser shows: the clip moving first in the strip, the
 * lines landing in the prompt box in the model's grammar and following a model picked from the
 * list, the length the settings read, the mark coming back after a reload from the browser's own
 * saved clip, and the run's inputs going out with the layout first.
 */

const COLD_PAGE = { timeout: 45_000 };
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, 'fixtures', name));
// ffmpeg's test pattern: 5 s as an MP4, 2 s in a QuickTime container. Chrome reads both lengths.
const CLIP_5S = { name: 'clip-5s.mp4', mimeType: 'video/mp4', buffer: fixture('clip-5s.mp4') };
const CLIP_2S = { name: 'clip-2s.mov', mimeType: 'video/quicktime', buffer: fixture('clip-2s.mov') };

const WORDS = 'A courier runs through a night market, rain on neon signs.';
const SEEDANCE_LINES = 'Video 1 is the layout reference: a plain grey 3D blocking of this shot. Follow its camera path, framing, positions and timing. Take no colour, material or lighting from it.';
const WAN_LINES = 'Video1 is the layout reference: a plain grey 3D blocking of this shot. Follow its camera path, framing, positions and timing. Take no colour, material or lighting from it.';

type Run = { kind?: string; modelId?: string; catalogRevision?: string; settings?: Record<string, unknown>; inputMetadata?: { slots?: Record<string, { durationsSeconds?: number[] }> } };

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

/** Signs the browser in with a made-up session, as the creator specs that start a run do. */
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
    // A staged clip's put, to the signed link the sign step gave.
    if (pathname.startsWith('/storage/v1/object/upload/sign/')) return route.fulfill({ json: { Key: 'uploads/ok' } });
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

/**
 * Answers the page's API, since offline nothing is priced, staged or started: both quote routes at
 * a credit a second, a clip's sign, finalize and read link, and the start. Every run the page asked
 * a price for and every start it sent is kept. Anything else goes on to the dev server without the
 * made-up session's token.
 */
async function answerApi(page: Page) {
  const quoted: Run[] = [];
  const started: Array<Record<string, unknown>> = [];
  const quote = (run: Run) => ({
    modelId: run.modelId ?? 'unknown',
    catalogRevision: run.catalogRevision ?? 'unknown',
    normalizedSettings: run.settings ?? {},
    costCredits: Number(run.settings?.duration ?? 5),
  });
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === '/api/generation-models/quote') {
      const run = request.postDataJSON() as Run;
      quoted.push(run);
      return route.fulfill({ json: quote(run) });
    }
    if (pathname === '/api/generation-models/quotes') {
      const { quotes } = request.postDataJSON() as { quotes: Run[] };
      return route.fulfill({ json: { quotes: quotes.map((run) => ({ ok: true, quote: quote(run) })) } });
    }
    if (pathname === '/api/uploads/media/sign') {
      const name = (request.postDataJSON() as { fileName: string }).fileName;
      return route.fulfill({
        json: {
          success: true,
          uploadId: `upload-${name}`,
          bucket: 'uploads',
          path: `workflow-user/${name}`,
          storagePath: `workflow-user/${name}`,
          token: 't',
          signedUploadUrl: `https://example.supabase.co/storage/v1/object/upload/sign/uploads/workflow-user/${name}?token=t`,
          expiresInSeconds: 600,
        },
      });
    }
    if (pathname === '/api/uploads/finalize') {
      const name = (request.postDataJSON() as { uploadId: string }).uploadId.replace(/^upload-/, '');
      return route.fulfill({ json: { bucket: 'uploads', path: `workflow-user/${name}`, storagePath: `workflow-user/${name}`, contentType: 'video/mp4', sizeBytes: 100 } });
    }
    if (pathname === '/api/uploads/media/read-url') {
      const storagePath = (request.postDataJSON() as { storagePath: string }).storagePath;
      return route.fulfill({ json: { success: true, signedUrl: `https://example.supabase.co/storage/v1/object/sign/uploads/${storagePath}?token=read`, expiresInSeconds: 600 } });
    }
    if (pathname === '/api/generations' && request.method() === 'POST') {
      started.push(request.postDataJSON() as Record<string, unknown>);
      return route.fulfill({
        json: { success: true, predictionId: 'pred-layout', generationId: 'gen-layout', status: 'processing', remainingCredits: 496, cost: 4, catalogRevision: 'e2e', modelId: 'seedance-2-5' },
      });
    }
    if (pathname === '/api/generate-video') return route.fulfill({ json: { status: 'processing', timing: null } });
    const headers = { ...request.headers() };
    delete headers.authorization;
    return route.continue({ headers });
  });
  return { quoted, started };
}

const promptBox = (page: Page) => page.getByRole('textbox', { name: 'Prompt' });
const clips = (page: Page) => page.getByRole('list', { name: 'Reference videos' });
const settingsChip = (page: Page) => page.getByRole('button', { name: /^Generation settings: / });
/** The clips' names in the strip's order, each read from the field that renames it, the marked one starred. */
const clipOrder = (page: Page) => clips(page).getByRole('listitem').evaluateAll((tiles) => tiles.map((tile) => (
  `${tile.querySelector<HTMLInputElement>('input[type="text"]')?.value ?? ''}${tile.hasAttribute('data-layout-clip') ? '*' : ''}`
)));

/**
 * Seedance 2.5 with a prompt and two reference clips: 5 s, then 2 s. The page's first price
 * question is the sign its script runs (.claude/rules/e2e.md), so nothing is pressed before it.
 */
async function openWithTwoClips(page: Page, quoted: readonly Run[]) {
  await page.goto('/create-video?model=seedance-2-5', COLD_PAGE);
  await promptBox(page).fill(WORDS);
  await expect.poll(() => quoted.length, { ...COLD_PAGE, message: 'the page asks for its quote once its script runs' }).toBeGreaterThan(0);
  await page.getByRole('group', { name: 'Inputs' }).getByText('References', { exact: true }).click();
  await expect(page.getByRole('button', { name: /^Add video, 0 of \d+$/ })).toBeVisible();
  const picker = page.locator('input[type="file"][accept="video/*"][multiple]');
  await picker.setInputFiles(CLIP_5S);
  await expect(clips(page).getByText('5.0s clip', { exact: true })).toBeVisible();
  await picker.setInputFiles(CLIP_2S);
  await expect(clips(page).getByText('2.0s clip', { exact: true })).toBeVisible();
  expect(await clipOrder(page)).toEqual(['Video reference 1', 'Video reference 2']);
}

async function pickModel(page: Page, name: RegExp) {
  await page.locator('button[aria-haspopup="listbox"]').click();
  await page.getByRole('option', { name }).first().click();
}

test('marking a clip as the layout puts it first, writes the model’s lines and sets the length, and unmarking takes them back', async ({ page, context }) => {
  await signIn(context);
  const { quoted } = await answerApi(page);
  await openWithTwoClips(page, quoted);
  await expect(settingsChip(page)).toHaveAccessibleName(/ · 5s/);
  // What a layout is can be read before any clip is marked, and nothing is said of one yet.
  await expect(page.getByText('What is a layout clip?', { exact: true })).toBeVisible();
  await expect(page.getByText(/follows a layout clip/)).toHaveCount(0);

  await page.getByRole('button', { name: 'Use as layout: Video reference 2', exact: true }).click();

  // The 2 s clip is first, where the model reads "Video 1", and the only one marked.
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 2*', 'Video reference 1']);
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Unmark layout: Video reference 2', exact: true })).toHaveText('Unmark layout');
  await expect(page.getByRole('button', { name: 'Use as layout: Video reference 1', exact: true })).toBeVisible();
  // The lines stand over the creator's words, which are as typed.
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);
  // The run takes the clip's length: 2 s is under Seedance 2.5's shortest run.
  await expect(settingsChip(page)).toHaveAccessibleName(/ · 4s/);
  await expect(page.getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.', { exact: true })).toBeVisible();
  await expect(page.getByText('Duration set to 4s: the clip is 2.0s and Seedance 2.5’s shortest run is 4s.', { exact: true })).toBeVisible();
  // The run is priced with the layout first and at that length.
  await expect.poll(() => quoted.at(-1)?.inputMetadata?.slots?.videoReferences?.durationsSeconds ?? null).toEqual([2, 5]);
  expect(quoted.at(-1)?.settings?.duration).toBe(4);

  // The other clip takes the mark: one layout a run.
  await page.getByRole('button', { name: 'Use as layout: Video reference 1', exact: true }).click();
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 1*', 'Video reference 2']);
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);
  await expect(settingsChip(page)).toHaveAccessibleName(/ · 5s/);
  await expect(page.getByText('Duration set to 5s, the clip’s length.', { exact: true })).toBeVisible();

  // Unmarked: the clip stays where it is, and the app's lines go.
  await page.getByRole('button', { name: 'Unmark layout: Video reference 1', exact: true }).click();
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 1', 'Video reference 2']);
  await expect(promptBox(page)).toHaveValue(WORDS);
  await expect(page.getByText(/follows a layout clip/)).toHaveCount(0);
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(0);
});

test('the lines follow a model picked from the list, and lines the creator edited are left alone', async ({ page, context }) => {
  await signIn(context);
  const { quoted } = await answerApi(page);
  await openWithTwoClips(page, quoted);
  await page.getByRole('button', { name: 'Use as layout: Video reference 2', exact: true }).click();
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);

  // Wan 3.0 reads its attachments as Video1, and is not documented to follow a layout.
  await pickModel(page, /^Wan 3\.0(?! Prime)/);
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Wan 3.0');
  await expect(promptBox(page)).toHaveValue(`${WAN_LINES}\n\n${WORDS}`);
  await expect(page.getByText('Wan 3.0 may follow a layout only loosely. Seedance 2.5 is the model documented to follow one.', { exact: true })).toBeVisible();
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 2*', 'Video reference 1']);
  // The run's length still follows the clip: fitted again to the lengths this model offers,
  // with this model's line in place of Seedance 2.5's.
  await expect(page.getByText(/^Duration set to \d+s/)).toBeVisible();
  await expect(page.getByText(/Seedance 2\.5’s shortest run/)).toHaveCount(0);

  // A model with no clip slot: the clip is on standby, and the run has no first clip to name.
  await pickModel(page, /^Kling 4\.0(?! Flash)/);
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Kling 4.0');
  await expect(promptBox(page)).toHaveValue(WORDS);

  // Back on a clip model the mark is as it was left and the lines are back.
  // Not Seedance 2.5 Flash, which the same words begin and which takes no clip.
  await pickModel(page, /^Seedance 2\.5(?! Flash)/);
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Seedance 2.5');
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 2*', 'Video reference 1']);
  // And the length is the clip's again, through the model that left the clip out.
  await expect(settingsChip(page)).toHaveAccessibleName(/ · 4s/);
  await expect(page.getByText('Duration set to 4s: the clip is 2.0s and Seedance 2.5’s shortest run is 4s.', { exact: true })).toBeVisible();

  // The creator's own edit of the lines: theirs from then on, through a switch and an unmark.
  const edited = `${SEEDANCE_LINES.replace('Follow its camera path', 'Follow only its camera path')}\n\n${WORDS}`;
  await promptBox(page).fill(edited);
  await pickModel(page, /^Wan 3\.0(?! Prime)/);
  await expect(page.locator('button[aria-haspopup="listbox"]')).toContainText('Wan 3.0');
  await expect(promptBox(page)).toHaveValue(edited);
  await page.getByRole('button', { name: 'Unmark layout: Video reference 2', exact: true }).click();
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(0);
  await expect(promptBox(page)).toHaveValue(edited);
  // Marked again, nothing is written over or above them.
  await page.getByRole('button', { name: 'Use as layout: Video reference 2', exact: true }).click();
  await expect(clips(page).getByText('Layout', { exact: true })).toHaveCount(1);
  await expect(promptBox(page)).toHaveValue(edited);
});

test('removing the layout clip takes its lines out, and a reload brings the mark back', async ({ page, context }) => {
  await signIn(context);
  const { quoted } = await answerApi(page);
  await openWithTwoClips(page, quoted);
  await page.getByRole('button', { name: 'Use as layout: Video reference 2', exact: true }).click();
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 2*', 'Video reference 1']);

  // The mark is kept with the browser's saved clip and the lines in the saved prompt. The draft
  // is written half a second after the last change.
  await page.waitForTimeout(1_500);
  const before = quoted.length;
  await page.reload(COLD_PAGE);
  await expect.poll(() => quoted.length, { ...COLD_PAGE, message: 'the reloaded page asks for its quote' }).toBeGreaterThan(before);
  await expect.poll(() => clipOrder(page), COLD_PAGE).toEqual(['Video reference 2*', 'Video reference 1']);
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);
  await expect(page.getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.', { exact: true })).toBeVisible();

  // Removed, as any reference is: asked first. The lines go with the clip; the words stay.
  await page.getByRole('button', { name: 'Remove Video reference 2', exact: true }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect.poll(() => clipOrder(page)).toEqual(['Video reference 1']);
  await expect(promptBox(page)).toHaveValue(WORDS);
  await expect(page.getByText(/follows a layout clip/)).toHaveCount(0);
});

test('the run goes out with the layout clip first and the lines in its prompt', async ({ page, context }) => {
  await signIn(context);
  const { quoted, started } = await answerApi(page);
  await openWithTwoClips(page, quoted);
  await page.getByRole('button', { name: 'Use as layout: Video reference 2', exact: true }).click();
  await expect(promptBox(page)).toHaveValue(`${SEEDANCE_LINES}\n\n${WORDS}`);

  const generate = page.getByRole('button', { name: /^Generate · \d+ credits?$/ });
  await expect(generate).toBeEnabled(COLD_PAGE);
  await generate.click();

  await expect.poll(() => started.length, COLD_PAGE).toBe(1);
  const run = started[0] as { prompt?: string; settings?: { duration?: number }; inputs?: Array<{ slot?: string; label?: string; durationSeconds?: number }> };
  expect(run.prompt).toBe(`${SEEDANCE_LINES}\n\n${WORDS}`);
  expect(run.settings?.duration).toBe(4);
  const sentClips = (run.inputs ?? []).filter((input) => input.slot === 'videoReferences');
  expect(sentClips.map((input) => input.label)).toEqual(['Video reference 2', 'Video reference 1']);
  expect(sentClips.map((input) => input.durationSeconds)).toEqual([2, 5]);
  // The role is the page's alone: nothing the server is sent names it.
  expect(JSON.stringify(run.inputs)).not.toMatch(/"role"|layout/i);
});
