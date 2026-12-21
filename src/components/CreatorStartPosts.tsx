'use client';

import Link from 'next/link';
import { Component, memo, Suspense, use, useMemo, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { LayoutTemplate, Play, Repeat2 } from 'lucide-react';
import clsx from 'clsx';

import { CREATOR_NOTE_LINK_CLASS, creditsWords, SIDEWAYS_TRACK_CLASS } from '@/components/CreatorColumn';
import { HoverVideo } from '@/components/HoverVideo';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { useMediaLoadingPreferences } from '@/components/useMediaLoadingPreferences';
import { CREATOR_START_POSTS_SHOWN, pickStartPosts, startPostRemixCost, type CreatorStartPost } from '@/lib/creator-start-posts';
import { homeShelfCreatorLabel } from '@/lib/home-shelf-copy';
import { isGeneratedPreviewImage } from '@/lib/preview-images';
import type { RemixTool } from '@/lib/remix-tools';
import { buildShowcaseDetailPath } from '@/lib/share';

/**
 * The shelf's posts on the creator pages (owner, 2026-10-28; artboards Main and
 * Generating): "Start from a post" in the empty canvas beside the column, a strip in the
 * column where the canvas sits under it, and "While you wait" under a run at work. Each
 * card's Remix says what its remix costs: the run on the post's own model and settings,
 * where the page opens it whatever the balance (`startPostRemixCost`). The page hands over
 * the posts themselves when they are in by the time it draws (`startPostsWithin`), so they
 * and their pictures come with the page's first part; otherwise still on their way, and each
 * place reads them in a boundary of its own (`WithStartPosts`), so the creator never waits on them.
 */

/** The posts the page was handed, or their read still on its way: none for a remix, which opens on its own post. */
export type StartPostsSource = CreatorStartPost[] | Promise<CreatorStartPost[]> | null | undefined;

/**
 * The posts come in the page's stream, and a stream cut off on the way rejects them:
 * thrown to the nearest error boundary, which nothing under the root layout is, the whole
 * creator gave way to Next's error page. Caught here, the place draws what it draws
 * without posts.
 */
class StartPostsErrorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    // Caught here, it never reaches Next's own reportError, which is what Sentry hears.
    window.reportError?.(error);
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * The posts a place shows: the creator's own tool first and, within it, the model it is on
 * (`modelId`), as many as Home's row. Ordered again when the model changes: a draft read back, or
 * the creator's own pick.
 */
function OrderedList({ posts, tool, modelId, children }: {
  posts: CreatorStartPost[];
  tool: RemixTool;
  modelId: string | null;
  children: (posts: CreatorStartPost[]) => ReactNode;
}) {
  const ordered = useMemo(() => pickStartPosts(posts, tool, CREATOR_START_POSTS_SHOWN, modelId), [posts, tool, modelId]);
  return <>{children(ordered)}</>;
}

function OrderedPosts({ source, tool, modelId, children }: {
  source: Promise<CreatorStartPost[]>;
  tool: RemixTool;
  modelId: string | null;
  children: (posts: CreatorStartPost[]) => ReactNode;
}) {
  const posts = use(source);
  return <OrderedList posts={posts} tool={tool} modelId={modelId}>{children}</OrderedList>;
}

/**
 * One place's posts: drawn at once when the page was handed them, else read in a boundary of its
 * own, `loading` while they are on their way and `failed` where they never came.
 */
function WithStartPosts({ source, tool, modelId, loading, failed, children }: {
  source: CreatorStartPost[] | Promise<CreatorStartPost[]>;
  tool: RemixTool;
  modelId: string | null;
  loading: ReactNode;
  failed: ReactNode;
  children: (posts: CreatorStartPost[]) => ReactNode;
}) {
  if (Array.isArray(source)) return <OrderedList posts={source} tool={tool} modelId={modelId}>{children}</OrderedList>;
  return (
    <StartPostsErrorBoundary fallback={failed}>
      <Suspense fallback={loading}>
        <OrderedPosts source={source} tool={tool} modelId={modelId}>{children}</OrderedPosts>
      </Suspense>
    </StartPostsErrorBoundary>
  );
}

/** "Remix · 140", and the words a screen reader hears for it. */
function remixWords(post: CreatorStartPost) {
  const cost = startPostRemixCost(post);
  const creator = homeShelfCreatorLabel(post.creator);
  const of = `“${post.title}”${creator ? ` by ${creator}` : ''}`;
  return {
    face: cost === null ? 'Remix' : `Remix · ${cost}`,
    label: `Remix ${of}${cost === null ? '' : `, ${creditsWords(cost)}`}`,
  };
}

/**
 * How many of a place's first pictures are asked for with the page: the canvas's first row at its
 * narrowest, and what a phone's strip shows before it is scrolled.
 */
const FIRST_PICTURES = 3;

/**
 * A post's picture. The first ones of the empty canvas and of the strip (`eager`) are asked for as the
 * page's HTML is read, ahead of the rest: lazy, they waited until their part of the page was shown and
 * laid out, and on magicbooklet.com they were asked for at about 1.7 s and were the page's LCP at
 * 1.84 s (the web sweep of 2026-11-17). Every other one stays lazy: React's server render preloads
 * every picture that is not, in the page's head, an off-screen card of a phone's sideways strip
 * included. And each is asked for once: `OptimizedPreviewImage` hands next/image an `onError`, and
 * next/image sets every picture's `src` again once the page has hydrated, to replay an error React
 * never saw, which asks for the picture again where the browser has not kept it and draws it blank
 * until it is back. Here an error before hydration is read off the element as React attaches to it.
 * A media worker's preview (`isGeneratedPreviewImage`) skipped the optimizer already; any other source
 * still goes through it, lazy as before, since each place asks the optimizer for its own width of it.
 */
function PostPicture({ src, sizes, eager }: { src: string; sizes: string; eager: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!isGeneratedPreviewImage(src)) {
    return <OptimizedPreviewImage previewSrc={src} alt="" sizes={sizes} className="object-cover" />;
  }
  if (failedSrc === src) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a ready-made preview, which next/image would ask for twice
    <img
      ref={eager ? (picture) => {
        // Asked for with the page's HTML: one that failed before hydration is broken by now.
        if (picture?.complete && picture.naturalWidth === 0) setFailedSrc(src);
      } : undefined}
      src={src}
      alt=""
      loading={eager ? 'eager' : 'lazy'}
      fetchPriority={eager ? 'high' : undefined}
      decoding="async"
      onError={() => setFailedSrc(src)}
      className="absolute inset-0 h-full w-full object-cover"
    />
  );
}

