'use client';

import { useState } from 'react';
import { Copy, Plus, Replace, Scissors, Trash2, Volume2, VolumeX, X } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import {
  VIDEO_EDIT_ALIGNS, VIDEO_EDIT_ARRIVALS, VIDEO_EDIT_BACKS, VIDEO_EDIT_FACES, VIDEO_EDIT_FITS, VIDEO_EDIT_JOINS, VIDEO_EDIT_LIMITS, VIDEO_EDIT_MOVES, VIDEO_EDIT_PLAIN_LOOK, VIDEO_EDIT_SOUND_ROLES, VIDEO_EDIT_TURNS,
  type VideoEditJoinKind, type VideoEditLayer, type VideoEditLook, type VideoEditShot, type VideoEditSound, type VideoEditSoundRole, type VideoEditText, type VideoEditTurn,
} from '@/lib/video-edit-doc';
import { VIDEO_EDIT_LOOKS } from '@/lib/video-edit-frame';
import {
  chooseTake, detachSound, dropTake, duplicateItem, duplicateShot, joinForAll, joinShortensFilm, lookForAll, moveHung, removeItems, removeShots, setJoin, setLayer, setShot, setSound, setText, splitShotAt, splitSoundAt, textStyleForAll, trimItem, trimShot,
  VIDEO_EDIT_CAPTION, VIDEO_EDIT_TITLE, type LayerPatch, type ShotPatch, type SoundPatch, type TextPatch,
} from '@/lib/video-edit-ops';
import { stillTrims } from '@/lib/video-edit-still';
import type { PlacedItem, PlacedShot } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditFilming, useEditListed, useEditPlan, useEditRoom, useEditSource, useEditStripsVersion, useEditStudio } from '@/lib/use-video-edit';

import { filmPlace, FilmForm, FilmRow, FreshTake, TakeRow, useFilmDesk } from './EditFilm';
import { EditChoice, EditColour, EditSeconds, EditSection, EditSelect, EditSlider, EditSwitch } from './EditFields';
import { EDIT_BETWEEN_STYLE, EDIT_PAIR_STYLE, EDIT_PANEL_STYLE, EDIT_STACK_STYLE, EDIT_TEXT_AREA_STYLE, EDIT_TIGHT_STACK_STYLE, EDIT_TRIO_STYLE, FILM_CARD_STYLE, TAKE_DROP_STYLE, TAKE_TILE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS;
const L = VIDEO_EDIT_LIMITS;
const percent = (value: number) => `${Math.round(value * 100)}%`;
const signed = (value: number) => (value > 0 ? `+${Math.round(value)}` : `${Math.round(value)}`);
const optionsOf = <T extends string>(values: readonly T[], names: Record<T, string>) => values.map((value) => ({ value, label: names[value] }));

function PanelTitle({ title, about }: { title: string; about?: string }) {
  return (
    <div style={EDIT_BETWEEN_STYLE}>
      <Text as="h2" variant="cardTitle">{title}</Text>
      {about ? <Text as="span" variant="bodySm">{about}</Text> : null}
    </div>
  );
}

/* ------------------------------------------------- a shot ------------------------------------------------- */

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
  const failed = creation === null || creation?.state === 'failed' || creation?.state === 'gone';
  const making = creation?.state === 'filming';
  const use = async () => {
    setChoosing(true);
    const ready = await sources.settled({ kind: 'creation', id });
    setChoosing(false);
    if (ready.state === 'ready' && studio.change((doc) => chooseTake(doc, shot.id, id, ready.seconds))) filming.decided(shot.id);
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
          disabled={inUse || failed || making || choosing}
          data-edit-take={id}
          style={{ ...TAKE_TILE_STYLE, outline: inUse ? '2.5px solid var(--ui-primary)' : undefined, opacity: choosing || making || failed ? 0.55 : 1 }}
          onClick={() => void use()}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed address that lasts an hour, already small */}
          {creation?.poster ? <img src={creation.poster} alt="" className="h-full w-full object-cover" /> : null}
        </button>
        {inUse || making ? null : (
          <button type="button" className="ui-focus-ring" style={TAKE_DROP_STYLE} aria-label={words.shot.dropTake(n)} title={words.shot.dropTake(n)} onClick={() => void studio.change((doc) => dropTake(doc, shot.id, id))}>
            <X className="h-3 w-3" aria-hidden />
          </button>
        )}
      </div>
      <Text as="span" variant="bodySm" className="text-center">{failed ? words.row.failed : making ? words.row.filming : words.shot.take(n)}</Text>
    </div>
  );
}

