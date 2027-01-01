import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ShowcaseDetailEngagementRow from '@/app/showcase/[id]/ShowcaseDetailEngagementRow';
import { getPlatformRemixLabels, getPlatformRemixOffer } from '@/app/showcase/[id]/recipe-panel-props';
import type { PostResourceBundleLockedPreview } from '@/lib/post-resource-bundles';
import { trackProductEvent } from '@/lib/product-analytics';
import { requestShowcaseRemix } from '@/lib/showcase-remix-client';

// Owner, 2026-12-24: a post of media made elsewhere (Higgsfield, Midjourney) has no creation of ours,
// so the post page drew no Remix at all. Where its recipe holds a remix link, that link is its Remix:
// "Remix on Higgsfield" for whoever has the recipe, "Remix link · Free" (or its price) for everyone else.

const routerMock = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const useAuthMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => useAuthMock() }));
vi.mock('@/components/PublicShareButton', () => ({ default: () => <button type="button">Share</button> }));
vi.mock('@/lib/product-analytics', () => ({ trackProductEvent: vi.fn() }));
vi.mock('@/lib/showcase-remix-client', () => ({
  requestShowcaseRemix: vi.fn(async () => ({ redirectTo: '/create-image?remix=1' })),
}));

const LINK = 'https://higgsfield.ai/share/abc';
const OPEN = { kind: 'open' as const, url: LINK, host: 'higgsfield.ai', site: 'Higgsfield', platform: 'higgsfield' };
const FREE_NAME = 'Remix link · Free. Gets the free recipe of Made on Higgsfield, which holds a link to remix it on another site';

const lockedPreview: PostResourceBundleLockedPreview = {
  resourceKinds: ['remix'],
  attachmentPreviews: [],
  itemCounts: { remix_link: 1 },
  itemPreviews: [{ type: 'remix_link', title: 'Remix link', role: 'other', remixUse: 'none' }],
  hasPrompt: false,
  hasNotes: false,
  hasWorkflow: false,
  hasRemix: true,
  updatedAt: '2026-12-24T10:00:00.000Z',
};

/** A free recipe of one remix link, as a visitor's read tells it: the link itself is not sent. */
const lockedBundle = {
  status: 'published' as const,
  retiredAt: null,
  accessMode: 'free' as const,
  priceUsdCents: 0,
  viewerCanAccess: false,
  viewerIsOwner: false,
  resources: null,
  purchasedRevision: null,
  lockedPreview,
};

const remixLinkItem = {
  type: 'remix_link' as const,
  role: 'other' as const,
  sectionId: null as string | null,
  title: 'Remix link',
  description: null,
  textContent: null,
  externalUrl: LINK,
  storagePath: null,
  contentType: null,
  sizeBytes: null,
  workflowSnapshot: null,
  sortOrder: 0,
  isPrimary: false,
  remixUse: 'none' as const,
};

const heldResources = {
  promptText: '',
  notesMarkdown: '',
  workflowShareUrl: null,
  workflowSnapshot: null,
  attachments: [],
  allowRemix: false,
  sections: [],
  items: [remixLinkItem],
};

/** The same recipe once the reader has it. */
const heldBundle = { ...lockedBundle, viewerCanAccess: true, resources: heldResources };

const onPicture = (key: string) => ({ kind: 'media' as const, mediaKeys: [key] });

