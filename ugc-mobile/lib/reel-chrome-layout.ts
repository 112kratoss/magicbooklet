import { NO_SIDE_INSETS, sideInsetsFor, type SideInsets } from './app-shell-layout';
import type { ImmersivePreviewItem } from './immersive-preview-view-model';
import { mediaItemAspectRatio, mediaRectInScreen } from './media-zoom-transition';
import { reelCaptionBottom } from './reel-progress-view-model';
import { viewerTopBadgeTop } from './viewer-chrome';
import { getViewerActionSlots, type ViewerActionSlot, type ViewerActionSlotId } from './viewer-actions';
import { windowClassFor } from './window-class';

/**
 * Where a reel slide's chrome goes: the right rail, the caption block, the
 * media counter, the progress bar, and the plate a written, audio or status
 * slide draws its words on (`components/reel-chrome.tsx`, `app/viewer.tsx`).
 *
 * On a phone it is where it has always been: the rail 14pt in from the right
 * edge and 96pt above the bottom inset, the caption from 18pt to 88pt in. A
 * compact window (under 600pt) gets exactly those numbers, whatever it holds.
 *
 * A wider window draws the media in its middle with black either side, and the
 * phone's places left the caption at the far left and the rail at the far
 * right of a tablet held sideways, 200–400pt from the picture (foldables and
 * tablets plan, Phase 0, 2026-12-01). There the chrome follows the media's own
 * frame instead:
 *
 * - The frame is the picture's rectangle (`mediaRectInScreen`, the same fit the
 *   slide and the zoom into it draw), widened about its centre to at least
 *   `REEL_CHROME_MIN_FRAME_WIDTH` so the caption keeps a phone's room beside a
 *   narrow picture.
 * - The rail stands 6pt outside the frame's right edge, on the black, when the
 *   band there holds it at its buttons' usual width, as a reel on a large
 *   screen draws its actions (beside a picture narrower than the frame, that is
 *   the frame's edge, not the picture's). With no room (a picture as wide as
 *   the slide) it stands inside the frame's right edge, as on a phone. Either
 *   way it stands on the caption's bottom line.
 * - The caption starts 18pt inside the frame's left edge, keeps clear of the
 *   rail at its widest, and is never wider than `REEL_CAPTION_MAX_WIDTH`, so a
 *   picture as wide as a tablet does not make a line of 170 characters.
 * - The counter and the progress bar keep to the frame.
 *
 * A short window (a phone turned sideways: 360 to 430pt tall) has no room for
 * the rail's six to eight buttons in one column: it ran off the top of the
 * slide and the next slide's rail showed under it (Phase 0). There the rail
 * closes its gaps, then splits into up to three columns, the first nearest
 * the picture, under the badge row (outside the frame) or under the counter
 * (inside it). The split is worked out from the slots the post has, with
 * every count label counted as drawn, so a save or a comment that adds a count
 * never moves the rail under the finger. At the default text size every rail
 * that ships (a guest's six slots, an owner's linked creation with four
 * labelled buttons) fits every phone held sideways, and a guest's at 1.3 too
 * (`reel-chrome-layout.test.ts`); at larger text the shortest windows (640 ×
 * 360) can lift a rail a few points past its limit. Phones are to be held to
 * portrait (Phase 2).
 *
 * A window with a side inset (W8: the iPhone Duo's 84pt on the right, a
 * camera cutout of a phone turned to either side) keeps the chrome clear of it
 * by the shell's rule (`SideInsets` in `lib/app-shell-layout.ts`): the picture
 * may run under an inset, and the frame the chrome follows stands inside both.
 * On a compact slide everything moves in by its side's inset; on a wide one
 * the frame is kept inside them and a rail outside it inside the right one.
 * Without an inset every number is the one above.
 *
 * Everything here is arithmetic on the slide's size, so it is the same in the
 * reel, in the window a post grows in out of its tile, and in the reel's
 * loading shell, which all draw the chrome from one item.
 */

/** The reel's own shape: a slide with no picture, or whose picture's size is not known, is framed as one. */
export const REEL_NOMINAL_ASPECT_RATIO = 9 / 16;

// The phone's places, unchanged since before this module.
export const REEL_RAIL_EDGE_INSET = 14;
export const REEL_RAIL_BOTTOM_LIFT = 96;
export const REEL_RAIL_GAP = 12;
export const REEL_CAPTION_SIDE_INSET = 18;
/** The caption's right edge beside a rail inside the frame: the rail's 14, a 64pt button and 10 between. */
export const REEL_CAPTION_RAIL_INSET = 88;
export const REEL_COUNTER_SIDE_INSET = 18;
export const REEL_PLATE_SIDE_INSET = 22;
/** A plate's right edge beside a rail inside the frame: the rail's 14, a 64pt button and 12 between. */
export const REEL_PLATE_RAIL_INSET = 90;

