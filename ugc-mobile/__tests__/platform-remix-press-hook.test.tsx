import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';

const { api, auth, dialog, haptic, nav, openURL } = vi.hoisted(() => ({
  auth: { user: { id: 'viewer-1' } as { id: string } | null },
  nav: { focused: true },
  api: { getMarketplaceResourceDetail: vi.fn(), unlockFreeBundle: vi.fn() },
  dialog: { showConfirmDialog: vi.fn(), showErrorDialog: vi.fn(), showMessageDialog: vi.fn() },
  haptic: { error: vi.fn() },
  openURL: vi.fn(),
}));
vi.mock('react-native', () => ({ Linking: { openURL } }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api, user: auth.user }) }));
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => nav.focused }));
vi.mock('@/lib/dialog', () => dialog);
vi.mock('@/lib/haptics', () => ({ haptic }));

import { PLATFORM_REMIX_WAIT_MS } from '@/lib/platform-remix-press';
import { readRecipeUnlockedNotice } from '@/lib/recipe-unlocked-notice';
import { useRemixLinkRunning } from '@/lib/remix-link-state';
import type { ShowcaseMediaItem } from '@/lib/types';
import { usePlatformRemixPress, type RemixLinkInView } from '@/lib/use-platform-remix-press';
import { postRecipeQuery } from '@/lib/use-post-recipe';

const LINK = 'https://higgsfield.ai/share/made-up-id';
const PREVIEW = { itemPreviews: [{ type: 'remix_link', scope: { kind: 'all' } }], itemCounts: { remix_link: 1 } };

function post(viewerHasIt: boolean, over: Record<string, unknown> = {}, listing: Record<string, unknown> = {}) {
  return {
    id: 'post-1', title: 'Neon rider', mediaItems: [], madeElsewhere: true,
    platformRemix: { accessMode: 'free', priceLabel: 'Free', viewerHasIt, preview: PREVIEW.itemPreviews, remixLinkCount: 1, ...listing },
    details: { unlock: { postId: 'post-1', resourceId: 'bundle-1' } },
    ...over,
  } as unknown as ImmersivePreviewItem;
}

