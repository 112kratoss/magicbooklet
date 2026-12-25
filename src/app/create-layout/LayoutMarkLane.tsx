'use client';

import { Text } from '@/components/DesignSystem';
import { subjectName } from '@/lib/layout-studio-controller';
import { shotDuration } from '@/lib/layout-studio-store';
import { timeFraction } from '@/lib/layout-studio-timeline-math';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { CAMERA_LANE_ID, sceneOf, selectionIsCamera, selectionSubjectIds, shotOf, takeOf } from '@/lib/layout-view-host';

import { markChipStyle, STUDIO_LANE_NOTE_STYLE, STUDIO_LANE_STYLE, STUDIO_MARK_GLYPH_STYLE } from './layout-studio-styles';

const seconds = (time: number): string => String(Math.round(time * 100) / 100);

/**
 * The marks of what is selected, under the scrubber at their times: a subject's marks, or the
 * camera's keys. A mark is a button. Pressing it selects it and takes the playhead to it, and its
 * time and the rest are changed in the Shoot panel.
 */
export default function LayoutMarkLane() {
  const store = useLayoutStudioStore();
  const duration = useLayoutStudio(shotDuration);
  const selection = useLayoutStudio((state) => state.selection);
  const laneId = selectionIsCamera(selection) ? CAMERA_LANE_ID : (selectionSubjectIds(selection)[0] ?? null);
  // The marks themselves: the same array while the document is the same, so nothing here is drawn
  // again by the clock.
  const marks = useLayoutStudio((state) => {
    if (selectionIsCamera(state.selection)) return shotOf(state)?.camera.marks ?? null;
    const id = selectionSubjectIds(state.selection)[0];
    if (!id) return null;
    return takeOf(state)?.tracks.find((track) => track.entityId === id)?.marks ?? null;
  });
  const name = useLayoutStudio((state) => {
    const id = selectionSubjectIds(state.selection)[0];
    return id ? subjectName(sceneOf(state), id) : null;
  });
  const words = LAYOUT_STUDIO_WORDS.lane;
  // A film on screen too: the times over the lane are then the film's, and the marks are a shot's.
  const delivering = useLayoutStudio((state) => state.mode === 'deliver' || state.filmView !== null);
  const shooting = useLayoutStudio((state) => state.mode === 'shoot');
  const selectedMarkId = selection?.kind === 'mark' ? selection.markId : null;
  const isCamera = laneId === CAMERA_LANE_ID;

  // Deliver selects nothing, so there is nothing to ask for here: the lane keeps its height and is empty.
  if (delivering) return <div style={STUDIO_LANE_STYLE} data-layout-studio-lane="" />;

  if (!laneId) {
    return (
      <div style={STUDIO_LANE_STYLE} data-layout-studio-lane="">
        <div style={STUDIO_LANE_NOTE_STYLE}>
          <Text variant="bodySm" className="truncate text-[var(--ui-text-muted)]">
            {selection?.kind !== 'effect' ? words.empty : shooting ? LAYOUT_STUDIO_WORDS.effect.noMarksHere : LAYOUT_STUDIO_WORDS.effect.noMarks}
          </Text>
        </div>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={isCamera ? words.camera : words.label(name ?? '')}
      style={STUDIO_LANE_STYLE}
      data-layout-studio-lane={laneId}
    >
      {!marks || marks.length === 0 ? (
        <div style={STUDIO_LANE_NOTE_STYLE}>
          <Text variant="bodySm" className="truncate text-[var(--ui-text-muted)]">
            {words.none}
          </Text>
        </div>
      ) : (
        marks.map((mark) => {
          const selected = mark.id === selectedMarkId;
          const label = isCamera ? words.key(seconds(mark.time)) : words.mark(seconds(mark.time));
          return (
            <button
              key={mark.id}
              type="button"
              className="ui-focus-ring"
              style={markChipStyle(timeFraction(mark.time, duration), selected)}
              aria-label={label}
              title={label}
              aria-pressed={selected}
              data-mark={mark.id}
              onClick={() =>
                store.setState({
                  selection: { kind: 'mark', entityId: laneId, markId: mark.id },
                  playing: false,
                  time: Math.min(mark.time, duration),
                  // A mark is picked to be worked on, and the mark tool reads a subject or the
                  // camera: left up, its next press on the ground did nothing.
                  ...(store.getState().tool?.kind === 'mark' ? { tool: null } : {}),
                })
              }
            >
              <span style={STUDIO_MARK_GLYPH_STYLE} aria-hidden />
            </button>
          );
        })
      )}
    </div>
  );
}