// Wide windows.
/** The narrowest frame the chrome is laid out in: room for the creator row and its Follow pill. */
export const REEL_CHROME_MIN_FRAME_WIDTH = 360;
/** The widest the caption block gets: about 70 characters of its 14pt text. */
export const REEL_CAPTION_MAX_WIDTH = 480;
/** The narrowest a wide window leaves the caption beside the rail: the creator row and its Follow pill. */
export const REEL_CAPTION_MIN_WIDTH = 200;
/** Between the frame's right edge and a rail standing outside it. */
export const REEL_RAIL_OUTSIDE_GAP = 6;
/**
 * A rail button's narrowest (`minWidth`), what it draws with its usual short
 * label, and widest (`maxWidth`), what a long label or a large text size can
 * make it, in `components/reel-chrome.tsx`.
 */
export const REEL_RAIL_BUTTON_MIN_WIDTH = 64;
export const REEL_RAIL_BUTTON_MAX_WIDTH = 76;
/** Between two columns of a split rail: the buttons' own sides already part them. */
export const REEL_RAIL_COLUMN_GAP = 4;
/** The rail's gaps when it is closed up to fit a short window. */
export const REEL_RAIL_TIGHT_GAP = 4;
export const REEL_RAIL_MAX_COLUMNS = 3;
/** Between the caption block and a rail beside it, on a wide window. */
export const REEL_CAPTION_RAIL_GAP = 10;
/** Between a plate and a rail beside it, on a wide window. */
export const REEL_PLATE_RAIL_GAP = 12;
/**
 * Below the top strip's badge row (the media counter, `viewerTopBadgeTop`):
 * the pill's 25pt and 7 of air. A rail inside the frame, under the counter,
 * never climbs into it; one outside the frame climbs only to its top.
 */
export const REEL_TOP_BADGE_ROW_CLEARANCE = 32;

// A rail button's drawing (`RailActionButton`): a bare icon in a 48pt square,
// the one round button of 54, and a 15pt label 5pt under either (pulled 2pt
// closer under a bare icon). `reel-chrome-layout.test.ts` reads them back out
// of the button, so the fit follows the button if it changes.
export const REEL_RAIL_BARE_BUTTON_HEIGHT = 48;
export const REEL_RAIL_ROUND_BUTTON_HEIGHT = 54;
export const REEL_RAIL_LABEL_GAP = 5;
export const REEL_RAIL_LABEL_LINE_HEIGHT = 15;
export const REEL_RAIL_BARE_LABEL_PULL = 2;

/**
 * How a rail slot is drawn: a bare icon (Share, the •••), a bare icon with a
 * count or a word under it (Save, Comment, Details, an owner's Visibility and
 * Recipe), or the rail's one round button with its word (Remix or Recreate, an
 * owner's Publish). Details and the owner's two were round too, on dark discs,
 * until 2026-12-09.
 */
export type ReelRailSlotShape = 'bare' | 'bare-labelled' | 'round-labelled';

const BARE_SLOTS: ReadonlySet<ViewerActionSlotId> = new Set(['share']);
/** The slots `getViewerActionSlots` gives the primary tone, which the rail draws on coral. */
const ROUND_SLOTS: ReadonlySet<ViewerActionSlotId> = new Set(['create', 'publish']);

export function reelRailSlotShape(id: ViewerActionSlotId): ReelRailSlotShape {
  if (BARE_SLOTS.has(id)) return 'bare';
  if (ROUND_SLOTS.has(id)) return 'round-labelled';
  return 'bare-labelled';
}

/** Whether a slot turns to the details page: Details, and a project's shots, which lead that page. */
export function opensDetailsPage(slot: Pick<ViewerActionSlot, 'action'>): boolean {
  return slot.action === 'view-details' || slot.action === 'view-shots';
}

/**
 * The shapes of what the rail draws for `item`, in order, the ••• last:
 * `getViewerActionSlots` less a Details slot for a post with no details page,
 * as `ReelSlideChrome` draws them.
 */
export function reelRailShapes(item: ImmersivePreviewItem, { detailsPage = true }: { detailsPage?: boolean } = {}): ReelRailSlotShape[] {
  const shapes = getViewerActionSlots(item)
    .filter((slot) => !opensDetailsPage(slot) || (detailsPage && Boolean(item.details)))
    .map((slot) => reelRailSlotShape(slot.id));
  shapes.push('bare');
  return shapes;
}

