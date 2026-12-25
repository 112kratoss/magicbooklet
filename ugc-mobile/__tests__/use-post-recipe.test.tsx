(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ api: { getMarketplaceResourceDetail: vi.fn() }, user: { id: 'viewer-1' } as { id: string } | null }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: state.api, user: state.user }) }));

import { ApiError } from '@/lib/api-client';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { usePostRecipe } from '@/lib/use-post-recipe';

/** The one read of a post's recipe, for its Details page and for a project's shot. */

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const post = (listed: boolean, over: Partial<ImmersivePreviewItem> = {}) => ({
  id: POST, showcasePostId: POST, sourceType: 'showcase', creatorId: 'creator-1',
  details: listed ? { unlock: { postId: POST, resourceId: 'recipe-1', accessMode: 'free', priceLabel: 'Free' } } : {}, ...over,
}) as unknown as ImmersivePreviewItem;
const bundle = (over: Record<string, unknown> = {}) => ({ bundle: { id: 'recipe-1', postId: POST, title: 'Every shot', accessMode: 'free', viewerCanAccess: true, ...over } });

let client: QueryClient;
let tree: renderer.ReactTestRenderer;
let recipe: ReturnType<typeof usePostRecipe>;
function Probe({ item, active }: { item: ImmersivePreviewItem; active: boolean }) {
  recipe = usePostRecipe(item, active);
  // Read as a screen reads it, or a failure draws nothing again.
  void recipe.query.isError;
  return null;
}
const screen = (item: ImmersivePreviewItem, active = true) => <QueryClientProvider client={client}><Probe item={item} active={active} /></QueryClientProvider>;
const settle = () => act(async () => { for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0)); });
async function read(item: ImmersivePreviewItem, active = true) {
  act(() => { tree = renderer.create(screen(item, active)); });
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: 'viewer-1' };
  client = new QueryClient();
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
});

describe('the recipe of a post', () => {
  it('is read once its screen asks, for the viewer signed in', async () => {
    state.api.getMarketplaceResourceDetail.mockResolvedValue(bundle());
    await read(post(true), false);
    expect(state.api.getMarketplaceResourceDetail).not.toHaveBeenCalled();
    act(() => { tree.update(screen(post(true))); });
    await settle();
    expect(state.api.getMarketplaceResourceDetail.mock.calls).toEqual([['recipe-1', { postId: POST }]]);
    expect(recipe).toMatchObject({ bundle: { title: 'Every shot' }, unlock: { resourceId: 'recipe-1' } });

    // What one account may read is never another's.
    state.user = { id: 'viewer-2' };
    state.api.getMarketplaceResourceDetail.mockReturnValue(new Promise(() => undefined));
    act(() => { tree.update(screen(post(true))); });
    expect(recipe.bundle).toBeUndefined();
    expect(state.api.getMarketplaceResourceDetail).toHaveBeenCalledTimes(2);
  });

  it('is asked of a post that lists none, and is there for someone who has it alone', async () => {
    state.api.getMarketplaceResourceDetail.mockResolvedValue(bundle());
    await read(post(false));
    expect(state.api.getMarketplaceResourceDetail.mock.calls).toEqual([[null, { postId: POST }]]);
    expect(recipe.unlock).toMatchObject({ postId: POST, resourceId: 'recipe-1', priceLabel: 'Free' });
    act(() => tree.unmount());
    client.clear();

    state.api.getMarketplaceResourceDetail.mockResolvedValue(bundle({ viewerCanAccess: false }));
    await read(post(false));
    expect(recipe.unlock).toBeNull();
  });

  it('asks nothing for its creator, or for nobody signed in, where none is listed', async () => {
    await read(post(false, { creatorId: 'viewer-1' }));
    act(() => tree.unmount());
    state.user = null;
    await read(post(false));
    expect(state.api.getMarketplaceResourceDetail).not.toHaveBeenCalled();
  });

  it('is asked for once where there is none', async () => {
    state.api.getMarketplaceResourceDetail.mockRejectedValue(new ApiError('Not found', 404));
    await read(post(true));
    expect(recipe.query.isError).toBe(true);
    expect(state.api.getMarketplaceResourceDetail).toHaveBeenCalledOnce();
  });
});
