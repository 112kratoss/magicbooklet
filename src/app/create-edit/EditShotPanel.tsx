'use client';

import { useId, useRef, useState } from 'react';
import { Copy, Replace, Scissors, Snowflake, Trash2, X } from 'lucide-react';

import { Button, SegmentedControl, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import {
  VIDEO_EDIT_AIRS, VIDEO_EDIT_DRAWN, VIDEO_EDIT_FITS, VIDEO_EDIT_LIMITS, VIDEO_EDIT_MOVES, VIDEO_EDIT_PACES, VIDEO_EDIT_PLAIN_LOOK, VIDEO_EDIT_RAMPS, VIDEO_EDIT_SHAKES, VIDEO_EDIT_TURNS,
  type VideoEditAirKind, type VideoEditArea, type VideoEditDrawn, type VideoEditLook, type VideoEditRamp, type VideoEditShake, type VideoEditShot, type VideoEditTurn,
} from '@/lib/video-edit-doc';
import { airInk, airIsLines } from '@/lib/video-edit-air';
import { VIDEO_EDIT_LOOKS, lookIsPlain } from '@/lib/video-edit-frame';
import { placeAt, splitAtMoments } from '@/lib/video-edit-moments';
import {
  chooseTake, detachSound, drawnForAll, dropTake, duplicateShot, fitForAll, holdAt, lookForAll, reachSound, runSoundUnder, setShot, splitShotAt, stopsUnder, trimShot, turnShot, type ShotPatch,
} from '@/lib/video-edit-ops';
import { takeOutShot } from '@/lib/video-edit-row-place';
import { asSeen, type EditSourceState } from '@/lib/video-edit-sources';
import { stillTrims } from '@/lib/video-edit-still';
import { framePlaceAt, type PlacedShot } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditDoc, useEditListed, useEditPlan, useEditPlayer, useEditRoom, useEditSource, useEditStripsVersion } from '@/lib/use-video-edit';

