'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Monitor, Music, Play, Plus } from 'lucide-react';

import { Button, SegmentedControl, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { bringCreation, bringFile, placeBrought, type BringFailure, type BringFor, type Brought } from '@/lib/video-edit-bring';
import { VIDEO_EDIT_LIMITS, VIDEO_EDIT_STOCK, cardSource, stockSource, type VideoEditSound, type VideoEditStock } from '@/lib/video-edit-doc';
import type { EditCreation, EditCreationKind } from '@/lib/video-edit-library';
import { EDIT_VOICES } from '@/lib/video-edit-made-sounds';
import { placeIndex } from '@/lib/video-edit-row-place';
import type { SoundDraft, SoundPlace } from '@/lib/video-edit-sound-run';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditListed, useEditMaking, useEditRoom, type EditRoom } from '@/lib/use-video-edit';

import EditDialog from './EditDialog';
import { EditPoster } from './EditPoster';
import { EditColour } from './EditFields';
import { EffectForm, ListenButton, MakeFoot, VoiceForm, useListen } from './EditMake';
import { EDIT_ROW_STYLE, EDIT_STACK_STYLE, PICK_CARD_STYLE, PICK_CARDS_STYLE, PICK_CHOSEN_STYLE, PICK_GRID_STYLE, PICK_NAME_STYLE, PICK_NUMBER_STYLE, PICK_SOUND_STYLE, PICK_STOCK_STYLE, PICK_TILE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.picker;

/** Files into the edit, wherever they came from: the picker's button or a drop on the page. */
export async function bringFilesIn(room: EditRoom, where: BringFor, files: readonly File[]): Promise<boolean> {
  const brought: Brought[] = [];
  const failed: BringFailure[] = [];
  // One after another: each is written whole to this browser's own store.
  for (const file of files) {
    const item = await bringFile(file, where.for === 'compare' ? room.files.lend : room.files.keep, { forSound: where.for === 'sound' });
    if ('why' in item) failed.push(item);
    else brought.push(item);
  }
  if (failed.length > 0) {
    const [{ name, why }] = failed;
    pushToast({ tone: 'error', message: why === 'room' ? words.notKept : why === 'kind' ? words.notUsable(name) : why === 'shown' ? words.notShown(name) : words.notOpened(name) });
  }
  const placed = placeBrought(room, where, brought);
  const long = brought.find(({ media, seconds }) => media === 'clip' && seconds > VIDEO_EDIT_LIMITS.lengthS);
  if (placed && long && where.for === 'row') pushToast({ tone: 'info', message: words.longer(long.name) });
  return placed;
}

function CreationTile({ creation, order, many, onPress }: { creation: EditCreation; order: number; many: boolean; onPress: () => void }) {
  const chosen = order > 0;
  const isSound = creation.kind === 'sound';
  return (
    <button
      type="button"
      className="ui-focus-ring"
      aria-pressed={chosen}
      aria-label={creation.name || words.unnamed}
      title={creation.name || undefined}
      data-edit-pick={creation.id}
      style={isSound ? { ...PICK_SOUND_STYLE, borderColor: chosen ? 'var(--ui-primary)' : 'transparent' } : chosen ? PICK_CHOSEN_STYLE : PICK_TILE_STYLE}
      onClick={onPress}
    >
      {isSound ? (
        <>
          <Music className="h-4 w-4 shrink-0" aria-hidden />
          <span className="min-w-0 truncate">{creation.name || words.unnamed}</span>
        </>
      ) : (
        <EditPoster src={creation.poster} sizes="160px">
          <span className="line-clamp-3 px-3 text-xs text-[var(--ui-text-muted)]">{creation.name || words.unnamed}</span>
        </EditPoster>
      )}
      {creation.kind === 'clip' ? <span style={PICK_NAME_STYLE} aria-hidden><Play className="h-3 w-3" /></span> : null}
      {chosen ? <span style={PICK_NUMBER_STYLE} aria-hidden>{many ? order : '✓'}</span> : null}
    </button>
  );
}

/** What is written in the sound sheet: what was typed for this place before, or what the sound that stands there was made from. */
function useSoundDraft(place: SoundPlace, sounds: readonly VideoEditSound[]) {
  const { making } = useEditRoom();
  const old = sounds.find(({ id }) => id === place.insteadOf);
  const from = useEditListed(old?.source.kind === 'creation' ? old.source.id : null);
  const [draft, setDraft] = useState(() => making.draftOf(place));
  const keep = (next: SoundDraft) => {
    setDraft(next);
    making.keepDraft(place, next);
  };
  const madeFrom = (kind: VideoEditSound['role']): string => (old?.role === kind ? from?.prompt ?? '' : '');
  // The next line is spoken by the voice of the last one until somebody says otherwise.
  const spoke = old?.speaker ?? sounds.findLast((sound) => sound.speaker)?.speaker;
  const speaker = EDIT_VOICES.find(({ name }) => name === (draft.speaker ?? spoke))?.name ?? EDIT_VOICES[0].name;
  return {
    old,
    line: draft.voice ?? madeFrom('voice'),
    sound: draft.effect ?? madeFrom('effect'),
    speaker,
    change: (patch: Partial<SoundDraft>) => {
      keep({ ...draft, ...patch });
      making.forget();
    },
    made: () => keep({ voice: null, effect: null, speaker: null }),
  };
}

/** The creator's own creations and files, to put in the edit: several into the row, one anywhere else. A sound can be made here too. */
export default function EditPicker({ where, onClose }: { where: BringFor; onClose: () => void }) {
  const room = useEditRoom();
  const { library, sources } = room;
  const many = where.for === 'row';
  const kinds: PickKind[] = where.for === 'sound' ? ['voice', 'effect', 'sound', 'clip'] : where.for === 'over' || where.for === 'compare' ? ['clip', 'picture'] : ['clip', 'picture', 'card'];
  const place: SoundPlace = where.for === 'sound' ? where : { time: 0 };
  const { shots, sounds } = useEditDoc();
  const { old, line, sound, speaker, change, made } = useSoundDraft(place, sounds);
  const [kind, setKind] = useState<PickKind>(old ? (old.role === 'music' ? 'sound' : old.role) : kinds[0]);
  const { starting } = useEditMaking();
  const [wordless, setWordless] = useState(false);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const say = (patch: Partial<SoundDraft>) => {
    setWordless(false);
    change(patch);
  };
  const [chosen, setChosen] = useState<EditCreation[]>([]);
  const [adding, setAdding] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const press = (creation: EditCreation) => setChosen((now) => (
    now.some(({ id }) => id === creation.id) ? now.filter(({ id }) => id !== creation.id) : many ? [...now, creation] : [creation]
  ));
  const add = async () => {
    setAdding(true);
    sources.know(chosen);
    const items = await Promise.all(chosen.map(bringCreation));
    const lost = chosen.find((_, index) => items[index] === null);
    if (lost) pushToast({ tone: 'error', message: words.notOpened(lost.name || words.unnamed) });
    const placed = placeBrought(room, where, items.filter((item) => item !== null));
    setAdding(false);
    if (placed) onClose();
  };
  const bring = (item: Brought) => {
    if (placeBrought(room, where, [item])) onClose();
  };
  const soundTitle = old?.role === 'voice' ? VIDEO_EDIT_WORDS.sound.sayAgain : old ? words.replaceSound : words.sounds;
  const index = where.for === 'row' ? placeIndex(shots, where.place) : 0;
  const rowTitle = index === shots.length ? words.clips : index === 0 ? words.clipsFirst : words.clipsAfter(index);
  const title = where.for === 'row' ? rowTitle : where.for === 'over' ? words.over : where.for === 'sound' ? soundTitle : where.for === 'compare' ? words.compare : words.replace;
  return (
    <EditDialog
      name="picker"
      title={title}
      about={kind === 'voice' || kind === 'effect' || kind === 'card' ? words[kind] : words.about}
      closeLabel={words.close}
      // What a start on its way comes to is said here.
      onClose={adding || starting ? null : onClose}
      tall
      footer={kind === 'voice' || kind === 'effect' ? (
        <MakeFoot
          key={kind}
          ask={kind === 'voice' ? { kind, words: line, voice: speaker } : { kind, words: sound }}
          place={place}
          onWordless={() => {
            setWordless(true);
            field.current?.focus();
          }}
          onMade={() => {
            // Whoever went on writing while it was on its way writes the next one: nothing is closed under that hand.
            if (room.making.wroteOn(place) || (field.current !== null && field.current === document.activeElement)) {
              pushToast({ tone: 'success', message: VIDEO_EDIT_WORDS.make.goesOn });
              return;
            }
            made();
            onClose();
          }}
        />
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Button variant="secondary" icon={Monitor} iconPosition="start" disabled={adding} onClick={() => input.current?.click()}>{words.fromComputer}</Button>
            <Text variant="bodySm">{words.fromComputerAbout}</Text>
            <input
              ref={input}
              type="file"
              hidden
              multiple={many}
              accept={where.for === 'sound' ? 'audio/*,video/*' : 'video/*,image/*'}
              data-edit-files
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = '';
                if (files.length === 0) return;
                setAdding(true);
                void bringFilesIn(room, where, files).then((placed) => {
                  setAdding(false);
                  if (placed) onClose();
                });
              }}
            />
          </div>
          {/* A colour goes in by one press of its own. */}
          {kind === 'card' && chosen.length === 0 ? null : (
            <Button variant="primary" disabled={chosen.length === 0} pending={adding} onClick={() => void add()}>{adding ? words.adding : words.add(chosen.length)}</Button>
          )}
        </>
      )}
    >
      <div className="mb-4">
        <SegmentedControl<PickKind>
          role="tab"
          options={kinds.map((value) => ({ value, label: words.kinds[value] }))}
          value={kind}
          onChange={(next) => {
            setKind(next);
            setWordless(false);
          }}
          ariaLabel={title}
          fill={false}
        />
      </div>
      {kind === 'voice' ? (
        <VoiceForm said={line} wordless={wordless} onSay={(voice) => say({ voice })} field={field} speaker={speaker} onSpeaker={(name) => say({ speaker: name })} />
      ) : kind === 'effect' ? (
        <div style={EDIT_STACK_STYLE}>
          <EffectForm said={sound} wordless={wordless} onSay={(effect) => say({ effect })} field={field} />
          <Text variant="label">{VIDEO_EDIT_WORDS.make.free}</Text>
          <StockSounds onBring={bring} />
        </div>
      ) : kind === 'card' ? <PlainColours onBring={bring} /> : <CreationPages key={kind} kind={kind} library={library} chosen={chosen} many={many} onPress={press} />}
    </EditDialog>
  );
}

