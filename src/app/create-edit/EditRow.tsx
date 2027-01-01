'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ArrowRightToLine, Captions, Image as ImageIcon, Layers, Music, Plus, Rewind, Scissors, Snowflake, Type, VolumeX } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { nextPlace, type RowPlace } from '@/lib/video-edit-row-place';
import type { VideoEditLayer, VideoEditSound, VideoEditText } from '@/lib/video-edit-doc';
import { handLed } from '@/lib/video-edit-keys';
import { endReach, endReachOut, rulerMarks, seamReach, shotSays, stackBars, type LaneBar } from '@/lib/video-edit-lanes';
import { levelsInFilm, moveLevel, putLevel } from '@/lib/video-edit-moments';
import { addText, holdAt, moveHung, moveShot, reachSound, setSound, splitShotAt, trimItem, trimShot, VIDEO_EDIT_CAPTION, VIDEO_EDIT_TITLE } from '@/lib/video-edit-ops';
import {
  beatsOf, editClock, fitRow, layOutRow, onPicture, rowFrom, shotVolumeAt, snapMarks, snapTime, soundSourceTime, soundTime, soundVolumeAt, sourceTime, type PlacedItem, type PlacedShot, type RowTile, type RowView, type VideoEditRow,
} from '@/lib/video-edit-time';
import { asSeen } from '@/lib/video-edit-sources';
import { isHeard, waveBars } from '@/lib/video-edit-wave';
import { withoutStars } from '@/lib/video-edit-frame';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditPlan, useEditPlayer, useEditRoom, useEditSource, useEditStripsVersion, useEditStudio } from '@/lib/use-video-edit';

import { followPointer } from './edit-drag';
import { EditIconButton } from './EditFields';
import {
  LANE_BAR_STYLE, LANE_COLOURS, LANE_HEIGHT, LANE_NAME_ON_WAVE_STYLE, LANE_NAME_STYLE, LEVEL_DOT_MARK_STYLE, LEVEL_DOT_STYLE, LEVEL_LINE_STYLE, OWN_SOUND_HANDLE_STYLE, OWN_SOUND_LABEL_STYLE, OWN_SOUND_REACH_STYLE, OWN_SOUND_STYLE, ROW_AREA_STYLE, ROW_DROP_STYLE, ROW_END_TILE_STYLE, ROW_FILMING_STYLE, ROW_HANDLE_GRIP_STYLE, ROW_HANDLE_STYLE, ROW_HEIGHT, ROW_HEIGHT_WITH_SOUND, ROW_LABEL_STYLE, ROW_MARK_STYLE, ROW_NUMBER_STYLE, ROW_PAD,
  ROW_PLAYHEAD_STYLE, ROW_PLAYHEAD_TOP_STYLE, ROW_RULER_STYLE, ROW_SCROLL_STYLE, ROW_SEAM_BUTTON_STYLE, ROW_SEAM_MARK_STYLE, ROW_SEAM_OVER_STYLE, ROW_SEAM_SLIM_STYLE, ROW_SEAM_STYLE, ROW_TILE_RING_STYLE, ROW_TILE_STYLE, ROW_TOOLS_STYLE,
} from './edit-styles';

/** A tool keeps its words on one line. */
const ROW_TOOL = 'shrink-0 whitespace-nowrap';
const words = VIDEO_EDIT_WORDS.row;
const SNAP_PIXELS = 8;
/** The furthest and the nearest the row is looked at, in pixels a second. A film too long for the first is seen whole all the same. */
const [FURTHEST, NEAREST] = [4, 240];
/** From these widths on a shot has its state written on it, and the strip under it "Muted" or "No sound". */
const ROOM_FOR_STATE = 64;
const ROOM_FOR_SOUND = 72;
/** A strip has room for the little picture of a sound that is off, and no words. */
const ROOM_FOR_MARK = 28;
/** Words, a sound or what lies over the film have their name on their strip from this width on. A narrower one is drawn no wider than it was given room for. */
const ROOM_FOR_NAME = 36;
/** The room between two shots a round button needs, and the least a bare plus is drawn in. */
const ROOM_FOR_ROUND = 28;
const ROOM_FOR_PLUS = 9;
/** The corners and the ends of a shot are in keeping with how wide it is drawn. One too narrow for ends a hand can find has none: it is trimmed from nearer, or in the panel. */
const cornerOf = (width: number): number => Math.min(12, Math.round(width / 4));
const handleOf = (width: number): number => (width < 16 ? 0 : endReach(width, 14));
/** Browsers stop drawing on a canvas not much longer than this: what is longer, seen very close, is stretched. */
const LONGEST_CANVAS = 16_000;

