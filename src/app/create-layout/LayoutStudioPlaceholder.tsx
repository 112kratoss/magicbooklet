import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

import { STUDIO_TIMELINE_STYLE } from './layout-studio-styles';
import {
  LAYOUT_STUDIO_FRAME_CLASS,
  LAYOUT_STUDIO_FRAME_STYLE,
  LAYOUT_STUDIO_SIDE_CLASS,
  LAYOUT_STUDIO_VIEW_CLASS,
} from './layout-studio-frame';

// The studio's frame with nothing in it, at the sizes the studio will have, drawn while its code
// loads: the studio then arrives where these blocks stood and nothing on the page moves. No words
// are drawn; a screen reader hears one line.
export default function LayoutStudioPlaceholder() {
  return (
    <div
      className={LAYOUT_STUDIO_FRAME_CLASS}
      style={LAYOUT_STUDIO_FRAME_STYLE}
      role="status"
      aria-label={LAYOUT_STUDIO_WORDS.loading}
      data-layout-studio="loading"
    >
      <div className="col-span-2 h-14 rounded-2xl bg-[var(--ui-surface-1)]" aria-hidden />
      <div className={`${LAYOUT_STUDIO_SIDE_CLASS} bg-[var(--ui-surface-1)]`} aria-hidden />
      <div className={`${LAYOUT_STUDIO_VIEW_CLASS} bg-[var(--ui-surface-inset)]`} aria-hidden />
      <div className="col-span-2 rounded-3xl bg-[var(--ui-surface-1)]" style={STUDIO_TIMELINE_STYLE} aria-hidden />
    </div>
  );
}
