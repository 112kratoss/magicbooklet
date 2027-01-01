import path from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import project from './fixtures/project-post.json';

// A project (owner, 2026-12-23): up to fifty of a creator's own creations as shots in play order,
// under one final cut. What only a real browser shows: a shot carried by its handle to either end of
// a list longer than the window (the first version never reached them, and hid the shot behind the
// save bar), a finger that drags instead of scrolling, the open shot in the address with Back closing
// it, and nothing wider than a phone.
//
// A new project's editor reads everything from the browser, answered here. The page, and the project
// an editor opens on, are read by the server, which support/supabase-server-stub.cjs answers from
// fixtures/project-post.json.

const COLD_PAGE = { timeout: 45_000 };
test.describe.configure({ timeout: 150_000 });

const PICTURE = path.join(__dirname, 'fixtures/red.png');
const PHONE = { width: 375, height: 700 };

const json = (route: Route, body: unknown, status = 200) => (
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
);

/** Anything drawn past the window's right edge: how far, 0 for none. */
const sidewaysOverflow = (page: Page) => page.evaluate(() => (
  document.documentElement.scrollWidth - document.documentElement.clientWidth
));

test.describe('making a project', () => {
  const COUNT = 14;
  const CREATIONS = Array.from({ length: COUNT }, (_, index) => ({
    id: `e2e9${String(index + 1).padStart(4, '0')}-0000-4000-8000-000000000000`,
    status: 'succeeded',
    category: 'image',
    model: 'nano-banana-2',
    title: `Frame ${index + 1}`,
    prompt: 'A bell above an empty ring.',
    output_url: 'https://cdn.example.com/e2e/frame.png',
    preview_url: null,
    created_at: new Date(Date.UTC(2026, 11, 1, 10, 0, 0) - index * 60_000).toISOString(),
  }));

  let sent: string[];

  test.beforeEach(async ({ context, page }) => {
    await context.addCookies([
      // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
      { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
    ]);
    sent = [];
    await page.route('https://cdn.example.com/**', (route) => route.fulfill({ path: PICTURE }));
    await page.route('**/_next/image**', (route) => route.fulfill({ path: PICTURE }));
    await page.route('**/api/generations?**', (route) => json(route, { generations: CREATIONS, pagination: { nextCursor: null } }));
    await page.route('**/api/posts/creation-draft?**', (route) => {
      const ids = new URL(route.request().url()).searchParams.get('generationIds')!.split(',');
      return json(route, {
        items: ids.map((generationId) => ({
          generationId,
          mediaKind: 'image',
          previewUrl: 'https://cdn.example.com/e2e/frame.png',
          width: 1280,
          height: 720,
          creation: { generationId, model: 'nano-banana-2', modelLabel: 'Nano Banana 2.0' },
        })),
        isNsfw: false,
      });
    });
    await page.route('**/api/posts', (route) => {
      sent.push(route.request().postData() ?? '');
      return json(route, { success: true, postId: 'e2e-made-project', showcasePath: null, visibility: 'private' });
    });
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  /** An editor with every creation added, in the order they are listed. */
  async function openEditorWithShots(page: Page) {
    await page.goto('/post/new?project=1');
    await expect(page.getByRole('heading', { level: 1, name: 'New project' })).toBeVisible(COLD_PAGE);
    const picker = page.getByTestId('project-shot-picker');
    // A press before the page's script has it is dropped (.claude/rules/e2e.md, the fifth gotcha).
    await expect(async () => {
      if (!(await picker.isVisible())) await page.getByTestId('project-add-shots').click({ timeout: 2_000 });
      await expect(picker).toBeVisible({ timeout: 2_000 });
    }).toPass(COLD_PAGE);
    for (const creation of CREATIONS) {
      await picker.getByRole('button', { name: `Picture: ${creation.title}`, exact: true }).click();
    }
    await page.getByTestId('project-add-picked').click();
    await expect(page.locator('[data-shot-row]')).toHaveCount(COUNT, COLD_PAGE);
    await expect(picker).toHaveCount(0);
  }

  const order = (page: Page) => page.locator('[data-shot-row]').evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.shotRow!));
  const ids = CREATIONS.map(({ id }) => id);

  /** The page has stopped going on under the hand. */
  async function pageRests(page: Page) {
    let at = Number.NaN;
    await expect.poll(async () => {
      const before = at;
      at = await page.evaluate(() => window.scrollY);
      return at - before;
    }, { intervals: [150], timeout: 15_000 }).toBe(0);
  }

  /** Takes the second shot by its handle and carries it to the last place, past the window's foot, then to the first, past its head. */
  async function carry(page: Page, hand: { down: (x: number, y: number) => Promise<void>; move: (x: number, y: number) => Promise<void>; up: () => Promise<void> }) {
    const held = page.locator(`[data-shot-row="${ids[1]}"]`);
    await page.locator('[data-shot-row]').first().evaluate((row) => row.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const box = (await held.locator('[data-shot-handle]').boundingBox())!;
    const x = box.x + box.width / 2;
    let y = box.y + box.height / 2;
    const glide = async (to: number) => {
      const from = y;
      for (let step = 1; step <= 12; step += 1) {
        y = from + ((to - from) * step) / 12;
        await hand.move(x, y);
        await page.waitForTimeout(16);
      }
    };
    // Held at an edge, it scrolls the page until the list ends there, and no further: the shot stops
    // with the list, and a page that went on left the hand holding nothing.
    const inSight = async () => {
      await pageRests(page);
      const seen = (await held.boundingBox())!;
      expect(seen.y).toBeGreaterThanOrEqual(0);
      expect(seen.y + seen.height).toBeLessThanOrEqual(height);
      expect(await page.evaluate(([left, top]) => (
        document.elementFromPoint(left!, top!)?.closest<HTMLElement>('[data-shot-row]')?.dataset.shotRow ?? null
      ), [seen.x + 20, seen.y + seen.height / 2])).toBe(ids[1]);
    };
    const { height } = page.viewportSize()!;
    await hand.down(x, y);
    await glide(height - 90);
    await expect.poll(async () => (await order(page)).at(-1), { timeout: 15_000 }).toBe(ids[1]);
    await inSight();
    expect(await order(page)).toEqual([ids[0], ...ids.slice(2), ids[1]]);
    await glide(40);
    await expect.poll(async () => (await order(page))[0], { timeout: 15_000 }).toBe(ids[1]);
    await inSight();
    await hand.up();
    expect(await order(page)).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  }

  test('a shot is carried to either end of the list, and the project is sent in that order', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 760 });
    await openEditorWithShots(page);
    await carry(page, {
      down: async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); },
      move: (x, y) => page.mouse.move(x, y),
      up: () => page.mouse.up(),
    });
    await page.screenshot({ path: testInfo.outputPath('project-editor.png') });

    await page.getByRole('textbox', { name: 'Title', exact: true }).fill('The bell before the ring');
    // On its label, which the save bar may be over: a click waits until nothing covers it.
    const inPrivate = page.getByRole('radio', { name: /^Private/ });
    await page.locator('label').filter({ has: inPrivate }).click();
    await expect(inPrivate).toBeChecked();
    await page.getByTestId('project-save').click();
    await expect(page).toHaveURL(/\/creations\?view=posts/, COLD_PAGE);
    expect(sent).toHaveLength(1);
    const field = (name: string) => new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)`).exec(sent[0]!)?.[1];
    expect(field('project')).toBe('true');
    expect(JSON.parse(field('generationIds')!)).toEqual([ids[1], ids[0], ...ids.slice(2)]);
    expect(field('visibility')).toBe('private');
  });

  // What the server read is what the save is made from, and one request carries the whole edit.
  test('an edit is sent whole, and made from the project as it was opened', async ({ page }) => {
    const { own } = project;
    const row = (number: number) => page.locator('[data-shot-row]').nth(number - 1);
    const edits: unknown[] = [];
    await page.route(`**/api/posts/${own.post.id}/project`, (route) => {
      edits.push([route.request().method(), route.request().postDataJSON()]);
      return json(route, { success: true, postId: own.post.id, showcasePath: null, visibility: 'private', isNsfw: false });
    });
    await page.route(`**/api/posts/${own.post.id}`, (route) => { edits.push('the words alone'); return route.abort(); });
    await page.goto(`/post/${own.post.id}/edit`);
    const title = page.getByRole('textbox', { name: 'Title', exact: true });
    await expect(title).toHaveValue(own.post.title, COLD_PAGE);
    await expect(page.locator('[data-shot-row]')).toHaveCount(own.shotCount);
    await expect(row(2).locator('[data-shot-title]')).toHaveValue('The crowd waits');

    // The last shot leads, the third is named and the first leaves; so does the cut, for good.
    const third = row(3).locator('[data-shot-title]');
    await expect(async () => {
      if (await third.inputValue() !== 'The crowd waits') await page.getByTestId('project-reverse').click({ timeout: 2_000 });
      await expect(third).toHaveValue('The crowd waits', { timeout: 2_000 });
    }).toPass(COLD_PAGE);
    await row(1).locator('[data-shot-title]').fill('The bell');
    await row(4).getByRole('button', { name: /^Remove/ }).click();
    await page.getByTestId('project-final-cut').getByRole('button', { name: 'Remove final cut' }).click();
    await title.fill('Round one, cut');
    await page.getByTestId('project-save').click();
    await expect(page).toHaveURL(/\/creations\?view=posts/, COLD_PAGE);

    const id = (number: number) => `e2e-own-shot-0${number}`;
    expect(edits).toEqual([['PUT', {
      base: [
        { mediaId: 'e2e-own-cut', title: null }, { mediaId: id(1), title: null }, { mediaId: id(2), title: 'The crowd waits' },
        { mediaId: id(3), title: null }, { mediaId: id(4), title: null },
      ],
      shots: [{ mediaId: id(4), title: 'The bell' }, { mediaId: id(3), title: null }, { mediaId: id(2), title: 'The crowd waits' }],
      finalCut: null,
      title: 'Round one, cut',
      body: own.post.body,
      visibility: 'private',
      isNsfw: false,
    }]]);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

    test('a finger on the handle carries the shot, and nothing is wider than the window', async ({ page }, testInfo) => {
      await openEditorWithShots(page);
      expect(await sidewaysOverflow(page)).toBe(0);
      // Real touches, which the page's pointer events are made from.
      const cdp = await page.context().newCDPSession(page);
      const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Array<{ x: number; y: number }>) => (
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points }).then(() => undefined)
      );
      await carry(page, {
        down: (x, y) => finger('touchStart', [{ x, y }]),
        move: (x, y) => finger('touchMove', [{ x, y }]),
        up: () => finger('touchEnd', []),
      });
      await page.screenshot({ path: testInfo.outputPath('project-editor-phone.png') });
      expect(await sidewaysOverflow(page)).toBe(0);
    });
  });
});

test.describe('a project’s page', () => {
  const PAGE = `/showcase/${project.post.id}`;

  test.beforeEach(async ({ page }) => {
    await page.route('https://example.supabase.co/storage/**', (route) => route.fulfill({ path: PICTURE }));
    await page.route('**/_next/image**', (route) => route.fulfill({ path: PICTURE }));
  });

  test.afterEach(async ({ page }) => {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  });

  const viewer = (page: Page) => page.getByTestId('shot-viewer');
  const shotOf = (page: Page, name: string) => page.getByTestId('project-shots').getByRole('button', { name: new RegExp(name) }).first();

  /** Opens a shot from its tile, once the page's script answers a press. */
  async function openShot(page: Page, name: string) {
    await expect(async () => {
      if (!(await viewer(page).isVisible())) await shotOf(page, name).click({ timeout: 2_000 });
      await expect(viewer(page)).toBeVisible({ timeout: 2_000 });
    }).toPass(COLD_PAGE);
  }

  for (const [device, viewport] of [['a phone', PHONE], ['a laptop', { width: 1280, height: 800 }]] as const) {
    test(`shows the cut and its shots on ${device}, and Back closes an open one`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport);
      await page.goto('/search');
      await page.goto(PAGE);
      await expect(page.getByRole('heading', { level: 1, name: project.post.title })).toBeVisible(COLD_PAGE);
      await expect(page.getByTestId('canonical-post-head')).toContainText('Project · 14 shots');
      await expect(page.getByTestId('project-cover-label')).toHaveText('Final cut');
      const shots = page.getByTestId('project-shots').getByRole('listitem');
      await expect(shots).toHaveCount(12);
      expect(await sidewaysOverflow(page)).toBe(0);
      await page.screenshot({ path: testInfo.outputPath('project-page.png'), fullPage: true });

      await openShot(page, 'The crowd waits');
      await expect(page).toHaveURL(/\?shot=2$/);
      await expect(viewer(page)).toHaveAttribute('aria-label', 'Shot 2 of 14: The crowd waits');
      await expect(viewer(page).getByRole('button', { name: 'Remix with Nano Banana 2.0' })).toBeVisible();
      expect(await sidewaysOverflow(page)).toBe(0);
      await page.screenshot({ path: testInfo.outputPath('project-shot.png') });
      await viewer(page).getByRole('button', { name: 'Next shot' }).click();
      await expect(page).toHaveURL(/\?shot=3$/);

      // One entry for the viewer, whatever was looked at in it: Back goes to the page, not out of it.
      await page.goBack();
      await expect(viewer(page)).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`${project.post.id}$`));
      await expect(page.getByRole('heading', { level: 1, name: project.post.title })).toBeVisible();
      await page.goBack();
      await expect(page).toHaveURL(/\/search$/, COLD_PAGE);
    });
  }

  test('opens the shot its address names, one past the first twelve too, and closes onto the page', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${PAGE}?shot=13`);
    await expect(viewer(page)).toHaveAttribute('aria-label', 'Shot 13 of 14: The bell', COLD_PAGE);
    await page.keyboard.press('Escape');
    await expect(viewer(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${project.post.id}$`));
    await expect(page.getByTestId('project-shots').getByRole('listitem')).toHaveCount(14);
    await expect(shotOf(page, 'The bell')).toBeFocused();
  });
});
