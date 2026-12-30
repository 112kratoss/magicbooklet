import type { Metadata } from 'next';
import { createShowcaseLoadTiming } from '@/lib/showcase-load-timing';

import ShowcaseBootstrapClient from '@/app/showcase/ShowcaseBootstrapClient';
import { getShowcaseFeedPage } from '@/lib/showcase-feed';
import { toSourceToolFilterOptions } from '@/lib/source-tools';
import { listSourceToolsCatalog } from '@/lib/source-tools-server';
import {
    SHOWCASE_INITIAL_PAGE_SIZE,
    SHOWCASE_INITIAL_RENDER_COUNT,
    SHOWCASE_PAGE_SIZE,
    normalizeShowcaseCategory,
    normalizeShowcaseOffset,
    normalizeShowcaseResourceFilter,
    normalizeShowcaseSort,
    normalizeShowcaseUnlockFilter,
    toShowcaseBootstrapFeedPage,
    type ShowcaseFeedPage,
    type ShowcasePriorityPosterData,
} from '@/lib/showcase';
import { JsonLd } from '@/components/JsonLd';
import {
    buildBreadcrumbSchema,
    buildItemListSchema,
    createMetadata,
} from '@/lib/seo';
import { buildOptimizedPreviewImageUrl } from '@/lib/preview-images';
import { isTextOnlyPost } from '@/lib/post-feed-presentation';
import { getInlineShowcasePriorityPoster } from '@/lib/showcase-priority-poster';

