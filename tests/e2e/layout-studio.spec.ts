import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import ffmpegPath from 'ffmpeg-static';

import { expect, test, type Page } from '@playwright/test';

import type { LayoutDoc } from '../../src/lib/layout-doc-limits';
import { applyLayoutOps } from '../../src/lib/layout-ops';

import { askStudio, studioHandle, type LayoutLook } from './support/layout-studio-handle';

// Layout Studio (/create-layout): the page behind sign-in, its 3D view playing the sample layout,
// the four defects of the vendored viewport that only a real WebGL canvas can show fixed, and
// editing: Stage and Shoot through the panels, undo, and autosave against the layout routes.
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

declare global {
  interface Window {
    __layoutShift?: number;
  }
}

const FRAME = { width: 640, height: 360 };

/** One request the page made to the layout routes, as the stand-in server saw it. */
type LayoutCall = { method: string; path: string; body: ({ title?: string; docVersion?: number; doc?: unknown } & Record<string, unknown>) | null };

/** What the page sends of the bypass session (`createE2ESession`). */
const SESSION_BEARER = 'Bearer e2e-access-token';

interface LayoutServer {
  /** A clip an agent waits for, told with the version until a studio takes it; and what the studio said of it. */
  exportRequest: { id: string; docVersion: number; sceneId: string | null; shotId: string | null } | null;
  /** A claim is said again every 45 seconds for as long as the clip takes, so how it ended is looked for by its action. */
  exportSaid: Record<string, unknown>[];
  /** Set, a claim is answered when it settles. */
  claiming: Promise<void> | null;
  calls: LayoutCall[];
  /** What the next PATCH is answered with, once: a newer version on the server. */
  conflictNext: boolean;
  /** Stored layouts by id: what a GET answers. */
  stored: Map<string, { title: string; docVersion: number; doc: unknown; changedBy?: 'user' | 'agent'; features?: string[] }>;
  /** Where the page asked after a layout's version (`?view=version`), each question's address. */
  versionAsked: string[];
}

/**
 * Stands in for `/api/layouts`: the E2E server has no database behind it, and what is checked here
 * is what the page sends and what it does with an answer. It keeps a layout's version as the real
 * route does: a create is version 1, a save made from the stored version is the next, and a save
 * made from any other is refused with the stored one.
 */
async function standInLayoutServer(page: Page): Promise<LayoutServer> {
  const server: LayoutServer = { calls: [], conflictNext: false, stored: new Map(), versionAsked: [], exportRequest: null, exportSaid: [], claiming: null };
  let created = 0;
  let exported = 0;
  // An open studio taking a clip an agent asked for, and saying how it ended.
  await page.route(/\/api\/layouts\/[^/?]+\/export-requests\/[^/?]+$/, async (route) => {
    if (route.request().headers().authorization !== SESSION_BEARER) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Unauthorized', code: 'UNAUTHORIZED' }) });
    }
    const said = route.request().postDataJSON() as Record<string, unknown>;
    server.exportSaid.push(said);
    const taken = server.exportRequest;
    server.exportRequest = null;
    if (said.action === 'claim') await server.claiming;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(said.action === 'claim' ? { request: taken, askedBy: 'Claude' } : { finished: true }),
    });
  });
  await page.route(/\/api\/layouts(\/[^/?]+(\/exports)?)?(\?.*)?$/, async (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3] ?? null;
    const exportsRoute = new URL(request.url()).pathname.endsWith('/exports');
    // As the real routes: they know the account by this header alone, and read no cookie.
    if (request.headers().authorization !== SESSION_BEARER) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: 'Unauthorized', code: 'UNAUTHORIZED' }) });
    }
    const body = request.method() === 'GET' ? null : (request.postDataJSON() as LayoutCall['body']);
    const asked = new URL(request.url());
    // Where a layout is and who took it there: counted apart, as no other test asks it.
    if (asked.searchParams.get('view') === 'version') {
      server.versionAsked.push(`${asked.pathname}${asked.search}`);
      const at = id ? server.stored.get(id) : undefined;
      return route.fulfill({
        status: at ? 200 : 404,
        contentType: 'application/json',
        body: JSON.stringify(at ? { layout: { id, docVersion: at.docVersion, changedBy: at.changedBy ?? 'user' }, ...(server.exportRequest ? { exportRequest: server.exportRequest } : {}), ...(asked.searchParams.has('agent') ? { agentConnected: true } : {}) } : { code: 'LAYOUT_NOT_FOUND' }),
      });
    }
    server.calls.push({ method: request.method(), path: new URL(request.url()).pathname, body });
    const json = (status: number, answer: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(answer) });

    if (request.method() === 'POST' && !id) {
      const newId = `e2e-layout-${++created}`;
      server.stored.set(newId, { title: body?.title ?? '', docVersion: 1, doc: body?.doc });
      return json(201, { layout: { id: newId, title: body?.title ?? '', docVersion: 1, doc: body?.doc } });
    }
    const layout = id ? server.stored.get(id) : undefined;
    if (!id || !layout) return json(404, { error: 'This layout was not found.', code: 'LAYOUT_NOT_FOUND' });
    if (exportsRoute && request.method() === 'POST') {
      // As the real route: an export is of a version the layout has reached.
      if (body?.docVersion !== layout.docVersion) {
        return json(409, { error: 'Save the layout, then export.', code: 'LAYOUT_EXPORT_VERSION_UNKNOWN', docVersion: layout.docVersion });
      }
      return json(201, { export: { id: `e2e-export-${++exported}`, projectId: id, ...body, clipAvailable: true } });
    }
    if (request.method() === 'GET') return json(200, { layout: { id, ...layout } });
    if (request.method() === 'PATCH') {
      if (server.conflictNext) {
        server.conflictNext = false;
        layout.docVersion += 3;
        layout.title = 'Changed elsewhere';
      }
      if (body?.docVersion !== layout.docVersion) {
        return json(409, { error: 'The layout has newer changes. Reload it and try again.', code: 'LAYOUT_VERSION_CONFLICT', docVersion: layout.docVersion });
      }
      layout.docVersion += 1;
      layout.doc = body.doc;
      // As the real route: a save with no title names the layout after its document.
      const named = (body.doc as { name?: unknown } | undefined)?.name;
      if (typeof body.title === 'string') layout.title = body.title;
      else if (typeof named === 'string') layout.title = named;
      return json(200, { layout: { id, title: layout.title, docVersion: layout.docVersion } });
    }
    return json(400, { error: 'Not handled by the stand-in.', code: 'LAYOUT_REQUEST_INVALID' });
  });
  return server;
}

// The page with no layout named is the list of the creator's layouts (layout-studio-library.spec.ts);
// the studio opens on a new layout begun from the sample.
async function openStudio(page: Page, address = '/create-layout?new=sample'): Promise<void> {
  await page.context().addCookies([AUTH_COOKIE]);
  await page.goto(address, { timeout: 0 });
  // Set by the view after its first frame: only the page's script can, so it is also the sign that
  // the page has hydrated and the studio's chunk has run.
  await expect(page.locator('canvas[data-layout-studio-canvas][data-ready="true"]')).toBeVisible(COLD_PAGE);
  await studioHandle(page);
}

/**
 * Waits for `there` while an agent's clip is drawn, for as long as the drawing moves. How long a clip
 * takes is the machine's to say: about 150 frames a second on a GPU, and 4 on a CI runner, which
 * draws in software. A bound in seconds failed a drawing that was at frame 460 of 480 and still going
 * (2026-12-22). So a drawing that stands still fails here, and its time is not the test's. The ten
 * minutes are for one that creeps on without end: eight seconds of clip at a frame every three seconds.
 */
async function whileItDraws(page: Page, there: () => boolean | Promise<boolean>): Promise<void> {
  const STANDS_STILL_MS = 30_000;
  const AT_MOST_MS = 10 * 60_000;
  const began = Date.now();
  let at: string | null = null;
  let movedAt = Date.now();
  while (!(await there())) {
    const now = await askStudio(page, (studio) => {
      const clip = studio.state().agentExport;
      return clip ? `${clip.phase}, ${clip.done} of ${clip.total} frames` : 'no clip';
    });
    if (now !== at) {
      test.setTimeout(test.info().timeout + Date.now() - movedAt);
      at = now;
      movedAt = Date.now();
    } else if (Date.now() - movedAt > STANDS_STILL_MS) {
      throw new Error(`The agent's clip has stood still for ${STANDS_STILL_MS / 1000} s: ${now}.`);
    }
    if (Date.now() - began > AT_MOST_MS) throw new Error(`The agent's clip is still not done after ${AT_MOST_MS / 60_000} minutes: ${now}.`);
    await page.waitForTimeout(50);
  }
}

/**
 * How Deliver's column stands, measured and not assumed from one machine's fonts: its cards scroll
 * as one region over its actions. What a person needs of it: every action whole inside the column
 * with nothing over it; no card over another and nothing inside a card scrolling by itself; every
 * card, the first and the last included, able to be brought whole into the region, top edge and
 * bottom edge (`cardsCut` names any that cannot, with how far short); and every control in a card
 * able to be brought whole into the region. The numbers are in what is returned, so a failure on a
 * runner with other fonts says by how much.
 */
const deliverStanding = (page: Page) =>
  page.evaluate(() => {
    const column = document.querySelector<HTMLElement>('[data-layout-studio-side="deliver"]')!;
    const cards = column.querySelector<HTMLElement>('[data-layout-studio-deliver-cards]')!;
    const foot = column.querySelector<HTMLElement>('[data-layout-studio-actions]')!;
    const inside = (element: Element, box: DOMRect): boolean => {
      const rect = element.getBoundingClientRect();
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        rect.top >= box.top - 0.5 &&
        rect.bottom <= Math.min(box.bottom, window.innerHeight) + 0.5 &&
        rect.left >= box.left - 0.5 &&
        rect.right <= box.right + 0.5
      );
    };
    const onTop = (element: Element): boolean => {
      const rect = element.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit !== null && (hit === element || element.contains(hit));
    };
    const actions = [...foot.querySelectorAll('button, a')].map((element) => ({
      name: element.textContent ?? '',
      whole: inside(element, column.getBoundingClientRect()),
      onTop: onTop(element),
    }));

    const cardBoxes = [...cards.children].map((card) => card.getBoundingClientRect());
    const overlaps: number[][] = [];
    cardBoxes.forEach((a, i) =>
      cardBoxes.forEach((b, j) => {
        if (j > i && a.bottom > b.top + 0.5 && b.bottom > a.top + 0.5) overlaps.push([i, j]);
      }),
    );
    const innerScrollers = [...cards.querySelectorAll<HTMLElement>('*')].filter((element) => {
      const overflow = getComputedStyle(element).overflowY;
      return (overflow === 'auto' || overflow === 'scroll') && element.scrollHeight > element.clientHeight + 1;
    }).length;

    const before = cards.scrollTop;
    const region = () => cards.getBoundingClientRect();
    cards.scrollTop = 0;
    const firstCardReached = cards.firstElementChild!.getBoundingClientRect().top >= region().top - 0.5;
    cards.scrollTop = cards.scrollHeight;
    // Past the region's bottom edge once scrolled to the end: more than half a pixel is a card
    // whose edge a person cannot reach.
    const lastCardBelowBy = cards.lastElementChild!.getBoundingClientRect().bottom - region().bottom;
    const lastCardReached = lastCardBelowBy <= 0.5;
    // Every card in turn: its top edge and its bottom edge can each be brought inside the region,
    // to within a pixel (a scroll lands on a whole pixel, and an edge may sit between two).
    const cardsCut = [...cards.children].flatMap((card, index) => {
      card.scrollIntoView({ block: 'start' });
      const above = region().top - card.getBoundingClientRect().top;
      card.scrollIntoView({ block: 'end' });
      const below = card.getBoundingClientRect().bottom - region().bottom;
      return above > 1 || below > 1 ? [{ card: index, above: Math.round(above * 100) / 100, below: Math.round(below * 100) / 100 }] : [];
    });
    const unreachable = [...cards.querySelectorAll('button, a, select, input, video')]
      .filter((control) => {
        control.scrollIntoView({ block: 'nearest' });
        return !(inside(control, region()) && onTop(control));
      })
      .map((control) => control.getAttribute('aria-label') ?? control.textContent ?? control.tagName);
    cards.scrollTop = before;

    return {
      actions,
      overlaps,
      innerScrollers,
      firstCardReached,
      lastCardReached,
      lastCardBelowBy: Math.round(lastCardBelowBy * 100) / 100,
      cardsCut,
      unreachable,
      // How far the region scrolls, and its own height: fractional where the text size makes a rem so.
      scrollRange: cards.scrollHeight - cards.clientHeight,
      regionHeight: Math.round(region().height * 100) / 100,
      // The actions are under the cards, not over them, and leave the cards room to be read.
      footUnderCards: foot.getBoundingClientRect().top >= region().bottom - 0.5,
      cardsHeight: Math.round(region().height),
    };
  });

