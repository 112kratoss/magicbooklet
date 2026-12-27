'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { useConfirmation } from '@/components/useConfirmation';
import { VIDEO_EDIT_LIMITS, plainVideoEditName } from '@/lib/video-edit-doc';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import type { VideoEditVersion } from '@/lib/video-edits';
import { useEditDoc, useEditRoom } from '@/lib/use-video-edit';

import EditDialog from './EditDialog';
import { EditIconButton } from './EditFields';
import { EDIT_FIELD_STYLE, EDIT_ROW_STYLE, EDIT_STACK_STYLE, EDIT_TIGHT_STACK_STYLE, VERSION_ROW_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.versions;
const when = (iso: string): string => new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

/** The edit as it once was: each version kept is opened with one press, and one Undo takes that back. */
export default function EditVersions({ onClose }: { onClose: () => void }) {
  const { id, api, saves, studio, known } = useEditRoom();
  const askToConfirm = useConfirmation();
  const empty = useEditDoc().shots.length === 0;
  const [listed, setListed] = useState<VideoEditVersion[] | 'loading' | 'failed'>('loading');
  const [most, setMost] = useState<number>(VIDEO_EDIT_LIMITS.versions);
  const [name, setName] = useState('');
  /** The version something is being done with, or `new` for one that is being kept. */
  const [busy, setBusy] = useState<string | null>(null);

  const read = useCallback(async () => {
    const answer = await api.versions(id);
    if (answer.ok) setMost(answer.body.limit);
    setListed(answer.ok ? answer.body.versions : 'failed');
  }, [api, id]);
  useEffect(() => {
    void Promise.resolve().then(read);
  }, [read]);

  const during = async (what: string, work: () => Promise<void>) => {
    setBusy(what);
    await work().catch(() => {});
    setBusy(null);
  };
  /** Puts by what there is now, which is stored first: a version is made of what is stored. What went wrong is said, and nothing further is done. */
  const putBy = async (title: string | null, failed: string): Promise<boolean> => {
    const answer = (await saves.flush()) ? await api.keepVersion(id, title) : null;
    if (!answer?.ok) pushToast({ tone: 'error', message: answer?.code === 'EDIT_VERSION_LIMIT_REACHED' ? words.allNamed(most) : failed });
    return Boolean(answer?.ok);
  };

  const keep = () => during('new', async () => {
    if (!(await putBy(plainVideoEditName(name, VIDEO_EDIT_LIMITS.nameLength) || null, words.notKept))) return;
    setName('');
    pushToast({ tone: 'success', message: words.kept });
    await read();
  });
  const open = (version: VideoEditVersion) => during(version.id, async () => {
    const answer = await api.readVersion(id, version.id);
    if (!answer.ok) {
      pushToast({ tone: 'error', message: words.notOpened });
      return;
    }
    // What there is now is put by first, so that going back is never a way to lose it.
    if (!empty && !(await putBy(null, words.notOpened))) return;
    studio.change(() => ({ ok: true, doc: known(answer.body.version.doc), made: [] }), { select: null });
    pushToast({ tone: 'success', message: words.opened });
    onClose();
  });
  const remove = (version: VideoEditVersion, called: string) => during(version.id, async () => {
    if (!(await askToConfirm(words.removeAsk(called)))) return;
    const answer = await api.removeVersion(id, version.id);
    if (answer.ok || answer.status === 404) setListed((now) => (Array.isArray(now) ? now.filter((other) => other.id !== version.id) : now));
    else pushToast({ tone: 'error', message: words.notRemoved });
  });

  return (
    <EditDialog name="versions" title={words.title} about={words.about} closeLabel={words.close} onClose={busy ? null : onClose}>
      <div style={{ ...EDIT_STACK_STYLE, paddingBottom: '0.5rem' }}>
        <form
          style={EDIT_ROW_STYLE}
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && !empty) void keep();
          }}
        >
          <input type="text" value={name} maxLength={VIDEO_EDIT_LIMITS.nameLength} autoComplete="off" aria-label={words.name} placeholder={words.name} className="ui-focus-ring" style={EDIT_FIELD_STYLE} onChange={(event) => setName(event.currentTarget.value)} />
          <Button type="submit" variant="secondary" className="shrink-0" pending={busy === 'new'} disabled={busy !== null || empty}>{busy === 'new' ? words.keeping : words.keep}</Button>
        </form>
        {listed === 'loading' ? <Loader2 className="mx-auto my-3 h-5 w-5 animate-spin text-[var(--ui-text-muted)]" aria-label={words.loading} /> : null}
        {listed === 'failed' ? (
          <div style={EDIT_ROW_STYLE} role="alert">
            <Text variant="bodySm">{words.failed}</Text>
            <Button variant="secondary" onClick={() => { setListed('loading'); void read(); }}>{words.retry}</Button>
          </div>
        ) : null}
        {Array.isArray(listed) && listed.length === 0 ? <Text variant="bodySm">{words.none}</Text> : null}
        {Array.isArray(listed) && listed.length > 0 ? (
          <ul style={EDIT_TIGHT_STACK_STYLE} data-edit-versions={listed.length}>
            {listed.map((version) => {
              const time = when(version.asOf);
              const called = version.title ?? time;
              return (
                <li key={version.id} style={VERSION_ROW_STYLE}>
                  <div className="min-w-0 flex-1">
                    <Text as="p" variant="label" className="truncate">{called}</Text>
                    <Text as="p" variant="bodySm">{[version.title ? time : null, VIDEO_EDIT_WORDS.list.about(version.summary.shots, version.summary.seconds)].filter(Boolean).join(' · ')}</Text>
                  </div>
                  <Button variant="secondary" ariaLabel={words.openNamed(called)} pending={busy === version.id} disabled={busy !== null} onClick={() => void open(version)}>{words.open}</Button>
                  <EditIconButton icon={Trash2} label={words.removeNamed(called)} disabled={busy !== null} onClick={() => void remove(version, called)} />
                </li>
              );
            })}
          </ul>
        ) : null}
        <Text variant="bodySm">{words.full(most)}</Text>
      </div>
    </EditDialog>
  );
}
