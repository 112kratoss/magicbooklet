import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import InlineMediaVideo from '@/components/InlineMediaVideo';
import { StudioMediaPreviewModal } from '@/components/StudioMediaPreviewModal';
import { INLINE_MEDIA_HAND_BACK_DELAY_MS, useInlineMediaPlayback } from '@/components/useInlineMediaPlayback';
let observers: Array<{ callback: IntersectionObserverCallback; disconnect: ReturnType<typeof vi.fn> }>;
beforeEach(() => {
  observers = [];
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) { Object.defineProperty(this, 'paused', { configurable: true, value: true }); });
  vi.spyOn(HTMLVideoElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 210, left: 0, right: 300, width: 300, height: 200 } as DOMRect);
  vi.stubGlobal('IntersectionObserver', class {
    disconnect = vi.fn();
    observe = vi.fn();
    constructor(callback: IntersectionObserverCallback) { observers.push({ callback, disconnect: this.disconnect }); }
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function start(video: HTMLVideoElement) {
  Object.defineProperty(video, 'paused', { configurable: true, value: false });
  fireEvent.play(video);
}
/** A pause that reaches the page as a browser's does: the element pauses, then says so. */
function stop(video: HTMLVideoElement) {
  video.pause();
  fireEvent.pause(video);
}
/** `play()` as a browser answers it: the element starts and says so. */
function answerPlay() {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  return vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
}
function waitOutHandBack() {
  act(() => { vi.advanceTimersByTime(INLINE_MEDIA_HAND_BACK_DELAY_MS); });
}
/** Lets the page's MutationObserver callbacks run, as a browser does once the task that changed the page ends. */
async function flushMutations() {
  await act(async () => {
    for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
  });
}
/** A preview of the Home shelf's kind: it plays by itself, and gives way (`ambient`). */
function AmbientPreview({ src }: { src: string }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const attach = useInlineMediaPlayback(ref, { ambient: true });
  return <video ref={attach} src={src} autoPlay muted />;
}
it('plays an autoplaying preview again once the one whose start paused it stops, while it is still in view', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/shelf.mp4" autoPlay /></>);
  const [feed, shelf] = [...container.querySelectorAll('video')];
  start(feed); start(shelf);
  expect(feed.paused).toBe(true);
  stop(shelf);
  expect(play).not.toHaveBeenCalled();
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
  expect(shelf.paused).toBe(true);
});
it('hands back when the playing preview goes, unless the next one starts within the delay', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (shelfSrc: string | null) => (
    <><InlineMediaVideo src="/feed.mp4" autoPlay />{shelfSrc ? <InlineMediaVideo key={shelfSrc} src={shelfSrc} autoPlay /> : null}</>
  );
  const { container, rerender } = render(page('/a.mp4'));
  const feed = container.querySelector('video')!;
  start(feed); start(container.querySelectorAll('video')[1]);
  // A carousel swaps card a's clip for card b's: b starts a moment later, and the first preview waits on.
  rerender(page('/b.mp4'));
  start(container.querySelectorAll('video')[1]);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(feed.paused).toBe(true);
  // The carousel scrolls away and its clip goes: the first preview plays again.
  rerender(page(null));
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
});
it('hands back when the playing preview is paused and goes before its pause event is dispatched', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (withShelf: boolean) => (
    <><InlineMediaVideo src="/feed.mp4" autoPlay />{withShelf ? <InlineMediaVideo src="/shelf.mp4" autoPlay /> : null}</>
  );
  const { container, rerender } = render(page(true));
  const [feed, shelf] = [...container.querySelectorAll('video')];
  start(feed); start(shelf);
  // The shelf scrolls away: its clip is paused as it leaves the view, and the
  // shelf drops it in the same moment, before the browser says it paused.
  shelf.pause();
  rerender(page(false));
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
});
// Live on magicbooklet.com (2026-12-14, a window 2,000 px tall): with the shelf and the feed's
// first clip both on screen, each step of the shelf (every 4 s) started a clip that paused the
// feed's, and the 300 ms hand-back gave the feed's clip back for a moment before the next shelf clip
// started (pause:shelf 8.16 s, play:feed 8.47 s, pause:feed 8.78 s). Owner: the feed's clip keeps
// playing; the shelf's clips wait.
it('keeps a feed clip at least half on screen playing: a shelf clip that starts waits behind it, step after step', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (shelfSrc: string) => (
    <><InlineMediaVideo src="/feed.mp4" autoPlay /><AmbientPreview key={shelfSrc} src={shelfSrc} /></>
  );
  const { container, rerender } = render(page('/a.mp4'));
  const feed = container.querySelector('video')!;
  const shelf = () => container.querySelectorAll('video')[1];
  start(feed);
  start(shelf());
  expect(feed.paused).toBe(false);
  expect(shelf().paused).toBe(true);
  // The shelf steps on to card b: card a's clip goes, b's starts a moment later and waits too.
  rerender(page('/b.mp4'));
  waitOutHandBack();
  start(shelf());
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(feed.paused).toBe(false);
  expect(shelf().paused).toBe(true);
});
it('plays the shelf clip that waited once the feed clip stops', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><AmbientPreview src="/shelf.mp4" /></>);
  const [feed, shelf] = [...container.querySelectorAll('video')];
  start(feed); start(shelf);
  stop(feed);
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(shelf.paused).toBe(false);
});
// Review of #1084: the feed's carousel plays its clip from 45 % in view, and the shelf first waited only
// behind a clip at least half on screen, so between 45 % and 50 % the stutter went on.
it('keeps a feed clip playing however little of it is on screen: the shelf waits behind any clip that plays', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><AmbientPreview src="/shelf.mp4" /></>);
  const [feed, shelf] = [...container.querySelectorAll('video')];
  // 94 of its 200 px rows above the fold, 47 %: jsdom's window is 768 px tall.
  vi.spyOn(feed, 'getBoundingClientRect').mockReturnValue({ top: 674, bottom: 874, left: 0, right: 300, width: 300, height: 200 } as DOMRect);
  start(feed); start(shelf);
  expect(feed.paused).toBe(false);
  expect(shelf.paused).toBe(true);
});
// Review of #1084: two clips started in one go both have their play events dispatched after both
// started, so the second's came after the first's had paused it, and then paused the first.
it('lets the first of two clips started together go on playing: the second’s late play event changes nothing', () => {
  vi.useFakeTimers();
  answerPlay();
  const { container } = render(<><InlineMediaVideo src="/first.mp4" autoPlay /><InlineMediaVideo src="/second.mp4" autoPlay /></>);
  const [first, second] = [...container.querySelectorAll('video')];
  Object.defineProperty(first, 'paused', { configurable: true, value: false });
  Object.defineProperty(second, 'paused', { configurable: true, value: false });
  fireEvent.play(first);
  fireEvent.play(second);
  waitOutHandBack();
  expect(first.paused).toBe(false);
  expect(second.paused).toBe(true);
});
// Re-check of #1084: the hand-back gave the page to the clip queued last, so a shelf clip that
// queued behind a clip the viewer played got it before the feed's clip, which had queued first.
it('hands the page back to the feed clip before a shelf clip waiting with it', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/viewer.mp4" /><AmbientPreview src="/shelf.mp4" /></>);
  const [feed, viewer, shelf] = [...container.querySelectorAll('video')];
  start(feed);
  // The viewer plays another clip, and the feed's waits; a shelf step starts a clip, which waits too.
  start(viewer); start(shelf);
  expect(feed.paused).toBe(true);
  expect(shelf.paused).toBe(true);
  // The viewer pauses theirs: the feed's clip plays again, and the shelf's goes on waiting.
  stop(viewer);
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
  expect(shelf.paused).toBe(true);
});
// Last look at #1084: a shelf step inside the hand-back's delay took the page from the feed's clip
// waiting for that hand-back, since nothing that is not ambient was playing in that moment.
it('lets a shelf step inside the hand-back delay wait behind the feed clip the hand-back is due to', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (shelfSrc: string) => (
    <><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/viewer.mp4" /><AmbientPreview key={shelfSrc} src={shelfSrc} /></>
  );
  const { container, rerender } = render(page('/a.mp4'));
  const [feed, viewer] = [...container.querySelectorAll('video')];
  const shelf = () => container.querySelectorAll('video')[2];
  start(feed);
  start(viewer); start(shelf());
  // The viewer pauses theirs: the feed's clip is due the page in 300 ms.
  stop(viewer);
  // Before then the shelf steps on: card a's clip goes and b's starts.
  act(() => { vi.advanceTimersByTime(INLINE_MEDIA_HAND_BACK_DELAY_MS / 2); });
  rerender(page('/b.mp4'));
  start(shelf());
  expect(shelf().paused).toBe(true);
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
  expect(shelf().paused).toBe(true);
});
// Review of #1088: the hand-back stopped at the clip it picked, so one the browser refused to start
// left the shelf's clip waiting behind it, with nothing playing.
it('passes the hand-back on to the next clip waiting when the browser refuses the one it picked', async () => {
  vi.useFakeTimers();
  answerPlay();
  const page = (shelfSrc: string) => (
    <><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/viewer.mp4" /><AmbientPreview key={shelfSrc} src={shelfSrc} /></>
  );
  const { container, rerender } = render(page('/a.mp4'));
  const [feed, viewer] = [...container.querySelectorAll('video')];
  const shelf = () => container.querySelectorAll('video')[2];
  start(feed);
  start(viewer); start(shelf());
  stop(viewer);
  act(() => { vi.advanceTimersByTime(INLINE_MEDIA_HAND_BACK_DELAY_MS / 2); });
  rerender(page('/b.mp4'));
  start(shelf());
  expect(shelf().paused).toBe(true);
  // This time the browser will not start the feed's clip.
  const refused = vi.fn(() => Promise.reject(new DOMException('Refused', 'NotAllowedError')));
  feed.play = refused;
  waitOutHandBack();
  expect(refused).toHaveBeenCalledOnce();
  await act(async () => { await vi.advanceTimersByTimeAsync(INLINE_MEDIA_HAND_BACK_DELAY_MS); });
  expect(feed.paused).toBe(true);
  expect(shelf().paused).toBe(false);
});
// Re-check of #1084: a shelf clip that started paused a clip the viewer had sent to picture-in-picture.
it('leaves a clip playing in picture-in-picture alone: a shelf clip that starts waits behind it', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" /><AmbientPreview src="/shelf.mp4" /></>);
  const [feed, shelf] = [...container.querySelectorAll('video')];
  start(feed);
  Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: feed });
  try {
    // Its element in the page scrolls away; picture-in-picture goes on playing it.
    observers[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    start(shelf);
    expect(feed.paused).toBe(false);
    expect(shelf.paused).toBe(true);
  } finally {
    Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: null });
  }
});
it('lets a shelf clip play while no clip that is not ambient plays on screen, and a feed clip that starts take the page', () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><AmbientPreview src="/shelf.mp4" /></>);
  const [feed, shelf] = [...container.querySelectorAll('video')];
  // The feed's clip is paused, as its carousel leaves it under 45 % in view.
  start(shelf);
  expect(shelf.paused).toBe(false);
  start(feed);
  expect(shelf.paused).toBe(true);
  expect(feed.paused).toBe(false);
});
// Re-check of #1088 (2026-12-15): the hand-back that came due while the tab was hidden emptied
// the queue, so a clip waiting behind the viewer's own lost its place, and stayed paused once the
// viewer, back on the tab, paused theirs.
it('keeps a waiting clip’s place over a tab switch: it plays once the viewer pauses their own clip', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/viewer.mp4" /></>);
  const [feed, viewer] = [...container.querySelectorAll('video')];
  start(feed); start(viewer);
  expect(feed.paused).toBe(true);
  // Another tab in front: the viewer's clip pauses, and its hand-back comes due while hidden.
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  fireEvent.pause(viewer);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  // Back: the viewer's clip plays again (its owner plays it, as Home's feed player does), and the
  // clip that waits keeps waiting behind it for longer than the hand-back's delay.
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  start(viewer);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(feed.paused).toBe(true);
  // The viewer pauses theirs: the clip that waited plays.
  stop(viewer);
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
});
// Review of #1094 (2026-12-15): the hand-back that came due while the tab was hidden kept its queue
// but never ran again, so with nothing playing as the viewer came back (they had paused their clip
// just before leaving, or in picture-in-picture) the clip that waited stayed paused.
it('runs a hand-back that came due while the tab was hidden once the viewer is back with nothing playing', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/viewer.mp4" /></>);
  const [feed, viewer] = [...container.querySelectorAll('video')];
  start(feed); start(viewer);
  expect(feed.paused).toBe(true);
  // The viewer pauses their clip, and inside the hand-back's delay another tab comes in front.
  stop(viewer);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  // Back with nothing playing: once the delay has passed, the clip that waited plays.
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  expect(play).not.toHaveBeenCalled();
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(feed.paused).toBe(false);
});
// Re-check of #1094's fix (2026-12-15): the hand-back as the viewer came back took the hook's own
// pause, as the tab went, for the viewer stopping their clip. Where nothing plays that clip again
// (every InlineMediaVideo: the details view on /creations, the creators' previews), the clip it had
// displaced started on return, with sound, behind the one the viewer was watching.
it('takes a tab switch for no stop: the clip the viewer watched keeps the page as they come back', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  // Shaped like the details view on /creations with an input video opened over the creation's clip,
  // the full-size layer it opens in left out: under that dialog the last step hands nothing back.
  const { container } = render(<><InlineMediaVideo src="/details.mp4" autoPlay loop /><InlineMediaVideo src="/expanded.mp4" autoPlay /></>);
  const [details, expanded] = [...container.querySelectorAll('video')];
  start(details); start(expanded);
  expect(details.paused).toBe(true);
  // Another tab in front: the hook pauses the clip the viewer watches.
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(expanded.paused).toBe(true);
  fireEvent.pause(expanded);
  waitOutHandBack();
  // Back on the tab: nothing here plays it again, and the clip it displaced keeps waiting.
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(details.paused).toBe(true);
  // The viewer plays theirs again and pauses it: the clip that waited plays then.
  start(expanded);
  stop(expanded);
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(details.paused).toBe(false);
});
it('hands nothing back for a tab switch shorter than the hand-back’s delay', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  const { container } = render(<><InlineMediaVideo src="/details.mp4" autoPlay loop /><InlineMediaVideo src="/expanded.mp4" autoPlay /></>);
  const [details, expanded] = [...container.querySelectorAll('video')];
  start(details); start(expanded);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  fireEvent.pause(expanded);
  act(() => { vi.advanceTimersByTime(INLINE_MEDIA_HAND_BACK_DELAY_MS / 3); });
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(details.paused).toBe(true);
});
// Re-check of #1094 (2026-12-15): a clip held over a tab switch kept its hold until it played
// again or went. Where nothing plays it again (a preset page's result over its muted demo), the
// clip waiting behind it stayed still once the held clip was scrolled away, or after the viewer
// had moved on to another clip.
it('ends a hold as its clip leaves the view: the clip that waited behind it plays', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  // Shaped like a preset page: its muted demo plays by itself, and the viewer plays the result.
  const { container } = render(<><InlineMediaVideo src="/demo.mp4" autoPlay muted loop /><InlineMediaVideo src="/result.mp4" /></>);
  const [demo, result] = [...container.querySelectorAll('video')];
  start(demo); start(result);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  fireEvent.pause(result);
  waitOutHandBack();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  // The viewer scrolls the result away: it gives up the page, as a clip playing there does.
  act(() => { observers[1].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver); });
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(demo.paused).toBe(false);
});
it('ends a hold once another clip takes the page: a later return hands back', () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  const { container } = render(<><InlineMediaVideo src="/demo.mp4" autoPlay muted loop /><InlineMediaVideo src="/result.mp4" /><InlineMediaVideo src="/other.mp4" /></>);
  const [demo, result, other] = [...container.querySelectorAll('video')];
  start(demo); start(result);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  fireEvent.pause(result);
  waitOutHandBack();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  // The viewer plays another clip and pauses it just before leaving again.
  start(other);
  stop(other);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  // Back with nothing playing: the result no longer holds the page, and the demo plays.
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(demo.paused).toBe(false);
});
it('leaves paused a preview that left the view meanwhile, or one the viewer started by hand', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/manual.mp4" /><InlineMediaVideo src="/shelf.mp4" autoPlay /></>);
  const [feed, manual, shelf] = [...container.querySelectorAll('video')];
  start(manual); start(shelf);
  stop(shelf);
  waitOutHandBack();
  expect(manual.paused).toBe(true);
  start(feed); start(shelf);
  observers[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
  stop(shelf);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(feed.paused).toBe(true);
});
it('hands nothing back to a preview hidden behind another shown full screen until it ends', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><div><InlineMediaVideo src="/viewer.mp4" /></div></>);
  const [feed, viewer] = [...container.querySelectorAll('video')];
  start(feed);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: viewer.parentElement });
  try {
    start(viewer);
    expect(feed.paused).toBe(true);
    // The viewer pauses the clip they watch full screen: the feed's clip is out of sight, so it stays paused.
    stop(viewer);
    waitOutHandBack();
    expect(play).not.toHaveBeenCalled();
    expect(feed.paused).toBe(true);
    // Out of full screen it is in sight again, and plays.
    delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
    fireEvent(document, new Event('fullscreenchange'));
    waitOutHandBack();
    expect(play).toHaveBeenCalledOnce();
    expect(feed.paused).toBe(false);
  } finally {
    delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
  }
});
// Review of #1096 (2026-12-16): on the remix page (/create-video) the viewer watches their result,
// opens the original creation over it (its clip pauses the result's) and pauses that clip, or
// scrolls it out of view in the dialog's panel. The hand-back started the result behind the
// dialog, with sound.
it.each([
  ['pauses it', (clip: HTMLVideoElement) => stop(clip)],
  ['scrolls it out of view in the dialog', (clip: HTMLVideoElement) => {
    observers.at(-1)!.callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    fireEvent.pause(clip);
  }],
])('hands nothing back to a clip under an open dialog as the viewer %s: it plays once the dialog closes', (_way, stopDialogClip) => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (open: boolean) => (
    <>
      <InlineMediaVideo src="/result.mp4" controls autoPlay loop />
      <StudioMediaPreviewModal isOpen={open} onClose={() => undefined} mediaType="video" src="/original.mp4" alt="Original creation" title="Original Creation" />
    </>
  );
  const { rerender } = render(page(false));
  const result = document.querySelector('video')!;
  start(result);
  rerender(page(true));
  const original = document.querySelectorAll('video')[1];
  start(original);
  expect(result.paused).toBe(true);
  stopDialogClip(original);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(result.paused).toBe(true);
  // Closed, the dialog takes its clip with it: the result plays again, as it does when the viewer
  // closes the dialog with that clip still playing.
  rerender(page(false));
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(result.paused).toBe(false);
});
// The same review: no hand-back comes to a clip an open dialog covers, so it is not due one, and a
// shelf clip that starts meanwhile does not give way to it.
it('counts no clip an open dialog covers as due a hand-back: a shelf clip that starts does not wait for it', () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (open: boolean) => (
    <>
      <InlineMediaVideo src="/feed.mp4" autoPlay />
      <AmbientPreview src="/shelf.mp4" />
      {open ? <div role="dialog" aria-modal="true"><InlineMediaVideo src="/post.mp4" autoPlay /></div> : null}
    </>
  );
  const { container, rerender } = render(page(false));
  const [feed, shelf] = [...container.querySelectorAll('video')];
  start(feed);
  rerender(page(true));
  const post = container.querySelectorAll('video')[2];
  start(post);
  stop(post);
  waitOutHandBack();
  start(shelf);
  waitOutHandBack();
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(shelf.paused).toBe(false);
  expect(feed.paused).toBe(true);
});
// Review of #1097 (2026-12-16): only the dialog's own clip, going with it, handed back as a dialog
// closed. One whose clip went first (a slide stepped on to a picture) or that held none (a
// question) handed nothing back, and the clip it had covered stayed paused.
it('plays a clip under a dialog again as the dialog closes after the clip it held went first', async () => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (dialog: 'closed' | 'clip' | 'picture') => (
    <>
      <InlineMediaVideo src="/result.mp4" controls autoPlay loop />
      {dialog === 'closed' ? null : (
        <div role="dialog" aria-modal="true">
          {dialog === 'clip' ? <InlineMediaVideo src="/slide.mp4" autoPlay /> : <p>A picture</p>}
        </div>
      )}
    </>
  );
  const { container, rerender } = render(page('closed'));
  const result = container.querySelector('video')!;
  start(result);
  rerender(page('clip'));
  start(container.querySelectorAll('video')[1]);
  expect(result.paused).toBe(true);
  rerender(page('picture'));
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  rerender(page('closed'));
  await flushMutations();
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(result.paused).toBe(false);
});
// Removed as it closes, or kept on the page with `aria-modal` dropped, as the canvas's library rail
// does on a phone.
it.each([
  ['closes', (asking: boolean) => (asking ? <div role="alertdialog" aria-modal="true"><p>Discard this draft?</p></div> : null)],
  ['stops being modal', (asking: boolean) => <div role="dialog" aria-modal={asking ? 'true' : undefined}><p>Library</p></div>],
])('plays a clip under a dialog that holds no clip again as the dialog %s', async (_way, dialog) => {
  vi.useFakeTimers();
  const play = answerPlay();
  const page = (asking: boolean) => (
    <>
      <InlineMediaVideo src="/first.mp4" autoPlay loop />
      <InlineMediaVideo src="/second.mp4" autoPlay />
      {dialog(asking)}
    </>
  );
  const { container, rerender } = render(page(false));
  const [first, second] = [...container.querySelectorAll('video')];
  start(first);
  start(second);
  rerender(page(true));
  // The second clip comes to its end under the question.
  stop(second);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  rerender(page(false));
  await flushMutations();
  waitOutHandBack();
  expect(play).toHaveBeenCalledOnce();
  expect(first.paused).toBe(false);
});
// Re-check of #1097 (2026-12-16): the dialog's going handed back even while a clip the tab switch
// paused still held the page, so the clip that waited under the dialog started behind that one.
it('hands nothing back as a dialog goes while a clip the tab switch paused holds the page', async () => {
  vi.useFakeTimers();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    start(this as HTMLVideoElement);
    return Promise.resolve();
  });
  const page = (asking: boolean) => (
    <>
      <InlineMediaVideo src="/waiting.mp4" autoPlay loop />
      <InlineMediaVideo src="/viewer.mp4" autoPlay />
      {asking ? <div role="alertdialog" aria-modal="true"><p>Discard this draft?</p></div> : null}
    </>
  );
  const { container, rerender } = render(page(false));
  const [waitingClip, viewer] = [...container.querySelectorAll('video')];
  start(waitingClip); start(viewer);
  rerender(page(true));
  // The viewer's clip ends under the question, and the hand-back passes the waiting clip by.
  stop(viewer);
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  // It starts again under the question (its owner plays it); the tab goes and comes back.
  start(viewer);
  hidden.mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  expect(viewer.paused).toBe(true);
  // The question goes while the viewer's clip still holds the page: nothing starts behind it.
  rerender(page(false));
  await flushMutations();
  waitOutHandBack();
  expect(play).not.toHaveBeenCalled();
  expect(waitingClip.paused).toBe(true);
});
it('gives playback to the latest inline preview without pausing unrelated players', () => {
  const { container } = render(<><InlineMediaVideo src="/first.mp4" /><InlineMediaVideo src="/second.mp4" /><video src="/unrelated.mp4" /></>);
  const [first, second, unrelated] = [...container.querySelectorAll('video')];
  start(unrelated); start(first); start(second);
  expect(first.paused).toBe(true);
  expect(second.paused).toBe(false);
  expect(unrelated.paused).toBe(false);
});
it('pauses outside the viewport and does not resume on return', () => {
  const { container } = render(<InlineMediaVideo src="/first.mp4" />);
  const video = container.querySelector('video')!;
  start(video);
  observers[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
  expect(video.paused).toBe(true);
  observers[0].callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
  expect(video.paused).toBe(true);
});
it('pauses in hidden tabs and rejects delayed autoplay while hidden', () => {
  const { container } = render(<InlineMediaVideo src="/first.mp4" />);
  const video = container.querySelector('video')!;
  start(video);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  expect(video.paused).toBe(true);
  start(video);
  expect(video.paused).toBe(true);
});
it('honors intentional picture-in-picture until it exits', () => {
  const { container } = render(<InlineMediaVideo src="/first.mp4" />);
  const video = container.querySelector('video')!;
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: video });
  start(video);
  observers[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
  expect(video.paused).toBe(false);
  Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, value: null });
  fireEvent(video, new Event('leavepictureinpicture'));
  expect(video.paused).toBe(true);
});
it('pauses and detaches observers on removal', () => {
  const { container, unmount } = render(<InlineMediaVideo src="/first.mp4" />);
  const video = container.querySelector('video')!;start(video);
  unmount();
  expect(video.paused).toBe(true);
  expect(observers[0].disconnect).toHaveBeenCalledOnce();
});
it('blocks a delayed play event when a scroll container clips the preview', () => {
  const { container } = render(<InlineMediaVideo src="/first.mp4" autoPlay />);
  const video = container.querySelector('video')!;
  observers[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
  // Its window rectangle is still in bounds, but its scroll ancestor clips it.
  start(video);
  expect(video.paused).toBe(true);
});

// The hand-back waits 300 ms on a timer of the module, not of a component, so it can come due
// after its page is gone: a test file's page is torn down while one is pending, and the callback's
// `document.hidden` then threw "document is not defined", which vitest reports as an unhandled
// error and fails the whole run for (Quality, 2026-12-14, in a run where every test had passed).
it('does nothing when a hand-back comes due after its page is gone', () => {
  vi.useFakeTimers();
  const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay /><InlineMediaVideo src="/shelf.mp4" autoPlay /></>);
  const [feed, shelf] = [...container.querySelectorAll('video')];
  start(feed); start(shelf);
  stop(shelf);

  // Gone as a torn-down page's is: the name itself is removed, so reading it throws a
  // ReferenceError, where a `document` that is merely undefined would let `document?.hidden` pass.
  const holder = globalThis as { document?: Document };
  const page = holder.document;
  delete holder.document;
  try {
    expect(() => vi.advanceTimersByTime(INLINE_MEDIA_HAND_BACK_DELAY_MS)).not.toThrow();
  } finally {
    holder.document = page;
  }
});