const picture = (id: string) => ({ id, mediaKey: id }) as unknown as ShowcaseMediaItem;
const linkFor = (url: string, keys: string[]) => ({ id: url, type: 'remix_link', externalUrl: url, scope: { kind: 'media', mediaKeys: keys } });
/** A post of two pictures with these links in its recipe. */
function gallery(links: Array<ReturnType<typeof linkFor>>, listing: Record<string, unknown> = {}) {
  const pictures = [picture('one'), picture('two')];
  return {
    pictures,
    item: post(true, { mediaItems: pictures }, { preview: links, ...listing }),
    read: { bundle: { ...recipe().bundle, resources: { items: links, sections: [] }, lockedPreview: { itemPreviews: links, itemCounts: { remix_link: links.length } } } },
  };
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

function mount(inView: RemixLinkInView | null = { id: 'post-1', media: null }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const held: { press: ReturnType<typeof usePlatformRemixPress> | null } = { press: null };
  function Host({ on }: { on: RemixLinkInView | null }) {
    held.press = usePlatformRemixPress(on);
    return null;
  }
  let tree!: renderer.ReactTestRenderer;
  const draw = (on: RemixLinkInView | null) => <QueryClientProvider client={client}><Host on={on} /></QueryClientProvider>;
  renderer.act(() => { tree = renderer.create(draw(inView)); });
  return { client, press: held.press!, turnTo: (on: RemixLinkInView | null) => renderer.act(() => tree.update(draw(on))) };
}

/** A read that answers when it is told to. */
function heldRead() {
  let answer!: (value: unknown) => void;
  api.getMarketplaceResourceDetail.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
  return (value: unknown) => answer(value);
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { id: 'viewer-1' };
  nav.focused = true;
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

  it('asks nothing about a post the reader has swiped from, or from under another screen', async () => {
    for (const leave of [
      ({ turnTo }: ReturnType<typeof mount>) => turnTo({ id: 'post-2', media: null }),
      ({ turnTo }: ReturnType<typeof mount>) => turnTo(null),
      ({ turnTo }: ReturnType<typeof mount>) => { nav.focused = false; turnTo({ id: 'post-1', media: null }); },
    ]) {
      nav.focused = true;
      const answer = heldRead();
      const screen = mount();
      const pressed = screen.press({ item: post(true), media: null });
      leave(screen);
      await vi.waitFor(() => expect(api.getMarketplaceResourceDetail).toHaveBeenCalled());
      answer(recipe());
      await expect(pressed).resolves.toBeNull();
      expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
    }
  });

  // Reviews of #1209: the question does not say which picture it is about.
  it('asks nothing about a picture the reader has left, unless its link is the same one', async () => {
    const apart = gallery([linkFor(LINK, ['one']), linkFor('https://remix.example.com/2', ['two'])]);
    let answer = heldRead();
    let screen = mount({ id: 'post-1', media: apart.pictures[0] });
    let pressed = screen.press({ item: apart.item, media: apart.pictures[0] });
    screen.turnTo({ id: 'post-1', media: apart.pictures[1] });
    answer(apart.read);
    await expect(pressed).resolves.toBeNull();
    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();

    const shared = gallery([linkFor(LINK, ['one', 'two'])]);
    answer = heldRead();
    screen = mount({ id: 'post-1', media: shared.pictures[0] });
    pressed = screen.press({ item: shared.item, media: shared.pictures[0] });
    screen.turnTo({ id: 'post-1', media: shared.pictures[1] });
    answer(shared.read);
    await pressed;
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  // Second review of #1209: the button is drawn for the picture under the finger, and the reel says
  // where it is only once the swipe has stopped. The press was dropped, with nothing said.
  it('answers a press made before the swipe to its picture has stopped, and not one from a third picture', async () => {
    const { item, pictures, read } = gallery([linkFor(LINK, ['two'])]);
    api.getMarketplaceResourceDetail.mockResolvedValue(read);
    await mount({ id: 'post-1', media: pictures[0] }).press({ item, media: pictures[1] });
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);

    const answer = heldRead();
    const screen = mount({ id: 'post-1', media: pictures[0] });
    const pressed = screen.press({ item, media: pictures[1] });
    screen.turnTo({ id: 'post-1', media: picture('three') });
    answer(read);
    await expect(pressed).resolves.toBeNull();
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('says nothing of a read that failed once the reader has left', async () => {
    let fail!: (error: Error) => void;
    api.getMarketplaceResourceDetail.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    const screen = mount();
    const pressed = screen.press({ item: post(true), media: null });
    screen.turnTo({ id: 'post-2', media: null });
    await vi.waitFor(() => expect(api.getMarketplaceResourceDetail).toHaveBeenCalled());
    fail(new Error('Network request failed'));
    await expect(pressed).resolves.toBeNull();
    expect(dialog.showErrorDialog).not.toHaveBeenCalled();
  });

  // Second review of #1209: with the Details page's own re-read stalled, the button turned for 76 s.
  it('ends within one wait of a claim that landed on a connection that then died, and says the recipe is theirs at once', async () => {
    vi.useFakeTimers();
    try {
      const before = readRecipeUnlockedNotice()?.id ?? 0;
      const { client, press } = mount();
      const recipeOf = postRecipeQuery(api as never, { postId: 'post-1', resourceId: 'bundle-1' }, 'viewer-1');
      client.setQueryData(recipeOf.queryKey, { bundle: { ...recipe().bundle, viewerCanAccess: false, resources: null } });
      // The page on screen, which reads again when the recipe is told to be old.
      const page = new QueryObserver(client, { ...recipeOf, retry: 1 });
      const leave = page.subscribe(() => undefined);
      api.getMarketplaceResourceDetail.mockImplementation(() => new Promise(() => undefined));
      let ended = false;
      const pressed = press({ item: post(false), media: null }).then(() => { ended = true; });
      await vi.advanceTimersByTimeAsync(100);
      expect(readRecipeUnlockedNotice()?.id ?? 0).toBeGreaterThan(before);
      await vi.advanceTimersByTimeAsync(PLATFORM_REMIX_WAIT_MS);
      expect(ended).toBe(true);
      await pressed;
      leave();
    } finally {
      vi.useRealTimers();
      api.getMarketplaceResourceDetail.mockReset();
    }
  });

  it('says there is no link on a picture none is for, before it sells or sends anyone to sign up', async () => {
    const { item, pictures } = gallery([linkFor(LINK, ['two'])], { viewerHasIt: false, accessMode: 'paid', priceLabel: '900 credits' });
    for (const user of [{ id: 'viewer-1' }, null]) {
      auth.user = user;
      await expect(mount().press({ item, media: pictures[0] })).resolves.toBeNull();
    }
    expect(dialog.showMessageDialog).toHaveBeenCalledTimes(2);
    expect(dialog.showMessageDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'No remix link here' }));
    expect(api.getMarketplaceResourceDetail).not.toHaveBeenCalled();
  });

  it('hands a signed-out reader to sign-up, or to what a paid recipe costs, and reads nothing', async () => {
    auth.user = null;
    await expect(mount().press({ item: post(false), media: null })).resolves.toEqual({ kind: 'sign-in' });
    await expect(mount().press({ item: post(false, {}, { accessMode: 'paid' }), media: null })).resolves.toEqual({ kind: 'locked', priceUsdCents: null });
    expect(api.unlockFreeBundle).not.toHaveBeenCalled();
    expect(api.getMarketplaceResourceDetail).not.toHaveBeenCalled();
  });

  it('settles a claim that never answered by a read of its own, not by one that left before it', async () => {
    const { client, press } = mount();
    const answerBefore = heldRead();
    void client.fetchQuery(postRecipeQuery(api as never, { postId: 'post-1', resourceId: 'bundle-1' }, 'viewer-1')).catch(() => undefined);
    api.unlockFreeBundle.mockRejectedValue(new Error('Network request failed'));
    const pressed = press({ item: post(false), media: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    answerBefore({ bundle: { ...recipe().bundle, viewerCanAccess: false, resources: null } });
    await expect(pressed).resolves.toBeNull();
    expect(dialog.showErrorDialog).not.toHaveBeenCalled();
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('never keeps the answer of a read that left before the claim', async () => {
    const { client, press } = mount();
    const answerBefore = heldRead();
    // The Details page's own first read, still out as the press is made.
    void client.fetchQuery(postRecipeQuery(api as never, { postId: 'post-1', resourceId: 'bundle-1' }, 'viewer-1')).catch(() => undefined);
    const pressed = press({ item: post(false), media: null });
    await vi.waitFor(() => expect(api.unlockFreeBundle).toHaveBeenCalled());
    // It answers only once the claim has landed and the press is reading again.
    await new Promise((resolve) => setTimeout(resolve, 20));
    answerBefore({ bundle: { ...recipe().bundle, viewerCanAccess: false, resources: null } });
    await expect(pressed).resolves.toBeNull();
    expect(api.getMarketplaceResourceDetail).toHaveBeenCalledTimes(2);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
    expect(client.getQueryData<ReturnType<typeof recipe>>(['post-resource-bundle', 'post-1', 'bundle-1', 'viewer-1'])?.bundle.viewerCanAccess).toBe(true);
  });

  it('runs one press on a post at a time, whichever button made it, and says so to them all', async () => {
    const answer = heldRead();
    const seen: boolean[] = [];
    function Button() {
      seen.push(useRemixLinkRunning('post-1'));
      return null;
    }
    renderer.act(() => { renderer.create(<Button />); });
    const reel = mount();
    const page = mount();
    let first!: Promise<unknown>;
    await renderer.act(async () => { first = reel.press({ item: post(true), media: null }); });
    expect(seen.at(-1)).toBe(true);
    await expect(page.press({ item: post(true), media: null })).resolves.toBeNull();
    // Another post's is its own.
    await reel.press({ item: post(true, { id: 'post-9', details: { unlock: { postId: 'post-9', resourceId: 'bundle-9' } } }), media: null });
    expect(seen.at(-1)).toBe(true);
    await renderer.act(async () => { answer(recipe()); await first; });
    expect(seen.at(-1)).toBe(false);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('keeps a site\'s name in one piece where the phone wraps the question', async () => {
    api.getMarketplaceResourceDetail.mockResolvedValue(recipe('https://my-remix.example.com/x'));
    await mount().press({ item: post(true), media: null });
    expect(dialog.showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Remix on my-\u2060remix.example.com?',
      message: 'This opens my-\u2060remix.example.com, outside Magic Booklet.',
    }));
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