import { Levels, Moves, VoiceFields } from './EditAlong';
import { filmFormOf, filmPlace, FilmForm, FilmNews, FilmRow, FreshTake, TakeRow, useFilmDesk } from './EditFilm';
import { EditChoice, EditColour, EditSeconds, EditSection, EditSelect, EditSlider, EditSwitch, optionsOf, PanelTitle, percent, signed, times, useEditWork } from './EditFields';
import { EDIT_BETWEEN_STYLE, EDIT_FIELD_PAIR_STYLE, EDIT_PAIR_STYLE, EDIT_STACK_STYLE, EDIT_TIGHT_STACK_STYLE, EDIT_TABS_STYLE, EDIT_TRIO_STYLE, FILM_CARD_STYLE, TAKE_DROP_MARK_STYLE, TAKE_DROP_STYLE, TAKE_TILE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS;
const L = VIDEO_EDIT_LIMITS;
const LOOK_KEYS = ['light', 'contrast', 'colour', 'warmth', 'shadows', 'middle', 'highlights'] as const;
const sameLook = (one: VideoEditLook, other: VideoEditLook): boolean => LOOK_KEYS.every((key) => (one[key] ?? 0) === (other[key] ?? 0));

/** A model often holds the picture it was given before anything moves, and the cut to it shows. Said where it is so, with the trim that takes it out. */
function Holds({ shot }: { shot: VideoEditShot }) {
  const { strips, studio } = useEditRoom();
  useEditSource(shot.source);
  useEditStripsVersion();
  const holds = strips.holds(shot.source);
  const trims = holds && stillTrims(holds, shot);
  return (
    <>
      {(['in', 'out'] as const).map((edge) => {
        const trim = trims?.[edge];
        return trim ? (
          <div key={edge} style={EDIT_BETWEEN_STYLE} data-edit-hold={edge}>
            <Text variant="bodySm">{edge === 'in' ? words.shot.holdsFirst(trim.held) : words.shot.holdsLast(trim.held)}</Text>
            <Button variant="secondary" className="shrink-0" onClick={() => void studio.change((doc) => trimShot(doc, shot.id, { [edge]: trim.to }))}>{words.shot.holdsTrim}</Button>
          </div>
        ) : null;
      })}
    </>
  );
}

function Take({ shot, id, n }: { shot: VideoEditShot; id: string; n: number }) {
  const { studio, sources, filming } = useEditRoom();
  const creation = useEditListed(id);
  const [choosing, setChoosing] = useState(false);
  const inUse = shot.source.id === id;
  const failed = creation?.state === 'failed';
  const gone = creation === null || creation?.state === 'gone';
  const making = creation?.state === 'filming';
  const use = async () => {
    setChoosing(true);
    const ready = asSeen(await sources.settled({ kind: 'creation', id }));
    setChoosing(false);
    if (ready.state !== 'ready') pushToast({ tone: 'error', message: words.stage.states[ready.state] });
    else if (studio.change((doc) => chooseTake(doc, shot.id, id, ready.seconds))) filming.decided(shot.id);
  };
  return (
    <div style={EDIT_TIGHT_STACK_STYLE}>
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          className="ui-focus-ring"
          aria-pressed={inUse}
          aria-label={words.shot.take(n)}
          title={inUse ? words.shot.take(n) : words.shot.useTake(n)}
          disabled={inUse || failed || gone || making || choosing}
          data-edit-take={id}
          style={{ ...TAKE_TILE_STYLE, outline: inUse ? '2.5px solid var(--ui-primary)' : undefined, opacity: choosing || making || failed || gone ? 0.55 : 1 }}
          onClick={() => void use()}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed address that lasts an hour, already small */}
          {creation?.poster ? <img src={creation.poster} alt="" className="h-full w-full object-cover" /> : null}
        </button>
        {inUse || making ? null : (
          <button type="button" className="ui-focus-ring" style={TAKE_DROP_STYLE} aria-label={words.shot.dropTake(n)} title={words.shot.dropTake(n)} onClick={() => void studio.change((doc) => dropTake(doc, shot.id, id))}>
            <span style={TAKE_DROP_MARK_STYLE}><X className="h-3 w-3" aria-hidden /></span>
          </button>
        )}
      </div>
      <Text as="span" variant="bodySm" className="text-center">{failed ? words.row.failed : gone ? words.row.notHere : making ? words.row.filming : words.shot.take(n)}</Text>
    </div>
  );
}

const SHOT_TABS = ['edit', 'sound', 'look', 'ai'] as const;
export type ShotTab = (typeof SHOT_TABS)[number];

