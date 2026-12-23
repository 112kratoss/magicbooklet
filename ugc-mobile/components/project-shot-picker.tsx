import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ImageIcon, Play } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StableMediaImage } from '@/components/media-preview';
import { Overlay } from '@/components/overlay-host';
import { postTogetherTileLabel, PostTogetherTileMark } from '@/components/post-together';
import { ProfileGridSkeleton } from '@/components/skeleton';
import { SheetBackdrop, SheetGrabber, sheetMotion, SheetPanel, useSheetDismissDrag, useSheetPresentation, type SheetDismissDrag } from '@/components/sheet-chrome';
import { AppText, IconButton, PrimaryButton, SecondaryButton, SegmentedControl } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { haptic } from '@/lib/haptics';
import { useReducedMotion } from '@/lib/motion';
import { CloseGlyph } from '@/lib/platform-glyphs';
import { PROJECT_WORDS, shotCountLabel } from '@/lib/post-project-policy/post-project-policy';
import { refreshProfileLibraryHead } from '@/lib/profile-library-head';
import { flattenProfileGenerationPages, profileGenerationsQueryOptions } from '@/lib/profile-media-query';
import { generationToProfileMediaCard, profileTileImage, type ProfileMediaCard } from '@/lib/profile-view-model';
import { resolvedBottomInset } from '@/lib/safe-area';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { sheetMaxWidth } from '@/lib/window-class';

/**
 * Where a project's editor takes its shots from (owner, 2026-12-23): the creator's finished
 * pictures and clips, newest first, as the library lists them and from its own pages. Each press
 * takes one in, numbered in the order they are taken, which is the order they join the project in;
 * the ones it has are marked.
 */

const KINDS = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Videos' },
  { value: 'image', label: 'Images' },
] as const;

const PADDING = 16;
const GAP = 8;
/** A tile is at least this wide: three on a phone. */
const TILE_MIN = 100;
/** The rows held while the first creations are read: a phone's sheet of them. */
const ROWS_HELD = 6;
/** Fewer than this and the next page is read at once: a list too short to scroll never reaches its end. */
const FILLED = 18;

type PickerProps = {
  /** The creations the project has already. */
  inProject: ReadonlySet<string>;
  /** How many more it can hold. */
  room: number;
  /** Adds them in this order. Answers why it could not, or null once they are in. */
  onAdd: (generationIds: string[]) => Promise<string | null>;
  onClose: () => void;
};

export function ProjectShotPicker({ visible, ...props }: PickerProps & { visible: boolean }) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  // Each opening starts on nothing chosen, one made while the last sheet is still leaving too.
  const [opening, setOpening] = useState({ visible, count: 0 });
  if (opening.visible !== visible) setOpening({ visible, count: opening.count + (visible ? 1 : 0) });
  const drag = useSheetDismissDrag({ onDismiss: props.onClose, visible, takesTouchDown: false });
  const presentation = useSheetPresentation({ visible, reducedMotion });
  useHardwareBack(visible, props.onClose);
  // The sheet takes no window focus: the keyboard of the page under it is put away here.
  useEffect(() => { if (visible) Keyboard.dismiss(); }, [visible]);
  const motion = sheetMotion(drag, presentation);
  return (
    <Overlay visible={presentation.rendered}>
      {/* Answered once: while the exit plays the sheet is still drawn, and a press on it must not land. */}
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1, justifyContent: 'flex-end', paddingTop: insets.top + appTheme.spacing.gap }}>
        <SheetBackdrop drag={drag} style={motion.backdrop} onPress={props.onClose} />
        <SheetPanel
          {...drag.contentPanHandlers}
          accessibilityViewIsModal
          onLayout={presentation.onPanelLayout}
          testID="project-shot-picker"
          style={[
            {
              // One height through its loading and its filters, so nothing under the finger moves.
              height: '100%',
              overflow: 'hidden',
              borderTopLeftRadius: appTheme.radii.xl,
              borderTopRightRadius: appTheme.radii.xl,
              borderCurve: 'continuous',
              backgroundColor: theme.colors.panel,
            },
            motion.panel,
          ]}
        >
          <ShotPicks key={opening.count} drag={drag} {...props} />
        </SheetPanel>
      </View>
    </Overlay>
  );
}

