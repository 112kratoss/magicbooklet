(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const state = vi.hoisted(() => ({
  api: { getShowcasePost: vi.fn(), getOwnerPost: vi.fn() },
  push: vi.fn(),
}));

vi.mock('expo-router', () => ({ router: { push: state.push } }));
vi.mock('react-native', () => ({
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('@/components/showcase-media-preview', () => ({ ShowcaseMediaPreview: (props: MockProps) => React.createElement('picture', props) }));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('app-text', props, children),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: state.api, user: { id: 'viewer-1' } }) }));

import { ProjectShots } from '@/components/project-shots';
import { ApiError } from '@/lib/api-client';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { forgetUncoveredProject, readUncoveredProject } from '@/lib/project-shot-viewer';
import type { ShowcaseMediaItem } from '@/lib/types';
import { projectQueryKey } from '@/lib/use-project-shots';

/** The shots on a project's Details page (owner, 2026-12-23). */

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const cover = (shotCount: number) => ({ id: 'cut', url: 'u', mediaKind: 'video', width: 1920, height: 1080, project: { shotCount, hasFinalCut: true } }) as ShowcaseMediaItem;
const shots = (count: number) => Array.from({ length: count }, (_, index) => ({
  id: `shot-${index + 1}`, url: `s${index}`, mediaKind: index === 1 ? 'image' : 'video', width: 1920, height: 1080, durationSeconds: 15, projectRole: 'shot',
  ...(index === 0 ? { shotTitle: 'The arrival' } : {}),
  ...(index === 2 ? { creationDeleted: true } : { creation: { generationId: `g${index}`, model: 'kling-4.5', modelLabel: 'Kling 4.5' } }),
}) as ShowcaseMediaItem);
/** The project as a list gives it: its cover, and nothing of its shots. */
const listed = (count: number, over: Partial<ImmersivePreviewItem> = {}) => ({
  id: POST, showcasePostId: POST, source: 'showcase-feed', sourceType: 'showcase', mediaItems: [cover(count)], creatorLabel: '@film', ...over,
}) as ImmersivePreviewItem;
const answered = (count: number) => ({
  success: true,
  item: {
    id: POST, title: 'King of Anime', prompt: '', body: '', category: 'video', postFormat: 'media', mediaUrl: 'u', mediaKind: 'video', saveCount: 0, remixCount: 0,
    commentCount: 0, createdAt: '2026-12-23T00:00:00Z', creator: { id: 'creator-1', username: 'film', name: null, avatar: null }, sourceKind: 'magicbooklet',
    sourceTool: null, generationId: null, asset: null, canRemix: true, model: 'manual', mediaItems: [cover(count)], projectShots: shots(count),
  },
});

let client: QueryClient;
let tree: renderer.ReactTestRenderer;
const settle = () => act(async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); });
async function draw(item: ImmersivePreviewItem, active = true, surface?: 'detail-page') {
  act(() => { tree = renderer.create(<QueryClientProvider client={client}><ProjectShots item={item} active={active} shareSurface={surface} width={358} /></QueryClientProvider>); });
  await settle();
}
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const tiles = () => all('pressable').filter((node) => node.props.testID === 'project-shot');
const button = (label: string) => all('secondary-button').find((node) => node.props.label === label);

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  forgetUncoveredProject();
});

