import { readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test';

/**
 * The video creator's inputs as one choice, frames or references (the artboard Inputs, PR 4 of
 * the creator redesign; the owner's answers of 2026-10-29):
 * - a model that takes both shows one side at a time behind a switch;
 * - a switch that would clear something asks first, in a modal question that keeps the keys
 *   and gives the focus back to the switch, and its yes brings the start image along as a
 *   reference, or the first pictures along as the frames;
 * - "@" in the prompt is offered only while References is on;
 * - a remix's references can be replaced in place, keeping their @handles;
 * - what is picked while the saved files are still being read stays: a frame in its slot, and
 *   references beside the saved ones.
 *
 * What vitest cannot see is checked here: a moved picture's preview still draws in a real
 * browser (a revoked object URL draws nothing), the question's focus and the inert page, and
 * the layout at a phone's width.
 */

const COLD_PAGE = { timeout: 45_000 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ timeout: 180_000 });

function base64url(value: string) {
  return Buffer.from(value).toString('base64url');
}

// A 4x3 PNG, so a preview that draws has a width to show for it.
const PICTURE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAEElEQVR4nGM4UREFRww4OQB8IhM5G3IQWQAAAABJRU5ErkJggg==',
  'base64',
);
const png = (name: string) => ({ name, mimeType: 'image/png', buffer: PICTURE });
const clip = (name: string, mimeType: string, fixture: string) => (
  { name, mimeType, buffer: readFileSync(path.join(__dirname, 'fixtures', fixture)) }
);
/** A track of so many silent seconds: 8 kHz, one byte a sample. */
const wav = (name: string, seconds: number) => {
  const samples = 8000 * seconds;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + samples, 4);
  header.write('WAVEfmt ', 8);
  [[16, 16], [24, 8000], [28, 8000], [40, samples]].forEach(([at, value]) => header.writeUInt32LE(value, at));
  [[20, 1], [22, 1], [32, 1], [34, 8]].forEach(([at, value]) => header.writeUInt16LE(value, at));
  header.write('data', 36);
  return { name, mimeType: 'audio/wav', buffer: Buffer.concat([header, Buffer.alloc(samples, 128)]) };
};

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

/** Signs the browser in with a made-up session (a remix reads its source with the session's token). */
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
    // The restored previews of a remix.
    if (pathname.startsWith('/storage/v1/object/sign/')) return route.fulfill({ contentType: 'image/png', body: PICTURE });
    if (pathname === '/rest/v1/profiles') {
      const row = { display_name: 'E2E Creator', avatar_url: null, credits: 25 };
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

/** Requests left to the dev server go without the made-up session's token, which its proxy refuses. */
async function answerApi(page: Page) {
  await page.route('**/api/**', (route) => {
    const headers = { ...route.request().headers() };
    delete headers.authorization;
    return route.continue({ headers });
  });
}

async function openCreator(page: Page, query: string) {
  // The creator's own first request: the server's HTML draws the inputs before the page's script
  // has run, and a file given to them then is lost. Noted from before the page is asked for, and
  // waited for after it: a slow compile spends the first wait's time, never this one's.
  let mounted = false;
  const note = (request: Request) => {
    if (request.isNavigationRequest()) mounted = false;
    else if (request.url().includes('/api/generations/active?tool=video')) mounted = true;
  };
  page.on('request', note);
  await page.goto(`/create-video?${query}`, COLD_PAGE);
  await expect(page.getByRole('group', { name: 'Inputs' })).toBeVisible(COLD_PAGE);
  await expect.poll(() => mounted, { ...COLD_PAGE, message: 'the creator asks for its active run once its script has run' }).toBe(true);
  page.off('request', note);
}

/**
 * Makes the creators' media store slow for every page loaded after this, as a busy disk does: slow to
 * open, or open and slow to answer the page's reads. Either is held until `answerMediaStore`.
 */
async function slowMediaStore(page: Page, slow: 'to open' | 'to answer') {
  await page.addInitScript((held) => {
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => { release = resolve; });
    const hold = (request: IDBRequest) => Object.defineProperty(request, 'onsuccess', {
      set(tell: (event: Event) => void) {
        request.addEventListener('success', (event) => void released.then(() => tell.call(request, event)));
      },
    });

    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function openHeld(...args: [name: string, version?: number]) {
      const request = open.apply(this, args);
      if (held === 'to open' && args[0] === 'magicbooklet-persisted-media') hold(request);
      return request;
    };

    let asked = 0;
    let reading = 0;
    const brought = new Set<string>();
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function getHeld(key: IDBValidKey | IDBKeyRange) {
      const request = get.call(this, key);
      const [form, saved] = String(key).split(':');
      if (form !== 'create-video') return request;
      asked += 1;
      reading += 1;
      request.addEventListener('success', () => {
        reading -= 1;
        if (request.result) brought.add(saved);
      });
      if (held === 'to answer') hold(request);
      return request;
    };

    const frame = () => new Promise<void>((resolve) => { requestAnimationFrame(() => setTimeout(resolve, 0)); });
    Object.assign(window, {
      answerMediaStore: async () => {
        release();
        for (let turn = 0; turn < 300 && (asked === 0 || reading > 0); turn += 1) await frame();
        await frame();
        await frame();
        return [...brought].sort();
      },
    });
  }, slow);
}