function ShotPicks({ drag, inProject, room, onAdd, onClose }: PickerProps & { drag: SheetDismissDrag }) {
  const theme = useAppTheme();
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const [kind, setKind] = useState<(typeof KINDS)[number]['value']>('all');
  const [picks, setPicks] = useState<string[]>([]);
  const [isAdding, setIsAdding] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  const query = useInfiniteQuery({ ...profileGenerationsQueryOptions(api, user?.id), enabled: Boolean(user) });
  const { fetchNextPage, hasNextPage, isError, isFetching } = query;
  // The library's pages may be from before the last run ended: their head is read again as this opens.
  const userId = user?.id;
  useEffect(() => {
    if (!queryClient.getQueryData(['profile-generations', userId])) return;
    void refreshProfileLibraryHead({ api, queryClient, userId, library: 'Creations' }).catch(() => undefined);
  }, [api, queryClient, userId]);

  const pages = query.data?.pages;
  const shown = useMemo(() => flattenProfileGenerationPages(pages)
    .map(generationToProfileMediaCard)
    .filter((card) => card.isGridReady && !card.isArchived && !card.previewKind && (kind === 'all' || card.mediaKind === kind)), [kind, pages]);
  const more = () => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage();
  };
  const isMoreToCome = !isError && (isFetching || hasNextPage || !pages);
  const isShort = shown.length < FILLED;
  useEffect(() => {
    if (isShort && hasNextPage && !isFetching && !isError) void fetchNextPage();
  }, [fetchNextPage, hasNextPage, isError, isFetching, isShort]);

  const width = Math.min(windowWidth, sheetMaxWidth(windowWidth) ?? windowWidth) - PADDING * 2;
  const columns = Math.max(3, Math.floor((width + GAP) / (TILE_MIN + GAP)));
  const size = Math.floor((width - GAP * (columns - 1)) / columns);
  const isFull = picks.length >= room;

  const add = () => {
    setRefusal(null);
    setIsAdding(true);
    void onAdd(picks).then((refused) => {
      // Added, the editor has put this away.
      if (refused === null) return;
      setRefusal(refused);
      setIsAdding(false);
    });
  };

  return (
    <>
      <SheetGrabber drag={drag} />
      <View {...drag.panHandlers} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: PADDING, paddingRight: 8 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText heading variant="cardTitle">{PROJECT_WORDS.addShots}</AppText>
          <AppText variant="caption" color="muted">{PROJECT_WORDS.selectHint}</AppText>
        </View>
        <IconButton icon={CloseGlyph} label="Close" variant="plain" onPress={onClose} />
      </View>
      <SegmentedControl
        accessibilityLabel="Which creations"
        options={KINDS}
        value={kind}
        onChange={setKind}
        style={{ marginHorizontal: PADDING, marginVertical: 10 }}
      />
      <FlatList
        {...drag.scrollProps}
        keyboardShouldPersistTaps="never"
        key={columns}
        data={shown}
        numColumns={columns}
        keyExtractor={(card) => card.sourceId}
        extraData={picks}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={{ gap: GAP, paddingHorizontal: PADDING, paddingBottom: PADDING }}
        style={{ flex: 1 }}
        onEndReached={more}
        onEndReachedThreshold={1.5}
        renderItem={({ item }) => (
          <PickTile
            card={item}
            size={size}
            position={picks.indexOf(item.sourceId) + 1 || null}
            refusal={inProject.has(item.sourceId) ? PROJECT_WORDS.alreadyIn : item.postTogetherRefusal ?? null}
            full={isFull}
            disabled={isAdding}
            onToggle={() => {
              haptic.select();
              setPicks((current) => (current.includes(item.sourceId)
                ? current.filter((picked) => picked !== item.sourceId)
                : [...current, item.sourceId]));
            }}
          />
        )}
        ListEmptyComponent={isMoreToCome
          ? <ProfileGridSkeleton columns={columns} gap={GAP} cardWidth={size} cardHeight={size} rows={ROWS_HELD} />
          : null}
        ListFooterComponent={(
          <View style={{ minHeight: 64, alignItems: 'center', justifyContent: 'center' }}>
            {isError ? (
              <SecondaryButton
                label="Could not load your creations. Try again"
                loading={isFetching}
                loadingLabel="Loading…"
                onPress={() => void (pages ? fetchNextPage() : query.refetch())}
              />
            ) : isMoreToCome ? (
              shown.length > 0 ? <ActivityIndicator color={theme.colors.muted} accessibilityLabel="Loading your creations" /> : null
            ) : shown.length === 0 ? (
              <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>{PROJECT_WORDS.noCreations}</AppText>
            ) : null}
          </View>
        )}
      />
      <View
        style={{
          gap: 10,
          borderTopWidth: 1,
          borderTopColor: theme.colors.borderSubtle,
          paddingHorizontal: PADDING,
          paddingTop: 10,
          paddingBottom: resolvedBottomInset(insets.bottom) + 10,
        }}
      >
        {refusal ? <AppText accessibilityRole="alert" variant="bodySm" color="danger">{refusal}</AppText> : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <AppText accessibilityLiveRegion="polite" variant="bodySm" color="muted" style={{ flex: 1, minWidth: 0, fontVariant: ['tabular-nums'] }}>
            {isFull ? PROJECT_WORDS.selectFull : `Room for ${room - picks.length} more`}
          </AppText>
          <PrimaryButton
            label={picks.length === 0 ? PROJECT_WORDS.addShots : `Add ${shotCountLabel(picks.length)}`}
            loadingLabel="Adding…"
            loading={isAdding}
            disabled={picks.length === 0}
            onPress={add}
          />
        </View>
      </View>
    </>
  );
}

function PickTile({ card, size, position, refusal, full, disabled, onToggle }: {
  card: ProfileMediaCard;
  size: number;
  position: number | null;
  refusal: string | null;
  full: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const theme = useAppTheme();
  const picture = profileTileImage(card);
  const isBlocked = position === null && (refusal !== null || full);
  const Glyph = card.mediaKind === 'video' ? Play : ImageIcon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={postTogetherTileLabel({ title: card.title, position, refusal, full })}
      accessibilityState={{ selected: position !== null, disabled: isBlocked || disabled }}
      testID="project-pick"
      onPress={() => { if (!isBlocked && !disabled) onToggle(); }}
      style={({ pressed }) => ({
        width: size,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        borderRadius: appTheme.radii.sm,
        borderCurve: 'continuous',
        backgroundColor: theme.colors.mediaPlaceholder,
        opacity: pressed && !isBlocked ? appTheme.opacity.pressed : 1,
      })}
    >
      {picture ? (
        <StableMediaImage url={picture.url} cacheKey={picture.cacheKey} diagnosticsSurface="project-picker" style={{ position: 'absolute', inset: 0 }} />
      ) : <Glyph size={appTheme.icon.feature} color={theme.colors.faint} />}
      {picture && !refusal && card.mediaKind === 'video' ? (
        <View style={{ position: 'absolute', left: 8, bottom: 8 }}><Play size={appTheme.icon.xs} color={mediaColors.onMedia} fill={mediaColors.onMedia} /></View>
      ) : null}
      <PostTogetherTileMark position={position} blocked={isBlocked} refusal={refusal} />
    </Pressable>
  );
}
