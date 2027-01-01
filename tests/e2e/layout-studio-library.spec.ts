import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { askStudio } from './support/layout-studio-handle';

// The list of a creator's layouts: what /create-layout shows when its address names no layout.
// Open, rename, delete with a confirmation, and a new layout, blank or from the sample. The layout
// routes are stood in for (the E2E server has no database behind it): what is checked is what the
// page draws, what it sends, and that the list and the studio hand the page to each other.
//
// In the `chromium-webgl` project with layout-studio.spec.ts (playwright.config.ts): opening a
// layout from the list draws the studio's 3D view.

const AUTH_COOKIE = { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' };
const COLD_PAGE = { timeout: 90_000 };
const EVIDENCE_DIR = process.env.LAYOUT_STUDIO_EVIDENCE_DIR;

test.use({ video: EVIDENCE_DIR ? { mode: 'on', size: { width: 1440, height: 900 } } : 'off' });

type Stored = { title: string; docVersion: number; doc: unknown; updatedAt: string; summary: { scenes: number; shots: number; subjects: number } };
/** `key` is the request's Idempotency-Key, on the calls that sent one. */
type Call = { method: string; path: string; body: Record<string, unknown> | null; key?: string };

interface LayoutServer {
  calls: Call[];
  stored: Map<string, Stored>;
  limit: number;
  /** How long a save's answer is held back, to keep one in flight. */
  holdSaveMs: number;
  /** A create is stored at once and answered only when this settles, to keep one in flight. */
  holdCreate: Promise<void> | null;
  /** Saves the server refused as made from an old version. */
  conflicts: number;
}

const MINUTE = 60_000;

/** `/api/layouts` as the real routes answer it: the list newest first, a rename, a delete, a create and a save. */
async function standInLayoutServer(page: Page): Promise<LayoutServer> {
  const server: LayoutServer = { calls: [], stored: new Map(), limit: 50, holdSaveMs: 0, holdCreate: null, conflicts: 0 };
  let created = 0;
  // The layout each create key made: a create sent again under its key answers that layout, as
  // the real route does (200, `replayed`), and makes no second one.
  const madeByKey = new Map<string, string>();
  await page.route(/\/api\/layouts(\/[^/?]+)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3] ?? null;
    // As the real routes: they know the account by this header alone, and read no cookie.
    if (request.headers().authorization !== 'Bearer e2e-access-token') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Unauthorized', code: 'UNAUTHORIZED' }) });
    }
    const body = ['GET', 'DELETE'].includes(request.method()) ? null : (request.postDataJSON() as Record<string, unknown>);
    const key = request.headers()['idempotency-key'] ?? null;
    server.calls.push({ method: request.method(), path: new URL(request.url()).pathname, body, ...(key ? { key } : {}) });
    const json = (status: number, answer: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(answer) });
    const now = () => new Date().toISOString();

    if (!id && request.method() === 'GET') {
      const layouts = [...server.stored.entries()]
        .map(([layoutId, layout]) => ({ id: layoutId, title: layout.title, docVersion: layout.docVersion, summary: layout.summary, createdAt: layout.updatedAt, updatedAt: layout.updatedAt }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return json(200, { layouts, limit: server.limit });
    }
    if (!id && request.method() === 'POST') {
      const madeBefore = key ? madeByKey.get(key) : undefined;
      const before = madeBefore ? server.stored.get(madeBefore) : undefined;
      if (madeBefore && before) return json(200, { layout: { id: madeBefore, title: before.title, docVersion: before.docVersion }, replayed: true });
      const newId = `e2e-layout-${++created}`;
      // Stored before the answer is held back: a page that goes away meanwhile has still made it.
      server.stored.set(newId, { title: String(body?.title ?? ''), docVersion: 1, doc: body?.doc, updatedAt: now(), summary: { scenes: 1, shots: 1, subjects: 0 } });
      if (key) madeByKey.set(key, newId);
      if (server.holdCreate) await server.holdCreate;
      // The page that asked may be gone by now (a reload): there is nobody to answer.
      return json(201, { layout: { id: newId, title: body?.title ?? '', docVersion: 1 } }).catch(() => undefined);
    }
    const layout = id ? server.stored.get(id) : undefined;
    if (!id || !layout) return json(404, { error: 'This layout was not found.', code: 'LAYOUT_NOT_FOUND' });
    if (request.method() === 'GET') return json(200, { layout: { id, title: layout.title, docVersion: layout.docVersion, doc: layout.doc } });
    if (request.method() === 'DELETE') {
      server.stored.delete(id);
      return json(200, { deleted: true });
    }
    if (request.method() === 'PATCH') {
      if (server.holdSaveMs > 0) await new Promise((resolve) => setTimeout(resolve, server.holdSaveMs));
      if (body?.docVersion !== layout.docVersion) {
        server.conflicts += 1;
        return json(409, { error: 'The layout has newer changes. Reload it and try again.', code: 'LAYOUT_VERSION_CONFLICT', docVersion: layout.docVersion });
      }
      layout.docVersion += 1;
      layout.updatedAt = now();
      if (typeof body.title === 'string') layout.title = body.title;
      if (body.doc !== undefined) layout.doc = body.doc;
      return json(200, { layout: { id, title: layout.title, docVersion: layout.docVersion, summary: layout.summary, updatedAt: layout.updatedAt } });
    }
    return json(400, { error: 'Not handled by the stand-in.', code: 'LAYOUT_REQUEST_INVALID' });
  });
  return server;
}