function ShotPanel({ placed, onReplace }: { placed: PlacedShot; onReplace: (shotId: string) => void }) {
  const { studio, player } = useEditRoom();
  const desk = useFilmDesk();
  const plan = useEditPlan();
  const { starting } = useEditFilming();
  const { shot, index } = placed;
  const source = useEditSource(shot.source);
  const isClip = shot.media === 'clip';
  const open = desk.open?.insteadOf === shot.id || (desk.open && desk.open.kind !== 'gap' && !desk.open.insteadOf && desk.open.shotId === shot.id) ? desk.open : null;
  const set = (patch: ShotPatch, gesture?: string) => void studio.change((doc) => setShot(doc, shot.id, patch), gesture ? { gesture: `${gesture}-${shot.id}` } : {});
  const done = () => studio.settle();
  const lookId = VIDEO_EDIT_LOOKS.find(({ look }) => (Object.keys(look) as (keyof VideoEditLook)[]).every((key) => look[key] === shot.look[key]))?.id ?? 'own';
  const next = plan.shots[index + 1];
  const earlier = plan.shots[index - 1];
  if (open?.insteadOf && earlier) return <FilmForm key={`${open.kind}-${shot.id}`} place={open} shot={earlier.shot} next={open.kind === 'gap' ? next?.shot ?? null : null} instead={shot} />;
  if (open && !open.insteadOf) return <FilmForm key={`${open.kind}-${shot.id}`} place={open} shot={shot} next={null} />;
  const canFilm = source.state === 'ready' || source.state === 'loading';
  // One that stops short of its clip's end was filmed to meet the shot after it.
  const between = next && shot.out < shot.long;
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="shot">
      <PanelTitle title={words.shot.title(index + 1)} about={words.shot.long(placed.end - placed.start)} />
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
      {canFilm ? (
        <div style={EDIT_TIGHT_STACK_STYLE}>
          <Text as="h3" variant="label">{words.shot.film}</Text>
          {isClip && shot.source.kind === 'creation' ? <TakeRow shot={shot} onOpen={() => desk.setOpen(filmPlace('take', shot.id))} /> : null}
          <FilmRow label={isClip ? words.ai.continueIt : words.ai.bring} about={isClip ? words.ai.continueAbout : words.ai.bringAbout} cost={desk.nextCost} onOpen={() => desk.setOpen(filmPlace('next', shot.id))} />
          {isClip && shot.source.kind === 'file' ? <Text variant="bodySm">{words.ai.newTakeNone}</Text> : null}
          {starting && starting.shotId === shot.id ? <span role="status"><Text as="span" variant="bodySm">{words.ai.sending}</Text></span> : null}
        </div>
      ) : null}
      {shot.takes.length > 1 ? (
        <div style={EDIT_TIGHT_STACK_STYLE}>
          <Text as="h3" variant="label">{words.shot.takes}</Text>
          <div style={EDIT_TRIO_STYLE}>
            {shot.takes.map((id, at) => <Take key={id} shot={shot} id={id} n={at + 1} />)}
          </div>
        </div>
      ) : null}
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
        <EditSeconds label={words.shot.stays} value={shot.out} onCommit={(value) => void studio.change((doc) => trimShot(doc, shot.id, { out: value }))} />
      )}
      <div style={EDIT_PAIR_STYLE}>
        <Button variant="secondary" icon={Scissors} iconPosition="start" onClick={() => void studio.change((doc) => splitShotAt(doc, player.getState().time))}>{words.shot.split}</Button>
        <Button variant="secondary" icon={Copy} iconPosition="start" onClick={() => void studio.change((doc) => duplicateShot(doc, shot.id))}>{words.shot.copy}</Button>
        {isClip ? <Button variant="secondary" icon={shot.muted ? Volume2 : VolumeX} iconPosition="start" onClick={() => set({ muted: !shot.muted })}>{shot.muted ? words.shot.unmute : words.shot.mute}</Button> : null}
        <Button variant="secondary" icon={Replace} iconPosition="start" onClick={() => onReplace(shot.id)}>{words.shot.replace}</Button>
        <Button
          variant="secondary"
          icon={Trash2}
          iconPosition="start"
          onClick={() => void studio.change((doc) => removeShots(doc, [shot.id]), { select: next ? { kind: 'shot', id: next.shot.id } : null })}
        >
          {words.shot.remove}
        </Button>
      </div>
      <div>
        {isClip ? (
          <EditSection title={words.shot.sound}>
            <EditSlider label={words.shot.speed} value={shot.speed} min={L.speedMin} max={L.speedMax} step={0.05} show={(value) => `${Math.round(value * 100) / 100}×`} onChange={(speed) => set({ speed }, 'speed')} onDone={done} />
            <OwnSoundFields placed={placed} />
          </EditSection>
        ) : null}
        <EditSection title={words.shot.picture}>
          <EditChoice label={words.shot.fit} value={shot.frame.fit} options={optionsOf(VIDEO_EDIT_FITS, words.shot.fits)} onChange={(fit) => set({ frame: { fit } })} />
          <EditSlider label={words.shot.zoom} value={shot.frame.zoom} min={1} max={L.zoomMax} step={0.01} show={(value) => `${Math.round(value * 100) / 100}×`} onChange={(zoom) => set({ frame: { zoom } }, 'zoom')} onDone={done} />
          <EditSlider label={words.shot.across} value={shot.frame.x} min={-1} max={1} step={0.01} show={(value) => signed(value * 100)} onChange={(x) => set({ frame: { x } }, 'x')} onDone={done} />
          <EditSlider label={words.shot.down} value={shot.frame.y} min={-1} max={1} step={0.01} show={(value) => signed(value * 100)} onChange={(y) => set({ frame: { y } }, 'y')} onDone={done} />
          <EditSelect label={words.shot.move} value={shot.frame.move} options={optionsOf(VIDEO_EDIT_MOVES, words.shot.moves)} onChange={(move) => set({ frame: { move } })} />
          <EditChoice label={words.shot.turn} value={String(shot.frame.turn)} options={VIDEO_EDIT_TURNS.map((turn) => ({ value: String(turn), label: `${turn}°` }))} onChange={(turn) => set({ frame: { turn: Number(turn) as VideoEditTurn } })} />
          <EditSwitch label={words.shot.flip} value={shot.frame.flip} onChange={(flip) => set({ frame: { flip } })} />
        </EditSection>
        <EditSection title={words.shot.colour}>
          <EditSelect
            label={words.shot.lookName}
            value={lookId}
            options={[...VIDEO_EDIT_LOOKS.map(({ id }) => ({ value: id, label: words.shot.looks[id] })), ...(lookId === 'own' ? [{ value: 'own', label: words.shot.ownLook }] : [])]}
            onChange={(id) => set({ look: VIDEO_EDIT_LOOKS.find((look) => look.id === id)?.look ?? VIDEO_EDIT_PLAIN_LOOK })}
          />
          {([['light', words.shot.light], ['contrast', words.shot.contrast], ['colour', words.shot.strength], ['warmth', words.shot.warmth]] as const).map(([key, label]) => (
            <EditSlider key={key} label={label} value={shot.look[key]} min={-100} max={100} step={1} show={signed} onChange={(value) => set({ look: { [key]: value } }, key)} onDone={done} />
          ))}
          {plan.shots.length > 1 ? (
            <Button variant="secondary" onClick={() => { if (studio.change((doc) => lookForAll(doc, shot.look))) pushToast({ tone: 'success', message: words.shot.lookedAll }); }}>{words.shot.lookForAll}</Button>
          ) : null}
        </EditSection>
      </div>
    </div>
  );
}

