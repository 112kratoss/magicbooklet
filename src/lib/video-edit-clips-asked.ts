/**
 * A new edit asked for by a link (`/create-edit?clips=`): which of the link's clips can be shots, and
 * why each other one cannot. The library is read as the account that is signed in, which answers its
 * own creations and nobody else's, so a clip of another account answers as one that is not there: it is
 * said to be not in this account, and whose it is, or whether it is anyone's, is never said.
 */
import type { VideoEditClipsAsked } from './video-edit-address';
import type { EditCreation } from './video-edit-library';

export type ClipLeftOutReason =
  /** The library has no creation of this account by that id: another account's, deleted, or a wrong id. */
  | 'elsewhere'
  /** Still being made. */
  | 'filming'
  /** It failed, and its credits came back. */
  | 'failed'
  /** It has no file any more. */
  | 'gone'
  /** A sound: a shot is a clip or a picture. */
  | 'sound'
  /** Its file did not load in this browser. */
  | 'unread';

export interface ClipLeftOut {
  /** Where the link names it, from 1. */
  place: number;
  /** Its title or what it was asked for with, where the library has either; empty where it has neither. */
  name: string;
  reason: ClipLeftOutReason;
}

/** What a link asked of an edit that the edit did not get, and why. */
export interface ClipsNotOpened {
  /** How many things the link names, each once: its clips and the parts of it that are none. */
  asked: number;
  /** How many of them are shots of an edit that was made. */
  added: number;
  /** In the link's order. */
  leftOut: readonly ClipLeftOut[];
  /** Where the link names something that is no creation's id. */
  notClips: readonly number[];
  /** Clips past what an edit holds. */
  pastRoom: number;
  /** The library did not answer, so nothing is known yet of the clips themselves. */
  unanswered: boolean;
}

/** The clips the library found that can be shots, in the link's order, and each other one with why it cannot. */
export function sortClipsFound(
  asked: VideoEditClipsAsked['clips'],
  found: ReadonlyMap<string, EditCreation | null>,
): { usable: Array<{ place: number; creation: EditCreation }>; leftOut: ClipLeftOut[] } {
  const usable: Array<{ place: number; creation: EditCreation }> = [];
  const leftOut: ClipLeftOut[] = [];
  for (const { id, place } of asked) {
    const creation = found.get(id) ?? null;
    if (!creation) leftOut.push({ place, name: '', reason: 'elsewhere' });
    else if (creation.kind === 'sound') leftOut.push({ place, name: creation.name, reason: 'sound' });
    else if (creation.state !== 'ready') leftOut.push({ place, name: creation.name, reason: creation.state });
    else usable.push({ place, creation });
  }
  return { usable, leftOut };
}

/** What there is to say of a link's clips once an edit was made of `added` of them, or none could be: null where it asked for nothing that was left out. */
export function clipsNotOpened(
  asked: VideoEditClipsAsked,
  { added, leftOut = [], unanswered = false }: { added: number; leftOut?: readonly ClipLeftOut[]; unanswered?: boolean },
): ClipsNotOpened | null {
  if (!unanswered && leftOut.length === 0 && asked.notClips.length === 0 && asked.pastRoom === 0) return null;
  return {
    asked: asked.clips.length + asked.notClips.length + asked.pastRoom,
    added,
    leftOut: [...leftOut].sort((a, b) => a.place - b.place),
    notClips: asked.notClips,
    pastRoom: asked.pastRoom,
    unanswered,
  };
}
