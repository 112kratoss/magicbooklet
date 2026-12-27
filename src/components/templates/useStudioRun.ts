'use client';

/**
 * One template's scene on the web, from its price to its end: the quote, the start under a key of
 * its own, the run followed while it is made, and its resume after a top-up. Every template of
 * Anime Studio's engine (`src/lib/studio-recipes.ts`) starts and follows its scenes here, so what
 * one learned about never charging twice holds for all. The page keeps what its own box holds and
 * is asked for it when the scene is priced and made. The app's is `ugc-mobile/lib/use-studio-run.ts`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';

import { useAuth } from '@/components/AuthProvider';
import { openCreditTopUp } from '@/lib/credit-top-up';
import { readJsonResponse } from '@/lib/read-json-response';
import { supabase } from '@/lib/supabase';
import { uploadMediaToTemporaryStorage } from '@/lib/temporary-media-upload';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_PAUSED_CODE,
  ANIME_STUDIO_POLL_MS,
  animeStudioStartBody,
  animeStudioStartFailure,
  isAnimeStudioIdeaTooLong,
  isAnimeStudioRunActive,
  keepAnimeStudioRunMedia,
  readAnimeStudioRunView,
  studioPath,
  type AnimeStudioFrame,
  type AnimeStudioRunView,
  type AnimeStudioSettings,
  type StudioGiven,
} from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

const NO_PRICE_WORDS = 'The price could not be worked out.';

async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const token = (await supabase.auth.getSession()).data.session?.access_token ?? null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...extra };
}

type StartState =
  | { phase: 'idle' }
  | { phase: 'uploading' | 'starting' }
  | { phase: 'error'; message: string };

export type StudioRunInput = Readonly<{
  /** The template, by its recipe's id. */
  template: string;
  /** The page's own address, which signing in comes back to. */
  returnUrl: string;
  /** What the price depends on beside the length and quality: the rest of the quote's body. */
  quote: Readonly<{ hasStartFrame?: boolean; pictureCount?: number }>;
  /** What is typed: nothing is made of more than the server takes. */
  words: string;
  /** Whether the box holds enough to make a scene from. */
  ready: boolean;
  /** The person's pictures, uploaded when the scene is made and handed to `given` in this order. */
  pictures: readonly File[];
  given: (uploaded: readonly AnimeStudioFrame[]) => StudioGiven;
  /** Its scene has started: the box is emptied for the next one. */
  onStarted: () => void;
}>;

export type StudioRun = ReturnType<typeof useStudioRun>;

