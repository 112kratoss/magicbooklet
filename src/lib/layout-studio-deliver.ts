// Makes the layout clip and hands it on: draw and encode (layout-export.ts, loaded here on demand),
// then store the layout, send the clip and its two stills up the ordinary upload path, and record
// the export, whose id is what the video creator opens on. One layout from the first frame to the
// last: the controller turns edits down while a clip is drawn, and a layout replaced under the
// export, or a step left, cancels it. A cancel holds to the end: nothing is kept, sent or recorded. No React, no three.js, no Mediabunny at
// module level: the studio's own chunk holds this file, and the encoder arrives when it is asked for.
import type { LayoutExportReport, LayoutStudioApi } from './layout-studio-api';
import type { LayoutClipModel } from './layout-deliver-models';
import { layoutClipProblems, planLayoutExport, type LayoutExportPlan } from './layout-export-plan';
import type { LayoutExportFailure } from './layout-projects';
import { layoutClipPlace } from './layout-film-frames';
import { createLayoutFilmSource, planLayoutFilmExport, type LayoutFilmSource } from './layout-film-source';
import { drawLayoutStoryboard, layoutStoryboard } from './layout-storyboard';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import {
  IDLE_LAYOUT_DELIVER,
  layoutExportIsDrawing,
  type LayoutDeliveredClip,
  type LayoutDeliverState,
  type LayoutStudioStore,
} from './layout-studio-store';
import { shotOf, type LayoutCleanFrameSource } from './layout-view-host';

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
  /** The wait before a clip for an agent is sent again. */
  pause?: (ms: number) => Promise<void>;
  /** Whose clips these are: they are not uploaded under a session another account has taken since. */
  accountId?: string | null;
  /** Object URLs, for a test without a browser. */
  urls?: { create(blob: Blob): string; revoke(url: string): void };
}

