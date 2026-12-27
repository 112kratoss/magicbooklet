'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

import { Text } from '@/components/DesignSystem';
import { VIDEO_EDIT_ASPECTS } from '@/lib/video-edit-doc';
import { editClock } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditDoc, useEditPlan, useEditRoom } from '@/lib/use-video-edit';

import EditDialog from './EditDialog';
import { EditChoice } from './EditFields';
import { FILM_PICTURE_STYLE, FILM_PICTURE_TIME_STYLE, FILM_PICTURES_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.pictures;
const STEPS = [0.25, 0.5, 1, 2, 5] as const;
/** As many as are read in a few seconds, and as a person takes in at one look. */
const MOST = 180;
const GOOD = 48;

/** One picture of the film, drawn elsewhere and put here once it is there. */
function FilmPicture({ picture }: { picture: HTMLCanvasElement | undefined }) {
  const here = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (!picture || !here.current) return;
    Object.assign(here.current, { width: picture.width, height: picture.height });
    here.current.getContext('2d')?.drawImage(picture, 0, 0);
  }, [picture]);
  return <canvas ref={here} aria-hidden style={{ display: 'block', width: '100%', height: '100%' }} />;
}

/** The whole film as a sheet of pictures, to see it at one look and go to any of it. */
export default function EditPictures({ onClose }: { onClose: () => void }) {
  const room = useEditRoom();
  const doc = useEditDoc();
  const { length } = useEditPlan();
  const steps = STEPS.filter((step) => length / step <= MOST);
  const [every, setEvery] = useState<number>(() => steps.find((step) => length / step <= GOOD) ?? steps[steps.length - 1] ?? 5);
  const times = Array.from({ length: Math.max(1, Math.ceil(length / every - 1e-6)) }, (_, index) => index * every);
  return (
    <EditDialog name="pictures" title={words.title} about={words.about} closeLabel={words.close} onClose={onClose} tall>
      <div className="mb-4">
        <EditChoice label={words.every} value={String(every)} options={steps.map((step) => ({ value: String(step), label: `${step} s` }))} onChange={(step) => setEvery(Number(step))} />
      </div>
      <Sheet
        key={every}
        doc={doc}
        times={times}
        onChoose={(time) => {
          room.player.pause();
          room.player.seek(time);
          onClose();
        }}
      />
    </EditDialog>
  );
}

function Sheet({ doc, times, onChoose }: { doc: ReturnType<typeof useEditDoc>; times: readonly number[]; onChoose: (time: number) => void }) {
  const room = useEditRoom();
  const [drawn, setDrawn] = useState<ReadonlyMap<number, HTMLCanvasElement>>(new Map());
  const [state, setState] = useState<'drawing' | 'drawn' | 'none'>('drawing');
  // What it is drawn of is as it was when it was opened: nothing under a dialog changes.
  const [asked] = useState(() => ({ doc, times }));
  useEffect(() => {
    const stop = new AbortController();
    let some = false;
    void room.media()
      .then(({ filmPictures }) => filmPictures(asked.doc, asked.times, fileOfRoom(room), (index, picture) => {
        if (stop.signal.aborted) return;
        some = true;
        setDrawn((now) => new Map(now).set(index, picture));
      }, { siteFamily: room.siteFamily, signal: stop.signal }))
      .catch(() => {})
      .finally(() => {
        if (!stop.signal.aborted) setState(some ? 'drawn' : 'none');
      });
    return () => stop.abort();
  }, [room, asked]);
  if (state === 'none') return <p className="py-12 text-center text-sm text-[var(--ui-text-muted)]" role="status">{words.none}</p>;
  return (
    <>
      <div role="status" className="flex min-h-6 items-center gap-2">
        {state === 'drawing' ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden /><Text as="span" variant="bodySm">{words.drawing}</Text></> : null}
      </div>
      <ul style={FILM_PICTURES_STYLE} data-edit-pictures={state}>
        {asked.times.map((time, index) => (
          <li key={time}>
            <button type="button" className="ui-focus-ring" style={{ ...FILM_PICTURE_STYLE, aspectRatio: String(VIDEO_EDIT_ASPECTS[asked.doc.aspect]) }} aria-label={words.from(editClock(time))} onClick={() => onChoose(time)}>
              <FilmPicture picture={drawn.get(index)} />
              <span style={FILM_PICTURE_TIME_STYLE} aria-hidden>{editClock(time)}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
