/**
 * Sends one new shot to be filmed and puts it in the edit: the pictures it starts and ends on are
 * taken and uploaded, the run is sent at the price that was shown, and what comes back takes its place
 * at once, still being filmed. Outside React: a press goes on whatever is chosen meanwhile.
 *
 * Money rules. One run at a time. Nothing is sent that would not fit in the film. A start whose answer
 * never came is kept and sent again under its own key, which starts nothing twice; until it is
 * answered nothing else is sent, or a shot that was paid for would be forgotten.
 */
import type { CatalogGenerationRequestPayload } from './generation-model-adapters';
import { forwards, type VideoEditDoc, type VideoEditSource } from './video-edit-doc';
import { filmPictureDoc, filmRun, filmSkip, nearestLength, type FilmAsk, type FilmKind, type FilmPicture } from './video-edit-filming';
import { addFilmedShot, addTake, refilmShot, type VideoEditRefusal } from './video-edit-ops';
import type { EditSources } from './video-edit-sources';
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

export type FilmTrouble =
  /** The pictures could not be taken or uploaded, so nothing was sent. */
  | { why: 'picture' }
  /** It would not fit in the film. */
  | { why: 'room'; refusal: VideoEditRefusal }
  /** The site refused it before it cost anything, in its own words. */
  | { why: 'credits' | 'price' | 'models' | 'refused'; message: string }
  /** No answer came: it may have started. */
  | { why: 'unsure' };

export interface FilmState {
  /** The shot on its way to be sent. */
  starting: FilmPlace | null;
  trouble: (FilmTrouble & { place: FilmPlace }) | null;
  /** Takes nobody has chosen for or against yet, by their shot. */
  fresh: ReadonlyMap<string, string>;
}

export interface EditFilming {
  getState(): FilmState;
  subscribe(listener: () => void): () => void;
  /** `priced` adds the price that was shown. Resolves true once the shot is in the edit. */
  film(place: FilmPlace, ask: FilmAsk, priced: (run: CatalogGenerationRequestPayload) => CatalogGenerationRequestPayload): Promise<boolean>;
  /** Asks again after a start with no answer: under the same key, so nothing starts twice. */
  again(): Promise<boolean>;
  /** A choice was made between two takes. */
  decided(shotId: string): void;
  forget(): void;
  /** Resolves once nothing is on its way to be sent: what is left of a start whose page was left. */
  settled(): Promise<void>;
}

export type FilmSendAnswer =
  | { ok: true; creationId: string | null }
  | { ok: false; why: 'credits' | 'price' | 'models' | 'refused' | 'unsure'; message: string };

export interface FilmingDeps {
  studio: EditStudio;
  sources: EditSources;
  /** The first or last picture of an edit of one shot. */
  picture: (doc: VideoEditDoc, edge: 'first' | 'last') => Promise<Blob | null>;
  upload: (picture: File) => Promise<FilmPicture>;
  send: (run: CatalogGenerationRequestPayload, key: string) => Promise<FilmSendAnswer>;
  /** It was put in the edit, or could not be: `lost` is in the library but not in the film. */
  started: (outcome: 'placed' | 'lost') => void;
  newKey: () => string;
}

interface Sent {
  place: FilmPlace;
  run: CatalogGenerationRequestPayload;
  key: string;
  seconds: number;
}

/** A stand-in to ask whether a shot would fit, before anything is paid for. */
const NOBODY = '00000000-0000-4000-8000-000000000000';

