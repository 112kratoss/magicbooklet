'use client';

import { Button, Surface, Text } from '@/components/DesignSystem';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions } from '@/lib/use-layout-studio';

import { STUDIO_ACTIONS_STACK_STYLE, STUDIO_AGENT_EXPORT_STYLE, STUDIO_PROGRESS_STYLE } from './layout-studio-styles';

const words = LAYOUT_STUDIO_WORDS.agentExport;

/**
 * Over the 3D view while this studio makes a clip an agent asked for: whose request it is, how far
 * it has got, and Stop. Nothing is shown while the request is only being claimed, since another
 * studio may have it (`agentExport` is null until it is this one's); how it ended is the bar's to say.
 */
export default function LayoutAgentExportNotice() {
  const { agentExport } = useLayoutStudioActions();
  const state = useLayoutStudio((studio) => studio.agentExport);
  if (!state) return null;
  const drawing = state.phase === 'drawing';

  return (
    <div style={STUDIO_AGENT_EXPORT_STYLE} data-layout-studio-agent-export={state.phase}>
      <Surface variant="panel" padding="sm" className="rounded-3xl">
        <div style={STUDIO_ACTIONS_STACK_STYLE}>
          {/* Said once: the count under it changes many times a second and is not. */}
          <div role="status">
            <Text variant="label" as="p">
              {(state.filmId ? words.filmTitle : words.title)(state.askedBy ?? words.anAgent, state.shotName)}
            </Text>
          </div>
          {drawing ? (
            <progress
              value={state.done}
              max={Math.max(1, state.total)}
              aria-label={LAYOUT_STUDIO_WORDS.deliver.exportTitle}
              style={STUDIO_PROGRESS_STYLE}
            />
          ) : null}
          <Text variant="bodySm" className="tabular-nums">
            {!drawing
              ? state.phase === 'waiting' ? words.waiting : words.storing
              : state.total > 0
                ? LAYOUT_STUDIO_WORDS.deliver.progress(state.done, state.total)
                : LAYOUT_STUDIO_WORDS.deliver.checking}
          </Text>
          <Button variant="secondary" onClick={() => agentExport?.stop()}>
            {words.stop}
          </Button>
        </div>
      </Surface>
    </div>
  );
}