/** How loud the clip's own sound is, how it comes and goes, and the way to make it a sound of its own. */
function OwnSoundFields({ placed: { shot, index } }: { placed: PlacedShot }) {
  const { studio } = useEditRoom();
  const { name } = useEditSource(shot.source);
  const set = (patch: ShotPatch, gesture: string) => void studio.change((doc) => setShot(doc, shot.id, patch), { gesture: `${gesture}-${shot.id}` });
  const done = () => studio.settle();
  return (
    <>
      <EditSlider label={words.shot.volume} value={shot.volume} min={0} max={L.volumeMax} step={0.01} show={percent} disabled={shot.muted} onChange={(volume) => set({ volume }, 'volume')} onDone={done} />
      <EditSlider label={words.shot.fadeIn} value={shot.fadeIn} min={0} max={5} step={0.1} show={words.seconds} onChange={(fadeIn) => set({ fadeIn }, 'fade-in')} onDone={done} />
      <EditSlider label={words.shot.fadeOut} value={shot.fadeOut} min={0} max={5} step={0.1} show={words.seconds} onChange={(fadeOut) => set({ fadeOut }, 'fade-out')} onDone={done} />
      <Button variant="secondary" onClick={() => void studio.change((doc) => detachSound(doc, shot.id, name || words.shot.title(index + 1)))}>{words.shot.detach}</Button>
    </>
  );
}

