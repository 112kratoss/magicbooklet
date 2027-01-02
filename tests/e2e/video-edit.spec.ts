import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import ffmpegPath from 'ffmpeg-static';

import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test';

import { createVideoEditDoc } from '../../src/lib/video-edit-doc';
import { addShots, addText, trimShot, VIDEO_EDIT_CAPTION } from '../../src/lib/video-edit-ops';
import { VIDEO_EDIT_WORDS } from '../../src/lib/video-edit-words';

import { EDITOR_COLD_PAGE, editorCreationId, signInToEditor, standInForEditor, type EditorStandIn } from './support/video-edit-stand-in';

// The video editor (/create-edit). What only a real browser shows: a film drawn from two clips and
// played in step with its clock, the pictures a missing shot is filmed from, the words on the film
// while they are worked on, and an edit kept through a narrow window and a reload. The edits' routes,
// the library, the files, the prices and the start of a run or of a sound are answered here
// (video-edit-stand-in.ts), so nothing is filmed, spoken or charged.
//
// Playwright's Chromium cannot play H.264, so the library's clips are WebM. Whether it can write it is
// the machine's to say (a Mac's can, a runner's may not), so the last test takes either answer.

test.describe.configure({ timeout: 150_000 });
test.use({ viewport: { width: 1440, height: 900 } });

const clip = (name: string) => ({ from: path.join(__dirname, 'fixtures', name), type: 'video/webm' });
const FIRST = editorCreationId(1);
const SECOND = editorCreationId(2);
const PICTURE = editorCreationId(3);

let server: EditorStandIn;

test.beforeEach(async ({ context, page }) => {
  await signInToEditor(context);
  server = await standInForEditor(page, [
    { id: FIRST, category: 'video', title: 'Rooftop', prompt: 'He runs along the roof.', file: clip('feed-clip-8s.webm') },
    { id: SECOND, category: 'video', title: 'Street', file: clip('feed-clip-36s.webm') },
    { id: PICTURE, category: 'image', title: 'Red', file: { from: path.join(__dirname, 'fixtures/red.png'), type: 'image/png' } },
  ]);
});

const shots = (page: Page) => page.locator('[data-edit-shot]');
const stored = () => server.edits[0]!.doc;
/** A tab of the panel, of the shot that is chosen. */
const shotTab = (page: Page, name: string) => page.locator('[data-edit-panel="shot"]').getByRole('tab', { name, exact: true });
/** What is behind More in the bar. */
async function more(page: Page, name: string) {
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

/** An edit started from clips chosen in Studio, open and loaded. */
async function openWith(page: Page, ...ids: string[]) {
  await page.goto(`/create-edit?clips=${ids.join(',')}`);
  await expect(shots(page)).toHaveCount(ids.length, EDITOR_COLD_PAGE);
  await expect(page).toHaveURL(/\/create-edit\?id=/);
  await expect(page.locator('[data-edit-shot][data-edit-state="ready"]')).toHaveCount(ids.length, EDITOR_COLD_PAGE);
}

/** An edit of one clip used again and again, each time for as long as is said, open and loaded. `said`: words that stand on each of them for so many seconds. */
async function openFilm(page: Page, lengths: number[], said = 0) {
  let film = createVideoEditDoc('Long');
  for (const long of lengths) {
    // One at a time: all of them whole would be longer than a film may be.
    const added = addShots(film, [{ media: 'clip', source: { kind: 'creation', id: FIRST }, seconds: 8 }]);
    const cut = added.ok ? trimShot(added.doc, added.doc.shots.at(-1)!.id, { out: long }) : added;
    if (!cut.ok) throw new Error(cut.why);
    film = cut.doc;
  }
  let from = 0;
  for (const long of said ? lengths : []) {
    const worded = addText(film, from, 'Now', { ...VIDEO_EDIT_CAPTION, seconds: said });
    if (!worded.ok) throw new Error(worded.why);
    film = worded.doc;
    from += long;
  }
  const at = '2026-12-31T00:00:00.000Z';
  server.edits.push({ id: editorCreationId(900), versions: [], docVersion: 1, doc: film as unknown as EditorStandIn['edits'][number]['doc'], createdAt: at, updatedAt: at });
  await page.goto(`/create-edit?id=${editorCreationId(900)}`);
  await expect(page.locator('[data-edit-shot][data-edit-state="ready"]')).toHaveCount(lengths.length, EDITOR_COLD_PAGE);
}
/** As many shots as a film somebody made here had, most of them short. */
const LONG_FILM = [7.5, 1.2, 0.9, 2.4, 1.6, 3.1, 0.7, 1.1, 2.2, 4.5, 1.3, 0.8, 2.7, 1.9, 1, 3.6, 0.6, 1.4, 2.1, 5.2, 1.7, 2.8];

/** What stands on the film at a place, as one number a colour. */
const seen = (page: Page, across: number, down: number) => page.locator('[data-edit-film]').evaluate((canvas: HTMLCanvasElement, [x, y]) => (
  [...canvas.getContext('2d')!.getImageData(Math.floor(canvas.width * x), Math.floor(canvas.height * y), 1, 1).data.slice(0, 3)]
), [across, down] as const);

/** The same, once the clip was wound to where the film stands: the clock is there before the picture is. */
async function seenStill(page: Page, across: number, down: number): Promise<number[]> {
  await page.waitForTimeout(600);
  let last = await seen(page, across, down);
  await expect.poll(async () => {
    await page.waitForTimeout(300);
    const [before, now] = [last, await seen(page, across, down)];
    last = now;
    return now.join() === before.join();
  }).toBe(true);
  return last;
}

const clock = async (page: Page): Promise<number> => {
  const [minutes, seconds] = (await page.locator('[data-edit-clock]').innerText()).split(':').map(Number);
  return minutes * 60 + seconds;
};

test('joins the clips chosen in Studio into one film, plays it in time and keeps what is changed', async ({ page }) => {
  await openWith(page, FIRST, PICTURE);
  expect(server.edits).toHaveLength(1);
  // The film's own picture, not black: the clip was loaded and drawn.
  await expect.poll(async () => (await seen(page, 0.5, 0.5)).reduce((sum, value) => sum + value, 0)).toBeGreaterThan(30);

  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForTimeout(1_500);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const at = await clock(page);
  expect(at).toBeGreaterThan(0.6);
  expect(at).toBeLessThan(3);

  // The picture, chosen from the row, is what the film shows from there on.
  await shots(page).nth(1).click();
  await expect.poll(async () => {
    const [red, green, blue] = await seen(page, 0.5, 0.5);
    return red > 180 && green < 90 && blue < 90;
  }).toBe(true);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(shots(page)).toHaveCount(1);
  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible();
  await expect.poll(() => stored().shots.length).toBe(1);
  await page.reload();
  await expect(shots(page)).toHaveCount(1, EDITOR_COLD_PAGE);
});

test('says which clips of a link it could not open and why, and makes the edit of the rest', async ({ page }) => {
  const said = VIDEO_EDIT_WORDS.list.notOpened;
  // Another account's clips: the library, read as this one, has no row for them, as for an id nobody has.
  // On 2026-12-31 such a link left the list as it was, with a toast gone four seconds later.
  const elsewhere = [editorCreationId(40), editorCreationId(41)];
  const notice = page.locator('[data-edit-not-opened]');
  await page.goto(`/create-edit?clips=${elsewhere.join(',')}`);
  await expect(notice).toContainText(said.title(2), EDITOR_COLD_PAGE);
  await expect(notice).toContainText('They are not in this account. A clip opens only in the account that made it');
  // Said for as long as the list is open, not for a toast's few seconds.
  await page.waitForTimeout(5_000);
  await expect(notice).toBeVisible();
  expect(server.edits).toHaveLength(0);

  // One of them is this account's: the edit is made of it, and the editor names the rest and why.
  await page.goto(`/create-edit?clips=${FIRST},${elsewhere[0]},not-a-clip`);
  const toasts = page.locator('.ui-toast-viewport');
  await expect(toasts).toContainText('2 of the 3 clips were not added. Clip 2 is not in this account.', EDITOR_COLD_PAGE);
  await expect(toasts).toContainText('Part 3 of the link is not a clip.');
  await expect(page).toHaveURL(/\/create-edit\?id=/);
  await expect(shots(page)).toHaveCount(1, EDITOR_COLD_PAGE);
  expect(server.edits).toHaveLength(1);
});

/** The library's read of the clips a link names. */
const clipsRead = (url: URL) => url.pathname === '/api/generations' && url.searchParams.has('ids');
const unanswered = (route: Route) => route.abort();

test('says the library did not answer until it does, then what came of the clips', async ({ page }) => {
  const notice = page.locator('[data-edit-not-opened]');
  // A library that did not answer has not said the clips are not there: the list says so and asks again.
  await page.route(clipsRead, unanswered);
  await page.goto(`/create-edit?clips=${SECOND}`);
  await expect(page.locator('[data-edit-not-opened="unanswered"]')).toContainText('Your library did not answer', EDITOR_COLD_PAGE);
  expect(server.edits).toHaveLength(0);

  // Asked again, it answers and the edit is what is not made: nothing is said of the library any more.
  await page.unroute(clipsRead, unanswered);
  const create = (url: URL) => url.pathname === '/api/edits';
  const notMade = (route: Route) => (route.request().method() === 'POST' ? route.fulfill({ status: 503, json: { error: 'Not made.', code: 'EDIT_NOT_MADE' } }) : route.fallback());
  await page.route(create, notMade);
  await notice.getByRole('button', { name: VIDEO_EDIT_WORDS.list.notOpened.retry }).click();
  await expect(page.locator('.ui-toast-viewport')).toContainText(VIDEO_EDIT_WORDS.list.notMade);
  await expect(notice).toHaveCount(0);

  // New edit asks for the same clips, as it does after any start that failed.
  await page.unroute(create, notMade);
  await page.getByRole('button', { name: VIDEO_EDIT_WORDS.list.start }).click();
  await expect(page).toHaveURL(/\/create-edit\?id=/);
  await expect(shots(page)).toHaveCount(1, EDITOR_COLD_PAGE);
  expect(server.edits).toHaveLength(1);
});

test('offers no Try again on a list that holds as many edits as it can, as it offers no New edit', async ({ page }) => {
  const kept = { id: editorCreationId(60), title: 'Kept', docVersion: 1, summary: { shots: 0, seconds: 0, aspect: '16:9', cover: null }, createdAt: '2026-12-27T00:00:00.000Z', updatedAt: '2026-12-27T00:00:00.000Z' };
  await page.route((url) => url.pathname === '/api/edits', (route) => (route.request().method() === 'GET' ? route.fulfill({ json: { edits: [kept], limit: 1 } }) : route.fallback()));
  await page.route(clipsRead, unanswered);
  await page.goto(`/create-edit?clips=${SECOND}`);
  await expect(page.locator('[data-edit-not-opened="unanswered"]')).toBeVisible(EDITOR_COLD_PAGE);
  await expect(page.locator('[data-edit-list="ready"]')).toBeVisible();
  await expect(page.getByRole('button', { name: VIDEO_EDIT_WORDS.list.start })).toBeDisabled();
  await expect(page.locator('[data-edit-not-opened]').getByRole('button', { name: VIDEO_EDIT_WORDS.list.notOpened.retry })).toBeDisabled();
});

test('changes nothing by opening an edit, and steps through it one picture at a time', async ({ page }) => {
  await openWith(page, FIRST);
  await page.getByRole('button', { name: 'Frame rate' }).click();
  // Another rate first: the one the clip was filmed at is the film's already, and choosing it is no change.
  for (const rate of [60, 24]) {
    await page.getByRole('radio', { name: String(rate), exact: true }).click();
    await expect.poll(() => stored().rate).toBe(rate);
  }
  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible();
  const before = { saves: server.saves, docVersion: server.edits[0]!.docVersion };
  await page.reload();
  await expect(page.locator('[data-edit-shot][data-edit-state="ready"]')).toHaveCount(1, EDITOR_COLD_PAGE);
  // Longer than a change waits before it is stored. What was read from the files is not a change: two
  // windows with one edit would each store it, and refuse the other's.
  await page.waitForTimeout(2_500);
  expect({ saves: server.saves, docVersion: server.edits[0]!.docVersion }).toEqual(before);

  // At 24 a second a picture does not begin on a whole thousandth of a second, which is what a moment is held to.
  await page.getByRole('button', { name: 'Frame rate' }).click();
  await page.getByRole('radio', { name: '24', exact: true }).click();
  await page.getByRole('button', { name: VIDEO_EDIT_WORDS.stage.counted }).click();
  const counted = page.locator('[data-edit-clock]');
  await expect(counted).toHaveText('Picture 1');
  for (let picture = 2; picture <= 9; picture++) {
    await page.keyboard.press('ArrowRight');
    await expect(counted).toHaveText(`Picture ${picture}`);
  }
  // The choice that was pressed did not take the arrows for itself.
  await expect(page.getByRole('radio', { name: '24', exact: true })).toBeChecked();
});

test('adds from the library in the order chosen, each creation by its picture or its name', async ({ page }) => {
  // The first has a picture, though the site's image service cannot read it here; the second's is gone.
  server.creations.find(({ id }) => id === FIRST)!.poster = { from: path.join(__dirname, 'fixtures/red.png'), type: 'image/png' };
  server.creations.find(({ id }) => id === SECOND)!.poster = null;
  await openWith(page, FIRST);
  await page.getByRole('button', { name: 'Add clips' }).first().click();
  const window = page.getByRole('dialog');
  const tile = (id: string) => window.locator(`[data-edit-pick="${id}"]`);
  await expect.poll(() => tile(FIRST).locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth).catch(() => 0), EDITOR_COLD_PAGE).toBeGreaterThan(0);
  await expect(tile(SECOND)).toHaveText('Street');
  await tile(SECOND).click();
  await tile(FIRST).click();
  await expect(tile(SECOND)).toContainText('1');
  await expect(tile(FIRST)).toContainText('2');
  await window.getByRole('button', { name: 'Add', exact: false }).last().click();
  await expect(window).toHaveCount(0);
  await expect(shots(page)).toHaveCount(3);
  await expect.poll(() => stored().shots.map((shot) => (shot.source as { id: string }).id)).toEqual([FIRST, SECOND, FIRST]);
});

