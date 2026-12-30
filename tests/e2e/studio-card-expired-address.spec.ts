import fs from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

/**
 * A creation's card in Studio's grid after the address its clip played from ran out (2026-12-30: a
 * healthy clip's card read "Preview unavailable" and offered Restore, which overwrites the creation).
 *
 * `/api/media` answers a redirect to an address signed for ten minutes, and the browser keeps that
 * address, not the route's: a clip half loaded when the pointer left asked it for the rest when the
 * pointer came back, and Storage refused. Chrome 159 fails the clip on the first refusal; the older
 * Chromium Playwright brings asks thirty times in as many seconds first, the card frozen meanwhile.
 * Those requests follow a redirect, which Playwright's routes never see, so Storage here is a real
 * server on a port of its own. It sends the start of the clip and holds the rest, as a paused
 * download is held, and the test decides when an address runs out.
 */

const COLD_PAGE = { timeout: 45_000 };
test.describe.configure({ timeout: 120_000 });

const PICTURE = path.join(__dirname, 'fixtures/blue.png');
const CLIP = fs.readFileSync(path.join(__dirname, 'fixtures/feed-clip-8s.webm'));
/** About three and a half of the clip's eight seconds. */
const SENT_BYTES = 48 * 1024;

const CLIP_PATH = 'workflow-user/clip.webm';
const PLAYBACK_COPY_PATH = 'workflow-user/clip.feed.webm';
const routeAddress = (file: string) => `/api/media?bucket=generated_videos&path=${encodeURIComponent(file)}`;

const CREATION = {
  id: 'gen-e2e-studio-clip',
  output_url: `https://example.supabase.co/storage/v1/object/sign/generated_videos/${CLIP_PATH}?token=e2e`,
  preview_url: 'https://cdn.example.com/e2e/clip-poster.png',
  media: { renditionUrl: routeAddress(PLAYBACK_COPY_PATH) },
  status: 'succeeded',
  created_at: '2026-12-10T10:00:00.000Z',
  completed_at: '2026-12-10T10:01:00.000Z',
  duration: 60,
  cost: 1,
  category: 'video',
  model: 'veo3_fast',
  title: 'Harbour at dusk',
  description: '',
  prompt: 'A slow pan over a harbour at dusk',
  origin: 'creation',
  input_media: [],
  linked_post_id: null,
  archived_at: null,
};

const PROFILE = {
  id: 'workflow-user',
  username: 'maya-k',
  suggestedUsername: 'maya-k',
  displayName: 'Maya K',
  bio: null,
  avatarUrl: null,
  coverUrl: null,
  websiteUrl: null,
  twitterHandle: null,
  instagramHandle: null,
  tiktokHandle: null,
  location: null,
};

/** Storage, and what the media route knows of it. */
class SignedStorage {
  /** Files the media route was asked to sign, in order. */
  readonly signed: string[] = [];
  /** Requests answered with bytes of the clip. */
  served = 0;
  /** Requests answered 400 because their address had run out. */
  refused = 0;
  /** Every file is there until this is set; then the route answers 404, as it does for a deleted one. */
  filesGone = false;

  private readonly server: Server;
  private readonly held = new Set<ServerResponse>();
  private readonly live = new Set<string>();

  constructor() {
    this.server = createServer((request, response) => {
      const token = new URL(request.url ?? '/', 'http://storage').searchParams.get('token') ?? '';
      if (!this.live.has(token)) {
        this.refused += 1;
        response.writeHead(400, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          statusCode: '400', error: 'InvalidJWT', message: '"exp" claim timestamp check failed',
        }));
        return;
      }
      this.served += 1;
      const start = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
      response.writeHead(206, {
        'content-type': 'video/webm',
        'accept-ranges': 'bytes',
        'content-range': `bytes ${start}-${CLIP.length - 1}/${CLIP.length}`,
        'content-length': String(CLIP.length - start),
      });
      response.write(CLIP.subarray(start, Math.max(start, SENT_BYTES)));
      this.held.add(response);
      response.on('close', () => this.held.delete(response));
    });
  }

  async start() {
    await new Promise<void>((resolve) => { this.server.listen(0, '127.0.0.1', resolve); });
  }

  async stop() {
    this.dropConnections();
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => { this.server.close(() => resolve()); });
  }

  /** `/api/media`: a new address on every request, or 404 once the file is gone. */
  async answerMediaRoute(route: Route) {
    const file = new URL(route.request().url()).searchParams.get('path') ?? '';
    this.signed.push(file);
    if (this.filesGone) {
      return route.fulfill({ status: 404, json: { error: 'Failed to load media' } });
    }
    const token = `signature-${this.signed.length}`;
    this.live.add(token);
    const { port } = this.server.address() as AddressInfo;
    return route.fulfill({
      status: 302,
      headers: { location: `http://127.0.0.1:${port}/${file}?token=${token}`, 'cache-control': 'private, max-age=60' },
    });
  }

  /** Ten minutes pass: no address handed out so far opens anything, and no held download is still open. */
  runOut() {
    this.live.clear();
    this.dropConnections();
  }

  private dropConnections() {
    for (const response of this.held) response.destroy();
  }
}

