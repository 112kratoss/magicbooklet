'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Image as ImageIcon, Loader2, Play, X } from 'lucide-react';

import { SegmentedControl } from '@/components/DesignSystem';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { useInertPageBeneath } from '@/components/useInertPageBeneath';
import { useModalQuestion } from '@/components/useModalQuestion';
import { getFocusableElements } from '@/lib/focusable-elements';
import { readJsonResponse } from '@/lib/read-json-response';

import { creationSelectionRefusal } from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_WORDS, shotCountLabel } from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * Where a project's editor takes its shots from (owner, 2026-12-23): the creator's finished
 * pictures and clips, newest first, as Studio lists them. Each press takes one in, numbered in the
 * order they are taken, which is the order they join the project in; the ones it has are marked.
 */

/** What the owner's list (`GET /api/generations?detail=summary`) says of a creation, as far as this reads. */
type ListedCreation = {
  id: string;
  status?: string | null;
  origin?: string | null;
  model?: string | null;
  category?: string | null;
  title?: string | null;
  prompt?: string | null;
  output_url?: string | null;
  preview_url?: string | null;
  source_unavailable_at?: string | null;
};

type Kind = 'image' | 'video';

const PAGE_SIZE = 48;
const KINDS = [
  { value: 'all', label: 'All' },
  { value: 'video', label: 'Videos' },
  { value: 'image', label: 'Images' },
] as const;

const kindOf = (creation: ListedCreation): Kind => (creation.category === 'image' ? 'image' : 'video');

function nameOf(creation: ListedCreation): string {
  const words = (creation.title || creation.prompt || '').replace(/\s+/g, ' ').trim();
  const kind = kindOf(creation) === 'image' ? 'Picture' : 'Clip';
  return words ? `${kind}: ${words.slice(0, 80)}` : kind;
}