/** The strip under a shot, chosen by itself. */
function OwnSoundPanel({ placed }: { placed: PlacedShot }) {
  const { studio } = useEditRoom();
  const { shot, index } = placed;
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="own-sound">
      <PanelTitle title={words.shot.ownSound(index + 1)} about={words.shot.long(placed.end - placed.start)} />
      <EditSwitch label={words.shot.mute} value={shot.muted} onChange={(muted) => void studio.change((doc) => setShot(doc, shot.id, { muted }))} />
      <OwnSoundFields placed={placed} />
    </div>
  );
}

/* --------------------------------------------- between two shots --------------------------------------------- */

function JoinPanel({ placed, before, onAdd }: { placed: PlacedShot; before: PlacedShot; onAdd: (index: number) => void }) {
  const { studio, player } = useEditRoom();
  const { shot, index } = placed;
  const { join } = shot;
  const show = () => {
    // Played from just before it to just after, so the choice is seen at once.
    player.seek(Math.max(0, placed.start - 0.7));
    player.play(placed.start + (join.seconds || 0.5) + 0.7);
  };
  const change = (kind: VideoEditJoinKind, seconds: number, gesture?: string) => studio.change((doc) => setJoin(doc, shot.id, { kind, seconds }), { select: { kind: 'join', id: shot.id }, ...(gesture ? { gesture } : {}) });
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="join">
      <FilmForm key={shot.id} place={filmPlace('gap', before.shot.id, shot.id)} shot={before.shot} next={shot} />
      <EditSection title={words.join.transition} open>
        <EditSelect
          label={words.join.how}
          value={join.kind}
          options={optionsOf(VIDEO_EDIT_JOINS, words.join.kinds)}
          onChange={(kind) => {
            if (change(kind, join.seconds || 0.5) && kind !== 'cut') show();
          }}
        />
        {join.kind !== 'cut' ? (
          <>
            <EditSlider label={words.join.long} value={join.seconds} min={L.joinMinS} max={L.joinMaxS} step={0.05} show={(value) => `${Math.round(value * 100) / 100} s`} onChange={(seconds) => void change(join.kind, seconds, `join-${shot.id}`)} onDone={() => studio.settle()} />
            {joinShortensFilm(join) ? <Text variant="bodySm">{words.join.shorter}</Text> : null}
          </>
        ) : null}
        <Button variant="secondary" onClick={() => void studio.change((doc) => joinForAll(doc, join), { select: { kind: 'join', id: shot.id } })}>{words.join.everywhere}</Button>
      </EditSection>
      <Button variant="secondary" icon={Plus} iconPosition="start" onClick={() => onAdd(index)}>{words.join.addHere}</Button>
    </div>
  );
}