/** The pictures along the part of a clip that is used, drawn at their own shape however wide the shot is. A picture held from a clip is that one all along. */
function ShotPictures({ placed, width }: { placed: PlacedShot; width: number }) {
  const { strips } = useEditRoom();
  const { shot, start, end } = placed;
  const state = useEditSource(shot.source);
  const version = useEditStripsVersion();
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const isPicture = shot.media === 'picture' && shot.of === undefined;
  const strip = isPicture ? null : strips.pictures(shot.source, shot.of ?? shot.in, shot.of ?? shot.out);
  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context || !strip) return;
    const down = Math.min(2, window.devicePixelRatio || 1);
    const across = Math.min(down, LONGEST_CANVAS / width);
    element.width = Math.round(width * across);
    element.height = Math.round(ROW_HEIGHT * down);
    const each = (strip.pictureWidth * ROW_HEIGHT * across) / strip.image.height;
    for (let x = 0; x < element.width; x += each) {
      const at = sourceTime(placed, start + Math.min(1, (x + each / 2) / element.width) * (end - start));
      const index = Math.min(strip.count - 1, Math.max(0, Math.floor(((at - strip.from) / strip.seconds) * strip.count)));
      context.drawImage(strip.image, index * strip.pictureWidth, 0, strip.pictureWidth, strip.image.height, x, 0, each + 1, element.height);
    }
  }, [strip, placed, start, end, width, version]);
  const still = isPicture && state.state === 'ready' ? state.url : state.poster;
  return (
    <>
      {still && !strip ? <div aria-hidden style={{ position: 'absolute', inset: 0, backgroundImage: `url("${still}")`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x', opacity: state.state === 'ready' ? 1 : 0.55 }} /> : null}
      {strip ? <canvas ref={canvas} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} /> : null}
    </>
  );
}

interface ShotTileProps {
  tile: RowTile;
  chosen: boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onChoose: () => void;
}

/** A shot in the row: its pictures, its number and length, and whether it is still being filmed. */
function ShotTile({ tile, chosen, onPointerDown, onKeyDown, onChoose }: ShotTileProps) {
  const { shot, index, start, end } = tile.placed;
  const { state } = asSeen(useEditSource(shot.source));
  const wrong = state === 'failed' ? words.failed : state === 'ready' || state === 'loading' || state === 'filming' ? null : words.notHere;
  const said = state === 'filming' ? words.filming : wrong;
  const borderRadius = cornerOf(tile.width);
  const handle = chosen ? handleOf(tile.width) : 0;
  const whole = `${index + 1} · ${VIDEO_EDIT_WORDS.seconds(end - start)}${shot.speed !== 1 ? ` · ${shot.speed}×` : ''}`;
  const marks = (shot.media === 'picture' ? 1 : 0) + (shot.source.back ? 1 : 0);
  const says = shotSays(whole, String(index + 1), marks, tile.width - handle * 2);
  const written = tile.width >= ROOM_FOR_STATE;
  return (
    <button
      type="button"
      className="ui-focus-ring w-full"
      style={{ ...ROW_TILE_STYLE, width: tile.width, borderRadius }}
      aria-pressed={chosen}
      aria-label={words.shot(index + 1, end - start, said)}
      title={words.keys}
      data-edit-shot={shot.id}
      data-edit-state={state}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onClick={(event) => {
        // A press with the hand is the drag's to end; this one is the keyboard's.
        if (event.detail === 0) onChoose();
      }}
    >
      <ShotPictures placed={tile.placed} width={tile.width} />
      {state === 'filming' ? <span className="animate-pulse motion-reduce:animate-none" style={ROW_FILMING_STYLE}>{written ? words.filming : null}</span> : null}
      {wrong ? <span style={{ ...ROW_FILMING_STYLE, color: 'var(--ui-accent-danger)' }}>{written ? wrong : null}</span> : null}
      {says === 'whole' ? (
        <span style={{ ...ROW_LABEL_STYLE, left: handle + 6, maxWidth: tile.width - handle * 2 - 12 }}>
          {shot.media === 'picture' ? shot.of === undefined ? <ImageIcon className="mr-1 inline h-3 w-3" aria-hidden /> : <Snowflake className="mr-1 inline h-3 w-3" aria-label={words.held} /> : null}
          {shot.source.back ? <Rewind className="mr-1 inline h-3 w-3" aria-label={words.back} /> : null}
          {whole}
        </span>
      ) : says === 'number' ? <span style={ROW_NUMBER_STYLE}>{index + 1}</span> : null}
      <span style={{ ...ROW_TILE_RING_STYLE, borderRadius, boxShadow: chosen ? 'inset 0 0 0 2.5px var(--ui-primary)' : wrong && !written ? 'inset 0 0 0 1.5px var(--ui-accent-danger)' : 'inset 0 0 0 1px var(--ui-border-subtle)' }} aria-hidden />
    </button>
  );
}

/** Every bar of a sound's shape and the room after it, in pixels. */
const WAVE_STEP = 3;
/** Beats nearer to each other than this are drawn as fewer. */
const TICK_LEAST = 5;

/** A sound's shape along its strip (video-edit-wave.ts), and its beats as ticks over it. */
function Wave({ bars, width, ink, ticks }: { bars: readonly number[]; width: number; ink: string; ticks?: readonly number[] }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const height = LANE_HEIGHT - 4;
    const down = Math.min(2, window.devicePixelRatio || 1);
    const across = Math.min(down, LONGEST_CANVAS / width);
    element.width = Math.round(width * across);
    element.height = Math.round(height * down);
    context.scale(across, down);
    context.fillStyle = ink;
    bars.forEach((bar, index) => {
      const tall = Math.max(1, bar * (height - 4));
      context.fillRect(index * WAVE_STEP, (height - tall) / 2, WAVE_STEP - 1, tall);
    });
    if (!ticks || ticks.length < 1) return;
    const every = Math.max(1, Math.ceil((TICK_LEAST * ticks.length) / Math.max(1, ticks[ticks.length - 1] - ticks[0])));
    context.fillStyle = '#ffffff';
    ticks.forEach((x, index) => {
      if (index % every === 0) context.fillRect(Math.round(x), 0, 1, 7);
    });
  }, [bars, width, ink, ticks]);
  return <canvas ref={canvas} aria-hidden style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
}