describe('getPlatformRemixOffer', () => {
  it('opens the recipe\'s remix link for a viewer who has the recipe, and for its creator', () => {
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: heldBundle })).toEqual({
      remix: OPEN,
      recipeRemix: null,
      label: 'Remix on Higgsfield',
    });
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...heldBundle, viewerCanAccess: false, viewerIsOwner: true },
    }).remix?.kind).toBe('open');
  });

  it('offers it with the recipe to a viewer without it, at the recipe\'s price', () => {
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: lockedBundle })).toEqual({
      remix: { kind: 'free-recipe' },
      recipeRemix: { access: 'free', priceLabel: 'Free' },
      label: 'Remix link · Free',
    });
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...lockedBundle, accessMode: 'paid', priceUsdCents: 900 },
    })).toEqual({
      remix: { kind: 'paid-recipe' },
      recipeRemix: { access: 'paid', priceLabel: '900 credits' },
      label: 'Remix link · 900 credits',
    });
  });

  // Review of #1180: offered with the recipe wherever the recipe counts a remix link, and drawn
  // afterwards only for a link the button names, the Remix went once a viewer had paid for it.
  it('leads to the recipe where the viewer has it and its link is one the button will not name', () => {
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: {
        ...heldBundle,
        accessMode: 'paid',
        priceUsdCents: 900,
        resources: { ...heldResources, items: [{ ...remixLinkItem, externalUrl: 'https://192.168.1.10/x' }] },
      },
    })).toEqual({ remix: { kind: 'in-recipe', url: 'https://192.168.1.10/x', version: 'current' }, recipeRemix: null, label: 'Go to remix link' });
  });

  const perPictureItems = [
    { ...remixLinkItem, externalUrl: 'https://one.example.com/a', scope: onPicture('media-1') },
    { ...remixLinkItem, externalUrl: 'https://two.example.com/b', scope: onPicture('media-2') },
  ];

  // Review of #1180: the first link that read was opened whatever picture was in view.
  it('opens the remix link of the picture in view, never another picture\'s', () => {
    const bundle = { ...heldBundle, resources: { ...heldResources, items: perPictureItems } };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-2' }).remix).toMatchObject({ kind: 'open', host: 'two.example.com' });
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-1' }).remix).toMatchObject({ kind: 'open', host: 'one.example.com' });
    // A picture no link is for has no Remix, before the recipe is had and after.
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-3' }).remix).toBeNull();
  });

  // Second review of #1180: without the recipe the Remix was offered, and sold, on every picture.
  // Everyone is told which pictures a recipe's items are for, so the offer follows the picture.
  it('offers the Remix with the recipe only on a picture a link is for', () => {
    const bundle = {
      ...lockedBundle,
      accessMode: 'paid' as const,
      priceUsdCents: 900,
      lockedPreview: {
        ...lockedPreview,
        itemCounts: { remix_link: 2 },
        itemPreviews: perPictureItems.map((item) => ({ type: item.type, title: 'Remix link', role: 'other' as const, remixUse: 'none' as const, scope: item.scope })),
      },
    };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-1' }).recipeRemix).toEqual({ access: 'paid', priceLabel: '900 credits' });
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-3' })).toEqual({ remix: null, recipeRemix: null, label: null });
  });

  // Second review of #1180: the recipe's panel shows a card under its own pictures first. A link
  // with no pictures of its own, in a card for picture 1, was opened on picture 2.
  it('reads a link in a card for chosen pictures as those pictures\' link', () => {
    const bundle = {
      ...heldBundle,
      resources: {
        ...heldResources,
        sections: [{ id: 'card-1', title: 'Picture one', kind: 'scene' as const, description: null, scope: onPicture('media-1'), sortOrder: 0 }],
        items: [{ ...remixLinkItem, sectionId: 'card-1', scope: { kind: 'all' as const } }],
      },
    };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-1' }).remix).toMatchObject({ kind: 'open', host: 'higgsfield.ai' });
    // Never opened on picture 2. Everyone was told the item is the whole post's (its card is not
    // told to a viewer without the recipe), so the Remix was offered there: it leads to the link in
    // the recipe, where it went once the recipe was theirs (third review of #1180).
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-2' }).remix).toEqual({ kind: 'in-recipe', url: LINK, version: 'current' });
    // Where everyone was told the item is picture 1's, picture 2 was offered nothing and has nothing.
    const toldForOne = {
      ...bundle,
      lockedPreview: {
        ...lockedPreview,
        itemPreviews: [{ type: 'remix_link' as const, title: 'Remix link', role: 'other' as const, remixUse: 'none' as const, scope: onPicture('media-1') }],
      },
    };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: toldForOne, mediaKey: 'media-2' }).remix).toBeNull();
  });

  // Second review of #1180: only the recipe as it now stands was read, so a buyer lost the Remix
  // they bought when its creator later took the link out, though the panel still shows them the
  // version they hold.
  it('keeps a buyer\'s Remix from the version they bought, and gives the creator the recipe as it stands', () => {
    const changed = {
      ...heldBundle,
      accessMode: 'paid' as const,
      priceUsdCents: 900,
      resources: { ...heldResources, items: [] },
      purchasedRevision: { resources: heldResources },
    };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: changed }).remix).toMatchObject({ kind: 'open', host: 'higgsfield.ai' });
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...changed, viewerCanAccess: false, viewerIsOwner: true },
    }).remix).toBeNull();
  });

  // Second review of #1180: the creator was shown the named link for a recipe nobody else is
  // offered, one not out yet or one they have withdrawn. Whoever took it keeps theirs.
  it('gives the creator a Remix only while their recipe is offered to everyone else', () => {
    const own = { ...heldBundle, viewerCanAccess: false, viewerIsOwner: true };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: own }).remix?.kind).toBe('open');
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: { ...own, status: 'draft' } }).remix).toBeNull();
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: { ...own, retiredAt: '2026-12-24T10:00:00.000Z' } }).remix).toBeNull();
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...heldBundle, retiredAt: '2026-12-24T10:00:00.000Z' },
    }).remix?.kind).toBe('open');
  });

  it('is none on a post with a Remix of its own, with no recipe, or whose recipe holds no remix link', () => {
    const none = { remix: null, recipeRemix: null, label: null };
    expect(getPlatformRemixOffer({ madeElsewhere: false, bundle: heldBundle })).toEqual(none);
    expect(getPlatformRemixOffer({ madeElsewhere: false, bundle: lockedBundle })).toEqual(none);
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: null })).toEqual(none);
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...lockedBundle, lockedPreview: { ...lockedPreview, itemCounts: { prompt: 1 }, itemPreviews: [] } },
    })).toEqual(none);
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...heldBundle, resources: { ...heldResources, items: [] } },
    })).toEqual(none);
  });
});

