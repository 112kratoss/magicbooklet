/**
 * A multi-creation post: 2 to 5 of a creator's own creations in one post (owner, 2026-12-15 and
 * 2026-12-22). The rules both clients and the server read: how many, which creations a selection
 * may take, how one creation of the post is labelled, and the words.
 *
 * There is no comparison view and no vote. The creations are simply posted together, each named by
 * its model, and the Remix button names the creation it acts on.
 *
 * It is shared with the web by relative import, like the generation setup line: keep it free of
 * React Native, Expo and Node imports. The folder keeps its own self-contained tsconfig.json.
 */

import { formatGenerationSetupLine, type GenerationSetupEntry } from '../generation-setup/generation-setup';

/** One creation is the ordinary publish. */
export const MULTI_CREATION_MIN_ITEMS = 2;
/** A gallery's own limit (`MAX_POST_MEDIA_ITEMS`), held equal by a web test. */
export const MULTI_CREATION_MAX_ITEMS = 5;

/** The form field `POST /api/posts` reads the creations from: a JSON list of ids, in the post's order. */
export const MULTI_CREATION_FORM_FIELD = 'generationIds';

/** A creation of a post, as a post's media item carries it (`mediaItems[n].creation`). */
export interface PostMediaCreation {
  generationId: string;
  /** The model's id, as Remix opens it. */
  model: string;
  /** The model's name as people read it: "Kling 4.0". */
  modelLabel: string;
  /** The settings the creator chose, as a single creation's post shows them; absent where unknown. */
  setup?: GenerationSetupEntry[];
  /** What the run cost then, in credits; absent where unknown. */
  costCredits?: number;
  /**
   * Set on a motion run, whose output is a clip like a video run's: the creator its Remix opens
   * in (a creation's `creation_mode`, as a single creation's post carries it).
   */
  creationMode?: 'motion';
}

/**
 * The creation a media item carries, or null: an uploaded item, a creation since deleted, or a
 * server from before this field. Read at the boundary so a malformed answer draws as plain media.
 */
export function readPostMediaCreation(value: unknown): PostMediaCreation | null {
  if (!value || typeof value !== 'object') return null;
  const { generationId, model, modelLabel, setup, costCredits, creationMode } = value as Record<string, unknown>;
  if (typeof generationId !== 'string' || !generationId) return null;
  if (typeof model !== 'string' || !model) return null;
  const label = typeof modelLabel === 'string' && modelLabel.trim() ? modelLabel.trim() : model;
  const entries = Array.isArray(setup)
    ? setup.flatMap((entry): GenerationSetupEntry[] => {
        if (!entry || typeof entry !== 'object') return [];
        const { label: entryLabel, value: entryValue } = entry as { label?: unknown; value?: unknown };
        return typeof entryLabel === 'string' && typeof entryValue === 'string' && entryLabel.trim() && entryValue.trim()
          ? [{ label: entryLabel.trim(), value: entryValue.trim() }]
          : [];
      })
    : undefined;
  const cost = typeof costCredits === 'number' && Number.isFinite(costCredits) && costCredits > 0
    ? Math.round(costCredits)
    : undefined;
  return {
    generationId,
    model,
    modelLabel: label,
    ...(entries ? { setup: entries } : {}),
    ...(cost === undefined ? {} : { costCredits: cost }),
    ...(creationMode === 'motion' ? { creationMode: 'motion' as const } : {}),
  };
}

/** Whether a post's media makes it a multi-creation post: any item that names its creation. */
export function isMultiCreationMedia(mediaItems: readonly { creation?: unknown }[] | null | undefined): boolean {
  return Array.isArray(mediaItems) && mediaItems.some((item) => readPostMediaCreation(item?.creation) !== null);
}

/** "143 credits", "1 credit". */
export function creationCostLabel(costCredits: number): string {
  return `${costCredits.toLocaleString('en-US')} ${costCredits === 1 ? 'credit' : 'credits'}`;
}

/**
 * One creation's label in two parts, so a screen can weight the name and quiet the rest:
 * `name` "Kling 4.0" and `detail` "16:9 · 1080P · 143 credits" (empty where nothing is known).
 * `text` is the two on one line, as the reel draws it, and `spoken` is what a screen reader says.
 */
export function creationItemLabel(creation: PostMediaCreation): {
  name: string;
  detail: string;
  text: string;
  spoken: string;
} {
  const setupLine = creation.setup && creation.setup.length > 0 ? formatGenerationSetupLine(creation.setup) : '';
  const cost = creation.costCredits === undefined ? '' : creationCostLabel(creation.costCredits);
  const detail = [setupLine, cost].filter(Boolean).join(' · ');
  const spokenSetup = creation.setup && creation.setup.length > 0
    ? creation.setup.map(({ label, value }) => `${label} ${value}`).join(', ')
    : '';
  return {
    name: creation.modelLabel,
    detail,
    text: [creation.modelLabel, detail].filter(Boolean).join(' · '),
    spoken: [creation.modelLabel, spokenSetup, cost].filter(Boolean).join(', '),
  };
}

