import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
}));

const clientMocks = vi.hoisted(() => ({
  requestPostVisibilityChange: vi.fn(),
  requestPostArchive: vi.fn(),
  requestPostRestore: vi.fn(),
  requestPostDelete: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMocks,
  usePathname: () => '/showcase/post-1',
}));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    session: { access_token: 'token', user: { id: 'owner-1' } },
    user: { id: 'owner-1' },
  }),
}));

vi.mock('@/lib/post-lifecycle-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/post-lifecycle-client')>()),
  ...clientMocks,
}));

import FeedbackViewport from '@/components/FeedbackViewport';
import { resetFeedbackState } from '@/components/feedback-state';
import ShowcaseDetailActions from '@/app/showcase/[id]/ShowcaseDetailActions';
import { clearOwnerPageEditsForTests, useOwnerPostVisibility } from '@/lib/owner-page-edits';

/** What the rest of the owner's page reads as the post's visibility (`useShowcasePostViewer`). */
function OwnerPageVisibility() {
  return <span data-testid="owner-page-visibility">{useOwnerPostVisibility('post-1', true) ?? 'as cached'}</span>;
}

function renderOwnerTools(overrides: Partial<React.ComponentProps<typeof ShowcaseDetailActions>> = {}) {
  return render(
    <>
      <ShowcaseDetailActions
        postId="post-1"
        generationId="gen-1"
        title="Sunset study"
        creatorUsername="creator"
        visibility="public"
        ownerTools="ready"
        hasResourceBundle
        bundle={{ accessMode: 'paid', status: 'published', salesCount: 0 }}
        {...overrides}
      />
      <OwnerPageVisibility />
      <FeedbackViewport />
    </>,
  );
}

/**
 * The creator's tools once the session check has named them: what they open onto loads with
 * import() (`ShowcaseOwnerToolsMenu`), so a test acts on it once it is there.
 */
async function renderReadyOwnerTools(overrides: Partial<React.ComponentProps<typeof ShowcaseDetailActions>> = {}) {
  const rendered = renderOwnerTools(overrides);
  await screen.findByRole('link', { name: 'Edit post' });
  return rendered;
}

