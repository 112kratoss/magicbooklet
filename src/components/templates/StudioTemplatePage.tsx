'use client';

/**
 * The page every template of Anime Studio's engine is made on: its name, a box with what a scene is
 * made from and one price, the scene beside it, and the person's scenes under both. A template gives
 * its own fields for the box (`AnimeStudioClient.tsx`); the rest is the same for all.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import clsx from 'clsx';
import { Clapperboard, ImagePlus, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { CreditTopUpHost } from '@/components/CreditTopUpSheet';
import { Button, Kicker, MediaFrame, SegmentedControl, StatusCallout, Surface, Text } from '@/components/DesignSystem';
import InlineMediaVideo from '@/components/InlineMediaVideo';
import { StudioRunSteps } from '@/components/templates/StudioRunSteps';
import { TemplatePageShell } from '@/components/templates/TemplatePrimitives';
import type { StudioRun } from '@/components/templates/useStudioRun';
import { announceGenerationStarted } from '@/lib/generation-status-client';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';
import {
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_QUALITIES,
  EDIT_IF_REFUSED_LABEL,
  animeStudioIdeaCount,
  isAnimeStudioRunActive,
  studioFailureText,
  studioRunClock,
  studioSceneShape,
  type AnimeStudioClip,
  type AnimeStudioDuration,
  type AnimeStudioQuality,
  type AnimeStudioRunView,
} from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { SEEDANCE_PREVIEW_WORDS } from '../../../ugc-mobile/lib/seedance-preview/seedance-preview';

/**
 * A key for the page of whoever is signed in: when an account leaves, its scene and all its box held
 * go with it. What was typed before signing in stays.
 */
export function useStudioPageKey(): number {
  const userId = useAuth().session?.user?.id ?? null;
  const [page, setPage] = useState({ userId, count: 0 });
  if (page.userId !== userId) setPage({ userId, count: page.userId === null ? page.count : page.count + 1 });
  return page.count;
}

