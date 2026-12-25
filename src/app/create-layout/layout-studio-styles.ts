// The studio's one-off looks, as styles. They are used by this one page, and every utility class
// the signed-in stylesheet holds is sent with every signed-in page (route-style-two-sheet-order.test.ts
// caps its size), so what only the studio needs is written here and not as a utility.
import type { CSSProperties } from 'react';

/** A text field, a number field or a select: 44px tall, the floor for something pressed. */
export const STUDIO_FIELD_STYLE: CSSProperties = {
  height: '2.75rem',
  width: '100%',
  minWidth: 0,
  borderRadius: 'var(--ui-radius-md)',
  border: '1px solid var(--ui-border-default)',
  backgroundColor: 'var(--ui-surface-inset)',
  color: 'var(--ui-text-primary)',
  padding: '0 0.75rem',
  fontSize: '0.875rem',
};

/** A field of a few lines, over the one-line field's look. */
export const STUDIO_TEXT_AREA_STYLE: CSSProperties = { height: 'auto', paddingBlock: '0.625rem', lineHeight: 1.4, resize: 'vertical' };

export const STUDIO_STACK_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.75rem' };
export const STUDIO_SECTION_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.25rem 0.75rem 0.75rem' };
export const STUDIO_PAIR_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.5rem' };
export const STUDIO_FIELD_WITH_BUTTON_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '0.5rem', alignItems: 'end' };
export const STUDIO_LIST_STYLE: CSSProperties = { maxHeight: '17rem', overflowY: 'auto' };
export const STUDIO_SWATCH_GRID_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(4, 2.75rem)', gap: '0.25rem' };
export const STUDIO_SWATCH_STYLE: CSSProperties = { height: '2.75rem', width: '2.75rem', borderRadius: 'var(--ui-radius-md)' };
export const STUDIO_SWATCH_ON_STYLE: CSSProperties = { ...STUDIO_SWATCH_STYLE, backgroundColor: 'var(--ui-primary-selected)' };
export const STUDIO_DISABLED_STYLE: CSSProperties = { opacity: 0.4, cursor: 'default' };
export const STUDIO_PRESSED_STYLE: CSSProperties = { color: 'var(--ui-primary)' };
export const STUDIO_REFUSED_STYLE: CSSProperties = { color: 'var(--ui-accent-danger)' };
export const STUDIO_SELECTED_ROW_STYLE: CSSProperties = { backgroundColor: 'var(--ui-primary-selected)' };

/** The timeline: the transport's row over the lane of marks and the bars of what comes and goes. Shared with the loading placeholder. */
export const STUDIO_TIMELINE_STYLE: CSSProperties = { height: '7.75rem' };
export const STUDIO_TIMELINE_TRACKS_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0, flex: '1 1 0%' };
// A range's thumb stops half its width short of each end; the lane is inset by as much, so a mark
// stands under the place the scrubber shows for its time.
export const STUDIO_LANE_STYLE: CSSProperties = { position: 'relative', height: '2.75rem', margin: '0 0.5rem' };
export const STUDIO_LANE_NOTE_STYLE: CSSProperties = { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center' };
// Over the 3D view, under its view switch: opaque, since the scene behind it is busy.
export const STUDIO_CONFLICT_STYLE: CSSProperties = {
  position: 'absolute',
  top: '4.5rem',
  left: '50%',
  transform: 'translateX(-50%)',
  width: 'min(40rem, calc(100% - 1.5rem))',
  zIndex: 5,
  backgroundColor: 'var(--ui-surface-raised)',
  borderRadius: 'var(--ui-radius-2xl)',
  boxShadow: 'var(--ui-shadow-panel)',
};

/**
 * The assistant's chat: over the view's lower left corner, under its view switch, clear of the
 * camera's small picture at the lower right. Opaque, as the conflict notice is, and under it.
 */
export const STUDIO_ASSISTANT_PANEL_STYLE: CSSProperties = {
  position: 'absolute',
  left: '0.75rem',
  bottom: '0.75rem',
  width: 'min(22rem, calc(100% - 1.5rem))',
  maxHeight: 'calc(100% - 5.25rem)',
  zIndex: 4,
  display: 'flex',
  flexDirection: 'column',
  gap: '0.5rem',
  backgroundColor: 'var(--ui-surface-raised)',
  borderRadius: 'var(--ui-radius-2xl)',
  boxShadow: 'var(--ui-shadow-panel)',
};
export const STUDIO_ASSISTANT_LOG_STYLE: CSSProperties = { flex: '1 1 auto', minHeight: '4rem', overflowY: 'auto', padding: '0 0.75rem', borderRadius: 'var(--ui-radius-md)' };
/** A way to begin, in the empty panel: a button whose sentence runs over two lines and is set left. */
export const STUDIO_ASSISTANT_EXAMPLE_STYLE: CSSProperties = { height: 'auto', justifyContent: 'flex-start', whiteSpace: 'normal', paddingBlock: '0.5rem', textAlign: 'left' };
export const STUDIO_ASSISTANT_ENTRY_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.125rem', minWidth: 0 };
export const STUDIO_ASSISTANT_OWN_ENTRY_STYLE: CSSProperties = {
  ...STUDIO_ASSISTANT_ENTRY_STYLE,
  padding: '0.5rem 0.75rem',
  borderRadius: 'var(--ui-radius-md)',
  backgroundColor: 'var(--ui-surface-inset)',
};
export const STUDIO_ASSISTANT_COMPOSER_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '0.5rem', alignItems: 'end', padding: '0 0.75rem 0.75rem' };
export const STUDIO_ASSISTANT_FIELD_STYLE: CSSProperties = { ...STUDIO_FIELD_STYLE, height: 'auto', minHeight: '2.75rem', maxHeight: '8rem', padding: '0.625rem 0.75rem', resize: 'none', lineHeight: 1.4 };

