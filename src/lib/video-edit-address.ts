/** The editor's address: the list, one edit, or a new one of clips chosen somewhere else on the site. */
import { isVideoEditRowId, VIDEO_EDIT_LIMITS } from './video-edit-doc';

export const VIDEO_EDIT_PATH = '/create-edit';

export type VideoEditOpen = { list: true } | { id: string } | { clips: readonly string[] };

export function readVideoEditAddress(params: { get(name: string): string | null }): VideoEditOpen {
  const id = params.get('id')?.trim().toLowerCase();
  if (isVideoEditRowId(id)) return { id };
  const clips = [...new Set((params.get('clips') ?? '').toLowerCase().split(',').map((clip) => clip.trim()).filter(isVideoEditRowId))].slice(0, VIDEO_EDIT_LIMITS.shots);
  return clips.length > 0 ? { clips } : { list: true };
}

export function videoEditAddress(open: VideoEditOpen): string {
  if ('id' in open) return `${VIDEO_EDIT_PATH}?id=${open.id}`;
  if ('clips' in open) return `${VIDEO_EDIT_PATH}?clips=${open.clips.join(',')}`;
  return VIDEO_EDIT_PATH;
}
