// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { LayoutExportOutcome } from '@/lib/layout-export';
import { applyLayoutOps } from '@/lib/layout-ops';
import { createLayoutAgentExport } from '@/lib/layout-studio-agent-export';
import type { LayoutExportAnswer, LayoutExportClaimAnswer, LayoutExportReport, LayoutStudioApi } from '@/lib/layout-studio-api';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutDeliver } from '@/lib/layout-studio-deliver';
import { createViewportHost, layoutExportIsDrawing, type LayoutStudioState } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import type { LayoutCleanFrameSource, ViewportHostState } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

// A clip an agent asked for, from the offer to its end, over the real store, controller and
// deliver: only the encoder, the upload and the server are stood in for.

const made = (): LayoutExportOutcome => ({
  ok: true,
  clip: new Blob(['clip-bytes'], { type: 'video/mp4' }),
  firstFrame: new Blob(['first'], { type: 'image/png' }),
  lastFrame: new Blob(['last'], { type: 'image/png' }),
  frames: 168,
  ms: 900,
});

function studio(more: Partial<LayoutStudioState> = {}, busy = { now: false }) {
  const store = sampleStudioStore({ layoutId: 'layout-1', docVersion: 4, saveState: 'saved', ...more });
  // A second shot, so that the one asked for need not be the one that is open.
  const staged = applyLayoutOps(store.getState().doc!, [{ op: 'create_shot', sceneId: 'scene-1', shotId: 'shot-2', name: '1B', durationS: 6 }]);
  if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
  store.setState({ doc: staged.doc });
  const controller = createLayoutStudioController(store);
  let release: ((outcome: LayoutExportOutcome) => void) | null = null;
  // What the 3D view is told, which is what the frames are drawn from.
  const view = createViewportHost(store);
  const drawn: ViewportHostState[] = [];
  const exportLayoutClip = vi.fn((_source: LayoutCleanFrameSource, plan: { durationS: number }, options: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal }) => {
    drawn.push(view.getState());
    options.onProgress?.(84, 168);
    return new Promise<LayoutExportOutcome>((resolve) => {
      release = resolve;
      options.signal?.addEventListener('abort', () => resolve({ ok: false, reason: 'cancelled', message: '' }));
    });
  });
  const recordExport = vi.fn<(id: string, report: LayoutExportReport) => Promise<LayoutExportAnswer>>(async () => ({ ok: true, exportId: 'export-1' }));
  const upload = vi.fn(async (file: File) => `uploads/user-1/${file.name}`);
  const pause = vi.fn(async () => {});
  const deliver = createLayoutDeliver({
    store,
    api: { recordExport, findExport: vi.fn() },
    saves: { ensureSaved: vi.fn() },
    loadExporter: async () => ({ exportLayoutClip, canExportLayoutClip: vi.fn() }) as unknown as typeof import('@/lib/layout-export'),
    upload,
    pause,
  });
  const frames: LayoutCleanFrameSource = { canvas: {} as HTMLCanvasElement, draw: vi.fn(), showShot: vi.fn(() => true) };
  deliver.attachFrames(frames);
  const claimExportRequest = vi.fn<LayoutStudioApi['claimExportRequest']>(async () => ({ ok: true, askedBy: 'Claude' }));
  const finishExportRequest = vi.fn<LayoutStudioApi['finishExportRequest']>(async () => 'finished');
  const say = vi.fn();
  const timers: Array<{ run: () => void; ms: number; cleared: boolean }> = [];
  const agentExport = createLayoutAgentExport({
    store,
    api: { claimExportRequest, finishExportRequest },
    deliver,
    isBusy: () => busy.now,
    say,
    makeToken: () => 'token-1',
    pause,
    setTimer: (run, ms) => timers[timers.push({ run, ms, cleared: false }) - 1],
    clearTimer: (timer) => void ((timer as { cleared: boolean }).cleared = true),
  });
  const request = (over = {}) => ({ id: 'request-1', docVersion: 4, sceneId: 'scene-1', shotId: 'shot-1', ...over });
  const drawing = () => vi.waitFor(() => expect(release).not.toBeNull());
  return {
    store, controller, deliver, agentExport, exportLayoutClip, recordExport, upload, pause, claimExportRequest, finishExportRequest, say, timers, drawn, request, drawing, busy,
    finishDrawing: (outcome = made()) => release!(outcome),
  };
}

