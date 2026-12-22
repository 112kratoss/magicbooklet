// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { agentConnectedAfter, markAgentConnected } from '@/lib/agent-connected-mark';
import {
  createLayoutAgentFollower,
  LAYOUT_FOLLOW_HIDDEN_FOR_MS,
  LAYOUT_FOLLOW_HIDDEN_MS,
  LAYOUT_FOLLOW_MS,
  LAYOUT_FOLLOW_QUIET_AFTER_MS,
  LAYOUT_FOLLOW_QUIET_MS,
} from '@/lib/layout-studio-agent-follower';
import type { LayoutStudioApi, LayoutVersionAnswer } from '@/lib/layout-studio-api';
import { IDLE_LAYOUT_DELIVER, type LayoutStudioState } from '@/lib/layout-studio-store';

import { sampleStudioStore } from './layout-studio-test-support';

// Every question is a paid request, so most of these are about not asking.

beforeEach(() => void vi.useFakeTimers({ now: Date.UTC(2026, 11, 22) }));
afterEach(() => void vi.useRealTimers());

const same: LayoutVersionAnswer = { ok: true, docVersion: 4, changedBy: 'agent' };

function studio({ connected = true, state = {}, connectedAfter }: {
  connected?: boolean; state?: Partial<LayoutStudioState>; connectedAfter?: (since: number) => boolean;
} = {}) {
  const store = sampleStudioStore({ layoutId: 'layout-1', docVersion: 4, saveState: 'saved', ...state });
  const version = vi.fn<LayoutStudioApi['version']>(async () => same);
  const takeAgentChange = vi.fn(async (): Promise<'taken' | 'asked' | 'later'> => 'taken');
  const offerExport = vi.fn();
  const tab = { visible: true };
  const follower = createLayoutAgentFollower({ store, api: { version }, saves: { takeAgentChange }, connected, connectedAfter, isVisible: () => tab.visible, offerExport });
  const stop = follower.start();
  const show = (visible: boolean) => {
    tab.visible = visible;
    follower.visibilityChanged();
    return vi.advanceTimersByTimeAsync(0);
  };
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  return { store, version, takeAgentChange, offerExport, stop, show, pass };
}

const HOUR = 60 * 60 * 1000;

describe('an account no agent can act for', () => {
  it('asks nothing at all: not over an hour, not when its tab comes and goes', async () => {
    const { version, show, pass } = studio({ connected: false, connectedAfter: () => false });
    await pass(HOUR);
    for (let i = 0; i < 5; i++) {
      await show(false);
      await pass(60_000);
      await show(true);
    }
    await pass(HOUR);
    expect(version).not.toHaveBeenCalled();
  });

  it('starts to ask when an agent was allowed in this browser while the tab was away', async () => {
    const kept = new Map<string, string>();
    const local = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) };
    // One allowed before the studio opened is what the server already answered for.
    markAgentConnected(Date.now() - 1000, local);
    const { version, show, pass } = studio({ connected: false, connectedAfter: (since) => agentConnectedAfter(since, local) });
    await show(false);
    await show(true);
    expect(version).not.toHaveBeenCalled();

    await show(false);
    await pass(5000);
    markAgentConnected(Date.now(), local);
    await show(true);
    expect(version.mock.calls).toEqual([['layout-1', { agent: true }]]);
    await pass(LAYOUT_FOLLOW_MS);
    expect(version).toHaveBeenCalledTimes(2);
  });
});

