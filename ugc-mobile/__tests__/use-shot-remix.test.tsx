(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  api: { remixShowcasePost: vi.fn(), unlockFreeBundle: vi.fn(), getRemixSourceBundle: vi.fn() },
  user: { id: 'viewer-1' } as { id: string } | null,
  router: { push: vi.fn() },
  openURL: vi.fn(),
  dialogs: { showConfirmDialog: vi.fn(async () => true), showErrorDialog: vi.fn(), showMessageDialog: vi.fn() },
  signUp: vi.fn(),
  announce: vi.fn(),
  refresh: vi.fn(async () => undefined),
}));

vi.mock('react-native', () => ({ Linking: { openURL: state.openURL } }));
vi.mock('expo-router', () => ({ router: state.router }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => 'client' }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: state.api, user: state.user }) }));
vi.mock('@/lib/dialog', () => state.dialogs);
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://example.test' } }));
vi.mock('@/lib/haptics', () => ({ haptic: { error: vi.fn() } }));
vi.mock('@/lib/recipe-unlocked-notice', () => ({ announceRecipeUnlocked: state.announce }));
vi.mock('@/lib/join-navigation', () => ({ openSignUpSheet: state.signUp }));
vi.mock('@/lib/unlock-cache', () => ({ refreshUnlockedBundleCaches: state.refresh }));

import { ApiError } from '@/lib/api-client';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { findRemixLaunch, REMIX_LAUNCH_PARAM } from '@/lib/remix-start';
import type { ShowcaseMediaItem } from '@/lib/types';
import { useShotRemix } from '@/lib/use-shot-remix';

/** Remix of one shot of a project (owner, 2026-12-23), up to the creator it opens. */

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CREATION = '11111111-1111-4111-8111-111111111111';
const RETURN_TO = `/post/shots/${POST}?shot=2`;
const unlock = { postId: POST, resourceId: 'recipe-1', accessMode: 'free', priceLabel: 'Free' };
const shot = { id: 'shot-2', url: 'u2', mediaKind: 'video', creation: { generationId: CREATION, model: 'kling-4.5', modelLabel: 'Kling 4.5' } } as ShowcaseMediaItem;
const project = (over: Partial<ImmersivePreviewItem> = {}) => ({
  id: POST, showcasePostId: POST, source: 'showcase-feed', sourceType: 'showcase', title: 'King of Anime', creatorLabel: '@film',
  mediaItems: [], recreateTool: 'video', recreatePrompt: '', remixAccess: 'open', details: { unlock, model: null }, ...over,
}) as unknown as ImmersivePreviewItem;
/** The server's link for this shot's creation, which is the one its creator opened on. */
const startedHere = { success: true, redirectTo: `/create-video?${new URLSearchParams({ remix: CREATION, remixPost: POST })}` };

let tree: renderer.ReactTestRenderer;
let hook: ReturnType<typeof useShotRemix>;
const onStarted = vi.fn();
function Probe() {
  hook = useShotRemix(RETURN_TO, onStarted);
  return null;
}
const press = async (over: Partial<ImmersivePreviewItem> = {}, of: ShowcaseMediaItem = shot) => {
  await act(async () => {
    hook.remixShot(project(over), of);
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
  });
};
const opened = () => new URL(state.router.push.mock.calls[0]![0] as string, 'https://example.test');
/** What the creator that opened has been told of the start. */
const answer = () => findRemixLaunch(opened().searchParams.get(REMIX_LAUNCH_PARAM), { generationId: CREATION, postId: POST })?.answer?.kind;

beforeEach(() => {
  vi.clearAllMocks();
  state.user = { id: 'viewer-1' };
  state.api.remixShowcasePost.mockResolvedValue(startedHere);
  state.api.unlockFreeBundle.mockResolvedValue({ success: true, alreadyPurchased: false });
  state.api.getRemixSourceBundle.mockResolvedValue({});
  act(() => { tree = renderer.create(<Probe />); });
});
afterEach(() => act(() => tree.unmount()));

describe('Remix of a shot', () => {
  it('opens the creator at once on that shot’s creation, and starts it for the project', async () => {
    await press();
    expect(opened().pathname).toBe('/create/video');
    expect(Object.fromEntries(opened().searchParams)).toMatchObject({ remix: CREATION, remixPost: POST, sourceTitle: 'King of Anime' });
    expect(state.api.remixShowcasePost.mock.calls).toEqual([[POST, CREATION]]);
    expect(answer()).toBe('confirmed');
    expect(state.api.unlockFreeBundle).not.toHaveBeenCalled();
    expect(onStarted).toHaveBeenCalledOnce();
    expect(hook.startingId).toBeNull();
  });

  it('takes a free recipe on the way, and says so once', async () => {
    await press({ remixAccess: 'free-unlock' });
    expect(state.api.unlockFreeBundle).toHaveBeenCalledWith(POST);
    expect(state.refresh).toHaveBeenCalledWith('client', unlock);
    expect(state.announce).toHaveBeenCalledOnce();
  });

  it('asks somebody signed out to sign up, and comes back to the shot', async () => {
    state.user = null;
    act(() => { tree.update(<Probe />); });
    await press();
    expect(state.signUp).toHaveBeenCalledWith(state.router, RETURN_TO);
    expect(state.router.push).not.toHaveBeenCalled();
    expect(state.api.remixShowcasePost).not.toHaveBeenCalled();
  });

  it('is the creator’s own creation again on a project their own read brought', async () => {
    await press({ sourceType: 'owner-post', source: 'profile-posts' });
    expect(opened().pathname).toBe('/create/video');
    expect(opened().searchParams.get('remix')).toBe(CREATION);
    expect(state.api.remixShowcasePost).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('does nothing for a shot whose creation is gone', async () => {
    await press({}, { ...shot, creation: undefined, creationDeleted: true } as ShowcaseMediaItem);
    expect(state.router.push).not.toHaveBeenCalled();
    expect(state.api.remixShowcasePost).not.toHaveBeenCalled();
  });

  it('closes the creator it opened and says why, where the start is refused', async () => {
    state.api.remixShowcasePost.mockRejectedValue(new ApiError('This post is no longer available.', 404));
    await press();
    expect(state.dialogs.showErrorDialog).toHaveBeenCalledWith('Could not start remix', expect.objectContaining({ status: 404 }));
    expect(answer()).toBe('closed');
    expect(onStarted).not.toHaveBeenCalled();
    expect(hook.startingId).toBeNull();
  });

  it('says where the recipe is, for one that has been put behind it since', async () => {
    state.api.remixShowcasePost.mockRejectedValue(new ApiError('Locked', 403, { code: 'REMIX_UNLOCK_REQUIRED' }, undefined, 'REMIX_UNLOCK_REQUIRED'));
    await press();
    expect(state.dialogs.showMessageDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unlock needed' }));
    expect(state.dialogs.showErrorDialog).not.toHaveBeenCalled();
    expect(answer()).toBe('closed');
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('goes on in the browser for one the app has no creator for', async () => {
    state.api.remixShowcasePost.mockResolvedValue({ success: true, redirectTo: '/workflow?from=1' });
    await press();
    expect(state.dialogs.showConfirmDialog).toHaveBeenCalledOnce();
    expect(state.openURL).toHaveBeenCalledWith('https://example.test/workflow?from=1');
    expect(answer()).toBe('closed');
  });
});
