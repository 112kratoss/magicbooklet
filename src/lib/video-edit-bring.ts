/**
 * Brings things into an edit: creations chosen from the library, and files dropped or chosen from this
 * computer. What they are is read first, then they are put in as one step that one Undo takes back.
 */
import { VIDEO_EDIT_LIMITS, type VideoEditMedia, type VideoEditSource } from './video-edit-doc';
import { editFileType, type EditFiles } from './video-edit-files';
import { nearestAspect } from './video-edit-frame';
import type { EditCreation } from './video-edit-library';
import { addLayer, addShots, addSound, replaceShot, replaceSound, type NewVisual, type VideoEditChange } from './video-edit-ops';
import { readMediaFacts } from './video-edit-sources';
import { selectionOf } from './video-edit-studio';
import { editPlanOf, type EditRoom } from './use-video-edit';

export type BringFor =
  /** Into the row, before the shot that is `index`th now. */
  | { for: 'row'; index: number }
  | { for: 'replace'; shotId: string }
  /** On top of the film, or under it as sound, at this moment. A sound may take the place of one that is there. */
  | { for: 'over'; time: number }
  | { for: 'sound'; time: number; insteadOf?: string }
  /** Beside the film, to look from one to the other. It is not in the edit. */
  | { for: 'compare'; show: (item: Brought & { media: VideoEditMedia }) => void };

export interface Brought {
  media: VideoEditMedia | 'sound';
  source: VideoEditSource;
  name: string;
  /** 0 for a picture. */
  seconds: number;
  width: number;
  height: number;
}

export async function bringCreation(creation: EditCreation): Promise<Brought | null> {
  if (!creation.url) return null;
  const media = creation.kind === 'clip' ? 'clip' : creation.kind;
  const facts = await readMediaFacts(creation.url, media === 'clip' ? 'video' : media === 'picture' ? 'image' : 'audio').catch(() => null);
  return facts && { media, source: { kind: 'creation', id: creation.id }, name: creation.name, ...facts };
}

/** Why a file did not come in: `kind` it is no film, picture or sound; `open` this browser cannot open it; `shown` it hears it and cannot show it; `room` it could not be kept. */
export type BringFailure = { name: string; why: 'kind' | 'open' | 'shown' | 'room' };

const picturesIn = async (file: Blob): Promise<boolean> => (await import('./video-edit-media')).hasPictures(file);

/**
 * A file, opened to see what it is and named for the edit by `take`: kept in this browser, or lent for as
 * long as the page is open. `forSound` where only its sound is wanted, whatever else is in it.
 */
export async function bringFile(file: File, take: EditFiles['keep'], { forSound = false, hasPictures = picturesIn }: { forSound?: boolean; hasPictures?: (file: Blob) => Promise<boolean> } = {}): Promise<Brought | BringFailure> {
  const type = editFileType(file);
  const kind = type?.split('/')[0];
  if (!type || (kind !== 'video' && kind !== 'image' && kind !== 'audio') || file.size > VIDEO_EDIT_LIMITS.fileBytes) return { name: file.name, why: 'kind' };
  const url = URL.createObjectURL(file);
  try {
    const facts = await readMediaFacts(url, kind).catch(() => null);
    if (!facts || (kind === 'image' && facts.width === 0)) return { name: file.name, why: 'open' };
    // A video file of sound alone is a sound. One whose pictures this browser cannot read would be black, and is no sound for it.
    if (kind === 'video' && facts.width === 0 && !forSound && (await hasPictures(file).catch(() => false))) return { name: file.name, why: 'shown' };
    const source = await take(file).catch(() => null);
    if (!source) return { name: file.name, why: 'room' };
    return { media: kind === 'image' ? 'picture' : kind === 'audio' || facts.width === 0 ? 'sound' : 'clip', source, name: source.name, ...facts };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const isVisual = (item: Brought): item is Brought & { media: VideoEditMedia } => item.media !== 'sound';
const visualOf = ({ media, source, seconds }: Brought & { media: VideoEditMedia }): NewVisual => ({ media, source, seconds });
/** Anything this long is taken for music until somebody says otherwise. */
const MUSIC_FROM_S = 15;

/** The shots that came in together last, in each open edit. */
const cameInLast = new WeakMap<EditRoom['studio'], readonly string[]>();

/**
 * Where clips go that are brought with no place named: after the shot that is chosen, and at the end while
 * none is. What came in together stays together: its first shot is chosen as it comes in, and what is
 * brought next goes after all of it, so a film put together a few clips at a time is in the order they came.
 */
export function nextPlace(studio: EditRoom['studio']): number {
  const { doc: { shots }, selection } = studio.getState();
  const at = shots.findIndex(({ id }) => id === selection?.id);
  if (at < 0) return shots.length;
  if (selection?.kind === 'join') return at;
  const together = cameInLast.get(studio) ?? [];
  if (shots[at].id !== together[0]) return at + 1;
  const after = shots.findIndex(({ id }, index) => index > at && !together.includes(id));
  return after < 0 ? shots.length : after;
}

/** Puts what was brought where it was asked for. False where the edit had no room or no place for it. */
export function placeBrought({ studio, player }: Pick<EditRoom, 'studio' | 'player'>, where: BringFor, items: readonly Brought[]): boolean {
  if (items.length === 0) return false;
  if (where.for === 'compare') {
    const [item] = items.filter(isVisual);
    if (item) where.show(item);
    return item !== undefined;
  }
  const { time } = player.getState();
  let made: readonly string[] = [];
  const placed = studio.change((doc) => {
    const visuals = items.filter(isVisual);
    const sounds = where.for === 'sound' ? items.filter(({ seconds }) => seconds > 0) : items.filter((item) => !isVisual(item));
    let change: VideoEditChange = { ok: true, doc, made: [] };
    const then = (next: (now: typeof doc) => VideoEditChange) => {
      if (!change.ok) return;
      const { made } = change;
      const after = next(change.doc);
      change = after.ok ? { ...after, made: [...made, ...after.made] } : after;
    };
    if (where.for === 'replace' && visuals[0]) then((now) => replaceShot(now, where.shotId, visualOf(visuals[0])));
    if (where.for === 'over') for (const item of visuals) then((now) => addLayer(now, where.time, visualOf(item)));
    if (where.for === 'row' && visuals.length > 0) {
      // The first clip gives the film its shape. A plain colour has none to give.
      const shaped = visuals.find(({ source }) => source.kind !== 'card');
      then((now) => addShots(now.shots.length === 0 && shaped ? { ...now, aspect: nearestAspect(shaped) } : now, visuals.map(visualOf), where.index));
    }
    const at = where.for === 'sound' || where.for === 'over' ? where.time : time;
    const old = where.for === 'sound' ? doc.sounds.find(({ id }) => id === where.insteadOf) : undefined;
    for (const { source, name, seconds } of sounds) {
      // One of the editor's own is a noise, whatever it takes the place of.
      const role = old && source.kind !== 'stock' ? old.role : seconds >= MUSIC_FROM_S ? 'music' : 'effect';
      then((now) => (old ? replaceSound(now, old.id, { role, source, name, seconds }) : addSound(now, at, { role, source, name, seconds })));
    }
    made = change.ok ? change.made : [];
    return change;
  });
  const [first] = made;
  if (placed && where.for === 'row') cameInLast.set(studio, made);
  // The first of what came in is what is looked at next.
  if (placed && first) {
    studio.select(selectionOf(first));
    const shot = editPlanOf(studio.getState().doc).shots.find((candidate) => candidate.shot.id === first);
    if (shot) player.seek(shot.start);
  }
  return placed;
}
