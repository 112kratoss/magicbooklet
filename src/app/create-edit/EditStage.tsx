'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Maximize, Minimize, Pause, Play, Plus, RotateCw, SkipBack, SkipForward } from 'lucide-react';

import { Button, IconButton, Text } from '@/components/DesignSystem';
import { VIDEO_EDIT_ASPECTS, type VideoEditLayer, type VideoEditText } from '@/lib/video-edit-doc';
import { placeLayer } from '@/lib/video-edit-frame';
import { setLayer, setText } from '@/lib/video-edit-ops';
import { placeWords } from '@/lib/video-edit-paint';
import { editClock, shotAt, type PlacedItem } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditPlan, useEditPlayer, useEditRoom, useEditSource, useEditStudio } from '@/lib/use-video-edit';

import { followPointer } from './edit-drag';
import { EDIT_BOX_CORNER_STYLE, EDIT_BOX_STYLE, EDIT_CANVAS_STYLE, EDIT_CLOCK_STYLE, EDIT_FILM_STYLE, EDIT_STAGE_NOTE_STYLE, EDIT_STAGE_ROOM_STYLE, EDIT_STAGE_STYLE, EDIT_TRANSPORT_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.stage;

/** Somewhere to measure words without drawing them. */
let measuring: CanvasRenderingContext2D | null = null;
const measureContext = () => (measuring ??= document.createElement('canvas').getContext('2d'));

/** The size a film of this shape has in a room, in page pixels. */
function useFilmSize(ratio: number): { room: RefObject<HTMLDivElement | null>; width: number; height: number } {
  const room = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = room.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth, clientHeight } = element;
      const width = Math.min(clientWidth, clientHeight * ratio);
      setSize({ width: Math.floor(width), height: Math.floor(width / ratio) });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ratio]);
  return { room, ...size };
}

/** The box around the words or the picture that is chosen: dragged it moves it, by its corner it makes it larger. */
function HeldBox({ placed, width, height }: { placed: PlacedItem<VideoEditText> | PlacedItem<VideoEditLayer>; width: number; height: number }) {
  const { studio, siteFamily } = useEditRoom();
  const { item } = placed;
  const isText = 'words' in item;
  const source = useEditSource('source' in item ? item.source : { kind: 'file', id: item.id, name: '', type: 'image/png', bytes: 1 });
  let box: { x: number; y: number; width: number; height: number; turn: number };
  if (isText) {
    const context = measureContext();
    if (!context) return null;
    const block = placeWords(context, item, { width, height }, siteFamily);
    box = { x: block.x, y: block.y, width: block.width + 16, height: block.height + 8, turn: 0 };
  } else {
    if (source.state !== 'ready') return null;
    const at = placeLayer(item, source, { width, height });
    box = { x: at.x, y: at.y, width: at.width, height: at.height, turn: item.turn };
  }
  const change = (patch: { x?: number; y?: number; size?: number; width?: number }) => studio.change(
    (doc) => (isText ? setText(doc, item.id, patch) : setLayer(doc, item.id, { x: patch.x, y: patch.y, width: patch.width })),
    { gesture: 'held-box' },
  );
  // Near the middle of the film it settles on the middle.
  const settle = (value: number) => (Math.abs(value - 0.5) < 0.012 ? 0.5 : value);
  return (
    <div
      style={{ ...EDIT_BOX_STYLE, left: box.x - box.width / 2, top: box.y - box.height / 2, width: box.width, height: box.height, transform: box.turn ? `rotate(${box.turn}deg)` : undefined }}
      title={words.move}
      data-edit-held={item.id}
      onPointerDown={(event) => {
        event.stopPropagation();
        followPointer(event, { move: (dx, dy) => change({ x: settle(item.x + dx / width), y: settle(item.y + dy / height) }), end: () => studio.settle(), slack: 2 });
      }}
    >
      <div
        style={EDIT_BOX_CORNER_STYLE}
        title={words.resize}
        onPointerDown={(event) => {
          event.stopPropagation();
          followPointer(event, {
            move: (dx, dy) => {
              const larger = Math.max(0.1, 1 + (dx / Math.max(20, box.width) + dy / Math.max(20, box.height)));
              change(isText ? { size: item.size * larger, width: Math.min(1, item.width * Math.max(1, larger)) } : { width: item.width * larger });
            },
            end: () => studio.settle(),
            slack: 2,
          });
        }}
      />
    </div>
  );
}