export function createEditFilming({ studio, sources, picture, upload, send, started, newKey }: FilmingDeps): EditFilming {
  let state: FilmState = { starting: null, trouble: null, fresh: new Map() };
  let kept: Sent | null = null;
  let going: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const show = (next: Partial<FilmState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const stop = (place: FilmPlace, trouble: FilmTrouble): false => {
    show({ starting: null, trouble: { ...trouble, place } });
    return false;
  };

  const place = ({ place: { kind, shotId, insteadOf }, seconds }: Sent, creationId: string): boolean => {
    if (kind === 'take') {
      const put = studio.change((doc) => addTake(doc, shotId, creationId), { select: { kind: 'shot', id: shotId } });
      if (put) show({ fresh: new Map(state.fresh).set(shotId, creationId) });
      return put;
    }
    // Where the shot it follows was taken out meanwhile, it goes to the end: it is paid for.
    const { doc } = studio.getState();
    const isThere = (id: string | undefined) => doc.shots.some((shot) => shot.id === id);
    if (insteadOf && isThere(insteadOf)) return studio.change((now) => refilmShot(now, insteadOf, creationId, seconds, filmSkip(kind)));
    const after = isThere(shotId) ? shotId : null;
    return studio.change((now) => addFilmedShot(now, after, creationId, seconds, filmSkip(kind)));
  };

  const deliver = async (sent: Sent): Promise<boolean> => {
    const answer = await send(sent.run, sent.key);
    if (!answer.ok) {
      kept = answer.why === 'unsure' ? sent : null;
      return stop(sent.place, answer.why === 'unsure' ? { why: 'unsure' } : { why: answer.why, message: answer.message });
    }
    kept = null;
    show({ starting: null, trouble: null });
    const placed = answer.creationId !== null && place(sent, answer.creationId);
    started(placed ? 'placed' : 'lost');
    return placed;
  };

  /** One uploaded picture of a shot's edge, or null where it could not be had. */
  const take = async (doc: VideoEditDoc, shotId: string, kind: FilmKind, edge: 'first' | 'last'): Promise<FilmPicture | null> => {
    const source: VideoEditSource | undefined = doc.shots.find((shot) => shot.id === shotId)?.source;
    if (!source) return null;
    const ready = await sources.settled(kind === 'take' ? forwards(source) : source);
    if (ready.state !== 'ready') return null;
    const image = await picture(filmPictureDoc(doc, shotId, kind, ready), edge);
    return image && upload(new File([image], `${edge === 'last' ? 'start' : kind === 'take' ? 'start' : 'end'}.png`, { type: 'image/png' }));
  };

  const film: EditFilming['film'] = async (where, ask, priced) => {
    show({ starting: where, trouble: null });
    const { doc } = studio.getState();
    const seconds = nearestLength(ask.model, ask.seconds);
    const fits = ask.kind === 'take'
      ? addTake(doc, where.shotId, NOBODY)
      : where.insteadOf ? refilmShot(doc, where.insteadOf, NOBODY, seconds, filmSkip(ask.kind)) : addFilmedShot(doc, where.shotId, NOBODY, seconds, filmSkip(ask.kind));
    if (!fits.ok) return stop(where, { why: 'room', refusal: fits.why });
    let start: FilmPicture | null = null;
    let end: FilmPicture | null = null;
    try {
      [start, end] = await Promise.all([
        ask.fromPicture ? take(doc, where.shotId, ask.kind, ask.kind === 'take' ? 'first' : 'last') : null,
        ask.kind === 'gap' && where.nextId ? take(doc, where.nextId, ask.kind, 'first') : null,
      ]);
    } catch {
      return stop(where, { why: 'picture' });
    }
    if ((ask.fromPicture && !start) || (ask.kind === 'gap' && !end)) return stop(where, { why: 'picture' });
    return deliver({ place: where, run: priced(filmRun(ask, start, end)), key: newKey(), seconds });
  };
  /** Remembers what is under way, for whoever has to wait for it. */
  const follow = (work: Promise<boolean>): Promise<boolean> => {
    going = work.then(() => {}, () => {});
    return work;
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async film(where, ask, priced) {
      if (state.starting || kept) return false;
      return follow(film(where, ask, priced));
    },
    async again() {
      if (!kept || state.starting) return false;
      show({ starting: kept.place, trouble: null });
      return follow(deliver(kept));
    },
    settled: () => going,
    decided(shotId) {
      if (!state.fresh.has(shotId)) return;
      const fresh = new Map(state.fresh);
      fresh.delete(shotId);
      show({ fresh });
    },
    forget() {
      if (state.trouble && state.trouble.why !== 'unsure') show({ trouble: null });
    },
  };
}
