(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const state = vi.hoisted(() => ({
  params: {} as Record<string, string | undefined>,
  router: { back: vi.fn(), replace: vi.fn(), push: vi.fn(), setParams: vi.fn(), canGoBack: vi.fn(() => true) },
  auth: { api: { getShowcasePost: vi.fn(), getOwnerPost: vi.fn() }, user: { id: 'viewer-1' } as { id: string; email?: string } | null, isLoading: false },
  appState: null as null | ((next: string) => void),
  isFocused: true,
}));

vi.mock('expo-router', () => ({
  Redirect: (props: MockProps) => React.createElement('redirect', props),
  router: state.router,
  useLocalSearchParams: () => state.params,
}));
vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('spinner', props),
  AppState: { addEventListener: (_name: string, listener: (next: string) => void) => { state.appState = listener; return { remove: () => { state.appState = null; } }; } },
  Platform: { OS: 'ios' },
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }) }));
vi.mock('@/components/shot-viewer', () => ({
  ShotGround: ({ children }: MockProps) => React.createElement('ground', null, children),
  ShotViewer: (props: MockProps) => React.createElement('viewer', props),
}));
vi.mock('@/components/ui', () => {
  const host = (tag: string) => ({ children, ...props }: MockProps) => React.createElement(tag, props, children);
  return { AppText: host('app-text'), IconButton: host('icon-button'), SecondaryButton: host('secondary-button') };
});
vi.mock('@/lib/auth', () => ({ useAuth: () => state.auth }));
vi.mock('@/lib/immersive-preview-source-data', () => ({ readCachedProfile: () => undefined }));
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => state.isFocused }));
vi.mock('@/lib/platform-glyphs', () => ({ BackGlyph: 'back' }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSideInsets: () => ({ left: 0, right: 0 }) }));

import ProjectShotScreen from '../app/post/shots/[id]';
import { ApiError } from '@/lib/api-client';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { forgetUncoveredProject, handOverUncoveredProject } from '@/lib/project-shot-viewer';
import { projectQueryKey } from '@/lib/use-project-shots';

/** The screen of one shot (owner, 2026-12-23): what it reads, and where it goes when there is none. */

const shots = [1, 2, 3].map((n) => ({ id: `shot-${n}`, url: `s${n}`, mediaKind: 'video', projectRole: 'shot' }));
const answer = (over: Record<string, unknown> = {}) => ({
  success: true,
  item: {
    id: POST, title: 'King of Anime', prompt: '', body: '', category: 'video', postFormat: 'media', mediaUrl: 'u', mediaKind: 'video', saveCount: 0, remixCount: 0,
    commentCount: 0, createdAt: '2026-12-23T00:00:00Z', creator: { id: 'creator-1', username: 'film', name: null, avatar: null }, sourceKind: 'magicbooklet',
    sourceTool: null, generationId: null, asset: null, canRemix: true, model: 'manual',
    mediaItems: [{ id: 'cut', url: 'u', mediaKind: 'video', project: { shotCount: 3, hasFinalCut: true } }], projectShots: shots, ...over,
  },
});

let client: QueryClient;
let tree: renderer.ReactTestRenderer;
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const screen = () => <QueryClientProvider client={client}><ProjectShotScreen /></QueryClientProvider>;
const open = async (params: Record<string, string | undefined>) => {
  state.params = { id: POST, ...params };
  act(() => { tree = renderer.create(screen()); });
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.router.canGoBack.mockReturnValue(true);
  state.auth.user = { id: 'viewer-1' };
  state.auth.isLoading = false;
  state.isFocused = true;
  client = new QueryClient();
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  forgetUncoveredProject();
  vi.useRealTimers();
});