/** The one of the three choices between two shots that costs credits, once it says how many. */
const filmTheGap = (page: Page) => page.locator('[data-edit-panel="join"]').getByRole('button', { name: /^Film with AI .*12 credits$/u });

test('offers three things between two shots, and leaves the film its keys', async ({ page }) => {
  await openWith(page, FIRST, SECOND);
  await page.locator('[data-edit-seam]').first().click();
  const panel = page.locator('[data-edit-panel="join"]');
  const form = page.locator('[data-edit-film="gap"]');
  await expect(panel.getByRole('combobox', { name: 'Transition' })).toHaveValue('cut');
  await expect(panel.getByRole('button', { name: /^Add clips here/u })).toBeVisible();
  await expect(filmTheGap(page)).toBeVisible(EDITOR_COLD_PAGE);
  // Until 2026-12-31 the form that costs credits stood here at once with the hand in its words: S was a letter in it, and no Split.
  await expect(form).toHaveCount(0);
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('s');
  await expect(shots(page)).toHaveCount(3);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.keyboard.press('Space');

  // The form opens when it is asked for, and its X goes back to the three with nothing sent and nothing forgotten.
  await page.locator('[data-edit-seam]').first().click();
  await filmTheGap(page).click();
  await expect(form.getByRole('textbox')).toBeFocused();
  await page.keyboard.type('He leaps.');
  await expect(shots(page)).toHaveCount(3);
  await form.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toHaveCount(0);
  await panel.getByRole('combobox', { name: 'Transition' }).selectOption('fade');
  await expect.poll(() => (stored().shots[1]!.join as { kind: string }).kind).toBe('fade');
  await filmTheGap(page).click();
  await expect(form.getByRole('textbox')).toHaveValue('He leaps.');
  // Left open for a shot and come back to by the "+", it is the three again, and the keys are the film's.
  await shots(page).nth(2).click();
  await page.locator('[data-edit-seam]').first().click();
  await expect(filmTheGap(page)).toBeVisible();
  await expect(form).toHaveCount(0);
  // Back into the first shot: a second on is where the cut made above is.
  for (let press = 0; press < 2; press += 1) await page.keyboard.press('Shift+ArrowLeft');
  await page.keyboard.press('s');
  await expect(shots(page)).toHaveCount(4);
  expect(server.runs).toHaveLength(0);
});

test('films the part missing between two shots from the pictures at its edges, at the price shown', async ({ page }) => {
  await openWith(page, FIRST, SECOND);
  await page.locator('[data-edit-seam]').first().click();
  await filmTheGap(page).click();
  const form = page.locator('[data-edit-film="gap"]');
  const press = form.getByRole('button', { name: 'Fill the gap · 12 credits' });
  await expect(press).toBeEnabled(EDITOR_COLD_PAGE);
  // Nothing is sent without saying what happens.
  await press.click();
  await expect(form.getByRole('alert')).toBeVisible();
  expect(server.runs).toHaveLength(0);
  await form.getByRole('textbox').fill('He leaps over the gap.');
  const left = page.evaluate(() => new Promise((resolve) => {
    window.addEventListener('credits_updated', (event) => resolve((event as CustomEvent<{ credits: number }>).detail?.credits), { once: true });
  }));
  await press.click();

  await expect(shots(page)).toHaveCount(3);
  // What is left is told to the page with the start itself.
  expect(await left).toBe(server.left);
  expect(server.uploads.map(({ name }) => name).sort()).toEqual(['end.png', 'start.png']);
  for (const { bytes } of server.uploads) {
    expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
    // In the film's shape, whatever the clip's own is.
    const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    expect(width / height).toBeCloseTo(stored().aspect === '9:16' ? 9 / 16 : stored().aspect === '1:1' ? 1 : stored().aspect === '4:5' ? 4 / 5 : 16 / 9, 1);
  }
  expect(server.runs).toHaveLength(1);
  expect(server.runs[0]!.body).toMatchObject({ prompt: 'He leaps over the gap.', expectedCostCredits: 12, inputs: [{ slot: 'startFrame' }, { slot: 'endFrame' }] });
  // It is in the stored edit at once, between the two, before it is filmed.
  await expect.poll(() => stored().shots.map((shot) => (shot.source as { id: string }).id)).toEqual([FIRST, editorCreationId(901), SECOND]);
  await expect(shots(page).nth(1)).toHaveAttribute('data-edit-state', 'filming');

  const made = server.creations.find(({ id }) => id === editorCreationId(901))!;
  made.status = 'succeeded';
  made.file = clip('feed-clip-8s.webm');
  await expect(shots(page).nth(1)).toHaveAttribute('data-edit-state', 'ready', { timeout: 30_000 });
  // The shot says it is there, so the site's own notice, which would cover the row, does not come.
  await expect(page.getByTestId('generation-notifications')).toHaveCount(0);
});

