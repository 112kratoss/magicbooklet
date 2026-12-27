'use client';

import { useRef, useState, type CSSProperties } from 'react';
import { RotateCw } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';
import type { VideoEditSource } from '@/lib/video-edit-doc';
import type { EditSourceState } from '@/lib/video-edit-sources';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import { useEditRoom, useEditSource } from '@/lib/use-video-edit';

const words = VIDEO_EDIT_WORDS.stage;

/** What is wrong with a clip or a sound of the edit, and what can be done about it. Nothing where it is here. */
export default function EditSourceNote({ source, said, style, going }: {
  source: VideoEditSource;
  /** How each state is said of a thing like this. */
  said: Record<Exclude<EditSourceState['state'], 'ready'>, string>;
  style: CSSProperties;
  /** Said under one that is still being made. */
  going?: string;
}) {
  const { sources, files } = useEditRoom();
  const state = useEditSource(source);
  const input = useRef<HTMLInputElement | null>(null);
  const [other, setOther] = useState(false);
  if (state.state === 'ready') return null;
  const making = state.state === 'filming';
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
              if (!file) return;
              // The same file, by its size: another would put another clip under this one's cuts.
              if (file.size !== source.bytes) {
                setOther(true);
                return;
              }
              setOther(false);
              void files.keepAs(source, file).then(() => sources.retry(source), () => sources.retry(source));
            }}
          />
        </>
      ) : null}
    </div>
  );
}