describe('ShowcaseDetailActions owner tools', () => {
  beforeEach(() => {
    clientMocks.requestPostVisibilityChange.mockReset();
    clientMocks.requestPostArchive.mockReset();
    clientMocks.requestPostDelete.mockReset();
    routerMocks.push.mockReset();
    routerMocks.refresh.mockReset();
  });

  afterEach(() => {
    resetFeedbackState();
    clearOwnerPageEditsForTests();
  });

  // A post shared by link reads as "Anyone with the link" (owner, 2026-12-02),
  // and making it public keeps the viewer on the post, refreshed.
  it('offers the same three-state menu as Studio and refreshes after a public change', async () => {
    clientMocks.requestPostVisibilityChange.mockResolvedValue({
      visibility: 'public',
      ownerPath: '/post/post-1/edit',
      showcasePath: '/showcase/post-1',
      resourceBundleStatus: 'published',
    });
    await renderReadyOwnerTools({ visibility: 'unlisted', bundle: { accessMode: 'paid', status: 'draft', salesCount: 0 } });

    const trigger = screen.getByRole('button', { name: 'Visibility of Sunset study: Anyone with the link' });
    fireEvent.click(trigger);
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitemradio', { name: /anyone with the link/i })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(menu).getByRole('menuitemradio', { name: /^public/i }));

    await waitFor(() => {
      expect(clientMocks.requestPostVisibilityChange).toHaveBeenCalledWith({
        post: expect.objectContaining({ id: 'post-1', generationId: 'gen-1', visibility: 'unlisted' }),
        visibility: 'public',
        accessToken: 'token',
      });
    });
    await waitFor(() => {
      expect(routerMocks.refresh).toHaveBeenCalledTimes(1);
    });
    expect(routerMocks.push).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Visibility of Sunset study: Public' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Post is public.');
    // The page is cached for everyone and invalidated only after the answer was
    // sent, so that refresh can be served it as it was: the rest of the owner's
    // page takes the visibility the server answered with.
    expect(screen.getByTestId('owner-page-visibility')).toHaveTextContent('public');
  });

  it('leaves the public page for the editor once a post is private', async () => {
    clientMocks.requestPostVisibilityChange.mockResolvedValue({
      visibility: 'private',
      ownerPath: '/post/post-1/edit',
      showcasePath: null,
      resourceBundleStatus: 'draft',
    });
    await renderReadyOwnerTools();

    fireEvent.click(screen.getByRole('button', { name: 'Visibility of Sunset study: Public' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: /private/i }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Make this post private?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Make private' }));

    await waitFor(() => {
      expect(routerMocks.push).toHaveBeenCalledWith('/post/post-1/edit');
    });
    expect(routerMocks.refresh).not.toHaveBeenCalled();
    expect(screen.getByTestId('owner-page-visibility')).toHaveTextContent('as cached');
  });

  it('changes visibility in one click when no recipe is listed', async () => {
    clientMocks.requestPostVisibilityChange.mockResolvedValue({
      visibility: 'private',
      ownerPath: '/post/post-1/edit',
      showcasePath: null,
      resourceBundleStatus: null,
    });
    await renderReadyOwnerTools({ bundle: null, hasResourceBundle: false });

    fireEvent.click(screen.getByRole('button', { name: 'Visibility of Sunset study: Public' }));
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitemradio', { name: /private/i }));

    await waitFor(() => {
      expect(routerMocks.push).toHaveBeenCalledWith('/post/post-1/edit');
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('confirms in the shared dialog before archiving, then goes to the archived list', async () => {
    clientMocks.requestPostArchive.mockResolvedValue(undefined);
    await renderReadyOwnerTools();

    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Archive this post?' });
    expect(clientMocks.requestPostArchive).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive' }));

    await waitFor(() => {
      expect(clientMocks.requestPostArchive).toHaveBeenCalledWith({ postId: 'post-1', accessToken: 'token' });
    });
    await waitFor(() => {
      expect(routerMocks.push).toHaveBeenCalledWith('/creations?view=posts&visibility=archived');
    });
  });

  it('cancelling the delete confirmation makes no request', async () => {
    await renderReadyOwnerTools();

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete this post permanently?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(clientMocks.requestPostDelete).not.toHaveBeenCalled();
    expect(routerMocks.push).not.toHaveBeenCalled();
  });

  it('returns to Post Library after a delete', async () => {
    clientMocks.requestPostDelete.mockResolvedValue({ deleted: true, tombstoned: false });
    await renderReadyOwnerTools({ bundle: null, hasResourceBundle: false });

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveAccessibleDescription('This cannot be undone.');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));

    await waitFor(() => {
      expect(routerMocks.push).toHaveBeenCalledWith('/creations?view=posts');
    });
  });

  // Owner, 2026-12-23: a project's recipe is its shots' prompts, with nothing of it to manage.
  it('edits a project as one, and offers no recipe to manage', async () => {
    renderOwnerTools({ isProject: true });
    expect(await screen.findByRole('link', { name: 'Edit project' })).toHaveAttribute('href', '/post/post-1/edit?project=1');
    expect(screen.queryByRole('link', { name: /recipe/i })).not.toBeInTheDocument();
  });

  it('hides the owner tools from other viewers', () => {
    renderOwnerTools({ ownerTools: null });
    expect(screen.queryByText('Owner tools')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /visibility of/i })).not.toBeInTheDocument();
  });

  // Sweep of 2026-11-17: the creator's tools are drawn from the first frame of their own post, while
  // the session is still checked, and do nothing until it ends: closed, and they act with it.
  it('draws the tools inert while the session is checked, and alive once it names the creator', async () => {
    const tools = (ownerTools: 'checking' | 'ready') => (
      <ShowcaseDetailActions
        postId="post-1"
        generationId="gen-1"
        title="Sunset study"
        creatorUsername="creator"
        visibility="public"
        ownerTools={ownerTools}
        ownerToolsMark="owner-1"
        hasResourceBundle
        bundle={{ accessMode: 'paid', status: 'published', salesCount: 0 }}
      />
    );
    const { container, rerender } = render(tools('checking'));
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(within(details).getByText('Owner tools')).toBeInTheDocument();
    expect(details).toHaveAttribute('inert');
    // Only the server's HTML is marked for the page's rule.
    expect(details).not.toHaveAttribute('data-post-owner-tools');
    // The row alone: what it opens onto comes with the session.
    expect(details.querySelector('summary')).not.toBeNull();
    expect(details.querySelectorAll('a, button')).toHaveLength(0);

    rerender(tools('ready'));
    expect(container.querySelector('details')).toBe(details);
    expect(details).not.toHaveAttribute('inert');
    // What it opens onto loads with import() once the check names the creator.
    expect(await within(details).findByRole('link', { name: 'Edit post' })).toHaveAttribute('href', '/post/post-1/edit');
    expect(within(details).getByRole('link', { name: 'Manage recipe' })).toHaveAttribute('href', '/post/post-1/edit#recipe');
    expect(within(details).getByRole('button', { name: /^Visibility of Sunset study/ })).toBeInTheDocument();
    expect(within(details).getByRole('button', { name: 'Archive' })).toBeInTheDocument();
    expect(within(details).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
  });

  it("marks the server's HTML for the page's rule, which shows the tools to the creator only, inert", () => {
    const { container } = renderOwnerTools({ ownerTools: 'unread', ownerToolsMark: 'owner-1' });
    const tools = container.querySelector('details') as HTMLDetailsElement;
    expect(tools).toHaveAttribute('data-post-owner-tools', 'owner-1');
    expect(tools).toHaveAttribute('inert');
  });

  // Review of #838: the server's HTML is every visitor's and every crawler's (ISR), and a hidden link is
  // still a link: each post page carried its /post/<id>/edit links, the visibility menu, Archive and
  // Delete, and each crawl of an edit link is a function invocation that redirects to sign-in.
  it("draws only the row in the server's HTML: no link, menu or action, for anyone", () => {
    for (const ownerTools of ['unread', 'checking'] as const) {
      const html = renderToString(
        <ShowcaseDetailActions
          postId="post-1"
          generationId="gen-1"
          title="Sunset study"
          creatorUsername="creator"
          visibility="public"
          ownerTools={ownerTools}
          ownerToolsMark="owner-1"
          hasResourceBundle
          bundle={{ accessMode: 'paid', status: 'published', salesCount: 0 }}
        />,
      );

      expect(html).toContain('Owner tools');
      expect(html).toMatch(/<details[^>]*inert=""/);
      expect(html).not.toContain('/post/post-1/edit');
      for (const action of ['Edit post', 'Manage recipe', 'Visibility of', 'Archive', 'Delete']) {
        expect(html).not.toContain(action);
      }
    }
  });
});
