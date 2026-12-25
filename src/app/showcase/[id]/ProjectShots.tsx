'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Check, ChevronLeft, ChevronRight, Copy, Loader2, LockKeyhole, Repeat2, X } from 'lucide-react';

import { CreationItemLine } from '@/app/showcase/CreationRail';
import ShowcaseMediaCarousel from '@/app/showcase/ShowcaseMediaCarousel';
import { useAuth } from '@/components/AuthProvider';
import { keepTabInside } from '@/lib/focusable-elements';
import { claimFreeRecipe } from '@/lib/free-recipe-claim-client';
import { postRecipeReadPath } from '@/lib/post-recipe-read';
import { readJsonResponse } from '@/lib/read-json-response';
import type { PostResourceItem } from '@/lib/post-resource-bundles';
import type { PostResourceBundleDetail } from '@/lib/post-resource-bundles-server';
import { buildOptimizedPreviewImageUrl } from '@/lib/preview-images';
import { pushReelEntry, readCurrentReelHistoryMode, replaceReelEntry } from '@/lib/reel-history-entry';
import { getCurrentInternalPath } from '@/lib/share';
import type { ShowcaseMediaItem } from '@/lib/showcase';
import { requestShowcaseRemix } from '@/lib/showcase-remix-client';

import { remixWithModelLabel } from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  clipLengthLabel,
  PROJECT_SHOTS_SECTION,
  PROJECT_WORDS,
  shotCountLabel,
  shotFrame,
  shotName,
  shotPlaceLabel,
} from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';
import { promptOfShot, SHOTS_SHOWN_FIRST } from '../../../../ugc-mobile/lib/post-project-policy/project-page';

import { addressWithShot, shotGridRatio, shotOfAddress } from './project-shots';
import type { RecipeRemixOffer } from './recipe-panel-props';

/**
 * What a project was made of (owner, 2026-12-23), on its page under the final cut: every shot in
 * play order, numbered, with its title and model. A press opens the shot full window, where it
 * plays beside what it was made with, its exact prompt and a Remix of its own; the arrows, the
 * arrow keys and a swipe go through the rest. The address names the shot that is open
 * (`?shot=3`), so one can be shared, and Back closes it.
 */

export interface ProjectShotsProps {
  postId: string;
  shots: ShowcaseMediaItem[];
  /** The recipe's items as this viewer may read them: null while they have not got the recipe. */
  recipeItems: readonly PostResourceItem[] | null;
  /** Whether each shot's Remix is open to this viewer. */
  canRemix: boolean;
  /** The recipe that holds the Remix back (`getRecipeRemixOffer`), or null. */
  recipeRemix: RecipeRemixOffer['recipeRemix'];
  /** The session, or the viewer's own read of the recipe, is still on its way: nothing is offered yet. */
  checking?: boolean;
  /** The recipe as the viewer now has it, after taking the free one from a shot. */
  onRecipeTaken: (bundle: PostResourceBundleDetail) => void;
}

/** A swipe that starts this close to the foot of a clip is a hand on its seek bar. */
const SEEK_BAR_ROOM = 72;
const SWIPE_DISTANCE = 48;