describe('a project’s shots', () => {
  it('are read by the post’s id once its page is on screen, in as much room as they will take', async () => {
    state.api.getShowcasePost.mockResolvedValue(answered(3));
    await draw(listed(3), false);
    expect(state.api.getShowcasePost).not.toHaveBeenCalled();
    const waiting = all('view').filter((node) => node.props.accessibilityLabel === 'Loading shots');
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.props.accessible).toBe(true);
    act(() => tree.unmount());

    await draw(listed(3));
    expect(state.api.getShowcasePost).toHaveBeenCalledWith(POST);
    expect(tiles().map((tile) => tile.props.accessibilityLabel)).toEqual([
      'Shot 1 of 3, The arrival, Kling 4.5',
      'Shot 2 of 3, Kling 4.5',
      'Shot 3 of 3, Deleted creation',
    ]);
    // A clip says how long it runs; a picture has no length.
    expect(all('text').filter((node) => node.props.children === '0:15')).toHaveLength(2);
  });

  it('open full screen where they are pressed, the project handed on so nothing is read again', async () => {
    state.api.getShowcasePost.mockResolvedValue(answered(3));
    await draw(listed(3));
    act(() => { tiles()[1]!.props.onPress(); });
    expect(state.push).toHaveBeenCalledWith(`/post/shots/${POST}?shot=2&surface=showcase-reel`);
    expect((client.getQueryData(projectQueryKey(POST, 'viewer-1', false)) as ImmersivePreviewItem).projectShots).toHaveLength(3);
  });

  // Second look, finding 7: a shot shared from Home or a creator's page was counted for the reel.
  it('say which page they are opened from', async () => {
    state.api.getShowcasePost.mockResolvedValue(answered(3));
    const openedFrom = async (source: ImmersivePreviewItem['source'], surface?: 'detail-page') => {
      await draw(listed(3, { source }), true, surface);
      act(() => { tiles()[0]!.props.onPress(); });
      act(() => tree.unmount());
      return String(state.push.mock.calls.at(-1)![0]).split('surface=')[1];
    };
    expect(await openedFrom('home-community')).toBe('feed');
    expect(await openedFrom('creator-profile')).toBe('creator-profile');
    expect(await openedFrom('showcase-feed', 'detail-page')).toBe('detail-page');
    await draw(listed(3));
  });

  it('show four rows first, and the rest on a press', async () => {
    state.api.getShowcasePost.mockResolvedValue(answered(30));
    await draw(listed(30));
    expect(tiles()).toHaveLength(8);
    act(() => { button('Show all 30 shots')!.props.onPress(); });
    expect(tiles()).toHaveLength(30);
    expect(button('Show all 30 shots')).toBeUndefined();
  });

  it('say that they did not load, and load on another try', async () => {
    state.api.getShowcasePost.mockRejectedValueOnce(new ApiError('Slow down', 429)).mockResolvedValue(answered(3));
    await draw(listed(3));
    expect(all('app-text').map((node) => node.props.children)).toContain('Could not load the shots. Check your connection, then try again.');
    expect(tiles()).toHaveLength(0);
    act(() => { button('Try again')!.props.onPress(); });
    await settle();
    expect(tiles()).toHaveLength(3);
  });

  // Second look, finding 2.
  it('go, with every copy kept from before, once the project is no longer to be seen', async () => {
    for (const since of [
      () => Promise.reject(new ApiError('Not found', 404)),
      () => Promise.resolve({ ...answered(3), item: { ...answered(3).item, isNsfw: true, mediaItems: [], projectShots: undefined } }),
    ]) {
      state.api.getShowcasePost.mockResolvedValueOnce(answered(3)).mockImplementation(since);
      await draw(listed(3));
      expect(tiles()).toHaveLength(3);
      await act(async () => { await client.refetchQueries({ queryKey: projectQueryKey(POST, 'viewer-1', false) }); });
      await settle();
      expect(tiles()).toHaveLength(0);
      expect(all('app-text').map((node) => node.props.children)).toContain('These shots are no longer on show.');
      expect(button('Try again')).toBeUndefined();
      act(() => tree.unmount());
      client.clear();
    }
    state.api.getShowcasePost.mockReset().mockResolvedValue(answered(3));
    await draw(listed(3));
  });

  it('come with a mature project its reader uncovered, and go to a shot by hand, out of every cache', async () => {
    const uncovered = listed(3, { isNsfw: true, projectShots: shots(3) });
    await draw(uncovered);
    expect(state.api.getShowcasePost).not.toHaveBeenCalled();
    act(() => { tiles()[0]!.props.onPress(); });
    expect(state.push).toHaveBeenCalledWith(`/post/shots/${POST}?shot=1&uncovered=1&surface=showcase-reel`);
    expect(readUncoveredProject(POST)).toBe(uncovered);
    expect(client.getQueryData(projectQueryKey(POST, 'viewer-1', false))).toBeUndefined();
  });
});