// Second review of #1180: the held "Remix" grew into "Remix on Higgsfield" when a reader's own read
// of the recipe landed, and Save, Comment and Share moved about 109 px under the pointer. The row
// is told everything its Remix can say, and holds one width for it.
describe('getPlatformRemixLabels', () => {
  it('lists what the Remix says before the link is read, with the name it is likely to say', () => {
    expect(getPlatformRemixLabels({ madeElsewhere: true, bundle: lockedBundle, mediaKeys: ['media-1'], madeWith: 'Higgsfield' }))
      .toEqual(['Remix', 'Remix link · Free', 'Remix on Higgsfield']);
    // A tool with no site of its own gives nothing to hold room for.
    expect(getPlatformRemixLabels({ madeElsewhere: true, bundle: lockedBundle, mediaKeys: [], madeWith: 'My own rig' }))
      .toEqual(['Remix', 'Remix link · Free']);
    // By any name the catalog keeps for the tool: "Runway ML" is Runway.
    expect(getPlatformRemixLabels({ madeElsewhere: true, bundle: lockedBundle, mediaKeys: [], madeWith: 'Runway ML' }))
      .toContain('Remix on Runway');
    // By the stored name first, where that is a site's own: asked by the tool first, a post made
    // with Magnific held room for "Freepik" and the box grew 7 px at the read (fourth review of #1180).
    const magnific = getPlatformRemixLabels({ madeElsewhere: true, bundle: lockedBundle, mediaKeys: [], madeWith: 'Magnific' });
    expect(magnific).toContain('Remix on Magnific');
    // And for every site of the tool, since the link can be at any of them (fifth review: a post
    // typed "Luma" held no room for "Luma Dream Machine", 90 px wider).
    expect(magnific).toContain('Remix on Freepik');
    const luma = getPlatformRemixLabels({ madeElsewhere: true, bundle: lockedBundle, mediaKeys: [], madeWith: 'Luma' });
    expect(luma).toEqual(expect.arrayContaining(['Remix on Luma', 'Remix on Luma Dream Machine']));
  });

  it('lists what it says on each picture once the recipe is the viewer\'s', () => {
    const bundle = {
      ...heldBundle,
      resources: {
        ...heldResources,
        items: [
          { ...remixLinkItem, scope: onPicture('media-1') },
          { ...remixLinkItem, externalUrl: 'https://192.168.1.10/x', scope: onPicture('media-2') },
        ],
      },
    };
    expect(getPlatformRemixLabels({ madeElsewhere: true, bundle, mediaKeys: ['media-1', 'media-2', 'media-3'], madeWith: 'Higgsfield' }))
      .toEqual(['Remix', 'Remix link · Free', 'Remix on Higgsfield', 'Go to remix link']);
  });

  // Third review of #1180: the list held only what the Remix said in the viewer's present state, so
  // it changed when their read landed. On a paid recipe "Remix link · 900 credits" left it and the
  // box lost about 20 px, moving Save with no press. The offer and the held word stay in the list
  // whoever is looking, so a read can only add to it.
  it('never loses a label when a reader\'s own read of the recipe lands', () => {
    const paid = { accessMode: 'paid' as const, priceUsdCents: 900 };
    const before = getPlatformRemixLabels({
      madeElsewhere: true, bundle: { ...lockedBundle, ...paid }, mediaKeys: ['media-1'], madeWith: 'Higgsfield',
    });
    expect(before).toEqual(['Remix', 'Remix link · 900 credits', 'Remix on Higgsfield']);
    for (const viewer of [{ viewerCanAccess: true }, { viewerCanAccess: false, viewerIsOwner: true }]) {
      const after = getPlatformRemixLabels({
        madeElsewhere: true, bundle: { ...heldBundle, ...paid, ...viewer }, mediaKeys: ['media-1'], madeWith: 'Higgsfield',
      });
      // The link is at the site of the tool the post names: the list, and so the box, is the same.
      expect(after).toEqual(before);
    }
    // A link to another site is the one thing not known before the read: the list grows by its name.
    const elsewhere = getPlatformRemixLabels({
      madeElsewhere: true,
      bundle: { ...heldBundle, ...paid, resources: { ...heldResources, items: [{ ...remixLinkItem, externalUrl: 'https://someone.example.com/x' }] } },
      mediaKeys: ['media-1'],
      madeWith: 'Higgsfield',
    });
    expect(new Set(elsewhere)).toEqual(new Set([...before, 'Remix on someone.example.com']));
    expect(elsewhere).toHaveLength(before.length + 1);
  });

  it('is empty on a post with no such Remix, whatever tool it names', () => {
    expect(getPlatformRemixLabels({ madeElsewhere: false, bundle: heldBundle, mediaKeys: [], madeWith: 'Higgsfield' })).toEqual([]);
    expect(getPlatformRemixLabels({ madeElsewhere: true, bundle: null, mediaKeys: ['media-1'], madeWith: 'Higgsfield' })).toEqual([]);
  });
});