type PickKind = EditCreationKind | 'voice' | 'effect' | 'card';

/** The sounds the editor makes itself: heard before they are taken, and put in with one press. */
function StockSounds({ onBring }: { onBring: (item: Brought) => void }) {
  const { sources } = useEditRoom();
  const readyOf = async (name: VideoEditStock) => {
    const ready = await sources.settled(stockSource(name));
    return ready.state === 'ready' ? ready : null;
  };
  const { playing, listen } = useListen<VideoEditStock>(async (name) => (await readyOf(name))?.url ?? null);
  const add = async (name: VideoEditStock) => {
    const ready = await readyOf(name);
    if (ready) onBring({ media: 'sound', source: stockSource(name), name: VIDEO_EDIT_WORDS.sound.stock[name], seconds: ready.seconds, width: 0, height: 0 });
  };
  return (
    <ul style={PICK_STOCK_STYLE}>
      {VIDEO_EDIT_STOCK.map((name) => {
        const label = VIDEO_EDIT_WORDS.sound.stock[name];
        return (
          <li key={name} style={EDIT_ROW_STYLE}>
            <ListenButton name={label} playing={playing === name} onPress={() => void listen(name)} />
            <button type="button" className="ui-focus-ring" style={{ ...PICK_SOUND_STYLE, padding: '0 1rem', justifyContent: 'space-between' }} aria-label={words.addNamed(label)} data-edit-stock={name} onClick={() => void add(name)}>
              {label}
              <Plus className="h-4 w-4" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const COLOURS = ['#000000', '#ffffff', '#1c1c22', '#ff6a4d', '#d8452f', '#f2b134', '#2f9e6e', '#2f6fe0', '#5b3fd1', '#f3e9dc'] as const;

/** Plain colours, to put words on. */
function PlainColours({ onBring }: { onBring: (item: Brought) => void }) {
  const [own, setOwn] = useState('#2f6fe0');
  const add = (ink: string) => onBring({ media: 'picture', source: cardSource(ink), name: words.cardName, seconds: 0, width: 0, height: 0 });
  return (
    <div style={EDIT_STACK_STYLE}>
      <ul style={PICK_CARDS_STYLE}>
        {COLOURS.map((ink) => (
          <li key={ink}><button type="button" className="ui-focus-ring" style={{ ...PICK_CARD_STYLE, backgroundColor: ink }} aria-label={words.colour(ink)} data-edit-card={ink} onClick={() => add(ink)} /></li>
        ))}
      </ul>
      <EditColour label={words.ownColour} value={own} onChange={setOwn} onDone={() => {}} />
      <Button variant="secondary" icon={Plus} iconPosition="start" onClick={() => add(own)}>{words.addColour}</Button>
    </div>
  );
}

/** One kind of creation, a page at a time. */
function CreationPages({ kind, library, chosen, many, onPress }: { kind: EditCreationKind; library: EditRoom['library']; chosen: readonly EditCreation[]; many: boolean; onPress: (creation: EditCreation) => void }) {
  const [listed, setListed] = useState<EditCreation[]>([]);
  // The next page: undefined before the first answer, null after the last.
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [state, setState] = useState<'reading' | 'read' | 'failed'>('reading');
  const [asked, setAsked] = useState<{ cursor: string | null }>({ cursor: null });
  useEffect(() => {
    let here = true;
    library.page(kind, asked.cursor).then(
      (page) => {
        if (!here) return;
        // One finished since the last page moves the rest down: each is listed once.
        setListed((now) => [...now, ...page.creations.filter(({ id }) => !now.some((known) => known.id === id))]);
        setCursor(page.next);
        setState('read');
      },
      () => (here ? setState('failed') : undefined),
    );
    return () => {
      here = false;
    };
  }, [library, kind, asked]);
  const readOn = () => {
    setState('reading');
    setAsked({ cursor: cursor ?? null });
  };
  return (
    <>
      <ul style={kind === 'sound' ? { display: 'grid', gap: '0.5rem' } : PICK_GRID_STYLE}>
        {listed.map((creation) => (
          <li key={creation.id}>
            <CreationTile creation={creation} order={chosen.findIndex(({ id }) => id === creation.id) + 1} many={many} onPress={() => onPress(creation)} />
          </li>
        ))}
      </ul>
      <div role="status">
        {state === 'read' && listed.length === 0 && cursor === null ? <p className="py-12 text-center text-sm text-[var(--ui-text-muted)]">{words.none[kind]}</p> : null}
      </div>
      <div className="flex min-h-12 items-center justify-center gap-3 py-4">
        {state === 'reading' ? (
          <Loader2 className="h-5 w-5 animate-spin text-[var(--ui-text-muted)]" aria-label={words.loading} />
        ) : state === 'failed' || cursor ? (
          <>
            {state === 'failed' ? <Text variant="bodySm">{words.failed}</Text> : null}
            <Button variant="secondary" onClick={readOn}>{state === 'failed' ? words.retry : words.more}</Button>
          </>
        ) : null}
      </div>
    </>
  );
}