/**
 * What the keyboard is holding, and with nothing held the keys for what is selected: at the view's
 * top right, the one corner nothing else of the studio's stands in (the view's switch is top left,
 * the assistant lower left, the camera's small picture lower right).
 */
const STUDIO_VIEW_CORNER_STYLE: CSSProperties = {
  position: 'absolute',
  top: '0.75rem',
  right: '0.75rem',
  maxWidth: 'calc(100% - 14rem)',
  pointerEvents: 'none',
  border: '1px solid var(--ui-border-default)',
  backgroundColor: 'color-mix(in srgb, var(--ui-bg-page) 88%, transparent)',
  backdropFilter: 'blur(6px)',
};
/** Buttons over a picture that may be as light as the sky: on a ground of their own, so their words can be read. */
export const STUDIO_OVER_PICTURE_STYLE: CSSProperties = {
  display: 'inline-flex',
  borderRadius: 'var(--ui-radius-pill)',
  backgroundColor: 'color-mix(in srgb, var(--ui-bg-page) 88%, transparent)',
  backdropFilter: 'blur(6px)',
};
export const STUDIO_HOLD_READOUT_STYLE: CSSProperties = {
  ...STUDIO_VIEW_CORNER_STYLE,
  display: 'flex',
  flexDirection: 'column',
  gap: '0.25rem',
  padding: '0.625rem 0.875rem',
  borderRadius: 'var(--ui-radius-md)',
};
export const STUDIO_HOLD_FIGURES_STYLE: CSSProperties = { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: '0.75rem', rowGap: '0.25rem' };
export const STUDIO_HOLD_FIGURE_STYLE: CSSProperties = { fontVariantNumeric: 'tabular-nums' };
export const STUDIO_HOLD_TYPED_STYLE: CSSProperties = { color: 'var(--ui-primary)' };
export const STUDIO_KEYS_LINE_STYLE: CSSProperties = {
  ...STUDIO_VIEW_CORNER_STYLE,
  padding: '0.25rem 0.75rem',
  borderRadius: 'var(--ui-radius-pill)',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};
/** The eye beside a subject's row in the outline: as tall as the row, and quiet until it is pointed at. */
export const STUDIO_EYE_STYLE: CSSProperties = { width: '2.75rem', height: '3rem', flex: 'none', color: 'var(--ui-text-faint)' };
/** The row of a subject that is out of sight in the free view. */
export const STUDIO_HIDDEN_ROW_STYLE: CSSProperties = { opacity: 0.5 };

/** A clip being made for an agent: at the foot of the view, clear of what a save has to say at its top. */
export const STUDIO_AGENT_EXPORT_STYLE: CSSProperties = {
  position: 'absolute',
  bottom: '0.75rem',
  left: '50%',
  transform: 'translateX(-50%)',
  width: 'min(26rem, calc(100% - 1.5rem))',
  zIndex: 5,
};

export const STUDIO_COPY_WHOLE_STYLE: CSSProperties = { userSelect: 'all', color: 'var(--ui-text-primary)' };
export const STUDIO_CLIP_PLAYER_STYLE: CSSProperties = {
  display: 'block',
  width: '100%',
  borderRadius: 'var(--ui-radius-md)',
  backgroundColor: 'var(--ui-surface-inset)',
};
/**
 * Deliver's side column is two parts: its cards, which scroll, over its actions. So the actions
 * are in sight however tall the cards are, nothing scrolls under them, and what is scrolled to (a
 * card, a field the focus moves to) is never behind them. The actions themselves are whole
 * wherever the column has room for them and eight rems of cards; below that they scroll.
 */
