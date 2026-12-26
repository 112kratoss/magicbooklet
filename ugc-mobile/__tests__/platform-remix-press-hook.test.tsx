import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';

const { api, dialog, haptic, openURL } = vi.hoisted(() => ({
  api: { getMarketplaceResourceDetail: vi.fn(), unlockFreeBundle: vi.fn() },
  dialog: { showConfirmDialog: vi.fn(), showErrorDialog: vi.fn(), showMessageDialog: vi.fn() },
  haptic: { error: vi.fn() },
  openURL: vi.fn(),
}));
vi.mock('react-native', () => ({ Linking: { openURL } }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api, user: { id: 'viewer-1' } }) }));
vi.mock('@/lib/dialog', () => dialog);
vi.mock('@/lib/haptics', () => ({ haptic }));

import { readRecipeUnlockedNotice } from '@/lib/recipe-unlocked-notice';
import { usePlatformRemixPress } from '@/lib/use-platform-remix-press';

const LINK = 'https://higgsfield.ai/share/made-up-id';
const PREVIEW = { itemPreviews: [{ type: 'remix_link', scope: { kind: 'all' } }], itemCounts: { remix_link: 1 } };

function post(viewerHasIt: boolean) {
  return {
    id: 'post-1', title: 'Neon rider', mediaItems: [], madeElsewhere: true,
    platformRemix: { accessMode: 'free', priceLabel: 'Free', viewerHasIt, preview: PREVIEW.itemPreviews, remixLinkCount: 1 },
    details: { unlock: { postId: 'post-1', resourceId: 'bundle-1' } },
  } as unknown as ImmersivePreviewItem;
}

function recipe(url = LINK) {
  return {
    bundle: {
      id: 'bundle-1', status: 'published', accessMode: 'free', viewerCanAccess: true, viewerIsOwner: false,
      resources: { items: [{ id: 'l', type: 'remix_link', externalUrl: url, scope: { kind: 'all' } }], sections: [] },
      lockedPreview: PREVIEW,
    },
  };
}

function mount(inView: string | null = 'post-1') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const held: { press: ReturnType<typeof usePlatformRemixPress> | null } = { press: null };
  function Host({ id }: { id: string | null }) {
    held.press = usePlatformRemixPress(id);
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  const draw = (id: string | null) => <QueryClientProvider client={client}><Host id={id} /></QueryClientProvider>;
  renderer.act(() => { tree = renderer.create(draw(inView)); });
  return { client, press: held.press!, swipeTo: (id: string | null) => renderer.act(() => tree.update(draw(id))) };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.getMarketplaceResourceDetail.mockResolvedValue(recipe());
  api.unlockFreeBundle.mockResolvedValue({ success: true, free: true });
  dialog.showConfirmDialog.mockResolvedValue(true);
  openURL.mockResolvedValue(true);
});

describe('a press on a remix link', () => {
  it('names the site and that it is outside, and opens it only on a yes', async () => {
    await mount().press({ item: post(true), media: null });
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith({
      title: 'Remix on Higgsfield?',
      message: 'This opens higgsfield.ai, outside Magic Booklet.',
      confirmLabel: 'Open link',
    });
    await vi.waitFor(() => expect(openURL).toHaveBeenCalledWith(LINK));

    openURL.mockClear();
    dialog.showConfirmDialog.mockResolvedValue(false);
    await mount().press({ item: post(true), media: null });
    await Promise.resolve();
    expect(openURL).not.toHaveBeenCalled();
  });

  it('takes a free recipe once, says it is unlocked, and reads it after', async () => {
    const before = readRecipeUnlockedNotice()?.id ?? 0;
    await mount().press({ item: post(false), media: null });
    expect(api.unlockFreeBundle).toHaveBeenCalledTimes(1);
    expect(readRecipeUnlockedNotice()?.id ?? 0).toBeGreaterThan(before);
    expect(api.unlockFreeBundle.mock.invocationCallOrder[0]).toBeLessThan(api.getMarketplaceResourceDetail.mock.invocationCallOrder[0]);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('reads the recipe the Details page has already read, and one unlocked just now afresh', async () => {
    const { client, press } = mount();
    client.setQueryData(['post-resource-bundle', 'post-1', 'bundle-1', 'viewer-1'], recipe());
    await press({ item: post(true), media: null });
    expect(api.getMarketplaceResourceDetail).not.toHaveBeenCalled();

    await client.invalidateQueries({ queryKey: ['post-resource-bundle', 'post-1'] });
    await press({ item: post(false), media: null, afterUnlock: true });
    expect(api.unlockFreeBundle).not.toHaveBeenCalled();
    expect(api.getMarketplaceResourceDetail).toHaveBeenCalledTimes(1);
  });

  it('asks nothing about a post the reader has swiped from', async () => {
    let answer!: (value: unknown) => void;
    api.getMarketplaceResourceDetail.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { press, swipeTo } = mount();
    const pressed = press({ item: post(true), media: null });
    swipeTo('post-2');
    answer(recipe());
    await expect(pressed).resolves.toBeNull();
    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
  });

  it('hands back a link it will not name, and says what went wrong', async () => {
    api.getMarketplaceResourceDetail.mockResolvedValue(recipe('https://kling.ai-app.example.com/x'));
    await expect(mount().press({ item: post(true), media: null })).resolves.toMatchObject({ kind: 'in-recipe' });
    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();

    api.getMarketplaceResourceDetail.mockRejectedValue(new Error('Network request failed'));
    await expect(mount().press({ item: post(true), media: null })).resolves.toBeNull();
    expect(dialog.showErrorDialog).toHaveBeenCalledWith('Could not open the remix link', expect.any(Error));
  });
});