/** Everything that can be done to a shot, in four tabs. `tab` is the one that was opened last, for whichever shot. */
export function ShotPanel({ placed, tab, onTab, onReplace }: { placed: PlacedShot; tab: ShotTab; onTab: (tab: ShotTab) => void; onReplace: (shotId: string) => void }) {
  const { studio } = useEditRoom();
  const desk = useFilmDesk();
  const plan = useEditPlan();
  const id = useId();
  const strip = useRef<HTMLDivElement | null>(null);
  const { shot, index } = placed;
  const source = useEditSource(shot.source);
  const isClip = shot.media === 'clip';
  const next = plan.shots[index + 1];
  const earlier = plan.shots[index - 1];
  const form = filmFormOf(desk.open, placed, plan);
  // Another take of another clip is another form.
  if (form) return <FilmForm key={form.instead ? `again-${shot.id}` : `${form.place.kind}-${shot.id}-${form.place.kind === 'take' && shot.source.kind === 'creation' ? shot.source.id : ''}`} place={form.place} shot={form.from} next={form.next} instead={form.instead} />;
  // A picture has no sound, and a plain colour has nothing in it to go on from.
  const tabs = SHOT_TABS.filter((each) => (each === 'sound' ? isClip : each !== 'ai' || shot.source.kind !== 'card'));
  const here = tabs.includes(tab) ? tab : 'edit';
  // One that stops short of its clip's end was filmed to meet the shot after it.
  const between = next && shot.out < shot.long;
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="shot">
      <PanelTitle title={words.shot.title(index + 1)} about={words.shot.long(placed.end - placed.start)} onClose={() => studio.select(null)} />
      {source.state === 'filming' ? (
        <div style={FILM_CARD_STYLE} role="status">
          <Text variant="label" className="animate-pulse motion-reduce:animate-none">{words.stage.states.filming}</Text>
          <Text variant="bodySm">{words.ai.going}</Text>
        </div>
      ) : null}
      {source.state === 'failed' ? (
        <div style={EDIT_TIGHT_STACK_STYLE} role="status">
          <Text variant="bodySm">{words.stage.states.failed}</Text>
          {earlier ? <FilmRow label={words.ai.again} about={words.ai.againAbout} onOpen={() => desk.setOpen(filmPlace(between ? 'gap' : 'next', earlier.shot.id, between ? next.shot.id : null, shot.id))} /> : null}
        </div>
      ) : null}
      <FreshTake shot={shot} />
      <FilmNews isHere={({ kind, shotId, insteadOf }) => (insteadOf === undefined ? kind !== 'gap' && shotId === shot.id : insteadOf === shot.id)} />
      <div ref={strip} style={EDIT_TABS_STYLE}>
        <SegmentedControl<ShotTab>
          role="tab"
          size="compact"
          ariaLabel={words.shot.tabsOf(index + 1)}
          value={here}
          options={tabs.map((value) => ({ value, label: words.shot.tabs[value], id: `${id}-${value}`, controls: `${id}-panel` }))}
          onChange={(chosen) => {
            onTab(chosen);
            // Another tab is read from its top.
            strip.current?.closest('[data-edit-side]')?.scrollTo({ top: 0 });
          }}
        />
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${here}`} style={EDIT_STACK_STYLE} data-edit-tab={here}>
        {here === 'edit' ? <EditTab shot={shot} onReplace={onReplace} />
          : here === 'sound' ? <OwnSoundFields placed={placed} />
            : here === 'look' ? <LookTab placed={placed} before={earlier} />
              : <FilmTab shot={shot} state={source.state} />}
      </div>
    </div>
  );
}

/** Where it begins and ends, how fast it goes, and what is done to it as a whole. */
function EditTab({ shot, onReplace }: { shot: VideoEditShot; onReplace: (shotId: string) => void }) {
  const { studio, player } = useEditRoom();
  const isClip = shot.media === 'clip';
  return (
    <>
      {isClip ? (
        <div style={EDIT_TIGHT_STACK_STYLE}>
          <Text as="h3" variant="label">{words.shot.trim}</Text>
          <div style={EDIT_PAIR_STYLE}>
            <EditSeconds label={words.shot.start} value={shot.in} onCommit={(value) => void studio.change((doc) => trimShot(doc, shot.id, { in: value }))} />
            <EditSeconds label={words.shot.end} value={shot.out} onCommit={(value) => void studio.change((doc) => trimShot(doc, shot.id, { out: value }))} />
          </div>
          <Holds shot={shot} />
        </div>
      ) : (
        <>
          <EditSeconds label={words.shot.stays} value={shot.out} onCommit={(value) => void studio.change((doc) => trimShot(doc, shot.id, { out: value }))} />
          <RunOn shot={shot} />
        </>
      )}
      {isClip ? <SpeedField shot={shot} /> : null}
      <div style={EDIT_PAIR_STYLE}>
        <Button variant="secondary" icon={Scissors} iconPosition="start" onClick={() => void studio.change((doc) => splitShotAt(doc, player.getState().time))}>{words.shot.split}</Button>
        {isClip ? <Button variant="secondary" icon={Snowflake} iconPosition="start" onClick={() => void studio.change((doc) => holdAt(doc, player.getState().time))}>{words.shot.hold}</Button> : null}
        <Button variant="secondary" icon={Copy} iconPosition="start" onClick={() => void studio.change((doc) => duplicateShot(doc, shot.id))}>{words.shot.copy}</Button>
        <Button variant="secondary" icon={Replace} iconPosition="start" onClick={() => onReplace(shot.id)}>{words.shot.replace}</Button>
        <Button variant="secondary" icon={Trash2} iconPosition="start" onClick={() => void takeOutShot(studio, shot.id)}>{words.shot.remove}</Button>
      </div>
      {isClip ? (
        <>
          <OwnCuts shot={shot} />
          <EditSection title={words.shot.pace} open={shot.ramp !== undefined || shot.drawn !== undefined || shot.source.back === true}><PaceFields shot={shot} /></EditSection>
        </>
      ) : null}
    </>
  );
}

/** What is seen of it: how it lies in the shape, its colour, and what is drawn over it. */
function LookTab({ placed, before }: { placed: PlacedShot; before: PlacedShot | undefined }) {
  return (
    <div>
      <EditSection title={words.shot.picture}><PictureFields placed={placed} /></EditSection>
      <EditSection title={words.shot.colour}><ColourFields placed={placed} before={before} /></EditSection>
      <EditSection title={words.shot.air} open={placed.shot.air !== undefined}><AirFields shot={placed.shot} /></EditSection>
    </div>
  );
}

/** What can be filmed from it, and the takes there are. */
function FilmTab({ shot, state }: { shot: VideoEditShot; state: EditSourceState['state'] }) {
  const desk = useFilmDesk();
  const isClip = shot.media === 'clip';
  return (
    <>
      {state === 'ready' || state === 'loading' ? (
        <div style={EDIT_TIGHT_STACK_STYLE}>
          <Text as="h3" variant="label">{words.shot.film}</Text>
          {isClip && shot.source.kind === 'creation' ? <TakeRow shot={shot} onOpen={() => desk.setOpen(filmPlace('take', shot.id))} /> : null}
          <FilmRow label={isClip ? words.ai.continueIt : words.ai.bring} about={isClip ? words.ai.continueAbout : words.ai.bringAbout} cost={desk.nextCost} onOpen={() => desk.setOpen(filmPlace('next', shot.id))} />
          {isClip && shot.source.kind === 'file' ? <Text variant="bodySm">{words.ai.newTakeNone}</Text> : null}
        </div>
      ) : <Text variant="bodySm">{state === 'filming' ? words.ai.notFilmedYet : words.ai.notHere}</Text>}
      {isClip && shot.takes.length > 1 ? (
        <div style={EDIT_TIGHT_STACK_STYLE}>
          <Text as="h3" variant="label">{words.shot.takes}</Text>
          <div style={EDIT_TRIO_STYLE}>
            {shot.takes.map((id, at) => <Take key={id} shot={shot} id={id} n={at + 1} />)}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** A picture held in a clip stops its sound as well, which gives it away. Offered until the sound runs on for as long as the picture stays. */
function RunOn({ shot }: { shot: VideoEditShot }) {
  const { studio } = useEditRoom();
  const stops = stopsUnder(useEditDoc(), shot.id);
  return stops ? (
    <div style={EDIT_TIGHT_STACK_STYLE} data-edit-run-on>
      <Button variant="secondary" onClick={() => void studio.change((doc) => runSoundUnder(doc, shot.id))}>{words.shot.runOn}</Button>
      <Text variant="bodySm">{words.shot.runOnAbout}</Text>
    </div>
  ) : null;
}

/** Changes a shot, and says so while a slider is on its way. */
function useShotChange(shot: VideoEditShot) {
  const { studio } = useEditRoom();
  return {
    set: (patch: ShotPatch, gesture?: string) => void studio.change((doc) => setShot(doc, shot.id, patch), gesture ? { gesture: `${gesture}-${shot.id}`, select: studio.getState().selection } : { select: studio.getState().selection }),
    done: () => studio.settle(),
  };
}

/** A clip often has cuts of its own in it: each of its shots is then one here as well. */
function OwnCuts({ shot }: { shot: VideoEditShot }) {
  const { studio, sources, media } = useEditRoom();
  const { state } = useEditSource(shot.source);
  const { busy, run } = useEditWork<'cuts'>();
  const split = () => run('cuts', async () => {
    const ready = await sources.settled(shot.source);
    if (ready.state !== 'ready') return;
    const cuts = await (await media()).clipCuts(ready.file, shot.in, shot.out);
    if (cuts.length === 0) {
      pushToast({ tone: 'info', message: words.shot.noCuts });
      return;
    }
    const before = studio.getState().doc.shots.length;
    // Whatever is chosen by now stays chosen: this was asked for a while ago.
    if (studio.change((doc) => splitAtMoments(doc, shot.id, cuts), { select: studio.getState().selection })) pushToast({ tone: 'success', message: words.shot.cutIn(studio.getState().doc.shots.length - before + 1) });
  }, () => pushToast({ tone: 'info', message: words.shot.noCuts }));
  return <Button variant="secondary" pending={busy !== null} disabled={state !== 'ready'} onClick={split}>{busy ? words.shot.cutting : words.shot.cuts}</Button>;
}

function SpeedField({ shot }: { shot: VideoEditShot }) {
  const { set, done } = useShotChange(shot);
  return <EditSlider label={words.shot.speed} value={shot.speed} min={L.speedMin} max={L.speedMax} step={0.05} show={times} onChange={(speed) => set({ speed }, 'speed')} onDone={done} />;
}

/** The rest about how fast it goes. */
function PaceFields({ shot }: { shot: VideoEditShot }) {
  const { studio } = useEditRoom();
  const plan = useEditPlan();
  const { set } = useShotChange(shot);
  const clips = plan.shots.filter((other) => other.shot.media === 'clip');
  return (
    <>
      <EditSelect<VideoEditRamp | 'even'>
        label={words.shot.ramp}
        value={shot.ramp ?? 'even'}
        options={[{ value: 'even', label: words.shot.even }, ...optionsOf(VIDEO_EDIT_RAMPS, words.shot.ramps)]}
        onChange={(ramp) => set({ ramp: ramp === 'even' ? null : ramp })}
      />
      <EditSelect
        label={words.shot.drawn}
        value={String(shot.drawn ?? 'filmed')}
        options={[{ value: 'filmed', label: words.shot.asFilmed }, ...VIDEO_EDIT_DRAWN.map((drawn) => ({ value: String(drawn), label: words.shot.drawns[drawn] }))]}
        onChange={(drawn) => set({ drawn: drawn === 'filmed' ? null : (Number(drawn) as VideoEditDrawn) })}
      />
      {clips.length > 1 && clips.some((other) => other.shot.drawn !== shot.drawn) ? (
        <Button variant="secondary" onClick={() => { if (studio.change((doc) => drawnForAll(doc, shot.drawn ?? null))) pushToast({ tone: 'success', message: words.shot.drawnAll }); }}>{words.shot.forAll}</Button>
      ) : null}
      <EditSwitch label={words.shot.back} value={shot.source.back === true} onChange={() => void studio.change((doc) => turnShot(doc, shot.id))} />
    </>
  );
}

/** Whether the clip's own sound is on, how loud it is, what it sounds like, how it comes and goes, and the way to make it a sound of its own. */
function OwnSoundFields({ placed }: { placed: PlacedShot }) {
  const { studio } = useEditRoom();
  const { shot, index, start, end, from, to } = placed;
  const { name } = useEditSource(shot.source);
  const { set, done } = useShotChange(shot);
  const reach = (edge: { from?: number; to?: number }) => void studio.change((doc) => reachSound(doc, shot.id, edge), { select: studio.getState().selection });
  return (
    <>
      <EditSwitch label={words.shot.mute} value={shot.muted} onChange={(muted) => set({ muted })} />
      <EditSlider label={words.shot.volume} value={shot.volume} min={0} max={L.volumeMax} step={0.01} show={percent} disabled={shot.muted} onChange={(volume) => set({ volume }, 'volume')} onDone={done} />
      <Levels id={shot.id} disabled={shot.muted} />
      <EditSlider label={words.shot.fadeIn} value={shot.fadeIn} min={0} max={5} step={0.1} show={words.seconds} onChange={(fadeIn) => set({ fadeIn }, 'fade-in')} onDone={done} />
      <EditSlider label={words.shot.fadeOut} value={shot.fadeOut} min={0} max={5} step={0.1} show={words.seconds} onChange={(fadeOut) => set({ fadeOut }, 'fade-out')} onDone={done} />
      <div style={EDIT_FIELD_PAIR_STYLE}>
        <EditSeconds label={words.shot.lead} value={start - from} onCommit={(value) => reach({ from: start - value })} />
        <EditSeconds label={words.shot.tail} value={to - end} onCommit={(value) => reach({ to: end + value })} />
      </div>
      <VoiceFields long={shot.long} pitch={shot.pitch} effect={shot.effect} onPitch={(pitch) => set({ pitch }, 'pitch')} onEffect={(effect) => set({ effect })} onDone={done} />
      <Button variant="secondary" onClick={() => void studio.change((doc) => detachSound(doc, shot.id, name || words.shot.title(index + 1)))}>{words.shot.detach}</Button>
    </>
  );
}

/** The strip under a shot, chosen by itself. */
export function OwnSoundPanel({ placed }: { placed: PlacedShot }) {
  const { studio } = useEditRoom();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="own-sound">
      <PanelTitle title={words.shot.ownSound(placed.index + 1)} about={words.shot.long(placed.to - placed.from)} onClose={() => studio.select(null)} />
      <OwnSoundFields placed={placed} />
    </div>
  );
}

function PictureFields({ placed }: { placed: PlacedShot }) {
  const { studio, player } = useEditRoom();
  const plan = useEditPlan();
  const { shot, start, end } = placed;
  const { set, done } = useShotChange(shot);
  // One that moves stands somewhere else at every moment: the sliders say where it is now.
  const moves = shot.places !== undefined;
  const time = useEditPlayer((state) => (moves ? state.time : 0));
  const stands = framePlaceAt(placed, Math.min(end, Math.max(start, time)));
  const place = (patch: { zoom?: number; x?: number; y?: number }, gesture: string) => void studio.change((doc) => placeAt(doc, shot.id, player.getState().time, { shot: patch }), { gesture: `${gesture}-${shot.id}` });
  return (
    <>
      <EditChoice label={words.shot.fit} value={shot.frame.fit} options={optionsOf(VIDEO_EDIT_FITS, words.shot.fits)} onChange={(fit) => set({ frame: { fit } })} />
      {plan.shots.some((other) => other.shot.frame.fit !== shot.frame.fit) ? (
        <Button variant="secondary" onClick={() => { if (studio.change((doc) => fitForAll(doc, shot.frame.fit))) pushToast({ tone: 'success', message: words.shot.fittedAll }); }}>{words.shot.forAll}</Button>
      ) : null}
      <EditSlider label={words.shot.zoom} value={stands.zoom} min={1} max={L.zoomMax} step={0.01} show={times} onChange={(zoom) => place({ zoom }, 'zoom')} onDone={done} />
      <EditSlider label={words.shot.across} value={stands.x} min={-1} max={1} step={0.01} show={(value) => signed(value * 100)} onChange={(x) => place({ x }, 'x')} onDone={done} />
      <EditSlider label={words.shot.down} value={stands.y} min={-1} max={1} step={0.01} show={(value) => signed(value * 100)} onChange={(y) => place({ y }, 'y')} onDone={done} />
      <Moves id={shot.id} />
      <EditSelect label={words.shot.move} value={shot.frame.move} options={optionsOf(VIDEO_EDIT_MOVES, words.shot.moves)} onChange={(move) => set({ frame: { move } })} />
      {moves || shot.frame.move !== 'none' ? (
        <EditSelect label={words.shot.movePace} value={shot.frame.pace ?? (moves ? 'soft' : 'even')} options={optionsOf(VIDEO_EDIT_PACES, words.shot.paces)} onChange={(pace) => set({ frame: { pace } })} />
      ) : null}
      {shot.media === 'picture' && (moves || shot.frame.move !== 'none' || shot.frame.shake) ? (
        <EditSelect
          label={words.shot.steps}
          value={String(shot.drawn ?? 'all')}
          options={[{ value: 'all', label: words.shot.stepsAll }, ...VIDEO_EDIT_DRAWN.map((drawn) => ({ value: String(drawn), label: words.shot.stepsEach[drawn] }))]}
          onChange={(drawn) => set({ drawn: drawn === 'all' ? null : (Number(drawn) as VideoEditDrawn) })}
        />
      ) : null}
      <EditSelect<VideoEditShake | 'none'>
        label={words.shot.shake}
        value={shot.frame.shake ?? 'none'}
        options={[{ value: 'none', label: words.shot.noShake }, ...optionsOf(VIDEO_EDIT_SHAKES, words.shot.shakes)]}
        onChange={(shake) => set({ frame: { shake: shake === 'none' ? null : shake } })}
      />
      <EditChoice label={words.shot.turn} value={String(shot.frame.turn)} options={VIDEO_EDIT_TURNS.map((turn) => ({ value: String(turn), label: `${turn}°` }))} onChange={(turn) => set({ frame: { turn: Number(turn) as VideoEditTurn } })} />
      <EditSwitch label={words.shot.flip} value={shot.frame.flip} onChange={(flip) => set({ frame: { flip } })} />
    </>
  );
}

/** The lines an anime draws for speed, and what hangs or falls in the air. */
function AirFields({ shot }: { shot: VideoEditShot }) {
  const { set, done } = useShotChange(shot);
  const { air } = shot;
  return (
    <>
      <EditSelect<VideoEditAirKind | 'none'>
        label={words.shot.airKind}
        value={air?.kind ?? 'none'}
        options={[{ value: 'none', label: words.shot.noAir }, ...optionsOf(VIDEO_EDIT_AIRS, words.shot.airs)]}
        onChange={(kind) => set({ air: kind === 'none' ? null : { ...air, kind, much: air?.much ?? 50 } })}
      />
      {air ? <EditSlider label={words.shot.airMuch} value={air.much} min={0} max={100} step={1} show={(value) => String(Math.round(value))} onChange={(much) => set({ air: { ...air, much } }, 'air')} onDone={done} /> : null}
      {air && airIsLines(air.kind) ? <EditColour label={words.shot.airInk} value={airInk(air)} onChange={(ink) => set({ air: { ...air, ink } }, 'air-ink')} onDone={done} /> : null}
    </>
  );
}

/** One colour made another starts on the two that are asked for most. */
const FIRST_SWAP = { from: '#2f6fe0', to: '#d8452f', reach: 28 };

/** Where an oval stands before anybody has moved it. */
const FIRST_AREA: VideoEditArea = { x: 0.5, y: 0.5, width: 0.45, height: 0.6 };

/** The oval the colour is left off, or put on alone. It is dragged on the film as well (EditStage). */
function AreaFields({ area, set, done }: { area: VideoEditArea; set: (patch: ShotPatch, gesture?: string) => void; done: () => void }) {
  const put = (patch: Partial<VideoEditArea>, gesture?: string) => set({ look: { area: { ...area, ...patch } } }, gesture);
  return (
    <>
      <Text variant="bodySm">{words.shot.areaAbout}</Text>
      <EditSelect label={words.shot.areaHow} value={area.only ? 'only' : 'around'} options={optionsOf(['around', 'only'] as const, words.shot.areaKinds)} onChange={(how) => put({ only: how === 'only' ? true : undefined })} />
      {(['x', 'y', 'width', 'height'] as const).map((key) => {
        const [least, most] = key === 'x' || key === 'y' ? [0, 1] : [0.05, 1.5];
        return <EditSlider key={key} label={words.shot.areaPlace[key]} value={area[key]} min={least} max={most} step={0.01} show={percent} onChange={(value) => put({ [key]: value }, `area-${key}`)} onDone={done} />;
      })}
    </>
  );
}

function ColourFields({ placed: { shot, start, end }, before }: { placed: PlacedShot; before: PlacedShot | undefined }) {
  const room = useEditRoom();
  const { studio, player, sources, media } = room;
  const plan = useEditPlan();
  const { set, done } = useShotChange(shot);
  const { busy, run } = useEditWork<'match'>();
  const { look } = shot;
  const lookId = VIDEO_EDIT_LOOKS.find((preset) => sameLook(preset.look, look))?.id ?? 'own';
  const failed = () => pushToast({ tone: 'error', message: words.shot.notMatched });
  const match = (other: VideoEditShot) => run('match', async () => {
    const both = await Promise.all([shot, other].map(({ source }) => sources.settled(source)));
    const made = both.every(({ state }) => state === 'ready') ? await (await media()).lookLike(studio.getState().doc, shot.id, other.id, fileOfRoom(room)) : null;
    if (made) studio.change((doc) => setShot(doc, shot.id, { look: { shadows: 0, middle: 0, highlights: 0, ...made } }), { select: studio.getState().selection });
    else failed();
  }, failed);
  return (
    <>
      <EditSelect
        label={words.shot.lookName}
        value={lookId}
        options={[...VIDEO_EDIT_LOOKS.map(({ id }) => ({ value: id, label: words.shot.looks[id] })), ...(lookId === 'own' ? [{ value: 'own', label: words.shot.ownLook }] : [])]}
        onChange={(id) => set({ look: { shadows: 0, middle: 0, highlights: 0, ...(VIDEO_EDIT_LOOKS.find((preset) => preset.id === id)?.look ?? VIDEO_EDIT_PLAIN_LOOK) } })}
      />
      {before ? <Button variant="secondary" pending={busy !== null} onClick={() => match(before.shot)}>{busy ? words.shot.matching : words.shot.match}</Button> : null}
      {([['light', words.shot.light], ['contrast', words.shot.contrast], ['colour', words.shot.strength], ['warmth', words.shot.warmth], ['shadows', words.shot.shadows], ['middle', words.shot.middle], ['highlights', words.shot.highlights]] as const).map(([key, label]) => (
        <EditSlider key={key} label={label} value={look[key] ?? 0} min={-100} max={100} step={1} show={signed} onChange={(value) => set({ look: { [key]: value } }, key)} onDone={done} />
      ))}
      <EditSwitch label={words.shot.swap} value={look.swap !== undefined} onChange={(on) => set({ look: { swap: on ? FIRST_SWAP : null } })} />
      {look.swap ? (
        <>
          <EditColour label={words.shot.swapFrom} value={look.swap.from} onChange={(from) => set({ look: { swap: { ...FIRST_SWAP, ...look.swap, from } } }, 'swap-from')} onDone={done} />
          <EditColour label={words.shot.swapTo} value={look.swap.to} onChange={(to) => set({ look: { swap: { ...FIRST_SWAP, ...look.swap, to } } }, 'swap-to')} onDone={done} />
          <EditSlider label={words.shot.swapReach} value={look.swap.reach} min={5} max={90} step={1} show={(value) => `${Math.round(value)}°`} onChange={(reach) => set({ look: { swap: { ...FIRST_SWAP, ...look.swap, reach } } }, 'swap-reach')} onDone={done} />
        </>
      ) : null}
      {lookIsPlain(look) ? null : (['comes', 'goes'] as const).map((end) => (
        <EditSlider key={end} label={words.shot[end]} value={look[end]?.over ?? 0} min={0} max={5} step={0.1} show={(value) => (value > 0 ? words.seconds(value) : words.shot.comesNone[end])} onChange={(over) => set({ look: { [end]: over > 0 ? { over } : null } }, end)} onDone={done} />
      ))}
      <EditSwitch
        label={words.shot.area}
        value={look.area !== undefined}
        onChange={(on) => {
          set({ look: { area: on ? FIRST_AREA : null } });
          if (!on) return;
          // It is moved by hand on the film, which stands still on this shot for it.
          const { time } = player.getState();
          player.pause();
          if (time < start || time >= end) player.seek(start);
        }}
      />
      {look.area ? <AreaFields area={look.area} set={set} done={done} /> : null}
      {plan.shots.length > 1 ? (
        <Button variant="secondary" onClick={() => { if (studio.change((doc) => lookForAll(doc, look))) pushToast({ tone: 'success', message: words.shot.lookedAll }); }}>{words.shot.forAll}</Button>
      ) : null}
    </>
  );
}
