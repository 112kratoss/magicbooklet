// The studio's frame, shared by the studio and by the placeholder that stands for it while it
// loads, so the two cannot disagree about a size. A bar, then the side panel beside the 3D view,
// then the timeline. The root is `h-screen`, which the app shell sizes to the window less its own
// bars, so the page never scrolls and the view takes what the fixed rows leave.
export const LAYOUT_STUDIO_FRAME_CLASS = 'grid h-screen gap-3 bg-[var(--ui-bg-page)] p-3 text-[var(--ui-text-primary)]';

// The tracks are a style, not utilities: they are used by this one page, and every utility the
// signed-in stylesheet holds is sent with every signed-in page (route-style-two-sheet-order.test.ts
// caps its size).
export const LAYOUT_STUDIO_FRAME_STYLE = {
  gridTemplateColumns: '16.5rem minmax(0, 1fr)',
  gridTemplateRows: 'auto minmax(0, 1fr) auto',
} as const;

export const LAYOUT_STUDIO_SIDE_CLASS = 'min-h-0 overflow-y-auto rounded-3xl';

export const LAYOUT_STUDIO_VIEW_CLASS = 'relative min-h-0 min-w-0 overflow-hidden rounded-3xl';