function rowProps(overrides: Partial<Parameters<typeof ShowcaseDetailEngagementRow>[0]> = {}) {
  return {
    postId: 'post-1',
    generationId: null,
    title: 'Made on Higgsfield',
    shareDescription: 'A description.',
    canRemix: false,
    saveCount: 0,
    commentCount: 0,
    remixCount: 0,
    shareVisitCount: 0,
    showComments: true,
    ...overrides,
  };
}

const freeOffer = { recipeRemix: { access: 'free' as const, priceLabel: 'Free' }, platformRemix: { kind: 'free-recipe' as const } };

/** A stand-in for `fetch` whose recipe read answers what each test gives it, in turn. */
function stubFetch(reads: Array<() => Promise<Response> | Response> = [], unlock?: () => Promise<Response> | Response) {
  const queue = [...reads];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/showcase/saved-state')) return { ok: true, json: async () => [] } as Response;
    if (url.endsWith('/unlock-free')) {
      return unlock ? unlock() : { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
    }
    if (url.includes('/resource-bundle?absent=none')) {
      const next = queue.shift();
      return next ? next() : { ok: true, status: 200, json: async () => ({ bundle: heldBundle }) } as Response;
    }
    return { ok: true, json: async () => ({}) } as Response;
  }));
}

describe('the post page\'s Remix on the platform that made the post', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: { id: 'viewer-1' }, session: { access_token: 'token-1' } });
    stubFetch();
    vi.stubGlobal('open', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('is a link that names the site and opens it in a new tab', () => {
    render(<ShowcaseDetailEngagementRow {...rowProps({ platformRemix: OPEN })} />);

    const remix = screen.getByRole('link', { name: 'Remix on Higgsfield, at higgsfield.ai, outside Magic Booklet' });
    expect(remix).toHaveTextContent('Remix on Higgsfield');
    // A mouse resting on it is shown the address behind the name.
    expect(remix).toHaveAttribute('title', 'Opens higgsfield.ai in a new tab');
    expect(remix).toHaveAttribute('href', LINK);
    expect(remix).toHaveAttribute('target', '_blank');
    // The page it opens is handed neither this window nor the address it came from.
    expect(remix).toHaveAttribute('rel', 'noopener noreferrer');
    // And it is the only Remix: the app's own has nothing to start from here.
    expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();
  });

  it('calls a site it does not know by its host, with nothing more to say of the address', () => {
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({
          platformRemix: {
            kind: 'open',
            url: 'https://someone.example.com/project',
            host: 'someone.example.com',
            site: 'someone.example.com',
            platform: null,
          },
        })}
      />,
    );

    const remix = screen.getByRole('link', { name: 'Remix on someone.example.com, outside Magic Booklet' });
    expect(remix).toHaveTextContent('Remix on someone.example.com');
    expect(remix).toHaveAttribute('href', 'https://someone.example.com/project');
  });

  it('takes a free recipe at the press, then names the site: it opens nothing by itself', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({ ...freeOffer, onRecipeTaken });
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);

    // Its words say a link is what it brings, before anything is taken (second review of #1180),
    // and what is spoken begins with them.
    const take = screen.getByRole('button', { name: FREE_NAME });
    expect(take).toHaveTextContent('Remix link · Free');
    expect(take).toHaveAttribute('title', 'The recipe holds a link to remix this on another site');
    // The line that will say what the press did is there before it has anything to say.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    fireEvent.click(take);
    // And says the press is at work: a spinner alone tells a screen reader nothing (fourth review of #1180).
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Getting the recipe…'));

    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalledWith(heldBundle));
    // Each request ends by itself if it never answers (third review of #1180: the read had a
    // deadline and the claim none, so a claim that hung left the button spinning for good).
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-free', {
      method: 'POST',
      headers: { Authorization: 'Bearer token-1' },
      signal: expect.any(AbortSignal),
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle?absent=none', {
      headers: { Authorization: 'Bearer token-1' },
      signal: expect.any(AbortSignal),
    });
    // No remix of ours is started for a post with no creation, and no tab is opened on a site the
    // reader has not been shown the name of.
    expect(requestShowcaseRemix).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(routerMock.push).not.toHaveBeenCalled();

    // The page now has the recipe as theirs: the button is the link, and holds the focus the press had.
    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);
    const remix = screen.getByRole('link', { name: 'Remix on Higgsfield, at higgsfield.ai, outside Magic Booklet' });
    expect(remix).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/^The recipe is yours\.$/);

    // Used, the link has said its piece: the line goes.
    remix.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(remix);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  // Third review of #1180: the line went at a press only, so a middle press, which opens the link
  // as surely, left it; and it came back, already filled, when the reader returned from a picture
  // no link is for.
  it('takes the line away at a middle press too, and with the Remix when the picture has none', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({ ...freeOffer, onRecipeTaken });
    const taken = async () => {
      const view = render(<ShowcaseDetailEngagementRow {...props} />);
      fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
      await waitFor(() => expect(onRecipeTaken).toHaveBeenCalled());
      view.rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);
      expect(screen.getByRole('status')).toHaveTextContent('The recipe is yours.');
      return view;
    };

    const first = await taken();
    // A right press opens the menu to copy the link, and is no use of it.
    fireEvent(screen.getByRole('link', { name: /remix on higgsfield/i }), new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(screen.getByRole('status')).toHaveTextContent('The recipe is yours.');
    fireEvent(screen.getByRole('link', { name: /remix on higgsfield/i }), new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    first.unmount();
    onRecipeTaken.mockClear();

    const second = await taken();
    // The picture in view changes to one no link is for, then back.
    second.rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={null} />);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    second.rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  // Third review of #1180: while the recipe was being taken the button was `disabled`, and a
  // browser that takes the focus off a disabled control left a keyboard reader on nothing when the
  // take failed. It stays a button, says it is busy, and refuses a second press itself.
  it('stays a button while it takes the recipe, and takes it once', async () => {
    let answer: (response: Response) => void = () => {};
    stubFetch([], () => new Promise<Response>((resolve) => { answer = resolve; }));
    render(<ShowcaseDetailEngagementRow {...rowProps(freeOffer)} />);
    const take = screen.getByRole('button', { name: FREE_NAME });
    take.focus();

    fireEvent.click(take);
    await waitFor(() => expect(take).toHaveAttribute('aria-disabled', 'true'));
    expect(take).not.toBeDisabled();
    expect(take).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Getting the recipe…');
    fireEvent.click(take);
    answer({ ok: false, status: 409, json: async () => ({ error: 'This recipe is no longer offered.' }) } as Response);

    expect(await screen.findByRole('alert')).toHaveTextContent('This recipe is no longer offered.');
    expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/unlock-free'))).toHaveLength(1);
    // The focus is where the press left it, on a button that takes the next press.
    expect(take).toHaveFocus();
    expect(take).not.toHaveAttribute('aria-disabled');
  });

  // Second review of #1180: the focus went to the link on every later change of its address, so on
  // a post of several pictures each press of the carousel's Next was pulled to the link out, and a
  // second Enter opened the platform. And at the take itself it went there from wherever the reader
  // had since put it.
  it('moves the focus to the link once, for the press that took the recipe, and never from where the reader put it', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({ ...freeOffer, onRecipeTaken });
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalled());
    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);
    expect(screen.getByRole('link', { name: /remix on higgsfield/i })).toHaveFocus();

    // The picture in view changes to one with another link while nothing holds the focus (a swipe,
    // a press on the picture): the link does not take it again. (With the focus put on Save first,
    // this passed with no "once" at all: a focus anywhere else is left alone either way.)
    (document.activeElement as HTMLElement).blur();
    expect(document.body).toHaveFocus();
    rerender(
      <ShowcaseDetailEngagementRow
        {...props}
        recipeRemix={null}
        platformRemix={{ ...OPEN, url: 'https://higgsfield.ai/share/second' }}
      />,
    );
    expect(document.body).toHaveFocus();
    // The line says the same on every picture, so nothing is said again.
    expect(screen.getByRole('status')).toHaveTextContent(/^The recipe is yours\.$/);
  });

  // Third review of #1180: the focus stayed owed when the take drew no link on the picture in view,
  // and went to another picture's link at whatever later moment one was drawn.
  it('owes the link the focus only for the moment the page takes to draw it', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({ ...freeOffer, onRecipeTaken });
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalled());
    // The recipe is theirs, and this picture has no link.
    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={null} />);

    const later = Date.now() + 5_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);
    clock.mockRestore();

    expect(screen.getByRole('link', { name: /remix on higgsfield/i })).not.toHaveFocus();
  });

  it('leaves the focus where the reader put it while the recipe was being taken', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({ ...freeOffer, onRecipeTaken });
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    const save = screen.getByRole('button', { name: 'Save Made on Higgsfield' });
    save.focus();
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalled());

    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);

    expect(save).toHaveFocus();
  });

  it('goes to the remix link in the recipe where its address is one the button will not name', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({ ...freeOffer, onRecipeTaken });
    // The recipe as its panel draws it: another picture's remix link first, then this picture's.
    const recipe = (
      <section id="recipe">
        <a href="https://docs.example.com/guide">Open link</a>
        <a href="https://higgsfield.ai/share/picture-one" data-recipe-remix-link="">Open remix for picture one</a>
        <a href="https://192.168.1.10/x" data-recipe-remix-link="">Open remix</a>
      </section>
    );
    const { rerender } = render(<><ShowcaseDetailEngagementRow {...props} />{recipe}</>);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalled());

    rerender(
      <>
        <ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={{ kind: 'in-recipe', url: 'https://192.168.1.10/x', version: 'current' }} />
        {recipe}
      </>,
    );

    // An action, where "Remix link in the recipe" read as a note (second review of #1180).
    const remix = screen.getByRole('link', { name: 'Go to remix link' });
    expect(remix).toHaveAttribute('href', '#recipe');
    // A link inside the page: no new tab, and no site is named.
    expect(remix).not.toHaveAttribute('target');
    expect(remix).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/^The recipe is yours\.$/);
    expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();

    // The press lands on this picture's link itself. It went to the top of the recipe, and then
    // (third review of #1180) to the recipe's first remix link, which was another picture's.
    const inRecipe = screen.getByRole('link', { name: 'Open remix' });
    inRecipe.scrollIntoView = vi.fn();
    const pressed = fireEvent.click(remix);
    expect(pressed).toBe(false);
    expect(inRecipe.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(inRecipe).toHaveFocus();
  });

  // Fourth review of #1180: the press rang a recipe with no remix link in it. Fifth: the line that
  // then said where the link is was put behind the page's top bar by the browser's jump to the
  // recipe, named two controls whether or not they were on the page, and outstayed its use.
  it('says which control of the recipe shows the link where the recipe has not drawn it, and keeps the row in view', async () => {
    const drawn = (version: 'current' | 'taken') => (
      <>
        <ShowcaseDetailEngagementRow {...rowProps({ platformRemix: { kind: 'in-recipe', url: 'https://192.168.1.10/x', version } })} />
        <section id="recipe">
          <a href="https://higgsfield.ai/share/picture-one" data-recipe-remix-link="">Open remix for picture one</a>
          <button type="button">A control of the recipe</button>
        </section>
      </>
    );
    const { rerender } = render(drawn('current'));
    const remix = screen.getByRole('link', { name: 'Go to remix link' });
    const row = remix.closest('div.border-y') as HTMLElement;
    row.scrollIntoView = vi.fn();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    // The browser's own jump is not taken: the row, with its line, is brought to the middle of the
    // window, and no other picture's link is given the focus.
    expect(fireEvent.click(remix)).toBe(false);
    expect(row.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(screen.getByRole('link', { name: 'Open remix for picture one' })).not.toHaveFocus();
    // The recipe's own filter is on another picture: every picture's items show the link.
    expect(screen.getByRole('status')).toHaveTextContent(/^The remix link is in the recipe: choose “All items” to see it\.$/);

    // It stays while the reader moves on to that control: emptied when the button lost the focus,
    // it gave up its height under the press on the control, and the press was lost.
    fireEvent.blur(remix);
    expect(screen.getByRole('status')).not.toBeEmptyDOMElement();
    // The recipe draws the link: the line has stopped being true, and goes.
    const drawnNow = document.createElement('a');
    drawnNow.setAttribute('data-recipe-remix-link', '');
    drawnNow.setAttribute('href', 'https://192.168.1.10/x');
    document.getElementById('recipe')!.append(drawnNow);
    await waitFor(() => expect(screen.getByRole('status')).toBeEmptyDOMElement());
    drawnNow.remove();

    // The link is in the version the reader took: that version's control is the one named.
    rerender(drawn('taken'));
    fireEvent.click(screen.getByRole('link', { name: 'Go to remix link' }));
    expect(screen.getByRole('status')).toHaveTextContent(/^The remix link is in the recipe: choose “The version you unlocked” to see it\.$/);

    // The picture in view changes: the line was about the other picture's link.
    rerender(
      <ShowcaseDetailEngagementRow {...rowProps({ platformRemix: { kind: 'in-recipe', url: 'https://192.168.1.11/y', version: 'current' } })} />,
    );
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  // Fourth review of #1180: after the claim's deadline the row said "Failed to get the free recipe."
  // though the claim may have landed. A claim whose answer never came is settled by the read.
  it('finds out by the read when the claim never answers, and never calls a recipe that may be theirs failed', async () => {
    const aborted = () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    const counted = () => vi.mocked(trackProductEvent).mock.calls.map(([event]) => event);
    // It had landed: the read brings the recipe as theirs.
    stubFetch([], aborted);
    const onRecipeTaken = vi.fn();
    const first = render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalledWith(heldBundle));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // Counted once, as taken: the claim's lost answer is not counted as a failure beside it (fifth
    // review of #1180), and what the app kept of the recipe as not theirs is forgotten with it.
    expect(counted()).toEqual(['recipe_unlock_started', 'recipe_unlock_succeeded']);
    first.unmount();
    onRecipeTaken.mockClear();
    vi.mocked(trackProductEvent).mockClear();

    // The platform's own 502 or 504, after the function may have run, is no refusal either (fifth
    // review: any status was read as one, and the row said "Failed to get the free recipe.").
    stubFetch([], () => ({ ok: false, status: 504, json: async () => { throw new SyntaxError('Unexpected token <'); } } as unknown as Response));
    const second = render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalledWith(heldBundle));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(counted()).toEqual(['recipe_unlock_started', 'recipe_unlock_succeeded']);
    second.unmount();
    onRecipeTaken.mockClear();
    vi.mocked(trackProductEvent).mockClear();

    // It had not, or the read cannot say: the outcome is not known, and the next press settles it.
    stubFetch([() => ({ ok: true, status: 200, json: async () => ({ bundle: lockedBundle }) } as Response)], aborted);
    render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^Could not confirm the recipe was taken\. Try again\.$/);
    expect(onRecipeTaken).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: FREE_NAME })).not.toHaveAttribute('aria-disabled');
    expect(counted()).toEqual(['recipe_unlock_started', 'recipe_unlock_failed']);
  });

  // Fifth review of #1180: what follows the requests ran outside any guard, so an error thrown
  // there left the button spinning and refusing every press until a reload.
  it('stops working and says so when something past the requests throws', async () => {
    const onRecipeTaken = vi.fn(() => { throw new Error('a listener broke'); });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);

    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not confirm the recipe was taken. Try again.');
    const take = screen.getByRole('button', { name: FREE_NAME });
    expect(take).not.toHaveAttribute('aria-disabled');
    expect(take).not.toHaveAttribute('aria-busy');
    quiet.mockRestore();
  });

  it('sends a signed-out viewer to sign in before taking the recipe', () => {
    useAuthMock.mockReturnValue({ user: null, session: null });
    render(<ShowcaseDetailEngagementRow {...rowProps(freeOffer)} />);

    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));

    expect(routerMock.push).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?returnUrl=/));
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(expect.stringContaining('/unlock-free'), expect.anything());
  });

  it('says the server\'s reason when the recipe cannot be taken, and offers the press again', async () => {
    stubFetch([], () => ({ ok: false, status: 409, json: async () => ({ error: 'This recipe is no longer offered.' }) } as Response));
    const onRecipeTaken = vi.fn();
    render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);

    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This recipe is no longer offered.');
    expect(onRecipeTaken).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: FREE_NAME })).toBeEnabled();
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(expect.stringContaining('absent=none'), expect.anything());
  });

  // Second review of #1180: the read after a good claim had no catch, so a dropped connection showed
  // the browser's own "Failed to fetch" though the recipe was theirs, and the line for a read that
  // answered badly said to reload where a second press works.
  it('says the recipe is theirs when the read after the claim fails, and reads again at the next press', async () => {
    stubFetch([
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => ({ ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); } } as unknown as Response),
    ]);
    const onRecipeTaken = vi.fn();
    render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);

    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^The recipe is yours, but it could not be opened here\. Try again\.$/);
    expect(onRecipeTaken).not.toHaveBeenCalled();
    // Nothing says the recipe was read: the line for that stays empty.
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    // A platform's HTML 502 reads the same way.
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await screen.findByRole('alert')).toHaveTextContent(/^The recipe is yours, but it could not be opened here\. Try again\.$/);

    // The third press takes nothing twice and reads the recipe.
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalledWith(heldBundle));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Second review of #1180: any recipe in the answer counted as taken. The server answers 200 with
  // the recipe still locked when it could not look the claim up, and "The recipe is yours." then
  // stood beside a button that still said Free.
  it('does not call a recipe theirs that the read brings still locked', async () => {
    stubFetch([() => ({ ok: true, status: 200, json: async () => ({ bundle: lockedBundle }) } as Response)]);
    const onRecipeTaken = vi.fn();
    render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, onRecipeTaken })} />);

    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The recipe is yours, but it could not be opened here. Try again.');
    expect(onRecipeTaken).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  // Second review of #1180: a failed press's line was cleared only by the next press, so it stood
  // in red under the working link the recipe's own panel had since made of the button.
  it('takes a failed press\'s line away with the button that failed', async () => {
    stubFetch([() => Promise.reject(new TypeError('Failed to fetch'))]);
    const props = rowProps(freeOffer);
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);
    fireEvent.click(screen.getByRole('button', { name: FREE_NAME }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();

    // The reader takes the recipe with the panel's own button: the page draws the link.
    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={OPEN} />);

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /remix on higgsfield/i })).toBeInTheDocument();
  });

  it('leads to a paid recipe and says a link is what it holds: credits are never spent by the press', () => {
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({ recipeRemix: { access: 'paid', priceLabel: '900 credits' }, platformRemix: { kind: 'paid-recipe' } })}
      />,
    );

    const locked = screen.getByRole('link', {
      name: 'Remix link · 900 credits. Goes to the recipe of Made on Higgsfield, which holds a link to remix it on another site',
    });
    expect(locked).toHaveAttribute('href', '#recipe');
    expect(locked).toHaveTextContent('Remix link · 900 credits');
    expect(locked).toHaveAttribute('title', 'The recipe holds a link to remix this on another site');
  });

  it('is held, inert, while the page does not yet know whether the recipe is the viewer\'s', () => {
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({ canRemix: true, remixHeld: true, platformRemix: { kind: 'free-recipe' } })}
      />,
    );

    const held = screen.getByRole('button', { name: 'Remix' });
    expect(held).toBeDisabled();
    fireEvent.click(held);
    expect(requestShowcaseRemix).not.toHaveBeenCalled();
  });

  // Second review of #1180: one width for everything the Remix says on the post, so nothing beside
  // it moves when the held "Remix" becomes the link. Third review: the widest was picked by its
  // count of letters; every label is drawn in the one cell now, and the browser finds the widest.
  it('draws every state of the Remix in a box that holds everything it can say', () => {
    const platformRemixLabels = ['Remix', 'Remix link · Free', 'Remix on Higgsfield'];
    const drawn = (control: HTMLElement) => {
      const words = Array.from(control.querySelectorAll('[data-platform-remix-words] > span'));
      return {
        all: words.map((word) => word.textContent).sort(),
        seen: words.filter((word) => word.getAttribute('aria-hidden') !== 'true').map((word) => word.textContent),
        // Room for the arrow the link ends with: 14 px, drawn or kept.
        arrows: control.querySelectorAll('.h-3\\.5.w-3\\.5').length,
      };
    };
    const everything = [...platformRemixLabels].sort();

    const { rerender } = render(<ShowcaseDetailEngagementRow {...rowProps({ ...freeOffer, platformRemixLabels })} />);
    expect(drawn(screen.getByRole('button', { name: FREE_NAME }))).toEqual({ all: everything, seen: ['Remix link · Free'], arrows: 1 });

    rerender(
      <ShowcaseDetailEngagementRow
        {...rowProps({ canRemix: true, remixHeld: true, platformRemix: { kind: 'free-recipe' }, platformRemixLabels })}
      />,
    );
    // The words a screen reader is given are the held button's own, not the room kept beside them.
    expect(drawn(screen.getByRole('button', { name: 'Remix' }))).toEqual({ all: everything, seen: ['Remix'], arrows: 1 });

    rerender(<ShowcaseDetailEngagementRow {...rowProps({ platformRemix: OPEN, platformRemixLabels })} />);
    expect(drawn(screen.getByRole('link', { name: /remix on higgsfield/i }))).toEqual({ all: everything, seen: ['Remix on Higgsfield'], arrows: 1 });

    rerender(
      <ShowcaseDetailEngagementRow
        {...rowProps({ platformRemix: { kind: 'in-recipe', url: 'https://192.168.1.10/x', version: 'current' }, platformRemixLabels: [...platformRemixLabels, 'Go to remix link'] })}
      />,
    );
    expect(drawn(screen.getByRole('link', { name: 'Go to remix link' })).seen).toEqual(['Go to remix link']);
  });

  // Third review of #1180: to keep a long name inside a phone's row the pill cut its words short,
  // from the right, which on a site's name is the end that says whose it is. Fourth review: left to
  // wrap, the name broke at a hyphen and its first line read as another site's. The name is one
  // piece that never breaks and is never cut; the break in a narrow row falls before it.
  it('draws the site\'s name as one piece, never cut and never broken', () => {
    const host = 'my-ai-studio.example.co';
    const target = { kind: 'open' as const, url: `https://${host}/x`, host, site: host, platform: null };
    render(<ShowcaseDetailEngagementRow {...rowProps({ platformRemix: target, platformRemixLabels: ['Remix', 'Remix link · Free', 'Remix on Higgsfield'] })} />);

    const link = screen.getByRole('link', { name: `Remix on ${host}, outside Magic Booklet` });
    const cuts = /truncate|text-ellipsis|overflow-hidden|line-clamp|overflow-wrap|break-all|break-words/;
    expect(link.className).not.toMatch(cuts);
    for (const word of Array.from(link.querySelectorAll('span'))) expect(word.className).not.toMatch(cuts);
    // The shown name, whole, in a piece of its own that does not wrap; the words before it are outside it.
    const shown = link.querySelector('[data-platform-remix-words] > span:not([aria-hidden])')!;
    expect(shown).toHaveTextContent(`Remix on ${host}`);
    const piece = shown.querySelector('[data-platform-remix-site]')!;
    expect(piece).toHaveTextContent(new RegExp(`^${host.replace(/[.]/g, '\\.')}$`));
    expect(piece.className).toContain('whitespace-nowrap');
    // The room kept for the other things it can say holds their names the same way.
    const kept = Array.from(link.querySelectorAll('[data-platform-remix-words] > span[aria-hidden] [data-platform-remix-site]'));
    expect(kept.map((name) => name.textContent)).toEqual(['Higgsfield']);
  });

  it('starts no remix of ours from such a post, whatever the row is told', async () => {
    render(
      <ShowcaseDetailEngagementRow {...rowProps({ canRemix: true, platformRemix: { kind: 'free-recipe' } })} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remix' }));

    await Promise.resolve();
    expect(requestShowcaseRemix).not.toHaveBeenCalled();
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(expect.stringContaining('/unlock-free'), expect.anything());
  });
});
