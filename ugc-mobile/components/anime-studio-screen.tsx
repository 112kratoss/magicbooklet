import { router } from 'expo-router';
import { ArrowRight, Clapperboard, ImagePlus, RefreshCw, Sparkles, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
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
import { withAiDataConsent } from '@/lib/ai-data-consent';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { haptic } from '@/lib/haptics';
import { pickMedia, uploadPickedMedia } from '@/lib/media';
import { createPostCreateKey } from '@/lib/post-create-key';
import { appTheme } from '@/lib/theme';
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
  animeStudioStartBody,
  isAnimeStudioRunActive,
  normalizeAnimeStudioIdea,
  readAnimeStudioRunView,
  type AnimeStudioDuration,
  type AnimeStudioQuality,
  type AnimeStudioRunView,
  type AnimeStudioSettings,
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

/**
 * Anime Studio in the app (docs/plans/anime-studio-plan-2026-12-21.md): an idea, an optional start
 * frame and one price. The server writes, draws, films and refilms after a refusal on its own; the
 * screen starts the run and follows it. The web's page is `src/components/templates/AnimeStudioClient.tsx`.
 */
export function AnimeStudioScreen() {
  const theme = useAppTheme();
  const sidePadding = useScreenSidePadding(appTheme.spacing.screen);
  const { api, user } = useAuth();
  const signedIn = Boolean(user);

  const [idea, setIdea] = useState('');
  const [settings, setSettings] = useState<AnimeStudioSettings>(ANIME_STUDIO_DEFAULT_SETTINGS);
  const [frame, setFrame] = useState<PickedFrame | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [start, setStart] = useState<StartState>({ phase: 'idle' });
  const [run, setRun] = useState<AnimeStudioRunView | null>(null);
  // One key per scene composed: a retry after a lost answer starts it, and charges it, once.
  const keyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    setPrice(null);
    api.quoteAnimeStudio({ settings, hasStartFrame: Boolean(frame) }, controller.signal)
      .then((answer) => {
        if (!controller.signal.aborted && typeof answer.quote?.total === 'number') setPrice(answer.quote.total);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, frame, settings, signedIn]);

  // The scene still being made, if any, picked up again when the screen opens.
  useEffect(() => {
    if (!signedIn) return;
    const controller = new AbortController();
    api.listAnimeStudioRuns(controller.signal)
      .then((answer) => {
        if (controller.signal.aborted || !Array.isArray(answer.runs)) return;
        const runs = answer.runs.map(readAnimeStudioRunView).filter((value): value is AnimeStudioRunView => value !== null);
        setRun((current) => current ?? runs.find((item) => isAnimeStudioRunActive(item.status)) ?? runs[0] ?? null);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [api, signedIn]);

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
          setRun(next);
          if (next.status === 'succeeded') haptic.success();
        })
        .catch(() => undefined);
    }, ANIME_STUDIO_POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [api, runId, runActive]);

  const cleanIdea = normalizeAnimeStudioIdea(idea);
  const busy = start.phase === 'uploading' || start.phase === 'starting' || runActive;
  const canMake = cleanIdea.length > 0 && price !== null && !busy;

  const chooseFrame = useCallback(async () => {
    const asset = await pickMedia('image');
    if (!asset) return;
    setFrame({ uri: asset.uri, mimeType: asset.mimeType ?? null, fileName: asset.fileName ?? null, sizeBytes: asset.fileSize ?? null });
  }, []);

  const make = useCallback(async () => {
    if (!canMake || price === null) return;
    keyRef.current ??= createPostCreateKey();
    const idempotencyKey = keyRef.current;
    let startFrame: { url: string; storagePath: string | null } | null = null;
    if (frame) {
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
      } catch (error) {
        setStart({ phase: 'error', message: error instanceof Error ? error.message : 'Your frame could not be uploaded.' });
        return;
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
      if (code === 'INSUFFICIENT_CREDITS') {
        keyRef.current = null;
        setStart({ phase: 'short', cost: price });
        return;
      }
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) keyRef.current = null;
      setStart({
        phase: 'error',
        message: error instanceof ApiError && error.status < 500
          ? error.message
          : 'No answer came back. Press Make it again: the same scene is never started twice.',
      });
      return;
    }
    const started = readAnimeStudioRunView(answer.run);
    keyRef.current = null;
    if (!started) {
      setStart({ phase: 'error', message: 'This scene could not be started. Try again in a moment.' });
      return;
    }
    haptic.light();
    setStart({ phase: 'idle' });
    setRun(started);
    setIdea('');
    setFrame(null);
  }, [api, canMake, cleanIdea, frame, price, settings]);

  const resume = useCallback(() => {
    if (!run) return;
    api.resumeAnimeStudioRun(run.id)
      .then((answer) => {
        const next = readAnimeStudioRunView(answer.run);
        if (next) setRun(next);
      })
      .catch((error: unknown) => {
        if (errorCode(error) === 'INSUFFICIENT_CREDITS') router.push('/(tabs)/pricing');
      });
  }, [api, run]);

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

      {run ? <RunCard run={run} onResume={resume} /> : null}

      <View style={{ gap: 16 }}>
        <AppTextInput
          label="Your idea"
          value={idea}
          onChangeText={setIdea}
          placeholder={ANIME_STUDIO_IDEA_PLACEHOLDER}
          maxLength={ANIME_STUDIO_IDEA_MAX_CHARS}
          multiline
          editable={!busy}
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
                disabled={busy}
                onPress={() => setFrame(null)}
                style={{ position: 'absolute', top: 4, right: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
              >
                <View style={{ borderRadius: appTheme.radii.pill, padding: 6, backgroundColor: theme.colors.surfaceStrong }}>
                  <X color={theme.colors.text} size={appTheme.icon.sm} />
                </View>
              </Pressable>
            </View>
          ) : (
            <SecondaryButton label="Add a picture" icon={ImagePlus} disabled={busy} onPress={() => void chooseFrame()} />
          )}
        </View>

        <View style={{ gap: 8 }}>
          <AppText variant="label">Length</AppText>
          <SegmentedControl
            accessibilityLabel="Length"
            options={ANIME_STUDIO_DURATIONS.map((value) => ({ value: String(value), label: `${value} s` }))}
            value={String(settings.durationSeconds)}
            disabled={busy}
            onChange={(value) => setSettings((current) => ({ ...current, durationSeconds: Number(value) as AnimeStudioDuration }))}
          />
        </View>
        <View style={{ gap: 8 }}>
          <AppText variant="label">Quality</AppText>
          <SegmentedControl
            accessibilityLabel="Quality"
            options={ANIME_STUDIO_QUALITIES.map((value) => ({ value, label: value }))}
            value={settings.quality}
            disabled={busy}
            onChange={(value) => setSettings((current) => ({ ...current, quality: value as AnimeStudioQuality }))}
          />
        </View>

        {signedIn ? (
          <PrimaryButton
            label={price !== null ? `Make it · ${price} credits` : 'Make it'}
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

function RunCard({ run, onResume }: { run: AnimeStudioRunView; onResume: () => void }) {
  const theme = useAppTheme();
  const active = isAnimeStudioRunActive(run.status);
  return (
    <Card padding="md" style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {active ? <ActivityIndicator color={theme.colors.primary} /> : <Clapperboard color={theme.colors.textSecondary} size={appTheme.icon.default} />}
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
          <SecondaryButton label="Continue" icon={RefreshCw} onPress={onResume} />
        </View>
      ) : null}
    </Card>
  );
}