test('films a shot again from the pictures it was filmed with, and goes on from it with them', async ({ page }, info) => {
  Object.assign(server.creations.find(({ id }) => id === FIRST)!, {
    model: 'happywan', prompt: '@hero runs along the roof.',
    filmedWith: { pictures: [{ name: 'hero', of: PICTURE }, { name: 'element_10', of: PICTURE }], settings: { resolution: '720p', aspectRatio: '16:9', sound: true } },
  });
  await openWith(page, FIRST);
  await shots(page).first().click();
  await shotTab(page, 'AI').click();
  await page.locator('[data-edit-panel="shot"]').getByRole('button', { name: /^New take/u }).click();
  const take = page.locator('[data-edit-film="take"]');
  await expect(take.getByLabel('Film it from')).toHaveValue('own', EDITOR_COLD_PAGE);
  await expect(take.locator('[data-edit-along="2"] img')).toHaveCount(2);
  await expect.poll(() => take.locator('[data-edit-along] img').evaluateAll((images: HTMLImageElement[]) => images.every(({ complete, naturalWidth }) => complete && naturalWidth > 0))).toBe(true);
  // Told apart by their ends: a name that is cut is the same as the next.
  expect(await take.locator('[data-edit-along] button > :last-child').evaluateAll((names: HTMLElement[]) => names.filter(({ scrollWidth, clientWidth }) => scrollWidth > clientWidth).map(({ textContent }) => textContent))).toEqual([]);
  await info.attach('take', { body: await page.screenshot(), contentType: 'image/png' });
  // One of them can stay out, and comes back. Its name in the words would have nothing to go by meanwhile.
  await take.getByRole('button', { name: 'hero', exact: true }).click();
  await expect(take.getByText('Your words name @hero, and that is not sent.', { exact: false })).toBeVisible();
  await expect(take.getByRole('button', { name: /^Film it/u })).toBeDisabled();
  await info.attach('left-out', { body: await page.screenshot(), contentType: 'image/png' });
  await take.getByRole('button', { name: 'hero', exact: true }).click();
  await take.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect.poll(() => server.runs.length).toBe(1);
  expect(server.runs[0]!.body).toMatchObject({
    modelId: 'happywan', prompt: '@hero runs along the roof.', expectedCostCredits: 12,
    settings: { referenceMode: 'elements', resolution: '720P', aspectRatio: '16:9', sound: true, duration: 8 },
    inputs: [
      { slot: 'imageReferences', handle: '@hero', storagePath: 'generation_inputs/workflow-user/hero.png' },
      { slot: 'imageReferences', handle: '@element_10', storagePath: 'generation_inputs/workflow-user/element_10.png' },
    ],
  });
  // No picture was taken from the clip for it.
  expect(server.uploads).toHaveLength(0);

  await page.locator('[data-edit-panel="shot"]').getByRole('button', { name: /^Continue Films what comes next/u }).click();
  const next = page.locator('[data-edit-film="next"]');
  await next.getByRole('textbox').fill('@hero lands and turns.');
  await next.getByRole('switch', { name: 'Keep its people and places' }).click();
  await expect(next.getByText(/is told to begin on the last picture, but not made to/u)).toBeInViewport({ ratio: 1 });
  await info.attach('next', { body: await page.screenshot(), contentType: 'image/png' });
  await next.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect.poll(() => server.runs.length, { timeout: 30_000 }).toBe(2);
  const { prompt, inputs, modelId } = server.runs[1]!.body as { prompt: string; modelId: string; inputs: Array<{ slot: string; handle: string }> };
  expect(modelId).toBe('happywan');
  expect(prompt).toMatch(/^@hero lands and turns\.\n\nThe clip begins exactly on @last_picture:.+$/u);
  expect(inputs.map(({ slot, handle }) => [slot, handle])).toEqual([['imageReferences', '@last_picture'], ['imageReferences', '@hero'], ['imageReferences', '@element_10']]);
  expect(server.uploads.map(({ name }) => name)).toEqual(['start.png']);
});

test('takes a clip from this computer, films on from it, and finds it again', async ({ page }) => {
  await openWith(page, FIRST);
  await page.getByRole('button', { name: 'Add clips' }).first().click();
  await page.locator('[data-edit-files]').setInputFiles(clip('feed-clip-36s.webm').from);
  await expect(page.locator('[data-edit-dialog]')).toHaveCount(0, EDITOR_COLD_PAGE);
  const here = page.locator('[data-edit-shot][data-edit-state="ready"]');
  await expect(here).toHaveCount(2);
  // The library knows nothing of a file, whatever a form asks it. The clip stays as it was.
  await page.locator('[data-edit-continue]').click();
  const form = page.locator('[data-edit-film="next"]');
  const press = form.getByRole('button', { name: 'Film it · 12 credits' });
  await expect(press).toBeEnabled(EDITOR_COLD_PAGE);
  await page.waitForTimeout(500);
  await expect(here).toHaveCount(2);
  await form.getByRole('textbox').fill('He leaps over the gap.');
  await press.click();
  await expect(shots(page)).toHaveCount(3);
  // Its last picture went up to be filmed from, and nothing else of it did.
  expect(server.uploads.map(({ name }) => name)).toEqual(['start.png']);

  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible();
  const files = stored().shots.map(({ source }) => source as { kind: string; name?: string }).filter(({ kind }) => kind === 'file');
  expect(files.map(({ name }) => name)).toEqual(['feed-clip-36s.webm']);
  await page.reload();
  await expect(here).toHaveCount(2, EDITOR_COLD_PAGE);
});

test('goes on with what is being written while a shot is on its way', async ({ page }) => {
  await openWith(page, FIRST);
  let answer = () => {};
  server.startWaits = new Promise<void>((resolve) => (answer = resolve));
  await page.locator('[data-edit-continue]').click();
  const form = page.locator('[data-edit-film="next"]');
  await form.getByRole('textbox').fill('He lands and rolls.');
  await form.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect.poll(() => server.runs.length).toBe(1);
  await page.getByRole('button', { name: 'Words', exact: true }).click();
  const said = page.locator('[data-edit-panel="text"]').getByRole('textbox', { name: 'What it says' });
  await said.fill('Seven ');
  answer();
  await expect(shots(page)).toHaveCount(2);
  // The shot is in the row, and the hand still in the field: S and M are letters there, and no Split and no Mute.
  await page.keyboard.type('storms');
  await expect(said).toBeFocused();
  await expect(said).toHaveValue('Seven storms');
  await expect(shots(page)).toHaveCount(2);
  await expect.poll(() => stored().texts.map(({ words }) => words)).toEqual(['Seven storms']);

  // The same in the form itself: it stays, with what was written since, and K and S are letters in it.
  server.startWaits = new Promise<void>((resolve) => (answer = resolve));
  await shots(page).first().click();
  await shotTab(page, 'AI').click();
  await page.locator('[data-edit-panel="shot"]').getByRole('button', { name: /^Continue Films what comes next/u }).click();
  const what = form.getByRole('textbox');
  await what.fill('He looks up.');
  await form.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect.poll(() => server.runs.length).toBe(2);
  await what.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Then he');
  answer();
  await expect(shots(page)).toHaveCount(3);
  await expect(page.getByText('Your shot is on its way. What you are writing now is for the next one.')).toBeVisible();
  await page.keyboard.type(' asks');
  await expect(what).toHaveValue('He looks up. Then he asks');
  await expect(shots(page)).toHaveCount(3);

  // And in the sheet a line is written in, which would close over the row.
  server.startWaits = new Promise<void>((resolve) => (answer = resolve));
  await page.locator('[data-edit-row]').getByRole('button', { name: 'Sound', exact: true }).click();
  const sheet = page.locator('[data-edit-dialog="picker"]');
  const line = sheet.getByRole('textbox', { name: 'What is said?' });
  await line.fill('First.');
  await sheet.getByRole('button', { name: 'Speak it · 1 credit' }).click();
  await expect.poll(() => server.sounds.length).toBe(1);
  await line.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Sec');
  answer();
  await expect(page.getByText('Your sound is on its way. What you are writing now is for the next one.')).toBeVisible();
  await page.keyboard.type('ond.');
  await expect(line).toHaveValue('First. Second.');
  await expect.poll(() => stored().sounds.map(({ name }) => name)).toEqual(['First.']);
  // Pressed again with nothing written since, it closes as it always did.
  server.startWaits = null;
  await sheet.getByRole('button', { name: 'Speak it · 1 credit' }).click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => stored().sounds.map(({ name }) => name)).toEqual(['First.', 'First. Second.']);
});

test('asks before work is left that could not be stored, and stores it once it can', async ({ page }) => {
  await openWith(page, FIRST, PICTURE);
  let isCut = true;
  await page.route(/\/api\/edits\/[^/?]+$/, (route) => (isCut && route.request().method() === 'PATCH' ? route.abort() : route.fallback()));
  await shots(page).nth(1).click();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-edit-save="retrying"]')).toBeVisible();
  const back = page.getByRole('link', { name: 'Back to your edits' });
  await back.click();
  const question = page.getByRole('alertdialog', { name: 'Leave without saving?' });
  await question.getByRole('button', { name: 'Stay' }).click();
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/\/create-edit\?id=/);
  await expect(shots(page)).toHaveCount(1);
  expect(stored().shots).toHaveLength(2);

  isCut = false;
  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible({ timeout: 40_000 });
  expect(stored().shots).toHaveLength(1);
  await back.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your edits' })).toBeVisible();
});

