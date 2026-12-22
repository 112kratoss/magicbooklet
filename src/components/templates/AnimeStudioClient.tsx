'use client';

/**
 * Anime Studio on the web (docs/plans/anime-studio-plan-2026-12-21.md): an idea, an optional
 * start frame, an end frame beside it, and one price. The server writes the scene, draws the
 * frame when it needs one, films it, and rewrites and films again after a refusal; this page only
 * starts the run and follows it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import { Clapperboard, ImagePlus, Loader2, RefreshCw, Sparkles, X } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { CreditTopUpHost } from '@/components/CreditTopUpSheet';
import { Button, Kicker, MediaFrame, SegmentedControl, StatusCallout, Surface, Text } from '@/components/DesignSystem';
import InlineMediaVideo from '@/components/InlineMediaVideo';
import { TemplatePageShell } from '@/components/templates/TemplatePrimitives';
import { openCreditTopUp } from '@/lib/credit-top-up';
import { readJsonResponse } from '@/lib/read-json-response';
import { supabase } from '@/lib/supabase';
import { uploadMediaToTemporaryStorage } from '@/lib/temporary-media-upload';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_IDEA_MAX_CHARS,
  ANIME_STUDIO_IDEA_PLACEHOLDER,
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_POLL_MS,
  ANIME_STUDIO_QUALITIES,
  ANIME_STUDIO_TAGLINE,
  animeStudioStartBody,
  animeStudioStartFailure,
  isAnimeStudioRunActive,
  normalizeAnimeStudioIdea,
  keepAnimeStudioRunMedia,
  readAnimeStudioRunView,
  type AnimeStudioDuration,
  type AnimeStudioFrame,
  type AnimeStudioQuality,
  type AnimeStudioRunView,
  type AnimeStudioSettings,
} from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

const RETURN_URL = '/templates/anime-studio';

async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const token = (await supabase.auth.getSession()).data.session?.access_token ?? null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
}

type StartState =
  | { phase: 'idle' }
  | { phase: 'uploading' | 'starting' }
  | { phase: 'error'; message: string };

/** A picture chosen on this page, with the address it is drawn from. */
type ChosenPicture = Readonly<{ file: File; preview: string }>;

/** One of the person's own pictures. Its address is let go of once another is chosen, or none. */
function useChosenPicture() {
  const [picture, setPicture] = useState<ChosenPicture | null>(null);
  useEffect(() => (picture ? () => URL.revokeObjectURL(picture.preview) : undefined), [picture]);
  const choose = useCallback((file: File | null) => {
    setPicture(file ? { file, preview: URL.createObjectURL(file) } : null);
  }, []);
  return [picture, choose] as const;
}

/**
 * The page of whoever is signed in: when an account leaves, its scene and all its box held go with
 * it. An idea typed before signing in stays.
 */
export default function AnimeStudioClient() {
  const userId = useAuth().session?.user?.id ?? null;
  const [page, setPage] = useState({ userId, count: 0 });
  if (page.userId !== userId) setPage({ userId, count: page.userId === null ? page.count : page.count + 1 });
  return <AnimeStudioPage key={page.count} />;
}

