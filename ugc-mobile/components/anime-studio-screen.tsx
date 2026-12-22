import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ArrowRight, ChevronDown, Clapperboard, ImagePlus, Plus, RefreshCw, Sparkles, X } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Keyboard, Platform, Pressable, TextInput, View } from 'react-native';
import { Image } from 'expo-image';

import { KeyboardAvoidingArea, KeyboardInsetScrollView } from '@/components/keyboard-aware';
import { MediaPreview } from '@/components/media-preview';
import { NativeMenu } from '@/components/native-menu';
import {
  AppText,
  Card,
  Pill,
  PrimaryButton,
  SecondaryButton,
  StatusBlock,
} from '@/components/ui';
import { announceQueued } from '@/lib/accessibility-announcement';
import { showActionSheet } from '@/lib/action-sheet';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { withAiDataConsent } from '@/lib/ai-data-consent';
import {
  animeStudioSettingsLabel,
  animeStudioSettingsSpoken,
  buildAnimeStudioSettingsMenu,
} from '@/lib/anime-studio-settings-menu';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { withCreditCost } from '@/lib/generation-action-label';
import { haptic } from '@/lib/haptics';
import { MIN_HIT_TARGET_PT } from '@/lib/hit-target';
import { pickMedia, uploadPickedMedia } from '@/lib/media';
import { actionSheetFromMenu } from '@/lib/native-menu';
import { createPostCreateKey } from '@/lib/post-create-key';
import { formatCreditAmount } from '@/lib/pricing';
import { appTheme, fieldTypeStyle, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useScreenSidePadding } from '@/lib/use-content-frame';
import { useReadableColumn } from '@/lib/use-readable-column';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_IDEA_MAX_CHARS,
  ANIME_STUDIO_IDEA_PLACEHOLDER,
  ANIME_STUDIO_PAUSED_CODE,
  ANIME_STUDIO_POLL_MS,
  ANIME_STUDIO_TAGLINE,
  animeStudioRunToResume,
  animeStudioStartBody,
  animeStudioStartFailure,
  isAnimeStudioRunActive,
  keepAnimeStudioRunMedia,
  normalizeAnimeStudioIdea,
  readAnimeStudioRunView,
  type AnimeStudioFrame,
  type AnimeStudioRunView,
  type AnimeStudioSettings,
} from '@/lib/anime-studio-policy/anime-studio-policy';

const RETURN_TO = '/templates/anime-studio';

type PickedFrame = { uri: string; mimeType: string | null; fileName: string | null; sizeBytes: number | null };
type FrameSlot = 'start' | 'end';
type PickedFrames = Readonly<Record<FrameSlot, PickedFrame | null>>;
const NO_FRAMES: PickedFrames = { start: null, end: null };

type StartState =
  | { phase: 'idle' }
  | { phase: 'uploading' | 'starting' }
  | { phase: 'error'; message: string };

function errorCode(error: unknown): string | null {
  return error instanceof ApiError && typeof error.code === 'string' ? error.code : null;
}

const PAUSED_WORDS = 'Anime Studio is paused for now.';
const NO_ANSWER_WORDS = 'No answer came back. Press Try again: the same scene is never started twice.';
const ONE_PRICE_WORDS = 'One price. If a try is refused, we film it again free.';
/** Room for three lines before the box grows with the words. */
const IDEA_MIN_HEIGHT = 96;
/**
 * A frame in the box: as tall as the button it takes the place of, so the box keeps its height, and
 * narrow enough for two and the settings chip to share a line on a phone 360 points wide.
 */
const FRAME_SIZE = { width: 64, height: appTheme.touch.default } as const;