/**
 * A slot's height. A count is counted whether it shows or not, so the fit does
 * not change when one appears. The label grows with the system text size.
 */
export function reelRailSlotHeight(shape: ReelRailSlotShape, fontScale = 1): number {
  const label = REEL_RAIL_LABEL_LINE_HEIGHT * (Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1);
  if (shape === 'bare') return REEL_RAIL_BARE_BUTTON_HEIGHT;
  if (shape === 'bare-labelled') return REEL_RAIL_BARE_BUTTON_HEIGHT + REEL_RAIL_LABEL_GAP + label - REEL_RAIL_BARE_LABEL_PULL;
  return REEL_RAIL_ROUND_BUTTON_HEIGHT + REEL_RAIL_LABEL_GAP + label;
}

/**
 * The shape the chrome frames a post at: its first picture's, as the reel
 * opens on it and the zoom into the reel flies it. Every page of the post keeps
 * that frame, so the rail does not move while the reader pages through it. A
 * written or audio post, and a picture of unknown size, is framed as the reel's
 * own shape.
 */
export function reelChromeAspectRatio(item: Pick<ImmersivePreviewItem, 'previewKind' | 'mediaItems'>): number {
  if (item.previewKind === 'text' || item.previewKind === 'audio') return REEL_NOMINAL_ASPECT_RATIO;
  const first = item.mediaItems?.[0];
  return mediaItemAspectRatio(first) ?? REEL_NOMINAL_ASPECT_RATIO;
}

export interface ReelChromeFrame {
  /** The frame's left edge, from the slide's left. */
  left: number;
  /** The frame's right edge, from the slide's right. */
  right: number;
}

/**
 * The frame the chrome follows in a slide of this size: the whole slide less
 * its side insets when it is compact, otherwise the media's rectangle widened
 * to at least `minWidth` (`REEL_CHROME_MIN_FRAME_WIDTH` unless the rail needs
 * more beside the caption) about its centre and kept inside the slide's
 * insets. A picture wider than the room between them runs under them; its
 * frame stops at them.
 */
export function reelChromeFrame({ width, height, aspectRatio, minWidth = REEL_CHROME_MIN_FRAME_WIDTH, sides = NO_SIDE_INSETS }: {
  width: number;
  height: number;
  aspectRatio: number | null | undefined;
  minWidth?: number;
  sides?: SideInsets;
}): ReelChromeFrame {
  const inset = sideInsetsFor(sides);
  if (windowClassFor(width) === 'compact') return { left: inset.left, right: inset.right };
  const media = mediaRectInScreen({ width, height }, aspectRatio ?? REEL_NOMINAL_ASPECT_RATIO);
  const frameWidth = Math.min(width - inset.left - inset.right, Math.max(media.width, minWidth));
  const left = Math.min(width - inset.right - frameWidth, Math.max(inset.left, media.x + media.width / 2 - frameWidth / 2));
  return { left, right: width - left - frameWidth };
}

export interface ReelRailLayout {
  /** Outside the picture's right edge, on the black, or inside the frame as on a phone. */
  placement: 'outside' | 'inside';
  /** From the slide's left edge to the rail's, for a rail outside the picture. */
  left: number | null;
  /** From the slide's right edge to the rail's, for a rail inside the frame. */
  right: number | null;
  bottom: number;
  /** Between the buttons in a column. */
  gap: number;
  /** 1 on a phone; up to `REEL_RAIL_MAX_COLUMNS` in a short window, the first nearest the picture. */
  columns: number;
}

export interface ReelChromeLayout {
  frame: ReelChromeFrame;
  rail: ReelRailLayout;
  /** The caption block's sides, from the slide's edges. */
  caption: { left: number; right: number };
  /** The media counter's distance from the slide's right edge. */
  counterRight: number;
  /** The progress bar's sides, from the slide's edges (the bar insets its line by 18pt itself). */
  progress: { left: number; right: number };
  /** A written, audio or status slide's padding either side of its plate. */
  plate: { left: number; right: number };
}

export interface ReelChromeLayoutInput {
  /** The slide's size: the window, on a phone. */
  width: number;
  height: number;
  topInset: number;
  bottomInset: number;
  /** `reelChromeAspectRatio` of the post. */
  aspectRatio: number | null | undefined;
  /** `reelRailShapes` of the post. */
  rail: readonly ReelRailSlotShape[];
  /** The system text size (`useWindowDimensions().fontScale`). */
  fontScale?: number;
  /** The window's side insets (`useSideInsets()`): none unless given. */
  sides?: SideInsets;
}

