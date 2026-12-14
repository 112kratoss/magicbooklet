'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, BadgeCheck, EyeOff, Loader2, PackageOpen, Sparkles, UserX } from 'lucide-react';

import StudioCard, { STUDIO_GRID_CLASS, StudioChip, StudioKindBadge } from '@/app/creations/StudioCard';
import { formatMoney, type SupportedCurrency } from '@/lib/currency';
import { keepListPages, readReturnPages, useKeptListForgets, withLaterPages } from '@/lib/list-return';
import { useLoadMoreOnScroll } from '@/lib/use-load-more-on-scroll';
import { formatPostResourceCreditAmount } from '@/lib/post-resource-bundles';
import { supabase } from '@/lib/supabase';

type UnlockItem = {
  unlockId: string;
  bundleId: string | null;
  postId: string | null;
  title: string;
  previewText: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  purchasedAt: string;
  purchasePriceUsdCents: number;
  paidWith: 'credits' | 'cash' | 'free';
  /** Credits spent, or the cash amount in minor units (paise, cents). */
  paidAmountSubunits: number | null;
  paidCurrency: string | null;
  hasNewerRevision: boolean;
  retired: boolean;
  tombstoned: boolean;
  /** No bundle or post is left: the creator deleted their account. */
  detached: boolean;
  isNsfw: boolean;
  post: {
    title: string;
    /** The full original: an MP4 for a video. */
    mediaUrl: string | null;
    mediaKind: 'image' | 'video' | null;
    /** A still (a video's poster), when a ready one exists. */
    previewUrl: string | null;
  } | null;
  creator: {
    username: string | null;
    displayName: string;
  };
};

type UnlockPage = {
  items: UnlockItem[];
  pageInfo: {
    total: number;
    hasMore: boolean;
    nextOffset: number | null;
  };
};

/** What the library shows: every page loaded, and where the next one starts. */
type UnlockList = {
  items: UnlockItem[];
  total: number;
  nextOffset: number | null;
};

const UNLOCKS_LIST_KEY = 'studio:unlocks';
const unlockIdOf = (item: UnlockItem) => item.unlockId;

function formatPurchaseDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime())
    ? ''
    : parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * What the buyer paid, in what they paid with. A Razorpay purchase reads in
 * its own currency, as its checkout quoted it (whole rupees, dollars with
 * cents); it used to read as a credit charge.
 */
function formatPaidLabel(item: Pick<UnlockItem, 'paidWith' | 'paidAmountSubunits' | 'paidCurrency'>): string {
  if (item.paidWith === 'free') return 'Free';
  const amount = item.paidAmountSubunits ?? 0;
  if (item.paidWith === 'credits') return formatPostResourceCreditAmount(amount);
  const currency = (item.paidCurrency ?? 'USD') as SupportedCurrency;
  return `${formatMoney(amount / 100, currency, currency === 'INR' ? 'en-IN' : 'en-US')} paid`;
}

/** A still for the tile; a video's own file is never one, since an `<img>` cannot draw it. */
function unlockThumbnailSrc(post: UnlockItem['post']): string | null {
  if (!post) return null;
  return post.previewUrl ?? (post.mediaKind === 'image' ? post.mediaUrl : null);
}

/**
 * A creator can delist or delete a post after someone unlocked it, so this list
 * is the only place a buyer is guaranteed to find what they paid for. Both
 * states are labelled rather than hidden — an unexplained missing item reads as
 * a bug, and the point of the tombstone is that nothing was actually lost.
 */
function UnlockStateBadge({ item }: { item: UnlockItem }) {
  // A deleted account leaves neither flag set, and this is the row that most
  // needs saying why its post is gone.
  if (item.detached) {
    return (
      <StudioChip tone="muted" icon={<UserX className="h-3 w-3" />}>
        Creator left
      </StudioChip>
    );
  }

  if (item.tombstoned) {
    return (
      <StudioChip tone="amber" icon={<Archive className="h-3 w-3" />}>
        Creator removed the post — yours to keep
      </StudioChip>
    );
  }

  if (item.retired) {
    return (
      <StudioChip tone="muted" icon={<Archive className="h-3 w-3" />}>
        No longer sold — yours to keep
      </StudioChip>
    );
  }

  if (item.hasNewerRevision) {
    return (
      <StudioChip tone="emerald" icon={<Sparkles className="h-3 w-3" />}>
        Creator added an update
      </StudioChip>
    );
  }

  return null;
}