/** What is heard of a sound of its own, each moment under the playhead when it plays. */
function SoundShape({ placed, x, width, row }: { placed: PlacedItem<VideoEditSound>; x: number; width: number; row: VideoEditRow }) {
  const { strips } = useEditRoom();
  const plan = useEditPlan();
  const { item } = placed;
  useEditSource(item.source);
  useEditStripsVersion();
  const peaks = strips.peaks(item.source, item.in, item.out);
  const bars = useMemo(() => {
    if (!peaks) return null;
    const timeAt = (edge: number) => row.timeAt(x + edge * WAVE_STEP);
    return waveBars(peaks, Math.floor(width / WAVE_STEP), (edge) => soundSourceTime(placed, timeAt(edge)), (edge) => soundVolumeAt(plan, placed, timeAt(edge)));
  }, [peaks, plan, placed, x, width, row]);
  const ticks = useMemo(() => (item.beats ? beatsOf(placed).map((beat) => row.xAt(beat) - x) : undefined), [item, placed, row, x]);
  return bars ? <Wave bars={bars} width={width} ink="rgba(103, 214, 167, 0.55)" ticks={ticks} /> : null;
}

/** The volumes set along a sound, as points on its strip: each is pulled up and down, and along. */
function LevelDots({ id, x, width, row }: { id: string; x: number; width: number; row: VideoEditRow }) {
  const { studio } = useEditRoom();
  const doc = useEditDoc();
  const levels = levelsInFilm(doc, id);
  if (levels.length === 0) return null;
  const height = LANE_HEIGHT - 4;
  // Twice as loud is the top of the strip, silence its foot.
  const topOf = (volume: number) => height * (1 - Math.min(2, volume) / 2);
  const placeOf = (time: number) => Math.min(width, Math.max(0, row.xAt(time) - x));
  const line = [`0,${topOf(levels[0].volume)}`, ...levels.map(({ time, volume }) => `${placeOf(time)},${topOf(volume)}`), `${width},${topOf(levels[levels.length - 1].volume)}`].join(' ');
  return (
    <>
      <svg style={LEVEL_LINE_STYLE} width={width} height={height} aria-hidden><polyline points={line} fill="none" stroke="#ffffff" strokeWidth={1.25} opacity={0.75} /></svg>
      {levels.map(({ time, volume }, index) => (
        <div
          key={index}
          title={words.level(`${Math.round(volume * 100)}%`)}
          data-edit-level={index}
          style={{ ...LEVEL_DOT_STYLE, left: placeOf(time), top: topOf(volume) }}
          onPointerDown={(event) => {
            event.stopPropagation();
            const [left, top] = [placeOf(time), topOf(volume)];
            followPointer(event, {
              slack: 2,
              move: (dx, dy) => void studio.change((now) => moveLevel(now, id, index, { time: row.timeAt(x + left + dx), volume: Math.round(Math.min(2, Math.max(0, (1 - (top + dy) / height) * 2)) * 100) / 100 }), { gesture: `level-${id}-${index}`, select: studio.getState().selection }),
              end: () => studio.settle(),
            });
          }}
        >
          <span style={LEVEL_DOT_MARK_STYLE} aria-hidden />
        </div>
      ))}
    </>
  );
}

