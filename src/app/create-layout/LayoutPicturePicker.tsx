'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Loader2, X } from 'lucide-react';

import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { useInertPageBeneath } from '@/components/useInertPageBeneath';
import { useModalQuestion } from '@/components/useModalQuestion';
import { getFocusableElements } from '@/lib/focusable-elements';
import type { LayoutPicture, LayoutStudioPictures } from '@/lib/layout-studio-pictures';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

const words = LAYOUT_STUDIO_WORDS.looks.picker;

/** The creator's finished pictures, newest first: the one that is pressed is taken, and this is put away. */
export default function LayoutPicturePicker({
  title,
  chosenId,
  pictures,
  onChoose,
  onClose,
}: {
  title: string;
  /** The picture the look has now, marked in the list. */
  chosenId: string | null;
  pictures: LayoutStudioPictures;
  onChoose: (generationId: string) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [listed, setListed] = useState<LayoutPicture[]>([]);
  // The next page: undefined before the first answer, null after the last.
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const [state, setState] = useState<'reading' | 'read' | 'failed'>('reading');

  useInertPageBeneath(overlayRef);
  useModalQuestion({
    questionId: 1,
    dialogRef: panelRef,
    initialFocus: () => panelRef.current,
    focusables: () => getFocusableElements(panelRef.current),
    onCancel: onClose,
  });

  // Each read is of the page `asked` names. Another press asks again, for the next or for the same.
  const [asked, setAsked] = useState<{ cursor: string | null }>({ cursor: null });
  useEffect(() => {
    let here = true;
    pictures.page(asked.cursor).then(
      (page) => {
        if (!here) return;
        // One finished since the last page moves the rest down: each is listed once.
        setListed((current) => {
          const known = new Set(current.map(({ id }) => id));
          return [...current, ...page.pictures.filter(({ id }) => !known.has(id))];
        });
        setCursor(page.next);
        setState('read');
      },
      () => here && setState('failed'),
    );
    return () => {
      here = false;
    };
  }, [pictures, asked]);
  const readOn = () => {
    setState('reading');
    setAsked({ cursor: cursor ?? null });
  };

  return createPortal(
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 sm:items-center sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-layout-studio-picker
        // One height from loading to loaded, so nothing under the hand moves.
        style={{ height: '90dvh' }}
        className="ui-enter flex w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-raised)] outline-none sm:rounded-3xl"
      >
        <div className="flex items-start justify-between gap-4 p-4 sm:p-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-xl font-semibold tracking-tight text-[var(--ui-text-primary)]">
              {title}
            </h2>
            <p className="mt-1 text-sm text-[var(--ui-text-muted)]">{words.about}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={words.close} title={words.close} className="ui-icon-button ui-focus-ring shrink-0">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 sm:px-6">
          <ul className="grid grid-cols-3 gap-2 lg:grid-cols-4 xl:grid-cols-5">
            {listed.map((picture) => {
              const chosen = picture.id === chosenId;
              return (
                <li key={picture.id}>
                  <button
                    type="button"
                    aria-label={picture.name || words.unnamed}
                    aria-pressed={chosen}
                    title={picture.name || undefined}
                    onClick={() => onChoose(picture.id)}
                    className={`ui-focus-ring relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border-2 bg-[var(--ui-surface-inset)] text-[var(--ui-text-muted)] transition ${
                      chosen ? 'border-[var(--ui-primary)]' : 'border-transparent'
                    }`}
                  >
                    <OptimizedPreviewImage previewSrc={picture.src} alt="" sizes="(min-width: 896px) 200px, 33vw" className="object-cover" />
                    {chosen ? (
                      <span
                        aria-hidden
                        className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-[var(--ui-primary)] text-sm font-bold text-[var(--ui-primary-on)]"
                      >
                        <Check className="h-4 w-4" />
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
          <div role="status">
            {state === 'read' && listed.length === 0 && cursor === null ? <p className="py-12 text-center text-sm text-[var(--ui-text-muted)]">{words.none}</p> : null}
          </div>
          <div className="flex min-h-12 items-center justify-center py-4">
            {state === 'reading' ? (
              <Loader2 className="h-5 w-5 animate-spin text-[var(--ui-text-muted)]" aria-label={words.loading} />
            ) : state === 'failed' || cursor ? (
              <button type="button" onClick={readOn} className="ui-button ui-button-secondary ui-focus-ring">
                {state === 'failed' ? words.failed : words.more}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
