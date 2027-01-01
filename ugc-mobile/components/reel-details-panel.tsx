import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Reanimated from 'react-native-reanimated';
import { AppleZoomOpenGround } from '@/components/apple-zoom-progress';
import type { AnimatedViewStyle } from '@/components/media-zoom';

import { PostComments } from '@/components/comments-sheet';
import { PostDetailsPage } from '@/components/post-details-page';
import { IconButton } from '@/components/ui';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import type { PostMediaCreation } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { useReducedMotion } from '@/lib/motion';
import { BackGlyph } from '@/lib/platform-glyphs';
import { getDetailsTitle, type PostDetailsSection } from '@/lib/post-details-view-model';
import { useReelClosing, type ReelClosing } from '@/lib/reel-closing';
import { REEL_DETAILS_PAGE_PARTS, REEL_SLIDE_BUILD_STEP_MS } from '@/lib/reel-slide-build';
import { appTheme } from '@/lib/theme';
import type { ShowcaseMediaItem } from '@/lib/types';
import { useAppTheme } from '@/lib/theme-context';
import { useViewerTopControlsShown } from '@/lib/viewer-top-controls';

/**
 * A post's details beside its media, on an expanded window
 * (`lib/reel-panel-layout.ts`): what a phone reaches with a swipe left (how it
 * was made, its references, its recipe and the unlock, the way into comments),
 * standing at the right of the reel for the post on screen.
 *
 * The comments open in the panel, in place of the details, as the web's post
 * page keeps its thread in the rail beside the picture; Back from the thread is
 * the details again. The thread is asked for only when the reader opens it, as
 * the sheet's is on a phone, so a reader paging through posts reads no threads.
 *
 * It belongs to the reel, so it is dark in both schemes, as the details page is.
 * It fades in as the reel lands and out as its close sets off, never popping in
 * beside a reel still growing out of its tile. It listens for the close itself,
 * so a reel without a panel (every phone) is not drawn again as one begins.
 *
 * The details page is 75 to 90 views and a recipe read: built whole in the
 * render a swipe lands in, it held the frames that land it (review of #1011).
 * So a post lands in the panel with its facts alone, and the page's other parts
 * are added one at a time while the reel rests on it, at the steps and on the
 * rest the reel builds its swipe-left pages on (lib/reel-slide-build.ts). Its
 * reads (the recipe, the settings, the stills) start with the second part, so a
 * reader swiping on builds and reads nothing more. A post opened on one of its
 * sections (a recipe link leads with the recipe) is drawn whole at once: its
 * lead card arriving last pushed the page down.
 */

