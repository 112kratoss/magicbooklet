import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CreationMediaFrame from '@/app/creations/CreationMediaFrame';

// The route signs an address for ten minutes and the browser keeps that address, not the route's.
// tests/e2e/studio-card-expired-address.spec.ts holds what a real browser does with one that ran out.
const PLAYBACK_COPY = '/api/media?bucket=generated_videos&path=user%2Fclip.feed.mp4';
const ORIGINAL = '/api/media?bucket=generated_videos&path=user%2Fclip.mp4';
const POSTER = 'https://cdn.example.com/poster.jpg';

const mediaRoute = vi.fn<typeof fetch>();
const play = vi.fn(async () => undefined);
// Chrome drops `preload="none"` for a clip `load()` is called on, and downloads it at once.
const load = vi.fn();

/** The route has the file: a redirect a page may not look into. */
const readable = () => ({ type: 'opaqueredirect', ok: false, status: 0, body: null }) as unknown as Response;
const answered = (status: number) => new Response(JSON.stringify({ error: 'Failed to load media' }), { status });

beforeEach(() => {
  mediaRoute.mockReset().mockImplementation(async () => readable());
  play.mockClear();
  load.mockClear();
  vi.stubGlobal('fetch', mediaRoute);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(load);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function frame(overrides: Partial<Parameters<typeof CreationMediaFrame>[0]> = {}) {
  return (
    <CreationMediaFrame
      id="gen-1"
      mediaKind="video"
      src={PLAYBACK_COPY}
      retrySrc={ORIGINAL}
      posterSrc={POSTER}
      alt="Video generation"
      onOpen={() => undefined}
      onRestore={() => undefined}
      {...overrides}
    />
  );
}

const video = (container: HTMLElement) => container.querySelector('video') as HTMLVideoElement;
/** Counts the times the card starts its element over, which setting `src` does, to the same address too. */
function watchStartsOver(container: HTMLElement) {
  const setAttribute = vi.spyOn(video(container), 'setAttribute');
  return () => setAttribute.mock.calls.filter(([name, value]) => (
    name === 'src' && value === video(container).getAttribute('src')
  )).length;
}
const restore = () => screen.queryByRole('button', { name: 'Restore preview' });
const unavailable = () => screen.queryByText('Preview unavailable');

/** The element fails, and whatever the card asks about it is answered. */
async function fail(element: HTMLElement) {
  await act(async () => { fireEvent.error(element); });
}

describe('a creation card whose clip has a poster', () => {
  it('asks for no bytes of the clip until the pointer is on it', () => {
    const { container, rerender } = render(frame());
    rerender(frame());

    expect(video(container)).toHaveAttribute('preload', 'none');
    expect(video(container)).toHaveAttribute('poster', POSTER);
    expect(play).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(mediaRoute).not.toHaveBeenCalled();
  });

  it('lets go of the signed address when the pointer leaves, so the next visit asks for a new one', () => {
    const { container } = render(frame());
    const startsOver = watchStartsOver(container);

    for (let visit = 1; visit <= 3; visit += 1) {
      fireEvent.mouseEnter(video(container));
      expect(play).toHaveBeenCalledTimes(visit);
      expect(startsOver()).toBe(visit - 1);
      fireEvent.mouseLeave(video(container));
      expect(startsOver()).toBe(visit);
    }
    expect(load).not.toHaveBeenCalled();
  });

  it('goes back to its poster each time a clip the server still has fails, and never offers Restore', async () => {
    const { container } = render(frame());
    const startsOver = watchStartsOver(container);

    for (let visit = 1; visit <= 5; visit += 1) {
      fireEvent.mouseEnter(video(container));
      await fail(video(container));

      expect(unavailable()).toBeNull();
      expect(restore()).toBeNull();
      expect(video(container)).toHaveAttribute('poster', POSTER);
    }
    // The first failure moved the card to the original, and each one started the element over.
    expect(video(container)).toHaveAttribute('src', ORIGINAL);
    expect(startsOver()).toBe(5);
    expect(load).not.toHaveBeenCalled();
  });

  it('says the preview is unavailable, and offers Restore, once the server says the file is gone', async () => {
    mediaRoute.mockImplementation(async () => answered(404));
    const { container } = render(frame());

    await fail(video(container));
    expect(unavailable()).toBeNull();
    await fail(video(container));

    expect(unavailable()).toBeInTheDocument();
    expect(restore()).toBeInTheDocument();
    expect(mediaRoute).toHaveBeenCalledTimes(1);
    expect(mediaRoute.mock.calls[0]?.[0]).toBe(ORIGINAL);
  });

  it.each([
    ['a refused session', async () => answered(401)],
    ['the signing limit', async () => answered(429)],
    ['a server error', async () => answered(500)],
    ['no connection', async () => { throw new TypeError('Failed to fetch'); }],
  ])('keeps its poster on %s, which says nothing of the file', async (_name, answer) => {
    mediaRoute.mockImplementation(answer);
    const { container } = render(frame());

    await fail(video(container));
    await fail(video(container));

    expect(mediaRoute).toHaveBeenCalledTimes(1);
    expect(unavailable()).toBeNull();
    expect(restore()).toBeNull();
  });

  it('drops a late answer about a clip that plays again by then', async () => {
    let answer: (response: Response) => void = () => undefined;
    mediaRoute.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { container } = render(frame());
    await fail(video(container));
    await fail(video(container));

    // The pointer comes back while the question is open, and the clip loads.
    fireEvent.mouseEnter(video(container));
    fireEvent.loadedMetadata(video(container));
    await act(async () => { answer(answered(404)); });

    expect(unavailable()).toBeNull();
    expect(restore()).toBeNull();
  });

  it('keeps the answer about a clip that failed again while the question was open', async () => {
    let answer: (response: Response) => void = () => undefined;
    mediaRoute.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { container } = render(frame());
    await fail(video(container));
    await fail(video(container));

    fireEvent.mouseEnter(video(container));
    await fail(video(container));
    await act(async () => { answer(answered(404)); });

    expect(restore()).toBeInTheDocument();
  });

  it('offers Restore for a file only its provider had, which the media route cannot be asked about', async () => {
    const { container } = render(frame({ src: 'https://provider.example.com/clip.mp4', retrySrc: null }));

    await fail(video(container));

    expect(restore()).toBeInTheDocument();
    expect(mediaRoute).not.toHaveBeenCalled();
  });
});

describe('a creation card whose clip has no poster yet', () => {
  it('keeps the frame it shows when the pointer leaves, and loads a failed clip again on the next visit', async () => {
    const { container } = render(frame({ posterSrc: null, src: ORIGINAL, retrySrc: null }));
    const startsOver = watchStartsOver(container);
    fireEvent.loadedMetadata(video(container));

    fireEvent.mouseEnter(video(container));
    fireEvent.mouseLeave(video(container));
    expect(startsOver()).toBe(0);

    Object.defineProperty(video(container), 'error', { configurable: true, value: { code: 2 } });
    await fail(video(container));
    expect(unavailable()).toBeNull();
    expect(startsOver()).toBe(0);

    fireEvent.mouseEnter(video(container));
    expect(startsOver()).toBe(1);
    expect(play).toHaveBeenCalledTimes(2);
  });
});

describe('a creation card whose clip has no poster and never loaded', () => {
  it.each([
    ['gone', 404, true],
    ['there, or nobody can tell', 503, false],
  ])('stops loading and offers Restore only when the file is gone (%s)', async (_name, status, offersRestore) => {
    mediaRoute.mockImplementation(async () => answered(status));
    const { container } = render(frame({ posterSrc: null }));

    await fail(video(container));
    expect(screen.getByLabelText('Loading media')).toBeInTheDocument();
    await fail(video(container));

    expect(screen.queryByLabelText('Loading media')).toBeNull();
    expect(unavailable()).toBeInTheDocument();
    expect(Boolean(restore())).toBe(offersRestore);
  });
});

describe('a creation card with a picture', () => {
  const EXPIRED = 'https://project.supabase.co/storage/v1/object/sign/generated_images/user/a.jpg?token=old';
  const ROUTE = '/api/media?bucket=generated_images&path=user%2Fa.jpg';
  const picture = () => render(frame({ mediaKind: 'image', src: EXPIRED, retrySrc: ROUTE, alt: 'Generated image' }));

  it('draws the picture through the media route when its address ran out', async () => {
    picture();
    await fail(screen.getByAltText('Generated image'));

    expect(screen.getByAltText('Generated image')).toHaveAttribute('src', ROUTE);
    fireEvent.load(screen.getByAltText('Generated image'));
    expect(screen.queryByLabelText('Loading media')).toBeNull();
    expect(unavailable()).toBeNull();
    expect(mediaRoute).not.toHaveBeenCalled();
  });

  it('offers Restore only when the server says the picture is gone', async () => {
    mediaRoute.mockImplementation(async () => answered(404));
    picture();
    await fail(screen.getByAltText('Generated image'));
    await fail(screen.getByAltText('Generated image'));

    await waitFor(() => expect(restore()).toBeInTheDocument());
  });

  it('says so without offering Restore when the picture cannot be loaded for another reason', async () => {
    mediaRoute.mockImplementation(async () => answered(429));
    picture();
    await fail(screen.getByAltText('Generated image'));
    await fail(screen.getByAltText('Generated image'));

    expect(unavailable()).toBeInTheDocument();
    expect(restore()).toBeNull();
    expect(screen.queryByLabelText('Loading media')).toBeNull();
  });
});
