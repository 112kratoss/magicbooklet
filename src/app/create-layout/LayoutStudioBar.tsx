'use client';

import type { Ref } from 'react';
import { CircleHelp, Redo2, Undo2 } from 'lucide-react';

import { Button, SegmentedControl, Text, type SegmentedControlOption } from '@/components/DesignSystem';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import type { LayoutStudioMode } from '@/lib/layout-view-host';
import { layoutExportIsDrawing } from '@/lib/layout-studio-store';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_REFUSED_STYLE } from './layout-studio-styles';
import { StudioIconButton } from './LayoutStudioFields';

const MODE_OPTIONS: readonly SegmentedControlOption<LayoutStudioMode>[] = [
  { value: 'stage', label: LAYOUT_STUDIO_WORDS.modes.stage },
  { value: 'shoot', label: LAYOUT_STUDIO_WORDS.modes.shoot },
  { value: 'deliver', label: LAYOUT_STUDIO_WORDS.modes.deliver },
];

export default function LayoutStudioBar({
  onOpenHelp,
  helpButtonRef,
}: {
  onOpenHelp: () => void;
  helpButtonRef: Ref<HTMLButtonElement>;
}) {
  const { controller, saves } = useLayoutStudioActions();
  const title = useLayoutStudio((state) => state.title);
  const mode = useLayoutStudio((state) => state.mode);
  // Nothing is undone or redone while a clip is being drawn: its frames are of one layout.
  const canUndo = useLayoutStudio((state) => state.canUndo && !layoutExportIsDrawing(state));
  const canRedo = useLayoutStudio((state) => state.canRedo && !layoutExportIsDrawing(state));
  const saveState = useLayoutStudio((state) => state.saveState);
  // A save that only failed can be sent again as it is. One the server refused, or to a layout
  // that is gone, cannot: the notice over the view says why and what can be done.
  const canSaveAgain = useLayoutStudio((state) => state.saveState === 'failed' && (state.saveProblem === null || state.saveProblem.kind === 'failed'));
  const notice = useLayoutStudio((state) => state.notice);
  const words = LAYOUT_STUDIO_WORDS.bar;

  return (
    <div className="col-span-2 flex h-14 items-center gap-3 rounded-2xl bg-[var(--ui-surface-1)] pl-5 pr-1">
      <div className="min-w-0 shrink-0" data-layout-studio-title>
        <Text as="p" variant="cardTitle" className="truncate">
          {title}
        </Text>
      </div>
      <SegmentedControl<LayoutStudioMode>
        options={MODE_OPTIONS}
        value={mode}
        // Turned down, with the reason in the notice beside it, while a clip is being drawn.
        onChange={(value) => void controller.enterMode(value)}
        ariaLabel={LAYOUT_STUDIO_WORDS.modes.label}
        size="compact"
        fill={false}
      />
      {/* What the last edit was, or why one was turned down. A screen reader hears each as it changes. */}
      <div className="min-w-0 flex-1" role="status" data-layout-studio-notice>
        <Text
          as="p"
          variant="bodySm"
          className="truncate"
          // The key says a repeat of the same words again.
          key={notice?.n ?? 0}
        >
          <span style={notice?.tone === 'refused' ? STUDIO_REFUSED_STYLE : undefined}>{notice?.text ?? ''}</span>
        </Text>
      </div>
      <div className="flex shrink-0 items-center gap-2" data-layout-studio-save={saveState}>
        <Text as="span" variant="bodySm" className="text-[var(--ui-text-muted)]">
          {words.save[saveState]}
        </Text>
        {canSaveAgain ? (
          <Button variant="ghost" onClick={() => void saves.retry()}>
            {words.saveAgain}
          </Button>
        ) : null}
      </div>
      <StudioIconButton label={words.undo} icon={Undo2} disabled={!canUndo} onClick={() => controller.undo()} dataName="undo" />
      <StudioIconButton label={words.redo} icon={Redo2} disabled={!canRedo} onClick={() => controller.redo()} dataName="redo" />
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