export function ReelDetailsPanel({
  item,
  width,
  inset = 0,
  height,
  topInset,
  bottomInset,
  landed,
  closing,
  reelStill,
  groundStyle,
  stageStyle,
  nativeZoom = false,
  commentsOpen,
  onOpenComments,
  onCloseComments,
  authReturnTo,
  deliveryId,
  initialReplyToId,
  initialSection,
  mediaInView = null,
  onCommentCountChange,
  onActionsOpen,
  onCreatorOpen,
  onRecreate,
  remixCreation = null,
  onSave,
  onShare,
  remixLoading,
  saveLoading,
}: {
  item: ImmersivePreviewItem;
  /** The panel's width, its ground under the window's right inset included (`ReelPanelLayout`). */
  width: number;
  /**
   * The window's right inset (`ReelPanelLayout.panelInset`, W8): the panel's
   * ground runs under it, its details and thread stand clear of it.
   */
  inset?: number;
  height: number;
  topInset: number;
  bottomInset: number;
  /** The reel has landed: not growing out of its tile any more. */
  landed: boolean;
  /** The reel's close, which takes the panel out as it sets off (lib/reel-closing.ts). */
  closing: ReelClosing;
  /** Whether the reel and its sideways lists are at rest (`createReelMotion`'s `still`). */
  reelStill: () => boolean;
  /**
   * The reel's own ground as its zoom runs (`useMediaZoomStage`'s `groundStyle`
   * and `stageStyle`): the panel's side darkens with the reel as a post grows
   * out of its tile, and clears with it as it shrinks back, so the screen
   * beneath never shows beside a landed picture. The details then fade in.
   */
  groundStyle?: AnimatedViewStyle;
  stageStyle?: AnimatedViewStyle;
  /**
   * UIKit's zoom opened the reel (`MediaZoomStageValue.nativeZoom`): the
   * panel's ground comes in with the stage's black as the push runs
   * (`AppleZoomOpenGround`), so neither side of the reel stands solid round a
   * picture still growing out of its tile.
   */
  nativeZoom?: boolean;
  /** The thread, in place of the details. */
  commentsOpen: boolean;
  onOpenComments: () => void;
  onCloseComments: () => void;
  authReturnTo: string;
  deliveryId: string | null;
  initialReplyToId: string | null;
  initialSection?: PostDetailsSection;
  /** The picture in view on the reel, for the details page's remix link. */
  mediaInView?: ShowcaseMediaItem | null;
  onCommentCountChange: (commentCount: number) => void;
  onActionsOpen: () => void;
  onCreatorOpen: (item: ImmersivePreviewItem) => void;
  onRecreate: (item: ImmersivePreviewItem) => void;
  /** On a post of several creations: the one in view on the reel, which Remix starts from. */
  remixCreation?: PostMediaCreation | null;
  onSave: (item: ImmersivePreviewItem) => void;
  onShare: (item: ImmersivePreviewItem) => void;
  remixLoading: boolean;
  saveLoading: boolean;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const closed = useReelClosing(closing);
  // Out of a tile by UIKit's zoom the reel counts as landed from its first
  // frame, and the details page is solid: drawn then, it darkened the panel
  // ahead of the stage's black. It waits with the reel's Back for the push to
  // have crossfaded to the reel (lib/viewer-top-controls.ts); anywhere else
  // that is from the start.
  const pushedIn = useViewerTopControlsShown();
  const shown = landed && !closed && pushedIn;
  const [appearance] = useState(() => new Animated.Value(shown ? 1 : 0, { useNativeDriver: true }));

  // How many parts of the post's page are built: its facts on landing, a part
  // more each step the reel rests, the whole page for a post opened on a section.
  const [build, setBuild] = useState(() => ({ id: item.id, parts: 1 }));
  const parts = initialSection ? REEL_DETAILS_PAGE_PARTS : build.id === item.id ? build.parts : 1;
  useEffect(() => {
    if (!shown || parts >= REEL_DETAILS_PAGE_PARTS) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const step = () => {
      // A drag or a snap holds the step, as it holds the reel's own.
      if (!reelStill()) {
        timer = setTimeout(step, REEL_SLIDE_BUILD_STEP_MS);
        return;
      }
      setBuild({ id: item.id, parts: parts + 1 });
    };
    timer = setTimeout(step, REEL_SLIDE_BUILD_STEP_MS);
    return () => clearTimeout(timer);
  }, [item.id, parts, reelStill, shown]);

  useEffect(() => {
    const animation = Animated.timing(appearance, {
      toValue: shown ? 1 : 0,
      duration: reducedMotion ? 0 : shown ? 220 : 140,
      easing: shown ? Easing.out(Easing.cubic) : Easing.in(Easing.quad),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [appearance, reducedMotion, shown]);

  const translateX = appearance.interpolate({ inputRange: [0, 1], outputRange: [reducedMotion ? 0 : 12, 0] });
  const threadPostId = item.canComment ? item.showcasePostId ?? null : null;

  return (
    <View style={{ width, height }}>
    <PanelGround groundStyle={groundStyle} stageStyle={stageStyle} nativeZoom={nativeZoom} />
    <Animated.View
      pointerEvents={shown ? 'auto' : 'none'}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      style={{
        flex: 1,
        marginRight: inset,
        opacity: appearance,
        transform: [{ translateX }],
      }}
    >
      {commentsOpen && threadPostId ? (
        <View style={{ flex: 1 }}>
          {/* The details page's header, with its way back to the details. */}
          <View style={{ paddingTop: topInset + 4, paddingBottom: 6, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <IconButton icon={BackGlyph} label="Back to details" onPress={onCloseComments} />
            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800' }}>
              {getDetailsTitle(item)}
            </Text>
          </View>
          <PostComments
            key={threadPostId}
            presentation="panel"
            postId={threadPostId}
            postCreatorId={item.creatorId ?? null}
            postTitle={item.title}
            commentCount={item.commentCount}
            authReturnTo={authReturnTo}
            deliveryId={deliveryId}
            initialReplyToId={initialReplyToId}
            onClose={onCloseComments}
            onCommentCountChange={onCommentCountChange}
          />
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <PostDetailsPage
            key={item.id}
            active={parts > 1}
            authReturnTo={authReturnTo}
            bottomInset={bottomInset}
            height={height}
            item={item}
            initialSection={initialSection}
            mediaInView={mediaInView}
            onActionsOpen={onActionsOpen}
            onComments={threadPostId ? onOpenComments : undefined}
            onCreatorOpen={onCreatorOpen}
            onRecreate={onRecreate}
            remixCreation={remixCreation}
            onSave={onSave}
            onShare={onShare}
            parts={parts}
            remixLoading={remixLoading}
            saveLoading={saveLoading}
            topInset={topInset}
            width={width - inset}
          />
        </View>
      )}
    </Animated.View>
    </View>
  );
}

/**
 * The panel's place while no post stands in it: the reel's first load, so the
 * reel is laid out in its pane from the first frame and does not move over when
 * the post arrives, and the reel's closing slide. Given the reel's ground, it
 * clears with the reel as a close shrinks it.
 */
export function ReelDetailsPanelGround({
  width,
  groundStyle,
  stageStyle,
  nativeZoom = false,
}: {
  width: number;
  groundStyle?: AnimatedViewStyle;
  stageStyle?: AnimatedViewStyle;
  /** As `ReelDetailsPanel`'s. */
  nativeZoom?: boolean;
}) {
  return (
    <View style={{ width }}>
      <PanelGround groundStyle={groundStyle} stageStyle={stageStyle} nativeZoom={nativeZoom} />
    </View>
  );
}

/**
 * The panel's dark ground and its edge, drawn with the reel's ground as the
 * zoom runs, and brought in with the stage's black when UIKit's zoom opened it.
 */
function PanelGround({ groundStyle, stageStyle, nativeZoom }: { groundStyle?: AnimatedViewStyle; stageStyle?: AnimatedViewStyle; nativeZoom: boolean }) {
  const theme = useAppTheme();
  const ground = (
    <Reanimated.View
      style={[{
        flex: 1,
        borderLeftWidth: StyleSheet.hairlineWidth,
        borderLeftColor: theme.colors.border,
        backgroundColor: theme.colors.app,
      }, groundStyle]}
    />
  );
  return (
    <Reanimated.View pointerEvents="none" style={[StyleSheet.absoluteFill, stageStyle]}>
      {nativeZoom ? <AppleZoomOpenGround>{ground}</AppleZoomOpenGround> : ground}
    </Reanimated.View>
  );
}