describe('the screen of a shot', () => {
  it('opens on the shot its address names, and keeps the address on the one on screen', async () => {
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    await open({ shot: '2' });
    expect(all('viewer')[0]!.props).toMatchObject({ initialIndex: 1, shots });
    act(() => { (all('viewer')[0]!.props.onIndexChange as (index: number) => void)(2); });
    expect(state.router.setParams).toHaveBeenCalledWith({ shot: '3' });
    // The router sets them on the screen in front, which is not this one once another stands over it.
    state.router.setParams.mockClear();
    state.isFocused = false;
    act(() => { tree.update(screen()); });
    act(() => { (all('viewer')[0]!.props.onIndexChange as (index: number) => void)(0); });
    expect(state.router.setParams).not.toHaveBeenCalled();
  });

  it('leaves to where it was opened from, or to the project from a link of its own', async () => {
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    await open({ shot: '2' });
    const leave = () => act(() => { (all('viewer')[0]!.props.onClose as () => void)(); });
    leave();
    expect(state.router.back).toHaveBeenCalledTimes(1);
    state.router.canGoBack.mockReturnValue(false);
    leave();
    expect(state.router.replace).toHaveBeenCalledWith(`/post/${POST}`);
  });

  it('gives way to the post’s own page where there are no shots to show', async () => {
    // A post that is no project, one under its mature cover, and one that is gone.
    for (const given of [
      () => Promise.resolve(answer({ mediaItems: [], projectShots: undefined })),
      () => Promise.reject(new ApiError('Not found', 404)),
    ]) {
      state.auth.api.getShowcasePost.mockImplementation(given);
      await open({ shot: '2' });
      expect(all('redirect')[0]!.props.href).toBe(`/post/${POST}`);
      act(() => tree.unmount());
      client.clear();
    }
    await open({ shot: '2', uncovered: '1' });
    expect(all('redirect')[0]!.props.href).toBe(`/post/${POST}`);
  });

  it('offers another try when the read fails', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
    state.auth.api.getShowcasePost.mockRejectedValue(new Error('offline'));
    await open({ shot: '2' });
    // On the shots' own ground: in Light the clock was dark on it (review of #1169, finding 17).
    expect(all('ground')).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(all('app-text').map((node) => node.props.children)).toContain('Could not load this shot. Check your connection, then try again.');
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    act(() => { (all('secondary-button')[0]!.props.onPress as () => void)(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(all('viewer')).toHaveLength(1);
  });

  // Finding 20: it span for ever, since nobody's own read was ever asked for.
  it('gives way to the post’s page for a shot opened as the creator’s own, once nobody is signed in', async () => {
    state.auth.user = null;
    state.auth.isLoading = true;
    await open({ shot: '2', own: '1' });
    expect(all('spinner')).toHaveLength(1);
    state.auth.isLoading = false;
    act(() => { tree.update(screen()); });
    expect(all('redirect')[0]!.props.href).toBe(`/post/${POST}`);
  });

  it('hands on the feed that dealt the project and the page it was opened from, for what is done from a shot', async () => {
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    await open({ shot: '2', delivery: '4711', surface: 'feed' });
    expect(all('viewer')[0]!.props).toMatchObject({ deliveryId: '4711', surface: 'feed' });
    act(() => tree.unmount());
    // Any other word is no page of ours: a link is a page's.
    await open({ shot: '2', surface: 'elsewhere' });
    expect(all('viewer')[0]!.props).toMatchObject({ deliveryId: null, surface: 'detail-page' });
  });

  // Second look, finding 2: the copy its page had read was drawn over the server's answer, on Android too.
  it.each([
    ['covered as mature', () => Promise.resolve(answer({ isNsfw: true, mediaItems: [], projectShots: undefined }))],
    ['made private or deleted', () => Promise.reject(new ApiError('Not found', 404))],
  ])('shows nothing kept from before of a project %s since', async (_name, given) => {
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    await open({ shot: '2' });
    expect(all('viewer')).toHaveLength(1);
    act(() => tree.unmount());
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    state.auth.api.getShowcasePost.mockImplementation(given);
    await open({ shot: '2' });
    expect(all('viewer')).toHaveLength(0);
    expect(all('redirect')[0]!.props.href).toBe(`/post/${POST}`);
  });

  // Seen on the iPhone: the post's page had an older copy of its own and went on to the reel, which no
  // longer has the project and opened on somebody else's post.
  it('goes back to the page it was pressed on, which says what became of the project', async () => {
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    await open({ shot: '2', surface: 'feed' });
    act(() => tree.unmount());
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    state.auth.api.getShowcasePost.mockRejectedValue(new ApiError('Not found', 404));
    state.isFocused = false;
    await open({ shot: '2', surface: 'feed' });
    expect(all('viewer')).toHaveLength(0);
    expect(all('redirect')).toHaveLength(0);
    // Not from under another screen: going back closes the one in front.
    expect(state.router.back).not.toHaveBeenCalled();
    state.isFocused = true;
    act(() => { tree.update(screen()); });
    expect(state.router.back).toHaveBeenCalledOnce();
    expect(state.router.replace).not.toHaveBeenCalled();
  });

  it('goes on showing what was read when the connection is what failed', async () => {
    client = new QueryClient({ defaultOptions: { queries: { retryDelay: 1 } } });
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    await open({ shot: '2' });
    act(() => tree.unmount());
    await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
    state.auth.api.getShowcasePost.mockRejectedValue(new Error('offline'));
    await open({ shot: '2' });
    expect(all('viewer')).toHaveLength(1);
  });
});

describe('a mature project uncovered on its page', () => {
  const MINUTE = 60_000;
  const openUncovered = async (minutes = 10) => {
    const uncovered = { id: POST, showcasePostId: POST, isNsfw: true, projectShots: shots, uncoveredUntil: Date.now() + minutes * MINUTE } as unknown as ImmersivePreviewItem;
    handOverUncoveredProject(uncovered);
    await open({ shot: '1', uncovered: '1' });
    return uncovered;
  };

  it('is drawn from what the page handed over, and covered again with the app out of sight', async () => {
    const uncovered = await openUncovered();
    expect(all('viewer')[0]!.props.project).toBe(uncovered);
    expect(state.auth.api.getShowcasePost).not.toHaveBeenCalled();
    act(() => { state.appState!('inactive'); });
    // Off the screen at once, whatever the way back does, and back to its page once.
    expect(all('viewer')).toHaveLength(0);
    expect(all('redirect')).toHaveLength(0);
    expect(state.router.back).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * MINUTE); });
    expect(state.router.back).toHaveBeenCalledOnce();
  });

  // Finding 2: going back closed the screen in front (the creator a Remix opened), and left the shot on show.
  it('is covered under a screen opened over it, which stays, and is left once that is closed', async () => {
    await openUncovered();
    state.isFocused = false;
    act(() => { tree.update(screen()); });
    act(() => { state.appState!('background'); });
    expect(all('viewer')).toHaveLength(0);
    expect(state.router.back).not.toHaveBeenCalled();
    state.isFocused = true;
    act(() => { tree.update(screen()); });
    expect(state.router.back).toHaveBeenCalledOnce();
  });

  // Second look, finding 2: covered under another screen, it was drawn again from a copy read before it was mature.
  it('is not drawn again from an older copy', async () => {
    client.setQueryData(projectQueryKey(POST, 'viewer-1', false), { id: POST, showcasePostId: POST, projectShots: shots });
    await openUncovered();
    state.isFocused = false;
    act(() => { tree.update(screen()); });
    act(() => { state.appState!('background'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(all('viewer')).toHaveLength(0);
    expect(state.auth.api.getShowcasePost).not.toHaveBeenCalled();
  });

  // Finding 19: each shot opened began ten more.
  it('is covered when the ten minutes its page began are over', async () => {
    await openUncovered(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * MINUTE - 100); });
    expect(all('viewer')).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(all('viewer')).toHaveLength(0);
    expect(state.router.back).toHaveBeenCalledOnce();
  });
});