export function StudioTemplatePage({ name, tagline, studio, off = false, children }: {
  name: string;
  tagline: string;
  studio: StudioRun;
  /** Switched off in the console: nothing new is made here, and the person's scenes are still there. */
  off?: boolean;
  /** The template's own fields, above the length and quality. */
  children: ReactNode;
}) {
  const {
    template, signedIn, settings, changeSettings, editIfRefused, setEditIfRefused, price, quoteError, askPriceAgain, short, canMake, starting, startError, locked,
    run, recent, openRun, make, resume,
  } = studio;
  const durationOptions = useMemo(
    () => ANIME_STUDIO_DURATIONS.map((value) => ({ value: String(value), label: String(value), ariaLabel: `${value} seconds` })),
    [],
  );
  const qualityOptions = useMemo(() => ANIME_STUDIO_QUALITIES.map((value) => ({ value, label: value })), []);
  // The server draws the box ticked. One unticked before the page's script ran is heard by nobody, and the box's
  // next render ticks it again (`useFieldValueBeforeHydration`, for a box): what it shows as the page mounts counts.
  const editBoxRef = useRef<HTMLInputElement>(null);
  const editBoxReadRef = useRef(false);
  useLayoutEffect(() => {
    if (editBoxReadRef.current) return;
    editBoxReadRef.current = true;
    if (editBoxRef.current?.checked === false) setEditIfRefused(false);
  }, [setEditIfRefused]);

  return (
    <TemplatePageShell>
      <CreditTopUpHost />
      <Surface as="section" variant="panel" padding="none" className="ui-enter overflow-hidden p-6 sm:p-8">
        <Kicker icon={Clapperboard}>Template</Kicker>
        <Text as="h1" variant="pageTitle" className="mt-4">{name}</Text>
        <Text variant="body" className="mt-4 max-w-2xl">{tagline}</Text>
      </Surface>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        {off ? (
          <StatusCallout
            icon={Clapperboard}
            title={`${name} is not available right now`}
            body={recent.length > 0 ? 'The scenes you made are still here.' : undefined}
            action={<Button href="/templates" variant="secondary">See templates</Button>}
          />
        ) : (
        <Surface as="section" variant="panel" className="flex flex-col gap-5">
          <fieldset disabled={locked} className="flex min-w-0 flex-col gap-5 disabled:opacity-55">
            {children}

            {/* A row each, and the unit said once: five lengths in half a column were cut to "1…". */}
            <div>
              <Text variant="bodySm" className="mb-2 font-bold text-white">Length (seconds)</Text>
              <SegmentedControl
                ariaLabel="Length"
                options={durationOptions}
                value={String(settings.durationSeconds)}
                onChange={(value) => changeSettings({ durationSeconds: Number(value) as AnimeStudioDuration })}
              />
            </div>
            <div>
              <Text variant="bodySm" className="mb-2 font-bold text-white">Quality</Text>
              <SegmentedControl
                ariaLabel="Quality"
                options={qualityOptions}
                value={settings.quality}
                onChange={(value) => changeSettings({ quality: value as AnimeStudioQuality })}
              />
            </div>
            <label className="flex min-h-11 items-center gap-3 text-sm text-[var(--ui-text-secondary)]">
              <input
                ref={editBoxRef}
                type="checkbox"
                checked={editIfRefused}
                onChange={(event) => setEditIfRefused(event.target.checked)}
                className="h-4 w-4 accent-[var(--ui-primary)]"
              />
              {EDIT_IF_REFUSED_LABEL}
            </label>
          </fieldset>

          {signedIn && quoteError !== null ? (
            <Button variant="primary" icon={RefreshCw} onClick={askPriceAgain}>Get the price again</Button>
          ) : (
            <Button
              variant="primary"
              icon={short ? undefined : Sparkles}
              disabled={signedIn && !canMake}
              pending={starting}
              onClick={() => void make()}
            >
              {!signedIn ? 'Sign in to make it' : short ? 'Top up to make it' : price !== null ? `Make it · ${price} credits` : 'Make it'}
            </Button>
          )}
          {startError !== null ? <StatusCallout tone="danger" title={startError} /> : null}
          <div role="status">
            {signedIn && quoteError ? <Text variant="bodySm">{quoteError}</Text> : null}
          </div>
        </Surface>
        )}

        {off && !run ? null : (
        <Surface as="section" variant="panel" ariaLive="polite" className="flex flex-col gap-4">
          {run ? <RunView run={run} name={name} onResume={() => void resume()} /> : (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-center">
              <Clapperboard className="h-12 w-12 text-rose-100/70" aria-hidden />
              <Text variant="bodySm">Your clip shows here while it is made.</Text>
            </div>
          )}
        </Surface>
        )}
      </div>

      {recent.length > 0 ? (
        <section aria-labelledby={`${template}-recent`} className="mt-10">
          <Text as="h2" variant="sectionTitle" id={`${template}-recent`}>Your scenes</Text>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => openRun(item)}
                  className="ui-card ui-card-interactive ui-focus-ring w-full rounded-2xl p-4 text-left"
                >
                  <Text variant="bodySm" className="line-clamp-1 font-bold text-white">{titleOf(item, name)}</Text>
                  <Text variant="bodySm" className="mt-1">{item.stageLabel}</Text>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </TemplatePageShell>
  );
}

/** What a scene is called before its writer has titled it: what was typed, or its template's name. */
function titleOf(run: AnimeStudioRunView, name: string): string {
  return run.title ?? (run.idea || name);
}

/** The box's words. */
export function StudioIdeaField({ id, label, placeholder, value, onChange }: {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) {
  // The server draws the field, so text typed before the page's script ran is handed over.
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(fieldRef, { drawn: '', enabled: true, onTyped: onChange });
  // No `maxLength`: the browser would cut a pasted brief at it and say nothing.
  const count = animeStudioIdeaCount(value);
  return (
    <div>
      <label htmlFor={id} className="text-sm font-bold text-white">{label}</label>
      <textarea
        id={id}
        ref={fieldRef}
        value={value}
        aria-invalid={count?.tooLong || undefined}
        aria-describedby={count ? `${id}-count` : undefined}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={3}
        className="ui-focus-ring mt-2 max-h-72 min-h-28 w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-base text-white"
        // Grows with a pasted brief up to its limit. No class: it would be one rule more in both sheets.
        style={{ fieldSizing: 'content' }}
      />
      {count ? (
        <Text variant="caption" id={`${id}-count`} className={clsx('mt-1', count.tooLong && 'text-red-300')}>{count.label}</Text>
      ) : null}
    </div>
  );
}

/** One of the person's own pictures, with the address it is drawn from: let go of once another is chosen, or none. */
export function useChosenPicture() {
  const [picture, setPicture] = useState<Readonly<{ file: File; preview: string }> | null>(null);
  useEffect(() => (picture ? () => URL.revokeObjectURL(picture.preview) : undefined), [picture]);
  const choose = useCallback((file: File | null) => {
    setPicture(file ? { file, preview: URL.createObjectURL(file) } : null);
  }, []);
  return [picture, choose] as const;
}

/** Where one of the person's own pictures is chosen, until it takes the place. */
export function AddPicture({ label, onPick, className }: {
  label: string;
  onPick: (file: File | null) => void;
  className: string;
}) {
  return (
    <label
      className={clsx(
        'cursor-pointer items-center gap-2 border font-bold transition-colors duration-150',
        'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ui-focus)]/55',
        className,
      )}
    >
      <ImagePlus className="h-4 w-4" aria-hidden />
      {label}
      <input
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="sr-only"
        onChange={(event) => onPick(event.target.files?.[0] ?? null)}
      />
    </label>
  );
}

/** One of the person's own pictures in the box, `name` being what a screen reader calls it. */
export function ChosenPicture({ name, caption, src, onRemove, aspectRatio = '16 / 9' }: {
  name: string;
  caption?: string;
  src: string;
  onRemove: () => void;
  aspectRatio?: string;
}) {
  return (
    <figure className="relative">
      <MediaFrame aspectRatio={aspectRatio}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`Your ${name}`} className="h-full w-full object-cover" />
      </MediaFrame>
      {caption ? <figcaption className="mt-1 text-xs font-semibold text-[var(--ui-text-muted)]">{caption}</figcaption> : null}
      <button
        type="button"
        onClick={onRemove}
        className="ui-focus-ring absolute right-2 top-2 rounded-full bg-black/70 p-2 text-white"
        aria-label={`Remove the ${name}`}
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </figure>
  );
}

/** A frame or a clip in the scene's own shape; a tall one is kept narrow, so all of it is on screen at once. */
function SceneFrame({ aspectRatio, children }: { aspectRatio: string; children: ReactNode }) {
  const { width, height, tall } = studioSceneShape(aspectRatio);
  return (
    <MediaFrame aspectRatio={`${width} / ${height}`} className={tall ? 'mx-auto w-full max-w-xs' : undefined}>
      {children}
    </MediaFrame>
  );
}

/** A picture or clip of a scene, in the scene's shape. */
function SceneMedia({ aspectRatio, kind, url, alt }: { aspectRatio: string; kind: 'image' | 'video'; url: string; /** Of a picture. */ alt?: string }) {
  return (
    <SceneFrame aspectRatio={aspectRatio}>
      {kind === 'video'
        ? <InlineMediaVideo src={url} controls playsInline className="h-full w-full object-contain" />
        // eslint-disable-next-line @next/next/no-img-element
        : <img src={url} alt={alt} className="h-full w-full object-cover" />}
    </SceneFrame>
  );
}

// Loaded once there is a clip to finish: it reads the creators' catalog client, which no visitor needs.
const SeedancePreviewFinishPanel = dynamic(() => import('@/components/SeedancePreviewFinishPanel'));

/** A 480p clip's way to 1080p: the same clip, at its price, as a creation of its own. */
function MakeFinal({ generationId, preview }: { generationId: string; preview: NonNullable<AnimeStudioClip['preview']> }) {
  const { session } = useAuth();
  const [started, setStarted] = useState(false);
  if (started) return <StatusCallout tone="success" title={SEEDANCE_PREVIEW_WORDS.started} />;
  return (
    <SeedancePreviewFinishPanel
      generationId={generationId}
      model={preview.model}
      status="succeeded"
      createdAt={preview.createdAt}
      accessToken={session?.access_token ?? null}
      onStarted={() => {
        setStarted(true);
        // The hold moved the balance, and the new run is one to watch, as any start's.
        window.dispatchEvent(new Event('credits_updated'));
        announceGenerationStarted();
      }}
    />
  );
}

/** How long the scene has been in the making, counting while it is: what says it is alive when a step takes minutes. */
function RunClock({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  // Hidden from screen readers, or the panel around it would have every second read out.
  return <span aria-hidden className="ml-2 tabular-nums">{studioRunClock(startedAt, now)}</span>;
}

function RunView({ run, name, onResume }: { run: AnimeStudioRunView; name: string; onResume: () => void }) {
  const active = isAnimeStudioRunActive(run.status);
  // Its steps show what each of them made. A run from before they did has its frame on the panel.
  const { updates } = run;
  return (
    <>
      <div className="flex items-center gap-3">
        {active ? <Loader2 className="h-5 w-5 animate-spin text-rose-200" aria-hidden /> : null}
        <Text as="h2" variant="cardTitle" className="line-clamp-2">{titleOf(run, name)}</Text>
      </div>
      <Text variant="bodySm">
        {run.stageLabel}
        {active && updates.length ? <RunClock startedAt={run.createdAt} /> : null}
      </Text>
      {run.video?.url ? (
        <SceneMedia aspectRatio={run.aspectRatio} kind="video" url={run.video.url} />
      ) : run.frame?.url && !updates.some(({ media }) => media?.generationId === run.frame?.generationId) ? (
        <SceneMedia aspectRatio={run.aspectRatio} kind="image" url={run.frame.url} alt="The first frame" />
      ) : null}
      <StudioRunSteps
        key={run.id}
        run={run}
        renderMedia={({ kind, url, aspectRatio }) => <SceneMedia aspectRatio={aspectRatio ?? run.aspectRatio} kind={kind} url={url!} alt={run.drawsFrame === false ? 'Drawn for the clip' : 'The first frame'} />}
      />
      {run.changeNote ? <StatusCallout tone="info" title={run.changeNote} /> : null}
      {run.status === 'succeeded' ? (
        <div className="flex flex-wrap gap-3">
          <Button href="/creations" variant="primary">Open in Studio</Button>
        </div>
      ) : null}
      {run.status === 'succeeded' && run.video?.preview ? (
        <MakeFinal key={run.video.generationId} generationId={run.video.generationId} preview={run.video.preview} />
      ) : null}
      {run.status === 'failed' ? (
        <StatusCallout tone="danger" {...studioFailureText(run.failureMessage)} />
      ) : null}
      {run.status === 'needs_credits' ? (
        <StatusCallout
          tone="warning"
          title="Top up to continue"
          body="Your scene is kept where it stopped."
          action={<Button variant="secondary" icon={RefreshCw} onClick={onResume}>Continue</Button>}
        />
      ) : null}
    </>
  );
}
