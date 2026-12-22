// Makes the layout clip and hands it on: draw and encode (layout-export.ts, loaded here on demand),
// then store the layout, send the clip and its two stills up the ordinary upload path, and record
// the export, whose id is what the video creator opens on. One layout from the first frame to the
// last: the controller turns edits down while a clip is drawn, and a layout replaced under the
// export, or a step left, cancels it. A cancel holds to the end: nothing is kept, sent or recorded. No React, no three.js, no Mediabunny at
// module level: the studio's own chunk holds this file, and the encoder arrives when it is asked for.
import type { LayoutExportReport, LayoutStudioApi } from './layout-studio-api';
import type { LayoutClipModel } from './layout-deliver-models';
import { layoutClipProblems, type LayoutExportPlan } from './layout-export-plan';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import {
  IDLE_LAYOUT_DELIVER,
  layoutExportIsDrawing,
  type LayoutDeliveredClip,
  type LayoutDeliverState,
  type LayoutStudioStore,
} from './layout-studio-store';
import type { LayoutCleanFrameSource } from './layout-view-host';

/** Sends one file up the upload path and answers the staged path it was kept under. */
export type LayoutUploader = (file: File) => Promise<string>;

type LayoutExporter = typeof import('./layout-export');

export interface LayoutDeliverOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'recordExport' | 'findExport'>;
  saves: Pick<LayoutSaveCoordinator, 'ensureSaved'>;
  /** The encoder's module, fetched when first needed. */
  loadExporter?: () => Promise<LayoutExporter>;
  upload?: LayoutUploader;
  /** Whose clips these are: they are not uploaded under a session another account has taken since. */
  accountId?: string | null;
  /** Object URLs, for a test without a browser. */
  urls?: { create(blob: Blob): string; revoke(url: string): void };
}

export interface LayoutDeliver {
  /** The 3D view hands its clean-frame source here while it is mounted. */
  attachFrames(source: LayoutCleanFrameSource | null): void;
  frames(): LayoutCleanFrameSource | null;
  /** Fetches the encoder ahead of the press, when Deliver opens. */
  warm(): void;
  /**
   * Draws and encodes the open shot, then stores the clip. Resolves when the storing is over.
   * `model` is the model the clip is for: a shot it cannot take is not exported, and the clip
   * remembers it for the hand-off. With no model there is nothing to hold the clip to.
   */
  start(plan: LayoutExportPlan, madeFor?: { model: LayoutClipModel | null }): Promise<void>;
  /** Stops the making of a clip. Heard up to the moment the clip is on the page. */
  cancel(): void;
  /** Stores the clip that was made: for the retry after a failure. */
  store(): Promise<void>;
  /** For the E2E spec, whose browser holds no session to upload under. */
  useUploader(upload: LayoutUploader): void;
  /** Lets the clip go, with its object URLs. */
  reset(): void;
}

