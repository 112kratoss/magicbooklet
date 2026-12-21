'use client';

import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Download, Image as ImageIcon } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { supabase } from '@/lib/supabase';
import { catalogRunQuoteInput, GENERATION_PROMPT_CEILING } from '../../../ugc-mobile/lib/model-catalog/protocol';
import {
    creatorPromptViolation,
    promptLengthMeter,
    promptLimitFor,
} from '../../../ugc-mobile/lib/model-catalog/provider-prompt-limits';
import {
    openRemixInputSlots,
    readRemixSlotMentions,
    remixInputSlotAction,
    remixInputSlotsNotice,
    remixInputSlotTitle,
    remixSlotAnsweringHandles,
    remixSlotFillNaming,
    remixSlotMentionsMessage,
    withRemixSlotEnhancerReferences,
    type RemixInputSlot,
} from '../../../ugc-mobile/lib/remix-input-slots/remix-input-slots';
import {
    StudioBackgroundProcessingNotice,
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
import {
    CreatorBackgroundRunLine,
    CreatorBalanceNote,
    CreatorBarAction,
    CreatorCanvas,
    parseAspectRatio,
    CreatorCanvasFrame,
    CreatorCanvasStage,
    CreatorColumnBar,
    CreatorColumnLayout,
    CreatorInputsCard,
    CreatorModelChip,
    CreatorPendingStartNotice,
    CreatorReferencePreview,
    CreatorReferenceRow,
    CreatorReferenceStrip,
    CreatorReferenceTile,
    type CreatorReferenceKind,
    CreatorRemixSlotTile,
    CreatorReferenceDetails,
    focusReferenceAddBox,
    CreatorRunFailed,
    CreatorRunFailedLine,
    CreatorRunWaitLines,
    CreatorSettingChoices,
    CreatorSettingsFootNote,
    CreatorSettingSwitch,
    CreatorTemplatesTile,
    CreatorToolTabs,
    CreatorTopUpNotice,
    CreatorVisitorNote,
    CREATOR_VISITOR_CANVAS_HINT,
    aspectRatioMark,
    creatorCanvasChip,
    describeRunFailure,
} from '@/components/CreatorColumn';
import { useConfirmation } from '@/components/useConfirmation';
import { CreatorMentionMenu, useCreatorMentionMenu } from '@/components/CreatorMentionMenu';
import { CreatorEmptyCanvas, CreatorStartPostsStrip, CreatorWhileYouWait, type StartPostsSource } from '@/components/CreatorStartPosts';
import CreatorModelPickerRows, { CreatorModelPickerFoot, type PickerModelRow } from '@/components/CreatorModelPickerRows';
import { referenceKeepWords } from '../../../ugc-mobile/lib/creator-run-fit/creator-run-fit';
import {
    fitImageFormToModel,
    imageRunOnModel,
    imageRunSummary,
    type ImageFormSettings,
    type ImageRunOnModel,
} from '@/lib/creator-image-candidates';
import {
    listedFromQuote,
    NO_SETTINGS_VARIANTS,
    optionPricePendingOf,
    optionPricesOf,
    settingsVariants,
    useQuotePrices,
    useSamePriceForEach,
} from '@/lib/use-quote-prices';
import CreatorWelcomeCard, { type CreatorWelcome } from '@/components/CreatorWelcomeCard';
import { creatorSignInPath, VISITOR_DRAFT_OWNER } from '@/lib/creator-visitor-draft';
import { isRetryableProviderFailure } from '@/lib/provider-failure-messages';
import { useCreatorDraftOwner, useCreatorForm, useCreatorSignOut, type CreatorDraftOwner, type CreatorForm } from '@/lib/use-creator-draft-owner';
import { getAccentClasses } from '@/components/DesignSystem';
import StudioModelPicker from '@/components/StudioModelPicker';
import CatalogAdditionalControls, { useAdditionalCatalogSettings } from '@/components/CatalogAdditionalControls';
import { CreatorDoneLayout, CreatorDownloadButton, CreatorPostedNext, CreatorPublishPanel, useCreatorPublish } from '@/components/CreatorPublish';
import { creatorCanvasFollowsRun, creatorCanvasPhase, creatorCanvasSettledStatus, creatorCanvasTitle } from '@/lib/creator-canvas-phase';
import EnhancePromptButton from '@/components/EnhancePromptButton';
import PromptLengthCounter from '@/components/PromptLengthCounter';
import { useAuth } from '@/components/AuthProvider';
import type { RemixSourceBundle, RemixSourcePost } from '@/lib/remix-source';
import { buildRemixTopUpHref } from '@/lib/pricing-return';
import {
    createRemixElementSeeds,
    getRemixNoticeDescription,
    getRemixReferenceCapWarning,
    joinRemixRestoreWarnings,
    createRemixResultReferenceElement,
    getRemixRestoreWarning,
    readRemixInputSlots,
    isRemixResultReference,
    withoutRemixInputSlot,
    remixSourcePostField,
} from '@/lib/remix-source-client';
import { isSignedMediaUrlExpiring } from '@/lib/template-run-stable-media';
import { useRemixLinkRenewal } from '@/lib/use-remix-link-renewal';
import { useRemixSourceRead } from '@/lib/use-remix-source-read';
import {
    getPersistedImageElementRecords,
    PERSISTED_MEDIA_KEYS,
    purgeLegacyPersistedMedia,
    scopedPersistedMediaKey,
    setPersistedImageElementRecords,
    type PersistedStagedUpload,
} from '@/lib/persisted-media';
import { loadCreatorDraft, saveCreatorDraft } from '@/lib/persisted-creator-draft';
import { keepsPromptOverSavedDraft } from '@/lib/creator-draft-prompt';
import {
    assignElementHandles,
    createElementHandleReplacementMap,
    createElementId,
    extractPromptHandles,
    findUnknownPromptHandles,
    getMentionQueryAtCaret,
    insertHandleIntoPrompt,
    remixReferencesBesideOwn,
    removePromptHandle,
    replacePromptHandles,
    type ImageElementDescriptor,
} from '@/lib/image-elements';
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
    createLocalGenerationTiming,
    estimateGenerationDurationMs,
    freezeGenerationTiming,
    getCurrentTimestampMs,
    getGenerationTimingSummaryLabel,
    type GenerationTiming,
} from '@/lib/generation-timing';
import { buildMediaProxyUrl, getStoredMediaLocation } from '@/lib/media-urls';
import {
    getImageQualityModes,
    getImageResolutionOptions,
    IMAGE_MODELS,
    supportsImageResolutionControl,
    type ImageModelId,
    type ImageQualityMode,
    type ImageResolution,
} from '@/lib/client-generation-models';
import { getImageInputAffordances } from '@/lib/generation-model-affordances';
import { planImageRunInputs, type ImageRunInput } from '@/lib/creator-run-inputs';
import type { CatalogPrimitive, GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import type { CatalogGenerationRequestPayload } from '@/lib/generation-model-adapters';
import {
    clearPendingWebStart,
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
import { RECLAIM_AFTER_HOURS } from '@/lib/media-upload-reclaim';
import { useCreatorQuote } from '@/lib/use-creator-quote';
import { openingSetting, type CreatorOpening } from '@/lib/creator-opening';
import { useOpeningCost } from '@/lib/use-opening-cost';
import { reloadBroughtBackThisBuild, reloadForNewerBuild, useDeploymentRefresh } from '@/lib/use-deployment-refresh';
import { useNameDrafts } from '@/lib/use-name-drafts';
import { useTicker } from '@/lib/use-ticker';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';
import { useUnmountSignal } from '@/lib/use-unmount-signal';
import {
    refreshTemporaryMediaUrl,
    TEMPORARY_MEDIA_UPLOAD_LIMITS,
    uploadMediaToTemporaryStorage,
    type TemporaryMediaUploadOptions,
} from '@/lib/temporary-media-upload';
import { isUploadCancelledError, UploadCancelledError } from '@/lib/upload-queue';

type ModelId = ImageModelId;

/** What a creator can set by hand while a remix loads, which its answer then leaves as they set it. */
type ImageRemixField = 'model' | 'aspectRatio' | 'resolution' | 'qualityMode' | 'googleSearch';

interface ImageWorkflowSettings {
    model?: ModelId;
    aspectRatio?: string;
    resolution?: string;
    qualityMode?: ImageQualityMode;
    googleSearch?: boolean;
    elements?: ImageElementDescriptor[];
    promptMode?: 'element-mentions-v1';
    compiledPrompt?: string;
}

/** An element's file as this page last staged it in `uploads`, kept with the element across reloads. */
type StagedElementUpload = PersistedStagedUpload;

type ImageElementDraft = ImageElementDescriptor & {
    file: File | null;
    previewUrl: string;
    providerUrl: string | null;
    source: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    staged: StagedElementUpload | null;
};

type ImageElementSeed = {
    id?: string;
    displayName?: string;
    handle?: string | null;
    file?: File | null;
    previewUrl: string;
    providerUrl?: string | null;
    storagePath?: string | null;
    source?: 'upload' | 'remix';
    sourceGenerationId?: string | null;
    staged?: StagedElementUpload | null;
};

/**
 * How long a staged copy is sent again instead of its file. The sweep deletes a
 * staged object a run has used RECLAIM_AFTER_HOURS after it was signed; eight
 * hours short of that leaves room for a long session.
 */
const STAGED_UPLOAD_REUSE_MS = (RECLAIM_AFTER_HOURS - 8) * 60 * 60 * 1000;

/** What a reload, a top-up round trip or a lost session must not take away. */
type ImageCreatorDraft = {
    prompt: string;
    modelId: string;
    aspectRatio: string;
    resolution: string;
    qualityMode: string;
    googleSearch: boolean;
    additionalSettings: Record<string, CatalogPrimitive>;
};

const CREATOR_DRAFT_SAVE_DELAY_MS = 500;

const START_UNCONFIRMED_MESSAGE = 'We couldn’t confirm your generation started. Check again — that can’t start a second run.';

const IMAGE_FILE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic', 'heif']);

/** The run ended failed: its message is the provider's reason. */
class ImageRunFailedError extends Error {}

function revokePreviewUrl(url: string | null | undefined) {
    if (url?.startsWith('blob:')) {
        URL.revokeObjectURL(url);
    }
}

function hydrateImageElements(seeds: ImageElementSeed[]): ImageElementDraft[] {
    return assignElementHandles(seeds).map((seed) => ({
        id: seed.id ?? createElementId(),
        displayName: seed.displayName,
        handle: seed.handle,
        file: seed.file ?? null,
        previewUrl: seed.previewUrl,
        providerUrl: seed.providerUrl ?? null,
        storagePath: seed.storagePath ?? null,
        source: seed.source ?? 'upload',
        sourceGenerationId: seed.sourceGenerationId ?? null,
        staged: seed.staged ?? null,
    }));
}

function readAccessToken(): Promise<string | null> {
    return supabase.auth.getSession().then(({ data }) => data.session?.access_token ?? null);
}

/**
 * Why the sign step would refuse a picked picture, checked as it is added (to the grid or to a
 * remix's empty slot), or null: a refused file used to wait in the rail and fail every Generate
 * without its name.
 */
function imageFileRefusal(file: File): string | null {
    const fileName = file.name || 'This file';
    if (!TEMPORARY_MEDIA_UPLOAD_LIMITS.isAllowedMimeType('image', file.type)) {
        return `“${fileName}” isn’t a JPEG, PNG, WebP, GIF, AVIF or HEIC image.`;
    }
    if (file.size > TEMPORARY_MEDIA_UPLOAD_LIMITS.maxBytesByKind.image) {
        return `“${fileName}” is larger than ${Math.round(TEMPORARY_MEDIA_UPLOAD_LIMITS.maxBytesByKind.image / (1024 * 1024))} MB.`;
    }
    return null;
}

/** Back to this page with its params, so a remix or a prefilled prompt survives the sign-in. */
function getLoginPathForThisPage(): string {
    return `/login?returnUrl=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`;
}

/**
 * The element's copy in `uploads`: the one this page staged, while the sweep
 * still keeps it, under a fresh link; else a new upload of the file. Each run
 * used to upload every element again. `press`: the account it goes up for, and
 * the creator whose going stops it.
 */
async function stageElementFile(
    file: File,
    staged: StagedElementUpload | null,
    press: TemporaryMediaUploadOptions,
): Promise<StagedElementUpload & { signedUrl: string }> {
    if (staged && Date.now() - staged.uploadedAt < STAGED_UPLOAD_REUSE_MS) {
        try {
            return { ...staged, signedUrl: await refreshTemporaryMediaUrl(staged.storagePath, press) };
        } catch (refreshError) {
            // Gone from storage, or the link could not be renewed: the file goes up again. A press
            // given up (another account's session, another owner's form) goes no further.
            if (isUploadCancelledError(refreshError)) throw refreshError;
        }
    }
    const upload = await uploadMediaToTemporaryStorage(file, press);
    return { storagePath: upload.storagePath, signedUrl: upload.signedUrl, uploadedAt: Date.now() };
}

function readDraftSettings(value: unknown): Record<string, CatalogPrimitive> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return Object.fromEntries(Object.entries(value).filter(([, setting]) => (
        typeof setting === 'string'
        || typeof setting === 'boolean'
        || (typeof setting === 'number' && Number.isFinite(setting))
    ))) as Record<string, CatalogPrimitive>;
}

/** The output's own extension, for its download name: a PNG run is not a .jpg. */
function getImageFileExtension(imageUrl: string | null | undefined): string {
    if (!imageUrl) return 'jpg';
    let filePath = getStoredMediaLocation(imageUrl)?.filePath ?? '';
    if (!filePath) {
        try {
            const url = new URL(imageUrl, 'https://magicbooklet.invalid');
            filePath = url.searchParams.get('path') ?? url.pathname;
        } catch {
            filePath = '';
        }
    }
    const extension = filePath.split('/').pop()?.split('.').pop()?.toLowerCase() ?? '';
    if (!IMAGE_FILE_EXTENSIONS.has(extension)) return 'jpg';
    return extension === 'jpeg' ? 'jpg' : extension;
}

export interface CreateImagePrefill {
    remixId?: string | null;
    remixPostId?: string | null;
    prompt?: string | null;
    model?: string | null;
    aspectRatio?: string | null;
}

const CATALOG_HANDLED_KEYS = ['aspectRatio', 'resolution', 'qualityMode', 'googleSearch'] as const;

/** A run's model as its chip names it, where all the page knows of the run is its model: a start sent before, a run picked up on load. */
function imageModelName(modelId: unknown): string | null {
    return typeof modelId === 'string' ? (IMAGE_MODELS as Record<string, { displayName: string } | undefined>)[modelId]?.displayName ?? null : null;
}

type CreateImageClientProps = {
    prefill: CreateImagePrefill;
    /** Back from the sign-up a visitor opened here: the card that adds the welcome credits. */
    welcome?: CreatorWelcome | null;
    /** The sign-in hand-over's `?handover=` nonce on the way back: the visitor's draft moves to the account by it. */
    handoverNonce?: string | null;
    /** What a new account starts with, told to a signed-out visitor. */
    visitorWelcomeCredits?: number | null;
    /**
     * The run the server read the page opens on: its model, settings and price are drawn from the
     * first paint, until the first pick and the page's own price.
     */
    opening?: CreatorOpening | null;
    /** The shelf's posts for the empty canvas, still on their way; none for a remix. */
    startPosts?: StartPostsSource;
    /** Whether `/templates` lists a template: its ways in (the Templates tile, "Browse templates") are drawn only then. */
    templatesLive?: boolean;
};

/**
 * The image creator, drawn for one owner's form at a time: the visitor's until someone signs in,
 * then the account's, which takes the visitor's when sign-up was opened here. Another account's
 * form is a creator drawn anew (`useCreatorForm`): the earlier owner's unanswered start, run,
 * result and remix go with theirs, and nothing still under way for them is sent under the next.
 * A sign-out made in this browser gives the page back to the visitor's form, or sends a remix to
 * sign in again (`useCreatorSignOut`); a session that lapses keeps the account's.
 */
export default function CreateImageClient(props: CreateImageClientProps) {
    const { session, signedOut, signedOutHere } = useAuth();
    const formToVisitor = useCreatorSignOut(Boolean(props.prefill.remixId), signedOut, signedOutHere);
    const draft = useCreatorDraftOwner('image', session?.user?.id ?? null, props.handoverNonce ?? null, formToVisitor);
    const form = useCreatorForm(draft);
    // What the server drew for the page's viewer (the sign-up's welcome, the posts to start from, read
    // for them) is theirs: a later account's form is drawn without it.
    return (
        <ImageCreator
            key={form.key}
            {...props}
            welcome={form.pageViewer ? props.welcome : null}
            startPosts={form.pageViewer ? props.startPosts : null}
            draft={draft}
            form={form}
        />
    );
}

function ImageCreator({
    prefill,
    welcome = null,
    visitorWelcomeCredits = null,
    opening = null,
    startPosts = null,
    templatesLive = false,
    draft,
    form,
}: CreateImageClientProps & { draft: CreatorDraftOwner; form: CreatorForm }) {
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
    const [selectedModel, setSelectedModel] = useState<ModelId>((opening?.modelId ?? 'nano-banana-2') as ModelId);
    const [prompt, setPrompt] = useState('');

    // Mirrors the live prompt so the remix restore below can tell whether the
    // creator typed while /api/remix-source was still in flight.
    const promptRef = useRef(prompt);
    useEffect(() => {
        promptRef.current = prompt;
    }, [prompt]);
    const [elements, setElements] = useState<ImageElementDraft[]>([]);
    // The opening's published settings until the first pick; the page's own where it publishes none.
    const [aspectRatio, setAspectRatio] = useState(() => openingSetting<string>(opening, 'aspectRatio', 'auto'));
    const [resolution, setResolution] = useState(() => openingSetting<string>(opening, 'resolution', '1K') as ImageResolution);
    const [qualityMode, setQualityMode] = useState(() => openingSetting<string>(opening, 'qualityMode', 'standard') as ImageQualityMode);
    const [googleSearch, setGoogleSearch] = useState(() => openingSetting<boolean>(opening, 'googleSearch', false));
    const [isGenerating, setIsGenerating] = useState(false);
    const [generationTiming, setGenerationTiming] = useState<GenerationTiming | null>(null);
    const [outputImage, setOutputImage] = useState<string | null>(null);
    const [outputImages, setOutputImages] = useState<string[]>([]);
    const [latestGenerationId, setLatestGenerationId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const isBackgroundProcessing = error === BACKGROUND_PROCESSING_ERROR;
    // Watches for a newer deploy only while nothing is in flight; a press then
    // reloads onto it instead of sending from the old page.
    const { newBuildAvailable } = useDeploymentRefresh(!isGenerating && !isBackgroundProcessing);
    // The prompt the run on screen was made from: later edits must not rename it.
    const [submittedPrompt, setSubmittedPrompt] = useState('');
    // A start sent and never answered, kept until "Check again" settles it.
    const [pendingStart, setPendingStart] = useState<PendingWebStart | null>(null);
    const [pendingStartNotice, setPendingStartNotice] = useState<string | null>(null);
    const [creditRefusal, setCreditRefusal] = useState<{ message: string; credits: number | null; cost: number | null } | null>(null);
    const [elementPickNotice, setElementPickNotice] = useState<string | null>(null);
    // What a removal took with it ("Element 1 and @element_1 were removed from this draft."), as the app says it.
    const [elementRemovedNotice, setElementRemovedNotice] = useState<string | null>(null);
    const [catalogNotice, setCatalogNotice] = useState<string | null>(null);
    const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false);
    // Open settings price each of their options; the bar says when they open and close.
    const [settingsOpen, setSettingsOpen] = useState(false);
    const modelCatalog = useWebGenerationModelCatalog({ kind: 'image', selectedIds: [selectedModel], pickerOpen: isModelDropdownOpen });
    const catalogDescriptor = modelCatalog.catalog?.models.find(item => item.id === selectedModel);
    const refetchModelCatalog = modelCatalog.refetch;
    const [modelSearchQuery, setModelSearchQuery] = useState('');
    const dropdownRef = useRef<HTMLDivElement>(null);
    const hasResolvedInitialCatalogModel = useRef(false);
    // The account whose saved media this page has read in.
    const restoredPersistedMediaForUserRef = useRef<string | null>(null);
    const activeGenerationRequestKeyRef = useRef<string | null>(null);
    const generationPollAbortControllerRef = useRef<AbortController | null>(null);
    // The look, as the page opens, for a run already at work.
    const activeRunLookupRef = useRef<AbortController | null>(null);
    // Aborted as this creator goes, left or drawn anew for another owner: a check or an answer of its
    // own still out then shows nothing more and sends no one to sign in. A press already out goes on
    // under its own account; only another owner's form stops it (`form.replaced`).
    const unmountSignal = useUnmountSignal();
    const elementRefs = useRef<ImageElementDraft[]>([]);
    const promptTextareaRef = useRef<HTMLTextAreaElement>(null);
    // Bumped once a run the creator started is under way: the canvas then comes into view.
    const [canvasRevealKey, setCanvasRevealKey] = useState(0);
    // The run in flight, which the canvas names while the form changes: its frame's shape, its
    // settings' line, the credits it holds, and whether its start answered (the run is the
    // server's, so the page may be left).
    const [runShape, setRunShape] = useState<{ aspectRatio: string | null; label: string | null; cost: number | null; answered: boolean } | null>(null);
    // A run the provider failed, said on the canvas with its cause (the artboard Failed).
    const [runFailure, setRunFailure] = useState<{ message: string; cost: number | null } | null>(null);
    // Bumped when a run this page followed ends, done or failed: the canvas takes the focus.
    const [runEndKey, setRunEndKey] = useState(0);
    const [activeMentionQuery, setActiveMentionQuery] = useState<{
        query: string;
        replaceStart: number;
        replaceEnd: number;
    } | null>(null);

    // Remix State
    const remixId = prefill.remixId ?? null;
    const remixPostId = prefill.remixPostId ?? null;
    // Publishing on the canvas: the form's details, the remix's original (credited with Follow,
    // owner 2026-10-28), Posted, and a publish in flight, which Generate waits for.
    const canvasPublish = useCreatorPublish({
        generationId: latestGenerationId,
        done: Boolean(outputImage),
        accessToken: session?.access_token,
        remixPostId,
        viewerUserId: userId,
    });
    const prefillPrompt = prefill.prompt ?? null;
    const prefillModel = prefill.model ?? null;
    const prefillAspectRatio = prefill.aspectRatio ?? null;
    const [remixTitle, setRemixTitle] = useState<string | null>(null);
    // The post being remixed, which the notice names with its creator (owner, 2026-11-05).
    const [remixSourcePost, setRemixSourcePost] = useState<RemixSourcePost | null>(null);
    const [remixImageUrl, setRemixImageUrl] = useState<string | null>(null);
    const [remixSourceBundle, setRemixSourceBundle] = useState<RemixSourceBundle | null>(null);
    // The remix's links last an hour: each is renewed where it is used past that, and a link to
    // the original as the original is now (its post's copy, once it is posted).
    const renewRemixLink = useRemixLinkRenewal({
        remixId,
        remixPostId,
        formAccount,
        pageToken: session?.access_token ?? null,
        originalResult: remixSourceBundle?.result?.url ?? null,
    });
    const [remixRestoreWarning, setRemixRestoreWarning] = useState<string | null>(null);
    // The references the remix was not given, as empty boxes for the remixer's own (owner,
    // 2026-11-03): beside the form, never saved, priced or sent. A box filled leaves the list.
    const [remixSlots, setRemixSlots] = useState<RemixInputSlot[]>([]);
    // Their notice, put away for the rest of the remix, which on the web is this page's.
    const [remixSlotsNoticeDismissed, setRemixSlotsNoticeDismissed] = useState(false);
    const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
    const [isResultPreviewOpen, setIsResultPreviewOpen] = useState(false);
    // The reference opened at full size, with what the app's Reference details sheet holds under it.
    const [detailsElementId, setDetailsElementId] = useState<string | null>(null);
    const elementNames = useNameDrafts();
    const [resultPreviewImage, setResultPreviewImage] = useState<string | null>(null);
    const nowMs = useTicker(isGenerating) ?? undefined;
    // The text draft is read before the catalog settles the model, so a saved model
    // is not swapped for the catalog's default. A remix keeps no draft.
    // The owner whose saved draft has been read back; a remix keeps none.
    const [draftRestoredFor, setDraftRestoredFor] = useState<string | null>(null);
    const isDraftRestoreSettled = Boolean(remixId) || (draftOwner !== null && draftRestoredFor === draftOwner);
    // Whether the prompt carried from sign-up has come back yet: the prompt box's rule (`creator-draft-prompt.ts`).
    const carriedPromptTakenRef = useRef(false);
    const restoredDraftModelRef = useRef(false);
    // Saved settings for a model whose controls have not loaded yet.
    const pendingDraftSettingsRef = useRef<{ modelId: string; values: Record<string, CatalogPrimitive> } | null>(null);
    const unsavedDraftRef = useRef<{ owner: string; draft: ImageCreatorDraft } | null>(null);

    useEffect(() => () => {
        generationPollAbortControllerRef.current?.abort();
    }, []);


    useEffect(() => {
        if (remixId) return;
        // A route prefill intentionally seeds the editable form once it is available.
        if (prefillPrompt) setPrompt(prefillPrompt);
        if (prefillModel) setSelectedModel(prefillModel as ModelId);
        if (prefillAspectRatio) setAspectRatio(prefillAspectRatio);
    }, [prefillPrompt, prefillModel, prefillAspectRatio, remixId]);


    // Derived, not kept in `catalogNotice`: a retired model or a failed load shows only
    // while it still applies, so choosing another model or a successful reload clears
    // it. It takes the notice slot ahead of a one-off notice, which can be dismissed.
    const catalogProblem = modelCatalog.missingIds.includes(selectedModel)
        ? remixId
            ? 'This model is no longer available. Your prompt and references stay here; choose another model.'
            : 'This model is no longer available. Your draft is saved; choose another model.'
        : modelCatalog.error?.message || null;
    const modelNotice = catalogProblem ?? catalogNotice;
    const model = IMAGE_MODELS[selectedModel] ?? IMAGE_MODELS['nano-banana-2'];
    // The model's picture limit as the form has it now, for a press that waits on a fresh link: the
    // creator may choose another model meanwhile.
    const maxImagesRef = useRef(model.maxImages);
    useEffect(() => {
        maxImagesRef.current = model.maxImages;
    }, [model.maxImages]);
    const imageModelOptions = modelCatalog.summaries.filter(item => item.kind === 'image').map(item => ({ ...(IMAGE_MODELS as unknown as Record<string, typeof IMAGE_MODELS[keyof typeof IMAGE_MODELS]>)[item.id], ...item, badge: item.badge ?? '' }));
    const normalizedModelSearchQuery = modelSearchQuery.trim().toLowerCase();
    const filteredImageModelOptions = normalizedModelSearchQuery
        ? imageModelOptions.filter((imageModel) => [
            imageModel.displayName,
            imageModel.description,
            imageModel.badge,
            imageModel.supportsGoogleSearch ? 'google search grounded grounding' : '',
            imageModel.maxImages > 0 ? `reference images ${imageModel.maxImages}` : 'prompt only',
        ].join(' ').toLowerCase().includes(normalizedModelSearchQuery))
        : imageModelOptions;

    useEffect(() => {
        if (!modelCatalog.catalog || !isDraftRestoreSettled) return;
        // The first pick waits for the revision the network confirms, as the video page's does: a catalog
        // read back from the browser can name an earlier default than the one the page was drawn on.
        if (!hasResolvedInitialCatalogModel.current && modelCatalog.isCheckingRevision) return;
        const preferDefault = !hasResolvedInitialCatalogModel.current
            && !remixId
            && !prefillModel
            && !restoredDraftModelRef.current;
        const nextModelId = resolveCatalogModelId(modelCatalog.catalog, 'image', selectedModel, { preferDefault });
        if (!nextModelId) return;
        hasResolvedInitialCatalogModel.current = true;
        if (nextModelId && nextModelId !== selectedModel) {
            const nextModel = (IMAGE_MODELS as unknown as Record<string, typeof model>)[nextModelId];
            setSelectedModel(nextModelId as ModelId);
            if (!preferDefault) {
                setCatalogNotice(`Your previous image model is no longer available. Switched to ${nextModel?.displayName ?? nextModelId}.`);
            }
        }
    }, [isDraftRestoreSettled, modelCatalog.catalog, modelCatalog.isCheckingRevision, selectedModel, prefillModel, remixId]);

    // A route's own prompt, model or frame wins over the saved one, and a model's
    // settings come back only with that model. The prompt box keeps words typed on the page
    // over the saved prompt, except over the one carried from sign-up (`creator-draft-prompt.ts`).
    useEffect(() => {
        if (remixId || !draftOwner) return;
        let cancelled = false;
        const openingPrompt = prefillPrompt ?? '';
        void loadCreatorDraft<Partial<ImageCreatorDraft>>('image', draftOwner)
            .then((draft) => {
                if (cancelled) return;
                const carried = carriedDraft && !carriedPromptTakenRef.current;
                if (carried) carriedPromptTakenRef.current = true;
                // A form the sign-up's hand-over kept stays as it is, with no older draft of the account's over it.
                if (!draft || keepsVisitorForm) return;
                if (
                    !prefillPrompt
                    && typeof draft.prompt === 'string'
                    && !keepsPromptOverSavedDraft({ boxPrompt: promptRef.current, openingPrompt, savedPrompt: draft.prompt, carried })
                ) {
                    setPrompt(draft.prompt);
                }
                const draftModelId = typeof draft.modelId === 'string'
                    && (IMAGE_MODELS as unknown as Record<string, unknown>)[draft.modelId]
                    ? draft.modelId as ModelId
                    : null;
                if (!draftModelId || (prefillModel && prefillModel !== draftModelId)) return;
                if (!prefillModel) {
                    restoredDraftModelRef.current = true;
                    setSelectedModel(draftModelId);
                }
                if (!prefillAspectRatio && typeof draft.aspectRatio === 'string') setAspectRatio(draft.aspectRatio);
                if (typeof draft.resolution === 'string') setResolution(draft.resolution as ImageResolution);
                if (typeof draft.qualityMode === 'string') setQualityMode(draft.qualityMode as ImageQualityMode);
                if (typeof draft.googleSearch === 'boolean') setGoogleSearch(draft.googleSearch);
                const additionalDraftSettings = readDraftSettings(draft.additionalSettings);
                if (additionalDraftSettings) {
                    pendingDraftSettingsRef.current = { modelId: draftModelId, values: additionalDraftSettings };
                }
            })
            .catch(() => {
                // An unreadable draft leaves the form as it opened.
            })
            .finally(() => {
                if (!cancelled) setDraftRestoredFor(draftOwner);
            });
        return () => {
            cancelled = true;
        };
    }, [carriedDraft, keepsVisitorForm, prefillAspectRatio, prefillModel, prefillPrompt, remixId, draftOwner]);

    useEffect(() => {
        // What the creators saved before media was kept per account belonged to no one in particular.
        void purgeLegacyPersistedMedia().catch(() => undefined);
    }, []);

    const persistUploadedImageElements = useCallback(async (nextElements: ImageElementDraft[]) => {
        // Nothing from a form another owner's has replaced: a press or a save still out for it would
        // write the earlier owner's pictures back, after a sign-out that cleared them too.
        if (remixId || !draftOwner || form.replaced.aborted) {
            return;
        }

        const persistableElements = nextElements
            .filter((element) => element.file && element.source === 'upload')
            .map((element) => ({
                id: element.id,
                displayName: element.displayName,
                handle: element.handle,
                file: element.file as File,
                staged: element.staged,
            }));

        await setPersistedImageElementRecords(
            scopedPersistedMediaKey(PERSISTED_MEDIA_KEYS.createImageElements, draftOwner),
            persistableElements
        );
    }, [form.replaced, remixId, draftOwner]);

    const commitElements = useCallback((nextElements: ImageElementDraft[]) => {
        elementRefs.current = nextElements;
        setElements(nextElements);
    }, []);

    const updateMentionState = (nextPrompt: string, caretIndex?: number) => {
        const fallbackCaret = typeof caretIndex === 'number'
            ? caretIndex
            : (promptTextareaRef.current?.selectionStart ?? nextPrompt.length);
        setActiveMentionQuery(getMentionQueryAtCaret(nextPrompt, fallbackCaret));
    };

    // When model or aspect changes, clamp model-specific controls, by the rule the model
    // list prices each model with (`fitImageFormToModel`).
    useEffect(() => {
        if (!modelCatalog.detailsReady) return;
        const fitted = fitImageFormToModel(selectedModel, { aspectRatio, resolution, qualityMode, googleSearch });
        if (!fitted) return;
        if (fitted.aspectRatio !== aspectRatio || fitted.resolution !== resolution) {
            setCatalogNotice('Model settings changed. Unsupported choices were reset; your prompt and references are preserved.');
        }
        if (fitted.aspectRatio !== aspectRatio) setAspectRatio(fitted.aspectRatio);
        if (fitted.resolution !== resolution) setResolution(fitted.resolution as ImageResolution);
        if (fitted.googleSearch !== googleSearch) setGoogleSearch(fitted.googleSearch);
        if (fitted.qualityMode !== qualityMode) setQualityMode(fitted.qualityMode as ImageQualityMode);
    }, [aspectRatio, googleSearch, modelCatalog.detailsReady, qualityMode, resolution, selectedModel]);

    // Close dropdown on click outside
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setIsModelDropdownOpen(false);
                setModelSearchQuery('');
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // The remix's original, read once for this form (`useRemixSourceRead`), and put on the form with
    // what the creator did while it loaded kept: words they typed, a model or setting they picked by
    // hand, and pictures they added, beside which the original's fill the room the model has left.
    const remixRead = useRemixSourceRead<ImageRemixField>({
        remixId,
        remixPostId,
        pageToken: session?.access_token ?? null,
        formAccount,
        promptRef,
        onSource: (bundle, edits) => {
            setRemixSourceBundle(bundle);
            setRemixTitle(bundle.generation.title);
            setRemixSourcePost(bundle.sourcePost ?? null);
            if (!edits.prompt) setPrompt(bundle.generation.prompt);
            setRemixImageUrl(bundle.result?.mediaType === 'image' ? bundle.result.url : null);
            setRemixRestoreWarning(getRemixRestoreWarning(bundle.restoreIssues));
            setRemixSlots(readRemixInputSlots(bundle));
            setRemixSlotsNoticeDismissed(false);

            // The original's model and settings, whatever the balance (#649), but for each the creator
            // picked by hand meanwhile: the model checks below are its.
            const settings = bundle.workflowSettings as ImageWorkflowSettings | null;
            const originalModelId = settings?.model && IMAGE_MODELS[settings.model] ? settings.model : null;
            const nextModelId = edits.byHand('model') ? selectedModel : originalModelId ?? 'nano-banana-2';
            const nextModel = IMAGE_MODELS[nextModelId] ?? IMAGE_MODELS['nano-banana-2'];
            if (originalModelId && !edits.byHand('model')) setSelectedModel(originalModelId);
            const nextAspectRatio = !edits.byHand('aspectRatio') && settings?.aspectRatio ? settings.aspectRatio : aspectRatio;
            if (nextAspectRatio !== aspectRatio) setAspectRatio(nextAspectRatio);
            if (
                !edits.byHand('resolution')
                && settings?.resolution
                && getImageResolutionOptions(nextModelId, nextAspectRatio).includes(settings.resolution as ImageResolution)
            ) {
                setResolution(settings.resolution as ImageResolution);
            }
            if (!edits.byHand('qualityMode') && settings?.qualityMode && getImageQualityModes(nextModelId).includes(settings.qualityMode)) {
                setQualityMode(settings.qualityMode);
            }
            if (!edits.byHand('googleSearch') && settings?.googleSearch !== undefined) setGoogleSearch(settings.googleSearch);

            // The pictures the creator added stay, after the original's (whose handles the original's
            // words name); a remix form holds no picture of anyone else's before its answer.
            const ownPictures = elementRefs.current.filter((element) => element.source === 'upload');
            const originalPictures = bundle.inputs.image?.elements ?? [];
            const restoredSeeds = createRemixElementSeeds(originalPictures, Math.max(0, nextModel.maxImages - ownPictures.length));
            // A model whose cap fell since the run, or the creator's own pictures, leave room for fewer
            // of the original's: the first come back, and it says so.
            const capWarning = getRemixReferenceCapWarning(originalPictures, nextModel.maxImages, nextModel.displayName, ownPictures.length);
            if (capWarning) setRemixRestoreWarning((current) => joinRemixRestoreWarnings(current, capWarning));

            if (restoredSeeds.length > 0) {
                // Where their words stay, their own pictures keep the handles those words name.
                commitElements(hydrateImageElements(remixReferencesBesideOwn<ImageElementSeed>(restoredSeeds, ownPictures, edits.prompt)));
            }
        },
    });

    useEffect(() => {
        elementRefs.current = elements;
    }, [elements]);

    useEffect(() => {
        return () => {
            elementRefs.current.forEach((element) => {
                revokePreviewUrl(element.previewUrl);
            });
        };
    }, []);

    const loadPersistedElements = useCallback(async () => {
        if (remixId || !draftOwner) {
            return;
        }

        try {
            const savedElementRecords = await getPersistedImageElementRecords(
                scopedPersistedMediaKey(PERSISTED_MEDIA_KEYS.createImageElements, draftOwner)
            );
            if (savedElementRecords.length === 0) return;

            commitElements(hydrateImageElements(
                savedElementRecords.map((element) => ({
                    id: element.id,
                    displayName: element.displayName,
                    handle: element.handle,
                    file: element.file,
                    previewUrl: URL.createObjectURL(element.file),
                    source: 'upload',
                    staged: element.staged ?? null,
                }))
            ));
        } catch (err) {
            console.error('Error loading persisted image elements:', err);
        }
    }, [commitElements, remixId, draftOwner]);

    useEffect(() => {
        if (!draftOwner || restoredPersistedMediaForUserRef.current === draftOwner) return;
        restoredPersistedMediaForUserRef.current = draftOwner;

        // A form the sign-up's hand-over kept stays as it is, with no older picture of the account's over it.
        if (!keepsVisitorForm) void loadPersistedElements();
    }, [keepsVisitorForm, loadPersistedElements, draftOwner]);

    useEffect(() => {
        if (remixId) return;

        const restoreWhenReturning = () => {
            if (document.visibilityState === 'visible' && elementRefs.current.length === 0) {
                void loadPersistedElements();
            }
        };

        window.addEventListener('focus', restoreWhenReturning);
        document.addEventListener('visibilitychange', restoreWhenReturning);

        return () => {
            window.removeEventListener('focus', restoreWhenReturning);
            document.removeEventListener('visibilitychange', restoreWhenReturning);
        };
    }, [loadPersistedElements, remixId]);

    // Leaving writes with the callback of the last render: a page that is only left keeps its last
    // pictures, and a form another owner's has replaced writes none (`persistUploadedImageElements`).
    const persistElementsOnLeaveRef = useRef(persistUploadedImageElements);
    useEffect(() => {
        persistElementsOnLeaveRef.current = persistUploadedImageElements;
    }, [persistUploadedImageElements]);
    useEffect(() => () => {
        if (elementRefs.current.length > 0) {
            void persistElementsOnLeaveRef.current(elementRefs.current);
        }
    }, []);

    const processImageFiles = async (files: FileList | File[]) => {
        const pickedFiles = Array.from(files);
        if (pickedFiles.length === 0) return;

        // The sign step's own limits, checked as a file is added.
        const refusals: string[] = [];
        const validFiles = pickedFiles.filter((file) => {
            const refusal = imageFileRefusal(file);
            if (refusal) refusals.push(refusal);
            return !refusal;
        });

        const currentElements = elementRefs.current;
        const availableSlots = Math.max(0, model.maxImages - currentElements.length);
        const filesToAdd = validFiles.slice(0, availableSlots);
        if (filesToAdd.length < validFiles.length) {
            refusals.push(filesToAdd.length > 0
                ? `Added ${filesToAdd.length} of ${validFiles.length} images to stay within this model’s ${model.maxImages}-image limit.`
                : `This model takes up to ${model.maxImages} image${model.maxImages === 1 ? '' : 's'}. Remove one to add another.`);
        }
        setElementPickNotice(refusals.length > 0 ? refusals.join(' ') : null);
        setElementRemovedNotice(null);

        if (filesToAdd.length === 0) {
            return;
        }

        const newElements = hydrateImageElements(filesToAdd.map((file, index) => ({
            displayName: `Element ${currentElements.length + index + 1}`,
            file,
            previewUrl: URL.createObjectURL(file),
            source: 'upload',
        })));

        const nextElements = hydrateImageElements([...currentElements, ...newElements]);
        commitElements(nextElements);
        await persistUploadedImageElements(nextElements);
    };

    /**
     * The remixer's own picture in a remix's empty slot: a reference of theirs, named as both creators
     * name a fill (`remixSlotFillNaming`: "product" under the @product the prompt mentions it by, or the
     * box's own name), so the prompt works unchanged. The checks of an add hold: a file the sign step
     * refuses, or one past the model's limit, leaves the box.
     */
    const fillReferenceImageSlot = async (slot: RemixInputSlot, files: File[]) => {
        const [file] = files;
        if (!file) return;
        const refusal = imageFileRefusal(file);
        if (refusal) {
            setElementPickNotice(refusal);
            return;
        }
        const currentElements = elementRefs.current;
        if (currentElements.length >= model.maxImages) {
            setElementPickNotice(`This model takes up to ${model.maxImages} image${model.maxImages === 1 ? '' : 's'}. Remove one to add another.`);
            return;
        }
        setElementPickNotice(null);
        setElementRemovedNotice(null);
        const naming = remixSlotFillNaming(slot);
        const nextElements = hydrateImageElements([...currentElements, {
            displayName: naming.displayName,
            handle: naming.handle,
            file,
            previewUrl: URL.createObjectURL(file),
            source: 'upload',
        }]);
        commitElements(nextElements);
        setRemixSlots((slots) => withoutRemixInputSlot(slots, slot.id));
        await persistUploadedImageElements(nextElements);
    };

    // A question about a picture is moot once the pictures change while it is up: it is answered
    // "keep". Which pictures, not their array: an upload landing on one replaced the array and
    // took the question down unasked.
    const confirmElementRemoval = useConfirmation(elements.map((element) => element.id).join('|'));
    // The prompt as it is now, read again once the question is answered: an Enhance or a restored
    // prompt can land while it is up.
    const latestPrompt = useRef(prompt);
    useLayoutEffect(() => {
        latestPrompt.current = prompt;
    });

    /**
     * Remove, as the app's: asked first, since a picture the creator picked cannot be brought
     * back, and its handle leaves the prompt with it, so no mention is left naming nothing.
     */
    const handleRemoveElement = async (elementId: string): Promise<boolean> => {
        const target = elementRefs.current.find((element) => element.id === elementId);
        if (!target) return false;
        const removed = await confirmElementRemoval({
            title: `Remove ${target.displayName}?`,
            message: extractPromptHandles(latestPrompt.current).includes(target.handle)
                ? `${target.displayName} and ${target.handle} will be removed from this draft.`
                : `${target.displayName} will be removed from this draft.`,
            confirmLabel: 'Remove',
            tone: 'danger',
        });
        if (!removed) return false;
        const mentioned = extractPromptHandles(latestPrompt.current).includes(target.handle);

        const currentElements = elementRefs.current;
        const removedElement = currentElements.find((element) => element.id === elementId);
        if (!removedElement) return false;
        revokePreviewUrl(removedElement.previewUrl);

        const nextElements = hydrateImageElements(
            currentElements.filter((element) => element.id !== elementId)
        );
        elementNames.dropDraft(elementId);
        setElementPickNotice(null);
        commitElements(nextElements);
        if (mentioned) setPrompt((currentPrompt) => removePromptHandle(currentPrompt, removedElement.handle));
        setElementRemovedNotice(mentioned
            ? `${removedElement.displayName} and ${removedElement.handle} were removed from this draft.`
            : `${removedElement.displayName} was removed from this draft.`);
        focusReferenceAddBox('images');
        await persistUploadedImageElements(nextElements);
        return true;
    };

    /**
     * Replace, as the app's: a new picture in the reference's place, under the same name and
     * handle, so the prompt that mentions it is right as it is. The checks of an add hold.
     */
    const handleReplaceElement = async (elementId: string, file: File) => {
        const refusal = imageFileRefusal(file);
        setElementPickNotice(refusal);
        setElementRemovedNotice(null);
        if (refusal) return;
        const currentElements = elementRefs.current;
        const target = currentElements.find((element) => element.id === elementId);
        if (!target) return;
        revokePreviewUrl(target.previewUrl);
        const nextElements = hydrateImageElements(currentElements.map((element): ImageElementSeed => (element.id === elementId ? {
            id: element.id,
            displayName: element.displayName,
            handle: element.handle,
            file,
            previewUrl: URL.createObjectURL(file),
            source: 'upload',
        } : element)));
        commitElements(nextElements);
        await persistUploadedImageElements(nextElements);
    };

    const handleElementRename = async (elementId: string, nextDisplayName: string) => {
        const currentElements = elementRefs.current;
        const nextElements = hydrateImageElements(
            currentElements.map((element) => (
                element.id === elementId
                    // Without its handle, the element takes the handle of its new name.
                    ? { ...element, displayName: nextDisplayName, handle: null }
                    : element
            ))
        );
        const replacements = createElementHandleReplacementMap(currentElements, nextElements);

        commitElements(nextElements);
        await persistUploadedImageElements(nextElements);
        if (replacements.size > 0) {
            setPrompt((currentPrompt) => {
                const nextPrompt = replacePromptHandles(currentPrompt, replacements);
                requestAnimationFrame(() => updateMentionState(nextPrompt));
                return nextPrompt;
            });
            return;
        }

        requestAnimationFrame(() => updateMentionState(prompt));
    };

    const handleElementDraftChange = (elementId: string, nextValue: string) => {
        elementNames.setDraft(elementId, nextValue);
    };

    const commitElementDraft = async (elementId: string) => {
        const draftValue = elementNames.takeDraft(elementId);
        if (draftValue === undefined) {
            return;
        }

        const trimmed = draftValue.trim();
        if (!trimmed) {
            return;
        }

        const currentElement = elementRefs.current.find((element) => element.id === elementId);
        if (!currentElement || currentElement.displayName === trimmed) {
            return;
        }

        await handleElementRename(elementId, trimmed);
    };

    const handlePromptChange = (value: string, caretIndex?: number) => {
        setPrompt(value);
        updateMentionState(value, caretIndex);
    };

    // Typed into the server's HTML before this page's script ran, where no React heard it.
    useTypedBeforeHydration(promptTextareaRef, { drawn: prompt, enabled: !remixId && !prefillPrompt, onTyped: handlePromptChange });

    const handleInsertElementHandle = (handle: string) => {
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

    const syncPromptCaretState = () => {
        updateMentionState(prompt);
    };

    // A press of "Use as reference" under way: it waits on a fresh link to the original past its hour.
    const [isAddingOriginal, setIsAddingOriginal] = useState(false);
    const handleUseOriginalResultAsReference = async () => {
        if (!remixSourceBundle) {
            return;
        }
        // Asked before the remix is read again for a link, so a press refused reads nothing, and
        // again once the link is in, as the form may have changed meanwhile.
        const refused = () => {
            const maxImages = maxImagesRef.current;
            if (elementRefs.current.length >= maxImages) {
                setError(`This model supports up to ${maxImages} reference image${maxImages === 1 ? '' : 's'}.`);
                return true;
            }
            return elementRefs.current.some((element) => isRemixResultReference(element, remixSourceBundle.generation.id));
        };
        if (refused()) return;
        let resultUrl = remixSourceBundle.result?.url ?? null;
        // The link the remix was read with lasts an hour: past it the picture was drawn from a link
        // storage refuses. One about to lapse is renewed first.
        if (resultUrl && isSignedMediaUrlExpiring(resultUrl)) {
            setIsAddingOriginal(true);
            try {
                resultUrl = await renewRemixLink(resultUrl);
            } finally {
                setIsAddingOriginal(false);
            }
            if (unmountSignal.current.aborted || refused()) return;
        }

        const nextElement = createRemixResultReferenceElement(remixSourceBundle, resultUrl);
        if (!nextElement) {
            return;
        }

        const nextElements = hydrateImageElements([...elementRefs.current, nextElement]);
        commitElements(nextElements);
        void persistUploadedImageElements(nextElements);
    };

    const handoffToBackgroundProcessing = (startedAtMs: number) => {
        setError(BACKGROUND_PROCESSING_ERROR);
        setGenerationTiming((current) => freezeGenerationTiming(
            current ?? createLocalGenerationTiming({
                kind: 'image',
                phaseLabel: 'Generating image',
                startedAtMs,
                estimatedTotalMs: estimateGenerationDurationMs({
                    kind: 'image',
                    model: selectedModel,
                    resolution,
                    referenceCount: elements.length,
                }),
            }),
            Date.now()
        ));
    };

    const pollPrediction = async (
        predictionId: string,
        startedAtMs: number,
        estimatedTotalMs: number | null
    ): Promise<{ output: string; outputs: string[]; timing: GenerationTiming | null }> => {
        const pollController = new AbortController();
        generationPollAbortControllerRef.current?.abort();
        generationPollAbortControllerRef.current = pollController;
        const pollingStartedAt = Date.now();

        try {
            while (Date.now() - pollingStartedAt < 5 * 60 * 1000) {
                let data: GenerationStatusResponse;
                try {
                    // The token is read for every check: a run can outlive the one it started with.
                    data = await fetchGenerationStatusWithRetry({
                        url: `/api/generate-image?id=${predictionId}`,
                        getAccessToken: readAccessToken,
                        signal: pollController.signal,
                    });
                } catch (statusError) {
                    if (isGenerationStatusAbortError(statusError)) throw statusError;
                    // Checks that keep failing say nothing about the run, which goes on with
                    // the credits it took: Studio follows it from here.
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
                        kind: 'image',
                        phaseLabel: 'Waiting for provider',
                        startedAtMs,
                        estimatedTotalMs,
                    }));
                }

                if (data.status === 'succeeded') {
                    const outputs = Array.isArray(data.outputs) && data.outputs.length > 0
                        ? data.outputs.filter((url): url is string => typeof url === 'string' && url.length > 0)
                        : (data.output ? [data.output] : []);

                    return {
                        output: data.output || outputs[0] || '',
                        outputs,
                        timing: data.timing ?? null,
                    };
                }

                if (data.status === 'failed') {
                    throw new ImageRunFailedError(data.error || 'Image generation failed');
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

    const additionalSettings = useAdditionalCatalogSettings(catalogDescriptor, CATALOG_HANDLED_KEYS);
    // One settings object for the price and the run. The start used to send a fixed
    // list with JPG written in, so an output format that was chosen and quoted was dropped.
    const generationSettings = useMemo(() => ({
        aspectRatio,
        resolution,
        qualityMode,
        googleSearch: model.supportsGoogleSearch ? googleSearch : false,
        ...additionalSettings.settings,
    }), [additionalSettings.settings, aspectRatio, googleSearch, model.supportsGoogleSearch, qualityMode, resolution]);
    // Only what the request carries is priced and sent: a model that takes fewer pictures
    // (none, when it is prompt-only) leaves the rest on the grid unsent. The price is the
    // server's quote of these inputs, as the server quotes the run it starts, and the run
    // is posted from them; the quote counted every picture on the grid.
    const runInputs = useMemo(() => planImageRunInputs(elements, model.maxImages), [elements, model.maxImages]);
    const quoteRequest = useMemo(() => modelCatalog.catalog && modelCatalog.detailsReady ? catalogRunQuoteInput({
        kind: 'image' as const,
        modelId: selectedModel,
        catalogRevision: modelCatalog.catalog.revision,
        settings: generationSettings,
        inputs: runInputs,
    }) : null, [generationSettings, modelCatalog.catalog, modelCatalog.detailsReady, runInputs, selectedModel]);

    const applyRestoredAdditionalSetting = additionalSettings.onChange;
    useEffect(() => {
        const pending = pendingDraftSettingsRef.current;
        if (!pending || catalogDescriptor?.id !== pending.modelId) return;
        pendingDraftSettingsRef.current = null;
        for (const [key, value] of Object.entries(pending.values)) {
            applyRestoredAdditionalSetting(key, value);
        }
    }, [applyRestoredAdditionalSetting, catalogDescriptor]);

    const imageCreatorDraft = useMemo<ImageCreatorDraft>(() => ({
        prompt,
        modelId: selectedModel,
        aspectRatio,
        resolution,
        qualityMode,
        googleSearch,
        additionalSettings: additionalSettings.settings,
    }), [additionalSettings.settings, aspectRatio, googleSearch, prompt, qualityMode, resolution, selectedModel]);
    const getDraftToSave = useCallback((): ImageCreatorDraft => {
        const pending = pendingDraftSettingsRef.current;
        return pending && pending.modelId === imageCreatorDraft.modelId
            ? { ...imageCreatorDraft, additionalSettings: pending.values }
            : imageCreatorDraft;
    }, [imageCreatorDraft]);
    useEffect(() => {
        if (remixId || !draftOwner || !isDraftRestoreSettled) {
            unsavedDraftRef.current = null;
            return;
        }
        const entry = { owner: draftOwner, draft: getDraftToSave() };
        unsavedDraftRef.current = entry;
        const timer = window.setTimeout(() => {
            if (unsavedDraftRef.current === entry) unsavedDraftRef.current = null;
            void saveCreatorDraft('image', entry.owner, entry.draft).catch(() => undefined);
        }, CREATOR_DRAFT_SAVE_DELAY_MS);
        return () => window.clearTimeout(timer);
    }, [getDraftToSave, isDraftRestoreSettled, remixId, draftOwner]);
    useEffect(() => () => {
        // Leaving inside the wait, through the Top Up link say, still keeps the last edit. A form
        // another owner's has replaced keeps it unsaved: its owner may have just signed out.
        const entry = unsavedDraftRef.current;
        if (entry && !form.replaced.aborted) void saveCreatorDraft('image', entry.owner, entry.draft).catch(() => undefined);
    }, [form.replaced]);
    const saveDraftNow = async () => {
        if (remixId || !draftOwner) return;
        unsavedDraftRef.current = null;
        await Promise.allSettled([
            isDraftRestoreSettled ? saveCreatorDraft('image', draftOwner, getDraftToSave()) : Promise.resolve(),
            persistUploadedImageElements(elementRefs.current),
        ]);
    };
    /**
     * Sends a visitor to the sign-in page for what they pressed (owner, 2026-11-09: the page, not a
     * sheet), with the form saved for the way back and the draft marked for the account.
     */
    const openSignUp = async () => {
        if (leavingForSignInRef.current) return;
        leavingForSignInRef.current = true;
        // The text only: the pictures were saved as each was added, and writing every
        // one again held the way to sign-in back on a phone.
        if (!remixId && draftOwner && isDraftRestoreSettled) {
            unsavedDraftRef.current = null;
            await saveCreatorDraft('image', draftOwner, getDraftToSave()).catch(() => undefined);
        }
        router.push(creatorSignInPath('image', draftOwner === VISITOR_DRAFT_OWNER));
    };
    /** Onto the current build, with the draft saved first: it comes back after the reload. */
    const reloadPage = async () => {
        await saveDraftNow();
        reloadForNewerBuild();
    };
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
        run: { modelId: selectedModel, settings: generationSettings, inputs: runInputs },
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
    const currentCost = quoteUi.costCredits;
    // The price the bar names, on Generate and under it: the page's own, or until it is in, the
    // server's for the run the page opened on.
    const notedCost = quoteUi.shownCost;
    const availableResolutions = getImageResolutionOptions(selectedModel, aspectRatio);
    // Descriptor-derived where the catalog is available: a resolution control offering a
    // single value is a fixed setting, not a choice worth rendering. Falls back to the
    // per-model list before the catalog loads.
    const imageAffordances = getImageInputAffordances(
        (model as { catalogDescriptor?: GenerationModelDescriptor }).catalogDescriptor,
    );
    const showResolutionControl = imageAffordances?.showResolutionControl
        ?? supportsImageResolutionControl(selectedModel);
    const isGrokImageModel = selectedModel === 'grok-imagine-image';
    const qualityModes = getImageQualityModes(selectedModel);
    const insufficientCredits = userCredits !== null && currentCost !== null && userCredits < currentCost;
    // The server's own refusal, shown until the balance or the price on screen moves:
    // the balance read again then speaks for itself.
    const creditRefusalMessage = creditRefusal
        && creditRefusal.credits === userCredits
        && creditRefusal.cost === currentCost
        ? creditRefusal.message
        : null;
    const showTopUp = insufficientCredits || Boolean(creditRefusalMessage);

    // The model list and the settings priced (owner, 2026-10-28): every model at this run's
    // settings, as the page lands on it, and every option of the settings, read against the
    // balance or a visitor's welcome credits.
    const listBalance = isVisitor ? visitorWelcomeCredits : userCredits;
    const pageForm = useMemo<ImageFormSettings>(() => ({
        aspectRatio, resolution, qualityMode, googleSearch: model.supportsGoogleSearch ? googleSearch : false,
    }), [aspectRatio, resolution, qualityMode, googleSearch, model.supportsGoogleSearch]);
    const imageModelIdsKey = imageModelOptions.map((option) => option.id).join(',');
    const ensureModelDetails = modelCatalog.ensureDetails;
    useEffect(() => {
        if (isModelDropdownOpen && imageModelIdsKey) ensureModelDetails?.(imageModelIdsKey.split(','));
    }, [ensureModelDetails, isModelDropdownOpen, imageModelIdsKey]);
    const modelRuns = useMemo(() => {
        const catalog = modelCatalog.catalog;
        const runs = new Map<string, ImageRunOnModel<ImageElementDraft>>();
        if (!isModelDropdownOpen || !catalog || !imageModelIdsKey) return runs;
        const detailed = new Set(catalog.models.map((detail) => detail.id));
        for (const id of imageModelIdsKey.split(',')) {
            if (id === selectedModel || !detailed.has(id)) continue;
            const run = imageRunOnModel({ modelId: id, catalogRevision: catalog.revision, form: pageForm, elements });
            if (run) runs.set(id, run);
        }
        return runs;
    }, [isModelDropdownOpen, modelCatalog.catalog, imageModelIdsKey, selectedModel, pageForm, elements]);
    // Each option is the run with that option, as the clamp would leave it: a ratio moves
    // the resolution where the model ties the two (GPT Image 2's 4K is 16:9's alone).
    const settingsAxes = useMemo<Array<readonly [string, readonly CatalogPrimitive[]]>>(() => [
        ['aspectRatio', model.aspectRatios],
        showResolutionControl ? ['resolution', availableResolutions] : ['qualityMode', qualityModes],
    ], [model.aspectRatios, showResolutionControl, availableResolutions, qualityModes]);
    const variants = useMemo(() => (settingsOpen ? settingsVariants(quoteRequest, settingsAxes, (settings) => ({
        ...settings,
        ...fitImageFormToModel(selectedModel, settings as ImageFormSettings),
    })) : NO_SETTINGS_VARIANTS), [settingsOpen, quoteRequest, settingsAxes, selectedModel]);
    const priceOf = useQuotePrices([...[...modelRuns.values()].map((run) => run.quoteInput), ...variants.values()]);
    const optionPrice = optionPricesOf(variants, priceOf, listBalance, isVisitor ? 'the free credits' : 'your balance');
    // Decided once every ratio's price is in, so re-pricing a setting keeps the panel still.
    const optionPricePending = optionPricePendingOf(variants, priceOf);
    const sameRatioPrice = useSamePriceForEach(
        model.aspectRatios.map((ratio) => optionPrice('aspectRatio', ratio)?.cost ?? null),
        model.aspectRatios.some((ratio) => optionPricePending('aspectRatio', ratio)),
        selectedModel,
    );
    // A page the start keeps refusing at its own price waits for a reload, not another press.
    const quotePending = quoteUi.blocksGenerate || quoteState.pageOutOfDate;
    const quoteRetry = quoteState.status === 'error' ? <StudioQuoteRetry message={quoteUi.message} onRetry={quoteState.retry} /> : null;
    // Only what the request carries can be mentioned: the server refuses a mention
    // of a picture it was not sent.
    const sentElements = runInputs.map((input) => input.element);
    const sentElementHandles = sentElements.map((element) => element.handle);
    // What Enhance keeps: the references the run sends, and the remix's empty boxes the prompt
    // mentions, placed or not, so a rewrite never takes a box's mention out (2026-11-03). A prompt
    // naming either is polished around rather than rewritten.
    // A box a reference the remixer holds already answers is no box to fill (`remixSlotAnsweringHandles`, as the app reads it).
    const openRemixSlots = openRemixInputSlots(remixSlots, remixSlotAnsweringHandles({ pictures: elements.map((element) => element.handle) }));
    const enhancerReferences = withRemixSlotEnhancerReferences(
        sentElements.map((element) => ({ handle: element.handle, displayName: element.displayName })),
        openRemixSlots,
        prompt,
    );
    const promptMentions = extractPromptHandles(prompt);
    const isElementEnhancementLocked = enhancerReferences.some((reference) => promptMentions.includes(reference.handle));
    const staleElementMentions = findUnknownPromptHandles(prompt, sentElementHandles);
    // A remix's empty boxes for the references it was not given, drawn after the restored ones
    // while the model takes references. A prompt-only model has no place for them: they wait for a
    // switch back, where they are drawn as they were left.
    const imageSlots = openRemixSlots.filter((slot) => slot.role === 'reference_image');
    const referenceImageSlots = model.maxImages > 0 ? imageSlots : [];
    const unplacedImageSlots = model.maxImages > 0 ? [] : imageSlots;
    // A mention of an empty box's handle asks for the remixer's own in that box, or says the model
    // has no place for it; any other unknown mention keeps its words. Each holds the run, as the
    // server refuses them all.
    const slotMentions = readRemixSlotMentions(staleElementMentions, { placed: referenceImageSlots, unplaced: unplacedImageSlots });
    const unknownElementMentions = slotMentions.other;
    const heldSlotsMessage = remixSlotMentionsMessage(slotMentions, model.displayName);
    const remixSlotsNotice = remixSlotsNoticeDismissed ? null : remixInputSlotsNotice(referenceImageSlots.length);
    // The selected model's own prompt limit (Kie refuses past it), counted as the run
    // sends the prompt. Text past it is kept and marked over, after a paste or a switch to
    // a model with a lower limit alike, and the run waits with the start's own words.
    const hasReferenceImages = sentElements.length > 0;
    const promptMeter = promptLengthMeter(prompt, promptLimitFor(selectedModel, { hasReferenceImages }).maxLength);
    const promptLimitMessage = prompt.trim()
        ? creatorPromptViolation(selectedModel, model.displayName, { prompt, hasReferenceImages })
        : null;
    // Derived, not kept in `error`: it clears the moment the references fit the model
    // again, instead of lingering until the next generation.
    const referenceLimitMessage = modelCatalog.detailsReady && elements.length > model.maxImages
        ? model.maxImages > 0
            ? `This model now supports ${model.maxImages} reference image${model.maxImages === 1 ? '' : 's'}. Your references are preserved; remove extras or choose another model.`
            : `${model.displayName} does not take reference images. Your references are preserved; remove them or choose another model.`
        : null;
    const mentionSuggestions = activeMentionQuery
        ? sentElements.filter((element) => {
            const normalizedQuery = activeMentionQuery.query.toLowerCase();
            if (!normalizedQuery) return true;

            return (
                element.handle.toLowerCase().includes(`@${normalizedQuery}`) ||
                element.displayName.toLowerCase().includes(normalizedQuery)
            );
        })
        : [];
    const mentionMenu = useCreatorMentionMenu({
        mention: activeMentionQuery,
        suggestions: mentionSuggestions,
        onInsert: handleInsertElementHandle,
    });

    // The run's settings read back as the app's bar reads them: "1K · AUTO · JPG". The format is the
    // model's descriptor's; until that is in, the opening's for the model the page opened on.
    const outputFormat = additionalSettings.settings.outputFormat
        ?? (selectedModel === opening?.modelId ? opening.settings.outputFormat : undefined);
    const settingsSummary = [
        showResolutionControl
            ? resolution
            : qualityModes.length > 0
                // Grok prices an edit apart from its quality modes.
                ? `${qualityMode}${isGrokImageModel && elements.length > 0 ? ' edit' : ''}`
                : null,
        aspectRatio,
        typeof outputFormat === 'string' ? outputFormat : null,
    ]
        .filter((value): value is string => typeof value === 'string' && value.length > 0)
        .map((value) => value.toUpperCase())
        .join(' · ') || 'Settings';

    const forgetPendingStart = () => {
        clearPendingWebStart('image');
        setPendingStart(null);
        setPendingStartNotice(null);
    };

    const handleStartRefusal = (refusal: unknown, run: CatalogGenerationRequestPayload) => {
        // From here on the page names only its own quotes: a price asked again after a refusal
        // (`cost_changed`) is on its way, never the one the page opened on.
        openingPrice.settle();
        if (refusal instanceof WebCatalogRequestError && refusal.status === 401) {
            // The session lapsed after the press: back through sign-in, with the draft kept.
            void saveDraftNow().then(() => router.push(getLoginPathForThisPage()));
            return;
        }
        const message = refusal instanceof Error && refusal.message ? refusal.message : 'Failed to start generation';
        const code = refusal instanceof WebCatalogRequestError ? refusal.code : undefined;
        if (code === 'CATALOG_CHANGED' || code === 'MODEL_UNAVAILABLE') {
            setCatalogNotice('Model settings changed. Review the refreshed options before generating.');
            refetchModelCatalog();
        }
        if (code === 'insufficient_credits') {
            // The balance on screen was out of date: read it again, and offer the top-up.
            window.dispatchEvent(new Event('credits_updated'));
            setCreditRefusal({ message, credits: userCredits, cost: currentCost });
            return;
        }
        if (code === 'invalid_input_media') {
            // A staged copy the server could not use goes up again from its file next time.
            commitElements(elementRefs.current.map((element) => (element.staged ? { ...element, staged: null } : element)));
            void persistUploadedImageElements(elementRefs.current);
        }
        setError(message);
        if (code === 'prompt_blocked' || code === 'INVALID_GENERATION_REQUEST') {
            promptTextareaRef.current?.focus();
        } else if (code === 'cost_changed') {
            // Priced again at once: Generate shows what the run costs now, and the
            // next press sends that price.
            quoteState.costChanged(run);
        }
    };

    const followRun = async (
        predictionId: string,
        // `followed`: the creator started this run here, so its end moves the focus; a run picked up on load leaves the page be.
        run: { startedAtMs: number; estimatedTotalMs: number | null; cost: number | null; generationId: string | null; followed: boolean },
    ) => {
        const held = run.cost;
        setRunShape((current) => (current ? { ...current, cost: held ?? current.cost, answered: true } : current));
        try {
            const result = await pollPrediction(predictionId, run.startedAtMs, run.estimatedTotalMs);
            setOutputImage(result.output);
            setOutputImages(result.outputs);
            if (run.followed) setRunEndKey((key) => key + 1);
            if (result.timing) {
                setGenerationTiming(result.timing);
            }
        } catch (err) {
            if (isGenerationStatusAbortError(err)) return;
            if (err instanceof Error && err.message === BACKGROUND_PROCESSING_ERROR) {
                handoffToBackgroundProcessing(run.startedAtMs);
                return;
            }
            if (err instanceof ImageRunFailedError) {
                // The failure returned the credits; the balance on screen still has them spent.
                window.dispatchEvent(new Event('credits_updated'));
                setRunFailure({ message: err.message, cost: run.cost });
                if (run.followed) setRunEndKey((key) => key + 1);
            } else {
                setError(err instanceof Error ? err.message : 'Something went wrong');
            }
            setGenerationTiming(null);
        }
    };

    /**
     * Sends a kept start, the first time or again under its own key. An answer
     * that leaves it open keeps the key, so "Check again" finds the run it started
     * or starts it once; a refusal or a started run settles it. It goes only under
     * the session of the account it is for: one another account has taken since
     * (signed in from another tab, before the page has heard) sends nothing, and a
     * start being checked again stays, to be checked under its own.
     */
    const runStart = async (
        start: PendingWebStart,
        timing: { startedAtMs: number; estimatedTotalMs: number | null },
        { reveal }: { reveal: boolean },
    ) => {
        const { data: { session: currentSession } } = await supabase.auth.getSession();
        if (start.userId && currentSession && currentSession.user.id !== start.userId) {
            setGenerationTiming(null);
            return;
        }
        // Kept before it is sent: an answer that never arrives is replayed under this key.
        savePendingWebStart(start);
        let started: WebGenerationStartResponse;
        try {
            started = await requestWebGenerationStart(start.body as CatalogGenerationRequestPayload, {
                accessToken: currentSession?.access_token ?? null,
                idempotencyKey: start.idempotencyKey,
            });
        } catch (startError) {
            if (unmountSignal.current.aborted) {
                // The page went while the start was out. A refusal settles it, so the next visit does
                // not send it again; an answer that may yet mean it started stays kept, to be checked.
                if (!isAmbiguousWebStartFailure(startError)) clearPendingWebStart('image', start.idempotencyKey);
                return;
            }
            setGenerationTiming(null);
            if (isAmbiguousWebStartFailure(startError)) {
                setPendingStart(start);
                // A held submission's own words say what happens to its credits.
                setPendingStartNotice(startError instanceof WebCatalogRequestError && startError.code === 'submission_pending'
                    ? startError.message
                    : START_UNCONFIRMED_MESSAGE);
                return;
            }
            forgetPendingStart();
            handleStartRefusal(startError, start.body as CatalogGenerationRequestPayload);
            return;
        }
        if (unmountSignal.current.aborted) {
            // The page went while the start was out: it was left, or another owner's form took its
            // place. The run is the server's and the start has done its work. The balance is read
            // again for whoever holds the session now, rather than set to the one this start
            // answered, and nothing here follows the run.
            clearPendingWebStart('image', start.idempotencyKey);
            announceGenerationStarted();
            window.dispatchEvent(new Event('credits_updated'));
            return;
        }
        forgetPendingStart();
        quoteState.started(start.body as CatalogGenerationRequestPayload);
        setLatestGenerationId(started.generationId ?? null);
        announceGenerationStarted();
        updateCredits(started.remainingCredits);
        // Only now, and only for a press: a refusal is said in the bar, which a
        // scroll to the canvas would take out of view, and a run resumed on load
        // leaves the page where it opened.
        if (reveal) setCanvasRevealKey((key) => key + 1);
        await followRun(started.predictionId, {
            ...timing,
            cost: started.cost,
            generationId: started.generationId ?? null,
            followed: reveal,
        });
    };

    const replayPendingStart = async (start: PendingWebStart, { reveal }: { reveal: boolean }) => {
        if (activeGenerationRequestKeyRef.current) return;
        activeGenerationRequestKeyRef.current = start.idempotencyKey;
        const createdAtMs = Date.parse(start.createdAt);
        const startedAtMs = Number.isNaN(createdAtMs) ? Date.now() : createdAtMs;
        setIsGenerating(true);
        setError(null);
        setRunFailure(null);
        setCreditRefusal(null);
        setSubmittedPrompt(typeof start.body.prompt === 'string' ? start.body.prompt : '');
        setRunShape((current) => current ?? {
            aspectRatio: null,
            label: imageModelName(start.body.modelId),
            cost: typeof start.body.expectedCostCredits === 'number' ? start.body.expectedCostCredits : null,
            answered: false,
        });
        setGenerationTiming(createLocalGenerationTiming({
            kind: 'image',
            phaseLabel: 'Checking your last run',
            startedAtMs,
            estimatedTotalMs: null,
        }));
        try {
            await runStart(start, { startedAtMs, estimatedTotalMs: null }, { reveal });
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Something went wrong');
            setGenerationTiming(null);
        } finally {
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
        }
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

            // A start this tab sent and never heard back about goes first: sending it
            // again finds the run it started, or starts it once.
            const pendingWebStart = loadPendingWebStart('image', session.user.id);
            if (pendingWebStart) {
                await replayPendingStart(pendingWebStart, { reveal: false });
                return;
            }

            // Asked of the server: the browser may not read a run's prompt, cost or model.
            const run = await fetchCreatorActiveRun({ tool: 'image', accessToken: session.access_token, signal: lookup.signal });
            // One run on the page at a time, held as a press holds it.
            if (!run || lookup.signal.aborted || activeGenerationRequestKeyRef.current) return;
            activeGenerationRequestKeyRef.current = `resume:${run.predictionId}`;

            const startedAtMs = Number.isNaN(Date.parse(run.createdAt)) ? Date.now() : Date.parse(run.createdAt);

            setIsGenerating(true);
            setError(null);
            setLatestGenerationId(run.id);
            setSubmittedPrompt(run.prompt ?? '');
            setRunShape({ aspectRatio: null, label: imageModelName(run.model), cost: run.cost, answered: true });
            setGenerationTiming(createLocalGenerationTiming({
                kind: 'image',
                phaseLabel: 'Resuming active run',
                startedAtMs,
                appStatus: run.status,
            }));

            try {
                await followRun(run.predictionId, {
                    startedAtMs,
                    estimatedTotalMs: null,
                    cost: run.cost,
                    generationId: run.id,
                    followed: false,
                });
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

    const stageReferenceInputs = async (
        requestInputs: ImageRunInput<ImageElementDraft>[],
        startedAtMs: number,
        estimatedTotalMs: number | null,
        press: TemporaryMediaUploadOptions,
    ): Promise<NonNullable<CatalogGenerationRequestPayload['inputs']>> => {
        if (requestInputs.length === 0) return [];
        const requestElements = requestInputs.map((input) => input.element);
        const uploadCount = requestElements.filter((element) => (
            element.file && !(element.staged && Date.now() - element.staged.uploadedAt < STAGED_UPLOAD_REUSE_MS)
        )).length;
        if (uploadCount > 0) {
            setGenerationTiming(createLocalGenerationTiming({
                kind: 'image',
                phaseLabel: uploadCount === 1 ? 'Uploading 1 reference' : `Uploading ${uploadCount} references`,
                startedAtMs,
                estimatedTotalMs,
            }));
        }

        const results = await Promise.allSettled(requestElements.map(async (element) => {
            if (element.file) {
                const staged = await stageElementFile(element.file, element.staged, press);
                return {
                    element,
                    staged,
                    url: staged.signedUrl,
                    storagePath: staged.storagePath as string | null,
                    sourceGenerationId: null as string | null,
                };
            }

            if (!element.providerUrl) {
                throw new Error(`Missing media for ${element.displayName}`);
            }

            return {
                element,
                staged: null,
                url: element.providerUrl,
                storagePath: element.storagePath ?? null,
                sourceGenerationId: element.sourceGenerationId ?? null,
            };
        }));
        // Another owner's form took this one's place while the files went up: nothing is kept of them.
        if (press.signal?.aborted) throw new UploadCancelledError();

        // Every file that went up stays on its element, so the next press sends the
        // staged copy instead of uploading it again, even when another file failed.
        // Kept with the file that went up: a picture replaced while it went up keeps its id but not
        // its file, and the old file's copy on the new picture sent the old picture from then on.
        const stagedById = new Map<string, { staged: StagedElementUpload; file: File | null }>();
        results.forEach((result) => {
            if (result.status === 'fulfilled' && result.value.staged) {
                stagedById.set(result.value.element.id, { staged: result.value.staged, file: result.value.element.file });
            }
        });
        if (stagedById.size > 0) {
            commitElements(elementRefs.current.map((element) => {
                const landed = stagedById.get(element.id);
                return landed && landed.file === element.file ? { ...element, staged: landed.staged } : element;
            }));
            // Saved now: a reload runs no cleanup, so this is the copy's only way past one.
            void persistUploadedImageElements(elementRefs.current);
        }

        const prepared = results.map((result) => {
            if (result.status === 'rejected') throw result.reason;
            return result.value;
        });
        return prepared.map(({ element, url, storagePath, sourceGenerationId }, index) => ({
            slot: requestInputs[index].slot,
            kind: requestInputs[index].kind,
            url,
            label: element.displayName ?? `Reference ${index + 1}`,
            handle: element.handle ?? null,
            storagePath,
            sourceGenerationId,
        }));
    };

    const handleGenerate = async () => {
        if (activeGenerationRequestKeyRef.current) return;
        // A new run takes the publish form away: a publish in flight is let finish first.
        if (canvasPublish.inFlight) return;
        const submitted = prompt.trim();
        if (!submitted) { setError('Please enter a prompt'); return; }
        if (staleElementMentions.length > 0) {
            setError(unknownElementMentions.length > 0
                ? `Unknown element mention${unknownElementMentions.length > 1 ? 's' : ''}: ${unknownElementMentions.join(', ')}`
                : heldSlotsMessage);
            return;
        }
        if (referenceLimitMessage || promptLimitMessage) return;
        if (newBuildAvailable && !remixId) {
            // A page older than the server may send what it no longer takes. The draft
            // is saved and comes back after the reload; a remix keeps no draft, so it
            // sends from this page instead.
            await reloadPage();
            return;
        }
        if (isVisitor) {
            // Signed out: the sign-up comes back here, on this page's own link, with the
            // draft saved, and nothing runs until Generate is pressed again.
            await openSignUp();
            return;
        }

        const idempotencyKey = createGenerationIdempotencyKey('image');
        activeGenerationRequestKeyRef.current = idempotencyKey;
        activeRunLookupRef.current?.abort();
        setIsGenerating(true);
        setError(null);
        setRunFailure(null);
        setCreditRefusal(null);
        setOutputImage(null);
        setOutputImages([]);
        setResultPreviewImage(null);
        setIsResultPreviewOpen(false);
        setLatestGenerationId(null);
        setSubmittedPrompt(submitted);
        setRunShape({ aspectRatio, label: `${model.displayName} · ${settingsSummary}`, cost: currentCost, answered: false });
        const startedAtMs = getCurrentTimestampMs();
        const estimatedTotalMs = estimateGenerationDurationMs({
            kind: 'image',
            model: selectedModel,
            resolution,
            referenceCount: sentElements.length,
        });
        setGenerationTiming(createLocalGenerationTiming({
            kind: 'image',
            phaseLabel: 'Preparing inputs',
            startedAtMs,
            estimatedTotalMs,
        }));

        try {
            // Before any upload, which would fail first and hide the way back.
            const { data: { session: currentSession } } = await supabase.auth.getSession();
            if (!currentSession) {
                setGenerationTiming(null);
                // A page that has gone sends no one to sign in.
                if (unmountSignal.current.aborted) return;
                await saveDraftNow();
                router.push(getLoginPathForThisPage());
                return;
            }
            // The press is the form's account's: under a session another account has taken since
            // (signed in from another tab, before the page has heard), nothing goes up or out.
            if (formAccount && currentSession.user.id !== formAccount) {
                setGenerationTiming(null);
                return;
            }

            // A page that is only left goes on with its press; another owner's form in its place stops it.
            const inputs = await stageReferenceInputs(runInputs, startedAtMs, estimatedTotalMs, {
                userId: currentSession.user.id,
                signal: form.replaced,
            });

            setGenerationTiming(createLocalGenerationTiming({
                kind: 'image',
                phaseLabel: 'Submitting image run',
                startedAtMs,
                estimatedTotalMs,
            }));

            // The price on Generate goes with the run when it is this run's own quote.
            const body = webCatalogStartRequest({
                kind: 'image',
                modelId: selectedModel,
                prompt: submitted,
                settings: generationSettings,
                inputs,
                sourceGenerationId: remixId || undefined,
                ...remixSourcePostField(remixId, remixPostId),
                catalogRevision: modelCatalog.catalog?.revision ?? '',
            }, quoteState);
            const start: PendingWebStart = {
                version: 1,
                tool: 'image',
                idempotencyKey,
                body,
                catalogRevision: body.catalogRevision,
                createdAt: new Date().toISOString(),
                userId: currentSession.user.id,
            };
            await runStart(start, { startedAtMs, estimatedTotalMs }, { reveal: true });
        } catch (err) {
            setGenerationTiming(null);
            // An upload the press gave up, for the creator going or for another account's
            // session, is no failure of the creator's to show.
            if (!isUploadCancelledError(err)) setError(err instanceof Error ? err.message : 'Something went wrong');
        } finally {
            activeGenerationRequestKeyRef.current = null;
            setIsGenerating(false);
        }
    };

    const handleStartNewRun = () => {
        // The creator's own choice, priced on the button: the last start may still be running.
        forgetPendingStart();
        void handleGenerate();
    };

    const backgroundProcessingCopy = getBackgroundProcessingCopy('image');
    const backgroundTiming = generationTiming ? freezeGenerationTiming(generationTiming, nowMs) : null;
    const backgroundTimingLabel = backgroundTiming ? getGenerationTimingSummaryLabel(backgroundTiming, nowMs) : null;
    // A read that failed, said with Try again; else what the restore could not bring back.
    const remixWarning = remixRead.failureWarning ?? remixRestoreWarning;
    const canUseOriginalResultAsReference =
        remixSourceBundle?.result?.mediaType === 'image' && Boolean(remixSourceBundle.result.url);
    const hasOriginalResultReference = elements.some((element) => isRemixResultReference(element, remixSourceBundle?.generation.id));
    const getOutputImageDownloadUrl = (imageUrl: string | null, index = 0) => {
        if (!imageUrl) {
            return null;
        }

        const location = getStoredMediaLocation(imageUrl);
        if (!location) {
            return imageUrl;
        }

        const extension = getImageFileExtension(imageUrl);
        return buildMediaProxyUrl(location.bucket, location.filePath, {
            download: true,
            filename: outputImages.length > 1 ? `generated-image-${index + 1}.${extension}` : `generated-image.${extension}`,
        });
    };
    const outputImageDownloadUrl = getOutputImageDownloadUrl(outputImage, 0);

    // Where the run is, as the canvas says it (read before the sign-in check below returns early,
    // as every hook is): what it shows of the run goes to the shell's run toasts, which would only
    // say its end again, over Publish.
    const canvasPhase = creatorCanvasPhase({ hasResult: Boolean(outputImage), isGenerating, isBackgroundProcessing, hasFailure: runFailure !== null });
    useAnnounceRunOnPage(latestGenerationId, creatorCanvasFollowsRun(canvasPhase), creatorCanvasSettledStatus(canvasPhase));

    if (isLoadingUser) {
        return (
            <div className="ui-page min-h-screen text-[var(--ui-text-primary)] flex items-center justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-zinc-500" />
            </div>
        );
    }

    const displayedOutputImages = outputImages.length > 0
        ? outputImages
        : (outputImage ? [outputImage] : []);

    // The canvas says where the run is (the artboards Main, Generating, Failed and Result),
    // and its chip what the run is and holds.
    const canvasTitle = creatorCanvasTitle(canvasPhase, { making: 'Making your image', waiting: 'Your image' });
    const canvasChip = creatorCanvasChip(canvasPhase, runShape?.label, runShape?.cost);
    const showsEmptyCanvas = canvasPhase === 'empty';
    const showsRunFailure = canvasPhase === 'failed';

    // What the run needs, as the column's cards ask for it.
    const emptyCanvasHint = model.maxImages > 0
        ? 'Write a prompt, add reference images if you like, then Generate.'
        : 'Write a prompt, then Generate.';
    // Past the model's limit a picture is kept, not sent (the run waits until it fits): its tile
    // and its details say which ones, as the app keeps them apart.
    const elementNotSentNote = (index: number) => (modelCatalog.detailsReady && model.maxImages > 0 && index >= model.maxImages
        ? `Not sent: ${model.displayName} takes ${model.maxImages}`
        : undefined);
    const detailsIndex = detailsElementId ? elements.findIndex((element) => element.id === detailsElementId) : -1;
    const detailsElement = detailsIndex >= 0 ? elements[detailsIndex] : null;
    // The pictures' tiles: what the run holds, then the boxes a remix was not given.
    const referenceImageTiles = [
        ...elements.map((element, index) => (
            <CreatorReferenceTile
                key={element.id}
                accent="image"
                preview={(
                    <CreatorReferencePreview kind="image" src={element.previewUrl} name={element.displayName} onPreview={() => setDetailsElementId(element.id)} />
                )}
                displayName={element.displayName}
                nameDraft={elementNames.drafts[element.id]}
                placeholder="Rename element"
                onNameChange={(value) => handleElementDraftChange(element.id, value)}
                onNameCommit={() => void commitElementDraft(element.id)}
                onNameCancel={() => elementNames.dropDraft(element.id)}
                onRemove={() => void handleRemoveElement(element.id)}
                handle={element.handle}
                handleClassName="text-sky-300"
                onInsert={() => handleInsertElementHandle(element.handle)}
                replace={{
                    label: `Replace ${element.handle} with another picture`,
                    accept: 'image/*',
                    onFile: (file) => void handleReplaceElement(element.id, file),
                }}
                note={elementNotSentNote(index)}
            />
        )),
        // What the remix was not given, after what it brought back.
        ...referenceImageSlots.map((slot) => (
            <CreatorRemixSlotTile
                key={slot.id}
                accent="image"
                slotId={slot.id}
                title={remixInputSlotTitle(slot)}
                action={remixInputSlotAction(slot)}
                accept="image/*"
                handleClassName="text-sky-300"
                onFiles={(files) => void fillReferenceImageSlot(slot, files)}
            />
        )),
    ];
    // The pictures' add box (the video creator's Inputs row): how many the run holds and the model takes.
    const imageReferenceKind: CreatorReferenceKind = {
        railLabel: 'Images',
        hint: 'Pictures of people, products or styles, used by @handle',
        accept: 'image/*',
        count: elements.length,
        limit: model.maxImages,
        onFiles: (files) => void processImageFiles(files),
    };
    const imageAccent = getAccentClasses('image');
    // A visitor's press needs no price: it checks the form, then asks for an account.
    const generateBlocked = !prompt.trim()
        || (!isVisitor && quotePending)
        || staleElementMentions.length > 0
        || Boolean(referenceLimitMessage)
        || Boolean(promptLimitMessage);
    const isAwaitingStartCheck = Boolean(pendingStart) && !isGenerating;

    // What stops or explains a run, said just above the bar. Progress is drawn on
    // the canvas; a run in the background is named here too, beside Generate.
    const runStatus = isGenerating ? null : isBackgroundProcessing ? (
        <CreatorBackgroundRunLine title={backgroundProcessingCopy.title} />
    ) : pendingStart ? (
        <CreatorPendingStartNotice
            message={pendingStartNotice ?? START_UNCONFIRMED_MESSAGE}
            costLabel={quoteUi.costLabel}
            hasPrice={currentCost !== null}
            disabled={generateBlocked}
            onStartNew={handleStartNewRun}
        />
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
        // A price that could not be read since (asked again after
        // `cost_changed`, say) keeps its Retry under the error:
        // Generate waits for a price.
        <div className="space-y-2">
            <p className="text-red-400">{error}</p>
            {quoteRetry}
        </div>
    ) : staleElementMentions.length > 0 ? (
        <div className="space-y-2">
            {unknownElementMentions.length > 0 ? (
                <p className="text-rose-300">
                    Resolve the unknown element mention{unknownElementMentions.length > 1 ? 's' : ''} before generating:{' '}
                    <StudioElementHandleList handles={unknownElementMentions} />
                </p>
            ) : null}
            {heldSlotsMessage ? (
                <p className="text-rose-300 [overflow-wrap:anywhere]"><StudioElementHandleText text={heldSlotsMessage} /></p>
            ) : null}
        </div>
    ) : quoteState.status === 'error' ? (
        quoteRetry
    ) : null;
    const topUpNotice = showTopUp && !isAwaitingStartCheck && !isGenerating ? (
        <CreatorTopUpNotice cost={currentCost} balance={userCredits} message={creditRefusalMessage} />
    ) : null;
    const barStatus = topUpNotice || runStatus ? (
        <div className="space-y-3">
            {topUpNotice}
            {runStatus}
        </div>
    ) : null;

    // A remix keeps no draft: its top-ups tell Pricing the remix, to bring the creator back to it.
    const topUpHref = remixId ? buildRemixTopUpHref('image', remixId, remixPostId) : undefined;
    const barAction = (
        <CreatorBarAction
            awaitingCheck={isAwaitingStartCheck}
            onCheckAgain={() => {
                if (pendingStart) void replayPendingStart(pendingStart, { reveal: true });
            }}
            showTopUp={showTopUp}
            topUpNeed={currentCost !== null && userCredits !== null ? { cost: currentCost, balance: userCredits } : null}
            topUpHref={topUpHref}
            isGenerating={isGenerating}
            disabled={generateBlocked || canvasPublish.inFlight}
            costLabel={quoteUi.costLabel}
            hasPrice={notedCost !== null}
            checkingPrice={quoteUi.checkingPrice}
            onGenerate={handleGenerate}
            signUp={isVisitor}
        />
    );

    // The model list's rows: each model's price at this run's settings, what it is for, and
    // what it keeps of the run's pictures.
    const selectedPrice = listedFromQuote(quoteState);
    const pickerRows: PickerModelRow[] = filteredImageModelOptions.map((option) => {
        const run = modelRuns.get(option.id);
        const isSelected = option.id === selectedModel;
        // What each model sends of the pictures on the grid, which stay there for a model that takes them.
        const kept = isSelected ? runInputs.length : run?.inputs.length ?? null;
        return {
            id: option.id,
            name: option.displayName,
            description: option.description,
            price: isSelected
                ? selectedPrice
                : run
                    ? priceOf(run.quoteInput)
                    : { status: modelCatalog.error || modelCatalog.missingIds.includes(option.id) ? 'unavailable' : 'pending' },
            summary: isSelected ? imageRunSummary({ resolution, aspectRatio }) : run?.summary ?? null,
            keeps: kept === null ? null : referenceKeepWords(elements.length, kept),
        };
    });

    // A setting the creator chooses is theirs: a remix's original still loading leaves it.
    const chosenByHand = <T,>(field: ImageRemixField, set: (value: T) => void) => (value: T) => {
        remixRead.noteEdit(field);
        set(value);
    };
    const settingsPanel = (
        <div className="space-y-5">
            <CreatorSettingChoices
                label="Aspect ratio"
                hint={sameRatioPrice ? 'Same price for each' : undefined}
                options={model.aspectRatios}
                value={aspectRatio}
                onChange={chosenByHand('aspectRatio', setAspectRatio)}
                columns={5}
                optionMark={aspectRatioMark}
                optionPrice={sameRatioPrice ? undefined : (value) => optionPrice('aspectRatio', value)}
            />

            {showResolutionControl ? (
                <CreatorSettingChoices
                    label="Resolution"
                    hint="Higher detail costs more credits."
                    options={availableResolutions}
                    value={resolution}
                    onChange={chosenByHand('resolution', setResolution)}
                    columns={3}
                    optionPrice={(value) => optionPrice('resolution', value)}
                />
            ) : qualityModes.length > 0 ? (
                <CreatorSettingChoices
                    // The descriptor already labels this control per model ("Speed" for the
                    // Ideogram tiers, "Quality" elsewhere), so a new model with quality modes
                    // no longer lands under a heading naming a different vendor.
                    label={imageAffordances?.qualityModeLabel
                        ? `Generation ${imageAffordances.qualityModeLabel.toLowerCase()}`
                        : (selectedModel === 'ideogram-v3' ? 'Generation speed' : 'Grok quality')}
                    hint={selectedModel === 'grok-imagine-image'
                        ? 'Quality applies to prompt-only Grok runs; edits use fixed image-to-image pricing.'
                        : 'Choose faster drafts or spend more credits for final-detail output.'}
                    options={qualityModes}
                    value={qualityMode}
                    onChange={chosenByHand('qualityMode', setQualityMode)}
                    columns={qualityModes.length === 3 ? 3 : 2}
                    capitalize
                    optionPrice={(value) => optionPrice('qualityMode', value)}
                />
            ) : null}

            {model.supportsGoogleSearch ? (
                <CreatorSettingSwitch
                    label="Google Search grounding"
                    description="Allow the model to pull in live context when it helps."
                    checked={googleSearch}
                    onChange={chosenByHand('googleSearch', setGoogleSearch)}
                />
            ) : null}


            <CatalogAdditionalControls appearance="panel" descriptor={catalogDescriptor} handledKeys={CATALOG_HANDLED_KEYS} settings={{ aspectRatio, resolution, qualityMode, googleSearch, ...additionalSettings.settings }} inputCounts={{ images: elements.length, videos: 0, audios: 0 }} onChange={additionalSettings.onChange} />
        </div>
    );

    // Done (the artboard Result): the picture, its download, and the publish form beside it; Posted once it went.
    const imageDownload = outputImage ? {
        href: outputImageDownloadUrl ?? outputImage,
        fileName: `generated-image.${getImageFileExtension(outputImage)}`,
        label: 'Download image',
    } : null;
    const publishPanel = canvasPublish.panel && imageDownload ? (
        <CreatorPublishPanel
            key={canvasPublish.panel.generationId}
            {...canvasPublish.panel}
            sourceSurface="create-image"
            download={imageDownload}
            next={userCredits !== null ? (
                <CreatorPostedNext
                    balance={userCredits}
                    runCost={runShape?.cost ?? currentCost}
                    onMakeAnother={() => promptTextareaRef.current?.focus()}
                    topUpHref={topUpHref}
                />
            ) : null}
        />
    ) : null;

    return (
        <div className="ui-page ui-page-ambient min-h-screen py-4 text-[var(--ui-text-primary)] sm:py-6 font-[family-name:var(--font-geist-sans)]">
            <CreatorColumnLayout
                resultFirst={canvasPhase === 'done'}
                title="Create image"
                column={
                    <>
                        <CreatorToolTabs currentToolId="image" />
                        {welcome && !isVisitor ? <CreatorWelcomeCard welcome={welcome} carriedDraft={carriedDraft} /> : null}

                        <div className="flex items-start gap-2">
                        <div className="relative min-w-0 flex-1" ref={dropdownRef}>
                            <CreatorModelChip
                                name={model.displayName}
                                badge={model.badge}
                                badgeClassName={model.badgeColor}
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
                                searchLabel="Search image models"
                                searchPlaceholder="Search image models..."
                                resultListLabel="Image models"
                                resultCount={filteredImageModelOptions.length}
                                accent="blue"
                                footer={<CreatorModelPickerFoot />}
                            >
                                <CreatorModelPickerRows
                                    rows={pickerRows}
                                    selectedId={selectedModel}
                                    balance={listBalance}
                                    balanceLabel={isVisitor ? `the ${listBalance} free credits` : `your ${listBalance} credits`}
                                    accent="image"
                                    onSelect={(id) => {
                                        // A notice about the previous model no longer applies.
                                        if (id !== selectedModel) setCatalogNotice(null);
                                        // The creator's pick is the first pick: the catalog's default no longer replaces it,
                                        // nor does a remix's original still loading.
                                        hasResolvedInitialCatalogModel.current = true;
                                        remixRead.noteEdit('model');
                                        setSelectedModel(id as ModelId);
                                        setIsModelDropdownOpen(false);
                                        setModelSearchQuery('');
                                    }}
                                />
                            </StudioModelPicker>
                        </div>
                        </div>
                        {/* Until the first run this visit: back over the prompt after one, it pushed the field the creator went to. */}
                        {showsEmptyCanvas && canvasRevealKey === 0 ? <CreatorStartPostsStrip source={startPosts} tool="image" modelId={selectedModel} /> : null}

                        <AnimatePresence>
                            {modelNotice ? (
                                <motion.div
                                    key="model-notice"
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -12 }}
                                >
                                    <StudioModelNotice
                                        description={modelNotice}
                                        onDismiss={catalogProblem ? undefined : () => setCatalogNotice(null)}
                                    />
                                </motion.div>
                            ) : null}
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
                                <motion.div
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -12 }}
                                >
                                    <StudioRemixNotice
                                        description={getRemixNoticeDescription(remixTitle, remixWarning)}
                                        source={remixSourcePost}
                                        onRetry={remixRead.canRetry ? remixRead.retry : undefined}
                                        original={remixImageUrl ? { mediaType: 'image', src: remixImageUrl, onOpen: () => setIsPreviewModalOpen(true) } : null}
                                        action={canUseOriginalResultAsReference ? (
                                            <StudioUseOriginalButton using={hasOriginalResultReference} pending={isAddingOriginal} onUse={() => void handleUseOriginalResultAsReference()} />
                                        ) : undefined}
                                    />
                                </motion.div>
                            )}
                            {remixId && !remixRead.loading && remixSlotsNotice ? (
                                <motion.div
                                    key="remix-slots-notice"
                                    initial={{ opacity: 0, y: 12 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, y: -12 }}
                                >
                                    <StudioRemixSlotsNotice description={remixSlotsNotice} onDismiss={() => setRemixSlotsNoticeDismissed(true)} />
                                </motion.div>
                            ) : null}
                        </AnimatePresence>

                        <div className={`relative rounded-ui-2xl border bg-[var(--ui-surface-1)] transition-colors duration-150 ${imageAccent.outline}`}>
                            <label htmlFor="create-image-prompt" className="ui-kicker block px-4 pt-4">
                                Prompt
                            </label>
                            <textarea
                                id="create-image-prompt"
                                ref={promptTextareaRef}
                                value={prompt}
                                onChange={(e) => handlePromptChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
                                {...mentionMenu.field({ onCaretMove: syncPromptCaretState })}
                                placeholder="Describe the image you want to create..."
                                maxLength={GENERATION_PROMPT_CEILING}
                                aria-invalid={promptMeter.state === 'over' || undefined}
                                className="block min-h-[176px] w-full resize-y bg-transparent px-4 pb-2 pt-2 text-sm leading-6 text-[var(--ui-text-primary)] outline-none placeholder:text-[var(--ui-text-faint)]"
                            />
                            <div className="flex items-center justify-between gap-3 px-4 pb-3 text-xs">
                                <PromptLengthCounter meter={promptMeter} suffix=" characters" />
                                {unknownElementMentions.length > 0 ? (
                                    <p className="min-w-0 text-right text-rose-300">
                                        Unknown element mention{unknownElementMentions.length > 1 ? 's' : ''}:{' '}
                                        <StudioElementHandleList handles={unknownElementMentions} />
                                    </p>
                                ) : null}
                            </div>
                            {/* A sentence, so a line of its own under the counter rather than beside it. */}
                            {heldSlotsMessage ? (
                                <p className="px-4 pb-3 text-xs text-rose-300 [overflow-wrap:anywhere]">
                                    <StudioElementHandleText text={heldSlotsMessage} />
                                </p>
                            ) : null}
                            {mentionMenu.open ? (
                                <CreatorMentionMenu
                                    menu={mentionMenu.menu}
                                    field={() => promptTextareaRef.current}
                                    noun="reference"
                                    prompt={prompt}
                                    handleClassName={() => 'text-sky-300'}
                                />
                            ) : null}
                        </div>

                        <EnhancePromptButton
                            variant="toolbar"
                            leading={templatesLive ? <CreatorTemplatesTile /> : null}
                            prompt={prompt}
                            onEnhanced={setPrompt}
                            onCreditsUpdate={updateCredits}
                            account={formAccount}
                            onRequireAccount={isVisitor ? () => void openSignUp() : undefined}
                            medium="image"
                            selectedModel={selectedModel}
                            label={isElementEnhancementLocked ? 'Polish' : 'Enhance'}
                            showLevelToggle={!isElementEnhancementLocked}
                            helperText={
                                isElementEnhancementLocked
                                    ? 'Named elements stay locked. This only adds light visual polish around your original @element sentence.'
                                    : undefined
                            }
                            context={{
                                modelId: selectedModel,
                                aspectRatio,
                                resolution,
                                googleSearch,
                                referenceImageCount: sentElements.length,
                                elementEnhancementMode: isElementEnhancementLocked ? 'append-only' : undefined,
                                elementReferences: enhancerReferences,
                            }}
                            disabled={isGenerating}
                        />

                        {/* Elements kept from another model stay here with their remove
                            buttons, even on a prompt-only model: the limit message asks the
                            creator to remove the extras, and this is the only place to do it. */}
                        {model.maxImages > 0 || elements.length > 0 ? (
                            // The whole card takes a drop, as the references section did before the
                            // Inputs card: a file let go beside the add box is added, not opened in the
                            // tab over the prompt. The add box and a remix's empty box take their own
                            // drops first (preventDefault, stopPropagation), so a file is added once;
                            // a model that takes no pictures takes none, and the tab stays.
                            <div
                                onDragOver={(event) => event.preventDefault()}
                                onDrop={(event) => {
                                    if (event.defaultPrevented) return;
                                    event.preventDefault();
                                    const files = Array.from(event.dataTransfer.files ?? []);
                                    if (files.length > 0 && model.maxImages > 0) void processImageFiles(files);
                                }}
                            >
                                <CreatorInputsCard
                                    hint={model.maxImages > 0
                                        ? 'Type @ in the prompt, or tap a handle, to use a reference.'
                                        : `${model.displayName} does not take reference images. These are kept for another model; remove them to generate here.`}
                                >
                                    {/* The pictures' row, as the video creator's: the add box (a press picks, a drop
                                        adds; dimmed at the model's limit), then the references beside it, or what
                                        they are for while there are none. A model that takes none has no box: its
                                        kept pictures are a strip of their own, each with its Remove. */}
                                    {model.maxImages > 0 ? (
                                        <CreatorReferenceRow accent="image" kind={imageReferenceKind} stripLabel="Reference images">
                                            {referenceImageTiles}
                                        </CreatorReferenceRow>
                                    ) : (
                                        <CreatorReferenceStrip aria-label="Reference images">{referenceImageTiles}</CreatorReferenceStrip>
                                    )}
                                    {elementPickNotice ? (
                                        <p role="status" className="text-sm text-amber-200">{elementPickNotice}</p>
                                    ) : null}
                                    {/* Always there, so a screen reader hears the line when its words arrive. */}
                                    <p role="status" className={elementRemovedNotice ? 'text-sm text-[var(--ui-text-secondary)]' : 'sr-only'}>
                                        {elementRemovedNotice ?? ''}
                                    </p>
                                </CreatorInputsCard>
                            </div>
                        ) : (
                            <div className="ui-card flex items-start gap-3 p-4 text-sm text-[var(--ui-text-secondary)]">
                                <ImageIcon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${imageAccent.mark}`} />
                                <div>
                                    <div className="font-semibold text-[var(--ui-text-primary)]">Prompt-only model</div>
                                    <p className="mt-1 leading-relaxed text-[var(--ui-text-muted)]">
                                        {model.displayName} does not accept reference images. Switch models whenever you need identity, product, or style anchors.
                                    </p>
                                </div>
                            </div>
                        )}

                        <CreatorColumnBar
                            holdsFootUnderColumn={!(publishPanel && !canvasPublish.posted)}
                            settingsSummary={settingsSummary}
                            settings={settingsPanel}
                            settingsFootNote={<CreatorSettingsFootNote cost={notedCost} costLabel={quoteUi.costLabel} balance={listBalance} isVisitor={isVisitor} pending={quoteState.status === 'pending'} holdKey={selectedModel} />}
                            settingsOpen={settingsOpen}
                            onSettingsOpenChange={setSettingsOpen}
                            status={barStatus}
                            narrowStatus={showsRunFailure ? (
                                <CreatorRunFailedLine returnedCredits={runFailure?.cost ?? null} onSeeWhy={() => setRunEndKey((key) => key + 1)} />
                            ) : null}
                            action={barAction}
                            note={isVisitor
                                ? <CreatorVisitorNote welcomeCredits={visitorWelcomeCredits} cost={notedCost} />
                                : userCredits !== null ? <CreatorBalanceNote balance={userCredits} cost={notedCost} /> : undefined}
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
                        {outputImage ? (
                            <CreatorDoneLayout
                                key={outputImage}
                                ratio={parseAspectRatio(runShape?.aspectRatio ?? aspectRatio)}
                                media={(
                                    <div className={displayedOutputImages.length > 1 ? 'grid w-full grid-cols-2 gap-3' : 'flex w-full justify-center'}>
                                        {displayedOutputImages.map((imageUrl, index) => (
                                            <div key={`${imageUrl}-${index}`} className="relative flex min-w-0 items-center justify-center">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setResultPreviewImage(imageUrl);
                                                        setIsResultPreviewOpen(true);
                                                    }}
                                                    className="ui-focus-ring flex w-full items-center justify-center rounded-ui-xl"
                                                    aria-label={`Preview generated image ${index + 1}`}
                                                >
                                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                                    <img
                                                        src={imageUrl}
                                                        alt={`Generated image ${index + 1}`}
                                                        className="max-h-[60svh] w-auto max-w-full rounded-ui-xl object-contain min-[1120px]:max-h-[calc(100dvh-var(--app-shell-topbar-height)-17rem)]"
                                                    />
                                                </button>
                                                {displayedOutputImages.length > 1 ? (
                                                    <a
                                                        href={getOutputImageDownloadUrl(imageUrl, index) ?? imageUrl}
                                                        download={`generated-image-${index + 1}.${getImageFileExtension(imageUrl)}`}
                                                        aria-label={`Download result ${index + 1}`}
                                                        className="ui-focus-ring absolute bottom-2 right-2 inline-flex h-12 w-12 items-center justify-center rounded-full bg-black/65 text-white transition-colors hover:bg-black/85"
                                                    >
                                                        <Download className="h-4 w-4" />
                                                    </a>
                                                ) : null}
                                            </div>
                                        ))}
                                    </div>
                                )}
                                mediaFoot={imageDownload ? (
                                    <div className="space-y-2">
                                        {submittedPrompt ? <p className="line-clamp-2 text-xs leading-5 text-[var(--ui-text-faint)]">{submittedPrompt}</p> : null}
                                        {displayedOutputImages.length > 1 ? (
                                            <p className="text-center text-xs text-[var(--ui-text-faint)]">{displayedOutputImages.length} options. The first is the one you publish.</p>
                                        ) : null}
                                        <CreatorDownloadButton {...imageDownload} />
                                    </div>
                                ) : null}
                                panel={publishPanel}
                            />
                        ) : isGenerating ? (
                            <>
                                <CreatorCanvasStage>
                                    <CreatorCanvasFrame aspectRatio={runShape?.aspectRatio ?? aspectRatio} busy>
                                        <ImageIcon aria-hidden className="h-6 w-6 text-[var(--ui-primary)]" />
                                        {generationTiming ? (
                                            <div className="w-full max-w-72">
                                                <StudioGenerationStatus accent={model.accentColor} timing={generationTiming} nowMs={nowMs} />
                                            </div>
                                        ) : (
                                            <p role="status" className="text-sm font-semibold text-[var(--ui-text-primary)]">Building your image</p>
                                        )}
                                    </CreatorCanvasFrame>
                                </CreatorCanvasStage>
                                {runShape?.answered ? <CreatorRunWaitLines noun="image" heldCredits={runShape.cost} /> : null}
                                <CreatorWhileYouWait source={startPosts} tool="image" modelId={selectedModel} />
                            </>
                        ) : isBackgroundProcessing ? (
                            <div className="w-full max-w-md">
                                <StudioBackgroundProcessingNotice
                                    accent={model.accentColor}
                                    label="image"
                                    phaseLabel={backgroundTiming?.phaseLabel ?? null}
                                    timingLabel={backgroundTimingLabel}
                                />
                            </div>
                        ) : runFailure ? (
                            <CreatorRunFailed
                                cause={describeRunFailure(runFailure.message, 'image')}
                                returnedCredits={runFailure.cost}
                                retryLabel={currentCost !== null ? `Try again · ${quoteUi.costLabel}` : 'Try again'}
                                retryDisabled={generateBlocked || showTopUp}
                                onRetry={() => void handleGenerate()}
                                retryable={isRetryableProviderFailure(runFailure.message)}
                                onPickModel={() => setIsModelDropdownOpen(true)}
                                onChangePrompt={() => {
                                    setRunFailure(null);
                                    promptTextareaRef.current?.focus();
                                }}
                            />
                        ) : (
                            <CreatorEmptyCanvas
                                source={startPosts}
                                tool="image"
                                modelId={selectedModel}
                                templatesLive={templatesLive}
                                icon={ImageIcon}
                                title={isVisitor ? 'Try it before you sign up' : 'Your image will appear here'}
                                hint={`${isVisitor ? CREATOR_VISITOR_CANVAS_HINT : emptyCanvasHint} Or remix a post below.`}
                                frame={(
                                    <CreatorCanvasStage>
                                        <CreatorCanvasFrame aspectRatio={aspectRatio}>
                                            <span className="flex h-12 w-12 items-center justify-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-2)]">
                                                <ImageIcon className="h-5 w-5 text-[var(--ui-text-muted)]" />
                                            </span>
                                            <p className="text-sm font-semibold text-[var(--ui-text-secondary)]">{isVisitor ? 'Try it before you sign up' : 'Your image will appear here'}</p>
                                            <p className="text-xs leading-5 text-[var(--ui-text-faint)]">{isVisitor ? CREATOR_VISITOR_CANVAS_HINT : emptyCanvasHint}</p>
                                        </CreatorCanvasFrame>
                                    </CreatorCanvasStage>
                                )}
                            />
                        )}
                    </CreatorCanvas>
                }
            />

            <StudioMediaPreviewModal
                isOpen={Boolean(detailsElement)}
                onClose={() => setDetailsElementId(null)}
                mediaType="image"
                src={detailsElement?.previewUrl ?? null}
                alt={detailsElement?.displayName ?? 'Reference image'}
                title="Reference details"
                renewSrc={remixId ? renewRemixLink : undefined}
                footer={detailsElement ? (
                    <CreatorReferenceDetails
                        accent="image"
                        name={{
                            displayName: detailsElement.displayName,
                            draft: elementNames.drafts[detailsElement.id],
                            placeholder: 'Reference name',
                            onChange: (value) => handleElementDraftChange(detailsElement.id, value),
                            onCommit: () => void commitElementDraft(detailsElement.id),
                            onCancel: () => elementNames.dropDraft(detailsElement.id),
                        }}
                        insert={{
                            handle: detailsElement.handle,
                            handleClassName: 'text-sky-300',
                            onInsert: () => {
                                setDetailsElementId(null);
                                handleInsertElementHandle(detailsElement.handle);
                            },
                        }}
                        replace={{
                            accept: 'image/*',
                            keeps: detailsElement.handle,
                            onFile: (file) => void handleReplaceElement(detailsElement.id, file),
                        }}
                        onRemove={() => {
                            // Asked with the preview put away, so the question is the one dialog up;
                            // kept, it opens again.
                            const id = detailsElement.id;
                            setDetailsElementId(null);
                            void handleRemoveElement(id).then((removed) => {
                                if (!removed) setDetailsElementId(id);
                            });
                        }}
                        note={elementNotSentNote(detailsIndex)}
                    />
                ) : undefined}
            />

            <StudioMediaPreviewModal
                isOpen={isResultPreviewOpen}
                onClose={() => setIsResultPreviewOpen(false)}
                mediaType="image"
                src={resultPreviewImage ?? outputImage}
                alt="Generated image preview"
                title="Generated Image Preview"
                footer={
                    <div className="flex flex-col gap-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">Prompt</div>
                        <p className="max-h-32 overflow-y-auto whitespace-pre-wrap pr-2 text-sm leading-relaxed text-zinc-300 [overflow-wrap:anywhere] custom-scrollbar">
                            {submittedPrompt || 'No prompt available'}
                        </p>
                    </div>
                }
            />

            <StudioMediaPreviewModal
                isOpen={isPreviewModalOpen}
                onClose={() => setIsPreviewModalOpen(false)}
                mediaType="image"
                src={remixImageUrl}
                alt="Original creation"
                title="Original Creation"
                renewSrc={remixId ? renewRemixLink : undefined}
                footer={
                    <div className="flex flex-col gap-2">
                        <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">Prompt</div>
                        <p className="max-h-32 overflow-y-auto pr-2 text-sm leading-relaxed text-zinc-300 custom-scrollbar">
                            {remixSourceBundle?.generation.prompt || 'No prompt available'}
                        </p>
                    </div>
                }
            />
        </div>
    );
}
