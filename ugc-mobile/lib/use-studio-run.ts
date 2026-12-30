import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard } from 'react-native';

import { announceQueued } from '@/lib/accessibility-announcement';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_PAUSED_CODE,
  ANIME_STUDIO_POLL_MS,
  ANIME_STUDIO_TEMPLATE_ID,
  animeStudioRunToResume,
  animeStudioStartBody,
  animeStudioStartFailure,
  isAnimeStudioIdeaTooLong,
  isAnimeStudioRunActive,
  keepAnimeStudioRunMedia,
  readAnimeStudioRunView,
  type AnimeStudioFrame,
  type AnimeStudioRunView,
  type AnimeStudioSettings,
  type StudioGiven,
} from '@/lib/anime-studio-policy/anime-studio-policy';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { haptic } from '@/lib/haptics';
import { pickMedia, uploadPickedMedia } from '@/lib/media';
import { createPostCreateKey } from '@/lib/post-create-key';
import { isStudioTemplateShown, useShownStudioTemplates } from '@/lib/shown-studio-templates';
import { runWeightedUploadQueue, UploadCancelledError } from '@/lib/upload-file';

/** One of the person's own pictures, on the phone until its scene is made. */
export type PickedPicture = { uri: string; mimeType: string | null; fileName: string | null; sizeBytes: number | null };

/** Opens the photo library for one picture; null when none was picked. */
export async function pickPicture(): Promise<PickedPicture | null> {
  const asset = await pickMedia('image');
  return asset
    ? { uri: asset.uri, mimeType: asset.mimeType ?? null, fileName: asset.fileName ?? null, sizeBytes: asset.fileSize ?? null }
    : null;
}

type StartState =
  | { phase: 'idle' }
  | { phase: 'uploading' | 'starting' }
  | { phase: 'error'; message: string };

const NO_ANSWER_WORDS = 'No answer came back. Press Try again: the same scene is never started twice.';

function errorCode(error: unknown): string | null {
  return error instanceof ApiError && typeof error.code === 'string' ? error.code : null;
}