/**
 * A post's picture, its clip playing while the pointer is over it or a key is on the
 * post's link: mounted only then, so a row of posts fetches no clip nobody looks at, and
 * never where the viewer asked for less motion or data, as on Home's shelf.
 */
function PostThumb({ post, playing, badge, sizes, eager }: {
  post: CreatorStartPost;
  playing: boolean;
  badge?: string | null;
  sizes: string;
  eager: boolean;
}) {
  return (
    <span className="relative block aspect-[3/4] overflow-hidden rounded-ui-xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)]">
      <PostPicture src={post.posterUrl} sizes={sizes} eager={eager} />
      {playing && post.clipUrl ? (
        <HoverVideo key={post.clipUrl} src={post.clipUrl} autoPlay className="absolute inset-0 h-full w-full object-cover" />
      ) : null}
      {badge ? (
        <span className="absolute left-2 top-2 max-w-[calc(100%-1rem)] truncate rounded-full bg-black/55 px-2 py-0.5 text-xs font-bold text-white">
          {badge}
        </span>
      ) : null}
      {post.clipUrl && !playing ? (
        <span aria-hidden className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 text-white">
            <Play className="h-4 w-4" />
          </span>
        </span>
      ) : null}
    </span>
  );
}

/** One post: its picture and title (to the post), its creator, and its Remix with the price. */
const StartPostCard = memo(function StartPostCard({ post, compact = false, watchOnly = false, index, className }: {
  post: CreatorStartPost;
  className?: string;
  /** The phone strip's: no model badge, the price alone on the button. */
  compact?: boolean;
  /** "While you wait": a post to watch, with no Remix under it, whose picture waits until it is near the screen. */
  watchOnly?: boolean;
  /** Its place in its row of posts. */
  index: number;
}) {
  const [hovered, setHovered] = useState(false);
  const { prefersReducedMotion, saveData } = useMediaLoadingPreferences();
  const creator = homeShelfCreatorLabel(post.creator);
  const words = watchOnly ? null : remixWords(post);
  return (
    <li
      className={clsx('flex min-w-0 flex-col gap-1.5', className)}
      // A finger on the card is a tap on its way to a link, not a look: no clip for it.
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') setHovered(true);
      }}
      onPointerLeave={() => setHovered(false)}
    >
      <Link
        href={buildShowcaseDetailPath(post.id)}
        prefetch={false}
        // The post's own words, not its picture's badge too.
        aria-label={creator ? `${post.title}, by ${creator}` : post.title}
        onFocus={() => setHovered(true)}
        onBlur={() => setHovered(false)}
        className="ui-focus-ring group flex min-w-0 flex-col gap-1.5 rounded-ui-xl"
      >
        <PostThumb
          post={post}
          playing={hovered && !prefersReducedMotion && !saveData}
          badge={compact ? null : post.modelName}
          sizes={compact ? '132px' : '(min-width: 1440px) 200px, 160px'}
          eager={!watchOnly && index < FIRST_PICTURES}
        />
        <span className="truncate text-sm font-bold text-[var(--ui-text-primary)] group-hover:underline">{post.title}</span>
      </Link>
      {creator ? <span className="-mt-1 truncate text-xs text-[var(--ui-text-muted)]">{creator}</span> : null}
      {words ? (
        <Link href={post.makeHref} prefetch={false} aria-label={words.label} className="ui-button ui-button-secondary ui-focus-ring mt-auto w-full">
          {compact ? null : <Repeat2 aria-hidden className="h-3.5 w-3.5 shrink-0" />}
          <span className="truncate">{words.face}</span>
        </Link>
      ) : null}
    </li>
  );
});

