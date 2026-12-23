'use client';

import { useId, useState, type DragEvent } from 'react';
import { Clapperboard, Loader2, RotateCcw, Trash2, Undo2 } from 'lucide-react';

import { clipLengthLabel, PROJECT_WORDS } from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';

import type { FinalCut, FinalCutHandle } from './useFinalCut';

/**
 * The final cut in the project editor (owner, 2026-12-23): a place to choose or drop the finished
 * edit, then the edit itself, playing, with how its upload stands and the ways to change it.
 */

function FileInput({ label, disabled, onFile, id }: { label: string; disabled: boolean; onFile: (file: File) => void; id: string }) {
  return (
    <input
      id={id}
      type="file"
      accept="video/*,image/*"
      aria-label={label}
      disabled={disabled}
      className="sr-only"
      onChange={(event) => {
        const file = event.target.files?.[0];
        // Cleared, so choosing the same file again is heard.
        event.target.value = '';
        if (file) onFile(file);
      }}
    />
  );
}

function standing(cut: FinalCut): string {
  const length = cut.view.mediaKind === 'video' ? clipLengthLabel(cut.view.durationSeconds) : '';
  const state = cut.status === 'uploading' ? `Uploading ${cut.percent}%` : cut.status === 'staged' ? 'Ready' : '';
  return [length, state].filter(Boolean).join(' · ');
}

const FOCUS_RING = 'has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ui-focus)]/55 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-[var(--ui-bg-app)]';

export default function ProjectFinalCut({ finalCut, disabled }: { finalCut: FinalCutHandle; disabled: boolean }) {
  const id = useId();
  const { cut, saved, isReading, refusal } = finalCut;
  const [isOver, setIsOver] = useState(false);
  const take = (file: File) => void finalCut.choose(file);
  // A file chosen here in place of the project's own: taking it off goes back to that one.
  const replaces = saved !== null && cut !== null && cut.status !== 'kept';
  const removeLabel = replaces ? PROJECT_WORDS.backToFinalCut : PROJECT_WORDS.removeFinalCut;

  const dropping = disabled ? {} : {
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setIsOver(true);
    },
    onDragLeave: () => setIsOver(false),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setIsOver(false);
      const file = event.dataTransfer.files[0];
      if (file) take(file);
    },
  };

  return (
    <section aria-labelledby={`${id}-heading`} data-testid="project-final-cut">
      <h2 id={`${id}-heading`} className="text-sm font-semibold text-[var(--ui-text-primary)]">
        {PROJECT_WORDS.finalCut} <span className="font-normal text-[var(--ui-text-faint)]">(optional)</span>
      </h2>
      {cut ? (
        <div
          {...dropping}
          className={`ui-enter mt-2 overflow-hidden rounded-2xl border bg-[var(--ui-surface-1)] transition-colors duration-150 ${isOver ? 'border-[var(--ui-primary)]' : 'border-[var(--ui-border-subtle)]'}`}
        >
          <div className="aspect-video bg-black">
            {cut.view.mediaKind === 'video' ? (
              <video
                key={cut.view.url}
                src={cut.view.url}
                poster={cut.view.posterUrl ?? undefined}
                controls
                playsInline
                preload="metadata"
                className="h-full w-full object-contain"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={cut.view.url} alt="" className="h-full w-full object-contain" />
            )}
          </div>
          {cut.status === 'uploading' ? (
            <div
              role="progressbar"
              aria-label="Uploading the final cut"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={cut.percent}
              className="h-1 bg-[var(--ui-surface-inset)]"
            >
              <div className="h-full bg-[var(--ui-primary)] transition-[width] duration-200" style={{ width: `${cut.percent}%` }} />
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2 p-2 pl-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-[var(--ui-text-primary)]">{cut.view.name ?? PROJECT_WORDS.finalCut}</p>
              <p className="flex items-center gap-1.5 text-xs tabular-nums text-[var(--ui-text-muted)]">
                {cut.status === 'uploading' ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {standing(cut)}
              </p>
            </div>
            {cut.status === 'failed' ? (
              <button type="button" onClick={finalCut.retry} disabled={disabled} className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-sm font-semibold text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-3)]">
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Try again
              </button>
            ) : null}
            <label
              htmlFor={`${id}-replace`}
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-full px-3 text-sm font-semibold text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-3)] ${FOCUS_RING}`}
            >
              {PROJECT_WORDS.replaceFinalCut}
              <FileInput id={`${id}-replace`} label="Replace the final cut" disabled={disabled} onFile={take} />
            </label>
            <button
              type="button"
              onClick={finalCut.remove}
              disabled={disabled}
              aria-label={removeLabel}
              title={removeLabel}
              className="ui-focus-ring inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--ui-text-muted)] transition hover:bg-[var(--ui-surface-3)] hover:text-[var(--ui-text-primary)]"
            >
              {replaces ? <Undo2 className="h-4 w-4" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
          {cut.status === 'failed' ? <p role="alert" className="px-3 pb-3 text-sm text-rose-300">{cut.message}</p> : null}
        </div>
      ) : (
        <label
          {...dropping}
          htmlFor={`${id}-add`}
          className={`mt-2 flex cursor-pointer flex-col items-center gap-1 rounded-2xl border border-dashed p-6 text-center transition-colors duration-150 ${FOCUS_RING} ${
            isOver
              ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)]/10'
              : 'border-[var(--ui-border-default)] bg-[var(--ui-surface-1)] hover:border-[var(--ui-border-strong)]'
          }`}
        >
          {isReading
            ? <Loader2 className="h-6 w-6 animate-spin text-[var(--ui-text-muted)]" aria-hidden="true" />
            : <Clapperboard className="h-6 w-6 text-[var(--ui-text-muted)]" aria-hidden="true" />}
          <span className="mt-2 text-sm font-semibold text-[var(--ui-text-primary)]">{PROJECT_WORDS.addFinalCut}</span>
          <span className="text-balance text-xs leading-5 text-[var(--ui-text-muted)]">{PROJECT_WORDS.finalCutHint}</span>
          <span className="text-xs leading-5 text-[var(--ui-text-faint)]">{PROJECT_WORDS.finalCutFiles}</span>
          <FileInput id={`${id}-add`} label={PROJECT_WORDS.addFinalCut} disabled={disabled} onFile={take} />
        </label>
      )}
      {saved && !cut ? (
        <p className="mt-1 flex items-center text-sm text-[var(--ui-text-muted)]">
          {PROJECT_WORDS.finalCutRemoved}
          {/* The button that took it off is gone: the focus goes on to the one that puts it back. */}
          <button
            type="button"
            autoFocus
            onClick={finalCut.restore}
            disabled={disabled}
            aria-label={PROJECT_WORDS.undoRemoveFinalCut}
            className="ui-focus-ring min-h-11 rounded-full px-3 font-semibold text-[var(--ui-text-primary)] underline"
          >
            {PROJECT_WORDS.undo}
          </button>
        </p>
      ) : null}
      {refusal ? <p role="alert" className="mt-2 text-sm text-rose-300">{refusal}</p> : null}
    </section>
  );
}
