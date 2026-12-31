import type { CSSProperties, ReactNode } from 'react';
import { Play, Sparkles } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';

import ClientMark from './ClientMark';
import type { McpClientTab } from './mcp-clients';
import koi from './media/example-koi.webp';
import mug from './media/example-mug.webp';
import { pictureProps } from './picture';

type Line = { from: 'you'; words: string } | { from: 'agent'; words: string; tool: string };

type Example = {
  lines: Line[];
  picture: { file: Parameters<typeof pictureProps>[0]; alt: string; name: string; length?: string; where: string };
};

/**
 * Two runs that were really made on Magic Booklet, at what they really cost on 2026-12-31: a clip
 * from one picture, for the apps a person chats in, and a picture, for the ones they work in.
 */
const VIDEO_EXAMPLE: Example = {
  lines: [
    { from: 'you', words: 'Make a 10-second video from my red mug picture. Rain on the window, then a hand lifts the mug.' },
    { from: 'agent', tool: 'Priced the run', words: 'That is 108 credits on LTX 2.5 Fast, at 720p with sound. Shall I make it?' },
    { from: 'you', words: 'Yes' },
    { from: 'agent', tool: 'Made the video', words: 'It is ready, and saved in your library. Want me to post it?' },
  ],
  picture: { file: mug, alt: 'A hand in a cream sweater lifts a red mug of coffee beside a rainy window', name: 'Red mug, rain', length: '10 s', where: 'In your library' },
};

const PICTURE_EXAMPLE: Example = {
  lines: [
    { from: 'you', words: 'Make a picture of a koi pond from above, with maple leaves and gentle ripples.' },
    { from: 'agent', tool: 'quote_generation', words: 'That is 1 credit on Z-Image. Shall I make it?' },
    { from: 'you', words: 'Yes, then post it' },
    { from: 'agent', tool: 'create_media, publish_post', words: 'Made, and live on your profile. Here is the link.' },
  ],
  picture: { file: koi, alt: 'Orange and white koi seen from above in a dark pond', name: 'Koi and maple leaves', where: 'On your profile' },
};

/** Each line comes in after the one before it, once. With reduced motion they are all there at once. */
function Arriving({ index, className, children }: { index: number; className?: string; children: ReactNode }) {
  return (
    <div
      className={`ui-enter ui-enter-in-turn ${className ?? ''}`}
      style={{ '--turn': index } as CSSProperties}
    >
      {children}
    </div>
  );
}

function ChatLine({ line }: { line: Line }) {
  if (line.from === 'you') {
    return (
      <div className="ml-auto w-fit max-w-[80%] rounded-2xl bg-[var(--ui-surface-3)] px-4 py-2.5">
        <Text><span className="text-[var(--ui-text-primary)]">{line.words}</span></Text>
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <Text as="div" variant="caption" className="flex items-center gap-1.5">
        <Sparkles className="h-3.5 w-3.5 text-[var(--ui-primary)]" aria-hidden />
        Magic Booklet · {line.tool}
      </Text>
      <Text>{line.words}</Text>
    </div>
  );
}

function TerminalLine({ line }: { line: Line }) {
  const you = line.from === 'you';
  return (
    <div className="flex gap-2.5">
      <Text as="span" variant="code">
        <span aria-hidden className={you ? 'text-[var(--ui-primary)]' : 'text-[var(--ui-accent-workflow)]'}>{you ? '›' : '●'}</span>
      </Text>
      <div className="grid min-w-0 gap-y-0.5">
        {you ? null : (
          <Text variant="code"><span className="text-[var(--ui-text-faint)]">magicbooklet · {line.tool}</span></Text>
        )}
        <Text variant="code"><span className={you ? 'text-[var(--ui-text-primary)]' : undefined}>{line.words}</span></Text>
      </div>
    </div>
  );
}

/**
 * What asking looks like in an app, drawn in our own style rather than as a screenshot of it: the
 * ask, the price, the yes, the result. The picture is the library's, not the app's: not every one
 * of them shows a video in the conversation.
 */
export default function ExampleChat({ client, eager }: { client: McpClientTab; eager: boolean }) {
  const chat = client.promptUrl !== undefined;
  const { lines, picture } = chat ? VIDEO_EXAMPLE : PICTURE_EXAMPLE;
  const LineOfApp = chat ? ChatLine : TerminalLine;

  return (
    <Surface variant="panel" padding="none" className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="flex items-center gap-3 border-b border-[var(--ui-border-subtle)] px-5 py-4">
        <ClientMark surface={client.surface} />
        <Text as="h2" variant="label">Then ask {client.name}</Text>
        <Text as="span" variant="caption" className="ml-auto">Example</Text>
      </div>
      <div className="space-y-4 p-5">
        {lines.map((line, index) => (
          <Arriving key={line.words} index={index}><LineOfApp line={line} /></Arriving>
        ))}
      </div>
      <Arriving index={lines.length} className="relative min-h-56 flex-1">
        {/* Plain images here and in the prompt cards: each is one small WebP already at its size. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          {...pictureProps(picture.file)}
          alt={picture.alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <div className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-full bg-[var(--ui-media-backdrop)] px-3 py-1.5">
          {picture.length ? <Play className="h-3.5 w-3.5 shrink-0 fill-current" aria-hidden /> : null}
          <Text as="span" variant="caption">
            <span className="text-[var(--ui-text-primary)]">
              {picture.name}{picture.length ? ` · ${picture.length}` : ''} · {picture.where}
            </span>
          </Text>
        </div>
      </Arriving>
    </Surface>
  );
}
