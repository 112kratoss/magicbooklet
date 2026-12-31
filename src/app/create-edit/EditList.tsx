'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Film, MonitorSmartphone, Plus, RefreshCw, Trash2, TriangleAlert } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { Button, StatusCallout, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { useConfirmation } from '@/components/useConfirmation';
import { createLayoutSessionFetch } from '@/lib/layout-session-fetch';
import { type VideoEditClipsAsked, videoEditAddress } from '@/lib/video-edit-address';
import { createEditApi } from '@/lib/video-edit-api';
import { type ClipLeftOut, type ClipsNotOpened, clipsNotOpened, sortClipsFound } from '@/lib/video-edit-clips-asked';
import { createVideoEditDoc, VIDEO_EDIT_LIMITS } from '@/lib/video-edit-doc';
import { createEditFiles } from '@/lib/video-edit-files';
import { nearestAspect } from '@/lib/video-edit-frame';
import { editsAreStored } from '@/lib/video-edit-leaving';
import { createEditLibrary, type EditCreation } from '@/lib/video-edit-library';
import { addShots } from '@/lib/video-edit-ops';
import { readMediaFacts } from '@/lib/video-edit-sources';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import type { VideoEditListItem } from '@/lib/video-edits';

import { EditPoster } from './EditPoster';
import { EDIT_BETWEEN_STYLE, LIST_COVER_STYLE, LIST_GRID_STYLE, LIST_PAGE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.list;
type Load = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; edits: VideoEditListItem[]; limit: number };
/** Long enough to read a sentence for each reason: it names the clips the editor that opened under it is without. */
const NOT_ADDED_TOAST_MS = 12_000;

/**
 * The creator's edits: open one, delete one, start another. Asked by a link for clips, it starts one of
 * those at once, and says which of them it could not open and why: over the list, for as long as it is
 * open, where none of them could be; in a notice over the edit where it was made of the rest.
 */
