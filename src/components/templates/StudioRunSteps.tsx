'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Text } from '@/components/DesignSystem';
import {
  studioCreditsLine,
  studioRunClock,
  studioStepPrice,
  type AnimeStudioRunView,
  type StudioStepMedia,
  type StudioUpdate,
} from '../../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/**
 * What a scene's making tells the person, step by step (owner, 2026-12-27): when, what was done, the
 * picture or clip it made, what it charged, and more about it for whoever opens it. A finished scene
 * has its clip to look at, so its steps wait behind one line.
 */
export function StudioRunSteps({ run, renderMedia }: { run: AnimeStudioRunView; renderMedia: (media: StudioStepMedia) => ReactNode }) {
  if (!run.updates.length) return null;
  const finished = run.status === 'succeeded';
  const credits = studioCreditsLine(run);
  const steps = (
    <ol className="flex flex-col gap-2">
      {run.updates.map((update, index) => (
        <li key={`${update.at}-${index}`} className="flex flex-col gap-2">
          <div className="flex gap-3">
            <Text as="span" variant="bodySm" className="min-w-10 shrink-0 tabular-nums">{studioRunClock(run.createdAt, update.at)}</Text>
            <div className="min-w-0 flex-1"><Step update={update} latest={!finished && index === run.updates.length - 1} /></div>
          </div>
          {/* The finished clip is already on the panel, above its steps. */}
          {update.media?.url && !(finished && update.media.generationId === run.video?.generationId) ? renderMedia(update.media) : null}
        </li>
      ))}
    </ol>
  );
  if (!finished) {
    return (
      <>
        {steps}
        {credits ? <Text variant="caption">{credits}</Text> : null}
      </>
    );
  }
  return (
    <Fold summary={(
      <>
        <Text as="span" variant="bodySm" className="block text-white">How it was made</Text>
        {credits ? <Text as="span" variant="caption" className="block">{credits}</Text> : null}
      </>
    )}
    >
      {steps}
    </Fold>
  );
}

function Step({ update: { text, credits, details }, latest }: { update: StudioUpdate; latest: boolean }) {
  const words = (
    <>
      <Text as="span" variant="bodySm" className={latest ? 'block text-white' : 'block'}>{text}</Text>
      {credits ? <Text as="span" variant="caption" className="block">{studioStepPrice(credits)}</Text> : null}
    </>
  );
  if (!details) return words;
  return (
    <Fold summary={words}>
      <div className="flex flex-col gap-2">
        {details.map(({ label, text: told }) => (
          <div key={label}>
            <Text as="p" variant="caption">{label}</Text>
            <Text as="p" variant="bodySm" className="whitespace-pre-wrap text-white">{told}</Text>
          </div>
        ))}
      </div>
    </Fold>
  );
}

function Fold({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  // Kept here, not styled by a `group-open` on the details: one fold stands inside another.
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="ui-focus-ring flex min-h-11 cursor-pointer list-none items-start justify-between gap-3 rounded-ui-md [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1">{summary}</span>
        <Chevron className="mt-1 h-4 w-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden />
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}