function AnimeStudioPage() {
  const router = useRouter();
  const { session, credits } = useAuth();
  const signedIn = Boolean(session?.user);

  const [idea, setIdea] = useState('');
  const [settings, setSettings] = useState<AnimeStudioSettings>(ANIME_STUDIO_DEFAULT_SETTINGS);
  const [startPicture, chooseStartPicture] = useChosenPicture();
  // Offered, and sent, only while there is a start frame: the model takes no end frame alone.
  const [endPicture, chooseEndPicture] = useChosenPicture();
  const hasStartFrame = startPicture !== null;
  const [price, setPrice] = useState<number | null>(null);
  const [start, setStart] = useState<StartState>({ phase: 'idle' });
  // A start whose answer never came (or could not be read) holds the box as it was sent until it is
  // sent again, as the app does: the scene that comes back is that one, at the price it was sent at.
  const [pending, setPending] = useState(false);
  const [run, setRun] = useState<AnimeStudioRunView | null>(null);
  const [recent, setRecent] = useState<AnimeStudioRunView[]>([]);
  // One key per scene the person composes: a retry after a lost answer starts it, and charges it, once.
  const keyRef = useRef<string | null>(null);
  // The server draws the idea field, so text typed before the page's script ran is handed over.
  const ideaRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(ideaRef, { drawn: '', enabled: true, onTyped: setIdea });

  // The price for these settings, read from the published catalog.
  useEffect(() => {
    const controller = new AbortController();
    setPrice(null);
    // The quote route answers a signed-in person only; signed out, the button asks to sign in.
    if (!signedIn) return () => controller.abort();
    void (async () => {
      try {
        const response = await fetch('/api/anime-studio/quote', {
          method: 'POST',
          signal: controller.signal,
          headers: await authHeaders(),
          body: JSON.stringify({ settings, hasStartFrame }),
        });
        const body = await readJsonResponse<{ quote?: { total?: number } }>(response);
        if (!controller.signal.aborted && response.ok && typeof body.quote?.total === 'number') setPrice(body.quote.total);
      } catch {
        // No price: Make it waits for one.
      }
    })();
    return () => controller.abort();
  }, [settings, hasStartFrame, signedIn]);

  // A signed-in person's recent scenes, and the one still being made, if any, picked up again.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/anime-studio/runs', { headers: await authHeaders() });
        const body = await readJsonResponse<{ runs?: unknown[] }>(response);
        if (cancelled || !response.ok || !Array.isArray(body.runs)) return;
        const runs = body.runs.map(readAnimeStudioRunView).filter((value): value is AnimeStudioRunView => value !== null);
        setRecent(runs);
        setRun((current) => current ?? runs.find((item) => isAnimeStudioRunActive(item.status)) ?? null);
      } catch {
        // The list is a convenience; the page works without it.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn]);

  // Follow a run that is still going.
  const runId = run?.id ?? null;
  const runActive = run ? isAnimeStudioRunActive(run.status) : false;
  useEffect(() => {
    if (!runId || !runActive) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const response = await fetch(`/api/anime-studio/runs/${encodeURIComponent(runId)}`, { headers: await authHeaders() });
          const body = await readJsonResponse<{ run?: unknown }>(response);
          const next = response.ok ? readAnimeStudioRunView(body.run) : null;
          if (cancelled || !next) return;
          // Each read signs the media again: the address on screen is kept for the same step.
          setRun((current) => keepAnimeStudioRunMedia(current, next));
          if (!isAnimeStudioRunActive(next.status)) {
            window.dispatchEvent(new Event('credits_updated'));
            setRecent((items) => [next, ...items.filter((item) => item.id !== next.id)]);
          }
        } catch {
          // A missed poll is asked again at the next tick.
        }
      })();
    }, ANIME_STUDIO_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [runId, runActive]);

  const cleanIdea = normalizeAnimeStudioIdea(idea);
  const busy = start.phase === 'uploading' || start.phase === 'starting' || runActive;
  // The first press may have been charged already, so sending it again is never sold credits first.
  const short = !pending && price !== null && credits !== null && credits < price;
  const canMake = cleanIdea.length > 0 && price !== null && !busy;
  const locked = busy || pending;

  const make = useCallback(async () => {
    if (!signedIn || !session?.user) {
      router.push(`/login?returnUrl=${encodeURIComponent(RETURN_URL)}`);
      return;
    }
    if (!canMake || price === null) return;
    if (short) {
      openCreditTopUp({ cost: price, balance: credits ?? 0 });
      return;
    }
    keyRef.current ??= crypto.randomUUID();
    const idempotencyKey = keyRef.current;
    const userId = session.user.id;
    const upload = async (file: File): Promise<AnimeStudioFrame> => {
      const uploaded = await uploadMediaToTemporaryStorage(file, { userId });
      return { url: uploaded.signedUrl, storagePath: uploaded.storagePath };
    };
    let startFrame: AnimeStudioFrame | null = null;
    let endFrame: AnimeStudioFrame | null = null;
    if (startPicture) {
      setStart({ phase: 'uploading' });
      try {
        [startFrame, endFrame] = await Promise.all([upload(startPicture.file), endPicture ? upload(endPicture.file) : null]);
      } catch (error) {
        setStart({ phase: 'error', message: error instanceof Error ? error.message : 'Your frame could not be uploaded.' });
        return;
      }
    }
    setStart({ phase: 'starting' });
    let response: Response;
    try {
      // Someone else has signed in, and another window's sign-in may not have reached this page yet:
      // this scene is not theirs to pay for.
      const signedInNow = (await supabase.auth.getSession()).data.session?.user.id;
      if (signedInNow && signedInNow !== userId) {
        setStart({ phase: 'error', message: 'Another account has signed in on this browser. Reload the page to go on.' });
        return;
      }
      response = await fetch('/api/anime-studio/runs', {
        method: 'POST',
        headers: await authHeaders({ 'Idempotency-Key': idempotencyKey }),
        body: JSON.stringify(animeStudioStartBody({ idempotencyKey, idea: cleanIdea, settings, startFrame, endFrame, expectedCostCredits: price })),
      });
    } catch {
      setPending(true);
      setStart({ phase: 'error', message: 'No answer came back. Press Make it again: the same scene is never started twice.' });
      return;
    }
    const body = await readJsonResponse<{ run?: unknown; code?: string; error?: string; costCredits?: number; remainingCredits?: number }>(response);
    const started = response.ok ? readAnimeStudioRunView(body.run) : null;
    if (started) {
      keyRef.current = null;
      setPending(false);
      setStart({ phase: 'idle' });
      setRun(started);
      setIdea('');
      chooseStartPicture(null);
      chooseEndPicture(null);
      return;
    }
    const failure = animeStudioStartFailure(response.status, typeof body.code === 'string' ? body.code : null);
    if (failure === 'unknown') {
      setPending(true);
      setStart({ phase: 'error', message: 'We could not confirm the start. Press Make it again: the same scene is never started twice.' });
      return;
    }
    // A refusal ends this key: the next press is a new scene. An answer given before the key was
    // looked at says nothing of a start sent before, so its key and its lock stay as they are.
    if (failure === 'refused') {
      keyRef.current = null;
      setPending(false);
    }
    if (body.code === 'INSUFFICIENT_CREDITS') {
      setStart({ phase: 'idle' });
      openCreditTopUp({ cost: price, balance: typeof body.remainingCredits === 'number' ? body.remainingCredits : credits ?? 0 });
      return;
    }
    if (body.code === 'cost_changed' && typeof body.costCredits === 'number') setPrice(body.costCredits);
    setStart({ phase: 'error', message: body.error || 'This scene could not be started. Try again in a moment.' });
  }, [canMake, chooseEndPicture, chooseStartPicture, cleanIdea, credits, endPicture, price, router, session?.user, settings, short, signedIn, startPicture]);

  const resume = useCallback(async () => {
    if (!run) return;
    try {
      const response = await fetch(`/api/anime-studio/runs/${encodeURIComponent(run.id)}/resume`, { method: 'POST', headers: await authHeaders() });
      const body = await readJsonResponse<{ run?: unknown; code?: string }>(response);
      const next = response.ok ? readAnimeStudioRunView(body.run) : null;
      if (next) setRun((current) => keepAnimeStudioRunMedia(current, next));
      else if (body.code === 'INSUFFICIENT_CREDITS') openCreditTopUp({ cost: run.quotedCredits, balance: credits ?? 0 });
    } catch {
      // Nothing changed; the button stays.
    }
  }, [credits, run]);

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
        <Text as="h1" variant="pageTitle" className="mt-4">{ANIME_STUDIO_NAME}</Text>
        <Text variant="body" className="mt-4 max-w-2xl">{ANIME_STUDIO_TAGLINE}</Text>
      </Surface>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Surface as="section" variant="panel" className="flex flex-col gap-5">
          <fieldset disabled={locked} className="flex min-w-0 flex-col gap-5 disabled:opacity-55">
            <div>
              <label htmlFor="anime-studio-idea" className="text-sm font-bold text-white">Your idea</label>
              <textarea
                id="anime-studio-idea"
                ref={ideaRef}
                value={idea}
                maxLength={ANIME_STUDIO_IDEA_MAX_CHARS}
                onChange={(event) => setIdea(event.target.value)}
                placeholder={ANIME_STUDIO_IDEA_PLACEHOLDER}
                rows={3}
                className="ui-focus-ring mt-2 w-full rounded-2xl border border-white/10 bg-black/40 p-4 text-base text-white"
              />
            </div>

            <div>
              <Text variant="bodySm" className="font-bold text-white">Start frame (optional)</Text>
              {/* Three lines of one length, so a picture chosen or taken out moves nothing below. */}
              <Text variant="bodySm" className="mt-1">
                {!startPicture
                  ? 'Leave it empty and the studio draws one when the scene needs it.'
                  : endPicture
                    ? 'Your clip opens on the first picture and ends on the second.'
                    : 'Your clip opens on this picture. Add another for it to end on.'}
              </Text>
              {startPicture ? (
                <div className="mt-3 grid max-w-md grid-cols-2 items-start gap-3">
                  <FramePicture name="start frame" caption="Start" src={startPicture.preview} onRemove={() => chooseStartPicture(null)} />
                  {endPicture ? (
                    <FramePicture name="end frame" caption="End" src={endPicture.preview} onRemove={() => chooseEndPicture(null)} />
                  ) : (
                    <AddFrame
                      label="Add an end frame"
                      onPick={chooseEndPicture}
                      className="flex aspect-video flex-col justify-center rounded-ui-xl border-dashed border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-3 text-center text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text-secondary)]"
                    />
                  )}
                </div>
              ) : (
                <AddFrame
                  label="Add a picture"
                  onPick={chooseStartPicture}
                  className="mt-3 inline-flex rounded-full border-white/15 px-4 py-2 text-sm text-white"
                />
              )}
            </div>

            {/* A row each, and the unit said once: five lengths in half a column were cut to "1…". */}
            <div>
              <Text variant="bodySm" className="mb-2 font-bold text-white">Length (seconds)</Text>
              <SegmentedControl
                ariaLabel="Length"
                options={durationOptions}
                value={String(settings.durationSeconds)}
                onChange={(value) => setSettings((current) => ({ ...current, durationSeconds: Number(value) as AnimeStudioDuration }))}
              />
            </div>
            <div>
              <Text variant="bodySm" className="mb-2 font-bold text-white">Quality</Text>
              <SegmentedControl
                ariaLabel="Quality"
                options={qualityOptions}
                value={settings.quality}
                onChange={(value) => setSettings((current) => ({ ...current, quality: value as AnimeStudioQuality }))}
              />
            </div>
          </fieldset>

          <Button
            variant="primary"
            icon={short ? undefined : Sparkles}
            disabled={signedIn && !canMake}
            pending={start.phase === 'uploading' || start.phase === 'starting'}
            onClick={() => void make()}
          >
            {!signedIn ? 'Sign in to make it' : short ? 'Top up to make it' : price !== null ? `Make it · ${price} credits` : 'Make it'}
          </Button>
          {start.phase === 'error' ? <StatusCallout tone="danger" title={start.message} /> : null}
          <Text variant="bodySm">One price for the whole scene. If a try is refused, the studio adjusts the scene and films it again at no extra cost.</Text>
        </Surface>

        <Surface as="section" variant="panel" ariaLive="polite" className="flex flex-col gap-4">
          {run ? <RunView run={run} onResume={() => void resume()} /> : (
            <div className="flex min-h-48 flex-col items-center justify-center gap-3 text-center">
              <Clapperboard className="h-12 w-12 text-rose-100/70" aria-hidden />
              <Text variant="bodySm">Your clip shows here while it is made.</Text>
            </div>
          )}
        </Surface>
      </div>

      {recent.length > 0 ? (
        <section aria-labelledby="anime-studio-recent" className="mt-10">
          <Text as="h2" variant="sectionTitle" id="anime-studio-recent">Your scenes</Text>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => setRun(item)}
                  className="ui-card ui-card-interactive ui-focus-ring w-full rounded-2xl p-4 text-left"
                >
                  <Text variant="bodySm" className="line-clamp-1 font-bold text-white">{item.title ?? item.idea}</Text>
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

/** Where one of the person's own frames is chosen, until its picture takes the place. */
function AddFrame({ label, onPick, className }: {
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

/** One of the person's own frames, with its place in the clip under it. */
function FramePicture({ name, caption, src, onRemove }: {
  name: 'start frame' | 'end frame';
  caption: string;
  src: string;
  onRemove: () => void;
}) {
  return (
    <figure className="relative">
      <MediaFrame aspectRatio="16 / 9">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={`Your ${name}`} className="h-full w-full object-cover" />
      </MediaFrame>
      <figcaption className="mt-1 text-xs font-semibold text-[var(--ui-text-muted)]">{caption}</figcaption>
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

function RunView({ run, onResume }: { run: AnimeStudioRunView; onResume: () => void }) {
  const active = isAnimeStudioRunActive(run.status);
  return (
    <>
      <div className="flex items-center gap-3">
        {active ? <Loader2 className="h-5 w-5 animate-spin text-rose-200" aria-hidden /> : null}
        <Text as="h2" variant="cardTitle">{run.title ?? run.idea}</Text>
      </div>
      <Text variant="bodySm">{run.stageLabel}</Text>
      {run.video?.url ? (
        <MediaFrame aspectRatio="16 / 9">
          <InlineMediaVideo src={run.video.url} controls playsInline className="h-full w-full object-contain" />
        </MediaFrame>
      ) : run.frame?.url ? (
        <MediaFrame aspectRatio="16 / 9">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={run.frame.url} alt="The first frame" className="h-full w-full object-cover" />
        </MediaFrame>
      ) : null}
      {run.changeNote ? <StatusCallout tone="info" title={run.changeNote} /> : null}
      {run.status === 'succeeded' ? (
        <div className="flex flex-wrap gap-3">
          <Button href="/creations" variant="primary">Open in Studio</Button>
        </div>
      ) : null}
      {run.status === 'failed' ? (
        <StatusCallout tone="danger" title={run.failureMessage ?? 'This one could not be made.'} />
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
