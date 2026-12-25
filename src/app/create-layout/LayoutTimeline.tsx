'use client';

import { useEffect, useRef } from 'react';
import { ChevronLeft, ChevronRight, Pause, Play, Repeat, SkipBack, SkipForward } from 'lucide-react';

import { IconButton, Surface } from '@/components/DesignSystem';
import { runLayoutStudioCommand } from '@/lib/layout-studio-commands';
import { layoutStudioClock, setLayoutStudioClock } from '@/lib/layout-film-player';
import { LAYOUT_STUDIO_WORDS, scrubberValueText, timecodeReadout } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioStore } from '@/lib/use-layout-studio';

import { STUDIO_TIMELINE_STYLE, STUDIO_TIMELINE_TRACKS_STYLE } from './layout-studio-styles';
import LayoutCueStrip from './LayoutCueStrip';
import LayoutFilmStrip from './LayoutFilmStrip';
import LayoutMarkLane from './LayoutMarkLane';
import LayoutTimedBars from './LayoutTimedBars';

const SCRUBBER_STYLE = { accentColor: 'var(--ui-primary)' } as const;
const LOOP_ON_STYLE = { color: 'var(--ui-primary)' } as const;

/**
 * The transport and the scrubber.
 *
 * The clock changes every frame while a shot plays, so no part of this component is rendered from
 * `time`. A subscriber writes the scrubber's position, what a screen reader hears for it and the
 * timecode straight to their elements, and React renders the timeline again only when the shot's
 * length, the play state or the loop switch changes. While a film is on screen the clock is the
 * film's (layout-film-player.ts), and so is everything here.
 */
export default function LayoutTimeline() {
  const store = useLayoutStudioStore();
  const playing = useLayoutStudio((state) => layoutStudioClock(state).playing);
  const loop = useLayoutStudio((state) => state.loop);
  // Cutting shots together is Shoot's work: the other steps keep the room for the view.
  const shooting = useLayoutStudio((state) => state.mode === 'shoot');
  const duration = useLayoutStudio((state) => layoutStudioClock(state).duration);
  const fps = useLayoutStudio((state) => layoutStudioClock(state).fps);
  const film = useLayoutStudio((state) => state.filmView !== null);
  const scrubberRef = useRef<HTMLInputElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);
  // The scrubber counts in whole frames, so its steps are exact where seconds would round.
  const lastFrame = Math.max(1, Math.round(duration * fps));

  useEffect(() => {
    const draw = (time: number) => {
      const scrubber = scrubberRef.current;
      if (scrubber) {
        scrubber.value = String(Math.round(time * fps));
        scrubber.setAttribute('aria-valuetext', scrubberValueText(time, duration));
      }
      if (readoutRef.current) readoutRef.current.textContent = timecodeReadout(time, duration);
    };
    let drawn = layoutStudioClock(store.getState()).time;
    draw(drawn);
    return store.subscribe((state) => {
      const { time } = layoutStudioClock(state);
      if (time !== drawn) draw((drawn = time));
    });
  }, [store, duration, fps]);

  const words = LAYOUT_STUDIO_WORDS.transport;
  return (
    <div role="group" aria-label={words.region} className="col-span-2" data-layout-studio-timeline>
      <Surface variant="panel" padding="none" className="px-3">
      {/* The height is a style shared with the loading placeholder, so the two cannot disagree. */}
      <div className="flex min-w-0 flex-1 items-center gap-2" style={STUDIO_TIMELINE_STYLE}>
      <IconButton label={words.toStart} icon={SkipBack} onClick={() => runLayoutStudioCommand(store, { kind: 'toStart' })} />
      <IconButton
        label={words.previousFrame}
        icon={ChevronLeft}
        onClick={() => runLayoutStudioCommand(store, { kind: 'stepFrames', frames: -1 })}
      />
      <IconButton
        label={playing ? words.pause : words.play}
        icon={playing ? Pause : Play}
        onClick={() => runLayoutStudioCommand(store, { kind: 'togglePlay' })}
      />
      <IconButton
        label={words.nextFrame}
        icon={ChevronRight}
        onClick={() => runLayoutStudioCommand(store, { kind: 'stepFrames', frames: 1 })}
      />
      <IconButton label={words.toEnd} icon={SkipForward} onClick={() => runLayoutStudioCommand(store, { kind: 'toEnd' })} />
      <button
        type="button"
        className="ui-icon-button ui-focus-ring"
        style={loop ? LOOP_ON_STYLE : undefined}
        aria-label={words.loop}
        title={words.loop}
        aria-pressed={loop}
        onClick={() => store.setState({ loop: !loop })}
      >
        <Repeat className="h-4 w-4" aria-hidden />
      </button>
      <span ref={readoutRef} className="w-40 shrink-0 text-center font-mono text-sm text-[var(--ui-text-secondary)] tabular-nums" data-layout-studio-timecode />
      <div style={STUDIO_TIMELINE_TRACKS_STYLE}>
      <input
        ref={scrubberRef}
        type="range"
        min={0}
        max={lastFrame}
        step={1}
        defaultValue={0}
        aria-label={film ? words.filmScrubber : words.scrubber}
        className="ui-focus-ring h-12 w-full min-w-0 cursor-pointer rounded-full"
        style={SCRUBBER_STYLE}
        onInput={(event) => {
          // Scrubbing moves the playhead only: it is not an edit, so nothing but the clock changes.
          setLayoutStudioClock(store, { playing: false, time: Math.min(Number(event.currentTarget.value) / fps, duration) });
        }}
        data-layout-studio-scrubber
      />
      <LayoutCueStrip />
      <LayoutMarkLane />
      <LayoutTimedBars />
      </div>
      </div>
      {shooting ? <LayoutFilmStrip /> : null}
      </Surface>
    </div>
  );
}