/* ------------------------------------------- what is laid on the film ------------------------------------------- */

function ItemActions({ id, split }: { id: string; split?: () => void }) {
  const { studio } = useEditRoom();
  return (
    <div style={EDIT_PAIR_STYLE}>
      {split ? <Button variant="secondary" icon={Scissors} iconPosition="start" onClick={split}>{words.shot.split}</Button> : null}
      <Button variant="secondary" icon={Copy} iconPosition="start" onClick={() => void studio.change((doc) => duplicateItem(doc, id))}>{words.shot.copy}</Button>
      <Button variant="secondary" icon={Trash2} iconPosition="start" onClick={() => void studio.change((doc) => removeItems(doc, [id]), { select: null })}>{words.shot.remove}</Button>
    </div>
  );
}

function TextPanel({ placed }: { placed: PlacedItem<VideoEditText> }) {
  const { studio } = useEditRoom();
  const { texts } = useEditDoc();
  const { item, start } = placed;
  // Emptied while it is being written anew: the film keeps the last words there were.
  const [typed, setTyped] = useState<string | null>(null);
  const set = (patch: TextPatch, gesture?: string) => studio.change((doc) => setText(doc, item.id, patch), gesture ? { gesture: `${gesture}-${item.id}` } : {});
  const done = () => studio.settle();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="text">
      <PanelTitle title={words.text.title} about={words.seconds(item.seconds)} />
      <label style={EDIT_TIGHT_STACK_STYLE}>
        <Text as="span" variant="label">{words.text.words}</Text>
        <textarea
          value={typed ?? item.words}
          rows={3}
          maxLength={L.wordsLength}
          className="ui-focus-ring"
          style={EDIT_TEXT_AREA_STYLE}
          onChange={(event) => {
            const { value } = event.currentTarget;
            if (value.trim() === '') {
              setTyped(value);
              return;
            }
            setTyped(null);
            set({ words: value }, 'words');
          }}
          onBlur={() => {
            setTyped(null);
            done();
          }}
        />
      </label>
      <div style={EDIT_PAIR_STYLE}>
        <Button variant="secondary" onClick={() => void set({ ...VIDEO_EDIT_TITLE, seconds: item.seconds })}>{words.text.presets.title}</Button>
        <Button variant="secondary" onClick={() => void set({ ...VIDEO_EDIT_CAPTION, seconds: item.seconds })}>{words.text.presets.caption}</Button>
      </div>
      <EditSelect label={words.text.face} value={item.face} options={optionsOf(VIDEO_EDIT_FACES, words.text.faces)} onChange={(face) => void set({ face })} />
      <EditSlider label={words.text.size} value={item.size} min={0.02} max={0.4} step={0.005} show={percent} onChange={(size) => void set({ size }, 'size')} onDone={done} />
      <EditColour label={words.text.ink} value={item.ink} onChange={(ink) => void set({ ink }, 'ink')} onDone={done} />
      <EditSelect label={words.text.back} value={item.back} options={optionsOf(VIDEO_EDIT_BACKS, words.text.backs)} onChange={(back) => void set({ back })} />
      {item.back === 'none' ? null : <EditColour label={words.text.backInk} value={item.backInk} onChange={(backInk) => void set({ backInk }, 'back-ink')} onDone={done} />}
      <EditChoice label={words.text.align} value={item.align} options={optionsOf(VIDEO_EDIT_ALIGNS, words.text.aligns)} onChange={(align) => void set({ align })} />
      <EditSelect label={words.text.arrive} value={item.arrive} options={optionsOf(VIDEO_EDIT_ARRIVALS, words.text.arrivals)} onChange={(arrive) => void set({ arrive })} />
      <div style={EDIT_PAIR_STYLE}>
        <EditSeconds label={words.text.from} value={start} onCommit={(value) => void studio.change((doc) => moveHung(doc, item.id, value))} />
        <EditSeconds label={words.text.stays} value={item.seconds} onCommit={(seconds) => void set({ seconds })} />
      </div>
      <ItemActions id={item.id} />
      {texts.length > 1 ? (
        <Button variant="secondary" onClick={() => { if (studio.change((doc) => textStyleForAll(doc, item.id))) pushToast({ tone: 'success', message: words.text.styledAll }); }}>{words.text.styleAll}</Button>
      ) : null}
    </div>
  );
}

