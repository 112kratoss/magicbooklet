import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    templates: vi.fn(),
    studioTemplates: vi.fn(),
}));

vi.mock('@/lib/sitemap-entries', () => ({
    getIndexableShowcasePosts: async () => [],
    getIndexableCreators: async () => [],
    getIndexableTemplates: () => mocks.templates(),
}));

vi.mock('@/lib/studio-template-switches', () => ({
    loadShownStudioTemplates: () => mocks.studioTemplates(),
}));

vi.mock('@/lib/model-pages', () => ({
    listPublicModels: async () => [],
    toModelSlug: (id: string) => id,
}));

vi.mock('@/lib/blog', () => ({
    getSortedPostsData: () => [],
}));

import sitemap from '@/app/sitemap';
import { DEFAULT_APP_STORE_URL, DEFAULT_PLAY_STORE_URL } from '@/lib/app-store-links';
import { buildOrganizationSchema, buildSoftwareApplicationSchema, siteConfig } from '@/lib/seo';
import { STUDIO_TEMPLATE_PAGES } from '@/lib/studio-template-pages';

async function sitemapPaths() {
    return (await sitemap()).map((entry) => entry.url.replace(siteConfig.siteUrl, '') || '/');
}

describe('sitemap routes (SEO audit, 2026-11-13)', () => {
    beforeEach(() => {
        mocks.templates.mockReset();
        mocks.templates.mockResolvedValue([]);
        mocks.studioTemplates.mockResolvedValue(STUDIO_TEMPLATE_PAGES.map(({ slug }) => slug));
    });

    it('lists the marketplace', async () => {
        expect(await sitemapPaths()).toContain('/marketplace');
    });

    // The studio's templates are part of the site, so the catalog is never empty (2026-12-22).
    it('lists the templates catalog and each of the studio\'s templates with nothing stored', async () => {
        const paths = await sitemapPaths();

        expect(paths.filter((path) => path.startsWith('/templates'))).toEqual(['/templates', ...STUDIO_TEMPLATE_PAGES.map(({ slug }) => `/templates/${slug}`)]);
        expect(paths).toContain('/templates/anime-studio');
    });

    it('leaves out one an operator switched off', async () => {
        mocks.studioTemplates.mockResolvedValue(['in-the-hood']);

        expect((await sitemapPaths()).filter((path) => path.startsWith('/templates'))).toEqual(['/templates', '/templates/in-the-hood']);
    });

    it('lists each stored template beside them', async () => {
        mocks.templates.mockResolvedValue([{ slug: 'product-reveal', updated_at: null }]);

        expect(await sitemapPaths()).toContain('/templates/product-reveal');
    });
});

describe('app schema', () => {
    // The app's store listings are where the product installs; an
    // Organization's `sameAs` is for pages about the organization itself
    // (review of #792).
    it('gives the product its store listings as install addresses', () => {
        const schema = buildSoftwareApplicationSchema({
            name: siteConfig.name,
            path: '/',
            description: 'x',
            includeMobileApps: true,
        });

        expect(schema.operatingSystem).toBe('Web, iOS, Android');
        expect(schema.installUrl).toEqual([DEFAULT_APP_STORE_URL, DEFAULT_PLAY_STORE_URL]);
    });

    it('leaves other pages\' product schema as the web app alone', () => {
        const schema = buildSoftwareApplicationSchema({ name: siteConfig.name, path: '/pricing', description: 'x' });

        expect(schema.operatingSystem).toBe('Web');
        expect(schema).not.toHaveProperty('installUrl');
    });

    it('keeps the store listings off the Organization', () => {
        expect(buildOrganizationSchema()).not.toHaveProperty('sameAs');
    });
});

describe('site name', () => {
    afterEach(() => {
        vi.unstubAllEnvs();
        vi.resetModules();
    });

    // What Google prints above a result's address; it printed the domain while
    // `/` had no WebSite block (2026-11-14).
    // Not the one-word "Magicbooklet": a backup Google strongly considers
    // would offer it the name the site dropped (review of #800).
    it('names the site Magic Booklet, with the domain as its only fallback', async () => {
        vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://magicbooklet.com/');
        vi.resetModules();
        const { buildWebSiteSchema } = await import('@/lib/seo');

        expect(buildWebSiteSchema()).toEqual({
            '@context': 'https://schema.org',
            '@type': 'WebSite',
            name: 'Magic Booklet',
            alternateName: ['magicbooklet.com'],
            url: 'https://magicbooklet.com/',
        });
    });
});
