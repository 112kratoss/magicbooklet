import fs from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

// Layout Studio (/create-layout): the page behind sign-in, its 3D view playing the sample layout,
// and the four defects of the vendored viewport that only a real WebGL canvas can show fixed.
//
// This spec runs in the `chromium-webgl` project (playwright.config.ts): Playwright's default
// headless shell has no WebGL. A 3D canvas says nothing through the DOM, so the page attaches a
// handle for this spec alone (src/lib/layout-studio-test-handle.ts, absent from a production build).

const AUTH_COOKIE = { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' };
// In `next dev` a page compiles on its first request, and the studio's chunk holds three.js.
const COLD_PAGE = { timeout: 90_000 };
// Where screenshots for a build's record go, when asked for.
const EVIDENCE_DIR = process.env.LAYOUT_STUDIO_EVIDENCE_DIR;

test.use({ video: EVIDENCE_DIR ? { mode: 'on', size: { width: 1440, height: 900 } } : 'off' });

type Look = 'editor' | 'flat';
type Handle = {
  state(): { time: number; playing: boolean; lookThrough: boolean; doc: unknown; selection: unknown };
  setState(patch: Record<string, unknown>): void;
  counts(): { entities: number; labels: number; overlays: number; environments: number; frames: number };
  contexts(): number;
  rendererSettings(): { view: Record<string, unknown>; cleanFrame: Record<string, unknown> | null };
  cleanFrame(request: { time: number; width: number; height: number; look: Look }): Promise<{
    sha256: string;
    colours: number;
    mean: number;
    png: string;
  }>;
  cleanFrameDifference(a: { time: number; look: Look }, b: { time: number; look: Look }, size: { width: number; height: number }): number;
  snapSelectionToGround(): void;
  gestures(): { kind: string }[];
};
declare global {
  interface Window {
    __layoutStudioTest?: Handle;
    __layoutShift?: number;
  }
}

const FRAME = { width: 640, height: 360 };

async function openStudio(page: Page): Promise<void> {
  await page.context().addCookies([AUTH_COOKIE]);
  await page.goto('/create-layout', { timeout: 0 });
  // Set by the view after its first frame: only the page's script can, so it is also the sign that
  // the page has hydrated and the studio's chunk has run.
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible(COLD_PAGE);
  await page.waitForFunction(() => window.__layoutStudioTest !== undefined, null, { timeout: 30_000 });
}

const twoFrames = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

async function saveEvidence(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  // Past the controls' 150 ms colour transitions, so the picture shows the state it is named for.
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

test.describe('Layout Studio', () => {
  test('the browser this spec runs in has WebGL', async ({ page }) => {
    // Everything below would pass on a blank canvas's page-level checks and fail in confusing ways,
    // so the lack of WebGL is named first, as a failure and never as a skip.
    const webgl = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const info = gl?.getExtension('WEBGL_debug_renderer_info');
      return gl ? String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : null;
    });
    expect(webgl, 'This browser has no WebGL: the chromium-webgl project must launch one that does.').not.toBeNull();
    console.log(`[layout-studio] WebGL renderer: ${webgl}`);
  });

  test('a visitor is sent to sign in and back', async ({ page }) => {
    await page.request.get('/login', { timeout: 0 });
    await page.goto('/create-layout', { timeout: 0 });
    await expect(page).toHaveURL(/\/login\?returnUrl=%2Fcreate-layout/, COLD_PAGE);
  });

  test('opens on the sample layout, drawn, with nothing moving as the studio arrives', async ({ page }) => {
    const threeMessages: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type()) && /THREE\./.test(message.text())) threeMessages.push(message.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.addInitScript(() => {
      window.__layoutShift = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
          if (!entry.hadRecentInput) window.__layoutShift = (window.__layoutShift ?? 0) + entry.value;
        }
      }).observe({ type: 'layout-shift', buffered: true });
    });

    await openStudio(page);
    await expect(page.locator('[data-layout-studio="ready"]')).toBeVisible();
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('Street crossing');
    await expect(page.locator('[data-layout-studio-timecode]')).toHaveText('00:00.0 / 00:07.0');

    // The scene is on the canvas: a set, two labelled people and a car, built once each.
    const counts = await page.evaluate(() => window.__layoutStudioTest!.counts());
    expect(counts.entities).toBe(4);
    expect(counts.labels).toBe(2);
    expect(counts.frames).toBeGreaterThan(0);
    const editorFrame = await page.evaluate((size) => window.__layoutStudioTest!.cleanFrame({ time: 0, look: 'editor', ...size }), FRAME);
    expect(editorFrame.colours, 'the clean frame is one colour: nothing was drawn').toBeGreaterThan(8);
    const flatFrame = await page.evaluate((size) => window.__layoutStudioTest!.cleanFrame({ time: 3.5, look: 'flat', ...size }), FRAME);
    expect(flatFrame.colours).toBeGreaterThan(4);

    // The studio took the placeholder's place: nothing on the page moved.
    expect(await page.evaluate(() => window.__layoutShift)).toBeLessThan(0.01);
    // three.js 0.187 warns about the shadow type upstream asked for; the view names one that exists.
    expect(threeMessages).toEqual([]);
    expect(pageErrors).toEqual([]);

    await saveEvidence(page, '01-free-view-t0');
    if (EVIDENCE_DIR) {
      fs.writeFileSync(path.join(EVIDENCE_DIR, '02-clean-frame-flat-t3.5.png'), Buffer.from(flatFrame.png.split(',')[1], 'base64'));
      fs.writeFileSync(path.join(EVIDENCE_DIR, '03-clean-frame-editor-t0.png'), Buffer.from(editorFrame.png.split(',')[1], 'base64'));
    }
  });

  test('plays, pauses and scrubs', async ({ page }) => {
    await openStudio(page);
    const time = () => page.evaluate(() => window.__layoutStudioTest!.state().time);
    const timecode = page.locator('[data-layout-studio-timecode]');

    // Before anything in the studio has the focus a key goes to the page's body, and is heard.
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
    await page.keyboard.press('k');
    await expect.poll(time).toBeGreaterThan(0.1);
    await page.keyboard.press('k');
    const heldAt = await time();
    await twoFrames(page);
    expect(await time()).toBe(heldAt);

    await page.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(time).toBeGreaterThan(0.3);
    await expect(timecode).not.toHaveText('00:00.0 / 00:07.0');
    await saveEvidence(page, '04-playing');
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    const paused = await time();
    await twoFrames(page);
    expect(await time()).toBe(paused);

    // The scrubber steps a frame at a time, and each step is a frame's time exactly.
    const scrubber = page.getByRole('slider', { name: 'Time in the shot' });
    await page.getByRole('button', { name: 'Back to the start' }).click();
    await scrubber.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    expect(await time()).toBeCloseTo(3 / 24, 6);
    await expect(scrubber).toHaveAttribute('aria-valuetext', '0.1 seconds of 7');
    await page.keyboard.press('End');
    expect(await time()).toBe(7);
    await expect(timecode).toHaveText('00:07.0 / 00:07.0');

    // The studio's keys, from the view: K plays and pauses, the arrows step, C changes the view.
    const canvas = page.locator('canvas[data-layout-studio-canvas]');
    await canvas.focus();
    await page.keyboard.press('Home');
    expect(await time()).toBe(0);
    await page.keyboard.press('ArrowRight');
    expect(await time()).toBeCloseTo(1 / 24, 6);
    await page.keyboard.press('Shift+ArrowRight');
    expect(await time()).toBeCloseTo(1 + 1 / 24, 6);
    await page.keyboard.press('k');
    await expect.poll(() => page.evaluate(() => window.__layoutStudioTest!.state().playing)).toBe(true);
    await page.keyboard.press('k');
    await expect.poll(() => page.evaluate(() => window.__layoutStudioTest!.state().playing)).toBe(false);
    await page.keyboard.press('c');
    expect(await page.evaluate(() => window.__layoutStudioTest!.state().lookThrough)).toBe(true);
    await expect(page.getByRole('radio', { name: 'Camera' })).toBeChecked();
    await page.evaluate(() => window.__layoutStudioTest!.setState({ time: 3.5 }));
    await twoFrames(page);
    await saveEvidence(page, '05-camera-view-t3.5');
  });

  test('an edit rebuilds only what it changed', async ({ page }) => {
    await openStudio(page);
    const counts = () => page.evaluate(() => window.__layoutStudioTest!.counts());
    type Change = 'none' | 'move' | 'relabel' | 'params';
    const edit = (change: Change) =>
      page.evaluate((kind) => {
        const handle = window.__layoutStudioTest!;
        type Subject = { transform: { position: { x: number } }; label?: { text: string }; params?: Record<string, number> };
        // What every committed edit does: a whole new document, every object in it new.
        const doc = structuredClone(handle.state().doc) as { scenes: { entities: Subject[] }[] };
        const entities = doc.scenes[0].entities;
        if (kind === 'move') entities[1].transform.position.x += 0.5;
        if (kind === 'relabel') entities[1].label!.text = 'AMARA B';
        if (kind === 'params') entities[2].params = { height: 1.1 };
        handle.setState({ doc });
      }, change);
    const before = await counts();

    // The same document in new objects: upstream rebuilt every label and the whole overlay here,
    // and every entity that had parameters.
    await edit('none');
    expect(await counts()).toMatchObject({ ...before, frames: expect.any(Number) });

    // One subject moved: no geometry and no label is built again; its path is.
    await edit('move');
    expect(await counts()).toMatchObject({
      entities: before.entities,
      labels: before.labels,
      overlays: before.overlays + 1,
      environments: before.environments,
    });

    // A label reworded: that one label's canvas is drawn again, and nothing else is built.
    await edit('relabel');
    expect(await counts()).toMatchObject({
      entities: before.entities,
      labels: before.labels + 1,
      overlays: before.overlays + 1,
      environments: before.environments,
    });

    // A subject's parameters changed: that one subject is built again.
    await edit('params');
    expect((await counts()).entities).toBe(before.entities + 1);
  });

  test('a selection never reaches a clean frame, and a clean frame is drawn as the view is', async ({ page }) => {
    await openStudio(page);
    const frame = (look: Look) =>
      page.evaluate(([chosen, size]) => window.__layoutStudioTest!.cleanFrame({ time: 2.5, look: chosen, ...size }), [look, FRAME] as const);

    const flatAlone = await frame('flat');
    const editorAlone = await frame('editor');
    // Three subjects selected: upstream drew a box around all but the last into exported frames.
    await page.evaluate(() => window.__layoutStudioTest!.setState({ selection: { kind: 'entities', entityIds: ['amara', 'kenji', 'car'] } }));
    await twoFrames(page);
    await saveEvidence(page, '06-three-selected');
    expect((await frame('flat')).sha256).toBe(flatAlone.sha256);
    expect((await frame('editor')).sha256).toBe(editorAlone.sha256);
    // The detector sees a difference when there is one: another moment is another frame.
    const later = await page.evaluate((size) => window.__layoutStudioTest!.cleanFrame({ time: 4, look: 'flat', ...size }), FRAME);
    expect(later.sha256).not.toBe(flatAlone.sha256);

    // The clean frame's renderer is set up from the same table as the view's: in the editor's look
    // the two agree on every setting (upstream's export renderer had no tone mapping at all).
    await frame('editor');
    const settings = await page.evaluate(() => window.__layoutStudioTest!.rendererSettings());
    expect(settings.cleanFrame).toEqual(settings.view);
    // The same frame asked for twice is the same picture.
    expect(
      await page.evaluate((size) => window.__layoutStudioTest!.cleanFrameDifference({ time: 2.5, look: 'flat' }, { time: 2.5, look: 'flat' }, size), FRAME),
    ).toBe(0);
    // Two WebGL contexts and no more: the view's and the clean frame's.
    expect(await page.evaluate(() => window.__layoutStudioTest!.contexts())).toBe(2);
  });

  test('placing and dropping to the ground work beside a labelled subject', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openStudio(page);

    // Upstream issue 8: both rays below run through entity roots that hold label sprites, and
    // three.js throws on a sprite when the ray has no camera. The sample has two labelled people.
    await page.evaluate(() => {
      const handle = window.__layoutStudioTest!;
      handle.setState({ readOnly: false, selection: { kind: 'entity', entityId: 'amara' } });
      handle.snapSelectionToGround();
      handle.setState({ selection: null, tool: { kind: 'place', assetId: 'person.child' } });
    });
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
    await twoFrames(page);

    const gestures = await page.evaluate(() => window.__layoutStudioTest!.gestures());
    expect(gestures.map((gesture) => gesture.kind)).toEqual(['moved', 'placed']);
    expect(pageErrors).toEqual([]);
  });

  test('a press that drags the view picks nothing, and a click picks what it lands on', async ({ page }) => {
    await openStudio(page);
    const selection = () => page.evaluate(() => window.__layoutStudioTest!.state().selection);
    // Pick from the list: the way in without a pointer.
    await page.getByRole('button', { name: 'KENJI' }).click();
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'kenji' });
    await saveEvidence(page, '07-kenji-selected');

    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // An orbit: the press travels, so the selection is left alone.
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 120, from.y + 30, { steps: 6 });
    await page.mouse.up();
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'kenji' });
  });

  test('help names the keys and carries the credit', async ({ page }) => {
    await openStudio(page);
    const help = page.getByRole('button', { name: 'Help' });
    await help.click();
    const dialog = page.getByRole('dialog', { name: 'Layout Studio' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Blockout by Sam Wasserman (wassermanproductions.com)');
    await saveEvidence(page, '08-help');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(help).toBeFocused();
  });

  test('measures how the view feels, for a build record', async ({ browser }) => {
    // Numbers for the record, not assertions: frame times depend on the machine and on whether it
    // has a GPU, so nothing here can fail a run on CI. It runs only when a record is being made.
    test.skip(!EVIDENCE_DIR, 'runs only with LAYOUT_STUDIO_EVIDENCE_DIR set');
    test.setTimeout(180_000);
    // A context of its own with no video: the recorder captures every frame and slows them all.
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await openStudio(page);

    const sampleFrames = async (seconds: number, drive: () => Promise<void>) => {
      await page.evaluate(() => {
        const store = window as unknown as { __frameTimes: number[]; __longTasks: number[]; __sampling: boolean };
        store.__frameTimes = [];
        store.__longTasks = [];
        store.__sampling = true;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) if (store.__sampling) store.__longTasks.push(entry.duration);
        }).observe({ type: 'longtask' });
        let last = performance.now();
        const tick = (now: number) => {
          store.__frameTimes.push(now - last);
          last = now;
          if (store.__sampling) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      const started = Date.now();
      await drive();
      const waited = Date.now() - started;
      if (waited < seconds * 1000) await page.waitForTimeout(seconds * 1000 - waited);
      return page.evaluate(() => {
        const store = window as unknown as { __frameTimes: number[]; __longTasks: number[]; __sampling: boolean };
        store.__sampling = false;
        const times = store.__frameTimes.slice(1).sort((a, b) => a - b);
        const at = (fraction: number) => Math.round(times[Math.min(times.length - 1, Math.floor(times.length * fraction))] * 10) / 10;
        return {
          frames: times.length,
          medianMs: at(0.5),
          p95Ms: at(0.95),
          p99Ms: at(0.99),
          maxMs: at(1),
          over25Ms: times.filter((time) => time > 25).length,
          longTasks: store.__longTasks.length,
          longestTaskMs: Math.round(Math.max(0, ...store.__longTasks)),
        };
      });
    };

    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const orbit = async () => {
      await page.mouse.move(centre.x, centre.y);
      await page.mouse.down();
      for (let step = 0; step < 240; step++) {
        await page.mouse.move(centre.x + Math.sin(step / 20) * 260, centre.y + Math.cos(step / 30) * 60);
        await page.waitForTimeout(12);
      }
      await page.mouse.up();
    };
    // A scrub at the display's rate: one clock write a frame, back and forth across the shot.
    const scrub = () =>
      page.evaluate(
        () =>
          new Promise<void>((done) => {
            const handle = window.__layoutStudioTest!;
            const began = performance.now();
            const tick = (now: number) => {
              const elapsed = (now - began) / 1000;
              if (elapsed >= 4) return done();
              handle.setState({ playing: false, time: 3.5 + 3.5 * Math.sin(elapsed * 2) });
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
    // Plays the shot once from its start and answers how long that took, timed inside the page.
    const play = () =>
      page.evaluate(
        () =>
          new Promise<number>((done) => {
            const handle = window.__layoutStudioTest!;
            handle.setState({ time: 0, loop: false, playing: true });
            const began = performance.now();
            const watch = (now: number) => (handle.state().playing ? requestAnimationFrame(watch) : done(Math.round(now - began)));
            requestAnimationFrame(watch);
          }),
      );
    let playedInMs = 0;
    const cleanFrameMs = (look: Look) =>
      page.evaluate(async ([chosen, size]) => {
        const handle = window.__layoutStudioTest!;
        await handle.cleanFrame({ time: 0, look: chosen, ...size });
        const began = performance.now();
        for (let frame = 0; frame < 48; frame++) handle.cleanFrameDifference({ time: frame / 24, look: chosen }, { time: frame / 24, look: chosen }, size);
        // Each call draws the frame twice and reads both back.
        return Math.round(((performance.now() - began) / 96) * 100) / 100;
      }, [look, { width: 1280, height: 720 }] as const);

    const measure = async () => ({
      orbit: await sampleFrames(4, orbit),
      scrub: await sampleFrames(4, scrub),
      play: await sampleFrames(7, async () => {
        playedInMs = await play();
      }),
      playSevenSecondShotMs: playedInMs,
      cleanFrame720pMs: { flat: await cleanFrameMs('flat'), editor: await cleanFrameMs('editor') },
      counts: await page.evaluate(() => window.__layoutStudioTest!.counts()),
    });

    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')!;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    });
    const sample = await measure();

    // Thirty subjects: the sample's four and twenty-six more, half of them walking.
    await page.evaluate(() => {
      const handle = window.__layoutStudioTest!;
      type Mark = { id: string; time: number; position: { x: number; y: number; z: number } };
      type Doc = {
        scenes: {
          entities: Record<string, unknown>[];
          blocking: { tracks: { entityId: string; marks: Mark[] }[] }[];
        }[];
      };
      const doc = structuredClone(handle.state().doc) as Doc;
      const scene = doc.scenes[0];
      const walk = scene.blocking[0].tracks[0].marks;
      const assets = ['person.man', 'person.woman', 'person.child', 'person.elderly', 'vehicle.sedan', 'vehicle.bicycle'];
      const colours = ['#2fa35a', '#d9a21b', '#8b4fd1', '#1aa6a6', '#e0772b', '#d6409f'];
      for (let index = 0; index < 26; index++) {
        const id = `extra-${index + 1}`;
        const x = -9 + (index % 9) * 2.2;
        const z = -10 + Math.floor(index / 9) * 7;
        const assetId = assets[index % assets.length];
        scene.entities.push({
          id,
          assetId,
          name: id,
          transform: { position: { x, y: 0, z }, rotationY: (index * Math.PI) / 7, scale: 1 },
          ...(index < 6 ? { label: { text: `EXTRA ${index + 1}`, color: colours[index] } } : {}),
        });
        if (index % 2 === 0 && assetId.startsWith('person.')) {
          scene.blocking[0].tracks.push({
            entityId: id,
            marks: walk.map((mark, step) => ({
              ...mark,
              id: `${id}.m${step + 1}`,
              position: { x, y: 0, z: z + (mark.position.z - walk[0].position.z) * 0.5 },
            })),
          });
        }
      }
      handle.setState({ doc, time: 0, playing: false, loop: true, selection: null });
    });
    await twoFrames(page);
    await saveEvidence(page, '09-thirty-subjects');
    const thirty = await measure();

    fs.mkdirSync(EVIDENCE_DIR!, { recursive: true });
    fs.writeFileSync(
      path.join(EVIDENCE_DIR!, 'feel.json'),
      `${JSON.stringify({ measuredAt: new Date().toISOString(), server: 'next dev (the E2E server)', renderer, viewport: page.viewportSize(), sample, thirty }, null, 2)}\n`,
    );
    await context.close();
  });

  test('no other page fetches the studio or three.js', async ({ page }) => {
    const scripts: string[] = [];
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push(request.url());
    });
    const studioScripts = () => scripts.filter((url) => /LayoutStudioClient|create-layout|blockout|three/i.test(url));

    await page.context().addCookies([AUTH_COOKIE]);
    await page.goto('/create-video', { timeout: 0 });
    // Drawn and running: the creator's own script has priced its Generate. (Not `networkidle`: the
    // dev server's socket and the page's polling never let the network fall idle.)
    await expect(page.getByRole('textbox').first()).toBeVisible(COLD_PAGE);
    await expect(page.getByRole('button', { name: /Generate/ }).first()).toBeVisible(COLD_PAGE);
    await page.waitForTimeout(2000);
    expect(studioScripts(), 'the video creator fetched a script of the studio').toEqual([]);

    // The detector sees the studio's scripts where they are fetched: on the studio's own page.
    await openStudio(page);
    expect(studioScripts().length).toBeGreaterThan(0);
  });
});