export default function ProjectShotPicker({ accessToken, inProject, room, onAdd, onClose }: {
  accessToken: string;
  /** The creations the project has already. */
  inProject: ReadonlySet<string>;
  /** How many more it can hold. */
  room: number;
  /** Adds them in this order. Answers why it could not, or null once they are in. */
  onAdd: (generationIds: string[]) => Promise<string | null>;
  onClose: () => void;
}) {
  const id = useId();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  // Read as each request goes out: a session renewed while this is open starts no list again.
  const tokenRef = useRef(accessToken);
  useEffect(() => { tokenRef.current = accessToken; }, [accessToken]);
  const [creations, setCreations] = useState<ListedCreation[]>([]);
  // The next page: undefined before the first answer, null after the last.
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [isReading, setIsReading] = useState(true);
  const [readFailed, setReadFailed] = useState(false);
  const [kind, setKind] = useState<'all' | Kind>('all');
  const [picks, setPicks] = useState<string[]>([]);
  const [isAdding, setIsAdding] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  useInertPageBeneath(overlayRef);
  useModalQuestion({
    questionId: 1,
    dialogRef: panelRef,
    initialFocus: () => panelRef.current,
    focusables: () => getFocusableElements(panelRef.current),
    onCancel: () => {
      if (!isAdding) onClose();
    },
  });

  const read = useCallback(async (from: string | null, signal?: AbortSignal) => {
    const query = new URLSearchParams({ detail: 'summary', limit: String(PAGE_SIZE) });
    if (from) query.set('cursor', from);
    try {
      const response = await fetch(`/api/generations?${query.toString()}`, {
        headers: { Authorization: `Bearer ${tokenRef.current}` },
        signal,
      });
      const data = await readJsonResponse<{ generations?: ListedCreation[]; pagination?: { nextCursor?: string | null } }>(response);
      if (!response.ok || !Array.isArray(data.generations)) throw new Error('unread');
      const page = data.generations.filter((creation) => creation.status === 'succeeded' && creation.category !== 'audio');
      // A creation finished since the last page moves the rest down by one: each is listed once.
      setCreations((current) => {
        const known = new Set(current.map((creation) => creation.id));
        return [...current, ...page.filter((creation) => !known.has(creation.id))];
      });
      setCursor(data.pagination?.nextCursor || null);
      setReadFailed(false);
    } catch {
      if (signal?.aborted) return;
      setReadFailed(true);
    }
    setIsReading(false);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void read(null, controller.signal);
    return () => controller.abort();
  }, [read]);

  const readMore = () => {
    setIsReading(true);
    void read(cursor ?? null);
  };

  const add = async () => {
    setRefusal(null);
    setIsAdding(true);
    const refused = await onAdd(picks);
    // Added, the editor has put this away.
    if (refused === null) return;
    setRefusal(refused);
    setIsAdding(false);
  };

  const shown = kind === 'all' ? creations : creations.filter((creation) => kindOf(creation) === kind);
  const isFull = picks.length >= room;

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget && event.detail < 2 && !isAdding) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        tabIndex={-1}
        data-testid="project-shot-picker"
        // One height through its loading and its filters, so nothing under the hand moves.
        style={{ height: '90dvh' }}
        className="ui-enter flex w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] outline-none sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-4 p-4 sm:p-6">
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight text-[var(--ui-text-primary)]">{PROJECT_WORDS.addShots}</h2>
            <p className="mt-1 text-sm text-[var(--ui-text-muted)]">{PROJECT_WORDS.selectHint}.</p>
          </div>
          <button type="button" onClick={onClose} disabled={isAdding} aria-label="Close" className="ui-icon-button ui-focus-ring shrink-0">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <div className="px-4 pb-3 sm:px-6">
          {/* Toggles, each a stop of its own: the dialog keeps the arrow keys from a radio group. */}
          <SegmentedControl role="toggle" ariaLabel="Which creations" options={KINDS} value={kind} onChange={setKind} fill={false} size="compact" />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 sm:px-6">
          <ul className="grid grid-cols-3 gap-2 lg:grid-cols-4 xl:grid-cols-5">
            {shown.map((creation) => {
              const position = picks.indexOf(creation.id) + 1;
              const isIn = inProject.has(creation.id);
              const picture = creation.preview_url ?? (kindOf(creation) === 'image' ? creation.output_url : null);
              const refused = isIn ? PROJECT_WORDS.alreadyIn : creationSelectionRefusal({
                status: creation.status,
                isTemplateResult: creation.origin === 'template',
                model: creation.model,
                outputUnavailable: Boolean(creation.source_unavailable_at) || !creation.output_url,
              });
              const blocked = refused ?? (isFull && position === 0 ? PROJECT_WORDS.selectFull : null);
              const name = nameOf(creation);
              return (
                <li key={creation.id}>
                  <button
                    type="button"
                    aria-pressed={position > 0}
                    aria-disabled={blocked !== null}
                    aria-label={blocked ? `${name}. ${blocked}` : name}
                    title={blocked ?? undefined}
                    disabled={isAdding}
                    onClick={() => {
                      if (blocked) return;
                      setPicks((current) => (
                        current.includes(creation.id)
                          ? current.filter((picked) => picked !== creation.id)
                          : [...current, creation.id]
                      ));
                    }}
                    className={`ui-focus-ring relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border-2 bg-[var(--ui-surface-inset)] text-[var(--ui-text-muted)] transition ${
                      position > 0 ? 'border-[var(--ui-primary)]' : 'border-transparent'
                    } ${blocked ? 'cursor-not-allowed' : ''}`}
                  >
                    {picture ? (
                      <OptimizedPreviewImage previewSrc={picture} alt="" sizes="(min-width: 896px) 200px, 33vw" className="object-cover" />
                    ) : kindOf(creation) === 'video' ? (
                      <Play className="h-5 w-5 fill-current" aria-hidden="true" />
                    ) : (
                      <ImageIcon className="h-5 w-5" aria-hidden="true" />
                    )}
                    {picture && !refused && kindOf(creation) === 'video' ? (
                      <Play className="absolute bottom-2 left-2 h-4 w-4 fill-current text-white" aria-hidden="true" />
                    ) : null}
                    {refused ? (
                      <span className="absolute inset-0 flex items-end bg-black/65 p-2 text-left text-xs font-medium text-zinc-200">{refused}</span>
                    ) : (
                      <span
                        key={position}
                        aria-hidden="true"
                        className={`absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold tabular-nums ${
                          position > 0
                            ? 'ui-enter-pop bg-[var(--ui-primary)] text-[var(--ui-primary-on)]'
                            : 'border-2 border-white bg-black/45 backdrop-blur-sm'
                        }`}
                      >
                        {position > 0 ? position : null}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {!isReading && !readFailed && shown.length === 0 && cursor === null ? (
            <p className="py-12 text-center text-sm text-[var(--ui-text-muted)]">{PROJECT_WORDS.noCreations}</p>
          ) : null}
          <div className="flex min-h-12 items-center justify-center py-4">
            {isReading ? (
              <Loader2 className="h-5 w-5 animate-spin text-[var(--ui-text-muted)]" aria-label="Loading your creations" />
            ) : readFailed || cursor ? (
              <button type="button" onClick={readMore} className="ui-button ui-button-secondary ui-focus-ring">
                {readFailed ? 'Could not load your creations. Try again' : 'Load more'}
              </button>
            ) : null}
          </div>
        </div>

        <div className="border-t border-[var(--ui-border-subtle)] p-4 sm:px-6">
          {refusal ? <p role="alert" className="mb-3 text-sm text-rose-300">{refusal}</p> : null}
          <div className="flex items-center justify-between gap-4">
            <p aria-live="polite" className="text-sm tabular-nums text-[var(--ui-text-muted)]">
              {isFull ? PROJECT_WORDS.selectFull : `Room for ${room - picks.length} more`}
            </p>
            <button
              type="button"
              onClick={() => void add()}
              disabled={picks.length === 0 || isAdding}
              data-testid="project-add-picked"
              className="ui-button ui-button-primary ui-focus-ring font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isAdding ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {picks.length === 0 ? PROJECT_WORDS.addShots : `Add ${shotCountLabel(picks.length)}`}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
