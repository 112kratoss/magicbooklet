import type { Metadata } from 'next';

import { OptionalAuth } from '@/components/RouteAuthBoundary';
import TemplateCatalogClient from '@/components/templates/TemplateCatalogClient';
import type { MediaTemplate } from '@/components/templates/types';
import { JsonLd } from '@/components/JsonLd';
import { loadLivePresets } from '@/lib/generation-preset-pages';
import { listActiveMediaTemplatesPage } from '@/lib/media-template-service';
import { createServiceClient } from '@/lib/server-helpers';
import {
  buildBreadcrumbSchema,
  buildItemListSchema,
  createMetadata,
} from '@/lib/seo';
import { ANIME_STUDIO_NAME } from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

export const revalidate = 300;

async function loadInitialTemplates(): Promise<{ templates: MediaTemplate[]; nextCursor: string | null } | undefined> {
  try {
    const page = await listActiveMediaTemplatesPage(createServiceClient());
    return { nextCursor: page.nextCursor, templates: page.templates.map((template) => {
      const publicTemplate = {
        ...template,
        outputKind: template.outputKind ?? 'video',
      };
      delete publicTemplate.authoring;
      return publicTemplate;
    }) };
  } catch (error) {
    // Keep the catalog usable when the server-side bootstrap is unavailable.
    // An undefined value tells the client to retry through the public API.
    console.error('Failed to server-render the template catalog:', error);
    return undefined;
  }
}

// Always indexable: the page lists Anime Studio, which is part of the site, whatever is stored.
export const metadata: Metadata = createMetadata({
  title: 'Media Templates',
  description:
    'Pick a template, type your idea or add your photo or clip, see the price, and get the result. Start with Anime Studio: one line in, a finished anime scene out.',
  path: '/templates',
  keywords: [
    'AI content templates',
    'reusable AI workflows',
    'AI video templates',
    'AI image templates',
  ],
});

export default async function TemplatesPage() {
  const [initialPage, presets] = await Promise.all([loadInitialTemplates(), loadLivePresets()]);

  const listedTemplates = [
    // In the order the page draws them: Anime Studio, then the one-tap templates
    // (generation-preset-pages.ts), then the community's.
    { name: ANIME_STUDIO_NAME, slug: 'anime-studio' },
    ...(presets ?? []).map((preset) => ({ name: preset.name, slug: preset.slug })),
    ...(initialPage?.templates ?? [])
      .filter((template): template is MediaTemplate & { slug: string } => Boolean(template.slug)),
  ];

  return (
    <OptionalAuth>
      <JsonLd
        data={[
          buildItemListSchema(
            'Media templates',
            '/templates',
            listedTemplates.map((template) => ({
              name: template.name,
              path: `/templates/${template.slug}`,
            }))
          ),
          buildBreadcrumbSchema([
            { name: 'Home', path: '/' },
            { name: 'Templates', path: '/templates' },
          ]),
        ]}
      />
      <TemplateCatalogClient
        initialTemplates={initialPage?.templates}
        initialNextCursor={initialPage?.nextCursor ?? null}
        presets={presets ?? []}
      />
    </OptionalAuth>
  );
}
