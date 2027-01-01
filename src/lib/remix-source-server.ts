import 'server-only';
import { remixCreditParentTitle } from '@/lib/post-remix-credit';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import { logBackendError } from '@/lib/backend-logger';

import type { NextRequest } from 'next/server';

import { isGuestUser, isOwnOrLinkedAccountId } from '@/lib/account-identity';
import { normalizeSubmittedElementDescriptors } from '@/lib/image-elements';
import {
  buildLegacyGenerationInputMedia,
  findUncapturedInputMediaTypes,
  loadGenerationInputMediaMap,
  preparedSeedanceAssetIdsFor,
  referenceVideoRunPlaces,
  sanitizeWorkflowSettingsForRemix,
  toRemixAssetDescriptor,
  toRemixerInputMedia,
  toRemixImageElement,
  toRemixSubjects,
  type GenerationInputMediaItem,
} from '@/lib/generation-input-media';
import { REMIX_SOURCE_RATE_LIMIT, enforceBackendRateLimit } from '@/lib/backend-rate-limit';
import { isAudioModel, isImageModel, isMotionModel } from '@/lib/models';
import {
  REMIX_UNLOCK_REQUIRED_CODE,
  REMIX_UNLOCK_REQUIRED_MESSAGE,
  EDITED_FILM_REMIX_CODE,
  EDITED_FILM_REMIX_MESSAGE,
  TEMPLATE_RESULT_REMIX_CODE,
  TEMPLATE_RESULT_REMIX_MESSAGE,
  resolveRemixAccess,
} from '@/lib/remix-access';
import {
  type RemixMediaAssetDescriptor,
  isMotionGeneration,
  motionInputDescriptors,
  normalizeRemixMediaAssetDescriptor,
  type RemixResolvedAsset,
  type RemixResolvedImageElement,
  type RemixSourceBundle,
  type RemixSourcePost,
  type RemixSourceResult,
} from '@/lib/remix-source';
import { isRecipeFileInput } from '@/lib/generation-input-origin';
import {
  loadGenerationRecipeReferenceCopies,
  loadGenerationRecipeRemixInputsByPostId,
  type GenerationReferenceCopy,
} from '@/lib/post-resource-bundles-server';
import { holdBackFromRemix, remixInputSlotsOf, remixSlotWords, resolveWithheldRemixInputs, WITHHELD_INPUTS_RESTORE_ISSUE } from '@/lib/remix-input-slots-server';
import { createServiceClient, createUserClient, resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import {
  getUserOwnedStoredMediaLocation,
  parseCanonicalStorageObjectPath,
} from '@/lib/storage-ownership';
import type { ShowcaseItemCategory } from '@/lib/showcase';
import { loadProfileHandle } from '@/lib/profile-server';
import { wholeSavedPrompt } from '@/lib/whole-saved-prompt';
import type { PresetRunLink } from '@/lib/preset-result';
import type { TemplateRunLink } from '@/lib/template-result';

type RemixSourceGenerationRow = TemplateRunLink & PresetRunLink & {
  id: string;
  user_id: string | null;
  is_public: boolean | null;
  share_input_media_for_remix?: boolean | null;
  output_url: string | null;
  showcase_asset_path: string | null;
  category: string | null;
  model: string | null;
  prompt: string | null;
  title: string | null;
  creation_mode?: string | null;
  workflow_settings: Record<string, unknown> | null;
  remix_recipe_mode?: string | null;
};

type ResultGenerationRow = Pick<
  RemixSourceGenerationRow,
  'id' | 'user_id' | 'is_public' | 'output_url' | 'showcase_asset_path'
>;

const GENERATION_SELECT =
  'id, user_id, is_public, share_input_media_for_remix, output_url, showcase_asset_path, category, creation_mode, model, prompt, title, workflow_settings, template_run_id, template_run_step_id, preset_version_id, remix_recipe_mode';

// The proxy's answer to a guest on a registered-only path, word for word: the
// app already reads this code as "sign in to do that".
const GUEST_REGISTRATION_REQUIRED_MESSAGE = 'Create an account to use this feature.';
const GUEST_REGISTRATION_REQUIRED_CODE = 'REGISTRATION_REQUIRED';

export class RemixSourceError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'RemixSourceError';
    this.status = status;
    if (code) this.code = code;
  }
}

