import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { markAgentConnected } from '@/lib/agent-connected-mark';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_FOLLOW_MS } from '@/lib/layout-studio-agent-follower';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';

// The page's own wiring of the follower: who is asked about, what the creator is told, and what a
// new document must not take out of their hand. The view is the store's to reach (no WebGL here).

vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The layout routes, with one layout an agent can change. */
function server() {
  const layout = { id: 'layout-7', title: 'Rooftop chase', docVersion: 4, doc: buildSampleLayout() as LayoutDoc, changedBy: 'user' };
  const asked: string[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    asked.push(String(url));
    if (!String(url).includes('view=version')) return json(200, { layout });
    return json(200, { layout: { id: layout.id, docVersion: layout.docVersion, changedBy: layout.changedBy }, ...(String(url).includes('agent=1') ? { agentConnected: true } : {}) });
  });
  return {
    asked: () => asked.filter((url) => url.includes('view=version')),
    agentRenames: (label: string) => {
      const edited = applyLayoutOps(layout.doc, [{ op: 'set_label', entityId: 'kenji', label }]);
      if (!edited.ok) throw new Error(JSON.stringify(edited.errors));
      Object.assign(layout, { doc: edited.doc, docVersion: layout.docVersion + 1, changedBy: 'agent' });
    },
  };
}

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const said = () => document.querySelector('[data-layout-studio-notice]')!.textContent;
const open = async (agentConnected: boolean) => {
  const page = render(<LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} agentConnected={agentConnected} />);
  await pass(0);
  expect(document.querySelector('[data-layout-studio="ready"]')).toBeTruthy();
  return page;
};
const comeBack = async () => {
  document.dispatchEvent(new Event('visibilitychange'));
  await pass(0);
};

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the studio while an agent works on its layout', () => {
  it('asks the server nothing for an account with no agent, however long it is open and however often it is left', async () => {
    const { asked } = server();
    await open(false);
    await pass(10 * 60_000);
    await comeBack();
    await pass(10 * 60_000);
    expect(asked()).toEqual([]);
  });

  it('shows the agent’s change within seconds, says so, and takes it back with Undo', async () => {
    const { agentRenames } = server();
    await open(true);
    expect(screen.queryByText('Named by the agent')).toBeNull();
    agentRenames('Named by the agent');
    await pass(LAYOUT_FOLLOW_MS);
    expect(said()).toBe('Updated by your agent');
    expect(screen.getAllByText('Named by the agent').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-layout-studio-save="saved"]')).toBeTruthy();

    act(() => document.querySelector<HTMLButtonElement>('[data-layout-studio-action="undo"]')!.click());
    expect(screen.queryByText('Named by the agent')).toBeNull();
  });

  it('starts to follow when an agent was allowed from this browser and the tab is come back to', async () => {
    const { asked } = server();
    await open(false);
    await pass(1000);
    markAgentConnected();
    await comeBack();
    expect(asked()).toEqual(['/api/layouts/layout-7?view=version&agent=1']);
  });

  it('waits while the creator holds something down, and takes the change once they let go', async () => {
    const { agentRenames } = server();
    await open(true);
    window.dispatchEvent(new Event('pointerdown'));
    agentRenames('Named by the agent');
    await pass(LAYOUT_FOLLOW_MS * 3);
    expect(said()).toBe('');
    window.dispatchEvent(new Event('pointerup'));
    await pass(LAYOUT_FOLLOW_MS);
    expect(said()).toBe('Updated by your agent');
  });

  it('waits while a number is typed that is not in the layout yet', async () => {
    const { agentRenames } = server();
    await open(true);
    const field = document.createElement('input');
    field.type = 'number';
    field.defaultValue = '4';
    document.body.append(field);
    try {
      field.focus();
      field.value = '12';
      agentRenames('Named by the agent');
      await pass(LAYOUT_FOLLOW_MS * 2);
      expect(said()).toBe('');
      field.value = '4';
      await pass(LAYOUT_FOLLOW_MS);
      expect(said()).toBe('Updated by your agent');
    } finally {
      field.remove();
    }
  });
});