/**
 * The phone's chrome, for a compact slide: the numbers the reel has always
 * drawn, each moved in by its side's inset (none on a phone held upright).
 */
export function compactReelChromeLayout(bottomInset: number, sides: SideInsets = NO_SIDE_INSETS): ReelChromeLayout {
  const { left, right } = sideInsetsFor(sides);
  return {
    frame: { left, right },
    rail: {
      placement: 'inside',
      left: null,
      right: right + REEL_RAIL_EDGE_INSET,
      bottom: bottomInset + REEL_RAIL_BOTTOM_LIFT,
      gap: REEL_RAIL_GAP,
      columns: 1,
    },
    caption: { left: left + REEL_CAPTION_SIDE_INSET, right: right + REEL_CAPTION_RAIL_INSET },
    counterRight: right + REEL_COUNTER_SIDE_INSET,
    progress: { left, right },
    plate: { left: left + REEL_PLATE_SIDE_INSET, right: right + REEL_PLATE_RAIL_INSET },
  };
}

/** The slots in order, cut into `columns` runs of as near equal length as can be. */
export function splitReelRail<T>(slots: readonly T[], columns: number): T[][] {
  const count = Math.max(1, Math.min(columns, slots.length));
  const perColumn = Math.ceil(slots.length / count);
  const result: T[][] = [];
  for (let start = 0; start < slots.length; start += perColumn) result.push(slots.slice(start, start + perColumn));
  return result.length ? result : [[]];
}

function tallestColumn(heights: readonly number[], columns: number, gap: number): number {
  return Math.max(0, ...splitReelRail(heights, columns).map((column) => (
    column.reduce((sum, height) => sum + height, 0) + gap * Math.max(0, column.length - 1)
  )));
}

/**
 * The fewest columns, at the phone's gaps where they fit and closed up where
 * they do not, that keep the rail inside `available` points of height. A rail
 * that fits no way (a window shorter than a few buttons) takes the most
 * columns at the closed gaps.
 */
export function fitReelRail(heights: readonly number[], available: number): { columns: number; gap: number } {
  const most = Math.max(1, Math.min(REEL_RAIL_MAX_COLUMNS, heights.length));
  for (let columns = 1; columns <= most; columns += 1) {
    for (const gap of [REEL_RAIL_GAP, REEL_RAIL_TIGHT_GAP]) {
      if (tallestColumn(heights, columns, gap) <= available) return { columns, gap };
    }
  }
  return { columns: most, gap: REEL_RAIL_TIGHT_GAP };
}

/** How wide a rail of `columns` columns of the widest buttons can be. */
function railSpan(columns: number, buttonWidth: number) {
  return columns * buttonWidth + (columns - 1) * REEL_RAIL_COLUMN_GAP;
}