const CANVAS_GRID_CLASS = 'grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-x-3 gap-y-5';

/** The empty canvas's line at the top: where the result will land, and how to start. */
function CanvasEmptyLine({ icon: Icon, title, hint }: { icon: LucideIcon; title: string; hint: string }) {
  return (
    <div className="flex items-center gap-3 rounded-ui-xl border border-dashed border-[var(--ui-border-default)] px-4 py-3">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-2)]">
        <Icon aria-hidden className="h-4 w-4 text-[var(--ui-text-muted)]" />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-[var(--ui-text-primary)]">{title}</span>
        <span className="block text-xs leading-5 text-[var(--ui-text-muted)]">{hint}</span>
      </span>
    </div>
  );
}

/** Cards' places, held while the posts are on their way. */
function CardPlaces({ count, className, slotClassName }: { count: number; className: string; slotClassName?: string }) {
  return (
    <ul aria-hidden className={className}>
      {Array.from({ length: count }, (_, slot) => (
        <li key={slot} className={clsx('space-y-2', slotClassName)}>
          <span className="block aspect-[3/4] rounded-ui-xl bg-[var(--ui-surface-2)]" />
          <span className="block h-3 w-3/4 rounded-full bg-[var(--ui-surface-2)]" />
          <span className="block h-12 rounded-full bg-[var(--ui-surface-2)]" />
        </li>
      ))}
    </ul>
  );
}

function CanvasPostsSection({ posts }: { posts: CreatorStartPost[] | null }) {
  return (
    <section aria-labelledby="creator-start-posts-title" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h3 id="creator-start-posts-title" className="text-base font-bold text-[var(--ui-text-primary)]">Start from a post</h3>
          <p className="mt-0.5 text-sm text-[var(--ui-text-muted)]">A remix opens on the post’s model, with its prompt and settings.</p>
        </div>
        <Link href="/showcase" prefetch={false} className={clsx(CREATOR_NOTE_LINK_CLASS, 'text-sm')}>
          See all in Explore
        </Link>
      </div>
      {posts ? (
        <ul className={CANVAS_GRID_CLASS}>
          {posts.map((post, index) => <StartPostCard key={post.id} post={post} index={index} />)}
        </ul>
      ) : (
        <CardPlaces count={4} className={CANVAS_GRID_CLASS} />
      )}
    </section>
  );
}