/** A clip to make for an agent: a shot of the stored version that is open, or a film of it, whose id stands where a shot's does. */
export interface LayoutAgentClip {
  sceneId: string;
  shotId: string;
  /** The version the open document is stored as. */
  docVersion: number;
  signal: AbortSignal;
  onProgress(done: number, total: number): void;
  /** The clip is drawn and only has to be sent: the layout is the creator's to change again. */
  onDrawn(): void;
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
   * remembers it for the hand-off. With no model there is nothing to hold the clip to. `filmId`
   * makes the clip of that film, with its cuts in it, in place of the open shot's.
   */
  start(plan: LayoutExportPlan, madeFor?: { model?: LayoutClipModel | null; filmId?: string | null }): Promise<void>;
  /** Stops the making of a clip. Heard up to the moment the clip is on the page. */
  cancel(): void;
  /** Stores the clip that was made: for the retry after a failure. */
  store(): Promise<void>;
  /**
   * Draws a shot for an agent and records the clip as an export of the version named. It touches
   * nothing of the creator's: not the step they are on, what they selected or the clip Deliver
   * holds; and a shot that is not the open one is put before the 3D view alone. The caller says
   * the clip is being drawn (`agentExport` in the store, which holds the layout still and shows the
   * view the clip's shot) until `onDrawn`, or until this ends without one.
   */
  makeForAgent(clip: LayoutAgentClip): Promise<{ ok: true; exportId: string } | { ok: false; reason: LayoutExportFailure }>;
  /**
   * A film's storyboard: one picture with a frame of every cut, as a PNG. Null where it cannot be
   * drawn (no such film, no view, a clip being drawn). `font` is the page's own, for its words.
   */
  storyboard(filmId: string, font?: string): Promise<{ picture: Blob; fileName: string } | null>;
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

/** How long a clip made for an agent waits before it is sent again: nobody is there to press "Try again". */
const AGENT_SEND_AGAIN_MS = [2_000, 8_000] as const;

export function createLayoutDeliver(options: LayoutDeliverOptions): LayoutDeliver {
  const { store, api, saves } = options;
  const loadExporter = options.loadExporter ?? (() => import('./layout-export'));
  const urls = options.urls ?? { create: (blob: Blob) => URL.createObjectURL(blob), revoke: (url: string) => URL.revokeObjectURL(url) };
  let upload = options.upload ?? uploaderFor(options.accountId);
  const pause = options.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let source: LayoutCleanFrameSource | null = null;
  /** The making of a clip, for Cancel. */
  let making: AbortController | null = null;
  /** The making of a clip for an agent, ended here only when there is no view left to draw it with. */
  let agentView: AbortController | null = null;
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
      if (!next) {
        making?.abort();
        agentView?.abort();
      }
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
      const filmId = madeFor?.filmId ?? null;
      // What the record names: the film where a shot's id goes, in the scene of its first cut.
      const place = layoutClipPlace(doc, filmId ?? opened.shotId);
      if (!place) return;
      // The clip's own length and shape, held to what the model takes. The panel offers the change
      // that makes it fit and keeps Export from being pressed; this is the rule itself.
      if (model && layoutClipProblems({ duration: filmId ? plan.durationS : plan.endTime, fps: plan.fps, aspect: plan.aspect }, model).length > 0) return;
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
      const film = filmId ? createLayoutFilmSource(source, doc, filmId) : null;
      if (filmId && !film) return over('failed');
      set({ phase: 'drawing', done: 0, total: plan.frameCount });
      const outcome = await exporter
        .exportLayoutClip(film ?? source, plan, {
          signal: stop.signal,
          onProgress: (done, total) => set({ done, total }),
        })
        .finally(() => film?.release());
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
        exportId: null, exportLayoutId: null,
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
          sceneId: place.sceneId,
          shotId: place.shotId,
          filmId,
        },
      });
      // The clip plays and downloads while it is stored.
      await deliver.store();
    },

    async storyboard(filmId, font) {
      const { doc, title, filmView } = store.getState();
      if (!doc || !source || layoutExportIsDrawing(store.getState())) return null;
      const board = layoutStoryboard(doc, filmId);
      if (!board) return null;
      // The film on screen is put down first and taken up again after: it holds the view on a shot
      // of its own, and would go on as if the view were still there.
      if (filmView) store.setState({ filmView: null });
      let canvas: HTMLCanvasElement | null = null;
      try {
        canvas = drawLayoutStoryboard(board, source, font ? { font } : {});
      } catch {
        // Said by the caller, who is answered null.
      } finally {
        if (filmView) store.setState({ filmView: { ...filmView, playing: false } });
      }
      const drawn = canvas;
      const picture = drawn && (await new Promise<Blob | null>((done) => drawn.toBlob(done, 'image/png')));
      return picture && { picture, fileName: layoutClipFileName(title).replace(/-layout\.mp4$/, '-storyboard.png') };
    },

    async makeForAgent({ sceneId, shotId, docVersion, signal, onProgress, onDrawn }) {
      const { doc, layoutId, title } = store.getState();
      const place = doc && layoutClipPlace(doc, shotId);
      const shot = shotOf({ doc, sceneId, shotId });
      if (!doc || !layoutId || !source || agentView) return { ok: false, reason: 'export_failed' };
      const film: LayoutFilmSource | null = place?.film ? createLayoutFilmSource(source, doc, shotId) : null;
      const plan = film ? planLayoutFilmExport(film.plan) : shot && planLayoutExport(shot);
      if (!plan) return { ok: false, reason: 'export_failed' };
      const view = new AbortController();
      agentView = view;
      // One signal for both ends, joined by hand: `AbortSignal.any` is newer than the encoder in Safari.
      signal.addEventListener('abort', () => view.abort(), { once: true });
      if (signal.aborted) view.abort();
      const stop = view.signal;
      let replaced = false;
      /** Why it ended, where it was ended: by the person, or by the studio being left. */
      const ended = (otherwise: LayoutExportFailure): { ok: false; reason: LayoutExportFailure } => ({
        ok: false,
        reason: signal.aborted ? 'stopped' : view.signal.aborted && !replaced ? 'editor_gone' : otherwise,
      });
      /** What is waited for, or a throw as soon as the person stops it: an upload cannot be called back. */
      const orStopped = <T>(work: Promise<T>): Promise<T> =>
        Promise.race([
          work,
          new Promise<never>((_, reject) => {
            if (signal.aborted) reject(signal.reason);
            signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          }),
        ]);
      let made: Extract<Awaited<ReturnType<LayoutExporter['exportLayoutClip']>>, { ok: true }>;
      // The view is on this shot already and lets nothing be taken hold of (`stateForView` in the
      // store), and the controller lets no edit through. A layout replaced whole ends it.
      const unwatch = store.subscribe((state) => {
        if (state.doc === doc) return;
        replaced = true;
        view.abort();
      });
      try {
        const exporter = await loadExporter();
        if (stop.aborted) return ended('export_failed');
        const outcome = await exporter.exportLayoutClip(film ?? source, plan, { signal: stop, onProgress });
        if (stop.aborted) return ended('export_failed');
        if (!outcome.ok) return { ok: false, reason: outcome.reason === 'unsupported' ? 'unsupported' : 'export_failed' };
        made = outcome;
      } catch {
        return ended('export_failed');
      } finally {
        film?.release();
        unwatch();
        if (agentView === view) agentView = null;
      }
      onDrawn();

      // From here the clip needs no view, and the creator may go on: it is of the version it was drawn from.
      const stem = layoutClipFileName(title).replace(/\.mp4$/, '');
      const sent: HeldClip['sent'] = {};
      for (let tries = 0; ; tries++) {
        try {
          sent.clip ??= await orStopped(upload(new File([made.clip], `${stem}.mp4`, { type: 'video/mp4' })));
          if (made.firstFrame) sent.firstFrame ??= await orStopped(upload(new File([made.firstFrame], `${stem}-first.png`, { type: 'image/png' })));
          if (made.lastFrame) sent.lastFrame ??= await orStopped(upload(new File([made.lastFrame], `${stem}-last.png`, { type: 'image/png' })));
          // Sent again as it is: a clip recorded already is answered with the record it has.
          const answer = await orStopped(api.recordExport(layoutId, {
            docVersion,
            sceneId,
            shotId,
            durationS: plan.durationS,
            fps: plan.fps,
            aspect: plan.aspect,
            width: plan.width,
            height: plan.height,
            frameCount: made.frames,
            clipPath: sent.clip,
            clipContentType: 'video/mp4',
            clipBytes: made.clip.size,
            firstFramePath: sent.firstFrame ?? null,
            lastFramePath: sent.lastFrame ?? null,
          }));
          if (answer.ok) return { ok: true, exportId: answer.exportId };
          if (answer.reason !== 'failed') return ended('store_failed');
        } catch {
          // Stopped, or a file that did not go, which is sent again below.
        }
        const wait = AGENT_SEND_AGAIN_MS[tries];
        if (signal.aborted || wait === undefined) return ended('store_failed');
        await orStopped(pause(wait)).catch(() => {});
        if (signal.aborted) return ended('stopped');
      }
    },

    async store() {
      const clip = store.getState().deliver.clip;
      const files = held;
      if (!clip || !files || store.getState().deliver.storing === 'storing') return;
      const stop = new AbortController();
      storing = stop;
      // Another export has begun, or the clip was let go: this one is sent and recorded no further.
      const replaced = (): boolean => stop.signal.aborted || store.getState().deliver.clip !== clip;
      set({ storing: 'storing', storeProblem: null, exportId: null, exportLayoutId: null });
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
        const recordedFor = state.layoutId;
        const exported = (exportId: string): void => {
          files.recordUnanswered = false;
          set({ storing: 'stored', exportId, exportLayoutId: recordedFor });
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
 * `layoutFilm` says the clip has cuts in it, which the prompt's opening lines then tell the model.
 */
export function layoutHandOffAddress(input: { exportId: string; layoutId: string; modelId: string | null; aspect: string | null; film?: boolean }): string {
  const params = new URLSearchParams({ layout: input.exportId, layoutOf: input.layoutId, ...(input.film ? { layoutFilm: '1' } : {}) });
  if (input.modelId) params.set('model', input.modelId);
  if (input.aspect) params.set('aspectRatio', input.aspect);
  return `/create-video?${params.toString()}`;
}