function LayerPanel({ placed }: { placed: PlacedItem<VideoEditLayer> }) {
  const { studio } = useEditRoom();
  const { item, start } = placed;
  const set = (patch: LayerPatch, gesture?: string) => void studio.change((doc) => setLayer(doc, item.id, patch), gesture ? { gesture: `${gesture}-${item.id}` } : {});
  const done = () => studio.settle();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="layer">
      <PanelTitle title={words.layer.title} about={words.seconds(item.out - item.in)} />
      <EditSlider label={words.layer.width} value={item.width} min={0.05} max={1.5} step={0.01} show={percent} onChange={(width) => set({ width }, 'width')} onDone={done} />
      <EditSlider label={words.layer.across} value={item.x} min={0} max={1} step={0.005} show={percent} onChange={(x) => set({ x }, 'x')} onDone={done} />
      <EditSlider label={words.layer.down} value={item.y} min={0} max={1} step={0.005} show={percent} onChange={(y) => set({ y }, 'y')} onDone={done} />
      <EditSlider label={words.layer.turn} value={item.turn} min={-180} max={180} step={1} show={(value) => `${Math.round(value)}°`} onChange={(turn) => set({ turn }, 'turn')} onDone={done} />
      <EditSlider label={words.layer.opacity} value={item.opacity} min={0} max={1} step={0.01} show={percent} onChange={(opacity) => set({ opacity }, 'opacity')} onDone={done} />
      <EditSlider label={words.layer.round} value={item.round} min={0} max={1} step={0.01} show={percent} onChange={(round) => set({ round }, 'round')} onDone={done} />
      <EditSlider label={words.layer.fade} value={item.fade} min={0} max={3} step={0.05} show={words.seconds} onChange={(fade) => set({ fade }, 'fade')} onDone={done} />
      {item.media === 'clip' ? (
        <>
          <EditSwitch label={words.shot.mute} value={item.muted} onChange={(muted) => set({ muted })} />
          <EditSlider label={words.shot.volume} value={item.volume} min={0} max={L.volumeMax} step={0.01} show={percent} disabled={item.muted} onChange={(volume) => set({ volume }, 'volume')} onDone={done} />
        </>
      ) : null}
      <div style={EDIT_PAIR_STYLE}>
        <EditSeconds label={words.text.from} value={start} onCommit={(value) => void studio.change((doc) => moveHung(doc, item.id, value))} />
        <EditSeconds label={words.text.stays} value={item.out - item.in} onCommit={(value) => void studio.change((doc) => trimItem(doc, item.id, { end: start + value }))} />
      </div>
      <ItemActions id={item.id} />
    </div>
  );
}

