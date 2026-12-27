import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { EDIT_FRAME_STYLE, EDIT_PANEL_STYLE, EDIT_STAGE_STYLE, EDIT_WIDE_STYLE, ROW_AREA_STYLE } from './edit-styles';

/** The editor's frame with nothing in it, at the sizes it will have, so nothing moves when it arrives. */
export default function EditPlaceholder() {
  return (
    <div className="h-screen bg-[var(--ui-bg-page)]" style={EDIT_FRAME_STYLE} role="status" aria-label={VIDEO_EDIT_WORDS.loading} data-edit="loading">
      <div className="h-14 rounded-2xl bg-[var(--ui-surface-1)]" style={EDIT_WIDE_STYLE} aria-hidden />
      <div style={EDIT_STAGE_STYLE} aria-hidden />
      <div style={EDIT_PANEL_STYLE} aria-hidden />
      <div style={{ ...ROW_AREA_STYLE, height: '12.5rem' }} aria-hidden />
    </div>
  );
}