/** What a clip itself sounds like, right under its pictures: what the model made with it, or what the file came with. Where it was pulled past its shot, that part lies thin under the one beside it. */
function OwnSound({ tile, row, chosen, onPointerDown, onChoose, onReach }: Omit<ShotTileProps, 'onKeyDown'> & { row: VideoEditRow; onReach: (event: ReactPointerEvent<HTMLDivElement>, edge: 'from' | 'to') => void }) {
  const { studio, strips } = useEditRoom();
  const plan = useEditPlan();
  const { placed } = tile;
  const { shot, index } = placed;
  const { state } = useEditSource(shot.source);
  const [start, end] = [Math.max(placed.start, placed.from), Math.min(placed.end, placed.to)];
  const left = placed.from > placed.start ? row.xAt(start) - tile.x : 0;
  const width = Math.max(1, (placed.to < placed.end ? row.endAt(end) - tile.x : tile.width) - left);
  const borderRadius = Math.min(8, cornerOf(width));
  useEditStripsVersion();
  const peaks = strips.peaks(shot.source, shot.in, shot.out);
  const off = shot.muted || shot.volume === 0;
  const bars = useMemo(() => {
    if (!peaks || !isHeard(peaks)) return null;
    const count = Math.floor(width / WAVE_STEP);
    // One that is off is there to be turned on again: drawn as it was made, in grey.
    const timeAt = (edge: number) => start + (edge / count) * (end - start);
    return waveBars(peaks, count, (edge) => soundTime(placed, timeAt(edge)), (edge) => (off ? 1 : shotVolumeAt(plan, placed, timeAt(edge))));
  }, [peaks, plan, placed, start, end, width, off]);
  if (!bars) {
    // Not read yet, or not even filmed: its place is kept. A clip that cannot be shown has none.
    if (!peaks && state !== 'ready' && state !== 'loading' && state !== 'filming') return null;
    return <div data-edit-own-sound={peaks ? 'none' : 'waits'} title={peaks ? words.noSound : undefined} style={{ ...OWN_SOUND_STYLE, width, borderRadius, cursor: 'default', backgroundColor: 'var(--ui-surface-inset)', color: 'var(--ui-text-faint)' }}>{peaks && width >= ROOM_FOR_SOUND ? words.noSound : null}</div>;
  }
  const [heardFrom, heardTo] = [row.xAt(placed.from) - tile.x, row.endAt(placed.to) - tile.x];
  const soundEnd = endReach(heardTo - heardFrom, 7);
  const [before, after] = [row.tiles[index - 1], row.tiles[index + 1]];
  const out = {
    from: before ? endReachOut(tile.x + heardFrom - before.x - before.width, before.width, 7) : 7,
    to: after ? endReachOut(after.x - tile.x - heardTo, after.width, 7) : 7,
  };
  const reaches = off ? [] : [
    ...(placed.from < placed.start ? [{ edge: 'from', x: row.xAt(placed.from), end: tile.x }] : []),
    ...(placed.to > placed.end ? [{ edge: 'to', x: tile.x + tile.width, end: row.endAt(placed.to) }] : []),
  ];
  return (
    <>
      <button
        type="button"
        className="ui-focus-ring"
        aria-pressed={chosen}
        aria-label={words.ownSound(index + 1, off)}
        title={words.ownSoundAbout}
        data-edit-own-sound={off ? 'off' : 'on'}
        style={{ ...OWN_SOUND_STYLE, left, width, borderRadius, padding: width >= ROOM_FOR_SOUND ? OWN_SOUND_STYLE.padding : 0, justifyContent: width >= ROOM_FOR_SOUND ? undefined : 'center', backgroundColor: off ? 'var(--ui-surface-inset)' : LANE_COLOURS.sound, color: off ? 'var(--ui-text-secondary)' : undefined, outline: chosen ? '2px solid var(--ui-primary)' : undefined }}
        onPointerDown={onPointerDown}
        onDoubleClick={(event) => {
          const at = start + ((event.clientX - event.currentTarget.getBoundingClientRect().left) / width) * (end - start);
          studio.change((doc) => putLevel(doc, shot.id, at), { select: { kind: 'own-sound', id: shot.id } });
        }}
        onClick={(event) => {
          if (event.detail === 0) onChoose();
        }}
      >
        <Wave bars={bars} width={width} ink={off ? 'rgba(255, 255, 255, 0.16)' : 'rgba(103, 214, 167, 0.8)'} />
        {off && width >= ROOM_FOR_MARK ? <span style={OWN_SOUND_LABEL_STYLE}><VolumeX className="h-3 w-3 shrink-0" aria-hidden />{width >= ROOM_FOR_SOUND ? words.muted : null}</span> : null}
      </button>
      {reaches.map(({ edge, x, end: to }) => <div key={edge} style={{ ...OWN_SOUND_REACH_STYLE, left: x - tile.x, width: Math.max(2, to - x) }} data-edit-reach={edge} aria-hidden />)}
      {chosen && !off ? (
        <>
          <div style={{ position: 'absolute', left, top: OWN_SOUND_STYLE.top }}><LevelDots id={shot.id} x={tile.x + left} width={width} row={row} /></div>
          {(['from', 'to'] as const).map((edge) => (
            <div
              key={edge}
              title={edge === 'from' ? words.soundStart : words.soundEnd}
              data-edit-reach-handle={edge}
              style={{ ...OWN_SOUND_HANDLE_STYLE, left: edge === 'from' ? heardFrom : heardTo, width: out[edge] + soundEnd, marginLeft: edge === 'from' ? -out.from : -soundEnd }}
              onPointerDown={(event) => onReach(event, edge)}
            >
              <span style={{ ...ROW_HANDLE_GRIP_STYLE, width: '4px', backgroundColor: 'var(--ui-primary)' }} aria-hidden />
            </div>
          ))}
        </>
      ) : null}
    </>
  );
}

/** The way to put something between two shots. Where they stand too near each other for a round button it is a slim mark, and under a hand, or reached with Tab, the round one comes over it. `narrower`: how wide the narrower of the two is. */
function Seam({ next: { shot, index }, x, width, narrower, chosen, onChoose }: { next: PlacedShot; x: number; width: number; narrower: number; chosen: boolean; onChoose: () => void }) {
  const [near, setNear] = useState(false);
  const joined = shot.join.kind !== 'cut';
  const ink = chosen ? { borderColor: 'var(--ui-primary)', color: 'var(--ui-primary)' } : joined ? { backgroundColor: 'var(--ui-text-secondary)', color: 'var(--ui-bg-page)' } : {};
  const slim = width < ROOM_FOR_ROUND;
  const across = slim ? seamReach(width, narrower) : Math.min(36, width - 4);
  return (
    <div style={{ ...ROW_SEAM_STYLE, left: x, width, zIndex: near ? 4 : slim ? 2 : undefined }}>
      <button
        type="button"
        className="ui-focus-ring"
        style={slim ? { ...ROW_SEAM_SLIM_STYLE, width: across } : { ...ROW_SEAM_BUTTON_STYLE, width: across, height: across, ...ink }}
        aria-pressed={chosen}
        aria-label={`${words.seam(index)}${joined ? `, ${VIDEO_EDIT_WORDS.join.kinds[shot.join.kind]}` : ''}`}
        title={words.seam(index)}
        data-edit-seam={shot.id}
        onPointerEnter={() => setNear(true)}
        onPointerLeave={() => setNear(false)}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) setNear(true);
        }}
        onBlur={() => setNear(false)}
        onClick={onChoose}
      >
        {slim ? (
          // Both are there all the time: a press that begins on one that is then taken away is no press.
          <>
            {width >= ROOM_FOR_PLUS && !joined ? <Plus size={Math.min(12, width)} className="shrink-0" color={chosen ? 'var(--ui-primary)' : 'var(--ui-text-secondary)'} aria-hidden />
              : <span style={{ ...ROW_SEAM_MARK_STYLE, width: Math.max(2, Math.min(4, width - 2)), backgroundColor: chosen ? 'var(--ui-primary)' : joined ? 'var(--ui-text-secondary)' : 'var(--ui-border-strong)' }} aria-hidden />}
            <span style={{ ...ROW_SEAM_OVER_STYLE, ...ink, visibility: near ? 'visible' : 'hidden' }} aria-hidden><Plus className="h-3 w-3" /></span>
          </>
        ) : <Plus className={across < 30 ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden />}
      </button>
    </div>
  );
}