export const STUDIO_SPLIT_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.75rem', overflow: 'hidden' };
export const STUDIO_SPLIT_CARDS_STYLE: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.75rem',
  flex: '1 1 0%',
  minHeight: 0,
  overflowY: 'auto',
  // The region ends a pixel past its last card. A browser snaps a scroll region's height and its
  // content's to whole pixels separately, so where they are fractional (text at 110% makes a rem
  // 17.6px) the scroll can stop up to a pixel short of the last card's edge: the Linux runner did,
  // at 110% alone, where 100% and 125% keep every rem a whole pixel.
  paddingBottom: '1px',
  borderRadius: 'var(--ui-radius-2xl)',
};
/**
 * The actions take the height they need, up to what leaves the cards eight rems (and the gap). A
 * foot taller than that scrolls by itself: in a short window, or at very large text, a foot of an
 * error, three buttons and a hint would otherwise shrink the cards to nothing and be cut by the
 * column's edge, with nothing to scroll.
 */
export const STUDIO_SPLIT_ACTIONS_STYLE: CSSProperties = { flex: '0 1 auto', minHeight: 0, maxHeight: 'calc(100% - 8.75rem)', overflowY: 'auto' };
export const STUDIO_ACTIONS_STACK_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0 0.75rem' };
export const STUDIO_PROGRESS_STYLE: CSSProperties = { width: '100%', height: '0.5rem', accentColor: 'var(--ui-primary)' };

export function markChipStyle(fraction: number, selected: boolean): CSSProperties {
  return {
    position: 'absolute',
    top: 0,
    left: `${(fraction * 100).toFixed(3)}%`,
    transform: 'translateX(-50%)',
    height: '2.75rem',
    width: '1.75rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 'var(--ui-radius-sm)',
    color: selected ? 'var(--ui-primary)' : 'var(--ui-text-secondary)',
  };
}

/** The bars of effects and entrances, inset as the lane is. Its height is always there, so nothing moves when the first one is added; three rows fit in it, and more are scrolled to. */
export const STUDIO_BARS_STYLE: CSSProperties = { height: '1.5rem', margin: '0 0.5rem', overflowY: 'auto', overflowX: 'hidden', scrollbarWidth: 'none' };
/** The least a bar is high, with the gap under it: enough to be seen and pressed. */
const BAR_ROW_REM = 0.5;
export const timedBarRowsStyle = (rows: number): CSSProperties => ({ position: 'relative', height: `${Math.max(1.5, rows * BAR_ROW_REM)}rem` });
export function timedBarStyle(from: number, to: number, row: number, rows: number, colour: string, selected: boolean): CSSProperties {
  return {
    position: 'absolute',
    left: `${(from * 100).toFixed(3)}%`,
    width: `${((to - from) * 100).toFixed(3)}%`,
    minWidth: '0.5rem',
    top: `${((row / rows) * 100).toFixed(3)}%`,
    height: `calc(${(100 / rows).toFixed(3)}% - 1px)`,
    borderRadius: 'var(--ui-radius-sm)',
    backgroundColor: colour,
    opacity: selected ? 1 : 0.8,
    // A light edge: brown on a dark panel is hardly there without one.
    boxShadow: selected ? 'inset 0 0 0 2px var(--ui-primary)' : 'inset 0 0 0 1px rgb(255 255 255 / 0.45)',
    zIndex: selected ? 1 : undefined,
  };
}

export const STUDIO_MARK_GLYPH_STYLE: CSSProperties = {
  height: '0.75rem',
  width: '0.75rem',
  transform: 'rotate(45deg)',
  backgroundColor: 'currentColor',
};

