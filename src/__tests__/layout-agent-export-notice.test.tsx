import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import LayoutAgentExportNotice from '@/app/create-layout/LayoutAgentExportNotice';
import type { LayoutAgentExportState } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { sampleStudioStore } from './layout-studio-test-support';

const of = { askedBy: 'Claude', sceneId: 'scene-1', shotId: 'shot-1', shotName: '1A', total: 168 } as const;

function show(agentExport: LayoutAgentExportState | null) {
  const store = sampleStudioStore({ agentExport });
  const stop = vi.fn();
  const { container } = render(
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ agentExport: { stop } } as never}>
        <LayoutAgentExportNotice />
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>,
  );
  return { store, stop, container };
}

describe('the notice of a clip being made for an agent', () => {
  it('says whose request it is and how far it has got, and stops it', () => {
    const { store, stop } = show({ ...of, phase: 'drawing', done: 84 });
    expect(screen.getByRole('status').textContent).toBe('Claude asked for a clip of shot 1A');
    expect(screen.getByText('84 of 168 frames')).toBeTruthy();
    // The count changes many times a second: a screen reader is not told each.
    expect(screen.getByRole('status').contains(screen.getByText('84 of 168 frames'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stop).toHaveBeenCalledTimes(1);

    act(() => store.setState({ agentExport: { ...of, phase: 'storing', askedBy: null, done: 168 } }));
    expect(screen.getByRole('status').textContent).toBe('Your agent asked for a clip of shot 1A');
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
  });

  it('says that it waits for the creator, who can stop it then too', () => {
    const { stop } = show({ ...of, phase: 'waiting', done: 0, total: 0 });
    expect(screen.getByText(LAYOUT_STUDIO_WORDS.agentExport.waiting)).toBeTruthy();
    expect(screen.queryByRole('progressbar')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('shows nothing with no request of this studio’s', () => {
    expect(show(null).container.textContent).toBe('');
  });

  it('has lines that fit the bar', () => {
    const { made, stopped, failed, wait, anAgent } = LAYOUT_STUDIO_WORDS.agentExport;
    for (const who of [anAgent, 'Claude Desktop', 'ChatGPT']) {
      for (const line of [made(who), stopped(who), failed(who), wait]) expect(line.length, line).toBeLessThanOrEqual(50);
    }
  });
});
