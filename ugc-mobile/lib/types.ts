import type { AdvancedEnhanceWriterId } from './enhance-writers/enhance-writers';
import type { GenerationSetupEntry } from './generation-setup/generation-setup';
import type {
  SearchCorrectedQuery,
  SearchEntity,
  SearchEntityKind,
  SearchMediaKind,
} from './public-search-policy/public-search-policy';
import type { SeedanceAssetCollections, SeedanceAssetKind, SeedanceAssetStatus } from './model-catalog/seedance-assets';

// What the search box is offered while a person types (GET /api/search/suggest).
export type {
  SearchSuggestCompletion,
  SearchSuggestCreator,
  SearchSuggestResponse,
} from './public-search-policy/search-typeahead';
// What a search screen shows before anything is typed (GET /api/search/starter).
export type {
  SearchStarterCreator,
  SearchStarterEntity,
  SearchStarterResponse,
  SearchStarterSearch,
} from './public-search-policy/search-starter';
import type { RemixInputSlot } from './remix-input-slots/remix-input-slots';
import type { RemixCredit } from './remix-credit/remix-credit';
import type { PostMediaCreation } from './multi-creation-post-policy/multi-creation-post-policy';
import type { ProjectRole, ProjectSummary } from './post-project-policy/post-project-policy';

export type CreatorToolId = 'image' | 'video' | 'motion';

export interface MobileCompatibilityPolicy {
  currentApiVersion: number;
  minimumApiVersion: number;
  minimumAppVersion: string;
  supportedCatalogSchemaVersions: number[];
  unversionedClientsUseApiVersion: number;
}

/**
 * An OTA update the server wants installed before the next cold start: a
 * downloaded update is critical when its runtime is listed and it was
 * published at or after `publishedAfter`. Null when nothing is flagged;
 * absent from an older server.
 */
export interface MobileCriticalUpdate {
  runtimeVersions: string[];
  publishedAfter: string;
}

export interface AppVersionResponse {
  buildId: string;
  mobileCompatibility: MobileCompatibilityPolicy;
  criticalUpdate?: MobileCriticalUpdate | null;
}

export interface MobileCompatibilityErrorResponse {
  code: 'MOBILE_UPDATE_REQUIRED' | 'MOBILE_SERVER_UPDATE_REQUIRED';
  error: string;
  compatibility: MobileCompatibilityPolicy;
}

export type MediaPreviewStatus = 'pending' | 'processing' | 'ready' | 'failed';

export interface VisualMediaDescriptor {
  id: string;
  kind: 'image' | 'video';
  url: string;
  /**
   * Small faststart copy for autoplaying surfaces. Null when the backend has
   * not produced one, so callers must fall back to `url`.
   */
  renditionUrl?: string | null;
  /** 8s muted head of a long clip; feed-only. */
  teaserUrl?: string | null;
  /**
   * The server's decision of what a feed card may autoplay. An explicit null
   * means poster-only and is authoritative; absent means an older server, and
   * the client falls back to teaser then rendition — never to `url`.
   */
  feedStreamUrl?: string | null;
  /**
   * The ~1440px display rendition of this output, which the owner library and
   * published post media attach beside the shared descriptor. Absent from older
   * servers and null when none was stored; the viewer then opens `url`.
   */
  displayUrl?: string | null;
  previewUrl: string | null;
  thumbhash: string | null;
  cacheKey: string;
  expiresAt: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  status: MediaPreviewStatus;
  gridReady: boolean;
}

export interface ProfileResponse {
  id: string;
  username: string | null;
  suggestedUsername?: string | null;
  displayName: string | null;
  bio: string | null;
  avatarUrl: string | null;
  coverUrl: string | null;
  websiteUrl: string | null;
  twitterHandle: string | null;
  instagramHandle: string | null;
  tiktokHandle: string | null;
  location: string | null;
  credits: number | null;
  promotionalCredits?: number | null;
  marketplaceSpendableCredits?: number | null;
  /**
   * Whether the account has been told, on record, that creators can see who
   * saved its posts. The saver notice reads it from here, so the app never
   * asks for it on its own (`components/saver-notice-bar.tsx`). Missing from a
   * server that predates it.
   */
  saverNoticeSeen?: boolean;
  /**
   * Server-counted totals for the profile libraries, with the rules the lists
   * apply. Missing from a server that predates them or when a count failed;
   * the header then draws a dash, never a 0.
   */
  stats?: ProfileStatsResponse | null;
  /** The seller totals behind the Wallet card and the side menu. */
  sales?: ProfileSalesResponse | null;
}

export interface ProfileStatsResponse {
  creations: number;
  /**
   * The Creations Failed scope's total. Missing from a server that predates
   * it; the chip then counts the failed runs it has loaded.
   */
  failedCreations?: number;
  /** The Creations Archived scope's total, missing as `failedCreations` is. */
  archivedCreations?: number;
  posts: number;
  archivedPosts: number;
  saved: number;
}

export interface ProfileSalesResponse {
  earningsUsdCents: number;
  listingCount: number;
  /** Paid unlocks only since 2026-10-17; free ones are `freeUnlockCount`. */
  salesCount: number;
  freeUnlockCount: number;
}

export type OnboardingGoal = 'image' | 'video' | 'motion';
export type OnboardingStatus = 'not_started' | 'in_progress' | 'skipped' | 'completed';
export type OnboardingEventName =
  | 'started'
  | 'screen_viewed'
  | 'skipped'
  | 'auth_started'
  | 'auth_succeeded'
  | 'auth_canceled'
  | 'username_saved'
  | 'username_conflict'
  | 'reward_viewed'
  | 'reward_claimed'
  | 'reward_deferred'
  | 'reward_failed'
  | 'guided_creator_opened'
  | 'first_generation_started'
  | 'first_generation_succeeded'
  | 'app_opened';

export interface OnboardingStateResponse {
  state: {
    flowVersion: number;
    status: OnboardingStatus;
    goal: OnboardingGoal | null;
    usernameCompletedAt: string | null;
    rewardClaimedAt: string | null;
    completedAt: string | null;
    updatedAt: string | null;
  };
}

export interface WelcomeCreditResponse {
  programKey: string;
  status: 'eligible' | 'claimed' | 'already_claimed' | 'legacy_ineligible' | 'requires_account' | 'identity_already_claimed' | 'not_eligible' | 'unavailable';
  amount: number;
  promotionalAmount: number;
  credits: number;
  promotionalCredits: number;
  claimedAt: string | null;
  identityComplete: boolean;
}

/**
 * What moved credits on a balance (`GET /api/credits/history`, contract C4 of
 * the 2026-10-15 decisions run). The web's `/credits` page reads the same
 * answer (`src/app/credits/credit-history.ts`).
 */
export type CreditHistoryEntryKind = 'purchase' | 'grant' | 'refund' | 'reversal' | 'spend' | 'adjustment';

export interface CreditHistoryEntry {
  id: string;
  kind: CreditHistoryEntryKind;
  /** Signed whole credits: positive came in, negative went out. */
  amount: number;
  /** ISO 8601. */
  occurredAt: string;
  /** The server's plain-English words: "Creator pack", "Video generation", "Refund: failed video". */
  title: string;
  detail: string | null;
}

/**
 * One page, newest first. It covers the caller and every guest identity linked
 * to it; the guest-to-account merge itself is not an entry.
 */
export interface CreditHistoryResponse {
  entries: CreditHistoryEntry[];
  /** Opaque; sent back as `cursor` for the next, older page. Null on the last page. */
  nextCursor: string | null;
}

export interface OnboardingEventRequest {
  clientEventId: string;
  eventName: OnboardingEventName;
  platform: 'ios' | 'android';
  goal?: OnboardingGoal | null;
  step?: string | null;
  occurredAt: string;
}

export interface ReferralProgramSummary {
  inviterPercent: number;
  inviteeFirstPurchasePercent: number;
  attributionWindowDays: number;
}

export interface ReferralStats {
  visits: number;
  signups: number;
  purchasers: number;
  creditsEarned: number;
  creditsReversed: number;
}

export type ReferralRewardStatus = 'granted' | 'reversed' | 'restored';
export type ReferralRewardKind = 'inviter_purchase' | 'invitee_first_purchase';

export interface ReferralReward {
  id: string;
  credits: number;
  status: ReferralRewardStatus;
  kind: ReferralRewardKind;
  createdAt: string;
}

export interface ReferralOverviewResponse {
  success: true;
  program: ReferralProgramSummary;
  code: string | null;
  /** The six-character code friends can type at sign-up; null without a link, absent from an older server. */
  shortCode?: string | null;
  shareUrl: string | null;
  stats: ReferralStats;
  recentRewards: ReferralReward[];
}

