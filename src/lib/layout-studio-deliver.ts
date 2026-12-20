// Makes the layout clip and hands it on: draw and encode (layout-export.ts, loaded here on demand),
// then store the layout, send the clip and its two stills up the ordinary upload path, and record
// the export, whose id is what the video creator opens on. No React, no three.js, no Mediabunny at
// module level: the studio's own chunk holds this file, and the encoder arrives when it is asked for.
import type { LayoutExportReport, LayoutStudioApi } from './layout-studio-api';
import type { LayoutExportPlan } from './layout-export-plan';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import { IDLE_LAYOUT_DELIVER, type LayoutDeliveredClip, type LayoutDeliverState, type LayoutStudioStore } from './layout-studio-store';
import type { LayoutCleanFrameSource } from './layout-view-host';

/** Sends one file up the upload path and answers the staged path it was kept under. */
export type LayoutUploader = (file: File) => Promise<string>;

type LayoutExporter = typeof import('./layout-export');

export interface LayoutDeliverOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'recordExport'>;
  saves: Pick<LayoutSaveCoordinator, 'ensureSaved'>;
  /** The encoder's module, fetched when first needed. */
  loadExporter?: () => Promise<LayoutExporter>;
  upload?: LayoutUploader;
  /** Object URLs, for a test without a browser. */
  urls?: { create(blob: Blob): string; revoke(url: string): void };
}

export interface LayoutDeliver {
  /** The 3D view hands its clean-frame source here while it is mounted. */
  attachFrames(source: LayoutCleanFrameSource | null): void;
  frames(): LayoutCleanFrameSource | null;
  /** Fetches the encoder ahead of the press, when Deliver opens. */
  warm(): void;
  /** Draws and encodes the open shot, then stores the clip. Resolves when the drawing is over. */
  start(plan: LayoutExportPlan): Promise<void>;
  cancel(): void;
  /** Stores the clip that was made: for the retry after a failure. */
  store(): Promise<void>;
  /** For the E2E spec, whose browser holds no session to upload under. */
  useUploader(upload: LayoutUploader): void;
  /** Lets the clip go, with its object URLs. */
  reset(): void;
}

const defaultUpload: LayoutUploader = async (file) => {
  // The upload client brings the browser's Supabase client with it: fetched only when a clip is stored.
  const { uploadMediaToTemporaryStorage } = await import('./temporary-media-upload');
  return (await uploadMediaToTemporaryStorage(file)).storagePath;
};

