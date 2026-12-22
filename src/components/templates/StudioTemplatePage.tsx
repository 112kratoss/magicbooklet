'use client';

/**
 * The page every template of Anime Studio's engine is made on: its name, a box with what a scene is
 * made from and one price, the scene beside it, and the person's scenes under both. A template gives
 * its own fields for the box (`AnimeStudioClient.tsx`); the rest is the same for all.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { Clapperboard, ImagePlus, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { CreditTopUpHost } from '@/components/CreditTopUpSheet';
import { Button, Kicker, MediaFrame, SegmentedControl, StatusCallout, Surface, Text } from '@/components/DesignSystem';
import InlineMediaVideo from '@/components/InlineMediaVideo';
import { TemplatePageShell } from '@/components/templates/TemplatePrimitives';
import type { StudioRun } from '@/components/templates/useStudioRun';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';
import {
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_IDEA_MAX_CHARS,
  ANIME_STUDIO_QUALITIES,
  isAnimeStudioRunActive,
  studioFailureText,
  studioSceneShape,
  type AnimeStudioDuration,
  type AnimeStudioQuality,
  type AnimeStudioRunView,
} from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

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

export function StudioTemplatePage({ name, tagline, studio, children }: {
  name: string;
  tagline: string;
  studio: StudioRun;
  /** The template's own fields, above the length and quality. */
  children: ReactNode;
}) {
  const {
    template, signedIn, settings, changeSettings, price, quoteError, askPriceAgain, short, canMake, starting, startError, locked,
    run, recent, openRun, make, resume,
  } = studio;
  const durationOptions = useMemo(
    () => ANIME_STUDIO_DURATIONS.map((value) => ({ value: String(value), label: String(value), ariaLabel: `${value} seconds` })),
    [],
  );
  const qualityOptions = useMemo(() => ANIME_STUDIO_QUALITIES.map((value) => ({ value, label: value })), []);

  return (
    <TemplatePageShell>
      <CreditTopUpHost />
      <Surface as="section" variant="panel" padding="none" className="ui-enter overflow-hidden p-6 sm:p-8">
        <Kicker icon={Clapperboard}>Template</Kicker>
        <Text as="h1" variant="pageTitle" className="mt-4">{name}</Text>
        <Text variant="body" className="mt-4 max-w-2xl">{tagline}</Text>
      </Surface>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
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
            <Text variant="bodySm">
              {(signedIn && quoteError) || 'One price for the whole scene. If a try is refused, the studio adjusts the scene and films it again at no extra cost.'}
            </Text>
          </div>
        </Surface>

        <Surface as="section" variant="panel" ariaLive="polite" className="flex flex-col gap-4">
          {run ? <RunView run={run} name={name} onResume={() => void resume()} /> : (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-center">
              <Clapperboard className="h-12 w-12 text-rose-100/70" aria-hidden />
              <Text variant="bodySm">Your clip shows here while it is made.</Text>
            </div>
          )}
        </Surface>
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
  return (
    <div>
      <label htmlFor={id} className="text-sm font-bold text-white">{label}</label>
      <textarea
        id={id}
        ref={fieldRef}
        value={value}
        maxLength={ANIME_STUDIO_IDEA_MAX_CHARS}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={3}
        className="ui-focus-ring mt-2 w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-base text-white"
      />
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

function RunView({ run, name, onResume }: { run: AnimeStudioRunView; name: string; onResume: () => void }) {
  const active = isAnimeStudioRunActive(run.status);
  return (
    <>
      <div className="flex items-center gap-3">
        {active ? <Loader2 className="h-5 w-5 animate-spin text-rose-200" aria-hidden /> : null}
        <Text as="h2" variant="cardTitle">{titleOf(run, name)}</Text>
      </div>
      <Text variant="bodySm">{run.stageLabel}</Text>
      {run.video?.url ? (
        <SceneFrame aspectRatio={run.aspectRatio}>
          <InlineMediaVideo src={run.video.url} controls playsInline className="h-full w-full object-contain" />
        </SceneFrame>
      ) : run.frame?.url ? (
        <SceneFrame aspectRatio={run.aspectRatio}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={run.frame.url} alt="The first frame" className="h-full w-full object-cover" />
        </SceneFrame>
      ) : null}
      {run.changeNote ? <StatusCallout tone="info" title={run.changeNote} /> : null}
      {run.status === 'succeeded' ? (
        <div className="flex flex-wrap gap-3">
          <Button href="/creations" variant="primary">Open in Studio</Button>
        </div>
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
