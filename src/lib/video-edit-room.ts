/** Puts an open edit together: its document, player, files, saves and what is made for it, and takes it all down again. */
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import { createGenerationIdempotencyKey } from './generation-idempotency-client';
import { isAmbiguousWebStartFailure, requestWebGenerationStart, WebCatalogRequestError } from './generation-model-client';
import { announceGenerationFollowedOnPage, announceGenerationLeftOnPage, announceGenerationSettledOnPage, announceGenerationStarted } from './generation-status-client';
import { createLayoutSessionFetch, type LayoutSession } from './layout-session-fetch';
import { uploadMediaToTemporaryStorage } from './temporary-media-upload';
import { editPlanOf, fileOfRoom, type EditRoom } from './use-video-edit';
import { createEditApi, type EditApi } from './video-edit-api';
import { VIDEO_EDIT_LIMITS, sourceKey } from './video-edit-doc';
import { createEditFiles } from './video-edit-files';
import { createEditFilming } from './video-edit-filming-run';
import { editLeaves } from './video-edit-leaving';
import { createEditLibrary } from './video-edit-library';
import { createEditLookMaker } from './video-edit-look';
import type { EditSoundAsk } from './video-edit-made-sounds';
import { settleSource } from './video-edit-ops';
import { createEditPainter } from './video-edit-paint';
import { createEditPlayer } from './video-edit-player';
import { createEditSaves } from './video-edit-saves';
import { createEditMaking } from './video-edit-sound-run';
import { createEditSources } from './video-edit-sources';
import type { StartAnswer } from './video-edit-starts';
import { createEditStrips } from './video-edit-strips';
import { createEditStudio } from './video-edit-studio';
import type { StoredVideoEdit } from './video-edits';

export interface OpenRoom extends EditRoom {
  /** Reads the edit's clips and follows its changes. Until then nothing happens in it: React may make a room and never show it. */
  begin(): void;
  dispose(): void;
}

const media = () => import('./video-edit-media');

/**
 * The site says when a creation is ready, in a notice that would cover the row. The shot says it here,
 * so the site is told this page is watching. A run that failed gave its credits back.
 */
function sayFilming(id: string, state: 'following' | 'ready' | 'failed' | 'left'): void {
  if (state === 'following') announceGenerationFollowedOnPage(id);
  else if (state === 'left') announceGenerationLeftOnPage(id);
  else announceGenerationSettledOnPage({ id, status: state === 'ready' ? 'succeeded' : 'failed' });
  if (state === 'failed') window.dispatchEvent(new Event('credits_updated'));
}

/** Sends what is paid for, and says what came of it in the few ways the editor acts on. */
async function sendStart(start: () => Promise<{ generationId: string | null; remainingCredits: number }>): Promise<StartAnswer> {
  try {
    const started = await start();
    announceGenerationStarted();
    // What is left is shown at once, in the top bar and in the form.
    window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: started.remainingCredits } }));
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

/** A sound's start, refused in the words the site's own starts are: an answer that says neither yes nor no may have begun. */
async function startSound(api: EditApi, ask: EditSoundAsk, shownCredits: number, key: string) {
  const answer = await api.startSound(ask, shownCredits, key);
  if (answer.ok && typeof answer.body.generationId === 'string') return answer.body;
  if (answer.ok) throw new WebCatalogRequestError('', 502);
  const { error, fieldErrors } = answer.body as { error?: unknown; fieldErrors?: Record<string, unknown> };
  const [said] = [...Object.values(fieldErrors ?? {}), error].filter((message) => typeof message === 'string');
  throw new WebCatalogRequestError(said ?? '', answer.status, answer.code ?? undefined);
}