export function useStudioRun({ template, returnUrl, quote, words, ready, pictures, given, onStarted }: StudioRunInput) {
  const router = useRouter();
  const { session, credits } = useAuth();
  const signedIn = Boolean(session?.user);

  const [settings, setSettings] = useState<AnimeStudioSettings>(ANIME_STUDIO_DEFAULT_SETTINGS);
  const [editIfRefused, setEditIfRefused] = useState(true);
  const [price, setPrice] = useState<number | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [start, setStart] = useState<StartState>({ phase: 'idle' });
  // A start whose answer never came (or could not be read) holds the box as it was sent until it is
  // sent again, as the app does: the scene that comes back is that one, at the price it was sent at.
  const [pending, setPending] = useState(false);
  const [run, setRun] = useState<AnimeStudioRunView | null>(null);
  const [recent, setRecent] = useState<AnimeStudioRunView[]>([]);
  // One key per scene the person composes: a retry after a lost answer starts it, and charges it, once.
  const keyRef = useRef<string | null>(null);

  // The price for these settings, read from the published catalog.
  const quoteBody = JSON.stringify({ settings, ...quote });
  useEffect(() => {
    const controller = new AbortController();
    setPrice(null);
    setQuoteError(null);
    // The quote route answers a signed-in person only; signed out, the button asks to sign in.
    if (!signedIn) return () => controller.abort();
    void (async () => {
      try {
        const response = await fetch(studioPath('/api/anime-studio/quote', template), {
          method: 'POST',
          signal: controller.signal,
          headers: await authHeaders(),
          body: quoteBody,
        });
        const body = await readJsonResponse<{ quote?: { total?: number }; code?: string; error?: string }>(response);
        if (controller.signal.aborted) return;
        if (response.ok && typeof body.quote?.total === 'number') setPrice(body.quote.total);
        // While it is paused the server says so, by the template's own name.
        else setQuoteError((body.code === ANIME_STUDIO_PAUSED_CODE && body.error) || NO_PRICE_WORDS);
      } catch {
        if (!controller.signal.aborted) setQuoteError(NO_PRICE_WORDS);
      }
    })();
    return () => controller.abort();
  }, [quoteBody, signedIn, template, quoteAttempt]);

  // A signed-in person's recent scenes, and the one still being made, if any, picked up again.
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(studioPath('/api/anime-studio/runs', template), { headers: await authHeaders() });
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
  }, [signedIn, template]);

  // Follow a run that is still going.
  const runId = run?.id ?? null;
  const runActive = run ? isAnimeStudioRunActive(run.status) : false;
  useEffect(() => {
    if (!runId || !runActive) return;
    let cancelled = false;
    const timer = setInterval(() => {
      void (async () => {
        try {
          const response = await fetch(studioPath(`/api/anime-studio/runs/${encodeURIComponent(runId)}`, template), { headers: await authHeaders() });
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
  }, [runId, runActive, template]);

  const starting = start.phase === 'uploading' || start.phase === 'starting';
  const busy = starting || runActive;
  // The first press may have been charged already, so sending it again is never sold credits first.
  const short = !pending && price !== null && credits !== null && credits < price;
  const canMake = ready && !isAnimeStudioIdeaTooLong(words) && price !== null && !busy;

  const make = async () => {
    if (!signedIn || !session?.user) {
      router.push(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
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
    let uploaded: AnimeStudioFrame[] = [];
    if (pictures.length) {
      setStart({ phase: 'uploading' });
      try {
        uploaded = await Promise.all(pictures.map(async (file) => {
          const { signedUrl, storagePath } = await uploadMediaToTemporaryStorage(file, { userId });
          return { url: signedUrl, storagePath };
        }));
      } catch (error) {
        setStart({ phase: 'error', message: error instanceof Error ? error.message : 'Your picture could not be uploaded.' });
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
      response = await fetch(studioPath('/api/anime-studio/runs', template), {
        method: 'POST',
        headers: await authHeaders({ 'Idempotency-Key': idempotencyKey }),
        body: JSON.stringify(animeStudioStartBody({ ...given(uploaded), idempotencyKey, settings, editIfRefused, expectedCostCredits: price })),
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
      onStarted();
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
  };

  const resume = async () => {
    if (!run) return;
    try {
      const response = await fetch(studioPath(`/api/anime-studio/runs/${encodeURIComponent(run.id)}/resume`, template), { method: 'POST', headers: await authHeaders() });
      const body = await readJsonResponse<{ run?: unknown; code?: string }>(response);
      const next = response.ok ? readAnimeStudioRunView(body.run) : null;
      if (next) setRun((current) => keepAnimeStudioRunMedia(current, next));
      else if (body.code === 'INSUFFICIENT_CREDITS') openCreditTopUp({ cost: run.quotedCredits, balance: credits ?? 0 });
    } catch {
      // Nothing changed; the button stays.
    }
  };

  const changeSettings = useCallback((change: Partial<AnimeStudioSettings>) => {
    setSettings((current) => ({ ...current, ...change }));
  }, []);

  return {
    template,
    signedIn,
    settings,
    changeSettings,
    editIfRefused,
    setEditIfRefused,
    price,
    /** Why there is no price, which keeps Make it from being pressed; null while one is on its way. */
    quoteError,
    askPriceAgain: () => setQuoteAttempt((attempt) => attempt + 1),
    short,
    canMake,
    starting,
    startError: start.phase === 'error' ? start.message : null,
    /** A start is on its way, or its answer was lost, or a scene is being made: the box is held as it is. */
    locked: busy || pending,
    run,
    recent,
    openRun: setRun,
    make,
    resume,
  };
}