/** A figure a refused start names in its answer, when the refusal is `code` and it names one. */
function refusedFigure(error: unknown, code: string, figure: 'costCredits' | 'remainingCredits'): number | null {
  if (!(error instanceof ApiError) || error.code !== code) return null;
  const value = (error.details as Record<string, unknown> | undefined)?.[figure];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Anime Studio in the app (docs/plans/anime-studio-plan-2026-12-21.md): an idea, an optional start
 * frame, an end frame beside it, and one price. The server writes, draws, films and refilms after a
 * refusal on its own; the screen starts the run and follows it. The web's page is
 * `src/components/templates/AnimeStudioClient.tsx`.
 *
 * One box, one button and one line under it (owner, 2026-12-22: "can we make this layout simpler").
 * The header names the screen, the box holds everything a scene is made from, the button is whatever
 * can be done next, and the line under it says why. While a scene is being made, nothing in the box
 * could be used, so the scene's card stands in its place.
 */
export function AnimeStudioScreen() {
  const theme = useAppTheme();
  const column = useReadableColumn();
  const sidePadding = useScreenSidePadding(appTheme.spacing.screen + column.inset);
  const { api, user, identityUserId, credits, refreshProfile, updateCredits } = useAuth();
  const queryClient = useQueryClient();
  const signedIn = Boolean(user);
  const userId = user?.id ?? null;

  const [idea, setIdea] = useState('');
  const [settings, setSettings] = useState<AnimeStudioSettings>(ANIME_STUDIO_DEFAULT_SETTINGS);
  // The end frame is offered, and sent, only while there is a start frame: the model takes none alone.
  const [frames, setFrames] = useState<PickedFrames>(NO_FRAMES);
  const hasStartFrame = frames.start !== null;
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
  // The picked frames' uploads, by their place on the phone, kept for a retry of the same pictures.
  const uploadsRef = useRef(new Map<string, AnimeStudioFrame>());
  // Who is signed in, for an answer still on its way when that changes under it: a new object each
  // time someone signs in or out, since the same person coming back finds the box emptied too.
  const accountRef = useRef({ userId });

  // Another account signed in (or out): nothing of the last one's scene stays on screen. An idea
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
    if (left !== null) {
      setIdea('');
      setFrames(NO_FRAMES);
    }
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
    api.quoteAnimeStudio({ settings, hasStartFrame }, controller.signal)
      .then((answer) => {
        if (controller.signal.aborted) return;
        if (typeof answer.quote?.total === 'number') setPrice(answer.quote.total);
        else setQuoteError('The price could not be worked out.');
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setQuoteError(errorCode(error) === ANIME_STUDIO_PAUSED_CODE ? PAUSED_WORDS : 'The price could not be worked out.');
      });
    return () => controller.abort();
  }, [api, hasStartFrame, settings, signedIn, quoteAttempt]);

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
  // A scene being made stands in the box's place, but never over a start of this screen's own that
  // is on its way or has failed: what became of that one is said in the box.
  const showsBox = !runActive || start.phase !== 'idle';
  // Under the button: why it is not Make it, else what the price covers, which gives way to an error.
  const line = signedIn && quoteError
    ? quoteError
    : short && price !== null && credits !== null
      ? `This scene costs ${formatCreditAmount(price)} credits, and your balance is ${formatCreditAmount(credits)}.`
      : start.phase === 'error' ? null : ONE_PRICE_WORDS;

  const changeSettings = useCallback((change: Partial<AnimeStudioSettings>) => {
    // The value in use picked again changes nothing, so the price is not asked for again.
    setSettings((current) => {
      const next = { ...current, ...change };
      return next.durationSeconds === current.durationSeconds && next.quality === current.quality ? current : next;
    });
  }, []);

  const setFrame = useCallback((slot: FrameSlot, picked: PickedFrame | null) => {
    setFrames((current) => ({ ...current, [slot]: picked }));
  }, []);

  const chooseFrame = useCallback(async (slot: FrameSlot) => {
    const asset = await pickMedia('image');
    if (!asset) return;
    setFrame(slot, { uri: asset.uri, mimeType: asset.mimeType ?? null, fileName: asset.fileName ?? null, sizeBytes: asset.fileSize ?? null });
  }, [setFrame]);

  const make = useCallback(async () => {
    if (!canMake || price === null) return;
    Keyboard.dismiss();
    keyRef.current ??= createPostCreateKey();
    const idempotencyKey = keyRef.current;
    const uploads = uploadsRef.current;
    // Someone has signed in or out since the press: the scene is not theirs to pay for, or to see.
    const account = accountRef.current;
    const accountLeft = () => accountRef.current !== account;
    const upload = async (picked: PickedFrame): Promise<AnimeStudioFrame> => {
      const kept = uploads.get(picked.uri);
      if (kept) return kept;
      setStart({ phase: 'uploading' });
      const uploaded = await uploadPickedMedia(picked.uri, {
        api,
        mimeType: picked.mimeType,
        fileName: picked.fileName,
        sizeBytes: picked.sizeBytes,
        kind: 'image',
      });
      const sent = { url: uploaded.signedUrl, storagePath: uploaded.storagePath };
      uploads.set(picked.uri, sent);
      return sent;
    };
    let startFrame: AnimeStudioFrame | null = null;
    let endFrame: AnimeStudioFrame | null = null;
    if (frames.start) {
      try {
        [startFrame, endFrame] = await Promise.all([upload(frames.start), frames.end ? upload(frames.end) : null]);
      } catch (error) {
        if (!accountLeft()) setStart({ phase: 'error', message: error instanceof Error ? error.message : 'Your frame could not be uploaded.' });
        return;
      }
      if (accountLeft()) return;
    }
    setStart({ phase: 'starting' });
    let answer: { run?: unknown };
    try {
      answer = await api.startAnimeStudioRun(
        animeStudioStartBody({ idempotencyKey, idea: cleanIdea, settings, startFrame, endFrame, expectedCostCredits: price }),
        idempotencyKey,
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
          ? PAUSED_WORDS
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
    setIdea('');
    setFrames(NO_FRAMES);
    // The button that was pressed has gone with its box: say what took its place.
    announceQueued(started.stageLabel);
    afterCharge();
  }, [afterCharge, api, canMake, cleanIdea, frames, price, refreshProfile, settings, updateCredits]);

  const resume = useCallback(() => {
    if (!run || resuming) return;
    setResuming(true);
    setResumeError(null);
    const account = accountRef.current;
    api.resumeAnimeStudioRun(run.id)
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
            ? PAUSED_WORDS
            : error instanceof ApiError && error.status > 0 && error.status < 500
              ? error.message
              : 'Your scene could not continue just now. Try again in a moment.',
        );
      })
      .finally(() => setResuming(false));
  }, [api, pending, resuming, run]);

  return (
    <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
    <KeyboardInsetScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: appTheme.spacing.screen, ...sidePadding, gap: appTheme.spacing.section, paddingBottom: 48 }}
    >
      {run ? <RunCard run={run} onResume={resume} resuming={resuming} resumeError={resumeError} /> : null}

      {showsBox ? (
        <View style={{ gap: appTheme.spacing.card }}>
          <AppText variant="body" color="muted">{ANIME_STUDIO_TAGLINE}</AppText>
          <IdeaBox
            idea={idea}
            onChangeIdea={setIdea}
            frames={frames}
            onAddFrame={(slot) => void chooseFrame(slot)}
            onRemoveFrame={(slot) => setFrame(slot, null)}
            settings={settings}
            onChangeSettings={changeSettings}
            locked={locked}
          />
          {!signedIn ? (
            <PrimaryButton
              label="Sign in to make it"
              trailingIcon={ArrowRight}
              onPress={() => router.push({ pathname: '/auth', params: { returnTo: RETURN_TO } } as never)}
            />
          ) : quoteError ? (
            <PrimaryButton label="Get the price again" icon={RefreshCw} onPress={() => setQuoteAttempt((count) => count + 1)} />
          ) : short ? (
            <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
          ) : (
            <PrimaryButton
              label={withCreditCost(pending ? 'Try again' : 'Make it', price)}
              loadingLabel={start.phase === 'uploading' ? 'Uploading…' : 'Starting…'}
              loading={start.phase === 'uploading' || start.phase === 'starting'}
              disabled={!canMake}
              icon={Sparkles}
              onPress={() => void withAiDataConsent(() => void make())}
            />
          )}
          {line ? (
            <AppText variant="caption" color="muted" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{line}</AppText>
          ) : null}
          {start.phase === 'error' ? <StatusBlock tone="danger" title={start.message} /> : null}
        </View>
      ) : null}
    </KeyboardInsetScrollView>
    </KeyboardAvoidingArea>
  );
}

