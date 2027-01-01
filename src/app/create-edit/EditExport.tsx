'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Download, Film, FolderPlus, Send } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { useConfirmation } from '@/components/useConfirmation';
import { handOverFilm } from '@/lib/post-film-handover';
import { POST_VIDEO_MAX_UPLOAD_BYTES } from '@/lib/post-video-limits';
import { uploadMediaToTemporaryStorage } from '@/lib/temporary-media-upload';
import { videoEditAddress } from '@/lib/video-edit-address';
import { videoEditSeenSources, type VideoEditSource } from '@/lib/video-edit-doc';
import { EDIT_EXPORT_DEFAULTS, EDIT_EXPORT_RATES, EDIT_EXPORT_SIDES, editFileNameOf, planEditExport, type EditExportRate, type EditExportSettings, type EditExportSide } from '@/lib/video-edit-export-plan';
import { asSeen, type EditSourceState } from '@/lib/video-edit-sources';
import { planVideoEdit } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditDoc, useEditPlan, useEditRoom } from '@/lib/use-video-edit';

import { PROJECT_MAX_SHOTS } from '../../../ugc-mobile/lib/post-project-policy/post-project-policy';

import EditDialog from './EditDialog';
import { EditChoice, EditSwitch, EditTrouble } from './EditFields';
import { EDIT_STACK_STYLE, PROGRESS_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.export;

type Making =
  | { state: 'choose'; trouble: string | null }
  | { state: 'making'; part: number }
  /** `isTaken`: it was downloaded, saved or went to a post, so nothing goes with this page. */
  | { state: 'done'; file: File; url: string; seconds: number; sound: 'whole' | 'opus' | 'none'; isTaken: boolean };

/** Whether the film was saved to Studio. `part`: how much of it is there, null once all of it is and it is being put away. */
type Saving = { state: 'no'; trouble: string | null } | { state: 'going'; part: number | null } | { state: 'yes'; id: string };
const UNSAVED: Saving = { state: 'no', trouble: null };

const creationAddress = (id: string): string => `/creations?generation=${encodeURIComponent(id)}`;

/** Why no film can be made of what there is: something in it would be black, or not heard. Null where all of it is here. */
function whatIsMissing(shots: ReadonlyArray<EditSourceState['state']>, beside: ReadonlyArray<EditSourceState['state']>): string | null {
  const black = shots.filter((state) => state !== 'ready');
  if (black.length > 0) return black.every((state) => state === 'broken') ? words.cannotShow(black.length) : words.notAll(black.length);
  const making = beside.filter((state) => state === 'filming').length;
  if (making > 0) return words.stillMade(making);
  const missing = beside.filter((state) => state !== 'ready').length;
  return missing > 0 ? words.notBeside(missing) : null;
}

export default function EditExport({ userId, onClose, onHasFilm, leave }: {
  /** Whose film it is: it is handed to their post page alone. */
  userId: string;
  onClose: () => void;
  /** Told whether there is a film here that would be gone with the page. */
  onHasFilm: (has: boolean) => void;
  /** The way out of the editor once there is nothing to ask. */
  leave: (navigate: () => void) => void;
}) {
  const router = useRouter();
  const askToConfirm = useConfirmation();
  const room = useEditRoom();
  const { id, studio, sources, media, player, siteFamily, saves, api } = room;
  const doc = useEditDoc();
  const plan = useEditPlan();
  // As many pictures a second as the film is cut by, unless somebody says otherwise.
  const [settings, setSettings] = useState<EditExportSettings>(() => ({ ...EDIT_EXPORT_DEFAULTS, fps: doc.rate ?? EDIT_EXPORT_DEFAULTS.fps }));
  const [making, setMaking] = useState<Making>({ state: 'choose', trouble: null });
  const [posting, setPosting] = useState(false);
  const [saving, setSaving] = useState<Saving>(UNSAVED);
  /** This film's save, the same for every try of it: its key, and where the film is once it went up. */
  const save = useRef<{ key: string; storagePath: string | null } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  useEffect(() => () => {
    stop.current?.abort();
    if (url.current) URL.revokeObjectURL(url.current);
  }, []);

  // One on its way to Studio is not there yet, though it was downloaded: leaving would end the save unheard.
  const hasFilm = making.state === 'making' || (making.state === 'done' && (!making.isTaken || saving.state === 'going'));
  useEffect(() => {
    onHasFilm(hasFilm);
    return () => onHasFilm(false);
  }, [onHasFilm, hasFilm]);

  const size = planEditExport(doc.aspect, plan.length, settings);
  const empty = plan.length <= 0;

  /**
   * The edit once all that is seen and heard in it is here: what had not arrived would be black. An edit
   * learns how long a clip is from the clip itself, so it is read again until it stands still.
   */
  const arrived = useCallback(async (signal: AbortSignal) => {
    const seen = async (source: VideoEditSource) => asSeen(await sources.settled(source)).state;
    const heard = async (source: VideoEditSource) => (await sources.settled(source)).state;
    for (;;) {
      const { doc: now } = studio.getState();
      const { shots, layers, sounds } = planVideoEdit(now);
      const [row, over, under] = await Promise.all([
        Promise.all(shots.map(({ shot }) => seen(shot.source))),
        Promise.all(layers.map(({ item }) => seen(item.source))),
        Promise.all(sounds.map(({ item }) => heard(item.source))),
      ]);
      if (signal.aborted) return null;
      if (studio.getState().doc === now) return { doc: now, missing: whatIsMissing(row, [...over, ...under]) };
    }
  }, [studio, sources]);

  const start = async () => {
    player.pause();
    const controller = new AbortController();
    stop.current = controller;
    setMaking({ state: 'making', part: 0 });
    try {
      const whole = await arrived(controller.signal);
      if (!whole) return;
      if (whole.missing) {
        setMaking({ state: 'choose', trouble: whole.missing });
        return;
      }
      const { exportEdit } = await media();
      const made = await exportEdit(whole.doc, settings, fileOfRoom(room), {
        siteFamily,
        signal: controller.signal,
        onProgress: (part) => {
          if (!controller.signal.aborted) setMaking({ state: 'making', part });
        },
      });
      if (controller.signal.aborted) return;
      if (!made.ok) {
        setMaking({ state: 'choose', trouble: made.reason === 'unsupported' ? words.unsupported : made.reason === 'unseen' ? words.unseen : words.failed });
        return;
      }
      const file = new File([made.film], editFileNameOf(whole.doc.name), { type: 'video/mp4' });
      url.current = URL.createObjectURL(file);
      setMaking({ state: 'done', file, url: url.current, seconds: planVideoEdit(whole.doc).length, sound: made.sound, isTaken: false });
    } catch {
      if (!controller.signal.aborted) setMaking({ state: 'choose', trouble: words.failed });
    }
  };
  const cancel = () => {
    stop.current?.abort();
    setMaking({ state: 'choose', trouble: null });
  };
  const again = () => {
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = null;
    save.current = null;
    setSaving(UNSAVED);
    setMaking({ state: 'choose', trouble: null });
  };
  const taken = () => setMaking((now) => (now.state === 'done' ? { ...now, isTaken: true } : now));
  const close = async () => {
    if (!hasFilm || (await askToConfirm(VIDEO_EDIT_WORDS.leave.film))) onClose();
  };
  const keep = async (file: File, seconds: number) => {
    const controller = new AbortController();
    stop.current = controller;
    const film = (save.current ??= { key: crypto.randomUUID(), storagePath: null });
    setSaving({ state: 'going', part: 0 });
    try {
      // The creation is named as the edit is stored.
      await saves.flush();
      film.storagePath ??= (await uploadMediaToTemporaryStorage(file, {
        userId,
        signal: controller.signal,
        onProgress: ({ fraction }) => {
          if (!controller.signal.aborted) setSaving({ state: 'going', part: fraction });
        },
      })).storagePath;
      if (controller.signal.aborted) return;
      setSaving({ state: 'going', part: null });
      const answer = await api.saveFilm(id, { storagePath: film.storagePath, seconds }, film.key);
      if (controller.signal.aborted) return;
      if (answer.ok) {
        setSaving({ state: 'yes', id: answer.body.film.id });
        taken();
        return;
      }
      // What went up is no use to the next try: it goes up again. Else it is still there, or the film is saved and the next try finds it.
      if (answer.code === 'EDIT_FILM_REFUSED') film.storagePath = null;
      const trouble = answer.status === 429 ? words.saveLimit : answer.code === 'EDIT_FILM_BEING_SAVED' ? words.saveGoes : answer.status === 0 ? words.saveUnheard : answer.code === 'EDIT_NOT_FOUND' ? words.saveGone : words.saveFailed;
      setSaving({ state: 'no', trouble });
    } catch (error) {
      // An upload that is refused says why: the room an account has for uploads is used up, most of all. A lost connection says nothing of use.
      const why = error instanceof Error && !(error instanceof TypeError) ? error.message : '';
      if (!controller.signal.aborted) setSaving({ state: 'no', trouble: why || words.saveFailed });
    }
  };
  const post = async (file: File) => {
    setPosting(true);
    // The film goes along. What of the edit cannot be stored is told first: that would stay behind and be gone.
    if (!(await saves.flush())) {
      if (!(await askToConfirm(VIDEO_EDIT_WORDS.leave.unsaved))) {
        setPosting(false);
        return;
      }
      room.leaveUnsaved();
    }
    const film = handOverFilm({ file, title: doc.name === VIDEO_EDIT_WORDS.list.untitled ? '' : doc.name }, userId);
    const back = encodeURIComponent(videoEditAddress({ id }));
    const shots = videoEditSeenSources(doc).filter((source) => sources.get(source).state === 'ready').slice(0, PROJECT_MAX_SHOTS).map((source) => source.id);
    // A film of the creator's own creations is posted as a project: the film, and what it was made of.
    leave(() => router.push(`/post/new?${shots.length > 0 ? `project=1&generationIds=${shots.join(',')}` : 'from=edit'}&film=${film}&returnTo=${back}`));
  };

  const goToStudio = (event: MouseEvent<HTMLAnchorElement>, creation: string) => {
    // A new tab is the browser's to open: the editor stays.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    leave(() => router.push(creationAddress(creation)));
  };
  const isTooLarge = making.state === 'done' && making.file.size > POST_VIDEO_MAX_UPLOAD_BYTES;

  return (
    <EditDialog name="export" title={making.state === 'done' ? words.done : words.title} closeLabel={words.close} onClose={making.state === 'making' || posting ? null : () => void close()} stays={hasFilm}>
      <div style={{ ...EDIT_STACK_STYLE, gap: '1rem', paddingBottom: '0.5rem' }} data-edit-export={making.state}>
        {making.state === 'choose' ? (
          <>
            <EditChoice label={words.side} value={String(settings.side)} options={EDIT_EXPORT_SIDES.map((side) => ({ value: String(side), label: words.sides[side] }))} onChange={(side) => setSettings({ ...settings, side: Number(side) as EditExportSide })} />
            <EditChoice label={words.rate} value={String(settings.fps)} options={EDIT_EXPORT_RATES.map((fps) => ({ value: String(fps), label: String(fps) }))} onChange={(fps) => setSettings({ ...settings, fps: Number(fps) as EditExportRate })} />
            {doc.texts.some((text) => text.caption) ? <EditSwitch label={words.captions} about={words.captionsAbout} value={settings.captions !== false} onChange={(captions) => setSettings({ ...settings, captions })} /> : null}
            <EditSwitch label={words.loud} about={words.loudAbout} value={settings.loud !== false} onChange={(loud) => setSettings({ ...settings, loud })} />
            <Text variant="bodySm">{empty ? words.empty : `${size.width} × ${size.height} · ${words.about(plan.length, size.bytes)}`}</Text>
            <Text variant="bodySm">{words.here}</Text>
            {making.trouble ? <EditTrouble>{making.trouble}</EditTrouble> : null}
            <Button variant="primary" icon={Film} iconPosition="start" disabled={empty} onClick={() => void start()}>{words.start}</Button>
          </>
        ) : null}
        {making.state === 'making' ? (
          <>
            <div style={PROGRESS_STYLE} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(making.part * 100)} aria-label={words.title}>
              <div style={{ height: '100%', width: `${making.part * 100}%`, backgroundColor: 'var(--ui-primary)', transition: 'width 200ms linear' }} />
            </div>
            <Text variant="bodySm">{words.going(making.part)}</Text>
            <Text variant="bodySm">{words.stay}</Text>
            <Button variant="secondary" onClick={cancel}>{words.stop}</Button>
          </>
        ) : null}
        {making.state === 'done' ? (
          <>
            <video src={making.url} controls playsInline aria-label={doc.name} style={{ width: '100%', maxHeight: '46dvh', borderRadius: 'var(--ui-radius-lg)', backgroundColor: '#000' }} data-edit-made />
            {making.sound === 'whole' ? null : <Text variant="bodySm">{making.sound === 'none' ? words.silent : words.opus}</Text>}
            {isTooLarge ? <Text variant="bodySm">{words.tooLarge}</Text> : null}
            <a href={making.url} download={making.file.name} className="ui-button ui-button-primary ui-focus-ring" onClick={taken}>
              <Download className="h-4 w-4" aria-hidden />
              {words.download}
            </a>
            {saving.state === 'yes' ? (
              <Link href={creationAddress(saving.id)} className="ui-button ui-button-secondary ui-focus-ring" data-edit-saved-film={saving.id} onClick={(event) => goToStudio(event, saving.id)}>
                {words.seeSaved}
              </Link>
            ) : (
              <Button variant="secondary" icon={FolderPlus} iconPosition="start" pending={saving.state === 'going'} disabled={isTooLarge || posting} onClick={() => void keep(making.file, making.seconds)}>
                {saving.state === 'going' ? words.saving(saving.part) : words.save}
              </Button>
            )}
            {saving.state === 'yes' ? <div role="status"><Text variant="bodySm">{words.saved}</Text></div> : null}
            {saving.state === 'no' && saving.trouble ? <EditTrouble>{saving.trouble}</EditTrouble> : null}
            <Button variant="secondary" icon={Send} iconPosition="start" pending={posting} disabled={isTooLarge || saving.state === 'going'} onClick={() => void post(making.file)}>{posting ? words.posting : words.post}</Button>
            <Button variant="ghost" disabled={posting || saving.state === 'going'} onClick={again}>{words.again}</Button>
          </>
        ) : null}
      </div>
    </EditDialog>
  );
}