describe('an account an agent can act for', () => {
  it('asks every three seconds, and every fifteen once two minutes were quiet', async () => {
    const { version, pass } = studio();
    await pass(LAYOUT_FOLLOW_MS - 1);
    expect(version).not.toHaveBeenCalled();
    await pass(1);
    expect(version.mock.calls).toEqual([['layout-1', { agent: false }]]);
    await pass(LAYOUT_FOLLOW_QUIET_AFTER_MS);
    version.mockClear();
    await pass(60_000);
    expect(version).toHaveBeenCalledTimes(60_000 / LAYOUT_FOLLOW_QUIET_MS);
  });

  it('hands on a newer version of an agent’s, and asks quickly again after it', async () => {
    const { version, takeAgentChange, pass } = studio();
    await pass(LAYOUT_FOLLOW_QUIET_AFTER_MS + LAYOUT_FOLLOW_QUIET_MS);
    expect(takeAgentChange).not.toHaveBeenCalled();
    version.mockResolvedValue({ ok: true, docVersion: 7, changedBy: 'agent' });
    await pass(LAYOUT_FOLLOW_QUIET_MS);
    expect(takeAgentChange).toHaveBeenCalledWith(7);
    version.mockClear();
    version.mockResolvedValue(same);
    await pass(LAYOUT_FOLLOW_MS);
    expect(version).toHaveBeenCalledTimes(1);
  });

  it('does not hurry over a version that cannot be taken yet', async () => {
    const { version, takeAgentChange, pass } = studio();
    version.mockResolvedValue({ ok: true, docVersion: 7, changedBy: 'agent' });
    takeAgentChange.mockResolvedValue('later');
    await pass(LAYOUT_FOLLOW_MS + LAYOUT_FOLLOW_QUIET_AFTER_MS + LAYOUT_FOLLOW_QUIET_MS);
    takeAgentChange.mockClear();
    await pass(60_000);
    expect(takeAgentChange).toHaveBeenCalledTimes(60_000 / LAYOUT_FOLLOW_QUIET_MS);
  });

  it('leaves the creator’s own change, made in another tab, to the save that will meet it', async () => {
    const { version, takeAgentChange, pass } = studio();
    version.mockResolvedValue({ ok: true, docVersion: 7, changedBy: 'user' });
    await pass(LAYOUT_FOLLOW_MS);
    expect(version).toHaveBeenCalledTimes(1);
    expect(takeAgentChange).not.toHaveBeenCalled();
  });

  it('asks nothing while its tab is behind, and at once when it comes back, with whether the agent still can', async () => {
    const { version, show, pass } = studio();
    await show(false);
    await pass(HOUR);
    expect(version).not.toHaveBeenCalled();
    await show(true);
    expect(version.mock.calls).toEqual([['layout-1', { agent: true }]]);
    await pass(LAYOUT_FOLLOW_MS);
    expect(version.mock.calls[1]).toEqual(['layout-1', { agent: false }]);
  });

  it('stops for good when the answer says no agent can any more', async () => {
    const { version, show, pass } = studio({ connectedAfter: () => false });
    version.mockResolvedValue({ ...same, agentConnected: false });
    await show(false);
    await show(true);
    expect(version).toHaveBeenCalledTimes(1);
    await pass(HOUR);
    await show(false);
    await show(true);
    expect(version).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a layout that is not stored yet', { layoutId: null, saveState: 'local' }],
    ['a layout still opening', { loadState: 'loading' }],
    ['a newer version that waits for the creator', { saveState: 'conflict' }],
    ['a save on its way', { saveState: 'saving' }],
    ['a clip being drawn', { deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing' } }],
  ] as Array<[string, Partial<LayoutStudioState>]>)('asks nothing during %s, and goes on after it', async (_what, state) => {
    const { store, version, pass } = studio({ state });
    await pass(60_000);
    expect(version).not.toHaveBeenCalled();
    store.setState({ layoutId: 'layout-1', loadState: 'ready', saveState: 'saved', deliver: IDLE_LAYOUT_DELIVER });
    await pass(LAYOUT_FOLLOW_MS);
    expect(version).toHaveBeenCalledTimes(1);
  });

  it('slows down when the server does not answer, and stops with the studio', async () => {
    const { version, stop, pass } = studio();
    version.mockResolvedValue({ ok: false, reason: 'failed' });
    await pass(LAYOUT_FOLLOW_MS);
    version.mockClear();
    await pass(LAYOUT_FOLLOW_QUIET_MS - 1);
    expect(version).not.toHaveBeenCalled();
    await pass(1);
    expect(version).toHaveBeenCalledTimes(1);
    stop();
    await pass(HOUR);
    expect(version).toHaveBeenCalledTimes(1);
  });

  it('has one question on its way at a time', async () => {
    const { version, show, pass } = studio();
    version.mockReturnValue(new Promise(() => {}));
    await pass(LAYOUT_FOLLOW_MS);
    await show(false);
    await show(true);
    await pass(60_000);
    expect(version).toHaveBeenCalledTimes(1);
  });
});

describe('behind another tab', () => {
  it('asks every thirty seconds until ten minutes after the agent’s last change to this layout, and then nothing', async () => {
    const { version, show, pass } = studio();
    version.mockResolvedValue({ ...same, changedAt: Date.now() });
    await pass(LAYOUT_FOLLOW_MS);
    await show(false);
    version.mockClear();
    await pass(LAYOUT_FOLLOW_HIDDEN_MS - 1);
    expect(version).not.toHaveBeenCalled();
    await pass(1);
    expect(version).toHaveBeenCalledTimes(1);
    await pass(HOUR);
    expect(version.mock.calls.length).toBeLessThanOrEqual(LAYOUT_FOLLOW_HIDDEN_FOR_MS / LAYOUT_FOLLOW_HIDDEN_MS);
    expect(version.mock.calls.length).toBeGreaterThanOrEqual(LAYOUT_FOLLOW_HIDDEN_FOR_MS / LAYOUT_FOLLOW_HIDDEN_MS - 1);
  });

  it('goes on for ten minutes more after each change it hears of there, and takes them', async () => {
    const { version, takeAgentChange, show, pass } = studio();
    version.mockResolvedValue({ ...same, changedAt: Date.now() });
    await pass(LAYOUT_FOLLOW_MS);
    await show(false);
    await pass(LAYOUT_FOLLOW_HIDDEN_FOR_MS - 60_000);
    version.mockResolvedValue({ ok: true, docVersion: 5, changedBy: 'agent', changedAt: Date.now() });
    await pass(LAYOUT_FOLLOW_HIDDEN_MS);
    expect(takeAgentChange).toHaveBeenCalledWith(5);
    version.mockClear();
    await pass(LAYOUT_FOLLOW_HIDDEN_FOR_MS - 60_000);
    expect(version.mock.calls.length).toBeGreaterThan(10);
  });

  it.each([
    ['the creator changed last', { ok: true, docVersion: 4, changedBy: 'user', changedAt: Date.UTC(2026, 11, 22) }],
    ['an agent changed more than ten minutes ago', { ok: true, docVersion: 4, changedBy: 'agent', changedAt: Date.UTC(2026, 11, 22) - LAYOUT_FOLLOW_HIDDEN_FOR_MS }],
  ] as Array<[string, LayoutVersionAnswer]>)('asks nothing about a layout %s', async (_what, answer) => {
    const { version, show, pass } = studio();
    version.mockResolvedValue(answer);
    await pass(LAYOUT_FOLLOW_MS);
    expect(version).toHaveBeenCalledTimes(1);
    await show(false);
    await pass(HOUR);
    expect(version).toHaveBeenCalledTimes(1);
  });

  it('is not kept asking by a server clock that runs ahead, or by work on another layout', async () => {
    const ahead = studio();
    ahead.version.mockResolvedValue({ ...same, changedAt: Date.now() + HOUR });
    await ahead.pass(LAYOUT_FOLLOW_MS);
    await ahead.show(false);
    await ahead.pass(HOUR);
    ahead.version.mockClear();
    await ahead.pass(HOUR);
    expect(ahead.version).not.toHaveBeenCalled();

    const other = studio();
    other.version.mockResolvedValue({ ...same, changedAt: Date.now() });
    await other.pass(LAYOUT_FOLLOW_MS);
    other.store.setState({ layoutId: 'layout-2' });
    await other.show(false);
    other.version.mockClear();
    await other.pass(HOUR);
    expect(other.version).not.toHaveBeenCalled();
  });
});

describe('a clip an agent waits for', () => {
  const exportRequest = { id: 'request-1', docVersion: 5, sceneId: 'scene-1', shotId: 'shot-1' };

  it('is offered with every answer that names it, after the change it was asked for is taken', async () => {
    const { version, takeAgentChange, offerExport, pass } = studio();
    const order: string[] = [];
    takeAgentChange.mockImplementation(async () => {
      order.push('taken');
      return 'taken';
    });
    offerExport.mockImplementation(() => void order.push('offered'));
    version.mockResolvedValue({ ok: true, docVersion: 5, changedBy: 'agent', exportRequest });
    await pass(LAYOUT_FOLLOW_MS);
    expect(order).toEqual(['taken', 'offered']);
    expect(offerExport).toHaveBeenCalledWith(exportRequest);
    await pass(LAYOUT_FOLLOW_MS);
    expect(offerExport).toHaveBeenCalledTimes(2);
  });

  it('is heard of behind another tab too, and not after the studio is left or another layout opened', async () => {
    const { store, version, offerExport, show, pass, stop } = studio();
    version.mockResolvedValue({ ...same, changedAt: Date.now() });
    await pass(LAYOUT_FOLLOW_MS);
    await show(false);
    version.mockResolvedValue({ ...same, exportRequest });
    await pass(LAYOUT_FOLLOW_HIDDEN_MS);
    expect(offerExport).toHaveBeenCalledTimes(1);

    version.mockImplementationOnce(async () => {
      store.setState({ layoutId: 'layout-2' });
      return { ...same, exportRequest };
    });
    await pass(LAYOUT_FOLLOW_HIDDEN_MS);
    store.setState({ layoutId: 'layout-1' });
    version.mockImplementationOnce(async () => {
      stop();
      return { ...same, exportRequest };
    });
    await show(true);
    expect(offerExport).toHaveBeenCalledTimes(1);
  });
});
