/**
 * Sends one new shot to be filmed and puts it in the edit: the pictures it starts and ends on are taken and
 * uploaded, the run is sent at the price that was shown, and what comes back takes its place at once, still
 * being filmed. How a start is paid for once, whatever answer comes, is video-edit-starts.ts. Nothing is sent
 * that would not fit in the film.
 */
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import { inTime } from './video-edit-api';
import type { VideoEditChange } from './video-edit-change';
import { forwards, type VideoEditDoc, type VideoEditSource } from './video-edit-doc';
import { filmPictureDoc, filmRun, filmSkip, nearestLength, type FilmAsk, type FilmKind, type FilmPicture } from './video-edit-filming';
import { addFilmedShot, addTake, refilmShot } from './video-edit-ops';
import { asSeen, type EditSources } from './video-edit-sources';
import { NOBODY, createEditStarts, type EditStarts, type StartAnswer, type StartKeeper, type StartOutcome, type StartState, type StartTrouble } from './video-edit-starts';
import { sameSelection, type EditSelection, type EditStudio } from './video-edit-studio';

/** Where a new shot goes: for a gap, `shotId` is the shot before it and `nextId` the one after. */
export interface FilmPlace {
  kind: FilmKind;
  shotId: string;
  nextId: string | null;
  /** The shot this one is filmed in place of: it was asked for before and never made. */
  insteadOf?: string;
}

/** One that failed is known by itself: the shots beside it may be others by now. */
export const sameFilmPlace = (one: FilmPlace | null, other: FilmPlace): boolean => (
  one !== null && one.insteadOf === other.insteadOf && (one.insteadOf !== undefined || (one.kind === other.kind && one.shotId === other.shotId))
);

/** `picture`: the pictures could not be taken or uploaded, so nothing was sent. */
export type FilmTrouble = StartTrouble | { why: 'picture' };

export interface FilmState extends StartState<FilmPlace, FilmTrouble> {
  /** Takes nobody has chosen for or against yet, by their shot. */
  fresh: ReadonlyMap<string, string>;
}

/** What is sent for one shot, and how long the shot will be. */
export interface FilmSent {
  run: CatalogGenerationRequestPayload;
  seconds: number;
}

export interface EditFilming extends Pick<EditStarts<FilmPlace, unknown, FilmTrouble>, 'subscribe' | 'again' | 'leave' | 'forget' | 'settled' | 'letGo'> {
  getState(): FilmState;
  /** `priced` adds the price that was shown. Resolves true once the shot is in the edit. */
  film(place: FilmPlace, ask: FilmAsk, priced: (run: CatalogGenerationRequestPayload) => CatalogGenerationRequestPayload): Promise<boolean>;
  /** A choice was made between two takes. */
  decided(shotId: string): void;
}

export interface FilmingDeps {
  studio: EditStudio;
  sources: EditSources;
  /** The first or last picture of an edit of one shot. */
  picture: (doc: VideoEditDoc, edge: 'first' | 'last') => Promise<Blob | null>;
  upload: (picture: File) => Promise<FilmPicture>;
  send: (run: CatalogGenerationRequestPayload, key: string) => Promise<StartAnswer>;
  /** `shotId`: the shot that was put in, where it is now the one that is chosen. */
  started: (outcome: StartOutcome, shotId: string | null) => void;
  newKey: () => string;
  /** Whether somebody is writing in a field: whatever they stand on, nothing is chosen from under them. */
  isWriting?: () => boolean;
  keeper?: StartKeeper<FilmPlace, FilmSent>;
}

/** No clip takes longer than this to come, and no picture to be taken and stored, before the press is given up. */
const WAIT_FOR_CLIP_MS = 120_000;
const WAIT_FOR_PICTURE_MS = 90_000;