/** What is wrong with the clip under the playhead, said over the film with what can be done about it. */
function ClipNote({ shotId }: { shotId: string }) {
  const { sources, files } = useEditRoom();
  const shot = useEditStudio((state) => state.doc.shots.find((candidate) => candidate.id === shotId) ?? null);
  const state = useEditSource(shot?.source ?? { kind: 'file', id: shotId, name: '', type: 'image/png', bytes: 1 });
  const input = useRef<HTMLInputElement | null>(null);
  const [other, setOther] = useState(false);
  if (!shot || state.state === 'ready') return null;
  const { source } = shot;
  return (
    <div style={EDIT_STAGE_NOTE_STYLE} role="status" data-edit-clip={state.state}>
      <Text as="p" variant="bodySm" className="text-[var(--ui-text-primary)]">
        {other ? words.notThatFile : words.states[state.state]}
        {state.state === 'elsewhere' && state.name ? `: ${state.name}` : ''}
        {state.state === 'loading' && state.part > 0 ? ` ${Math.round(state.part * 100)}%` : ''}
      </Text>
      {state.state === 'offline' ? <Button variant="secondary" icon={RotateCw} iconPosition="start" onClick={() => sources.retry(source)}>{words.retry}</Button> : null}
      {state.state === 'elsewhere' && source.kind === 'file' ? (
        <>
          <Button variant="secondary" onClick={() => input.current?.click()}>{words.findFile}</Button>
          <input
            ref={input}
            type="file"
            hidden
            accept={`${source.type.split('/')[0]}/*`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (!file) return;
              // The same file, by its size: another would put another clip under this one's cuts.
              if (file.size !== source.bytes) {
                setOther(true);
                return;
              }
              setOther(false);
              void files.keepAs(source, file).then(() => sources.retry(source), () => sources.retry(source));
            }}
          />
        </>
      ) : null}
    </div>
  );
}

export default function EditStage({ onAdd }: { onAdd: () => void }) {
  const { player } = useEditRoom();
  const doc = useEditDoc();
  const plan = useEditPlan();
  const time = useEditPlayer((state) => state.time);
  const playing = useEditPlayer((state) => state.playing);
  const waiting = useEditPlayer((state) => state.waiting);
  const selection = useEditStudio((state) => state.selection);
  const { studio } = useEditRoom();
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const whole = useRef<HTMLDivElement | null>(null);
  const { room, width, height } = useFilmSize(VIDEO_EDIT_ASPECTS[doc.aspect]);
  const [isFull, setFull] = useState(false);

  useEffect(() => {
    player.attach(canvas.current);
    return () => player.attach(null);
  }, [player]);
  useEffect(() => {
    // Drawn at the screen's own pixels, but never at more than the film has.
    const scale = Math.min(window.devicePixelRatio || 1, 2, 1920 / Math.max(1, width, height));
    if (width > 0) player.resize(width * scale, height * scale);
  }, [player, width, height]);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === whole.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const here = shotAt(plan, time);
  const empty = doc.shots.length === 0;
  const onNow = [...plan.texts, ...plan.layers].filter((placed) => time >= placed.start && time < placed.end);
  const held = !playing && selection ? onNow.find((placed) => placed.item.id === selection.id) : undefined;
  return (
    <section ref={whole} style={EDIT_STAGE_STYLE} aria-label={words.label} data-edit-stage>
      <div ref={room} style={EDIT_STAGE_ROOM_STYLE}>
        <div style={{ ...EDIT_FILM_STYLE, width, height, visibility: width > 0 ? 'visible' : 'hidden' }}>
          <canvas
            ref={canvas}
            style={EDIT_CANVAS_STYLE}
            data-edit-film
            onClick={() => {
              if (empty) return;
              if (selection && (selection.kind === 'text' || selection.kind === 'layer')) studio.select(here ? { kind: 'shot', id: here.shot.id } : null);
              else if (playing) player.pause();
              else player.play();
            }}
          />
          {held ? <HeldBox key={held.item.id} placed={held} width={width} height={height} /> : null}
          {empty ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <Text as="h2" variant="cardTitle">{words.empty.title}</Text>
              <Text variant="bodySm" className="max-w-sm">{words.empty.body}</Text>
              <Button variant="secondary" icon={Plus} iconPosition="start" onClick={onAdd}>{words.empty.add}</Button>
            </div>
          ) : null}
        </div>
        {here ? <ClipNote key={here.shot.id} shotId={here.shot.id} /> : null}
        {waiting && here ? <span className="sr-only" role="status">{words.waiting}</span> : null}
      </div>
      <div style={EDIT_TRANSPORT_STYLE}>
        <div style={EDIT_CLOCK_STYLE}>
          <Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">
            <span data-edit-clock>{editClock(time)}</span>
          </Text>
          <Text as="span" variant="bodySm"> / {editClock(plan.length)}</Text>
        </div>
        <div className="flex flex-1 items-center justify-center gap-1">
          <IconButton icon={SkipBack} label={words.toStart} onClick={() => player.seek(0)} />
          <Button variant="secondary" icon={playing ? Pause : Play} iconPosition="start" disabled={empty} onClick={() => (playing ? player.pause() : player.play())} className="min-w-28">
            {playing ? words.pause : words.play}
          </Button>
          <IconButton icon={SkipForward} label={words.next} onClick={() => player.seek(plan.shots.find((placed) => placed.start > time + 0.01)?.start ?? plan.length)} />
        </div>
        <div className="flex items-center justify-end" style={{ flex: '0 1 7.5rem', minWidth: '2.75rem' }}>
          <IconButton
            icon={isFull ? Minimize : Maximize}
            label={isFull ? words.leaveFull : words.full}
            onClick={() => void (isFull ? document.exitFullscreen() : whole.current?.requestFullscreen?.())?.catch(() => {})}
          />
        </div>
      </div>
    </section>
  );
}
