import { router } from 'expo-router';
import { ArrowRight, ChevronDown, Clapperboard, RefreshCw, Sparkles, X } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Platform, Pressable, TextInput, View } from 'react-native';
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
import { showActionSheet } from '@/lib/action-sheet';
import { withAiDataConsent } from '@/lib/ai-data-consent';
import {
  animeStudioSettingsLabel,
  animeStudioSettingsSpoken,
  buildAnimeStudioSettingsMenu,
} from '@/lib/anime-studio-settings-menu';
import {
  ANIME_STUDIO_IDEA_MAX_CHARS,
  isAnimeStudioRunActive,
  studioFailureText,
  studioSceneShape,
  type AnimeStudioRunView,
} from '@/lib/anime-studio-policy/anime-studio-policy';
import { withCreditCost } from '@/lib/generation-action-label';
import { MIN_HIT_TARGET_PT } from '@/lib/hit-target';
import { actionSheetFromMenu } from '@/lib/native-menu';
import { formatCreditAmount } from '@/lib/pricing';
import { appTheme, fieldTypeStyle, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useScreenSidePadding } from '@/lib/use-content-frame';
import { useReadableColumn } from '@/lib/use-readable-column';
import type { StudioRun } from '@/lib/use-studio-run';

const ONE_PRICE_WORDS = 'One price. If a try is refused, we film it again free.';
/** Room for three lines before the box grows with the words. */
const WORDS_MIN_HEIGHT = 96;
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
  // Under the button: why it is not Make it, else what the price covers, which gives way to an error.
  const line = signedIn && quoteError
    ? quoteError
    : short && price !== null && credits !== null
      ? `This scene costs ${formatCreditAmount(price)} credits, and your balance is ${formatCreditAmount(credits)}.`
      : start.phase === 'error' ? null : ONE_PRICE_WORDS;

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
        maxLength={ANIME_STUDIO_IDEA_MAX_CHARS}
        maxFontSizeMultiplier={appTheme.typeScale.control}
        multiline
        textAlignVertical="top"
        editable={!locked}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
          minHeight: WORDS_MIN_HEIGHT,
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
          {/* Until its writer has titled it, a scene goes by what was typed, or by its template's name. */}
          <AppText variant="cardTitle" heading numberOfLines={2}>{run.title ?? (run.idea || name)}</AppText>
          <AppText variant="bodySm" color="muted" accessibilityLiveRegion="polite">{run.stageLabel}</AppText>
        </View>
        <Pill label={animeStudioSettingsLabel(run.settings)} />
      </View>
      {run.video?.url ? (
        <MediaPreview url={run.video.url} kind="video" height={sceneHeight} />
      ) : run.frame?.url ? (
        // A tall frame cut to fill the card would lose its head and feet: it is drawn whole, as its clip is.
        <MediaPreview url={run.frame.url} kind="image" height={sceneHeight} nativeControls={false} letterbox={tall} />
      ) : null}
      {run.changeNote ? <StatusBlock tone="info" title={run.changeNote} /> : null}
      {run.status === 'succeeded' ? (
        <SecondaryButton label="Open Studio" trailingIcon={ArrowRight} onPress={() => router.push('/(tabs)/studio')} />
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