async function saveEvidence(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

const entityCount = (page: Page) =>
  askStudio(page, (studio) => (studio.state().doc as { scenes: { entities: unknown[] }[] }).scenes[0].entities.length);
const rows = (page: Page) => page.locator('[data-layout-row]');
const studioReady = (page: Page) => page.locator('canvas[data-layout-studio-canvas][data-ready="true"]');

/** The sample's document, taken from a studio opened on it: what a stored layout holds. */
async function sampleDoc(page: Page): Promise<unknown> {
  await page.goto('/create-layout?new=sample', { timeout: 0 });
  await expect(studioReady(page)).toBeVisible(COLD_PAGE);
  return askStudio(page, (studio) => structuredClone(studio.state().doc));
}

async function seed(page: Page, server: LayoutServer): Promise<void> {
  const doc = await sampleDoc(page);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  server.stored.set('layout-rooftop', { title: 'Rooftop chase', docVersion: 6, doc, updatedAt: ago(12 * MINUTE), summary: { scenes: 1, shots: 1, subjects: 3 } });
  server.stored.set('layout-kitchen', { title: 'Kitchen two-shot', docVersion: 2, doc, updatedAt: ago(3 * 60 * MINUTE), summary: { scenes: 1, shots: 1, subjects: 2 } });
  server.stored.set('layout-pier', { title: 'Pier at dusk', docVersion: 9, doc, updatedAt: ago(20 * 24 * 60 * MINUTE), summary: { scenes: 1, shots: 1, subjects: 1 } });
  server.calls.length = 0;
}

test.describe("Layout Studio's list of layouts", () => {
  test.beforeEach(async ({ page }) => {
    await page.context().addCookies([AUTH_COOKIE]);
  });

  test('lists the creator’s layouts newest first, and fetches none of the studio to do it', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const server = await standInLayoutServer(page);
    await seed(page, server);

    // The same page (two open pages reload each other after a dev compile), on a new document: the
    // scripts this document asks for are counted from here.
    const list = page;
    const listServer = server;
    const scripts: string[] = [];
    list.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push(request.url());
    });
    await list.goto('/create-layout', { timeout: 0 });
    await expect(list.getByRole('heading', { level: 1, name: 'Your layouts' })).toBeVisible(COLD_PAGE);
    await expect(rows(list)).toHaveCount(3, COLD_PAGE);
    await expect(rows(list).nth(0)).toContainText('Rooftop chase');
    await expect(rows(list).nth(0)).toContainText('3 subjects · 1 shot · Edited 12 minutes ago');
    await expect(rows(list).nth(1)).toContainText('Kitchen two-shot');
    await expect(rows(list).nth(1)).toContainText('Edited 3 hours ago');
    await expect(rows(list).nth(2)).toContainText('Pier at dusk');
    await expect(rows(list).nth(2)).toContainText('1 subject · 1 shot · Edited ');
    await expect(list.locator('[data-layout-count]')).toHaveText('3 of 50');
    await expect(rows(list).nth(0).getByRole('link')).toHaveAttribute('href', '/create-layout?id=layout-rooftop');
    const fresh = list.getByRole('group', { name: 'New layout' });
    await expect(fresh.getByRole('link', { name: 'Blank layout' })).toHaveAttribute('href', '/create-layout?new=blank');
    await expect(fresh.getByRole('link', { name: 'Start from the sample' })).toHaveAttribute('href', '/create-layout?new=sample');
    // No canvas, and none of the studio's code: the list needs neither.
    await expect(list.locator('canvas')).toHaveCount(0);
    expect(scripts.filter((url) => /LayoutStudioClient|blockout|three/i.test(url))).toEqual([]);
    // The list is all it read (twice here: React runs an effect twice in development).
    expect(listServer.calls.length).toBeGreaterThan(0);
    expect(listServer.calls.every((call) => call.method === 'GET' && call.path === '/api/layouts')).toBe(true);
    await saveEvidence(list, '17-layouts-list');
    expect(pageErrors).toEqual([]);
  });

  test('renames a layout in its row, and asks before deleting one', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await seed(page, server);
    await page.goto('/create-layout', { timeout: 0 });
    await expect(rows(page)).toHaveCount(3, COLD_PAGE);

    // Rename: the row becomes a field holding the name.
    await page.getByRole('button', { name: 'Rename Pier at dusk' }).click();
    const field = page.getByRole('textbox', { name: 'Name' });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Pier at dusk');
    await field.fill('   ');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'Give the layout a name.' })).toBeVisible();
    expect(server.calls.filter((call) => call.method === 'PATCH')).toEqual([]);
    await field.fill('Pier, first light');
    await saveEvidence(page, '18-layouts-rename');
    await field.press('Enter');
    await expect(field).toHaveCount(0);
    // The renamed layout is the one changed last, so it is listed first.
    await expect(rows(page).nth(0)).toContainText('Pier, first light');
    await expect(rows(page).nth(0)).toContainText('Edited just now');
    await expect(page.getByRole('button', { name: 'Rename Pier, first light' })).toBeFocused();
    expect(server.calls.filter((call) => call.method === 'PATCH')).toEqual([
      { method: 'PATCH', path: '/api/layouts/layout-pier', body: { docVersion: 9, title: 'Pier, first light' } },
    ]);
    expect(server.stored.get('layout-pier')).toMatchObject({ title: 'Pier, first light', docVersion: 10 });

    // Escape puts a rename down without a request.
    await page.getByRole('button', { name: 'Rename Kitchen two-shot' }).click();
    await page.getByRole('textbox', { name: 'Name' }).fill('Something else');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveCount(0);
    await expect(rows(page).filter({ hasText: 'Kitchen two-shot' })).toHaveCount(1);

    // Delete: asked first, in the app's own dialog, in words that say what is lost.
    await page.getByRole('button', { name: 'Delete Kitchen two-shot' }).click();
    const question = page.getByRole('alertdialog');
    await expect(question).toContainText('Delete “Kitchen two-shot”?');
    await expect(question).toContainText('The layout and its saved versions are deleted. This can’t be undone.');
    await saveEvidence(page, '19-layouts-delete-confirm');
    await question.getByRole('button', { name: 'Keep it' }).click();
    await expect(question).toHaveCount(0);
    await expect(rows(page)).toHaveCount(3);
    expect(server.calls.filter((call) => call.method === 'DELETE')).toEqual([]);

    await page.getByRole('button', { name: 'Delete Kitchen two-shot' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete layout' }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).filter({ hasText: 'Kitchen two-shot' })).toHaveCount(0);
    await expect(page.locator('[data-layout-count]')).toHaveText('2 of 50');
    expect(server.calls.filter((call) => call.method === 'DELETE')).toEqual([{ method: 'DELETE', path: '/api/layouts/layout-kitchen', body: null }]);
    expect(server.stored.has('layout-kitchen')).toBe(false);
    await saveEvidence(page, '20-layouts-after-delete');
  });

  test('opens a layout from the list, and the studio leads back with what was changed already stored', async ({ page }) => {
    test.setTimeout(120_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const server = await standInLayoutServer(page);
    await seed(page, server);
    await page.goto('/create-layout', { timeout: 0 });
    await expect(rows(page)).toHaveCount(3, COLD_PAGE);

    // A press on a row is a navigation inside the app: the studio opens the layout the row named.
    await rows(page).filter({ hasText: 'Kitchen two-shot' }).getByRole('link').click();
    await expect(page).toHaveURL(/\/create-layout\?id=layout-kitchen$/);
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('Kitchen two-shot');
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Saved');
    expect(await askStudio(page, (studio) => studio.state())).toMatchObject({ layoutId: 'layout-kitchen', docVersion: 2 });

    // An edit, and straight back before the save's pause is over.
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    await page.getByLabel('Name', { exact: true }).fill('CHEF');
    await page.getByLabel('Name', { exact: true }).press('Enter');
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Unsaved changes');
    await page.getByRole('link', { name: 'Your layouts' }).click();
    await expect(page).toHaveURL(/\/create-layout$/);
    await expect(rows(page)).toHaveCount(3);
    // The save went first, so the list that was then read shows the layout as just changed, first.
    const afterOpen = server.calls.slice(server.calls.findIndex((call) => call.method === 'PATCH'));
    expect(afterOpen.map((call) => `${call.method} ${call.path}`).slice(0, 2)).toEqual(['PATCH /api/layouts/layout-kitchen', 'GET /api/layouts']);
    expect(afterOpen.slice(1).every((call) => call.method === 'GET' && call.path === '/api/layouts')).toBe(true);
    await expect(rows(page).nth(0)).toContainText('Kitchen two-shot');
    await expect(rows(page).nth(0)).toContainText('Edited just now');
    expect(server.stored.get('layout-kitchen')!.docVersion).toBe(3);
    // The studio is gone with its canvas.
    await expect(page.locator('canvas')).toHaveCount(0);

    // Back in the browser opens the layout again, as it was stored.
    await page.goBack();
    await expect(page).toHaveURL(/\/create-layout\?id=layout-kitchen$/);
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);
    await expect(page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'CHEF' })).toBeVisible();

    // Back again in the middle of a save: what was changed while it flew is stored too. The second
    // save has to be made from the version the first one reached, though the studio is gone by then.
    const kenji = () =>
      (server.stored.get('layout-kitchen')!.doc as { scenes: { entities: { id: string; label?: { text: string } }[] }[] }).scenes[0].entities.find(
        (entity) => entity.id === 'kenji',
      )?.label?.text;
    server.holdSaveMs = 1500;
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'CHEF' }).click();
    const name = page.getByLabel('Name', { exact: true });
    const firstSave = page.waitForRequest((request) => request.method() === 'PATCH' && request.url().endsWith('/api/layouts/layout-kitchen'));
    await name.fill('SOUS');
    await name.press('Enter');
    await firstSave;
    await name.fill('COOK');
    await name.press('Enter');
    await page.goBack();
    await expect(page).toHaveURL(/\/create-layout$/);
    await expect.poll(kenji, { timeout: 15_000 }).toBe('COOK');
    expect(server.conflicts).toBe(0);
    expect(server.stored.get('layout-kitchen')!.docVersion).toBe(5);
    expect(server.calls.filter((call) => call.method === 'PATCH').map((call) => call.body?.docVersion)).toEqual([2, 3, 4]);
    // And the list this Back opened waited for those saves: it was read after the last of them,
    // so its first row is the layout as it now is, not as it was when Back was pressed.
    await expect(rows(page)).toHaveCount(3, { timeout: 15_000 });
    const lastSave = server.calls.map((call) => call.method).lastIndexOf('PATCH');
    expect(server.calls.slice(lastSave + 1).some((call) => call.method === 'GET' && call.path === '/api/layouts')).toBe(true);
    await expect(rows(page).nth(0)).toContainText('Kitchen two-shot');
    await expect(rows(page).nth(0)).toContainText('Edited just now');
    server.holdSaveMs = 0;
    expect(pageErrors).toEqual([]);
  });

  test('starts a blank layout, which is kept from its first change without the studio starting over', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    await page.goto('/create-layout', { timeout: 0 });
    // Nothing kept yet: the page says so, and offers the sample first.
    await expect(page.getByRole('heading', { name: 'No layouts yet' })).toBeVisible(COLD_PAGE);
    const fresh = page.getByRole('group', { name: 'New layout' });
    await expect(fresh.getByRole('link')).toHaveText(['Start from the sample', 'Blank layout']);
    await saveEvidence(page, '21-layouts-empty');

    await fresh.getByRole('link', { name: 'Blank layout' }).click();
    await expect(page).toHaveURL(/\/create-layout\?new=blank$/, COLD_PAGE);
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('Untitled layout');
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('New layout');
    expect(await entityCount(page)).toBe(0);
    // Looking stores nothing.
    expect(server.calls.filter((call) => call.method === 'POST')).toEqual([]);
    await saveEvidence(page, '22-layout-blank');

    // The canvas is marked, to tell whether the studio is the same one after its address changes.
    await page.evaluate(() => {
      (document.querySelector('canvas[data-layout-studio-canvas]') as HTMLCanvasElement & { kept?: boolean }).kept = true;
    });
    // The first change: someone is added, in the middle of the view.
    await page.locator('[data-layout-studio-library] [data-asset]').first().click();
    await page.locator('[data-layout-studio-armed]').getByRole('button', { name: 'Add it in the middle of the view' }).click();
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Saved', { timeout: 15_000 });
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);
    expect(server.calls.filter((call) => call.method === 'POST')).toHaveLength(1);
    expect(server.calls.find((call) => call.method === 'POST')!.body).toMatchObject({ title: 'Untitled layout' });
    // The address changed under the studio; the studio did not start over.
    expect(
      await page.evaluate(() => (document.querySelector('canvas[data-layout-studio-canvas]') as HTMLCanvasElement & { kept?: boolean }).kept === true),
    ).toBe(true);
    expect(await entityCount(page)).toBe(1);
    await expect(page.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled', 'true');

    // And it is in the list.
    await page.getByRole('link', { name: 'Your layouts' }).click();
    await expect(rows(page)).toHaveCount(1, COLD_PAGE);
    await expect(rows(page).first()).toContainText('Untitled layout');
  });

  test('a new layout reloaded while its first save is on its way opens that layout, not a second one', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    await page.goto('/create-layout', { timeout: 0 });
    // A sign only the page's script gives, before the press: the link is in the server's HTML.
    await expect(page.getByRole('heading', { name: 'No layouts yet' })).toBeVisible(COLD_PAGE);
    await page.getByRole('group', { name: 'New layout' }).getByRole('link', { name: 'Blank layout' }).click();
    // The studio's code may be compiled for the first time by this press: the address changes
    // only once that is done, which a runner's first visit has taken longer than the usual wait.
    await expect(page).toHaveURL(/\/create-layout\?new=blank$/, COLD_PAGE);
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);

    // The first change, and its create held on the server: the page says Saving, and is reloaded.
    // Held until the page is back and not for a time: a slow runner once took longer over the
    // refresh below than the 8 s this had, and a create that lands before the reload leaves the
    // page on the layout's own address, with nothing to ask for again.
    let answerCreate!: () => void;
    server.holdCreate = new Promise<void>((resolve) => { answerCreate = resolve; });
    const create = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/layouts'));
    await page.locator('[data-layout-studio-library] [data-asset]').first().click();
    await page.locator('[data-layout-studio-armed]').getByRole('button', { name: 'Add it in the middle of the view' }).click();
    const sent = await create;
    const key = sent.headers()['idempotency-key'];
    expect(key).toBeTruthy();
    await expect(page).toHaveURL(/\/create-layout\?new=blank$/);
    // The key is on the entry's state. Next writes an entry's state again, without what others
    // put there, after a refresh (and at other moments of its own: a CI run lost the key before
    // this reload with no refresh asked for). Asked for here, so the test meets that every time:
    // the key has to come back from the entry itself, whatever became of its state.
    const keyOnState = () => page.evaluate(() => typeof (history.state as { layoutStudioCreate?: unknown } | null)?.layoutStudioCreate === 'string');
    expect(await keyOnState()).toBe(true);
    await page.evaluate(() => (window as unknown as { next: { router: { refresh(): void } } }).next.router.refresh());
    await expect.poll(keyOnState, { timeout: 45_000 }).toBe(false);
    await expect(page).toHaveURL(/\/create-layout\?new=blank$/);
    await page.reload({ timeout: 0 });
    answerCreate();

    // The same entry, opened again: the studio asks by the create's key and opens what it made.
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/, COLD_PAGE);
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Saved');
    // The work is there, and there is one layout.
    expect(await entityCount(page)).toBe(1);
    expect(server.stored.size).toBe(1);
    const creates = server.calls.filter((call) => call.method === 'POST');
    expect(creates.map((call) => call.key)).toEqual([key, key]);

    // A change now is a save of that layout, not a create.
    await page.locator('[data-layout-studio-library] [data-asset]').first().click();
    await page.locator('[data-layout-studio-armed]').getByRole('button', { name: 'Add it in the middle of the view' }).click();
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Saved', { timeout: 15_000 });
    expect(server.calls.filter((call) => call.method === 'POST')).toHaveLength(2);
    expect(server.stored.size).toBe(1);
    expect(await entityCount(page)).toBe(2);
  });

  test('a layout that cannot be stored can still be left, by the bar and by Back, once the question is answered', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    await seed(page, server);
    // Every save of this layout is turned down: the account's storage is full.
    await page.route(/\/api\/layouts\/layout-kitchen$/, async (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      return route.fulfill({ status: 413, contentType: 'application/json', body: JSON.stringify({ error: 'Your layouts have filled their storage.', code: 'LAYOUT_STORAGE_FULL' }) });
    });
    await page.goto('/create-layout', { timeout: 0 });
    await rows(page).filter({ hasText: 'Kitchen two-shot' }).getByRole('link').click();
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    await page.getByLabel('Name', { exact: true }).fill('CHEF');
    await page.getByLabel('Name', { exact: true }).press('Enter');
    await expect(page.locator('[data-layout-studio-save]')).toContainText('Not saved', { timeout: 15_000 });
    await saveEvidence(page, '23-save-refused-notice');

    // The bar's link asks, and stays on a no.
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Leave without saving?' });
    await page.getByRole('link', { name: 'Your layouts' }).click();
    await expect(question).toBeVisible();
    await saveEvidence(page, '24-leave-prompt-from-the-bar');
    await question.getByRole('button', { name: 'Stay' }).click();
    await expect(question).toHaveCount(0);
    await expect(page).toHaveURL(/\/create-layout\?id=layout-kitchen$/);

    // Back asks the same, and stays on a no.
    await page.goBack();
    await expect(question).toBeVisible();
    await saveEvidence(page, '25-leave-prompt-from-back');
    await question.getByRole('button', { name: 'Stay' }).click();
    await expect(page).toHaveURL(/\/create-layout\?id=layout-kitchen$/);
    await expect(studioReady(page)).toBeVisible();

    // And on a yes the link leads to the list, where a layout can be deleted to make room.
    await page.getByRole('link', { name: 'Your layouts' }).click();
    await question.getByRole('button', { name: 'Leave without saving' }).click();
    await expect(page).toHaveURL(/\/create-layout$/);
    await expect(rows(page)).toHaveCount(3, { timeout: 15_000 });
  });

  // Inferred by the review of the whole feature (2026-12-24) and never seen. A new layout whose
  // first save fails has the leave question's entry on top of history while its address still says
  // `?new=`. When the save lands, the address that names the layout is written on that top entry
  // alone: the page's own entry under it keeps the old address. Back with unsaved work steps onto
  // that entry before the question is asked, and an address the studio does not show is another
  // layout to the page.
  test('a new layout whose first save failed and then landed is asked about at Back, and keeps its work on a no', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    // The server is down for the first create, and later for every save, when the test says so.
    const down = { creates: 1, saves: false };
    await page.route(/\/api\/layouts(\/[^/?]+)?$/, async (route) => {
      const method = route.request().method();
      const fails = (method === 'POST' && down.creates > 0 && (down.creates -= 1) >= 0) || (method === 'PATCH' && down.saves);
      if (!fails) return route.fallback();
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to save the layout.', code: 'LAYOUT_STORAGE_FAILED' }) });
    });
    const outline = page.locator('[data-layout-studio-outline]');
    const save = page.locator('[data-layout-studio-save]');
    const rename = async (from: string, to: string) => {
      const row = outline.getByRole('button', { name: from });
      if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
      await page.getByLabel('Name', { exact: true }).fill(to);
      await page.getByLabel('Name', { exact: true }).press('Enter');
      await expect(outline.getByRole('button', { name: to })).toBeVisible();
    };

    await page.goto('/create-layout', { timeout: 0 });
    await page.getByRole('group', { name: 'New layout' }).getByRole('link', { name: 'Start from the sample' }).click();
    await expect(page).toHaveURL(/\/create-layout\?new=sample$/);
    await expect(studioReady(page)).toBeVisible(COLD_PAGE);

    // The first change is not stored: the create fails, and leaving is now asked about.
    await rename('KENJI', 'CHEF');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'failed', { timeout: 15_000 });
    // Sent again, it lands, and the address names the layout.
    await save.getByRole('button', { name: 'Save again' }).click();
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);

    // A later change that cannot be stored, and Back.
    down.saves = true;
    await rename('AMARA', 'GUEST');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'failed', { timeout: 15_000 });
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Leave without saving?' });
    await page.goBack();
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Stay' }).click();
    await expect(question).toHaveCount(0);
    // The same studio, on its own address, with what was not stored still in it.
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);
    await expect(studioReady(page)).toBeVisible();
    await expect(outline.getByRole('button', { name: 'GUEST' })).toBeVisible();
    await expect(outline.getByRole('button', { name: 'CHEF' })).toBeVisible();
    expect(await askStudio(page, (studio) => studio.state().layoutId)).toBe('e2e-layout-1');
    // No second layout was made on the way.
    expect(server.stored.size).toBe(1);

    // Stored again, one Back leaves for the list, and asks nothing.
    down.saves = false;
    await save.getByRole('button', { name: 'Save again' }).click();
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    await page.goBack();
    await expect(page).toHaveURL(/\/create-layout$/);
    await expect(rows(page)).toHaveCount(1, { timeout: 15_000 });
    await expect(question).toHaveCount(0);
    expect(server.stored.size).toBe(1);

    // Forward from the list, onto the entry that said "new" and then the one that named the
    // layout: each opens that layout as it was stored, the first taking its address as it does,
    // and no second layout is made.
    for (const entry of ['the page’s own', 'the leave question’s']) {
      await page.goForward();
      await expect(page, entry).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);
      await expect(studioReady(page)).toBeVisible(COLD_PAGE);
      await expect(outline.getByRole('button', { name: 'GUEST' })).toBeVisible({ timeout: 15_000 });
      await expect(outline.getByRole('button', { name: 'CHEF' })).toBeVisible();
      expect(await askStudio(page, (studio) => studio.state().layoutId)).toBe('e2e-layout-1');
    }
    expect(server.stored.size).toBe(1);
  });
});
