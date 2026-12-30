import Link from 'next/link';
import { Suspense, use } from 'react';

import { getAccentClasses, Text } from '@/components/DesignSystem';
import { HOME_FEED_DETAIL_CONTEXT, HomeFeedSkeleton } from '@/components/HomeFeedSkeleton';
import HomeExperience from '@/components/HomeExperience';
import HomeShelf, { type HomeShelfInlinePoster } from '@/components/HomeShelf';
import { JsonLd } from '@/components/JsonLd';
import SignInWorkspaceCard from '@/components/SignInWorkspaceCard';
import WhatsNewModelsCard from '@/components/WhatsNewModelsCard';
import FeedClient from '@/app/feed/FeedClient';
import { loadAnonymousHomeFeed, loadAnonymousHomeShelf } from '@/lib/anonymous-home-data';
import type { HomeWhatsNewModel } from '@/lib/home-dashboard';
import { loadHomeWhatsNewModels } from '@/lib/home-dashboard-service';
import type { HomeShelfItem } from '@/lib/home-shelf';
import { withAgesDrawnAt, type DrawnFeedPage } from '@/lib/post-feed-presentation';
import { PRICING_CURRENCY, PRICING_PLAN_MAP } from '@/lib/pricing';
import { getInlineShowcasePriorityPoster } from '@/lib/showcase-priority-poster';
import {
  buildOrganizationSchema,
  buildSoftwareApplicationSchema,
  buildWebSiteSchema,
  siteConfig,
} from '@/lib/seo';

/**
 * The signed-out `/`. Same shell as the signed-in dashboard — community feed
 * in the center, context rail on the right — so the product looks like itself
 * before anyone signs in. A compact hero keeps the page's search-visible
 * promise and the conversion path above the feed.
 *
 * Everything here must stay statically prerenderable: no cookies, no headers,
 * no server auth reads, and no `searchParams` (feed lane switching happens
 * client-side inside FeedClient, which reads `?chip=` itself after mount).
 * Pinned by anonymous-home-page-cache.test.tsx.
 */

async function AnonymousFeedSection({ data }: { data: Promise<DrawnFeedPage> }) {
  const { feed, renderedAt } = await data;

  if (!feed) {
    // The loader failed during this render. This page is cached and shared, so
    // an error baked into it would greet every visitor until the next
    // regeneration; the client lane fetches page one itself instead, with a
    // Retry that works in the browser.
    return (
      <FeedClient
        initialFeed={null}
        initialChipId="for-you"
        detailContext={HOME_FEED_DETAIL_CONTEXT}
      />
    );
  }

  return (
    <FeedClient
      initialFeed={feed}
      initialChipId="for-you"
      detailContext={HOME_FEED_DETAIL_CONTEXT}
      renderedAt={renderedAt}
    />
  );
}

function AnonymousModelsSection({ data }: { data: Promise<HomeWhatsNewModel[]> }) {
  return <WhatsNewModelsCard models={use(data)} />;
}

/** How many of the shelf's cards a phone shows whole. */
const SHELF_CARDS_IN_VIEW_ON_A_PHONE = 2;

/**
 * One shelf picture, written into the page. The shelf opens the page, so on a
 * phone its first two pictures are the largest paint, both the same size, and
 * as files they arrive among all the scripts (4.4 s on Lighthouse's phone,
 * 2026-12-28). The second card's where the first's is over the size that is
 * worth writing twice, in the HTML and in the page's data
 * (`SHOWCASE_PRIORITY_POSTER_MAX_BYTES`). Both are asked for at once, so slow
 * storage holds the page for one time limit, not two.
 */
async function loadShelfInlinePoster(items: HomeShelfItem[]): Promise<HomeShelfInlinePoster | null> {
  const posters = await Promise.all(items.slice(0, SHELF_CARDS_IN_VIEW_ON_A_PHONE).map(async (item) => {
    const dataUrl = item.kind === 'creation' ? await getInlineShowcasePriorityPoster(item.posterUrl) : null;
    return dataUrl ? { creationId: item.id, dataUrl } : null;
  }));
  return posters.find((poster) => poster !== null) ?? null;
}

async function AnonymousShelfSection({ data }: { data: Promise<HomeShelfItem[]> }) {
  const items = await data;
  return <HomeShelf items={items} offerFreeToTry inlinePoster={await loadShelfInlinePoster(items)} />;
}