/**
 * Everything a scene is made from, in one box: the idea, and under it the start frame, the end
 * frame once there is one to start from, and a chip with the length and quality, which opens their
 * menu (`lib/anime-studio-settings-menu.ts`).
 */
function IdeaBox({ idea, onChangeIdea, frames, onAddFrame, onRemoveFrame, settings, onChangeSettings, locked }: {
  idea: string;
  onChangeIdea: (idea: string) => void;
  frames: PickedFrames;
  onAddFrame: (slot: FrameSlot) => void;
  onRemoveFrame: (slot: FrameSlot) => void;
  settings: AnimeStudioSettings;
  onChangeSettings: (change: Partial<AnimeStudioSettings>) => void;
  /** A start is on its way, or its answer was lost: what it was started from stays as it is. */
  locked: boolean;
}) {
  const theme = useAppTheme();
  const [focused, setFocused] = useState(false);
  const menu = buildAnimeStudioSettingsMenu(settings, onChangeSettings);
  const settingsSpoken = `Length and quality, ${animeStudioSettingsSpoken(settings)}`;
  return (
    <View
      style={{
        borderRadius: appTheme.radii.xl,
        borderCurve: 'continuous',
        // A field's full ring, drawn round a box this size, outweighed the button under it.
        borderWidth: 1,
        borderColor: focused ? theme.state.focus.color : theme.colors.border,
        backgroundColor: theme.colors.panel,
      }}
    >
      <TextInput
        accessibilityLabel="Your idea"
        accessibilityState={{ disabled: locked }}
        value={idea}
        onChangeText={onChangeIdea}
        placeholder={ANIME_STUDIO_IDEA_PLACEHOLDER}
        placeholderTextColor={theme.colors.faint}
        selectionColor={theme.colors.primary}
        maxLength={ANIME_STUDIO_IDEA_MAX_CHARS}
        maxFontSizeMultiplier={appTheme.typeScale.control}
        multiline
        textAlignVertical="top"
        editable={!locked}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          minHeight: IDEA_MIN_HEIGHT,
          color: locked ? theme.colors.muted : theme.colors.text,
          ...fieldTypeStyle('body', true),
          paddingHorizontal: appTheme.spacing.card,
          paddingTop: appTheme.spacing.card,
          paddingBottom: appTheme.spacing.gap,
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: appTheme.spacing.compact,
          padding: appTheme.spacing.gap,
          paddingTop: 0,
        }}
      >
        {frames.start ? (
          <View style={{ flexDirection: 'row', gap: appTheme.spacing.compact }}>
            <Frame slot="start" uri={frames.start.uri} locked={locked} onRemove={onRemoveFrame} />
            {frames.end ? (
              <Frame slot="end" uri={frames.end.uri} locked={locked} onRemove={onRemoveFrame} />
            ) : (
              <EndFramePlace locked={locked} onPress={() => onAddFrame('end')} />
            )}
          </View>
        ) : (
          <SecondaryButton label="Start frame" accessibilityLabel="Add a start frame" icon={ImagePlus} disabled={locked} onPress={() => onAddFrame('start')} />
        )}
        <NativeMenu
          model={menu}
          trigger="button"
          disabled={locked}
          accessibilityLabel={settingsSpoken}
          accessibilityHint="Chooses the length and quality"
          renderButton={(open) => (
            <SecondaryButton
              label={animeStudioSettingsLabel(settings)}
              trailingIcon={ChevronDown}
              accessibilityLabel={settingsSpoken}
              accessibilityHint="Chooses the length and quality"
              disabled={locked}
              onPress={open}
            />
          )}
          onFallbackPress={() => showActionSheet(actionSheetFromMenu('Length and quality', menu))}
        />
      </View>
    </View>
  );
}

