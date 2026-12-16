import { headers } from 'next/headers';
import { Suspense, use } from 'react';

import AnonymousHome from '@/components/AnonymousHome';
import { HOME_FEED_DETAIL_CONTEXT, HomeFeedSkeleton } from '@/components/HomeFeedSkeleton';
import HomeExperience from '@/components/HomeExperience';
import HomeShelf, { HomeShelfPlaceholder } from '@/components/HomeShelf';
import WhatsNewModelsCard from '@/components/WhatsNewModelsCard';
import FeedClient from '@/app/feed/FeedClient';
import StaleSessionRecovery from '@/app/home/StaleSessionRecovery';
import WorkspaceCard from '@/app/home/WorkspaceCard';
import type { HomeWhatsNewModel, HomeWorkspaceGenerationView } from '@/lib/home-dashboard';
import type { HomeShelfItem } from '@/lib/home-shelf';
import { homeShelfHasEnoughPins, loadHomeShelf } from '@/lib/home-shelf-server';
import {
  loadHomeFeed,
  loadHomeWhatsNewModels,
  loadHomeWorkspaceGenerations,
} from '@/lib/home-dashboard-service';
import { getFeedChip } from '@/lib/post-feed-chips';
import { withAgesDrawnAt, type DrawnFeedPage } from '@/lib/post-feed-presentation';
import { getServerAuthState } from '@/lib/supabase-server';

type HomeDashboardPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function getFirstValue(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function HomeFeedSection({
  data,
  initialChipId,
}: {
  data: Promise<DrawnFeedPage>;
  initialChipId: ReturnType<typeof getFeedChip>['id'];
}) {
  // A null feed (the loader failed) hands the client an empty lane that
  // fetches page one itself, with its own Retry: a server-side failure used to
  // show a link back to the same render.
  const { feed, renderedAt } = use(data);

  return (
    <FeedClient
      initialFeed={feed}
      initialChipId={initialChipId}
      detailContext={HOME_FEED_DETAIL_CONTEXT}
      renderedAt={renderedAt}
    />
  );
}

function HomeWorkspaceSection({
  data,
  variant,
}: {
  data: Promise<HomeWorkspaceGenerationView[]>;
  variant: 'rail' | 'inline';
}) {
  const generations = use(data);

  return <WorkspaceCard initialGenerations={generations} variant={variant} />;
}

function HomeModelsSection({ data }: { data: Promise<HomeWhatsNewModel[]> }) {
  return <WhatsNewModelsCard models={use(data)} />;
}

function HomeShelfSection({ data }: { data: Promise<HomeShelfItem[]> }) {
  // A member already holds the welcome credits "Free to try" promises.
  return <HomeShelf items={use(data)} offerFreeToTry={false} />;
}

function WorkspaceRailFallback() {
  return (
    <div className="ui-card relative min-h-40 overflow-hidden p-5" aria-label="Loading workspace">
      <div className="absolute inset-0 -translate-x-full animate-[skeleton-shimmer_1.5s_linear_infinite] bg-gradient-to-r from-transparent via-white/5 to-transparent" />
    </div>
  );
}

/**
 * The signed-in home: the same feed-first shell the signed-out `/` renders,
 * with the rail's sign-in card swapped for live workspace context. Served on
 * `/` via the middleware rewrite (see src/proxy.ts).
 *
 * A hinted-but-invalid session falls back to the signed-out page in place —
 * a redirect back to `/` would loop through the same rewrite — and
 * StaleSessionRecovery then either refreshes into the dashboard or lets the
 * dead cookie clear.
 */
export default async function HomeDashboardPage({ searchParams }: HomeDashboardPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const auth = await getServerAuthState();

  if (!auth.session?.user) {
    return (
      <>
        <StaleSessionRecovery />
        <AnonymousHome />
      </>
    );
  }

  const chip = getFeedChip(getFirstValue(resolvedSearchParams.chip));
  const viewerUserId = auth.session.user.id;
  // Page one prices in the viewer's currency, as the API pages after it do.
  const countryCode = (await headers()).get('x-vercel-ip-country');

  // Kicked off in parallel; each section streams in behind its own Suspense
  // boundary as its data settles.
  // With the moment its cards' ages are drawn at, which the browser hydrates them at.
  const feedPromise = loadHomeFeed({ viewerUserId, chip, countryCode }).then((feed) => withAgesDrawnAt(feed));
  const workspacePromise = loadHomeWorkspaceGenerations({ userId: viewerUserId });
  const modelsPromise = loadHomeWhatsNewModels();
  const shelfPromise = loadHomeShelf({
    viewerUserId,
    isAnonymous: auth.session.user.is_anonymous === true,
  });

  return (
    <HomeExperience
      hero={(
        // The row's place is held while it streams, so the feed below does not
        // jump when it lands; with too few pins for a shelf there is none to hold.
        <Suspense fallback={homeShelfHasEnoughPins() ? <HomeShelfPlaceholder /> : null}>
          <HomeShelfSection data={shelfPromise} />
        </Suspense>
      )}
      inlineStrip={(
        <Suspense fallback={null}>
          <HomeWorkspaceSection data={workspacePromise} variant="inline" />
        </Suspense>
      )}
      feed={(
        <Suspense fallback={<HomeFeedSkeleton activeChipId={chip.id} />}>
          <HomeFeedSection data={feedPromise} initialChipId={chip.id} />
        </Suspense>
      )}
      rail={(
        <>
          <Suspense fallback={<WorkspaceRailFallback />}>
            <HomeWorkspaceSection data={workspacePromise} variant="rail" />
          </Suspense>
          <Suspense fallback={null}>
            <HomeModelsSection data={modelsPromise} />
          </Suspense>
        </>
      )}
    />
  );
}
