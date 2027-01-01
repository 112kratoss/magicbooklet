import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  AudioLines,
  ChevronDown,
  Image as ImageIcon,
  Plus,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Video,
  Wand2,
  X,
} from 'lucide-react-native';
import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Keyboard, Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View, type TextStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeyboardAvoidingArea, KeyboardInsetScrollView, useKeyboardHidden, useKeyboardShown } from '@/components/keyboard-aware';
import { MediaPreview, StableMediaImage } from '@/components/media-preview';
import { ModelList } from '@/components/model-list';
import { Overlay } from '@/components/overlay-host';
import { OverlayTextInput } from '@/components/overlay-text-input';
import { CreationPublishCardAction, CreationPublishCardBody } from '@/components/creation-publish-card';
import { PushOfferCard } from '@/components/push-offer-card';
import { RemixSourceRow, remixSourcePostOf, type RemixSourceSeed } from '@/components/remix-source-row';
import {
  AppText,
  ChoiceChip,
  IconButton,
  PrimaryButton,
  SecondaryButton,
  SegmentedControl,
} from '@/components/ui';
import { WhatsNewModelsStrip } from '@/components/whats-new-models-strip';
import { aiMakerOfModel, ensureAiDataConsent } from '@/lib/ai-data-consent';
import { ApiError } from '@/lib/api-client';
import { acquireActivityLock } from '@/lib/app-activity';
import { showConfirmDialog } from '@/lib/dialog';
import { reportGenerationOutput } from '@/lib/use-viewer-action-handlers';
import { useAuth } from '@/lib/auth';
import { openSignUpSheet, signUpNeededToCreate } from '@/lib/join-navigation';
import { env } from '@/lib/env';
import { remixSourcePostField } from '@/lib/remix-source-link';
import { countDraftMedia, heldDraftMedia, needsRemixReferenceRecovery, recoverRemixReferences, remixSourceMediaUrl, replaceDraftMediaSeedanceAsset, replaceDraftMediaUrl } from '@/lib/remix-draft-recovery';
import { holdsRemixOriginal, remixOriginalMedia, remixOriginalOf, remixOriginalPlace, replacedRemixOriginal, storedRemixOriginal, withRenewedRemixOriginal, type RemixOriginal, type RemixOriginalPlace } from '@/lib/remix-original-reference';
import { claimRemixFreshStart } from '@/lib/remix-opening';
import { findRemixLaunch, readRemixSourceTakingFreeRecipe, type RemixLaunchAnswer } from '@/lib/remix-start';
import { announceRecipeUnlocked } from '@/lib/recipe-unlocked-notice';
import { refreshUnlockedBundleCaches } from '@/lib/unlock-cache';
import { APP_CREATOR_OPENINGS } from '@/lib/app-creator-opening/app-creator-opening';
import { creatorParameterSummary } from '@/lib/creator-parameter-summary';
import { recordCreatorSession } from '@/lib/creator-session-diagnostics';
import { CREATION_DRAFT_FORMAT, clearPersistedCreationDrafts, loadOrdinaryCreationDrafts, loadPersistedCreationDrafts, ordinaryDraftScope, persistCreationDrafts, remixDraftScope } from '@/lib/creation-draft-resume';
import {
  clearPendingGenerationAttempt,
  GENERATION_ATTEMPT_CHOICE_MESSAGE,
  GENERATION_ATTEMPT_UNCONFIRMED_MESSAGE,
  generationStartRefusalCode,
  isAmbiguousGenerationStartFailure,
  loadPendingGenerationAttempt,
  reusableAttemptKey,
  savePendingGenerationAttempt,
  type PendingGenerationAttempt,
} from '@/lib/generation-attempts';
import {
  clearActiveGenerationRecord,
  loadActiveGenerationRecord,
  saveActiveGenerationRecord,
  type ActiveGenerationRecord,
} from '@/lib/active-generation-record';
import { createDraftSaveQueue } from '@/lib/draft-save-queue';
import { SheetBackdrop, SheetGrabber, SheetPanel, sheetMotion, useSheetDismissDrag, useSheetPresentation } from '@/components/sheet-chrome';
import { useReducedMotion } from '@/lib/motion';
import { CloseGlyph } from '@/lib/platform-glyphs';
import { trackOnboardingEvent } from '@/lib/onboarding';
import { generationPollMaxDelayMs, getGenerationOutput, getGenerationOutputs, pollGenerationStatus } from '@/lib/generation';
import { wakeOnGenerationSettledOrAppActive } from '@/lib/generation-settled-push';
import { devicePushQueryKey } from '@/lib/push-registration';
import { forgetQuotedCosts, recallQuotedCost, rememberQuotedCost } from '@/lib/quote-memo';
import {
  applyCatalogModelDefaults,
  applyVerifiedInputDurations,
  buildCatalogQuoteRequest,
  buildUnifiedCatalogGenerationRequest,
  catalogAppOutOfDateForRun,
  catalogDraftInputCounts,
  catalogDraftRunHandles,
  catalogMotionDraftSlotKeys,
  catalogMotionDraftSlotLabels,
  catalogMultiShotLimits,
  catalogPromptMeters,
  catalogRefusedRunPrice,
  catalogRemixSlotPlacement,
  catalogRunSlots,
  catalogStandbyReferencesReason,
  catalogStartRequest,
  catalogSubjectSlot,
  catalogVideoEnhancementOptions,
  catalogVideoRunReferenceMode,
  createOpeningCreationDraft,
  getCatalogDraftSettings,
  hasCreatorEditedPromptDuringRemix,
  hydrateCatalogCreationDraftFromRemixSource,
  modelNoLongerAvailableNotice,
  MOTION_INPUT_LABELS,
  multiShotTotalDuration,
  normalizeCreationDraftForCatalog,
  readVerifiedInputDurations,
  REFERENCE_DURATION_CHANGED_CODE,
  takesNamedClips,
  takesNamedTracks,
  validateCatalogCreationDraft,
  videoSettingsHiddenControlKeys,
  withNamedClipsAndTracks,
  type RefusedRunPrice,
} from '@/lib/generation-model-draft';
import { creatorLinkModelStep } from '@/lib/creator-link-model-view-model';
import {
  getActiveCatalogInputSlots,
  getCatalogModel,
  getCatalogModels,
  isUsableCatalogModel,
  catalogConditionsMatch,
  type CatalogControl,
  type CatalogGenerationRequest,
  type CatalogInputSlot,
  type CatalogPrimitive,
  type GenerationModelCatalog,
} from '@/lib/generation-model-catalog';
import {
  buildPromptEnhancementRequest,
  buildShotPromptEnhancementRequest,
  createDefaultCreationDraft,
  createMediaDraftFromUpload,
  createSubjectDraft,
  dismissRemixSlotsNotice,
  fillRemixInputSlot,
  motionClipLengthReading,
  nameUnnamedReferences,
  placedRemixInputSlots,
  placeName,
  promptNamesKeptReference,
  remixDraftSlotsNotice,
  REMIX_RESTORE_WARNING_MESSAGE,
  renameMediaDraft,
  renameSubjectDraft,
  replaceMediaDraftMedia,
  replaceShotPrompt,
  subjectAsReference,
  type CreationDraft,
  type ImageCreationDraft,
  type MediaDraft,
  type MotionCreationDraft,
  type ReferenceMode,
  type SubjectDraft,
  type VideoCreationDraft,
  videoDraftHandles,
  videoDraftReferenceMode,
  videoSubjects,
  withCreatorMediaHandle,
  withRemixSidesNamed,
} from '@/lib/media-creation-view-model';
import { REMIX_INPUT_SLOTS_NOTICE_LABEL, remixInputSlotAction, remixInputSlotTitle, type RemixInputSlot } from '@/lib/remix-input-slots/remix-input-slots';
import { assetDurationSeconds, pickAudioDocument, pickMedia, pickMediaList, uploadPickedMedia, type UploadedMedia } from '@/lib/media';
import { readMediaFileLength } from '@/lib/media-file-length';
import { listFilesInSentence, nameSaysNothing, readableFileName } from '@/lib/media-file-names';
import { isUploadCancelledError, runWeightedUploadQueue, type WeightedUploadQueueResult } from '@/lib/upload-file';
import { invalidateProfileCreations } from '@/lib/profile-media-query';
import { signedStorageUrlExpiresAt } from '@/lib/media-url-expiry';
import { referenceMatchesMention, type ActiveReferenceMention } from '@/lib/reference-mentions';
import { formatCreditAmount } from '@/lib/pricing';
import { withCreditCost, formatCreditCost } from '@/lib/generation-action-label';
import {
  generationWaitCountdownLabel,
  generationWaitDetail,
  generationQueueAhead,
  generationWaitPhase,
  generationWaitProgressPercent,
  generationWaitTitle,
  readGenerationWaitTiming,
} from '@/lib/generation-wait';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { hexWithAlpha } from '@/lib/eased-fade';
import { accentColor, appTheme, mediaColors, type ToolAccent } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useScreenSideInsets } from '@/lib/use-content-frame';
import { useReadableColumn } from '@/lib/use-readable-column';
import { CREATOR_CARD_HAND_OVER } from '@/lib/creation-publish';
import { useCreationPublishCard } from '@/lib/use-creation-publish-card';
import {
  createLayout,
  createPublishColumns,
  createPublishPlacement,
  createResultAspect,
  createResultMediaHeight,
  createResultFrameOverCard,
  createResultMediaHeightBesideCard,
  createResultMediaHeightOverCard,
  createResultMediaHeightOverMeasuredCard,
  createResultOverCardMeasuresWhileTyping,
  createResultOwnAspect,
  type CreateResultOverCardHeld,
  type CreateResultOverCardMeasures,
} from '@/lib/create-pane-layout';
import { creatorBarAction, creatorBarMessage, generationRunView, type CreatorBarAction, type GenerationRunView } from '@/lib/generation-run-view';
import { announceQueued } from '@/lib/accessibility-announcement';
import type { CreatorToolId, GenerationStartResponse, GenerationStatusResponse, PromptEnhancementLevel, PromptEnhancementRequest, PromptEnhancementResponse, PromptEnhancementWarning, SeedanceAssetResponse } from '@/lib/types';
import { SUBJECT_IMAGES_PER_NAME, SUBJECT_IMAGES_SLOT_KEY, subjectsPerRun, type ModelCatalogSummary, GENERATION_PROMPT_CEILING, MOTION_PROMPT_MAX_LENGTH } from '@/lib/model-catalog/protocol';
import { modelListSections, modelSearchText, olderVersionsOpenFor, type ModelListSection } from '@/lib/model-list-sections/model-list-sections';
import { createSeedanceAssetMetadata, isSeedance2VideoModelId, type SeedanceAssetKind, type SeedanceAssetMetadata } from '@/lib/model-catalog/seedance-assets';
import type { PromptLengthMeter } from '@/lib/model-catalog/provider-prompt-limits';
import { useGenerationModelCatalog } from '@/lib/use-generation-model-catalog';
import { useModelListPrices, type ModelListPricing } from '@/lib/use-model-list-prices';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { haptic } from '@/lib/haptics';
import { ParameterSlider } from '@/components/parameter-slider';
import { useFocusRequest } from '@/lib/use-focus-request';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { useRailReveal, type RailRevealRequest } from '@/lib/use-rail-reveal';
import { useReferenceMentionInput } from '@/lib/use-reference-mention-input';
import { usePromptMentionAnchor, usePromptMentionGeometry, type PromptMentionAnchor } from '@/lib/prompt-mention-anchor';
import { lineIndexAtOffset, placePromptMentionMenu, promptParagraphEnd } from '@/lib/prompt-mention-placement';
import { showActionSheet } from '@/lib/action-sheet';
import { useEnhanceWriterChoice } from '@/lib/enhance-writer-choice';
import {
  ENHANCE_WRITER_OPTIONS,
  FAST_ENHANCE_WRITER,
  enhanceButtonWords,
  enhanceFellBackNoteFor,
  enhanceWriterCostCredits,
  enhanceWriterLabel,
  enhanceWriterPriceLabel,
  type EnhanceWriterId,
} from '@/lib/enhance-writers/enhance-writers';

// The space each reference rail keeps after its last item: its scroller's end padding, and where
// a reveal leaves the item just added (`useRailReveal`).
const REFERENCE_RAIL_END_INSET = 16;
const REUSABLE_RAIL_END_INSET = 6;

// How long an insert from the Reference details sheet waits to put focus and the caret back in
// the prompt; the sheet takes 220 ms to leave (`SHEET_EXIT_DURATION` in sheet-chrome.tsx).
const REFERENCE_SHEET_INSERT_FOCUS_DELAY = 280;

const TOOL_META: Record<CreatorToolId, { title: string; accent: ToolAccent; subtitle: string }> = {
  image: {
    title: 'Image',
    accent: 'image',
    subtitle: 'Reference-aware image generation',
  },
  video: {
    title: 'Video',
    accent: 'video',
    subtitle: 'Frames, elements, sound, and shots',
  },
  motion: {
    title: 'Motion',
    accent: 'motion',
    subtitle: 'Character image plus motion video',
  },
};

function waitUntilAppActive(signal?: AbortSignal) {
  // React Native can briefly report null during startup. Only pause polling for
  // states that are explicitly known to be offscreen.
  const currentState = AppState?.currentState;
  if (currentState !== 'background' && currentState !== 'inactive') {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const abortError = () => {
      const error = new Error('Generation status check cancelled.');
      error.name = 'AbortError';
      return error;
    };
    if (signal?.aborted) {
      reject(abortError());
      return;
    }

    const cleanup = () => {
      subscription.remove();
      signal?.removeEventListener('abort', handleAbort);
    };
    const handleAbort = () => {
      cleanup();
      reject(abortError());
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      cleanup();
      resolve();
    });
    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

/** Calls back each time the app comes back to the front; returns the unsubscribe. */
function subscribeToAppActive(onActive: () => void) {
  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') onActive();
  });
  return () => subscription.remove();
}

function isTool(value: unknown): value is CreatorToolId {
  return value === 'image' || value === 'video' || value === 'motion';
}

/**
 * What the screen tells normalizeCreationDraftForCatalog about one tool's draft, built here for every
 * call, so the remix restore's baselines are normalized as the live drafts are. `linkPrompt` is the
 * prompt the screen's entry link put in its own tool's draft.
 */
function screenCatalogOptions(kind: CreatorToolId, screen: {
  touched: boolean;
  initialTool: CreatorToolId;
  missingIds: readonly string[];
  linkPrompt: string | null;
  revisionUnconfirmed: boolean;
}) {
  return {
    modelSelectionTouched: screen.touched,
    missingIds: screen.missingIds,
    // The model this screen put in a new draft itself: its opening.
    seededModelIds: [APP_CREATOR_OPENINGS[kind].modelId],
    seededPrompt: kind === screen.initialTool ? screen.linkPrompt : null,
    revisionUnconfirmed: screen.revisionUnconfirmed,
  };
}

function catalogControlDraftKey(draft: CreationDraft, controlKey: string) {
  return draft.tool === 'motion' && controlKey === 'resolution' ? 'mode' : controlKey;
}

function readCatalogControlDraftValue(
  draft: CreationDraft,
  control: CatalogControl,
): CatalogPrimitive {
  const key = catalogControlDraftKey(draft, control.key);
  const legacyValue = (draft as unknown as Record<string, unknown>)[key];
  if (
    typeof legacyValue === 'string'
    || typeof legacyValue === 'boolean'
    || (typeof legacyValue === 'number' && Number.isFinite(legacyValue))
  ) {
    return legacyValue;
  }
  return draft.catalogSettings?.[control.key] ?? control.defaultValue;
}

function writeCatalogControlDraftValue(
  draft: CreationDraft,
  control: CatalogControl,
  value: CatalogPrimitive,
): CreationDraft {
  const key = catalogControlDraftKey(draft, control.key);
  const legacyUpdate = Object.prototype.hasOwnProperty.call(draft, key)
    ? { [key]: value }
    : {};
  return {
    ...draft,
    ...legacyUpdate,
    catalogSettings: {
      ...(draft.catalogSettings ?? {}),
      [control.key]: value,
    },
  } as CreationDraft;
}

function withUniqueReferenceHandle(media: MediaDraft, existing: MediaDraft[]) {
  const base = media.displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'reference';
  const used = new Set(existing.map((item) => item.handle).filter((handle): handle is string => Boolean(handle)));
  let handle = `@${base}`;
  let suffix = 2;
  while (used.has(handle)) {
    handle = `@${base}_${suffix}`;
    suffix += 1;
  }
  return { ...media, handle };
}

function promptHandlePattern(handle: string, global = false) {
  const escapedHandle = handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\w@])${escapedHandle}(?![\\w])`, global ? 'g' : undefined);
}

function replacePromptHandle(prompt: string, handle: string, replacement = '') {
  return prompt
    .replace(promptHandlePattern(handle, true), `$1${replacement}`)
    .replace(/[ \t]+([,.;!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function promptContainsHandle(prompt: string, handle?: string | null) {
  if (!handle) return false;
  return promptHandlePattern(handle).test(prompt);
}

const ASPECT_RATIO_ORDER = ['auto', '1:1', '4:5', '3:4', '2:3', '9:16', '5:4', '4:3', '3:2', '16:9', '21:9'];

function orderAspectRatioOptions<T extends { value: string }>(options: T[]) {
  return options
    .map((option, index) => ({ option, index }))
    .sort((left, right) => {
      const leftOrder = ASPECT_RATIO_ORDER.indexOf(left.option.value.toLowerCase());
      const rightOrder = ASPECT_RATIO_ORDER.indexOf(right.option.value.toLowerCase());
      const normalizedLeft = leftOrder === -1 ? ASPECT_RATIO_ORDER.length : leftOrder;
      const normalizedRight = rightOrder === -1 ? ASPECT_RATIO_ORDER.length : rightOrder;
      return normalizedLeft - normalizedRight || left.index - right.index;
    })
    .map(({ option }) => option);
}

type CreatorCatalogModel = ReturnType<typeof getCatalogModels>[number];

function activeCatalogInputSlots(
  model: CreatorCatalogModel | null,
  draft: CreationDraft,
  /**
   * Which reference shape to ask about. Every slot a model declares is on screen at once,
   * so each group asks about its own shape: reading both off one "current" mode made the
   * reference slots report zero capacity until you were already in the reference mode,
   * which was only reachable from a control that capacity gated.
   */
  referenceMode: ReferenceMode = 'frames',
) {
  if (!model?.inputModes) return null;
  const settings = {
    ...getCatalogDraftSettings(draft, model),
    ...(draft.tool === 'video'
      ? { referenceMode, isMultiShot: draft.isMultiShot }
      : {}),
  };
  // Opened with what the draft holds, counted as the run counts it.
  return getActiveCatalogInputSlots(model, settings, catalogDraftInputCounts(draft, model));
}

function catalogInputSlot(
  model: CreatorCatalogModel | null,
  draft: CreationDraft,
  key: string,
  referenceMode: ReferenceMode = 'frames',
): CatalogInputSlot | null {
  return activeCatalogInputSlots(model, draft, referenceMode)?.find((slot) => slot.key === key) ?? null;
}

function catalogInputLimit(
  model: CreatorCatalogModel | null,
  draft: CreationDraft,
  key: string,
  legacyMax: number,
  referenceMode: ReferenceMode = 'frames',
) {
  if (!model?.inputModes) return legacyMax;
  return catalogInputSlot(model, draft, key, referenceMode)?.max ?? 0;
}

function catalogInputSupported(
  model: CreatorCatalogModel | null,
  draft: CreationDraft,
  key: string,
  legacySupported: boolean,
  referenceMode: ReferenceMode = 'frames',
) {
  if (!model?.inputModes) return legacySupported;
  return Boolean(catalogInputSlot(model, draft, key, referenceMode));
}

/**
 * True when a model's reference slots sit behind a reference-mode condition, which is what
 * makes them exclusive with the frame slots.
 *
 * Kling's video elements live in a mode with no conditions at all — deliberately, so they
 * can be attached alongside a start frame, which is what `kling-3.0/video` accepts
 * (`image_urls` and `kling_elements` in one request). Testing only "does this model have
 * any reference slot" locked the frames behind them and told the user "one per run".
 */
function modeGatedReferenceSlots(model: CreatorCatalogModel | null) {
  if (!model?.inputModes) return true;
  return model.inputModes.some((mode) => (
    (mode.conditions ?? []).length > 0
    && mode.slots.some((slot) => slot.role === 'reference')
  ));
}

function supportsReusableVideoInputs(
  model: CreatorCatalogModel | null,
  draft: VideoCreationDraft,
  shape: ReferenceMode,
) {
  if (!model) return false;
  if (model.inputModes) {
    // Subjects' pictures have a group of their own.
    return (activeCatalogInputSlots(model, draft, shape) ?? []).some((slot) => (
      slot.role === 'reference'
      && slot.key !== SUBJECT_IMAGES_SLOT_KEY
      && ['image', 'video', 'audio', 'character', 'preparedVoice'].includes(slot.kind)
    ));
  }
  // A descriptor without input modes sends its references in single shots only.
  return !draft.isMultiShot && Boolean(
    model.inputs.imageReferences
    || model.inputs.videoReferences
    || model.inputs.audioReferences
    || model.inputs.preparedAudioReferences
    || model.inputs.characterReferences
  );
}

/**
 * The shape a video run takes on this model, as the quote, the validator and the request
 * read it. A reference kept from another model, which this one has no slot for, no longer
 * makes a frames run a references run. Seeded with the shape the attachments imply, which
 * is all a descriptor without input modes can go by; subjects kept for a model with a slot
 * for them imply nothing on one without it.
 */
function videoRunReferenceMode(draft: VideoCreationDraft, model: CreatorCatalogModel | null): ReferenceMode {
  const derived = videoDraftReferenceMode(model && !catalogSubjectSlot(model) ? { ...draft, subjects: [] } : draft);
  return model ? catalogVideoRunReferenceMode({ ...draft, referenceMode: derived }, model) : derived;
}

/**
 * The shape a video draft's reference rail, and the uploads it starts, ask about. A single shot
 * becomes a references run once a reference is attached, so its rail offers the references shape
 * whatever the run is now. A multi-shot run keeps its own shape (frames, or subjects): its rail
 * offers only what goes with that, Kling 3.0's video elements, which its multi_prompt takes
 * beside the shots.
 */
function referenceRailShape(draft: VideoCreationDraft, model: CreatorCatalogModel | null): ReferenceMode {
  return draft.isMultiShot ? videoRunReferenceMode(draft, model) : 'elements';
}

/**
 * The slot a model takes reference clips in, found by kind rather than key: Kling 3.0, the
 * default video model, takes its clips as named `videoElements` beside its frames, and a
 * lookup by `videoReferences` left it with no way to add one.
 */
function referenceVideoSlot(model: CreatorCatalogModel | null, draft: VideoCreationDraft, shape: ReferenceMode): CatalogInputSlot | null {
  return activeCatalogInputSlots(model, draft, shape)?.find((slot) => slot.role === 'reference' && slot.kind === 'video') ?? null;
}

/**
 * How many of a kind a model takes on a draft, read as the run's shape reads its slots: what the
 * kind's add button allows, what "Use as reference" allows, and the count its rail shows.
 */
function imageReferenceLimitOf(model: CreatorCatalogModel | null, draft: CreationDraft, mode?: ReferenceMode) {
  return catalogInputLimit(model, draft, 'imageReferences', model?.inputs.imageReferences?.max ?? 0, mode);
}
function referenceVideoLimitOf(model: CreatorCatalogModel | null, draft: VideoCreationDraft, shape: ReferenceMode) {
  return model?.inputModes ? referenceVideoSlot(model, draft, shape)?.max ?? 0 : model?.inputs.videoReferences?.max ?? 0;
}
function audioReferenceLimitOf(model: CreatorCatalogModel | null, draft: CreationDraft, shape: ReferenceMode) {
  return catalogInputLimit(model, draft, 'audioReferences', model?.inputs.audioReferences?.max ?? 0, shape);
}

/**
 * Whether a video draft's clips answer to an @handle on this model (`takesNamedClips`), and on Kling 3.0
 * before its descriptor is in. A clip or a track the creator adds or renames is named by one rule
 * (`withCreatorMediaHandle`); the catalog normalization names any other (`withClipHandles`,
 * `withTrackHandles`).
 */
function clipsTakeHandles(model: CreatorCatalogModel | null, draft: VideoCreationDraft) {
  return model ? takesNamedClips(model) : draft.model === 'kling-3.0-video';
}

/** Whether a video draft's tracks answer to an @handle on this model (`takesNamedTracks`): on none before its descriptor is in. */
function tracksTakeHandles(model: CreatorCatalogModel | null) {
  return model !== null && takesNamedTracks(model);
}

/** Everything a video draft holds that words can name: its pictures, clips, tracks and subjects, whose handles are one set. */
function nameableVideoMedia(draft: VideoCreationDraft): MediaDraft[] {
  return [...draft.references, ...draft.referenceVideos, ...draft.referenceAudios, ...videoSubjects(draft).map(subjectAsReference)];
}

/**
 * Whether a video draft's words name a handle: the single shot's prompt or a story's shots, whichever is
 * on screen, as a switch between the two brings the other back as the words the run reads.
 */
function videoDraftTextNames(draft: VideoCreationDraft, handle?: string | null) {
  return promptContainsHandle(draft.prompt, handle)
    || draft.multiPrompts.some((shot) => promptContainsHandle(shot.prompt, handle));
}

/**
 * Those words with a reference's @handle renamed, or taken out when it is removed, and nothing when no
 * words name it. Left in the words off screen, a mention named nothing once they came back (redundant-UI
 * audit, 2026-10-21).
 */
function withVideoMentionReplaced(
  draft: VideoCreationDraft,
  handle: string | null | undefined,
  replacement = '',
): Partial<Pick<VideoCreationDraft, 'prompt' | 'multiPrompts'>> {
  if (!handle || handle === replacement || !videoDraftTextNames(draft, handle)) return {};
  const replaced = (text: string) => (promptContainsHandle(text, handle) ? replacePromptHandle(text, handle, replacement) : text);
  return {
    prompt: replaced(draft.prompt),
    multiPrompts: draft.multiPrompts.map((shot) => {
      const prompt = replaced(shot.prompt);
      return prompt === shot.prompt ? shot : { ...shot, prompt };
    }),
  };
}

/**
 * A video draft with one of its references, clips, tracks, frames or subjects renamed, its @handle
 * renamed in the words that name it. Like `withoutVideoReference`, it is made from the draft it is handed, the
 * draft as it is when the change is applied.
 */
function withVideoReferenceRenamed(draft: VideoCreationDraft, id: string, displayName: string, model: CreatorCatalogModel | null): VideoCreationDraft {
  const subjects = videoSubjects(draft);
  const subject = subjects.find((item) => item.id === id);
  if (subject) {
    const renamedSubject = renameSubjectDraft(subject, displayName, videoDraftHandles(draft));
    return {
      ...draft,
      ...withVideoMentionReplaced(draft, subject.handle, renamedSubject.handle),
      subjects: subjects.map((item) => (item.id === id ? renamedSubject : item)),
    };
  }
  const reference = [...draft.references, ...draft.referenceVideos, ...draft.referenceAudios].find((media) => media.id === id);
  if (reference) {
    const nextName = renameMediaDraft(
      reference,
      displayName,
      reference.kind === 'audio' ? tracksTakeHandles(model) : clipsTakeHandles(model, draft),
    );
    // Two references renamed alike would otherwise answer to one @mention. A clip or a track is named as
    // one the creator adds: past the handles a clip waiting for its own may still take back. While the
    // name is empty there is nothing to make a handle from, and the one held stays.
    const renamed = !nextName.handle || !nextName.displayName
      ? nextName
      : draft.references.some((media) => media.id === id)
        ? withUniqueReferenceHandle(nextName, nameableVideoMedia(draft).filter((media) => media.id !== id))
        : withCreatorMediaHandle(draft, nextName);
    const withRenamed = (items: MediaDraft[]) => (items.some((media) => media.id === id)
      ? items.map((media) => (media.id === id ? renamed : media))
      : items);
    return {
      ...draft,
      ...withVideoMentionReplaced(draft, reference.handle, renamed.handle ?? ''),
      references: withRenamed(draft.references),
      referenceVideos: withRenamed(draft.referenceVideos),
      referenceAudios: withRenamed(draft.referenceAudios),
    };
  }
  return {
    ...draft,
    startFrame: draft.startFrame?.id === id ? renameMediaDraft(draft.startFrame, displayName) : draft.startFrame,
    endFrame: draft.endFrame?.id === id ? renameMediaDraft(draft.endFrame, displayName) : draft.endFrame,
  };
}

/**
 * A video draft without one of its references, clips, tracks, frames or subjects, and without its
 * @handle in the words the run reads. Made from the draft it is handed: a Remove answers once its
 * question is, and the draft from when it was asked put back the pictures that had finished
 * uploading and the Seedance checks that had come back since.
 */
function withoutVideoReference(draft: VideoCreationDraft, id: string): VideoCreationDraft {
  const subjects = videoSubjects(draft);
  const subject = subjects.find((item) => item.id === id);
  if (subject) {
    return { ...draft, ...withVideoMentionReplaced(draft, subject.handle), subjects: subjects.filter((item) => item.id !== id) };
  }
  if (draft.startFrame?.id === id || draft.endFrame?.id === id) {
    return {
      ...draft,
      startFrame: draft.startFrame?.id === id ? null : draft.startFrame,
      endFrame: draft.endFrame?.id === id ? null : draft.endFrame,
    };
  }
  const media = [...draft.references, ...draft.referenceVideos, ...draft.referenceAudios].find((item) => item.id === id);
  const without = (items: MediaDraft[]) => items.filter((item) => item.id !== id);
  return {
    ...draft,
    ...withVideoMentionReplaced(draft, media?.handle),
    references: without(draft.references),
    referenceVideos: without(draft.referenceVideos),
    referenceAudios: without(draft.referenceAudios),
  };
}

function isFrameRole(role: CatalogInputSlot['role']) {
  return role === 'startFrame' || role === 'endFrame';
}

/**
 * What a video draft holds that a run on this model would not send: past a slot's max, of a
 * kind the run's shape has no slot for, or a frame the run's shape leaves out while it sends the
 * other (Wan 2.7 takes a start frame beside references, and no end frame). A draft keeps them
 * across a model change, as the web creator does, so they wait apart from the run's own inputs
 * until they are removed or a model or shape that takes them is picked. Frames a run sends none
 * of are the other side of a frames-or-references choice, which the frames group itself says.
 * Named subjects wait here too on a model without a slot for them, each wearing a reference's
 * shape (`subjectAsReference`); a model with one draws them in its own group.
 */
function standbyVideoReferences(draft: VideoCreationDraft, model: CreatorCatalogModel | null): MediaDraft[] {
  if (!model) return [];
  const subjects = catalogSubjectSlot(model) ? [] : videoSubjects(draft).map(subjectAsReference);
  if (!model.inputModes) {
    return [
      ...draft.references.slice(model.inputs.imageReferences?.max ?? 0),
      ...draft.referenceVideos.slice(model.inputs.videoReferences?.max ?? 0),
      ...draft.referenceAudios.slice(model.inputs.audioReferences?.max ?? 0),
      ...subjects,
    ];
  }
  const run = catalogRunSlots(draft, model);
  const sent = new Set(run.flatMap(({ assets }) => assets).map((asset) => asset.id));
  const frames = run.some(({ slot }) => isFrameRole(slot.role))
    ? [draft.startFrame, draft.endFrame].filter((media): media is MediaDraft => Boolean(media))
    : [];
  return [...draft.references, ...draft.referenceVideos, ...draft.referenceAudios, ...frames, ...subjects].filter((media) => !sent.has(media.id));
}

/** The validator's word on a slot holding more than it takes, said beside the extras. */
function isReferenceLimitError(error: string) {
  return / supports up to \d+ /.test(error) || / does not support (?:image references|reference videos|reference audio)\.$/.test(error);
}

/** Only a positive 404 says a staged upload was swept; offline, a rate limit or a 5xx says nothing. */
function isMissingUploadError(error: unknown) {
  return Boolean(error && typeof error === 'object' && (error as { status?: unknown }).status === 404);
}

/**
 * What holds a run whose own inputs include a swept upload: one the run leaves out (past a slot's
 * max, kept for another model) is marked where it waits and holds nothing. A subject's picture
 * carries the subject's name, and the subject is what is added again. A descriptor without input
 * modes has no slots to read, so every piece of media the draft holds counts, as its quote counts
 * them from the draft, but for subjects, which such a run never sends.
 */
function unavailableRunInputMessage(
  draft: CreationDraft,
  model: CreatorCatalogModel | null,
  unavailablePaths: ReadonlySet<string>,
): string | null {
  if (!model || unavailablePaths.size === 0) return null;
  const inputs = model.inputModes
    ? catalogRunSlots(draft, model).flatMap(({ slot, assets }) => assets.map((asset) => ({ asset, ofSubject: slot.key === SUBJECT_IMAGES_SLOT_KEY })))
    : heldDraftMedia(draft.tool === 'video' ? { ...draft, subjects: [] } : draft).map((asset) => ({ asset, ofSubject: false }));
  const gone = inputs.find(({ asset }) => Boolean(asset.storagePath && unavailablePaths.has(asset.storagePath)));
  if (!gone) return null;
  const name = gone.asset.displayName?.trim() || gone.asset.fileName?.trim() || 'unnamed reference';
  return gone.ofSubject
    ? `A picture of ${name} is no longer available. Add ${name} again.`
    : `${name} is no longer available. Add this reference again.`;
}

/**
 * Shown in place of a motion quote the server would refuse (it needs both inputs to price), asking
 * for the inputs by what the composer's slots are called (`catalogMotionDraftSlotLabels`): production
 * published Kling 3.0's as "Reference images" and "Reference videos" until release
 * kling-3-motion-inputs-20261101, and a line asking for a character image and a motion clip named
 * neither (2026-10-21). The motion-inputs pair keeps its own line, which says what the clip is for.
 */
function motionInputsHint(labels: { image: string; video: string }, missing: { image: boolean; video: boolean }): string {
  // Only what is still missing: an empty slot has no line of its own under it.
  if (labels.image === MOTION_INPUT_LABELS.image && labels.video === MOTION_INPUT_LABELS.video) {
    if (missing.image && missing.video) return 'Add a character image and a motion clip.';
    return missing.image ? 'Add a character image.' : 'Add a motion clip.';
  }
  const asked = [missing.image ? labels.image : null, missing.video ? labels.video : null]
    .filter((label): label is string => label !== null)
    .map(slotLabelInSentence);
  return `Add ${asked.join(' and ')}.`;
}

/** A slot's label mid-sentence: its first letter lowered when it starts a plain word, with an article unless it reads as a plural. */
function slotLabelInSentence(label: string): string {
  const words = /^[A-Z][a-z]/.test(label) ? `${label[0].toLowerCase()}${label.slice(1)}` : label;
  return /s$/i.test(words) ? words : `${/^[aeiou]/i.test(words) ? 'an' : 'a'} ${words}`;
}

/**
 * Said in place of a `cost_changed` refusal once the run's price, asked again, is the price the
 * start refused (`catalogAppOutOfDateForRun`): this build prices the run as the server no longer
 * does. It promises no fix on reopening: the update that prices the run as the server does goes
 * out by hand after the server's deploy, so for a while there is none, and expo-updates swaps a
 * fetched bundle in only at the cold start after the one that fetched it (`app-update-policy.ts`).
 * Short enough for the creator bar's two lines, where a longer one lost its end on the Pixel 9a;
 * the failure view adds that the draft is saved.
 */
const APP_OUT_OF_DATE_MESSAGE = 'This app is out of date, so it can’t price this run. Update it, or try again later.';
const APP_OUT_OF_DATE_DRAFT_NOTE = 'Your draft is saved.';

/**
 * What the failure view offers first for a refusal the server named, where pressing Try
 * again would only send the same refusal back: the prompt, the balance, the reference or
 * the price is what has to change.
 */
function startRefusalActionLabel(code: string | null): string | null {
  if (code === 'prompt_blocked') return 'Edit prompt';
  if (code === 'insufficient_credits') return 'Get credits';
  if (code === 'invalid_input_media') return 'Replace reference';
  if (code === 'cost_changed' || code === 'REFERENCE_DURATION_CHANGED') return 'Check the new price';
  if (code === 'CATALOG_CHANGED' || code === 'MODEL_UNAVAILABLE') return 'Review options';
  return null;
}

type EnhanceVerb = 'Enhance' | 'Polish';

/**
 * After this long a press says it is still being written, as the web button does: a long video
 * brief takes the writer a minute or more, which "Enhancing" alone would leave looking stuck.
 */
const ENHANCE_LONG_WAIT_AFTER_MS = 15_000;

/** Whether a press has been out for `ENHANCE_LONG_WAIT_AFTER_MS`. */
function useEnhanceLongWait(isEnhancing: boolean): boolean {
  const [longWait, setLongWait] = useState(false);
  useEffect(() => {
    if (!isEnhancing) {
      setLongWait(false);
      return;
    }
    const timer = setTimeout(() => setLongWait(true), ENHANCE_LONG_WAIT_AFTER_MS);
    return () => clearTimeout(timer);
  }, [isEnhancing]);
  return isEnhancing && longWait;
}

/** The busy word: what the press does, and after `ENHANCE_LONG_WAIT_AFTER_MS` that it is still at it. */
function enhanceBusyWord(verb: EnhanceVerb, longWait: boolean) {
  if (longWait) return 'Still writing';
  return verb === 'Polish' ? 'Polishing' : 'Enhancing';
}

/**
 * An Enhance button's words: who writes the press and its price, "Enhance · Fast · 2 credits", so
 * the writer chip beside it reads as the writer (owner, 2026-12-20). Every press debits that price,
 * so the button states it, and so does what is announced while the press runs, as on the web button.
 */
function enhanceButtonLabels(verb: EnhanceVerb, busy: boolean, longWait = false, writer: EnhanceWriterId = FAST_ENHANCE_WRITER) {
  const word = busy ? enhanceBusyWord(verb, longWait) : enhanceButtonWords(verb, writer);
  const cost = enhanceWriterCostCredits(writer);
  return {
    label: busy ? word : withCreditCost(word, cost),
    accessibilityLabel: withCreditCost(word, cost),
  };
}

/** A shot's Enhance names its shot, so it is not taken for the prompt's, with its writer and price. */
function shotEnhanceButtonLabels(shotNumber: number, busy: boolean, longWait = false, writer: EnhanceWriterId = FAST_ENHANCE_WRITER) {
  const word = busy
    ? `${enhanceBusyWord('Enhance', longWait)} shot ${shotNumber}`
    : enhanceButtonWords(`Enhance shot ${shotNumber}`, writer);
  const cost = enhanceWriterCostCredits(writer);
  return {
    label: busy ? word : withCreditCost(word, cost),
    accessibilityLabel: withCreditCost(word, cost),
  };
}

/** Notes such as a prompt longer than the model reads; a blocking one is a refusal, not a note. */
function enhancementNotes(result: PromptEnhancementResponse): PromptEnhancementWarning[] {
  const notes = (result.warnings ?? []).filter((warning) => warning.severity !== 'blocking').slice(0, 3);
  // An Advanced press Fast wrote: which model could not answer, and the credits given back.
  const fellBack = enhanceFellBackNoteFor(result);
  return fellBack ? [{ code: 'ENHANCE_FELL_BACK', severity: 'info', message: fellBack }, ...notes] : notes;
}

/** The references an image run sends: the first ones, up to the model's max; all of them before its descriptor is in. */
function imageRunReferences(draft: ImageCreationDraft, model: CreatorCatalogModel | null) {
  if (!model) return draft.references;
  return draft.references.slice(0, catalogInputLimit(model, draft, 'imageReferences', model.inputs.imageReferences?.max ?? 0));
}

/**
 * A prompt that names a reference the run sends, or a remix's empty box, is polished rather than
 * rewritten, as on the web: the enhancer keeps the sentence that names it as written and only adds
 * around it (`promptNamesKeptReference`, read off the request the Enhance sends).
 */
function imagePromptNamesReference(draft: ImageCreationDraft, model: CreatorCatalogModel | null) {
  return promptNamesKeptReference(buildPromptEnhancementRequest({ ...draft, references: imageRunReferences(draft, model) }));
}

/** "10,000": the prompt counter's numbers. */
function groupDigits(value: number) {
  return String(Math.max(0, Math.trunc(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Which add control an upload came from: that tile shows the upload's progress. */
// The video tool's pictures upload under a target of their own, so neither tool's rail shows the
// other's upload as its own. A remix's empty slot on a rail shows its own fill (`input-slot:<id>`).
type UploadTarget = 'image-references' | 'video-image-references' | 'subject' | 'start-frame' | 'end-frame' | 'character' | 'reference-video' | 'reference-audio' | 'motion-clip' | `input-slot:${string}`;

/**
 * Where a fill of a remix's empty slot shows its upload: the frame's or the motion input's own box,
 * which the slot stands in, and else the slot's own box on its rail.
 */
function inputSlotUploadTarget(slot: RemixInputSlot): UploadTarget {
  if (slot.role === 'start_frame') return 'start-frame';
  if (slot.role === 'end_frame') return 'end-frame';
  if (slot.role === 'character_image') return 'character';
  if (slot.role === 'motion_reference_video') return 'motion-clip';
  return `input-slot:${slot.id}`;
}

/** An upload in flight: where it came from, how far its bytes have got (null while their size is unknown), and whether it can be stopped. */
type UploadProgress = { target: UploadTarget; percent: number | null; cancellable: boolean };

/** A file the picker handed over, as the upload takes it. */
type PickedUpload = {
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
  kind: 'image' | 'video' | 'audio';
  durationSeconds?: number | null;
  sizeBytes?: number | null;
};

function uploadPercentLabel(progress: UploadProgress) {
  return progress.percent === null ? '…' : `${progress.percent}%`;
}

const PICK_NOUNS = { image: ['a picture', 'pictures'], video: ['a clip', 'clips'], audio: ['a track', 'tracks'] } as const;

/**
 * Names the picks that did not arrive. The ones that did are kept, so only these need adding again;
 * the loop this replaced dropped every finished upload when one failed. A pick whose file name says
 * nothing (Android's photo picker hands a picture over under its media id) is counted by its kind.
 */
function uploadFailureMessage(failures: ReadonlyArray<{ item: PickedUpload; error: unknown }>, added: number): string | null {
  if (failures.length === 0) return null;
  const listed = listFilesInSentence(failures.map(({ item }) => item), PICK_NOUNS);
  const lead = added > 0 ? `Added ${added} of ${added + failures.length}. ` : '';
  if (failures.every(({ error }) => isUploadCancelledError(error))) return `${lead}Upload cancelled.`;
  const reason = failures.map(({ error }) => error).find((error) => !isUploadCancelledError(error));
  const detail = reason instanceof Error && reason.message.trim() ? ` ${reason.message.trim()}` : '';
  return `${lead}Could not add ${listed}.${detail}`;
}

/** Kie's motion-control limit for the clip, stricter than the sign step's 250 MB, as the web creator holds it. */
const MOTION_CLIP_MAX_BYTES = 100 * 1024 * 1024;
/** The clip length the web creator holds a model to when its descriptor names none. */
const MOTION_CLIP_DEFAULT_MAX_SECONDS = 30;

const REFERENCE_KIND_WORDS = {
  image: ['reference image', 'image references'],
  video: ['reference video', 'reference videos'],
  audio: ['audio reference', 'audio references'],
} as const;

/** What an add past a kind's limit is told: "This model supports up to 2 reference videos." */
function addLimitMessage(kind: keyof typeof REFERENCE_KIND_WORDS, limit: number) {
  const [one, unsupported] = REFERENCE_KIND_WORDS[kind];
  return limit > 0
    ? `This model supports up to ${limit} ${one}${limit === 1 ? '' : 's'}.`
    : `This model does not support ${unsupported}.`;
}

/**
 * A motion clip the run would refuse, said at the pick in the web creator's words: checked after the
 * upload, a long clip cost a full upload (minutes on mobile data) before the refusal.
 */
function motionClipRefusal(picked: { fileName?: string | null; fileSize?: number | null; duration?: number | null }, maxSeconds: number) {
  const seconds = assetDurationSeconds(picked.duration);
  if (seconds !== null && seconds > maxSeconds) return `Reference video exceeds ${maxSeconds}s. Please choose a shorter clip.`;
  if ((picked.fileSize ?? 0) > MOTION_CLIP_MAX_BYTES) {
    const name = readableFileName(picked.fileName);
    return `${name ? `"${name}"` : 'This video'} is over 100 MB. Please upload a smaller video.`;
  }
  return null;
}

/**
 * Where sign-in returns to: this creator with the params it was opened with, so the screen still
 * under the sign-in is the one shown again. A return without them was a different route, which
 * opened a creator without the remix or the prompt. Inside the Create tab, the tab itself.
 *
 * The source row's words go too. Sign-in goes back by giving the creator these params in place of
 * its own (`router.dismissTo`), and a remix of a creation never posted has no post for its row to
 * read again (`RemixSourceRow`). The sign-in screen hands this on exactly as it was built
 * (`app/auth.tsx`), so a prompt or a title with &, # or + comes back whole.
 */
function creatorReturnPath({ insideTab, tool, guided, initialPrompt, initialModel, remixSource }: {
  insideTab: boolean;
  tool: CreatorToolId;
  guided: boolean;
  initialPrompt?: string | null;
  initialModel?: string | null;
  remixSource?: RemixSourceSeed;
}) {
  const params: Array<[string, string | null | undefined]> = insideTab
    ? [['tool', tool], ['guided', guided ? '1' : null]]
    : [
        ['remix', remixSource?.generationId],
        ['remixPost', remixSource?.postId],
        ['sourceTitle', remixSource?.title],
        ['sourceCreator', remixSource?.creatorLabel],
        ['sourceThumbnail', remixSource?.thumbnailUrl],
        ['prompt', initialPrompt],
        ['model', initialModel],
        ['guided', guided ? '1' : null],
      ];
  const query = params
    .flatMap(([key, value]) => (value && value.trim() ? [`${encodeURIComponent(key)}=${encodeURIComponent(value)}`] : []))
    .join('&');
  const path = insideTab ? '/(tabs)/creator' : `/create/${tool}`;
  return query ? `${path}?${query}` : path;
}

function mediaAccessibleName(media: MediaDraft) {
  return media.displayName.trim() || media.fileName.trim() || 'unnamed reference';
}

/**
 * A Seedance 2 reference prepared with the provider: Kie registers the file once
 * and answers with an asset id, which a run sends in place of the link, so the
 * file is not fetched and processed again on every run and a file the provider
 * rejects is known before a run is paid for (as on the web creator). Reading it
 * back is polled a bounded number of times after a prepare; a press asks again.
 */
const SEEDANCE_ASSET_CHECK_MS = 4_000;
const SEEDANCE_ASSET_CHECK_LIMIT = 15;

function seedanceAssetKindOf(media: MediaDraft): SeedanceAssetKind {
  return media.kind === 'video' ? 'Video' : media.kind === 'audio' ? 'Audio' : 'Image';
}

function seedanceAssetFromResponse(response: SeedanceAssetResponse, assetType: SeedanceAssetKind, sourceUrl: string): SeedanceAssetMetadata {
  return createSeedanceAssetMetadata({
    assetId: response.assetId,
    assetType,
    status: response.status,
    sourceUrl: response.sourceUrl ?? sourceUrl,
    error: response.error,
    lastCheckedAt: response.lastCheckedAt,
  });
}

/** What the Reference details sheet says about a reference's Seedance asset. */
function seedanceAssetStatusLine(asset: SeedanceAssetMetadata | null): string {
  if (!asset || asset.status === 'idle') return 'Not prepared. Prepared once, the file is reused by every run instead of being sent to Seedance again.';
  if (asset.status === 'processing') return 'Seedance is processing the file. Runs send the link until it is ready.';
  if (asset.status === 'active') return 'Ready. Runs send the prepared asset in place of the file.';
  return asset.error ? `Failed: ${asset.error}` : 'Failed. Try again, or replace the media.';
}

function seedanceAssetActionLabel(asset: SeedanceAssetMetadata | null, busy: boolean): string {
  if (busy) return asset?.status === 'processing' ? 'Checking…' : 'Preparing…';
  if (!asset || asset.status === 'idle') return 'Prepare for Seedance';
  if (asset.status === 'processing') return 'Check status';
  if (asset.status === 'active') return 'Prepare again';
  return 'Try again';
}

/** The word under an audio tile, which has no details sheet. */
function seedanceAssetTileLabel(asset: SeedanceAssetMetadata | null, busy: boolean): string {
  if (busy) return '…';
  if (!asset || asset.status === 'idle') return 'Prepare';
  if (asset.status === 'processing') return 'Processing';
  if (asset.status === 'active') return 'Ready';
  return 'Retry';
}

function replaceMediaInList(items: MediaDraft[], id: string, upload: Parameters<typeof replaceMediaDraftMedia>[1]) {
  return items.map((media) => (media.id === id ? replaceMediaDraftMedia(media, upload) : media));
}

function promptValidationMessage(error: string) {
  if (error === 'Prompt is required.') return 'Add a prompt before generating.';
  if (error === 'All multi-shot entries need a text prompt.') return error;
  return null;
}

function createMobileGenerationIdempotencyKey(prefix: CreatorToolId) {
  const randomUUID = globalThis.crypto?.randomUUID?.bind(globalThis.crypto);
  if (randomUUID) {
    return `${prefix}:${randomUUID()}`;
  }

  return `${prefix}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
}

/** What the remix banner says when only an account can read the source. */
const REMIX_RESTORE_SIGN_IN_MESSAGE = 'Sign in to restore remix source media.';

/** A creator no Remix tap opened has no start to hear from. */
const subscribeToNoRemixLaunch = () => () => undefined;

/** The answer of a route the server keeps for accounts, to a guest's token. */
function isRegistrationRequiredError(error: unknown) {
  return error instanceof ApiError && error.status === 403 && error.code === 'REGISTRATION_REQUIRED';
}

type MediaCreationScreenProps = {
  initialTool?: CreatorToolId;
  insideTab?: boolean;
  initialPrompt?: string | null;
  /**
   * The model the screen's link names (`/create/video?model=seedance-2`: search's row for a catalog
   * model nobody has posted with yet), chosen once as the picker would choose it
   * (lib/creator-link-model-view-model.ts). Never for a remix or a guided first creation.
   */
  initialModel?: string | null;
  remixSource?: RemixSourceSeed;
  /** The Remix tap that opened this creator before its start was answered, as its link names it (`REMIX_LAUNCH_PARAM`). */
  remixLaunchId?: string | null;
  /**
   * The navigation that opened this creator, its route's key. A remix starts from its source once per
   * opening (`claimRemixFreshStart`); without one, a saved remix session is resumed.
   */
  remixOpening?: string | null;
  guided?: boolean;
  onClose?: () => void;
  registerBeforeClose?: (guard: (() => Promise<boolean>) | null) => void;
  /** Reports the first edit of the session, so the route can take the native
   *  pop gesture away from a screen whose exit now has to save something. */
  onDirtyChange?: (dirty: boolean) => void;
};

/**
 * What the creator holds belongs to the identity it opened under: the drafts,
 * a run it is watching, a start it could not confirm. The Create tab is keyed
 * by tool, not identity, so it can stay mounted through a sign-out and the next
 * sign-in; when the identity changes, the screen starts again for the new one
 * instead of carrying the last person's work onto it (audit A5).
 *
 * The one change it stays mounted through is an ordinary session getting its
 * first identity — signing in from Generate, or a guest session arriving once
 * the phone is online. Nothing typed before then was saved anywhere, and it
 * belongs to the person who now has an identity.
 */
export function MediaCreationScreen(props: MediaCreationScreenProps) {
  const { identityUserId } = useAuth();
  const [opened, setOpened] = useState({ identityUserId, generation: 0 });
  if (opened.identityUserId !== identityUserId) {
    const keepsWork = opened.identityUserId === null && !props.remixSource;
    setOpened({ identityUserId, generation: keepsWork ? opened.generation : opened.generation + 1 });
  }
  return <IdentityCreationScreen key={opened.generation} {...props} />;
}

function IdentityCreationScreen({
  initialTool = 'image',
  insideTab = false,
  initialPrompt,
  initialModel = null,
  remixSource,
  remixLaunchId,
  remixOpening,
  guided = false,
  onClose,
  registerBeforeClose,
  onDirtyChange,
}: MediaCreationScreenProps) {
  const theme = useAppTheme();
  const { width, height } = useWindowDimensions();
  // On one pane the page and its Generate bar sit in the readable column on a foldable or a
  // tablet, and a phone's padding is unchanged. An expanded window puts them in a pane on the
  // left and the run's result in one on the right (lib/create-pane-layout.ts). Both keep clear of
  // the window's side insets (W8): the page covers the navigation, so it keeps clear of them itself.
  const sides = useScreenSideInsets();
  const layout = createLayout({ width, height }, sides);
  const insets = useSafeAreaInsets();
  // Generating and enhancing key off `identityUserId` so a guest can spend the
  // credits they just bought. So does the remix restore: the server serves a
  // guest the source of its own or a linked creation, and keeps another
  // creator's for accounts (403 REGISTRATION_REQUIRED), which the restore
  // answers with its sign-in line (D4).
  const { user, identityUserId, isGuest, session, api, credits, updateCredits, refreshProfile, ensureGuestMergeTicket } = useAuth();
  const queryClient = useQueryClient();
  const [activeTool, setActiveTool] = useState<CreatorToolId>(isTool(initialTool) ? initialTool : 'image');
  // A prompt-only entry (a Recreate of a post with no source to restore) puts its words in its tool's draft.
  const linkPrompt = !remixSource && initialPrompt ? initialPrompt : null;
  // A model-only entry (search's catalog row) chooses its model in its tool's draft once, as the
  // picker would; a remix restores its source's model and a guided creation keeps to the default.
  const linkModel = !remixSource && !guided && initialModel ? initialModel : null;
  const [linkModelSettled, setLinkModelSettled] = useState(false);
  // Each tool opens on the default the app was built with, drawn from the first frame: the catalog
  // takes half a second or more to arrive (lib/app-creator-opening).
  const [imageDraft, setImageDraft] = useState<ImageCreationDraft>(() => ({
    ...createOpeningCreationDraft('image'),
    prompt: initialTool === 'image' ? initialPrompt ?? '' : '',
  }));
  const [videoDraft, setVideoDraft] = useState<VideoCreationDraft>(() => ({
    ...createOpeningCreationDraft('video'),
    prompt: initialTool === 'video' ? initialPrompt ?? '' : '',
  }));
  const [motionDraft, setMotionDraft] = useState<MotionCreationDraft>(() => ({
    ...createOpeningCreationDraft('motion'),
    prompt: initialTool === 'motion' ? initialPrompt ?? '' : '',
  }));
  const [isUploading, setIsUploading] = useState(false);
  // The running upload's tile, progress and Cancel (uploadPicks).
  const [upload, setUpload] = useState<UploadProgress | null>(null);
  const uploadControllerRef = useRef<AbortController | null>(null);
  // The picker's own copy of each upload this session made, by storage path, for its tile: the signed
  // link downloaded the whole upload again. Never saved, so after a restart a tile draws the link.
  const [localPreviews, setLocalPreviews] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [replacingReferenceId, setReplacingReferenceId] = useState<string | null>(null);
  const [preparingAssetId, setPreparingAssetId] = useState<string | null>(null);
  const seedanceAssetTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => {
    seedanceAssetTimers.current.forEach((timer) => clearTimeout(timer));
    seedanceAssetTimers.current.clear();
  }, []);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isEnhancing, setIsEnhancing] = useState(false);
  const [enhanceLevel, setEnhanceLevel] = useState<'cinematic' | 'faithful'>('cinematic');
  // Who writes a press, chosen in any composer's Enhance row and kept on the device.
  const [enhanceWriter] = useEnhanceWriterChoice();
  // `shotId` names the shot of a multi-shot run whose words were enhanced, and not the prompt.
  const [enhanceUndo, setEnhanceUndo] = useState<{ previous: string; enhanced: string; shotId?: string } | null>(null);
  // What the enhancer said about the prompt it wrote, shown while that prompt (or that shot's words) stands.
  const [enhanceNotes, setEnhanceNotes] = useState<{ tool: CreatorToolId; prompt: string; warnings: PromptEnhancementWarning[]; shotId?: string } | null>(null);
  // An answer that came back after its words were rewritten: kept beside the words it found (`kept`), never over them.
  const [enhanceOffer, setEnhanceOffer] = useState<{ tool: CreatorToolId; enhanced: string; kept: string; warnings: PromptEnhancementWarning[]; shotId?: string } | null>(null);
  const [status, setStatus] = useState<GenerationStatusResponse | null>(null);
  // What the result pane beside the page (an expanded window) says the run went wrong in: the
  // failure, refusal or stopped check that ended it, kept with the run until the next one starts
  // or the run is put away. On one pane the full-screen view reads `message`, which carries the
  // same words; but the message is the page's to reuse (an upload, a limit, a tool switch), and
  // beside the page both are in view at once, so the pane keeps its own copy.
  const [runFailure, setRunFailure] = useState<string | null>(null);
  // The settings line of the run in view, read from the draft as it started: beside the page the
  // draft can change under a result still on screen (`runLine.startedAt` names the run).
  const [runLine, setRunLine] = useState<{ startedAt: number; line: string } | null>(null);
  const [lastGenerationId, setLastGenerationId] = useState<string | null>(null);
  // The result pane's publish card is sending its post: Generate waits, so the run under the card
  // is not replaced while its post is on its way (a two-pane window only).
  const [publishingPost, setPublishingPost] = useState(false);
  const [lastPredictionId, setLastPredictionId] = useState<string | null>(null);
  const [generationTool, setGenerationTool] = useState<CreatorToolId | null>(null);
  const [pollingInterrupted, setPollingInterrupted] = useState(false);
  // The code of a start the server refused outright, which picks the failure view's first action.
  const [startRefusal, setStartRefusal] = useState<string | null>(null);
  // What a failed run's settlement gave back, said under its failure.
  const [refundNotice, setRefundNotice] = useState<string | null>(null);
  // What the start of the run being watched charged, as its answer said.
  const runCostRef = useRef<number | null>(null);
  // A run of another tool this identity started and has not seen end (see loadActiveGenerationRecord).
  const [otherToolRun, setOtherToolRun] = useState<ActiveGenerationRecord | null>(null);
  const activeRunCheckedRef = useRef(false);
  // Staged uploads the server no longer holds: swept 48 h after a run used them.
  const [unavailableReferencePaths, setUnavailableReferencePaths] = useState<ReadonlySet<string>>(() => new Set());
  const stagedReferencesCheckedRef = useRef(false);
  const [promptFocusRequest, setPromptFocusRequest] = useState(0);
  // The reference an add just put on a rail, for the rail to bring into view: only the add knows
  // what it added.
  const [railRevealRequest, setRailRevealRequest] = useState<RailRevealRequest | null>(null);
  const revealInRail = (id: string) => setRailRevealRequest({ id });
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [guidedReferencesExpanded, setGuidedReferencesExpanded] = useState(false);
  const [draftsHydrated, setDraftsHydrated] = useState(false);
  const [draftLoadError, setDraftLoadError] = useState(false);
  const [draftLoadAttempt, setDraftLoadAttempt] = useState(0);
  const [draftSaveError, setDraftSaveError] = useState<string | null>(null);
  const [isClosing, setIsClosing] = useState(false);
  // Hold the app "busy" for as long as this screen has work that a restart
  // would destroy. An OTA update reloads the JS bundle, which is free at a cold
  // start and ruinous here: the render survives on the server but the screen
  // watching it does not, since lastPredictionId is component state. An upload
  // simply restarts from zero. See lib/app-update-policy — busy vetoes every
  // reload, critical updates included.
  useEffect(() => {
    if (!isGenerating && !pollingInterrupted) return;
    return acquireActivityLock('generation');
  }, [isGenerating, pollingInterrupted]);

  useEffect(() => {
    if (!isUploading) return;
    return acquireActivityLock('upload');
  }, [isUploading]);

  const closingRef = useRef(false);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resumedRemixRef = useRef(false);
  const recoveringRemixReferences = useRef(false);
  const remixResolvedRef = useRef(false);
  const [remixRetry, setRemixRetry] = useState(0);
  const [remixRestoreFailed, setRemixRestoreFailed] = useState(false);
  // The source's own result, which the remix may add as a reference (the source row's button): read
  // with the source, or from the saved session a resume reads in its place, and kept with the source
  // it was read for. None read for this source is not "none offered", so a session never saves it so.
  // The bundle's word on whose post it is (`sourcePost`) comes with it; a saved session does not keep it.
  const [remixOriginalRead, setRemixOriginalRead] = useState<{
    sourceId: string;
    original: RemixOriginal | null;
    sourcePost?: ReturnType<typeof remixSourcePostOf>;
  } | null>(null);
  const remixOriginalAskedRef = useRef<string | null>(null);
  // The source whose original the saved session holds, so a session saved before sessions kept it
  // is saved again once its original is read, and its next resume reads nothing.
  const remixOriginalSavedFor = useRef<string | null>(null);
  const remixSourceId = remixSource?.generationId?.trim() || null;
  const remixOriginalKnown = Boolean(remixSourceId && remixOriginalRead?.sourceId === remixSourceId);
  const remixOriginal = remixOriginalKnown ? remixOriginalRead!.original : null;
  const remixSourcePost = remixOriginalKnown ? remixOriginalRead!.sourcePost ?? null : null;
  // A Remix tap opens this creator before its start is answered (`launchShowcaseRemix`). The
  // source it restores, its saves and a run wait for the answer, which can still send the
  // creator to another link or close it while the tapped screen says why.
  const [remixLaunch] = useState(() => findRemixLaunch(remixLaunchId, remixSource));
  const remixAnswer = useSyncExternalStore(remixLaunch?.subscribe ?? subscribeToNoRemixLaunch, () => remixLaunch?.answer ?? null);
  const remixStartHeld = Boolean(remixLaunch) && remixAnswer?.kind !== 'confirmed';
  const remixScope = remixDraftScope(identityUserId, remixSource);
  // Every saved draft is kept under an identity, a registered account or a
  // guest session. With no identity yet there is no one to keep it for, so
  // nothing is written until there is.
  const draftScope = remixScope ?? (identityUserId ? ordinaryDraftScope(identityUserId) : null);
  const draftWriter = useMemo(() => createDraftSaveQueue((drafts: { image: ImageCreationDraft; video: VideoCreationDraft; motion: MotionCreationDraft; remixRestored?: boolean; remixEditedKeys?: Partial<Record<CreatorToolId, string[]>>; remixOriginal?: RemixOriginal | null }) => (
    draftScope ? persistCreationDrafts(drafts, draftScope) : Promise.resolve()
  )), [draftScope]);
  const [dirty, setDirty] = useState(false);
  const latestDrafts = useRef({ image: imageDraft, video: videoDraft, motion: motionDraft });
  // The timers, the background flush and the close guard all need the newest
  // drafts without being rebuilt for each keystroke. An effect hands them over
  // early enough for every one of those — all of which run after paint — and
  // keeps rendering free of the side effect a bare assignment here would be.
  useEffect(() => {
    latestDrafts.current = { image: imageDraft, video: videoDraft, motion: motionDraft };
  }, [imageDraft, videoDraft, motionDraft]);
  const remixBaseline = useRef(latestDrafts.current);
  const savedRemixEdits = useRef<Partial<Record<CreatorToolId, string[]>>>({});
  const lastSavedFingerprint = useRef(JSON.stringify(latestDrafts.current));
  // The scope the drafts on screen were loaded under: undefined before the
  // first load, null while there was no identity to load them for.
  const hydratedScopeRef = useRef<string | null | undefined>(undefined);

  const [message, setMessage] = useState<string | null>(null);
  const [promptMessage, setPromptMessage] = useState<string | null>(null);
  const [referenceNotice, setReferenceNotice] = useState<string | null>(null);
  const [isPromptFocused, setIsPromptFocused] = useState(false);
  const [isReferenceMentionActive, setIsReferenceMentionActive] = useState(false);
  const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
  const [remixRestoreWarning, setRemixRestoreWarning] = useState<string | null>(null);
  // The screen is interactive from mount, so the restore needs its own visible
  // in-flight state — an empty form reads as finished, not as loading. A creator a
  // Remix tap opened is restoring from its first frame: its source is already on its way.
  const [isRestoringRemix, setIsRestoringRemix] = useState(() => Boolean(remixLaunch));
  // Mirrors each draft's prompt so the restore can tell whether the creator
  // typed while the bundle was still in flight.
  // Seeded from the drafts themselves, not from blanks: the restore effect below
  // is declared first, so on mount it reads this ref before the sync effect runs.
  const draftPromptsRef = useRef({
    image: imageDraft.prompt,
    video: videoDraft.prompt,
    motion: motionDraft.prompt,
  });
  const [modelPickerVisible, setModelPickerVisible] = useState(false);
  // A pick whose model's details are still loading, or failed to: the draft changes once they are in.
  const [modelPick, setModelPick] = useState<{ modelId: string; error: string | null } | null>(null);
  const modelPickRef = useRef<string | null>(null);
  const catalogQuery = useGenerationModelCatalog(api, {
    kind: activeTool,
    // The model a Remix tap's source was made on loads beside the start, so its name is on the
    // chip while the source loads and the restore finds its details in.
    selectedIds: [
      imageDraft.model, videoDraft.model, motionDraft.model,
      ...(remixLaunch?.modelId ? [remixLaunch.modelId] : []),
      // The link's model loads with the drafts' until it is chosen or dropped: once settled it is
      // a draft's model or no longer wanted, and a dropped one would hold the creator
      // "unavailable" through any catalog error.
      ...(linkModel && !linkModelSettled ? [linkModel] : []),
    ],
    pickerOpen: modelPickerVisible,
  });
  const catalog = catalogQuery.catalog;
  // The newest catalog, for a change that lands after an await (an upload): the one it began with may not
  // hold the details of a model picked while it ran, and could not name the clip for it.
  const latestCatalog = useRef(catalog);
  useEffect(() => { latestCatalog.current = catalog; }, [catalog]);
  const refetchCatalog = catalogQuery.refetch;
  const loadCatalogDetails = catalogQuery.loadDetails;
  // A catalog the phone stored stands in while the network is asked for the current revision. A new draft
  // is neither settled nor priced on it: a release since may name another default (normalizeCreationDraftForCatalog).
  const revisionUnconfirmed = Boolean(catalogQuery.isCheckingRevision);
  const [parametersVisible, setParametersVisible] = useState(false);
  const [workspaceVisible, setWorkspaceVisible] = useState(false);
  // The room the page's end keeps for the persistent bar's stack: the bar and the tallest blocker from the
  // start, more when a larger text size makes the stack taller, never less (see PERSISTENT_BAR_BLOCKER_ROOM).
  const [persistentBarRoom, setPersistentBarRoom] = useState(PERSISTENT_BAR_HEIGHT + PERSISTENT_BAR_BLOCKER_ROOM);
  const growPersistentBarRoom = (height: number) => setPersistentBarRoom((current) => Math.max(current, height));
  const [generationStartedAt, setGenerationStartedAt] = useState<number | null>(null);
  const modelSelectionTouched = useRef<Record<CreatorToolId, boolean>>({ image: false, video: false, motion: false });
  // The catalog revision each tool's draft was read against in this visit. A draft saved untouched follows
  // the default when it is first read; once on screen its model changes only at the creator's hand, or with
  // a new revision. A read counts from the next reconcile, so a remix baseline taken in the same commit is
  // normalized as the reconcile normalized the draft.
  const draftReadAt = useRef<Record<CreatorToolId, string | null>>({ image: null, video: null, motion: null });
  const draftReadPending = useRef<Partial<Record<CreatorToolId, string>>>({});
  const activeGenerationRequestKeyRef = useRef<string | null>(null);
  const generationPollControllerRef = useRef<AbortController | null>(null);
  const remixHydrationKeyRef = useRef<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => () => {
    generationPollControllerRef.current?.abort();
  }, []);

  // A start whose response never arrived, kept per identity so a restart can
  // still check it instead of letting the next press start a second run.
  const [pendingAttempt, setPendingAttempt] = useState<PendingGenerationAttempt | null>(null);
  useEffect(() => {
    setPendingAttempt(null);
    if (!identityUserId) return;
    let active = true;
    void loadPendingGenerationAttempt(identityUserId).then(
      (attempt) => {
        if (active) setPendingAttempt((current) => current ?? attempt);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [identityUserId]);

  useEffect(() => {
    let active = true;
    setDraftsHydrated(false);
    setDraftLoadError(false);
    resumedRemixRef.current = false;
    recoveringRemixReferences.current = false;
    remixResolvedRef.current = false;
    // Read when the scope changes rather than tracked: the session object is
    // replaced on every token refresh, and reloading then would pull the drafts
    // out from under someone typing.
    const signedInAt = session?.user?.last_sign_in_at ?? null;
    // A remix resumes only its own opening's session: opening one shows the post as its creator
    // made it, as the web's creators do (owner, 2026-11-04), and drops a session an earlier
    // opening saved, an input or the prompt taken out, so no later load of this one finds it
    // (`claimRemixFreshStart`). A prompt-only entry resumes the saved drafts and replaces only
    // its own tool's prompt: it used to skip the load, and its first save then wrote the defaults
    // over every tool's saved draft.
    const seedsPrompt = Boolean(initialPrompt) && !remixScope;
    const seed = <T extends CreationDraft>(draft: T): T => (
      seedsPrompt && draft.tool === initialTool ? { ...draft, prompt: initialPrompt ?? '' } : draft
    );
    const startsAfresh = Boolean(identityUserId && remixScope && remixOpening && claimRemixFreshStart(remixOpening, remixScope));
    const load = !identityUserId
      ? Promise.resolve(null)
      : remixScope
        ? startsAfresh
          // Left behind if it cannot be removed: the restore still goes ahead, and the first save replaces it.
          ? clearPersistedCreationDrafts(remixScope).then(() => null, () => null)
          : loadPersistedCreationDrafts(remixScope)
        : loadOrdinaryCreationDrafts({ identityUserId, signedInAt });
    void load.then((persisted) => {
      if (!active) return;
      if (persisted) {
        // Drafts read back are read against the catalog afresh (draftReadAt).
        draftReadAt.current = { image: null, video: null, motion: null };
        draftReadPending.current = {};
        // The fingerprint below stays the saved record's, so the autosave writes the seeded prompt.
        setImageDraft(seed(persisted.image));
        setVideoDraft(seed(persisted.video));
        setMotionDraft(seed(persisted.motion));
        // A previous failed restore may have been saved as complete, or the links
        // it saved may have run out since. Re-read its source without resetting
        // the creator's other saved fields.
        recoveringRemixReferences.current = Boolean(remixScope && persisted.remixRestored
          && needsRemixReferenceRecovery(persisted[initialTool], { now: Date.now(), storageBaseUrl: env.supabaseUrl }));
        resumedRemixRef.current = Boolean(remixScope && persisted.remixRestored && !recoveringRemixReferences.current);
        remixResolvedRef.current = resumedRemixRef.current;
        // A resumed session restores nothing, so a Remix tap's creator stops saying it does. A
        // restore already out (effects run again over a kept screen) still owns the state.
        if (resumedRemixRef.current && !remixHydrationKeyRef.current) setIsRestoringRemix(false);
        savedRemixEdits.current = persisted.remixEditedKeys ?? {};
        const storedOriginal = remixScope && remixSourceId ? storedRemixOriginal(persisted.remixOriginal) : undefined;
        remixOriginalSavedFor.current = storedOriginal !== undefined ? remixSourceId : null;
        if (storedOriginal !== undefined) setRemixOriginalRead({ sourceId: remixSourceId!, original: storedOriginal });
      }
      // Typed while there was no identity, by the person this one belongs to
      // (see MediaCreationScreen). With no draft of their own to resume, it
      // stays on screen, and an empty fingerprint has the autosave keep it for them.
      const keepsUnsavedWork = !persisted && hydratedScopeRef.current === null && draftScope !== null
        && JSON.stringify(latestDrafts.current) !== lastSavedFingerprint.current;
      hydratedScopeRef.current = draftScope;
      recordCreatorSession({
        tool: initialTool,
        outcome: persisted ? 'resumed' : 'new',
        referenceCount: countDraftMedia(persisted ? persisted[initialTool] : latestDrafts.current[initialTool]),
        catalogRevision: null,
        draftFormat: CREATION_DRAFT_FORMAT,
      });
      lastSavedFingerprint.current = keepsUnsavedWork
        ? ''
        : JSON.stringify(persisted ? { image: persisted.image, video: persisted.video, motion: persisted.motion } : latestDrafts.current);
      setDraftsHydrated(true);
    }).catch(() => {
      if (!active) return;
      setDraftLoadError(true);
      // Nothing is restored over a draft that could not be read; its own banner says so.
      if (!remixHydrationKeyRef.current) setIsRestoringRemix(false);
    });
    return () => { active = false; };
  }, [draftScope, initialPrompt, draftLoadAttempt]);

  const saveLatestDraft = async () => {
    // Without a scope nothing is saved, and the fingerprint stays as it was so
    // the work still reads as unsaved when an identity arrives. Nor is a remix whose
    // start is still out: refused, it leaves nothing behind for a later remix of the post
    // to resume.
    if (!draftsHydrated || !draftScope || remixStartHeld) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = null;
    // If a keystroke lands during a slow write, flush that newer snapshot too.
    let saved: typeof latestDrafts.current;
    do {
      saved = latestDrafts.current;
      const fingerprint = JSON.stringify(saved);
      // A resumed session whose original was only now read is saved for it, edits or none.
      const keepsOriginal = Boolean(remixScope && remixOriginalKnown && resumedRemixRef.current
        && remixOriginalSavedFor.current !== remixSourceId);
      if (fingerprint === lastSavedFingerprint.current && !keepsOriginal) return;
      const remixEditedKeys = Object.fromEntries((['image', 'video', 'motion'] as const).map((tool) => {
        // Compare with the baseline as the catalog leaves it, so the screen's own
        // normalization is never saved as something the creator changed.
        const baseline = catalog
          ? normalizeCreationDraftForCatalog(remixBaseline.current[tool], catalog, screenCatalogOptions(tool, {
              touched: false, initialTool, missingIds: catalogQuery.missingIds, linkPrompt, revisionUnconfirmed,
            })).draft
          : remixBaseline.current[tool];
        return [tool, Object.keys(saved[tool]).filter((key) => JSON.stringify((saved[tool] as unknown as Record<string, unknown>)[key]) !== JSON.stringify((baseline as unknown as Record<string, unknown>)[key]))];
      }));
      // A session whose repair is still to come was restored already: saved so, the next visit repairs it
      // again, rather than restoring it afresh over a draft the catalog has named meanwhile.
      await draftWriter.save({
        ...saved,
        remixRestored: remixResolvedRef.current || recoveringRemixReferences.current,
        remixEditedKeys,
        ...(remixScope && remixOriginalKnown ? { remixOriginal } : {}),
      });
      lastSavedFingerprint.current = fingerprint;
      if (remixScope && remixOriginalKnown) remixOriginalSavedFor.current = remixSourceId;
    } while (saved.image !== latestDrafts.current.image || saved.video !== latestDrafts.current.video || saved.motion !== latestDrafts.current.motion);
  };
  const saveLatestDraftRef = useRef(saveLatestDraft);
  useEffect(() => { saveLatestDraftRef.current = saveLatestDraft; });

  useEffect(() => {
    // A remix whose start is still out has nothing to save yet, so its exit is not held either:
    // the answer can close it.
    if (!draftsHydrated || isRestoringRemix || remixStartHeld || closingRef.current) return;
    // Sticky: from the first edit onward this session's exit has something to
    // save, and the route keeps the native pop gesture off until it closes.
    if (!dirty && JSON.stringify({ image: imageDraft, video: videoDraft, motion: motionDraft }) !== lastSavedFingerprint.current) {
      setDirty(true);
    }
    autosaveTimer.current = setTimeout(() => {
      void saveLatestDraftRef.current().then(() => setDraftSaveError(null), () => setDraftSaveError('Your latest changes could not be saved. Retry before closing.'));
    }, 350);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
  }, [dirty, draftsHydrated, imageDraft, motionDraft, videoDraft, isRestoringRemix, remixStartHeld]);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!draftsHydrated) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        void saveLatestDraftRef.current().catch(() => setDraftSaveError('Your latest changes could not be saved. Retry before closing.'));
      }
    });
    return () => subscription.remove();
  }, [draftsHydrated]);

  const prepareClose = async (): Promise<boolean> => {
    if (closingRef.current) return false;
    closingRef.current = true;
    setIsClosing(true);
    try {
      if (draftsHydrated) await saveLatestDraft();
      return true;
    } catch {
      setDraftSaveError('Your latest changes could not be saved. Retry before closing.');
      const discard = await showConfirmDialog({
        title: 'Could not save your draft',
        message: 'Stay to retry, or close without saving the latest changes.',
        cancelLabel: 'Keep editing', confirmLabel: 'Close without saving', destructive: true,
      });
      return discard;
    } finally {
      closingRef.current = false;
      setIsClosing(false);
    }
  };

  const closeGuardRef = useRef(prepareClose);
  useEffect(() => { closeGuardRef.current = prepareClose; });
  useEffect(() => {
    registerBeforeClose?.(() => closeGuardRef.current());
    return () => registerBeforeClose?.(null);
  }, [registerBeforeClose]);
  const closeCreator = async () => {
    if (registerBeforeClose) onClose?.(); // The route guard also covers native gestures.
    else if (await prepareClose()) onClose?.();
  };

  // Where a Remix tap's start sends the creator it opened: on to the link the answer
  // names, or away while the tapped screen says why. Nothing was saved or run while the
  // answer was out, so the creator leaves with nothing to keep.
  const followedRemixAnswer = useRef<RemixLaunchAnswer | null>(null);
  useEffect(() => {
    if (!remixAnswer || remixAnswer.kind === 'confirmed' || followedRemixAnswer.current === remixAnswer) return;
    followedRemixAnswer.current = remixAnswer;
    // Taken once, by this creator or by its route (`claimExit`).
    if (!remixLaunch?.claimExit()) return;
    if (remixAnswer.kind === 'replaced') router.replace(remixAnswer.href as never);
    else onClose?.();
  }, [onClose, remixAnswer, remixLaunch]);

  useEffect(() => {
    if (!catalog) return;
    // The reads the previous reconcile made count from this one (draftReadAt).
    Object.assign(draftReadAt.current, draftReadPending.current);
    draftReadPending.current = {};
    const reconcile = <T extends CreationDraft>(
      kind: CreatorToolId,
      setter: (updater: (draft: T) => T) => void
    ) => {
      const options = screenCatalogOptions(kind, {
        touched: modelSelectionTouched.current[kind] || draftReadAt.current[kind] === catalog.revision,
        initialTool,
        missingIds: catalogQuery.missingIds,
        linkPrompt,
        revisionUnconfirmed,
      });
      setter((draft) => {
        const result = normalizeCreationDraftForCatalog(draft, catalog, options);
        if (result.missingModel) {
          if (catalogQuery.missingIds.includes(draft.model)) setCatalogNotice('This model is no longer available. Your draft is saved; choose another model.');
          return draft;
        }
        if (result.warning) setCatalogNotice(result.warning);
        return result.draft as T;
      });
      // A draft that need not wait for details is read against this revision; one that waits comes back as it was.
      const current = latestDrafts.current[kind];
      const read = normalizeCreationDraftForCatalog(current, catalog, options);
      if (!read.missingModel && read.draft !== current) draftReadPending.current[kind] = catalog.revision;
    };
    reconcile<ImageCreationDraft>('image', setImageDraft);
    reconcile<VideoCreationDraft>('video', setVideoDraft);
    reconcile<MotionCreationDraft>('motion', setMotionDraft);
    // Saved drafts are read against the catalog as they land, as the remix restore's baseline
    // assumes: a catalog settled before them (a stored one the network confirms unchanged) may
    // not change again this visit, and an untouched draft would keep a replaced default. A new
    // draft is read once the network confirms the revision, which a 304 does without a new catalog.
  }, [catalog, catalogQuery.missingIds, initialTool, linkPrompt, draftsHydrated, revisionUnconfirmed]);

  const rawDraft: CreationDraft = activeTool === 'image' ? imageDraft : activeTool === 'video' ? videoDraft : motionDraft;
  const currentCatalogModel = useMemo(
    () => catalog ? getCatalogModel(catalog, rawDraft.model) : null,
    [catalog, rawDraft.model]
  );
  // Nothing selects a reference mode any more — every slot a model declares is on screen
  // at once — so the field is derived before anything reads it, from what the model can
  // carry of what is attached: a reference kept from another model must not turn a frames
  // run into a references run, which would leave its frames out without saying so.
  const currentDraft: CreationDraft = rawDraft.tool === 'video'
    ? { ...rawDraft, referenceMode: videoRunReferenceMode(rawDraft, currentCatalogModel) }
    : rawDraft;
  // The model chip's name: the catalog's for the draft's model, else the opening's while the draft is on it
  // (no remix source is on its way to name another), else a word that it is loading.
  const currentModel = currentCatalogModel?.kind === activeTool ? currentCatalogModel : null;
  const currentOpening = !remixSource?.generationId && currentDraft.model === APP_CREATOR_OPENINGS[currentDraft.tool].modelId
    ? APP_CREATOR_OPENINGS[currentDraft.tool]
    : null;
  // While a Remix tap's source lands, the chip names the model it was made on, as the tapped post
  // named it, over the one the screen put the draft on meanwhile; a model picked by hand is named.
  const landingModelId = isRestoringRemix && activeTool === initialTool
    && (currentDraft.model === APP_CREATOR_OPENINGS[activeTool].modelId || currentDraft.model === catalog?.defaults[activeTool])
    ? remixLaunch?.modelId ?? null
    : null;
  const landingModelName = landingModelId
    ? (catalog ? getCatalogModel(catalog, landingModelId)?.displayName : null)
      ?? catalogQuery.summaries.find((summary) => summary.id === landingModelId)?.displayName
      ?? 'Loading model settings…'
    : null;
  const modelChipName = landingModelName ?? currentModel?.displayName ?? (catalogQuery.missingIds.includes(currentDraft.model)
    ? 'Choose another model'
    : currentOpening?.displayName ?? 'Loading model settings…');
  // A motion quote needs both inputs: asked without them, the server refuses it, and that
  // refusal read as an error on every first visit.
  const motionInputsMissing = currentDraft.tool === 'motion' && (!currentDraft.characterImage || !currentDraft.referenceVideo);
  // A new draft is priced once the network confirms the revision it is settled on.
  const awaitingRevision = revisionUnconfirmed && !currentDraft.catalogRevision;
  // A Remix tap's creator prices the draft its source lands, never the one it opened on meanwhile:
  // that price would stand beside the original's model on the chip, and the restore asks again.
  const priceHeldForRemix = Boolean(remixLaunch) && isRestoringRemix;
  const quoteRequest = useMemo(
    () => currentCatalogModel && catalog && !motionInputsMissing && !awaitingRevision && !priceHeldForRemix
      ? buildCatalogQuoteRequest(currentDraft, currentCatalogModel, catalog.revision)
      : null,
    [awaitingRevision, catalog, currentCatalogModel, currentDraft, motionInputsMissing, priceHeldForRemix]
  );
  const quoteKey = quoteRequest ? JSON.stringify(quoteRequest) : null;
  // Only the price is kept from a quote. The run is built from the draft as this request was
  // (buildUnifiedCatalogGenerationRequest), and the server normalizes and prices it again.
  const [quoteState, setQuoteState] = useState<{
    key: string | null;
    /** The asking this answers (`quoteAsking.attempt`); an answer to an earlier one is no answer yet. */
    attempt: number;
    status: 'idle' | 'pending' | 'ready' | 'error';
    cost: number | null;
    error: string | null;
  }>({ key: null, attempt: 0, status: 'idle', cost: null, error: null });
  // Each asking of the price, by Retry quote or after a refusal, and the run the start last refused
  // at its price. One state, so a refusal and the asking again it brings arrive in one render: a
  // ready quote read against the refusal is always the new answer, never the one refused.
  const [quoteAsking, setQuoteAsking] = useState<{ attempt: number; refused: RefusedRunPrice | null }>({ attempt: 0, refused: null });

  const quoteAttempt = quoteAsking.attempt;
  useEffect(() => {
    const attempt = quoteAttempt;
    if (!quoteRequest || !quoteKey) {
      setQuoteState({ key: null, attempt, status: 'idle', cost: null, error: null });
      return;
    }
    // This very run was priced minutes ago (a setting switched away and back):
    // that price stands, unless this screen is asking again after a refusal or
    // Retry quote (`lib/quote-memo.ts`).
    const recalled = attempt === 0 ? recallQuotedCost(quoteKey) : null;
    if (recalled !== null) {
      setQuoteState({ key: quoteKey, attempt, status: 'ready', cost: recalled, error: null });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api.quoteGenerationModel(quoteRequest, controller.signal)
        .then((quote) => {
          if (controller.signal.aborted) return;
          rememberQuotedCost(quoteKey, quote.costCredits);
          setQuoteState({
            key: quoteKey,
            attempt,
            status: 'ready',
            cost: quote.costCredits,
            error: null,
          });
          // A price in for the run the start refused: moved, and the refusal is forgotten, as the
          // web creators forget it; unmoved, it stands (`catalogAppOutOfDateForRun`).
          setQuoteAsking((current) => (
            current.refused && current.refused.key === quoteKey && current.refused.costCredits !== quote.costCredits
              ? { ...current, refused: null }
              : current
          ));
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          const details = error && typeof error === 'object' && 'details' in error
            ? (error as { details?: { code?: string } }).details
            : null;
          if (details?.code === 'CATALOG_CHANGED' || details?.code === 'MODEL_UNAVAILABLE') {
            void refetchCatalog();
            setMessage('Model settings changed. Review the refreshed options before generating.');
          }
          // A 422 carries the specific rule that failed in `fieldErrors` ("Add a start
          // frame to use an end frame with this model."); the top-level message is the
          // generic "settings are no longer available", which the web surface already
          // looks past. Prefer the field message so the user learns what to change.
          const fieldErrors = details && typeof details === 'object' && 'fieldErrors' in details
            ? (details as { fieldErrors?: Record<string, unknown> }).fieldErrors
            : undefined;
          const fieldMessage = fieldErrors
            ? Object.values(fieldErrors).find((value): value is string => typeof value === 'string' && value.trim().length > 0)
            : undefined;
          setQuoteState({
            key: quoteKey,
            attempt,
            status: 'error',
            cost: null,
            error: fieldMessage ?? (error instanceof Error ? error.message : 'Could not calculate generation cost.'),
          });
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [api, quoteKey, quoteAttempt, refetchCatalog]);

  // The answer to this run's open asking. Anything else in hand (another run's, or this run's from
  // before a refusal or Retry quote asked again) is no answer yet, so the price reads as pending
  // until the asking answers. Derived here, never set in the effect: a refusal and the asking it
  // brings land in one render, and the answer the run was refused at is never read against it.
  const activeQuote = quoteState.key === quoteKey && quoteState.attempt === quoteAttempt
    ? quoteState
    : { status: 'pending' as const, cost: null, error: null };
  // The start refused this very run at its price, and asked again, its price is that price: the
  // app prices it as the server no longer does, so the run is held and the app says why.
  const appOutOfDate = catalogAppOutOfDateForRun(quoteAsking.refused, { key: quoteKey, status: activeQuote.status, cost: activeQuote.cost });
  const catalogUnavailable = Boolean(
    catalogQuery.isUnavailable ?? (!catalog && catalogQuery.error),
  );
  const creatorQuoteStatus = catalogUnavailable ? 'error' as const : activeQuote.status;
  const creatorRetryLabel = catalogUnavailable ? 'Retry settings' : 'Retry quote';
  const modelListPricing: ModelListPricing = {
    api,
    catalog,
    // As `pickModel` takes it: each row prices the draft its pick would leave.
    draft: rawDraft,
    loadDetails: loadCatalogDetails,
    quote: { status: creatorQuoteStatus, cost: activeQuote.cost, attempt: quoteAttempt },
    inputsMissing: motionInputsMissing,
    held: revisionUnconfirmed || priceHeldForRemix,
  };
  const retryCreatorQuote = () => {
    if (catalogUnavailable) {
      void refetchCatalog();
      return;
    }
    setQuoteAsking((current) => ({ ...current, attempt: current.attempt + 1 }));
  };
  // A swept upload the run sends cannot be sent, so the run waits until it is removed or replaced.
  const unavailableReference = unavailableRunInputMessage(currentDraft, currentCatalogModel, unavailableReferencePaths);
  const validation = useMemo(() => {
    const result = currentCatalogModel
      ? validateCatalogCreationDraft(currentDraft, currentCatalogModel, { credits, quotedCost: activeQuote.cost })
      : catalog
        ? {
            errors: [catalogQuery.missingIds.includes(currentDraft.model) ? 'This model is no longer available. Choose another model.' : catalogQuery.error ? 'Model settings unavailable. Retry before generating.' : 'Loading model settings…'],
            warnings: [],
            cost: 0,
            canGenerate: false,
          }
        : {
            errors: catalogUnavailable ? ['Model settings unavailable. Retry before generating.'] : [],
            warnings: [],
            cost: 0,
            canGenerate: false,
          };
    return unavailableReference
      ? { ...result, errors: [unavailableReference, ...result.errors], canGenerate: false }
      : result;
  }, [activeQuote.cost, catalog, catalogUnavailable, currentCatalogModel, currentDraft, credits, unavailableReference]);
  const outputUrl = useMemo(() => (status ? getGenerationOutput(status) : null), [status]);
  // Every output, the primary first: a run can return several (Grok Imagine's options).
  const outputUrls = useMemo(() => (status ? getGenerationOutputs(status) : []), [status]);
  const topInset = resolvedTopInset(insets.top);
  const bottomInset = resolvedBottomInset(insets.bottom);
  const persistentBarBottom = bottomInset + 8;
  // The page scrolls on under the bar, so its end clears the bar's whole stack: padded for the bar
  // alone, a two-line blocker over it covered the last row (redundant-UI audit, 2026-10-21).
  const contentBottom = persistentBarBottom + persistentBarRoom + PERSISTENT_BAR_CLEARANCE;
  // The inputs' own width: the window on one pane, their pane beside the result.
  const isCompact = layout.inputsWidth < 380;
  const meta = TOOL_META[activeTool];
  // Both branches must clear the status bar: the tab navigator does not apply a
  // top inset for us, so a flat pad here renders the header under the system
  // clock and battery — where it also can't be tapped. Content still scrolls
  // beneath the opaque status-bar scrim below, which is what keeps that band
  // readable.
  const contentTopPadding = topInset + (insideTab ? 10 : 8);
  // Where the inputs stand in from each side of the window: the readable column's margin and the
  // side insets on one pane (none on a phone held upright); beside the result, the left inset and
  // the result pane's edge.
  const inputsSides = { left: layout.inputsSides.left, right: layout.inputsSides.right + (layout.panes?.resultWidth ?? 0) };
  // The result pane beside the page, its heading level with the page's.
  const resultPane = layout.panes ? {
    width: layout.panes.resultWidth,
    rightInset: sides.right,
    topPadding: contentTopPadding,
    bottomInset,
    height: height - contentTopPadding - bottomInset,
  } : null;
  // Beside the result pane the run is always in view, so once it is over nothing stays open over
  // the page: a later narrowing (a turn, a fold, split screen) shows the page and its bar, not a
  // finished run sliding up over work begun beside it. A run still on its way stays open, as on a
  // phone after Generate, and comes up over the page if the window narrows while it goes.
  if (layout.panes && workspaceVisible && !isGenerating && !pollingInterrupted) setWorkspaceVisible(false);
  // A model still loading its details (a pick from the What's new strip, which leaves Generate in view)
  // is not in the draft yet: a run started now would go to the model before it.
  const modelPickLoading = Boolean(modelPick && !modelPick.error);
  const generateDisabled = !draftsHydrated || isRestoringRemix || remixStartHeld || remixRestoreFailed || isClosing || isGenerating || pollingInterrupted || publishingPost || isUploading || modelPickLoading || !catalog || activeQuote.status !== 'ready' || appOutOfDate || validation.errors.length > 0;
  // The sign-up sheet (owner, 2026-11-08), which comes back to this screen once
  // the name is done; the welcome popup then offers the credits here
  // (lib/welcome-popup.ts, owner 2026-11-09).
  const openAuthForCurrentDraft = () => {
    // The route's own tool, not the one switched to: the tool, remix and prompt are what the
    // route was opened with, and only those find this screen again.
    openSignUpSheet(router, creatorReturnPath({ insideTab, tool: initialTool, guided, initialPrompt, initialModel: linkModel, remixSource }));
  };

  /** Answers whether the screen is now on `tool`: a run still going keeps its own, and says why. */
  const changeTool = (tool: CreatorToolId) => {
    if (isGenerating || pollingInterrupted) {
      setMessage('This generation is still running. You can switch tools when it finishes or leave and follow it in Alerts.');
      setWorkspaceVisible(true);
      return false;
    }
    if (tool !== activeTool) {
      // A pick still loading (the What's new strip's) stays with the tool it was made in: its retry in
      // the picker would otherwise give another tool's model to this tool's draft.
      modelPickRef.current = null;
      setModelPick(null);
    }
    setActiveTool(tool);
    setAdvancedExpanded(false);
    setGuidedReferencesExpanded(false);
    setMessage(null);
    setPromptMessage(null);
    setIsPromptFocused(false);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    return true;
  };

  /**
   * Puts a changed draft on screen, normalized for its model. Without that model's descriptor
   * the draft goes on as it is and the catalog reconcile normalizes it once the details are in,
   * rather than through the bundled ladder, which reads a model it does not know as Kling 3.0
   * and cuts its references to fit. A model pick loads the descriptor first (pickModel).
   */
  const replaceDraft = (draft: CreationDraft, source: GenerationModelCatalog | null = catalog) => {
    const catalogModel = source ? getCatalogModel(source, draft.model) : null;
    const normalized = catalogModel
      ? applyCatalogModelDefaults(draft, catalogModel, source?.revision ?? null)
      : draft;
    if (normalized.tool === 'image') {
      setImageDraft((current) => {
        if (current.model !== normalized.model) modelSelectionTouched.current.image = true;
        return normalized;
      });
    }
    if (normalized.tool === 'video') {
      setVideoDraft((current) => {
        if (current.model !== normalized.model) modelSelectionTouched.current.video = true;
        return normalized;
      });
    }
    if (normalized.tool === 'motion') {
      setMotionDraft((current) => {
        if (current.model !== normalized.model) modelSelectionTouched.current.motion = true;
        return normalized;
      });
    }
  };

  const normalizeCatalogDraft = <T extends CreationDraft>(draft: T, source: GenerationModelCatalog | null = catalog): T => {
    const model = source ? getCatalogModel(source, draft.model) : null;
    return (model ? applyCatalogModelDefaults(draft, model, source?.revision ?? null) : draft) as T;
  };

  /**
   * A change the video composer makes, worked out from the draft as it is when React applies it. Its
   * handlers close over the draft it was drawn with, and a whole draft handed back from one that answers
   * later put that draft back: Remove runs once its question is answered, and pictures that finished
   * uploading or a Seedance check that came back while it was open went with it.
   */
  const updateVideoDraft = (update: (draft: VideoCreationDraft) => VideoCreationDraft) => {
    setVideoDraft((current) => normalizeCatalogDraft(update(current)));
  };

  /**
   * A model chosen in a picker. The picker lists every model, but the catalog holds details
   * only for the drafts' models and the defaults, so a first pick waits for its model's
   * descriptor, with the picker's row turning, and the draft changes only once it is in.
   */
  const pickModel = async (tool: CreatorToolId, modelId: string) => {
    const withModel = () => ({ ...latestDrafts.current[tool], model: modelId }) as CreationDraft;
    if (catalog && getCatalogModel(catalog, modelId)) {
      // A pick of the model already on screen is the creator's choice too.
      modelSelectionTouched.current[tool] = true;
      replaceDraft(withModel());
      setModelPickerVisible(false);
      return;
    }
    modelPickRef.current = modelId;
    setModelPick({ modelId, error: null });
    try {
      const loaded = await loadCatalogDetails([modelId]);
      if (modelPickRef.current !== modelId) return;
      if (!getCatalogModel(loaded, modelId)) throw new Error('This model is no longer available. Choose another model.');
      modelSelectionTouched.current[tool] = true;
      replaceDraft(withModel(), loaded);
      setModelPick(null);
      setModelPickerVisible(false);
    } catch (error) {
      if (modelPickRef.current !== modelId) return;
      setModelPick({ modelId, error: error instanceof Error ? error.message : 'Could not load model settings.' });
    } finally {
      if (modelPickRef.current === modelId) modelPickRef.current = null;
    }
  };
  // Closing the picker drops a pick still loading: the choice is the picker's, made while it is open.
  const closeModelPicker = () => {
    modelPickRef.current = null;
    setModelPick(null);
    setModelPickerVisible(false);
  };
  /**
   * A model tapped in the What's new strip: its tool, as the tool switcher opens one, then the picker's
   * own pick. A model whose details are in lands at once. One whose details still have to load turns on
   * its chip until it lands, or says under the strip why it could not. The picker stays shut: it would
   * come up for that wait alone and shut itself, with the row it waits for often below the ones in view.
   */
  const pickWhatsNewModel = (model: ModelCatalogSummary) => {
    if (model.kind !== activeTool && !changeTool(model.kind)) return;
    void pickModel(model.kind, model.id);
  };

  // The link's model (`?model=`), chosen once as the picker chooses one: after the saved drafts are
  // read and the catalog's revision is confirmed, so neither puts another model over it, and only
  // when this creator may run it; dropped otherwise, the draft keeping its own
  // (creatorLinkModelStep), and said as a remix's model not given is said (review of #828, N13).
  useEffect(() => {
    if (!linkModel || linkModelSettled) return;
    const model = catalog ? getCatalogModel(catalog, linkModel) : null;
    const step = creatorLinkModelStep({
      ready: draftsHydrated && catalog !== null && !revisionUnconfirmed,
      loaded: model !== null,
      missing: catalogQuery.missingIds.includes(linkModel),
      usable: catalog !== null && isUsableCatalogModel(model, initialTool, catalog),
    });
    if (step === 'wait') return;
    setLinkModelSettled(true);
    if (step === 'pick') {
      void pickModel(initialTool, linkModel);
      return;
    }
    const opened = catalog ? getCatalogModel(catalog, latestDrafts.current[initialTool].model) : null;
    if (opened && opened.id !== linkModel) setCatalogNotice(modelNoLongerAvailableNotice(model?.displayName ?? linkModel, opened));
    // `pickModel` is this render's: it reads the drafts through `latestDrafts`, kept current above.
  }, [catalog, catalogQuery.missingIds, draftsHydrated, initialTool, linkModel, linkModelSettled, revisionUnconfirmed]);

  useEffect(() => {
    const generationId = remixSource?.generationId?.trim();
    // A stored catalog waits for the network as a new draft does, so the baseline below is the draft
    // as the confirmed revision settles it, never one the reconcile then settles again under the restore.
    if (!generationId || !catalog || revisionUnconfirmed || !draftsHydrated || resumedRemixRef.current || remixHydrationKeyRef.current === generationId) return;
    // No identity to read the source as: the guest bootstrap failed, or the
    // session is not back yet. Signing in is then the way to get one.
    if (!identityUserId) {
      setRemixRestoreWarning(REMIX_RESTORE_SIGN_IN_MESSAGE);
      setIsRestoringRemix(false);
      return;
    }

    const targetTool = isTool(initialTool) ? initialTool : 'image';
    let isCancelled = false;
    setRemixRestoreWarning(null);
    setRemixRestoreFailed(false);
    setMessage(null);
    setPromptMessage(null);
    remixHydrationKeyRef.current = generationId;
    setIsRestoringRemix(true);
    remixResolvedRef.current = false;
    const promptWhenRemixStarted = draftPromptsRef.current[targetTool];
    // Taken as this catalog leaves the draft. The reconcile effect above normalizes the same
    // draft in this commit, but its update has not rendered yet; the raw draft would make the
    // catalog's own defaults read as edits made while the source loaded, spread over the restore.
    // It is told what the reconcile was told (screenCatalogOptions, draftReadAt).
    const draftWhenRemixStarted = normalizeCreationDraftForCatalog(
      latestDrafts.current[targetTool],
      catalog,
      screenCatalogOptions(targetTool, {
        touched: modelSelectionTouched.current[targetTool] || draftReadAt.current[targetTool] === catalog.revision,
        initialTool,
        missingIds: catalogQuery.missingIds,
        linkPrompt,
        revisionUnconfirmed,
      }),
    ).draft;

    // A Remix tap's creator takes the read its tap sent beside the start, and nothing it
    // reads lands before the start is answered as this remix (`RemixLaunch.readSource`).
    // Opened any other way (a guest back from signing up on a Home shelf card, a link), the
    // creator takes the post's free recipe itself when the read is refused for it.
    const remixPostId = remixSource?.postId ?? null;
    void (remixLaunch
      ? remixLaunch.readSource()
      : readRemixSourceTakingFreeRecipe(api, generationId, remixPostId, {
          isWanted: () => !isCancelled,
          onFreeRecipeTaken: () => {
            if (remixPostId) void refreshUnlockedBundleCaches(queryClient, { postId: remixPostId });
            // The recipe is theirs now, said as every unlock is (B-F9).
            if (!isCancelled) announceRecipeUnlocked();
          },
        }))
      .then(async (bundle) => {
        const modelId = typeof bundle.workflowSettings.model === 'string' ? bundle.workflowSettings.model : bundle.generation.model;
        const restoredCatalog = await loadCatalogDetails([modelId]);
        if (isCancelled) return;
        const original = remixOriginalOf(bundle);
        setRemixOriginalRead({ sourceId: generationId, original, sourcePost: remixSourcePostOf(bundle) });
        const baseDraft = createDefaultCreationDraft(targetTool);
        const restored = hydrateCatalogCreationDraftFromRemixSource(baseDraft, bundle, restoredCatalog);
        const creatorPrompt = draftPromptsRef.current[targetTool];
        const prompt = hasCreatorEditedPromptDuringRemix(creatorPrompt, promptWhenRemixStarted)
          ? creatorPrompt
          : restored.draft.prompt;
        // Preserve every field edited during restoration, including model and references.
        const current = latestDrafts.current[targetTool];
        const edits = Object.fromEntries(Object.entries(current).filter(([key, value]) => (
          savedRemixEdits.current[targetTool]?.includes(key)
          || JSON.stringify(value) !== JSON.stringify((draftWhenRemixStarted as unknown as Record<string, unknown>)[key])
        )));
        const restoredPrompt = savedRemixEdits.current[targetTool]?.includes('prompt') ? current.prompt : prompt;
        // A model chosen while loading keeps its compatible settings as a unit.
        const unnamed = recoveringRemixReferences.current
          ? withRenewedRemixOriginal(recoverRemixReferences(current, restored.draft), original)
          : 'model' in edits
          ? { ...current, sourceGenerationId: restored.draft.sourceGenerationId }
          : withRemixSidesNamed({ ...restored.draft, ...edits, prompt: restoredPrompt } as CreationDraft, restored.draft, new Set(Object.keys(edits)));
        // Set as it is merged, without the catalog's normalization: a clip or a track it brings without a
        // handle (one added on another model while the source loaded) is named here, as the screen shows
        // what the run sends.
        const mergedModel = getCatalogModel(restoredCatalog, unnamed.model);
        const merged = mergedModel ? withNamedClipsAndTracks(unnamed as CreationDraft, mergedModel) : unnamed;
        remixBaseline.current = { ...remixBaseline.current, [targetTool]: restored.draft };
        lastSavedFingerprint.current = JSON.stringify(remixBaseline.current);
        if (restored.draft.tool === 'image') setImageDraft(merged as ImageCreationDraft);
        if (restored.draft.tool === 'video') setVideoDraft(merged as VideoCreationDraft);
        if (restored.draft.tool === 'motion') setMotionDraft(merged as MotionCreationDraft);
        recordCreatorSession({
          tool: targetTool,
          outcome: recoveringRemixReferences.current ? 'recovered' : 'restored',
          referenceCount: countDraftMedia(merged as CreationDraft),
          catalogRevision: restoredCatalog.revision,
          draftFormat: CREATION_DRAFT_FORMAT,
        });
        remixResolvedRef.current = true;
        setRemixRestoreWarning(restored.warning);
      })
      .catch((error) => {
        if (isCancelled) return;
        remixHydrationKeyRef.current = null;
        // Another creator's source, read as a guest: the server keeps it for
        // accounts. Not a failed restore, so Generate stays free for what the
        // editor holds, as it always was for a guest.
        if (isRegistrationRequiredError(error)) {
          setRemixRestoreWarning(REMIX_RESTORE_SIGN_IN_MESSAGE);
          return;
        }
        recordCreatorSession({
          tool: targetTool,
          outcome: 'restore_failed',
          referenceCount: countDraftMedia(latestDrafts.current[targetTool]),
          catalogRevision: catalog?.revision ?? null,
          draftFormat: CREATION_DRAFT_FORMAT,
        });
        setRemixRestoreFailed(true);
        setRemixRestoreWarning(error instanceof Error ? error.message : REMIX_RESTORE_WARNING_MESSAGE);
      })
      .finally(() => {
        if (isCancelled) return;
        setIsRestoringRemix(false);
      });

    return () => {
      isCancelled = true;
      // Catalog/auth refresh can cancel an in-flight restore. Let the next
      // effect retry instead of leaving the editor permanently "restoring".
      if (!remixResolvedRef.current && remixHydrationKeyRef.current === generationId) {
        remixHydrationKeyRef.current = null;
      }
      // A cancelled run never reaches its `finally`, so it hands the busy state
      // back here. The next run sets it again in this same commit when it does
      // restore. When it returns early instead (the saved draft was read again
      // and is one to resume) nothing else would ever clear it. Unlike the key
      // above, this does not look at `remixResolvedRef`: on a device the draft
      // is back, and marked resolved, before this cleanup runs.
      setIsRestoringRemix(false);
    };
  }, [api, catalog, catalogQuery.missingIds, loadCatalogDetails, draftsHydrated, initialTool, linkPrompt, queryClient, remixLaunch, remixSource?.generationId, remixSource?.postId, remixRetry, identityUserId, revisionUnconfirmed]);

  // A resumed remix does not read its source again (above). Its session keeps the original it was
  // offered; one saved before sessions kept it does not say, so its source is asked once, for the
  // original alone: nothing in the draft is restored over.
  useEffect(() => {
    const generationId = remixSource?.generationId?.trim();
    if (!generationId || !draftsHydrated || !resumedRemixRef.current || !identityUserId || remixOriginalKnown) return;
    if (remixOriginalAskedRef.current === generationId) return;
    remixOriginalAskedRef.current = generationId;
    let active = true;
    // A Remix tap's creator asks it through the tap's launch, as its restore would.
    void (remixLaunch ? remixLaunch.readSource() : api.getRemixSourceBundle(generationId, { postId: remixSource?.postId ?? null })).then(
      (bundle) => {
        if (active) setRemixOriginalRead({ sourceId: generationId, original: remixOriginalOf(bundle), sourcePost: remixSourcePostOf(bundle) });
      },
      () => { remixOriginalAskedRef.current = null; },
    );
    return () => { active = false; };
  }, [api, draftsHydrated, identityUserId, remixLaunch, remixOriginalKnown, remixSource?.generationId, remixSource?.postId]);

  // That read kept with the session, once: its next resume asks the source nothing.
  useEffect(() => {
    if (!draftsHydrated || !remixScope || !remixOriginalKnown || !resumedRemixRef.current) return;
    if (remixOriginalSavedFor.current === remixSourceId) return;
    void saveLatestDraftRef.current();
  }, [draftsHydrated, remixScope, remixOriginalKnown, remixSourceId]);

  const updatePrompt = (prompt: string) => {
    if (activeTool === 'image') setImageDraft((draft) => ({ ...draft, prompt }));
    if (activeTool === 'video') setVideoDraft((draft) => ({ ...draft, prompt }));
    if (activeTool === 'motion') setMotionDraft((draft) => ({ ...draft, prompt }));
    if (promptMessage) setPromptMessage(null);
  };

  useEffect(() => {
    draftPromptsRef.current = {
      image: imageDraft.prompt,
      video: videoDraft.prompt,
      motion: motionDraft.prompt,
    };
  }, [imageDraft.prompt, videoDraft.prompt, motionDraft.prompt]);

  const rememberLocalPreviews = (uploads: ReadonlyArray<{ item: PickedUpload; result: UploadedMedia }>) => {
    const previews = uploads.filter(({ item }) => item.kind !== 'audio');
    if (previews.length === 0) return;
    setLocalPreviews((current) => new Map([...current, ...previews.map(({ item, result }) => [result.storagePath, item.uri] as const)]));
  };

  /**
   * Uploads picked files two pictures (or one clip) at a time, keeping every one that arrives: the
   * loop this replaced sent one file at a time and dropped them all when one failed. The tile that
   * started it shows how far the bytes have got, and a clip can be stopped.
   */
  const uploadPicks = async (target: UploadTarget, picks: PickedUpload[]): Promise<WeightedUploadQueueResult<PickedUpload, UploadedMedia>> => {
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    const sentBytes = picks.map(() => 0);
    const totalBytes = picks.map((pick) => (pick.sizeBytes && pick.sizeBytes > 0 ? pick.sizeBytes : 0));
    const cancellable = picks.some((pick) => pick.kind === 'video');
    const report = () => {
      const total = totalBytes.reduce((sum, bytes) => sum + bytes, 0);
      const sent = sentBytes.reduce((sum, bytes) => sum + bytes, 0);
      const percent = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : null;
      // A render per whole percent, not per progress event.
      setUpload((current) => (current && current.target === target && current.percent === percent ? current : { target, percent, cancellable }));
    };
    report();
    try {
      const result = await runWeightedUploadQueue(
        picks.map((pick) => ({ item: pick, kind: pick.kind === 'video' ? 'video' as const : 'image' as const })),
        async (pick, index) => {
          const media = await uploadPickedMedia(pick.uri, {
            api,
            fileName: pick.fileName,
            mimeType: pick.mimeType,
            kind: pick.kind,
            durationSeconds: pick.durationSeconds ?? null,
            sizeBytes: pick.sizeBytes ?? null,
            signal: controller.signal,
            onProgress: (progress) => {
              sentBytes[index] = progress.bytesSent;
              totalBytes[index] = progress.totalBytes;
              report();
            },
          });
          sentBytes[index] = totalBytes[index];
          report();
          return media;
        },
        { signal: controller.signal },
      );
      rememberLocalPreviews(result.successes);
      return result;
    } finally {
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
        setUpload(null);
      }
    }
  };
  const cancelUpload = () => uploadControllerRef.current?.abort();

  /** How many pictures the image or video run's model takes. */
  const imageReferenceLimit = (tool: 'image' | 'video') => {
    if (tool === 'image') return imageReferenceLimitOf(catalog ? getCatalogModel(catalog, imageDraft.model) : null, imageDraft, 'elements');
    const model = catalog ? getCatalogModel(catalog, videoDraft.model) : null;
    return imageReferenceLimitOf(model, videoDraft, referenceRailShape(videoDraft, model));
  };
  /** How many clips the video run's model takes. */
  const referenceVideoLimit = () => {
    const model = catalog ? getCatalogModel(catalog, videoDraft.model) : null;
    return referenceVideoLimitOf(model, videoDraft, referenceRailShape(videoDraft, model));
  };
  /** The motion run's clip slot, whatever the model calls it: how many clips it takes (one) and how long. */
  const motionClipSlot = () => {
    const model = catalog ? getCatalogModel(catalog, motionDraft.model) : null;
    const key = catalogMotionDraftSlotKeys(motionDraft, model).video;
    return {
      limit: catalogInputLimit(model, motionDraft, key, 1, 'elements'),
      maxSeconds: catalogInputSlot(model, motionDraft, key)?.maxDurationSeconds ?? MOTION_CLIP_DEFAULT_MAX_SECONDS,
    };
  };
  /**
   * Adds a clip to the video run, named as a clip the creator adds is (withCreatorMediaHandle) and
   * normalized for the model the draft is on by the time it lands, against the newest catalog. A
   * clip the rail holds already (the original, pressed twice) is not added again.
   */
  const appendReferenceClip = (media: MediaDraft) => {
    const source = latestCatalog.current;
    setVideoDraft((draft) => {
      if (draft.referenceVideos.some((clip) => clip.id === media.id)) return draft;
      const model = source ? getCatalogModel(source, draft.model) : null;
      const added = clipsTakeHandles(model, draft) ? withCreatorMediaHandle(draft, media) : media;
      return normalizeCatalogDraft({ ...draft, referenceVideos: [...draft.referenceVideos, added] }, source);
    });
    revealInRail(media.id);
  };

  const uploadImageReferences = async (tool: 'image' | 'video') => {
    setMessage(null);
    setPromptMessage(null);
    const selectedDraft = tool === 'image' ? imageDraft : videoDraft;
    const maxImages = imageReferenceLimit(tool);
    const remainingSlots = Math.max(0, maxImages - selectedDraft.references.length);
    if (remainingSlots === 0) {
      setMessage(addLimitMessage('image', maxImages));
      return;
    }
    setIsUploading(true);
    try {
      const picked = await pickMediaList('image', { allowsMultipleSelection: true });
      if (picked.length === 0) return;
      const result = await uploadPicks(tool === 'image' ? 'image-references' : 'video-image-references', picked.slice(0, remainingSlots).map((asset) => ({
        uri: asset.uri,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
        kind: 'image' as const,
        sizeBytes: asset.fileSize ?? null,
      })));
      const uploaded = result.successes.map(({ result: media }) => createMediaDraftFromUpload(media));
      setMessage(uploadFailureMessage(result.failures, uploaded.length) ?? (picked.length > remainingSlots
        ? `Added ${remainingSlots} reference${remainingSlots === 1 ? '' : 's'} to stay within this model's ${maxImages}-image limit.`
        : null));
      if (uploaded.length === 0) return;
      // Named after their files (or by their place, where a file name says nothing), so the same
      // photo picked twice, or two files named alike, would otherwise answer to one @mention.
      const withHandles = (references: MediaDraft[], others: MediaDraft[] = []) => nameUnnamedReferences(uploaded, references, others).reduce<MediaDraft[]>(
        (added, media) => [...added, withUniqueReferenceHandle(media, [...references, ...others, ...added])],
        [],
      );
      if (tool === 'image') {
        setImageDraft((draft) => normalizeCatalogDraft({ ...draft, references: [...draft.references, ...withHandles(draft.references)] }));
      } else {
        setVideoDraft((draft) => normalizeCatalogDraft({
          ...draft,
          references: [...draft.references, ...withHandles(draft.references, nameableVideoMedia(draft))],
          referenceMode: 'elements',
        }));
      }
      revealInRail(uploaded[uploaded.length - 1].id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  // Replaces one image reference's media in place, keeping its name and
  // @handle so prompt mentions stay valid — the alternative was remove,
  // re-pick, re-name, and re-mention.
  const storeSeedanceAsset = (mediaId: string, asset: SeedanceAssetMetadata) => {
    setVideoDraft((draft) => replaceDraftMediaSeedanceAsset(draft, mediaId, asset));
  };
  const scheduleSeedanceAssetCheck = (mediaId: string, assetId: string, assetType: SeedanceAssetKind, sourceUrl: string, attempt: number) => {
    const timers = seedanceAssetTimers.current;
    const pending = timers.get(mediaId);
    if (pending) clearTimeout(pending);
    if (attempt >= SEEDANCE_ASSET_CHECK_LIMIT) return;
    timers.set(mediaId, setTimeout(() => {
      timers.delete(mediaId);
      void checkSeedanceAsset(mediaId, assetId, assetType, sourceUrl, attempt + 1);
    }, SEEDANCE_ASSET_CHECK_MS));
  };
  const checkSeedanceAsset = async (mediaId: string, assetId: string, assetType: SeedanceAssetKind, sourceUrl: string, attempt = 0) => {
    try {
      const asset = seedanceAssetFromResponse(await api.getSeedanceAsset(assetId), assetType, sourceUrl);
      storeSeedanceAsset(mediaId, asset);
      if (asset.status === 'processing') scheduleSeedanceAssetCheck(mediaId, assetId, assetType, sourceUrl, attempt);
    } catch (error) {
      // A read that fails leaves the asset as it was; the sheet's button asks again.
      setReferenceNotice(error instanceof Error ? error.message : 'Could not check the Seedance asset.');
    }
  };
  const videoReferenceById = (mediaId: string) => [...videoDraft.references, ...videoDraft.referenceVideos, ...videoDraft.referenceAudios]
    .find((media) => media.id === mediaId) ?? null;
  const prepareSeedanceAsset = async (mediaId: string) => {
    const media = videoReferenceById(mediaId);
    if (!media) return;
    // Preparing hands the file to the AI service, as a run does, so it waits for the
    // same permission; a refusal leaves the reference unprepared and the button free.
    if (!(await ensureAiDataConsent())) return;
    const assetType = seedanceAssetKindOf(media);
    setPreparingAssetId(mediaId);
    try {
      // The storage path when the file is the creator's own upload or creation; the
      // server resolves it and refuses media that is not theirs, as it does on the web.
      const asset = seedanceAssetFromResponse(await api.createSeedanceAsset({ url: media.storagePath ?? media.url, assetType }), assetType, media.url);
      storeSeedanceAsset(mediaId, asset);
      if (asset.status === 'processing' && asset.assetId) scheduleSeedanceAssetCheck(mediaId, asset.assetId, assetType, media.url, 0);
    } catch (error) {
      storeSeedanceAsset(mediaId, createSeedanceAssetMetadata({
        ...media.seedanceAsset,
        assetType,
        status: 'failed',
        sourceUrl: media.url,
        error: error instanceof Error ? error.message : 'Seedance asset request failed',
        lastCheckedAt: new Date().toISOString(),
      }));
    } finally {
      setPreparingAssetId(null);
    }
  };
  const refreshSeedanceAsset = async (mediaId: string) => {
    const media = videoReferenceById(mediaId);
    const assetId = media?.seedanceAsset?.assetId;
    if (!media || !assetId) return;
    setPreparingAssetId(mediaId);
    try {
      await checkSeedanceAsset(mediaId, assetId, seedanceAssetKindOf(media), media.url, SEEDANCE_ASSET_CHECK_LIMIT);
    } finally {
      setPreparingAssetId(null);
    }
  };

  const replaceImageReference = async (tool: 'image' | 'video', id: string) => {
    setMessage(null);
    setPromptMessage(null);
    setReplacingReferenceId(id);
    try {
      const picked = await pickMedia('image');
      if (!picked) return;
      const uploaded = await uploadPickedMedia(picked.uri, {
        api,
        fileName: picked.fileName,
        mimeType: picked.mimeType,
        kind: 'image',
        sizeBytes: picked.fileSize ?? null,
      });
      rememberLocalPreviews([{ item: { uri: picked.uri, kind: 'image' }, result: uploaded }]);
      if (tool === 'image') {
        setImageDraft((draft) => ({ ...draft, references: replaceMediaInList(draft.references, id, uploaded) }));
      } else {
        setVideoDraft((draft) => ({ ...draft, references: replaceMediaInList(draft.references, id, uploaded) }));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setReplacingReferenceId(null);
    }
  };

  const uploadSingleImage = async (role: 'start' | 'end' | 'character') => {
    setMessage(null);
    setPromptMessage(null);
    setIsUploading(true);
    try {
      const picked = await pickMedia('image');
      if (!picked) return;
      const result = await uploadPicks(role === 'start' ? 'start-frame' : role === 'end' ? 'end-frame' : 'character', [{
        uri: picked.uri,
        fileName: picked.fileName,
        mimeType: picked.mimeType,
        kind: 'image',
        sizeBytes: picked.fileSize ?? null,
      }]);
      const uploaded = result.successes[0]?.result;
      if (!uploaded) {
        setMessage(uploadFailureMessage(result.failures, 0));
        return;
      }
      const draft = createMediaDraftFromUpload(uploaded, {
        displayName: role === 'start' ? 'Start Frame' : role === 'end' ? 'End Frame' : 'Character Image',
      });
      if (role === 'character') {
        setMotionDraft((current) => ({ ...current, characterImage: draft }));
      } else {
        setVideoDraft((current) => ({
          ...current,
          referenceMode: current.model === 'wan-2.7' && current.referenceMode === 'elements' && role === 'start' ? 'elements' : 'frames',
          [role === 'start' ? 'startFrame' : 'endFrame']: draft,
        }));
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const uploadReferenceVideo = async (target: 'video' | 'motion') => {
    setMessage(null);
    setPromptMessage(null);
    const currentCount = target === 'video' ? videoDraft.referenceVideos.length : motionDraft.referenceVideo ? 1 : 0;
    const motionClip = target === 'motion' ? motionClipSlot() : null;
    const maxVideos = motionClip ? motionClip.limit : referenceVideoLimit();
    // A motion run takes one clip, so a new pick takes the place of the one attached, as Replace does.
    const replacesClip = Boolean(motionClip) && maxVideos > 0;
    if (currentCount >= maxVideos && !replacesClip) {
      setMessage(addLimitMessage('video', maxVideos));
      return;
    }
    setIsUploading(true);
    try {
      const picked = await pickMedia('video');
      if (!picked) return;
      if (motionClip) {
        const refusal = motionClipRefusal(picked, motionClip.maxSeconds);
        if (refusal) {
          setMessage(refusal);
          return;
        }
      }
      const result = await uploadPicks(target === 'motion' ? 'motion-clip' : 'reference-video', [{
        uri: picked.uri,
        fileName: picked.fileName,
        mimeType: picked.mimeType,
        kind: 'video',
        durationSeconds: assetDurationSeconds(picked.duration),
        sizeBytes: picked.fileSize ?? null,
      }]);
      const uploaded = result.successes[0]?.result;
      if (!uploaded) {
        setMessage(uploadFailureMessage(result.failures, 0));
        return;
      }
      const media = createMediaDraftFromUpload(uploaded, {
        displayName: target === 'motion' ? 'Reference Motion' : 'Reference Video',
      });
      if (target === 'motion') {
        setMotionDraft((draft) => ({
          ...draft,
          // Replaced in place, the clip keeps the name it was given.
          referenceVideo: draft.referenceVideo ? replaceMediaDraftMedia(draft.referenceVideo, uploaded) : media,
          duration: Math.ceil(media.durationSeconds ?? draft.duration),
        }));
      } else {
        // The clip may land after a pick of another model.
        appendReferenceClip(media);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  const originalPlace = remixOriginal ? remixOriginalPlace(activeTool, remixOriginal) : null;

  /** How many of the original's kind the model takes where it goes: what that kind's pick button allows. */
  const remixOriginalLimit = (place: RemixOriginalPlace) => (
    place === 'references' ? imageReferenceLimit('image') : place === 'referenceVideos' ? referenceVideoLimit() : motionClipSlot().limit
  );

  /**
   * Adds the source's result as a reference (owner, 2026-11-02, as the web's creators offer it): a
   * picture among the image run's references, a clip among the video run's clips, or as the motion
   * run's clip in place of the one attached. Nothing is uploaded: the start reads it where the
   * remix source handed it out, once the server finds the creator may remix it.
   */
  const addRemixOriginalAsReference = async () => {
    if (!remixOriginal || !originalPlace || holdsRemixOriginal(currentDraft, remixOriginal) || replacedRemixOriginal(currentDraft, remixOriginal)) return;
    setMessage(null);
    setPromptMessage(null);
    const limit = remixOriginalLimit(originalPlace);
    if (originalPlace === 'references') {
      if (imageDraft.references.length >= limit) {
        setMessage(addLimitMessage('image', limit));
        return;
      }
      const media = remixOriginalMedia(remixOriginal);
      setImageDraft((draft) => (holdsRemixOriginal(draft, remixOriginal) ? draft : normalizeCatalogDraft({
        ...draft,
        references: [...draft.references, withUniqueReferenceHandle(media, draft.references)],
      })));
      revealInRail(media.id);
      return;
    }
    if (originalPlace === 'referenceVideos' && videoDraft.referenceVideos.length >= limit) {
      setMessage(addLimitMessage('video', limit));
      return;
    }
    setIsUploading(true);
    try {
      // Its length, which the quote and the slot's caps are told: its post's, or else read as a
      // picked clip's is. One the phone cannot read is left to the start, which measures the file.
      const media = remixOriginalMedia(remixOriginal, remixOriginal.durationSeconds ?? await readMediaFileLength(remixOriginal.url));
      if (originalPlace === 'motionClip') {
        const { maxSeconds } = motionClipSlot();
        if ((media.durationSeconds ?? 0) > maxSeconds) {
          setMessage(`The original is longer than the ${maxSeconds}s this model takes.`);
          return;
        }
        setMotionDraft((draft) => ({ ...draft, referenceVideo: media, duration: Math.ceil(media.durationSeconds ?? draft.duration) }));
        return;
      }
      appendReferenceClip(media);
    } finally {
      setIsUploading(false);
    }
  };

  const uploadReferenceAudio = async () => {
    setMessage(null);
    setPromptMessage(null);
    const selectedModel = catalog ? getCatalogModel(catalog, videoDraft.model) : null;
    const maxAudios = audioReferenceLimitOf(selectedModel, videoDraft, referenceRailShape(videoDraft, selectedModel));
    if (videoDraft.referenceAudios.length >= maxAudios) {
      setMessage(addLimitMessage('audio', maxAudios));
      return;
    }
    setIsUploading(true);
    try {
      const picked = await pickAudioDocument();
      if (!picked) return;
      // DocumentPicker gives no length, so the phone reads it while the track uploads: without one,
      // the draft's check could not hold a track under its slot's shortest (Seedance 2's 2 seconds),
      // and the start refused it at Generate. A length the phone cannot read is left to the start.
      const length = readMediaFileLength(picked.uri);
      const result = await uploadPicks('reference-audio', [{
        uri: picked.uri,
        fileName: picked.name,
        mimeType: picked.mimeType,
        kind: 'audio',
        sizeBytes: picked.size ?? null,
      }]);
      const uploaded = result.successes[0]?.result;
      if (!uploaded) {
        setMessage(uploadFailureMessage(result.failures, 0));
        return;
      }
      // Named after its file, as a picture is, or by its place where the file's name says nothing
      // ("Track 2"), so the line that holds a run for a short track says which one: its tile shows the
      // name, and the prompt mentions it by the @handle made from it on a model that takes tracks by one.
      // Normalized against the newest catalog, as a clip is: it lands after its upload and its read.
      const media = createMediaDraftFromUpload({ ...uploaded, durationSeconds: (await length) ?? uploaded.durationSeconds ?? null });
      const source = latestCatalog.current;
      setVideoDraft((draft) => {
        const track = nameSaysNothing(media.displayName)
          ? { ...media, displayName: placeName('Track', draft.referenceAudios.length + 1, nameableVideoMedia(draft)) }
          : media;
        const named = tracksTakeHandles(source ? getCatalogModel(source, draft.model) : null) ? withCreatorMediaHandle(draft, track) : track;
        return normalizeCatalogDraft({ ...draft, referenceAudios: [...draft.referenceAudios, named] }, source);
      });
      revealInRail(media.id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  // A named subject: several pictures of one person or thing, picked together, which
  // the provider fuses into one identity the prompt mentions as @name. Offered where
  // the model's catalog descriptor publishes a subjects slot, as the web creator's
  // editor is, so the two cannot disagree about which models take them.
  const uploadSubject = async () => {
    setMessage(null);
    setPromptMessage(null);
    const selectedModel = catalog ? getCatalogModel(catalog, videoDraft.model) : null;
    const slot = catalogSubjectSlot(selectedModel);
    if (!slot) {
      setMessage('This model does not take named subjects.');
      return;
    }
    const maxNamed = subjectsPerRun(slot);
    if (videoSubjects(videoDraft).length >= maxNamed) {
      setMessage(`This model takes up to ${maxNamed} named subject${maxNamed === 1 ? '' : 's'} per run.`);
      return;
    }
    setIsUploading(true);
    try {
      const picked = await pickMediaList('image', { allowsMultipleSelection: true });
      if (picked.length === 0) return;
      if (picked.length < SUBJECT_IMAGES_PER_NAME.min) {
        setMessage(`Pick ${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max} pictures of the same person or thing.`);
        return;
      }
      const result = await uploadPicks('subject', picked.slice(0, SUBJECT_IMAGES_PER_NAME.max).map((asset) => ({
        uri: asset.uri,
        fileName: asset.fileName,
        mimeType: asset.mimeType,
        kind: 'image' as const,
        sizeBytes: asset.fileSize ?? null,
      })));
      const uploaded = result.successes.map(({ result: media }) => createMediaDraftFromUpload(media));
      const failure = uploadFailureMessage(result.failures, uploaded.length);
      // The pictures that arrived still make the subject when there are enough of them.
      if (uploaded.length < SUBJECT_IMAGES_PER_NAME.min) {
        setMessage(`${failure ?? ''} A subject is made of ${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max} pictures of the same person or thing.`.trim());
        return;
      }
      setMessage(failure ?? (picked.length > SUBJECT_IMAGES_PER_NAME.max
        ? `Kept the first ${SUBJECT_IMAGES_PER_NAME.max} pictures: a subject is made of ${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max}.`
        : null));
      setVideoDraft((draft) => {
        const subjects = videoSubjects(draft);
        const name = placeName('Subject', subjects.length + 1, nameableVideoMedia(draft));
        const subject = createSubjectDraft(uploaded, name, videoDraftHandles(draft));
        return normalizeCatalogDraft({ ...draft, subjects: [...subjects, subject] });
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  /** Why a remix's empty slot cannot take the remixer's own on this model, said as its kind's add control says it; null when it can. */
  const inputSlotRefusal = (tool: CreatorToolId, slot: RemixInputSlot): string | null => {
    if (tool === 'image') {
      const limit = imageReferenceLimit('image');
      return imageDraft.references.length >= limit ? addLimitMessage('image', limit) : null;
    }
    if (tool !== 'video') return null;
    const model = catalog ? getCatalogModel(catalog, videoDraft.model) : null;
    if (slot.role === 'reference_image') {
      const limit = imageReferenceLimit('video');
      return videoDraft.references.length >= limit ? addLimitMessage('image', limit) : null;
    }
    if (slot.role === 'reference_video') {
      const limit = referenceVideoLimit();
      return videoDraft.referenceVideos.length >= limit ? addLimitMessage('video', limit) : null;
    }
    if (slot.role === 'reference_audio') {
      const limit = audioReferenceLimitOf(model, videoDraft, referenceRailShape(videoDraft, model));
      return videoDraft.referenceAudios.length >= limit ? addLimitMessage('audio', limit) : null;
    }
    if (slot.role === 'subject') {
      const subjectSlot = catalogSubjectSlot(model);
      if (!subjectSlot) return 'This model does not take named subjects.';
      const maxNamed = subjectsPerRun(subjectSlot);
      return videoSubjects(videoDraft).length >= maxNamed ? `This model takes up to ${maxNamed} named subject${maxNamed === 1 ? '' : 's'} per run.` : null;
    }
    return null;
  };

  /**
   * What a slot's box picks: one picture, clip or track, as that kind's own add control picks it, or a
   * subject's pictures. `refusal` says why a pick cannot go; `note`, what was left of one.
   */
  const pickForInputSlot = async (slot: RemixInputSlot): Promise<{ picks: PickedUpload[]; refusal?: string; note?: string }> => {
    if (slot.role === 'subject') {
      const picked = await pickMediaList('image', { allowsMultipleSelection: true });
      if (picked.length === 0) return { picks: [] };
      if (picked.length < SUBJECT_IMAGES_PER_NAME.min) {
        return { picks: [], refusal: `Pick ${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max} pictures of the same person or thing.` };
      }
      return {
        picks: picked.slice(0, SUBJECT_IMAGES_PER_NAME.max).map((asset) => ({
          uri: asset.uri,
          fileName: asset.fileName,
          mimeType: asset.mimeType,
          kind: 'image' as const,
          sizeBytes: asset.fileSize ?? null,
        })),
        ...(picked.length > SUBJECT_IMAGES_PER_NAME.max
          ? { note: `Kept the first ${SUBJECT_IMAGES_PER_NAME.max} pictures: a subject is made of ${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max}.` }
          : {}),
      };
    }
    if (slot.kind === 'audio') {
      const picked = await pickAudioDocument();
      return { picks: picked ? [{ uri: picked.uri, fileName: picked.name, mimeType: picked.mimeType, kind: 'audio', sizeBytes: picked.size ?? null }] : [] };
    }
    const picked = await pickMedia(slot.kind);
    if (!picked) return { picks: [] };
    // A motion run's clip is refused at the pick, before its upload, as the clip's own box refuses it.
    const refusal = slot.role === 'motion_reference_video' ? motionClipRefusal(picked, motionClipSlot().maxSeconds) : null;
    if (refusal) return { picks: [], refusal };
    return {
      picks: [{
        uri: picked.uri,
        fileName: picked.fileName,
        mimeType: picked.mimeType,
        kind: slot.kind,
        durationSeconds: slot.kind === 'video' ? assetDurationSeconds(picked.duration) : null,
        sizeBytes: picked.fileSize ?? null,
      }],
    };
  };

  /**
   * Fills a remix's empty slot with the remixer's own (owner, 2026-11-03): its kind's picker, the
   * upload shown on the slot's own box, and the media put where the slot stands, named for it
   * (`fillRemixInputSlot`), so the prompt's mention of the slot finds it and the box leaves. It lands
   * on the draft as it is then, normalized against the newest catalog, as an upload from a rail does.
   */
  const fillInputSlot = async (tool: CreatorToolId, slot: RemixInputSlot) => {
    setMessage(null);
    setPromptMessage(null);
    const refusal = inputSlotRefusal(tool, slot);
    if (refusal) {
      setMessage(refusal);
      return;
    }
    setIsUploading(true);
    try {
      const { picks, refusal: pickRefusal, note } = await pickForInputSlot(slot);
      if (pickRefusal) {
        setMessage(pickRefusal);
        return;
      }
      if (picks.length === 0) return;
      // A track's length is read while it uploads, as a track added from the rail has it read.
      const trackLength = slot.kind === 'audio' ? readMediaFileLength(picks[0].uri) : null;
      const result = await uploadPicks(inputSlotUploadTarget(slot), picks);
      const readLength = trackLength ? await trackLength : null;
      const arrived = result.successes.map(({ result: media }) => createMediaDraftFromUpload(
        readLength !== null ? { ...media, durationSeconds: readLength } : media,
      ));
      const failure = uploadFailureMessage(result.failures, arrived.length);
      if (slot.role === 'subject' && arrived.length < SUBJECT_IMAGES_PER_NAME.min) {
        // The pictures that arrived still make the subject when there are enough of them.
        setMessage(`${failure ?? ''} A subject is made of ${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max} pictures of the same person or thing.`.trim());
        return;
      }
      setMessage(failure ?? note ?? null);
      if (arrived.length === 0) return;
      const source = latestCatalog.current;
      if (tool === 'image') {
        setImageDraft((draft) => normalizeCatalogDraft(fillRemixInputSlot(draft, slot.id, arrived), source));
      } else if (tool === 'video') {
        setVideoDraft((draft) => {
          const model = source ? getCatalogModel(source, draft.model) : null;
          return normalizeCatalogDraft(fillRemixInputSlot(draft, slot.id, arrived, {
            namesClips: clipsTakeHandles(model, draft),
            namesTracks: tracksTakeHandles(model),
          }), source);
        });
      } else {
        setMotionDraft((draft) => fillRemixInputSlot(draft, slot.id, arrived));
      }
      if (slot.role === 'reference_image' || slot.role === 'reference_video' || slot.role === 'reference_audio') revealInRail(arrived[0].id);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  // A refusal is said under the prompt (or the shot); a failed enhancement is refunded, and the
  // answer carries the balance after the refund.
  const showEnhancementFailure = (error: unknown) => {
    setPromptMessage(error instanceof Error ? error.message : 'Prompt enhancement failed.');
    setMessage(null);
    const details = error && typeof error === 'object' && 'details' in error ? (error as { details?: unknown }).details : null;
    const remainingCredits = details && typeof details === 'object' ? (details as { remainingCredits?: unknown }).remainingCredits : undefined;
    if (typeof remainingCredits === 'number' && Number.isFinite(remainingCredits)) updateCredits(remainingCredits);
    // A press given up on while the server may still be writing it is charged or refunded by the time
    // the error says, and a running answer lowered the balance shown: it is read again then (re-review
    // of PR 1133).
    const settlesBy = details && typeof details === 'object' ? (details as { settlesBy?: unknown }).settlesBy : undefined;
    if (typeof settlesBy === 'number' && Number.isFinite(settlesBy)) {
      setTimeout(() => { void refreshProfile().catch(() => undefined); }, Math.max(0, settlesBy - Date.now()));
    }
    haptic.error();
  };

  // A new press replaces the offer to its own words; one waiting with other words (another shot's) stays.
  const dropEnhanceOffer = (tool: CreatorToolId, shotId?: string) => {
    setEnhanceOffer((offer) => (offer && offer.tool === tool && offer.shotId === shotId ? null : offer));
  };

  const enhancePrompt = async () => {
    if (!currentDraft.prompt.trim()) {
      setPromptMessage('Add a prompt before enhancing.');
      setMessage(null);
      return;
    }
    // Only fires if the guest bootstrap failed outright (offline, or anonymous
    // sign-ins disabled on the project). Signing in is then the one way left to
    // get a backend identity, so the prompt is a fallback rather than a gate.
    if (!identityUserId) {
      openAuthForCurrentDraft();
      return;
    }
    // The enhancer is another company's model (named in lib/ai-data-consent.ts): the prompt leaves the phone.
    if (!(await ensureAiDataConsent())) return;
    setMessage(null);
    setPromptMessage(null);
    setEnhanceNotes(null);
    dropEnhanceOffer(currentDraft.tool);
    setIsEnhancing(true);
    try {
      const { tool, prompt: previousPrompt } = currentDraft;
      // The balance after the hold is shown while the prompt is written, up to three minutes.
      const result = await api.enhancePrompt(promptEnhancementRequest(currentDraft), { onBalance: updateCredits });
      // The box stays open while the enhancer works, for up to three minutes: the answer replaces
      // only the words it was asked about, and is offered beside any typed since.
      const promptNow = latestDrafts.current[tool].prompt;
      if (promptNow === previousPrompt) {
        updatePrompt(result.enhancedPrompt);
        setEnhanceUndo({ previous: previousPrompt, enhanced: result.enhancedPrompt });
        const warnings = enhancementNotes(result);
        if (warnings.length > 0) setEnhanceNotes({ tool, prompt: result.enhancedPrompt, warnings });
      } else {
        setEnhanceOffer({ tool, enhanced: result.enhancedPrompt, kept: promptNow, warnings: enhancementNotes(result) });
      }
      if (typeof result.remainingCredits === 'number') updateCredits(result.remainingCredits);
      haptic.success();
    } catch (error) {
      showEnhancementFailure(error);
    } finally {
      setIsEnhancing(false);
    }
  };

  /**
   * One shot's Enhance in a multi-shot run, as each shot has on the web: that shot's words go to
   * the enhancer, at the same price and with the same permission as the prompt's, and only that
   * shot changes.
   */
  const enhanceShotPrompt = async (shotId: string) => {
    if (currentDraft.tool !== 'video') return;
    const request = buildShotPromptEnhancementRequest(currentDraft, shotId, { level: enhanceLevel, writer: enhanceWriter, ...videoRunEnhancement(currentDraft) });
    if (!request?.prompt.trim()) return;
    if (!identityUserId) {
      openAuthForCurrentDraft();
      return;
    }
    // The enhancer is another company's model (named in lib/ai-data-consent.ts): the shot's words leave the phone.
    if (!(await ensureAiDataConsent())) return;
    setMessage(null);
    setPromptMessage(null);
    setEnhanceNotes(null);
    dropEnhanceOffer('video', shotId);
    setIsEnhancing(true);
    try {
      const result = await api.enhancePrompt(request, { onBalance: updateCredits });
      if (typeof result.remainingCredits === 'number') updateCredits(result.remainingCredits);
      // As for the prompt: the shot's words are replaced only if they are the ones sent. A shot
      // removed during the wait leaves the answer nowhere to go, and nothing says it went.
      const shotNow = latestDrafts.current.video.multiPrompts.find((shot) => shot.id === shotId);
      if (!shotNow) return;
      if (shotNow.prompt === request.prompt) {
        setVideoDraft((draft) => replaceShotPrompt(draft, shotId, result.enhancedPrompt));
        setEnhanceUndo({ previous: request.prompt, enhanced: result.enhancedPrompt, shotId });
        const warnings = enhancementNotes(result);
        if (warnings.length > 0) setEnhanceNotes({ tool: 'video', prompt: result.enhancedPrompt, warnings, shotId });
      } else {
        setEnhanceOffer({ tool: 'video', enhanced: result.enhancedPrompt, kept: shotNow.prompt, warnings: enhancementNotes(result), shotId });
      }
      haptic.success();
    } catch (error) {
      showEnhancementFailure(error);
    } finally {
      setIsEnhancing(false);
    }
  };

  /**
   * A video run's inputs as its model sends them, and the remix boxes its model leaves open, for its
   * Enhance request (`catalogVideoEnhancementOptions`); none before the model is in.
   */
  const videoRunEnhancement = (draft: VideoCreationDraft) => {
    const model = catalog ? getCatalogModel(catalog, draft.model) : null;
    return model ? catalogVideoEnhancementOptions(draft, model) : {};
  };

  /**
   * What the enhancer is asked. An image's request says what the web creator's does: the run's
   * settings, only the references the run sends, and append-only ("Polish") when the prompt names
   * one of them, so a sentence naming a reference is kept as written instead of rewritten. A
   * video's describes what its run sends too: its frames, pictures, clips and named references.
   */
  const promptEnhancementRequest = (draft: CreationDraft): PromptEnhancementRequest => {
    if (draft.tool === 'video') return buildPromptEnhancementRequest(draft, { level: enhanceLevel, writer: enhanceWriter, ...videoRunEnhancement(draft) });
    if (draft.tool !== 'image') return buildPromptEnhancementRequest(draft, { level: enhanceLevel, writer: enhanceWriter });
    const model = catalog ? getCatalogModel(catalog, draft.model) : null;
    const request = buildPromptEnhancementRequest({ ...draft, references: imageRunReferences(draft, model) }, { level: enhanceLevel, writer: enhanceWriter });
    const context = {
      ...request.context,
      modelId: draft.model,
      aspectRatio: draft.aspectRatio,
      resolution: draft.resolution,
      googleSearch: draft.googleSearch,
      ...(imagePromptNamesReference(draft, model) ? { elementEnhancementMode: 'append-only' as const } : {}),
    };
    return { ...request, context };
  };

  const handleUndoEnhance = () => {
    if (enhanceUndo?.shotId !== undefined) {
      const { shotId, previous, enhanced } = enhanceUndo;
      setVideoDraft((draft) => (
        draft.multiPrompts.some((shot) => shot.id === shotId && shot.prompt === enhanced)
          ? replaceShotPrompt(draft, shotId, previous)
          : draft
      ));
    } else if (enhanceUndo && enhanceUndo.enhanced === currentDraft.prompt) {
      updatePrompt(enhanceUndo.previous);
    }
    setEnhanceUndo(null);
  };

  // Undo then goes back to the words typed meanwhile, not to the ones sent.
  const handleUseEnhanceOffer = () => {
    if (!enhanceOffer) return;
    const { tool, enhanced, warnings, shotId } = enhanceOffer;
    if (shotId !== undefined) {
      const shot = currentDraft.tool === 'video' ? currentDraft.multiPrompts.find((candidate) => candidate.id === shotId) : undefined;
      if (!shot) return;
      setVideoDraft((draft) => replaceShotPrompt(draft, shotId, enhanced));
      setEnhanceUndo({ previous: shot.prompt, enhanced, shotId });
    } else {
      setEnhanceUndo({ previous: currentDraft.prompt, enhanced });
      updatePrompt(enhanced);
    }
    if (warnings.length > 0) setEnhanceNotes({ tool, prompt: enhanced, warnings, ...(shotId !== undefined ? { shotId } : {}) });
    setEnhanceOffer(null);
  };

  const pollGenerationForTool = (
    tool: CreatorToolId,
    predictionId: string,
    controller: AbortController,
  ) => pollGenerationStatus(
    () => tool === 'image'
      ? api.getImageGeneration(predictionId)
      : tool === 'video'
        ? api.getVideoGeneration(predictionId)
        : api.getMotionGeneration(predictionId),
    {
      onTick: setStatus,
      signal: controller.signal,
      waitUntilReady: waitUntilAppActive,
      // A completion push, or the app coming back to the front, reads the run
      // at once instead of at the end of a wait; waits reach 30 s only where
      // that push can come to this phone.
      wake: wakeOnGenerationSettledOrAppActive(subscribeToAppActive),
      maxDelayMs: generationPollCap(),
      isGuest,
    },
  );

  /**
   * The poll's longest wait, asked again before each wait (`generationPollMaxDelayMs`):
   * from this phone's push registration and the account's notification settings
   * as this launch has read them. Settings not read yet count as off; the first
   * wait of a run on a phone with a push registration reads them, once a poll
   * (the same read and key as Alerts'), so the waits after can know.
   */
  const generationPollCap = () => {
    let askedForPreferences = false;
    return () => {
      const userId = isGuest ? null : identityUserId;
      const devicePush = userId ? queryClient.getQueryData<{ status: string }>(devicePushQueryKey(userId)) : null;
      const preferencesKey = ['mobile-notification-preferences', userId] as const;
      const preferences = userId
        ? queryClient.getQueryData<{ preferences?: { pushEnabled?: boolean; generationEnabled?: boolean } }>(preferencesKey)?.preferences
        : null;
      if (userId && devicePush?.status === 'registered' && preferences === undefined && !askedForPreferences) {
        askedForPreferences = true;
        void queryClient.prefetchQuery({ queryKey: preferencesKey, queryFn: api.getMobileNotificationPreferences, staleTime: 60_000 });
      }
      return generationPollMaxDelayMs({ isGuest, devicePush, preferences });
    };
  };

  // Cleared only for the run it names: a start from another creator screen keeps its own.
  const forgetActiveRun = async (identity: string, predictionId: string) => {
    const record = await loadActiveGenerationRecord(identity).catch(() => null);
    if (record?.predictionId === predictionId) await clearActiveGenerationRecord(identity).catch(() => undefined);
  };

  const finishGenerationPolling = async (finalStatus: GenerationStatusResponse, tool: CreatorToolId, predictionId: string) => {
    setStatus(finalStatus);
    setPollingInterrupted(false);
    setLastPredictionId(null);
    // Over either way, so there is nothing left for a creator opened again to resume.
    if (identityUserId) void forgetActiveRun(identityUserId, predictionId);
    // The create control's ring reads the count every 30 s while a run works:
    // this run's end is known now.
    invalidateActiveGenerations(queryClient, identityUserId);
    if (finalStatus.status === 'failed') {
      const failure = finalStatus.error?.trim() || 'Generation failed. Your inputs are still here, so you can adjust them and retry.';
      setMessage(failure);
      setRunFailure(failure);
      // A failed run's settlement returns what its start held; the balance on screen predates it.
      void refreshProfile().catch(() => undefined);
      const cost = runCostRef.current;
      setRefundNotice(typeof cost === 'number' && cost > 0
        ? cost === 1 ? 'Your 1 credit was returned.' : `Your ${formatCreditCost(cost)} were returned.`
        : null);
      haptic.error();
      return;
    }

    setMessage(null);
    setRunFailure(null);
    haptic.success();
    // A guest's creation exists only on its identity: the ticket kept from now on carries it
    // onto the account at the next sign-in, even if this guest session ends first (02-7).
    // Nothing is minted when the guest already keeps one.
    if (isGuest) void ensureGuestMergeTicket().catch(() => undefined);
    // Profile → Creations read in the last minute would otherwise go on without the new creation.
    void invalidateProfileCreations(queryClient, identityUserId).catch(() => undefined);
    // A remix's session serves its own opening until a run in it succeeds. The ordinary drafts
    // stay saved, as on the web, so what is on screen is still what is stored.
    if (remixScope) void clearPersistedCreationDrafts(remixScope).catch(() => undefined);
    if (guided) void trackOnboardingEvent(api, 'first_generation_succeeded', { goal: tool, step: 'creator' });
  };

  const resumeGenerationPolling = async (run: { tool: CreatorToolId; predictionId: string } | null = (
    lastPredictionId && generationTool ? { tool: generationTool, predictionId: lastPredictionId } : null
  )) => {
    if (!run || isGenerating || activeGenerationRequestKeyRef.current) return;
    const requestKey = `poll:${run.tool}:${run.predictionId}`;
    activeGenerationRequestKeyRef.current = requestKey;
    generationPollControllerRef.current?.abort();
    const pollController = new AbortController();
    generationPollControllerRef.current = pollController;
    setWorkspaceVisible(true);
    setPollingInterrupted(false);
    setMessage(null);
    setRunFailure(null);
    setIsGenerating(true);
    try {
      const finalStatus = await pollGenerationForTool(run.tool, run.predictionId, pollController);
      await finishGenerationPolling(finalStatus, run.tool, run.predictionId);
    } catch (error) {
      if (pollController.signal.aborted) return;
      setPollingInterrupted(true);
      const stopped = error instanceof Error ? error.message : 'Could not refresh generation progress.';
      setMessage(stopped);
      setRunFailure(stopped);
    } finally {
      if (generationPollControllerRef.current === pollController) generationPollControllerRef.current = null;
      if (activeGenerationRequestKeyRef.current === requestKey) activeGenerationRequestKeyRef.current = null;
      setIsGenerating(false);
    }
  };

  const forgetPendingAttempt = async (identity: string) => {
    setPendingAttempt((current) => (current?.identityUserId === identity ? null : current));
    await clearPendingGenerationAttempt(identity).catch(() => undefined);
  };

  const sendGenerationAttempt = (attempt: PendingGenerationAttempt): Promise<GenerationStartResponse> => {
    // Only POST /api/generations starts a run: the per-kind routes answer a start 410
    // (product decision 21), so an attempt an older build saved under one is not sent.
    if (attempt.route !== 'unified' || !api.startGeneration) {
      return Promise.reject(new Error('This version of the app can’t check that generation. Start a new run instead.'));
    }
    // Parsed back from what was saved, so a check replays the exact request the
    // server hashed under this key.
    const body = JSON.parse(attempt.requestJson) as never;
    return attempt.aiMaker
      ? api.startGeneration(body, attempt.idempotencyKey, attempt.aiMaker)
      : api.startGeneration(body, attempt.idempotencyKey);
  };

  const runGenerationAttempt = async (
    attempt: PendingGenerationAttempt,
    { draft, request }: { draft: CreationDraft; request: CatalogGenerationRequest | null },
  ) => {
    activeGenerationRequestKeyRef.current = attempt.idempotencyKey;
    generationPollControllerRef.current?.abort();
    const pollController = new AbortController();
    generationPollControllerRef.current = pollController;
    setIsGenerating(true);
    let startedPredictionId: string | null = null;
    let attemptSaved = false;
    try {
      // Saved before the request leaves the phone, so a response lost to a
      // dropped connection or a restart can still be checked under this key.
      setPendingAttempt(attempt);
      await savePendingGenerationAttempt(attempt);
      attemptSaved = true;
      const started = await sendGenerationAttempt(attempt);
      startedPredictionId = started.predictionId;
      // The server took a run from this build at the price it showed, so the refusal it last gave
      // is no word on this build now: the run it refused goes as any other. The web creators forget
      // a refusal on a start of the refused run itself; here any start the server takes forgets it,
      // so a run refused before another started is not held once the server has come to agree with
      // this build. One it still refuses is refused once more, and held from then.
      setQuoteAsking((current) => (current.refused ? { ...current, refused: null } : current));
      void forgetPendingAttempt(attempt.identityUserId);
      runCostRef.current = typeof started.cost === 'number' ? started.cost : null;
      // Kept until the run ends, so a creator opened again watches this run rather than
      // offering Generate on the same draft, which would start and charge a second one.
      const attemptedAt = Date.parse(attempt.createdAt);
      void saveActiveGenerationRecord({
        version: 1,
        identityUserId: attempt.identityUserId,
        tool: attempt.tool,
        predictionId: started.predictionId,
        generationId: started.generationId ?? null,
        startedAt: Number.isFinite(attemptedAt) ? attemptedAt : Date.now(),
        estimatedTotalMs: null,
      }).catch(() => undefined);
      // One record per identity: this run's has taken the place of any other's.
      setOtherToolRun(null);
      // The tab bar's create ring counts the viewer's in-flight runs, and its
      // poll is off while that count is zero. Tell it a run exists now, or it
      // stays dark until the app next comes back to the foreground.
      invalidateActiveGenerations(queryClient, identityUserId);
      // And Profile's Rendering strip, which a read from the last minute would leave without this run.
      void invalidateProfileCreations(queryClient, identityUserId).catch(() => undefined);
      setLastPredictionId(started.predictionId);
      setLastGenerationId(started.generationId ?? null);
      if (typeof started.remainingCredits === 'number') updateCredits(started.remainingCredits);
      // A start the server queued says so in its answer. The wait says it from
      // there, not "Queued with the model" until the first status read comes back.
      if (started.queued === true) setStatus({ status: 'waiting', queued: true });
      const finalStatus = await pollGenerationForTool(attempt.tool, started.predictionId, pollController);
      await finishGenerationPolling(finalStatus, attempt.tool, started.predictionId);
    } catch (error) {
      if (pollController.signal.aborted) return;
      const details = error && typeof error === 'object' && 'details' in error
        ? (error as { details?: { code?: string } }).details
        : null;
      // Said on the page, and kept as the run's own words for the result pane beside it.
      const say = (words: string) => {
        setMessage(words);
        setRunFailure(words);
      };
      if (!attemptSaved) {
        // Keep the same attempt available for retry, but never send without
        // a durable key that survives a lost response and an app restart.
        say('Could not save your generation attempt. Free up device storage if needed, then check again. No request was sent.');
      } else if (startedPredictionId) {
        setPollingInterrupted(true);
        say(error instanceof Error ? error.message : 'Could not refresh generation progress.');
      } else if (isAmbiguousGenerationStartFailure(error)) {
        // The server may have started this run. The attempt stays, and checking
        // it replays this request under this key, which cannot start another.
        say(GENERATION_ATTEMPT_UNCONFIRMED_MESSAGE);
      } else {
        void forgetPendingAttempt(attempt.identityUserId);
        const refusal = generationStartRefusalCode(error) ?? details?.code ?? null;
        setStartRefusal(refusal);
        // The balance the form reads can be stale; the server has just said it is short.
        if (refusal === 'insufficient_credits') void refreshProfile().catch(() => undefined);
        // Priced again at once, so Try again states what the run now costs. The refused run is kept
        // with the asking, so a price that comes back unmoved for it says this app is out of date.
        if (refusal === 'cost_changed') {
          // The server prices runs otherwise than this app was told: no price it remembers stands.
          forgetQuotedCosts();
          const refused = request ? catalogRefusedRunPrice(request) : null;
          setQuoteAsking((current) => ({ attempt: current.attempt + 1, refused }));
        }
        // The server does not say which reference it could not use; storage says which are gone.
        if (refusal === 'invalid_input_media') void verifyStagedReferences([attempt.tool], { onlyExpired: false });
        if (details?.code === 'CATALOG_CHANGED' || details?.code === 'MODEL_UNAVAILABLE') {
          void refetchCatalog();
          say('The model catalog changed before generation started. Review the refreshed options and generate again.');
        } else if (details?.code === REFERENCE_DURATION_CHANGED_CODE) {
          // Nothing was charged. Taking the measured lengths refreshes the quote to
          // the price the server will charge, and the viewer confirms it.
          if (request) {
            replaceDraft(applyVerifiedInputDurations(draft, request, readVerifiedInputDurations(details)));
          }
          say('We measured your reference media, and it changes the cost. Check the new price, then generate again.');
        } else {
          say(error instanceof Error ? error.message : 'Generation failed.');
        }
      }
      haptic.error();
    } finally {
      if (generationPollControllerRef.current === pollController) {
        generationPollControllerRef.current = null;
      }
      activeGenerationRequestKeyRef.current = null;
      setIsGenerating(false);
    }
  };

  const generate = async ({ newRun = false }: { newRun?: boolean } = {}) => {
    if (activeGenerationRequestKeyRef.current) return;
    // A remix whose start is still out runs nothing from any button: the answer may yet close it.
    if (remixStartHeld) return;
    // Nor while the result pane's card is sending its post: the run under it stays until it is made.
    if (publishingPost) return;
    if (pollingInterrupted) {
      setWorkspaceVisible(true);
      return;
    }
    // A guest with credits generates with them (they are a server-side balance
    // on its identity). One with none is asked to sign up, which brings the
    // welcome credits, and comes back here (owner, 2026-11-08).
    if (!identityUserId || signUpNeededToCreate({ credits, hasUser: Boolean(user) })) {
      openAuthForCurrentDraft();
      return;
    }
    if (!currentCatalogModel || activeQuote.status !== 'ready') {
      setMessage(activeQuote.error ?? 'Wait for the current generation cost before continuing.');
      return;
    }
    // The start would refuse this run as it did; the blocker already says why.
    if (appOutOfDate) return;
    const nextValidation = validateCatalogCreationDraft(currentDraft, currentCatalogModel, { credits, quotedCost: activeQuote.cost });
    const nextErrors = unavailableReference
      ? [unavailableReference, ...nextValidation.errors]
      : nextValidation.errors;
    if (nextErrors.length > 0) {
      const promptError = promptValidationMessage(nextErrors[0]);
      if (promptError) {
        setPromptMessage(promptError);
        setMessage(null);
      } else {
        setMessage(nextErrors[0]);
        setPromptMessage(null);
      }
      return;
    }
    // Every run starts on POST /api/generations, which the app's catalog schema always has;
    // the per-kind routes answer a start 410 and are only polled.
    const route = 'unified' as const;
    // Kept so a refusal that measured the references can be matched back to the draft's media.
    // It carries the price on the button, which the server will not charge more than.
    // A remix names the post it was opened from beside its creation: an original shared by link
    // only starts, and lends its files, for the post id alone. The quote is not asked with it.
    const unifiedRequest = catalogStartRequest(
      {
        ...buildUnifiedCatalogGenerationRequest(currentDraft, currentCatalogModel, catalog?.revision ?? ''),
        ...remixSourcePostField(remixSource?.generationId, remixSource?.postId),
      },
      { key: quoteKey, status: activeQuote.status, cost: activeQuote.cost },
    );
    const requestJson = JSON.stringify(unifiedRequest);
    // An unchanged press after a lost response is the same attempt, under the same key.
    const reusedKey = newRun ? null : reusableAttemptKey(pendingAttempt, identityUserId, route, requestJson);
    if (pendingAttempt && !newRun && !reusedKey) {
      setPromptMessage(null);
      setMessage(GENERATION_ATTEMPT_CHOICE_MESSAGE);
      return;
    }
    // Last, so the question comes only for a run that is ready to go, and a
    // refusal leaves the draft exactly as it was. The company that makes the model is asked
    // about by name when the person's answer does not cover it.
    const aiMaker = aiMakerOfModel(currentCatalogModel);
    if (!(await ensureAiDataConsent(aiMaker))) return;
    setMessage(null);
    setRunFailure(null);
    setPromptMessage(null);
    setStatus(null);
    setLastGenerationId(null);
    setLastPredictionId(null);
    setPollingInterrupted(false);
    setStartRefusal(null);
    setRefundNotice(null);
    setGenerationTool(currentDraft.tool);
    // Stamped here rather than when the workspace becomes visible: minimizing
    // and coming back must not restart the clock the wait is reporting.
    setGenerationStartedAt(Date.now());
    setWorkspaceVisible(true);
    if (guided) void trackOnboardingEvent(api, 'first_generation_started', { goal: currentDraft.tool, step: 'creator' });
    await runGenerationAttempt({
      version: 1,
      identityUserId,
      tool: currentDraft.tool,
      route,
      idempotencyKey: reusedKey ?? createMobileGenerationIdempotencyKey(currentDraft.tool),
      requestJson,
      aiMaker,
      createdAt: reusedKey && pendingAttempt ? pendingAttempt.createdAt : new Date().toISOString(),
    }, { draft: currentDraft, request: unifiedRequest });
  };

  /** Replays the unconfirmed attempt as it was saved, whatever the draft says now. */
  const checkPendingAttempt = async () => {
    const attempt = pendingAttempt;
    if (!attempt || activeGenerationRequestKeyRef.current || attempt.identityUserId !== identityUserId) return;
    let request: CatalogGenerationRequest | null = null;
    if (attempt.route === 'unified') {
      try {
        request = JSON.parse(attempt.requestJson) as CatalogGenerationRequest;
      } catch {
        request = null;
      }
    }
    // The replay sends the saved request again, and permission may have been withdrawn since.
    const aiMaker = attempt.aiMaker ?? aiMakerOfModel(request ? { id: request.modelId } : null);
    if (!(await ensureAiDataConsent(aiMaker))) return;
    setMessage(null);
    setRunFailure(null);
    setPromptMessage(null);
    setStatus(null);
    setLastGenerationId(null);
    setLastPredictionId(null);
    setPollingInterrupted(false);
    setStartRefusal(null);
    setRefundNotice(null);
    setGenerationTool(attempt.tool);
    const attemptedAt = Date.parse(attempt.createdAt);
    setGenerationStartedAt(Number.isFinite(attemptedAt) ? attemptedAt : Date.now());
    setWorkspaceVisible(true);
    await runGenerationAttempt({ ...attempt, aiMaker }, { draft: latestDrafts.current[attempt.tool], request });
  };

  /** The explicit choice to run again while the last run may still exist. */
  const startNewRun = async () => {
    if (activeGenerationRequestKeyRef.current || !identityUserId) return;
    await forgetPendingAttempt(identityUserId);
    await generate({ newRun: true });
  };

  /** Watches a run this identity started from a creator screen that has since closed. */
  const openActiveRun = (record: ActiveGenerationRecord) => {
    setOtherToolRun(null);
    setActiveTool(record.tool);
    setGenerationTool(record.tool);
    setStatus(null);
    setMessage(null);
    setRunFailure(null);
    setStartRefusal(null);
    setRefundNotice(null);
    setLastPredictionId(record.predictionId);
    setLastGenerationId(record.generationId);
    setGenerationStartedAt(record.startedAt);
    runCostRef.current = null;
    void resumeGenerationPolling({ tool: record.tool, predictionId: record.predictionId });
  };
  // Once the drafts are back: a run still in flight for this tool is watched again, with its
  // progress on screen, and one for another tool is offered, before Generate can start a second.
  useEffect(() => {
    if (!draftsHydrated || !identityUserId || activeRunCheckedRef.current) return;
    let active = true;
    void loadActiveGenerationRecord(identityUserId).then((record) => {
      if (!active) return;
      activeRunCheckedRef.current = true;
      if (!record || activeGenerationRequestKeyRef.current) return;
      if (record.tool === activeTool) openActiveRun(record);
      else setOtherToolRun(record);
    }, () => {
      if (active) activeRunCheckedRef.current = true;
    });
    return () => {
      active = false;
    };
  }, [draftsHydrated, identityUserId]);

  // Offered where the model takes the original's kind there, or while the draft holds it; not while a
  // tile under its id holds a file the creator put in its place.
  const originalUsed = Boolean(remixOriginal && holdsRemixOriginal(currentDraft, remixOriginal));
  const originalReplaced = Boolean(remixOriginal && replacedRemixOriginal(currentDraft, remixOriginal));
  const offersOriginal = Boolean(originalPlace) && !originalReplaced
    && (originalUsed || (Boolean(catalog) && remixOriginalLimit(originalPlace!) > 0));
  const remixSourceRow = remixSource ? (
    <RemixSourceRow
      source={remixSource}
      sourcePost={remixSourcePost}
      // A remix opens on its original's own tool, so the route's tool says what the source is.
      sourceMedia={initialTool === 'video' || initialTool === 'motion' ? 'video' : 'image'}
      original={offersOriginal ? { using: originalUsed, busy: isUploading, onUse: () => void addRemixOriginalAsReference() } : null}
    />
  ) : null;
  // New models in the Create tab only (D9), from the catalog pages this screen has read. A first
  // creation, opened from onboarding, keeps to its example prompts: every model is new to its creator.
  const whatsNewStrip = insideTab && !guided ? (
    <WhatsNewModelsStrip models={catalogQuery.summaries} selectedModelId={rawDraft.model} pick={modelPick} onSelect={pickWhatsNewModel} />
  ) : null;

  const otherToolRunNotice = otherToolRun && !isGenerating ? (
    <View style={{ gap: 8 }}>
      <SlimCreatorBanner label="Run in progress" body={`A ${otherToolRun.tool} run is in progress.`} />
      <SecondaryButton label="Open" onPress={() => openActiveRun(otherToolRun)} />
    </View>
  ) : null;

  const pendingAttemptMedium = pendingAttempt?.tool === 'image'
    ? 'image'
    : pendingAttempt?.tool === 'video'
      ? 'video'
      : 'motion video';
  const pendingAttemptNotice = pendingAttempt && !isGenerating ? (
    <View style={{ gap: 8 }}>
      <SlimCreatorBanner
        label="Generation not confirmed"
        body={`Your last ${pendingAttemptMedium} may already be running. Checking it can’t start a second run.`}
      />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <SecondaryButton label="Check again" onPress={() => void checkPendingAttempt()} />
        <SecondaryButton
          label={withCreditCost('Start a new run', activeQuote.status === 'ready' ? activeQuote.cost : null)}
          onPress={() => void startNewRun()}
        />
      </View>
    </View>
  ) : null;

  // A reference whose link has stopped working, renewed from where it came from
  // (audit A6). Media from a remix source can only be signed again by reading
  // that source again, behind its own access gate; the creator's own upload is
  // signed again directly. The draft keeps the new link, so a resume does not
  // start from the dead one.
  const renewReferenceLink = async (media: MediaDraft): Promise<string> => {
    const sourceGenerationId = remixSource?.generationId?.trim();
    let url: string | null = null;
    if (sourceGenerationId) {
      try {
        url = remixSourceMediaUrl(await api.getRemixSourceBundle(sourceGenerationId, { postId: remixSource?.postId ?? null }), media);
      } catch (error) {
        if (!media.storagePath) throw error;
      }
    }
    if (!url && media.storagePath) {
      try {
        url = (await api.createMediaReadUrl({ storagePath: media.storagePath })).signedUrl;
      } catch (error) {
        // Gone from storage: the tile asks for the reference again rather than offering a retry.
        if (isMissingUploadError(error)) markReferenceUnavailable(media.storagePath);
        throw error;
      }
    }
    if (!url) throw new Error('This reference can’t be refreshed. Remove it and add it again.');
    const renewed = url;
    setImageDraft((draft) => replaceDraftMediaUrl(draft, media.id, renewed));
    setVideoDraft((draft) => replaceDraftMediaUrl(draft, media.id, renewed));
    setMotionDraft((draft) => replaceDraftMediaUrl(draft, media.id, renewed));
    return renewed;
  };
  const markReferenceUnavailable = (storagePath: string) => {
    setUnavailableReferencePaths((current) => (current.has(storagePath) ? current : new Set([...current, storagePath])));
  };
  /**
   * Signs the creator's own staged uploads again, marking any the server has swept: a staged
   * upload a run used is deleted 48 h after it was signed, and a draft keeps its path for ever.
   * On resume only uploads whose saved link has run out are asked about (a link lasts an hour,
   * so one still good has not been swept); after a refusal of the run's media, all of them.
   */
  const verifyStagedReferences = async (tools: readonly CreatorToolId[], { onlyExpired }: { onlyExpired: boolean }) => {
    const now = Date.now();
    const staged = tools
      .flatMap((tool) => heldDraftMedia(latestDrafts.current[tool]))
      .filter((media): media is MediaDraft & { storagePath: string } => Boolean(media.storagePath) && !media.sourceGenerationId)
      .filter((media) => {
        if (!onlyExpired) return true;
        const expiresAt = signedStorageUrlExpiresAt(media.url, env.supabaseUrl);
        return expiresAt !== null && expiresAt - 60_000 <= now;
      });
    for (const storagePath of new Set(staged.map((media) => media.storagePath))) {
      try {
        const { signedUrl } = await api.createMediaReadUrl({ storagePath });
        if (!signedUrl) continue;
        for (const media of staged.filter((item) => item.storagePath === storagePath)) {
          setImageDraft((draft) => replaceDraftMediaUrl(draft, media.id, signedUrl));
          setVideoDraft((draft) => replaceDraftMediaUrl(draft, media.id, signedUrl));
          setMotionDraft((draft) => replaceDraftMediaUrl(draft, media.id, signedUrl));
        }
      } catch (error) {
        if (isMissingUploadError(error)) markReferenceUnavailable(storagePath);
      }
    }
  };
  useEffect(() => {
    if (!draftsHydrated || stagedReferencesCheckedRef.current) return;
    stagedReferencesCheckedRef.current = true;
    void verifyStagedReferences(['image', 'video', 'motion'], { onlyExpired: true });
  }, [draftsHydrated]);
  const withReferenceLinkRenewal = (tree: ReactElement) => (
    <ReferenceLinkRenewal.Provider value={renewReferenceLink}>
      <UnavailableReferences.Provider value={unavailableReferencePaths}>
        <LocalReferencePreviews.Provider value={localPreviews}>{tree}</LocalReferencePreviews.Provider>
      </UnavailableReferences.Provider>
    </ReferenceLinkRenewal.Provider>
  );

  /** The failure view's first action for a refusal the server named (startRefusalActionLabel). */
  const runRefusalAction = () => {
    const refusal = startRefusal;
    const refusalMessage = message;
    setWorkspaceVisible(false);
    setStatus(null);
    setLastPredictionId(null);
    setPollingInterrupted(false);
    setGenerationTool(null);
    setStartRefusal(null);
    setRefundNotice(null);
    setRunFailure(null);
    if (refusal === 'insufficient_credits') {
      setMessage(null);
      router.push('/(tabs)/pricing' as never);
      return;
    }
    if (refusal === 'prompt_blocked') {
      setMessage(null);
      setPromptMessage(refusalMessage);
      setPromptFocusRequest((value) => value + 1);
      return;
    }
    // The reference, the price or the options to change are on the creator itself, where the
    // refusal stays said until the next press.
    setMessage(refusalMessage);
  };
  // An app out of date for this run has no new price to check: the refusal is answered with why.
  const refusalOutOfDate = appOutOfDate && startRefusal === 'cost_changed';
  const refusalActionLabel = refusalOutOfDate ? null : startRefusalActionLabel(startRefusal);
  const refusalAction = refusalActionLabel ? { label: refusalActionLabel, onPress: runRefusalAction } : null;
  const promptNotes = enhanceNotes && enhanceNotes.shotId === undefined && enhanceNotes.tool === activeTool && enhanceNotes.prompt === currentDraft.prompt
    ? enhanceNotes.warnings
    : [];
  // A shot's notes go to the shot editor, which shows them while that shot's enhanced words stand.
  const shotNotes = enhanceNotes?.shotId !== undefined && enhanceNotes.tool === activeTool
    ? { shotId: enhanceNotes.shotId, prompt: enhanceNotes.prompt, warnings: enhanceNotes.warnings }
    : null;
  // Undo stands while the enhanced words do: the prompt's, or the one shot's they were written for.
  const canUndoEnhance = enhanceUndo !== null && (enhanceUndo.shotId === undefined
    ? enhanceUndo.enhanced === currentDraft.prompt
    : currentDraft.tool === 'video'
      && currentDraft.multiPrompts.some((shot) => shot.id === enhanceUndo.shotId && shot.prompt === enhanceUndo.enhanced));
  // A late answer is offered on its own tool while the words it found stand: written on or over, they are no
  // longer what it was offered beside. The prompt's offer sits under the prompt; a shot's goes to the shot
  // editor, which shows it with that shot, as it does the shot's notes.
  const canUseEnhanceOffer = !isEnhancing && enhanceOffer !== null && enhanceOffer.shotId === undefined
    && enhanceOffer.tool === activeTool && enhanceOffer.kept === currentDraft.prompt
    // A multi-shot run hides the prompt, so the offer waits with it.
    && !(currentDraft.tool === 'video' && currentDraft.isMultiShot);
  const shotOfferId = !isEnhancing && enhanceOffer?.shotId !== undefined && enhanceOffer.tool === activeTool && currentDraft.tool === 'video'
    && currentDraft.multiPrompts.some((shot) => shot.id === enhanceOffer.shotId && shot.prompt === enhanceOffer.kept)
    ? enhanceOffer.shotId
    : null;
  // The parameter sheet is a Modal, which would stay over the pricing page.
  const openCreditsFromParameters = () => {
    setParametersVisible(false);
    router.push('/(tabs)/pricing' as never);
  };
  // Share goes through the composer, as the viewer's Share does for a creation never posted: there
  // is no public link until it is posted, and the composer opens the share sheet once it is.
  const openComposerForResult = (shareAfterPublish: boolean) => {
    if (!lastGenerationId) return;
    setWorkspaceVisible(false);
    router.push({
      pathname: '/post/new',
      params: shareAfterPublish ? { generationId: lastGenerationId, shareAfterPublish: '1' } : { generationId: lastGenerationId },
    } as never);
  };
  // The reel's report, from the result itself: the run is this identity's own,
  // so a guest's report is taken as an account's is.
  const reportResult = () => {
    if (!lastGenerationId) return;
    void reportGenerationOutput({ api, generationId: lastGenerationId, details: 'Reported from the mobile creator result.' });
  };

  // A Remix tap's creator is restoring from its first frame, but says so only once its saved
  // drafts are read: a session it resumes restores nothing, and the line would flash over it.
  const remixRestoreShown = isRestoringRemix && draftsHydrated;
  // Both layouts draw it. Under the sign-in line (another creator's source,
  // read as a guest, or no identity at all) a retry gets the same answer, so
  // the way on is signing in, which comes back to this remix.
  const remixRestoreBanner = remixRestoreWarning ? (
    <View style={{ gap: 8 }}>
      <SlimCreatorBanner label="Remix source" body={remixRestoreWarning} />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        {remixRestoreWarning === REMIX_RESTORE_SIGN_IN_MESSAGE ? (
          <SecondaryButton label="Sign in" onPress={openAuthForCurrentDraft} />
        ) : (
          <SecondaryButton label="Retry restore" onPress={() => { remixHydrationKeyRef.current = null; setRemixRetry((value) => value + 1); }} />
        )}
        <SecondaryButton label="Use available inputs" onPress={() => { remixResolvedRef.current = true; setRemixRestoreFailed(false); setRemixRestoreWarning(null); }} />
      </View>
    </View>
  ) : null;
  // A remix's empty boxes this model has a place for, which its composer draws: one without a place
  // waits in the draft, and a mention of it says so, until a switch back draws it as it was left.
  const remixSlotPlacement = currentModel ? catalogRemixSlotPlacement(rawDraft, currentModel) : null;
  const placedRemixSlots = placedRemixInputSlots(rawDraft, remixSlotPlacement?.roles ?? null, remixSlotPlacement ?? {});
  // The inputs the source's creator kept to themselves are no failed restore: a retry brings none of
  // them, so the line says only that their boxes wait for the remixer's own, while any stay empty and
  // until the remixer puts it away for the rest of the remix (2026-11-03): a box nobody mentions may
  // stay empty for good.
  const remixSlotsNotice = isRestoringRemix ? null : remixDraftSlotsNotice(rawDraft, remixSlotPlacement?.roles ?? null, remixSlotPlacement ?? {});
  const dismissRemixSlots = () => {
    if (activeTool === 'image') setImageDraft(dismissRemixSlotsNotice);
    else if (activeTool === 'video') setVideoDraft(dismissRemixSlotsNotice);
    else setMotionDraft(dismissRemixSlotsNotice);
  };
  const remixSlotsBanner = remixSlotsNotice
    ? <SlimCreatorBanner label={REMIX_INPUT_SLOTS_NOTICE_LABEL} body={remixSlotsNotice} onDismiss={dismissRemixSlots} />
    : null;

  /**
   * This tool's run as the Generate bar and the result pane read it (lib/generation-run-view.ts):
   * `toolStatus` and `toolOutput` are this tool's own, and `pageError` the words the full-screen
   * view over the page says the run went wrong in. On one pane every answer is what it was before
   * there were panes. Beside the page the pane draws a run only while there is one to show (on
   * its way, a check that stopped, a start not confirmed, an answer from the server, or the words
   * it ended in) and says what went wrong in the run's own words (`runFailure`).
   */
  const toolRunReading = (toolStatus: GenerationStatusResponse | null, toolOutput: string | null, pageError: string | null | undefined) => {
    const ownRun = generationTool === activeTool;
    const attemptUnconfirmed = Boolean(pendingAttempt) && !isGenerating && pendingAttempt?.tool === activeTool;
    const persistentAction = creatorBarAction({
      twoPanes: Boolean(layout.panes),
      hasOutput: Boolean(toolOutput),
      inFlight: isGenerating,
      hasRun: isGenerating || Boolean(toolStatus) || (pollingInterrupted && ownRun),
    });
    const paneHasRun = ownRun && (isGenerating || pollingInterrupted || attemptUnconfirmed || Boolean(toolStatus) || Boolean(runFailure));
    const paneError = refusalOutOfDate ? APP_OUT_OF_DATE_MESSAGE : toolStatus?.status === 'failed' ? toolStatus.error?.trim() || runFailure : runFailure;
    const paneView = layout.panes && paneHasRun ? generationRunView({
      hasOutput: Boolean(toolOutput),
      statusFailed: toolStatus?.status === 'failed',
      isGenerating,
      hasError: Boolean(paneError),
      pollingInterrupted,
      attemptUnconfirmed,
    }) : null;
    return {
      attemptUnconfirmed,
      persistentAction,
      paneHasRun,
      // The page's message as the bar says it: beside the pane, not the words the pane is saying.
      barMessage: creatorBarMessage({ message, paneView, runError: paneError }),
      error: layout.panes ? paneError : pageError,
    };
  };

  if (activeTool !== 'image') {
    const creatorModels = catalog ? getCatalogModels(catalog, activeTool) : [];
    const selectedCreatorModel = currentCatalogModel?.kind === activeTool
      ? currentCatalogModel
      : null;
    const activeGenerationStatus = generationTool === activeTool ? status : null;
    const activeOutputUrl = generationTool === activeTool ? outputUrl : null;
    const parameterSummary = creatorParameterSummary(activeTool === 'video' ? videoDraft : motionDraft, selectedCreatorModel, currentOpening);
    // The motion clip's own length, read once for the composer's line and the sheet's Source duration.
    const motionClipLength = activeTool === 'motion'
      ? motionClipLengthReading(
        motionDraft,
        catalogInputSlot(selectedCreatorModel, motionDraft, catalogMotionDraftSlotKeys(motionDraft, selectedCreatorModel).video),
        MOTION_CLIP_DEFAULT_MAX_SECONDS,
      )
      : null;
    const visibleValidationError = isRestoringRemix ? undefined : validation.errors.find((error) => (
      !isReferenceMentionActive || !error.startsWith('Unknown element mention:')
    ));
    // What stops a run, first things first, with `said` for the screen's message: the bar leaves
    // the run's own error to the result pane while the pane says it (creatorBarMessage).
    const blockerSaying = (said: string | null) => ((appOutOfDate ? APP_OUT_OF_DATE_MESSAGE : null)
      ?? promptMessage
      ?? said
      ?? (catalogUnavailable ? catalogQuery.error?.message : null)
      ?? (activeQuote.status === 'error' ? activeQuote.error : null)
      ?? (motionInputsMissing && !unavailableReference
        ? motionInputsHint(catalogMotionDraftSlotLabels(motionDraft, selectedCreatorModel), { image: !motionDraft.characterImage, video: !motionDraft.referenceVideo })
        : null)
      // Through the same mapper the Generate press uses: before this, the
      // blocker stated the condition ("Prompt is required.") and pressing
      // Generate restated it as an instruction ("Add a prompt before
      // generating."), so one requirement had two voices.
      ?? (visibleValidationError ? promptValidationMessage(visibleValidationError) ?? visibleValidationError : null)) ?? null;
    const blocker = blockerSaying(message);
    // The words the full-screen view over the page says the run went wrong in.
    const runError = refusalOutOfDate ? APP_OUT_OF_DATE_MESSAGE : activeGenerationStatus?.status === 'failed' ? activeGenerationStatus.error?.trim() || message : message;
    const run = toolRunReading(activeGenerationStatus, activeOutputUrl, runError);
    const persistentAction = run.persistentAction;
    const settingsSummary = `${selectedCreatorModel?.displayName ?? meta.title} · ${parameterSummary}`;
    if (generationTool === activeTool && generationStartedAt !== null && runLine?.startedAt !== generationStartedAt) {
      setRunLine({ startedAt: generationStartedAt, line: settingsSummary });
    }

    return withReferenceLinkRenewal(
      <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
        <KeyboardAvoidingArea iosScrollViewAdjustsInsets style={layout.panes ? { marginRight: layout.panes.resultWidth } : undefined}>
        <KeyboardInsetScrollView
          ref={scrollRef}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingTop: contentTopPadding,
            paddingLeft: (isCompact ? 16 : 20) + layout.inputsSides.left,
            paddingRight: (isCompact ? 16 : 20) + layout.inputsSides.right,
            paddingBottom: contentBottom,
            gap: 14,
          }}
        >
          <CompactCreatorHeader
            activeTool={activeTool}
            modelName={modelChipName}
            modelDisabled={!catalogQuery.current && !catalog}
            onChangeTool={changeTool}
            onOpenModels={() => setModelPickerVisible(true)}
            onClose={onClose ? () => void closeCreator() : undefined}
            closing={isClosing}
            remix={Boolean(remixSource)}
          />
          {whatsNewStrip}
          {remixSourceRow}

          {guided ? (
            <>
              <GuidedCreatorHint />
              <GuidedPromptChips tool={activeTool} prompt={currentDraft.prompt} onSelectPrompt={updatePrompt} />
            </>
          ) : null}

          {catalogNotice ? (
            <SlimCreatorBanner label="Model updated" body={catalogNotice} onDismiss={() => setCatalogNotice(null)} />
          ) : null}
          {remixRestoreShown ? (
            <SlimCreatorBanner
              label="Remix source"
              body="Restoring the original prompt, settings, and references…"
              loading
            />
          ) : null}
          {remixSlotsBanner}
          {remixRestoreBanner}
          {draftLoadError ? <View style={{ gap: 8 }}><SlimCreatorBanner label="Draft unavailable" body="Your saved draft could not be read. Retry to continue without overwriting it." /><SecondaryButton label="Retry loading draft" onPress={() => setDraftLoadAttempt((value) => value + 1)} /></View> : null}
          {draftSaveError ? <View style={{ gap: 8 }}><SlimCreatorBanner label="Draft not saved" body={draftSaveError} /><SecondaryButton label="Retry saving draft" onPress={() => { void saveLatestDraft().then(() => setDraftSaveError(null), () => undefined); }} /></View> : null}
          {referenceNotice ? (
            <SlimCreatorBanner label="Reference updated" body={referenceNotice} onDismiss={() => setReferenceNotice(null)} />
          ) : null}
          {pendingAttemptNotice}
          {otherToolRunNotice}

          {activeTool === 'video' ? (
            <VideoCreatorComposer
              draft={videoDraft}
              model={selectedCreatorModel}
              promptFocusRequest={promptFocusRequest}
              railRevealRequest={railRevealRequest}
              isEnhancing={isEnhancing}
              isUploading={isUploading}
              promptMessage={promptMessage}
              validationErrors={validation.errors}
              onPromptChange={updatePrompt}
              onEnhance={enhancePrompt}
              onEnhanceShot={(shotId) => void enhanceShotPrompt(shotId)}
              shotNotes={shotNotes}
              shotOfferId={shotOfferId}
              enhanceLevel={enhanceLevel}
              onEnhanceLevelChange={setEnhanceLevel}
              canUndoEnhance={canUndoEnhance}
              onUndoEnhance={handleUndoEnhance}
              canUseEnhanced={canUseEnhanceOffer}
              onUseEnhanced={handleUseEnhanceOffer}
              onChange={updateVideoDraft}
              onUploadImages={() => uploadImageReferences('video')}
              onUploadStart={() => uploadSingleImage('start')}
              onUploadEnd={() => uploadSingleImage('end')}
              onUploadVideo={() => uploadReferenceVideo('video')}
              onUploadAudio={uploadReferenceAudio}
              onAddSubject={() => void uploadSubject()}
              inputSlots={placedRemixSlots}
              onFillSlot={(slot) => void fillInputSlot('video', slot)}
              upload={upload}
              onCancelUpload={cancelUpload}
              promptNotes={promptNotes}
              onReplaceReference={(id) => {
                void replaceImageReference('video', id);
              }}
              replacingReferenceId={replacingReferenceId}
              preparingAssetId={preparingAssetId}
              onPrepareSeedanceAsset={(id) => void prepareSeedanceAsset(id)}
              onRefreshSeedanceAsset={(id) => void refreshSeedanceAsset(id)}
              onReferenceNotice={setReferenceNotice}
              onFocus={() => setIsPromptFocused(true)}
              onBlur={() => setIsPromptFocused(false)}
              onMentionStateChange={setIsReferenceMentionActive}
            />
          ) : (
            <MotionCreatorComposer
              draft={motionDraft}
              model={selectedCreatorModel}
              clipLength={motionClipLength}
              promptFocusRequest={promptFocusRequest}
              isEnhancing={isEnhancing}
              isUploading={isUploading}
              promptMessage={promptMessage}
              validationErrors={validation.errors}
              onPromptChange={updatePrompt}
              onEnhance={enhancePrompt}
              enhanceLevel={enhanceLevel}
              onEnhanceLevelChange={setEnhanceLevel}
              canUndoEnhance={canUndoEnhance}
              onUndoEnhance={handleUndoEnhance}
              canUseEnhanced={canUseEnhanceOffer}
              onUseEnhanced={handleUseEnhanceOffer}
              onChange={(draft) => replaceDraft(draft)}
              onUploadCharacter={() => uploadSingleImage('character')}
              onUploadMotion={() => uploadReferenceVideo('motion')}
              inputSlots={placedRemixSlots}
              onFillSlot={(slot) => void fillInputSlot('motion', slot)}
              upload={upload}
              onCancelUpload={cancelUpload}
              promptNotes={promptNotes}
              onFocus={() => setIsPromptFocused(true)}
              onBlur={() => setIsPromptFocused(false)}
            />
          )}
        </KeyboardInsetScrollView>
        </KeyboardAvoidingArea>

        <CreatorPersistentBar
          bottom={persistentBarBottom}
          sides={inputsSides}
          onHeightChange={growPersistentBarRoom}
          summary={parameterSummary}
          blocker={persistentAction === 'generate' ? blockerSaying(run.barMessage) : persistentAction === 'running' ? run.barMessage : null}
          quoteStatus={creatorQuoteStatus}
          awaitingInputs={motionInputsMissing}
          cost={activeQuote.cost}
          retryLabel={creatorRetryLabel}
          action={persistentAction}
          disabled={persistentAction === 'running' || (persistentAction === 'generate' && generateDisabled)}
          onOpenParameters={() => setParametersVisible(true)}
          onRetryQuote={retryCreatorQuote}
          onAction={() => {
            if (persistentAction === 'generate') void generate();
            else setWorkspaceVisible(true);
          }}
        />

        <SearchableModelPickerSheet
          visible={modelPickerVisible}
          pricing={modelListPricing}
          loading={catalogQuery.isLoadingModels}
          pendingId={modelPick && !modelPick.error ? modelPick.modelId : null}
          error={modelPick?.error ?? catalogQuery.error?.message}
          onRetry={modelPick?.error ? () => void pickModel(activeTool, modelPick.modelId) : refetchCatalog}
          items={catalogQuery.summaries.filter(model => model.kind === activeTool)}
          value={currentDraft.model}
          onClose={closeModelPicker}
          onChange={(modelId) => void pickModel(activeTool, modelId)}
        />

        <CreatorParameterSheet
          visible={parametersVisible}
          bottomInset={bottomInset}
          catalog={catalog}
          model={selectedCreatorModel}
          draft={currentDraft}
          hiddenControlKeys={activeTool === 'video' ? videoSettingsHiddenControlKeys(videoDraft) : ['duration']}
          sourceLength={motionClipLength?.reading ?? null}
          quoteStatus={creatorQuoteStatus}
          awaitingInputs={motionInputsMissing}
          cost={activeQuote.cost}
          availableCredits={credits}
          blocker={blocker}
          retryLabel={creatorRetryLabel}
          onClose={() => setParametersVisible(false)}
          onRetryQuote={retryCreatorQuote}
          onGetCredits={openCreditsFromParameters}
          onChange={replaceDraft}
          onGenerate={() => {
            setParametersVisible(false);
            void generate();
          }}
          generateDisabled={generateDisabled}
        />

        <GenerationWorkspace
          visible={workspaceVisible && generationTool === activeTool}
          pane={resultPane}
          hasRun={run.paneHasRun}
          tool={activeTool}
          status={activeGenerationStatus}
          isGenerating={isGenerating && generationTool === activeTool}
          outputUrl={activeOutputUrl}
          outputUrls={generationTool === activeTool ? outputUrls : []}
          generationId={generationTool === activeTool ? lastGenerationId : null}
          settingsSummary={layout.panes && run.paneHasRun && runLine?.startedAt === generationStartedAt ? runLine.line : settingsSummary}
          startedAt={generationStartedAt}
          retryCost={activeQuote.status === 'ready' ? activeQuote.cost : null}
          retryHeld={appOutOfDate}
          refusalAction={refusalAction}
          notice={refusalOutOfDate ? APP_OUT_OF_DATE_DRAFT_NOTE : refundNotice}
          error={run.error}
          pollingInterrupted={pollingInterrupted && generationTool === activeTool}
          onResumePolling={() => void resumeGenerationPolling()}
          attemptUnconfirmed={run.attemptUnconfirmed}
          onCheckAttempt={() => void checkPendingAttempt()}
          onStartNewRun={() => void startNewRun()}
          onMinimize={() => setWorkspaceVisible(false)}
          onOpenAlerts={() => {
            setWorkspaceVisible(false);
            router.push('/(tabs)/studio');
          }}
          onRetry={() => void generate()}
          onBack={() => {
            setWorkspaceVisible(false);
            setStatus(null);
            setLastPredictionId(null);
            setPollingInterrupted(false);
            setGenerationTool(null);
            setMessage(null);
            setRunFailure(null);
            setStartRefusal(null);
            setRefundNotice(null);
          }}
          onPost={() => openComposerForResult(false)}
          onShare={() => openComposerForResult(true)}
          onReport={reportResult}
          onPublishingChange={setPublishingPost}
          onCreateAnother={() => {
            setWorkspaceVisible(false);
            setStatus(null);
            setLastGenerationId(null);
            setLastPredictionId(null);
            setPollingInterrupted(false);
            setGenerationTool(null);
            setMessage(null);
            setRunFailure(null);
            setPromptMessage(null);
            setStartRefusal(null);
            setRefundNotice(null);
          }}
        />
      </View>
    );
  }

  if (activeTool === 'image') {
    const imageModels = catalog ? getCatalogModels(catalog, 'image') : [];
    const selectedImageModel = currentCatalogModel?.kind === 'image' ? currentCatalogModel : null;
    const activeGenerationStatus = generationTool === 'image' ? status : null;
    const activeOutputUrl = generationTool === 'image' ? outputUrl : null;
    const imageRecord = imageDraft as unknown as Record<string, unknown>;
    const parameterSummary = [imageRecord.resolution, imageRecord.aspectRatio, imageRecord.outputFormat]
      .filter((value) => typeof value === 'string' && value.length > 0)
      .map((value) => String(value).toUpperCase())
      .join(' · ');
    const visibleValidationError = isRestoringRemix ? undefined : validation.errors.find((error) => (
      !isReferenceMentionActive || !error.startsWith('Unknown element mention:')
    ));
    // What stops a run, first things first, with `said` for the screen's message: the bar leaves
    // the run's own error to the result pane while the pane says it (creatorBarMessage).
    const blockerSaying = (said: string | null) => ((appOutOfDate ? APP_OUT_OF_DATE_MESSAGE : null)
      ?? promptMessage
      ?? said
      ?? (catalogUnavailable ? catalogQuery.error?.message : null)
      ?? (activeQuote.status === 'error' ? activeQuote.error : null)
      // Through the same mapper the Generate press uses: before this, the
      // blocker stated the condition ("Prompt is required.") and pressing
      // Generate restated it as an instruction ("Add a prompt before
      // generating."), so one requirement had two voices.
      ?? (visibleValidationError ? promptValidationMessage(visibleValidationError) ?? visibleValidationError : null)) ?? null;
    const blocker = blockerSaying(message);
    // The words the full-screen view over the page says the run went wrong in.
    const runError = refusalOutOfDate ? APP_OUT_OF_DATE_MESSAGE : status?.status === 'failed' ? status.error?.trim() || message : message;
    const run = toolRunReading(activeGenerationStatus, activeOutputUrl, runError);
    const persistentAction = run.persistentAction;
    const settingsSummary = `${selectedImageModel?.displayName ?? 'Image'} · ${parameterSummary || 'Default settings'}`;
    if (generationTool === 'image' && generationStartedAt !== null && runLine?.startedAt !== generationStartedAt) {
      setRunLine({ startedAt: generationStartedAt, line: settingsSummary });
    }
    const maxImageReferences = imageReferenceLimitOf(selectedImageModel, imageDraft);

    return withReferenceLinkRenewal(
      <View style={{ flex: 1, backgroundColor: theme.colors.background }}>
        <KeyboardAvoidingArea iosScrollViewAdjustsInsets style={layout.panes ? { marginRight: layout.panes.resultWidth } : undefined}>
        <KeyboardInsetScrollView
          ref={scrollRef}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          style={{ flex: 1 }}
          contentContainerStyle={{
            paddingTop: contentTopPadding,
            paddingLeft: (isCompact ? 16 : 20) + layout.inputsSides.left,
            paddingRight: (isCompact ? 16 : 20) + layout.inputsSides.right,
            paddingBottom: contentBottom,
            gap: 14,
          }}
        >
          <CompactCreatorHeader
            activeTool={activeTool}
            modelName={modelChipName}
            modelDisabled={!catalogQuery.current && !catalog}
            onChangeTool={changeTool}
            onOpenModels={() => setModelPickerVisible(true)}
            onClose={onClose ? () => void closeCreator() : undefined}
            closing={isClosing}
            remix={Boolean(remixSource)}
          />
          {whatsNewStrip}
          {remixSourceRow}

          {guided ? (
            <>
              <GuidedCreatorHint />
              <GuidedPromptChips tool="image" prompt={imageDraft.prompt} onSelectPrompt={updatePrompt} />
            </>
          ) : null}

          {catalogNotice ? (
            <SlimCreatorBanner label="Model updated" body={catalogNotice} onDismiss={() => setCatalogNotice(null)} />
          ) : null}
          {remixRestoreShown ? (
            <SlimCreatorBanner
              label="Remix source"
              body="Restoring the original prompt, settings, and references…"
              loading
            />
          ) : null}
          {remixSlotsBanner}
          {remixRestoreBanner}
          {draftLoadError ? <View style={{ gap: 8 }}><SlimCreatorBanner label="Draft unavailable" body="Your saved draft could not be read. Retry to continue without overwriting it." /><SecondaryButton label="Retry loading draft" onPress={() => setDraftLoadAttempt((value) => value + 1)} /></View> : null}
          {draftSaveError ? <View style={{ gap: 8 }}><SlimCreatorBanner label="Draft not saved" body={draftSaveError} /><SecondaryButton label="Retry saving draft" onPress={() => { void saveLatestDraft().then(() => setDraftSaveError(null), () => undefined); }} /></View> : null}
          {referenceNotice ? (
            <SlimCreatorBanner label="Reference updated" body={referenceNotice} onDismiss={() => setReferenceNotice(null)} />
          ) : null}
          {pendingAttemptNotice}
          {otherToolRunNotice}

          <ImagePromptComposer
            draft={imageDraft}
            maxReferences={selectedImageModel ? maxImageReferences : null}
            // Until the model's descriptor is in, nothing is known to be left out.
            referencesSent={selectedImageModel ? maxImageReferences : imageDraft.references.length}
            promptOnlyModelName={selectedImageModel && maxImageReferences === 0 ? selectedImageModel.displayName : null}
            mentionHandles={selectedImageModel ? catalogDraftRunHandles(imageDraft, selectedImageModel) : null}
            referenceLimitMessage={validation.errors.find(isReferenceLimitError) ?? null}
            promptMeter={catalogPromptMeters(imageDraft, selectedImageModel).prompt}
            promptFocusRequest={promptFocusRequest}
            railRevealRequest={railRevealRequest}
            isEnhancing={isEnhancing}
            enhanceVerb={imagePromptNamesReference(imageDraft, selectedImageModel) ? 'Polish' : 'Enhance'}
            promptNotes={promptNotes}
            isUploading={isUploading}
            uploadProgress={upload?.target === 'image-references' ? upload : null}
            inputSlots={placedRemixSlots}
            onFillSlot={(slot) => void fillInputSlot('image', slot)}
            slotUpload={upload}
            promptMessage={promptMessage}
            onPromptChange={updatePrompt}
            onEnhance={enhancePrompt}
            enhanceLevel={enhanceLevel}
            onEnhanceLevelChange={setEnhanceLevel}
            canUndoEnhance={canUndoEnhance}
            onUndoEnhance={handleUndoEnhance}
            canUseEnhanced={canUseEnhanceOffer}
            onUseEnhanced={handleUseEnhanceOffer}
            onUploadReferences={() => uploadImageReferences('image')}
            onRenameReference={(id, displayName) => setImageDraft((draft) => {
              const currentReference = draft.references.find((media) => media.id === id);
              if (!currentReference) return draft;
              const renamed = renameMediaDraft(currentReference, displayName);
              // Two references renamed alike would otherwise answer to one @mention.
              const renamedReference = renamed.handle && renamed.displayName
                ? withUniqueReferenceHandle(renamed, draft.references.filter((media) => media.id !== id))
                : renamed;
              const nextPrompt = currentReference.handle && currentReference.handle !== renamedReference.handle && promptContainsHandle(draft.prompt, currentReference.handle)
                ? replacePromptHandle(draft.prompt, currentReference.handle, renamedReference.handle ?? '')
                : draft.prompt;
              return {
                ...draft,
                prompt: nextPrompt,
                references: draft.references.map((media) => (media.id === id ? renamedReference : media)),
              };
            })}
            onReplaceReference={(id) => {
              void replaceImageReference('image', id);
            }}
            replacingReferenceId={replacingReferenceId}
            onRemoveReference={(id) => {
              const removedReference = imageDraft.references.find((media) => media.id === id);
              const handleWasUsed = promptContainsHandle(imageDraft.prompt, removedReference?.handle);
              if (removedReference) {
                setReferenceNotice(handleWasUsed && removedReference.handle
                  ? `${removedReference.displayName} and ${removedReference.handle} were removed from this draft.`
                  : `${removedReference.displayName} was removed from this draft.`);
              }
              setImageDraft((draft) => ({
                ...draft,
                prompt: handleWasUsed && removedReference?.handle
                  ? replacePromptHandle(draft.prompt, removedReference.handle)
                  : draft.prompt,
                references: draft.references.filter((media) => media.id !== id),
              }));
            }}
            onFocus={() => setIsPromptFocused(true)}
            onBlur={() => setIsPromptFocused(false)}
            onMentionStateChange={setIsReferenceMentionActive}
          />
        </KeyboardInsetScrollView>
        </KeyboardAvoidingArea>

        <CreatorPersistentBar
          bottom={persistentBarBottom}
          sides={inputsSides}
          onHeightChange={growPersistentBarRoom}
          summary={parameterSummary || 'Settings'}
          blocker={persistentAction === 'generate' ? blockerSaying(run.barMessage) : persistentAction === 'running' ? run.barMessage : null}
          quoteStatus={creatorQuoteStatus}
          cost={activeQuote.cost}
          retryLabel={creatorRetryLabel}
          action={persistentAction}
          disabled={persistentAction === 'running' || (persistentAction === 'generate' && generateDisabled)}
          onOpenParameters={() => setParametersVisible(true)}
          onRetryQuote={retryCreatorQuote}
          onAction={() => {
            if (persistentAction === 'generate') void generate();
            else setWorkspaceVisible(true);
          }}
        />

        <SearchableModelPickerSheet
          visible={modelPickerVisible}
          pricing={modelListPricing}
          loading={catalogQuery.isLoadingModels}
          pendingId={modelPick && !modelPick.error ? modelPick.modelId : null}
          error={modelPick?.error ?? catalogQuery.error?.message}
          onRetry={modelPick?.error ? () => void pickModel('image', modelPick.modelId) : refetchCatalog}
          items={catalogQuery.summaries.filter(model => model.kind === 'image')}
          value={imageDraft.model}
          onClose={closeModelPicker}
          onChange={(modelId) => void pickModel('image', modelId)}
        />

        <CreatorParameterSheet
          visible={parametersVisible}
          bottomInset={bottomInset}
          catalog={catalog}
          model={selectedImageModel}
          draft={imageDraft}
          quoteStatus={creatorQuoteStatus}
          cost={activeQuote.cost}
          availableCredits={credits}
          blocker={blocker}
          retryLabel={creatorRetryLabel}
          onClose={() => setParametersVisible(false)}
          onRetryQuote={retryCreatorQuote}
          onGetCredits={openCreditsFromParameters}
          onChange={replaceDraft}
          onGenerate={() => {
            setParametersVisible(false);
            void generate();
          }}
          generateDisabled={generateDisabled}
        />

        <GenerationWorkspace
          visible={workspaceVisible && generationTool === 'image'}
          pane={resultPane}
          hasRun={run.paneHasRun}
          tool="image"
          status={activeGenerationStatus}
          isGenerating={isGenerating && generationTool === 'image'}
          outputUrl={activeOutputUrl}
          outputUrls={generationTool === 'image' ? outputUrls : []}
          generationId={generationTool === 'image' ? lastGenerationId : null}
          settingsSummary={layout.panes && run.paneHasRun && runLine?.startedAt === generationStartedAt ? runLine.line : settingsSummary}
          startedAt={generationStartedAt}
          retryCost={activeQuote.status === 'ready' ? activeQuote.cost : null}
          retryHeld={appOutOfDate}
          refusalAction={refusalAction}
          notice={refusalOutOfDate ? APP_OUT_OF_DATE_DRAFT_NOTE : refundNotice}
          error={run.error}
          pollingInterrupted={pollingInterrupted && generationTool === 'image'}
          onResumePolling={() => void resumeGenerationPolling()}
          attemptUnconfirmed={run.attemptUnconfirmed}
          onCheckAttempt={() => void checkPendingAttempt()}
          onStartNewRun={() => void startNewRun()}
          onMinimize={() => setWorkspaceVisible(false)}
          onOpenAlerts={() => {
            setWorkspaceVisible(false);
            router.push('/(tabs)/studio');
          }}
          onRetry={() => void generate()}
          onBack={() => {
            setWorkspaceVisible(false);
            setStatus(null);
            setLastPredictionId(null);
            setPollingInterrupted(false);
            setGenerationTool(null);
            setMessage(null);
            setRunFailure(null);
            setStartRefusal(null);
            setRefundNotice(null);
          }}
          onPost={() => openComposerForResult(false)}
          onShare={() => openComposerForResult(true)}
          onReport={reportResult}
          onPublishingChange={setPublishingPost}
          onCreateAnother={() => {
            setWorkspaceVisible(false);
            setStatus(null);
            setLastGenerationId(null);
            setLastPredictionId(null);
            setPollingInterrupted(false);
            setGenerationTool(null);
            setMessage(null);
            setRunFailure(null);
            setPromptMessage(null);
            setStartRefusal(null);
            setRefundNotice(null);
          }}
        />
      </View>
    );
  }
}

function CompactCreatorHeader({
  activeTool,
  modelName,
  modelDisabled,
  onChangeTool,
  onOpenModels,
  onClose,
  closing = false,
  remix = false,
}: {
  activeTool: CreatorToolId;
  modelName: string;
  modelDisabled: boolean;
  onChangeTool: (tool: CreatorToolId) => void;
  onOpenModels: () => void;
  onClose?: () => void;
  closing?: boolean;
  remix?: boolean;
}) {
  const theme = useAppTheme();
  const modelAccent = accentColor(TOOL_META[activeTool].accent, theme.colors);
  return (
    <View style={{ gap: 14 }}>
      <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <View style={{ minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {onClose ? (
            <IconButton
              icon={CloseGlyph}
              label={remix ? 'Close remix' : 'Close creator'}
              accessibilityHint={remix ? 'Saves your changes and returns to the source post.' : 'Saves your changes and returns to the previous screen.'}
              disabled={closing}
              busy={closing}
              onPress={onClose}
            />
          ) : null}
          <AppText variant="pageTitle">{remix ? 'Remix' : 'Create'}</AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Selected model ${modelName}. Change model`}
          accessibilityState={{ disabled: modelDisabled }}
          disabled={modelDisabled}
          onPress={onOpenModels}
          style={({ pressed }) => ({
            minHeight: 48,
            maxWidth: onClose ? '48%' : '64%',
            borderRadius: appTheme.radii.pill,
            borderWidth: 1,
            borderColor: `${modelAccent}57`,
            backgroundColor: `${modelAccent}18`,
            paddingHorizontal: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 7,
            opacity: modelDisabled ? 0.5 : pressed ? appTheme.opacity.pressed : 1,
          })}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.text, fontSize: 13, fontWeight: '800' }}>
            {modelName}
          </Text>
          <ChevronDown size={15} color={modelAccent} />
        </Pressable>
      </View>
      <ToolSwitcher value={activeTool} onChange={onChangeTool} />
    </View>
  );
}

/**
 * What a first-time creator is told before they spend anything. Onboarding's
 * last act is `router.replace('/(tabs)/creator', { guided: '1' })`, so this is
 * the first screen of the app's actual job — and until S8 it arrived carrying
 * nothing but a row of clipped starter pills, because the section written for
 * this moment sat in a branch that could not render — that branch, and the
 * section with it, have since been deleted.
 *
 * Generative AI: "Set clear expectations about what your AI-powered feature can
 * and can't do … If your feature has known limitations, let people know up
 * front, show them how to get good results." Machine learning/Limitations asks
 * the same. The starters are the chips' job; this is the part that was lost —
 * the promise that looking around costs nothing, and one sentence on what a
 * good prompt contains.
 */
function GuidedCreatorHint() {
  return (
    <SlimCreatorBanner
      label="Your first creation"
      body="Nothing spends credits until you press Generate. Describe subject, setting, lighting and camera in one sentence."
    />
  );
}

function GuidedPromptChips({
  tool,
  prompt,
  onSelectPrompt,
}: {
  tool: CreatorToolId;
  prompt: string;
  onSelectPrompt: (prompt: string) => void;
}) {
  const theme = useAppTheme();
  return (
    <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
      {GUIDED_PROMPTS[tool].map((starter, index) => {
        const active = starter === prompt;
        return (
          <Pressable
            key={starter}
            accessibilityRole="button"
            accessibilityLabel={`Starter ${index + 1}. ${starter}`}
            accessibilityState={{ selected: active }}
            onPress={() => onSelectPrompt(starter)}
            style={({ pressed }) => ({
              minHeight: 48,
              maxWidth: 230,
              borderRadius: appTheme.radii.pill,
              borderWidth: 1,
              borderColor: active ? hexWithAlpha(theme.colors.image, 0.58) : theme.colors.border,
              backgroundColor: active ? hexWithAlpha(theme.colors.image, 0.12) : theme.colors.surfaceStrong,
              paddingHorizontal: 14,
              justifyContent: 'center',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            {/* Two lines, not one: a starter is an example of what to write,
                and "Premium product photo on a cl…" is an example of a third of
                one. Generative AI asks for "diverse, predefined example inputs
                that hint at what's possible". */}
            <Text numberOfLines={2} style={{ color: active ? theme.colors.image : theme.colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700' }}>
              {starter}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

function SlimCreatorBanner({ label, body, loading, onDismiss }: { label: string; body: string; loading?: boolean; onDismiss?: () => void }) {
  const theme = useAppTheme();
  return (
    <View
      style={{
        minHeight: 56,
        borderRadius: appTheme.radii.xl,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: hexWithAlpha(theme.colors.primary, 0.28),
        backgroundColor: hexWithAlpha(theme.colors.primary, 0.08),
        paddingLeft: 13,
        paddingRight: 5,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ color: theme.colors.primary, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' }}>{label}</Text>
        <Text numberOfLines={2} style={{ color: theme.colors.textSecondary, fontSize: 12, lineHeight: 16 }}>{body}</Text>
      </View>
      {loading ? (
        <View style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={theme.colors.primary} size="small" />
        </View>
      ) : onDismiss ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Dismiss ${label}`}
          onPress={onDismiss}
          style={({ pressed }) => ({ width: 48, height: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
        >
          <X size={17} color={theme.colors.muted} />
        </Pressable>
      ) : null}
    </View>
  );
}

function ImagePromptComposer({
  draft,
  maxReferences,
  referencesSent,
  promptOnlyModelName,
  mentionHandles,
  referenceLimitMessage,
  promptMeter,
  promptFocusRequest,
  railRevealRequest,
  isEnhancing,
  enhanceVerb,
  promptNotes,
  isUploading,
  uploadProgress,
  inputSlots,
  onFillSlot,
  slotUpload,
  promptMessage,
  onPromptChange,
  onEnhance,
  enhanceLevel,
  onEnhanceLevelChange,
  canUndoEnhance,
  onUndoEnhance,
  canUseEnhanced,
  onUseEnhanced,
  onUploadReferences,
  onRenameReference,
  onReplaceReference,
  replacingReferenceId,
  onRemoveReference,
  onFocus,
  onBlur,
  onMentionStateChange,
}: {
  draft: ImageCreationDraft;
  /** How many pictures the model takes; null until its details are in, when the rail claims no number. */
  maxReferences: number | null;
  /** How many of the draft's references a run sends: the first ones, up to the model's max. */
  referencesSent: number;
  /** The model's name when it takes no reference images, for the note drawn in place of the rail. */
  promptOnlyModelName: string | null;
  /** The handles a run on this model may name, or null before its descriptor is in. */
  mentionHandles: string[] | null;
  /** The validator's word on references past the model's max, said beside them. */
  referenceLimitMessage: string | null;
  /** The prompt's length against the model's own limit (`catalogPromptMeters`). */
  promptMeter: PromptLengthMeter;
  /** Bumped to put the cursor in the prompt, after a refusal of what it says. */
  promptFocusRequest: number;
  /** The reference just added, for its rail to bring into view. */
  railRevealRequest: RailRevealRequest | null;
  isEnhancing: boolean;
  /** Polish when the prompt names a reference the run sends: the enhancer then only adds around it. */
  enhanceVerb: EnhanceVerb;
  promptNotes: PromptEnhancementWarning[];
  isUploading: boolean;
  /** References being uploaded from the rail's add tile. */
  uploadProgress: UploadProgress | null;
  /** A remix's empty slots for pictures its creator kept to themselves, drawn after the pictures. */
  inputSlots: readonly RemixInputSlot[];
  /** Picks the remixer's own picture for a slot. */
  onFillSlot: (slot: RemixInputSlot) => void;
  /** An upload in flight, which a slot's box shows when the box started it. */
  slotUpload: UploadProgress | null;
  promptMessage: string | null;
  onPromptChange: (prompt: string) => void;
  onEnhance: () => void;
  enhanceLevel: PromptEnhancementLevel;
  onEnhanceLevelChange: (level: PromptEnhancementLevel) => void;
  canUndoEnhance: boolean;
  onUndoEnhance: () => void;
  canUseEnhanced: boolean;
  onUseEnhanced: () => void;
  onUploadReferences: () => void;
  onRenameReference: (id: string, displayName: string) => void;
  onReplaceReference: (id: string) => void;
  replacingReferenceId: string | null;
  onRemoveReference: (id: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  onMentionStateChange: (active: boolean) => void;
}) {
  const enhanceLongWait = useEnhanceLongWait(isEnhancing);
  const [enhanceWriter] = useEnhanceWriterChoice();
  const theme = useAppTheme();
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const {
    inputRef: promptInputRef,
    inputProps: promptInputProps,
    activeMention,
    insertHandleAtMention,
    insertHandleAtCaret,
  } = useReferenceMentionInput({ prompt: draft.prompt, onPromptChange, onFocus, onBlur, onMentionStateChange });
  const mentionAnchor = usePromptMentionAnchor();
  const selectedReference = draft.references.find((media) => media.id === referenceId) ?? null;
  const referenceLimitReached = maxReferences === null || maxReferences === 0 || draft.references.length >= maxReferences;
  // The rest wait in the draft for a model that takes them.
  const sentReferences = draft.references.slice(0, referencesSent);
  const standbyReferences = draft.references.slice(referencesSent);
  const reducedMotion = useReducedMotion();
  const {
    scrollRef: referenceRailRef,
    scrollerProps: referenceScrollerProps,
    itemLayout: referenceItemLayout,
  } = useRailReveal(railRevealRequest, sentReferences.map((media) => media.id), REFERENCE_RAIL_END_INSET, !reducedMotion);
  const mentionReferences = useMemo(() => {
    if (!activeMention) return [];
    return draft.references.filter((media) => {
      if (!media.handle) return false;
      // Only what the run sends can be named: the server refuses a mention of anything else.
      if (mentionHandles && !mentionHandles.includes(media.handle)) return false;
      return referenceMatchesMention(media, activeMention.query);
    });
  }, [activeMention, draft.references, mentionHandles]);

  useFocusRequest(promptFocusRequest, promptInputRef);

  return (
    <>
      <View style={{ gap: 12 }}>
      <View
        testID="image-prompt-card"
        onLayout={mentionAnchor.onCardLayout}
        style={{
          borderRadius: appTheme.radii.xl,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: hexWithAlpha(theme.colors.image, 0.2),
          backgroundColor: theme.colors.panel,
          overflow: 'hidden',
        }}
      >
        <View
          testID="prompt-heading-inset"
          style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8, backgroundColor: theme.colors.panel, zIndex: 1 }}
        >
          <Text style={{ color: theme.colors.image, fontSize: 11, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' }}>Prompt</Text>
        </View>
        <View testID="prompt-scroll-viewport" onLayout={mentionAnchor.onFieldLayout} style={{ height: 190, overflow: 'hidden' }}>
          <TextInput
            maxLength={GENERATION_PROMPT_CEILING}
            ref={promptInputRef}
            accessibilityLabel="Generation prompt"
            value={draft.prompt}
            {...promptInputProps}
            onScroll={mentionAnchor.onFieldScroll}
            multiline
            scrollEnabled
            textAlignVertical="top"
            placeholder="Describe the subject, setting, lighting, composition, and style…"
            placeholderTextColor={theme.colors.faint}
            style={{
              height: 190,
              overflow: 'hidden',
              color: theme.colors.text,
              ...PROMPT_FIELD_TEXT,
              paddingBottom: 28,
            }}
          />
          <View
            testID="prompt-bottom-inset"
            pointerEvents="none"
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 16, backgroundColor: theme.colors.panel }}
          />
        </View>
        <PromptLengthCounter meter={promptMeter} />
        {promptMessage ? (
          <Text accessibilityRole="alert" selectable style={{ color: theme.colors.danger, fontSize: 12, fontWeight: '700', paddingHorizontal: 16, paddingBottom: 10 }}>
            {promptMessage}
          </Text>
        ) : null}
        <PromptQualityNotes warnings={promptNotes} />
        {activeMention ? (
          <PromptMentionMenu
            anchor={mentionAnchor}
            fieldRef={promptInputRef}
            references={mentionReferences}
            prompt={draft.prompt}
            mention={activeMention}
            onSelect={insertHandleAtMention}
          />
        ) : null}
      </View>

        <View testID="composer-action-grid" style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8 }}>
          <ComposerToolbarButton icon={<Wand2 size={16} color={theme.colors.primary} />} {...enhanceButtonLabels(enhanceVerb, isEnhancing, enhanceLongWait, enhanceWriter)} onPress={onEnhance} disabled={isEnhancing} accent />
        </View>

        <EnhanceControlsRow
          level={enhanceLevel}
          onLevelChange={onEnhanceLevelChange}
          canUndo={canUndoEnhance}
          onUndo={onUndoEnhance}
          canUseEnhanced={canUseEnhanced}
          onUseEnhanced={onUseEnhanced}
          disabled={isEnhancing}
          polishes={enhanceVerb === 'Polish'}
        />

        <View
          testID="image-reference-rail"
          style={{
            borderRadius: appTheme.radii.xl,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: hexWithAlpha(theme.colors.image, 0.13),
            backgroundColor: theme.colors.panel,
            paddingTop: 14,
            paddingBottom: 14,
            overflow: 'hidden',
            gap: 10,
          }}
        >
          {promptOnlyModelName ? (
            <View style={{ paddingHorizontal: 16 }}>
              <PromptOnlyNote modelName={promptOnlyModelName} />
            </View>
          ) : (
            <>
              <View style={{ paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700' }}>Reference images</Text>
                {maxReferences === null ? null : (
                  <Text style={{ color: theme.colors.faint, fontSize: 11, fontWeight: '700' }}>{draft.references.length} / {maxReferences}</Text>
                )}
              </View>
              {/* The add tile stays fixed at the start of the row, outside the pictures' scroller, so
                  it is in view however many pictures follow it and wherever they are scrolled to; a
                  picture added is brought into view (`useRailReveal`). */}
              <View style={{ flexDirection: 'row', gap: 9, paddingLeft: 16 }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={uploadProgress ? `Uploading reference images, ${uploadPercentLabel(uploadProgress)}` : 'Add reference images'}
                  accessibilityState={{ disabled: isUploading || referenceLimitReached, busy: Boolean(uploadProgress) }}
                  disabled={isUploading || referenceLimitReached}
                  onPress={onUploadReferences}
                  style={({ pressed }) => ({
                    width: 72,
                    height: 72,
                    borderRadius: appTheme.radii.md,
                    borderCurve: 'continuous',
                    borderWidth: 1,
                    borderStyle: 'dashed',
                    borderColor: hexWithAlpha(theme.colors.image, 0.42),
                    backgroundColor: hexWithAlpha(theme.colors.image, 0.08),
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 4,
                    // The tile the upload came from stays legible: it is where its progress shows.
                    opacity: uploadProgress ? 1 : isUploading || referenceLimitReached ? 0.38 : pressed ? appTheme.opacity.pressed : 1,
                  })}
                >
                  {isUploading ? <ActivityIndicator color={theme.colors.image} size="small" /> : <Plus size={22} color={theme.colors.image} />}
                  {uploadProgress ? (
                    <Text testID="reference-upload-progress" maxFontSizeMultiplier={appTheme.typeScale.control} style={{ color: theme.colors.textSecondary, fontSize: 11, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{uploadPercentLabel(uploadProgress)}</Text>
                  ) : null}
                </Pressable>
                <ScrollView testID="image-reference-scroller" ref={referenceRailRef} {...referenceScrollerProps} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 9, paddingRight: REFERENCE_RAIL_END_INSET }}>
                  {sentReferences.map((media) => (
                    <Pressable
                      key={media.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Open details for ${mediaAccessibleName(media)}`}
                      onPress={() => setReferenceId(media.id)}
                      onLayout={referenceItemLayout(media.id)}
                      style={({ pressed }) => ({ opacity: pressed ? appTheme.opacity.pressed : 1, width: 72 })}
                    >
                      <ReferenceMediaPreview media={media} size={72} />
                    </Pressable>
                  ))}
                  {/* After the pictures the remix restored, an empty box for each its creator kept. */}
                  {inputSlots.map((slot) => (
                    <RemixInputSlotTile
                      key={slot.id}
                      slot={slot}
                      compact
                      disabled={isUploading}
                      progress={slotUpload?.target === inputSlotUploadTarget(slot) ? slotUpload : null}
                      onPress={() => onFillSlot(slot)}
                    />
                  ))}
                </ScrollView>
              </View>
            </>
          )}
          {standbyReferences.length > 0 ? (
            <View style={{ paddingHorizontal: 16 }}>
              <StandbyReferences references={standbyReferences} message={referenceLimitMessage} reason={null} onRemove={(media) => onRemoveReference(media.id)} />
            </View>
          ) : null}
        </View>
      </View>

      <ReferenceDetailsOverlay
        media={selectedReference}
        handleUsedInPrompt={promptContainsHandle(draft.prompt, selectedReference?.handle)}
        onClose={() => setReferenceId(null)}
        onRename={(displayName) => {
          if (selectedReference) onRenameReference(selectedReference.id, displayName);
        }}
        onUseHandle={(handle) => {
          insertHandleAtCaret(handle, REFERENCE_SHEET_INSERT_FOCUS_DELAY);
          setReferenceId(null);
        }}
        onReplace={() => {
          if (selectedReference) onReplaceReference(selectedReference.id);
        }}
        isReplacing={selectedReference != null && replacingReferenceId === selectedReference.id}
        onRemove={() => {
          if (selectedReference) onRemoveReference(selectedReference.id);
          setReferenceId(null);
        }}
      />
    </>
  );
}

function CompactReferenceSlot({
  testID,
  title,
  helper,
  media,
  required,
  disabled = false,
  isUploading,
  progress = null,
  onAdd,
  onOpen,
}: {
  testID: string;
  title: string;
  helper?: string;
  media: MediaDraft | null;
  required?: boolean;
  disabled?: boolean;
  isUploading: boolean;
  /** The upload this slot started, whose progress it shows until the media arrives. */
  progress?: UploadProgress | null;
  onAdd: () => void;
  onOpen: () => void;
}) {
  const theme = useAppTheme();
  const action = media ? onOpen : onAdd;
  const label = progress && !media
    ? `Uploading ${title.toLowerCase()}, ${uploadPercentLabel(progress)}`
    : media ? `Open details for ${mediaAccessibleName(media)}` : `Add ${title.toLowerCase()}`;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: isUploading, disabled }}
      disabled={isUploading || disabled}
      onPress={action}
      style={({ pressed }) => ({
        flex: 1,
        minWidth: 0,
        minHeight: 148,
        borderRadius: appTheme.radii.lg,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderStyle: media ? 'solid' : 'dashed',
        borderColor: media ? hexWithAlpha(theme.colors.image, 0.28) : hexWithAlpha(theme.colors.image, 0.38),
        backgroundColor: media ? theme.colors.surfaceStrong : hexWithAlpha(theme.colors.image, 0.055),
        padding: 11,
        gap: 9,
        opacity: progress ? 1 : isUploading || disabled ? 0.45 : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      <View style={{ minHeight: required ? 29 : 16, alignItems: 'flex-start', justifyContent: 'flex-start', gap: 1 }}>
        <Text numberOfLines={1} style={{ width: '100%', color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>{title}</Text>
        {required ? <Text style={{ color: theme.colors.primary, fontSize: 11, fontWeight: '900', textTransform: 'uppercase' }}>Required</Text> : null}
      </View>
      {media ? (
        <>
          <ReferenceMediaPreview media={media} size={78} />
          <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700' }}>{media.displayName}</Text>
        </>
      ) : (
        <View style={{ flex: 1, minHeight: 82, alignItems: 'center', justifyContent: 'center', gap: 7 }}>
          {/* Only the slot being filled turns; the others wait, dimmed, for the upload to end. */}
          {progress ? <ActivityIndicator color={theme.colors.image} size="small" /> : <Plus size={23} color={theme.colors.image} />}
          <Text numberOfLines={2} style={{ color: progress ? theme.colors.textSecondary : theme.colors.muted, fontSize: 11, lineHeight: 14, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
            {progress ? `Uploading ${uploadPercentLabel(progress)}` : helper ?? 'Tap to add media'}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

/** What the enhancer said about one shot's words, shown under that shot while they stand. */
type ShotEnhancementNotes = { shotId: string; prompt: string; warnings: PromptEnhancementWarning[] };

function CompactShotEditor({
  draft,
  model,
  isEnhancing,
  promptMessage,
  notes,
  offerShotId,
  onUseOffer,
  onEnhanceShot,
  onChange,
  onFocus,
  onBlur,
}: {
  draft: VideoCreationDraft;
  model: CreatorCatalogModel | null;
  isEnhancing: boolean;
  /** In a multi-shot run the prompt box is the shot's, so what is said about a prompt is said here. */
  promptMessage: string | null;
  notes: ShotEnhancementNotes | null;
  /** The shot a late answer is offered to, shown with that shot as its notes are. */
  offerShotId: string | null;
  onUseOffer: () => void;
  onEnhanceShot: (shotId: string) => void;
  /** The video composer's: a change made to the draft as it is when it is applied. */
  onChange: (update: (draft: VideoCreationDraft) => VideoCreationDraft) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const theme = useAppTheme();
  const [selectedId, setSelectedId] = useState(draft.multiPrompts[0]?.id ?? '');
  const selectedShot = draft.multiPrompts.find((shot) => shot.id === selectedId) ?? draft.multiPrompts[0] ?? null;
  // The run's duration, as the quote and the request carry it, and what the provider takes.
  const totalDuration = multiShotTotalDuration(draft.multiPrompts);
  const { maxShots, maxTotalSeconds } = model ? catalogMultiShotLimits(model) : { maxShots: null, maxTotalSeconds: null };
  const shotsLabel = maxShots !== null ? `${draft.multiPrompts.length} of ${maxShots} shots` : `${draft.multiPrompts.length} shots`;
  const totalLabel = maxTotalSeconds !== null ? `${totalDuration}s of ${maxTotalSeconds}s` : `${totalDuration}s total`;
  // At either cap another shot could only be refused; the shots already there can still be shortened.
  const atShotCap = (maxShots !== null && draft.multiPrompts.length >= maxShots)
    || (maxTotalSeconds !== null && totalDuration >= maxTotalSeconds);
  const selectedShotNumber = selectedShot ? draft.multiPrompts.findIndex((shot) => shot.id === selectedShot.id) + 1 : 0;
  // Each shot against its model's shot limit (Kling 3.0 takes 500 characters, Kling O3 512).
  const shotMeters = catalogPromptMeters(draft, model).shots;
  const enhanceLongWait = useEnhanceLongWait(isEnhancing);
  const [enhanceWriter] = useEnhanceWriterChoice();
  const shotEnhanceLabels = shotEnhanceButtonLabels(selectedShotNumber, isEnhancing, enhanceLongWait, enhanceWriter);
  // A shot with no words has nothing to enhance, as the web's per-shot button says by being off.
  const shotEnhanceDisabled = isEnhancing || !selectedShot?.prompt.trim();

  useEffect(() => {
    if (selectedShot || draft.multiPrompts.length === 0) return;
    setSelectedId(draft.multiPrompts[0].id);
  }, [draft.multiPrompts, selectedShot]);

  const updateSelected = (patch: Partial<{ prompt: string; duration: number }>) => {
    if (!selectedShot) return;
    const { id } = selectedShot;
    onChange((current) => ({
      ...current,
      multiPrompts: current.multiPrompts.map((shot) => shot.id === id ? { ...shot, ...patch } : shot),
    }));
  };

  return (
    <View testID="video-shot-editor" style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <View style={{ gap: 2 }}>
          <Text style={{ color: theme.colors.video, fontSize: 11, fontWeight: '900', letterSpacing: 1, textTransform: 'uppercase' }}>Multi-shot story</Text>
          <Text testID="video-shot-totals" style={{ color: theme.colors.muted, fontSize: 11 }}>{`${shotsLabel} · ${totalLabel}`}</Text>
        </View>
        <SecondaryButton
          label="Add shot"
          icon={Plus}
          disabled={atShotCap}
          onPress={() => {
            const id = `shot-${Date.now().toString(36)}`;
            onChange((current) => ({ ...current, multiPrompts: [...current.multiPrompts, { id, prompt: '', duration: 5 }] }));
            setSelectedId(id);
          }}
        />
      </View>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
        {draft.multiPrompts.map((shot, index) => {
          const active = shot.id === selectedShot?.id;
          // A shot past its limit says so on its chip too, so it can be found among the others.
          const over = shotMeters[shot.id]?.state === 'over';
          return (
            <Pressable
              key={shot.id}
              accessibilityRole="button"
              accessibilityLabel={`Edit shot ${index + 1}${over ? ', over the character limit' : ''}`}
              accessibilityState={{ selected: active }}
              onPress={() => setSelectedId(shot.id)}
              style={({ pressed }) => ({ minWidth: 76, minHeight: 48, borderRadius: appTheme.radii.md, borderCurve: 'continuous', borderWidth: 1, borderColor: over ? theme.colors.danger : active ? hexWithAlpha(theme.colors.image, 0.55) : theme.colors.border, backgroundColor: active ? hexWithAlpha(theme.colors.image, 0.12) : theme.colors.surfaceStrong, alignItems: 'center', justifyContent: 'center', gap: 2, opacity: pressed ? appTheme.opacity.pressed : 1 })}
            >
              <Text style={{ color: over ? theme.colors.danger : active ? theme.colors.text : theme.colors.muted, fontSize: 11, fontWeight: '900' }}>Shot {index + 1}</Text>
              <Text style={{ color: theme.colors.faint, fontSize: 11 }}>{shot.duration}s</Text>
            </Pressable>
          );
        })}
      </ScrollView>
      {selectedShot ? (
        <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.image, 0.2), backgroundColor: theme.colors.panel, overflow: 'hidden' }}>
          <TextInput
            maxLength={GENERATION_PROMPT_CEILING}
            testID="selected-shot-prompt"
            accessibilityLabel="Selected shot prompt"
            value={selectedShot.prompt}
            onChangeText={(prompt) => updateSelected({ prompt })}
            multiline
            scrollEnabled
            textAlignVertical="top"
            placeholder="Describe action, camera movement, and the beat for this shot…"
            placeholderTextColor={theme.colors.faint}
            onFocus={onFocus}
            onBlur={onBlur}
            style={{ height: 154, color: theme.colors.text, fontSize: 14, lineHeight: 20, paddingHorizontal: 15, paddingTop: 15, paddingBottom: 22 }}
          />
          {shotMeters[selectedShot.id] ? <PromptLengthCounter testID="shot-prompt-length" meter={shotMeters[selectedShot.id]} /> : null}
          {promptMessage ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger, fontSize: 12, fontWeight: '700', paddingHorizontal: 15, paddingBottom: 10 }}>{promptMessage}</Text> : null}
          {notes && notes.shotId === selectedShot.id && notes.prompt === selectedShot.prompt ? <PromptQualityNotes warnings={notes.warnings} /> : null}
          {offerShotId === selectedShot.id ? (
            <View style={{ paddingHorizontal: 12, paddingBottom: 8 }}>
              <EnhanceOffer onUse={onUseOffer} />
            </View>
          ) : null}
          <View style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
            <SecondaryButton
              accent="primary"
              label={shotEnhanceLabels.label}
              accessibilityLabel={shotEnhanceLabels.accessibilityLabel}
              icon={Wand2}
              disabled={shotEnhanceDisabled}
              onPress={() => onEnhanceShot(selectedShot.id)}
            />
          </View>
          <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
            <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' }}>Shot duration</Text>
            <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 7 }}>
              {[3, 4, 5, 6, 8, 10, 12].map((duration) => (
                <Chip key={duration} label={`${duration}s`} active={selectedShot.duration === duration} accent="video" onPress={() => updateSelected({ duration })} />
              ))}
            </ScrollView>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove shot ${draft.multiPrompts.findIndex((shot) => shot.id === selectedShot.id) + 1}`}
            accessibilityState={{ disabled: draft.multiPrompts.length <= 1 }}
            disabled={draft.multiPrompts.length <= 1}
            onPress={() => {
              const { id } = selectedShot;
              const index = draft.multiPrompts.findIndex((shot) => shot.id === id);
              const nextShots = draft.multiPrompts.filter((shot) => shot.id !== id);
              onChange((current) => ({ ...current, multiPrompts: current.multiPrompts.filter((shot) => shot.id !== id) }));
              setSelectedId(nextShots[Math.max(0, index - 1)]?.id ?? nextShots[0]?.id ?? '');
            }}
            style={({ pressed }) => ({ width: 48, height: 48, position: 'absolute', right: 6, top: 6, borderRadius: appTheme.radii.pill, backgroundColor: pressed ? theme.colors.pressed : hexWithAlpha(theme.colors.surfaceInset, 0.78), alignItems: 'center', justifyContent: 'center', opacity: draft.multiPrompts.length <= 1 ? 0.35 : 1 })}
          >
            <Trash2 size={17} color={theme.colors.muted} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

/** A model that tells a story in shots offers them in place of the single prompt. */
const VIDEO_SHOT_MODE_OPTIONS = [
  { value: 'single', label: 'Single shot' },
  { value: 'multi', label: 'Multi-shot' },
] as const;

function VideoCreatorComposer({
  draft,
  model,
  promptFocusRequest,
  railRevealRequest,
  isEnhancing,
  isUploading,
  promptMessage,
  validationErrors,
  onPromptChange,
  onEnhance,
  onEnhanceShot,
  shotNotes,
  shotOfferId,
  enhanceLevel,
  onEnhanceLevelChange,
  canUndoEnhance,
  onUndoEnhance,
  canUseEnhanced,
  onUseEnhanced,
  onChange,
  onUploadImages,
  onUploadStart,
  onUploadEnd,
  onUploadVideo,
  onUploadAudio,
  onAddSubject,
  inputSlots,
  onFillSlot,
  upload,
  onCancelUpload,
  promptNotes,
  onReplaceReference,
  replacingReferenceId,
  preparingAssetId,
  onPrepareSeedanceAsset,
  onRefreshSeedanceAsset,
  onReferenceNotice,
  onFocus,
  onBlur,
  onMentionStateChange,
}: {
  draft: VideoCreationDraft;
  model: CreatorCatalogModel | null;
  /** Bumped to put the cursor in the prompt, after a refusal of what it says. */
  promptFocusRequest: number;
  /** The reference just added, for its rail to bring into view. */
  railRevealRequest: RailRevealRequest | null;
  isEnhancing: boolean;
  isUploading: boolean;
  promptMessage: string | null;
  validationErrors: string[];
  onPromptChange: (prompt: string) => void;
  onEnhance: () => void;
  /** A multi-shot run's Enhance for one shot. */
  onEnhanceShot: (shotId: string) => void;
  shotNotes: ShotEnhancementNotes | null;
  /** The shot a late answer is offered to; `onUseEnhanced` puts it in. */
  shotOfferId: string | null;
  enhanceLevel: PromptEnhancementLevel;
  onEnhanceLevelChange: (level: PromptEnhancementLevel) => void;
  canUndoEnhance: boolean;
  onUndoEnhance: () => void;
  canUseEnhanced: boolean;
  onUseEnhanced: () => void;
  /**
   * A change to the draft, made to it as it is when it is applied: a handler that answers later, as a
   * confirmed Remove does, would otherwise hand back the draft this composer was drawn with.
   */
  onChange: (update: (draft: VideoCreationDraft) => VideoCreationDraft) => void;
  onUploadImages: () => void;
  onUploadStart: () => void;
  onUploadEnd: () => void;
  onUploadVideo: () => void;
  onUploadAudio: () => void;
  onAddSubject: () => void;
  /**
   * A remix's empty slots for the inputs its creator kept to themselves, each drawn where that input
   * goes: on its frame's box, after the rail's pictures and clips or its tracks, among the subjects.
   */
  inputSlots: readonly RemixInputSlot[];
  /** Picks the remixer's own for a slot. */
  onFillSlot: (slot: RemixInputSlot) => void;
  /** An upload in flight, shown on the control it came from. */
  upload: UploadProgress | null;
  onCancelUpload: () => void;
  promptNotes: PromptEnhancementWarning[];
  onReplaceReference: (id: string) => void;
  replacingReferenceId: string | null;
  /** The reference whose Seedance asset is being prepared or checked. */
  preparingAssetId: string | null;
  onPrepareSeedanceAsset: (id: string) => void;
  onRefreshSeedanceAsset: (id: string) => void;
  onReferenceNotice: (message: string | null) => void;
  onFocus: () => void;
  onBlur: () => void;
  onMentionStateChange: (active: boolean) => void;
}) {
  const enhanceLongWait = useEnhanceLongWait(isEnhancing);
  const [enhanceWriter] = useEnhanceWriterChoice();
  const theme = useAppTheme();
  const [referenceId, setReferenceId] = useState<string | null>(null);
  const {
    inputRef: promptInputRef,
    inputProps: promptInputProps,
    activeMention,
    insertHandleAtMention,
    insertHandleAtCaret,
  } = useReferenceMentionInput({
    prompt: draft.prompt,
    // A story's prompt is its shots: the single shot's field is not on screen.
    enabled: !draft.isMultiShot,
    onPromptChange,
    onFocus,
    onBlur,
    onMentionStateChange,
  });
  // The single prompt's field is drawn anew each time a story gives way to it.
  const mentionAnchor = usePromptMentionAnchor(draft.isMultiShot);
  const supportsStartFrame = catalogInputSupported(
    model,
    draft,
    'startFrame',
    Boolean(model?.inputs.startFrame),
  );
  const supportsEndFrame = catalogInputSupported(
    model,
    draft,
    'endFrame',
    Boolean(model?.inputs.endFrame),
  );
  const startFrameSlot = catalogInputSlot(model, draft, 'startFrame');
  const endFrameSlot = catalogInputSlot(model, draft, 'endFrame');
  const supportsFrames = supportsStartFrame || supportsEndFrame;
  const referenceMode = videoRunReferenceMode(draft, model);
  const railShape = referenceRailShape(draft, model);
  const supportsReusable = supportsReusableVideoInputs(model, draft, railShape);
  // A frame the run's shape leaves out while it sends the other (Wan 2.7 takes a start frame
  // beside references, and no end frame): its slot takes none, and one held waits apart with the
  // run's other leftovers (standbyVideoReferences).
  const runSlotRoles = new Set(model?.inputModes ? catalogRunSlots(draft, model).map(({ slot }) => slot.role) : []);
  const runTakesFrames = runSlotRoles.has('startFrame') || runSlotRoles.has('endFrame');
  const startFrameLeftOut = runTakesFrames && !runSlotRoles.has('startFrame');
  const endFrameLeftOut = runTakesFrames && !runSlotRoles.has('endFrame');
  const frameLeftOutHelper = referenceMode === 'elements' ? 'Not with references' : 'Not with these settings';
  // Kie only lets wan-2.7 send a first frame alongside references; Seedance documents the
  // two as mutually exclusive scenarios, and minimax-h3 and kling-o3 route references to
  // an endpoint with no frame field. Both groups stay on screen either way — the one the
  // run cannot use greys out with the reason above it.
  const framesExcludeReferences = supportsFrames
    && supportsReusable
    && modeGatedReferenceSlots(model)
    && model?.inputs.combineFramesWithReferences !== true;
  const hasFrameAttachment = Boolean(draft.startFrame || draft.endFrame);
  // A references run, as the model reads the draft: a reference kept from another model,
  // which this one takes nowhere, is not one and must not lock this model's frames.
  const hasReferenceAttachment = referenceMode === 'elements';
  // Only ever lock the empty side. A restored draft can hold both — the previous surface
  // kept the frames while you worked in references — and locking each against the other
  // leaves a panel where nothing can be removed, so nothing can be unlocked either.
  const framesLockedByReferences = framesExcludeReferences && hasReferenceAttachment && !hasFrameAttachment;
  const referencesLockedByFrames = framesExcludeReferences && hasFrameAttachment && !hasReferenceAttachment;
  const framesAndReferencesConflict = framesExcludeReferences && hasFrameAttachment && hasReferenceAttachment;
  // Named subjects, where the model's descriptor publishes a slot for them. They replace
  // frames and references for the run, as the server's quote reads them, so the same
  // empty-side locks hold between the subjects group and the other two. A model without the
  // slot keeps a draft's subjects for the next one that has it: they lock nothing here, and
  // wait apart with the run's other leftovers (standbyVideoReferences).
  const subjectSlot = catalogSubjectSlot(model);
  const subjects = subjectSlot ? videoSubjects(draft) : [];
  const maxSubjects = subjectSlot ? subjectsPerRun(subjectSlot) : 0;
  const subjectsAttached = subjects.length > 0;
  const framesLockedBySubjects = subjectsAttached && !hasFrameAttachment;
  const referencesLockedBySubjects = subjectsAttached && !hasReferenceAttachment;
  const subjectsLockedByOthers = !subjectsAttached && (hasFrameAttachment || hasReferenceAttachment);
  const subjectsConflict = subjectsAttached && (hasFrameAttachment || hasReferenceAttachment);
  const subjectModeLabel = model?.inputModes?.find((mode) => (
    mode.slots.some((slot) => slot.key === subjectSlot?.key)
  ))?.label ?? 'Named subjects';
  const imageLimit = imageReferenceLimitOf(model, draft, railShape);
  const videoLimit = referenceVideoLimitOf(model, draft, railShape);
  // Held for another model, or past a slot's max: drawn apart, each with its own Remove.
  const standbyReferences = standbyVideoReferences(draft, model);
  const standbyIds = new Set(standbyReferences.map((media) => media.id));
  const isSent = (media: MediaDraft) => !standbyIds.has(media.id);
  const referenceLimitMessage = validationErrors.find(isReferenceLimitError) ?? null;
  // Why they wait, when a setting the creator can change keeps them out (Veo 3.1 takes pictures on Lite and Fast only).
  // Asked only while a reference, clip or track waits: a frame or subject apart has no such reason.
  const standbyReason = model && [...draft.references, ...draft.referenceVideos, ...draft.referenceAudios].some((media) => standbyIds.has(media.id))
    ? catalogStandbyReferencesReason(draft, model, railShape)
    : null;
  // The handles a run on this model may name: those it sends, as the server refuses the rest.
  const runHandles = new Set(model
    ? catalogDraftRunHandles({ ...draft, referenceMode }, model)
    : videoDraftHandles(draft));
  const audioLimit = audioReferenceLimitOf(model, draft, railShape);
  // The kinds the references rail adds, each with its count. One add tile leads the rail: a
  // model that takes one kind adds it at once, and one that takes several asks which, as three
  // tiles ahead of the pictures left about half of the first in view on a phone (2026-10-21).
  // The counts the three tiles' labels showed go in a line over the rail, as the image rail's
  // "n / max" does, so the one tile can dim at the limit like every other add tile; while an
  // upload runs it names that upload's kind.
  const referenceKinds = [
    { name: 'Image', railLabel: 'Images', icon: 'image', target: 'video-image-references', count: draft.references.length, limit: imageLimit, onAdd: onUploadImages },
    { name: 'Video', railLabel: 'Video', icon: 'video', target: 'reference-video', count: draft.referenceVideos.length, limit: videoLimit, onAdd: onUploadVideo },
    { name: 'Audio', railLabel: 'Audio', icon: 'audio', target: 'reference-audio', count: draft.referenceAudios.length, limit: audioLimit, onAdd: onUploadAudio },
  ] as const satisfies ReadonlyArray<{ name: string; railLabel: string; icon: 'image' | 'video' | 'audio'; target: UploadTarget; count: number; limit: number; onAdd: () => void }>;
  const addableKinds = referenceKinds.filter((kind) => kind.limit > 0);
  const onlyKind = addableKinds.length === 1 ? addableKinds[0] : null;
  const uploadingKind = upload ? addableKinds.find((kind) => kind.target === upload.target) : undefined;
  const referenceCounts = addableKinds.map((kind) => `${kind.railLabel} ${kind.count}/${kind.limit}`).join(' · ');
  const everyKindFull = addableKinds.every((kind) => kind.count >= kind.limit);
  const chooseReferenceKind = () => showActionSheet({
    title: 'Add a reference',
    actions: addableKinds.map((kind) => ({
      label: kind.name,
      detail: `${kind.count} of ${kind.limit}`,
      disabled: kind.count >= kind.limit,
      onPress: kind.onAdd,
    })),
  });
  // What the rail shows, in its order: pictures and clips, then audio.
  const railVisuals = [...draft.references, ...draft.referenceVideos].filter(isSent);
  const railAudios = draft.referenceAudios.filter(isSent);
  // A remix's empty slots, each where its input goes: a frame's own box, the rail after its pictures
  // and clips or after its tracks, and the subjects' row.
  const startInputSlot = inputSlots.find((slot) => slot.role === 'start_frame') ?? null;
  const endInputSlot = inputSlots.find((slot) => slot.role === 'end_frame') ?? null;
  const visualInputSlots = inputSlots.filter((slot) => slot.role === 'reference_image' || slot.role === 'reference_video');
  const trackInputSlots = inputSlots.filter((slot) => slot.role === 'reference_audio');
  const subjectInputSlots = inputSlots.filter((slot) => slot.role === 'subject');
  const slotProgress = (slot: RemixInputSlot) => (upload?.target === inputSlotUploadTarget(slot) ? upload : null);
  const reducedMotion = useReducedMotion();
  const {
    scrollRef: reusableRailRef,
    scrollerProps: reusableScrollerProps,
    itemLayout: reusableItemLayout,
  } = useRailReveal(railRevealRequest, [...railVisuals, ...railAudios].map((media) => media.id), REUSABLE_RAIL_END_INSET, !reducedMotion);
  const preparedVoiceLimit = catalogInputLimit(
    model,
    draft,
    'preparedVoices',
    model?.inputs.preparedAudioReferences?.max ?? 0,
    railShape,
  );
  const characterLimit = catalogInputLimit(
    model,
    draft,
    'characters',
    model?.inputs.characterReferences?.max ?? 0,
    railShape,
  );
  const frameModeLabel = model?.inputModes?.find((mode) => (
    mode.slots.some((slot) => slot.role === 'startFrame' || slot.role === 'endFrame')
  ))?.label ?? 'Frames';
  const reusableModeLabel = model?.inputModes?.find((mode) => (
    mode.slots.some((slot) => slot.role === 'reference')
  ))?.label ?? 'Reusable';
  // A subject opens the same details sheet a reference does, wearing a reference's
  // shape: its first picture under its own id, name and handle, with its other
  // pictures beside it.
  const selectedSubject = subjects.find((subject) => subject.id === referenceId) ?? null;
  const selectedReference = selectedSubject
    ? subjectAsReference(selectedSubject)
    : [
      ...draft.references,
      ...draft.referenceVideos,
      ...draft.referenceAudios,
      draft.startFrame,
      draft.endFrame,
    ].find((media): media is MediaDraft => Boolean(media && media.id === referenceId)) ?? null;
  // Only the Seedance 2 family takes a prepared asset, and only for a reusable
  // reference: frames and subjects travel as links.
  const preparesSeedanceAssets = supportsReusable && model !== null && isSeedance2VideoModelId(model.id);
  const selectedPreparableReference = preparesSeedanceAssets && selectedReference && !selectedSubject
    && [...draft.references, ...draft.referenceVideos, ...draft.referenceAudios].some((media) => media.id === selectedReference.id)
    ? selectedReference
    : null;
  // A plain derivation where ImagePromptComposer's is a useMemo. React Compiler keeps a manual
  // memo only when the block it builds for each dependency closes before the memo, and its block
  // for `subjects` stays open almost to the end of the render: what is picked out of it
  // (`selectedSubject`, then `selectedReference`) is captured by the Rename and Remove closures
  // and the details sheet's handlers below, and handed through `draftTextNames` to
  // `promptContainsHandle`, a function the compiler does not look inside and so must assume may
  // change what it is given. Kept, the memo made the compiler skip the whole component
  // (2026-10-22, `__tests__/compiled-screens.test.ts`). Nothing is lost: `runHandles` is a new
  // Set each render, so the memo recomputed on every render, as this does compiled or not.
  const mentionReferences = activeMention === null ? [] : [
    ...draft.references,
    ...draft.referenceVideos,
    ...draft.referenceAudios,
    ...subjects.map(subjectAsReference),
  ].filter((media) => media.handle && runHandles.has(media.handle) && referenceMatchesMention(media, activeMention.query));

  useFocusRequest(promptFocusRequest, promptInputRef);

  const draftTextNames = (handle?: string | null) => videoDraftTextNames(draft, handle);

  // Each change is made to the draft as it is when it is applied: a Remove answers once its question is,
  // and the draft from when it was asked put back what had landed in the meantime. The notices say what
  // the question asked about.
  const renameSelectedReference = (displayName: string) => {
    if (!selectedReference) return;
    const { id } = selectedReference;
    onChange((current) => withVideoReferenceRenamed(current, id, displayName, model));
  };

  // A reference, clip or track, with its @handle taken out of the words the run reads. A frame
  // waiting apart goes as its own slot's Remove takes it.
  const removeReference = (media: MediaDraft) => {
    if (draft.startFrame?.id === media.id || draft.endFrame?.id === media.id) {
      onReferenceNotice(`${media.displayName} was removed from this draft.`);
    } else {
      const handleUsed = draftTextNames(media.handle);
      onReferenceNotice(handleUsed && media.handle
        ? `${media.displayName} and ${media.handle} were removed from this draft.`
        : `${media.displayName} was removed from this draft.`);
    }
    onChange((current) => withoutVideoReference(current, media.id));
  };

  const removeSelectedReference = () => {
    if (!selectedReference) return;
    const { id } = selectedReference;
    if (selectedSubject) {
      const handleUsed = draftTextNames(selectedSubject.handle);
      onReferenceNotice(handleUsed
        ? `${selectedSubject.displayName} and ${selectedSubject.handle} were removed from this draft.`
        : `${selectedSubject.displayName} was removed from this draft.`);
      onChange((current) => withoutVideoReference(current, id));
    } else if ([...draft.references, ...draft.referenceVideos, ...draft.referenceAudios].some((media) => media.id === id)) {
      removeReference(selectedReference);
    } else if (draft.startFrame?.id === id || draft.endFrame?.id === id) {
      onChange((current) => withoutVideoReference(current, id));
    }
    setReferenceId(null);
  };

  const frameError = validationErrors.find((error) => /start image|start frame|end frame/i.test(error));

  return (
    <View testID="video-creator-composer" style={{ gap: 12 }}>
      {model?.capabilities.multiShot ? (
        <SegmentedControl
          testID="video-shot-mode"
          options={VIDEO_SHOT_MODE_OPTIONS}
          value={draft.isMultiShot ? 'multi' : 'single'}
          onChange={(mode) => {
            const isMultiShot = mode === 'multi';
            // The field being typed in leaves with the switch, without a blur, and Android keeps
            // its keyboard up for a field that is gone.
            Keyboard.dismiss();
            onChange((current) => ({ ...current, isMultiShot, referenceMode: isMultiShot ? 'frames' : current.referenceMode }));
          }}
        />
      ) : null}

      {draft.isMultiShot ? (
        <CompactShotEditor
          draft={draft}
          model={model}
          isEnhancing={isEnhancing}
          promptMessage={promptMessage}
          notes={shotNotes}
          offerShotId={shotOfferId}
          onUseOffer={onUseEnhanced}
          onEnhanceShot={onEnhanceShot}
          onChange={onChange}
          onFocus={onFocus}
          onBlur={onBlur}
        />
      ) : (
        <View testID="video-prompt-card" onLayout={mentionAnchor.onCardLayout} style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.image, 0.2), backgroundColor: theme.colors.panel, overflow: 'hidden' }}>
          <View style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>
            <Text style={{ color: theme.colors.video, fontSize: 11, fontWeight: '900', letterSpacing: 1, textTransform: 'uppercase' }}>Prompt</Text>
          </View>
          <TextInput
            maxLength={GENERATION_PROMPT_CEILING}
            ref={promptInputRef}
            testID="video-prompt-input"
            accessibilityLabel="Generation prompt"
            value={draft.prompt}
            {...promptInputProps}
            onLayout={mentionAnchor.onFieldLayout}
            onScroll={mentionAnchor.onFieldScroll}
            multiline
            scrollEnabled
            textAlignVertical="top"
            placeholder="Describe action, camera movement, lighting, pace, and sound…"
            placeholderTextColor={theme.colors.faint}
            style={{ height: 188, color: theme.colors.text, ...PROMPT_FIELD_TEXT, paddingBottom: 28 }}
          />
          <PromptLengthCounter meter={catalogPromptMeters(draft, model).prompt} />
          {promptMessage ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger, fontSize: 12, fontWeight: '700', paddingHorizontal: 16, paddingBottom: 11 }}>{promptMessage}</Text> : null}
          <PromptQualityNotes warnings={promptNotes} />
          {activeMention ? (
            <PromptMentionMenu anchor={mentionAnchor} fieldRef={promptInputRef} references={mentionReferences} prompt={draft.prompt} mention={activeMention} onSelect={insertHandleAtMention} />
          ) : null}
        </View>
      )}

      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8 }}>
        <ComposerToolbarButton icon={<Wand2 size={16} color={theme.colors.primary} />} {...enhanceButtonLabels('Enhance', isEnhancing, enhanceLongWait, enhanceWriter)} onPress={onEnhance} disabled={isEnhancing || draft.isMultiShot} accent />
      </View>

        <EnhanceControlsRow
          level={enhanceLevel}
          onLevelChange={onEnhanceLevelChange}
          canUndo={canUndoEnhance}
          onUndo={onUndoEnhance}
          canUseEnhanced={canUseEnhanced}
          onUseEnhanced={onUseEnhanced}
          disabled={isEnhancing}
        />

      <View testID="video-reference-section" style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.image, 0.13), backgroundColor: theme.colors.panel, padding: 14, gap: 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <View style={{ gap: 2 }}>
            <Text style={{ color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>{draft.isMultiShot ? 'Story inputs' : 'Visual inputs'}</Text>
            <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
              {subjectsConflict
                ? `Clear frames and references — this run will use ${subjectModeLabel.toLowerCase()}`
                : framesLockedBySubjects || referencesLockedBySubjects
                ? `${subjectModeLabel} replace frames and references`
                : framesAndReferencesConflict
                ? `Clear one — this run will use ${reusableModeLabel.toLowerCase()}`
                : framesLockedByReferences
                ? `${frameModeLabel} unavailable with references attached`
                : referencesLockedByFrames
                  ? `${reusableModeLabel} unavailable with frames attached`
                  : framesExcludeReferences
                    ? `${frameModeLabel} or ${reusableModeLabel} — one per run`
                    : draft.isMultiShot
                      ? supportsReusable ? `Start frame and ${reusableModeLabel.toLowerCase()} for the story` : 'Start frame for the story'
                      : 'Frames and references'}
            </Text>
          </View>
        </View>

        {supportsFrames ? (
          <View
            pointerEvents={framesLockedByReferences || framesLockedBySubjects ? 'none' : 'auto'}
            style={{ gap: 6, opacity: framesLockedByReferences || framesLockedBySubjects ? 0.4 : 1 }}
          >
            <View testID="video-frame-slots" style={{ flexDirection: 'row', gap: 9 }}>
              {/* A remix's empty frame slot is drawn on the frame's own box: titled as the prompt names it, asking for the remixer's own. */}
              {supportsStartFrame ? (
                <CompactReferenceSlot
                  testID="video-start-frame-slot"
                  title={startInputSlot ? remixInputSlotTitle(startInputSlot) : startFrameSlot?.label ?? 'Start frame'}
                  helper={startFrameLeftOut ? frameLeftOutHelper : startInputSlot ? remixInputSlotAction(startInputSlot) : 'First visual'}
                  media={startFrameLeftOut ? null : draft.startFrame}
                  required={(startFrameSlot?.min ?? (model?.id === 'hailuo-2.3' ? 1 : 0)) > 0}
                  disabled={startFrameLeftOut}
                  isUploading={isUploading}
                  progress={upload?.target === 'start-frame' ? upload : null}
                  onAdd={startInputSlot ? () => onFillSlot(startInputSlot) : onUploadStart}
                  onOpen={() => setReferenceId(draft.startFrame?.id ?? null)}
                />
              ) : null}
              {supportsEndFrame ? (
                <CompactReferenceSlot
                  testID="video-end-frame-slot"
                  title={endInputSlot ? remixInputSlotTitle(endInputSlot) : endFrameSlot?.label ?? 'End frame'}
                  helper={endFrameLeftOut ? frameLeftOutHelper : draft.isMultiShot ? 'Single shot only' : endInputSlot ? remixInputSlotAction(endInputSlot) : 'Optional finish'}
                  media={endFrameLeftOut ? null : draft.endFrame}
                  required={(endFrameSlot?.min ?? 0) > 0}
                  disabled={endFrameLeftOut || (draft.isMultiShot && !draft.endFrame)}
                  isUploading={isUploading}
                  progress={upload?.target === 'end-frame' ? upload : null}
                  onAdd={endInputSlot ? () => onFillSlot(endInputSlot) : onUploadEnd}
                  onOpen={() => setReferenceId(draft.endFrame?.id ?? null)}
                />
              ) : null}
            </View>
            {frameError ? <Text accessibilityRole="alert" style={{ color: theme.colors.amber, fontSize: 11, fontWeight: '700', lineHeight: 15 }}>{frameError}</Text> : null}
          </View>
        ) : null}

        {supportsReusable ? (
          <View
            testID="video-reusable-reference-rail"
            pointerEvents={referencesLockedByFrames || referencesLockedBySubjects ? 'none' : 'auto'}
            style={{ gap: 10, opacity: referencesLockedByFrames || referencesLockedBySubjects ? 0.4 : 1 }}
          >
            {addableKinds.length > 1 ? (
              <Text testID="video-reference-counts" maxFontSizeMultiplier={appTheme.typeScale.control} style={{ color: theme.colors.faint, fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{referenceCounts}</Text>
            ) : null}
            {/* The add tile stays fixed at the start of the row, outside the pictures' scroller, so it
                is in view however many references follow it and wherever they are scrolled to; a
                reference added is brought into view (`useRailReveal`). */}
            <View style={{ flexDirection: 'row', gap: 9 }}>
              {addableKinds.length > 0 ? (
                <CompactRailAddButton
                  label={onlyKind ? `${onlyKind.railLabel} ${onlyKind.count}/${onlyKind.limit}` : 'References'}
                  uploadingLabel={onlyKind ? undefined : uploadingKind?.railLabel}
                  icon={onlyKind?.icon}
                  onPress={onlyKind?.onAdd ?? chooseReferenceKind}
                  disabled={isUploading || everyKindFull}
                  progress={uploadingKind ? upload : null}
                />
              ) : null}
              <ScrollView testID="video-reference-scroller" ref={reusableRailRef} {...reusableScrollerProps} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 9, paddingRight: REUSABLE_RAIL_END_INSET }}>
              {railVisuals.map((media) => (
                <Pressable key={media.id} accessibilityRole="button" accessibilityLabel={`Open details for ${mediaAccessibleName(media)}`} onPress={() => setReferenceId(media.id)} onLayout={reusableItemLayout(media.id)} style={({ pressed }) => ({ width: 72, gap: 5, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
                  <ReferenceMediaPreview media={media} size={72} />
                  <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{media.displayName}</Text>
                </Pressable>
              ))}
              {visualInputSlots.map((slot) => (
                <RemixInputSlotTile key={slot.id} slot={slot} disabled={isUploading} progress={slotProgress(slot)} onPress={() => onFillSlot(slot)} />
              ))}
              {railAudios.map((media) => (
                <View key={media.id} onLayout={reusableItemLayout(media.id)} style={{ width: 72, gap: 4 }}>
                  {/* Named, and opened, as a picture's or a clip's tile is: its details hold its name and its @handle. */}
                  <Pressable accessibilityRole="button" accessibilityLabel={`Open details for ${mediaAccessibleName(media)}`} onPress={() => setReferenceId(media.id)} style={({ pressed }) => ({ gap: 5, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
                    <ReferenceMediaPreview media={media} size={72} />
                    <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{media.displayName}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${mediaAccessibleName(media)}`} onPress={() => removeReference(media)} style={({ pressed }) => ({ minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}>
                    <Text maxFontSizeMultiplier={appTheme.typeScale.control} style={{ color: theme.colors.danger, fontSize: 11, fontWeight: '800' }}>Remove</Text>
                  </Pressable>
                  {preparesSeedanceAssets ? (
                    /* From the tile as well as from the details sheet, as its Remove is. */
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${seedanceAssetActionLabel(media.seedanceAsset ?? null, preparingAssetId === media.id)} for ${mediaAccessibleName(media)}`}
                      accessibilityState={{ disabled: preparingAssetId === media.id }}
                      disabled={preparingAssetId === media.id}
                      onPress={() => (media.seedanceAsset?.status === 'processing' ? onRefreshSeedanceAsset(media.id) : onPrepareSeedanceAsset(media.id))}
                      style={({ pressed }) => ({ minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
                    >
                      <Text numberOfLines={1} style={{ color: media.seedanceAsset?.status === 'failed' ? theme.colors.danger : media.seedanceAsset?.status === 'active' ? theme.colors.image : theme.colors.textSecondary, fontSize: 11, fontWeight: '800' }}>
                        {seedanceAssetTileLabel(media.seedanceAsset ?? null, preparingAssetId === media.id)}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ))}
              {trackInputSlots.map((slot) => (
                <RemixInputSlotTile key={slot.id} slot={slot} disabled={isUploading} progress={slotProgress(slot)} onPress={() => onFillSlot(slot)} />
              ))}
              </ScrollView>
            </View>
            {/* A clip, picked from the add tile or a slot's box, can be stopped. */}
            {upload?.cancellable && (upload.target === 'reference-video' || visualInputSlots.some((slot) => upload.target === inputSlotUploadTarget(slot)))
              ? <UploadCancelButton onPress={onCancelUpload} />
              : null}
            {preparesSeedanceAssets ? (
              <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
                Open a reference to prepare it with Seedance once. Every run then reuses the prepared asset instead of sending the file again.
              </Text>
            ) : null}
            {preparedVoiceLimit > 0 ? (
              <PreparedReferenceIds title="Prepared voice IDs" accessibilityLabel="Prepared voice ID" placeholder="Paste prepared voice ID" items={draft.preparedAudioIds} max={preparedVoiceLimit} onChange={(items) => onChange((current) => ({ ...current, preparedAudioIds: items }))} />
            ) : null}
            {characterLimit > 0 ? (
              <PreparedReferenceIds title="Prepared character IDs" accessibilityLabel="Prepared character ID" placeholder="Paste prepared character ID" items={draft.characterIds} max={characterLimit} onChange={(items) => onChange((current) => ({ ...current, characterIds: items }))} />
            ) : null}
          </View>
        ) : null}

        {subjectSlot ? (
          <View
            testID="video-subjects-group"
            pointerEvents={subjectsLockedByOthers ? 'none' : 'auto'}
            style={{ gap: 8, opacity: subjectsLockedByOthers ? 0.4 : 1 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700' }}>{subjectModeLabel}</Text>
              <Text style={{ color: theme.colors.faint, fontSize: 11, fontWeight: '700' }}>{subjects.length} / {maxSubjects}</Text>
            </View>
            <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 9, paddingRight: 6 }}>
              {subjects.map((subject) => (
                <Pressable key={subject.id} accessibilityRole="button" accessibilityLabel={`Open details for ${subject.displayName}, ${subject.handle}`} onPress={() => setReferenceId(subject.id)} style={({ pressed }) => ({ width: 72, gap: 4, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
                  <SubjectPreview subject={subject} size={72} />
                  <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700', textAlign: 'center' }}>{subject.displayName}</Text>
                </Pressable>
              ))}
              {/* A subject the remix's creator kept to themselves: an empty one, named as the prompt names it. */}
              {subjectInputSlots.map((slot) => (
                <RemixInputSlotTile key={slot.id} slot={slot} disabled={isUploading} progress={slotProgress(slot)} onPress={() => onFillSlot(slot)} />
              ))}
              {/* At the end: a run takes at most three subjects, which always fit beside it. */}
              {subjects.length < maxSubjects ? (
                <CompactRailAddButton label={`Subject ${subjects.length}/${maxSubjects}`} onPress={onAddSubject} disabled={isUploading} progress={upload?.target === 'subject' ? upload : null} />
              ) : null}
            </ScrollView>
            <Text style={{ color: theme.colors.muted, fontSize: 11 }}>
              {`${SUBJECT_IMAGES_PER_NAME.min} to ${SUBJECT_IMAGES_PER_NAME.max} pictures of one person or thing, mentioned in the prompt as @name.`}
            </Text>
          </View>
        ) : null}

        {/* Said only of a model the catalog has described: before its details arrive, every model reads as taking nothing. */}
        {!model || supportsFrames || supportsReusable || subjectSlot ? null : (
          <Text style={{ color: theme.colors.muted, fontSize: 11 }}>This model creates from text without reference media.</Text>
        )}

        <StandbyReferences references={standbyReferences} message={referenceLimitMessage} reason={standbyReason} onRemove={removeReference} />
      </View>

      <ReferenceDetailsOverlay
        media={selectedReference}
        gallery={selectedSubject?.images ?? null}
        noun={selectedSubject ? 'subject' : 'reference'}
        handleUsedInPrompt={draftTextNames(selectedReference?.handle)}
        onClose={() => setReferenceId(null)}
        onRename={renameSelectedReference}
        // A story's prompt is its shots: the single shot's prompt an insert would write into is hidden.
        onUseHandle={selectedReference && !draft.isMultiShot && (selectedSubject !== null || Boolean(selectedReference.handle && runHandles.has(selectedReference.handle)))
          ? (handle) => {
              insertHandleAtCaret(handle, REFERENCE_SHEET_INSERT_FOCUS_DELAY);
              setReferenceId(null);
            }
          : undefined}
        onReplace={selectedReference && draft.references.some((media) => media.id === selectedReference.id)
          ? () => onReplaceReference(selectedReference.id)
          : undefined}
        isReplacing={selectedReference != null && replacingReferenceId === selectedReference.id}
        asset={selectedPreparableReference ? selectedPreparableReference.seedanceAsset ?? null : undefined}
        isPreparingAsset={selectedPreparableReference != null && preparingAssetId === selectedPreparableReference.id}
        onPrepareAsset={selectedPreparableReference ? () => onPrepareSeedanceAsset(selectedPreparableReference.id) : undefined}
        onRefreshAsset={selectedPreparableReference ? () => onRefreshSeedanceAsset(selectedPreparableReference.id) : undefined}
        onRemove={removeSelectedReference}
      />
    </View>
  );
}

function CompactRailAddButton({ label, uploadingLabel = label, icon = 'image', onPress, disabled, progress = null }: {
  label: string;
  /** What an upload in progress is named to a screen reader, when not the label: its kind. */
  uploadingLabel?: string;
  icon?: 'image' | 'video' | 'audio';
  onPress: () => void;
  disabled: boolean;
  /** The upload this button started, whose progress it shows in place of its label. */
  progress?: UploadProgress | null;
}) {
  const theme = useAppTheme();
  const labelStyle: TextStyle = { color: theme.colors.muted, fontSize: 11, fontWeight: '800', lineHeight: 14, textAlign: 'center', fontVariant: ['tabular-nums'] };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={progress ? `Uploading ${uploadingLabel}, ${uploadPercentLabel(progress)}` : `Add ${label}`}
      accessibilityState={{ disabled, busy: Boolean(progress) }}
      disabled={disabled}
      onPress={onPress}
      // At least 80pt, and wider when a larger text size needs it: a label of one long word
      // ("References") has nowhere to wrap, and a fixed width broke it mid-word.
      style={({ pressed }) => ({ minWidth: 80, minHeight: 96, borderRadius: appTheme.radii.md, borderCurve: 'continuous', borderWidth: 1, borderStyle: 'dashed', borderColor: hexWithAlpha(theme.colors.image, 0.38), backgroundColor: hexWithAlpha(theme.colors.image, 0.055), alignItems: 'center', justifyContent: 'center', gap: 7, paddingHorizontal: 6, opacity: progress ? 1 : disabled ? 0.38 : pressed ? appTheme.opacity.pressed : 1 })}
    >
      {progress
        ? <ActivityIndicator color={theme.colors.image} size="small" />
        : icon === 'video' ? <Video size={20} color={theme.colors.video} /> : icon === 'audio' ? <AudioLines size={20} color={theme.colors.motion} /> : <Plus size={21} color={theme.colors.image} />}
      {/* The label keeps its place under an upload's percentage, so a tile a larger text size
          widened keeps its width, and the rail beside it does not shift as an upload starts and ends. */}
      <View>
        <Text numberOfLines={2} maxFontSizeMultiplier={appTheme.typeScale.control} style={[labelStyle, { opacity: progress ? 0 : 1 }]}>{label}</Text>
        {progress ? (
          <Text numberOfLines={1} maxFontSizeMultiplier={appTheme.typeScale.control} style={[labelStyle, { position: 'absolute', top: 0, left: 0, right: 0 }]}>{uploadPercentLabel(progress)}</Text>
        ) : null}
      </View>
    </Pressable>
  );
}

/**
 * A remix's empty slot on a rail (owner, 2026-11-03): an empty box in place of an input the source's
 * creator kept to themselves, titled as the prompt names it (`remixInputSlotTitle`) and saying what it
 * takes (`remixInputSlotAction`). A press picks the remixer's own, and the box shows that upload until
 * the media takes its place. Drawn as the rail's add tile is, so it reads as somewhere to add, at the
 * height of the image rail's pictures there (`compact`) and of the video rail's add tile elsewhere.
 */
function RemixInputSlotTile({ slot, compact = false, disabled, progress = null, onPress }: {
  slot: RemixInputSlot;
  compact?: boolean;
  disabled: boolean;
  /** The upload this box started, whose progress it shows in place of what it asks for. */
  progress?: UploadProgress | null;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  const title = remixInputSlotTitle(slot);
  const action = remixInputSlotAction(slot);
  const textStyle: TextStyle = { fontSize: 11, lineHeight: 14, textAlign: 'center', fontVariant: ['tabular-nums'] };
  return (
    <Pressable
      testID={`remix-input-slot-${slot.id}`}
      accessibilityRole="button"
      accessibilityLabel={progress ? `Uploading ${title}, ${uploadPercentLabel(progress)}` : `${action} for ${title}`}
      accessibilityState={{ disabled, busy: Boolean(progress) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 96,
        minHeight: compact ? 72 : 96,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: hexWithAlpha(theme.colors.image, 0.38),
        backgroundColor: hexWithAlpha(theme.colors.image, 0.055),
        alignItems: 'center',
        justifyContent: 'center',
        gap: 3,
        paddingHorizontal: 6,
        paddingVertical: 6,
        opacity: progress ? 1 : disabled ? 0.38 : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      {progress
        ? <ActivityIndicator color={theme.colors.image} size="small" />
        : slot.kind === 'video' ? <Video size={appTheme.icon.sm} color={theme.colors.video} /> : slot.kind === 'audio' ? <AudioLines size={appTheme.icon.sm} color={theme.colors.motion} /> : <Plus size={appTheme.icon.sm} color={theme.colors.image} />}
      <Text numberOfLines={1} maxFontSizeMultiplier={appTheme.typeScale.control} style={[textStyle, { width: '100%', color: theme.colors.text, fontWeight: '800' }]}>{title}</Text>
      <Text numberOfLines={2} maxFontSizeMultiplier={appTheme.typeScale.control} style={[textStyle, { color: progress ? theme.colors.textSecondary : theme.colors.muted, fontWeight: '700' }]}>
        {progress ? `Uploading ${uploadPercentLabel(progress)}` : action}
      </Text>
    </Pressable>
  );
}

/** Stops a clip's upload: a clip can run to 250 MB, minutes on mobile data. */
function UploadCancelButton({ onPress }: { onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Cancel upload"
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 44, alignSelf: 'flex-start', paddingHorizontal: 14, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: hexWithAlpha(theme.colors.danger, 0.34), alignItems: 'center', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <Text style={{ color: theme.colors.danger, fontSize: 12, fontWeight: '800' }}>Cancel upload</Text>
    </Pressable>
  );
}

/**
 * References a draft keeps that this run does not send: past a slot's max, or of a kind this
 * model or mode takes none of. A model change keeps them, as the web creator does, so they
 * wait here, each with its own Remove, and an excess that blocks Generate says why beside them,
 * as does a setting that keeps them out (a variant that takes none), naming the options that take them.
 */
function StandbyReferences({
  references,
  message,
  reason,
  onRemove,
}: {
  references: MediaDraft[];
  message: string | null;
  /** Why they wait when a setting the creator can change keeps them out; it holds nothing, so it is no alert. */
  reason: string | null;
  onRemove: (media: MediaDraft) => void;
}) {
  if (references.length === 0) return null;
  return (
    <View testID="standby-references" style={{ gap: 8 }}>
      <View style={{ gap: 2 }}>
        <AppText variant="label" color="muted">Not sent with this run</AppText>
        {reason ? <AppText variant="caption" color="muted">{reason}</AppText> : null}
        {message ? <AppText variant="caption" color="amber" accessibilityRole="alert">{message}</AppText> : null}
      </View>
      <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 9, paddingRight: 6 }}>
        {references.map((media) => (
          <View key={media.id} style={{ width: 72, gap: 4 }}>
            <View style={{ opacity: 0.45 }}>
              <ReferenceMediaPreview media={media} size={72} />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Remove ${mediaAccessibleName(media)}`}
              onPress={() => onRemove(media)}
              style={({ pressed }) => ({ minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
            >
              {/* Capped as a control's label is: uncapped, the largest text size broke it mid-word in the 72pt column. */}
              <AppText variant="caption" color="danger">Remove</AppText>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** Web's note for a model that takes no reference images, drawn where the rail would be. */
function PromptOnlyNote({ modelName }: { modelName: string }) {
  const theme = useAppTheme();
  return (
    <View testID="prompt-only-note" style={{ gap: 3 }}>
      <Text style={{ color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>Prompt-only model</Text>
      <Text style={{ color: theme.colors.muted, fontSize: 11, lineHeight: 15 }}>
        {`${modelName} does not accept reference images. Switch models whenever you need identity, product, or style anchors.`}
      </Text>
    </View>
  );
}

function MotionCreatorComposer({
  draft,
  model,
  clipLength,
  promptFocusRequest,
  isEnhancing,
  isUploading,
  promptMessage,
  validationErrors,
  onPromptChange,
  onEnhance,
  enhanceLevel,
  onEnhanceLevelChange,
  canUndoEnhance,
  onUndoEnhance,
  canUseEnhanced,
  onUseEnhanced,
  onChange,
  onUploadCharacter,
  onUploadMotion,
  inputSlots,
  onFillSlot,
  upload,
  onCancelUpload,
  promptNotes,
  onFocus,
  onBlur,
}: {
  draft: MotionCreationDraft;
  model: CreatorCatalogModel | null;
  /**
   * The clip's own length, read as the web's motion page reads it, and said to be under the slot's
   * shortest where the run is held for it (`motionClipLengthReading`); the chip keeps the whole seconds
   * the run is priced on. Read once by the screen, which the parameter sheet's Source duration shares.
   */
  clipLength: ReturnType<typeof motionClipLengthReading>;
  /** Bumped to put the cursor in the prompt, after a refusal of what it says. */
  promptFocusRequest: number;
  isEnhancing: boolean;
  isUploading: boolean;
  promptMessage: string | null;
  validationErrors: string[];
  onPromptChange: (prompt: string) => void;
  onEnhance: () => void;
  enhanceLevel: PromptEnhancementLevel;
  onEnhanceLevelChange: (level: PromptEnhancementLevel) => void;
  canUndoEnhance: boolean;
  onUndoEnhance: () => void;
  canUseEnhanced: boolean;
  onUseEnhanced: () => void;
  onChange: (draft: MotionCreationDraft) => void;
  onUploadCharacter: () => void;
  /** Picks a clip; with one attached, the new one takes its place. */
  onUploadMotion: () => void;
  /** A remix's empty slots for the character and the clip its creator kept to themselves, drawn on their boxes. */
  inputSlots: readonly RemixInputSlot[];
  /** Picks the remixer's own for a slot. */
  onFillSlot: (slot: RemixInputSlot) => void;
  /** An upload in flight, shown on the slot it came from. */
  upload: UploadProgress | null;
  onCancelUpload: () => void;
  promptNotes: PromptEnhancementWarning[];
  onFocus: () => void;
  onBlur: () => void;
}) {
  const enhanceLongWait = useEnhanceLongWait(isEnhancing);
  const [enhanceWriter] = useEnhanceWriterChoice();
  const theme = useAppTheme();
  const promptInputRef = useRef<TextInput>(null);
  useFocusRequest(promptFocusRequest, promptInputRef);
  const [selectedRole, setSelectedRole] = useState<'character' | 'motion' | null>(null);
  const selectedMedia = selectedRole === 'character' ? draft.characterImage : selectedRole === 'motion' ? draft.referenceVideo : null;
  // The lines under the slots, found by what the slots are called (`catalogMotionDraftSlotLabels`):
  // the draft's checks open a line about a slot with its label, as the slot itself is titled. A line
  // goes under the slot whose label it opens with, the longer label where both do, so a line about
  // a "Reference video" is not also the line of a "Reference". Only a slot that holds something has
  // a line: an empty one is asked for by the bar.
  const labels = catalogMotionDraftSlotLabels(draft, model);
  const slotNamedBy = (error: string) => [labels.image, labels.video]
    .filter((label) => error.startsWith(`${label} `))
    .sort((a, b) => b.length - a.length)[0];
  const characterError = draft.characterImage ? validationErrors.find((error) => slotNamedBy(error) === labels.image) : undefined;
  const motionError = draft.referenceVideo ? validationErrors.find((error) => slotNamedBy(error) === labels.video) : undefined;
  const clipUploading = upload?.target === 'motion-clip' && upload.cancellable;
  // The slots the run sends its picture and its clip in, found by kind: Kling 3.0's were plain
  // reference slots until release kling-3-motion-inputs-20261101, beside Kling 2.6's motion-inputs pair.
  const slotKeys = catalogMotionDraftSlotKeys(draft, model);
  const characterSlot = catalogInputSlot(model, draft, slotKeys.image);
  const motionSlot = catalogInputSlot(model, draft, slotKeys.video);
  const supportsCharacter = catalogInputSupported(model, draft, slotKeys.image, true);
  const supportsMotion = catalogInputSupported(model, draft, slotKeys.video, true);
  // A remix's empty slot for the character or the clip, drawn on that input's own box.
  const characterInputSlot = inputSlots.find((slot) => slot.role === 'character_image') ?? null;
  const clipInputSlot = inputSlots.find((slot) => slot.role === 'motion_reference_video') ?? null;

  return (
    <View testID="motion-creator-composer" style={{ gap: 12 }}>
      {supportsCharacter || supportsMotion ? <View testID="motion-required-inputs" style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.motion, 0.18), backgroundColor: theme.colors.panel, padding: 14, gap: 12 }}>
        <View style={{ gap: 3 }}>
          <Text style={{ color: theme.colors.motion, fontSize: 11, fontWeight: '900', letterSpacing: 1, textTransform: 'uppercase' }}>Required inputs</Text>
          <Text style={{ color: theme.colors.muted, fontSize: 11, lineHeight: 15 }}>Choose the character to preserve and the movement to transfer.</Text>
        </View>
        {/* Both are required whatever a slot's min says: a motion run starts with both or not at
            all, as the server's start says (Kling 3.0's slots had a min of 0 until release
            kling-3-motion-inputs-20261101). The panel's title and
            the bar say so; a slot carries no badge, and an empty slot no line of its own. */}
        <View style={{ flexDirection: 'row', gap: 9 }}>
          {supportsCharacter ? (
            <CompactReferenceSlot
              testID="motion-character-slot"
              title={characterInputSlot ? remixInputSlotTitle(characterInputSlot) : characterSlot?.label ?? 'Character image'}
              helper={characterInputSlot ? remixInputSlotAction(characterInputSlot) : 'Who should move?'}
              media={draft.characterImage}
              isUploading={isUploading}
              progress={upload?.target === 'character' ? upload : null}
              onAdd={characterInputSlot ? () => onFillSlot(characterInputSlot) : onUploadCharacter}
              onOpen={() => setSelectedRole('character')}
            />
          ) : null}
          {supportsMotion ? (
            <CompactReferenceSlot
              testID="motion-video-slot"
              title={clipInputSlot ? remixInputSlotTitle(clipInputSlot) : motionSlot?.label ?? 'Motion video'}
              helper={clipInputSlot ? remixInputSlotAction(clipInputSlot) : 'How should they move?'}
              media={draft.referenceVideo}
              isUploading={isUploading}
              progress={upload?.target === 'motion-clip' ? upload : null}
              onAdd={clipInputSlot ? () => onFillSlot(clipInputSlot) : onUploadMotion}
              onOpen={() => setSelectedRole('motion')}
            />
          ) : null}
        </View>
        {/* Drawn only with something to say, so the panel's gap leaves no band under empty slots. */}
        {characterError || motionError || clipLength || clipUploading ? (
          <View style={{ gap: 4 }}>
            {characterError ? <Text accessibilityRole="alert" style={{ color: theme.colors.amber, fontSize: 11, fontWeight: '700' }}>{characterError}</Text> : null}
            {motionError ? <Text accessibilityRole="alert" style={{ color: theme.colors.amber, fontSize: 11, fontWeight: '700' }}>{motionError}</Text> : null}
            {clipLength ? <Text style={{ color: clipLength.heldNote ? theme.colors.amber : theme.colors.textSecondary, fontSize: 11, fontWeight: '700' }}>{`Detected motion length · ${clipLength.heldNote ?? clipLength.reading}`}</Text> : null}
            {clipUploading ? (
              <>
                {/* A replacement uploads behind the attached clip, so its progress is said here too. */}
                {draft.referenceVideo ? <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.textSecondary, fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{`Uploading the new clip · ${uploadPercentLabel(upload)}`}</Text> : null}
                <UploadCancelButton onPress={onCancelUpload} />
              </>
            ) : null}
          </View>
        ) : null}
      </View> : null}

      <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.motion, 0.16), backgroundColor: theme.colors.panel, overflow: 'hidden' }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 15, paddingBottom: 7 }}>
          <Text style={{ color: theme.colors.motion, fontSize: 11, fontWeight: '900', letterSpacing: 1, textTransform: 'uppercase' }}>Optional direction</Text>
        </View>
        <TextInput
          ref={promptInputRef}
          maxLength={MOTION_PROMPT_MAX_LENGTH}
          testID="motion-prompt-input"
          accessibilityLabel="Optional motion prompt"
          value={draft.prompt}
          onChangeText={onPromptChange}
          multiline
          scrollEnabled
          textAlignVertical="top"
          placeholder="Add expression, timing, camera, or framing guidance…"
          placeholderTextColor={theme.colors.faint}
          onFocus={onFocus}
          onBlur={onBlur}
          style={{ height: 128, color: theme.colors.text, fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 22 }}
        />
        <PromptLengthCounter meter={catalogPromptMeters(draft, model).prompt} />
        {promptMessage ? <Text accessibilityRole="alert" style={{ color: theme.colors.danger, fontSize: 12, fontWeight: '700', paddingHorizontal: 16, paddingBottom: 11 }}>{promptMessage}</Text> : null}
        <PromptQualityNotes warnings={promptNotes} />
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: 8 }}>
        <ComposerToolbarButton icon={<Wand2 size={16} color={theme.colors.primary} />} {...enhanceButtonLabels('Enhance', isEnhancing, enhanceLongWait, enhanceWriter)} onPress={onEnhance} disabled={isEnhancing || !draft.prompt.trim()} accent />
      </View>

        <EnhanceControlsRow
          level={enhanceLevel}
          onLevelChange={onEnhanceLevelChange}
          canUndo={canUndoEnhance}
          onUndo={onUndoEnhance}
          canUseEnhanced={canUseEnhanced}
          onUseEnhanced={onUseEnhanced}
          disabled={isEnhancing}
        />

      <ReferenceDetailsOverlay
        media={selectedMedia}
        handleUsedInPrompt={false}
        onClose={() => setSelectedRole(null)}
        onRename={(displayName) => {
          if (!selectedMedia) return;
          if (selectedRole === 'character') onChange({ ...draft, characterImage: renameMediaDraft(selectedMedia, displayName) });
          if (selectedRole === 'motion') onChange({ ...draft, referenceVideo: renameMediaDraft(selectedMedia, displayName) });
        }}
        // The clip is swapped in place: Remove then Add read like a limit ("supports up to 1").
        onReplace={selectedRole === 'motion' ? onUploadMotion : undefined}
        isReplacing={selectedRole === 'motion' && upload?.target === 'motion-clip'}
        onRemove={() => {
          if (selectedRole === 'character') onChange({ ...draft, characterImage: null });
          if (selectedRole === 'motion') onChange({ ...draft, referenceVideo: null });
          setSelectedRole(null);
        }}
      />
      {!model ? <Text style={{ color: theme.colors.muted, fontSize: 11 }}>Loading motion settings…</Text> : null}
    </View>
  );
}

/**
 * The prompt fields' text box: both composers' fields are drawn with it, and the @ menu's measuring
 * copy of the prompt is laid out in it, so the two cannot break their lines apart.
 */
const PROMPT_FIELD_TEXT = { fontSize: 14, lineHeight: 20, paddingHorizontal: 16, paddingTop: 12 } as const;
/** The prompt cards' border: an absolute child is placed inside it, where `onLayout` measures from outside it. */
const PROMPT_CARD_BORDER = 1;

/** The keyboard's top in the window while it is up, else null. */
function readKeyboardTop() {
  if (!Keyboard.isVisible?.()) return null;
  return Keyboard.metrics?.()?.screenY ?? null;
}

/**
 * The prompt's @ menu, drawn over the prompt's card under the line the mention is typed on, or
 * over that line where the card has more room there, as the web's menu is (`CreatorMentionMenu`).
 * It replaced a list drawn under the card (2026-11-10, owner: "in the mobile its really difficult
 * to swipe the list … with the keyboards"), which sat behind the keys.
 *
 * The page scrolls only the caret's line above the keyboard, not the whole card, so the room under
 * the line ends at the keyboard's top: the card is measured in the window (`measureInWindow`)
 * against the keyboard's last frame each time the prompt, the caret, the field's scroll or the
 * keyboard changes (`placePromptMentionMenu`'s `visibleBottom`), through the field's own ref.
 *
 * React Native says nothing of where a field draws its caret, so the menu lays out a hidden copy of
 * the prompt, to the end of the caret's paragraph, in the field's own width, size and line height,
 * finds the line that holds the caret from the lines' lengths (`onTextLayout`), and takes away the
 * field's scroll (`PromptMentionAnchor`). It stays unseen and untouchable until that line and its
 * own height are known, one frame after it opens.
 */
function PromptMentionMenu({
  anchor,
  fieldRef,
  references,
  prompt,
  mention,
  onSelect,
}: {
  anchor: PromptMentionAnchor;
  /** The prompt's field, measured in the window to find the card's place against the keyboard. */
  fieldRef: React.RefObject<TextInput | null>;
  references: MediaDraft[];
  prompt: string;
  mention: ActiveReferenceMention;
  onSelect: (handle: string) => void;
}) {
  const theme = useAppTheme();
  const geometry = usePromptMentionGeometry(anchor);
  const [textLines, setTextLines] = useState<readonly { text: string; y: number; height: number }[] | null>(null);
  const [headerHeight, setHeaderHeight] = useState<number | null>(null);
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);
  const [keyboardTop, setKeyboardTop] = useState<number | null>(readKeyboardTop);
  const [cardWindowTop, setCardWindowTop] = useState<number | null>(null);
  const { query } = mention;
  // The prompt without the mention being typed: a handle typed out in full is that mention,
  // not one the prompt already holds.
  const promptBesideMention = prompt.slice(0, mention.start) + prompt.slice(mention.end);
  const matchLabel = references.length === 1 ? '1 reference' : `${references.length} references`;
  const { field, cardHeight, scrollY } = geometry;
  const textWidth = field ? field.width - PROMPT_FIELD_TEXT.paddingHorizontal * 2 : 0;
  // The last character of the mention, which is on the caret's line.
  const caretLine = textLines && textLines.length > 0 ? textLines[lineIndexAtOffset(textLines, mention.end - 1)] : null;
  const visibleBottom = keyboardTop !== null && cardWindowTop !== null ? keyboardTop - cardWindowTop : null;
  const placement = field && cardHeight !== null && caretLine && headerHeight !== null && bodyHeight !== null
    ? placePromptMentionMenu({
      line: { top: PROMPT_FIELD_TEXT.paddingTop + caretLine.y - scrollY, height: caretLine.height },
      field,
      cardHeight,
      visibleBottom,
      menuHeight: headerHeight + bodyHeight + 2,
    })
    : null;

  useEffect(() => {
    const show = (event: { endCoordinates: { screenY: number } }) => setKeyboardTop(event.endCoordinates.screenY);
    const subscriptions = [
      Keyboard.addListener?.('keyboardDidShow', show),
      Keyboard.addListener?.('keyboardDidChangeFrame', () => setKeyboardTop(readKeyboardTop())),
      Keyboard.addListener?.('keyboardDidHide', () => setKeyboardTop(null)),
    ];
    return () => subscriptions.forEach((subscription) => subscription?.remove());
  }, []);

  // The page moves the card as the keyboard comes and as typing scrolls the caret into view. The
  // field's box starts `field.top` down the card, and the field fills it from its top.
  useEffect(() => {
    const fieldTop = geometry.field?.top;
    const input = fieldRef.current;
    if (fieldTop === undefined || !input?.measureInWindow) return;
    input.measureInWindow((_x, y) => setCardWindowTop(y - fieldTop));
  }, [fieldRef, prompt, mention.end, geometry, keyboardTop]);

  const placedStyle = placement === null
    ? { top: 0 }
    : placement.side === 'below'
      ? { top: placement.top - PROMPT_CARD_BORDER }
      : { bottom: (cardHeight ?? 0) - PROMPT_CARD_BORDER - placement.foot };
  return (
    <>
      {textWidth > 0 ? (
        <Text
          testID="prompt-mention-measure"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          onTextLayout={(event) => {
            const lines = event.nativeEvent.lines.map(({ text, y, height }) => ({ text, y, height }));
            setTextLines(lines);
          }}
          style={{ position: 'absolute', left: 0, top: 0, width: textWidth, opacity: 0, fontSize: PROMPT_FIELD_TEXT.fontSize, lineHeight: PROMPT_FIELD_TEXT.lineHeight }}
        >
          {prompt.slice(0, promptParagraphEnd(prompt, mention.end))}
        </Text>
      ) : null}
      <View
        testID="reference-mention-suggestions"
        accessibilityRole="list"
        accessibilityLabel={`Reference suggestions, ${matchLabel}`}
        pointerEvents={placement ? 'auto' : 'none'}
        style={{
          position: 'absolute',
          left: 10,
          right: 10,
          ...placedStyle,
          maxHeight: placement?.maxHeight ?? undefined,
          opacity: placement ? 1 : 0,
          zIndex: 2,
          borderRadius: appTheme.radii.lg,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: theme.colors.borderStrong,
          backgroundColor: theme.colors.panelSoft,
          boxShadow: theme.shadow.floating.boxShadow,
          overflow: 'hidden',
        }}
      >
        <View
          testID="reference-mention-header"
          onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
          style={{ minHeight: 34, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderBottomWidth: 1, borderBottomColor: theme.colors.border }}
        >
          <Text style={{ color: theme.colors.textSecondary, fontSize: 12, fontWeight: '800' }}>References</Text>
          <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.faint, fontSize: 11, fontWeight: '700' }}>{matchLabel}</Text>
        </View>
        {references.length > 0 ? (
          <ScrollView
            testID="reference-mention-list"
            keyboardShouldPersistTaps="always"
            nestedScrollEnabled
            onContentSizeChange={(_width, height) => setBodyHeight(height)}
            style={{ flexGrow: 0, flexShrink: 1 }}
            contentContainerStyle={{ padding: 4 }}
          >
            {references.map((media) => {
              const handle = media.handle;
              if (!handle) return null;
              // A prompt can name a reference more than once ("@ali walks in, then @ali waves"), so a
              // name it already holds stays a button and inserts again; "In prompt" only says so.
              const used = promptContainsHandle(promptBesideMention, handle);
              return (
                <Pressable
                  key={media.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Insert ${handle}, ${media.displayName}${used ? ', already in the prompt' : ''}`}
                  onPress={() => onSelect(handle)}
                  style={({ pressed }) => ({
                    minHeight: 48,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 10,
                    borderRadius: appTheme.radii.md,
                    borderCurve: 'continuous',
                    backgroundColor: pressed ? theme.colors.pressed : 'transparent',
                  })}
                >
                  <ReferenceMediaPreview media={media} size={34} />
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 13, fontWeight: '800' }}>{media.displayName}</Text>
                    <Text numberOfLines={1} style={{ color: theme.colors.image, fontSize: 12, fontWeight: '700' }}>{handle}</Text>
                  </View>
                  {used ? (
                    <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '800' }}>In prompt</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        ) : (
          <Text
            accessibilityLiveRegion="polite"
            onLayout={(event) => setBodyHeight(event.nativeEvent.layout.height)}
            style={{ color: theme.colors.muted, fontSize: 12, lineHeight: 17, paddingHorizontal: 12, paddingVertical: 12 }}
          >
            {query ? `No named references match “@${query}”.` : 'Add and name a reference to mention it here.'}
          </Text>
        )}
      </View>
    </>
  );
}

const ENHANCEMENT_LEVEL_OPTIONS = [
  { value: 'cinematic', label: 'Full', accessibilityLabel: 'Full enhancement' },
  { value: 'faithful', label: 'Light', accessibilityLabel: 'Light enhancement' },
] as const;

/**
 * Enhancement level + undo, shared by every prompt surface (one per creator
 * composer) so the controls cannot drift apart.
 */
function EnhanceControlsRow({
  level,
  onLevelChange,
  canUndo,
  onUndo,
  canUseEnhanced,
  onUseEnhanced,
  disabled,
  polishes = false,
}: {
  level: PromptEnhancementLevel;
  onLevelChange: (level: PromptEnhancementLevel) => void;
  canUndo: boolean;
  onUndo: () => void;
  /** An answer that came back after its words were rewritten, which a press puts in their place. */
  canUseEnhanced: boolean;
  onUseEnhanced: () => void;
  disabled?: boolean;
  /** The prompt names a reference, so a press polishes around it and no level applies, as on the web. */
  polishes?: boolean;
}) {
  const theme = useAppTheme();
  const [writer, chooseWriter] = useEnhanceWriterChoice();
  // Who writes a press: Fast or an Advanced model, each with its price. Full and Light, beside it,
  // say how much it rewrites.
  const chooseEnhanceWriter = () => showActionSheet({
    title: 'Who writes your Enhance',
    message: 'Advanced models take up to two minutes. If one can’t answer, Fast writes it and the difference is refunded.',
    actions: ENHANCE_WRITER_OPTIONS.map((option) => ({
      label: `${option.label} · ${enhanceWriterPriceLabel(option.id)}${option.id === writer ? ' ✓' : ''}`,
      detail: option.detail,
      onPress: () => chooseWriter(option.id),
    })),
  });
  const writerChip = (
    <SecondaryButton
      label={enhanceWriterLabel(writer)}
      trailingIcon={ChevronDown}
      accessibilityLabel={`Enhance writer, ${enhanceWriterLabel(writer)}, ${enhanceWriterPriceLabel(writer)}`}
      accessibilityHint="Chooses who writes your Enhance"
      onPress={chooseEnhanceWriter}
      disabled={disabled}
    />
  );
  const row = (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
      {polishes ? (
        <Text testID="polish-note" style={{ flex: 1, color: theme.colors.muted, fontSize: 11, lineHeight: 15 }}>
          Your @references stay as written. Polish only adds light visual detail around them.
        </Text>
      ) : (
        <SegmentedControl
          fill={false}
          options={ENHANCEMENT_LEVEL_OPTIONS}
          value={level}
          onChange={onLevelChange}
          disabled={disabled}
        />
      )}
      {writerChip}
      {canUndo ? (
        <SecondaryButton label="Undo" accessibilityLabel="Undo enhancement" onPress={onUndo} />
      ) : null}
    </View>
  );
  // Always wrapped, so the row is not drawn anew when an offer comes and goes.
  return (
    <View style={{ gap: 6 }}>
      {row}
      {canUseEnhanced ? <EnhanceOffer onUse={onUseEnhanced} /> : null}
    </View>
  );
}

/**
 * A late enhancement answer, offered beside the words typed while it was on its way: the prompt's
 * under the controls row, a shot's in the shot editor with that shot. The line says why the
 * answer is beside the words and not in them.
 */
function EnhanceOffer({ onUse }: { onUse: () => void }) {
  const theme = useAppTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <SecondaryButton accent="primary" label="Use enhanced" accessibilityLabel="Use enhanced prompt" onPress={onUse} />
      <Text accessibilityLiveRegion="polite" style={{ flex: 1, color: theme.colors.muted, fontSize: 11, lineHeight: 15 }}>
        Your edits were kept.
      </Text>
    </View>
  );
}

/**
 * A toolbar button under the prompt: Enhance, the accent, across the row (Templates sat beside it
 * until 2026-11-28). A capsule, as the web's are (docs/design/design-mobile.md → Radius): its
 * radius is half its minimum height, so on one line it is a capsule, and when a large text size
 * wraps its label it grows into a rounded rectangle instead of a stadium whose ends cut the words.
 */
function ComposerToolbarButton({ icon, label, accessibilityLabel, onPress, disabled, accent }: { icon: React.ReactNode; label: string; accessibilityLabel?: string; onPress: () => void; disabled?: boolean; accent?: boolean }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: appTheme.touch.default,
        flex: 1,
        borderRadius: appTheme.radii.xl,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: accent ? hexWithAlpha(theme.colors.primary, 0.3) : hexWithAlpha(theme.colors.text, 0.055),
        backgroundColor: accent ? hexWithAlpha(theme.colors.primary, 0.11) : pressed ? theme.colors.pressed : hexWithAlpha(theme.colors.text, 0.025),
        alignItems: 'center',
        justifyContent: 'center',
        flexDirection: 'row',
        gap: 6,
        paddingHorizontal: 12,
        paddingVertical: appTheme.spacing.compact,
        opacity: disabled ? 0.45 : pressed ? appTheme.opacity.pressed : 1,
      })}
    >
      {icon}
      {/* Centred and free to wrap, because a priced label ("Enhance · 2 credits") can take two lines at the
          largest text sizes; capped at the control tier, so a one-word label never breaks mid-word. */}
      <Text maxFontSizeMultiplier={appTheme.typeScale.control} style={{ flexShrink: 1, color: accent ? theme.colors.primary : theme.colors.muted, fontSize: 12, fontWeight: '800', textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

/** What the Reference details sheet draws: the reference, and which of its optional rows it has. */
type ReferenceDetailsContent = {
  media: MediaDraft;
  /** A subject's pictures, drawn in place of the one preview. */
  gallery: MediaDraft[] | null;
  noun: 'reference' | 'subject';
  insertsHandle: boolean;
  replaces: boolean;
  isReplacing: boolean;
  /** The Seedance asset row: absent on a reference that takes none, null before one is prepared. */
  asset: SeedanceAssetMetadata | null | undefined;
  isPreparingAsset: boolean;
};

function sameReferenceDetails(held: ReferenceDetailsContent | null, live: ReferenceDetailsContent) {
  return held !== null
    && held.media === live.media
    && held.gallery === live.gallery
    && held.noun === live.noun
    && held.insertsHandle === live.insertsHandle
    && held.replaces === live.replaces
    && held.isReplacing === live.isReplacing
    && held.asset === live.asset
    && held.isPreparingAsset === live.isPreparingAsset;
}

/**
 * The details sheet's name field, which shows what is typed until it is left.
 *
 * The draft keeps a name without its outer spaces, and never a subject without one, so a field that showed
 * the draft's own took back the space after a word ("Dance loop" came out "Danceloop") and the last letter
 * of a subject's name being replaced.
 *
 * It holds the text itself, under the overlay host, which draws the sheet a commit after the key that
 * changed it: handed down from the sheet's owner, the name went back to what it was before every key, then
 * to the new one, and Android's caret slipped a place at each key inside it (Pixel 9a emulator, 2026-12-28).
 */
function ReferenceNameField({
  name,
  label,
  placeholder,
  onRename,
  onLeave,
}: {
  name: string;
  /** What VoiceOver and TalkBack call the field. */
  label: string;
  placeholder: string;
  onRename: (displayName: string) => void;
  onLeave?: () => void;
}) {
  const theme = useAppTheme();
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <TextInput
      accessibilityLabel={label}
      value={typed ?? name}
      onChangeText={(text) => {
        setTyped(text);
        onRename(text);
      }}
      onBlur={() => {
        setTyped(null);
        onLeave?.();
      }}
      placeholder={placeholder}
      placeholderTextColor={theme.colors.faint}
      style={{ minHeight: 52, borderRadius: appTheme.radii.md, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.surfaceInset, color: theme.colors.text, paddingHorizontal: 14, fontSize: 14, fontWeight: '700' }}
    />
  );
}

/**
 * The sheet a reference tile opens: its preview, its name, and what can be done
 * with it.
 *
 * Through the overlay host, not a `Modal`, because it holds a text field and
 * has to give way to the keyboard. In the app's own window the area below
 * follows the keyboard frame by frame, by its whole height. Inside a Modal on
 * Android that tracker reads nothing, and the most that arrived there on the
 * emulator was React Native's event, once the keyboard had stopped moving and
 * short by the navigation bar. Being an ordinary view, it owns what a Modal
 * gave for free: the entrance and exit, Android's back key, and taking the
 * keyboard from the page as it opens.
 *
 * Under the title the body scrolls. With the keyboard up there is no room for
 * a 300pt preview, the field and the rows below it, so on Android the panel
 * shortens to what is left of the screen and the scroll view keeps the
 * focused field in what remains of it; on iOS the panel stays and the scroll
 * view makes the room itself. On a short phone the tallest shape of the sheet
 * scrolls at rest too, where its last row used to run off the screen.
 */
function ReferenceDetailsOverlay({
  media,
  gallery = null,
  noun = 'reference',
  handleUsedInPrompt,
  onClose,
  onRename,
  onUseHandle,
  onReplace,
  isReplacing,
  asset,
  isPreparingAsset,
  onPrepareAsset,
  onRefreshAsset,
  onRemove,
}: {
  media: MediaDraft | null;
  /** A subject's pictures: the sheet then draws all of them in place of the one preview. */
  gallery?: MediaDraft[] | null;
  noun?: 'reference' | 'subject';
  handleUsedInPrompt: boolean;
  onClose: () => void;
  onRename: (displayName: string) => void;
  onUseHandle?: (handle: string) => void;
  /** Swap the underlying media while keeping the name and @handle. */
  onReplace?: () => void;
  isReplacing?: boolean;
  /** Given (null included) when the reference can be prepared with Seedance; the row is drawn then. */
  asset?: SeedanceAssetMetadata | null;
  isPreparingAsset?: boolean;
  onPrepareAsset?: () => void;
  onRefreshAsset?: () => void;
  onRemove: () => void;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const visible = media !== null;
  // A caller drops the reference the moment the sheet closes, and the rows that
  // hang off it go with it. The panel leaves showing what it was opened with,
  // or it would change height under its own exit.
  const [held, setHeld] = useState<ReferenceDetailsContent | null>(null);
  const live: ReferenceDetailsContent | null = media
    ? { media, gallery, noun, insertsHandle: Boolean(onUseHandle), replaces: Boolean(onReplace), isReplacing: Boolean(isReplacing), asset, isPreparingAsset: Boolean(isPreparingAsset) }
    : null;
  if (live && !sameReferenceDetails(held, live)) setHeld(live);
  const content = live ?? held;

  // The panel takes a touch only once it is a pull. Holding it from its start,
  // as a sheet in a Modal must, costs the body its scrolling on Android: a slow
  // drag that began on the picture went nowhere (Pixel 9a emulator, 2026-10-05).
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible, takesTouchDown: false });
  // A clip's player waits for the sheet to arrive. A player is built on the
  // main thread, which is where this entrance is drawn too, and the Modal this
  // sheet used to be was slid in by the system, which a busy main thread does
  // not slow. Built with the sheet, the player took the start of the 300 ms
  // slide: the sheet was first drawn 67 to 175 ms in on the iPhone simulator
  // and 32 to 197 ms in on the Pixel 9a emulator, part-way up the screen, where
  // with a picture it was drawn from 15 to 56 ms in (films, 2026-10-05).
  const [arrived, setArrived] = useState(false);
  const presentation = useSheetPresentation({
    visible,
    reducedMotion,
    onEntered: () => setArrived(true),
    onExited: () => {
      setHeld(null);
      setArrived(false);
    },
  });
  // An overlay is an ordinary view: unlike a Modal it has no native claim on
  // Android's back key, so it takes one (Modality: always an obvious way out).
  useHardwareBack(visible, onClose);
  const [renameStatus, setRenameStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const renameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The keyboard goes with whatever had it. Opening over the prompt while it
  // is being typed in takes the keyboard from it, as a Modal's window did by
  // taking the focus; left up, the sheet would open already lifted, with the
  // keys still typing into the prompt behind it. Closing puts the sheet's own
  // keyboard away as it leaves rather than after it has gone.
  const wasVisibleRef = useRef(visible);
  useEffect(() => {
    if (wasVisibleRef.current === visible) return;
    wasVisibleRef.current = visible;
    Keyboard.dismiss();
  }, [visible]);

  // Keyed to the reference the sheet shows, which it still shows while it
  // leaves: reset when the caller drops it, the saved line would go from under
  // the field as the exit began and the panel would shorten on its way out.
  const shownId = content?.media.id;
  useEffect(() => {
    setRenameStatus('idle');
    if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
    return () => {
      if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
    };
  }, [shownId]);

  // The overlay is drawn at the app's root, outside the creator's providers, so the sheet hands on
  // what its pictures read: the link renewal, the swept uploads and the picker's own copies.
  const renewLink = useContext(ReferenceLinkRenewal);
  const unavailableReferences = useContext(UnavailableReferences);
  const localPreviews = useContext(LocalReferencePreviews);

  if (!content) return null;
  const shown = content.media;
  const shownUrl = (shown.storagePath ? localPreviews.get(shown.storagePath) : undefined) ?? shown.url;
  const accessibleName = mediaAccessibleName(shown);
  const motion = sheetMotion(drag, presentation);

  const markRenameSaved = () => {
    if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
    setRenameStatus('saved');
  };

  const handleRename = (displayName: string) => {
    onRename(displayName);
    if (renameTimerRef.current) clearTimeout(renameTimerRef.current);
    // An emptied subject keeps the name it has until it is given another: nothing was saved.
    if (content.noun === 'subject' && !displayName.trim()) {
      setRenameStatus('idle');
      return;
    }
    setRenameStatus('saving');
    renameTimerRef.current = setTimeout(() => setRenameStatus('saved'), 650);
  };

  const nounLabel = content.noun === 'subject' ? 'Subject' : 'Reference';

  const confirmRemove = () => {
    void showConfirmDialog({
      title: `Remove ${content.noun}?`,
      message: handleUsedInPrompt && shown.handle
        ? `${accessibleName} and ${shown.handle} will be removed from this draft.`
        : `${accessibleName} will be removed from this draft.`,
      confirmLabel: 'Remove',
      destructive: true,
    }).then((remove) => {
      if (remove) onRemove();
    });
  };

  return (
    <Overlay visible={presentation.rendered}>
      <ReferenceLinkRenewal.Provider value={renewLink}>
      <UnavailableReferences.Provider value={unavailableReferences}>
      <LocalReferencePreviews.Provider value={localPreviews}>
      {/* Answered once: while the exit plays the sheet is still drawn, and a press on it must not land. */}
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1 }}>
        <KeyboardAvoidingArea iosScrollViewAdjustsInsets followsKeyboard={presentation.settled} testID="reference-details-keyboard-area" style={{ justifyContent: 'flex-end' }}>
          <SheetBackdrop drag={drag} style={motion.backdrop} color={hexWithAlpha(theme.dim.color, 0.68 * theme.dim.scale)} onPress={onClose} />
          <SheetPanel {...drag.contentPanHandlers} accessibilityViewIsModal onLayout={presentation.onPanelLayout} style={[{ maxHeight: '88%', borderTopLeftRadius: appTheme.radii.xl, borderCurve: 'continuous', borderTopRightRadius: appTheme.radii.xl, backgroundColor: theme.colors.panel, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 30, gap: 14 }, motion.panel]}>
            <SheetGrabber drag={drag} />
            {/* The title takes a pull as the grabber does, wherever the body is scrolled to. The panel's own
                drag waits for the body to be at its top, and with the keyboard up the body never quite is. */}
            <View {...drag.panHandlers} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: '800' }}>{`${nounLabel} details`}</Text>
              <IconButton icon={CloseGlyph} label={`Close ${content.noun} details`} onPress={onClose} />
            </View>
            {/* `handled`: a press on a row answers with the keyboard up, and a touch on anything else in the body puts the keyboard away. */}
            <KeyboardInsetScrollView {...drag.scrollProps} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 14 }}>
              {content.gallery ? (
                /* A subject is all of its pictures; the sheet draws each, as the model is given each. */
                <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 9 }} testID="subject-details-gallery">
                  {content.gallery.map((image) => <ReferenceMediaPreview key={image.id} media={image} size={132} />)}
                </ScrollView>
              ) : shown.kind === 'audio' ? (
                /* A track has no picture to show: its tile, larger than the rail's. */
                <View style={{ alignItems: 'center' }}>
                  <ReferenceMediaPreview media={shown} size={132} />
                </View>
              ) : (
                /* The whole reference, centred across the sheet: it is what the model is given, so none of it is cropped away. */
                <MediaPreview url={shownUrl} kind={shown.kind === 'video' ? 'video' : 'image'} height={300} radius={appTheme.radii.lg} letterbox playerHeld={!arrived} />
              )}
              <View style={{ gap: 7 }}>
                <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' }}>{`${nounLabel} name`}</Text>
                <ReferenceNameField
                  key={shown.id}
                  name={shown.displayName}
                  label={`${nounLabel} name for ${accessibleName}`}
                  placeholder={`${nounLabel} name`}
                  onRename={handleRename}
                  onLeave={renameStatus === 'saving' ? markRenameSaved : undefined}
                />
                {renameStatus !== 'idle' ? (
                  <Text accessibilityLiveRegion="polite" style={{ color: renameStatus === 'saved' ? theme.colors.image : theme.colors.muted, fontSize: 11, fontWeight: '700' }}>
                    {renameStatus === 'saved' ? 'Saved to draft' : 'Saving…'}
                  </Text>
                ) : null}
              </View>
              {content.asset !== undefined ? (
                <View style={{ gap: 7 }} testID="seedance-asset-row">
                  <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '800', textTransform: 'uppercase' }}>Seedance asset</Text>
                  <Text accessibilityLiveRegion="polite" style={{ color: content.asset?.status === 'failed' ? theme.colors.danger : theme.colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
                    {seedanceAssetStatusLine(content.asset)}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${seedanceAssetActionLabel(content.asset, content.isPreparingAsset)} for ${accessibleName}`}
                    accessibilityState={{ disabled: content.isPreparingAsset }}
                    disabled={content.isPreparingAsset}
                    onPress={content.asset?.status === 'processing' ? onRefreshAsset : onPrepareAsset}
                    style={({ pressed }) => ({ minHeight: 52, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: theme.colors.borderStrong, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, opacity: content.isPreparingAsset ? 0.55 : pressed ? appTheme.opacity.pressed : 1 })}
                  >
                    {content.isPreparingAsset ? <ActivityIndicator size="small" color={theme.colors.text} /> : <Sparkles size={16} color={theme.colors.text} />}
                    <Text style={{ color: theme.colors.text, fontSize: 13, fontWeight: '800' }}>{seedanceAssetActionLabel(content.asset, content.isPreparingAsset)}</Text>
                  </Pressable>
                </View>
              ) : null}
              {shown.handle && content.insertsHandle ? <SecondaryButton label={`Insert ${shown.handle}`} onPress={() => onUseHandle?.(shown.handle!)} /> : null}
              {content.replaces ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Replace ${accessibleName}`}
                  accessibilityState={{ disabled: content.isReplacing }}
                  disabled={content.isReplacing}
                  onPress={onReplace}
                  style={({ pressed }) => ({ minHeight: 52, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: theme.colors.borderStrong, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, opacity: content.isReplacing ? 0.55 : pressed ? appTheme.opacity.pressed : 1 })}
                >
                  {content.isReplacing ? <ActivityIndicator size="small" color={theme.colors.text} /> : <RefreshCw size={16} color={theme.colors.text} />}
                  <Text style={{ color: theme.colors.text, fontSize: 13, fontWeight: '800' }}>
                    {content.isReplacing ? 'Replacing…' : `Replace media${shown.handle ? ` · keeps ${shown.handle}` : ''}`}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${accessibleName}`} onPress={confirmRemove} style={({ pressed }) => ({ minHeight: 52, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: hexWithAlpha(theme.colors.danger, 0.34), alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
                <Trash2 size={17} color={theme.colors.danger} />
                <Text style={{ color: theme.colors.danger, fontSize: 13, fontWeight: '800' }}>{`Remove ${content.noun}`}</Text>
              </Pressable>
            </KeyboardInsetScrollView>
          </SheetPanel>
        </KeyboardAvoidingArea>
      </View>
      </LocalReferencePreviews.Provider>
      </UnavailableReferences.Provider>
      </ReferenceLinkRenewal.Provider>
    </Overlay>
  );
}

/** The persistent bar's row with nothing stacked over it (its `minHeight`). */
const PERSISTENT_BAR_HEIGHT = 72;
/**
 * The tallest blocker over the bar at the default text size, with the 7pt gap: two lines beside the Get
 * credits button, 59pt on the Pixel 9a emulator. The page keeps this room whether a blocker shows or not.
 * Blockers come and go with the quote (the credits blocker drops while a re-quote is pending), and a scroll
 * view keeps its offset when its content grows and pulls it back when it shrinks, so a padding that followed
 * the bar both ways left the last row under the blocker whenever one came back at the end of the page.
 */
const PERSISTENT_BAR_BLOCKER_ROOM = 59;
/** The room left between the page's last row and the bar's stack at the end of the scroll. */
const PERSISTENT_BAR_CLEARANCE = 28;

function CreatorPersistentBar({
  bottom,
  sides,
  onHeightChange,
  summary,
  blocker,
  quoteStatus,
  awaitingInputs = false,
  cost,
  retryLabel = 'Retry quote',
  action,
  disabled,
  onOpenParameters,
  onRetryQuote,
  onAction,
}: {
  bottom: number;
  /**
   * How far the bar stands in from each side of the window, past its own 14: the readable column's
   * margin on a foldable or a tablet held upright (0 on a phone), or beside the result pane the
   * window's left edge and the pane's (`createLayout`).
   */
  sides: { left: number; right: number };
  /** The height of everything the bar stacks, a blocker over it included, each time it is laid out. */
  onHeightChange: (height: number) => void;
  summary: string;
  blocker: string | null;
  quoteStatus: 'idle' | 'pending' | 'ready' | 'error';
  /** No quote is asked for until the inputs it prices are there, so nothing is being calculated. */
  awaitingInputs?: boolean;
  cost: number | null;
  retryLabel?: string;
  action: CreatorBarAction;
  disabled: boolean;
  onOpenParameters: () => void;
  onRetryQuote: () => void;
  onAction: () => void;
}) {
  const theme = useAppTheme();
  const generateLabel = quoteStatus === 'pending' || quoteStatus === 'idle'
    ? awaitingInputs ? 'Generate' : 'Calculating…'
    : quoteStatus === 'ready'
      // Shared with the workspace's Try again / Generate again, so the same
      // spend is never announced two different ways — and so "1 credits"
      // cannot come back.
      ? withCreditCost('Generate', cost ?? 0)
      : retryLabel;
  const actionLabel = action === 'result'
    ? 'View result'
    : action === 'progress'
      ? 'View progress'
      // Beside the result pane, which shows the run: the button waits, saying what it is doing.
      : action === 'running' ? 'Generating…' : generateLabel;
  const actionDisabled = disabled && !(action === 'generate' && quoteStatus === 'error');
  return (
    <View testID="creator-persistent-bar" pointerEvents="box-none" onLayout={(event) => onHeightChange(Math.ceil(event.nativeEvent.layout.height))} style={{ position: 'absolute', left: 14 + sides.left, right: 14 + sides.right, bottom, zIndex: 8, gap: 7 }}>
      {blocker ? (
        <View testID="creator-contextual-blocker" accessibilityRole="alert" style={{ minHeight: 40, borderRadius: appTheme.radii.lg, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.amber, 0.28), backgroundColor: theme.colors.panelSoft, paddingHorizontal: 12, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ width: 7, height: 7, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.amber }} />
          <Text numberOfLines={2} style={{ flex: 1, color: theme.colors.textSecondary, fontSize: 11, fontWeight: '700', lineHeight: 15 }}>{blocker}</Text>
          {/* The creator stack has no tab bar and no balance in its header, so this was a dead end;
              the web shows "Top Up Credits" here. */}
          {blocker.startsWith('Insufficient credits') ? <GetCreditsButton onPress={() => router.push('/(tabs)/pricing' as never)} /> : null}
        </View>
      ) : null}
      <View style={{ minHeight: PERSISTENT_BAR_HEIGHT, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.panel, padding: 8, flexDirection: 'row', alignItems: 'center', gap: 8, boxShadow: theme.shadow.floating.boxShadow }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Generation parameters. ${summary}`}
          onPress={onOpenParameters}
          style={({ pressed }) => ({ minHeight: 54, flex: 0.9, borderRadius: appTheme.radii.pill, backgroundColor: pressed ? theme.colors.pressed : theme.colors.surfaceStrong, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, opacity: pressed ? appTheme.opacity.pressed : 1 })}
        >
          <Settings2 size={16} color={theme.colors.textSecondary} />
          <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>{summary}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: actionDisabled }}
          disabled={actionDisabled}
          onPress={action === 'generate' && quoteStatus === 'error' ? onRetryQuote : onAction}
          style={({ pressed }) => ({ minHeight: 54, flex: 1.2, borderRadius: appTheme.radii.pill, backgroundColor: actionDisabled ? theme.colors.surfaceStrong : theme.colors.primaryFill, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', opacity: actionDisabled ? 0.58 : pressed ? appTheme.opacity.pressed : 1 })}
        >
          <Text accessibilityLiveRegion="polite" numberOfLines={1} style={{ color: actionDisabled ? theme.colors.muted : theme.colors.onPrimary, fontSize: 12, fontWeight: '900' }}>{actionLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/** The way from a credits blocker to the pricing page, on the bar and in the parameter sheet alike. */
function GetCreditsButton({ onPress }: { onPress: () => void }) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Get credits"
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => ({ minHeight: 32, paddingHorizontal: 10, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.primaryFill, alignItems: 'center', justifyContent: 'center', opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <Text style={{ color: theme.colors.onPrimary, fontSize: 11, fontWeight: '900' }}>Get credits</Text>
    </Pressable>
  );
}

/**
 * The sheet a creation screen's model chip opens: a search field over the
 * list of models.
 *
 * Through the overlay host, not a `Modal`, because it holds a text field. As a
 * Modal it had nothing that gave way to the keyboard on either platform: the
 * field near its top stayed in view, but the list ran on behind the keys, and
 * its last three rows of sixteen could not be scrolled above them (Pixel 9a
 * emulator and iPhone simulator, 2026-10-05). A search that left more rows
 * than fitted above the keys hid the rest the same way.
 *
 * In the app's own window the area below follows the keyboard. On Android it
 * shortens, the panel is 78% of what is left and the list ends above the keys;
 * on iOS the panel stays and the list makes the room itself. Being an ordinary
 * view, the sheet owns what a Modal gave for free: its entrance and exit,
 * Android's back key, and taking the keyboard from the page as it opens.
 */
function SearchableModelPickerSheet({
  visible,
  items,
  value,
  onClose,
  onChange,
  loading,
  pendingId = null,
  error,
  onRetry,
  pricing,
}: {
  visible: boolean;
  loading?: boolean;
  /** A model whose details are loading before the pick lands: its row turns, and no other takes a press. */
  pendingId?: string | null;
  error?: string;
  onRetry?: () => void;
  pricing: ModelListPricing;
  items: ModelCatalogSummary[];
  value: string;
  onClose: () => void;
  onChange: (modelId: string) => void;
}) {
  const theme = useAppTheme();
  const [query, setQuery] = useState('');
  // Null while no one has pressed the fold: it then opens as the model in use asks (`olderVersionsOpenFor`).
  const [olderOpen, setOlderOpen] = useState<boolean | null>(null);
  const listRef = useRef<ScrollView>(null);
  // From a press that opens the fold until its rows are laid out.
  const olderToShow = useRef(false);
  const reducedMotion = useReducedMotion();
  // The panel takes a touch only once it is a pull. Held from its start, as a
  // sheet in a Modal must, the touch is taken from the list on Android at the
  // finger's next movement (see `takesTouchDown`).
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible, takesTouchDown: false });
  const presentation = useSheetPresentation({
    visible,
    reducedMotion,
    // The search goes once the sheet has gone. Cleared as it closed, the list
    // would grow back to every model under its own exit. A Modal's `onDismiss`
    // did this on iOS only: on Android the picker reopened on its last search.
    // The fold goes back with it, for the same reason.
    onExited: () => {
      setQuery('');
      setOlderOpen(null);
    },
  });
  // An overlay is an ordinary view: unlike a Modal it has no native claim on
  // Android's back key, so it takes one (Modality: always an obvious way out).
  useHardwareBack(visible, onClose);

  // The keyboard goes with whatever had it. Opening over the prompt while it
  // is being typed in takes the keyboard from it, as a Modal's window did by
  // taking the focus; left up, the sheet would open already shortened, with
  // the keys still typing into the prompt behind it. Closing puts the search
  // field's keyboard away as the sheet leaves rather than after it has gone.
  const wasVisibleRef = useRef(visible);
  useEffect(() => {
    if (wasVisibleRef.current === visible) return;
    wasVisibleRef.current = visible;
    Keyboard.dismiss();
  }, [visible]);

  /** A search shows from its first result, wherever the list was scrolled to. */
  const search = (text: string) => {
    setQuery(text);
    listRef.current?.scrollTo({ y: 0, animated: false });
  };
  const normalizedQuery = query.trim().toLowerCase();
  const filteredItems = useMemo(
    () => items.filter((item) => !normalizedQuery || modelSearchText(item).includes(normalizedQuery)),
    [items, normalizedQuery],
  );
  const olderShown = olderOpen ?? olderVersionsOpenFor(items, value);
  // A search is one flat list, older versions among its results.
  const sections = useMemo((): ModelListSection<ModelCatalogSummary>[] => (
    !normalizedQuery ? modelListSections(items) : filteredItems.length > 0 ? [{ part: 'all', title: null, models: filteredItems }] : []
  ), [filteredItems, items, normalizedQuery]);
  const prices = useModelListPrices({
    visible,
    settled: presentation.settled,
    modelIds: sections.flatMap((section) => section.part === 'older' && !olderShown ? [] : section.models.map((model) => model.id)),
    selectedId: value,
    pricing,
  });
  const motion = sheetMotion(drag, presentation);

  return (
    <Overlay visible={presentation.rendered}>
      {/* Answered once: while the exit plays the sheet is still drawn, and a press on it must not land. */}
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1 }}>
        <KeyboardAvoidingArea iosScrollViewAdjustsInsets followsKeyboard={presentation.settled} testID="model-picker-keyboard-area" style={{ justifyContent: 'flex-end' }}>
          <SheetBackdrop drag={drag} style={motion.backdrop} color={hexWithAlpha(theme.dim.color, 0.7 * theme.dim.scale)} onPress={onClose} />
          <SheetPanel {...drag.contentPanHandlers} accessibilityViewIsModal onLayout={presentation.onPanelLayout} style={[{ height: '78%', borderTopLeftRadius: appTheme.radii.xl, borderCurve: 'continuous', borderTopRightRadius: appTheme.radii.xl, backgroundColor: theme.colors.panel, paddingHorizontal: 20, paddingTop: 6, paddingBottom: 20, gap: 12 }, motion.panel]}>
            <SheetGrabber drag={drag} />
            {/* The title takes a pull as the grabber does, wherever the list is scrolled to. The panel's own
                drag waits for the list to be at its top, so a pull from here did nothing once it had scrolled. */}
            <View {...drag.panHandlers} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <Text style={{ flex: 1, color: theme.colors.text, fontSize: 21, fontWeight: '800' }}>Choose model</Text>
              <IconButton icon={CloseGlyph} label="Close model picker" onPress={onClose} />
            </View>
            <View style={{ minHeight: 52, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.surfaceInset, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
              <Search size={18} color={theme.colors.muted} />
              <OverlayTextInput accessibilityLabel="Search model names" value={query} onChangeText={search} placeholder="Search models" placeholderTextColor={theme.colors.faint} autoCapitalize="none" autoCorrect={false} spellCheck={false} returnKeyType="search" clearButtonMode="while-editing" style={{ flex: 1, color: theme.colors.text, fontSize: 14, paddingVertical: 12 }} />
            </View>
            {/* `handled`: a press on a model answers with the keyboard up, and a touch on anything else in the list puts the keyboard away. */}
            <KeyboardInsetScrollView ref={listRef} testID="model-picker-list" {...drag.scrollProps} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingBottom: 28 }}>
              <ModelList
                sections={sections}
                selectedId={value}
                pendingId={pendingId}
                prices={prices}
                olderOpen={olderShown}
                onToggleOlder={() => {
                  olderToShow.current = !olderShown;
                  setOlderOpen(!olderShown);
                }}
                onOlderLayout={(top) => {
                  // The fold ends the list, so its rows open below what shows: the list goes to them.
                  if (!olderToShow.current) return;
                  olderToShow.current = false;
                  listRef.current?.scrollTo({ y: top, animated: !reducedMotion });
                }}
                onPick={(modelId) => {
                  // Held as it is drawn: the pick changes the model in use, and the fold must not close under the sheet's exit.
                  setOlderOpen(olderShown);
                  onChange(modelId);
                }}
              />
              {loading ? <Text accessibilityRole="text" style={{ color: theme.colors.muted, paddingVertical: 12 }}>Loading models…</Text> : null}
              {error ? <Pressable accessibilityRole="button" onPress={onRetry} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: theme.colors.text }}>{error} Tap to retry.</Text></Pressable> : null}
              {!loading && !error && filteredItems.length === 0 ? <Text style={{ color: theme.colors.muted, textAlign: 'center', paddingVertical: 28 }}>No models found.</Text> : null}
            </KeyboardInsetScrollView>
          </SheetPanel>
        </KeyboardAvoidingArea>
      </View>
    </Overlay>
  );
}

function CreatorParameterSheet({
  visible,
  bottomInset,
  catalog,
  model,
  draft,
  quoteStatus,
  awaitingInputs = false,
  cost,
  availableCredits,
  blocker,
  retryLabel = 'Retry quote',
  hiddenControlKeys = [],
  sourceLength,
  onClose,
  onRetryQuote,
  onGetCredits,
  onChange,
  onGenerate,
  generateDisabled,
}: {
  visible: boolean;
  bottomInset: number;
  catalog: GenerationModelCatalog | null;
  model: ReturnType<typeof getCatalogModels>[number] | null;
  draft: CreationDraft;
  quoteStatus: 'idle' | 'pending' | 'ready' | 'error';
  /** No quote is asked for until the inputs it prices are there. */
  awaitingInputs?: boolean;
  cost: number | null;
  availableCredits: number | null;
  blocker: string | null;
  retryLabel?: string;
  hiddenControlKeys?: readonly string[];
  /** A motion run's clip length as read ("2.1s", `motionClipLengthReading`), or null with no clip. */
  sourceLength?: string | null;
  onClose: () => void;
  onRetryQuote: () => void;
  /** Leaves the sheet for the pricing page; the bar offers the same from its credits blocker. */
  onGetCredits: () => void;
  onChange: (draft: CreationDraft) => void;
  onGenerate: () => void;
  generateDisabled: boolean;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  // Still a Modal, so its panel keeps taking a touch-down that nothing below it wanted (see
  // `takesTouchDown`, and what that costs a list on Android: a slow drag that begins on a label or in
  // a gap of this one scrolls nothing. Pixel 9a emulator, 2026-10-07; not what this change is for).
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible });
  const quoteLabel = quoteStatus === 'ready'
    ? formatCreditCost(cost ?? 0)
    : quoteStatus === 'error' ? 'Unavailable' : awaitingInputs ? 'Needs both inputs' : 'Calculating…';
  // Grouped as every balance is, and counted as formatCreditCost counts: a balance of 1 read "1 credits".
  const balanceLabel = typeof availableCredits === 'number'
    ? formatCreditCost(availableCredits).replace(/^\S+/, formatCreditAmount(availableCredits))
    : 'Unavailable';
  return (
    <Modal visible={visible} transparent statusBarTranslucent animationType={reducedMotion ? 'none' : 'slide'} onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <SheetBackdrop drag={drag} color={hexWithAlpha(theme.dim.color, 0.7 * theme.dim.scale)} onPress={onClose} />
        <SheetPanel {...drag.contentPanHandlers} testID="creator-parameter-sheet" accessibilityViewIsModal style={[{ maxHeight: '88%', borderTopLeftRadius: appTheme.radii.xl, borderCurve: 'continuous', borderTopRightRadius: appTheme.radii.xl, backgroundColor: theme.colors.panel, paddingTop: 6, paddingBottom: bottomInset + 12 }, drag.dragStyle]}>
          <SheetGrabber drag={drag} />
          {/* The title takes a pull as the grabber does, wherever the list is scrolled to. The panel's own
              drag waits for the list to be at its top, so a pull from here did nothing once it had scrolled. */}
          <View {...drag.panHandlers} style={{ paddingHorizontal: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: theme.colors.text, fontSize: 21, fontWeight: '800' }}>Generation parameters</Text>
              <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 12 }}>{model?.displayName ?? `${TOOL_META[draft.tool].title} settings`}</Text>
            </View>
            <IconButton icon={CloseGlyph} label="Close generation parameters" onPress={onClose} />
          </View>
          <ScrollView {...drag.scrollProps} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 20, gap: 18 }}>
            {!catalog || !model ? (
              <View style={{ minHeight: 100, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                <ActivityIndicator color={theme.colors.image} />
                <Text style={{ color: theme.colors.muted }}>Loading parameters…</Text>
              </View>
            ) : (
              <>
                <CatalogEssentialControls model={model} draft={draft} onChange={onChange} hiddenControlKeys={hiddenControlKeys} />
                {draft.tool === 'motion' ? (
                  <OptionRow title="Source duration">
                    <ReadOnlyParameterValue value={sourceLength ? `${sourceLength} from motion video` : 'Add motion video'} />
                  </OptionRow>
                ) : null}
                <View style={{ height: 1, backgroundColor: theme.colors.border }} />
                {draft.tool === 'image' && !model.controls.some((control) => control.key === 'outputFormat') ? (
                  <OptionRow title="Output format">
                    <ReadOnlyParameterValue value={draft.outputFormat.toUpperCase()} />
                  </OptionRow>
                ) : null}
                <CatalogAdvancedControls model={model} draft={draft} onChange={onChange} hiddenControlKeys={hiddenControlKeys} />
              </>
            )}
            {blocker ? (
              <View testID="parameter-sheet-blocker" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text accessibilityRole="alert" style={{ flex: 1, color: theme.colors.danger, fontSize: 12, fontWeight: '700', lineHeight: 17 }}>{blocker}</Text>
                {/* The bar's way out of a short balance, here too: this sheet's Generate is disabled by it. */}
                {blocker.startsWith('Insufficient credits') ? <GetCreditsButton onPress={onGetCredits} /> : null}
              </View>
            ) : null}
          </ScrollView>
          <View style={{ paddingHorizontal: 20, paddingTop: 12, borderTopWidth: 1, borderTopColor: theme.colors.border, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: theme.colors.muted, fontSize: 12, fontWeight: '700' }}>Live quote</Text>
              <Text accessibilityLiveRegion="polite" style={{ color: quoteStatus === 'error' ? theme.colors.danger : theme.colors.text, fontSize: 13, fontWeight: '800' }}>{quoteLabel}</Text>
            </View>
            <View
              accessibilityRole="text"
              accessibilityLabel={`Available balance, ${balanceLabel}`}
              style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
            >
              <Text style={{ color: theme.colors.muted, fontSize: 12, fontWeight: '700' }}>Available balance</Text>
              <Text style={{ color: theme.colors.textSecondary, fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{balanceLabel}</Text>
            </View>
            <PrimaryButton
              label={quoteStatus === 'ready' ? withCreditCost('Generate', cost ?? 0) : quoteStatus === 'error' ? retryLabel : awaitingInputs ? 'Generate' : quoteLabel}
              onPress={quoteStatus === 'error' ? onRetryQuote : onGenerate}
              disabled={quoteStatus === 'error' ? false : generateDisabled}
            />
          </View>
        </SheetPanel>
      </View>
    </Modal>
  );
}

/**
 * Seconds since `startedAt`, ticking while the run is live and `null` when it
 * is not. One interval, cleared the moment the wait ends — the workspace stays
 * mounted after the run finishes, so a timer keyed on mount would never stop.
 */
function useGenerationElapsedSeconds(startedAt: number | null) {
  const [elapsed, setElapsed] = useState<number | null>(null);

  useEffect(() => {
    if (startedAt === null) {
      setElapsed(null);
      return;
    }
    const read = () => setElapsed(Math.max(0, (Date.now() - startedAt) / 1000));
    read();
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  return elapsed;
}

/** Where a run is drawn beside the page on an expanded window (`createLayout`), rather than over it. */
interface GenerationResultPane {
  /** The pane's width, against the window's right edge, its ground under the right inset included. */
  width: number;
  /** The window's right inset (W8), which the pane's content keeps clear of. 0 without one. */
  rightInset: number;
  /** Where the page's content starts under the status bar: the pane's heading stands level with the page's. */
  topPadding: number;
  bottomInset: number;
  /** The pane's height inside the safe area, from its top padding down: the result is drawn as tall as it allows (`createResultMediaHeight`). */
  height: number;
}

/**
 * A run of the creator, while it goes and once it has ended.
 *
 * On one pane (a phone, a medium window) it is drawn over the page, full screen: Generate opens
 * it, and its ✕ puts it away until the bar's View progress or View result opens it again. On an
 * expanded window it is drawn in a pane of its own beside the page (`pane`), always in view, in
 * the same views chosen in the same order (`generationRunView`). There it has nothing to put
 * away and no page to go back to, so it drops the ✕ and the buttons that only hide the run or
 * clear it, and what it shows stays until the next run, which the Generate bar beside it starts.
 * Before this tool has run, the pane says where the result will land.
 *
 * The component stays mounted at its place in the page through a fold, an unfold or a turn, so
 * the output on screen and the wait's clock carry over between the two. A run open over the page
 * moves into the pane when the window widens, and comes back over the page when it narrows.
 */
function GenerationWorkspace({
  visible,
  pane = null,
  hasRun = false,
  tool,
  status,
  isGenerating,
  outputUrl,
  outputUrls,
  generationId,
  settingsSummary,
  startedAt,
  retryCost,
  retryHeld = false,
  refusalAction = null,
  notice = null,
  error,
  pollingInterrupted,
  onResumePolling,
  attemptUnconfirmed,
  onCheckAttempt,
  onStartNewRun,
  onMinimize,
  onOpenAlerts,
  onRetry,
  onBack,
  onPost,
  onShare,
  onReport,
  onCreateAnother,
  onPublishingChange,
}: {
  /** The run is open over the page (one pane). */
  visible: boolean;
  /** Beside the page, on an expanded window: the run is drawn here and never over the page, whatever `visible` says. */
  pane?: GenerationResultPane | null;
  /** This tool has a run to show. Read with a pane only: without a run it says where the result will land. */
  hasRun?: boolean;
  tool: CreatorToolId;
  status: GenerationStatusResponse | null;
  isGenerating: boolean;
  /** The primary output: the one Post to feed publishes. */
  outputUrl: string | null;
  /** Every output, the primary first; a run that made several is paged through here. */
  outputUrls: string[];
  generationId: string | null;
  settingsSummary: string;
  /** When the run started, so minimizing and returning does not restart the clock. */
  startedAt: number | null;
  /** What another run of the same draft costs, or null while the quote is unsettled. */
  retryCost: number | null;
  /** The same draft would be refused again as it was (an app out of date for it): no Try again. */
  retryHeld?: boolean;
  /**
   * What to do first about a start the server refused outright, where sending it again would
   * only be refused again (Edit prompt, Get credits, …); Try again stays, second.
   */
  refusalAction?: { label: string; onPress: () => void } | null;
  /** A line under the failure, such as the credits a failed run's settlement returned. */
  notice?: string | null;
  error: string | null | undefined;
  pollingInterrupted: boolean;
  onResumePolling: () => void;
  /** A start whose response was lost: checking replays it under its key; a new run is a separate choice. */
  attemptUnconfirmed: boolean;
  onCheckAttempt: () => void;
  onStartNewRun: () => void;
  onMinimize: () => void;
  onOpenAlerts: () => void;
  onRetry: () => void;
  onBack: () => void;
  onPost: () => void;
  /** Posts the creation, then opens the share sheet on its public link. */
  onShare: () => void;
  /** Sends the result to the safety team, after asking: open to a guest, whose own run it is. */
  onReport: () => void;
  onCreateAnother: () => void;
  /** Told while the pane's publish card is sending its post, so no run starts under it. */
  onPublishingChange?: (publishing: boolean) => void;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const safeAreaInsets = useSafeAreaInsets();
  // The run's page sits in the readable column on a foldable or a tablet, the
  // result's frame with it; its header bar keeps the window's width. Both keep
  // clear of the window's side insets (W8): over the page it spans the window.
  const column = useReadableColumn();
  const sides = useScreenSideInsets();
  const succeeded = Boolean(outputUrl);
  const outputs = outputUrls.length > 0 ? outputUrls : outputUrl ? [outputUrl] : [];
  // Which output is on screen, kept for this run's outputs only: the next run opens on its primary.
  const outputsKey = outputs.join('\n');
  const [shownOutput, setShownOutput] = useState({ outputsKey, index: 0 });
  const shownIndex = shownOutput.outputsKey === outputsKey ? Math.min(shownOutput.index, Math.max(0, outputs.length - 1)) : 0;
  const shownUrl = outputs[shownIndex] ?? outputUrl;
  const showOutput = (index: number) => setShownOutput({ outputsKey, index });
  const view = generationRunView({
    hasOutput: succeeded,
    statusFailed: status?.status === 'failed',
    isGenerating,
    hasError: Boolean(error),
    pollingInterrupted,
    attemptUnconfirmed,
  });
  const medium = tool === 'image' ? 'image' : tool === 'video' ? 'video' : 'motion video';
  const previewKind = tool === 'image' ? 'image' : 'video';
  // On screen: open over the page, or in the pane with a run to show.
  const shown = pane ? hasRun : visible;
  // A start that could not be confirmed is not a live run, whether or not its
  // message is still showing, so the clock stops for it too.
  const waiting = shown && view === 'waiting';
  const elapsedSeconds = useGenerationElapsedSeconds(waiting ? startedAt : null);
  // In the pane the views fill what it has; over the page they stand at least a phone's screen tall.
  const inPane = pane !== null;
  // A run that ends beside the page is said: the creator may be at work in the page, and the pane
  // takes no focus. Only the end of a wait is said, not a run the pane takes over when the window
  // widens, and nothing is said over the page, where the person is watching the run.
  const lastPaneView = useRef<GenerationRunView | null>(null);
  const paneRunView = inPane && hasRun ? view : null;
  useEffect(() => {
    const before = lastPaneView.current;
    lastPaneView.current = paneRunView;
    if (before !== 'waiting') return;
    if (paneRunView === 'result') announceQueued(`Your ${medium} is ready.`);
    else if (paneRunView === 'failed') announceQueued(`We couldn’t create this ${medium}.`);
  }, [paneRunView, medium]);
  const waitPhase = generationWaitPhase(status?.status, status?.queued);
  const waitTitle = generationWaitTitle(waitPhase, medium, generationQueueAhead(status?.queuePosition));
  const waitDetail = generationWaitDetail(waitPhase, elapsedSeconds);
  // The time as the clock last read it: the tick that moves the elapsed line
  // moves the estimate too, and render never asks for the time itself.
  const waitNowMs = startedAt !== null && elapsedSeconds !== null ? startedAt + elapsedSeconds * 1000 : null;
  const waitTiming = readGenerationWaitTiming(status?.timing);
  const waitCountdown = generationWaitCountdownLabel(waitTiming, waitNowMs);
  const waitPercent = generationWaitProgressPercent(waitTiming, waitNowMs);
  const title = view === 'result'
    ? `Your ${medium}`
    : view === 'interrupted'
      ? 'Generation is still running'
      : view === 'unconfirmed' ? 'Generation not confirmed' : view === 'failed' ? 'Generation failed' : `Creating ${medium}`;
  // The whole result, whatever its shape: cropping it to fill
  // would hide part of what was just made.
  const resultMedia = (mediaHeight: number) => (
    <MediaPreview url={shownUrl ?? outputUrl} kind={previewKind} height={mediaHeight} radius={appTheme.radii.xl} nativeControls={previewKind === 'video'} letterbox />
  );
  // `besideCard`: the row may wrap in the narrow column a result has beside the publish card. A
  // phone's row, and a pane's without the card, is one line as it always was.
  const resultPager = (besideCard: boolean) => (outputs.length > 1 ? (
        // A run can return several options (Grok Imagine); each is kept, and Post to feed
        // publishes the first, as the web creator says.
        <View testID="result-output-pager" style={{ flexDirection: 'row', ...(besideCard ? { flexWrap: 'wrap' as const } : null), alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          {/* Words rather than chevrons: a left chevron is the app's Back glyph. */}
          <SecondaryButton
            label="Previous"
            accessibilityLabel="Previous output"
            disabled={shownIndex === 0}
            onPress={() => showOutput(shownIndex - 1)}
          />
          <Text accessibilityLiveRegion="polite" style={{ minWidth: 64, textAlign: 'center', color: theme.colors.textSecondary, fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
            {`${shownIndex + 1} of ${outputs.length}`}
          </Text>
          <SecondaryButton
            label="Next"
            accessibilityLabel="Next output"
            disabled={shownIndex >= outputs.length - 1}
            onPress={() => showOutput(shownIndex + 1)}
          />
        </View>
  ) : null);
  // `offersPost`: Post to feed and Share, which open the composer. The pane's publish card stands
  // in for both, and holds Generate again while its post is on its way.
  const resultActions = ({ offersPost, held }: { offersPost: boolean; held: boolean }) => (
      <View style={{ gap: 10 }}>
        {offersPost && generationId ? <PrimaryButton label="Post to feed" onPress={onPost} /> : null}
        {offersPost && generationId ? <SecondaryButton label="Share" onPress={onShare} /> : null}
        {/* Generative AI asks for controls like Edit, Undo, Retry or
            Adjust *near* generated content — the result had none, so
            running the same draft again meant leaving this view first.
            Priced, because it spends the same credits Generate does. */}
        <SecondaryButton label={withCreditCost('Generate again', retryCost)} disabled={held} onPress={onRetry} />
        {/* Beside the page there is no creator to go back to: the result stays until the next run. */}
        {inPane ? null : <SecondaryButton label="Back to creator" onPress={onCreateAnother} />}
        <SecondaryButton label="Open Alerts" onPress={onOpenAlerts} />
        {/* Reporting an offensive result without leaving it: before this
            it lived only in the library reel, which a guest could not
            open, so a guest who generated had no way to flag one (02-2). */}
        {generationId ? (
          <SecondaryButton
            label="Report AI output"
            accessibilityHint="Sends this result to the safety team"
            onPress={onReport}
          />
        ) : null}
      </View>
  );
  const runView = view === 'result' && outputUrl ? (
    <>
      {resultMedia(pane ? createResultMediaHeight(pane.height, outputs.length > 1) : 480)}
      {resultPager(false)}
      {resultActions({ offersPost: true, held: false })}
    </>
  ) : view === 'interrupted' ? (
    <View style={inPane ? { flex: 1, justifyContent: 'center', gap: 18 } : { flex: 1, minHeight: 560, justifyContent: 'center', gap: 18 }}>
      <View style={{ height: 310, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.amber, 0.24), backgroundColor: theme.colors.panel, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28 }}>
        <View style={{ width: 64, height: 64, borderRadius: appTheme.radii.pill, backgroundColor: hexWithAlpha(theme.colors.amber, 0.12), alignItems: 'center', justifyContent: 'center' }}>
          <Sparkles size={28} color={theme.colors.amber} />
        </View>
        <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center' }}>Progress check interrupted</Text>
        <Text accessibilityRole="alert" selectable style={{ color: theme.colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' }}>
          {error || 'The generation may still be running. Check its existing job instead of starting another one.'}
        </Text>
      </View>
      <PrimaryButton label="Retry status check" onPress={onResumePolling} />
      {inPane ? null : <SecondaryButton label="Back to creator" onPress={onMinimize} />}
    </View>
  ) : view === 'unconfirmed' ? (
    <View style={inPane ? { flex: 1, justifyContent: 'center', gap: 18 } : { flex: 1, minHeight: 560, justifyContent: 'center', gap: 18 }}>
      <View style={{ height: 310, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.panel, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28 }}>
        <View style={{ width: 64, height: 64, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.surfaceStrong, alignItems: 'center', justifyContent: 'center' }}>
          <Sparkles size={28} color={theme.colors.amber} />
        </View>
        <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center' }}>We couldn’t confirm this {medium} started</Text>
        <Text accessibilityRole="alert" selectable style={{ color: theme.colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' }}>
          {error || GENERATION_ATTEMPT_UNCONFIRMED_MESSAGE}
        </Text>
      </View>
      {/* Checking replays the same request under the same key, so it can
          only find the run or start it once. A new run is priced, because
          it may be a second charge. */}
      <PrimaryButton label="Check again" onPress={onCheckAttempt} />
      <SecondaryButton label={withCreditCost('Start a new run', retryCost)} onPress={onStartNewRun} />
      {inPane ? null : <SecondaryButton label="Back to creator" onPress={onMinimize} />}
    </View>
  ) : view === 'failed' ? (
    <View style={inPane ? { flex: 1, justifyContent: 'center', gap: 18 } : { flex: 1, minHeight: 560, justifyContent: 'center', gap: 18 }}>
      <View style={{ height: 310, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.danger, 0.24), backgroundColor: theme.colors.panel, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28 }}>
        <View style={{ width: 64, height: 64, borderRadius: appTheme.radii.pill, backgroundColor: hexWithAlpha(theme.colors.danger, 0.12), alignItems: 'center', justifyContent: 'center' }}>
          <X size={28} color={theme.colors.danger} />
        </View>
        <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: '800', textAlign: 'center' }}>We couldn’t create this {medium}</Text>
        <Text accessibilityRole="alert" selectable style={{ color: theme.colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' }}>{error || 'Your inputs are preserved. Try again when you’re ready.'}</Text>
        {notice ? <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.textSecondary, fontSize: 13, fontWeight: '700', textAlign: 'center' }}>{notice}</Text> : null}
      </View>
      {refusalAction ? <PrimaryButton label={refusalAction.label} onPress={refusalAction.onPress} /> : null}
      {/* "Retry" ran a full new paid generation behind a bare verb,
          where every other route to that spend states the price. */}
      {retryHeld ? null : refusalAction
        ? <SecondaryButton label={withCreditCost('Try again', retryCost)} onPress={onRetry} />
        : <PrimaryButton label={withCreditCost('Try again', retryCost)} onPress={onRetry} />}
      {inPane ? null : <SecondaryButton label="Back to creator" onPress={onBack} />}
    </View>
  ) : (
    <View style={inPane ? { flex: 1, gap: 18 } : { flex: 1, minHeight: 620, gap: 18 }}>
      <View accessibilityRole="progressbar" accessibilityLabel={`${TOOL_META[tool].title} generation in progress`} accessibilityValue={{ text: waitDetail }} style={{ flex: 1, minHeight: inPane ? 300 : 430, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.panel, alignItems: 'center', justifyContent: 'center', gap: 18 }}>
        <View style={{ width: 82, height: 82, borderRadius: appTheme.radii.pill, backgroundColor: hexWithAlpha(theme.colors.primary, 0.12), alignItems: 'center', justifyContent: 'center' }}>
          <Sparkles size={38} color={theme.colors.primary} />
        </View>
        <Text style={{ color: theme.colors.text, fontSize: 21, fontWeight: '800' }}>{waitTitle}</Text>
        {waitCountdown !== null && waitPercent !== null ? (
          // Progress indicators: switch from indeterminate to determinate
          // once the duration can be told. The server's estimate for this
          // model and these settings is that duration; a run without one
          // keeps the spinner.
          <View testID="generation-wait-estimate" style={{ alignSelf: 'stretch', paddingHorizontal: 40, gap: 10 }}>
            <View style={{ height: 6, borderRadius: appTheme.radii.pill, overflow: 'hidden', backgroundColor: theme.colors.borderStrong }}>
              <View testID="generation-wait-bar" style={{ width: `${waitPercent}%`, height: '100%', borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.primary }} />
            </View>
            <Text style={{ color: theme.colors.text, fontSize: 15, fontWeight: '800', textAlign: 'center', fontVariant: ['tabular-nums'] }}>{waitCountdown}</Text>
          </View>
        ) : (
          <ActivityIndicator color={theme.colors.primary} size="large" />
        )}
        {/* Under the spinner or the bar alike: how long it has run is
            true whatever an estimate says. Progress indicators: a vague
            status "seldom adds value", and knowing how long it has run
            is what lets someone decide whether to keep waiting when the
            provider reports no progress. */}
        <Text accessibilityLiveRegion={inPane ? 'none' : 'polite'} style={{ color: theme.colors.muted, fontSize: 12, textAlign: 'center', paddingHorizontal: 40, lineHeight: 18 }}>{waitDetail}</Text>
        <Text style={{ color: theme.colors.faint, fontSize: 12, textAlign: 'center', paddingHorizontal: 40 }}>{inPane ? 'You can leave this screen. Generation will continue in the background.' : 'You can minimize this view. Generation will continue in the background.'}</Text>
      </View>
      {/* Offered while the wait is happening, the one moment a
          notification plainly helps: most creations take about a
          minute. Keyed by the run, so a minimized and reopened
          workspace shows the same offer rather than a new one. */}
      {startedAt !== null ? (
        <PushOfferCard key={`creation:${startedAt}`} moment="creation" occasion={`creation:${startedAt}`} />
      ) : null}
      {/* Over the page the header's ✕ minimizes, as the line under the wait says. */}
      <SecondaryButton label="Open Alerts" onPress={onOpenAlerts} />
    </View>
  );
  const besidePage = pane ? (
    <View
      testID="create-result-pane"
      style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: pane.width, paddingRight: pane.rightInset, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.colors.border, backgroundColor: theme.colors.background }}
    >
      <View style={{ minHeight: pane.topPadding + 48, paddingTop: pane.topPadding, paddingHorizontal: 18, justifyContent: 'center', gap: 2 }}>
        <Text accessibilityRole="header" style={{ color: theme.colors.text, fontSize: 20, fontWeight: '800' }}>
          {hasRun ? title : `Your ${medium}`}
        </Text>
        <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 11 }}>{settingsSummary}</Text>
      </View>
      {hasRun && view === 'result' && outputUrl && generationId ? (
        // A finished run offers its post here, on a card, where a phone opens the composer.
        <ResultPaneWithPublishCard
          key={generationId}
          generationId={generationId}
          pane={pane}
          settingsSummary={settingsSummary}
          withPager={outputs.length > 1}
          renderMedia={resultMedia}
          pager={resultPager(true)}
          renderActions={resultActions}
          onPublishingChange={onPublishingChange}
        />
      ) : (
        // The keyboard is the page's prompt's, so the pane gives way to it too, its actions kept in
        // reach, and a press here acts at once rather than only putting the keyboard away.
        <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
          <KeyboardInsetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, padding: 18, paddingBottom: pane.bottomInset + 18, gap: 18 }}>
            {hasRun ? runView : <ResultPaneEmpty tool={tool} />}
          </KeyboardInsetScrollView>
        </KeyboardAvoidingArea>
      )}
    </View>
  ) : null;
  return (
    <>
      {besidePage}
      <Modal visible={visible && !pane} animationType={reducedMotion ? 'none' : 'slide'} presentationStyle="fullScreen" onRequestClose={onMinimize}>
        <View testID="generation-workspace" accessibilityViewIsModal style={{ flex: 1, backgroundColor: theme.colors.background }}>
          <View style={{ minHeight: safeAreaInsets.top + 60, paddingTop: safeAreaInsets.top, paddingLeft: 18 + sides.left, paddingRight: 18 + sides.right, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ color: theme.colors.text, fontSize: 20, fontWeight: '800' }}>
                {title}
              </Text>
              <Text numberOfLines={1} style={{ color: theme.colors.muted, fontSize: 11 }}>{settingsSummary}</Text>
            </View>
            {/* Named by the panel under it, in the order the panels are chosen. Over a finished or failed
                run the ✕ only hides the outcome, which the panel's "Back to creator" clears, so it is
                Close there, not a second "Back to creator" (A3, 2026-10-21); over a start it could not
                confirm, both only hide the view, and share the name. */}
            <IconButton
              icon={CloseGlyph}
              label={view === 'result' || view === 'failed' ? 'Close' : view === 'unconfirmed' ? 'Back to creator' : 'Minimize generation'}
              onPress={onMinimize}
            />
          </View>

          <ScrollView keyboardShouldPersistTaps="never" contentContainerStyle={{ flexGrow: 1, padding: 18, paddingLeft: 18 + column.inset + sides.left, paddingRight: 18 + column.inset + sides.right, paddingBottom: safeAreaInsets.bottom + 18, gap: 18 }}>
            {runView}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

/**
 * A finished run in the result pane, with its publish card (W5 of the large-screen plan; owner,
 * 2026-12-03: "Yes, option (b)"): beside a tall or square result where the pane holds both, under
 * the result otherwise, Publish then pinned at the pane's foot so the result, the title and the
 * button are seen together. Where the card cannot be offered (nobody signed in, a creation that
 * cannot be read) the pane is as it was: Post to feed and Share, which open the composer.
 *
 * The card's title field is typed into here, in the app's own window, where the keyboard is
 * followed. The run over a phone's page is a Modal, which is why a one-pane window keeps the
 * composer (`.claude/rules/mobile-runtime.md`).
 */
function ResultPaneWithPublishCard({
  generationId,
  pane,
  settingsSummary,
  withPager,
  renderMedia,
  pager,
  renderActions,
  onPublishingChange,
}: {
  generationId: string;
  pane: GenerationResultPane;
  /** The run's settings line, which names the shape it asked for where the creation's read has no size. */
  settingsSummary: string;
  withPager: boolean;
  renderMedia: (height: number) => ReactNode;
  pager: ReactNode;
  renderActions: (options: { offersPost: boolean; held: boolean }) => ReactNode;
  onPublishingChange?: (publishing: boolean) => void;
}) {
  const theme = useAppTheme();
  const window = useWindowDimensions();
  const sides = useScreenSideInsets();
  const card = useCreationPublishCard(generationId);
  const isPublishing = card.phase === 'ready' && card.isPublishing;
  useEffect(() => {
    onPublishingChange?.(isPublishing);
    return () => onPublishingChange?.(false);
  }, [isPublishing, onPublishingChange]);
  // The pane with the card under its result, as laid out: the picture is sized from it, so the
  // title stays above the pinned Publish at any text size (`createResultMediaHeightOverMeasuredCard`).
  const [measures, setMeasures] = useState<CreateResultOverCardMeasures>({ area: null, areaWidth: null, footer: null, titleBlockBottom: null, pager: null });
  const measured = (next: Partial<CreateResultOverCardMeasures>) => {
    setMeasures((now) => {
      const changed = (Object.keys(next) as (keyof CreateResultOverCardMeasures)[]).some((key) => now[key] !== next[key]);
      return changed ? { ...now, ...next } : now;
    });
  };
  const creation = 'creation' in card ? card.creation : null;
  const aspect = createResultAspect(creation?.media ?? null, settingsSummary);
  const placement = createPublishPlacement(window, aspect, sides);
  // The card under the result with its form, where the picture is sized from the pane as laid out.
  const sizesResult = card.phase === 'ready' && !(placement === 'beside' && aspect !== null);
  // While the title is typed, the lines that come and go with it leave the picture's size alone
  // (`createResultOverCardMeasuresWhileTyping`): held from the field's focus to its blur. Android
  // keeps the focus when Back puts the keyboard away, so the hold also ends with the keyboard, and
  // is taken again when the keyboard comes back over the field it left focused.
  const [heldWhileTyping, setHeldWhileTyping] = useState<CreateResultOverCardHeld | null>(null);
  const titleFocused = useRef(false);
  const holdWhileTyping = () => {
    setHeldWhileTyping((now) => now ?? { footer: measures.footer, titleBlockBottom: measures.titleBlockBottom });
  };
  const titleFocusChanged = (focused: boolean) => {
    titleFocused.current = focused;
    if (focused) holdWhileTyping();
    else setHeldWhileTyping(null);
  };
  useKeyboardShown(() => {
    if (titleFocused.current) holdWhileTyping();
  }, sizesResult);
  useKeyboardHidden(() => setHeldWhileTyping(null), sizesResult);
  // A field that leaves with the card's place (the card moved beside the result, or its post was
  // made) sends no blur: what it held goes with it.
  useEffect(() => {
    if (sizesResult) return;
    titleFocused.current = false;
    setHeldWhileTyping(null);
  }, [sizesResult]);

  const scrollPadding = { flexGrow: 1, padding: 18, gap: 18 } as const;
  if (card.phase === 'signed-out' || card.phase === 'unavailable') {
    return (
      <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
        <KeyboardInsetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...scrollPadding, paddingBottom: pane.bottomInset + 18 }}>
          {renderMedia(createResultMediaHeight(pane.height, withPager))}
          {pager}
          {renderActions({ offersPost: true, held: false })}
        </KeyboardInsetScrollView>
      </KeyboardAvoidingArea>
    );
  }

  // The composer opens on the draft as it is typed here, written first.
  const openComposer = (step: 'details' | 'resources') => {
    if (card.phase !== 'ready') return;
    void card.saveForComposer(step).finally(() => {
      router.push({
        pathname: '/post/new',
        params: step === 'resources'
          ? { generationId, focus: 'resources', from: CREATOR_CARD_HAND_OVER }
          : { generationId, from: CREATOR_CARD_HAND_OVER },
      } as never);
    });
  };
  const body = (showsAction: boolean, sizesResult = false) => (
    <CreationPublishCardBody
      card={card}
      showsAction={showsAction}
      bottomInset={pane.bottomInset}
      onOpenComposer={openComposer}
      onTitleBlockLayout={sizesResult ? (bottom) => measured({ titleBlockBottom: bottom }) : undefined}
      onTitleFocusChange={sizesResult ? titleFocusChanged : undefined}
    />
  );

  if (placement === 'beside' && aspect !== null) {
    const columns = createPublishColumns(pane.width - pane.rightInset);
    return (
      <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
        <KeyboardInsetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...scrollPadding, paddingBottom: pane.bottomInset + 18 }}>
          <View testID="create-result-beside-card" style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 18 }}>
            <View style={{ flex: 1, gap: 18 }}>
              {renderMedia(createResultMediaHeightBesideCard(pane.height, columns.mediaWidth, aspect, withPager))}
              {pager}
            </View>
            <View style={{ width: columns.cardWidth, gap: 18 }}>
              {body(true)}
              {renderActions({ offersPost: false, held: isPublishing })}
            </View>
          </View>
        </KeyboardInsetScrollView>
      </KeyboardAvoidingArea>
    );
  }

  const pinned = card.phase === 'ready';
  // Sized from the pane as laid out once it is (the pinned Publish and the title's lines grow with
  // the text size), and fitted to the result's own shape: no black band beside a tall one.
  const mediaHeight = pinned
    ? createResultMediaHeightOverMeasuredCard(pane.height, createResultOverCardMeasuresWhileTyping(measures, heldWhileTyping), withPager)
    : createResultMediaHeightOverCard(pane.height, withPager);
  // Fitted only to the size the creation states, and only for a run of one: the settings line says
  // what the run asked for, not what came back, and the pager shows outputs of sizes not known.
  // Until laid out, the pane's width less its border and the safe area beside it.
  const contentWidth = (measures.areaWidth ?? pane.width - pane.rightInset - StyleSheet.hairlineWidth) - scrollPadding.padding * 2;
  const frame = createResultFrameOverCard(contentWidth, mediaHeight, withPager ? null : createResultOwnAspect(creation?.media ?? null));
  return (
    // The pane under its heading. The keyboard pads the area inside it and never changes its height.
    <View
      testID="create-result-over-card-area"
      style={{ flex: 1 }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        measured(Number.isFinite(width) ? { area: Math.floor(height), areaWidth: width } : { area: Math.floor(height) });
      }}
    >
      <KeyboardAvoidingArea iosScrollViewAdjustsInsets>
        <KeyboardInsetScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ ...scrollPadding, paddingBottom: pinned ? 18 : pane.bottomInset + 18 }}>
          <View testID="create-result-over-card-frame" style={{ width: frame.width, maxWidth: '100%', alignSelf: 'center' }}>
            {renderMedia(frame.height)}
          </View>
          {withPager ? (
            <View testID="create-result-over-card-pager" onLayout={(event) => measured({ pager: Math.ceil(event.nativeEvent.layout.height) })}>
              {pager}
            </View>
          ) : pager}
          {body(false, pinned)}
          {renderActions({ offersPost: false, held: isPublishing })}
        </KeyboardInsetScrollView>
        {pinned ? (
          <View
            testID="creation-publish-card-footer"
            onLayout={(event) => measured({ footer: Math.ceil(event.nativeEvent.layout.height) })}
            style={{ paddingHorizontal: 18, paddingTop: 10, paddingBottom: pane.bottomInset + 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.colors.border, backgroundColor: theme.colors.background }}
          >
            <CreationPublishCardAction card={card} onOpenComposer={openComposer} />
          </View>
        ) : null}
      </KeyboardAvoidingArea>
    </View>
  );
}

/**
 * The result pane before this tool has run (an expanded window): where the result will land,
 * and what makes one. The Generate bar beside it is the action.
 */
function ResultPaneEmpty({ tool }: { tool: CreatorToolId }) {
  const theme = useAppTheme();
  const accent = accentColor(TOOL_META[tool].accent, theme.colors);
  const Glyph = tool === 'image' ? ImageIcon : Video;
  return (
    <View testID="create-result-empty" style={{ flex: 1, minHeight: 300, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderStrong, backgroundColor: theme.colors.panel, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 28 }}>
      <View style={{ width: 64, height: 64, borderRadius: appTheme.radii.pill, backgroundColor: hexWithAlpha(accent, 0.12), alignItems: 'center', justifyContent: 'center' }}>
        <Glyph size={appTheme.icon.hero} color={accent} />
      </View>
      <Text style={{ color: theme.colors.muted, fontSize: 13, lineHeight: 19, textAlign: 'center' }}>
        {tool === 'motion'
          ? 'Add a character and a motion clip, then press Generate to see it here.'
          : 'Describe it in the prompt, then press Generate to see it here.'}
      </Text>
    </View>
  );
}

const GUIDED_PROMPTS: Record<CreatorToolId, string[]> = {
  image: [
    'Premium product photo on a clean studio set with soft natural shadows',
    'Bold social campaign visual with cinematic lighting and clear subject focus',
    'Editorial lifestyle image with warm light and authentic texture',
  ],
  video: [
    'A polished product reveal with a slow camera push and soft studio light',
    'A fast social ad with three clear beats, energetic motion, and a strong finish',
    'A cinematic lifestyle clip with soft handheld movement and warm evening light',
  ],
  motion: [
    'Match the reference movement naturally while keeping the character consistent',
    'Use smooth confident movement with stable framing and realistic timing',
    'Follow the reference motion closely with subtle expression and clean transitions',
  ],
};

function ToolSwitcher({ value, onChange }: { value: CreatorToolId; onChange: (tool: CreatorToolId) => void }) {
  const theme = useAppTheme();
  return (
    <View
      style={{
        minHeight: 48,
        flexDirection: 'row',
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      }}
    >
      {(['image', 'video', 'motion'] as const).map((tool) => {
        const active = value === tool;
        const meta = TOOL_META[tool];
        const color = accentColor(meta.accent, theme.colors);
        return (
          <Pressable
            key={tool}
            accessibilityRole="button"
            accessibilityLabel={meta.title}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(tool)}
            style={({ pressed }) => ({
              minHeight: 48,
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <Text
              style={{
                color: active ? theme.colors.text : theme.colors.muted,
                fontSize: 14,
                fontWeight: active ? '900' : '700',
              }}
            >
              {meta.title}
            </Text>
            {active ? (
              <View
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: 18,
                  right: 18,
                  bottom: -1,
                  height: 2,
                  borderRadius: appTheme.radii.pill,
                  backgroundColor: color,
                }}
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

function CatalogEssentialControls({
  model,
  draft,
  onChange,
  hiddenControlKeys = [],
}: {
  model: ReturnType<typeof getCatalogModels>[number];
  draft: CreationDraft;
  onChange: (draft: CreationDraft) => void;
  hiddenControlKeys?: readonly string[];
}) {
  const controls = model.controls.filter((control) => (
    ['aspectRatio', 'resolution', 'duration'].includes(control.key) && !hiddenControlKeys.includes(control.key) && catalogConditionsMatch(control.conditions, getCatalogDraftSettings(draft, model), buildCatalogQuoteRequest(draft, model, 'conditions').inputCounts ?? {})
  ));
  return (
    <>
      {controls.map((control) => {
        if (control.type === 'choice') {
          const current = String(readCatalogControlDraftValue(draft, control));
          const options = control.key === 'aspectRatio' ? orderAspectRatioOptions(control.options) : control.options;
          return (
            <OptionRow key={control.key} title={control.label}>
              {control.key === 'aspectRatio' ? (
                <AspectRatioOptions
                  options={options}
                  value={current}
                  accent={draft.tool}
                  onChange={(value) => onChange(writeCatalogControlDraftValue(draft, control, value))}
                />
              ) : (
                <ParameterChoiceOptions
                  controlKey={control.key}
                  controlLabel={control.label}
                  options={options.map((option) => ({
                    ...option,
                    label: control.key === 'duration' ? `${option.label}s` : option.label,
                  }))}
                  value={current}
                  accent={draft.tool}
                  onChange={(value) => onChange(writeCatalogControlDraftValue(
                    draft,
                    control,
                    control.key === 'duration' ? Number(value) : value,
                  ))}
                />
              )}
            </OptionRow>
          );
        }
        if (control.type === 'integer') {
          const draftValue = readCatalogControlDraftValue(draft, control);
          const current = typeof draftValue === 'number' ? draftValue : control.defaultValue;
          return (
            <OptionRow key={control.key} title={control.label}>
              <ParameterSlider
                controlKey={control.key}
                controlLabel={control.label}
                value={current}
                min={control.min}
                max={control.max}
                step={control.step}
                unit={control.unit}
                accent={draft.tool}
                onChange={(value) => onChange(writeCatalogControlDraftValue(draft, control, value))}
              />
            </OptionRow>
          );
        }
        return null;
      })}
    </>
  );
}

function PreparedReferenceIds({
  title,
  accessibilityLabel,
  placeholder,
  items,
  max,
  onChange,
}: {
  title: string;
  accessibilityLabel: string;
  placeholder: string;
  items: string[];
  max: number;
  onChange: (items: string[]) => void;
}) {
  const theme = useAppTheme();
  const [draft, setDraft] = useState('');
  const add = () => {
    const value = draft.trim();
    if (!/^[A-Za-z0-9._:-]{3,256}$/.test(value) || items.includes(value) || items.length >= max) return;
    onChange([...items, value]);
    setDraft('');
  };

  return (
    <View style={{ gap: 10 }}>
      <AppText variant="label" color="secondary">{title} ({items.length}/{max})</AppText>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TextInput
          accessibilityLabel={accessibilityLabel}
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          submitBehavior="submit"
          returnKeyType="done"
          placeholder={placeholder}
          placeholderTextColor={theme.colors.faint}
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          style={{
            flex: 1,
            minHeight: appTheme.touch.default,
            borderRadius: appTheme.radii.md,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: hexWithAlpha(theme.colors.text, 0.12),
            backgroundColor: theme.colors.surfaceInset,
            color: theme.colors.text,
            paddingHorizontal: 12,
            fontSize: 13,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Add ${title.toLowerCase()}`}
          onPress={add}
          disabled={items.length >= max}
          style={({ pressed }) => ({
            minWidth: 64,
            minHeight: appTheme.touch.default,
            borderRadius: appTheme.radii.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: hexWithAlpha(theme.colors.primary, 0.16),
            borderWidth: 1,
            borderColor: hexWithAlpha(theme.colors.primary, 0.38),
            opacity: pressed ? appTheme.opacity.pressed : (items.length >= max ? 0.45 : 1),
          })}
        >
          <AppText variant="label">Add</AppText>
        </Pressable>
      </View>
      {items.map((item) => (
        <View key={item} style={{ minHeight: 46, borderRadius: appTheme.radii.md, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.text, 0.08), backgroundColor: hexWithAlpha(theme.colors.text, 0.035), paddingLeft: 12, paddingRight: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text selectable numberOfLines={1} style={{ flex: 1, color: theme.colors.textSecondary, fontFamily: 'monospace', fontSize: 12 }}>{item}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${item}`} onPress={() => onChange(items.filter((value) => value !== item))} hitSlop={8} style={({ pressed }) => ({ padding: 9, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
            <Trash2 size={16} color={theme.colors.muted} />
          </Pressable>
        </View>
      ))}
      <AppText variant="caption" color="muted">Use IDs created by Gemini Omni’s voice or character preparation endpoints.</AppText>
    </View>
  );
}

function CatalogAdvancedControls({ model, draft, onChange, hiddenControlKeys = [] }: {
  model: ReturnType<typeof getCatalogModels>[number];
  draft: CreationDraft;
  onChange: (draft: CreationDraft) => void;
  hiddenControlKeys?: readonly string[];
}) {
  const controls = model.controls.filter((control) => (
    !['aspectRatio', 'resolution', 'duration'].includes(control.key) && !hiddenControlKeys.includes(control.key) && catalogConditionsMatch(control.conditions, getCatalogDraftSettings(draft, model), buildCatalogQuoteRequest(draft, model, 'conditions').inputCounts ?? {})
  ));
  return (
    <>
      {controls.map((control) => {
        if (control.type === 'boolean') {
          return (
            <ToggleRow
              key={control.key}
              title={control.label}
              value={Boolean(readCatalogControlDraftValue(draft, control))}
              onValueChange={(value) => onChange(writeCatalogControlDraftValue(draft, control, value))}
            />
          );
        }
        if (control.type === 'choice') {
          const current = String(readCatalogControlDraftValue(draft, control));
          if (control.key === 'outputFormat' && control.options.length <= 1) {
            const selectedOption = control.options.find((option) => option.value === current) ?? control.options[0];
            return (
              <OptionRow key={control.key} title={control.label}>
                <ReadOnlyParameterValue value={(selectedOption?.label ?? current).toUpperCase()} />
              </OptionRow>
            );
          }
          return (
            <OptionRow key={control.key} title={control.label}>
              <ParameterChoiceOptions
                controlKey={control.key}
                controlLabel={control.label}
                options={control.options}
                value={current}
                accent={draft.tool}
                onChange={(value) => onChange(writeCatalogControlDraftValue(draft, control, value))}
              />
            </OptionRow>
          );
        }
        const draftValue = readCatalogControlDraftValue(draft, control);
        const current = typeof draftValue === 'number' ? draftValue : control.defaultValue;
        return (
          <OptionRow key={control.key} title={control.label}>
            <ParameterSlider
              controlKey={control.key}
              controlLabel={control.label}
              value={current}
              min={control.min}
              max={control.max}
              step={control.step}
              unit={control.unit}
              accent={draft.tool}
              onChange={(value) => onChange(writeCatalogControlDraftValue(draft, control, value))}
            />
          </OptionRow>
        );
      })}
    </>
  );
}

function OptionRow({ title, children }: { title: string; children: React.ReactNode }) {
  const theme = useAppTheme();
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: theme.colors.muted, fontSize: 12, fontWeight: '800', textTransform: 'uppercase' }}>{title}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>
    </View>
  );
}

function aspectRatioPreviewSize(value: string) {
  const [widthValue, heightValue] = value.split(':').map(Number);
  if (!Number.isFinite(widthValue) || !Number.isFinite(heightValue) || widthValue <= 0 || heightValue <= 0) return null;
  const maximum = 20;
  const minimum = 6;
  if (widthValue >= heightValue) {
    return { width: maximum, height: Math.max(minimum, maximum * (heightValue / widthValue)) };
  }
  return { width: Math.max(minimum, maximum * (widthValue / heightValue)), height: maximum };
}

function parameterChoiceWidth(options: Array<{ label: string }>) {
  if (options.length <= 1) return '100%';
  if (options.length === 2 || options.some((option) => option.label.length > 8)) return '48.5%';
  if (options.length === 3) return '31%';
  return '23%';
}

function ParameterChoiceOptions({
  controlKey,
  controlLabel,
  options,
  value,
  accent,
  onChange,
}: {
  controlKey: string;
  controlLabel: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  accent: ToolAccent;
  onChange: (value: string) => void;
}) {
  const theme = useAppTheme();
  const color = accentColor(accent, theme.colors);
  const width = parameterChoiceWidth(options);
  return (
    <View testID={`parameter-choice-options-${controlKey}`} style={{ width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            testID={`parameter-choice-${controlKey}-${option.value}`}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityHint={`Selects ${option.label} for ${controlLabel.toLowerCase()}`}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => ({
              width,
              minWidth: options.length <= 2 ? 120 : 68,
              minHeight: 48,
              borderRadius: appTheme.radii.sm,
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: active ? `${color}8a` : theme.colors.border,
              backgroundColor: active ? `${color}20` : pressed ? theme.colors.pressed : theme.colors.surfaceStrong,
              paddingHorizontal: 10,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <Text numberOfLines={2} style={{ color: active ? theme.colors.text : theme.colors.muted, fontSize: 12, lineHeight: 16, fontWeight: active ? '800' : '700', textAlign: 'center' }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function AspectRatioOptions({
  options,
  value,
  accent,
  onChange,
}: {
  options: Array<{ value: string; label: string }>;
  value: string;
  accent: ToolAccent;
  onChange: (value: string) => void;
}) {
  const theme = useAppTheme();
  const color = accentColor(accent, theme.colors);
  return (
    <View testID="aspect-ratio-options" style={{ width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      {options.map((option) => {
        const active = option.value === value;
        const previewSize = option.value.toLowerCase() === 'auto' ? null : aspectRatioPreviewSize(option.value);
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityHint={previewSize ? `Uses a ${option.label} aspect ratio` : 'Lets the model choose the aspect ratio'}
            accessibilityState={{ selected: active }}
            onPress={() => onChange(option.value)}
            style={({ pressed }) => ({
              width: '23%',
              minWidth: 68,
              minHeight: 48,
              borderRadius: appTheme.radii.sm,
              borderCurve: 'continuous',
              borderWidth: 1,
              borderColor: active ? `${color}8a` : theme.colors.border,
              backgroundColor: active ? `${color}20` : pressed ? theme.colors.pressed : theme.colors.surfaceStrong,
              paddingHorizontal: 6,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            {previewSize ? (
              <View
                testID={`aspect-ratio-preview-${option.value}`}
                accessible={false}
                style={{
                  width: previewSize.width,
                  height: previewSize.height,
                  borderRadius: 2,
                  borderWidth: 1.5,
                  borderColor: active ? color : theme.colors.textSecondary,
                }}
              />
            ) : null}
            <Text numberOfLines={1} style={{ color: active ? theme.colors.text : theme.colors.muted, fontSize: 11, fontWeight: active ? '800' : '700' }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ReadOnlyParameterValue({ value }: { value: string }) {
  const theme = useAppTheme();
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={`${value}. Fixed for this model`}
      testID="read-only-parameter-value"
      style={{ width: '100%', minHeight: 48, borderRadius: appTheme.radii.md, borderCurve: 'continuous', backgroundColor: theme.colors.surfaceInset, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
    >
      <Text style={{ color: theme.colors.text, fontSize: 13, fontWeight: '800' }}>{value}</Text>
      <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700' }}>Fixed for this model</Text>
    </View>
  );
}

function Chip({ label, active, onPress, accent = 'motion' }: { label: string; active: boolean; onPress: () => void; accent?: ToolAccent }) {
  return (
    <ChoiceChip
      label={label}
      active={active}
      onPress={onPress}
      accent={accent}
      compact
    />
  );
}

function ToggleRow({ title, value, onValueChange }: { title: string; value: boolean; onValueChange: (value: boolean) => void }) {
  const theme = useAppTheme();
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
      <Text style={{ color: theme.colors.text, fontSize: 15, fontWeight: '800' }}>{title}</Text>
      <Pressable
        testID="compact-toggle-control"
        accessibilityRole="switch"
        accessibilityLabel={title}
        accessibilityHint={`Turns ${title.toLowerCase()} ${value ? 'off' : 'on'}`}
        accessibilityState={{ checked: value }}
        onPress={() => onValueChange(!value)}
        style={({ pressed }) => ({
          width: 56,
          minHeight: 48,
          alignItems: 'flex-end',
          justifyContent: 'center',
          opacity: pressed ? appTheme.opacity.pressed : 1,
        })}
      >
        <Switch
          testID="compact-toggle-visual"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no"
          pointerEvents="none"
          value={value}
          style={{ transform: [{ scale: 0.76 }] }}
          thumbColor={value ? theme.colors.onPrimary : theme.colors.switchThumbOff}
          trackColor={{ false: theme.colors.switchTrackOff, true: theme.colors.primaryFill }}
        />
      </Pressable>
    </View>
  );
}

/** Renews a reference's link from where it came from. The creator screen supplies it. */
const ReferenceLinkRenewal = createContext<((media: MediaDraft) => Promise<string>) | null>(null);

/** Storage paths of staged uploads the server has swept. The creator screen supplies them. */
const UnavailableReferences = createContext<ReadonlySet<string>>(new Set());

/** The picker's own copy of each upload made this session, by storage path. The creator screen supplies them. */
const LocalReferencePreviews = createContext<ReadonlyMap<string, string>>(new Map());

/**
 * What a reference is drawn from: the picker's copy on the phone while this session lasts, the
 * signed link otherwise. The link is the whole upload, fetched again for a 72pt tile; the run
 * still sends the link, which is all the draft keeps.
 */
function useReferencePreviewUrl(media: MediaDraft) {
  const localPreviews = useContext(LocalReferencePreviews);
  return (media.storagePath ? localPreviews.get(media.storagePath) : undefined) ?? media.url;
}

/**
 * A prompt's length against its model's own limit, as web's counter shows it ("4,812 / 5,000"):
 * the limit Kie sets for that model (Z-Image 1,000, a Kling 3.0 shot 500), or the route's where it
 * sets none (10,000, motion 2,500). Muted with room, amber in the limit's last tenth, danger past it.
 * The box never cuts what is past it (its maxLength stays the route's): the run waits, and the
 * blocker beside Generate says why in the start's own words.
 */
function PromptLengthCounter({ meter, testID = 'prompt-length' }: { meter: PromptLengthMeter; testID?: string }) {
  const theme = useAppTheme();
  const color = meter.state === 'over' ? theme.colors.danger : meter.state === 'near' ? theme.colors.amber : theme.colors.muted;
  return (
    <Text
      testID={testID}
      accessibilityLabel={`${groupDigits(meter.length)} of ${groupDigits(meter.limit)} characters${meter.state === 'over' ? ', over the limit' : ''}`}
      style={{ alignSelf: 'flex-end', color, fontSize: 11, fontWeight: '700', fontVariant: ['tabular-nums'], paddingHorizontal: 16, paddingBottom: 10 }}
    >
      {meter.label}
    </Text>
  );
}

/**
 * What the enhancer noticed about the prompt it wrote, such as a length past what the model reads:
 * the web shows these as "Prompt quality notes", and the app dropped them.
 */
function PromptQualityNotes({ warnings }: { warnings: PromptEnhancementWarning[] }) {
  const theme = useAppTheme();
  if (warnings.length === 0) return null;
  return (
    <View testID="prompt-quality-notes" style={{ marginHorizontal: 16, marginBottom: 12, borderRadius: appTheme.radii.md, borderCurve: 'continuous', borderWidth: 1, borderColor: hexWithAlpha(theme.colors.amber, 0.28), backgroundColor: hexWithAlpha(theme.colors.amber, 0.08), paddingHorizontal: 12, paddingVertical: 10, gap: 4 }}>
      <Text style={{ color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>Prompt quality notes</Text>
      {warnings.map((warning, index) => (
        <Text key={`${warning.code}:${index}`} style={{ color: theme.colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{warning.message}</Text>
      ))}
    </View>
  );
}

/**
 * A subject's tile: its pictures in a two-by-two collage. One picture would read as
 * one reference, and a subject is its several pictures together.
 */
function SubjectPreview({ subject, size = 72 }: { subject: SubjectDraft; size?: number }) {
  const theme = useAppTheme();
  const renewLink = useContext(ReferenceLinkRenewal);
  const gap = 2;
  const cell = (size - gap) / 2;
  return (
    <View
      testID={`subject-preview-${subject.id}`}
      style={{ width: size, height: size, borderRadius: appTheme.radii.md, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.colors.surfaceStrong, flexDirection: 'row', flexWrap: 'wrap', gap }}
    >
      {subject.images.slice(0, 4).map((image) => (
        <SubjectPicture key={image.id} image={image} size={cell} renewLink={renewLink} />
      ))}
    </View>
  );
}

function SubjectPicture({ image, size, renewLink }: { image: MediaDraft; size: number; renewLink: ((media: MediaDraft) => Promise<string>) | null }) {
  const theme = useAppTheme();
  const unavailable = useContext(UnavailableReferences);
  const url = useReferencePreviewUrl(image);
  if (image.storagePath && unavailable.has(image.storagePath)) {
    // Swept from storage: nothing is left to draw, and the subject is added again.
    return (
      <View
        testID={`reference-unavailable-${image.id}`}
        style={{ width: size, height: size, borderWidth: 1, borderStyle: 'dashed', borderColor: hexWithAlpha(theme.colors.amber, 0.5), backgroundColor: hexWithAlpha(theme.colors.amber, 0.08) }}
      />
    );
  }
  return (
    <StableMediaImage
      url={url}
      cacheKey={`reference-thumbnail:${image.id}:${url}`}
      contentFit="cover"
      transition={80}
      style={{ width: size, height: size }}
      resolveRetryUrl={renewLink ? () => renewLink(image) : undefined}
    />
  );
}

function ReferenceMediaPreview({ media, size }: { media: MediaDraft; size?: number }) {
  const theme = useAppTheme();
  // A saved link can have run out. Retrying the thumbnail then fetches a fresh
  // one instead of asking for the dead link again.
  const renewLink = useContext(ReferenceLinkRenewal);
  const unavailable = useContext(UnavailableReferences);
  const previewUrl = useReferencePreviewUrl(media);
  const resolveRetryUrl = renewLink ? () => renewLink(media) : undefined;
  const width = size ?? 58;
  const height = size ?? 72;
  if (media.storagePath && unavailable.has(media.storagePath)) {
    // Nothing is left to draw or retry: the upload has to be added again.
    return (
      <View
        testID={`reference-unavailable-${media.id}`}
        style={{
          width,
          height,
          borderRadius: appTheme.radii.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderStyle: 'dashed',
          borderColor: hexWithAlpha(theme.colors.amber, 0.5),
          backgroundColor: hexWithAlpha(theme.colors.amber, 0.08),
          alignItems: 'center',
          justifyContent: 'center',
          padding: 6,
        }}
      >
        {width >= 56 ? (
          <Text numberOfLines={3} style={{ color: theme.colors.amber, fontSize: 11, fontWeight: '800', lineHeight: 14, textAlign: 'center' }}>Add this reference again</Text>
        ) : null}
      </View>
    );
  }
  if (media.kind === 'audio') {
    return (
      <View
        style={{
          width,
          height,
          borderRadius: appTheme.radii.md,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: hexWithAlpha(theme.colors.motion, 0.26),
          backgroundColor: theme.colors.pressed,
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
        }}
      >
        <AudioLines size={22} color={theme.colors.motion} />
        {/* No room for the word beside an "@" suggestion. */}
        {width >= 56 ? <Text style={{ color: theme.colors.motion, fontSize: 11, fontWeight: '800' }}>Audio</Text> : null}
      </View>
    );
  }

  const kind = media.kind === 'video' ? 'video' : 'image';

  return (
    <View
      style={{
        width,
        height,
        borderRadius: appTheme.radii.md,
        borderCurve: 'continuous',
        overflow: 'hidden',
        backgroundColor: theme.colors.surfaceStrong,
      }}
    >
      {kind === 'image' ? (
        <StableMediaImage
          url={previewUrl}
          cacheKey={`reference-thumbnail:${media.id}:${previewUrl}`}
          contentFit="cover"
          transition={80}
          style={{ width: '100%', height: '100%' }}
          resolveRetryUrl={resolveRetryUrl}
          loadingSketch
        />
      ) : (
        <MediaPreview
          url={previewUrl}
          kind={kind}
          height={height}
          radius={appTheme.radii.md}
          nativeControls={false}
          // Fills the tile, with the clip centred in it. A 4:5 card of this
          // height is narrower than a square tile and sits against its left edge.
          letterbox
          resolveRetryUrl={resolveRetryUrl}
        />
      )}
      {kind === 'video' ? (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 6,
            bottom: 6,
            width: 24,
            height: 24,
            borderRadius: appTheme.radii.pill,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.58),
          }}
        >
          <Play size={13} color={mediaColors.onMedia} fill={mediaColors.onMedia} />
        </View>
      ) : null}
    </View>
  );
}
