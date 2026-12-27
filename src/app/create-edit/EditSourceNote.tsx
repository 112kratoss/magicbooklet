'use client';

import { useRef, useState, type CSSProperties } from 'react';
import { RotateCw } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import { pushToast } from '@/components/feedback-state';
import { sourceKey, type VideoEditDoc, type VideoEditSource } from '@/lib/video-edit-doc';
import { asSeen, readMediaFacts, type EditSourceState } from '@/lib/video-edit-sources';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditRoom, useEditSource } from '@/lib/use-video-edit';

const words = VIDEO_EDIT_WORDS.stage;

type FileSource = Extract<VideoEditSource, { kind: 'file' }>;

/**
 * Whether a file chosen now is the one the edit was made with: as large to the byte and, for a clip or a
 * sound, as long. Another would put another clip under this one's cuts.
 */
async function isThatFile(file: File, source: FileSource, { shots, layers, sounds }: VideoEditDoc): Promise<boolean> {
  if (file.size !== source.bytes) return false;
  const long = [...shots, ...layers, ...sounds].find((item) => sourceKey(item.source) === sourceKey(source))?.long ?? 0;
  if (long === 0) return true;
  const url = URL.createObjectURL(file);
  try {
    const { seconds } = await readMediaFacts(url, source.type.startsWith('audio/') ? 'audio' : 'video');
    return Math.abs(seconds - long) < 0.25;
  } catch {
    return false;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** What is wrong with a clip or a sound of the edit, and what can be done about it. Nothing where it is here. */
export default function EditSourceNote({ source, said, style, going, seen = false }: {
  source: VideoEditSource;
  /** How each state is said of a thing like this. */
  said: Record<Exclude<EditSourceState['state'], 'ready'>, string>;
  style: CSSProperties;
  /** Said under one that is still being made. */
  going?: string;
  /** Whether it is looked at: one that is only heard may have no picture to show. */
  seen?: boolean;
}) {
  const { studio, sources, files } = useEditRoom();
  const known = useEditSource(source);
  const state = seen ? asSeen(known) : known;
  const input = useRef<HTMLInputElement | null>(null);
  const [other, setOther] = useState(false);
  if (state.state === 'ready') return null;
  const making = state.state === 'filming';
  const choose = async (file: File, asked: FileSource) => {
    const same = await isThatFile(file, asked, studio.getState().doc);
    setOther(!same);
    if (!same) return;
    await files.keepAs(asked, file).catch(() => pushToast({ tone: 'error', message: VIDEO_EDIT_WORDS.picker.notKept }));
    sources.retry(source);
  };
  return (
    <div style={style} role="status" data-edit-clip={state.state}>
      <Text as="p" variant="bodySm" className={making ? 'animate-pulse text-[var(--ui-text-primary)] motion-reduce:animate-none' : 'text-[var(--ui-text-primary)]'}>
        {other ? words.notThatFile : said[state.state]}
        {state.state === 'elsewhere' && state.name ? `: ${state.name}` : ''}
        {state.state === 'loading' && state.part > 0 ? ` ${Math.round(state.part * 100)}%` : ''}
      </Text>
      {making && going ? <Text variant="bodySm">{going}</Text> : null}
      {state.state === 'offline' ? <Button variant="secondary" icon={RotateCw} iconPosition="start" onClick={() => sources.retry(source)}>{words.retry}</Button> : null}
      {state.state === 'elsewhere' && source.kind === 'file' ? (
        <>
          <Button variant="secondary" onClick={() => input.current?.click()}>{words.findFile}</Button>
          <input
            ref={input}
            type="file"
            hidden
            accept={`${source.type.split('/')[0]}/*`}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) void choose(file, source);
            }}
          />
        </>
      ) : null}
    </div>
  );
}