/**
 * `merged` — the guest's balance moved and its data is now reachable from this
 *   account. `already_merged` — a replay of the same redemption; treat as
 *   success. Both clear the stored ticket.
 *
 * `conflict` — the guest was already linked to a different account (two devices
 *   raced). `expired` — the ticket outlived its window. `not_eligible` — refused,
 *   and NOT terminal: the ticket stays spendable, so this one is retried rather
 *   than surfaced. None of these may be reported as a successful transfer.
 */
export type GuestAccountMergeStatus =
  | 'merged'
  | 'already_merged'
  | 'conflict'
  | 'expired'
  | 'not_eligible';

/**
 * Why the server refused a link (`not_eligible`), since 2026-11-25. Only
 * `account_not_ready` is retryable. Read as a plain string: a newer server may
 * name a reason this build does not know, and `retryable` still governs it.
 */
export type GuestAccountMergeRefusalReason =
  | 'invalid_request'
  | 'unknown_ticket'
  | 'same_account'
  | 'guest_gone'
  | 'guest_registered'
  | 'guest_linked'
  | 'account_linked'
  | 'account_not_ready';

export interface GuestAccountMergeResponse {
  status: GuestAccountMergeStatus;
  creditsMoved: number;
  promotionalCreditsMoved: number;
  credits: number | null;
  /** On `not_eligible` only; absent from a server before 2026-11-25. */
  reason?: GuestAccountMergeRefusalReason | (string & {});
  /**
   * On `not_eligible` only: false when no later attempt with the same ticket
   * can succeed. Absent from a server before 2026-11-25, which is read as a
   * refusal worth retrying.
   */
  retryable?: boolean;
}

/**
 * Minted while still a guest, because that is the last moment the guest can
 * prove who it is. Persisted in Keychain/Keystore so a crash or a lost network
 * between sign-in and redemption costs a retry rather than the balance.
 */
export interface GuestAccountMergeTicketResponse {
  ticket: string;
  expiresAt: string;
}

export interface ReferralLinkRequest {
  next?: string;
}

export interface ReferralLinkResponse {
  success: true;
  code: string;
  /** The six-character code friends can type at sign-up; absent from an older server. */
  shortCode?: string | null;
  shareUrl: string;
}

export interface ReferralVisitRequest {
  code: string;
  source: 'mobile';
  next?: string;
  installationId?: string;
  /**
   * How the invite came: an invite link (the default), a post or profile
   * link that carried its sharer's invite, or a code typed at sign-up (a
   * six-character code, a link code or a pasted link, read by
   * `readTypedInviteCode`). An invite link replaces an unclaimed visit a shared
   * link left; a typed code replaces any other; a shared link replaces nothing.
   */
  kind?: 'invite' | 'shared_link' | 'code';
  /**
   * The visit this phone holds, sent with a typed code so the server can tell
   * the same invite from another (a link capture sends none).
   */
  visitToken?: string;
}

export interface ReferralVisitResponse {
  success: true;
  visitToken: string;
  code: string;
  /** The six-character code of the invite kept; absent from an older server. */
  shortCode?: string | null;
  expiresAt: string;
  /** The program's terms for the landing page; null while no program is active, absent from an older server. */
  program?: ReferralProgramSummary | null;
  /** True when an earlier invite is the one kept (a browser's cookie; the app keeps its own). */
  preserved?: boolean;
}

export interface ReferralClaimRequest {
  visitToken?: string;
  code?: string;
}

export interface ReferralClaimResponse {
  success: true;
  claimed: boolean;
  /**
   * Claimed, but the abuse guard holds its bonus until an operator looks
   * (most often: signed up on the inviter's own device). Absent from a server
   * without the guard.
   */
  held?: boolean;
  reason?: string;
}

export interface GenerationListItem {
  id: string;
  output_url: string | null;
  output_urls?: string[];
  preview_url?: string | null;
  previewUrl?: string | null;
  media?: VisualMediaDescriptor | null;
  origin?: 'creation' | 'template';
  template?: {
    runId: string;
    templateId: string;
    templateTitle: string | null;
    /**
     * How the run that made it ended. A finished step of a cancelled or failed
     * run is listed too; only a succeeded run's result can be posted.
     */
    runStatus?: 'succeeded' | 'cancelled' | 'failed';
  } | null;
  /** How many files the run made; the list carries the first one's addresses only. */
  output_count?: number;
  creationMode?: 'motion' | null;
  /**
   * Set on an audio creation: which kind of sound it is. A string, not the
   * union, because a newer server may name a kind this build has not heard of;
   * `normalizeGenerationAudioKind` reads it.
   */
  audioKind?: string | null;
  status: string;
  created_at: string;
  completed_at?: string | null;
  duration?: number | null;
  /** What the run was charged. A refunded run keeps it, so `refunded` says whether it came back. */
  cost?: number | null;
  /** The run failed and its settlement returned `cost`. */
  refunded?: boolean;
  /**
   * A preview (Seedance 2.5's or Kling 4.5's), which can be finished in full
   * quality for a while (`lib/seedance-preview/`); sent only when true. Its offer and prices are
   * asked of `GET /api/generations/:id/finish`.
   */
  seedance_preview?: boolean;
  /** Why a failed run failed, in the server's public words; null on any other status. */
  error_message?: string | null;
  model: string;
  category: string | null;
  title?: string | null;
  description?: string | null;
  prompt?: string | null;
  input_media?: GenerationInputMediaItem[];
  /**
   * The terms the run carries as a remix (`generations.remix_recipe_mode`): its post's recipe is
   * paid if this is 'paid' and stays free if 'free' (remix plan; owner, 2026-11-05). Null for a
   * creation that remixed no one's post.
   */
  remix_recipe_mode?: 'free' | 'paid' | null;
  /**
   * The recipe of the creator's own post this run remixed, where it has one (owner, 2026-11-06: a
   * remix of your own paid post starts Paid at its price, and may switch); null otherwise. Read by
   * `readOwnSourceRecipe`; absent from the summary list.
   */
  own_source_post_bundle?: { accessMode: 'none' | 'free' | 'paid'; status: string; priceUsdCents: number | null } | null;
  linked_post_id?: string | null;
  linked_post_title?: string | null;
  linked_post_visibility?: string | null;
  linked_post_archived_at?: string | null;
  /**
   * The linked post's lifetime views, so a creation can show the count its post
   * earned. Null where no count may be shown: no post, one under moderation, a
   * tombstoned one, or an older server. The shared rule in `lib/view-count/`
   * then draws nothing for 0 or for a post that is not public.
   */
  linked_post_view_count?: number | null;
  /** The recipe the linked post sells, read with the page, for posts older than the first page of owner posts. */
  linked_post_bundle?: {
    accessMode: 'free' | 'paid';
    status: 'draft' | 'published';
    priceUsdCents: number;
  } | null;
  archived_at?: string | null;
  /**
   * Set when moderation removed the creation. Such a row is archived as well,
   * and the server refuses to restore it.
   */
  moderation_removed_at?: string | null;
  /** Set when the output's only source is gone; the API withholds every address. */
  source_unavailable_at?: string | null;
}

export interface GenerationListResponse {
  generations: GenerationListItem[];
  // Optional: contract fixtures and older callers omit it.
  pagination?: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
  };
}

export interface GenerationStartResponse {
  success: boolean;
  predictionId: string;
  generationId: string | null;
  status: string;
  /** The start is waiting for a place at the provider; the server sends it when its turn comes. */
  queued?: boolean;
  remainingCredits?: number;
  cost?: number;
}

export type MediaUploadKind = 'image' | 'video' | 'audio';

export interface MediaUploadIntentRequest {
  fileName: string;
  mimeType: string;
  kind: MediaUploadKind;
  sizeBytes: number;
}

export interface MediaUploadIntentResponse {
  success: boolean;
  uploadId: string;
  bucket: 'uploads';
  path: string;
  storagePath: string;
  token: string;
  signedUploadUrl: string | null;
  expiresInSeconds: number;
  /**
   * The type the server keeps the upload under, which the file is sent under: an
   * iPhone names an .m4a audio/x-m4a, kept as audio/mp4. Absent from a server
   * older than 2026-11.
   */
  contentType?: string;
}

export interface MediaReadUrlRequest {
  storagePath: string;
}

export interface MediaReadUrlResponse {
  success: boolean;
  signedUrl: string;
  expiresInSeconds: number;
}

export interface MediaTemplateCreator {
  id: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
}

