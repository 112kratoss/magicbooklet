'use client';

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { Camera, Columns2, LayoutGrid, Maximize, Minimize, Pause, Play, Plus, Repeat, RotateCw, SkipBack, SkipForward } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { VIDEO_EDIT_ASPECTS, type VideoEditArea, type VideoEditLayer, type VideoEditText } from '@/lib/video-edit-doc';
import { editFileNameOf } from '@/lib/video-edit-export-plan';
import { placeLayer, placeSeen, placeShot } from '@/lib/video-edit-frame';
import { placeAt } from '@/lib/video-edit-moments';
import { setShot, setText } from '@/lib/video-edit-ops';
import { placeWords } from '@/lib/video-edit-paint';
import type { EditSelection } from '@/lib/video-edit-studio';
import { editClock, filmPicture, framePlaceAt, layerPlaceAt, moveTime, partOf, shotAt, textPlaceAt, type PlacedItem, type PlacedShot, type VideoEditPlan } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditDoc, useEditPlan, useEditPlayer, useEditRoom, useEditSource, useEditStudio } from '@/lib/use-video-edit';

import { followPointer } from './edit-drag';
import { EditIconButton, useEditWork } from './EditFields';
import EditReference, { type EditCompared } from './EditReference';
import { saveFile } from './edit-save-file';
import { EDIT_AREA_STYLE, EDIT_BOX_CORNER_STYLE, EDIT_BOX_STYLE, EDIT_CANVAS_STYLE, EDIT_CLOCK_STYLE, EDIT_FILM_STYLE, EDIT_STAGE_NOTE_STYLE, EDIT_STAGE_PAIR_STYLE, EDIT_STAGE_ROOM_BESIDE_STYLE, EDIT_STAGE_ROOM_STYLE, EDIT_STAGE_STYLE, EDIT_TRANSPORT_SIDE_STYLE, EDIT_TRANSPORT_STYLE, EDIT_TRANSPORT_TIGHT_SIDE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.stage;
/** Narrower than this, in page pixels, the buttons under the film are smaller and carry no words. */
const TIGHT = 580;

/** Somewhere to measure words without drawing them. */
let measuring: CanvasRenderingContext2D | null = null;
const measureContext = () => (measuring ??= document.createElement('canvas').getContext('2d'));

/** The size a film of this shape has in a room, in page pixels, and how wide that room is. */
function useFilmSize(ratio: number): { room: RefObject<HTMLDivElement | null>; width: number; height: number; across: number } {
  const room = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0, across: 0 });
  useLayoutEffect(() => {
    const element = room.current;
    if (!element) return;
    const measure = () => {
      const { clientWidth, clientHeight } = element;
      const width = Math.min(clientWidth, clientHeight * ratio);
      setSize({ width: Math.floor(width), height: Math.floor(width / ratio), across: clientWidth });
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
  const { studio, player, siteFamily } = useEditRoom();
  // What moves along the film stands where it does at this moment, and is set down for this moment.
  const time = useEditPlayer((state) => state.time);
  const { item, start, end } = placed;
  const isText = 'words' in item;
  const source = useEditSource('source' in item ? item.source : { kind: 'file', id: item.id, name: '', type: 'image/png', bytes: 1 });
  let box: { x: number; y: number; width: number; height: number; turn: number };
  // What is dragged is the whole of it, though its sides may be cut and the box stand round what is left.
  let whole: { x: number; y: number };
  let size: number;
  if (isText) {
    const context = measureContext();
    if (!context) return null;
    const stands = { ...item, ...textPlaceAt({ item, start, end }, time) };
    const block = placeWords(context, stands, { width, height }, siteFamily);
    size = stands.size;
    box = { x: block.x, y: block.y, width: block.width + 16, height: block.height + 8, turn: 0 };
    whole = box;
  } else {
    if (source.state !== 'ready') return null;
    const stands = layerPlaceAt({ item, start, end }, time);
    whole = placeLayer(stands, source, { width, height });
    const seen = placeSeen(placeLayer(stands, source, { width, height }), source, item.crop);
    size = stands.width;
    box = { x: seen.x, y: seen.y, width: seen.width, height: seen.height, turn: stands.turn };
  }
  const place = (patch: { x?: number; y?: number; size?: number; width?: number }) => studio.change((doc) => {
    if (!isText) return placeAt(doc, item.id, player.getState().time, { layer: { x: patch.x, y: patch.y, width: patch.width } });
    // How wide its lines may be is the words' own, wherever they stand.
    const { width: wide, ...where } = patch;
    const put = placeAt(doc, item.id, player.getState().time, { text: where });
    return put.ok && wide !== undefined ? setText(put.doc, item.id, { width: wide }) : put;
  }, { gesture: 'held-box' });
  // Near the middle of the film it settles on the middle.
  const settle = (value: number) => (Math.abs(value - 0.5) < 0.012 ? 0.5 : value);
  return (
    <div
      style={{ ...EDIT_BOX_STYLE, left: box.x - box.width / 2, top: box.y - box.height / 2, width: box.width, height: box.height, transform: box.turn ? `rotate(${box.turn}deg)` : undefined }}
      title={words.move}
      data-edit-held={item.id}
      onPointerDown={(event) => {
        event.stopPropagation();
        followPointer(event, { move: (dx, dy) => place({ x: settle((whole.x + dx) / width), y: settle((whole.y + dy) / height) }), end: () => studio.settle(), slack: 2 });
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
              place(isText ? { size: size * larger, width: Math.min(1, item.width * Math.max(1, larger)) } : { width: size * larger });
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

/** What is played over and over: what is chosen, a join with a little on either side of it, or the whole film. */
function partToLoop(plan: VideoEditPlan, selection: EditSelection): { start: number; end: number } {
  const shot = plan.shots.find((placed) => placed.shot.id === selection?.id);
  if (shot && selection?.kind === 'join') return { start: Math.max(0, shot.start - 1), end: Math.min(plan.length, shot.start + shot.join + 1) };
  return shot ?? [...plan.texts, ...plan.layers, ...plan.sounds].find((placed) => placed.item.id === selection?.id) ?? { start: 0, end: plan.length };
}

/** Where the film is and how long it is, by the clock or counted in its pictures: a press goes from one to the other. */
function Clock({ time, length, rate, tight }: { time: number; length: number; rate: number; tight: boolean }) {
  const [counted, setCounted] = useState(false);
  const all = Math.round(length * rate);
  return (
    <button type="button" className="ui-focus-ring" style={EDIT_CLOCK_STYLE} title={counted ? words.timed : words.counted} aria-label={counted ? words.timed : words.counted} onClick={() => setCounted(!counted)}>
      <Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">
        <span data-edit-clock={counted ? 'pictures' : 'time'}>{counted ? words.picture(Math.min(Math.max(1, all), filmPicture(time, rate))) : editClock(time)}</span>
      </Text>
      {tight ? null : <Text as="span" variant="bodySm"> / {counted ? all : editClock(length)}</Text>}
    </button>
  );
}

/** The oval of the chosen shot's colour, over the film: dragged by its middle or its corner, whichever way round its clip lies. */
function AreaBox({ here, area, width, height }: { here: PlacedShot; area: VideoEditArea; width: number; height: number }) {
  const { studio } = useEditRoom();
  const time = useEditPlayer((state) => state.time);
  const source = useEditSource(here.shot.source);
  if (source.state !== 'ready') return null;
  const at = placeShot({ ...here.shot.frame, ...framePlaceAt(here, time) }, source, { width, height }, partOf(here, moveTime(here, time)));
  const put = (patch: Partial<VideoEditArea>) => studio.change((doc) => setShot(doc, here.shot.id, { look: { area: { ...area, ...patch } } }), { gesture: 'area-box' });
  // A hand's way over the film, as a way across the clip's own picture.
  const follow = (event: ReactPointerEvent<HTMLElement>, move: (across: number, down: number) => void) => {
    event.stopPropagation();
    followPointer(event, {
      move: (dx, dy) => {
        const [cos, sin] = [Math.cos(at.turn), Math.sin(at.turn)];
        move(((dx * cos + dy * sin) * (at.flip ? -1 : 1)) / at.width, (dy * cos - dx * sin) / at.height);
      },
      end: () => studio.settle(),
      slack: 2,
    });
  };
  const share = (part: number) => `${part * 100}%`;
  return (
    <div style={{ position: 'absolute', left: at.x - at.width / 2, top: at.y - at.height / 2, width: at.width, height: at.height, transform: `rotate(${at.turn}rad) scaleX(${at.flip ? -1 : 1})`, pointerEvents: 'none' }}>
      <div
        style={{ ...EDIT_AREA_STYLE, left: share(area.x - area.width / 2), top: share(area.y - area.height / 2), width: share(area.width), height: share(area.height) }}
        title={words.move}
        data-edit-area
        onPointerDown={(event) => follow(event, (across, down) => put({ x: area.x + across, y: area.y + down }))}
      >
        <div style={EDIT_BOX_CORNER_STYLE} title={words.resize} onPointerDown={(event) => follow(event, (across, down) => put({ width: area.width + 2 * across, height: area.height + 2 * down }))} />
      </div>
    </div>
  );
}

export default function EditStage({ onAdd, onPictures, onCompare, reference }: { onAdd: () => void; onPictures: () => void; onCompare: () => void; reference: EditCompared | null }) {
  const room = useEditRoom();
  const { player, studio, media } = room;
  const doc = useEditDoc();
  const plan = useEditPlan();
  const time = useEditPlayer((state) => state.time);
  const playing = useEditPlayer((state) => state.playing);
  const waiting = useEditPlayer((state) => state.waiting);
  const selection = useEditStudio((state) => state.selection);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const whole = useRef<HTMLDivElement | null>(null);
  const { room: stageRoom, width, height, across } = useFilmSize(VIDEO_EDIT_ASPECTS[doc.aspect]);
  // The buttons have the whole width, whatever is beside the film.
  const tight = across > 0 && across * (reference ? 2 : 1) < TIGHT;
  const side = tight ? EDIT_TRANSPORT_TIGHT_SIDE_STYLE : EDIT_TRANSPORT_SIDE_STYLE;
  const [isFull, setFull] = useState(false);
  const [looping, setLooping] = useState(false);
  const { busy, run } = useEditWork<'keep'>();
  const { rate = 30 } = doc;

  useEffect(() => {
    player.loop(looping ? partToLoop(plan, selection) : null);
  }, [player, looping, plan, selection]);
  useEffect(() => {
    // Turned on, it plays at once: that is what it was pressed for.
    const turn = () => {
      setLooping(!looping);
      if (looping || player.getState().playing) return;
      player.loop(partToLoop(plan, selection));
      player.play();
    };
    window.addEventListener('video-edit:loop', turn);
    return () => window.removeEventListener('video-edit:loop', turn);
  }, [player, looping, plan, selection]);
  const keep = () => run('keep', async () => {
    player.pause();
    const at = player.getState().time;
    const picture = await (await media()).pictureAt(studio.getState().doc, at, fileOfRoom(room), room.siteFamily);
    if (!picture) throw new Error('Nothing was drawn.');
    saveFile(picture, editFileNameOf(`${studio.getState().doc.name} ${filmPicture(at, rate)}`, 'png'));
    pushToast({ tone: 'success', message: words.kept });
  }, () => pushToast({ tone: 'error', message: words.notKept }));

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
  const area = !playing && selection?.kind === 'shot' && here?.shot.id === selection.id ? here.shot.look.area : undefined;
  return (
    <section ref={whole} style={EDIT_STAGE_STYLE} aria-label={words.label} data-edit-stage>
      <div style={EDIT_STAGE_PAIR_STYLE}>
        <div ref={stageRoom} style={reference ? EDIT_STAGE_ROOM_BESIDE_STYLE : EDIT_STAGE_ROOM_STYLE}>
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
            {area && here ? <AreaBox here={here} area={area} width={width} height={height} /> : null}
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
        {reference ? <EditReference key={reference.source.id} reference={reference} onClose={onCompare} /> : null}
      </div>
      <div style={EDIT_TRANSPORT_STYLE}>
        <div style={side}><Clock time={time} length={plan.length} rate={rate} tight={tight} /></div>
        <div className="flex flex-1 items-center justify-center gap-1">
          <EditIconButton icon={SkipBack} label={words.toStart} small={tight} onClick={() => player.seek(0)} />
          {tight ? (
            <EditIconButton icon={playing ? Pause : Play} label={playing ? words.pause : words.play} small disabled={empty} onClick={() => (playing ? player.pause() : player.play())} />
          ) : (
            <Button variant="secondary" icon={playing ? Pause : Play} iconPosition="start" disabled={empty} onClick={() => (playing ? player.pause() : player.play())} className="min-w-28">
              {playing ? words.pause : words.play}
            </Button>
          )}
          <EditIconButton icon={SkipForward} label={words.next} small={tight} onClick={() => player.seek(plan.shots.find((placed) => placed.start > time + 0.01)?.start ?? plan.length)} />
          <EditIconButton icon={Repeat} label={words.loop} small={tight} pressed={looping} disabled={empty} onClick={() => window.dispatchEvent(new CustomEvent('video-edit:loop'))} />
        </div>
        <div style={{ ...side, justifyContent: 'flex-end' }}>
          <EditIconButton icon={Camera} label={words.keep} small={tight} disabled={empty || busy !== null} onClick={keep} />
          <EditIconButton icon={LayoutGrid} label={words.all} small={tight} disabled={empty} onClick={onPictures} />
          <EditIconButton icon={Columns2} label={words.compare} small={tight} pressed={reference !== null} disabled={empty} onClick={onCompare} />
          <EditIconButton
            icon={isFull ? Minimize : Maximize}
            label={isFull ? words.leaveFull : words.full}
            small={tight}
            onClick={() => void (isFull ? document.exitFullscreen() : whole.current?.requestFullscreen?.())?.catch(() => {})}
          />
        </div>
      </div>
    </section>
  );
}
