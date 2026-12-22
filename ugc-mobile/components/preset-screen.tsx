import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, Image as ImageIcon, RefreshCw, ShieldCheck, Upload, Video } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Image } from 'expo-image';

import animeStudioPoster from '../assets/images/anime-studio-poster.jpg';
import animeStudioLoop from '../assets/video/anime-studio-loop.mp4';

import { BundledClipLoop } from '@/components/bundled-clip-loop';
import { MediaPreview } from '@/components/media-preview';
import { SideInsetArea } from '@/components/side-inset-area';
import { AppText, Card, Kicker, Pill, PrimaryButton, SecondaryButton, StatusBlock } from '@/components/ui';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { withAiDataConsent } from '@/lib/ai-data-consent';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { useScreenSidePadding } from '@/lib/use-content-frame';
import { haptic } from '@/lib/haptics';
import { assetDurationSeconds, pickMedia, uploadPickedMedia } from '@/lib/media';
import { formatCreditAmount } from '@/lib/pricing';
import { mediaTemplateDetailQuery } from '@/lib/media-templates';
import {
  clearPendingPresetAttempt,
  loadPendingPresetAttempt,
  savePendingPresetAttempt,
  type PendingPresetAttempt,
} from '@/lib/preset-attempts';
import {
  isPresetSlug,
  PRESET_CONSENT_LINE,
  PRESET_NEW_RUN_WORDS,
  PRESET_SOUND_LINE,
  PRESET_UNCONFIRMED_WORDS,
  PRESET_UNSENT_WORDS,
  presetBoxAction,
  presetMainAction,
  presetPriceChangedWords,
  presetPriceLine,
  presetQuoteBody,
  presetStartBody,
  readPresetList,
  readPresetQuote,
  readPresetStartResponse,
  readPresetSummary,
  type PresetBox,
  type PresetFilledBox,
  type PresetSummary,
} from '@/lib/preset-policy/preset-policy';
import {
  emptyPresetBoxes,
  PRESET_FOLLOW_MAX_MISSES,
  presetFollowRetryDelayMs,
  presetGenerateState,
  presetQuoteRequest,
  presetStartFailureOutcome,
  presetStatusMethod,
  presetWantsQuote,
  withPresetPick,
  type PresetBoxState,
  type PresetRunPhase,
} from '@/lib/preset-run-view-model';
import { appTheme } from '@/lib/theme';
import { ANIME_STUDIO_NAME, ANIME_STUDIO_TAGLINE } from '@/lib/anime-studio-policy/anime-studio-policy';
import { useAppTheme } from '@/lib/theme-context';
import type { GenerationStatusResponse } from '@/lib/types';

/**
 * A one-tap template in the app (docs/plans/one-tap-templates-plan-2026-11-30.md): its demo, a box
 * per file, the price, Generate, the run and its result. The template's model, settings and prompt
 * stay on the server; the screen knows what `PresetSummary` says. The rules and words are the
 * web's too (`lib/preset-policy/`), and what the screen does with them is
 * `lib/preset-run-view-model.ts`.
 */

const POLL_FALLBACK_MS = 5_000;
const POLL_LIMIT_MS = 15 * 60 * 1000;