/** The chip a feed card draws on the item in view: "Kling 4.0" and "1/3". */
export function creationChipLabel(creation: PostMediaCreation, index: number, total: number): {
  name: string;
  position: string;
  spoken: string;
} {
  return {
    name: creation.modelLabel,
    position: `${index + 1}/${total}`,
    spoken: `${creation.modelLabel}, creation ${index + 1} of ${total}`,
  };
}

/** "Kling 4.0, Seedance 2 and Nano Banana 2.0": the title a composer suggests, each model once. */
export function suggestMultiCreationTitle(modelLabels: readonly string[]): string {
  const names = [...new Set(modelLabels.map((label) => label.trim()).filter(Boolean))];
  if (names.length === 0) return '';
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ─── Which creations a selection may take ───────────────────────────────────

/** What a film cut in the web's video editor and saved to Studio names as its model (`src/lib/edited-film.ts`): no model made it, and it has no prompt. */
export const EDITED_FILM_MODEL = 'magicbooklet-edit';

/** What the library knows of a creation, as far as a selection asks. */
export interface SelectableCreationLike {
  /** `succeeded` is finished; anything else is still running or failed. */
  status?: string | null;
  /** A template's or a one-tap template's result: never remixed, so never an item. */
  isTemplateResult?: boolean | null;
  /** What made it: a film cut in Edit has no recipe to share and nothing to remix, so it is never an item either. */
  model?: string | null;
  /** Its stored output is known to be gone. */
  outputUnavailable?: boolean | null;
  /** What it is: a post of several holds pictures and clips, so anything else named here is refused. */
  mediaKind?: string | null;
}

/** Why a creation cannot go in a post with others, or null when it can. The server stays the authority. */
export function creationSelectionRefusal(creation: SelectableCreationLike): string | null {
  if (creation.isTemplateResult) return MULTI_CREATION_WORDS.refusedTemplate;
  if (creation.model === EDITED_FILM_MODEL) return MULTI_CREATION_WORDS.refusedFilm;
  if (creation.status && creation.status !== 'succeeded') {
    return creation.status === 'failed' ? MULTI_CREATION_WORDS.refusedFailed : MULTI_CREATION_WORDS.refusedRunning;
  }
  if (creation.outputUnavailable) return MULTI_CREATION_WORDS.refusedUnavailable;
  if (creation.mediaKind && creation.mediaKind !== 'image' && creation.mediaKind !== 'video') {
    return MULTI_CREATION_WORDS.refusedKind;
  }
  return null;
}

/** Whether a selection of this size can be posted together, and whether it can take one more. */
export function multiCreationSelectionState(count: number): { canPost: boolean; canAdd: boolean; hint: string } {
  return {
    canPost: count >= MULTI_CREATION_MIN_ITEMS && count <= MULTI_CREATION_MAX_ITEMS,
    canAdd: count < MULTI_CREATION_MAX_ITEMS,
    hint: count < MULTI_CREATION_MIN_ITEMS
      ? MULTI_CREATION_WORDS.selectHint
      : `${count} selected · up to ${MULTI_CREATION_MAX_ITEMS}`,
  };
}

// ─── What the composers send ────────────────────────────────────────────────

/** Who can see a post, as the composers' three choices store it. */
type MultiCreationVisibility = 'public' | 'unlisted' | 'private';

/**
 * The form fields of a create (`POST /api/posts`), the same from both composers: the creations'
 * ids in order, the title, who sees the post and the mature mark. The Story is the post's text
 * (`body`), as the post composers send their own, so it has the 2,000 characters its field shows
 * and is drawn wherever a post's text is; a post with text is `mixed`, one without is `media`.
 */
export function multiCreationCreateFields(draft: {
  generationIds: readonly string[];
  title: string;
  story: string;
  visibility: MultiCreationVisibility;
  isNsfw: boolean;
}): Record<string, string> {
  const story = draft.story.trim();
  return {
    [MULTI_CREATION_FORM_FIELD]: JSON.stringify(draft.generationIds),
    title: draft.title.trim(),
    ...(story ? { body: story } : {}),
    visibility: draft.visibility,
    isNsfw: String(draft.isNsfw),
    postFormat: story ? 'mixed' : 'media',
  };
}

/**
 * The body of an edit (`PUT /api/posts/[id]`): the words, the mark and who sees the post. A
 * missing key keeps what is stored, so the media and the recipe stay. A caption kept from before
 * the Story was sent as text moves into it.
 */
export function multiCreationUpdateBody(draft: {
  title: string;
  story: string;
  visibility: MultiCreationVisibility;
  isNsfw: boolean;
}): { title: string; body: string | null; description: null; visibility: MultiCreationVisibility; isNsfw: boolean } {
  return {
    title: draft.title.trim(),
    body: draft.story.trim() || null,
    description: null,
    visibility: draft.visibility,
    isNsfw: draft.isNsfw,
  };
}

/** The Story an edit opens on: the post's text, or the caption of a post made before it was sent as text. */
export function multiCreationStory(post: { body?: string | null; description?: string | null }): string {
  return (post.body ?? '').trim() || (post.description ?? '').trim();
}

// ─── The server's refusals ──────────────────────────────────────────────────

/** The stable codes `POST /api/posts` refuses a multi-creation publish with. */
export const MULTI_CREATION_CODES = {
  count: 'CREATION_ITEMS_COUNT',
  notFound: 'CREATION_ITEM_NOT_FOUND',
  notFinished: 'CREATION_ITEM_NOT_FINISHED',
  notAvailable: 'CREATION_ITEM_NOT_AVAILABLE',
  recipeLocked: 'CREATION_ITEM_RECIPE_LOCKED',
  remixOfOthers: 'CREATION_ITEM_REMIX_OF_OTHERS',
  needsPaidRecipe: 'CREATION_ITEM_NEEDS_PAID_RECIPE',
} as const;

export type MultiCreationCode = (typeof MULTI_CREATION_CODES)[keyof typeof MULTI_CREATION_CODES];

/** What a composer says for each refusal. */
export const MULTI_CREATION_REFUSALS: Record<MultiCreationCode, string> = {
  CREATION_ITEMS_COUNT: `Choose ${MULTI_CREATION_MIN_ITEMS} to ${MULTI_CREATION_MAX_ITEMS} different creations to post together.`,
  CREATION_ITEM_NOT_FOUND: 'One of these creations could not be found. It may have been deleted.',
  CREATION_ITEM_NOT_FINISHED: 'One of these creations is not finished, so it cannot be posted yet.',
  CREATION_ITEM_NOT_AVAILABLE: 'One of these creations is archived or no longer available.',
  CREATION_ITEM_RECIPE_LOCKED: 'A template result, or a film from Edit, cannot go in a post with other creations. Publish it on its own.',
  CREATION_ITEM_REMIX_OF_OTHERS: 'A remix of someone else’s post cannot go in a post with other creations. Publish it on its own, so its original is credited.',
  CREATION_ITEM_NEEDS_PAID_RECIPE: 'One of these creations has a paid recipe, so it cannot go in a post whose recipe is free.',
};

/** What an edit is told when it asks for a paid recipe, or none, on such a post. */
export const MULTI_CREATION_RECIPE_STAYS_FREE = 'A post of several creations shares a free recipe for now.';

/**
 * What a creation's own post is told when it asks for a paid recipe while a post of several
 * creations holds the creation: that post shares the same prompt free, and paid stays paid
 * (owner, 2026-11-05) in whichever order the two posts are made.
 */
export const CREATION_FREE_ELSEWHERE_CODE = 'CREATION_FREE_ELSEWHERE';
export const CREATION_FREE_ELSEWHERE =
  'This creation is in a post of several creations, which shares its prompt free. Delete that post before you sell this recipe.';

/** What a creation's own post is told when moderation took down a post of several that holds it. */
export const CREATION_TAKEN_DOWN_ELSEWHERE_CODE = 'CREATION_TAKEN_DOWN_ELSEWHERE';
export const CREATION_TAKEN_DOWN_ELSEWHERE =
  'This creation is on a post that moderation took down, so it cannot be posted.';

// ─── Words ──────────────────────────────────────────────────────────────────

export const MULTI_CREATION_WORDS = {
  /** The Studio and library action. */
  postTogether: 'Post together',
  select: 'Select',
  cancel: 'Cancel',
  selectHint: `Select ${MULTI_CREATION_MIN_ITEMS} to ${MULTI_CREATION_MAX_ITEMS} creations`,
  /** The composer's heading over the strip of creations. */
  composerHeading: 'Creations in this post',
  composerOrderHint: 'They show in this order. The first one is the cover.',
  /** Editing such a post: its words and who sees it change, its creations do not. */
  editHeading: 'Edit post',
  editOrderHint: 'A post keeps its creations and their order.',
  saveChanges: 'Save changes',
  /** A place in the post whose creation was deleted: the picture or clip stays, unnamed. */
  removedCreation: 'Deleted creation',
  /** Beside the creation a details list is opened from: the one Remix would start from. */
  inView: 'In view',
  /** Under the composers' mature switch where a creation's own post already carries the mark. */
  matureFromCreation: 'One of these creations is marked mature on its own post, so this post is covered too.',
  /** What the recipe says of itself on such a post. */
  recipeLine: 'The recipe holds each creation’s exact prompt, and Remix comes with it.',
  rail: 'Creations in this post',
  refusedRunning: 'Still being made',
  refusedFailed: 'This run failed',
  refusedTemplate: 'Template results are posted on their own',
  refusedFilm: 'Films from Edit are posted on their own',
  refusedUnavailable: 'Its file is no longer available',
  /** A track or a text result: a post of several holds pictures and clips. */
  refusedKind: 'Only pictures and clips go in a post together',
} as const;

/** "Remix with Kling 4.0", or "Recreate with Kling 4.0" on the creator's own post. */
export function remixWithModelLabel(modelLabel: string, options: { own?: boolean } = {}): string {
  return `${options.own ? 'Recreate' : 'Remix'} with ${modelLabel}`;
}