/** What a strip is called, with how it stands where its file is not here: still being made, never made, or missing. One with no room for that is hatched. */
function SourcedName({ item, name, named }: { item: VideoEditLayer | VideoEditSound; name: string; named: boolean }) {
  const { state } = useEditSource(item.source);
  const making = state === 'filming';
  const said = making ? words.making : state === 'failed' ? words.notMade : state === 'ready' || state === 'loading' ? null : words.notHere;
  return (
    <>
      {making || (said && !named) ? <span style={ROW_FILMING_STYLE} aria-hidden /> : null}
      <span
        className={!named ? 'sr-only' : making ? 'animate-pulse motion-reduce:animate-none' : undefined}
        style={!named ? undefined : 'role' in item ? { ...LANE_NAME_STYLE, ...LANE_NAME_ON_WAVE_STYLE } : LANE_NAME_STYLE}
        data-edit-state={state}
      >
        {said ? <span style={{ color: making ? 'var(--ui-primary-strong)' : 'var(--ui-accent-danger)', fontWeight: 600 }}>{said}{' · '}</span> : null}
        {name}
      </span>
    </>
  );
}

type Hung = PlacedItem<VideoEditText> | PlacedItem<VideoEditLayer> | PlacedItem<VideoEditSound>;

export default function EditRow({ onAdd, onAddOver, onAddSound, continueTile }: {
  onAdd: (place: RowPlace) => void;
  onAddOver: () => void;
  onAddSound: () => void;
  /** The tile that films what comes after the last shot, where that is offered. */
  continueTile: ReactNode;
}) {
  const { studio, player } = useEditRoom();
  const plan = useEditPlan();
  const { rate = 30 } = useEditDoc();
  const selection = useEditStudio((state) => state.selection);
  const time = useEditPlayer((state) => state.time);
  const playing = useEditPlayer((state) => state.playing);
  const scroller = useRef<HTMLDivElement | null>(null);
  const [room, setRoom] = useState(1000);
  // The tools' names say more than their pictures: on a small laptop the names stay.
  const tight = room < 900;
  // Null: as close as shows the whole film. From nearer it is one view until somebody zooms again, whatever is cut, moved or trimmed meanwhile.
  const [nearer, setNearer] = useState<RowView | null>(null);
  // The view of the whole film, and how long the row was, from when the end of a shot was taken hold of: it holds still under the hand, and fits again once that is let go.
  const [held, setHeld] = useState<{ view: RowView; full: number } | null>(null);
  const [drop, setDrop] = useState<{ id: string; to: number; dx: number } | null>(null);

  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const endTiles = 116 * (continueTile ? 2 : 1) + 8 * (continueTile ? 2 : 1) + 8;
  const fitted = Math.max(240, room - ROW_PAD * 2 - endTiles);
  const fit = useMemo(() => fitRow(plan, fitted), [plan, fitted]);
  const view = nearer ?? held?.view ?? fit;
  const { scale } = view;
  const furthest = Math.min(FURTHEST, fit.scale);
  const row = useMemo(() => layOutRow(plan, view.scale, view), [plan, view]);
  const marks = useMemo(() => rulerMarks(plan.length, scale), [plan.length, scale]);
  const playhead = ROW_PAD + row.xAt(time);
  const full = ROW_PAD * 2 + row.width + (plan.shots.length > 0 ? endTiles : 0);

  // The row follows the film while it plays, a screenful at a time.
  useEffect(() => {
    const element = scroller.current;
    if (!playing || !element) return;
    if (playhead > element.scrollLeft + element.clientWidth - 60 || playhead < element.scrollLeft) element.scrollLeft = Math.max(0, playhead - 80);
  }, [playing, playhead]);
  useEffect(() => {
    const closer = (event: Event) => {
      const by = (event as CustomEvent<number>).detail;
      setNearer((now) => rowFrom(fit, Math.min(NEAREST, Math.max(furthest, (now ?? fit).scale * by))));
    };
    window.addEventListener('video-edit:closeness', closer);
    return () => window.removeEventListener('video-edit:closeness', closer);
  }, [fit, furthest]);

  const timeAtPointer = (clientX: number): number => {
    const element = scroller.current;
    if (!element) return 0;
    return row.timeAt(clientX - element.getBoundingClientRect().left + element.scrollLeft - ROW_PAD);
  };
  const near = SNAP_PIXELS / scale;

  const bars = (items: readonly Hung[]) => stackBars(items.map((placed) => {
    const x = row.xAt(placed.start);
    return { item: placed, x, width: Math.max(Math.min(18, view.least), row.endAt(placed.end) - x) };
  }));
  const over = bars([...plan.texts, ...plan.layers]);
  const under = bars(plan.sounds);
  const seams = row.tiles.slice(0, -1);
  // A film of still pictures alone has no sound under it, and no room for one.
  const shotsHeight = plan.shots.some(({ shot }) => shot.media === 'clip') ? ROW_HEIGHT_WITH_SOUND : ROW_HEIGHT;

  const shotKeys = (event: KeyboardEvent, tile: RowTile) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    // After a press of the hand the arrows step through the film, as everywhere else.
    if (!event.altKey && handLed()) return;
    const by = event.key === 'ArrowLeft' ? -1 : 1;
    event.preventDefault();
    event.stopPropagation();
    if (event.altKey) {
      studio.change((doc) => moveShot(doc, tile.placed.shot.id, tile.placed.index + by), { select: { kind: 'shot', id: tile.placed.shot.id } });
      return;
    }
    const next = plan.shots[tile.placed.index + by];
    if (!next) return;
    studio.select({ kind: 'shot', id: next.shot.id });
    player.seek(next.start);
    requestAnimationFrame(() => scroller.current?.querySelector<HTMLElement>(`[data-edit-shot="${next.shot.id}"]`)?.focus());
  };

  /** A press chooses the part of the shot it is on, its pictures or its sound; a drag moves both. */
  const dragShot = (event: ReactPointerEvent<HTMLButtonElement>, tile: RowTile, kind: 'shot' | 'own-sound') => {
    const { shot, index } = tile.placed;
    const at = onPicture(timeAtPointer(event.clientX), rate);
    const middle = tile.x + tile.width / 2;
    let to = index;
    followPointer(event, {
      slack: 6,
      move: (dx) => {
        const x = middle + dx;
        to = row.tiles.filter((other) => other.placed.index !== index && other.x + other.width / 2 < x).length;
        setDrop({ id: shot.id, to, dx });
      },
      end: (moved) => {
        setDrop(null);
        if (moved) {
          if (to !== index) studio.change((doc) => moveShot(doc, shot.id, to), { select: { kind: 'shot', id: shot.id } });
          return;
        }
        studio.select({ kind, id: shot.id });
        player.seek(at);
      },
    });
  };

  const trimEdge = (event: ReactPointerEvent, tile: RowTile, edge: 'in' | 'out') => {
    event.stopPropagation();
    const { shot } = tile.placed;
    const long = tile.placed.end - tile.placed.start;
    const asItIs = { view: fit, full };
    player.pause();
    followPointer(event as ReactPointerEvent<HTMLElement>, {
      slack: 1,
      move: (dx) => {
        setHeld(asItIs);
        // As long as a whole number of the film's pictures, so the next cut falls on one.
        const part = Math.max(1 / rate, onPicture(long + ((edge === 'in' ? -dx : dx) * long) / tile.width, rate)) * shot.speed;
        studio.change((doc) => trimShot(doc, shot.id, edge === 'in' ? { in: shot.out - part } : { out: shot.in + part }), { gesture: `trim-${shot.id}-${edge}`, select: { kind: 'shot', id: shot.id } });
        // The picture at the edge that is being moved is what is being chosen.
        const placed = plan.shots.find((candidate) => candidate.shot.id === shot.id);
        const now = studio.getState().doc.shots.find((candidate) => candidate.id === shot.id);
        if (placed && now) player.seek(edge === 'in' ? placed.start : placed.start + (now.out - now.in) / now.speed - 0.02);
      },
      end: () => {
        setHeld(null);
        studio.settle();
      },
    });
  };

  /** Lets a clip's own sound begin before its picture, or go on after it. */
  const reach = (event: ReactPointerEvent<HTMLDivElement>, tile: RowTile, edge: 'from' | 'to') => {
    event.stopPropagation();
    const { shot } = tile.placed;
    const stops = [...snapMarks(plan), player.getState().time];
    followPointer(event, {
      slack: 1,
      move: (_dx, _dy, next) => {
        const to = snapTime(timeAtPointer(next.clientX), stops, near);
        studio.change((doc) => reachSound(doc, shot.id, { [edge]: to }), { gesture: `reach-${shot.id}-${edge}`, select: { kind: 'own-sound', id: shot.id } });
      },
      end: () => studio.settle(),
    });
  };

  const dragItem = (event: ReactPointerEvent<HTMLButtonElement>, bar: LaneBar<Hung>) => {
    const { item, start, end } = bar.item;
    const isSound = 'role' in item;
    const grip = timeAtPointer(event.clientX) - start;
    const at = timeAtPointer(event.clientX);
    const stops = [...snapMarks(plan, item.id), player.getState().time];
    followPointer(event, {
      move: (_dx, _dy, next) => {
        const wanted = Math.max(0, onPicture(timeAtPointer(next.clientX) - grip, rate));
        const long = end - start;
        const byStart = snapTime(wanted, stops, near);
        const byEnd = snapTime(wanted + long, stops, near) - long;
        const to = byStart !== wanted ? byStart : Math.max(0, byEnd);
        studio.change((doc) => (isSound ? setSound(doc, item.id, { at: to }) : moveHung(doc, item.id, to)), { gesture: `move-${item.id}` });
      },
      end: (moved) => {
        studio.settle();
        studio.select({ kind: isSound ? 'sound' : 'words' in item ? 'text' : 'layer', id: item.id });
        if (!moved) player.seek(Math.min(end - 0.01, Math.max(start, at)));
      },
    });
  };

  /** The same by the keyboard: a picture at a time, or a second with Shift. */
  const trimByKeys = (event: KeyboardEvent, bar: LaneBar<Hung>, edge: 'start' | 'end') => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const by = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 1 : 1 / rate);
    studio.change((doc) => trimItem(doc, bar.item.item.id, { [edge]: onPicture(bar.item[edge] + by, rate) }), { gesture: `trim-${bar.item.item.id}-${edge}` });
  };
  const trimBar = (event: ReactPointerEvent, bar: LaneBar<Hung>, edge: 'start' | 'end') => {
    event.stopPropagation();
    const { item } = bar.item;
    const stops = [...snapMarks(plan, item.id), player.getState().time];
    followPointer(event as ReactPointerEvent<HTMLElement>, {
      slack: 1,
      move: (_dx, _dy, next) => {
        const to = snapTime(timeAtPointer(next.clientX), stops, near);
        studio.change((doc) => trimItem(doc, item.id, { [edge]: to }), { gesture: `trim-${item.id}-${edge}` });
      },
      end: () => studio.settle(),
    });
  };

  const lane = (stacked: ReturnType<typeof bars>) => (stacked.lanes === 0 ? null : (
    <div style={{ position: 'relative', height: stacked.lanes * LANE_HEIGHT, margin: '4px 0' }}>
      {stacked.bars.map((bar) => {
        const { item } = bar.item;
        const kind = 'role' in item ? 'sound' as const : 'words' in item ? 'text' as const : 'layer' as const;
        const chosen = selection?.id === item.id;
        const named = bar.width >= ROOM_FOR_NAME;
        const name = 'words' in item ? (item.accent ? withoutStars(item.words) : item.words) : 'name' in item ? item.name : words.over;
        return (
          <div key={item.id} style={{ position: 'absolute', left: ROW_PAD + bar.x, top: bar.lane * LANE_HEIGHT, width: bar.width }}>
            <button
              type="button"
              className="ui-focus-ring"
              aria-pressed={chosen}
              title={name}
              data-edit-bar-item={item.id}
              style={{ ...LANE_BAR_STYLE, width: '100%', padding: named ? LANE_BAR_STYLE.padding : 0, backgroundColor: LANE_COLOURS[kind], outline: chosen ? '2px solid var(--ui-primary)' : undefined }}
              onPointerDown={(event) => dragItem(event, bar)}
              onDoubleClick={(event) => {
                if (kind !== 'sound') return;
                const at = timeAtPointer(event.clientX);
                studio.change((doc) => putLevel(doc, item.id, at), { select: { kind, id: item.id } });
              }}
              onClick={(event) => {
                // By the keyboard: a press of the hand was already heard.
                if (event.detail === 0) {
                  studio.select({ kind, id: item.id });
                  player.seek(bar.item.start);
                }
              }}
            >
              {'role' in item ? <SoundShape placed={bar.item as PlacedItem<VideoEditSound>} x={bar.x} width={bar.width} row={row} /> : null}
              <span className="sr-only">{`${VIDEO_EDIT_WORDS[kind].title}: `}</span>
              {'source' in item ? <SourcedName item={item} name={name} named={named} /> : <span className={named ? undefined : 'sr-only'} style={named ? LANE_NAME_STYLE : undefined}>{name}</span>}
            </button>
            {chosen && kind === 'sound' ? <LevelDots id={item.id} x={bar.x} width={bar.width} row={row} /> : null}
            {chosen ? (['start', 'end'] as const).map((edge) => (
              <div
                key={edge}
                role="slider"
                tabIndex={0}
                aria-label={edge === 'start' ? words.trimStart : words.trimEnd}
                aria-valuemin={0}
                aria-valuemax={plan.length}
                aria-valuenow={bar.item[edge]}
                aria-valuetext={editClock(bar.item[edge])}
                className="ui-focus-ring"
                title={edge === 'start' ? words.trimStart : words.trimEnd}
                data-edit-trim={edge}
                onKeyDown={(event) => trimByKeys(event, bar, edge)}
                onKeyUp={() => studio.settle()}
                style={{ position: 'absolute', top: 0, height: LANE_HEIGHT - 4, width: 5 + endReach(bar.width, 5), [edge === 'start' ? 'left' : 'right']: '-5px', cursor: 'ew-resize', touchAction: 'none' }}
                onPointerDown={(event) => trimBar(event, bar, edge)}
              />
            )) : null}
          </div>
        );
      })}
    </div>
  ));

  const addWords = (style: typeof VIDEO_EDIT_TITLE, said: string) => {
    player.pause();
    studio.change((doc) => addText(doc, player.getState().time, said, style));
  };

  return (
    <section style={ROW_AREA_STYLE} aria-label={words.label} data-edit-row>
      <div style={ROW_TOOLS_STYLE}>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Plus} iconPosition="start" onClick={() => onAdd(nextPlace(studio))}>{words.addClips}</Button>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Type} iconPosition="start" onClick={() => addWords(VIDEO_EDIT_TITLE, VIDEO_EDIT_WORDS.text.first)}>{words.words}</Button>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Captions} iconPosition="start" onClick={() => addWords(VIDEO_EDIT_CAPTION, VIDEO_EDIT_WORDS.text.caption)}>{words.caption}</Button>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Music} iconPosition="start" onClick={onAddSound}>{words.sound}</Button>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Layers} iconPosition="start" onClick={onAddOver}>{words.over}</Button>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Scissors} iconPosition="start" onClick={() => void studio.change((doc) => splitShotAt(doc, player.getState().time))}>{words.split}</Button>
        <Button variant="ghost" className={ROW_TOOL} icon={tight ? undefined : Snowflake} iconPosition="start" onClick={() => void studio.change((doc) => holdAt(doc, player.getState().time))}>{words.hold}</Button>
        <div className="min-w-0 flex-1" />
        {/* On a narrow window the tools need its room; + and - do the same. */}
        <div className="hidden xl:flex">
          <input
            type="range"
            min={Math.log(furthest)}
            max={Math.log(NEAREST)}
            step={0.01}
            value={Math.log(scale)}
            aria-label={words.zoom}
            title={words.zoom}
            className="ui-focus-ring"
            style={{ width: '7rem', accentColor: 'var(--ui-text-secondary)' }}
            onChange={(event) => setNearer(rowFrom(fit, Math.exp(Number(event.currentTarget.value))))}
          />
        </div>
        <EditIconButton icon={ArrowRightToLine} label={words.fit} pressed={nearer === null} onClick={() => setNearer(null)} />
      </div>
      <div ref={scroller} style={ROW_SCROLL_STYLE} data-edit-scroller>
        <div
          // A row that is scrolled to its end would be pulled back as it gets shorter.
          style={{ position: 'relative', width: Math.max(full, room, held?.full ?? 0), minHeight: ROW_HEIGHT + 34 }}
          onPointerDown={(event) => {
            // The room between things chooses none of them, and the panel then speaks of the whole film.
            if ((event.target as Element).closest('button, [data-edit-ruler], [data-edit-trim], [data-edit-level], [data-edit-reach-handle]')) return;
            // What was typed in the panel is taken before the panel goes.
            if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
            studio.select(null);
          }}
        >
          <div
            style={ROW_RULER_STYLE}
            data-edit-ruler
            onPointerDown={(event) => {
              player.pause();
              player.seek(onPicture(timeAtPointer(event.clientX), rate));
              followPointer(event, { slack: 0, move: (_dx, _dy, next) => player.seek(snapTime(onPicture(timeAtPointer(next.clientX), rate), snapMarks(plan), near / 2)), end: () => {} });
            }}
          >
            {marks.map((mark) => <span key={mark} style={{ ...ROW_MARK_STYLE, left: ROW_PAD + row.xAt(mark) + 3 }} aria-hidden>{editClock(mark).slice(0, -2)}</span>)}
          </div>
          {lane(over)}
          <div style={{ position: 'relative', height: shotsHeight }} data-edit-own-keys>
            {row.tiles.map((tile) => {
              const { shot, start } = tile.placed;
              const chosen = selection?.kind === 'shot' && selection.id === shot.id;
              const moving = drop?.id === shot.id;
              const corner = cornerOf(tile.width);
              const heard = selection?.kind === 'own-sound' && selection.id === shot.id;
              // A sound that lies under the shot beside it is drawn over that one's.
              const past = tile.placed.from < start || tile.placed.to > tile.placed.end;
              return (
                <div key={shot.id} style={{ position: 'absolute', left: ROW_PAD + tile.x, top: 0, width: tile.width, height: ROW_HEIGHT, transform: moving ? `translateX(${drop.dx}px)` : undefined, zIndex: moving ? 5 : heard ? 3 : past ? 2 : 1, opacity: moving ? 0.85 : 1 }}>
                  <ShotTile
                    tile={tile}
                    chosen={chosen}
                    onPointerDown={(event) => dragShot(event, tile, 'shot')}
                    onKeyDown={(event) => shotKeys(event, tile)}
                    onChoose={() => {
                      studio.select({ kind: 'shot', id: shot.id });
                      player.seek(start);
                    }}
                  />
                  {shot.media === 'clip' ? (
                    <OwnSound
                      tile={tile}
                      row={row}
                      chosen={heard}
                      onReach={(event, edge) => reach(event, tile, edge)}
                      onPointerDown={(event) => dragShot(event, tile, 'own-sound')}
                      onChoose={() => {
                        studio.select({ kind: 'own-sound', id: shot.id });
                        player.seek(start);
                      }}
                    />
                  ) : null}
                  {chosen && !moving && handleOf(tile.width) > 0 ? (['in', 'out'] as const).map((edge) => (
                    <div
                      key={edge}
                      title={edge === 'in' ? words.trimStart : words.trimEnd}
                      data-edit-trim={edge}
                      style={{ ...ROW_HANDLE_STYLE, width: handleOf(tile.width), [edge === 'in' ? 'left' : 'right']: 0, borderRadius: edge === 'in' ? `${corner}px 0 0 ${corner}px` : `0 ${corner}px ${corner}px 0` }}
                      onPointerDown={(event) => trimEdge(event, tile, edge)}
                    >
                      <span style={ROW_HANDLE_GRIP_STYLE} aria-hidden />
                    </div>
                  )) : null}
                </div>
              );
            })}
            {drop ? null : seams.map((tile) => {
              const next = row.tiles[tile.placed.index + 1];
              const { shot, start } = next.placed;
              const x = tile.x + tile.width;
              return (
                <Seam
                  key={shot.id}
                  next={next.placed}
                  x={ROW_PAD + x}
                  width={next.x - x}
                  narrower={Math.min(tile.width, next.width)}
                  chosen={selection?.kind === 'join' && selection.id === shot.id}
                  onChoose={() => {
                    player.pause();
                    studio.select({ kind: 'join', id: shot.id });
                    player.seek(start);
                  }}
                />
              );
            })}
            {drop ? <div style={{ ...ROW_DROP_STYLE, height: shotsHeight + 6, left: ROW_PAD + dropPlace(row.tiles, drop, view.seam) }} aria-hidden /> : null}
            {plan.shots.length > 0 && !drop ? (
              <>
                {continueTile ? <div style={{ position: 'absolute', left: ROW_PAD + row.width + 8, top: 0 }}>{continueTile}</div> : null}
                <button
                  type="button"
                  className="ui-focus-ring"
                  style={{ ...ROW_END_TILE_STYLE, left: ROW_PAD + row.width + 8 + (continueTile ? 124 : 0) }}
                  onClick={() => onAdd('end')}
                  data-edit-add
                >
                  <Plus className="h-4 w-4" aria-hidden />
                  {words.addClips}
                </button>
              </>
            ) : null}
          </div>
          {lane(under)}
          {plan.shots.length > 0 ? (
            <div style={{ ...ROW_PLAYHEAD_STYLE, left: playhead }} aria-hidden data-edit-playhead>
              <div style={ROW_PLAYHEAD_TOP_STYLE} />
            </div>
          ) : null}
        </div>
      </div>
      <div style={{ padding: '0 1rem 0.75rem' }}>
        <Text variant="bodySm" className="text-[var(--ui-text-faint)]">{words.hint}</Text>
      </div>
    </section>
  );
}

/** Where a shot that is being moved would stand, in the row as it is drawn. */
function dropPlace(tiles: readonly RowTile[], drop: { id: string; to: number }, seam: number): number {
  const rest = tiles.filter((tile) => tile.placed.shot.id !== drop.id);
  if (rest.length === 0) return 0;
  const next = rest[drop.to];
  if (!next) return rest[rest.length - 1].x + rest[rest.length - 1].width + seam / 2 - 2;
  return Math.max(-8, next.x - seam / 2 - 2);
}
