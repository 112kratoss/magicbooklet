'use client';

import { Button } from '@/components/DesignSystem';
import { layoutClipSize } from '@/lib/layout-export-plan';
import { filmOnScreen } from '@/lib/layout-film-player';
import type { LayoutGuides } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { shotOf } from '@/lib/layout-view-host';
import { useLayoutStudio, useLayoutStudioStore } from '@/lib/use-layout-studio';

import { STUDIO_OVER_PICTURE_STYLE } from './layout-studio-styles';

const words = LAYOUT_STUDIO_WORDS.guides;

/** What a phone's video apps lay over a tall picture, as shares of it: their bar at the top, the captions at the foot, the buttons on the right. */
const PHONE = { top: 0.14, foot: 0.2, right: 0.13, buttonsFrom: 0.45 };

/** The shape of the framed picture on screen, a film's or the shot's; null in the free view and in Deliver. */
function useFramedAspect() {
  return useLayoutStudio((state) => (state.mode === 'deliver' ? null : (filmOnScreen(state)?.aspect ?? (state.lookThrough ? (shotOf(state)?.aspect ?? null) : null))));
}

/** The guides that say something of a picture of this shape, in the order the button goes through them. */
const guidesFor = (aspect: string): readonly LayoutGuides[] => (aspect === '9:16' ? ['none', 'thirds', 'safe', 'phone'] : ['none', 'thirds', 'safe']);

/** One button that goes through the guides, where there is a framed picture to lay them on. */
export function LayoutGuidesButton() {
  const store = useLayoutStudioStore();
  const aspect = useFramedAspect();
  const guides = useLayoutStudio((state) => state.guides);
  if (!aspect) return null;
  const offered = guidesFor(aspect);
  // Those of a tall picture say nothing of a wide one.
  const on = offered.includes(guides) ? guides : 'none';
  return (
    <span style={STUDIO_OVER_PICTURE_STYLE}>
      <Button variant="secondary" onClick={() => store.setState({ guides: offered[(offered.indexOf(on) + 1) % offered.length]! })}>
        {words.button(words.kinds[on])}
      </Button>
    </span>
  );
}

/**
 * Lines laid over the framed picture to compose by: on the page, over the canvas, and in no frame of
 * a clip. The drawing takes the picture's own size and is fitted as the picture is, so it lies on it.
 */
export default function LayoutViewGuides() {
  const aspect = useFramedAspect();
  const guides = useLayoutStudio((state) => state.guides);
  if (!aspect || guides === 'none' || !guidesFor(aspect).includes(guides)) return null;
  const { width, height } = layoutClipSize(aspect);
  const line = { fill: 'none', stroke: 'rgba(255, 255, 255, 0.7)', strokeWidth: 1, vectorEffect: 'non-scaling-stroke' } as const;
  const box = (share: number, dashes?: string) => (
    <rect x={(width * (1 - share)) / 2} y={(height * (1 - share)) / 2} width={width * share} height={height * share} strokeDasharray={dashes} {...line} />
  );
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" aria-hidden className="pointer-events-none absolute inset-0 h-full w-full"
      // A dark edge, or white lines are lost on a light sky.
      style={{ filter: 'drop-shadow(0 0 1px rgb(0 0 0 / 0.9))' }}
      data-layout-studio-guides={guides}>
      {guides === 'thirds' ? (
        [1, 2].map((part) => (
          <g key={part}>
            <line x1={(width * part) / 3} x2={(width * part) / 3} y1={0} y2={height} {...line} />
            <line x1={0} x2={width} y1={(height * part) / 3} y2={(height * part) / 3} {...line} />
          </g>
        ))
      ) : guides === 'safe' ? (
        <>
          {box(0.9)}
          {box(0.8, '6 6')}
        </>
      ) : (
        <g fill="rgba(0, 0, 0, 0.45)">
          <rect x={0} y={0} width={width} height={height * PHONE.top} />
          <rect x={0} y={height * (1 - PHONE.foot)} width={width} height={height * PHONE.foot} />
          <rect x={width * (1 - PHONE.right)} y={height * PHONE.buttonsFrom} width={width * PHONE.right} height={height * (1 - PHONE.foot - PHONE.buttonsFrom)} />
        </g>
      )}
    </svg>
  );
}
