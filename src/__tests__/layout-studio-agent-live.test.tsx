import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { AGENT_CONNECTED_KEY, markAgentConnected } from '@/lib/agent-connected-mark';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_FOLLOW_MS } from '@/lib/layout-studio-agent-follower';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';

// The page's own wiring of the follower: who is asked about, what the creator is told, and what a
// new document must not take out of their hand. The view is the store's to reach (no WebGL here).

// It hands the export its frames, as the real one does, or no clip could be drawn here at all.
vi.mock('@/app/create-layout/LayoutViewport', async () => {
  const { useEffect } = await import('react');
  const { useLayoutStudioActions } = await import('@/lib/use-layout-studio');
  return {
    default: function View({ overlay }: { overlay?: ReactNode }) {
      const { deliver } = useLayoutStudioActions();
      useEffect(() => {
        deliver.attachFrames({ canvas: document.createElement('canvas'), draw: () => {}, showShot: () => true });
        return () => deliver.attachFrames(null);
      }, [deliver]);
      return overlay;
    },
  };
});
// An encoder that never comes to its last frame.
vi.mock('@/lib/layout-export', () => ({ canExportLayoutClip: async () => true, exportLayoutClip: () => new Promise(() => {}) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** The layout routes, with one layout an agent can change. */
function server() {
  const layout = { id: 'layout-7', title: 'Rooftop chase', docVersion: 4, doc: buildSampleLayout() as LayoutDoc, changedBy: 'user' };
  const asked: string[] = [];
  const clip = {
    /** The request an agent's clip waits in, told until a studio takes it. */
    request: null as { id: string; docVersion: number; sceneId: string; shotId: string } | null,
    said: [] as Array<Record<string, unknown>>,
    /** Set, the claim is answered when it settles. */
    claiming: null as Promise<void> | null,
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    asked.push(String(url));
    if (String(url).includes('/export-requests/')) {
      const said = JSON.parse(String(init?.body)) as Record<string, unknown>;
      clip.said.push(said);
      const taken = clip.request;
      clip.request = null;
      if (said.action !== 'claim') return json(200, { finished: true });
      await clip.claiming;
      return json(200, { request: taken, askedBy: 'Claude' });
    }
    if (!String(url).includes('view=version')) return json(200, { layout });
    return json(200, { layout: { id: layout.id, docVersion: layout.docVersion, changedBy: layout.changedBy }, ...(clip.request ? { exportRequest: clip.request } : {}), ...(String(url).includes('agent=1') ? { agentConnected: true } : {}) });
  });
  return {
    clip,
    asksForClip: (shotId = layout.doc.scenes[0]!.shots[0]!.id) => {
      clip.request = { id: 'request-1', docVersion: layout.docVersion, sceneId: layout.doc.scenes[0]!.id, shotId };
    },
    /** A second shot, to ask for one that is not open. */
    addShot: () => {
      const staged = applyLayoutOps(layout.doc, [{ op: 'create_shot', sceneId: layout.doc.scenes[0]!.id, shotId: 'shot-2', name: '1B', durationS: 6 }]);
      if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
      layout.doc = staged.doc;
    },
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

  it('hears of an agent allowed in a window beside it, with no return to its tab', async () => {
    const { asked } = server();
    await open(false);
    await pass(1000);
    markAgentConnected();
    window.dispatchEvent(new StorageEvent('storage', { key: 'something-else' }));
    await pass(0);
    expect(asked()).toEqual([]);
    window.dispatchEvent(new StorageEvent('storage', { key: AGENT_CONNECTED_KEY }));
    await pass(0);
    expect(asked()).toEqual(['/api/layouts/layout-7?view=version&agent=1']);
  });

  // The studio's own fields: each writes to the layout when it is left, so until then what is typed
  // is nowhere but in the field, which a new document can draw afresh.
  it.each([
    ['name', 'Half a na'],
    ['x', '12'],
  ])('waits while the %s field holds something typed that is not in the layout yet', async (name, typed) => {
    const { agentRenames } = server();
    await open(true);
    act(() => screen.getAllByRole('button', { name: 'KENJI' })[0]!.click());
    const field = document.querySelector<HTMLInputElement>(`[data-layout-studio-field="${name}"]`)!;
    const given = field.value;
    act(() => {
      field.focus();
      field.value = typed;
    });
    agentRenames('Named by the agent');
    await pass(LAYOUT_FOLLOW_MS * 2);
    expect(said()).toBe('');
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe(typed);
    field.value = given;
    await pass(LAYOUT_FOLLOW_MS);
    expect(said()).toBe('Updated by your agent');
  });

  it('does not wait for words left in the library’s search, which are no part of the layout', async () => {
    const { agentRenames } = server();
    await open(true);
    const search = document.querySelector<HTMLInputElement>('[data-layout-studio-field="library-search"]')!;
    act(() => search.focus());
    fireEvent.change(search, { target: { value: 'sofa' } });
    agentRenames('Named by the agent');
    await pass(LAYOUT_FOLLOW_MS);
    expect(said()).toBe('Updated by your agent');
  });

  it('asks nothing on a screen too small to show the studio, and goes on when it is wide enough', async () => {
    const screens = { roomy: false, changed: () => {} };
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return screens.roomy;
      },
      addEventListener: (_: string, run: () => void) => {
        const before = screens.changed;
        screens.changed = () => {
          before();
          run();
        };
      },
      removeEventListener: () => {},
    }));
    try {
      const { asked } = server();
      render(<LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} agentConnected />);
      await pass(60_000);
      expect(asked()).toEqual([]);
      screens.roomy = true;
      act(() => screens.changed());
      await pass(LAYOUT_FOLLOW_MS);
      expect(asked().length).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('what the creator has in hand when an agent asks for a clip', () => {
  const notice = () => document.querySelector('[data-layout-studio-agent-export]')?.getAttribute('data-layout-studio-agent-export') ?? null;
  const nameField = () => document.querySelector<HTMLInputElement>('[data-layout-studio-field="name"]')!;
  const select = () => act(() => screen.getAllByRole('button', { name: 'KENJI' })[0]!.click());

  it('is not interrupted: the request is left alone while they hold something down or are in a field', async () => {
    const { clip, asksForClip } = server();
    await open(true);
    select();
    window.dispatchEvent(new Event('pointerdown'));
    asksForClip();
    await pass(LAYOUT_FOLLOW_MS * 2);
    expect(clip.said).toEqual([]);
    window.dispatchEvent(new Event('pointerup'));
    act(() => nameField().focus());
    await pass(LAYOUT_FOLLOW_MS * 2);
    expect(clip.said).toEqual([]);
    act(() => nameField().blur());
    await pass(LAYOUT_FOLLOW_MS);
    expect(clip.said).toMatchObject([{ action: 'claim' }]);
    await pass(300);
    expect(notice()).toBe('drawing');
  });

  it('is kept where it was begun while the request was claimed: a name typed then is theirs, and the clip waits', async () => {
    const { clip, asksForClip, addShot } = server();
    addShot();
    let answered!: () => void;
    clip.claiming = new Promise((resolve) => (answered = resolve));
    await open(true);
    select();
    asksForClip('shot-2');
    await pass(LAYOUT_FOLLOW_MS);
    expect(clip.said).toMatchObject([{ action: 'claim' }]);
    expect(notice()).toBeNull();
    const field = nameField();
    act(() => {
      field.focus();
      field.value = 'MI';
    });
    answered();
    await pass(1000);
    expect(notice()).toBe('waiting');
    expect([field.isConnected, document.activeElement === field, field.value, field.readOnly]).toEqual([true, true, 'MI', false]);
    field.value = 'MINE';
    act(() => field.blur());
    await pass(300);
    // Their name is the layout's, and a clip of the layout before it is not made.
    expect(screen.getAllByRole('button', { name: 'MINE' }).length).toBeGreaterThan(0);
    expect(clip.said.at(-1)).toMatchObject({ action: 'finish', failure: 'layout_changed' });
    expect(notice()).toBeNull();
  });

  it('cannot be typed only to be lost while the frames are drawn: the fields wait, in place', async () => {
    const { asksForClip, addShot } = server();
    addShot();
    await open(true);
    select();
    const field = nameField();
    const x = document.querySelector<HTMLInputElement>('[data-layout-studio-field="x"]')!;
    asksForClip('shot-2');
    await pass(LAYOUT_FOLLOW_MS + 300);
    expect(notice()).toBe('drawing');
    // Another shot is drawn, and the inspector is still on what they selected.
    expect(field.isConnected).toBe(true);
    expect([field.readOnly, x.readOnly]).toEqual([true, true]);
  });
});
