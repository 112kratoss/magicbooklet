'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { FilePlus2, MonitorSmartphone, Sparkles, TriangleAlert } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { CreditTopUpHost } from '@/components/CreditTopUpSheet';
import { Button, StatusCallout, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { createLayoutSessionFetch, type LayoutSession } from '@/lib/layout-session-fetch';
import { useLeaveGuard } from '@/lib/use-leave-guard';
import { videoEditAddress } from '@/lib/video-edit-address';
import { createEditApi } from '@/lib/video-edit-api';
import type { BringFor } from '@/lib/video-edit-bring';
import type { VideoEditShot } from '@/lib/video-edit-doc';
import { editCommandFor, handLed, keyIsTheFields, watchHand, type EditCommand } from '@/lib/video-edit-keys';
import { tapBeat } from '@/lib/video-edit-moments';
import { addText, duplicateItem, duplicateShot, holdAt, removeItems, setJoin, setLayer, setShot, splitShotAt, splitSoundAt } from '@/lib/video-edit-ops';
import { editLeaves, editsAreStored } from '@/lib/video-edit-leaving';
import { openEditRoom, type OpenRoom } from '@/lib/video-edit-room';
import { nextPlace, takeOutShot, type RowPlace } from '@/lib/video-edit-row-place';
import { editIsHeldBack } from '@/lib/video-edit-saves';
import { asSeen } from '@/lib/video-edit-sources';
import { filmPicture } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import type { StoredVideoEdit } from '@/lib/video-edits';
import { EditRoomProvider, editPlanOf, useEditPlan, useEditRoom, useEditSaveState, useEditSource, type EditRoom } from '@/lib/use-video-edit';

import EditBar from './EditBar';
import EditDialog from './EditDialog';
import EditExport from './EditExport';
import { EditFilmDesk, filmPlace, useFilmDesk } from './EditFilm';
import EditKeys from './EditKeys';
import EditPanel from './EditPanel';
import EditPicker, { bringFilesIn } from './EditPicker';
import type { EditCompared } from './EditReference';
import EditPictures from './EditPictures';
import EditPlaceholder from './EditPlaceholder';
import EditRow from './EditRow';
import EditStage from './EditStage';
import EditVersions from './EditVersions';
import { EDIT_DROP_STYLE, EDIT_FRAME_STYLE, EDIT_STACK_STYLE, ROW_FILM_TILE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS;
/** What the editor needs to stand whole. `.video-edit-fits` (globals.css), for the list and Studio, says the same. */
const ROOMY = '(min-width: 1000px)';

function useRoomy(): boolean {
  return useSyncExternalStore((listener) => {
    const query = window.matchMedia(ROOMY);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, () => window.matchMedia(ROOMY).matches, () => true);
}

function Notice({ title, body, action, tone = 'neutral' }: { title: string; body: string; action: React.ReactNode; tone?: 'neutral' | 'danger' }) {
  return (
    <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-page)] p-6">
      <StatusCallout tone={tone} icon={tone === 'danger' ? TriangleAlert : MonitorSmartphone} title={title} body={body} action={action} className="max-w-xl" />
    </div>
  );
}

type Reading = { state: 'reading' } | { state: 'failed' } | { state: 'gone' } | { state: 'read'; edit: StoredVideoEdit };

/**
 * One edit, as long as its address stands. A session can be gone for a moment (a laptop that woke before
 * its network) and come back: the edit stays open as it is, and is saved again once there is one. Another
 * account opens it anew, or finds that it is not theirs.
 */
export default function EditEditor({ id }: { id: string }) {
  const { session } = useAuth();
  const [last, setLast] = useState(session);
  if (session && session !== last) setLast(session);
  const roomy = useRoomy();
  if (!last) return roomy ? <EditPlaceholder /> : <TooSmall />;
  return <ReadEdit key={last.user.id} id={id} session={last} isHere={session !== null} />;
}

/** Reads the edit the address names, then opens it. `isHere`: whether the session is there now, or was the last there was. */
function ReadEdit({ id, session, isHere }: { id: string; session: LayoutSession; isHere: boolean }) {
  const roomy = useRoomy();
  const [reading, setReading] = useState<Reading>({ state: 'reading' });
  const [attempt, setAttempt] = useState(0);
  const [opened, setOpened] = useState(false);
  const [requests] = useState(() => createLayoutSessionFetch(session));
  useEffect(() => requests.hold(session), [requests, session]);
  useEffect(() => {
    let here = true;
    void editsAreStored(id).then(() => createEditApi(requests.fetch).read(id)).then((answer) => {
      if (here) setReading(answer.ok ? { state: 'read', edit: answer.body.edit } : { state: answer.status === 404 ? 'gone' : 'failed' });
    });
    return () => {
      here = false;
    };
  }, [requests, id, attempt]);
  const list = videoEditAddress({ list: true });
  if (reading.state === 'gone') return <Notice title={words.open.gone.title} body={words.open.gone.body} action={<Button variant="secondary" href={list}>{words.open.gone.back}</Button>} />;
  if (reading.state === 'failed') {
    return (
      <Notice
        tone="danger"
        title={words.open.failed.title}
        body={words.open.failed.body}
        action={<Button variant="secondary" onClick={() => { setReading({ state: 'reading' }); setAttempt(attempt + 1); }}>{words.open.failed.retry}</Button>}
      />
    );
  }
  // On a screen too small for it nothing is opened, so no clip is fetched. One that is open stays open while its window is narrow.
  if (reading.state === 'read' && (roomy || opened)) {
    if (!opened) setOpened(true);
    return <OpenEdit edit={reading.edit} session={session} isHere={isHere} roomy={roomy} />;
  }
  return roomy ? <EditPlaceholder /> : <TooSmall />;
}

function TooSmall() {
  return <Notice title={words.small.title} body={words.small.body} action={<Button variant="secondary" href={videoEditAddress({ list: true })}>{words.small.back}</Button>} />;
}

function OpenEdit({ edit, session, isHere, roomy }: { edit: StoredVideoEdit; session: LayoutSession; isHere: boolean; roomy: boolean }) {
  const [held] = useState(() => {
    const room: OpenRoom = openEditRoom({
      edit,
      session,
      onLost: (what) => pushToast(what === 'changes'
        ? { tone: 'error', message: words.open.notStored(room.studio.getState().doc.name) }
        : { tone: 'info', message: { shot: words.ai.lost, sound: words.make.lost, unsent: words.starts.unsent }[what] }),
    });
    // Taken down a moment after the page lets go of it, unless it takes it up again: React mounts a component twice in development.
    let holds = 0;
    return {
      room,
      hold() {
        holds += 1;
        room.begin();
        return () => {
          holds -= 1;
          // Said at once: the list, or this edit opened again, is drawn in the same moment and must wait for what is left to store.
          editLeaves(edit.id, new Promise<void>((resolve) => {
            setTimeout(() => resolve(holds === 0 ? room.dispose() : undefined), 0);
          }), room.letGo);
        };
      },
    };
  });
  useEffect(() => held.hold(), [held]);
  const { room } = held;
  const { player, saves } = room;
  useEffect(() => {
    room.requests.hold(session);
    // What could not be saved for want of a session is saved as it comes back.
    if (isHere && saves.getState() === 'signed_out') void saves.flush();
  }, [room, session, isHere, saves]);
  useEffect(() => {
    if (!roomy) player.pause();
  }, [roomy, player]);
  useEffect(() => {
    const going = () => void saves.flush(true);
    const hidden = () => {
      if (document.visibilityState !== 'hidden') return;
      // A page nobody sees draws no picture, and its sound would run on past every cut.
      player.pause();
      going();
    };
    window.addEventListener('pagehide', going);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', going);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [saves, player]);
  return (
    <EditRoomProvider value={room}>
      <EditFilmDesk>
        {/* It stays while its window is narrow: a film being made, or one not taken yet, would be gone with it. */}
        <EditScreen room={room} userId={session.user.id} shown={roomy} />
        {roomy ? null : <TooSmall />}
      </EditFilmDesk>
      <CreditTopUpHost />
    </EditRoomProvider>
  );
}

/** A start that may be paid for and is not in the edit yet. The tab keeps it (video-edit-start-keeper.ts), and is gone with it. */
const isUnsettled = ({ starting, trouble }: { starting: unknown; trouble: { why: string } | null }): boolean => starting !== null || trouble?.why === 'unsure';

/**
 * Asks before anything is lost. By the site's own links and by Back, where the edit cannot be stored or a
 * film was made and not taken; and before the tab is closed or loaded again, also while a save is on its
 * way or a paid start has no answer. Returns the way out for what is safe to leave.
 */
function useEditLeaving({ saves, filming, making, leaveUnsaved }: OpenRoom, hasFilm: boolean): (navigate: () => void) => void {
  const heldBack = editIsHeldBack(useEditSaveState());
  const isGuarded = heldBack || hasFilm;
  const { leave } = useLeaveGuard({
    isDirty: isGuarded,
    question: heldBack ? words.leave.unsaved : words.leave.film,
    historyKey: 'videoEditLeaveGuard',
    // Asked about the film, nobody has heard of a save that failed since.
    onLeave: (_to, asked) => {
      if (asked === words.leave.unsaved) leaveUnsaved();
    },
  });
  useEffect(() => {
    // The guard asks for itself: two questions would follow one Back.
    if (isGuarded) return;
    const ask = (event: BeforeUnloadEvent) => {
      const save = saves.getState();
      if ((save === 'saved' || save === 'gone') && !isUnsettled(filming.getState()) && !isUnsettled(making.getState())) return;
      event.preventDefault();
      // Chrome before 119 and Safari ask only when this is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [isGuarded, saves, filming, making]);
  return leave;
}

type Dialog = { is: 'picker'; where: BringFor } | { is: 'export' } | { is: 'keys' } | { is: 'pictures' } | { is: 'versions' } | null;

function EditScreen({ room, userId, shown }: { room: OpenRoom; userId: string; shown: boolean }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [hasFilm, setHasFilm] = useState(false);
  const leave = useEditLeaving(room, hasFilm);
  const [dropping, setDropping] = useState(false);
  const [reference, setReference] = useState<EditCompared | null>(null);
  const dropped = useRef<Promise<unknown>>(Promise.resolve());
  const save = useEditSaveState();
  const { studio, player } = room;
  const close = useCallback(() => setDialog(null), []);
  const showKeys = useCallback(() => setDialog({ is: 'keys' }), []);
  useEditorKeys(room, showKeys, shown);
  useEffect(() => watchHand(), []);
  useEffect(() => {
    let told = studio.getState().refused?.count ?? 0;
    return studio.subscribe(() => {
      const { refused } = studio.getState();
      if (!refused || refused.count === told) return;
      told = refused.count;
      pushToast({ tone: 'error', message: words.refused[refused.why] });
    });
  }, [studio]);

  const choose = useCallback((where: (time: number) => BringFor) => {
    player.pause();
    setDialog({ is: 'picker', where: where(player.getState().time) });
  }, [player]);
  const add = useCallback((place: RowPlace) => choose(() => ({ for: 'row', place })), [choose]);
  const holdsFiles = (event: DragEvent) => event.dataTransfer.types.includes('Files');
  return (
    <div
      className="h-screen bg-[var(--ui-bg-page)]"
      style={shown ? EDIT_FRAME_STYLE : { ...EDIT_FRAME_STYLE, display: 'none' }}
      data-edit="open"
      onDragOver={(event) => {
        if (!holdsFiles(event)) return;
        event.preventDefault();
        if (dialog === null) setDropping(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(event) => {
        if (!holdsFiles(event)) return;
        event.preventDefault();
        setDropping(false);
        // With a sheet open, what was let go beside it was not meant for the row behind it.
        if (dialog !== null) return;
        const files = Array.from(event.dataTransfer.files);
        // One drop after another: what was let go first is first in the row, however long it takes to read.
        const bring = () => bringFilesIn(room, { for: 'row', place: nextPlace(studio) }, files);
        dropped.current = dropped.current.then(bring, bring);
      }}
    >
      <EditBar
        onExport={() => setDialog({ is: 'export' })}
        onKeys={showKeys}
        onVersions={() => { player.pause(); setDialog({ is: 'versions' }); }}
        onPictures={() => { player.pause(); setDialog({ is: 'pictures' }); }}
        comparing={reference !== null}
        onCompare={() => (reference ? setReference(null) : choose(() => ({ for: 'compare', show: setReference })))}
      />
      <EditStage onAdd={() => add('end')} reference={reference} onStopComparing={() => setReference(null)} />
      <EditPanel onAdd={add} onReplace={(shotId) => choose(() => ({ for: 'replace', shotId }))} onReplaceSound={(insteadOf) => choose((time) => ({ for: 'sound', time, insteadOf }))} />
      <EditRow
        onAdd={add}
        onAddOver={() => choose((time) => ({ for: 'over', time }))}
        onAddSound={() => choose((time) => ({ for: 'sound', time }))}
        continueTile={<ContinueTile />}
      />
      {dropping ? <div style={EDIT_DROP_STYLE} aria-hidden><FilePlus2 className="h-6 w-6" /><Text variant="cardTitle">{words.dropHere}</Text></div> : null}
      {dialog?.is === 'picker' ? <EditPicker where={dialog.where} onClose={close} /> : null}
      {dialog?.is === 'export' ? <EditExport userId={userId} onClose={close} onHasFilm={setHasFilm} leave={leave} /> : null}
      {dialog?.is === 'keys' ? <EditKeys onClose={close} /> : null}
      {dialog?.is === 'pictures' ? <EditPictures onClose={close} /> : null}
      {dialog?.is === 'versions' ? <EditVersions onClose={close} /> : null}
      {save === 'conflict' ? <Conflict /> : null}
    </div>
  );
}

/** After the last shot: films what comes next. */
function ContinueTile() {
  const plan = useEditPlan();
  const last = plan.shots[plan.shots.length - 1];
  return last ? <ContinueFrom shot={last.shot} /> : null;
}

function ContinueFrom({ shot }: { shot: VideoEditShot }) {
  const desk = useFilmDesk();
  const { studio } = useEditRoom();
  const { state } = asSeen(useEditSource(shot.source));
  // One that is not there yet has no last picture to start on.
  const isThere = state === 'ready' || state === 'loading';
  return (
    <button
      type="button"
      className="ui-focus-ring disabled:opacity-50"
      style={ROW_FILM_TILE_STYLE}
      data-edit-continue
      disabled={!isThere}
      title={isThere ? undefined : words.ai.notReady}
      onClick={() => {
        studio.select({ kind: 'shot', id: shot.id });
        desk.setOpen(filmPlace('next', shot.id));
      }}
    >
      <Sparkles className="h-4 w-4" aria-hidden />
      <span>{words.ai.continueIt}</span>
      {desk.nextCost === null ? null : <span>{words.credits(desk.nextCost)}</span>}
    </button>
  );
}

function Conflict() {
  const { saves } = useEditRoom();
  const [busy, setBusy] = useState(false);
  const keep = async (which: 'theirs' | 'mine') => {
    setBusy(true);
    const done = await saves.resolve(which);
    setBusy(false);
    if (!done) pushToast({ tone: 'error', message: words.conflict.failed });
  };
  return (
    <EditDialog name="conflict" title={words.conflict.title} about={words.conflict.body} closeLabel="" onClose={null}>
      <div style={{ ...EDIT_STACK_STYLE, paddingBottom: '0.5rem' }}>
        <Button variant="primary" pending={busy} onClick={() => void keep('mine')}>{words.conflict.mine}</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void keep('theirs')}>{words.conflict.theirs}</Button>
      </div>
    </EditDialog>
  );
}

function runCommand({ studio, player }: EditRoom, command: EditCommand): void {
  const { doc, selection } = studio.getState();
  const { time, playing } = player.getState();
  const plan = editPlanOf(doc);
  const { rate = 30 } = doc;
  const step = (to: number) => {
    player.pause();
    player.seek(to);
  };
  // Counted from the picture the playhead is on, so every step lands on the start of one.
  const picture = filmPicture(time, rate) - 1;
  switch (command) {
    case 'toggle': return playing ? player.pause() : player.play();
    case 'back': return step((picture - 1) / rate);
    case 'on': return step((picture + 1) / rate);
    case 'back-second': return step(picture / rate - 1);
    case 'on-second': return step(picture / rate + 1);
    case 'start': return player.seek(0);
    case 'end': return player.seek(plan.length);
    case 'split': return void studio.change((now) => (selection?.kind === 'sound' ? splitSoundAt(now, selection.id, time) : splitShotAt(now, time)));
    case 'hold': return void studio.change((now) => holdAt(now, time));
    case 'loop': return void window.dispatchEvent(new CustomEvent('video-edit:loop'));
    case 'beat': {
      // The music that is chosen, or the music that is on.
      const on = plan.sounds.filter(({ item, start, end }) => item.role === 'music' && time >= start && time < end);
      const music = on.find(({ item }) => item.id === selection?.id) ?? on[0];
      return music ? void studio.change((now) => tapBeat(now, music.item.id, time), { select: selection }) : undefined;
    }
    case 'words': return void studio.change((now) => addText(now, time, words.text.first));
    case 'mute': {
      const shot = doc.shots.find(({ id }) => id === selection?.id);
      const layer = doc.layers.find(({ id }) => id === selection?.id);
      if ((selection?.kind === 'shot' || selection?.kind === 'own-sound') && shot) studio.change((now) => setShot(now, shot.id, { muted: !shot.muted }));
      if (layer) studio.change((now) => setLayer(now, layer.id, { muted: !layer.muted }));
      return;
    }
    case 'remove': {
      if (!selection) return;
      if (selection.kind === 'join') return void studio.change((now) => setJoin(now, selection.id, { kind: 'cut', seconds: 0 }), { select: selection });
      // The sound is what is taken out, and the shot stays.
      if (selection.kind === 'own-sound') return void studio.change((now) => setShot(now, selection.id, { muted: true }));
      if (selection.kind !== 'shot') return void studio.change((now) => removeItems(now, [selection.id]), { select: null });
      return void takeOutShot(studio, selection.id);
    }
    case 'copy': {
      if (!selection || selection.kind === 'join' || selection.kind === 'own-sound') return;
      return void studio.change((now) => (selection.kind === 'shot' ? duplicateShot(now, selection.id) : duplicateItem(now, selection.id)));
    }
    case 'undo': return studio.undo();
    case 'redo': return studio.redo();
    case 'closer': return void window.dispatchEvent(new CustomEvent('video-edit:closeness', { detail: 1.4 }));
    case 'further': return void window.dispatchEvent(new CustomEvent('video-edit:closeness', { detail: 1 / 1.4 }));
    case 'none': return studio.select(null);
  }
}

function useEditorKeys(room: EditRoom, showKeys: () => void, shown: boolean): void {
  useEffect(() => {
    // Nobody splits a shot they cannot see.
    if (!shown) return;
    const onKey = (event: KeyboardEvent): boolean => {
      if (event.defaultPrevented || event.isComposing || keyIsTheFields(event.target, event.key, handLed())) return false;
      const command = editCommandFor(event);
      if (!command) return false;
      event.preventDefault();
      // The button pressed a moment ago would take the space bar for itself as it is let go.
      if (command === 'toggle' && event.target instanceof HTMLElement && event.target !== document.body) event.target.blur();
      if (command === 'keys') showKeys();
      else runCommand(room, command);
      return true;
    };
    // A choice or a tab that was pressed by hand would take the arrows and change itself. They step through the film, so they are heard here first.
    const onChoice = (event: KeyboardEvent) => {
      if (handLed() && event.target instanceof Element && event.target.closest('[role="radiogroup"], [role="tablist"]') && onKey(event)) event.stopPropagation();
    };
    window.addEventListener('keydown', onChoice, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onChoice, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [room, showKeys, shown]);
}