function EmptyCanvasBody({ posts, icon, title, hint, frame, templatesLive }: {
  posts: CreatorStartPost[] | null;
  icon: LucideIcon;
  title: string;
  hint: string;
  frame: ReactNode;
  templatesLive: boolean;
}) {
  if (posts && posts.length === 0) return <>{frame}</>;
  return (
    <>
      {/* Under the column the posts are a strip in it, and the canvas keeps its frame. */}
      <div className="flex flex-1 flex-col min-[1120px]:hidden">{frame}</div>
      <div data-testid="creator-start-posts" className="hidden min-w-0 flex-col gap-6 min-[1120px]:flex">
        <CanvasEmptyLine icon={icon} title={title} hint={hint} />
        <CanvasPostsSection posts={posts} />
        {templatesLive ? (
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[var(--ui-text-muted)]">
            <LayoutTemplate aria-hidden className="h-4 w-4 shrink-0" />
            Prefer a step-by-step start?
            <Link href="/templates" prefetch={false} className={CREATOR_NOTE_LINK_CLASS}>
              Browse templates
            </Link>
          </p>
        ) : null}
      </div>
    </>
  );
}

/**
 * The empty canvas beside the column: where the result will land, then the posts to
 * start from, each Remix priced as the run it opens, and "Browse templates" while the
 * catalog lists one (`templatesLive`; it led to an empty catalog until 2026-11-17).
 * Under the column, and where there are no posts, the frame alone (`frame`, drawn in a
 * `CreatorCanvasStage`), as before.
 */
export function CreatorEmptyCanvas({ source, tool, modelId = null, icon, title, hint, frame, templatesLive = false }: {
  source: StartPostsSource;
  tool: RemixTool;
  /** The model the creator is on: its posts come first among the tool's. */
  modelId?: string | null;
  icon: LucideIcon;
  title: string;
  hint: string;
  frame: ReactNode;
  templatesLive?: boolean;
}) {
  if (!source) return <>{frame}</>;
  const shared = { icon, title, hint, frame, templatesLive };
  return (
    <WithStartPosts
      source={source}
      tool={tool}
      modelId={modelId}
      loading={<EmptyCanvasBody posts={null} {...shared} />}
      failed={frame}
    >
      {(posts) => <EmptyCanvasBody posts={posts} {...shared} />}
    </WithStartPosts>
  );
}

const STRIP_TRACK_CLASS = clsx(SIDEWAYS_TRACK_CLASS, 'auto-cols-[8.25rem] gap-3');

function StripSection({ children }: { children: ReactNode }) {
  return (
    <section aria-labelledby="creator-start-strip-title" className="min-[1120px]:hidden">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 id="creator-start-strip-title" className="ui-kicker">Start from a post</h2>
        <Link href="/showcase" prefetch={false} className={clsx(CREATOR_NOTE_LINK_CLASS, 'text-sm')}>
          See all
        </Link>
      </div>
      {children}
    </section>
  );
}

/**
 * The posts as a strip in the column, where the canvas sits under it (under 1120px): the
 * artboard Main at 390. Their places are held while they come, so the prompt under them
 * does not move down when they arrive.
 */
export function CreatorStartPostsStrip({ source, tool, modelId = null }: { source: StartPostsSource; tool: RemixTool; modelId?: string | null }) {
  if (!source) return null;
  return (
    <WithStartPosts
      source={source}
      tool={tool}
      modelId={modelId}
      loading={<StripSection><CardPlaces count={3} className={clsx(STRIP_TRACK_CLASS, 'overflow-hidden')} /></StripSection>}
      failed={null}
    >
      {(posts) => (posts.length === 0 ? null : (
        <StripSection>
          {/* Scrolled sideways by touch; the column keeps its width. */}
          <ul className={STRIP_TRACK_CLASS}>
            {posts.map((post, index) => <StartPostCard key={post.id} post={post} index={index} compact className="snap-start" />)}
          </ul>
        </StripSection>
      ))}
    </WithStartPosts>
  );
}

/** Posts to watch under a run at work (the artboard Generating). */
export function CreatorWhileYouWait({ source, tool, modelId = null }: { source: StartPostsSource; tool: RemixTool; modelId?: string | null }) {
  if (!source) return null;
  return (
    <WithStartPosts source={source} tool={tool} modelId={modelId} loading={null} failed={null}>
      {(posts) => (posts.length === 0 ? null : (
        <section aria-labelledby="creator-while-you-wait-title" className="space-y-3">
          <h3 id="creator-while-you-wait-title" className="ui-kicker">While you wait</h3>
          <ul className={CANVAS_GRID_CLASS}>
            {posts.map((post, index) => <StartPostCard key={post.id} post={post} index={index} watchOnly />)}
          </ul>
        </section>
      ))}
    </WithStartPosts>
  );
}
