import { describe, expect, it, vi } from 'vitest';

import { buildImmersiveShowcaseItems, type ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { PLATFORM_REMIX_WAIT_MS, pressPlatformRemix } from '@/lib/platform-remix-press';
import {
  getPlatformRemixDetailsLabel,
  getPlatformRemixDetailsSpoken,
  getPlatformRemixRailButton,
  platformRemixFor,
  remixLinkRowOf,
} from '@/lib/platform-remix-view-model';
import type { MarketplaceResourceDetail, ShowcaseFeedItem } from '@/lib/types';
import { applyBundleUnlockToItem } from '@/lib/unlock-cache';
import { getViewerActionLabel, getViewerActionSlots } from '@/lib/viewer-actions';

const HIGGSFIELD = 'https://higgsfield.ai/share/made-up-id';

function media(key: string, index = 0) {
  return {
    id: key, mediaKey: key, url: `https://cdn.test/${key}.jpg`, mediaKind: 'image', contentType: null, originalName: null,
    width: 800, height: 1000, durationSeconds: null, sortOrder: index,
  };
}

function link(url = HIGGSFIELD, keys: string[] = []) {
  return {
    id: `link-${url}`, type: 'remix_link', title: 'Remix link', externalUrl: url, sortOrder: 0,
    scope: keys.length > 0 ? { kind: 'media', mediaKeys: keys } : { kind: 'all' },
  };
}

function preview(items: Array<ReturnType<typeof link>>) {
  return {
    itemPreviews: items.map(({ id, type, title, scope }) => ({ id, type, title, scope })),
    itemCounts: { remix_link: items.length },
  };
}

/** A post of media made on another platform, as the feed lists it. */
function madeElsewhere(overrides: Record<string, unknown> = {}, asset: Record<string, unknown> | null = {}) {
  return {
    id: 'post-1', generationId: null, title: 'Neon rider', prompt: '', body: '', description: '', category: 'image',
    postFormat: 'media', mediaUrl: 'https://cdn.test/one.jpg', mediaKind: 'image', mediaItems: [media('one')],
    creator: { id: 'creator-1', username: 'luna', name: 'Luna', avatar: null },
    saveCount: 0, remixCount: 0, commentCount: 0, isSaved: false, canRemix: false,
    remixCapability: 'unsupported', remixTarget: null, sourceTool: 'Higgsfield', visibility: 'public', createdAt: null,
    asset: asset && {
      id: 'bundle-1', postId: 'post-1', title: 'Recipe', accessMode: 'free', priceUsdCents: 0, previewText: '',
      allowRemix: false, resourceKinds: ['link'], lockedPreview: preview([link()]), itemCounts: { remix_link: 1 }, ...asset,
    },
    ...overrides,
  } as unknown as ShowcaseFeedItem;
}

function read(item: ShowcaseFeedItem, viewer: string | null = 'viewer-1'): ImmersivePreviewItem {
  return buildImmersiveShowcaseItems('showcase-feed', [item], viewer)[0];
}

function recipe(overrides: Record<string, unknown> = {}, items = [link()]) {
  return {
    id: 'bundle-1', postId: 'post-1', title: 'Recipe', status: 'published', accessMode: 'free', priceUsdCents: 0,
    viewerCanAccess: true, viewerIsOwner: false, viewerHasPurchased: true, purchasedRevision: null,
    resources: { items, sections: [] }, lockedPreview: preview(items), ...overrides,
  } as unknown as MarketplaceResourceDetail;
}

describe('which posts have a Remix on the platform that made them', () => {
  it('offers a free, a paid and a held recipe\'s link, each as itself', () => {
    expect(platformRemixFor({ item: read(madeElsewhere()), media: null })).toEqual({ kind: 'free-recipe' });
    const paid = read(madeElsewhere({}, { accessMode: 'paid', priceUsdCents: 900 }));
    expect(platformRemixFor({ item: paid, media: null })).toEqual({ kind: 'paid-recipe' });
    expect(platformRemixFor({ item: read(madeElsewhere({}, { viewerHasUnlocked: true })), media: null })).toEqual({ kind: 'read' });
  });

  it('gives the creator their own link: the listing never says they unlocked it', () => {
    expect(platformRemixFor({ item: read(madeElsewhere(), 'creator-1'), media: null })).toEqual({ kind: 'read' });
  });

  it('offers none where there is no link, no recipe, or the server does not call it made elsewhere', () => {
    const none = [
      madeElsewhere({}, null),
      madeElsewhere({}, { lockedPreview: preview([]), itemCounts: {} }),
      // Remixes switched off, a creation since deleted, or a mature post.
      madeElsewhere({ remixCapability: 'none' }),
      // An older server says nothing.
      madeElsewhere({ remixCapability: undefined }),
      madeElsewhere({ generationId: 'gen-1', canRemix: true, remixCapability: 'public' }),
    ];
    for (const post of none) {
      const item = read(post);
      expect(platformRemixFor({ item, media: null })).toBeNull();
      expect(item.availableActions).not.toContain('platform-remix');
    }
  });

  it('keeps a held link of one picture off the others, before and after its recipe is read', () => {
    const post = madeElsewhere(
      { mediaItems: [media('one'), media('two', 1)] },
      { viewerHasUnlocked: true, lockedPreview: preview([link(HIGGSFIELD, ['two'])]) },
    );
    const item = read(post);
    const [one, two] = item.mediaItems;
    expect(platformRemixFor({ item, media: one })).toBeNull();
    expect(platformRemixFor({ item, media: two })).toEqual({ kind: 'read' });
    const bundle = recipe({}, [link(HIGGSFIELD, ['two'])]);
    expect(platformRemixFor({ item, media: one, bundle })).toBeNull();
    expect(platformRemixFor({ item, media: two, bundle })).toMatchObject({ kind: 'open', site: 'Higgsfield' });
  });

  it('keeps a buyer\'s link once the creator unlisted the recipe, and the creator\'s own only while it is offered', () => {
    const unlisted = read(madeElsewhere({}, null));
    expect(platformRemixFor({ item: unlisted, media: null, bundle: recipe() })).toMatchObject({ kind: 'open' });
    expect(platformRemixFor({ item: unlisted, media: null, bundle: recipe({ viewerIsOwner: true }) })).toBeNull();
  });

  it('reads the version a buyer took where the creator has since taken the link out', () => {
    const bundle = recipe({ resources: { items: [], sections: [] }, purchasedRevision: { resources: { items: [link()], sections: [] } } });
    expect(platformRemixFor({ item: read(madeElsewhere()), media: null, bundle })).toMatchObject({ kind: 'open', host: 'higgsfield.ai' });
  });

  it('turns to the held link once the unlock is patched into the lists', () => {
    const item = read(applyBundleUnlockToItem(madeElsewhere(), 'post-1'));
    expect(platformRemixFor({ item, media: null })).toEqual({ kind: 'read' });
  });
});

describe('the reel\'s button', () => {
  it('is the rail\'s one filled button, and never a creation\'s Remix', () => {
    const item = read(madeElsewhere());
    expect(item.availableActions).toContain('platform-remix');
    expect(item.availableActions).not.toContain('recreate');
    expect(item.availableActions).not.toContain('unlock-remix');
    expect(getViewerActionSlots(item).at(-1)).toMatchObject({ id: 'create', action: 'platform-remix', label: 'Remix link', tone: 'primary' });
    expect(getViewerActionLabel('platform-remix', 'showcase')).toBe('Remix link');
  });

  it('says it is a link, or the price with a lock, and what a press does', () => {
    expect(getPlatformRemixRailButton(read(madeElsewhere()), null)).toEqual({
      label: 'Remix link',
      locked: false,
      disabled: false,
      accessibilityLabel: 'Remix link · Free. Gets the free recipe of Neon rider, which holds a link to remix it on another site',
    });
    const paid = read(madeElsewhere({}, { accessMode: 'paid', priceUsdCents: 900 }));
    expect(getPlatformRemixRailButton(paid, null)).toMatchObject({ label: '900 credits', locked: true });
    expect(getPlatformRemixRailButton(read(madeElsewhere({}, { viewerHasUnlocked: true })), null)).toMatchObject({
      label: 'Remix link', locked: false, accessibilityLabel: 'Remix link of Neon rider, to remix it on another site',
    });
  });

  it('keeps its place, taking no press, on a picture no link is for', () => {
    const item = read(madeElsewhere(
      { mediaItems: [media('one'), media('two', 1)] },
      { lockedPreview: preview([link(HIGGSFIELD, ['two'])]) },
    ));
    expect(getPlatformRemixRailButton(item, item.mediaItems[0])).toMatchObject({ label: 'Remix link', disabled: true });
    expect(getPlatformRemixRailButton(item, item.mediaItems[1])).toMatchObject({ disabled: false });
  });
});

describe('the Details page\'s button', () => {
  const item = read(madeElsewhere());
  const say = (bundle?: MarketplaceResourceDetail, from = item) => getPlatformRemixDetailsLabel(
    platformRemixFor({ item: from, media: null, bundle }), from, bundle,
  );

  it('names a platform it knows, and leaves any other site to the question that names it whole', () => {
    expect(say(recipe())).toBe('Remix on Higgsfield');
    // A host drawn on a button could break over two lines, or be cut, and read as another site's.
    expect(say(recipe({}, [link('https://remix.example.com/x')]))).toBe('Remix link');
    expect(say(recipe({}, [link('https://higgsfield.ai.evil.example/x')]))).toBe('Go to remix link');
  });

  it('speaks the words it draws first, so a voice command that says them finds it', () => {
    const cases = [
      [item, recipe()],
      [item, recipe({}, [link('https://remix.example.com/x')])],
      [item, recipe({}, [link('https://higgsfield.ai.evil.example/x')])],
      [item, undefined],
      [read(madeElsewhere({}, { viewerHasUnlocked: true })), undefined],
      [read(madeElsewhere({}, { accessMode: 'paid', priceUsdCents: 900 })), undefined],
      [item, recipe({ accessMode: 'paid', priceUsdCents: 1200, viewerCanAccess: false, resources: null })],
    ] as const;
    for (const [from, bundle] of cases) {
      const remix = platformRemixFor({ item: from, media: null, bundle })!;
      expect(getPlatformRemixDetailsSpoken(remix, from, bundle).startsWith(say(bundle, from)!)).toBe(true);
    }
  });

  it('says the price before the recipe is had, the recipe\'s own once it is read', () => {
    expect(say()).toBe('Remix link · Free');
    const paid = read(madeElsewhere({}, { accessMode: 'paid', priceUsdCents: 900 }));
    expect(say(undefined, paid)).toBe('Remix link · 900 credits');
    const repriced = recipe({ accessMode: 'paid', priceUsdCents: 1200, viewerCanAccess: false, resources: null });
    expect(say(repriced, paid)).toBe('Remix link · 1,200 credits');
  });
});

describe('a press', () => {
  const press = (over: Partial<Parameters<typeof pressPlatformRemix>[0]> = {}) => {
    const calls = {
      claim: vi.fn(async () => ({ success: true, free: true }) as { success: boolean; alreadyPurchased?: boolean }),
      readRecipe: vi.fn(async () => recipe()),
      onRecipeTaken: vi.fn(async () => undefined),
    };
    const args = { item: read(madeElsewhere()), media: null, ...calls, ...over };
    return { result: pressPlatformRemix(args), calls: args as typeof args & typeof calls };
  };
  const failure = (status?: number) => Object.assign(new Error('Request failed'), status === undefined ? {} : { status });

  it('takes a free recipe, then says which site its link opens', async () => {
    const { result, calls } = press();
    await expect(result).resolves.toMatchObject({ kind: 'open', url: HIGGSFIELD, site: 'Higgsfield' });
    expect(calls.claim).toHaveBeenCalledTimes(1);
    expect(calls.onRecipeTaken).toHaveBeenCalledTimes(1);
  });

  it('takes nothing for a recipe already held, and says nothing of one held all along', async () => {
    const held = press({ item: read(madeElsewhere({}, { viewerHasUnlocked: true })) });
    await expect(held.result).resolves.toMatchObject({ kind: 'open' });
    expect(held.calls.claim).not.toHaveBeenCalled();

    const again = press({ claim: vi.fn(async () => ({ success: true, alreadyPurchased: true })) });
    await expect(again.result).resolves.toMatchObject({ kind: 'open' });
    expect(again.calls.onRecipeTaken).toHaveBeenCalledWith({ justTaken: false });
  });

  const PAID = { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, resources: null } as const;
  const listedPaid = () => read(madeElsewhere({}, { accessMode: 'paid', priceUsdCents: 900 }));

  it('never spends: a paid recipe is answered as locked, whatever the list said', async () => {
    const paid = press({ item: listedPaid(), readRecipe: vi.fn(async () => recipe(PAID)) });
    await expect(paid.result).resolves.toEqual({ kind: 'locked', priceUsdCents: 900 });
    expect(paid.calls.claim).not.toHaveBeenCalled();

    const stale = press({
      item: read(madeElsewhere({}, { viewerHasUnlocked: true })),
      readRecipe: vi.fn(async () => recipe(PAID)),
    });
    await expect(stale.result).resolves.toEqual({ kind: 'locked', priceUsdCents: 900 });
  });

  // Reviews of #1209: the list a button is drawn from can be a week old.
  it('sells no recipe whose link its creator has taken out since the list was read', async () => {
    const { result } = press({ item: listedPaid(), readRecipe: vi.fn(async () => recipe(PAID, [])) });
    await expect(result).resolves.toEqual({ kind: 'gone' });
  });

  it('takes a recipe that has become free since the list was read', async () => {
    const readRecipe = vi.fn()
      .mockResolvedValueOnce(recipe({ viewerCanAccess: false, resources: null }))
      .mockResolvedValue(recipe());
    const { result, calls } = press({ item: listedPaid(), readRecipe });
    await expect(result).resolves.toMatchObject({ kind: 'open' });
    expect(calls.claim).toHaveBeenCalledTimes(1);
  });

  it('answers from the recipe as it is now where the claim is refused: priced since, or withdrawn', async () => {
    const priced = press({ claim: vi.fn(async () => { throw failure(400); }), readRecipe: vi.fn(async () => recipe(PAID)) });
    await expect(priced.result).resolves.toEqual({ kind: 'locked', priceUsdCents: 900 });
    expect(priced.calls.readRecipe).toHaveBeenCalledWith({ fresh: true });
    expect(priced.calls.onRecipeTaken).not.toHaveBeenCalled();
    const withdrawn = press({
      claim: vi.fn(async () => { throw failure(404); }),
      readRecipe: vi.fn(async () => { throw failure(404); }),
    });
    await expect(withdrawn.result).resolves.toEqual({ kind: 'gone' });
  });

  it('starts from the recipe the page has read, not from the older list', async () => {
    // A link added to a free recipe after the list was read: the page draws the button, the list knows of none.
    const item = read(madeElsewhere({}, { lockedPreview: preview([]), itemCounts: {} }));
    const { result, calls } = press({ item, bundle: recipe({ viewerCanAccess: false, resources: null }) });
    await expect(result).resolves.toMatchObject({ kind: 'open' });
    expect(calls.claim).toHaveBeenCalledTimes(1);
  });

  it('never offers a recipe again, or calls it failed, once it has been paid for', async () => {
    const unread = press({ item: listedPaid(), afterUnlock: true, readRecipe: vi.fn(async () => { throw failure(); }) });
    await expect(unread.result).rejects.toThrow('The recipe is yours, but it could not be opened here. Try again.');
    const behind = press({ item: listedPaid(), afterUnlock: true, readRecipe: vi.fn(async () => recipe(PAID)) });
    await expect(behind.result).rejects.toThrow('The recipe is yours, but it could not be opened here. Try again.');
    expect(behind.calls.claim).not.toHaveBeenCalled();
  });

  // Second review of #1209: only the claim and the read had the limit, and what stood between them did not.
  it('is held up by nothing the caches do once the recipe is theirs', async () => {
    const failed = press({ onRecipeTaken: vi.fn(async () => { throw new Error('refresh failed'); }) });
    await expect(failed.result).resolves.toMatchObject({ kind: 'open' });
    vi.useFakeTimers();
    try {
      const stalled = press({ onRecipeTaken: vi.fn(() => new Promise<void>(() => undefined)) });
      await vi.advanceTimersByTimeAsync(PLATFORM_REMIX_WAIT_MS);
      await expect(stalled.result).resolves.toMatchObject({ kind: 'open' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('knows which version of the recipe holds a link a page leads to', () => {
    const item = read(madeElsewhere({}, { viewerHasUnlocked: true }));
    const now = recipe();
    expect(remixLinkRowOf(platformRemixFor({ item, media: null, bundle: now }), now)).toEqual({ url: HIGGSFIELD, version: 'current' });
    const taken = recipe({ resources: { items: [], sections: [] }, purchasedRevision: { resources: { items: [link()], sections: [] } } });
    expect(remixLinkRowOf(platformRemixFor({ item, media: null, bundle: taken }), taken)).toEqual({ url: HIGGSFIELD, version: 'taken' });
    expect(remixLinkRowOf({ kind: 'read' }, now)).toBeNull();
    expect(remixLinkRowOf(null, now)).toBeNull();
  });

  it('waits fifteen seconds for each answer, then settles or says so', async () => {
    vi.useFakeTimers();
    try {
      const silent = () => new Promise<never>(() => undefined);
      const dead = press({ item: read(madeElsewhere({}, { viewerHasUnlocked: true })), readRecipe: vi.fn(silent) });
      const said = expect(dead.result).rejects.toThrow('No answer. Check your connection and try again.');
      await vi.advanceTimersByTimeAsync(PLATFORM_REMIX_WAIT_MS);
      await said;
      const slowClaim = press({ claim: vi.fn(silent) });
      await vi.advanceTimersByTimeAsync(PLATFORM_REMIX_WAIT_MS);
      await expect(slowClaim.result).resolves.toMatchObject({ kind: 'open' });
      expect(slowClaim.calls.readRecipe).toHaveBeenNthCalledWith(1, { fresh: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles a claim that never answered by reading the recipe, and never calls it failed', async () => {
    for (const status of [undefined, 0, 503]) {
      const landed = press({ claim: vi.fn(async () => { throw failure(status); }) });
      await expect(landed.result).resolves.toMatchObject({ kind: 'open' });
      expect(landed.calls.onRecipeTaken).toHaveBeenCalledWith({ justTaken: true });
      // Read afresh: an answer kept from before the claim says nothing of whether it landed.
      expect(landed.calls.readRecipe).toHaveBeenNthCalledWith(1, { fresh: true });
    }
    const unread = press({
      claim: vi.fn(async () => { throw failure(); }),
      readRecipe: vi.fn(async () => { throw failure(); }),
    });
    await expect(unread.result).rejects.toThrow('Could not confirm the recipe was taken. Try again.');
    const notTaken = press({
      claim: vi.fn(async () => { throw failure(); }),
      readRecipe: vi.fn(async () => recipe({ viewerCanAccess: false, resources: null })),
    });
    await expect(notTaken.result).rejects.toThrow('Could not confirm the recipe was taken. Try again.');
  });

  it('gives the server\'s own words for a claim it refused, and says a taken recipe is taken', async () => {
    const refused = press({ claim: vi.fn(async () => { throw failure(403); }) });
    await expect(refused.result).rejects.toThrow('Request failed');
    expect(refused.calls.readRecipe).not.toHaveBeenCalled();
    const unread = press({ readRecipe: vi.fn(async () => { throw failure(); }) });
    await expect(unread.result).rejects.toThrow('The recipe is yours, but it could not be opened here. Try again.');
  });

  it('leads to a link it will not name, and says when the link has gone', async () => {
    const unnamed = press({ readRecipe: vi.fn(async () => recipe({}, [link('https://kling.ai-app.example.com/x')])) });
    await expect(unnamed.result).resolves.toMatchObject({ kind: 'in-recipe' });
    const gone = press({ readRecipe: vi.fn(async () => recipe({}, [])) });
    await expect(gone.result).resolves.toEqual({ kind: 'gone' });
  });

  it('takes and reads nothing on a picture no link is for', async () => {
    const item = read(madeElsewhere(
      { mediaItems: [media('one'), media('two', 1)] },
      { lockedPreview: preview([link(HIGGSFIELD, ['two'])]) },
    ));
    const { result, calls } = press({ item, media: item.mediaItems[0] });
    await expect(result).resolves.toEqual({ kind: 'gone' });
    expect(calls.claim).not.toHaveBeenCalled();
    expect(calls.readRecipe).not.toHaveBeenCalled();
  });
});
