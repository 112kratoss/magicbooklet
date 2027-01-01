'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Camera, ChevronLeft, Columns2, Download, History, Keyboard, LayoutGrid, Redo2, Undo2 } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import StudioOverflowMenu from '@/components/StudioOverflowMenu';
import { videoEditAddress } from '@/lib/video-edit-address';
import { VIDEO_EDIT_ASPECTS, VIDEO_EDIT_LIMITS, type VideoEditAspect } from '@/lib/video-edit-doc';
import { editFileNameOf } from '@/lib/video-edit-export-plan';
import { renameEdit, setAspect } from '@/lib/video-edit-ops';
import { editIsHeldBack } from '@/lib/video-edit-saves';
import { filmPicture } from '@/lib/video-edit-time';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { fileOfRoom, useEditDoc, useEditRoom, useEditSaveState, useEditStudio } from '@/lib/use-video-edit';

import { EditIconButton, useEditWork } from './EditFields';
import { saveFile } from './edit-save-file';
import { EDIT_BAR_SELECT_STYLE, EDIT_NAME_STYLE, EDIT_WIDE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.bar;
const SHAPES = Object.keys(VIDEO_EDIT_ASPECTS) as VideoEditAspect[];

/** The film's name, how it is saved and shaped, and Export. What is wanted now and then is behind More. */
export default function EditBar({ onExport, onKeys, onVersions, onPictures, onCompare, comparing }: {
  onExport: () => void;
  onKeys: () => void;
  onVersions: () => void;
  onPictures: () => void;
  onCompare: () => void;
  /** Something stands beside the film to compare it with. */
  comparing: boolean;
}) {
  const room = useEditRoom();
  const { studio } = room;
  const doc = useEditDoc();
  const canUndo = useEditStudio((state) => state.canUndo);
  const canRedo = useEditStudio((state) => state.canRedo);
  const save = useEditSaveState();
  const { busy, run } = useEditWork<'keep'>();
  const [typed, setTyped] = useState<string | null>(null);
  const troubled = editIsHeldBack(save) || save === 'gone';
  const commit = () => {
    if (typed !== null && typed.trim() !== doc.name) studio.change((now) => renameEdit(now, typed));
    setTyped(null);
  };
  /** The picture the film stands on, as a file. */
  const keep = () => run('keep', async () => {
    room.player.pause();
    const { time } = room.player.getState();
    const now = studio.getState().doc;
    const picture = await (await room.media()).pictureAt(now, time, fileOfRoom(room), room.siteFamily);
    if (!picture) throw new Error('Nothing was drawn.');
    saveFile(picture, editFileNameOf(`${now.name} ${filmPicture(time, now.rate ?? 30)}`, 'png'));
    pushToast({ tone: 'success', message: words.kept });
  }, () => pushToast({ tone: 'error', message: words.notKept }));
  // A film with nothing in it has no picture to save, see or compare.
  const seen = doc.shots.length === 0 ? [] : [
    { key: 'keep', label: words.keep, icon: <Camera className="h-4 w-4" />, pending: busy !== null, onSelect: keep },
    { key: 'all', label: words.all, icon: <LayoutGrid className="h-4 w-4" />, onSelect: onPictures },
  ];
  return (
    <div className="flex h-14 items-center gap-2 rounded-2xl bg-[var(--ui-surface-1)] px-1" style={EDIT_WIDE_STYLE} data-edit-bar>
      <Link href={videoEditAddress({ list: true })} prefetch={false} className="ui-icon-button ui-focus-ring" aria-label={words.back} title={words.back} data-edit-back>
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Link>
      <input
        type="text"
        aria-label={words.name}
        value={typed ?? doc.name}
        maxLength={VIDEO_EDIT_LIMITS.nameLength}
        autoComplete="off"
        className="ui-focus-ring"
        style={{ ...EDIT_NAME_STYLE, width: `${Math.min(28, Math.max(8, (typed ?? doc.name).length + 2))}ch` }}
        onChange={(event) => setTyped(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setTyped(null);
        }}
      />
      <div role="status" data-edit-save={save}>
        <Text as="span" variant="bodySm">
          <span style={troubled ? { color: 'var(--ui-accent-commerce)' } : undefined}>{words.save[save]}</span>
        </Text>
      </div>
      <div className="min-w-0 flex-1" />
      <EditIconButton icon={Undo2} label={words.undo} disabled={!canUndo} onClick={() => studio.undo()} />
      <EditIconButton icon={Redo2} label={words.redo} disabled={!canRedo} onClick={() => studio.redo()} />
      <StudioOverflowMenu
        label={words.more}
        triggerText={words.more}
        items={[
          { key: 'versions', label: words.versions, icon: <History className="h-4 w-4" />, onSelect: onVersions },
          ...seen,
          ...(comparing || seen.length > 0 ? [{ key: 'compare', label: comparing ? words.stopComparing : words.compare, icon: <Columns2 className="h-4 w-4" />, onSelect: onCompare }] : []),
          { key: 'keys', label: words.keys, icon: <Keyboard className="h-4 w-4" />, onSelect: onKeys },
        ]}
      />
      <select aria-label={words.shape} title={words.shape} value={doc.aspect} className="ui-focus-ring" style={EDIT_BAR_SELECT_STYLE} onChange={(event) => void studio.change((now) => setAspect(now, event.currentTarget.value as VideoEditAspect))}>
        {SHAPES.map((shape) => <option key={shape} value={shape}>{words.shapes[shape]}</option>)}
      </select>
      <Button variant="secondary" icon={Download} iconPosition="start" onClick={onExport} className="mr-1">{words.export}</Button>
    </div>
  );
}