test('asks before work is left whose save never comes back, and says it where the last one failed after all', async ({ page }) => {
  await openWith(page, FIRST, PICTURE);
  // The line is dead without an error: nothing answers, and nothing fails.
  let line: 'dead' | 'cut' | 'up' = 'dead';
  let listIsAskedFor!: () => void;
  const left = new Promise<void>((resolve) => { listIsAskedFor = resolve; });
  await page.route(/\/api\/edits\/[^/?]+$/, (route) => {
    if (line === 'up' || route.request().method() !== 'PATCH') return route.fallback();
    // Not before the list is asked for: on a slow computer the save would have failed by the time Back is pressed,
    // and then the editor does ask.
    return line === 'cut' ? left.then(() => route.abort()) : undefined;
  });
  await shots(page).nth(1).click();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-edit-save="saving"]')).toBeVisible();
  await expect(page.locator('[data-edit-save="retrying"]')).toBeVisible({ timeout: 10_000 });
  await page.goBack();
  const question = page.getByRole('alertdialog', { name: 'Leave without saving?' });
  await question.getByRole('button', { name: 'Stay' }).click();
  await expect(question).toHaveCount(0);
  await expect(page).toHaveURL(/\/create-edit\?id=/);
  await expect(shots(page)).toHaveCount(1);
  expect(stored().shots).toHaveLength(2);

  // Opened anew, changed, and left in the same moment: nobody could be asked yet, so it is said once it is known.
  line = 'up';
  page.once('dialog', (dialog) => void dialog.accept());
  await page.reload();
  await expect(shots(page).first()).toBeVisible(EDITOR_COLD_PAGE);
  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible({ timeout: 40_000 });
  line = 'cut';
  // The list takes its time to come: the save has failed before this page goes, and nobody was asked.
  await page.route((url) => url.pathname === '/create-edit' && !url.searchParams.has('id'), async (route) => {
    listIsAskedFor();
    await expect(page.locator('[data-edit-save="retrying"]')).toBeVisible();
    await route.fallback();
  });
  await page.getByRole('textbox', { name: 'Name of the edit' }).fill('Night run');
  await page.keyboard.press('Enter');
  await page.getByRole('link', { name: 'Back to your edits' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your edits' })).toBeVisible(EDITOR_COLD_PAGE);
  await expect(page.getByText('Your last changes to “Night run” could not be saved.')).toBeVisible({ timeout: 20_000 });
});

test('says what a model does not do, and reads the models again when their list changed', async ({ page }) => {
  // As the price route refuses (video-edit-filming-server.test.ts has the runs it refuses).
  const rule = 'Hailuo 2.3 supports 1080P output at 6 seconds only.';
  server.refusePrice = ({ modelId, settings }) => {
    const { resolution, duration } = settings as Record<string, unknown>;
    return modelId === 'hailuo-2.3' && resolution === '1080P' && Number(duration) === 10
      ? { status: 422, body: { error: 'Some model settings are no longer available.', code: 'INVALID_MODEL_SETTINGS', fieldErrors: { duration: rule } } } : null;
  };
  await openWith(page, FIRST);
  await page.locator('[data-edit-continue]').click();
  const form = page.locator('[data-edit-film="next"]');
  await form.getByTitle(VIDEO_EDIT_WORDS.ai.settings).click();
  await expect(form.getByLabel('Filmed by').locator('option[value="hailuo-2.3"]')).toHaveCount(1, EDITOR_COLD_PAGE);
  await form.getByLabel('Filmed by').selectOption('hailuo-2.3');
  await form.getByLabel('Quality').selectOption('1080P');
  await form.getByLabel('Length').selectOption('10');
  await expect(form.getByRole('alert')).toHaveText(rule);
  await expect(form.getByRole('button', { name: /credits/ })).toHaveCount(0);
  await form.getByLabel('Length').selectOption('6');
  await expect(form.getByRole('button', { name: 'Film it · 12 credits' })).toBeEnabled();

  server.refusePrice = () => ({ status: 409, body: { error: 'Model settings changed.', code: 'CATALOG_CHANGED', fieldErrors: {} } });
  const readAgain = page.waitForRequest(/\/api\/model-catalog\/v1\/current/);
  await form.getByLabel('Quality').selectOption('768P');
  await readAgain;
});

test('offers a shot that failed again, with its words, in its own place', async ({ page }) => {
  await openWith(page, FIRST);
  await page.locator('[data-edit-continue]').click();
  const form = page.locator('[data-edit-film="next"]');
  await form.getByRole('textbox').fill('He lands and rolls.');
  await form.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect(shots(page)).toHaveCount(2);
  server.creations.find(({ id }) => id === editorCreationId(901))!.status = 'failed';
  await expect(shots(page).nth(1)).toHaveAttribute('data-edit-state', 'failed', { timeout: 30_000 });
  // A shot that is not there has no last picture to go on from.
  await expect(page.locator('[data-edit-continue]')).toBeDisabled();
  const failed = stored().shots[1]!.id;

  await page.getByRole('button', { name: /^Film it again/ }).click();
  await expect(form.getByRole('textbox')).toHaveValue('He lands and rolls.');
  await form.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect(shots(page).nth(1)).toHaveAttribute('data-edit-state', 'filming');
  await expect(shots(page)).toHaveCount(2);
  await expect.poll(() => (stored().shots[1]!.source as { id: string }).id).toBe(editorCreationId(902));
  expect(stored().shots[1]!.id).toBe(failed);
});

test('offers to trim a shot that holds its first picture, to where it moves', async ({ page }, info) => {
  // A clip as a model often makes it: the picture it was given for a second, then movement.
  const from = info.outputPath('holds.webm');
  const made = spawnSync(ffmpegPath as unknown as string, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3,tpad=start_mode=clone:start_duration=1', '-c:v', 'libvpx', '-b:v', '1M', '-y', from]);
  expect(made.status, String(made.stderr)).toBe(0);
  server.creations.find(({ id }) => id === FIRST)!.file = { from, type: 'video/webm' };
  await openWith(page, FIRST, PICTURE);
  await shots(page).nth(1).click();
  await expect(page.locator('[data-edit-hold]')).toHaveCount(0);
  await shots(page).first().click();
  const offer = page.locator('[data-edit-hold="in"]');
  await expect(offer).toContainText('Almost nothing moves for the first');
  await offer.getByRole('button', { name: 'Trim it' }).click();
  await expect(offer).toHaveCount(0);
  await expect.poll(() => Number(stored().shots[0]!.in)).toBeGreaterThan(0.85);
  expect(Number(stored().shots[0]!.in)).toBeLessThan(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(offer).toBeVisible();
});

/** Makes the first clip four seconds of a moving picture: two with a tone, then two with nothing to hear. */
function firstClipSounds(info: TestInfo): void {
  const from = info.outputPath('sounds.webm');
  const made = spawnSync(ffmpegPath as unknown as string, [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=4', '-f', 'lavfi', '-i', 'aevalsrc=if(lt(t\\,2)\\,0.7*sin(2*PI*440*t)\\,0):s=48000:d=4',
    '-c:v', 'libvpx', '-b:v', '1M', '-c:a', 'libopus', '-y', from,
  ]);
  expect(made.status, String(made.stderr)).toBe(0);
  server.creations.find(({ id }) => id === FIRST)!.file = { from, type: 'video/webm' };
}

test('draws what each clip sounds like under it, and changes it there', async ({ page }, info) => {
  // The second clip has no track of sound at all.
  firstClipSounds(info);
  server.creations.find(({ id }) => id === SECOND)!.file = clip('feed-clip-8s.webm');
  await openWith(page, FIRST, SECOND, PICTURE);
  const sounds = page.locator('[data-edit-own-sound]');
  await expect(sounds).toHaveCount(2);
  const [own, none] = [sounds.first(), sounds.nth(1)];
  await expect(own).toHaveAttribute('data-edit-own-sound', 'on', EDITOR_COLD_PAGE);
  await expect(none).toHaveText('No sound', EDITOR_COLD_PAGE);

  /** How much of the strip's height is drawn on, a part of the way along it. */
  const tall = (along: number) => own.locator('canvas').evaluate((canvas: HTMLCanvasElement, part) => {
    const { data } = canvas.getContext('2d')!.getImageData(Math.floor(canvas.width * part), 0, 6, canvas.height);
    const rows = Array.from({ length: canvas.height }, (_, y) => [0, 1, 2, 3, 4, 5].some((x) => data[(y * 6 + x) * 4 + 3] > 0));
    return rows.filter(Boolean).length / canvas.height;
  }, along);
  expect(await tall(0.25)).toBeGreaterThan(0.5);
  expect(await tall(0.75)).toBeLessThan(0.1);

  await own.click();
  const panel = page.locator('[data-edit-panel="own-sound"]');
  await expect(panel.getByRole('heading', { name: 'Sound of shot 1' })).toBeVisible();
  await expect(own).toHaveAttribute('aria-pressed', 'true');
  await expect(shots(page).first()).toHaveAttribute('aria-pressed', 'false');
  const before = await tall(0.25);
  await panel.getByRole('slider', { name: 'Volume' }).fill('0.1');
  await expect.poll(() => stored().shots[0]!.volume).toBe(0.1);
  await expect(panel).toBeVisible();
  expect(await tall(0.25)).toBeLessThan(before * 0.6);

  // Taken out, it is the sound that goes and not the shot, and it can be had back.
  await page.keyboard.press('Delete');
  await expect(own).toHaveText('Muted');
  await expect(shots(page)).toHaveCount(3);
  await expect.poll(() => stored().shots[0]!.muted).toBe(true);
  await panel.getByRole('switch', { name: 'Mute' }).click();
  await expect(own).toHaveAttribute('data-edit-own-sound', 'on');

  // Held by its sound, a shot is moved as by its pictures.
  const [start, end] = [(await own.boundingBox())!, (await shots(page).nth(1).boundingBox())!];
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width, start.y + start.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => stored().shots.map((shot) => (shot.source as { id: string }).id)).toEqual([SECOND, FIRST, PICTURE]);
});

test('holds a picture of a clip, and shapes a sound with points on its own strip', async ({ page }, info) => {
  firstClipSounds(info);
  await openWith(page, FIRST);
  const own = page.locator('[data-edit-own-sound]').first();
  await expect(own).toHaveAttribute('data-edit-own-sound', 'on', EDITOR_COLD_PAGE);
  // Two points, the second pulled down to nothing: the sound fades between them.
  const box = (await own.boundingBox())!;
  for (const along of [0.25, 0.5]) await page.mouse.dblclick(box.x + box.width * along, box.y + box.height / 2);
  const points = page.locator('[data-edit-level]');
  await expect(points).toHaveCount(2);
  const point = (await points.nth(1).boundingBox())!;
  await page.mouse.move(point.x + point.width / 2, point.y + point.height / 2);
  await page.mouse.down();
  await page.mouse.move(point.x + point.width / 2, box.y + box.height + 20, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => (stored().shots[0]!.levels as Array<{ at: number; volume: number }> | undefined)?.map(({ at, volume }) => [Math.round(at), volume])).toEqual([[1, 1], [2, 0]]);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => clock(page)).toBe(1);
  const there = await seenStill(page, 0.5, 0.5);
  await page.keyboard.press('f');
  await expect(shots(page)).toHaveCount(3);
  await expect.poll(() => stored().shots.map(({ media, of, in: from, out }) => (media === 'picture' ? ['held', Math.round(Number(of) * 10) / 10] : [from, out].map((at) => Math.round(Number(at)))))).toEqual([[0, 1], ['held', 1], [1, 4]]);
  // Well into the held part, the film still shows the picture it was stopped at.
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  for (let picture = 0; picture < 12; picture++) await page.keyboard.press('ArrowRight');
  const held = await seenStill(page, 0.5, 0.5);
  expect(Math.max(...held.map((value, index) => Math.abs(value - there[index]))), `${there} and ${held}`).toBeLessThan(12);

  // The picture pushed the rest along and the clip stopped under it. Laid over the rest instead, the clip is heard whole.
  const whole = page.locator('[data-edit-clock]').locator('../..');
  await expect(whole).toContainText('/ 0:05');
  await page.getByRole('button', { name: 'Let the sound run on' }).click();
  await expect.poll(() => stored().shots.map(({ in: from, out, tail }) => [from, out, tail].map((at) => (at === undefined ? null : Math.round(Number(at)))))).toEqual([[0, 1, 1], [0, 1, null], [2, 4, null]]);
  await expect(whole).toContainText('/ 0:04');
  await expect(page.locator('[data-edit-run-on]')).toHaveCount(0);
});

/** A sound of the library's: one tone, as long as it is asked to be. */
function tone(info: TestInfo, name: string, seconds: number) {
  const from = info.outputPath(`${name}.ogg`);
  const made = spawnSync(ffmpegPath as unknown as string, ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=0.95*sin(2*PI*500*t):s=48000:d=${seconds}`, '-c:a', 'libopus', '-y', from]);
  expect(made.status, String(made.stderr)).toBe(0);
  return { from, type: 'audio/ogg' };
}

test('has a line spoken by the voice chosen, puts it on the row at once, and speaks it anew where it stands', async ({ page }, info) => {
  await openWith(page, FIRST);
  const add = page.locator('[data-edit-row]').getByRole('button', { name: 'Sound', exact: true });
  await add.click();
  const sheet = page.locator('[data-edit-dialog="picker"]');
  const line = sheet.getByRole('textbox', { name: 'What is said?' });
  const press = sheet.getByRole('button', { name: 'Speak it · 1 credit' });
  await expect(line).toBeFocused();
  // Nothing is sent without words, and the hand is put where they go.
  await press.click();
  await expect(sheet.getByRole('alert')).toHaveText('Write what is said first.');
  await expect(line).toBeFocused();
  expect(server.sounds).toHaveLength(0);
  // How it is said goes where the hand was, and the hand after it.
  await line.fill('First. You go.');
  await line.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(6, 6));
  await sheet.getByRole('button', { name: 'Whispered' }).click();
  await expect(line).toHaveValue('First. [whispers] You go.');
  await expect(line).toBeFocused();
  await page.keyboard.type('Now. ');
  await expect(line).toHaveValue('First. [whispers] Now. You go.');
  await line.fill('[whispers] You go first.');
  await sheet.locator('[data-edit-voice="George"]').click();
  await press.click();
  await expect(sheet).toHaveCount(0);
  expect(server.sounds.map(({ body }) => body)).toEqual([{ kind: 'voice', words: '[whispers] You go first.', voice: 'George', expectedCostCredits: 1 }]);
  const strip = page.locator('[data-edit-bar-item]');
  await expect(page.getByRole('button', { name: 'Sound: Being made · You go first.' })).toBeVisible();
  await expect.poll(() => stored().sounds.map(({ role, name, speaker }) => ({ role, name, speaker }))).toEqual([{ role: 'voice', name: 'You go first.', speaker: 'George' }]);
  const { id } = stored().sounds[0]!;

  // It takes the room it really needs once it is there.
  const spoken = server.creations.find((creation) => creation.id === editorCreationId(801))!;
  spoken.file = tone(info, 'spoken', 2.5);
  spoken.status = 'succeeded';
  await expect(strip.locator('[data-edit-state="ready"]')).toHaveCount(1, { timeout: 30_000 });
  const panel = page.locator('[data-edit-panel="sound"]');
  await expect(panel.getByText('2.5 s', { exact: true })).toBeVisible();

  // Its words and its voice are there to be changed, and what is made of them takes its place. That one fails.
  await panel.getByRole('button', { name: 'Change what it says' }).click();
  await expect(line).toHaveValue('[whispers] You go first.');
  await expect(sheet.locator('[data-edit-voice="George"]')).toHaveAttribute('aria-pressed', 'true');
  await line.fill('Then I will.');
  await press.click();
  await expect(sheet).toHaveCount(0);
  server.creations.find((creation) => creation.id === editorCreationId(802))!.status = 'failed';
  await expect(page.getByRole('button', { name: 'Sound: Not made · Then I will.' })).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText('This sound was not made. Its credits are back.')).toBeVisible();
  await panel.getByRole('button', { name: 'Change what it says' }).click();
  await expect(line).toHaveValue('Then I will.');
  await press.click();
  await expect(sheet).toHaveCount(0);
  await expect.poll(() => stored().sounds.map((sound) => [sound.id, (sound.source as { id: string }).id])).toEqual([[id, editorCreationId(803)]]);
  expect(new Set(server.sounds.map(({ key }) => key)).size).toBe(3);
  // The next line starts empty, with the voice of the last one, in a page opened anew too.
  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible();
  await page.reload();
  await expect(strip).toHaveCount(1, EDITOR_COLD_PAGE);
  await add.click();
  await expect(line).toHaveValue('');
  await expect(sheet.locator('[data-edit-voice="George"]')).toHaveAttribute('aria-pressed', 'true');
});

test('has a sound made from its description, and pays for it once whatever answer comes', async ({ page }) => {
  await openWith(page, FIRST);
  await page.locator('[data-edit-row]').getByRole('button', { name: 'Sound', exact: true }).click();
  const sheet = page.locator('[data-edit-dialog="picker"]');
  await sheet.getByRole('tab', { name: 'Effects' }).click();
  const what = sheet.getByRole('textbox', { name: 'Describe a sound' });
  await what.fill('Rain on a tin roof.');
  server.soundAnswers.push({ status: 402, body: { error: 'You need 3 credits for this.', code: 'insufficient_credits' } }, { status: 409, body: { error: 'The price changed.', code: 'cost_changed' } }, 'none', 'none');
  await sheet.getByRole('button', { name: 'Make it · 3 credits' }).click();
  await expect(sheet.getByRole('alert')).toHaveText('You need 3 credits for this.');
  await expect(sheet.getByRole('button', { name: 'Get credits' })).toBeVisible();
  server.effectPrice = 4;
  await sheet.getByRole('button', { name: 'Make it · 3 credits' }).click();
  await expect(sheet.getByRole('alert')).toHaveText(VIDEO_EDIT_WORDS.ai.trouble.priced);
  await sheet.getByRole('button', { name: 'Make it · 4 credits' }).click();
  // The last one may have been taken: until that is known nothing else is sent, and asking again starts nothing new.
  await expect(sheet.getByRole('button', { name: 'Check again' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Make it/ })).toHaveCount(0);
  await expect(what).toHaveValue('Rain on a tin roof.');
  await sheet.getByRole('button', { name: 'Check again' }).click();
  await expect(sheet.getByRole('button', { name: 'Stop asking' })).toBeVisible();
  // The page asks before it is loaded again, and knows of it afterwards all the same.
  const asked: string[] = [];
  page.on('dialog', (question) => {
    asked.push(question.type());
    void question.accept();
  });
  await page.reload();
  const unanswered = page.locator('[data-edit-unanswered="sound"]');
  await expect(unanswered).toContainText('it may have started', EDITOR_COLD_PAGE);
  expect(asked).toEqual(['beforeunload']);
  await unanswered.getByRole('button', { name: 'Check again' }).click();
  await expect(unanswered).toHaveCount(0);
  expect(server.sounds.map(({ body }) => body.expectedCostCredits)).toEqual([3, 3, 4, 4, 4]);
  const [first, second, third, ...again] = server.sounds.map(({ key }) => key);
  expect(new Set([first, second, third]).size).toBe(3);
  expect(again).toEqual([third, third]);
  await expect.poll(() => stored().sounds.map(({ role, name }) => ({ role, name }))).toEqual([{ role: 'effect', name: 'Rain on a tin roof.' }]);

  // A film is not made without it by accident.
  await page.getByRole('button', { name: 'Export', exact: true }).first().click();
  const box = page.locator('[data-edit-dialog="export"]');
  await box.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(box.getByRole('alert')).toHaveText(/^1 sound is still being made/);
});

test('says which lines are hard to hear over the music, and makes those louder', async ({ page }, info) => {
  firstClipSounds(info);
  server.creations.push({ id: editorCreationId(4), category: 'audio', title: 'Theme', file: tone(info, 'theme', 4) });
  await openWith(page, FIRST);
  // The second line stands where the clip has nothing to hear, so nothing is said there to be covered.
  await page.locator('[data-edit-captions]').setInputFiles({
    name: 'lines.srt', mimeType: 'application/x-subrip', buffer: Buffer.from('1\n00:00:00,200 --> 00:00:01,800\nStand proud.\n\n2\n00:00:02,300 --> 00:00:03,700\nNothing is said.\n'),
  });
  await page.keyboard.press('Home');
  await page.locator('[data-edit-row]').getByRole('button', { name: 'Sound', exact: true }).click();
  await page.locator('[data-edit-dialog]').getByRole('tab', { name: 'Sounds' }).click();
  await page.locator('[data-edit-dialog]').getByRole('button', { name: /Theme/ }).first().click();
  const add = page.locator('[data-edit-dialog]').getByRole('button', { name: /^Add/ }).last();
  if (await add.isVisible()) await add.click();
  await expect.poll(() => stored().sounds.map(({ name }) => name)).toEqual(['Theme']);

  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  const listen = page.getByRole('button', { name: 'Can every line be heard?' });
  await listen.click();
  const covered = page.locator('[data-edit-covered]');
  await expect(covered).toHaveAttribute('data-edit-covered', '1', { timeout: 20_000 });
  await expect(covered).toContainText('Stand proud.');
  await covered.getByRole('button', { name: 'Make them louder' }).click();
  await expect(covered).toHaveCount(0);
  await expect.poll(() => Math.max(...((stored().shots[0]!.levels as Array<{ volume: number }> | undefined) ?? []).map(({ volume }) => volume))).toBeGreaterThan(1.3);
  await listen.click();
  await expect(page.getByText('Every line can be heard.')).toBeVisible({ timeout: 20_000 });
  await expect(covered).toHaveCount(0);
});

test('draws lines over one shot, round its middle, and none over the next', async ({ page }) => {
  await openWith(page, PICTURE);
  await shots(page).first().click();
  await page.keyboard.press('ControlOrMeta+d');
  await expect(shots(page)).toHaveCount(2);
  await shots(page).first().click();
  const panel = page.locator('[data-edit-panel="shot"]');
  await shotTab(page, 'Look').click();
  await panel.getByRole('button', { name: 'Drawn over it' }).click();
  await panel.getByLabel('What', { exact: true }).selectOption('rush');
  await panel.getByRole('slider', { name: 'How much' }).fill('100');
  await panel.getByLabel('Colour of the lines').fill('#000000');
  await expect.poll(() => stored().shots.map(({ air }) => air ?? null)).toEqual([{ kind: 'rush', much: 100, ink: '#000000' }, null]);
  /** How much of the film's left edge, and of its middle, is dark: the picture is plain red. */
  const dark = () => page.locator('[data-edit-film]').evaluate((canvas: HTMLCanvasElement) => [0.01, 0.5].map((across) => {
    const { data } = canvas.getContext('2d')!.getImageData(Math.floor(canvas.width * across), Math.floor(canvas.height * 0.3), 1, Math.floor(canvas.height * 0.4));
    return Array.from({ length: data.length / 4 }, (_, at) => data[at * 4]).filter((red) => red < 120).length / (data.length / 4);
  }));
  await page.keyboard.press('Home');
  await expect.poll(async () => (await dark())[0]).toBeGreaterThan(0.12);
  expect((await dark())[1]).toBe(0);
  await page.keyboard.press('End');
  await expect.poll(dark).toEqual([0, 0]);
});

test('leaves one part of a shot its own colour, and shows a picture beside the film', async ({ page }) => {
  await openWith(page, PICTURE);
  await shots(page).first().click();
  const panel = page.locator('[data-edit-panel="shot"]');
  await shotTab(page, 'Look').click();
  await panel.getByRole('button', { name: 'Colour', exact: true }).click();
  await panel.getByRole('combobox', { name: 'Look' }).selectOption('mono');
  const isRed = ([red, green, blue]: number[]) => red > 180 && green < 90 && blue < 90;
  await expect.poll(async () => isRed(await seen(page, 0.5, 0.5))).toBe(false);
  await panel.getByRole('switch', { name: 'Leave one part as it was' }).click();
  await expect.poll(async () => [isRed(await seen(page, 0.5, 0.5)), isRed(await seen(page, 0.03, 0.05))]).toEqual([true, false]);
  // Dragged to the left, it is there that the shot keeps its colour.
  const oval = (await page.locator('[data-edit-area]').boundingBox())!;
  const film = (await page.locator('[data-edit-film]').boundingBox())!;
  await page.mouse.move(oval.x + oval.width / 2, oval.y + oval.height / 2);
  await page.mouse.down();
  await page.mouse.move(oval.x + oval.width / 2 - film.width * 0.35, oval.y + oval.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => [isRed(await seen(page, 0.15, 0.5)), isRed(await seen(page, 0.6, 0.5))]).toEqual([true, false]);
  await expect.poll(() => (stored().shots[0]!.look as { area?: { x: number } }).area?.x).toBeLessThan(0.3);

  // And the grey round it comes in over the shot's first seconds.
  await panel.getByLabel('The colour comes in over').fill('2');
  await page.locator('[data-edit-stage]').getByRole('button', { name: 'Play', exact: true }).focus();
  await page.keyboard.press('Home');
  await expect.poll(async () => [isRed(await seen(page, 0.6, 0.5)), (stored().shots[0]!.look as { comes?: { over: number } }).comes?.over]).toEqual([true, 2]);
  for (let n = 0; n < 2; n += 1) await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(async () => isRed(await seen(page, 0.6, 0.5))).toBe(false);
  // It can go again before the end, where the red is back.
  await panel.getByLabel('And goes again over').fill('1');
  await page.locator('[data-edit-stage]').getByRole('button', { name: 'Play', exact: true }).focus();
  await expect.poll(async () => isRed(await seen(page, 0.6, 0.5))).toBe(false);
  await page.keyboard.press('End');
  await expect.poll(async () => isRed(await seen(page, 0.6, 0.5))).toBe(true);

  await more(page, 'Compare side by side');
  const dialog = page.locator('[data-edit-dialog="picker"]');
  await dialog.getByRole('tab', { name: 'Pictures' }).click();
  await dialog.locator('[data-edit-pick]').first().click();
  await dialog.getByRole('button', { name: 'Add 1' }).click();
  const beside = page.locator('[data-edit-reference]');
  await expect(beside.locator('img')).toBeVisible();
  // It is beside the film and not in it.
  await expect(shots(page)).toHaveCount(1);
  const [seenFilm, seenBeside] = [(await page.locator('[data-edit-film]').boundingBox())!, (await beside.boundingBox())!];
  expect(seenFilm.x + seenFilm.width).toBeLessThanOrEqual(seenBeside.x);
  await beside.getByRole('button', { name: 'Stop comparing' }).click();
  await expect(beside).toHaveCount(0);
});

test('covers a part of a shot with a part of another clip, the sound of the shot under it', async ({ page }, info) => {
  await openWith(page, FIRST);
  const corners = async () => [await seenStill(page, 0.01, 0.02), await seenStill(page, 0.99, 0.98)];
  await page.keyboard.press('Home');
  const [plain] = [await corners()];
  await page.locator('[data-edit-row]').getByRole('button', { name: 'Over the film', exact: true }).click();
  const dialog = page.locator('[data-edit-dialog="picker"]');
  await dialog.locator('[data-edit-pick]').filter({ hasText: 'Street' }).click();
  await dialog.getByRole('button', { name: 'Add 1' }).click();
  await expect.poll(() => stored().layers.length).toBe(1);

  // Two seconds from the middle of it, from the moment it came.
  const panel = page.locator('[data-edit-panel="layer"]');
  const type = async (name: string, value: string) => {
    await panel.getByRole('textbox', { name, exact: true }).fill(value);
    await panel.getByRole('textbox', { name, exact: true }).press('Enter');
  };
  await type('Start', '6');
  await type('End', '8');
  await expect.poll(() => stored().layers.map(({ at, in: from, out }) => ({ at, from, out }))).toEqual([{ at: 0, from: 6, out: 8 }]);
  await expect(panel.getByRole('textbox', { name: 'Stays for' })).toHaveValue('2');

  // Small and in a corner as it comes: the film is seen round it. Then it covers the film to its edges.
  expect(await corners()).toEqual(plain);
  await panel.getByRole('button', { name: 'Fill the frame' }).click();
  await expect.poll(() => stored().layers.map(({ x, y, width, round }) => [x, y, width, round])).toEqual([[0.5, 0.5, 1, 0]]);
  const covered = await corners();
  expect(covered[0]).not.toEqual(plain[0]);
  expect(covered[1]).not.toEqual(plain[1]);
  await info.attach('covered', { body: await page.screenshot(), contentType: 'image/png' });

  // However large it is, the buttons under the film are pressed and not the box around it, whose corner stays at the film's.
  const play = page.locator('[data-edit-stage]').getByRole('button', { name: 'Play', exact: true });
  const held = page.locator('[data-edit-held]');
  const pressed = () => play.evaluate((button) => {
    const { left, top, width, height } = button.getBoundingClientRect();
    return button.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  });
  const film = (await page.locator('[data-edit-film]').boundingBox())!;
  const size = panel.getByRole('slider', { name: 'Size' });
  await size.fill('1.5');
  const past = (await held.boundingBox())!;
  expect([past.x - film.x, past.y - film.y, past.width - film.width, past.height - film.height].every((by) => Math.abs(by) < 1.5)).toBe(true);
  expect(await pressed()).toBe(true);
  await panel.getByRole('slider', { name: 'Turn' }).fill('90');
  expect((await held.boundingBox())!.height).toBeGreaterThan(film.height * 1.4);
  expect(await pressed()).toBe(true);
  await panel.getByRole('button', { name: 'Fill the frame' }).click();
  await expect.poll(() => stored().layers.map(({ width, turn }) => [width, turn])).toEqual([[1, 0]]);

  // It is the clip's seventh second that is seen, and not its first.
  await type('Start', '0');
  await expect.poll(async () => (await corners()).join()).not.toBe(covered.join());
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await corners()).join()).toBe(covered.join());

  // Past its end the shot is seen again, and it was never cut.
  await page.keyboard.press('End');
  await expect.poll(async () => (await corners())[0]!.map((colour, at) => Math.abs(colour - plain[0]![at]!) < 40).every(Boolean)).toBe(true);
  await expect(shots(page)).toHaveCount(1);
});

test('keeps a version by name, opens it again, and takes that back', async ({ page }) => {
  await openWith(page, FIRST, PICTURE);
  const open = () => more(page, 'Earlier versions');
  await open();
  const dialog = page.locator('[data-edit-dialog="versions"]');
  await dialog.getByLabel('Name of the version').fill('With the picture');
  await dialog.getByRole('button', { name: 'Keep this version' }).click();
  await expect(page.locator('[data-edit-versions="1"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await shots(page).nth(1).click();
  await page.keyboard.press('Delete');
  await expect(shots(page)).toHaveCount(1);

  await open();
  await dialog.getByRole('button', { name: 'Open With the picture' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shots(page)).toHaveCount(2);
  // What there was is kept too, so nothing is lost by opening one.
  expect(server.edits[0]!.versions.map(({ title, doc }) => [title, doc.shots.length])).toEqual([[null, 1], ['With the picture', 2]]);
  await expect.poll(() => stored().shots.length).toBe(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(shots(page)).toHaveCount(1);

  // One is gone for good once it is deleted, so that is asked.
  await open();
  const question = page.getByRole('alertdialog', { name: 'Delete this version?' });
  for (const [answer, left] of [['Keep it', 2], ['Delete', 1]] as const) {
    await dialog.getByRole('button', { name: 'Delete With the picture' }).click();
    await question.getByRole('button', { name: answer, exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(page.locator(`[data-edit-versions="${left}"]`)).toBeVisible();
  }
  expect(server.edits[0]!.versions.map(({ title }) => title)).toEqual([null]);
});

test('brings captions from a file, writes them to one, and lays a look over the whole film', async ({ page }) => {
  await openWith(page, PICTURE);
  await page.locator('[data-edit-captions]').setInputFiles({
    name: 'lines.srt', mimeType: 'application/x-subrip', buffer: Buffer.from('1\n00:00:00,500 --> 00:00:01,500\nStand proud.\n\n2\n00:00:02,000 --> 00:00:03,000\nYou are strong.\n'),
  });
  await expect.poll(() => stored().texts.map(({ words, caption }) => [words, caption])).toEqual([['Stand proud.', true], ['You are strong.', true]]);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: VIDEO_EDIT_WORDS.film.saveCaptions }).click()]);
  expect(download.suggestedFilename()).toBe('Untitled edit.srt');
  expect(readFileSync(await download.path(), 'utf8')).toContain('00:00:02,000 --> 00:00:03,000\nYou are strong.');

  const top = async () => (await seen(page, 0.5, 0.02)).reduce((sum, value) => sum + value, 0);
  expect(await top()).toBeGreaterThan(100);
  await page.getByLabel('Look', { exact: true }).selectOption('cinema');
  await expect.poll(top).toBeLessThan(30);
  await expect.poll(() => stored().finish).toMatchObject({ bars: true });
});

test('puts a shot in its edit although the edit was left while it was being sent', async ({ page }) => {
  await openWith(page, FIRST);
  let answer = () => {};
  server.startWaits = new Promise<void>((resolve) => (answer = resolve));
  await page.locator('[data-edit-continue]').click();
  const form = page.locator('[data-edit-film="next"]');
  await form.getByRole('textbox').fill('He lands and rolls.');
  await form.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect.poll(() => server.runs.length).toBe(1);
  await page.getByRole('link', { name: 'Back to your edits' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your edits' })).toBeVisible();
  // Opened again before the answer, it waits for the shot instead of opening without it: that would be
  // another version, and the next change would be refused as made "in another window".
  await page.locator('[data-edit-listed] a').first().click();
  await expect(page).toHaveURL(/\/create-edit\?id=/);
  await page.waitForTimeout(500);
  await expect(shots(page)).toHaveCount(0);
  answer();
  await expect(shots(page)).toHaveCount(2, EDITOR_COLD_PAGE);
  await shots(page).first().click();
  await shotTab(page, 'Sound').click();
  await page.getByRole('switch', { name: 'Mute' }).click();
  await expect.poll(() => stored().shots[0]!.muted).toBe(true);
  await expect(page.locator('[data-edit-save="saved"]')).toBeVisible();
});

test('says where a shot is that was paid for, where the edit it came to was left without being stored', async ({ page }) => {
  await openWith(page, FIRST);
  let answer = () => {};
  server.startWaits = new Promise<void>((resolve) => (answer = resolve));
  await page.locator('[data-edit-continue]').click();
  const form = page.locator('[data-edit-film="next"]');
  await form.getByRole('textbox').fill('He lands and rolls.');
  await form.getByRole('button', { name: 'Film it · 12 credits' }).click();
  await expect.poll(() => server.runs.length).toBe(1);
  // No save arrives from here on: the editor asks, and is left all the same with the shot still on its way.
  await page.route(/\/api\/edits\/[^/?]+$/, (route) => (route.request().method() === 'PATCH' ? route.abort() : route.fallback()));
  await page.getByRole('textbox', { name: 'Name of the edit' }).fill('Night run');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-edit-save="retrying"]')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('link', { name: 'Back to your edits' }).click();
  await page.getByRole('alertdialog', { name: 'Leave without saving?' }).getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Your edits' })).toBeVisible(EDITOR_COLD_PAGE);
  answer();
  await expect(page.getByText('The new clip is being made and will be in your library, but it could not be put in this edit.')).toBeVisible({ timeout: 20_000 });
  // They were asked about the changes, so of those nothing more is said.
  await expect(page.getByText('Your last changes to “Night run” could not be saved.')).toHaveCount(0);
  expect(stored().shots).toHaveLength(1);
});

test('shows words on the film while they are worked on, and moves them by hand', async ({ page }) => {
  await openWith(page, PICTURE);
  await page.getByRole('button', { name: 'Words', exact: true }).click();
  const held = page.locator('[data-edit-held]');
  await expect(held).toBeVisible();
  // White letters over the red picture, at the first moment of their own way in.
  const whitePixels = () => page.locator('[data-edit-film]').evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    let white = 0;
    for (let at = 0; at < data.length; at += 4) if (data[at] > 240 && data[at + 1] > 240 && data[at + 2] > 240) white += 1;
    return white;
  });
  await expect.poll(whitePixels).toBeGreaterThan(500);

  const box = (await held.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 120, box.y + box.height / 2 - 80, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => Number(stored().texts[0]?.x)).toBeLessThan(0.45);
  expect(Number(stored().texts[0]!.y)).toBeLessThan(0.45);
  // One drag is one step to undo.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => Number(stored().texts[0]?.x)).toBe(0.5);
});

test('keeps an open edit, and what can be undone, while its window is narrow', async ({ page }) => {
  await openWith(page, FIRST);
  await shots(page).first().click();
  await shotTab(page, 'Sound').click();
  await page.getByRole('switch', { name: 'Mute' }).click();
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(page.getByText('The editor needs a larger screen')).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 900 });
  // The same edit, not one read again: what was done can still be undone.
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await expect.poll(() => stored().shots[0]!.muted).toBe(true);
});

test('keeps the tab that was chosen from one shot to the next, and offers each what it has', async ({ page }) => {
  await openWith(page, FIRST, PICTURE, SECOND);
  await shots(page).first().click();
  const tabs = page.locator('[data-edit-panel="shot"]').getByRole('tab');
  await expect(tabs).toHaveText(['Edit', 'Sound', 'Look', 'AI']);
  await expect(shotTab(page, 'Edit')).toHaveAttribute('aria-selected', 'true');
  await shotTab(page, 'Sound').click();
  // Pressed by hand, a tab leaves the arrows to the film.
  const before = await clock(page);
  await page.keyboard.press('Shift+ArrowRight');
  await expect.poll(() => clock(page)).toBeGreaterThan(before);
  await expect(shotTab(page, 'Sound')).toHaveAttribute('aria-selected', 'true');
  // A still picture has no sound.
  await shots(page).nth(1).click();
  await expect(tabs).toHaveText(['Edit', 'Look', 'AI']);
  await expect(shotTab(page, 'Edit')).toHaveAttribute('aria-selected', 'true');
  await shots(page).nth(2).click();
  await expect(shotTab(page, 'Sound')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-edit-tab="sound"]').getByRole('switch', { name: 'Mute' })).toBeVisible();
  // With nothing chosen the panel is about the whole film.
  await page.getByRole('button', { name: 'Back to the whole film' }).click();
  await expect(page.locator('[data-edit-panel="shot"]')).toHaveCount(0);
  await expect(shots(page).nth(2)).toHaveAttribute('aria-pressed', 'false');
});

test('keeps what is wanted now and then under More, whose keys are its own', async ({ page }) => {
  await openWith(page, FIRST, PICTURE);
  await shots(page).first().click();
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'More' });
  await expect(menu.getByRole('menuitem')).toHaveText(['Earlier versions', 'Save this picture', 'See all pictures', 'Compare side by side', 'Keyboard shortcuts']);
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Delete');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(shots(page)).toHaveCount(2);
  await expect(shots(page).first()).toHaveAttribute('aria-pressed', 'true');

  // Seen from near, the row goes after the film as it plays. That takes nothing from under the menu.
  for (let press = 0; press < 14; press += 1) await page.keyboard.press('+');
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  const gone = () => page.locator('[data-edit-scroller]').evaluate((element) => element.scrollLeft);
  const from = await gone();
  await expect.poll(gone, { timeout: 20_000 }).toBeGreaterThan(from);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');

  const [picture] = await Promise.all([page.waitForEvent('download'), more(page, 'Save this picture')]);
  expect(picture.suggestedFilename()).toMatch(/^Untitled edit \d+\.png$/u);
  await more(page, 'See all pictures');
  await expect(page.getByRole('dialog', { name: 'The whole film' })).toBeVisible();
  await page.keyboard.press('Escape');
  await more(page, 'Keyboard shortcuts');
  await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
});

test('shows a film of many shots whole, with no word on it cut off', async ({ page }) => {
  // Until 2026-12-31 half of this one was in sight, and 21 of its 22 labels were cut.
  await openFilm(page, LONG_FILM);
  const row = page.locator('[data-edit-scroller]');
  const past = () => row.evaluate((element) => element.scrollWidth - element.clientWidth);
  const cut = () => shots(page).evaluateAll((tiles) => tiles.flatMap((tile) => [...tile.querySelectorAll('span')]).filter((said) => said.textContent && said.scrollWidth > said.clientWidth + 1).length);
  for (const width of [1440, 1000]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(past).toBe(0);
    expect(await cut()).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // The narrow place between two of them can still be pressed.
  await page.locator('[data-edit-seam]').nth(5).click();
  await expect(page.getByRole('heading', { name: 'Between shot 6 and 7' })).toBeVisible();
  for (let press = 0; press < 3; press += 1) await page.keyboard.press('+');
  await expect.poll(past).toBeGreaterThan(0);
  expect(await cut()).toBe(0);
  await page.getByRole('button', { name: 'Show all of it' }).click();
  await expect.poll(past).toBe(0);
});

test('leaves every shot of a very long film room to be pressed, and to be moved', async ({ page }, info) => {
  firstClipSounds(info);
  await openFilm(page, Array.from({ length: 80 }, (_, index) => 0.5 + (index % 5) * 0.6), 0.3);
  // What a press in the middle of each would land on, if not on itself.
  const covered = (what: string) => page.locator(what).evaluateAll((all) => all.filter((one) => {
    const { x, y, width, height } = one.getBoundingClientRect();
    return !one.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  }).length);
  expect(await covered('[data-edit-shot]')).toBe(0);
  expect(await covered('[data-edit-seam]')).toBe(0);
  // Nor does one of the words on them lie over the next.
  await expect(page.locator('[data-edit-bar-item]')).toHaveCount(80);
  expect(await page.locator('[data-edit-bar-item]').evaluateAll((all) => {
    const bars = all.map((one) => one.getBoundingClientRect());
    return bars.filter((bar) => bars.some((other) => other !== bar && other.top === bar.top && other.left > bar.left && other.left < bar.right - 0.5)).length;
  })).toBe(0);

  // Nor do the ends of a sound that is chosen lie over the sounds beside it, whichever of the lengths it has.
  const sounds = page.locator('[data-edit-own-sound="on"]');
  await expect(sounds).toHaveCount(80, EDITOR_COLD_PAGE);
  for (let index = 29; index < 34; index += 1) {
    await sounds.nth(index).click();
    await expect(sounds.nth(index)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-edit-reach-handle]')).toHaveCount(2);
    expect(await covered('[data-edit-own-sound]:not([aria-pressed="true"])'), `beside sound ${index + 1}`).toBe(0);
  }

  // One of the shortest, chosen and then taken hold of: it is moved, and no shot is made shorter.
  const ids = () => shots(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-edit-shot')));
  const long = () => stored().shots.map((shot) => Number(shot.out) - Number(shot.in));
  const [before, total] = [await ids(), long().reduce((sum, one) => sum + one, 0)];
  await shots(page).nth(30).click();
  await expect(page.getByRole('heading', { name: 'Shot 31', exact: true })).toBeVisible();
  const { x, y, width, height } = (await shots(page).nth(30).boundingBox())!;
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 60, y + height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await ids()).indexOf(before[30]!)).toBeGreaterThan(31);
  await expect.poll(() => stored().shots[30]!.id).toBe(before[31]);
  expect(long().reduce((sum, one) => sum + one, 0)).toBeCloseTo(total, 2);
});

test('holds the row still under the hand that trims a shot, seen whole and from nearer', async ({ page }) => {
  await openFilm(page, LONG_FILM);
  /** Pulls the end of a shot 30 pixels in, and answers where its beginning stood before, and stands once it is let go. */
  const trim = async (index: number): Promise<[number, number]> => {
    const shot = shots(page).nth(index);
    await shot.click();
    const before = (await shot.boundingBox())!;
    const end = (await page.locator('[data-edit-trim="out"]').boundingBox())!;
    const [x, y] = [end.x + end.width / 2, end.y + end.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 30, y, { steps: 5 });
    // Its beginning stays where it is on the screen, and its end is where the hand is.
    await expect.poll(async () => Math.abs((await shot.boundingBox())!.width - (before.width - 30))).toBeLessThanOrEqual(2);
    expect(Math.abs((await shot.boundingBox())!.x - before.x)).toBeLessThanOrEqual(1);
    await page.mouse.up();
    await page.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    return [before.x, (await shot.boundingBox())!.x];
  };
  await trim(19);
  // Seen whole, all of it is in the width again once it is let go.
  expect(await page.locator('[data-edit-scroller]').evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  for (let press = 0; press < 3; press += 1) await page.keyboard.press('+');
  // By the far end of a row that is scrolled as far as it goes, and in the middle of it, where being let go moves nothing either.
  await trim(19);
  const [stood, stands] = await trim(9);
  expect(Math.abs(stands - stood)).toBeLessThanOrEqual(1);
});

test('adds clips after the shot that is chosen, and says so', async ({ page }) => {
  await openWith(page, FIRST, SECOND);
  await shots(page).first().click();
  await page.locator('[data-edit-row]').getByRole('button', { name: 'Add clips' }).first().click();
  const window = page.getByRole('dialog', { name: VIDEO_EDIT_WORDS.picker.clipsAfter(1) });
  await window.getByRole('tab', { name: 'Pictures' }).click();
  await window.locator(`[data-edit-pick="${PICTURE}"]`).click(EDITOR_COLD_PAGE);
  await window.getByRole('button', { name: 'Add', exact: false }).last().click();
  await expect.poll(() => stored().shots.map((shot) => (shot.source as { id: string }).id)).toEqual([FIRST, PICTURE, SECOND]);
  // The place after the last shot is the end, whatever is chosen.
  await page.locator('[data-edit-add]').click();
  const atTheEnd = page.getByRole('dialog', { name: VIDEO_EDIT_WORDS.picker.clips, exact: true });
  await expect(atTheEnd).toBeVisible();
  await atTheEnd.getByRole('button', { name: VIDEO_EDIT_WORDS.picker.close, exact: true }).click();
  // A shot that is taken out leaves its place to the next one, though the shot after it is chosen.
  await shots(page).nth(1).click();
  await page.keyboard.press('Delete');
  await expect(shots(page)).toHaveCount(2);
  await page.locator('[data-edit-row]').getByRole('button', { name: 'Add clips' }).first().click();
  await expect(page.getByRole('dialog', { name: VIDEO_EDIT_WORDS.picker.clipsAfter(1) })).toBeVisible();
});

test('puts files let go one after another in the order they were let go', async ({ page }) => {
  await openWith(page, FIRST);
  await page.evaluate(async () => {
    const picture = async (name: string, size: number) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
      canvas.getContext('2d')!.fillRect(0, 0, size, size);
      return new File([await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!), 'image/png'))], name, { type: 'image/png' });
    };
    // The first two take longer to read than the third, which is let go before they are in.
    const [one, two, three] = [await picture('one.png', 3000), await picture('two.png', 3000), await picture('three.png', 8)];
    const letGo = (...files: File[]) => {
      const dataTransfer = new DataTransfer();
      for (const file of files) dataTransfer.items.add(file);
      document.querySelector('[data-edit="open"]')!.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    };
    letGo(one, two);
    letGo(three);
  });
  await expect.poll(() => stored().shots.slice(1).map((shot) => (shot.source as { name: string }).name)).toEqual(['one.png', 'two.png', 'three.png']);
});

for (const width of [1440, 1000]) {
  test(`fits a window ${width} px wide, with nothing cut off and its notices beside its buttons`, async ({ page }) => {
    await openWith(page, FIRST);
    await page.setViewportSize({ width, height: 720 });
    const inside = (name: string, box: string) => page.getByRole('button', { name, exact: true }).first().evaluate((button, holder) => {
      const [own, around] = [button.getBoundingClientRect(), button.closest(holder)!.getBoundingClientRect()];
      return own.width > 0 && own.left >= around.left && own.right <= around.right;
    }, box);
    await expect.poll(() => inside(VIDEO_EDIT_WORDS.stage.full, '[data-edit-stage]')).toBe(true);
    await expect.poll(() => inside(VIDEO_EDIT_WORDS.bar.export, '[data-edit-bar]')).toBe(true);
    // At its very start a shot cannot be split, which is said.
    await page.locator('[data-edit-row]').getByRole('button', { name: 'Split', exact: true }).click();
    const notice = page.locator('.ui-toast');
    await expect(notice).toBeVisible();
    // Where it has come to rest, it lies over no button but its own.
    const covered = () => notice.evaluate(async (toast) => {
      await Promise.all(toast.getAnimations().map((animation) => animation.finished));
      const over = toast.getBoundingClientRect();
      return [...document.querySelectorAll('button, a, select, input')].filter((control) => {
        const box = control.getBoundingClientRect();
        return !toast.contains(control) && box.width > 0 && box.left < over.right && box.right > over.left && box.top < over.bottom && box.bottom > over.top;
      }).map((control) => control.getAttribute('aria-label') ?? control.textContent);
    });
    expect(await covered()).toEqual([]);
    const [film, own] = [(await page.locator('[data-edit-stage]').boundingBox())!, (await notice.boundingBox())!];
    expect(own.x).toBeGreaterThanOrEqual(film.x);
    expect(own.x + own.width).toBeLessThanOrEqual(film.x + film.width);
    // With the side menu put away the film is further left, and so is what is said over it.
    const middleOff = () => page.evaluate(() => {
      const middle = (selector: string) => { const box = document.querySelector(selector)!.getBoundingClientRect(); return box.left + box.width / 2; };
      return Math.abs(middle('.ui-toast-viewport') - middle('[data-edit-stage]'));
    });
    await page.evaluate(() => { document.documentElement.dataset.sidebar = 'hidden'; });
    await expect.poll(middleOff).toBeLessThan(12);
  });
}

test('on a phone lists the edits and asks for a larger screen to make one', async ({ page }) => {
  await openWith(page, FIRST);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/create-edit');
  await expect(page.getByRole('heading', { level: 1, name: 'Your edits' })).toBeVisible(EDITOR_COLD_PAGE);
  await expect(page.locator('[data-edit-listed]')).toHaveCount(1);
  await expect(page.getByText('The editor needs a larger screen')).toBeVisible();
  await expect(page.getByRole('button', { name: 'New edit' })).toBeHidden();
  // From the width the editor stands whole at, one can be made.
  await page.setViewportSize({ width: 1000, height: 720 });
  await expect(page.getByRole('button', { name: 'New edit' })).toBeVisible();
  await expect(page.getByText('The editor needs a larger screen')).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
});

test('makes the film in the browser, whole and in order, or says that this one cannot', async ({ page }, info) => {
  await openWith(page, PICTURE, FIRST);
  // A cut a hair past a whole picture, as every third one is: the clip must be there in that very picture.
  await shots(page).first().click();
  await page.getByLabel('Stays for').fill('0.667');
  await page.keyboard.press('Enter');
  await expect.poll(() => stored().shots[0]!.out).toBe(0.667);
  // A film starts in the shape of its first clip, and this one is square.
  await page.getByLabel('Shape of the film').selectOption('16:9');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.locator('[data-edit-export]');
  await dialog.getByRole('radio', { name: '720p' }).click();
  await dialog.getByRole('radio', { name: '24', exact: true }).click();
  await expect(dialog.getByText(/^1280 × 720/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  const film = dialog.getByRole('link', { name: 'Download' });
  const refused = dialog.getByRole('alert');
  await expect(film.or(refused)).toBeVisible({ timeout: 100_000 });
  if (await refused.isVisible()) {
    await expect(refused).toHaveText(VIDEO_EDIT_WORDS.export.unsupported);
    info.annotations.push({ type: 'note', description: 'This browser has no H.264 encoder: no film was made.' });
    return;
  }
  const [download] = await Promise.all([page.waitForEvent('download'), film.click()]);
  expect(download.suggestedFilename()).toBe('Untitled edit.mp4');
  const saved = info.outputPath('film.mp4');
  await download.saveAs(saved);

  // Saved to Studio: the same file goes up, and the creation it became is one press away. A try that
  // failed is the same save, and what went up is not sent twice.
  server.filmAnswers.push({ status: 500, body: { error: 'down', code: 'EDIT_STORAGE_FAILED' } });
  const save = dialog.getByRole('button', { name: VIDEO_EDIT_WORDS.export.save });
  await save.click();
  await expect(dialog.getByText(VIDEO_EDIT_WORDS.export.saveFailed)).toBeVisible();
  await save.click();
  const inStudio = dialog.getByRole('link', { name: VIDEO_EDIT_WORDS.export.seeSaved });
  await expect(inStudio).toHaveAttribute('href', `/creations?generation=${editorCreationId(601)}`);
  await expect(dialog.getByText(VIDEO_EDIT_WORDS.export.saved)).toBeVisible();
  await expect(dialog.getByText(VIDEO_EDIT_WORDS.export.saveFailed)).toBeHidden();
  expect(server.films.map(({ key }) => key)).toEqual([server.films[0]!.key, server.films[0]!.key]);
  expect(server.uploads).toHaveLength(1);
  expect(server.uploads[0]!.bytes.equals(readFileSync(saved))).toBe(true);
  expect(Number(server.films[1]!.body.seconds)).toBeCloseTo(stored().shots.reduce((sum, shot) => sum + (Number(shot.out) - Number(shot.in)) / Number(shot.speed), 0), 2);

  // Every picture of the film, made very small: how many there are, and what is on them.
  const [width, height] = [16, 9];
  const { stdout, stderr } = spawnSync(ffmpegPath as unknown as string, ['-v', 'error', '-i', saved, '-vf', `scale=${width}:${height}`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 50_000_000 });
  const size = width * height * 3;
  const pictures = stdout.length / size;
  const seconds = stored().shots.reduce((sum, shot) => sum + (Number(shot.out) - Number(shot.in)) / Number(shot.speed), 0);
  expect(pictures, String(stderr)).toBe(Math.round(seconds * 24));
  const middle = (index: number) => [...stdout.subarray(index * size + 4 * width * 3 + 8 * 3, index * size + 4 * width * 3 + 8 * 3 + 3)];
  const isRed = ([red, green, blue]: number[]) => red > 180 && green < 90 && blue < 90;
  const cut = Math.round(Number(stored().shots[0]!.out) * 24);
  // The picture to its last frame, and the clip from the next one on.
  expect(isRed(middle(2)), String(middle(2))).toBe(true);
  expect(cut).toBe(16);
  expect(isRed(middle(cut - 1)), String(middle(cut - 1))).toBe(true);
  expect(isRed(middle(cut)), String(middle(cut))).toBe(false);
  expect(isRed(middle(cut + 1)), String(middle(cut + 1))).toBe(false);
  expect(isRed(middle(pictures - 2)), String(middle(pictures - 2))).toBe(false);
});
