import type { ReactNode } from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { STUDIO_TEMPLATE_PAGES } from '@/lib/studio-template-pages';

const mocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  listActiveMediaTemplates: vi.fn(),
  catalogProps: vi.fn(),
  livePresets: [] as unknown[] | null,
  shownStudioTemplates: [] as string[],
}));

// The one-tap templates the page lists above the community formats (generation-preset-pages.ts).
vi.mock('@/lib/generation-preset-pages', () => ({
  loadLivePresets: async () => mocks.livePresets,
}));

// Which of the studio's templates an operator has left on (studio-template-switches.ts).
vi.mock('@/lib/studio-template-switches', () => ({
  loadShownStudioTemplates: async () => mocks.shownStudioTemplates,
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => mocks.createServiceClient(),
}));

vi.mock('@/lib/media-template-service', () => ({
  listActiveMediaTemplatesPage: async (client: unknown) => ({
    templates: await mocks.listActiveMediaTemplates(client),
    nextCursor: 'next-page',
  }),
}));

vi.mock('@/components/RouteAuthBoundary', () => ({
  OptionalAuth: ({ children }: { children: ReactNode }) => (
    <div data-testid="optional-auth">{children}</div>
  ),
  RequireAuth: ({ children, returnTo }: { children: ReactNode; returnTo: string }) => (
    <div data-testid="require-auth" data-return-to={returnTo}>{children}</div>
  ),
}));

vi.mock('@/components/templates/TemplateCatalogClient', () => ({
  default: (props: unknown) => {
    mocks.catalogProps(props);
    return <div data-testid="template-catalog" />;
  },
}));

const ACTIVE_TEMPLATE = {
  id: 'template-1',
  slug: 'product-reveal',
  name: 'Product Reveal',
  description: 'Turn one product photo into a reveal video.',
  category: 'Product',
  videoUrl: null,
  thumbnailUrl: 'https://example.com/product-reveal.webp',
  creatorUserId: 'creator-1',
  creator: {
    id: 'creator-1',
    username: 'creator',
    displayName: 'Creator',
    avatarUrl: null,
  },
  inputSlots: [{ key: 'product', kind: 'image', label: 'Product', required: true }],
  outputKind: null,
  status: 'active',
  useCount: 18,
  estimatedTotalCredits: 12,
  createdAt: '2026-07-16T00:00:00.000Z',
  updatedAt: '2026-07-16T00:00:00.000Z',
  authoring: {
    sourceCanvasId: 'private-canvas',
    outputNodeId: 'private-node',
    activeVersionId: 'private-version',
  },
};