function AnonymousHero({ shelf }: { shelf: Promise<HomeShelfItem[]> }) {
  // A plain div, not <header>: inside <main> the browser maps <header> to a
  // second `banner` landmark, which competes with the app shell's real one.
  return (
    <div>
      {/*
        The page needs exactly one h1 — for the document outline screen-reader
        users navigate by, and for the search result this statically
        prerendered page exists to win.

        It is the tagline, "Create, share and earn." (owner, 2026-11-05), its
        earning half in the commerce accent: the hero says Magic Booklet is
        somewhere to share and earn from what you make, not only a tool to make
        it. Before that it was "Create the magic. Sell the method." (owner,
        2026-10-31), which replaced "Create AI videos, images, and
        motion-transfer UGC ads", which framed the product as an ad generator;
        the category words a search matches stay in this page's title and
        description (`src/app/page.tsx`). Before that it was `sr-only` and read
        "What will you create today?", which gave a crawler nothing, since the
        only other headings on `/` are feed post titles. Visible, above the
        shelf, at the page title's own size (36px, 48px from 640px wide). The
        accented half is an inline-block, so a narrow screen breaks the line
        before "and earn." rather than inside it.
      */}
      <Text as="h1" variant="pageTitle" className="mb-6 max-w-3xl">
        {siteConfig.tagline.lead}{' '}
        <span className={`inline-block ${getAccentClasses('commerce').accentText}`}>
          {siteConfig.tagline.earn}
        </span>
      </Text>
      {/*
        No Suspense boundary here, unlike the signed-in page. Once a page is over
        12.8 KB, React writes a boundary's content after the page and moves it in
        with a script, with or without a fallback: the shelf landed a second in,
        above everything already drawn (a layout shift of 0.25, 2026-12-30).
        Without one it is written where it stands. Only a stale session on /home
        renders it on request, and then waits for a read that is cached and, while
        the picture is not kept yet, for it: `SHOWCASE_PRIORITY_POSTER_TIMEOUT_MS`
        at most.
      */}
      <AnonymousShelfSection data={shelf} />
    </div>
  );
}

function AnonymousFooter() {
  return (
    <footer className="relative z-10 border-t border-[var(--ui-border-subtle)] bg-[var(--ui-bg-app)] px-6 py-8 text-sm text-[var(--ui-text-faint)]">
      <div className="studio-shell flex flex-col items-center justify-between gap-4 sm:flex-row">
        <p>© {new Date().getFullYear()} Magic Booklet.</p>
        {/* The model price list, comparisons, guides and feature pages were
            reachable only through sitemap.xml. */}
        <nav className="flex flex-wrap justify-center gap-x-5 gap-y-2" aria-label="Product">
          <Link href="/models" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Models</Link>
          <Link href="/alternatives" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Compare</Link>
          <Link href="/blog" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Blog</Link>
          <Link href="/ai-image-generator" prefetch={false} className="hover:text-[var(--ui-text-primary)]">AI images</Link>
          <Link href="/ai-video-generator" prefetch={false} className="hover:text-[var(--ui-text-primary)]">AI video</Link>
          <Link href="/ai-motion-transfer" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Motion transfer</Link>
          <Link href="/ai-workflow-builder" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Workflows</Link>
          {/* The MCP setup page: how Claude, Codex or Cursor is connected to an account. */}
          <Link href="/developers/mcp" prefetch={false} className="hover:text-[var(--ui-text-primary)]">AI agents</Link>
        </nav>
        <nav className="flex flex-wrap justify-center gap-x-5 gap-y-2" aria-label="Legal and support">
          <Link href="/contact" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Contact</Link>
          <Link href="/child-safety" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Child safety</Link>
          <Link href="/privacy" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Privacy</Link>
          <Link href="/terms" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Terms</Link>
          <Link href="/cancellation" prefetch={false} className="hover:text-[var(--ui-text-primary)]">Cancellation</Link>
        </nav>
      </div>
    </footer>
  );
}

export default function AnonymousHome() {
  // The feed and the shelf through caches kept as long as the page: read
  // straight from their own, they held `/` to a one-minute rebuild
  // (anonymous-home-data.ts).
  // With the moment its cards' ages are drawn at: a visit can hydrate this page up to its whole
  // window later, and draws them as drawn here (FeedClient's `renderedAt`).
  const feedPromise = loadAnonymousHomeFeed().then((feed) => withAgesDrawnAt(feed));
  const modelsPromise = loadHomeWhatsNewModels();
  const shelfPromise = loadAnonymousHomeShelf();

  return (
    <>
      <JsonLd data={buildWebSiteSchema()} />
      <JsonLd data={buildOrganizationSchema()} />
      <JsonLd
        data={buildSoftwareApplicationSchema({
          name: siteConfig.name,
          path: '/',
          // The brand's own line, not the ad-maker one it replaced ("helps
          // teams generate … motion-transfer ads") when the site was renamed.
          description: siteConfig.description,
          featureList: ['AI images', 'AI videos', 'Motion transfer', 'Workflows'],
          includeMobileApps: true,
          offers: [
            {
              name: `${PRICING_PLAN_MAP.starter.name} credits`,
              price: PRICING_PLAN_MAP.starter.priceInr,
              priceCurrency: PRICING_CURRENCY,
            },
          ],
        })}
      />

      <HomeExperience
        hero={<AnonymousHero shelf={shelfPromise} />}
        inlineStrip={<SignInWorkspaceCard variant="inline" />}
        feed={(
          <Suspense fallback={<HomeFeedSkeleton />}>
            <AnonymousFeedSection data={feedPromise} />
          </Suspense>
        )}
        rail={(
          <>
            <SignInWorkspaceCard />
            <Suspense fallback={null}>
              <AnonymousModelsSection data={modelsPromise} />
            </Suspense>
          </>
        )}
        footer={<AnonymousFooter />}
      />
    </>
  );
}
