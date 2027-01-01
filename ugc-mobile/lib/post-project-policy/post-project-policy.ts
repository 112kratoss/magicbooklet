/**
 * A project (owner, 2026-12-23): one finished work and what it was made of, in one post. Up to 50
 * of a creator's own creations, the shots, in play order, each with an optional title, under an
 * optional final cut: one uploaded picture or clip, the edit made from them.
 *
 * A project is a post of several creations (`multi-creation-post-policy`) with room for a longer
 * work: which creations it takes, how one is labelled and how its Remix is named are that
 * module's. Here is what only a project has: its size, its titles, what a card says of it, the
 * fields both composers send and the words.
 *
 * It is shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports. The folder keeps its own self-contained tsconfig.json.
 */

/** The database holds both, too (`save_post_project`). */
export const PROJECT_MIN_SHOTS = 1;
export const PROJECT_MAX_SHOTS = 50;
export const SHOT_TITLE_MAX_LENGTH = 80;

/** Where a project's page keeps its shots (`/showcase/<id>#shots`): what a card's link opens. */
export const PROJECT_SHOTS_SECTION = 'shots';

/** What a media row is to its project (`post_media.project_role`). */
export type ProjectRole = 'final_cut' | 'shot';

/**
 * What a list says of a project, carried by the one media item a list shows of it, its cover
 * (`mediaItems[0].project`). A client that knows nothing of projects draws an ordinary post.
 */
export interface ProjectSummary {
  shotCount: number;
  hasFinalCut: boolean;
}

/** Read at the boundary, so a malformed answer draws as an ordinary post. */
export function readProjectSummary(value: unknown): ProjectSummary | null {
  if (!value || typeof value !== 'object') return null;
  const { shotCount, hasFinalCut } = value as Record<string, unknown>;
  if (typeof shotCount !== 'number' || !Number.isInteger(shotCount) || shotCount < 1) return null;
  return { shotCount, hasFinalCut: hasFinalCut === true };
}

/** The project a post is, read from its media, or null for any other post. */
export function projectOfMedia(mediaItems: readonly { project?: unknown }[] | null | undefined): ProjectSummary | null {
  return readProjectSummary(mediaItems?.[0]?.project);
}