export interface MediaTemplateInputSlot {
  key: string;
  kind: 'image' | 'video';
  label: string;
  description: string | null;
  required: boolean;
}

export interface MediaTemplateSummary {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  category: string;
  videoUrl: string | null;
  thumbnailUrl: string | null;
  creatorUserId: string | null;
  creator: MediaTemplateCreator | null;
  inputSlots: MediaTemplateInputSlot[];
  outputKind: 'image' | 'video';
  /** Set when moderation took the template down; it stays disabled and cannot be republished. */
  moderationDisabledAt: string | null;
  status: 'draft' | 'active' | 'disabled';
  estimatedTotalCredits: number | null;
  useCount: number;
}

export interface MediaTemplateDetail extends MediaTemplateSummary {
  createdAt: string | null;
  updatedAt: string | null;
}

export interface MediaTemplateListResponse {
  success: boolean;
  templates: MediaTemplateSummary[];
  nextCursor?: string | null;
}

export interface MediaTemplateDetailResponse {
  success: boolean;
  template: MediaTemplateDetail;
}

export type TemplateRunStatus =
  | 'collecting_inputs'
  | 'queued'
  | 'processing'
  | 'awaiting_approval'
  | 'succeeded'
  | 'needs_attention'
  | 'failed'
  | 'cancelled';

export type TemplateRunFailureCode =
  | 'insufficient_credits'
  | 'invalid_input_media'
  | 'service_misconfigured'
  | 'provider_busy'
  | 'provider_unavailable'
  | 'provider_rejected';

export interface TemplateRunInput {
  slotKey: string;
  status: 'uploaded' | 'missing' | string;
  previewUrl: string | null;
  fileName: string | null;
}

export interface TemplateRunStep {
  renditionUrl?: string | null;
  previewUrl?: string | null;
  id: string;
  kind: 'generation' | 'approval';
  mediaKind: 'image' | 'video';
  status: string;
  label: string;
  outputUrl: string | null;
  errorMessage: string | null;
  failureCode: TemplateRunFailureCode | null;
  canRetry: boolean;
  estimatedRetryCredits: number | null;
}

export interface TemplateRunResult {
  renditionUrl?: string | null;
  previewUrl?: string | null;
  /** The canonical generation selected by the backend as this run's result.
   * It is intentionally nullable for legacy runs and must never be inferred
   * from a workflow step id. */
  generationId: string | null;
  kind: 'image' | 'video';
  url: string;
}

