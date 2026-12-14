/**
 * How far the label's middle keeps from either end of the track, in px, so a
 * time near an end is not cut off by the frame's rounded, clipped edge.
 */
const EDGE_ALLOWANCE_PX = 24;

/**
 * The time under the pointer, drawn above the seek bar. It is placed inside the
 * track's positioned box: `x` is the pointer's distance from the track's left
 * edge and `trackWidth` the track's width, both in px.
 */
export default function SeekHoverLabel({ x, trackWidth, label }: { x: number; trackWidth: number; label: string }) {
  const left = trackWidth > EDGE_ALLOWANCE_PX * 2
    ? Math.min(Math.max(x, EDGE_ALLOWANCE_PX), trackWidth - EDGE_ALLOWANCE_PX)
    : trackWidth / 2;

  return (
    <span
      // The slider already says where the clip is; this follows the pointer only.
      aria-hidden="true"
      className="pointer-events-none absolute mb-2 -translate-x-1/2 whitespace-nowrap rounded-lg bg-black/80 px-2 py-1 text-xs font-semibold tabular-nums text-white"
      style={{ left, bottom: '100%' }}
    >
      {label}
    </span>
  );
}
