// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { planLayoutExport } from '@/lib/layout-export-plan';
import type { LayoutExportOutcome } from '@/lib/layout-export';
import { layoutFilmFrames } from '@/lib/layout-film-frames';
import { planLayoutFilmExport } from '@/lib/layout-film-source';
import type { LayoutExportAnswer, LayoutExportLookup, LayoutExportReport } from '@/lib/layout-studio-api';
import { runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutClipModel } from '@/lib/layout-deliver-models';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { createLayoutDeliver, layoutClipFileName, layoutHandOffAddress } from '@/lib/layout-studio-deliver';
import { enterLayoutMode, type LayoutStudioState } from '@/lib/layout-studio-store';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

const uploads = vi.hoisted(() => ({ uploadMediaToTemporaryStorage: vi.fn() }));
vi.mock('@/lib/temporary-media-upload', () => uploads);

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
  const findExport = vi.fn<(id: string, clipPath: string) => Promise<LayoutExportLookup>>(async () => ({ ok: true, exportId: null }));
  const ensureSaved = vi.fn(async () => true);
  const uploaded: File[] = [];
  const upload = vi.fn(async (file: File) => {
    uploaded.push(file);
    return `uploads/user-1/${file.name}`;
  });
  const urls = { create: vi.fn((blob: Blob) => `blob:${blob.size}`), revoke: vi.fn() };
  const deliver = createLayoutDeliver({
    store,
    api: { recordExport, findExport },
    saves: { ensureSaved },
    loadExporter: async () => exporter as unknown as typeof import('@/lib/layout-export'),
    upload,
    urls,
  });
  const frames: LayoutCleanFrameSource = { canvas: {} as HTMLCanvasElement, draw: vi.fn(), showShot: vi.fn(() => true) };
  deliver.attachFrames(frames);
  /** An export that draws until the test lets it end. It does not look at the signal itself. */
  const drawing = async () => {
    let finish!: (outcome: LayoutExportOutcome) => void;
    let signal: AbortSignal | undefined;
    exporter.exportLayoutClip.mockImplementationOnce((_source, _plan, options) => {
      signal = options?.signal;
      return new Promise<LayoutExportOutcome>((resolve) => (finish = resolve));
    });
    const done = deliver.start(plan);
    await vi.waitFor(() => expect(store.getState().deliver.phase).toBe('drawing'));
    return { done, finish: () => finish(made()), signal: () => signal! };
  };
  return { store, controller, deliver, exporter, recordExport, findExport, ensureSaved, upload, uploaded, urls, frames, drawing };
}

const model = (more: Partial<LayoutClipModel> = {}): LayoutClipModel => ({
  id: 'seedance-2-5',
  name: 'Seedance 2.5',
  documented: true,
  runLengths: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  aspects: ['16:9', '9:16', '1:1'],
  maxClipSeconds: 15,
  minClipSeconds: 2,
  ...more,
});

