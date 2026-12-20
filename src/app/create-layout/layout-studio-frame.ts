// The studio's frame, shared by the studio and by the placeholder that stands for it while it
// loads, so the two cannot disagree about a size. A bar, then the side panel beside the 3D view,
// then the timeline. The root is `h-screen`, which the app shell sizes to the window less its own
// bars, so the page never scrolls and the view takes what the fixed rows leave.
export const LAYOUT_STUDIO_FRAME_CLASS =
  'grid h-screen min-h-80 grid-cols-[16.5rem_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 bg-ui-bg-page p-3 text-ui-text-primary';

export const LAYOUT_STUDIO_SIDE_CLASS = 'min-h-0 overflow-y-auto rounded-3xl';

export const LAYOUT_STUDIO_VIEW_CLASS = 'relative min-h-0 min-w-0 overflow-hidden rounded-3xl';