/**
 * What kind of media the source *result* is — not which tool made it. Motion
 * output is a video, so motion answers 'video' here on purpose. The tool
 * question is resolveRemixTool in remix-tools; the two look similar and are
 * not interchangeable.
 */
function normalizeCategory(category: string | null, model: string | null): ShowcaseItemCategory | null {
  if (category === 'motion' || category === 'ugc-ad') return 'video';
  if (category === 'image' || category === 'video') return category;

  if (!model) {
    return null;
  }

  if (isImageModel(model)) {
    return 'image';
  }

  if (isMotionModel(model)) {
    return 'video';
  }

  if (isAudioModel(model)) {
    return null;
  }

  return 'video';
}

function toResultMediaType(category: ShowcaseItemCategory): RemixSourceResult['mediaType'] {
  return category === 'image' ? 'image' : 'video';
}

/** The creation's public showcase copy, as its stored path names it: a file of its own showcase folder, or none. */
function canonicalShowcasePath(generationId: string, showcaseAssetPath: string | null): string | null {
  const canonicalPath = showcaseAssetPath
    ? parseCanonicalStorageObjectPath(showcaseAssetPath, { minimumSegments: 3 })
    : null;
  return canonicalPath?.startsWith(`showcase/${generationId}/`) ? canonicalPath : null;
}

function getShowcaseAssetUrl(
  adminSupabase: ReturnType<typeof createServiceClient>,
  generationId: string,
  showcaseAssetPath: string
): string | null {
  const canonicalPath = canonicalShowcasePath(generationId, showcaseAssetPath);
  if (!canonicalPath) return null;
  const { data } = adminSupabase.storage.from('showcase_media').getPublicUrl(canonicalPath);
  return data.publicUrl;
}

async function resolveGenerationResultUrl(
  adminSupabase: ReturnType<typeof createServiceClient>,
  generation: ResultGenerationRow
): Promise<string | null> {
  if (generation.showcase_asset_path) {
    return getShowcaseAssetUrl(
      adminSupabase,
      generation.id,
      generation.showcase_asset_path,
    );
  }

  if (!generation.output_url) {
    return null;
  }

  if (!generation.user_id) return null;
  return resolveOwnedStoredMediaUrl(
    adminSupabase,
    generation.output_url,
    generation.user_id,
  );
}

/**
 * How long a creation's showcase clip is, as its post's media row measured that
 * very file (`media-preview-repair.ts`), so a remixer's "Use as reference" is
 * told rather than reading the clip. Once the feed's rendition of the clip is
 * built the row holds the rendition's length instead, a re-timed encode that
 * can end a frame off the file the start measures, so a row with a rendition
 * gives none. None either where no row has measured it yet or the read fails:
 * the creator then reads the clip itself, as it did before.
 */