function idempotencyKey(): string {
  const random = () => Math.random().toString(16).slice(2, 10);
  return `preset-${Date.now().toString(16)}-${random()}${random()}`;
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

function BoxCard({
  box,
  state,
  disabled,
  onPick,
  onRemove,
}: {
  box: PresetBox;
  state: PresetBoxState;
  disabled: boolean;
  onPick: () => void;
  onRemove: () => void;
}) {
  const theme = useAppTheme();
  const BoxIcon = box.kind === 'image' ? ImageIcon : Video;
  const file = state.file;
  return (
    <Card variant="soft" padding="md" style={{ gap: 10 }}>
      <AppText variant="cardTitle" heading>{box.label}</AppText>
      {box.tip ? <AppText variant="bodySm" color="muted">{box.tip}</AppText> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={file ? `Replace ${box.label}` : `${presetBoxAction(box)}: ${box.label}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPick}
        style={({ pressed }) => ({
          minHeight: 120,
          borderRadius: appTheme.radii.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderStyle: file ? 'solid' : 'dashed',
          borderColor: state.problem ? theme.colors.danger : theme.colors.borderStrong,
          backgroundColor: theme.colors.surfaceStrong,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          opacity: pressed ? appTheme.opacity.pressed : 1,
        })}
      >
        {file && file.kind === 'image' ? (
          <Image source={{ uri: file.uri }} contentFit="cover" style={{ width: '100%', height: 180 }} accessibilityIgnoresInvertColors />
        ) : file ? (
          <View style={{ alignItems: 'center', gap: 6, padding: 16 }}>
            <Video color={theme.colors.text} size={appTheme.icon.feature} />
            <AppText variant="label">{file.fileName ?? 'Your clip'}</AppText>
            {typeof file.durationSeconds === 'number' ? (
              <AppText variant="caption" color="muted">{`${Math.round(file.durationSeconds * 10) / 10} seconds`}</AppText>
            ) : null}
          </View>
        ) : (
          <View style={{ alignItems: 'center', gap: 8, padding: 16 }}>
            <BoxIcon color={theme.colors.textSecondary} size={appTheme.icon.feature} />
            <AppText variant="label">{presetBoxAction(box)}</AppText>
          </View>
        )}
      </Pressable>
      {state.problem ? <AppText variant="bodySm" color={theme.colors.danger}>{state.problem}</AppText> : null}
      {file ? <SecondaryButton label="Remove" onPress={onRemove} disabled={disabled} /> : null}
    </Card>
  );
}

export function PresetScreen({
  preset,
  requestedVersion = null,
  notice = null,
  onTemplateChanged,
  onNoticeSeen,
  onActiveChange,
}: {
  preset: PresetSummary;
  /** The version the address asked for (`?version=`), which sign-in brings the person back to. */
  requestedVersion?: number | null;
  /** Said on the screen a new version mounted, until its first pick or start: why the files went. */
  notice?: string | null;
  /** The start found the template changed: the next version's screen says so (`notice`). */
  onTemplateChanged?: (message: string) => void;
  /** The notice was read: the person picked a file or started. */
  onNoticeSeen?: () => void;
  /** Whether a run is on screen, or a start may have begun: the route then reads no new version. */
  onActiveChange?: (active: boolean) => void;
}) {
  const theme = useAppTheme();
  const { api, user, identityUserId, credits } = useAuth();
  const queryClient = useQueryClient();
  const [boxes, setBoxes] = useState<Record<string, PresetBoxState>>(() => emptyPresetBoxes(preset));
  // A quote of these files, kept by the version and the clips' lengths it was asked for.
  const [quote, setQuote] = useState<{ key: string; credits: number | null; error: string | null } | null>(null);
  // Set when a start's refusal said the price of these files moved: they are priced again.
  const [repriceKey, setRepriceKey] = useState<string | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [run, setRun] = useState<PresetRunPhase>({ phase: 'idle' });
  // The start this phone sent and has no answer to, also kept on the phone (`preset-attempts.ts`).
  const [pending, setPending] = useState<PendingPresetAttempt | null>(null);
  // What the server said to the last Check again, when it said nothing of the first attempt.
  const [checkNote, setCheckNote] = useState<string | null>(null);
  // The screen's life: once it is gone nothing follows a run or polls for it (#990's review).
  const life = useRef<AbortController | null>(null);
  const pollAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    return () => {
      controller.abort();
      pollAbort.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!identityUserId) return;
    let live = true;
    loadPendingPresetAttempt(identityUserId, preset.slug)
      .then((attempt) => {
        if (live && attempt) setPending(attempt);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [identityUserId, preset.slug]);

  const quoteRequest = useMemo(() => presetQuoteRequest(preset, boxes), [boxes, preset]);
  const quoteKey = quoteRequest?.key ?? null;
  const wantsQuote = presetWantsQuote(preset, boxes, quoteKey, repriceKey);
  const quoteForFiles = quote && quote.key === quoteKey ? quote : null;
  const generate = presetGenerateState(preset, boxes, {
    quotedCredits: quoteForFiles?.credits ?? null,
    wantsQuote,
    run,
    pending: pending !== null,
  });
  const busy = run.phase === 'uploading' || run.phase === 'starting' || run.phase === 'running';
  const locked = busy || generate.held;
  // Owner, 2026-11-02: a balance known to be short of the run is sold credits in Generate's place,
  // as soon as the run's price is known (a flat one before any file is picked).
  const mainAction = presetMainAction({
    signedIn: Boolean(user),
    held: generate.held,
    busy,
    startPrice: generate.startPrice,
    balance: credits,
  });
  // A run on screen, or a start that may have begun: the route keeps this version drawn meanwhile.
  const active = busy || generate.held || run.phase === 'succeeded';
  useEffect(() => {
    onActiveChange?.(active);
  }, [active, onActiveChange]);
  useEffect(() => () => onActiveChange?.(false), [onActiveChange]);

  useEffect(() => {
    if (!wantsQuote || !quoteKey) return;
    let live = true;
    const key = quoteKey;
    // The key spells the lengths out after the version: `<version>|<lengths as JSON>`.
    const lengths = JSON.parse(key.slice(key.indexOf('|') + 1)) as PresetFilledBox[];
    api.quotePreset(preset.slug, presetQuoteBody(preset.version, lengths))
      .then((answer) => {
        if (!live) return;
        const read = readPresetQuote(answer);
        setQuote(read
          ? { key, credits: read.costCredits, error: null }
          : { key, credits: null, error: 'The price could not be worked out.' });
      })
      .catch(() => {
        if (live) setQuote({ key, credits: null, error: 'The price could not be worked out.' });
      });
    return () => {
      live = false;
    };
  }, [api, preset.slug, preset.version, quoteAttempt, quoteKey, wantsQuote]);

  const pick = useCallback(async (box: PresetBox) => {
    const asset = await pickMedia(box.kind === 'image' ? 'image' : 'video');
    if (!asset) return;
    haptic.select();
    onNoticeSeen?.();
    if (run.phase === 'failed' || run.phase === 'succeeded' || run.phase === 'short' || run.phase === 'repriced') setRun({ phase: 'idle' });
    setBoxes((current) => withPresetPick(current, box, {
      uri: asset.uri,
      kind: asset.type === 'video' ? 'video' : 'image',
      mimeType: asset.mimeType ?? null,
      fileName: asset.fileName ?? null,
      sizeBytes: asset.fileSize ?? null,
      durationSeconds: asset.type === 'video' ? assetDurationSeconds(asset.duration) : null,
    }));
  }, [onNoticeSeen, run.phase]);

  const follow = useCallback(async (statusPath: string, predictionId: string, generationId: string | null) => {
    const method = presetStatusMethod(statusPath);
    const unseen: PresetRunPhase = { phase: 'background', generationId, statusPath, predictionId };
    if (!method || life.current?.signal.aborted) {
      setRun(unseen);
      return;
    }
    const controller = new AbortController();
    pollAbort.current?.abort();
    pollAbort.current = controller;
    const stopped = () => controller.signal.aborted || Boolean(life.current?.signal.aborted);
    const startedAt = Date.now();
    let misses = 0;
    while (!stopped() && Date.now() - startedAt < POLL_LIMIT_MS) {
      let status: GenerationStatusResponse;
      try {
        status = await api[method](predictionId);
        misses = 0;
      } catch (error) {
        if (stopped()) return;
        // A blip (no answer, a server fault, an expired session) is asked again a few times; a
        // refusal would say the same again. The run goes on with its credits either way.
        const code = error instanceof ApiError ? error.status : 0;
        misses += 1;
        if (!(code === 0 || code === 401 || code >= 500) || misses >= PRESET_FOLLOW_MAX_MISSES) {
          setRun(unseen);
          return;
        }
        await wait(presetFollowRetryDelayMs(misses), controller.signal);
        continue;
      }
      if (stopped()) return;
      if (status.status === 'succeeded') {
        haptic.success();
        setRun({ phase: 'succeeded', generationId, output: status.output || status.outputs?.[0] || '' });
        invalidateActiveGenerations(queryClient, identityUserId);
        return;
      }
      if (status.status === 'failed') {
        setRun({ phase: 'failed', message: status.error || 'The run failed. Your credits were returned.' });
        invalidateActiveGenerations(queryClient, identityUserId);
        return;
      }
      setRun((current) => (current.phase === 'running' ? { ...current, queued: status.queued === true } : current));
      await wait(typeof status.retryAfterMs === 'number' && status.retryAfterMs > 0 ? status.retryAfterMs : POLL_FALLBACK_MS, controller.signal);
    }
    if (!stopped()) setRun(unseen);
  }, [api, identityUserId, queryClient]);

  /**
   * Sends a start, or asks again with the one kept (`replay`), and acts on the answer by the shared
   * rule: a Check again refused before the server looks its key up keeps the start.
   */
  const send = useCallback(async (attempt: PendingPresetAttempt, { replay }: { replay: boolean }) => {
    setRun({ phase: 'starting' });
    setCheckNote(null);
    const settle = () => {
      void clearPendingPresetAttempt(attempt.identityUserId, attempt.slug).catch(() => undefined);
      setPending(null);
    };
    let answer: unknown;
    try {
      answer = await api.startPresetRun(attempt.slug, JSON.parse(attempt.requestJson) as ReturnType<typeof presetStartBody>, attempt.idempotencyKey);
    } catch (error) {
      const outcome = presetStartFailureOutcome({
        status: error instanceof ApiError ? error.status : 0,
        details: error instanceof ApiError ? error.details : null,
        code: error instanceof ApiError ? error.code ?? null : null,
        message: error instanceof Error ? error.message : null,
        sent: !(error instanceof ApiError && (error.details as { sent?: unknown } | null | undefined)?.sent === false),
        replay,
      });
      if (outcome.kind === 'unconfirmed') {
        // Kept: Check again asks with the same key and request, and is never charged twice.
        setCheckNote(outcome.message ?? null);
        setRun({ phase: 'idle' });
        return;
      }
      settle();
      switch (outcome.kind) {
        case 'unsent':
          setRun({ phase: 'failed', message: PRESET_UNSENT_WORDS });
          return;
        case 'short':
          setRun({ phase: 'short', cost: attempt.requestJson ? (JSON.parse(attempt.requestJson) as { expectedCostCredits?: number }).expectedCostCredits ?? null : null });
          return;
        case 'price': {
          // Nothing was held. The measured lengths replace the phone's, and the files are priced again.
          let next = boxes;
          for (const { box, durationSeconds } of outcome.lengths) {
            const state = next[box];
            if (state?.file) next = { ...next, [box]: { ...state, file: { ...state.file, durationSeconds } } };
          }
          setBoxes(next);
          const key = presetQuoteRequest(preset, next)?.key ?? null;
          const newPrice = outcome.credits;
          setRepriceKey(key);
          setQuote(key && newPrice !== null ? { key, credits: newPrice, error: null } : null);
          // With no figure in the answer, the same files are quoted anew, a length-priced
          // template's too, whose quote was already asked for under the same key.
          if (newPrice === null) setQuoteAttempt((count) => count + 1);
          setRun({ phase: 'repriced', message: presetPriceChangedWords(newPrice) });
          // The template's own price is read again, so a flat template keeps the new one whatever
          // files come next, and when the screen is opened again.
          void queryClient.invalidateQueries({ queryKey: ['preset', preset.slug] });
          return;
        }
        case 'reload':
          // The new version mounts a screen of its own (`PresetOrTemplateScreen`), with its own
          // boxes and price, which says why the files went.
          onTemplateChanged?.(outcome.message);
          void queryClient.invalidateQueries({ queryKey: ['preset', preset.slug] });
          setRun({ phase: 'failed', message: outcome.message });
          return;
        case 'boxes':
          setBoxes((current) => Object.fromEntries(Object.entries(current).map(([key, state]) => [
            key,
            outcome.problems[key] ? { ...state, problem: outcome.problems[key] } : state,
          ])));
          setRun({ phase: 'failed', message: outcome.message });
          return;
        case 'refused':
          setRun({ phase: 'failed', message: outcome.message });
          return;
      }
      return;
    }
    const started = readPresetStartResponse(answer);
    if (!started) {
      // An answer the phone cannot read is no answer: kept, and Check again finds the run.
      setRun({ phase: 'idle' });
      return;
    }
    settle();
    haptic.light();
    invalidateActiveGenerations(queryClient, identityUserId);
    setRun({
      phase: 'running',
      queued: started.queued,
      cost: started.cost,
      generationId: started.generationId,
      statusPath: started.statusPath,
      predictionId: started.predictionId,
    });
    void follow(started.statusPath, started.predictionId, started.generationId);
  }, [api, boxes, follow, identityUserId, onTemplateChanged, preset, queryClient]);

  const checkAgain = useCallback(() => {
    if (pending) {
      void send(pending, { replay: true });
      return;
    }
    if (run.phase === 'background') {
      setRun({ phase: 'running', queued: false, cost: null, generationId: run.generationId, statusPath: run.statusPath, predictionId: run.predictionId });
      void follow(run.statusPath, run.predictionId, run.generationId);
    }
  }, [follow, pending, run, send]);

  const start = useCallback(async () => {
    if (!identityUserId || !generate.enabled || generate.held || generate.startPrice === null) return;
    onNoticeSeen?.();
    setRun({ phase: 'uploading' });
    let filled: PresetFilledBox[];
    try {
      filled = await Promise.all(preset.boxes
        .filter((box) => boxes[box.key]?.file)
        .map(async (box) => {
          const file = boxes[box.key].file!;
          const uploaded = await uploadPickedMedia(file.uri, {
            api,
            mimeType: file.mimeType,
            fileName: file.fileName,
            sizeBytes: file.sizeBytes,
            durationSeconds: file.durationSeconds,
            kind: file.kind,
          });
          return { box: box.key, url: uploaded.signedUrl, storagePath: uploaded.storagePath, durationSeconds: file.durationSeconds };
        }));
    } catch (error) {
      setRun({ phase: 'failed', message: error instanceof Error ? error.message : 'Your files could not be uploaded.' });
      return;
    }
    // One key per run, kept with the exact request before it leaves the phone: asking again after
    // a lost answer sends both unchanged, so the run starts, and is charged, once.
    const attempt: PendingPresetAttempt = {
      version: 1,
      identityUserId,
      slug: preset.slug,
      presetVersion: preset.version,
      idempotencyKey: idempotencyKey(),
      requestJson: JSON.stringify(presetStartBody(preset.version, filled, generate.startPrice)),
      createdAt: new Date().toISOString(),
    };
    setPending(attempt);
    await savePendingPresetAttempt(attempt).catch(() => undefined);
    await send(attempt, { replay: false });
  }, [api, boxes, generate.enabled, generate.held, generate.startPrice, identityUserId, onNoticeSeen, preset.boxes, preset.slug, preset.version, send]);

  /** Gives up the kept start, as the creators let a person: the next press is a new run, charged again. */
  const startOver = useCallback(() => {
    if (pending) void clearPendingPresetAttempt(pending.identityUserId, pending.slug).catch(() => undefined);
    setPending(null);
    setCheckNote(null);
    setRun({ phase: 'idle' });
  }, [pending]);

  const signedIn = Boolean(user);
  // Its rows keep clear of the window's side insets (W8).
  const sidePadding = useScreenSidePadding(appTheme.spacing.screen);
  const aspect = preset.aspectRatio?.split(':').map(Number);
  const demoHeight = aspect && aspect.length === 2 && aspect[0] > 0 ? Math.min(420, Math.round(260 * (aspect[1] / aspect[0]))) : 320;
  // The version the address asked for: a signed-out tester is drawn the live one until signed in.
  const returnVersion = requestedVersion ?? (preset.staged ? preset.version : null);
  const returnTo = `/templates/${preset.slug}${returnVersion !== null ? `?version=${returnVersion}` : ''}`;

  return (
    <ScrollView
      keyboardShouldPersistTaps="never"
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: appTheme.spacing.screen, ...sidePadding, gap: appTheme.spacing.section, paddingBottom: 48 }}
    >
      {notice ? <StatusBlock tone="info" title="The template was updated" body={notice} /> : null}
      <View style={{ gap: 8 }}>
        <Kicker>{preset.staged ? 'Staged for testing' : 'One tap'}</Kicker>
        <AppText variant="pageTitle" heading>{preset.name}</AppText>
        {preset.tagline ? <AppText variant="body" color="muted">{preset.tagline}</AppText> : null}
      </View>

      {preset.demo.after ? (
        <View style={{ gap: 8 }}>
          <AppText variant="label" color="muted">Example</AppText>
          <MediaPreview
            url={preset.demo.after.url}
            kind={preset.demo.after.kind}
            height={demoHeight}
            poster={preset.demo.after.posterUrl ? { url: preset.demo.after.posterUrl } : null}
          />
        </View>
      ) : null}

      <View style={{ gap: 12 }}>
        <AppText variant="sectionTitle" heading>Make yours</AppText>
        {preset.boxes.map((box) => (
          <BoxCard
            key={box.key}
            box={box}
            state={boxes[box.key] ?? { file: null, problem: null }}
            disabled={locked}
            onPick={() => void pick(box)}
            onRemove={() => setBoxes((current) => withPresetPick(current, box, null))}
          />
        ))}
        {preset.boxes.some((box) => box.kind === 'image') ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            <ShieldCheck color={theme.colors.success} size={appTheme.icon.compact} />
            <AppText variant="bodySm" style={{ flex: 1 }}>{PRESET_CONSENT_LINE}</AppText>
          </View>
        ) : null}
      </View>

      <View style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          {generate.price ? <Pill label={generate.price} /> : null}
          {quoteForFiles?.error ? <AppText variant="caption" color="muted">{quoteForFiles.error}</AppText> : null}
        </View>
        {quoteForFiles?.error ? (
          <SecondaryButton label="Get the price again" icon={RefreshCw} onPress={() => setQuoteAttempt((count) => count + 1)} />
        ) : null}
        {mainAction === 'top-up' && generate.startPrice !== null && credits !== null ? (
          <View style={{ gap: 10 }}>
            <StatusBlock
              tone="neutral"
              title="More credits needed"
              body={`This run costs ${formatCreditAmount(generate.startPrice)} credits, and your balance is ${formatCreditAmount(credits)}.`}
            />
            <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
          </View>
        ) : signedIn ? (
          <PrimaryButton
            label={generate.label}
            loadingLabel={run.phase === 'uploading' ? 'Uploading…' : 'Starting…'}
            loading={run.phase === 'uploading' || run.phase === 'starting'}
            disabled={!generate.enabled}
            icon={generate.held ? RefreshCw : Upload}
            onPress={generate.held ? checkAgain : () => void withAiDataConsent(() => void start())}
          />
        ) : (
          <PrimaryButton
            label="Sign in to generate"
            trailingIcon={ArrowRight}
            onPress={() => router.push({ pathname: '/auth', params: { returnTo } } as never)}
          />
        )}
        {preset.outputKind === 'video' ? <AppText variant="caption" color="muted">{PRESET_SOUND_LINE}</AppText> : null}
      </View>

      {pending && !busy ? (
        <View style={{ gap: 10 }}>
          <StatusBlock tone="warning" title="Did it start?" body={checkNote ?? PRESET_UNCONFIRMED_WORDS} />
          <SecondaryButton label="Open Studio" onPress={() => router.push('/(tabs)/studio')} />
          <AppText variant="caption" color="muted">{PRESET_NEW_RUN_WORDS}</AppText>
          <SecondaryButton label="Start a new run" onPress={startOver} />
        </View>
      ) : null}
      {run.phase === 'running' ? (
        <StatusBlock
          tone="info"
          title={run.queued ? 'In line: it starts in a moment' : 'Making it now'}
          body={`${run.cost !== null ? `${run.cost} credits held. ` : ''}It lands in Studio when it is done, and you are told even if you leave.`}
        />
      ) : null}
      {run.phase === 'background' && !pending ? (
        <View style={{ gap: 10 }}>
          <StatusBlock tone="info" title="Still working" body="It goes on without this screen. It lands in Studio when it is done, and you are told. Check again to follow it here." />
          <SecondaryButton label="Open Studio" onPress={() => router.push('/(tabs)/studio')} />
        </View>
      ) : null}
      {run.phase === 'short' ? (
        <View style={{ gap: 10 }}>
          <StatusBlock tone="warning" title="Not enough credits for this run" body={run.cost !== null ? `It costs ${run.cost} credits. Nothing was charged.` : 'Nothing was charged.'} />
          <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
        </View>
      ) : null}
      {run.phase === 'repriced' ? <StatusBlock tone="info" title="The price changed" body={run.message} /> : null}
      {run.phase === 'failed' ? <StatusBlock tone="danger" title="It did not work" body={run.message} /> : null}
      {run.phase === 'succeeded' ? (
        <View style={{ gap: 12 }}>
          <MediaPreview url={run.output} kind={preset.outputKind} height={demoHeight} />
          {run.generationId ? (
            <PrimaryButton
              label="Post"
              trailingIcon={ArrowRight}
              onPress={() => router.push({ pathname: '/post/new', params: { generationId: run.generationId } } as never)}
            />
          ) : null}
          <SecondaryButton label="Open in Studio" onPress={() => router.push('/(tabs)/studio')} />
          <SecondaryButton label="Try again" icon={RefreshCw} onPress={() => setRun({ phase: 'idle' })} />
        </View>
      ) : null}
    </ScrollView>
  );
}

/** The query key a template's read is kept under; a start refused with `PRESET_CHANGED` drops it. */
export function presetQueryKey(slug: string, userId: string | null, version: number | null) {
  return ['preset', slug, userId, version] as const;
}

/**
 * `templates/<slug>`: a one-tap template when the address is one, else the canvas template's
 * screen, as before (`renderTemplate`). A read that fails is no template either: the canvas
 * screen then says what it can of the address.
 */
export function PresetOrTemplateScreen({
  slug,
  version,
  renderTemplate,
}: {
  slug: string;
  version: number | null;
  renderTemplate: () => ReactElement;
}) {
  const theme = useAppTheme();
  const { api, user, identityUserId } = useAuth();
  const queryClient = useQueryClient();
  const candidate = isPresetSlug(slug);
  // Why the files went, for the screen a new version mounts, until its first pick or start (#990's rechecks).
  const [notice, setNotice] = useState<{ text: string; fromVersion: number } | null>(null);
  // While the screen shows a run (or a start that may have begun), coming back to the app or the
  // network reads no new version: a version published meanwhile would remount the screen and drop
  // the run's progress and result (#990's third recheck). A start's PRESET_CHANGED still reads it.
  const [screenActive, setScreenActive] = useState(false);
  // A card from the live list is a template for sure: no canvas read is asked beside it.
  const listed = candidate && readPresetList(queryClient.getQueryData(['presets', 'mobile'])).some((preset) => preset.slug === slug);
  useEffect(() => {
    // Asked beside the preset's read, so a canvas template opens after one round trip, not two in
    // a row (#990's review); an id-shaped address is never a preset's (`isPresetSlug`).
    if (!candidate || listed) return;
    void queryClient.prefetchQuery(mediaTemplateDetailQuery(api, queryClient, slug, user?.id ?? null));
  }, [api, candidate, listed, queryClient, slug, user?.id]);
  const presetQuery = useQuery({
    queryKey: presetQueryKey(slug, identityUserId, version),
    enabled: candidate,
    retry: false,
    refetchOnWindowFocus: !screenActive,
    refetchOnReconnect: !screenActive,
    queryFn: async () => {
      try {
        return readPresetSummary((await api.getPreset(slug, { version })).preset);
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
    },
  });
  if (!candidate) return renderTemplate();
  if (presetQuery.isLoading) {
    return (
      <SideInsetArea style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.background }}>
        <ActivityIndicator accessibilityLabel="Loading template" color={theme.colors.primary} />
      </SideInsetArea>
    );
  }
  // A new version (after PRESET_CHANGED) mounts a screen of its own: its boxes, rules and price.
  return presetQuery.data
    ? (
      <PresetScreen
        key={`${presetQuery.data.slug}:${presetQuery.data.version}`}
        preset={presetQuery.data}
        requestedVersion={version}
        notice={notice && notice.fromVersion !== presetQuery.data.version ? notice.text : null}
        onTemplateChanged={(text) => setNotice({ text, fromVersion: presetQuery.data?.version ?? 0 })}
        onNoticeSeen={() => setNotice(null)}
        onActiveChange={setScreenActive}
      />
    )
    : renderTemplate();
}

/** A one-tap template in the Templates list: its result as the poster, its name and its price. */
export function PresetCatalogCard({ preset }: { preset: PresetSummary }) {
  const theme = useAppTheme();
  const after = preset.demo.after;
  const poster = after ? (after.kind === 'image' ? after.url : after.posterUrl) : null;
  const price = presetPriceLine(preset.price);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${preset.name}${price ? `, ${price}` : ''}. Use template`}
      onPress={() => router.push(`/templates/${encodeURIComponent(preset.slug)}` as never)}
      style={({ pressed }) => ({ opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <Card padding="sm" style={{ gap: 10 }}>
        <View style={{ height: 220, borderRadius: appTheme.radii.md, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.colors.surfaceStrong, alignItems: 'center', justifyContent: 'center' }}>
          {poster ? (
            <Image source={{ uri: poster }} contentFit="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
          ) : (
            <Video color={theme.colors.textSecondary} size={appTheme.icon.feature} />
          )}
        </View>
        <View style={{ gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
          <AppText variant="cardTitle" heading numberOfLines={2}>{preset.name}</AppText>
          {preset.tagline ? <AppText variant="bodySm" color="muted" numberOfLines={2}>{preset.tagline}</AppText> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}>
            {price ? <Pill label={price} /> : <View />}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <AppText variant="label">Use template</AppText>
              <ArrowRight color={theme.colors.text} size={appTheme.icon.sm} />
            </View>
          </View>
        </View>
      </Card>
    </Pressable>
  );
}

/**
 * The shape of the preview on Anime Studio's card: a strip, about 140pt tall on a phone, so the card
 * stays short. A shape and not a height, so a wider card never cuts the clip down to its middle.
 */
const ANIME_STUDIO_PREVIEW_ASPECT_RATIO = 2.5;

/**
 * Anime Studio's card on Templates: it has no catalog row, so it is drawn on its own. Its preview
 * plays by itself and ships with the app: a few seconds of a clip of ours with characters of its
 * own (owner, 2026-12-22). Shorter than a one-tap template's card, by the owner's word the same day:
 * a lower preview, and the name, "New" and the way in on one line, which wraps for larger text.
 */
export function AnimeStudioCatalogCard() {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${ANIME_STUDIO_NAME}. ${ANIME_STUDIO_TAGLINE} Make a scene`}
      onPress={() => router.push('/templates/anime-studio' as never)}
      style={({ pressed }) => ({ opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <Card padding="sm" style={{ gap: 10 }}>
        <View style={{ aspectRatio: ANIME_STUDIO_PREVIEW_ASPECT_RATIO, borderRadius: appTheme.radii.md, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.colors.surfaceStrong }}>
          <BundledClipLoop clip={animeStudioLoop} firstFrame={animeStudioPoster} />
        </View>
        <View style={{ gap: 4, paddingHorizontal: 4, paddingBottom: 4 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 4 }}>
            <AppText variant="cardTitle" heading>{ANIME_STUDIO_NAME}</AppText>
            <Pill label="New" />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
              <AppText variant="label">Make a scene</AppText>
              <ArrowRight color={theme.colors.text} size={appTheme.icon.sm} />
            </View>
          </View>
          <AppText variant="bodySm" color="muted" numberOfLines={2}>{ANIME_STUDIO_TAGLINE}</AppText>
        </View>
      </Card>
    </Pressable>
  );
}
