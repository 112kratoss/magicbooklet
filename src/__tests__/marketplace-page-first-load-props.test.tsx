import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import MarketplacePage from '@/app/marketplace/page';

// Read once, as the module that knows our storage loads.
vi.hoisted(() => { process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co'; });
const listMock = vi.hoisted(() => vi.fn(async (): Promise<{ items: unknown[] }> => ({ items: [] })));
const marketplaceBootstrapPropsMock = vi.hoisted(() => vi.fn());
const sourceToolCatalog = vi.hoisted(() => [
  {
    slug: 'runway',
    label: 'Runway',
    models: [{ slug: 'gen-4', label: 'Gen-4', capabilities: ['video'], status: 'current', aliases: [] }],
    supportedMediaKinds: ['image', 'video'],
    toolType: 'platform',
    capabilities: ['image', 'video'],
    catalogTier: 'featured',
    status: 'current',
    providerSlug: 'runway',
    aliases: ['Runway ML'],
  },
  { slug: 'magicbooklet', label: 'magicbooklet', models: [], supportedMediaKinds: ['image', 'video'] },
]);

vi.mock('@/lib/post-resource-bundles-server', () => ({
  getMarketplaceResourceList: () => listMock(),
}));

vi.mock('@/lib/source-tools-server', () => ({
  listSourceToolsCatalog: () => Promise.resolve(sourceToolCatalog),
}));

vi.mock('@/app/marketplace/MarketplaceBootstrap', () => ({
  default: (props: unknown) => {
    marketplaceBootstrapPropsMock(props);
    return <div data-testid="marketplace-bootstrap" />;
  },
}));

describe('MarketplacePage first load', () => {
  // A client component's props are written into the flight data of every
  // first load; the tool filters draw each tool's label and link its slug.
  it('hands the client each tool filter’s slug and label alone', async () => {
    await act(async () => {
      render(await MarketplacePage());
    });

    expect(await screen.findByTestId('marketplace-bootstrap')).toBeInTheDocument();
    expect(marketplaceBootstrapPropsMock).toHaveBeenLastCalledWith(expect.objectContaining({
      sourceToolOptions: [
        { slug: 'runway', label: 'Runway' },
        { slug: 'magicbooklet', label: 'Magic Booklet' },
      ],
    }));
    // The cached page is the plain storefront: the address is read in the browser.
    expect(marketplaceBootstrapPropsMock).toHaveBeenLastCalledWith(expect.objectContaining({
      initialFilters: { access: 'all', resource: 'all', tool: '', sort: 'recent', q: '' },
    }));
    expect(Object.keys(marketplaceBootstrapPropsMock.mock.lastCall?.[0] ?? {})).not.toContain('shortQuery');
  });

  // The first recipe's picture is a phone's largest paint, and a `<video>`
  // poster is asked for last, beside the scripts: 2.5 s, just over the budget
  // (Lighthouse's phone, 2026-12-28).
  describe('the first recipe\'s picture', () => {
    const PREVIEW = 'https://project.supabase.co/storage/v1/object/public/showcase_media/cover.preview.abcdef0123456789.webp';
    const recipe = (mediaPreviewUrl: string | null) => ({ post: { mediaUrl: 'https://project.supabase.co/clip.mp4', mediaKind: 'video', mediaPreviewUrl } });
    const preloads = async (items: unknown[]) => {
      listMock.mockResolvedValue({ items });
      await act(async () => {
        render(await MarketplacePage());
      });
      return [...document.querySelectorAll('link[rel="preload"][as="image"]')]
        .map((link) => [link.getAttribute('href'), link.getAttribute('fetchpriority')]);
    };

    // The unmount after each test takes the page's own link out of the head.
    afterEach(() => {
      listMock.mockResolvedValue({ items: [] });
    });

    it('is asked for with the page, and no other recipe\'s', async () => {
      expect(await preloads([recipe(PREVIEW), recipe(PREVIEW.replace('cover', 'second'))])).toEqual([[PREVIEW, 'high']]);
    });

    // Any other picture is drawn at an address the browser picks by its width.
    it.each([
      ['has none', recipe(null)],
      ['is not one of our bounded previews', recipe('https://project.supabase.co/storage/v1/object/public/showcase_media/cover.png')],
      ['belongs to a recipe without a post', { post: null }],
    ])('is left alone where it %s', async (_label, item) => {
      expect(await preloads([item])).toEqual([]);
    });
  });
});
