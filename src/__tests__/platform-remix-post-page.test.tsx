import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ShowcaseDetailEngagementRow from '@/app/showcase/[id]/ShowcaseDetailEngagementRow';
import { getPlatformRemixOffer } from '@/app/showcase/[id]/recipe-panel-props';
import type { PostResourceBundleLockedPreview } from '@/lib/post-resource-bundles';
import { requestShowcaseRemix } from '@/lib/showcase-remix-client';

// Owner, 2026-12-24: a post of media made elsewhere (Higgsfield, Midjourney) has no creation of ours,
// so the post page drew no Remix at all. Where its recipe holds a remix link, that link is its Remix:
// "Remix on higgsfield.ai" for whoever has the recipe, the recipe's own offer for everyone else.

const routerMock = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
const useAuthMock = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => routerMock }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => useAuthMock() }));
vi.mock('@/components/PublicShareButton', () => ({ default: () => <button type="button">Share</button> }));
vi.mock('@/lib/showcase-remix-client', () => ({
  requestShowcaseRemix: vi.fn(async () => ({ redirectTo: '/create-image?remix=1' })),
}));

const LINK = 'https://higgsfield.ai/share/abc';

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
  accessMode: 'free' as const,
  priceUsdCents: 0,
  viewerCanAccess: false,
  viewerIsOwner: false,
  resources: null,
  lockedPreview,
};

const remixLinkItem = {
  type: 'remix_link' as const,
  role: 'other' as const,
  sectionId: null,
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

/** The same recipe once the reader has it. */
const heldBundle = {
  ...lockedBundle,
  viewerCanAccess: true,
  resources: {
    promptText: '',
    notesMarkdown: '',
    workflowShareUrl: null,
    workflowSnapshot: null,
    attachments: [],
    allowRemix: false,
    sections: [],
    items: [remixLinkItem],
  },
};

describe('getPlatformRemixOffer', () => {
  it('opens the recipe\'s remix link for a viewer who has the recipe, and for its creator', () => {
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: heldBundle })).toEqual({
      remix: { kind: 'open', url: LINK, host: 'higgsfield.ai', site: 'Higgsfield', platform: 'higgsfield' },
      recipeRemix: null,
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
    });
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...lockedBundle, accessMode: 'paid', priceUsdCents: 900 },
    })).toEqual({
      remix: { kind: 'paid-recipe' },
      recipeRemix: { access: 'paid', priceLabel: '900 credits' },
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
        resources: { ...heldBundle.resources, items: [{ ...remixLinkItem, externalUrl: 'https://192.168.1.10/x' }] },
      },
    })).toEqual({ remix: { kind: 'in-recipe' }, recipeRemix: null });
  });

  // Review of #1180: the first link that read was opened whatever picture was in view.
  it('opens the remix link of the picture in view, never another picture\'s', () => {
    const bundle = {
      ...heldBundle,
      resources: {
        ...heldBundle.resources,
        items: [
          { ...remixLinkItem, externalUrl: 'https://one.example.com/a', scope: { kind: 'media' as const, mediaKeys: ['media-1'] } },
          { ...remixLinkItem, externalUrl: 'https://two.example.com/b', scope: { kind: 'media' as const, mediaKeys: ['media-2'] } },
        ],
      },
    };
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-2' }).remix).toMatchObject({ kind: 'open', host: 'two.example.com' });
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-1' }).remix).toMatchObject({ kind: 'open', host: 'one.example.com' });
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle, mediaKey: 'media-3' }).remix).toEqual({ kind: 'in-recipe' });
  });

  it('is none on a post with a Remix of its own, with no recipe, or whose recipe holds no remix link', () => {
    const none = { remix: null, recipeRemix: null };
    expect(getPlatformRemixOffer({ madeElsewhere: false, bundle: heldBundle })).toEqual(none);
    expect(getPlatformRemixOffer({ madeElsewhere: false, bundle: lockedBundle })).toEqual(none);
    expect(getPlatformRemixOffer({ madeElsewhere: true, bundle: null })).toEqual(none);
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...lockedBundle, lockedPreview: { ...lockedPreview, itemCounts: { prompt: 1 } } },
    })).toEqual(none);
    expect(getPlatformRemixOffer({
      madeElsewhere: true,
      bundle: { ...heldBundle, resources: { ...heldBundle.resources, items: [] } },
    })).toEqual(none);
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

