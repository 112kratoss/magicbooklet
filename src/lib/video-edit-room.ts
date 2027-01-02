/** Puts an open edit together: its document, player, files, saves and what is made for it, and takes it all down again. */
import { createGenerationIdempotencyKey } from './generation-idempotency-client';
import { announceGenerationFollowedOnPage, announceGenerationLeftOnPage, announceGenerationSettledOnPage } from './generation-status-client';
import { createLayoutSessionFetch, type LayoutSession } from './layout-session-fetch';
import { uploadMediaToTemporaryStorage } from './temporary-media-upload';
import { editPlanOf, fileOfRoom, type EditRoom } from './use-video-edit';
import { createEditApi } from './video-edit-api';
import { VIDEO_EDIT_LIMITS, sourceKey, type VideoEditDoc } from './video-edit-doc';
import { createEditFiles } from './video-edit-files';
import { createEditFilming } from './video-edit-filming-run';
import { createEditLibrary } from './video-edit-library';
import { createEditLookMaker } from './video-edit-look';
import { settleSources } from './video-edit-ops';
import { createEditPainter } from './video-edit-paint';
import { createEditPlayer } from './video-edit-player';
import { createEditSaves, editIsHeldBack } from './video-edit-saves';
import { sendShot, sendSound } from './video-edit-send';
import { createEditMaking } from './video-edit-sound-run';
import { createEditSources } from './video-edit-sources';
import { createStartKeeper } from './video-edit-start-keeper';
import type { StartAnswer } from './video-edit-starts';
import { createEditStrips } from './video-edit-strips';
import { createEditStudio } from './video-edit-studio';
import type { StoredVideoEdit } from './video-edits';

export interface OpenRoom extends EditRoom {
  /** Reads the edit's clips and follows its changes. Until then nothing happens in it: React may make a room and never show it. */
  begin(): void;
  /** Takes it down. Resolves once what was left of it to do is done: its last save, and a start that was on its way. */
  dispose(): Promise<void>;
  /** The edit is open anew: whatever is still to come of this room keeps its hands off it. */
  letGo(): void;
}

