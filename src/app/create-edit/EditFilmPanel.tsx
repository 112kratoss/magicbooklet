'use client';

import { useRef, useState } from 'react';
import { Captions, Download } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { captionsOf, readCaptions, writeCaptions } from '@/lib/video-edit-captions';
import { VIDEO_EDIT_LIMITS, VIDEO_EDIT_PLAIN_FINISH, VIDEO_EDIT_RATES, type VideoEditDoc, type VideoEditFinish, type VideoEditRate } from '@/lib/video-edit-doc';
import { VIDEO_EDIT_FINISHES } from '@/lib/video-edit-frame';
import { editFileNameOf } from '@/lib/video-edit-export-plan';
import type { CoveredLine } from '@/lib/video-edit-media';
import { addCaptions, raiseLines, setVolumes } from '@/lib/video-edit-moments';
import { setFinish, setRate } from '@/lib/video-edit-ops';
import { evenVolumes } from '@/lib/video-edit-sound';
import { editClock } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditDoc, useEditPlan, useEditRoom } from '@/lib/use-video-edit';

import { EditChoice, EditSection, EditSelect, EditSlider, EditSwitch, PanelTitle, useEditWork } from './EditFields';
import { saveFile } from './edit-save-file';
import { EDIT_BETWEEN_STYLE, EDIT_STACK_STYLE, EDIT_TIGHT_STACK_STYLE, FILM_CHIP_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.film;
const L = VIDEO_EDIT_LIMITS;
const sameFinish = (one: VideoEditFinish, other: VideoEditFinish): boolean => one.grain === other.grain && one.edges === other.edges && one.faded === other.faded && one.bars === other.bars;

/** The film as a whole: what there is of it, the look over all of it, and what is done to every shot at once. */
export default function EditFilmPanel() {
  const plan = useEditPlan();
  return (
    <div style={EDIT_STACK_STYLE} data-edit-panel="film">
      <PanelTitle title={words.title} />
      <dl style={EDIT_TIGHT_STACK_STYLE}>
        {[[words.length, VIDEO_EDIT_WORDS.seconds(plan.length)], [words.shots, String(plan.shots.length)]].map(([name, value]) => (
          <div key={name} style={EDIT_BETWEEN_STYLE}>
            <dt><Text as="span" variant="bodySm">{name}</Text></dt>
            <dd><Text as="span" variant="bodySm" className="text-[var(--ui-text-primary)]">{value}</Text></dd>
          </div>
        ))}
      </dl>
      <Text variant="bodySm">{words.nothing}</Text>
      {plan.shots.length > 0 ? (
        <div>
          <EditSection title={words.look} open><LookFields /></EditSection>
          <EditSection title={words.sound} open>
            <EvenSound />
            <HeardLines />
          </EditSection>
          <EditSection title={words.captions} open><CaptionFiles /></EditSection>
          <EditSection title={words.rateTitle}><Rate /></EditSection>
        </div>
      ) : null}
      <Text variant="bodySm">{words.most}</Text>
    </div>
  );
}

function LookFields() {
  const { studio } = useEditRoom();
  const { finish = VIDEO_EDIT_PLAIN_FINISH } = useEditDoc();
  const set = (patch: Partial<VideoEditFinish>, gesture?: string) => void studio.change((doc) => setFinish(doc, patch), gesture ? { gesture } : {});
  const chosen = VIDEO_EDIT_FINISHES.find((known) => sameFinish(known.finish, finish))?.id ?? 'own';
  return (
    <>
      <EditSelect
        label={words.lookName}
        value={chosen}
        options={[...VIDEO_EDIT_FINISHES.map(({ id }) => ({ value: id, label: words.looks[id] })), ...(chosen === 'own' ? [{ value: 'own', label: words.ownLook }] : [])]}
        onChange={(id) => set(VIDEO_EDIT_FINISHES.find((known) => known.id === id)?.finish ?? VIDEO_EDIT_PLAIN_FINISH)}
      />
      {(['grain', 'edges', 'faded'] as const).map((key) => (
        <EditSlider key={key} label={words[key]} value={finish[key]} min={0} max={100} step={1} show={(value) => String(Math.round(value))} onChange={(value) => set({ [key]: value }, `finish-${key}`)} onDone={() => studio.settle()} />
      ))}
      <EditSwitch label={words.bars} value={finish.bars} onChange={(bars) => set({ bars })} />
    </>
  );
}

/** Every shot's own sound brought to the loudness of the one in the middle of them. */
function EvenSound() {
  const { studio, sources, media } = useEditRoom();
  const { busy, run } = useEditWork<'even'>();
  const failed = () => pushToast({ tone: 'info', message: words.notEvened });
  const even = () => run('even', async () => {
    const loudness = new Map<string, number>();
    const { fileLoudness } = await media();
    for (const shot of studio.getState().doc.shots) {
      if (shot.media === 'picture' || shot.muted) continue;
      const ready = await sources.settled(shot.source);
      if (ready.state === 'ready') loudness.set(shot.id, await fileLoudness(ready.file, shot.in, shot.out));
    }
    const volumes = evenVolumes(loudness, L.volumeMax);
    if (volumes.size === 0) failed();
    else if (studio.change((doc) => setVolumes(doc, volumes), { select: studio.getState().selection })) pushToast({ tone: 'success', message: words.evened });
  }, failed);
  return <Button variant="secondary" pending={busy !== null} onClick={even}>{busy ? words.evening : words.evenSound}</Button>;
}

/** Whether what is said can be understood over the music and the noise, line by line, and the way to make it so. */
function HeardLines() {
  const room = useEditRoom();
  const { studio, player, media, sources } = room;
  const doc = useEditDoc();
  const { busy, run } = useEditWork<'lines'>();
  const [listened, setListened] = useState<{ doc: VideoEditDoc; covered: CoveredLine[] } | null>(null);
  const failed = () => pushToast({ tone: 'error', message: words.linesFailed });
  const listen = () => run('lines', async () => {
    const { shots, sounds } = studio.getState().doc;
    await Promise.all([...shots, ...sounds].map(({ source }) => sources.settled(source)));
    // Read again: the edit learns how long a sound is from the sound itself.
    const heard = studio.getState().doc;
    const { lines, unheard, covered } = await (await media()).coveredLines(heard, fileOfRoom(room));
    setListened({ doc: heard, covered });
    if (covered.length > 0) return;
    if (unheard > 0) pushToast({ tone: 'info', message: lines > 0 ? words.linesHeardBut(unheard) : words.linesFailed });
    else pushToast({ tone: lines > 0 ? 'success' : 'info', message: lines > 0 ? words.linesHeard : words.noLines });
  }, failed);
  // What was heard is said for as long as the film is the one that was listened to.
  const covered = listened?.doc === doc ? listened.covered : [];
  const raise = () => {
    const { doc: now, selection } = studio.getState();
    const { change, left } = raiseLines(now, covered);
    if (studio.change(() => change, { select: selection })) pushToast({ tone: left > 0 ? 'info' : 'success', message: left > 0 ? words.raisedBut(left) : words.raised });
  };
  return (
    <>
      <Button variant="secondary" pending={busy !== null} onClick={listen}>{busy ? words.listening : words.lines}</Button>
      {covered.length > 0 ? (
        <div style={EDIT_TIGHT_STACK_STYLE} role="status" data-edit-covered={covered.length}>
          <Text variant="bodySm">{words.linesCovered(covered.length)}</Text>
          {covered.map((line) => (
            <button key={line.id} type="button" className="ui-focus-ring" style={FILM_CHIP_STYLE} onClick={() => player.seek(line.start)}>
              <span style={{ fontVariantNumeric: 'tabular-nums' }}>{editClock(line.start)}</span>
              <span className="truncate">{line.words}</span>
            </button>
          ))}
          <Button variant="secondary" onClick={raise}>{words.raise}</Button>
        </div>
      ) : null}
    </>
  );
}

function CaptionFiles() {
  const { studio } = useEditRoom();
  const plan = useEditPlan();
  const input = useRef<HTMLInputElement | null>(null);
  const captions = captionsOf(plan);
  const bring = async (file: File) => {
    const cues = readCaptions(await file.text().catch(() => ''));
    if (cues.length === 0) {
      pushToast({ tone: 'error', message: words.notCaptions });
      return;
    }
    const before = studio.getState().doc.texts.length;
    if (studio.change((doc) => addCaptions(doc, cues), { select: null })) pushToast({ tone: 'success', message: words.broughtCaptions(studio.getState().doc.texts.length - before) });
  };
  return (
    <>
      <Button variant="secondary" icon={Captions} iconPosition="start" onClick={() => input.current?.click()}>{words.bringCaptions}</Button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".srt,.vtt,text/vtt,application/x-subrip"
        data-edit-captions
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) void bring(file);
        }}
      />
      {captions.length > 0 ? (
        <Button variant="secondary" icon={Download} iconPosition="start" onClick={() => saveFile(new Blob([writeCaptions(captions)], { type: 'application/x-subrip' }), editFileNameOf(studio.getState().doc.name, 'srt'))}>{words.saveCaptions}</Button>
      ) : null}
      <Text variant="bodySm">{words.captionsAbout}</Text>
    </>
  );
}

function Rate() {
  const { studio } = useEditRoom();
  const { rate = 30 } = useEditDoc();
  return (
    <>
      <EditChoice label={words.rate} value={String(rate)} options={VIDEO_EDIT_RATES.map((value) => ({ value: String(value), label: String(value) }))} onChange={(value) => void studio.change((doc) => setRate(doc, Number(value) as VideoEditRate))} />
      <Text variant="bodySm">{words.rateAbout}</Text>
    </>
  );
}