describe('a clip an agent asked for', () => {
  it('is claimed, drawn, stored as an export of the version asked for, and handed over', async () => {
    const h = studio();
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    expect(h.store.getState().agentExport).toEqual({ phase: 'drawing', askedBy: 'Claude', sceneId: 'scene-1', shotId: 'shot-1', shotName: h.store.getState().doc!.scenes[0]!.shots[0]!.name, done: 84, total: 168 });
    h.finishDrawing();
    await done;
    expect(h.claimExportRequest).toHaveBeenCalledWith('layout-1', 'request-1', 'token-1');
    expect(h.upload.mock.calls.map(([file]) => file.type)).toEqual(['video/mp4', 'image/png', 'image/png']);
    expect(h.recordExport).toHaveBeenCalledWith('layout-1', expect.objectContaining({ docVersion: 4, sceneId: 'scene-1', shotId: 'shot-1', frameCount: 168, clipBytes: 10 }));
    expect(h.finishExportRequest.mock.calls).toEqual([['layout-1', 'request-1', 'token-1', { exportId: 'export-1' }]]);
    expect(h.say).toHaveBeenCalledWith('made', 'Claude');
    expect(h.store.getState().agentExport).toBeNull();
    // It is not Deliver's clip: what the creator made there, or did not, is as it was.
    expect(h.store.getState().deliver).toMatchObject({ phase: 'idle', clip: null, exportId: null });
  });

  it('draws a shot that is not open before the view alone: what the creator has open, selected and playing is not touched', async () => {
    const selection = { kind: 'entity', entityId: 'kenji' } as const;
    const h = studio({ mode: 'shoot', selection, time: 2, playing: true });
    const theirs = { mode: 'shoot', sceneId: 'scene-1', shotId: 'shot-1', selection, time: 2, playing: true };
    const done = h.agentExport.offer(h.request({ shotId: 'shot-2' }));
    await h.drawing();
    expect(h.drawn).toMatchObject([{ sceneId: 'scene-1', shotId: 'shot-2', selection: null, time: 0, playing: false, readOnly: true }]);
    expect(h.store.getState()).toMatchObject({ ...theirs, readOnly: false });
    expect(h.exportLayoutClip.mock.calls[0]![1].durationS).toBe(6);
    // Selecting something else, or opening another shot, is theirs to do and ends nothing.
    h.store.setState({ selection: { kind: 'camera' }, shotId: 'shot-2' });
    h.finishDrawing();
    await done;
    expect(h.store.getState()).toMatchObject({ ...theirs, selection: { kind: 'camera' }, shotId: 'shot-2' });
    expect(h.recordExport.mock.calls[0]![1]).toMatchObject({ shotId: 'shot-2', durationS: 6 });
    expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ exportId: 'export-1' });
  });

  it('draws a film asked for by its id: the view on its first shot, the clip as long as its cuts', async () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn() }) }) });
    try {
      const h = studio();
      expect(h.controller.commit('Film', [{ op: 'set_film', filmId: 'film-1', name: 'Whiteout', cuts: [{ shotId: 'shot-2', toS: 2 }, { shotId: 'shot-1', toS: 1 }] }])).toBe(true);
      h.store.setState({ docVersion: 4, saveState: 'saved' });
      const done = h.agentExport.offer(h.request({ shotId: 'film-1' }));
      await h.drawing();
      expect(h.store.getState().agentExport).toMatchObject({ shotId: 'shot-2', filmId: 'film-1', shotName: 'Whiteout' });
      expect(h.drawn).toMatchObject([{ sceneId: 'scene-1', shotId: 'shot-2', readOnly: true }]);
      expect(h.exportLayoutClip.mock.calls[0]![1]).toMatchObject({ frameCount: 72, durationS: 3 });
      h.finishDrawing();
      await done;
      expect(h.recordExport.mock.calls[0]![1]).toMatchObject({ sceneId: 'scene-1', shotId: 'film-1', durationS: 3 });
      expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ exportId: 'export-1' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('holds the layout while it is drawn, and at no other time', async () => {
    const h = studio();
    let answer!: (value: LayoutExportClaimAnswer) => void;
    h.claimExportRequest.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    let sent!: (path: string) => void;
    h.upload.mockReturnValueOnce(new Promise((resolve) => (sent = resolve)));
    const rename = () => h.controller.commit('Named', [{ op: 'update_shot', shotId: 'shot-1', name: '9Z' }]);
    const done = h.agentExport.offer(h.request());
    expect(layoutExportIsDrawing(h.store.getState())).toBe(false);
    expect(h.store.getState().agentExport).toBeNull();
    answer({ ok: true, askedBy: null });
    await h.drawing();
    expect(rename()).toBe(false);
    expect(h.store.getState().notice?.text).toBe(LAYOUT_STUDIO_WORDS.agentExport.wait);
    h.finishDrawing();
    await vi.waitFor(() => expect(h.store.getState().agentExport?.phase).toBe('storing'));
    expect(rename()).toBe(true);
    sent('uploads/user-1/clip.mp4');
    await done;
    // Drawn before the edit, so it is recorded as the version it was drawn from.
    expect(h.recordExport.mock.calls[0]![1].docVersion).toBe(4);
    expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ exportId: 'export-1' });
  });

  describe('with something begun while it was being claimed', () => {
    /** A claim that is answered once the creator has begun, and a clock that moves when told to. */
    const begun = async (begin: (h: ReturnType<typeof studio>) => void) => {
      const h = studio();
      let answer!: (value: LayoutExportClaimAnswer) => void;
      h.claimExportRequest.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      const looks: Array<() => void> = [];
      h.pause.mockImplementation(() => new Promise<void>((resolve) => void looks.push(resolve)));
      const done = h.agentExport.offer(h.request());
      begin(h);
      answer({ ok: true, askedBy: 'Claude' });
      const look = async () => {
        await vi.waitFor(() => expect(looks.length).toBeGreaterThan(0));
        looks.shift()!();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      return { ...h, done, look };
    };

    it('waits for it to be over, with the layout not held and its lease kept, and then draws', async () => {
      const h = await begun(({ busy }) => (busy.now = true));
      await vi.waitFor(() => expect(h.store.getState().agentExport).toMatchObject({ phase: 'waiting', askedBy: 'Claude' }));
      expect(layoutExportIsDrawing(h.store.getState())).toBe(false);
      expect(h.timers).toMatchObject([{ ms: 45_000, cleared: false }]);
      await h.look();
      expect(h.exportLayoutClip).not.toHaveBeenCalled();
      h.busy.now = false;
      await h.look();
      await h.drawing();
      expect(h.store.getState().agentExport?.phase).toBe('drawing');
      h.finishDrawing();
      await h.done;
      expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ exportId: 'export-1' });
    });

    it('waits for a message the creator sent to the assistant after it was claimed, and is drawn once its answer is in', async () => {
      const h = await begun((studioOf) => studioOf.store.setState({ assistantBusy: true }));
      await vi.waitFor(() => expect(h.store.getState().agentExport).toMatchObject({ phase: 'waiting' }));
      await h.look();
      expect(h.exportLayoutClip).not.toHaveBeenCalled();
      h.store.setState({ assistantBusy: false });
      await h.look();
      await h.drawing();
      expect(h.store.getState().agentExport?.phase).toBe('drawing');
      h.finishDrawing();
      await h.done;
    });

    it('waits for the creator’s own export too', async () => {
      const own = (h: ReturnType<typeof studio>, phase: 'drawing' | 'ready') => h.store.setState({ deliver: { ...h.store.getState().deliver, phase } });
      const h = await begun((studioOf) => own(studioOf, 'drawing'));
      await h.look();
      expect(h.exportLayoutClip).not.toHaveBeenCalled();
      own(h, 'ready');
      await h.look();
      await h.drawing();
      h.finishDrawing();
      await h.done;
    });

    it('is not made of a layout they changed: the change stays, and the agent is told why', async () => {
      const h = await begun(({ controller }) => controller.setLabel('kenji', 'MINE'));
      await h.done;
      expect(h.exportLayoutClip).not.toHaveBeenCalled();
      expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'layout_changed' });
      expect(JSON.stringify(h.store.getState().doc)).toContain('MINE');
      expect(h.say).toHaveBeenCalledWith('failed', 'Claude');
    });

    it('can be stopped while it waits, and ends when the studio is left', async () => {
      const stopped = await begun(({ busy }) => (busy.now = true));
      await vi.waitFor(() => expect(stopped.store.getState().agentExport?.phase).toBe('waiting'));
      stopped.agentExport.stop();
      expect(stopped.store.getState().agentExport).toBeNull();
      await stopped.look();
      await stopped.done;
      expect(stopped.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'stopped' });
      const left = await begun(({ busy }) => (busy.now = true));
      left.deliver.attachFrames(null);
      await left.look();
      await left.done;
      expect(left.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'editor_gone' });
    });

    it('is given up after ten minutes of it, with a reason of its own', async () => {
      const h = studio();
      h.claimExportRequest.mockImplementationOnce(async () => {
        h.busy.now = true;
        return { ok: true, askedBy: 'Claude' };
      });
      await h.agentExport.offer(h.request());
      expect(h.pause.mock.calls).toHaveLength(600_000 / 250);
      expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'editor_busy' });
    });
  });

  it.each([
    ['holds another version', { docVersion: 5 }],
    ['has unsaved work', { saveState: 'unsaved' }],
    ['has a newer version waiting', { saveState: 'conflict' }],
    ['is not stored', { layoutId: null, saveState: 'local' }],
    ['is read only', { readOnly: true }],
  ] as Array<[string, Partial<LayoutStudioState>]>)('is left alone by a studio that %s', async (_what, state) => {
    const h = studio(state);
    await h.agentExport.offer(h.request());
    expect(h.claimExportRequest).not.toHaveBeenCalled();
  });

  it('waits while the creator is in the middle of something, or exports a clip of their own', async () => {
    const h = studio({}, { now: true });
    await h.agentExport.offer(h.request());
    h.busy.now = false;
    h.store.setState({ deliver: { ...h.store.getState().deliver, phase: 'drawing' } });
    await h.agentExport.offer(h.request());
    h.store.setState({ deliver: { ...h.store.getState().deliver, phase: 'idle' } });
    h.deliver.attachFrames(null);
    await h.agentExport.offer(h.request());
    expect(h.claimExportRequest).not.toHaveBeenCalled();
  });

  // Each waits for the other: the assistant's answer is a change to the version a clip would be of.
  it('does not begin while the assistant is answering a message, and is drawn once the answer is in', async () => {
    const h = studio({ assistantBusy: true });
    await h.agentExport.offer(h.request());
    expect(h.claimExportRequest).not.toHaveBeenCalled();
    expect(h.store.getState().agentExport).toBeNull();
    h.store.setState({ assistantBusy: false });
    void h.agentExport.offer(h.request());
    await h.drawing();
    expect(h.store.getState().agentExport).toMatchObject({ phase: 'drawing' });
    h.finishDrawing();
  });

  it('is not made here when another studio has it or it is over, and nothing is said', async () => {
    const h = studio();
    h.claimExportRequest.mockResolvedValueOnce({ ok: false, reason: 'taken' }).mockResolvedValueOnce({ ok: false, reason: 'over' });
    await h.agentExport.offer(h.request());
    expect(h.store.getState().agentExport).toBeNull();
    // Taken by another studio, it may come free again; over, it is not asked about again.
    await h.agentExport.offer(h.request());
    await h.agentExport.offer(h.request());
    expect(h.claimExportRequest).toHaveBeenCalledTimes(2);
    expect(h.say).not.toHaveBeenCalled();
    expect(h.exportLayoutClip).not.toHaveBeenCalled();
  });

  it('asks again itself where the claim got no answer, since the server may have taken it', async () => {
    const h = studio();
    h.claimExportRequest.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    expect(h.pause.mock.calls).toEqual([[15_000]]);
    expect(h.claimExportRequest.mock.calls).toEqual([['layout-1', 'request-1', 'token-1'], ['layout-1', 'request-1', 'token-1']]);
    h.finishDrawing();
    await done;

    const never = studio();
    never.claimExportRequest.mockResolvedValue({ ok: false, reason: 'failed' });
    await never.agentExport.offer(never.request());
    expect(never.claimExportRequest).toHaveBeenCalledTimes(5);
    expect(never.finishExportRequest).not.toHaveBeenCalled();
    const moved = studio();
    moved.claimExportRequest.mockResolvedValue({ ok: false, reason: 'failed' });
    moved.pause.mockImplementationOnce(async () => moved.store.setState({ docVersion: 5 }));
    await moved.agentExport.offer(moved.request());
    expect(moved.claimExportRequest).toHaveBeenCalledTimes(1);
  });

  it('is one at a time, and each only once', async () => {
    const h = studio();
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    await h.agentExport.offer(h.request({ id: 'request-2' }));
    h.finishDrawing();
    await done;
    await h.agentExport.offer(h.request());
    expect(h.claimExportRequest).toHaveBeenCalledTimes(1);
  });

  it('says it is still at it for as long as it works, and no longer', async () => {
    const h = studio();
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    expect(h.timers).toMatchObject([{ ms: 45_000, cleared: false }]);
    h.timers[0]!.run();
    expect(h.claimExportRequest.mock.calls).toEqual([['layout-1', 'request-1', 'token-1'], ['layout-1', 'request-1', 'token-1']]);
    h.finishDrawing();
    await done;
    expect(h.timers[0]!.cleared).toBe(true);
  });
});

