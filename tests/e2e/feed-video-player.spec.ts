import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { resolvePostVideoFeedStreamUrl } from '../../src/lib/post-video-limits';

// Home's feed plays its clips the way a desktop video feed does (owner, 2026-12-14, after a
// recording of Reddit's): the clip most in view plays by itself, muted, one at a time, with
// no pointer over it; a clip scrolled away pauses and comes back where it stopped; the
// pointer over a clip shows its player bar (play, seek, time, full screen, sound), and over
// the seek bar a picture of the clip at that point with its time.
//
// Signed out: offline the feed's server read fails, so the feed asks `/api/showcase/feed`
// from the browser, which this spec answers, as feed-drops-gone-posts.spec.ts does. The
// clip is VP9 WebM because Playwright's Chromium plays no H.264, and its media answers
// ranges, as Storage does, so the player can seek.

test.use({ viewport: { width: 1440, height: 900 } });

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

const SLOW_PAGE = { timeout: 30_000 };
const CLIP = fs.readFileSync(path.join(__dirname, 'fixtures/feed-clip-8s.webm'));
const CLIP_SECONDS = 8;
// A clip longer than the 30 seconds past which the server also cuts a teaser, with sound.
const LONG_CLIP = fs.readFileSync(path.join(__dirname, 'fixtures/feed-clip-36s.webm'));
const LONG_CLIP_SECONDS = 36;

// 1×1 PNG: the clip's poster.
const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const POSTS = [
  { id: '0f1c2d3e-0000-4000-8000-0000000000a1', title: 'First clip in the feed' },
  { id: '0f1c2d3e-0000-4000-8000-0000000000a2', title: 'Second clip in the feed' },
  { id: '0f1c2d3e-0000-4000-8000-0000000000a3', title: 'Third clip in the feed' },
] as const;

const LONG_POST = { id: '0f1c2d3e-0000-4000-8000-0000000000b1', title: 'A long clip in the feed' } as const;

function mediaPath(postId: string, file: string) {
  return `/api/media?${new URLSearchParams({ bucket: 'post_media', path: `private-posts/${postId}/${file}` })}`;
}

function feedItem({ id, title }: { id: string; title: string }) {
  const clip = mediaPath(id, 'clip.webm');
  return {
    isNsfw: false,
    nsfwRevealed: false,
    id,
    mediaUrl: clip,
    mediaKind: 'video',
    mediaItems: [{
      id: `${id}-media`,
      mediaKey: 'media-1',
      url: clip,
      renditionUrl: clip,
      feedStreamUrl: clip,
      teaserUrl: null,
      previewUrl: mediaPath(id, 'poster.png'),
      displayUrl: null,
      previewThumbhash: '3lcOJBCq+IqoaX2XR4jRb6QEdw==',
      previewStatus: 'ready',
      gridReady: true,
      mediaKind: 'video',
      contentType: 'video/webm',
      originalName: 'clip.webm',
      width: 320,
      height: 180,
      durationSeconds: CLIP_SECONDS,
      sortOrder: 0,
    }],
    model: 'external',
    title,
    prompt: '',
    body: '',
    category: 'video',
    creationMode: null,
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-12-14T05:00:00.000Z',
    creator: { id: 'e2e-feed-creator', username: 'e2e-feed-creator', name: 'Feed Creator', avatar: null },
    isSaved: false,
    sourceKind: 'external',
    sourceTool: null,
    sourceToolSlug: null,
    sourceTools: [],
    generationId: null,
    asset: null,
    canRemix: false,
  };
}

/**
 * A clip longer than its teaser, as the server sends it: its source, its whole rendition once
 * that is ready, the silent 8-second teaser cut from its head, and what the feed streams, as
 * the server's own policy decides it.
 */
