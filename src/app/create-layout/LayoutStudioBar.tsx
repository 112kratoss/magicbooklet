'use client';

import { useEffect, useRef, type MouseEvent, type Ref } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, CircleHelp, Redo2, Sparkles, Undo2 } from 'lucide-react';

import { Button, SegmentedControl, Text, type SegmentedControlOption } from '@/components/DesignSystem';
import { layoutStudioAddress } from '@/lib/layout-list';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import type { LayoutStudioMode } from '@/lib/layout-view-host';
import { layoutExportIsDrawing } from '@/lib/layout-studio-store';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_PRESSED_STYLE, STUDIO_REFUSED_STYLE, STUDIO_TITLE_STYLE } from './layout-studio-styles';
import { StudioIconButton } from './LayoutStudioFields';

/** How long the way back waits for a save before it goes all the same. */
const LEAVE_WAIT_MS = 4000;

const MODE_OPTIONS: readonly SegmentedControlOption<LayoutStudioMode>[] = [
  { value: 'stage', label: LAYOUT_STUDIO_WORDS.modes.stage },
  { value: 'shoot', label: LAYOUT_STUDIO_WORDS.modes.shoot },
  { value: 'deliver', label: LAYOUT_STUDIO_WORDS.modes.deliver },
];

export default function LayoutStudioBar({
  onOpenHelp,
  helpButtonRef,
  assistantOpen,
  onToggleAssistant,
  assistantButtonRef,
}: {
  onOpenHelp: () => void;
  helpButtonRef: Ref<HTMLButtonElement>;
  /** Whether the chat assistant's panel is open; absent where the studio does not offer it. */
  assistantOpen?: boolean;
  onToggleAssistant?: () => void;
  assistantButtonRef?: Ref<HTMLButtonElement>;
}) {
  const { controller, saves, start, leaveStudio } = useLayoutStudioActions();
  const router = useRouter();
  const title = useLayoutStudio((state) => state.title);
  const mode = useLayoutStudio((state) => state.mode);
  // Nothing is undone or redone while a clip is being drawn: its frames are of one layout. Nor
  // while the assistant answers: its answer is a change to the layout as it was asked about.
  const canUndo = useLayoutStudio((state) => state.canUndo && !layoutExportIsDrawing(state) && !state.assistantBusy);
  const canRedo = useLayoutStudio((state) => state.canRedo && !layoutExportIsDrawing(state) && !state.assistantBusy);
  const saveState = useLayoutStudio((state) => state.saveState);
  // A stored layout that is still arriving is not the sample: nothing is said of it until it is here.
  const opening = useLayoutStudio((state) => state.loadState === 'loading');
  // A save that only failed can be sent again as it is. One the server refused, or to a layout
  // that is gone, cannot: the notice over the view says why and what can be done.
  const canSaveAgain = useLayoutStudio((state) => state.saveState === 'failed' && (state.saveProblem === null || state.saveProblem.kind === 'failed'));
  const notice = useLayoutStudio((state) => state.notice);
  const words = LAYOUT_STUDIO_WORDS.bar;
  const listAddress = layoutStudioAddress(null);

  // The list is read as it opens, so what is unsaved is sent first and the list shows it. Then
  // the studio is left through its own guard: where that save was not stored it asks first, and
  // the creator can always go. A save that hangs is waited for a few seconds and no longer (it
  // goes on being sent, and the list reads again when it lands). While the page is guarded
  // already (a save not stored, a clip being drawn) the guard holds this link's click itself and
  // this never runs.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const toLayouts = (event: MouseEvent<HTMLAnchorElement>) => {
    // A press that asks for a new tab or window leaves this page as it is.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    const go = () => router.push(listAddress);
    const waited = new Promise<void>((resolve) => window.setTimeout(resolve, LEAVE_WAIT_MS));
    void Promise.race([saves.flush(), waited]).then(() => {
      // Left another way while the save flew: the list is not pushed onto the page they chose.
      if (!here.current) return;
      if (leaveStudio) leaveStudio(go);
      else go();
    });
  };

  return (
    <div className="col-span-2 flex h-14 items-center gap-3 rounded-2xl bg-[var(--ui-surface-1)] px-1">
      <Link
        href={listAddress}
        prefetch={false}
        className="ui-icon-button ui-focus-ring"
        aria-label={LAYOUT_STUDIO_WORDS.layouts.back}
        title={LAYOUT_STUDIO_WORDS.layouts.back}
        onClick={toLayouts}
        data-layout-studio-back
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Link>
      {/* A long name gives way to the controls beside it, which do not shrink, and is told whole on hover. */}
      <div className="min-w-0" style={STUDIO_TITLE_STYLE} title={title} data-layout-studio-title>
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
          {/* One line, cut where the bar ends: the title has the whole of a line that is cut. */}
          <span title={notice?.text} style={notice?.tone === 'refused' ? STUDIO_REFUSED_STYLE : undefined}>
            {notice?.text ?? ''}
          </span>
        </Text>
      </div>
      <div className="flex shrink-0 items-center gap-2" data-layout-studio-save={saveState}>
        <Text as="span" variant="bodySm" className="text-[var(--ui-text-muted)]">
          {opening ? '' : saveState === 'local' && start === 'blank' ? LAYOUT_STUDIO_WORDS.layouts.blankNotStored : words.save[saveState]}
        </Text>
        {canSaveAgain ? (
          <Button variant="ghost" onClick={() => void saves.retry()}>
            {words.saveAgain}
          </Button>
        ) : null}
      </div>
      {assistantOpen !== undefined ? (
        // The design system's icon button, by its class: the panel gives the focus back to this one.
        <button
          ref={assistantButtonRef}
          type="button"
          className="ui-icon-button ui-focus-ring"
          aria-label={LAYOUT_STUDIO_WORDS.assistant.open}
          title={LAYOUT_STUDIO_WORDS.assistant.open}
          aria-pressed={assistantOpen}
          style={assistantOpen ? STUDIO_PRESSED_STYLE : undefined}
          onClick={onToggleAssistant}
          data-layout-studio-action="assistant"
        >
          <Sparkles className="h-4 w-4" aria-hidden />
        </button>
      ) : null}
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
