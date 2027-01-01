import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import TemplateCatalogClient from '@/components/templates/TemplateCatalogClient';
import type { MediaTemplate } from '@/components/templates/types';

const mocks = vi.hoisted(() => ({
  useAuth: vi.fn(),
  listTemplates: vi.fn(),
  listTemplatePage: vi.fn(),
}));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => mocks.useAuth(),
}));

vi.mock('@/components/templates/api', () => ({
  listTemplates: (options: unknown) => mocks.listTemplates(options),
  listTemplatePage: (options: unknown) => mocks.listTemplatePage(options),
}));

vi.mock('@/components/templates/TemplatePrimitives', () => ({
  TemplatePageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
  TemplateCard: ({
    template,
    mode,
  }: {
    template: MediaTemplate;
    mode: 'public' | 'owner';
  }) => <article data-mode={mode}>{template.name}</article>,
}));
vi.mock('@/components/templates/studio-template-cards', () => ({
  STUDIO_TEMPLATE_CARDS: [{ template: 'anime-studio', Card: () => <article>Anime Studio</article> }],
}));

function template(overrides: Partial<MediaTemplate> = {}): MediaTemplate {
  return {
    id: 'template-1',
    slug: 'server-template',
    name: 'Server Template',
    description: 'Already available in the server response.',
    category: 'Product',
    videoUrl: null,
    thumbnailUrl: null,
    creatorUserId: 'creator-1',
    creator: null,
    inputSlots: [{ key: 'image', kind: 'image', label: 'Image', required: true }],
    outputKind: 'video',
    status: 'active',
    moderationDisabledAt: null,
    useCount: 3,
    estimatedTotalCredits: 5,
    createdAt: '2026-07-16T00:00:00.000Z',
    updatedAt: '2026-07-16T00:00:00.000Z',
    ...overrides,
  };
}