const uploaderFor = (accountId: string | null | undefined): LayoutUploader => async (file) => {
  // The upload client brings the browser's Supabase client with it: fetched only when a clip is stored.
  const { uploadMediaToTemporaryStorage } = await import('./temporary-media-upload');
  return (await uploadMediaToTemporaryStorage(file, accountId ? { userId: accountId } : {})).storagePath;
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

/** The files behind the clip on screen, and how far sending them has got. */
interface HeldClip {
  clip: Blob;
  firstFrame: Blob | null;
  lastFrame: Blob | null;
  /** Where each file was kept once it was sent: a second try sends only what is missing. */
  sent: { clip?: string; firstFrame?: string; lastFrame?: string };
  /** A record was asked for and its answer did not come back: it may have been made. */
  recordUnanswered: boolean;
}

export function createLayoutDeliver(options: LayoutDeliverOptions): LayoutDeliver {
  const { store, api, saves } = options;
  const loadExporter = options.loadExporter ?? (() => import('./layout-export'));
  const urls = options.urls ?? { create: (blob: Blob) => URL.createObjectURL(blob), revoke: (url: string) => URL.revokeObjectURL(url) };
  let upload = options.upload ?? uploaderFor(options.accountId);
  let source: LayoutCleanFrameSource | null = null;
  /** The making of a clip, for Cancel. */
  let making: AbortController | null = null;
  /** The storing of a clip: ended by another export or by letting the clip go, never by Cancel. */
  let storing: AbortController | null = null;
  // Object URLs cannot be read back into the bytes to upload.
  let held: HeldClip | null = null;

  const set = (patch: Partial<LayoutDeliverState>): void => store.setState({ deliver: { ...store.getState().deliver, ...patch } });
  const letGo = (clip: LayoutDeliveredClip | null): void => {
    if (!clip) return;
    for (const url of [clip.url, clip.firstFrameUrl, clip.lastFrameUrl]) if (url) urls.revoke(url);
  };

  const deliver: LayoutDeliver = {
    attachFrames(next) {
      source = next;
      // The view taken down (the studio left, a 3D context lost): nothing can draw the rest.
      if (!next) making?.abort();
    },
    frames: () => source,
    warm() {
      void loadExporter().catch(() => {});
    },
    useUploader(next) {
      upload = next;
    },
    reset() {
      making?.abort();
      storing?.abort();
      letGo(store.getState().deliver.clip);
      held = null;
      store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    },
    cancel() {
      making?.abort();
    },

    async start(plan, madeFor) {
      const opened = store.getState();
      if (layoutExportIsDrawing(opened)) return;
      const doc = opened.doc;
      if (!doc || !source || !opened.sceneId || !opened.shotId) return;
      const model = madeFor?.model ?? null;
      // The clip's own length and shape, held to what the model takes. The panel offers the change
      // that makes it fit and keeps Export from being pressed; this is the rule itself.
      if (model && layoutClipProblems({ duration: plan.endTime, fps: plan.fps, aspect: plan.aspect }, model).length > 0) return;
      // The clip that is there stays, stored or being stored, until this one is made: an export
      // that is cancelled, or fails, takes nothing away.
      const before = opened.deliver.clip;
      // A shot that is playing would move the clock under the frames being drawn.
      store.setState({ playing: false, deliver: { ...opened.deliver, phase: 'checking', done: 0, total: plan.frameCount } });
      // From the first moment, so a Cancel pressed while the encoder is still arriving is heard.
      const stop = new AbortController();
      making = stop;
      // The controller lets no edit through while this runs. A layout that is replaced whole (a
      // newer copy loaded), another shot opened, or a step left by any other way ends the export.
      const unwatch = store.subscribe((state) => {
        if (state.doc !== doc || state.sceneId !== opened.sceneId || state.shotId !== opened.shotId || state.mode !== opened.mode) stop.abort();
      });
      const over = (phase: LayoutDeliverState['phase']): void => {
        unwatch();
        if (making === stop) making = null;
        set({ phase, done: 0 });
      };

      let exporter: LayoutExporter;
      try {
        exporter = await loadExporter();
      } catch {
        return over(stop.signal.aborted ? 'cancelled' : 'failed');
      }
      if (stop.signal.aborted) return over('cancelled');
      const supported = await exporter.canExportLayoutClip(plan);
      if (stop.signal.aborted) return over('cancelled');
      if (!supported) return over('unsupported');
      set({ phase: 'drawing', done: 0, total: plan.frameCount });
      const outcome = await exporter.exportLayoutClip(source, plan, {
        signal: stop.signal,
        onProgress: (done, total) => set({ done, total }),
      });
      // Looked at here too, whatever the exporter answered: a cancel that landed as the last frame
      // went in is a cancel, and the finished file is dropped.
      if (stop.signal.aborted) return over('cancelled');
      if (!outcome.ok) return over(outcome.reason);
      unwatch();
      if (making === stop) making = null;
      // The new clip takes the old one's place: what was still being stored of the old is sent
      // and recorded no further.
      storing?.abort();
      letGo(before);
      held = { clip: outcome.clip, firstFrame: outcome.firstFrame, lastFrame: outcome.lastFrame, sent: {}, recordUnanswered: false };
      set({
        phase: 'ready',
        storing: 'idle',
        storeProblem: null,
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
          modelId: model?.id ?? null,
          sceneId: opened.sceneId,
          shotId: opened.shotId,
        },
      });
      // The clip plays and downloads while it is stored.
      await deliver.store();
    },

    async store() {
      const clip = store.getState().deliver.clip;
      const files = held;
      if (!clip || !files || store.getState().deliver.storing === 'storing') return;
      const stop = new AbortController();
      storing = stop;
      // Another export has begun, or the clip was let go: this one is sent and recorded no further.
      const replaced = (): boolean => stop.signal.aborted || store.getState().deliver.clip !== clip;
      set({ storing: 'storing', storeProblem: null, exportId: null });
      const failed = (storeProblem: LayoutDeliverState['storeProblem'] = null): void => {
        if (!replaced()) set({ storing: 'failed', storeProblem });
      };
      try {
        // The record names a version of the layout, so the layout is stored first, as it is now.
        const saved = await saves.ensureSaved();
        if (replaced()) return;
        // Not stored, or edited while it was being made or stored: no stored version is the clip's.
        if (!saved || store.getState().doc !== clip.doc) return void failed();
        const stem = clip.fileName.replace(/\.mp4$/, '');
        // Each file is sent once: a try that failed half-way left the others where they are.
        files.sent.clip ??= await upload(new File([files.clip], clip.fileName, { type: 'video/mp4' }));
        if (replaced()) return;
        if (files.firstFrame) files.sent.firstFrame ??= await upload(new File([files.firstFrame], `${stem}-first.png`, { type: 'image/png' }));
        if (replaced()) return;
        if (files.lastFrame) files.sent.lastFrame ??= await upload(new File([files.lastFrame], `${stem}-last.png`, { type: 'image/png' }));
        if (replaced()) return;
        // Read now, not before the files went up: a rename stored meanwhile is a later version of
        // the same document, and an edit is another document.
        const state = store.getState();
        if (state.doc !== clip.doc || state.layoutId === null) return void failed();
        const exported = (exportId: string): void => {
          files.recordUnanswered = false;
          set({ storing: 'stored', exportId });
        };
        if (files.recordUnanswered) {
          const found = await api.findExport(state.layoutId, files.sent.clip);
          if (replaced()) return;
          // Unreadable: recording again on a guess could leave two records of one clip.
          if (!found.ok) return void failed();
          if (found.exportId) return exported(found.exportId);
        }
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
          clipPath: files.sent.clip,
          clipContentType: 'video/mp4',
          clipBytes: clip.bytes,
          firstFramePath: files.sent.firstFrame ?? null,
          lastFramePath: files.sent.lastFrame ?? null,
        };
        files.recordUnanswered = true;
        const answer = await api.recordExport(state.layoutId, report);
        // Turned down is an answer: the record was not made.
        if (answer.ok || answer.reason !== 'failed') files.recordUnanswered = false;
        if (replaced()) return;
        if (!answer.ok) {
          // The staged clip is another layout's export (this layout became a copy after its clip
          // was recorded): a clip has one record, so the next try sends this layout files of its own.
          if (answer.reason === 'clipInUse') files.sent = {};
          return void failed(answer.reason === 'clipInUse' ? 'clipInUse' : null);
        }
        exported(answer.exportId);
      } catch {
        failed();
      } finally {
        if (storing === stop) storing = null;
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
