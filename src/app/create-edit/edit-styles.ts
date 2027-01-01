// The editor's one-off looks, as styles and not utilities: they are used by this one page, and every
// utility the signed-in stylesheet holds is sent with every signed-in page
// (route-style-two-sheet-order.test.ts caps its size).
import type { CSSProperties } from 'react';

export const EDIT_FRAME_STYLE: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: 'minmax(0, 1fr) 340px',
  gridTemplateRows: 'auto minmax(0, 1fr) auto',
  gap: '0.75rem',
  padding: '0.75rem',
  // A drag that leaves what it holds must not start choosing the page's words.
  userSelect: 'none',
  WebkitUserSelect: 'none',
};
export const EDIT_WIDE_STYLE: CSSProperties = { gridColumn: '1 / -1' };
export const EDIT_STACK_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.75rem' };
export const EDIT_TIGHT_STACK_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.5rem' };
export const EDIT_ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.5rem' };
export const EDIT_BETWEEN_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.75rem' };
export const EDIT_PAIR_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '0.5rem' };
/** Two fields side by side: they stand on one line however many the names over them take. */
export const EDIT_FIELD_PAIR_STYLE: CSSProperties = { ...EDIT_PAIR_STYLE, alignItems: 'end' };
export const EDIT_TRIO_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' };

