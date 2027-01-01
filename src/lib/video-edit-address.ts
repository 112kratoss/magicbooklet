/** The editor's address: the list, one edit, or a new one of clips chosen somewhere else on the site. */
import { isVideoEditRowId, VIDEO_EDIT_LIMITS } from './video-edit-doc';

export const VIDEO_EDIT_PATH = '/create-edit';

export type VideoEditOpen = { list: true } | { id: string } | { clips: readonly string[] };

type AddressParams = { get(name: string): string | null };

/** What `?clips=` asks a new edit to be made of, as this page reads it. */
export interface VideoEditClipsAsked {
  /** The creations it names, each once and in its order, as many as an edit holds, with where the link names each (from 1). */
  clips: ReadonlyArray<{ id: string; place: number }>;
  /** Where it names something that is no creation's id: a link cut short or mistyped. */
  notClips: readonly number[];
  /** How many creations it names past what an edit holds, which are left out. */
  pastRoom: number;
}

/**
 * Every part of `?clips=`, each once, and what is made of it. A place is where the part stands in the link,
 * counted over all of it: an empty part and a repeat say nothing, but they are counted.
 */
export function readVideoEditClipsAsked(params: AddressParams): VideoEditClipsAsked {
  const clips: Array<{ id: string; place: number }> = [];
  const notClips: number[] = [];
  let pastRoom = 0;
  const seen = new Set<string>();
  (params.get('clips') ?? '').toLowerCase().split(',').forEach((raw, index) => {
    const part = raw.trim();
    if (!part || seen.has(part)) return;
    seen.add(part);
    if (!isVideoEditRowId(part)) notClips.push(index + 1);
    else if (clips.length < VIDEO_EDIT_LIMITS.shots) clips.push({ id: part, place: index + 1 });
    else pastRoom += 1;
  });
  return { clips, notClips, pastRoom };
}

export function readVideoEditAddress(params: AddressParams): VideoEditOpen {
  const id = params.get('id')?.trim().toLowerCase();
  if (isVideoEditRowId(id)) return { id };
  const { clips } = readVideoEditClipsAsked(params);
  return clips.length > 0 ? { clips: clips.map((clip) => clip.id) } : { list: true };
}

export function videoEditAddress(open: VideoEditOpen): string {
  if ('id' in open) return `${VIDEO_EDIT_PATH}?id=${open.id}`;
  if ('clips' in open) return `${VIDEO_EDIT_PATH}?clips=${open.clips.join(',')}`;
  return VIDEO_EDIT_PATH;
}
