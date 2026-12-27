'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, Film, Send } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { handOverFilm } from '@/lib/post-film-handover';
import { videoEditAddress } from '@/lib/video-edit-address';
import { videoEditSeenSources } from '@/lib/video-edit-doc';
import { EDIT_EXPORT_DEFAULTS, EDIT_EXPORT_RATES, EDIT_EXPORT_SIDES, editFileNameOf, planEditExport, type EditExportRate, type EditExportSettings, type EditExportSide } from '@/lib/video-edit-export-plan';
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
  | { state: 'done'; file: File; url: string; silent: boolean };

export default function EditExport({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const room = useEditRoom();
  const { id, sources, media, player, siteFamily, saves } = room;
  const doc = useEditDoc();
  const plan = useEditPlan();
  // As many pictures a second as the film is cut by, unless somebody says otherwise.
  const [settings, setSettings] = useState<EditExportSettings>(() => ({ ...EDIT_EXPORT_DEFAULTS, fps: doc.rate ?? EDIT_EXPORT_DEFAULTS.fps }));
  const [making, setMaking] = useState<Making>({ state: 'choose', trouble: null });
  const stop = useRef<AbortController | null>(null);
  const url = useRef<string | null>(null);
  useEffect(() => () => {
    stop.current?.abort();
    if (url.current) URL.revokeObjectURL(url.current);
  }, []);

  const size = planEditExport(doc.aspect, plan.length, settings);
  const empty = plan.length <= 0;

  const start = async () => {
    player.pause();
    const controller = new AbortController();
    stop.current = controller;
    setMaking({ state: 'making', part: 0 });
    // Everything the film shows, loaded first: what has not arrived would be black in it.
    const wanted = [...doc.shots, ...doc.layers, ...doc.sounds].map(({ source }) => source);
    const settled = await Promise.all(wanted.map((source) => sources.settled(source)));
    if (controller.signal.aborted) return;
    const notHere = settled.map(({ state }) => state !== 'ready');
    const shots = notHere.slice(0, doc.shots.length).filter(Boolean).length;
    const beside = notHere.slice(doc.shots.length).filter(Boolean).length;
    if (shots > 0 || beside > 0) {
      const stillMade = settled.slice(doc.shots.length).filter(({ state }) => state === 'filming').length;
      setMaking({ state: 'choose', trouble: shots > 0 ? words.notAll(shots) : stillMade > 0 ? words.stillMade(stillMade) : words.notBeside(beside) });
      return;
    }
    try {
      const { exportEdit } = await media();
      const made = await exportEdit(doc, settings, fileOfRoom(room), {
        siteFamily,
        signal: controller.signal,
        onProgress: (part) => {
          if (!controller.signal.aborted) setMaking({ state: 'making', part });
        },
      });
      if (controller.signal.aborted) return;
      if (!made.ok) {
        setMaking({ state: 'choose', trouble: made.reason === 'unsupported' ? words.unsupported : words.failed });
        return;
      }
      const file = new File([made.film], editFileNameOf(doc.name), { type: 'video/mp4' });
      url.current = URL.createObjectURL(file);
      setMaking({ state: 'done', file, url: url.current, silent: made.silent });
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
    setMaking({ state: 'choose', trouble: null });
  };
  const post = async (file: File) => {
    handOverFilm({ file, title: doc.name === VIDEO_EDIT_WORDS.list.untitled ? '' : doc.name });
    await saves.flush();
    const back = encodeURIComponent(videoEditAddress({ id }));
    const shots = videoEditSeenSources(doc).filter((source) => sources.get(source).state === 'ready').slice(0, PROJECT_MAX_SHOTS).map((source) => source.id);
    // A film of the creator's own creations is posted as a project: the film, and what it was made of.
    router.push(shots.length > 0 ? `/post/new?project=1&generationIds=${shots.join(',')}&returnTo=${back}` : `/post/new?from=edit&returnTo=${back}`);
  };

  return (
    <EditDialog name="export" title={making.state === 'done' ? words.done : words.title} closeLabel={words.close} onClose={making.state === 'making' ? null : onClose}>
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
            {making.silent ? <Text variant="bodySm">{words.silent}</Text> : null}
            <a href={making.url} download={making.file.name} className="ui-button ui-button-primary ui-focus-ring">
              <Download className="h-4 w-4" aria-hidden />
              {words.download}
            </a>
            <Button variant="secondary" icon={Send} iconPosition="start" onClick={() => void post(making.file)}>{words.post}</Button>
            <Button variant="ghost" onClick={again}>{words.again}</Button>
          </>
        ) : null}
      </div>
    </EditDialog>
  );
}