/** "28 shots", "1 shot". */
export function shotCountLabel(count: number): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? 'shot' : 'shots'}`;
}

/** The chip a card draws on a project, "Project · 28 shots", and what a screen reader says. */
export function projectChipLabel(summary: ProjectSummary): { text: string; spoken: string } {
  const shots = shotCountLabel(summary.shotCount);
  return { text: `${PROJECT_WORDS.project} · ${shots}`, spoken: `${PROJECT_WORDS.project} with ${shots}` };
}

/** "Shot 3 of 28". */
export function shotPlaceLabel(index: number, total: number): string {
  return `Shot ${index + 1} of ${total}`;
}

/** A shot by its title, or by its place where its creator gave it none: "Shot 3". */
export function shotName(title: string | null | undefined, index: number): string {
  return title?.trim() || `Shot ${index + 1}`;
}

/** One shot as its recipe names it: its place in the project (from 0) and its title. */
export interface ProjectShotOfRecipe {
  index: number;
  title: string | null;
}

/**
 * The name of a prompt in a project's recipe: "Shot 3 · The arrival · Kling 4.5", or "Shot 3 ·
 * Kling 4.5" for one without a title. Shots that share a prompt share its item: "Shots 3, 4 and
 * 9 · Kling 4.5".
 */
export function projectPromptTitle(shots: readonly ProjectShotOfRecipe[], modelLabels: readonly string[]): string {
  const models = modelLabels.join(', ');
  if (shots.length === 1) {
    const [shot] = shots;
    return [`Shot ${shot!.index + 1}`, shot!.title, models].filter(Boolean).join(' · ');
  }
  const places = shots.map((shot) => String(shot.index + 1));
  const listed = places.length > 6
    ? `${places.slice(0, 5).join(', ')} and ${places.length - 5} more`
    : `${places.slice(0, -1).join(', ')} and ${places.at(-1)}`;
  return [`Shots ${listed}`, models].filter(Boolean).join(' · ');
}

/**
 * Whether a recipe is a project's, by the names of its prompts (`projectPromptTitle`): what a version
 * someone took still says of itself once its post is gone. A post of several names each by its model.
 */
export function isProjectRecipe(
  items: readonly { type?: string | null; title?: string | null; scope?: { kind: string } | null }[] | null | undefined,
): boolean {
  const prompts = (items ?? []).filter((item) => item.type === 'prompt' && item.scope?.kind === 'media');
  return prompts.length > 0 && prompts.every((item) => /^Shots? \d/.test(item.title ?? ''));
}

/** "0:08", "2:57", "1:02:03"; empty where the length is unknown. */
export function clipLengthLabel(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
  const whole = Math.max(1, Math.round(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** A title as it is stored: on one line, trimmed, null where nothing of it can be seen. */
export function normalizeShotTitle(value: unknown): string | null {
  if (typeof value !== 'string' || !/[^\s\p{C}\p{Z}]/u.test(value)) return null;
  return value.replace(/\s+/g, ' ').trim();
}

/** Whether a selection of this size can be made into a project, and whether it can take more. */
export function projectSelectionState(count: number): { canMake: boolean; canAdd: boolean; hint: string } {
  return {
    canMake: count >= PROJECT_MIN_SHOTS && count <= PROJECT_MAX_SHOTS,
    canAdd: count < PROJECT_MAX_SHOTS,
    hint: count === 0 ? PROJECT_WORDS.selectHint : `${count} selected · up to ${PROJECT_MAX_SHOTS}`,
  };
}

/** Moves one entry to another place, the rest keeping their order. */
export function moveShot<T>(shots: readonly T[], from: number, to: number): T[] {
  const next = [...shots];
  if (from === to || from < 0 || from >= next.length) return next;
  const [shot] = next.splice(from, 1);
  next.splice(Math.min(Math.max(to, 0), next.length), 0, shot!);
  return next;
}

/** The shape all of a project's shots are drawn in: widescreen, upright or square. */
export type ShotFrame = 'wide' | 'tall' | 'square';

/**
 * One shape for every shot, from the shots themselves: pictures of one height read as a
 * storyboard, and wide clips cropped to upright tiles lose the picture. The middle shot decides, so
 * one odd one does not; square where no size is known.
 */
export function shotFrame(shots: ReadonlyArray<{ width?: number | null; height?: number | null }>): ShotFrame {
  const ratios = shots
    .flatMap((shot) => (shot.width && shot.height ? [shot.width / shot.height] : []))
    .sort((left, right) => left - right);
  const middle = ratios[Math.floor(ratios.length / 2)] ?? 1;
  if (middle > 1.2) return 'wide';
  return middle < 0.85 ? 'tall' : 'square';
}

// ─── What the composers send ────────────────────────────────────────────────

/** The final cut as a composer names it: a file it has staged. */
export interface StagedFinalCut {
  storagePath: string;
  originalName: string;
  contentType: string;
  durationSeconds?: number | null;
}

type ProjectVisibility = 'public' | 'unlisted' | 'private';

/** The extra form fields of a project's create (`POST /api/posts`), beside `generationIds`. */
export const PROJECT_FORM_FIELDS = { project: 'project', shotTitles: 'shotTitles', finalCut: 'finalCut' } as const;

/**
 * The form of a create, the same from both composers. The Story is the post's text, as on a post
 * of several (`multiCreationCreateFields`).
 */
export function projectCreateFields(draft: {
  shots: readonly { generationId: string; title: string | null }[];
  finalCut: StagedFinalCut | null;
  title: string;
  story: string;
  visibility: ProjectVisibility;
  isNsfw: boolean;
}): Record<string, string> {
  const story = draft.story.trim();
  return {
    [PROJECT_FORM_FIELDS.project]: 'true',
    generationIds: JSON.stringify(draft.shots.map((shot) => shot.generationId)),
    [PROJECT_FORM_FIELDS.shotTitles]: JSON.stringify(draft.shots.map((shot) => normalizeShotTitle(shot.title))),
    ...(draft.finalCut ? { [PROJECT_FORM_FIELDS.finalCut]: JSON.stringify(draft.finalCut) } : {}),
    title: draft.title.trim(),
    ...(story ? { body: story } : {}),
    visibility: draft.visibility,
    isNsfw: String(draft.isNsfw),
    postFormat: story ? 'mixed' : 'media',
  };
}

/** One shot of an edit: a row the project has, by `mediaId`, or a creation added to it. */
export type ProjectShotEdit = { title: string | null } & ({ mediaId: string } | { generationId: string });

/** One row of a project as its editor read it. The final cut has no title. */
export interface ProjectBaseItem {
  mediaId: string;
  title: string | null;
}

/**
 * The body of `PUT /api/posts/[postId]/project`: the whole project as it should stand, its words,
 * its mature mark and who sees it with its shots, because they are saved as one. In two requests an
 * explicit final cut was on show until the second one covered it, and a save that lost its second
 * half was half a save.
 */
export interface ProjectEditBody {
  /** The project as the editor last read it, in order: a save made elsewhere meanwhile is not undone. */
  base: ProjectBaseItem[];
  shots: ProjectShotEdit[];
  /** The row the project has, a staged file in its place, or none. */
  finalCut: { mediaId: string } | StagedFinalCut | null;
  title: string;
  /** The Story; empty takes it off. */
  body: string;
  visibility: ProjectVisibility;
  isNsfw: boolean;
}

// ─── What a save is refused for ─────────────────────────────────────────────

export const PROJECT_CODES = {
  count: 'PROJECT_SHOTS_COUNT',
  shotTitle: 'PROJECT_SHOT_TITLE',
  finalCut: 'PROJECT_FINAL_CUT',
  /** The project is not as the editor read it: read it again. */
  changed: 'PROJECT_CHANGED',
  /** The same save, sent before, is still copying its files: sent again in a moment, it is found saved. */
  saving: 'PROJECT_SAVING',
  /** An archived project is put back before it is changed. */
  archived: 'PROJECT_ARCHIVED',
  /** An edit of the post sent other media or another recipe than the project has. */
  contents: 'PROJECT_CONTENTS',
} as const;

export type ProjectCode = (typeof PROJECT_CODES)[keyof typeof PROJECT_CODES];

export const PROJECT_REFUSALS: Record<ProjectCode, string> = {
  PROJECT_SHOTS_COUNT: `A project holds ${PROJECT_MIN_SHOTS} to ${PROJECT_MAX_SHOTS} different creations.`,
  PROJECT_SHOT_TITLE: `Shot titles are limited to ${SHOT_TITLE_MAX_LENGTH} characters.`,
  PROJECT_FINAL_CUT: 'The final cut must be one picture or clip you uploaded.',
  PROJECT_CHANGED: 'This project was changed somewhere else. Reload it to go on from there.',
  PROJECT_SAVING: 'Your last save is still going through. Wait a moment, then save again.',
  PROJECT_ARCHIVED: 'This project is archived. Restore it to change it.',
  PROJECT_CONTENTS: 'A project’s shots, final cut and recipe are changed in its own editor, on the website.',
};

// ─── Words ──────────────────────────────────────────────────────────────────

export const PROJECT_WORDS = {
  project: 'Project',
  projects: 'Projects',
  newProject: 'New project',
  makeProject: 'Make a project',
  /** Studio's switch that lets creations be chosen, for a post of several or a project. */
  select: 'Select',
  selected: 'Selected creations',
  selectHint: 'Choose creations in play order',
  selectFull: `A project holds up to ${PROJECT_MAX_SHOTS} creations`,
  editProject: 'Edit project',
  /** Under the editor's heading. */
  editorHint: 'One finished work, with every shot it was made of.',
  /** The way into a project from the composer of an ordinary post. */
  fromComposer: 'Made it from many creations?',
  titlePlaceholder: 'Name the work',
  storyPlaceholder: 'What it is, and how it was made…',
  /** The editor's button, by who will see the project (`projectSubmitLabel`). */
  publish: 'Publish project',
  shareByLink: 'Share by link',
  save: 'Save project',
  saveChanges: 'Save changes',
  publishing: 'Publishing…',
  saving: 'Saving…',
  /** A save that ended after its editor was left. */
  saved: 'Your project is saved.',
  notSaved: 'Your project was not saved.',
  /** The save covered it, though its creator had not marked it. */
  coveredBySave: 'Saved, and covered as mature because of what is in it.',
  finalCut: 'Final cut',
  finalCutHint: 'The finished piece, if you edited one. It plays first and is the cover.',
  addFinalCut: 'Add the final cut',
  /** Which files it takes. */
  finalCutFiles: 'A video up to 10 minutes, or a picture',
  replaceFinalCut: 'Replace',
  removeFinalCut: 'Remove final cut',
  /** In place of Remove, on a file chosen to replace the one the project has. */
  backToFinalCut: 'Go back to the saved final cut',
  finalCutRemoved: 'Final cut removed.',
  undoRemoveFinalCut: 'Undo removing the final cut',
  shots: 'Shots',
  shotsHint: 'In play order. Drag to move one.',
  shotsHintCover: 'In play order. Drag to move one. The first is the cover.',
  addShots: 'Add shots',
  /** Studio lists the newest first, a film is told oldest first. */
  reverseOrder: 'Reverse the order',
  orderReversed: 'Order reversed',
  noShots: 'Add the creations this work is made of.',
  /** Over the creations an add could not take, each with its reason (`leftOutLines`). */
  leftOut: 'Not added to this project',
  shotTitlePlaceholder: 'Name this shot',
  removeShot: 'Remove shot',
  /** After a shot was taken out, with its name between them. */
  removedShot: 'Removed',
  undo: 'Undo',
  /** On a creation the project already has, where shots are chosen. */
  alreadyIn: 'In this project',
  noCreations: 'Nothing to add yet. Finished pictures and clips from Studio show up here.',
  /** The recipe of a project, as the post page and the composer say it. */
  recipeLine: 'The recipe holds every shot’s exact prompt, and Remix comes with it.',
  matureFromShot: 'One of these shots is marked mature on its own post, so this project is covered too.',
  /** Opens the project from a card. */
  seeShots: 'See the shots',
  keepPrivateHint: 'Start private, add shots as you make them, and share it when it’s ready.',
  /** A shot whose creation was deleted: the project keeps the picture or clip. */
  deletedShot: 'Deleted creation',
} as const;
