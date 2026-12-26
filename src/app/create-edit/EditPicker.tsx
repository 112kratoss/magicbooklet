'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2, Monitor, Music, Play } from 'lucide-react';

import { Button, SegmentedControl, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { bringCreation, bringFile, placeBrought, type BringFailure, type BringFor, type Brought } from '@/lib/video-edit-bring';
import type { EditCreation, EditCreationKind } from '@/lib/video-edit-library';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditRoom, type EditRoom } from '@/lib/use-video-edit';

import EditDialog from './EditDialog';
import { PICK_CHOSEN_STYLE, PICK_GRID_STYLE, PICK_NAME_STYLE, PICK_NUMBER_STYLE, PICK_SOUND_STYLE, PICK_TILE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.picker;

/** Files into the edit, wherever they came from: the picker's button or a drop on the page. */
export async function bringFilesIn(room: EditRoom, where: BringFor, files: readonly File[]): Promise<boolean> {
  const brought: Brought[] = [];
  const failed: BringFailure[] = [];
  // One after another: each is written whole to this browser's own store.
  for (const file of files) {
    const item = await bringFile(file, room.files);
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
      ) : creation.poster ? (
        <OptimizedPreviewImage previewSrc={creation.poster} alt="" sizes="160px" className="object-cover" />
      ) : <span className="line-clamp-3 px-3 text-xs text-[var(--ui-text-muted)]">{creation.name || words.unnamed}</span>}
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
  const kinds: EditCreationKind[] = where.for === 'sound' ? ['sound', 'clip'] : ['clip', 'picture'];
  const [kind, setKind] = useState<EditCreationKind>(kinds[0]);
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
  const title = where.for === 'row' ? words.clips : where.for === 'over' ? words.over : where.for === 'sound' ? words.sounds : words.replace;
  return (
    <EditDialog
      name="picker"
      title={title}
      about={words.about}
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
          <Button variant="primary" disabled={chosen.length === 0} pending={adding} onClick={() => void add()}>{adding ? words.adding : words.add(chosen.length)}</Button>
        </>
      )}
    >
      <div className="mb-4">
        <SegmentedControl<EditCreationKind> role="tab" options={kinds.map((value) => ({ value, label: words.kinds[value] }))} value={kind} onChange={setKind} ariaLabel={title} fill={false} />
      </div>
      <CreationPages key={kind} kind={kind} library={library} chosen={chosen} many={many} onPress={press} />
    </EditDialog>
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