export default function ProjectShots(props: ProjectShotsProps) {
  const { shots } = props;
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const [showsAll, setShowsAll] = useState(false);
  const gridRef = useRef<HTMLOListElement | null>(null);
  // Whether the entry the page is on was pushed by a press: closing goes back over it, and
  // replaces one the address opened. The entry says so itself, through a reload, Forward and a Back
  // from the page a Remix opened (`reel-history-entry.ts`).
  const pushedRef = useRef(false);
  const ratio = useMemo(() => shotGridRatio(shots), [shots]);
  const shown = showsAll ? shots : shots.slice(0, SHOTS_SHOWN_FIRST);

  // A shot that is folded away is brought into the grid as it opens: closing goes back to it.
  const view = useCallback((index: number | null) => {
    if (index !== null && index >= SHOTS_SHOWN_FIRST) setShowsAll(true);
    setOpenIndex(index);
  }, []);

  // The shot the address names, on arrival and on Back or Forward. The cached page is drawn
  // without its address, so it is read once the page is live.
  useEffect(() => {
    const follow = () => {
      pushedRef.current = readCurrentReelHistoryMode('shot') === 'pushed';
      view(shotOfAddress(window.location.search, shots.length));
    };
    follow();
    window.addEventListener('popstate', follow);
    return () => window.removeEventListener('popstate', follow);
  }, [shots.length, view]);

  const open = useCallback((index: number) => {
    pushedRef.current = true;
    pushReelEntry('shot', addressWithShot(window.location, index));
    view(index);
  }, [view]);
  const show = useCallback((index: number) => {
    replaceReelEntry(addressWithShot(window.location, index));
    view(index);
  }, [view]);
  const close = useCallback(() => {
    setOpenIndex(null);
    if (pushedRef.current) {
      pushedRef.current = false;
      window.history.back();
      return;
    }
    replaceReelEntry(addressWithShot(window.location, null));
  }, []);

  // The focus goes back to the shot last looked at.
  const lastOpenRef = useRef<number | null>(null);
  useEffect(() => {
    if (openIndex !== null) {
      lastOpenRef.current = openIndex;
      return;
    }
    const last = lastOpenRef.current;
    lastOpenRef.current = null;
    if (last === null) return;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-shot="${last}"] button`)?.focus();
  }, [openIndex]);

  return (
    <section
      id={PROJECT_SHOTS_SECTION}
      aria-labelledby="project-shots-heading"
      data-testid="project-shots"
      className="mt-8 w-full min-w-0 max-w-4xl scroll-mt-24"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="project-shots-heading" className="text-xl font-semibold tracking-tight text-white">{PROJECT_WORDS.shots}</h2>
        <p className="text-sm tabular-nums text-zinc-400">{shotCountLabel(shots.length)}</p>
      </div>
      <ol ref={gridRef} className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {shown.map((shot, index) => {
          const name = shotName(shot.shotTitle, index);
          const length = shot.mediaKind === 'video' ? clipLengthLabel(shot.durationSeconds) : '';
          return (
            <li key={shot.id} data-shot={index} className="min-w-0">
              <div className="relative overflow-hidden rounded-2xl border border-white/8 bg-black">
                <ShowcaseMediaCarousel
                  mediaItems={[shot]}
                  title={name}
                  mode="feed"
                  aspectRatio={ratio}
                  sizes="(min-width: 1024px) 216px, (min-width: 640px) 33vw, 50vw"
                  onOpen={() => open(index)}
                  footerStart={length ? <span className="text-xs font-bold tabular-nums text-white">{length}</span> : null}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-2 top-2 z-[5] inline-flex h-6 min-w-5 items-center justify-center rounded-full bg-black/65 px-1.5 text-xs font-bold tabular-nums text-white backdrop-blur-md"
                >
                  {index + 1}
                </span>
              </div>
              {/* The picture is the control; the words under it take the same press. */}
              <div className="cursor-pointer pt-2" onClick={() => open(index)}>
                <p className="truncate text-sm font-semibold text-zinc-100">{name}</p>
                <p className="truncate text-xs text-zinc-500">{shot.creation?.modelLabel ?? (shot.creationDeleted ? PROJECT_WORDS.deletedShot : null)}</p>
              </div>
            </li>
          );
        })}
      </ol>
      {shown.length < shots.length ? (
        <button type="button" onClick={() => setShowsAll(true)} className="ui-button ui-button-secondary ui-focus-ring mt-4 w-full">
          {`Show all ${shotCountLabel(shots.length)}`}
        </button>
      ) : null}
      {openIndex !== null && shots[openIndex] ? (
        <ShotViewer {...props} index={openIndex} onShow={show} onClose={close} />
      ) : null}
    </section>
  );
}

function ShotViewer({
  postId,
  shots,
  recipeItems,
  canRemix,
  recipeRemix,
  checking = false,
  onRecipeTaken,
  index,
  onShow,
  onClose,
}: ProjectShotsProps & { index: number; onShow: (index: number) => void; onClose: () => void }) {
  const router = useRouter();
  const { session, user } = useAuth();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const touchRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const [working, setWorking] = useState<'remix' | 'recipe' | null>(null);
  const [failure, setFailure] = useState<{ index: number; message: string } | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const shot = shots[index]!;
  const name = shotName(shot.shotTitle, index);
  const place = shotPlaceLabel(index, shots.length);
  const prompt = promptOfShot(recipeItems, shot.mediaKey);
  const hasPrevious = index > 0;
  const hasNext = index < shots.length - 1;
  const freeWithRecipe = !canRemix && recipeRemix?.access === 'free';

  const step = useCallback((by: -1 | 1) => {
    const next = index + by;
    if (next >= 0 && next < shots.length) onShow(next);
  }, [index, onShow, shots.length]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        // A clip's own controls take the arrows to seek.
        if (document.activeElement instanceof HTMLVideoElement) return;
        event.preventDefault();
        step(event.key === 'ArrowLeft' ? -1 : 1);
        return;
      }
      keepTabInside(event, dialogRef.current);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, step]);

  // The page under it neither scrolls nor keeps the focus, and nothing there plays: the final cut ran
  // on under a shot, with its sound. A clip still waiting for its file is paused as well, or it would
  // start by itself once that was in.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();
    for (const media of document.querySelectorAll<HTMLMediaElement>('video, audio')) {
      if (!dialogRef.current?.contains(media)) media.pause();
    }
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  // The shots either side come at once: their pictures are asked for while this one is watched.
  useEffect(() => {
    for (const neighbour of [shots[index + 1], shots[index - 1]]) {
      const picture = neighbour?.previewUrl;
      if (picture) new Image().src = buildOptimizedPreviewImageUrl(picture);
    }
  }, [index, shots]);

  useEffect(() => {
    if (copiedIndex === null) return undefined;
    const timeout = setTimeout(() => setCopiedIndex(null), 2000);
    return () => clearTimeout(timeout);
  }, [copiedIndex]);

  const signIn = () => router.push(`/login?returnUrl=${encodeURIComponent(getCurrentInternalPath(`/showcase/${postId}`))}`);
  const say = (error: unknown, fallback: string) => {
    setFailure({ index, message: error instanceof Error && error.message ? error.message : fallback });
  };

  const takeRecipe = async () => {
    if (!user || !session?.access_token) {
      signIn();
      return;
    }
    setFailure(null);
    setWorking('recipe');
    try {
      await claimFreeRecipe(postId, session.access_token);
      const response = await fetch(postRecipeReadPath(postId), {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const read = await readJsonResponse(response) as { bundle?: PostResourceBundleDetail | null };
      if (!response.ok || !read.bundle) throw new Error('The recipe is yours, but could not be opened. Reload the page.');
      onRecipeTaken(read.bundle);
    } catch (error) {
      say(error, 'Could not get the recipe. Please try again.');
    } finally {
      setWorking(null);
    }
  };

  // A project's recipe is free: it is taken on the way, as every other Remix of the app takes one.
  const remix = async () => {
    const generationId = shot.creation?.generationId;
    if (!generationId) return;
    if (!user || !session?.access_token) {
      signIn();
      return;
    }
    setFailure(null);
    setWorking('remix');
    try {
      if (freeWithRecipe) await claimFreeRecipe(postId, session.access_token);
      const { redirectTo } = await requestShowcaseRemix({ accessToken: session.access_token, postId, generationId });
      router.push(redirectTo);
    } catch (error) {
      say(error, 'Could not start the remix. Please try again.');
      setWorking(null);
    }
  };

  const copyPrompt = async () => {
    if (!prompt) return;
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedIndex(index);
    } catch (error) {
      say(error, 'Could not copy the prompt.');
    }
  };

  // One finger's: a second one down is a pinch, which goes to no other shot.
  const onTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const touch = event.touches.length === 1 ? event.touches[0]! : null;
    const foot = event.currentTarget.getBoundingClientRect().bottom - SEEK_BAR_ROOM;
    touchRef.current = touch && (shot.mediaKind !== 'video' || touch.clientY < foot)
      ? { id: touch.identifier, x: touch.clientX, y: touch.clientY }
      : null;
  };
  const onTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    const start = touchRef.current;
    const touch = Array.from(event.changedTouches).find((candidate) => candidate.identifier === start?.id);
    if (!start || !touch) return;
    touchRef.current = null;
    const across = touch.clientX - start.x;
    if (Math.abs(across) < SWIPE_DISTANCE || Math.abs(across) <= Math.abs(touch.clientY - start.y)) return;
    step(across < 0 ? 1 : -1);
  };

  const remixLabel = shot.creation ? remixWithModelLabel(shot.creation.modelLabel) : '';
  const offersRemix = Boolean(shot.creation) && (canRemix || freeWithRecipe);
  const arrowClass = 'ui-focus-ring absolute top-1/2 z-[6] inline-flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/65 text-white backdrop-blur-md transition hover:bg-black/85 disabled:opacity-25';

  return createPortal(
    <div className="fixed inset-0 z-[90] overflow-y-auto bg-[#050506] text-white">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={shot.shotTitle ? `${place}: ${name}` : place}
        tabIndex={-1}
        data-testid="shot-viewer"
        className="relative flex min-h-full flex-col outline-none md:h-full md:flex-row"
      >
        {/* On a phone, over the shot's details: as tall as most of the shots call for. */}
        <div
          className="relative min-w-0 flex-1"
          style={{ minHeight: shotFrame(shots) === 'wide' ? '44vh' : '65vh' }}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
        >
          <div className="absolute inset-0">
            <ShowcaseMediaCarousel
              // A shot of its own each time: nothing of the last one stays while it loads.
              key={shot.id}
              mediaItems={[shot]}
              title={name}
              mode="reel"
              autoPlayVideo
              className="h-full"
            />
          </div>
          <button type="button" onClick={() => step(-1)} disabled={!hasPrevious} aria-label="Previous shot" className={`${arrowClass} left-3`}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => step(1)} disabled={!hasNext} aria-label="Next shot" className={`${arrowClass} right-3`}>
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-4 overflow-y-auto bg-[var(--ui-surface-1)] p-5 md:w-[320px]">
          <div className="min-w-0 pr-12">
            <p aria-live="polite" className="text-xs font-semibold tabular-nums text-zinc-400">{place}</p>
            {shot.shotTitle ? (
              <h2 className="mt-1 text-xl font-semibold tracking-tight text-white [overflow-wrap:anywhere]">{name}</h2>
            ) : null}
            {shot.creation ? <CreationItemLine key={shot.id} creation={shot.creation} stacked /> : null}
            {shot.creationDeleted ? <p className="mt-3 text-sm text-zinc-500">{PROJECT_WORDS.deletedShot}</p> : null}
          </div>

          {offersRemix ? (
            <button type="button" onClick={() => void remix()} disabled={working !== null || checking} className="ui-button ui-button-primary ui-focus-ring w-full disabled:opacity-60">
              {working === 'remix'
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <Repeat2 className="h-4 w-4" aria-hidden="true" />}
              {remixLabel}
            </button>
          ) : null}

          {failure?.index === index ? <p role="alert" className="text-sm font-medium text-rose-300">{failure.message}</p> : null}

          {/* Under Remix, which a long prompt would push out of view. */}
          {prompt ? (
            <div>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-zinc-200">Exact prompt</h3>
                <button type="button" onClick={() => void copyPrompt()} className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-xs font-semibold text-zinc-300 transition hover:text-white">
                  {copiedIndex === index ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
                  {copiedIndex === index ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="whitespace-pre-wrap text-sm leading-6 text-zinc-300 [overflow-wrap:anywhere]">{prompt}</p>
            </div>
          ) : recipeItems === null && !checking && recipeRemix?.access === 'free' && shot.creation ? (
            <button type="button" onClick={() => void takeRecipe()} disabled={working !== null} className="ui-button ui-button-secondary ui-focus-ring w-full disabled:opacity-60">
              {working === 'recipe'
                ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                : <LockKeyhole className="h-4 w-4" aria-hidden="true" />}
              See the exact prompt · Free
            </button>
          ) : null}
        </div>

        {/* Last in the order of the keys, first in the corner a hand goes to. */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close shot"
          className="ui-focus-ring absolute right-3 top-3 z-[6] inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-black/65 text-white backdrop-blur-md transition hover:bg-black/85"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
