/**
 * A project while its editor holds it (owner, 2026-12-23), the same in both clients: the shots as
 * they stand, what a save sends of them, and the order the two halves of an edit go in. An edit is
 * two requests, because a project is a post: its shots and final cut are the project's own
 * (`PUT /api/posts/[id]/project`), its words and who sees it are the post's (`PUT /api/posts/[id]`).
 *
 * It is shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports.
 */

import type { PostMediaCreation } from '../multi-creation-post-policy/multi-creation-post-policy';
import { normalizeShotTitle, PROJECT_WORDS, type ProjectShotEdit } from './post-project-policy';

/** A shot in the editor. */
export interface ProjectDraftShot {
  /** The same for as long as the editor is open, through every save. */
  key: string;
  /** Its row in the project; null for a shot added since the last save. */
  mediaId: string | null;
  /** The creation it shows; null where that is gone and the project keeps the file. */
  generationId: string | null;
  /** As typed. */
  title: string;
  mediaKind: 'image' | 'video';
  previewUrl: string | null;
  /** The size of its picture, for the shape the shots are drawn in (`shotFrame`); null where unknown. */
  width: number | null;
  height: number | null;
  creation: PostMediaCreation | null;
  /** Known of a shot added here: its creation is marked mature on its own post, which covers the project. */
  isMature?: boolean;
}

/** The shots as a save names them. */
export function projectShotEdits(shots: readonly ProjectDraftShot[]): ProjectShotEdit[] {
  return shots.map((shot) => ({
    title: normalizeShotTitle(shot.title),
    ...(shot.mediaId ? { mediaId: shot.mediaId } : { generationId: shot.generationId ?? '' }),
  }));
}

/** Whether a save of these shots would change nothing of those. */
export function isSameShots(left: readonly ProjectDraftShot[], right: readonly ProjectDraftShot[]): boolean {
  return left.length === right.length && left.every((shot, index) => (
    shot.key === right[index]!.key && normalizeShotTitle(shot.title) === normalizeShotTitle(right[index]!.title)
  ));
}

/**
 * The shots once they are saved, each with its row, so the next save starts from there: a save
 * answers the project's media ids in order (`mediaIds`), the final cut's first where there is one.
 * Null for an answer that does not fit them: the editor reads the project again.
 */
export function shotsAfterSave(shots: readonly ProjectDraftShot[], mediaIds: unknown): ProjectDraftShot[] | null {
  if (!Array.isArray(mediaIds) || mediaIds.length < shots.length || mediaIds.length > shots.length + 1) return null;
  const rows = mediaIds.slice(mediaIds.length - shots.length) as unknown[];
  if (!rows.every((id) => typeof id === 'string' && id !== '')) return null;
  return shots.map((shot, index) => ({ ...shot, mediaId: rows[index] as string }));
}

type ProjectVisibility = 'public' | 'unlisted' | 'private';

const REACH: Record<ProjectVisibility, number> = { private: 0, unlisted: 1, public: 2 };

/**
 * The requests an edit takes, in order. The shots go first, so a project that opens up opens with
 * them in place; but one that is being closed is closed first, so nothing added to it is on show
 * for a moment.
 */
export function projectSaveSteps({ media, words, from, to }: {
  /** Whether the shots or the final cut changed, and whether the words, the mark or the reach did. */
  media: boolean;
  words: boolean;
  from: ProjectVisibility;
  to: ProjectVisibility;
}): Array<'media' | 'words'> {
  const steps: Array<'media' | 'words'> = [];
  if (media) steps.push('media');
  if (words) steps.push('words');
  return REACH[to] < REACH[from] ? steps.reverse() : steps;
}

/** What the editor's button says: where the project goes, or that it stays where it is. `from` is null for a new one. */
export function projectSubmitLabel(from: ProjectVisibility | null, to: ProjectVisibility): string {
  if (from !== null && REACH[to] <= REACH[from]) return PROJECT_WORDS.saveChanges;
  if (to === 'public') return PROJECT_WORDS.publish;
  return to === 'unlisted' ? PROJECT_WORDS.shareByLink : PROJECT_WORDS.save;
}