/** Where the end frame goes, beside the start frame: the size of its picture, so picking one moves nothing. */
function EndFramePlace({ locked, onPress }: { locked: boolean; onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add an end frame"
      accessibilityHint="The clip finishes on this picture"
      accessibilityState={{ disabled: locked }}
      disabled={locked}
      onPress={onPress}
      style={({ pressed }) => ({
        ...FRAME_SIZE,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: theme.colors.borderStrong,
        borderRadius: appTheme.radii.sm,
        borderCurve: 'continuous',
        opacity: locked ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <Plus color={theme.colors.muted} size={appTheme.icon.xs} />
      <AppText variant="caption" color="muted" numberOfLines={1} maxFontSizeMultiplier={appTheme.typeScale.title}>End</AppText>
    </Pressable>
  );
}

/** A picked frame, in the place of the button that picked it. */
function Frame({ slot, uri, locked, onRemove }: { slot: FrameSlot; uri: string; locked: boolean; onRemove: (slot: FrameSlot) => void }) {
  return (
    <View
      style={{
        ...FRAME_SIZE,
        borderRadius: appTheme.radii.sm,
        borderCurve: 'continuous',
        overflow: 'hidden',
        opacity: locked ? appTheme.opacity.disabled : 1,
      }}
    >
      <Image source={{ uri }} contentFit="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={slot === 'start' ? 'Remove the start frame' : 'Remove the end frame'}
        accessibilityState={{ disabled: locked }}
        disabled={locked}
        onPress={() => onRemove(slot)}
        style={{ position: 'absolute', top: 0, right: 0, width: MIN_HIT_TARGET_PT, height: MIN_HIT_TARGET_PT, alignItems: 'flex-end', padding: appTheme.spacing.unit }}
      >
        <View style={{ borderRadius: appTheme.radii.pill, padding: appTheme.spacing.unit, backgroundColor: mediaColors.mediaChip }}>
          <X color={mediaColors.onMedia} size={appTheme.icon.xs} />
        </View>
      </Pressable>
    </View>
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
        <Pill label={animeStudioSettingsLabel(run.settings)} />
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
