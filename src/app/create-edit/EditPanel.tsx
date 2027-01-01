'use client';

import { useEffect, useState } from 'react';
import { Copy, Maximize, Plus, RefreshCw, Scissors, Sparkles, Trash2 } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import {
  VIDEO_EDIT_ALIGNS, VIDEO_EDIT_ARRIVALS, VIDEO_EDIT_ASPECTS, VIDEO_EDIT_BACKS, VIDEO_EDIT_BLENDS, VIDEO_EDIT_FACES, VIDEO_EDIT_JOINS, VIDEO_EDIT_JOIN_LONG, VIDEO_EDIT_LIMITS, VIDEO_EDIT_NO_CROP, VIDEO_EDIT_SOUND_ROLES,
  type VideoEditBlend, type VideoEditCrop, type VideoEditJoinKind, type VideoEditLayer, type VideoEditSound, type VideoEditSoundRole, type VideoEditText,
} from '@/lib/video-edit-doc';
import { fillFrame } from '@/lib/video-edit-frame';
import { cutOnBeats, dropPlace, placeAt, setBeats, tapBeat } from '@/lib/video-edit-moments';
import {
  duplicateItem, joinForAll, joinShortensFilm, moveHung, removeItems, setJoin, setLayer, setSound, setText, splitSoundAt, textStyleForAll, trimItem, trimLayer, turnSound,
  VIDEO_EDIT_CAPTION, VIDEO_EDIT_TITLE, type LayerPatch, type SoundPatch, type TextPatch,
} from '@/lib/video-edit-ops';
import { sameFilmPlace } from '@/lib/video-edit-filming-run';
import type { RowPlace } from '@/lib/video-edit-row-place';
import { asSeen } from '@/lib/video-edit-sources';
import { layerPlaceAt, textPlaceAt, type PlacedItem, type PlacedShot } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditFilming, useEditPlan, useEditPlayer, useEditRoom, useEditSource, useEditStudio } from '@/lib/use-video-edit';