export interface TemplateRun {
  id: string;
  templateId: string;
  templateSlug: string;
  templateTitle: string;
  templateCreator: MediaTemplateCreator | null;
  status: TemplateRunStatus;
  inputSlots: MediaTemplateInputSlot[];
  inputs: TemplateRunInput[];
  steps: TemplateRunStep[];
  result: TemplateRunResult | null;
  estimatedTotalCredits: number | null;
  estimatedRemainingCredits: number | null;
  creditsUsed: number;
  errorMessage: string | null;
  isTest: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TemplateRunResponse {
  success: boolean;
  run: TemplateRun;
}

export interface TemplateRunInputSignRequest {
  slotKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface TemplateRunInputSignResponse {
  success: boolean;
  uploadId: string;
  bucket: 'template_inputs';
  path: string;
  storagePath: string;
  token: string;
  signedUploadUrl: string | null;
  expiresInSeconds: number;
}

export interface TemplateRunInputFinalizeRequest {
  inputs: Array<{
    slotKey: string;
    storagePath: string;
  }>;
}

export type ProfileMediaUploadRole = 'avatar' | 'cover';

export interface ProfileMediaUploadIntentRequest {
  role: ProfileMediaUploadRole;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface ProfileMediaUploadIntentResponse {
  success: boolean;
  uploadId: string;
  bucket: 'profiles';
  path: string;
  token: string;
  signedUploadUrl: string | null;
  publicUrl: string;
  expiresInSeconds: number;
}

export interface GenerationStatusResponse {
  status: 'waiting' | 'processing' | 'succeeded' | 'failed' | string;
  output?: string | null;
  outputs?: string[];
  error?: string | null;
  timing?: unknown;
  retryAfterMs?: number | null;
  /** A run the server has not sent to the provider yet (`waiting`), and its place among those. */
  queued?: boolean;
  queuePosition?: number | null;
}

export interface GenerationElementDescriptor {
  id: string;
  displayName: string;
  handle: string;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
}

export type RemixAssetKind = 'image' | 'video' | 'audio';

export interface RemixMediaAssetDescriptor {
  url?: string | null;
  kind?: RemixAssetKind | null;
  label?: string | null;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
  mediaType?: RemixAssetKind;
  fileName?: string | null;
}

export interface RemixResolvedAsset extends RemixMediaAssetDescriptor {
  kind: RemixAssetKind;
  url: string | null;
  /** A clip or track's length, when the source generation kept it. */
  durationSeconds?: number | null;
  /** The handle the prompt mentions a clip by (Kling 3.0's video elements), when the source generation kept it. */
  handle?: string | null;
}

export interface RemixResolvedImageElement extends GenerationElementDescriptor {
  url: string | null;
}

/** A named subject a run kept: its handle, its name and the pictures that made it. */
export interface RemixResolvedSubject {
  handle: string;
  displayName: string;
  images: RemixResolvedAsset[];
}

export interface GenerationInputMediaItem {
  id?: string;
  generationId?: string;
  url?: string | null;
  storagePath?: string | null;
  kind?: RemixAssetKind | string | null;
  mediaType?: RemixAssetKind | null;
  role?: string | null;
  sortOrder?: number;
  metadata?: Record<string, unknown> | null;
  label?: string | null;
  sourceGenerationId?: string | null;
  /**
   * The owner's library read only: whether "Include creation references"
   * copies it into the creation's recipe (servers from 2026-11-03). Absent,
   * nothing is offered.
   */
  recipeCopyable?: boolean | null;
}

export interface RemixSourceGeneration {
  id: string;
  title: string;
  prompt: string;
  category: 'image' | 'video' | 'text';
  model: string;
}

export interface RemixSourceResult {
  mediaType: 'image' | 'video';
  url: string | null;
  /** A clip's length, where its post has measured it (servers since 2026-11-02). */
  durationSeconds?: number;
}

/**
 * The post a remix of someone else's creation starts from, and its creator's handle (servers since
 * 2026-11-05, #707). The server sends none for the caller's own creation, which tells no one.
 */
export interface RemixSourcePost {
  id: string;
  title: string;
  creatorUsername: string;
}

export interface RemixSourceBundle {
  generation: RemixSourceGeneration;
  /** Whose post this remix starts from, when it is someone else's (`RemixSourcePost`). */
  sourcePost?: RemixSourcePost;
  result: RemixSourceResult | null;
  inputs: {
    image?: {
      elements: RemixResolvedImageElement[];
    };
    video?: {
      referenceMode: 'frames' | 'elements';
      startFrame: RemixResolvedAsset | null;
      endFrame: RemixResolvedAsset | null;
      elements: RemixResolvedImageElement[];
      referenceVideos?: RemixResolvedAsset[];
      referenceAudios?: RemixResolvedAsset[];
      /** Named subjects. Their pictures are not among `elements`. */
      subjects?: RemixResolvedSubject[];
    };
    motion?: {
      characterImage: RemixResolvedAsset | null;
      referenceVideo: RemixResolvedAsset | null;
    };
  };
  /** The owner's remix only: the kept rows, with where each input was staged. */
  inputMedia?: GenerationInputMediaItem[];
  /**
   * The inputs this remix is not given, as empty slots for the remixer's own
   * (`lib/remix-input-slots`): absent for the owner and wherever every input
   * is restored. Not restore failures, so never in `restoreIssues`.
   */
  inputSlots?: RemixInputSlot[];
  workflowSettings: Record<string, unknown>;
  restoreIssues: string[];
}

export interface ImageGenerationRequest {
  model: string;
  prompt: string;
  imageUrls?: string[];
  elements?: GenerationElementDescriptor[];
  aspectRatio?: string;
  resolution?: string;
  qualityMode?: 'standard' | 'turbo' | 'balanced' | 'quality';
  outputFormat?: 'jpg' | 'png';
  googleSearch?: boolean;
  sourceGenerationId?: string | null;
  catalogRevision?: string | null;
  settings?: Record<string, string | number | boolean>;
}

export interface VideoMultiPromptInput {
  id: string;
  prompt: string;
  duration: number;
}

export interface KlingVideoElementInput {
  id?: string | null;
  url: string;
  handle?: string | null;
  displayName?: string | null;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
}

export interface VideoGenerationRequest {
  model: string;
  isMultiShot?: boolean;
  prompt: string;
  multiPrompts?: VideoMultiPromptInput[];
  elements?: GenerationElementDescriptor[];
  elementImageUrls?: string[];
  imageUrls?: string[];
  referenceVideoUrls?: string[];
  klingVideoElements?: KlingVideoElementInput[];
  referenceAudioUrls?: string[];
  preparedAudioIds?: string[];
  characterIds?: string[];
  startImageUrl?: string | null;
  endImageUrl?: string | null;
  mode?: string;
  aspectRatio?: string;
  sound?: boolean;
  duration?: number;
  resolution?: string;
  fixedLens?: boolean;
  referenceMode?: 'frames' | 'elements' | 'subjects';
  startFrame?: RemixMediaAssetDescriptor | null;
  endFrame?: RemixMediaAssetDescriptor | null;
  /** The Seedance 2 family: what each reusable reference had prepared with the provider, by index. */
  seedanceAssets?: SeedanceAssetCollections | null;
  sourceGenerationId?: string | null;
  catalogRevision?: string | null;
  settings?: Record<string, string | number | boolean>;
}

/** `/api/seedance-assets`: a reference registered with the provider, as the server read it back. */
export interface SeedanceAssetResponse {
  success: true;
  assetId: string | null;
  assetType: SeedanceAssetKind | null;
  status: SeedanceAssetStatus;
  rawStatus: string;
  error: string | null;
  sourceUrl: string | null;
  lastCheckedAt: string;
}

export interface MotionGenerationRequest {
  model: string;
  prompt: string;
  referenceVideoUrl: string;
  characterImageUrl: string;
  duration: number;
  characterOrientation?: 'video' | 'image';
  mode?: '720p' | '1080p';
  characterImage?: RemixMediaAssetDescriptor | null;
  referenceVideo?: RemixMediaAssetDescriptor | null;
  sourceGenerationId?: string | null;
  catalogRevision?: string | null;
  settings?: Record<string, string | number | boolean>;
}

export type PromptEnhancementMedium = 'image' | 'video' | 'motion';

export interface PromptEnhancementWarning {
  code: string;
  severity: 'info' | 'warning' | 'blocking';
  message: string;
  fixHint?: string;
}

export type PromptEnhancementLevel = 'faithful' | 'cinematic';

export interface PromptEnhancementRequest {
  medium: PromptEnhancementMedium;
  selectedModel: string;
  prompt: string;
  context?: {
    duration?: number;
    sound?: boolean;
    hasStartImage?: boolean;
    hasEndImage?: boolean;
    hasReferenceVideo?: boolean;
    referenceImageCount?: number;
    isMultiShot?: boolean;
    shotCount?: number;
    /** `imageUrl`: the reference's uploaded picture, for a model whose Enhance looks at it. `kind`: a clip or a track its model reads by number. */
    elementReferences?: Array<{ handle: string; displayName: string; imageUrl?: string; kind?: 'video' | 'audio' }>;
    /** Uploaded frame URLs so the enhancer LLM can see the actual start/end frames. */
    frameImageUrls?: string[];
    /** 'faithful' = light-touch slot filling; 'cinematic' (default) = full rewrite. */
    enhancementLevel?: PromptEnhancementLevel;
  };
  /** An Advanced model to write it (`lib/enhance-writers/`); left out, Fast writes it. */
  writer?: AdvancedEnhanceWriterId;
}

export interface PromptEnhancementResponse {
  enhancedPrompt: string;
  remainingCredits?: number;
  agentId?: string;
  qualityScore?: number;
  warnings?: PromptEnhancementWarning[];
  appliedSafeguards?: Array<{ code: string; message: string }>;
  /** An Advanced press: who wrote it, and where Fast did, the model asked and the credits given back (`readEnhanceWriterOutcome`). */
  writer?: string;
  requestedWriter?: string;
  fellBack?: boolean;
  chargedCredits?: number;
  refundedCredits?: number;
}

export interface ShowcaseCreator {
  id: string | null;
  username: string | null;
  name: string;
  avatar: string | null;
}

export interface ShowcaseAssetSummary {
  id: string;
  postId: string;
  title: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  previewText: string;
  allowRemix: boolean;
  /** True when the signed-in viewer has unlocked this recipe (paid or free); left out otherwise. */
  viewerHasUnlocked?: boolean;
  /** Paid unlocks; absent at 0. */
  salesCount?: number;
  /** Free unlocks; absent at 0, like `salesCount`. */
  freeUnlockCount?: number;
  resourceKinds?: string[];
  priceQuote?: { formatted?: string; amountSubunits?: number; currency?: string };
  lockedPreview?: PostResourceBundleLockedPreview | null;
  itemCounts?: Partial<Record<string, number>>;
}

export interface ShowcaseMediaItem {
  id: string;
  mediaKey?: string;
  url: string;
  /**
   * A 1440px WebP for full-screen viewing, between the 720px preview and the
   * source. Absent or null when one was not worth storing, in which case the
   * viewer falls back to `url`. The original is still what a download or a
   * pinch-zoom should reach for.
   */
  displayUrl?: string | null;
  renditionUrl?: string | null;
  /** Present when the media's only source is gone; render an explicit unavailable state. */
  sourceUnavailableAt?: string | null;
  teaserUrl?: string | null;
  feedStreamUrl?: string | null;
  previewUrl?: string | null;
  previewThumbhash?: string | null;
  previewStatus?: MediaPreviewStatus;
  previewCacheKey?: string;
  gridReady?: boolean;
  preview?: VisualMediaDescriptor;
  mediaKind: 'image' | 'video';
  contentType: string | null;
  originalName: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  sortOrder: number;
  /**
   * On a post of several creations (owner, 2026-12-22): the creation this place shows, with its
   * model and settings. Absent on every other post, and on a place whose creation was deleted.
   */
  creation?: PostMediaCreation | null;
  /**
   * On the cover of a project (owner, 2026-12-23), what stands behind it: "Project · 28 shots". A
   * list sends the cover alone; the by-id reads send the shots too (`projectShots`).
   */
  project?: ProjectSummary;
  /** On a project read by id: what this item is to it, and the title its creator gave a shot. */
  projectRole?: ProjectRole;
  shotTitle?: string;
  /** On a shot whose creation was deleted: the project keeps the picture or clip. */
  creationDeleted?: true;
}

export interface ShowcaseRecommendationMetadata {
  deliveryId: string;
  position: number;
  reason?: string | null;
  algorithmVersion?: string | null;
}

/**
 * Mirror of GENERATION_SHARE_SOURCE_SURFACES in the web app's `src/lib/share.ts`.
 * The backend validates against a closed enum and a matching database CHECK, so
 * an unlisted value is a 400 and a lost share event, not a new label.
 */
export type GenerationShareSourceSurface =
  | 'create-image'
  | 'create-video'
  | 'create-motion'
  | 'my-creations'
  | 'creator-profile'
  | 'showcase'
  | 'showcase-reel'
  | 'detail-page'
  | 'feed';

/** Mirror of PROFILE_SHARE_SOURCE_SURFACES. 'creator-profile' is a share from a
 * creator's public page; 'profile' is the owner sharing from their own profile,
 * which both the app and the web file. */
export type ProfileShareSourceSurface = 'creator-profile' | 'profile';

export type ShareChannel = 'native-share' | 'copy-link';

export type ShowcaseFeedEventType =
  | 'impression'
  | 'open'
  | 'dwell'
  | 'media_progress'
  | 'quick_skip'
  | 'save'
  | 'unsave'
  | 'share'
  | 'follow'
  | 'remix_start'
  | 'remix_complete'
  | 'resource_open'
  | 'purchase'
  | 'not_interested'
  | 'hide_creator'
  | 'report';

export interface ShowcaseFeedEventRequest {
  clientEventId: string;
  feedSessionId?: string;
  deliveryId?: string;
  postId: string;
  eventType: ShowcaseFeedEventType;
  position?: number;
  durationMs?: number;
  progress?: number;
  sourceSurface: 'showcase' | 'showcase-reel' | 'feed';
  occurredAt?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Where a follow was pressed: the post on screen and, when a ranked feed
 * showed it, that delivery. The server credits the follow to it; both fields
 * are optional on the wire (`contracts/mobile-api-v1.json`, `setCreatorFollowing`).
 */
export interface CreatorFollowAttribution {
  postId: string;
  deliveryId?: string | null;
}

/** A new comment, and the feed delivery it was written under when there is one. */
export interface CreatePostCommentBody {
  body: string;
  parentId?: string | null;
  deliveryId?: string | null;
}

/** `GET /api/showcase/feed/newest`: the newest visible post of a lane, for the "New posts" pill. Nulls for an empty lane. */
export interface ShowcaseFeedNewestResponse {
  newestPostId: string | null;
  newestPublishedAt: string | null;
}

/** `POST /api/showcase/feed/feedback/undo`: takes back the caller's own Not interested or Hide. A preference delete, not a feed event. */
export type UndoFeedFeedbackRequest =
  | { feedbackType: 'not_interested'; postId: string }
  | { feedbackType: 'hide_creator'; creatorId: string };

export interface UndoFeedFeedbackResponse {
  ok: true;
  /** False when no row existed: already undone, never stored, or a report's exclusion, which Undo never lifts. */
  removed: boolean;
}

export interface ShowcaseFeedEventResponse {
  success: boolean;
  accepted?: boolean;
  duplicate?: boolean;
}

export interface ShowcaseFeedEventBatchResponse {
  success: true;
  recorded: number;
  rejected: number;
  /** Per-entry outcomes, in request order; absent from an older server. */
  results?: Array<{ index: number; status: number; error?: string }>;
}

export interface ShowcaseFeedItem {
  isNsfw?: boolean;
  nsfwRevealed?: boolean;
  id: string;
  mediaUrl: string | null;
  mediaKind: 'image' | 'video' | null;
  mediaItems?: ShowcaseMediaItem[];
  model: string;
  title: string;
  prompt: string;
  body: string;
  /** The creator's caption. Set by the by-id read; feed pages leave it out. */
  description?: string;
  category: 'image' | 'video' | 'text';
  creationMode?: 'motion' | null;
  postFormat: 'text' | 'media' | 'mixed';
  saveCount: number;
  /**
   * Lifetime views: one per person per UTC day while the post was public, never
   * its creator's own (post view counts). Sent by the feed, Saved, the read by
   * id and the creator page; left out by a legacy read, which draws none.
   */
  viewCount?: number;
  remixCount: number;
  commentCount: number;
  createdAt: string;
  creator: ShowcaseCreator;
  isSaved?: boolean;
  sourceKind?: 'post' | 'generation';
  sourceTool?: string | null;
  sourceToolSlug?: string | null;
  sourceTools?: SourceToolSelection[];
  generationId: string | null;
  asset: ShowcaseAssetSummary | null;
  canRemix: boolean;
  /**
   * Why `canRemix` reads as it does, and where a remix would land. The feed and
   * the post endpoint send both; legacy sources and pages kept from an older
   * build send neither, so nothing may depend on them being present.
   */
  remixCapability?: 'none' | 'public' | 'unlock_required' | 'unsupported';
  remixTarget?: 'image' | 'video' | 'motion' | 'workflow' | 'text_template' | null;
  savedAt?: string;
  recommendation?: ShowcaseRecommendationMetadata | null;
  /** Set by the by-id read; feed pages list public posts only. */
  visibility?: 'public' | 'unlisted';
  /**
   * The settings the post's creator chose for its creation, which everyone sees
   * under Made with (owner, 2026-11-03). Every card carries them, the by-id read's
   * too, empty where there are none to show; a card from before, or one whose
   * settings the server could not read, comes without them, and Details reads
   * the post for them (`usePostGenerationSetup`).
   */
  generationSetup?: GenerationSetupEntry[];
  /**
   * A remix post's credit (owner, 2026-11-05; `lib/remix-credit`): the post it
   * remixed, while that post is public and visible, and the chain's first
   * creator when someone else, without anyone the viewer is blocked with.
   * Absent on a post that is no remix, and on a card from an older server.
   */
  remixCredit?: RemixCredit;
  /** A project's shots, in play order: the by-id read alone sends them (`lib/use-project-shots.ts`). */
  projectShots?: ShowcaseMediaItem[];
}

/** A post's posted remixes, a page at a time (`GET /api/showcase/posts/:id/remixes`). */
export interface PostRemixesResponse {
  success: boolean;
  items: ShowcaseFeedItem[];
  pageInfo: { hasMore: boolean; nextOffset: number | null; limit: number; offset: number };
}

export interface ShowcaseFeedResponse {
  items: ShowcaseFeedItem[];
  feedSessionId?: string | null;
  algorithmVersion?: string | null;
  nextCursor?: string | null;
  pageInfo?: {
    hasMore: boolean;
    limit?: number;
    nextOffset?: number | null;
    nextCursor?: string | null;
    offset?: number;
  };
  /** On a signed-in reader's For you pages: this server ranks a first page ahead without writing it (`lib/explore-read-ahead.ts`). */
  readAheadSupported?: boolean;
  /**
   * Set by the app, never sent by the server: the posts a launch kept on top of
   * this page from the page it restored (`lib/launch-feed-refresh.ts`). They are
   * that launch's alone, and are left out when the page is saved for the next.
   */
  keptRestoredPostIds?: string[];
}

/** A For you first page ranked ahead and held for the read that shows it; null when there was nothing to hold. */
export interface ShowcaseFeedReadAheadResponse {
  readAhead: { token: string; expiresInMs: number } | null;
}

export type PublicSearchType = 'top' | 'creators' | 'posts' | 'recipes';

/**
 * The order of a Posts or Recipes search (the web's `PublicSearchSort`,
 * `src/lib/public-search.ts`): `top` is the ranked one, `latest` the same
 * matches newest first. The Top tab and Creators have one order.
 */
export type PublicSearchSort = 'top' | 'latest';

export interface CreatorSearchResult {
  id: string;
  username: string;
  displayName: string;
  bio: string | null;
  avatarUrl: string | null;
  publicPostCount: number;
  isFollowing: boolean;
}

export interface RecipeSearchResult {
  id: string;
  postId: string;
  title: string;
  summary: string;
  previewText: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  /** Paid unlocks; free ones are `freeUnlockCount`. */
  salesCount: number;
  freeUnlockCount: number;
  allowRemix: boolean;
  resourceKinds: string[];
  createdAt: string;
  seller: ShowcaseCreator;
  post: {
    id: string;
    title: string;
    body: string;
    mediaUrl: string | null;
    mediaPreviewUrl: string | null;
    mediaKind: 'image' | 'video' | null;
  } | null;
  priceQuote: {
    formatted: string;
    currency: string;
    amountSubunits: number;
    note?: string | null;
  };
}

export interface PublicSearchPage<T> {
  items: T[];
  nextCursor: string | null;
}

/** The filters an answer was read with (the web's `PublicSearchAppliedFilters`): the made-with entity by its name. */
export interface PublicSearchAppliedFilters {
  madeWith: { kind: SearchEntityKind; key: string; label: string } | null;
  mediaKind: SearchMediaKind | null;
  hasRecipe: boolean;
  /** False for a viewer with no registered account, whatever the request named. */
  following: boolean;
}

export interface PublicSearchResponse {
  query: string;
  normalizedQuery: string;
  type: PublicSearchType;
  /**
   * The order the answer is in. A server from before sorts (2026-11-12) sends
   * none and reads every search ranked, whatever a request names: the app
   * offers Latest only once an answer has said which order it is in.
   */
  sort?: PublicSearchSort;
  /**
   * The models and tools whose name holds the query, on the Top tab. A server
   * from before entities (2026-11-12) sends none, and the app draws no row.
   */
  entities?: SearchEntity[];
  /**
   * What narrowed the posts: none except on a Posts search. A server from
   * before filters says nothing and narrows nothing, whatever a request
   * names: the app offers filters only once an answer has carried this.
   */
  filters?: PublicSearchAppliedFilters;
  /**
   * The query as the spelling correction read it for the posts and the
   * recipes this answer holds; null where they were found on it as typed. A
   * server from before the reading was reported sends none.
   */
  correctedQuery?: SearchCorrectedQuery;
  /** The request asked for the query as typed. */
  exact?: boolean;
  creators: PublicSearchPage<CreatorSearchResult>;
  posts: PublicSearchPage<ShowcaseFeedItem>;
  recipes: PublicSearchPage<RecipeSearchResult>;
  /**
   * Posts that mean what the query says without holding its words, nearest
   * first, none of them in `posts`: at most eight feed cards. Present only
   * where they were looked for, which takes a request that asked
   * (`related=1`, `searchPublicContent`'s `related`) and a thin answer on the
   * first page of a ranked, unfiltered Top or Posts search. Left out
   * everywhere else and by a server from before them (2026-11-13): the app
   * draws nothing for an answer without it.
   */
  related?: { posts: ShowcaseFeedItem[] };
  /**
   * Searches near this one, to offer as chips over the answer (2026-11-15):
   * present only for a request that asked (`relatedSearches=1`, the first page
   * of a Top or Posts search). Read with searchRelatedSearches, which keeps
   * six whole rows at most.
   */
  relatedSearches?: Array<{ text: string }>;
  /**
   * Whether the posts are in the blended order: said only to a request that
   * asked (`blend=1`), false where the server answered in the word order after
   * all (isSearchAnswerBlended). A blended answer brings no related posts.
   */
  blended?: boolean;
}

export interface ShowcasePostResponse {
  success: boolean;
  item: ShowcaseFeedItem;
}

/** Motion is priced by the length of the clip the viewer brings. */
export type HomeShelfPrice = { kind: 'credits'; credits: number } | { kind: 'clip-length' };

/**
 * A creation on Home's "Make this" shelf (`GET /api/home/shelf`, the web's
 * `src/lib/home-shelf.ts`). `post` is the post itself, as the by-id read
 * sends it, so the shelf's Make this runs the same remix the feed does.
 */
export interface HomeShelfCreation {
  kind: 'creation';
  id: string;
  title: string;
  tool: 'image' | 'video' | 'motion';
  posterUrl: string;
  posterThumbhash: string | null;
  clipUrl: string | null;
  modelName: string | null;
  price: HomeShelfPrice | null;
  /** The price fits the welcome credits someone without an account is owed. */
  fitsWelcomeCredits: boolean;
  badge: 'new-model' | null;
  creator: { id?: string | null; username: string | null; name: string | null };
  /**
   * The web's create page for this remix. The app opens it after a guest signs
   * in (as its native route), so the guest lands in the editor, not on the post.
   */
  makeHref?: string;
  /** The post itself: Make this runs the feed's remix on it. */
  post: ShowcaseFeedItem;
}

export type HomeShelfAction =
  | { kind: 'action'; id: 'post' }
  | { kind: 'action'; id: 'invite'; inviterPercent: number; inviteePercent: number }
  | { kind: 'action'; id: 'earn'; creatorSharePercent: number };

export type HomeShelfItem = HomeShelfCreation | HomeShelfAction;

export interface HomeShelfResponse {
  success: true;
  schemaVersion: number;
  items: HomeShelfItem[];
}

export type PostCommentStatus =
  | 'active'
  | 'removed_by_author'
  | 'removed_by_owner'
  | 'removed_by_moderation';

export interface PostCommentAuthor {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
}

export interface PostComment {
  id: string;
  parentId: string | null;
  body: string;
  status: PostCommentStatus;
  createdAt: string;
  replyCount: number;
  /** Null once a comment is removed — the server withholds the author too. */
  author: PostCommentAuthor | null;
  /** Likes only: the count of dislikes never leaves the server. */
  likeCount: number;
  /** The reader's own like or dislike; null signed out and for none. */
  viewerReaction: PostCommentReaction | null;
  /** When its author last changed its words; null as first posted. */
  editedAt: string | null;
  /** The post's creator marked it. */
  hearted: boolean;
  /** The post's creator pinned it: it leads the thread's first page. */
  pinned: boolean;
}

export type PostCommentReaction = 'like' | 'dislike';

/**
 * `PATCH /api/showcase/posts/:postId/comments/:commentId` takes one change:
 * the comment's words (its author), the reader's own reaction (null takes it
 * back), or the heart or the pin (the post's creator).
 */
export type UpdatePostCommentBody =
  | { body: string }
  | { reaction: PostCommentReaction | null }
  | { hearted: boolean }
  | { pinned: boolean };

export interface UpdatePostCommentResponse {
  success: true;
  /** The comment as it now is: an edit takes the heart off, a like moves the count. */
  comment: PostComment;
  /** The comment a new pin took the post's one pin from, if any. */
  unpinnedCommentId: string | null;
}

export interface PostCommentsResponse {
  postId: string;
  postCreatorId: string | null;
  commentCount: number;
  /**
   * The post takes no new comment (the console's switch on a Help & Support
   * update); its comments stay readable. Missing from a server before it.
   */
  commentsLocked?: boolean;
  comments: PostComment[];
  pageInfo: {
    hasMore: boolean;
    nextOffset: number | null;
    limit: number;
    offset: number;
  };
}

export interface CreatePostCommentResponse {
  success: true;
  comment: PostComment;
  commentCount: number;
}

export interface DeletePostCommentResponse {
  success: true;
  status: PostCommentStatus;
  commentCount: number;
}

export interface CreatorProfileStats {
  publicCreations: number;
  totalSaves: number;
  /** The views of the posts the page shows, summed; left out by a server from before view counts. */
  totalViews?: number;
  totalRemixes: number;
  unlocks: number;
  totalUnlockSales: number;
  toolsUsed: Array<{ slug: string; label: string; count: number }>;
  /** How many of the posts the page shows are projects; left out for a creator with none. */
  projects?: number;
}

export interface CreatorProfileResponse {
  profile: {
    id: string;
    username: string;
    displayName: string;
    bio: string | null;
    avatarUrl: string | null;
    coverUrl: string | null;
    websiteUrl: string | null;
    twitterHandle: string | null;
    instagramHandle: string | null;
    tiktokHandle: string | null;
    location: string | null;
  };
  /** Sent with the first page (offset 0) only; later pages leave it out. */
  stats?: CreatorProfileStats;
  items: ShowcaseFeedItem[];
  pageInfo: {
    hasMore: boolean;
    nextLimit: number | null;
    nextOffset: number | null;
    limit: number;
    offset: number;
  };
  viewer: {
    isOwner: boolean;
    isFollowing: boolean;
    /**
     * The viewer blocked this creator: the page carries the header and the
     * counts, and no posts. A creator who blocked the viewer answers 404
     * instead. Servers before 2026-10-14 leave it out.
     */
    blockedByViewer?: boolean;
  };
}

export type PostResourceKind = 'prompt' | 'workflow' | 'files' | 'notes' | 'remix';
export type PostResourceBundleAccessMode = 'none' | 'free' | 'paid';
export type PostResourceSectionKind =
  | 'global'
  | 'scene'
  | 'shot'
  | 'frame'
  | 'variation'
  | 'workflow_step'
  | 'asset_group'
  | 'chapter'
  | 'other';
export type PostResourceItemType =
  | 'prompt'
  | 'workflow'
  | 'reference_image'
  | 'reference_video'
  | 'reference_audio'
  | 'source_file'
  | 'preset'
  | 'settings'
  | 'note'
  | 'external_link'
  | 'remix_link'
  | 'remix_access';
export type PostResourceItemRole =
  | 'primary'
  | 'style_reference'
  | 'product_reference'
  | 'composition_reference'
  | 'character_reference'
  | 'color_reference'
  | 'negative_reference'
  | 'before_input'
  | 'supporting_workflow'
  | 'manual_import'
  | 'other';
export type PostResourceRemixUse =
  | 'none'
  | 'reference_only'
  | 'import_source'
  | 'direct_remix'
  | 'text_template';

export type PostResourceItemScope =
  | { kind: 'all' }
  | { kind: 'media'; mediaKeys: string[] };

export interface PostResourceItem {
  id?: string;
  scope?: PostResourceItemScope;
  type: PostResourceItemType;
  role: PostResourceItemRole;
  sectionId: string | null;
  title: string;
  description: string | null;
  textContent: string | null;
  externalUrl: string | null;
  storagePath: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  workflowSnapshot: unknown | null;
  sortOrder: number;
  isPrimary: boolean;
  remixUse: PostResourceRemixUse;
}

export interface PostResourceSection {
  id: string;
  title: string;
  publicTitle?: string | null;
  resourceType?: PostResourceItemType | null;
  scope?: PostResourceItemScope;
  kind: PostResourceSectionKind;
  description: string | null;
  sortOrder: number;
}

export interface PostResourceCardPreview {
  sectionId: string;
  publicTitle: string;
  resourceType: PostResourceItemType;
  scope: PostResourceItemScope;
  itemCount: number;
  hasRemix: boolean;
}

export interface PostResourceAttachment {
  label: string;
  kind?: 'link' | 'file';
  url?: string | null;
  storagePath?: string | null;
  contentType?: string | null;
  sizeBytes?: number | null;
  resourceType?: PostResourceItemType | null;
  role?: PostResourceItemRole | null;
  remixUse?: PostResourceRemixUse | null;
}

/**
 * Resource files are uploaded straight to storage, the same way the web
 * composer does it: sign for a one-time URL, PUT the bytes, then finalize so
 * the server can verify what actually landed. The multipart route this used to
 * post to is retired and answers 410.
 */
export interface PostResourceFileUploadMetadata {
  fileName: string;
  contentType: string;
  sizeBytes: number;
}

export interface PostResourceFileSignRequest extends PostResourceFileUploadMetadata {}

export interface PostResourceFileSignResponse {
  success: boolean;
  uploadId: string;
  bucket: 'post_resource_files';
  path: string;
  token: string;
  signedUploadUrl: string | null;
  expiresInSeconds: number;
  expected: PostResourceFileUploadMetadata;
}

export interface UploadFinalizeRequest {
  uploadId: string;
}

export interface UploadFinalizeResponse {
  bucket: string;
  path: string;
  storagePath: string;
  contentType: string;
  sizeBytes: number;
}

export interface PostResourceFileFinalizeRequest extends PostResourceFileUploadMetadata {
  path: string;
}

export interface PostResourceFileFinalizeResponse {
  success: boolean;
  attachment: PostResourceAttachment;
}

export interface PostResourceBundleResources {
  promptText: string | null;
  notesMarkdown: string | null;
  workflowShareUrl: string | null;
  workflowSnapshot: unknown | null;
  attachments: PostResourceAttachment[];
  allowRemix: boolean;
  sections?: PostResourceSection[];
  items?: PostResourceItem[];
}

export interface PostResourceBundleInput {
  accessMode: PostResourceBundleAccessMode;
  summary?: string | null;
  previewText?: string | null;
  priceUsdCents?: number | null;
  resources?: Partial<PostResourceBundleResources> | null;
}

export type SourceToolType = 'platform' | 'editor' | 'workflow' | 'api-marketplace';

export type SourceToolCapability = 'image' | 'video' | 'audio' | 'avatar' | 'design' | '3d' | 'vfx';

export type SourceToolCatalogTier = 'featured' | 'extended' | 'historical';

export type SourceToolStatus = 'current' | 'legacy' | 'deprecated' | 'sunset';

export interface SourceToolModel {
  slug: string;
  label: string;
  capabilities?: SourceToolCapability[];
  status?: SourceToolStatus;
  providerSlug?: string | null;
  aliases?: string[];
}

export interface SourceToolOption {
  slug: string;
  label: string;
  models: SourceToolModel[];
  supportedMediaKinds: Array<'image' | 'video'>;
  toolType?: SourceToolType;
  capabilities?: SourceToolCapability[];
  catalogTier?: SourceToolCatalogTier;
  status?: SourceToolStatus;
  providerSlug?: string | null;
  aliases?: string[];
}

export interface SourceToolSelection {
  toolLabel: string;
  toolSlug: string | null;
  modelLabel?: string | null;
  modelSlug?: string | null;
  createTool?: boolean;
  createModel?: boolean;
}

export interface PostResourceBundleLockedPreview {
  cardPreviews?: PostResourceCardPreview[];
  itemCounts?: Partial<Record<PostResourceItemType, number>>;
  itemPreviews?: Array<{
    id?: string;
    scope?: PostResourceItemScope;
    type: PostResourceItemType;
    title: string;
    role: PostResourceItemRole;
    sectionId?: string | null;
    contentType?: string | null;
    sizeBytes?: number | null;
    remixUse: PostResourceRemixUse;
  }>;
  sectionCount?: number;
  hasPrompt?: boolean;
  hasNotes?: boolean;
  hasWorkflow?: boolean;
  hasRemix?: boolean;
  updatedAt?: string | null;
  promptPreview?: string | null;
  notesPreview?: string | null;
  attachmentPreviews?: Array<{ kind: 'link' | 'file' | string; label: string }>;
  resourceKinds?: PostResourceKind[];
}

export interface MarketplaceResource {
  id: string;
  postId?: string;
  legacyAssetId?: string | null;
  title: string;
  summary?: string;
  description?: string;
  previewText?: string;
  accessMode?: 'free' | 'paid';
  priceUsdCents?: number;
  /** Paid unlocks; free ones are `freeUnlockCount`. */
  salesCount?: number;
  freeUnlockCount?: number;
  allowRemix?: boolean;
  priceQuote?: { formatted?: string; amountSubunits?: number; currency?: string; note?: string | null };
  resourceKinds?: PostResourceKind[];
  creator?: ShowcaseCreator;
  seller?: ShowcaseCreator;
  post?: {
    id: string;
    title: string;
    body: string;
    mediaUrl: string | null;
    mediaKind: 'image' | 'video' | null;
    mediaItems?: ShowcaseMediaItem[];
    saveCount?: number;
    remixCount?: number;
    /** The post's own lifecycle, which decides whether a buyer can still be sent to it. */
    visibility?: string;
    archivedAt?: string | null;
    tombstoned?: boolean;
  } | null;
  mediaUrl?: string | null;
}

export interface MarketplaceResourceList {
  items: MarketplaceResource[];
  pageInfo?: {
    hasMore: boolean;
    nextOffset: number | null;
  };
}

/**
 * The bundle as it stood when this viewer unlocked it. The server sends it only
 * once the creator has edited the bundle since (`toPurchasedRevision` in
 * src/lib/post-resource-bundles-server.ts), so a buyer whose recipe was later
 * cut down can still read what they paid for.
 */
export interface PostResourceBundlePurchasedRevision {
  revisionNumber: number;
  purchasedAt: string;
  title: string;
  summary: string;
  previewText: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  resources: PostResourceBundleResources;
  mediaItems: ShowcaseMediaItem[];
}

export interface MarketplaceResourceDetail extends MarketplaceResource {
  status: 'draft' | 'published';
  resources: PostResourceBundleResources | null;
  lockedPreview?: PostResourceBundleLockedPreview | null;
  viewerIsOwner: boolean;
  viewerHasPurchased: boolean;
  viewerCanAccess: boolean;
  purchasedRevision?: PostResourceBundlePurchasedRevision | null;
}

/**
 * The free unlock's reply (src/lib/post-resource-bundle-free-unlock-service.ts):
 * `{ alreadyPurchased: true }` when the viewer already had it, otherwise
 * `{ free: true, alreadyProcessed: false }`.
 */
export interface PostResourceBundleFreeUnlockResponse {
  success: boolean;
  alreadyPurchased?: boolean;
  free?: boolean;
  alreadyProcessed?: boolean;
}

/** `inline` lets a browser show the file; `attachment` makes it a download. */
export type PostResourceFileDisposition = 'inline' | 'attachment';

/** The file-url route's answer to `{ storagePaths }`: one signed URL per path it signed. */
export interface PostResourceFileUrlBatchResponse {
  files: Array<{ storagePath: string; url: string; expiresAt?: string }>;
}

export interface MarketplaceResourceDetailResponse {
  success: boolean;
  bundle: MarketplaceResourceDetail;
}

/** A post's moderation state: anything but 'visible' keeps its recipe off the marketplace. */
export type OwnerPostReviewStatus = 'visible' | 'flagged' | 'hidden';

export interface OwnerPostBundleSummary {
  id: string;
  accessMode: 'free' | 'paid';
  status: string;
  priceUsdCents: number;
  /** Paid unlocks only since 2026-10-17. */
  salesCount: number;
  /** Free unlocks, which earn nothing and are not sales. */
  freeUnlockCount: number;
  earningsUsdCents: number;
  resourceKinds: PostResourceKind[];
  /** The post's moderation state, as the web sell page reads it. */
  reviewStatus?: OwnerPostReviewStatus | null;
  /**
   * The marketplace's listing check and its first issue, graded by the server
   * as the web sell page grades it; null when it could not be graded.
   */
  quality?: { eligible: boolean; message: string | null } | null;
  /** Set once the creator removed the recipe after it had buyers; it is no longer sold. */
  retiredAt?: string | null;
}

export interface OwnerPostListItem {
  isNsfw?: boolean;
  id: string;
  title: string;
  /**
   * The stored title without the "Untitled post" display fallback; '' when the
   * post has none. Editors must hydrate from this — echoing the fallback back
   * on save trips the server's marketplace placeholder gate.
   */
  rawTitle?: string;
  createdAt: string;
  visibility: string;
  mediaUrl: string | null;
  mediaKind: 'image' | 'video' | null;
  mediaItems?: ShowcaseMediaItem[];
  description?: string;
  prompt?: string;
  body?: string;
  category?: ShowcaseFeedItem['category'];
  postFormat?: ShowcaseFeedItem['postFormat'];
  sourceLabel?: string;
  publicPath?: string | null;
  ownerPath?: string;
  bundle: OwnerPostBundleSummary | null;
  archivedAt?: string | null;
  /**
   * Set when the owner deleted the post while it had buyers: it is kept for
   * them, and the server refuses to edit or restore it (409 POST_DELETED).
   */
  tombstonedAt?: string | null;
  generationId?: string | null;
  sourceTool?: string | null;
  sourceToolSlug?: string | null;
  sourceTools?: SourceToolSelection[];
  commentCount: number;
  /**
   * Lifetime views, counted while the post was public. Left out for a post the
   * public cannot see whatever its visibility says (hidden by review, flagged,
   * or deleted and kept for its recipe's holders), whose count nobody is shown.
   */
  viewCount?: number;
  /** A project's shots, in play order: the owner's by-id read alone sends them. */
  projectShots?: ShowcaseMediaItem[];
}

export interface OwnerPostsResponse {
  success: boolean;
  posts: OwnerPostListItem[];
  pageInfo?: {
    hasMore: boolean;
    nextCursor?: string | null;
    limit: number | null;
    nextOffset: number | null;
    offset: number;
  };
  summary?: {
    earningsUsdCents: number;
    listingCount: number;
    /** Paid unlocks across every listing. */
    salesCount: number;
    /** Free unlocks across every listing. */
    freeUnlockCount: number;
  };
}

export interface CreatePostResponse {
  success: boolean;
  postId: string;
  visibility: 'public' | 'unlisted' | 'private';
  showcasePath: string | null;
  ownerPath: string | null;
  resourceBundlePath: string | null;
  message?: string;
  /**
   * Set by the composer, never the server: the publish ended as a private draft (409
   * `POST_SAVED_AS_DRAFT`), and `message` holds the server's words.
   */
  savedAsDraft?: boolean;
  /**
   * A creation's publish or save: the items the server put into its recipe
   * beside those sent (the exact prompt, the saved inputs it was asked for),
   * which the composer adopts into its own (servers from 2026-11-03).
   */
  recipeItemsAdded?: PostResourceItem[];
  /** Saved inputs asked for that are not in the recipe: a copy failed, or the creation shares none. */
  referencesNotCopied?: number;
  /**
   * Whether the post is covered as mature, which the content check or a creation marked mature on
   * its own post can decide for a creator who did not mark it. Absent from an older server.
   */
  isNsfw?: boolean;
}

/** The answer of a project's save (`PUT /api/posts/:postId/project`), as far as the app reads it. */
export interface SaveProjectResponse {
  success: boolean;
  postId: string;
  visibility: 'public' | 'unlisted' | 'private';
  isNsfw?: boolean;
}

export interface MobileCommerceSyncResponse {
  success: boolean;
  entitlement: 'credits' | 'marketplace_unlock' | 'post_resource_unlock';
  credits?: number | null;
  /**
   * The part of `credits` that can still buy creator resources (a post
   * resource unlock answers it): welcome and referral credits cannot.
   */
  marketplaceSpendableCredits?: number | null;
  referralBonusCredits?: number;
  alreadyProcessed?: boolean;
  assetId?: string;
  postId?: string;
  message?: string;
}

/**
 * The 402 a credit unlock answers (`ApiError.details`, code
 * `INSUFFICIENT_CREDITS`). The total can cover the price and still be refused,
 * because only `marketplaceSpendableCredits` of it can be spent.
 */
export interface InsufficientCreditsResponse {
  error: string;
  code: 'INSUFFICIENT_CREDITS';
  creditCost: number;
  remainingCredits: number | null;
  marketplaceSpendableCredits: number | null;
}

export type MobilePushPlatform = 'ios' | 'android';

export type MobileNotificationCategory = 'generation' | 'commerce' | 'social' | 'system';

export type MobileNotificationType =
  | 'generation_succeeded'
  | 'generation_failed'
  | 'credits_purchased'
  | 'referral_reward_earned'
  | 'referral_reward_reversed'
  | 'creator_payout_paid'
  | 'creator_payout_rejected'
  | 'purchases_restored'
  | 'marketplace_unlocked'
  | 'post_resource_unlocked'
  | 'creator_followed'
  | 'post_saved'
  | 'post_remixed'
  | 'post_shared'
  | 'support_reply'
  | 'support_update'
  | 'support_roadmap_shipped';

export interface MobileNotification {
  id: string;
  type: MobileNotificationType;
  category: MobileNotificationCategory;
  title: string;
  body: string;
  deepLink: string | null;
  objectType: string | null;
  objectId: string | null;
  eventCount: number;
  isRead: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MobileNotificationsResponse {
  success: boolean;
  notifications: MobileNotification[];
  unreadCount: number;
}

export interface MobilePushTokenRegistration {
  expoPushToken: string;
  platform: MobilePushPlatform;
  deviceId?: string | null;
  appVersion?: string | null;
}

export interface MobileNotificationPreferences {
  pushEnabled: boolean;
  generationEnabled: boolean;
  commerceEnabled: boolean;
  socialEnabled: boolean;
}

/**
 * What a purchase cost, from the purchase row and its order reference. Mirrors
 * ViewerUnlockPayment on the web side.
 */
export interface ViewerUnlockPayment {
  paidWith: 'credits' | 'cash' | 'free';
  /** Credits spent (credits), minor units such as paise or cents (cash), null (free). */
  paidAmountSubunits: number | null;
  /** 'INR' or 'USD' for cash; null for credits and free. */
  paidCurrency: string | null;
}

/**
 * An item in the buyer's unlock library. Mirrors ViewerUnlockItem on the web
 * side; `retired` and `tombstoned` mean the creator removed the unlock or the
 * whole post, which the buyer keeps regardless.
 */
export interface ViewerUnlockItem extends ViewerUnlockPayment {
  unlockId: string;
  bundleId: string | null;
  postId: string | null;
  title: string;
  previewText: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  purchasedAt: string;
  purchasePriceUsdCents: number;
  hasNewerRevision: boolean;
  retired: boolean;
  tombstoned: boolean;
  /** No bundle or post is left (the creator deleted their account); only the purchased version remains. */
  detached: boolean;
  /** The post is marked NSFW: its thumbnail stays covered until the buyer asks to see it. */
  isNsfw: boolean;
  post: {
    title: string;
    category: string;
    postFormat: string;
    /** The full original, a video's MP4 included; a thumbnail draws `previewUrl`. */
    mediaUrl: string | null;
    mediaKind: string | null;
    /** A small still (a video's poster), often a relative `/api/media` link. */
    previewUrl: string | null;
    previewThumbhash: string | null;
  } | null;
  creator: {
    username: string | null;
    displayName: string;
    avatarUrl: string | null;
  };
}

export interface ViewerUnlocksResponse {
  success: boolean;
  items: ViewerUnlockItem[];
  pageInfo: {
    total: number;
    hasMore: boolean;
    nextOffset: number | null;
    limit: number;
    offset: number;
  };
}

export interface ViewerUnlockRevision {
  revisionId: string;
  revisionNumber: number;
  createdAt: string;
  title: string;
  summary: string;
  previewText: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  resources: PostResourceBundleResources;
  mediaItems: ShowcaseMediaItem[];
}

export interface ViewerUnlockDetail extends ViewerUnlockPayment {
  unlockId: string;
  bundleId: string | null;
  postId: string | null;
  title: string;
  summary: string;
  previewText: string;
  accessMode: 'free' | 'paid';
  priceUsdCents: number;
  purchasePriceUsdCents: number;
  salesCount: number | null;
  /** Free unlocks; null when detached, like `salesCount`. */
  freeUnlockCount: number | null;
  purchasedAt: string;
  creatorDisplayName: string;
  resourceKinds: PostResourceKind[];
  currentResources: PostResourceBundleResources | null;
  purchasedRevision: ViewerUnlockRevision;
  hasNewerRevision: boolean;
  detached: boolean;
  retired: boolean;
  tombstoned: boolean;
  postVisibility: string | null;
  /** The post is marked NSFW: its cover stays covered until the buyer asks to see it. */
  isNsfw: boolean;
  /** The post page would open for this buyer: public or unlisted, live, and no block either way. */
  postReachable: boolean;
  /** `mediaPreviewUrl` is the first media item's still, the cover the detail draws. */
  post: (NonNullable<MarketplaceResource['post']> & { mediaPreviewUrl: string | null }) | null;
  mediaItems: ShowcaseMediaItem[];
  /** The post is a project: its prompts are named by their shots, whichever version is read. */
  isProject?: boolean;
}

export interface ViewerUnlockDetailResponse {
  success: boolean;
  unlock: ViewerUnlockDetail;
}