describe('a clip for an agent that is not made', () => {
  it('is stopped by the person while it is drawn: nothing is sent, and the agent is told', async () => {
    const h = studio({ time: 1 });
    const done = h.agentExport.offer(h.request({ shotId: 'shot-2' }));
    await h.drawing();
    h.agentExport.stop();
    await done;
    expect(h.upload).not.toHaveBeenCalled();
    expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'stopped' });
    expect(h.say).toHaveBeenCalledWith('stopped', 'Claude');
    expect(h.store.getState()).toMatchObject({ agentExport: null, shotId: 'shot-1', time: 1 });
  });

  it('is stopped while it is sent, without waiting for the upload', async () => {
    const h = studio();
    h.upload.mockReturnValue(new Promise(() => {}));
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    h.finishDrawing();
    await vi.waitFor(() => expect(h.upload).toHaveBeenCalled());
    h.agentExport.stop();
    expect(h.store.getState().agentExport).toBeNull();
    await done;
    expect(h.recordExport).not.toHaveBeenCalled();
    expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'stopped' });
  });

  it('says why: a browser with no encoder, a drawing that failed, a studio that was left', async () => {
    const why = async (end: (h: ReturnType<typeof studio>) => void) => {
      const h = studio();
      const done = h.agentExport.offer(h.request());
      await h.drawing();
      end(h);
      await done;
      expect(h.say).toHaveBeenCalledWith('failed', 'Claude');
      expect(h.store.getState().agentExport).toBeNull();
      return h.finishExportRequest.mock.calls[0]![3];
    };
    expect(await why((h) => h.finishDrawing({ ok: false, reason: 'unsupported', message: '' }))).toEqual({ failure: 'unsupported' });
    expect(await why((h) => h.finishDrawing({ ok: false, reason: 'failed', message: '' }))).toEqual({ failure: 'export_failed' });
    expect(await why((h) => h.deliver.attachFrames(null))).toEqual({ failure: 'editor_gone' });
    // A layout replaced whole under it is not a studio that went away.
    expect(await why((h) => h.store.setState({ doc: structuredClone(h.store.getState().doc!) }))).toEqual({ failure: 'export_failed' });
  });

  it('is sent again where a send failed, each file once, and given up after three tries', async () => {
    const h = studio();
    h.recordExport.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '' });
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    h.finishDrawing();
    await done;
    expect(h.upload).toHaveBeenCalledTimes(3);
    expect(h.recordExport).toHaveBeenCalledTimes(2);
    expect(h.say).toHaveBeenCalledWith('made', 'Claude');

    const never = studio();
    never.upload.mockRejectedValue(new Error('offline'));
    const over = never.agentExport.offer(never.request());
    await never.drawing();
    never.finishDrawing();
    await over;
    expect(never.upload).toHaveBeenCalledTimes(3);
    expect(never.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'store_failed' });
  });

  it('is not sent again when the server turned the record down', async () => {
    const h = studio();
    h.recordExport.mockResolvedValue({ ok: false, reason: 'refused', message: '' });
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    h.finishDrawing();
    await done;
    expect(h.recordExport).toHaveBeenCalledTimes(1);
    expect(h.finishExportRequest.mock.calls[0]![3]).toEqual({ failure: 'store_failed' });
  });

  it('says a clip was made only once the agent can have it', async () => {
    const h = studio();
    h.finishExportRequest.mockResolvedValueOnce('failed').mockResolvedValueOnce('finished');
    const done = h.agentExport.offer(h.request());
    await h.drawing();
    h.finishDrawing();
    await done;
    expect(h.finishExportRequest).toHaveBeenCalledTimes(2);
    expect(h.say).toHaveBeenCalledWith('made', 'Claude');

    const late = studio();
    late.finishExportRequest.mockResolvedValue('over');
    const ended = late.agentExport.offer(late.request());
    await late.drawing();
    late.finishDrawing();
    await ended;
    expect(late.finishExportRequest).toHaveBeenCalledTimes(1);
    expect(late.say).toHaveBeenCalledWith('failed', 'Claude');
  });
});
