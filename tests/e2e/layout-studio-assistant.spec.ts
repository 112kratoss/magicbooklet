import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

// The chat assistant in Layout Studio, in a browser: its panel over the 3D view, a message that
// changes the layout and is taken as one step of Undo, what it cost, and a message there are no
// credits for. The layout routes and the assistant's are stood in for (the E2E server has no
// database and asks no model): what is checked is what the page draws and what it sends.
//
// In the `chromium-webgl` project with the studio's other specs (playwright.config.ts). The
// studio offers the assistant wherever its price is set (`layoutAssistantIsOffered`), which it is;
// this server's pages are offered it in any case, so the spec also holds with the price taken away.

const AUTH_COOKIE = { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' };
const COLD_PAGE = { timeout: 90_000 };
const EVIDENCE_DIR = process.env.LAYOUT_STUDIO_EVIDENCE_DIR;

test.use({ video: EVIDENCE_DIR ? { mode: 'on', size: { width: 1440, height: 900 } } : 'off' });

type Doc = { scenes: Array<{ entities: Array<{ id: string; transform: { position: { x: number; y: number; z: number } } }> }> };
// The handle the studio attaches for its specs (layout-studio.spec.ts declares all of it, on
// `Window`): read here as the few fields this spec needs, with the document's shape.
type StudioState = { doc: Doc | null; layoutId: string | null; docVersion: number; saveState: string; canUndo: boolean };
type Call = { method: string; path: string; body: Record<string, unknown> | null; key?: string };

interface Server {
  calls: Call[];
  layout: { id: string; title: string; docVersion: number; doc: Doc } | null;
  /** What the assistant's route answers next: given the request, an answer and its status. */
  assistant: Array<(body: Record<string, unknown>, server: Server) => Promise<{ status: number; body: unknown }> | { status: number; body: unknown }>;
}

/** `/api/layouts` with one layout, and its assistant: each answers as the real route does. */
async function standIn(page: Page): Promise<Server> {
  const server: Server = { calls: [], layout: null, assistant: [] };
  const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route(/\/api\/layouts(\/[^?]*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const parts = new URL(request.url()).pathname.split('/');
    const id = parts[3] ?? null;
    const body = request.method() === 'GET' ? null : (request.postDataJSON() as Record<string, unknown>);
    const key = request.headers()['idempotency-key'];
    server.calls.push({ method: request.method(), path: new URL(request.url()).pathname, body, ...(key ? { key } : {}) });
    if (!id && request.method() === 'POST') {
      server.layout = { id: 'e2e-layout-1', title: String(body?.title ?? ''), docVersion: 1, doc: body?.doc as Doc };
      return json(route, 201, { layout: { id: server.layout.id, title: server.layout.title, docVersion: 1 } });
    }
    const layout = server.layout;
    if (!layout || id !== layout.id) return json(route, 404, { error: 'This layout was not found.', code: 'LAYOUT_NOT_FOUND' });
    if (parts[4] === 'assistant' && request.method() === 'POST') {
      const next = server.assistant.shift();
      if (!next) return json(route, 500, { error: 'The stand-in was not told what to answer.', code: 'LAYOUT_ASSISTANT_FAILED' });
      const answer = await next(body ?? {}, server);
      return json(route, answer.status, answer.body);
    }
    if (parts[4] !== undefined) return json(route, 404, { error: 'Not handled by the stand-in.', code: 'LAYOUT_NOT_FOUND' });
    if (request.method() === 'GET') return json(route, 200, { layout: { ...layout } });
    if (request.method() === 'PATCH') {
      if (body?.docVersion !== layout.docVersion) return json(route, 409, { error: 'The layout has newer changes.', code: 'LAYOUT_VERSION_CONFLICT', docVersion: layout.docVersion });
      layout.docVersion += 1;
      if (body.doc !== undefined) layout.doc = body.doc as Doc;
      return json(route, 200, { layout: { id: layout.id, title: layout.title, docVersion: layout.docVersion } });
    }
    return json(route, 400, { error: 'Not handled by the stand-in.', code: 'LAYOUT_REQUEST_INVALID' });
  });
  return server;
}

/** The stored layout with Kenji two metres along x: what a real edit would have saved, as one more version. */
function moveKenji(server: Server): { docVersion: number; doc: Doc; title: string; id: string } {
  const layout = server.layout!;
  const doc = JSON.parse(JSON.stringify(layout.doc)) as Doc;
  const kenji = doc.scenes[0].entities.find((entity) => entity.id === 'kenji')!;
  kenji.transform.position.x += 2;
  layout.doc = doc;
  layout.docVersion += 1;
  return { ...layout };
}

const state = (page: Page): Promise<StudioState> =>
  page.evaluate(() => (window as unknown as { __layoutStudioTest: { state(): StudioState } }).__layoutStudioTest.state());
const kenjiX = async (page: Page) => (await state(page)).doc!.scenes[0].entities.find((entity) => entity.id === 'kenji')!.transform.position.x;

async function saveEvidence(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

test.describe('Layout Studio: the assistant', () => {
  test('a message changes the layout as one step of Undo, says what it cost, and a message with no credits for it offers a top-up', async ({ page, context }) => {
    test.setTimeout(240_000);
    await context.addCookies([AUTH_COOKIE]);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const server = await standIn(page);

    await page.goto('/create-layout?new=sample', COLD_PAGE);
    // Set by the view after its first frame: the page has hydrated and the studio's chunk has run.
    await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible(COLD_PAGE);
    await page.waitForFunction(() => '__layoutStudioTest' in window, null, { timeout: 30_000 });

    // The way in is a switch in the studio's bar; the panel is a region over the view, not a dialog.
    const toggle = page.getByRole('button', { name: 'Assistant', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.click();
    const panel = page.getByRole('region', { name: 'Assistant' });
    await expect(panel).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const field = panel.getByRole('textbox', { name: 'Message the assistant' });
    await expect(field).toBeFocused();

    // It stands inside the view, clear of the view's own switch above it, and leaves most of the view in sight.
    const canvas = page.locator('canvas[data-layout-studio-canvas]');
    const [box, view, viewSwitch] = await Promise.all([panel.boundingBox(), canvas.boundingBox(), page.getByRole('radio', { name: 'Free view' }).boundingBox()]);
    expect(box!.x).toBeGreaterThanOrEqual(view!.x);
    expect(box!.y + box!.height).toBeLessThanOrEqual(view!.y + view!.height + 1);
    expect(box!.y).toBeGreaterThanOrEqual(viewSwitch!.y + viewSwitch!.height);
    expect(box!.width * box!.height).toBeLessThan(view!.width * view!.height * 0.4);
    await saveEvidence(page, '30-assistant-open');

    // A message: held on its way back, so the page is seen while it waits.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.assistant.push(async (_body, now) => {
      await held;
      const layout = moveKenji(now);
      return {
        status: 200,
        body: { outcome: 'applied', reply: 'Kenji stands two metres further along.', applied: ['Moved KENJI'], docVersion: layout.docVersion, layout, problems: [], charge: { credits: 2, remainingCredits: 498 } },
      };
    });
    const before = await kenjiX(page);
    await field.fill('Move Kenji two metres to the right.');
    await field.press('Enter');
    await expect(panel).toHaveAttribute('data-layout-studio-assistant', 'working');
    await expect(panel.getByText('Working on it…')).toBeVisible();
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled();
    // Undo waits with it: the answer is a change to the layout as it was asked about.
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveAttribute('aria-disabled', 'true');
    await saveEvidence(page, '31-assistant-working');

    // The sample was stored first, and the message names the version it was stored at and the open shot.
    await expect.poll(() => server.calls.filter((call) => call.path.endsWith('/assistant')).length).toBe(1);
    const asked = server.calls.filter((call) => call.method === 'POST');
    expect(asked.map((call) => call.path)).toEqual(['/api/layouts', '/api/layouts/e2e-layout-1/assistant']);
    expect(asked[1].body).toEqual({ message: 'Move Kenji two metres to the right.', docVersion: 1, shotId: 'shot-1', history: [] });
    expect(asked[1].key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    // The app's provider renders again while the message is still being answered: its balance is
    // told a new figure, as it is when the tab comes back or a purchase lands. The studio stays
    // held and goes on saying so. (Page review of 1153: that render stopped and restarted the
    // assistant, so "Working on it…" went and every edit was open again mid-message.)
    await page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: 432 } }));
      window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: 433 } }));
    });
    // Nothing is waited for but the render itself: two frames after the events.
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect(panel).toHaveAttribute('data-layout-studio-assistant', 'working');
    await expect(panel.getByText('Working on it…')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveAttribute('aria-disabled', 'true');

    release();
    await expect(panel).toHaveAttribute('data-layout-studio-assistant', 'idle');
    const answer = panel.locator('[data-layout-assistant-entry="assistant"]').last();
    await expect(answer).toContainText('Kenji stands two metres further along.');
    await expect(answer).toContainText('What changed (1)');
    await expect(answer.locator('[data-layout-assistant-cost]')).toHaveText('2 credits');
    // Taken in place: the layout is the server's new version, saved, and the bar says whose change it was.
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText('Changed by the assistant');
    await expect.poll(() => kenjiX(page)).toBeCloseTo(before + 2, 5);
    expect(await state(page)).toMatchObject({ layoutId: 'e2e-layout-1', docVersion: 2, saveState: 'saved', canUndo: true });
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);
    await saveEvidence(page, '32-assistant-answered');

    // One step of Undo takes the whole change back, and that is stored from the assistant's version on.
    await answer.getByRole('button', { name: 'Undo this' }).click();
    await expect.poll(() => kenjiX(page)).toBeCloseTo(before, 5);
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText('Undid: Changed by the assistant');
    await expect.poll(() => server.calls.filter((call) => call.method === 'PATCH').length, { timeout: 15_000 }).toBe(1);
    expect(server.calls.find((call) => call.method === 'PATCH')!.body).toMatchObject({ docVersion: 2 });
    await expect.poll(async () => (await state(page)).docVersion).toBe(3);
    // The step it offered back is no longer the newest: it is not offered twice.
    await expect(answer.getByRole('button', { name: 'Undo this' })).toHaveCount(0);

    // A message there are no credits for: the page offers a top-up, and the message can be sent again.
    server.assistant.push(() => ({ status: 402, body: { error: 'You are out of credits.', code: 'INSUFFICIENT_CREDITS', requiredCredits: 1, remainingCredits: 0 } }));
    await field.fill('Now make him wave.');
    await panel.getByRole('button', { name: 'Send' }).click();
    // The sheet is a dialog over the page: while it is open the studio behind it is not in the
    // accessibility tree, so it is looked at first, and the panel once it is closed.
    const topUp = page.getByRole('dialog', { name: 'Top up credits' });
    await expect(topUp).toBeVisible({ timeout: 30_000 });
    // Opened for no run: a message costs what it uses, which is not known before it is asked.
    await expect(topUp).toContainText('Everything you set up stays on this page.');
    await expect(topUp).not.toContainText('This run costs');
    await saveEvidence(page, '33-assistant-out-of-credits');
    await page.keyboard.press('Escape');
    await expect(topUp).toHaveCount(0);
    const refused = panel.locator('[data-layout-assistant-entry="assistant"][data-tone="refused"]');
    await expect(refused).toContainText('You are out of credits. Top up, then send it again.');
    await expect(refused.getByRole('button', { name: 'Try again' })).toBeVisible();
    // The second message carried the conversation: what was asked, and what was answered.
    const second = server.calls.filter((call) => call.path.endsWith('/assistant'))[1];
    expect(second.body).toMatchObject({
      message: 'Now make him wave.',
      docVersion: 3,
      history: [
        { role: 'user', text: 'Move Kenji two metres to the right.' },
        { role: 'assistant', text: 'Kenji stands two metres further along.' },
      ],
    });
    expect(second.key).not.toBe(asked[1].key);
    await saveEvidence(page, '34-assistant-refused-entry');

    // Escape in the panel closes it and gives the focus back to its switch.
    await field.focus();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    // Opened again, the conversation is still there: it belongs to the studio, not to the panel.
    await toggle.click();
    await expect(panel.locator('[data-layout-assistant-entry]')).toHaveCount(4);

    expect(pageErrors).toEqual([]);
  });
});
