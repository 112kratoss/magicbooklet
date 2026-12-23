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
  auth: { api: { getShowcasePost: vi.fn(), getOwnerPost: vi.fn() }, user: { id: 'viewer-1' } as { id: string; email?: string } | null },
  appState: null as null | ((next: string) => void),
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
vi.mock('@/components/shot-viewer', () => ({ ShotViewer: (props: MockProps) => React.createElement('viewer', props) }));
vi.mock('@/components/ui', () => {
  const host = (tag: string) => ({ children, ...props }: MockProps) => React.createElement(tag, props, children);
  return { AppText: host('app-text'), IconButton: host('icon-button'), SecondaryButton: host('secondary-button') };
});
vi.mock('@/lib/auth', () => ({ useAuth: () => state.auth }));
vi.mock('@/lib/immersive-preview-source-data', () => ({ readCachedProfile: () => undefined }));
vi.mock('@/lib/platform-glyphs', () => ({ BackGlyph: 'back' }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSideInsets: () => ({ left: 0, right: 0 }) }));

import ProjectShotScreen from '../app/post/shots/[id]';
import { ApiError } from '@/lib/api-client';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { forgetUncoveredProject, handOverUncoveredProject, UNCOVERED_PROJECT_MS } from '@/lib/project-shot-viewer';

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
const open = async (params: Record<string, string | undefined>) => {
  state.params = { id: POST, ...params };
  act(() => { tree = renderer.create(<QueryClientProvider client={client}><ProjectShotScreen /></QueryClientProvider>); });
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.router.canGoBack.mockReturnValue(true);
  state.auth.user = { id: 'viewer-1' };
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
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(all('app-text').map((node) => node.props.children)).toContain('Could not load this shot. Check your connection, then try again.');
    state.auth.api.getShowcasePost.mockResolvedValue(answer());
    act(() => { (all('secondary-button')[0]!.props.onPress as () => void)(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(all('viewer')).toHaveLength(1);
  });

  it('draws a mature project uncovered on its page, and covers it again as that page would', async () => {
    const uncovered = { id: POST, showcasePostId: POST, isNsfw: true, projectShots: shots } as unknown as ImmersivePreviewItem;
    handOverUncoveredProject(uncovered);
    await open({ shot: '1', uncovered: '1' });
    expect(all('viewer')[0]!.props.project).toBe(uncovered);
    expect(state.auth.api.getShowcasePost).not.toHaveBeenCalled();
    act(() => { state.appState!('background'); });
    expect(state.router.back).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(UNCOVERED_PROJECT_MS); });
    expect(state.router.back).toHaveBeenCalledTimes(2);
  });
});
