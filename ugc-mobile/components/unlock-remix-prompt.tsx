import { Lock } from 'lucide-react-native';
import { Modal, Text, View } from 'react-native';

import { ResourceKindRow } from '@/components/resource-kind-row';
import { IconButton, PrimaryButton, SecondaryButton } from '@/components/ui';
import { SheetBackdrop, SheetGrabber, SheetPanel, useSheetDismissDrag } from '@/components/sheet-chrome';
import { useAuth } from '@/lib/auth';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useReducedMotion } from '@/lib/motion';
import { CloseGlyph } from '@/lib/platform-glyphs';
import { PLATFORM_REMIX_WORDS } from '@/lib/platform-remix/platform-remix';
import { hexWithAlpha } from '@/lib/eased-fade';
import { accentColor, appTheme, type ToolAccent } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useBundleUnlock } from '@/lib/use-bundle-unlock';

export function UnlockRemixPrompt({
  bottomInset,
  item,
  onClose,
  onUnlocked,
  authReturnTo,
  priceNow = null,
  visible,
}: {
  authReturnTo?: string;
  bottomInset: number;
  item: ImmersivePreviewItem | null;
  onClose: () => void;
  onUnlocked: (item: ImmersivePreviewItem) => void | Promise<void>;
  /** The recipe's price where the press that opened this has just read it: the item's own can be behind. */
  priceNow?: number | null;
  visible: boolean;
}) {
  const theme = useAppTheme();
  const { user } = useAuth();
  const reducedMotion = useReducedMotion();
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible });
  const unlock = item?.details?.unlock ?? null;
  // The feed's price for this bundle, when the item carries the bundle it names.
  const resource = item?.resource && unlock && item.resource.resourceId === unlock.resourceId ? item.resource : null;
  const bundleUnlock = useBundleUnlock({
    authReturnTo,
    // This sheet is an RN Modal, which would hide the action sheet the other
    // hosts ask with; the dialog draws above it.
    confirmWith: 'dialog',
    onLeave: onClose,
    onUnlocked: async () => {
      if (!item) return;
      onClose();
      await onUnlocked(item);
    },
    target: unlock
      ? {
        postId: unlock.postId,
        resourceId: unlock.resourceId,
        accessMode: unlock.accessMode,
        priceUsdCents: priceNow ?? (typeof resource?.priceUsdCents === 'number' ? resource.priceUsdCents : null),
        priceLabel: unlock.priceLabel,
      }
      : null,
  });
  const accent: ToolAccent = unlock?.accessMode === 'free' ? 'workflow' : 'commerce';
  const accentValue = accentColor(accent, theme.colors);
  const resourceKinds = unlock?.resourceKinds ?? [];
  // On media made elsewhere the recipe holds a link out, not a remix here: said before it is paid for.
  const remixesElsewhere = Boolean(item?.platformRemix);
  // The price the hook holds: the feed's, or the one the server answered with
  // when the creator repriced since the feed was read (S3).
  const priceLabel = bundleUnlock.priceLabel ?? unlock?.priceLabel ?? null;
  // A paid unlock spends credits once confirmed, so the button says how many.
  const ctaLabel = !user
    ? 'Sign in to unlock'
    : unlock?.accessMode === 'paid'
      ? priceLabel ? `Unlock for ${priceLabel}` : 'Unlock with credits'
      : 'Get free recipe';

  if (!item || !unlock) {
    return null;
  }

  return (
    <Modal
      accessibilityViewIsModal
      animationType={reducedMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
      statusBarTranslucent
      transparent
      visible={visible}
    >
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <SheetBackdrop drag={drag} color={hexWithAlpha(theme.dim.color, 0.62 * theme.dim.scale)} label="Close unlock prompt" onPress={onClose} />
        <SheetPanel
          {...drag.contentPanHandlers}
          style={[
            {
              borderTopLeftRadius: appTheme.radii.xl,
              borderTopRightRadius: appTheme.radii.xl,
              borderCurve: 'continuous',
              borderWidth: 1,
              borderBottomWidth: 0,
              borderColor: `${accentValue}55`,
              backgroundColor: theme.colors.app,
              paddingHorizontal: 22,
              paddingBottom: bottomInset + 24,
              gap: appTheme.spacing.gap,
            },
            drag.dragStyle,
          ]}
        >
          <SheetGrabber drag={drag} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
            <View style={{ flex: 1, gap: 5 }}>
              <Text style={{ color: theme.colors.faint, ...appTheme.type.label, textTransform: 'uppercase' }}>
                {remixesElsewhere ? PLATFORM_REMIX_WORDS.link : 'Remix locked'}
              </Text>
              <Text style={{ color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>
                Unlock the recipe to remix
              </Text>
              {remixesElsewhere ? (
                <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}>
                  {`${PLATFORM_REMIX_WORDS.withRecipeHint}.`}
                </Text>
              ) : null}
            </View>
            <IconButton icon={CloseGlyph} label="Close unlock prompt" onPress={onClose} />
          </View>

          <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', backgroundColor: theme.colors.surfaceStrong, padding: appTheme.spacing.card, gap: appTheme.spacing.gap }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
              <View style={{ width: 40, height: 40, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: `${accentValue}22` }}>
                <Lock size={20} color={accentValue} />
              </View>
              <View style={{ flex: 1, gap: 5 }}>
                <Text style={{ color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '800' }}>
                  {unlock.title || item.title}
                </Text>
                <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm }}>
                  {unlock.previewText || (remixesElsewhere
                    ? 'The prompt, files and notes behind this result.'
                    : 'Unlock the recipe behind this post, then remix it in the editor.')}
                </Text>
              </View>
              {priceLabel ? (
                <View style={{ borderRadius: appTheme.radii.pill, backgroundColor: `${accentValue}24`, paddingHorizontal: 10, paddingVertical: 6 }}>
                  <Text style={{ color: accentValue, ...appTheme.type.caption, fontWeight: '800' }}>{priceLabel}</Text>
                </View>
              ) : null}
            </View>
            <ResourceKindRow kinds={resourceKinds} on="surfaceStrong" />
          </View>

          {bundleUnlock.shortfallMessage ? (
            <Text style={{ color: theme.semantic.warning.foreground, ...appTheme.type.caption, fontWeight: '800' }}>
              {bundleUnlock.shortfallMessage}
            </Text>
          ) : null}
          {bundleUnlock.error ? <Text selectable style={{ color: theme.colors.danger, ...appTheme.type.caption, fontWeight: '800' }}>{bundleUnlock.error}</Text> : null}

          <PrimaryButton
            label={ctaLabel}
            loadingLabel="Unlocking…"
            icon={Lock}
            disabled={bundleUnlock.shortfall > 0}
            loading={bundleUnlock.isPending}
            onPress={bundleUnlock.request}
          />
          {bundleUnlock.offersCredits ? (
            <SecondaryButton label="Get credits" onPress={bundleUnlock.goToCredits} />
          ) : null}
        </SheetPanel>
      </View>
    </Modal>
  );
}