function longClipItem(renditionStatus: 'ready' | 'pending') {
  const item = feedItem(LONG_POST);
  const url = mediaPath(LONG_POST.id, 'long.webm');
  const renditionUrl = renditionStatus === 'ready' ? mediaPath(LONG_POST.id, 'long.feed.webm') : null;
  const teaserUrl = mediaPath(LONG_POST.id, 'long.teaser.webm');
  return {
    ...item,
    mediaUrl: url,
    mediaItems: [{
      ...item.mediaItems[0],
      url,
      renditionUrl,
      teaserUrl,
      feedStreamUrl: resolvePostVideoFeedStreamUrl({
        url,
        renditionUrl,
        teaserUrl,
        renditionStatus,
        durationSeconds: LONG_CLIP_SECONDS,
        contentType: item.mediaItems[0].contentType,
      }),
      durationSeconds: LONG_CLIP_SECONDS,
    }],
  };
}

/** Answers a byte range as Storage does, so the player can seek; the whole file otherwise. */
function fulfillMedia(route: Route, body: Buffer, contentType: string) {
  const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? '');
  if (!range) {
    return route.fulfill({
      status: 200,
      headers: { 'Content-Type': contentType, 'Accept-Ranges': 'bytes', 'Content-Length': String(body.length) },
      body,
    });
  }
  const start = Number(range[1]);
  const end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
  return route.fulfill({
    status: 206,
    headers: {
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${body.length}`,
      'Content-Length': String(end - start + 1),
    },
    body: body.subarray(start, end + 1),
  });
}

/** Answers Home's feed with `items` and their media; returns the media files the page asked for, as it asks. */
async function answerHome(page: Page, items: object[] = POSTS.map(feedItem)) {
  const asked: string[] = [];
  await page.route('**/api/showcase/feed?*', (route) => route.fulfill({
    json: {
      items,
      pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
    },
  }));
  await page.route((url) => url.pathname === '/api/media', (route) => {
    const file = new URL(route.request().url()).searchParams.get('path') ?? '';
    asked.push(file.split('/').pop() ?? file);
    if (file.endsWith('/clip.webm')) return fulfillMedia(route, CLIP, 'video/webm');
    // The long clip's whole rendition, with sound; the 8-second clip, which has none, is its teaser.
    if (file.endsWith('/long.feed.webm')) return fulfillMedia(route, LONG_CLIP, 'video/webm');
    if (file.endsWith('/long.teaser.webm')) return fulfillMedia(route, CLIP, 'video/webm');
    if (file.endsWith('/poster.png')) return route.fulfill({ status: 200, contentType: 'image/png', body: PIXEL });
    return route.fulfill({ status: 404, json: { error: 'Media not found' } });
  });
  return asked;
}

function cardTitled(page: Page, title: string) {
  return page.locator('article').filter({ has: page.getByRole('heading', { name: title }) });
}

function card(page: Page, index: number) {
  return cardTitled(page, POSTS[index].title);
}

/** The card's own player: the seek bar's picture is a second <video> in the card while it shows. */
function playerTitled(page: Page, title: string) {
  return cardTitled(page, title).locator(`video[aria-label="${title}"]`);
}

function player(page: Page, index: number) {
  return playerTitled(page, POSTS[index].title);
}

/** The file a player streams, by name. */
function streamedFile(video: Locator) {
  return video.evaluate((element: HTMLVideoElement) => (
    new URL(element.currentSrc).searchParams.get('path')?.split('/').pop() ?? ''
  ));
}

function isPlaying(video: Locator) {
  return video.evaluate((element: HTMLVideoElement) => !element.paused && element.readyState >= 2);
}

function currentTime(video: Locator) {
  return video.evaluate((element: HTMLVideoElement) => element.currentTime);
}

/** Puts a card's clip in the middle of the window, where it is the one most in view. */
async function centre(page: Page, index: number) {
  await centreVideo(card(page, index).locator('video').first());
}

async function centreVideo(video: Locator) {
  await video.evaluate((element) => element.scrollIntoView({ block: 'center' }));
}

/**
 * Puts the pointer over a card's clip without Playwright's hit check: the card's
 * full-frame open button lies over the <video>, as it should.
 */
async function pointAt(page: Page, index: number, x = 0.5, y = 0.4) {
  await pointAtVideo(page, player(page, index), x, y);
}

async function pointAtVideo(page: Page, video: Locator, x = 0.5, y = 0.4) {
  const box = await video.boundingBox();
  if (!box) throw new Error('the clip has no box');
  await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
}

/** Leaves the pointer over the sidebar's empty space: nothing in the feed is hovered. */
async function pointerAway(page: Page) {
  await page.mouse.move(4, 880);
}

/** Scrolls the page, at once, until the bottom of a card's clip sits `top` pixels below the top of the window. */
async function scrollClipBottomTo(page: Page, index: number, top: number) {
  await player(page, index).evaluate((element, wanted) => {
    const frame = element.closest('[data-showcase-media-viewport]') ?? element;
    let scroller = frame.parentElement;
    while (scroller && !(/(auto|scroll)/.test(getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) {
      scroller = scroller.parentElement;
    }
    (scroller ?? window).scrollBy({ top: frame.getBoundingClientRect().bottom - wanted, behavior: 'instant' });
  }, top);
}

/**
 * Lets the spec send the tab to the background and back, as post-views.spec.ts does: the page
 * reads its visibility from a value the spec sets, and hears it change.
 */
async function controlPageVisibility(page: Page) {
  await page.addInitScript(() => {
    const state = window as unknown as { __e2ePageVisibility: string };
    state.__e2ePageVisibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state.__e2ePageVisibility });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => state.__e2ePageVisibility === 'hidden' });
  });
}

async function setPageVisibility(page: Page, visibility: 'visible' | 'hidden') {
  await page.evaluate((next) => {
    (window as unknown as { __e2ePageVisibility: string }).__e2ePageVisibility = next;
    document.dispatchEvent(new Event('visibilitychange'));
  }, visibility);
}

/**
 * Whether a clip starts at any moment in the next `ms` milliseconds. A read taken once, right
 * away, cannot see a start the coordinator's hand-back makes 300 ms later (review of #1094).
 */
function startsWithin(video: Locator, ms: number) {
  return video.evaluate((element: HTMLVideoElement, wait) => new Promise<boolean>((resolve) => {
    if (!element.paused) {
      resolve(true);
      return;
    }
    const started = () => {
      clearTimeout(timer);
      resolve(true);
    };
    const timer = setTimeout(() => {
      element.removeEventListener('play', started);
      resolve(false);
    }, wait);
    element.addEventListener('play', started, { once: true });
  }), ms);
}

/** The height of a card's media row: the frame the feed measures to pick the clip most in view. */
function measuredFrameHeight(page: Page, index: number) {
  return player(page, index).evaluate((element) => element.closest('[data-feed-card-inert]')?.getBoundingClientRect().height ?? -1);
}

test('the clip most in view plays by itself, one at a time, and comes back where it stopped', async ({ page }) => {
  test.slow();
  await answerHome(page);
  await page.goto('/');
  await expect(card(page, 0)).toBeVisible(SLOW_PAGE);
  await pointerAway(page);

  // No pointer over the feed: the first clip, the one most in view, plays by itself, muted.
  await centre(page, 0);
  await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);
  expect(await player(page, 0).evaluate((element: HTMLVideoElement) => element.muted)).toBe(true);
  expect(await isPlaying(player(page, 1))).toBe(false);

  // Let it run a little, then bring the second clip to the middle: it takes over.
  await expect.poll(() => currentTime(player(page, 0))).toBeGreaterThan(1.2);
  await centre(page, 1);
  await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);
  await expect.poll(() => isPlaying(player(page, 0))).toBe(false);
  const stoppedAt = await currentTime(player(page, 0));

  // Back to the first: it carries on from where it stopped, not from the start.
  await centre(page, 0);
  await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);
  await expect.poll(() => isPlaying(player(page, 1))).toBe(false);
  const resumedAt = await currentTime(player(page, 0));
  expect(resumedAt).toBeGreaterThanOrEqual(Math.max(0, stoppedAt - 0.3));
});

// Review of #1084 (2026-12-15): leaving the tab paused every clip, and nothing played the feed's
// clip again on return, so it stayed paused until the viewer scrolled or pressed play.
test('the clip that played when the tab was left plays again when the viewer comes back', async ({ page }) => {
  test.slow();
  await controlPageVisibility(page);
  await answerHome(page);
  await page.goto('/');
  await expect(card(page, 0)).toBeVisible(SLOW_PAGE);
  await pointerAway(page);
  await centre(page, 0);
  await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);

  // Another tab in front: the clip pauses.
  await setPageVisibility(page, 'hidden');
  await expect.poll(() => isPlaying(player(page, 0))).toBe(false);
  const leftAt = await currentTime(player(page, 0));

  // Back: it plays again by itself, from where it stopped.
  await setPageVisibility(page, 'visible');
  await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);
  expect(await currentTime(player(page, 0))).toBeGreaterThanOrEqual(Math.max(0, leftAt - 0.3));
});

test('the pointer over a clip shows its player bar, and the seek bar a picture of the clip', async ({ page }) => {
  test.slow();
  await answerHome(page);
  await page.goto('/');
  await expect(card(page, 0)).toBeVisible(SLOW_PAGE);
  await centre(page, 0);
  await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);

  const first = card(page, 0);
  await pointAt(page, 0);
  const pause = first.getByRole('button', { name: 'Pause', exact: true });
  const seek = first.getByRole('slider', { name: 'Seek' });
  await expect(pause).toBeVisible();
  await expect(seek).toBeVisible();
  await expect(first.getByRole('button', { name: 'Full screen' })).toBeVisible();
  await expect(first.getByRole('button', { name: 'Unmute' })).toBeVisible();
  await expect(first.getByText(/^\d:\d\d \/ 0:08$/)).toBeVisible();

  // Over the middle of the seek bar: a picture of the clip at 0:04, with its time.
  const track = await seek.boundingBox();
  if (!track) throw new Error('the seek bar has no box');
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
  await expect(first.getByText('0:04', { exact: true })).toBeVisible();
  const picture = first.locator(`video:not([aria-label="${POSTS[0].title}"])`);
  await expect(picture).toHaveCount(1);
  await expect.poll(() => picture.evaluate((element: HTMLVideoElement) => element.currentTime))
    .toBeCloseTo(CLIP_SECONDS / 2, 0);

  // Off the seek bar, the picture goes; the visible player never moved for it.
  await pointAt(page, 0, 0.5, 0.3);
  await expect(picture).toHaveCount(0);
  expect(await isPlaying(player(page, 0))).toBe(true);

  // Sound on: the button says so and the lightbox stays shut.
  await first.getByRole('button', { name: 'Unmute' }).click();
  await expect(first.getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
  // The click left the button focused, but not as keyboard focus, which alone keeps it on a card that stops.
  expect(await page.evaluate(() => {
    const focused = document.activeElement;
    return focused?.getAttribute('aria-label') === 'Mute' ? focused.matches(':focus-visible') : 'not focused';
  })).toBe(false);
  expect(await player(page, 0).evaluate((element: HTMLVideoElement) => element.muted)).toBe(false);
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Pause from the bar, then seek from the keyboard: five seconds on, then back to the start.
  await pause.click();
  await expect(first.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(await isPlaying(player(page, 0))).toBe(false);
  await seek.focus();
  await page.keyboard.press('Home');
  await expect.poll(() => currentTime(player(page, 0))).toBeLessThan(0.1);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => currentTime(player(page, 0))).toBeCloseTo(5, 0);
  await expect(seek).toHaveAttribute('aria-valuetext', /^0:05 of 0:08$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// Re-check of #1088 (2026-12-15): while the tab was hidden the hand-back emptied its queue, so the
// clip the feed had waiting behind the viewer's own lost its place, and stayed paused once the
// viewer came back and paused theirs.
test('a clip waiting behind the one the viewer plays keeps its place over a tab switch', async ({ page }) => {
  test.slow();
  await controlPageVisibility(page);
  await answerHome(page);
  await page.goto('/');
  await expect(card(page, 2)).toBeAttached(SLOW_PAGE);
  // The first clip mostly above the window with its bar still in it, the second wholly in view: the feed plays the second.
  await scrollClipBottomTo(page, 0, 140);
  await pointerAway(page);
  await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);

  // The viewer plays the first clip from its bar: the second waits behind it.
  const first = card(page, 0);
  await pointAt(page, 0, 0.5, 0.85);
  await first.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => isPlaying(player(page, 0))).toBe(true);
  await expect.poll(() => isPlaying(player(page, 1))).toBe(false);

  // Another tab in front for longer than the hand-back's delay, then back: the viewer's clip plays again.
  await setPageVisibility(page, 'hidden');
  await expect.poll(() => isPlaying(player(page, 0))).toBe(false);
  await page.waitForTimeout(1_000);
  await setPageVisibility(page, 'visible');
  await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);
  // ...and the clip that waits stays paused for longer than the hand-back's delay.
  expect(await startsWithin(player(page, 1), 1_000)).toBe(false);

  // The viewer pauses theirs: the clip that waited plays again.
  await pointAt(page, 0, 0.5, 0.85);
  await first.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => isPlaying(player(page, 0))).toBe(false);
  await pointerAway(page);
  await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);
});

// Review of #1094 (2026-12-15): the hand-back that came due while the tab was hidden kept its
// queue but never ran again, so with nothing playing as the viewer came back (they had paused
// their clip just before leaving, or in picture-in-picture) the clip that waited stayed paused.
test('a clip waiting behind the viewer’s plays on their return when they paused theirs just before leaving', async ({ page }) => {
  test.slow();
  await controlPageVisibility(page);
  await answerHome(page);
  await page.goto('/');
  await expect(card(page, 2)).toBeAttached(SLOW_PAGE);
  await scrollClipBottomTo(page, 0, 140);
  await pointerAway(page);
  await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);

  const first = card(page, 0);
  await pointAt(page, 0, 0.5, 0.85);
  await first.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => isPlaying(player(page, 0))).toBe(true);
  await expect.poll(() => isPlaying(player(page, 1))).toBe(false);

  // The viewer pauses theirs and another tab comes in front, in one task, so the hand-back's
  // delay is sure to run out while the page is hidden.
  await pointAt(page, 0, 0.5, 0.85);
  const pause = first.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();
  await pause.evaluate((button: HTMLButtonElement) => {
    button.click();
    (window as unknown as { __e2ePageVisibility: string }).__e2ePageVisibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await pointerAway(page);
  await expect.poll(() => isPlaying(player(page, 0))).toBe(false);
  expect(await startsWithin(player(page, 1), 1_000)).toBe(false);

  // Back, with nothing playing: the clip that waited plays.
  await setPageVisibility(page, 'visible');
  await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);
  expect(await isPlaying(player(page, 0))).toBe(false);
});

test('a clip the viewer plays full screen keeps playing, and the feed under it stays as it was', async ({ page }) => {
  test.slow();
  await answerHome(page);
  await page.goto('/');
  await expect(card(page, 2)).toBeAttached(SLOW_PAGE);
  // The first clip mostly above the window with its bar still in it, the second wholly in view: the feed plays the second.
  await scrollClipBottomTo(page, 0, 140);
  await pointerAway(page);
  await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);
  expect(await isPlaying(player(page, 0))).toBe(false);

  // The viewer plays the first clip from its bar, then shows it full screen.
  const first = card(page, 0);
  await pointAt(page, 0, 0.5, 0.85);
  await first.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => isPlaying(player(page, 0))).toBe(true);
  expect(await isPlaying(player(page, 1))).toBe(false);
  const heightBefore = await measuredFrameHeight(page, 0);
  expect(heightBefore).toBeGreaterThan(100);
  await first.getByRole('button', { name: 'Full screen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);

  // The clip leaves the page for the screen, and its place in the page stays: the feed under it is
  // measured as it was, so nothing there starts and stops the clip being watched.
  expect(await measuredFrameHeight(page, 0)).toBeCloseTo(heightBefore, 0);
  await page.waitForTimeout(2_000);
  expect(await isPlaying(player(page, 0))).toBe(true);
  expect(await isPlaying(player(page, 1))).toBe(false);
  expect(await isPlaying(player(page, 2))).toBe(false);

  // Back from full screen, the viewer's clip plays on.
  await page.evaluate(() => document.exitFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  await page.waitForTimeout(2_000);
  expect(await isPlaying(player(page, 0))).toBe(true);
  expect(await isPlaying(player(page, 1))).toBe(false);
  expect(await isPlaying(player(page, 2))).toBe(false);
});

// Below 768px the top bar's menu opens the navigation as a modal drawer; from 768px the sidebar
// takes its place and the drawer's layer is hidden (`min-[768px]:hidden`). A drawer left open as
// the window widened kept `aria-modal`, so every clip on the page counted as under a dialog
// (#1097) and the one waiting behind the viewer's never got the page back.
test.describe('after the navigation drawer was open as the window widened past 768px', () => {
  test.use({ viewport: { width: 700, height: 900 } });

  test('the drawer is gone, and the clip waiting behind the viewer’s plays again once they pause theirs', async ({ page }) => {
    test.slow();
    await answerHome(page);
    await page.goto('/');
    await expect(card(page, 2)).toBeAttached(SLOW_PAGE);

    await page.getByRole('button', { name: /^Open navigation/ }).click();
    await expect(page.getByRole('dialog', { name: 'Navigation' })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    // What the open drawer held on the page goes with it: the hidden layer's dialog, the page
    // hidden from screen readers (and from this spec's role queries) and the scroll lock.
    await expect(page.locator('[role="dialog"][aria-label="Navigation"]')).toHaveCount(0);
    await expect(page.locator('.app-shell-main')).not.toHaveAttribute('aria-hidden', 'true');
    expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden');
    // The menu button the drawer hands focus back to is hidden here: the content takes it.
    await expect(page.locator('#main-content')).toBeFocused();

    await scrollClipBottomTo(page, 0, 140);
    await pointerAway(page);
    await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);

    const first = card(page, 0);
    await pointAt(page, 0, 0.5, 0.85);
    await first.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => isPlaying(player(page, 0))).toBe(true);
    await expect.poll(() => isPlaying(player(page, 1))).toBe(false);

    await pointAt(page, 0, 0.5, 0.85);
    await first.getByRole('button', { name: 'Pause', exact: true }).click();
    await expect.poll(() => isPlaying(player(page, 0))).toBe(false);
    await pointerAway(page);
    await expect.poll(() => isPlaying(player(page, 1)), SLOW_PAGE).toBe(true);
  });
});

// Owner, 2026-12-15: Home plays one clip at a time, so a clip longer than 30 seconds plays in full
// there, not the 8-second silent teaser the server cut from its head. The feed answer here carries
// what the server's own policy streams (`resolvePostVideoFeedStreamUrl`).
test.describe('a clip longer than its teaser', () => {
  const longCard = (page: Page) => cardTitled(page, LONG_POST.title);
  const longPlayer = (page: Page) => playerTitled(page, LONG_POST.title);

  test('plays whole, with its seek bar, its time and its sound', async ({ page }) => {
    test.slow();
    const asked = await answerHome(page, [longClipItem('ready'), ...POSTS.map(feedItem)]);
    await page.goto('/');
    await expect(longCard(page)).toBeVisible(SLOW_PAGE);
    await pointerAway(page);
    await centreVideo(longPlayer(page));
    await expect.poll(() => isPlaying(longPlayer(page)), SLOW_PAGE).toBe(true);
    expect(await streamedFile(longPlayer(page))).toBe('long.feed.webm');

    const longOne = longCard(page);
    await pointAtVideo(page, longPlayer(page));
    const seek = longOne.getByRole('slider', { name: 'Seek' });
    await expect(seek).toBeVisible();
    await expect(seek).toHaveAttribute('aria-valuemax', String(LONG_CLIP_SECONDS));
    await expect(longOne.getByText(/^\d:\d\d \/ 0:36$/)).toBeVisible();

    // Its sound, which a teaser has none of, comes on with the button.
    await longOne.getByRole('button', { name: 'Unmute' }).click();
    await expect(longOne.getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
    expect(await longPlayer(page).evaluate((element: HTMLVideoElement) => element.muted)).toBe(false);

    // And it goes on past the eight seconds a teaser holds: three steps of five from the start.
    await seek.focus();
    await page.keyboard.press('Home');
    for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowRight');
    await expect.poll(() => currentTime(longPlayer(page))).toBeGreaterThan(CLIP_SECONDS + 4);
    expect(asked).not.toContain('long.teaser.webm');
    expect(asked).not.toContain('long.webm');
  });

  // Owner, 2026-12-15: under Save-Data nothing starts by itself, and a press, the viewer's own
  // choice to spend the data, plays the whole clip.
  test('waits for a press under Save-Data, then plays whole, with its seek bar and its sound', async ({ page }) => {
    test.slow();
    // Save-Data as Chrome reports it (`navigator.connection.saveData`), switched on.
    await page.addInitScript(() => {
      const connection = Object.assign(new EventTarget(), { saveData: true });
      Object.defineProperty(Navigator.prototype, 'connection', { configurable: true, get: () => connection });
    });
    const asked = await answerHome(page, [longClipItem('ready'), ...POSTS.map(feedItem)]);
    await page.goto('/');
    await expect(longCard(page)).toBeVisible(SLOW_PAGE);
    await pointerAway(page);
    await centreVideo(longPlayer(page));

    // Save-Data starts nothing by itself (the bar offers Play) and fetches none of the clip.
    const longOne = longCard(page);
    await pointAtVideo(page, longPlayer(page));
    expect(await isPlaying(longPlayer(page))).toBe(false);
    expect(asked).not.toContain('long.feed.webm');

    // A press plays the whole clip, as without Save-Data.
    await longOne.getByRole('button', { name: 'Play', exact: true }).click();
    await expect.poll(() => isPlaying(longPlayer(page)), SLOW_PAGE).toBe(true);
    expect(await streamedFile(longPlayer(page))).toBe('long.feed.webm');
    await expect(longOne.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await expect(longOne.getByRole('slider', { name: 'Seek' })).toHaveAttribute('aria-valuemax', String(LONG_CLIP_SECONDS));
    await expect(longOne.getByRole('button', { name: 'Unmute' })).toBeVisible();
    expect(asked).not.toContain('long.teaser.webm');
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('the clip in view still plays by itself; the sound button shows, the bar does not', async ({ page }) => {
    test.slow();
    await answerHome(page);
    await page.goto('/');
    await expect(card(page, 0)).toBeVisible(SLOW_PAGE);
    await centre(page, 0);
    await expect.poll(() => isPlaying(player(page, 0)), SLOW_PAGE).toBe(true);
    await expect(card(page, 0).getByRole('button', { name: 'Unmute' })).toBeVisible();
    await expect(card(page, 0).getByRole('slider', { name: 'Seek' })).toBeHidden();
  });
});