/** A larger text size, as a reader sets one in their browser: every rem of the page grows with it. */
async function setTextScale(page: Page, percent: number): Promise<void> {
  await page.evaluate((size) => {
    document.documentElement.style.fontSize = size === 100 ? '' : `${size}%`;
  }, percent);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

const TEXT_SCALES = [100, 110, 125];
const STANDS = { overlaps: [], innerScrollers: 0, firstCardReached: true, lastCardReached: true, cardsCut: [], unreachable: [], footUnderCards: true };

type Mp4Box = { type: string; start: number; end: number };

/** The boxes that lie side by side in a stretch of an MP4: each a size, a four-letter type, then its body. */
function mp4Boxes(file: Buffer, start: number, end: number): Mp4Box[] {
  const found: Mp4Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = file.readUInt32BE(at);
    let header = 8;
    if (size === 1) {
      size = Number(file.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = end - at;
    if (size < header || at + size > end) break;
    found.push({ type: file.toString('latin1', at + 4, at + 8), start: at + header, end: at + size });
    at += size;
  }
  return found;
}

/**
 * How many frames an MP4's video track holds, read from the file: `moov` > `trak` (the one whose
 * handler is `vide`) > `mdia` > `minf` > `stbl` > `stsz`, whose sample count is every frame of a
 * file that is not fragmented. NaN when the file has no such table.
 */
function mp4VideoSampleCount(file: Buffer): number {
  const child = (parent: Mp4Box | undefined, type: string): Mp4Box | undefined =>
    parent ? mp4Boxes(file, parent.start, parent.end).find((box) => box.type === type) : undefined;
  const moov = mp4Boxes(file, 0, file.length).find((box) => box.type === 'moov');
  if (!moov) return Number.NaN;
  for (const trak of mp4Boxes(file, moov.start, moov.end).filter((box) => box.type === 'trak')) {
    const mdia = child(trak, 'mdia');
    const hdlr = child(mdia, 'hdlr');
    // A full box: version and flags, four bytes reserved, then the handler's type.
    if (!hdlr || file.toString('latin1', hdlr.start + 8, hdlr.start + 12) !== 'vide') continue;
    const stsz = child(child(child(mdia, 'minf'), 'stbl'), 'stsz');
    // Version and flags, the size all samples share (0 when each has its own), then the count.
    if (stsz && stsz.end - stsz.start >= 12) return file.readUInt32BE(stsz.start + 8);
  }
  return Number.NaN;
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
    const counts = await askStudio(page, (studio) => studio.counts());
    expect(counts.entities).toBe(4);
    expect(counts.labels).toBe(2);
    expect(counts.frames).toBeGreaterThan(0);
    const editorFrame = await askStudio(page, (studio, size) => studio.cleanFrame({ time: 0, look: 'editor', ...size }), FRAME);
    expect(editorFrame.colours, 'the clean frame is one colour: nothing was drawn').toBeGreaterThan(8);
    const flatFrame = await askStudio(page, (studio, size) => studio.cleanFrame({ time: 3.5, look: 'flat', ...size }), FRAME);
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
    const time = () => askStudio(page, (studio) => studio.state().time);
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
    await expect.poll(() => askStudio(page, (studio) => studio.state().playing)).toBe(true);
    await page.keyboard.press('k');
    await expect.poll(() => askStudio(page, (studio) => studio.state().playing)).toBe(false);
    await page.keyboard.press('c');
    expect(await askStudio(page, (studio) => studio.state().lookThrough)).toBe(true);
    await expect(page.getByRole('radio', { name: 'Camera' })).toBeChecked();
    await askStudio(page, (studio) => studio.setState({ time: 3.5 }));
    await twoFrames(page);
    await saveEvidence(page, '05-camera-view-t3.5');
  });

  test('an edit rebuilds only what it changed', async ({ page }) => {
    await openStudio(page);
    const counts = () => askStudio(page, (studio) => studio.counts());
    type Change = 'none' | 'move' | 'relabel' | 'params';
    const edit = (change: Change) =>
      askStudio(page, (studio, kind) => {
        type Subject = { transform: { position: { x: number } }; label?: { text: string }; params?: Record<string, number> };
        // What every committed edit does: a whole new document, every object in it new.
        const doc = structuredClone(studio.state().doc) as { scenes: { entities: Subject[] }[] };
        const entities = doc.scenes[0].entities;
        if (kind === 'move') entities[1].transform.position.x += 0.5;
        if (kind === 'relabel') entities[1].label!.text = 'AMARA B';
        if (kind === 'params') entities[2].params = { height: 1.1 };
        studio.setState({ doc });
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
    const frame = (look: LayoutLook) =>
      askStudio(page, (studio, [chosen, size]) => studio.cleanFrame({ time: 2.5, look: chosen, ...size }), [look, FRAME] as const);

    const flatAlone = await frame('flat');
    const editorAlone = await frame('editor');
    // Three subjects selected: upstream drew a box around all but the last into exported frames.
    await askStudio(page, (studio) => studio.setState({ selection: { kind: 'entities', entityIds: ['amara', 'kenji', 'car'] } }));
    await twoFrames(page);
    await saveEvidence(page, '06-three-selected');
    expect((await frame('flat')).sha256).toBe(flatAlone.sha256);
    expect((await frame('editor')).sha256).toBe(editorAlone.sha256);
    // The detector sees a difference when there is one: another moment is another frame.
    const later = await askStudio(page, (studio, size) => studio.cleanFrame({ time: 4, look: 'flat', ...size }), FRAME);
    expect(later.sha256).not.toBe(flatAlone.sha256);

    // The clean frame's renderer is set up from the same table as the view's: in the editor's look
    // the two agree on every setting (upstream's export renderer had no tone mapping at all).
    await frame('editor');
    const settings = await askStudio(page, (studio) => studio.rendererSettings());
    expect(settings.cleanFrame).toEqual(settings.view);
    // The same frame asked for twice is the same picture.
    expect(
      await askStudio(page, (studio, size) => studio.cleanFrameDifference({ time: 2.5, look: 'flat' }, { time: 2.5, look: 'flat' }, size), FRAME),
    ).toBe(0);
    // Two WebGL contexts and no more: the view's and the clean frame's.
    expect(await askStudio(page, (studio) => studio.contexts())).toBe(2);
  });

  test("a scene's own light is drawn in the studio, and never in the clip", async ({ page }) => {
    await openStudio(page);
    const doc = await askStudio(page, (studio) => studio.state().doc as unknown as LayoutDoc);
    const scene = doc.scenes[0];
    const lit = (fields: Record<string, unknown>): LayoutDoc => {
      const light = Object.keys(fields).length > 0 ? [{ op: 'set_light', sceneId: scene.id, ...fields }] : [];
      const result = applyLayoutOps(doc, [{ op: 'set_environment', sceneId: scene.id, lighting: 'night' }, ...light]);
      if (!result.ok) throw new Error(JSON.stringify(result.errors));
      return result.doc;
    };
    const frames = async (name: string, next: LayoutDoc) => {
      await askStudio(page, (studio, given) => studio.setState({ doc: given }), next);
      await twoFrames(page);
      const [editor, flat] = await askStudio(
        page,
        async (studio, size) => [await studio.cleanFrame({ time: 2.5, look: 'editor', ...size }), await studio.cleanFrame({ time: 2.5, look: 'flat', ...size })],
        FRAME,
      );
      if (EVIDENCE_DIR) fs.writeFileSync(path.join(EVIDENCE_DIR, `light-${name}.png`), Buffer.from(editor.png.split(',')[1], 'base64'));
      return { editor: editor.sha256, flat: flat.sha256 };
    };
    if (EVIDENCE_DIR) fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

    const from = (side: string) => ({ from: { shotId: scene.shots[0].id, side }, elevationDeg: 25 });
    const plain = await frames('night', lit({}));
    const back = await frames('back-left', lit({ ...from('back_left'), color: '#9fb6d8' }));
    const front = await frames('front-right', lit({ ...from('front_right'), color: '#9fb6d8' }));
    const lamps = await frames('lamps', lit({ ...from('back_left'), lamps: [{ lampId: 'warm', x: 0.5, y: 2.4, z: 1, level: 1, on: 'amara' }, { lampId: 'red', x: -1, y: 2, z: 1, color: '#e5484d', level: 1, on: 'kenji' }] }));
    expect(new Set([plain, back, front, lamps].map(({ editor }) => editor)).size).toBe(4);
    expect(new Set([plain, back, front, lamps].map(({ flat }) => flat)).size).toBe(1);
    // Taken out again, the view is what it was before there were any.
    expect(await frames('night-again', lit({}))).toEqual(plain);
    await saveEvidence(page, 'light-card');
  });

  test('light, lines and looks set in the panels reach the prompt Deliver writes', async ({ page }) => {
    // The creator's library: a clip, which is no picture to choose, and two pictures.
    const RAINCOAT = 'aaaaaaaa-0000-4000-8000-000000000001';
    const drawn = (colour: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#c9ced6"/><circle cx="150" cy="110" r="50" fill="#8a5a44"/><path d="M70 390 L95 185 H205 L230 390 Z" fill="${colour}"/></svg>`;
    const library = [
      { id: 'aaaaaaaa-0000-4000-8000-000000000003', category: 'video', title: 'A clip', colour: '#000000' },
      { id: RAINCOAT, category: 'image', title: 'Red raincoat', colour: '#d92d20' },
      { id: 'aaaaaaaa-0000-4000-8000-000000000002', category: 'image', title: 'Blue coat', colour: '#2563eb' },
    ].map(({ colour, ...creation }) => ({ ...creation, status: 'succeeded', prompt: null, output_url: `https://media.example/${creation.id}.png`, preview_url: `https://media.example/${creation.id}.svg`, colour }));
    await page.route(/https:\/\/media\.example\//, (route) => {
      const one = library.find(({ id }) => route.request().url().includes(id))!;
      return route.fulfill({ status: 200, contentType: 'image/svg+xml', body: drawn(one.colour) });
    });
    const asked: string[] = [];
    await page.route(/\/api\/generations\?/, (route) => {
      if (route.request().headers().authorization !== SESSION_BEARER) return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      const params = new URL(route.request().url()).searchParams;
      asked.push(params.toString());
      const ids = params.get('ids')?.split(',');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ generations: library.filter(({ id }) => !ids || ids.includes(id)), pagination: { nextCursor: null } }) });
    });
    await openStudio(page);
    const step = (name: string) => page.getByRole('radio', { name }).click();
    const card = async (selector: string, name: string) => {
      await page.locator(selector).scrollIntoViewIfNeeded();
      await saveEvidence(page, name);
    };
    await step('Stage');
    await page.getByRole('combobox', { name: 'Time of day' }).selectOption('goldenHour');
    await page.getByRole('combobox', { name: 'Light from' }).selectOption('left');
    await page.getByRole('button', { name: 'Add a lamp' }).click();
    await card('[data-layout-studio-light]', '30-light-card');

    await page.getByRole('button', { name: /^AMARA/ }).first().click();
    const looks = page.locator('[data-layout-studio-looks]');
    await looks.getByRole('group', { name: 'AMARA' }).getByRole('textbox', { name: 'In words' }).fill('red raincoat, black bag');
    await looks.getByRole('group', { name: 'The place' }).getByRole('textbox', { name: 'In words' }).fill('wet street, neon signs');
    await looks.getByRole('group', { name: 'AMARA' }).getByRole('button', { name: 'Choose a picture' }).click();
    const picker = page.getByRole('dialog', { name: 'A picture for AMARA' });
    await expect(picker.getByRole('listitem')).toHaveCount(2);
    await saveEvidence(page, '34-picture-picker');
    await picker.getByRole('button', { name: 'Red raincoat' }).click();
    await expect(picker).toHaveCount(0);
    await expect(looks.getByRole('img', { name: 'The picture for AMARA' })).toBeVisible();
    await card('[data-layout-studio-looks]', '35-look-card');

    await step('Shoot');
    await page.getByRole('button', { name: 'Add a line' }).click();
    await page.getByRole('textbox', { name: 'What do they say?' }).fill('Wait for me!');
    await page.getByRole('textbox', { name: 'What do they say?' }).press('Enter');
    await page.getByRole('combobox', { name: 'Who says it' }).selectOption('amara');
    const sound = page.locator('[data-layout-studio-sound]');
    // Cancel is pressed with words in the field, which the press takes the focus out of: nothing is added.
    await sound.getByRole('button', { name: 'Add music' }).click();
    const music = sound.getByRole('textbox', { name: 'What music plays?' });
    await expect(music).toBeFocused();
    await page.keyboard.type('slow piano <3');
    await page.keyboard.press('Enter');
    await expect(music).toHaveAccessibleDescription(/can't be made: .*angle brackets/);
    await expect(music).toHaveValue('slow piano <3');
    await sound.getByRole('button', { name: 'Cancel' }).click();
    await expect(music).toHaveCount(0);
    await expect(sound.getByRole('button', { name: 'Add music' })).toBeFocused();
    await expect(page.locator('[data-layout-studio-cues] span')).toHaveCount(1);
    await card('[data-layout-studio-sound]', '31-sound-card');

    await step('Deliver');
    const prompt = page.locator('[data-layout-studio-prompt-text]');
    await expect(prompt).toContainText('LIGHT: Golden hour, warm low sun. The main light is', COLD_PAGE);
    await expect(prompt).toContainText('AMARA: “Wait for me!”');
    const goal = page.getByRole('textbox', { name: 'What happens in this shot' });
    await goal.fill('Amara runs for the taxi');
    await goal.blur();
    await expect(prompt).toContainText('GOAL: Amara runs for the taxi.');
    await goal.fill('');
    await goal.blur();
    await expect(prompt).not.toContainText('Amara runs for the taxi');
    await expect(goal).toHaveValue('');
    await page.getByRole('combobox', { name: 'Write it for' }).selectOption('muse-video-2.0');
    await expect(prompt).toContainText('First frame:');
    await expect(prompt).toContainText('REFERENCES: @amara is AMARA: red raincoat, black bag. The place: wet street, neon signs.');
    await expect(page.locator('[data-layout-studio-prompt-notes="pictures"] li')).toHaveText(['@amara: AMARA']);
    // What the layout holds of the picture is its id: no address goes into it, or out to be saved.
    const doc = JSON.stringify(await askStudio(page, (studio) => studio.state().doc));
    expect(doc).toContain(`"generationId":"${RAINCOAT}"`);
    expect(doc).not.toContain('media.example');
    expect(asked.length).toBeGreaterThan(0);
    await card('[data-layout-studio-prompt]', '32-prompt-card');
    await page.getByRole('button', { name: 'Copy the prompt' }).scrollIntoViewIfNeeded();
    await saveEvidence(page, '33-prompt-copy');
  });

  test('placing and dropping to the ground work beside a labelled subject', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await openStudio(page);

    // Upstream issue 8: both rays below run through entity roots that hold label sprites, and
    // three.js throws on a sprite when the ray has no camera. The sample has two labelled people.
    await standInLayoutServer(page);
    await askStudio(page, (studio) => {
      // Lifted a metre first, so that there is a way down for the ray to find.
      studio.gesture({ kind: 'moved', moves: [{ entityId: 'amara', dx: 0, dy: 1, dz: 0, dRotationY: 0 }] });
      studio.setState({ selection: { kind: 'entity', entityId: 'amara' } });
      studio.snapSelectionToGround();
      studio.setState({ selection: null, tool: { kind: 'place', assetId: 'person.child' } });
    });
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
    await twoFrames(page);

    const gestures = await askStudio(page, (studio) => studio.gestures());
    expect(gestures.map((gesture) => gesture.kind)).toEqual(['moved', 'placed']);
    expect(pageErrors).toEqual([]);
    // Both became edits: she is back on the ground she was lifted from, and the child is in the scene.
    const scene = await askStudio(page, (studio) => {
      type Subject = { id: string; transform: { position: { y: number } } };
      const doc = studio.state().doc as { scenes: { entities: Subject[] }[] };
      return doc.scenes[0].entities.map((entity) => ({ id: entity.id, y: entity.transform.position.y }));
    });
    expect(scene.find((entity) => entity.id === 'amara')!.y).toBeCloseTo(0.2, 2);
    expect(scene.map((entity) => entity.id)).toContain('child-1');
  });

  test('a press that drags the view picks nothing, and a click picks what it lands on', async ({ page }) => {
    await openStudio(page);
    const selection = () => askStudio(page, (studio) => studio.state().selection);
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

  test("a press through the shot's camera picks the subject it lands on, and a press on the corner preview is not the scene's", async ({ page }) => {
    await openStudio(page);
    const selection = () => askStudio(page, (studio) => studio.state().selection);
    const amara = () => askStudio(page, (studio) => studio.subject('amara')!);
    const canvas = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;

    // The corner preview, lower right in the free view. A press on it reached the orientation
    // helper, which is not drawn while the preview is, and swung the view round to an axis.
    const drawnBefore = (await amara()).page;
    await page.mouse.click(canvas.x + canvas.width - 14 - 60, canvas.y + canvas.height - 14 - 34);
    await page.waitForTimeout(700);
    const drawnAfter = (await amara()).page;
    expect(drawnAfter.x).toBeCloseTo(drawnBefore.x, 0);
    expect(drawnAfter.y).toBeCloseTo(drawnBefore.y, 0);
    expect(await selection()).toBeNull();

    // Through the camera. Its own body stands exactly where it is and was the nearest thing under
    // almost every press, so the press picked the camera; and the press was measured on the whole
    // canvas, where the picture is letterboxed.
    await page.keyboard.press('c');
    await expect.poll(() => askStudio(page, (studio) => studio.state().lookThrough)).toBe(true);
    const seen = (await amara()).body;
    await page.mouse.click(seen.x, seen.y);
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'amara' });
    await saveEvidence(page, '07b-picked-through-the-camera');
  });

  test('G, R and S take hold of the selection: the pointer leads, an axis and a number narrow it, and it is kept or put back', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await standInLayoutServer(page);
    await openStudio(page);
    type Transform = { position: { x: number; y: number; z: number }; rotationY: number; scale: number };
    const kenji = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as { scenes: { entities: { id: string; transform: Transform }[] }[] };
        return doc.scenes[0].entities.find((entity) => entity.id === 'kenji')!.transform;
      });
    const drawn = async () => (await askStudio(page, (studio) => studio.subject('kenji')))!;
    const selection = () => askStudio(page, (studio) => studio.state().selection);
    const hold = page.locator('[data-layout-studio-hold]');
    const notice = page.locator('[data-layout-studio-notice]');
    const start = await kenji();

    await page.getByRole('button', { name: 'KENJI' }).click();
    // The point fits the selection in the view, so everything below happens well inside it.
    await page.keyboard.press('.');
    let at = (await drawn()).page;
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    expect(Math.abs(at.x - (box.x + box.width / 2))).toBeLessThan(box.width / 4);

    // G: he follows the pointer over the ground, and nothing is written until it is kept.
    await page.mouse.move(at.x + 40, at.y + 40);
    await page.keyboard.press('g');
    await expect(hold).toHaveAttribute('data-layout-studio-hold', 'move');
    await page.mouse.move(at.x - 60, at.y + 90, { steps: 4 });
    const followed = await drawn();
    expect(Math.hypot(followed.x - start.position.x, followed.z - start.position.z)).toBeGreaterThan(0.1);
    expect(await kenji()).toEqual(start);
    // X and a number: exactly two metres along it, wherever the pointer is.
    await page.keyboard.press('x');
    await page.keyboard.type('2');
    await expect(hold).toHaveAttribute('data-layout-studio-hold-axis', 'x');
    await expect(hold).toContainText('X 2 m');
    await saveEvidence(page, '07b-held-move');
    await page.keyboard.press('Enter');
    await expect(hold).toHaveCount(0);
    await expect(notice).toHaveText('Moved KENJI');
    const moved = await kenji();
    expect(moved.position.x).toBeCloseTo(start.position.x + 2, 6);
    expect(moved.position.z).toBe(start.position.z);

    // R and a number, put back with Esc: nothing is changed, and he is still selected.
    await page.keyboard.press('r');
    await page.keyboard.type('90');
    await expect(hold).toContainText('90°');
    await page.keyboard.press('Escape');
    await expect(hold).toHaveCount(0);
    expect(await kenji()).toEqual(moved);
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'kenji' });

    // S by the pointer, twice as far from him as it was, kept by a press that picks nothing.
    await page.keyboard.press('.');
    at = (await drawn()).page;
    await page.mouse.move(at.x + 50, at.y);
    await page.keyboard.press('s');
    await page.mouse.move(at.x + 100, at.y, { steps: 4 });
    // Twice as far, give or take the pixel a pointer's place is rounded to.
    await expect(hold).toContainText(/× (1\.9\d|2|2\.0\d)(?!\d)/);
    // A typed factor takes over from the pointer, which can then go anywhere.
    await page.keyboard.type('2');
    await expect(hold).toContainText('Typed 2');
    // Kept by a press on a button of the bar, which is the hold's and not the button's: the step stays.
    const shoot = (await page.getByRole('radio', { name: 'Shoot' }).boundingBox())!;
    await page.mouse.click(shoot.x + shoot.width / 2, shoot.y + shoot.height / 2);
    await expect(hold).toHaveCount(0);
    await expect(notice).toHaveText('Resized KENJI');
    expect((await kenji()).scale).toBe(2);
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'kenji' });
    expect((await askStudio(page, (studio) => studio.state().mode))).toBe('stage');
    // The press after it is its own again.
    await page.mouse.click(shoot.x + shoot.width / 2, shoot.y + shoot.height / 2);
    expect((await askStudio(page, (studio) => studio.state().mode))).toBe('shoot');
    await page.keyboard.press('1');
    await page.mouse.move(at.x + 100, at.y);

    // The right button puts a hold back.
    await page.keyboard.press('g');
    await page.mouse.move(at.x + 160, at.y + 60, { steps: 3 });
    await page.mouse.click(at.x + 160, at.y + 60, { button: 'right' });
    await expect(hold).toHaveCount(0);
    expect((await kenji()).position).toEqual(moved.position);

    // Shift+D leaves a copy where he stands and hands it to the pointer at once. Put back, the
    // copy is taken out again, and he is the selection as before: none is left standing in him.
    const copy = page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'Man' });
    await page.keyboard.press('Shift+D');
    await expect(hold).toHaveAttribute('data-layout-studio-hold', 'move');
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'man-1' });
    await expect(copy).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(copy).toHaveCount(0);
    expect(await selection()).toEqual({ kind: 'entity', entityId: 'kenji' });
    // Kept, it is one step of Undo for the copy and the move together... the copy, then the move.
    await page.keyboard.press('Shift+D');
    await page.keyboard.press('x');
    await page.keyboard.type('1');
    await page.keyboard.press('Enter');
    await expect(copy).toBeVisible();
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+z');
    await expect(copy).toHaveCount(0);

    // A press that keeps a hold over a field does not put the caret in it: the next key is a key.
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    const nameField = page.getByLabel('Name', { exact: true });
    const field = (await nameField.boundingBox())!;
    await page.keyboard.press('g');
    await page.keyboard.press('x');
    await page.keyboard.type('1');
    await page.mouse.click(field.x + field.width / 2, field.y + field.height / 2);
    await expect(hold).toHaveCount(0);
    await expect(nameField).not.toBeFocused();
    await page.keyboard.press('ControlOrMeta+z');

    // Each kept hold is one step of Undo.
    await page.keyboard.press('ControlOrMeta+z');
    expect((await kenji()).scale).toBe(1);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await kenji()).toEqual(start);

    // A hold begun from his row, the pointer still on it and off the view: it starts from there,
    // so a little move of the pointer is a little move of his, not the way from the view to the row.
    // A turn, which is measured on the page alone: a little way down the row is a few degrees,
    // not none (the pointer is heard off the view) and not the angle from the view to the row.
    await page.keyboard.press('Alt+a');
    const row = page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' });
    await row.click();
    const on = (await row.boundingBox())!;
    await page.keyboard.press('r');
    await expect(hold).toHaveAttribute('data-layout-studio-hold', 'turn');
    await page.mouse.move(on.x + on.width / 2, on.y + on.height / 2 + 14, { steps: 2 });
    const turned = Math.abs(parseFloat((await hold.locator('[data-layout-studio-hold-value]').innerText()).replace('−', '-')));
    expect(turned).toBeGreaterThan(0);
    expect(turned).toBeLessThan(15);
    await page.keyboard.press('Escape');
    expect(await kenji()).toEqual(start);
    expect(pageErrors).toEqual([]);
  });

  test('a rider dragged alone leaves its parent where it is, and a drag carries the whole selection and whoever rides it', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const sample = await askStudio(page, (studio) => studio.state());
    const put = (entityId: string, assetId: string, x: number, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: sample.sceneId, entityId, assetId, x, z: 4, ...more });
    // The rider is listed before what it rides, on a plain floor and clear of the sample's people.
    const staged = applyLayoutOps(sample.doc as LayoutDoc, [
      put('crate', 'prim.cube', 20, { y: 1 }), put('cart', 'prim.cube', 20), put('post', 'prim.cube', 23), { op: 'attach_entity', entityId: 'crate', parentId: 'cart' },
    ]);
    if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
    server.stored.set('stored-3', { title: 'A cart', docVersion: 1, doc: staged.doc });
    await openStudio(page, '/create-layout?id=stored-3');
    const where = (id: string) => askStudio(page, (studio, of) => studio.subject(of), id).then((subject) => subject!);
    const all = async () => ({ crate: await where('crate'), cart: await where('cart'), post: await where('post') });
    const select = async (...entityIds: string[]) => {
      await askStudio(page, (studio, ids) => studio.setState({ selection: ids.length > 1 ? { kind: 'entities', entityIds: ids } : { kind: 'entity', entityId: ids[0] } }), entityIds);
      await page.keyboard.press('.');
      await expect.poll(() => askStudio(page, (studio) => studio.atRest())).toBe(true);
      expect((await where(entityIds.at(-1)!)).gizmo).toBe(true);
    };
    /** Carries the gizmo of the last one selected off, and leaves the button down. */
    const drag = async (id: string) => {
      const { page: at } = await where(id);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 70, at.y + 12, { steps: 6 });
    };
    type Places = Awaited<ReturnType<typeof all>>;
    const gone = (now: Places, was: Places, id: keyof Places) => [now[id].x - was[id].x, now[id].z - was[id].z] as const;
    const expectTogether = (now: Places, was: Places, one: keyof Places, other: keyof Places) => {
      const [a, b] = [gone(now, was, one), gone(now, was, other)];
      expect(Math.hypot(...a), `${one} was carried`).toBeGreaterThan(0.2);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1]), `${other} goes with ${one}`).toBeLessThan(0.001);
    };

    // The rider by itself, before anything it rides has moved: it goes with the hand, not back to its
    // place on the cart, which stays.
    await select('crate');
    const first = await all();
    await drag('crate');
    await expect.poll(async () => Math.hypot(...gone(await all(), first, 'crate')), 'the rider goes with the hand').toBeGreaterThan(0.2);
    const lifted = await all();
    expect(gone(lifted, first, 'cart')).toEqual([0, 0]);
    await page.mouse.up();
    await expect.poll(async () => server.stored.get('stored-3')!.docVersion, { timeout: 15_000 }).toBe(2);
    const seated = await all();
    expect(gone(seated, first, 'cart')).toEqual([0, 0]);
    expect(Math.hypot(...gone(seated, lifted, 'crate')), 'the rider stays where it was let go').toBeLessThan(0.05);

    // The cart and the post are selected, and the gizmo is on the post. The crate is only a rider.
    await select('cart', 'post');
    await drag('post');
    await expect.poll(async () => Math.hypot(...gone(await all(), seated, 'crate')), 'the rider is drawn where the drag has its cart').toBeGreaterThan(0.2);
    const held = await all();
    expectTogether(held, seated, 'post', 'cart');
    expectTogether(held, seated, 'cart', 'crate');
    await page.mouse.up();
    await expect.poll(async () => server.stored.get('stored-3')!.docVersion, { timeout: 15_000 }).toBe(3);
    const kept = await all();
    expectTogether(kept, seated, 'post', 'cart');
    expectTogether(kept, seated, 'cart', 'crate');
  });

  test('the number pad looks from the front and from the top, and A selects every subject', async ({ page }) => {
    await openStudio(page);
    const places = async () => {
      const [amara, kenji] = await askStudio(page, (studio) => [studio.subject('amara')!.page, studio.subject('kenji')!.page]);
      return { amara, kenji };
    };
    // The view turns about its centre, which is drawn at the middle of the canvas: Amara stands
    // right of it and toward the viewer (x 4.8, z 8), Kenji right of it and a little away (x 5.6, z -1).
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    // From the top, forward is up the page: she is drawn below the middle and he above it.
    await page.keyboard.press('Numpad7');
    let seen = await places();
    expect(seen.amara.y).toBeGreaterThan(middle.y);
    expect(seen.kenji.y).toBeLessThan(middle.y);
    // From the front, right is the page's right: both stand right of the middle.
    await page.keyboard.press('Numpad1');
    seen = await places();
    expect(seen.amara.x).toBeGreaterThan(middle.x);
    expect(seen.kenji.x).toBeGreaterThan(middle.x);
    // The pad's 9 goes round to the other side, as Ctrl+1 does: both are left of it.
    await page.keyboard.press('Numpad9');
    seen = await places();
    expect(seen.amara.x).toBeLessThan(middle.x);
    expect(seen.kenji.x).toBeLessThan(middle.x);
    await page.keyboard.press('Numpad1');
    await page.keyboard.press('Control+Numpad1');
    expect((await places()).kenji.x).toBeCloseTo(seen.kenji.x, 0);
    // From the right, toward the viewer is the page's left: she is left of the middle and he right of it.
    await page.keyboard.press('Numpad3');
    seen = await places();
    expect(seen.amara.x).toBeLessThan(middle.x);
    expect(seen.kenji.x).toBeGreaterThan(middle.x);
    // A step of the pad's 6 turns the view, and + brings it closer: he is drawn farther from the middle.
    const before = seen.kenji;
    await page.keyboard.press('NumpadAdd');
    seen = await places();
    expect(Math.abs(seen.kenji.x - middle.x)).toBeGreaterThan(Math.abs(before.x - middle.x));
    await page.keyboard.press('Numpad6');
    expect((await places()).kenji.x).not.toBeCloseTo(seen.kenji.x, 0);

    await page.keyboard.press('a');
    expect(await askStudio(page, (studio) => studio.state().selection)).toEqual({ kind: 'entities', entityIds: ['amara', 'kenji', 'car'] });
    await page.keyboard.press('Alt+a');
    expect(await askStudio(page, (studio) => studio.state().selection)).toBeNull();
  });

  test('H puts the selection out of sight in the free view alone, and the camera is held as a subject is', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const outline = page.locator('[data-layout-studio-outline]');
    const notice = page.locator('[data-layout-studio-notice]');
    const frame = (look: 'editor' | 'flat') => askStudio(page, (studio, given) => studio.cleanFrame({ time: 0, width: 320, height: 180, look: given }), look);
    const before = await frame('flat');

    await outline.getByRole('button', { name: 'AMARA' }).click();
    await expect(page.locator('[data-layout-studio-keys="subject"]')).toBeVisible();
    await page.keyboard.press('h');
    await expect(notice).toHaveText('Hidden in the free view. The camera still sees it.');
    expect(await askStudio(page, (studio) => studio.state().selection)).toBeNull();
    await expect(outline.locator('[data-layout-studio-eye="hidden"]')).toHaveCount(1);
    await saveEvidence(page, '07c-hidden-in-free-view');
    // The clip is of the layout, not of what the studio has put out of sight: the same frame, to the pixel.
    expect((await frame('flat')).sha256).toBe(before.sha256);
    // Nothing of it is an edit: the sample is still the sample, with nothing to save or undo.
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Sample layout');
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Alt+h');
    await expect(notice).toHaveText('Everything is shown again.');
    await expect(outline.locator('[data-layout-studio-eye="hidden"]')).toHaveCount(0);

    // The camera: G, an axis and a number move it, and the move is its key's.
    type Key = { time: number; position: { x: number; y: number; z: number } };
    const cameraKeys = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as { scenes: { shots: { camera: { marks: Key[] } }[] }[] };
        return doc.scenes[0].shots[0].camera.marks.map((key) => ({ time: key.time, position: key.position }));
      });
    const keysBefore = await cameraKeys();
    await outline.getByRole('button', { name: 'Camera' }).click();
    await expect(page.locator('[data-layout-studio-keys="camera"]')).toBeVisible();
    await page.keyboard.press('g');
    await page.keyboard.press('y');
    await page.keyboard.type('1');
    await expect(page.locator('[data-layout-studio-hold]')).toContainText('Y 1 m');
    await page.keyboard.press('Enter');
    await expect(notice).toHaveText('Moved the camera');
    const keysAfter = await cameraKeys();
    expect(keysAfter[0].position.y).toBeCloseTo(keysBefore[0].position.y + 1, 6);
    expect(keysAfter[0].position.x).toBeCloseTo(keysBefore[0].position.x, 6);
    // S has nothing to size on a camera: it is a move, and Esc puts it back.
    await page.keyboard.press('s');
    await expect(page.locator('[data-layout-studio-hold]')).toHaveAttribute('data-layout-studio-hold', 'move');
    await page.keyboard.press('Escape');
    expect(await cameraKeys()).toEqual(keysAfter);
  });

  test('Undo waits for a gizmo drag to end: the drag is kept where the hand left it, and is the step Undo then takes back', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const kenji = async () => (await askStudio(page, (studio) => studio.subject('kenji')))!;
    const stored = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as LayoutDoc;
        return doc.scenes[0]!.entities.find((entity) => entity.id === 'kenji')!.transform.position.x;
      });
    /** Takes hold of the gizmo on KENJI, and carries it off. The button stays down. */
    const drag = async () => {
      const { page: at } = await kenji();
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 60, at.y + 10, { steps: 6 });
    };
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    const start = await kenji();
    expect(start.gizmo).toBe(true);
    const placed = await stored();

    // A first drag, kept: the step an Undo pressed too early would take back.
    await drag();
    await page.mouse.up();
    await expect.poll(stored).not.toBeCloseTo(placed, 1);
    const first = await stored();

    // A second drag, and Ctrl/Cmd+Z with the button still down. Nothing is undone under the hand.
    const drawnFirst = (await kenji()).x;
    await drag();
    const carried = (await kenji()).x;
    expect(carried).not.toBeCloseTo(drawnFirst, 1);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await stored()).toBeCloseTo(first, 6);
    expect((await kenji()).x).toBeCloseTo(carried, 2);
    // The hand goes on, and lets go: he is where it left him, moved from where the first drag left
    // him by as far as the hand carried him.
    const { page: at } = await kenji();
    await page.mouse.move(at.x + 30, at.y + 5, { steps: 3 });
    const left = (await kenji()).x;
    await page.mouse.up();
    await expect.poll(stored).not.toBeCloseTo(first, 1);
    expect((await kenji()).x).toBeCloseTo(left, 1);
    expect((await stored()) - first).toBeCloseTo(left - drawnFirst, 1);

    // Each drag is a step: Undo takes the second back, then the first.
    await page.keyboard.press('ControlOrMeta+z');
    expect(await stored()).toBeCloseTo(first, 6);
    await page.keyboard.press('ControlOrMeta+z');
    expect(await stored()).toBeCloseTo(placed, 6);
    expect((await kenji()).x).toBeCloseTo(start.x, 2);
  });

  // The review of that fix (2026-12-24): the gizmo's own "held" is put down only by a release it
  // takes for its own, a pointerup of the first button. Let go under another button, the browser
  // tells the last release as that button's: the drag never ended, was never kept, and Undo and
  // Redo then did nothing, in silence, until a whole new click on the view.
  test('a gizmo drag let go under another button is ended and kept, and Undo says why it waits and then answers', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const kenji = async () => (await askStudio(page, (studio) => studio.subject('kenji')))!;
    const stored = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as LayoutDoc;
        return doc.scenes[0]!.entities.find((entity) => entity.id === 'kenji')!.transform.position.x;
      });
    const notice = page.locator('[data-layout-studio-notice]');
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    expect((await kenji()).gizmo).toBe(true);
    const placed = await stored();

    // Held by the first button and carried; Undo under the hand waits, and says so.
    const { page: at } = await kenji();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 10, { steps: 6 });
    await page.keyboard.press('ControlOrMeta+z');
    await expect(notice).toHaveText('Let go of what you are dragging first.');
    expect(await stored()).toBeCloseTo(placed, 6);

    // The second button goes down, the first comes up, then the second.
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'left' });
    await page.mouse.up({ button: 'right' });
    // The drag is over: where the hand left him is kept, as one step.
    await expect.poll(stored).not.toBeCloseTo(placed, 1);
    await expect(notice).toHaveText('Moved KENJI');
    // And Undo answers.
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(stored).toBeCloseTo(placed, 6);
    await expect(notice).toHaveText('Undid: Moved KENJI');
  });

  // The check of those fixes (2026-12-24, late). A field writes as it loses the focus, and a press
  // on the view takes the focus only after the gizmo has taken hold: the field's write met a held
  // gizmo, was refused, and what had been typed was gone.
  test('a name still in its field is kept when the next press is on the gizmo, and that press moves nothing', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const kenji = async () => (await askStudio(page, (studio) => studio.subject('kenji')))!;
    const stored = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as LayoutDoc;
        const entity = doc.scenes[0]!.entities.find((candidate) => candidate.id === 'kenji')!;
        return { label: entity.label?.text ?? null, x: entity.transform.position.x };
      });
    const notice = page.locator('[data-layout-studio-notice]');
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    expect((await kenji()).gizmo).toBe(true);
    const placed = (await stored()).x;
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('BOSS');
    await expect(name).toBeFocused();
    // Straight from the field to the gizmo, no Enter: a press and a short carry. The name is
    // written, and the press is spent on that: the handles under it are not yet drawn for the
    // layout as it now is.
    const { page: at } = await kenji();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 40, at.y + 6, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await stored()).label).toBe('BOSS');
    expect((await stored()).x).toBeCloseTo(placed, 6);
    // The next press is the gizmo's, as any press on it is.
    const { page: again } = await kenji();
    await page.mouse.move(again.x, again.y);
    await page.mouse.down();
    await page.mouse.move(again.x + 60, again.y + 10, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await stored()).x).not.toBeCloseTo(placed, 1);
    await expect(notice).toHaveText('Moved BOSS');
  });

  // Ending a drag as the window is left switched the free view's own controls on again with the
  // button still down, and they had heard that press too: the next move swung the view round.
  test('a window left in the middle of a gizmo drag does not swing the view: the drag goes on and is kept at the release', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const kenji = async () => (await askStudio(page, (studio) => studio.subject('kenji')))!;
    const amara = async () => (await askStudio(page, (studio) => studio.subject('amara')))!;
    const stored = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as LayoutDoc;
        return doc.scenes[0]!.entities.find((entity) => entity.id === 'kenji')!.transform.position.x;
      });
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    expect((await kenji()).gizmo).toBe(true);
    const placed = await stored();
    const stood = (await amara()).page;

    const { page: at } = await kenji();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + 60, at.y + 10, { steps: 6 });
    // The window is left with the button down (another app comes to the front), and the hand
    // moves on.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.mouse.move(at.x + 140, at.y + 40, { steps: 8 });
    // The view has not turned: someone the hand never touched is drawn where she was.
    const now = (await amara()).page;
    expect(Math.abs(now.x - stood.x)).toBeLessThan(2);
    expect(Math.abs(now.y - stood.y)).toBeLessThan(2);
    // Nothing is written under the hand, and the release keeps the move.
    expect(await stored()).toBeCloseTo(placed, 6);
    await page.mouse.up();
    await expect.poll(stored).not.toBeCloseTo(placed, 1);
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText('Moved KENJI');
  });

  // Four fixes of the feature review (2026-12-24) that were live with no browser check of their own.

  test('the box round a selected subject is drawn where the subject is after a jump of the playhead', async ({ page }) => {
    await openStudio(page);
    const canvas = page.locator('canvas[data-layout-studio-canvas]');
    const amara = async () => (await askStudio(page, (studio) => studio.subject('amara')))!;
    const frames = () => askStudio(page, (studio) => studio.counts().frames);
    const atRest = () => expect.poll(() => askStudio(page, (studio) => studio.atRest()), { timeout: 15_000 }).toBe(true);
    /** The view as it was last drawn: a picture of the page, which asks the view for nothing. */
    const drawn = async () => (await canvas.screenshot()).toString('base64');
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'AMARA' }).click();
    // The pointer off the view from here on: over it, a move lights the gizmo and asks for a frame.
    await page.mouse.move(4, 4);
    await atRest();
    const stood = await amara();

    // To the shot's last moment, where her walk has taken her across the picture. One frame is
    // drawn for it, the one the box used to be a frame behind in: fitted after a frame was drawn,
    // it stayed where she had stood until something else asked for another.
    const before = await frames();
    await page.keyboard.press('End');
    await atRest();
    expect((await frames()) - before).toBe(1);
    const stands = await amara();
    const box = (await canvas.boundingBox())!;
    /** A subject's place in the picture: her feet, and a metre of her height in pixels there. */
    const placeOf = (subject: typeof stands) => ({ x: subject.page.x - box.x, y: subject.page.y - box.y, metre: Math.abs(subject.page.y - subject.body.y) });
    const [was, is] = [placeOf(stood), placeOf(stands)];
    // Where she is now is in the picture, whole, and well away from where she stood.
    expect(is.x).toBeGreaterThan(is.metre);
    expect(is.x).toBeLessThan(box.width - is.metre);
    expect(is.y).toBeGreaterThan(2.1 * is.metre);
    expect(is.y).toBeLessThan(box.height - 0.4 * is.metre);
    expect(Math.hypot(is.x - was.x, is.y - was.y)).toBeGreaterThan(3 * is.metre);
    const selected = await drawn();
    // Still that one frame: nothing drew the box again between the jump and the picture.
    expect((await frames()) - before).toBe(1);
    // The same moment with nothing selected: the box is in the first picture and not in this one.
    await page.keyboard.press('Alt+a');
    expect(await askStudio(page, (studio) => studio.state().selection)).toBeNull();
    await atRest();
    const plain = await drawn();

    const boxLines = await page.evaluate(
      async ({ selected, plain, at, canvasWidth }) => {
        const pixels = async (png: string) => {
          const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
          context.drawImage(bitmap, 0, 0);
          return { data: context.getImageData(0, 0, bitmap.width, bitmap.height).data, width: bitmap.width, height: bitmap.height };
        };
        const [a, b] = [await pixels(selected), await pixels(plain)];
        const scale = a.width / canvasWidth;
        // The box's own colour (0xf5a524) and its softened edges.
        const amber = (data: Uint8ClampedArray, index: number): boolean => {
          const [r, g, blue] = [data[index]!, data[index + 1]!, data[index + 2]!];
          return r >= 150 && g >= 100 && g <= 190 && blue <= 90 && r - g >= 30 && r - blue >= 90;
        };
        // Round her: from over her head to under her feet, a metre either side.
        const [top, bottom] = [Math.round((at.y - 2.1 * at.metre) * scale), Math.round((at.y + 0.4 * at.metre) * scale)];
        const [left, right] = [Math.round((at.x - at.metre) * scale), Math.round((at.x + at.metre) * scale)];
        let roundHer = 0;
        for (let row = Math.max(0, top); row <= Math.min(a.height - 1, bottom); row++) {
          for (let column = Math.max(0, left); column <= Math.min(a.width - 1, right); column++) {
            const index = (row * a.width + column) * 4;
            // Amber the selection brought: in the picture with her selected and not in the other.
            if (amber(a.data, index) && !amber(b.data, index)) roundHer++;
          }
        }
        return roundHer;
      },
      { selected, plain, at: is, canvasWidth: box.width },
    );
    // Round her, where she is: the box's edges. Left where she stood, there was none of it here.
    expect(boxLines).toBeGreaterThan(60);
  });

  test('a press on a mark in the lane puts the mark tool down', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const state = () => askStudio(page, (studio) => studio.state() as unknown as { tool: { kind: string } | null; selection: unknown; time: number });
    const marks = () =>
      askStudio(page, (studio) => {
        const doc = studio.state().doc as { scenes: { blocking: { tracks: { entityId: string; marks: unknown[] }[] }[] }[] };
        return doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'amara')!.marks.length;
      });
    await page.keyboard.press('2');
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'AMARA' }).click();
    const tool = page.getByRole('button', { name: 'Place marks by clicking the ground' });
    await tool.click();
    expect((await state()).tool).toEqual({ kind: 'mark' });
    const before = await marks();

    // A mark on the lane is picked to be worked on. Left up, the tool had a mark for its
    // selection, which it cannot mark, and its next press on the ground did nothing.
    const lane = page.getByRole('group', { name: 'Marks of AMARA' });
    await lane.getByRole('button', { name: 'Mark at 5 s' }).click();
    expect(await state()).toMatchObject({ tool: null, selection: { kind: 'mark', entityId: 'amara' }, time: 5 });
    await expect(page.locator('[data-layout-studio-armed]')).toHaveCount(0);
    // A press on the ground is then a press on the ground: no mark is dropped.
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.8);
    expect(await marks()).toBe(before);

    // Taken up again from a selected mark, the tool is its subject's.
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'AMARA' }).click();
    await lane.getByRole('button', { name: 'Mark at 5 s' }).click();
    await tool.click();
    expect(await state()).toMatchObject({ tool: { kind: 'mark' }, selection: { kind: 'entity', entityId: 'amara' } });
  });

  test("Enter that accepts an input method's text stays in Name, and the Enter after it names the subject", async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const outline = page.locator('[data-layout-studio-outline]');
    await outline.getByRole('button', { name: 'KENJI' }).click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('');
    // An input method at work: letters held as a composition until a conversion is accepted.
    const input = await page.context().newCDPSession(page);
    await input.send('Input.imeSetComposition', { text: 'けんじ', selectionStart: 3, selectionEnd: 3 });
    await expect(name).toHaveValue('けんじ');
    // The Enter that accepts the conversion. It left the field: the name was saved as it stood,
    // and the next letters went to the studio's keys.
    await page.keyboard.press('Enter');
    await expect(name).toBeFocused();
    await expect(outline.getByRole('button', { name: 'KENJI' })).toBeVisible();
    expect((await askStudio(page, (studio) => studio.state())).saveState).toBe('local');
    // Accepted, and typed on: still the field's.
    await input.send('Input.insertText', { text: '健二' });
    await page.keyboard.type(' K');
    await expect(name).toHaveValue('健二 K');
    await expect(name).toBeFocused();
    // The Enter after it is the field's own: the subject is named.
    await page.keyboard.press('Enter');
    await expect(outline.getByRole('button', { name: '健二 K' })).toBeVisible();
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText('Named 健二 K');
  });

  test('Save now sends a save that failed again', async ({ page }) => {
    const server = await standInLayoutServer(page);
    // The server is down for the first create.
    let down = 1;
    await page.route(/\/api\/layouts$/, async (route) => {
      if (route.request().method() !== 'POST' || down === 0) return route.fallback();
      down -= 1;
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to save the layout.', code: 'LAYOUT_STORAGE_FAILED' }) });
    });
    await openStudio(page);
    const save = page.locator('[data-layout-studio-save]');
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    await page.getByLabel('Name', { exact: true }).fill('DRIVER');
    await page.getByLabel('Name', { exact: true }).press('Enter');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'failed', { timeout: 15_000 });
    expect(server.calls).toEqual([]);

    // Ctrl/Cmd+S, with the focus on the view. It sent only what was unsaved, and a save that
    // failed is not that: the key did nothing until something else was changed.
    await page.locator('canvas[data-layout-studio-canvas]').focus();
    await page.keyboard.press('ControlOrMeta+s');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    expect(server.calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST /api/layouts']);
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);
  });

  test('draws nothing while nothing changes', async ({ page }) => {
    await openStudio(page);
    const frames = () => askStudio(page, (studio) => studio.counts().frames);
    // The view says when it has stopped drawing: nothing asked for, its camera neither held nor
    // gliding. Waited for, never guessed at: how long a frame takes is the machine's.
    const rest = async () => page.waitForFunction((studio) => studio.atRest(), await studioHandle(page), { timeout: 15_000 });
    await rest();
    const atRest = await frames();
    await page.waitForTimeout(1500);
    // Upstream drew some ninety frames in this second and a half.
    expect(await frames()).toBe(atRest);

    // A change is drawn: one step of the clock is one frame, and then it is still again.
    await page.locator('canvas[data-layout-studio-canvas]').focus();
    await page.keyboard.press('ArrowRight');
    await twoFrames(page);
    const afterStep = await frames();
    expect(afterStep).toBeGreaterThan(atRest);
    expect(afterStep - atRest).toBeLessThanOrEqual(3);
    await page.waitForTimeout(600);
    expect(await frames()).toBe(afterStep);

    // And so is looking around: a drag of the view draws while it moves.
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2 + 20, { steps: 12 });
    await page.mouse.up();
    await twoFrames(page);
    expect(await frames()).toBeGreaterThan(afterStep + 5);

    // The glide after the drag ends by the clock, at any frame rate: the view comes to rest, and
    // then draws nothing. (Stepped by the frame, as upstream had it, a slow runner was still
    // drawing its tail seconds later.)
    await rest();
    const beforeScroll = await frames();
    await page.waitForTimeout(400);
    expect(await frames()).toBe(beforeScroll);

    // And a scroll that moves closer: the controls apply a wheel zoom themselves, as the wheel
    // turns, so the view has to be told the camera moved or the zoom shows only at the next frame
    // drawn for something else.
    await page.mouse.wheel(0, -240);
    await twoFrames(page);
    const afterScroll = await frames();
    expect(afterScroll).toBeGreaterThan(beforeScroll);
    // A scroll leaves nothing to glide: at rest again, with no frame drawn for its end.
    await rest();
    await page.waitForTimeout(400);
    expect(await frames()).toBeLessThanOrEqual(afterScroll + 1);
  });

  test('Stage and Shoot edit the layout, every edit undoes, and each change is saved from the version before it', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const state = () => askStudio(page, (studio) => studio.state());
    const counts = () => askStudio(page, (studio) => studio.counts());
    const outline = page.locator('[data-layout-studio-outline]');
    const saved = page.locator('[data-layout-studio-save]');
    const notice = page.locator('[data-layout-studio-notice]');
    const before = await counts();
    await expect(saved).toHaveText('Sample layout');
    expect(server.calls).toEqual([]);

    // Stage: name a subject from the inspector. One label is drawn again and nothing is rebuilt.
    await outline.getByRole('button', { name: 'KENJI' }).click();
    const name = page.getByLabel('Name', { exact: true });
    await expect(name).toHaveValue('KENJI');
    await name.fill('DRIVER');
    await name.press('Enter');
    await expect(outline.getByRole('button', { name: 'DRIVER' })).toBeVisible();
    await expect(notice).toHaveText('Named DRIVER');
    expect(await counts()).toMatchObject({ entities: before.entities, labels: before.labels + 1 });
    await saveEvidence(page, '10-stage-inspector');

    // The sample becomes a layout of the creator's own at its first change, and the address names it.
    await expect(saved).toHaveText('Saved', { timeout: 10_000 });
    expect(server.calls.map((call) => `${call.method} ${call.path}`)).toEqual(['POST /api/layouts']);
    expect(server.calls[0].body).toMatchObject({ title: 'Street crossing' });
    await expect(page).toHaveURL(/\/create-layout\?id=e2e-layout-1$/);
    expect(await state()).toMatchObject({ layoutId: 'e2e-layout-1', docVersion: 1, saveState: 'saved' });

    // Pick something up from the library and put it down with a click on the ground.
    await page.locator('[data-layout-studio-library]').getByRole('button', { name: 'Child' }).click();
    await expect(page.locator('[data-layout-studio-armed]')).toContainText('Click the ground to add Child.');
    const box = (await page.locator('canvas[data-layout-studio-canvas]').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.7);
    await expect(outline.getByRole('button', { name: 'Child' })).toBeVisible();
    await expect(page.locator('[data-layout-studio-armed]')).toHaveCount(0);
    expect((await counts()).entities).toBe(before.entities + 1);
    expect((await state()).selection).toEqual({ kind: 'entity', entityId: 'child-1' });

    // A drag in the view arrives as a distance and moves her whole walk.
    await askStudio(page, (studio) =>
      studio.gesture({ kind: 'moved', moves: [{ entityId: 'amara', dx: 1, dy: 0, dz: 0, dRotationY: 0 }] }),
    );
    await expect(notice).toHaveText('Moved AMARA');

    // Those two edits are one save, made from the version the create gave.
    await expect(saved).toHaveText('Saved', { timeout: 10_000 });
    expect(server.calls.map((call) => call.method)).toEqual(['POST', 'PATCH']);
    expect(server.calls[1]).toMatchObject({ path: '/api/layouts/e2e-layout-1', body: { docVersion: 1 } });
    expect((await state()).docVersion).toBe(2);

    // Undo, by the button and by the key, steps back one edit at a time; redo steps forward.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(notice).toHaveText('Undid: Moved AMARA');
    await page.locator('canvas[data-layout-studio-canvas]').focus();
    await page.keyboard.press('ControlOrMeta+z');
    await expect(outline.getByRole('button', { name: 'Child' })).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(outline.getByRole('button', { name: 'KENJI' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
    await page.getByRole('button', { name: 'Redo' }).click();
    await expect(outline.getByRole('button', { name: 'DRIVER' })).toBeVisible();

    // Shoot: the marks of the selected subject are on the timeline's lane at their times.
    await page.keyboard.press('2');
    expect((await state()).mode).toBe('shoot');
    await outline.getByRole('button', { name: 'AMARA' }).click();
    const lane = page.getByRole('group', { name: 'Marks of AMARA' });
    await expect(lane.getByRole('button')).toHaveCount(3);
    await lane.getByRole('button', { name: 'Mark at 5 s' }).click();
    expect((await state()).time).toBe(5);
    const markTime = page.getByLabel('Time (s)');
    await expect(markTime).toHaveValue('5');
    await markTime.fill('4.5');
    await markTime.press('Enter');
    await expect(lane.getByRole('button', { name: 'Mark at 4.5 s' })).toBeVisible();
    await saveEvidence(page, '11-shoot-marks');

    // A camera move is chosen, then applied.
    const camera = page.locator('[data-layout-studio-camera]');
    await camera.getByLabel('Camera move').selectOption('orbit-180');
    await camera.getByRole('button', { name: 'Apply' }).nth(1).click();
    await expect(notice).toContainText('Camera move: ');
    // What the layout's rules turn down is said, in their words, and nothing changes.
    const length = page.getByLabel('Length (s)');
    await length.fill('2');
    await length.press('Enter');
    await expect(notice).toContainText("That change can't be made: ");
    await expect(length).toHaveValue('7');

    await expect(saved).toHaveText('Saved', { timeout: 10_000 });
    // Every save named the version the one before it produced.
    const patches = server.calls.filter((call) => call.method === 'PATCH');
    expect(patches.map((call) => call.body?.docVersion)).toEqual(patches.map((_, index) => index + 1));
    expect((await state()).docVersion).toBe(patches.length + 1);
    expect(pageErrors).toEqual([]);
  });

  test('a shape is sized by its sides, a person by their height, and a crowd and a stage by controls of their own', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const library = page.locator('[data-layout-studio-library]');
    const notice = page.locator('[data-layout-studio-notice]');
    const field = (name: string) => page.locator(`[data-layout-studio-field="${name}"]`);
    const type = async (name: string, value: string) => {
      await field(name).fill(value);
      await field(name).press('Enter');
    };
    const placeInView = async (kind: string, name: string) => {
      await field('library-group').selectOption(kind);
      await library.getByRole('button', { name, exact: true }).click();
      await page.getByRole('button', { name: 'Add it in the middle of the view' }).click();
    };

    // A shape: three sides in metres, each its own.
    await placeInView('shapes', 'Cube');
    await expect(field('size-x')).toHaveValue('1');
    await type('size-x', '12');
    await type('size-y', '0.4');
    await expect(field('size-x')).toHaveValue('12');
    await expect(field('size-y')).toHaveValue('0.4');
    await expect(field('size-z')).toHaveValue('1');
    await saveEvidence(page, '12-shape-sizes');
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(field('size-y')).toHaveValue('1');
    await expect(field('size-x')).toHaveValue('12');

    // Anything else: how tall it is, and its proportions with it.
    await placeInView('people', 'Man');
    await type('height-m', '30');
    await expect(field('height-m')).toHaveValue('30');
    await expect(field('size-x')).toHaveCount(0);
    await saveEvidence(page, '13-giant');

    // A crowd: how many, how they stand, what they do. It has no other size.
    await placeInView('people', 'Crowd');
    await expect(field('crowd-count')).toHaveValue('40');
    await expect(field('height-m')).toHaveCount(0);
    await type('crowd-count', '120');
    await field('crowd-arrangement').selectOption('ring');
    await field('crowd-doing').selectOption('cheer');
    await expect(field('crowd-count')).toHaveValue('120');
    await saveEvidence(page, '14-crowd');
    // Too little room is turned down in words, and the field goes back.
    const wide = await field('crowd-width').inputValue();
    await type('crowd-width', '3');
    await expect(notice).toContainText('has room for');
    await expect(field('crowd-width')).toHaveValue(wide);

    // A stage: its size, what it is made of and what stands beyond it.
    await field('library-group').selectOption('sets');
    await library.getByRole('button', { name: 'Open ground', exact: true }).click();
    await type('stage-width', '1500');
    await field('stage-surface').first().selectOption('snow');
    await field('stage-backdrop').first().selectOption('mountains');
    await expect(field('stage-width').first()).toHaveValue('1500');
    await saveEvidence(page, '15-stage');
    await library.getByRole('button', { name: 'Room', exact: true }).click();
    await expect(field('stage-backdrop')).toHaveCount(0);
    await expect(field('stage-height').first()).toHaveValue('3');

    // All of it reaches the server as the layout's own rules take it.
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Saved', { timeout: 10_000 });
    const doc = server.calls.at(-1)!.body!.doc as LayoutDoc;
    const entities = doc.scenes[0]!.entities;
    expect(entities.find((entity) => entity.assetId === 'crowd.people')?.params).toMatchObject({ count: 120, arrangement: 'ring', doing: 'cheer' });
    expect(entities.find((entity) => entity.assetId === 'env.room')?.params).toMatchObject({ widthM: 8, surface: 'wood' });
    expect(entities.find((entity) => entity.assetId === 'prim.cube')?.params).toEqual({ sizeX: 12, sizeY: 1, sizeZ: 1 });
    expect(pageErrors).toEqual([]);
  });

  test('a save made from an older version waits for a choice: the newer copy, or mine as a copy', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const outline = page.locator('[data-layout-studio-outline]');
    const saved = page.locator('[data-layout-studio-save]');
    const rename = async (from: string, to: string) => {
      const row = outline.getByRole('button', { name: from });
      // A press on the selected row lets it go, so it is pressed only to select it.
      if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
      const name = page.getByLabel('Name', { exact: true });
      await name.fill(to);
      await name.press('Enter');
      await expect(outline.getByRole('button', { name: to })).toBeVisible();
    };
    await rename('KENJI', 'ONE');
    await expect(saved).toHaveText('Saved', { timeout: 10_000 });

    // Someone else saves the layout: this page's next save is made from a version that is gone.
    server.conflictNext = true;
    await rename('ONE', 'MINE');
    const conflict = page.locator('[data-layout-studio-conflict]');
    await expect(conflict).toContainText('This layout was changed somewhere else.', { timeout: 10_000 });
    await expect(saved).toHaveText('Not saved');
    await saveEvidence(page, '12-changed-elsewhere');
    // Nothing more is sent over the newer copy while the choice is open.
    const sent = server.calls.length;
    await rename('MINE', 'MINE TOO');
    await page.waitForTimeout(2500);
    expect(server.calls.length).toBe(sent);

    // Mine as a copy: a new layout, the other left as it is.
    await conflict.getByRole('button', { name: 'Keep mine as a copy' }).click();
    await expect(conflict).toHaveCount(0);
    await expect(saved).toHaveText('Saved', { timeout: 10_000 });
    await expect(page).toHaveURL(/\?id=e2e-layout-2$/);
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('Street crossing (copy)');
    expect(server.stored.get('e2e-layout-1')!.title).toBe('Changed elsewhere');
    await expect(outline.getByRole('button', { name: 'MINE TOO' })).toBeVisible();
    // And it is the same studio, with its steps still to undo: the copy's address once made a new
    // one, opened from the server with nothing to take back.
    await expect(page.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled', 'true');
    // The copy's own next save keeps its name: the server names a layout after its document, and
    // the copy's document is sent under the copy's name.
    await rename('MINE TOO', 'MINE STILL');
    await expect(saved).toHaveText('Saved', { timeout: 10_000 });
    expect(server.stored.get('e2e-layout-2')).toMatchObject({ title: 'Street crossing (copy)', docVersion: 2 });
    expect((server.stored.get('e2e-layout-2')!.doc as { name: string }).name).toBe('Street crossing (copy)');

    // The newer copy: what was not stored is dropped for the server's version.
    server.conflictNext = true;
    await rename('MINE STILL', 'DROPPED');
    await expect(conflict).toBeVisible({ timeout: 10_000 });
    await conflict.getByRole('button', { name: 'Load the newer version' }).click();
    await expect(conflict).toHaveCount(0);
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('Changed elsewhere');
    await expect(outline.getByRole('button', { name: 'MINE STILL' })).toBeVisible();
    await expect(saved).toHaveText('Saved');
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('aria-disabled', 'true');
  });

  // The same fault as a new layout first stored under the leave question (layout-studio-library.spec.ts),
  // by another road: the copy's address is written on the question's entry, and the page's own
  // entry under it goes on naming the original. Back with unsaved work stepped onto that entry,
  // and the page opened the original there: the copy's studio went, and its work with it.
  test('a layout kept as a copy while the leave question is up is asked about at Back, and keeps its work on a no', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    // Saves the server does not answer, when the test says so.
    let down = false;
    await page.route(/\/api\/layouts\/[^/?]+$/, async (route) => {
      if (route.request().method() !== 'PATCH' || !down) return route.fallback();
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to save the layout.', code: 'LAYOUT_STORAGE_FAILED' }) });
    });
    await openStudio(page);
    const outline = page.locator('[data-layout-studio-outline]');
    const save = page.locator('[data-layout-studio-save]');
    const rename = async (from: string, to: string) => {
      const row = outline.getByRole('button', { name: from });
      if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
      await page.getByLabel('Name', { exact: true }).fill(to);
      await page.getByLabel('Name', { exact: true }).press('Enter');
      await expect(outline.getByRole('button', { name: to })).toBeVisible();
    };
    await rename('KENJI', 'ONE');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    await expect(page).toHaveURL(/\?id=e2e-layout-1$/);

    // Changed somewhere else: a choice to make, and leaving is asked about from here on.
    server.conflictNext = true;
    await rename('ONE', 'MINE');
    const conflict = page.locator('[data-layout-studio-conflict]');
    await expect(conflict).toBeVisible({ timeout: 10_000 });
    await conflict.getByRole('button', { name: 'Keep mine as a copy' }).click();
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    await expect(page).toHaveURL(/\?id=e2e-layout-2$/);

    // A later change to the copy that cannot be stored, and Back.
    down = true;
    await rename('MINE', 'LATER');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'failed', { timeout: 15_000 });
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Leave without saving?' });
    await page.goBack();
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Stay' }).click();
    await expect(question).toHaveCount(0);
    // The copy's studio, on the copy's address, with what was not stored still in it.
    await expect(page).toHaveURL(/\?id=e2e-layout-2$/);
    await expect(outline.getByRole('button', { name: 'LATER' })).toBeVisible();
    expect(await askStudio(page, (studio) => studio.state().layoutId)).toBe('e2e-layout-2');
    await expect(page.getByRole('button', { name: 'Undo' })).not.toHaveAttribute('aria-disabled', 'true');
  });

  // The review of that fix (2026-12-24): what the entry under the question was kept as showing
  // outlived a leave. The entry under a copy's question still names the original, so a link to
  // the original, answered "Leave", stepped back onto it and found the copy's studio kept there:
  // the original's address, the copy's studio, its unsaved work and no question left to ask.
  test('a link to the original of a copy, pressed with unsaved work and answered Leave, opens the original', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    let down = false;
    await page.route(/\/api\/layouts\/[^/?]+$/, async (route) => {
      if (route.request().method() !== 'PATCH' || !down) return route.fallback();
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to save the layout.', code: 'LAYOUT_STORAGE_FAILED' }) });
    });
    await openStudio(page);
    const outline = page.locator('[data-layout-studio-outline]');
    const save = page.locator('[data-layout-studio-save]');
    const rename = async (from: string, to: string) => {
      const row = outline.getByRole('button', { name: from });
      if ((await row.getAttribute('aria-pressed')) !== 'true') await row.click();
      await page.getByLabel('Name', { exact: true }).fill(to);
      await page.getByLabel('Name', { exact: true }).press('Enter');
      await expect(outline.getByRole('button', { name: to })).toBeVisible();
    };
    await rename('KENJI', 'ONE');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    await expect(page).toHaveURL(/\?id=e2e-layout-1$/);
    server.conflictNext = true;
    await rename('ONE', 'MINE');
    const conflict = page.locator('[data-layout-studio-conflict]');
    await expect(conflict).toBeVisible({ timeout: 10_000 });
    await conflict.getByRole('button', { name: 'Keep mine as a copy' }).click();
    await expect(save).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    await expect(page).toHaveURL(/\?id=e2e-layout-2$/);
    // A later change to the copy that cannot be stored: leaving is asked about.
    down = true;
    await rename('MINE', 'LATER');
    await expect(save).toHaveAttribute('data-layout-studio-save', 'failed', { timeout: 15_000 });

    // A link to the original, as any link on the page is.
    await page.evaluate(() => {
      const link = document.createElement('a');
      link.href = '/create-layout?id=e2e-layout-1';
      link.id = 'to-the-original';
      link.textContent = 'The original';
      document.body.append(link);
    });
    await page.locator('#to-the-original').evaluate((link: HTMLAnchorElement) => link.click());
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog')).filter({ hasText: 'Leave without saving?' });
    await expect(question).toBeVisible();
    await question.getByRole('button', { name: 'Leave' }).click();

    // The original's studio on the original's address: the copy, and what it had not stored, are left.
    await expect(page).toHaveURL(/\?id=e2e-layout-1$/);
    await expect.poll(() => askStudio(page, (studio) => studio.state().layoutId), { timeout: 15_000 }).toBe('e2e-layout-1');
    await expect(outline.getByRole('button', { name: 'LATER' })).toHaveCount(0);
    await expect(page.locator('[data-layout-studio-save]')).toHaveAttribute('data-layout-studio-save', 'saved', { timeout: 15_000 });
    // Nothing is asked on the way out of it.
    down = false;
    await page.goBack();
    await expect(question).toHaveCount(0);
  });

  test('opens a stored layout by the id in the address, and says when there is none', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    // A layout to store: the sample, with one subject renamed so it is not mistaken for the sample.
    const doc = await askStudio(page, (studio) => {
      const copy = structuredClone(studio.state().doc) as { scenes: { entities: { id: string; label?: { text: string } }[] }[] };
      copy.scenes[0].entities.find((entity) => entity.id === 'kenji')!.label!.text = 'STORED';
      return copy;
    });
    server.stored.set('stored-1', { title: 'A stored layout', docVersion: 4, doc });

    await openStudio(page, '/create-layout?id=stored-1');
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('A stored layout');
    await expect(page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'STORED' })).toBeVisible();
    await expect(page.locator('[data-layout-studio-save]')).toHaveText('Saved');
    expect(await askStudio(page, (studio) => studio.state())).toMatchObject({ layoutId: 'stored-1', docVersion: 4, saveState: 'saved' });
    // Opening is not an edit: nothing was sent back.
    await page.waitForTimeout(2500);
    expect(server.calls.filter((call) => call.method !== 'GET')).toEqual([]);

    await page.goto('/create-layout?id=nobody-has-this', { timeout: 0 });
    const missing = page.locator('[data-layout-studio="missing"]');
    await expect(missing).toContainText('This layout is not here', COLD_PAGE);
    await expect(missing.getByRole('link', { name: 'Your layouts' })).toHaveAttribute('href', '/create-layout');
  });

  test('a layout changed to use something newer than the page is put away, and the page asks for a reload', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const doc = await askStudio(page, (studio) => structuredClone(studio.state().doc));
    server.stored.set('stored-1', { title: 'Changed since', docVersion: 4, doc });
    await openStudio(page, '/create-layout?id=stored-1');
    await page.evaluate(() => {
      window.localStorage.setItem('magicbooklet:agent-connected-at', String(Date.now()));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // An agent on a newer release stores what this page's code has no name for.
    server.stored.set('stored-1', { title: 'Changed since', docVersion: 5, doc, changedBy: 'agent', features: ['fight', 'from-tomorrow'] });
    const outdated = page.locator('[data-layout-studio="outdated"]');
    await expect(outdated).toContainText('Reload to open this layout', { timeout: 15_000 });
    // Nothing of the layout is on the page: no view to play, no panel to edit it in, no export.
    await expect(page.locator('[data-layout-studio-title]')).toHaveCount(0);
    await expect(page.locator('canvas')).toHaveCount(0);
    await saveEvidence(page, '21-reload-to-open');
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(2_500);
    expect(server.calls.filter((call) => call.method !== 'GET')).toEqual([]);

    // The newer page knows it: the reload asks nothing first, and opens the layout as it is stored.
    server.stored.set('stored-1', { title: 'Changed since', docVersion: 5, doc, changedBy: 'agent', features: ['fight'] });
    await outdated.getByRole('button', { name: 'Reload the page' }).click();
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('Changed since', COLD_PAGE);
    await expect(page.locator('[data-layout-studio="ready"]')).toBeVisible();
  });

  test('a stand-in with a face is drawn, and its face moves from one beat of perform_face to the next', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    // Staged as an agent stages it: the sample's scene emptied, the stand-in, two beats, a close-up.
    const sample = (await askStudio(page, (studio) => studio.state().doc)) as LayoutDoc;
    const sceneId = sample.scenes[0].id;
    const shotId = sample.scenes[0].shots[0].id;
    const staged = applyLayoutOps(sample, [
      { op: 'reset_scene', sceneId },
      { op: 'set_environment', sceneId, kit: 'none' },
      { op: 'add_entity', sceneId, entityId: 'ana', assetId: 'person.actor', x: 0, z: 0, label: 'ANA' },
      {
        op: 'perform_face',
        shotId,
        entityId: 'ana',
        beats: [
          { atS: 0.5, expression: 'grin' },
          { atS: 2.6, expression: 'scream', headTiltDeg: 8 },
        ],
      },
      { op: 'frame_subject', shotId, subjectIds: ['ana'], size: 'CU', angle: 'front', height: 'eye' },
    ]);
    expect(staged.ok, JSON.stringify(staged.ok ? [] : staged.errors)).toBe(true);
    if (!staged.ok) return;
    server.stored.set('face-1', { title: 'A face', docVersion: 2, doc: staged.doc });

    await openStudio(page, '/create-layout?id=face-1');
    await expect(page.locator('[data-layout-studio-title]')).toHaveText('A face');
    await expect(page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'ANA' })).toBeVisible();

    // Two moments inside the grin and one inside the scream, none of them in a blink (every 3.7 s).
    const frame = (time: number) => askStudio(page, (studio, [at, size]) => studio.cleanFrame({ time: at, look: 'flat', ...size }), [time, FRAME] as const);
    const apart = (a: number, b: number) =>
      askStudio(
        page,
        (studio, [first, second, size]) => studio.cleanFrameDifference({ time: first, look: 'flat' }, { time: second, look: 'flat' }, size),
        [a, b, FRAME] as const,
      );
    const grin = await frame(1);
    const scream = await frame(3.3);
    expect(grin.colours).toBeGreaterThan(8);
    expect(scream.sha256).not.toBe(grin.sha256);
    const held = await apart(1, 1.2);
    const changed = await apart(1, 3.3);
    expect(changed).toBeGreaterThan(0.2);
    expect(held).toBeLessThan(changed / 3);
    if (EVIDENCE_DIR) {
      fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
      for (const [name, shot] of [['face-grin', grin], ['face-scream', scream]] as const) {
        fs.writeFileSync(path.join(EVIDENCE_DIR, `${name}.png`), Buffer.from(shot.png.split(',')[1], 'base64'));
      }
      const large = await askStudio(page, (studio) => studio.cleanFrame({ time: 3.3, look: 'editor', width: 1280, height: 720 }));
      fs.writeFileSync(path.join(EVIDENCE_DIR, 'face-scream-editor-720p.png'), Buffer.from(large.png.split(',')[1], 'base64'));
      // For a build's record: the face across the beats in both looks, the Library's row, and the
      // stand-in held by G, R and S and hidden by H. Each hold is put back, so nothing here is an edit.
      for (const look of ['editor', 'flat'] as const) {
        for (const time of [0.1, 1, 2.1, 3.3]) {
          const still = await askStudio(page, (studio, [at, chosen, size]) => studio.cleanFrame({ time: at, look: chosen, ...size }), [time, look, FRAME] as const);
          fs.writeFileSync(path.join(EVIDENCE_DIR, `face-beats-${look}-${String(time).replace('.', '_')}.png`), Buffer.from(still.png.split(',')[1], 'base64'));
        }
      }
      await page.getByText('Actor with a face', { exact: true }).scrollIntoViewIfNeeded();
      await saveEvidence(page, 'face-library');
      await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'ANA' }).click();
      await page.keyboard.press('.');
      const at = (await askStudio(page, (studio) => studio.subject('ana')))!.page;
      const hold = page.locator('[data-layout-studio-hold]');
      for (const [key, name, dx, dy] of [['g', 'move', -120, 60], ['r', 'turn', 140, 0], ['s', 'size', 160, 0]] as const) {
        await page.mouse.move(at.x + 50, at.y);
        await page.keyboard.press(key);
        await expect(hold).toHaveAttribute('data-layout-studio-hold', /.+/);
        await page.mouse.move(at.x + 50 + dx, at.y + dy, { steps: 4 });
        await saveEvidence(page, `face-held-${name}`);
        await page.keyboard.press('Escape');
        await expect(hold).toHaveCount(0);
      }
      await page.keyboard.press('h');
      await saveEvidence(page, 'face-hidden');
      await page.keyboard.press('Alt+h');
    }
    await saveEvidence(page, 'face-studio-page');
    // Opening and looking are not edits.
    expect(server.calls.filter((call) => call.method !== 'GET')).toEqual([]);
  });

  test('a face plays over a walk, and is set by hand in the inspector', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const sample = (await askStudio(page, (studio) => studio.state().doc)) as LayoutDoc;
    const sceneId = sample.scenes[0].id;
    const shotId = sample.scenes[0].shots[0].id;
    // The walk first and the face after it, with the camera going backwards in front of her.
    const walked = applyLayoutOps(sample, [
      { op: 'reset_scene', sceneId },
      { op: 'set_environment', sceneId, kit: 'none' },
      { op: 'add_entity', sceneId, entityId: 'ana', assetId: 'person.actor', x: 0, z: 4, label: 'ANA' },
      { op: 'set_marks', shotId, entityId: 'ana', marks: [{ time: 0, x: 0, z: 4, gait: 'walk' }, { time: 6, x: 0, z: -4, gait: 'walk' }] },
      {
        op: 'set_camera_marks',
        shotId,
        marks: [0, 6].map((time) => ({ time, x: 0.5, y: 1.5, z: 4 - (time / 6) * 8 - 1.7, panDeg: 164, tiltDeg: 0, focalLengthMm: 35, easeIn: 0.25, easeOut: 0.25 })),
      },
    ]);
    expect(walked.ok, JSON.stringify(walked.ok ? [] : walked.errors)).toBe(true);
    if (!walked.ok) return;
    const faced = applyLayoutOps(walked.doc, [
      { op: 'perform_face', shotId, entityId: 'ana', beats: [{ atS: 1, expression: 'smile' }, { atS: 3, expression: 'shock', overS: 0.2 }, { atS: 4.6, expression: 'angry', headTurnDeg: 25 }] },
    ]);
    expect(faced.ok, JSON.stringify(faced.ok ? [] : faced.errors)).toBe(true);
    if (!faced.ok) return;
    server.stored.set('walk-1', { title: 'A walk', docVersion: 2, doc: walked.doc });
    server.stored.set('walk-2', { title: 'A walk with a face', docVersion: 2, doc: faced.doc });

    const at = [0.6, 2, 3.4, 5.2] as const;
    const frames = async (id: string) => {
      await openStudio(page, `/create-layout?id=${id}`);
      // The canvas is there before the layout is.
      await expect(page.locator('[data-layout-studio-title]')).toHaveText(id === 'walk-1' ? 'A walk' : 'A walk with a face');
      const shots = [];
      for (const time of at) shots.push(await askStudio(page, (studio, [t, size]) => studio.cleanFrame({ time: t, look: 'flat', ...size }), [time, FRAME] as const));
      return shots;
    };
    const plain = await frames('walk-1');
    const acted = await frames('walk-2');
    // Before the first beat the two are one picture, to the pixel: the walk is untouched. After it the face is another.
    expect(acted[0].sha256).toBe(plain[0].sha256);
    for (const index of [1, 2, 3]) expect(acted[index].sha256, `at ${at[index]} s`).not.toBe(plain[index].sha256);
    if (EVIDENCE_DIR) {
      fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
      for (const look of ['editor', 'flat'] as const) {
        for (const time of at) {
          const still = await askStudio(page, (studio, [t, chosen, size]) => studio.cleanFrame({ time: t, look: chosen, ...size }), [time, look, FRAME] as const);
          fs.writeFileSync(path.join(EVIDENCE_DIR, `walk-face-${look}-${String(time).replace('.', '_')}.png`), Buffer.from(still.png.split(',')[1], 'base64'));
        }
      }
    }

    // By hand: an expression at the playhead, saved, and taken back by Undo with the walk where it was.
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'ANA' }).click();
    const panel = page.locator('[data-layout-studio-face]');
    await expect(panel.locator('[data-face-beat]')).toHaveCount(3);
    await askStudio(page, (studio) => studio.setState({ time: 2.5, playing: false }));
    await panel.getByLabel('Expression', { exact: true }).selectOption('laugh');
    await panel.getByRole('button', { name: 'Set now' }).click();
    await expect(panel.locator('[data-face-beat="2.5"]')).toContainText('Laugh');
    await saveEvidence(page, 'walk-face-inspector');
    await expect.poll(() => server.calls.filter((call) => call.method === 'PATCH').length, { timeout: 15_000 }).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(panel.locator('[data-face-beat]')).toHaveCount(3);
    const kept = (await askStudio(page, (studio) => studio.state().doc)) as LayoutDoc;
    expect(kept.scenes[0].blocking[0].tracks.find((track) => track.entityId === 'ana')!.marks).toEqual(
      faced.doc.scenes[0].blocking[0].tracks.find((track) => track.entityId === 'ana')!.marks,
    );
  });

  test('an agent’s change to the open layout is drawn within seconds, said, and taken back by Undo', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const state = () => askStudio(page, (studio) => studio.state());
    const counts = () => askStudio(page, (studio) => studio.counts());
    // Stored by a first change, so there is a layout an agent could reach.
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('MINE');
    await name.press('Enter');
    await expect.poll(async () => (await state()).saveState, { timeout: 15_000 }).toBe('saved');
    const { layoutId } = await state();
    // No agent is connected to this account: nothing is asked.
    await page.waitForTimeout(4_000);
    expect(server.versionAsked).toEqual([]);

    // One is allowed in this browser, and the tab is come back to: the page follows from then on.
    await page.evaluate(() => {
      window.localStorage.setItem('magicbooklet:agent-connected-at', String(Date.now()));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => server.versionAsked).toEqual([`/api/layouts/${layoutId}?view=version&agent=1`]);

    const before = await counts();
    const layout = server.stored.get(layoutId!)!;
    const doc = structuredClone(layout.doc) as { scenes: { entities: Record<string, unknown>[] }[] };
    doc.scenes[0]!.entities.push({
      id: 'agents-sedan', assetId: 'vehicle.sedan', name: 'Sedan', label: { text: 'AGENT CAR', color: '#e5484d' },
      transform: { position: { x: 0, y: 0, z: 3 }, rotationY: 0, scale: 1 },
    });
    server.stored.set(layoutId!, { ...layout, doc, docVersion: layout.docVersion + 1, changedBy: 'agent' });

    const notice = page.locator('[data-layout-studio-notice]');
    await expect(notice).toHaveText('Updated by your agent', { timeout: 10_000 });
    // The view built one subject more, and only that one.
    await expect.poll(async () => (await counts()).entities).toBe(before.entities + 1);
    await expect(page.locator('[data-layout-studio-outline]')).toContainText('AGENT CAR');
    expect(await state()).toMatchObject({ saveState: 'saved', docVersion: layout.docVersion + 1 });
    await saveEvidence(page, '20-updated-by-your-agent');

    await page.locator('[data-layout-studio-action="undo"]').click();
    await expect(page.locator('[data-layout-studio-outline]')).not.toContainText('AGENT CAR');
    expect(JSON.stringify((await state()).doc)).not.toContain('agents-sedan');
    await expect.poll(async () => (await state()).saveState, { timeout: 15_000 }).toBe('saved');
    expect(server.calls.at(-1)).toMatchObject({ method: 'PATCH', body: { docVersion: layout.docVersion + 1 } });
  });

  test('a clip an agent asks for is made where the creator is, says whose it is, and can be stopped', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    await openStudio(page);
    const state = () => askStudio(page, (studio) => studio.state());
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    const name = page.getByLabel('Name', { exact: true });
    await name.fill('MINE');
    await name.press('Enter');
    await expect.poll(async () => (await state()).saveState, { timeout: 15_000 }).toBe('saved');
    const { layoutId, docVersion, sceneId, shotId, selection } = await state();
    expect(selection).toMatchObject({ kind: 'entity' });
    // Not in the field any more: a creator who is typing is not held.
    await name.blur();

    // The browser of this spec has no session to upload under. An upload is kept, and waits to be let go.
    await askStudio(page, (studio) => {
      const held = { files: [] as File[], release: [] as (() => void)[] };
      (window as unknown as { __held: typeof held }).__held = held;
      studio.deliver.useUploader(async (file) => {
        held.files.push(file);
        if (file.type === 'video/mp4') await new Promise<void>((resolve) => held.release.push(resolve));
        return `uploads/e2e-user/${held.files.length}-${file.name}`;
      });
    });
    const ask = (id: string) => {
      server.exportRequest = { id, docVersion, sceneId, shotId };
    };
    ask('request-1');
    await page.evaluate(() => {
      window.localStorage.setItem('magicbooklet:agent-connected-at', String(Date.now()));
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // Drawn with the creator still in Stage and their subject still selected.
    const notice = page.locator('[data-layout-studio-agent-export]');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice).toContainText('Claude asked for a clip of shot');
    await whileItDraws(page, async () => (await state()).agentExport?.phase === 'storing');
    await expect(notice).toHaveAttribute('data-layout-studio-agent-export', 'storing');
    expect(await state()).toMatchObject({ mode: 'stage', selection, sceneId, shotId, agentExport: { askedBy: 'Claude', done: 168, total: 168 } });
    await saveEvidence(page, '21-agent-asked-for-a-clip');
    await page.evaluate(() => (window as unknown as { __held: { release: (() => void)[] } }).__held.release.shift()!());
    await expect(notice).toHaveCount(0);
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText('Clip made for Claude.');
    const [claimed] = server.exportSaid;
    const finished = server.exportSaid.find((said) => said.action === 'finish');
    expect(claimed).toMatchObject({ action: 'claim' });
    expect(finished).toEqual({ action: 'finish', claimToken: claimed!.claimToken, exportId: 'e2e-export-1' });
    expect(server.calls.at(-1)).toMatchObject({ method: 'POST', path: `/api/layouts/${layoutId}/exports`, body: { docVersion, shotId, frameCount: 168, width: 1280, height: 720 } });

    // The first frame it sent is the clean frame: no selection, mark or grid of the view it was drawn beside.
    const difference = await askStudio(page, async (studio) => {
      const pixels = async (source: Blob): Promise<Uint8ClampedArray> => {
        const bitmap = await createImageBitmap(source);
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const context = canvas.getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      };
      const { files } = (window as unknown as { __held: { files: File[] } }).__held;
      const clean = await studio.cleanFrame({ time: 0, look: 'flat', width: 1280, height: 720 });
      const [sent, wanted] = [await pixels(files.find((file) => file.name.endsWith('-first.png'))!), await pixels(await (await fetch(clean.png)).blob())];
      let total = 0;
      for (let index = 0; index < wanted.length; index++) total += Math.abs(wanted[index]! - sent[index]!);
      return { size: sent.length === wanted.length, mean: total / wanted.length };
    });
    expect(difference).toEqual({ size: true, mean: 0 });

    // Another, stopped by the person as it is sent: the agent is told, and nothing is recorded.
    const recorded = server.calls.length;
    ask('request-2');
    await whileItDraws(page, async () => (await state()).agentExport?.phase === 'storing');
    await notice.getByRole('button', { name: 'Stop' }).click();
    await expect(notice).toHaveCount(0);
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText('Clip stopped. Claude will be told.');
    expect(server.exportSaid.findLast((said) => said.action === 'finish')).toMatchObject({ failure: 'stopped' });
    expect(server.calls).toHaveLength(recorded);
  });

  test('what the creator has in hand when an agent asks for a clip is neither lost nor drawn into it', async ({ page }) => {
    test.setTimeout(120_000);
    const server = await standInLayoutServer(page);
    await openStudio(page);
    // The sample at eight seconds, which leaves a machine with a GPU time to take hold of something while it is drawn, and a second shot.
    const sample = await askStudio(page, (studio) => studio.state());
    const staged = applyLayoutOps(sample.doc as LayoutDoc, [
      { op: 'update_shot', shotId: sample.shotId, durationS: 8 },
      { op: 'create_shot', sceneId: sample.sceneId, shotId: 'closer', name: '1B', durationS: 6 },
      { op: 'frame_subject', shotId: 'closer', subjectIds: ['kenji'], size: 'MS' },
    ]);
    if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
    const { doc } = staged;
    server.stored.set('stored-2', { title: 'Two shots', docVersion: 4, doc });
    await openStudio(page, '/create-layout?id=stored-2');
    const state = () => askStudio(page, (studio) => studio.state());
    const kenji = async () => (await askStudio(page, (studio) => studio.subject('kenji')))!;
    await askStudio(page, (studio) => {
      const files: File[] = [];
      (window as unknown as { __sent: File[] }).__sent = files;
      studio.deliver.useUploader(async (file) => `uploads/e2e-user/${files.push(file)}-${file.name}`);
    });
    const { sceneId, shotId } = await state();
    const ask = async (id: string, of = shotId) => {
      server.exportRequest = { id, docVersion: (await state()).docVersion, sceneId, shotId: of };
    };
    const lastSaid = () => server.exportSaid.at(-1);
    const notice = page.locator('[data-layout-studio-agent-export]');
    /** Takes hold of the gizmo on KENJI, and carries it off. The button stays down. */
    const drag = async () => {
      const { page: at } = await kenji();
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 60, at.y + 10, { steps: 6 });
    };
    const settled = () => expect.poll(async () => (await state()).saveState, { timeout: 15_000 }).toBe('saved');

    // First with nobody asking: the drag is one that moves him.
    await page.locator('[data-layout-studio-outline]').getByRole('button', { name: 'KENJI' }).click();
    const start = await kenji();
    expect(start.gizmo).toBe(true);
    await drag();
    expect((await kenji()).x).not.toBeCloseTo(start.x, 1);
    await page.mouse.up();
    await expect.poll(async () => (await state()).docVersion, { timeout: 15_000 }).toBe(5);
    expect((await kenji()).x).not.toBeCloseTo(start.x, 1);

    // Begun while the request is being claimed: the clip waits for the hand, and the move is kept.
    let answered!: () => void;
    server.claiming = new Promise((resolve) => (answered = resolve));
    await ask('request-1');
    await page.evaluate(() => {
      window.localStorage.setItem('magicbooklet:agent-connected-at', String(Date.now()));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect.poll(() => lastSaid()?.action, { timeout: 15_000 }).toBe('claim');
    const before = await kenji();
    await drag();
    answered();
    server.claiming = null;
    await expect(notice).toHaveAttribute('data-layout-studio-agent-export', 'waiting');
    const carried = await kenji();
    expect(carried.x).not.toBeCloseTo(before.x, 1);
    await page.mouse.up();
    await expect.poll(lastSaid).toMatchObject({ action: 'finish', failure: 'layout_changed' });
    await expect(notice).toHaveCount(0);
    expect((await kenji()).x).toBeCloseTo(carried.x, 1);
    await settled();

    // Begun while the frames are drawn: there is nothing to take hold of, and he stays where the layout has him.
    const mean = (name: string, of: { shotId: string | null; time: number }) =>
      askStudio(page, async (studio, given) => {
        const pixels = async (source: Blob): Promise<Uint8ClampedArray> => {
          const bitmap = await createImageBitmap(source);
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
          context.drawImage(bitmap, 0, 0);
          return context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        };
        const open = studio.state().shotId;
        studio.setState({ shotId: given.shotId });
        const clean = await studio.cleanFrame({ time: given.time, look: 'flat', width: 1280, height: 720 });
        studio.setState({ shotId: open });
        const file = (window as unknown as { __sent: File[] }).__sent.findLast((sent) => sent.name.endsWith(given.name))!;
        const [sent, wanted] = [await pixels(file), await pixels(await (await fetch(clean.png)).blob())];
        let total = 0;
        for (let index = 0; index < wanted.length; index++) total += Math.abs(wanted[index]! - sent[index]!);
        return total / wanted.length;
      }, { name, ...of });
    await ask('request-2');
    await whileItDraws(page, async () => ((await state()).agentExport?.done ?? 0) > 0);
    expect((await kenji()).gizmo).toBe(false);
    await drag();
    // The whole drag was made during the drawing: it takes about 0.3 s, and the 192 frames 1.3 s on a GPU.
    // A machine too fast for that fails here, and the shot wants to be longer.
    expect((await state()).agentExport?.phase).toBe('drawing');
    // To its end with the button still down.
    await whileItDraws(page, () => lastSaid()?.action === 'finish');
    expect(lastSaid()).toMatchObject({ exportId: 'e2e-export-1' });
    await page.mouse.up();
    // The last still is the shot's very end.
    expect(await mean('-last.png', { shotId, time: 8 })).toBe(0);
    expect((await kenji()).gizmo).toBe(true);

    // A shot that is not the open one: its own frames, from a view that shows it, beside a studio that has not moved.
    const { selection } = await state();
    await ask('request-3', 'closer');
    await whileItDraws(page, async () => (await state()).agentExport?.phase === 'drawing');
    await expect(page.locator('[data-layout-studio-field="name"]')).toHaveAttribute('readonly', '');
    expect(await state()).toMatchObject({ shotId, selection });
    await whileItDraws(page, () => lastSaid()?.action === 'finish');
    expect(lastSaid()).toMatchObject({ exportId: 'e2e-export-2' });
    expect(server.calls.at(-1)).toMatchObject({ body: { shotId: 'closer', frameCount: 144 } });
    expect(await mean('-first.png', { shotId: 'closer', time: 0 })).toBe(0);
    expect(await mean('-first.png', { shotId, time: 0 })).toBeGreaterThan(1);
    await expect(page.locator('[data-layout-studio-field="name"]')).not.toHaveAttribute('readonly', '');
  });

  test('any shot is drawn without being opened, the same picture as when it is, and the studio stays where it was', async ({ page }) => {
    await openStudio(page);
    const before = await askStudio(page, (studio) => studio.state());
    // A second scene, with a set, a person and a camera of its own.
    const built = applyLayoutOps(before.doc as LayoutDoc, [
      { op: 'create_scene', sceneId: 'room', shotId: 'far', name: 'The room' },
      { op: 'set_environment', sceneId: 'room', kit: 'env.hotelRoom' },
      { op: 'add_entity', sceneId: 'room', entityId: 'lena', assetId: 'person.elderly', x: 0, z: 0, headingDeg: 180, label: 'LENA' },
      { op: 'set_camera_marks', shotId: 'far', marks: [
        { time: 0, x: -1.5, y: 1.6, z: 3, lookAt: { x: 0, y: 1.2, z: 0 } }, { time: 3, x: 0, y: 1.6, z: 2.6, lookAt: { x: 0, y: 1.2, z: 0 } }, { time: 6, x: 1.5, y: 1.6, z: 3, lookAt: { x: 0, y: 1.2, z: 0 } },
      ] },
    ]);
    if (!built.ok) throw new Error(JSON.stringify(built.errors));
    const drawn = await askStudio(
      page,
      (studio, { doc, size }) => {
        studio.setState({ doc, selection: { kind: 'entity', entityId: 'kenji' }, time: 2 });
        const frames = studio.deliver.frames()!;
        const picture = (time: number) => {
          frames.draw(time, size.width, size.height);
          return frames.canvas.toDataURL('image/png');
        };
        const at = () => (({ sceneId, shotId, selection, time, playing }) => ({ sceneId, shotId, selection, time, playing }))(studio.state());
        const [place, own] = [at(), picture(2)];
        const shown = frames.showShot({ sceneId: 'room', shotId: 'far' });
        const unopened = [0, 3, 4.5].map(picture);
        const during = at();
        const gone = frames.showShot({ sceneId: 'room', shotId: 'nobody' });
        frames.showShot(null);
        const [after, ownAfter] = [at(), picture(2)];
        studio.setState({ sceneId: 'room', shotId: 'far', selection: null, time: 0 });
        return { place, during, after, shown, gone, own, ownAfter, unopened, opened: [0, 3, 4.5].map(picture) };
      },
      { doc: built.doc, size: FRAME },
    );
    expect(drawn).toMatchObject({ shown: true, gone: false, during: drawn.place, after: drawn.place });
    expect(new Set([drawn.own, ...drawn.unopened]).size).toBe(4);
    expect(drawn.unopened.every((picture, index) => picture === drawn.opened[index])).toBe(true);
    expect(drawn.ownAfter === drawn.own).toBe(true);
  });

  test('Deliver shows the clip itself, fixes a shot that does not fit in one press, and exports it frame by frame', async ({ page }) => {
    test.setTimeout(120_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const server = await standInLayoutServer(page);
    await openStudio(page);
    // The spec's browser holds no session to upload under: the upload path is stood in for, and
    // what was handed to it is kept.
    await askStudio(page, (studio) => {
      const kept: { name: string; type: string; size: number }[] = [];
      (window as unknown as { __uploaded: typeof kept }).__uploaded = kept;
      studio.deliver.useUploader(async (file) => {
        kept.push({ name: file.name, type: file.type, size: file.size });
        return `uploads/e2e-user/${file.name}`;
      });
    });
    const state = () => askStudio(page, (studio) => studio.state());

    // A shape no clip model offers, set in Shoot.
    await page.locator('canvas[data-layout-studio-canvas]').focus();
    await page.keyboard.press('2');
    await page.getByLabel('Shape').selectOption('2.39:1');

    await page.getByRole('radio', { name: 'Deliver' }).click();
    const clipCanvas = page.locator('canvas[data-layout-studio-clip-canvas]');
    await expect(clipCanvas).toBeVisible();
    await expect(page.locator('canvas[data-layout-studio-canvas]')).toBeHidden();
    // Nothing is selected and nothing can be: the outline is gone and the view is the clip.
    await expect(page.locator('[data-layout-studio-outline]')).toHaveCount(0);

    // The models a layout clip is for, from the catalog, the documented one first and chosen.
    const models = page.getByLabel('Make the clip for');
    await expect(models).toHaveValue('seedance-2-5', { timeout: 30_000 });
    expect(await models.locator('option').evaluateAll((options) => (options as HTMLOptionElement[]).map((option) => option.value))).toContain('wan-2.7');
    expect(await models.locator('option').first().getAttribute('value')).toBe('seedance-2-5');
    expect(await models.locator('option').count()).toBeGreaterThan(3);

    const planLine = page.locator('[data-layout-studio-clip-plan]');
    await expect(planLine).toContainText('7 s · 1280 × 536 · 2.39:1 · 168 frames');
    const problem = page.locator('[data-layout-studio-problem="shape"]');
    await expect(problem).toContainText('has no 2.39:1 shape.');
    // A shot the model cannot take is not exported: Export waits for the press that makes it fit.
    const card = page.locator('[data-layout-studio-export]');
    await expect(card.getByRole('button', { name: 'Export layout clip' })).toBeDisabled();
    await expect(card).toContainText('Make the shot fit ');
    await saveEvidence(page, '13-deliver-does-not-fit');
    await problem.getByRole('button', { name: 'Set the shape to 16:9' }).click();
    await expect(problem).toHaveCount(0);
    await expect(planLine).toContainText('7 s · 1280 × 720 · 16:9 · 168 frames');
    await expect(planLine).toContainText('It fits ');

    // What is on screen is what is exported: the view's canvas holds the very frame the export draws.
    await askStudio(page, (studio) => studio.setState({ time: 3.5 }));
    await twoFrames(page);
    const shown = await clipCanvas.evaluate((canvas: HTMLCanvasElement) => ({ width: canvas.width, height: canvas.height, png: canvas.toDataURL('image/png') }));
    expect(shown).toMatchObject({ width: 1280, height: 720 });
    const exportFrame = await askStudio(page, (studio) => studio.cleanFrame({ time: 3.5, look: 'flat', width: 1280, height: 720 }));
    expect(shown.png).toBe(exportFrame.png);
    expect(exportFrame.colours).toBeGreaterThan(4);
    // One context for the live view and one for the clip, whatever draws into it.
    expect(await askStudio(page, (studio) => studio.contexts())).toBe(2);
    await saveEvidence(page, '14-deliver-fits');
    // The column holds whatever the text's height (CI's fonts are taller than a Mac's, and a reader
    // may have set theirs larger): Export is whole and in sight under the cards, which scroll.
    for (const scale of TEXT_SCALES) {
      await setTextScale(page, scale);
      const standing = await deliverStanding(page);
      expect(standing, `Deliver's column at ${scale}% text`).toMatchObject(STANDS);
      expect(standing.actions, `Deliver's actions at ${scale}% text`).toEqual([{ name: 'Export layout clip', whole: true, onTop: true }]);
      expect(standing.cardsHeight, `room for the cards at ${scale}% text`).toBeGreaterThan(160);
      if (scale !== 100) await saveEvidence(page, `14b-deliver-fits-${scale}-percent-text`);
    }
    await setTextScale(page, 100);

    // Export. Armed before the press: in the first turn of the page that finds the clip being
    // drawn, Undo, a step key and Redo are pressed, and what they left is read in that same turn.
    // A turn later the export could be over, and Undo would be an edit like any other.
    await expect(card.getByRole('button', { name: 'Export layout clip' })).toBeEnabled();
    // The handle is in hand first: asked for here, the wait for it would let the press go ahead.
    const studioInHand = await studioHandle(page);
    const pressedWhileDrawing = studioInHand.evaluate(
      (studio) =>
        new Promise<{ mode: string; sameDoc: boolean; notice: string | null } | null>((resolve) => {
          const began = Date.now();
          const look = () => {
            const phase = studio.state().deliver.phase;
            if (phase === 'drawing') {
              const before = studio.state().doc;
              const press = (key: string, more: KeyboardEventInit = {}) =>
                document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }));
              press('z', { ctrlKey: true });
              press('1');
              press('z', { ctrlKey: true, shiftKey: true });
              const after = studio.state();
              resolve({ mode: after.mode, sameDoc: after.doc === before, notice: after.notice?.text ?? null });
            } else if (['ready', 'unsupported', 'failed', 'cancelled'].includes(phase) || Date.now() - began > 60_000) {
              resolve(null);
            } else {
              setTimeout(look, 0);
            }
          };
          look();
        }),
    );
    await card.getByRole('button', { name: 'Export layout clip' }).click();
    const whileDrawing = await pressedWhileDrawing;
    if (whileDrawing) {
      // One layout from the first frame to the last: nothing was undone, and Deliver stayed open.
      expect(whileDrawing).toEqual({ mode: 'deliver', sameDoc: true, notice: 'The clip is being made. Cancel the export to change the layout.' });
    } else {
      test.info().annotations.push({ type: 'note', description: 'No turn of the page found the clip being drawn: the keys were not pressed.' });
    }
    await expect(card).toHaveAttribute('data-layout-studio-export', /ready|unsupported|failed/, { timeout: 90_000 });
    const phase = await card.getAttribute('data-layout-studio-export');
    if (phase === 'unsupported') {
      // A browser with no H.264 encoder says so in the approved words, and nothing else is offered.
      await expect(card).toContainText("This browser can't make the clip");
      test.info().annotations.push({ type: 'note', description: 'This browser has no H.264 encoder: the encode was not exercised.' });
      return;
    }
    expect(phase).toBe('ready');
    const delivered = (await state()).deliver;
    expect(delivered.clip).toMatchObject({ frames: 168 });
    // The bar's notice says the clip was made, and, once it is stored (which here follows at
    // once), that it is saved too, in the one line: neither fact gives way to the other. Matched
    // from its start, so this holds whichever of the two the notice shows when it is looked at.
    await expect(page.locator('[data-layout-studio-notice]')).toHaveText(/^Exported 168 frames\./);
    // The clip remembers the model it was held to, which the hand-off below opens.
    await expect(page.locator('[data-layout-studio-clip]')).toContainText('Made for Seedance 2.5.');

    // The clip plays in the page at the size and length that were planned.
    const player = page.locator('[data-layout-studio-clip] video');
    await expect.poll(() => player.evaluate((video: HTMLVideoElement) => video.readyState)).toBeGreaterThan(0);
    const played = await player.evaluate((video: HTMLVideoElement) => ({ width: video.videoWidth, height: video.videoHeight, duration: video.duration }));
    expect(played).toMatchObject({ width: 1280, height: 720 });
    expect(played.duration).toBeGreaterThan(6.9);
    expect(played.duration).toBeLessThan(7.1);
    await expect(page.locator('[data-layout-studio-clip] img')).toHaveCount(2);
    await expect(page.locator('[data-layout-studio-download]')).toHaveAttribute('download', 'street-crossing-layout.mp4');

    // The file itself: H.264 in an MP4, every frame of the shot and no more.
    const bytes = Buffer.from(
      await page.evaluate(async (url) => {
        const buffer = new Uint8Array(await (await fetch(url)).arrayBuffer());
        let binary = '';
        for (let index = 0; index < buffer.length; index += 0x8000) binary += String.fromCharCode(...buffer.subarray(index, index + 0x8000));
        return btoa(binary);
      }, delivered.clip!.url),
      'base64',
    );
    expect(bytes.length).toBe(delivered.clip!.bytes);
    const clipFile = path.join(EVIDENCE_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'layout-clip-')), 'street-crossing-layout.mp4');
    fs.mkdirSync(path.dirname(clipFile), { recursive: true });
    fs.writeFileSync(clipFile, bytes);
    // The frames are counted from the file's own index, the video track's sample table, which reads
    // the same on every machine. ffmpeg's progress output does not: 6.1 on Linux prints no `frame=`
    // for a stream copy, on stderr without a terminal or through `-progress`. ffmpeg is still asked
    // what the stream is, and what it printed is in each failure's message.
    const probe = spawnSync(ffmpegPath as unknown as string, ['-hide_banner', '-i', clipFile, '-map', '0:v:0', '-c', 'copy', '-f', 'null', '-'], { encoding: 'utf8' });
    const printed = `ffmpeg exit ${probe.status}\n--- stdout ---\n${probe.stdout}\n--- stderr ---\n${probe.stderr}`;
    expect(probe.stderr, printed).toMatch(/Video: h264/);
    expect(probe.stderr, printed).toMatch(/1280x720/);
    const framesInFile = mp4VideoSampleCount(bytes);
    expect(framesInFile, `The MP4's video track holds ${framesInFile} samples.\n${printed}`).toBe(168);
    if (EVIDENCE_DIR) {
      fs.writeFileSync(
        path.join(EVIDENCE_DIR, 'export.json'),
        `${JSON.stringify({ measuredAt: new Date().toISOString(), frames: delivered.clip!.frames, exportMs: delivered.clip!.ms, bytes: delivered.clip!.bytes, framesInFile, ffmpeg: probe.stderr.split(/[\r\n]+/).filter((line) => /Stream #|Duration/.test(line)).map((line) => line.trim()) }, null, 2)}\n`,
      );
    }

    // Stored: the layout first (the sample had never been sent), then the clip and its two stills
    // up the upload path, then the record, against the version the layout was stored at.
    const handOff = page.getByRole('link', { name: 'Use in the video creator' });
    await expect(handOff).toBeVisible({ timeout: 20_000 });
    const notice = page.locator('[data-layout-studio-notice]');
    await expect(notice).toHaveText('Exported 168 frames. Saved to your account.');
    // The bar has one line for it, and cuts what does not fit: both facts are in sight, whole.
    // (At its first length the line was cut before "saved" at 125% text.) Held at 100 and 110%;
    // at 125% the room is a few letters more than the line on a Mac, and a runner's fonts are
    // wider, so there it is measured for the record and not held.
    const noticeCutBy = () => notice.locator('p').evaluate((line) => line.scrollWidth - line.clientWidth);
    const noticeRoom: Record<string, number> = {};
    for (const scale of TEXT_SCALES) {
      await setTextScale(page, scale);
      noticeRoom[`${scale}%`] = -(await noticeCutBy());
      if (scale < 125) expect(await noticeCutBy(), `the notice's line at ${scale}% text`).toBeLessThanOrEqual(0);
    }
    await setTextScale(page, 100);
    if (EVIDENCE_DIR) fs.writeFileSync(path.join(EVIDENCE_DIR, 'notice-line.json'), JSON.stringify({ line: await notice.innerText(), cutByPx: Object.fromEntries(Object.entries(noticeRoom).map(([scale, room]) => [scale, -room])) }, null, 1));
    await saveEvidence(page, '15a-deliver-finished-and-saved-notice');
    await expect(handOff).toHaveAttribute('href', '/create-video?layout=e2e-export-1&layoutOf=e2e-layout-1&model=seedance-2-5&aspectRatio=16%3A9');
    const uploaded = await page.evaluate(() => (window as unknown as { __uploaded: { name: string; type: string; size: number }[] }).__uploaded);
    expect(uploaded.map((file) => `${file.name} ${file.type}`)).toEqual([
      'street-crossing-layout.mp4 video/mp4',
      'street-crossing-layout-first.png image/png',
      'street-crossing-layout-last.png image/png',
    ]);
    expect(uploaded[0].size).toBe(bytes.length);
    const record = server.calls.find((call) => call.path.endsWith('/exports'))!;
    expect(record.body).toMatchObject({
      docVersion: (await state()).docVersion,
      sceneId: 'scene-1',
      shotId: 'shot-1',
      durationS: 7,
      fps: 24,
      aspect: '16:9',
      width: 1280,
      height: 720,
      frameCount: 168,
      clipPath: 'uploads/e2e-user/street-crossing-layout.mp4',
      clipContentType: 'video/mp4',
      clipBytes: bytes.length,
      firstFramePath: 'uploads/e2e-user/street-crossing-layout-first.png',
      lastFramePath: 'uploads/e2e-user/street-crossing-layout-last.png',
    });
    // The finished clip's card was brought into sight, and what to do with it is under the cards:
    // both next steps whole, at every text size, with the cards still scrolling above them.
    await expect(player).toBeInViewport({ ratio: 1 });
    // The pressed button is gone; the focus is still in the studio, with the actions.
    expect(await card.evaluate((element) => element === document.activeElement)).toBe(true);
    await saveEvidence(page, '15-deliver-exported');
    for (const scale of TEXT_SCALES) {
      await setTextScale(page, scale);
      const standing = await deliverStanding(page);
      expect(standing, `Deliver's column with a clip at ${scale}% text`).toMatchObject(STANDS);
      expect(standing.actions, `Deliver's actions with a clip at ${scale}% text`).toEqual([
        { name: 'Use in the video creator', whole: true, onTop: true },
        { name: 'Download', whole: true, onTop: true },
      ]);
      expect(standing.cardsHeight, `room for the cards at ${scale}% text`).toBeGreaterThan(160);
      if (scale !== 100) await saveEvidence(page, `15b-deliver-exported-${scale}-percent-text`);
    }
    await setTextScale(page, 100);

    // An edit makes the clip an old one: the creator is told, and the way to the video creator
    // goes. The edit here is Undo, which takes back the shape's fix, so the shot no longer fits
    // the model either: Export again is there and waits, with the line that says for what.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(card).toContainText('The layout has changed since this clip was made.');
    await expect(handOff).toHaveCount(0);
    const again = card.getByRole('button', { name: 'Export again' });
    await expect(again).toBeDisabled();
    await expect(card).toContainText('Make the shot fit Seedance 2.5 to export it.');
    await saveEvidence(page, '15c-deliver-changed-and-does-not-fit');
    // Both actions are whole in the column. (A disabled button takes no pointer, so it is not
    // what a point at its centre finds: `onTop` is asked of it once it can be pressed.)
    expect((await deliverStanding(page)).actions.map((action) => ({ name: action.name, whole: action.whole }))).toEqual([
      { name: 'Export again', whole: true },
      { name: 'Download', whole: true },
    ]);
    await expect(card.getByRole('link', { name: 'Download' })).toBeVisible();

    // The shape fixed once more: a layout changed since the clip was made, which fits its model.
    // The way on is to export again, and it can be pressed.
    await problem.getByRole('button', { name: 'Set the shape to 16:9' }).click();
    await expect(problem).toHaveCount(0);
    await expect(card).toContainText('The layout has changed since this clip was made.');
    await expect(again).toBeEnabled();
    await expect(handOff).toHaveCount(0);
    expect((await deliverStanding(page)).actions).toEqual([
      { name: 'Export again', whole: true, onTop: true },
      { name: 'Download', whole: true, onTop: true },
    ]);
    expect(pageErrors).toEqual([]);
  });

  test('an export can be cancelled, and leaves nothing behind', async ({ page }) => {
    const server = await standInLayoutServer(page);
    await openStudio(page);
    await page.getByRole('radio', { name: 'Deliver' }).click();
    const card = page.locator('[data-layout-studio-export]');
    await expect(page.getByLabel('Make the clip for')).toBeVisible({ timeout: 30_000 });
    await card.getByRole('button', { name: 'Export layout clip' }).click();
    await card.getByRole('button', { name: 'Cancel' }).click();
    await expect(card).toHaveAttribute('data-layout-studio-export', /cancelled|unsupported/, { timeout: 30_000 });
    await expect(page.locator('[data-layout-studio-clip]')).toHaveCount(0);
    // Nothing was stored for a clip that was never finished.
    expect(server.calls.filter((call) => call.path.endsWith('/exports'))).toEqual([]);
    // The view is the clip again, at the playhead.
    await expect(page.locator('canvas[data-layout-studio-clip-canvas]')).toBeVisible();
  });

  test('an effect is put on the ground, picked, and drawn the same twice, and weather takes one press', async ({ page }) => {
    await standInLayoutServer(page);
    await openStudio(page);
    const effects = () => askStudio(page, (studio) => (studio.state().doc as { scenes: { effects?: unknown[] }[] }).scenes[0].effects ?? []);
    const still = (time = 2) => askStudio(page, async (studio, at) => (await studio.cleanFrame({ time: at, width: 640, height: 360, look: 'flat' })).sha256, time);
    const bare = await still();
    const bareEarly = await still(0.5);

    // Beside Kenji, where the ground is empty.
    const kenji = await askStudio(page, (studio) => studio.subject('kenji')!);
    const metre = kenji.page.y - kenji.body.y;
    const spot = { x: kenji.page.x + metre * 1.5, y: kenji.page.y };
    await page.locator('[data-layout-studio-field="library-group"]').selectOption('effects');
    await page.locator('[data-asset="effect.fire"]').click();
    await page.mouse.click(spot.x, spot.y);
    await expect.poll(effects).toMatchObject([{ id: 'fire-1', kind: 'fire', start: 0 }]);
    expect(await askStudio(page, (studio) => studio.state().selection)).toEqual({ kind: 'effect', effectId: 'fire-1' });
    if (EVIDENCE_DIR) await page.screenshot({ path: path.join(EVIDENCE_DIR, 'effect-selected.png') });

    // Let go of, it is picked again by a press on its flames.
    await page.keyboard.press('Escape');
    expect(await askStudio(page, (studio) => studio.state().selection)).toBeNull();
    await page.mouse.click(spot.x, spot.y - metre * 0.4);
    expect(await askStudio(page, (studio) => studio.state().selection)).toEqual({ kind: 'effect', effectId: 'fire-1' });

    // An effect faces no way, so it has the handles that move it while the studio is set to turn, too:
    // they are in the middle of its room, half as high as it is (a fire is 1.5 m).
    await page.keyboard.press('r');
    expect(await askStudio(page, (studio) => (studio.state() as { gizmo?: string }).gizmo)).toBe('rotate');
    const put = (await effects())[0] as { at: { x: number; z: number } };
    await page.mouse.move(spot.x, spot.y - metre * 0.75);
    await page.mouse.down();
    await page.mouse.move(spot.x + 60, spot.y - metre * 0.75, { steps: 6 });
    await page.mouse.up();
    // Whichever handle is under the pointer, the one along x or the one along z: how far it went over the ground.
    await expect
      .poll(async () => {
        const { at } = (await effects())[0] as typeof put;
        return Math.hypot(at.x - put.at.x, at.z - put.at.z);
      })
      .toBeGreaterThan(0.2);
    await page.keyboard.press('Control+z');
    await expect.poll(effects).toMatchObject([{ id: 'fire-1', at: put.at }]);
    await page.keyboard.press('g');

    // Beside the lamp it is out of the shot's picture. On Amara, who the shot is of, it is in it.
    expect(await still()).toBe(bare);
    await page.locator('[data-layout-studio-field="effect-follows"]').selectOption('amara');
    await expect.poll(effects).toMatchObject([{ id: 'fire-1', at: { entityId: 'amara', part: 'feet' } }]);
    const burning = await still();
    expect(burning).not.toBe(bare);
    expect(await still()).toBe(burning);

    await page.locator('[data-asset="effect.snow"]').click();
    await expect.poll(effects).toHaveLength(2);
    expect(await still()).not.toBe(burning);
    await expect(page.locator('[data-bar="snow-1"]')).toBeVisible();
    if (EVIDENCE_DIR) await page.screenshot({ path: path.join(EVIDENCE_DIR, 'effects-studio.png') });

    // Taken out again, nothing of either is left in the clip.
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await page.keyboard.press('Control+z');
    await expect.poll(effects).toEqual([]);
    expect(await still()).toBe(bare);

    // With somebody selected a beam goes on them and at the next one along, for its own second.
    await page.mouse.click(kenji.body.x, kenji.body.y);
    await page.locator('[data-asset="effect.beam"]').click();
    await page.getByRole('button', { name: /^Put it on/ }).click();
    await expect.poll(effects).toMatchObject([{ kind: 'beam', at: { entityId: 'kenji', part: 'front' }, to: { part: 'middle' }, start: 0, length: 1 }]);
    const firing = await still(0.5);
    expect(firing).not.toBe(bareEarly);
    expect(await still(0.5)).toBe(firing);
    expect(await still()).toBe(bare);
    if (EVIDENCE_DIR) await page.screenshot({ path: path.join(EVIDENCE_DIR, 'effect-beam.png') });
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
      askStudio(
        page,
        (studio) =>
          new Promise<void>((done) => {
            const began = performance.now();
            const tick = (now: number) => {
              const elapsed = (now - began) / 1000;
              if (elapsed >= 4) return done();
              studio.setState({ playing: false, time: 3.5 + 3.5 * Math.sin(elapsed * 2) });
              requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
      );
    // Plays the shot once from its start and answers how long that took, timed inside the page.
    const play = () =>
      askStudio(
        page,
        (studio) =>
          new Promise<number>((done) => {
            studio.setState({ time: 0, loop: false, playing: true });
            const began = performance.now();
            const watch = (now: number) => (studio.state().playing ? requestAnimationFrame(watch) : done(Math.round(now - began)));
            requestAnimationFrame(watch);
          }),
      );
    let playedInMs = 0;
    const cleanFrameMs = (look: LayoutLook) =>
      askStudio(page, async (studio, [chosen, size]) => {
        await studio.cleanFrame({ time: 0, look: chosen, ...size });
        const began = performance.now();
        for (let frame = 0; frame < 48; frame++) studio.cleanFrameDifference({ time: frame / 24, look: chosen }, { time: frame / 24, look: chosen }, size);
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
      counts: await askStudio(page, (studio) => studio.counts()),
    });

    const renderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2')!;
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    });
    const sample = await measure();

    // Thirty subjects: the sample's four and twenty-six more, half of them walking.
    await askStudio(page, (studio) => {
      type Mark = { id: string; time: number; position: { x: number; y: number; z: number } };
      type Doc = {
        scenes: {
          entities: Record<string, unknown>[];
          blocking: { tracks: { entityId: string; marks: Mark[] }[] }[];
        }[];
      };
      const doc = structuredClone(studio.state().doc) as Doc;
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
      studio.setState({ doc, time: 0, playing: false, loop: true, selection: null });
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
