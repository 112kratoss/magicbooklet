'use client';

import { readJsonResponse } from '@/lib/read-json-response';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { EyeOff } from 'lucide-react';
import ShowcaseMediaCarousel from '@/app/showcase/ShowcaseMediaCarousel';
import PostGenerationSetupLine from '@/app/showcase/[id]/PostGenerationSetupLine';
import PostResourceBundlePanel from '@/app/showcase/[id]/PostResourceBundlePanel';
import type { BundleRefreshPayload } from '@/app/showcase/[id]/PostResourceBundlePanel';
import { buildRecipePanelProps, getRecipeRemixOffer, recipeWithAccess } from '@/app/showcase/[id]/recipe-panel-props';
import type { PublicPostDetail } from '@/lib/public-posts';

// A revealed project's shots: the post page's own part, loaded when there is one to draw.
const ProjectShots = dynamic(() => import('@/app/showcase/[id]/ProjectShots'), { ssr: false });

const NsfwRevealContext = createContext<boolean | null>(null);

/**
 * Whether the post this sits under is revealed; `null` outside a gate, where
 * nothing is hidden. The post page's engagement row reads it, so its link to
 * the comments comes and goes with the thread it points at.
 */
export function useNsfwPostRevealed(): boolean | null {
  return useContext(NsfwRevealContext);
}

/** The creation the post's Remix starts from: its own, or for a project, which links none, the first of its shots'. */
function creationToRemix(detail: PublicPostDetail): string | null {
  return detail.generationId ?? detail.projectShots?.find((shot) => shot.creation)?.creation?.generationId ?? null;
}

/**
 * Drawn where an NSFW post's media and writing go: it gates the content, not
 * the page, so the byline, Report and Block, save and share stay reachable.
 * `children` (the page's own actions) stay under it in both states;
 * `afterReveal` (the conversation) is hidden with the post and shown under
 * them once it is revealed. The post's recipe comes with the reveal and sits
 * between the two, where the post page puts it (D4, 2026-10-27: a recipe on
 * an NSFW post showed nowhere, revealed or not).
 */
function RevealedRecipe({
  detail,
  onTaken,
}: {
  detail: PublicPostDetail;
  /** The recipe was taken or read again here, which a project's shots follow. */
  onTaken: (access: BundleRefreshPayload) => void;
}) {
  const bundle = detail.resourceBundle;
  if (!bundle) return null;
  const { remixIncluded } = getRecipeRemixOffer({
    generationId: creationToRemix(detail),
    canRemix: detail.canRemix,
    remixCapability: detail.remixCapability,
    remixTarget: detail.remixTarget,
    bundle,
  });

  return (
    <div data-testid="nsfw-revealed-recipe" className="mt-8 w-full min-w-0 max-w-4xl border-t border-white/8 pt-8">
      <PostResourceBundlePanel
        {...buildRecipePanelProps(bundle, {
          postId: detail.id,
          mediaItems: detail.mediaItems ?? [],
          remixIncluded,
        })}
        itemsNameOutputs={Boolean(detail.projectShots?.length)}
        onAccessChange={detail.projectShots?.length ? onTaken : undefined}
      />
    </div>
  );
}

/** Its shots under a revealed project's cover, as its page draws them on any other. */
function RevealedShots({
  detail,
  onRecipeTaken,
}: {
  detail: PublicPostDetail;
  onRecipeTaken: (access: BundleRefreshPayload) => void;
}) {
  const shots = detail.projectShots;
  if (!shots?.length) return null;
  const { recipeRemix } = getRecipeRemixOffer({
    generationId: creationToRemix(detail),
    canRemix: detail.canRemix,
    remixCapability: detail.remixCapability,
    remixTarget: detail.remixTarget,
    bundle: detail.resourceBundle,
  });
  return (
    <ProjectShots
      postId={detail.id}
      shots={shots}
      recipeItems={detail.resourceBundle?.resources?.items ?? null}
      canRemix={detail.canRemix}
      recipeRemix={recipeRemix}
      onRecipeTaken={onRecipeTaken}
    />
  );
}