export const EDIT_FIELD_STYLE: CSSProperties = {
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
/** A choice in the bar: as wide as what it says. */
export const EDIT_BAR_SELECT_STYLE: CSSProperties = { ...EDIT_FIELD_STYLE, width: 'auto', height: '2.5rem', padding: '0 0.5rem' };
export const EDIT_TEXT_AREA_STYLE: CSSProperties = { ...EDIT_FIELD_STYLE, height: 'auto', minHeight: '4.75rem', padding: '0.625rem 0.75rem', lineHeight: 1.45, resize: 'vertical' };
/** The name in the bar: a field that looks like a heading until it is pointed at. */
export const EDIT_NAME_STYLE: CSSProperties = {
  height: '2.5rem',
  minWidth: '6rem',
  maxWidth: '24rem',
  borderRadius: 'var(--ui-radius-md)',
  border: '1px solid transparent',
  backgroundColor: 'transparent',
  color: 'var(--ui-text-primary)',
  padding: '0 0.625rem',
  fontSize: '0.9375rem',
  fontWeight: 600,
  textOverflow: 'ellipsis',
};

export const EDIT_DROP_STYLE: CSSProperties = { position: 'fixed', inset: '0.75rem', zIndex: 60, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '0.75rem', borderRadius: 'var(--ui-radius-xl)', border: '2px dashed var(--ui-primary)', backgroundColor: 'rgba(12, 12, 14, 0.78)', color: 'var(--ui-text-primary)', pointerEvents: 'none' };

/** The tabs of the panel, which stay in reach however far down it is scrolled. */
export const EDIT_TABS_STYLE: CSSProperties = { position: 'sticky', top: 0, zIndex: 2, margin: '-0.25rem -1rem', padding: '0.25rem 1rem', backgroundColor: 'var(--ui-surface-1)' };
/** The panel at the right, which scrolls by itself. */
export const EDIT_PANEL_STYLE: CSSProperties = { overflowY: 'auto', padding: '1rem', borderRadius: 'var(--ui-radius-xl)', backgroundColor: 'var(--ui-surface-1)', minHeight: 0 };
export const EDIT_STAGE_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0, borderRadius: 'var(--ui-radius-xl)', backgroundColor: 'var(--ui-surface-1)', overflow: 'hidden', isolation: 'isolate' };
/** The film, and beside it what it is compared with. */
export const EDIT_STAGE_PAIR_STYLE: CSSProperties = { display: 'flex', flex: '1 1 0%', minHeight: 0 };
export const EDIT_REFERENCE_STYLE: CSSProperties = { position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', flex: '1 1 0%', minWidth: 0, minHeight: 0, gap: '0.5rem', margin: '0.75rem 0.75rem 0 0' };
export const EDIT_REFERENCE_SEEN_STYLE: CSSProperties = { flex: '1 1 0%', minHeight: 0, width: '100%', objectFit: 'contain' };
export const EDIT_REFERENCE_FOOT_STYLE: CSSProperties = { display: 'flex', minHeight: '3rem', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' };
export const EDIT_STAGE_ROOM_STYLE: CSSProperties = { position: 'relative', flex: '1 1 0%', minHeight: 0, margin: '0.75rem 0.75rem 0' };
/** Beside something else it leaves the room that one's buttons take, so the two stand at one height. */
export const EDIT_STAGE_ROOM_BESIDE_STYLE: CSSProperties = { ...EDIT_STAGE_ROOM_STYLE, margin: '0.75rem 0.75rem 3.5rem' };
export const EDIT_FILM_STYLE: CSSProperties = { position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', backgroundColor: '#000', borderRadius: 'var(--ui-radius-sm)' };
// The film is cut at its edge; the box around what is held is not, so its corner stays in reach.
export const EDIT_CANVAS_STYLE: CSSProperties = { display: 'block', width: '100%', height: '100%', borderRadius: 'var(--ui-radius-sm)' };
// Over the box around what is held, which may be larger than the film: the buttons are pressed, and not the box.
export const EDIT_TRANSPORT_STYLE: CSSProperties = { position: 'relative', zIndex: 1, display: 'flex', alignItems: 'center', gap: '0.25rem', height: '3.5rem', padding: '0 0.75rem' };
/** Both sides are as wide, so the buttons between them stand in the middle. */
export const EDIT_TRANSPORT_SIDE_STYLE: CSSProperties = { flex: '0 1 11rem', minWidth: 0, display: 'flex', alignItems: 'center' };
/** Beside a panel on a small laptop there is no room for more than the buttons themselves. */
export const EDIT_TRANSPORT_TIGHT_SIDE_STYLE: CSSProperties = { ...EDIT_TRANSPORT_SIDE_STYLE, flex: '0 0 auto' };
export const EDIT_SMALL_ICON_STYLE: CSSProperties = { width: '2.5rem', height: '2.5rem', minWidth: 0, minHeight: 0 };
export const EDIT_CLOCK_STYLE: CSSProperties = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', height: '3rem', padding: '0 0.25rem', borderRadius: 'var(--ui-radius-sm)' };
export const EDIT_STAGE_NOTE_STYLE: CSSProperties = {
  position: 'absolute',
  left: '50%',
  bottom: '0.75rem',
  transform: 'translateX(-50%)',
  display: 'flex',
  alignItems: 'center',
  gap: '0.75rem',
  maxWidth: 'calc(100% - 1.5rem)',
  padding: '0.5rem 0.75rem 0.5rem 1rem',
  borderRadius: 'var(--ui-radius-lg)',
  backgroundColor: 'var(--ui-media-backdrop)',
};
export const EDIT_BOX_STYLE: CSSProperties = { position: 'absolute', border: '1.5px solid var(--ui-primary)', borderRadius: 'var(--ui-radius-sm)', cursor: 'move', touchAction: 'none' };
/** The oval of a shot's colour, laid where the clip's own picture lies. */
export const EDIT_AREA_STYLE: CSSProperties = { ...EDIT_BOX_STYLE, border: '1.5px dashed var(--ui-primary)', borderRadius: '50%', pointerEvents: 'auto' };
export const EDIT_BOX_CORNER_STYLE: CSSProperties = { position: 'absolute', right: '-10px', bottom: '-10px', width: '20px', height: '20px', borderRadius: '999px', border: '2px solid var(--ui-bg-page)', backgroundColor: 'var(--ui-primary)', cursor: 'nwse-resize', touchAction: 'none' };

/** The moments something goes through, as chips side by side. */
export const ALONG_CHIPS_STYLE: CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: '0.375rem' };
export const ALONG_CHIP_STYLE: CSSProperties = { display: 'inline-flex', alignItems: 'center', height: '2.25rem', padding: '0 0 0 10px', borderRadius: '999px', borderWidth: '1px', borderStyle: 'solid', backgroundColor: 'var(--ui-surface-inset)', fontSize: '0.8125rem', fontVariantNumeric: 'tabular-nums', color: 'var(--ui-text-primary)' };
export const ALONG_DROP_STYLE: CSSProperties = { width: '36px', height: '100%', minHeight: '34px', borderRadius: '999px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ui-text-muted)' };
export const ALONG_LEVEL_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: '3.25rem minmax(0, 1fr) 2.5rem 36px', alignItems: 'center', gap: '0.25rem', minHeight: '2.25rem' };

export const EDIT_SWITCH_STYLE: CSSProperties = { width: '46px', height: '28px', padding: '4px', borderRadius: '999px', border: '1px solid var(--ui-border-default)', transition: 'background-color var(--ui-duration-fast) var(--ui-ease-standard)' };
export const EDIT_SWITCH_KNOB_STYLE: CSSProperties = { display: 'block', width: '18px', height: '18px', borderRadius: '999px', backgroundColor: '#ffffff', transition: 'transform var(--ui-duration-fast) var(--ui-ease-standard)' };

/* ------------------------------------------------ filming ------------------------------------------------ */

export const FILM_ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.75rem', minHeight: '3.75rem', padding: '0.5rem 0.875rem', textAlign: 'left', borderRadius: 'var(--ui-radius-md)', border: '1px solid var(--ui-border-default)', backgroundColor: 'var(--ui-surface-inset)' };
export const FILM_CARD_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.875rem', borderRadius: 'var(--ui-radius-lg)', border: '1px solid var(--ui-primary)', backgroundColor: 'var(--ui-surface-inset)' };
export const FILM_CHIP_STYLE: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: '0.5rem', alignSelf: 'flex-start', maxWidth: '100%', minHeight: '2.25rem', padding: '0.25rem 0.75rem', borderRadius: '999px', border: '1px solid var(--ui-border-default)', backgroundColor: 'var(--ui-surface-inset)', color: 'var(--ui-text-secondary)', fontSize: '0.8125rem', lineHeight: '1.125rem', textAlign: 'left' };
export const FILM_TRIO_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' };
export const FILM_EDGE_STYLE: CSSProperties = { aspectRatio: '1', borderRadius: 'var(--ui-radius-md)', overflow: 'hidden', backgroundColor: 'var(--ui-surface-inset)' };
/** The pictures that go along with a run. Three in a row: the names are told apart by their ends, and "@element_10" has to be there whole. */
export const FILM_ALONG_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(4.75rem, 1fr))', gap: '0.375rem' };
export const FILM_ALONG_PICTURE_STYLE: CSSProperties = { width: '2.75rem', height: '2.75rem', borderRadius: 'var(--ui-radius-md)', objectFit: 'cover', backgroundColor: 'var(--ui-surface-inset)' };
export const FILM_ALONG_TILE_STYLE: CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.125rem', minWidth: 0, padding: 0, border: 0, background: 'none', borderRadius: 'var(--ui-radius-md)' };
export const FILM_ALONG_NAME_STYLE: CSSProperties = { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '0.6875rem', color: 'var(--ui-text-secondary)' };
export const FILM_NEW_STYLE: CSSProperties = { ...FILM_EDGE_STYLE, border: '1.5px dashed var(--ui-primary)', color: 'var(--ui-primary-strong)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '0.75rem', textAlign: 'center' };
/** What it costs and the press for it stay in sight however long the form is. What goes on underneath fades into it: with a hard edge a field's name stood there as if it had no field. At the form's end the fade lies in the room above it, over nothing. */
export const FILM_PRESS_STYLE: CSSProperties = { position: 'sticky', bottom: '-1rem', zIndex: 2, display: 'flex', flexDirection: 'column', gap: '0.5rem', margin: '0.5rem -1rem 0', padding: '0.75rem 1rem 1rem', backgroundColor: 'var(--ui-surface-1)', borderTop: '1px solid var(--ui-border-default)', boxShadow: '0 -0.5rem 0.75rem var(--ui-surface-1)' };
export const TAKE_TILE_STYLE: CSSProperties = { position: 'relative', width: '100%', aspectRatio: '1', borderRadius: 'var(--ui-radius-md)', overflow: 'hidden', backgroundColor: 'var(--ui-surface-inset)', border: 0, padding: 0 };
/** Small to look at, and a finger's width to press. */
export const TAKE_DROP_STYLE: CSSProperties = { position: 'absolute', top: 0, right: 0, width: '36px', height: '36px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--ui-radius-md)', color: 'var(--ui-text-primary)' };
export const TAKE_DROP_MARK_STYLE: CSSProperties = { width: '24px', height: '24px', borderRadius: '999px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(12, 12, 14, 0.72)' };

/* ------------------------------------------------ the row ------------------------------------------------ */

export const ROW_HEIGHT = 88;
export const LANE_HEIGHT = 34;
export const ROW_PAD = 16;

export const ROW_AREA_STYLE: CSSProperties = { gridColumn: '1 / -1', borderRadius: 'var(--ui-radius-xl)', backgroundColor: 'var(--ui-surface-1)', overflow: 'hidden', minWidth: 0 };
export const ROW_TOOLS_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.25rem', height: '3.25rem', padding: '0 0.75rem' };
export const ROW_SCROLL_STYLE: CSSProperties = { position: 'relative', overflowX: 'auto', overflowY: 'auto', maxHeight: 'min(19rem, 38vh)', paddingBottom: '0.75rem' };
export const ROW_RULER_STYLE: CSSProperties = { position: 'relative', height: '26px', cursor: 'pointer', touchAction: 'none' };
export const ROW_MARK_STYLE: CSSProperties = { position: 'absolute', top: '5px', fontSize: '0.6875rem', lineHeight: '16px', color: 'var(--ui-text-faint)', fontVariantNumeric: 'tabular-nums', pointerEvents: 'none', whiteSpace: 'nowrap' };
export const ROW_TILE_STYLE: CSSProperties = {
  position: 'absolute',
  top: 0,
  height: `${ROW_HEIGHT}px`,
  borderRadius: 'var(--ui-radius-md)',
  backgroundColor: 'var(--ui-surface-inset)',
  overflow: 'hidden',
  cursor: 'grab',
  touchAction: 'none',
  textAlign: 'left',
};
export const ROW_TILE_RING_STYLE: CSSProperties = { position: 'absolute', inset: 0, borderRadius: 'var(--ui-radius-md)', pointerEvents: 'none' };
export const ROW_LABEL_STYLE: CSSProperties = {
  position: 'absolute',
  left: '6px',
  bottom: '6px',
  maxWidth: 'calc(100% - 12px)',
  padding: '1px 6px',
  borderRadius: 'var(--ui-radius-sm)',
  backgroundColor: 'rgba(12, 12, 14, 0.72)',
  color: 'var(--ui-text-primary)',
  fontSize: '0.6875rem',
  lineHeight: '16px',
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  pointerEvents: 'none',
};
/** Its number alone, in the middle of a shot too narrow for more. */
export const ROW_NUMBER_STYLE: CSSProperties = { ...ROW_LABEL_STYLE, left: 0, right: 0, width: 'fit-content', maxWidth: undefined, margin: '0 auto', padding: '1px 3px' };
/** A shot that is not there yet: hatched, and saying what it waits for. */
export const ROW_FILMING_STYLE: CSSProperties = { position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ui-primary-strong)', fontSize: '0.75rem', fontWeight: 600, backgroundImage: 'repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.05) 0 8px, transparent 8px 16px)', pointerEvents: 'none' };
export const ROW_HANDLE_STYLE: CSSProperties = { position: 'absolute', top: 0, bottom: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ui-primary)', cursor: 'ew-resize', touchAction: 'none', border: 0, padding: 0 };
export const ROW_HANDLE_GRIP_STYLE: CSSProperties = { width: '2px', height: '24px', borderRadius: 'var(--ui-radius-pill)', backgroundColor: 'var(--ui-primary-on)' };
export const ROW_SEAM_STYLE: CSSProperties = { position: 'absolute', top: 0, height: `${ROW_HEIGHT}px`, display: 'flex', alignItems: 'center', justifyContent: 'center' };
export const ROW_SEAM_BUTTON_STYLE: CSSProperties = { borderRadius: '999px', borderWidth: '1px', borderStyle: 'solid', borderColor: 'var(--ui-border-strong)', backgroundColor: 'var(--ui-surface-raised)', color: 'var(--ui-text-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' };
/** Between two shots too near each other for a round button: a mark the whole height of the shots can be pressed on, with the round one over it under a hand. That one is only to be seen, or it would take the presses meant for the shots beside it. */
export const ROW_SEAM_SLIM_STYLE: CSSProperties = { position: 'relative', flexShrink: 0, height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 'var(--ui-radius-pill)' };
export const ROW_SEAM_MARK_STYLE: CSSProperties = { height: '28px', borderRadius: 'var(--ui-radius-pill)' };
export const ROW_SEAM_OVER_STYLE: CSSProperties = { ...ROW_SEAM_BUTTON_STYLE, position: 'absolute', left: '50%', top: '50%', width: '24px', height: '24px', transform: 'translate(-50%, -50%)', pointerEvents: 'none' };
export const ROW_END_TILE_STYLE: CSSProperties = {
  position: 'absolute',
  top: 0,
  width: '116px',
  height: `${ROW_HEIGHT}px`,
  borderRadius: 'var(--ui-radius-md)',
  borderWidth: '1.5px',
  borderStyle: 'dashed',
  borderColor: 'var(--ui-border-strong)',
  backgroundColor: 'transparent',
  color: 'var(--ui-text-secondary)',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '4px',
  fontSize: '0.75rem',
  lineHeight: '16px',
  textAlign: 'center',
  padding: '0 8px',
};
/** The tile that films: coral, as everything that films is. */
export const ROW_FILM_TILE_STYLE: CSSProperties = { ...ROW_END_TILE_STYLE, position: 'static', borderColor: 'var(--ui-primary)', color: 'var(--ui-primary-strong)' };
export const ROW_PLAYHEAD_STYLE: CSSProperties = { position: 'absolute', top: '4px', bottom: 0, width: '2px', marginLeft: '-1px', backgroundColor: 'var(--ui-text-primary)', pointerEvents: 'none', zIndex: 3 };
export const ROW_PLAYHEAD_TOP_STYLE: CSSProperties = { position: 'absolute', top: 0, left: '-5px', width: '12px', height: '12px', borderRadius: 'var(--ui-radius-pill)', backgroundColor: 'var(--ui-text-primary)' };
export const ROW_DROP_STYLE: CSSProperties = { position: 'absolute', top: '-3px', width: '4px', borderRadius: 'var(--ui-radius-pill)', backgroundColor: 'var(--ui-primary)', pointerEvents: 'none', zIndex: 4 };
export const LANE_BAR_STYLE: CSSProperties = {
  position: 'absolute',
  height: `${LANE_HEIGHT - 4}px`,
  borderRadius: '8px',
  overflow: 'hidden',
  display: 'flex',
  alignItems: 'center',
  padding: '0 10px',
  fontSize: '0.75rem',
  lineHeight: '16px',
  whiteSpace: 'nowrap',
  cursor: 'grab',
  touchAction: 'none',
  border: 0,
  textAlign: 'left',
  color: 'var(--ui-text-primary)',
};
/** A clip's own sound: right under its pictures, and no nearer to the next strip. */
export const OWN_SOUND_STYLE: CSSProperties = { ...LANE_BAR_STYLE, top: `${ROW_HEIGHT + 4}px`, left: 0, padding: '0 6px', fontSize: '0.6875rem' };
/** What is written on a wave stands on ground of its own. */
export const OWN_SOUND_LABEL_STYLE: CSSProperties = { position: 'relative', display: 'flex', alignItems: 'center', gap: '4px', height: '100%', padding: '0 6px 0 2px', backgroundColor: 'var(--ui-surface-inset)' };
/** A sound that reaches past its shot, under the strip of the shot beside it. */
export const OWN_SOUND_REACH_STYLE: CSSProperties = { position: 'absolute', top: `${ROW_HEIGHT + 4 + LANE_HEIGHT - 4 - 8}px`, height: '8px', borderRadius: 'var(--ui-radius-pill)', backgroundColor: 'var(--ui-accent-workflow)', opacity: 0.85, pointerEvents: 'none', zIndex: 2 };
/** The end of a clip's own sound, to be pulled by itself. */
export const OWN_SOUND_HANDLE_STYLE: CSSProperties = { position: 'absolute', top: `${ROW_HEIGHT + 4}px`, height: `${LANE_HEIGHT - 4}px`, width: '14px', marginLeft: '-7px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'ew-resize', touchAction: 'none', zIndex: 4 };
/** A volume along a sound, on its strip: small to look at, larger to take hold of. */
export const LEVEL_DOT_STYLE: CSSProperties = { position: 'absolute', width: '20px', height: '20px', margin: '-10px 0 0 -10px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'grab', touchAction: 'none', zIndex: 4 };
export const LEVEL_DOT_MARK_STYLE: CSSProperties = { width: '9px', height: '9px', borderRadius: '999px', backgroundColor: '#ffffff', border: '2px solid var(--ui-primary)' };
/** The line from one of those volumes to the next. */
export const LEVEL_LINE_STYLE: CSSProperties = { position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none', zIndex: 3 };

/** How tall the shots stand with their sound under them. */
export const ROW_HEIGHT_WITH_SOUND = ROW_HEIGHT + LANE_HEIGHT;
/** A strip's colour says what it is, as the site's own accents do. */
export const LANE_COLOURS = {
  text: 'color-mix(in srgb, var(--ui-accent-commerce) 34%, var(--ui-surface-inset))',
  layer: 'color-mix(in srgb, var(--ui-accent-image) 34%, var(--ui-surface-inset))',
  sound: 'color-mix(in srgb, var(--ui-accent-workflow) 30%, var(--ui-surface-inset))',
} as const;
export const LANE_NAME_STYLE: CSSProperties = { position: 'relative', overflow: 'hidden', textOverflow: 'ellipsis' };
export const LANE_NAME_ON_WAVE_STYLE: CSSProperties = { margin: '0 -4px', padding: '0 4px', lineHeight: `${LANE_HEIGHT - 4}px`, backgroundColor: LANE_COLOURS.sound };

/* ------------------------------------------------ dialogs ------------------------------------------------ */

export const PICK_GRID_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))', gap: '0.5rem' };
export const PICK_TILE_STYLE: CSSProperties = { position: 'relative', width: '100%', aspectRatio: '1', borderRadius: 'var(--ui-radius-md)', overflow: 'hidden', backgroundColor: 'var(--ui-surface-inset)', borderWidth: '2px', borderStyle: 'solid', borderColor: 'transparent', padding: 0 };
export const PICK_CHOSEN_STYLE: CSSProperties = { ...PICK_TILE_STYLE, borderColor: 'var(--ui-primary)' };
export const PICK_NUMBER_STYLE: CSSProperties = { position: 'absolute', top: '6px', right: '6px', minWidth: '24px', height: '24px', borderRadius: '999px', backgroundColor: 'var(--ui-primary)', color: 'var(--ui-primary-on)', fontSize: '0.75rem', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 6px' };
export const PICK_NAME_STYLE: CSSProperties = { position: 'absolute', left: '6px', bottom: '6px', width: '22px', height: '22px', borderRadius: '999px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(12, 12, 14, 0.72)', color: 'var(--ui-text-primary)' };
export const PICK_SOUND_STYLE: CSSProperties = { position: 'relative', width: '100%', minHeight: '3.25rem', display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0 3rem 0 1rem', borderRadius: 'var(--ui-radius-md)', borderWidth: '2px', borderStyle: 'solid', borderColor: 'transparent', backgroundColor: 'var(--ui-surface-inset)', color: 'var(--ui-text-primary)', fontSize: '0.875rem', textAlign: 'left' };
export const PICK_CARDS_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(96px, 1fr))', gap: '0.5rem' };
export const PICK_CARD_STYLE: CSSProperties = { display: 'block', width: '100%', aspectRatio: '16 / 9', borderRadius: 'var(--ui-radius-md)', border: '1px solid var(--ui-border-strong)' };
export const PICK_STOCK_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '0.5rem' };
export const PICK_LISTEN_STYLE: CSSProperties = { width: '3rem', height: '3rem', borderRadius: '999px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'var(--ui-surface-inset)', color: 'var(--ui-text-primary)', flexShrink: 0 };
export const FILM_PICTURES_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))', gap: '0.5rem' };
export const FILM_PICTURE_STYLE: CSSProperties = { position: 'relative', width: '100%', borderRadius: 'var(--ui-radius-sm)', overflow: 'hidden', backgroundColor: 'var(--ui-surface-inset)' };
export const FILM_PICTURE_TIME_STYLE: CSSProperties = { position: 'absolute', left: '4px', bottom: '4px', padding: '0 6px', borderRadius: 'var(--ui-radius-sm)', backgroundColor: 'rgba(12, 12, 14, 0.72)', color: 'var(--ui-text-primary)', fontSize: '0.6875rem', lineHeight: '16px', fontVariantNumeric: 'tabular-nums' };
export const VERSION_ROW_STYLE: CSSProperties = { display: 'flex', alignItems: 'center', gap: '0.75rem', minHeight: '3.5rem', padding: '0.5rem 0.5rem 0.5rem 0.875rem', borderRadius: 'var(--ui-radius-md)', backgroundColor: 'var(--ui-surface-inset)' };
export const EDIT_KEY_STYLE: CSSProperties = { padding: '2px 8px', borderRadius: '8px', border: '1px solid var(--ui-border-default)', backgroundColor: 'var(--ui-surface-inset)', color: 'var(--ui-text-secondary)', fontSize: '0.75rem', lineHeight: '1.25rem', whiteSpace: 'nowrap' };
export const PROGRESS_STYLE: CSSProperties = { height: '8px', borderRadius: '999px', backgroundColor: 'var(--ui-surface-inset)', overflow: 'hidden' };

export const LIST_PAGE_STYLE: CSSProperties = { maxWidth: '72rem', margin: '0 auto', padding: '2rem 1rem 4rem' };
export const LIST_GRID_STYLE: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '1rem', marginTop: '1.5rem' };
export const LIST_COVER_STYLE: CSSProperties = { position: 'relative', width: '100%', aspectRatio: '16 / 9', borderRadius: 'var(--ui-radius-lg)', overflow: 'hidden', backgroundColor: 'var(--ui-surface-inset)' };