import { Levels, Moves, VoiceFields } from './EditAlong';
import { filmFormOf, filmPlace, FilmForm, FilmNews, FilmRow, GapRow, gapFormIsOpen, Unanswered, useFilmDesk } from './EditFilm';
import { EditChoice, EditColour, EditSeconds, EditSection, EditSelect, EditSlider, EditSwitch, optionsOf, PanelTitle, percent, stayInPanel, times, useEditWork } from './EditFields';
import EditFilmPanel from './EditFilmPanel';
import { UnansweredSound } from './EditMake';
import { OwnSoundPanel, ShotPanel, type ShotTab } from './EditShotPanel';
import EditSourceNote from './EditSourceNote';
import { EDIT_PAIR_STYLE, EDIT_PANEL_STYLE, EDIT_STACK_STYLE, EDIT_TEXT_AREA_STYLE, EDIT_TIGHT_STACK_STYLE, FILM_CARD_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS;
const L = VIDEO_EDIT_LIMITS;

/* --------------------------------------------- between two shots --------------------------------------------- */

/** What can come between two shots: a transition, set right here, clips, or a shot filmed with AI, whose form opens in this place once it is asked for. */
function JoinPanel({ placed, before, onAdd }: { placed: PlacedShot; before: PlacedShot; onAdd: (place: RowPlace) => void }) {
  const { studio, player } = useEditRoom();
  const { open, setOpen } = useFilmDesk();
  const { shots } = useEditPlan();
  const { shot } = placed;
  const { join } = shot;
  const gap = filmPlace('gap', before.shot.id, shot.id);
  // Left for something else and come back to, it is the choice of three again. The form keeps what was written in it.
  useEffect(() => () => setOpen((now) => (gapFormIsOpen(now, shot.id) ? null : now)), [setOpen, shot.id]);
  if (gapFormIsOpen(open, shot.id)) return <FilmForm key={shot.id} place={gap} shot={before.shot} next={shot} />;
  const show = () => {
    // Played from just before it to just after, so the choice is seen at once.
    player.seek(Math.max(0, placed.start - 0.7));
    player.play(placed.start + (join.seconds || 0.5) + 0.7);
  };
  const change = (kind: VideoEditJoinKind, seconds: number, gesture?: string) => studio.change((doc) => setJoin(doc, shot.id, { kind, seconds }), { select: { kind: 'join', id: shot.id }, ...(gesture ? { gesture } : {}) });
  // A length somebody chose is kept from one kind to another; one that nobody touched is the kind's own.
  const longFor = (kind: VideoEditJoinKind) => (join.kind === 'cut' || join.seconds === VIDEO_EDIT_JOIN_LONG[join.kind] ? VIDEO_EDIT_JOIN_LONG[kind] : join.seconds);
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="join">
      <PanelTitle title={words.join.title(before.index + 1)} onClose={() => studio.select(null)} />
      <EditSelect
        label={words.join.transition}
        value={join.kind}
        options={optionsOf(VIDEO_EDIT_JOINS, words.join.kinds)}
        onChange={(kind) => {
          if (change(kind, longFor(kind)) && kind !== 'cut') show();
        }}
      />
      {join.kind !== 'cut' ? (
        <>
          <EditSlider label={words.join.long} value={join.seconds} min={L.joinMinS} max={L.joinMaxS} step={0.01} show={(value) => `${Math.round(value * 100) / 100} s`} onChange={(seconds) => void change(join.kind, seconds, `join-${shot.id}`)} onDone={() => studio.settle()} />
          {joinShortensFilm(join) ? <Text variant="bodySm">{words.join.shorter}</Text> : null}
        </>
      ) : null}
      {shots.some(({ index, shot: { join: other } }) => index > 0 && (other.kind !== join.kind || other.seconds !== join.seconds)) ? (
        <Button variant="secondary" onClick={() => { if (studio.change((doc) => joinForAll(doc, join), { select: { kind: 'join', id: shot.id } })) stayInPanel(); }}>{words.join.everywhere}</Button>
      ) : null}
      <FilmRow icon={Plus} label={words.join.addHere} about={words.join.addAbout} onOpen={() => onAdd({ after: before.shot.id, index: before.index })} />
      <GapRow icon={Sparkles} place={gap} shot={before.shot} next={shot} onOpen={() => setOpen(gap)} />
      <FilmNews isHere={(place) => sameFilmPlace(place, gap)} />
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

/** Where the playhead is, inside something that moves. What stands still is not drawn again for every moment. */
function useTimeIn({ start, end }: { start: number; end: number }, moves: boolean): number {
  const time = useEditPlayer((state) => (moves ? state.time : start));
  return Math.min(end, Math.max(start, time));
}

function TextPanel({ placed }: { placed: PlacedItem<VideoEditText> }) {
  const { studio, player } = useEditRoom();
  const { texts } = useEditDoc();
  const { item, start } = placed;
  // Emptied while it is being written anew: the film keeps the last words there were.
  const [typed, setTyped] = useState<string | null>(null);
  const time = useTimeIn(placed, item.places !== undefined);
  const { size, x, y } = textPlaceAt(placed, time);
  const set = (patch: TextPatch, gesture?: string) => studio.change((doc) => setText(doc, item.id, patch), gesture ? { gesture: `${gesture}-${item.id}` } : {});
  const place = (patch: { size?: number; x?: number; y?: number }, gesture: string) => void studio.change((doc) => placeAt(doc, item.id, player.getState().time, { text: patch }), { gesture: `${gesture}-${item.id}` });
  const done = () => studio.settle();
  // A title and a caption stand where theirs do: words that were moving stop.
  const preset = (style: TextPatch) => void studio.change((doc) => {
    const still = item.places ? dropPlace(doc, item.id, player.getState().time) : null;
    return still && !still.ok ? still : setText(still?.doc ?? doc, item.id, { ...style, seconds: item.seconds });
  });
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="text">
      <PanelTitle title={words.text.title} about={words.seconds(item.seconds)} onClose={() => studio.select(null)} />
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
        <Button variant="secondary" onClick={() => preset({ ...VIDEO_EDIT_TITLE, caption: false })}>{words.text.presets.title}</Button>
        <Button variant="secondary" onClick={() => preset(VIDEO_EDIT_CAPTION)}>{words.text.presets.caption}</Button>
      </div>
      <EditSelect label={words.text.face} value={item.face} options={optionsOf(VIDEO_EDIT_FACES, words.text.faces)} onChange={(face) => void set({ face })} />
      <EditSlider label={words.text.size} value={size} min={0.02} max={0.4} step={0.005} show={percent} onChange={(next) => place({ size: next }, 'size')} onDone={done} />
      <EditSlider label={words.layer.across} value={x} min={0} max={1} step={0.005} show={percent} onChange={(next) => place({ x: next }, 'x')} onDone={done} />
      <EditSlider label={words.layer.down} value={y} min={0} max={1} step={0.005} show={percent} onChange={(next) => place({ y: next }, 'y')} onDone={done} />
      <EditSlider label={words.text.wide} value={item.width} min={0.05} max={1} step={0.01} show={percent} onChange={(width) => void set({ width }, 'width')} onDone={done} />
      <EditColour label={words.text.ink} value={item.ink} onChange={(ink) => void set({ ink }, 'ink')} onDone={done} />
      <EditSwitch label={words.text.accent} about={words.text.accentAbout} value={item.accent !== undefined} onChange={(on) => void set({ accent: on ? '#ff6a4d' : null })} />
      {item.accent ? <EditColour label={words.text.accent} value={item.accent} onChange={(accent) => void set({ accent }, 'accent')} onDone={done} /> : null}
      <EditSelect label={words.text.back} value={item.back} options={optionsOf(VIDEO_EDIT_BACKS, words.text.backs)} onChange={(back) => void set({ back })} />
      {item.back === 'none' ? null : <EditColour label={words.text.backInk} value={item.backInk} onChange={(backInk) => void set({ backInk }, 'back-ink')} onDone={done} />}
      <EditChoice label={words.text.align} value={item.align} options={optionsOf(VIDEO_EDIT_ALIGNS, words.text.aligns)} onChange={(align) => void set({ align })} />
      <EditSelect label={words.text.arrive} value={item.arrive} options={optionsOf(VIDEO_EDIT_ARRIVALS, words.text.arrivals)} onChange={(arrive) => void set({ arrive })} />
      <Moves id={item.id} />
      <EditSwitch label={words.text.said} about={words.text.saidAbout} value={item.caption === true} onChange={(caption) => void set({ caption })} />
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

const SIDES = ['left', 'right', 'top', 'bottom'] as const satisfies ReadonlyArray<keyof VideoEditCrop>;

function LayerPanel({ placed }: { placed: PlacedItem<VideoEditLayer> }) {
  const { studio, player } = useEditRoom();
  const { item, start } = placed;
  const time = useTimeIn(placed, item.places !== undefined);
  const stands = layerPlaceAt(placed, time);
  // A clip this browser cannot draw has no size to go by.
  const source = asSeen(useEditSource(item.source));
  const { aspect } = useEditDoc();
  // Known once its file is here: how large it is to cover the film, and where the middle of it is then.
  const filling = source.state === 'ready' ? fillFrame(source, item.crop, VIDEO_EDIT_ASPECTS[aspect]) : null;
  const set = (patch: LayerPatch, gesture?: string) => void studio.change((doc) => setLayer(doc, item.id, patch), gesture ? { gesture: `${gesture}-${item.id}` } : {});
  const place = (patch: LayerPatch, gesture: string) => void studio.change((doc) => placeAt(doc, item.id, player.getState().time, { layer: patch }), { gesture: `${gesture}-${item.id}` });
  const done = () => studio.settle();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="layer">
      <PanelTitle title={words.layer.title} about={words.seconds(item.out - item.in)} onClose={() => studio.select(null)} />
      <EditSourceNote source={item.source} said={words.stage.states} style={FILM_CARD_STYLE} seen />
      {item.media === 'clip' ? (
        <div style={EDIT_TIGHT_STACK_STYLE}>
          <Text as="h3" variant="label">{words.shot.trim}</Text>
          <div style={EDIT_PAIR_STYLE}>
            <EditSeconds label={words.shot.start} value={item.in} onCommit={(value) => void studio.change((doc) => trimLayer(doc, item.id, { in: value }))} />
            <EditSeconds label={words.shot.end} value={item.out} onCommit={(value) => void studio.change((doc) => trimLayer(doc, item.id, { out: value }))} />
          </div>
        </div>
      ) : null}
      <Button variant="secondary" icon={Maximize} iconPosition="start" disabled={!filling} onClick={() => { if (filling) place({ ...filling, round: 0 }, 'fill'); done(); }}>{words.layer.fill}</Button>
      <EditSlider label={words.layer.width} value={stands.width} min={0.05} max={Math.max(1.5, filling?.width ?? 0)} step={0.01} show={percent} onChange={(width) => place({ width }, 'width')} onDone={done} />
      <EditSlider label={words.layer.across} value={stands.x} min={Math.min(0, filling?.x ?? 0)} max={Math.max(1, filling?.x ?? 1)} step={0.005} show={percent} onChange={(x) => place({ x }, 'x')} onDone={done} />
      <EditSlider label={words.layer.down} value={stands.y} min={Math.min(0, filling?.y ?? 0)} max={Math.max(1, filling?.y ?? 1)} step={0.005} show={percent} onChange={(y) => place({ y }, 'y')} onDone={done} />
      <EditSlider label={words.layer.turn} value={stands.turn} min={-180} max={180} step={1} show={(value) => `${Math.round(value)}°`} onChange={(turn) => place({ turn }, 'turn')} onDone={done} />
      <EditSlider label={words.layer.opacity} value={stands.opacity} min={0} max={1} step={0.01} show={percent} onChange={(opacity) => place({ opacity }, 'opacity')} onDone={done} />
      <Moves id={item.id} />
      <EditSlider label={words.layer.fade} value={item.fade} min={0} max={3} step={0.05} show={words.seconds} onChange={(fade) => set({ fade, fadeOut: item.fadeOut ?? item.fade }, 'fade')} onDone={done} />
      <EditSlider label={words.layer.fadeOut} value={item.fadeOut ?? item.fade} min={0} max={3} step={0.05} show={words.seconds} onChange={(fadeOut) => set({ fadeOut }, 'fade-out')} onDone={done} />
      <EditSelect<VideoEditBlend | 'whole'>
        label={words.layer.blend}
        value={item.blend ?? 'whole'}
        options={[{ value: 'whole', label: words.layer.whole }, ...optionsOf(VIDEO_EDIT_BLENDS, words.layer.blends)]}
        onChange={(blend) => set({ blend: blend === 'whole' ? null : blend })}
      />
      <EditSlider label={words.layer.round} value={item.round} min={0} max={1} step={0.01} show={percent} onChange={(round) => set({ round }, 'round')} onDone={done} />
      <EditSection title={words.layer.crop} open={item.crop !== undefined}>
        {SIDES.map((side) => (
          <EditSlider key={side} label={words.layer[side]} value={(item.crop ?? VIDEO_EDIT_NO_CROP)[side]} min={0} max={0.95} step={0.005} show={percent} onChange={(value) => set({ crop: { [side]: value } }, `crop-${side}`)} onDone={done} />
        ))}
      </EditSection>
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

/** A piece this long is listened to whole; of a longer one, the part that is used and some around it. */
const WHOLE_SONG_S = 600;
const AROUND_S = 30;

/** Where the music's beats are: found, or tapped while it plays, and what they are for. */
function Beats({ item }: { item: VideoEditSound }) {
  const { studio, player, sources, media } = useEditRoom();
  const { busy, run } = useEditWork<'beats'>();
  const beats = item.beats?.length ?? 0;
  const none = () => pushToast({ tone: 'info', message: words.sound.noBeats });
  const find = () => run('beats', async () => {
    const ready = await sources.settled(item.source);
    const whole = item.long <= WHOLE_SONG_S;
    const found = ready.state === 'ready' ? await (await media()).fileBeats(ready.file, whole ? 0 : Math.max(0, item.in - AROUND_S), whole ? item.long : Math.min(item.long, item.out + AROUND_S)) : [];
    if (found.length === 0) none();
    else studio.change((doc) => setBeats(doc, item.id, found), { select: studio.getState().selection });
  }, none);
  return (
    <div style={EDIT_TIGHT_STACK_STYLE} data-edit-beats={beats}>
      <Text as="h3" variant="label">{words.sound.beats}</Text>
      {beats > 0 ? <Text variant="bodySm">{words.sound.beatsFound(beats)}</Text> : null}
      <div style={EDIT_PAIR_STYLE}>
        {beats > 0
          ? <Button variant="secondary" onClick={() => { if (studio.change((doc) => cutOnBeats(doc, item.id), { select: studio.getState().selection })) pushToast({ tone: 'success', message: words.sound.onBeatsDone }); }}>{words.sound.onBeats}</Button>
          : <Button variant="secondary" pending={busy !== null} onClick={find}>{busy ? words.sound.finding : words.sound.findBeats}</Button>}
        <Button variant="secondary" onClick={() => void studio.change((doc) => tapBeat(doc, item.id, player.getState().time))}>{words.sound.tap}</Button>
        {beats > 0 ? <Button variant="secondary" onClick={() => void studio.change((doc) => setBeats(doc, item.id, []))}>{words.sound.clearBeats}</Button> : null}
      </div>
    </div>
  );
}

function SoundPanel({ placed, onReplace }: { placed: PlacedItem<VideoEditSound>; onReplace: (soundId: string) => void }) {
  const { studio, player } = useEditRoom();
  const { item, start, end } = placed;
  const set = (patch: SoundPatch, gesture?: string) => void studio.change((doc) => setSound(doc, item.id, patch), gesture ? { gesture: `${gesture}-${item.id}` } : {});
  const done = () => studio.settle();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="sound">
      <PanelTitle title={words.sound.title} about={words.seconds(end - start)} onClose={() => studio.select(null)} />
      <EditSourceNote source={item.source} said={words.sound.states} style={FILM_CARD_STYLE} going={words.sound.going} />
      <div>
        <Text variant="bodySm" className="break-words text-[var(--ui-text-primary)]">{item.name}</Text>
        {item.speaker ? <Text variant="bodySm">{words.sound.spokenBy(item.speaker)}</Text> : null}
      </div>
      <Button variant="secondary" icon={item.speaker ? Sparkles : RefreshCw} iconPosition="start" onClick={() => onReplace(item.id)}>{item.speaker ? words.sound.sayAgain : words.sound.replace}</Button>
      <EditChoice<VideoEditSoundRole> label={words.sound.role} value={item.role} options={optionsOf(VIDEO_EDIT_SOUND_ROLES, words.sound.roles)} onChange={(role) => set({ role })} />
      <EditSlider label={words.shot.volume} value={item.volume} min={0} max={L.volumeMax} step={0.01} show={percent} onChange={(volume) => set({ volume }, 'volume')} onDone={done} />
      <Levels id={item.id} />
      <EditSlider label={words.shot.fadeIn} value={item.fadeIn} min={0} max={L.fadeMaxS} step={0.1} show={words.seconds} onChange={(fadeIn) => set({ fadeIn }, 'fade-in')} onDone={done} />
      <EditSlider label={words.shot.fadeOut} value={item.fadeOut} min={0} max={L.fadeMaxS} step={0.1} show={words.seconds} onChange={(fadeOut) => set({ fadeOut }, 'fade-out')} onDone={done} />
      {item.role === 'music' ? <EditSwitch label={words.sound.duck} about={words.sound.duckAbout} value={item.duck} onChange={(duck) => set({ duck })} /> : null}
      <EditSwitch label={words.sound.follows} about={words.sound.followsAbout} value={item.shotId !== undefined} onChange={(follows) => set({ follows })} />
      {item.role === 'music' ? <Beats item={item} /> : null}
      <EditSection title={words.sound.change}>
        <EditSlider label={words.shot.speed} value={item.speed ?? 1} min={L.speedMin} max={L.speedMax} step={0.05} show={times} onChange={(speed) => set({ speed }, 'speed')} onDone={done} />
        <VoiceFields long={item.long} pitch={item.pitch} effect={item.effect} onPitch={(pitch) => set({ pitch }, 'pitch')} onEffect={(effect) => set({ effect })} onDone={done} />
        <EditSwitch label={words.shot.back} value={item.source.back === true} onChange={() => void studio.change((doc) => turnSound(doc, item.id))} />
      </EditSection>
      <div style={EDIT_PAIR_STYLE}>
        <EditSeconds label={words.sound.from} value={start} onCommit={(at) => set({ at })} />
        <EditSeconds label={words.text.stays} value={end - start} onCommit={(value) => void studio.change((doc) => trimItem(doc, item.id, { end: start + value }))} />
      </div>
      <ItemActions id={item.id} split={() => void studio.change((doc) => splitSoundAt(doc, item.id, player.getState().time))} />
    </div>
  );
}

/** Everything about what is chosen, or about the film while nothing is. */
export default function EditPanel({ onAdd, onReplace, onReplaceSound }: { onAdd: (place: RowPlace) => void; onReplace: (shotId: string) => void; onReplaceSound: (soundId: string) => void }) {
  const plan = useEditPlan();
  const selection = useEditStudio((state) => state.selection);
  const id = selection?.id;
  const shot = plan.shots.find((placed) => placed.shot.id === id);
  const text = plan.texts.find((placed) => placed.item.id === id);
  const layer = plan.layers.find((placed) => placed.item.id === id);
  const sound = plan.sounds.find((placed) => placed.item.id === id);
  const isJoin = selection?.kind === 'join' && shot !== undefined && shot.index > 0;
  const { open } = useFilmDesk();
  const { trouble } = useEditFilming();
  // It stays from one shot to the next: whoever sets the sound of one goes on to the sound of another.
  const [tab, setTab] = useState<ShotTab>('edit');
  // The form for a shot says it itself, where its button is.
  const inForm = isJoin ? gapFormIsOpen(open, shot.shot.id) : selection?.kind === 'shot' && shot !== undefined && filmFormOf(open, shot, plan) !== null;
  return (
    // Another thing chosen is another panel: it starts at its top.
    <aside key={`${selection?.kind ?? 'film'}-${id ?? ''}`} tabIndex={-1} className="ui-focus-ring" style={EDIT_PANEL_STYLE} data-edit-side>
      {trouble?.why === 'unsure' && !inForm ? <div style={{ ...FILM_CARD_STYLE, marginBottom: '0.75rem' }}><Unanswered /></div> : null}
      <UnansweredSound />
      {isJoin ? <JoinPanel placed={shot} before={plan.shots[shot.index - 1]} onAdd={onAdd} />
        : selection?.kind === 'own-sound' && shot ? <OwnSoundPanel placed={shot} />
          : shot ? <ShotPanel placed={shot} tab={tab} onTab={setTab} onReplace={onReplace} />
            : text ? <TextPanel placed={text} />
              : layer ? <LayerPanel placed={layer} />
                : sound ? <SoundPanel placed={sound} onReplace={onReplaceSound} />
                  : <EditFilmPanel />}
    </aside>
  );
}
