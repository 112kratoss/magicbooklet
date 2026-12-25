import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectShots, { type ProjectShotsProps } from '@/app/showcase/[id]/ProjectShots';
import { addressWithShot, shotGridRatio, shotOfAddress } from '@/app/showcase/[id]/project-shots';
import type { PostResourceItem } from '@/lib/post-resource-bundles';
import type { ShowcaseMediaItem } from '@/lib/showcase';
import { promptOfShot } from '../../ugc-mobile/lib/post-project-policy/project-page';

const routerMock = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
const viewer = vi.hoisted(() => ({ signedIn: true }));
vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => (viewer.signedIn ? { session: { access_token: 'test-token' }, user: { id: 'viewer-1' } } : { session: null, user: null }),
}));
// The carousel has suites of its own: here it is the button that opens a tile, or the shot in view.
vi.mock('@/app/showcase/ShowcaseMediaCarousel', () => ({
  default: ({ title, mode, onOpen }: { title: string; mode: string; onOpen?: () => void }) => (
    onOpen ? <button type="button" onClick={onOpen}>{`Open ${title}`}</button> : <div data-testid="shot-in-view" data-mode={mode}>{title}</div>
  ),
}));
const claimMock = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('@/lib/free-recipe-claim-client', () => ({ claimFreeRecipe: claimMock }));
const remixMock = vi.hoisted(() => vi.fn(async () => ({ redirectTo: '/create-video?remix=gen-1' })));
vi.mock('@/lib/showcase-remix-client', () => ({ requestShowcaseRemix: remixMock }));