/** Somebody is writing: in a field of the page, or in one of a dialog over it. */
function isWriting(): boolean {
  const at = document.activeElement;
  return at instanceof HTMLElement && (at.isContentEditable || at.matches('textarea, input:not([type]), input[type="text"], input[type="search"]'));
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

/** What an edit pays for, one start at a time. */
type PaidKind = 'shot' | 'sound';
/** What a page that was left has to tell: what was paid for and is not in the edit, a start that was never sent, and changes that could not be stored. */
export type LostFromEdit = PaidKind | 'unsent' | 'changes';

/** Every creation an edit holds: of a shot, each of its takes, the one in use among them. */
const creationsIn = ({ shots, layers, sounds }: VideoEditDoc): Set<string> => new Set([
  ...shots.flatMap(({ takes }) => takes),
  ...[...layers, ...sounds].flatMap(({ source }) => (source.kind === 'creation' ? [source.id] : [])),
]);

export function openEditRoom({ edit, session, onLost }: { edit: StoredVideoEdit; session: LayoutSession; onLost: (what: LostFromEdit) => void }): OpenRoom {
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
  let isLetGo = false;
  // By the answer, not by how the save stands once the page goes: one that was still on its way when
  // somebody left, unasked, may have failed while the next page was loading.
  let isLeftUnsaved = false;
  // It is about what was held back then. Where the page stayed, and that was stored, a later one is told of.
  saves.subscribe(() => {
    if (!editIsHeldBack(saves.getState())) isLeftUnsaved = false;
  });
  /** What was paid for from this page, by the creation it began. */
  const paid = new Map<string, PaidKind>();
  const payFor = async (kind: PaidKind, start: Promise<StartAnswer>): Promise<StartAnswer> => {
    const answer = await start;
    if (answer.ok && answer.creationId) paid.set(answer.creationId, kind);
    return answer;
  };
  /** One that was not made, and gave its credits back, or that was taken out of the library since. Of one nobody has asked about yet, this is not known. */
  const isInNoLibrary = (id: string): boolean => {
    const creation = sources.heard(id);
    return creation === null || creation?.state === 'failed' || creation?.state === 'gone';
  };
  /** The kinds of it that are in the edit here, and not in the one the server holds. */
  const paidAndNotStored = (): Set<PaidKind> => {
    const here = creationsIn(studio.getState().doc);
    const stored = creationsIn(saves.getStored());
    return new Set([...paid].flatMap(([id, kind]) => (here.has(id) && !stored.has(id) && !isInNoLibrary(id) ? [kind] : [])));
  };
  const filming = createEditFilming({
    studio,
    sources,
    picture: async (doc, edge) => (await media()).edgePicture(doc, edge, fileOfRoom({ sources })),
    upload: async (picture) => {
      const { signedUrl, storagePath } = await uploadMediaToTemporaryStorage(picture, { userId });
      return { url: signedUrl, storagePath };
    },
    send: (run, key) => payFor('shot', sendShot(requests.fetch, run, key)),
    keeper: createStartKeeper('shot', edit.id, userId),
    isWriting,
    started: (outcome, shotId) => {
      if (outcome !== 'placed') {
        onLost(outcome === 'lost' ? 'shot' : 'unsent');
        return;
      }
      // Stored at once: a shot that is paid for is in the edit even if the page goes now.
      void saves.flush();
      if (left || !shotId || player.getState().playing) return;
      const placed = editPlanOf(studio.getState().doc).shots.find(({ shot }) => shot.id === shotId);
      if (placed) player.seek(placed.start);
    },
    newKey: () => createGenerationIdempotencyKey('video'),
  });
  const making = createEditMaking({
    studio,
    prices: async () => {
      const answer = await api.soundPrices();
      return answer.ok ? answer.body.prices ?? null : null;
    },
    send: (ask, shownCredits, key) => payFor('sound', sendSound(api, ask, shownCredits, key)),
    keeper: createStartKeeper('sound', edit.id, userId),
    isWriting,
    started: (outcome) => (outcome === 'placed' ? void saves.flush() : onLost(outcome === 'lost' ? 'sound' : 'unsent')),
    newKey: () => createGenerationIdempotencyKey('sound'),
  });

  /** How long each clip and sound of a document really is, where its file is here. */
  const settled = (doc: VideoEditDoc): VideoEditDoc => {
    const seconds = new Map<string, number>();
    for (const { source } of [...doc.shots, ...doc.layers, ...doc.sounds]) {
      const state = sources.get(source);
      if (state.state === 'ready' && state.seconds > 0) seconds.set(sourceKey(source), state.seconds);
    }
    return settleSources(doc, (key) => seconds.get(key) ?? null);
  };
  /** Tells the edit what its files say of themselves: also of what came back by Undo or Redo, after its file had come. */
  const settle = () => saves.learn(() => studio.correct(settled));

  let shown = edit.doc;
  const follow = () => {
    const { doc, selection } = studio.getState();
    player.hold(selection?.kind === 'text' || selection?.kind === 'layer' ? selection.id : null);
    if (doc === shown) return;
    shown = doc;
    player.setDoc(doc);
    // This is heard again if anything was learned of it, and then there is nothing left to learn.
    settle();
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
    settle();
    const first = shown.shots.find(({ media: kind }) => kind === 'clip');
    if (first && sourceKey(first.source) === key) void rateBy(state.file);
  };
  let offs: Array<() => void> = [];

  return {
    id: edit.id, studio, saves, player, sources, strips, library, files, filming, making, api, requests, siteFamily, media,
    known(doc) {
      const told = settled(doc);
      return told.rate || !shown.rate ? told : { ...told, rate: shown.rate };
    },
    begin() {
      if (offs.length > 0) return;
      offs = [studio.subscribe(follow), sources.subscribe(read)];
      player.setDoc(shown);
    },
    leaveUnsaved() {
      isLeftUnsaved = true;
    },
    async dispose() {
      left = true;
      offs[0]?.();
      player.dispose();
      strips.dispose();
      try {
        // What is on its way is paid for: what a shot starts from stays until it is in the edit, and stored.
        await saves.flush(true);
        await Promise.all([filming.settled(), making.settled()]);
        const isStored = await saves.flush(true);
        if (isStored || saves.getState() === 'gone') return;
        if (!isLeftUnsaved && !isLetGo) onLost('changes');
        // Told to whoever was asked as well, and over the edit opened anew: the question speaks of changes,
        // and does not say that what was paid for is in the library.
        for (const kind of paidAndNotStored()) onLost(kind);
      } finally {
        offs[1]?.();
        saves.dispose();
        sources.dispose();
        painter.dispose();
      }
    },
    letGo() {
      isLetGo = true;
      filming.letGo();
      making.letGo();
      saves.dispose();
    },
  };
}