describe('TemplateCatalogClient initial data', () => {
  beforeEach(() => {
    mocks.useAuth.mockReset();
    mocks.listTemplates.mockReset();
    mocks.listTemplatePage.mockReset();
    mocks.useAuth.mockReturnValue({ session: null, isLoading: false });
  });

  // A filter left by Back or a refresh came back as All formats (owner's report, 2026-11-15).
  describe('the input filter in the address', () => {
    const imageTemplate = template({ id: 'template-image', name: 'Image Template' });
    const videoTemplate = template({
      id: 'template-video',
      name: 'Video Template',
      inputSlots: [{ key: 'clip', kind: 'video', label: 'Clip', required: true }],
    });

    afterEach(() => {
      window.history.replaceState(null, '', '/');
    });

    it('opens on the filter the address names', () => {
      window.history.replaceState(null, '', '/templates?input=video');
      render(<TemplateCatalogClient initialTemplates={[imageTemplate, videoTemplate]} />);

      expect(screen.getByRole('button', { name: 'Uses video' })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('Video Template')).toBeInTheDocument();
      expect(screen.queryByText('Image Template')).not.toBeInTheDocument();
    });

    it('writes the filter chosen into the address, and All formats out of it', () => {
      window.history.replaceState(null, '', '/templates');
      render(<TemplateCatalogClient initialTemplates={[imageTemplate, videoTemplate]} />);

      fireEvent.click(screen.getByRole('button', { name: 'Uses images' }));
      expect(window.location.search).toBe('?input=image');
      expect(screen.queryByText('Video Template')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'All formats' }));
      expect(window.location.search).toBe('');
      expect(screen.getByText('Video Template')).toBeInTheDocument();
    });
  });

  it('loads the next bounded catalog page on demand', async () => {
    mocks.listTemplatePage.mockResolvedValue({
      templates: [template({ id: 'template-2', name: 'Second Page' })],
      nextCursor: null,
    });
    render(<TemplateCatalogClient
      initialTemplates={[template()]}
      initialNextCursor="cursor-2"
    />);

    screen.getByRole('button', { name: 'Load more templates' }).click();
    expect(await screen.findByText('Second Page')).toBeInTheDocument();
    expect(mocks.listTemplatePage).toHaveBeenCalledWith({ cursor: 'cursor-2', limit: 48 });
    expect(screen.queryByRole('button', { name: 'Load more templates' })).not.toBeInTheDocument();
  });

  it('renders server-provided public templates immediately without a duplicate API fetch', async () => {
    render(<TemplateCatalogClient initialTemplates={[template()]} />);

    expect(screen.getByRole('heading', { name: 'Community formats' })).toBeInTheDocument();
    expect(screen.getByText('Server Template')).toBeInTheDocument();
    expect(screen.queryByLabelText('Loading templates')).not.toBeInTheDocument();
    await act(async () => Promise.resolve());
    expect(mocks.listTemplates).not.toHaveBeenCalled();
  });

  // With no community format it said "No templates are live yet" under Anime Studio (2026-12-22).
  it('leaves an empty list of community formats out, under Anime Studio, without refetching', async () => {
    render(<TemplateCatalogClient initialTemplates={[]} studioTemplates={['anime-studio']} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Make it yours in one tap' })).toBeInTheDocument();
    expect(screen.getByText('Anime Studio')).toBeInTheDocument();
    expect(screen.queryByText(/No templates|Community formats/)).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    await act(async () => Promise.resolve());
    expect(mocks.listTemplates).not.toHaveBeenCalled();
  });

  it('says the community formats could not be read, under Anime Studio, and offers Try again', async () => {
    mocks.listTemplatePage.mockRejectedValue(new Error('Could not reach the catalog.'));
    render(<TemplateCatalogClient studioTemplates={['anime-studio']} />);

    expect(await screen.findByText('Templates are unavailable')).toBeInTheDocument();
    expect(screen.getByText('Could not reach the catalog.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.getByText('Anime Studio')).toBeInTheDocument();
  });

  it('falls back to the public first page, cursor kept, when no bootstrap was provided', async () => {
    mocks.listTemplatePage
      .mockResolvedValueOnce({ templates: [template({ name: 'Client Fallback Template' })], nextCursor: 'cursor-2' })
      .mockResolvedValueOnce({ templates: [template({ id: 'template-2', name: 'Second Page' })], nextCursor: null });

    render(<TemplateCatalogClient />);

    expect(screen.getByLabelText('Loading templates')).toBeInTheDocument();
    expect(await screen.findByText('Client Fallback Template')).toBeInTheDocument();
    expect(mocks.listTemplates).not.toHaveBeenCalled();
    // No token: the public read is the same for everyone.
    expect(mocks.listTemplatePage).toHaveBeenNthCalledWith(1, undefined);

    fireEvent.click(screen.getByRole('button', { name: 'Load more templates' }));
    expect(await screen.findByText('Second Page')).toBeInTheDocument();
    expect(mocks.listTemplatePage).toHaveBeenNthCalledWith(2, { cursor: 'cursor-2', limit: 48 });
  });

  it('reads the fallback once for a visitor whose session arrives after the first render', async () => {
    mocks.listTemplatePage.mockResolvedValue({ templates: [template({ name: 'Client Fallback Template' })], nextCursor: null });
    mocks.useAuth.mockReturnValue({ session: null, isLoading: true });

    const { rerender } = render(<TemplateCatalogClient />);
    mocks.useAuth.mockReturnValue({
      session: { access_token: 'viewer-token', user: { id: 'viewer-1' } },
      isLoading: false,
    });
    rerender(<TemplateCatalogClient />);

    expect(await screen.findByText('Client Fallback Template')).toBeInTheDocument();
    await act(async () => Promise.resolve());
    expect(mocks.listTemplatePage).toHaveBeenCalledTimes(1);
    expect(mocks.listTemplatePage).toHaveBeenCalledWith(undefined);
  });

  it('says a failed Load more failed under "No matching templates" too, and offers Try again', async () => {
    mocks.listTemplatePage
      .mockRejectedValueOnce(new Error('Could not reach the catalog.'))
      .mockResolvedValueOnce({ templates: [template({ id: 'template-2', name: 'Zebra Reveal' })], nextCursor: null });
    render(<TemplateCatalogClient initialTemplates={[template()]} initialNextCursor="cursor-2" />);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'zebra' } });
    expect(screen.getByText('No matching templates')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load more templates' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the catalog.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Zebra Reveal')).toBeInTheDocument();
    expect(mocks.listTemplatePage).toHaveBeenLastCalledWith({ cursor: 'cursor-2', limit: 48 });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('draws the studio cards that are switched on, and says so when nothing is (owner, 2026-12-31)', () => {
    const { rerender } = render(<TemplateCatalogClient initialTemplates={[]} studioTemplates={['anime-studio', 'made-by-a-later-build']} />);
    expect(screen.getByText('Anime Studio')).toBeInTheDocument();
    expect(screen.queryByText('No templates right now')).not.toBeInTheDocument();

    rerender(<TemplateCatalogClient initialTemplates={[]} studioTemplates={['in-the-hood']} />);
    expect(screen.queryByText('Anime Studio')).not.toBeInTheDocument();
    expect(screen.queryByText('One-tap templates')).not.toBeInTheDocument();
    expect(screen.getByText('No templates right now')).toBeInTheDocument();
  });

  it('offers the owner the public catalog and a new template before they have one', async () => {
    mocks.useAuth.mockReturnValue({
      session: { access_token: 'owner-token', user: { id: 'owner-1' } },
      isLoading: false,
    });
    mocks.listTemplates.mockResolvedValue([]);

    render(<TemplateCatalogClient mode="owner" />);
    expect(await screen.findByText('Create your first template')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse templates' })).toHaveAttribute('href', '/templates');
    expect(screen.getAllByRole('link', { name: 'Create template' })[0]).toHaveAttribute('href', '/templates/new');
  });

  it('keeps owner mode authenticated and API-backed even if initial data is passed', async () => {
    mocks.useAuth.mockReturnValue({
      session: { access_token: 'owner-token', user: { id: 'owner-1' } },
      isLoading: false,
    });
    mocks.listTemplates.mockResolvedValue([
      template({ id: 'owned-template', name: 'Owned Template', status: 'draft' }),
    ]);

    render(
      <TemplateCatalogClient
        mode="owner"
        initialTemplates={[template({ name: 'Public Bootstrap Template' })]}
      />
    );

    await waitFor(() => {
      expect(mocks.listTemplates).toHaveBeenCalledWith({ token: 'owner-token', mine: true });
    });
    expect(await screen.findByText('Owned Template')).toBeInTheDocument();
    expect(screen.queryByText('Public Bootstrap Template')).not.toBeInTheDocument();
  });
});