const storage = { current: new SignedStorage() };

test.beforeEach(async () => {
  storage.current = new SignedStorage();
  await storage.current.start();
});

test.afterEach(async () => {
  await storage.current.stop();
});

function json(route: Route, body: unknown) {
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}

const card = (page: Page) => page.getByTestId(`creation-card-${CREATION.id}`);
const clip = (page: Page) => page.getByTestId(`creation-media-frame-${CREATION.id}`).locator('video');

async function openStudio(page: Page) {
  await page.context().addCookies([
    // The bypass only accepts this exact value (see src/lib/e2e-auth.ts).
    { name: 'e2e-auth', value: 'workflow-user', url: 'http://127.0.0.1:3100' },
  ]);
  await page.route('https://cdn.example.com/**', (route) => route.fulfill({ path: PICTURE }));
  await page.route('**/api/media?**', (route) => storage.current.answerMediaRoute(route));
  await page.route('**/api/source-tools**', (route) => json(route, { tools: [] }));
  await page.route('**/api/profile', (route) => json(route, PROFILE));
  await page.route('**/api/posts?**', (route) => json(route, { posts: [], pageInfo: { hasMore: false, nextOffset: null } }));
  await page.route('**/api/generations?**', (route) => json(route, {
    generations: [CREATION], pagination: { limit: 36, hasMore: false, nextCursor: null },
  }));
  await page.goto('/creations');
  await expect(clip(page)).toBeVisible(COLD_PAGE);
}

const pointAway = (page: Page) => page.mouse.move(0, 0);

async function expectPlaying(page: Page) {
  await expect.poll(() => clip(page).evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0.2);
}

const readyState = (page: Page) => clip(page).evaluate((video: HTMLVideoElement) => video.readyState);

test('a clip plays on every visit of the pointer, however many of its addresses ran out', async ({ page }) => {
  await openStudio(page);
  expect(storage.current.signed, 'no clip is asked for before the pointer is on it').toEqual([]);

  for (let visit = 1; visit <= 3; visit += 1) {
    await test.step(`visit ${visit}`, async () => {
      await clip(page).hover();
      await expect.poll(() => storage.current.signed.length, 'a new address for this visit').toBe(visit);
      await expectPlaying(page);

      await pointAway(page);
      storage.current.runOut();
    });
  }

  await expect(card(page).getByText('Preview unavailable')).toHaveCount(0);
  await expect(card(page).getByRole('button', { name: 'Restore preview' })).toHaveCount(0);
  expect(storage.current.signed).toEqual(Array(3).fill(PLAYBACK_COPY_PATH));
  expect(storage.current.refused, 'no address that ran out is asked for the rest of the clip').toBe(0);
});

test('a clip goes back to its poster when the pointer leaves, and nothing more of it is downloaded', async ({ page }) => {
  await openStudio(page);
  await clip(page).hover();
  await expectPlaying(page);
  await pointAway(page);

  // An element with nothing loaded draws its poster.
  await expect.poll(() => readyState(page)).toBe(0);
  const { served } = storage.current;
  await page.waitForTimeout(1_000);
  expect(await readyState(page)).toBe(0);
  expect(storage.current.served).toBe(served);
  expect(storage.current.signed).toHaveLength(1);
});

test('a clip whose file is gone says so and offers Restore, and is not asked for again', async ({ page }) => {
  await openStudio(page);
  storage.current.filesGone = true;

  // The playback copy fails, and the original takes its place on the next visit.
  await clip(page).hover();
  await expect(clip(page)).toHaveAttribute('src', routeAddress(CLIP_PATH));
  await pointAway(page);
  await clip(page).hover();

  await expect(card(page).getByText('Preview unavailable')).toBeVisible();
  await expect(card(page).getByRole('button', { name: 'Restore preview' })).toBeVisible();

  const asked = storage.current.signed.length;
  await pointAway(page);
  await card(page).getByText('Preview unavailable').hover();
  await page.waitForTimeout(2_000);
  expect(storage.current.signed.length).toBe(asked);
});
