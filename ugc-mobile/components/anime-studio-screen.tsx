import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, Clapperboard, ImagePlus, RefreshCw, Sparkles, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { Image } from 'expo-image';

import { KeyboardAvoidingArea, KeyboardInsetScrollView } from '@/components/keyboard-aware';
import { MediaPreview } from '@/components/media-preview';
import {
  AppText,
  AppTextInput,
  Card,
  Kicker,
  Pill,
  PrimaryButton,
  SecondaryButton,
  SegmentedControl,
  StatusBlock,
} from '@/components/ui';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { withAiDataConsent } from '@/lib/ai-data-consent';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { haptic } from '@/lib/haptics';
import { pickMedia, uploadPickedMedia } from '@/lib/media';
import { createPostCreateKey } from '@/lib/post-create-key';
import { formatCreditAmount } from '@/lib/pricing';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useScreenSidePadding } from '@/lib/use-content-frame';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_IDEA_MAX_CHARS,
  ANIME_STUDIO_IDEA_PLACEHOLDER,
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_POLL_MS,
  ANIME_STUDIO_QUALITIES,
  ANIME_STUDIO_TAGLINE,
  animeStudioRunToResume,
  animeStudioStartBody,
  isAnimeStudioRunActive,
  keepAnimeStudioRunMedia,
  normalizeAnimeStudioIdea,
  readAnimeStudioRunView,
  type AnimeStudioDuration,
  type AnimeStudioQuality,
  type AnimeStudioRunView,
  type AnimeStudioSettings,
  type AnimeStudioStartFrame,
} from '@/lib/anime-studio-policy/anime-studio-policy';

const RETURN_TO = '/templates/anime-studio';

type PickedFrame = { uri: string; mimeType: string | null; fileName: string | null; sizeBytes: number | null };

type StartState =
  | { phase: 'idle' }
  | { phase: 'uploading' | 'starting' }
  | { phase: 'short'; cost: number | null }
  | { phase: 'error'; message: string };

function errorCode(error: unknown): string | null {
  return error instanceof ApiError && typeof error.code === 'string' ? error.code : null;
}

const PAUSED_CODE = 'ANIME_STUDIO_DISABLED';
const PAUSED_WORDS = 'Anime Studio is paused for now.';
const NO_ANSWER_WORDS = 'No answer came back. Press Try again: the same scene is never started twice.';

/** The new price a refused start names (409 `cost_changed`), when it names one. */
function changedCost(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.code !== 'cost_changed') return null;
  const value = (error.details as { costCredits?: unknown } | undefined)?.costCredits;
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Anime Studio in the app (docs/plans/anime-studio-plan-2026-12-21.md): an idea, an optional start
 * frame and one price. The server writes, draws, films and refilms after a refusal on its own; the
 * screen starts the run and follows it. The web's page is `src/components/templates/AnimeStudioClient.tsx`.
 */