export function openEditRoom({ edit, session, onLost }: { edit: StoredVideoEdit; session: LayoutSession; onLost: (what: 'shot' | 'sound') => void }): OpenRoom {
  const userId = session.user.id;
  const requests = createLayoutSessionFetch(session);
  const api = createEditApi(requests.fetch);
  const library = createEditLibrary(requests.fetch);
  const files = createEditFiles(userId, VIDEO_EDIT_LIMITS.fileNameLength);
  const sources = createEditSources({ library, files, media, onFilming: sayFilming });
  const studio = createEditStudio(edit.doc);
  const siteFamily = getComputedStyle(document.body).fontFamily;
  const painter = createEditPainter(createEditLookMaker(), siteFamily);
  const player = createEditPlayer({ sources, painter });
  const strips = createEditStrips(sources, media);
  const saves = createEditSaves({ api, studio, id: edit.id, docVersion: edit.docVersion });
  let left = false;
  const filming = createEditFilming({
    studio,
    sources,
    picture: async (doc, edge) => (await media()).edgePicture(doc, edge, fileOfRoom({ sources })),
    upload: async (picture) => {
      const { signedUrl, storagePath } = await uploadMediaToTemporaryStorage(picture, { userId });
      return { url: signedUrl, storagePath };
    },
    send: (run, key) => sendStart(() => requestWebGenerationStart(run, { idempotencyKey: key, fetcher: requests.fetch as typeof fetch })),
    started: (outcome) => {
      if (outcome === 'lost') {
        onLost('shot');
        return;
      }
      // Stored at once: a shot that is paid for is in the edit even if the page goes now.
      void saves.flush();
      if (left) return;
      const { doc, selection } = studio.getState();
      const placed = editPlanOf(doc).shots.find(({ shot }) => shot.id === selection?.id);
      if (placed && !player.getState().playing) player.seek(placed.start);
    },
    newKey: () => createGenerationIdempotencyKey('video'),
  });
  const making = createEditMaking({
    studio,
    prices: async () => {
      const answer = await api.soundPrices();
      return answer.ok ? answer.body.prices ?? null : null;
    },
    send: (ask, shownCredits, key) => sendStart(() => startSound(api, ask, shownCredits, key)),
    started: (outcome) => (outcome === 'lost' ? onLost('sound') : void saves.flush()),
    newKey: () => createGenerationIdempotencyKey('sound'),
  });

  let shown = edit.doc;
  const follow = () => {
    const { doc, selection } = studio.getState();
    player.hold(selection?.kind === 'text' || selection?.kind === 'layer' ? selection.id : null);
    if (doc === shown) return;
    shown = doc;
    player.setDoc(doc);
  };
  /** A film is cut by as many pictures a second as its first clip was filmed at, until somebody says otherwise. */
  let rating = false;
  const rateBy = async (file: Blob) => {
    if (rating || shown.rate) return;
    rating = true;
    const rate = await media().then(({ clipRate }) => clipRate(file)).catch(() => null);
    rating = false;
    if (rate && !left) saves.learn(() => studio.correct((doc) => (doc.rate ? doc : { ...doc, rate })));
  };
  const read = (key: string) => {
    const source = [...shown.shots, ...shown.layers, ...shown.sounds].find((item) => sourceKey(item.source) === key)?.source;
    const state = source && sources.get(source);
    if (state?.state !== 'ready' || state.seconds <= 0) return;
    saves.learn(() => studio.correct((doc) => settleSource(doc, key, state.seconds)));
    const first = shown.shots.find(({ media: kind }) => kind === 'clip');
    if (first && sourceKey(first.source) === key) void rateBy(state.file);
  };
  let offs: Array<() => void> = [];

  return {
    id: edit.id, studio, saves, player, sources, strips, library, files, filming, making, api, requests, siteFamily, media,
    known(doc) {
      const told = [...doc.shots, ...doc.layers, ...doc.sounds].reduce((now, { source }) => {
        const state = sources.get(source);
        return state.state === 'ready' && state.seconds > 0 ? settleSource(now, sourceKey(source), state.seconds) : now;
      }, doc);
      return told.rate || !shown.rate ? told : { ...told, rate: shown.rate };
    },
    begin() {
      if (offs.length > 0) return;
      offs = [studio.subscribe(follow), sources.subscribe(read)];
      player.setDoc(shown);
    },
    dispose() {
      left = true;
      offs[0]?.();
      player.dispose();
      strips.dispose();
      // What is on its way is paid for: what a shot starts from stays until it is in the edit, and stored.
      const stored = saves.flush(true).then(() => Promise.all([filming.settled(), making.settled()])).then(() => saves.flush(true));
      editLeaves(edit.id, stored.finally(() => {
        offs[1]?.();
        saves.dispose();
        sources.dispose();
        painter.dispose();
      }));
    },
  };
}