const POST = 'post-1';
const shotAt = (index: number, overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem => ({
  id: `row-${index}`,
  mediaKey: `key-${index}`,
  mediaKind: 'video',
  url: `https://media.example/${index}.mp4`,
  displayUrl: null,
  previewUrl: null,
  width: 1280,
  height: 720,
  durationSeconds: 8,
  shotTitle: null,
  creation: { generationId: `gen-${index}`, modelSlug: 'kling-4.5-preview', modelLabel: 'Kling 4.5 Preview', setup: [], costCredits: 44 },
  ...overrides,
} as unknown as ShowcaseMediaItem);
const promptFor = (...indexes: number[]): PostResourceItem => ({
  id: `prompt-${indexes.join('-')}`, type: 'prompt', title: 'A prompt', textContent: `the exact prompt of ${indexes.join(' and ')}`,
  scope: { kind: 'media', mediaKeys: indexes.map((index) => `key-${index}`) },
} as unknown as PostResourceItem);

const taken = vi.fn();
const draw = (overrides: Partial<ProjectShotsProps> = {}, count = 29) => render(
  <ProjectShots
    postId={POST}
    shots={Array.from({ length: count }, (_, index) => shotAt(index, index === 2 ? { shotTitle: 'The crowd waits' } : {}))}
    recipeItems={null}
    canRemix={false}
    recipeRemix={{ access: 'free', priceLabel: 'Free' } as unknown as ProjectShotsProps['recipeRemix']}
    onRecipeTaken={taken}
    {...overrides}
  />,
);
const viewed = () => screen.getByTestId('shot-viewer');
const openShot = (name: string) => fireEvent.click(screen.getByRole('button', { name: `Open ${name}` }));

beforeEach(() => {
  viewer.signedIn = true;
  routerMock.push.mockReset();
  taken.mockReset();
  claimMock.mockClear().mockResolvedValue(undefined);
  remixMock.mockClear().mockResolvedValue({ redirectTo: '/create-video?remix=gen-1' });
  window.history.replaceState(null, '', `/showcase/${POST}`);
});

describe('what the page reads of its shots', () => {
  it('reads the shot an address names, counted from 1, and none it does not have', () => {
    expect(shotOfAddress('?shot=3', 29)).toBe(2);
    for (const search of ['', '?shot=0', '?shot=30', '?shot=two', '?shot=-1', '?shot=1.5', '?shot=0003']) {
      expect(shotOfAddress(search, 29), search).toBeNull();
    }
  });

  it('names a shot in the address and leaves the rest of it alone', () => {
    const at = { pathname: `/showcase/${POST}`, search: '?from=studio', hash: '#shots' };
    expect(addressWithShot(at, 2)).toBe(`/showcase/${POST}?from=studio&shot=3#shots`);
    expect(addressWithShot({ ...at, search: '?from=studio&shot=3' }, null)).toBe(`/showcase/${POST}?from=studio#shots`);
  });

  it('finds a shot’s own prompt in the recipe, one that shots share included', () => {
    const items = [promptFor(0), promptFor(1, 4)];
    expect(promptOfShot(items, 'key-0')).toBe('the exact prompt of 0');
    expect(promptOfShot(items, 'key-4')).toBe('the exact prompt of 1 and 4');
    expect(promptOfShot(items, 'key-2')).toBeNull();
    expect(promptOfShot(null, 'key-0')).toBeNull();
    // A prompt that names no file belongs to none of them.
    expect(promptOfShot([{ ...promptFor(0), scope: undefined } as PostResourceItem], 'key-0')).toBeNull();
  });

  it('draws them all in the shape most of them have', () => {
    expect(shotGridRatio([shotAt(0), shotAt(1), shotAt(2, { width: 720, height: 1280 })])).toBe('16 / 9');
    expect(shotGridRatio([shotAt(0, { width: 720, height: 1280 })])).toBe('3 / 4');
    expect(shotGridRatio([shotAt(0, { width: null, height: null })])).toBe('1 / 1');
  });
});

describe('a project’s shots on its page', () => {
  it('lists the first twelve in play order with their numbers, names and models, and the rest on request', () => {
    draw();
    const rows = screen.getAllByRole('listitem');
    expect(rows).toHaveLength(12);
    expect(rows[2]).toHaveTextContent('3');
    expect(within(rows[2]!).getByText('The crowd waits')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Shot 4')).toBeInTheDocument();
    expect(within(rows[3]!).getByText('Kling 4.5 Preview')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 29 shots' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(29);
    expect(screen.queryByRole('button', { name: /^Show all/ })).not.toBeInTheDocument();
  });

  it('opens a shot over the page, names it in the address, and goes back to it on close', async () => {
    draw();
    openShot('The crowd waits');
    expect(viewed()).toHaveAccessibleName('Shot 3 of 29: The crowd waits');
    expect(window.location.search).toBe('?shot=3');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(window.location.search).toBe(''));
    expect(screen.queryByTestId('shot-viewer')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open The crowd waits' })).toHaveFocus();
  });

  it('goes through them with the arrows and the arrow keys, and stops at either end', () => {
    draw({}, 3);
    openShot('Shot 1');
    expect(screen.getByRole('button', { name: 'Previous shot' })).toBeDisabled();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(window.location.search).toBe('?shot=1');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Next shot' }));
    expect(screen.getByText('Shot 3 of 3')).toBeInTheDocument();
    expect(window.location.search).toBe('?shot=3');
    expect(screen.getByRole('button', { name: 'Next shot' })).toBeDisabled();
  });

  it('opens the shot its address names, past the first twelve too', () => {
    window.history.replaceState(null, '', `/showcase/${POST}?shot=20`);
    draw();
    expect(viewed()).toHaveAccessibleName('Shot 20 of 29');
    expect(screen.getAllByRole('listitem')).toHaveLength(29);
  });

  // Max review of PR 1165, finding 30: after a reload, or a Back from the page a Remix opened, X
  // replaced the entry a press had pushed, and the page was in history twice.
  it('closes over the entry it pushed after a reload too, and leaves none behind of a shared link', async () => {
    const { unmount } = draw();
    const entries = window.history.length;
    openShot('The crowd waits');
    fireEvent.click(screen.getByRole('button', { name: 'Next shot' }));
    expect(window.history.length).toBe(entries + 1);
    unmount();
    draw();
    expect(viewed()).toHaveAccessibleName('Shot 4 of 29');
    const back = vi.spyOn(window.history, 'back');
    fireEvent.click(screen.getByRole('button', { name: 'Close shot' }));
    expect(back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(window.location.search).toBe(''));

    // Opened by its address there is nothing under it to go back to.
    back.mockClear();
    window.history.replaceState({ __NA: true, tree: 'Next’s own' }, '', `/showcase/${POST}?shot=3`);
    act(() => { window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state })); });
    fireEvent.click(screen.getByRole('button', { name: 'Close shot' }));
    expect(back).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
    // Next takes a state with its own fields for a write of its own, and puts the old address back.
    expect(window.history.state).toBeNull();
    back.mockRestore();
  });

  // Finding 23: the final cut ran on under the shot, with its sound.
  // One still waiting for its file counts as paused, and starts by itself once that is in: only
  // pause() keeps it from that (second review, finding 8; seen in Chromium).
  it('stops what plays on the page under it or is about to, and nothing of its own', () => {
    const cut = document.body.appendChild(document.createElement('video'));
    const waiting = document.body.appendChild(document.createElement('video'));
    Object.defineProperty(cut, 'paused', { value: false });
    cut.pause = vi.fn();
    waiting.pause = vi.fn();
    draw();
    expect(cut.pause).not.toHaveBeenCalled();
    openShot('Shot 1');
    expect(cut.pause).toHaveBeenCalledTimes(1);
    expect(waiting.pause).toHaveBeenCalledTimes(1);
    cut.remove();
    waiting.remove();
  });

  it('is swiped through by one finger, but not by a hand on the clip’s seek bar or by two', () => {
    draw({}, 3);
    openShot('Shot 1');
    const picture = screen.getByTestId('shot-in-view').parentElement!.parentElement!;
    vi.spyOn(picture, 'getBoundingClientRect').mockReturnValue({ bottom: 500 } as DOMRect);
    const at = ([clientX, clientY]: [number, number], identifier = 0) => ({ identifier, clientX, clientY });
    const swipe = (from: [number, number], to: [number, number]) => {
      fireEvent.touchStart(picture, { touches: [at(from)] });
      fireEvent.touchEnd(picture, { changedTouches: [at(to)] });
    };
    swipe([300, 200], [120, 210]);
    expect(window.location.search).toBe('?shot=2');
    swipe([300, 470], [120, 470]);
    swipe([200, 100], [160, 300]);
    expect(window.location.search).toBe('?shot=2');
    swipe([120, 200], [300, 200]);
    expect(window.location.search).toBe('?shot=1');

    // A pinch on a picture: two fingers, each going its own way.
    fireEvent.touchStart(picture, { touches: [at([300, 200])] });
    fireEvent.touchStart(picture, { touches: [at([300, 200]), at([120, 200], 1)] });
    fireEvent.touchEnd(picture, { changedTouches: [at([60, 200])] });
    fireEvent.touchEnd(picture, { changedTouches: [at([300, 200], 1)] });
    expect(window.location.search).toBe('?shot=1');
    // Another finger lifted is not the one that swipes.
    fireEvent.touchStart(picture, { touches: [at([300, 200])] });
    fireEvent.touchEnd(picture, { changedTouches: [at([60, 200], 1)] });
    expect(window.location.search).toBe('?shot=1');
    fireEvent.touchEnd(picture, { changedTouches: [at([60, 200])] });
    expect(window.location.search).toBe('?shot=2');
  });
});