export function AnimeStudioScreen() {
  const theme = useAppTheme();
  const sidePadding = useScreenSidePadding(appTheme.spacing.screen);
  const { api, user, identityUserId, credits, refreshProfile } = useAuth();
  const queryClient = useQueryClient();
  const signedIn = Boolean(user);
  const userId = user?.id ?? null;

  const [idea, setIdea] = useState('');
  const [settings, setSettings] = useState<AnimeStudioSettings>(ANIME_STUDIO_DEFAULT_SETTINGS);
  const [frame, setFrame] = useState<PickedFrame | null>(null);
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
  // The picked frame's upload, kept for a retry of the same picture.
  const uploadRef = useRef<{ uri: string; startFrame: AnimeStudioStartFrame } | null>(null);

  // Another account signed in (or out): nothing of the last one's scene stays on screen.
  useEffect(() => {
    keyRef.current = null;
    uploadRef.current = null;
    setRun(null);
    setPending(false);
    setStart({ phase: 'idle' });
  }, [userId]);

  const afterCharge = useCallback(() => {
    void refreshProfile();
    invalidateActiveGenerations(queryClient, identityUserId);
  }, [identityUserId, queryClient, refreshProfile]);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    setPrice(null);
    setQuoteError(null);
    api.quoteAnimeStudio({ settings, hasStartFrame: Boolean(frame) }, controller.signal)
      .then((answer) => {
        if (controller.signal.aborted) return;
        if (typeof answer.quote?.total === 'number') setPrice(answer.quote.total);
        else setQuoteError('The price could not be worked out.');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setQuoteError(errorCode(error) === PAUSED_CODE ? PAUSED_WORDS : 'The price could not be worked out.');
      });
    return () => controller.abort();
  }, [api, frame, settings, signedIn, quoteAttempt]);

  // A scene still being made, or waiting on credits, picked up again when the screen opens.
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    api.listAnimeStudioRuns(controller.signal)
      .then((answer) => {
        if (controller.signal.aborted || !Array.isArray(answer.runs)) return;
        const runs = answer.runs.map(readAnimeStudioRunView).filter((value): value is AnimeStudioRunView => value !== null);
        setRun((current) => current ?? animeStudioRunToResume(runs));
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, signedIn, userId]);

  const runId = run?.id ?? null;
  const runActive = run ? isAnimeStudioRunActive(run.status) : false;
  useEffect(() => {
    if (!runId || !runActive) return;
    const controller = new AbortController();
    const timer = setInterval(() => {
      api.getAnimeStudioRun(runId, controller.signal)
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
  }, [afterCharge, api, runId, runActive]);

  const cleanIdea = normalizeAnimeStudioIdea(idea);
  const busy = start.phase === 'uploading' || start.phase === 'starting' || runActive;
  const locked = busy || pending;
  const canMake = cleanIdea.length > 0 && price !== null && !busy;
  // Owner, 2026-11-02: a balance known to be short of the scene is sold credits in Make it's place.
  const short = signedIn && !pending && credits !== null && price !== null && credits < price;

  const chooseFrame = useCallback(async () => {
    const asset = await pickMedia('image');
    if (!asset) return;
    setFrame({ uri: asset.uri, mimeType: asset.mimeType ?? null, fileName: asset.fileName ?? null, sizeBytes: asset.fileSize ?? null });
  }, []);

  const make = useCallback(async () => {
    if (!canMake || price === null) return;
    keyRef.current ??= createPostCreateKey();
    const idempotencyKey = keyRef.current;
    let startFrame: AnimeStudioStartFrame | null = null;
    if (frame) {
      const kept = uploadRef.current;
      if (kept && kept.uri === frame.uri) {
        startFrame = kept.startFrame;
      } else {
        setStart({ phase: 'uploading' });
        try {
          const uploaded = await uploadPickedMedia(frame.uri, {
            api,
            mimeType: frame.mimeType,
            fileName: frame.fileName,
            sizeBytes: frame.sizeBytes,
            kind: 'image',
          });
          startFrame = { url: uploaded.signedUrl, storagePath: uploaded.storagePath };
          uploadRef.current = { uri: frame.uri, startFrame };
        } catch (error) {
          setStart({ phase: 'error', message: error instanceof Error ? error.message : 'Your frame could not be uploaded.' });
          return;
        }
      }
    }
    setStart({ phase: 'starting' });
    let answer: { run?: unknown };
    try {
      answer = await api.startAnimeStudioRun(
        animeStudioStartBody({ idempotencyKey, idea: cleanIdea, settings, startFrame, expectedCostCredits: price }),
        idempotencyKey,
      );
    } catch (error) {
      const code = errorCode(error);
      const status = error instanceof ApiError ? error.status : 0;
      // No answer, or a fault before one: the scene may have started, so the key is kept.
      if (status === 0 || (status >= 500 && code !== PAUSED_CODE)) {
        setPending(true);
        setStart({ phase: 'error', message: NO_ANSWER_WORDS });
        return;
      }
      // A refusal started nothing: the next press is a new scene.
      keyRef.current = null;
      setPending(false);
      if (code === 'INSUFFICIENT_CREDITS') {
        setStart({ phase: 'short', cost: price });
        return;
      }
      const newPrice = changedCost(error);
      if (newPrice !== null) setPrice(newPrice);
      setStart({
        phase: 'error',
        message: code === PAUSED_CODE
          ? PAUSED_WORDS
          : error instanceof ApiError ? error.message : 'This scene could not be started. Try again in a moment.',
      });
      return;
    }
    const started = readAnimeStudioRunView(answer.run);
    if (!started) {
      // An answer the phone cannot read is no answer: the key is kept for Try again.
      setPending(true);
      setStart({ phase: 'error', message: NO_ANSWER_WORDS });
      return;
    }
    keyRef.current = null;
    uploadRef.current = null;
    setPending(false);
    haptic.light();
    setStart({ phase: 'idle' });
    setRun(started);
    setIdea('');
    setFrame(null);
    afterCharge();
  }, [afterCharge, api, canMake, cleanIdea, frame, price, settings]);

  const resume = useCallback(() => {
    if (!run || resuming) return;
    setResuming(true);
    setResumeError(null);
    api.resumeAnimeStudioRun(run.id)
      .then((answer) => {
        const next = readAnimeStudioRunView(answer.run);
        if (next) setRun((current) => keepAnimeStudioRunMedia(current, next));
      })
      .catch((error: unknown) => {
        if (errorCode(error) === 'INSUFFICIENT_CREDITS') {
          router.push('/(tabs)/pricing');
          return;
        }
        setResumeError(
          errorCode(error) === PAUSED_CODE
            ? PAUSED_WORDS
            : error instanceof ApiError && error.status > 0 && error.status < 500
              ? error.message
              : 'Your scene could not continue just now. Try again in a moment.',
        );
      })
      .finally(() => setResuming(false));
  }, [api, resuming, run]);

  return (
    <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
    <KeyboardInsetScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: appTheme.spacing.screen, ...sidePadding, gap: appTheme.spacing.section, paddingBottom: 48 }}
    >
      <View style={{ gap: 8 }}>
        <Kicker>Template</Kicker>
        <AppText variant="pageTitle" heading>{ANIME_STUDIO_NAME}</AppText>
        <AppText variant="body" color="muted">{ANIME_STUDIO_TAGLINE}</AppText>
      </View>

      {run ? <RunCard run={run} onResume={resume} resuming={resuming} resumeError={resumeError} /> : null}

      <View style={{ gap: 16 }}>
        <AppTextInput
          label="Your idea"
          value={idea}
          onChangeText={setIdea}
          placeholder={ANIME_STUDIO_IDEA_PLACEHOLDER}
          maxLength={ANIME_STUDIO_IDEA_MAX_CHARS}
          multiline
          editable={!locked}
        />

        <View style={{ gap: 8 }}>
          <AppText variant="label">Start frame (optional)</AppText>
          <AppText variant="caption" color="muted">Leave it empty and the studio draws one when the scene needs it.</AppText>
          {frame ? (
            <View style={{ width: 200, aspectRatio: 16 / 9, borderRadius: appTheme.radii.md, borderCurve: 'continuous', overflow: 'hidden' }}>
              <Image source={{ uri: frame.uri }} contentFit="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Remove the start frame"
                hitSlop={8}
                disabled={locked}
                onPress={() => setFrame(null)}
                style={{ position: 'absolute', top: 4, right: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <View style={{ borderRadius: appTheme.radii.pill, padding: 6, backgroundColor: mediaColors.mediaChip }}>
                  <X color={mediaColors.onMedia} size={appTheme.icon.sm} />
                </View>
              </Pressable>
            </View>
          ) : (
            <SecondaryButton label="Add a picture" icon={ImagePlus} disabled={locked} onPress={() => void chooseFrame()} />
          )}
        </View>

        <View style={{ gap: 8 }}>
          <AppText variant="label">Length</AppText>
          <SegmentedControl
            accessibilityLabel="Length"
            options={ANIME_STUDIO_DURATIONS.map((value) => ({ value: String(value), label: `${value} s` }))}
            value={String(settings.durationSeconds)}
            disabled={locked}
            onChange={(value) => setSettings((current) => ({ ...current, durationSeconds: Number(value) as AnimeStudioDuration }))}
          />
        </View>
        <View style={{ gap: 8 }}>
          <AppText variant="label">Quality</AppText>
          <SegmentedControl
            accessibilityLabel="Quality"
            options={ANIME_STUDIO_QUALITIES.map((value) => ({ value, label: value }))}
            value={settings.quality}
            disabled={locked}
            onChange={(value) => setSettings((current) => ({ ...current, quality: value as AnimeStudioQuality }))}
          />
        </View>

        {signedIn && quoteError ? (
          <View style={{ gap: 10 }}>
            <AppText variant="caption" color="muted">{quoteError}</AppText>
            <SecondaryButton label="Get the price again" icon={RefreshCw} onPress={() => setQuoteAttempt((count) => count + 1)} />
          </View>
        ) : null}
        {short && price !== null && credits !== null ? (
          <View style={{ gap: 10 }}>
            <StatusBlock
              tone="neutral"
              title="More credits needed"
              body={`This scene costs ${formatCreditAmount(price)} credits, and your balance is ${formatCreditAmount(credits)}.`}
            />
            <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
          </View>
        ) : signedIn ? (
          <PrimaryButton
            label={price === null ? 'Make it' : pending ? `Try again · ${price} credits` : `Make it · ${price} credits`}
            loadingLabel={start.phase === 'uploading' ? 'Uploading…' : 'Starting…'}
            loading={start.phase === 'uploading' || start.phase === 'starting'}
            disabled={!canMake}
            icon={Sparkles}
            onPress={() => void withAiDataConsent(() => void make())}
          />
        ) : (
          <PrimaryButton
            label="Sign in to make it"
            trailingIcon={ArrowRight}
            onPress={() => router.push({ pathname: '/auth', params: { returnTo: RETURN_TO } } as never)}
          />
        )}
        <AppText variant="caption" color="muted">
          One price for the whole scene. If a try is refused, the studio adjusts the scene and films it again at no extra cost.
        </AppText>
        {start.phase === 'error' ? <StatusBlock tone="danger" title={start.message} /> : null}
        {start.phase === 'short' ? (
          <View style={{ gap: 10 }}>
            <StatusBlock tone="warning" title="Not enough credits for this scene" body={start.cost !== null ? `It costs ${start.cost} credits. Nothing was charged.` : 'Nothing was charged.'} />
            <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
          </View>
        ) : null}
      </View>
    </KeyboardInsetScrollView>
    </KeyboardAvoidingArea>
  );
}

function RunCard({ run, onResume, resuming, resumeError }: {
  run: AnimeStudioRunView;
  onResume: () => void;
  resuming: boolean;
  resumeError: string | null;
}) {
  const theme = useAppTheme();
  const active = isAnimeStudioRunActive(run.status);
  // Android reads the stage line's live region; VoiceOver is told each new stage here.
  const announcedRef = useRef(run.stageLabel);
  useEffect(() => {
    if (Platform.OS !== 'ios' || announcedRef.current === run.stageLabel) return;
    announcedRef.current = run.stageLabel;
    AccessibilityInfo.announceForAccessibility(run.stageLabel);
  }, [run.stageLabel]);
  return (
    <Card padding="md" style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {active ? <ActivityIndicator color={theme.colors.primary} accessibilityLabel={run.stageLabel} /> : <Clapperboard color={theme.colors.textSecondary} size={appTheme.icon.default} />}
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="cardTitle" heading numberOfLines={2}>{run.title ?? run.idea}</AppText>
          <AppText variant="bodySm" color="muted" accessibilityLiveRegion="polite">{run.stageLabel}</AppText>
        </View>
        <Pill label={`${run.settings.durationSeconds} s · ${run.settings.quality}`} />
      </View>
      {run.video?.url ? (
        <MediaPreview url={run.video.url} kind="video" height={200} />
      ) : run.frame?.url ? (
        <MediaPreview url={run.frame.url} kind="image" height={200} nativeControls={false} />
      ) : null}
      {run.changeNote ? <StatusBlock tone="info" title={run.changeNote} /> : null}
      {run.status === 'succeeded' ? (
        <SecondaryButton label="Open Studio" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/studio')} />
      ) : null}
      {run.status === 'failed' ? (
        <StatusBlock tone="danger" title={run.failureMessage ?? 'This one could not be made.'} />
      ) : null}
      {run.status === 'needs_credits' ? (
        <View style={{ gap: 10 }}>
          <StatusBlock tone="warning" title="Top up to continue" body="Your scene is kept where it stopped." />
          <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
          <SecondaryButton label="Continue" loadingLabel="Continuing…" loading={resuming} icon={RefreshCw} onPress={onResume} />
          {resumeError ? <StatusBlock tone="danger" title={resumeError} /> : null}
        </View>
      ) : null}
    </Card>
  );
}