/**
 * Lets the slow store answer, and says which saved files the page's reads brought it, once they are
 * all in and the page has had two frames to draw them.
 */
function answerMediaStore(page: Page) {
  return page.evaluate(() => (window as unknown as { answerMediaStore: () => Promise<string[]> }).answerMediaStore());
}

/** What the store holds of the creator: the files in each list of references, by name, and the draft's model and prompt. */
function savedForm(page: Page) {
  return page.evaluate(() => new Promise<{ references: Record<string, string[]>; model: string; prompt: string }>((resolve, reject) => {
    const open = indexedDB.open('magicbooklet-persisted-media');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const saved = { references: {} as Record<string, string[]>, model: '', prompt: '' };
      const cursor = open.result.transaction('keyvaluepairs', 'readonly').objectStore('keyvaluepairs').openCursor();
      cursor.onerror = () => reject(cursor.error);
      cursor.onsuccess = () => {
        const at = cursor.result;
        if (!at) {
          open.result.close();
          resolve(saved);
          return;
        }
        const [form, list] = String(at.key).split(':');
        if (form === 'creator-draft') Object.assign(saved, { model: at.value.draft.modelId, prompt: at.value.draft.prompt });
        else if (Array.isArray(at.value) && at.value.length > 0) saved.references[list] = at.value.map((item: { file?: File }) => item.file?.name ?? '');
        at.continue();
      };
    };
  }));
}

/** The files each list of references holds in the store, by name. */
const savedReferences = async (page: Page) => (await savedForm(page)).references;

function inputs(page: Page) {
  return page.getByRole('group', { name: 'Inputs' });
}

/** Whether an image on the page has drawn: a revoked object URL leaves it with no width. */
async function drawn(page: Page, alt: string) {
  return page.getByAltText(alt, { exact: true }).evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0);
}

test('a switch that would clear the start image asks first, keeps the keys, and gives the focus back', async ({ page, context }) => {
  await signIn(context);
  await answerApi(page);
  await openCreator(page, 'model=seedance-2-5');

  await expect(inputs(page).getByRole('radio', { name: 'Frames' })).toBeChecked();
  await page.locator('#video-start-frame-input').setInputFiles(png('start.png'));
  await expect(page.getByAltText('Start image', { exact: true })).toBeVisible();
  await expect.poll(() => drawn(page, 'Start image')).toBe(true);

  // From the keyboard: Tab to the switch, an arrow to References.
  await inputs(page).getByRole('radio', { name: 'Frames' }).focus();
  await page.keyboard.press('ArrowRight');

  const dialog = page.getByRole('alertdialog', { name: 'Switch to references?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Seedance 2.5 takes frames or references, not both. Your start image can come with you as a reference.');
  await expect(dialog.getByRole('button', { name: 'Keep frames' })).toBeFocused();
  // Tab stays in the question.
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Move start.png to references' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Keep frames' })).toBeFocused();
  // The page beneath takes no press.
  expect(await page.evaluate(() => (document.querySelector('main')?.closest('[inert]') ?? null) !== null)).toBe(true);

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(inputs(page).getByRole('radio', { name: 'Frames' })).toBeChecked();
  await expect(inputs(page).getByRole('radio', { name: 'Frames' })).toBeFocused();
  await expect(page.getByAltText('Start image', { exact: true })).toBeVisible();

  // Asked again and answered yes, the start image comes along as a reference and still draws.
  await inputs(page).getByText('References', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Move start.png to references' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(inputs(page).getByRole('radio', { name: 'References' })).toBeChecked();
  await expect(inputs(page).getByRole('radio', { name: 'References' })).toBeFocused();
  await expect(inputs(page).getByRole('button', { name: 'Insert @element_1' })).toBeVisible();
  await expect.poll(() => drawn(page, 'Element 1')).toBe(true);
  await expect(page.locator('#video-start-frame-input')).toHaveCount(0);
  await expect(inputs(page)).toContainText('Type @ in the prompt, or tap a handle, to use a reference.');
  // The pictures' count is on their add box, not in that line.
  await expect(inputs(page).getByRole('button', { name: 'Add images, 1 of 30' })).toBeVisible();
});