/**
 * The unlocked post's still, or the package mark when there is none — also
 * when the URL no longer resolves, which is exactly the tombstoned and
 * delisted case: the creator's media can be gone while the unlock stays.
 *
 * A mature post's still waits under a plate until the buyer asks for it. The
 * purchase entitles them to it; the click is their consent on this screen, so
 * it reveals in place and asks the server nothing.
 */
function UnlockMedia({ src, isNsfw }: { src: string | null; isNsfw: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  if (!src || failedSrc === src) {
    return (
      <div className="flex aspect-[4/5] w-full items-center justify-center bg-black/60">
        <PackageOpen className="h-8 w-8 text-zinc-600" />
      </div>
    );
  }
  if (isNsfw && !revealed) {
    return (
      <div className="flex aspect-[4/5] w-full flex-col items-center justify-center gap-3 bg-zinc-950 px-4 text-center">
        <EyeOff className="h-6 w-6 text-zinc-500" aria-hidden="true" />
        <p className="text-sm font-semibold text-zinc-200">Mature content</p>
        <button
          type="button"
          aria-label="Show mature content"
          onClick={(event) => {
            // The tile sits inside the card's link: this click reveals, it does not open.
            event.preventDefault();
            event.stopPropagation();
            setRevealed(true);
          }}
          className="ui-focus-ring inline-flex min-h-10 items-center rounded-full border border-white/15 bg-white/[0.06] px-4 text-xs font-semibold text-zinc-100 transition hover:bg-white/[0.12]"
        >
          Show
        </button>
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setFailedSrc(src)}
      className="aspect-[4/5] w-full object-cover"
    />
  );
}

export default function UnlockLibrary() {
  // Back or Forward to the library draws what it had loaded, every page, at once (`list-return.ts`;
  // owner, 2026-12-14: Back from a recipe drew its first 24 under Load more). The first page is read
  // again behind it, and the pages after it stay.
  const [returned] = useState(() => readReturnPages<UnlockList>(UNLOCKS_LIST_KEY));
  const [list, setList] = useState<UnlockList>(() => returned ?? { items: [], total: 0, nextOffset: null });
  const { items, total, nextOffset } = list;
  // The account the pages were asked for, kept with them so they are drawn for no one else.
  const viewerRef = useRef<string | null | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(returned === null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const loadPage = useCallback(async (offset: number) => {
    const { data: { session } } = await supabase.auth.getSession();
    const response = await fetch(`/api/me/unlocks?offset=${offset}`, {
      headers: session?.access_token
        ? { Authorization: `Bearer ${session.access_token}` }
        : undefined,
    });

    if (!response.ok) {
      throw new Error('Failed to load your unlocked recipes.');
    }

    viewerRef.current = session?.user?.id ?? null;
    return await response.json() as UnlockPage;
  }, []);

  useEffect(() => {
    let cancelled = false;
    // A library drawn from Back stays drawn while its first page is read again.
    if (returned === null) setIsLoading(true);
    setError(null);

    (async () => {
      try {
        const page = await loadPage(0);
        if (cancelled) return;
        setList((current) => {
          const shown = withLaterPages(current.items, page.items, unlockIdOf, page.pageInfo.nextOffset !== null);
          return {
            items: shown,
            total: page.pageInfo.total,
            // Load more goes on after the pages kept, or after this one when it is all there is.
            nextOffset: shown.length > page.items.length ? current.nextOffset : page.pageInfo.nextOffset,
          };
        });
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : 'Failed to load your unlocked recipes.');
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadPage, reloadKey, returned]);

  // A list on screen keeps its pages again when kept lists are forgotten (`list-return.ts`).
  const keptListForgets = useKeptListForgets();
  useEffect(() => {
    if (isLoading || viewerRef.current === undefined) return;
    keepListPages(UNLOCKS_LIST_KEY, viewerRef.current, list);
  }, [isLoading, keptListForgets, list]);

  const loadMore = async () => {
    if (nextOffset === null || isLoadingMore) return;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await loadPage(nextOffset);
      setList((current) => {
        const shownIds = new Set(current.items.map(unlockIdOf));
        return {
          ...current,
          items: [...current.items, ...page.items.filter((item) => !shownIds.has(unlockIdOf(item)))],
          nextOffset: page.pageInfo.nextOffset,
        };
      });
    } catch (loadError) {
      // Kept apart from the first-load error: that one replaces the grid,
      // and a failed page 2 used to wipe the unlocks already on screen.
      setLoadMoreError(loadError instanceof Error ? loadError.message : 'Failed to load more recipes.');
    } finally {
      setIsLoadingMore(false);
    }
  };
  // The next page comes by itself as the reader scrolls near the end (owner, 2026-12-14); the
  // button stays for a failed page and for keyboard users.
  const listEnd = useLoadMoreOnScroll({
    list: 'studio-unlocks',
    hasMore: nextOffset !== null,
    loading: isLoadingMore,
    failed: loadMoreError !== null,
    onLoadMore: () => void loadMore(),
    cursor: nextOffset,
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-zinc-500">
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        Loading your unlocked recipes…
      </div>
    );
  }

  if (error && items.length === 0) {
    return (
      <div role="alert" className="flex flex-col items-start gap-4 rounded-2xl border border-red-400/20 bg-red-500/5 px-4 py-6 text-sm text-red-200">
        {error}
        <button
          type="button"
          onClick={() => setReloadKey((current) => current + 1)}
          className="ui-focus-ring inline-flex min-h-10 items-center gap-2 rounded-full border border-red-300/30 px-4 text-xs font-bold text-red-100 transition hover:bg-red-500/10"
        >
          Retry
        </button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="rounded-3xl border border-white/8 bg-zinc-900/40 px-6 py-14 text-center">
        <PackageOpen className="mx-auto h-8 w-8 text-zinc-600" />
        <h3 className="mt-4 text-base font-semibold text-white">No unlocked recipes yet</h3>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-400">
          When you unlock a creator&apos;s recipe, it lands here — and stays here, even if they
          later change or remove the post.
        </p>
        <Link
          href="/marketplace"
          className="mt-6 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:bg-zinc-200"
        >
          Browse recipes
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="text-sm text-zinc-500">
        {/* The library is "Unlocked recipes" on both platforms (B-F9); it counted "unlocks". */}
        {total} {total === 1 ? 'recipe' : 'recipes'} · yours permanently
      </div>

      <ul className={STUDIO_GRID_CLASS}>
        {items.map((item) => (
          <StudioCard
            key={item.unlockId}
            as="li"
            density="compact"
            // Not /showcase/:id -- that route only serves public, unarchived,
            // moderation-clean posts, so it 404s exactly the tombstoned and
            // delisted purchases this library exists to keep reachable. The
            // /unlocks route checks entitlement and sends the buyer on to the
            // post page only when that page would open for them.
            href={`/unlocks/${item.unlockId}`}
            media={<UnlockMedia src={unlockThumbnailSrc(item.post)} isNsfw={item.isNsfw} />}
            badge={(
              <StudioKindBadge tone="emerald" icon={<BadgeCheck className="h-3.5 w-3.5" />}>
                Unlocked
              </StudioKindBadge>
            )}
            chips={(
              <>
                <StudioChip tone={item.paidWith === 'free' ? 'sky' : 'emerald'}>
                  {formatPaidLabel(item)}
                </StudioChip>
                <UnlockStateBadge item={item} />
              </>
            )}
            title={item.title}
            subtitle={`by ${item.creator.displayName}`}
            summary={item.previewText || undefined}
            meta={[{ label: 'Unlocked', value: formatPurchaseDate(item.purchasedAt) }]}
          />
        ))}
      </ul>

      {loadMoreError ? (
        <p role="alert" className="text-center text-sm text-red-200">{loadMoreError}</p>
      ) : null}
      {nextOffset !== null ? (
        <div ref={listEnd} className="flex justify-center pt-2">
          {/* aria-disabled while a page is read, not disabled: a page asked for by itself never
              takes keyboard focus off the button. */}
          <button
            type="button"
            onClick={loadMore}
            aria-disabled={isLoadingMore || undefined}
            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-zinc-900/60 px-5 py-2.5 text-sm font-semibold text-zinc-200 transition hover:border-white/20 hover:bg-zinc-800 aria-disabled:opacity-60"
          >
            {isLoadingMore ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {loadMoreError ? 'Retry' : 'Load more'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