export function reelChromeLayout(input: ReelChromeLayoutInput): ReelChromeLayout {
  const { width, height, topInset, bottomInset } = input;
  const sides = sideInsetsFor(input.sides);
  if (windowClassFor(width) === 'compact') return compactReelChromeLayout(bottomInset, sides);
  // The rail outside the frame keeps clear of the right inset as it keeps
  // clear of the slide's edge where there is none.
  const outerRight = width - sides.right;

  let frame = reelChromeFrame({ ...input, sides });
  let frameRightEdge = width - frame.right;
  const heights = input.rail.map((shape) => reelRailSlotHeight(shape, input.fontScale));
  // On a wide window the rail stands on the caption's own bottom line, beside
  // it or outside the frame: the caption leaves it its lane, and the progress
  // bar's touch area ends below that line. (A phone keeps its 96pt lift.)
  const railBottom = reelCaptionBottom(bottomInset);

  // Outside the frame nothing but the control row (Back, the sound control)
  // is over it, as the counter is inside the frame: it may rise to the badge
  // row. It goes there when the band beside the frame holds it at its buttons'
  // usual width.
  const outsideFit = fitReelRail(heights, height - railBottom - viewerTopBadgeTop(topInset));
  const outsideRoom = outerRight - frameRightEdge;
  const outsideNeeds = REEL_RAIL_OUTSIDE_GAP + railSpan(outsideFit.columns, REEL_RAIL_BUTTON_MIN_WIDTH) + REEL_RAIL_EDGE_INSET;

  let rail: ReelRailLayout;
  if (outsideRoom >= outsideNeeds) {
    // Kept on the screen at the widest its buttons can draw (a long label at a
    // large text size), it moves into the frame's corner, but never past the
    // counter's 18pt, so it never stands under the counter.
    const widest = railSpan(outsideFit.columns, REEL_RAIL_BUTTON_MAX_WIDTH);
    const left = Math.max(
      frameRightEdge - REEL_COUNTER_SIDE_INSET,
      Math.min(frameRightEdge + REEL_RAIL_OUTSIDE_GAP, outerRight - REEL_RAIL_EDGE_INSET - widest),
    );
    rail = { placement: 'outside', left, right: null, bottom: railBottom, ...outsideFit };
  } else {
    // Inside the frame, as on a phone, and under the counter's badge row. A
    // frame too narrow for the caption beside the rail's columns is widened
    // until it holds both: on a small phone turned sideways (640 × 360) three
    // columns inside a 360pt frame left the caption 82pt.
    const top = viewerTopBadgeTop(topInset) + REEL_TOP_BADGE_ROW_CLEARANCE;
    const fit = fitReelRail(heights, height - railBottom - top);
    const needs = REEL_CAPTION_SIDE_INSET + REEL_CAPTION_MIN_WIDTH + REEL_CAPTION_RAIL_GAP
      + railSpan(fit.columns, REEL_RAIL_BUTTON_MAX_WIDTH) + REEL_RAIL_EDGE_INSET;
    if (width - frame.left - frame.right < needs) {
      frame = reelChromeFrame({ ...input, sides, minWidth: Math.max(REEL_CHROME_MIN_FRAME_WIDTH, needs) });
      frameRightEdge = width - frame.right;
    }
    rail = { placement: 'inside', left: null, right: frame.right + REEL_RAIL_EDGE_INSET, bottom: railBottom, ...fit };
  }

  // Beside the rail the caption and a plate keep clear of it at its widest.
  const railLeftEdge = rail.left ?? width - (rail.right ?? 0) - railSpan(rail.columns, REEL_RAIL_BUTTON_MAX_WIDTH);
  const captionRightLimit = Math.min(frameRightEdge - REEL_CAPTION_SIDE_INSET, railLeftEdge - REEL_CAPTION_RAIL_GAP);
  const captionLeft = frame.left + REEL_CAPTION_SIDE_INSET;
  const captionWidth = Math.max(0, Math.min(REEL_CAPTION_MAX_WIDTH, captionRightLimit - captionLeft));
  const plateRight = width - Math.min(frameRightEdge - REEL_PLATE_SIDE_INSET, railLeftEdge - REEL_PLATE_RAIL_GAP);

  return {
    frame,
    rail,
    caption: { left: captionLeft, right: width - captionLeft - captionWidth },
    counterRight: frame.right + REEL_COUNTER_SIDE_INSET,
    progress: { left: frame.left, right: frame.right },
    plate: { left: frame.left + REEL_PLATE_SIDE_INSET, right: plateRight },
  };
}

/** A note card's side gap on a phone (`components/reel-notes-slide.tsx`): the neighbours peek in this far. */
export const REEL_NOTE_CARD_SIDE = 40;
/** The widest a note card gets: its writing past this reads as a banner. */
export const REEL_NOTE_CARD_MAX_WIDTH = 520;

/**
 * A notes slide's card: on a phone the slide's width less 40pt each side, the
 * neighbours peeking in; on a wider window no wider than
 * `REEL_NOTE_CARD_MAX_WIDTH`, centred, the neighbours peeking from further
 * out. Stretched across a tablet held sideways, a card was 1200pt wide.
 */
export function reelNoteCardLayout(width: number): { cardWidth: number; side: number } {
  const phone = { cardWidth: width - REEL_NOTE_CARD_SIDE * 2, side: REEL_NOTE_CARD_SIDE };
  if (windowClassFor(width) === 'compact') return phone;
  const cardWidth = Math.min(phone.cardWidth, REEL_NOTE_CARD_MAX_WIDTH);
  return { cardWidth, side: (width - cardWidth) / 2 };
}

/** `reelChromeLayout` for a post, from what the slide knows of it. */
export function reelChromeLayoutFor(
  item: ImmersivePreviewItem,
  size: Omit<ReelChromeLayoutInput, 'aspectRatio' | 'rail'>,
  /** `detailsPage: false` beside the details panel, where the rail draws no Details. */
  options: { detailsPage?: boolean } = {},
): ReelChromeLayout {
  if (windowClassFor(size.width) === 'compact') return compactReelChromeLayout(size.bottomInset, size.sides);
  return reelChromeLayout({ ...size, aspectRatio: reelChromeAspectRatio(item), rail: reelRailShapes(item, options) });
}