describe('one shot’s prompt and Remix', () => {
  it('shows the prompt and remixes that creation of the post for a viewer who has the recipe', async () => {
    draw({ recipeItems: [promptFor(2)], canRemix: true, recipeRemix: null });
    openShot('The crowd waits');
    expect(screen.getByText('the exact prompt of 2')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remix with Kling 4.5 Preview' })); });
    expect(claimMock).not.toHaveBeenCalled();
    expect(remixMock).toHaveBeenCalledWith({ accessToken: 'test-token', postId: POST, generationId: 'gen-2' });
    expect(routerMock.push).toHaveBeenCalledWith('/create-video?remix=gen-1');
  });

  it('takes the free recipe on the way to a Remix', async () => {
    draw();
    openShot('Shot 1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remix with Kling 4.5 Preview' })); });
    expect(claimMock).toHaveBeenCalledWith(POST, 'test-token');
    expect(remixMock).toHaveBeenCalledTimes(1);
  });

  it('takes the free recipe from the shot, for every shot of the page', async () => {
    const bundle = { id: 'bundle-1', items: [promptFor(0)] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ bundle }), { status: 200 })));
    draw();
    openShot('Shot 1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'See the exact prompt · Free' })); });
    expect(claimMock).toHaveBeenCalledWith(POST, 'test-token');
    expect(taken).toHaveBeenCalledWith(bundle);
    vi.unstubAllGlobals();
  });

  it('says on the shot it happened to why a Remix did not start', async () => {
    remixMock.mockRejectedValue(new Error('This post is no longer available.'));
    draw({ canRemix: true, recipeRemix: null });
    openShot('Shot 1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remix with Kling 4.5 Preview' })); });
    expect(screen.getByRole('alert')).toHaveTextContent('This post is no longer available.');
    fireEvent.click(screen.getByRole('button', { name: 'Next shot' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('sends a visitor to sign in and back to the shot they were on', async () => {
    viewer.signedIn = false;
    draw();
    openShot('The crowd waits');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Remix with Kling 4.5 Preview' })); });
    expect(routerMock.push).toHaveBeenCalledWith(`/login?returnUrl=${encodeURIComponent(`/showcase/${POST}?shot=3`)}`);
    expect(claimMock).not.toHaveBeenCalled();
  });

  it('offers nothing of a shot whose creation is gone, and says so', () => {
    draw({ shots: [shotAt(0, { creation: undefined, creationDeleted: true })], canRemix: true, recipeItems: [] });
    openShot('Shot 1');
    expect(within(viewed()).getByText('Deleted creation')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Remix/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /exact prompt/ })).not.toBeInTheDocument();
  });

  // Finding 33: every shot of a creator who had tidied up said so, in front of everyone.
  it('does not call a creation deleted that its creator only put away', () => {
    draw({ shots: [shotAt(0, { creation: undefined })] });
    openShot('Shot 1');
    expect(screen.queryByText('Deleted creation')).not.toBeInTheDocument();
  });

  // Until the viewer's own read of the recipe is back, a press would take what they may have.
  it('offers no recipe while it is still finding out what the viewer has', () => {
    draw({ checking: true });
    openShot('Shot 1');
    expect(screen.queryByRole('button', { name: /exact prompt/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remix with Kling 4.5 Preview' })).toBeDisabled();
  });
});
