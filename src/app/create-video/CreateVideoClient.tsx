'use client';

import { readJsonResponse } from '@/lib/read-json-response';
import RecoverableMediaAudio from '@/components/RecoverableMediaAudio';
import InlineMediaVideo from '@/components/InlineMediaVideo';

import { useState, useEffect, useEffectEvent, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import GenerationResultVideo from '@/components/GenerationResultVideo';
import { Sparkles, Loader2, X, ImagePlus, Video, Plus, Trash2, Volume2, Play } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '@/lib/supabase';
import {
    CREATOR_REFERENCE_CHIP_CLASS,
    CreatorAddTile,
    CreatorBackgroundRunLine,
    CreatorBalanceNote,
    CreatorBarAction,
    CreatorCanvas,
    CreatorCanvasFrame,
    CreatorCanvasMedia,
    parseAspectRatio,
    CreatorCanvasStage,
    CreatorColumnBar,
    CreatorColumnLayout,
    CreatorInputsCard,
    CreatorLayoutBadge,
    CreatorLayoutNote,
    CreatorModelChip,
    CreatorPendingStartNotice,
    CreatorMediaReferenceTile,
    CreatorReferenceRow,
    CreatorReferencePreview,
    CreatorReferenceStrip,
    CreatorReferenceTile,
    CreatorReferenceDetails,
    focusReferenceAddBox,
    CreatorRemixSlotTile,
    CreatorRunFailed,
    CreatorRunFailedLine,
    CreatorRunWaitLines,
    CreatorSettingChoices,
    CreatorSettingsFootNote,
    CreatorSettingSwitch,
    CreatorTemplatesTile,
    CreatorToolTabs,
    CreatorTopUpNotice,
    CreatorUploadSlot,
    CreatorVisitorNote,
    CREATOR_VISITOR_CANVAS_HINT,
    aspectRatioMark,
    creatorAddButtonClass,
    creatorCanvasChip,
    creditsWords,
    describeRunFailure,
    type CreatorReferenceKind,
} from '@/components/CreatorColumn';
import { CreatorMentionMenu, useCreatorMentionMenu } from '@/components/CreatorMentionMenu';
import { CreatorEmptyCanvas, CreatorStartPostsStrip, CreatorWhileYouWait, type StartPostsSource } from '@/components/CreatorStartPosts';
import { useConfirmation } from '@/components/useConfirmation';
import CreatorModelPickerRows, { CreatorModelPickerFoot, type PickerModelRow } from '@/components/CreatorModelPickerRows';
import CreatorWelcomeCard, { type CreatorWelcome } from '@/components/CreatorWelcomeCard';
import { creatorSignInPath, VISITOR_DRAFT_OWNER } from '@/lib/creator-visitor-draft';
import { isRetryableProviderFailure } from '@/lib/provider-failure-messages';
import { useCreatorDraftOwner, useCreatorForm, useCreatorSignOut, type CreatorDraftOwner, type CreatorForm } from '@/lib/use-creator-draft-owner';
import { getAccentClasses, IconButton, SegmentedControl, type SegmentedControlOption } from '@/components/DesignSystem';
import { videoRunShortSummary, videoSettingsSummary } from '../../../ugc-mobile/lib/creator-settings-summary/creator-settings-summary';
import { enhanceSeesReferencePictures } from '../../../ugc-mobile/lib/enhance-writers/enhance-writers';
import { referenceKeepWords } from '../../../ugc-mobile/lib/creator-run-fit/creator-run-fit';
import {
    fitVideoFormToModel,
    videoRunInputTally,
    videoRunOnModel,
    type VideoFormHeld,
    type VideoFormSettings,
    type VideoRunOnModel,
} from '@/lib/creator-video-candidates';
import {
    listedFromQuote,
    NO_SETTINGS_VARIANTS,
    optionPricePendingOf,
    optionPricesOf,
    settingsVariants,
    useQuotePrices,
    useSamePriceForEach,
} from '@/lib/use-quote-prices';
import {
    StudioBackgroundProcessingNotice,
    StudioElementHandle,
    StudioElementHandleList,
    StudioElementHandleText,
    StudioGenerationStatus,
    StudioMediaPreviewModal,
    StudioModelNotice,
    StudioOutOfDatePageNotice,
    StudioQuoteRetry,
    StudioRemixHydrationNotice,
    StudioRemixNotice,
    StudioRemixSlotsNotice,
    StudioUseOriginalButton,
} from '@/components/CreatorStudio';
import StudioModelPicker from '@/components/StudioModelPicker';
import CatalogAdditionalControls, { catalogChoiceDefault, catalogChoiceLabel, useAdditionalCatalogSettings } from '@/components/CatalogAdditionalControls';
import { previewOptionHint, SEEDANCE_PREVIEW_RESOLUTION, SEEDANCE_PREVIEW_WORDS } from '../../../ugc-mobile/lib/seedance-preview/seedance-preview';
import {
    LAYOUT_DOCUMENTED_MODEL_IDS,
    LAYOUT_REFERENCE_WORDS,
    layoutBlockAside,
    layoutGrammarForModel,
    layoutModelLine,
    readLayoutBlock,
    withoutLayoutBlock,
} from '../../../ugc-mobile/lib/layout-reference/layout-reference';
import {
    layoutClipOf,
    layoutLengthFollowed,
    layoutLengthOnSwitch,
    layoutLengthOutcome,
    layoutPromptOnModel,
    remixLayoutOutcome,
    remixOriginalClips,
    withLayoutClip,
    withoutLayoutClip,
} from '@/lib/creator-layout-reference';
import {
    addressNamesLayoutHandOff,
    addressWithoutLayoutHandOff,
    forgetLayoutHandOffWaiting,
    keepLayoutHandOffWaiting,
    LAYOUT_HAND_OFF_WORDS,
    layoutHandOffOpening,
    layoutHandOffStanding,
    layoutHandOffStillWaiting,
    readLayoutHandOff,
    readLayoutHandOffWaiting,
} from '@/lib/layout-handoff-client';
import { CreatorDoneLayout, CreatorDownloadButton, CreatorPostedNext, CreatorPublishPanel, useCreatorPublish } from '@/components/CreatorPublish';
import { creatorCanvasFollowsRun, creatorCanvasPhase, creatorCanvasSettledStatus, creatorCanvasTitle } from '@/lib/creator-canvas-phase';
import EnhancePromptButton from '@/components/EnhancePromptButton';
import { ALWAYS_ON_AUDIO_VIDEO_MODELS, clampVideoDuration, getDefaultVideoDuration, getVideoDurationRange, isValidVideoDuration, VIDEO_MODELS, VideoModelId, videoLengthOptions } from '@/lib/client-generation-models';
import { getVideoInputAffordances, getVideoRunAffordances } from '@/lib/generation-model-affordances';
import { heldLengthNote, lengthReading, planVideoRunInputs, type VideoRunInput } from '@/lib/creator-run-inputs';
import {
    framesLeftOutLine,
    planVideoInputSwitch,
    VIDEO_INPUT_SIDES,
    videoInputSides,
    videoInputsHint,
    videoInputView,
    type HeldVideoInputs,
    type VideoFrame,
    type VideoInputSide,
    type VideoInputSwitch,
} from '@/lib/creator-video-inputs';
import type { CatalogGenerationInputAsset, CatalogGenerationRequestPayload } from '@/lib/generation-model-adapters';
import type { CatalogPrimitive, GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import {
    clearPendingWebStart,
    getCatalogDescriptorDefaultSettings,
    isAmbiguousWebStartFailure,
    loadPendingWebStart,
    requestWebGenerationStart,
    resolveCatalogModelId,
    resolveWebGenerationQuoteUi,
    savePendingWebStart,
    useWebGenerationModelCatalog,
    WebCatalogRequestError,
    webCatalogStartRequest,
    type PendingWebStart,
    type WebGenerationStartResponse,
} from '@/lib/generation-model-client';
import { catalogInputTooShort, catalogRunQuoteInput, catalogSettingsAtControlDefaults, GENERATION_PROMPT_CEILING } from '../../../ugc-mobile/lib/model-catalog/protocol';
import { modelSearchText } from '../../../ugc-mobile/lib/model-list-sections/model-list-sections';
import {
    creatorPromptViolation,
    promptLengthMeter,
    promptLimitFor,
} from '../../../ugc-mobile/lib/model-catalog/provider-prompt-limits';
import PromptLengthCounter from '@/components/PromptLengthCounter';
import { useAuth } from '@/components/AuthProvider';
import type { RemixMediaAssetDescriptor, RemixResolvedAsset, RemixSourcePost, RemixSourceResult } from '@/lib/remix-source';
import { buildRemixTopUpHref } from '@/lib/pricing-return';
import {
    createRemixElementSeeds,
    getRemixNoticeDescription,
    getRemixReferenceCapWarning,
    getRemixRoomWarning,
    joinRemixRestoreWarnings,
    REMIX_RESTORE_WARNING,
    createRestoredRemixAssetState,
    getRemixRestoreWarning,
    getRemixResultReferenceLabel,
    isRemixResultReference,
    readRemixInputSlots,
    remixClipAssetIndex,
    remixSlotsInputSide,
    withoutRemixInputSlot,
    remixSourcePostField,
} from '@/lib/remix-source-client';
import { isSignedMediaUrlExpiring } from '@/lib/template-run-stable-media';
import { useRemixLinkRenewal } from '@/lib/use-remix-link-renewal';
import { useRemixSourceRead } from '@/lib/use-remix-source-read';
import {
    openRemixInputSlots,
    readRemixSlotMentions,
    remixInputSlotPlaced,
    remixSlotAnsweringHandles,
    remixSlotFillNaming,
    remixInputSlotAction,
    remixInputSlotsNotice,
    remixInputSlotTitle,
    remixSlotMentionsMessage,
    withRemixSlotEnhancerReferences,
    type RemixInputSlot,
    type RemixInputSlotRole,
} from '../../../ugc-mobile/lib/remix-input-slots/remix-input-slots';
import {
    getPersistedFile,
    getPersistedImageElementRecords,
    getPersistedMediaRecords,
    getPersistedSubjectRecords,
    getPersistedValue,
    PERSISTED_MEDIA_KEYS,
    purgeLegacyPersistedMedia,
    removePersistedMedia,
    scopedPersistedMediaKey,
    setPersistedFile,
    setPersistedImageElementRecords,
    setPersistedMediaRecords,
    setPersistedSubjectRecords,
    setPersistedValue,
    type PersistedImageElementRecord,
    type PersistedMediaRecord,
    type PersistedSubjectRecord,
} from '@/lib/persisted-media';
import { loadCreatorDraft, saveCreatorDraft } from '@/lib/persisted-creator-draft';
import { keepsPromptOverSavedDraft, promptHoldsTyping } from '@/lib/creator-draft-prompt';
import { createSavedListWrites, namedSavedBesidePicks, savedBesidePicks } from '@/lib/creator-saved-references';
import { BACKGROUND_PROCESSING_ERROR, getBackgroundProcessingCopy } from '@/lib/generation-feedback';
import { createGenerationIdempotencyKey } from '@/lib/generation-idempotency-client';
import {
    announceGenerationStarted,
    fetchCreatorActiveRun,
    fetchGenerationStatusWithRetry,
    isGenerationStatusAbortError,
    waitForNextGenerationStatusPoll,
    type GenerationStatusResponse,
    useAnnounceRunOnPage,
} from '@/lib/generation-status-client';
import {
    assignElementHandles,
    assignMediaReferenceHandles,
    assignRemixElementHandles,
    assignSubjectHandles,
    createElementHandleReplacementMap,
    createElementId,
    extractMentionedHandles,
    extractPromptHandles,
    findUnknownPromptHandles,
    getMentionQueryAtCaret,
    insertHandleIntoPrompt,
    nameReferencesTogether,
    remixReferencesBesideOwn,
    removePromptHandle,
    replacePromptHandles,
    type ImageElementDescriptor,
} from '@/lib/image-elements';
import {
    createSeedanceAssetMetadata,
    getSeedanceAssetSourceName,
    getSeedanceAssetStatusLabel,
    isSeedance2VideoModelId,
    type SeedanceAssetCollections,
    type SeedanceAssetKind,
    type SeedanceAssetMetadata,
} from '@/lib/seedance-assets';
import {
    createLocalGenerationTiming,
    estimateGenerationDurationMs,
    freezeGenerationTiming,
    getCurrentTimestampMs,
    getGenerationTimingSummaryLabel,
    type GenerationTiming,
} from '@/lib/generation-timing';
import { useCreatorQuote } from '@/lib/use-creator-quote';
import { openingSetting, type CreatorOpening } from '@/lib/creator-opening';
import { useOpeningCost } from '@/lib/use-opening-cost';
import { reloadBroughtBackThisBuild, reloadForNewerBuild, useDeploymentRefresh } from '@/lib/use-deployment-refresh';
import { useNameDrafts } from '@/lib/use-name-drafts';
import { useTicker } from '@/lib/use-ticker';
import { useFieldValueBeforeHydration } from '@/lib/use-field-value-before-hydration';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';
import { useUnmountSignal } from '@/lib/use-unmount-signal';
import { isUploadCancelledError, UploadCancelledError } from '@/lib/upload-queue';
import {
    inspectPromptQuality,
    type PromptEnhancementWarning,
} from '@/lib/prompt-quality';
import type { StorageMediaKind } from '@/lib/storage-upload-mime-policy';
import {
    refreshTemporaryMediaUrl,
    TEMPORARY_MEDIA_UPLOAD_LIMITS,
    TemporaryMediaReadUrlError,
    uploadMediaToTemporaryStorage,
    type TemporaryMediaUploadOptions,
} from '@/lib/temporary-media-upload';
import { readVideoDurationSeconds } from '@/lib/video-metadata-probe';
import { RECLAIM_AFTER_HOURS } from '@/lib/media-upload-reclaim';

interface MultiShot {
    id: string;
    prompt: string;
    duration: number;
}

/** The shots the page opens on. */
function openingShots(): MultiShot[] {
    return [{ id: '1', prompt: '', duration: 5 }];
}

const KLING_VIDEO_ELEMENT_LIMIT = 3;
const KLING_VIDEO_ELEMENT_MAX_BYTES = 50 * 1024 * 1024;

/**
 * Shots per multi-shot run: Kie's multi_prompt takes at most 5 for Kling 3.0 and 6 for
 * Kling O3. The prompt check refuses a run past them with the same numbers
 * (src/lib/prompt-quality.ts), and the app holds its shot editor to them too
 * (catalogMultiShotLimits); no descriptor publishes them yet.
 */
const MULTI_SHOT_MAX_SHOTS: Readonly<Partial<Record<string, number>>> = {
    'kling-3.0-video': 5,
    'kling-o3': 6,
};

/**
 * The form the page draws until a model is picked when its server could hand it no opening (a
 * remix, or a catalog it could not read): Kling 3.0's, the catalog default until 2026-10-28. At
 * the first pick a setting still at its drawn value takes the picked model's published default.
 */
const STAND_IN_FORM = {
    modelId: 'kling-3.0-video',
    mode: 'std',
    aspectRatio: '16:9',
    sound: false,
    resolution: '720p',
    fixedLens: false,
    isMultiShot: false,
    duration: 5,
} as const;

type DrawnVideoSettings = {
    mode: string;
    aspectRatio: string;
    sound: boolean;
    resolution: string;
    fixedLens: boolean;
    isMultiShot: boolean;
    duration: number;
};

type DrawnVideoForm = DrawnVideoSettings & { modelId: VideoModelId };

/**
 * The form the page draws until its first pick: the server's opening (`CreatorOpening`) as that
 * pick would set it on the stand-in, so on the revision the server read nothing changes.
 */
function drawnVideoForm(opening: CreatorOpening | null): DrawnVideoForm {
    // A length is a number, or a choice's string in some descriptors ("4").
    const duration = Number(opening?.settings.duration ?? Number.NaN);
    return {
        modelId: (opening?.modelId ?? STAND_IN_FORM.modelId) as VideoModelId,
        mode: openingSetting<string>(opening, 'mode', STAND_IN_FORM.mode),
        aspectRatio: openingSetting<string>(opening, 'aspectRatio', STAND_IN_FORM.aspectRatio),
        sound: openingSetting<boolean>(opening, 'sound', STAND_IN_FORM.sound),
        resolution: openingSetting<string>(opening, 'resolution', STAND_IN_FORM.resolution),
        fixedLens: openingSetting<boolean>(opening, 'fixedLens', STAND_IN_FORM.fixedLens),
        isMultiShot: openingSetting<boolean>(opening, 'isMultiShot', STAND_IN_FORM.isMultiShot),
        duration: Number.isFinite(duration) ? duration : STAND_IN_FORM.duration,
    };
}

/** A multi-shot run's length, as the server derives it from the shots: each one whole and at least a second. */
function multiShotTotalDuration(shots: readonly { duration: number }[]): number {
    return shots.reduce((total, shot) => total + Math.max(1, Math.round(shot.duration)), 0);
}

/**
 * How long a file uploaded for a run is sent again by its staged path rather than
 * uploaded once more. The reclaim sweep deletes a staged object a run has used
 * RECLAIM_AFTER_HOURS after it was signed; eight hours short of that stays clear of it.
 */
const STAGED_UPLOAD_REUSE_MS = (RECLAIM_AFTER_HOURS - 8) * 60 * 60 * 1000;

/** Where a reference's file was uploaded for a run, and when. */
type StagedUpload = { storagePath: string; signedUrl: string; uploadedAt: number };

/**
 * A reference file staged for a run: the object uploaded for an earlier run, under a
 * fresh link, while it is younger than STAGED_UPLOAD_REUSE_MS, or a new upload. Every
 * press used to upload every reference again, each one a sign request against the
 * account's limit (`TEMPORARY_MEDIA_UPLOAD_SIGN_RATE_LIMIT`). An object the sweep took anyway answers
 * MEDIA_OBJECT_NOT_FOUND, and the file goes up again. `press`: the account it goes up
 * for, and the signal that stops it (another owner's form taking this one's place),
 * then or as it ends, so nothing keeps it.
 */
async function stageReferenceFile(
    file: File,
    staged: StagedUpload | null | undefined,
    press: TemporaryMediaUploadOptions,
): Promise<StagedUpload> {
    if (staged && Date.now() - staged.uploadedAt < STAGED_UPLOAD_REUSE_MS) {
        try {
            const signedUrl = await refreshTemporaryMediaUrl(staged.storagePath, press);
            if (press.signal?.aborted) throw new UploadCancelledError();
            return { ...staged, signedUrl };
        } catch (refreshError) {
            if (!(refreshError instanceof TemporaryMediaReadUrlError && refreshError.code === 'MEDIA_OBJECT_NOT_FOUND')) {
                throw refreshError;
            }
        }
    }
    const upload = await uploadMediaToTemporaryStorage(file, press);
    if (press.signal?.aborted) throw new UploadCancelledError();
    return { storagePath: upload.storagePath, signedUrl: upload.signedUrl, uploadedAt: Date.now() };
}

const PICKED_FILE_RULES: Record<StorageMediaKind, { use: string; limitFor: string }> = {
    image: { use: 'a JPEG, PNG, WebP, GIF, AVIF or HEIC image', limitFor: 'an image' },
    video: { use: 'an MP4, MOV, WebM or M4V video', limitFor: 'a video' },
    audio: { use: 'an MP3, AAC, WAV, OGG or WebM audio file', limitFor: 'an audio file' },
};

/**
 * The picked files the upload step will take, and a sentence naming each one it would
 * refuse. A refused file used to be kept and saved, and every Generate then failed on
 * it without saying which file it was.
 */
function screenPickedFiles(files: File[], kind: StorageMediaKind): { accepted: File[]; refusal: string | null } {
    const maxBytes = TEMPORARY_MEDIA_UPLOAD_LIMITS.maxBytesByKind[kind];
    const rules = PICKED_FILE_RULES[kind];
    const refusals: string[] = [];
    const accepted = files.filter((file) => {
        const name = file.name || 'This file';
        if (!TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType(kind, file.type)) {
            refusals.push(`${name} can’t be used: add ${rules.use}.`);
            return false;
        }
        if (file.size > maxBytes) {
            refusals.push(`${name} is over the ${Math.round(maxBytes / (1024 * 1024))} MB limit for ${rules.limitFor}.`);
            return false;
        }
        return true;
    });
    return { accepted, refusal: refusals.length > 0 ? refusals.join(' ') : null };
}

/** What the column's bar says when picks were left out because the model takes no more. */
function droppedPicksNotice(added: number, picked: number, limit: number, noun: string): string | null {
    if (added >= picked) return null;
    return `Added ${added} of ${picked}: this model takes up to ${limit} ${noun}${limit === 1 ? '' : 's'}.`;
}

const START_UNCONFIRMED_MESSAGE = 'We couldn’t confirm your generation started. Check again — that can’t start a second run.';

/**
 * The link a remixed clip or track is sent by: its own, or for an asset id that an
 * older run kept in its place, the link the asset was prepared from. The server
 * measures it, so only an https link will do.
 */
function measurableRemixLink(value: string, asset: SeedanceAssetMetadata | undefined): string | null {
    const url = /^https:\/\//i.test(value) ? value : asset?.sourceUrl ?? null;
    return url && /^https:\/\//i.test(url) ? url : null;
}

/** A run the provider ended as failed. Every failed settlement returns the run's credits. */
class VideoRunFailedError extends Error {}

/** The measured lengths a REFERENCE_DURATION_CHANGED refusal carries, by the place of each input in the request. */
function readMeasuredInputDurations(details: Readonly<Record<string, unknown>>): Array<{ index: number; durationSeconds: number }> {
    const inputs = details.inputs;
    if (!Array.isArray(inputs)) return [];
    return inputs.flatMap((entry) => {
        if (!entry || typeof entry !== 'object') return [];
        const { index, durationSeconds } = entry as { index?: unknown; durationSeconds?: unknown };
        return typeof index === 'number' && Number.isInteger(index) && index >= 0
            && typeof durationSeconds === 'number' && Number.isFinite(durationSeconds) && durationSeconds > 0
            ? [{ index, durationSeconds }]
            : [];
    });
}

/**
 * What the form keeps through a reload, a top-up round trip or a lost session, per
 * account (persisted-creator-draft.ts). Only the files used to come back; the prompt,
 * the model and every setting were lost. The reference mode is not kept: the page
 * reads it from what is attached.
 */
type VideoCreatorDraft = {
    prompt: string;
    modelId: string;
    mode: string;
    aspectRatio: string;
    sound: boolean;
    resolution: string;
    fixedLens: boolean;
    isMultiShot: boolean;
    shots: MultiShot[];
    duration: number;
    additionalSettings: { modelId: string; values: Record<string, CatalogPrimitive> };
    /** The inputs' side last picked: frames or references (the artboard Inputs). */
    inputSide: VideoInputSide;
    /** What the page drew, saved with a draft that has no model yet (`modelId: ''`). */
    drawn?: Partial<DrawnVideoSettings>;
};

/**
 * A saved draft, field by field: a build that saved it may have shaped it otherwise,
 * and a field this build cannot read is left at what the page has.
 */
function readVideoCreatorDraft(value: unknown): Partial<VideoCreatorDraft> {
    if (!value || typeof value !== 'object') return {};
    const stored = value as Record<string, unknown>;
    const text = (key: string) => (typeof stored[key] === 'string' ? stored[key] as string : undefined);
    const flag = (key: string) => (typeof stored[key] === 'boolean' ? stored[key] as boolean : undefined);
    const modelId = text('modelId');
    const shots = Array.isArray(stored.shots)
        ? stored.shots.flatMap((shot, index): MultiShot[] => {
            if (!shot || typeof shot !== 'object') return [];
            const { id, prompt, duration } = shot as Record<string, unknown>;
            return typeof prompt === 'string' && typeof duration === 'number' && Number.isFinite(duration)
                ? [{ id: typeof id === 'string' && id ? id : `${index + 1}`, prompt, duration: Math.min(12, Math.max(1, Math.round(duration))) }]
                : [];
        })
        : undefined;
    const additional = stored.additionalSettings as { modelId?: unknown; values?: unknown } | undefined;
    const additionalValues = additional && typeof additional.values === 'object' && additional.values !== null
        ? Object.fromEntries(Object.entries(additional.values as Record<string, unknown>).filter(([, setting]) => (
            typeof setting === 'string' || typeof setting === 'number' || typeof setting === 'boolean'
        ))) as Record<string, CatalogPrimitive>
        : null;
    const duration = typeof stored.duration === 'number' && Number.isFinite(stored.duration) ? stored.duration : undefined;
    const drawn = stored.drawn && typeof stored.drawn === 'object' ? savedVideoFormValues(readVideoCreatorDraft(stored.drawn)) : undefined;
    return {
        prompt: text('prompt')?.slice(0, GENERATION_PROMPT_CEILING),
        modelId: modelId && modelId in VIDEO_MODELS ? modelId : undefined,
        mode: text('mode'),
        aspectRatio: text('aspectRatio'),
        sound: flag('sound'),
        resolution: text('resolution'),
        fixedLens: flag('fixedLens'),
        isMultiShot: flag('isMultiShot'),
        shots: shots && shots.length > 0 ? shots : undefined,
        duration,
        additionalSettings: additionalValues && typeof additional?.modelId === 'string'
            ? { modelId: additional.modelId, values: additionalValues }
            : undefined,
        inputSide: stored.inputSide === 'frames' || stored.inputSide === 'references' ? stored.inputSide : undefined,
        drawn,
    };
}

/** The page's own settings a saved draft holds, as the restore puts them in the form. */
function savedVideoFormValues(draft: Partial<VideoCreatorDraft>) {
    return {
        ...(draft.mode !== undefined ? { mode: draft.mode } : {}),
        ...(draft.aspectRatio ? { aspectRatio: draft.aspectRatio } : {}),
        ...(draft.sound !== undefined ? { sound: draft.sound } : {}),
        ...(draft.resolution !== undefined ? { resolution: draft.resolution } : {}),
        ...(draft.fixedLens !== undefined ? { fixedLens: draft.fixedLens } : {}),
        ...(draft.isMultiShot !== undefined ? { isMultiShot: draft.isMultiShot } : {}),
        ...(draft.duration !== undefined ? { duration: draft.duration } : {}),
    };
}

/**
 * Whether a saved draft's settings are its model's published defaults (catalogSettingsAtControlDefaults):
 * the page's own and the extra ones it saved for that model.
 */
function savedVideoSettingsAtDefaults(draft: Partial<VideoCreatorDraft>, descriptor: GenerationModelDescriptor): boolean {
    const saved: Record<string, unknown> = {
        ...(draft.additionalSettings?.modelId === draft.modelId ? draft.additionalSettings?.values : undefined),
        ...savedVideoFormValues(draft),
    };
    return catalogSettingsAtControlDefaults(descriptor.controls, (control) => saved[control.key]);
}

/** Single shot or multi-shot: the segmented control, in the app's words. */
const SHOT_MODE_OPTIONS: readonly SegmentedControlOption<'single' | 'multi'>[] = [
    { value: 'single', label: 'Single shot' },
    { value: 'multi', label: 'Multi-shot' },
];

/**
 * The run in flight, as it was started: its frame's shape, its settings' line, its prompt,
 * and the credits it holds (the price sent with it, then the start's own answer).
 */
type VideoRunShape = {
    aspectRatio: string | null;
    label: string | null;
    prompt: string | null;
    cost: number | null;
    /** The start answered: the run is the server's, and holds its credits, so the page may be left. */
    answered: boolean;
};

/** A multi-shot run's prompt as one caption: its shots' prompts in order. */
function shotsPrompt(shots: ReadonlyArray<{ prompt: string }>) {
    return shots.map((shot) => shot.prompt.trim()).filter(Boolean).join(' · ') || null;
}

/** A run's model as its chip names it, where all the page knows of the run is its model: a start sent before, a run picked up on load. */
function videoModelName(modelId: unknown): string | null {
    return typeof modelId === 'string' ? (VIDEO_MODELS as Record<string, { displayName: string } | undefined>)[modelId]?.displayName ?? null : null;
}

/** The shape and prompt of a start that was sent, read off its saved body. */
function runShapeOfStart(body: Record<string, unknown>): VideoRunShape {
    const settings = body.settings && typeof body.settings === 'object' ? body.settings as Record<string, unknown> : {};
    const shots = Array.isArray(body.shots)
        ? body.shots.filter((shot): shot is { prompt: string } => typeof (shot as { prompt?: unknown })?.prompt === 'string')
        : [];
    return {
        aspectRatio: typeof settings.aspectRatio === 'string' ? settings.aspectRatio : null,
        label: videoModelName(body.modelId),
        prompt: shots.length > 0 ? shotsPrompt(shots) : (typeof body.prompt === 'string' && body.prompt.trim() ? body.prompt.trim() : null),
        cost: typeof body.expectedCostCredits === 'number' ? body.expectedCostCredits : null,
        answered: false,
    };
}

/** A settings group's columns: its options on one row where up to five fit. */
function choiceColumns(count: number): 3 | 4 | 5 {
    return count <= 3 ? 3 : count === 4 ? 4 : 5;
}

/**
 * The longest length range priced as buttons, one a second (Seedance 2 Mini's 4 to 15s):
 * each length shows its price. A longer range (Wan 3.0's 2 to 30s) keeps its slider,
 * which shows the price of the length it is on.
 */
const PRICED_LENGTH_BUTTONS_MAX = 15;
function PromptQualityWarnings({ warnings }: { warnings: PromptEnhancementWarning[] }) {
    if (warnings.length === 0) {
        return null;
    }

    return (
        <div className="mb-3 rounded-ui-lg border border-amber-500/20 bg-amber-500/10 p-3">
            <p className="text-xs font-semibold text-amber-200">Prompt quality</p>
            <div className="mt-2 space-y-2">
                {warnings.slice(0, 4).map((warning) => (
                    <div key={warning.code} className="text-sm text-amber-100">
                        <p>{warning.message}</p>
                        {warning.fixHint ? (
                            <p className="mt-0.5 text-xs text-amber-200/70">{warning.fixHint}</p>
                        ) : null}
                    </div>
                ))}
            </div>
        </div>
    );
}

interface UploadPreviewState {
    type: 'image' | 'video';
    src: string;
    alt: string;
    title: string;
}

/** What a creator can set by hand while a remix loads, which its answer then leaves as they set it. */
type VideoRemixField = 'model' | 'mode' | 'aspectRatio' | 'resolution' | 'duration' | 'sound' | 'fixedLens' | 'isMultiShot' | 'inputSide';

interface VideoWorkflowSettings {
    model?: VideoModelId;
    isMultiShot?: boolean;
    multiPrompts?: MultiShot[];
    mode?: string;
    aspectRatio?: string;
    sound?: boolean;
    duration?: number;
    resolution?: string;
    fixedLens?: boolean;
    elements?: ImageElementDescriptor[];
    promptMode?: 'element-mentions-v1';
    compiledPrompt?: string;
    referenceMode?: 'frames' | 'elements' | 'references';
    startFrame?: RemixMediaAssetDescriptor;
    endFrame?: RemixMediaAssetDescriptor;
    referenceVideoUrls?: string[];
    referenceAudioUrls?: string[];
    /** The @handle the prompt mentions each of those by, in the same order, null for one without. */
    referenceVideoHandles?: Array<string | null>;
    referenceAudioHandles?: Array<string | null>;
    preparedAudioIds?: string[];
    characterIds?: string[];
    klingVideoElements?: KlingVideoElementDescriptor[];
    seedanceAssets?: SeedanceAssetCollections;
}

function revokeObjectUrl(url: string | null) {
    if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url);
    }
}

/** What a Seedance asset step changes on a card: its upload and its asset. */
type AssetStepCard = {
    id: string;
    file: File | null;
    providerUrl: string | null;
    storagePath?: string | null;
    staged: StagedUpload | null;
    seedanceAsset: SeedanceAssetMetadata;
};

/**
 * A Seedance asset step's result laid on its card as the cards are once the step ends, or null
 * when the card is gone or holds another file: Replace keeps a card's id, and the original's
 * upload or asset is not the new file's. Only what the step changes is taken from it, so a
 * rename made meanwhile stays.
 */
function landAssetStep<T extends AssetStepCard>(current: readonly T[], before: T, after: T): T[] | null {
    const index = current.findIndex((card) => card.id === before.id && card.file === before.file);
    if (index === -1) return null;
    const next = [...current];
    next[index] = {
        ...current[index],
        providerUrl: after.providerUrl,
        storagePath: after.storagePath,
        staged: after.staged,
        seedanceAsset: after.seedanceAsset,
    };
    return next;
}

type VideoElementDraft = ImageElementDescriptor & {
    file: File | null;
    previewUrl: string;
    providerUrl: string | null;
    source: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    seedanceAsset: SeedanceAssetMetadata;
    /** The upload of `file` an earlier run or preparation made, sent again while it lasts. */
    staged: StagedUpload | null;
    /**
     * Brought back by a remix from its original. Replace makes it the creator's own and it stays
     * replaceable (the artboard Remix: "Replace the photos to make it yours").
     */
    restoredFromRemix: boolean;
};

type VideoElementSeed = {
    id?: string;
    displayName?: string;
    handle?: string | null;
    file: File | null;
    previewUrl: string;
    providerUrl?: string | null;
    storagePath?: string | null;
    source?: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    seedanceAsset?: Partial<SeedanceAssetMetadata>;
    staged?: StagedUpload | null;
    /** Defaults to whether it came from a remix (`source`). */
    restoredFromRemix?: boolean;
};

type SeedanceMediaReferenceDraft = {
    id: string;
    displayName: string;
    /**
     * The @handle the prompt mentions it by, on a model whose clips or tracks take names
     * (`takesNames`): the start writes the model's own word for it there ("Video1").
     */
    handle: string;
    file: File | null;
    previewUrl: string;
    providerUrl: string | null;
    storagePath: string | null;
    source: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    durationSeconds?: number | null;
    seedanceAsset: SeedanceAssetMetadata;
    staged: StagedUpload | null;
    /** Brought back by a remix from its original, and replaceable (as a picture's is). */
    restoredFromRemix: boolean;
    /**
     * A reference video marked as the run's layout (`creator-layout-reference.ts`): at most one,
     * and then the first. The page's and the browser's saved clip's alone, never sent.
     */
    role?: 'layout' | null;
};

/**
 * A clip or a track as its card will hold it, with no handle until the form gives it one that no
 * other reference on it has (`commitReferenceVideos`, `commitReferenceAudios`).
 */
type UnnamedMediaReference = Omit<SeedanceMediaReferenceDraft, 'handle'> & { handle?: string | null };

type SeedanceMediaReferenceSeed = {
    id?: string;
    displayName?: string;
    handle?: string | null;
    file: File | null;
    previewUrl: string;
    providerUrl?: string | null;
    storagePath?: string | null;
    source?: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    durationSeconds?: number | null;
    seedanceAsset?: Partial<SeedanceAssetMetadata>;
    staged?: StagedUpload | null;
    restoredFromRemix?: boolean;
    role?: 'layout' | null;
};

type KlingVideoElementDescriptor = {
    id?: string | null;
    url?: string | null;
    handle?: string | null;
    displayName?: string | null;
    storagePath?: string | null;
    sourceGenerationId?: string | null;
};

type KlingVideoElementDraft = {
    id: string;
    displayName: string;
    handle: string;
    file: File | null;
    previewUrl: string;
    providerUrl: string | null;
    storagePath: string | null;
    source: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    durationSeconds?: number | null;
    staged: StagedUpload | null;
};

type KlingSubjectImageDraft = {
    id: string;
    file: File | null;
    previewUrl: string;
    remoteUrl: string | null;
    storagePath: string | null;
    staged?: StagedUpload | null;
};

// A Kling O3 named multi-image subject: 2–4 images fused into one identity the
// prompt references as @handle. The handle is kept with the subject, as an
// element's is: see assignSubjectHandles.
type KlingSubjectDraft = {
    id: string;
    displayName: string;
    handle: string;
    images: KlingSubjectImageDraft[];
};

// A subject on its way in: a new one, a saved one, or one just renamed, which
// has given up its handle to take the handle of its new name.
type KlingSubjectSeed = Omit<KlingSubjectDraft, 'handle'> & { handle?: string | null };

// What this page's draft fills a run's slots from, and the inputs a run sends as
// planned from it before any upload (creator-run-inputs.ts).
type PageVideoRunMedia = {
    imageReference: VideoElementDraft;
    reference: SeedanceMediaReferenceDraft;
    videoElement: KlingVideoElementDraft;
    subjectImage: KlingSubjectImageDraft;
};
type PageVideoRunInput = VideoRunInput<PageVideoRunMedia>;

// How many subjects a run takes, and how many pictures make one. Read off the model's
// catalog descriptor, which is how the native creator reads them too.
type SubjectLimits = { maxNamed: number; imagesPerSubject: { min: number; max: number } };

function KlingSubjectsEditor({
    subjects,
    limits,
    disabled,
    onChange,
    onRename,
    onRefusedFiles,
    onInsert,
    slots = [],
    onFillSlot,
    onRequestRemove,
}: {
    subjects: KlingSubjectDraft[];
    limits: SubjectLimits;
    disabled: boolean;
    onChange: (next: KlingSubjectSeed[]) => void;
    onRename: (subjectId: string, displayName: string) => void;
    onRefusedFiles: (message: string | null) => void;
    /** Puts a subject's @handle where the creator is writing, as a reference tile's handle does. */
    onInsert: (handle: string) => void;
    /**
     * The subjects a remix was not given, each an empty subject under the handle the prompt
     * mentions it by (owner, 2026-11-03): pictures added to one make it the remixer's own.
     */
    slots?: ShownRemixSlot[];
    onFillSlot?: (slot: ShownRemixSlot, files: File[]) => void;
    /** Remove, asked first by the page, as every reference's is; without it the subject goes at once. */
    onRequestRemove?: (subjectId: string) => void;
}) {
    const KLING_SUBJECT_LIMIT = limits.maxNamed;
    const KLING_SUBJECT_MIN_IMAGES = limits.imagesPerSubject.min;
    const KLING_SUBJECT_MAX_IMAGES = limits.imagesPerSubject.max;
    // A name while it is being typed. It becomes the subject's name, and the
    // handle and the prompt follow it, when the field is left or Enter is pressed.
    const names = useNameDrafts();

    const commitNameDraft = (subject: KlingSubjectDraft) => {
        const draftValue = names.takeDraft(subject.id);
        if (draftValue === undefined) return;

        const trimmed = draftValue.trim();
        if (!trimmed || trimmed === subject.displayName) return;

        onRename(subject.id, trimmed);
    };

    const addSubject = () => {
        if (subjects.length >= KLING_SUBJECT_LIMIT) return;
        onChange([...subjects, {
            id: `subject-${crypto.randomUUID()}`,
            displayName: `Subject ${subjects.length + 1}`,
            images: [],
        }]);
    };

    const updateSubject = (subjectId: string, updates: Partial<KlingSubjectDraft>) => {
        onChange(subjects.map((subject) => (subject.id === subjectId ? { ...subject, ...updates } : subject)));
    };

    const removeSubject = (subjectId: string) => {
        const subject = subjects.find((candidate) => candidate.id === subjectId);
        subject?.images.forEach((image) => revokeObjectUrl(image.previewUrl));
        names.dropDraft(subjectId);
        onChange(subjects.filter((candidate) => candidate.id !== subjectId));
    };

    const addImages = (subjectId: string, files: FileList | null) => {
        if (!files || files.length === 0) return;
        const subject = subjects.find((candidate) => candidate.id === subjectId);
        if (!subject) return;
        const availableSlots = Math.max(0, KLING_SUBJECT_MAX_IMAGES - subject.images.length);
        const { accepted, refusal } = screenPickedFiles(Array.from(files), 'image');
        const added = accepted.slice(0, availableSlots);
        onRefusedFiles([
            refusal,
            accepted.length > added.length
                ? `Added ${added.length} of ${accepted.length}: a subject takes up to ${KLING_SUBJECT_MAX_IMAGES} images.`
                : null,
        ].filter(Boolean).join(' ') || null);
        if (added.length === 0) return;
        const nextImages = added.map((file) => ({
            id: `subject-image-${crypto.randomUUID()}`,
            file,
            previewUrl: URL.createObjectURL(file),
            remoteUrl: null,
            storagePath: null,
        }));
        updateSubject(subjectId, { images: [...subject.images, ...nextImages] });
    };

    const removeImage = (subjectId: string, imageId: string) => {
        const subject = subjects.find((candidate) => candidate.id === subjectId);
        if (!subject) return;
        const image = subject.images.find((candidate) => candidate.id === imageId);
        if (image) revokeObjectUrl(image.previewUrl);
        updateSubject(subjectId, { images: subject.images.filter((candidate) => candidate.id !== imageId) });
    };

    return (
        <div>
            <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                    <h2 className="text-sm font-semibold text-white">Named subjects</h2>
                    <p className="mt-1 text-sm text-zinc-400">
                        Give each subject 2–4 images of the same person or product, then mention its @handle in the prompt or shot prompts.
                    </p>
                </div>
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-300">
                    {subjects.length}/{KLING_SUBJECT_LIMIT}
                </span>
            </div>

            {(subjects.length > 0 || slots.length > 0) && (
                <div className="mb-4 space-y-3">
                    {subjects.map((subject) => {
                        const imageCountOk = subject.images.length >= KLING_SUBJECT_MIN_IMAGES
                            && subject.images.length <= KLING_SUBJECT_MAX_IMAGES;
                        return (
                            <div key={subject.id} className="rounded-2xl border border-zinc-700/40 bg-black/35 p-3">
                                {/* The handle is made from the name, so a long name gives a long handle.
                                    It stays beside the name field while it takes no more than half of
                                    their line, and leaves the field 10rem on a wide one. A longer handle
                                    takes the next line, whole. The remove button is outside that pair,
                                    so it stays at the end of the field's line; its top margin, half of
                                    what the field's height has over its own, keeps it level with the field. */}
                                <div className="mb-3 flex items-start gap-2">
                                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                        <input
                                            type="text"
                                            value={names.drafts[subject.id] ?? subject.displayName}
                                            disabled={disabled}
                                            onChange={(event) => names.setDraft(subject.id, event.target.value)}
                                            onBlur={() => commitNameDraft(subject)}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') {
                                                    event.preventDefault();
                                                    commitNameDraft(subject);
                                                    event.currentTarget.blur();
                                                }

                                                if (event.key === 'Escape') {
                                                    names.dropDraft(subject.id);
                                                    event.currentTarget.blur();
                                                }
                                            }}
                                            className="min-w-[min(50%_-_0.5rem,10rem)] flex-1 rounded-2xl border border-white/10 bg-black/45 px-3 py-2 text-sm text-white outline-none transition focus:border-emerald-500/40"
                                            placeholder="Subject name"
                                        />
                                        <StudioElementHandle
                                            handle={subject.handle}
                                            className="rounded-full border border-white/8 bg-white/[0.03] px-2.5 py-1 text-xs font-semibold text-emerald-300"
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => (onRequestRemove ? onRequestRemove(subject.id) : removeSubject(subject.id))}
                                        className="mt-[calc(0.375rem+1px)] shrink-0 rounded-full bg-black/60 p-1.5 text-white transition hover:bg-red-500"
                                        aria-label={`Remove ${subject.displayName}`}
                                    >
                                        <X className="h-3 w-3" />
                                    </button>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {subject.images.map((image) => (
                                        <div key={image.id} className="relative h-16 w-16 overflow-hidden rounded-xl border border-white/10 bg-black">
                                            {/* eslint-disable-next-line @next/next/no-img-element */}
                                            <img src={image.previewUrl || image.remoteUrl || undefined} alt="" className="h-full w-full object-cover" />
                                            <button
                                                type="button"
                                                disabled={disabled}
                                                onClick={() => removeImage(subject.id, image.id)}
                                                className="absolute right-0.5 top-0.5 rounded-full bg-black/70 p-0.5 text-white transition hover:bg-red-500"
                                                aria-label="Remove subject image"
                                            >
                                                <X className="h-2.5 w-2.5" />
                                            </button>
                                        </div>
                                    ))}
                                    {subject.images.length < KLING_SUBJECT_MAX_IMAGES && (
                                        <label className={`flex h-16 w-16 cursor-pointer items-center justify-center rounded-xl border border-dashed border-white/15 text-zinc-400 transition hover:border-emerald-500/40 hover:text-emerald-300 ${disabled ? 'pointer-events-none opacity-50' : ''}`}>
                                            <Plus className="h-4 w-4" />
                                            <input
                                                type="file"
                                                accept="image/*"
                                                multiple
                                                disabled={disabled}
                                                className="hidden"
                                                onChange={(event) => {
                                                    addImages(subject.id, event.target.files);
                                                    event.target.value = '';
                                                }}
                                            />
                                        </label>
                                    )}
                                </div>
                                <div className="mt-2 flex items-center justify-between gap-2">
                                    <p className={`text-xs font-semibold ${imageCountOk ? 'text-[var(--ui-text-faint)]' : 'text-amber-300'}`}>
                                        {subject.images.length}/{KLING_SUBJECT_MAX_IMAGES} images{imageCountOk ? '' : ` — add at least ${KLING_SUBJECT_MIN_IMAGES}`}
                                    </p>
                                    <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() => onInsert(subject.handle)}
                                        aria-label={`Insert ${subject.handle}`}
                                        className={CREATOR_REFERENCE_CHIP_CLASS}
                                    >
                                        Insert
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                    {slots.map((slot) => (
                        <CreatorRemixSlotTile
                            key={slot.id}
                            as="div"
                            frame="none"
                            accent="video"
                            slotId={slot.id}
                            title={slot.title}
                            action={slot.action}
                            accept="image/*"
                            multiple
                            handleClassName={HANDLE_CLASSES.video}
                            disabled={disabled}
                            onFiles={(files) => onFillSlot?.(slot, files)}
                        />
                    ))}
                </div>
            )}

            {subjects.length < KLING_SUBJECT_LIMIT && (
                <button
                    type="button"
                    disabled={disabled}
                    onClick={addSubject}
                    className="rounded-full border border-white/10 bg-white/[0.03] px-4 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-white/[0.08]"
                >
                    Add subject
                </button>
            )}

            {subjects.length > 0 && (
                <p className="mt-3 text-xs text-zinc-500">
                    Named subjects replace frames and reference images for this run.
                </p>
            )}
        </div>
    );
}

type KlingVideoElementSeed = {
    id?: string | null;
    displayName?: string | null;
    handle?: string | null;
    file: File | null;
    previewUrl: string;
    providerUrl?: string | null;
    storagePath?: string | null;
    source?: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    durationSeconds?: number | null;
    staged?: StagedUpload | null;
};

/** A handle's colour by the kind of what it names, on its tile, in its details and in the "@" menu. */
const HANDLE_CLASSES = { image: 'text-sky-300', video: 'text-emerald-300', audio: 'text-violet-300' } as const;

type PromptMentionCandidate = {
    id: string;
    displayName: string;
    handle: string;
    kind: 'image' | 'video' | 'audio';
    /** What the "@" menu shows for it: the picture, the clip, or a subject's first picture. A track has none. */
    previewUrl: string | null;
};

/** `othersHandles`: those the form's clips and tracks hold, which no new picture takes. */
function hydrateVideoElements(seeds: VideoElementSeed[], othersHandles: Iterable<string> = []): VideoElementDraft[] {
    return assignElementHandles(seeds, othersHandles).map((seed) => ({
        id: seed.id ?? createElementId(),
        displayName: seed.displayName,
        handle: seed.handle,
        file: seed.file,
        previewUrl: seed.previewUrl,
        providerUrl: seed.providerUrl ?? null,
        storagePath: seed.storagePath ?? null,
        source: seed.source ?? 'upload',
        sourceGenerationId: seed.sourceGenerationId ?? null,
        seedanceAsset: createSeedanceAssetMetadata({
            assetType: 'Image',
            sourceUrl: seed.providerUrl ?? seed.previewUrl ?? null,
            ...seed.seedanceAsset,
        }),
        staged: seed.staged ?? null,
        restoredFromRemix: seed.restoredFromRemix ?? seed.source === 'remix',
    }));
}

function hydrateSeedanceMediaReferences(
    assetType: SeedanceAssetKind,
    seeds: SeedanceMediaReferenceSeed[]
): UnnamedMediaReference[] {
    return seeds.map((seed, index) => ({
        id: seed.id ?? createElementId(),
        displayName: seed.displayName ?? `${assetType} reference ${index + 1}`,
        handle: seed.handle ?? null,
        file: seed.file,
        previewUrl: seed.previewUrl,
        providerUrl: seed.providerUrl ?? null,
        storagePath: seed.storagePath ?? null,
        source: seed.source ?? 'upload',
        sourceGenerationId: seed.sourceGenerationId ?? null,
        durationSeconds: typeof seed.durationSeconds === 'number' ? seed.durationSeconds : null,
        seedanceAsset: createSeedanceAssetMetadata({
            assetType,
            sourceUrl: seed.providerUrl ?? seed.previewUrl ?? null,
            ...seed.seedanceAsset,
        }),
        staged: seed.staged ?? null,
        restoredFromRemix: seed.restoredFromRemix ?? seed.source === 'remix',
        ...(seed.role === 'layout' ? { role: 'layout' as const } : {}),
    }));
}

/**
 * How many reference clips and tracks a model takes: the limits it publishes, which
 * the panel and the run read for the model on screen. The remix restore asks for the
 * model it is about to show, so a remix attaches no clip or track that model has no
 * slot for. Kling 3.0's clips are its named video elements, a slot of their own, and
 * do not count here.
 */
function referenceMediaLimits(modelId: VideoModelId): { videos: number; audios: number } {
    const affordances = getVideoInputAffordances(
        (VIDEO_MODELS[modelId] as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
        modelId,
    );
    return { videos: affordances.referenceVideos.max, audios: affordances.referenceAudios.max };
}

/**
 * The reference clips or tracks a remixed run kept, as seeds for their cards.
 * The Seedance 2 family builds its own, which pair each one with its prepared asset.
 */
function keptReferenceSeeds(kept: RemixResolvedAsset[] | undefined): SeedanceMediaReferenceSeed[] {
    return (kept ?? []).flatMap((item) => keptReferenceSeed(item) ?? []);
}

/** One of them, or null where it has no link to come back by. */
function keptReferenceSeed(item: RemixResolvedAsset): SeedanceMediaReferenceSeed | null {
    return item.url ? {
        displayName: item.label ?? undefined,
        handle: item.handle ?? null,
        file: null,
        previewUrl: item.url,
        providerUrl: item.url,
        storagePath: item.storagePath ?? null,
        source: 'remix' as const,
        sourceGenerationId: item.sourceGenerationId ?? null,
        // The quote is told each clip's length, and only a fresh upload is measured here.
        durationSeconds: item.durationSeconds ?? null,
    } : null;
}

/**
 * Kling 3.0's clip cards, each under its handle. `mentionedHandles` are the handles a
 * remix's words mention, for clips it hands back without one (`assignRemixElementHandles`).
 */
function hydrateKlingVideoElements(
    seeds: KlingVideoElementSeed[],
    mentionedHandles: Iterable<string> = [],
): KlingVideoElementDraft[] {
    return assignRemixElementHandles(seeds, mentionedHandles).map((seed) => ({
        id: typeof seed.id === 'string' && seed.id.trim() ? seed.id : createElementId(),
        displayName: seed.displayName,
        handle: seed.handle,
        file: seed.file,
        previewUrl: seed.previewUrl,
        providerUrl: seed.providerUrl ?? null,
        storagePath: seed.storagePath ?? null,
        source: seed.source ?? 'upload',
        sourceGenerationId: seed.sourceGenerationId ?? null,
        durationSeconds: typeof seed.durationSeconds === 'number' ? seed.durationSeconds : null,
        staged: seed.staged ?? null,
    }));
}

function isSupportedKlingVideoFile(file: File): boolean {
    const normalizedType = file.type.toLowerCase();
    const normalizedName = file.name.toLowerCase();
    return (
        normalizedType === 'video/mp4' ||
        normalizedType === 'video/quicktime' ||
        normalizedName.endsWith('.mp4') ||
        normalizedName.endsWith('.mov')
    );
}

/** Kling's own limits on a video element, narrower than the upload step's: MP4 or MOV, up to 50 MB. */
function isKlingVideoElementFile(file: File): boolean {
    return isSupportedKlingVideoFile(file) && file.size <= KLING_VIDEO_ELEMENT_MAX_BYTES;
}

/** What the column says of picked files Kling cannot take as video elements. */
function refusedKlingClipsNotice(names: readonly string[]): string | null {
    return names.length > 0 ? `${names.join(', ')} can’t be used: Kling video elements are MP4 or MOV files up to 50 MB.` : null;
}

/** A remix's empty slot as the video creator draws it: its box's words, and what fills it. */
type ShownRemixSlot = RemixInputSlot & { title: string; action: string };

export interface CreateVideoPrefill {
    remixId?: string | null;
    remixPostId?: string | null;
    prompt?: string | null;
    model?: string | null;
    aspectRatio?: string | null;
    duration?: string | null;
    /** Layout Studio's hand-off (`layout-handoff-client.ts`): an export of a layout, and that layout. */
    layoutExportId?: string | null;
    layoutId?: string | null;
}

const CATALOG_HANDLED_KEYS = ['mode', 'aspectRatio', 'sound', 'duration', 'resolution', 'fixedLens', 'isMultiShot', 'referenceMode'] as const;

// What a run carries of a kind of reference its model has no slot for.
const NO_RUN_ELEMENTS: readonly VideoElementDraft[] = [];
const NO_RUN_REFERENCES: readonly SeedanceMediaReferenceDraft[] = [];

/**
 * What the standby card says of the saved clips and tracks the selected model has no
 * slot for, or null when the draft holds none. A run leaves them out, and a creator is
 * told so before paying for it.
 */
function standbyClipAndTrackNotice(modelName: string, clips: number, tracks: number): string | null {
    if (clips + tracks === 0) return null;
    const saved = [
        ...(clips > 0 ? [clips === 1 ? 'clip' : 'clips'] : []),
        ...(tracks > 0 ? [tracks === 1 ? 'track' : 'tracks'] : []),
    ].join(' and ');
    const slots = [...(clips > 0 ? ['clip'] : []), ...(tracks > 0 ? ['track'] : [])].join(' or ');
    const one = clips + tracks === 1;
    return `Your saved ${saved} ${one ? 'stays' : 'stay'} saved. ${modelName} takes no reference ${slots}, so this run does not use ${one ? 'it' : 'them'}.`;
}

type CreateVideoClientProps = {
    prefill: CreateVideoPrefill;
    /** Back from the sign-up a visitor opened here: the card that adds the welcome credits. */
    welcome?: CreatorWelcome | null;
    /** The sign-up sheet's `?handover=` nonce on the way back: the visitor's draft moves to the account by it. */
    handoverNonce?: string | null;
    /** What a new account starts with, told to a signed-out visitor. */
    visitorWelcomeCredits?: number | null;
    /** The run the server read the page opens on: its form is drawn from the first paint, and its price stands until the page's own. */
    opening?: CreatorOpening | null;
    /** The shelf's posts for the empty canvas, still on their way; none for a remix. */
    startPosts?: StartPostsSource;
};

/**
 * The video creator, drawn for one owner's form at a time: the visitor's until someone signs in,
 * then the account's, which takes the visitor's when sign-up was opened here. Another account's
 * form is a creator drawn anew (`useCreatorForm`): the earlier owner's unanswered start, run,
 * result and remix go with theirs, and nothing still under way for them is sent under the next.
 * A sign-out made in this browser gives the page back to the visitor's form, or sends a remix to
 * sign in again (`useCreatorSignOut`); a session that lapses keeps the account's.
 */
export default function CreateVideoClient(props: CreateVideoClientProps) {
    const { session, signedOut, signedOutHere } = useAuth();
    const formToVisitor = useCreatorSignOut(Boolean(props.prefill.remixId), signedOut, signedOutHere);
    const draft = useCreatorDraftOwner('video', session?.user?.id ?? null, props.handoverNonce ?? null, formToVisitor);
    const form = useCreatorForm(draft);
    // What the server drew for the page's viewer (the sign-up's welcome, the posts to start from, read
    // for them) is theirs: a later account's form is drawn without it.
    return (
        <VideoCreator
            key={form.key}
            {...props}
            welcome={form.pageViewer ? props.welcome : null}
            startPosts={form.pageViewer ? props.startPosts : null}
            draft={draft}
            form={form}
        />
    );
}

function VideoCreator({
    prefill,
    welcome = null,
    visitorWelcomeCredits = null,
    opening = null,
    startPosts = null,
    draft,
    form,
}: CreateVideoClientProps & { draft: CreatorDraftOwner; form: CreatorForm }) {
    const router = useRouter();
    const { credits: userCredits, isLoading: isLoadingUser, session, updateCredits } = useAuth();
    const userId = session?.user?.id ?? null;
    const { owner: draftOwner, carriedDraft, keepsVisitorForm } = draft;
    // The account whose form this is, which a press goes out under: the page's own, or through a
    // session that lapsed, the one the form was drawn for.
    const formAccount = form.owner !== null && form.owner !== VISITOR_DRAFT_OWNER ? form.owner : userId;
    // A page that opened signed out works up to Generate, which asks for an account
    // (owner, 2026-10-28). One whose session lapsed is not a visitor's: it keeps its
    // signed-in face, and its Generate signs in again on the login page.
    const isVisitor = draftOwner === VISITOR_DRAFT_OWNER;
    // One trip to sign in: a second press (a double-click on Generate) would mark the draft again
    // under a new nonce, and the first trip's way back would then carry one that moves nothing.
    const leavingForSignInRef = useRef(false);
    const remixId = prefill.remixId ?? null;
    const remixPostId = prefill.remixPostId ?? null;
    const prefillPrompt = prefill.prompt ?? null;
    const prefillModel = prefill.model ?? null;
    const prefillAspectRatio = prefill.aspectRatio ?? null;
    const prefillDuration = prefill.duration ?? null;

    // What the page draws until its first pick, kept as it opened: the first pick reads the form against it.
    const [drawnForm] = useState(() => drawnVideoForm(opening));
    const [selectedModel, setSelectedModel] = useState<VideoModelId>(drawnForm.modelId);
    const [isMultiShot, setIsMultiShot] = useState<boolean>(drawnForm.isMultiShot);
    const [prompt, setPrompt] = useState('');

    // Mirrors the live prompt so the remix restore below can tell whether the
    // creator typed while /api/remix-source was still in flight.
    const promptRef = useRef(prompt);
    useEffect(() => {
        promptRef.current = prompt;
    }, [prompt]);
    const [singleDuration, setSingleDuration] = useState<number>(drawnForm.duration);
    // What marking a clip as the layout did to the run's length, said under the clips while the
    // length is still the one the mark left.
    const [layoutLength, setLayoutLength] = useState<{ clipId: string; duration: number | null; note: string } | null>(null);
    const [multiPrompts, setMultiPrompts] = useState<MultiShot[]>(openingShots);
    const [elements, setElements] = useState<VideoElementDraft[]>([]);
    const [referenceVideos, setReferenceVideos] = useState<SeedanceMediaReferenceDraft[]>([]);
    const [referenceAudios, setReferenceAudios] = useState<SeedanceMediaReferenceDraft[]>([]);
    const [preparedAudioIds, setPreparedAudioIds] = useState<string[]>([]);
    const [characterIds, setCharacterIds] = useState<string[]>([]);
    const [preparedAudioIdDraft, setPreparedAudioIdDraft] = useState('');
    const [characterIdDraft, setCharacterIdDraft] = useState('');
    const preparedAudioIdFieldRef = useRef<HTMLInputElement>(null);
    const characterIdFieldRef = useRef<HTMLInputElement>(null);
    // Gemini Omni's ID fields, drawn by the server when the link names the model: an ID pasted
    // before this page's script ran, where no React heard it, is the one Enter and Add take.
    useFieldValueBeforeHydration(preparedAudioIdFieldRef, { drawn: preparedAudioIdDraft, onValue: setPreparedAudioIdDraft });
    useFieldValueBeforeHydration(characterIdFieldRef, { drawn: characterIdDraft, onValue: setCharacterIdDraft });
    const [klingVideoElements, setKlingVideoElements] = useState<KlingVideoElementDraft[]>([]);
    const [klingSubjects, setKlingSubjects] = useState<KlingSubjectDraft[]>([]);
    const klingSubjectsRef = useRef<KlingSubjectDraft[]>([]);
    const elementNames = useNameDrafts();
    const klingVideoNames = useNameDrafts();
    const mediaReferenceNames = useNameDrafts();
    const [startImageFile, setStartImageFile] = useState<File | null>(null);
    const [startImageUrl, setStartImageUrl] = useState<string | null>(null);
    const [startFrameDescriptor, setStartFrameDescriptor] = useState<RemixMediaAssetDescriptor | null>(null);
    const [endImageFile, setEndImageFile] = useState<File | null>(null);
    const [endImageUrl, setEndImageUrl] = useState<string | null>(null);
    const [endFrameDescriptor, setEndFrameDescriptor] = useState<RemixMediaAssetDescriptor | null>(null);
    // Each frame's upload for an earlier run, kept with the file it was made from: a
    // frame replaced since does not match, and is uploaded.
    const [startFrameStaged, setStartFrameStaged] = useState<{ file: File; staged: StagedUpload } | null>(null);
    const [endFrameStaged, setEndFrameStaged] = useState<{ file: File; staged: StagedUpload } | null>(null);
    // The frames set or taken off on this page, which the saved ones read back as it opens leave as they are.
    const framesSetHereRef = useRef<Record<VideoFrame, boolean>>({ start: false, end: false });
    // Every reference this form has held, by id: read back again, a saved one comes neither twice nor
    // after it was taken off.
    const heldReferenceIdsRef = useRef(new Set<string>());
    // The writes of the saved references, held while those are being read back.
    const [savedListWrites] = useState(createSavedListWrites);
    const [mode, setMode] = useState<string>(drawnForm.mode);
    const [aspectRatio, setAspectRatio] = useState<string>(drawnForm.aspectRatio);
    const [sound, setSound] = useState<boolean>(drawnForm.sound);
    const [resolution, setResolution] = useState<string>(drawnForm.resolution);
    const [fixedLens, setFixedLens] = useState<boolean>(drawnForm.fixedLens);
    // The inputs' side last picked, frames or references (the artboard Inputs), saved with the
    // draft. What is attached holds the card to its own side (`videoInputView`).
    const [pickedInputSide, setPickedInputSide] = useState<VideoInputSide>('frames');
    const inputSwitchRef = useRef<HTMLDivElement>(null);
    // The file a Replace last picked for each clip or track: a pick measured later than a newer
    // one for the same reference does not take its place.
    const latestReplacePicksRef = useRef(new Map<string, File>());
    // The last switch's writes, which the next switch's wait for (`writeAfterEarlierSwitches`).
    const inputSwitchWritesRef = useRef<Promise<void>>(Promise.resolve());

    const [isDraggingStart, setIsDraggingStart] = useState(false);
    const [isDraggingEnd, setIsDraggingEnd] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);
    const [generationTiming, setGenerationTiming] = useState<GenerationTiming | null>(null);
    const [outputVideo, setOutputVideo] = useState<string | null>(null);
    const [resolvedOutputVideo, setResolvedOutputVideo] = useState<{ outputUrl: string; url: string } | null>(null);
    const [latestGenerationId, setLatestGenerationId] = useState<string | null>(null);
    // Publishing on the canvas: the form's details, the remix's original (credited with Follow,
    // owner 2026-10-28), Posted, and a publish in flight, which Generate waits for.
    const canvasPublish = useCreatorPublish({
        generationId: latestGenerationId,
        done: Boolean(outputVideo),
        accessToken: session?.access_token,
        remixPostId,
        viewerUserId: userId,
    });
    const [error, setError] = useState<string | null>(null);
    // Why files just picked were left out: their own line, so it never stands in for a
    // run's error or its background state.
    const [pickNotice, setPickNotice] = useState<string | null>(null);
    // What a removal took with it ("Element 1 and @element_1 were removed from this draft."), as the
    // app says it, with how many references were left: it is said until one is added or taken off.
    const [removedNotice, setRemovedNotice] = useState<{ text: string; left: number } | null>(null);
    // The reference opened at full size, with what the app's Reference details sheet holds under it.
    const [referenceDetails, setReferenceDetails] = useState<{ kind: 'element' | 'klingVideo' | 'referenceVideo'; id: string } | null>(null);
    // A start sent without an answer that says whether it started. Until one comes, the
    // bar offers to check again under the same key instead of starting another.
    const [unconfirmedStart, setUnconfirmedStart] = useState<PendingWebStart | null>(null);
    // The server's "not enough credits", for the balance and price it was given at. A
    // fresh balance or another price is a new question, so it applies only while both hold.
    const [creditRefusal, setCreditRefusal] = useState<{ message: string; credits: number | null; cost: number | null } | null>(null);
    // The owner whose saved draft has been read back. Until then nothing is saved over
    // it, and the catalog does not pick its default model in place of the saved one.
    const [draftRestoredFor, setDraftRestoredFor] = useState<string | null>(null);
    // Whether the prompt carried from sign-up has come back yet: the prompt box's rule (`creator-draft-prompt.ts`).
    const carriedPromptTakenRef = useRef(false);
    // Whether the prompt box or the shots hold the saved draft's words: they name its references.
    const savedWordsAreBackRef = useRef(false);
    const restoredDraftModelRef = useRef(false);
    // A saved draft with a model was read back, a link's model or not: its settings are the creator's.
    const restoredDraftSettingsRef = useRef(false);
    // A saved draft read back with a model and no words. If the form still holds nothing when the first
    // pick comes, the saved files restored, and its settings are its model's published defaults, it was
    // never the creator's: the first pick gives it the catalog's default instead.
    const emptySavedDraftRef = useRef<Partial<VideoCreatorDraft> | null>(null);
    // The owner whose saved files have been read back (`complete`), or given up on.
    const [mediaRestoredFor, setMediaRestoredFor] = useState<{ owner: string; complete: boolean } | null>(null);
    const pendingAdditionalSettingsRef = useRef<VideoCreatorDraft['additionalSettings'] | null>(null);
    const unsavedDraftRef = useRef<{ owner: string; draft: VideoCreatorDraft } | null>(null);
    const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
    const [promptQualityWarnings, setPromptQualityWarnings] = useState<PromptEnhancementWarning[]>([]);
    const [multiPromptQualityWarnings, setMultiPromptQualityWarnings] = useState<Record<string, PromptEnhancementWarning[]>>({});
    const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
    // Open settings price each of their options; the bar says when they open and close.
    const [settingsOpen, setSettingsOpen] = useState(false);
    const modelCatalog = useWebGenerationModelCatalog({ kind: 'video', selectedIds: [selectedModel], pickerOpen: isModelDropdownOpen });
    const catalogDescriptor = modelCatalog.catalog?.models.find(item => item.id === selectedModel);
    const refetchModelCatalog = modelCatalog.refetch;
    const [modelSearchQuery, setModelSearchQuery] = useState('');
    const modelDropdownRef = useRef<HTMLDivElement>(null);
    const hasResolvedInitialCatalogModel = useRef(false);
    // Whether the model and its settings are the creator's, a saved draft's or the first pick's rather
    // than the page's stand-in form: only then is the model saved with the draft (a link's model is not
    // settled until the first pick, which gives it its own settings; a reload keeps the link anyway).
    const [modelSettled, setModelSettled] = useState(false);
    const activeGenerationRequestKeyRef = useRef<string | null>(null);
    const generationPollAbortControllerRef = useRef<AbortController | null>(null);
    // The look, as the page opens, for a run already at work.
    const activeRunLookupRef = useRef<AbortController | null>(null);
    // Aborted as this creator goes, left or drawn anew for another owner: a check or an answer of its
    // own still out then shows nothing more and sends no one to sign in. A press already out goes on
    // under its own account; only another owner's form stops it (`form.replaced`).
    const unmountSignal = useUnmountSignal();
    const klingVideoInputRef = useRef<HTMLInputElement>(null);
    const promptTextareaRef = useRef<HTMLTextAreaElement>(null);
    const multiShotTextareaRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
    const elementsRef = useRef<VideoElementDraft[]>([]);
    const referenceVideosRef = useRef<SeedanceMediaReferenceDraft[]>([]);
    const referenceAudiosRef = useRef<SeedanceMediaReferenceDraft[]>([]);
    const klingVideoElementsRef = useRef<KlingVideoElementDraft[]>([]);
    const [isDraggingKlingVideos, setIsDraggingKlingVideos] = useState(false);
    const [activeSeedanceAssetKey, setActiveSeedanceAssetKey] = useState<string | null>(null);
    const [activeMentionQuery, setActiveMentionQuery] = useState<{
        query: string;
        replaceStart: number;
        replaceEnd: number;
    } | null>(null);
    const [focusedShotId, setFocusedShotId] = useState<string | null>(null);
    const [activeShotMentionQuery, setActiveShotMentionQuery] = useState<{
        shotId: string;
        query: string;
        replaceStart: number;
        replaceEnd: number;
    } | null>(null);

    const [remixTitle, setRemixTitle] = useState<string | null>(null);
    // The post being remixed, which the notice names with its creator (owner, 2026-11-05).
    const [remixSourcePost, setRemixSourcePost] = useState<RemixSourcePost | null>(null);
    const [remixResult, setRemixResult] = useState<RemixSourceResult | null>(null);
    const remixVideoUrl = remixResult?.mediaType === 'video' ? remixResult.url : null;
    // The remix's links last an hour: each is renewed where it is used past that, and a link to
    // the original as the original is now (its post's copy, once it is posted).
    const renewRemixLink = useRemixLinkRenewal({
        remixId,
        remixPostId,
        formAccount,
        pageToken: session?.access_token ?? null,
        originalResult: remixResult?.url ?? null,
    });
    const [remixRestoreWarning, setRemixRestoreWarning] = useState<string | null>(null);
    // The inputs the remix was not given, as empty boxes for the remixer's own (owner, 2026-11-03):
    // beside the form, never saved, priced or sent. A box filled leaves the list.
    const [remixSlots, setRemixSlots] = useState<RemixInputSlot[]>([]);
    const dropRemixSlot = (slotId: string) => setRemixSlots((slots) => withoutRemixInputSlot(slots, slotId));
    // Their notice, put away for the rest of the remix, which on the web is this page's.
    const [remixSlotsNoticeDismissed, setRemixSlotsNoticeDismissed] = useState(false);
    const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
    const [uploadPreview, setUploadPreview] = useState<UploadPreviewState | null>(null);
    // Bumped once a start the creator pressed is confirmed: the result canvas comes into view.
    const [canvasRevealKey, setCanvasRevealKey] = useState(0);
    // The run in flight's shape, settings and prompt, which its frame and caption keep while
    // the form changes for the next run.
    const [runShape, setRunShape] = useState<VideoRunShape | null>(null);
    // A run the provider failed, said on the canvas with its cause (the artboard Failed).
    const [runFailure, setRunFailure] = useState<{ message: string; cost: number | null } | null>(null);
    // Bumped when a run this page followed ends, done or failed: the canvas takes the focus.
    const [runEndKey, setRunEndKey] = useState(0);
    const nowMs = useTicker(isGenerating) ?? undefined;

    useEffect(() => () => {
        generationPollAbortControllerRef.current?.abort();
    }, []);

    useEffect(() => {
        if (remixId) return;
        // A route prefill intentionally seeds the editable form once it is available.
        if (prefillPrompt) setPrompt(prefillPrompt);
        if (prefillModel) setSelectedModel(prefillModel as VideoModelId);
        if (prefillAspectRatio) setAspectRatio(prefillAspectRatio);
        if (prefillDuration) {
            const nextDuration = Number(prefillDuration);
            if (!Number.isNaN(nextDuration)) setSingleDuration(nextDuration);
        }
    }, [prefillPrompt, prefillModel, prefillAspectRatio, prefillDuration, remixId]);


    // Derived, not kept in `catalogNotice`: a retired model or a failed load shows only
    // while it still applies, so choosing another model or a successful reload clears
    // it. It takes the notice slot ahead of a one-off notice, which can be dismissed.
    // A remix's form is not saved as a draft, so it is not promised one.
    const catalogProblem = modelCatalog.missingIds.includes(selectedModel)
        ? (remixId
            ? 'This model is no longer available. Choose another model; your settings stay on this page.'
            : 'This model is no longer available. Your draft is saved; choose another model.')
        : modelCatalog.error?.message || null;
    const modelNotice = catalogProblem ?? catalogNotice;
    const videoModel = VIDEO_MODELS[selectedModel] ?? VIDEO_MODELS['kling-3.0-video'];
    const videoModelOptions = modelCatalog.summaries.filter(item => item.kind === 'video').map(item => ({ ...(VIDEO_MODELS as unknown as Record<string, typeof VIDEO_MODELS[keyof typeof VIDEO_MODELS]>)[item.id], ...item, badge: item.badge ?? '' }));
    const normalizedModelSearchQuery = modelSearchQuery.trim().toLowerCase();
    const filteredVideoModelOptions = normalizedModelSearchQuery
        ? videoModelOptions.filter((modelOption) => {
            const searchableModelText = [
                modelSearchText(modelOption),
                modelOption.supportsMultiShot ? 'multi-shot multi shot' : '',
                modelOption.supportsSound ? 'sound audio' : '',
                modelOption.supportsFixedLens ? 'fixed lens' : '',
            ].join(' ').toLowerCase();

            return searchableModelText.includes(normalizedModelSearchQuery);
        })
        : videoModelOptions;
    // Anything the creator has put in the form. A link's own prompt is not theirs.
    const formHoldsWork = Boolean(prompt.trim() && prompt !== prefillPrompt)
        || multiPrompts.some((shot) => shot.prompt.trim())
        || elements.length > 0 || referenceVideos.length > 0 || referenceAudios.length > 0
        || klingVideoElements.length > 0 || klingSubjects.length > 0
        || Boolean(startImageUrl || startImageFile || endImageUrl || endImageFile)
        || preparedAudioIds.length > 0 || characterIds.length > 0;
    const draftReady = Boolean(remixId) || (draftOwner !== null && draftRestoredFor === draftOwner);
    useEffect(() => {
        if (!modelCatalog.catalog || !draftReady) return;
        const firstPick = !hasResolvedInitialCatalogModel.current;
        // The first pick waits for the revision the network confirms: a catalog read back from
        // the browser can still name an earlier default, which the page would then keep.
        if (firstPick && modelCatalog.isCheckingRevision) return;
        const catalog = modelCatalog.catalog;
        // A saved draft with nothing in it, at its model's published defaults, was never the creator's:
        // the default of its day (Kling 3.0 until 2026-10-28), or the form as the page opened. It takes
        // the default, as a new form does, while the form still holds nothing and its settings are as
        // the restore drew them. Its model's details and the read of its saved files say which it is.
        const emptySaved = firstPick ? emptySavedDraftRef.current : null;
        const emptySavedModel = emptySaved && catalog.models.find((model) => model.id === emptySaved.modelId && model.kind === 'video');
        if (emptySaved && !emptySavedModel && !modelCatalog.missingIds.includes(emptySaved.modelId ?? '')) return;
        if (emptySaved && mediaRestoredFor?.owner !== draftOwner) return;
        const drawn = emptySaved ? { ...drawnForm, ...savedVideoFormValues(emptySaved) } : drawnForm;
        // The drawn model's own settings check empties a choice it does not offer.
        const asDrawn = (value: string, drawnValue: string) => value === drawnValue || value === '';
        const formAsDrawn = asDrawn(mode, drawn.mode) && asDrawn(resolution, drawn.resolution) && sound === drawn.sound
            && fixedLens === drawn.fixedLens && isMultiShot === drawn.isMultiShot
            && (Boolean(prefillAspectRatio) || aspectRatio === drawn.aspectRatio)
            && (Boolean(prefillDuration) || singleDuration === drawn.duration);
        const untouchedSaved = emptySaved && emptySavedModel && mediaRestoredFor?.complete && !formHoldsWork && formAsDrawn
            && savedVideoSettingsAtDefaults(emptySaved, emptySavedModel)
            ? emptySaved
            : null;
        const preferDefault = firstPick && !remixId && !prefillModel && (!restoredDraftModelRef.current || Boolean(untouchedSaved));
        // The default's details are still loading: picking now would settle on the stand-in.
        const defaultId = catalog.defaults.video;
        if (preferDefault && defaultId && !catalog.models.some((model) => model.id === defaultId)
            && !modelCatalog.missingIds.includes(defaultId)) return;
        const nextModelId = resolveCatalogModelId(catalog, 'video', selectedModel, { preferDefault });
        if (!nextModelId) return;
        hasResolvedInitialCatalogModel.current = true;
        setModelSettled(true);
        if (firstPick && !remixId && (!restoredDraftSettingsRef.current || untouchedSaved)) {
            // Until now the page drew a stand-in form, or an untouched saved draft's: the default, or
            // the model a link named, opens on its own published settings, but for a ratio or a length
            // the link asked for and a setting the creator changed while the page waited.
            const descriptor = catalog.models.find((model) => model.id === nextModelId);
            const defaults = descriptor ? getCatalogDescriptorDefaultSettings(descriptor) : {};
            if (typeof defaults.mode === 'string' && asDrawn(mode, drawn.mode)) setMode(defaults.mode);
            if (typeof defaults.resolution === 'string' && asDrawn(resolution, drawn.resolution)) setResolution(defaults.resolution);
            if (typeof defaults.sound === 'boolean' && sound === drawn.sound) setSound(defaults.sound);
            if (typeof defaults.fixedLens === 'boolean' && fixedLens === drawn.fixedLens) setFixedLens(defaults.fixedLens);
            if (typeof defaults.isMultiShot === 'boolean' && isMultiShot === drawn.isMultiShot) setIsMultiShot(defaults.isMultiShot);
            if (typeof defaults.aspectRatio === 'string' && !prefillAspectRatio && aspectRatio === drawn.aspectRatio) {
                setAspectRatio(defaults.aspectRatio);
            }
            if (defaults.duration !== undefined && !prefillDuration && singleDuration === drawn.duration) {
                setSingleDuration(Number(defaults.duration));
            }
        }
        if (nextModelId !== selectedModel) {
            const nextModel = (VIDEO_MODELS as unknown as Record<string, typeof videoModel>)[nextModelId];
            setSelectedModel(nextModelId as VideoModelId);
            if (!preferDefault) {
                setCatalogNotice(`Your previous video model is no longer available. Switched to ${nextModel?.displayName ?? nextModelId}.`);
            }
        }
    }, [
        modelCatalog.catalog, modelCatalog.isCheckingRevision, selectedModel, videoModel, prefillModel, prefillAspectRatio, prefillDuration,
        remixId, draftReady, mode, resolution, sound, fixedLens, isMultiShot, aspectRatio, singleDuration, modelCatalog.missingIds,
        formHoldsWork, mediaRestoredFor, draftOwner, drawnForm,
    ]);
    const isSeedance2Family = isSeedance2VideoModelId(selectedModel);
    const isKlingVideoModel = selectedModel === 'kling-3.0-video';
    const isKlingO3Model = selectedModel === 'kling-o3';
    const isWanVideoModel = selectedModel === 'wan-2.7';
    const isGeminiOmniVideoModel = selectedModel === 'gemini-omni-video';
    const noteHeldReferences = (items: ReadonlyArray<{ id: string }>) => {
        items.forEach((item) => heldReferenceIdsRef.current.add(item.id));
    };
    const commitElements = (nextElements: VideoElementDraft[]) => {
        noteHeldReferences(nextElements);
        elementsRef.current = nextElements;
        setElements(nextElements);
    };
    /** The handles the form's clips and tracks hold, which a new picture is named past. */
    const mediaReferenceHandles = () => [...referenceVideosRef.current, ...referenceAudiosRef.current].map((reference) => reference.handle);
    const showReferenceVideos = (nextReferences: SeedanceMediaReferenceDraft[]) => {
        // A layout clip that goes, however it goes (its mark taken off, the clip removed, the
        // references cleared for frames), takes the lines the app wrote for it out of the prompt:
        // they name a first clip the run no longer has. Lines the creator edited stay.
        if (layoutClipOf(referenceVideosRef.current) && !layoutClipOf(nextReferences)) {
            setPrompt(withoutLayoutBlock);
            setLayoutLength(null);
        }
        noteHeldReferences(nextReferences);
        referenceVideosRef.current = nextReferences;
        setReferenceVideos(nextReferences);
        return nextReferences;
    };
    const showReferenceAudios = (nextReferences: SeedanceMediaReferenceDraft[]) => {
        noteHeldReferences(nextReferences);
        referenceAudiosRef.current = nextReferences;
        setReferenceAudios(nextReferences);
        return nextReferences;
    };
    // Every clip and track gets its handle here, whichever way it came onto the form: named past the
    // run's other references, whose handles the same prompt mentions (`assignMediaReferenceHandles`).
    const commitReferenceVideos = (unnamedReferences: UnnamedMediaReference[]) => (
        showReferenceVideos(assignMediaReferenceHandles('video', unnamedReferences, [
            ...elementsRef.current, ...referenceAudiosRef.current,
        ].map((reference) => reference.handle)))
    );
    const commitReferenceAudios = (unnamedReferences: UnnamedMediaReference[]) => (
        showReferenceAudios(assignMediaReferenceHandles('audio', unnamedReferences, [
            ...elementsRef.current, ...referenceVideosRef.current,
        ].map((reference) => reference.handle)))
    );
    /**
     * The form's pictures, clips and tracks at once, where a remix or a saved draft comes back beside what
     * the creator picked, each already under its handle (`nameReferencesTogether`). Committed one after
     * another, a list was named past the others as they were before.
     */
    const commitReferences = (next: {
        pictures: VideoElementDraft[];
        clips: SeedanceMediaReferenceDraft[];
        tracks: SeedanceMediaReferenceDraft[];
    }) => {
        commitElements(next.pictures);
        showReferenceVideos(next.clips);
        showReferenceAudios(next.tracks);
    };
    const commitKlingVideoElements = (nextElements: KlingVideoElementDraft[]) => {
        noteHeldReferences(nextElements);
        klingVideoElementsRef.current = nextElements;
        setKlingVideoElements(nextElements);
    };
    // Staged files are saved under the account that added them (or the visitor, until
    // one signs in), so the next account to use this browser does not open them. A
    // remix keeps none: it restores its source. Nor does a form another owner's has replaced: a
    // press, a pick or a save still out for it would write the earlier owner's files back, after a
    // sign-out that cleared them too.
    const mediaKey = useCallback((key: string) => (
        !remixId && draftOwner && !form.replaced.aborted ? scopedPersistedMediaKey(key, draftOwner) : null
    ), [form.replaced, remixId, draftOwner]);
    const writeVideoElements = useCallback(async (nextElements: VideoElementDraft[]) => {
        const key = mediaKey(PERSISTED_MEDIA_KEYS.createVideoElements);
        if (!key) {
            return;
        }

        const persistableElements = nextElements
            .filter((element) => element.file && element.source === 'upload')
            .map((element) => ({
                id: element.id,
                displayName: element.displayName,
                handle: element.handle,
                file: element.file as File,
            }));

        await setPersistedImageElementRecords(key, persistableElements);
    }, [mediaKey]);
    // Each list goes to the store whole, so while the saved ones are still being read back its write waits
    // for them, and then holds them beside what was picked (`createSavedListWrites`).
    const persistVideoElements = useCallback(async (nextElements: VideoElementDraft[]) => {
        await savedListWrites.write(
            'elements', () => writeVideoElements(nextElements), () => writeVideoElements(elementsRef.current),
        );
    }, [savedListWrites, writeVideoElements]);
    const writeReferenceVideos = async (nextReferences: SeedanceMediaReferenceDraft[]) => {
        const key = mediaKey(PERSISTED_MEDIA_KEYS.createVideoReferenceVideos);
        if (!key) {
            return;
        }

        await setPersistedMediaRecords(
            key,
            nextReferences
                .filter((reference) => reference.file && reference.source === 'upload')
                .map((reference) => ({
                    id: reference.id,
                    displayName: reference.displayName,
                    handle: reference.handle,
                    durationSeconds: reference.durationSeconds ?? null,
                    role: reference.role ?? null,
                    file: reference.file as File,
                }))
        );
    };
    const persistReferenceVideos = (nextReferences: SeedanceMediaReferenceDraft[]) => savedListWrites.write(
        'referenceVideos', () => writeReferenceVideos(nextReferences), () => writeReferenceVideos(referenceVideosRef.current),
    );
    const writeReferenceAudios = async (nextReferences: SeedanceMediaReferenceDraft[]) => {
        const key = mediaKey(PERSISTED_MEDIA_KEYS.createVideoReferenceAudios);
        if (!key) {
            return;
        }

        await setPersistedMediaRecords(
            key,
            nextReferences
                .filter((reference) => reference.file && reference.source === 'upload')
                .map((reference) => ({
                    id: reference.id,
                    displayName: reference.displayName,
                    handle: reference.handle,
                    // A track's length prices some runs, and the server may correct it.
                    durationSeconds: reference.durationSeconds ?? null,
                    file: reference.file as File,
                }))
        );
    };
    const persistReferenceAudios = (nextReferences: SeedanceMediaReferenceDraft[]) => savedListWrites.write(
        'referenceAudios', () => writeReferenceAudios(nextReferences), () => writeReferenceAudios(referenceAudiosRef.current),
    );
    const writeKlingVideoElements = async (nextElements: KlingVideoElementDraft[]) => {
        const key = mediaKey(PERSISTED_MEDIA_KEYS.createVideoKlingVideoElements);
        if (!key) {
            return;
        }

        await setPersistedMediaRecords(
            key,
            nextElements
                .filter((element) => element.file && element.source === 'upload')
                .map((element) => ({
                    id: element.id,
                    displayName: element.displayName,
                    handle: element.handle,
                    durationSeconds: element.durationSeconds ?? null,
                    file: element.file as File,
                }))
        );
    };
    const persistKlingVideoElements = (nextElements: KlingVideoElementDraft[]) => savedListWrites.write(
        'klingVideoElements', () => writeKlingVideoElements(nextElements), () => writeKlingVideoElements(klingVideoElementsRef.current),
    );

    /**
     * Reads the length of each clip and track that holds its file but no length, and writes it on
     * the reference it belongs to. Until 2026-10-31 the reader skipped every .mov on Chrome, so a
     * draft saved then came back with clips the quote could not price and Kling 3.0 could not
     * hold. Each reference is found by its file: one taken off or replaced meanwhile is left alone.
     */
    const measureUnreadLengths = async () => {
        const unread = [...referenceVideosRef.current, ...referenceAudiosRef.current, ...klingVideoElementsRef.current]
            .flatMap((item) => (item.file && item.durationSeconds == null ? [item.file] : []));
        if (unread.length === 0) return;
        const lengths = new Map<File, number>();
        await Promise.all(unread.map(async (file) => {
            const seconds = await readVideoDurationSeconds(file);
            if (seconds !== null) lengths.set(file, seconds);
        }));
        const measured = <T extends { file: File | null; durationSeconds?: number | null }>(items: T[]) => {
            let changed = false;
            const next = items.map((item) => {
                const length = item.file && item.durationSeconds == null ? lengths.get(item.file) : undefined;
                if (length === undefined) return item;
                changed = true;
                return { ...item, durationSeconds: length };
            });
            return changed ? next : null;
        };

        const nextVideos = measured(referenceVideosRef.current);
        if (nextVideos) {
            commitReferenceVideos(nextVideos);
            await persistReferenceVideos(nextVideos);
        }
        const nextAudios = measured(referenceAudiosRef.current);
        if (nextAudios) {
            commitReferenceAudios(nextAudios);
            await persistReferenceAudios(nextAudios);
        }
        const nextKlingElements = measured(klingVideoElementsRef.current);
        if (nextKlingElements) {
            commitKlingVideoElements(nextKlingElements);
            await persistKlingVideoElements(nextKlingElements);
        }
    };
    const writeKlingSubjects = async (nextSubjects: KlingSubjectDraft[]) => {
        const key = mediaKey(PERSISTED_MEDIA_KEYS.createVideoKlingSubjects);
        if (!key) {
            return;
        }

        await setPersistedSubjectRecords(
            key,
            nextSubjects
                // Only locally-uploaded images can be restored from storage; a
                // subject with any unrestorable image is dropped whole so it
                // never comes back depicting a different set.
                .filter((subject) => subject.images.length > 0 && subject.images.every((image) => image.file))
                .map((subject) => ({
                    id: subject.id,
                    displayName: subject.displayName,
                    handle: subject.handle,
                    images: subject.images.map((image) => ({
                        id: image.id,
                        file: image.file as File,
                    })),
                }))
        );
    };
    const persistKlingSubjects = (nextSubjects: KlingSubjectDraft[]) => savedListWrites.write(
        'klingSubjects', () => writeKlingSubjects(nextSubjects), () => writeKlingSubjects(klingSubjectsRef.current),
    );
    const showKlingSubjects = (nextSubjects: KlingSubjectDraft[]) => {
        noteHeldReferences(nextSubjects);
        klingSubjectsRef.current = nextSubjects;
        setKlingSubjects(nextSubjects);
    };
    const commitKlingSubjects = (nextSubjects: KlingSubjectSeed[]) => {
        // A subject that comes without a handle takes the handle of its name here.
        // Every other subject keeps the one it has.
        const subjectsWithHandles = assignSubjectHandles(nextSubjects);
        showKlingSubjects(subjectsWithHandles);
        void persistKlingSubjects(subjectsWithHandles);
        return subjectsWithHandles;
    };
    // The store pairs each asset with its file by place alone, so these are read off the lists as they
    // stand when it is sent: a pick writes its own list first, and on a page still reading the saved
    // ones back they join it meanwhile.
    const writeSeedanceAssets = async () => {
        const key = mediaKey(PERSISTED_MEDIA_KEYS.createVideoSeedanceAssets);
        if (!key) {
            return;
        }

        await setPersistedValue<SeedanceAssetCollections>(
            key,
            {
                images: elementsRef.current.map((element) => ({ ...element.seedanceAsset })),
                videos: referenceVideosRef.current.map((reference) => ({ ...reference.seedanceAsset })),
                audios: referenceAudiosRef.current.map((reference) => ({ ...reference.seedanceAsset })),
            }
        );
    };
    const persistSeedanceAssets = () => savedListWrites.write('seedanceAssets', writeSeedanceAssets);
    /** Clips put together, the layout first where one is marked: the mark made on this page over the one an earlier clip came with. */
    const withLayoutFirst = <Clip extends UnnamedMediaReference>(together: Clip[], earlier: UnnamedMediaReference[], later: UnnamedMediaReference[]) => {
        const layout = layoutClipOf(later) ?? layoutClipOf(earlier);
        return layout ? withLayoutClip(together, layout.id) : together;
    };
    /** Clips beside those the run holds, within what the model takes (`savedBesidePicks`), the layout first. */
    const clipsBeside = (earlier: UnnamedMediaReference[], later: UnnamedMediaReference[], limit: number) => (
        withLayoutFirst(savedBesidePicks(earlier, later, limit), earlier, later)
    );
    const updateMentionState = (nextPrompt: string, caretIndex?: number) => {
        const fallbackCaret = typeof caretIndex === 'number'
            ? caretIndex
            : (promptTextareaRef.current?.selectionStart ?? nextPrompt.length);
        setActiveMentionQuery(getMentionQueryAtCaret(nextPrompt, fallbackCaret));
    };
    const updateShotMentionState = (shotId: string, nextPrompt: string, caretIndex?: number) => {
        const fallbackCaret = typeof caretIndex === 'number'
            ? caretIndex
            : (multiShotTextareaRefs.current[shotId]?.selectionStart ?? nextPrompt.length);
        const mentionQuery = getMentionQueryAtCaret(nextPrompt, fallbackCaret);
        setActiveShotMentionQuery(mentionQuery ? { shotId, ...mentionQuery } : null);
    };
    const currentMode = videoModel.modeOptions.length > 0 && videoModel.modeOptions.some((option) => option.value === mode)
        ? mode
        : (videoModel.modeOptions[0]?.value || '');
    const currentAspectRatio = (videoModel.aspectRatios as readonly string[]).includes(aspectRatio)
        ? aspectRatio
        : videoModel.aspectRatios[0];
    const currentResolution = videoModel.resolutions.length > 0 && (videoModel.resolutions as readonly string[]).includes(resolution)
        ? resolution
        : (videoModel.resolutions[0] || '');
    const singleShotDurationRange = getVideoDurationRange(selectedModel);
    const currentDuration = clampVideoDuration(selectedModel, singleDuration);
    const currentSound = videoModel.supportsSound ? sound : false;
    const currentFixedLens = videoModel.supportsFixedLens ? fixedLens : false;
    const currentIsMultiShot = videoModel.supportsMultiShot ? isMultiShot : false;
    const isGrokVideoModel = selectedModel === 'grok-imagine-video';
    // Capabilities come from the model's catalog descriptor, so what the picker offers
    // and what the server accepts cannot drift apart. Before the catalog loads the
    // module falls back to the previous hardcoded tables, keeping first paint identical.
    // Which shape the run uses is read back off what is attached, never off the inputs'
    // switch (which only decides what the card shows): a derived mode cannot disagree with
    // the attachments the way a separately persisted one could.
    // The browser keeps a creator's references when the model changes, so the draft can
    // hold an image, a clip or a track that the selected model has no slot for. Those
    // are on standby: saved for a model that takes them, and no part of this run. Only
    // what the run carries is counted, priced, uploaded and sent, and only that makes it
    // a references run. With every saved reference counted, the price quote refused
    // Kling 3.0 and Hailuo 2.3 for references their own page called unused, and the page
    // had no card to remove them by.
    const affordances = getVideoRunAffordances(
        (videoModel as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
        selectedModel,
        { mode: currentMode, isMultiShot: currentIsMultiShot },
        {
            // A multi-shot run sends its shots and no image reference, on every model.
            images: currentIsMultiShot ? 0 : elements.length,
            videos: referenceVideos.length,
            audios: referenceAudios.length,
        },
    );
    const runElements = affordances.carries.images ? elements : NO_RUN_ELEMENTS;
    const runReferenceVideos = affordances.carries.videos ? referenceVideos : NO_RUN_REFERENCES;
    const runReferenceAudios = affordances.carries.audios ? referenceAudios : NO_RUN_REFERENCES;
    // Whether the prompt can name the model's clips and tracks: its published slots say so.
    const clipsTakeNames = affordances.referenceVideos.takesNames;
    const tracksTakeNames = affordances.referenceAudios.takesNames;
    // Gemini Omni's prepared voices and characters are not among them. Their slot stands
    // beside either shape, and the one model that has it has no frame for them to lock.
    const hasReferenceAttachment = runElements.length > 0
        || runReferenceVideos.length > 0
        || runReferenceAudios.length > 0;
    // The inputs, frames or references, one side at a time (the artboard Inputs; the owner's
    // answers of 2026-10-29). The side shown is the one what is attached belongs to, or the one
    // last picked while nothing is; the run's own shape is still read off what it carries.
    const inputSides = videoInputSides(affordances, { isMultiShot: currentIsMultiShot });
    const heldInputs: HeldVideoInputs = {
        start: Boolean(startImageUrl || startImageFile),
        end: Boolean(endImageUrl || endImageFile),
        pictures: runElements.length,
        clips: runReferenceVideos.length,
        tracks: runReferenceAudios.length,
        characters: isGeminiOmniVideoModel ? characterIds.length : 0,
    };
    const inputView = videoInputView(inputSides, heldInputs, pickedInputSide);
    // A side held by what is attached is the one picked, so taking the last of it off leaves
    // the card where it is, whichever came back first, the attachments or a saved pick.
    if (inputView.heldSide && inputView.heldSide !== pickedInputSide) setPickedInputSide(inputView.heldSide);
    // A question about what is attached is moot once that changes while it is up (a remix or
    // a saved draft coming back): it is answered "keep", so its yes never acts on what has gone.
    const confirmInputSwitch = useConfirmation([
        selectedModel,
        currentMode,
        currentIsMultiShot,
        startImageUrl,
        endImageUrl,
        ...elements.map((element) => element.id),
        ...referenceVideos.map((reference) => reference.id),
        ...referenceAudios.map((reference) => reference.id),
    ].join('|'));
    const videoElementSupport = {
        enabled: affordances.elements.enabled,
        maxElements: affordances.elements.maxTotal,
        maxNamed: affordances.elements.maxNamed,
        reason: affordances.elements.disabledReason,
    };
    const canUseVideoElements = affordances.elements.enabled;
    const activeReferenceMode = affordances.activeMode;
    const combinesFrameWithReferences = affordances.combineFramesWithReferences;
    const supportsEndFrame = affordances.frames.end;
    const activeSupportsEndFrame = supportsEndFrame && !combinesFrameWithReferences;
    const referenceVideoLimit = affordances.referenceVideos.max;
    // The clip limit as the form has it now, for a press that waits (a fresh link, a clip's length):
    // the creator may choose another model meanwhile.
    const referenceVideoLimitRef = useRef(referenceVideoLimit);
    useEffect(() => {
        referenceVideoLimitRef.current = referenceVideoLimit;
    }, [referenceVideoLimit]);
    const referenceAudioLimit = affordances.referenceAudios.max;
    // The clip and track panel, the checks before a run and the run itself follow the
    // limits the model publishes. Two lists of models stood here before, and MiniMax H3
    // was on neither: it takes three clips and three tracks, and the page had no place
    // for one. Kling 3.0's clips are its named video elements, a slot of their own with
    // a panel of their own, so its limit here is zero.
    const supportsMultimodalReferences = referenceVideoLimit > 0 || referenceAudioLimit > 0;
    // A multi-shot run is quoted and started at its shots' total, the length the server
    // derives from the shots; a body naming another length is refused.
    const totalDuration = currentIsMultiShot
        ? multiShotTotalDuration(multiPrompts)
        : (selectedModel === 'veo-3.1' ? videoModel.durations[0] : currentDuration);
    const multiShotMaxShots = MULTI_SHOT_MAX_SHOTS[selectedModel] ?? null;
    // The run's duration is the shots' total, so the most it may come to is the most
    // the duration control offers; the quote refuses anything longer.
    const multiShotMaxTotalSeconds = singleShotDurationRange?.max
        ?? (videoModel.durations.length > 0 ? Math.max(...videoModel.durations) : null);
    const canAddShot = (multiShotMaxShots === null || multiPrompts.length < multiShotMaxShots)
        && (multiShotMaxTotalSeconds === null || totalDuration < multiShotMaxTotalSeconds);
    const multiShotOverLength = multiShotMaxTotalSeconds !== null && totalDuration > multiShotMaxTotalSeconds;
    const videoAccent = getAccentClasses('video');
    // What the run leaves out, and the Grok note: the amber of a caution.
    const noticeClasses = getAccentClasses('commerce');
    // The mode control's own name from the model's descriptor ("Grok mode"), as the app shows it.
    const modeControlLabel = catalogDescriptor?.controls.find((control) => control.key === 'mode')?.label
        ?? (selectedModel === 'veo-3.1' ? 'Model variant' : 'Quality mode');
    // Hailuo 2.3 animates a start image and Vidu Q4 has no run from text alone: their
    // descriptors publish the start frame with a minimum of one (handleGenerate says so).
    const startFrameRequired = affordances.frames.startRequired;
    // The settings chip, read as the app's ("720P · 16:9 · 5s").
    const currentModeLabel = videoModel.modeOptions.find((option) => option.value === currentMode)?.label ?? currentMode;
    const settingsSummary = videoSettingsSummary({
        modeLabel: currentModeLabel,
        resolution: currentResolution,
        aspectRatio: currentAspectRatio,
        durationSeconds: totalDuration,
        sound: videoModel.supportsSound ? currentSound : null,
    });
    const settingsSummaryShort = videoRunShortSummary({ modeLabel: currentModeLabel, resolution: currentResolution, durationSeconds: totalDuration });
    const hasReferenceVideoForRun = (activeReferenceMode === 'elements' && runReferenceVideos.length > 0) || (isKlingVideoModel && klingVideoElements.length > 0);
    const frameReferenceCount = Number(Boolean(startImageUrl || startImageFile)) + (activeSupportsEndFrame ? Number(Boolean(endImageUrl || endImageFile)) : 0);
    const estimatedReferenceCount =
        activeReferenceMode === 'elements'
            ? runElements.length + runReferenceVideos.length + runReferenceAudios.length + (isGeminiOmniVideoModel ? preparedAudioIds.length + characterIds.length : 0) + (combinesFrameWithReferences && (startImageUrl || startImageFile) ? 1 : 0)
            : frameReferenceCount + (isKlingVideoModel ? klingVideoElements.length : 0);
    // Named subjects are offered on the models whose descriptor publishes them, which is
    // how the native creator finds them; a model id written here would reach one client
    // and not the other.
    const supportsNamedSubjects = affordances.subjects.enabled;
    const klingSubjectsActive = supportsNamedSubjects && klingSubjects.length > 0;
    const klingSubjectHandles = supportsNamedSubjects
        ? klingSubjects.map((subject) => subject.handle)
        : [];
    // A remix's empty boxes, each where its kind is drawn (owner, 2026-11-03): a picture, clip or
    // track after its kind's references while References shows, a frame in its empty slot (Wan
    // 2.7's start image under References too), a Kling 3.0 clip among its video elements, a
    // subject among the named subjects. One whose place is on the other side waits there, and a
    // mention of it reads as any unknown one. One the model has no place for at all, on either side
    // with these settings (a switch to a model that takes none of its kind, or to a story, which
    // sends no reference picture), waits for a switch back, where it is drawn as it was left, and a
    // mention of it says so (`unplacedRemixSlotsMessage`). So does a clip or a track the prompt mentions
    // by its handle on a model whose clips or tracks take none: it answers no mention there, and its box
    // held the run for one its fill could never answer (`remixInputSlotPlaced`, the app's rule).
    // A box something the remixer holds already answers is no box to fill, by the rule the app reads
    // too (`remixSlotAnsweringHandles`): a picture or a subject always, a clip or a track where the
    // model takes them under handles (Kling 3.0's clips are its video elements).
    const remixSlotHandles = {
        clipsTakeHandles: isKlingVideoModel || clipsTakeNames,
        tracksTakeHandles: tracksTakeNames,
    };
    const openRemixSlots = openRemixInputSlots(remixSlots, remixSlotAnsweringHandles({
        pictures: elements.map((element) => element.handle),
        subjects: klingSubjectHandles,
        clips: (isKlingVideoModel ? klingVideoElements : referenceVideos).map((clip) => clip.handle),
        tracks: referenceAudios.map((track) => track.handle),
    }, remixSlotHandles));
    const remixSlotHasPlace = (slot: RemixInputSlot) => remixInputSlotPlaced(slot, null, remixSlotHandles);
    const remixSlotRoleOffered = (role: RemixInputSlotRole): boolean => {
        switch (role) {
            case 'reference_image':
                return Boolean(inputSides.references) && canUseVideoElements;
            case 'reference_video':
                return isKlingVideoModel || (Boolean(inputSides.references) && referenceVideoLimit > 0);
            case 'reference_audio':
                return Boolean(inputSides.references) && referenceAudioLimit > 0;
            case 'start_frame':
                return Boolean(inputSides.frames?.start) || Boolean(inputSides.references?.keepsStart);
            case 'end_frame':
                return Boolean(inputSides.frames?.end);
            case 'subject':
                return supportsNamedSubjects;
            default:
                return false;
        }
    };
    const unplacedRemixSlots = openRemixSlots.filter((slot) => !remixSlotHasPlace(slot) || !remixSlotRoleOffered(slot.role));
    const showsReferencesSide = inputView.side === 'references';
    const showsFramesSide = inputView.side === 'frames';
    const remixSlotRoleShown = (role: RemixInputSlotRole): boolean => {
        switch (role) {
            case 'reference_image':
                return showsReferencesSide && !currentIsMultiShot && canUseVideoElements;
            case 'reference_video':
                return isKlingVideoModel || (showsReferencesSide && referenceVideoLimit > 0);
            case 'reference_audio':
                return showsReferencesSide && referenceAudioLimit > 0;
            case 'start_frame':
                return !(startImageUrl || startImageFile) && (
                    (showsFramesSide && Boolean(inputSides.frames?.start))
                    || (showsReferencesSide && Boolean(inputSides.references?.keepsStart))
                );
            case 'end_frame':
                return !(endImageUrl || endImageFile) && showsFramesSide && Boolean(inputSides.frames?.end);
            case 'subject':
                return supportsNamedSubjects;
            default:
                return false;
        }
    };
    const shownRemixSlots: ShownRemixSlot[] = openRemixSlots
        .filter((slot) => remixSlotHasPlace(slot) && remixSlotRoleShown(slot.role))
        .map((slot) => ({ ...slot, title: remixInputSlotTitle(slot), action: remixInputSlotAction(slot) }));
    const shownSlotsOf = (role: RemixInputSlotRole) => shownRemixSlots.filter((slot) => slot.role === role);
    // What the boxes on the page are, until the remixer puts it away for the rest of the remix.
    const remixSlotsNotice = remixSlotsNoticeDismissed ? null : remixInputSlotsNotice(shownRemixSlots.length);
    // Kling 3.0's clips are its named video elements; any other model's are reference clips.
    const klingClipSlots = isKlingVideoModel ? shownSlotsOf('reference_video') : [];
    const referenceClipSlots = isKlingVideoModel ? [] : shownSlotsOf('reference_video');
    const additionalSettings = useAdditionalCatalogSettings(catalogDescriptor, CATALOG_HANDLED_KEYS);
    // One settings object for the price and the run, as the image creator has.
    const runSettings = useMemo(() => ({
        duration: totalDuration,
        mode: currentMode,
        aspectRatio: currentAspectRatio,
        sound: currentSound,
        resolution: currentResolution,
        fixedLens: currentFixedLens,
        isMultiShot: currentIsMultiShot,
        referenceMode: klingSubjectsActive ? 'subjects' : activeReferenceMode,
        ...additionalSettings.settings,
    }), [activeReferenceMode, additionalSettings.settings, currentAspectRatio, currentFixedLens, currentIsMultiShot, currentMode, currentResolution, currentSound, klingSubjectsActive, totalDuration]);
    // The inputs the run sends, before any upload. The price is the server's quote of
    // these (catalogRunQuoteInput, as the server quotes the run it starts) and the run is
    // posted from them, so the two count the same inputs: counted by the part each played,
    // Wan 2.7's start frame beside five references was left out of the price, and the
    // start refused the run for its sixth image.
    const runInputs = useMemo(() => planVideoRunInputs<PageVideoRunMedia>({
        activeReferenceMode,
        combinesFrameWithReferences,
        takesEndFrame: activeSupportsEndFrame,
        isMultiShot: currentIsMultiShot,
        imageReferences: runElements,
        videoReferences: runReferenceVideos,
        audioReferences: runReferenceAudios,
        videoElements: isKlingVideoModel ? klingVideoElements : [],
        subjects: klingSubjectsActive ? klingSubjects : [],
        hasStartFrame: Boolean(startImageUrl || startImageFile),
        hasEndFrame: Boolean(endImageUrl || endImageFile),
        preparedVoiceIds: isGeminiOmniVideoModel ? preparedAudioIds : [],
        characterIds: isGeminiOmniVideoModel ? characterIds : [],
    }), [activeReferenceMode, activeSupportsEndFrame, characterIds, combinesFrameWithReferences, currentIsMultiShot, endImageFile, endImageUrl, isGeminiOmniVideoModel, isKlingVideoModel, klingSubjects, klingSubjectsActive, klingVideoElements, preparedAudioIds, runElements, runReferenceAudios, runReferenceVideos, startImageFile, startImageUrl]);
    const quoteRequest = useMemo(() => modelCatalog.catalog && modelCatalog.detailsReady ? catalogRunQuoteInput({
        kind: 'video' as const,
        modelId: selectedModel,
        catalogRevision: modelCatalog.catalog.revision,
        settings: runSettings,
        inputs: runInputs,
    }) : null, [modelCatalog.catalog, modelCatalog.detailsReady, runInputs, runSettings, selectedModel]);
    const quoteState = useCreatorQuote(quoteRequest, session?.access_token);
    useEffect(() => {
        if (quoteState.error?.code !== 'CATALOG_CHANGED' && quoteState.error?.code !== 'MODEL_UNAVAILABLE') return;
        // The quote response is the external signal that the local catalog is stale.
        setCatalogNotice('Model settings changed. Review the refreshed options before generating.');
        refetchModelCatalog();
    }, [refetchModelCatalog, quoteState.error?.code]);
    // The server's price for the run the page opened on, until the page's own first quote is in or a
    // start is refused (`useOpeningCost`). Only the page's first form has it: another owner's form,
    // drawn anew later in the page's life, waits for its own.
    const openingPrice = useOpeningCost(form.key === 0 ? opening : null, {
        run: { modelId: selectedModel, settings: runSettings, inputs: runInputs },
        quoteStatus: quoteState.status,
        confirmedRevision: modelCatalog.isCheckingRevision ? null : modelCatalog.revision,
        catalogFailed: Boolean(modelCatalog.error) || modelCatalog.missingIds.includes(selectedModel),
    });
    const quoteUi = resolveWebGenerationQuoteUi({
        hasCatalog: Boolean(modelCatalog.catalog && modelCatalog.detailsReady),
        catalogLoading: !modelCatalog.detailsReady && !modelCatalog.error && !modelCatalog.missingIds.includes(selectedModel),
        quoteStatus: quoteState.status,
        quotedCost: quoteState.quote?.costCredits,
        quoteErrorMessage: quoteState.error?.message,
        openingCost: openingPrice.cost,
    });
    const estimatedCost = quoteUi.costCredits;
    // The price the bar names, on Generate and under it: the page's own, or until it is in, the
    // server's for the run the page opened on.
    const notedCost = quoteUi.shownCost;
    // A page the start keeps refusing at its own price waits for a reload, not another press.
    const quotePending = quoteUi.blocksGenerate || quoteState.pageOutOfDate;
    const quoteRetry = quoteState.status === 'error' ? <StudioQuoteRetry message={quoteUi.message} onRetry={quoteState.retry} /> : null;
    const estimatedGenerationTotalMs = estimateGenerationDurationMs({
        kind: 'video',
        model: selectedModel,
        mode: currentMode,
        resolution: currentResolution,
        durationSeconds: totalDuration,
        isMultiShot: currentIsMultiShot,
        shotCount: multiPrompts.length,
        referenceCount: estimatedReferenceCount,
        hasSound: currentSound,
        hasReferenceVideo: hasReferenceVideoForRun,
    });
    // The balance and price a refusal answers, read when it comes: that can be long after
    // the render that sent it (a replay on mount).
    const creditContextRef = useRef({ credits: userCredits, cost: estimatedCost });
    useEffect(() => {
        creditContextRef.current = { credits: userCredits, cost: estimatedCost };
    }, [userCredits, estimatedCost]);
    const creditRefusalApplies = creditRefusal !== null
        && creditRefusal.credits === userCredits
        && creditRefusal.cost === estimatedCost;

    // The creator's lists priced (owner, 2026-10-28): every model at this run's settings, every
    // option of the settings, and what a balance short of every video can make instead. Read
    // against the balance, or a visitor's welcome credits.
    const listBalance = isVisitor ? visitorWelcomeCredits : userCredits;
    // How many references and frames this run sends.
    const pageTally = videoRunInputTally(runInputs);
    const pageForm = useMemo<VideoFormSettings>(() => ({
        mode: currentMode,
        aspectRatio: currentAspectRatio,
        resolution: currentResolution,
        duration: currentDuration,
        sound: currentSound,
        fixedLens: currentFixedLens,
        isMultiShot: currentIsMultiShot,
    }), [currentMode, currentAspectRatio, currentResolution, currentDuration, currentSound, currentFixedLens, currentIsMultiShot]);
    const formHeld = useMemo<VideoFormHeld<PageVideoRunMedia>>(() => ({
        imageReferences: elements,
        videoReferences: referenceVideos,
        audioReferences: referenceAudios,
        videoElements: klingVideoElements,
        subjects: klingSubjects,
        hasStartFrame: Boolean(startImageUrl || startImageFile),
        hasEndFrame: Boolean(endImageUrl || endImageFile),
        preparedVoiceIds: preparedAudioIds,
        characterIds,
        multiShotSeconds: multiShotTotalDuration(multiPrompts),
    }), [elements, referenceVideos, referenceAudios, klingVideoElements, klingSubjects, startImageUrl, startImageFile, endImageUrl, endImageFile, preparedAudioIds, characterIds, multiPrompts]);
    // While a change is being priced (each settings press: a debounce and a round trip), what
    // the balance covers is read from this model's last price, so the bar does not swap its
    // action, its layout and the notices over it and back on every press.
    const [lastCost, setLastCost] = useState<{ modelId: VideoModelId; cost: number } | null>(null);
    if (estimatedCost !== null && (lastCost?.modelId !== selectedModel || lastCost.cost !== estimatedCost)) {
        setLastCost({ modelId: selectedModel, cost: estimatedCost });
    }
    const affordCost = estimatedCost
        ?? (quoteState.status === 'pending' && lastCost?.modelId === selectedModel ? lastCost.cost : null);
    // Top up stands in Generate's place while the balance is short of this run, read from the
    // held price as well, so a re-priced setting does not swap it out and back.
    const showTopUp = (userCredits !== null && affordCost !== null && userCredits < affordCost) || creditRefusalApplies;
    // Every model is priced while the list is open. A balance short of this run is offered a top-up
    // in Generate's place, which sells credits on the page (`CreditTopUpSheet`), on a remix and on
    // any other run alike: never another model, nor an image instead (owner, 2026-11-02, after the
    // remix's 2026-11-01; an image first, from 2026-10-28, sent the sale away).
    const pricesModelList = isModelDropdownOpen;
    const videoModelIdsKey = videoModelOptions.map((option) => option.id).join(',');
    const ensureModelDetails = modelCatalog.ensureDetails;
    useEffect(() => {
        if (pricesModelList && videoModelIdsKey) ensureModelDetails?.(videoModelIdsKey.split(','));
    }, [ensureModelDetails, pricesModelList, videoModelIdsKey]);
    // The run on each other model whose details are in, its settings carried over.
    const modelRuns = useMemo(() => {
        const catalog = modelCatalog.catalog;
        const runs = new Map<string, VideoRunOnModel<PageVideoRunMedia>>();
        if (!pricesModelList || !catalog || !videoModelIdsKey) return runs;
        const detailed = new Set(catalog.models.map((model) => model.id));
        for (const id of videoModelIdsKey.split(',')) {
            if (id === selectedModel || !detailed.has(id)) continue;
            const run = videoRunOnModel({ modelId: id, catalogRevision: catalog.revision, settings: fitVideoFormToModel(id, pageForm), held: formHeld });
            if (run) runs.set(id, run);
        }
        return runs;
    }, [pricesModelList, modelCatalog.catalog, videoModelIdsKey, selectedModel, pageForm, formHeld]);
    // Every option of the open settings, each the run with that one setting changed.
    const lengthOptions = useMemo(
        () => videoLengthOptions(singleShotDurationRange, videoModel.durations),
        [singleShotDurationRange, videoModel.durations],
    );
    // The layout role (owner, 2026-12-20; `creator-layout-reference.ts`): one reference video the
    // model is asked to follow for its camera, positions and timing. Offered where the run carries
    // its clips on a model that names them, and drawn only there: a marked clip on standby keeps
    // its mark for the way back.
    const layoutGrammar = runReferenceVideos.length > 0 ? layoutGrammarForModel(selectedModel) : null;
    const layoutClip = layoutGrammar ? layoutClipOf(runReferenceVideos) : null;
    const layoutNoteLines = layoutClip ? [
        layoutModelLine(
            { id: selectedModel, name: videoModel.displayName },
            VIDEO_MODELS[LAYOUT_DOCUMENTED_MODEL_IDS[0] as VideoModelId]?.displayName ?? LAYOUT_DOCUMENTED_MODEL_IDS[0],
        ),
        // The length's line goes once the creator sets another length.
        ...(layoutLength && layoutLength.clipId === layoutClip.id && layoutLength.duration === currentDuration && layoutLength.note ? [layoutLength.note] : []),
    ] : [];
    // Enhance rewrites the creator's words, never lines the app wrote and still owns: they are
    // kept out of what it is sent and put back on top of what it answers.
    const promptBesideLayout = layoutBlockAside(prompt);
    const promptHasLayoutLines = readLayoutBlock(prompt) !== null;
    const lengthPriced = !currentIsMultiShot && lengthOptions.length > 1;
    const lengthButtons = lengthPriced && (!singleShotDurationRange || lengthOptions.length <= PRICED_LENGTH_BUTTONS_MAX);
    const settingsAxes = useMemo<Array<readonly [string, readonly CatalogPrimitive[]]>>(() => [
        ...(lengthPriced ? [['duration', lengthOptions] as const] : []),
        ['resolution', videoModel.resolutions],
        ['mode', videoModel.modeOptions.map((option) => option.value)],
        ['aspectRatio', videoModel.aspectRatios],
        ...(videoModel.supportsSound ? [['sound', [true, false]] as const] : []),
    ], [lengthPriced, lengthOptions, videoModel]);
    const variants = useMemo(() => {
        const revision = modelCatalog.catalog?.revision;
        if (!settingsOpen) return NO_SETTINGS_VARIANTS;
        // Each option is the run with that one setting changed, unless the setting changes which slots
        // the run fills: pictures Veo 3.1 held on Lite or Fast waited on Quality, which took none
        // (until Kie retired both tiers on 2026-12-09), so such an option is priced as the run the
        // page would make there. Only then: the planned
        // run cuts pictures to the model's cap, which the page's own run leaves to Generate to refuse.
        const slotsFilled = (inputs: ReadonlyArray<{ slot: string }>) => [...new Set(inputs.map((input) => input.slot))].sort().join(' ');
        const filled = slotsFilled(runInputs);
        return settingsVariants(quoteRequest, settingsAxes, undefined, (key, value) => {
            if (key !== 'mode' || value === currentMode || !revision) return null;
            const run = videoRunOnModel({ modelId: selectedModel, catalogRevision: revision, settings: { ...pageForm, mode: String(value) }, held: formHeld });
            return run && slotsFilled(run.inputs) !== filled ? run.quoteInput : null;
        });
    }, [settingsOpen, quoteRequest, settingsAxes, modelCatalog.catalog?.revision, runInputs, currentMode, selectedModel, pageForm, formHeld]);
    const priceOf = useQuotePrices([
        ...[...modelRuns.values()].map((run) => run.quoteInput),
        ...variants.values(),
    ]);
    // An option's price in the settings, against the balance: the total, "19", in amber past it.
    const optionPrice = optionPricesOf(variants, priceOf, listBalance, isVisitor ? 'the free credits' : 'your balance');
    const optionPricePending = optionPricePendingOf(variants, priceOf);
    // Decided once every ratio's price is in, so re-pricing (each step of Length) keeps the panel still.
    const sameRatioPrice = useSamePriceForEach(
        videoModel.aspectRatios.map((ratio) => optionPrice('aspectRatio', ratio)?.cost ?? null),
        videoModel.aspectRatios.some((ratio) => optionPricePending('aspectRatio', ratio)),
        selectedModel,
    );
    // A single-shot prompt may mention only what its run sends: the server refuses any
    // other handle. A saved picture, clip or track the run leaves out is named as on standby,
    // the rest as unknown.
    const sentElements = activeReferenceMode === 'elements' ? runElements : NO_RUN_ELEMENTS;
    const sentNamedClips = activeReferenceMode === 'elements' && clipsTakeNames ? runReferenceVideos : NO_RUN_REFERENCES;
    const sentNamedTracks = activeReferenceMode === 'elements' && tracksTakeNames ? runReferenceAudios : NO_RUN_REFERENCES;
    // One the run does send, on a model that takes it under no name, answers no mention at all.
    const heldReferenceHandles = [
        ...elements,
        ...(affordances.carries.videos && !clipsTakeNames ? NO_RUN_REFERENCES : referenceVideos),
        ...(affordances.carries.audios && !tracksTakeNames ? NO_RUN_REFERENCES : referenceAudios),
    ].map((reference) => reference.handle);
    const klingVideoHandles = isKlingVideoModel ? klingVideoElements.map((element) => element.handle) : [];
    const sentPromptHandles = [
        ...[...sentElements, ...sentNamedClips, ...sentNamedTracks].map((reference) => reference.handle),
        ...klingVideoHandles,
        ...klingSubjectHandles,
    ];
    const promptHandles = extractPromptHandles(prompt);
    const knownElementMentions = promptHandles.filter((handle) => heldReferenceHandles.includes(handle));
    const knownKlingVideoMentions = promptHandles.filter((handle) => klingVideoHandles.includes(handle));
    const staleElementMentions = findUnknownPromptHandles(prompt, [...sentPromptHandles, ...heldReferenceHandles]);
    // A mention of an empty box's handle asks for the remixer's own in that box, or says the model has
    // no place for it, and holds the run (`runHeld`); any other unknown mention keeps its words, and
    // Generate refuses it, as the server refuses them all.
    const slotMentions = readRemixSlotMentions(staleElementMentions, { placed: shownRemixSlots, unplaced: unplacedRemixSlots });
    const unknownElementMentions = slotMentions.other;
    const promptSlotsMessage = remixSlotMentionsMessage(slotMentions, videoModel.displayName);
    // What a shot prompt can mention: the references a multi-shot run sends with its
    // shots, which are Kling 3.0's video elements and Kling O3's named subjects. Image
    // references are not among them, because a multi-shot run does not send them. The
    // "@" panel under a shot, the check of the shot prompts before a run and a shot's
    // Enhance button all read this one list, so what the panel offers is what the
    // check accepts and what the enhancer is told to keep.
    const shotMentionCandidates: PromptMentionCandidate[] = [
        ...(isKlingVideoModel
            ? klingVideoElements.map((element) => ({
                id: element.id,
                displayName: element.displayName,
                handle: element.handle,
                kind: 'video' as const,
                previewUrl: element.previewUrl || null,
            }))
            : []),
        ...(supportsNamedSubjects
            ? klingSubjects.map((subject, index) => ({
                id: subject.id,
                displayName: subject.displayName,
                handle: klingSubjectHandles[index],
                kind: 'image' as const,
                previewUrl: subject.images[0]?.previewUrl || subject.images[0]?.remoteUrl || null,
            }))
            : []),
    ];
    // The two models whose shot prompts take mentions. The server reads the shot
    // prompts of the same two for unknown ones (unknownShotHandles in generation-services.ts).
    const shotPromptsTakeMentions = isKlingVideoModel || isKlingO3Model;
    const shotMentionHandles = shotMentionCandidates.map((candidate) => candidate.handle);
    const multiShotUnknownMentions = shotPromptsTakeMentions && currentIsMultiShot
        ? Array.from(new Set(multiPrompts.flatMap((shot) => findUnknownPromptHandles(shot.prompt, shotMentionHandles))))
        : [];
    const multiShotSlotMentions = readRemixSlotMentions(multiShotUnknownMentions, { placed: shownRemixSlots, unplaced: unplacedRemixSlots });
    // The selected model's own limits on the prompt and each shot (Kie refuses past them),
    // counted as the run sends them: Kling 3.0 counts each mention of one of its video
    // elements as 37 characters. Text past a limit is kept and marked over, after a paste
    // or a switch to a model with a lower limit alike, and the run waits with the start's
    // own words.
    const runSendsImages = runInputs.some((input) => input.kind === 'image');
    const promptLimit = promptLimitFor(selectedModel, { hasReferenceImages: runSendsImages, kind: 'video' });
    const promptMeterOptions = { elementMentionLength: promptLimit.elementMentionLength, elementHandles: klingVideoHandles };
    const promptMeter = promptLengthMeter(prompt, promptLimit.maxLength, promptMeterOptions);
    const shotMeter = (shotPrompt: string) => promptLengthMeter(shotPrompt, promptLimit.shotMaxLength, promptMeterOptions);
    const promptLimitMessage = (currentIsMultiShot ? multiPrompts.some((shot) => shot.prompt.trim()) : prompt.trim())
        ? creatorPromptViolation(selectedModel, videoModel.displayName, {
            prompt,
            isMultiShot: currentIsMultiShot,
            shots: multiPrompts.map((shot) => shot.prompt),
            hasReferenceImages: runSendsImages,
            elementHandles: klingVideoHandles,
        })
        : null;
    // The clips and tracks the run sends that are shorter than their slot takes (Kie refuses a
    // Kling 3.0 video element under 3 seconds, a Seedance 2 clip or track under 2). The start
    // refused such a run before any hold, but only once Generate was pressed; the run now waits,
    // with the start's words for the first beside Generate, for as long as one holds, and each
    // one's card says it is under the minimum. A length the page never read is left to the
    // start, which measures it.
    const shortInputs = runInputs.flatMap((input) => {
        const slot = affordances.minimumLengths.get(input.slot);
        const media = input.slot === 'videoElements'
            ? { id: input.element.id, label: input.element.displayName, durationSeconds: input.element.durationSeconds }
            : input.slot === 'videoReferences' || input.slot === 'audioReferences'
                ? { id: input.reference.id, label: input.reference.displayName, durationSeconds: input.durationSeconds }
                : null;
        const minimumSeconds = slot?.minDurationSeconds;
        const message = slot && media ? catalogInputTooShort(videoModel.displayName, slot, media) : null;
        return message && media && minimumSeconds ? [{ id: media.id, message, minimumSeconds }] : [];
    });
    const shortInputMessage = shortInputs[0]?.message ?? null;
    /**
     * What a clip's or track's card says of its length, or null where the page read none: read toward
     * the limit it is past (`lengthReading`: rounded down under the slot's shortest, as the start's
     * refusal gives it, up over its longest), and, for one the run holds, that it is under the minimum.
     */
    const cardLength = (id: string, durationSeconds: number | null | undefined, slotKey: 'videoReferences' | 'audioReferences' | 'videoElements', noun: 'clip' | 'track') => {
        if (typeof durationSeconds !== 'number') return null;
        const held = shortInputs.find((input) => input.id === id);
        if (held) return { held: true, text: heldLengthNote(durationSeconds, held.minimumSeconds, noun) };
        const limits = {
            minDurationSeconds: affordances.minimumLengths.get(slotKey)?.minDurationSeconds,
            maxDurationSeconds: slotKey === 'videoReferences' ? affordances.referenceVideos.maxDurationSeconds : null,
        };
        return { held: false, text: `${lengthReading(durationSeconds, limits)}s ${noun}` };
    };
    const klingClipLengths = new Map(klingVideoElements.map((element) => [element.id, cardLength(element.id, element.durationSeconds, 'videoElements', 'clip')]));
    // A mention of a remix's empty box holds the run until the box is filled or the mention goes
    // (owner, 2026-11-03), in the words under the prompt; a shot's, in the same words.
    const heldSlotsMessage = currentIsMultiShot ? remixSlotMentionsMessage(multiShotSlotMentions, videoModel.displayName) : promptSlotsMessage;
    // The run waits, with its reason beside Generate: Generate, Start new and Try again are off.
    const runHeld = Boolean(promptLimitMessage || shortInputMessage || heldSlotsMessage);
    const hasKnownElementMentions = knownElementMentions.length > 0;
    const hasKnownKlingVideoMentions = knownKlingVideoMentions.length > 0;
    // The saved references the prompt mentions that this run leaves out. The row under
    // the prompt and the refusal on Generate both name them.
    const standbyElementMentions = knownElementMentions.filter((handle) => !sentPromptHandles.includes(handle));
    const hasInactiveElementMentions = standbyElementMentions.length > 0;
    const promptMentionCandidates: PromptMentionCandidate[] = [
        ...sentElements.map((element) => ({
            id: element.id,
            displayName: element.displayName,
            handle: element.handle,
            kind: 'image' as const,
            previewUrl: element.previewUrl || null,
        })),
        ...sentNamedClips.map((clip) => ({
            id: clip.id,
            displayName: clip.displayName,
            handle: clip.handle,
            kind: 'video' as const,
            previewUrl: clip.previewUrl || clip.providerUrl,
        })),
        ...sentNamedTracks.map((track) => ({
            id: track.id,
            displayName: track.displayName,
            handle: track.handle,
            kind: 'audio' as const,
            previewUrl: null,
        })),
        ...shotMentionCandidates,
    ];
    // "@" opens the panel only where the prompt can mention something: the references while the
    // inputs show their side (the artboard Inputs), and Kling's video elements and named
    // subjects, which stand beside either side.
    const offersPromptMentions = inputView.side === 'references' || shotMentionCandidates.length > 0 || supportsNamedSubjects || isKlingVideoModel;
    const mentionSuggestions = activeMentionQuery
        ? promptMentionCandidates.filter((candidate) => {
            const normalizedQuery = activeMentionQuery.query.toLowerCase();
            if (!normalizedQuery) return true;

            return (
                candidate.handle.toLowerCase().includes(`@${normalizedQuery}`) ||
                candidate.displayName.toLowerCase().includes(normalizedQuery)
            );
        })
        : [];
    const shotMentionSuggestions = activeShotMentionQuery && shotPromptsTakeMentions
        ? shotMentionCandidates.filter((candidate) => {
            const normalizedQuery = activeShotMentionQuery.query.toLowerCase();
            if (!normalizedQuery) return true;

            return (
                candidate.handle.toLowerCase().includes(`@${normalizedQuery}`) ||
                candidate.displayName.toLowerCase().includes(normalizedQuery)
            );
        })
        : [];
    // What a shot's "@" menu offers: Kling O3's named subjects, or Kling 3.0's video elements.
    const shotMentionNoun = isKlingO3Model ? 'subject' : 'video element';
    const showKlingVideoElementEditor = isKlingVideoModel;
    const showElementEditor = !currentIsMultiShot && canUseVideoElements;
    const showSavedElementNotice = !canUseVideoElements && !currentIsMultiShot && elements.length > 0;
    const savedClipAndTrackNotice = standbyClipAndTrackNotice(
        videoModel.displayName,
        affordances.carries.videos ? 0 : referenceVideos.length,
        affordances.carries.audios ? 0 : referenceAudios.length,
    );
    const showMultiShotElementNotice = currentIsMultiShot && (elements.length > 0 || (hasKnownElementMentions && !hasKnownKlingVideoMentions));
    // Enhance-time frame uploads, cached briefly so repeated enhance clicks on
    // the same attached file don't re-upload it every time.
    const enhanceFrameUploadCacheRef = useRef<Map<File, { url: string; at: number }>>(new Map());
    const ENHANCE_FRAME_CACHE_TTL_MS = 10 * 60 * 1000;

    /**
     * The uploads of a Prepare or of an Enhance's frames: for the form's account, and stopped if
     * another owner's form takes this one's place. None while the browser holds another account's
     * session (signed in from another tab, before the page has heard): nothing of this form goes up
     * under it.
     */
    const prepareUploads = async (): Promise<TemporaryMediaUploadOptions | null> => {
        const { data: { session } } = await supabase.auth.getSession();
        if (session && formAccount && session.user.id !== formAccount) return null;
        // The form's account even while the browser holds no session: one that lands before the
        // upload reads it is refused there.
        return { userId: formAccount ?? session?.user.id, signal: form.replaced };
    };

    const resolveEnhancerFrameUrl = async (file: File | null, url: string | null): Promise<string | null> => {
        if (url && url.startsWith('https://')) return url;
        if (!file) return null;
        const cached = enhanceFrameUploadCacheRef.current.get(file);
        if (cached && Date.now() - cached.at < ENHANCE_FRAME_CACHE_TTL_MS) {
            return cached.url;
        }
        const uploads = await prepareUploads();
        // Under another account's session the frame stays out of the Enhance.
        if (!uploads) return null;
        const upload = await uploadMediaToTemporaryStorage(file, uploads);
        enhanceFrameUploadCacheRef.current.set(file, { url: upload.signedUrl, at: Date.now() });
        return upload.signedUrl;
    };

    // Sends the actual attached frames to the enhancer LLM as vision input so
    // image-to-video prompts describe real motion instead of imagining the frame.
    const prepareSinglePromptEnhancerContext = async () => {
        const base = buildSinglePromptQualityContext();
        // The reference pictures too, for a model whose Enhance looks at them.
        if (activeReferenceMode === 'elements' && enhanceSeesReferencePictures(selectedModel)) {
            const pictures = new Map(await Promise.all(runElements.map(async (element) => (
                // One that does not upload is left unseen, and the writer is told so.
                [element.handle, await resolveEnhancerFrameUrl(element.file, element.providerUrl).catch(() => null)] as const
            ))));
            return {
                ...base,
                elementReferences: base.elementReferences?.map((reference) => {
                    const imageUrl = pictures.get(reference.handle);
                    return imageUrl ? { ...reference, imageUrl } : reference;
                }),
            };
        }
        if (!(activeReferenceMode === 'frames' || combinesFrameWithReferences)) {
            return base;
        }

        const frameImageUrls: string[] = [];
        const resolvedStartUrl = await resolveEnhancerFrameUrl(startImageFile, startImageUrl);
        if (resolvedStartUrl) frameImageUrls.push(resolvedStartUrl);
        if (activeReferenceMode === 'frames' && activeSupportsEndFrame) {
            const resolvedEndUrl = await resolveEnhancerFrameUrl(endImageFile, endImageUrl);
            if (resolvedEndUrl) frameImageUrls.push(resolvedEndUrl);
        }

        return frameImageUrls.length > 0 ? { ...base, frameImageUrls } : base;
    };

    // What an Enhance is told to keep beside the references its words may name: the remix's empty
    // boxes those words mention, placed or not, so a rewrite never takes a box's mention out
    // (2026-11-03). None at all leaves the field out, as it always did.
    const enhancerReferencesBeside = (references: Array<{ handle: string; displayName: string; kind?: 'video' | 'audio' }>, words: string) => {
        const kept = withRemixSlotEnhancerReferences(references, openRemixSlots, words, { clips: clipsTakeNames, tracks: tracksTakeNames });
        return kept.length > 0 ? kept : undefined;
    };
    const buildSinglePromptQualityContext = () => ({
        modelId: selectedModel,
        mode: currentMode,
        aspectRatio: currentAspectRatio,
        duration: totalDuration,
        sound: currentSound,
        fixedLens: currentFixedLens,
        resolution: currentResolution,
        isMultiShot: currentIsMultiShot,
        shotCount: multiPrompts.length,
        hasStartImage: (activeReferenceMode === 'frames' || combinesFrameWithReferences) && Boolean(startImageFile || startImageUrl),
        hasEndImage: activeReferenceMode === 'frames' && activeSupportsEndFrame && Boolean(endImageFile || endImageUrl),
        referenceImageCount: activeReferenceMode === 'elements' ? runElements.length : 0,
        hasReferenceVideo: hasReferenceVideoForRun,
        elementReferences: enhancerReferencesBeside([
            ...[...sentElements, ...(isKlingVideoModel ? klingVideoElements : [])]
                .map(({ handle, displayName }) => ({ handle, displayName })),
            // What each of these is goes with it: the prompt names a file its model reads by its number.
            ...sentNamedClips.map(({ handle, displayName }) => ({ handle, displayName, kind: 'video' as const })),
            ...sentNamedTracks.map(({ handle, displayName }) => ({ handle, displayName, kind: 'audio' as const })),
            ...(klingSubjectsActive
                ? klingSubjects.map((subject, index) => ({ handle: klingSubjectHandles[index], displayName: subject.displayName }))
                : []),
        ], prompt),
    });
    const buildShotPromptQualityContext = (shot: MultiShot, index: number) => ({
        modelId: selectedModel,
        mode: currentMode,
        aspectRatio: currentAspectRatio,
        duration: shot.duration,
        sound: currentSound,
        fixedLens: currentFixedLens,
        shotIndex: index,
        isMultiShot: currentIsMultiShot,
        shotCount: multiPrompts.length,
        hasStartImage: Boolean(startImageFile || startImageUrl),
        hasEndImage: Boolean(endImageFile || endImageUrl),
        hasReferenceVideo: hasReferenceVideoForRun,
        elementReferences: enhancerReferencesBeside(shotMentionCandidates.map((candidate) => ({
            handle: candidate.handle,
            displayName: candidate.displayName,
        })), shot.prompt),
    });

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (modelDropdownRef.current && !modelDropdownRef.current.contains(event.target as Node)) {
                setIsModelDropdownOpen(false);
                setModelSearchQuery('');
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => () => {
        revokeObjectUrl(startImageUrl);
    }, [startImageUrl]);

    useEffect(() => () => {
        revokeObjectUrl(endImageUrl);
    }, [endImageUrl]);

    useEffect(() => {
        return () => {
            elementsRef.current.forEach((element) => revokeObjectUrl(element.previewUrl));
            referenceVideosRef.current.forEach((reference) => revokeObjectUrl(reference.previewUrl));
            referenceAudiosRef.current.forEach((reference) => revokeObjectUrl(reference.previewUrl));
            klingVideoElementsRef.current.forEach((element) => revokeObjectUrl(element.previewUrl));
            klingSubjectsRef.current.forEach((subject) => subject.images.forEach((image) => revokeObjectUrl(image.previewUrl)));
        };
    }, []);

    useEffect(() => {
        elementsRef.current = elements;
    }, [elements]);

    useEffect(() => {
        referenceVideosRef.current = referenceVideos;
    }, [referenceVideos]);

    useEffect(() => {
        referenceAudiosRef.current = referenceAudios;
    }, [referenceAudios]);

    useEffect(() => {
        klingVideoElementsRef.current = klingVideoElements;
        klingSubjectsRef.current = klingSubjects;
    }, [klingVideoElements, klingSubjects]);

    useEffect(() => {
        // A saved draft is read back first, so its settings are checked against its model
        // rather than replaced by the defaults of the model the page opened on.
        if (!modelCatalog.detailsReady || !draftReady) return;
        if (videoModel.modeOptions?.length) {
            if (!videoModel.modeOptions.some((option) => option.value === mode)) {
                // Switching models reconciles controls to values supported by the provider.
                setMode(catalogChoiceDefault(catalogDescriptor, 'mode', videoModel.modeOptions[0].value));
                setCatalogNotice('Model settings changed. Unsupported choices were reset; your prompt and references are preserved.');
            }
        } else if (mode !== '') {
            setMode('');
        }

        if (!(videoModel.aspectRatios as readonly string[]).includes(aspectRatio)) {
            setAspectRatio(catalogChoiceDefault(catalogDescriptor, 'aspectRatio', videoModel.aspectRatios[0]));
        }

        if (!isValidVideoDuration(selectedModel, singleDuration)) {
            const declared = catalogDescriptor?.controls.find(control => control.key === 'duration')?.defaultValue;
            setSingleDuration(typeof declared === 'number' || typeof declared === 'string' ? Number(declared) : getDefaultVideoDuration(selectedModel));
        }

        if (videoModel.resolutions?.length) {
            if (!(videoModel.resolutions as readonly string[]).includes(resolution)) {
                setResolution(catalogChoiceDefault(catalogDescriptor, 'resolution', videoModel.resolutions[0]));
            }
        } else if (resolution !== '') {
            setResolution('');
        }

        if (!videoModel.supportsSound) {
            setSound(false);
        }

        if (!videoModel.supportsFixedLens) {
            setFixedLens(false);
        }

        if (!videoModel.supportsMultiShot) {
            setIsMultiShot(false);
        }
    }, [selectedModel, videoModel, mode, aspectRatio, singleDuration, resolution, modelCatalog.detailsReady, catalogDescriptor, draftReady]);

    // Derived, not kept in `error`: it clears the moment the references fit the model
    // again, instead of lingering until the next generation. Said of every kind the run would be refused
    // for at Generate: until 2026-12-22 it was said of pictures alone.
    const sendsMediaReferences = supportsMultimodalReferences && activeReferenceMode === 'elements';
    const overLimit = modelCatalog.detailsReady ? [
        { held: canUseVideoElements ? runElements.length : 0, limit: videoElementSupport.maxElements, noun: 'reference image' },
        { held: sendsMediaReferences ? runReferenceVideos.length : 0, limit: referenceVideoLimit, noun: 'reference video' },
        { held: sendsMediaReferences ? runReferenceAudios.length : 0, limit: referenceAudioLimit, noun: 'reference audio file' },
        { held: isKlingVideoModel ? klingVideoElements.length : 0, limit: KLING_VIDEO_ELEMENT_LIMIT, noun: 'video element' },
        { held: klingSubjectsActive ? klingSubjects.length : 0, limit: affordances.subjects.maxNamed, noun: 'named subject' },
    ].find(({ held, limit }) => held > limit) : undefined;
    const referenceLimitMessage = overLimit
        ? `This model supports ${overLimit.limit} ${overLimit.noun}${overLimit.limit === 1 ? '' : 's'}. Your references are preserved; remove extras or choose another model.`
        : null;

    // The remix's original, read once for this form (`useRemixSourceRead`), and put on the form with
    // what the creator did while it loaded kept: words and shots they typed, a model or setting they
    // picked by hand, the frames they added, and the references they added, beside which the
    // original's of each kind fill the room the form's model has left.
    const remixRead = useRemixSourceRead<VideoRemixField>({
        remixId,
        remixPostId,
        pageToken: session?.access_token ?? null,
        formAccount,
        promptRef,
        // A clip marked as the layout while it loads puts the app's lines in the prompt: the
        // original's words still arrive, under them (2026-12-22 re-review).
        creatorWordsOf: withoutLayoutBlock,
        onSource: (bundle, edits) => {
            setRemixTitle(bundle.generation.title);
            setRemixSourcePost(bundle.sourcePost ?? null);
            // The original whole, with the clip's length its post measured (#665).
            setRemixResult(bundle.result);
            setRemixRestoreWarning(getRemixRestoreWarning(bundle.restoreIssues));

            const settings = bundle.workflowSettings as VideoWorkflowSettings | null;
            const originalModelId: VideoModelId =
                settings?.model && settings.model in VIDEO_MODELS
                    ? settings.model
                    : 'kling-3.0-video';
            const originalIsMultiShot = Boolean(settings?.isMultiShot);
            // A tier the model no longer offers (Veo 3.1's Fast and Quality, which Kie retired on
            // 2026-12-09) opens on the model's default, as a saved draft's does, and says so below:
            // kept as stored, it left the original's reference pictures waiting on a variant
            // nobody can pick.
            const offeredModes: readonly string[] = VIDEO_MODELS[originalModelId].modeOptions.map((option) => option.value);
            const originalModeRetired = offeredModes.length > 0 && !offeredModes.includes(settings?.mode ?? '');
            const defaultMode = catalogChoiceDefault(
                (VIDEO_MODELS[originalModelId] as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
                'mode',
                offeredModes[0] ?? '',
            );
            const originalMode = originalModeRetired
                ? (offeredModes.includes(defaultMode) ? defaultMode : offeredModes[0])
                : settings?.mode || '';
            const originalShots = originalIsMultiShot && settings?.multiPrompts?.length ? settings.multiPrompts : null;

            // The original's model and settings, whatever the balance (#649), but for each the creator
            // picked by hand meanwhile. A model of their own takes the original's settings as a pick
            // made after the answer would: where it offers them, else their nearest.
            const ownOr = <T,>(field: VideoRemixField, own: T, original: T): T => (edits.byHand(field) ? own : original);
            const formModelId = ownOr<VideoModelId>('model', selectedModel, originalModelId);
            const settingsByField: VideoFormSettings = {
                mode: ownOr('mode', mode, originalMode),
                aspectRatio: ownOr('aspectRatio', aspectRatio, settings?.aspectRatio || aspectRatio),
                resolution: ownOr('resolution', resolution, settings?.resolution || resolution),
                duration: ownOr('duration', singleDuration, !originalShots && settings?.duration ? settings.duration : singleDuration),
                sound: ownOr('sound', sound, settings?.sound ?? sound),
                fixedLens: ownOr('fixedLens', fixedLens, settings?.fixedLens ?? fixedLens),
                isMultiShot: ownOr('isMultiShot', isMultiShot, originalIsMultiShot),
            };
            const formSettings = formModelId === originalModelId ? settingsByField : fitVideoFormToModel(formModelId, settingsByField);
            setSelectedModel(formModelId);
            setIsMultiShot(formSettings.isMultiShot);
            setMode(formSettings.mode);
            // The original's tier is gone and the form opened on another: say so, in the words a
            // model's reconciled settings are told in, as the page did before the remix chose the
            // tier itself.
            if (originalModeRetired && formModelId === originalModelId && !edits.byHand('mode')) {
                setCatalogNotice('Model settings changed. Unsupported choices were reset; your prompt and references are preserved.');
            }
            setAspectRatio(formSettings.aspectRatio);
            setResolution(formSettings.resolution);
            setSingleDuration(formSettings.duration);
            setSound(formSettings.sound);
            setFixedLens(formSettings.fixedLens);

            // Words and shots the creator typed stay; the original's fill a form left as it opened, in the
            // form's shot mode: a form the creator set to one shot takes the original's words (a multi-shot
            // run is saved under its first shot's), as a pick after the answer would.
            if (formSettings.isMultiShot) {
                if (originalShots && !multiPrompts.some((shot) => shot.prompt.trim())) {
                    setMultiPrompts(originalShots.map((shot, index) => ({
                        id: shot.id || `${index + 1}`,
                        prompt: shot.prompt,
                        duration: shot.duration,
                    })));
                }
            } else if (!edits.prompt) {
                setPrompt(bundle.generation.prompt);
            }

            // The creator's words stay where they typed while it loaded (their shots on a multi-shot form,
            // else their prompt): their own references then keep the handles those words name.
            const ownWordsStay = formSettings.isMultiShot ? multiPrompts.some((shot) => shot.prompt.trim()) : edits.prompt;

            // What the creator added of each kind stays: a remix form holds nothing of anyone else's
            // before its answer. The original's fill the room the form's model leaves beside it, and
            // the notice says how many came back.
            const formModelName = VIDEO_MODELS[formModelId].displayName;
            const formAffordances = getVideoInputAffordances(
                (VIDEO_MODELS[formModelId] as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
                formModelId,
                { mode: formSettings.mode, isMultiShot: formSettings.isMultiShot },
            );
            const roomWarnings: string[] = [];
            const besideOwn = <T,>(original: T[], own: readonly unknown[], limit: number, noun: string): T[] => {
                if (own.length === 0) return original;
                const kept = original.slice(0, Math.max(0, limit - own.length));
                const warning = getRemixRoomWarning({ modelName: formModelName, limit, noun, usable: original.length, restored: kept.length, added: own.length });
                if (warning) roomWarnings.push(warning);
                return kept;
            };
            const ownPictures = elementsRef.current.filter((element) => element.source === 'upload');
            const ownClips = referenceVideosRef.current.filter((reference) => reference.source === 'upload');
            const ownTracks = referenceAudiosRef.current.filter((reference) => reference.source === 'upload');
            const ownKlingClips = klingVideoElementsRef.current.filter((element) => element.source === 'upload');
            const ownSubjects = klingSubjectsRef.current;
            const ownIds = <T extends string>(original: T[], own: T[]) => [
                ...original.filter((id) => !own.includes(id)).slice(0, Math.max(0, 3 - own.length)),
                ...own,
            ];
            setPreparedAudioIds(ownIds(settings?.preparedAudioIds?.filter((value) => typeof value === 'string' && value.trim()).slice(0, 3) ?? [], preparedAudioIds));
            setCharacterIds(ownIds(settings?.characterIds?.filter((value) => typeof value === 'string' && value.trim()).slice(0, 3) ?? [], characterIds));

            const restoredVideoInputs = bundle.inputs.video;
            const restoredSeedanceAssets = settings?.seedanceAssets ?? null;
            const slots = readRemixInputSlots(bundle);
            setRemixSlots(slots);
            setRemixSlotsNoticeDismissed(false);
            // A frame the creator added while it loaded is their pick of side, as picking Frames by hand
            // is (2026-11-06 review), where references beside it would leave it out of the run: it holds
            // the Frames side, and the original's references, which would take the side, stay out.
            const formSides = videoInputSides(formAffordances, { isMultiShot: formSettings.isMultiShot });
            const ownFramesHoldTheSide = Boolean(formSides.frames && formSides.references) && (
                (Boolean(startImageFile) && Boolean(formSides.frames?.start) && !formSides.references?.keepsStart)
                || (Boolean(endImageFile) && Boolean(formSides.frames?.end))
            );
            let originalReferencesLeftOut = 0;
            const originalUnlessFramesHold = <T,>(original: T[]): T[] => {
                if (!ownFramesHoldTheSide) return original;
                originalReferencesLeftOut += original.length;
                return [];
            };
            // The inputs open on the original's side, or the one the creator picked; what comes back
            // holds them to its own side too. Where the remix was not given them, they open where its
            // empty boxes are: References for a picture, clip or track, Frames for a frame alone.
            if (ownFramesHoldTheSide) {
                setPickedInputSide('frames');
            } else if (!edits.byHand('inputSide')) {
                setPickedInputSide(
                    remixSlotsInputSide(slots, {
                        clipsBesideSides: formModelId === 'kling-3.0-video',
                        clipsTakeHandles: formAffordances.referenceVideos.takesNames,
                    })
                    ?? (restoredVideoInputs?.referenceMode === 'elements' ? 'references' : 'frames'),
                );
            }

            // Kling O3's named subjects come back under the handles the prompt
            // was written with. A picture is sent again as the file the run
            // kept: the server reads who may use that file from its path.
            const originalSubjects = (restoredVideoInputs?.subjects ?? []).map((subject) => ({
                id: `subject-${crypto.randomUUID()}`,
                displayName: subject.displayName,
                handle: subject.handle,
                images: subject.images.flatMap((image) => image.url ? [{
                    id: `subject-image-${crypto.randomUUID()}`,
                    // No file of the creator's own: the card draws the kept one.
                    file: null,
                    previewUrl: '',
                    remoteUrl: image.url,
                    storagePath: image.storagePath ?? null,
                }] : []),
            }));
            setKlingSubjects(assignSubjectHandles(remixReferencesBesideOwn<KlingSubjectDraft>(
                besideOwn(originalSubjects, ownSubjects, formAffordances.subjects.maxNamed, 'named subject'),
                ownSubjects,
                ownWordsStay,
                assignSubjectHandles,
            )));

            // How many references the restored model takes: its catalog descriptor
            // once the catalog has reached the registry, the fallback tables before,
            // read the way referenceMediaLimits reads its clip and track limits.
            const restoredElementSupport = getVideoInputAffordances(
                (VIDEO_MODELS[originalModelId] as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
                originalModelId,
                { mode: originalMode, isMultiShot: originalIsMultiShot },
            ).elements;

            // A model whose cap fell since the run gets its first references back, and says
            // so. A multi-shot run takes none by design, so it says nothing. Beside the creator's
            // own pictures the room they leave is said instead.
            const capWarning = originalIsMultiShot || ownPictures.length > 0 ? null : getRemixReferenceCapWarning(
                restoredVideoInputs?.elements ?? [],
                restoredElementSupport.maxTotal,
                VIDEO_MODELS[originalModelId].displayName,
            );
            if (capWarning) setRemixRestoreWarning((current) => joinRemixRestoreWarnings(current, capWarning));
            const commitBesideOwn = (original: {
                pictures: VideoElementSeed[];
                /** A layout run's first clip is marked (`remixOriginalClips`), so the mark is here only if that clip came back. */
                clips: SeedanceMediaReferenceSeed[];
                tracks: SeedanceMediaReferenceSeed[];
            }) => {
                const pictures = besideOwn(originalUnlessFramesHold(original.pictures), ownPictures, formAffordances.elements.maxTotal, 'reference image');
                const clips = hydrateSeedanceMediaReferences('Video', besideOwn(originalUnlessFramesHold(original.clips), ownClips, formAffordances.referenceVideos.max, 'reference clip'));
                const tracks = hydrateSeedanceMediaReferences('Audio', besideOwn(originalUnlessFramesHold(original.tracks), ownTracks, formAffordances.referenceAudios.max, 'reference track'));
                // The original's come first on each card. The side whose words the form shows keeps its
                // handles, over the three kinds at once and before the layout moves to the front.
                const own = new Set<unknown>([...ownPictures, ...ownClips, ...ownTracks]);
                const named = nameReferencesTogether<VideoElementSeed, UnnamedMediaReference, UnnamedMediaReference>({
                    pictures: [...pictures, ...ownPictures],
                    clips: [...clips, ...ownClips],
                    tracks: [...tracks, ...ownTracks],
                }, (reference) => own.has(reference) === ownWordsStay);
                // A layout run's remix (2026-12-20 review): its layout is the layout again where the
                // form took the run's prompt, which names it. Where that clip is not on the form (no
                // link to come back by, no room beside the creator's own clips, a frame of theirs
                // holding the side) the lines the app wrote leave the prompt the form took, since
                // no clip of the run is the blocking they describe.
                const formTakesPrompt = !formSettings.isMultiShot && !edits.prompt;
                const remix = remixLayoutOutcome({
                    prompt: bundle.generation.prompt,
                    restoredClips: named.clips.slice(0, clips.length),
                    ownClips: named.clips.slice(clips.length),
                    formTakesPrompt,
                    modelId: formModelId,
                    carriesClips: formAffordances.referenceVideos.max > 0,
                });
                commitReferences({ pictures: hydrateVideoElements(named.pictures), clips: remix.clips, tracks: named.tracks });
                // Words the creator typed stay as they are, their marked clip's lines among them or
                // deleted: a clip is marked here only on a model they picked, which the remix leaves,
                // so any lines there are that model's already.
                if (formTakesPrompt) setPrompt(remix.prompt);
            };

            // The run's frames come back as its frames, but where the Seedance 2 family's
            // restore below takes them for its pictures or leaves them out.
            const restoredStartFrame = createRestoredRemixAssetState(restoredVideoInputs?.startFrame ?? null);
            const restoredEndFrame = createRestoredRemixAssetState(restoredVideoInputs?.endFrame ?? null);
            let restoresFrames = true;
            if (isSeedance2VideoModelId(originalModelId)) {
                const restoredElements = restoredVideoInputs?.elements ?? [];
                const restoredSeeds = createRemixElementSeeds(
                    restoredElements,
                    restoredElementSupport.maxTotal
                ).map((seed) => ({
                    ...seed,
                    file: null,
                    // The saved assets follow the run's references, one that could not come
                    // back included, so each pairs by its place among them (as a draft's do).
                    seedanceAsset: restoredSeedanceAssets?.images?.[
                        restoredElements.findIndex((element) => element.id === seed.id)
                    ] ?? undefined,
                }));

                // A references run of the family kept its pictures as frames before the
                // family took frames (2026-04-04): those come back as its references. A
                // frames run gets its frames back as frames, and runs as one again. A run
                // that brings pictures back is a references run, and frames recorded beside
                // them (an old run's prepared assets come back as pictures) stay out.
                const framesWereReferences = restoredSeeds.length === 0
                    && restoredVideoInputs?.referenceMode === 'elements';
                restoresFrames = restoredSeeds.length === 0 && !framesWereReferences;
                const legacyFrameSeeds = framesWereReferences
                    ? [restoredStartFrame, restoredEndFrame]
                        .filter((item): item is NonNullable<typeof item> => Boolean(item))
                        .map((item, index) => ({
                            displayName: `Image reference ${index + 1}`,
                            file: null,
                            previewUrl: item.url,
                            providerUrl: item.url,
                            storagePath: item.descriptor.storagePath ?? null,
                            source: 'remix' as const,
                            sourceGenerationId: item.descriptor.sourceGenerationId ?? null,
                            seedanceAsset: restoredSeedanceAssets?.images?.[index] ?? undefined,
                        }))
                    : [];

                const restoredReferenceVideos = restoredVideoInputs?.referenceVideos ?? [];
                const restoredReferenceAudios = restoredVideoInputs?.referenceAudios ?? [];
                let unrestorableReferences = 0;
                // Each clip with its place in the run, as the answer says it, and no seed where it
                // cannot come back: a layout run's first clip is its layout again, and no clip that
                // moves up into its place is (`remixOriginalClips`).
                const referenceVideoPlaces: Array<{ place: number | null; seed: SeedanceMediaReferenceSeed | null }> = restoredReferenceVideos.length > 0
                    ? restoredReferenceVideos
                        .map((item, index) => ({ place: item.runPlace ?? null, seed: item.url ? {
                            displayName: item.label ?? `Video reference ${index + 1}`,
                            handle: item.handle ?? null,
                            file: null,
                            previewUrl: item.url,
                            providerUrl: item.url,
                            storagePath: item.storagePath ?? null,
                            source: 'remix' as const,
                            sourceGenerationId: item.sourceGenerationId ?? null,
                            // The quote refuses a clip with no length, and only a
                            // fresh upload is measured here.
                            durationSeconds: item.durationSeconds ?? null,
                            seedanceAsset: restoredSeedanceAssets?.videos?.[remixClipAssetIndex(bundle, item, index)] ?? undefined,
                        } : null }))
                    : (settings?.referenceVideoUrls ?? []).map((value, index) => {
                        // An older run kept a prepared clip's asset id in its list. The
                        // link it was prepared from is the one that can be measured, and
                        // a clip with neither cannot run: it is left out, and the notice says so.
                        const asset = restoredSeedanceAssets?.videos?.[index];
                        const url = measurableRemixLink(value, asset);
                        if (!url) unrestorableReferences += 1;
                        // The run's own list, so each clip's place in it is its place in the run.
                        return { place: index, seed: url ? {
                            displayName: `Video reference ${index + 1}`,
                            handle: settings?.referenceVideoHandles?.[index] ?? null,
                            file: null,
                            previewUrl: url,
                            providerUrl: url,
                            source: 'remix' as const,
                            seedanceAsset: asset ?? undefined,
                        } : null };
                    });
                const referenceVideoSeeds = remixOriginalClips(referenceVideoPlaces, bundle.generation.prompt);
                const referenceAudioSeeds = restoredReferenceAudios.length > 0
                    ? restoredReferenceAudios
                        .flatMap((item, index) => item.url ? [{
                            displayName: item.label ?? `Audio reference ${index + 1}`,
                            handle: item.handle ?? null,
                            file: null,
                            previewUrl: item.url,
                            providerUrl: item.url,
                            storagePath: item.storagePath ?? null,
                            source: 'remix' as const,
                            sourceGenerationId: item.sourceGenerationId ?? null,
                            durationSeconds: item.durationSeconds ?? null,
                            seedanceAsset: restoredSeedanceAssets?.audios?.[index] ?? undefined,
                        }] : [])
                    : (settings?.referenceAudioUrls ?? []).flatMap((value, index) => {
                        const asset = restoredSeedanceAssets?.audios?.[index];
                        const url = measurableRemixLink(value, asset);
                        if (!url) unrestorableReferences += 1;
                        return url ? [{
                            displayName: `Audio reference ${index + 1}`,
                            handle: settings?.referenceAudioHandles?.[index] ?? null,
                            file: null,
                            previewUrl: '',
                            providerUrl: url,
                            source: 'remix' as const,
                            seedanceAsset: asset ?? undefined,
                        }] : [];
                    });
                commitBesideOwn({ pictures: [...restoredSeeds, ...legacyFrameSeeds], clips: referenceVideoSeeds, tracks: referenceAudioSeeds });
                // The family takes no Kling video element: the creator's own stay, on standby.
                commitKlingVideoElements(ownKlingClips);
                if (unrestorableReferences > 0) {
                    // Said beside a cap notice too, and once if the bundle already said it.
                    setRemixRestoreWarning((current) => joinRemixRestoreWarnings(current, REMIX_RESTORE_WARNING));
                }
            } else {
                // A run on any other model gets its references back too. Its
                // image references come back under the handles the prompt
                // mentions them by, as many as the model takes. A multi-shot run
                // gets none: the page shows no reference card there and sends
                // none. (The descriptor leaves Kling O3 on in multi-shot for its
                // named subjects.)
                const pictures = createRemixElementSeeds(
                    restoredVideoInputs?.elements ?? [],
                    originalIsMultiShot ? 0 : restoredElementSupport.maxTotal
                ).map((seed) => ({ ...seed, file: null }));
                // Its clips and tracks come back where the model has a slot for
                // them. Kling 3.0's clips are its video elements, restored below.
                const mediaLimits = referenceMediaLimits(originalModelId);
                commitBesideOwn({
                    pictures,
                    clips: mediaLimits.videos > 0
                        ? remixOriginalClips(
                            (restoredVideoInputs?.referenceVideos ?? []).map((item) => ({ place: item.runPlace ?? null, seed: keptReferenceSeed(item) })),
                            bundle.generation.prompt,
                        )
                        : [],
                    tracks: mediaLimits.audios > 0 ? keptReferenceSeeds(restoredVideoInputs?.referenceAudios) : [],
                });
                const restoredReferenceVideos = restoredVideoInputs?.referenceVideos ?? [];
                const storedKlingVideoElements = Array.isArray(settings?.klingVideoElements)
                    ? settings.klingVideoElements
                    : [];
                const klingVideoSeeds = originalModelId === 'kling-3.0-video'
                    ? (storedKlingVideoElements.length > 0
                        ? storedKlingVideoElements.flatMap((element, index) => {
                            const restoredReference = restoredReferenceVideos[index] ?? null;
                            const url = restoredReference?.url || element.url || null;
                            if (!url) return [];

                            return [{
                                id: element.id ?? null,
                                displayName: element.displayName ?? restoredReference?.label ?? `Video element ${index + 1}`,
                                handle: element.handle ?? null,
                                file: null,
                                previewUrl: url,
                                providerUrl: url,
                                storagePath: element.storagePath ?? restoredReference?.storagePath ?? null,
                                source: 'remix' as const,
                                sourceGenerationId: element.sourceGenerationId ?? restoredReference?.sourceGenerationId ?? null,
                            }];
                        })
                        : restoredReferenceVideos.flatMap((item, index) => item.url ? [{
                            displayName: item.label ?? `Video element ${index + 1}`,
                            // The handle the prompt mentions the clip by: one rebuilt
                            // from its name and place misses it once a clip was taken away.
                            handle: item.handle ?? null,
                            file: null,
                            previewUrl: item.url,
                            providerUrl: item.url,
                            storagePath: item.storagePath ?? null,
                            source: 'remix' as const,
                            sourceGenerationId: item.sourceGenerationId ?? null,
                        }] : []))
                    : [];
                // A run kept before clips had handles hands its clips back with none,
                // while its words still name the source's: the words the page may show
                // (the source's, or the creator's own if they typed during the load).
                const restoredMentions = extractMentionedHandles([
                    bundle.generation.prompt,
                    promptRef.current,
                    ...(Array.isArray(settings?.multiPrompts) ? settings.multiPrompts : []).map((shot) => shot?.prompt),
                ]);
                commitKlingVideoElements(hydrateKlingVideoElements(remixReferencesBesideOwn<KlingVideoElementSeed>(
                    besideOwn(klingVideoSeeds, ownKlingClips, KLING_VIDEO_ELEMENT_LIMIT, 'video element'),
                    ownKlingClips,
                    ownWordsStay,
                ), restoredMentions));
            }
            for (const warning of roomWarnings) {
                setRemixRestoreWarning((current) => joinRemixRestoreWarnings(current, warning));
            }
            // The original's references the creator's frames kept out are said as media not brought back.
            if (originalReferencesLeftOut > 0) {
                setRemixRestoreWarning((current) => joinRemixRestoreWarnings(current, REMIX_RESTORE_WARNING));
            }

            // A frame the creator added holds its slot, as a frame added after the answer would;
            // the original's fills one they left empty.
            const keptStartFrame = restoresFrames ? restoredStartFrame : null;
            const keptEndFrame = restoresFrames ? restoredEndFrame : null;
            if (!startImageFile) {
                setStartImageUrl(keptStartFrame?.url ?? null);
                setStartFrameDescriptor(keptStartFrame?.descriptor ?? null);
            }
            if (!endImageFile) {
                setEndImageUrl(keptEndFrame?.url ?? null);
                setEndFrameDescriptor(keptEndFrame?.descriptor ?? null);
            }
        },
    });

    useEffect(() => {
        // What the browser held before media was saved per account belongs to nobody in
        // particular. It goes once, on the first creator a page opens.
        void purgeLegacyPersistedMedia().catch(() => undefined);
    }, []);

    /**
     * The saved references, put back on the page as it is by now: each kind's saved ones first, then what
     * was picked while they were read, and nothing of either dropped (`savedBesidePicks`). One the page has
     * held already stays as the page has it, taken off included: a session that lapses and comes back
     * reads them again. Each list whose copy in the store is then behind the page's is written.
     */
    const bringSavedReferencesBack = useEffectEvent((saved: {
        elements: PersistedImageElementRecord[];
        referenceVideos: PersistedMediaRecord[];
        referenceAudios: PersistedMediaRecord[];
        klingVideoElements: PersistedMediaRecord[];
        klingSubjects: PersistedSubjectRecord[];
        seedanceAssets: SeedanceAssetCollections | null;
    }, previewOf: (file: File) => string) => {
        const isNew = (record: { id: string }) => !heldReferenceIdsRef.current.has(record.id);
        const savedElements = hydrateVideoElements(saved.elements.flatMap((element, index) => (isNew(element) ? [{
            id: element.id,
            displayName: element.displayName,
            handle: element.handle,
            file: element.file,
            previewUrl: previewOf(element.file),
            source: 'upload' as const,
            seedanceAsset: saved.seedanceAssets?.images?.[index] ?? undefined,
        }] : [])));
        const savedReferenceVideos = hydrateSeedanceMediaReferences('Video', saved.referenceVideos.flatMap((reference, index) => (isNew(reference) ? [{
            id: reference.id,
            displayName: reference.displayName,
            // None on one saved before clips and tracks had handles: it takes the handle of its name.
            handle: reference.handle,
            durationSeconds: reference.durationSeconds ?? null,
            role: reference.role ?? null,
            file: reference.file,
            previewUrl: previewOf(reference.file),
            source: 'upload' as const,
            seedanceAsset: saved.seedanceAssets?.videos?.[index] ?? undefined,
        }] : [])));
        const savedReferenceAudios = hydrateSeedanceMediaReferences('Audio', saved.referenceAudios.flatMap((reference, index) => (isNew(reference) ? [{
            id: reference.id,
            displayName: reference.displayName,
            handle: reference.handle,
            durationSeconds: reference.durationSeconds ?? null,
            file: reference.file,
            previewUrl: '',
            source: 'upload' as const,
            seedanceAsset: saved.seedanceAssets?.audios?.[index] ?? undefined,
        }] : [])));
        const savedKlingVideoElements = hydrateKlingVideoElements(saved.klingVideoElements.filter(isNew).map((element) => ({
            id: element.id,
            displayName: element.displayName,
            handle: element.handle,
            durationSeconds: element.durationSeconds ?? null,
            file: element.file,
            previewUrl: previewOf(element.file),
            source: 'upload' as const,
        })));
        // A subject saved before handles were kept has none, and takes the handle of its name.
        const savedKlingSubjects = assignSubjectHandles(saved.klingSubjects.filter(isNew).map((subject) => ({
            id: subject.id,
            displayName: subject.displayName,
            handle: subject.handle,
            images: subject.images.map((image) => ({
                id: image.id,
                file: image.file,
                previewUrl: previewOf(image.file),
                remoteUrl: null,
                storagePath: null,
            })),
        })));

        // The store's copy is behind where the page held some already, or has taken some of the saved ones
        // off. An ordinary visit has done neither, and writes nothing.
        const isBehind = (stored: readonly unknown[], back: readonly unknown[], page: readonly unknown[]) => (
            page.length > 0 || back.length < stored.length
        );
        const behind = {
            elements: isBehind(saved.elements, savedElements, elementsRef.current),
            referenceVideos: isBehind(saved.referenceVideos, savedReferenceVideos, referenceVideosRef.current),
            referenceAudios: isBehind(saved.referenceAudios, savedReferenceAudios, referenceAudiosRef.current),
            klingVideoElements: isBehind(saved.klingVideoElements, savedKlingVideoElements, klingVideoElementsRef.current),
            klingSubjects: isBehind(saved.klingSubjects, savedKlingSubjects, klingSubjectsRef.current),
        };

        // Words typed on the page stay over the saved draft's, which can still be on their way.
        const pageWordsStay = !savedWordsAreBackRef.current
            && (promptHoldsTyping(promptRef.current, prefillPrompt ?? '') || multiPrompts.some((shot) => shot.prompt.trim()));
        const savedReferences = new Set<unknown>([...savedElements, ...savedReferenceVideos, ...savedReferenceAudios]);
        if (savedReferences.size > 0) {
            const picked = referenceVideosRef.current;
            const named = nameReferencesTogether<VideoElementDraft, UnnamedMediaReference, UnnamedMediaReference>({
                pictures: savedBesidePicks(savedElements, elementsRef.current, videoElementSupport.maxElements),
                clips: savedBesidePicks<UnnamedMediaReference>(savedReferenceVideos, picked, referenceVideoLimit),
                tracks: savedBesidePicks<UnnamedMediaReference>(savedReferenceAudios, referenceAudiosRef.current, referenceAudioLimit),
            }, (reference) => savedReferences.has(reference) !== pageWordsStay);
            commitReferences({ ...named, clips: withLayoutFirst(named.clips, savedReferenceVideos, picked) });
            // A saved one that gave its handle up to a pick of another kind is written so: read back under
            // the old one, it would share it with that pick on the next visit.
            type Named = { id: string; handle?: string | null };
            const gaveWay = (back: readonly Named[], page: readonly Named[]) => back.some(({ id, handle }) => (
                Boolean(handle) && page.find((reference) => reference.id === id)?.handle !== handle
            ));
            behind.elements ||= gaveWay(savedElements, named.pictures);
            behind.referenceVideos ||= gaveWay(savedReferenceVideos, named.clips);
            behind.referenceAudios ||= gaveWay(savedReferenceAudios, named.tracks);
        }
        if (savedKlingVideoElements.length > 0) {
            commitKlingVideoElements(namedSavedBesidePicks(savedKlingVideoElements, klingVideoElementsRef.current, {
                limit: KLING_VIDEO_ELEMENT_LIMIT, pageWordsStay, assign: hydrateKlingVideoElements,
            }));
        }
        if (savedKlingSubjects.length > 0) {
            showKlingSubjects(namedSavedBesidePicks<KlingSubjectDraft>(savedKlingSubjects, klingSubjectsRef.current, {
                limit: affordances.subjects.maxNamed, pageWordsStay, assign: assignSubjectHandles,
            }));
        }

        Promise.all([
            behind.elements && persistVideoElements(elementsRef.current),
            behind.referenceVideos && persistReferenceVideos(referenceVideosRef.current),
            behind.referenceAudios && persistReferenceAudios(referenceAudiosRef.current),
            (behind.elements || behind.referenceVideos || behind.referenceAudios) && persistSeedanceAssets(),
            behind.klingVideoElements && persistKlingVideoElements(klingVideoElementsRef.current),
            behind.klingSubjects && persistKlingSubjects(klingSubjectsRef.current),
        ]).catch((err) => console.error('Error saving video media:', err));
    });

    // Answers once the saved text draft is on the page, its model with it, or was given up on.
    const [draftOnPage] = useState(() => {
        let answer: () => void = () => undefined;
        return { promise: new Promise<void>((resolve) => { answer = resolve; }), answer: () => answer() };
    });
    useEffect(() => {
        if (draftReady) draftOnPage.answer();
    }, [draftReady, draftOnPage]);
    // The read of the saved files under way, by number. A session that lapses ends it, and its return
    // begins another; a page that is only left does not, so that what was picked meanwhile is still
    // saved beside the saved ones.
    const savedMediaReadRef = useRef(0);
    useEffect(() => {
        const read = savedMediaReadRef.current + 1;
        savedMediaReadRef.current = read;
        if (remixId || !draftOwner) {
            return;
        }

        let isMounted = true;
        let leave: () => void = () => undefined;
        const left = new Promise<void>((resolve) => { leave = resolve; });
        const key = (name: string) => scopedPersistedMediaKey(name, draftOwner);

        /** Puts the saved files on the page, and answers whether the lists on it are now the ones to keep. */
        const loadPersistedMedia = async (): Promise<boolean> => {
            try {
	                const [
	                    savedStartImage,
	                    savedEndImage,
	                    savedElements,
	                    savedReferenceVideos,
	                    savedReferenceAudios,
	                    savedKlingVideoElements,
	                    savedKlingSubjects,
	                    savedSeedanceAssets,
	                ] = await Promise.all([
	                    getPersistedFile(key(PERSISTED_MEDIA_KEYS.createVideoStartImage)),
	                    getPersistedFile(key(PERSISTED_MEDIA_KEYS.createVideoEndImage)),
	                    getPersistedImageElementRecords(key(PERSISTED_MEDIA_KEYS.createVideoElements)),
	                    getPersistedMediaRecords(key(PERSISTED_MEDIA_KEYS.createVideoReferenceVideos)),
	                    getPersistedMediaRecords(key(PERSISTED_MEDIA_KEYS.createVideoReferenceAudios)),
	                    getPersistedMediaRecords(key(PERSISTED_MEDIA_KEYS.createVideoKlingVideoElements)),
	                    getPersistedSubjectRecords(key(PERSISTED_MEDIA_KEYS.createVideoKlingSubjects)),
	                    getPersistedValue<SeedanceAssetCollections>(key(PERSISTED_MEDIA_KEYS.createVideoSeedanceAssets)),
	                ]);

                // References picked meanwhile wait for the draft's text, which the store gives after these: it
                // can bring another model, and how many of them fit is that model's to say.
                const picked = [elementsRef, referenceVideosRef, referenceAudiosRef, klingVideoElementsRef, klingSubjectsRef]
                    .some((list) => list.current.length > 0);
                if (picked && !keepsVisitorForm) await Promise.race([draftOnPage.promise, left]);
                if (savedMediaReadRef.current !== read) return false;
                if (keepsVisitorForm) {
                    // A form the sign-up's hand-over kept stays as it is, with nothing older of the
                    // account's over it.
                    if (isMounted) setMediaRestoredFor({ owner: draftOwner, complete: true });
                    return true;
                }

                // A frame the creator set while these were read holds its slot, as it does over a remix's.
                // A browser slow to open the store hands back even that same picture, saved by then: drawn
                // again under a new address, it took down the question asked about it.
                if (isMounted && savedStartImage && !framesSetHereRef.current.start) {
                    setStartImageFile(savedStartImage);
                    setStartImageUrl(URL.createObjectURL(savedStartImage));
                }

                if (isMounted && savedEndImage && !framesSetHereRef.current.end) {
                    setEndImageFile(savedEndImage);
                    setEndImageUrl(URL.createObjectURL(savedEndImage));
                }

                bringSavedReferencesBack({
                    elements: savedElements,
                    referenceVideos: savedReferenceVideos,
                    referenceAudios: savedReferenceAudios,
                    klingVideoElements: savedKlingVideoElements,
                    klingSubjects: savedKlingSubjects,
                    seedanceAssets: savedSeedanceAssets,
                }, (file) => (isMounted ? URL.createObjectURL(file) : ''));

                if (isMounted) {
                    setMediaRestoredFor({ owner: draftOwner, complete: true });
                    // A clip saved without its length is read now, behind the restored draft.
                    void measureUnreadLengths().catch((err) => console.error('Error measuring restored video media:', err));
                }
                return true;
            } catch (err) {
                console.error('Error loading persisted video media:', err);
                // A store that cannot say what it holds keeps the saved draft's model.
                if (isMounted) setMediaRestoredFor({ owner: draftOwner, complete: false });
                return savedMediaReadRef.current === read;
            }
        };

        // The first pick waits for these files when the saved draft holds no words: a store that
        // never answers must not hold it, and past this the draft keeps its model.
        const giveUp = window.setTimeout(() => {
            if (isMounted) setMediaRestoredFor((current) => (current?.owner === draftOwner ? current : { owner: draftOwner, complete: false }));
        }, 3000);
        savedListWrites.holdFor(loadPersistedMedia().finally(() => window.clearTimeout(giveUp)));

        return () => {
            isMounted = false;
            leave();
            window.clearTimeout(giveUp);
        };
    // Restored once per account; measureUnreadLengths reads the lists as they are when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [remixId, draftOwner]);

    // The saved text draft, read back before the catalog checks the settings against a
    // model. A link's own prompt, model, ratio or length wins over it; what the link
    // leaves alone comes back. A remix restores its source instead.
    useEffect(() => {
        if (remixId || !draftOwner) return;
        let cancelled = false;
        // Words typed on the page win over the saved prompt, typed before the page's script ran
        // included, except over the one carried from sign-up (`creator-draft-prompt.ts`).
        const openingPrompt = prefillPrompt ?? '';
        // The catalog waits for the draft, so a store that never answers must not hold
        // it: past this the page goes on without the draft, and a late one is ignored.
        let settled = false;
        const giveUp = window.setTimeout(() => {
            settled = true;
            if (!cancelled) setDraftRestoredFor(draftOwner);
        }, 3000);
        void loadCreatorDraft<unknown>('video', draftOwner)
            .then((stored) => {
                if (cancelled) return;
                const carried = carriedDraft && !carriedPromptTakenRef.current;
                if (carried) carriedPromptTakenRef.current = true;
                // A form the sign-up's hand-over kept stays as it is, with no older draft of the account's over it.
                if (settled || !stored || keepsVisitorForm) return;
                const draft = readVideoCreatorDraft(stored);
                const holdsWords = Boolean(draft.prompt?.trim()) || Boolean(draft.shots?.some((shot) => shot.prompt.trim()));
                emptySavedDraftRef.current = draft.modelId && !prefillModel && !holdsWords ? draft : null;
                const keepsTypedPrompt = !prefillPrompt && keepsPromptOverSavedDraft({
                    boxPrompt: promptRef.current,
                    openingPrompt,
                    savedPrompt: draft.prompt,
                    savedShotPrompts: draft.isMultiShot ? draft.shots?.map((shot) => shot.prompt) : undefined,
                    carried,
                });
                if (draft.prompt !== undefined && !prefillPrompt && !keepsTypedPrompt) setPrompt(draft.prompt);
                savedWordsAreBackRef.current = holdsWords && !prefillPrompt && !keepsTypedPrompt;
                if (draft.modelId) {
                    restoredDraftSettingsRef.current = true;
                    setModelSettled(true);
                }
                if (draft.modelId && !prefillModel) {
                    restoredDraftModelRef.current = true;
                    setSelectedModel(draft.modelId as VideoModelId);
                }
                // A draft saved before any model was settled holds what the page drew then beside what the
                // creator changed: only the changes come back, and the rest is this visit's to draw. One saved
                // before the page drew the server's opening (2026-10-29) drew the stand-in.
                const drawnThen: Partial<DrawnVideoSettings> | null = draft.modelId ? null : { ...STAND_IN_FORM, ...draft.drawn };
                // The page itself empties a choice its model does not offer, so an empty one was never the creator's either.
                const changed = <T,>(value: T | undefined, drawnValue: T | undefined): value is T => (
                    value !== undefined && (drawnThen === null || (value !== drawnValue && value !== ''))
                );
                if (changed(draft.mode, drawnThen?.mode)) setMode(draft.mode);
                if (draft.aspectRatio && !prefillAspectRatio && changed(draft.aspectRatio, drawnThen?.aspectRatio)) setAspectRatio(draft.aspectRatio);
                if (changed(draft.sound, drawnThen?.sound)) setSound(draft.sound);
                if (changed(draft.resolution, drawnThen?.resolution)) setResolution(draft.resolution);
                if (changed(draft.fixedLens, drawnThen?.fixedLens)) setFixedLens(draft.fixedLens);
                // A kept prompt stays in sight: a saved multi-shot form would hide its box. Its shots still come back.
                if (!keepsTypedPrompt && changed(draft.isMultiShot, drawnThen?.isMultiShot)) setIsMultiShot(draft.isMultiShot);
                if (draft.shots) setMultiPrompts(draft.shots);
                if (changed(draft.duration, drawnThen?.duration) && !prefillDuration) setSingleDuration(draft.duration);
                if (draft.additionalSettings) pendingAdditionalSettingsRef.current = draft.additionalSettings;
                if (draft.inputSide) setPickedInputSide(draft.inputSide);
            })
            .catch((draftError) => {
                console.error('Error loading the saved video draft:', draftError);
            })
            .finally(() => {
                window.clearTimeout(giveUp);
                settled = true;
                if (!cancelled) setDraftRestoredFor(draftOwner);
            });
        return () => {
            cancelled = true;
            window.clearTimeout(giveUp);
        };
    }, [remixId, draftOwner, carriedDraft, keepsVisitorForm, prefillPrompt, prefillModel, prefillAspectRatio, prefillDuration]);

    // A model's extra settings can be set only once its descriptor is here.
    useEffect(() => {
        const pending = pendingAdditionalSettingsRef.current;
        if (!pending) return;
        if (selectedModel !== pending.modelId) {
            pendingAdditionalSettingsRef.current = null;
            return;
        }
        if (catalogDescriptor?.id !== pending.modelId) return;
        pendingAdditionalSettingsRef.current = null;
        for (const [key, value] of Object.entries(pending.values)) {
            additionalSettings.onChange(key, value);
        }
    }, [additionalSettings, catalogDescriptor, selectedModel]);

    const textDraft = useMemo<VideoCreatorDraft>(() => ({
        prompt,
        // The stand-in model is never saved: the next visit takes the catalog's default instead.
        modelId: modelSettled ? selectedModel : '',
        mode,
        aspectRatio,
        sound,
        resolution,
        fixedLens,
        isMultiShot,
        shots: multiPrompts,
        duration: singleDuration,
        additionalSettings: { modelId: selectedModel, values: additionalSettings.settings },
        inputSide: pickedInputSide,
        // Until a model is settled, what the page drew, so the next visit tells it from the creator's own.
        drawn: modelSettled ? undefined : savedVideoFormValues(drawnForm),
    }), [prompt, modelSettled, selectedModel, mode, aspectRatio, sound, resolution, fixedLens, isMultiShot, multiPrompts, singleDuration, additionalSettings.settings, drawnForm, pickedInputSide]);

    const flushTextDraft = useCallback(async () => {
        const unsaved = unsavedDraftRef.current;
        unsavedDraftRef.current = null;
        if (!unsaved) return;
        try {
            await saveCreatorDraft('video', unsaved.owner, {
                ...unsaved.draft,
                // Settings still waiting for their model's descriptor are the ones to keep.
                additionalSettings: pendingAdditionalSettingsRef.current ?? unsaved.draft.additionalSettings,
            });
        } catch (draftError) {
            // The form is unchanged; only its copy for the next visit is behind.
            console.error('Error saving the video draft:', draftError);
        }
    }, []);

    useEffect(() => {
        if (remixId || !draftOwner || draftRestoredFor !== draftOwner) {
            // Not yet read back: nothing is written over the owner's draft.
            unsavedDraftRef.current = null;
            return;
        }
        unsavedDraftRef.current = { owner: draftOwner, draft: textDraft };
        const timer = window.setTimeout(() => {
            void flushTextDraft();
        }, 500);
        return () => window.clearTimeout(timer);
    }, [draftRestoredFor, flushTextDraft, remixId, textDraft, draftOwner]);

    // An edit made in the last half second is not lost when the page goes. A form another owner's
    // has replaced keeps it unsaved: its owner may have just signed out.
    useEffect(() => () => {
        if (!form.replaced.aborted) void flushTextDraft();
    }, [flushTextDraft, form.replaced]);

    /** Saves the form now, for a reload or a sign-in round trip about to leave the page. */
    const saveTextDraftNow = async () => {
        if (!remixId && draftOwner && draftRestoredFor === draftOwner) {
            unsavedDraftRef.current = { owner: draftOwner, draft: textDraft };
        }
        await flushTextDraft();
    };
    /**
     * Sends a visitor to the sign-in page for what they pressed (owner, 2026-11-09: the page, not a
     * sheet), with the form saved for the way back and the draft marked for the account.
     */
    const openSignUp = async () => {
        if (leavingForSignInRef.current) return;
        leavingForSignInRef.current = true;
        await saveTextDraftNow();
        router.push(creatorSignInPath('video', draftOwner === VISITOR_DRAFT_OWNER));
    };
    /** Onto the current build, with the draft saved first: it comes back after the reload. */
    const reloadPage = async () => {
        await saveTextDraftNow();
        reloadForNewerBuild();
    };

    const addShot = () => {
        if (!canAddShot) return;
        // A new shot takes what is left of the run's length, up to the usual 5 s.
        const remaining = multiShotMaxTotalSeconds === null ? 5 : multiShotMaxTotalSeconds - totalDuration;
        setMultiPrompts([...multiPrompts, { id: Math.random().toString(), prompt: '', duration: Math.max(1, Math.min(5, remaining)) }]);
        setMultiPromptQualityWarnings({});
    };

    const removeShot = (id: string) => {
        if (multiPrompts.length > 1) {
            setMultiPrompts(multiPrompts.filter((shot) => shot.id !== id));
            if (focusedShotId === id) {
                setFocusedShotId(null);
            }
            if (activeShotMentionQuery?.shotId === id) {
                setActiveShotMentionQuery(null);
            }
            setMultiPromptQualityWarnings((current) => {
                const next = { ...current };
                delete next[id];
                return next;
            });
        }
    };

    const updateShot = (id: string, field: 'prompt' | 'duration', value: string | number) => {
        setMultiPrompts(multiPrompts.map((shot) => shot.id === id ? { ...shot, [field]: value } : shot));
        setMultiPromptQualityWarnings((current) => {
            const next = { ...current };
            delete next[id];
            return next;
        });
    };

    const handleShotPromptChange = (id: string, value: string, caretIndex?: number) => {
        updateShot(id, 'prompt', value);
        updateShotMentionState(id, value, caretIndex);
    };

    const syncShotPromptCaretState = (shot: MultiShot) => {
        setFocusedShotId(shot.id);
        updateShotMentionState(shot.id, shot.prompt);
    };

    const persistFrame = async (file: File, frame: VideoFrame) => {
        const { refusal } = screenPickedFiles([file], 'image');
        setPickNotice(refusal);
        if (refusal) return;

        setFrame(frame, { file, url: URL.createObjectURL(file), descriptor: null, staged: null });
        const key = savedFrameKey(frame);
        if (key) {
            await setPersistedFile(key, file);
        }
    };

    /** A picture from the creator's own file, as an add and a Replace make it. */
    const uploadedPictureSeed = (file: File, displayName: string) => ({
        displayName,
        file,
        previewUrl: URL.createObjectURL(file),
        source: 'upload' as const,
    });

    const processElementFiles = async (files: FileList | File[]) => {
        const { accepted: validFiles, refusal } = screenPickedFiles(Array.from(files), 'image');
        const currentElements = elementsRef.current;
        const availableSlots = Math.max(0, videoElementSupport.maxElements - currentElements.length);
        const filesToAdd = validFiles.slice(0, availableSlots);
        setPickNotice([
            refusal,
            droppedPicksNotice(filesToAdd.length, validFiles.length, videoElementSupport.maxElements, 'image reference'),
        ].filter(Boolean).join(' ') || null);
        if (filesToAdd.length === 0) return;

        const newElements = filesToAdd.map((file, index) => (
            uploadedPictureSeed(file, `Element ${currentElements.length + index + 1}`)
        ));

        const nextElements = hydrateVideoElements([...currentElements, ...newElements], mediaReferenceHandles());
        commitElements(nextElements);
        await persistVideoElements(nextElements);
        await persistSeedanceAssets();
    };

    const handleImageDrop = async (event: React.DragEvent, type: 'start' | 'end') => {
        event.preventDefault();
        if (type === 'start') {
            setIsDraggingStart(false);
        } else {
            setIsDraggingEnd(false);
        }

        const file = event.dataTransfer.files?.[0];
        if (file) {
            await persistFrame(file, type);
        }
    };

    const handleKlingVideoElementDrop = async (event: React.DragEvent) => {
        event.preventDefault();
        setIsDraggingKlingVideos(false);
        if (event.dataTransfer.files?.length) {
            await processKlingVideoElementFiles(event.dataTransfer.files);
        }
    };

    const handleImageUpload = async (event: React.ChangeEvent<HTMLInputElement>, type: 'start' | 'end') => {
        const file = event.target.files?.[0];
        if (file) {
            await persistFrame(file, type);
            event.target.value = '';
        }
    };

    /**
     * A clip or track from the creator's own file, as an add and a Replace make it. Kie caps
     * the combined length of reference clips and audio, and some models price by it, so the
     * quote is told each one's length (a media element reads a track's as it reads a clip's).
     * A track draws no preview of its own: its row plays the file.
     */
    const uploadedMediaSeed = (kind: 'video' | 'audio', file: File, displayName: string, durationSeconds: number | null) => ({
        displayName,
        file,
        previewUrl: kind === 'video' ? URL.createObjectURL(file) : '',
        source: 'upload' as const,
        durationSeconds,
    });
    /**
     * Picked files' seeds once each length is read, or none when another owner's form took this
     * one's place meanwhile: the files go with the form they were picked on, unsaved. A page that is
     * only left keeps them, saved for its owner's next visit.
     */
    const readPickSeeds = async <Seed extends { previewUrl: string }>(read: Promise<Seed[]>): Promise<Seed[] | null> => {
        const seeds = await read;
        if (!form.replaced.aborted) return seeds;
        seeds.forEach((seed) => revokeObjectUrl(seed.previewUrl));
        return null;
    };

    /** Puts the run's clips or tracks on the form and saves them, with the Seedance assets of both kinds. */
    const saveMediaReferences = async (kind: 'video' | 'audio', nextReferences: UnnamedMediaReference[]) => {
        if (kind === 'video') {
            await persistReferenceVideos(commitReferenceVideos(nextReferences));
            await persistSeedanceAssets();
        } else {
            await persistReferenceAudios(commitReferenceAudios(nextReferences));
            await persistSeedanceAssets();
        }
    };
    /**
     * Clips or tracks added after those the run holds. Where the saved ones came back while a length was
     * read, and the model does not take them all, the ones added stand before the last of those.
     */
    const appendMediaReferences = (kind: 'video' | 'audio', seeds: SeedanceMediaReferenceSeed[]) => saveMediaReferences(kind, kind === 'video'
        ? clipsBeside(referenceVideosRef.current, hydrateSeedanceMediaReferences('Video', seeds), referenceVideoLimitRef.current)
        : savedBesidePicks<UnnamedMediaReference>(referenceAudiosRef.current, hydrateSeedanceMediaReferences('Audio', seeds), referenceAudioLimit));

    /**
     * The run's length set from the layout clip's, once, with the line that says what was set. A
     * clip whose length could not be read leaves the length as it is, and the line says so.
     */
    const followLayoutClipLength = (clip: Pick<SeedanceMediaReferenceDraft, 'id' | 'durationSeconds'>) => {
        const outcome = layoutLengthOutcome({ clipSeconds: clip.durationSeconds, lengths: lengthOptions, modelName: videoModel.displayName });
        if (outcome.duration !== null) {
            // The creator's own choice, as a length picked by hand: a remix still loading leaves it.
            remixRead.noteEdit('duration');
            setSingleDuration(outcome.duration);
        }
        setLayoutLength({ clipId: clip.id, duration: outcome.duration ?? currentDuration, note: outcome.note });
    };
    /**
     * A reference video marked as the run's layout: it goes first, where the model's prompt
     * reads it, any other mark comes off, the model's lines go on top of the prompt and the run
     * takes the clip's length.
     */
    const markLayoutClip = async (clipId: string) => {
        const clip = referenceVideosRef.current.find((reference) => reference.id === clipId);
        if (!clip || !layoutGrammar) return;
        setPrompt((current) => layoutPromptOnModel(current, { hasLayoutClip: true, modelId: selectedModel, carriesClips: true }));
        followLayoutClipLength(clip);
        await saveMediaReferences('video', withLayoutClip(referenceVideosRef.current, clipId));
    };
    /** The mark taken off: the clip stays where it is, and the lines the app wrote go (`commitReferenceVideos`). */
    const unmarkLayoutClip = () => saveMediaReferences('video', withoutLayoutClip(referenceVideosRef.current));

    // Layout Studio's hand-off (`layout-handoff-client.ts`): the clip an export of the studio's
    // names, taken as a reference video as one picked from the creator's own files is, first
    // among them, once the saved draft and its files are back so it lands beside them. It is read
    // once: the address then loses the hand-off, so a reload does not read it again.
    // A link that names half a hand-off, or a remix beside one, is turned down with its reason said
    // (`layoutHandOffOpening`), and loses the hand-off as one that was read does.
    const layoutHandOffOnOpen = layoutHandOffOpening({ layoutExportId: prefill.layoutExportId, layoutId: prefill.layoutId, remixId: prefill.remixId });
    const layoutHandOffExportId = layoutHandOffOnOpen.kind === 'take' ? layoutHandOffOnOpen.exportId : null;
    const layoutHandOffLayoutId = layoutHandOffOnOpen.kind === 'take' ? layoutHandOffOnOpen.layoutId : null;
    const layoutHandOffRefusal = layoutHandOffOnOpen.kind === 'refused' ? layoutHandOffOnOpen.why : null;
    const sayLayoutHandOffRefusedEvent = useEffectEvent((why: 'incomplete' | 'withRemix') => {
        setPickNotice(LAYOUT_HAND_OFF_WORDS[why]);
        window.history.replaceState(window.history.state, '', addressWithoutLayoutHandOff(`${window.location.pathname}${window.location.search}`));
    });
    useEffect(() => {
        // Only while the address still names it: Back to this page draws it again with what it
        // was opened with, after the address lost the hand-off (`addressNamesLayoutHandOff`).
        if (layoutHandOffRefusal && addressNamesLayoutHandOff(window.location.search)) sayLayoutHandOffRefusedEvent(layoutHandOffRefusal);
    }, [layoutHandOffRefusal]);
    const layoutHandOffStartedRef = useRef(false);
    /** The tab's session storage, or null where the tab may not use it. */
    const tabStorage = (): Storage | null => {
        try {
            return window.sessionStorage;
        } catch {
            return null;
        }
    };
    const [layoutHandOffClipId, setLayoutHandOffClipId] = useState<string | null>(null);
    const savedFilesAreBack = mediaRestoredFor !== null && mediaRestoredFor.owner === draftOwner;
    const takeLayoutHandOff = async (exportId: string, layoutId: string) => {
        setPickNotice(LAYOUT_HAND_OFF_WORDS.loading);
        const answer = await readLayoutHandOff({ exportId, layoutId, session });
        if (!answer.ok) {
            setPickNotice(LAYOUT_HAND_OFF_WORDS[answer.reason]);
            return;
        }
        const [clip] = hydrateSeedanceMediaReferences('Video', [
            uploadedMediaSeed('video', answer.file, LAYOUT_HAND_OFF_WORDS.clipName, answer.export.durationS),
        ]);
        // An earlier layout clip gives way to this one. The creator's other clips stay, as many as
        // the model takes beside it.
        const others = referenceVideosRef.current.filter((reference) => reference.role !== 'layout');
        const limit = referenceVideoLimitRef.current;
        await saveMediaReferences('video', limit > 0 ? [clip, ...others].slice(0, limit) : [clip, ...others]);
        setPickNotice(null);
        setLayoutHandOffClipId(clip.id);
        // Kept by the tab until the clip is marked: Back to this page draws it afresh.
        keepLayoutHandOffWaiting(tabStorage(), exportId, clip.id);
        window.history.replaceState(window.history.state, '', addressWithoutLayoutHandOff(`${window.location.pathname}${window.location.search}`));
    };
    const takeLayoutHandOffEvent = useEffectEvent(takeLayoutHandOff);
    useEffect(() => {
        if (!layoutHandOffExportId || !layoutHandOffLayoutId || layoutHandOffStartedRef.current) return;
        if (!draftReady || !savedFilesAreBack) return;
        layoutHandOffStartedRef.current = true;
        // Taken once: the address lost the hand-off when the clip was read, and Back to this page
        // draws it again with what it was first opened with. The clip is the saved draft's by then,
        // and where it was still waiting to be marked as the layout, it goes on waiting.
        if (!addressNamesLayoutHandOff(window.location.search)) {
            const waiting = readLayoutHandOffWaiting(tabStorage(), layoutHandOffExportId);
            // Only while no clip is the layout: one that got the mark since (a later hand-off, or
            // by hand) keeps it, and this clip is an ordinary one.
            const still = layoutHandOffStillWaiting(waiting, referenceVideosRef.current);
            if (still) setLayoutHandOffClipId(still);
            else if (waiting) forgetLayoutHandOffWaiting(tabStorage(), layoutHandOffExportId);
            return;
        }
        void takeLayoutHandOffEvent(layoutHandOffExportId, layoutHandOffLayoutId);
    }, [layoutHandOffExportId, layoutHandOffLayoutId, draftReady, savedFilesAreBack]);
    // The mark goes on once the page has drawn the clip on a model that takes one: the model's
    // lines are written for the model the page is on then. Where it cannot go on the clip waits,
    // and the page says what it is waiting for (`layoutHandOffStanding`): a model with no clip
    // slot, or a run with a slot and no way to call a clip in it the layout.
    const layoutHandOffClipHeld = layoutHandOffClipId !== null && referenceVideos.some((reference) => reference.id === layoutHandOffClipId);
    // What the page last said the clip was waiting for, so that line goes when the mark does.
    const layoutWaitNoticeRef = useRef<string | null>(null);
    const markHandedOffClipEvent = useEffectEvent((clipId: string) => {
        setLayoutHandOffClipId(null);
        if (layoutHandOffExportId) forgetLayoutHandOffWaiting(tabStorage(), layoutHandOffExportId);
        const said = layoutWaitNoticeRef.current;
        layoutWaitNoticeRef.current = null;
        if (said) setPickNotice((current) => (current === said ? null : current));
        void markLayoutClip(clipId);
    });
    const sayLayoutWaitsEvent = useEffectEvent((why: 'noSlot' | 'notMarked') => {
        const line = LAYOUT_HAND_OFF_WORDS[why](videoModel.displayName);
        layoutWaitNoticeRef.current = line;
        setPickNotice(line);
    });
    const layoutHandOffStands = layoutHandOffStanding({
        held: layoutHandOffClipHeld,
        modelRead: modelCatalog.detailsReady,
        canMark: layoutGrammar !== null,
        clipSlots: referenceVideoLimit,
    });
    useEffect(() => {
        if (!layoutHandOffClipId || layoutHandOffStands === 'waiting') return;
        if (layoutHandOffStands === 'mark') markHandedOffClipEvent(layoutHandOffClipId);
        else sayLayoutWaitsEvent(layoutHandOffStands);
        // The model's name is among what the effect follows: the line names the model the page is on.
    }, [layoutHandOffClipId, layoutHandOffStands, selectedModel]);

    /**
     * The clip a remix opens on, as one of its reference clips (owner, 2026-11-02, as the image
     * and motion creators offer their originals): kept by its link, as the remix's own clips are,
     * with the length its post measured, or else measured as an upload is, since the quote is
     * told each clip's length.
     */
    // A press of "Use as reference" under way: it waits on a fresh link to the original past its hour.
    const [isAddingOriginal, setIsAddingOriginal] = useState(false);
    const addOriginalResultAsReferenceVideo = async () => {
        const original = remixVideoUrl;
        const unwanted = () => referenceVideosRef.current.some((reference) => isRemixResultReference(reference, remixId))
            || referenceVideosRef.current.length >= referenceVideoLimitRef.current;
        if (!original || !remixId || unwanted()) return;
        // The link the remix was read with lasts an hour: past it the clip's length could not be read,
        // and the clip came in with none. One about to lapse is renewed first.
        let url = original;
        if (isSignedMediaUrlExpiring(original)) {
            setIsAddingOriginal(true);
            try {
                url = await renewRemixLink(original);
            } finally {
                setIsAddingOriginal(false);
            }
        }
        const seeds = await readPickSeeds((async () => keptReferenceSeeds([{
            kind: 'video',
            url,
            label: getRemixResultReferenceLabel(remixTitle ?? ''),
            storagePath: null,
            sourceGenerationId: remixId,
            durationSeconds: remixResult?.durationSeconds ?? await readVideoDurationSeconds(url) ?? undefined,
        }]))());
        // A second press made while the clip's length was read (the first has added it by now), or
        // a model chosen meanwhile that takes no more clips.
        if (!seeds || unwanted()) return;
        await appendMediaReferences('video', seeds);
    };

    const processReferenceVideoFiles = async (files: FileList | File[]) => {
        const { accepted: validFiles, refusal } = screenPickedFiles(Array.from(files), 'video');
        const availableSlots = Math.max(0, referenceVideoLimit - referenceVideosRef.current.length);
        const filesToAdd = validFiles.slice(0, availableSlots);
        setPickNotice([
            refusal,
            droppedPicksNotice(filesToAdd.length, validFiles.length, referenceVideoLimit, 'reference clip'),
        ].filter(Boolean).join(' ') || null);
        if (filesToAdd.length === 0) return;

        const seeds = await readPickSeeds(Promise.all(filesToAdd.map(async (file, index) => uploadedMediaSeed(
            'video',
            file,
            `Video reference ${referenceVideosRef.current.length + index + 1}`,
            await readVideoDurationSeconds(file),
        ))));
        if (!seeds) return;
        await appendMediaReferences('video', seeds);
    };

    const processKlingVideoElementFiles = async (files: FileList | File[]) => {
        const selectedFiles = Array.from(files);
        const validFiles = selectedFiles.filter(isKlingVideoElementFile);
        const refusedNames = selectedFiles.filter((file) => !isKlingVideoElementFile(file)).map((file) => file.name || 'This file');
        const availableSlots = Math.max(0, KLING_VIDEO_ELEMENT_LIMIT - klingVideoElementsRef.current.length);
        const filesToAdd = validFiles.slice(0, availableSlots);
        // Its own line: an error set here used to clear a run's error or background state.
        setPickNotice([
            refusedKlingClipsNotice(refusedNames),
            droppedPicksNotice(filesToAdd.length, validFiles.length, KLING_VIDEO_ELEMENT_LIMIT, 'video element'),
        ].filter(Boolean).join(' ') || null);
        if (filesToAdd.length === 0) return;

        const seeds = await readPickSeeds(Promise.all(filesToAdd.map(async (file, index) => ({
            displayName: `Video element ${klingVideoElementsRef.current.length + index + 1}`,
            file,
            previewUrl: URL.createObjectURL(file),
            source: 'upload' as const,
            durationSeconds: await readVideoDurationSeconds(file),
        }))));
        if (!seeds) return;

        // Before the last of the saved ones, as a clip or track is, where those came back meanwhile.
        const nextElements = hydrateKlingVideoElements(
            savedBesidePicks<KlingVideoElementSeed>(klingVideoElementsRef.current, seeds, KLING_VIDEO_ELEMENT_LIMIT),
        );
        commitKlingVideoElements(nextElements);
        await persistKlingVideoElements(nextElements);
    };

    const processReferenceAudioFiles = async (files: FileList | File[]) => {
        const { accepted: validFiles, refusal } = screenPickedFiles(Array.from(files), 'audio');
        const availableSlots = Math.max(0, referenceAudioLimit - referenceAudiosRef.current.length);
        const filesToAdd = validFiles.slice(0, availableSlots);
        setPickNotice([
            refusal,
            droppedPicksNotice(filesToAdd.length, validFiles.length, referenceAudioLimit, 'reference track'),
        ].filter(Boolean).join(' ') || null);
        if (filesToAdd.length === 0) return;

        const seeds = await readPickSeeds(Promise.all(filesToAdd.map(async (file, index) => uploadedMediaSeed(
            'audio',
            file,
            `Audio reference ${referenceAudiosRef.current.length + index + 1}`,
            await readVideoDurationSeconds(file),
        ))));
        if (!seeds) return;
        await appendMediaReferences('audio', seeds);
    };

    const handleKlingVideoElementUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
        if (event.target.files?.length) {
            await processKlingVideoElementFiles(event.target.files);
            event.target.value = '';
        }
    };

    /** Where a frame's file is saved for the creator, or null where nothing is saved (a remix). */
    const savedFrameKey = (frame: VideoFrame) => mediaKey(
        frame === 'start' ? PERSISTED_MEDIA_KEYS.createVideoStartImage : PERSISTED_MEDIA_KEYS.createVideoEndImage,
    );

    /** Sets a frame, or takes it off with null. Its old preview goes with it, unless it is the new one. */
    const setFrame = (frame: VideoFrame, next: {
        file: File | null;
        url: string;
        descriptor: RemixMediaAssetDescriptor | null;
        staged: { file: File; staged: StagedUpload } | null;
    } | null) => {
        framesSetHereRef.current[frame] = true;
        const previous = frame === 'start' ? startImageUrl : endImageUrl;
        if (previous !== next?.url) revokeObjectUrl(previous);
        if (frame === 'start') {
            setStartImageFile(next?.file ?? null);
            setStartImageUrl(next?.url ?? null);
            setStartFrameDescriptor(next?.descriptor ?? null);
            setStartFrameStaged(next?.staged ?? null);
        } else {
            setEndImageFile(next?.file ?? null);
            setEndImageUrl(next?.url ?? null);
            setEndFrameDescriptor(next?.descriptor ?? null);
            setEndFrameStaged(next?.staged ?? null);
        }
        // A remix's empty box for the frame, filled by a file or a picture moved in, is filled.
        if (next) {
            const role: RemixInputSlotRole = frame === 'start' ? 'start_frame' : 'end_frame';
            setRemixSlots((slots) => slots.filter((slot) => slot.role !== role));
        }
    };

    const clearImage = async (frame: VideoFrame) => {
        setFrame(frame, null);
        const key = savedFrameKey(frame);
        if (key) {
            await removePersistedMedia(key);
        }
    };

    const handleRemoveElement = async (elementId: string) => {
        const currentElements = elementsRef.current;
        const removedElement = currentElements.find((element) => element.id === elementId);
        if (removedElement) {
            revokeObjectUrl(removedElement.previewUrl);
        }

        const nextElements = hydrateVideoElements(
            currentElements.filter((element) => element.id !== elementId)
        );

        elementNames.dropDraft(elementId);
        commitElements(nextElements);
        await persistVideoElements(nextElements);
        await persistSeedanceAssets();
    };

    const handleRemoveReferenceVideo = async (referenceId: string) => {
        const currentReferences = referenceVideosRef.current;
        const removedReference = currentReferences.find((reference) => reference.id === referenceId);
        if (removedReference) {
            revokeObjectUrl(removedReference.previewUrl);
        }

        mediaReferenceNames.dropDraft(referenceId);
        await saveMediaReferences('video', currentReferences.filter((reference) => reference.id !== referenceId));
    };

    const handleRemoveKlingVideoElement = async (elementId: string) => {
        const currentElements = klingVideoElementsRef.current;
        const removedElement = currentElements.find((element) => element.id === elementId);
        if (removedElement) {
            revokeObjectUrl(removedElement.previewUrl);
        }

        const nextElements = hydrateKlingVideoElements(
            currentElements.filter((element) => element.id !== elementId)
        );
        klingVideoNames.dropDraft(elementId);
        commitKlingVideoElements(nextElements);
        await persistKlingVideoElements(nextElements);
    };

    const handleRemoveReferenceAudio = async (referenceId: string) => {
        mediaReferenceNames.dropDraft(referenceId);
        await saveMediaReferences('audio', referenceAudiosRef.current.filter((reference) => reference.id !== referenceId));
    };

    // Remove, as the app's: asked first, since a file the creator picked cannot be brought back,
    // and a reference's handle leaves the prompt and the shots with it, so no mention is left
    // naming nothing. A question is moot once the references change while it is up.
    const referenceCount = elements.length + klingVideoElements.length + referenceVideos.length + referenceAudios.length + klingSubjects.length;
    const confirmReferenceRemoval = useConfirmation([
        ...elements, ...klingVideoElements, ...referenceVideos, ...referenceAudios, ...klingSubjects,
    ].map((reference) => reference.id).join('|'));
    // The prompt and shots as they are now, read again once the question is answered: an Enhance
    // or a restored prompt can land while it is up.
    const latestPrompts = useRef({ prompt, multiPrompts });
    useLayoutEffect(() => {
        latestPrompts.current = { prompt, multiPrompts };
    });
    const promptsMention = (handle: string) => (
        extractPromptHandles(latestPrompts.current.prompt).includes(handle)
        || latestPrompts.current.multiPrompts.some((shot) => extractPromptHandles(shot.prompt).includes(handle))
    );
    const removeReferenceAsked = async (
        target: { displayName: string; handle?: string | null } | undefined,
        remove: () => Promise<void>,
        /** The row's add box, which takes the focus the gone tile had. */
        addBox?: 'images' | 'video' | 'audio',
    ): Promise<boolean> => {
        if (!target) return false;
        const handle = target.handle ?? null;
        const removed = await confirmReferenceRemoval({
            title: `Remove ${target.displayName}?`,
            message: handle !== null && promptsMention(handle)
                ? `${target.displayName} and ${handle} will be removed from this draft.`
                : `${target.displayName} will be removed from this draft.`,
            confirmLabel: 'Remove',
            tone: 'danger',
        });
        if (!removed) return false;
        const mentioned = handle !== null && promptsMention(handle);
        const done = remove();
        // A pick's notice from before would stand in the removal's place over the bar.
        setPickNotice(null);
        if (mentioned) {
            setPrompt((currentPrompt) => removePromptHandle(currentPrompt, handle));
            setMultiPrompts((currentPrompts) => currentPrompts.map((shot) => ({ ...shot, prompt: removePromptHandle(shot.prompt, handle) })));
        }
        setRemovedNotice({
            text: mentioned
                ? `${target.displayName} and ${handle} were removed from this draft.`
                : `${target.displayName} was removed from this draft.`,
            left: referenceCount - 1,
        });
        if (addBox) focusReferenceAddBox(addBox);
        await done;
        return true;
    };
    const requestRemoveElement = (id: string) => removeReferenceAsked(
        elementsRef.current.find((element) => element.id === id),
        () => handleRemoveElement(id),
        'images',
    );
    const requestRemoveKlingVideoElement = (id: string) => removeReferenceAsked(
        klingVideoElementsRef.current.find((element) => element.id === id),
        () => handleRemoveKlingVideoElement(id),
    );
    const requestRemoveReferenceVideo = (id: string) => removeReferenceAsked(
        referenceVideosRef.current.find((reference) => reference.id === id),
        () => handleRemoveReferenceVideo(id),
        'video',
    );
    const requestRemoveKlingSubject = (id: string) => removeReferenceAsked(
        klingSubjectsRef.current.find((subject) => subject.id === id),
        async () => {
            const subject = klingSubjectsRef.current.find((candidate) => candidate.id === id);
            subject?.images.forEach((image) => revokeObjectUrl(image.previewUrl));
            commitKlingSubjects(klingSubjectsRef.current.filter((candidate) => candidate.id !== id));
        },
    );
    const requestRemoveReferenceAudio = (id: string) => removeReferenceAsked(
        referenceAudiosRef.current.find((reference) => reference.id === id),
        () => handleRemoveReferenceAudio(id),
        'audio',
    );

    // The inputs' switch (the artboard Inputs). A pick that would clear something asks first,
    // and its yes brings along what the other side can take: frames become references, the
    // first pictures become the free frames. The focus goes back to the side shown.
    const focusInputSwitch = () => {
        requestAnimationFrame(() => {
            inputSwitchRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
        });
    };

    const requestInputSide = async (to: VideoInputSide) => {
        if (to === inputView.side) return;
        const plan = planVideoInputSwitch(inputSides, heldInputs, to, {
            model: videoModel.displayName,
            start: startImageFile?.name ?? null,
            end: endImageFile?.name ?? null,
            pictures: runElements.map((element) => ({ handle: element.handle, name: element.displayName })),
            media: [...sentNamedClips, ...sentNamedTracks].map((reference) => ({ handle: reference.handle, name: reference.displayName })),
            promptHandles: extractPromptHandles(prompt),
        });
        if (!plan.question) {
            remixRead.noteEdit('inputSide');
            setPickedInputSide(to);
            return;
        }
        // The safe answer comes first and takes the focus, so Enter never clears by accident.
        const confirmed = await confirmInputSwitch({
            title: plan.question.title,
            message: plan.question.message,
            cancelLabel: plan.question.keepLabel,
            confirmLabel: plan.question.confirmLabel,
            // A yes that clears something cannot be taken back.
            tone: plan.question.clears ? 'danger' : undefined,
        });
        focusInputSwitch();
        if (!confirmed) return;
        remixRead.noteEdit('inputSide');
        await (plan.to === 'references' ? moveFramesToReferences(plan) : movePicturesToFrames(plan));
    };

    /**
     * A switch's writes, run once the switch before it is written: each writes its new copy
     * before it takes the old one off, and a switch back answered while the earlier one was still
     * writing had its start image taken off by the earlier one's removal.
     */
    const writeAfterEarlierSwitches = (side: VideoInputSide, writes: () => Promise<void>) => {
        const written = inputSwitchWritesRef.current.then(writes).catch((saveError) => {
            console.error(`Failed to save the inputs moved to ${side}:`, saveError);
        });
        inputSwitchWritesRef.current = written;
        return written;
    };

    const moveFramesToReferences = async (plan: VideoInputSwitch) => {
        const seeds = plan.framesToReferences.flatMap((frame): VideoElementSeed[] => {
            const file = frame === 'start' ? startImageFile : endImageFile;
            const url = frame === 'start' ? startImageUrl : endImageUrl;
            const descriptor = frame === 'start' ? startFrameDescriptor : endFrameDescriptor;
            const staged = frame === 'start' ? startFrameStaged : endFrameStaged;
            if (!url && !file) return [];
            return [{
                file,
                // A preview of its own: the frame's is revoked as the frame goes.
                previewUrl: file ? URL.createObjectURL(file) : url ?? '',
                // A frame with no file of the creator's is a remix's, sent again by its path.
                providerUrl: file ? null : url,
                storagePath: descriptor?.storagePath ?? null,
                source: file ? 'upload' : 'remix',
                sourceGenerationId: descriptor?.sourceGenerationId ?? null,
                staged: file && staged?.file === file ? staged.staged : null,
            }];
        });
        const nextElements = hydrateVideoElements([...elementsRef.current, ...seeds], mediaReferenceHandles());
        commitElements(nextElements);
        const frames = [...plan.framesToReferences, ...plan.framesCleared];
        frames.forEach((frame) => setFrame(frame, null));
        setPickedInputSide('references');
        // The new copy is written before the old one goes, so a write that fails loses nothing.
        await writeAfterEarlierSwitches('references', async () => {
            await persistVideoElements(nextElements);
            await persistSeedanceAssets();
            await Promise.all(frames.map((frame) => {
                const key = savedFrameKey(frame);
                return key ? removePersistedMedia(key) : undefined;
            }));
        });
    };

    const movePicturesToFrames = async (plan: VideoInputSwitch) => {
        const { carries } = affordances;
        const pictures = runElements;
        const moved = new Set<string>();
        const savedFrames: Array<{ frame: VideoFrame; file: File }> = [];
        for (const { index, frame } of plan.picturesToFrames) {
            const element = pictures[index];
            if (!element) continue;
            moved.add(element.id);
            setFrame(frame, {
                file: element.file,
                // An upload's preview moves with its file; a remix's picture is sent again by its path.
                url: element.file ? element.previewUrl : (element.providerUrl ?? element.previewUrl),
                descriptor: element.file ? null : {
                    kind: 'image',
                    label: element.displayName,
                    storagePath: element.storagePath ?? null,
                    sourceGenerationId: element.sourceGenerationId ?? null,
                },
                staged: element.file && element.staged ? { file: element.file, staged: element.staged } : null,
            });
            if (element.file) savedFrames.push({ frame, file: element.file });
        }
        // The prompt's mentions of the references read as their names: the run sends none of them.
        if (plan.promptNames.length > 0) {
            const names = new Map(plan.promptNames);
            setPrompt((current) => replacePromptHandles(current, names));
        }
        // Every reference the run carried and the frames did not take goes: pictures, clips
        // and tracks. A kind the model has no slot for stays on standby.
        const nextElements = carries.images ? [] : elementsRef.current;
        if (carries.images) {
            for (const element of elementsRef.current) {
                if (!moved.has(element.id)) revokeObjectUrl(element.previewUrl);
                elementNames.dropDraft(element.id);
            }
            commitElements(nextElements);
        }
        const nextVideos = carries.videos ? [] : referenceVideosRef.current;
        if (carries.videos) {
            for (const reference of referenceVideosRef.current) {
                revokeObjectUrl(reference.previewUrl);
                mediaReferenceNames.dropDraft(reference.id);
            }
            commitReferenceVideos(nextVideos);
        }
        const nextAudios = carries.audios ? [] : referenceAudiosRef.current;
        if (carries.audios) {
            referenceAudiosRef.current.forEach((reference) => mediaReferenceNames.dropDraft(reference.id));
            commitReferenceAudios(nextAudios);
        }
        setPickedInputSide('frames');
        // The frames are written before the lists that held them, so a write that fails loses
        // nothing; only the lists that changed are written.
        await writeAfterEarlierSwitches('frames', async () => {
            await Promise.all(savedFrames.map(({ frame, file }) => {
                const key = savedFrameKey(frame);
                return key ? setPersistedFile(key, file) : undefined;
            }));
            await Promise.all([
                carries.images ? persistVideoElements(nextElements) : undefined,
                carries.videos ? persistReferenceVideos(nextVideos) : undefined,
                carries.audios ? persistReferenceAudios(nextAudios) : undefined,
            ]);
            await persistSeedanceAssets();
        });
    };

    /** The frames a draft holds beside its references, which the run leaves out, taken off. */
    const removeLeftOutFrames = async () => {
        // The notice goes with them, and the focus it held goes to the switch.
        focusInputSwitch();
        await Promise.all(inputView.framesLeftOut.map((frame) => clearImage(frame)));
    };

    // Replace on a remix's reference (the artboard Remix): a file of the creator's own takes
    // its place, with its name and @handle, so the prompt still reads. It is an upload now,
    // sent as one, and stays replaceable.
    const replaceElement = async (elementId: string, file: File) => {
        const { refusal } = screenPickedFiles([file], 'image');
        setPickNotice(refusal);
        if (refusal) return;
        const current = elementsRef.current;
        const target = current.find((element) => element.id === elementId);
        if (!target) return;
        revokeObjectUrl(target.previewUrl);
        const nextElements = hydrateVideoElements(current.map((element): VideoElementSeed => (element.id === elementId ? {
            ...uploadedPictureSeed(file, element.displayName),
            id: element.id,
            handle: element.handle,
            restoredFromRemix: element.restoredFromRemix,
        } : element)));
        commitElements(nextElements);
        await persistVideoElements(nextElements);
        await persistSeedanceAssets();
    };

    const replaceMediaReference = async (kind: 'video' | 'audio', referenceId: string, file: File) => {
        const { refusal } = screenPickedFiles([file], kind);
        setPickNotice(refusal);
        if (refusal) return;
        const latestPicks = latestReplacePicksRef.current;
        latestPicks.set(referenceId, file);
        const durationSeconds = await readVideoDurationSeconds(file);
        // A newer pick for the same reference won while this one was measured.
        if (latestPicks.get(referenceId) !== file) return;
        latestPicks.delete(referenceId);
        // Read now, not before the measuring: the list may have changed meanwhile.
        const current = kind === 'video' ? referenceVideosRef.current : referenceAudiosRef.current;
        const target = current.find((reference) => reference.id === referenceId);
        if (!target) return;
        const [replaced] = hydrateSeedanceMediaReferences(kind === 'video' ? 'Video' : 'Audio', [{
            ...uploadedMediaSeed(kind, file, target.displayName, durationSeconds),
            id: target.id,
            handle: target.handle,
            restoredFromRemix: target.restoredFromRemix,
            // The layout's replacement is the layout, and the run takes its length.
            role: target.role,
        }]);
        revokeObjectUrl(target.previewUrl);
        if (replaced.role === 'layout') followLayoutClipLength(replaced);
        await saveMediaReferences(kind, current.map((reference): UnnamedMediaReference => (reference.id === referenceId ? replaced : reference)));
    };

    /** Replace on a named clip: a new clip under the same name and handle, measured as an added one is. */
    const replaceKlingVideoElement = async (elementId: string, file: File) => {
        if (!isKlingVideoElementFile(file)) {
            setPickNotice(refusedKlingClipsNotice([file.name || 'This file']));
            return;
        }
        setPickNotice(null);
        const latestPicks = latestReplacePicksRef.current;
        latestPicks.set(elementId, file);
        const durationSeconds = await readVideoDurationSeconds(file);
        // A newer pick for the same clip won while this one was measured, or another owner's
        // form took this one's place meanwhile.
        if (latestPicks.get(elementId) !== file || form.replaced.aborted) return;
        latestPicks.delete(elementId);
        // Read now, not before the measuring: the list may have changed meanwhile.
        const current = klingVideoElementsRef.current;
        const target = current.find((element) => element.id === elementId);
        if (!target) return;
        revokeObjectUrl(target.previewUrl);
        const nextElements = hydrateKlingVideoElements(current.map((element) => (element.id === elementId ? {
            id: element.id,
            displayName: element.displayName,
            handle: element.handle,
            file,
            previewUrl: URL.createObjectURL(file),
            source: 'upload' as const,
            durationSeconds,
        } : element)));
        commitKlingVideoElements(nextElements);
        await persistKlingVideoElements(nextElements);
    };

    // A remix's empty boxes, filled (owner, 2026-11-03): the remixer's own file becomes a reference
    // of theirs where the box was, under the slot's name and the @handle the prompt mentions it by,
    // so the prompt works unchanged, and the box goes. The checks of an add hold: a file the upload
    // step refuses, or one past the model's limit, leaves the box as it is. A frame's box is the
    // frame's own slot, which `setFrame` empties.

    /** A picture in a reference image's box. */
    const fillPictureSlot = async (slot: RemixInputSlot, files: File[]) => {
        const { accepted, refusal } = screenPickedFiles(files, 'image');
        const [file] = accepted;
        if (!file) {
            setPickNotice(refusal);
            return;
        }
        const currentElements = elementsRef.current;
        if (currentElements.length >= videoElementSupport.maxElements) {
            setPickNotice(droppedPicksNotice(0, 1, videoElementSupport.maxElements, 'image reference'));
            return;
        }
        setPickNotice(null);
        const naming = remixSlotFillNaming(slot);
        const nextElements = hydrateVideoElements([
            ...currentElements,
            { ...uploadedPictureSeed(file, naming.displayName), handle: naming.handle },
        ], mediaReferenceHandles());
        commitElements(nextElements);
        dropRemixSlot(slot.id);
        await persistVideoElements(nextElements);
        await persistSeedanceAssets();
    };

    /** A clip or a track in its box, its length read as an add reads it. */
    const fillMediaSlot = async (kind: 'video' | 'audio', slot: RemixInputSlot, files: File[]) => {
        const { accepted, refusal } = screenPickedFiles(files, kind);
        const [file] = accepted;
        if (!file) {
            setPickNotice(refusal);
            return;
        }
        const limit = kind === 'video' ? referenceVideoLimit : referenceAudioLimit;
        if ((kind === 'video' ? referenceVideosRef : referenceAudiosRef).current.length >= limit) {
            setPickNotice(droppedPicksNotice(0, 1, limit, kind === 'video' ? 'reference clip' : 'reference track'));
            return;
        }
        setPickNotice(null);
        const naming = remixSlotFillNaming(slot);
        const seeds = await readPickSeeds((async () => [
            { ...uploadedMediaSeed(kind, file, naming.displayName, await readVideoDurationSeconds(file)), handle: naming.handle },
        ])());
        if (!seeds) return;
        dropRemixSlot(slot.id);
        await appendMediaReferences(kind, seeds);
    };

    /** A clip in a Kling 3.0 video element's box, under the handle the prompt mentions it by. */
    const fillKlingClipSlot = async (slot: RemixInputSlot, files: File[]) => {
        const file = files.find(isKlingVideoElementFile);
        if (!file) {
            setPickNotice(refusedKlingClipsNotice(files.map((picked) => picked.name || 'This file')));
            return;
        }
        if (klingVideoElementsRef.current.length >= KLING_VIDEO_ELEMENT_LIMIT) {
            setPickNotice(droppedPicksNotice(0, 1, KLING_VIDEO_ELEMENT_LIMIT, 'video element'));
            return;
        }
        setPickNotice(null);
        const naming = remixSlotFillNaming(slot);
        const seeds = await readPickSeeds((async () => [{
            displayName: naming.displayName,
            handle: naming.handle,
            file,
            previewUrl: URL.createObjectURL(file),
            source: 'upload' as const,
            durationSeconds: await readVideoDurationSeconds(file),
        }])());
        if (!seeds) return;
        const nextElements = hydrateKlingVideoElements([...klingVideoElementsRef.current, ...seeds]);
        commitKlingVideoElements(nextElements);
        dropRemixSlot(slot.id);
        await persistKlingVideoElements(nextElements);
    };

    /** Pictures in a named subject's box: a subject of the remixer's own under the slot's handle. */
    const fillSubjectSlot = (slot: RemixInputSlot, files: File[]) => {
        const { maxNamed, imagesPerSubject } = affordances.subjects;
        if (klingSubjectsRef.current.length >= maxNamed) {
            setPickNotice(`${videoModel.displayName} supports up to ${maxNamed} named subjects per run.`);
            return;
        }
        const { accepted, refusal } = screenPickedFiles(files, 'image');
        const added = accepted.slice(0, imagesPerSubject.max);
        setPickNotice([
            refusal,
            accepted.length > added.length
                ? `Added ${added.length} of ${accepted.length}: a subject takes up to ${imagesPerSubject.max} images.`
                : null,
        ].filter(Boolean).join(' ') || null);
        if (added.length === 0) return;
        const naming = remixSlotFillNaming(slot);
        commitKlingSubjects([...klingSubjectsRef.current, {
            id: `subject-${crypto.randomUUID()}`,
            displayName: naming.displayName,
            handle: naming.handle,
            images: added.map((file) => ({
                id: `subject-image-${crypto.randomUUID()}`,
                file,
                previewUrl: URL.createObjectURL(file),
                remoteUrl: null,
                storagePath: null,
            })),
        }]);
        dropRemixSlot(slot.id);
    };

    const addPreparedReferenceId = (kind: 'audio' | 'character') => {
        const draft = (kind === 'audio' ? preparedAudioIdDraft : characterIdDraft).trim();
        if (!draft || !/^[A-Za-z0-9._:-]{3,256}$/.test(draft)) {
            setError(`Enter a valid prepared ${kind === 'audio' ? 'voice' : 'character'} ID.`);
            return;
        }
        const current = kind === 'audio' ? preparedAudioIds : characterIds;
        if (current.includes(draft)) {
            setError('That prepared reference is already added.');
            return;
        }
        if (current.length >= 3) {
            setError(`Gemini Omni supports up to 3 prepared ${kind === 'audio' ? 'voice' : 'character'} references.`);
            return;
        }
        if (kind === 'audio') {
            setPreparedAudioIds([...current, draft]);
            setPreparedAudioIdDraft('');
        } else {
            setCharacterIds([...current, draft]);
            setCharacterIdDraft('');
        }
        setError(null);
    };

    /**
     * The prompt after a rename, at once, with the card: a switch or Generate pressed while the rename is
     * being saved reads the two together (a tap on Frames blurs the name field, and the switch's question
     * read the old handle in the prompt).
     */
    const promptFollowsHandles = (replacements: Map<string, string>) => {
        if (replacements.size === 0) {
            requestAnimationFrame(() => updateMentionState(prompt));
            return;
        }
        setPrompt((currentPrompt) => {
            const nextPrompt = replacePromptHandles(currentPrompt, replacements);
            requestAnimationFrame(() => updateMentionState(nextPrompt));
            return nextPrompt;
        });
    };

    const handleElementRename = async (elementId: string, nextDisplayName: string) => {
        const currentElements = elementsRef.current;
        const nextElements = hydrateVideoElements(
            currentElements.map((element) => (
                element.id === elementId
                    // Without its handle, the element takes the handle of its new name.
                    ? { ...element, displayName: nextDisplayName, handle: null }
                    : element
            )),
            mediaReferenceHandles(),
        );

        commitElements(nextElements);
        promptFollowsHandles(createElementHandleReplacementMap(currentElements, nextElements));
        await persistVideoElements(nextElements);
    };

    /** A clip's or a track's new name, as a picture's: it takes the handle of that name, and the prompt follows. */
    const handleMediaReferenceRename = async (kind: 'video' | 'audio', referenceId: string, nextDisplayName: string) => {
        const current = kind === 'video' ? referenceVideosRef.current : referenceAudiosRef.current;
        const saved = saveMediaReferences(kind, current.map((reference): UnnamedMediaReference => (
            reference.id === referenceId ? { ...reference, displayName: nextDisplayName, handle: null } : reference
        )));
        promptFollowsHandles(createElementHandleReplacementMap(
            current,
            kind === 'video' ? referenceVideosRef.current : referenceAudiosRef.current,
        ));
        await saved;
    };

    const handleKlingVideoElementRename = async (elementId: string, nextDisplayName: string) => {
        const currentElements = klingVideoElementsRef.current;
        const nextElements = hydrateKlingVideoElements(
            currentElements.map((element) => (
                element.id === elementId
                    // Without its handle, the element takes the handle of its new name.
                    ? { ...element, displayName: nextDisplayName, handle: null }
                    : element
            ))
        );
        const replacements = createElementHandleReplacementMap(currentElements, nextElements);

        commitKlingVideoElements(nextElements);
        // The prompts follow the new handle at once, with the card, as a picture's rename does: a
        // Generate pressed while the write below runs reads the two together.
        if (replacements.size > 0) {
            setPrompt((currentPrompt) => {
                const nextPrompt = replacePromptHandles(currentPrompt, replacements);
                requestAnimationFrame(() => updateMentionState(nextPrompt));
                return nextPrompt;
            });
            setMultiPrompts((currentPrompts) => currentPrompts.map((shot) => ({
                ...shot,
                prompt: replacePromptHandles(shot.prompt, replacements),
            })));
            setActiveShotMentionQuery(null);
        } else {
            requestAnimationFrame(() => updateMentionState(prompt));
        }
        await persistKlingVideoElements(nextElements);
    };

    const handleKlingSubjectRename = (subjectId: string, nextDisplayName: string) => {
        const currentSubjects = klingSubjectsRef.current;
        const nextSubjects = commitKlingSubjects(
            currentSubjects.map((subject) => (
                subject.id === subjectId
                    // Without its handle, the subject takes the handle of its new name.
                    ? { ...subject, displayName: nextDisplayName, handle: null }
                    : subject
            ))
        );
        const replacements = createElementHandleReplacementMap(currentSubjects, nextSubjects);
        if (replacements.size === 0) {
            return;
        }

        setPrompt((currentPrompt) => replacePromptHandles(currentPrompt, replacements));
        setMultiPrompts((currentPrompts) => currentPrompts.map((shot) => ({
            ...shot,
            prompt: replacePromptHandles(shot.prompt, replacements),
        })));
        setActiveShotMentionQuery(null);
        // The rewritten prompt moves the mention at the caret, so it is read again
        // once the prompt is drawn. It is read from the prompt box, not from the
        // prompt as it stood here: the creator may have typed into it by then.
        requestAnimationFrame(() => {
            const promptBox = promptTextareaRef.current;
            if (promptBox) {
                updateMentionState(promptBox.value);
            }
        });
    };

    const handleElementDraftChange = (elementId: string, nextValue: string) => {
        elementNames.setDraft(elementId, nextValue);
    };

    const handleKlingVideoDraftChange = (elementId: string, nextValue: string) => {
        klingVideoNames.setDraft(elementId, nextValue);
    };

    const commitElementDraft = async (elementId: string) => {
        const draftValue = elementNames.takeDraft(elementId);
        if (draftValue === undefined) return;

        const trimmed = draftValue.trim();
        if (!trimmed) return;

        const currentElement = elementsRef.current.find((element) => element.id === elementId);
        if (!currentElement || currentElement.displayName === trimmed) {
            return;
        }

        await handleElementRename(elementId, trimmed);
    };

    const commitKlingVideoDraft = async (elementId: string) => {
        const draftValue = klingVideoNames.takeDraft(elementId);
        if (draftValue === undefined) return;

        const trimmed = draftValue.trim();
        if (!trimmed) return;

        const currentElement = klingVideoElementsRef.current.find((element) => element.id === elementId);
        if (!currentElement || currentElement.displayName === trimmed) {
            return;
        }

        await handleKlingVideoElementRename(elementId, trimmed);
    };

    const commitMediaReferenceDraft = async (kind: 'video' | 'audio', referenceId: string) => {
        const trimmed = mediaReferenceNames.takeDraft(referenceId)?.trim();
        const current = (kind === 'video' ? referenceVideosRef : referenceAudiosRef).current.find((reference) => reference.id === referenceId);
        if (!trimmed || !current || current.displayName === trimmed) return;
        await handleMediaReferenceRename(kind, referenceId, trimmed);
    };

    const handlePromptChange = (value: string, caretIndex?: number) => {
        setPrompt(value);
        setPromptQualityWarnings([]);
        updateMentionState(value, caretIndex);
    };

    // Typed into the server's HTML before this page's script ran, where no React heard it.
    useTypedBeforeHydration(promptTextareaRef, { drawn: prompt, enabled: !remixId && !prefillPrompt, onTyped: handlePromptChange });

    const syncPromptCaretState = () => {
        updateMentionState(prompt);
    };

    const handleInsertPromptHandle = (handle: string) => {
        const textarea = promptTextareaRef.current;
        const selectionStart = textarea?.selectionStart ?? prompt.length;
        const selectionEnd = textarea?.selectionEnd ?? prompt.length;
        const nextValue = insertHandleIntoPrompt(
            prompt,
            handle,
            selectionStart,
            selectionEnd,
            activeMentionQuery
        );

        setPrompt(nextValue.prompt);
        setActiveMentionQuery(null);

        requestAnimationFrame(() => {
            textarea?.focus();
            textarea?.setSelectionRange(nextValue.caretIndex, nextValue.caretIndex);
        });
    };

    const handleInsertElementHandle = (handle: string) => {
        handleInsertPromptHandle(handle);
    };

    const handleInsertKlingVideoHandle = (handle: string) => {
        if (currentIsMultiShot) {
            const targetShotId = focusedShotId || multiPrompts[0]?.id;
            if (targetShotId) {
                handleInsertShotHandle(targetShotId, handle);
            }
            return;
        }

        handleInsertPromptHandle(handle);
    };

    const handleInsertShotHandle = (shotId: string, handle: string) => {
        const targetShot = multiPrompts.find((shot) => shot.id === shotId);
        if (!targetShot) {
            return;
        }

        const textarea = multiShotTextareaRefs.current[shotId];
        const selectionStart = textarea?.selectionStart ?? targetShot.prompt.length;
        const selectionEnd = textarea?.selectionEnd ?? targetShot.prompt.length;
        const mentionQuery = activeShotMentionQuery?.shotId === shotId ? activeShotMentionQuery : null;
        const nextValue = insertHandleIntoPrompt(
            targetShot.prompt,
            handle,
            selectionStart,
            selectionEnd,
            mentionQuery
        );

        updateShot(shotId, 'prompt', nextValue.prompt);
        setFocusedShotId(shotId);
        setActiveShotMentionQuery(null);

        requestAnimationFrame(() => {
            textarea?.focus();
            textarea?.setSelectionRange(nextValue.caretIndex, nextValue.caretIndex);
        });
    };

    const mentionMenu = useCreatorMentionMenu({
        mention: offersPromptMentions ? activeMentionQuery : null,
        suggestions: mentionSuggestions,
        onInsert: handleInsertPromptHandle,
    });
    // One menu for the shots, which take turns: it is the focused shot's.
    const shotMentionMenu = useCreatorMentionMenu({
        mention: shotPromptsTakeMentions ? activeShotMentionQuery : null,
        scope: activeShotMentionQuery?.shotId,
        suggestions: shotMentionSuggestions,
        onInsert: (handle) => {
            if (activeShotMentionQuery) handleInsertShotHandle(activeShotMentionQuery.shotId, handle);
        },
    });

    const createSeedanceAssetKey = (kind: 'image' | 'video' | 'audio', id: string) => `${kind}:${id}`;

    const requestSeedanceAsset = async (
        url: string,
        assetType: SeedanceAssetKind,
        assetId?: string | null
    ): Promise<SeedanceAssetMetadata> => {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session) {
            throw new Error('Please log in to prepare Seedance assets.');
        }
        // Not under a session another account has taken since (signed in from another tab, before
        // the page has heard): the asset would be that account's.
        if (formAccount && session.user.id !== formAccount) throw new UploadCancelledError();

        const response = assetId
            ? await fetch(`/api/seedance-assets?assetId=${encodeURIComponent(assetId)}`, {
                headers: {
                    Authorization: `Bearer ${session.access_token}`,
                },
            })
            : await fetch('/api/seedance-assets', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({
                    url,
                    assetType,
                }),
            });
        const data = await readJsonResponse(response);

        if (!response.ok || !data.success) {
            throw new Error(data.error || 'Seedance asset request failed');
        }

        return createSeedanceAssetMetadata({
            assetId: typeof data.assetId === 'string' ? data.assetId : null,
            assetType,
            status: data.status,
            sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : url,
            error: typeof data.error === 'string' ? data.error : null,
            lastCheckedAt: typeof data.lastCheckedAt === 'string' ? data.lastCheckedAt : new Date().toISOString(),
        });
    };

    const ensureUploadedElement = async (element: VideoElementDraft, press: TemporaryMediaUploadOptions): Promise<VideoElementDraft> => {
        if (!element.file) {
            return element;
        }

        const staged = await stageReferenceFile(element.file, element.staged, press);
        return {
            ...element,
            providerUrl: staged.signedUrl,
            storagePath: staged.storagePath,
            staged,
            seedanceAsset: {
                ...element.seedanceAsset,
                assetType: 'Image',
                sourceUrl: staged.signedUrl,
            },
        };
    };

    const ensureUploadedReference = async (
        reference: SeedanceMediaReferenceDraft,
        assetType: SeedanceAssetKind,
        press: TemporaryMediaUploadOptions,
    ): Promise<SeedanceMediaReferenceDraft> => {
        if (!reference.file) {
            return reference;
        }

        const staged = await stageReferenceFile(reference.file, reference.staged, press);
        return {
            ...reference,
            providerUrl: staged.signedUrl,
            storagePath: staged.storagePath,
            staged,
            seedanceAsset: {
                ...reference.seedanceAsset,
                assetType,
                sourceUrl: staged.signedUrl,
            },
        };
    };

    const ensureUploadedKlingVideoElement = async (
        element: KlingVideoElementDraft,
        press: TemporaryMediaUploadOptions,
    ): Promise<KlingVideoElementDraft> => {
        if (!element.file) {
            return element;
        }

        const staged = await stageReferenceFile(element.file, element.staged, press);
        return {
            ...element,
            providerUrl: staged.signedUrl,
            storagePath: staged.storagePath,
            staged,
        };
    };

    /**
     * Takes the uploads a run made back into the cards they were made for, so the next
     * press sends them again instead of uploading. A card whose file changed meanwhile
     * keeps its own.
     */
    const withStagedUploads = <T extends { id: string; file: File | null; providerUrl: string | null; storagePath?: string | null; staged: StagedUpload | null }>(
        current: T[],
        uploaded: readonly T[],
    ): T[] => current.map((item) => {
        const match = uploaded.find((candidate) => candidate.id === item.id && candidate.file === item.file);
        return match?.staged && item.file
            ? { ...item, providerUrl: match.providerUrl, storagePath: match.storagePath, staged: match.staged }
            : item;
    });

    /**
     * The uploads of a run, once all of them have ended. Those that landed are kept on their cards
     * (`keep`) before the run fails for one that did not, so the next press sends only the rest.
     * A press that was called off keeps nothing: the form is another owner's by then.
     */
    const landedUploads = async <T,>(
        uploads: ReadonlyArray<Promise<T>>,
        press: TemporaryMediaUploadOptions,
        keep: (landed: T[]) => void,
    ): Promise<T[]> => {
        const results = await Promise.allSettled(uploads);
        if (press.signal?.aborted) throw new UploadCancelledError();
        keep(results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])));
        return results.map((result) => {
            if (result.status === 'rejected') throw result.reason;
            return result.value;
        });
    };

    // One Seedance asset step on a card: `updater` makes it from the card as the step starts
    // (null when the card is no longer the one the step was for), and it lands on the card as
    // it is once the step ends (`landAssetStep`). Null when it did not land.
    const updateElementAsset = async (
        elementId: string,
        updater: (element: VideoElementDraft) => Promise<VideoElementDraft | null> | VideoElementDraft | null
    ) => {
        const before = elementsRef.current.find((element) => element.id === elementId);
        const after = before ? await updater(before) : null;
        const nextElements = before && after ? landAssetStep(elementsRef.current, before, after) : null;
        if (!nextElements) return null;
        commitElements(nextElements);
        await persistVideoElements(nextElements);
        await persistSeedanceAssets();
        return nextElements.find((element) => element.id === elementId) ?? null;
    };

    const updateReferenceVideoAsset = async (
        referenceId: string,
        updater: (reference: SeedanceMediaReferenceDraft) => Promise<SeedanceMediaReferenceDraft | null> | SeedanceMediaReferenceDraft | null
    ) => {
        const before = referenceVideosRef.current.find((reference) => reference.id === referenceId);
        const after = before ? await updater(before) : null;
        const nextReferences = before && after ? landAssetStep(referenceVideosRef.current, before, after) : null;
        if (!nextReferences) return null;
        commitReferenceVideos(nextReferences);
        await persistReferenceVideos(nextReferences);
        await persistSeedanceAssets();
        return nextReferences.find((reference) => reference.id === referenceId) ?? null;
    };

    const updateReferenceAudioAsset = async (
        referenceId: string,
        updater: (reference: SeedanceMediaReferenceDraft) => Promise<SeedanceMediaReferenceDraft | null> | SeedanceMediaReferenceDraft | null
    ) => {
        const before = referenceAudiosRef.current.find((reference) => reference.id === referenceId);
        const after = before ? await updater(before) : null;
        const nextReferences = before && after ? landAssetStep(referenceAudiosRef.current, before, after) : null;
        if (!nextReferences) return null;
        commitReferenceAudios(nextReferences);
        await persistReferenceAudios(nextReferences);
        await persistSeedanceAssets();
        return nextReferences.find((reference) => reference.id === referenceId) ?? null;
    };


    const prepareElementSeedanceAsset = async (elementId: string) => {
        // Preparing uploads the file, which takes an account.
        if (isVisitor) {
            await openSignUp();
            return;
        }
        const activeKey = createSeedanceAssetKey('image', elementId);
        setActiveSeedanceAssetKey(activeKey);

        try {
            const uploads = await prepareUploads();
            if (!uploads) return;
            const uploadedElement = await updateElementAsset(elementId, (element) => ensureUploadedElement(element, uploads));
            // Gone, or replaced while it uploaded: the card has nothing of its own to prepare yet.
            if (!uploadedElement) return;

            const sourceUrl = uploadedElement.storagePath || uploadedElement.providerUrl;
            if (!sourceUrl) {
                throw new Error('Missing image source URL.');
            }

            const asset = await requestSeedanceAsset(sourceUrl, 'Image');
            // Not on a file that replaced the prepared one meanwhile (Replace keeps the card's id).
            await updateElementAsset(elementId, (element) => (
                element.file === uploadedElement.file ? { ...element, seedanceAsset: asset } : null
            ));
        } finally {
            setActiveSeedanceAssetKey((current) => current === activeKey ? null : current);
        }
    };

    const refreshElementSeedanceAsset = async (elementId: string, assetId: string) => {
        const activeKey = createSeedanceAssetKey('image', elementId);
        setActiveSeedanceAssetKey(activeKey);

        try {
            const currentElement = elementsRef.current.find((element) => element.id === elementId);
            const sourceUrl = currentElement?.seedanceAsset.sourceUrl || currentElement?.storagePath || currentElement?.providerUrl || '';
            const asset = await requestSeedanceAsset(sourceUrl, 'Image', assetId);
            // Only while the card still holds the asset refreshed: a Replace meanwhile dropped it.
            await updateElementAsset(elementId, (element) => (
                element.seedanceAsset.assetId === assetId ? { ...element, seedanceAsset: asset } : null
            ));
        } finally {
            setActiveSeedanceAssetKey((current) => current === activeKey ? null : current);
        }
    };

    const prepareReferenceSeedanceAsset = async (
        kind: 'video' | 'audio',
        referenceId: string
    ) => {
        if (isVisitor) {
            await openSignUp();
            return;
        }
        const activeKey = createSeedanceAssetKey(kind, referenceId);
        setActiveSeedanceAssetKey(activeKey);

        try {
            const uploads = await prepareUploads();
            if (!uploads) return;
            if (kind === 'video') {
                const uploadedReference = await updateReferenceVideoAsset(referenceId, (reference) => ensureUploadedReference(reference, 'Video', uploads));
                // Gone, or replaced while it uploaded.
                if (!uploadedReference) return;

                const sourceUrl = uploadedReference.storagePath || uploadedReference.providerUrl;
                if (!sourceUrl) {
                    throw new Error('Missing video source URL.');
                }

                const asset = await requestSeedanceAsset(sourceUrl, 'Video');
                await updateReferenceVideoAsset(referenceId, (reference) => (
                    reference.file === uploadedReference.file ? { ...reference, seedanceAsset: asset } : null
                ));
                return;
            }

            const uploadedReference = await updateReferenceAudioAsset(referenceId, (reference) => ensureUploadedReference(reference, 'Audio', uploads));
            if (!uploadedReference) return;

            const sourceUrl = uploadedReference.storagePath || uploadedReference.providerUrl;
            if (!sourceUrl) {
                throw new Error('Missing audio source URL.');
            }

            const asset = await requestSeedanceAsset(sourceUrl, 'Audio');
            await updateReferenceAudioAsset(referenceId, (reference) => (
                reference.file === uploadedReference.file ? { ...reference, seedanceAsset: asset } : null
            ));
        } finally {
            setActiveSeedanceAssetKey((current) => current === activeKey ? null : current);
        }
    };

    const refreshReferenceSeedanceAsset = async (
        kind: 'video' | 'audio',
        referenceId: string,
        assetId: string
    ) => {
        const activeKey = createSeedanceAssetKey(kind, referenceId);
        setActiveSeedanceAssetKey(activeKey);

        try {
            const currentReference = (kind === 'video' ? referenceVideosRef.current : referenceAudiosRef.current)
                .find((reference) => reference.id === referenceId);
            const sourceUrl = currentReference?.seedanceAsset.sourceUrl || currentReference?.storagePath || currentReference?.providerUrl || '';
            const asset = await requestSeedanceAsset(sourceUrl, kind === 'video' ? 'Video' : 'Audio', assetId);
            // Only while the card still holds the asset refreshed: a Replace meanwhile dropped it.
            const refreshed = (reference: SeedanceMediaReferenceDraft) => (
                reference.seedanceAsset.assetId === assetId ? { ...reference, seedanceAsset: asset } : null
            );

            if (kind === 'video') {
                await updateReferenceVideoAsset(referenceId, refreshed);
                return;
            }

            await updateReferenceAudioAsset(referenceId, refreshed);
        } finally {
            setActiveSeedanceAssetKey((current) => current === activeKey ? null : current);
        }
    };

    const handoffToBackgroundProcessing = (startedAtMs: number) => {
        setError(BACKGROUND_PROCESSING_ERROR);
        setGenerationTiming((current) => freezeGenerationTiming(
            current ?? createLocalGenerationTiming({
                kind: 'video',
                phaseLabel: 'Generating video',
                startedAtMs,
                estimatedTotalMs: estimatedGenerationTotalMs,
            }),
            Date.now()
        ));
    };

    const pollPrediction = async (
        predictionId: string,
        startedAtMs: number,
        estimatedTotalMs: number | null
    ): Promise<{ output: string; timing: GenerationTiming | null }> => {
        const pollController = new AbortController();
        generationPollAbortControllerRef.current?.abort();
        generationPollAbortControllerRef.current = pollController;
        const pollingStartedAt = Date.now();

        try {
            while (Date.now() - pollingStartedAt < 10 * 60 * 1000) {
                let data: GenerationStatusResponse;
                try {
                    data = await fetchGenerationStatusWithRetry({
                        url: `/api/generate-video?id=${predictionId}`,
                        // Read for every check: a run can outlive the token it started with.
                        getAccessToken: async () => (await supabase.auth.getSession()).data.session?.access_token ?? null,
                        signal: pollController.signal,
                    });
                } catch (statusError) {
                    if (pollController.signal.aborted || isGenerationStatusAbortError(statusError)) {
                        throw statusError;
                    }
                    // Status reads that keep failing say nothing of the run, which goes on
                    // with its credits. Ending the view with an error invited a second,
                    // paid press; the background view says where the run will turn up.
                    throw new Error(BACKGROUND_PROCESSING_ERROR);
                }

                if (data.timing) {
                    // A run still queued has not started: no estimate to count down from yet.
                    setGenerationTiming(data.timing.estimatedTotalMs || data.queued === true ? data.timing : {
                        ...data.timing,
                        estimatedTotalMs,
                    });
                } else {
                    setGenerationTiming((current) => current ?? createLocalGenerationTiming({
                        kind: 'video',
                        phaseLabel: 'Waiting for provider',
                        startedAtMs,
                        estimatedTotalMs,
                    }));
                }

                if (data.status === 'succeeded') {
                    return {
                        output: data.output || '',
                        timing: data.timing ?? null,
                    };
                }

                if (data.status === 'failed') {
                    throw new VideoRunFailedError(data.error || 'Video generation failed');
                }

                await waitForNextGenerationStatusPoll(data.retryAfterMs, {
                    signal: pollController.signal,
                });
            }
        } finally {
            if (generationPollAbortControllerRef.current === pollController) {
                generationPollAbortControllerRef.current = null;
            }
        }

        throw new Error(BACKGROUND_PROCESSING_ERROR);
    };

    // `followed`: the creator started this run here, so its end moves the focus; a run picked up on load leaves the page be.
    const handleRunFailure = (runError: unknown, startedAtMs: number, cost: number | null, followed: boolean) => {
        // The page went away under the poll; the run is not this page's to report.
        if (isGenerationStatusAbortError(runError)) return;
        if (runError instanceof Error && runError.message === BACKGROUND_PROCESSING_ERROR) {
            handoffToBackgroundProcessing(startedAtMs);
            return;
        }
        if (runError instanceof VideoRunFailedError) {
            // A failed run is refunded, and the balance on screen is still the debited one.
            window.dispatchEvent(new Event('credits_updated'));
            setRunFailure({ message: runError.message, cost });
            if (followed) setRunEndKey((key) => key + 1);
            setGenerationTiming(null);
            return;
        }
        setError(runError instanceof Error ? runError.message : 'Something went wrong');
        setGenerationTiming(null);
    };

    /**
     * The lengths the server measured, written onto the references they belong to, so
     * the quote is asked again with them and shows the price the run will be charged.
     * Each one is found by the storage path, or else the link, the request sent for it.
     */
    const applyMeasuredReferenceLengths = async (
        sentInputs: readonly CatalogGenerationInputAsset[],
        measured: ReadonlyArray<{ index: number; durationSeconds: number }>,
    ) => {
        const byPath = new Map<string, number>();
        const byUrl = new Map<string, number>();
        for (const { index, durationSeconds } of measured) {
            const input = sentInputs[index];
            if (input?.storagePath) byPath.set(input.storagePath, durationSeconds);
            if (input?.url) byUrl.set(input.url, durationSeconds);
        }
        const remeasured = <T extends { storagePath: string | null; providerUrl: string | null; durationSeconds?: number | null }>(items: T[]) => {
            let changed = false;
            const next = items.map((item) => {
                const length = (item.storagePath ? byPath.get(item.storagePath) : undefined)
                    ?? (item.providerUrl ? byUrl.get(item.providerUrl) : undefined);
                if (length === undefined || length === item.durationSeconds) return item;
                changed = true;
                return { ...item, durationSeconds: length };
            });
            return changed ? next : null;
        };

        const nextVideos = remeasured(referenceVideosRef.current);
        if (nextVideos) {
            commitReferenceVideos(nextVideos);
            await persistReferenceVideos(nextVideos);
        }
        const nextAudios = remeasured(referenceAudiosRef.current);
        if (nextAudios) {
            commitReferenceAudios(nextAudios);
            await persistReferenceAudios(nextAudios);
        }
        const nextKlingElements = remeasured(klingVideoElementsRef.current);
        if (nextKlingElements) {
            commitKlingVideoElements(nextKlingElements);
            await persistKlingVideoElements(nextKlingElements);
        }
    };

    /**
     * A start that did not answer with a run. An answer that may still mean it started
     * keeps the attempt, and the column's bar offers to check again under its key. A
     * refusal clears it, and says what the creator can do about it.
     */
    const handleStartFailure = async (startError: unknown, attempt: PendingWebStart) => {
        setGenerationTiming(null);
        if (isAmbiguousWebStartFailure(startError)) {
            setUnconfirmedStart(attempt);
            setError(null);
            return;
        }

        clearPendingWebStart('video');
        setUnconfirmedStart(null);
        // From here on the page names only its own quotes: a price asked again after a refusal
        // (`cost_changed`) is on its way, never the one the page opened on.
        openingPrice.settle();
        const message = startError instanceof Error && startError.message ? startError.message : 'Could not start generation.';
        const code = startError instanceof WebCatalogRequestError ? startError.code : undefined;
        if (code === 'insufficient_credits') {
            // The balance on screen was out of date. It is read again, and the column's bar
            // offers a top-up instead of a Generate the server would refuse once more.
            window.dispatchEvent(new Event('credits_updated'));
            setCreditRefusal({ message, ...creditContextRef.current });
            setError(null);
            return;
        }

        setError(message);
        if (code === 'CATALOG_CHANGED' || code === 'MODEL_UNAVAILABLE') {
            setCatalogNotice('Model settings changed. Review the refreshed options before generating.');
            refetchModelCatalog();
        } else if (code === 'prompt_blocked' || code === 'INVALID_GENERATION_REQUEST') {
            (promptTextareaRef.current ?? Object.values(multiShotTextareaRefs.current).find(Boolean))?.focus();
        } else if (code === 'REFERENCE_DURATION_CHANGED' && startError instanceof WebCatalogRequestError) {
            const sentInputs = Array.isArray(attempt.body.inputs) ? attempt.body.inputs as CatalogGenerationInputAsset[] : [];
            await applyMeasuredReferenceLengths(sentInputs, readMeasuredInputDurations(startError.details));
        } else if (code === 'cost_changed') {
            quoteState.costChanged(attempt.body as CatalogGenerationRequestPayload);
        }
    };

    /**
     * Sends a saved start under its own key, and follows the run it answers with. With
     * `reveal`, the result canvas comes into view once the start is confirmed: a refusal is
     * said in the column's bar and must stay in view, and a run picked up on load leaves the
     * page where it is. It goes only under the session of the account it is for: one another
     * account has taken since (signed in from another tab, before the page has heard) sends
     * nothing, and a start being checked again stays, to be checked under its own.
     */
    const sendStartAndFollow = async (
        attempt: PendingWebStart,
        startedAtMs: number,
        estimatedTotalMs: number | null,
        { reveal = false }: { reveal?: boolean } = {},
    ) => {
        let started: WebGenerationStartResponse;
        try {
            const { data: { session: activeSession } } = await supabase.auth.getSession();
            if (attempt.userId && activeSession && activeSession.user.id !== attempt.userId) {
                setGenerationTiming(null);
                return;
            }
            // Kept before it is sent: with no answer, the next press and the next visit
            // replay this key and body instead of paying for a second run.
            savePendingWebStart(attempt);
            started = await requestWebGenerationStart(attempt.body as CatalogGenerationRequestPayload, {
                accessToken: activeSession?.access_token ?? null,
                idempotencyKey: attempt.idempotencyKey,
            });
        } catch (startError) {
            if (unmountSignal.current.aborted) {
                // The page went while the start was out. A refusal settles it, so the next visit does
                // not send it again; an answer that may yet mean it started stays kept, to be checked.
                if (!isAmbiguousWebStartFailure(startError)) clearPendingWebStart('video', attempt.idempotencyKey);
                return;
            }
            await handleStartFailure(startError, attempt);
            return;
        }

        if (unmountSignal.current.aborted) {
            // The page went while the start was out: it was left, or another owner's form took its
            // place. The run is the server's and the start has done its work. The balance is read
            // again for whoever holds the session now, rather than set to the one this start
            // answered, and nothing here follows the run.
            clearPendingWebStart('video', attempt.idempotencyKey);
            announceGenerationStarted();
            window.dispatchEvent(new Event('credits_updated'));
            return;
        }
        // The answer names the run: the attempt has done its work.
        clearPendingWebStart('video');
        setUnconfirmedStart(null);
        quoteState.started(attempt.body as CatalogGenerationRequestPayload);
        try {
            setLatestGenerationId(started.generationId ?? null);
            announceGenerationStarted();
            updateCredits(started.remainingCredits);
            if (reveal) setCanvasRevealKey((key) => key + 1);
            const held = typeof started.cost === 'number' ? started.cost : null;
            setRunShape((current) => (current ? { ...current, cost: held ?? current.cost, answered: true } : current));

            const result = await pollPrediction(started.predictionId, startedAtMs, estimatedTotalMs);
            setOutputVideo(result.output);
            if (reveal) setRunEndKey((key) => key + 1);
            if (result.timing) {
                setGenerationTiming(result.timing);
            }
        } catch (runError) {
            handleRunFailure(runError, startedAtMs, started.cost, reveal);
        }
    };

    /** "Check again": the unanswered start, replayed with the exact body under the same key. */
    const replayPendingStart = async (attempt: PendingWebStart, { reveal = false }: { reveal?: boolean } = {}) => {
        if (activeGenerationRequestKeyRef.current) return;
        activeGenerationRequestKeyRef.current = attempt.idempotencyKey;
        setRunShape((current) => current ?? runShapeOfStart(attempt.body));
        const startedAtMs = getCurrentTimestampMs();
        setIsGenerating(true);
        setError(null);
        setRunFailure(null);
        setCreditRefusal(null);
        setGenerationTiming(createLocalGenerationTiming({
            kind: 'video',
            phaseLabel: 'Checking your generation',
            startedAtMs,
            estimatedTotalMs: null,
        }));
        try {
            await sendStartAndFollow(attempt, startedAtMs, null, { reveal });
        } finally {
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
        }
    };


    // Puts the form on a model with these settings: the creator's pick from the list.
    const switchModel = (modelId: VideoModelId, settings: VideoFormSettings) => {
        const nextModel = VIDEO_MODELS[modelId];

        // A notice about the previous model no longer applies.
        if (modelId !== selectedModel) setCatalogNotice(null);
        // The creator's pick is the first pick: the catalog's default no longer replaces it.
        hasResolvedInitialCatalogModel.current = true;
        setModelSettled(true);
        setSelectedModel(modelId);
        setMode(settings.mode);
        setAspectRatio(settings.aspectRatio);
        setSingleDuration(settings.duration);
        setResolution(settings.resolution);
        setSound(settings.sound);
        setFixedLens(settings.fixedLens);
        setPromptQualityWarnings([]);
        setMultiPromptQualityWarnings({});

        if (!nextModel.supportsMultiShot) {
            setIsMultiShot(false);
        }

        // A layout clip's lines follow the model: rewritten in its grammar, off where the run
        // takes no clip, back on the way back. So does the run's length while it is still the
        // one the clip gave (2026-12-20 review): fitted to the clip again from the lengths this
        // model offers, with this model's line, where its run carries the clip and names it.
        // A length the creator set since the mark is theirs, and the form's fit stands.
        const markedLayout = layoutClipOf(referenceVideosRef.current);
        if (markedLayout) {
            const carriesClips = getVideoInputAffordances(
                (nextModel as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
                modelId,
                { mode: settings.mode, isMultiShot: nextModel.supportsMultiShot ? isMultiShot : false },
            ).referenceVideos.max > 0;
            setPrompt((current) => layoutPromptOnModel(current, { hasLayoutClip: true, modelId, carriesClips }));
            const followed = layoutLengthOnSwitch({
                followed: layoutLengthFollowed({ said: layoutLength, clip: markedLayout, duration: currentDuration, lengths: lengthOptions }),
                carried: carriesClips && layoutGrammarForModel(modelId) !== null,
                clipSeconds: markedLayout.durationSeconds,
                lengths: videoLengthOptions(getVideoDurationRange(modelId), nextModel.durations),
                modelName: nextModel.displayName,
                formDuration: clampVideoDuration(modelId, settings.duration),
                note: layoutLength?.note ?? '',
            });
            if (followed) setSingleDuration(followed.duration);
            // A length the creator set is remembered as theirs, for the switches after this one.
            setLayoutLength({ clipId: markedLayout.id, ...(followed ?? { duration: null, note: '' }) });
        }

        // A model that takes no end frame drops the one the form holds: its catalog descriptor
        // says so once the catalog has reached the registry, the fallback tables before. A list
        // kept here went stale when Grok Imagine Video 1.5 gained an end frame (2026-10-29).
        const takesEndFrame = getVideoInputAffordances(
            (nextModel as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
            modelId,
        ).frames.end;
        if (!takesEndFrame && endImageUrl) {
            void clearImage('end');
        }
    };

    // A model picked from the list opens on this run's settings where it offers them, the
    // run its row priced (owner, 2026-10-28): it used to open on its first options.
    const handleSelectModel = (modelId: VideoModelId) => {
        // The creator's pick: a remix's original still loading leaves it.
        remixRead.noteEdit('model');
        switchModel(modelId, modelRuns.get(modelId)?.settings ?? fitVideoFormToModel(modelId, pageForm));
        setIsModelDropdownOpen(false);
        setModelSearchQuery('');
    };

    useEffect(() => {
        // Dropped when the page goes (development's Strict Mode mounts it twice) and at a
        // press: a run it found then would get a follower nothing stops, or take the page
        // from the creator's own run.
        const lookup = new AbortController();
        activeRunLookupRef.current = lookup;
        const resumePendingGeneration = async () => {
            const { data: { session } } = await supabase.auth.getSession();
            // Another account's session the page has not heard of yet picks up nothing: the creator
            // is drawn anew for that account once it has.
            if (!session || (formAccount && session.user.id !== formAccount)) return;

            // A start this tab sent and never heard back from goes first. Replayed under
            // its own key, it answers with the run it started, or starts it once.
            const unanswered = loadPendingWebStart('video', session.user.id);
            if (unanswered) {
                await replayPendingStart(unanswered);
                return;
            }

            // Asked of the server: the browser may not read a run's prompt, cost or model.
            const run = await fetchCreatorActiveRun({ tool: 'video', accessToken: session.access_token, signal: lookup.signal });
            // One run on the page at a time, held as a press holds it.
            if (!run || lookup.signal.aborted || activeGenerationRequestKeyRef.current) return;
            activeGenerationRequestKeyRef.current = `resume:${run.predictionId}`;

            const startedAtMs = Number.isNaN(Date.parse(run.createdAt)) ? Date.now() : Date.parse(run.createdAt);

            setIsGenerating(true);
            setError(null);
            setLatestGenerationId(run.id);
            setRunShape({
                aspectRatio: null,
                label: videoModelName(run.model),
                prompt: run.prompt?.trim() || null,
                cost: run.cost,
                answered: true,
            });
            setGenerationTiming(createLocalGenerationTiming({
                kind: 'video',
                phaseLabel: 'Resuming active run',
                startedAtMs,
                appStatus: run.status,
            }));

            try {
                const result = await pollPrediction(run.predictionId, startedAtMs, null);
                setOutputVideo(result.output);
                if (result.timing) {
                    setGenerationTiming(result.timing);
                }
            } catch (generationError) {
                handleRunFailure(generationError, startedAtMs, run.cost, false);
            } finally {
                activeGenerationRequestKeyRef.current = null;
                setIsGenerating(false);
            }
        };

        void resumePendingGeneration();
        return () => lookup.abort();
        // Recovery is intentionally a mount-only lookup; changing form settings must not restart it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const isBackgroundProcessing = error === BACKGROUND_PROCESSING_ERROR;
    // Watched while idle only: a reload mid-upload or mid-start lost the run's page. A page
    // left hidden reloads by itself; one in use reloads at the next press instead of sending.
    const { newBuildAvailable } = useDeploymentRefresh(!isGenerating && !isBackgroundProcessing);

    const handleGenerate = async ({ replacingUnconfirmed = false }: { replacingUnconfirmed?: boolean } = {}) => {
        if (activeGenerationRequestKeyRef.current) return;
        // A new run takes the publish form away: a publish in flight is let finish first.
        if (canvasPublish.inFlight) return;
        // An unanswered start is checked again under its own key before anything new is sent.
        if (unconfirmedStart && !replacingUnconfirmed) {
            await replayPendingStart(unconfirmedStart, { reveal: true });
            return;
        }
        setPickNotice(null);
        if (isMultiShot) {
            if (multiPrompts.some((shot) => !shot.prompt.trim())) {
                setError('All shots must have a prompt');
                return;
            }
        } else if (!prompt.trim()) {
            setError('Please enter a prompt');
            return;
        }

        // Said beside Generate for as long as it holds, so nothing is set here.
        if (runHeld) return;

        // A mention of a remix's empty box held the run above; any other unknown one is refused here.
        if (!currentIsMultiShot && unknownElementMentions.length > 0) {
            setError(`Unknown element mention${unknownElementMentions.length > 1 ? 's' : ''}: ${unknownElementMentions.join(', ')}`);
            return;
        }

        const unknownShotMentions = multiShotSlotMentions.other;
        if (currentIsMultiShot && unknownShotMentions.length > 0) {
            setError(`Unknown element mention${unknownShotMentions.length > 1 ? 's' : ''}: ${unknownShotMentions.join(', ')}`);
            return;
        }

        if (!currentIsMultiShot && hasInactiveElementMentions) {
            setError(`${videoModel.displayName} cannot use ${standbyElementMentions.join(', ')}. Remove ${standbyElementMentions.length > 1 ? 'them' : 'it'} from the prompt, or pick a model that takes reusable references.`);
            return;
        }

        if (isKlingVideoModel && klingVideoElements.length > KLING_VIDEO_ELEMENT_LIMIT) {
            setError(`Kling 3.0 Video supports up to ${KLING_VIDEO_ELEMENT_LIMIT} video elements.`);
            return;
        }

        if (klingSubjectsActive) {
            const { maxNamed, imagesPerSubject } = affordances.subjects;
            if (klingSubjects.length > maxNamed) {
                setError(`${videoModel.displayName} supports up to ${maxNamed} named subjects per run.`);
                return;
            }
            const invalidSubject = klingSubjects.find((subject) =>
                subject.images.length < imagesPerSubject.min || subject.images.length > imagesPerSubject.max);
            if (invalidSubject) {
                setError(`${invalidSubject.displayName || 'Each subject'} needs ${imagesPerSubject.min}–${imagesPerSubject.max} images of the same subject.`);
                return;
            }
            if (frameReferenceCount > 0 || (activeReferenceMode === 'elements' && hasReferenceAttachment)) {
                setError('Named subjects replace frames and reference images for this run — remove one or the other.');
                return;
            }
        }

        if (supportsMultimodalReferences && activeReferenceMode === 'elements' && runReferenceVideos.length > referenceVideoLimit) {
            setError(`${videoModel.displayName} supports up to ${referenceVideoLimit} reference videos per run.`);
            return;
        }

        if (supportsMultimodalReferences && activeReferenceMode === 'elements' && runReferenceAudios.length > referenceAudioLimit) {
            setError(`${videoModel.displayName} supports up to ${referenceAudioLimit} reference audio file${referenceAudioLimit === 1 ? '' : 's'} per run.`);
            return;
        }

        if (isWanVideoModel && activeReferenceMode === 'elements' && runElements.length + runReferenceVideos.length + runReferenceAudios.length > 5) {
            setError('Wan 2.7 supports up to 5 reusable image, video, and audio references in total.');
            return;
        }

        if (isGeminiOmniVideoModel && activeReferenceMode === 'elements' && runElements.length + (runReferenceVideos.length * 2) > 7) {
            setError('Gemini Omni supports seven reference slots; a video uses two slots.');
            return;
        }
        if (isGeminiOmniVideoModel && preparedAudioIds.length > 3) {
            setError('Gemini Omni supports up to 3 prepared voice references.');
            return;
        }
        if (isGeminiOmniVideoModel && characterIds.length > 3) {
            setError('Gemini Omni supports up to 3 prepared character references.');
            return;
        }
        if (isGeminiOmniVideoModel && activeReferenceMode === 'elements' && runElements.length + (runReferenceVideos.length * 2) + characterIds.length > 7) {
            setError('Gemini Omni supports seven reference slots; videos use two and characters use one.');
            return;
        }

        if (startFrameRequired && activeReferenceMode === 'frames' && !startImageFile && !startImageUrl) {
            // A model that also takes reference pictures (Vidu Q4) can start from those instead.
            setError(affordances.elements.enabled
                ? `${videoModel.displayName} needs a start frame or a reference picture.`
                : `${videoModel.displayName} needs a start image to animate.`);
            return;
        }

        // Combined reference-clip budget comes from the descriptor constraint, so the
        // pre-submit check and the server quote enforce the same number with the same
        // copy. The previous hardcoded 15 kept blocking Seedance 2.5 after its budget
        // grew to 30 seconds.
        const combinedDurationConstraint = affordances.activeConstraints.find(
            (constraint) => constraint.type === 'combined-duration',
        );
        if (combinedDurationConstraint) {
            const knownReferenceVideoDuration = runReferenceVideos.reduce((total, reference) => {
                return total + (typeof reference.durationSeconds === 'number' ? reference.durationSeconds : 0);
            }, 0);
            if (knownReferenceVideoDuration > combinedDurationConstraint.max) {
                setError(combinedDurationConstraint.message);
                return;
            }
        }

        if (currentIsMultiShot) {
            const nextWarnings = multiPrompts.reduce<Record<string, PromptEnhancementWarning[]>>((acc, shot, index) => {
                const inspection = inspectPromptQuality({
                    medium: 'video',
                    selectedModel,
                    prompt: shot.prompt,
                    context: buildShotPromptQualityContext(shot, index),
                });
                acc[shot.id] = inspection.warnings;
                return acc;
            }, {});
            setMultiPromptQualityWarnings(nextWarnings);

            const blockingWarning = Object.values(nextWarnings)
                .flat()
                .find((warning) => warning.severity === 'blocking');
            if (blockingWarning) {
                setError(blockingWarning.message);
                return;
            }
        } else {
            const inspection = inspectPromptQuality({
                medium: 'video',
                selectedModel,
                prompt,
                context: buildSinglePromptQualityContext(),
            });
            setPromptQualityWarnings(inspection.warnings);

            const blockingWarning = inspection.warnings.find((warning) => warning.severity === 'blocking');
            if (blockingWarning) {
                setError(blockingWarning.message);
                return;
            }
        }

        if (isVisitor) {
            // Signed out: the sign-up comes back here, on this page's own link, with the
            // draft saved, and nothing runs until Generate is pressed again.
            await openSignUp();
            return;
        }

        // Held from here, so a second click while the session is read sends nothing.
        const idempotencyKey = createGenerationIdempotencyKey('video');
        activeGenerationRequestKeyRef.current = idempotencyKey;
        activeRunLookupRef.current?.abort();

        // A newer build was deployed since this page loaded. The run is not sent from the
        // old one: the draft is saved and the page reloads onto the new build.
        if (newBuildAvailable) {
            await reloadPage();
            activeGenerationRequestKeyRef.current = null;
            return;
        }

        // The run takes the canvas at the press, before the session is read, as the image
        // creator's does: a finished result's publish form goes with it, so no publish can
        // start while the session read is awaited (Generate waits for one already sent).
        setIsGenerating(true);
        setError(null);
        setRunFailure(null);
        setCreditRefusal(null);
        setOutputVideo(null);
        setLatestGenerationId(null);
        setRunShape({
            aspectRatio: currentAspectRatio,
            label: `${videoModel.displayName} · ${settingsSummary}`,
            prompt: currentIsMultiShot ? shotsPrompt(multiPrompts) : prompt.trim() || null,
            cost: estimatedCost,
            answered: false,
        });
        const startedAtMs = getCurrentTimestampMs();
        const estimatedTotalMs = estimatedGenerationTotalMs;
        setGenerationTiming(createLocalGenerationTiming({
            kind: 'video',
            phaseLabel: 'Preparing inputs',
            startedAtMs,
            estimatedTotalMs,
        }));

        const { data: { session: activeSession } } = await supabase.auth.getSession();
        if (!activeSession) {
            // The session lapsed since the page opened: back here after signing in, on this
            // page's own link, with the draft saved under the account it belongs to.
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
            setGenerationTiming(null);
            // A page that has gone sends no one to sign in.
            if (unmountSignal.current.aborted) return;
            await saveTextDraftNow();
            router.push(`/login?returnUrl=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`);
            return;
        }
        // The press is the form's account's: under a session another account has taken since
        // (signed in from another tab, before the page has heard), nothing goes up or out.
        if (formAccount && activeSession.user.id !== formAccount) {
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
            setGenerationTiming(null);
            return;
        }
        // A page that is only left goes on with its press; another owner's form in its place stops it.
        const press: TemporaryMediaUploadOptions = { userId: activeSession.user.id, signal: form.replaced };

        // A prepared Seedance asset goes as its id beside the file's own link: the server
        // measures the link and gives the provider the id. One still processing, or one
        // that failed, would fail at the provider after the credits were held.
        const preparedAssetId = (asset: SeedanceAssetMetadata) => {
            const assetId = asset.assetId?.trim();
            return isSeedance2Family && asset.status === 'active' && assetId ? assetId : null;
        };

        let attempt: PendingWebStart | null = null;
        try {
            // The run is posted from the inputs its price was quoted from (`runInputs`), each
            // made into what the server is sent once its file is up. One that was priced
            // and not made fails the run here rather than being left out of it.
            const sent = new Map<PageVideoRunInput, CatalogGenerationInputAsset>();
            const send = (input: PageVideoRunInput, asset: Omit<CatalogGenerationInputAsset, 'slot' | 'kind'>) => {
                sent.set(input, { slot: input.slot, kind: input.kind, ...asset });
            };
            const planned = <Slot extends PageVideoRunInput['slot']>(slot: Slot) => runInputs.filter(
                (input): input is Extract<PageVideoRunInput, { slot: Slot }> => input.slot === slot,
            );
            let nextStartFrameDescriptor = startFrameDescriptor;
            let nextEndFrameDescriptor = endFrameDescriptor;

            const imageReferenceInputs = planned('imageReferences');
            if (imageReferenceInputs.length > 0) {
                setGenerationTiming(createLocalGenerationTiming({
                    kind: 'video',
                    phaseLabel: imageReferenceInputs.length === 1 ? 'Uploading 1 image reference' : `Uploading ${imageReferenceInputs.length} image references`,
                    startedAtMs,
                    estimatedTotalMs,
                }));

                const preparedElements = await landedUploads(
                    imageReferenceInputs.map((input) => ensureUploadedElement(input.element, press)),
                    press,
                    (landed) => commitElements(withStagedUploads(elementsRef.current, landed)),
                );
                preparedElements.forEach((preparedElement, index) => {
                    const imageUrl = preparedElement.providerUrl || preparedElement.previewUrl;
                    if (!imageUrl) {
                        throw new Error(`Missing media for ${preparedElement.displayName}`);
                    }
                    send(imageReferenceInputs[index], {
                        url: imageUrl,
                        assetId: preparedAssetId(preparedElement.seedanceAsset),
                        label: preparedElement.displayName,
                        handle: preparedElement.handle,
                        storagePath: preparedElement.storagePath ?? null,
                        sourceGenerationId: preparedElement.sourceGenerationId ?? null,
                    });
                });
            }

            const referenceVideoInputs = planned('videoReferences');
            if (referenceVideoInputs.length > 0) {
                setGenerationTiming(createLocalGenerationTiming({
                    kind: 'video',
                    phaseLabel: referenceVideoInputs.length === 1 ? 'Uploading 1 reference video' : `Uploading ${referenceVideoInputs.length} reference videos`,
                    startedAtMs,
                    estimatedTotalMs,
                }));
                const preparedReferences = await landedUploads(
                    referenceVideoInputs.map((input) => ensureUploadedReference(input.reference, 'Video', press)),
                    press,
                    (landed) => commitReferenceVideos(withStagedUploads(referenceVideosRef.current, landed)),
                );
                preparedReferences.forEach((preparedReference, index) => {
                    const sourceUrl = preparedReference.providerUrl || preparedReference.previewUrl;
                    if (!sourceUrl) {
                        throw new Error(`Missing media for ${preparedReference.displayName}`);
                    }
                    const input = referenceVideoInputs[index];
                    send(input, {
                        url: sourceUrl,
                        assetId: preparedAssetId(preparedReference.seedanceAsset),
                        label: preparedReference.displayName,
                        ...(clipsTakeNames ? { handle: preparedReference.handle } : {}),
                        durationSeconds: input.durationSeconds,
                        storagePath: preparedReference.storagePath ?? null,
                        sourceGenerationId: preparedReference.sourceGenerationId ?? null,
                    });
                });
            }

            const referenceAudioInputs = planned('audioReferences');
            if (referenceAudioInputs.length > 0) {
                setGenerationTiming(createLocalGenerationTiming({
                    kind: 'video',
                    phaseLabel: referenceAudioInputs.length === 1 ? 'Uploading 1 reference audio clip' : `Uploading ${referenceAudioInputs.length} reference audio clips`,
                    startedAtMs,
                    estimatedTotalMs,
                }));
                const preparedReferences = await landedUploads(
                    referenceAudioInputs.map((input) => ensureUploadedReference(input.reference, 'Audio', press)),
                    press,
                    (landed) => commitReferenceAudios(withStagedUploads(referenceAudiosRef.current, landed)),
                );
                preparedReferences.forEach((preparedReference, index) => {
                    const sourceUrl = preparedReference.providerUrl || preparedReference.previewUrl;
                    if (!sourceUrl) {
                        throw new Error(`Missing media for ${preparedReference.displayName}`);
                    }
                    const input = referenceAudioInputs[index];
                    send(input, {
                        url: sourceUrl,
                        assetId: preparedAssetId(preparedReference.seedanceAsset),
                        label: preparedReference.displayName,
                        ...(tracksTakeNames ? { handle: preparedReference.handle } : {}),
                        durationSeconds: input.durationSeconds,
                        storagePath: preparedReference.storagePath ?? null,
                        sourceGenerationId: preparedReference.sourceGenerationId ?? null,
                    });
                });
            }

            const videoElementInputs = planned('videoElements');
            if (videoElementInputs.length > 0) {
                setGenerationTiming(createLocalGenerationTiming({
                    kind: 'video',
                    phaseLabel: videoElementInputs.length === 1 ? 'Uploading 1 Kling video element' : `Uploading ${videoElementInputs.length} Kling video elements`,
                    startedAtMs,
                    estimatedTotalMs,
                }));

                const uploadedKlingElements = await landedUploads(videoElementInputs.map(async ({ element }) => {
                    const preparedElement = await ensureUploadedKlingVideoElement(element, press);
                    const sourceUrl = preparedElement.providerUrl || preparedElement.previewUrl;
                    if (!sourceUrl) {
                        throw new Error(`Missing media for ${element.displayName}`);
                    }

                    return {
                        ...preparedElement,
                        requestUrl: preparedElement.storagePath || sourceUrl,
                    };
                }), press, (landed) => commitKlingVideoElements(withStagedUploads(klingVideoElementsRef.current, landed)));
                uploadedKlingElements.forEach((element, index) => {
                    send(videoElementInputs[index], {
                        url: element.requestUrl,
                        label: element.displayName,
                        handle: element.handle,
                        storagePath: element.storagePath ?? null,
                        sourceGenerationId: element.sourceGenerationId ?? null,
                    });
                });
            }

            const subjectImageInputs = planned('subjectImages');
            if (subjectImageInputs.length > 0) {
                setGenerationTiming(createLocalGenerationTiming({
                    kind: 'video',
                    phaseLabel: subjectImageInputs.length === 1 ? 'Uploading 1 subject image' : `Uploading ${subjectImageInputs.length} subject images`,
                    startedAtMs,
                    estimatedTotalMs,
                }));
                const uploadedImages = new Map<KlingSubjectImageDraft, KlingSubjectImageDraft>();
                for (const input of subjectImageInputs) {
                    const { image, subject } = input;
                    let remoteUrl = image.remoteUrl;
                    let storagePath = image.storagePath;
                    let staged = image.staged ?? null;
                    // A picture of the creator's own is staged; a remix's is the file the run kept.
                    if (image.file) {
                        staged = await stageReferenceFile(image.file, image.staged, press);
                        remoteUrl = staged.signedUrl;
                        storagePath = staged.storagePath;
                    }
                    if (!remoteUrl && !storagePath) {
                        throw new Error(`Missing media for ${subject.displayName}`);
                    }
                    uploadedImages.set(image, { ...image, remoteUrl, storagePath, staged });
                    send(input, {
                        url: storagePath || remoteUrl!,
                        label: subject.displayName,
                        handle: subject.handle,
                        storagePath: storagePath ?? null,
                        sourceGenerationId: null,
                    });
                }
                // Keep the uploaded URLs so a retry does not re-upload the set: on the subjects the
                // form holds now, as each list above.
                commitKlingSubjects(klingSubjectsRef.current.map((subject) => ({
                    ...subject,
                    images: subject.images.map((image) => uploadedImages.get(image) ?? image),
                })));
            }

            const [startFrameInput] = planned('startFrame');
            if (startFrameInput) {
                let startUrl = startImageUrl;
                if (startImageFile) {
                    setGenerationTiming(createLocalGenerationTiming({
                        kind: 'video',
                        phaseLabel: 'Uploading start frame',
                        startedAtMs,
                        estimatedTotalMs,
                    }));
                    const staged = await stageReferenceFile(
                        startImageFile,
                        startFrameStaged?.file === startImageFile ? startFrameStaged.staged : null,
                        press,
                    );
                    setStartFrameStaged({ file: startImageFile, staged });
                    startUrl = staged.signedUrl;
                    nextStartFrameDescriptor = {
                        kind: 'image',
                        label: 'Start frame',
                        storagePath: staged.storagePath,
                        sourceGenerationId: null,
                    };
                }
                if (!startUrl) {
                    throw new Error('Missing media for Start frame');
                }
                send(startFrameInput, {
                    url: startUrl,
                    label: nextStartFrameDescriptor?.label ?? 'Start frame',
                    storagePath: nextStartFrameDescriptor?.storagePath ?? null,
                    sourceGenerationId: nextStartFrameDescriptor?.sourceGenerationId ?? null,
                });
            }

            const [endFrameInput] = planned('endFrame');
            if (endFrameInput) {
                let endUrl = endImageUrl;
                if (endImageFile) {
                    setGenerationTiming(createLocalGenerationTiming({
                        kind: 'video',
                        phaseLabel: 'Uploading end frame',
                        startedAtMs,
                        estimatedTotalMs,
                    }));
                    const staged = await stageReferenceFile(
                        endImageFile,
                        endFrameStaged?.file === endImageFile ? endFrameStaged.staged : null,
                        press,
                    );
                    setEndFrameStaged({ file: endImageFile, staged });
                    endUrl = staged.signedUrl;
                    nextEndFrameDescriptor = {
                        kind: 'image',
                        label: 'End frame',
                        storagePath: staged.storagePath,
                        sourceGenerationId: null,
                    };
                }
                if (!endUrl) {
                    throw new Error('Missing media for End frame');
                }
                send(endFrameInput, {
                    url: endUrl,
                    label: nextEndFrameDescriptor?.label ?? 'End frame',
                    storagePath: nextEndFrameDescriptor?.storagePath ?? null,
                    sourceGenerationId: nextEndFrameDescriptor?.sourceGenerationId ?? null,
                });
            }

            for (const input of runInputs) {
                if (input.slot === 'preparedVoices' || input.slot === 'characters') {
                    send(input, { assetId: input.assetId });
                }
            }

            // The price on Generate goes with the run when it is this run's own quote.
            const payload = webCatalogStartRequest({
                kind: 'video',
                modelId: selectedModel,
                prompt: prompt.trim(),
                shots: currentIsMultiShot
                    ? multiPrompts.map((shot) => ({
                        prompt: shot.prompt,
                        duration: Math.max(1, Math.round(shot.duration)),
                    }))
                    : [],
                settings: runSettings,
                inputs: runInputs.map((input) => {
                    const asset = sent.get(input);
                    if (!asset) {
                        throw new Error(`Missing media for ${input.slot}`);
                    }
                    return asset;
                }),
                ...(remixId ? { sourceGenerationId: remixId } : {}),
                ...remixSourcePostField(remixId, remixPostId),
                catalogRevision: modelCatalog.catalog?.revision ?? '',
            }, quoteState);

            attempt = {
                version: 1,
                tool: 'video',
                idempotencyKey,
                body: payload,
                catalogRevision: payload.catalogRevision,
                createdAt: new Date().toISOString(),
                userId: activeSession.user.id,
            };
        } catch (prepareError) {
            // An upload the press gave up, for the creator going or for another account's
            // session, is no failure of the creator's to show.
            if (!isUploadCancelledError(prepareError)) {
                setError(prepareError instanceof Error ? prepareError.message : 'Something went wrong');
            }
            setGenerationTiming(null);
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
            return;
        }

        try {
            setGenerationTiming(createLocalGenerationTiming({
                kind: 'video',
                phaseLabel: 'Submitting video run',
                startedAtMs,
                estimatedTotalMs,
            }));
            await sendStartAndFollow(attempt, startedAtMs, estimatedTotalMs, { reveal: true });
        } finally {
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
        }
    };

    // The creator's own choice to stop waiting, priced on its button: the unanswered
    // start may yet have started, so this can be a second run.
    const startNewRunInstead = () => {
        clearPendingWebStart('video');
        setUnconfirmedStart(null);
        void handleGenerate({ replacingUnconfirmed: true });
    };

    // Past the model's limit a picture is kept, not sent (the run waits until it fits): its tile
    // and its details say which ones, as the app keeps them apart.
    const elementNotSentNote = (index: number) => (canUseVideoElements && modelCatalog.detailsReady && index >= videoElementSupport.maxElements
        ? `Not sent: ${videoModel.displayName} takes ${videoElementSupport.maxElements}`
        : undefined);
    // The reference opened with its details: a picture has a name and a handle, and so has a clip
    // where the model takes it under one. Each has Replace and Remove; Remove asks with the preview put away, so
    // the question is the one dialog up, and kept, the preview opens again.
    const removeFromDetails = (request: (id: string) => Promise<boolean>, target: NonNullable<typeof referenceDetails>) => {
        setReferenceDetails(null);
        void request(target.id).then((removed) => {
            if (!removed) setReferenceDetails(target);
        });
    };
    const detailsView = (() => {
        if (!referenceDetails) return null;
        const target = referenceDetails;
        if (target.kind === 'element') {
            const index = elements.findIndex((element) => element.id === target.id);
            const element = elements[index];
            if (!element) return null;
            return {
                mediaType: 'image' as const,
                src: element.previewUrl,
                alt: element.displayName,
                footer: (
                    <CreatorReferenceDetails
                        accent="video"
                        name={{
                            displayName: element.displayName,
                            draft: elementNames.drafts[element.id],
                            placeholder: 'Reference name',
                            onChange: (value) => handleElementDraftChange(element.id, value),
                            onCommit: () => void commitElementDraft(element.id),
                            onCancel: () => elementNames.dropDraft(element.id),
                        }}
                        insert={{
                            handle: element.handle,
                            handleClassName: HANDLE_CLASSES.image,
                            onInsert: () => {
                                setReferenceDetails(null);
                                handleInsertElementHandle(element.handle);
                            },
                        }}
                        replace={{ accept: 'image/*', keeps: element.handle, onFile: (file) => void replaceElement(element.id, file) }}
                        onRemove={() => removeFromDetails(requestRemoveElement, target)}
                        note={elementNotSentNote(index)}
                    />
                ),
            };
        }
        if (target.kind === 'klingVideo') {
            const element = klingVideoElements.find((candidate) => candidate.id === target.id);
            if (!element) return null;
            return {
                mediaType: 'video' as const,
                src: element.previewUrl || element.providerUrl,
                alt: element.displayName,
                footer: (
                    <CreatorReferenceDetails
                        accent="video"
                        name={{
                            displayName: element.displayName,
                            draft: klingVideoNames.drafts[element.id],
                            placeholder: 'Reference name',
                            onChange: (value) => handleKlingVideoDraftChange(element.id, value),
                            onCommit: () => void commitKlingVideoDraft(element.id),
                            onCancel: () => klingVideoNames.dropDraft(element.id),
                        }}
                        insert={{
                            handle: element.handle,
                            handleClassName: HANDLE_CLASSES.video,
                            onInsert: () => {
                                setReferenceDetails(null);
                                handleInsertKlingVideoHandle(element.handle);
                            },
                        }}
                        replace={{ accept: 'video/*', keeps: element.handle, onFile: (file) => void replaceKlingVideoElement(element.id, file) }}
                        onRemove={() => removeFromDetails(requestRemoveKlingVideoElement, target)}
                    />
                ),
            };
        }
        const reference = referenceVideos.find((candidate) => candidate.id === target.id);
        if (!reference) return null;
        return {
            mediaType: 'video' as const,
            src: reference.previewUrl || reference.providerUrl,
            alt: reference.displayName,
            footer: (
                <CreatorReferenceDetails
                    accent="video"
                    name={clipsTakeNames ? {
                        displayName: reference.displayName,
                        draft: mediaReferenceNames.drafts[reference.id],
                        placeholder: 'Reference name',
                        onChange: (value) => mediaReferenceNames.setDraft(reference.id, value),
                        onCommit: () => void commitMediaReferenceDraft('video', reference.id),
                        onCancel: () => mediaReferenceNames.dropDraft(reference.id),
                    } : undefined}
                    insert={clipsTakeNames ? {
                        handle: reference.handle,
                        handleClassName: HANDLE_CLASSES.video,
                        onInsert: () => {
                            setReferenceDetails(null);
                            handleInsertPromptHandle(reference.handle);
                        },
                    } : undefined}
                    replace={{
                        accept: 'video/*',
                        keeps: clipsTakeNames ? reference.handle : undefined,
                        onFile: (file) => void replaceMediaReference('video', reference.id, file),
                    }}
                    onRemove={() => removeFromDetails(requestRemoveReferenceVideo, target)}
                    note={reference.id === layoutClip?.id ? (
                        <span className="flex flex-col gap-1.5">
                            <CreatorLayoutBadge inline>{LAYOUT_REFERENCE_WORDS.badge}</CreatorLayoutBadge>
                            {layoutNoteLines[0]}
                        </span>
                    ) : undefined}
                />
            ),
        };
    })();

    // What the run leaves out because the model has no slot for it, with a way to take
    // each off: the standby card used to say they were kept and offer no means to remove them.
    const standbyReferences: Array<{ kind: 'image' | 'video' | 'audio'; id: string; displayName: string; onRemove: () => void }> = [
        ...(showSavedElementNotice
            ? elements.map((element) => ({ kind: 'image' as const, id: element.id, displayName: element.displayName, onRemove: () => void requestRemoveElement(element.id) }))
            : []),
        ...(affordances.carries.videos
            ? []
            : referenceVideos.map((reference) => ({ kind: 'video' as const, id: reference.id, displayName: reference.displayName, onRemove: () => void requestRemoveReferenceVideo(reference.id) }))),
        ...(affordances.carries.audios
            ? []
            : referenceAudios.map((reference) => ({ kind: 'audio' as const, id: reference.id, displayName: reference.displayName, onRemove: () => void requestRemoveReferenceAudio(reference.id) }))),
    ];

    // A read that failed, said with Try again; else what the restore could not bring back.
    const remixWarning = remixRead.failureWarning ?? remixRestoreWarning;
    // A remix's own clip as a reference, where the model takes clips and has room for it, or holds it already.
    const usingOriginalResult = referenceVideos.some((reference) => isRemixResultReference(reference, remixId));
    const offersOriginalResult = Boolean(remixId && remixVideoUrl) && referenceVideoLimit > 0
        && (usingOriginalResult || referenceVideos.length < referenceVideoLimit);

    // The references' rows, one for each kind the model takes, with how many of it the run holds
    // and takes: pictures where the model takes image references outside a multi-shot run, then
    // clips and tracks where it takes them.
    const imageReferenceKind: CreatorReferenceKind | null = showElementEditor ? {
        railLabel: 'Images',
        hint: 'Pictures of people or products, used by @handle',
        accept: 'image/*',
        count: elements.length,
        limit: videoElementSupport.maxElements,
        onFiles: (files) => void processElementFiles(files),
    } : null;
    const videoReferenceKind: CreatorReferenceKind | null = referenceVideoLimit > 0 ? {
        railLabel: 'Video',
        hint: clipsTakeNames ? 'Short clips for motion and framing, used by @handle' : 'Short clips for motion and framing',
        accept: 'video/*',
        count: referenceVideos.length,
        limit: referenceVideoLimit,
        onFiles: (files) => void processReferenceVideoFiles(files),
    } : null;
    const audioReferenceKind: CreatorReferenceKind | null = referenceAudioLimit > 0 ? {
        railLabel: 'Audio',
        hint: tracksTakeNames ? 'Clips for beat, voice or dialogue timing, used by @handle' : 'Clips for beat, voice or dialogue timing',
        accept: 'audio/*',
        count: referenceAudios.length,
        limit: referenceAudioLimit,
        onFiles: (files) => void processReferenceAudioFiles(files),
    } : null;

    // The line under the inputs' switch, and a frame's slot: the start image's shows on either
    // side of Wan 2.7 (its reference endpoint takes a first frame beside the references).
    const inputsHint = videoInputsHint({
        view: inputView,
        sides: inputSides,
        model: videoModel.displayName,
        held: heldInputs,
        remixPictures: runElements.filter((element) => element.restoredFromRemix).length,
        subjectsHeld: klingSubjectsActive,
    });
    const renderFrameSlot = (frame: VideoFrame, hint?: string) => {
        const title = frame === 'start' ? 'Start image' : 'End image';
        const src = frame === 'start' ? startImageUrl : endImageUrl;
        const setDragging = frame === 'start' ? setIsDraggingStart : setIsDraggingEnd;
        // The frame a remix was not given: its box names it and asks for the remixer's own.
        const [remixSlot] = shownSlotsOf(frame === 'start' ? 'start_frame' : 'end_frame');
        return (
            <CreatorUploadSlot
                accent="video"
                title={title}
                hint={hint}
                status={frame === 'start' && startFrameRequired ? 'required' : 'optional'}
                height="frame"
                mediaType="image"
                src={src}
                alt={title}
                previewHint="Preview"
                icon={ImagePlus}
                emptyLabel="Add"
                remixSlot={remixSlot ? { title: remixSlot.title, action: remixSlot.action } : null}
                input={{
                    id: `video-${frame}-frame-input`,
                    accept: 'image/*',
                    // The tile reads "Add" beside its heading; the field says which frame it adds.
                    'aria-label': frame === 'start' ? 'Add a start image' : 'Add an end image',
                    onChange: (event) => handleImageUpload(event, frame),
                }}
                onPreview={() => {
                    if (src) setUploadPreview({ type: 'image', src, alt: title, title });
                }}
                onRemove={() => void clearImage(frame)}
                dragging={frame === 'start' ? isDraggingStart : isDraggingEnd}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={(event) => { event.preventDefault(); setDragging(false); }}
                onDrop={(event) => handleImageDrop(event, frame)}
            />
        );
    };

    // Where the run is, as the canvas says it (read before the sign-in check below returns early,
    // as every hook is): what it shows of the run goes to the shell's run toasts, which would only
    // say its end again, over Publish.
    const canvasPhase = creatorCanvasPhase({ hasResult: Boolean(outputVideo), isGenerating, isBackgroundProcessing, hasFailure: runFailure !== null });
    useAnnounceRunOnPage(latestGenerationId, creatorCanvasFollowsRun(canvasPhase), creatorCanvasSettledStatus(canvasPhase));

    if (isLoadingUser) {
        return (
            <div className="ui-page min-h-screen text-[var(--ui-text-primary)] flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-zinc-500" />
            </div>
        );
    }
    const backgroundProcessingCopy = getBackgroundProcessingCopy('video');
    const backgroundTiming = generationTiming ? freezeGenerationTiming(generationTiming, nowMs) : null;
    const backgroundTimingLabel = backgroundTiming ? getGenerationTimingSummaryLabel(backgroundTiming, nowMs) : null;

    // The run's own prompt, not the form's: the form may hold the next run's by now.
    const runPrompt = runShape?.prompt ?? null;

    // The canvas says where the run is (the artboards Main, Generating, Failed and Result),
    // and its chip what the run is and holds.
    const canvasTitle = creatorCanvasTitle(canvasPhase, { making: 'Making your video', waiting: 'Your video' });
    const canvasChip = creatorCanvasChip(canvasPhase, runShape?.label, runShape?.cost);
    const showsEmptyCanvas = canvasPhase === 'empty';
    const showsRunFailure = canvasPhase === 'failed';
    // What the run needs, as the column's cards ask for it.
    const emptyCanvasHint = currentIsMultiShot
        ? 'Write each shot, then Generate.'
        : klingSubjectsActive
            ? 'Write a prompt that names your subjects, then Generate.'
            : inputView.side === 'references'
                // A model with no run from text alone (Vidu Q4) needs a picture on this side.
                ? startFrameRequired && runElements.length === 0
                    ? 'Add a reference picture and write a prompt, then Generate.'
                    : 'Write a prompt, add references if you like, then Generate.'
                : startFrameRequired
                    ? startImageUrl || startImageFile
                        ? 'Write a prompt, then Generate.'
                        : 'Add a start frame and write a prompt, then Generate.'
                    : 'Write a prompt, add frames if you like, then Generate.';

    const isAwaitingStartCheck = Boolean(unconfirmedStart) && !isGenerating;
    // Said until a reference is added or another taken off.
    const shownRemovedNotice = removedNotice && removedNotice.left === referenceCount ? removedNotice.text : null;
    // What stops or explains a run, said just above the bar. Progress is drawn on the
    // canvas; a run in the background is named here too, beside Generate.
    const runStatus = isGenerating ? null : isBackgroundProcessing ? (
        <CreatorBackgroundRunLine title={backgroundProcessingCopy.title} />
    ) : unconfirmedStart ? (
        <CreatorPendingStartNotice
            message={START_UNCONFIRMED_MESSAGE}
            costLabel={quoteUi.costLabel}
            hasPrice={estimatedCost !== null}
            disabled={quotePending || runHeld}
            onStartNew={startNewRunInstead}
        />
    ) : pickNotice ? (
        <p className="text-amber-200 [overflow-wrap:anywhere]">{pickNotice}</p>
    ) : referenceLimitMessage ? (
        <p className="text-red-400">{referenceLimitMessage}</p>
    ) : promptLimitMessage ? (
        <p className="text-red-400">{promptLimitMessage}</p>
    ) : quoteState.pageOutOfDate ? (
        // In place of the start's refusal it stands for.
        <StudioOutOfDatePageNotice
            isRemix={Boolean(remixId)}
            reloadDidNotHelp={reloadBroughtBackThisBuild()}
            onReload={() => void reloadPage()}
        />
    ) : error ? (
        // The error can name a handle, and can print a subject's name or whatever the
        // server answered. A handle gets its own box; any other word that no line can
        // hold breaks where the line ends. A price that could not be read since (asked
        // again after `cost_changed`, say) keeps its Retry under the error: Generate
        // waits for a price.
        <div className="space-y-2">
            <p className="text-red-400 [overflow-wrap:anywhere]">
                <StudioElementHandleText text={error} />
            </p>
            {quoteRetry}
        </div>
    ) : quoteState.status === 'error' ? (
        quoteRetry
    ) : shownRemovedNotice ? (
        // Heard through the page's own status line below, which is always there.
        <p className="text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{shownRemovedNotice}</p>
    ) : null;
    // A remix short of its original lands here too: it says what the original costs, with
    // Top up in Generate's place, and the run stays the original's (owner, 2026-11-01).
    const topUpNotice = showTopUp && !isAwaitingStartCheck && !isGenerating ? (
        <CreatorTopUpNotice cost={affordCost} balance={userCredits} message={creditRefusal?.message ?? null} />
    ) : null;
    // A line of its own, so no other status (a pick's notice, an unanswered start) hides why
    // Generate is off. It names the clip as the creator named it, which can be a word no line holds.
    const shortInputLine = shortInputMessage && !isGenerating ? (
        <p className="text-red-400 [overflow-wrap:anywhere]">{shortInputMessage}</p>
    ) : null;
    // The same for a mention of a remix's empty box, which a shot's words make too.
    const heldSlotsLine = heldSlotsMessage && !isGenerating ? (
        <p className="text-red-400 [overflow-wrap:anywhere]"><StudioElementHandleText text={heldSlotsMessage} /></p>
    ) : null;
    const barStatus = topUpNotice || runStatus || shortInputLine || heldSlotsLine ? (
        <div className="space-y-3">
            {topUpNotice}
            {runStatus}
            {shortInputLine}
            {heldSlotsLine}
        </div>
    ) : null;

    // A remix keeps no draft: its top-ups tell Pricing the remix, to bring the creator back to it.
    const topUpHref = remixId ? buildRemixTopUpHref('video', remixId, remixPostId) : undefined;
    // Check again goes through Generate's own path, which checks an unanswered start first.
    // A visitor's press needs no price: it checks the form, then asks for an account.
    const barAction = (
        <CreatorBarAction
            awaitingCheck={isAwaitingStartCheck}
            onCheckAgain={() => void handleGenerate()}
            showTopUp={showTopUp}
            topUpNeed={affordCost !== null && userCredits !== null ? { cost: affordCost, balance: userCredits } : null}
            topUpHref={topUpHref}
            isGenerating={isGenerating}
            disabled={(!isVisitor && quotePending) || runHeld || canvasPublish.inFlight}
            costLabel={quoteUi.costLabel}
            hasPrice={notedCost !== null}
            checkingPrice={quoteUi.checkingPrice}
            onGenerate={() => void handleGenerate()}
            signUp={isVisitor}
        />
    );
    const barNote = isVisitor ? (
        <CreatorVisitorNote welcomeCredits={visitorWelcomeCredits} cost={notedCost} />
    ) : userCredits !== null ? (
        <CreatorBalanceNote balance={userCredits} cost={notedCost} />
    ) : undefined;

    // The settings, each option priced (owner, 2026-10-28): the run with that one option.
    const soundCosts = { on: optionPrice('sound', true), off: optionPrice('sound', false) };
    const soundPriceWords = soundCosts.on && soundCosts.off
        ? soundCosts.on.cost === soundCosts.off.cost
            ? `No extra cost on ${videoModel.displayName}`
            : `${soundCosts.on.cost > soundCosts.off.cost ? 'Adds' : 'Saves'} ${creditsWords(Math.abs(soundCosts.on.cost - soundCosts.off.cost))}`
        : 'Adds sound made for the scene.';
    const sliderPrice = optionPrice('duration', currentDuration);

    // A setting the creator chooses is theirs: a remix's original still loading leaves it.
    const chosenByHand = <T,>(field: VideoRemixField, set: (value: T) => void) => (value: T) => {
        remixRead.noteEdit(field);
        set(value);
    };
    const settingsPanel = (
        <div className="space-y-5">
            {videoModel.modeOptions.length > 0 ? (
                <CreatorSettingChoices
                    label={modeControlLabel}
                    options={videoModel.modeOptions.map((option) => option.value)}
                    optionLabel={(value) => videoModel.modeOptions.find((option) => option.value === value)?.label ?? value}
                    value={currentMode}
                    onChange={chosenByHand('mode', setMode)}
                    columns={videoModel.modeOptions.length === 2 ? 2 : 1}
                    accent="video"
                    optionPrice={(value) => optionPrice('mode', value)}
                />
            ) : null}

            {currentIsMultiShot ? (
                <p className="text-xs text-[var(--ui-text-faint)]">Each shot sets its own length: {totalDuration}s in all.</p>
            ) : lengthButtons ? (
                <CreatorSettingChoices
                    label="Length"
                    options={lengthOptions.map(String)}
                    optionLabel={(value) => `${value}s`}
                    value={String(currentDuration)}
                    onChange={chosenByHand('duration', (value: string) => setSingleDuration(Number(value)))}
                    columns={lengthOptions.length <= 3 ? choiceColumns(lengthOptions.length) : lengthOptions.length <= 12 ? 4 : 5}
                    accent="video"
                    optionPrice={(value) => optionPrice('duration', Number(value))}
                />
            ) : singleShotDurationRange ? (
                <div>
                    <div className="mb-2 flex items-baseline justify-between gap-3">
                        <label htmlFor="create-video-duration" className="text-xs font-bold text-[var(--ui-text-muted)]">Length</label>
                        <span className="text-xs font-bold tabular-nums text-[var(--ui-text-primary)]">
                            {currentDuration}s
                            {sliderPrice ? (
                                <span className={sliderPrice.over !== null ? 'text-amber-300' : 'text-[var(--ui-text-faint)]'}>
                                    {` · ${creditsWords(sliderPrice.cost)}`}
                                </span>
                            ) : null}
                        </span>
                    </div>
                    <input
                        id="create-video-duration"
                        type="range"
                        min={singleShotDurationRange.min}
                        max={singleShotDurationRange.max}
                        step="1"
                        value={currentDuration}
                        onChange={(event) => {
                            remixRead.noteEdit('duration');
                            setSingleDuration(Number(event.target.value));
                        }}
                        className={`ui-focus-ring w-full ${videoAccent.control}`}
                    />
                    <div className="mt-1 flex justify-between text-xs tabular-nums text-[var(--ui-text-faint)]">
                        <span>{singleShotDurationRange.min}s</span>
                        <span>{singleShotDurationRange.max}s</span>
                    </div>
                </div>
            ) : (
                <div className="flex items-baseline justify-between gap-3">
                    <p className="text-xs font-bold text-[var(--ui-text-muted)]">Length</p>
                    <p className="text-sm font-semibold tabular-nums text-[var(--ui-text-primary)]">{videoModel.durations[0]}s, fixed</p>
                </div>
            )}

            {videoModel.resolutions.length > 0 ? (
                <CreatorSettingChoices
                    label="Resolution"
                    hint={currentResolution === SEEDANCE_PREVIEW_RESOLUTION ? previewOptionHint(videoModel.id) : undefined}
                    options={videoModel.resolutions as readonly string[]}
                    optionLabel={(value) => catalogChoiceLabel(
                        catalogDescriptor,
                        'resolution',
                        value,
                        value === SEEDANCE_PREVIEW_RESOLUTION ? SEEDANCE_PREVIEW_WORDS.optionLabel : value,
                    )}
                    value={currentResolution}
                    onChange={chosenByHand('resolution', setResolution)}
                    columns={choiceColumns(videoModel.resolutions.length)}
                    accent="video"
                    optionPrice={(value) => optionPrice('resolution', value)}
                />
            ) : null}

            <CreatorSettingChoices
                label="Aspect ratio"
                hint={sameRatioPrice ? 'Same price for each' : undefined}
                options={videoModel.aspectRatios as readonly string[]}
                value={currentAspectRatio}
                onChange={chosenByHand('aspectRatio', setAspectRatio)}
                columns={choiceColumns(videoModel.aspectRatios.length)}
                accent="video"
                optionMark={aspectRatioMark}
                optionPrice={sameRatioPrice ? undefined : (value) => optionPrice('aspectRatio', value)}
            />

            {videoModel.supportsFixedLens ? (
                <CreatorSettingSwitch
                    label="Fixed lens"
                    description="Keeps the camera still for the whole shot."
                    checked={currentFixedLens}
                    onChange={chosenByHand('fixedLens', setFixedLens)}
                    accent="video"
                />
            ) : null}

            {videoModel.supportsSound ? (
                <CreatorSettingSwitch
                    label="Generated sound"
                    description={soundPriceWords}
                    checked={currentSound}
                    onChange={chosenByHand('sound', setSound)}
                    accent="video"
                />
            ) : null}

            <CatalogAdditionalControls
                appearance="panel"
                descriptor={catalogDescriptor}
                handledKeys={CATALOG_HANDLED_KEYS}
                settings={{ mode: currentMode, aspectRatio: currentAspectRatio, sound: currentSound, duration: totalDuration, resolution: currentResolution, fixedLens: currentFixedLens, isMultiShot: currentIsMultiShot, referenceMode: activeReferenceMode, ...additionalSettings.settings }}
                onChange={additionalSettings.onChange}
            />
        </div>
    );

    // Done (the artboard Result): the clip, its download, and the publish form beside it; Posted once it went.
    const videoDownload = outputVideo ? {
        href: resolvedOutputVideo?.outputUrl === outputVideo ? resolvedOutputVideo.url : outputVideo,
        fileName: 'generated-video.mp4',
        label: 'Download video',
        newTab: true,
    } : null;
    const nextRunCost = runShape?.cost ?? estimatedCost;
    const publishPanel = canvasPublish.panel && videoDownload ? (
        <CreatorPublishPanel
            key={canvasPublish.panel.generationId}
            {...canvasPublish.panel}
            sourceSurface="create-video"
            download={videoDownload}
            next={userCredits !== null ? (
                <CreatorPostedNext
                    balance={userCredits}
                    runCost={nextRunCost}
                    onMakeAnother={() => (promptTextareaRef.current ?? Object.values(multiShotTextareaRefs.current).find(Boolean))?.focus()}
                    topUpHref={topUpHref}
                />
            ) : null}
        />
    ) : null;

    // The model list's rows: each model's price at this run's settings, what it is for, and
    // what it keeps of the run's references (or, with none, its frames).
    const pickerRows: PickerModelRow[] = filteredVideoModelOptions.map((modelOption) => {
        const run = modelRuns.get(modelOption.id);
        const isSelected = modelOption.id === selectedModel;
        const tally = isSelected ? pageTally : run ? videoRunInputTally(run.inputs) : null;
        const keeps = !tally
            ? null
            : pageTally.references > 0
                ? referenceKeepWords(pageTally.references, tally.references)
                : referenceKeepWords(pageTally.frames, tally.frames, 'frame');
        return {
            id: modelOption.id,
            sortOrder: modelOption.sortOrder,
            recommended: modelOption.recommended,
            name: modelOption.displayName,
            word: modelOption.badge || null,
            description: modelOption.description,
            price: isSelected
                ? listedFromQuote(quoteState)
                : run
                    ? priceOf(run.quoteInput)
                    : { status: modelCatalog.error || modelCatalog.missingIds.includes(modelOption.id) ? 'unavailable' : 'pending' },
            summary: isSelected ? settingsSummaryShort : run?.summary ?? null,
            keeps,
        };
    });

    const cardHeadingClass = 'text-xs font-bold text-[var(--ui-text-muted)]';
    const cardCountClass = 'text-xs font-bold tabular-nums text-[var(--ui-text-faint)]';
    const standbyCardClass = 'rounded-ui-2xl border border-amber-500/20 bg-amber-500/10 p-4';
    const mentionHandleClass = (candidate: { kind: PromptMentionCandidate['kind'] }) => HANDLE_CLASSES[candidate.kind];
    /** A clip's or a track's name on its tile, where the model takes it under one. */
    const mediaReferenceNaming = (kind: 'video' | 'audio', reference: SeedanceMediaReferenceDraft) => ({
        accent: 'video' as const,
        draft: mediaReferenceNames.drafts[reference.id],
        placeholder: kind === 'video' ? 'Rename clip' : 'Rename track',
        onChange: (value: string) => mediaReferenceNames.setDraft(reference.id, value),
        onCommit: () => void commitMediaReferenceDraft(kind, reference.id),
        onCancel: () => mediaReferenceNames.dropDraft(reference.id),
        handle: reference.handle,
        handleClassName: HANDLE_CLASSES[kind],
        onInsert: () => handleInsertPromptHandle(reference.handle),
    });

    return (
        <div className="ui-page ui-page-ambient min-h-screen py-4 text-[var(--ui-text-primary)] sm:py-6 font-[family-name:var(--font-geist-sans)]">
            <CreatorColumnLayout
                resultFirst={canvasPhase === 'done'}
                title="Create video"
                column={
                    <>
                        <CreatorToolTabs currentToolId="video" />
                        {welcome && !isVisitor ? <CreatorWelcomeCard welcome={welcome} carriedDraft={carriedDraft} /> : null}

                        <div className="flex items-start gap-2">
                            <div className="relative min-w-0 flex-1" ref={modelDropdownRef}>
                                <CreatorModelChip
                                    name={videoModel.displayName}
                                    isOpen={isModelDropdownOpen}
                                    onToggle={() => {
                                        if (isModelDropdownOpen) setModelSearchQuery('');
                                        setIsModelDropdownOpen(!isModelDropdownOpen);
                                    }}
                                />

                                <StudioModelPicker
                                    isOpen={isModelDropdownOpen}
                                    loading={modelCatalog.isLoadingModels}
                                    error={modelCatalog.error?.message}
                                    onRetry={modelCatalog.refetch}
                                    query={modelSearchQuery}
                                    onQueryChange={setModelSearchQuery}
                                    onDismiss={() => {
                                        setIsModelDropdownOpen(false);
                                        setModelSearchQuery('');
                                    }}
                                    searchLabel="Search video models"
                                    searchPlaceholder="Search video models..."
                                    resultCount={filteredVideoModelOptions.length}
                                    accent="rose"
                                    footer={<CreatorModelPickerFoot />}
                                >
                                    <CreatorModelPickerRows
                                        label="Video models"
                                        rows={pickerRows}
                                        searching={Boolean(normalizedModelSearchQuery)}
                                        selectedId={selectedModel}
                                        balance={listBalance}
                                        accent="video"
                                        onSelect={(id) => handleSelectModel(id as VideoModelId)}
                                    />
                                </StudioModelPicker>
                            </div>
                        </div>
                        {/* Until the first run this visit: back over the prompt after one, it pushed the field the creator went to. */}
                        {showsEmptyCanvas && canvasRevealKey === 0 ? <CreatorStartPostsStrip source={startPosts} tool="video" modelId={selectedModel} /> : null}

                        <AnimatePresence>
                            {remixId && remixRead.loading && (
                                <motion.div
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -12 }}
                                >
                                    <StudioRemixHydrationNotice />
                                </motion.div>
                            )}
                            {remixId && !remixRead.loading && (
                                <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }}>
                                    <StudioRemixNotice
                                        description={getRemixNoticeDescription(remixTitle, remixWarning)}
                                        source={remixSourcePost}
                                        onRetry={remixRead.canRetry ? remixRead.retry : undefined}
                                        original={remixVideoUrl ? { mediaType: 'video', src: remixVideoUrl, onOpen: () => setIsPreviewModalOpen(true) } : null}
                                        action={offersOriginalResult ? (
                                            <StudioUseOriginalButton using={usingOriginalResult} pending={isAddingOriginal} onUse={() => void addOriginalResultAsReferenceVideo()} />
                                        ) : undefined}
                                    />
                                </motion.div>
                            )}
                            {remixId && !remixRead.loading && remixSlotsNotice ? (
                                <motion.div key="remix-slots-notice" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }}>
                                    <StudioRemixSlotsNotice description={remixSlotsNotice} onDismiss={() => setRemixSlotsNoticeDismissed(true)} />
                                </motion.div>
                            ) : null}
                            {modelNotice ? (
                                <motion.div key="model-notice" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }}>
                                    <StudioModelNotice
                                        description={modelNotice}
                                        onDismiss={catalogProblem ? undefined : () => setCatalogNotice(null)}
                                    />
                                </motion.div>
                            ) : null}
                        </AnimatePresence>

                        {videoModel.supportsMultiShot ? (
                            <SegmentedControl
                                ariaLabel="Shot mode"
                                options={SHOT_MODE_OPTIONS}
                                value={currentIsMultiShot ? 'multi' : 'single'}
                                onChange={chosenByHand('isMultiShot', (value: string) => setIsMultiShot(value === 'multi'))}
                            />
                        ) : null}

                        {!currentIsMultiShot ? (
                            <>
                                <div className={`relative rounded-ui-2xl border bg-[var(--ui-surface-1)] transition-colors duration-150 ${videoAccent.outline}`}>
                                    <label htmlFor="create-video-prompt" className="ui-kicker block px-4 pt-4">
                                        Prompt
                                    </label>
                                    <textarea
                                        id="create-video-prompt"
                                        ref={promptTextareaRef}
                                        value={prompt}
                                        onChange={(event) => handlePromptChange(event.target.value, event.target.selectionStart ?? event.target.value.length)}
                                        {...mentionMenu.field({ onCaretMove: syncPromptCaretState })}
                                        placeholder={`Describe the ${videoModel.displayName} scene in rich cinematic detail...`}
                                        maxLength={GENERATION_PROMPT_CEILING}
                                        aria-invalid={promptMeter.state === 'over' || undefined}
                                        className="block min-h-[176px] w-full resize-y bg-transparent px-4 pb-2 pt-2 text-sm leading-6 text-[var(--ui-text-primary)] outline-none placeholder:text-[var(--ui-text-faint)]"
                                    />
                                    <div className="flex items-center justify-between gap-3 px-4 pb-3 text-xs">
                                        <PromptLengthCounter meter={promptMeter} />
                                        {unknownElementMentions.length > 0 ? (
                                            <span className="min-w-0 text-right text-rose-300">
                                                Unknown element mention{unknownElementMentions.length > 1 ? 's' : ''}:{' '}
                                                <StudioElementHandleList handles={unknownElementMentions} />
                                            </span>
                                        ) : !promptSlotsMessage && standbyElementMentions.length > 0 ? (
                                            // One line at a time, in the order Generate refuses a prompt.
                                            <span className="min-w-0 text-right text-amber-300">
                                                On standby here:{' '}
                                                <StudioElementHandleList handles={standbyElementMentions} />
                                            </span>
                                        ) : null}
                                    </div>
                                    {/* A sentence, so a line of its own under the counter rather than beside it. */}
                                    {promptSlotsMessage ? (
                                        <p className="px-4 pb-3 text-xs text-rose-300 [overflow-wrap:anywhere]">
                                            <StudioElementHandleText text={promptSlotsMessage} />
                                        </p>
                                    ) : null}
                                    {mentionMenu.open ? (
                                        <CreatorMentionMenu
                                            menu={mentionMenu.menu}
                                            field={() => promptTextareaRef.current}
                                            noun="reference"
                                            prompt={prompt}
                                            handleClassName={mentionHandleClass}
                                        />
                                    ) : null}
                                </div>

                                <EnhancePromptButton
                                    variant="toolbar"
                                    leading={<CreatorTemplatesTile />}
                                    prompt={promptBesideLayout.body}
                                    onEnhanced={(text, result) => {
                                        const nextPrompt = promptBesideLayout.restore(text);
                                        setPrompt(nextPrompt);
                                        setPromptQualityWarnings(result?.warnings ?? []);
                                        setActiveMentionQuery(null);
                                        requestAnimationFrame(() => updateMentionState(nextPrompt));
                                    }}
                                    onCreditsUpdate={updateCredits}
                                    account={formAccount}
                                    medium="video"
                                    selectedModel={selectedModel}
                                    helperText={
                                        promptHasLayoutLines
                                            ? LAYOUT_REFERENCE_WORDS.enhanceHint
                                            : sentElements.length + sentNamedClips.length + sentNamedTracks.length > 0
                                                ? 'Reusable references keep their @handles. This enhances the scene while preserving those identities.'
                                                : undefined
                                    }
                                    context={buildSinglePromptQualityContext()}
                                    prepareContext={prepareSinglePromptEnhancerContext}
                                    disabled={isGenerating}
                                    showWarnings={false}
                                    onRequireAccount={isVisitor ? () => void openSignUp() : undefined}
                                />
                                <PromptQualityWarnings warnings={promptQualityWarnings} />
                            </>
                        ) : (
                            <div className="flex flex-col gap-3">
                                {multiPrompts.map((shot, index) => (
                                    <div role="group"
                                        key={shot.id}
                                        aria-labelledby={`create-video-shot-${shot.id}`}
                                        className={`relative rounded-ui-2xl border bg-[var(--ui-surface-1)] p-4 transition-colors duration-150 ${videoAccent.outline}`}
                                    >
                                        <div className="mb-2 flex items-center justify-between gap-3">
                                            <h2 id={`create-video-shot-${shot.id}`} className="ui-kicker">Shot {index + 1}</h2>
                                            {multiPrompts.length > 1 ? (
                                                <IconButton label={`Remove shot ${index + 1}`} icon={Trash2} onClick={() => removeShot(shot.id)} className="-my-2 -mr-2" />
                                            ) : null}
                                        </div>
                                        <EnhancePromptButton
                                            prompt={shot.prompt}
                                            onEnhanced={(text, result) => {
                                                updateShot(shot.id, 'prompt', text);
                                                setMultiPromptQualityWarnings((current) => ({
                                                    ...current,
                                                    [shot.id]: result?.warnings ?? [],
                                                }));
                                            }}
                                            onCreditsUpdate={updateCredits}
                                            account={formAccount}
                                            medium="video"
                                            selectedModel={selectedModel}
                                            context={buildShotPromptQualityContext(shot, index)}
                                            disabled={isGenerating}
                                            showWarnings={false}
                                            onRequireAccount={isVisitor ? () => void openSignUp() : undefined}
                                        />
                                        <PromptQualityWarnings warnings={multiPromptQualityWarnings[shot.id] ?? []} />
                                        <textarea
                                            ref={(element) => {
                                                multiShotTextareaRefs.current[shot.id] = element;
                                            }}
                                            value={shot.prompt}
                                            onChange={(event) => handleShotPromptChange(shot.id, event.target.value, event.target.selectionStart ?? event.target.value.length)}
                                            {...shotMentionMenu.field({
                                                onCaretMove: () => syncShotPromptCaretState(shot),
                                                onFocus: () => {
                                                    setFocusedShotId(shot.id);
                                                    updateShotMentionState(shot.id, shot.prompt);
                                                },
                                                owns: activeShotMentionQuery?.shotId === shot.id,
                                            })}
                                            placeholder={`Describe shot ${index + 1}...`}
                                            maxLength={GENERATION_PROMPT_CEILING}
                                            aria-label={`Shot ${index + 1} prompt`}
                                            aria-invalid={shotMeter(shot.prompt).state === 'over' || undefined}
                                            className={`mb-3 block min-h-[100px] w-full resize-y rounded-ui-lg border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] p-3 text-sm leading-6 text-[var(--ui-text-primary)] outline-none transition-colors placeholder:text-[var(--ui-text-faint)] ${videoAccent.fieldFocus}`}
                                        />
                                        {shotMentionMenu.open && activeShotMentionQuery?.shotId === shot.id ? (
                                            <CreatorMentionMenu
                                                menu={shotMentionMenu.menu}
                                                field={() => multiShotTextareaRefs.current[shot.id] ?? null}
                                                noun={shotMentionNoun}
                                                prompt={shot.prompt}
                                                handleClassName={mentionHandleClass}
                                            />
                                        ) : null}
                                        <div className="flex items-center gap-3">
                                            <label htmlFor={`create-video-shot-duration-${shot.id}`} className="text-xs font-bold text-[var(--ui-text-muted)]">
                                                Duration
                                            </label>
                                            <input
                                                id={`create-video-shot-duration-${shot.id}`}
                                                type="range"
                                                min="1"
                                                max="12"
                                                step="1"
                                                value={shot.duration}
                                                onChange={(event) => updateShot(shot.id, 'duration', parseInt(event.target.value))}
                                                className={`ui-focus-ring w-32 ${videoAccent.control}`}
                                            />
                                            <span className="text-xs font-bold tabular-nums text-[var(--ui-text-primary)]">{shot.duration}s</span>
                                            {/* The shot's own limit, which Kling 3.0 and Kling O3 set far below the prompt's. */}
                                            <PromptLengthCounter meter={shotMeter(shot.prompt)} className="ml-auto text-xs" />
                                        </div>
                                    </div>
                                ))}

                                <p className={`px-1 text-xs ${multiShotOverLength ? 'text-rose-300' : 'text-[var(--ui-text-faint)]'}`}>
                                    {`${multiPrompts.length}${multiShotMaxShots === null ? '' : ` of ${multiShotMaxShots}`} shot${multiPrompts.length === 1 && multiShotMaxShots === null ? '' : 's'} · ${totalDuration}s in total${multiShotMaxTotalSeconds === null ? '' : `, up to ${multiShotMaxTotalSeconds}s`}${multiShotOverLength ? '. Shorten a shot to generate.' : ''}`}
                                </p>
                                <button
                                    type="button"
                                    onClick={addShot}
                                    disabled={!canAddShot}
                                    className={creatorAddButtonClass('video')}
                                >
                                    <Plus aria-hidden className={`h-4 w-4 ${videoAccent.mark}`} /> Add New Shot
                                </button>
                            </div>
                        )}

                        {!videoModel.supportsSound && ALWAYS_ON_AUDIO_VIDEO_MODELS.has(selectedModel) ? (
                            <p className="flex items-start gap-2 px-1 text-xs leading-5 text-[var(--ui-text-muted)]">
                                <Volume2 aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${videoAccent.mark}`} />
                                This model always generates audio. Describe the sound you want in the prompt, or say “no music”.
                            </p>
                        ) : null}

                        {inputView.side ? (
                            <CreatorInputsCard
                                switcher={inputView.switchable ? (
                                    <SegmentedControl
                                        ref={inputSwitchRef}
                                        fill={false}
                                        className="shrink-0"
                                        ariaLabel={`Start from ${inputSides.labels.frames.toLowerCase()} or ${inputSides.labels.references.toLowerCase()}`}
                                        options={VIDEO_INPUT_SIDES.map((side) => ({ value: side, label: inputSides.labels[side] }))}
                                        value={inputView.side}
                                        onChange={(side) => void requestInputSide(side)}
                                    />
                                ) : null}
                                hint={inputsHint}
                                notice={inputView.framesLeftOut.length > 0 ? (
                                    <div className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-ui-lg border py-1.5 pl-3 pr-1.5 text-xs leading-5 ${noticeClasses.badge}`}>
                                        <span className="min-w-0 flex-1">{framesLeftOutLine(inputView.framesLeftOut, inputSides.labels)}</span>
                                        <button
                                            type="button"
                                            onClick={() => void removeLeftOutFrames()}
                                            aria-label={inputView.framesLeftOut.length === 2 ? 'Remove the start and end images' : `Remove the ${inputView.framesLeftOut[0]} image`}
                                            className={CREATOR_REFERENCE_CHIP_CLASS}
                                        >
                                            Remove
                                        </button>
                                    </div>
                                ) : null}
                            >
                                {inputView.side === 'frames' ? (
                                    <>
                                        <div className={`grid gap-3 ${inputSides.frames?.start && inputSides.frames.end ? 'grid-cols-2' : ''}`}>
                                            {inputSides.frames?.start ? renderFrameSlot('start') : null}
                                            {inputSides.frames?.end ? renderFrameSlot('end') : null}
                                        </div>
                                        {isGrokVideoModel ? (
                                            <p className={`rounded-ui-lg border px-3 py-2 text-sm leading-6 ${noticeClasses.badge}`}>
                                                Grok Imagine Video takes a start image here, or up to 7 pictures as references.
                                            </p>
                                        ) : null}
                                    </>
                                ) : (
                                    <>
                                        {/* A row for each kind the model takes: its add box, then its references beside it,
                                            or what the kind is for while it has none. */}
                                        {imageReferenceKind || videoReferenceKind || audioReferenceKind ? (
                                            <div className="space-y-2">
                                            {imageReferenceKind ? (
                                                <CreatorReferenceRow accent="video" kind={imageReferenceKind} stripLabel="Reference images">
                                                    {elements.map((element, index) => (
                                                        <CreatorReferenceTile
                                                            key={element.id}
                                                            accent="video"
                                                            preview={(
                                                                <CreatorReferencePreview kind="image" src={element.previewUrl} name={element.displayName} onPreview={() => setReferenceDetails({ kind: 'element', id: element.id })} />
                                                            )}
                                                            displayName={element.displayName}
                                                            nameDraft={elementNames.drafts[element.id]}
                                                            placeholder="Rename element"
                                                            onNameChange={(value) => handleElementDraftChange(element.id, value)}
                                                            onNameCommit={() => void commitElementDraft(element.id)}
                                                            onNameCancel={() => elementNames.dropDraft(element.id)}
                                                            onRemove={() => void requestRemoveElement(element.id)}
                                                            handle={element.handle}
                                                            handleClassName={HANDLE_CLASSES.image}
                                                            onInsert={() => handleInsertElementHandle(element.handle)}
                                                            replace={{
                                                                label: `Replace ${element.handle} with your own photo`,
                                                                accept: 'image/*',
                                                                onFile: (file) => void replaceElement(element.id, file),
                                                            }}
                                                            note={elementNotSentNote(index)}
                                                        />
                                                    ))}
                                                    {shownSlotsOf('reference_image').map((slot) => (
                                                        <CreatorRemixSlotTile
                                                            key={slot.id}
                                                            accent="video"
                                                            slotId={slot.id}
                                                            title={slot.title}
                                                            action={slot.action}
                                                            accept="image/*"
                                                            handleClassName={HANDLE_CLASSES.image}
                                                            onFiles={(files) => void fillPictureSlot(slot, files)}
                                                        />
                                                    ))}
                                                </CreatorReferenceRow>
                                            ) : null}
                                            {videoReferenceKind ? (
                                                <CreatorReferenceRow accent="video" kind={videoReferenceKind} stripLabel="Reference videos">
                                                    {referenceVideos.map((reference) => {
                                                        const length = cardLength(reference.id, reference.durationSeconds, 'videoReferences', 'clip');
                                                        return (
                                                            <CreatorMediaReferenceTile
                                                                key={reference.id}
                                                                preview={(
                                                                    <CreatorReferencePreview
                                                                        kind="video"
                                                                        src={reference.previewUrl || reference.providerUrl}
                                                                        name={reference.displayName}
                                                                        onPreview={() => setReferenceDetails({ kind: 'referenceVideo', id: reference.id })}
                                                                    />
                                                                )}
                                                                displayName={reference.displayName}
                                                                naming={clipsTakeNames ? mediaReferenceNaming('video', reference) : undefined}
                                                                line={length?.text ?? 'Duration unavailable'}
                                                                lineHeld={Boolean(length?.held)}
                                                                onRemove={() => void requestRemoveReferenceVideo(reference.id)}
                                                                replace={{
                                                                    label: `Replace ${reference.displayName} with your own clip`,
                                                                    accept: 'video/*',
                                                                    onFile: (file) => void replaceMediaReference('video', reference.id, file),
                                                                }}
                                                                layout={layoutGrammar ? {
                                                                    accent: 'video',
                                                                    marked: reference.id === layoutClip?.id,
                                                                    words: reference.id === layoutClip?.id ? LAYOUT_REFERENCE_WORDS.unmark : LAYOUT_REFERENCE_WORDS.mark,
                                                                    label: reference.id === layoutClip?.id
                                                                        ? LAYOUT_REFERENCE_WORDS.unmarkLabel(reference.displayName)
                                                                        : LAYOUT_REFERENCE_WORDS.markLabel(reference.displayName),
                                                                    badge: LAYOUT_REFERENCE_WORDS.badge,
                                                                    onToggle: () => void (reference.id === layoutClip?.id ? unmarkLayoutClip() : markLayoutClip(reference.id)),
                                                                } : undefined}
                                                            />
                                                        );
                                                    })}
                                                    {referenceClipSlots.map((slot) => (
                                                        <CreatorRemixSlotTile
                                                            key={slot.id}
                                                            accent="video"
                                                            slotId={slot.id}
                                                            title={slot.title}
                                                            action={slot.action}
                                                            accept="video/*"
                                                            handleClassName={HANDLE_CLASSES.video}
                                                            onFiles={(files) => void fillMediaSlot('video', slot, files)}
                                                        />
                                                    ))}
                                                </CreatorReferenceRow>
                                            ) : null}
                                            {/* What a layout is, wherever a clip can be marked as one, and under a marked
                                                clip what the mark does on this model and did to the run's length. */}
                                            {videoReferenceKind && layoutGrammar ? (
                                                <CreatorLayoutNote
                                                    lines={layoutNoteLines}
                                                    help={{
                                                        button: LAYOUT_REFERENCE_WORDS.helpButton,
                                                        body: LAYOUT_REFERENCE_WORDS.helpBody,
                                                        points: LAYOUT_REFERENCE_WORDS.helpPoints,
                                                    }}
                                                />
                                            ) : null}
                                            {audioReferenceKind ? (
                                                <CreatorReferenceRow accent="video" kind={audioReferenceKind} stripLabel="Reference audio" wide>
                                                    {referenceAudios.map((reference) => {
                                                        const length = cardLength(reference.id, reference.durationSeconds, 'audioReferences', 'track');
                                                        const src = reference.providerUrl || reference.previewUrl;
                                                        return (
                                                            <CreatorMediaReferenceTile
                                                                key={reference.id}
                                                                player={src ? <RecoverableMediaAudio src={src} className="w-full" /> : null}
                                                                displayName={reference.displayName}
                                                                naming={tracksTakeNames ? mediaReferenceNaming('audio', reference) : undefined}
                                                                // Only the Seedance 2 family prepares assets. On any other model the line says how long the
                                                                // track is. A held track says it is under the minimum, in place of either.
                                                                line={length?.held
                                                                    ? length.text
                                                                    : isSeedance2Family
                                                                        ? (reference.seedanceAsset.assetId ? 'Prepared asset available' : 'Uses URL fallback until prepared')
                                                                        : length?.text}
                                                                lineHeld={Boolean(length?.held)}
                                                                onRemove={() => void requestRemoveReferenceAudio(reference.id)}
                                                                replace={{
                                                                    label: `Replace ${reference.displayName} with your own track`,
                                                                    accept: 'audio/*',
                                                                    onFile: (file) => void replaceMediaReference('audio', reference.id, file),
                                                                }}
                                                            />
                                                        );
                                                    })}
                                                    {shownSlotsOf('reference_audio').map((slot) => (
                                                        <CreatorRemixSlotTile
                                                            key={slot.id}
                                                            accent="video"
                                                            slotId={slot.id}
                                                            title={slot.title}
                                                            action={slot.action}
                                                            accept="audio/*"
                                                            handleClassName={HANDLE_CLASSES.audio}
                                                            // A track has no frame: its tile is its name over its player.
                                                            frame="none"
                                                            onFiles={(files) => void fillMediaSlot('audio', slot, files)}
                                                        />
                                                    ))}
                                                </CreatorReferenceRow>
                                            ) : null}
                                            </div>
                                        ) : null}
                                        {inputSides.references?.keepsStart
                                            ? renderFrameSlot('start', `${videoModel.displayName} can start from it, with your references.`)
                                            : null}
                                    </>
                                )}
                            </CreatorInputsCard>
                        ) : null}

                        {supportsNamedSubjects && (
                            <div className="ui-card p-4">
                                <KlingSubjectsEditor
                                    subjects={klingSubjects}
                                    limits={affordances.subjects}
                                    disabled={isGenerating}
                                    onChange={commitKlingSubjects}
                                    onRename={handleKlingSubjectRename}
                                    onRefusedFiles={setPickNotice}
                                    // Into the prompt, or in multi-shot the shot being written.
                                    onInsert={handleInsertKlingVideoHandle}
                                    slots={shownSlotsOf('subject')}
                                    onFillSlot={fillSubjectSlot}
                                    onRequestRemove={(subjectId) => void requestRemoveKlingSubject(subjectId)}
                                />
                            </div>
                        )}

                        {showKlingVideoElementEditor && (
                            <div role="group" aria-labelledby="create-video-kling-elements" className="ui-card p-4">
                                <div className="mb-1 flex items-center justify-between gap-3">
                                    <h2 id="create-video-kling-elements" className={cardHeadingClass}>Kling video elements</h2>
                                    <span className={cardCountClass}>{klingVideoElements.length}/{KLING_VIDEO_ELEMENT_LIMIT}</span>
                                </div>
                                <p className="mb-3 text-xs text-[var(--ui-text-faint)]">
                                    Named clips. Type @ in the prompt or a shot prompt, or tap a handle, to use one by its name.
                                </p>

                                {klingVideoElements.length > 0 || klingClipSlots.length > 0 ? (
                                    <CreatorReferenceStrip className="mb-3">
                                        {klingVideoElements.map((element) => (
                                            <CreatorReferenceTile
                                                key={element.id}
                                                accent="video"
                                                preview={(
                                                    <CreatorReferencePreview
                                                        kind="video"
                                                        src={element.previewUrl || element.providerUrl}
                                                        name={element.displayName}
                                                        wide
                                                        onPreview={() => setReferenceDetails({ kind: 'klingVideo', id: element.id })}
                                                    />
                                                )}
                                                displayName={element.displayName}
                                                nameDraft={klingVideoNames.drafts[element.id]}
                                                placeholder="Rename video element"
                                                onNameChange={(value) => handleKlingVideoDraftChange(element.id, value)}
                                                onNameCommit={() => void commitKlingVideoDraft(element.id)}
                                                onNameCancel={() => klingVideoNames.dropDraft(element.id)}
                                                onRemove={() => void requestRemoveKlingVideoElement(element.id)}
                                                handle={element.handle}
                                                handleClassName={HANDLE_CLASSES.video}
                                                onInsert={() => handleInsertKlingVideoHandle(element.handle)}
                                                replace={{
                                                    label: `Replace ${element.handle} with another clip`,
                                                    accept: 'video/*',
                                                    onFile: (file) => void replaceKlingVideoElement(element.id, file),
                                                }}
                                                onCopy={() => {
                                                    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                                                        void navigator.clipboard.writeText(element.handle);
                                                    }
                                                }}
                                                // Read as the line beside Generate and the start give a clip's length, so a
                                                // clip named there as too short never reads as 3.0s here.
                                                note={klingClipLengths.get(element.id)?.held ? (
                                                    <span className="text-red-400">{klingClipLengths.get(element.id)?.text}</span>
                                                ) : klingClipLengths.get(element.id)?.text ?? 'MP4 or MOV, 50MB max'}
                                            />
                                        ))}
                                        {klingClipSlots.map((slot) => (
                                            <CreatorRemixSlotTile
                                                key={slot.id}
                                                accent="video"
                                                slotId={slot.id}
                                                title={slot.title}
                                                action={slot.action}
                                                accept="video/mp4,video/quicktime,.mp4,.mov"
                                                frame="wide"
                                                handleClassName={HANDLE_CLASSES.video}
                                                onFiles={(files) => void fillKlingClipSlot(slot, files)}
                                            />
                                        ))}
                                    </CreatorReferenceStrip>
                                ) : null}

                                {klingVideoElements.length < KLING_VIDEO_ELEMENT_LIMIT ? (
                                    <CreatorAddTile
                                        accent="video"
                                        icon={Video}
                                        label={isDraggingKlingVideos ? 'Drop Kling video elements here' : 'Add video elements'}
                                        input={{
                                            ref: klingVideoInputRef,
                                            accept: 'video/mp4,video/quicktime,.mp4,.mov',
                                            multiple: true,
                                            onChange: handleKlingVideoElementUpload,
                                            'aria-describedby': 'create-video-kling-elements-limits',
                                        }}
                                        dragging={isDraggingKlingVideos}
                                        onDragOver={(event) => { event.preventDefault(); setIsDraggingKlingVideos(true); }}
                                        onDragLeave={(event) => { event.preventDefault(); setIsDraggingKlingVideos(false); }}
                                        onDrop={handleKlingVideoElementDrop}
                                    />
                                ) : (
                                    <p className="text-sm text-[var(--ui-text-muted)]">
                                        Kling video elements are capped at {KLING_VIDEO_ELEMENT_LIMIT} clips in this version.
                                    </p>
                                )}
                                <p id="create-video-kling-elements-limits" className="sr-only">MP4 or MOV clips, one per element, 50MB max.</p>
                            </div>
                        )}

                        {(showSavedElementNotice || savedClipAndTrackNotice) && (
                            <div className={standbyCardClass}>
                                <p className="text-sm font-semibold text-[var(--ui-text-primary)]">Saved references are on standby</p>
                                {showSavedElementNotice ? (
                                    <p className="mt-2 text-sm leading-6 text-[var(--ui-text-secondary)]">
                                        {`Your ${elements.length} saved image reference${elements.length === 1 ? ' remains' : 's remain'} available. `}
                                        {videoElementSupport.reason || `${videoModel.displayName} cannot use reusable references with the current settings.`}
                                        {' '}Use start / end frames for this run, or choose a supported single-shot mode to use reusable references.
                                    </p>
                                ) : null}
                                {savedClipAndTrackNotice ? (
                                    <p className="mt-2 text-sm leading-6 text-[var(--ui-text-secondary)]">{savedClipAndTrackNotice}</p>
                                ) : null}
                                {/* The model has no card for these, so they can be taken off here. */}
                                <ul aria-label="References on standby" className="mt-3 space-y-1.5">
                                    {standbyReferences.map((reference) => (
                                        <li
                                            key={`${reference.kind}-${reference.id}`}
                                            className="flex items-center justify-between gap-3 rounded-ui-lg border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] py-0.5 pl-3 pr-0.5 text-sm text-[var(--ui-text-secondary)]"
                                        >
                                            <span className="min-w-0 truncate">{reference.displayName}</span>
                                            <IconButton label={`Remove ${reference.displayName}`} icon={X} onClick={reference.onRemove} className="shrink-0" />
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}

                        {showMultiShotElementNotice && (
                            <div className={standbyCardClass}>
                                <p className="text-sm font-semibold text-[var(--ui-text-primary)]">Reusable references are paused in multi-shot</p>
                                <p className="mt-2 text-sm leading-6 text-[var(--ui-text-secondary)]">
                                    Your saved references stay available, but multi-shot runs use shot prompts only in v1. Switch back to single-shot to reuse them.
                                </p>
                            </div>
                        )}

                        {supportsMultimodalReferences && !currentIsMultiShot && (
                            <>
                                {isGeminiOmniVideoModel ? (
                                    <div role="group" aria-labelledby="create-video-omni" className="ui-card p-4">
                                        <h2 id="create-video-omni" className={cardHeadingClass}>Prepared Omni references</h2>
                                        <p className="mb-3 mt-1 text-xs text-[var(--ui-text-faint)]">
                                            Add reusable voice and character IDs created with Gemini Omni. Characters count toward the seven-slot media limit; voices do not.
                                        </p>
                                        <div className="space-y-4">
                                            {([
                                                { kind: 'audio' as const, label: 'Voice IDs', value: preparedAudioIdDraft, setValue: setPreparedAudioIdDraft, fieldRef: preparedAudioIdFieldRef, items: preparedAudioIds },
                                                { kind: 'character' as const, label: 'Character IDs', value: characterIdDraft, setValue: setCharacterIdDraft, fieldRef: characterIdFieldRef, items: characterIds },
                                            ]).map((group) => (
                                                <div key={group.kind} className="space-y-2">
                                                    <div className="flex items-center justify-between gap-3">
                                                        <h3 className="text-xs font-semibold text-[var(--ui-text-secondary)]">{group.label}</h3>
                                                        <span className={cardCountClass}>{group.items.length}/3</span>
                                                    </div>
                                                    <div className="flex gap-2">
                                                        <input
                                                            ref={group.fieldRef}
                                                            aria-label={`Gemini Omni ${group.kind} ID`}
                                                            value={group.value}
                                                            onChange={(event) => group.setValue(event.target.value)}
                                                            onKeyDown={(event) => {
                                                                if (event.key === 'Enter') {
                                                                    event.preventDefault();
                                                                    addPreparedReferenceId(group.kind);
                                                                }
                                                            }}
                                                            placeholder={group.kind === 'audio' ? 'Paste prepared voice ID' : 'Paste prepared character ID'}
                                                            className={`min-h-10 min-w-0 flex-1 rounded-ui-md border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] px-3 text-sm text-[var(--ui-text-primary)] outline-none transition-colors placeholder:text-[var(--ui-text-faint)] ${videoAccent.fieldFocus}`}
                                                        />
                                                        <button
                                                            type="button"
                                                            onClick={() => addPreparedReferenceId(group.kind)}
                                                            disabled={group.items.length >= 3}
                                                            className="ui-button ui-button-secondary ui-focus-ring disabled:opacity-40"
                                                        >
                                                            Add
                                                        </button>
                                                    </div>
                                                    {group.items.map((id) => (
                                                        <div key={id} className="flex items-center justify-between gap-3 rounded-ui-lg border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] py-1 pl-3 pr-1">
                                                            <code className="truncate text-xs text-[var(--ui-text-secondary)]">{id}</code>
                                                            <IconButton
                                                                label={`Remove ${group.kind} ID ${id}`}
                                                                icon={X}
                                                                onClick={() => group.kind === 'audio'
                                                                    ? setPreparedAudioIds((current) => current.filter((item) => item !== id))
                                                                    : setCharacterIds((current) => current.filter((item) => item !== id))}
                                                                className="shrink-0"
                                                            />
                                                        </div>
                                                    ))}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : null}

                                {isSeedance2Family && inputView.side === 'references' ? (
                                    <div role="group" aria-labelledby="create-video-seedance" className="ui-card p-4">
                                        <div className="mb-1 flex items-start justify-between gap-3">
                                            <h2 id="create-video-seedance" className={cardHeadingClass}>Seedance Assets</h2>
                                            <span className={cardCountClass}>
                                                {[
                                                    ...elements.map((element) => element.seedanceAsset),
                                                    ...referenceVideos.map((reference) => reference.seedanceAsset),
                                                    ...referenceAudios.map((reference) => reference.seedanceAsset),
                                                ].filter((asset) => asset.status === 'active' && asset.assetId).length}/{elements.length + referenceVideos.length + referenceAudios.length} ready
                                            </span>
                                        </div>
                                        <p className="mb-3 text-xs text-[var(--ui-text-faint)]">
                                            Prepare uploaded references into Seedance asset IDs so the next run can prefer the optimized asset instead of the raw URL.
                                        </p>

                                        <div className="space-y-2">
                                            {[...elements.map((element) => ({
                                                id: element.id,
                                                kind: 'image' as const,
                                                title: element.displayName,
                                                assetType: 'Image' as const,
                                                asset: element.seedanceAsset,
                                                onPrepare: () => prepareElementSeedanceAsset(element.id),
                                                onRefresh: () => element.seedanceAsset.assetId ? refreshElementSeedanceAsset(element.id, element.seedanceAsset.assetId) : Promise.resolve(),
                                            })), ...referenceVideos.map((reference) => ({
                                                id: reference.id,
                                                kind: 'video' as const,
                                                title: reference.displayName,
                                                assetType: 'Video' as const,
                                                asset: reference.seedanceAsset,
                                                onPrepare: () => prepareReferenceSeedanceAsset('video', reference.id),
                                                onRefresh: () => reference.seedanceAsset.assetId ? refreshReferenceSeedanceAsset('video', reference.id, reference.seedanceAsset.assetId) : Promise.resolve(),
                                            })), ...referenceAudios.map((reference) => ({
                                                id: reference.id,
                                                kind: 'audio' as const,
                                                title: reference.displayName,
                                                assetType: 'Audio' as const,
                                                asset: reference.seedanceAsset,
                                                onPrepare: () => prepareReferenceSeedanceAsset('audio', reference.id),
                                                onRefresh: () => reference.seedanceAsset.assetId ? refreshReferenceSeedanceAsset('audio', reference.id, reference.seedanceAsset.assetId) : Promise.resolve(),
                                            }))].map((item) => {
                                                const activeKey = createSeedanceAssetKey(item.kind, item.id);
                                                const isBusy = activeSeedanceAssetKey === activeKey;
                                                // A reference name, an asset ID or a provider error can be one
                                                // unbreakable run, so the row's text may break anywhere
                                                // instead of widening the page.
                                                return (
                                                    <div key={activeKey} className="rounded-ui-lg border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] p-3 [overflow-wrap:anywhere]">
                                                        <div className="flex flex-wrap items-start justify-between gap-3">
                                                            <div className="min-w-0">
                                                                <div className="text-sm font-semibold text-[var(--ui-text-primary)]">{item.title}</div>
                                                                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--ui-text-muted)]">
                                                                    <span>{item.assetType}</span>
                                                                    <span>Status: {getSeedanceAssetStatusLabel(item.asset.status)}</span>
                                                                    <span>Asset ID: {item.asset.assetId || 'none'}</span>
                                                                </div>
                                                            </div>
                                                            <div className="flex flex-wrap gap-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => void item.onPrepare().catch((prepareError) => {
                                                                        if (!isUploadCancelledError(prepareError)) setError(prepareError instanceof Error ? prepareError.message : 'Failed to prepare Seedance asset');
                                                                    })}
                                                                    disabled={isBusy}
                                                                    className={`${CREATOR_REFERENCE_CHIP_CLASS} gap-1.5`}
                                                                >
                                                                    {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                                                                    {item.asset.assetId ? 'Retry prep' : 'Prepare asset'}
                                                                </button>
                                                                {item.asset.assetId ? (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => void item.onRefresh().catch((refreshError) => {
                                                                            if (!isUploadCancelledError(refreshError)) setError(refreshError instanceof Error ? refreshError.message : 'Failed to refresh Seedance asset');
                                                                        })}
                                                                        disabled={isBusy}
                                                                        className={CREATOR_REFERENCE_CHIP_CLASS}
                                                                    >
                                                                        Refresh
                                                                    </button>
                                                                ) : null}
                                                            </div>
                                                        </div>
                                                        <div className="mt-3 grid gap-2 text-xs text-[var(--ui-text-faint)]">
                                                            <div className="rounded-ui-md border border-[var(--ui-border-subtle)] px-3 py-2">
                                                                Source: {getSeedanceAssetSourceName(item.asset.sourceUrl) || 'Upload or prepare to capture a source URL'}
                                                            </div>
                                                            <div className="rounded-ui-md border border-[var(--ui-border-subtle)] px-3 py-2">
                                                                Last checked: {item.asset.lastCheckedAt || 'Never'}
                                                            </div>
                                                        </div>
                                                        {item.asset.error ? (
                                                            <div className="mt-3 rounded-ui-md border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
                                                                {item.asset.error}
                                                            </div>
                                                        ) : null}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ) : null}
                            </>
                        )}

                        <CreatorColumnBar
                            holdsFootUnderColumn={!(publishPanel && !canvasPublish.posted)}
                            settingsSummary={settingsSummary}
                            settingsSummaryShort={settingsSummaryShort}
                            settings={settingsPanel}
                            settingsFootNote={<CreatorSettingsFootNote cost={notedCost} costLabel={quoteUi.costLabel} balance={listBalance} isVisitor={isVisitor} pending={quoteState.status === 'pending'} holdKey={selectedModel} />}
                            settingsOpen={settingsOpen}
                            onSettingsOpenChange={setSettingsOpen}
                            status={barStatus}
                            narrowStatus={showsRunFailure ? (
                                <CreatorRunFailedLine returnedCredits={runFailure?.cost ?? null} onSeeWhy={() => setRunEndKey((key) => key + 1)} />
                            ) : null}
                            action={barAction}
                            note={barNote}
                        />
                    </>
                }
                canvas={
                    <CreatorCanvas
                        title={canvasTitle}
                        chip={canvasChip}
                        revealKey={canvasRevealKey}
                        focusKey={runEndKey}
                        flow={canvasPhase !== 'failed' && canvasPhase !== 'background'}
                        showStudioLink={!isVisitor}
                    >
                        {outputVideo ? (
                            <CreatorDoneLayout
                                key={outputVideo}
                                ratio={parseAspectRatio(runShape?.aspectRatio ?? currentAspectRatio)}
                                media={(
                                    <CreatorCanvasMedia aspectRatio={runShape?.aspectRatio ?? currentAspectRatio}>
                                        <GenerationResultVideo generationId={latestGenerationId} outputUrl={outputVideo} accessToken={session?.access_token} onOriginalResolved={setResolvedOutputVideo} loop={false} />
                                    </CreatorCanvasMedia>
                                )}
                                mediaFoot={videoDownload ? (
                                    <div className="space-y-3">
                                        {runPrompt ? <p className="line-clamp-2 text-xs leading-5 text-[var(--ui-text-faint)]">{runPrompt}</p> : null}
                                        <CreatorDownloadButton {...videoDownload} />
                                    </div>
                                ) : null}
                                panel={publishPanel}
                            />
                        ) : isGenerating ? (
                            <>
                                <CreatorCanvasStage>
                                    <CreatorCanvasFrame aspectRatio={runShape?.aspectRatio ?? currentAspectRatio} accent="video" busy>
                                        <Video aria-hidden className="h-6 w-6 text-[var(--ui-primary)]" />
                                        {generationTiming ? (
                                            <div className="w-full max-w-72">
                                                <StudioGenerationStatus accent="rose" timing={generationTiming} nowMs={nowMs} />
                                            </div>
                                        ) : (
                                            <p role="status" className="text-sm font-semibold text-[var(--ui-text-primary)]">Rendering your video</p>
                                        )}
                                    </CreatorCanvasFrame>
                                </CreatorCanvasStage>
                                {runShape?.answered ? <CreatorRunWaitLines noun="video" heldCredits={runShape.cost} /> : null}
                                <CreatorWhileYouWait source={startPosts} tool="video" modelId={selectedModel} />
                            </>
                        ) : isBackgroundProcessing ? (
                            <div className="w-full max-w-md">
                                <StudioBackgroundProcessingNotice
                                    accent="rose"
                                    label="video"
                                    phaseLabel={backgroundTiming?.phaseLabel ?? null}
                                    timingLabel={backgroundTimingLabel}
                                />
                            </div>
                        ) : runFailure ? (
                            <CreatorRunFailed
                                cause={describeRunFailure(runFailure.message, 'video')}
                                returnedCredits={runFailure.cost}
                                retryLabel={estimatedCost !== null ? `Try again · ${quoteUi.costLabel}` : 'Try again'}
                                retryDisabled={quotePending || runHeld || showTopUp}
                                onRetry={() => void handleGenerate()}
                                retryable={isRetryableProviderFailure(runFailure.message)}
                                onPickModel={() => setIsModelDropdownOpen(true)}
                                onChangePrompt={() => {
                                    setRunFailure(null);
                                    (promptTextareaRef.current ?? Object.values(multiShotTextareaRefs.current).find(Boolean))?.focus();
                                }}
                            />
                        ) : (
                            <CreatorEmptyCanvas
                                source={startPosts}
                                tool="video"
                                modelId={selectedModel}
                                icon={Video}
                                title={isVisitor ? 'Try it before you sign up' : 'Your video will appear here'}
                                hint={`${isVisitor ? CREATOR_VISITOR_CANVAS_HINT : emptyCanvasHint} Or remix a post below.`}
                                frame={(
                                    <CreatorCanvasStage>
                                        <CreatorCanvasFrame aspectRatio={currentAspectRatio} accent="video">
                                            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-2)]">
                                                <Video className="h-5 w-5 text-[var(--ui-text-muted)]" />
                                            </span>
                                            <p className="text-sm font-semibold text-[var(--ui-text-secondary)]">{isVisitor ? 'Try it before you sign up' : 'Your video will appear here'}</p>
                                            <p className="text-xs leading-5 text-[var(--ui-text-faint)]">{isVisitor ? CREATOR_VISITOR_CANVAS_HINT : emptyCanvasHint}</p>
                                        </CreatorCanvasFrame>
                                    </CreatorCanvasStage>
                                )}
                            />
                        )}
                    </CreatorCanvas>
                }
            />

            {/* A removal said to a screen reader: a status line put in with its words is not always heard. */}
            <p role="status" className="sr-only">{shownRemovedNotice ?? ''}</p>

            <StudioMediaPreviewModal
                isOpen={Boolean(detailsView?.src)}
                onClose={() => setReferenceDetails(null)}
                mediaType={detailsView?.mediaType ?? 'image'}
                src={detailsView?.src ?? null}
                alt={detailsView?.alt ?? 'Reference'}
                title="Reference details"
                renewSrc={remixId ? renewRemixLink : undefined}
                footer={detailsView?.footer}
            />

            <StudioMediaPreviewModal
                isOpen={Boolean(uploadPreview)}
                onClose={() => setUploadPreview(null)}
                mediaType={uploadPreview?.type ?? 'image'}
                src={uploadPreview?.src ?? null}
                alt={uploadPreview?.alt ?? 'Uploaded preview'}
                title={uploadPreview?.title ?? 'Media Preview'}
                renewSrc={remixId ? renewRemixLink : undefined}
            />

            <StudioMediaPreviewModal
                isOpen={isPreviewModalOpen}
                onClose={() => setIsPreviewModalOpen(false)}
                mediaType="video"
                src={remixVideoUrl}
                alt="Original creation"
                title="Original Creation"
                renewSrc={remixId ? renewRemixLink : undefined}
                footer={
                    <div className="flex flex-col gap-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">Prompt</div>
                        <p className="max-h-32 overflow-y-auto whitespace-pre-wrap pr-2 text-sm leading-relaxed text-zinc-300 [overflow-wrap:anywhere] custom-scrollbar">
                            {isMultiShot ? multiPrompts.map((shot) => shot.prompt).join(' | ') : prompt || 'No prompt available'}
                        </p>
                    </div>
                }
            />
        </div>
    );
}
