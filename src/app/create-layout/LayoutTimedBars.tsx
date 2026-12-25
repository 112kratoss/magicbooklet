'use client';

import { useEffect, useMemo, useRef } from 'react';

import { timedBars } from '@/lib/layout-studio-effects';
import { shotDuration } from '@/lib/layout-studio-store';
import { timeFraction } from '@/lib/layout-studio-timeline-math';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { selectionSubjectIds } from '@/lib/layout-view-host';

import { STUDIO_BARS_STYLE, timedBarRowsStyle, timedBarStyle } from './layout-studio-styles';

const seconds = (time: number): string => String(Math.round(time * 100) / 100);

/**
 * Every effect of the scene, and everyone who appears or disappears, as bars over the time they
 * are there. A press selects one and takes the playhead to where it begins. The same things are
 * rows of full height in the outline, which is the way to them without a pointer this fine.
 */
export default function LayoutTimedBars() {
  const store = useLayoutStudioStore();
  const doc = useLayoutStudio((state) => state.doc);
  const sceneId = useLayoutStudio((state) => state.sceneId);
  const shotId = useLayoutStudio((state) => state.shotId);
  const duration = useLayoutStudio(shotDuration);
  const selection = useLayoutStudio((state) => state.selection);
  const delivering = useLayoutStudio((state) => state.mode === 'deliver');
  const { bars, rows } = useMemo(() => timedBars({ doc, sceneId, shotId }), [doc, sceneId, shotId]);
  const words = LAYOUT_STUDIO_WORDS.effect;
  const list = useRef<HTMLDivElement | null>(null);
  // One that is selected in the scene or in the outline may be in a row that is scrolled away.
  useEffect(() => {
    list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [selection]);

  if (delivering || bars.length === 0) return <div style={STUDIO_BARS_STYLE} data-layout-studio-bars="" />;
  return (
    <div ref={list} role="group" aria-label={words.bars} style={STUDIO_BARS_STYLE} data-layout-studio-bars="">
      <div style={timedBarRowsStyle(rows)}>
      {bars.map((bar) => {
        const of = bar.of;
        const selected = of.kind === 'effect' ? selection?.kind === 'effect' && selection.effectId === of.effectId : selectionSubjectIds(selection).includes(of.entityId);
        const label = words.bar(bar.name, seconds(bar.from), seconds(bar.to));
        return (
          <button
            key={bar.key}
            type="button"
            className="ui-focus-ring"
            style={timedBarStyle(timeFraction(bar.from, duration), timeFraction(bar.to, duration), bar.row, rows, bar.colour, selected)}
            aria-label={label}
            title={label}
            aria-pressed={selected}
            data-bar={bar.key}
            onClick={() => store.setState({ selection: of, playing: false, time: Math.min(bar.from, duration) })}
          />
        );
      })}
      </div>
    </div>
  );
}
