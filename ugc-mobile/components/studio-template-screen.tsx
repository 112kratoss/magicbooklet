import { router } from 'expo-router';
import { ArrowRight, ChevronDown, Clapperboard, RefreshCw, Sparkles, Square, SquareCheck, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, TextInput, View } from 'react-native';
import { Image } from 'expo-image';

import { KeyboardAvoidingArea, KeyboardInsetScrollView } from '@/components/keyboard-aware';
import { MediaPreview } from '@/components/media-preview';
import { NativeMenu } from '@/components/native-menu';
import { StudioRunSteps } from '@/components/studio-run-steps';
import {
  AppText,
  Card,
  Pill,
  PrimaryButton,
  SecondaryButton,
  StatusBlock,
} from '@/components/ui';
import { showActionSheet } from '@/lib/action-sheet';
import { withAiDataConsent } from '@/lib/ai-data-consent';
import {
  animeStudioSettingsLabel,
  animeStudioSettingsSpoken,
  buildAnimeStudioSettingsMenu,
} from '@/lib/anime-studio-settings-menu';
import {
  EDIT_IF_REFUSED_LABEL,
  animeStudioIdeaCount,
  isAnimeStudioRunActive,
  studioFailureText,
  studioRunClock,
  studioSceneShape,
  type AnimeStudioClip,
  type AnimeStudioRunView,
} from '@/lib/anime-studio-policy/anime-studio-policy';
import { withCreditCost } from '@/lib/generation-action-label';
import { haptic } from '@/lib/haptics';
import { MIN_HIT_TARGET_PT } from '@/lib/hit-target';
import { actionSheetFromMenu } from '@/lib/native-menu';
import { formatCreditAmount } from '@/lib/pricing';
import { SEEDANCE_PREVIEW_RESOLUTION, SEEDANCE_PREVIEW_WORDS, seedancePreviewFinishState } from '@/lib/seedance-preview/seedance-preview';
import { appTheme, fieldTypeStyle, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { usePreviewFinish } from '@/lib/use-preview-finish';
import { useScreenSidePadding } from '@/lib/use-content-frame';
import { useReadableColumn } from '@/lib/use-readable-column';
import type { StudioRun } from '@/lib/use-studio-run';

/** Room for three lines before the box grows with the words. */
const WORDS_MIN_HEIGHT = 96;
/** Where a pasted brief stops growing the box and scrolls inside it, so Make it stays in reach. */
const WORDS_MAX_HEIGHT = 260;
/**
 * A picture in the box: as tall as the button it takes the place of, so the box keeps its height, and
 * narrow enough for two and the settings chip to share a line on a phone 360 points wide.
 */
export const STUDIO_PICTURE_SIZE = { width: 64, height: appTheme.touch.default } as const;

/**
 * The screen every template of Anime Studio's engine is made on: one box, one button and one line
 * under it (owner, 2026-12-22: "can we make this layout simpler"). The header names the template, the
 * box (`children`, a `StudioBox`) holds everything a scene is made from, the button is whatever can
 * be done next, and the line under it says why. While a scene is being made, nothing in the box could
 * be used, so the scene's card stands in its place. The web's page is
 * `src/components/templates/StudioTemplatePage.tsx`.
 */
export function StudioTemplateScreen({ name, tagline, returnTo, studio, children }: {
  name: string;
  tagline: string;
  /** The screen's own route, which signing in comes back to. */
  returnTo: string;
  studio: StudioRun;
  children: ReactNode;
}) {
  const theme = useAppTheme();
  const column = useReadableColumn();
  const sidePadding = useScreenSidePadding(appTheme.spacing.screen + column.inset);
  const { signedIn, credits, price, quoteError, start, pending, short, run } = studio;
  // Under the button: why it is not Make it.
  const line = signedIn && quoteError
    ? quoteError
    : short && price !== null && credits !== null
      ? `This scene costs ${formatCreditAmount(price)} credits, and your balance is ${formatCreditAmount(credits)}.`
      : null;

  return (
    <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
    <KeyboardInsetScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      style={{ flex: 1, backgroundColor: theme.colors.background }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: appTheme.spacing.screen, ...sidePadding, gap: appTheme.spacing.section, paddingBottom: 48 }}
    >
      {run ? <RunCard run={run} name={name} onResume={studio.resume} resuming={studio.resuming} resumeError={studio.resumeError} /> : null}

      {studio.showsBox ? (
        <View style={{ gap: appTheme.spacing.card }}>
          <AppText variant="body" color="muted">{tagline}</AppText>
          {children}
          <EditIfRefusedBox checked={studio.editIfRefused} onChange={studio.setEditIfRefused} disabled={studio.locked} />
          {!signedIn ? (
            <PrimaryButton
              label="Sign in to make it"
              trailingIcon={ArrowRight}
              onPress={() => router.push({ pathname: '/auth', params: { returnTo } } as never)}
            />
          ) : quoteError ? (
            <PrimaryButton label="Get the price again" icon={RefreshCw} onPress={studio.askPriceAgain} />
          ) : short ? (
            <PrimaryButton label="Get credits" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/pricing')} />
          ) : (
            <PrimaryButton
              label={withCreditCost(pending ? 'Try again' : 'Make it', price)}
              loadingLabel={start.phase === 'uploading' ? 'Uploading…' : 'Starting…'}
              loading={start.phase === 'uploading' || start.phase === 'starting'}
              disabled={!studio.canMake}
              icon={Sparkles}
              onPress={() => void withAiDataConsent(() => void studio.make())}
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

/** What becomes of a refused scene, the person's to say: edited and sent again, or left as they made it. */
function EditIfRefusedBox({ checked, onChange, disabled }: { checked: boolean; onChange: (checked: boolean) => void; disabled: boolean }) {
  const theme = useAppTheme();
  const Box = checked ? SquareCheck : Square;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={EDIT_IF_REFUSED_LABEL}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => {
        haptic.select();
        onChange(!checked);
      }}
      style={({ pressed }) => ({
        minHeight: MIN_HIT_TARGET_PT,
        flexDirection: 'row',
        alignItems: 'center',
        gap: appTheme.spacing.gap,
        opacity: disabled ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <Box color={checked ? theme.colors.primary : theme.colors.textSecondary} size={appTheme.icon.default} />
      <AppText selectable={false} variant="bodySm" style={{ flex: 1 }}>{EDIT_IF_REFUSED_LABEL}</AppText>
    </Pressable>
  );
}

/**
 * Everything a scene is made from, in one box: the words, and under them the template's own pictures
 * (`children`) and a chip with the length and quality, which opens their menu
 * (`lib/anime-studio-settings-menu.ts`).
 */
export function StudioBox({ label, placeholder, words, onChangeWords, studio, children }: {
  /** What a screen reader calls the field. */
  label: string;
  placeholder: string;
  words: string;
  onChangeWords: (words: string) => void;
  studio: Pick<StudioRun, 'settings' | 'changeSettings' | 'locked'>;
  children: ReactNode;
}) {
  const theme = useAppTheme();
  const [focused, setFocused] = useState(false);
  const { settings, changeSettings, locked } = studio;
  const menu = buildAnimeStudioSettingsMenu(settings, changeSettings);
  const settingsSpoken = `Length and quality, ${animeStudioSettingsSpoken(settings)}`;
  // No `maxLength` on the field: the phone would cut a pasted brief at it and say nothing.
  const count = animeStudioIdeaCount(words);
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
        accessibilityLabel={label}
        accessibilityState={{ disabled: locked }}
        value={words}
        onChangeText={onChangeWords}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.faint}
        selectionColor={theme.colors.primary}
        maxFontSizeMultiplier={appTheme.typeScale.control}
        multiline
        textAlignVertical="top"
        editable={!locked}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          minHeight: WORDS_MIN_HEIGHT,
          maxHeight: WORDS_MAX_HEIGHT,
          color: locked ? theme.colors.muted : theme.colors.text,
          ...fieldTypeStyle('body', true),
          paddingHorizontal: appTheme.spacing.card,
          paddingTop: appTheme.spacing.card,
          paddingBottom: appTheme.spacing.gap,
        }}
      />
      {count ? (
        <AppText
          variant="caption"
          color={count.tooLong ? 'danger' : 'muted'}
          accessibilityLiveRegion={count.tooLong ? 'polite' : 'none'}
          style={{ paddingHorizontal: appTheme.spacing.card, paddingTop: 6, paddingBottom: appTheme.spacing.gap }}
        >
          {count.label}
        </AppText>
      ) : null}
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
        {children}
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

/** A picked picture, in the place of the button that picked it. */
export function StudioPicture({ uri, removeLabel, locked, onRemove }: { uri: string; removeLabel: string; locked: boolean; onRemove: () => void }) {
  return (
    <View
      style={{
        ...STUDIO_PICTURE_SIZE,
        borderRadius: appTheme.radii.sm,
        borderCurve: 'continuous',
        overflow: 'hidden',
        opacity: locked ? appTheme.opacity.disabled : 1,
      }}
    >
      <Image source={{ uri }} contentFit="cover" style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={removeLabel}
        accessibilityState={{ disabled: locked }}
        disabled={locked}
        onPress={onRemove}
        style={{ position: 'absolute', top: 0, right: 0, width: MIN_HIT_TARGET_PT, height: MIN_HIT_TARGET_PT, alignItems: 'flex-end', padding: appTheme.spacing.unit }}
      >
        <View style={{ borderRadius: appTheme.radii.pill, padding: appTheme.spacing.unit, backgroundColor: mediaColors.mediaChip }}>
          <X color={mediaColors.onMedia} size={appTheme.icon.xs} />
        </View>
      </Pressable>
    </View>
  );
}

/** A 480p clip's way to 1080p: the same clip, at the price the sheet names, as a creation of its own. */
function MakeFinal({ generationId, preview }: { generationId: string; preview: NonNullable<AnimeStudioClip['preview']> }) {
  const [now] = useState(() => Date.now());
  const [waiting, setWaiting] = useState(false);
  const offerFinish = usePreviewFinish({ onPending: setWaiting });
  const run = { ...preview, resolution: SEEDANCE_PREVIEW_RESOLUTION, status: 'succeeded' };
  if (seedancePreviewFinishState(run, now) !== 'open') return null;
  return (
    <SecondaryButton
      label={`${SEEDANCE_PREVIEW_WORDS.finishHeading} in 1080p`}
      loadingLabel="One moment…"
      loading={waiting}
      icon={Sparkles}
      onPress={() => void offerFinish(generationId, preview.model)}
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
  return (
    <AppText variant="bodySm" color="muted" accessibilityElementsHidden importantForAccessibility="no" style={{ fontVariant: ['tabular-nums'] }}>
      {studioRunClock(startedAt, now)}
    </AppText>
  );
}

/** How tall a scene is drawn: a wide one as a strip, a tall one high enough to be watched where it is. */
const WIDE_SCENE_HEIGHT = 200;
const TALL_SCENE_HEIGHT = 420;

function RunCard({ run, name, onResume, resuming, resumeError }: {
  run: AnimeStudioRunView;
  name: string;
  onResume: () => void;
  resuming: boolean;
  resumeError: string | null;
}) {
  const theme = useAppTheme();
  const active = isAnimeStudioRunActive(run.status);
  const { tall } = studioSceneShape(run.aspectRatio);
  const sceneHeight = tall ? TALL_SCENE_HEIGHT : WIDE_SCENE_HEIGHT;
  // Its steps show what each of them made. A run from before they did has its frame on the card.
  const { updates } = run;
  const finished = run.status === 'succeeded';
  // Android reads the live region of the latest message; VoiceOver is told each new one here.
  const latest = (finished ? undefined : updates.at(-1)?.text) ?? run.stageLabel;
  const announcedRef = useRef(latest);
  useEffect(() => {
    if (Platform.OS !== 'ios' || announcedRef.current === latest) return;
    announcedRef.current = latest;
    AccessibilityInfo.announceForAccessibility(latest);
  }, [latest]);
  return (
    <Card padding="md" style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {active ? <ActivityIndicator color={theme.colors.primary} accessibilityLabel={run.stageLabel} /> : <Clapperboard color={theme.colors.textSecondary} size={appTheme.icon.default} />}
        <View style={{ flex: 1, gap: 2 }}>
          {/* Until its writer has titled it, a scene goes by what was typed, or by its template's name. */}
          <AppText variant="cardTitle" heading numberOfLines={2}>{run.title ?? (run.idea || name)}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 6 }}>
            <AppText variant="bodySm" color="muted" accessibilityLiveRegion={updates.length && !finished ? 'none' : 'polite'}>{run.stageLabel}</AppText>
            {active && updates.length ? <RunClock startedAt={run.createdAt} /> : null}
          </View>
        </View>
        <Pill label={animeStudioSettingsLabel(run.settings)} />
      </View>
      {run.video?.url ? (
        <MediaPreview url={run.video.url} kind="video" height={sceneHeight} />
      ) : run.frame?.url && !updates.some(({ media }) => media?.generationId === run.frame?.generationId) ? (
        // A tall frame cut to fill the card would lose its head and feet: it is drawn whole, as its clip is.
        <MediaPreview url={run.frame.url} kind="image" height={sceneHeight} nativeControls={false} letterbox={tall} />
      ) : null}
      <StudioRunSteps key={run.id} run={run} sceneHeight={sceneHeight} tall={tall} />
      {run.changeNote ? <StatusBlock tone="info" title={run.changeNote} /> : null}
      {run.status === 'succeeded' ? (
        <View style={{ gap: 10 }}>
          {run.video?.preview ? <MakeFinal key={run.video.generationId} generationId={run.video.generationId} preview={run.video.preview} /> : null}
          <SecondaryButton label="Open Studio" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/studio')} />
        </View>
      ) : null}
      {run.status === 'failed' ? (
        <StatusBlock tone="danger" {...studioFailureText(run.failureMessage)} />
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
