/**
 * Sends one new shot to be filmed and puts it in the edit: the pictures it starts and ends on are taken and
 * uploaded, the run is sent at the price that was shown, and what comes back takes its place at once, still
 * being filmed. How a start is paid for once, whatever answer comes, is video-edit-starts.ts. Nothing is sent
 * that would not fit in the film.
 */
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import { forwards, type VideoEditDoc, type VideoEditSource } from './video-edit-doc';
import { filmPictureDoc, filmRun, filmSkip, nearestLength, type FilmAsk, type FilmKind, type FilmPicture } from './video-edit-filming';
import { addFilmedShot, addTake, refilmShot } from './video-edit-ops';
import type { EditSources } from './video-edit-sources';
import { NOBODY, createEditStarts, type EditStarts, type StartAnswer, type StartState, type StartTrouble } from './video-edit-starts';
import type { EditStudio } from './video-edit-studio';

/** Where a new shot goes: for a gap, `shotId` is the shot before it and `nextId` the one after. */
export interface FilmPlace {
  kind: FilmKind;
  shotId: string;
  nextId: string | null;
  /** The shot this one is filmed in place of: it was asked for before and never made. */
  insteadOf?: string;
}

export const sameFilmPlace = (one: FilmPlace | null, other: FilmPlace): boolean => (
  one !== null && one.kind === other.kind && one.shotId === other.shotId && one.insteadOf === other.insteadOf
);

/** `picture`: the pictures could not be taken or uploaded, so nothing was sent. */
export type FilmTrouble = StartTrouble | { why: 'picture' };

export interface FilmState extends StartState<FilmPlace, FilmTrouble> {
  /** Takes nobody has chosen for or against yet, by their shot. */
  fresh: ReadonlyMap<string, string>;
}

export interface EditFilming extends Pick<EditStarts<FilmPlace, unknown, FilmTrouble>, 'subscribe' | 'again' | 'forget' | 'settled'> {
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
  started: (outcome: 'placed' | 'lost') => void;
  newKey: () => string;
}

export function createEditFilming({ studio, sources, picture, upload, send, started, newKey }: FilmingDeps): EditFilming {
  const put = ({ kind, shotId, insteadOf }: FilmPlace, seconds: number, creationId: string): boolean => {
    if (kind === 'take') {
      const kept = studio.change((doc) => addTake(doc, shotId, creationId), { select: { kind: 'shot', id: shotId } });
      if (kept) show(new Map(state.fresh).set(shotId, creationId));
      return kept;
    }
    // Where the shot it follows was taken out meanwhile, it goes to the end: it is paid for.
    const { doc } = studio.getState();
    const isThere = (id: string | undefined) => doc.shots.some((shot) => shot.id === id);
    if (insteadOf && isThere(insteadOf)) return studio.change((now) => refilmShot(now, insteadOf, creationId, seconds, filmSkip(kind)));
    const after = isThere(shotId) ? shotId : null;
    return studio.change((now) => addFilmedShot(now, after, creationId, seconds, filmSkip(kind)));
  };
  const starts = createEditStarts<FilmPlace, { run: CatalogGenerationRequestPayload; seconds: number }, FilmTrouble>({
    send: ({ run }, key) => send(run, key),
    put: (place, { seconds }, creationId) => put(place, seconds, creationId),
    started,
    newKey,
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
    const ready = await sources.settled(kind === 'take' ? forwards(source) : source);
    if (ready.state !== 'ready') return null;
    const image = await picture(filmPictureDoc(doc, shotId, kind, ready), edge);
    return image && upload(new File([image], `${edge === 'last' ? 'start' : kind === 'take' ? 'start' : 'end'}.png`, { type: 'image/png' }));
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
    film: (where, ask, priced) => starts.start(where, () => prepare(where, ask, priced)),
    again: starts.again,
    settled: starts.settled,
    forget: starts.forget,
    decided(shotId) {
      if (!state.fresh.has(shotId)) return;
      const fresh = new Map(state.fresh);
      fresh.delete(shotId);
      show(fresh);
    },
  };
}
