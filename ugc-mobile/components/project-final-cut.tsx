import { Clapperboard, RotateCcw, Trash2, Undo2 } from 'lucide-react-native';
import { ActivityIndicator, Pressable, View } from 'react-native';

import { CompactFieldLabel, FieldErrorText } from '@/components/composer-fields';
import { MediaPreview } from '@/components/media-preview';
import { AppText, IconButton, SecondaryButton } from '@/components/ui';
import { clipLengthLabel, PROJECT_WORDS } from '@/lib/post-project-policy/post-project-policy';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { FinalCut, FinalCutHandle } from '@/lib/use-final-cut';

/**
 * The final cut in the app's project editor (owner, 2026-12-23): a place to choose the finished
 * edit, then the edit itself, playing, with how its upload stands and the ways to change it.
 */
export function ProjectFinalCut({ finalCut, disabled, width }: {
  finalCut: FinalCutHandle;
  disabled: boolean;
  /** The column it is drawn in. */
  width: number;
}) {
  const theme = useAppTheme();
  const { cut, saved, isPicking, refusal } = finalCut;
  // A file chosen here in place of the project's own: taking it off goes back to that one.
  const replaces = saved !== null && cut !== null && cut.status !== 'kept';
  return (
    <View testID="project-final-cut" style={{ gap: 8 }}>
      <CompactFieldLabel label={PROJECT_WORDS.finalCut} optional />
      {cut ? (
        <View
          style={{
            overflow: 'hidden',
            borderRadius: appTheme.radii.lg,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: theme.colors.borderSubtle,
            backgroundColor: theme.colors.surface,
          }}
        >
          <MediaPreview
            key={cut.view.url}
            url={cut.view.url}
            kind={cut.view.mediaKind}
            height={Math.round((width - 2) * (9 / 16))}
            radius={0}
            letterbox
            poster={cut.view.posterUrl ? { url: cut.view.posterUrl } : null}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 14, paddingRight: 4, paddingVertical: 6 }}>
            {cut.status === 'uploading' ? (
              // Along the row's top edge and out of its flow: nothing moves as it comes and goes.
              <View
                accessible
                accessibilityRole="progressbar"
                accessibilityLabel="Uploading the final cut"
                accessibilityValue={{ min: 0, max: 100, now: cut.percent }}
                style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 3, backgroundColor: theme.colors.surfaceInset }}
              >
                <View style={{ height: 3, width: `${cut.percent}%`, backgroundColor: theme.colors.primary }} />
              </View>
            ) : null}
            <View style={{ flex: 1, minWidth: 0 }}>
              {/* Not the file's name, which a phone gives as "304.mp4" or "IMG_0003". */}
              <AppText variant="label" numberOfLines={1}>{PROJECT_WORDS.finalCut}</AppText>
              {standing(cut) ? (
                <AppText variant="caption" color="muted" style={{ fontVariant: ['tabular-nums'] }}>{standing(cut)}</AppText>
              ) : null}
            </View>
            {cut.status === 'failed' ? (
              <IconButton icon={RotateCcw} label="Upload the final cut again" variant="plain" disabled={disabled} onPress={finalCut.retry} />
            ) : null}
            <SecondaryButton
              label={PROJECT_WORDS.replaceFinalCut}
              accessibilityLabel="Replace the final cut"
              loading={isPicking}
              loadingLabel={PROJECT_WORDS.replaceFinalCut}
              disabled={disabled}
              onPress={finalCut.pick}
            />
            <IconButton
              icon={replaces ? Undo2 : Trash2}
              label={replaces ? PROJECT_WORDS.backToFinalCut : PROJECT_WORDS.removeFinalCut}
              variant="plain"
              disabled={disabled}
              onPress={finalCut.remove}
            />
          </View>
          {cut.status === 'failed' ? (
            <View style={{ paddingHorizontal: 14, paddingBottom: 12 }}><FieldErrorText message={cut.message} /></View>
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={PROJECT_WORDS.addFinalCut}
          accessibilityHint={`${PROJECT_WORDS.finalCutHint} ${PROJECT_WORDS.finalCutFiles}.`}
          accessibilityState={{ disabled: disabled || isPicking, busy: isPicking }}
          disabled={disabled || isPicking}
          onPress={finalCut.pick}
          style={({ pressed }) => ({
            alignItems: 'center',
            gap: 4,
            borderRadius: appTheme.radii.lg,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderStyle: 'dashed',
            borderColor: theme.colors.border,
            backgroundColor: pressed ? theme.colors.surfaceStrong : theme.colors.surface,
            padding: appTheme.spacing.panel,
          })}
        >
          <View style={{ height: appTheme.icon.feature, justifyContent: 'center' }}>
            {isPicking
              ? <ActivityIndicator color={theme.colors.muted} />
              : <Clapperboard size={appTheme.icon.feature} color={theme.colors.muted} />}
          </View>
          {/* As wide as the box: in one its own width, Android wrapped the last word out of sight. */}
          <AppText variant="label" style={{ marginTop: 6, alignSelf: 'stretch', textAlign: 'center' }}>{PROJECT_WORDS.addFinalCut}</AppText>
          <AppText variant="caption" color="muted" style={{ textAlign: 'center' }}>{PROJECT_WORDS.finalCutHint}</AppText>
          <AppText variant="caption" color="faint" style={{ textAlign: 'center' }}>{PROJECT_WORDS.finalCutFiles}</AppText>
        </Pressable>
      )}
      {saved && !cut ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <AppText accessibilityLiveRegion="polite" variant="bodySm" color="muted">{PROJECT_WORDS.finalCutRemoved}</AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={PROJECT_WORDS.undoRemoveFinalCut}
            disabled={disabled}
            onPress={finalCut.restore}
            style={({ pressed }) => ({ minHeight: appTheme.touch.compact, justifyContent: 'center', paddingHorizontal: 10, opacity: pressed ? appTheme.opacity.pressed : 1 })}
          >
            <AppText variant="button" color="primary">{PROJECT_WORDS.undo}</AppText>
          </Pressable>
        </View>
      ) : null}
      <FieldErrorText message={refusal ?? undefined} />
    </View>
  );
}

function standing(cut: FinalCut): string {
  const length = cut.view.mediaKind === 'video' ? clipLengthLabel(cut.view.durationSeconds) : '';
  const state = cut.status === 'uploading' ? `Uploading ${cut.percent}%` : cut.status === 'staged' ? 'Ready' : '';
  return [length, state].filter(Boolean).join(' · ');
}
