import { Check, ChevronDown, ChevronUp } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AppText } from '@/components/ui';
import { formatCreditCost } from '@/lib/generation-action-label';
import type { ModelCatalogSummary } from '@/lib/model-catalog/protocol';
import { modelRowAccessibilityLabel, type ModelListPrice, type ModelListPrices } from '@/lib/model-list-prices';
import { olderVersionsLabel, type ModelListSection } from '@/lib/model-list-sections/model-list-sections';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

const ROW_MIN_HEIGHT = 54;
/** The room a price and its settings take ("333 credits" over "1080P · 10s"), kept from the first frame so a price landing moves nothing. */
const PRICE_WIDTH = 80;
const TICK_GAP = appTheme.spacing.unit;

/**
 * The model picker's list (owner, 2026-12-25): the models under the parts the catalog gives them, the
 * older versions behind a fold, and on each row the price of a run on that model with the settings it
 * is for. Rows keep the catalog's order whatever the prices do.
 */
export function ModelList({ sections, selectedId, pendingId, prices, olderOpen, onToggleOlder, onOlderLayout, onPick }: {
  sections: ModelListSection<ModelCatalogSummary>[];
  /** The model in use. */
  selectedId: string;
  /** A model whose details are loading before the pick lands: its row turns, and no other takes a press. */
  pendingId: string | null;
  /** Null while no run can be priced: the rows then say nothing of one, and keep no room for it. */
  prices: ModelListPrices | null;
  olderOpen: boolean;
  onToggleOlder: () => void;
  /** Where the older versions begin, told each time they are laid out: folded, opened, or moved. */
  onOlderLayout: (top: number) => void;
  onPick: (modelId: string) => void;
}) {
  const { fontScale } = useWindowDimensions();
  // What the rows' text is drawn at, which the room kept for a price grows with.
  const textScale = Math.min(fontScale, appTheme.typeScale.control);

  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      {sections.map((section) => (
        <View key={section.part} onLayout={section.part === 'older' ? (event) => onOlderLayout(event.nativeEvent.layout.y) : undefined}>
          {section.part === 'older'
            ? <OlderVersionsFold count={section.models.length} open={olderOpen} onPress={onToggleOlder} />
            : section.title ? <AppText variant="caption" color="muted" accessibilityRole="header" selectable={false} style={{ fontWeight: '400', paddingTop: appTheme.spacing.unit, paddingBottom: 2 }}>{section.title}</AppText> : null}
          {section.part === 'older' && !olderOpen ? null : section.models.map((model) => (
            <ModelRow
              key={model.id}
              model={model}
              selected={model.id === selectedId}
              pending={model.id === pendingId}
              disabled={pendingId !== null}
              price={prices && (prices[model.id] ?? { status: 'pending' })}
              textScale={textScale}
              onPick={onPick}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function OlderVersionsFold({ count, open, onPress }: { count: number; open: boolean; onPress: () => void }) {
  const theme = useAppTheme();
  const label = olderVersionsLabel(count);
  // Two glyphs, not one turned: a transform on an icon turns it about its corner on Android, out of sight.
  const Chevron = open ? ChevronUp : ChevronDown;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: ROW_MIN_HEIGHT, paddingVertical: appTheme.spacing.compact, flexDirection: 'row', alignItems: 'center', gap: appTheme.spacing.gap, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.border, opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <AppText variant="button" selectable={false} style={{ flex: 1, fontWeight: '600' }}>{label}</AppText>
      <Chevron size={appTheme.icon.default} color={theme.colors.muted} />
    </Pressable>
  );
}

function ModelRow({ model, selected, pending, disabled, price, textScale, onPick }: {
  model: ModelCatalogSummary;
  selected: boolean;
  pending: boolean;
  disabled: boolean;
  price: ModelListPrice | null;
  textScale: number;
  onPick: (modelId: string) => void;
}) {
  const theme = useAppTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={modelRowAccessibilityLabel(model, price)}
      accessibilityState={{ selected, busy: pending, disabled }}
      disabled={disabled}
      onPress={() => onPick(model.id)}
      style={({ pressed }) => ({ minHeight: ROW_MIN_HEIGHT, paddingVertical: appTheme.spacing.compact, flexDirection: 'row', alignItems: 'center', gap: appTheme.spacing.gap, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.colors.border, opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        {/* Short of room, the word drops under the name, and a name takes a second line: neither is cut. */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: appTheme.spacing.compact }}>
          <AppText variant="button" selectable={false} style={{ flexShrink: 1, fontWeight: '600' }}>{model.displayName}</AppText>
          {model.badge ? <AppText variant="caption" color="image" selectable={false} style={{ fontWeight: '400' }}>{model.badge}</AppText> : null}
        </View>
        {model.description ? <AppText variant="caption" color="muted" selectable={false} style={{ fontWeight: '400' }}>{model.description}</AppText> : null}
      </View>
      <ModelRowPrice selected={selected} pending={pending} price={price} textScale={textScale} />
    </Pressable>
  );
}

function ModelRowPrice({ selected, pending, price, textScale }: { selected: boolean; pending: boolean; price: ModelListPrice | null; textScale: number }) {
  const theme = useAppTheme();
  const awaited = price?.status === 'pending' && !pending;

  return (
    <View style={{ alignItems: 'flex-end', minWidth: price ? PRICE_WIDTH * textScale + (selected ? appTheme.icon.sm + TICK_GAP : 0) : undefined }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: TICK_GAP }}>
        {pending
          ? <ActivityIndicator testID="model-picker-row-loading" color={theme.colors.image} size="small" />
          : selected ? <Check size={appTheme.icon.sm} color={theme.colors.image} /> : null}
        {price?.status === 'ready' ? <AppText variant="label" selectable={false} style={{ fontWeight: '600' }}>{formatCreditCost(price.cost)}</AppText> : null}
        {awaited ? <PriceBone width={56} height={10} lineHeight={appTheme.type.label.lineHeight * textScale} color={theme.colors.boneStrong} /> : null}
      </View>
      {price?.status === 'ready' ? <AppText variant="caption" color="faint" selectable={false} style={{ fontWeight: '400' }}>{price.settings}</AppText> : null}
      {awaited ? <PriceBone width={44} height={8} lineHeight={appTheme.type.caption.lineHeight * textScale} color={theme.colors.bone} /> : null}
    </View>
  );
}

/**
 * One line of a price not in yet, in that line's own height. A still view rather than a `SkeletonBone`:
 * there are two to a row, and their pulse would run on the main thread beside the sheet's slide.
 */
function PriceBone({ width, height, lineHeight, color }: { width: number; height: number; lineHeight: number; color: string }) {
  return (
    <View testID="model-row-price-pending" style={{ height: lineHeight, justifyContent: 'center' }}>
      <View style={{ width, height, borderRadius: appTheme.radii.pill, backgroundColor: color }} />
    </View>
  );
}
