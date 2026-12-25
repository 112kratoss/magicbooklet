import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import ffmpegPath from 'ffmpeg-static';

import { expect, test, type Page } from '@playwright/test';

import type { LayoutDoc } from '../../src/lib/layout-doc-limits';
import { applyLayoutOps } from '../../src/lib/layout-ops';

import { askStudio, studioHandle } from './support/layout-studio-handle';

// A film in Layout Studio: more than one shot, the strip that cuts them together, the film played
// over the 3D view, and its clip, with real mouse drags and a real encoder. The layout routes are
// stood in for, as in layout-studio.spec.ts. In the `chromium-webgl` project (playwright.config.ts).

const AUTH_COOKIE = { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' };
const COLD_PAGE = { timeout: 90_000 };
const EVIDENCE_DIR = process.env.LAYOUT_STUDIO_EVIDENCE_DIR;

type Film = { id: string; cuts: { shotId: string; from: number; to: number; in?: { kind: string; s: number }; speed?: { at: number; rate: number }[] }[] };

async function openStudio(page: Page): Promise<{ exports: Record<string, unknown>[] }> {
  const exports: Record<string, unknown>[] = [];
  let version = 0;
  await page.route(/\/api\/layouts(\/[^?]*)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const body = request.method() === 'GET' ? null : (request.postDataJSON() as Record<string, unknown>);
    const json = (status: number, answer: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(answer) });
    if (new URL(request.url()).pathname.endsWith('/exports')) {
      exports.push(body!);
      return json(201, { export: { id: `e2e-export-${exports.length}`, projectId: 'e2e-layout-1', ...body, clipAvailable: true } });
    }
    if (request.method() === 'GET') return json(200, { layout: { id: 'e2e-layout-1', docVersion: version, changedBy: 'user' } });
    version += 1;
    return json(request.method() === 'POST' ? 201 : 200, { layout: { id: 'e2e-layout-1', title: 'Street crossing', docVersion: version } });
  });
  await page.context().addCookies([AUTH_COOKIE]);
  await page.goto('/create-layout?new=sample', { timeout: 0 });
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible(COLD_PAGE);
  await studioHandle(page);
  await askStudio(page, (studio) => studio.deliver.useUploader(async (file) => `uploads/e2e-user/${file.name}`));
  await page.locator('canvas[data-layout-studio-canvas]').focus();
  await page.keyboard.press('2');
  return { exports };
}

const filmOf = (page: Page) => askStudio(page, (studio) => (studio.state().doc as { films?: Film[] }).films?.[0] ?? null);

async function saveEvidence(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

/** The clip Deliver has, as bytes of the file. */
async function clipBytes(page: Page): Promise<Buffer> {
  const base64 = await page.locator('[data-layout-studio-clip] video').evaluate(async (video: HTMLVideoElement) => {
    const buffer = new Uint8Array(await (await fetch(video.src)).arrayBuffer());
    let binary = '';
    for (let index = 0; index < buffer.length; index += 0x8000) binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000));
    return btoa(binary);
  });
  return Buffer.from(base64, 'base64');
}

