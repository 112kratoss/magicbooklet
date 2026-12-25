'use client';

import { cueEnd } from '@/lib/layout-cues';
import { shotDuration } from '@/lib/layout-studio-store';
import { timeFraction } from '@/lib/layout-studio-timeline-math';
import { useLayoutStudio } from '@/lib/use-layout-studio';
import { shotOf } from '@/lib/layout-view-host';

import { cueBarStyle, STUDIO_CUE_STRIP_STYLE } from './layout-studio-styles';

/**
 * Where the shot's cues are, as bars between the scrubber and the marks. A picture only: each cue is
 * named, reached and changed in the Shoot step's Sound card, so a screen reader is not told twice.
 */
export default function LayoutCueStrip() {
  const cues = useLayoutStudio((state) => shotOf(state)?.cues ?? null);
  const duration = useLayoutStudio(shotDuration);
  if (!cues) return null;
  return (
    <div aria-hidden style={STUDIO_CUE_STRIP_STYLE} data-layout-studio-cues>
      {cues.map((cue) => (
        <span key={cue.id} title={cue.text} style={cueBarStyle(cue.kind, timeFraction(cue.at, duration), timeFraction(cueEnd(cue, duration), duration))} />
      ))}
    </div>
  );
}