export default function NsfwPostReveal({
  postId,
  children,
  afterReveal,
}: {
  postId: string;
  children?: ReactNode;
  afterReveal?: ReactNode;
}) {
  const [detail, setDetail] = useState<PublicPostDetail | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // How often a shot took the recipe: the panel under them starts again from it. Its own unlock does not.
  const [recipesTaken, setRecipesTaken] = useState(0);
  const takeRecipe = (access: BundleRefreshPayload) => setDetail((current) => (
    current?.resourceBundle ? {
      ...current,
      resourceBundle: recipeWithAccess(current.resourceBundle, access),
      // Whoever has the recipe has the Remix it held back.
      canRemix: current.canRemix || access.viewerCanAccess || access.viewerIsOwner,
    } : current
  ));
  useEffect(() => {
    let active = true;
    fetch('/api/content-preferences', { cache: 'no-store' }).then((r) => r.json()).then((body) => {
      if (active) setEnabled(body.showMature === true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  // Reveals are local to this mount, never written to shared/persisted feeds.
  useEffect(() => {
    if (!detail) return;
    const timeout = setTimeout(() => setDetail(null), 10 * 60 * 1000);
    return () => clearTimeout(timeout);
  }, [detail]);
  useEffect(() => {
    const hide = () => { if (document.hidden) setDetail(null); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, []);
  async function reveal() {
    setBusy(true); setError(null);
    try {
      if (!enabled) {
        const preferences = await fetch('/api/content-preferences', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ showMature: true, confirmAdult: confirmed }),
        });
        const result = await readJsonResponse(preferences);
        if (!preferences.ok) throw new Error(result.error || 'Could not enable mature content.');
        setEnabled(true);
      }
      const response = await fetch(`/api/posts/${postId}/reveal`, { method: 'POST', cache: 'no-store' });
      const result = await readJsonResponse(response);
      if (!response.ok) throw new Error(result.error || 'Could not reveal this post.');
      // A 200 with no post in it (a page the platform put in its place) revealed nothing.
      if (!result.detail || typeof result.detail !== 'object') throw new Error('Could not reveal this post.');
      if (!document.hidden) setDetail(result.detail);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Please retry.'); }
    finally { setBusy(false); }
  }
  async function disable() {
    setDetail(null); setBusy(true); setError(null);
    try {
      const response = await fetch('/api/content-preferences', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ showMature: false }) });
      if (!response.ok) throw new Error('Could not turn off mature content. Please retry.');
      setEnabled(false); setConfirmed(false);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Please retry.'); }
    finally { setBusy(false); }
  }
  return <>
    <section className="w-full rounded-3xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-1)] p-6 text-center">
      <span className="inline-flex items-center gap-2 rounded-full border border-[var(--ui-border-default)] px-3 py-1 text-sm font-semibold"><EyeOff size={16} aria-hidden />NSFW · 18+</span>
      {detail ? <div className="mt-5 space-y-5 text-left">
        {/* The creation's settings, which the cover hid with the rest: the page's line, revealed (owner, 2026-11-03). */}
        <PostGenerationSetupLine entries={detail.generationSetup} className="text-xs text-[var(--ui-text-secondary)]" />
        <h1 className="text-2xl font-semibold">{detail.title}</h1>
        {detail.body ? <p className="whitespace-pre-wrap">{detail.body}</p> : null}
        {detail.mediaItems.length ? <ShowcaseMediaCarousel mediaItems={detail.mediaItems} title={detail.title} /> : null}
        <button type="button" className="min-h-11 underline" onClick={() => setDetail(null)}>Hide this post</button>
      </div> : <>
        <h1 className="mt-5 text-2xl font-semibold">Mature content</h1>
        <p className="mt-3 text-sm text-[var(--ui-text-secondary)]">The creator marked this post NSFW. Its media and text stay hidden until you choose to reveal them.</p>
        {!enabled ? <label className="mt-5 flex min-h-11 cursor-pointer items-center justify-center gap-3 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />I am 18 or older and want to view mature content.</label> : null}
        <button type="button" disabled={busy || (!enabled && !confirmed)} onClick={() => void reveal()} className="mt-5 min-h-11 rounded-xl bg-[var(--ui-text-primary)] px-5 py-3 text-sm font-semibold text-[var(--ui-surface-1)] disabled:opacity-50">{busy ? 'Loading…' : 'Reveal post'}</button>
        {!enabled ? <p className="mt-3 text-sm"><Link href={`/login?returnUrl=${encodeURIComponent(`/showcase/${postId}`)}`} className="underline">Sign in</Link> to manage your mature-content preference.</p> : null}
      </>}
      {error ? <p role="alert" className="mt-4 text-sm">{error}</p> : null}
      {enabled ? <button type="button" onClick={() => void disable()} disabled={busy} className="mt-5 min-h-11 text-sm underline">Turn off mature content</button> : null}
    </section>
    <NsfwRevealContext.Provider value={detail !== null}>
      {children}
      {detail ? (
        <RevealedShots
          detail={detail}
          onRecipeTaken={(access) => {
            takeRecipe(access);
            setRecipesTaken((count) => count + 1);
          }}
        />
      ) : null}
      {detail ? <RevealedRecipe key={recipesTaken} detail={detail} onTaken={takeRecipe} /> : null}
      {detail ? afterReveal : null}
    </NsfwRevealContext.Provider>
  </>;
}
