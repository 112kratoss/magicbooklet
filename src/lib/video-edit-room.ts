/** Puts an open edit together: its document, player, files, saves and filming, and takes it all down again. */
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import { createGenerationIdempotencyKey } from './generation-idempotency-client';
import { isAmbiguousWebStartFailure, requestWebGenerationStart, WebCatalogRequestError } from './generation-model-client';
import { announceGenerationStarted } from './generation-status-client';
import { createLayoutSessionFetch, type LayoutSession } from './layout-session-fetch';
import { uploadMediaToTemporaryStorage } from './temporary-media-upload';
import type { EditRoom } from './use-video-edit';
import { createEditApi } from './video-edit-api';
import { VIDEO_EDIT_LIMITS, type VideoEditSource } from './video-edit-doc';
import { createEditFiles } from './video-edit-files';
import { createEditFilming, type FilmSendAnswer } from './video-edit-filming-run';
import { createEditLibrary } from './video-edit-library';
import { createEditLookMaker } from './video-edit-look';
import { settleSource } from './video-edit-ops';
import { createEditPainter } from './video-edit-paint';
import { createEditPlayer } from './video-edit-player';
import { createEditSaves } from './video-edit-saves';
import { createEditSources } from './video-edit-sources';
import { createEditStrips } from './video-edit-strips';
import { createEditStudio } from './video-edit-studio';
import type { StoredVideoEdit } from './video-edits';

export interface OpenRoom extends EditRoom {
  dispose(): void;
}

const media = () => import('./video-edit-media');

/** Sends a run as the site's own creators do, and says what came of it in the few ways the editor acts on. */
async function sendRun(run: CatalogGenerationRequestPayload, key: string, fetcher: typeof fetch): Promise<FilmSendAnswer> {
  try {
    const started = await requestWebGenerationStart(run, { idempotencyKey: key, fetcher });
    announceGenerationStarted();
    window.dispatchEvent(new Event('credits_updated'));
    return { ok: true, creationId: started.generationId };
  } catch (error) {
    if (isAmbiguousWebStartFailure(error)) return { ok: false, why: 'unsure', message: '' };
    const code = error instanceof WebCatalogRequestError ? error.code : undefined;
    const message = error instanceof Error && error.message ? error.message : 'It did not start, and nothing was charged.';
    if (code === 'insufficient_credits') window.dispatchEvent(new Event('credits_updated'));
    return {
      ok: false,
      why: code === 'insufficient_credits' ? 'credits' : code === 'cost_changed' ? 'price' : code === 'CATALOG_CHANGED' || code === 'MODEL_UNAVAILABLE' ? 'models' : 'refused',
      message,
    };
  }
}

export function openEditRoom({ edit, session, onLost }: { edit: StoredVideoEdit; session: LayoutSession; onLost: () => void }): OpenRoom {
  const userId = session.user.id;
  const requests = createLayoutSessionFetch(session);
  const api = createEditApi(requests.fetch);
  const library = createEditLibrary(requests.fetch);
  const files = createEditFiles(userId, VIDEO_EDIT_LIMITS.fileNameLength);
  const sources = createEditSources({ library, files });
  const studio = createEditStudio(edit.doc);
  const siteFamily = getComputedStyle(document.body).fontFamily;
  const painter = createEditPainter(createEditLookMaker(), siteFamily);
  const player = createEditPlayer({ sources, painter });
  const strips = createEditStrips(sources, media);
  const saves = createEditSaves({ api, studio, id: edit.id, docVersion: edit.docVersion });
  const fileOf = (source: VideoEditSource) => {
    const state = sources.get(source);
    return state.state === 'ready' ? state : null;
  };
  const filming = createEditFilming({
    studio,
    sources,
    picture: async (doc, edge) => (await media()).edgePicture(doc, edge, fileOf),
    upload: async (picture) => {
      const { signedUrl, storagePath } = await uploadMediaToTemporaryStorage(picture, { userId });
      return { url: signedUrl, storagePath };
    },
    send: (run, key) => sendRun(run, key, requests.fetch as typeof fetch),
    started: (outcome) => {
      // Stored at once: a shot that is paid for is in the edit even if the page goes now.
      if (outcome === 'placed') void saves.flush();
      else onLost();
    },
    newKey: () => createGenerationIdempotencyKey('video'),
  });

  player.setDoc(edit.doc);
  let shown = edit.doc;
  const offStudio = studio.subscribe(() => {
    const { doc } = studio.getState();
    if (doc === shown) return;
    shown = doc;
    player.setDoc(doc);
  });
  const offSources = sources.subscribe((id) => {
    const source = [...shown.shots, ...shown.layers, ...shown.sounds].find((item) => item.source.id === id)?.source;
    const state = source && sources.get(source);
    if (state?.state === 'ready' && state.seconds > 0) studio.correct((doc) => settleSource(doc, id, state.seconds));
  });

  return {
    id: edit.id, studio, saves, player, sources, strips, library, files, filming, api, requests, siteFamily, media,
    dispose() {
      offStudio();
      offSources();
      player.dispose();
      strips.dispose();
      sources.dispose();
      painter.dispose();
      void saves.flush(true).finally(() => saves.dispose());
    },
  };
}