export function createEditFilming({ studio, sources, picture, upload, send, started, newKey, isWriting = () => false, keeper }: FilmingDeps): EditFilming {
  /** What was chosen at the press. The new shot is chosen in its place only where the person still stands there. */
  let stood: EditSelection = null;
  let chosen: string | null = null;
  const put = ({ kind, shotId, insteadOf }: FilmPlace, seconds: number, creationId: string): boolean => {
    const { doc, selection } = studio.getState();
    const stays = !sameSelection(stood, selection) || isWriting();
    const change = (make: (now: VideoEditDoc) => VideoEditChange): boolean => {
      const placed = studio.change(make, stays ? { select: selection } : {});
      chosen = placed && !stays ? studio.getState().selection?.id ?? null : null;
      return placed;
    };
    if (kind === 'take') {
      const kept = change((now) => addTake(now, shotId, creationId));
      if (kept) show(new Map(state.fresh).set(shotId, creationId));
      return kept;
    }
    // Where the shot it follows was taken out meanwhile, it goes to the end: it is paid for.
    const isThere = (id: string | undefined) => doc.shots.some((shot) => shot.id === id);
    if (insteadOf && isThere(insteadOf)) return change((now) => refilmShot(now, insteadOf, creationId, seconds, filmSkip(kind)));
    const after = isThere(shotId) ? shotId : null;
    return change((now) => addFilmedShot(now, after, creationId, seconds, filmSkip(kind)));
  };
  const starts = createEditStarts<FilmPlace, FilmSent, FilmTrouble>({
    send: ({ run }, key) => send(run, key),
    put: (place, { seconds }, creationId) => put(place, seconds, creationId),
    started: (outcome) => started(outcome, outcome === 'placed' ? chosen : null),
    newKey,
    keeper,
  });
  let state: FilmState = { ...starts.getState(), fresh: new Map() };
  const listeners = new Set<() => void>();
  const show = (fresh: FilmState['fresh']) => {
    state = { ...starts.getState(), fresh };
    for (const listener of listeners) listener();
  };
  starts.subscribe(() => show(state.fresh));

  /** One uploaded picture of a shot's edge, or null where it could not be had. */
  const take = async (doc: VideoEditDoc, shotId: string, kind: FilmKind, edge: 'first' | 'last'): Promise<FilmPicture | null> => {
    const source: VideoEditSource | undefined = doc.shots.find((shot) => shot.id === shotId)?.source;
    if (!source) return null;
    const ready = asSeen(await inTime(WAIT_FOR_CLIP_MS, () => sources.settled(kind === 'take' ? forwards(source) : source)));
    if (ready.state !== 'ready') return null;
    return inTime(WAIT_FOR_PICTURE_MS, async () => {
      // As the shot is now: a clip that has only just come may have said it is shorter than was thought.
      const now = studio.getState().doc.shots.some((shot) => shot.id === shotId) ? studio.getState().doc : doc;
      const image = await picture(filmPictureDoc(now, shotId, kind, ready), edge);
      return image && upload(new File([image], `${edge === 'last' ? 'start' : kind === 'take' ? 'start' : 'end'}.png`, { type: 'image/png' }));
    });
  };

  const prepare = async (where: FilmPlace, ask: FilmAsk, priced: (run: CatalogGenerationRequestPayload) => CatalogGenerationRequestPayload) => {
    const { doc } = studio.getState();
    const seconds = nearestLength(ask.model, ask.seconds);
    const fits = ask.kind === 'take'
      ? addTake(doc, where.shotId, NOBODY)
      : where.insteadOf ? refilmShot(doc, where.insteadOf, NOBODY, seconds, filmSkip(ask.kind)) : addFilmedShot(doc, where.shotId, NOBODY, seconds, filmSkip(ask.kind));
    if (!fits.ok) return { trouble: { why: 'room' as const, refusal: fits.why } };
    const [start, end] = await Promise.all([
      ask.fromPicture ? take(doc, where.shotId, ask.kind, ask.kind === 'take' ? 'first' : 'last') : null,
      ask.kind === 'gap' && where.nextId ? take(doc, where.nextId, ask.kind, 'first') : null,
    ]).catch(() => [null, null]);
    if ((ask.fromPicture && !start) || (ask.kind === 'gap' && !end)) return { trouble: { why: 'picture' as const } };
    return { run: { run: priced(filmRun(ask, start, end)), seconds } };
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    film(where, ask, priced) {
      if (!starts.getState().starting) stood = studio.getState().selection;
      return starts.start(where, () => prepare(where, ask, priced));
    },
    again() {
      if (!starts.getState().starting) stood = studio.getState().selection;
      return starts.again();
    },
    leave: starts.leave,
    settled: starts.settled,
    forget: starts.forget,
    letGo: starts.letGo,
    decided(shotId) {
      if (!state.fresh.has(shotId)) return;
      const fresh = new Map(state.fresh);
      fresh.delete(shotId);
      show(fresh);
    },
  };
}
