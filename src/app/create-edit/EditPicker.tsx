'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Monitor, Music, Play, Plus, Square } from 'lucide-react';

import { Button, SegmentedControl, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { bringCreation, bringFile, placeBrought, type BringFailure, type BringFor, type Brought } from '@/lib/video-edit-bring';
import { VIDEO_EDIT_STOCK, cardSource, stockSource, type VideoEditStock } from '@/lib/video-edit-doc';
import type { EditCreation, EditCreationKind } from '@/lib/video-edit-library';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditRoom, type EditRoom } from '@/lib/use-video-edit';

import EditDialog from './EditDialog';
import { EditPoster } from './EditPoster';
import { EditColour } from './EditFields';
import { EDIT_ROW_STYLE, EDIT_STACK_STYLE, PICK_CARD_STYLE, PICK_CARDS_STYLE, PICK_CHOSEN_STYLE, PICK_GRID_STYLE, PICK_LISTEN_STYLE, PICK_NAME_STYLE, PICK_NUMBER_STYLE, PICK_SOUND_STYLE, PICK_STOCK_STYLE, PICK_TILE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.picker;

/** Files into the edit, wherever they came from: the picker's button or a drop on the page. */
export async function bringFilesIn(room: EditRoom, where: BringFor, files: readonly File[]): Promise<boolean> {
  const brought: Brought[] = [];
  const failed: BringFailure[] = [];
  // One after another: each is written whole to this browser's own store.
  for (const file of files) {
    const item = await bringFile(file, where.for === 'compare' ? room.files.lend : room.files.keep);
    if ('why' in item) failed.push(item);
    else brought.push(item);
  }
  if (failed.length > 0) {
    const [{ name, why }] = failed;
    pushToast({ tone: 'error', message: why === 'room' ? words.notKept : why === 'kind' ? words.notUsable(name) : words.notOpened(name) });
  }
  return placeBrought(room, where, brought);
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

/** The creator's own creations and files, to put in the edit: several into the row, one anywhere else. */
export default function EditPicker({ where, onClose }: { where: BringFor; onClose: () => void }) {
  const room = useEditRoom();
  const { library, sources } = room;
  const many = where.for === 'row';
  const kinds: PickKind[] = where.for === 'sound' ? ['sound', 'clip', 'stock'] : where.for === 'over' || where.for === 'compare' ? ['clip', 'picture'] : ['clip', 'picture', 'card'];
  const [kind, setKind] = useState<PickKind>(kinds[0]);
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
  const title = where.for === 'row' ? words.clips : where.for === 'over' ? words.over : where.for === 'sound' ? words.sounds : where.for === 'compare' ? words.compare : words.replace;
  return (
    <EditDialog
      name="picker"
      title={title}
      about={kind === 'stock' ? words.stock : kind === 'card' ? words.card : words.about}
      closeLabel={words.close}
      onClose={adding ? null : onClose}
      tall
      footer={(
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
          {/* An effect and a colour go in by one press of their own. */}
          {(kind === 'stock' || kind === 'card') && chosen.length === 0 ? null : (
            <Button variant="primary" disabled={chosen.length === 0} pending={adding} onClick={() => void add()}>{adding ? words.adding : words.add(chosen.length)}</Button>
          )}
        </>
      )}
    >
      <div className="mb-4">
        <SegmentedControl<PickKind> role="tab" options={kinds.map((value) => ({ value, label: words.kinds[value] }))} value={kind} onChange={setKind} ariaLabel={title} fill={false} />
      </div>
      {kind === 'stock' ? <StockSounds onBring={bring} /> : kind === 'card' ? <PlainColours onBring={bring} /> : <CreationPages key={kind} kind={kind} library={library} chosen={chosen} many={many} onPress={press} />}
    </EditDialog>
  );
}

type PickKind = EditCreationKind | 'stock' | 'card';

/** The sounds the editor makes itself: heard before they are taken, and put in with one press. */
function StockSounds({ onBring }: { onBring: (item: Brought) => void }) {
  const { sources } = useEditRoom();
  const [playing, setPlaying] = useState<VideoEditStock | null>(null);
  const heard = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => heard.current?.pause(), []);
  const readyOf = async (name: VideoEditStock) => {
    const ready = await sources.settled(stockSource(name));
    return ready.state === 'ready' ? ready : null;
  };
  const listen = async (name: VideoEditStock) => {
    heard.current?.pause();
    heard.current = null;
    if (playing === name) {
      setPlaying(null);
      return;
    }
    setPlaying(name);
    const ready = await readyOf(name);
    if (!ready) {
      setPlaying(null);
      return;
    }
    const sound = new Audio(ready.url);
    heard.current = sound;
    const over = () => {
      if (heard.current === sound) setPlaying(null);
    };
    sound.onended = over;
    await sound.play().catch(over);
  };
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
            <button type="button" className="ui-focus-ring" style={PICK_LISTEN_STYLE} aria-label={words.listen(label)} aria-pressed={playing === name} title={words.listen(label)} onClick={() => void listen(name)}>
              {playing === name ? <Square className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}
            </button>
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