describe('TemplatesPage server bootstrap', () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.createServiceClient.mockReset();
    mocks.listActiveMediaTemplates.mockReset();
    mocks.catalogProps.mockReset();
    mocks.shownStudioTemplates = STUDIO_TEMPLATE_PAGES.map(({ slug }) => slug);
  });

  it('server-loads active templates and gives the public catalog hydrated data', async () => {
    const serviceClient = { source: 'service-client' };
    mocks.createServiceClient.mockReturnValue(serviceClient);
    mocks.listActiveMediaTemplates.mockResolvedValue([ACTIVE_TEMPLATE]);
    const { default: TemplatesPage } = await import('@/app/templates/page');

    render(await TemplatesPage());

    expect(screen.getByTestId('optional-auth')).toContainElement(screen.getByTestId('template-catalog'));
    expect(mocks.listActiveMediaTemplates).toHaveBeenCalledWith(serviceClient);
    expect(mocks.catalogProps).toHaveBeenCalledWith({
      initialTemplates: [expect.objectContaining({
        id: 'template-1',
        outputKind: 'video',
      })],
      initialNextCursor: 'next-page',
      presets: [],
      studioTemplates: ['anime-studio', 'in-the-hood', 'manga-to-anime'],
    });
    expect(mocks.catalogProps.mock.calls[0]?.[0]).not.toHaveProperty(
      'initialTemplates.0.authoring'
    );
  });

  // It asked not to be indexed whenever no template was stored, with Anime Studio on it (2026-12-22).
  it('is always indexable, and lists the studio\'s templates, with nothing stored', async () => {
    mocks.createServiceClient.mockReturnValue({ source: 'service-client' });
    mocks.listActiveMediaTemplates.mockResolvedValue([]);
    const { default: TemplatesPage, metadata } = await import('@/app/templates/page');

    expect(metadata.robots).toBeUndefined();
    expect(metadata.alternates?.canonical).toBe('/templates');
    const { container } = render(await TemplatesPage());
    const listed = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!);
    const items = [listed].flat().find((entry) => entry['@type'] === 'ItemList').itemListElement as Array<{ name: string; url: string }>;
    expect(items.map(({ name, url }) => [name, new URL(url).pathname]))
      .toEqual(STUDIO_TEMPLATE_PAGES.map(({ name, slug }) => [name, `/templates/${slug}`]));
    expect(items[0].name).toBe('Anime Studio');
  });

  it('leaves a template an operator switched off out of the page and of what search engines read', async () => {
    mocks.createServiceClient.mockReturnValue({ source: 'service-client' });
    mocks.listActiveMediaTemplates.mockResolvedValue([]);
    mocks.shownStudioTemplates = ['in-the-hood'];
    const { default: TemplatesPage } = await import('@/app/templates/page');
    const { container } = render(await TemplatesPage());

    expect(mocks.catalogProps).toHaveBeenCalledWith(expect.objectContaining({ studioTemplates: ['in-the-hood'] }));
    const listed = container.querySelector('script[type="application/ld+json"]')!.textContent!;
    expect(listed).toContain('/templates/in-the-hood');
    expect(listed).not.toContain('/templates/anime-studio');
  });

  it('hands the catalog the one-tap templates, and none when they could not be read', async () => {
    const preset = { slug: 'cosplay-transition', name: 'Cosplay transition' };
    mocks.createServiceClient.mockReturnValue({ source: 'service-client' });
    mocks.listActiveMediaTemplates.mockResolvedValue([ACTIVE_TEMPLATE]);
    const { default: TemplatesPage } = await import('@/app/templates/page');

    for (const [presets, drawn] of [[[preset], [preset]], [null, []]] as const) {
      mocks.livePresets = presets as unknown[] | null;
      render(await TemplatesPage());
      expect(mocks.catalogProps).toHaveBeenLastCalledWith(expect.objectContaining({ presets: drawn }));
    }
    mocks.livePresets = [];
  });

  it('falls back to the existing client fetch when the server bootstrap fails', async () => {
    const serverError = new Error('database unavailable');
    mocks.createServiceClient.mockReturnValue({ source: 'service-client' });
    mocks.listActiveMediaTemplates.mockRejectedValue(serverError);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { default: TemplatesPage } = await import('@/app/templates/page');

    render(await TemplatesPage());

    expect(mocks.catalogProps).toHaveBeenCalledWith({
      initialTemplates: undefined,
      initialNextCursor: null,
      presets: [],
      studioTemplates: ['anime-studio', 'in-the-hood', 'manga-to-anime'],
    });
    expect(consoleError).toHaveBeenCalledWith(
      'Failed to server-render the template catalog:',
      serverError
    );
    consoleError.mockRestore();
  });
});

describe('MyTemplatesPage', () => {
  it('offers the owner the public catalog, which always lists a template', async () => {
    const { default: MyTemplatesPage } = await import('@/app/templates/mine/page');

    render(MyTemplatesPage());
    expect(screen.getByTestId('require-auth')).toHaveAttribute('data-return-to', '/templates/mine');
    expect(mocks.catalogProps).toHaveBeenLastCalledWith({ mode: 'owner' });
  });
});