test('going back to frames asks the mirror question and brings the first pictures along; "@" waits for References', async ({ page, context }) => {
  await signIn(context);
  await answerApi(page);
  await openCreator(page, 'model=seedance-2-5');

  // Under Frames, "@" in the prompt offers nothing.
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  const mentionMenu = page.locator('[data-mention-menu]');
  await prompt.fill('A harbour at dusk with @');
  await expect(mentionMenu).toHaveCount(0);

  await inputs(page).getByText('References', { exact: true }).click();
  await expect(inputs(page).getByRole('radio', { name: 'References' })).toBeChecked();
  await prompt.fill('A harbour at dusk with @h');
  await expect(mentionMenu).toBeVisible();
  await expect(mentionMenu).toContainText('No references match “@h”.');
  await prompt.fill('A harbour at dusk.');

  await inputs(page).locator('input[type="file"][accept="image/*"][multiple]').setInputFiles([png('hero.png'), png('prop.png'), png('extra.png')]);
  await expect(inputs(page).getByPlaceholder('Rename element')).toHaveCount(3);

  await inputs(page).getByText('Frames', { exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Switch to frames?' });
  await expect(dialog).toContainText('@element_1 and @element_2 can come with you as the start and end images. The other reference is cleared.');
  await dialog.getByRole('button', { name: 'Move both to frames' }).click();

  await expect(inputs(page).getByRole('radio', { name: 'Frames' })).toBeChecked();
  await expect(inputs(page).getByPlaceholder('Rename element')).toHaveCount(0);
  await expect.poll(() => drawn(page, 'Start image')).toBe(true);
  await expect.poll(() => drawn(page, 'End image')).toBe(true);
  await expect(inputs(page)).toContainText('Seedance 2.5 starts from the first image and ends on the last one you set.');
});

// HappyWan reads a clip and a track by name as it reads a picture, but only pictures had an @handle, so a
// prompt that named a clip was refused (owner, 2026-12-28: "why am i not able to use @handles for video refs ?").
test('a clip and a track have @handles, offered after "@", inserted from their tiles and renamed on them', async ({ page, context }) => {
  await signIn(context);
  await answerApi(page);
  await openCreator(page, 'model=happywan');
  await inputs(page).getByText('References', { exact: true }).click();
  await inputs(page).locator('input[type="file"][accept="image/*"][multiple]').setInputFiles(png('hero.png'));
  await inputs(page).locator('input[type="file"][accept="video/*"][multiple]').setInputFiles(clip('dance.mp4', 'video/mp4', 'clip-5s.mp4'));
  await inputs(page).locator('input[type="file"][accept="audio/*"][multiple]').setInputFiles(wav('beat.wav', 4));
  for (const handle of ['@element_1', '@video_reference_1', '@audio_reference_1']) {
    await expect(inputs(page).getByRole('button', { name: `Insert ${handle}` })).toBeVisible();
  }

  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  const options = page.locator('[data-mention-menu]').getByRole('option');
  await prompt.fill('Redraw @');
  await expect(options).toHaveCount(3);
  await options.filter({ hasText: '@video_reference_1' }).click();
  await expect(prompt).toHaveValue(/^Redraw @video_reference_1\b/);

  // Renamed on its tile, a clip is named in the prompt by its new handle.
  const clipName = inputs(page).getByRole('textbox', { name: 'Name of Video reference 1' });
  await clipName.fill('Street dance');
  await clipName.press('Enter');
  await expect(prompt).toHaveValue(/^Redraw @street_dance\b/);

  await prompt.fill('Redraw @street_dance as anime, cut to ');
  await inputs(page).getByRole('button', { name: 'Insert @audio_reference_1' }).click();
  await inputs(page).getByRole('button', { name: 'Insert @element_1' }).click();
  await expect(prompt).toHaveValue('Redraw @street_dance as anime, cut to @audio_reference_1 @element_1');
  await expect(page.getByText(/Unknown element mention/)).toHaveCount(0);
});

test('a remix’s reference is replaced in place, keeping its @handle', async ({ page, context }) => {
  const kept = (place: string) => `generation_inputs/owner-1/gen-1/${place}-reference_image.png`;
  const bundle = {
    generation: { id: 'gen-1', title: 'Harbour', prompt: '@lead walks past @prop at dusk', category: 'video', model: 'seedance-2-mini' },
    result: { mediaType: 'video', url: null },
    inputs: {
      video: {
        referenceMode: 'elements',
        startFrame: null,
        endFrame: null,
        elements: [
          { id: 'remix-00', displayName: 'Hero shot', handle: '@lead', url: `https://example.supabase.co/storage/v1/object/sign/${kept('00')}?token=t`, storagePath: kept('00'), sourceGenerationId: 'gen-1' },
          { id: 'remix-01', displayName: 'Umbrella', handle: '@prop', url: `https://example.supabase.co/storage/v1/object/sign/${kept('01')}?token=t`, storagePath: kept('01'), sourceGenerationId: 'gen-1' },
        ],
        referenceVideos: [],
        referenceAudios: [],
      },
    },
    workflowSettings: { model: 'seedance-2-mini', referenceMode: 'elements', duration: 5, aspectRatio: '16:9' },
    restoreIssues: [],
  };
  await signIn(context);
  await answerApi(page);
  await page.route('**/api/remix-source*', (route) => route.fulfill({ json: bundle }));
  await page.goto('/create-video?remix=gen-1&remixPost=post-1', COLD_PAGE);

  await expect(inputs(page).getByRole('radio', { name: 'References' })).toBeChecked(COLD_PAGE);
  await expect(inputs(page)).toContainText('Replace the photos to make it yours. Each keeps its @handle, so the prompt still works.');
  await expect(inputs(page).getByRole('button', { name: 'Add images, 2 of 5' })).toBeVisible();
  const original = await page.getByAltText('Hero shot', { exact: true }).getAttribute('src');

  const chooser = page.waitForEvent('filechooser');
  await inputs(page).getByRole('button', { name: 'Replace @lead with your own photo' }).click();
  await (await chooser).setFiles(png('mine.png'));

  await expect(page.getByAltText('Hero shot', { exact: true })).not.toHaveAttribute('src', original ?? '');
  await expect.poll(() => drawn(page, 'Hero shot')).toBe(true);
  await expect(inputs(page).getByRole('button', { name: 'Insert @lead' })).toBeVisible();
  await expect(inputs(page).getByRole('button', { name: 'Replace @lead with your own photo' })).toBeFocused();
  await expect(page.getByRole('textbox', { name: 'Prompt' })).toHaveValue('@lead walks past @prop at dusk');
});

// A double-click on the switch: its first click brings the question up under the pointer, and the
// second landed on the question's backdrop, which took it for a press of its own and answered
// "keep" as the question came. On a phone the sheet leaves the backdrop where the switch was.
test('a double-click on the switch leaves its question up', async ({ page, context }) => {
  await page.setViewportSize(PHONE);
  await signIn(context);
  await answerApi(page);
  await openCreator(page, 'model=seedance-2-5');
  await page.locator('#video-start-frame-input').setInputFiles(png('start.png'));
  await expect(page.getByAltText('Start image', { exact: true })).toBeVisible();

  await inputs(page).getByRole('radio', { name: 'References' }).dblclick();

  const dialog = page.getByRole('alertdialog', { name: 'Switch to references?' });
  await expect(dialog).toBeVisible();
  // The page beneath is hidden from the accessibility tree while the question is up.
  await expect(page.getByRole('radio', { name: 'Frames', includeHidden: true })).toBeChecked();
  await dialog.getByRole('button', { name: 'Keep frames' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByAltText('Start image', { exact: true })).toBeVisible();
});

// The creator reads its saved files back as it opens. Where the browser is slow to open their store,
// a picture picked meanwhile is saved first and comes back with them: drawn again under a new
// address, it took down the question asked about it, between the double-click's two clicks or a
// moment after them (the test above, on CI, 2026-12-22).
test('a start image picked while the saved files are still being read keeps its place, and its question stays up', async ({ page, context }) => {
  await page.setViewportSize(PHONE);
  await signIn(context);
  await answerApi(page);
  await slowMediaStore(page, 'to open');
  await openCreator(page, 'model=seedance-2-5');
  await page.locator('#video-start-frame-input').setInputFiles(png('start.png'));
  const startImage = page.getByAltText('Start image', { exact: true });
  await expect(startImage).toBeVisible();
  const preview = await startImage.getAttribute('src');

  await inputs(page).getByRole('radio', { name: 'References' }).dblclick();
  const dialog = page.getByRole('alertdialog', { name: 'Switch to references?' });
  await expect(dialog).toBeVisible();

  expect(await answerMediaStore(page), 'the saved files brought the picture just picked back').toContain('start-image');

  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep frames' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await startImage.getAttribute('src')).toBe(preview);
  expect(await drawn(page, 'Start image')).toBe(true);
});

// References picked then join the saved ones. Each kind is one list in the store, written whole at
// every pick, so the saved ones went for good until 2026-12-22, and the order did not matter: a store
// slow to open took the pick's list before it answered the reads, and one slow to answer gave the
// page the older list, which took the pick's place there.
for (const slow of ['to open', 'to answer'] as const) {
  test(`references picked while the saved ones are still being read join them, in a store slow ${slow}`, async ({ page, context }) => {
    await signIn(context);
    await answerApi(page);
    const add = async (picture: ReturnType<typeof png>, video: ReturnType<typeof clip>, track: ReturnType<typeof wav>) => {
      await inputs(page).getByText('References', { exact: true }).click();
      await inputs(page).locator('input[type="file"][accept="image/*"][multiple]').setInputFiles(picture);
      await inputs(page).locator('input[type="file"][accept="video/*"][multiple]').setInputFiles(video);
      await inputs(page).locator('input[type="file"][accept="audio/*"][multiple]').setInputFiles(track);
    };
    const pictures = inputs(page).getByAltText('Element 1', { exact: true });
    const lengths = inputs(page).getByText(/^\d\.\ds clip$/);
    const tracks = inputs(page).getByRole('button', { name: /^Remove Audio reference/ });
    const both = { elements: ['saved.png', 'picked.png'], 'reference-videos': ['saved.mp4', 'picked.mov'], 'reference-audios': ['saved.wav', 'picked.wav'] };

    await openCreator(page, 'model=seedance-2-5');
    await add(png('saved.png'), clip('saved.mp4', 'video/mp4', 'clip-5s.mp4'), wav('saved.wav', 3));
    await expect.poll(() => savedReferences(page)).toEqual({
      elements: ['saved.png'], 'reference-videos': ['saved.mp4'], 'reference-audios': ['saved.wav'],
    });

    await slowMediaStore(page, slow);
    await openCreator(page, 'model=seedance-2-5');
    await add(png('picked.png'), clip('picked.mov', 'video/quicktime', 'clip-2s.mov'), wav('picked.wav', 4));
    await expect(pictures).toHaveCount(1);
    await expect(lengths).toHaveText(['2.0s clip']);
    await expect(tracks).toHaveCount(1);

    expect(await answerMediaStore(page)).toEqual(expect.arrayContaining(['elements', 'reference-videos', 'reference-audios']));

    await expect(pictures).toHaveCount(2);
    await expect(lengths).toHaveText(['5.0s clip', '2.0s clip']);
    await expect(tracks).toHaveCount(2);
    await expect.poll(() => savedReferences(page)).toEqual(both);

    // The next visit has them all, and their files draw.
    await openCreator(page, 'model=seedance-2-5');
    await answerMediaStore(page);
    await expect(pictures).toHaveCount(2);
    await expect(lengths).toHaveText(['5.0s clip', '2.0s clip']);
    await expect(tracks).toHaveCount(2);
    await expect.poll(() => pictures.evaluateAll((images: HTMLImageElement[]) => images.every((image) => image.complete && image.naturalWidth > 0))).toBe(true);
    expect(await savedReferences(page)).toEqual(both);
  });
}

// Kling 3.0's clips are a list of their own, its named video elements.
for (const slow of ['to open', 'to answer'] as const) {
  test(`Kling 3.0’s clips picked while the saved ones are still being read join them, in a store slow ${slow}`, async ({ page, context }) => {
    await signIn(context);
    await answerApi(page);
    const elements = page.getByRole('group', { name: 'Kling video elements' });
    const clips = elements.locator('input[type="file"][multiple]');
    const lengths = elements.getByText(/^\d\.\ds clip/);
    const handles = elements.getByText(/^@video_element_/);
    await openCreator(page, 'model=kling-3.0-video');
    await clips.setInputFiles(clip('saved.mp4', 'video/mp4', 'clip-5s.mp4'));
    await expect.poll(() => savedReferences(page)).toEqual({ 'kling-video-elements': ['saved.mp4'] });

    await slowMediaStore(page, slow);
    await openCreator(page, 'model=kling-3.0-video');
    await clips.setInputFiles(clip('picked.mov', 'video/quicktime', 'clip-2s.mov'));
    await expect(lengths).toHaveText([/^2\.0s clip/]);
    expect(await answerMediaStore(page)).toContain('kling-video-elements');

    await expect(lengths).toHaveText([/^5\.0s clip/, /^2\.0s clip/]);
    await expect(handles).toHaveText(['@video_element_1', '@video_element_1_2']);
    await expect.poll(() => savedReferences(page)).toEqual({ 'kling-video-elements': ['saved.mp4', 'picked.mov'] });
  });
}

// A visit with no model in its link opens on the page's own, and the saved draft's comes with its text,
// which the store gives after the files: how many of them fit is that model's to say. Veo 3.1 takes three
// pictures, and the page's own model more. (Told with clips until 2026-12-30, while that model took them.)
test('where the saved draft’s model takes no more, the saved pictures stand past its limit, not the one just picked', async ({ page, context }) => {
  await signIn(context);
  await answerApi(page);
  const pictures = inputs(page).locator('input[type="file"][accept="image/*"][multiple]');
  const names = inputs(page).getByPlaceholder('Rename element');
  const prompt = page.getByRole('textbox', { name: 'Prompt' });
  const saved = ['saved-1.png', 'saved-2.png', 'saved-3.png'];
  await openCreator(page, 'model=veo-3.1');
  await inputs(page).getByText('References', { exact: true }).click();
  await pictures.setInputFiles(saved.map((name) => png(name)));
  await prompt.fill('A pier at dusk');
  await expect.poll(() => savedForm(page), COLD_PAGE).toEqual({
    references: { elements: saved }, model: 'veo-3.1', prompt: 'A pier at dusk',
  });

  await slowMediaStore(page, 'to open');
  await openCreator(page, '');
  await inputs(page).getByText('References', { exact: true }).click();
  await pictures.setInputFiles(png('picked.png'));
  await expect(names).toHaveCount(1);
  await expect(prompt).toHaveValue('');
  expect(await answerMediaStore(page)).toContain('elements');

  await expect(prompt).toHaveValue('A pier at dusk');
  await expect(names).toHaveCount(4);
  await expect(page.getByText('This model supports 3 reference images. Your references are preserved; remove extras or choose another model.')).toBeVisible();
  // The saved ones fill the room the pick leaves (`creator-saved-references.ts`), and the last goes past it.
  await expect.poll(() => savedReferences(page)).toEqual({ elements: ['saved-1.png', 'saved-2.png', 'picked.png', 'saved-3.png'] });
});

test('on a phone the switch fits its card and the question is a sheet along the bottom', async ({ page, context }) => {
  await page.setViewportSize(PHONE);
  await signIn(context);
  await answerApi(page);
  await openCreator(page, 'model=seedance-2-5');

  const switcher = inputs(page).getByRole('radiogroup', { name: 'Start from frames or references' });
  await expect(switcher).toBeVisible();
  const box = await switcher.boundingBox();
  const card = await inputs(page).boundingBox();
  expect(box && card && box.x + box.width <= card.x + card.width + 1).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);

  await page.locator('#video-start-frame-input').setInputFiles(png('start.png'));
  await expect(page.getByAltText('Start image', { exact: true })).toBeVisible();
  await inputs(page).getByText('References', { exact: true }).click();

  const dialog = page.getByRole('alertdialog', { name: 'Switch to references?' });
  await expect(dialog).toBeVisible();
  // Measured once its slide up has ended: a sheet the window's width, on the bottom edge.
  await expect.poll(async () => {
    const sheet = await dialog.boundingBox();
    return sheet ? [Math.round(sheet.y + sheet.height), Math.round(sheet.width)] : null;
  }).toEqual([PHONE.height, PHONE.width]);
  await dialog.getByRole('button', { name: 'Keep frames' }).click();
  await expect(dialog).toHaveCount(0);
});