async function loadShowcaseClipSeconds(
  adminSupabase: ReturnType<typeof createServiceClient>,
  generation: Pick<ResultGenerationRow, 'id' | 'showcase_asset_path'>,
): Promise<number | undefined> {
  const showcasePath = canonicalShowcasePath(generation.id, generation.showcase_asset_path);
  if (!showcasePath) return undefined;
  const { data, error } = await adminSupabase
    .from('post_media')
    .select('duration_seconds, posts!inner(generation_id)')
    .eq('posts.generation_id', generation.id)
    .eq('storage_path', showcasePath)
    .is('rendition_storage_path', null)
    .not('duration_seconds', 'is', null)
    .limit(1);
  if (error) {
    logBackendError('failed_to_load_remix_source_clip_length', { error });
    return undefined;
  }
  const seconds = Number((data as Array<{ duration_seconds: number | string | null }> | null)?.[0]?.duration_seconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

async function resolveUploadsStoragePathUrl(
  adminSupabase: ReturnType<typeof createServiceClient>,
  storagePath: string,
  allowedOwnerUserId: string | null
): Promise<string | null> {
  if (!allowedOwnerUserId) {
    return null;
  }

  const location = getUserOwnedStoredMediaLocation(storagePath, allowedOwnerUserId, {
    allowedBuckets: ['uploads'],
  });
  if (!location) return null;

  const { data, error } = await adminSupabase.storage
    .from(location.bucket)
    .createSignedUrl(location.filePath, 3600);

  if (error || !data?.signedUrl) {
    logBackendError('failed_to_sign_remix_source_upload_asset', { error: error });
    return null;
  }

  return data.signedUrl;
}

async function fetchGenerationById(
  adminSupabase: ReturnType<typeof createServiceClient>,
  generationId: string,
  allowedOwnerUserId: string | null
): Promise<ResultGenerationRow | null> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('id, user_id, is_public, output_url, showcase_asset_path')
    .eq('id', generationId)
    .maybeSingle();

  if (error) {
    logBackendError('failed_to_fetch_remix_referenced_generation', { error: error });
    return null;
  }

  const generation = data as ResultGenerationRow | null;
  if (!generation) {
    return null;
  }

  if (generation.user_id !== allowedOwnerUserId && !generation.is_public) {
    return null;
  }

  return generation;
}

/**
 * The post a remix names in its creator: its title and its creator's handle.
 * Null when its creator has no handle to name.
 */
async function loadRemixSourcePost(
  adminSupabase: ReturnType<typeof createServiceClient>,
  post: { id: string; user_id: string | null },
): Promise<RemixSourcePost | null> {
  if (!post.user_id) return null;
  const [titleRead, creatorUsername] = await Promise.all([
    adminSupabase.from('posts').select('title, body, post_format, is_nsfw').eq('id', post.id).maybeSingle(),
    loadProfileHandle(adminSupabase, post.user_id),
  ]);
  if (!creatorUsername || titleRead.error) return null;
  const row = titleRead.data as { title: string | null; body: string | null; post_format: string | null; is_nsfw: boolean | null } | null;
  // Named as the post's credit names it (`remixCreditParentTitle`): its title or the start of its
  // writing, never the prompt or a recipe's setup text, and "Mature content" under an NSFW cover.
  const title = row
    ? remixCreditParentTitle({ title: row.title, body: row.body, post_format: row.post_format, is_nsfw: row.is_nsfw })
    : 'Untitled Creation';
  return { id: post.id, title, creatorUsername };
}

export async function loadRemixSourceBundle(
  request: NextRequest,
  generationId: string,
  options?: {
    postId?: string | null;
  }
): Promise<RemixSourceBundle> {
  const trimmedGenerationId = generationId.trim();
  if (!trimmedGenerationId) {
    throw new RemixSourceError('Missing generation ID', 400);
  }

  const userSupabase = createUserClient(request);
  const {
    data: { user },
    error: authError,
  } = await getVerifiedAuthUserResult(userSupabase);

  if (authError || !user) {
    throw new RemixSourceError('Unauthorized', 401);
  }

  const adminSupabase = createServiceClient();

  // Enforced here rather than in the adapter because this is the first point
  // where the caller is known. Everything below is service-role work.
  await enforceBackendRateLimit(adminSupabase, {
    ...REMIX_SOURCE_RATE_LIMIT,
    key: user.id,
  });

  const { data: generation, error } = await adminSupabase
    .from('generations')
    .select(GENERATION_SELECT)
    .eq('id', trimmedGenerationId)
    .maybeSingle();

  if (error) {
    logBackendError('failed_to_fetch_remix_source_generation', { error: error });
    throw new RemixSourceError('Failed to load remix source', 500);
  }

  const typedGeneration = generation as RemixSourceGenerationRow | null;

  // The route admits a guest (route-identity-policy.ts) so that a guest can
  // make one of its own creations again. Restoring anyone else's, a public
  // post or a bought recipe alike, is remixing it, and that takes an account
  // (POST /api/showcase/remix is registered-only). A guest is never the target
  // of a merge, so its own id is all "own or linked" holds for it; the shared
  // question is asked anyway. A generation that does not exist gets the same
  // answer, so a guest cannot tell someone's private creation from none.
  if (isGuestUser(user)) {
    const guestOwnsGeneration = typedGeneration
      ? await isOwnOrLinkedAccountId(adminSupabase, user.id, typedGeneration.user_id)
      : false;
    if (!guestOwnsGeneration) {
      throw new RemixSourceError(
        GUEST_REGISTRATION_REQUIRED_MESSAGE,
        403,
        GUEST_REGISTRATION_REQUIRED_CODE,
      );
    }
  }

  if (!typedGeneration) {
    throw new RemixSourceError('Remix source not found', 404);
  }

  // A create page reaches this loader straight from its own URL, so it must
  // apply exactly the gate POST /api/showcase/remix applies, or that gate is
  // one hop from being bypassed. Owned means the caller's id or a guest
  // identity since linked to it. Anyone else needs the generation's post to be
  // exposed right now, no block between them, and any remix-enabled recipe on
  // the post unlocked. A template's result is restored for nobody. Every
  // refusal but the unlock, and the owner's own template result, answers 404,
  // so the gate never confirms that someone else's private source exists.
  const access = await resolveRemixAccess({
    adminSupabase,
    viewerUserId: user.id,
    generation: {
      id: typedGeneration.id,
      user_id: typedGeneration.user_id,
      is_public: typedGeneration.is_public,
      share_input_media_for_remix: typedGeneration.share_input_media_for_remix ?? null,
      template_run_id: typedGeneration.template_run_id ?? null,
      template_run_step_id: typedGeneration.template_run_step_id ?? null,
      preset_version_id: typedGeneration.preset_version_id ?? null,
      model: typedGeneration.model,
      remix_recipe_mode: typedGeneration.remix_recipe_mode ?? null,
    },
    requestedPostId: options?.postId ?? null,
  });
  if (!access.allowed) {
    if (access.reason === 'unlock_required') {
      throw new RemixSourceError(REMIX_UNLOCK_REQUIRED_MESSAGE, 403, REMIX_UNLOCK_REQUIRED_CODE);
    }
    if (access.reason === 'template_result') {
      throw new RemixSourceError(TEMPLATE_RESULT_REMIX_MESSAGE, 400, TEMPLATE_RESULT_REMIX_CODE);
    }
    if (access.reason === 'edited_film') {
      throw new RemixSourceError(EDITED_FILM_REMIX_MESSAGE, 400, EDITED_FILM_REMIX_CODE);
    }
    throw new RemixSourceError('Remix source not found', 404);
  }
  const isOwner = access.basis === 'owner';
  // Whom the creator names (owner, 2026-11-05): the post being remixed and its
  // creator, who hears of the remix. Read beside the rest; a remix of one's own
  // creation names no one.
  const sourcePostRead = !isOwner && access.post
    ? loadRemixSourcePost(adminSupabase, access.post).catch(() => null)
    : Promise.resolve(null);

  const category = normalizeCategory(typedGeneration.category, typedGeneration.model);
  if (!category) {
    throw new RemixSourceError('This creation type does not support remix media restoration', 400);
  }
  // Read beside the run's inputs below, which it needs nothing from. It answers a
  // failure with no length, and the catch keeps a refusal thrown meanwhile from
  // leaving it unhandled.
  const resultMediaType = toResultMediaType(category);
  const resultSecondsRead = resultMediaType === 'video'
    ? loadShowcaseClipSeconds(adminSupabase, typedGeneration).catch(() => undefined)
    : Promise.resolve(undefined);

  const workflowSettings =
    typedGeneration.workflow_settings && typeof typedGeneration.workflow_settings === 'object'
      ? typedGeneration.workflow_settings
      : {};
  // The creator's own reuse of a creation whose prompt was saved cut gets the rest back where the run
  // kept it. Anyone else is given the saved prompt, as ever.
  const prompt = isOwner
    ? wholeSavedPrompt({ prompt: typedGeneration.prompt, model: typedGeneration.model, workflowSettings })
    : typedGeneration.prompt;
  const isMotionWorkflow = isMotionGeneration({
    category: typedGeneration.category,
    creationMode: typedGeneration.creation_mode,
    workflowSettings,
  });
  // The run's own kept inputs are read for the owner and for a remix the
  // creator shared them with. A bought recipe's come from its post, below.
  const readsRunInputs = isOwner || access.includeSharedInputMedia;
  const slotTool = isMotionWorkflow ? 'motion' : category === 'image' ? 'image' : 'video';
  const slotWords = remixSlotWords(prompt, workflowSettings);
  let effectiveWorkflowSettings = sanitizeWorkflowSettingsForRemix(workflowSettings, isOwner ? 'owner' : 'without-inputs');
  const durableInputMediaMap = readsRunInputs
    ? await loadGenerationInputMediaMap({
        supabase: adminSupabase,
        generationIds: [typedGeneration.id],
        urlMode: 'signed',
        // Taken for "nothing kept", a failed read would hand anyone but the
        // owner the uploads the run's settings name, just below.
        throwOnError: !isOwner,
      })
    : new Map<string, GenerationInputMediaItem[]>();
  let inputMedia = durableInputMediaMap.get(typedGeneration.id) ?? [];
  const hasDurableInputMedia = inputMedia.length > 0;

  if (readsRunInputs && !hasDurableInputMedia) {
    inputMedia = await buildLegacyGenerationInputMedia({
      supabase: adminSupabase,
      generationId: typedGeneration.id,
      ownerUserId: typedGeneration.user_id,
      category: typedGeneration.category,
      workflowSettings,
    });
  }

  // Bought recipe media is restored from the post the gate verified, never
  // from the id the caller put in the URL.
  const recipeInputs = !readsRunInputs && access.recipeEntitled && access.post
    ? await loadGenerationRecipeRemixInputsByPostId({
      postId: access.post.id,
      generationId: typedGeneration.id,
      viewerUserId: user.id,
      adminSupabase,
      throwOnError: true,
      })
    : { inputMedia: [], recipeFiles: [] };
  // Anyone else is given none of the run's inputs (owner, 2026-11-03): an
  // empty slot for each, and for someone who bought the post's recipe (a
  // retired one too: it stays its buyers'), the inputs that recipe holds
  // copies of instead. Read from the recipe the gate read, never a post the
  // caller named.
  const withheldInputs = !readsRunInputs && !access.recipeEntitled
    ? await resolveWithheldRemixInputs({
        adminSupabase,
        generation: typedGeneration,
        workflowSettings,
        tool: slotTool,
        recipe: access.recipe ?? null,
        viewerUserId: user.id,
      })
    : null;
  // A file of someone else's recipe the creator's run used through their unlock
  // is theirs alone (owner, 2026-11-03): a remix the creator shares their inputs
  // with, or whose recipe hands them over, gets an empty slot in its place.
  // A subject that would be left with fewer pictures than a subject takes is held back whole, for its slot.
  const creatorIds = new Set(typedGeneration.user_id ? [typedGeneration.user_id] : []);
  const recipeFileIds = new Set(recipeInputs.recipeFiles.map((item) => item.id));
  // ...unless it came through the recipe the creator's run remixed and their recipe passed it on (remix
  // plan, phase 1b; owner, 2026-11-05: a remix's recipe holds what its run used): a remix that unlocked
  // that recipe restores it from the recipe's copy, as long as the copy is served. Whichever way the
  // inputs come (shared by the creator, or handed over by the recipe), only someone who unlocked the
  // recipe gets them (`loadGenerationRecipeReferenceCopies` reads no copy for anyone else). Only the
  // files that came through the run's own remixed recipe are asked about, and a read that fails leaves
  // them as slots with a restore issue rather than failing the remix (#708's max review).
  const runRecipeFiles = isOwner
    ? []
    : readsRunInputs
      ? inputMedia.filter((item) => isRecipeFileInput(item, creatorIds))
      : recipeInputs.recipeFiles;
  let passedOnUnread = false;
  const passedOnCopies = access.recipe && runRecipeFiles.length > 0
    ? await loadGenerationRecipeReferenceCopies({
        adminSupabase,
        recipe: access.recipe,
        generationId: typedGeneration.id,
        viewerUserId: user.id,
        inputRowIds: runRecipeFiles.map((item) => item.id),
      }).catch((error: unknown) => {
        // Those files stay slots, and the remix is told its inputs could not all be read.
        logBackendError('remix_source_passed_on_copies_unread', { error });
        passedOnUnread = true;
        return new Map<string, GenerationReferenceCopy>();
      })
    : new Map<string, GenerationReferenceCopy>();
  const handOver = isOwner
    ? { handedOn: inputMedia, heldBack: [] }
    : readsRunInputs
      ? holdBackFromRemix(inputMedia, (item) => isRecipeFileInput(item, creatorIds) && !passedOnCopies.has(item.id), slotTool)
      : holdBackFromRemix(
        [...recipeInputs.inputMedia, ...recipeInputs.recipeFiles],
        (item) => recipeFileIds.has(item.id) && !passedOnCopies.has(item.id),
        slotTool,
      );
  const keptInputMedia = handOver.handedOn;
  // Never with a link: a held-back input only names its slot.
  const heldBackRecipeFiles = handOver.heldBack.map((item) => ({ ...item, url: null }));
  // Each reference clip's place in the run, read off the rows as kept, the held-back ones among them:
  // the clips a remix is handed close up, and a prompt can name the run's first.
  const referenceVideoPlaces = withheldInputs?.referenceVideoPlaces
    ?? referenceVideoRunPlaces([...handOver.handedOn, ...handOver.heldBack], workflowSettings);
  const inputSlots = withheldInputs?.inputSlots ?? remixInputSlotsOf(heldBackRecipeFiles, { tool: slotTool, words: slotWords });
  if (!isOwner && (readsRunInputs || access.recipeEntitled)) {
    // A remix the inputs are handed to is given the prepared assets of the inputs it is handed, each
    // with the input it was prepared from and in their places among them, which is how a restore pairs
    // them. An asset id runs the file it was prepared from (2026-11-04 re-review): none goes with a
    // held-back file, an input never kept, or a recipe file, nor to a recipe that hands over no input.
    // A file restored from the recipe's copy takes no asset of the creator's: it was prepared from the
    // creator's own kept file, theirs alone (phase 1b's review). The remix prepares its own. It keeps
    // its place with a null, as a restore pairs assets by position (#708's max review).
    const handedOverIds = new Set(keptInputMedia.map((item) => item.id));
    const passedOnIds = new Set(keptInputMedia.filter((item) => isRecipeFileInput(item, creatorIds)).map((item) => item.id));
    const prepared = preparedSeedanceAssetIdsFor(
      workflowSettings.seedanceAssets,
      [...keptInputMedia, ...heldBackRecipeFiles],
      handedOverIds,
      creatorIds,
      passedOnIds,
    );
    if (prepared) effectiveWorkflowSettings = { ...effectiveWorkflowSettings, seedanceAssets: prepared };
  }
  // What anyone but the owner restores from: each row cut down to its copy and
  // what a restore reads (`toRemixerInputMedia`), or to the recipe's copy of it.
  const referencedGenerationCache = new Map<string, Promise<ResultGenerationRow | null>>();
  const referencedGeneration = (generationId: string) => {
    if (!referencedGenerationCache.has(generationId)) {
      referencedGenerationCache.set(generationId, fetchGenerationById(adminSupabase, generationId, typedGeneration.user_id));
    }
    return referencedGenerationCache.get(generationId)!;
  };
  // The creation an input came from, as anyone but the owner is told it: only while that
  // creation is public. Any other is the creator's own, which they may have shared by link, and a
  // run started from its id is counted on that post, so its id is told by that post's link alone
  // (PR 1020's re-review). A start reads an input by its creation only while it is public anyway.
  const sourceCreationTold = async (generationId: string | null | undefined): Promise<string | null> => {
    if (!generationId || isOwner) return generationId ?? null;
    return (await referencedGeneration(generationId))?.is_public === true ? generationId : null;
  };
  const restoredInputMedia = isOwner
    ? keptInputMedia
    : await Promise.all([
      ...keptInputMedia.map((item) => {
        const copy = passedOnCopies.get(item.id);
        return copy ? { ...toRemixerInputMedia(item), storagePath: copy.storagePath, url: copy.url } : toRemixerInputMedia(item);
      }),
      ...(withheldInputs?.restoredFromCopies ?? []),
    ].map(async (item) => (
      item.sourceGenerationId ? { ...item, sourceGenerationId: await sourceCreationTold(item.sourceGenerationId) } : item
    )));

  const restoreIssues: string[] = withheldInputs?.restoreIssue ? [withheldInputs.restoreIssue] : [];
  if (passedOnUnread && !restoreIssues.includes(WITHHELD_INPUTS_RESTORE_ISSUE)) restoreIssues.push(WITHHELD_INPUTS_RESTORE_ISSUE);
  // Keeping inputs fails one item at a time, so the kept rows can hold less
  // than the recipe used. Say so: otherwise a remix restores the kept part as
  // if it were the whole recipe. Read without signing anything.
  if (readsRunInputs && hasDurableInputMedia) {
    const declaredInputMedia = await buildLegacyGenerationInputMedia({
      supabase: adminSupabase,
      generationId: typedGeneration.id,
      ownerUserId: typedGeneration.user_id,
      category: typedGeneration.category,
      workflowSettings,
      urlMode: 'none',
    });
    for (const { mediaType } of findUncapturedInputMediaTypes(declaredInputMedia, inputMedia)) {
      restoreIssues.push(`input-media-not-kept:${mediaType}`);
    }
  }
  const resolveDescriptorUrl = async (
    descriptor: RemixMediaAssetDescriptor,
    issueLabel: string
  ): Promise<string | null> => {
    if (descriptor.storagePath) {
      const signedUrl = await resolveUploadsStoragePathUrl(
        adminSupabase,
        descriptor.storagePath,
        typedGeneration.user_id
      );
      if (signedUrl) {
        return signedUrl;
      }

      restoreIssues.push(issueLabel);
      return null;
    }

    if (descriptor.sourceGenerationId) {
      const referenced = await referencedGeneration(descriptor.sourceGenerationId);
      if (!referenced) {
        restoreIssues.push(issueLabel);
        return null;
      }

      const resolvedUrl = await resolveGenerationResultUrl(adminSupabase, referenced);
      if (resolvedUrl) {
        return resolvedUrl;
      }

      restoreIssues.push(issueLabel);
      return null;
    }

    restoreIssues.push(issueLabel);
    return null;
  };

  const resolveElementDescriptors = async (
    issuePrefix: string
  ): Promise<RemixResolvedImageElement[]> => {
    const elements = normalizeSubmittedElementDescriptors(workflowSettings.elements);

    return Promise.all(
      elements.map(async (element) => ({
        ...element,
        sourceGenerationId: await sourceCreationTold(element.sourceGenerationId),
        url: await resolveDescriptorUrl(
          {
            kind: 'image',
            label: element.displayName,
            storagePath: element.storagePath ?? null,
            sourceGenerationId: element.sourceGenerationId ?? null,
          },
          `${issuePrefix}:${element.displayName}`
        ),
      }))
    );
  };

  const resolveAssetDescriptor = async (
    value: unknown,
    expectedKind: 'image' | 'video',
    issueLabel: string
  ): Promise<RemixResolvedAsset | null> => {
    const descriptor = normalizeRemixMediaAssetDescriptor(value, expectedKind);
    if (!descriptor) {
      return null;
    }

    return {
      ...descriptor,
      sourceGenerationId: await sourceCreationTold(descriptor.sourceGenerationId),
      url: await resolveDescriptorUrl(descriptor, issueLabel),
    };
  };

  const [resultUrl, resultSeconds, sourcePost] = await Promise.all([
    resolveGenerationResultUrl(adminSupabase, typedGeneration),
    resultSecondsRead,
    sourcePostRead,
  ]);
  const result: RemixSourceResult | null = {
    mediaType: resultMediaType,
    url: resultUrl,
    ...(resultUrl && resultSeconds !== undefined ? { durationSeconds: resultSeconds } : {}),
  };

  if (!resultUrl) {
    restoreIssues.push('result');
  }

  const bundle: RemixSourceBundle = {
    generation: {
      id: typedGeneration.id,
      title: typedGeneration.title?.trim() || 'Untitled Creation',
      prompt: prompt?.trim() || '',
      category,
      model: typedGeneration.model || '',
    },
    result,
    inputs: {},
    // The rows themselves go to the owner only. Beside each kept copy they hold
    // the path the creator's upload was staged under and the link the run read
    // it from, both naming the file. Anyone else restores from `inputs`, which
    // is built below from the same rows cut down to what a restore reads.
    ...(isOwner ? { inputMedia: keptInputMedia } : {}),
    // Not restore failures: never in `restoreIssues`.
    ...(inputSlots.length > 0 ? { inputSlots } : {}),
    workflowSettings: effectiveWorkflowSettings,
    restoreIssues,
    ...(sourcePost ? { sourcePost } : {}),
  };

  if (restoredInputMedia.length > 0) {
    const referenceImages = restoredInputMedia.filter((item) => item.mediaType === 'image' && item.role === 'reference_image');

    referenceImages.forEach((item, index) => {
      if (!item.url) {
        restoreIssues.push(`image-element:${item.label ?? `Reference image ${index + 1}`}`);
      }
    });

    if (category === 'image') {
      bundle.inputs.image = {
        elements: referenceImages.map((item, index) => toRemixImageElement(item, index)),
      };
    }

    if (category === 'video' && !isMotionWorkflow) {
      const startFrame = restoredInputMedia.find((item) => item.role === 'start_frame');
      const endFrame = restoredInputMedia.find((item) => item.role === 'end_frame');
      if (startFrame && !startFrame.url) {
        restoreIssues.push('video-start-frame');
      }
      if (endFrame && !endFrame.url) {
        restoreIssues.push('video-end-frame');
      }
      const subjects = toRemixSubjects(restoredInputMedia);
      for (const subject of subjects) {
        if (subject.images.some((image) => !image.url)) {
          restoreIssues.push(`video-subject:${subject.displayName}`);
        }
      }

      bundle.inputs.video = {
        referenceMode: workflowSettings.referenceMode === 'elements' ? 'elements' : 'frames',
        startFrame: startFrame ? toRemixAssetDescriptor(startFrame) : null,
        endFrame: endFrame ? toRemixAssetDescriptor(endFrame) : null,
        elements: referenceImages.map((item, index) => toRemixImageElement(item, index)),
        referenceVideos: restoredInputMedia
          .filter((item) => item.mediaType === 'video' && item.role === 'reference_video')
          .map((item) => {
            const runPlace = referenceVideoPlaces.get(item.id);
            return { ...toRemixAssetDescriptor(item), ...(runPlace === undefined ? {} : { runPlace }) };
          }),
        referenceAudios: restoredInputMedia
          .filter((item) => item.mediaType === 'audio' && item.role === 'reference_audio')
          .map((item) => toRemixAssetDescriptor(item)),
        subjects,
      };
    }

    if (isMotionWorkflow) {
      // The catalog path stored these under plain reference roles until motion
      // runs got motion roles, in whatever slots the model declares (production's
      // Kling 3.0 declared imageReferences and videoReferences until release
      // kling-3-motion-inputs-20261101). A motion run holds one picture and one
      // clip, so for those rows the kind says which is which.
      const characterImage = restoredInputMedia.find((item) => item.role === 'character_image')
        ?? restoredInputMedia.find((item) => item.mediaType === 'image');
      const referenceVideo = restoredInputMedia.find((item) => item.role === 'motion_reference_video')
        ?? restoredInputMedia.find((item) => item.mediaType === 'video');
      if (characterImage && !characterImage.url) {
        restoreIssues.push('motion-character-image');
      }
      if (referenceVideo && !referenceVideo.url) {
        restoreIssues.push('motion-reference-video');
      }

      bundle.inputs.motion = {
        characterImage: characterImage ? toRemixAssetDescriptor(characterImage) : null,
        referenceVideo: referenceVideo ? toRemixAssetDescriptor(referenceVideo) : null,
      };
    }
  } else if (readsRunInputs && inputMedia.length === 0) {
    // Nothing kept and nothing named in the settings' kept shapes: what the settings say alone.
    if (category === 'image') {
      bundle.inputs.image = {
        elements: await resolveElementDescriptors('image-element'),
      };
    }

    if (category === 'video' && !isMotionWorkflow) {
      bundle.inputs.video = {
        referenceMode: workflowSettings.referenceMode === 'elements' ? 'elements' : 'frames',
        startFrame: await resolveAssetDescriptor(
          workflowSettings.startFrame,
          'image',
          'video-start-frame'
        ),
        endFrame: await resolveAssetDescriptor(workflowSettings.endFrame, 'image', 'video-end-frame'),
        elements: await resolveElementDescriptors('video-element'),
        referenceVideos: inputMedia
          .filter((item) => item.mediaType === 'video' && item.role === 'reference_video')
          .map((item) => toRemixAssetDescriptor(item)),
        referenceAudios: inputMedia
          .filter((item) => item.mediaType === 'audio' && item.role === 'reference_audio')
          .map((item) => toRemixAssetDescriptor(item)),
        subjects: toRemixSubjects(inputMedia),
      };
    }

    if (isMotionWorkflow) {
      const motionInputs = motionInputDescriptors(workflowSettings);
      bundle.inputs.motion = {
        characterImage: await resolveAssetDescriptor(
          motionInputs.characterImage,
          'image',
          'motion-character-image'
        ),
        referenceVideo: await resolveAssetDescriptor(
          motionInputs.referenceVideo,
          'video',
          'motion-reference-video'
        ),
      };
    }
  }

  return bundle;
}