type ShowcasePageProps = {
    searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const SHOWCASE_PARAM_KEYS = new Set(['category', 'sort', 'offset', 'page', 'tool', 'unlock', 'resource']);

// This page is query-dynamic. The viewer-neutral feed loaders own their TTLs.

function getFirstValue(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value;
}

/** The first tile's picture: the page's largest paint, whether a clip's still or an image. */
function getPriorityPoster(feed: ShowcaseFeedPage): {
    postId: string;
    mediaId: string;
    sourceUrl: string;
    preloadUrl: string;
} | null {
    const priorityItem = feed.items
        .filter((item) => !isTextOnlyPost(item))
        .slice(0, SHOWCASE_INITIAL_RENDER_COUNT)
        .find((item) => (
            Boolean(item.mediaItems?.length) || Boolean(item.mediaUrl && item.mediaKind)
        ));
    if (!priorityItem) {
        return null;
    }

    const cover = priorityItem.mediaItems
        ?.slice()
        .sort((left, right) => left.sortOrder - right.sortOrder)[0];
    return cover?.previewUrl
        ? {
            postId: priorityItem.id,
            mediaId: cover.id,
            sourceUrl: cover.previewUrl,
            preloadUrl: buildOptimizedPreviewImageUrl(cover.previewUrl),
        }
        : null;
}

export async function generateMetadata({ searchParams }: ShowcasePageProps): Promise<Metadata> {
    const resolvedSearchParams = searchParams ? await searchParams : {};
    const rawCategory = getFirstValue(resolvedSearchParams.category);
    const rawSort = getFirstValue(resolvedSearchParams.sort);
    const rawOffset = getFirstValue(resolvedSearchParams.offset);
    const rawPage = getFirstValue(resolvedSearchParams.page);
    const rawTool = getFirstValue(resolvedSearchParams.tool);
    const rawUnlock = getFirstValue(resolvedSearchParams.unlock);
    const rawResource = getFirstValue(resolvedSearchParams.resource);

    const category = normalizeShowcaseCategory(rawCategory);
    const sort = normalizeShowcaseSort(rawSort);
    const offset = normalizeShowcaseOffset(rawOffset, rawPage, SHOWCASE_PAGE_SIZE);
    const hasUnknownQuery = Object.keys(resolvedSearchParams).some((key) => !SHOWCASE_PARAM_KEYS.has(key));
    const hasNonDefaultVariant =
        hasUnknownQuery ||
        (typeof rawCategory === 'string' && category !== 'all') ||
        (typeof rawSort === 'string' && sort !== 'for-you') ||
        typeof rawTool === 'string' ||
        (typeof rawUnlock === 'string' && normalizeShowcaseUnlockFilter(rawUnlock) !== 'all') ||
        (typeof rawResource === 'string' && normalizeShowcaseResourceFilter(rawResource) !== 'all') ||
        offset > 0;

    return createMetadata({
        title: 'Explore',
        description:
            'Browse public Magic Booklet creations, creator notes, and production-ready examples of AI images, videos, motion-transfer ads, and reusable workflows.',
        path: '/showcase',
        keywords: ['AI showcase', 'UGC ad examples', 'AI image examples', 'AI video examples', 'creator tips'],
        noIndex: hasNonDefaultVariant,
    });
}

export default async function ShowcasePage({ searchParams }: ShowcasePageProps) {
    const resolvedSearchParams = searchParams ? await searchParams : {};
    const category = normalizeShowcaseCategory(getFirstValue(resolvedSearchParams.category));
    const sort = normalizeShowcaseSort(getFirstValue(resolvedSearchParams.sort));
    const tool = getFirstValue(resolvedSearchParams.tool) ?? null;
    const unlock = normalizeShowcaseUnlockFilter(getFirstValue(resolvedSearchParams.unlock));
    const resource = normalizeShowcaseResourceFilter(getFirstValue(resolvedSearchParams.resource));
    const offset = normalizeShowcaseOffset(
        getFirstValue(resolvedSearchParams.offset),
        getFirstValue(resolvedSearchParams.page),
        SHOWCASE_PAGE_SIZE
    );
    const initialLimit = offset === 0 ? SHOWCASE_INITIAL_PAGE_SIZE : SHOWCASE_PAGE_SIZE;

    const timing = createShowcaseLoadTiming('page_data');
    const initialFeedPromise = timing.measure('feed', () => getShowcaseFeedPage({
        // The grid shows media only; `all` in the URL means every media post.
        category: category === 'all' ? 'media' : category,
        sort,
        offset,
        limit: initialLimit,
        viewerUserId: null,
        tool,
        unlock,
        resource,
        countryCode: null,
    }));
    const sourceToolOptionsPromise = timing.measure('tools', () => listSourceToolsCatalog());
    const initialFeed = await initialFeedPromise;
    const priorityPoster = getPriorityPoster(initialFeed);
    const [sourceToolOptions, inlinePosterDataUrl] = await Promise.all([
        sourceToolOptionsPromise,
        priorityPoster
            ? timing.measure('poster', () => getInlineShowcasePriorityPoster(priorityPoster.sourceUrl))
            : Promise.resolve(null),
    ]);
    // Data readiness only: React rendering and stream completion follow later.
    timing.finish();
    const initialPriorityPoster: ShowcasePriorityPosterData | null = priorityPoster && inlinePosterDataUrl
        ? {
            postId: priorityPoster.postId,
            mediaId: priorityPoster.mediaId,
            dataUrl: inlinePosterDataUrl,
        }
        : null;

    // Only the default, indexable variant of this page carries an ItemList —
    // a filtered or paged view is `noIndex`, so listing its members would be
    // describing a page that is not in the index.
    const isIndexableVariant = category === 'all'
        && sort === 'for-you'
        && offset === 0
        && !tool
        && unlock === 'all'
        && resource === 'all';

    return (
        <>
            {isIndexableVariant && initialFeed.items.length > 0 ? (
                <JsonLd
                    data={[
                        buildItemListSchema(
                            'Magic Booklet showcase',
                            '/showcase',
                            initialFeed.items.map((item) => ({
                                name: item.title,
                                path: `/showcase/${item.id}`,
                            }))
                        ),
                        buildBreadcrumbSchema([
                            { name: 'Home', path: '/' },
                            { name: 'Showcase', path: '/showcase' },
                        ]),
                    ]}
                />
            ) : null}
            {priorityPoster && !initialPriorityPoster ? (
                <link
                    rel="preload"
                    as="image"
                    href={priorityPoster.preloadUrl}
                    fetchPriority="high"
                />
            ) : null}
            {/* A client component's props are written into every first load's
                flight data, so these two carry only what the web reads. */}
            <ShowcaseBootstrapClient
                initialFeed={toShowcaseBootstrapFeedPage(initialFeed)}
                initialCategory={category}
                initialSort={sort}
                initialTool={tool}
                initialUnlock={unlock}
                initialResource={resource}
                sourceToolOptions={toSourceToolFilterOptions(sourceToolOptions)}
                initialPriorityPoster={initialPriorityPoster}
            />
        </>
    );
}