describe('the post page\'s Remix on the platform that made the post', () => {
  beforeEach(() => {
    useAuthMock.mockReturnValue({ user: { id: 'viewer-1' }, session: { access_token: 'token-1' } });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/showcase/saved-state')) return { ok: true, json: async () => [] } as Response;
      if (url.endsWith('/unlock-free')) return { ok: true, status: 200, json: async () => ({ success: true }) } as Response;
      if (url.includes('/resource-bundle?absent=none')) {
        return { ok: true, status: 200, json: async () => ({ bundle: heldBundle }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    }));
    vi.stubGlobal('open', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  it('is a link that names the site and opens it in a new tab', () => {
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({ platformRemix: { kind: 'open', url: LINK, host: 'higgsfield.ai', site: 'Higgsfield', platform: 'higgsfield' } })}
      />,
    );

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
    const props = rowProps({
      recipeRemix: { access: 'free', priceLabel: 'Free' },
      platformRemix: { kind: 'free-recipe' },
      onRecipeTaken,
    });
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);

    const take = screen.getByRole('button', { name: 'Get the free recipe of Made on Higgsfield, with its remix link' });
    expect(take).toHaveTextContent('Remix · Free');
    fireEvent.click(take);

    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalledWith(heldBundle));
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-free', {
      method: 'POST',
      headers: { Authorization: 'Bearer token-1' },
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle?absent=none', {
      headers: { Authorization: 'Bearer token-1' },
    });
    // No remix of ours is started for a post with no creation, and no tab is opened on a site the
    // reader has not been shown the name of.
    expect(requestShowcaseRemix).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
    expect(routerMock.push).not.toHaveBeenCalled();

    // The page now has the recipe as theirs: the button is the link, and holds the focus the press had.
    rerender(
      <ShowcaseDetailEngagementRow
        {...props}
        recipeRemix={null}
        platformRemix={{ kind: 'open', url: LINK, host: 'higgsfield.ai', site: 'Higgsfield', platform: 'higgsfield' }}
      />,
    );
    const remix = screen.getByRole('link', { name: 'Remix on Higgsfield, at higgsfield.ai, outside Magic Booklet' });
    expect(remix).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('The recipe is yours. Remix on Higgsfield opens its link.');
  });

  it('leads to the recipe where its link is one the button does not open, and says so after a recipe is taken', async () => {
    const onRecipeTaken = vi.fn();
    const props = rowProps({
      recipeRemix: { access: 'free', priceLabel: 'Free' },
      platformRemix: { kind: 'free-recipe' },
      onRecipeTaken,
    });
    const { rerender } = render(<ShowcaseDetailEngagementRow {...props} />);
    fireEvent.click(screen.getByRole('button', { name: /get the free recipe of made on higgsfield/i }));
    await waitFor(() => expect(onRecipeTaken).toHaveBeenCalled());

    rerender(<ShowcaseDetailEngagementRow {...props} recipeRemix={null} platformRemix={{ kind: 'in-recipe' }} />);

    const remix = screen.getByRole('link', { name: 'Remix link in the recipe' });
    expect(remix).toHaveAttribute('href', '#recipe');
    // A link inside the page: no new tab, and no site is named.
    expect(remix).not.toHaveAttribute('target');
    expect(remix).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent(/^The recipe is yours\.$/);
    expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();
  });

  it('sends a signed-out viewer to sign in before taking the recipe', () => {
    useAuthMock.mockReturnValue({ user: null, session: null });
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({ recipeRemix: { access: 'free', priceLabel: 'Free' }, platformRemix: { kind: 'free-recipe' } })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /get the free recipe of made on higgsfield/i }));

    expect(routerMock.push).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?returnUrl=/));
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(expect.stringContaining('/unlock-free'), expect.anything());
  });

  it('says why when the recipe cannot be taken or read, and offers the press again', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/showcase/saved-state')) return { ok: true, json: async () => [] } as Response;
      if (url.endsWith('/unlock-free')) {
        return { ok: false, status: 409, json: async () => ({ error: 'This recipe is no longer offered.' }) } as Response;
      }
      return { ok: true, json: async () => ({}) } as Response;
    }));
    const onRecipeTaken = vi.fn();
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({
          recipeRemix: { access: 'free', priceLabel: 'Free' },
          platformRemix: { kind: 'free-recipe' },
          onRecipeTaken,
        })}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /get the free recipe of made on higgsfield/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('This recipe is no longer offered.');
    expect(onRecipeTaken).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /get the free recipe of made on higgsfield/i })).toBeEnabled();
  });

  it('leads to a paid recipe, as a creation\'s Remix does: credits are never spent by the press', () => {
    render(
      <ShowcaseDetailEngagementRow
        {...rowProps({ recipeRemix: { access: 'paid', priceLabel: '900 credits' }, platformRemix: { kind: 'paid-recipe' } })}
      />,
    );

    const locked = screen.getByRole('link', { name: 'Unlock the recipe to remix Made on Higgsfield, 900 credits' });
    expect(locked).toHaveAttribute('href', '#recipe');
    expect(locked).toHaveTextContent('Remix · 900 credits');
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