/** A figure a refused start names in its answer, when the refusal is `code` and it names one. */
function refusedFigure(error: unknown, code: string, figure: 'costCredits' | 'remainingCredits'): number | null {
  if (!(error instanceof ApiError) || error.code !== code) return null;
  const value = (error.details as Record<string, unknown> | undefined)?.[figure];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The template as the api's last argument. Anime Studio's calls leave it out, as its requests name none. */
function naming(template: string): [] | [string] {
  return template === ANIME_STUDIO_TEMPLATE_ID ? [] : [template];
}

export type StudioRunInput = Readonly<{
  /** The template, by its recipe's id. */
  template: string;
  /** Its name, for the line that says it is paused. */
  name: string;
  /** What the price depends on beside the length and quality: the rest of the quote's body. */
  quote: Readonly<{ hasStartFrame?: boolean; pictureCount?: number }>;
  /** What is typed: nothing is made of more than the server takes. */
  words: string;
  /** Whether the box holds enough to make a scene from. */
  ready: boolean;
  /** The person's pictures, uploaded when the scene is made and handed to `given` in this order. */
  pictures: readonly PickedPicture[];
  given: (uploaded: readonly AnimeStudioFrame[]) => StudioGiven;
  /** Empties the box: its scene has started, or the account it was filled by has left. */
  clearBox: () => void;
}>;

export type StudioRun = ReturnType<typeof useStudioRun>;

/**
 * One template's scene in the app, from its price to its end: the quote, the start under a key of
 * its own, the run followed while it is made, and its resume after a top-up. Every template of Anime
 * Studio's engine (`src/lib/studio-recipes.ts`) starts and follows its scenes here, so what one
 * learned about never charging twice, or for somebody else, holds for all. The screen keeps what
 * its own box holds and is asked for it when the scene is priced and made. The web's is
 * `src/components/templates/useStudioRun.ts`.
 */
export function useStudioRun({ template, name, quote, words, ready, pictures, given, clearBox }: StudioRunInput) {
  const { api, user, identityUserId, credits, refreshProfile, updateCredits } = useAuth();
  const queryClient = useQueryClient();
  const signedIn = Boolean(user);
  const userId = user?.id ?? null;
  const pausedWords = `${name} is paused for now.`;
  const shownTemplates = useShownStudioTemplates();

  const [settings, setSettings] = useState<AnimeStudioSettings>(ANIME_STUDIO_DEFAULT_SETTINGS);
  const [editIfRefused, setEditIfRefused] = useState(true);
  const [price, setPrice] = useState<number | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [start, setStart] = useState<StartState>({ phase: 'idle' });
  // A start whose answer never came (or could not be read) holds its key and its fields until it
  // is sent again, so the same scene is never started, or charged, twice.
  const [pending, setPending] = useState(false);
  const [run, setRun] = useState<AnimeStudioRunView | null>(null);
  const [resuming, setResuming] = useState(false);
  const [resumeError, setResumeError] = useState<string | null>(null);
  // One key per scene composed: a retry after a lost answer starts it, and charges it, once.
  const keyRef = useRef<string | null>(null);
  // The picked pictures' uploads, by their place on the phone, kept for a retry of the same ones.
  const uploadsRef = useRef(new Map<string, AnimeStudioFrame>());
  // Who is signed in, for an answer still on its way when that changes under it: a new object each
  // time someone signs in or out, since the same person coming back finds the box emptied too.
  const accountRef = useRef({ userId });

  // Another account signed in (or out): nothing of the last one's scene stays on screen. What was
  // typed before signing in stays.
  useEffect(() => {
    const left = accountRef.current.userId;
    if (left === userId) return;
    accountRef.current = { userId };
    keyRef.current = null;
    uploadsRef.current = new Map();
    setRun(null);
    setResumeError(null);
    setPending(false);
    setStart({ phase: 'idle' });
    if (left !== null) clearBox();
  }, [clearBox, userId]);

  const afterCharge = useCallback(() => {
    void refreshProfile();
    invalidateActiveGenerations(queryClient, identityUserId);
  }, [identityUserId, queryClient, refreshProfile]);

  // Compared by what it says, so a value in use picked again asks for no new price.
  const quoteBody = JSON.stringify({ settings, ...quote });
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    setPrice(null);
    setQuoteError(null);
    api.quoteAnimeStudio(JSON.parse(quoteBody), controller.signal, ...naming(template))
      .then((answer) => {
        if (controller.signal.aborted) return;
        if (typeof answer.quote?.total === 'number') setPrice(answer.quote.total);
        else setQuoteError('The price could not be worked out.');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setQuoteError(errorCode(error) === ANIME_STUDIO_PAUSED_CODE ? pausedWords : 'The price could not be worked out.');
      });
    return () => controller.abort();
  }, [api, pausedWords, quoteBody, signedIn, template, quoteAttempt]);

  // A scene still being made, or waiting on credits, picked up again when the screen opens.
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    api.listAnimeStudioRuns(controller.signal, ...naming(template))
      .then((answer) => {
        if (controller.signal.aborted || !Array.isArray(answer.runs)) return;
        const runs = answer.runs.map(readAnimeStudioRunView).filter((value): value is AnimeStudioRunView => value !== null);
        setRun((current) => current ?? animeStudioRunToResume(runs));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, signedIn, template, userId]);

  const runId = run?.id ?? null;
  const runActive = run ? isAnimeStudioRunActive(run.status) : false;
  useEffect(() => {
    if (!runId || !runActive) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      api.getAnimeStudioRun(runId, controller.signal, ...naming(template))
        .then((answer) => {
          const next = readAnimeStudioRunView(answer.run);
          if (controller.signal.aborted || !next) return;
          setRun((current) => keepAnimeStudioRunMedia(current, next));
          if (!isAnimeStudioRunActive(next.status)) {
            if (next.status === 'succeeded') haptic.success();
            afterCharge();
          }
        })
        .catch(() => undefined);
    }, ANIME_STUDIO_POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [afterCharge, api, runId, runActive, template]);

  const starting = start.phase === 'uploading' || start.phase === 'starting';
  const busy = starting || runActive;
  const canMake = ready && !isAnimeStudioIdeaTooLong(words) && price !== null && !busy;

  const make = async () => {
    if (!canMake || price === null) return;
    Keyboard.dismiss();
    const idempotencyKey = keyRef.current ?? createPostCreateKey();
    keyRef.current = idempotencyKey;
    const uploads = uploadsRef.current;
    // Someone has signed in or out since the press: the scene is not theirs to pay for, or to see.
    const account = accountRef.current;
    const accountLeft = () => accountRef.current !== account;
    const upload = async (picked: PickedPicture): Promise<AnimeStudioFrame> => {
      // A page whose turn comes after that is not sent: it would go into the next account's folder.
      if (accountLeft()) throw new UploadCancelledError();
      const kept = uploads.get(picked.uri);
      if (kept) return kept;
      setStart({ phase: 'uploading' });
      const { signedUrl, storagePath } = await uploadPickedMedia(picked.uri, {
        api,
        mimeType: picked.mimeType,
        fileName: picked.fileName,
        sizeBytes: picked.sizeBytes,
        kind: 'image',
      });
      const sent = { url: signedUrl, storagePath };
      uploads.set(picked.uri, sent);
      return sent;
    };
    let uploaded: AnimeStudioFrame[] = [];
    if (pictures.length) {
      // Two at a time: each holds a quarter of the account's room for uploads until it lands, so four
      // sent together were refused. Those that land are kept for the next press.
      const { successes, failures } = await runWeightedUploadQueue(pictures.map((item) => ({ item, kind: 'image' as const })), upload);
      if (accountLeft()) return;
      if (failures.length) {
        const { error } = failures[0];
        setStart({ phase: 'error', message: error instanceof Error ? error.message : 'Your picture could not be uploaded.' });
        return;
      }
      uploaded = successes.map(({ result }) => result);
    }
    setStart({ phase: 'starting' });
    let answer: { run?: unknown };
    try {
      answer = await api.startAnimeStudioRun(
        animeStudioStartBody({ ...given(uploaded), idempotencyKey, settings, editIfRefused, expectedCostCredits: price }),
        idempotencyKey,
        ...naming(template),
      );
    } catch (error) {
      if (accountLeft()) return;
      const code = errorCode(error);
      const failure = animeStudioStartFailure(error instanceof ApiError ? error.status : 0, code);
      if (failure === 'unknown') {
        setPending(true);
        setStart({ phase: 'error', message: NO_ANSWER_WORDS });
        return;
      }
      // A refusal started nothing: the next press is a new scene. An answer given before the key was
      // looked at says nothing of a start sent before, so its key and its lock stay as they are.
      if (failure === 'refused') {
        keyRef.current = null;
        setPending(false);
      }
      if (code === 'INSUFFICIENT_CREDITS') {
        // The server's count becomes the balance, as an unlock's does (`lib/use-bundle-unlock.ts`):
        // credits are sold here for as long as it is short of the price, and no longer.
        const counted = refusedFigure(error, code, 'remainingCredits');
        if (counted === null) {
          setStart({ phase: 'error', message: 'You need more credits for this scene. Nothing was charged.' });
          void refreshProfile();
        } else {
          updateCredits(counted);
          setStart({ phase: 'idle' });
        }
        return;
      }
      const newPrice = refusedFigure(error, 'cost_changed', 'costCredits');
      if (newPrice !== null) setPrice(newPrice);
      setStart({
        phase: 'error',
        message: code === ANIME_STUDIO_PAUSED_CODE
          ? pausedWords
          : error instanceof ApiError ? error.message : 'This scene could not be started. Try again in a moment.',
      });
      return;
    }
    if (accountLeft()) return;
    const started = readAnimeStudioRunView(answer.run);
    if (!started) {
      // An answer the phone cannot read is no answer: the key is kept for Try again.
      setPending(true);
      setStart({ phase: 'error', message: NO_ANSWER_WORDS });
      return;
    }
    keyRef.current = null;
    uploadsRef.current = new Map();
    setPending(false);
    haptic.light();
    setStart({ phase: 'idle' });
    setRun(started);
    clearBox();
    // The button that was pressed has gone with its box: say what took its place.
    announceQueued(started.stageLabel);
    afterCharge();
  };

  const resume = () => {
    if (!run || resuming) return;
    setResuming(true);
    setResumeError(null);
    const account = accountRef.current;
    api.resumeAnimeStudioRun(run.id, ...naming(template))
      .then((answer) => {
        const next = readAnimeStudioRunView(answer.run);
        if (!next || accountRef.current !== account) return;
        setRun((current) => keepAnimeStudioRunMedia(current, next));
        // It takes the box's place again, and what a refused start had said goes with the box. A start
        // whose answer was lost keeps it, for its Try again.
        if (!pending) setStart((current) => (current.phase === 'error' ? { phase: 'idle' } : current));
      })
      .catch((error: unknown) => {
        if (accountRef.current !== account) return;
        if (errorCode(error) === 'INSUFFICIENT_CREDITS') {
          router.push('/(tabs)/pricing');
          return;
        }
        setResumeError(
          errorCode(error) === ANIME_STUDIO_PAUSED_CODE
            ? pausedWords
            : error instanceof ApiError && error.status > 0 && error.status < 500
              ? error.message
              : 'Your scene could not continue just now. Try again in a moment.',
        );
      })
      .finally(() => setResuming(false));
  };

  const changeSettings = useCallback((change: Partial<AnimeStudioSettings>) => {
    setSettings((current) => ({ ...current, ...change }));
  }, []);

  return {
    signedIn,
    credits,
    settings,
    changeSettings,
    editIfRefused,
    setEditIfRefused,
    price,
    quoteError,
    askPriceAgain: () => setQuoteAttempt((count) => count + 1),
    start,
    pending,
    canMake,
    // Owner, 2026-11-02: a balance known to be short of the scene is sold credits in Make it's place.
    short: signedIn && !pending && credits !== null && price !== null && credits < price,
    /** A start is on its way, or its answer was lost: what it was started from stays as it is. */
    locked: busy || pending,
    run,
    /**
     * Switched off in the console: nothing new is made here, and a scene already started is followed to
     * its end. Not said while a start of this screen's own is on its way or its answer was lost.
     */
    off: shownTemplates !== undefined && !isStudioTemplateShown(shownTemplates, template) && start.phase === 'idle' && !pending,
    // A scene being made stands in the box's place, but never over a start of this screen's own that
    // is on its way or has failed: what became of that one is said in the box.
    showsBox: !runActive || start.phase !== 'idle',
    resuming,
    resumeError,
    make,
    resume,
  };
}