/** A file name a creator can find again: the layout's title, made safe. */
export function layoutClipFileName(title: string): string {
  const stem = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${stem || 'layout'}-layout.mp4`;
}

export function createLayoutDeliver(options: LayoutDeliverOptions): LayoutDeliver {
  const { store, api, saves } = options;
  const loadExporter = options.loadExporter ?? (() => import('./layout-export'));
  const urls = options.urls ?? { create: (blob: Blob) => URL.createObjectURL(blob), revoke: (url: string) => URL.revokeObjectURL(url) };
  let upload = options.upload ?? defaultUpload;
  let source: LayoutCleanFrameSource | null = null;
  let abort: AbortController | null = null;
  // The files behind the clip on screen: object URLs cannot be read back into the bytes to upload.
  let files: { clip: Blob; firstFrame: Blob | null; lastFrame: Blob | null } | null = null;

  const set = (patch: Partial<LayoutDeliverState>): void => store.setState({ deliver: { ...store.getState().deliver, ...patch } });
  const letGo = (clip: LayoutDeliveredClip | null): void => {
    if (!clip) return;
    for (const url of [clip.url, clip.firstFrameUrl, clip.lastFrameUrl]) if (url) urls.revoke(url);
  };

  const deliver: LayoutDeliver = {
    attachFrames(next) {
      source = next;
    },
    frames: () => source,
    warm() {
      void loadExporter().catch(() => {});
    },
    useUploader(next) {
      upload = next;
    },
    reset() {
      abort?.abort();
      letGo(store.getState().deliver.clip);
      files = null;
      store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    },
    cancel() {
      abort?.abort();
    },

    async start(plan) {
      const opened = store.getState();
      if (opened.deliver.phase === 'checking' || opened.deliver.phase === 'drawing') return;
      const doc = opened.doc;
      if (!doc || !source || !opened.sceneId || !opened.shotId) return;
      letGo(opened.deliver.clip);
      files = null;
      // A shot that is playing would move the clock under the frames being drawn.
      store.setState({ playing: false, deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'checking', total: plan.frameCount } });
      // From the first moment, so a Cancel pressed while the encoder is still arriving is heard.
      const stop = new AbortController();
      abort = stop;

      let exporter: LayoutExporter;
      try {
        exporter = await loadExporter();
      } catch {
        set({ phase: 'failed' });
        return;
      }
      const supported = await exporter.canExportLayoutClip(plan);
      if (stop.signal.aborted) {
        set({ phase: 'cancelled' });
        return;
      }
      if (!supported) {
        set({ phase: 'unsupported' });
        return;
      }
      set({ phase: 'drawing', done: 0, total: plan.frameCount });
      const outcome = await exporter.exportLayoutClip(source, plan, {
        signal: stop.signal,
        onProgress: (done, total) => set({ done, total }),
      });
      if (abort === stop) abort = null;
      if (!outcome.ok) {
        set({ phase: outcome.reason, done: 0 });
        return;
      }
      files = { clip: outcome.clip, firstFrame: outcome.firstFrame, lastFrame: outcome.lastFrame };
      set({
        phase: 'ready',
        storing: 'idle',
        exportId: null,
        clip: {
          url: urls.create(outcome.clip),
          firstFrameUrl: outcome.firstFrame ? urls.create(outcome.firstFrame) : null,
          lastFrameUrl: outcome.lastFrame ? urls.create(outcome.lastFrame) : null,
          fileName: layoutClipFileName(opened.title),
          bytes: outcome.clip.size,
          frames: outcome.frames,
          width: plan.width,
          height: plan.height,
          fps: plan.fps,
          durationS: plan.durationS,
          aspect: plan.aspect,
          ms: outcome.ms,
          doc,
          sceneId: opened.sceneId,
          shotId: opened.shotId,
        },
      });
      // Not awaited by the caller's progress: the clip plays and downloads while it is stored.
      await deliver.store();
    },

    async store() {
      const clip = store.getState().deliver.clip;
      const held = files;
      if (!clip || !held || store.getState().deliver.storing === 'storing') return;
      set({ storing: 'storing', exportId: null });
      const failed = (): void => {
        // Only if this clip is still the one on screen: a newer export has its own state.
        if (store.getState().deliver.clip === clip) set({ storing: 'failed' });
      };
      try {
        // The record names a version of the layout, so the layout is stored first, as it is now.
        if (!(await saves.ensureSaved())) return failed();
        const state = store.getState();
        // Edited while it was being made or stored: the stored version is no longer the clip's.
        if (state.doc !== clip.doc || state.layoutId === null) return failed();
        const stem = clip.fileName.replace(/\.mp4$/, '');
        const clipPath = await upload(new File([held.clip], clip.fileName, { type: 'video/mp4' }));
        const firstFramePath = held.firstFrame ? await upload(new File([held.firstFrame], `${stem}-first.png`, { type: 'image/png' })) : null;
        const lastFramePath = held.lastFrame ? await upload(new File([held.lastFrame], `${stem}-last.png`, { type: 'image/png' })) : null;
        const report: LayoutExportReport = {
          docVersion: state.docVersion,
          sceneId: clip.sceneId,
          shotId: clip.shotId,
          durationS: clip.durationS,
          fps: clip.fps,
          aspect: clip.aspect,
          width: clip.width,
          height: clip.height,
          frameCount: clip.frames,
          clipPath,
          clipContentType: 'video/mp4',
          clipBytes: clip.bytes,
          firstFramePath,
          lastFramePath,
        };
        const answer = await api.recordExport(state.layoutId, report);
        if (store.getState().deliver.clip !== clip) return;
        if (!answer.ok) return failed();
        set({ storing: 'stored', exportId: answer.exportId });
      } catch {
        failed();
      }
    },
  };
  return deliver;
}

/**
 * The video creator, opened on an export with the model and the shape the clip was made for.
 * `layoutOf` names the layout the export is of: the route that reads an export is the layout's own.
 */
export function layoutHandOffAddress(input: { exportId: string; layoutId: string; modelId: string | null; aspect: string | null }): string {
  const params = new URLSearchParams({ layout: input.exportId, layoutOf: input.layoutId });
  if (input.modelId) params.set('model', input.modelId);
  if (input.aspect) params.set('aspectRatio', input.aspect);
  return `/create-video?${params.toString()}`;
}
