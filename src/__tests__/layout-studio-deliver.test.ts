// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { planLayoutExport } from '@/lib/layout-export-plan';
import type { LayoutExportOutcome } from '@/lib/layout-export';
import type { LayoutExportAnswer, LayoutExportReport } from '@/lib/layout-studio-api';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutDeliver, layoutClipFileName, layoutHandOffAddress } from '@/lib/layout-studio-deliver';
import { enterLayoutMode, type LayoutStudioState } from '@/lib/layout-studio-store';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

const plan = planLayoutExport({ duration: 7, fps: 24, aspect: '16:9' });
const made = (): LayoutExportOutcome => ({
  ok: true,
  clip: new Blob(['clip-bytes'], { type: 'video/mp4' }),
  firstFrame: new Blob(['first'], { type: 'image/png' }),
  lastFrame: new Blob(['last'], { type: 'image/png' }),
  frames: 168,
  ms: 1900,
});

function studio(more: Partial<LayoutStudioState> = {}) {
  const store = sampleStudioStore({ layoutId: 'layout-1', docVersion: 4, saveState: 'saved', ...more });
  const controller = createLayoutStudioController(store);
  const exporter = {
    canExportLayoutClip: vi.fn(async () => true),
    exportLayoutClip: vi.fn(async (_source: LayoutCleanFrameSource, _plan: typeof plan, options?: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal }) => {
      options?.onProgress?.(84, 168);
      return made();
    }),
  };
  const recordExport = vi.fn<(id: string, report: LayoutExportReport) => Promise<LayoutExportAnswer>>(async () => ({ ok: true, exportId: 'export-1' }));
  const ensureSaved = vi.fn(async () => true);
  const uploaded: File[] = [];
  const upload = vi.fn(async (file: File) => {
    uploaded.push(file);
    return `uploads/user-1/${file.name}`;
  });
  const urls = { create: vi.fn((blob: Blob) => `blob:${blob.size}`), revoke: vi.fn() };
  const deliver = createLayoutDeliver({
    store,
    api: { recordExport },
    saves: { ensureSaved },
    loadExporter: async () => exporter as unknown as typeof import('@/lib/layout-export'),
    upload,
    urls,
  });
  const frames: LayoutCleanFrameSource = { canvas: {} as HTMLCanvasElement, draw: vi.fn() };
  deliver.attachFrames(frames);
  return { store, controller, deliver, exporter, recordExport, ensureSaved, upload, uploaded, urls, frames };
}

