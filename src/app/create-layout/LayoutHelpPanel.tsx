'use client';

import { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import { keepTabInside } from '@/lib/focusable-elements';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

/** Help: what the studio is, its keys, and the credit the vendored engine's licence asks for. */
export default function LayoutHelpPanel({ onClose }: { onClose: () => void }) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const words = LAYOUT_STUDIO_WORDS.help;

  useEffect(() => {
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      keepTabInside(event, panelRef.current);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/60 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      data-layout-studio-help
    >
      <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={titleId} className="w-full max-w-xl">
        <Surface variant="panel" padding="lg" className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <div className="flex items-start justify-between gap-4">
            <Text as="h2" variant="sectionTitle" id={titleId}>
              {words.title}
            </Text>
            <button
              ref={closeRef}
              type="button"
              className="ui-icon-button ui-focus-ring shrink-0"
              aria-label={words.close}
              title={words.close}
              onClick={onClose}
            >
              <X className="h-4 w-4" aria-hidden />
            </button>
          </div>
          <Text variant="body" className="mt-4">
            {words.intro}
          </Text>
          <Text as="h3" variant="cardTitle" className="mt-6">
            {words.shortcutsTitle}
          </Text>
          <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2">
            {words.shortcuts.map((shortcut) => (
              <div key={shortcut.keys} className="contents">
                <dt>
                  <Text as="span" variant="code">
                    {shortcut.keys}
                  </Text>
                </dt>
                <dd>
                  <Text as="span" variant="bodySm">
                    {shortcut.does}
                  </Text>
                </dd>
              </div>
            ))}
          </dl>
          <Text as="h3" variant="cardTitle" className="mt-6">
            {words.creditTitle}
          </Text>
          <Text variant="bodySm" className="mt-2" data-layout-studio-credit>
            {words.credit}
          </Text>
        </Surface>
      </div>
    </div>
  );
}