function SoundPanel({ placed }: { placed: PlacedItem<VideoEditSound> }) {
  const { studio, player } = useEditRoom();
  const { item } = placed;
  const set = (patch: SoundPatch, gesture?: string) => void studio.change((doc) => setSound(doc, item.id, patch), gesture ? { gesture: `${gesture}-${item.id}` } : {});
  const done = () => studio.settle();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="sound">
      <PanelTitle title={words.sound.title} about={words.seconds(item.out - item.in)} />
      <Text variant="bodySm" className="break-words">{item.name}</Text>
      <EditChoice<VideoEditSoundRole> label={words.sound.role} value={item.role} options={optionsOf(VIDEO_EDIT_SOUND_ROLES, words.sound.roles)} onChange={(role) => set({ role })} />
      <EditSlider label={words.shot.volume} value={item.volume} min={0} max={L.volumeMax} step={0.01} show={percent} onChange={(volume) => set({ volume }, 'volume')} onDone={done} />
      <EditSlider label={words.shot.fadeIn} value={item.fadeIn} min={0} max={L.fadeMaxS} step={0.1} show={words.seconds} onChange={(fadeIn) => set({ fadeIn }, 'fade-in')} onDone={done} />
      <EditSlider label={words.shot.fadeOut} value={item.fadeOut} min={0} max={L.fadeMaxS} step={0.1} show={words.seconds} onChange={(fadeOut) => set({ fadeOut }, 'fade-out')} onDone={done} />
      {item.role === 'voice' ? null : <EditSwitch label={words.sound.duck} value={item.duck} onChange={(duck) => set({ duck })} />}
      <div style={EDIT_PAIR_STYLE}>
        <EditSeconds label={words.sound.from} value={item.at} onCommit={(at) => set({ at })} />
        <EditSeconds label={words.text.stays} value={item.out - item.in} onCommit={(value) => void studio.change((doc) => trimItem(doc, item.id, { end: item.at + value }))} />
      </div>
      <ItemActions id={item.id} split={() => void studio.change((doc) => splitSoundAt(doc, item.id, player.getState().time))} />
    </div>
  );
}

function FilmPanel() {
  const plan = useEditPlan();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="film">
      <PanelTitle title={words.film.title} />
      <dl style={EDIT_TIGHT_STACK_STYLE}>
        {[[words.film.length, words.seconds(plan.length)], [words.film.shots, String(plan.shots.length)]].map(([name, value]) => (
          <div key={name} style={EDIT_BETWEEN_STYLE}>
            <dt><Text as="span" variant="bodySm">{name}</Text></dt>
            <dd><Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">{value}</Text></dd>
          </div>
        ))}
      </dl>
      <Text variant="bodySm">{words.film.nothing}</Text>
      <Text variant="bodySm">{words.film.most(L.lengthS)}</Text>
    </div>
  );
}

/** Everything about what is chosen, or about the film while nothing is. */
export default function EditPanel({ onAdd, onReplace }: { onAdd: (index: number) => void; onReplace: (shotId: string) => void }) {
  const plan = useEditPlan();
  const selection = useEditStudio((state) => state.selection);
  const id = selection?.id;
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  const text = plan.texts.find((placed) => placed.item.id === id);
  const layer = plan.layers.find((placed) => placed.item.id === id);
  const sound = plan.sounds.find((placed) => placed.item.id === id);
  return (
    // Another thing chosen is another panel: it starts at its top.
    <aside key={`${selection?.kind ?? 'film'}-${id ?? ''}`} style={EDIT_PANEL_STYLE} data-edit-side>
      {selection?.kind === 'join' && shot && shot.index > 0 ? <JoinPanel placed={shot} before={plan.shots[shot.index - 1]} onAdd={onAdd} />
        : selection?.kind === 'own-sound' && shot ? <OwnSoundPanel placed={shot} />
          : shot ? <ShotPanel placed={shot} onReplace={onReplace} />
            : text ? <TextPanel placed={text} />
              : layer ? <LayerPanel placed={layer} />
                : sound ? <SoundPanel placed={sound} />
                  : <FilmPanel />}
    </aside>
  );
}