describe('making and handing on a layout clip', () => {
  it('draws the clip, keeps it on the page, stores it and records the export against the stored version', async () => {
    const { store, deliver, exporter, recordExport, ensureSaved, uploaded, frames } = studio({ playing: true });
    await deliver.start(plan);

    // The shot is stopped first: a clock that ran would move under the frames being drawn.
    expect(store.getState().playing).toBe(false);
    expect(exporter.exportLayoutClip).toHaveBeenCalledWith(frames, plan, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    const state = store.getState().deliver;
    // With the layout it was recorded for, which a hand-off reads the export through.
    expect(state).toMatchObject({ phase: 'ready', storing: 'stored', exportId: 'export-1', exportLayoutId: store.getState().layoutId });
    expect(state.exportLayoutId).not.toBeNull();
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

  it('makes the clip of a film: its cuts drawn in turn, recorded under its own id, the view given back', async () => {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ drawImage: vi.fn(), fillRect: vi.fn() }) }) });
    try {
      const { store, controller, deliver, exporter, recordExport, frames } = studio();
      expect(controller.commit('Film', [{ op: 'set_film', filmId: 'film-1', cuts: [{ shotId: 'shot-1', toS: 1 }, { shotId: 'shot-1', fromS: 4, toS: 6 }] }])).toBe(true);
      const { plan: film } = layoutFilmFrames(store.getState().doc!, 'film-1')!;
      const filmPlan = planLayoutFilmExport(film);
      exporter.exportLayoutClip.mockImplementationOnce(async (source) => {
        expect(source).not.toBe(frames);
        source.draw(1, 640, 360);
        return { ...made(), frames: 72 } as LayoutExportOutcome;
      });
      await deliver.start(filmPlan, { model: model({ runLengths: [3], minClipSeconds: 3 }), filmId: 'film-1' });
      expect(frames.draw).toHaveBeenCalledWith(4, 640, 360);
      expect(vi.mocked(frames.showShot).mock.calls).toEqual([[{ sceneId: 'scene-1', shotId: 'shot-1' }], [null]]);
      expect(store.getState().deliver.clip).toMatchObject({ filmId: 'film-1', shotId: 'film-1', durationS: 3 });
      expect(recordExport.mock.calls[0]![1]).toMatchObject({ sceneId: 'scene-1', shotId: 'film-1', durationS: 3, frameCount: 72 });
      // A film that is gone by the time it is asked for is no clip.
      exporter.exportLayoutClip.mockClear();
      await deliver.start(filmPlan, { filmId: 'film-2' });
      expect(exporter.exportLayoutClip).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uploads as the account the studio was opened by, and records nothing where another has signed in since', async () => {
    const { store, exporter, recordExport, findExport, ensureSaved, urls, frames } = studio();
    // What the upload client does with a session that is not the one named.
    uploads.uploadMediaToTemporaryStorage.mockRejectedValue(new Error('cancelled'));
    const deliver = createLayoutDeliver({
      store,
      api: { recordExport, findExport },
      saves: { ensureSaved },
      loadExporter: async () => exporter as unknown as typeof import('@/lib/layout-export'),
      urls,
      accountId: 'user-1',
    });
    deliver.attachFrames(frames);
    await deliver.start(plan);
    expect(uploads.uploadMediaToTemporaryStorage).toHaveBeenCalledWith(expect.any(File), { userId: 'user-1' });
    expect(store.getState().deliver).toMatchObject({ phase: 'ready', storing: 'failed' });
    expect(recordExport).not.toHaveBeenCalled();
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

  it('hands the exporter the signal a cancel sets, from the first moment', async () => {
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

  it('honours a cancel the encoder did not hear: no clip, nothing sent, nothing recorded', async () => {
    // Pressed as the last frame went in: the exporter answers a finished clip all the same.
    const { store, deliver, drawing, upload, recordExport, ensureSaved, urls } = studio();
    const export_ = await drawing();
    deliver.cancel();
    expect(export_.signal().aborted).toBe(true);
    export_.finish();
    await export_.done;
    expect(store.getState().deliver).toMatchObject({ phase: 'cancelled', clip: null, storing: 'idle', exportId: null });
    expect(urls.create).not.toHaveBeenCalled();
    expect(ensureSaved).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(recordExport).not.toHaveBeenCalled();
  });

  it('lets nothing change the layout or leave Deliver while a clip is drawn', async () => {
    const { store, controller, drawing } = studio({ mode: 'deliver' });
    controller.setLabel('kenji', 'BEFORE');
    const before = store.getState().doc;
    const export_ = await drawing();
    const refusals = () => store.getState().notice;

    // An edit, by any of the controller's ways in.
    controller.setLabel('kenji', 'DURING');
    expect(refusals()).toMatchObject({ text: LAYOUT_STUDIO_WORDS.deliver.waitForExport, tone: 'refused' });
    controller.setShot({ durationS: 5 });
    controller.moveEntity('kenji', { x: 9, z: 9 }, true);
    controller.endLive();
    expect(store.getState().doc).toBe(before);
    // Undo and redo, from the bar and from the keys.
    controller.undo();
    runLayoutStudioEdit({ store, controller }, { kind: 'undo' });
    runLayoutStudioEdit({ store, controller }, { kind: 'redo' });
    expect(store.getState().doc).toBe(before);
    expect(store.getState().canUndo).toBe(true);
    // Another step, from the bar and from the keys: the panel with Cancel stays.
    expect(controller.enterMode('stage')).toBe(false);
    runLayoutStudioEdit({ store, controller }, { kind: 'mode', mode: 'shoot' });
    runLayoutStudioEdit({ store, controller }, { kind: 'toggleMarkTool' });
    expect(store.getState()).toMatchObject({ mode: 'deliver', tool: null });
    expect(export_.signal().aborted).toBe(false);

    export_.finish();
    await export_.done;
    // One document from the first frame to the last, and it is the one the clip names.
    expect(store.getState().deliver).toMatchObject({ phase: 'ready', storing: 'stored' });
    expect(store.getState().deliver.clip?.doc).toBe(before);

    // And once the clip is made, the layout is the creator's again.
    controller.undo();
    expect(store.getState().doc).not.toBe(before);
    expect(controller.enterMode('stage')).toBe(true);
    expect(store.getState().mode).toBe('stage');
  });

  it('stops the export when the layout is replaced or the step changes under it', async () => {
    // A newer copy loaded from the notice over the view: not an edit, and not the document being drawn.
    const replaced = studio({ mode: 'deliver' });
    const first = await replaced.drawing();
    replaced.controller.replaceDocument({ ...replaced.store.getState().doc!, name: 'Newer copy' }, {});
    expect(first.signal().aborted).toBe(true);
    first.finish();
    await first.done;
    expect(replaced.store.getState().deliver).toMatchObject({ phase: 'cancelled', clip: null });
    expect(replaced.upload).not.toHaveBeenCalled();

    // The step set by something that does not ask the controller.
    const left = studio({ mode: 'deliver' });
    const second = await left.drawing();
    left.store.setState(enterLayoutMode('shoot'));
    expect(second.signal().aborted).toBe(true);
    second.finish();
    await second.done;
    expect(left.store.getState().deliver).toMatchObject({ phase: 'cancelled', clip: null });
    expect(left.recordExport).not.toHaveBeenCalled();
  });

  it('stops the export when the view it draws with is taken down', async () => {
    // The studio left for the list, or a 3D context lost: there is no canvas to draw the rest on.
    const { store, deliver, drawing, upload, recordExport } = studio({ mode: 'deliver' });
    const export_ = await drawing();
    deliver.attachFrames(null);
    expect(export_.signal().aborted).toBe(true);
    export_.finish();
    await export_.done;
    expect(store.getState().deliver).toMatchObject({ phase: 'cancelled', clip: null });
    expect(upload).not.toHaveBeenCalled();
    expect(recordExport).not.toHaveBeenCalled();
  });

  it('keeps the clip that is there until another is made: a second export that is cancelled costs nothing', async () => {
    const { store, deliver, drawing, urls, recordExport } = studio({ mode: 'deliver' });
    await deliver.start(plan, { model: model() });
    const first = store.getState().deliver.clip;
    expect(store.getState().deliver).toMatchObject({ storing: 'stored', exportId: 'export-1' });

    // "Export for" another model, then Cancel.
    const second = await drawing();
    // While the second is drawn the first is still there, stored, with its way to the creator.
    expect(store.getState().deliver).toMatchObject({ phase: 'drawing', clip: first, storing: 'stored', exportId: 'export-1' });
    deliver.cancel();
    second.finish();
    await second.done;
    expect(store.getState().deliver).toMatchObject({ phase: 'cancelled', clip: first, storing: 'stored', exportId: 'export-1' });
    expect(urls.revoke).not.toHaveBeenCalled();
    expect(recordExport).toHaveBeenCalledTimes(1);

    // One that is made takes its place, and the first is let go then.
    recordExport.mockResolvedValueOnce({ ok: true, exportId: 'export-2' });
    await deliver.start(plan);
    expect(store.getState().deliver.clip).not.toBe(first);
    expect(store.getState().deliver).toMatchObject({ phase: 'ready', storing: 'stored', exportId: 'export-2' });
    expect(urls.revoke).toHaveBeenCalledTimes(3);
  });

  it('goes on storing the first clip while a second export is drawn, and records it if the second is cancelled', async () => {
    const { store, deliver, upload, recordExport, exporter } = studio({ mode: 'deliver' });
    let sendFirst!: (path: string) => void;
    upload.mockImplementationOnce(() => new Promise<string>((resolve) => (sendFirst = resolve)));
    const first = deliver.start(plan);
    await vi.waitFor(() => expect(sendFirst).toBeTypeOf('function'));
    expect(store.getState().deliver.storing).toBe('storing');

    let finish!: (outcome: LayoutExportOutcome) => void;
    exporter.exportLayoutClip.mockImplementationOnce(() => new Promise<LayoutExportOutcome>((resolve) => (finish = resolve)));
    const second = deliver.start(plan);
    await vi.waitFor(() => expect(store.getState().deliver.phase).toBe('drawing'));
    deliver.cancel();
    finish(made());
    await second;
    // The first clip's files go up and it is recorded: the cancelled export took nothing from it.
    sendFirst('uploads/user-1/street-crossing-layout.mp4');
    await first;
    expect(recordExport).toHaveBeenCalledTimes(1);
    expect(store.getState().deliver).toMatchObject({ phase: 'cancelled', storing: 'stored', exportId: 'export-1' });
  });

  it('makes the clip for a model, and refuses a shot the model cannot take', async () => {
    const fits = studio();
    await fits.deliver.start(plan, { model: model() });
    expect(fits.store.getState().deliver.clip).toMatchObject({ modelId: 'seedance-2-5' });

    // No model to make it for (the catalog could not be read): the clip is made, for none.
    const none = studio();
    await none.deliver.start(plan);
    expect(none.store.getState().deliver.clip).toMatchObject({ modelId: null });

    // Seven seconds for a model that runs five or ten: nothing is drawn, sent or recorded.
    const long = studio();
    await long.deliver.start(plan, { model: model({ id: 'wan-2.7', name: 'Wan 2.7', runLengths: [5, 10] }) });
    expect(long.store.getState().deliver).toMatchObject({ phase: 'idle', clip: null });
    expect(long.exporter.exportLayoutClip).not.toHaveBeenCalled();
    expect(long.upload).not.toHaveBeenCalled();
    // A shape the model has none of.
    const tall = studio();
    await tall.deliver.start(planLayoutExport({ duration: 7, fps: 24, aspect: '9:16' }), { model: model({ aspects: ['16:9'] }) });
    expect(tall.exporter.exportLayoutClip).not.toHaveBeenCalled();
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

  it('sends each file once, however many tries storing takes', async () => {
    const { store, deliver, upload, uploaded, recordExport } = studio();
    // The clip goes up, the first still does not.
    upload.mockImplementationOnce(async (file: File) => `uploads/user-1/${file.name}`).mockRejectedValueOnce(new Error('offline'));
    await deliver.start(plan);
    expect(store.getState().deliver.storing).toBe('failed');
    expect(upload).toHaveBeenCalledTimes(2);

    await deliver.store();
    expect(store.getState().deliver).toMatchObject({ storing: 'stored', exportId: 'export-1' });
    // The second try sends the two stills, not the clip again.
    expect(uploaded.map((file) => file.name)).toEqual(['street-crossing-layout-first.png', 'street-crossing-layout-last.png']);
    expect(recordExport).toHaveBeenCalledTimes(1);
    expect(recordExport.mock.calls[0][1]).toMatchObject({
      clipPath: 'uploads/user-1/street-crossing-layout.mp4',
      firstFramePath: 'uploads/user-1/street-crossing-layout-first.png',
      lastFramePath: 'uploads/user-1/street-crossing-layout-last.png',
    });
  });

  it('asks whether a record whose answer was lost was made, before making it again', async () => {
    // The record landed and its answer did not come back.
    const landed = studio();
    landed.recordExport.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '' });
    await landed.deliver.start(plan);
    expect(landed.store.getState().deliver.storing).toBe('failed');
    expect(landed.findExport).not.toHaveBeenCalled();
    landed.findExport.mockResolvedValueOnce({ ok: true, exportId: 'export-landed' });
    await landed.deliver.store();
    expect(landed.findExport).toHaveBeenCalledWith('layout-1', 'uploads/user-1/street-crossing-layout.mp4');
    expect(landed.store.getState().deliver).toMatchObject({ storing: 'stored', exportId: 'export-landed' });
    expect(landed.recordExport).toHaveBeenCalledTimes(1);
    expect(landed.upload).toHaveBeenCalledTimes(3);

    // It did not land: recorded on the second try, once.
    const lost = studio();
    lost.recordExport.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '' });
    await lost.deliver.start(plan);
    await lost.deliver.store();
    expect(lost.findExport).toHaveBeenCalledTimes(1);
    expect(lost.recordExport).toHaveBeenCalledTimes(2);
    expect(lost.store.getState().deliver).toMatchObject({ storing: 'stored', exportId: 'export-1' });

    // Whether it landed cannot be read: nothing is recorded on a guess.
    const unread = studio();
    unread.recordExport.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '' });
    await unread.deliver.start(plan);
    unread.findExport.mockResolvedValueOnce({ ok: false });
    await unread.deliver.store();
    expect(unread.recordExport).toHaveBeenCalledTimes(1);
    expect(unread.store.getState().deliver.storing).toBe('failed');

    // A record the server turned down was not made: the next try does not go looking for it.
    const refused = studio();
    refused.recordExport.mockResolvedValueOnce({ ok: false, reason: 'refused', message: 'No.' });
    await refused.deliver.start(plan);
    await refused.deliver.store();
    expect(refused.findExport).not.toHaveBeenCalled();
    expect(refused.recordExport).toHaveBeenCalledTimes(2);
  });

  it('sends the files again when the clip turns out to be on record with another layout', async () => {
    // The layout became a copy (a new layout) after its clip was recorded for the old one: the
    // staged clip has its one record, so this layout's record needs files of its own.
    const { store, deliver, upload, uploaded, recordExport, findExport } = studio();
    let sends = 0;
    upload.mockImplementation(async (file: File) => {
      uploaded.push(file);
      return `uploads/user-1/${Math.floor(sends++ / 3)}/${file.name}`;
    });
    recordExport.mockResolvedValueOnce({ ok: false, reason: 'clipInUse', message: 'This clip is already recorded as an export of another layout. Export the shot again.' });
    await deliver.start(plan);
    expect(store.getState().deliver).toMatchObject({ phase: 'ready', storing: 'failed', storeProblem: 'clipInUse', exportId: null });

    await deliver.store();
    // All three sent again, recorded under their new paths, without looking for the old record.
    expect(upload).toHaveBeenCalledTimes(6);
    expect(findExport).not.toHaveBeenCalled();
    expect(recordExport.mock.calls[1][1]).toMatchObject({
      clipPath: 'uploads/user-1/1/street-crossing-layout.mp4',
      firstFramePath: 'uploads/user-1/1/street-crossing-layout-first.png',
      lastFramePath: 'uploads/user-1/1/street-crossing-layout-last.png',
    });
    expect(store.getState().deliver).toMatchObject({ storing: 'stored', storeProblem: null, exportId: 'export-1' });
  });

  it('records the version the layout is stored at when the files are up', async () => {
    // A rename stored while the clip was going up: the same document, a later version.
    const { store, deliver, upload, recordExport } = studio();
    upload.mockImplementation(async (file: File) => {
      store.setState({ docVersion: 5 });
      return `uploads/user-1/${file.name}`;
    });
    await deliver.start(plan);
    expect(recordExport.mock.calls[0][1].docVersion).toBe(5);
  });

  it('stops storing a clip that another export, or leaving, has replaced', async () => {
    const { store, deliver, upload, recordExport, exporter } = studio();
    let release!: (path: string) => void;
    upload.mockImplementationOnce(() => new Promise<string>((resolve) => (release = resolve)));
    const first = deliver.start(plan);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    // Export again, pressed while the first clip is still going up, and made before it is up.
    let finish!: (outcome: LayoutExportOutcome) => void;
    exporter.exportLayoutClip.mockImplementationOnce(() => new Promise<LayoutExportOutcome>((resolve) => (finish = resolve)));
    const second = deliver.start(plan);
    await vi.waitFor(() => expect(store.getState().deliver.phase).toBe('drawing'));
    finish(made());
    await second;
    release('uploads/user-1/old.mp4');
    await first;
    // One record, of the second clip: the first clip's stills were never sent.
    expect(recordExport).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(4);
    expect(store.getState().deliver).toMatchObject({ phase: 'ready', storing: 'stored' });

    const leaving = studio();
    let letGo!: (path: string) => void;
    leaving.upload.mockImplementationOnce(() => new Promise<string>((resolve) => (letGo = resolve)));
    const started = leaving.deliver.start(plan);
    await vi.waitFor(() => expect(letGo).toBeTypeOf('function'));
    leaving.deliver.reset();
    letGo('uploads/user-1/gone.mp4');
    await started;
    expect(leaving.upload).toHaveBeenCalledTimes(1);
    expect(leaving.recordExport).not.toHaveBeenCalled();
    expect(leaving.store.getState().deliver).toMatchObject({ phase: 'idle', storing: 'idle' });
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
    // A film's clip has cuts in it, which the creator's prompt then says.
    expect(layoutHandOffAddress({ exportId: 'export-1', layoutId: 'layout-1', modelId: null, aspect: null, film: true })).toBe(
      '/create-video?layout=export-1&layoutOf=layout-1&layoutFilm=1',
    );
  });

  it('entering Deliver lets the selection and the tool go and stops the shot; the other steps only put the tool down', () => {
    expect(enterLayoutMode('deliver')).toEqual({ mode: 'deliver', tool: null, selection: null, playing: false, filmView: null });
    expect(enterLayoutMode('stage')).toEqual({ mode: 'stage', tool: null, filmView: null });
    expect(enterLayoutMode('shoot')).toEqual({ mode: 'shoot', tool: null, filmView: null });
  });
});