test.describe('A film in Layout Studio', () => {
  test('a second shot, a film of both, cuts dragged and set, played over the view and taken back', async ({ page }) => {
    test.setTimeout(150_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openStudio(page);

    // A second camera on the same action, framed close.
    await page.getByRole('button', { name: 'New shot' }).click();
    await expect(page.getByRole('button', { name: 'Open shot 1B' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByLabel('Frame', { exact: true }).selectOption('CU');
    await page.locator('[data-layout-studio-camera]').getByRole('button', { name: 'Apply' }).first().click();
    await page.getByRole('button', { name: 'Make a film' }).click();
    expect((await filmOf(page))!.cuts.map((cut) => [cut.shotId, cut.from, cut.to])).toEqual([['shot-1', 0, 3.5], ['shot-2', 3.5, 7]]);
    await saveEvidence(page, 'film-1-strip');

    // The first cut's end is dragged left, the length of the film's last second.
    const block = (number: number) => page.locator(`[data-layout-studio-cut="${number}"]`);
    const first = (await block(1).boundingBox())!;
    const perSecond = first.width / 3.5;
    await page.mouse.move(first.x + first.width - 3, first.y + 20);
    await page.mouse.down();
    await page.mouse.move(first.x + first.width - 3 - perSecond / 2, first.y + 20, { steps: 4 });
    await page.mouse.move(first.x + first.width - 3 - perSecond, first.y + 20, { steps: 4 });
    await page.mouse.up();
    const trimmed = (await filmOf(page))!.cuts[0]!.to;
    expect(trimmed).toBeGreaterThan(2.3);
    expect(trimmed).toBeLessThan(2.7);

    // The second cut dragged before the first, and one Undo each for the drag and the trim.
    const second = (await block(2).boundingBox())!;
    await page.mouse.move(second.x + second.width / 2, second.y + 20);
    await page.mouse.down();
    await page.mouse.move(first.x + 30, second.y + 20, { steps: 6 });
    await page.mouse.up();
    expect((await filmOf(page))!.cuts.map((cut) => cut.shotId)).toEqual(['shot-2', 'shot-1']);
    await page.keyboard.press('ControlOrMeta+z');
    expect((await filmOf(page))!.cuts.map((cut) => cut.shotId)).toEqual(['shot-1', 'shot-2']);
    await page.keyboard.press('ControlOrMeta+z');
    expect((await filmOf(page))!.cuts[0]!.to).toBe(3.5);

    // A cut opens its shot where it starts, with its settings in the side column.
    await block(2).getByRole('button').click();
    expect(await askStudio(page, (studio) => ({ shotId: studio.state().shotId, time: studio.state().time }))).toEqual({ shotId: 'shot-2', time: 3.5 });
    // In sight, though the side column was left scrolled to the camera's card.
    await expect(page.getByText('Cut 2: shot 1B')).toBeInViewport();
    await page.getByLabel('Comes in with').selectOption('dissolve');
    await page.getByLabel('Speed').selectOption('middle');
    expect((await filmOf(page))!.cuts[1]).toMatchObject({ in: { kind: 'dissolve', s: 0.5 }, speed: [{ rate: 1 }, { rate: 0.25 }, { rate: 0.25 }, { rate: 1 }] });
    await saveEvidence(page, 'film-2-cut-panel');

    // A camera move goes into the open cut alone; the focus and a shake are put at the playhead.
    await page.getByLabel('Camera move, in this cut').selectOption('orbit-90-left');
    await page.locator('[data-layout-studio-camera]').getByRole('button', { name: 'Apply' }).nth(1).click();
    await page.getByRole('button', { name: 'Shake the camera here' }).click();
    await page.getByRole('button', { name: /^Focus on .* here$/ }).click();
    const shot = await askStudio(page, (studio) => (studio.state().doc as { scenes: { shots: { camera: { marks: { time: number }[]; shakes?: { time: number }[]; focus?: { time: number }[] } }[] }[] }).scenes[0]!.shots[1]!.camera);
    expect(shot.marks.slice(1).every((mark) => mark.time >= 3.5)).toBe(true);
    expect([shot.shakes?.[0]?.time, shot.focus?.[0]?.time]).toEqual([3.5, 3.5]);
    await page.getByRole('radio', { name: 'Camera' }).click();
    await page.getByRole('button', { name: 'Guides: off' }).click();
    await expect(page.locator('[data-layout-studio-guides="thirds"]')).toBeVisible();
    await saveEvidence(page, 'film-2b-guides');

    // Played over the view, by the wall clock, and closed again by Escape.
    await block(1).getByRole('button').click();
    await page.getByRole('button', { name: 'Play film' }).click();
    const picture = page.locator('canvas[data-layout-studio-film-canvas]');
    await expect(picture).toBeVisible();
    await expect(page.locator('canvas[data-layout-studio-canvas]')).toBeHidden();
    const timeNow = () => askStudio(page, (studio) => (studio.state() as unknown as { filmView: { time: number } | null }).filmView?.time ?? null);
    const began = await timeNow();
    await expect.poll(timeNow, { timeout: 15_000 }).toBeGreaterThan(began! + 0.5);
    await page.getByRole('button', { name: 'Pause film' }).click();
    await saveEvidence(page, 'film-3-playing');
    await page.keyboard.press('Escape');
    await expect(picture).toHaveCount(0);
    await expect(page.locator('canvas[data-layout-studio-canvas]')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('a film of two scenes with a dissolve, a fade and slow motion is one clip, frame by frame what its cuts say', async ({ page }) => {
    test.setTimeout(240_000);
    const { exports } = await openStudio(page);
    const doc = (await askStudio(page, (studio) => studio.state())).doc as LayoutDoc;
    const built = applyLayoutOps(doc, [
      { op: 'create_shot', sceneId: 'scene-1', shotId: 'close', copyCameraFrom: 'shot-1' },
      { op: 'aim_lock', shotId: 'close', subjectId: null },
      { op: 'frame_subject', shotId: 'close', subjectIds: ['amara'], size: 'CU', atS: 2 },
      { op: 'create_shot', sceneId: 'scene-1', shotId: 'high' },
      { op: 'set_camera', shotId: 'high', mark: { x: 12, y: 9, z: 6, lookAt: { x: 3, y: 0.5, z: 1 }, focalLengthMm: 28 } },
      { op: 'set_camera_shakes', shotId: 'high', shakes: [{ atS: 5, durationS: 0.6, strength: 1 }] },
      { op: 'create_scene', sceneId: 'room', shotId: 'far', name: 'The room' },
      { op: 'set_environment', sceneId: 'room', kit: 'env.hotelRoom' },
      { op: 'add_entity', sceneId: 'room', entityId: 'lena', assetId: 'person.elderly', x: 0, z: 0, headingDeg: 180, label: 'LENA' },
      { op: 'set_camera', shotId: 'far', mark: { x: 0, y: 1.6, z: 3, lookAt: { x: 0, y: 1.2, z: 0 } } },
      {
        op: 'set_film',
        filmId: 'whiteout',
        name: 'Whiteout',
        cuts: [
          { shotId: 'shot-1', fromS: 0, toS: 1, in: { kind: 'fade', s: 0.25 } },
          { shotId: 'close', fromS: 1, toS: 1.75 },
          { shotId: 'high', fromS: 1.75, toS: 2.5 },
          { shotId: 'shot-1', fromS: 2.5, toS: 3.25, speed: [{ atS: 2.5, rate: 1 }, { atS: 2.75, rate: 0.25 }, { atS: 3, rate: 0.25 }, { atS: 3.25, rate: 1 }] },
          { shotId: 'close', fromS: 3.25, toS: 4 },
          { shotId: 'high', fromS: 4.5, toS: 5.75 },
          { shotId: 'far', fromS: 0, toS: 1.5, in: { kind: 'dissolve', s: 0.5 } },
          { shotId: 'shot-1', fromS: 6, toS: 7, in: { kind: 'fade', s: 0.25 } },
        ],
        fadeOutS: 0.25,
      },
    ]);
    if (!built.ok) throw new Error(JSON.stringify(built.errors));
    await askStudio(page, (studio, next) => studio.setState({ doc: next, saveState: 'unsaved' }), built.doc);

    await page.getByRole('radio', { name: 'Deliver' }).click();
    await page.getByLabel('Make the clip of').selectOption('whiteout');
    const picture = page.locator('canvas[data-layout-studio-film-canvas]');
    await expect(picture).toBeVisible();
    // It comes up from black, and is shown from where it has.
    expect(await askStudio(page, (studio) => (studio.state() as unknown as { filmView: { time: number } }).filmView.time)).toBe(0.25);

    // A frame in the middle of the dissolve is the two shots' own pictures, laid over each other
    // by the share the film gives it; the first frame is black.
    const measured = await askStudio(page, (studio) => {
      const size = { width: 640, height: 360 };
      const read = (source: CanvasImageSource) => {
        const canvas = document.createElement('canvas');
        canvas.width = size.width;
        canvas.height = size.height;
        const context = canvas.getContext('2d', { willReadFrequently: true })!;
        context.drawImage(source, 0, 0, size.width, size.height);
        return context.getImageData(0, 0, size.width, size.height).data;
      };
      const view = (time: number) => {
        studio.setState({ filmView: { id: 'whiteout', time, playing: false } });
        return read(document.querySelector<HTMLCanvasElement>('canvas[data-layout-studio-film-canvas]')!);
      };
      const black = view(0).reduce((most, value, index) => (index % 4 === 3 ? most : Math.max(most, value)), 0);
      // The dissolve starts where the sixth cut has half a second left.
      const plan = 1 + 0.75 + 0.75 + (0.25 * Math.log(0.25)) / (0.25 - 1) * 2 + 1 + 0.75 + 1.25;
      const first = Math.round((plan - 0.5) * 24);
      const at = first + 5;
      const mixed = view(at / 24);
      studio.setState({ filmView: null });
      const frames = studio.deliver.frames()!;
      const shot = (sceneId: string, shotId: string, time: number) => {
        frames.showShot({ sceneId, shotId });
        frames.draw(time, 1280, 720);
        return read(frames.canvas);
      };
      const leaving = shot('scene-1', 'high', 5.25 + 5 / 24);
      const coming = shot('room', 'far', 5 / 24);
      frames.showShot(null);
      const share = 6 / 13;
      let off = 0;
      let apart = 0;
      for (let index = 0; index < mixed.length; index++) {
        if (index % 4 === 3) continue;
        off += Math.abs(mixed[index]! - (leaving[index]! * (1 - share) + coming[index]! * share));
        apart += Math.abs(leaving[index]! - coming[index]!);
      }
      const values = (mixed.length / 4) * 3;
      studio.setState({ filmView: { id: 'whiteout', time: 2, playing: false } });
      return { black, off: off / values, apart: apart / values };
    });
    expect(measured.black).toBe(0);
    expect(measured.apart).toBeGreaterThan(8);
    expect(measured.off).toBeLessThan(1.5);

    // Its clip: every frame of the film, under the film's own id.
    const line = await page.locator('[data-layout-studio-clip-plan]').innerText();
    const frameCount = Number(/· (\d+) frames/.exec(line)![1]);
    expect(frameCount).toBeGreaterThan(180);
    const card = page.locator('[data-layout-studio-export]');
    await expect(page.getByLabel('Make the clip for')).toHaveValue('seedance-2-5', { timeout: 30_000 });
    // As long as its cuts are, which is no whole second: one press moves the end of the last one.
    await expect(page.locator('[data-layout-studio-problem="length"]')).toContainText('This film is ');
    await saveEvidence(page, 'film-4-deliver');
    // Its storyboard: a file of one picture, two rows of four, each cell with a picture in it.
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save storyboard' }).click()]);
    expect(download.suggestedFilename()).toBe('street-crossing-storyboard.png');
    const board = path.join(EVIDENCE_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'layout-film-')), download.suggestedFilename());
    await download.saveAs(board);
    const read = spawnSync(ffmpegPath as unknown as string, ['-hide_banner', '-i', board, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
    const sheet = { width: 24 + 4 * 504, height: 84 + 2 * (270 + 76 + 24) };
    expect(read.stdout.length).toBe(sheet.width * sheet.height);
    const cells = Array.from({ length: 8 }, (_, index) => {
      const [left, top] = [24 + (index % 4) * 504, 84 + Math.floor(index / 4) * 370];
      return Buffer.concat(Array.from({ length: 270 }, (_, row) => read.stdout.subarray((top + row) * sheet.width + left, (top + row) * sheet.width + left + 480)));
    });
    expect(cells.every((cell) => new Set(cell).size > 8)).toBe(true);
    expect(new Set(cells.map((cell) => cell.toString('base64'))).size).toBe(8);
    await expect(picture).toBeVisible();
    const whole = Math.round(frameCount / 24);
    await page.getByRole('button', { name: `Make the film ${whole} s` }).click();
    await expect(page.locator('[data-layout-studio-problem]')).toHaveCount(0);
    await card.getByRole('button', { name: 'Export the film' }).click();
    await expect(card).toHaveAttribute('data-layout-studio-export', /ready|unsupported|failed/, { timeout: 120_000 });
    const phase = await card.getAttribute('data-layout-studio-export');
    if (phase === 'unsupported') {
      test.info().annotations.push({ type: 'note', description: 'This browser has no H.264 encoder: the encode was not exercised.' });
      return;
    }
    expect(phase).toBe('ready');
    await expect(page.getByRole('link', { name: 'Use in the video creator' })).toBeVisible({ timeout: 20_000 });
    expect(exports.at(-1)).toMatchObject({ sceneId: 'scene-1', shotId: 'whiteout', durationS: whole, frameCount: whole * 24, fps: 24 });

    // The file, decoded: as many frames as planned, black at both ends and not between.
    const file = path.join(EVIDENCE_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'layout-film-')), 'whiteout.mp4');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, await clipBytes(page));
    const small = { width: 32, height: 18 };
    const decoded = spawnSync(ffmpegPath as unknown as string, ['-hide_banner', '-i', file, '-vf', `scale=${small.width}:${small.height}`, '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
    const each = small.width * small.height;
    expect(decoded.stdout.length / each).toBe(whole * 24);
    const mean = (frame: number) => decoded.stdout.subarray(frame * each, (frame + 1) * each).reduce((sum, value) => sum + value, 0) / each;
    expect(mean(0)).toBeLessThan(20);
    expect(mean(whole * 24 - 1)).toBeLessThan(20);
    expect(mean(12)).toBeGreaterThan(40);
    await saveEvidence(page, 'film-5-exported');
  });
});
