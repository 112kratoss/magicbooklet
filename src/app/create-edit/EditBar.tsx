'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Clapperboard, Download, History, Keyboard, Redo2, Undo2 } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { videoEditAddress } from '@/lib/video-edit-address';
import { VIDEO_EDIT_ASPECTS, VIDEO_EDIT_LIMITS, type VideoEditAspect } from '@/lib/video-edit-doc';
import { renameEdit, setAspect } from '@/lib/video-edit-ops';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditDoc, useEditRoom, useEditSaveState, useEditStudio } from '@/lib/use-video-edit';

import { EditIconButton } from './EditFields';
import { EDIT_BAR_SELECT_STYLE, EDIT_NAME_STYLE, EDIT_WIDE_STYLE } from './edit-styles';

const words = VIDEO_EDIT_WORDS.bar;
const SHAPES = Object.keys(VIDEO_EDIT_ASPECTS) as VideoEditAspect[];

export default function EditBar({ onExport, onKeys, onVersions }: { onExport: () => void; onKeys: () => void; onVersions: () => void }) {
  const { studio } = useEditRoom();
  const doc = useEditDoc();
  const canUndo = useEditStudio((state) => state.canUndo);
  const canRedo = useEditStudio((state) => state.canRedo);
  const nothing = useEditStudio((state) => state.selection === null);
  const save = useEditSaveState();
  const [typed, setTyped] = useState<string | null>(null);
  const troubled = save === 'conflict' || save === 'signed_out' || save === 'refused' || save === 'gone' || save === 'retrying';
  const commit = () => {
    if (typed !== null && typed.trim() !== doc.name) studio.change((now) => renameEdit(now, typed));
    setTyped(null);
  };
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
      <EditIconButton icon={History} label={words.versions} onClick={onVersions} />
      <EditIconButton icon={Keyboard} label={words.keys} onClick={onKeys} />
      <EditIconButton icon={Clapperboard} label={words.film} pressed={nothing} onClick={() => studio.select(null)} />
      <select aria-label={words.shape} title={words.shape} value={doc.aspect} className="ui-focus-ring" style={EDIT_BAR_SELECT_STYLE} onChange={(event) => void studio.change((now) => setAspect(now, event.currentTarget.value as VideoEditAspect))}>
        {SHAPES.map((shape) => <option key={shape} value={shape}>{words.shapes[shape]}</option>)}
      </select>
      <Button variant="secondary" icon={Download} iconPosition="start" onClick={onExport} className="mr-1">{words.export}</Button>
    </div>
  );
}
