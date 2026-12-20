'use client';

import type { Ref } from 'react';
import { CircleHelp } from 'lucide-react';

import { Text } from '@/components/DesignSystem';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio } from '@/lib/use-layout-studio';

export default function LayoutStudioBar({
  onOpenHelp,
  helpButtonRef,
}: {
  onOpenHelp: () => void;
  helpButtonRef: Ref<HTMLButtonElement>;
}) {
  const title = useLayoutStudio((state) => state.title);
  return (
    <div className="col-span-2 flex h-14 items-center justify-between gap-3 rounded-2xl bg-[var(--ui-surface-1)] pl-5 pr-1">
      <div className="min-w-0" data-layout-studio-title>
        <Text as="p" variant="cardTitle" className="truncate">
          {title}
        </Text>
      </div>
      {/* The design system's icon button, by its class: the help dialog gives the focus back to this one. */}
      <button
        ref={helpButtonRef}
        type="button"
        className="ui-icon-button ui-focus-ring"
        aria-label={LAYOUT_STUDIO_WORDS.help.open}
        title={LAYOUT_STUDIO_WORDS.help.open}
        aria-haspopup="dialog"
        onClick={onOpenHelp}
      >
        <CircleHelp className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}
