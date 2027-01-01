import { X } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { AppText } from '@/components/ui';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

/**
 * The offer to take back the last change to a composer's list. It sits directly above the
 * composer's footer rather than in the scroll, because Undo and redo asks that people can see the
 * result of the reversal: an offer that scrolls out of reach with the form is an offer nobody takes.
 */
export function UndoBar({ said, undoLabel, columnInset, onUndo, onDismiss }: {
  /** What was done: "Removed Shot 3". */
  said: string;
  /** What Undo does, for a screen reader: it names its result. */
  undoLabel: string;
  /** What centres the offer in the readable column (`useReadableColumn`); 0 on a phone. */
  columnInset: number;
  onUndo: () => void;
  onDismiss: () => void;
}) {
  const theme = useAppTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      testID="undo-bar"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: appTheme.spacing.gap,
        marginHorizontal: appTheme.spacing.screen + columnInset,
        marginBottom: appTheme.spacing.compact,
        paddingLeft: appTheme.spacing.card,
        paddingRight: appTheme.spacing.compact,
        paddingVertical: appTheme.spacing.compact,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.panelSoft,
      }}
    >
      <AppText variant="label" color="text" style={{ flex: 1, minWidth: 0 }} numberOfLines={1}>{said}</AppText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={undoLabel}
        onPress={onUndo}
        style={({ pressed }) => ({
          minHeight: appTheme.touch.compact,
          minWidth: 72,
          paddingHorizontal: appTheme.spacing.gap,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: appTheme.radii.pill,
          backgroundColor: pressed ? theme.colors.surfaceStrong : 'transparent',
        })}
      >
        <AppText variant="button" color="primary">Undo</AppText>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss undo"
        onPress={onDismiss}
        style={({ pressed }) => ({
          width: appTheme.touch.compact,
          height: appTheme.touch.compact,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: pressed ? appTheme.opacity.pressed : 1,
        })}
      >
        <X size={appTheme.icon.sm} color={theme.colors.muted} />
      </Pressable>
    </View>
  );
}