describe('making and handing on a layout clip', () => {
  it('draws the clip, keeps it on the page, stores it and records the export against the stored version', async () => {
    const { store, deliver, exporter, recordExport, ensureSaved, uploaded, frames } = studio({ playing: true });
    await deliver.start(plan);

    // The shot is stopped first: a clock that ran would move under the frames being drawn.
    expect(store.getState().playing).toBe(false);
    expect(exporter.exportLayoutClip).toHaveBeenCalledWith(frames, plan, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    const state = store.getState().deliver;
    expect(state).toMatchObject({ phase: 'ready', storing: 'stored', exportId: 'export-1' });
    expect(state.clip).toMatchObject({
      url: 'blob:10',
      firstFrameUrl: 'blob:5',
      lastFrameUrl: 'blob:4',
      fileName: 'street-crossing-layout.mp4',
      bytes: 10,
      frames: 168,
      width: 1280,
      height: 720,
      fps: 24,
      durationS: 7,
      aspect: '16:9',
      ms: 1900,
      doc: store.getState().doc,
    });

    // The layout is stored before anything is sent, then the clip and its stills, then the record.
    expect(ensureSaved).toHaveBeenCalledTimes(1);
    expect(uploaded.map((file) => `${file.name} ${file.type} ${file.size}`)).toEqual([
      'street-crossing-layout.mp4 video/mp4 10',
      'street-crossing-layout-first.png image/png 5',
      'street-crossing-layout-last.png image/png 4',
    ]);
    expect(recordExport).toHaveBeenCalledWith('layout-1', {
      docVersion: 4,
      sceneId: 'scene-1',
      shotId: 'shot-1',
      durationS: 7,
      fps: 24,
      aspect: '16:9',
      width: 1280,
      height: 720,
      frameCount: 168,
      clipPath: 'uploads/user-1/street-crossing-layout.mp4',
      clipContentType: 'video/mp4',
      clipBytes: 10,
      firstFramePath: 'uploads/user-1/street-crossing-layout-first.png',
      lastFramePath: 'uploads/user-1/street-crossing-layout-last.png',
    });
  });

  it('shows the frames done while it draws', async () => {
    const { store, deliver, exporter } = studio();
    const seen: string[] = [];
    store.subscribe((state) => seen.push(`${state.deliver.phase} ${state.deliver.done}/${state.deliver.total}`));
    exporter.exportLayoutClip.mockImplementationOnce(async (_source, _plan, options) => {
      options?.onProgress?.(1, 168);
      options?.onProgress?.(168, 168);
      return made();
    });
    await deliver.start(plan);
    expect(seen).toEqual(expect.arrayContaining(['checking 0/168', 'drawing 0/168', 'drawing 1/168', 'drawing 168/168']));
    expect(seen.indexOf('checking 0/168')).toBeLessThan(seen.indexOf('drawing 0/168'));
  });

  it('says a browser cannot encode, and stores nothing', async () => {
    const { store, deliver, exporter, upload, recordExport } = studio();
    exporter.canExportLayoutClip.mockResolvedValueOnce(false);
    await deliver.start(plan);
    expect(store.getState().deliver).toMatchObject({ phase: 'unsupported', clip: null });
    expect(exporter.exportLayoutClip).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(recordExport).not.toHaveBeenCalled();
  });

  it('hears a cancel from the first moment, and one pressed while frames are drawn', async () => {
    const early = studio();
    early.exporter.canExportLayoutClip.mockImplementationOnce(async () => {
      early.deliver.cancel();
      return true;
    });
    await early.deliver.start(plan);
    expect(early.store.getState().deliver.phase).toBe('cancelled');
    expect(early.exporter.exportLayoutClip).not.toHaveBeenCalled();

    const late = studio();
    late.exporter.exportLayoutClip.mockImplementationOnce(async (_source, _plan, options) => {
      late.deliver.cancel();
      return options?.signal?.aborted ? { ok: false, reason: 'cancelled', message: '' } : made();
    });
    await late.deliver.start(plan);
    expect(late.store.getState().deliver).toMatchObject({ phase: 'cancelled', clip: null });
    expect(late.upload).not.toHaveBeenCalled();
  });

  it('keeps the clip when storing it fails, and stores it on a second try', async () => {
    const { store, deliver, upload, recordExport } = studio();
    upload.mockRejectedValueOnce(new Error('Please log in to upload files.'));
    await deliver.start(plan);
    // The clip plays and downloads all the same.
    expect(store.getState().deliver).toMatchObject({ phase: 'ready', storing: 'failed', exportId: null });
    expect(store.getState().deliver.clip).not.toBeNull();
    expect(recordExport).not.toHaveBeenCalled();

    await deliver.store();
    expect(store.getState().deliver).toMatchObject({ storing: 'stored', exportId: 'export-1' });

    const refused = studio();
    refused.recordExport.mockResolvedValueOnce({ ok: false, reason: 'unsaved', message: 'Save the layout, then export.' });
    await refused.deliver.start(plan);
    expect(refused.store.getState().deliver.storing).toBe('failed');
  });

  it('does not record a clip against a layout that could not be stored, or that has changed since', async () => {
    const unsaved = studio();
    unsaved.ensureSaved.mockResolvedValueOnce(false);
    await unsaved.deliver.start(plan);
    expect(unsaved.store.getState().deliver.storing).toBe('failed');
    expect(unsaved.upload).not.toHaveBeenCalled();

    // Edited while the layout was being stored: the stored version is another document's.
    const edited = studio();
    edited.ensureSaved.mockImplementationOnce(async () => {
      edited.controller.setLabel('kenji', 'LATER');
      return true;
    });
    await edited.deliver.start(plan);
    expect(edited.store.getState().deliver.storing).toBe('failed');
    expect(edited.recordExport).not.toHaveBeenCalled();
  });

  it('lets the last clip go when another is made, and when asked to', async () => {
    const { store, deliver, urls } = studio();
    await deliver.start(plan);
    await deliver.start(plan);
    expect(urls.revoke.mock.calls.map(([url]) => url)).toEqual(['blob:10', 'blob:5', 'blob:4']);
    deliver.reset();
    expect(urls.revoke).toHaveBeenCalledTimes(6);
    expect(store.getState().deliver).toMatchObject({ phase: 'idle', clip: null, exportId: null });
  });

  it('does nothing with no view to draw from, and never runs two exports at once', async () => {
    const { store, deliver, exporter } = studio();
    deliver.attachFrames(null);
    await deliver.start(plan);
    expect(store.getState().deliver.phase).toBe('idle');
    expect(exporter.exportLayoutClip).not.toHaveBeenCalled();

    const busy = studio();
    let finish!: (outcome: LayoutExportOutcome) => void;
    busy.exporter.exportLayoutClip.mockImplementationOnce(() => new Promise<LayoutExportOutcome>((resolve) => (finish = resolve)));
    const first = busy.deliver.start(plan);
    await vi.waitFor(() => expect(busy.store.getState().deliver.phase).toBe('drawing'));
    await busy.deliver.start(plan);
    expect(busy.exporter.exportLayoutClip).toHaveBeenCalledTimes(1);
    finish(made());
    await first;
  });
});

describe('names and addresses of a layout clip', () => {
  it('names the file after the layout', () => {
    expect(layoutClipFileName('Street crossing')).toBe('street-crossing-layout.mp4');
    expect(layoutClipFileName('  Jetty @ dusk!! ')).toBe('jetty-dusk-layout.mp4');
    expect(layoutClipFileName('')).toBe('layout-layout.mp4');
    expect(layoutClipFileName('日本語')).toBe('layout-layout.mp4');
  });

  it('opens the video creator on the export, with the model and the shape the clip was made for', () => {
    expect(layoutHandOffAddress({ exportId: 'export-1', layoutId: 'layout-1', modelId: 'seedance-2-5', aspect: '16:9' })).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&model=seedance-2-5&aspectRatio=16%3A9',
    );
    expect(layoutHandOffAddress({ exportId: 'export-1', layoutId: 'layout-1', modelId: null, aspect: null })).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1',
    );
  });

  it('entering Deliver lets the selection and the tool go and stops the shot; the other steps only put the tool down', () => {
    expect(enterLayoutMode('deliver')).toEqual({ mode: 'deliver', tool: null, selection: null, playing: false });
    expect(enterLayoutMode('stage')).toEqual({ mode: 'stage', tool: null });
    expect(enterLayoutMode('shoot')).toEqual({ mode: 'shoot', tool: null });
  });
});