export default function EditList({ asked }: { asked: VideoEditClipsAsked }) {
  const [clips] = useState(() => (asked.clips.length > 0 ? asked.clips.map(({ id }) => id) : null));
  const router = useRouter();
  const { session } = useAuth();
  const [requests] = useState(() => createLayoutSessionFetch(session));
  useEffect(() => requests.hold(session), [requests, session]);
  const [api] = useState(() => createEditApi(requests.fetch));
  const [library] = useState(() => createEditLibrary(requests.fetch));
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [covers, setCovers] = useState<ReadonlyMap<string, EditCreation | null>>(() => new Map());
  const [attempt, setAttempt] = useState(0);
  const [making, setMaking] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const confirm = useConfirmation();
  const heading = useRef<HTMLHeadingElement | null>(null);
  // Made once for a new edit and sent again with every retry, so a lost answer makes no second one.
  const key = useRef<string | null>(null);
  /** The clips an edit was asked for with, until it is made: the page's own button starts it with them where the first try failed. */
  const [owed, setOwed] = useState(clips);
  /** What the link asked for that no edit got, and why. A link that names no clip at all is said to from the start. */
  const [notOpened, setNotOpened] = useState<ClipsNotOpened | null>(() => (clips ? null : clipsNotOpened(asked, { added: 0 })));
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    void editsAreStored().then(() => api.list()).then((answer) => {
      if (!live) return;
      if (!answer.ok) {
        setLoad({ status: 'failed' });
        return;
      }
      setLoad({ status: 'ready', edits: answer.body.edits, limit: answer.body.limit });
      const ids = [...new Set(answer.body.edits.flatMap(({ summary }) => (summary.cover ? [summary.cover] : [])))];
      if (ids.length > 0) library.find(ids).then((found) => (live ? setCovers(found) : undefined), () => {});
    });
    return () => {
      live = false;
    };
  }, [api, library, attempt]);

  const start = async (from: readonly string[] | null) => {
    setMaking(true);
    key.current ??= crypto.randomUUID();
    const notMade = (message: string) => {
      setMaking(false);
      if (here.current) pushToast({ tone: 'error', message });
    };
    let doc = createVideoEditDoc(words.untitled);
    /** What the link asked for that the edit goes without, said where it opens. */
    let leftBehind: ClipsNotOpened | null = null;
    if (from) {
      const found = await library.find(from).catch(() => null);
      // A library that does not answer has not said that the clips are gone: an edit without them is not what was asked for.
      if (!found) {
        setMaking(false);
        if (here.current) setNotOpened(clipsNotOpened(asked, { added: 0, unanswered: true }));
        return;
      }
      // It has answered now: what was said of it no longer holds, whatever comes of the clips and of the edit.
      setNotOpened((now) => (now?.unanswered ? null : now));
      const placeOf = new Map(asked.clips.map(({ id, place }) => [id, place]));
      const { usable, leftOut } = sortClipsFound(from.map((id, index) => ({ id, place: placeOf.get(id) ?? index + 1 })), found);
      const read = await Promise.all(usable.map(async ({ place, creation }) => ({
        place,
        creation,
        facts: creation.url ? await readMediaFacts(creation.url, creation.kind === 'clip' ? 'video' : 'image').catch(() => null) : null,
      })));
      const unread: ClipLeftOut[] = read.flatMap(({ place, creation, facts }) => (facts ? [] : [{ place, name: creation.name, reason: 'unread' as const }]));
      const visuals = read.flatMap(({ creation, facts }) => (facts ? [{
        media: creation.kind === 'clip' ? 'clip' as const : 'picture' as const, source: { kind: 'creation' as const, id: creation.id }, seconds: facts.seconds, facts,
      }] : []));
      leftBehind = clipsNotOpened(asked, { added: visuals.length, leftOut: [...leftOut, ...unread] });
      if (visuals.length === 0) {
        // The library has answered, and none of them can be used: the next press is for an edit without them, and the list says why.
        setOwed(null);
        setMaking(false);
        if (here.current) setNotOpened(leftBehind);
        return;
      }
      const added = addShots({ ...doc, aspect: nearestAspect(visuals[0]!.facts) }, visuals.map(({ media, source, seconds }) => ({ media, source, seconds })));
      if (!added.ok) return notMade(words.notMade);
      doc = added.doc;
    }
    const answer = await api.create(key.current, doc);
    // Somebody who went elsewhere meanwhile is not pulled back. What was made is in the list.
    if (!here.current) return;
    if (answer.ok) {
      setOwed(null);
      // The editor that opens says it too: its row holds the shots that came, and this names the ones that did not.
      if (leftBehind) pushToast({ tone: 'info', message: [words.notOpened.someLeftOut(leftBehind), ...words.notOpened.why(leftBehind)].join(' '), durationMs: NOT_ADDED_TOAST_MS });
      const address = videoEditAddress({ id: answer.body.edit.id });
      // An edit started from clips takes the place of the address that asked for it: Back leads to where they were chosen.
      if (from) router.replace(address);
      else router.push(address);
      return;
    }
    if (answer.code === 'EDIT_LIMIT_REACHED') key.current = null;
    notMade(answer.code === 'EDIT_LIMIT_REACHED' ? words.full(Number(answer.body.limit) || 50) : words.notMade);
  };

  const began = useRef(false);
  useEffect(() => {
    if (!clips || began.current) return;
    began.current = true;
    void Promise.resolve().then(() => start(clips));
    // Once, for the address this page was opened at.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips]);

  const remove = async (edit: VideoEditListItem) => {
    const yes = await confirm({
      title: words.removeConfirm.title(edit.title),
      message: words.removeConfirm.message,
      confirmLabel: words.removeConfirm.confirm,
      cancelLabel: words.removeConfirm.cancel,
      tone: 'danger',
    });
    if (!yes) return;
    setRemoving(edit.id);
    // The files of this computer it named go with it: nothing else can reach them.
    const read = await api.read(edit.id);
    const answer = await api.remove(edit.id);
    setRemoving(null);
    if (answer.ok && read.ok && session) {
      const { shots, layers, sounds } = read.body.edit.doc;
      const kept = [...shots, ...layers, ...sounds].flatMap(({ source }) => (source.kind === 'file' ? [source.id] : []));
      if (kept.length > 0) void createEditFiles(session.user.id, VIDEO_EDIT_LIMITS.fileNameLength).drop(kept).catch(() => {});
    }
    if (!answer.ok && answer.status !== 404) {
      pushToast({ tone: 'error', message: words.notRemoved });
      return;
    }
    setLoad((now) => (now.status === 'ready' ? { ...now, edits: now.edits.filter(({ id }) => id !== edit.id) } : now));
    pushToast({ tone: 'success', message: words.removed(edit.title) });
    heading.current?.focus();
  };

  const edits = load.status === 'ready' ? load.edits : [];
  const full = load.status === 'ready' && edits.length >= load.limit;
  return (
    <div className="ui-page min-h-screen" data-edit-list={load.status}>
      <div style={LIST_PAGE_STYLE}>
        <header style={{ ...EDIT_BETWEEN_STYLE, flexWrap: 'wrap', gap: '1rem' }}>
          <div className="min-w-0">
            <Text as="h1" variant="sectionTitle">
              <span ref={heading} tabIndex={-1} className="outline-none">{words.title}</span>
            </Text>
            <Text variant="bodySm" className="mt-2">{full && load.status === 'ready' ? words.full(load.limit) : words.intro}</Text>
          </div>
          <div className="video-edit-fits">
            <Button variant="primary" icon={Plus} iconPosition="start" pending={making} disabled={full} onClick={() => void start(owed)}>{words.start}</Button>
          </div>
        </header>
        <StatusCallout icon={MonitorSmartphone} title={VIDEO_EDIT_WORDS.small.title} body={words.small} className="mt-6 video-edit-does-not-fit" />

        {notOpened ? (
          <div data-edit-not-opened={notOpened.unanswered ? 'unanswered' : 'left-out'} className="mt-6">
            <StatusCallout
              tone={notOpened.unanswered ? 'danger' : 'warning'}
              icon={TriangleAlert}
              title={words.notOpened.title(notOpened.asked)}
              body={words.notOpened.why(notOpened).join(' ')}
              action={notOpened.unanswered ? (
                <Button variant="secondary" icon={RefreshCw} iconPosition="start" pending={making} disabled={full} onClick={() => void start(owed)}>{words.notOpened.retry}</Button>
              ) : undefined}
            />
          </div>
        ) : null}
        {load.status === 'failed' ? (
          <StatusCallout
            tone="danger"
            icon={TriangleAlert}
            title={words.failed.title}
            body={words.failed.body}
            className="mt-6"
            action={<Button variant="secondary" icon={RefreshCw} iconPosition="start" onClick={() => { setLoad({ status: 'loading' }); setAttempt(attempt + 1); }}>{words.failed.retry}</Button>}
          />
        ) : null}
        {load.status === 'loading' ? (
          <div style={LIST_GRID_STYLE} role="status" aria-label={VIDEO_EDIT_WORDS.loading}>
            {[0, 1, 2].map((index) => <div key={index} style={LIST_COVER_STYLE} aria-hidden />)}
          </div>
        ) : null}
        {load.status === 'ready' && edits.length === 0 ? (
          <div className="video-edit-fits">
            <StatusCallout icon={Film} title={words.empty.title} body={words.empty.body} className="mt-6" />
          </div>
        ) : null}
        {edits.length > 0 ? (
          <ul style={LIST_GRID_STYLE}>
            {edits.map((edit) => {
              const poster = edit.summary.cover ? covers.get(edit.summary.cover)?.poster : null;
              return (
                <li key={edit.id} className="min-w-0" data-edit-listed={edit.id}>
                  <Link href={videoEditAddress({ id: edit.id })} prefetch={false} className="ui-focus-ring block rounded-2xl" aria-label={words.open(edit.title)}>
                    <div style={LIST_COVER_STYLE}>
                      <EditPoster src={poster} sizes="280px">
                        <div className="flex h-full items-center justify-center text-[var(--ui-text-faint)]"><Film className="h-6 w-6" aria-hidden /></div>
                      </EditPoster>
                    </div>
                  </Link>
                  <div style={{ ...EDIT_BETWEEN_STYLE, marginTop: '0.5rem' }}>
                    <div className="min-w-0">
                      <Text as="p" variant="cardTitle" className="truncate">{edit.title}</Text>
                      <Text variant="bodySm">{words.about(edit.summary.shots, edit.summary.seconds)}</Text>
                    </div>
                    <button
                      type="button"
                      className="ui-icon-button ui-focus-ring shrink-0"
                      aria-label={words.removeNamed(edit.title)}
                      title={words.remove}
                      disabled={removing === edit.id}
                      onClick={() => void remove(edit)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
