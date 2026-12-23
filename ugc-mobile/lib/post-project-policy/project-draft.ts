/**
 * A project while its editor holds it (owner, 2026-12-23), the same in both clients: the shots as
 * they stand, what a save sends of them, and what its button says.
 *
 * It is shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports.
 */

import type { MultiCreationCode, PostMediaCreation } from '../multi-creation-post-policy/multi-creation-post-policy';
import {
  normalizeShotTitle,
  PROJECT_WORDS,
  type ProjectBaseItem,
  type ProjectEditBody,
  type ProjectShotEdit,
} from './post-project-policy';

type ProjectVisibility = 'public' | 'unlisted' | 'private';

/** A shot in the editor. */
export interface ProjectDraftShot {
  /** The same for as long as the editor is open, through every save. */
  key: string;
  /** Its row in the project; null for a shot added since the last save. */
  mediaId: string | null;
  /** The creation it shows; null where that is deleted or put away and the project keeps the file. */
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
  /** Its creation was deleted (`mediaItems[n].creationDeleted`). */
  isDeleted?: boolean;
}

/**
 * A creation chosen for a project that it cannot hold, as the server's draft of the add names it
 * (`GET /api/posts/creation-draft?project=1`): the others go in without it.
 */
export interface LeftOutCreation {
  generationId: string;
  /** Its title or the first words of its prompt; null for one the account does not have. */
  name: string | null;
  code: MultiCreationCode;
  /** The server's words, for a code this client does not know. */
  error: string;
}

/** Why a project cannot hold a creation, said of that one: the server's own words speak of "one of these". */
const NOT_TAKEN: Partial<Record<string, string>> = {
  CREATION_ITEM_NOT_FOUND: 'it could not be found, and may have been deleted.',
  CREATION_ITEM_NOT_FINISHED: 'it is not finished yet.',
  CREATION_ITEM_NOT_AVAILABLE: 'it is archived or no longer available.',
  CREATION_ITEM_RECIPE_LOCKED: 'a template’s result is published on its own.',
  CREATION_ITEM_REMIX_OF_OTHERS: 'a remix of someone else’s post is published on its own, so that its original is credited.',
  CREATION_ITEM_NEEDS_PAID_RECIPE: 'its recipe is sold, and a project’s recipe is free.',
} satisfies Partial<Record<MultiCreationCode, string>>;

/** "Shot 3: its recipe is sold, and a project’s recipe is free." */
export function creationRefusalLine(name: string, refusal: { code?: unknown; error: string }): string {
  const reason = typeof refusal.code === 'string' ? NOT_TAKEN[refusal.code] : undefined;
  return `${name}: ${reason ?? refusal.error}`;
}

/** The lines of an add that left some out, each naming one of them. */
export function leftOutLines(leftOut: readonly LeftOutCreation[]): string[] {
  return leftOut.map((creation) => creationRefusalLine(creation.name ? `“${creation.name}”` : 'One creation', creation));
}

/** The shots as a save names them. */
export function projectShotEdits(shots: readonly ProjectDraftShot[]): ProjectShotEdit[] {
  return shots.map((shot) => ({
    title: normalizeShotTitle(shot.title),
    ...(shot.mediaId ? { mediaId: shot.mediaId } : { generationId: shot.generationId ?? '' }),
  }));
}

/** The body of a save: the whole project as its editor holds it, on the project it read (`base`). */
export function projectEditBody(project: {
  base: readonly ProjectBaseItem[];
  shots: readonly ProjectDraftShot[];
  finalCut: ProjectEditBody['finalCut'];
  title: string;
  story: string;
  visibility: ProjectVisibility;
  isNsfw: boolean;
}): ProjectEditBody {
  return {
    base: [...project.base],
    shots: projectShotEdits(project.shots),
    finalCut: project.finalCut,
    title: project.title.trim(),
    body: project.story.trim(),
    visibility: project.visibility,
    isNsfw: project.isNsfw,
  };
}

/** Whether a save of these shots would change nothing of those. */
export function isSameShots(left: readonly ProjectDraftShot[], right: readonly ProjectDraftShot[]): boolean {
  return left.length === right.length && left.every((shot, index) => (
    shot.key === right[index]!.key && normalizeShotTitle(shot.title) === normalizeShotTitle(right[index]!.title)
  ));
}

const REACH: Record<ProjectVisibility, number> = { private: 0, unlisted: 1, public: 2 };

/** What the editor's button says: where the project goes, or that it stays where it is. `from` is null for a new one. */
export function projectSubmitLabel(from: ProjectVisibility | null, to: ProjectVisibility): string {
  if (from !== null && REACH[to] <= REACH[from]) return PROJECT_WORDS.saveChanges;
  if (to === 'public') return PROJECT_WORDS.publish;
  return to === 'unlisted' ? PROJECT_WORDS.shareByLink : PROJECT_WORDS.save;
}