/** The film strip: two rows under the lane, the shots and then the film's cuts, each as tall as something pressed. */
export const STUDIO_STRIP_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.25rem', paddingBottom: '0.5rem' };
export const STUDIO_STRIP_ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.5rem', minWidth: 0, height: '2.75rem' };
/** What can be longer than its row scrolls inside it, and the buttons beside it stay where they are. */
export const STUDIO_STRIP_SCROLL_STYLE: CSSProperties = {
  position: 'relative',
  display: 'flex',
  flex: '1 1 0%',
  gap: '2px',
  minWidth: 0,
  height: '100%',
  alignItems: 'center',
  overflowX: 'auto',
  overflowY: 'hidden',
  scrollbarWidth: 'none',
};
export const STUDIO_SHOT_CHIP_STYLE: CSSProperties = {
  flex: 'none',
  height: '2.75rem',
  minWidth: '2.75rem',
  padding: '0 0.875rem',
  borderRadius: 'var(--ui-radius-md)',
  border: '1px solid var(--ui-border-default)',
  color: 'var(--ui-text-secondary)',
  fontSize: '0.8125rem',
  fontWeight: 600,
};
export const STUDIO_SHOT_CHIP_ON_STYLE: CSSProperties = {
  ...STUDIO_SHOT_CHIP_STYLE,
  border: '1px solid var(--ui-primary)',
  backgroundColor: 'var(--ui-primary-selected)',
  color: 'var(--ui-text-primary)',
};
/** A cut as wide as it lasts, and never too narrow to press. */
export function filmCutStyle(seconds: number, selected: boolean): CSSProperties {
  return {
    position: 'relative',
    flex: `${seconds.toFixed(3)} 0 3rem`,
    minWidth: 0,
    height: '2.75rem',
    display: 'flex',
    borderRadius: 'var(--ui-radius-sm)',
    border: `1px solid ${selected ? 'var(--ui-primary)' : 'var(--ui-border-default)'}`,
    backgroundColor: selected ? 'var(--ui-primary-selected)' : 'var(--ui-surface-inset)',
  };
}
export const STUDIO_CUT_FACE_STYLE: CSSProperties = {
  flex: '1 1 0%',
  minWidth: 0,
  height: '100%',
  padding: '0 0.625rem',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  justifyContent: 'center',
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  fontSize: '0.75rem',
  lineHeight: 1.3,
  // A finger scrolls a long film; the buttons beside it move a cut.
  touchAction: 'pan-x',
  borderRadius: 'var(--ui-radius-sm)',
};
/** An edge of a cut that can be dragged. For the mouse alone: the panel has the same two times as fields. */
export const STUDIO_CUT_EDGE_STYLE: CSSProperties = { position: 'absolute', top: 0, bottom: 0, width: '0.5rem', cursor: 'ew-resize', touchAction: 'none' };
export const STUDIO_FILM_PLAYHEAD_STYLE: CSSProperties = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  left: 0,
  width: '2px',
  backgroundColor: 'var(--ui-primary)',
  pointerEvents: 'none',
};

/** The bar's title: as wide as its name up to a third of the bar, then cut short, so the controls beside it stay in the bar. */
export const STUDIO_TITLE_STYLE: CSSProperties = { flex: '0 1 auto', maxWidth: 'min(22rem, 34%)' };

// The shot written as a prompt: its own lines kept, and as wide as the card. It does not scroll by
// itself, since Deliver's cards are the one thing that scrolls.
export const STUDIO_PROMPT_TEXT_STYLE: CSSProperties = {
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
  userSelect: 'text',
  fontSize: '0.8125rem',
  lineHeight: 1.5,
  padding: '0.75rem',
  borderRadius: 'var(--ui-radius-md)',
  border: '1px solid var(--ui-border-default)',
  backgroundColor: 'var(--ui-surface-inset)',
  color: 'var(--ui-text-primary)',
};

// Where the cues are: a thin strip under the scrubber, inset as the lane is, in the room the
// timeline's height leaves, so nothing moves when the first cue is added.
export const STUDIO_CUE_STRIP_STYLE: CSSProperties = { position: 'relative', height: '0.375rem', margin: '-0.375rem 0.5rem 0' };

/** The picture of a look, whole, whatever its shape; and the small one beside the prompt. */
export const STUDIO_PICTURE_STYLE: CSSProperties = {
  position: 'relative',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  height: '9rem',
  overflow: 'hidden',
  borderRadius: 'var(--ui-radius-md)',
  backgroundColor: 'var(--ui-surface-inset)',
  color: 'var(--ui-text-muted)',
};
export const STUDIO_THUMBNAIL_STYLE: CSSProperties = { ...STUDIO_PICTURE_STYLE, width: '2.75rem', height: '2.75rem', flex: 'none' };

export function cueBarStyle(kind: 'line' | 'sound' | 'music', from: number, to: number): CSSProperties {
  return {
    position: 'absolute',
    top: 0,
    left: `${(from * 100).toFixed(3)}%`,
    width: `${((to - from) * 100).toFixed(3)}%`,
    minWidth: '0.25rem',
    height: '100%',
    borderRadius: 'var(--ui-radius-pill)',
    backgroundColor: kind === 'line' ? 'var(--ui-primary)' : 'var(--ui-text-muted)',
    opacity: kind === 'music' ? 0.45 : 0.85,
  };
}
