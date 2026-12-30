// Define React Native development global
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { dismissRecipeUnlockedNotice, readRecipeUnlockedNotice } from '@/lib/recipe-unlocked-notice';
// How expo-router reads a path's query into a route's params (`getStateFromPath`).
import { parseQueryParams } from 'expo-router/build/fork/getStateFromPath-forks';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

function resolvePressableStyle(style: unknown) {
  return typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
}

const draftStorage = vi.hoisted(() => ({ getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: draftStorage }));

const routerState = vi.hoisted(() => ({
  push: vi.fn(),
  // A Remix tap's creator gives way to the link its start answers with.
  replace: vi.fn(),
}));

const authState = vi.hoisted(() => ({
  // Nullable: guests hold a backend identity but no registered account, and the
  // guest generation case below asserts that distinction.
  user: null as { id: string; email: string } | null,
  // Generating keys off the backend identity, not registration, so guests can
  // spend the credits they bought. For a registered user the two are the same.
  identityUserId: 'user-123' as string | null,
  // A draft from a build that kept one for the whole phone is resumed only for
  // the session that saved it, judged by when that session signed in.
  session: null as { user: { id: string; last_sign_in_at?: string | null } } | null,
  isGuest: false,
  credits: 999,
  updateCredits: vi.fn(),
  refreshProfile: vi.fn(async () => undefined),
  // Never rejects, and mints nothing while the guest already keeps a ticket (lib/auth.tsx).
  ensureGuestMergeTicket: vi.fn(async () => undefined),
  api: {
    enhancePrompt: vi.fn(),
    // Every run starts here, as in the app (catalog schema 3); the per-kind starts below
    // answer 410 on the server now, and the screen never calls them.
    startGeneration: vi.fn(),
    startImageGeneration: vi.fn(),
    startVideoGeneration: vi.fn(),
    startMotionGeneration: vi.fn(),
    getImageGeneration: vi.fn(),
    getVideoGeneration: vi.fn(),
    getMotionGeneration: vi.fn(),
    // The account's notification settings, read once a poll needs to know
    // whether a completion push can wake it.
    getMobileNotificationPreferences: vi.fn(),
    quoteGenerationModel: vi.fn(),
    // The model list's prices, asked for together once its sheet is at rest.
    quoteGenerationModels: vi.fn(),
    getRemixSourceBundle: vi.fn(),
    // The free recipe a remix link's post keeps its remix behind, taken by the restore.
    unlockFreeBundle: vi.fn(),
    // The remix source row's post, read when a link names it by id alone.
    getShowcasePost: vi.fn(),
    createMediaReadUrl: vi.fn(),
    createSeedanceAsset: vi.fn(),
    getSeedanceAsset: vi.fn(),
    reportGeneration: vi.fn(),
    // The result pane's publish card on a two-pane window: the creation, the account's name, the post.
    getGenerationDetails: vi.fn(),
    getProfile: vi.fn(),
    publishGeneration: vi.fn(),
  },
}));

const EMPTY_MISSING_IDS = vi.hoisted(() => [] as string[]);
// The model ids the screen last asked the catalog hook to load.
const catalogHookCalls = vi.hoisted(() => ({ selectedIds: [] as string[] }));
const catalogState = vi.hoisted(() => ({
  catalog: null as unknown,
  // When set, what the hook's loadDetails answers, so a case can hold a model's details
  // back from `catalog` the way the screen meets a model first picked.
  loadDetails: null as null | ((ids: string[]) => Promise<unknown>),
  // When set, the picker's list, which can name models `catalog` has no details for.
  summaries: null as unknown[] | null,
  isLoading: false,
  // A stored catalog standing in while the network is asked for the current revision.
  isCheckingRevision: false,
  isUnavailable: false,
  error: null as Error | null,
  refetch: vi.fn(),
}));

const nativeAlertState = vi.hoisted(() => ({
  alert: vi.fn(),
}));

const keyboardState = vi.hoisted(() => ({
  dismiss: vi.fn(),
  // The prompt's @ menu follows the keyboard's frame from these events.
  listeners: new Map<string, Set<(event: { endCoordinates: { screenY: number } }) => void>>(),
  addListener(name: string, listener: (event: { endCoordinates: { screenY: number } }) => void) {
    const forName = keyboardState.listeners.get(name) ?? new Set();
    forName.add(listener);
    keyboardState.listeners.set(name, forName);
    return { remove: () => forName.delete(listener) };
  },
  emit(name: string, screenY: number) {
    keyboardState.listeners.get(name)?.forEach((listener) => listener({ endCoordinates: { screenY } }));
  },
}));

// The phone's text size (Settings → Display → Text Size); 1 unless a case sets it. The window is a
// phone's, 390 × 844, unless a case sets another (a foldable's or a tablet's).
const windowState = vi.hoisted(() => ({ fontScale: 1, width: 390, height: 844 }));

// What the screen says to VoiceOver and TalkBack (`announceQueued`), heard by the cases on two panes.
const announcementState = vi.hoisted(() => ({ announce: vi.fn() }));
vi.mock('@/lib/accessibility-announcement', () => ({ announceQueued: announcementState.announce }));

// Android's back key, as the screen's own surfaces claim it.
const backHandlerState = vi.hoisted(() => ({
  listeners: new Set<() => boolean>(),
}));

// Timed animations end at once unless a case holds them, to look at a sheet
// while it is still leaving; `finishAnimations` then delivers their ends.
const animatedState = vi.hoisted(() => ({
  hold: false,
  pending: [] as Array<(result: { finished: boolean }) => void>,
}));

function finishAnimations() {
  for (const done of animatedState.pending.splice(0)) done({ finished: true });
}

// Permission to send prompts and media to AI services is its own module's job
// (`__tests__/ai-data-consent.test.ts`). Here it answers yes unless a case says
// otherwise, and the cases check that the screen asks before anything is sent.
const aiDataConsentState = vi.hoisted(() => ({
  ensure: vi.fn(async (_maker?: string | null) => true),
}));

vi.mock('@/lib/ai-data-consent', () => ({
  aiMakerOfModel: (model: { id: string; maker?: string } | null) => (
    model?.maker ?? (model?.id.startsWith('muse-') ? 'Meta' : null)
  ),
  ensureAiDataConsent: aiDataConsentState.ensure,
}));

vi.mock('expo-router', () => ({
  router: routerState,
}));

// The publish card beside a result runs while the screen is in focus (`useFocusEffect`); cases
// move the focus with `screenFocus`.
vi.mock('@/lib/navigation-hooks', async () => {
  const focus = await import('./mocks/screen-focus');
  return { useFocusEffect: focus.useFocusEffect, useIsFocused: focus.useIsFocused };
});

vi.mock('expo-haptics', () => ({
  notificationAsync: vi.fn(() => Promise.resolve()),
  NotificationFeedbackType: {
    Success: 'success',
    Error: 'error',
  },
}));

vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Alert: nativeAlertState,
  Animated: {
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
    Value: class {
      constructor(public value: number) {}

      setValue(next: number) {
        this.value = next;
      }

      // A switch row (`ToggleRow`, on the result pane's publish card) stops its thumb before moving it.
      stopAnimation() {}

      interpolate(config: unknown) {
        return { interpolate: config };
      }
    },
    add: (a: unknown, b: unknown) => ({ add: [a, b] }),
    multiply: (a: unknown, b: unknown) => ({ multiply: [a, b] }),
    timing: () => ({
      start: (done?: (result: { finished: boolean }) => void) => {
        if (!done) return;
        if (animatedState.hold) animatedState.pending.push(done);
        else done({ finished: true });
      },
      stop: () => undefined,
    }),
    spring: () => ({
      start: (done?: (result: { finished: boolean }) => void) => done?.({ finished: true }),
      stop: () => undefined,
    }),
  },
  BackHandler: {
    addEventListener: (_name: string, listener: () => boolean) => {
      backHandlerState.listeners.add(listener);
      return { remove: () => backHandlerState.listeners.delete(listener) };
    },
  },
  Easing: { in: (fn: unknown) => fn, out: (fn: unknown) => fn, cubic: 'cubic' },
  Keyboard: keyboardState,
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  Platform: {
    OS: 'ios',
    select: (obj: Record<string, unknown>) => obj.ios || obj.default,
  },
  Pressable: ({ children, style, ...props }: MockProps) =>
    React.createElement('pressable', {
      ...props,
      style: resolvePressableStyle(style),
    }, children),
  Modal: ({ children, visible, ...props }: MockProps) =>
    visible ? React.createElement('modal', props, children) : null,
  PanResponder: {
    create: vi.fn(() => ({ panHandlers: {} })),
  },
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scrollview', props, children),
  // The result pane's edge beside the page (a tablet held sideways).
  StyleSheet: { hairlineWidth: 0.5 },
  Switch: (props: MockProps) => React.createElement('switch', props),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: (props: MockProps) => React.createElement(followingTextInput.on ? FollowingTextInput : 'textinput', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: windowState.width, height: windowState.height, scale: 1, fontScale: windowState.fontScale }),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: MockProps) =>
    React.createElement('linear-gradient', props, children),
}));

vi.mock('lucide-react-native', () => ({
  ArrowLeft: (props: MockProps) => React.createElement('glyph-icon', props),
  BellRing: (props: MockProps) => React.createElement('bell-ring-icon', props),
  ChevronLeft: (props: MockProps) => React.createElement('glyph-icon', props),
  Share: (props: MockProps) => React.createElement('glyph-icon', props),
  Share2: (props: MockProps) => React.createElement('glyph-icon', props),
  AudioLines: (props: MockProps) => React.createElement('audio-lines-icon', props),
  Check: (props: MockProps) => React.createElement('check-icon', props),
  ChevronDown: (props: MockProps) => React.createElement('chevron-down-icon', props),
  ChevronUp: (props: MockProps) => React.createElement('chevron-up-icon', props),
  ChevronRight: (props: MockProps) => React.createElement('chevron-right-icon', props),
  Expand: (props: MockProps) => React.createElement('expand-icon', props),
  Globe2: (props: MockProps) => React.createElement('globe-icon', props),
  ImageIcon: (props: MockProps) => React.createElement('image-icon', props),
  Music: (props: MockProps) => React.createElement('music-icon', props),
  GripHorizontal: (props: MockProps) => React.createElement('grip-horizontal-icon', props),
  Image: (props: MockProps) => React.createElement('image-icon', props),
  Layers: (props: MockProps) => React.createElement('layers-icon', props),
  Plus: (props: MockProps) => React.createElement('plus-icon', props),
  Play: (props: MockProps) => React.createElement('play-icon', props),
  RefreshCw: (props: MockProps) => React.createElement('refresh-icon', props),
  Search: (props: MockProps) => React.createElement('search-icon', props),
  Sparkles: (props: MockProps) => React.createElement('sparkles-icon', props),
  Settings2: (props: MockProps) => React.createElement('settings-icon', props),
  Trash2: (props: MockProps) => React.createElement('trash-icon', props),
  Video: (props: MockProps) => React.createElement('video-icon', props),
  Wand2: (props: MockProps) => React.createElement('wand-icon', props),
  X: (props: MockProps) => React.createElement('x-icon', props),
}));

vi.mock('@/components/media-preview', () => ({
  MediaPreview: (props: MockProps) => React.createElement('media-preview', props),
  StableMediaImage: (props: MockProps) => React.createElement('stable-media-image', props),
}));

// The real @/lib/media imports the expo pickers, whose native core does not
// resolve under vitest — stub them so importOriginal below can load the module.
vi.mock('expo-document-picker', () => ({ getDocumentAsync: vi.fn() }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
// The real @/lib/onboarding takes its event ids from expo-crypto, which has the
// same native core.
vi.mock('expo-crypto', () => ({ randomUUID: () => 'onboarding-event-id' }));

// Reduce Motion as the phone reports it; a test flips it and puts it back.
const motionState = vi.hoisted(() => ({ reduced: false }));
vi.mock('@/lib/motion', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/motion')>()),
  useReducedMotion: () => motionState.reduced,
}));

vi.mock('@/lib/media', async (importOriginal) => ({
  // Pure helpers (assetDurationSeconds, duration-limit predicates) stay real;
  // only the picker/upload side effects are stubbed.
  ...(await importOriginal<typeof import('../lib/media')>()),
  pickAudioDocument: vi.fn(),
  pickMedia: vi.fn(),
  pickMediaList: vi.fn(),
  uploadPickedMedia: vi.fn(),
}));

// A picked track's length is read by an expo-video player, whose native core does not resolve under vitest.
vi.mock('@/lib/media-file-length', () => ({ readMediaFileLength: vi.fn() }));

vi.mock('@/lib/auth', () => ({
  useAuth: () => authState,
}));

const notificationsMock = vi.hoisted(() => ({ registerForMobilePushNotifications: vi.fn() }));
vi.mock('@/lib/notifications', () => notificationsMock);

// Reference links are dated against the storage origin, so the suite fixes one.
vi.mock('@/lib/env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/env')>();
  return { ...actual, env: { ...actual.env, supabaseUrl: 'https://project.supabase.co' } };
});

const loadCatalogDetails = async (ids: string[]) => (catalogState.loadDetails ? catalogState.loadDetails(ids) : catalogState.catalog);

vi.mock('@/lib/use-generation-model-catalog', () => ({
  useGenerationModelCatalog: (_api: unknown, options: { selectedIds?: string[] } = {}) => {
    catalogHookCalls.selectedIds = options.selectedIds ?? [];
    return { ...catalogState, loadDetails: loadCatalogDetails, summaries: catalogState.summaries ?? (catalogState.catalog as {models?: unknown[]} | null)?.models ?? [], missingIds: EMPTY_MISSING_IDS, isLoadingModels: false };
  },
}));

import { AppState, PanResponder } from 'react-native';
import * as Haptics from 'expo-haptics';
import { createDefaultCreationDraft } from '../lib/media-creation-view-model';
import { normalizeCreationDraftForCatalog } from '../lib/generation-model-draft';
import { MediaCreationScreen } from '../components/media-creation-screen';
import { OverlayHost } from '../components/overlay-host';
import { SkeletonBone } from '../components/skeleton';
import { PUSH_OFFER_STORAGE_KEY, resetPushOffersForTests } from '../lib/push-prompt';
import { readCreatorSession, resetCreatorSessionForTests } from '../lib/creator-session-diagnostics';
import { pickAudioDocument, pickMedia, pickMediaList, uploadPickedMedia, type UploadedMedia } from '../lib/media';
import { readMediaFileLength } from '../lib/media-file-length';
import { UploadCancelledError } from '../lib/upload-file';
import { createPublishedDefaultsCatalog, createRemixRestoreCatalog, createTestGenerationModelCatalog, remoteImageModel, seedance15ProModel, seedance2MiniAtRelease, seedance2MiniModel, veo31Model } from './fixtures/generation-model-catalog';
import { catalogV2 } from './generation-model-catalog-v2-fixtures';
import type { CatalogInputMode, CatalogInputSlot, GenerationModelCatalog, GenerationModelDescriptor } from '../lib/generation-model-catalog';
import { creationDraftStorageKey, ordinaryDraftScope, remixDraftScope } from '../lib/creation-draft-resume';
import { buildImmersiveShowcaseItems } from '../lib/immersive-preview-view-model';
import { REMIX_LAUNCH_PARAM, launchShowcaseRemix } from '../lib/remix-start';
import type { ShowcaseFeedItem } from '../lib/types';
import { activeGenerationRecordStorageKey } from '../lib/active-generation-record';
import type { ModelCatalogKind, ModelCatalogSummary } from '../lib/model-catalog/protocol';
import { PrimaryButton, SecondaryButton } from '../components/ui';
import { registerActionSheetPresenter, type ActionSheetRequest } from '../lib/action-sheet';
import { resetEnhanceWriterChoiceForTests } from '../lib/enhance-writer-choice';
import { ApiError } from '../lib/api-client';
import { normalizeAuthReturnTo } from '../lib/auth-navigation';
import { appTheme } from '../lib/theme';
import whatsNewContract from '../../contracts/whats-new-models-v1.json';
import subjectsContract from '../../contracts/model-catalog-subjects-mode-v1.json';
import liveCatalog from './fixtures/live-catalog-descriptors.json';
import productionMotion from '../../contracts/production-motion-descriptors-v1.json';
import { parseModelCatalogDetail } from '../lib/generation-model-catalog';
import { forgetQuotedCosts } from '../lib/quote-memo';
import { KeyboardAvoidingArea } from '../components/keyboard-aware';
import { createResultFrameOverCard, createResultMediaHeight, createResultMediaHeightOverCard, createResultMediaHeightOverMeasuredCard } from '../lib/create-pane-layout';
import { startCreationCardDraft } from '../lib/creation-publish-card';
import { PostVisibilitySheet } from '../components/post-visibility-sheet';
import { FollowingTextInput, followingTextInput } from './mocks/following-text-input';
import { screenFocus } from './mocks/screen-focus';
import { buildPublishGenerationPostPayload } from '../lib/post-new-view-model';
import type { GenerationListItem } from '../lib/types';
import { readableColumnInset } from '../lib/readable-column';
import { SideInsetsContext } from '../lib/side-insets-context';
import { windowClassFor } from '../lib/window-class';

const referenceModeIs = (value: 'frames' | 'elements') => [{ source: 'setting' as const, key: 'referenceMode', operator: 'equals' as const, value }];
const frameSlots: CatalogInputSlot[] = [
  { key: 'startFrame', kind: 'image', role: 'startFrame', label: 'Start frame', min: 0, max: 1 },
  { key: 'endFrame', kind: 'image', role: 'endFrame', label: 'End frame', min: 0, max: 1 },
];

/** Seedance 2's published input modes: frames, or reusable references, one per run. */
function seedanceInputModes(): CatalogInputMode[] {
  return [
    { key: 'frames', label: 'Frames', default: true, conditions: referenceModeIs('frames'), slots: frameSlots },
    {
      key: 'references',
      label: 'Reusable references',
      default: false,
      conditions: referenceModeIs('elements'),
      slots: [
        { key: 'imageReferences', kind: 'image', role: 'reference', label: 'Reference images', min: 0, max: 5, supportsNaming: true },
        { key: 'videoReferences', kind: 'video', role: 'reference', label: 'Reference videos', min: 0, max: 3, durationMetadata: 'required', maxDurationSeconds: 15 },
        { key: 'audioReferences', kind: 'audio', role: 'reference', label: 'Reference audio', min: 0, max: 3, durationMetadata: 'optional', maxDurationSeconds: 15 },
      ],
    },
  ];
}

/**
 * Descriptors shaped as the production catalog publishes them (src/lib/generation-model-catalog.ts),
 * with input modes, for the cases about what a run sends.
 */
function parityImageModel(id: string, displayName: string, maxImages: number): GenerationModelDescriptor {
  return {
    id,
    kind: 'image',
    displayName,
    description: `${displayName} test descriptor`,
    badge: null,
    recommended: false,
    sortOrder: 0,
    minClientSchemaVersion: 1,
    controls: [
      { key: 'aspectRatio', label: 'Aspect ratio', type: 'choice', presentation: 'chips', defaultValue: '4:5', options: [{ value: '4:5', label: '4:5' }, { value: '1:1', label: '1:1' }] },
      { key: 'resolution', label: 'Resolution', type: 'choice', presentation: 'chips', defaultValue: '1K', options: [{ value: '1K', label: '1K' }] },
    ],
    capabilities: { multiShot: false, sound: false, fixedLens: false, googleSearch: false, outputFormat: false },
    inputs: { imageReferences: maxImages > 0 ? { max: maxImages, supportsNaming: true } : null, videoReferences: null, audioReferences: null, startFrame: false, endFrame: false },
    availability: { web: true, mobile: true },
    inputModes: maxImages > 0
      ? [{ key: 'references', label: 'Reference images', default: true, slots: [{ key: 'imageReferences', kind: 'image', role: 'reference', label: 'Reference images', min: 0, max: maxImages, supportsNaming: true }] }]
      : [{ key: 'prompt-only', label: 'Prompt only', default: true, slots: [] }],
    inputConstraints: [],
  };
}

/** Kling 3.0 as published: frames, and named video elements in a mode of their own beside them. */
function parityKlingVideo(): GenerationModelDescriptor {
  return {
    id: 'kling-3.0-video',
    kind: 'video',
    displayName: 'Kling 3.0 Cinematic',
    description: 'Kling 3.0 test descriptor',
    badge: null,
    recommended: true,
    sortOrder: 0,
    minClientSchemaVersion: 1,
    controls: [
      { key: 'aspectRatio', label: 'Aspect ratio', type: 'choice', presentation: 'chips', defaultValue: '16:9', options: [{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }] },
      { key: 'mode', label: 'Quality mode', type: 'choice', presentation: 'chips', defaultValue: 'std', options: [{ value: 'std', label: 'Standard' }, { value: 'pro', label: 'Pro' }] },
      { key: 'duration', label: 'Duration', type: 'integer', presentation: 'stepper', defaultValue: 5, min: 3, max: 15, step: 1, unit: 'seconds' },
      { key: 'sound', label: 'Sound', type: 'boolean', presentation: 'toggle', defaultValue: false },
      { key: 'isMultiShot', label: 'Multi-shot', type: 'boolean', presentation: 'toggle', defaultValue: false },
    ],
    capabilities: { multiShot: true, sound: true, fixedLens: false, googleSearch: false, outputFormat: false },
    inputs: { imageReferences: null, videoReferences: { max: 3 }, audioReferences: null, startFrame: true, endFrame: true, combineFramesWithReferences: false },
    availability: { web: true, mobile: true },
    inputModes: [
      { key: 'frames', label: 'Frames', default: true, conditions: referenceModeIs('frames'), slots: frameSlots },
      {
        key: 'video-elements',
        label: 'Video elements',
        default: false,
        slots: [{ key: 'videoElements', kind: 'video', role: 'reference', label: 'Video elements', min: 0, max: 3, supportsNaming: true, durationMetadata: 'optional' }],
      },
    ],
    inputConstraints: [],
  };
}

function paritySeedanceVideo(): GenerationModelDescriptor {
  return {
    ...parityKlingVideo(),
    id: 'seedance-2',
    displayName: 'Seedance 2',
    recommended: false,
    controls: [
      { key: 'aspectRatio', label: 'Aspect ratio', type: 'choice', presentation: 'chips', defaultValue: '16:9', options: [{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }] },
      { key: 'duration', label: 'Duration', type: 'integer', presentation: 'stepper', defaultValue: 5, min: 4, max: 15, step: 1, unit: 'seconds' },
      { key: 'referenceMode', label: 'Input mode', type: 'choice', presentation: 'chips', defaultValue: 'frames', options: [{ value: 'frames', label: 'Frames' }, { value: 'elements', label: 'References' }] },
    ],
    capabilities: { multiShot: false, sound: false, fixedLens: false, googleSearch: false, outputFormat: false },
    inputs: { imageReferences: { max: 5, supportsNaming: true }, videoReferences: { max: 3 }, audioReferences: { max: 3 }, startFrame: true, endFrame: true, combineFramesWithReferences: false },
    inputModes: seedanceInputModes(),
  };
}

/** Seedance 1.5 Pro as published: frames, or two reference pictures, and no clip. */
function paritySeedanceOneFive(): GenerationModelDescriptor {
  return {
    ...paritySeedanceVideo(),
    id: 'seedance-1.5-pro',
    displayName: 'Seedance 1.5 Pro',
    inputs: { imageReferences: { max: 2, supportsNaming: true }, videoReferences: null, audioReferences: null, startFrame: true, endFrame: true, combineFramesWithReferences: false },
    inputModes: [
      { key: 'frames', label: 'Frames', default: true, conditions: referenceModeIs('frames'), slots: frameSlots },
      {
        key: 'references',
        label: 'Reusable references',
        default: false,
        conditions: referenceModeIs('elements'),
        slots: [{ key: 'imageReferences', kind: 'image', role: 'reference', label: 'Reference images', min: 0, max: 2, supportsNaming: true }],
      },
    ],
  };
}

/** Kling O3 as published: a start frame, reference pictures, or named subjects, one shape per run. */
function parityKlingO3(): GenerationModelDescriptor {
  return {
    ...parityKlingVideo(),
    id: 'kling-o3',
    displayName: 'Kling O3',
    recommended: false,
    controls: [
      ...parityKlingVideo().controls.filter((control) => control.key !== 'mode'),
      { key: 'referenceMode', label: 'Input mode', type: 'choice', presentation: 'chips', defaultValue: 'frames', options: [{ value: 'frames', label: 'Frames' }, { value: 'elements', label: 'References' }] },
    ],
    inputs: { imageReferences: { max: 7, supportsNaming: true }, videoReferences: null, audioReferences: null, startFrame: true, endFrame: false, combineFramesWithReferences: false },
    inputModes: [
      { key: 'frames', label: 'Frames', default: true, conditions: referenceModeIs('frames'), slots: [frameSlots[0]] },
      {
        key: 'references',
        label: 'Reusable references',
        default: false,
        conditions: referenceModeIs('elements'),
        slots: [{ key: 'imageReferences', kind: 'image', role: 'reference', label: 'Reference images', min: 0, max: 7, supportsNaming: true, maxNamed: 3 }],
      },
      subjectsContract.inputMode as CatalogInputMode,
    ],
  };
}

/** Wan 2.7 as production published it in revision pixverse-mobile-20261008. */
function liveWan27(): GenerationModelDescriptor {
  return parseModelCatalogDetail(liveCatalog.models.find((model) => model.id === 'wan-2.7'));
}

function parityMotionModel(): GenerationModelDescriptor {
  return {
    id: 'kling-3.0',
    kind: 'motion',
    displayName: 'Kling 3.0',
    description: 'Kling 3.0 motion test descriptor',
    badge: null,
    recommended: true,
    sortOrder: 0,
    minClientSchemaVersion: 1,
    controls: [
      { key: 'resolution', label: 'Resolution', type: 'choice', presentation: 'chips', defaultValue: '720p', options: [{ value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }] },
      { key: 'duration', label: 'Duration', type: 'integer', presentation: 'stepper', defaultValue: 10, min: 1, max: 30, step: 1, unit: 'seconds' },
    ],
    capabilities: { multiShot: false, sound: false, fixedLens: false, googleSearch: false, outputFormat: false },
    inputs: { imageReferences: null, videoReferences: { max: 1 }, audioReferences: null, startFrame: false, endFrame: false },
    availability: { web: true, mobile: true },
    inputModes: [{
      key: 'motion-inputs',
      label: 'Motion inputs',
      default: true,
      slots: [
        { key: 'characterImage', kind: 'image', role: 'reference', label: 'Character image', min: 1, max: 1 },
        { key: 'referenceVideo', kind: 'video', role: 'reference', label: 'Reference video', min: 1, max: 1, durationMetadata: 'optional', maxDurationSeconds: 30 },
      ],
    }],
    inputConstraints: [],
  };
}

function parityCatalog(models: GenerationModelDescriptor[]): GenerationModelCatalog {
  const first = (kind: GenerationModelDescriptor['kind']) => models.find((model) => model.kind === kind)?.id ?? null;
  return { schemaVersion: 3, revision: 'parity-rev', defaults: { image: first('image'), video: first('video'), motion: first('motion') }, models };
}

/** A quote that prices the request it is given and hands its settings back, as the server's does. */
function quoteEchoingSettings(costCredits = 8) {
  authState.api.quoteGenerationModel.mockImplementation(async (request: { modelId: string; catalogRevision: string; settings: Record<string, unknown> }) => ({
    modelId: request.modelId,
    catalogRevision: request.catalogRevision,
    normalizedSettings: request.settings,
    costCredits,
  }));
}

/**
 * A quote that prices the request and hands no settings back. The screen keeps only a quote's price,
 * so a run's settings come from the draft: one read back from this answer would go out at the
 * model's defaults.
 */
function quoteAnsweringOnlyItsPrice(costCredits = 8) {
  authState.api.quoteGenerationModel.mockImplementation(async (request: { modelId: string; catalogRevision: string }) => ({
    modelId: request.modelId,
    catalogRevision: request.catalogRevision,
    normalizedSettings: {},
    costCredits,
  }));
}

/** A reference the creator uploaded: staged under their own path, named after its file. */
function stagedMedia(id: string, kind: 'image' | 'video' | 'audio' = 'image', extra: Record<string, unknown> = {}) {
  const extension = kind === 'image' ? 'png' : kind === 'video' ? 'mp4' : 'mp3';
  return {
    id,
    kind,
    url: `https://cdn.example.com/${id}.${extension}`,
    storagePath: `uploads/user-123/${id}.${extension}`,
    fileName: `${id}.${extension}`,
    displayName: id.charAt(0).toUpperCase() + id.slice(1),
    handle: `@${id}`,
    durationSeconds: kind === 'image' ? null : 4,
    sourceGenerationId: null,
    ...extra,
  };
}

const mountedTrees: renderer.ReactTestRenderer[] = [];
const createRenderer = renderer.create.bind(renderer);

/**
 * The screen invalidates the create ring's in-flight count when a run starts,
 * so it now calls `useQueryClient` and needs a provider. Supplied here, once,
 * rather than at the sixty-odd render sites below — and with a real client
 * rather than a module mock, so the screen meets the same react-query it does
 * in the app. The provider renders only its children, so the serialized tree
 * these cases assert on is unchanged.
 */
const testQueryClient = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});

const withClient = (element: React.ReactElement) => (
  <QueryClientProvider client={testQueryClient}>{element}</QueryClientProvider>
);

vi.spyOn(renderer, 'create').mockImplementation((...args: Parameters<typeof renderer.create>) => {
  const [element, ...rest] = args;
  const tree = createRenderer(withClient(element as React.ReactElement), ...rest);
  // `update` replaces the root outright, so it would drop the provider and
  // throw on the next render. Two cases re-render to prove a catalog refresh
  // does not crash the screen, which is exactly where that would bite.
  const update = tree.update.bind(tree);
  tree.update = (next: React.ReactElement) => update(withClient(next));
  mountedTrees.push(tree);
  return tree;
});

// Push is already on unless a case says otherwise, so the notifications offer
// stays out of the cases that are not about it. The client above is shared, so
// the device's push state is dropped between cases too.
beforeEach(() => {
  // Prices the creators remember for this launch (`lib/quote-memo.ts`): each case is priced afresh.
  forgetQuotedCosts();
  notificationsMock.registerForMobilePushNotifications
    .mockReset()
    .mockResolvedValue({ status: 'registered', expoPushToken: 'ExponentPushToken[test]' });
  resetPushOffersForTests();
  testQueryClient.removeQueries({ queryKey: ['mobile-push-registration'] });
  // A remix whose link names its post by id alone reads it for its row. Unless a
  // case says otherwise the post cannot be read, so the row stays the plain one.
  testQueryClient.removeQueries({ queryKey: ['showcase-post'] });
  authState.api.getShowcasePost.mockReset().mockRejectedValue(new ApiError('Post not found.', 404));
  // The publish card of a two-pane window reads the creation and the profile. Unless a case says
  // otherwise the creation cannot be read, so the pane keeps Post to feed.
  testQueryClient.removeQueries({ queryKey: ['post-new-generations'] });
  testQueryClient.removeQueries({ queryKey: ['profile'] });
  authState.api.getGenerationDetails.mockReset().mockRejectedValue(new ApiError('Creation not found.', 404));
  authState.api.getProfile.mockReset().mockResolvedValue({ id: 'user-123', username: 'creator', displayName: 'Creator' });
  authState.api.publishGeneration.mockReset();
  windowState.fontScale = 1;
  windowState.width = 390;
  windowState.height = 844;
  announcementState.announce.mockReset();
  followingTextInput.reset();
});

function collectText(root: renderer.ReactTestInstance) {
  const textFromChildren = (children: unknown): string | null => {
    if (typeof children === 'string' || typeof children === 'number') return String(children);
    if (Array.isArray(children)) {
      const text = children
        .map((child) => textFromChildren(child))
        .filter((child): child is string => Boolean(child))
        .join('');
      return text || null;
    }
    return null;
  };

  return root
    .findAll((node) => String(node.type) === 'text')
    .map((node) => textFromChildren(node.props.children))
    .filter((text): text is string => Boolean(text));
}

function findPressableByText(root: renderer.ReactTestInstance, text: string) {
  const textInstances = root.findAllByProps({ children: text });
  for (const textInstance of textInstances) {
    let current: renderer.ReactTestInstance | null = textInstance;
    while (current && String(current.type) !== 'pressable') {
      current = current.parent;
    }
    if (current) return current;
  }
  throw new Error(`No pressable containing text "${text}" was found`);
}

function findPressableByLabelPrefix(root: renderer.ReactTestInstance, prefix: string) {
  return root.find((node) => (
    String(node.type) === 'pressable'
    && typeof node.props.accessibilityLabel === 'string'
    && node.props.accessibilityLabel.startsWith(prefix)
  ));
}

/** The name field of the open details sheet, a reference's or a subject's, whatever it is called by now. */
function shownNameField(tree: renderer.ReactTestRenderer) {
  return tree.root.find((node) => (
    String(node.type) === 'textinput' && /^(?:Reference|Subject) name for /.test(String(node.props.accessibilityLabel))
  ));
}

/** Types on the end of the name field a key at a time, as on a phone: each key goes after what the field shows by then. */
function typeOnName(tree: renderer.ReactTestRenderer, keys: string) {
  for (const key of keys) {
    const { value, onChangeText } = shownNameField(tree).props;
    renderer.act(() => { onChangeText(`${value}${key}`); });
  }
}

/** The action sheets the test's screen asks for, in order; the app's host is not mounted here. */
function captureActionSheets() {
  const sheets: ActionSheetRequest[] = [];
  onTestFinished(registerActionSheetPresenter((request) => { sheets.push(request); }));
  return sheets;
}

/** A sheet's rows as the creator reads them: the kind, its count, and whether it is greyed out. */
function sheetRows(sheet: ActionSheetRequest) {
  return sheet.actions.map((action) => [action.label, action.detail, Boolean(action.disabled)]);
}

const pickedImage = (fileName: string, fileSize = 2048) => ({ uri: `file:///${fileName}`, fileName, mimeType: 'image/png', fileSize });
const uploaded = (fileName: string, extra: Partial<UploadedMedia> = {}): UploadedMedia => ({
  signedUrl: `https://cdn.example.com/${fileName}`,
  storagePath: `uploads/user-123/${fileName}`,
  mimeType: 'image/png',
  fileName,
  kind: 'image',
  durationSeconds: null,
  sizeBytes: 2048,
  ...extra,
});

/** A layout event, as Fabric sends one to a rail's scroller or item. */
const layoutAt = (x: number, width = 72) => ({ nativeEvent: { layout: { x, y: 0, width, height: 72 } } });

/**
 * A reference rail's scroller with a stand-in native side: what the rail asks it to scroll to.
 * Pass `options` to the renderer, then lay the scroller out at a width.
 */
function railScroller(testID: string) {
  const scrollTo = vi.fn();
  const find = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'scrollview' && node.props.testID === testID);
  return {
    scrollTo,
    find,
    options: {
      createNodeMock: (element: React.ReactElement) => ((element.props as { testID?: string }).testID === testID ? { scrollTo } : null),
    } satisfies Parameters<typeof renderer.create>[1],
    layOut: (tree: renderer.ReactTestRenderer, width: number) => {
      renderer.act(() => { find(tree).props.onLayout(layoutAt(0, width)); });
    },
    endInset: (tree: renderer.ReactTestRenderer) => find(tree).props.contentContainerStyle.paddingRight as number,
  };
}

describe('MediaCreationScreen Phase 3 create workspace', () => {
  afterEach(() => {
    renderer.act(() => {
      for (const tree of mountedTrees.splice(0)) tree.unmount();
    });
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  beforeEach(() => {
    draftStorage.getItem.mockReset().mockResolvedValue(null);
    draftStorage.setItem.mockReset().mockResolvedValue(undefined);
    draftStorage.removeItem.mockReset().mockResolvedValue(undefined);
    routerState.push.mockClear();
    routerState.replace.mockClear();
    resetCreatorSessionForTests();
    authState.updateCredits.mockClear();
    authState.refreshProfile.mockClear();
    authState.ensureGuestMergeTicket.mockClear();
    authState.credits = 999;
    authState.user = { id: 'user-123', email: 'creator@example.com' };
    authState.identityUserId = 'user-123';
    authState.session = null;
    authState.isGuest = false;
    authState.api.startGeneration = vi.fn();
    authState.api.startImageGeneration.mockReset();
    authState.api.getImageGeneration.mockReset();
    authState.api.startVideoGeneration.mockReset();
    authState.api.getVideoGeneration.mockReset();
    authState.api.startMotionGeneration.mockReset();
    authState.api.getMotionGeneration.mockReset();
    authState.api.quoteGenerationModel.mockReset();
    authState.api.quoteGenerationModels.mockReset().mockResolvedValue({ quotes: [] });
    authState.api.getRemixSourceBundle.mockReset();
    authState.api.createMediaReadUrl.mockReset();
    authState.api.createSeedanceAsset.mockReset();
    authState.api.getSeedanceAsset.mockReset();
    authState.api.reportGeneration.mockReset();
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'nano-banana-2',
      catalogRevision: 'test-catalog-rev',
      normalizedSettings: { aspectRatio: '4:5', resolution: '1K' },
      costCredits: 8,
    });
    catalogState.catalog = createTestGenerationModelCatalog();
    catalogState.loadDetails = null;
    catalogState.summaries = null;
    catalogState.isLoading = false;
    catalogState.isCheckingRevision = false;
    catalogState.isUnavailable = false;
    catalogState.error = null;
    catalogState.refetch.mockReset();
    EMPTY_MISSING_IDS.length = 0;
    catalogHookCalls.selectedIds = [];
    nativeAlertState.alert.mockReset();
    keyboardState.dismiss.mockReset();
    backHandlerState.listeners.clear();
    animatedState.hold = false;
    animatedState.pending.length = 0;
    aiDataConsentState.ensure.mockReset().mockResolvedValue(true);
    vi.mocked(pickAudioDocument).mockReset();
    vi.mocked(pickMedia).mockReset();
    vi.mocked(pickMediaList).mockReset();
    vi.mocked(uploadPickedMedia).mockReset();
    // A track whose length the phone cannot read, unless a case says otherwise.
    vi.mocked(readMediaFileLength).mockReset().mockResolvedValue(null);
  });

  // No template is published (the catalog was empty on 2026-11-28), so the toolbar's Templates button
  // only ever opened "No templates yet": gone from all three creators (owner, 2026-11-28). The
  // template screens stay for links into them.
  it('offers no Templates button and no template authoring in the prompt toolbar', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
    });

    expect(collectText(tree!.root)).not.toContain('Templates');
    expect(collectText(tree!.root)).not.toContain('Create template');
    expect(collectText(tree!.root)).not.toContain('Publish template');
  });

  it('renders a schema-v1 model supplied only by the remote catalog', () => {
    catalogState.catalog = createTestGenerationModelCatalog([remoteImageModel]);
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Selected model').props.onPress();
    });

    expect(collectText(tree!.root)).toContain('Remote Image V1');
  });

  it('selects a remote-only model and applies its controls and reference limit', () => {
    catalogState.catalog = createTestGenerationModelCatalog([remoteImageModel]);
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Selected model').props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Remote Image V1').props.onPress();
    });

    const text = collectText(tree!.root);
    expect(text.some((item) => item.includes('2K · 2:3'))).toBe(true);
    expect(text).toContain('0 / 3');
    expect(text).toContain('Remote Image V1');
  });

  it('survives a catalog refresh that retires a selected remote-only model', () => {
    catalogState.catalog = createTestGenerationModelCatalog([remoteImageModel]);
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Selected model').props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Remote Image V1').props.onPress();
    });

    catalogState.catalog = createTestGenerationModelCatalog();
    EMPTY_MISSING_IDS.push(remoteImageModel.id);
    expect(() => {
      renderer.act(() => {
        tree!.update(<MediaCreationScreen initialTool="image" />);
      });
    }).not.toThrow();

    expect(collectText(tree!.root)).toContain('Choose another model');
    expect(collectText(tree!.root)).toContain('This model is no longer available. Your draft is saved; choose another model.');
  });

  it('waits for a debounced server quote before enabling generation', async () => {
    vi.useFakeTimers();
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Quote this image');
    });

    expect(findPressableByText(tree!.root, 'Calculating…').props.disabled).toBe(true);
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);
    expect(findPressableByText(tree!.root, 'Generate · 8 credits').props.disabled).toBe(false);
    vi.useRealTimers();
  });

  it('uses the published default for an untouched new draft', async () => {
    const catalog = createTestGenerationModelCatalog();
    catalog.models = catalog.models.filter((model) => model.id !== 'nano-banana-2');
    catalog.defaults.image = 'nano-banana-pro';
    catalogState.catalog = catalog;
    let tree: renderer.ReactTestRenderer | undefined;
    await renderer.act(async () => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const text = collectText(tree!.root);
    expect(text).not.toContain('Your previous image model is no longer available. Switched to Nano Banana Pro.');
    expect(text).toContain('Nano Banana Pro');
  });

  it('uses the catalog default for a fresh draft even when the bundled model is still active', async () => {
    const catalog = createTestGenerationModelCatalog();
    catalog.defaults.motion = 'kling-2.6';
    catalogState.catalog = catalog;
    let tree: renderer.ReactTestRenderer | undefined;
    await renderer.act(async () => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });

    const text = collectText(tree!.root);
    expect(text).toContain('Kling 2.6');
    expect(text).toContain('720P · Add motion');
    expect(text).not.toContain('Model updated');
  });

  // Owner, 2026-12-25: which model a new person's first video opens on is changed on the server,
  // with no app update. It was a model written into the app until then.
  describe('a guided first video', () => {
    const quotedModels = () => authState.api.quoteGenerationModel.mock.calls.map(([request]) => (request as { modelId: string }).modelId);
    const openGuided = () => {
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="video" insideTab guided />);
      });
      return tree!;
    };

    it.each(['seedance-2-mini', 'seedance-2'])('opens on the default the published catalog names, %s', async (modelId) => {
      vi.useFakeTimers();
      catalogState.catalog = createPublishedDefaultsCatalog({
        defaults: { image: 'nano-banana-2', video: modelId, motion: 'kling-2.6' },
      });
      quoteEchoingSettings(19);
      openGuided();
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(quotedModels()).toEqual([modelId]);
      vi.useRealTimers();
    });

    it('keeps words typed before the catalog arrives, on that default', async () => {
      vi.useFakeTimers();
      catalogState.catalog = null;
      quoteEchoingSettings(19);
      const tree = openGuided();
      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('A lighthouse in a storm');
      });
      expect(quotedModels()).toEqual([]);

      catalogState.catalog = createPublishedDefaultsCatalog({
        defaults: { image: 'nano-banana-2', video: 'seedance-2', motion: 'kling-2.6' },
      });
      renderer.act(() => {
        tree.update(<MediaCreationScreen initialTool="video" insideTab guided />);
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });

      expect(quotedModels()).toEqual(['seedance-2']);
      expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('A lighthouse in a storm');
      vi.useRealTimers();
    });
  });

  /**
   * Anyone who had opened the video creator before 2026-10-28 kept Kling 3.0 (70 credits) after Seedance 2
   * Mini became the default: the app had saved their untouched draft with the default it settled on and a
   * revision, and a draft with a revision kept its model.
   */
  describe('a draft saved untouched on a default since replaced', () => {
    const quotedModels = () => authState.api.quoteGenerationModel.mock.calls.map(([request]) => (request as { modelId: string }).modelId);
    const releaseCatalog = (): GenerationModelCatalog => {
      const catalog = createTestGenerationModelCatalog([seedance2MiniAtRelease]);
      return { ...catalog, revision: 'mini-default-video-20261028', defaults: { ...catalog.defaults, video: 'seedance-2-mini' } };
    };
    /** The Create drafts as the app saved them before the release, the video one with `video` over it. */
    const savedBeforeRelease = (video: Record<string, unknown> = {}) => {
      const before = createTestGenerationModelCatalog();
      const settle = <T extends Parameters<typeof normalizeCreationDraftForCatalog>[0]>(draft: T) => (
        normalizeCreationDraftForCatalog(draft, before, { modelSelectionTouched: false }).draft
      );
      return JSON.stringify({
        image: settle(createDefaultCreationDraft('image')),
        video: { ...settle(createDefaultCreationDraft('video')), ...video },
        motion: settle(createDefaultCreationDraft('motion')),
        updatedAt: '2026-10-27T10:00:00.000Z',
      });
    };
    const savedVideo = () => {
      const calls = draftStorage.setItem.mock.calls.filter(([key]) => key === creationDraftStorageKey(ordinaryDraftScope('user-123')));
      return calls.length ? JSON.parse(calls[calls.length - 1][1] as string).video : null;
    };
    /** The Create tab as it opens, on Image, then its Video tab. */
    async function openVideoFromTheCreateTab(saved: string) {
      vi.useFakeTimers();
      draftStorage.getItem.mockImplementation(async (key: string) => (
        key === creationDraftStorageKey(ordinaryDraftScope('user-123')) ? saved : null
      ));
      catalogState.catalog = releaseCatalog();
      quoteEchoingSettings(19);
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      const videoTab = tree.root.findAll((node) => (
        node.props.accessibilityRole === 'button' && node.props.accessibilityLabel === 'Video' && typeof node.props.onPress === 'function'
      ))[0];
      renderer.act(() => {
        videoTab.props.onPress();
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      return tree;
    }

    it('opens the video creator on the current default at its published settings, and saves it there', async () => {
      const tree = await openVideoFromTheCreateTab(savedBeforeRelease());

      expect(quotedModels()).toContain('seedance-2-mini');
      expect(quotedModels()).not.toContain('kling-3.0-video');
      expect(authState.api.quoteGenerationModel.mock.calls.at(-1)?.[0]).toMatchObject({
        modelId: 'seedance-2-mini',
        catalogRevision: 'mini-default-video-20261028',
        settings: { aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false },
      });
      expect(collectText(tree.root)).toContain('Seedance 2 Mini');
      expect(collectText(tree.root)).not.toContain('Model updated');
      expect(savedVideo()).toMatchObject({ model: 'seedance-2-mini', catalogRevision: 'mini-default-video-20261028', duration: 5 });
      vi.useRealTimers();
    });

    it('keeps the model of a saved draft that holds a prompt or a changed setting, and once its prompt is cleared', async () => {
      // As saved, the draft moves: each change below is what keeps it.
      await openVideoFromTheCreateTab(savedBeforeRelease());
      expect(savedVideo()).toMatchObject({ model: 'seedance-2-mini' });

      for (const change of [{ prompt: 'A lighthouse in a storm' }, { aspectRatio: '9:16' }]) {
        renderer.act(() => {
          for (const tree of mountedTrees.splice(0)) tree.unmount();
        });
        vi.useRealTimers();
        authState.api.quoteGenerationModel.mockClear();
        draftStorage.setItem.mockClear();
        const tree = await openVideoFromTheCreateTab(savedBeforeRelease(change));
        expect(quotedModels()).toContain('kling-3.0-video');
        expect(quotedModels()).not.toContain('seedance-2-mini');
        if ('prompt' in change) {
          // The visit found it on Kling 3.0: clearing its words, then another model's details landing, leaves it there.
          renderer.act(() => {
            tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('');
          });
          catalogState.catalog = releaseCatalog();
          await renderer.act(async () => {
            tree.update(<MediaCreationScreen initialTool="image" insideTab />);
            await vi.advanceTimersByTimeAsync(500);
          });
          expect(findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel).toContain('Kling 3.0');
          expect(quotedModels()).not.toContain('seedance-2-mini');
          expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('');
        }
        vi.useRealTimers();
      }
    });

    it('opens a prompt-only entry on the current default, keeping the link\'s words', async () => {
      // A Recreate of a post with no source to restore opens with the post's words, which are not the creator's:
      // a new identity used to open on the Kling 3.0 stand-in, and a saved untouched draft kept Kling 3.0.
      const words = 'A lighthouse in a storm';
      for (const saved of [null, savedBeforeRelease()]) {
        renderer.act(() => {
          for (const tree of mountedTrees.splice(0)) tree.unmount();
        });
        vi.useFakeTimers();
        authState.api.quoteGenerationModel.mockClear();
        draftStorage.getItem.mockImplementation(async (key: string) => (
          key === creationDraftStorageKey(ordinaryDraftScope('user-123')) ? saved : null
        ));
        catalogState.catalog = releaseCatalog();
        quoteEchoingSettings(19);
        let tree!: renderer.ReactTestRenderer;
        renderer.act(() => {
          tree = renderer.create(<MediaCreationScreen initialTool="video" initialPrompt={words} />);
        });
        await renderer.act(async () => {
          await vi.advanceTimersByTimeAsync(500);
        });

        expect(quotedModels(), saved ? 'a saved untouched draft' : 'a new identity').toContain('seedance-2-mini');
        expect(quotedModels()).not.toContain('kling-3.0-video');
        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe(words);
        vi.useRealTimers();
      }
    });
  });

  /**
   * The app has no server render: until the catalog arrives (half a second on the Pixel 9a against
   * production on 2026-10-30, longer on a slow network) a creator draws the draft it opens on. That was a
   * stand-in, Kling 3.0 at 720p and 9:16 under "Loading model settings…", then Kling 3.0 Cinematic for a
   * frame, then the default; image opened at 4:5 before `auto`, and words typed meanwhile kept Kling 3.0
   * (70 credits) for good. The opening is now the default itself, settled on the revision the network confirms.
   */
  describe('before the catalog arrives', () => {
    const quotedModels = () => authState.api.quoteGenerationModel.mock.calls.map(([request]) => (request as { modelId: string }).modelId);
    const OPENINGS = [
      { tool: 'video', model: 'Gemini Omni 1.2 Flash', settings: '360P · 16:9 · 5s' },
      { tool: 'image', model: 'Nano Banana 2.0', settings: '1K · AUTO · JPG' },
      { tool: 'motion', model: 'Kling 2.6', settings: '720P · Add motion' },
    ] as const;
    type Tool = (typeof OPENINGS)[number]['tool'];
    /** What the model chip and the settings chip say. */
    const shown = (tree: renderer.ReactTestRenderer) => ({
      model: findPressableByLabelPrefix(tree.root, 'Selected model ').props.accessibilityLabel,
      settings: findPressableByLabelPrefix(tree.root, 'Generation parameters. ').props.accessibilityLabel,
    });
    const editor = (tool: Tool) => <MediaCreationScreen initialTool={tool} insideTab />;
    /** The screen as it opens: with no catalog yet, or with one the phone stored while the network is asked. */
    const open = (element: React.ReactElement, stored: GenerationModelCatalog | null = null) => {
      catalogState.catalog = stored;
      catalogState.isLoading = !stored;
      catalogState.isCheckingRevision = Boolean(stored);
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(element);
      });
      return tree;
    };
    /** The network's answer, its revision confirmed. */
    const catalogArrives = async (tree: renderer.ReactTestRenderer, element: React.ReactElement, catalog = createPublishedDefaultsCatalog()) => {
      catalogState.catalog = catalog;
      catalogState.isLoading = false;
      catalogState.isCheckingRevision = false;
      renderer.act(() => {
        tree.update(element);
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
    };
    const typePrompt = (tree: renderer.ReactTestRenderer, words: string) => renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText(words);
    });
    const promptOf = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value;
    // A release after this build, which made Seedance 2 the default video.
    const laterRelease = () => createPublishedDefaultsCatalog({
      revision: 'later-release',
      defaults: { image: 'nano-banana-2', video: 'seedance-2', motion: 'kling-2.6' },
    });

    it.each(OPENINGS)('names the $tool default and draws its published settings', ({ tool, model, settings }) => {
      const tree = open(editor(tool));

      expect(shown(tree)).toEqual({
        model: `Selected model ${model}. Change model`,
        settings: `Generation parameters. ${settings}`,
      });
      // Only the defaults' details are asked for: a stand-in's came with them and was drawn for a frame.
      expect([...catalogHookCalls.selectedIds].sort()).toEqual(['gemini-omni-1.2-flash', 'kling-2.6', 'nano-banana-2']);
    });

    it.each(OPENINGS)('changes nothing on the $tool chips when the catalog arrives', async ({ tool }) => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      const tree = open(editor(tool));
      const before = shown(tree);

      await catalogArrives(tree, editor(tool));

      expect(shown(tree)).toEqual(before);
      if (tool !== 'motion') expect(quotedModels()).toEqual([createPublishedDefaultsCatalog().defaults[tool]]);
    });

    it('says what the video inputs take only once the catalog describes the model', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      const textOnly = 'This model creates from text without reference media.';
      const tree = open(editor('video'));

      // The video default takes frames and references: before its details, the card claimed it took neither.
      expect(collectText(tree.root)).not.toContain(textOnly);
      await catalogArrives(tree, editor('video'));
      expect(collectText(tree.root)).not.toContain(textOnly);
      expect(collectText(tree.root)).toContain('Start frame');
    });

    it('gives the image references no count until the model says how many it takes', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(8);
      const tree = open(editor('image'));
      const counts = () => collectText(tree.root).filter((text) => /^\d+ \/ \d+$/.test(text));

      // Under "Nano Banana 2.0" the rail said "0 / 0", which takes ten.
      expect(counts()).toEqual([]);
      expect(findPressableByLabelPrefix(tree.root, 'Add reference images').props.disabled).toBe(true);
      await catalogArrives(tree, editor('image'));
      expect(counts()).toEqual(['0 / 10']);
    });

    it('keeps words typed before the catalog arrives on the default', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      const tree = open(editor('video'));
      typePrompt(tree, 'A lighthouse in a storm');

      await catalogArrives(tree, editor('video'));

      // The draft was started on the stand-in, so it kept Kling 3.0 (70 credits) for good.
      expect(quotedModels()).toEqual(['gemini-omni-1.2-flash']);
      expect(shown(tree).model).toBe('Selected model Gemini Omni 1.2 Flash. Change model');
    });

    it('moves words typed early to the default a later release names, keeping them', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      const tree = open(editor('video'));
      typePrompt(tree, 'A lighthouse in a storm');

      await catalogArrives(tree, editor('video'), laterRelease());

      // The opening's model was this build's choice, not the creator's: an app the update has not reached yet
      // follows the release as the web does.
      expect(quotedModels()).toEqual(['seedance-2']);
      expect(shown(tree).model).toBe('Selected model Seedance 2. Change model');
      expect(promptOf(tree)).toBe('A lighthouse in a storm');
    });

    it('moves them with no notice when the release took the opening\'s model away', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      EMPTY_MISSING_IDS.push('gemini-omni-1.2-flash');
      const withoutOpening = laterRelease();
      const tree = open(editor('video'));
      typePrompt(tree, 'A lighthouse in a storm');

      await catalogArrives(tree, editor('video'), { ...withoutOpening, models: withoutOpening.models.filter((model) => model.id !== 'gemini-omni-1.2-flash') });

      expect(quotedModels()).toEqual(['seedance-2']);
      expect(collectText(tree.root).some((text) => text.includes('no longer available'))).toBe(false);
      expect(promptOf(tree)).toBe('A lighthouse in a storm');
    });

    it('settles a new draft on the revision the network confirms, never on one the phone stored', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      // The phone last opened the creator before 2026-10-28, when Kling 3.0 Cinematic was the default video.
      const stored = createPublishedDefaultsCatalog({
        revision: 'kie-checkup-20261020',
        defaults: { image: 'nano-banana-2', video: 'kling-3.0-video', motion: 'kling-2.6' },
      });
      const tree = open(editor('video'), stored);
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      typePrompt(tree, 'A lighthouse in a storm');

      // The stored revision neither settles nor prices the new draft: it went to Kling 3.0, and words typed
      // then kept it there after the network named the default.
      expect(shown(tree).model).toBe('Selected model Gemini Omni 1.2 Flash. Change model');
      expect(quotedModels()).toEqual([]);

      await catalogArrives(tree, editor('video'));
      expect(shown(tree).model).toBe('Selected model Gemini Omni 1.2 Flash. Change model');
      expect(quotedModels()).toEqual(['gemini-omni-1.2-flash']);
      expect(promptOf(tree)).toBe('A lighthouse in a storm');
    });

    it('settles a new draft when the network confirms the stored revision unchanged, with no new catalog', async () => {
      vi.useFakeTimers();
      quoteEchoingSettings(19);
      const savedVideo = () => {
        const calls = draftStorage.setItem.mock.calls.filter(([key]) => key === creationDraftStorageKey(ordinaryDraftScope('user-123')));
        return calls.length ? JSON.parse(calls[calls.length - 1][1] as string).video : null;
      };
      const stored = createPublishedDefaultsCatalog();
      const tree = open(editor('video'), stored);
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });
      expect(savedVideo()?.catalogRevision ?? null).toBeNull();

      // A 304: the session keeps the catalog it has and only stops checking.
      catalogState.isCheckingRevision = false;
      renderer.act(() => {
        tree.update(editor('video'));
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(500);
      });

      expect(savedVideo()).toMatchObject({ model: 'gemini-omni-1.2-flash', catalogRevision: 'kie-catalog-inputs-20261029' });
      expect(quotedModels()).toEqual(['gemini-omni-1.2-flash']);
    });

    it('names the opening on a Recreate that names a post but brings no source, and not on a remix', () => {
      const recreate = open(<MediaCreationScreen initialTool="video" initialPrompt="A lighthouse in a storm" remixSource={{ postId: 'post-1' }} />);
      expect(shown(recreate)).toEqual({
        model: 'Selected model Gemini Omni 1.2 Flash. Change model',
        settings: 'Generation parameters. 360P · 16:9 · 5s',
      });

      const remix = open(<MediaCreationScreen initialTool="video" remixSource={{ generationId: 'generation-1', postId: 'post-1' }} />);
      expect(shown(remix).model).toBe('Selected model Loading model settings…. Change model');
    });
  });

  it('renders the compact image composer with model selection outside parameters', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const text = collectText(tree!.root);
    expect(text.indexOf('Nano Banana 2.0')).toBeLessThan(text.indexOf('Prompt'));
    expect(text.indexOf('Prompt')).toBeLessThan(text.indexOf('Reference images'));
    expect(text).not.toContain('Generation parameters');
    expect(text).not.toContain('Ready check');
    expect(text).not.toContain('Credits');
    expect(text).not.toContain('Cost');
    expect(text).not.toContain('What should we create?');

    const toolTabs = tree!.root.findAll(
      (node) =>
        node.props.accessibilityRole === 'button' &&
        ['Image', 'Video', 'Motion'].includes(node.props.accessibilityLabel) &&
        node.props.style?.minHeight === 48,
    );
    expect(toolTabs).toHaveLength(3);
    expect(toolTabs.find((node) => node.props.accessibilityLabel === 'Image')?.props.accessibilityState).toEqual({ selected: true });
    expect(toolTabs.every((node) => node.props.style.minHeight === 48)).toBe(true);
    const promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    expect(promptInput.props.scrollEnabled).toBe(true);
    expect(promptInput.props.style).toEqual(expect.objectContaining({ height: 190, overflow: 'hidden', fontSize: 14, lineHeight: 20, paddingTop: 12, paddingBottom: 28 }));
    expect(tree!.root.findByProps({ testID: 'prompt-heading-inset' }).props.style).toEqual(expect.objectContaining({ paddingBottom: 8, zIndex: 1 }));
    expect(tree!.root.findByProps({ testID: 'prompt-scroll-viewport' }).props.style).toEqual({ height: 190, overflow: 'hidden' });
    expect(tree!.root.findByProps({ testID: 'prompt-bottom-inset' }).props.style).toEqual(expect.objectContaining({ bottom: 0, height: 16 }));
  });

  it.each([
    ['video', 'Kling 3.0 Cinematic'],
    ['motion', 'Kling 3.0'],
  ] as const)('uses the compact shared shell for %s creation', (tool, modelName) => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool={tool} />);
    });

    let text = collectText(tree!.root);
    expect(text).toContain(modelName);
    expect(text).not.toContain('Ready check');
    expect(text).not.toContain('Review cost and blockers before starting the run.');
    expect(tree!.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'creator-persistent-bar')).toHaveLength(1);

    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, `Selected model ${modelName}`).props.onPress();
    });
    expect(collectText(tree!.root)).toContain('Choose model');
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Close model picker' }).props.onPress();
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });
    text = collectText(tree!.root);
    expect(text).toContain('Generation parameters');
    expect(text).not.toContain('Choose model');
  });

  it.each(['image', 'video', 'motion'] as const)(
    'uses only the manual safe-area inset for the %s creator scroll view',
    (tool) => {
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool={tool} insideTab />);
      });

      const creatorScrollView = tree!.root.findAll(
        (node) => String(node.type) === 'scrollview' && node.props.style?.flex === 1,
      )[0];

      expect(creatorScrollView.props.contentInsetAdjustmentBehavior).toBe('never');
      expect(creatorScrollView.props.contentContainerStyle).toEqual(
        expect.objectContaining({ paddingTop: 34 }),
      );
    },
  );

  it('shows frame inputs in the video composer and keeps the model out of parameters', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });

    expect(tree!.root.findByProps({ testID: 'video-start-frame-slot' })).toBeTruthy();
    expect(tree!.root.findByProps({ testID: 'video-end-frame-slot' })).toBeTruthy();
    expect(tree!.root.findAllByProps({ testID: 'video-reference-mode' })).toHaveLength(0);
    // Frames and references are no longer an either/or, so nothing claims one shape per
    // run unless the provider actually forks. (This fixture's catalog is legacy-shaped and
    // declares no reference slots for the default video model, so the rail itself is
    // covered by the web E2E and by the simulator check, not here.)
    expect(collectText(tree!.root)).not.toContain('one per run');
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });
    expect(collectText(tree!.root)).not.toContain('Choose model');
  });

  it('uploads every reusable media type from a mode-gated video model', async () => {
    const catalog = catalogV2();
    const model = catalog.models.find((candidate) => candidate.id === 'fallback-video-v2')!;
    const referenceMode = model.inputModes?.find((mode) => mode.key === 'elements')!;
    referenceMode.slots.push({
      key: 'audioReferences',
      kind: 'audio',
      role: 'reference',
      label: 'Reference audio',
      min: 0,
      max: 3,
      durationMetadata: 'optional',
    });
    catalogState.catalog = catalog;
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///product.png', fileName: 'product.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(pickMedia).mockResolvedValue({
      uri: 'file:///motion.mp4',
      fileName: 'motion.mp4',
      mimeType: 'video/mp4',
      fileSize: 4096,
      duration: 5000,
    } as never);
    vi.mocked(pickAudioDocument).mockResolvedValue({
      uri: 'file:///voice.mp3',
      name: 'voice.mp3',
      mimeType: 'audio/mpeg',
      size: 1024,
    } as never);
    vi.mocked(uploadPickedMedia)
      .mockResolvedValueOnce({
        signedUrl: 'https://cdn.example.com/reference.png',
        storagePath: 'uploads/user/reference.png',
        mimeType: 'image/png',
        fileName: 'product.png',
        kind: 'image',
        durationSeconds: null,
        sizeBytes: 2048,
      })
      .mockResolvedValueOnce({
        signedUrl: 'https://cdn.example.com/reference.mp4',
        storagePath: 'uploads/user/reference.mp4',
        mimeType: 'video/mp4',
        fileName: 'motion.mp4',
        kind: 'video',
        durationSeconds: 5,
        sizeBytes: 4096,
      })
      .mockResolvedValueOnce({
        signedUrl: 'https://cdn.example.com/reference.mp3',
        storagePath: 'uploads/user/reference.mp3',
        mimeType: 'audio/mpeg',
        fileName: 'voice.mp3',
        kind: 'audio',
        durationSeconds: null,
        sizeBytes: 1024,
      });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });

    // One tile adds all three, asking which (2026-10-21). Each press opens a sheet of its own,
    // whose rows give each kind's count against the mode's limit, and each row opens its own
    // kind's picker.
    const sheets = captureActionSheets();
    const pickers = () => [pickMediaList, pickMedia, pickAudioDocument].map((picker) => vi.mocked(picker).mock.calls.length);
    const rows = (sheet: ActionSheetRequest) => sheet.actions.map((action) => [action.label, action.detail, Boolean(action.disabled)]);
    const choose = async (kind: string) => {
      const shown = sheets.length;
      renderer.act(() => { findPressableByText(tree!.root, 'References').props.onPress(); });
      expect(sheets).toHaveLength(shown + 1);
      await renderer.act(async () => {
        await sheets[shown].actions.find((action) => action.label === kind)!.onPress?.();
      });
    };

    await choose('Image');
    expect(pickers()).toEqual([1, 0, 0]);
    await choose('Video');
    expect(pickers()).toEqual([1, 1, 0]);
    await choose('Audio');
    expect(pickers()).toEqual([1, 1, 1]);
    expect(sheets.map(rows)).toEqual([
      [['Image', '0 of 5', false], ['Video', '0 of 3', false], ['Audio', '0 of 3', false]],
      [['Image', '1 of 5', false], ['Video', '0 of 3', false], ['Audio', '0 of 3', false]],
      [['Image', '1 of 5', false], ['Video', '1 of 3', false], ['Audio', '0 of 3', false]],
    ]);
    const text = collectText(tree!.root);
    expect(text).not.toContain('This model does not support image references.');
    expect(text).not.toContain('This model does not support reference videos.');
    expect(text).not.toContain('This model does not support audio references.');
  });

  it('keeps motion duration source-derived and read-only in parameters', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });

    expect(collectText(tree!.root)).toContain('Source duration');
    expect(collectText(tree!.root)).toContain('Add motion video');
    // Neither form of the control: the stepper (here) or the native slider (on a phone).
    expect(tree!.root.findAllByProps({ testID: 'parameter-stepper-duration' })).toHaveLength(0);
    expect(tree!.root.findAllByProps({ testID: 'parameter-slider-duration' })).toHaveLength(0);
    expect(tree!.root.findAllByProps({ controlKey: 'duration' })).toHaveLength(0);
  });

  it('retries an unavailable local quote without remounting the creator', async () => {
    vi.useFakeTimers();
    authState.api.quoteGenerationModel
      .mockRejectedValueOnce(new Error('Could not reach local API at http://127.0.0.1:3000.'))
      .mockResolvedValueOnce({
        modelId: 'nano-banana-2',
        catalogRevision: 'test-catalog-rev',
        normalizedSettings: { aspectRatio: '4:5', resolution: '1K' },
        costCredits: 8,
      });
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(collectText(tree!.root)).toContain('Could not reach local API at http://127.0.0.1:3000.');
    renderer.act(() => {
      findPressableByText(tree!.root, 'Retry quote').props.onPress();
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(2);
    expect(collectText(tree!.root)).toContain('Generate · 8 credits');
    vi.useRealTimers();
  });

  it('offers a visible exit and anchors the persistent controls to the safe area in the focused tab workspace', async () => {
    const onClose = vi.fn();
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab onClose={onClose} />);
    });

    const close = tree!.root.findByProps({ accessibilityLabel: 'Close creator' });
    expect(close.props.accessibilityHint).toContain('Saves your changes');
    await renderer.act(async () => { close.props.onPress(); });
    expect(onClose).toHaveBeenCalledTimes(1);

    const persistentBar = tree!.root.find((node) => (
      String(node.type) === 'view'
      && node.props.style?.position === 'absolute'
      && node.props.style?.left === 14
      && node.props.style?.right === 14
      && node.props.style?.zIndex === 8
    ));
    expect(persistentBar.props.style.bottom).toBe(32);
  });

  it('shows the reference rail count, and a toolbar of Enhance alone', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const text = collectText(tree!.root);
    expect(text).toContain('Reference images');
    expect(text).toContain('0 / 14');
    const actionGrid = tree!.root.findByProps({ testID: 'composer-action-grid' });
    expect(actionGrid.props.style).toEqual(expect.objectContaining({ flexDirection: 'row', gap: 8 }));
    const actionColumns = actionGrid.findAll(
      (node) =>
        node.props.accessibilityRole === 'button' &&
        // Capsules on one row, as the web draws them: half their minimum height, so a wrapped label
        // grows a rounded rectangle rather than a stadium.
        node.props.style?.minHeight === 48 &&
        node.props.style?.borderRadius === 24 &&
        node.props.style?.flexDirection === 'row',
    );
    expect(actionColumns.map((node) => node.props.accessibilityLabel)).toEqual(['Enhance · Fast · 2 credits']);
    const referenceRail = tree!.root.findByProps({ testID: 'image-reference-rail' });
    expect(referenceRail.props.style).not.toEqual(expect.objectContaining({ borderTopWidth: expect.any(Number) }));
  });

  // The toolbar's first button repeated the slots on the page: Image's added references as the
  // rail's add does, Video's and Motion's could replace an attached frame or clip without asking,
  // which their slots never do. The slots stay; every tab's toolbar is Enhance (owner's call on A1,
  // 2026-10-21; Templates left it on 2026-11-28 with no template published).
  it.each(['image', 'video', 'motion'] as const)('has no toolbar button that adds what the %s slots add', (tool) => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool={tool} />);
    });

    const labels = tree!.root.findAll((node) => String(node.type) === 'pressable').map((node) => node.props.accessibilityLabel);
    expect(labels).toContain('Enhance · Fast · 2 credits');
    expect(labels).not.toContain('Templates');
    expect(labels).not.toContain('Reference');
    expect(labels).not.toContain('Inputs');
  });

  it('flushes the last keystroke before Close, without waiting for the autosave delay', async () => {
    const onClose = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" initialPrompt="seed" onClose={onClose} />); });
    renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('last keystroke'); });
    await renderer.act(async () => { tree.root.findByProps({ accessibilityLabel: 'Close creator' }).props.onPress(); });
    expect(JSON.parse(draftStorage.setItem.mock.lastCall![1]).image.prompt).toBe('last keystroke');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(draftStorage.setItem.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });

  // The route hangs the native back gesture off this: a pop that beats the
  // close guard would skip the flush, so an edited session has to say so.
  it('reports the first edit, and says nothing for a session only looked at', async () => {
    const onDirtyChange = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" initialPrompt="seed" onClose={vi.fn()} onDirtyChange={onDirtyChange} />); });
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    await renderer.act(async () => { tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('an edit'); });
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });

  it('closes an untouched editor without a storage write or discard prompt', async () => {
    draftStorage.setItem.mockRejectedValue(new Error('disk full'));
    const onClose = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" initialPrompt="seed" onClose={onClose} />); });
    await renderer.act(async () => { tree.root.findByProps({ accessibilityLabel: 'Close creator' }).props.onPress(); });
    expect(draftStorage.setItem).not.toHaveBeenCalled();
    expect(nativeAlertState.alert).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays in the editor when saving fails and the reader keeps editing', async () => {
    draftStorage.setItem.mockRejectedValue(new Error('disk full'));
    nativeAlertState.alert.mockImplementation((_title, _message, actions) => actions[0].onPress());
    const onClose = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" initialPrompt="seed" onClose={onClose} />); });
    renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('unsaved work'); });
    await renderer.act(async () => { tree.root.findByProps({ accessibilityLabel: 'Close creator' }).props.onPress(); });
    expect(onClose).not.toHaveBeenCalled();
    expect(collectText(tree.root)).toContain('Draft not saved');
  });

  // Audit A5. The ordinary Create draft was one key for the whole phone, so
  // whoever signed in next opened the last person's prompt and references.
  // Remix sessions were already kept per account.
  describe('a phone shared by more than one identity', () => {
    const PHONE_WIDE_DRAFT_KEY = 'magicbooklet.creation.drafts.v1';
    const memory = new Map<string, string>();
    const signInAs = (id: string, signedInAt = '2026-09-16T09:00:00.000Z') => {
      authState.user = { id, email: `${id}@example.com` };
      authState.identityUserId = id;
      authState.session = { user: { id, last_sign_in_at: signedInAt } };
    };
    const promptOf = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value;
    const type = (tree: renderer.ReactTestRenderer, text: string) => renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText(text);
    });
    // Past the autosave delay, and past every storage read a load makes.
    const settle = () => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    const keysHolding = (text: string) => [...memory.entries()].filter(([, value]) => value.includes(text)).map(([key]) => key);
    const phoneWideDraft = (prompt: string, updatedAt: string) => JSON.stringify({
      image: { ...createDefaultCreationDraft('image'), prompt },
      video: createDefaultCreationDraft('video'),
      motion: createDefaultCreationDraft('motion'),
      updatedAt,
    });

    beforeEach(() => {
      memory.clear();
      draftStorage.getItem.mockImplementation(async (key: string) => memory.get(key) ?? null);
      draftStorage.setItem.mockImplementation(async (key: string, value: string) => { memory.set(key, value); });
      draftStorage.removeItem.mockImplementation(async (key: string) => { memory.delete(key); });
    });

    it("never opens one account's draft for the next account", async () => {
      signInAs('account-a');
      let tab!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tab = renderer.create(<MediaCreationScreen initialTool="image" insideTab />); });
      await settle();
      type(tab, 'account A private prompt');
      await settle();
      expect(keysHolding('account A private prompt')).toHaveLength(1);

      // The Create tab stays mounted through a sign-out and the next sign-in.
      signInAs('account-b');
      await renderer.act(async () => { tab.update(<MediaCreationScreen initialTool="image" insideTab />); });
      await settle();
      expect(promptOf(tab)).toBe('');

      let opened!: renderer.ReactTestRenderer;
      await renderer.act(async () => { opened = renderer.create(<MediaCreationScreen initialTool="image" />); });
      await settle();
      expect(promptOf(opened)).toBe('');
      type(opened, 'account B prompt');
      await settle();
      expect(keysHolding('account B prompt')).toHaveLength(1);
      expect(keysHolding('account A private prompt')).toHaveLength(1);
      expect(keysHolding('account B prompt')[0]).not.toBe(keysHolding('account A private prompt')[0]);

      // Account A's draft is still there, for account A.
      signInAs('account-a');
      let back!: renderer.ReactTestRenderer;
      await renderer.act(async () => { back = renderer.create(<MediaCreationScreen initialTool="image" />); });
      await settle();
      expect(promptOf(back)).toBe('account A private prompt');
    });

    it('keeps what was typed with no identity for the person who then gets one', async () => {
      authState.user = null;
      authState.identityUserId = null;
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />); });
      await settle();
      type(tree, 'typed while signed out');
      await settle();
      // There is no one to keep it for yet, so it is written nowhere.
      expect(keysHolding('typed while signed out')).toEqual([]);

      // Signing in from Generate, or the guest session arriving once the phone is online.
      signInAs('account-a');
      await renderer.act(async () => { tree.update(<MediaCreationScreen initialTool="image" insideTab />); });
      await settle();
      expect(promptOf(tree)).toBe('typed while signed out');
      expect(keysHolding('typed while signed out')).toEqual([expect.stringContaining('account-a')]);
    });

    it('resumes a phone-wide draft from an older build only for the session that saved it', async () => {
      // Saved at 08:00, and account B signed in at 09:00: someone else wrote it.
      memory.set(PHONE_WIDE_DRAFT_KEY, phoneWideDraft('the last person’s prompt', '2026-09-16T08:00:00.000Z'));
      signInAs('account-b', '2026-09-16T09:00:00.000Z');
      let next!: renderer.ReactTestRenderer;
      await renderer.act(async () => { next = renderer.create(<MediaCreationScreen initialTool="image" />); });
      await settle();
      expect(promptOf(next)).toBe('');
      expect(keysHolding('the last person’s prompt')).toEqual([]);

      // Saved at 09:30, inside a session that signed in at 09:00: it is theirs, and moves under their key.
      memory.set(PHONE_WIDE_DRAFT_KEY, phoneWideDraft('my own unfinished prompt', '2026-09-16T09:30:00.000Z'));
      signInAs('account-c', '2026-09-16T09:00:00.000Z');
      let own!: renderer.ReactTestRenderer;
      await renderer.act(async () => { own = renderer.create(<MediaCreationScreen initialTool="image" />); });
      await settle();
      expect(promptOf(own)).toBe('my own unfinished prompt');
      expect(keysHolding('my own unfinished prompt')).toEqual([expect.stringContaining('account-c')]);
    });
  });

  it('hydrates remix prompt and references from the remix-source bundle', async () => {
    authState.api.getRemixSourceBundle.mockResolvedValue({
      generation: {
        id: 'gen-1',
        title: 'Original source',
        prompt: 'Restore this exact remix prompt.',
        category: 'image',
        model: 'nano-banana-2',
      },
      result: null,
      inputs: {
        image: {
          elements: [
            {
              id: 'element-1',
              displayName: 'Hero Product',
              handle: '@hero_product',
              url: 'https://cdn.example.com/hero.png',
              storagePath: 'inputs/hero.png',
              sourceGenerationId: 'gen-1',
            },
          ],
        },
      },
      workflowSettings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
        resolution: '2K',
      },
      restoreIssues: [],
    });
    let tree: renderer.ReactTestRenderer | undefined;

    await renderer.act(async () => {
      tree = renderer.create(
        <MediaCreationScreen
          initialTool="image"
          remixSource={{ generationId: 'gen-1', postId: 'post-1' }}
        />
      );
    });
    await renderer.act(async () => {
      await Promise.resolve();
    });

    expect(authState.api.getRemixSourceBundle).toHaveBeenCalledWith('gen-1', { postId: 'post-1' });
    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    expect(promptInput.props.value).toBe('Restore this exact remix prompt.');
    const text = collectText(tree!.root);
    expect(text).toContain('1 / 14');
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for Hero Product' }).props.onPress();
    });
    expect(tree!.root.findByProps({ accessibilityLabel: 'Reference name for Hero Product' }).props.value).toBe('Hero Product');
  });

  // Owner, 2026-11-13: a guest who signs up from a Home shelf card whose remix comes with a free
  // recipe lands here on the remix link, with no Remix tap to take the recipe. The read is refused
  // for it; the creator takes the recipe, reads again and restores, as the web's creators do.
  it('takes the free recipe a remix link’s post keeps its remix behind, then restores the remix', async () => {
    const earlier = readRecipeUnlockedNotice();
    if (earlier) dismissRecipeUnlockedNotice(earlier.id);
    authState.api.unlockFreeBundle.mockReset();
    authState.api.unlockFreeBundle.mockResolvedValue({ success: true });
    authState.api.getRemixSourceBundle
      .mockRejectedValueOnce(Object.assign(new Error('Unlock this post to remix it.'), { status: 403, code: 'REMIX_UNLOCK_REQUIRED' }))
      .mockResolvedValueOnce({
        generation: { id: 'gen-1', title: 'Paper boat', prompt: 'A paper boat drifting on a pond.', category: 'image', model: 'nano-banana-2' },
        result: null,
        inputs: {},
        workflowSettings: { model: 'nano-banana-2', aspectRatio: '9:16', resolution: '2K' },
        restoreIssues: [],
      });
    let tree: renderer.ReactTestRenderer | undefined;

    await renderer.act(async () => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-1', postId: 'post-1' }} />);
    });
    for (let step = 0; step < 4; step += 1) {
      await renderer.act(async () => { await Promise.resolve(); });
    }

    expect(authState.api.unlockFreeBundle).toHaveBeenCalledWith('post-1');
    expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(2);
    expect(authState.api.unlockFreeBundle.mock.invocationCallOrder[0])
      .toBeLessThan(authState.api.getRemixSourceBundle.mock.invocationCallOrder[1]);
    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    expect(promptInput.props.value).toBe('A paper boat drifting on a pond.');
    expect(collectText(tree!.root)).not.toContain('Unlock this post to remix it.');
    // Taken just now: said as every unlock is.
    expect(readRecipeUnlockedNotice()).not.toBeNull();
  });

  it('shows the restore as in flight and keeps a prompt typed while it was still running', async () => {
    let releaseBundle: (bundle: unknown) => void = () => {};
    authState.api.getRemixSourceBundle.mockReturnValue(
      new Promise((resolve) => {
        releaseBundle = resolve;
      })
    );

    let tree: renderer.ReactTestRenderer | undefined;
    await renderer.act(async () => {
      tree = renderer.create(
        <MediaCreationScreen
          initialTool="image"
          remixSource={{ generationId: 'gen-1', postId: 'post-1' }}
        />
      );
    });

    // The screen is fully interactive while the bundle is still in flight, so it
    // has to say so rather than look like a finished empty form.
    expect(collectText(tree!.root)).toContain('Restoring the original prompt, settings, and references…');

    const promptInput = () => tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput().props.onChangeText('my own idea, typed while waiting');
    });

    await renderer.act(async () => {
      releaseBundle({
        generation: {
          id: 'gen-1',
          title: 'Original source',
          prompt: 'Restore this exact remix prompt.',
          category: 'image',
          model: 'nano-banana-2',
        },
        result: null,
        inputs: {
          image: {
            elements: [
              {
                id: 'element-1',
                displayName: 'Hero Product',
                handle: '@hero_product',
                url: 'https://cdn.example.com/hero.png',
                storagePath: 'inputs/hero.png',
                sourceGenerationId: 'gen-1',
              },
            ],
          },
        },
        workflowSettings: { model: 'nano-banana-2', aspectRatio: '9:16', resolution: '2K' },
        restoreIssues: [],
      });
      await Promise.resolve();
    });

    // Their words win over the restore...
    expect(promptInput().props.value).toBe('my own idea, typed while waiting');
    // ...but everything else the restore carried still lands, and the in-flight
    // notice goes away.
    const settled = collectText(tree!.root);
    expect(settled).toContain('1 / 14');
    expect(settled).not.toContain('Restoring the original prompt, settings, and references…');
  });

  it('preserves edits saved before a previous source restore finished', async () => {
    draftStorage.getItem.mockResolvedValue(JSON.stringify({
      image: { ...createDefaultCreationDraft('image'), prompt: 'Saved while the source was loading' },
      video: createDefaultCreationDraft('video'), motion: createDefaultCreationDraft('motion'),
      remixRestored: false, remixEditedKeys: { image: ['prompt'] }, updatedAt: '2026-08-30T00:00:00Z',
    }));
    authState.api.getRemixSourceBundle.mockResolvedValue({ generation: { id: 'gen-1', title: 'Source', prompt: 'Source prompt', category: 'image', model: 'nano-banana-2' }, result: null, inputs: { image: { elements: [] } }, workflowSettings: { model: 'nano-banana-2' }, restoreIssues: [] });
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-1', postId: 'post-1' }} />); });
    expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
    expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Saved while the source was loading');
  });

  it('restarts a cancelled restore when the catalog refreshes, instead of hanging', async () => {
    const source = { generation: { id: 'gen-1', title: 'Source', prompt: 'Restored prompt', category: 'image', model: 'nano-banana-2' }, result: null, inputs: { image: { elements: [] } }, workflowSettings: { model: 'nano-banana-2' }, restoreIssues: [] };
    authState.api.getRemixSourceBundle.mockReturnValueOnce(new Promise(() => {})).mockResolvedValue(source);
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-1', postId: 'post-1' }} />); });
    expect(collectText(tree.root)).toContain('Restoring the original prompt, settings, and references…');
    await renderer.act(async () => {
      catalogState.catalog = createTestGenerationModelCatalog();
      tree.update(<MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-1', postId: 'post-1' }} />);
    });
    expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(2);
    expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Restored prompt');
    expect(collectText(tree.root)).not.toContain('Restoring the original prompt, settings, and references…');
  });

  // The Seedance 2 family takes a reference prepared with the provider once (an asset
  // id in place of the link on every run), which the web creator has offered since the
  // family shipped and the native creator sent as `seedanceAssets: null`.
  describe('Seedance assets on the native creator', () => {
    const element = { id: 'girl', displayName: 'Girl', handle: '@girl', url: 'https://cdn.example.com/girl.png', storagePath: 'generation_inputs/owner/gen-girl/girl.png', sourceGenerationId: null };
    const voice = { kind: 'audio', label: 'Voice', url: 'https://cdn.example.com/voice.mp3', storagePath: 'generation_inputs/owner/gen-girl/voice.mp3', sourceGenerationId: null };
    const remixOf = (model: string) => ({
      generation: { id: 'gen-girl', title: 'Original', prompt: 'The girl from @girl is crying', category: 'video', model },
      result: null,
      inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [element], referenceVideos: [], referenceAudios: [voice] } },
      workflowSettings: { model, referenceMode: 'elements', duration: 4, aspectRatio: '16:9', resolution: '480p' },
      restoreIssues: [],
    });
    const assetAnswer = (status: 'processing' | 'active' | 'failed', assetType: 'Image' | 'Audio') => ({
      success: true, assetId: assetType === 'Image' ? 'asset-girl' : 'asset-voice', assetType, status, rawStatus: status, error: null, sourceUrl: null, lastCheckedAt: '2026-10-08T00:00:00.000Z',
    });
    const settle = () => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    const openEditor = async (model: string) => {
      // The production descriptors, plus a copy of Seedance 2 under another id: a model
      // with the same slots that is not in the family. Seedance 2 carries its published
      // input modes, which is what the unified request reads its inputs from.
      const catalog = createRemixRestoreCatalog();
      const seedance = { ...catalog.models.find((entry) => entry.id === 'seedance-2')!, inputModes: seedanceInputModes() };
      catalogState.catalog = {
        ...catalog,
        models: [...catalog.models.filter((entry) => entry.id !== 'seedance-2'), seedance, { ...seedance, id: 'wan-2.7', displayName: 'Wan 2.7' }],
      };
      authState.api.getRemixSourceBundle.mockResolvedValue(remixOf(model));
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-girl', postId: 'post-girl' }} />); });
      await settle();
      return tree;
    };
    /** Everything on screen as one string: a status line is a sentence, not a word. */
    const text = (tree: renderer.ReactTestRenderer) => collectText(tree.root).join('\n');
    const press = (tree: renderer.ReactTestRenderer, label: string) => renderer.act(async () => {
      tree.root.findByProps({ accessibilityLabel: label }).props.onPress();
    });

    it('prepares a Seedance 2 reference from its details sheet, checks on it, and sends the asset id on the run', async () => {
      // The quote answers with settings that name no input mode (this suite's default answer).
      // The run takes its references shape from the draft, as its quote request did: read back
      // from this answer, it went out as a frames run and left the prepared reference out.
      authState.api.createSeedanceAsset.mockResolvedValue(assetAnswer('processing', 'Image'));
      authState.api.getSeedanceAsset.mockResolvedValue(assetAnswer('active', 'Image'));
      const tree = await openEditor('seedance-2');
      expect(text(tree)).toContain('Open a reference to prepare it with Seedance once.');

      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Open details for Girl' }).props.onPress(); });
      expect(tree.root.findAllByProps({ testID: 'seedance-asset-row' })).not.toHaveLength(0);
      expect(text(tree)).toContain('Not prepared.');

      await press(tree, 'Prepare for Seedance for Girl');
      // The creator's own file goes by its storage path; the server resolves and owns it.
      expect(authState.api.createSeedanceAsset).toHaveBeenCalledWith({ url: 'generation_inputs/owner/gen-girl/girl.png', assetType: 'Image' });
      expect(text(tree)).toContain('Seedance is processing the file.');

      await press(tree, 'Check status for Girl');
      expect(authState.api.getSeedanceAsset).toHaveBeenCalledWith('asset-girl');
      expect(text(tree)).toContain('Ready. Runs send the prepared asset in place of the file.');

      // The run sends the prepared id beside the link the server measures (C3).
      authState.api.startGeneration.mockResolvedValue({ predictionId: 'pred-1', status: 'starting' } as never);
      await press(tree, 'Close reference details');
      await settle();
      await renderer.act(async () => { findPressableByLabelPrefix(tree.root, 'Generate ·').props.onPress(); });
      await settle();
      expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
      expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({
        modelId: 'seedance-2',
        // The remix names its creation and the post it was opened from.
        sourceGenerationId: 'gen-girl',
        sourcePostId: 'post-girl',
        settings: expect.objectContaining({ referenceMode: 'elements', duration: 4 }),
        inputs: expect.arrayContaining([
          expect.objectContaining({ slot: 'imageReferences', url: 'https://cdn.example.com/girl.png', assetId: 'asset-girl' }),
        ]),
      });
      expect(authState.api.startVideoGeneration).not.toHaveBeenCalled();
      tree.unmount();
    });

    it('prepares an audio reference from its tile, and shows a refusal as failed on that reference', async () => {
      authState.api.createSeedanceAsset.mockRejectedValue(new Error('Asset media must belong to the authenticated user.'));
      const tree = await openEditor('seedance-2');

      await press(tree, 'Prepare for Seedance for Voice');
      expect(authState.api.createSeedanceAsset).toHaveBeenCalledWith({ url: 'generation_inputs/owner/gen-girl/voice.mp3', assetType: 'Audio' });
      const retry = tree.root.findByProps({ accessibilityLabel: 'Try again for Voice' });
      expect(collectText(retry).join(' ')).toContain('Retry');
      // The picture beside it is untouched.
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Open details for Girl' }).props.onPress(); });
      expect(text(tree)).toContain('Not prepared.');
      tree.unmount();
    });

    // Preparing sends the file to the AI service as a run does. It was the one way there
    // that skipped the question: someone who declined, or withdrew in Settings, still
    // sent their photo, video or audio with one tap.
    it('asks before a reference is prepared, and sends nothing when the person declines', async () => {
      aiDataConsentState.ensure.mockResolvedValue(false);
      authState.api.createSeedanceAsset.mockResolvedValue(assetAnswer('processing', 'Image'));
      const tree = await openEditor('seedance-2');

      // From the details sheet, and from an audio tile, which offers it too.
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Open details for Girl' }).props.onPress(); });
      await press(tree, 'Prepare for Seedance for Girl');
      await press(tree, 'Prepare for Seedance for Voice');
      expect(aiDataConsentState.ensure).toHaveBeenCalledTimes(2);
      expect(authState.api.createSeedanceAsset).not.toHaveBeenCalled();
      // Left as it was, and free to press again.
      expect(text(tree)).toContain('Not prepared.');
      expect(tree.root.findByProps({ accessibilityLabel: 'Prepare for Seedance for Girl' }).props.disabled).toBe(false);

      // Allowed on the next press, the file goes.
      aiDataConsentState.ensure.mockResolvedValue(true);
      await press(tree, 'Prepare for Seedance for Girl');
      expect(aiDataConsentState.ensure).toHaveBeenCalledTimes(3);
      expect(authState.api.createSeedanceAsset).toHaveBeenCalledTimes(1);
      expect(authState.api.createSeedanceAsset).toHaveBeenCalledWith({ url: 'generation_inputs/owner/gen-girl/girl.png', assetType: 'Image' });
      expect(text(tree)).toContain('Seedance is processing the file.');
      tree.unmount();
    });

    it('offers no Seedance asset on a model outside the family', async () => {
      const tree = await openEditor('wan-2.7');
      expect(text(tree)).not.toContain('Open a reference to prepare it with Seedance once.');
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Open details for Girl' }).props.onPress(); });
      expect(tree.root.findAllByProps({ testID: 'seedance-asset-row' })).toHaveLength(0);
      tree.unmount();
    });
  });

  // The "Restoring…" state belongs to one run of the restore, and a run that has been cancelled
  // can no longer clear it. The run that follows usually restores again and takes the state over.
  // When that run has nothing to do, the cancelled one has to hand the state back itself, or the
  // banner stays up, Generate stays off and autosave stops for as long as the editor is open.
  describe('a remix restore that is cancelled', () => {
    const RESTORING = 'Restoring the original prompt, settings, and references…';
    const source = {
      generation: { id: 'gen-girl', title: 'Original', prompt: 'The girl from @girl is crying', category: 'video', model: 'seedance-2' },
      result: null,
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [{ id: 'girl', displayName: 'Girl', handle: '@girl', url: 'https://cdn.example.com/girl.png', storagePath: 'generation_inputs/owner/gen-girl/girl.png', sourceGenerationId: 'gen-girl' }],
          referenceVideos: [],
          referenceAudios: [],
        },
      },
      workflowSettings: { model: 'seedance-2', mode: '', aspectRatio: '9:16', resolution: '480p', duration: 4, sound: false, referenceMode: 'elements' },
      restoreIssues: [],
    };
    /** That remix as an earlier session left it: restored, then the prompt rewritten. */
    const savedRemix = JSON.stringify({
      image: createDefaultCreationDraft('image'),
      video: {
        ...createDefaultCreationDraft('video'),
        model: 'seedance-2',
        prompt: 'My edited scene: @girl is crying',
        aspectRatio: '9:16',
        resolution: '480p',
        duration: 4,
        references: [{ id: 'girl', kind: 'image', url: 'https://cdn.example.com/girl.png', storagePath: 'generation_inputs/owner/gen-girl/girl.png', fileName: 'girl.png', displayName: 'Girl', handle: '@girl', sourceGenerationId: 'gen-girl' }],
      },
      motion: createDefaultCreationDraft('motion'),
      updatedAt: '2026-10-04T00:00:00.000Z',
      remixRestored: true,
      remixEditedKeys: { video: ['prompt'] },
      // Its source offered no result to use as a reference, as the session kept (2026-11-02).
      remixOriginal: null,
    });
    const editor = () => <MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-girl', postId: 'post-girl' }} />;
    // Past the quote's delay and the autosave's, and past every storage read a load makes.
    const settle = () => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    const promptOf = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value;
    const generate = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Generate ·');
    const savedDraftReads = () => draftStorage.getItem.mock.calls.filter(([key]) => String(key).startsWith('magicbooklet.creation.drafts')).length;

    beforeEach(() => {
      catalogState.catalog = createRemixRestoreCatalog();
    });

    it('takes the restoring banner down when every effect runs again over a resumed remix', async () => {
      draftStorage.getItem.mockResolvedValue(savedRemix);
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      // React runs every effect of a subtree again, with its state kept, when a hidden
      // <Activity> is shown. Fast Refresh does the same to this screen after an edit to its
      // module, which is how the stuck banner was first met.
      const inActivity = (mode: 'visible' | 'hidden') => <React.Activity mode={mode}>{editor()}</React.Activity>;
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(inActivity('visible')); });
      await settle();
      expect(savedDraftReads()).toBe(1);
      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(false);

      await renderer.act(async () => { tree.update(inActivity('hidden')); });
      await renderer.act(async () => { tree.update(inActivity('visible')); });
      await settle();

      // The saved draft was read a second time, so the effects did run again.
      expect(savedDraftReads()).toBe(2);
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(false);
      // Still the session as it was saved, not the source restored over it.
      expect(promptOf(tree)).toBe('My edited scene: @girl is crying');
      expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
    });

    it('takes the restoring banner down when the draft is resumed first and a new catalog then cancels the read', async () => {
      draftStorage.getItem.mockResolvedValue(savedRemix);
      // The read that starts on the stale state never answers: only cancelling it can end it.
      authState.api.getRemixSourceBundle.mockReturnValue(new Promise(() => {}));
      const inActivity = (mode: 'visible' | 'hidden') => <React.Activity mode={mode}>{editor()}</React.Activity>;
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(inActivity('visible')); });
      await settle();
      await renderer.act(async () => { tree.update(inActivity('hidden')); });

      // The order the Pixel_9a emulator runs it in. There the saved draft is back before React
      // renders `draftsHydrated` false, so that false never reaches the screen and the stale read
      // is still out when the draft is marked resumed. `act` always renders the reset first.
      // Outside it the scheduler renders in the same task only while the task is under 5 ms old,
      // so a storage call that holds the effect flush for 12 ms makes it yield, and the draft's
      // answer gets in ahead of the render.
      draftStorage.getItem.mockImplementation(() => {
        const until = performance.now() + 12;
        while (performance.now() < until) { /* hold the effect flush */ }
        return Promise.resolve(savedRemix);
      });
      tree.update(inActivity('visible'));
      await new Promise((resolve) => setTimeout(resolve, 150));
      // The stale read is out and nothing has cancelled it. If this stops holding, the reset has
      // rendered first and this case no longer tests the order it is named for.
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      expect(collectText(tree.root)).toContain(RESTORING);

      // On the device the read is cancelled by the catalog arriving as a new object.
      await renderer.act(async () => {
        catalogState.catalog = createRemixRestoreCatalog();
        tree.update(inActivity('visible'));
      });
      await settle();

      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(false);
      expect(promptOf(tree)).toBe('My edited scene: @girl is crying');
    });

    it('resumes a saved remix when the account arrives after the editor has opened', async () => {
      // A link that opens the editor at a cold start can beat the stored session.
      authState.user = null;
      authState.identityUserId = null;
      draftStorage.getItem.mockResolvedValue(savedRemix);
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();
      expect(savedDraftReads()).toBe(0);

      authState.user = { id: 'user-123', email: 'creator@example.com' };
      authState.identityUserId = 'user-123';
      await renderer.act(async () => { tree.update(editor()); });
      await settle();

      expect(savedDraftReads()).toBe(1);
      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(false);
      expect(promptOf(tree)).toBe('My edited scene: @girl is crying');
    });

    // Sessions kept no original before 2026-11-02: a resume of one asks its source once, for the original
    // the row's Use as reference offers, and restores nothing over what the creator saved.
    it('asks the source of a session saved before sessions kept the original, once and for that alone', async () => {
      const { remixOriginal: _kept, ...older } = JSON.parse(savedRemix) as Record<string, unknown>;
      void _kept;
      draftStorage.getItem.mockResolvedValue(JSON.stringify(older));
      authState.api.getRemixSourceBundle.mockResolvedValue({
        ...source,
        result: { mediaType: 'video', url: 'https://project.supabase.co/storage/v1/object/public/showcase_media/showcase/gen-girl/cry.mp4' },
      });
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();

      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      expect(promptOf(tree)).toBe('My edited scene: @girl is crying');
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(tree.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Use as reference')).toHaveLength(1);

      await renderer.act(async () => { tree.update(editor()); });
      await settle();
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);

      // Kept with the session once read, with nothing edited: the next resume asks the source nothing.
      const resaved = draftStorage.setItem.mock.calls
        .map(([, value]) => JSON.parse(value as string) as { remixOriginal?: unknown; video?: { prompt?: string } })
        .find((session) => session.remixOriginal);
      expect(resaved).toMatchObject({
        remixOriginal: { generationId: 'gen-girl', mediaType: 'video', url: expect.stringContaining('cry.mp4') },
        video: { prompt: 'My edited scene: @girl is crying' },
      });
      tree.unmount();
      draftStorage.getItem.mockResolvedValue(JSON.stringify(resaved));
      authState.api.getRemixSourceBundle.mockClear();
      let again!: renderer.ReactTestRenderer;
      await renderer.act(async () => { again = renderer.create(editor()); });
      await settle();
      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(again.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Use as reference')).toHaveLength(1);
    });

    it('keeps the restore on screen while a catalog refresh starts it again', async () => {
      let releaseSource: (value: unknown) => void = () => {};
      authState.api.getRemixSourceBundle
        .mockReturnValueOnce(new Promise(() => {}))
        .mockReturnValueOnce(new Promise((resolve) => { releaseSource = resolve; }));
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      expect(collectText(tree.root)).toContain(RESTORING);

      await renderer.act(async () => {
        catalogState.catalog = createRemixRestoreCatalog();
        tree.update(editor());
      });
      await settle();
      // The first read was abandoned and a second one is out: still restoring.
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(2);
      expect(collectText(tree.root)).toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(true);

      await renderer.act(async () => {
        releaseSource(source);
        await Promise.resolve();
      });
      await settle();
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(promptOf(tree)).toBe('The girl from @girl is crying');
      expect(generate(tree).props.disabled).toBe(false);
    });

    it('retries a failed restore from its banner', async () => {
      authState.api.getRemixSourceBundle
        .mockRejectedValueOnce(new Error('The source could not be read.'))
        .mockResolvedValue(source);
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();
      expect(collectText(tree.root)).toContain('The source could not be read.');
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(true);

      await renderer.act(async () => { findPressableByText(tree.root, 'Retry restore').props.onPress(); });
      await settle();

      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(2);
      expect(collectText(tree.root)).not.toContain('The source could not be read.');
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(promptOf(tree)).toBe('The girl from @girl is crying');
      expect(generate(tree).props.disabled).toBe(false);
    });

    it('lets the creator go on with the inputs they have after a failed restore', async () => {
      authState.api.getRemixSourceBundle.mockRejectedValue(new Error('The source could not be read.'));
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();
      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('A scene of my own');
      });
      await settle();
      expect(generate(tree).props.disabled).toBe(true);

      await renderer.act(async () => { findPressableByText(tree.root, 'Use available inputs').props.onPress(); });
      await settle();

      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      expect(collectText(tree.root)).not.toContain('The source could not be read.');
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(promptOf(tree)).toBe('A scene of my own');
      expect(generate(tree).props.disabled).toBe(false);
    });
  });

  // Home's Make this and the reel's Remix open the creator at the tap, before the start is
  // answered (`launchShowcaseRemix`); it opened 0.75 to 1 s after it, and up to 4 s, on the
  // Pixel 9a against production (2026-11-03). From its first frame the creator says its source
  // is on its way under the original's model, and it takes the read its tap sent. Until the start
  // is answered as this remix nothing lands, is saved or runs: the answer can still close it, or
  // send it to the link it names.
  describe('a remix a tap opened before its start was answered', () => {
    const RESTORING = 'Restoring the original prompt, settings, and references…';
    const source = {
      generation: { id: 'gen-girl', title: 'Original', prompt: 'The girl from @girl is crying', category: 'video', model: 'seedance-2' },
      result: null,
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [{ id: 'girl', displayName: 'Girl', handle: '@girl', url: 'https://cdn.example.com/girl.png', storagePath: 'generation_inputs/owner/gen-girl/girl.png', sourceGenerationId: 'gen-girl' }],
          referenceVideos: [],
          referenceAudios: [],
        },
      },
      workflowSettings: { model: 'seedance-2', mode: '', aspectRatio: '9:16', resolution: '480p', duration: 4, sound: false, referenceMode: 'elements' },
      restoreIssues: [],
    };
    /** The post as the feed sends it: a Seedance 2 video, remix open. */
    const post = {
      id: 'post-girl',
      generationId: 'gen-girl',
      title: 'Crying girl',
      prompt: 'The girl from @girl is crying',
      body: '',
      mediaUrl: 'https://cdn.example.com/post-girl.mp4',
      mediaKind: 'video',
      mediaItems: [],
      category: 'video',
      creationMode: null,
      postFormat: 'media',
      model: 'seedance-2',
      saveCount: 0,
      remixCount: 0,
      commentCount: 0,
      createdAt: '2026-11-01T09:00:00.000Z',
      creator: { id: 'creator-1', username: 'luna', name: 'Luna', avatar: null },
      asset: null,
      canRemix: true,
    } as unknown as ShowcaseFeedItem;
    const onClose = vi.fn();
    /** The creator the tap's link opens, its launch named as the route hands it on, on a route of its own. */
    const editor = (launchId: string | null) => (
      <MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-girl', postId: 'post-girl' }} remixLaunchId={launchId} remixOpening={`create-${launchId}`} onClose={onClose} />
    );
    // Past the quote's delay and the autosave's, and past every storage read a load makes.
    const settle = () => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    const promptOf = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value;
    const type = (tree: renderer.ReactTestRenderer, prompt: string) => renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText(prompt);
    });
    const chip = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel;
    const action = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ testID: 'creator-persistent-bar' })
      .find((node) => String(node.type) === 'pressable' && node.props.accessibilityState?.disabled !== undefined).props;
    const remixDraftWrites = () => draftStorage.setItem.mock.calls.filter(([key]) => (
      key === creationDraftStorageKey(remixDraftScope('user-123', { generationId: 'gen-girl', postId: 'post-girl' }))
    ));
    /**
     * A tap on Remix: the tap's side of its launch, which the case answers, the link the answer
     * is expected to name, and the launch the pushed link names.
     */
    const tap = ({ readable = true }: { readable?: boolean } = {}) => {
      const navigate = vi.fn();
      const control = launchShowcaseRemix({
        api: authState.api as unknown as Parameters<typeof launchShowcaseRemix>[0]['api'],
        item: buildImmersiveShowcaseItems('showcase-feed', [post])[0],
        navigate,
      });
      // The start no longer waits on an unlock (a free one is claimed first).
      if (readable) control.sourceReadable();
      const pushed = new URL(navigate.mock.calls[0][0] as string, 'https://magicbooklet.test');
      const launchId = pushed.searchParams.get(REMIX_LAUNCH_PARAM);
      pushed.searchParams.delete(REMIX_LAUNCH_PARAM);
      return { control, href: `${pushed.pathname}${pushed.search}`, launchId };
    };
    const open = async (launchId: string | null) => {
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor(launchId)); });
      return tree;
    };

    beforeEach(() => {
      catalogState.catalog = createRemixRestoreCatalog();
      onClose.mockReset();
    });

    it('names the original’s model from the first frame, takes the tap’s read, and lands it only once the start is answered', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      const { control, href, launchId } = tap();
      const tree = await open(launchId);

      // The catalog opens a new video draft on Kling 3.0, which the chip named until the source landed.
      expect(collectText(tree.root)).toContain(RESTORING);
      expect(chip(tree)).toBe('Selected model Seedance 2. Change model');
      expect(catalogHookCalls.selectedIds).toContain('seedance-2');

      await settle();
      // The source is in and the start is still out: nothing has landed, been priced or been saved.
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledWith('gen-girl', { postId: 'post-girl' });
      expect(promptOf(tree)).toBe('');
      expect(collectText(tree.root)).toContain(RESTORING);
      expect(chip(tree)).toBe('Selected model Seedance 2. Change model');
      expect(authState.api.quoteGenerationModel).not.toHaveBeenCalled();
      expect(action(tree)).toMatchObject({ accessibilityLabel: 'Calculating…', disabled: true });
      expect(remixDraftWrites()).toEqual([]);

      await renderer.act(async () => { control.land(href); });
      await settle();

      expect(promptOf(tree)).toBe('The girl from @girl is crying');
      expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(chip(tree)).toBe('Selected model Seedance 2. Change model');
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      expect(action(tree)).toMatchObject({ accessibilityLabel: 'Generate · 8 credits', disabled: false });
      expect(onClose).not.toHaveBeenCalled();
      expect(routerState.replace).not.toHaveBeenCalled();
    });

    it('keeps words typed while the start was out', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      const { control, href, launchId } = tap();
      const tree = await open(launchId);
      await settle();

      type(tree, 'My own scene with @girl');
      await settle();
      expect(remixDraftWrites()).toEqual([]);

      await renderer.act(async () => { control.land(href); });
      await settle();

      expect(promptOf(tree)).toBe('My own scene with @girl');
      expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
      expect(collectText(tree.root)).not.toContain(RESTORING);
    });

    it('closes, keeping nothing, when the start is refused, and the tap hears once it is gone', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      const { control, launchId } = tap();
      const tree = await open(launchId);
      await settle();
      type(tree, 'Typed before the refusal');
      await settle();

      let gone = false;
      await renderer.act(async () => { void control.close().then(() => { gone = true; }); });
      await settle();

      expect(onClose).toHaveBeenCalledTimes(1);
      // Nothing restored over the screen as it leaves, and nothing kept for the next remix of the post.
      expect(promptOf(tree)).toBe('Typed before the refusal');
      expect(remixDraftWrites()).toEqual([]);
      // The tapped screen's unlock sheet waits for the creator to be gone.
      expect(gone).toBe(false);
      renderer.act(() => tree.unmount());
      await settle();
      expect(gone).toBe(true);
    });

    it('gives way to the link the answer names', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      const { control, launchId } = tap();
      const tree = await open(launchId);
      await settle();

      await renderer.act(async () => { control.land('/create/image?remix=gen-girl&remixPost=post-girl'); });
      await settle();

      expect(routerState.replace).toHaveBeenCalledTimes(1);
      expect(routerState.replace).toHaveBeenCalledWith('/create/image?remix=gen-girl&remixPost=post-girl');
      expect(onClose).not.toHaveBeenCalled();
      expect(promptOf(tree)).toBe('');
      expect(remixDraftWrites()).toEqual([]);
    });

    // Each opening shows the post as its creator made it, as the web's creators do (owner, 2026-11-04):
    // what an earlier visit took out, an input or the prompt, is not resumed by the next tap, nor by any
    // other way in.
    describe('a session an earlier visit saved', () => {
      const remixKey = creationDraftStorageKey(remixDraftScope('user-123', { generationId: 'gen-girl', postId: 'post-girl' }));
      /** AsyncStorage as the phone keeps it, so a later tap meets what an earlier visit saved. */
      const stored = new Map<string, string>();
      const removeGirlAndEmptyThePrompt = async (tree: renderer.ReactTestRenderer) => {
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Open details for Girl' }).props.onPress(); });
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Remove Girl' }).props.onPress(); });
        const buttons = nativeAlertState.alert.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === 'Remove')?.onPress?.();
          await Promise.resolve();
        });
        type(tree, '');
        await settle();
      };

      beforeEach(() => {
        stored.clear();
        draftStorage.getItem.mockImplementation(async (key: string) => stored.get(key) ?? null);
        draftStorage.setItem.mockImplementation(async (key: string, value: string) => { stored.set(key, value); });
        draftStorage.removeItem.mockImplementation(async (key: string) => { stored.delete(key); });
        authState.api.getRemixSourceBundle.mockResolvedValue(source);
      });

      it('is not resumed by the next tap, which restores the post again and drops it', async () => {
        const first = tap();
        const visit = await open(first.launchId);
        await renderer.act(async () => { first.control.land(first.href); });
        await settle();
        expect(promptOf(visit)).toBe('The girl from @girl is crying');
        await removeGirlAndEmptyThePrompt(visit);
        // What the next tap must not bring back: the visit saved the remix without Girl or a prompt.
        expect(JSON.parse(stored.get(remixKey)!)).toMatchObject({ remixRestored: true, video: { prompt: '', references: [] } });
        renderer.act(() => visit.unmount());

        const second = tap();
        const again = await open(second.launchId);
        await settle();
        // It waits for its source as a first visit does, and keeps nothing for another way in.
        expect(collectText(again.root)).toContain(RESTORING);
        expect(stored.has(remixKey)).toBe(false);
        // Priced while the start is out, so it can run the moment the answer comes.
        expect(action(again)).toMatchObject({ accessibilityLabel: 'Calculating…', disabled: true });

        await renderer.act(async () => { second.control.land(second.href); });
        await settle();

        expect(promptOf(again)).toBe('The girl from @girl is crying');
        expect(again.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
        expect(collectText(again.root)).not.toContain(RESTORING);
        expect(action(again)).toMatchObject({ accessibilityLabel: 'Generate · 8 credits', disabled: false });
      });

      // Profile → Posts' Remix, Recreate and links open the creator with no tap's launch.
      it('is not resumed by an opening without a tap either', async () => {
        const first = tap();
        const visit = await open(first.launchId);
        await renderer.act(async () => { first.control.land(first.href); });
        await settle();
        await removeGirlAndEmptyThePrompt(visit);
        expect(JSON.parse(stored.get(remixKey)!)).toMatchObject({ video: { prompt: '', references: [] } });
        renderer.act(() => visit.unmount());

        let fromProfile!: renderer.ReactTestRenderer;
        await renderer.act(async () => {
          fromProfile = renderer.create(
            <MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-girl', postId: 'post-girl' }} remixOpening="create-profile" onClose={onClose} />,
          );
        });
        await settle();

        expect(promptOf(fromProfile)).toBe('The girl from @girl is crying');
        expect(fromProfile.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
        expect(collectText(fromProfile.root)).not.toContain(RESTORING);
        expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(2);
      });

      // The creator is keyed afresh on its route for a new identity (`MediaCreationScreen`), the same
      // account signed out and in again included: that is still the same opening.
      it('is the opening’s own once it has saved, when the creator is keyed afresh on its route', async () => {
        const { control, href, launchId } = tap();
        const keyed = (key: string) => (
          <MediaCreationScreen key={key} initialTool="video" remixSource={{ generationId: 'gen-girl', postId: 'post-girl' }} remixLaunchId={launchId} remixOpening={`create-${launchId}`} onClose={onClose} />
        );
        let tree!: renderer.ReactTestRenderer;
        await renderer.act(async () => { tree = renderer.create(keyed('first')); });
        await renderer.act(async () => { control.land(href); });
        await settle();
        type(tree, 'My own scene with @girl');
        await settle();
        expect(JSON.parse(stored.get(remixKey)!)).toMatchObject({ video: { prompt: 'My own scene with @girl' } });

        await renderer.act(async () => { tree.update(keyed('again')); });
        await settle();

        expect(promptOf(tree)).toBe('My own scene with @girl');
        expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
        expect(collectText(tree.root)).not.toContain(RESTORING);
        expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      });

      // Only the creator's first load starts afresh. When every effect runs again over the open
      // creator (a hidden <Activity> shown, as Fast Refresh does), the session saved is its own.
      it('is the creator’s own once it has saved, when every effect runs again', async () => {
        const { control, href, launchId } = tap();
        const inActivity = (mode: 'visible' | 'hidden') => <React.Activity mode={mode}>{editor(launchId)}</React.Activity>;
        let tree!: renderer.ReactTestRenderer;
        await renderer.act(async () => { tree = renderer.create(inActivity('visible')); });
        await renderer.act(async () => { control.land(href); });
        await settle();
        type(tree, 'My own scene with @girl');
        await settle();
        const reads = () => draftStorage.getItem.mock.calls.filter(([key]) => key === remixKey).length;
        expect(reads()).toBe(0);

        await renderer.act(async () => { tree.update(inActivity('hidden')); });
        await renderer.act(async () => { tree.update(inActivity('visible')); });
        await settle();

        // The effects did run again: the session was read this time.
        expect(reads()).toBe(1);
        expect(promptOf(tree)).toBe('My own scene with @girl');
        expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Girl' })).not.toHaveLength(0);
        expect(collectText(tree.root)).not.toContain(RESTORING);
        expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      });
    });

    // A start that fails at once (offline) can answer before the creator's first render, which
    // takes a few hundred milliseconds on Android: the creator still finds its launch, and follows it.
    it('follows an answer that came before it opened', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      const refused = tap();
      void refused.control.close();
      const closed = await open(refused.launchId);
      await settle();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(promptOf(closed)).toBe('');
      expect(remixDraftWrites()).toEqual([]);

      const started = tap();
      started.control.land(started.href);
      const restored = await open(started.launchId);
      await settle();
      expect(promptOf(restored)).toBe('The girl from @girl is crying');
      expect(onClose).toHaveBeenCalledTimes(1);
    });

    // `/api/remix-source` keeps the start's gate, so a read sent before a free unlock is
    // recorded would be refused as still locked.
    it('reads the source only once a free unlock the tap takes is recorded', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      const { control, href, launchId } = tap({ readable: false });
      const tree = await open(launchId);
      await settle();
      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(collectText(tree.root)).toContain(RESTORING);

      await renderer.act(async () => { control.sourceReadable(); });
      await settle();
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);

      await renderer.act(async () => { control.land(href); });
      await settle();
      expect(promptOf(tree)).toBe('The girl from @girl is crying');
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
    });
  });

  // D4: a guest restores the source of its own or a linked creation; the server keeps
  // another creator's for accounts and answers a guest 403 REGISTRATION_REQUIRED.
  describe('a remix restore for a guest (D4)', () => {
    const SIGN_IN_LINE = 'Sign in to restore remix source media.';
    const RESTORING = 'Restoring the original prompt, settings, and references…';
    const source = { generation: { id: 'gen-1', title: 'Source', prompt: 'Restored prompt', category: 'image', model: 'nano-banana-2' }, result: null, inputs: { image: { elements: [] } }, workflowSettings: { model: 'nano-banana-2' }, restoreIssues: [] };
    const accountsOnly = () => new ApiError(
      'Create an account to use this feature.',
      403,
      { error: 'Create an account to use this feature.', code: 'REGISTRATION_REQUIRED' },
      undefined,
      'REGISTRATION_REQUIRED',
    );
    const editor = () => <MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-1', postId: 'post-1' }} />;
    // Past the quote's delay and the autosave's, and past every storage read a load makes.
    const settle = () => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    const promptOf = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value;
    const generate = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Generate ·');

    beforeEach(() => {
      authState.user = null;
      authState.identityUserId = 'guest-1';
      authState.isGuest = true;
    });

    it('restores the source of the guest’s own creation', async () => {
      authState.api.getRemixSourceBundle.mockResolvedValue(source);
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();

      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledWith('gen-1', { postId: 'post-1' });
      expect(promptOf(tree)).toBe('Restored prompt');
      expect(collectText(tree.root)).not.toContain(SIGN_IN_LINE);
      expect(collectText(tree.root)).not.toContain(RESTORING);
      expect(generate(tree).props.disabled).toBe(false);
    });

    it('says to sign in for another creator’s source, and leaves Generate to what the editor holds', async () => {
      authState.api.getRemixSourceBundle.mockRejectedValue(accountsOnly());
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();
      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('A scene of my own');
      });
      await settle();

      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      const text = collectText(tree.root);
      expect(text).toContain(SIGN_IN_LINE);
      expect(text).not.toContain('Create an account to use this feature.');
      expect(text).not.toContain(RESTORING);
      // Who may read the source, not a failed restore: Generate is not held for it.
      expect(promptOf(tree)).toBe('A scene of my own');
      expect(generate(tree).props.disabled).toBe(false);
      expect(readCreatorSession()?.outcome).not.toBe('restore_failed');
    });

    it('reads nothing, and says to sign in, with no identity at all', async () => {
      authState.identityUserId = null;
      authState.isGuest = false;
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();

      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(collectText(tree.root)).toContain(SIGN_IN_LINE);
    });

    // A retry would get the same answer: signing in is the way on, back to this remix.
    it.each([
      ['another creator’s source', () => { authState.api.getRemixSourceBundle.mockRejectedValue(accountsOnly()); }],
      ['no identity at all', () => { authState.identityUserId = null; authState.isGuest = false; }],
    ])('offers Sign in under the sign-in line for %s, in place of a retry', async (_label, arrange) => {
      arrange();
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();
      expect(collectText(tree.root)).toContain(SIGN_IN_LINE);
      expect(() => findPressableByText(tree.root, 'Retry restore')).toThrow();
      const reads = authState.api.getRemixSourceBundle.mock.calls.length;

      await renderer.act(async () => { findPressableByText(tree.root, 'Sign in').props.onPress(); });

      expect(routerState.push).toHaveBeenCalledTimes(1);
      expect(routerState.push).toHaveBeenCalledWith({
        pathname: '/join',
        params: { returnTo: '/create/image?remix=gen-1&remixPost=post-1' },
      });
      // Nothing is read again until the identity changes.
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(reads);
      // The other way on stays: the creator's own inputs.
      expect(findPressableByText(tree.root, 'Use available inputs')).toBeTruthy();
    });

    it('offers a retry, and no sign-in, for a restore that failed', async () => {
      authState.api.getRemixSourceBundle.mockRejectedValue(new Error('The source could not be read.'));
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(editor()); });
      await settle();

      expect(collectText(tree.root)).toContain('The source could not be read.');
      expect(findPressableByText(tree.root, 'Retry restore')).toBeTruthy();
      expect(() => findPressableByText(tree.root, 'Sign in')).toThrow();
    });
  });

  // The catalog reaches the screen after it mounts, so a restore usually starts in the same commit
  // as the catalog's first normalization of the default drafts, or after it. These cases deliver it
  // that way. Each update renders a fresh element: re-rendering the same element object lets React
  // skip the screen, and the catalog would never arrive.
  describe('remix restore while the catalog is still loading', () => {
    const girlSource = {
      generation: { id: 'gen-girl', title: 'The girl from @girl is crying', prompt: 'The girl from @girl is crying', category: 'video', model: 'seedance-2' },
      result: null,
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [{ id: 'element-girl', displayName: 'Girl', handle: '@girl', url: 'https://cdn.example.com/girl.png', storagePath: 'generation_inputs/owner/gen-girl/girl.png', sourceGenerationId: 'gen-girl' }],
          referenceVideos: [],
          referenceAudios: [],
        },
      },
      workflowSettings: { model: 'seedance-2', mode: '', aspectRatio: '9:16', resolution: '480p', duration: 4, sound: false, referenceMode: 'elements' },
      restoreIssues: [],
    };
    const motionSource = {
      generation: { id: 'gen-dance', title: 'Dance', prompt: 'Dance like the reference clip', category: 'video', model: 'kling-2.6' },
      result: null,
      inputs: {
        motion: {
          characterImage: { kind: 'image', url: 'https://cdn.example.com/hero.png', storagePath: 'generation_inputs/owner/gen-dance/hero.png', mediaType: 'image', fileName: 'hero.png' },
          referenceVideo: { kind: 'video', url: 'https://cdn.example.com/moves.mp4', storagePath: 'generation_inputs/owner/gen-dance/moves.mp4', mediaType: 'video', fileName: 'moves.mp4' },
        },
      },
      workflowSettings: { model: 'kling-2.6', mode: '720p', characterOrientation: 'video', duration: 8 },
      restoreIssues: [],
    };
    const imageSource = {
      generation: { id: 'gen-poster', title: 'Poster', prompt: 'A poster of @hero_product on a beach', category: 'image', model: 'gpt-image-2' },
      result: null,
      inputs: {
        image: {
          elements: [{ id: 'element-hero', displayName: 'Hero Product', handle: '@hero_product', url: 'https://cdn.example.com/hero.png', storagePath: 'generation_inputs/owner/gen-poster/hero.png', sourceGenerationId: 'gen-poster' }],
        },
      },
      workflowSettings: { model: 'gpt-image-2', aspectRatio: '9:16', resolution: '2K' },
      restoreIssues: [],
    };

    const creator = (tool: 'image' | 'video' | 'motion', generationId: string) => (
      <MediaCreationScreen initialTool={tool} remixSource={{ generationId, postId: `post-${generationId}` }} />
    );

    const wait = (ms: number) => renderer.act(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
    });

    const lastSavedSession = () => {
      const calls = draftStorage.setItem.mock.calls;
      return calls.length ? JSON.parse(calls[calls.length - 1][1] as string) : null;
    };

    /** Mounts before the catalog exists, delivers it, lets a network-delayed source land, then runs one more catalog update. */
    async function restoreWithLateCatalog(
      tool: 'image' | 'video' | 'motion',
      generationId: string,
      source: unknown,
      { sameCommitAsDraftRead = false }: { sameCommitAsDraftRead?: boolean } = {},
    ) {
      catalogState.catalog = null;
      let releaseSource: (value: unknown) => void = () => {};
      authState.api.getRemixSourceBundle.mockReturnValue(new Promise((resolve) => { releaseSource = resolve; }));
      let releaseDraftRead: (value: string | null) => void = () => {};
      if (sameCommitAsDraftRead) {
        draftStorage.getItem.mockReturnValueOnce(new Promise((resolve) => { releaseDraftRead = resolve; }));
      }
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(creator(tool, generationId)); });
      await renderer.act(async () => {
        if (sameCommitAsDraftRead) releaseDraftRead(null);
        catalogState.catalog = createRemixRestoreCatalog();
        tree.update(creator(tool, generationId));
      });
      await renderer.act(async () => {
        releaseSource(source);
        await Promise.resolve();
      });
      await wait(450);
      await renderer.act(async () => {
        catalogState.catalog = createRemixRestoreCatalog();
        tree.update(creator(tool, generationId));
      });
      await wait(450);
      return tree;
    }

    it('restores a Seedance 2 source as it was when the catalog arrives after the saved draft', async () => {
      const tree = await restoreWithLateCatalog('video', 'gen-girl', girlSource);

      expect(collectText(tree.root)).not.toContain('Model updated');
      expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('The girl from @girl is crying');
      const video = lastSavedSession()?.video;
      expect(video).toMatchObject({ model: 'seedance-2', aspectRatio: '9:16' });
      expect(video.catalogSettings).toEqual({ aspectRatio: '9:16', resolution: '480p', duration: 4, sound: false, referenceMode: 'elements' });
    });

    it('restores a Seedance 2 source as it was when the catalog and the saved draft land in one commit', async () => {
      const tree = await restoreWithLateCatalog('video', 'gen-girl', girlSource, { sameCommitAsDraftRead: true });

      expect(collectText(tree.root)).not.toContain('Model updated');
      const video = lastSavedSession()?.video;
      expect(video).toMatchObject({ model: 'seedance-2', aspectRatio: '9:16' });
      expect(video.catalogSettings).toEqual({ aspectRatio: '9:16', resolution: '480p', duration: 4, sound: false, referenceMode: 'elements' });
    });

    it('does not save the catalog defaults as edits when the app leaves while the source loads', async () => {
      catalogState.catalog = null;
      authState.api.getRemixSourceBundle.mockReturnValue(new Promise(() => {}));
      let first!: renderer.ReactTestRenderer;
      await renderer.act(async () => { first = renderer.create(creator('video', 'gen-girl')); });
      await renderer.act(async () => {
        catalogState.catalog = createRemixRestoreCatalog();
        first.update(creator('video', 'gen-girl'));
      });
      const appStateListeners = vi.mocked(AppState.addEventListener).mock.calls;
      const onAppStateChange = appStateListeners[appStateListeners.length - 1][1] as (state: string) => void;
      await renderer.act(async () => {
        onAppStateChange('background');
        await Promise.resolve();
      });

      const interrupted = lastSavedSession();
      expect(interrupted).toMatchObject({ remixRestored: false });
      for (const tool of ['image', 'video', 'motion'] as const) {
        expect(interrupted.remixEditedKeys[tool]).toEqual([]);
      }

      renderer.act(() => { first.unmount(); });
      mountedTrees.splice(mountedTrees.indexOf(first), 1);
      draftStorage.getItem.mockResolvedValue(JSON.stringify(interrupted));
      draftStorage.setItem.mockClear();
      authState.api.getRemixSourceBundle.mockResolvedValue(girlSource);
      let reopened!: renderer.ReactTestRenderer;
      await renderer.act(async () => { reopened = renderer.create(creator('video', 'gen-girl')); });
      await wait(450);
      await renderer.act(async () => {
        catalogState.catalog = createRemixRestoreCatalog();
        reopened.update(creator('video', 'gen-girl'));
      });

      expect(collectText(reopened.root)).not.toContain('Model updated');
      expect(lastSavedSession()?.video).toMatchObject({ model: 'seedance-2', aspectRatio: '9:16' });
    });

    it("keeps a motion source's prompt and inputs when the catalog default model differs from the draft's", async () => {
      await restoreWithLateCatalog('motion', 'gen-dance', motionSource);

      expect(lastSavedSession()?.motion).toMatchObject({
        model: 'kling-2.6',
        prompt: 'Dance like the reference clip',
        duration: 8,
        characterImage: expect.objectContaining({ fileName: 'hero.png' }),
        referenceVideo: expect.objectContaining({ fileName: 'moves.mp4' }),
      });
    });

    it("keeps an image source's aspect ratio and settings when the catalog default has other controls", async () => {
      const tree = await restoreWithLateCatalog('image', 'gen-poster', imageSource);

      expect(collectText(tree.root)).not.toContain('Model updated');
      const image = lastSavedSession()?.image;
      expect(image).toMatchObject({ model: 'gpt-image-2', aspectRatio: '9:16', resolution: '2K' });
      expect(image.catalogSettings).toEqual({ aspectRatio: '9:16', resolution: '2K' });
    });

    it('keeps a prompt typed and a model chosen while the source was still loading', async () => {
      const withWan = () => {
        const catalog = createRemixRestoreCatalog();
        const seedance = catalog.models.find((model) => model.id === 'seedance-2')!;
        return { ...catalog, models: [...catalog.models, { ...seedance, id: 'wan-2.7', displayName: 'Wan 2.7' }] };
      };
      catalogState.catalog = null;
      let releaseSource: (value: unknown) => void = () => {};
      authState.api.getRemixSourceBundle.mockReturnValue(new Promise((resolve) => { releaseSource = resolve; }));
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(creator('video', 'gen-girl')); });
      await renderer.act(async () => {
        catalogState.catalog = withWan();
        tree.update(creator('video', 'gen-girl'));
      });

      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('my own take');
      });
      renderer.act(() => {
        findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress();
      });
      renderer.act(() => {
        findPressableByText(tree.root, 'Wan 2.7').props.onPress();
      });
      await renderer.act(async () => {
        releaseSource(girlSource);
        await Promise.resolve();
      });
      await wait(450);

      expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('my own take');
      expect(lastSavedSession()?.video).toMatchObject({ model: 'wan-2.7', prompt: 'my own take' });
    });
  });

  it('prefills prompt-only create deep links without remix hydration', async () => {
    let tree: renderer.ReactTestRenderer | undefined;

    await renderer.act(async () => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" initialPrompt="hello from a deep link" />);
    });

    expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    expect(promptInput.props.value).toBe('hello from a deep link');
  });

  it('opens a searchable model dropdown and selects a filtered model', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    expect(collectText(tree!.root)).not.toContain('Search models');

    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Selected model').props.onPress();
    });

    let text = collectText(tree!.root);
    expect(text).toContain('Grok Imagine');
    expect(text).toContain('GPT Image 2');
    expect(text).toContain('Choose model');

    const searchInput = tree!.root.findByProps({ accessibilityLabel: 'Search model names' });
    renderer.act(() => {
      searchInput.props.onChangeText('grok');
    });

    text = collectText(tree!.root);
    expect(text).toContain('Grok Imagine');
    expect(text).not.toContain('GPT Image 2');

    renderer.act(() => {
      findPressableByText(tree!.root, 'Grok Imagine').props.onPress();
    });

    text = collectText(tree!.root);
    expect(text).toContain('Grok Imagine');
    expect(text.some((item) => item.includes('1K · 3:2'))).toBe(true);
  });

  it('removes the separate credits and cost cards', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const text = collectText(tree!.root);
    expect(text).not.toContain('Credits');
    expect(text).not.toContain('Cost');
    expect(text).toContain('Calculating…');
  });

  it('renders motion required inputs before the optional prompt', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });

    const text = collectText(tree!.root);
    expect(text.indexOf('Character image')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('Motion video')).toBeGreaterThan(text.indexOf('Character image'));
    expect(text.indexOf('Optional direction')).toBeGreaterThan(text.indexOf('Motion video'));
    expect(tree!.root.findByProps({ testID: 'motion-character-slot' })).toBeTruthy();
    expect(tree!.root.findByProps({ testID: 'motion-video-slot' })).toBeTruthy();
  });

  it('says once that the motion prompt is optional: its title, with no second "Optional" beside it', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });

    const text = collectText(tree!.root);
    expect(text.filter((item) => item === 'Optional direction')).toHaveLength(1);
    expect(text.filter((item) => item === 'Optional')).toHaveLength(0);
    expect(tree!.root.findAllByProps({ accessibilityLabel: 'Optional motion prompt' })).not.toHaveLength(0);
  });

  it('keeps the persistent generate bar above the tab bar', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
    });

    const scrollView = tree!.root.find((node) => String(node.type) === 'scrollview');
    expect(scrollView.props.style).not.toEqual(expect.objectContaining({
      marginBottom: expect.any(Number),
    }));
    expect(scrollView.props.contentContainerStyle.paddingBottom).toBeGreaterThan(100);
    // Must clear the mocked 24pt top inset. Asserting the exact pad here is what
    // let the header render under the status bar in a tab: the flat value looked
    // intentional, so the regression read as expected behaviour.
    expect(scrollView.props.contentContainerStyle.paddingTop).toBeGreaterThan(24);
    expect(collectText(tree!.root)).toContain('Calculating…');
    const basePaddingBottom = scrollView.props.contentContainerStyle.paddingBottom;

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a glossy product hero shot.');
    });

    expect(collectText(tree!.root)).toContain('Calculating…');
    const scrollViewWithReview = tree!.root.find((node) => String(node.type) === 'scrollview');
    expect(scrollViewWithReview.props.style).not.toEqual(expect.objectContaining({
      marginBottom: expect.any(Number),
    }));
    expect(scrollViewWithReview.props.contentContainerStyle.paddingBottom).toBe(basePaddingBottom);

    renderer.act(() => {
      promptInput.props.onFocus();
    });
    expect(collectText(tree!.root)).toContain('Calculating…');
    const focusedScrollView = tree!.root.find((node) => String(node.type) === 'scrollview');
    expect(focusedScrollView.props.contentContainerStyle.paddingBottom).toBe(basePaddingBottom);

    renderer.act(() => {
      promptInput.props.onBlur();
    });
    expect(collectText(tree!.root)).toContain('Calculating…');
    const blurredScrollView = tree!.root.find((node) => String(node.type) === 'scrollview');
    expect(blurredScrollView.props.contentContainerStyle.paddingBottom).toBe(basePaddingBottom);
  });

  // The page's end was padded for the bar alone, and a blocker stacks above the bar: two lines and the
  // Get credits button covered the page's last row on the Pixel 9a (redundant-UI audit, 2026-10-21). A
  // padding that followed the bar both ways dropped with the credits blocker while a re-quote was pending,
  // and a scroll view at its end keeps its offset as content grows, so the row went under it again.
  it.each(['image', 'video'] as const)('keeps room at the end of the %s page for the bar and its tallest blocker, and only adds to it', (tool) => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool={tool} />);
    });
    const paddingBottom = () => tree!.root.find((node) => String(node.type) === 'scrollview').props.contentContainerStyle.paddingBottom;
    const bar = () => tree!.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'creator-persistent-bar')[0];
    const layOutBar = (height: number) => renderer.act(() => {
      bar().props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 360, height } } });
    });
    const base = paddingBottom();

    // From the start: the bar's offset, the bar (72), the tallest blocker with its gap (59) and 28 to spare.
    expect(base).toBe(bar().props.style.bottom + 72 + 59 + 28);
    // Nothing over the bar, or two lines beside Get credits at the default text size: the room holds.
    layOutBar(72);
    expect(paddingBottom()).toBe(base);
    layOutBar(131);
    expect(paddingBottom()).toBe(base);
    // A larger text size makes the stack taller; the end follows it out, and not back in.
    layOutBar(170);
    expect(paddingBottom()).toBe(base + 39);
    layOutBar(72);
    expect(paddingBottom()).toBe(base + 39);
  });

  it('shows the authoritative server quote in the persistent bar', async () => {
    vi.useFakeTimers();
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'nano-banana-2',
      catalogRevision: 'test-catalog-rev',
      normalizedSettings: { aspectRatio: '4:5', resolution: '1K' },
      costCredits: 123,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
    });

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a glossy product hero shot.');
    });

    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(collectText(tree!.root)).toContain('Generate · 123 credits');
    vi.useRealTimers();
  });

  // A setting switched away and back, or a creator opened again on the same
  // draft, asked the server again for a run just priced.
  it('shows a price quoted for this very run minutes ago without asking again, until a refusal forgets it', async () => {
    vi.useFakeTimers();
    try {
      authState.api.quoteGenerationModel.mockResolvedValue({
        modelId: 'nano-banana-2',
        catalogRevision: 'test-catalog-rev',
        normalizedSettings: { aspectRatio: '4:5', resolution: '1K' },
        costCredits: 123,
      });
      const priced = async () => {
        let tree: renderer.ReactTestRenderer | undefined;
        renderer.act(() => {
          tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
        });
        const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
        renderer.act(() => {
          promptInput.props.onChangeText('Create a glossy product hero shot.');
        });
        await renderer.act(async () => {
          await vi.advanceTimersByTimeAsync(200);
        });
        const text = collectText(tree!.root);
        renderer.act(() => tree!.unmount());
        return text;
      };

      expect(await priced()).toContain('Generate · 123 credits');
      expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);
      expect(await priced()).toContain('Generate · 123 credits');
      expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);

      forgetQuotedCosts();
      expect(await priced()).toContain('Generate · 123 credits');
      expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not show bundled pricing before a server quote exists', () => {
    catalogState.catalog = null;
    catalogState.isLoading = true;

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
    });

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a glossy product hero shot.');
    });

    const text = collectText(tree!.root);
    expect(text).toContain('Calculating…');
    expect(text).not.toContain('Generate · 8 credits');
  });

  it('does not show bundled pricing in readiness when the catalog is unavailable', () => {
    catalogState.catalog = null;
    catalogState.isUnavailable = true;
    catalogState.error = new Error('Catalog unavailable');

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
    });

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a glossy product hero shot.');
    });

    const text = collectText(tree!.root);
    expect(text).not.toContain('Cost ready');
    expect(text).not.toContain('8 credits available for this generation.');
    expect(text).toContain('Catalog unavailable');
    expect(text).toContain('Retry settings');

    renderer.act(() => {
      findPressableByText(tree!.root, 'Retry settings').props.onPress();
    });
    expect(catalogState.refetch).toHaveBeenCalledTimes(1);
  });

  it('shows empty prompt enhancement feedback inside the prompt panel', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    renderer.act(() => {
      findPressableByText(tree!.root, 'Enhance · Fast · 2 credits').props.onPress();
    });

    const text = collectText(tree!.root);
    expect(text.indexOf('Add a prompt before enhancing.')).toBeGreaterThan(text.indexOf('Prompt'));
    expect(text.indexOf('Add a prompt before enhancing.')).toBeLessThan(text.indexOf('Reference images'));
  });

  it('shows an image preview after adding image references', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/hero.png',
      storagePath: 'uploads/user/hero.png',
      mimeType: 'image/png',
      fileName: 'hero.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });

    // Drawn from the picker's own copy this session, not the signed link to the whole upload.
    const thumbnail = tree!.root.find((node) => String(node.type) === 'stable-media-image' && node.props.url === 'file:///hero.png');
    expect(thumbnail.props).toEqual(expect.objectContaining({
      contentFit: 'cover',
      style: { width: '100%', height: '100%' },
    }));
    const referenceRail = tree!.root.findByProps({ testID: 'image-reference-rail' });
    expect(referenceRail.find((node) => String(node.type) === 'scrollview').props.horizontal).toBe(true);
  });

  it('shows a video preview after adding motion reference video', async () => {
    vi.mocked(pickMedia).mockResolvedValue({
      uri: 'file:///motion.mp4',
      fileName: 'motion.mp4',
      mimeType: 'video/mp4',
      fileSize: 4096,
      duration: 7200,
    } as never);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/motion.mp4',
      storagePath: 'uploads/user/motion.mp4',
      mimeType: 'video/mp4',
      fileName: 'motion.mp4',
      kind: 'video',
      durationSeconds: 7.2,
      sizeBytes: 4096,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });

    await renderer.act(async () => {
      await tree!.root.findByProps({ accessibilityLabel: 'Add motion video' }).props.onPress();
    });

    expect(uploadPickedMedia).toHaveBeenCalledWith(
      'file:///motion.mp4',
      expect.objectContaining({ durationSeconds: 7.2 }),
    );
    const previews = tree!.root.findAll((node) => String(node.type) === 'media-preview');
    // Letterboxed, so the clip fills its square tile and sits in the middle of
    // it: as a 4:5 card of the tile's height it was narrower and to the left.
    expect(previews).toContainEqual(expect.objectContaining({
      props: expect.objectContaining({
        kind: 'video',
        // The picker's own copy, while this session lasts.
        url: 'file:///motion.mp4',
        letterbox: true,
        nativeControls: false,
      }),
    }));
  });

  it('does not offer prompt insertion for Motion assets that are not named prompt references', async () => {
    vi.mocked(pickMedia).mockResolvedValue({
      uri: 'file:///character.png',
      fileName: 'character.png',
      mimeType: 'image/png',
      fileSize: 2048,
    } as never);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/character.png',
      storagePath: 'uploads/user/character.png',
      mimeType: 'image/png',
      fileName: 'character.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });
    await renderer.act(async () => {
      await tree!.root.findByProps({ accessibilityLabel: 'Add character image' }).props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for Character Image' }).props.onPress();
    });

    expect(collectText(tree!.root)).toContain('Reference details');
    expect(collectText(tree!.root).some((text) => text.startsWith('Insert @'))).toBe(false);
  });

  it('opens a larger reference preview when tapping the media thumbnail', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/hero.png',
      storagePath: 'uploads/user/hero.png',
      mimeType: 'image/png',
      fileName: 'hero.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });
    const thumbnail = tree!.root.find((node) => String(node.type) === 'stable-media-image' && node.props.url === 'file:///hero.png');
    expect(thumbnail.props).toEqual(expect.objectContaining({
      contentFit: 'cover',
      style: { width: '100%', height: '100%' },
    }));
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });

    const text = collectText(tree!.root);
    expect(text).toContain('Reference details');
    // Letterboxed: the whole reference, centred across the sheet. Without it the
    // preview was a 240pt card against the left edge (see media-preview.test).
    expect(tree!.root.findAll((node) => String(node.type) === 'media-preview')).toContainEqual(expect.objectContaining({
      props: expect.objectContaining({
        url: 'file:///hero.png',
        height: 300,
        letterbox: true,
      }),
    }));
  });

  it('lets creators rename image references and updates the prompt handle', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/hero.png',
      storagePath: 'uploads/user/hero.png',
      mimeType: 'image/png',
      fileName: 'hero.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Reference name for hero' }).props.onChangeText('Logo Sheet');
    });

    const nameInput = tree!.root.findByProps({ accessibilityLabel: 'Reference name for Logo Sheet' });
    expect(nameInput.props.value).toBe('Logo Sheet');
    expect(collectText(tree!.root).some((item) => item.includes('@logo_sheet'))).toBe(true);
  });

  it('suggests named references after @ and replaces the active query at the caret', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///flowers.png', fileName: 'flowers.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/flowers.png',
      storagePath: 'uploads/user/flowers.png',
      mimeType: 'image/png',
      fileName: 'flowers.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });

    let promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    renderer.act(() => promptInput.props.onFocus());
    renderer.act(() => promptInput.props.onChangeText('Use @flo for color'));
    promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    renderer.act(() => promptInput.props.onSelectionChange({ nativeEvent: { selection: { start: 8, end: 8 } } }));

    expect(tree!.root.findByProps({ testID: 'reference-mention-suggestions' })).toBeTruthy();
    expect(collectText(tree!.root)).toContain('@flowers');
    expect(collectText(tree!.root).some((item) => item.includes('Unknown element mention:'))).toBe(false);
    const suggestion = tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityLabel === 'Insert @flowers, flowers'
    ));
    renderer.act(() => suggestion.props.onPress());

    promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    expect(promptInput.props.value).toBe('Use @flowers for color');
    expect(tree!.root.findAllByProps({ testID: 'reference-mention-suggestions' })).toHaveLength(0);
  });

  // The menu is placed from layout the test renderer never reports: these drive it by hand, so a
  // menu left unplaced (and so unseen and untouchable on a phone) fails here (PR #759's review).
  describe('the @ menu over the prompt', () => {
    async function openMention(createNodeMock?: (element: React.ReactElement) => unknown) {
      vi.mocked(pickMediaList).mockResolvedValue([
        { uri: 'file:///flowers.png', fileName: 'flowers.png', mimeType: 'image/png', fileSize: 2048 } as never,
      ]);
      vi.mocked(uploadPickedMedia).mockResolvedValue({
        signedUrl: 'https://cdn.example.com/flowers.png',
        storagePath: 'uploads/user/flowers.png',
        mimeType: 'image/png',
        fileName: 'flowers.png',
        kind: 'image',
        durationSeconds: null,
        sizeBytes: 2048,
      });
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />, createNodeMock ? { createNodeMock } : undefined);
      });
      await renderer.act(async () => {
        await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
      });
      let promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
      renderer.act(() => promptInput.props.onFocus());
      renderer.act(() => promptInput.props.onChangeText('A bouquet on a table, lit from the left by @flo'));
      promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
      renderer.act(() => promptInput.props.onSelectionChange({ nativeEvent: { selection: { start: 47, end: 47 } } }));
      return tree!;
    }

    // The card 260 points tall, its field 190 points from 37 down and 360 wide; the prompt on two
    // lines, the mention on the second; a 34-point header over one 52-point row.
    function layOut(tree: renderer.ReactTestRenderer) {
      const fire = (testID: string, handler: string, ...args: unknown[]) => renderer.act(() => {
        tree.root.findByProps({ testID }).props[handler](...args);
      });
      fire('image-prompt-card', 'onLayout', { nativeEvent: { layout: { x: 0, y: 0, width: 362, height: 260 } } });
      fire('prompt-scroll-viewport', 'onLayout', { nativeEvent: { layout: { x: 1, y: 37, width: 360, height: 190 } } });
      fire('prompt-mention-measure', 'onTextLayout', {
        nativeEvent: {
          lines: [
            { text: 'A bouquet on a table, lit from the left by ', y: 0, height: 20 },
            { text: '@flo', y: 20, height: 20 },
          ],
        },
      });
      fire('reference-mention-header', 'onLayout', { nativeEvent: { layout: { x: 0, y: 0, width: 340, height: 34 } } });
      fire('reference-mention-list', 'onContentSizeChange', 340, 52);
    }

    const menuStyle = (tree: renderer.ReactTestRenderer) => {
      const menu = tree.root.findByProps({ testID: 'reference-mention-suggestions' });
      return { style: menu.props.style as Record<string, unknown>, pointerEvents: menu.props.pointerEvents };
    };

    it('stays unseen and untouchable until it is placed, then hangs under the mention’s line', async () => {
      const tree = await openMention();
      expect(menuStyle(tree)).toMatchObject({ pointerEvents: 'none', style: { opacity: 0 } });

      // The measuring copy is the field's text box: its width, size and line height.
      layOut(tree);
      const measure = tree.root.findByProps({ testID: 'prompt-mention-measure' });
      const field = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
      expect(measure.props.style).toMatchObject({ width: 360 - 2 * field.props.style.paddingHorizontal, fontSize: field.props.style.fontSize, lineHeight: field.props.style.lineHeight });

      // Under the second line: 37 + 12 + 20 + 20 + 4, inside the card's 1-point border.
      expect(menuStyle(tree)).toMatchObject({ pointerEvents: 'auto', style: { opacity: 1, top: 37 + 12 + 40 + 4 - 1, maxHeight: undefined } });
      expect(menuStyle(tree).style.bottom).toBeUndefined();
    });

    it('follows the field’s scroll', async () => {
      const tree = await openMention();
      layOut(tree);
      const field = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
      renderer.act(() => field.props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 20 } } }));
      expect(menuStyle(tree).style.top).toBe(37 + 12 + 20 + 4 - 1);
    });

    it('stands on the mention’s line when the keyboard covers the card under it', async () => {
      // The card's top 400 points down the window: its field 37 points further down.
      const tree = await openMention((element) => (element.props as { accessibilityLabel?: string }).accessibilityLabel === 'Generation prompt'
        ? {
          focus: () => undefined,
          blur: () => undefined,
          setSelection: () => undefined,
          measureInWindow: (callback: (x: number, y: number, width: number, height: number) => void) => callback(0, 437, 360, 190),
        }
        : null);
      layOut(tree);
      // The keyboard's top 10 points under the mention's line: 400 + 37 + 12 + 40 + 10.
      renderer.act(() => keyboardState.emit('keyboardDidShow', 499));
      const { style } = menuStyle(tree);
      expect(style.top).toBeUndefined();
      // Its foot 4 points over the line, which starts 37 + 12 + 20 down the card.
      expect(style.bottom).toBe(260 - 1 - (37 + 12 + 20 - 4));
      expect(style.opacity).toBe(1);

      renderer.act(() => keyboardState.emit('keyboardDidHide', 0));
      expect(menuStyle(tree).style.top).toBe(37 + 12 + 40 + 4 - 1);
    });
  });

  it('inserts a reference-details handle at the last prompt cursor instead of the end', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///flowers.png', fileName: 'flowers.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/flowers.png',
      storagePath: 'uploads/user/flowers.png',
      mimeType: 'image/png',
      fileName: 'flowers.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });

    let promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    renderer.act(() => promptInput.props.onFocus());
    renderer.act(() => promptInput.props.onChangeText('Place beside the vase.'));
    promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    renderer.act(() => promptInput.props.onSelectionChange({ nativeEvent: { selection: { start: 13, end: 13 } } }));
    renderer.act(() => promptInput.props.onBlur());
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for flowers' }).props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Insert @flowers').props.onPress();
    });

    promptInput = tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    expect(promptInput.props.value).toBe('Place beside @flowers the vase.');
  });

  // A prompt can name one reference more than once ("@ali walks in, then @ali waves"). The @ list
  // greyed out a reference the prompt already named and the insert refused it, the details
  // sheet's "Insert @…" included (owner, 2026-11-02: "we cant add the same ref").
  it('inserts a reference the prompt already names again, from the @ list and from its details', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([pickedImage('flowers.png')] as never);
    vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('flowers.png'));

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });
    const prompt = () => tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' });
    const typeAtEnd = (value: string) => {
      renderer.act(() => prompt().props.onChangeText(value));
      renderer.act(() => prompt().props.onSelectionChange({ nativeEvent: { selection: { start: value.length, end: value.length } } }));
    };
    renderer.act(() => prompt().props.onFocus());

    // The handle being typed is not a mention of its own: typed out in full, it is still new.
    typeAtEnd('Use @flowers');
    expect(findPressableByLabelPrefix(tree!.root, 'Insert @flowers').props.accessibilityLabel).toBe('Insert @flowers, flowers');
    expect(collectText(tree!.root)).not.toContain('In prompt');

    // A mention after the caret counts as much as one before it.
    renderer.act(() => prompt().props.onChangeText('Walk to @ then @flowers waves'));
    renderer.act(() => prompt().props.onSelectionChange({ nativeEvent: { selection: { start: 9, end: 9 } } }));
    expect(findPressableByLabelPrefix(tree!.root, 'Insert @flowers').props.accessibilityLabel).toBe('Insert @flowers, flowers, already in the prompt');

    typeAtEnd('Use @flowers for color, then @');
    const suggestion = findPressableByLabelPrefix(tree!.root, 'Insert @flowers, flowers, already in the prompt');
    expect(suggestion.props.disabled).toBeFalsy();
    expect(collectText(tree!.root)).toContain('In prompt');
    renderer.act(() => suggestion.props.onPress());
    expect(prompt().props.value).toBe('Use @flowers for color, then @flowers');
    expect(tree!.root.findAllByProps({ testID: 'reference-mention-suggestions' })).toHaveLength(0);

    renderer.act(() => prompt().props.onBlur());
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for flowers' }).props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Insert @flowers').props.onPress();
    });
    expect(prompt().props.value).toBe('Use @flowers for color, then @flowers @flowers');

    // Renamed, the reference takes every one of its mentions along.
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for flowers' }).props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Reference name for flowers' }).props.onChangeText('Roses');
    });
    expect(prompt().props.value).toBe('Use @roses for color, then @roses @roses');
  });

  it('keeps a cleared reference name blank, and its mention until a new name takes its place', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/hero.png',
      storagePath: 'uploads/user/hero.png',
      mimeType: 'image/png',
      fileName: 'hero.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Insert @hero').props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Reference name for hero' }).props.onChangeText('');
    });

    const clearedInput = tree!.root.findByProps({ accessibilityLabel: 'Reference name for hero.png' });
    expect(clearedInput.props.value).toBe('');
    const prompt = () => tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value;
    expect(prompt()).toContain('@hero');
    expect(collectText(tree!.root).some((item) => item.includes('Insert @hero'))).toBe(true);

    renderer.act(() => { clearedInput.props.onChangeText('Lead'); });
    expect(prompt()).toContain('@lead');
    expect(prompt()).not.toContain('@hero');
  });

  it('confirms reference removal and cleans its handle from the prompt', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/hero.png',
      storagePath: 'uploads/user/hero.png',
      mimeType: 'image/png',
      fileName: 'hero.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Insert @hero').props.onPress();
    });
    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toContain('@hero');

    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Remove hero' }).props.onPress();
    });
    expect(nativeAlertState.alert).toHaveBeenCalledWith(
      'Remove reference?',
      expect.stringContaining('@hero'),
      expect.any(Array),
      // `showConfirmDialog`'s fallback settles its promise on an Android
      // dismissal too, so the answer never strands the caller — see `lib/dialog`.
      expect.any(Object),
    );
    const buttons = nativeAlertState.alert.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
    // The removal runs when the confirmation resolves, a microtask after the
    // press, so the tick has to be flushed before the prompt is read back.
    await renderer.act(async () => {
      buttons.find((button) => button.text === 'Remove')?.onPress?.();
      await Promise.resolve();
    });

    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).not.toContain('@hero');
    expect(collectText(tree!.root)).toContain('Reference updated');
    expect(collectText(tree!.root).some((item) => item.includes('hero and @hero were removed'))).toBe(true);
  });

  it('shows rename persistence feedback in reference details', async () => {
    vi.mocked(pickMediaList).mockResolvedValue([
      { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
    ]);
    vi.mocked(uploadPickedMedia).mockResolvedValue({
      signedUrl: 'https://cdn.example.com/hero.png',
      storagePath: 'uploads/user/hero.png',
      mimeType: 'image/png',
      fileName: 'hero.png',
      kind: 'image',
      durationSeconds: null,
      sizeBytes: 2048,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    await renderer.act(async () => {
      await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Reference name for hero' }).props.onChangeText('Hero product');
    });
    expect(collectText(tree!.root)).toContain('Saving…');
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Reference name for Hero product' }).props.onBlur();
    });
    expect(collectText(tree!.root)).toContain('Saved to draft');
  });

  describe('the Reference details sheet', () => {
    /** The image composer with one uploaded picture, "hero", and its details sheet open. */
    async function openHeroDetails(hosted = (screen: React.ReactElement) => screen) {
      vi.mocked(pickMediaList).mockResolvedValue([
        { uri: 'file:///hero.png', fileName: 'hero.png', mimeType: 'image/png', fileSize: 2048 } as never,
      ]);
      vi.mocked(uploadPickedMedia).mockResolvedValue({
        signedUrl: 'https://cdn.example.com/hero.png',
        storagePath: 'uploads/user/hero.png',
        mimeType: 'image/png',
        fileName: 'hero.png',
        kind: 'image',
        durationSeconds: null,
        sizeBytes: 2048,
      });

      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(hosted(<MediaCreationScreen initialTool="image" />));
      });
      await renderer.act(async () => {
        await findPressableByLabelPrefix(tree!.root, 'Add reference images').props.onPress();
      });
      // Nothing has been asked of the keyboard or the back key by the page alone.
      expect(keyboardState.dismiss).not.toHaveBeenCalled();
      expect(backHandlerState.listeners.size).toBe(0);
      renderer.act(() => {
        tree!.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress();
      });
      return tree!;
    }

    function ancestors(node: renderer.ReactTestInstance) {
      const found: renderer.ReactTestInstance[] = [];
      for (let current = node.parent; current; current = current.parent) found.push(current);
      return found;
    }

    const nameField = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Reference name for hero' });
    /** The sheet's own scroll view: the nearest one above its name field. (With no overlay host in a test, the sheet draws in place, inside the page's.) */
    const sheetBody = (tree: renderer.ReactTestRenderer) => ancestors(nameField(tree)).find((node) => String(node.type) === 'scrollview')!;

    it('draws in the app’s own window, in an area that gives way to the keyboard, with its body in a scroll view', async () => {
      const tree = await openHeroDetails();
      const above = ancestors(nameField(tree));

      // A Modal is a window of its own on Android, where the keyboard tracker
      // reads nothing: the field sat under the keys while it was typed in.
      expect(above.some((node) => String(node.type) === 'modal')).toBe(false);
      expect(above.some((node) => node.props.testID === 'reference-details-keyboard-area')).toBe(true);

      // Both halves of the keyboard pairing: Android shortens the area and
      // scrolls the focused field into what is left of the scroll view; iOS
      // has the scroll view make the room itself.
      const body = sheetBody(tree);
      expect(body.props).toEqual(expect.objectContaining({
        automaticallyAdjustKeyboardInsets: true,
        // A row answers with the keyboard up; a touch on anything else in the body puts it away.
        keyboardShouldPersistTaps: 'handled',
      }));

      // The way out stays put while the body scrolls under it.
      const close = tree.root.findByProps({ accessibilityLabel: 'Close reference details' });
      expect(ancestors(close)).not.toContain(body);
      // And the area is the sheet's own, not the page's: the panel's height is a share of what it leaves.
      expect(ancestors(body).findIndex((node) => node.props.testID === 'reference-details-keyboard-area')).toBeGreaterThan(-1);
    });

    it('takes the keyboard from the page as it opens, and puts its own away as it closes', async () => {
      const tree = await openHeroDetails();
      // Opening over the prompt while it is being typed in: a Modal's window
      // took the keyboard by taking the focus, and an overlay takes nothing.
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(1);

      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Close reference details' }).props.onPress();
      });
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(2);
    });

    it('closes on Android’s back key, and gives the key back once it is closed', async () => {
      const tree = await openHeroDetails();
      expect(backHandlerState.listeners.size).toBe(1);

      let claimed: boolean | undefined;
      renderer.act(() => {
        claimed = [...backHandlerState.listeners][0]();
      });
      expect(claimed).toBe(true);
      expect(collectText(tree.root)).not.toContain('Reference details');
      expect(backHandlerState.listeners.size).toBe(0);
    });

    it('leaves showing the reference it was opened for, and takes no press while it does', async () => {
      const tree = await openHeroDetails();
      const surface = () => ancestors(nameField(tree)).find((node) => node.props.pointerEvents !== undefined);
      expect(surface()?.props.pointerEvents).toBe('auto');

      // A rename on the way: its "saved" line is part of what the panel is as tall as.
      renderer.act(() => {
        nameField(tree).props.onChangeText('hero');
      });
      renderer.act(() => {
        nameField(tree).props.onBlur();
      });
      expect(collectText(tree.root)).toContain('Saved to draft');

      animatedState.hold = true;
      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Close reference details' }).props.onPress();
      });
      // The page has dropped the reference; the panel is still on its way out
      // with the same rows, or it would change height under its own exit.
      const leaving = collectText(tree.root);
      expect(leaving).toContain('Reference details');
      expect(leaving).toContain('Insert @hero');
      expect(leaving.some((text) => text.startsWith('Replace media'))).toBe(true);
      expect(leaving).toContain('Saved to draft');
      expect(nameField(tree).props.value).toBe('hero');
      expect(surface()?.props.pointerEvents).toBe('none');

      renderer.act(() => finishAnimations());
      expect(collectText(tree.root)).not.toContain('Reference details');
    });

    // The draft keeps a name without its outer spaces, and the field drawn from the draft lost the space
    // after a word as it was typed: "Dance loop" came out "Danceloop", and answered to @danceloop.
    it('keeps the space between two words of a name as it is typed, and stores the name without its outer ones', async () => {
      const tree = await openHeroDetails();
      renderer.act(() => { shownNameField(tree).props.onChangeText(''); });
      typeOnName(tree, 'Dance ');
      expect(shownNameField(tree).props.value).toBe('Dance ');
      expect(tree.root.findByProps({ accessibilityLabel: 'Open details for Dance' })).toBeTruthy();

      typeOnName(tree, 'loop ');
      expect(shownNameField(tree).props.value).toBe('Dance loop ');
      expect(collectText(tree.root)).toContain('Insert @dance_loop');
      expect(tree.root.findByProps({ accessibilityLabel: 'Open details for Dance loop' })).toBeTruthy();

      // Left, the field shows the name the draft keeps.
      renderer.act(() => { shownNameField(tree).props.onBlur(); });
      expect(shownNameField(tree).props.value).toBe('Dance loop');
    });

    // The app's overlay host draws the sheet's rows a commit after the key that changed them. A name handed
    // down from above reached the field that late: it went back to the name before every key, then to the new
    // one, and Android's caret slipped a place back at each key inside a name (emulator, 2026-12-28).
    it('is never set back to the name before a key, drawn by the overlay host as in the app', async () => {
      followingTextInput.on = true;
      const tree = await openHeroDetails((screen) => <OverlayHost>{screen}</OverlayHost>);
      for (const name of ['heo', 'hetro', 'hetro ']) {
        renderer.act(() => { shownNameField(tree).props.onChangeText(name); });
        expect(shownNameField(tree).props.value).toBe(name);
      }
      expect(followingTextInput.setTo).toEqual([]);

      renderer.act(() => { shownNameField(tree).props.onBlur(); });
      expect(followingTextInput.setTo).toEqual(['hetro']);
    });

    it('opens on the stored name after closing on a name still being typed', async () => {
      const tree = await openHeroDetails();
      typeOnName(tree, ' ');
      expect(shownNameField(tree).props.value).toBe('hero ');
      // Closed with the field never left: no blur reaches it here.
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Close reference details' }).props.onPress(); });
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Open details for hero' }).props.onPress(); });
      expect(shownNameField(tree).props.value).toBe('hero');
    });

    /** The sheet's preview, and the panel whose first layout its slide waits for. */
    const sheetPreview = (tree: renderer.ReactTestRenderer) => sheetBody(tree).findAll((node) => String(node.type) === 'media-preview')[0];
    const sheetPanel = (tree: renderer.ReactTestRenderer) => ancestors(sheetBody(tree)).find((node) => typeof node.props.onLayout === 'function')!;

    it('holds a clip’s player back until the sheet has arrived, and keeps it while the sheet leaves', async () => {
      const tree = await openHeroDetails();
      // The slide has not begun: it waits for the panel's height.
      expect(sheetPreview(tree).props.playerHeld).toBe(true);

      animatedState.hold = true;
      renderer.act(() => {
        sheetPanel(tree).props.onLayout({ nativeEvent: { layout: { height: 584 } } });
      });
      // On its way in. A player is built on the main thread, where this slide
      // is drawn: built now, it took the first 32 to 197 ms out of it.
      expect(sheetPreview(tree).props.playerHeld).toBe(true);
      renderer.act(() => finishAnimations());
      expect(sheetPreview(tree).props.playerHeld).toBe(false);

      // Leaving, the player stays to the end: taken down as the exit began it
      // would be work on the thread that draws the exit, and a black box
      // sliding out where the clip had been.
      renderer.act(() => {
        tree.root.findByProps({ accessibilityLabel: 'Close reference details' }).props.onPress();
      });
      expect(sheetPreview(tree).props.playerHeld).toBe(false);
      renderer.act(() => finishAnimations());
      expect(collectText(tree.root)).not.toContain('Reference details');
    });

    it('takes a pull from its title as from its grabber, and leaves a touch-down on its body to the scroll view', async () => {
      type Config = Record<string, (...args: unknown[]) => boolean>;
      // For this case the double hands each responder's own config back as its
      // handlers, so the tree shows which view carries which.
      vi.mocked(PanResponder.create).mockImplementation(((config: unknown) => ({ panHandlers: { panConfig: config } })) as never);
      try {
        const tree = await openHeroDetails();
        const touch = { nativeEvent: { target: 57 }, stopPropagation: () => undefined };
        const title = tree.root.findByProps({ children: 'Reference details' });

        // The title row: taken as it lands, as the grabber's strip is, with no
        // question about where the body is scrolled to. The panel's own drag
        // waits for the body to be at its top, and with the keyboard up the
        // body has always scrolled a little: a pull from the title did nothing.
        const titleRow = ancestors(title).find((node) => node.props.panConfig)!;
        const header = titleRow.props.panConfig as Config;
        expect(header.onStartShouldSetPanResponder(touch, { dy: 0, dx: 0 })).toBe(true);
        expect('onMoveShouldSetPanResponderCapture' in header).toBe(false);

        // The panel: in its own window nothing above it takes an unowned
        // touch, so it waits for the pull. Held from its start, the touch is
        // intercepted from the scroll view inside on Android, and a slow drag
        // that began on the picture scrolled nothing.
        const panel = ancestors(titleRow).find((node) => node.props.panConfig && node.props.panConfig !== header)!.props.panConfig as Config;
        expect(panel.onStartShouldSetPanResponder(touch, { dy: 0, dx: 0 })).toBe(false);
        expect(panel.onMoveShouldSetPanResponder(touch, { dy: 12, dx: 0 })).toBe(true);
      } finally {
        vi.mocked(PanResponder.create).mockImplementation((() => ({ panHandlers: {} })) as never);
      }
    });
  });

  describe('the model picker', () => {
    /** The image composer with its model picker open. */
    function openPicker(options?: Parameters<typeof renderer.create>[1], within = (screen: React.ReactElement) => screen) {
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(within(<MediaCreationScreen initialTool="image" />), options);
      });
      // Nothing has been asked of the keyboard or the back key by the page alone.
      expect(keyboardState.dismiss).not.toHaveBeenCalled();
      expect(backHandlerState.listeners.size).toBe(0);
      renderer.act(() => {
        findPressableByLabelPrefix(tree!.root, 'Selected model').props.onPress();
      });
      return tree!;
    }

    function ancestors(node: renderer.ReactTestInstance) {
      const found: renderer.ReactTestInstance[] = [];
      for (let current = node.parent; current; current = current.parent) found.push(current);
      return found;
    }

    const searchField = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Search model names' });
    const closeButton = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Close model picker' });
    /** The picker's list: the scroll view its rows are in. */
    const modelList = (tree: renderer.ReactTestRenderer) => ancestors(findPressableByText(tree.root, 'Grok Imagine')).find((node) => String(node.type) === 'scrollview')!;

    it('draws in the app’s own window, in an area that gives way to the keyboard, with its list in a scroll view that does', () => {
      const tree = openPicker();
      const above = ancestors(searchField(tree));

      // A Modal is a window of its own on Android, where the keyboard tracker
      // reads nothing, and this one had no avoidance on either platform: with
      // the keys up the last three rows of sixteen could not be reached.
      expect(above.some((node) => String(node.type) === 'modal')).toBe(false);
      expect(above.some((node) => node.props.testID === 'model-picker-keyboard-area')).toBe(true);

      // Both halves of the keyboard pairing: Android shortens the area, and
      // the panel and its list with it; iOS has the list make the room itself.
      const list = modelList(tree);
      expect(list.props).toEqual(expect.objectContaining({
        automaticallyAdjustKeyboardInsets: true,
        // A model answers its press with the keyboard up; a touch on anything else in the list puts it away.
        keyboardShouldPersistTaps: 'handled',
      }));
      expect(ancestors(list).some((node) => node.props.testID === 'model-picker-keyboard-area')).toBe(true);

      // The search field and the way out stay put while the list scrolls under them.
      expect(above).not.toContain(list);
      expect(ancestors(closeButton(tree))).not.toContain(list);
    });

    // The search is held above the overlay host, which draws the sheet a commit after the key that changed it.
    // The field went back to the search before every key, then to the new one, and Android's caret slipped a
    // place back at each key inside it (emulator, 2026-12-28).
    it('is never set back to the search before a key, drawn by the overlay host as in the app', () => {
      followingTextInput.on = true;
      const tree = openPicker(undefined, (screen) => <OverlayHost>{screen}</OverlayHost>);
      const field = () => tree.root.find((node) => String(node.type) === 'textinput' && node.props.accessibilityLabel === 'Search model names');
      for (const search of ['gok', 'grok']) {
        renderer.act(() => { field().props.onChangeText(search); });
        expect(field().props.value).toBe(search);
      }
      expect(followingTextInput.setTo).toEqual([]);
      expect(collectText(tree.root)).toContain('Grok Imagine');
      expect(collectText(tree.root)).not.toContain('GPT Image 2');
    });

    it('takes the keyboard from the page as it opens, and puts its own away as it closes', () => {
      const tree = openPicker();
      // Opening over the prompt while it is being typed in: a Modal's window
      // took the keyboard by taking the focus, and an overlay takes nothing.
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(1);

      renderer.act(() => {
        closeButton(tree).props.onPress();
      });
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(2);
    });

    it('closes on Android’s back key, and gives the key back once it is closed', () => {
      const tree = openPicker();
      expect(backHandlerState.listeners.size).toBe(1);

      let claimed: boolean | undefined;
      renderer.act(() => {
        claimed = [...backHandlerState.listeners][0]();
      });
      expect(claimed).toBe(true);
      expect(collectText(tree.root)).not.toContain('Choose model');
      expect(backHandlerState.listeners.size).toBe(0);
    });

    it('leaves on the search it was showing, takes no press while it does, and opens next on every model', () => {
      const tree = openPicker();
      const surface = () => ancestors(searchField(tree)).find((node) => node.props.pointerEvents !== undefined);
      expect(surface()?.props.pointerEvents).toBe('auto');

      renderer.act(() => {
        searchField(tree).props.onChangeText('grok');
      });
      expect(collectText(tree.root)).not.toContain('GPT Image 2');

      animatedState.hold = true;
      renderer.act(() => {
        findPressableByText(tree.root, 'Grok Imagine').props.onPress();
      });
      // On its way out with the choice made. Cleared now, the search would let
      // every model back into the list under the sheet's own exit.
      const leaving = collectText(tree.root);
      expect(leaving).toContain('Choose model');
      expect(leaving).toContain('Grok Imagine');
      expect(leaving).not.toContain('GPT Image 2');
      expect(searchField(tree).props.value).toBe('grok');
      expect(surface()?.props.pointerEvents).toBe('none');

      renderer.act(() => finishAnimations());
      expect(collectText(tree.root)).not.toContain('Choose model');

      // The next opening starts from nothing typed. A Modal's `onDismiss` did
      // this on iOS only: on Android the picker reopened on its last search.
      animatedState.hold = false;
      renderer.act(() => {
        findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress();
      });
      expect(searchField(tree).props.value).toBe('');
      expect(collectText(tree.root)).toContain('GPT Image 2');
    });

    describe('over a catalog a release has arranged', () => {
      /** Two recommended models, one other current one, and two that a newer model replaced. */
      beforeEach(() => {
        const placed = (id: string, displayName: string, sortOrder: number, badge: string | null, description: string): GenerationModelDescriptor => ({
          ...parityImageModel(id, displayName, 2), sortOrder, badge, description, recommended: sortOrder < 10_000,
        });
        catalogState.catalog = parityCatalog([
          placed('nano-banana-2', 'Nano Banana 2.0', 10, 'Start here', 'Good at most things'),
          placed('kling-image', 'Kling Image 4.0', 20, null, 'Stills at 2K or 4K'),
          placed('flux', 'FLUX.3 Klein', 10_010, 'Quick', 'Low cost'),
          { ...placed('kling-image-old', 'Kling Image 3.0', 20_010, null, 'Newer version: Kling Image 4.0'), ...{ about: 'Kling edits with exact typography' } },
          placed('flux-old', 'FLUX.2', 20_020, null, 'Newer version: FLUX.3 Klein'),
        ]);
      });

      /** What the sheet reads, top to bottom, under its title. */
      const sheetText = (tree: renderer.ReactTestRenderer) => collectText(tree.root.findAll((node) => node.props.testID === 'model-picker-keyboard-area')[0]);
      const olderFold = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Older versions');
      const row = (tree: renderer.ReactTestRenderer, name: string) => findPressableByLabelPrefix(tree.root, `${name}.`);
      const reopen = (tree: renderer.ReactTestRenderer) => renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress(); });

      it('is titled alone, and draws the parts in the catalog’s order with the older versions folded', () => {
        const tree = openPicker();
        expect(sheetText(tree)).toEqual([
          'Choose model',
          'Recommended', 'Nano Banana 2.0', 'Start here', 'Good at most things', 'Kling Image 4.0', 'Stills at 2K or 4K',
          'More models, newest first', 'FLUX.3 Klein', 'Quick', 'Low cost',
          'Older versions (2)',
        ]);
        expect(olderFold(tree).props.accessibilityState).toEqual({ expanded: false });

        renderer.act(() => { olderFold(tree).props.onPress(); });
        expect(sheetText(tree).slice(-5)).toEqual(['Older versions (2)', 'Kling Image 3.0', 'Newer version: Kling Image 4.0', 'FLUX.2', 'Newer version: FLUX.3 Klein']);
        renderer.act(() => { olderFold(tree).props.onPress(); });
        expect(sheetText(tree)).not.toContain('Kling Image 3.0');

        // Left open, it is folded again at the next opening: the model in use is no older version.
        renderer.act(() => { olderFold(tree).props.onPress(); });
        renderer.act(() => { closeButton(tree).props.onPress(); });
        reopen(tree);
        expect(olderFold(tree).props.accessibilityState).toEqual({ expanded: false });
      });

      it('opens unfolded on an older version in use, and holds the fold still while a pick takes the sheet away', () => {
        const tree = openPicker();
        renderer.act(() => { olderFold(tree).props.onPress(); });
        renderer.act(() => { row(tree, 'FLUX.2').props.onPress(); });
        reopen(tree);
        expect(olderFold(tree).props.accessibilityState).toEqual({ expanded: true });
        expect(row(tree, 'FLUX.2').props.accessibilityState).toMatchObject({ selected: true });

        animatedState.hold = true;
        renderer.act(() => { row(tree, 'Kling Image 4.0').props.onPress(); });
        // The model in use is a current one now, and the sheet is still sliding out over these rows.
        expect(row(tree, 'Kling Image 4.0').props.accessibilityState).toMatchObject({ selected: true });
        expect(sheetText(tree)).toContain('FLUX.2');
        renderer.act(() => finishAnimations());
        animatedState.hold = false;
        reopen(tree);
        expect(olderFold(tree).props.accessibilityState).toEqual({ expanded: false });
      });

      it('goes down to the older versions a press opens, and stays where it is otherwise', () => {
        const list = railScroller('model-picker-list');
        const tree = openPicker(list.options);
        /** The part under the fold is laid out, as Fabric says after each change of its height. */
        const layOutOlder = (y: number) => renderer.act(() => {
          ancestors(olderFold(tree)).find((node) => String(node.type) === 'view' && node.props.onLayout)!
            .props.onLayout({ nativeEvent: { layout: { x: 0, y, width: 350, height: 180 } } });
        });
        layOutOlder(620);
        expect(list.scrollTo).not.toHaveBeenCalled();

        renderer.act(() => { olderFold(tree).props.onPress(); });
        layOutOlder(620);
        expect(list.scrollTo.mock.calls).toEqual([[{ y: 620, animated: true }]]);
        // The rows above grow as their prices land: the creator is reading, and the list stays put.
        layOutOlder(640);
        renderer.act(() => { olderFold(tree).props.onPress(); });
        layOutOlder(640);
        expect(list.scrollTo).toHaveBeenCalledTimes(1);

        try {
          motionState.reduced = true;
          renderer.act(() => { olderFold(tree).props.onPress(); });
          layOutOlder(640);
          expect(list.scrollTo).toHaveBeenLastCalledWith({ y: 640, animated: false });
        } finally {
          motionState.reduced = false;
        }
      });

      it('searches names, words, lines and what each model is as one flat list, the older versions among the results', () => {
        const tree = openPicker();
        const search = (query: string) => {
          renderer.act(() => { searchField(tree).props.onChangeText(query); });
          return sheetText(tree).slice(1);
        };
        expect(search('kling image')).toEqual(['Kling Image 4.0', 'Stills at 2K or 4K', 'Kling Image 3.0', 'Newer version: Kling Image 4.0']);
        expect(search('quick')).toEqual(['FLUX.3 Klein', 'Quick', 'Low cost']);
        expect(search('stills')).toEqual(['Kling Image 4.0', 'Stills at 2K or 4K']);
        expect(search('typography')).toEqual(['Kling Image 3.0', 'Newer version: Kling Image 4.0']);
        expect(search('nothing like it')).toEqual(['No models found.']);
        expect(search('')[0]).toBe('Recommended');
      });

      it('shows a search from its first result, wherever the list was scrolled to', () => {
        const list = railScroller('model-picker-list');
        const tree = openPicker(list.options);
        renderer.act(() => { searchField(tree).props.onChangeText('kling'); });
        expect(list.scrollTo.mock.calls).toEqual([[{ y: 0, animated: false }]]);
      });
    });

    it('takes a pull from its title as from its grabber, and leaves a touch-down on its list to the scroll view', () => {
      type Config = Record<string, (...args: unknown[]) => boolean>;
      // For this case the double hands each responder's own config back as its
      // handlers, so the tree shows which view carries which.
      vi.mocked(PanResponder.create).mockImplementation(((config: unknown) => ({ panHandlers: { panConfig: config } })) as never);
      try {
        const tree = openPicker();
        const touch = { nativeEvent: { target: 57 }, stopPropagation: () => undefined };
        const title = tree.root.findByProps({ children: 'Choose model' });

        // The title row: taken as it lands, as the grabber's strip is, with no
        // question about where the list is scrolled to. The panel's own drag
        // waits for the list to be at its top: a pull from the title did
        // nothing once the list had scrolled.
        const titleRow = ancestors(title).find((node) => node.props.panConfig)!;
        const header = titleRow.props.panConfig as Config;
        expect(header.onStartShouldSetPanResponder(touch, { dy: 0, dx: 0 })).toBe(true);
        expect('onMoveShouldSetPanResponderCapture' in header).toBe(false);

        // The panel: in its own window nothing above it takes an unowned
        // touch, so it waits for the pull. Held from its start, the touch is
        // intercepted from the list on Android at the finger's next movement.
        const panel = ancestors(titleRow).find((node) => node.props.panConfig && node.props.panConfig !== header)!.props.panConfig as Config;
        expect(panel.onStartShouldSetPanResponder(touch, { dy: 0, dx: 0 })).toBe(false);
        expect(panel.onMoveShouldSetPanResponder(touch, { dy: 12, dx: 0 })).toBe(true);
      } finally {
        vi.mocked(PanResponder.create).mockImplementation((() => ({ panHandlers: {} })) as never);
      }
    });
  });

  // D9: the catalog's New models at the top of the Create tab, read from the pages the screen
  // already has, and opened the way a pick from the model picker is.
  describe('the What’s new strip', () => {
    const [newInTwoKinds, noneNew] = whatsNewContract.cases;
    /** A fixture case as the catalog read hands it over: summaries, by sortOrder and then id. */
    const summaries = (models: readonly { id: string; kind: string; badge: string | null; sortOrder: number; displayName: string }[]): ModelCatalogSummary[] => models
      .map((model) => ({ ...model, kind: model.kind as ModelCatalogKind, description: `${model.displayName} summary`, recommended: false }))
      .sort((left, right) => left.sortOrder - right.sortOrder || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    /** Orbit Max and Pixel Flash as the catalog describes them once their details are in. */
    const orbitMax = (): GenerationModelDescriptor => ({ ...parityKlingVideo(), id: 'orbit-max', displayName: 'Orbit Max', badge: 'new', recommended: false, sortOrder: 60 });
    const pixelFlash = (): GenerationModelDescriptor => ({ ...parityImageModel('pixel-flash', 'Pixel Flash', 2), badge: 'NEW', sortOrder: 50 });
    const strips = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'whats-new-models');
    const chips = (tree: renderer.ReactTestRenderer) => strips(tree)[0].findAll((node) => String(node.type) === 'pressable');
    const chip = (tree: renderer.ReactTestRenderer, label: string) => chips(tree).find((node) => node.props.accessibilityLabel === label)!;
    const toolTab = (tree: renderer.ReactTestRenderer, title: string) => tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === title);
    const modelChip = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel as string;
    const generateButton = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Generate');
    /** Mounted, with the drafts read back from storage before anything is pressed. */
    const open = async (element: React.ReactElement) => {
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(element); });
      await renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
      return tree;
    };

    it('lists the fixture’s models in its order from the screen’s catalog read, under the header and above the composer', async () => {
      catalogState.summaries = summaries(newInTwoKinds.models);
      const tree = await open(<MediaCreationScreen initialTool="image" insideTab />);

      expect(chips(tree).map((node) => node.props.accessibilityLabel)).toEqual(['Pixel Flash, Image', 'Orbit Max, Video', 'Aurora, Image', 'Orbit, Video']);
      const text = collectText(tree.root);
      expect(text.indexOf('Motion')).toBeLessThan(text.indexOf('What’s new'));
      expect(text.indexOf('What’s new')).toBeLessThan(text.indexOf('Prompt'));
    });

    it('switches to the tapped model’s tool with the model in that tool’s draft, and leaves the others’ alone', async () => {
      catalogState.catalog = createTestGenerationModelCatalog([orbitMax()]);
      catalogState.summaries = summaries(newInTwoKinds.models);
      const tree = await open(<MediaCreationScreen initialTool="image" insideTab />);
      expect(modelChip(tree)).toContain('Nano Banana 2.0');

      renderer.act(() => { chip(tree, 'Orbit Max, Video').props.onPress(); });

      expect(toolTab(tree, 'Video').props.accessibilityState).toEqual({ selected: true });
      expect(modelChip(tree)).toBe('Selected model Orbit Max. Change model');
      expect(chip(tree, 'Orbit Max, Video').props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
      // Its details were in, so the pick landed without the picker.
      expect(collectText(tree.root)).not.toContain('Choose model');

      renderer.act(() => { toolTab(tree, 'Image').props.onPress(); });
      expect(modelChip(tree)).toContain('Nano Banana 2.0');
    });

    // Search's row for a catalog model nobody has posted with opens its creator on it (2026-11-15).
    it('opens on the model its link names, chosen as the picker chooses one, once the catalog is confirmed', async () => {
      catalogState.catalog = createTestGenerationModelCatalog([orbitMax()]);
      catalogState.isCheckingRevision = true;
      const tree = await open(<MediaCreationScreen initialTool="video" initialModel="orbit-max" />);
      // Asked for with the drafts' models, and not chosen on a stored catalog a release may have replaced.
      expect(catalogHookCalls.selectedIds).toContain('orbit-max');
      expect(modelChip(tree)).not.toContain('Orbit Max');

      // The network confirms the revision: the screen draws again with it.
      catalogState.isCheckingRevision = false;
      await renderer.act(async () => { tree.update(<MediaCreationScreen initialTool="video" initialModel="orbit-max" />); });
      expect(modelChip(tree)).toBe('Selected model Orbit Max. Change model');
    });

    it('keeps the draft\'s own model for a link model this creator cannot run, and says so (review of #828, N13)', async () => {
      catalogState.catalog = createTestGenerationModelCatalog([orbitMax()]);
      const tree = await open(<MediaCreationScreen initialTool="image" initialModel="orbit-max" />);
      expect(modelChip(tree)).toContain('Nano Banana 2.0');
      // The creators' own words for a model asked for and not given, as a remix's is.
      expect(collectText(tree.root)).toContain('Model updated');
      expect(collectText(tree.root)).toContain('Orbit Max is no longer available. Switched to Nano Banana 2.0.');
      // Dropped, it is no longer asked for: it would hold the creator unavailable through a catalog error.
      expect(catalogHookCalls.selectedIds).not.toContain('orbit-max');
    });

    it('turns the chip while the model’s details load, holds Generate, and lands the model without the picker', async () => {
      vi.useFakeTimers();
      const full = createTestGenerationModelCatalog([pixelFlash()]);
      catalogState.summaries = summaries(newInTwoKinds.models);
      let release: () => void = () => undefined;
      catalogState.loadDetails = async () => {
        await new Promise<void>((resolve) => { release = resolve; });
        catalogState.catalog = full;
        return full;
      };
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => { tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />); });
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('A bottle on linen'); });
      await renderer.act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(generateButton(tree).props.disabled).toBe(false);

      renderer.act(() => { chip(tree, 'Pixel Flash, Image').props.onPress(); });

      expect(chip(tree, 'Pixel Flash, Image').findAllByProps({ testID: 'whats-new-model-loading' })).not.toHaveLength(0);
      expect(chips(tree).map((node) => node.props.disabled)).toEqual([true, true, true, true]);
      expect(modelChip(tree)).toContain('Nano Banana 2.0');
      expect(generateButton(tree).props.disabled).toBe(true);
      // A picker opened for the wait would only shut itself, its row often below the ones in view.
      expect(collectText(tree.root)).not.toContain('Choose model');

      await renderer.act(async () => {
        release();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(modelChip(tree)).toBe('Selected model Pixel Flash. Change model');
      expect(tree.root.findAllByProps({ testID: 'whats-new-model-loading' })).toHaveLength(0);
      expect(chip(tree, 'Pixel Flash, Image').props.accessibilityState).toEqual(expect.objectContaining({ selected: true, disabled: false }));
      expect(collectText(tree.root)).not.toContain('Choose model');
    });

    it('says under the strip why a model could not be picked, and tries again from its chip', async () => {
      const full = createTestGenerationModelCatalog([orbitMax()]);
      catalogState.summaries = summaries(newInTwoKinds.models);
      const loadDetails = vi.fn()
        .mockRejectedValueOnce(new Error('Could not load model settings.'))
        .mockImplementationOnce(async () => {
          catalogState.catalog = full;
          return full;
        });
      catalogState.loadDetails = loadDetails;
      const tree = await open(<MediaCreationScreen initialTool="image" insideTab />);

      await renderer.act(async () => {
        chip(tree, 'Orbit Max, Video').props.onPress();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(toolTab(tree, 'Video').props.accessibilityState).toEqual({ selected: true });
      const failure = strips(tree)[0].find((node) => String(node.type) === 'text' && node.props.accessibilityRole === 'alert');
      expect(failure.props.children).toBe('Could not load model settings.');
      expect(modelChip(tree)).toContain('Kling 3.0 Cinematic');
      expect(chip(tree, 'Orbit Max, Video').props.disabled).toBe(false);

      await renderer.act(async () => {
        chip(tree, 'Orbit Max, Video').props.onPress();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(loadDetails).toHaveBeenCalledTimes(2);
      expect(modelChip(tree)).toBe('Selected model Orbit Max. Change model');
      expect(strips(tree)[0].findAll((node) => String(node.type) === 'text' && node.props.accessibilityRole === 'alert')).toHaveLength(0);
    });

    it('drops a pick still loading when the tool changes, and leaves that tool’s draft alone', async () => {
      const full = createTestGenerationModelCatalog([orbitMax()]);
      catalogState.summaries = summaries(newInTwoKinds.models);
      let release: () => void = () => undefined;
      catalogState.loadDetails = async () => {
        await new Promise<void>((resolve) => { release = resolve; });
        catalogState.catalog = full;
        return full;
      };
      const tree = await open(<MediaCreationScreen initialTool="image" insideTab />);

      renderer.act(() => { chip(tree, 'Orbit Max, Video').props.onPress(); });
      expect(tree.root.findAllByProps({ testID: 'whats-new-model-loading' })).not.toHaveLength(0);
      renderer.act(() => { toolTab(tree, 'Image').props.onPress(); });
      expect(tree.root.findAllByProps({ testID: 'whats-new-model-loading' })).toHaveLength(0);

      await renderer.act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      renderer.act(() => { toolTab(tree, 'Video').props.onPress(); });

      expect(modelChip(tree)).toContain('Kling 3.0 Cinematic');
    });

    it('keeps the tool while a run is going, back on the run, and picks nothing', async () => {
      vi.useFakeTimers();
      authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      catalogState.summaries = summaries(newInTwoKinds.models);
      const loadDetails = vi.fn(async () => catalogState.catalog);
      catalogState.loadDetails = loadDetails;
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => { tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />); });
      renderer.act(() => {
        tree.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Create an editorial product image.');
      });
      await renderer.act(async () => { await vi.advanceTimersByTimeAsync(200); });
      await renderer.act(async () => {
        void findPressableByText(tree.root, 'Generate · 8 credits').props.onPress();
        await vi.advanceTimersByTimeAsync(0);
      });
      renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Minimize generation').props.onPress(); });
      expect(collectText(tree.root)).not.toContain('Creating image');

      renderer.act(() => { chip(tree, 'Orbit Max, Video').props.onPress(); });

      expect(toolTab(tree, 'Image').props.accessibilityState).toEqual({ selected: true });
      expect(collectText(tree.root)).toContain('Creating image');
      expect(collectText(tree.root)).not.toContain('Choose model');
      expect(loadDetails).not.toHaveBeenCalled();
    });

    it('draws nothing when no model carries New, or while the catalog is still loading', async () => {
      catalogState.summaries = summaries(newInTwoKinds.models);
      expect(strips(await open(<MediaCreationScreen initialTool="image" insideTab />))).toHaveLength(1);

      catalogState.summaries = summaries(noneNew.models);
      expect(strips(await open(<MediaCreationScreen initialTool="image" insideTab />))).toHaveLength(0);

      catalogState.catalog = null;
      catalogState.summaries = null;
      catalogState.isLoading = true;
      expect(strips(await open(<MediaCreationScreen initialTool="video" insideTab />))).toHaveLength(0);
    });

    it('is the Create tab’s alone: not on a creator opened from a link, nor on a first creation', async () => {
      catalogState.summaries = summaries(newInTwoKinds.models);

      expect(strips(await open(<MediaCreationScreen initialTool="image" insideTab />))).toHaveLength(1);
      expect(strips(await open(<MediaCreationScreen initialTool="image" />))).toHaveLength(0);
      expect(strips(await open(<MediaCreationScreen initialTool="image" insideTab guided />))).toHaveLength(0);
    });
  });

  describe('the parameter sheet', () => {
    type Config = Record<string, (...args: unknown[]) => unknown>;

    /**
     * The image composer with its parameter sheet open. The double hands each
     * responder's own config back as its handlers, so the tree shows which
     * view carries which.
     */
    function openParameters() {
      vi.mocked(PanResponder.create).mockImplementation(((config: unknown) => ({ panHandlers: { panConfig: config } })) as never);
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />);
      });
      renderer.act(() => {
        findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
      });
      return tree!;
    }

    afterEach(() => {
      vi.mocked(PanResponder.create).mockImplementation((() => ({ panHandlers: {} })) as never);
    });

    function ancestors(node: renderer.ReactTestInstance) {
      const found: renderer.ReactTestInstance[] = [];
      for (let current = node.parent; current; current = current.parent) found.push(current);
      return found;
    }

    const touch = { nativeEvent: { target: 57 }, stopPropagation: () => undefined };
    const sheetPanel = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ testID: 'creator-parameter-sheet' });
    const isOpen = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'creator-parameter-sheet' }).length > 0;
    /** The row the title and the close button are in, and the responder it carries. */
    const titleRow = (tree: renderer.ReactTestRenderer) => (
      ancestors(sheetPanel(tree).findByProps({ children: 'Generation parameters' })).find((node) => node.props.panConfig)!
    );

    it('takes a pull from its title as from its grabber, wherever its list is scrolled to', () => {
      const tree = openParameters();
      const panel = sheetPanel(tree).props.panConfig as Config;
      const header = titleRow(tree).props.panConfig as Config;

      // The title row has a responder of its own, the grabber's: taken as the
      // touch lands, with no question about the list. Left to the panel, a pull
      // from the title waited for the list to be at its top, and did nothing
      // once the list had scrolled.
      expect(header).not.toBe(panel);
      expect('onMoveShouldSetPanResponderCapture' in header).toBe(false);

      const list = sheetPanel(tree).find((node) => String(node.type) === 'scrollview');
      renderer.act(() => {
        list.props.onScroll({ nativeEvent: { contentOffset: { y: 120 } } });
      });
      // Scrolled into the list, a downward pull on the panel is the list's to scroll back.
      expect(panel.onMoveShouldSetPanResponderCapture(touch, { dy: 12, dx: 0 })).toBe(false);
      // The row still takes the touch-down, and a pull that began on its close
      // button, which reaches the row as a move.
      expect(header.onStartShouldSetPanResponder(touch, { dy: 0, dx: 0 })).toBe(true);
      expect(header.onMoveShouldSetPanResponder(touch, { dy: 12, dx: 0 })).toBe(true);

      renderer.act(() => {
        header.onPanResponderGrant(touch, { dy: 0, dx: 0 });
        header.onPanResponderMove(touch, { dy: 140, dx: 0 });
        header.onPanResponderRelease(touch, { dy: 140, dx: 0, vy: 0 });
      });
      expect(isOpen(tree)).toBe(false);
    });

    it('keeps its panel taking a touch-down, as a sheet in a Modal has to, and its close button a press', () => {
      const tree = openParameters();
      const panel = sheetPanel(tree).props.panConfig as Config;

      // It holds no field, so it is still a Modal, and the two go together:
      // inside a Modal on Android a view that declines a touch-down is never
      // asked about the moves after it, so the panel takes a touch nothing
      // below it wanted. The three sheets drawn in the app's own window ask
      // their panels to wait instead; moved there, this one would have to too.
      expect(ancestors(sheetPanel(tree)).some((node) => String(node.type) === 'modal')).toBe(true);
      expect(panel.onStartShouldSetPanResponder(touch, { dy: 0, dx: 0 })).toBe(true);

      // The way out sits in the title row, below the row's responder: a press
      // that lands on it is asked of the button first.
      const close = tree.root.findByProps({ accessibilityLabel: 'Close generation parameters' });
      expect(String(close.type)).not.toBe('view');
      expect(ancestors(close)).toContain(titleRow(tree));
      expect(titleRow(tree).props.panConfig).not.toBe(panel);
      renderer.act(() => {
        close.props.onPress();
      });
      expect(isOpen(tree)).toBe(false);
    });
  });

  it('keeps model selection out of the parameter sheet', () => {
    authState.credits = 1_234;
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });
    const text = collectText(tree!.root);
    expect(text).toContain('Generation parameters');
    expect(text).toContain('Output format');
    expect(text).toContain('Available balance');
    expect(text).toContain('1,234 credits');
    expect(tree!.root.findByProps({ accessibilityLabel: 'Available balance, 1,234 credits' })).toBeTruthy();
    expect(text).not.toContain('Choose model');
    expect(text).not.toContain('Search models');
  });

  it('renders truthful fixed output format, image-accent selections, and ordered aspect ratios', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });

    expect(tree!.root.findByProps({ testID: 'read-only-parameter-value' }).props.accessibilityLabel).toBe('JPG. Fixed for this model');
    expect(tree!.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'JPG')).toHaveLength(0);
    expect(tree!.root.findByProps({ accessibilityLabel: 'Close generation parameters' })).toBeTruthy();

    const ratioLabels = tree!.root.findAll((node) => (
      String(node.type) === 'pressable'
      && ['1:1', '4:5', '3:2'].includes(String(node.props.accessibilityLabel))
    )).map((node) => node.props.accessibilityLabel);
    expect(ratioLabels).toEqual(['1:1', '4:5', '3:2']);

    const selectedRatio = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === '4:5');
    expect(selectedRatio.props.accessibilityState.selected).toBe(true);
    expect(selectedRatio.props.style.borderColor).toBe('#73bff28a');
    expect(selectedRatio.props.style).toEqual(expect.objectContaining({ minHeight: 48, width: '23%' }));

    const squarePreview = tree!.root.findByProps({ testID: 'aspect-ratio-preview-1:1' }).props.style;
    const portraitPreview = tree!.root.findByProps({ testID: 'aspect-ratio-preview-4:5' }).props.style;
    const landscapePreview = tree!.root.findByProps({ testID: 'aspect-ratio-preview-3:2' }).props.style;
    expect(squarePreview.width).toBe(squarePreview.height);
    expect(portraitPreview.height).toBeGreaterThan(portraitPreview.width);
    expect(landscapePreview.width).toBeGreaterThan(landscapePreview.height);
    expect(tree!.root.findAll((node) => (
      String(node.type) === 'text'
      && node.props.accessibilityLiveRegion === 'polite'
    )).length).toBeGreaterThan(0);
  });

  it('uses boxed parameter tiles for resolution and selectable output formats', () => {
    const catalog = createTestGenerationModelCatalog();
    const imageModel = catalog.models.find((model) => model.id === 'nano-banana-2')!;
    imageModel.capabilities.outputFormat = true;
    imageModel.controls = imageModel.controls.map((control) => (
      control.key === 'resolution'
        ? { ...control, options: [{ value: '1K', label: '1K' }, { value: '2K', label: '2K' }, { value: '4K', label: '4K' }] }
        : control
    ));
    imageModel.controls.push({
      key: 'outputFormat',
      label: 'Output format',
      type: 'choice',
      presentation: 'chips',
      defaultValue: 'jpg',
      options: [{ value: 'jpg', label: 'jpg' }, { value: 'png', label: 'png' }],
    });
    catalogState.catalog = catalog;

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });

    const resolution = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.testID === 'parameter-choice-resolution-1K');
    const output = tree!.root.find((node) => String(node.type) === 'pressable' && node.props.testID === 'parameter-choice-outputFormat-jpg');
    expect(resolution.props.style).toEqual(expect.objectContaining({ width: '31%', minHeight: 48, borderRadius: 12, borderCurve: 'continuous' }));
    expect(output.props.style).toEqual(expect.objectContaining({ width: '48.5%', minHeight: 48, borderRadius: 12, borderCurve: 'continuous' }));
    expect(resolution.props.accessibilityState).toEqual({ selected: true });
    expect(output.props.accessibilityState).toEqual({ selected: true });

    renderer.act(() => {
      tree!.root.find((node) => String(node.type) === 'pressable' && node.props.testID === 'parameter-choice-outputFormat-png').props.onPress();
    });
    expect(tree!.root.find((node) => String(node.type) === 'pressable' && node.props.testID === 'parameter-choice-outputFormat-png').props.accessibilityState).toEqual({ selected: true });
  });

  it('keeps advanced toggles visually compact with an accessible hit area', () => {
    const catalog = createTestGenerationModelCatalog();
    const imageModel = catalog.models.find((model) => model.id === 'nano-banana-2')!;
    imageModel.capabilities.googleSearch = true;
    imageModel.controls.push({
      key: 'googleSearch',
      label: 'Google Search',
      type: 'boolean',
      presentation: 'toggle',
      defaultValue: false,
    });
    catalogState.catalog = catalog;

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });

    const googleSearchSwitch = tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityLabel === 'Google Search'
    ));
    expect(googleSearchSwitch.props.style).toEqual(expect.objectContaining({ width: 56, minHeight: 48 }));
    expect(googleSearchSwitch.props.accessibilityState).toEqual({ checked: false });
    expect(googleSearchSwitch.props.accessibilityHint).toBe('Turns google search on');
    expect(tree!.root.findByProps({ testID: 'compact-toggle-visual' }).props.style).toEqual({ transform: [{ scale: 0.76 }] });

    renderer.act(() => {
      googleSearchSwitch.props.onPress();
    });
    expect(tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityLabel === 'Google Search'
    )).props.accessibilityState).toEqual({ checked: true });
  });

  it('renders remote toggle and stepper controls and quotes their generic settings', async () => {
    vi.useFakeTimers();
    const catalog = catalogV2();
    const videoModel = catalog.models.find((model) => model.id === 'fallback-video-v2')!;
    videoModel.controls.push(
      {
        key: 'cinematicLock',
        label: 'Cinematic lock',
        type: 'boolean',
        presentation: 'toggle',
        defaultValue: false,
      },
      {
        key: 'motionIntensity',
        label: 'Motion intensity',
        type: 'integer',
        presentation: 'stepper',
        defaultValue: 2,
        min: 1,
        max: 5,
        step: 1,
      },
    );
    catalogState.catalog = catalog;
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: videoModel.id,
      catalogRevision: catalog.revision,
      normalizedSettings: {
        referenceMode: 'elements',
        resolution: '720p',
        duration: 7,
        cinematicLock: true,
        motionIntensity: 3,
      },
      costCredits: 29,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });

    const cinematicLock = tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityLabel === 'Cinematic lock'
    ));
    renderer.act(() => {
      cinematicLock.props.onPress();
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Increase motion intensity' }).props.onPress();
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(tree!.root.findByProps({ testID: 'parameter-stepper-motionIntensity' })).toBeTruthy();
    const quoteBody = authState.api.quoteGenerationModel.mock.calls.at(-1)?.[0];
    expect(quoteBody).toMatchObject({
      modelId: videoModel.id,
      settings: {
        cinematicLock: true,
        motionIntensity: 3,
      },
    });
  });

  it('keeps video parameters in the sheet and multi-shot editing in the composer', () => {
    const catalog = createTestGenerationModelCatalog();
    const videoModel = catalog.models.find((model) => model.id === 'kling-3.0-video')!;
    videoModel.capabilities.multiShot = true;
    videoModel.controls.push({
      key: 'isMultiShot',
      label: 'Multi-shot',
      type: 'boolean',
      presentation: 'toggle',
      defaultValue: false,
    });
    catalogState.catalog = catalog;

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Generation parameters.').props.onPress();
    });

    expect(tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityRole === 'switch'
      && node.props.accessibilityLabel === 'Sound'
    ))).toBeTruthy();

    expect(tree!.root.findAll((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityRole === 'switch'
      && node.props.accessibilityLabel === 'Multi-shot'
    ))).toHaveLength(0);
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Close generation parameters' }).props.onPress();
    });

    // The shot mode is a setting of the draft: a radio in the app's segmented control.
    const multiShotSwitch = tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && node.props.accessibilityRole === 'radio'
      && node.props.accessibilityLabel === 'Multi-shot'
    ));
    renderer.act(() => {
      multiShotSwitch.props.onPress();
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Add shot').props.onPress();
    });

    const removeShot = tree!.root.find((node) => (
      String(node.type) === 'pressable'
      && typeof node.props.accessibilityLabel === 'string'
      && node.props.accessibilityLabel.startsWith('Remove shot ')
      && node.props.accessibilityState?.disabled === false
    ));
    expect(removeShot.props.accessibilityRole).toBe('button');
    expect(removeShot.props.accessibilityState).toEqual({ disabled: false });
    expect(removeShot.props.style).toMatchObject({ width: 48, height: 48 });
  });

  it('keeps generate blockers inline without a nested generation checks card', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a hero image with @missing_reference.');
    });

    const text = collectText(tree!.root);
    expect(text).toContain('Unknown element mention: @missing_reference');
    expect(text).not.toContain('Review issues');
    expect(text).not.toContain('Generation checks');
  });

  // The blocker named "@Nike" and "@example" as unknown elements and held
  // Generate back, though the server takes both as the text they are (2026-10-03).
  it('raises no unknown-mention blocker for a word with a capital or for an address', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    const typePrompt = (prompt: string) => {
      const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
      renderer.act(() => {
        promptInput.props.onChangeText(prompt);
      });
      return collectText(tree!.root).filter((item) => item.includes('Unknown element mention'));
    };

    expect(typePrompt('A runner beside @missing_reference.')).toEqual(['Unknown element mention: @missing_reference']);
    expect(typePrompt('A runner in the style of @Nike. Write to studio@example.com.')).toEqual([]);
  });

  it('shows one contextual motion blocker instead of the legacy ready check', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
    });

    const text = collectText(tree!.root);
    // The bar's blocker asks for both inputs; the empty slots add no line of their own.
    expect(text).not.toContain('Character image is required.');
    expect(tree!.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'creator-contextual-blocker')).toHaveLength(1);
    expect(text).not.toContain('Ready check');
    expect(text).not.toContain('Generation checks');
  });

  it('lets a guest generate without registering', async () => {
    // App Review rejected 0.0.5 (28) under guideline 5.1.1(v) for requiring
    // registration before purchase. Buying is only half of it: credits a guest
    // paid for have to be spendable too, or the purchase they were allowed to
    // make buys them nothing.
    //
    // `user` stays null for guests on purpose — roughly seventy `!user` checks
    // across this app mean "is this person registered?" and gate publishing,
    // comments, follows and payouts. This screen reads `identityUserId`, which
    // is the backend identity either way.
    vi.useFakeTimers();
    authState.user = null;
    authState.isGuest = true;
    authState.identityUserId = 'guest-1';
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-guest-1',
      generationId: 'gen-guest-1',
      status: 'processing',
      remainingCredits: 480,
    });
    authState.api.getImageGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/guest-output.png',
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('A guest-made product shot.');
    });

    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate \u00b7 8 credits').props.onPress();
    });

    // Generated, not bounced to /auth.
    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    expect(routerState.push).not.toHaveBeenCalled();
  });

  it('asks before a generation leaves the phone, and sends nothing when the person declines', async () => {
    // App Review rejected 0.1.6 (55) under guidelines 5.1.1(i) and 5.1.2(i):
    // prompts and media went to third-party AI services without permission.
    vi.useFakeTimers();
    aiDataConsentState.ensure.mockResolvedValue(false);

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('A product shot on linen.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate \u00b7 8 credits').props.onPress();
    });

    expect(aiDataConsentState.ensure).toHaveBeenCalledTimes(1);
    // By who makes its model, so a company the person's answer does not cover is asked about.
    expect(aiDataConsentState.ensure).toHaveBeenCalledWith(null);
    expect(authState.api.startGeneration).not.toHaveBeenCalled();
    // Not even saved as an attempt: there is no request to check later.
    expect(draftStorage.setItem.mock.calls.map(([key]) => key))
      .not.toContainEqual(expect.stringContaining('generation.pendingAttempt'));
    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value)
      .toBe('A product shot on linen.');

    // Allowed on the next press, the same draft goes out.
    aiDataConsentState.ensure.mockResolvedValue(true);
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-after-consent',
      generationId: 'gen-after-consent',
      status: 'processing',
      remainingCredits: 990,
    });
    authState.api.getImageGeneration.mockResolvedValue({ status: 'processing' });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate \u00b7 8 credits').props.onPress();
    });
    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    expect(authState.api.startGeneration.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      prompt: 'A product shot on linen.',
    }));
  });

  // Owner, 2026-12-25: a model from a company this build has never heard of runs with no app update.
  it('asks by the company the server names, and names it on the run', async () => {
    vi.useFakeTimers();
    const catalog = createTestGenerationModelCatalog();
    catalogState.catalog = {
      ...catalog,
      models: catalog.models.map((model) => (model.id === 'nano-banana-2' ? { ...model, maker: 'NewCo' } : model)),
    };
    authState.api.startGeneration.mockResolvedValue({
      success: true, predictionId: 'prediction-newco', generationId: 'gen-newco', status: 'processing', remainingCredits: 990,
    });
    authState.api.getImageGeneration.mockResolvedValue({ status: 'processing' });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('A product shot on linen.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate \u00b7 8 credits').props.onPress();
    });

    expect(aiDataConsentState.ensure.mock.calls).toEqual([['NewCo']]);
    expect(authState.api.startGeneration).toHaveBeenCalledWith(expect.anything(), expect.any(String), 'NewCo');
    vi.useRealTimers();
  });

  it('asks before a prompt is enhanced, and leaves the prompt alone when the person declines', async () => {
    aiDataConsentState.ensure.mockResolvedValue(false);
    authState.api.enhancePrompt.mockReset().mockResolvedValue({ enhancedPrompt: 'Enhanced.', remainingCredits: 900 });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('serum on a stone');
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Enhance · Fast · 2 credits').props.onPress();
    });

    expect(aiDataConsentState.ensure).toHaveBeenCalledTimes(1);
    expect(authState.api.enhancePrompt).not.toHaveBeenCalled();
    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('serum on a stone');
  });

  it('offers a post handoff after a generation succeeds with a generation id', async () => {
    vi.useFakeTimers();
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-1',
      generationId: 'gen-1',
      status: 'processing',
      remainingCredits: 980,
    });
    authState.api.getImageGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/output.png',
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a glossy product hero shot.');
    });

    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
    });

    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    expect(authState.api.getImageGeneration).toHaveBeenCalledTimes(1);
    const text = collectText(tree!.root);
    expect(text).toContain('Post to feed');

    renderer.act(() => {
      findPressableByText(tree!.root, 'Post to feed').props.onPress();
    });
    expect(routerState.push).toHaveBeenCalledWith({
      pathname: '/post/new',
      params: { generationId: 'gen-1' },
    });
    vi.useRealTimers();
  });

  // 02-2: Report AI output lived only in the library reel, which a guest could
  // not open, so a guest who generated had no way to flag what came back. The
  // result offers it to everyone; the server takes a guest's report of its own run.
  it.each([
    ['an account', { user: { id: 'user-123', email: 'creator@example.com' }, isGuest: false, identityUserId: 'user-123' }],
    ['a guest', { user: null, isGuest: true, identityUserId: 'guest-1' }],
  ] as const)('reports the result from the result card for %s, after asking', async (_who, identity) => {
    vi.useFakeTimers();
    Object.assign(authState, identity);
    authState.api.reportGeneration.mockResolvedValue({ success: true });
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-report',
      generationId: 'gen-report',
      status: 'processing',
      remainingCredits: 980,
    });
    authState.api.getImageGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/output.png',
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('A product shot on linen.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
    });

    const report = findPressableByText(tree!.root, 'Report AI output');
    expect(report.props.accessibilityHint).toBe('Sends this result to the safety team');
    await renderer.act(async () => {
      report.props.onPress();
    });

    // Asked first, in red, and nothing filed until the answer.
    const [title, , buttons] = nativeAlertState.alert.mock.calls.at(-1) as [
      string,
      string,
      Array<{ text: string; style?: string; onPress?: () => void }>,
    ];
    expect(title).toBe('Report offensive AI output?');
    expect(authState.api.reportGeneration).not.toHaveBeenCalled();
    const confirm = buttons.find((button) => button.text === 'Report AI output');
    expect(confirm?.style).toBe('destructive');
    await renderer.act(async () => {
      confirm?.onPress?.();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(authState.api.reportGeneration).toHaveBeenCalledWith('gen-report', {
      reason: 'offensive_ai_output',
      sourceSurface: 'generation-viewer',
      details: 'Reported from the mobile creator result.',
    });
    expect(nativeAlertState.alert).toHaveBeenLastCalledWith(
      'Report received',
      'Thank you. The generated output was sent to the safety team.',
    );
    // Filed where the result is: a guest is not sent to sign in first.
    expect(routerState.push).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  describe('notifications offer', () => {
    const OFFER_TITLE = 'Get a notification when it’s ready';

    /** Starts an image run that never settles, then lets the push check and offer history land. */
    async function openWaitingWorkspace() {
      authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
      });
      renderer.act(() => {
        tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Create an editorial product image.');
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      await renderer.act(async () => {
        void findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
        await vi.advanceTimersByTimeAsync(0);
      });
      await settle();
      return tree!;
    }

    async function settle() {
      for (let pass = 0; pass < 3; pass += 1) {
        await renderer.act(async () => {
          await vi.advanceTimersByTimeAsync(10);
        });
      }
    }

    function askFirstThen(outcome: () => Promise<unknown>) {
      notificationsMock.registerForMobilePushNotifications.mockImplementation(
        (_api: unknown, options?: { requestPermission?: boolean }) => (
          options?.requestPermission ? outcome() : Promise.resolve({ status: 'permission-required' })
        ),
      );
    }

    afterEach(() => {
      vi.useRealTimers();
    });

    // Review follow-up 3: a poll waits 30 s only once this launch has read that
    // run alerts are on; it reads them once, the first time a wait asks.
    it('reads the notification settings once for a run on a phone with push, and waits 15 s at most until they say runs alert', async () => {
      vi.useFakeTimers();
      authState.api.getMobileNotificationPreferences.mockReset().mockResolvedValue({
        success: true,
        preferences: { pushEnabled: true, generationEnabled: false, commerceEnabled: true, socialEnabled: true },
      });
      authState.api.getImageGeneration.mockReset().mockResolvedValue({ status: 'processing' });
      const tree = await openWaitingWorkspace();
      renderer.act(() => tree.unmount());
      authState.api.startGeneration.mockResolvedValue({
        success: true, predictionId: 'pred-alerts', generationId: 'gen-alerts', status: 'processing', remainingCredits: 990, cost: 8,
      });
      let running: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        running = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
      });
      renderer.act(() => {
        running!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Create an editorial product image.');
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      await renderer.act(async () => {
        void findPressableByText(running!.root, 'Generate · 8 credits').props.onPress();
        await vi.advanceTimersByTimeAsync(0);
      });
      // Reads at 0, 8 and 20 s (each wait up to a second longer, for jitter);
      // with run alerts off the next comes 15 s later, by 40 s, where 30 s
      // waits would leave it to 47 s at the earliest.
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(40_000);
      });

      expect(authState.api.getMobileNotificationPreferences).toHaveBeenCalledTimes(1);
      expect(authState.api.getImageGeneration).toHaveBeenCalledTimes(4);
      renderer.act(() => running!.unmount());
    });

    it('offers notifications while a creation runs, and reports a failed enable instead of leaving it unhandled', async () => {
      vi.useFakeTimers();
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
      process.on('unhandledRejection', onUnhandled);
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      askFirstThen(() => Promise.reject(new Error('push token upload failed')));
      try {
        const tree = await openWaitingWorkspace();
        expect(collectText(tree.root)).toContain('Creating image');
        expect(collectText(tree.root)).toContain(OFFER_TITLE);

        await renderer.act(async () => {
          findPressableByText(tree.root, 'Notify me').props.onPress();
        });
        await settle();

        // Named by its account, as every check is (`registerForMobilePushNotifications`).
        expect(notificationsMock.registerForMobilePushNotifications).toHaveBeenCalledWith(
          authState.api,
          { requestPermission: true, userId: authState.user?.id },
        );
        const text = collectText(tree.root);
        expect(text).toContain('Couldn’t turn on notifications. Try again.');
        expect(text).toContain('Notify me');
        expect(consoleError).toHaveBeenCalledWith('Failed to register mobile push notifications', expect.any(Error));

        vi.useRealTimers();
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(unhandled).toEqual([]);
      } finally {
        process.off('unhandledRejection', onUnhandled);
        consoleError.mockRestore();
      }
    });

    it('confirms in place once notifications are on', async () => {
      vi.useFakeTimers();
      askFirstThen(() => Promise.resolve({ status: 'registered', expoPushToken: 'ExponentPushToken[new]' }));
      const tree = await openWaitingWorkspace();

      await renderer.act(async () => {
        findPressableByText(tree.root, 'Notify me').props.onPress();
      });
      await settle();

      const text = collectText(tree.root);
      expect(text).toContain('Notifications are on. We’ll tell you when it’s ready.');
      expect(text).not.toContain('Notify me');
    });

    it('hides the offer when the system alert is declined', async () => {
      vi.useFakeTimers();
      askFirstThen(() => Promise.resolve({ status: 'denied' }));
      const tree = await openWaitingWorkspace();

      await renderer.act(async () => {
        findPressableByText(tree.root, 'Notify me').props.onPress();
      });
      await settle();

      expect(collectText(tree.root)).toContain('Creating image');
      expect(collectText(tree.root)).not.toContain(OFFER_TITLE);
    });

    it('keeps the same offer through a minimize and reopen, and counts it once', async () => {
      vi.useFakeTimers();
      askFirstThen(() => new Promise(() => undefined));
      const tree = await openWaitingWorkspace();
      expect(collectText(tree.root)).toContain(OFFER_TITLE);

      renderer.act(() => {
        findPressableByLabelPrefix(tree.root, 'Minimize generation').props.onPress();
      });
      renderer.act(() => {
        findPressableByText(tree.root, 'View progress').props.onPress();
      });
      await settle();

      expect(collectText(tree.root)).toContain(OFFER_TITLE);
      const offerWrites = draftStorage.setItem.mock.calls.filter(([key]) => key === PUSH_OFFER_STORAGE_KEY);
      expect(offerWrites).toHaveLength(1);
    });

    it('does not offer notifications that are already on', async () => {
      vi.useFakeTimers();
      const tree = await openWaitingWorkspace();

      expect(collectText(tree.root)).toContain('Creating image');
      expect(collectText(tree.root)).not.toContain(OFFER_TITLE);
    });

    it('does not offer a guest, who cannot register for push, or even check', async () => {
      vi.useFakeTimers();
      authState.isGuest = true;
      askFirstThen(() => Promise.resolve({ status: 'registered', expoPushToken: 'ExponentPushToken[guest]' }));
      const tree = await openWaitingWorkspace();

      expect(collectText(tree.root)).toContain('Creating image');
      expect(collectText(tree.root)).not.toContain(OFFER_TITLE);
      expect(notificationsMock.registerForMobilePushNotifications).not.toHaveBeenCalled();
    });

    it('no longer asks after a guided creation has already finished', async () => {
      vi.useFakeTimers();
      askFirstThen(() => Promise.resolve({ status: 'registered', expoPushToken: 'ExponentPushToken[late]' }));
      (authState.api as Record<string, unknown>).recordOnboardingEvent = vi.fn().mockResolvedValue({ success: true });
      authState.api.startGeneration.mockResolvedValue({
        success: true,
        predictionId: 'prediction-1',
        generationId: 'gen-1',
        status: 'processing',
        remainingCredits: 980,
      });
      authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/output.png' });

      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" guided />);
      });
      renderer.act(() => {
        tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Create a glossy product hero shot.');
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      await renderer.act(async () => {
        await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
      });
      await settle();

      const text = collectText(tree!.root);
      expect(text).toContain('Post to feed');
      expect(text).not.toContain('Know when longer creations finish');
      expect(text).not.toContain(OFFER_TITLE);
    });
  });

  it('starts catalog-v2 models through the unified generation endpoint', async () => {
    vi.useFakeTimers();
    catalogState.catalog = catalogV2();
    const startGeneration = vi.fn().mockResolvedValue({
      success: true,
      predictionId: 'unified-video-prediction',
      generationId: 'unified-video-generation',
      status: 'processing',
      remainingCredits: 970,
    });
    authState.api.startGeneration = startGeneration;
    authState.api.getVideoGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/unified-output.mp4',
    });
    // The run's settings are the draft's (the model's defaults here), not anything the quote hands back.
    quoteAnsweringOnlyItsPrice(29);

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('Create a remote cinematic reveal.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 29 credits').props.onPress();
    });

    expect(startGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'video',
        modelId: 'fallback-video-v2',
        catalogRevision: 'catalog-v2-revision',
        prompt: 'Create a remote cinematic reveal.',
        settings: expect.objectContaining({
          referenceMode: 'elements',
          resolution: '720p',
          duration: 7,
        }),
        inputs: [],
      }),
      expect.stringMatching(/^video:/),
    );
    expect(authState.api.startVideoGeneration).not.toHaveBeenCalled();
    expect(authState.api.getVideoGeneration).toHaveBeenCalledWith('unified-video-prediction');
  });

  it('asks the viewer to confirm a new price when the server measures a longer reference', async () => {
    vi.useFakeTimers();
    catalogState.catalog = catalogV2();
    const startGeneration = vi.fn().mockRejectedValue(Object.assign(
      new Error('Your reference media runs longer than the length this price was based on.'),
      { details: { code: 'REFERENCE_DURATION_CHANGED', costCredits: 60, quotedCostCredits: 29, inputs: [] } },
    ));
    authState.api.startGeneration = startGeneration;
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'fallback-video-v2',
      catalogRevision: 'catalog-v2-revision',
      normalizedSettings: {
        referenceMode: 'elements',
        resolution: '720p',
        duration: 7,
      },
      costCredits: 29,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('Create a remote cinematic reveal.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 29 credits').props.onPress();
    });

    expect(startGeneration).toHaveBeenCalledTimes(1);
    expect(collectText(tree!.root)).toContain(
      'We measured your reference media, and it changes the cost. Check the new price, then generate again.',
    );
    expect(authState.api.getVideoGeneration).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  // Audit A3, counterexample 3: a retry after a lost start response sent the
  // same request under a new idempotency key, so the server could start and
  // charge a second run.
  it('checks a start whose response was lost under the same key, saved before it was sent', async () => {
    vi.useFakeTimers();
    catalogState.catalog = catalogV2();
    const attemptKey = 'magicbooklet.generation.pendingAttempt.v1:user-123';
    const startGeneration = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('Could not reach Magicbooklet.'), {
        status: 0,
        details: { cause: 'Network request failed' },
      }))
      .mockResolvedValueOnce({
        success: true,
        predictionId: 'unified-video-prediction',
        generationId: 'unified-video-generation',
        status: 'processing',
        remainingCredits: 970,
        idempotentReplay: true,
      });
    authState.api.startGeneration = startGeneration;
    authState.api.getVideoGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/unified-output.mp4',
    });
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'fallback-video-v2',
      catalogRevision: 'catalog-v2-revision',
      normalizedSettings: { referenceMode: 'elements', resolution: '720p', duration: 7 },
      costCredits: 29,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('Create a remote cinematic reveal.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 29 credits').props.onPress();
    });

    const firstKey = startGeneration.mock.calls[0]?.[1];
    const savedAt = draftStorage.setItem.mock.calls.findIndex(([key]) => key === attemptKey);
    expect(savedAt).toBeGreaterThanOrEqual(0);
    expect(draftStorage.setItem.mock.invocationCallOrder[savedAt])
      .toBeLessThan(startGeneration.mock.invocationCallOrder[0]);
    expect(collectText(tree!.root)).toContain('Generation not confirmed');
    // Here the ✕ and the panel's button both only hide the view, so they share one name (A3, 2026-10-21).
    expect(tree!.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Back to creator')).toHaveLength(2);

    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Check again').props.onPress();
    });

    expect(startGeneration).toHaveBeenCalledTimes(2);
    expect(startGeneration.mock.calls[1]?.[1]).toBe(firstKey);
    expect(startGeneration.mock.calls[1]?.[0]).toEqual(startGeneration.mock.calls[0]?.[0]);
    // The replay asks by the saved run's maker, as the run itself did.
    expect(aiDataConsentState.ensure.mock.calls).toEqual([[null], [null]]);
    expect(authState.api.getVideoGeneration).toHaveBeenCalledWith('unified-video-prediction');
    expect(draftStorage.removeItem).toHaveBeenCalledWith(attemptKey);
    vi.useRealTimers();
  });

  it('does not send a generation until its attempt can be saved', async () => {
    vi.useFakeTimers();
    const start = vi.fn().mockRejectedValue(Object.assign(new Error('Lost response'), { status: 0 }));
    authState.api.startGeneration = start;
    draftStorage.setItem.mockImplementation(async (key: string) => {
      if (key.startsWith('magicbooklet.generation.pendingAttempt')) throw new Error('Storage unavailable');
    });
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => { tree = renderer.create(<MediaCreationScreen initialTool="image" />); });
    renderer.act(() => { tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('A product photograph'); });
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(200); });
    await renderer.act(async () => { await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress(); });
    expect(start).not.toHaveBeenCalled();
    expect(collectText(tree!.root).join(' ')).toContain('Could not save your generation attempt');
    draftStorage.setItem.mockResolvedValue(undefined);
    await renderer.act(async () => { await findPressableByText(tree!.root, 'Check again').props.onPress(); });
    expect(start).toHaveBeenCalledTimes(1);
    renderer.act(() => tree!.unmount());
    vi.useRealTimers();
  });

  it('offers to check a start a restart left unconfirmed, replaying the saved request and key', async () => {
    vi.useFakeTimers();
    catalogState.catalog = catalogV2();
    const attemptKey = 'magicbooklet.generation.pendingAttempt.v1:user-123';
    const savedRequest = {
      kind: 'video',
      // Not the model the creator opens on: the question is about the run that is sent again.
      modelId: 'muse-video-2.0',
      catalogRevision: 'catalog-v2-revision',
      settings: { duration: 7 },
      prompt: 'The run from before the restart.',
      inputs: [],
    };
    draftStorage.getItem.mockImplementation(async (key: string) => (key === attemptKey
      ? JSON.stringify({
        version: 1,
        identityUserId: 'user-123',
        tool: 'video',
        route: 'unified',
        idempotencyKey: 'video:before-restart',
        requestJson: JSON.stringify(savedRequest),
        createdAt: new Date(Date.now() - 60_000).toISOString(),
      })
      : null));
    const startGeneration = vi.fn().mockResolvedValue({
      success: true,
      predictionId: 'restored-prediction',
      generationId: 'restored-generation',
      status: 'processing',
      remainingCredits: 970,
      idempotentReplay: true,
    });
    authState.api.startGeneration = startGeneration;
    authState.api.getVideoGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/restored-output.mp4',
    });
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'fallback-video-v2',
      catalogRevision: 'catalog-v2-revision',
      normalizedSettings: { referenceMode: 'elements', resolution: '720p', duration: 7 },
      costCredits: 29,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(collectText(tree!.root)).toContain('Generation not confirmed');
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Check again').props.onPress();
    });

    expect(aiDataConsentState.ensure.mock.calls).toEqual([['Meta']]);
    expect(startGeneration).toHaveBeenCalledWith(savedRequest, 'video:before-restart', 'Meta');
    expect(authState.api.getVideoGeneration).toHaveBeenCalledWith('restored-prediction');
    vi.useRealTimers();
  });

  // Product decision 21: the per-kind start routes answer 410, so an attempt a build from
  // before POST /api/generations saved under one is not sent again.
  it('sends nothing for an attempt saved under a per-kind route, and offers a new run', async () => {
    vi.useFakeTimers();
    catalogState.catalog = catalogV2();
    const attemptKey = 'magicbooklet.generation.pendingAttempt.v1:user-123';
    draftStorage.getItem.mockImplementation(async (key: string) => (key === attemptKey
      ? JSON.stringify({
        version: 1,
        identityUserId: 'user-123',
        tool: 'video',
        route: 'video',
        idempotencyKey: 'video:per-kind',
        requestJson: JSON.stringify({ model: 'fallback-video-v2', prompt: 'A run from an older build.' }),
        createdAt: new Date(Date.now() - 60_000).toISOString(),
      })
      : null));
    authState.api.startGeneration = vi.fn();
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'fallback-video-v2',
      catalogRevision: 'catalog-v2-revision',
      normalizedSettings: { referenceMode: 'elements', resolution: '720p', duration: 7 },
      costCredits: 29,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Check again').props.onPress();
    });

    expect(authState.api.startVideoGeneration).not.toHaveBeenCalled();
    expect(authState.api.startGeneration).not.toHaveBeenCalled();
    expect(collectText(tree!.root)).toContain('This version of the app can’t check that generation. Start a new run instead.');
    expect(draftStorage.removeItem).toHaveBeenCalledWith(attemptKey);
    vi.useRealTimers();
  });

  it('forgets an attempt the server refused outright', async () => {
    vi.useFakeTimers();
    catalogState.catalog = catalogV2();
    const attemptKey = 'magicbooklet.generation.pendingAttempt.v1:user-123';
    authState.api.startGeneration = vi.fn().mockRejectedValue(Object.assign(new Error('This model needs a shorter prompt.'), {
      status: 422,
      details: { code: 'INVALID_GENERATION_REQUEST' },
    }));
    authState.api.quoteGenerationModel.mockResolvedValue({
      modelId: 'fallback-video-v2',
      catalogRevision: 'catalog-v2-revision',
      normalizedSettings: { referenceMode: 'elements', resolution: '720p', duration: 7 },
      costCredits: 29,
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('Create a remote cinematic reveal.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 29 credits').props.onPress();
    });

    expect(draftStorage.removeItem).toHaveBeenCalledWith(attemptKey);
    expect(collectText(tree!.root)).not.toContain('Generation not confirmed');
    vi.useRealTimers();
  });

  it('opens the shared video result workspace and posts with the generation id', async () => {
    vi.useFakeTimers();
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'video-prediction-1',
      generationId: 'video-gen-1',
      status: 'processing',
      remainingCredits: 980,
    });
    authState.api.getVideoGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/output.mp4',
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="video" />);
    });
    renderer.act(() => {
      tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText('Create a cinematic product reveal.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
    });

    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    expect(collectText(tree!.root)).toContain('Your video');
    // Letterboxed: the whole result, across its column. As a 4:5 card of its
    // height it was 384pt wide in a 366pt column (see media-preview.test).
    expect(tree!.root.find((node) => String(node.type) === 'media-preview' && node.props.url === 'https://cdn.example.com/output.mp4').props).toMatchObject({
      kind: 'video',
      height: 480,
      letterbox: true,
    });
    renderer.act(() => {
      findPressableByText(tree!.root, 'Post to feed').props.onPress();
    });
    expect(routerState.push).toHaveBeenCalledWith({ pathname: '/post/new', params: { generationId: 'video-gen-1' } });
    vi.useRealTimers();
  });

  it('minimizes and reopens an in-progress image workspace without cancelling generation', async () => {
    vi.useFakeTimers();
    authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" insideTab />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Create an editorial product image.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    // The start never settles here, so the press is not awaited; flushing lets
    // the attempt save that precedes every start land first.
    await renderer.act(async () => {
      void findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(collectText(tree!.root)).toContain('Creating image');
    // The header's ✕ minimizes; a Minimize button beside Open Alerts said it again (A3, 2026-10-21).
    expect(collectText(tree!.root)).not.toContain('Minimize');
    expect(tree!.root.findByProps({ testID: 'generation-workspace' }).findAll((node) => node.type === SecondaryButton).map((node) => node.props.label)).toEqual(['Open Alerts']);

    renderer.act(() => {
      findPressableByLabelPrefix(tree!.root, 'Minimize generation').props.onPress();
    });
    expect(collectText(tree!.root)).not.toContain('Creating image');
    expect(collectText(tree!.root)).toContain('View progress');

    renderer.act(() => {
      findPressableByText(tree!.root, 'View progress').props.onPress();
    });
    expect(collectText(tree!.root)).toContain('Creating image');
    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('retries an interrupted status check without starting or charging for a second generation', async () => {
    vi.useFakeTimers();
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-interrupted',
      generationId: 'gen-interrupted',
      status: 'processing',
      remainingCredits: 980,
    });
    authState.api.getImageGeneration
      .mockRejectedValueOnce(new Error('Could not refresh generation progress.'))
      .mockResolvedValueOnce({
        status: 'succeeded',
        output: 'https://cdn.example.com/recovered.png',
      });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Create a resilient product image.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
    });

    expect(collectText(tree!.root)).toContain('Progress check interrupted');
    expect(collectText(tree!.root)).toContain('Retry status check');
    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);

    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Retry status check').props.onPress();
    });

    expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    expect(authState.api.getImageGeneration).toHaveBeenCalledTimes(2);
    expect(collectText(tree!.root)).toContain('Post to feed');
    vi.useRealTimers();
  });

  it('shows failed generation actions and retries with the preserved draft', async () => {
    vi.useFakeTimers();
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-failed',
      generationId: 'gen-failed',
      status: 'processing',
      remainingCredits: 980,
    });
    authState.api.getImageGeneration.mockResolvedValue({
      status: 'failed',
      error: 'The image provider timed out.',
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    const promptInput = tree!.root.findAll((node) => String(node.type) === 'textinput')[0];
    renderer.act(() => {
      promptInput.props.onChangeText('Create a dramatic studio portrait.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
    });

    expect(collectText(tree!.root)).toContain('Generation failed');
    expect(collectText(tree!.root)).toContain('The image provider timed out.');
    // S9: every route to a paid generation states the price, so the failure
    // panel's retry is no longer a bare verb.
    expect(collectText(tree!.root)).toContain('Try again · 8 credits');
    expect(collectText(tree!.root)).toContain('Back to creator');
    // The panel's "Back to creator" clears the failure; the header's ✕ keeps it a tap away, so it is
    // Close, not a second "Back to creator" (A3, 2026-10-21).
    expect(tree!.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Back to creator')).toHaveLength(1);
    expect(findPressableByLabelPrefix(tree!.root.findByProps({ testID: 'generation-workspace' }), 'Close').props.accessibilityLabel).toBe('Close');

    authState.api.startGeneration.mockReturnValueOnce(new Promise(() => undefined));
    await renderer.act(async () => {
      void findPressableByText(tree!.root, 'Try again · 8 credits').props.onPress();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(authState.api.startGeneration).toHaveBeenCalledTimes(2);
    expect(promptInput.props.value).toBe('Create a dramatic studio portrait.');
    vi.useRealTimers();
  });

  it('creates another image while preserving prompt and parameters', async () => {
    vi.useFakeTimers();
    authState.api.startGeneration.mockResolvedValue({
      success: true,
      predictionId: 'prediction-another',
      generationId: 'gen-another',
      status: 'processing',
      remainingCredits: 980,
    });
    authState.api.getImageGeneration.mockResolvedValue({
      status: 'succeeded',
      output: 'https://cdn.example.com/another.png',
    });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });
    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('Keep this product prompt.');
    });
    await renderer.act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
    });
    // Over the result the ✕ only hides it, so it is Close, and "Back to creator" is the panel's (A3).
    expect(tree!.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Close')).toHaveLength(1);
    expect(tree!.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Back to creator')).toHaveLength(1);
    renderer.act(() => {
      findPressableByText(tree!.root, 'Back to creator').props.onPress();
    });

    expect(collectText(tree!.root)).not.toContain('Your image');
    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Keep this product prompt.');
    expect(collectText(tree!.root).some((item) => item.includes('1K · 4:5 · JPG'))).toBe(true);
    vi.useRealTimers();
  });
  // Foldables and tablets plan, Phase 3 (2026-12-02): Create beside its result on an expanded
  // window, and every other window exactly as before.
  describe('on a foldable or a tablet', () => {
    const setWindow = (width: number, height: number) => {
      windowState.width = width;
      windowState.height = height;
    };
    const page = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => String(node.type) === 'scrollview' && node.props.keyboardDismissMode === 'on-drag');
    // The keyboard area that holds the page (the result pane has one of its own).
    const pageArea = (tree: renderer.ReactTestRenderer) => tree.root.findAllByType(KeyboardAvoidingArea)
      .filter((node) => node.findAll((child) => String(child.type) === 'scrollview' && child.props.keyboardDismissMode === 'on-drag').length > 0);
    const bar = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ testID: 'creator-persistent-bar' });
    // The outermost match only: a mocked `View` and the host element it draws carry the same testID.
    const pane = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'create-result-pane' }, { deep: false });
    const workspace = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'generation-workspace' }, { deep: false });
    const barAction = (tree: renderer.ReactTestRenderer) => bar(tree).findAll((node) => String(node.type) === 'pressable').at(-1)!;
    const typePrompt = async (tree: renderer.ReactTestRenderer, prompt: string) => {
      renderer.act(() => {
        tree.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText(prompt);
      });
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
    };

    afterEach(() => {
      vi.useRealTimers();
    });

    // A phone, a small phone, an unfolded foldable, a tablet held upright, and a phone turned sideways
    // (expanded by its width, too short for two panes).
    it.each([
      [390, 844],
      [360, 740],
      [701, 841],
      [800, 1280],
      [923, 411],
    ])('draws the page at %ix%i exactly as before: one pane, in the readable column', (width, height) => {
      setWindow(width, height);
      for (const tool of ['image', 'video', 'motion'] as const) {
        let tree: renderer.ReactTestRenderer | undefined;
        renderer.act(() => {
          tree = renderer.create(<MediaCreationScreen initialTool={tool} />);
        });
        const inset = readableColumnInset(width);
        expect(pane(tree!), tool).toHaveLength(0);
        // The page's padding and its Generate bar's sides, as the readable column laid them out.
        const padding = (width < 380 ? 16 : 20) + inset;
        expect(page(tree!).props.contentContainerStyle, tool).toMatchObject({ paddingLeft: padding, paddingRight: padding });
        expect(bar(tree!).props.style, tool).toMatchObject({ left: 14 + inset, right: 14 + inset });
        // The page spans the window: nothing narrows its keyboard area.
        expect(pageArea(tree!).map((node) => node.props.style), tool).toEqual([undefined]);
        renderer.act(() => { tree!.unmount(); });
      }
    });

    it('keeps the run over the page on a tablet held upright, as on a phone', async () => {
      vi.useFakeTimers();
      setWindow(800, 1280);
      authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />);
      });
      await typePrompt(tree!, 'Create an editorial product image.');
      await renderer.act(async () => {
        void findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(workspace(tree!)).toHaveLength(1);
      expect(collectText(workspace(tree!)[0])).toContain('Creating image');
      expect(pane(tree!)).toHaveLength(0);
      renderer.act(() => {
        findPressableByLabelPrefix(tree!.root, 'Minimize generation').props.onPress();
      });
      expect(collectText(tree!.root)).toContain('View progress');
    });

    it('puts the inputs on the left and an empty result pane on the right on a tablet held sideways', () => {
      setWindow(1280, 800);
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />);
      });

      // 520 for the inputs, 760 for the result.
      expect(pageArea(tree!).map((node) => node.props.style)).toEqual([{ marginRight: 760 }]);
      expect(page(tree!).props.contentContainerStyle).toMatchObject({ paddingLeft: 20, paddingRight: 20 });
      expect(bar(tree!).props.style).toMatchObject({ left: 14, right: 14 + 760 });
      expect(pane(tree!)).toHaveLength(1);
      expect(pane(tree!)[0].props.style).toMatchObject({ position: 'absolute', top: 0, right: 0, bottom: 0, width: 760, paddingRight: 0 });
      const paneText = collectText(pane(tree!)[0]);
      expect(paneText).toContain('Your image');
      expect(paneText).toContain('Describe it in the prompt, then press Generate to see it here.');
      // A heading; the end of a run beside the page is announced instead (`announceQueued`), on both platforms.
      expect(pane(tree!)[0].findByProps({ accessibilityRole: 'header' }).props.accessibilityLiveRegion).toBeUndefined();
      expect(tree!.root.findAllByProps({ testID: 'create-result-empty' }, { deep: false })).toHaveLength(1);
      expect(workspace(tree!)).toHaveLength(0);
    });

    it("keeps the page, its Generate bar and the result pane clear of the window's side insets (W8)", () => {
      // The iPhone Duo's 84pt column at the right of a tablet-sized window: the room is 1196, the
      // inputs take 502 of it, and the result pane the rest of the window, its ground under the column.
      setWindow(1280, 800);
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(
          <SideInsetsContext.Provider value={{ left: 0, right: 84 }}>
            <MediaCreationScreen initialTool="image" />
          </SideInsetsContext.Provider>,
        );
      });
      expect(pageArea(tree!).map((node) => node.props.style)).toEqual([{ marginRight: 778 }]);
      expect(page(tree!).props.contentContainerStyle).toMatchObject({ paddingLeft: 20, paddingRight: 20 });
      expect(bar(tree!).props.style).toMatchObject({ left: 14, right: 14 + 778 });
      expect(pane(tree!)[0].props.style).toMatchObject({ right: 0, width: 778, paddingRight: 84 });
      renderer.act(() => { tree!.unmount(); });

      // A phone turned with its cutout at the left: one pane, laid out in the window less the cutout.
      setWindow(923, 411);
      renderer.act(() => {
        tree = renderer.create(
          <SideInsetsContext.Provider value={{ left: 48, right: 0 }}>
            <MediaCreationScreen initialTool="image" />
          </SideInsetsContext.Provider>,
        );
      });
      const inset = readableColumnInset(875, windowClassFor(923));
      expect(pane(tree!)).toHaveLength(0);
      expect(page(tree!).props.contentContainerStyle).toMatchObject({ paddingLeft: 20 + 48 + inset, paddingRight: 20 + inset });
      expect(bar(tree!).props.style).toMatchObject({ left: 14 + 48 + inset, right: 14 + inset });
      renderer.act(() => { tree!.unmount(); });
    });

    it("says what the motion creator needs in its empty pane", () => {
      setWindow(1280, 800);
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="motion" />);
      });
      const paneText = collectText(pane(tree!)[0]);
      expect(paneText).toContain('Your motion video');
      expect(paneText).toContain('Add a character and a motion clip, then press Generate to see it here.');
    });

    it('shows a run in the pane, never over the page, with Generate waiting beside it', async () => {
      vi.useFakeTimers();
      setWindow(1280, 800);
      authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />);
      });
      await typePrompt(tree!, 'Create an editorial product image.');
      await renderer.act(async () => {
        void findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
        await vi.advanceTimersByTimeAsync(0);
      });

      expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
      expect(workspace(tree!)).toHaveLength(0);
      const paneText = collectText(pane(tree!)[0]);
      expect(paneText).toContain('Creating image');
      expect(paneText).toContain('You can leave this screen. Generation will continue in the background.');
      expect(paneText).not.toContain('You can minimize this view. Generation will continue in the background.');
      // Nothing to minimize or go back to beside the page.
      expect(pane(tree!)[0].findAll((node) => node.type === SecondaryButton).map((node) => node.props.label)).toEqual(['Open Alerts']);
      expect(barAction(tree!).props.accessibilityLabel).toBe('Generating…');
      expect(barAction(tree!).props.disabled).toBe(true);
      renderer.act(() => { barAction(tree!).props.onPress?.(); });
      expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    });

    it('keeps the result in the pane with its actions, and Generate ready for the next run, where the creation cannot be read for a card', async () => {
      vi.useFakeTimers();
      setWindow(1280, 800);
      authState.api.startGeneration.mockResolvedValue({
        success: true,
        predictionId: 'prediction-pane',
        generationId: 'gen-pane',
        status: 'processing',
        remainingCredits: 980,
      });
      authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/pane.png' });
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />);
      });
      await typePrompt(tree!, 'Keep this product prompt.');
      await renderer.act(async () => {
        await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
      });
      // The card's read of the creation fails, and the pane is as it was before the card.
      await renderer.act(async () => { await vi.advanceTimersByTimeAsync(50); });
      expect(authState.api.getGenerationDetails).toHaveBeenCalledWith('gen-pane');

      expect(workspace(tree!)).toHaveLength(0);
      const result = pane(tree!)[0];
      expect(collectText(result)).toContain('Your image');
      expect(result.findAllByProps({ testID: 'creation-publish-card' }, { deep: false })).toHaveLength(0);
      // As tall as the pane shows it with Post to feed under it: 800 tall, the page 32 down, 24 at the foot.
      expect(result.find((node) => String(node.type) === 'media-preview').props).toMatchObject({
        url: 'https://cdn.example.com/pane.png',
        height: createResultMediaHeight(800 - 32 - 24),
        letterbox: true,
      });
      expect(result.findAll((node) => node.type === PrimaryButton).map((node) => node.props.label)).toEqual(['Post to feed']);
      expect(result.findAll((node) => node.type === SecondaryButton).map((node) => node.props.label)).toEqual([
        'Share',
        'Generate again · 8 credits',
        'Open Alerts',
        'Report AI output',
      ]);
      // The bar is Generate again, not View result: the result is already in view.
      expect(barAction(tree!).props.accessibilityLabel).toBe('Generate · 8 credits');
      expect(barAction(tree!).props.disabled).toBe(false);
      expect(collectText(tree!.root)).not.toContain('View result');
      renderer.act(() => {
        findPressableByText(result, 'Post to feed').props.onPress();
      });
      expect(routerState.push).toHaveBeenCalledWith({ pathname: '/post/new', params: { generationId: 'gen-pane' } });
    });

    // W5 of the large-screen plan (owner, 2026-12-03: "Yes, option (b)"): a finished run offers its
    // post on a card in the result pane, sent by the composer's own call.
    describe('the publish card of a finished run', () => {
      const creation = (overrides: Partial<GenerationListItem> = {}): GenerationListItem => ({
        id: 'gen-pane',
        output_url: 'https://cdn.example.com/pane.png',
        status: 'succeeded',
        created_at: '2026-12-03T10:00:00.000Z',
        completed_at: '2026-12-03T10:01:00.000Z',
        model: 'nano-banana-2',
        category: 'image',
        prompt: 'Keep this product prompt.',
        ...overrides,
      });
      const byTestId = (root: renderer.ReactTestInstance, testID: string) => root.findAllByProps({ testID }, { deep: false });
      const settle = async () => {
        for (let turn = 0; turn < 3; turn += 1) {
          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(50); });
        }
      };
      // A device store that remembers, so a late write or clear of the card's would show.
      const rememberingStore = () => {
        const stored = new Map<string, string>();
        draftStorage.getItem.mockImplementation(async (key: string) => stored.get(key) ?? null);
        draftStorage.setItem.mockImplementation(async (key: string, value: string) => { stored.set(key, value); });
        draftStorage.removeItem.mockImplementation(async (key: string) => { stored.delete(key); });
        return stored;
      };
      const titleField = (root: renderer.ReactTestInstance) => root.find((node) => String(node.type) === 'textinput' && node.props.accessibilityLabel === 'Title, required');
      const alreadyPosted = (answer: { visibility: string; showcasePath: string | null }) => new ApiError(
        'This creation already has a post. Open the post to change who can see it.',
        409,
        { code: 'CREATION_ALREADY_POSTED', postId: 'post-9', ...answer },
      );
      afterEach(() => { screenFocus.reset(); });
      const finishRun = async (read: GenerationListItem | null, outputs?: string[]) => {
        vi.useFakeTimers();
        authState.api.startGeneration.mockResolvedValue({
          success: true,
          predictionId: 'prediction-pane',
          generationId: 'gen-pane',
          status: 'processing',
          remainingCredits: 980,
        });
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/pane.png', ...(outputs ? { outputs } : {}) });
        if (read) authState.api.getGenerationDetails.mockResolvedValue(read);
        let tree: renderer.ReactTestRenderer | undefined;
        renderer.act(() => {
          tree = renderer.create(<MediaCreationScreen initialTool="image" />);
        });
        await typePrompt(tree!, 'Keep this product prompt.');
        await renderer.act(async () => {
          await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
        });
        await settle();
        return tree!;
      };
      const labels = (root: renderer.ReactTestInstance, type: typeof PrimaryButton) => root.findAll((node) => node.type === type).map((node) => node.props.label);

      it('stands beside a tall result in place of Post to feed and Share, on the draft the composer would open on', async () => {
        setWindow(1280, 800);
        const tree = await finishRun(creation());
        const result = pane(tree)[0];

        expect(byTestId(result, 'create-result-beside-card')).toHaveLength(1);
        expect(byTestId(result, 'creation-publish-card-footer')).toHaveLength(0);
        const card = byTestId(result, 'creation-publish-card')[0];
        expect(collectText(card)).toContain('Post it to the feed');
        expect(collectText(card)).toContain('Posting as Creator · @creator');
        expect(collectText(card)).toContain('Free recipe');
        const title = card.find((node) => String(node.type) === 'textinput' && node.props.accessibilityLabel === 'Title, required');
        expect(title.props.value).toBe(startCreationCardDraft(creation()).title);
        expect(title.props.value).not.toBe('');
        expect(labels(result, PrimaryButton)).toEqual(['Publish public']);
        expect(labels(result, SecondaryButton)).toEqual([
          'Public',
          'More options',
          'Generate again · 8 credits',
          'Open Alerts',
          'Report AI output',
        ]);
        expect(collectText(result)).not.toContain('Post to feed');
        expect(workspace(tree)).toHaveLength(0);
      });

      it('sends the composer’s own request, never over a post made elsewhere, and holds every Generate until the post is made', async () => {
        setWindow(1280, 800);
        let answer: (value: unknown) => void = () => undefined;
        authState.api.publishGeneration.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        const tree = await finishRun(creation());

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        expect(authState.api.publishGeneration).toHaveBeenCalledTimes(1);
        expect(authState.api.publishGeneration).toHaveBeenCalledWith({
          ...buildPublishGenerationPostPayload(creation(), startCreationCardDraft(creation())),
          onlyIfUnposted: true,
        });
        // No run starts under a post on its way, from the bar or from the pane.
        expect(barAction(tree).props.disabled).toBe(true);
        const again = pane(tree)[0].find((node) => node.type === SecondaryButton && node.props.label === 'Generate again · 8 credits');
        expect(again.props.disabled).toBe(true);
        renderer.act(() => { barAction(tree).props.onPress?.(); });
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);

        await renderer.act(async () => {
          answer({ success: true, postId: 'post-1', visibility: 'public' });
          await vi.advanceTimersByTimeAsync(50);
        });
        await settle();
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];
        expect(collectText(posted)).toContain('Posted to the feed');
        expect(collectText(posted)).toContain('Your post is now live in your profile.');
        // Said to VoiceOver as well as TalkBack: a live region is Android's alone.
        expect(announcementState.announce).toHaveBeenCalledWith('Posted to the feed');
        expect(announcementState.announce.mock.calls.filter(([said]) => said === 'Posted to the feed')).toHaveLength(1);
        // Not said a second time by a live region around the heading (TalkBack would read both).
        expect(posted.findAll((node) => node.props.accessibilityLiveRegion !== undefined && collectText(node).includes('Posted to the feed'))).toHaveLength(0);
        expect(byTestId(pane(tree)[0], 'creation-publish-card-publish')).toHaveLength(0);
        expect(barAction(tree).props.disabled).toBe(false);
        renderer.act(() => { findPressableByText(posted, 'View your post').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith('/showcase/post-1');
      });

      it('shows the post a creation was given elsewhere while the card stood open, and writes over nothing', async () => {
        setWindow(1280, 800);
        authState.api.publishGeneration.mockRejectedValue(alreadyPosted({ visibility: 'public', showcasePath: '/showcase/post-9' }));
        const tree = await finishRun(creation());

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];
        renderer.act(() => { findPressableByText(posted, 'View your post').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith('/showcase/post-9');
        expect(authState.api.publishGeneration).toHaveBeenCalledTimes(1);
      });

      // The post that is there is the one described, whatever this card's draft said (a publish
      // whose answer was lost, then a try with another choice).
      it('never offers the link of a private post the creation already has, though the draft said Public', async () => {
        setWindow(1280, 800);
        authState.api.publishGeneration.mockRejectedValue(alreadyPosted({ visibility: 'private', showcasePath: null }));
        const tree = await finishRun(creation());

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];
        expect(collectText(posted)).toContain('Saved as a private post');
        expect(collectText(posted)).not.toContain('Posted to the feed');
        expect(labels(posted, SecondaryButton)).not.toContain('Share the link');
        expect(labels(posted, PrimaryButton)).toEqual(['View your post']);
      });

      it('says a public post the creation already has is public, though the draft said Private', async () => {
        setWindow(1280, 800);
        authState.api.publishGeneration.mockRejectedValue(alreadyPosted({ visibility: 'public', showcasePath: '/showcase/post-9' }));
        const tree = await finishRun(creation());
        renderer.act(() => { pane(tree)[0].findByType(PostVisibilitySheet).props.onChange('private'); });
        expect(byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.label).toBe('Save private');

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];
        expect(collectText(posted)).toContain('Posted to the feed');
        expect(collectText(posted)).not.toContain('Saved as a private post');
        expect(labels(posted, SecondaryButton)).toContain('Share the link');
      });

      it('offers no link for a post that is not on show: archived, or held for review', async () => {
        setWindow(1280, 800);
        authState.api.publishGeneration.mockRejectedValue(alreadyPosted({ visibility: 'public', showcasePath: null }));
        const tree = await finishRun(creation());

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];
        expect(collectText(posted)).toContain('This creation already has a post');
        expect(collectText(posted)).not.toContain('Posted to the feed');
        expect(labels(posted, SecondaryButton)).not.toContain('Share the link');
      });

      it('does not say a publish whose answer never came was refused: it looks for the post, and offers another try', async () => {
        setWindow(1280, 800);
        const timedOut = new ApiError('The request timed out.', 0, { timedOut: true });
        authState.api.publishGeneration.mockRejectedValueOnce(timedOut);
        const tree = await finishRun(creation());
        authState.api.getGenerationDetails.mockClear();

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        // The creation is read again: it has no post, so nothing is claimed either way.
        expect(authState.api.getGenerationDetails).toHaveBeenCalledWith('gen-pane');
        const card = byTestId(pane(tree)[0], 'creation-publish-card')[0];
        expect(collectText(card)).toContain('We could not confirm this post');
        expect(collectText(card)).not.toContain('This post was not published');
        const retry = byTestId(card, 'creation-publish-card-publish')[0];
        expect(retry.props.label).toBe('Try again');
        expect(retry.props.disabled).toBe(false);

        // The try after it is the same request, which the server never writes over a post.
        authState.api.publishGeneration.mockResolvedValue({ success: true, postId: 'post-2', visibility: 'public' });
        renderer.act(() => { retry.props.onPress(); });
        await settle();
        expect(authState.api.publishGeneration).toHaveBeenCalledTimes(2);
        expect(authState.api.publishGeneration.mock.calls[1][0]).toMatchObject({ onlyIfUnposted: true });
        expect(byTestId(pane(tree)[0], 'creation-publish-card-posted')).toHaveLength(1);
      });

      it('shows the post a timed-out publish did make, as it is stored', async () => {
        setWindow(1280, 800);
        authState.api.publishGeneration.mockRejectedValue(new ApiError('The request timed out.', 0, { timedOut: true }));
        const tree = await finishRun(creation());
        authState.api.getGenerationDetails.mockResolvedValue(creation({ linked_post_id: 'post-3', linked_post_visibility: 'public' }));

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];
        expect(collectText(posted)).toContain('Posted to the feed');
        expect(collectText(pane(tree)[0])).not.toContain('We could not confirm this post');
        expect(authState.api.publishGeneration).toHaveBeenCalledTimes(1);
        renderer.act(() => { findPressableByText(posted, 'View your post').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith('/showcase/post-3');
      });

      it('says why a public post cannot be sent when the profile cannot be read, and reads it again on Try again', async () => {
        setWindow(1280, 800);
        authState.api.getProfile.mockRejectedValue(new ApiError('Network request failed.', 0));
        const tree = await finishRun(creation());
        const result = () => pane(tree)[0];

        expect(byTestId(result(), 'creation-publish-card-publish')).toHaveLength(0);
        expect(collectText(result())).toContain('Your profile could not be loaded, so this cannot be published publicly yet.');
        const again = byTestId(result(), 'creation-publish-card-retry-profile')[0];
        expect(again.props.label).toBe('Try again');

        authState.api.getProfile.mockResolvedValue({ id: 'user-123', username: 'creator', displayName: 'Creator' });
        renderer.act(() => { again.props.onPress(); });
        await settle();
        expect(byTestId(result(), 'creation-publish-card-retry-profile')).toHaveLength(0);
        const publish = byTestId(result(), 'creation-publish-card-publish')[0];
        expect(publish.props.label).toBe('Publish public');
        expect(publish.props.disabled).toBe(false);
      });

      it('keeps a private post within reach when the profile cannot be read: no name goes out with it', async () => {
        setWindow(1280, 800);
        authState.api.getProfile.mockRejectedValue(new ApiError('Network request failed.', 0));
        const tree = await finishRun(creation());

        renderer.act(() => { pane(tree)[0].findByType(PostVisibilitySheet).props.onChange('private'); });
        const publish = byTestId(pane(tree)[0], 'creation-publish-card-publish')[0];
        expect(publish.props.label).toBe('Save private');
        expect(publish.props.disabled).toBe(false);
      });

      it('offers no price: the card has one field, and a recipe is priced in the composer', async () => {
        setWindow(1280, 800);
        const tree = await finishRun(creation());
        const card = byTestId(pane(tree)[0], 'creation-publish-card')[0];

        expect(card.findAll((node) => String(node.type) === 'textinput').map((node) => node.props.accessibilityLabel)).toEqual(['Title, required']);
        const words = collectText(card).join(' ');
        expect(words).toContain('Free recipe');
        expect(words).not.toMatch(/price|tokens|\$|₹/i);
        expect(card.findAll((node) => /price/i.test(String(node.props.accessibilityLabel ?? '')))).toHaveLength(0);
        const more = card.find((node) => node.type === SecondaryButton && node.props.label === 'More options');
        expect(more.props.accessibilityHint).toContain('its price');
      });

      describe('when another screen comes over it and goes', () => {
        const draftsOf = (stored: Map<string, string>) => [...stored.values()].join('\n');

        it('keeps what is typed the moment the screen is left, ahead of its own delay', async () => {
          setWindow(1280, 800);
          const stored = rememberingStore();
          const tree = await finishRun(creation());

          renderer.act(() => { titleField(pane(tree)[0]).props.onChangeText('Typed, then left at once'); });
          expect(draftsOf(stored)).not.toContain('Typed, then left at once');
          await renderer.act(async () => {
            screenFocus.blur();
            await vi.advanceTimersByTimeAsync(0);
          });
          expect(draftsOf(stored)).toContain('Typed, then left at once');
        });

        it('opens again on the draft as the composer left it', async () => {
          setWindow(1280, 800);
          const stored = rememberingStore();
          const tree = await finishRun(creation());
          renderer.act(() => { titleField(pane(tree)[0]).props.onChangeText('Typed on the card'); });
          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(700); });
          const key = 'magicbooklet.post.drafts.v1';
          expect(stored.get(key)).toContain('Typed on the card');

          await renderer.act(async () => {
            screenFocus.blur();
            await vi.advanceTimersByTimeAsync(0);
          });
          // The composer, over the creator, changes the kept draft.
          stored.set(key, stored.get(key)!.replace('Typed on the card', 'Changed in the composer'));
          await renderer.act(async () => {
            screenFocus.focus();
            await vi.advanceTimersByTimeAsync(0);
          });
          await settle();
          expect(titleField(pane(tree)[0]).props.value).toBe('Changed in the composer');
        });

        it('writes nothing while the composer has the draft, and writes again once the creator is back in front', async () => {
          setWindow(1280, 800);
          const stored = rememberingStore();
          const tree = await finishRun(creation());
          const card = () => byTestId(pane(tree)[0], 'creation-publish-card')[0];
          await renderer.act(async () => {
            findPressableByText(card(), 'More options').props.onPress();
            await vi.advanceTimersByTimeAsync(0);
          });
          const key = 'magicbooklet.post.drafts.v1';
          const handedOver = stored.get(key);

          // Under the composer: the screen is left, and its save on leaving is the composer's to make.
          await renderer.act(async () => {
            screenFocus.blur();
            await vi.advanceTimersByTimeAsync(2000);
          });
          expect(stored.get(key)).toBe(handedOver);

          await renderer.act(async () => {
            screenFocus.focus();
            await vi.advanceTimersByTimeAsync(0);
          });
          await settle();
          renderer.act(() => { titleField(pane(tree)[0]).props.onChangeText('Typed after coming back'); });
          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(700); });
          expect(draftsOf(stored)).toContain('Typed after coming back');
        });

        it('does not write the draft back once its post is made', async () => {
          setWindow(1280, 800);
          const stored = rememberingStore();
          authState.api.publishGeneration.mockResolvedValue({ success: true, postId: 'post-1', visibility: 'public' });
          const tree = await finishRun(creation());
          renderer.act(() => { titleField(pane(tree)[0]).props.onChangeText('A title that was posted'); });
          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(700); });
          expect(draftsOf(stored)).toContain('A title that was posted');

          renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
          await settle();
          expect(byTestId(pane(tree)[0], 'creation-publish-card-posted')).toHaveLength(1);
          expect(draftsOf(stored)).not.toContain('A title that was posted');

          await renderer.act(async () => {
            screenFocus.blur();
            await vi.advanceTimersByTimeAsync(2000);
          });
          expect(draftsOf(stored)).not.toContain('A title that was posted');
        });
      });

      it('lets the pager’s row wrap beside the card, and leaves a phone’s row as it was', async () => {
        const several = ['https://cdn.example.com/pane.png', 'https://cdn.example.com/two.png'];
        setWindow(1280, 800);
        const wide = await finishRun(creation({ output_urls: several } as Partial<GenerationListItem>), several);
        expect(byTestId(pane(wide)[0], 'creation-publish-card')).toHaveLength(1);
        expect(byTestId(pane(wide)[0], 'result-output-pager')[0].props.style.flexWrap).toBe('wrap');
        renderer.act(() => { wide.unmount(); });

        setWindow(390, 844);
        const phone = await finishRun(creation({ output_urls: several } as Partial<GenerationListItem>), several);
        const row = byTestId(workspace(phone)[0], 'result-output-pager')[0];
        expect(row.props.style).toEqual({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 });
      });

      it('says a refusal in the server’s words and keeps the form for another try', async () => {
        setWindow(1280, 800);
        authState.api.publishGeneration.mockRejectedValue(new ApiError('Posting is paused for this account.', 403));
        const tree = await finishRun(creation());

        renderer.act(() => { byTestId(pane(tree)[0], 'creation-publish-card-publish')[0].props.onPress(); });
        await settle();
        const card = byTestId(pane(tree)[0], 'creation-publish-card')[0];
        expect(collectText(card)).toContain('Posting is paused for this account.');
        expect(byTestId(card, 'creation-publish-card-publish')[0].props.disabled).toBe(false);
        expect(barAction(tree).props.disabled).toBe(false);
      });

      it('sits under a wide result, with Publish pinned at the pane’s foot', async () => {
        setWindow(1280, 800);
        const wide = creation({ media: { width: 1600, height: 900 } as GenerationListItem['media'] });
        const tree = await finishRun(wide);
        const result = pane(tree)[0];

        expect(byTestId(result, 'create-result-beside-card')).toHaveLength(0);
        // 1280: a 760 pane, 723.5 inside its hairline border and its padding. The wide result takes
        // that width and no band above or below it.
        const frame = createResultFrameOverCard(760 - 0.5 - 36, createResultMediaHeightOverCard(800 - 32 - 24), 1600 / 900);
        expect(frame).toEqual({ width: 723.5, height: 407 });
        expect(result.find((node) => String(node.type) === 'media-preview').props.height).toBe(frame.height);
        expect(byTestId(result, 'create-result-over-card-frame')[0].props.style).toMatchObject({ width: 723.5, alignSelf: 'center' });
        const card = byTestId(result, 'creation-publish-card')[0];
        expect(byTestId(card, 'creation-publish-card-publish')).toHaveLength(0);
        const foot = byTestId(result, 'creation-publish-card-footer')[0];
        expect(byTestId(foot, 'creation-publish-card-publish')).toHaveLength(1);
      });

      describe('over the card in a 960×700 window', () => {
        // A foldable's size: a 557 pane (556.5 inside its hairline border, 520.5 inside its padding),
        // too narrow for the card beside a tall result.
        const paneHeight = 700 - 32 - 24;
        const contentWidth = 557 - 0.5 - 36;
        const tall = { width: 1024, height: 1536 } as GenerationListItem['media'];
        const layout = (node: renderer.ReactTestInstance, box: { y?: number; width?: number; height: number }) => {
          renderer.act(() => { node.props.onLayout({ nativeEvent: { layout: { x: 0, y: box.y ?? 0, width: box.width ?? contentWidth, height: box.height } } }); });
        };
        const shown = (tree: renderer.ReactTestRenderer) => {
          const result = pane(tree)[0];
          return {
            result,
            height: result.find((node) => String(node.type) === 'media-preview').props.height as number,
            frame: byTestId(result, 'create-result-over-card-frame')[0].props.style as { width: number },
          };
        };
        // Laid out at a larger text size, Publish with the line over it.
        const layOut = (tree: renderer.ReactTestRenderer) => {
          layout(byTestId(pane(tree)[0], 'create-result-over-card-area')[0], { width: 556.5, height: 600 });
          layout(byTestId(pane(tree)[0], 'creation-publish-card-footer')[0], { height: 134 });
          layout(byTestId(pane(tree)[0], 'creation-publish-card-title')[0], { y: 60, height: 136 });
        };

        it('draws a tall result at its own width, sized from the pane as laid out', async () => {
          setWindow(960, 700);
          const tree = await finishRun(creation({ media: tall }));
          expect(byTestId(pane(tree)[0], 'create-result-beside-card')).toHaveLength(0);

          // Before the pane is laid out: the sum read at text size 1.0, the portrait no wider than itself.
          const first = createResultFrameOverCard(contentWidth, createResultMediaHeightOverCard(paneHeight), 2 / 3);
          expect(first.width).toBeLessThan(contentWidth);
          expect(shown(tree).height).toBe(first.height);
          expect(shown(tree).frame).toMatchObject({ width: first.width, alignSelf: 'center' });

          // The title's room is given only once the title block is measured too.
          layout(byTestId(pane(tree)[0], 'create-result-over-card-area')[0], { width: 556.5, height: 600 });
          layout(byTestId(pane(tree)[0], 'creation-publish-card-footer')[0], { height: 134 });
          expect(shown(tree).height).toBe(first.height);
          layout(byTestId(pane(tree)[0], 'creation-publish-card-title')[0], { y: 60, height: 136 });
          const measured = createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 134, titleBlockBottom: 196 });
          const fitted = createResultFrameOverCard(contentWidth, measured, 2 / 3);
          expect(measured).toBeLessThan(createResultMediaHeightOverCard(paneHeight));
          expect(shown(tree).height).toBe(fitted.height);
          expect(shown(tree).frame).toMatchObject({ width: fitted.width });
        });

        it('keeps the picture’s size while the title is typed, and takes the new room once it is not', async () => {
          setWindow(960, 700);
          const tree = await finishRun(creation({ media: tall }));
          layOut(tree);
          const before = shown(tree).height;
          expect(before).toBe(createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 134, titleBlockBottom: 196 }));

          renderer.act(() => { titleField(pane(tree)[0]).props.onFocus(); });
          // The first letter typed puts the suggestion's hint away; a line over Publish comes and goes.
          renderer.act(() => { titleField(pane(tree)[0]).props.onChangeText('A title of my own'); });
          layout(byTestId(pane(tree)[0], 'creation-publish-card-title')[0], { y: 60, height: 104 });
          expect(shown(tree).height).toBe(before);
          layout(byTestId(pane(tree)[0], 'creation-publish-card-footer')[0], { height: 160 });
          expect(shown(tree).height).toBe(before);

          renderer.act(() => { titleField(pane(tree)[0]).props.onBlur(); });
          expect(shown(tree).height).toBe(createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 160, titleBlockBottom: 164 }));
        });

        it('lets the hold go with the keyboard, and takes it again when the keyboard comes back over the focused field', async () => {
          // Android keeps the field focused when Back puts the keyboard away: no blur comes.
          setWindow(960, 700);
          const tree = await finishRun(creation({ media: tall }));
          layOut(tree);
          const before = shown(tree).height;

          renderer.act(() => { titleField(pane(tree)[0]).props.onFocus(); });
          renderer.act(() => keyboardState.emit('keyboardDidShow', 300));
          layout(byTestId(pane(tree)[0], 'creation-publish-card-title')[0], { y: 60, height: 104 });
          expect(shown(tree).height).toBe(before);

          renderer.act(() => keyboardState.emit('keyboardDidHide', 0));
          const free = createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 134, titleBlockBottom: 164 });
          expect(free).not.toBe(before);
          expect(shown(tree).height).toBe(free);

          // The keyboard back over the same field, still focused: held again from here.
          renderer.act(() => keyboardState.emit('keyboardDidShow', 300));
          layout(byTestId(pane(tree)[0], 'creation-publish-card-footer')[0], { height: 160 });
          expect(shown(tree).height).toBe(free);
          renderer.act(() => { titleField(pane(tree)[0]).props.onBlur(); });
          expect(shown(tree).height).toBe(createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 160, titleBlockBottom: 164 }));
        });

        it('holds nothing while the keyboard is up for another field', async () => {
          setWindow(960, 700);
          const tree = await finishRun(creation({ media: tall }));
          layOut(tree);

          renderer.act(() => keyboardState.emit('keyboardDidShow', 300));
          layout(byTestId(pane(tree)[0], 'creation-publish-card-title')[0], { y: 60, height: 104 });
          expect(shown(tree).height).toBe(createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 134, titleBlockBottom: 164 }));
          renderer.act(() => keyboardState.emit('keyboardDidHide', 0));
        });

        it('keeps the pane-wide frame where the shape is only what the run asked for', async () => {
          // No size on the creation: the settings line's 4:5 places the card, but a frame fitted to it
          // could be the wrong shape for what came back.
          setWindow(960, 700);
          const tree = await finishRun(creation());
          layOut(tree);
          const measured = createResultMediaHeightOverMeasuredCard(paneHeight, { area: 600, footer: 134, titleBlockBottom: 196 });
          expect(shown(tree).height).toBe(measured);
          expect(shown(tree).frame).toMatchObject({ width: contentWidth });
        });

        it('keeps the pane-wide frame for a run of several, and gives its pager the room it measures', async () => {
          const several = ['https://cdn.example.com/pane.png', 'https://cdn.example.com/two.png'];
          setWindow(960, 700);
          const tree = await finishRun(creation({ media: tall, output_urls: several } as Partial<GenerationListItem>), several);
          // At text size 1.0, with no line over Publish, so the picture stands above its floor.
          layout(byTestId(pane(tree)[0], 'create-result-over-card-area')[0], { width: 556.5, height: 600 });
          layout(byTestId(pane(tree)[0], 'creation-publish-card-footer')[0], { height: 100 });
          layout(byTestId(pane(tree)[0], 'creation-publish-card-title')[0], { y: 60, height: 90 });
          const sized = { area: 600, footer: 100, titleBlockBottom: 150 };
          const withRoomForPager = createResultMediaHeightOverMeasuredCard(paneHeight, sized, true);
          expect(withRoomForPager).toBeGreaterThan(createResultMediaHeightOverMeasuredCard(paneHeight, { ...sized, pager: 64 }, true));
          expect(shown(tree).height).toBe(withRoomForPager);
          expect(shown(tree).frame).toMatchObject({ width: contentWidth });

          // Previous and Next taller than the allowance read at 1.0: the picture gives the room up.
          const row = byTestId(pane(tree)[0], 'create-result-over-card-pager')[0];
          expect(byTestId(row, 'result-output-pager')).toHaveLength(1);
          layout(row, { height: 64 });
          expect(shown(tree).height).toBe(createResultMediaHeightOverMeasuredCard(paneHeight, { ...sized, pager: 64 }, true));
        });
      });

      it('opens the composer from More options on the draft typed here', async () => {
        setWindow(1280, 800);
        const tree = await finishRun(creation());
        const card = () => byTestId(pane(tree)[0], 'creation-publish-card')[0];

        renderer.act(() => {
          card().find((node) => String(node.type) === 'textinput' && node.props.accessibilityLabel === 'Title, required')
            .props.onChangeText('A title typed beside the result');
        });
        draftStorage.setItem.mockClear();
        await renderer.act(async () => {
          findPressableByText(card(), 'More options').props.onPress();
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(draftStorage.setItem).toHaveBeenCalledTimes(1);
        expect(String(draftStorage.setItem.mock.calls[0][1])).toContain('A title typed beside the result');
        expect(routerState.push).toHaveBeenCalledWith({
          pathname: '/post/new',
          params: { generationId: 'gen-pane', from: 'creator-card' },
        });
        expect(authState.api.publishGeneration).not.toHaveBeenCalled();
      });

      it('sends a first public post to the composer’s last step, where a name and a handle are claimed', async () => {
        setWindow(1280, 800);
        authState.api.getProfile.mockResolvedValue({ id: 'user-123', username: null, displayName: null });
        const stored = rememberingStore();
        const keptForLastStep = () => [...stored.values()].filter((value) => value.includes('"step":"resources"'));
        const tree = await finishRun(creation());
        const result = pane(tree)[0];
        expect(keptForLastStep()).toHaveLength(0);

        expect(byTestId(result, 'creation-publish-card-publish')).toHaveLength(0);
        const review = byTestId(result, 'creation-publish-card-review')[0];
        expect(review.props.label).toBe('Add your name to publish');
        expect(collectText(result)).toContain('Add your name and handle to publish publicly.');
        await renderer.act(async () => {
          review.props.onPress();
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(routerState.push).toHaveBeenCalledWith({
          pathname: '/post/new',
          params: { generationId: 'gen-pane', focus: 'resources', from: 'creator-card' },
        });
        expect(authState.api.publishGeneration).not.toHaveBeenCalled();
        // The draft is the composer's from here: kept for its last step, and nothing the card
        // still had waiting (its own save, a moment after the last change) writes over it.
        expect(keptForLastStep()).toHaveLength(1);
        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(2000); });
        expect(keptForLastStep()).toHaveLength(1);
      });

      it('shows the post of a creation that already has one', async () => {
        setWindow(1280, 800);
        const tree = await finishRun(creation({ linked_post_id: 'post-7', linked_post_visibility: 'unlisted' }));
        const posted = byTestId(pane(tree)[0], 'creation-publish-card-posted')[0];

        expect(collectText(posted)).toContain('Shared by link');
        expect(byTestId(pane(tree)[0], 'creation-publish-card-publish')).toHaveLength(0);
        expect(collectText(pane(tree)[0])).not.toContain('Post to feed');
      });

      it('is never drawn on one pane, where Post to feed opens the composer', async () => {
        setWindow(390, 844);
        const tree = await finishRun(creation());

        expect(pane(tree)).toHaveLength(0);
        expect(authState.api.getGenerationDetails).not.toHaveBeenCalled();
        expect(byTestId(tree.root, 'creation-publish-card')).toHaveLength(0);
        renderer.act(() => { findPressableByText(workspace(tree)[0], 'Post to feed').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith({ pathname: '/post/new', params: { generationId: 'gen-pane' } });
      });
    });

    it('says a failure once, in the pane, with Try again beside it', async () => {
      vi.useFakeTimers();
      setWindow(1280, 800);
      authState.api.startGeneration.mockResolvedValue({
        success: true,
        predictionId: 'prediction-pane-failed',
        generationId: 'gen-pane-failed',
        status: 'processing',
        remainingCredits: 980,
      });
      authState.api.getImageGeneration.mockResolvedValue({ status: 'failed', error: 'The image provider timed out.' });
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<MediaCreationScreen initialTool="image" />);
      });
      await typePrompt(tree!, 'Create a dramatic studio portrait.');
      await renderer.act(async () => {
        await findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
      });

      const failure = pane(tree!)[0];
      expect(collectText(failure)).toContain('Generation failed');
      expect(collectText(failure)).toContain('The image provider timed out.');
      expect(collectText(failure)).toContain('Try again · 8 credits');
      expect(collectText(failure)).not.toContain('Back to creator');
      // The bar does not say it a second time.
      expect(collectText(bar(tree!))).not.toContain('The image provider timed out.');
      expect(collectText(tree!.root).filter((text) => text === 'The image provider timed out.')).toHaveLength(1);
    });

    it('moves a run between the page and the pane as a tablet turns, and keeps the draft', async () => {
      vi.useFakeTimers();
      setWindow(800, 1280);
      authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      // A fresh element each time, so the screen renders again and reads the window anew, as
      // `useWindowDimensions` has it do on a device.
      const screen = () => <MediaCreationScreen initialTool="image" />;
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(screen());
      });
      await typePrompt(tree!, 'Keep this through the turn.');
      await renderer.act(async () => {
        void findPressableByText(tree!.root, 'Generate · 8 credits').props.onPress();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(workspace(tree!)).toHaveLength(1);

      // Turned sideways: the run moves into the pane.
      setWindow(1280, 800);
      renderer.act(() => { tree!.update(screen()); });
      expect(workspace(tree!)).toHaveLength(0);
      expect(collectText(pane(tree!)[0])).toContain('Creating image');
      expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Keep this through the turn.');

      // Upright again: the run is open over the page as it was.
      setWindow(800, 1280);
      renderer.act(() => { tree!.update(screen()); });
      expect(pane(tree!)).toHaveLength(0);
      expect(collectText(workspace(tree!)[0])).toContain('Creating image');
      expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Keep this through the turn.');
      expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
    });
  });

  it('offers enhancement level and undo on every prompt surface', async () => {
    // Three separate prompt surfaces call enhancePrompt (one per creator
    // composer); a device check caught the controls shipping on only one of
    // them.
    authState.api.enhancePrompt.mockResolvedValue({ enhancedPrompt: 'Enhanced product prompt.', remainingCredits: 900 });

    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<MediaCreationScreen initialTool="image" />);
    });

    expect(tree!.root.findByProps({ accessibilityLabel: 'Full enhancement' })).toBeTruthy();
    const lightControl = tree!.root.findByProps({ accessibilityLabel: 'Light enhancement' });
    expect(lightControl.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));

    renderer.act(() => {
      lightControl.props.onPress();
    });
    expect(tree!.root.findByProps({ accessibilityLabel: 'Light enhancement' }).props.accessibilityState)
      .toEqual(expect.objectContaining({ checked: true }));

    renderer.act(() => {
      tree!.root.findAll((node) => String(node.type) === 'textinput')[0].props.onChangeText('creator lifts the serum');
    });
    // No enhancement has run, so there is nothing to undo yet.
    expect(tree!.root.findAllByProps({ accessibilityLabel: 'Undo enhancement' })).toHaveLength(0);

    await renderer.act(async () => {
      await findPressableByText(tree!.root, 'Enhance · Fast · 2 credits').props.onPress();
    });

    expect(authState.api.enhancePrompt).toHaveBeenCalledWith(expect.objectContaining({
      context: expect.objectContaining({ enhancementLevel: 'faithful' }),
    }), expect.objectContaining({ onBalance: expect.any(Function) }));
    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value)
      .toBe('Enhanced product prompt.');

    const undoControl = tree!.root.findAllByProps({ accessibilityLabel: 'Undo enhancement' })[0];
    expect(undoControl).toBeTruthy();
    renderer.act(() => {
      undoControl.props.onPress();
    });
    expect(tree!.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value)
      .toBe('creator lifts the serum');
  });

  it('repairs a completed saved remix with a missing named source reference without resetting edits', async () => {
    catalogState.catalog = createRemixRestoreCatalog();
    const video = {...createDefaultCreationDraft('video'), model:'seedance-2', prompt:'My edited scene: @girl is crying', aspectRatio:'9:16', resolution:'480p', duration:4, references:[]};
    draftStorage.getItem.mockResolvedValue(JSON.stringify({image:createDefaultCreationDraft('image'),video,motion:createDefaultCreationDraft('motion'),updatedAt:new Date().toISOString(),remixRestored:true,remixEditedKeys:{video:['prompt','references']}}));
    authState.api.getRemixSourceBundle.mockResolvedValue({generation:{id:'gen-girl',title:'Original',prompt:'The girl from @girl is crying',category:'video',model:'seedance-2'},result:null,inputs:{video:{referenceMode:'elements',startFrame:null,endFrame:null,elements:[{id:'girl',displayName:'Girl',handle:'@girl',url:'https://cdn.example.com/girl.png',storagePath:'generation_inputs/owner/girl.png',sourceGenerationId:null}],referenceVideos:[],referenceAudios:[]}},workflowSettings:{model:'seedance-2',referenceMode:'elements',duration:4,aspectRatio:'16:9',resolution:'480p'},restoreIssues:[]});
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async()=>{tree=renderer.create(<MediaCreationScreen initialTool="video" remixSource={{generationId:'gen-girl',postId:'post-girl'}}/>);});
    expect(tree.root.findByProps({accessibilityLabel:'Open details for Girl'})).toBeTruthy();
    expect(tree.root.findByProps({accessibilityLabel:'Generation prompt'}).props.value).toBe(video.prompt);
    expect(collectText(tree.root)).not.toContain('Unknown element mention');
    await renderer.act(async()=>{tree.unmount();});
  });

  // Audit A6. Source media are restored behind signed links that last an hour,
  // and a saved draft keeps them. Diagnostic counterexample 6: a saved remix
  // whose rail still held its references was never read again, so links that
  // had run out stayed dead, and the thumbnail's retry asked for the same link.
  describe('reference links that have run out', () => {
    const STORAGE = 'https://project.supabase.co';
    const signed = (path: string, expiresAtMs: number) => (
      `${STORAGE}/storage/v1/object/sign/${path}?token=head.${Buffer.from(JSON.stringify({ exp: Math.floor(expiresAtMs / 1000) })).toString('base64url')}.signature`
    );
    const girlPath = 'uploads/owner/girl.png';
    const otherPath = 'uploads/owner/other.png';
    const settle = () => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    const thumbnail = (tree: renderer.ReactTestRenderer, name: string) => tree.root
      .findByProps({ accessibilityLabel: `Open details for ${name}` })
      .find((node) => String(node.type) === 'stable-media-image');
    const sourceBundle = (girlUrl: string) => ({
      generation: { id: 'gen-girl', title: 'Original', prompt: 'The girl from @girl is crying', category: 'video', model: 'seedance-2' },
      result: null,
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [
            { id: 'girl', displayName: 'Girl', handle: '@girl', url: girlUrl, storagePath: girlPath, sourceGenerationId: null },
            { id: 'other', displayName: 'Other', handle: '@other', url: signed(otherPath, Date.now() + 3_600_000), storagePath: otherPath, sourceGenerationId: null },
          ],
          referenceVideos: [],
          referenceAudios: [],
        },
      },
      workflowSettings: { model: 'seedance-2', referenceMode: 'elements', duration: 4, aspectRatio: '16:9', resolution: '480p' },
      restoreIssues: [],
    });
    /** A completed remix, then edited: the girl renamed, @other removed, the frame made vertical. */
    const savedRemix = (girlUrl: string) => JSON.stringify({
      image: createDefaultCreationDraft('image'),
      video: {
        ...createDefaultCreationDraft('video'),
        model: 'seedance-2',
        prompt: 'My edited scene: @girl is crying',
        aspectRatio: '9:16',
        resolution: '480p',
        duration: 4,
        references: [{ id: 'girl', kind: 'image', url: girlUrl, storagePath: girlPath, fileName: 'girl.png', displayName: 'My girl', handle: '@girl', sourceGenerationId: null }],
      },
      motion: createDefaultCreationDraft('motion'),
      updatedAt: new Date().toISOString(),
      remixRestored: true,
      remixEditedKeys: { video: ['prompt', 'references', 'aspectRatio'] },
      remixOriginal: null,
    });
    const openRemix = async () => {
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-girl', postId: 'post-girl' }} />); });
      await settle();
      return tree;
    };

    beforeEach(() => {
      catalogState.catalog = createRemixRestoreCatalog();
    });

    it('reads the source again for a saved remix whose links have expired, and keeps every edit', async () => {
      const fresh = signed(girlPath, Date.now() + 3_600_000);
      draftStorage.getItem.mockResolvedValue(savedRemix(signed(girlPath, Date.now() - 60_000)));
      authState.api.getRemixSourceBundle.mockResolvedValue(sourceBundle(fresh));

      const tree = await openRemix();
      await settle();

      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
      // What Settings' support line will say about this draft.
      expect(readCreatorSession()).toMatchObject({ tool: 'video', outcome: 'recovered', referenceCount: 1 });
      expect(thumbnail(tree, 'My girl').props.url).toBe(fresh);
      expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Other' })).toHaveLength(0);
      expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('My edited scene: @girl is crying');
      expect(JSON.parse(draftStorage.setItem.mock.lastCall![1]).video).toMatchObject({
        aspectRatio: '9:16',
        references: [expect.objectContaining({ id: 'girl', displayName: 'My girl', url: fresh })],
      });
    });

    it('resumes a saved remix whose links are still good without reading the source', async () => {
      const good = signed(girlPath, Date.now() + 3_600_000);
      draftStorage.getItem.mockResolvedValue(savedRemix(good));

      const tree = await openRemix();

      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(readCreatorSession()).toMatchObject({ tool: 'video', outcome: 'resumed', referenceCount: 1 });
      expect(thumbnail(tree, 'My girl').props.url).toBe(good);
    });

    // An original shared by link only starts for the post id alone. A saved remix is kept under
    // its route's post and creation, so the run it starts later still names that post.
    it('names the post a saved remix was opened from when its run starts', async () => {
      const saved = JSON.parse(savedRemix(signed(girlPath, Date.now() + 3_600_000)));
      draftStorage.getItem.mockImplementation(async (key: string) => (
        key === creationDraftStorageKey(remixDraftScope('user-123', { generationId: 'gen-girl', postId: 'post-girl' })!)
          ? JSON.stringify({ ...saved, video: { ...saved.video, sourceGenerationId: 'gen-girl' } })
          : null
      ));
      authState.api.startGeneration.mockResolvedValue({ predictionId: 'pred-1', status: 'starting' } as never);

      const tree = await openRemix();
      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      await renderer.act(async () => { findPressableByLabelPrefix(tree.root, 'Generate ·').props.onPress(); });
      await settle();

      expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
      expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({
        sourceGenerationId: 'gen-girl',
        sourcePostId: 'post-girl',
      });
      tree.unmount();
    });

    it('renews a remix thumbnail from its source when it is retried', async () => {
      draftStorage.getItem.mockResolvedValue(savedRemix(signed(girlPath, Date.now() + 3_600_000)));
      const renewedLink = `${STORAGE}/storage/v1/object/sign/${girlPath}?token=renewed`;
      authState.api.getRemixSourceBundle.mockResolvedValue(sourceBundle(renewedLink));
      const tree = await openRemix();

      let renewed: string | undefined;
      await renderer.act(async () => { renewed = await thumbnail(tree, 'My girl').props.resolveRetryUrl(); });

      expect(renewed).toBe(renewedLink);
      expect(authState.api.getRemixSourceBundle).toHaveBeenCalledWith('gen-girl', { postId: 'post-girl' });
      expect(authState.api.createMediaReadUrl).not.toHaveBeenCalled();
      expect(thumbnail(tree, 'My girl').props.url).toBe(renewedLink);
    });

    it("renews the creator's own upload by signing it again when it is retried", async () => {
      catalogState.catalog = createTestGenerationModelCatalog();
      const ownPath = 'uploads/user-123/product.png';
      draftStorage.getItem.mockResolvedValue(JSON.stringify({
        image: {
          ...createDefaultCreationDraft('image'),
          prompt: 'A product shot with @product',
          references: [{ id: 'product', kind: 'image', url: signed(ownPath, Date.now() - 60_000), storagePath: ownPath, fileName: 'product.png', displayName: 'Product', handle: '@product', sourceGenerationId: null }],
        },
        video: createDefaultCreationDraft('video'),
        motion: createDefaultCreationDraft('motion'),
        updatedAt: new Date().toISOString(),
      }));
      const renewedLink = `${STORAGE}/storage/v1/object/sign/${ownPath}?token=renewed`;
      authState.api.createMediaReadUrl.mockResolvedValue({ success: true, signedUrl: renewedLink, expiresInSeconds: 3600 });
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(<MediaCreationScreen initialTool="image" />); });
      await settle();

      let renewed: string | undefined;
      await renderer.act(async () => { renewed = await thumbnail(tree, 'Product').props.resolveRetryUrl(); });

      expect(renewed).toBe(renewedLink);
      expect(authState.api.createMediaReadUrl).toHaveBeenCalledWith({ storagePath: ownPath });
      expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
      expect(thumbnail(tree, 'Product').props.url).toBe(renewedLink);
    });
  });

  // The creators parity pass (archive/web-mobile-creators-compare-2026-10-13, package P7a): what a
  // run sends, what the failure view offers first, and what a draft keeps across a model change,
  // a finished run, a closed creator and a swept upload.
  describe('what a run sends and what a draft keeps', () => {
    const memory = new Map<string, string>();
    const ordinaryKey = creationDraftStorageKey(ordinaryDraftScope('user-123'));
    const activeRunKey = activeGenerationRecordStorageKey('user-123');
    // Past the quote's delay and the autosave's, and past every storage read a load makes.
    const settle = () => renderer.act(async () => { await vi.advanceTimersByTimeAsync(450); });
    const savedDrafts = (overrides: { image?: Record<string, unknown>; video?: Record<string, unknown>; motion?: Record<string, unknown> }) => JSON.stringify({
      image: { ...createDefaultCreationDraft('image'), ...overrides.image },
      video: { ...createDefaultCreationDraft('video'), ...overrides.video },
      motion: { ...createDefaultCreationDraft('motion'), ...overrides.motion },
      updatedAt: new Date().toISOString(),
    });
    const storedDrafts = () => JSON.parse(memory.get(ordinaryKey) ?? 'null');
    const text = (tree: renderer.ReactTestRenderer) => collectText(tree.root).join('\n');
    const pressables = (root: renderer.ReactTestInstance) => root.findAll((node) => String(node.type) === 'pressable');
    const labelled = (root: renderer.ReactTestInstance, label: string) => root.find((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === label
    ));
    const generateButton = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Generate');
    const blocker = (tree: renderer.ReactTestRenderer) => collectText(tree.root.findByProps({ testID: 'creator-contextual-blocker' })).join(' ');
    const modelChip = (tree: renderer.ReactTestRenderer) => findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel as string;
    const pickModel = async (tree: renderer.ReactTestRenderer, displayName: string) => {
      renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress(); });
      await renderer.act(async () => { findPressableByLabelPrefix(tree.root, `${displayName}.`).props.onPress(); });
    };
    const open = async (element: React.ReactElement, options?: Parameters<typeof renderer.create>[1]) => {
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(element, options); });
      await settle();
      return tree;
    };
    const typePrompt = async (tree: renderer.ReactTestRenderer, prompt: string) => {
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onChangeText(prompt); });
      await settle();
    };
    const pressGenerate = async (tree: renderer.ReactTestRenderer) => {
      await renderer.act(async () => { void findPressableByLabelPrefix(tree.root, 'Generate ·').props.onPress(); });
      await settle();
    };
    const started = (predictionId: string, extra: Record<string, unknown> = {}) => ({
      success: true, predictionId, generationId: `gen-${predictionId}`, status: 'processing', remainingCredits: 990, cost: 8, ...extra,
    });
    const refusal = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code, details: { code, error: message } });
    const missingUpload = () => Object.assign(new Error('That upload is no longer available.'), { status: 404, code: 'MEDIA_OBJECT_NOT_FOUND' });
    const expiredLink = (path: string) => `https://project.supabase.co/storage/v1/object/sign/${path}?token=head.${Buffer.from(JSON.stringify({ exp: Math.floor((Date.now() - 3_600_000) / 1000) })).toString('base64url')}.signature`;

    beforeEach(() => {
      vi.useFakeTimers();
      memory.clear();
      draftStorage.getItem.mockImplementation(async (key: string) => memory.get(key) ?? null);
      draftStorage.setItem.mockImplementation(async (key: string, value: string) => { memory.set(key, value); });
      draftStorage.removeItem.mockImplementation(async (key: string) => { memory.delete(key); });
      quoteEchoingSettings();
    });

    describe('a model picked with fewer reference slots', () => {
      const wide = () => parityImageModel('wide-image', 'Wide Image', 5);
      const narrow = () => parityImageModel('narrow-image', 'Narrow Image', 2);
      const fourReferences = () => ['alpha', 'bravo', 'charlie', 'delta'].map((id) => stagedMedia(id));

      it('waits for its descriptor, keeps every reference, and blocks Generate until the extras go; the first model takes them all again', async () => {
        const full = parityCatalog([wide(), narrow()]);
        // The screen holds details for the draft's model only; the picker lists the other by its summary.
        catalogState.catalog = parityCatalog([wide()]);
        catalogState.summaries = full.models;
        let release: () => void = () => undefined;
        catalogState.loadDetails = async () => {
          await new Promise<void>((resolve) => { release = resolve; });
          catalogState.catalog = full;
          return full;
        };
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', prompt: 'A bottle on linen', references: fourReferences() } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        expect(text(tree)).toContain('4 / 5');
        expect(generateButton(tree).props.disabled).toBe(false);

        await pickModel(tree, 'Narrow Image');
        // The row turns while the details load, and the draft stays where it was.
        expect(tree.root.findAllByProps({ testID: 'model-picker-row-loading' })).not.toHaveLength(0);
        expect(modelChip(tree)).toContain('Wide Image');
        await renderer.act(async () => { release(); });
        await settle();

        expect(modelChip(tree)).toContain('Narrow Image');
        expect(text(tree)).not.toContain('Choose model');
        // Two go with the run; two wait, each with its own Remove, under the slot's own message.
        expect(pressables(tree.root).filter((node) => String(node.props.accessibilityLabel).startsWith('Open details for'))).toHaveLength(2);
        const standby = tree.root.findByProps({ testID: 'standby-references' });
        expect(collectText(standby)).toEqual(expect.arrayContaining(['Not sent with this run', 'Reference images supports up to 2 inputs.']));
        expect(pressables(standby).map((node) => node.props.accessibilityLabel)).toEqual(['Remove Charlie', 'Remove Delta']);
        expect(blocker(tree)).toContain('Reference images supports up to 2 inputs.');
        expect(generateButton(tree).props.disabled).toBe(true);
        expect(storedDrafts().image.references.map((media: { id: string }) => media.id)).toEqual(['alpha', 'bravo', 'charlie', 'delta']);

        await pickModel(tree, 'Wide Image');
        await settle();
        expect(modelChip(tree)).toContain('Wide Image');
        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
        expect(text(tree)).toContain('4 / 5');
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('lets a waiting extra be removed from the rail, which clears the block', async () => {
        catalogState.catalog = parityCatalog([wide(), narrow()]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'narrow-image', catalogRevision: 'parity-rev', prompt: 'A bottle on linen', references: fourReferences().slice(0, 3) } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        expect(generateButton(tree).props.disabled).toBe(true);

        renderer.act(() => { labelled(tree.root, 'Remove Charlie').props.onPress(); });
        await settle();
        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
        expect(text(tree)).toContain('Charlie was removed from this draft.');
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('shows a prompt-only model’s note where the rail was, with the references it keeps waiting beside it', async () => {
        catalogState.catalog = parityCatalog([wide(), parityImageModel('text-image', 'Text Image', 0)]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', prompt: 'A bottle on linen', references: fourReferences().slice(0, 2) } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await pickModel(tree, 'Text Image');
        await settle();
        expect(text(tree)).toContain('Prompt-only model');
        expect(text(tree)).toContain('Text Image does not accept reference images. Switch models whenever you need identity, product, or style anchors.');
        expect(text(tree)).not.toContain('0 / 0');
        expect(collectText(tree.root.findByProps({ testID: 'standby-references' }))).toContain('Text Image does not support image references.');
        expect(generateButton(tree).props.disabled).toBe(true);

        renderer.act(() => { labelled(tree.root, 'Remove Alpha').props.onPress(); });
        renderer.act(() => { labelled(tree.root, 'Remove Bravo').props.onPress(); });
        await settle();
        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
        expect(text(tree)).toContain('Prompt-only model');
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('draws no reference as left out while its model’s details are still loading', async () => {
        catalogState.catalog = parityCatalog([wide()]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'narrow-image', catalogRevision: 'parity-rev', prompt: 'A bottle on linen', references: fourReferences() } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        expect(modelChip(tree)).toContain('Loading model settings…');
        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
        expect(pressables(tree.root).filter((node) => String(node.props.accessibilityLabel).startsWith('Open details for'))).toHaveLength(4);
      });

      it('keeps the draft on its model when the picked model’s details cannot be loaded', async () => {
        catalogState.catalog = parityCatalog([wide()]);
        catalogState.summaries = parityCatalog([wide(), narrow()]).models;
        catalogState.loadDetails = async () => { throw new Error('Could not load model settings.'); };
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', prompt: 'A bottle on linen', references: fourReferences() } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await pickModel(tree, 'Narrow Image');
        expect(text(tree)).toContain('Could not load model settings. Tap to retry.');
        expect(modelChip(tree)).toContain('Wide Image');
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Close model picker' }).props.onPress(); });
        await settle();
        expect(text(tree)).toContain('4 / 5');
        expect(storedDrafts().image.model).toBe('wide-image');
      });
    });

    // Owner, 2026-12-25: a row of the model list says what Generate would show next if it were picked.
    describe('the prices on the model list', () => {
      type Run = { modelId: string; catalogRevision: string; settings: Record<string, unknown> };
      const costs: Record<string, number> = { 'kling-3.0-video': 45, 'seedance-2': 60, 'seedance-1.5-pro': 24, 'kling-o3': 72, 'wan-2.7': 33 };
      const quoteOf = (run: Run) => ({ modelId: run.modelId, catalogRevision: run.catalogRevision, normalizedSettings: {}, costCredits: costs[run.modelId] ?? 8 });
      /** The runs the list has asked the prices of, a request at a time. */
      const listed = () => authState.api.quoteGenerationModels.mock.calls.map(([runs]) => runs as Run[]);
      const row = (tree: renderer.ReactTestRenderer, name: string) => findPressableByLabelPrefix(tree.root, `${name}.`);
      const waiting = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'model-row-price-pending');
      const openList = (tree: renderer.ReactTestRenderer) => renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress(); });
      /** The panel is laid out, its entrance plays and the sheet comes to rest. */
      const rest = async (tree: renderer.ReactTestRenderer) => {
        const panel = tree.root.find((node) => String(node.type) === 'view' && node.props.accessibilityViewIsModal && node.props.onLayout);
        await renderer.act(async () => { panel.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } } }); });
        await settle();
      };
      const videos = () => [parityKlingVideo(), paritySeedanceVideo(), paritySeedanceOneFive(), parityKlingO3(), liveWan27()];

      beforeEach(() => {
        authState.api.quoteGenerationModel.mockImplementation(async (run: Run) => quoteOf(run));
        authState.api.quoteGenerationModels.mockImplementation(async (runs: Run[]) => ({ quotes: runs.map((run) => ({ ok: true, quote: quoteOf(run) })) }));
      });

      it('are asked for together once the sheet is at rest, and Generate says the same after a pick without asking', async () => {
        catalogState.catalog = parityCatalog(videos());
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'kling-3.0-video', catalogRevision: 'parity-rev', prompt: 'A slow push in' } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);

        openList(tree);
        await settle();
        // Still coming in: the model in use repeats Generate's price, and the others keep the room of theirs.
        expect(listed()).toEqual([]);
        expect(row(tree, 'Kling 3.0 Cinematic').props.accessibilityLabel).toContain('45 credits');
        expect(waiting(tree)).toHaveLength(8);

        await rest(tree);
        expect(listed().map((runs) => runs.map((run) => run.modelId))).toEqual([['seedance-2', 'seedance-1.5-pro', 'kling-o3', 'wan-2.7']]);
        expect(waiting(tree)).toHaveLength(0);
        expect(collectText(row(tree, 'Seedance 2'))).toEqual(expect.arrayContaining(['60 credits', '720P · 5s']));

        await renderer.act(async () => { row(tree, 'Seedance 2').props.onPress(); });
        await settle();
        expect(modelChip(tree)).toContain('Seedance 2');
        expect(generateButton(tree).props.accessibilityLabel).toContain('60 credits');
        expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);

        // Opened again on the draft that pick left: priced minutes ago but for the model it left.
        openList(tree);
        await rest(tree);
        expect(waiting(tree)).toHaveLength(0);
        const requests = listed().length;
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Close model picker' }).props.onPress(); });
        openList(tree);
        expect(waiting(tree)).toHaveLength(0);
        await rest(tree);
        expect(listed()).toHaveLength(requests);
      });

      it('are for the very run each pick makes, references and settings with it', async () => {
        catalogState.catalog = parityCatalog(videos());
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video', catalogRevision: 'parity-rev', prompt: 'A slow push in', duration: 9, sound: true, mode: 'pro', aspectRatio: '9:16',
          startFrame: stagedMedia('opening'), references: [stagedMedia('girl'), stagedMedia('street'), stagedMedia('walk', 'video')],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        for (const [id, name] of [['seedance-2', 'Seedance 2'], ['wan-2.7', 'Wan 2.7'], ['kling-o3', 'Kling O3'], ['seedance-1.5-pro', 'Seedance 1.5 Pro'], ['kling-3.0-video', 'Kling 3.0 Cinematic']]) {
          forgetQuotedCosts();
          openList(tree);
          await rest(tree);
          const priced = listed().at(-1)!.find((run) => run.modelId === id);
          // With the prices forgotten, Generate has to ask for the picked run itself.
          forgetQuotedCosts();
          authState.api.quoteGenerationModel.mockClear();
          await renderer.act(async () => { row(tree, name).props.onPress(); });
          await settle();
          expect(modelChip(tree)).toContain(name);
          expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);
          expect(JSON.stringify(authState.api.quoteGenerationModel.mock.calls[0][0])).toBe(JSON.stringify(priced));
        }
      });

      it('wait for the details of the rows drawn alone: an older version is loaded and priced once its fold is open', async () => {
        const lead = { ...parityImageModel('nano-banana-2', 'Nano Banana 2.0', 2), recommended: true, sortOrder: 10 };
        const other = { ...parityImageModel('flux', 'FLUX.3 Klein', 2), sortOrder: 10_010 };
        const older = { ...parityImageModel('flux-old', 'FLUX.2', 2), sortOrder: 20_010 };
        const full = parityCatalog([lead, other, older]);
        catalogState.catalog = parityCatalog([lead]);
        catalogState.summaries = full.models;
        const loadDetails = vi.fn(async (_ids: string[]) => full);
        catalogState.loadDetails = loadDetails;
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        openList(tree);
        await rest(tree);
        expect(loadDetails.mock.calls).toEqual([[['flux']]]);
        expect(collectText(row(tree, 'FLUX.3 Klein'))).toEqual(expect.arrayContaining(['8 credits', '1K']));

        await renderer.act(async () => { findPressableByLabelPrefix(tree.root, 'Older versions').props.onPress(); });
        await settle();
        expect(loadDetails.mock.calls).toEqual([[['flux']], [['flux-old']]]);
        expect(collectText(row(tree, 'FLUX.2'))).toEqual(expect.arrayContaining(['8 credits', '1K']));
        expect(listed().map((runs) => runs.map((run) => run.modelId))).toEqual([['flux'], ['flux-old']]);
      });

      it('are nowhere on a motion list before Generate has a clip and a picture to price, and on every row after', async () => {
        const second = { ...parityMotionModel(), id: 'kling-2.6', displayName: 'Kling 2.6', recommended: false };
        catalogState.catalog = parityCatalog([parityMotionModel(), second]);
        const without = await open(<MediaCreationScreen initialTool="motion" />);
        openList(without);
        await rest(without);
        expect(waiting(without)).toHaveLength(0);
        expect(listed()).toEqual([]);
        renderer.act(() => without.unmount());
        mountedTrees.length = 0;

        memory.set(ordinaryKey, savedDrafts({ motion: { model: 'kling-3.0', catalogRevision: 'parity-rev', characterImage: stagedMedia('dancer'), referenceVideo: stagedMedia('moves', 'video') } }));
        const tree = await open(<MediaCreationScreen initialTool="motion" />);
        openList(tree);
        await rest(tree);
        expect(listed().map((runs) => runs.map((run) => run.modelId))).toEqual([['kling-2.6']]);
        expect(collectText(row(tree, 'Kling 2.6'))).toEqual(expect.arrayContaining(['8 credits', '720P · 4s']));
      });

      it('leave a row bare and pressable when they cannot be asked for, with no error said', async () => {
        catalogState.catalog = parityCatalog(videos());
        authState.api.quoteGenerationModels.mockRejectedValue(new ApiError('Network request failed.', 0));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        openList(tree);
        await rest(tree);
        expect(waiting(tree)).toHaveLength(0);
        expect(collectText(row(tree, 'Seedance 2'))).toEqual(['Seedance 2', 'Kling 3.0 test descriptor']);
        expect(text(tree)).not.toMatch(/Tap to retry|Network request failed/);
        await renderer.act(async () => { row(tree, 'Seedance 2').props.onPress(); });
        expect(modelChip(tree)).toContain('Seedance 2');
      });
    });

    // Veo 3.1's pictures go on Lite and Fast only (release veo-quality-references-20261030). On Quality
    // its references open no slot, so the pictures a draft holds wait apart, and the list says which
    // variants take them, as the web's standby card does.
    describe('Veo 3.1, which takes reference pictures on Lite and Fast only', () => {
      const veoDraft = (mode: string) => savedDrafts({ video: {
        model: 'veo-3.1',
        catalogRevision: 'parity-rev',
        prompt: 'A product turning slowly on a table',
        mode,
        references: [stagedMedia('hero')],
      } });

      beforeEach(() => {
        catalogState.catalog = parityCatalog([veo31Model]);
      });

      it('says under the pictures a Quality run leaves out which variants take them', async () => {
        memory.set(ordinaryKey, veoDraft('veo3'));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        const standby = tree.root.findByProps({ testID: 'standby-references' });
        expect(collectText(standby)).toEqual(['Not sent with this run', 'Veo 3.1 takes reference pictures on Lite or Fast.', 'Remove']);
        expect(pressables(standby).map((node) => node.props.accessibilityLabel)).toEqual(['Remove Hero']);
        // It explains and holds nothing: the run goes as frames.
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('draws no list on Lite, which sends the picture', async () => {
        memory.set(ordinaryKey, veoDraft('veo3_lite'));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
        expect(labelled(tree.root, 'Open details for Hero')).toBeTruthy();
        expect(text(tree)).not.toContain('takes reference pictures');
      });
    });

    // The add tile stays fixed at the start of its rail, so pictures added land beside the
    // pictures there, past the edge once they no longer fit, and the add asks the rail to bring
    // the last of them into view. Nothing else moves the rail: a saved draft read in, or a model
    // change that sends references it held back, adds nothing (the owner's "pin the add tile at
    // the start of the rails", 2026-10-21).
    describe('a reference rail with its add tile fixed at its start', () => {
      const wide = () => parityImageModel('wide-image', 'Wide Image', 8);
      const narrow = () => parityImageModel('narrow-image', 'Narrow Image', 2);
      const layOut = (tree: renderer.ReactTestRenderer, label: string, x: number) => renderer.act(() => { labelled(tree.root, label).props.onLayout(layoutAt(x)); });
      const picks = (...names: string[]) => names.map((name) => pickedImage(`${name}.png`));

      beforeEach(() => {
        vi.mocked(uploadPickedMedia).mockImplementation(async (uri) => uploaded(uri.replace('file:///', '')));
      });

      it('brings the last picture of a pick into view, the first pick into an empty rail too', async () => {
        catalogState.catalog = parityCatalog([wide()]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev' } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce(picks('one', 'two', 'three', 'four') as never);
        const rail = railScroller('image-reference-scroller');
        const tree = await open(<MediaCreationScreen initialTool="image" />, rail.options);
        rail.layOut(tree, 300);

        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        // The others are laid out too; only the last one added is followed.
        layOut(tree, 'Open details for three', 162);
        expect(rail.scrollTo).not.toHaveBeenCalled();
        layOut(tree, 'Open details for four', 243);
        expect(rail.scrollTo).toHaveBeenCalledWith({ x: 243 + 72 + rail.endInset(tree) - 300, animated: true });
        expect(rail.scrollTo).toHaveBeenCalledTimes(1);
      });

      it('brings the picture into view without animation under Reduce Motion', async () => {
        motionState.reduced = true;
        try {
          catalogState.catalog = parityCatalog([wide()]);
          memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', references: ['alpha', 'bravo', 'charlie'].map((id) => stagedMedia(id)) } }));
          vi.mocked(pickMediaList).mockResolvedValueOnce(picks('delta') as never);
          const rail = railScroller('image-reference-scroller');
          const tree = await open(<MediaCreationScreen initialTool="image" />, rail.options);
          rail.layOut(tree, 200);

          await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
          await settle();
          layOut(tree, 'Open details for delta', 243);
          expect(rail.scrollTo).toHaveBeenCalledWith({ x: 243 + 72 + rail.endInset(tree) - 200, animated: false });
        } finally {
          motionState.reduced = false;
        }
      });

      it('gives way to the creator dragging the rail when the pictures arrive', async () => {
        catalogState.catalog = parityCatalog([wide()]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', references: ['alpha', 'bravo', 'charlie'].map((id) => stagedMedia(id)) } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce(picks('delta') as never).mockResolvedValueOnce(picks('echo') as never);
        const rail = railScroller('image-reference-scroller');
        const tree = await open(<MediaCreationScreen initialTool="image" />, rail.options);
        rail.layOut(tree, 200);

        renderer.act(() => { rail.find(tree).props.onScrollBeginDrag(); });
        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        layOut(tree, 'Open details for delta', 243);
        expect(rail.scrollTo).not.toHaveBeenCalled();

        renderer.act(() => { rail.find(tree).props.onScrollEndDrag({ nativeEvent: { contentOffset: { x: 0, y: 0 } } }); });
        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        layOut(tree, 'Open details for echo', 324);
        expect(rail.scrollTo).toHaveBeenCalledWith({ x: 324 + 72 + rail.endInset(tree) - 200, animated: true });
      });

      it('stays where it is when the saved draft is read, and when a model change sends the references it held back', async () => {
        catalogState.catalog = parityCatalog([wide(), narrow()]);
        const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'];
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', references: names.map((name) => stagedMedia(name.toLowerCase())) } }));
        const rail = railScroller('image-reference-scroller');
        const tree = await open(<MediaCreationScreen initialTool="image" />, rail.options);
        rail.layOut(tree, 300);
        names.forEach((name, index) => layOut(tree, `Open details for ${name}`, index * 81));

        await pickModel(tree, 'Narrow Image');
        await settle();
        expect(pressables(tree.root).filter((node) => String(node.props.accessibilityLabel).startsWith('Open details for'))).toHaveLength(2);
        await pickModel(tree, 'Wide Image');
        await settle();
        names.slice(2).forEach((name, index) => layOut(tree, `Open details for ${name}`, (index + 2) * 81));
        expect(rail.scrollTo).not.toHaveBeenCalled();
      });

      // The model can be changed while an upload runs: what it then adds waits with the pictures
      // the new model holds back, and a later change that sends it is still no add.
      it('lets a picture that lands held back join later without moving the rail', async () => {
        catalogState.catalog = parityCatalog([wide(), narrow()]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev', references: ['alpha', 'bravo', 'charlie', 'delta'].map((id) => stagedMedia(id)) } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce(picks('late') as never);
        let land: () => void = () => undefined;
        vi.mocked(uploadPickedMedia).mockImplementation((uri) => new Promise<UploadedMedia>((resolve) => { land = () => resolve(uploaded(uri.replace('file:///', ''))); }));
        const rail = railScroller('image-reference-scroller');
        const tree = await open(<MediaCreationScreen initialTool="image" />, rail.options);
        rail.layOut(tree, 300);

        await renderer.act(async () => {
          void labelled(tree.root, 'Add reference images').props.onPress();
          await vi.advanceTimersByTimeAsync(0);
        });
        await pickModel(tree, 'Narrow Image');
        await settle();
        await renderer.act(async () => { land(); });
        await settle();
        expect(storedDrafts().image.references.map((media: { displayName: string }) => media.displayName)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'late']);
        expect(pressables(tree.root).some((node) => node.props.accessibilityLabel === 'Open details for late')).toBe(false);

        await pickModel(tree, 'Wide Image');
        await settle();
        layOut(tree, 'Open details for late', 324);
        expect(rail.scrollTo).not.toHaveBeenCalled();
      });
    });

    describe('Kling 3.0, the default video model', () => {
      it('adds named video elements, sends them beside its start frame, and offers them to mention', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          prompt: 'The dancer spins',
          startFrame: stagedMedia('door', 'image', { displayName: 'Start Frame' }),
        } }));
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 4000 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue({
          signedUrl: 'https://cdn.example.com/move.mp4', storagePath: 'uploads/user-123/move.mp4', mimeType: 'video/mp4', fileName: 'move.mp4', kind: 'video', durationSeconds: 4, sizeBytes: 4096,
        });
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        expect(text(tree)).toContain('Frames and references');

        await renderer.act(async () => { await labelled(tree.root, 'Add Video 0/3').props.onPress(); });
        await settle();
        expect(text(tree)).not.toContain('This model does not support reference videos.');
        expect(labelled(tree.root, 'Open details for Reference Video')).toBeTruthy();

        let prompt = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
        renderer.act(() => prompt.props.onFocus());
        renderer.act(() => prompt.props.onChangeText('The dancer from @ref spins'));
        prompt = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
        renderer.act(() => prompt.props.onSelectionChange({ nativeEvent: { selection: { start: 20, end: 20 } } }));
        renderer.act(() => labelled(tree.root, 'Insert @reference_video, Reference Video').props.onPress());
        await settle();

        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
        const request = authState.api.startGeneration.mock.calls[0][0] as { prompt: string; inputs: Array<Record<string, unknown>> };
        expect(request.prompt).toBe('The dancer from @reference_video spins');
        expect(request.inputs).toEqual(expect.arrayContaining([
          expect.objectContaining({ slot: 'startFrame', url: 'https://cdn.example.com/door.png' }),
          expect.objectContaining({ slot: 'videoElements', handle: '@reference_video', url: 'https://cdn.example.com/move.mp4', durationSeconds: 4 }),
        ]));
      });

      // A run whose creator took the first of three clips away kept two, both named "Reference Video",
      // under the handles its prompt mentions. A remix restored them without, and the run was held:
      // "Unknown element mentions: @reference_video_2, @reference_video_3".
      const clipsRemix = { generationId: 'gen-clips', postId: 'post-clips' };
      const clipsPrompt = 'Open on @reference_video_2, then @reference_video_3';
      const clipPath = (place: number) => `generation_inputs/owner/gen-clips/0${place}-reference_video.mp4`;
      const clipsSource = () => ({
        generation: { id: 'gen-clips', title: 'Two moves', prompt: clipsPrompt, category: 'video', model: 'kling-3.0-video' },
        result: null,
        inputs: {
          video: {
            referenceMode: 'frames',
            startFrame: null,
            endFrame: null,
            elements: [],
            // As the server hands kept Kling clips: a handle, and no length.
            referenceVideos: [2, 3].map((place) => ({
              kind: 'video',
              label: 'Reference Video',
              handle: `@reference_video_${place}`,
              url: `https://cdn.example.com/clip-${place}.mp4`,
              storagePath: clipPath(place),
              sourceGenerationId: null,
            })),
            referenceAudios: [],
          },
        },
        workflowSettings: { model: 'kling-3.0-video', referenceMode: 'frames', duration: 5 },
        restoreIssues: [],
      });
      const sentClips = () => (authState.api.startGeneration.mock.calls[0][0] as { prompt: string; inputs: Array<Record<string, unknown>> });

      it('restores a remix’s clips under the handles its prompt names, and renames a mention with its clip', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        authState.api.getRemixSourceBundle.mockResolvedValue(clipsSource());
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" remixSource={clipsRemix} />);
        await settle();
        expect(text(tree)).not.toContain('Unknown element mention');

        const clipTiles = pressables(tree.root).filter((node) => node.props.accessibilityLabel === 'Open details for Reference Video');
        expect(clipTiles).toHaveLength(2);
        renderer.act(() => { clipTiles[1].props.onPress(); });
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Reference name for Reference Video' }).props.onChangeText('Jump'); });
        renderer.act(() => { labelled(tree.root, 'Close reference details').props.onPress(); });
        await settle();

        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
        expect(sentClips().prompt).toBe('Open on @reference_video_2, then @jump');
        expect(sentClips().inputs).toEqual([
          expect.objectContaining({ slot: 'videoElements', handle: '@reference_video_2', url: 'https://cdn.example.com/clip-2.mp4' }),
          expect.objectContaining({ slot: 'videoElements', handle: '@jump', label: 'Jump', url: 'https://cdn.example.com/clip-3.mp4' }),
        ]);
      });

      const savedClip = (place: number, extra: Record<string, unknown> = {}) => ({
        id: `video-saved-${place}`,
        kind: 'video',
        url: `https://cdn.example.com/clip-${place}.mp4`,
        storagePath: clipPath(place),
        mimeType: 'video/mp4',
        fileName: `0${place}-reference_video.mp4`,
        displayName: 'Reference Video',
        durationSeconds: null,
        sizeBytes: null,
        sourceGenerationId: null,
        ...extra,
      });
      const openSavedClipsSession = async (referenceVideos: Array<Record<string, unknown>>) => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(creationDraftStorageKey(remixDraftScope('user-123', clipsRemix)!), JSON.stringify({
          image: createDefaultCreationDraft('image'),
          video: {
            ...createDefaultCreationDraft('video'),
            model: 'kling-3.0-video',
            catalogRevision: 'parity-rev',
            prompt: clipsPrompt,
            aspectRatio: '9:16',
            referenceVideos,
          },
          motion: createDefaultCreationDraft('motion'),
          updatedAt: new Date().toISOString(),
          remixRestored: true,
          remixEditedKeys: { video: ['aspectRatio'] },
        }));
        authState.api.getRemixSourceBundle.mockResolvedValue(clipsSource());
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" remixSource={clipsRemix} />);
        await settle();
        return tree;
      };
      const expectSourceHandlesSent = async (tree: renderer.ReactTestRenderer) => {
        expect(authState.api.getRemixSourceBundle).toHaveBeenCalledTimes(1);
        expect(text(tree)).not.toContain('Unknown element mention');
        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
        expect(sentClips()).toMatchObject({ prompt: clipsPrompt, settings: expect.objectContaining({ aspectRatio: '9:16' }) });
        expect(sentClips().inputs).toEqual([
          expect.objectContaining({ slot: 'videoElements', handle: '@reference_video_2', url: 'https://cdn.example.com/clip-2.mp4' }),
          expect.objectContaining({ slot: 'videoElements', handle: '@reference_video_3', url: 'https://cdn.example.com/clip-3.mp4' }),
        ]);
      };

      // A session an earlier build saved so came back as saved, its links still good, and stayed held.
      it('reads the source again for a saved remix whose clips lost the handles its prompt names', async () => {
        await expectSourceHandlesSent(await openSavedClipsSession([2, 3].map((place) => savedClip(place))));
      });

      // The catalog names such clips as the draft lands on Kling 3.0, before the source is read. When the
      // source fails, the session is saved under those stand-ins, as a session still to repair: the next
      // visit repairs it, rather than restoring it afresh over the named draft.
      it('repairs on the next visit a saved remix whose source failed after its clips were named', async () => {
        authState.api.getRemixSourceBundle.mockRejectedValueOnce(new Error('Network request failed'));
        const first = await openSavedClipsSession([2, 3].map((place) => savedClip(place)));
        await settle();
        const saved = JSON.parse(memory.get(creationDraftStorageKey(remixDraftScope('user-123', clipsRemix)!)) ?? 'null');
        expect(saved).toMatchObject({ remixRestored: true });
        expect(saved.video.referenceVideos.map((clip: { handle?: string; handleStandIn?: boolean }) => [clip.handle, clip.handleStandIn])).toEqual([
          ['@reference_video', true],
          ['@reference_video_4', true],
        ]);
        renderer.act(() => { first.unmount(); });
        authState.api.getRemixSourceBundle.mockClear();

        const tree = await open(<MediaCreationScreen initialTool="video" remixSource={clipsRemix} />);
        await settle();
        await expectSourceHandlesSent(tree);
      });

      it('keeps clips from Seedance 2 waiting on Seedance 1.5 Pro, without locking its frames or offering them to mention', async () => {
        const seedanceOneFive: GenerationModelDescriptor = {
          ...paritySeedanceVideo(),
          id: 'seedance-1.5-pro',
          displayName: 'Seedance 1.5 Pro',
          inputs: { imageReferences: { max: 2, supportsNaming: true }, videoReferences: null, audioReferences: null, startFrame: true, endFrame: true, combineFramesWithReferences: false },
          inputModes: [
            { key: 'frames', label: 'Frames', default: true, conditions: referenceModeIs('frames'), slots: frameSlots },
            {
              key: 'references',
              label: 'Reusable references',
              default: false,
              conditions: referenceModeIs('elements'),
              slots: [{ key: 'imageReferences', kind: 'image', role: 'reference', label: 'Reference images', min: 0, max: 2, supportsNaming: true }],
            },
          ],
        };
        catalogState.catalog = parityCatalog([paritySeedanceVideo(), seedanceOneFive]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          prompt: 'A walk at dusk',
          referenceVideos: [stagedMedia('stroll', 'video'), stagedMedia('turn', 'video')],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        // On Seedance 2 both go with the run.
        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);

        await pickModel(tree, 'Seedance 1.5 Pro');
        await settle();
        const standby = tree.root.findByProps({ testID: 'standby-references' });
        expect(pressables(standby).map((node) => node.props.accessibilityLabel)).toEqual(['Remove Stroll', 'Remove Turn']);
        // Nothing the run sends is a reference, so the frames stay open to a start frame.
        let framesGroup: renderer.ReactTestInstance | null = tree.root.findByProps({ testID: 'video-frame-slots' });
        while (framesGroup && framesGroup.props.pointerEvents === undefined) framesGroup = framesGroup.parent;
        expect(framesGroup?.props.pointerEvents).toBe('auto');
        expect(text(tree)).not.toContain('unavailable with references attached');
        expect(generateButton(tree).props.disabled).toBe(false);

        let prompt = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
        renderer.act(() => prompt.props.onFocus());
        renderer.act(() => prompt.props.onChangeText('A walk with @st'));
        prompt = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
        renderer.act(() => prompt.props.onSelectionChange({ nativeEvent: { selection: { start: 15, end: 15 } } }));
        expect(text(tree)).toContain('No named references match “@st”.');
      });

      // Seedance 2's clips take no handle, and the server sends a Kling 3.0 clip only under one
      // (videoElementInputs): a clip uploaded on the first and carried onto the second was quoted and
      // shown, and the run went without it.
      it('names a clip uploaded on Seedance 2 when the draft moves to Kling 3.0, and sends it', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo(), parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          prompt: 'The dancer spins',
          referenceVideos: [stagedMedia('dance', 'video', { displayName: 'Reference Video', handle: undefined })],
        } }));
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await pickModel(tree, 'Kling 3.0 Cinematic');
        await settle();
        // The draft holds the handle, so the screen offers it to the prompt: not only the run sends it.
        renderer.act(() => { labelled(tree.root, 'Open details for Reference Video').props.onPress(); });
        expect(collectText(tree.root)).toContain('Insert @reference_video');
        renderer.act(() => { labelled(tree.root, 'Close reference details').props.onPress(); });
        await settle();
        await pressGenerate(tree);

        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
        expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({
          modelId: 'kling-3.0-video',
          prompt: 'The dancer spins',
          inputs: [expect.objectContaining({ slot: 'videoElements', handle: '@reference_video', url: 'https://cdn.example.com/dance.mp4' })],
        });
      });

      // A clip the creator adds takes a handle their words mention that nothing answers to, as a picture
      // does: the clip they mean, mentioned before it was picked (or re-added after a restore left it out).
      it('gives a clip added on Kling 3.0 the handle its prompt already mentions', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'kling-3.0-video', catalogRevision: 'parity-rev', prompt: '@reference_video spins' } }));
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 4000 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue({
          signedUrl: 'https://cdn.example.com/move.mp4', storagePath: 'uploads/user-123/move.mp4', mimeType: 'video/mp4', fileName: 'move.mp4', kind: 'video', durationSeconds: 4, sizeBytes: 4096,
        });
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await renderer.act(async () => { await labelled(tree.root, 'Add Video 0/3').props.onPress(); });
        await settle();
        expect(text(tree)).not.toContain('Unknown element mention');
        await pressGenerate(tree);

        expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({
          prompt: '@reference_video spins',
          inputs: [expect.objectContaining({ slot: 'videoElements', handle: '@reference_video', url: 'https://cdn.example.com/move.mp4' })],
        });
      });
    });

    describe('a multi-shot run', () => {
      const shot = (id: string, prompt: string, duration: number) => ({ id, prompt, duration });

      it('is quoted and sent at its shots’ total, which the shot editor shows against the cap', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          isMultiShot: true,
          duration: 5,
          multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', 'She walks in', 6)],
        } }));
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        expect(collectText(tree.root.findByProps({ testID: 'video-shot-totals' }))).toEqual(['2 of 5 shots · 11s of 15s']);
        expect(authState.api.quoteGenerationModel.mock.lastCall?.[0]).toMatchObject({ settings: expect.objectContaining({ duration: 11 }) });

        await pressGenerate(tree);
        expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({
          settings: expect.objectContaining({ duration: 11 }),
          shots: [{ prompt: 'A door opens', duration: 5 }, { prompt: 'She walks in', duration: 6 }],
        });
      });

      it('stops adding shots at the cap, and says when the total runs over', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          isMultiShot: true,
          multiPrompts: ['s1', 's2', 's3', 's4'].map((id) => shot(id, `Beat ${id}`, 3)),
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        const addShot = () => labelled(tree.root, 'Add shot');
        expect(collectText(tree.root.findByProps({ testID: 'video-shot-totals' }))).toEqual(['4 of 5 shots · 12s of 15s']);
        expect(addShot().props.disabled).toBe(false);

        renderer.act(() => { addShot().props.onPress(); });
        renderer.act(() => { tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.onChangeText('Beat s5'); });
        await settle();
        expect(collectText(tree.root.findByProps({ testID: 'video-shot-totals' }))).toEqual(['5 of 5 shots · 17s of 15s']);
        expect(addShot().props.disabled).toBe(true);
        expect(addShot().props.accessibilityState).toMatchObject({ disabled: true });
        expect(blocker(tree)).toContain('Kling 3.0 Cinematic multi-shot runs can be at most 15 seconds in total.');
        expect(generateButton(tree).props.disabled).toBe(true);
      });
    });

    // Each model's own prompt limit (lib/model-catalog/provider-prompt-limits.ts), which the start
    // refused only after Generate was pressed: the counter reads against it, and past it the run
    // waits with the start's own words. Nothing typed is cut.
    describe('a prompt past its model’s own limit', () => {
      const shot = (id: string, prompt: string, duration = 5) => ({ id, prompt, duration });
      // The counter's text node, not the component that draws it (both carry the testID).
      const counterText = (tree: renderer.ReactTestRenderer, testID = 'prompt-length') => {
        const [node] = tree.root.findAll((candidate) => String(candidate.type) === 'text' && candidate.props.testID === testID);
        return { text: collectText(node).join(''), label: node.props.accessibilityLabel as string };
      };
      const promptValue = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value as string;

      it('reads over on Kling 3.0 past 2,500 and holds Generate with the model’s words, keeping every character', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'kling-3.0-video', catalogRevision: 'parity-rev' } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await typePrompt(tree, 'x'.repeat(2400));
        expect(counterText(tree).text).toBe('2,400 / 2,500');
        expect(generateButton(tree).props.disabled).toBe(false);

        await typePrompt(tree, 'x'.repeat(2501));
        expect(promptValue(tree)).toBe('x'.repeat(2501));
        expect(counterText(tree)).toEqual({ text: '2,501 / 2,500', label: '2,501 of 2,500 characters, over the limit' });
        expect(blocker(tree)).toContain('Kling 3.0 Cinematic prompts support up to 2,500 characters.');
        expect(generateButton(tree).props.disabled).toBe(true);
        expect(storedDrafts().video.prompt).toBe('x'.repeat(2501));
      });

      it('marks a story’s shot past its 500 on its chip and under it, and names that shot', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          isMultiShot: true,
          multiPrompts: [shot('s1', 'A door opens'), shot('s2', 'z'.repeat(501))],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        expect(counterText(tree, 'shot-prompt-length').text).toBe('12 / 500');
        expect(labelled(tree.root, 'Edit shot 1').props.accessibilityState).toEqual({ selected: true });
        expect(blocker(tree)).toContain('Shot 2: Kling 3.0 Cinematic shot prompts support up to 500 characters.');
        expect(generateButton(tree).props.disabled).toBe(true);

        renderer.act(() => { labelled(tree.root, 'Edit shot 2, over the character limit').props.onPress(); });
        expect(counterText(tree, 'shot-prompt-length')).toEqual({ text: '501 / 500', label: '501 of 500 characters, over the limit' });
        expect(tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.value).toBe('z'.repeat(501));

        renderer.act(() => { tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.onChangeText('z'.repeat(500)); });
        await settle();
        expect(counterText(tree, 'shot-prompt-length').text).toBe('500 / 500');
        expect(labelled(tree.root, 'Edit shot 2').props.accessibilityState).toEqual({ selected: true });
        // Nothing holds the run any more, so no blocker is drawn.
        expect(tree.root.findAllByProps({ testID: 'creator-contextual-blocker' })).toHaveLength(0);
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('keeps the prompt when the creator picks a model with a lower limit, and frees it on the way back', async () => {
        catalogState.catalog = parityCatalog([
          parityImageModel('nano-banana-2', 'Nano Banana 2.0', 4),
          parityImageModel('z-image', 'Z-Image', 0),
        ]);
        const prompt = `A harbour at dusk. ${'Lamps along the quay. '.repeat(70)}`.trim();
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'nano-banana-2', catalogRevision: 'parity-rev', prompt } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        expect(counterText(tree).text).toBe('1,558 / 20,000');
        expect(generateButton(tree).props.disabled).toBe(false);

        await pickModel(tree, 'Z-Image');
        await settle();
        expect(modelChip(tree)).toContain('Z-Image');
        expect(promptValue(tree)).toBe(prompt);
        expect(counterText(tree).text).toBe('1,558 / 1,000');
        expect(blocker(tree)).toContain('Z-Image prompts support up to 1,000 characters.');
        expect(generateButton(tree).props.disabled).toBe(true);
        expect(storedDrafts().image.prompt).toBe(prompt);

        await pickModel(tree, 'Nano Banana 2.0');
        await settle();
        expect(promptValue(tree)).toBe(prompt);
        expect(counterText(tree).text).toBe('1,558 / 20,000');
        expect(generateButton(tree).props.disabled).toBe(false);
      });
    });

    // A run is the request its price was quoted for: it carries the draft's settings in the shape
    // the quote request sent them, and nothing is read back from the quote's answer; the server
    // quotes every run again and makes it with its own normalized result. The quote here answers
    // with its price alone. A run read back from the answer went out at the model's defaults, and
    // a references run lost its input mode and its references.
    describe('the settings each kind of run carries', () => {
      const quotedSettings = () => (authState.api.quoteGenerationModel.mock.lastCall?.[0] as { settings: Record<string, unknown> }).settings;
      const sentRun = () => {
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
        return authState.api.startGeneration.mock.calls[0][0] as {
          settings: Record<string, unknown>;
          inputs: Array<Record<string, unknown>>;
          shots?: Array<Record<string, unknown>>;
        };
      };
      /** A production descriptor from the Recreate fixture, with the input modes it is published with. */
      const published = (id: string, inputModes: CatalogInputMode[] | undefined): GenerationModelDescriptor => ({
        ...createRemixRestoreCatalog().models.find((model) => model.id === id)!,
        availability: { web: true, mobile: true },
        inputModes,
      });

      beforeEach(() => {
        quoteAnsweringOnlyItsPrice();
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      });

      it('an image run', async () => {
        catalogState.catalog = parityCatalog([published('nano-banana-2', parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14).inputModes)]);
        memory.set(ordinaryKey, savedDrafts({ image: {
          model: 'nano-banana-2',
          catalogRevision: 'parity-rev',
          prompt: 'A bottle on linen',
          aspectRatio: '9:16',
          resolution: '2K',
          outputFormat: 'png',
          googleSearch: true,
        } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await pressGenerate(tree);

        const run = sentRun();
        expect(run.settings).toEqual({ aspectRatio: '9:16', resolution: '2K', outputFormat: 'png', googleSearch: true });
        expect(run.settings).toEqual(quotedSettings());
      });

      // Seedance 1.5 Pro's duration is a choice: the draft holds 8 and the run sends the option '8'.
      it('a single-shot video run, its duration a choice the draft holds as a number', async () => {
        catalogState.catalog = parityCatalog([{ ...seedance15ProModel, availability: { web: true, mobile: true } }]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-1.5-pro',
          catalogRevision: 'parity-rev',
          prompt: 'A lighthouse in a storm',
          aspectRatio: '16:9',
          resolution: '720p',
          duration: 8,
          sound: true,
          fixedLens: true,
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        await pressGenerate(tree);

        const run = sentRun();
        expect(run.settings).toEqual({
          aspectRatio: '16:9', resolution: '720p', duration: '8', sound: true, fixedLens: true, referenceMode: 'frames',
        });
        expect(run.settings).toEqual(quotedSettings());
        expect(run.inputs).toEqual([]);
      });

      it('a video run with references, in the shape its references take', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          prompt: 'The bottle from @hero turns',
          aspectRatio: '9:16',
          duration: 10,
          references: [stagedMedia('hero')],
          referenceVideos: [stagedMedia('stroll', 'video')],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        await pressGenerate(tree);

        const run = sentRun();
        expect(run.settings).toEqual({ aspectRatio: '9:16', duration: 10, referenceMode: 'elements' });
        expect(run.settings).toEqual(quotedSettings());
        expect(run.inputs).toEqual([
          expect.objectContaining({ slot: 'imageReferences', url: 'https://cdn.example.com/hero.png', handle: '@hero' }),
          expect.objectContaining({ slot: 'videoReferences', url: 'https://cdn.example.com/stroll.mp4', durationSeconds: 4 }),
        ]);
      });

      it('a multi-shot video run, at its shots’ total', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          aspectRatio: '9:16',
          mode: 'pro',
          sound: true,
          duration: 5,
          isMultiShot: true,
          multiPrompts: [{ id: 's1', prompt: 'A door opens', duration: 5 }, { id: 's2', prompt: 'She walks in', duration: 6 }],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        await pressGenerate(tree);

        const run = sentRun();
        expect(run.settings).toEqual({
          aspectRatio: '9:16', mode: 'pro', duration: 11, sound: true, isMultiShot: true, referenceMode: 'frames',
        });
        expect(run.settings).toEqual(quotedSettings());
        expect(run.shots).toEqual([{ prompt: 'A door opens', duration: 5 }, { prompt: 'She walks in', duration: 6 }]);
      });

      it('a motion run', async () => {
        catalogState.catalog = parityCatalog([published('kling-2.6', parityMotionModel().inputModes)]);
        memory.set(ordinaryKey, savedDrafts({ motion: {
          model: 'kling-2.6',
          catalogRevision: 'parity-rev',
          characterImage: stagedMedia('dancer'),
          referenceVideo: stagedMedia('routine', 'video', { durationSeconds: 6 }),
          mode: '1080p',
          characterOrientation: 'image',
          duration: 6,
        } }));
        const tree = await open(<MediaCreationScreen initialTool="motion" />);
        await pressGenerate(tree);

        const run = sentRun();
        expect(run.settings).toEqual({ resolution: '1080p', characterOrientation: 'image', duration: 6 });
        expect(run.settings).toEqual(quotedSettings());
        expect(run.inputs).toEqual([
          expect.objectContaining({ slot: 'characterImage', url: 'https://cdn.example.com/dancer.png' }),
          expect.objectContaining({ slot: 'referenceVideo', url: 'https://cdn.example.com/routine.mp4', durationSeconds: 6 }),
        ]);
      });
    });

    describe('a start the server refuses outright', () => {
      const openTyped = async (options?: Parameters<typeof renderer.create>[1]) => {
        const tree = await open(<MediaCreationScreen initialTool="image" />, options);
        await typePrompt(tree, 'A bottle on linen');
        return tree;
      };
      const workspaceButtons = (tree: renderer.ReactTestRenderer) => {
        const workspace = tree.root.findByProps({ testID: 'generation-workspace' });
        return {
          primary: workspace.findAll((node) => node.type === PrimaryButton).map((node) => node.props.label as string),
          secondary: workspace.findAll((node) => node.type === SecondaryButton).map((node) => node.props.label as string),
        };
      };

      it.each([
        ['prompt_blocked', 422, 'Edit prompt'],
        ['insufficient_credits', 402, 'Get credits'],
        ['invalid_input_media', 400, 'Replace reference'],
        ['cost_changed', 409, 'Check the new price'],
        ['CATALOG_CHANGED', 409, 'Review options'],
      ] as const)('leads with what to change for %s, with Try again second', async (code, status, action) => {
        authState.api.startGeneration.mockRejectedValue(refusal(status, code, 'Refused for a reason.'));
        const tree = await openTyped();
        await pressGenerate(tree);

        expect(text(tree)).not.toContain('Generation not confirmed');
        expect(memory.has('magicbooklet.generation.pendingAttempt.v1:user-123')).toBe(false);
        expect(workspaceButtons(tree)).toEqual({ primary: [action], secondary: ['Try again · 8 credits', 'Back to creator'] });
      });

      it('keeps Try again first for a refusal with nothing else to change, and never calls it unconfirmed', async () => {
        authState.api.startGeneration.mockRejectedValue(refusal(503, 'provider_unavailable', 'The video service is unavailable right now. No credits were used.'));
        const tree = await openTyped();
        await pressGenerate(tree);

        expect(text(tree)).not.toContain('Generation not confirmed');
        expect(text(tree)).toContain('The video service is unavailable right now. No credits were used.');
        expect(workspaceButtons(tree)).toEqual({ primary: ['Try again · 8 credits'], secondary: ['Back to creator'] });
      });

      it('takes a blocked prompt back to the prompt, with the reason under it', async () => {
        const focus = vi.fn();
        authState.api.startGeneration.mockRejectedValue(refusal(422, 'prompt_blocked', 'This prompt was blocked by our safety checks.'));
        const tree = await openTyped({
          createNodeMock: (element) => (String(element.type) === 'textinput' ? { focus, setSelection: vi.fn() } : null),
        });
        await pressGenerate(tree);
        focus.mockClear();

        renderer.act(() => { labelled(tree.root.findByProps({ testID: 'generation-workspace' }), 'Edit prompt').props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'generation-workspace' })).toHaveLength(0);
        expect(text(tree)).toContain('This prompt was blocked by our safety checks.');
        expect(focus).toHaveBeenCalled();
      });

      // The request is for the prompt on screen when the refusal is answered. A tool switch after it
      // mounted another tool's composer, which read the same request and opened the keyboard unasked.
      it('puts the cursor in no other tool’s prompt after a blocked prompt', async () => {
        const focus = vi.fn();
        authState.api.startGeneration.mockRejectedValue(refusal(422, 'prompt_blocked', 'This prompt was blocked by our safety checks.'));
        const tree = await openTyped({
          createNodeMock: (element) => (String(element.type) === 'textinput' ? { focus, setSelection: vi.fn() } : null),
        });
        await pressGenerate(tree);
        renderer.act(() => { labelled(tree.root.findByProps({ testID: 'generation-workspace' }), 'Edit prompt').props.onPress(); });
        expect(focus).toHaveBeenCalledTimes(1);

        for (const tool of ['Video', 'Motion', 'Image']) {
          renderer.act(() => { labelled(tree.root, tool).props.onPress(); });
          await settle();
        }
        expect(focus).toHaveBeenCalledTimes(1);
      });

      it('reads the balance again on a refusal for credits, and opens credits from the failure', async () => {
        authState.api.startGeneration.mockRejectedValue(refusal(402, 'insufficient_credits', 'Insufficient credits.'));
        const tree = await openTyped();
        await pressGenerate(tree);
        expect(authState.refreshProfile).toHaveBeenCalledTimes(1);

        renderer.act(() => { labelled(tree.root.findByProps({ testID: 'generation-workspace' }), 'Get credits').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith('/(tabs)/pricing');
        expect(tree.root.findAllByProps({ testID: 'generation-workspace' })).toHaveLength(0);
      });

      // Review item 7: a price the creators remember (`lib/quote-memo.ts`) never
      // outlives a refusal of a run at its price, on this screen or the next.
      it('forgets every remembered price when the start refuses a run at its price', async () => {
        const refused = await openTyped();
        expect(text(refused)).toContain('Generate · 8 credits');
        authState.api.startGeneration.mockRejectedValueOnce(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        // The asking again that the refusal brings is still on its way when the screen closes.
        authState.api.quoteGenerationModel.mockImplementation(() => new Promise(() => undefined));
        await pressGenerate(refused);
        renderer.act(() => refused.unmount());

        // The same draft on a creator opened afresh is priced by the server, not from memory.
        quoteEchoingSettings(9);
        const quotesBefore = authState.api.quoteGenerationModel.mock.calls.length;
        const next = await openTyped();
        await settle();
        expect(authState.api.quoteGenerationModel.mock.calls.length).toBeGreaterThan(quotesBefore);
        expect(text(next)).toContain('Generate · 9 credits');
        renderer.act(() => next.unmount());
      });

      it('prices the run again when the price changed', async () => {
        authState.api.startGeneration.mockRejectedValue(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        const tree = await openTyped();
        const quotesBefore = authState.api.quoteGenerationModel.mock.calls.length;
        await pressGenerate(tree);
        expect(authState.api.quoteGenerationModel.mock.calls.length).toBeGreaterThan(quotesBefore);

        renderer.act(() => { labelled(tree.root.findByProps({ testID: 'generation-workspace' }), 'Check the new price').props.onPress(); });
        expect(blocker(tree)).toContain('The price of this run changed.');
      });

      it('sends the run with the price it showed, and with the new price once it has priced the run again', async () => {
        // A schema-3 descriptor, as production's: its quote is asked with the run's own quote input.
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        // The server refuses a start it prices above the price the run carries.
        authState.api.startGeneration.mockRejectedValueOnce(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        const tree = await openTyped();
        quoteEchoingSettings(9);
        await pressGenerate(tree);
        expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({ expectedCostCredits: 8 });

        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        await renderer.act(async () => {
          labelled(tree.root.findByProps({ testID: 'generation-workspace' }), 'Try again · 9 credits').props.onPress();
        });
        await settle();
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(2);
        expect(authState.api.startGeneration.mock.calls[1][0]).toMatchObject({ expectedCostCredits: 9 });
        // Another price is another request: the same key would be refused as a reused key.
        expect(authState.api.startGeneration.mock.calls[1][1]).not.toBe(authState.api.startGeneration.mock.calls[0][1]);
      });

      // An app that asks a run's price as the deployed server no longer prices it: its quote
      // answers the same price every time, and the start refuses the run at that price every
      // time. Before, each press was refused, priced again at that price, and offered again.
      it('says the app is out of date when the run the start refused is priced again at the refused price, and holds that run', async () => {
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.startGeneration.mockRejectedValue(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        const tree = await openTyped();
        const quotesBefore = authState.api.quoteGenerationModel.mock.calls.length;
        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
        expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({ expectedCostCredits: 8 });
        expect(authState.api.quoteGenerationModel.mock.calls.length).toBeGreaterThan(quotesBefore);

        const outOfDate = 'This app is out of date, so it can’t price this run. Update it, or try again later.';
        const workspace = () => tree.root.findByProps({ testID: 'generation-workspace' });
        expect(collectText(workspace())).toContain(outOfDate);
        expect(collectText(workspace())).toContain('Your draft is saved.');
        expect(text(tree)).not.toContain('The price of this run changed.');
        // Neither Try again nor Check the new price: both would send the run the start refuses.
        expect(workspaceButtons(tree)).toEqual({ primary: [], secondary: ['Back to creator'] });

        renderer.act(() => { workspace().find((node) => node.type === SecondaryButton && node.props.label === 'Back to creator').props.onPress(); });
        expect(blocker(tree)).toBe(outOfDate);
        expect(generateButton(tree).props.disabled).toBe(true);
        // Pressed all the same, it sends nothing.
        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);

        // Another run goes as before, at its own price.
        renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });
        renderer.act(() => { labelled(tree.root, '1:1').props.onPress(); });
        renderer.act(() => { labelled(tree.root, 'Close generation parameters').props.onPress(); });
        await settle();
        expect(generateButton(tree).props.disabled).toBe(false);
        expect(text(tree)).not.toContain(outOfDate);
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(2);
        expect(authState.api.startGeneration.mock.calls[1][0]).toMatchObject({ settings: expect.objectContaining({ aspectRatio: '1:1' }), expectedCostCredits: 8 });
      });

      it('goes on as before when the run the start refused is priced again at another price', async () => {
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.startGeneration.mockRejectedValueOnce(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        const tree = await openTyped();
        quoteEchoingSettings(9);
        await pressGenerate(tree);

        expect(text(tree)).not.toContain('This app is out of date');
        expect(workspaceButtons(tree)).toEqual({ primary: ['Check the new price'], secondary: ['Try again · 9 credits', 'Back to creator'] });

        // The price moved, so the refusal is forgotten (as the web creators forget it): the same run,
        // back at the price it was refused at, is not held.
        quoteEchoingSettings(8);
        renderer.act(() => { tree.root.findByProps({ testID: 'generation-workspace' }).find((node) => node.type === SecondaryButton && node.props.label === 'Back to creator').props.onPress(); });
        for (const aspectRatio of ['1:1', '4:5']) {
          renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });
          renderer.act(() => { labelled(tree.root, aspectRatio).props.onPress(); });
          renderer.act(() => { labelled(tree.root, 'Close generation parameters').props.onPress(); });
          await settle();
        }
        expect(text(tree)).not.toContain('This app is out of date');
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('keeps holding the refused run when another run is priced at another price: only an answer for that run forgets it', async () => {
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.startGeneration.mockRejectedValue(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        const tree = await openTyped();
        const outOfDate = 'This app is out of date, so it can’t price this run. Update it, or try again later.';
        const workspace = () => tree.root.findByProps({ testID: 'generation-workspace' });
        const chooseAspectRatio = async (label: string) => {
          renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });
          renderer.act(() => { labelled(tree.root, label).props.onPress(); });
          renderer.act(() => { labelled(tree.root, 'Close generation parameters').props.onPress(); });
          await settle();
        };
        await pressGenerate(tree);
        expect(collectText(workspace())).toContain(outOfDate);
        renderer.act(() => { workspace().find((node) => node.type === SecondaryButton && node.props.label === 'Back to creator').props.onPress(); });

        // Another run, priced at 12: its price is no word on the run the start refused.
        quoteEchoingSettings(12);
        await chooseAspectRatio('1:1');
        expect(text(tree)).not.toContain(outOfDate);
        expect(generateButton(tree).props.disabled).toBe(false);

        // Back to the refused run, priced again at the price it was refused at: still held.
        quoteEchoingSettings(8);
        await chooseAspectRatio('4:5');
        expect(blocker(tree)).toBe(outOfDate);
        expect(generateButton(tree).props.disabled).toBe(true);
      });

      it('holds the refusal unjudged until a price asked since answers: the price in hand, which the run was refused at, is not read against it', async () => {
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.startGeneration.mockRejectedValue(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'));
        const tree = await openTyped();
        // The asking the refusal brings answers only when the case says so.
        let answer: (quote: unknown) => void = () => undefined;
        authState.api.quoteGenerationModel.mockImplementation(() => new Promise<unknown>((resolve) => { answer = resolve; }));
        const quotesBefore = authState.api.quoteGenerationModel.mock.calls.length;
        await pressGenerate(tree);
        expect(authState.api.quoteGenerationModel.mock.calls.length).toBe(quotesBefore + 1);

        // The price in hand is the one the start refused: no word on this build yet, so the refusal
        // stands as it was said, with the run's price unknown.
        const outOfDate = 'This app is out of date, so it can’t price this run. Update it, or try again later.';
        expect(text(tree)).not.toContain(outOfDate);
        expect(text(tree)).toContain('The price of this run changed.');
        expect(workspaceButtons(tree)).toEqual({ primary: ['Check the new price'], secondary: ['Try again', 'Back to creator'] });

        await renderer.act(async () => { answer({ modelId: 'nano-banana-2', catalogRevision: 'parity-rev', normalizedSettings: {}, costCredits: 8 }); });
        await settle();
        expect(collectText(tree.root.findByProps({ testID: 'generation-workspace' }))).toContain(outOfDate);
        expect(workspaceButtons(tree)).toEqual({ primary: [], secondary: ['Back to creator'] });
      });

      it('forgets the refusal once the server takes a run: the run it refused is not held when its price comes back', async () => {
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.startGeneration
          .mockRejectedValueOnce(refusal(409, 'cost_changed', 'The price of this run changed. Check the updated cost and generate again.'))
          .mockResolvedValue(started('pred-taken'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/out.png' });
        const tree = await openTyped();
        const outOfDate = 'This app is out of date, so it can’t price this run. Update it, or try again later.';
        const workspace = () => tree.root.findByProps({ testID: 'generation-workspace' });
        const backToCreator = () => renderer.act(() => { workspace().find((node) => node.type === SecondaryButton && node.props.label === 'Back to creator').props.onPress(); });
        const chooseAspectRatio = async (label: string) => {
          renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });
          renderer.act(() => { labelled(tree.root, label).props.onPress(); });
          renderer.act(() => { labelled(tree.root, 'Close generation parameters').props.onPress(); });
          await settle();
        };
        await pressGenerate(tree);
        expect(collectText(workspace())).toContain(outOfDate);
        backToCreator();

        // Another run, which the server takes.
        await chooseAspectRatio('1:1');
        await pressGenerate(tree);
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(2);
        expect(labelled(workspace(), 'Post to feed')).toBeTruthy();
        backToCreator();

        // The run the start refused, priced again at the price it was refused at: a run has gone
        // since, so it is not held.
        await chooseAspectRatio('4:5');
        expect(text(tree)).not.toContain(outOfDate);
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('asks storage which reference is gone when the server cannot use the run’s media, and marks it', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: { prompt: 'A bottle with @alpha', references: [stagedMedia('alpha')] } }));
        authState.api.startGeneration.mockRejectedValue(refusal(400, 'invalid_input_media', 'This reference upload has expired. Add it again.'));
        authState.api.createMediaReadUrl.mockRejectedValue(missingUpload());
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        // Its link cannot be dated, so opening the draft asked nothing.
        expect(authState.api.createMediaReadUrl).not.toHaveBeenCalled();

        await pressGenerate(tree);
        expect(authState.api.createMediaReadUrl).toHaveBeenCalledWith({ storagePath: 'uploads/user-123/alpha.png' });
        renderer.act(() => { labelled(tree.root.findByProps({ testID: 'generation-workspace' }), 'Replace reference').props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'reference-unavailable-alpha' })).not.toHaveLength(0);
        expect(blocker(tree)).toContain('This reference upload has expired. Add it again.');
      });
    });

    describe('a run the creator closed on', () => {
      const activeRun = (tool: 'image' | 'video', predictionId: string) => JSON.stringify({
        version: 1, identityUserId: 'user-123', tool, predictionId, generationId: `gen-${predictionId}`, startedAt: Date.now() - 60_000, estimatedTotalMs: null,
      });

      it('is kept from the start’s answer until it ends', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pred-live'));
        let finish: (status: unknown) => void = () => undefined;
        authState.api.getImageGeneration.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        expect(JSON.parse(memory.get(activeRunKey)!)).toMatchObject({
          version: 1, identityUserId: 'user-123', tool: 'image', predictionId: 'pred-live', generationId: 'gen-pred-live',
        });
        await renderer.act(async () => { finish({ status: 'succeeded', output: 'https://cdn.example.com/out.png' }); });
        await settle();
        expect(text(tree)).toContain('Your image');
        expect(memory.has(activeRunKey)).toBe(false);
      });

      it('is watched again when the creator opens on its tool, rather than offering Generate', async () => {
        memory.set(activeRunKey, activeRun('image', 'pred-earlier'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/earlier.png' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        expect(authState.api.getImageGeneration).toHaveBeenCalledWith('pred-earlier');
        expect(text(tree)).toContain('Your image');
        renderer.act(() => { labelled(tree.root, 'Post to feed').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith({ pathname: '/post/new', params: { generationId: 'gen-pred-earlier' } });
        expect(authState.api.startGeneration).not.toHaveBeenCalled();
        expect(memory.has(activeRunKey)).toBe(false);
      });

      it('is offered from another tool, and opens with its progress', async () => {
        memory.set(activeRunKey, activeRun('video', 'pred-video'));
        authState.api.getVideoGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        expect(text(tree)).toContain('A video run is in progress.');
        expect(authState.api.getVideoGeneration).not.toHaveBeenCalled();
        await renderer.act(async () => { labelled(tree.root, 'Open').props.onPress(); });
        expect(authState.api.getVideoGeneration).toHaveBeenCalledWith('pred-video');
        expect(text(tree)).toContain('Creating video');
        expect(text(tree)).not.toContain('A video run is in progress.');
      });
    });

    it('says a failed run’s credits came back, and reads the balance again', async () => {
      authState.api.startGeneration.mockResolvedValue(started('pred-failed'));
      authState.api.getImageGeneration.mockResolvedValue({ status: 'failed', error: 'The image provider timed out.' });
      const tree = await open(<MediaCreationScreen initialTool="image" />);
      await typePrompt(tree, 'A bottle on linen');
      await pressGenerate(tree);

      expect(text(tree)).toContain('The image provider timed out.');
      expect(text(tree)).toContain('Your 8 credits were returned.');
      expect(authState.refreshProfile).toHaveBeenCalledTimes(1);
    });

    describe('the wait', () => {
      const waitPanel = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (
        String(node.type) === 'view' && node.props.accessibilityRole === 'progressbar'
      ));
      const estimate = (tree: renderer.ReactTestRenderer) => waitPanel(tree).findAll((node) => (
        String(node.type) === 'view' && node.props.testID === 'generation-wait-estimate'
      ));
      const barWidth = (tree: renderer.ReactTestRenderer) => (waitPanel(tree).find((node) => (
        String(node.type) === 'view' && node.props.testID === 'generation-wait-bar'
      )).props.style as { width: string }).width;
      const spinners = (tree: renderer.ReactTestRenderer) => waitPanel(tree).findAll((node) => String(node.type) === 'activity-indicator');
      /** The status as the server's image route sends it, from a start fixed at the first read. */
      const processing = (estimatedTotalMs: number | null) => {
        let startedAtMs: number | null = null;
        return async () => {
          startedAtMs ??= Date.now() - 15_000;
          return {
            status: 'processing',
            timing: { appStatus: 'processing', providerState: 'generating', phaseLabel: 'Generating', startedAtMs, updatedAtMs: null, completedAtMs: null, elapsedMs: 15_000, completedInMs: null, estimatedTotalMs },
          };
        };
      };

      it('counts down the server’s estimate on a filling bar, and says so once the estimate has passed', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pred-estimate'));
        authState.api.getImageGeneration.mockImplementation(processing(60_000));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        expect(estimate(tree)).toHaveLength(1);
        expect(spinners(tree)).toHaveLength(0);
        expect(collectText(waitPanel(tree))).toContain('Est. 0:45 left');
        expect(barWidth(tree)).toBe('25%');
        // The phase and the time it has run stay under it.
        expect(collectText(waitPanel(tree)).join(' ')).toContain('The model is working on it now. Running for');

        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
        expect(collectText(waitPanel(tree))).toContain('Est. 0:15 left');
        expect(barWidth(tree)).toBe('75%');

        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
        expect(collectText(waitPanel(tree))).toContain('Taking longer than usual');
        expect(barWidth(tree)).toBe('96%');
      });

      it('says a run the server queued is in line, with its place, and never that it is running', async () => {
        // More starts than the provider takes at once: the server holds this
        // one and sends it when its turn comes. The model does not have it.
        const queued = (queuePosition: number) => ({
          status: 'waiting',
          queued: true,
          queuePosition,
          retryAfterMs: 3_000,
          timing: { appStatus: 'waiting', phaseLabel: 'Queued', startedAtMs: Date.now(), completedAtMs: null, completedInMs: null, estimatedTotalMs: null },
        });
        let release: ((status: unknown) => void) | undefined;
        authState.api.startGeneration.mockResolvedValue(started('6a0c7f2e-4d1b-4f6a-9c3e-2b8d5e7f9a10', { status: 'waiting', queued: true }));
        authState.api.getImageGeneration
          .mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }))
          .mockResolvedValueOnce(queued(1))
          .mockImplementation(processing(null));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        // From the start's own answer, before any status has been read.
        let said = collectText(waitPanel(tree)).join(' ');
        expect(said).toContain('Queued');
        expect(said).not.toContain('Queued with the model');
        expect(said).toContain('It starts by itself when its turn comes.');
        expect(said).not.toContain('Running');

        await renderer.act(async () => { release!(queued(4)); await vi.advanceTimersByTimeAsync(0); });
        said = collectText(waitPanel(tree)).join(' ');
        expect(said).toContain('Queued · 3 ahead of you');
        // Nothing has started: no estimate to count down, no bar to fill.
        expect(estimate(tree)).toHaveLength(0);
        expect(spinners(tree)).toHaveLength(1);

        /** Lets the poll's own waits pass, a second at a time, until the panel says `words`. */
        const until = async (words: string) => {
          for (let second = 0; second < 60 && !collectText(waitPanel(tree)).join(' ').includes(words); second += 1) {
            await renderer.act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
          }
          return collectText(waitPanel(tree)).join(' ');
        };

        expect(await until('Queued · starting soon')).toContain('Queued · starting soon');

        // Sent: the wait is the model's from here, and no place lingers.
        said = await until('Making your image');
        expect(said).toContain('Making your image');
        expect(said).not.toContain('ahead of you');
        expect(said).not.toContain('starting soon');
      });

      it('keeps the spinner, the phase and the time it has run for a status with no estimate', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pred-no-estimate'));
        authState.api.getImageGeneration.mockImplementation(processing(null));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        expect(estimate(tree)).toHaveLength(0);
        expect(spinners(tree)).toHaveLength(1);
        const said = collectText(waitPanel(tree)).join(' ');
        expect(said).toContain('Making your image');
        expect(said).toContain('The model is working on it now. Running for 0:00.');
        expect(said).not.toContain('Est.');
      });

      it('tells a guest whose run outlasts the watch to sign in for an alert, rather than to check Alerts', async () => {
        // A guest gets no push, and Alerts asks them to sign in.
        authState.user = null;
        authState.isGuest = true;
        authState.api.startGeneration.mockResolvedValue(started('pred-guest-long'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'processing' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(13 * 60_000); });

        const said = text(tree);
        expect(said).toContain('Progress check interrupted');
        expect(said).toContain('Generation is still processing. Sign in to get an alert when it’s done. Until then, come back to this screen.');
        expect(said).not.toContain('Check Alerts');
      });
    });

    describe('saved drafts', () => {
      it('keeps every tool’s draft after a run succeeds, as saved', async () => {
        memory.set(ordinaryKey, savedDrafts({ video: { prompt: 'My video idea' } }));
        authState.api.startGeneration.mockResolvedValue(started('pred-done'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/done.png' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'An image prompt');
        await pressGenerate(tree);

        expect(text(tree)).toContain('Your image');
        expect(draftStorage.removeItem).not.toHaveBeenCalledWith(ordinaryKey);
        expect(storedDrafts()).toMatchObject({ image: { prompt: 'An image prompt' }, video: { prompt: 'My video idea' } });
      });

      it('ends a remix’s saved session when a run in it succeeds', async () => {
        const source = { generationId: 'gen-1', postId: 'post-1' };
        authState.api.getRemixSourceBundle.mockResolvedValue({
          generation: { id: 'gen-1', title: 'Source', prompt: 'Restore this prompt.', category: 'image', model: 'nano-banana-2' },
          result: null,
          inputs: { image: { elements: [] } },
          workflowSettings: { model: 'nano-banana-2', aspectRatio: '4:5', resolution: '1K' },
          restoreIssues: [],
        });
        authState.api.startGeneration.mockResolvedValue(started('pred-remix'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/remix.png' });
        const tree = await open(<MediaCreationScreen initialTool="image" remixSource={source} />);
        await settle();
        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Restore this prompt.');
        await pressGenerate(tree);

        expect(text(tree)).toContain('Your image');
        expect(draftStorage.removeItem).toHaveBeenCalledWith(creationDraftStorageKey(remixDraftScope('user-123', source)!));
      });

      it('opens a prompt-only link on the saved drafts, replacing only its own tool’s prompt', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: { prompt: 'My old image prompt' }, video: { prompt: 'My video draft' } }));
        const tree = await open(<MediaCreationScreen initialTool="image" initialPrompt="From a deep link" />);

        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('From a deep link');
        expect(storedDrafts()).toMatchObject({ image: { prompt: 'From a deep link' }, video: { prompt: 'My video draft' } });
        renderer.act(() => { labelled(tree.root, 'Video').props.onPress(); });
        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('My video draft');
      });

      // The composer mounts on the opening draft and the saved prompt arrives after it: the details
      // sheet's insert went in front of an untouched prompt's first word.
      it('takes a reference’s handle from its details to the end of a saved prompt the creator has not touched', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: { prompt: 'A cat on a sofa', references: [stagedMedia('flowers')] } }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Open details for Flowers').props.onPress(); });
        renderer.act(() => { findPressableByText(tree.root, 'Insert @flowers').props.onPress(); });

        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('A cat on a sofa @flowers');
      });
    });

    describe('a staged upload the server has swept', () => {
      it('is marked to add again when the resumed draft’s link renews to a 404, and holds Generate until it is removed', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: {
          prompt: 'A bottle on linen',
          references: [stagedMedia('alpha', 'image', { url: expiredLink('uploads/user-123/alpha.png') }), stagedMedia('bravo')],
        } }));
        authState.api.createMediaReadUrl.mockRejectedValue(missingUpload());
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        // Only the upload whose link had run out was asked about.
        expect(authState.api.createMediaReadUrl).toHaveBeenCalledTimes(1);
        expect(authState.api.createMediaReadUrl).toHaveBeenCalledWith({ storagePath: 'uploads/user-123/alpha.png' });
        expect(collectText(tree.root.findByProps({ testID: 'reference-unavailable-alpha' }))).toEqual(['Add this reference again']);
        expect(tree.root.findAllByProps({ testID: 'reference-unavailable-bravo' })).toHaveLength(0);
        expect(blocker(tree)).toContain('Alpha is no longer available. Add this reference again.');
        expect(generateButton(tree).props.disabled).toBe(true);

        renderer.act(() => { labelled(tree.root, 'Open details for Alpha').props.onPress(); });
        renderer.act(() => { labelled(tree.root, 'Remove Alpha').props.onPress(); });
        const buttons = nativeAlertState.alert.mock.calls[0][2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === 'Remove')?.onPress?.();
          await Promise.resolve();
        });
        await settle();
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      it('is marked when a tile’s retry renews its link to a 404', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: { prompt: 'A bottle on linen', references: [stagedMedia('alpha')] } }));
        authState.api.createMediaReadUrl.mockRejectedValue(missingUpload());
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        const thumbnail = labelled(tree.root, 'Open details for Alpha').find((node) => String(node.type) === 'stable-media-image');

        await renderer.act(async () => { await expect(thumbnail.props.resolveRetryUrl()).rejects.toThrow('That upload is no longer available.'); });
        expect(tree.root.findAllByProps({ testID: 'reference-unavailable-alpha' })).not.toHaveLength(0);
        expect(generateButton(tree).props.disabled).toBe(true);
      });
    });

    // A fresh-context review of PR #481 found the screen telling a run's story its own way in places
    // where the run already says what it sends: a clip a Kling 3.0 story sends was drawn nowhere, a Wan
    // 2.7 end frame the run leaves out was drawn as going with it, the swept-upload check walked what
    // the draft holds rather than what the run sends, and Enhance described the attachments.
    describe('what the screen shows, checks and describes is the run it would send', () => {
      const shot = (id: string, prompt: string, duration: number) => ({ id, prompt, duration });
      const removeFromDetails = async (tree: renderer.ReactTestRenderer, name: string) => {
        renderer.act(() => { labelled(tree.root, `Open details for ${name}`).props.onPress(); });
        renderer.act(() => { labelled(tree.root, `Remove ${name}`).props.onPress(); });
        const buttons = nativeAlertState.alert.mock.lastCall![2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === 'Remove')?.onPress?.();
          await Promise.resolve();
        });
        await settle();
      };

      const story = (video: Record<string, unknown> = {}) => savedDrafts({ video: {
        model: 'kling-3.0-video',
        catalogRevision: 'parity-rev',
        isMultiShot: true,
        multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', '@turn spins in', 4)],
        referenceVideos: [stagedMedia('turn', 'video', { durationSeconds: 3 })],
        ...video,
      } });

      it('draws the clips a Kling 3.0 story sends, beside the rail’s own count', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, story());
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        // Kie's multi_prompt takes kling_elements, and the server reads the shots' mentions against them.
        expect(labelled(tree.root, 'Open details for Turn')).toBeTruthy();
        expect(labelled(tree.root, 'Add Video 1/3')).toBeTruthy();
        expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
        await pressGenerate(tree);
        expect((authState.api.startGeneration.mock.calls[0][0] as { inputs: unknown[] }).inputs).toEqual([
          expect.objectContaining({ slot: 'videoElements', handle: '@turn', url: 'https://cdn.example.com/turn.mp4' }),
        ]);
      });

      it('lets a story’s clip be removed with its mention, and inserts none into the prompt a story hides', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, story());
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        renderer.act(() => { labelled(tree.root, 'Open details for Turn').props.onPress(); });
        expect(text(tree)).not.toContain('Insert @turn');
        renderer.act(() => { labelled(tree.root, 'Close reference details').props.onPress(); });
        await settle();
        await removeFromDetails(tree, 'Turn');

        // Asked as a shot's mention: the sheet reads the shots, not the prompt a story hides.
        expect(nativeAlertState.alert.mock.lastCall?.[1]).toBe('Turn and @turn will be removed from this draft.');
        expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Turn' })).toHaveLength(0);
        // Its mention goes from the shot that named it, as from a single shot's prompt.
        expect(storedDrafts().video).toMatchObject({ referenceVideos: [], multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', 'spins in', 4)] });
        expect(text(tree)).toContain('Turn and @turn were removed from this draft.');
      });

      // A draft keeps both sets of words, the single shot's prompt and the story's shots, and only the ones
      // on screen lost a clip's mention when it was removed or renamed: switched to the other, the run named
      // a clip it no longer had, "Unknown element mention: @turn" (redundant-UI audit, 2026-10-21).
      describe('the words a switch between single shot and story brings back', () => {
        // The story above, with the single shot's prompt naming the clip too.
        const bothNaming = (video: Record<string, unknown> = {}) => story({ prompt: 'Close on @turn at dusk', ...video });

        beforeEach(() => {
          catalogState.catalog = parityCatalog([parityKlingVideo()]);
        });

        it('lose a removed clip’s mention from a story’s hidden prompt', async () => {
          memory.set(ordinaryKey, bothNaming());
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          await removeFromDetails(tree, 'Turn');

          expect(storedDrafts().video).toMatchObject({
            referenceVideos: [],
            prompt: 'Close on at dusk',
            multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', 'spins in', 4)],
          });
          renderer.act(() => { labelled(tree.root, 'Single shot').props.onPress(); });
          await settle();
          expect(text(tree)).not.toContain('Unknown element mention: @turn');
        });

        it('lose a removed clip’s mention from the shots a single shot hides, and say so before and after', async () => {
          memory.set(ordinaryKey, bothNaming({ isMultiShot: false, prompt: 'Close on the door at dusk' }));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          await removeFromDetails(tree, 'Turn');

          expect(nativeAlertState.alert.mock.lastCall?.[1]).toBe('Turn and @turn will be removed from this draft.');
          expect(storedDrafts().video).toMatchObject({
            prompt: 'Close on the door at dusk',
            multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', 'spins in', 4)],
          });
          expect(text(tree)).toContain('Turn and @turn were removed from this draft.');
        });

        it('rename a clip’s mention in both', async () => {
          memory.set(ordinaryKey, bothNaming());
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          renderer.act(() => { labelled(tree.root, 'Open details for Turn').props.onPress(); });
          renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Reference name for Turn' }).props.onChangeText('Spin'); });
          await settle();

          expect(storedDrafts().video).toMatchObject({
            prompt: 'Close on @spin at dusk',
            multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', '@spin spins in', 4)],
          });
        });
      });

      it('renames a story clip’s mention in the shot that names it', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, story());
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        renderer.act(() => { labelled(tree.root, 'Open details for Turn').props.onPress(); });
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Reference name for Turn' }).props.onChangeText('Spin'); });
        await settle();

        expect(storedDrafts().video).toMatchObject({
          prompt: '',
          multiPrompts: [shot('s1', 'A door opens', 5), shot('s2', '@spin spins in', 4)],
          referenceVideos: [expect.objectContaining({ displayName: 'Spin', handle: '@spin' })],
        });
      });

      // Rename runs at every keystroke. A name backspaced away on the way to a new one once left the clip
      // with no "Insert @…" and no place in the mention list (the redundant-UI leftovers' review).
      it('gives a clip whose name was emptied the @handle of the name typed after it', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          referenceVideos: [stagedMedia('turn', 'video', { durationSeconds: 3 })],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        renderer.act(() => { labelled(tree.root, 'Open details for Turn').props.onPress(); });
        const nameField = () => tree.root.find((node) => (
          String(node.type) === 'textinput' && String(node.props.accessibilityLabel).startsWith('Reference name for')
        ));
        for (const name of ['Tur', 'Tu', 'T', '', 'S', 'Sp', 'Spin']) {
          renderer.act(() => { nameField().props.onChangeText(name); });
        }
        await settle();

        expect(storedDrafts().video.referenceVideos).toEqual([expect.objectContaining({ displayName: 'Spin', handle: '@spin' })]);
        expect(text(tree)).toContain('Insert @spin');
        renderer.act(() => { labelled(tree.root, 'Close reference details').props.onPress(); });
        await settle();
        const prompt = () => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
        renderer.act(() => prompt().props.onFocus());
        renderer.act(() => prompt().props.onChangeText('Close on @sp'));
        renderer.act(() => prompt().props.onSelectionChange({ nativeEvent: { selection: { start: 12, end: 12 } } }));
        expect(labelled(tree.root, 'Insert @spin, Spin')).toBeTruthy();
      });

      // With references attached Wan 2.7 takes a start frame beside them and no end frame, and the
      // frames group's slot is the one place that start frame is drawn and added.
      describe('Wan 2.7, which sends a start frame beside its references', () => {
        const wanDraft = (video: Record<string, unknown> = {}) => savedDrafts({ video: {
          model: 'wan-2.7',
          catalogRevision: 'parity-rev',
          prompt: 'The product from @look turns on the doorstep',
          references: [stagedMedia('look')],
          ...video,
        } });
        const sentInputs = () => {
          expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
          return (authState.api.startGeneration.mock.calls[0][0] as { inputs: Array<Record<string, unknown>> }).inputs;
        };

        beforeEach(() => {
          catalogState.catalog = parityCatalog([liveWan27()]);
        });

        it('keeps an end frame apart while references go with the run', async () => {
          memory.set(ordinaryKey, wanDraft({ startFrame: stagedMedia('doorstep'), endFrame: stagedMedia('porch') }));
          const tree = await open(<MediaCreationScreen initialTool="video" />);

          const standby = tree.root.findByProps({ testID: 'standby-references' });
          expect(collectText(standby)).toContain('Not sent with this run');
          expect(pressables(standby).map((node) => node.props.accessibilityLabel)).toEqual(['Remove Porch']);
          // Its slot says why, and takes none while the references go.
          const endSlot = tree.root.findByProps({ testID: 'video-end-frame-slot' });
          expect(endSlot.props).toMatchObject({ media: null, disabled: true, helper: 'Not with references' });
          // The start frame goes with the references.
          expect(tree.root.findAllByProps({ accessibilityLabel: 'Open details for Doorstep' })).not.toHaveLength(0);
          expect(generateButton(tree).props.disabled).toBe(false);

          renderer.act(() => { labelled(standby, 'Remove Porch').props.onPress(); });
          await settle();
          expect(storedDrafts().video.endFrame).toBeNull();
          expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
          expect(text(tree)).toContain('Porch was removed from this draft.');
        });

        it('draws a start frame once, in the frames group, and sends it beside the references', async () => {
          memory.set(ordinaryKey, wanDraft({ startFrame: stagedMedia('doorstep') }));
          authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
          const tree = await open(<MediaCreationScreen initialTool="video" />);

          // The frames group's slot is the one place the start frame is drawn: a second tile in the
          // references area, bound to the same frame, only said it again.
          expect(tree.root.findByProps({ testID: 'video-start-frame-slot' }).props).toMatchObject({ disabled: false, media: expect.objectContaining({ id: 'doorstep' }) });
          expect(pressables(tree.root).filter((node) => node.props.accessibilityLabel === 'Open details for Doorstep')).toHaveLength(1);

          await pressGenerate(tree);
          expect(sentInputs()).toEqual([
            expect.objectContaining({ slot: 'imageReferences', url: 'https://cdn.example.com/look.png', handle: '@look' }),
            expect.objectContaining({ slot: 'startFrame', url: 'https://cdn.example.com/doorstep.png' }),
          ]);
        });

        it('keeps the empty start-frame slot open with references attached, and sends the frame it takes', async () => {
          memory.set(ordinaryKey, wanDraft());
          vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///doorstep.png', fileName: 'doorstep.png', mimeType: 'image/png', fileSize: 2048 } as never);
          vi.mocked(uploadPickedMedia).mockResolvedValue({
            signedUrl: 'https://cdn.example.com/doorstep.png',
            storagePath: 'uploads/user-123/doorstep.png',
            mimeType: 'image/png',
            fileName: 'doorstep.png',
            kind: 'image',
            durationSeconds: null,
            sizeBytes: 2048,
          });
          authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
          const tree = await open(<MediaCreationScreen initialTool="video" />);

          // Neither the references attached nor the slot's own state may close it: it is the way in.
          const slot = labelled(tree.root, 'Add start frame');
          expect(slot.props.disabled).toBe(false);
          let framesGroup: renderer.ReactTestInstance | null = tree.root.findByProps({ testID: 'video-frame-slots' });
          while (framesGroup && framesGroup.props.pointerEvents === undefined) framesGroup = framesGroup.parent;
          expect(framesGroup?.props.pointerEvents).toBe('auto');

          await renderer.act(async () => { await slot.props.onPress(); });
          await settle();
          expect(storedDrafts().video.startFrame).toMatchObject({ url: 'https://cdn.example.com/doorstep.png', displayName: 'Start Frame' });
          expect(pressables(tree.root).filter((node) => node.props.accessibilityLabel === 'Open details for Start Frame')).toHaveLength(1);

          await pressGenerate(tree);
          expect(sentInputs()).toEqual([
            expect.objectContaining({ slot: 'imageReferences', url: 'https://cdn.example.com/look.png', handle: '@look' }),
            expect.objectContaining({ slot: 'startFrame', url: 'https://cdn.example.com/doorstep.png' }),
          ]);
        });
      });

      it('lets a run go without a swept upload it leaves out, and marks that upload where it waits', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceOneFive()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-1.5-pro',
          catalogRevision: 'parity-rev',
          prompt: 'A walk at dusk',
          referenceVideos: [stagedMedia('stroll', 'video', { url: expiredLink('uploads/user-123/stroll.mp4') })],
        } }));
        authState.api.createMediaReadUrl.mockRejectedValue(missingUpload());
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        expect(authState.api.createMediaReadUrl).toHaveBeenCalledWith({ storagePath: 'uploads/user-123/stroll.mp4' });
        expect(tree.root.findByProps({ testID: 'standby-references' }).findAllByProps({ testID: 'reference-unavailable-stroll' })).not.toHaveLength(0);
        // Seedance 1.5 Pro takes no clip, so the run never sends it, and nothing holds the run for it.
        expect(text(tree)).not.toContain('Stroll is no longer available.');
        expect(generateButton(tree).props.disabled).toBe(false);
      });

      describe('a named subject’s pictures, which a Kling O3 subjects run sends', () => {
        const heroDraft = (side: Record<string, unknown>) => savedDrafts({ video: {
          model: 'kling-o3',
          catalogRevision: 'parity-rev',
          prompt: '@hero walks in',
          subjects: [{
            id: 'subject-hero',
            displayName: 'Hero',
            handle: '@hero',
            images: [stagedMedia('hero-front', 'image', { handle: '@hero' }), stagedMedia('hero-side', 'image', { handle: '@hero', ...side })],
          }],
        } });
        const typeAtEnd = (tree: renderer.ReactTestRenderer, value: string) => {
          let prompt = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
          renderer.act(() => prompt.props.onChangeText(value));
          prompt = tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
          renderer.act(() => prompt.props.onSelectionChange({ nativeEvent: { selection: { start: value.length, end: value.length } } }));
        };

        it('are asked about on resume, and one swept holds the run with the subject’s name', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({ url: expiredLink('uploads/user-123/hero-side.png') }));
          authState.api.createMediaReadUrl.mockRejectedValue(missingUpload());
          const tree = await open(<MediaCreationScreen initialTool="video" />);

          expect(authState.api.createMediaReadUrl).toHaveBeenCalledTimes(1);
          expect(authState.api.createMediaReadUrl).toHaveBeenCalledWith({ storagePath: 'uploads/user-123/hero-side.png' });
          expect(tree.root.findAllByProps({ testID: 'reference-unavailable-hero-side' })).not.toHaveLength(0);
          expect(blocker(tree)).toContain('A picture of Hero is no longer available. Add Hero again.');
          expect(generateButton(tree).props.disabled).toBe(true);
        });

        // The composer's mention list takes the subjects beside the references, and a bare @
        // (an empty query) lists every name the run takes.
        it('are offered to mention, for a bare @ and by name', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({}));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onFocus());

          typeAtEnd(tree, 'Walks in beside @');
          expect(labelled(tree.root, 'Insert @hero, Hero')).toBeTruthy();

          typeAtEnd(tree, 'Walks in beside @He');
          expect(labelled(tree.root, 'Insert @hero, Hero')).toBeTruthy();

          typeAtEnd(tree, 'Walks in beside @zz');
          expect(text(tree)).toContain('No named references match “@zz”.');
        });

        // The video creator's list and insert held the same refusal as the image creator's: a name
        // the prompt already held was greyed out, and neither the list nor the subject's sheet
        // inserted it.
        it('are inserted again where the prompt already names them, from the list and the sheet', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({}));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          const prompt = () => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
          renderer.act(() => prompt().props.onFocus());
          typeAtEnd(tree, '@hero walks in, then @');

          const suggestion = labelled(tree.root, 'Insert @hero, Hero, already in the prompt');
          expect(suggestion.props.disabled).toBeFalsy();
          renderer.act(() => suggestion.props.onPress());
          expect(prompt().props.value).toBe('@hero walks in, then @hero');

          renderer.act(() => prompt().props.onBlur());
          renderer.act(() => labelled(tree.root, 'Open details for Hero, @hero').props.onPress());
          renderer.act(() => findPressableByText(tree.root, 'Insert @hero').props.onPress());
          expect(prompt().props.value).toBe('@hero walks in, then @hero @hero');
        });

        // The insert from the sheet puts focus and the caret back once the sheet has gone, on the
        // video prompt's own field.
        it('put the caret back in the prompt after an insert from the subject’s sheet', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({}));
          const focus = vi.fn();
          const setSelection = vi.fn();
          const tree = await open(<MediaCreationScreen initialTool="video" />, {
            createNodeMock: (element) => (
              String(element.type) === 'textinput' && (element.props as { testID?: string }).testID === 'video-prompt-input'
                ? { focus, setSelection }
                : null
            ),
          });
          const prompt = () => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
          renderer.act(() => prompt().props.onFocus());
          typeAtEnd(tree, '@hero walks in');
          renderer.act(() => prompt().props.onBlur());
          renderer.act(() => labelled(tree.root, 'Open details for Hero, @hero').props.onPress());
          renderer.act(() => findPressableByText(tree.root, 'Insert @hero').props.onPress());
          expect(prompt().props.value).toBe('@hero walks in @hero');

          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(279); });
          expect(focus).not.toHaveBeenCalled();
          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(1); });
          expect(focus).toHaveBeenCalledTimes(1);
          expect(setSelection).toHaveBeenCalledWith(20, 20);
        });

        // A story writes its shots: the single shot's @ list goes with its field, which leaves
        // without a blur.
        it('close the @ list when the run turns into a story', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({}));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.onFocus());
          typeAtEnd(tree, 'Walks in beside @');
          expect(tree.root.findAllByProps({ testID: 'reference-mention-suggestions' })).not.toHaveLength(0);

          renderer.act(() => { labelled(tree.root, 'Multi-shot').props.onPress(); });
          expect(tree.root.findAllByProps({ testID: 'reference-mention-suggestions' })).toHaveLength(0);
        });

        // Back on a single shot, the field returns unfocused: the list came back for the old @ with
        // no field focused, and kept the unknown mention's line out of the blocker.
        it('keep the @ list shut after a round trip through a story, until the prompt is focused again', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({}));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          const prompt = () => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
          renderer.act(() => prompt().props.onFocus());
          typeAtEnd(tree, 'Walks in beside @he');
          expect(tree.root.findAllByProps({ testID: 'reference-mention-suggestions' })).not.toHaveLength(0);

          // Each switch puts the keyboard away with the field it takes; Android kept it up for a field
          // that was gone. Pressing the mode already on takes nothing away.
          renderer.act(() => { labelled(tree.root, 'Multi-shot').props.onPress(); });
          expect(keyboardState.dismiss).toHaveBeenCalledTimes(1);
          renderer.act(() => { labelled(tree.root, 'Single shot').props.onPress(); });
          expect(keyboardState.dismiss).toHaveBeenCalledTimes(2);
          renderer.act(() => { labelled(tree.root, 'Single shot').props.onPress(); });
          expect(keyboardState.dismiss).toHaveBeenCalledTimes(2);
          await settle();
          expect(tree.root.findAllByProps({ testID: 'reference-mention-suggestions' })).toHaveLength(0);
          expect(blocker(tree)).toContain('@he');

          renderer.act(() => prompt().props.onFocus());
          expect(tree.root.findAllByProps({ testID: 'reference-mention-suggestions' })).not.toHaveLength(0);
        });

        it('have a link that ran out renewed in the draft', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({ url: expiredLink('uploads/user-123/hero-side.png') }));
          authState.api.createMediaReadUrl.mockResolvedValue({ success: true, signedUrl: 'https://cdn.example.com/hero-side-renewed.png', expiresInSeconds: 3600 });
          const tree = await open(<MediaCreationScreen initialTool="video" />);

          expect(storedDrafts().video.subjects[0].images.map((image: { url: string }) => image.url)).toEqual([
            'https://cdn.example.com/hero-front.png',
            'https://cdn.example.com/hero-side-renewed.png',
          ]);
          expect(generateButton(tree).props.disabled).toBe(false);
        });

        it('takes a new name of two words, typed over the old one, and its mention follows', async () => {
          catalogState.catalog = parityCatalog([parityKlingO3()]);
          memory.set(ordinaryKey, heroDraft({}));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          renderer.act(() => { labelled(tree.root, 'Open details for Hero, @hero').props.onPress(); });
          for (const name of ['Her', 'He', 'H', '']) {
            renderer.act(() => { shownNameField(tree).props.onChangeText(name); });
            expect(shownNameField(tree).props.value).toBe(name);
          }
          // The draft keeps a subject's name until it is given another, so an empty field saves nothing.
          expect(text(tree)).not.toContain('Saving…');
          renderer.act(() => { shownNameField(tree).props.onBlur(); });
          expect(shownNameField(tree).props.value).toBe('H');
          expect(text(tree)).not.toContain('Saved to draft');

          renderer.act(() => { shownNameField(tree).props.onChangeText(''); });
          typeOnName(tree, 'Lead role');
          expect(shownNameField(tree).props.value).toBe('Lead role');
          expect(text(tree)).toContain('Saving…');
          await settle();

          expect(storedDrafts().video).toMatchObject({
            prompt: expect.stringContaining('@lead_role'),
            subjects: [expect.objectContaining({ displayName: 'Lead role', handle: '@lead_role' })],
          });
          expect(storedDrafts().video.prompt).not.toContain('@hero');
        });

        // A model without a subjects slot keeps a draft's subjects, as it keeps references: they wait apart
        // with a Remove that takes their @mention too, and are the run's again on a model that takes them.
        // Dropped, they were gone for good, and "@hero" named nothing: "Unknown element mention: @hero"
        // held the run on Kling 3.0 and on Kling O3 again (the redundant-UI leftovers' review, 2026-10-23).
        describe('through a model change away from Kling O3', () => {
          beforeEach(() => {
            catalogState.catalog = parityCatalog([parityKlingO3(), parityKlingVideo()]);
            memory.set(ordinaryKey, heroDraft({}));
          });

          it('wait apart, each with a Remove that takes its mention too', async () => {
            const tree = await open(<MediaCreationScreen initialTool="video" />);
            await pickModel(tree, 'Kling 3.0 Cinematic');
            await settle();

            expect(storedDrafts().video).toMatchObject({ model: 'kling-3.0-video', subjects: [expect.objectContaining({ handle: '@hero' })] });
            const standby = tree.root.findByProps({ testID: 'standby-references' });
            expect(pressables(standby).map((node) => node.props.accessibilityLabel)).toEqual(['Remove Hero']);
            // Kling 3.0 takes none: they lock no frames, and the prompt names nothing this run sends.
            expect(text(tree)).not.toContain('replace frames and references');
            expect(blocker(tree)).toContain('Unknown element mention: @hero');

            renderer.act(() => { labelled(standby, 'Remove Hero').props.onPress(); });
            await settle();
            expect(storedDrafts().video).toMatchObject({ subjects: [], prompt: 'walks in' });
            expect(text(tree)).toContain('Hero and @hero were removed from this draft.');
            expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
          });

          it('are the run’s again once Kling O3 is picked again', async () => {
            const tree = await open(<MediaCreationScreen initialTool="video" />);
            await pickModel(tree, 'Kling 3.0 Cinematic');
            await settle();
            await pickModel(tree, 'Kling O3');
            await settle();

            expect(storedDrafts().video).toMatchObject({ model: 'kling-o3', referenceMode: 'subjects', subjects: [expect.objectContaining({ handle: '@hero' })] });
            expect(labelled(tree.root, 'Open details for Hero, @hero')).toBeTruthy();
            expect(tree.root.findAllByProps({ testID: 'standby-references' })).toHaveLength(0);
            expect(text(tree)).not.toContain('Unknown element mention');
          });

          // A descriptor without input modes reads its run's shape off the draft's own mode, which a kept
          // subject turned to "subjects": a start frame then read as a references run in a frames-or-
          // references conflict (the branch's review, 2026-10-23).
          it('leave the frames run of a descriptor without input modes alone', async () => {
            const legacy = { ...paritySeedanceVideo(), id: 'legacy-video', displayName: 'Legacy Video', inputModes: undefined };
            catalogState.catalog = parityCatalog([parityKlingO3(), legacy]);
            memory.set(ordinaryKey, savedDrafts({ video: {
              model: 'legacy-video',
              catalogRevision: 'parity-rev',
              prompt: 'A door opens',
              startFrame: stagedMedia('door'),
              subjects: [{
                id: 'subject-hero',
                displayName: 'Hero',
                handle: '@hero',
                images: [stagedMedia('hero-front', 'image', { handle: '@hero' }), stagedMedia('hero-side', 'image', { handle: '@hero' })],
              }],
            } }));
            const tree = await open(<MediaCreationScreen initialTool="video" />);

            expect(text(tree)).not.toContain('Clear one');
            expect(text(tree)).toContain('Reusable unavailable with frames attached');
            expect(pressables(tree.root.findByProps({ testID: 'standby-references' })).map((node) => node.props.accessibilityLabel)).toEqual(['Remove Hero']);
          });
        });
      });

      it('tells the enhancer what a Kling 3.0 run sends: its start frame, and the clip that goes beside it', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          prompt: 'Open on the door, then @turn',
          startFrame: stagedMedia('door'),
          referenceVideos: [stagedMedia('turn', 'video', { durationSeconds: 3 })],
        } }));
        authState.api.enhancePrompt.mockReset().mockResolvedValue({ enhancedPrompt: 'Open on the door, then @turn, slowly.' });
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });
        expect(authState.api.enhancePrompt.mock.calls[0][0].context).toMatchObject({
          hasStartImage: true,
          hasEndImage: false,
          hasReferenceVideo: true,
          referenceImageCount: 0,
          elementReferences: [{ handle: '@turn', displayName: 'Turn' }],
          frameImageUrls: ['https://cdn.example.com/door.png'],
        });
      });
    });

    // A Remove runs once its question is answered, and the composer's handler wrote back the draft it
    // was drawn with when Remove was pressed: what landed while the question was open went with it
    // (the redundant-UI leftovers' review, 2026-10-23).
    describe('a Remove answered after the draft has moved on', () => {
      const askToRemove = (tree: renderer.ReactTestRenderer, name: string) => {
        renderer.act(() => { labelled(tree.root, `Open details for ${name}`).props.onPress(); });
        renderer.act(() => { labelled(tree.root, `Remove ${name}`).props.onPress(); });
        expect(nativeAlertState.alert.mock.lastCall?.[0]).toBe('Remove reference?');
      };
      const answerRemove = async () => {
        const buttons = nativeAlertState.alert.mock.lastCall![2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === 'Remove')?.onPress?.();
          await Promise.resolve();
        });
        await settle();
      };
      const girlDraft = (video: Record<string, unknown> = {}) => savedDrafts({ video: {
        model: 'seedance-2',
        catalogRevision: 'parity-rev',
        prompt: '@girl waves',
        references: [stagedMedia('girl')],
        ...video,
      } });

      beforeEach(() => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
      });

      it('keeps a picture that finished uploading while it was asked', async () => {
        memory.set(ordinaryKey, girlDraft());
        vi.mocked(pickMediaList).mockResolvedValueOnce([pickedImage('bottle.png')] as never);
        let finishUpload!: (media: UploadedMedia) => void;
        vi.mocked(uploadPickedMedia).mockImplementationOnce(() => new Promise((resolve) => { finishUpload = resolve; }));
        const sheets = captureActionSheets();
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        await renderer.act(async () => { void sheets[0].actions.find((action) => action.label === 'Image')!.onPress?.(); });
        await settle();
        askToRemove(tree, 'Girl');
        await renderer.act(async () => { finishUpload(uploaded('bottle.png')); });
        await settle();
        expect(storedDrafts().video.references.map((media: { displayName: string }) => media.displayName)).toEqual(['Girl', 'bottle']);

        await answerRemove();
        expect(storedDrafts().video).toMatchObject({ prompt: 'waves', references: [expect.objectContaining({ displayName: 'bottle', handle: '@bottle' })] });
        expect(labelled(tree.root, 'Open details for bottle')).toBeTruthy();
        expect(text(tree)).toContain('Girl and @girl were removed from this draft.');
      });

      it('keeps a Seedance check that came back while it was asked', async () => {
        const asset = (status: 'processing' | 'active') => ({
          success: true, assetId: 'asset-voice', assetType: 'Audio', status, rawStatus: status, error: null, sourceUrl: null, lastCheckedAt: '2026-10-23T00:00:00.000Z',
        });
        memory.set(ordinaryKey, girlDraft({ referenceAudios: [stagedMedia('voice', 'audio', { handle: undefined })] }));
        authState.api.createSeedanceAsset.mockResolvedValue(asset('processing'));
        authState.api.getSeedanceAsset.mockResolvedValue(asset('active'));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        // Seedance is still processing the track, and the screen asks again in four seconds.
        await renderer.act(async () => { labelled(tree.root, 'Prepare for Seedance for Voice').props.onPress(); });
        await settle();
        expect(labelled(tree.root, 'Check status for Voice')).toBeTruthy();
        askToRemove(tree, 'Girl');
        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
        await settle();
        expect(authState.api.getSeedanceAsset).toHaveBeenCalledWith('asset-voice');
        expect(labelled(tree.root, 'Prepare again for Voice')).toBeTruthy();

        await answerRemove();
        expect(storedDrafts().video.references).toEqual([]);
        expect(storedDrafts().video.referenceAudios).toEqual([
          expect.objectContaining({ id: 'voice', seedanceAsset: expect.objectContaining({ assetId: 'asset-voice', status: 'active' }) }),
        ]);
        expect(labelled(tree.root, 'Prepare again for Voice')).toBeTruthy();
      });
    });

    it('asks for no motion quote until both inputs are attached, and says what to add', async () => {
      vi.mocked(pickMedia)
        .mockResolvedValueOnce({ uri: 'file:///dancer.png', fileName: 'dancer.png', mimeType: 'image/png', fileSize: 2048 } as never)
        .mockResolvedValueOnce({ uri: 'file:///moves.mp4', fileName: 'moves.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 6000 } as never);
      vi.mocked(uploadPickedMedia)
        .mockResolvedValueOnce({ signedUrl: 'https://cdn.example.com/dancer.png', storagePath: 'uploads/user-123/dancer.png', mimeType: 'image/png', fileName: 'dancer.png', kind: 'image', durationSeconds: null, sizeBytes: 2048 })
        .mockResolvedValueOnce({ signedUrl: 'https://cdn.example.com/moves.mp4', storagePath: 'uploads/user-123/moves.mp4', mimeType: 'video/mp4', fileName: 'moves.mp4', kind: 'video', durationSeconds: 6, sizeBytes: 4096 });
      const tree = await open(<MediaCreationScreen initialTool="motion" />);

      expect(authState.api.quoteGenerationModel).not.toHaveBeenCalled();
      expect(blocker(tree)).toBe('Add a character image and a motion clip.');
      expect(generateButton(tree).props.accessibilityLabel).toBe('Generate');
      expect(generateButton(tree).props.disabled).toBe(true);

      await renderer.act(async () => { await labelled(tree.root, 'Add character image').props.onPress(); });
      await settle();
      expect(authState.api.quoteGenerationModel).not.toHaveBeenCalled();

      await renderer.act(async () => { await labelled(tree.root, 'Add motion video').props.onPress(); });
      await settle();
      expect(authState.api.quoteGenerationModel).toHaveBeenCalledTimes(1);
      expect(authState.api.quoteGenerationModel.mock.calls[0][0]).toMatchObject({ kind: 'motion', inputCounts: { images: 1, videos: 1 } });
      expect(generateButton(tree).props.accessibilityLabel).toBe('Generate · 8 credits');
    });

    // Foldables and tablets plan, Phase 3: the result pane beside the page (a tablet held sideways),
    // through the paths the review of #1013 found (refusals, messages the page reuses, the end of a run).
    describe('beside the result pane', () => {
      const pane = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'create-result-pane' }, { deep: false });
      const paneText = (tree: renderer.ReactTestRenderer) => collectText(pane(tree)[0]).join('\n');
      const workspace = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'generation-workspace' }, { deep: false });
      const barBlocker = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ testID: 'creator-contextual-blocker' }, { deep: false })
        .map((node) => collectText(node).join(' '));
      const switchTool = async (tree: renderer.ReactTestRenderer, tool: string) => {
        renderer.act(() => { labelled(tree.root, tool).props.onPress(); });
        await settle();
      };
      const refusedStart = 'The video service is unavailable right now. No credits were used.';

      beforeEach(() => {
        windowState.width = 1280;
        windowState.height = 800;
      });

      it('never shows a refused start as a run on its way, and keeps its words through a tool switch', async () => {
        authState.api.startGeneration.mockRejectedValue(refusal(503, 'provider_unavailable', refusedStart));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        expect(paneText(tree)).toContain('Generation failed');
        expect(paneText(tree)).toContain(refusedStart);
        expect(barBlocker(tree)).toEqual([]);

        // Switching away clears the page's message; the pane's run keeps its own words.
        await switchTool(tree, 'Video');
        expect(paneText(tree)).not.toContain(refusedStart);
        await switchTool(tree, 'Image');
        expect(paneText(tree)).toContain(refusedStart);
        expect(paneText(tree)).not.toContain('Creating image');
        expect(paneText(tree)).not.toContain('Generation will continue in the background');
        expect(authState.api.startGeneration).toHaveBeenCalledTimes(1);
      });

      it('keeps a refusal in the pane and says a later upload failure on the bar', async () => {
        authState.api.startGeneration.mockRejectedValue(refusal(503, 'provider_unavailable', refusedStart));
        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('bravo.png')] as never);
        vi.mocked(uploadPickedMedia).mockRejectedValue(new Error('Upload failed with status 500.'));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        expect(paneText(tree)).toContain(refusedStart);
        expect(paneText(tree)).not.toContain('Upload failed with status 500.');
        expect(barBlocker(tree).join(' ')).toContain('Upload failed with status 500.');
      });

      it('says on the bar what the page says while a run goes beside the pane', async () => {
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);
        expect(paneText(tree)).toContain('Creating image');

        // A tool switch during a run is refused; on a phone the run's view comes up, beside the pane the bar says why.
        await switchTool(tree, 'Video');
        expect(barBlocker(tree)).toEqual(['This generation is still running. You can switch tools when it finishes or leave and follow it in Alerts.']);
        expect(findPressableByLabelPrefix(tree.root, 'Generating').props.disabled).toBe(true);
        expect(workspace(tree)).toHaveLength(0);
      });

      it('puts a finished run away, so a narrower window shows the page, not the result over it', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pane-finished'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/pane-finished.png' });
        const screen = () => <MediaCreationScreen initialTool="image" />;
        const tree = await open(screen());
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);
        expect(paneText(tree)).toContain('Your image');
        expect(announcementState.announce).toHaveBeenCalledWith('Your image is ready.');

        // Turned upright (a medium window): the page and its bar, with the result a press away.
        windowState.width = 800;
        windowState.height = 1280;
        renderer.act(() => { tree.update(screen()); });
        await settle();
        expect(pane(tree)).toHaveLength(0);
        expect(workspace(tree)).toHaveLength(0);
        renderer.act(() => { findPressableByLabelPrefix(tree.root, 'View result').props.onPress(); });
        expect(workspace(tree)).toHaveLength(1);
      });

      it('says a failure that ends beside the page, in the run’s own view', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pane-failed'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'failed', error: 'The image provider timed out.' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        expect(paneText(tree)).toContain('The image provider timed out.');
        expect(announcementState.announce).toHaveBeenCalledWith('We couldn’t create this image.');
        expect(barBlocker(tree)).toEqual([]);
      });

      it('shows the run with the settings it was started with, not the draft changed since', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pane-line'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/pane-line.png' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        const lineBefore = collectText(pane(tree)[0])[1];
        await pressGenerate(tree);
        expect(collectText(pane(tree)[0])[1]).toBe(lineBefore);

        // A different model is picked while the result is in view.
        await pickModel(tree, 'Nano Banana Pro');
        expect(modelChip(tree)).toContain('Nano Banana Pro');
        expect(collectText(pane(tree)[0])[1]).toBe(lineBefore);
      });

      it('says nothing over the page, where the run is watched', async () => {
        windowState.width = 390;
        windowState.height = 844;
        authState.api.startGeneration.mockResolvedValue(started('phone-finished'));
        authState.api.getImageGeneration.mockResolvedValue({ status: 'succeeded', output: 'https://cdn.example.com/phone-finished.png' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);
        expect(workspace(tree)).toHaveLength(1);
        expect(announcementState.announce).not.toHaveBeenCalled();
      });
    });
  });

  describe('uploads, the result, the enhancer and the way back from sign-in', () => {
    const memory = new Map<string, string>();
    const ordinaryKey = creationDraftStorageKey(ordinaryDraftScope('user-123'));
    // Past the quote's delay and the autosave's, and past every storage read a load makes.
    const settle = () => renderer.act(async () => { await vi.advanceTimersByTimeAsync(450); });
    const savedDrafts = (overrides: { image?: Record<string, unknown>; video?: Record<string, unknown>; motion?: Record<string, unknown> }) => JSON.stringify({
      image: { ...createDefaultCreationDraft('image'), ...overrides.image },
      video: { ...createDefaultCreationDraft('video'), ...overrides.video },
      motion: { ...createDefaultCreationDraft('motion'), ...overrides.motion },
      updatedAt: new Date().toISOString(),
    });
    const storedDrafts = () => JSON.parse(memory.get(ordinaryKey) ?? 'null');
    const text = (tree: renderer.ReactTestRenderer) => collectText(tree.root).join('\n');
    const labelled = (root: renderer.ReactTestInstance, label: string) => root.find((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === label
    ));
    const hasLabel = (root: renderer.ReactTestInstance, label: string) => root.findAll((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === label
    )).length > 0;
    const blocker = (tree: renderer.ReactTestRenderer) => collectText(tree.root.findByProps({ testID: 'creator-contextual-blocker' })).join(' ');
    const labelsIn = (container: renderer.ReactTestInstance) => container
      .findAll((node) => String(node.type) === 'pressable')
      .map((node) => node.props.accessibilityLabel as string);
    const open = async (element: React.ReactElement, options?: Parameters<typeof renderer.create>[1]) => {
      let tree!: renderer.ReactTestRenderer;
      await renderer.act(async () => { tree = renderer.create(element, options); });
      await settle();
      return tree;
    };
    const typePrompt = async (tree: renderer.ReactTestRenderer, prompt: string, label = 'Generation prompt') => {
      renderer.act(() => { tree.root.findByProps({ accessibilityLabel: label }).props.onChangeText(prompt); });
      await settle();
    };
    // A press whose work is still running when the case looks: its first steps land, and nothing waits on the rest.
    const pressAndLook = (pressable: renderer.ReactTestInstance) => renderer.act(async () => {
      void pressable.props.onPress();
      await vi.advanceTimersByTimeAsync(0);
    });
    const pressGenerate = async (tree: renderer.ReactTestRenderer) => {
      await renderer.act(async () => { void findPressableByLabelPrefix(tree.root, 'Generate ·').props.onPress(); });
      await settle();
    };
    const started = (predictionId: string) => ({
      success: true, predictionId, generationId: `gen-${predictionId}`, status: 'processing', remainingCredits: 990, cost: 8,
    });
    const thumbnailUrl = (tree: renderer.ReactTestRenderer, name: string) => labelled(tree.root, `Open details for ${name}`)
      .find((node) => String(node.type) === 'stable-media-image').props.url as string;

    beforeEach(() => {
      vi.useFakeTimers();
      memory.clear();
      draftStorage.getItem.mockImplementation(async (key: string) => memory.get(key) ?? null);
      draftStorage.setItem.mockImplementation(async (key: string, value: string) => { memory.set(key, value); });
      draftStorage.removeItem.mockImplementation(async (key: string) => { memory.delete(key); });
      quoteEchoingSettings();
      authState.api.enhancePrompt.mockReset();
    });

    describe('picked references', () => {
      it('upload two at a time, keep every one that arrives, and name the one that did not', async () => {
        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('alpha.png'), pickedImage('bravo.png'), pickedImage('charlie.png')] as never);
        const finishes: Array<() => void> = [];
        vi.mocked(uploadPickedMedia).mockImplementation((uri) => new Promise<UploadedMedia>((resolve, reject) => {
          finishes.push(() => (uri === 'file:///bravo.png'
            ? reject(new Error('Upload failed with status 500.'))
            : resolve(uploaded(uri.replace('file:///', '')))));
        }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await pressAndLook(labelled(tree.root, 'Add reference images'));
        // Two at once, each able to report its bytes and to be stopped, where the loop sent one at a time.
        expect(uploadPickedMedia).toHaveBeenCalledTimes(2);
        expect(vi.mocked(uploadPickedMedia).mock.calls[0][1]).toEqual(expect.objectContaining({ signal: expect.any(AbortSignal), onProgress: expect.any(Function) }));
        await renderer.act(async () => { finishes[0](); finishes[1](); });
        expect(uploadPickedMedia).toHaveBeenCalledTimes(3);
        await renderer.act(async () => { finishes[2](); });
        await settle();

        expect(labelled(tree.root, 'Open details for alpha')).toBeTruthy();
        expect(labelled(tree.root, 'Open details for charlie')).toBeTruthy();
        expect(hasLabel(tree.root, 'Open details for bravo')).toBe(false);
        expect(blocker(tree)).toBe('Added 2 of 3. Could not add bravo.png. Upload failed with status 500.');
        expect(storedDrafts().image.references.map((media: { fileName: string }) => media.fileName)).toEqual(['alpha.png', 'charlie.png']);
      });

      // Android's system photo picker hands a picture over under its media id, and a pick that did not
      // arrive was named by it: "Could not add 1000333161.jpg" (redundant-UI audit, 2026-10-21).
      it('that did not arrive are counted by kind where their file names say nothing', async () => {
        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('1000333161.jpg'), pickedImage('bravo.png'), pickedImage('1000333162.jpg')] as never);
        vi.mocked(uploadPickedMedia).mockRejectedValue(new Error('Upload failed with status 500.'));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        expect(blocker(tree)).toBe('Could not add bravo.png and 2 pictures. Upload failed with status 500.');
      });

      it('show on the add tile how far their bytes have got', async () => {
        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('alpha.png', 4096)] as never);
        let finish: () => void = () => undefined;
        vi.mocked(uploadPickedMedia).mockImplementation((_uri, options) => new Promise<UploadedMedia>((resolve) => {
          options?.onProgress?.({ bytesSent: 1024, totalBytes: 4096, fraction: 0.25 });
          finish = () => resolve(uploaded('alpha.png', { sizeBytes: 4096 }));
        }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await pressAndLook(labelled(tree.root, 'Add reference images'));
        expect(collectText(tree.root.findByProps({ testID: 'reference-upload-progress' }))).toEqual(['25%']);
        expect(labelled(tree.root, 'Uploading reference images, 25%').props.disabled).toBe(true);

        await renderer.act(async () => { finish(); });
        await settle();
        expect(tree.root.findAllByProps({ testID: 'reference-upload-progress' })).toHaveLength(0);
        expect(labelled(tree.root, 'Open details for alpha')).toBeTruthy();
      });

      it('get handles of their own when the same photo is picked again or two are named alike', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: { prompt: 'Put @bravo on the table', references: [stagedMedia('alpha'), stagedMedia('bravo')] } }));
        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('alpha.png')] as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('alpha.png'));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        expect(storedDrafts().image.references.map((media: { handle: string }) => media.handle)).toEqual(['@alpha', '@bravo', '@alpha_2']);

        renderer.act(() => { labelled(tree.root, 'Open details for Bravo').props.onPress(); });
        renderer.act(() => { tree.root.findByProps({ accessibilityLabel: 'Reference name for Bravo' }).props.onChangeText('Alpha'); });
        await settle();
        expect(storedDrafts().image.references.map((media: { handle: string }) => media.handle)).toEqual(['@alpha', '@alpha_3', '@alpha_2']);
        expect(storedDrafts().image.prompt).toBe('Put @alpha_3 on the table');
      });

      // Android's system photo picker names a picture by its media id ("1000333161.jpg"), which named the
      // reference "1000333161" (the owner's S24, 2026-10-21).
      it('are named by their place where the file name says nothing, and answer to that name', async () => {
        // A remix whose stored picture had no handle brings it back as "@reference_2", under another name.
        memory.set(ordinaryKey, savedDrafts({ image: { references: [stagedMedia('hero', 'image', { displayName: 'Reference image 2', handle: '@reference_2' })] } }));
        vi.mocked(pickMediaList)
          .mockResolvedValueOnce([pickedImage('1000333161.jpg'), pickedImage('Bottle_shot.jpg')] as never)
          .mockResolvedValueOnce([pickedImage('1000333162.jpg')] as never);
        vi.mocked(uploadPickedMedia).mockImplementation(async (uri) => uploaded(uri.replace('file:///', '')));
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await renderer.act(async () => { await labelled(tree.root, 'Add reference images').props.onPress(); });
        await settle();
        expect(storedDrafts().image.references.map((media: { displayName: string; handle: string }) => [media.displayName, media.handle])).toEqual([
          ['Reference image 2', '@reference_2'],
          ['Reference 3', '@reference_3'],
          ['Bottle shot', '@bottle_shot'],
          ['Reference 4', '@reference_4'],
        ]);
        expect(labelled(tree.root, 'Open details for Reference 4')).toBeTruthy();
      });

      it('in a video draft are numbered among its pictures, past a place a clip answers to', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
        // A clip renamed "Reference 3" answers to @reference_3.
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          references: [stagedMedia('hero'), stagedMedia('bottle')],
          referenceVideos: [stagedMedia('turn', 'video', { displayName: 'Reference 3', handle: '@reference_3' })],
        } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce([pickedImage('1000333161.jpg')] as never);
        vi.mocked(uploadPickedMedia).mockImplementation(async (uri) => uploaded(uri.replace('file:///', '')));
        const sheets = captureActionSheets();
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        await renderer.act(async () => { await sheets[0].actions.find((action) => action.label === 'Image')!.onPress?.(); });
        await settle();
        expect(storedDrafts().video.references.map((media: { displayName: string; handle: string }) => [media.displayName, media.handle])).toEqual([
          ['Hero', '@hero'],
          ['Bottle', '@bottle'],
          ['Reference 4', '@reference_4'],
        ]);
      });

      // A rail's add tile is the way to add, now the toolbar's button is gone (A1, 2026-10-21). It
      // stays fixed at the start of its rail, outside the pictures' scroller, so it is in view
      // however many pictures follow it and wherever they are scrolled to, where at the end it went
      // past the screen's edge from the fourth reference (the owner's call, 2026-10-21). The
      // pictures' scroller answers the first tap with the keyboard up, as the page around it does:
      // an inner ScrollView spends that tap on putting the keyboard away by default. The subjects
      // rail holds at most three, which always fit, so its tile stays at its end.
      it('are added from tiles fixed at the start of their rails, beside pictures that answer the first tap with the keyboard up', async () => {
        const scrollersAround = (node: renderer.ReactTestInstance) => {
          const scrollers: renderer.ReactTestInstance[] = [];
          for (let current = node.parent; current; current = current.parent) {
            if (String(current.type) === 'scrollview') scrollers.push(current);
          }
          return scrollers;
        };
        // Every scroller around a control keeps the first tap with the keyboard up, or that tap
        // only puts the keyboard away.
        const answersFirstTap = (node: renderer.ReactTestInstance) => {
          const scrollers = scrollersAround(node);
          return scrollers.length > 0 && scrollers.every((scroller) => scroller.props.keyboardShouldPersistTaps === 'handled');
        };
        const scrollerOf = (node: renderer.ReactTestInstance) => scrollersAround(node).find((scroller) => scroller.props.horizontal === true) ?? null;
        const railIn = (tree: renderer.ReactTestRenderer, testID: string) => tree.root.find((node) => String(node.type) === 'view' && node.props.testID === testID);
        memory.set(ordinaryKey, savedDrafts({ image: { references: [stagedMedia('alpha'), stagedMedia('bravo')] } }));
        const image = await open(<MediaCreationScreen initialTool="image" />);
        expect(scrollerOf(labelled(image.root, 'Add reference images'))).toBeNull();
        expect(answersFirstTap(labelled(image.root, 'Add reference images'))).toBe(true);
        expect(answersFirstTap(labelled(image.root, 'Open details for Alpha'))).toBe(true);
        expect(labelsIn(railIn(image, 'image-reference-rail'))).toEqual(['Add reference images', 'Open details for Alpha', 'Open details for Bravo']);

        catalogState.catalog = parityCatalog([paritySeedanceVideo(), parityKlingO3()]);
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'seedance-2', catalogRevision: 'parity-rev', references: [stagedMedia('hero')] } }));
        const video = await open(<MediaCreationScreen initialTool="video" />);
        expect(scrollerOf(labelled(video.root, 'Add References'))).toBeNull();
        expect(answersFirstTap(labelled(video.root, 'Add References'))).toBe(true);
        expect(answersFirstTap(labelled(video.root, 'Open details for Hero'))).toBe(true);
        expect(labelsIn(railIn(video, 'video-reusable-reference-rail'))).toEqual(['Add References', 'Open details for Hero']);

        memory.set(ordinaryKey, savedDrafts({ video: { model: 'kling-o3', catalogRevision: 'parity-rev', subjects: [{
          id: 'subject-1', displayName: 'Subject 1', handle: '@subject_1',
          images: [stagedMedia('one-front', 'image', { handle: '@subject_1' }), stagedMedia('one-side', 'image', { handle: '@subject_1' })],
        }] } }));
        const subjects = await open(<MediaCreationScreen initialTool="video" />);
        const subjectScroller = scrollerOf(findPressableByLabelPrefix(subjects.root, 'Add Subject '))!;
        expect(answersFirstTap(findPressableByLabelPrefix(subjects.root, 'Add Subject '))).toBe(true);
        expect(labelsIn(subjectScroller)).toEqual(['Open details for Subject 1, @subject_1', 'Add Subject 1/3']);
      });

      // Three tiles ahead of the pictures left about half of the first reference in view on a
      // phone, so a model that takes pictures, clips and audio has one tile, which asks which;
      // a kind that is full is offered greyed out, and the counts the three tiles showed sit in
      // a line over the rail, as the image rail's "n / max" does. A model that takes one kind
      // opens its picker, and its tile keeps its own count.
      it('on a model that takes pictures, clips and audio, are added from one tile that asks which', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo(), parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          references: [stagedMedia('hero')],
          referenceVideos: [stagedMedia('one', 'video'), stagedMedia('two', 'video'), stagedMedia('three', 'video')],
        } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce([pickedImage('bottle.png')] as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('bottle.png'));
        const sheets = captureActionSheets();
        const counts = (tree: renderer.ReactTestRenderer) => collectText(tree.root.findByProps({ testID: 'video-reference-counts' })).join('');
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        expect(hasLabel(tree.root, 'Add Images 1/5')).toBe(false);
        expect(counts(tree)).toBe('Images 1/5 · Video 3/3 · Audio 0/3');

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        expect(sheets).toHaveLength(1);
        expect(pickMediaList).not.toHaveBeenCalled();
        expect(sheetRows(sheets[0])).toEqual([
          ['Image', '1 of 5', false],
          ['Video', '3 of 3', true],
          ['Audio', '0 of 3', false],
        ]);
        await renderer.act(async () => { await sheets[0].actions[0].onPress?.(); });
        await settle();
        expect(vi.mocked(pickMediaList).mock.calls[0][0]).toBe('image');
        expect(storedDrafts().video.references.map((media: { displayName: string }) => media.displayName)).toEqual(['Hero', 'bottle']);
        expect(counts(tree)).toBe('Images 2/5 · Video 3/3 · Audio 0/3');
        // "References" is one long word with nowhere to wrap: at a larger text size the tile widens
        // for it, up to the controls' cap, rather than breaking it mid-word as a fixed 80pt did.
        const tileStyle = labelled(tree.root, 'Add References').props.style;
        expect(tileStyle).toEqual(expect.objectContaining({ minWidth: 80 }));
        expect(tileStyle).not.toHaveProperty('width');
        const tileLabel = labelled(tree.root, 'Add References').find((node) => String(node.type) === 'text' && node.props.children === 'References');
        expect(tileLabel.props.maxFontSizeMultiplier).toBe(appTheme.typeScale.control);

        // Kling 3.0 takes clips alone: its tile is the clip's, opens the picker at once, and the
        // rail has no counts line, as the tile shows the count.
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'kling-3.0-video', catalogRevision: 'parity-rev' } }));
        vi.mocked(pickMedia).mockResolvedValueOnce({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 4000 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('move.mp4', { mimeType: 'video/mp4', kind: 'video', durationSeconds: 4 }));
        const clips = await open(<MediaCreationScreen initialTool="video" />);
        expect(clips.root.findAllByProps({ testID: 'video-reference-counts' })).toHaveLength(0);
        await renderer.act(async () => { await labelled(clips.root, 'Add Video 0/3').props.onPress(); });
        await settle();
        expect(sheets).toHaveLength(1);
        expect(pickMedia).toHaveBeenCalledWith('video');
      });

      it('with every kind full, dim the one tile, and the counts over the rail say why', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          references: ['a', 'b', 'c', 'd', 'e'].map((id) => stagedMedia(`still-${id}`)),
          referenceVideos: ['a', 'b', 'c'].map((id) => stagedMedia(`clip-${id}`, 'video')),
          referenceAudios: ['a', 'b', 'c'].map((id) => stagedMedia(`voice-${id}`, 'audio')),
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        expect(labelled(tree.root, 'Add References').props.disabled).toBe(true);
        expect(collectText(tree.root.findByProps({ testID: 'video-reference-counts' })).join('')).toBe('Images 5/5 · Video 3/3 · Audio 3/3');

        // Kling 3.0's own tile shows its count, and dims when it is full.
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          referenceVideos: ['a', 'b', 'c'].map((id) => stagedMedia(`clip-${id}`, 'video')),
        } }));
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        const clips = await open(<MediaCreationScreen initialTool="video" />);
        expect(labelled(clips.root, 'Add Video 3/3').props.disabled).toBe(true);
      });

      // The tile is outside the scroller, so the reference added can land past the rail's edge:
      // an image among the clips after it, which move over (only the one added is followed), and
      // a clip or a voice at the end.
      it('added from the sheet or the clip tile are brought into view, an image among the clips after it', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          references: [stagedMedia('hero')],
          referenceVideos: [stagedMedia('turn', 'video')],
        } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce([pickedImage('bottle.png')] as never);
        vi.mocked(pickAudioDocument).mockResolvedValueOnce({ uri: 'file:///voice.mp3', name: 'voice.mp3', mimeType: 'audio/mpeg', size: 1024 } as never);
        vi.mocked(uploadPickedMedia)
          .mockResolvedValueOnce(uploaded('bottle.png'))
          .mockResolvedValueOnce(uploaded('voice.mp3', { mimeType: 'audio/mpeg', kind: 'audio' }));
        const rail = railScroller('video-reference-scroller');
        const sheets = captureActionSheets();
        const tree = await open(<MediaCreationScreen initialTool="video" />, rail.options);
        rail.layOut(tree, 120);
        const end = (x: number) => x + 72 + rail.endInset(tree) - 120;

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        await renderer.act(async () => { await sheets[0].actions.find((action) => action.label === 'Image')!.onPress?.(); });
        await settle();
        expect(labelsIn(rail.find(tree))).toEqual(['Open details for Hero', 'Open details for bottle', 'Open details for Turn']);
        renderer.act(() => { labelled(tree.root, 'Open details for Turn').props.onLayout(layoutAt(162)); });
        expect(rail.scrollTo).not.toHaveBeenCalled();
        renderer.act(() => { labelled(tree.root, 'Open details for bottle').props.onLayout(layoutAt(81)); });
        expect(rail.scrollTo).toHaveBeenLastCalledWith({ x: end(81), animated: true });

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        await renderer.act(async () => { await sheets[1].actions.find((action) => action.label === 'Audio')!.onPress?.(); });
        await settle();
        const voice = rail.find(tree).findAll((node) => String(node.type) === 'view' && typeof node.props.onLayout === 'function').at(-1)!;
        renderer.act(() => { voice.props.onLayout(layoutAt(243)); });
        expect(rail.scrollTo).toHaveBeenLastCalledWith({ x: end(243), animated: true });
        expect(rail.scrollTo).toHaveBeenCalledTimes(2);
      });

      it('added from a clip model’s own tile are brought into view', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          referenceVideos: [stagedMedia('one', 'video'), stagedMedia('two', 'video')],
        } }));
        vi.mocked(pickMedia).mockResolvedValueOnce({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 4000 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('move.mp4', { mimeType: 'video/mp4', kind: 'video', durationSeconds: 4 }));
        const rail = railScroller('video-reference-scroller');
        const tree = await open(<MediaCreationScreen initialTool="video" />, rail.options);
        rail.layOut(tree, 120);

        await renderer.act(async () => { await labelled(tree.root, 'Add Video 2/3').props.onPress(); });
        await settle();
        const clip = rail.find(tree).findAll((node) => String(node.type) === 'pressable' && typeof node.props.onLayout === 'function').at(-1)!;
        renderer.act(() => { clip.props.onLayout(layoutAt(162)); });
        expect(rail.scrollTo).toHaveBeenCalledWith({ x: 162 + 72 + rail.endInset(tree) - 120, animated: true });
      });

      // The video rail's items also change when a model that takes no pictures holds them back and a
      // later change sends them again; neither is an add, so neither moves the rail.
      it('stays where it is when a model change sends the pictures it held back', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo(), parityKlingVideo()]);
        const names = ['Alpha', 'Bravo', 'Charlie', 'Delta'];
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          references: names.map((name) => stagedMedia(name.toLowerCase())),
          referenceVideos: [stagedMedia('turn', 'video')],
        } }));
        const rail = railScroller('video-reference-scroller');
        const tree = await open(<MediaCreationScreen initialTool="video" />, rail.options);
        rail.layOut(tree, 120);
        const pickModel = async (displayName: string) => {
          renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress(); });
          await renderer.act(async () => { findPressableByLabelPrefix(tree.root, `${displayName}.`).props.onPress(); });
          await settle();
        };
        expect(labelsIn(rail.find(tree))).toEqual([...names.map((name) => `Open details for ${name}`), 'Open details for Turn']);
        names.forEach((name, index) => renderer.act(() => { labelled(tree.root, `Open details for ${name}`).props.onLayout(layoutAt(index * 81)); }));

        await pickModel('Kling 3.0 Cinematic');
        expect(labelsIn(rail.find(tree))).toEqual(['Open details for Turn']);
        await pickModel('Seedance 2');
        expect(labelsIn(rail.find(tree))).toEqual([...names.map((name) => `Open details for ${name}`), 'Open details for Turn']);
        names.forEach((name, index) => renderer.act(() => { labelled(tree.root, `Open details for ${name}`).props.onLayout(layoutAt(index * 81)); }));
        expect(rail.scrollTo).not.toHaveBeenCalled();
      });

      it('added from a clip model’s own tile are brought into view without animation under Reduce Motion', async () => {
        motionState.reduced = true;
        try {
          catalogState.catalog = parityCatalog([parityKlingVideo()]);
          memory.set(ordinaryKey, savedDrafts({ video: {
            model: 'kling-3.0-video',
            catalogRevision: 'parity-rev',
            referenceVideos: [stagedMedia('one', 'video'), stagedMedia('two', 'video')],
          } }));
          vi.mocked(pickMedia).mockResolvedValueOnce({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 4000 } as never);
          vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('move.mp4', { mimeType: 'video/mp4', kind: 'video', durationSeconds: 4 }));
          const rail = railScroller('video-reference-scroller');
          const tree = await open(<MediaCreationScreen initialTool="video" />, rail.options);
          rail.layOut(tree, 120);

          await renderer.act(async () => { await labelled(tree.root, 'Add Video 2/3').props.onPress(); });
          await settle();
          const clip = rail.find(tree).findAll((node) => String(node.type) === 'pressable' && typeof node.props.onLayout === 'function').at(-1)!;
          renderer.act(() => { clip.props.onLayout(layoutAt(162)); });
          expect(rail.scrollTo).toHaveBeenCalledWith({ x: 162 + 72 + rail.endInset(tree) - 120, animated: false });
        } finally {
          motionState.reduced = false;
        }
      });

      // Both tools upload pictures: each tool's tile shows its own upload, not the other's.
      it('show a picture upload started on the video tool on its own tile, not on the image tool’s', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'seedance-2', catalogRevision: 'parity-rev', references: [stagedMedia('hero')] } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce([pickedImage('bottle.png')] as never);
        vi.mocked(uploadPickedMedia).mockImplementation(() => new Promise<UploadedMedia>(() => undefined));
        const sheets = captureActionSheets();
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        await renderer.act(async () => {
          void sheets[0].actions.find((action) => action.label === 'Image')!.onPress?.();
          await vi.advanceTimersByTimeAsync(0);
        });
        expect(hasLabel(tree.root, 'Uploading Images, 0%')).toBe(true);

        renderer.act(() => { labelled(tree.root, 'Image').props.onPress(); });
        await settle();
        expect(hasLabel(tree.root, 'Uploading reference images, 0%')).toBe(false);
        expect(hasLabel(tree.root, 'Add reference images')).toBe(true);
      });

      it('made into a subject take the next place no subject answers to, where one before it was removed', async () => {
        catalogState.catalog = parityCatalog([parityKlingO3()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-o3',
          catalogRevision: 'parity-rev',
          subjects: [{
            id: 'subject-2',
            displayName: 'Subject 2',
            handle: '@subject_2',
            images: [stagedMedia('two-front', 'image', { handle: '@subject_2' }), stagedMedia('two-side', 'image', { handle: '@subject_2' })],
          }],
        } }));
        vi.mocked(pickMediaList).mockResolvedValueOnce([pickedImage('1000333161.jpg'), pickedImage('1000333162.jpg')] as never);
        vi.mocked(uploadPickedMedia).mockImplementation(async (uri) => uploaded(uri.replace('file:///', '')));
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await renderer.act(async () => { await findPressableByLabelPrefix(tree.root, 'Add Subject 1/').props.onPress(); });
        await settle();
        expect(storedDrafts().video.subjects.map((subject: { displayName: string; handle: string }) => [subject.displayName, subject.handle])).toEqual([
          ['Subject 2', '@subject_2'],
          ['Subject 3', '@subject_3'],
        ]);
      });

      it('are drawn from the picker’s copy this session, saved and sent as their link, and drawn from the link after a restart', async () => {
        // A descriptor with input modes, as production publishes, so the run carries its references.
        catalogState.catalog = parityCatalog([parityImageModel('wide-image', 'Wide Image', 5)]);
        memory.set(ordinaryKey, savedDrafts({ image: { model: 'wide-image', catalogRevision: 'parity-rev' } }));
        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('hero.png')] as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('hero.png'));
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
        const first = await open(<MediaCreationScreen initialTool="image" />);
        await renderer.act(async () => { await labelled(first.root, 'Add reference images').props.onPress(); });
        await typePrompt(first, 'A bottle beside @hero');

        expect(thumbnailUrl(first, 'hero')).toBe('file:///hero.png');
        expect(memory.get(ordinaryKey)).toContain('https://cdn.example.com/hero.png');
        expect(memory.get(ordinaryKey)).not.toContain('file://');
        await pressGenerate(first);
        const request = JSON.stringify(authState.api.startGeneration.mock.calls[0][0]);
        expect(request).toContain('https://cdn.example.com/hero.png');
        expect(request).not.toContain('file://');
        renderer.act(() => { first.unmount(); });

        const second = await open(<MediaCreationScreen initialTool="image" />);
        expect(thumbnailUrl(second, 'hero')).toBe('https://cdn.example.com/hero.png');
      });
    });

    // DocumentPicker gives a track no length, so every track reached the draft with none, and the
    // draft's check, which holds a track under its slot's shortest only once its length is known
    // (Seedance 2's 2 seconds, release slot-min-durations-20261031), never held one: the start refused
    // it at Generate, while the web held it before. The phone reads a picked track's length now.
    describe('tracks', () => {
      /** Seedance 2 as the release publishes it: tracks of 2 seconds and up. */
      const seedanceWithTrackMinimum = () => {
        const model = paritySeedanceVideo();
        for (const slot of (model.inputModes ?? []).flatMap((mode) => mode.slots)) {
          if (slot.key === 'audioReferences') slot.minDurationSeconds = 2;
        }
        return model;
      };
      const openSeedance = async () => {
        catalogState.catalog = parityCatalog([seedanceWithTrackMinimum()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'seedance-2',
          catalogRevision: 'parity-rev',
          prompt: 'A dancer moves to the beat',
          references: [stagedMedia('hero')],
        } }));
        vi.mocked(pickAudioDocument).mockResolvedValue({ uri: 'file:///cache/beat.mp3', name: 'beat.mp3', mimeType: 'audio/mpeg', size: 1024 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('beat.mp3', { mimeType: 'audio/mpeg', kind: 'audio' }));
        const sheets = captureActionSheets();
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        const pickTrack = () => {
          renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
          return sheets.at(-1)!.actions.find((action) => action.label === 'Audio')!.onPress?.();
        };
        return { tree, pickTrack };
      };
      const storedTracks = () => storedDrafts().video.referenceAudios as Array<{ storagePath: string; displayName: string; durationSeconds: number | null }>;
      const railText = (tree: renderer.ReactTestRenderer) => collectText(tree.root.findByProps({ testID: 'video-reference-scroller' }));
      const counts = (tree: renderer.ReactTestRenderer) => collectText(tree.root.findByProps({ testID: 'video-reference-counts' })).join('');
      const shortTrack = 'Seedance 2 reference audio must be at least 2 seconds long. beat runs 1.5 seconds.';

      it('are read for their length on the phone, and one under its slot’s shortest holds the run in the start’s words', async () => {
        vi.mocked(readMediaFileLength).mockResolvedValue(1.5);
        const { tree, pickTrack } = await openSeedance();
        await renderer.act(async () => { await pickTrack(); });
        await settle();

        expect(readMediaFileLength).toHaveBeenCalledWith('file:///cache/beat.mp3');
        expect(storedTracks()).toEqual([expect.objectContaining({ storagePath: 'uploads/user-123/beat.mp3', durationSeconds: 1.5 })]);
        expect(blocker(tree)).toBe(shortTrack);
        expect(findPressableByLabelPrefix(tree.root, 'Generate').props.disabled).toBe(true);
      });

      // Every track was "Reference Audio" on a tile that said only "Audio", so with three tracks the line that
      // holds the run could not say which one is short.
      it('are named after their file, or by their place where the file’s name says nothing, and their tiles show it', async () => {
        vi.mocked(readMediaFileLength).mockResolvedValueOnce(4).mockResolvedValueOnce(1.5).mockResolvedValueOnce(5);
        const { tree, pickTrack } = await openSeedance();
        await renderer.act(async () => { await pickTrack(); });
        await settle();
        for (const nameless of ['1000333161.mp3', '20261021_103000.mp3']) {
          vi.mocked(pickAudioDocument).mockResolvedValue({ uri: `file:///cache/${nameless}`, name: nameless, mimeType: 'audio/mpeg', size: 1024 } as never);
          vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded(nameless, { mimeType: 'audio/mpeg', kind: 'audio' }));
          await renderer.act(async () => { await pickTrack(); });
          await settle();
        }

        expect(storedTracks().map((track) => track.displayName)).toEqual(['beat', 'Track 2', 'Track 3']);
        expect(railText(tree)).toEqual(expect.arrayContaining(['beat', 'Track 2', 'Track 3']));
        expect(blocker(tree)).toBe('Seedance 2 reference audio must be at least 2 seconds long. Track 2 runs 1.5 seconds.');
      });

      it('go with a length the slot takes, and one the phone cannot read is left to the start', async () => {
        vi.mocked(readMediaFileLength).mockResolvedValueOnce(4.2).mockResolvedValueOnce(null);
        const { tree, pickTrack } = await openSeedance();
        await renderer.act(async () => { await pickTrack(); });
        await settle();
        await renderer.act(async () => { await pickTrack(); });
        await settle();

        expect(storedTracks().map((track) => track.durationSeconds)).toEqual([4.2, null]);
        expect(text(tree)).not.toContain('reference audio must be at least');
        expect(findPressableByLabelPrefix(tree.root, 'Generate ·').props.disabled).toBe(false);
      });

      it('upload while their length is read, so the read adds no wait before the bytes start, and join the draft with it', async () => {
        let answer!: (seconds: number | null) => void;
        vi.mocked(readMediaFileLength).mockReturnValue(new Promise((resolve) => { answer = resolve; }));
        const { tree, pickTrack } = await openSeedance();
        await renderer.act(async () => {
          void pickTrack();
          await vi.advanceTimersByTimeAsync(0);
        });

        expect(uploadPickedMedia).toHaveBeenCalledTimes(1);
        // Past the autosave's delay, the track is still not in the draft: it waits for its length.
        await settle();
        expect(counts(tree)).toContain('Audio 0/3');
        expect(storedTracks()).toEqual([]);
        await renderer.act(async () => { answer(1.5); });
        await settle();
        expect(counts(tree)).toContain('Audio 1/3');
        expect(storedTracks()).toEqual([expect.objectContaining({ durationSeconds: 1.5 })]);
      });

      it('keep a length the upload already carries where the phone reads none', async () => {
        vi.mocked(readMediaFileLength).mockResolvedValue(null);
        const { pickTrack } = await openSeedance();
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('beat.mp3', { mimeType: 'audio/mpeg', kind: 'audio', durationSeconds: 3 }));
        await renderer.act(async () => { await pickTrack(); });
        await settle();

        expect(storedTracks().map((track) => track.durationSeconds)).toEqual([3]);
      });

      // Pictures had an @handle on every model, clips on Kling 3.0 alone and tracks on none, though the
      // models read all three by name. The catalog says which slots name theirs (reference-handles-20261228).
      describe('on a model that takes clips and tracks by name', () => {
        const seedanceNamed = () => {
          const model = paritySeedanceVideo();
          for (const slot of (model.inputModes ?? []).flatMap((mode) => mode.slots)) {
            if (slot.kind === 'video' || slot.kind === 'audio') slot.supportsNaming = true;
          }
          return model;
        };
        const prompt = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' });
        const openNamed = async (video: Record<string, unknown> = {}) => {
          const opened = await openSeedance();
          renderer.act(() => { opened.tree.unmount(); });
          catalogState.catalog = parityCatalog([seedanceNamed()]);
          memory.set(ordinaryKey, savedDrafts({ video: {
            model: 'seedance-2',
            catalogRevision: 'parity-rev',
            prompt: 'A dancer moves to the beat',
            references: [stagedMedia('hero')],
            ...video,
          } }));
          return open(<MediaCreationScreen initialTool="video" />);
        };

        it('are given an @handle as they are added, offered after "@" and sent under it', async () => {
          vi.mocked(readMediaFileLength).mockResolvedValue(4);
          authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
          const tree = await openNamed({ referenceVideos: [stagedMedia('turn', 'video', { displayName: 'Reference Video', handle: undefined })] });
          const sheets = captureActionSheets();
          renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
          await renderer.act(async () => { await sheets.at(-1)!.actions.find((action) => action.label === 'Audio')!.onPress?.(); });
          await settle();
          expect(storedDrafts().video.referenceAudios).toEqual([expect.objectContaining({ displayName: 'beat', handle: '@beat' })]);

          renderer.act(() => prompt(tree).props.onFocus());
          renderer.act(() => prompt(tree).props.onChangeText('@'));
          renderer.act(() => prompt(tree).props.onSelectionChange({ nativeEvent: { selection: { start: 1, end: 1 } } }));
          const menu = tree.root.findByProps({ testID: 'reference-mention-suggestions' });
          expect(labelsIn(menu)).toEqual([
            'Insert @hero, Hero', 'Insert @reference_video, Reference Video', 'Insert @beat, beat',
          ]);
          // The word under a track's icon has no room beside a suggestion.
          expect(collectText(menu)).not.toContain('Audio');
          renderer.act(() => labelled(tree.root, 'Insert @beat, beat').props.onPress());
          await typePrompt(tree, '@hero follows @reference_video to @beat');

          await pressGenerate(tree);
          const request = authState.api.startGeneration.mock.calls[0][0] as { prompt: string; inputs: Array<{ slot: string; handle: string }> };
          expect(request.prompt).toBe('@hero follows @reference_video to @beat');
          expect(request.inputs.map((input) => [input.slot, input.handle])).toEqual([
            ['imageReferences', '@hero'], ['videoReferences', '@reference_video'], ['audioReferences', '@beat'],
          ]);
        });

        // One prompt names pictures, clips and tracks from one set, and what the creator added while the
        // remix was read is named by their own words, so an original's picture may not take its handle.
        it('keep the @handle the creator’s words name beside a remix whose picture has it too', async () => {
          vi.mocked(readMediaFileLength).mockResolvedValue(4);
          authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
          let answer: (bundle: unknown) => void = () => undefined;
          authState.api.getRemixSourceBundle.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
          // Only for its catalog and its picked track: the remix opens on a draft of its own.
          const ordinary = await openNamed();
          renderer.act(() => { ordinary.unmount(); });
          memory.clear();
          const sheets = captureActionSheets();
          const tree = await open(<MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-beat', postId: 'post-beat' }} />);
          renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
          await renderer.act(async () => { await sheets.at(-1)!.actions.find((action) => action.label === 'Audio')!.onPress?.(); });
          await typePrompt(tree, 'A dancer cuts to @beat');

          await renderer.act(async () => {
            answer({
              generation: { id: 'gen-beat', title: 'Beat', prompt: '@beat walks the pier', category: 'video', model: 'seedance-2' },
              result: null,
              inputs: { video: {
                referenceMode: 'elements', startFrame: null, endFrame: null, referenceVideos: [], referenceAudios: [],
                elements: [{ id: 'theirs', displayName: 'Beat', handle: '@beat', url: 'https://cdn.example.com/theirs.png', storagePath: 'generation_inputs/owner/gen-beat/theirs.png', sourceGenerationId: null }],
              } },
              workflowSettings: { model: 'seedance-2', referenceMode: 'elements', duration: 4 },
              restoreIssues: [],
            });
          });
          await settle();

          await pressGenerate(tree);
          const request = authState.api.startGeneration.mock.calls[0][0] as { prompt: string; inputs: Array<{ slot: string; handle: string }> };
          expect(request.prompt).toBe('A dancer cuts to @beat');
          expect(request.inputs.map((input) => [input.slot, input.handle])).toEqual([['imageReferences', '@beat_2'], ['audioReferences', '@beat']]);
        });

        it('are renamed and inserted from a track’s details, as a picture is, and leave the prompt with it', async () => {
          const tree = await openNamed({
            prompt: 'Cut on @voice, then @hero waves',
            referenceAudios: [stagedMedia('voice', 'audio')],
          });
          renderer.act(() => { labelled(tree.root, 'Open details for Voice').props.onPress(); });
          expect(text(tree)).toContain('Reference details');
          expect(text(tree)).toContain('Insert @voice');
          const nameField = () => tree.root.find((node) => (
            String(node.type) === 'textinput' && String(node.props.accessibilityLabel).startsWith('Reference name for')
          ));
          // Backspaced away first, as a name is replaced on a phone: the mention stays, and follows the new name.
          renderer.act(() => { nameField().props.onChangeText(''); });
          await settle();
          expect(storedDrafts().video).toMatchObject({
            prompt: 'Cut on @voice, then @hero waves',
            referenceAudios: [expect.objectContaining({ displayName: '', handle: '@voice' })],
          });
          for (const name of ['H', 'Hero']) renderer.act(() => { nameField().props.onChangeText(name); });
          await settle();

          // Past the picture that answers to @hero, and nothing in the words means the picture's by it.
          expect(storedDrafts().video).toMatchObject({
            prompt: 'Cut on @hero_2, then @hero waves',
            referenceAudios: [expect.objectContaining({ displayName: 'Hero', handle: '@hero_2' })],
          });
          expect(text(tree)).toContain('Insert @hero_2');
          renderer.act(() => { findPressableByText(tree.root, 'Insert @hero_2').props.onPress(); });
          await settle();
          expect(storedDrafts().video.prompt).toContain('@hero_2');

          const railRemove = () => tree.root.findByProps({ testID: 'video-reference-scroller' })
            .find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Remove Hero');
          renderer.act(() => { railRemove().props.onPress(); });
          await settle();
          expect(storedDrafts().video.referenceAudios).toEqual([]);
          expect(storedDrafts().video.prompt).not.toContain('@hero_2');
          expect(storedDrafts().video.prompt).toContain('@hero waves');
          expect(text(tree)).toContain('Hero and @hero_2 were removed from this draft.');
        });
      });

      it('have no @handle, and offer none, where the catalog does not say the model takes one', async () => {
        vi.mocked(readMediaFileLength).mockResolvedValue(4);
        const { tree, pickTrack } = await openSeedance();
        await renderer.act(async () => { await pickTrack(); });
        await settle();

        expect(storedDrafts().video.referenceAudios[0]).not.toHaveProperty('handle');
        renderer.act(() => { labelled(tree.root, 'Open details for beat').props.onPress(); });
        expect(text(tree)).toContain('Reference details');
        expect(text(tree)).not.toContain('Insert @');
      });
    });

    describe('clips', () => {
      /** An upload that runs until it is cancelled, as a large clip on mobile data does. */
      const uploadUntilCancelled = () => {
        const seen: { signal?: AbortSignal } = {};
        vi.mocked(uploadPickedMedia).mockImplementation((_uri, options) => new Promise<UploadedMedia>((_resolve, reject) => {
          seen.signal = options?.signal;
          options?.signal?.addEventListener('abort', () => reject(new UploadCancelledError()));
        }));
        return seen;
      };

      it('can be cancelled from the video rail, which adds nothing', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 80 * 1024 * 1024, duration: 4000 } as never);
        const upload = uploadUntilCancelled();
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await pressAndLook(labelled(tree.root, 'Add Video 0/3'));
        expect(labelled(tree.root, 'Uploading Video 0/3, 0%')).toBeTruthy();
        await pressAndLook(labelled(tree.root, 'Cancel upload'));
        await settle();

        expect(upload.signal?.aborted).toBe(true);
        expect(blocker(tree)).toBe('Upload cancelled.');
        expect(hasLabel(tree.root, 'Cancel upload')).toBe(false);
        expect(hasLabel(tree.root, 'Open details for Reference Video')).toBe(false);
        expect(labelled(tree.root, 'Add Video 0/3').props.disabled).toBe(false);
      });

      // On a model that takes several kinds the clip is started from the References sheet: the
      // one tile shows that upload's progress, naming its kind, and the cancel sits under the rail.
      it('can be cancelled when started from the References sheet', async () => {
        catalogState.catalog = parityCatalog([paritySeedanceVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: { model: 'seedance-2', catalogRevision: 'parity-rev', references: [stagedMedia('hero')] } }));
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 80 * 1024 * 1024, duration: 4000 } as never);
        const upload = uploadUntilCancelled();
        const sheets = captureActionSheets();
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        renderer.act(() => { labelled(tree.root, 'Add References').props.onPress(); });
        await renderer.act(async () => {
          void sheets[0].actions.find((action) => action.label === 'Video')!.onPress?.();
          await vi.advanceTimersByTimeAsync(0);
        });
        const tile = labelled(tree.root, 'Uploading Video, 0%');
        expect(tile.props.disabled).toBe(true);
        // The label stays laid out, unseen, under the percentage, so a tile a larger text size
        // widened keeps its width and the rail beside it does not shift.
        expect(collectText(tile)).toEqual(['References', '0%']);
        const hidden = tile.find((node) => String(node.type) === 'text' && node.props.children === 'References');
        expect(hidden.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ opacity: 0 })]));
        await pressAndLook(labelled(tree.root, 'Cancel upload'));
        await settle();

        expect(upload.signal?.aborted).toBe(true);
        expect(blocker(tree)).toBe('Upload cancelled.');
        expect(hasLabel(tree.root, 'Cancel upload')).toBe(false);
        expect(labelled(tree.root, 'Add References').props.disabled).toBe(false);
      });

      it('can be cancelled from the motion slot', async () => {
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///dance.mp4', fileName: 'dance.mp4', mimeType: 'video/mp4', fileSize: 90 * 1024 * 1024, duration: 12_000 } as never);
        const upload = uploadUntilCancelled();
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        await pressAndLook(labelled(tree.root, 'Add motion video'));
        expect(labelled(tree.root, 'Uploading motion video, 0%')).toBeTruthy();
        await pressAndLook(labelled(tree.root, 'Cancel upload'));
        await settle();

        expect(upload.signal?.aborted).toBe(true);
        expect(blocker(tree)).toBe('Upload cancelled.');
        expect(labelled(tree.root, 'Add motion video')).toBeTruthy();
      });

      it.each([
        ['longer than its slot takes', { duration: 31_000, fileSize: 20 * 1024 * 1024 }, 'Reference video exceeds 30s. Please choose a shorter clip.'],
        ['over 100 MB', { duration: 12_000, fileSize: 101 * 1024 * 1024 }, '"dance.mp4" is over 100 MB. Please upload a smaller video.'],
      ])('for motion are refused at the pick when %s, before a byte is sent, in the web creator’s words', async (_case, asset, refusal) => {
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///dance.mp4', fileName: 'dance.mp4', mimeType: 'video/mp4', ...asset } as never);
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        await renderer.act(async () => { await labelled(tree.root, 'Add motion video').props.onPress(); });
        await settle();
        expect(uploadPickedMedia).not.toHaveBeenCalled();
        expect(blocker(tree)).toBe(refusal);
      });

      // The picker's media id stood in quotes for the clip's name: '"1000333163.mp4" is over 100 MB'.
      it('for motion over 100 MB are called this video where the file name says nothing', async () => {
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///1000333163.mp4', fileName: '1000333163.mp4', mimeType: 'video/mp4', duration: 12_000, fileSize: 101 * 1024 * 1024 } as never);
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        await renderer.act(async () => { await labelled(tree.root, 'Add motion video').props.onPress(); });
        await settle();
        expect(uploadPickedMedia).not.toHaveBeenCalled();
        expect(blocker(tree)).toBe('This video is over 100 MB. Please upload a smaller video.');
      });

      it('for motion are held to the length the model’s slot publishes', async () => {
        const model = parityMotionModel();
        model.inputModes![0].slots[1] = { ...model.inputModes![0].slots[1], maxDurationSeconds: 20 };
        catalogState.catalog = parityCatalog([model]);
        vi.mocked(pickMedia).mockResolvedValue({ uri: 'file:///dance.mp4', fileName: 'dance.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 25_000 } as never);
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        // The slot is named by the descriptor.
        await renderer.act(async () => { await labelled(tree.root, 'Add reference video').props.onPress(); });
        await settle();
        expect(uploadPickedMedia).not.toHaveBeenCalled();
        expect(blocker(tree)).toBe('Reference video exceeds 20s. Please choose a shorter clip.');
      });

      it('for motion are replaced in place from the details sheet, keeping the clip’s name', async () => {
        memory.set(ordinaryKey, savedDrafts({ motion: {
          characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }),
          referenceVideo: stagedMedia('moves', 'video', { displayName: 'Moves', durationSeconds: 6 }),
          duration: 6,
        } }));
        vi.mocked(pickMedia).mockResolvedValueOnce({ uri: 'file:///twirl.mp4', fileName: 'twirl.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 9000 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValueOnce(uploaded('twirl.mp4', { mimeType: 'video/mp4', kind: 'video', durationSeconds: 9 }));
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        renderer.act(() => { labelled(tree.root, 'Open details for Moves').props.onPress(); });
        await renderer.act(async () => { await labelled(tree.root, 'Replace Moves').props.onPress(); });
        await settle();
        expect(storedDrafts().motion.referenceVideo).toMatchObject({ displayName: 'Moves', url: 'https://cdn.example.com/twirl.mp4', storagePath: 'uploads/user-123/twirl.mp4', durationSeconds: 9 });
        expect(storedDrafts().motion.duration).toBe(9);
      });
    });

    // The motion models production publishes to the app (contracts/production-motion-descriptors-v1.json,
    // at release kling-3-motion-inputs-20261101): Kling 2.6 and Kling 3.0 both in the motion-inputs slots
    // (characterImage, referenceVideo, which takes clips of 3 seconds and up). Until that release, and
    // again on a rollback of it (the contract's `rollback`), Kling 3.0 had one default mode of plain
    // reference slots (imageReferences, videoReferences, min 0, max 1). The composer looked its two slots
    // up by the motion-inputs names, so on that Kling 3.0 it drew neither, and refused a clip picked from
    // Inputs.
    describe('motion on the models production publishes', () => {
      const motionCatalogOf = (shape: 'production' | 'rollback'): GenerationModelCatalog => ({
        schemaVersion: 3,
        revision: shape === 'production' ? productionMotion.revision : productionMotion.rollback.revision,
        defaults: { image: null, video: null, motion: 'kling-2.6' },
        models: productionMotion.models.map((model) => parseModelCatalogDetail(shape === 'rollback'
          ? productionMotion.rollback.models.find((entry) => entry.id === model.id) ?? model
          : model)),
      });
      const productionMotionCatalog = () => motionCatalogOf('production');
      const onMotionModel = (
        model: 'kling-2.6' | 'kling-3.0',
        motion: Record<string, unknown> = {},
        shape: 'production' | 'rollback' = 'production',
      ) => {
        const catalog = motionCatalogOf(shape);
        catalogState.catalog = catalog;
        memory.set(ordinaryKey, savedDrafts({ motion: { model, catalogRevision: catalog.revision, ...motion } }));
      };
      const slotText = (tree: renderer.ReactTestRenderer, testID: string) => collectText(tree.root.findByProps({ testID }));
      const pickedClip = { uri: 'file:///moves.mp4', fileName: 'moves.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 6000 };
      const uploadedClip = () => uploaded('moves.mp4', { mimeType: 'video/mp4', kind: 'video', durationSeconds: 6 });
      const sentInputs = () => (authState.api.startGeneration.mock.calls[0][0] as { inputs: Array<Record<string, unknown>> }).inputs;

      beforeEach(() => {
        authState.api.startGeneration.mockReturnValue(new Promise(() => undefined));
      });

      // That both inputs are required is said by the panel's title and by the bar: a slot carries no
      // badge, and an empty slot no line of its own (owner's call on A2, 2026-10-21; #510 drew both).
      it('draw Kling 3.0’s picture and clip slots as the motion-inputs pair, as Kling 2.6’s', async () => {
        // Words of the creator's own make Kling 3.0 their model: an empty draft follows the default, Kling 2.6.
        onMotionModel('kling-3.0', { prompt: 'Dance like the clip' });
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        expect(findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel).toContain('Kling 3.0');
        expect(slotText(tree, 'motion-character-slot')).toEqual(['Character image', 'Who should move?']);
        expect(slotText(tree, 'motion-video-slot')).toEqual(['Reference video', 'How should they move?']);
        expect(text(tree)).toContain('Required inputs');
        expect(blocker(tree)).toBe('Add a character image and a motion clip.');
      });

      it('draw Kling 3.0’s picture and clip slots named as a rollback’s descriptor names them, under one "Required inputs"', async () => {
        onMotionModel('kling-3.0', { prompt: 'Dance like the clip' }, 'rollback');
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        expect(findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel).toContain('Kling 3.0');
        expect(slotText(tree, 'motion-character-slot')).toEqual(['Reference images', 'Who should move?']);
        expect(slotText(tree, 'motion-video-slot')).toEqual(['Reference videos', 'How should they move?']);
        expect(text(tree)).toContain('Required inputs');
        expect(text(tree)).not.toContain('Reference images are required.');
        expect(text(tree)).not.toContain('Reference videos are required.');
        // The panel holds its heading and its slots, and no empty block of lines under them.
        expect(tree.root.find((node) => String(node.type) === 'view' && node.props.testID === 'motion-required-inputs').children).toHaveLength(2);
        // The bar's hint names the slots as drawn, not the motion-inputs pair.
        expect(blocker(tree)).toBe('Add reference images and reference videos.');
      });

      it('name Kling 2.6’s slots as the motion-inputs pair, and the bar asks for the character image and the clip', async () => {
        onMotionModel('kling-2.6');
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        expect(slotText(tree, 'motion-character-slot')).toEqual(['Character image', 'Who should move?']);
        expect(slotText(tree, 'motion-video-slot')).toEqual(['Reference video', 'How should they move?']);
        expect(text(tree)).not.toContain('Character image is required.');
        expect(text(tree)).not.toContain('Reference video is required.');
        expect(blocker(tree)).toBe('Add a character image and a motion clip.');
      });

      // An empty slot has no line of its own, so the bar names what is still missing, not both
      // inputs again (A2, 2026-10-21).
      it.each([
        ['kling-2.6', 'the clip', { characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }) }, 'Add a motion clip.', 'production'],
        ['kling-2.6', 'the picture', { referenceVideo: stagedMedia('moves', 'video', { displayName: 'Moves', durationSeconds: 6 }), duration: 6 }, 'Add a character image.', 'production'],
        ['kling-3.0', 'the clip', { characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }) }, 'Add a motion clip.', 'production'],
        ['kling-3.0', 'the clip, on a rollback', { characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }) }, 'Add reference videos.', 'rollback'],
      ] as const)('ask on %s for %s alone when only it is missing', async (model, _missing, motion, hint, shape) => {
        onMotionModel(model, motion, shape);
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        // The draft keeps its model: on production Kling 3.0's slots and words are Kling 2.6's.
        expect(findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel)
          .toContain(model === 'kling-3.0' ? 'Kling 3.0' : 'Kling 2.6');
        expect(blocker(tree)).toBe(hint);
        // And the empty slot has no line of its own under it.
        expect(slotText(tree, 'motion-required-inputs').filter((line) => /required|requires/i.test(line))).toEqual(['Required inputs']);
      });

      it.each([
        ['production', 'Add reference video', ['characterImage', 'referenceVideo']],
        ['rollback', 'Add reference videos', ['imageReferences', 'videoReferences']],
      ] as const)('take a clip on Kling 3.0 (%s) beside its picture, and send the picture and the clip in its slots', async (shape, addLabel, [imageSlot, videoSlot]) => {
        onMotionModel('kling-3.0', { characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }) }, shape);
        vi.mocked(pickMedia).mockResolvedValue(pickedClip as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploadedClip());
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        await renderer.act(async () => { await labelled(tree.root, addLabel).props.onPress(); });
        await settle();
        expect(text(tree)).not.toContain('This model does not support reference videos.');
        expect(pickMedia).toHaveBeenCalledWith('video');
        expect(storedDrafts().motion.referenceVideo).toMatchObject({ url: 'https://cdn.example.com/moves.mp4', durationSeconds: 6 });
        expect(labelled(tree.root, 'Open details for Reference Motion')).toBeTruthy();

        await pressGenerate(tree);
        expect(authState.api.startGeneration.mock.calls[0][0]).toMatchObject({ modelId: 'kling-3.0' });
        expect(sentInputs()).toEqual([
          expect.objectContaining({ slot: imageSlot, kind: 'image', url: 'https://cdn.example.com/dancer.png' }),
          expect.objectContaining({ slot: videoSlot, kind: 'video', url: 'https://cdn.example.com/moves.mp4', durationSeconds: 6 }),
        ]);
      });

      it('draw and send Kling 2.6 as before: its own slot names, the picture and the clip in its motion-inputs slots', async () => {
        onMotionModel('kling-2.6', {
          characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }),
          referenceVideo: stagedMedia('moves', 'video', { displayName: 'Moves', durationSeconds: 6 }),
          duration: 6,
        });
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        expect(findPressableByLabelPrefix(tree.root, 'Selected model').props.accessibilityLabel).toContain('Kling 2.6');
        expect(slotText(tree, 'motion-character-slot')).toEqual(['Character image', 'Dancer']);
        expect(slotText(tree, 'motion-video-slot')).toEqual(['Reference video', 'Moves']);
        await pressGenerate(tree);
        expect(sentInputs()).toEqual([
          expect.objectContaining({ slot: 'characterImage', kind: 'image', url: 'https://cdn.example.com/dancer.png' }),
          expect.objectContaining({ slot: 'referenceVideo', kind: 'video', url: 'https://cdn.example.com/moves.mp4', durationSeconds: 6 }),
        ]);
      });

      it('put each input in one slot of its kind, the one a run must fill first, and never in one that takes nothing', async () => {
        const model = parseModelCatalogDetail(productionMotion.models.find((entry) => entry.id === 'kling-3.0'));
        model.inputModes = [{
          key: 'default',
          label: 'Default',
          default: true,
          slots: [
            { key: 'styleImages', kind: 'image', role: 'reference', label: 'Style images', min: 0, max: 2 },
            { key: 'castImage', kind: 'image', role: 'reference', label: 'Cast image', min: 1, max: 1 },
            { key: 'retiredClips', kind: 'video', role: 'reference', label: 'Retired clips', min: 0, max: 0 },
            { key: 'danceClip', kind: 'video', role: 'reference', label: 'Dance clip', min: 0, max: 1 },
          ],
        }];
        catalogState.catalog = { ...productionMotionCatalog(), models: [model] };
        memory.set(ordinaryKey, savedDrafts({ motion: {
          model: 'kling-3.0',
          catalogRevision: productionMotion.revision,
          characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }),
          referenceVideo: stagedMedia('moves', 'video', { displayName: 'Moves', durationSeconds: 6 }),
          duration: 6,
        } }));
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        // A clip held for every slot of its kind was held for the closed one too, past its max of 0.
        expect(text(tree)).not.toContain('Retired clips supports up to 0 inputs.');
        await pressGenerate(tree);
        expect(sentInputs()).toEqual([
          expect.objectContaining({ slot: 'castImage', url: 'https://cdn.example.com/dancer.png' }),
          expect.objectContaining({ slot: 'danceClip', url: 'https://cdn.example.com/moves.mp4' }),
        ]);
        expect(slotText(tree, 'motion-character-slot')).toEqual(['Cast image', 'Dancer']);
        expect(slotText(tree, 'motion-video-slot')).toEqual(['Dance clip', 'Moves']);
      });

      it('draw a line once, under the slot it names, where one slot’s label begins the other’s', async () => {
        const model = parseModelCatalogDetail(productionMotion.models.find((entry) => entry.id === 'kling-3.0'));
        model.inputModes = [{
          key: 'default',
          label: 'Default',
          default: true,
          slots: [
            { key: 'imageReferences', kind: 'image', role: 'reference', label: 'Reference', min: 0, max: 1 },
            { key: 'videoReferences', kind: 'video', role: 'reference', label: 'Reference video', min: 0, max: 1, maxDurationSeconds: 10 },
          ],
        }];
        catalogState.catalog = { ...productionMotionCatalog(), models: [model] };
        memory.set(ordinaryKey, savedDrafts({ motion: {
          model: 'kling-3.0',
          catalogRevision: productionMotion.revision,
          characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }),
          referenceVideo: stagedMedia('moves', 'video', { displayName: 'Moves', durationSeconds: 12 }),
          duration: 12,
        } }));
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        // Only the clip is wrong: its line is drawn once, and the picture's slot has none.
        expect(slotText(tree, 'motion-required-inputs').filter((line) => line.endsWith(' seconds or shorter.')))
          .toEqual(['Reference video inputs must be 10 seconds or shorter.']);
      });

      it('name each slot as the mode the run opens does, where a closed mode gives its key another label', async () => {
        // Kling 3.0 as a rollback serves it, whose labels differ from the motion-inputs pair's.
        const model = parseModelCatalogDetail(productionMotion.rollback.models.find((entry) => entry.id === 'kling-3.0'));
        const openMode = model.inputModes![0];
        model.inputModes = [
          {
            key: 'closed',
            label: 'Closed',
            default: false,
            conditions: [{ source: 'setting', key: 'variant', operator: 'equals', value: 'never' }],
            slots: openMode.slots.map((slot) => ({ ...slot, label: `Closed ${slot.label.toLowerCase()}` })),
          },
          openMode,
        ];
        catalogState.catalog = { ...motionCatalogOf('rollback'), models: [model] };
        memory.set(ordinaryKey, savedDrafts({ motion: { model: 'kling-3.0', catalogRevision: productionMotion.rollback.revision } }));
        const tree = await open(<MediaCreationScreen initialTool="motion" />);

        expect(slotText(tree, 'motion-character-slot')).toEqual(['Reference images', 'Who should move?']);
        expect(slotText(tree, 'motion-video-slot')).toEqual(['Reference videos', 'How should they move?']);
        expect(text(tree)).not.toContain('Closed reference');
        expect(blocker(tree)).toBe('Add reference images and reference videos.');
      });

      // The panel and the parameter sheet showed the clip's length rounded up to whole seconds, the
      // length a run is priced on: with Kling 2.6's 3 s minimum published, a 2.16 s clip read "3s"
      // beside "… runs 2.1 seconds". They read the clip's own length now, as the web's motion page
      // does, and the chip keeps the run's whole seconds.
      describe('the clip’s length', () => {
        const withClip = (durationSeconds: number, duration: number) => onMotionModel('kling-2.6', {
          characterImage: stagedMedia('dancer', 'image', { displayName: 'Dancer' }),
          referenceVideo: stagedMedia('moves', 'video', { displayName: 'Moves', durationSeconds }),
          duration,
        });
        const sourceDuration = (tree: renderer.ReactTestRenderer) => {
          renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });
          const sheet = tree.root.findByProps({ testID: 'creator-parameter-sheet' });
          return collectText(sheet.findAllByProps({ testID: 'read-only-parameter-value' })[0]).join(' · ');
        };

        it('reads a Kling 2.6 clip under its 3s minimum to the tenth, says so, and names it as the start does', async () => {
          withClip(2.16, 3);
          const tree = await open(<MediaCreationScreen initialTool="motion" />);

          expect(slotText(tree, 'motion-required-inputs')).toContain('Detected motion length · 2.1s, under the 3s minimum');
          expect(text(tree)).not.toContain('Detected motion length · 3s');
          expect(blocker(tree)).toBe('Kling 2.6 reference video must be at least 3 seconds long. The reference video runs 2.1 seconds.');
          expect(sourceDuration(tree)).toBe('2.1s from motion video · Fixed for this model');
        });

        it('reads a longer clip to the tenth, while the chip keeps the run’s whole seconds', async () => {
          withClip(4.34, 5);
          const tree = await open(<MediaCreationScreen initialTool="motion" />);

          expect(slotText(tree, 'motion-required-inputs')).toContain('Detected motion length · 4.3s');
          expect(text(tree)).not.toContain('under the 3s minimum');
          expect(findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.accessibilityLabel).toContain('720P · 5s');
          expect(sourceDuration(tree)).toBe('4.3s from motion video · Fixed for this model');
        });
      });
    });

    describe('the result', () => {
      it('pages through every output of a run, and Post to feed posts the run, whose first output is its primary', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pred-many'));
        authState.api.getImageGeneration.mockResolvedValue({
          status: 'succeeded',
          output: 'https://cdn.example.com/one.png',
          outputs: ['https://cdn.example.com/one.png', 'https://cdn.example.com/two.png', 'https://cdn.example.com/three.png'],
        });
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'Three takes on a bottle');
        await pressGenerate(tree);

        const workspace = () => tree.root.findByProps({ testID: 'generation-workspace' });
        const shown = () => workspace().find((node) => String(node.type) === 'media-preview').props.url;
        expect(shown()).toBe('https://cdn.example.com/one.png');
        expect(collectText(workspace())).toContain('1 of 3');
        expect(labelled(workspace(), 'Previous output').props.disabled).toBe(true);

        renderer.act(() => { labelled(workspace(), 'Next output').props.onPress(); });
        expect(shown()).toBe('https://cdn.example.com/two.png');
        renderer.act(() => { labelled(workspace(), 'Next output').props.onPress(); });
        expect(shown()).toBe('https://cdn.example.com/three.png');
        expect(collectText(workspace())).toContain('3 of 3');
        expect(labelled(workspace(), 'Next output').props.disabled).toBe(true);

        renderer.act(() => { labelled(workspace(), 'Post to feed').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith({ pathname: '/post/new', params: { generationId: 'gen-pred-many' } });
      });

      it('shares through the composer, which posts it and then opens the share sheet, and marks Profile’s creations stale at the start and the end', async () => {
        const invalidate = vi.spyOn(testQueryClient, 'invalidateQueries');
        const creationsMarked = () => invalidate.mock.calls.filter(([filters]) => (filters as { queryKey?: unknown[] } | undefined)?.queryKey?.[0] === 'profile-generations');
        authState.api.startGeneration.mockResolvedValue(started('pred-share'));
        let finish: (status: unknown) => void = () => undefined;
        authState.api.getImageGeneration.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        // The Rendering strip shows the run from its start.
        expect(creationsMarked()).toEqual([[{ queryKey: ['profile-generations', 'user-123'], refetchType: 'none' }]]);
        await renderer.act(async () => { finish({ status: 'succeeded', output: 'https://cdn.example.com/out.png' }); });
        await settle();
        expect(creationsMarked()).toHaveLength(2);
        expect(tree.root.findAllByProps({ testID: 'result-output-pager' })).toHaveLength(0);

        renderer.act(() => { labelled(tree.root, 'Share').props.onPress(); });
        expect(routerState.push).toHaveBeenCalledWith({ pathname: '/post/new', params: { generationId: 'gen-pred-share', shareAfterPublish: '1' } });
        expect(tree.root.findAllByProps({ testID: 'generation-workspace' })).toHaveLength(0);
        invalidate.mockRestore();
      });

      // 02-1: a guest's Creations are its library, keyed by its identity, so a
      // guest's run marks that library stale, at its start and at its end.
      it('marks a guest’s creations stale under its identity, at the start and the end', async () => {
        authState.user = null;
        authState.isGuest = true;
        authState.identityUserId = 'guest-1';
        const invalidate = vi.spyOn(testQueryClient, 'invalidateQueries');
        const creationsMarked = () => invalidate.mock.calls.filter(([filters]) => (filters as { queryKey?: unknown[] } | undefined)?.queryKey?.[0] === 'profile-generations');
        authState.api.startGeneration.mockResolvedValue(started('pred-guest'));
        let finish: (status: unknown) => void = () => undefined;
        authState.api.getImageGeneration.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await pressGenerate(tree);

        const guestLibrary = [{ queryKey: ['profile-generations', 'guest-1'], refetchType: 'none' }];
        expect(creationsMarked()).toEqual([guestLibrary]);
        await renderer.act(async () => { finish({ status: 'succeeded', output: 'https://cdn.example.com/out.png' }); });
        await settle();
        expect(creationsMarked()).toEqual([guestLibrary, guestLibrary]);
        invalidate.mockRestore();
      });

      // 02-7: a guest's creation exists only on its identity, so from its first success the
      // device keeps a merge ticket that carries it to the account at the next sign-in.
      describe('the merge ticket a guest keeps', () => {
        const runToTheEnd = async (outcome: Record<string, unknown>) => {
          authState.api.startGeneration.mockResolvedValue(started('pred-ticket'));
          let finish: (status: unknown) => void = () => undefined;
          authState.api.getImageGeneration.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
          const tree = await open(<MediaCreationScreen initialTool="image" />);
          await typePrompt(tree, 'A bottle on linen');
          await pressGenerate(tree);
          // Nothing is asked while the run is still rendering.
          expect(authState.ensureGuestMergeTicket).not.toHaveBeenCalled();
          await renderer.act(async () => { finish(outcome); });
          await settle();
          return tree;
        };
        const asGuest = () => {
          authState.user = null;
          authState.isGuest = true;
          authState.identityUserId = 'guest-1';
        };

        it('is asked for once when a guest’s run succeeds', async () => {
          asGuest();
          await runToTheEnd({ status: 'succeeded', output: 'https://cdn.example.com/out.png' });

          expect(authState.ensureGuestMergeTicket).toHaveBeenCalledTimes(1);
        });

        it('is not asked for after a guest’s run fails', async () => {
          asGuest();
          const tree = await runToTheEnd({ status: 'failed', error: 'The image provider timed out.' });

          expect(text(tree)).toContain('The image provider timed out.');
          expect(authState.ensureGuestMergeTicket).not.toHaveBeenCalled();
        });

        it('is not asked for when an account’s run succeeds', async () => {
          await runToTheEnd({ status: 'succeeded', output: 'https://cdn.example.com/out.png' });

          expect(authState.ensureGuestMergeTicket).not.toHaveBeenCalled();
        });
      });
    });

    describe('Enhance', () => {
      // An answer the case hands over when it is ready, as a slow enhancer would.
      const answerLater = () => {
        let answer: (result: { enhancedPrompt: string; remainingCredits?: number }) => void = () => undefined;
        authState.api.enhancePrompt.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
        return (result: { enhancedPrompt: string; remainingCredits?: number }) => renderer.act(async () => {
          answer(result);
          await vi.advanceTimersByTimeAsync(0);
        });
      };

      it.each([
        ['image', 'Generation prompt'],
        ['video', 'Generation prompt'],
        ['motion', 'Optional motion prompt'],
      ] as const)('states its price on the %s creator, and keeps it in what is announced while it runs', async (tool, promptLabel) => {
        authState.api.enhancePrompt.mockReturnValue(new Promise(() => undefined));
        const tree = await open(<MediaCreationScreen initialTool={tool} />);
        expect(collectText(labelled(tree.root, 'Enhance · Fast · 2 credits'))).toContain('Enhance · Fast · 2 credits');

        await typePrompt(tree, 'A dancer turns', promptLabel);
        await pressAndLook(labelled(tree.root, 'Enhance · Fast · 2 credits'));
        const running = labelled(tree.root, 'Enhancing · 2 credits');
        expect(collectText(running)).toContain('Enhancing');
        expect(running.props.disabled).toBe(true);

        // A long brief takes the writer a minute or more: past 15 s the press says it is still at it.
        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
        const stillWriting = labelled(tree.root, 'Still writing · 2 credits');
        expect(collectText(stillWriting)).toContain('Still writing');
        expect(stillWriting.props.disabled).toBe(true);
      });

      // Who writes a press (owner, 2026-12-20): a chip beside Full and Light opens the writers with
      // their prices; the button prices the one chosen; an Advanced press Fast wrote says so.
      it('lets the creator choose who writes it, prices and sends the press by that writer, and says when Fast wrote it', async () => {
        resetEnhanceWriterChoiceForTests();
        onTestFinished(() => resetEnhanceWriterChoiceForTests());
        const sheets = captureActionSheets();
        authState.api.enhancePrompt.mockResolvedValue({
          enhancedPrompt: 'The written brief',
          remainingCredits: 98,
          writer: 'fast',
          requestedWriter: 'claude-opus-5.5',
          fellBack: true,
          chargedCredits: 2,
          refundedCredits: 13,
        });
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await pressAndLook(labelled(tree.root, 'Enhance writer, Fast, 2 credits'));
        const sheet = sheets.at(-1)!;
        expect(sheet.title).toBe('Who writes your Enhance');
        expect(sheet.actions.map((action) => action.label)).toEqual([
          'Fast · 2 credits ✓',
          'GPT-6.3 Astra · 15 credits',
          'Gemini 4 Argon · 15 credits',
          'Claude Opus 5.5 · 15 credits',
        ]);
        await renderer.act(async () => { sheet.actions[3].onPress?.(); });
        expect(labelled(tree.root, 'Enhance writer, Claude Opus 5.5, 15 credits')).toBeTruthy();

        await typePrompt(tree, 'Two rivals duel on a rooftop');
        await pressAndLook(labelled(tree.root, 'Enhance · Claude Opus 5.5 · 15 credits'));
        expect(authState.api.enhancePrompt.mock.lastCall?.[0]).toMatchObject({ writer: 'claude-opus-5.5' });
        expect(collectText(tree.root)).toContain('Claude Opus 5.5 couldn’t answer, so Fast wrote it. 13 credits refunded.');
      });

      it('polishes a prompt that names a reference, with the run’s settings and only what the run sends, and shows up to three notes', async () => {
        memory.set(ordinaryKey, savedDrafts({ image: { prompt: 'A bottle beside @hero', references: [stagedMedia('hero')] } }));
        authState.api.enhancePrompt.mockResolvedValue({
          enhancedPrompt: 'A bottle beside @hero, soft window light.',
          remainingCredits: 900,
          warnings: [
            { code: 'length', severity: 'warning', message: 'The prompt exceeds the 990-character limit.' },
            { code: 'refused', severity: 'blocking', message: 'Not a note.' },
            { code: 'subject', severity: 'info', message: 'Name the subject first.' },
            { code: 'light', severity: 'info', message: 'Say where the light comes from.' },
            { code: 'fourth', severity: 'info', message: 'A fourth note.' },
          ],
        });
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        // Polish has no level, as on the web: the named sentence is kept as written.
        expect(tree.root.findAllByProps({ accessibilityLabel: 'Full enhancement' })).toHaveLength(0);
        expect(text(tree)).toContain('Your @references stay as written. Polish only adds light visual detail around them.');
        await renderer.act(async () => { await labelled(tree.root, 'Polish · Fast · 2 credits').props.onPress(); });

        expect(authState.api.enhancePrompt).toHaveBeenCalledWith({
          medium: 'image',
          selectedModel: 'nano-banana-2',
          prompt: 'A bottle beside @hero',
          context: {
            referenceImageCount: 1,
            elementReferences: [{ handle: '@hero', displayName: 'Hero' }],
            modelId: 'nano-banana-2',
            aspectRatio: '4:5',
            resolution: '1K',
            googleSearch: false,
            elementEnhancementMode: 'append-only',
          },
        }, expect.objectContaining({ onBalance: expect.any(Function) }));
        expect(collectText(tree.root.findByProps({ testID: 'prompt-quality-notes' }))).toEqual([
          'Prompt quality notes',
          'The prompt exceeds the 990-character limit.',
          'Name the subject first.',
          'Say where the light comes from.',
        ]);
        expect(authState.updateCredits).toHaveBeenCalledWith(900);

        // The notes speak of the prompt the enhancer wrote, so an edit takes them away.
        await typePrompt(tree, 'A bottle on linen');
        expect(tree.root.findAllByProps({ testID: 'prompt-quality-notes' })).toHaveLength(0);
        expect(labelled(tree.root, 'Enhance · Fast · 2 credits')).toBeTruthy();
        expect(tree.root.findAllByProps({ accessibilityLabel: 'Full enhancement' })).not.toHaveLength(0);
      });

      it('sends only the references a run would send', async () => {
        catalogState.catalog = parityCatalog([parityImageModel('narrow-image', 'Narrow Image', 1)]);
        memory.set(ordinaryKey, savedDrafts({ image: {
          model: 'narrow-image', catalogRevision: 'parity-rev', prompt: 'A bottle on linen', references: [stagedMedia('alpha'), stagedMedia('bravo')],
        } }));
        authState.api.enhancePrompt.mockResolvedValue({ enhancedPrompt: 'A bottle on linen, morning light.' });
        const tree = await open(<MediaCreationScreen initialTool="image" />);

        await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });
        const context = authState.api.enhancePrompt.mock.calls[0][0].context;
        expect(context).toMatchObject({ referenceImageCount: 1, elementReferences: [{ handle: '@alpha', displayName: 'Alpha' }] });
        expect(context).not.toHaveProperty('elementEnhancementMode');
      });

      // Product decision 19: in a multi-shot run each shot has its own Enhance, as on the web.
      describe('a shot of a multi-shot run', () => {
        const shotPrompt = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.value as string;
        const openStory = async () => {
          catalogState.catalog = parityCatalog([parityKlingVideo()]);
          memory.set(ordinaryKey, savedDrafts({ video: {
            model: 'kling-3.0-video',
            catalogRevision: 'parity-rev',
            isMultiShot: true,
            duration: 11,
            multiPrompts: [{ id: 's1', prompt: 'A door opens', duration: 5 }, { id: 's2', prompt: 'She walks in', duration: 6 }],
          } }));
          const tree = await open(<MediaCreationScreen initialTool="video" />);
          renderer.act(() => { labelled(tree.root, 'Edit shot 2').props.onPress(); });
          return tree;
        };

        it('enhances the shot on screen at its stated price, and writes back that shot alone', async () => {
          authState.api.enhancePrompt.mockResolvedValue({ enhancedPrompt: 'She walks in slowly, lit from the hall.', remainingCredits: 900 });
          const tree = await openStory();
          const enhanceShot = labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits');
          expect(collectText(enhanceShot)).toContain('Enhance shot 2 · Fast · 2 credits');

          await renderer.act(async () => { await enhanceShot.props.onPress(); });
          await settle();

          expect(aiDataConsentState.ensure).toHaveBeenCalledTimes(1);
          expect(authState.api.enhancePrompt).toHaveBeenCalledTimes(1);
          expect(authState.api.enhancePrompt.mock.calls[0][0]).toMatchObject({
            medium: 'video',
            selectedModel: 'kling-3.0-video',
            prompt: 'She walks in',
            context: { isMultiShot: true, shotIndex: 1, shotCount: 2, duration: 6 },
          });
          expect(shotPrompt(tree)).toBe('She walks in slowly, lit from the hall.');
          expect(authState.updateCredits).toHaveBeenCalledWith(900);
          expect(storedDrafts().video.multiPrompts).toEqual([
            { id: 's1', prompt: 'A door opens', duration: 5 },
            { id: 's2', prompt: 'She walks in slowly, lit from the hall.', duration: 6 },
          ]);

          // Undo puts back that shot's own words, and the other shot never changed.
          renderer.act(() => { labelled(tree.root, 'Undo enhancement').props.onPress(); });
          expect(shotPrompt(tree)).toBe('She walks in');
          renderer.act(() => { labelled(tree.root, 'Edit shot 1').props.onPress(); });
          expect(shotPrompt(tree)).toBe('A door opens');
        });

        it('sends nothing without permission, and keeps the shot as written when the enhancer refuses', async () => {
          aiDataConsentState.ensure.mockResolvedValue(false);
          const tree = await openStory();
          await renderer.act(async () => { await labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits').props.onPress(); });
          expect(authState.api.enhancePrompt).not.toHaveBeenCalled();

          aiDataConsentState.ensure.mockResolvedValue(true);
          authState.api.enhancePrompt.mockRejectedValue(Object.assign(new Error('Insufficient credits. Enhancing a prompt costs 2 credits.'), {
            status: 402,
            details: { error: 'Insufficient credits. Enhancing a prompt costs 2 credits.', remainingCredits: 1 },
          }));
          await renderer.act(async () => { await labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits').props.onPress(); });

          expect(shotPrompt(tree)).toBe('She walks in');
          expect(collectText(tree.root.findByProps({ testID: 'video-shot-editor' })))
            .toContain('Insufficient credits. Enhancing a prompt costs 2 credits.');
          expect(authState.updateCredits).toHaveBeenCalledWith(1);
        });

        it('keeps a shot rewritten during the wait, and offers that shot its answer', async () => {
          const answer = answerLater();
          const tree = await openStory();

          await pressAndLook(labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits'));
          renderer.act(() => { tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.onChangeText('She runs in'); });
          await settle();
          await answer({ enhancedPrompt: 'She walks in slowly, lit from the hall.', remainingCredits: 900 });

          expect(shotPrompt(tree)).toBe('She runs in');
          expect(authState.updateCredits).toHaveBeenCalledWith(900);
          expect(text(tree)).toContain('Your edits were kept.');

          renderer.act(() => { labelled(tree.root, 'Use enhanced prompt').props.onPress(); });
          expect(shotPrompt(tree)).toBe('She walks in slowly, lit from the hall.');
          renderer.act(() => { labelled(tree.root, 'Undo enhancement').props.onPress(); });
          expect(shotPrompt(tree)).toBe('She runs in');
          renderer.act(() => { labelled(tree.root, 'Edit shot 1').props.onPress(); });
          expect(shotPrompt(tree)).toBe('A door opens');
        });

        // The offer sits with the words it was offered beside, as the shot's notes do.
        it('offers a shot its answer beside that shot only', async () => {
          const answer = answerLater();
          const tree = await openStory();

          await pressAndLook(labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits'));
          renderer.act(() => { tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.onChangeText('She runs in'); });
          await settle();
          await answer({ enhancedPrompt: 'She walks in slowly, lit from the hall.' });
          expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(true);

          renderer.act(() => { labelled(tree.root, 'Edit shot 1').props.onPress(); });
          expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(false);
          expect(text(tree)).not.toContain('Your edits were kept.');
          renderer.act(() => { labelled(tree.root, 'Edit shot 2').props.onPress(); });
          expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(true);
        });

        // One offer at a time: a press elsewhere must not take away an answer still waiting with its shot.
        it('keeps a shot’s offer through a press on another shot', async () => {
          const answer = answerLater();
          const tree = await openStory();

          await pressAndLook(labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits'));
          renderer.act(() => { tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.onChangeText('She runs in'); });
          await settle();
          renderer.act(() => { labelled(tree.root, 'Edit shot 1').props.onPress(); });
          await answer({ enhancedPrompt: 'She walks in slowly, lit from the hall.' });

          authState.api.enhancePrompt.mockResolvedValueOnce({ enhancedPrompt: 'A door opens onto a dark hall.' });
          await renderer.act(async () => { await labelled(tree.root, 'Enhance shot 1 · Fast · 2 credits').props.onPress(); });
          expect(shotPrompt(tree)).toBe('A door opens onto a dark hall.');

          renderer.act(() => { labelled(tree.root, 'Edit shot 2').props.onPress(); });
          expect(shotPrompt(tree)).toBe('She runs in');
          expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(true);
        });

        it('lets an answer go whose shot was removed during the wait', async () => {
          const answer = answerLater();
          const tree = await openStory();

          await pressAndLook(labelled(tree.root, 'Enhance shot 2 · Fast · 2 credits'));
          renderer.act(() => { labelled(tree.root, 'Remove shot 2').props.onPress(); });
          await settle();
          vi.mocked(Haptics.notificationAsync).mockClear();
          await answer({ enhancedPrompt: 'She walks in slowly, lit from the hall.', remainingCredits: 900 });

          expect(hasLabel(tree.root, 'Edit shot 2')).toBe(false);
          expect(shotPrompt(tree)).toBe('A door opens');
          expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(false);
          expect(authState.updateCredits).toHaveBeenCalledWith(900);
          // Nothing was put anywhere, so nothing says it was.
          expect(Haptics.notificationAsync).not.toHaveBeenCalledWith('success');
        });
      });

      // A multi-shot run hides the prompt the answer was offered beside, so the offer waits with it.
      it('keeps the prompt’s offer out of a multi-shot run', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video', catalogRevision: 'parity-rev', isMultiShot: false, prompt: 'A door opens',
        } }));
        const answer = answerLater();
        const tree = await open(<MediaCreationScreen initialTool="video" />);

        await pressAndLook(labelled(tree.root, 'Enhance · Fast · 2 credits'));
        await typePrompt(tree, 'A door opens slowly');
        renderer.act(() => { labelled(tree.root, 'Multi-shot').props.onPress(); });
        await answer({ enhancedPrompt: 'A door opens onto a dark hall.' });
        expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(false);

        renderer.act(() => { labelled(tree.root, 'Single shot').props.onPress(); });
        expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(true);
      });

      it('offers a late answer only while the words it was offered beside stand', async () => {
        const answer = answerLater();
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');

        await pressAndLook(labelled(tree.root, 'Enhance · Fast · 2 credits'));
        await typePrompt(tree, 'A bottle on oak');
        await answer({ enhancedPrompt: 'A bottle on linen, morning light.' });
        expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(true);

        // Written on, or over with something else: the answer no longer belongs beside it.
        await typePrompt(tree, 'A white hare');
        expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(false);
        expect(text(tree)).not.toContain('Your edits were kept.');
      });

      // The prompt box stays open while the enhancer works, for up to 45 s, so an answer
      // can land on words typed since the press.
      it('keeps a prompt rewritten during the wait, and offers the answer beside it', async () => {
        const answer = answerLater();
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        const prompt = () => tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value as string;
        await typePrompt(tree, 'A bottle on linen');

        await pressAndLook(labelled(tree.root, 'Enhance · Fast · 2 credits'));
        await typePrompt(tree, 'A bottle on oak');
        await answer({ enhancedPrompt: 'A bottle on linen, morning light.', remainingCredits: 900 });

        expect(prompt()).toBe('A bottle on oak');
        expect(authState.updateCredits).toHaveBeenCalledWith(900);
        expect(text(tree)).toContain('Your edits were kept.');
        expect(hasLabel(tree.root, 'Undo enhancement')).toBe(false);

        renderer.act(() => { labelled(tree.root, 'Use enhanced prompt').props.onPress(); });
        expect(prompt()).toBe('A bottle on linen, morning light.');
        expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(false);
        expect(text(tree)).not.toContain('Your edits were kept.');

        // Undo goes back to the words typed, not to the ones sent.
        renderer.act(() => { labelled(tree.root, 'Undo enhancement').props.onPress(); });
        expect(prompt()).toBe('A bottle on oak');
      });

      it('still replaces a prompt left as it was sent', async () => {
        const answer = answerLater();
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');

        await pressAndLook(labelled(tree.root, 'Enhance · Fast · 2 credits'));
        await answer({ enhancedPrompt: 'A bottle on linen, morning light.' });

        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('A bottle on linen, morning light.');
        expect(hasLabel(tree.root, 'Use enhanced prompt')).toBe(false);
        expect(hasLabel(tree.root, 'Undo enhancement')).toBe(true);
      });

      // Re-review of PR 1133: the balance shown is lowered while a press is written, and a press given
      // up on without its outcome left it so, refund or not.
      it('reads the balance again when a press it gave up on is settled', async () => {
        vi.useFakeTimers();
        try {
          authState.api.enhancePrompt.mockRejectedValue(Object.assign(new Error('Enhance took too long and stopped. Your credits will be refunded.'), {
            status: 409,
            details: { settlesBy: Date.now() + 30_000 },
          }));
          const tree = await open(<MediaCreationScreen initialTool="image" />);
          await typePrompt(tree, 'A bottle on linen');
          authState.refreshProfile.mockClear();
          await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });

          expect(authState.refreshProfile).not.toHaveBeenCalled();
          await renderer.act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
          expect(authState.refreshProfile).toHaveBeenCalledTimes(1);
        } finally {
          vi.useRealTimers();
        }
      });

      it('applies the balance a failed enhancement returns with its refund', async () => {
        authState.api.enhancePrompt.mockRejectedValue(Object.assign(new Error('Prompt enhancement failed. Your credits have been refunded.'), {
          status: 502,
          details: { error: 'Prompt enhancement failed. Your credits have been refunded.', remainingCredits: 950 },
        }));
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });

        expect(authState.updateCredits).toHaveBeenCalledWith(950);
        expect(text(tree)).toContain('Prompt enhancement failed. Your credits have been refunded.');
      });
    });

    describe('the prompt and the parameter sheet', () => {
      // Each prompt counts against its model's own limit (provider-prompt-limits): Nano Banana 2.0
      // takes 20,000 (read 2026-12-13); Kling 3.0 Cinematic takes 2,500; motion keeps Kie's 2,500
      // (product decision 20). The box itself stops only at the ceiling, the most any model takes,
      // so a switch to a model with a lower limit never cuts what was typed.
      it.each([
        ['image', 'Generation prompt', 20480, '20,000'],
        ['video', 'Generation prompt', 20480, '2,500'],
        ['motion', 'Optional motion prompt', 2500, '2,500'],
      ] as const)('count the %s prompt against its model’s limit', async (tool, promptLabel, maxLength, limitLabel) => {
        const tree = await open(<MediaCreationScreen initialTool={tool} />);
        expect(collectText(tree.root.findByProps({ testID: 'prompt-length' }))).toEqual([`0 / ${limitLabel}`]);
        expect(tree.root.findByProps({ accessibilityLabel: promptLabel }).props.maxLength).toBe(maxLength);

        await typePrompt(tree, 'x'.repeat(1234), promptLabel);
        const counter = tree.root.findByProps({ testID: 'prompt-length' });
        expect(collectText(counter)).toEqual([`1,234 / ${limitLabel}`]);
        expect(counter.props.accessibilityLabel).toBe(`1,234 of ${limitLabel} characters`);
      });

      // No model takes a longer shot than the ceiling, and the web's shot boxes stop there too.
      it('holds each shot of a multi-shot run to the ceiling', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        memory.set(ordinaryKey, savedDrafts({ video: {
          model: 'kling-3.0-video',
          catalogRevision: 'parity-rev',
          isMultiShot: true,
          multiPrompts: [{ id: 's1', prompt: 'A door opens', duration: 5 }],
        } }));
        const tree = await open(<MediaCreationScreen initialTool="video" />);
        expect(tree.root.findByProps({ testID: 'selected-shot-prompt' }).props.maxLength).toBe(20480);
      });

      it('offers Get credits in the sheet when the balance is short, closing the sheet on the way', async () => {
        authState.credits = 0;
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        await typePrompt(tree, 'A bottle on linen');
        renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });

        const sheetBlocker = tree.root.findByProps({ testID: 'parameter-sheet-blocker' });
        expect(collectText(sheetBlocker)).toEqual(['Insufficient credits. This generation costs 8 credits.', 'Get credits']);
        renderer.act(() => { labelled(sheetBlocker, 'Get credits').props.onPress(); });
        expect(tree.root.findAllByProps({ testID: 'creator-parameter-sheet' })).toHaveLength(0);
        expect(routerState.push).toHaveBeenCalledWith('/(tabs)/pricing');
      });

      it.each([[1, '1 credit'], [26863, '26,863 credits']])('says a balance of %i as “%s”', async (credits, label) => {
        authState.credits = credits;
        const tree = await open(<MediaCreationScreen initialTool="image" />);
        renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Generation parameters.').props.onPress(); });
        expect(tree.root.findByProps({ accessibilityLabel: `Available balance, ${label}` })).toBeTruthy();
      });
    });

    // The row above the prompt names the source: its poster, title and creator. Every link
    // the app builds brings the row; a guest's Make this back from sign-in (which carries
    // ids only, `homeShelfGuestReturnTo`), a notification or a deep link names the post alone.
    describe('the remix source row', () => {
      const row = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Remix source post' });
      const poster = (tree: renderer.ReactTestRenderer) => row(tree)
        .findAll((node) => String(node.type) === 'stable-media-image')
        .map((node) => node.props.url as string);
      const kungFuCats = {
        id: 'post-9',
        title: 'Rooftop sparring',
        prompt: 'Two cats sparring on a rooftop',
        body: '',
        mediaUrl: 'https://cdn.example.com/post-9/original.png',
        mediaKind: 'image',
        mediaItems: [{
          id: 'post-9:media',
          url: 'https://cdn.example.com/post-9/original.png',
          previewUrl: 'https://cdn.example.com/post-9/poster.webp',
          mediaKind: 'image',
          contentType: 'image/png',
          originalName: null,
          width: 1024,
          height: 1024,
          durationSeconds: null,
          sortOrder: 0,
        }],
        category: 'image',
        creationMode: null,
        postFormat: 'media',
        model: 'nano-banana-2',
        saveCount: 0,
        remixCount: 0,
        commentCount: 0,
        createdAt: '2026-11-01T09:00:00.000Z',
        creator: { id: 'creator-9', username: 'whiskers', name: 'Whiskers', avatar: null },
        generationId: 'gen-9',
        asset: null,
        canRemix: true,
      };
      const idsOnly = () => <MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-9', postId: 'post-9' }} />;

      beforeEach(() => {
        authState.api.getRemixSourceBundle.mockReturnValue(new Promise(() => {}));
      });

      it('reads the post a link names by id alone, and names it as Home does', async () => {
        authState.api.getShowcasePost.mockResolvedValue({ success: true, item: kungFuCats });
        const tree = await open(idsOnly());

        expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
        expect(poster(tree)).toEqual(['https://cdn.example.com/post-9/poster.webp']);
        expect(authState.api.getShowcasePost).toHaveBeenCalledTimes(1);
        expect(authState.api.getShowcasePost).toHaveBeenCalledWith('post-9');
      });

      it('names an untitled post by its prompt', async () => {
        authState.api.getShowcasePost.mockResolvedValue({ success: true, item: { ...kungFuCats, title: 'Untitled Creation' } });
        const tree = await open(idsOnly());

        expect(collectText(row(tree))).toEqual(['Two cats sparring on a rooftop', 'By @whiskers']);
      });

      it('draws the row a link brings from its first frame, and never reads the post', async () => {
        let tree!: renderer.ReactTestRenderer;
        renderer.act(() => {
          tree = renderer.create(
            <MediaCreationScreen
              initialTool="image"
              remixSource={{ generationId: 'gen-9', postId: 'post-9', title: 'Rooftop sparring', creatorLabel: '@whiskers', thumbnailUrl: 'https://cdn.example.com/post-9/poster.webp' }}
            />,
          );
        });
        expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
        expect(poster(tree)).toEqual(['https://cdn.example.com/post-9/poster.webp']);

        await settle();
        expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
      });

      // As the web's notice opens the original in its preview: the poster and its lines open the
      // source post where every post link opens it, the reel for media. Use as reference keeps
      // its own press.
      describe('opening the source post', () => {
        const opener = (tree: renderer.ReactTestRenderer) => row(tree)
          .findAll((node) => node.props.accessibilityHint === 'Opens the original post' && typeof node.props.onPress === 'function');
        const brought = { generationId: 'gen-9', postId: 'post-9', title: 'Rooftop sparring', creatorLabel: '@whiskers', thumbnailUrl: 'https://cdn.example.com/post-9/poster.webp' };

        it('opens the post through the post route when pressed', async () => {
          const tree = await open(<MediaCreationScreen initialTool="image" remixSource={brought} />);
          const [press] = opener(tree);
          expect(press.props.accessibilityLabel).toBe('Rooftop sparring. By @whiskers');

          routerState.push.mockClear();
          renderer.act(() => press.props.onPress());
          expect(routerState.push).toHaveBeenCalledWith('/post/post-9');
        });

        it('marks the poster with the kind of media it opens', async () => {
          const picture = await open(<MediaCreationScreen initialTool="image" remixSource={brought} />);
          expect(row(picture).findAll((node) => String(node.type) === 'expand-icon')).toHaveLength(1);
          expect(row(picture).findAll((node) => String(node.type) === 'play-icon')).toHaveLength(0);

          const clip = await open(<MediaCreationScreen initialTool="video" remixSource={brought} />);
          expect(row(clip).findAll((node) => String(node.type) === 'play-icon')).toHaveLength(1);
          expect(row(clip).findAll((node) => String(node.type) === 'expand-icon')).toHaveLength(0);
        });

        it('stays text when the post it names cannot be read', async () => {
          authState.api.getShowcasePost.mockRejectedValue(new ApiError('Post not found.', 404));
          const tree = await open(idsOnly());

          expect(collectText(row(tree))).toEqual(['Source creation', 'Make your own version']);
          expect(opener(tree)).toHaveLength(0);
        });

        it('stays text for a remix with no post behind it', async () => {
          const tree = await open(
            <MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-9', title: 'Rooftop sparring', creatorLabel: '@whiskers', thumbnailUrl: 'https://cdn.example.com/post-9/poster.webp' }} />,
          );
          expect(opener(tree)).toHaveLength(0);
          expect(row(tree).findAll((node) => String(node.type) === 'expand-icon')).toHaveLength(0);
          expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
        });
      });

      // Owner, 2026-11-05: the row names whose post is remixed and that they hear of it. Only the
      // server says whose it is: the source's bundle carries sourcePost for someone else's post
      // and none for the viewer's own, a guest's included (a guest's own creations are labelled
      // "@creator", a real handle someone may hold), so a label alone never names anyone.
      describe('who hears of the remix', () => {
        const bundle = (sourcePost?: { id: string; title: string; creatorUsername: string }) => ({
          generation: { id: 'gen-9', title: 'Rooftop sparring', prompt: 'Two cats sparring on a rooftop', category: 'image', model: 'nano-banana-2' },
          result: null,
          inputs: { image: { elements: [] } },
          workflowSettings: { model: 'nano-banana-2' },
          restoreIssues: [],
          ...(sourcePost ? { sourcePost } : {}),
        });
        const remixOf = (creatorLabel: string) => (
          <MediaCreationScreen
            initialTool="image"
            remixSource={{ generationId: 'gen-9', postId: 'post-9', title: 'Rooftop sparring', creatorLabel }}
          />
        );

        it('names the creator, and that they are told, once the bundle says the post is theirs', async () => {
          authState.api.getRemixSourceBundle.mockResolvedValue(bundle({ id: 'post-9', title: 'Rooftop sparring', creatorUsername: 'whiskers' }));
          const tree = await open(remixOf('@whiskers'));

          expect(collectText(row(tree))).toEqual(['Remixing @whiskers’s “Rooftop sparring”', 'When your remix is done, @whiskers is told you made it.']);
        });

        it("keeps the plain row for the viewer's own creation, which the bundle names no one for", async () => {
          authState.api.getRemixSourceBundle.mockResolvedValue(bundle());
          const tree = await open(remixOf('@whiskers'));

          expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
        });

        it("never names the stranger a guest's own label looks like", async () => {
          const viewer = authState.user;
          authState.user = null;
          authState.api.getRemixSourceBundle.mockResolvedValue(bundle());
          try {
            const tree = await open(remixOf('@creator'));
            expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @creator']);
          } finally {
            authState.user = viewer;
          }
        });

        it('keeps the plain row for a bundle whose word is not a handle', async () => {
          authState.api.getRemixSourceBundle.mockResolvedValue(bundle({ id: 'post-9', title: 'Rooftop sparring', creatorUsername: 'not a handle' }));
          const tree = await open(remixOf('@whiskers'));

          expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
        });
      });

      it("holds the row's place while the post is read, and keeps the plain row when it cannot be", async () => {
        let refuse!: (error: Error) => void;
        authState.api.getShowcasePost.mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
        const tree = await open(idsOnly());

        // Bones for the poster and both lines, so nothing moves when the post lands.
        expect(row(tree).findAllByType(SkeletonBone)).toHaveLength(3);
        expect(collectText(row(tree))).toEqual([]);

        refuse(new ApiError('Post not found.', 404));
        await settle();
        expect(row(tree).findAllByType(SkeletonBone)).toHaveLength(0);
        expect(collectText(row(tree))).toEqual(['Source creation', 'Make your own version']);
        expect(poster(tree)).toEqual([]);
      });

      // The app retries a failed read once and refetches what has none on every return to the
      // foreground (app/_layout.tsx), which turned the plain row back into bones each time.
      it('reads a post that is gone once, and stays plain when the app comes back to the foreground', async () => {
        const tree = await open(idsOnly());
        await renderer.act(async () => { await vi.advanceTimersByTimeAsync(5_000); });

        renderer.act(() => {
          focusManager.setFocused(false);
          focusManager.setFocused(true);
        });
        await settle();

        expect(authState.api.getShowcasePost).toHaveBeenCalledTimes(1);
        expect(row(tree).findAllByType(SkeletonBone)).toHaveLength(0);
        expect(collectText(row(tree))).toEqual(['Source creation', 'Make your own version']);
        focusManager.setFocused(undefined);
      });

      // Any app or page can open the app's link, and encoding leaves '..' a dot segment.
      it.each(['..', '.', '../profile', 'post 9'])('never reads a post id that is not one, such as "%s"', async (postId) => {
        const tree = await open(<MediaCreationScreen initialTool="image" remixSource={{ generationId: 'gen-9', postId }} />);

        expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
        expect(collectText(row(tree))).toEqual(['Source creation', 'Make your own version']);
      });

      const brought = () => (
        <MediaCreationScreen
          initialTool="image"
          remixSource={{ generationId: 'gen-9', postId: 'post-9', title: 'Rooftop sparring', creatorLabel: '@whiskers', thumbnailUrl: 'https://cdn.example.com/post-9/poster.webp' }}
        />
      );

      // StableMediaImage's failure plate takes a preview's frame, the width of the screen,
      // whatever the image's own 40pt style says.
      it('drops a poster that cannot be drawn, and keeps the words', async () => {
        const tree = await open(brought());
        const image = row(tree).find((node) => String(node.type) === 'stable-media-image');
        renderer.act(() => { image.props.onError?.({ error: 'HTTP 404' }); });

        expect(poster(tree)).toEqual([]);
        expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
      });

      // A disabled query still reports the shared entry's state, so the post page reading the
      // same post turned a row the link had brought into bones.
      it('keeps the row a link brought while something else is reading its post', async () => {
        // Never answered; the next case's setup removes it, which rejects this with a CancelledError.
        testQueryClient.fetchQuery({ queryKey: ['showcase-post', 'post-9', 'user-123'], queryFn: () => new Promise(() => {}) }).catch(() => undefined);
        const tree = await open(brought());

        expect(row(tree).findAllByType(SkeletonBone)).toHaveLength(0);
        expect(collectText(row(tree))).toEqual(['Rooftop sparring', 'By @whiskers']);
        expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
      });

      it('sizes the bones to the phone\'s text size, so the row does not grow when the post lands', async () => {
        windowState.fontScale = 1.5;
        authState.api.getShowcasePost.mockReturnValue(new Promise(() => {}));
        const tree = await open(idsOnly());

        const lineBoxes = row(tree).findAllByType(SkeletonBone).slice(1).map((bone) => bone.parent!.props.style.height);
        expect(lineBoxes).toEqual([21 * 1.5, 17 * 1.5]);
      });
    });

    // The row's Use as reference: the source's own result as a reference, as the web's creators offer
    // it (owner, 2026-11-02). Nothing is uploaded: the start reads the file once the server finds the
    // creator may remix it.
    describe("the source's original as a reference", () => {
      const look = 'https://project.supabase.co/storage/v1/object/public/showcase_media/showcase/gen-9/look.png';
      const dance = 'https://project.supabase.co/storage/v1/object/public/showcase_media/showcase/gen-8/dance.mp4';
      const sourceOf = (id: string, tool: 'image' | 'motion', result: { mediaType: 'image' | 'video'; url: string | null; durationSeconds?: number } | null) => ({
        generation: { id, title: 'Rooftop sparring', prompt: 'Two cats sparring on a rooftop', category: tool === 'image' ? 'image' : 'video', model: tool === 'image' ? 'nano-banana-2' : 'kling-3.0' },
        result,
        inputs: tool === 'image' ? { image: { elements: [] } } : {},
        workflowSettings: { model: tool === 'image' ? 'nano-banana-2' : 'kling-3.0' },
        restoreIssues: [],
      });
      const remix = (tool: 'image' | 'motion', id: string) => (
        <MediaCreationScreen initialTool={tool} remixSource={{ generationId: id, postId: `post-${id}`, title: 'Rooftop sparring', creatorLabel: 'Whiskers' }} />
      );
      const useButtons = (tree: renderer.ReactTestRenderer) => row(tree).findAll((node) => (
        String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Use as reference'
      ));
      const row = (tree: renderer.ReactTestRenderer) => tree.root.findByProps({ accessibilityLabel: 'Remix source post' });
      const sentInputs = () => (authState.api.startGeneration.mock.calls[0][0] as { inputs: Array<Record<string, unknown>> }).inputs;

      it('adds the picture to the references once, says so, and sends it by its link and its creation', async () => {
        // A catalog whose model publishes its slots, as production's does: what the run sends is read from them.
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.getRemixSourceBundle.mockResolvedValue(sourceOf('gen-9', 'image', { mediaType: 'image', url: look }));
        authState.api.startGeneration.mockResolvedValue(started('pred-original'));
        const tree = await open(remix('image', 'gen-9'));

        expect(useButtons(tree)).toHaveLength(1);
        await renderer.act(async () => { await useButtons(tree)[0].props.onPress(); });
        await settle();
        expect(useButtons(tree)).toHaveLength(0);
        expect(collectText(row(tree))).toContain('Using original');
        expect(labelled(tree.root, 'Open details for Original result')).toBeTruthy();
        // A picture never asks the player for a length.
        expect(readMediaFileLength).not.toHaveBeenCalled();

        await typePrompt(tree, 'The same two cats at dawn, like @original_result');
        await pressGenerate(tree);
        expect(sentInputs()).toEqual([
          expect.objectContaining({ slot: 'imageReferences', kind: 'image', url: look, sourceGenerationId: 'gen-9' }),
        ]);
      });

      it('makes a clip the motion run’s clip, with the length the phone read', async () => {
        vi.mocked(readMediaFileLength).mockResolvedValue(6.4);
        authState.api.getRemixSourceBundle.mockResolvedValue(sourceOf('gen-8', 'motion', { mediaType: 'video', url: dance }));
        const tree = await open(remix('motion', 'gen-8'));

        await renderer.act(async () => { await useButtons(tree)[0].props.onPress(); });
        await settle();
        expect(readMediaFileLength).toHaveBeenCalledWith(dance);
        expect(collectText(row(tree))).toContain('Using original');
        expect(collectText(tree.root.findByProps({ testID: 'motion-video-slot' }))).toContain('Original result');
      });

      // The phone's read of a remote clip could hold the press for up to three seconds.
      it('takes a clip’s length from its post where the post measured it, and reads nothing', async () => {
        authState.api.getRemixSourceBundle.mockResolvedValue(sourceOf('gen-8', 'motion', { mediaType: 'video', url: dance, durationSeconds: 7.2 }));
        const tree = await open(remix('motion', 'gen-8'));

        await renderer.act(async () => { await useButtons(tree)[0].props.onPress(); });
        await settle();
        expect(readMediaFileLength).not.toHaveBeenCalled();
        expect(collectText(row(tree))).toContain('Using original');
        expect(collectText(tree.root)).toContain('Detected motion length · 7.2s');
      });

      // A resumed session reads its source no more (its links still good), so it keeps the original it was offered.
      it('keeps the original with the session, so a resume offers it without reading the source', async () => {
        authState.api.getRemixSourceBundle.mockResolvedValue(sourceOf('gen-9', 'image', { mediaType: 'image', url: look }));
        const first = await open(remix('image', 'gen-9'));
        await typePrompt(first, 'Two cats at dawn');
        const key = creationDraftStorageKey(remixDraftScope('user-123', { generationId: 'gen-9', postId: 'post-gen-9' })!);
        expect(JSON.parse(memory.get(key) ?? 'null')).toMatchObject({
          remixRestored: true,
          remixOriginal: { generationId: 'gen-9', mediaType: 'image', url: look },
        });
        first.unmount();

        authState.api.getRemixSourceBundle.mockClear();
        const resumed = await open(remix('image', 'gen-9'));
        expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
        expect(useButtons(resumed)).toHaveLength(1);
      });

      it('offers nothing where the source has no result to hand out, or the creator does not take its kind', async () => {
        authState.api.getRemixSourceBundle.mockResolvedValue(sourceOf('gen-7', 'image', null));
        const none = await open(remix('image', 'gen-7'));
        expect(useButtons(none)).toHaveLength(0);
        none.unmount();

        // A picture is offered to the image creator alone.
        authState.api.getRemixSourceBundle.mockResolvedValue(sourceOf('gen-6', 'motion', { mediaType: 'image', url: look }));
        const motion = await open(remix('motion', 'gen-6'));
        expect(useButtons(motion)).toHaveLength(0);
      });
    });

    // Owner, 2026-11-03: a remix not given its creator's inputs gets an empty box in place of each, named
    // as its prompt names it, to fill with the remixer's own. It used to open with nothing, and the
    // prompt's mentions held Generate as "Unknown element mention".
    describe('a remix’s empty input slots', () => {
      const slotsRemix = { generationId: 'gen-slots', postId: 'post-slots' };
      const sessionKey = creationDraftStorageKey(remixDraftScope('user-123', slotsRemix)!);
      const imageSlotsSource = () => ({
        generation: { id: 'gen-slots', title: 'Counter', prompt: 'Place @product on a marble counter', category: 'image', model: 'nano-banana-2' },
        result: null,
        inputs: { image: { elements: [] } },
        inputSlots: [
          { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
          { id: 'slot-2', kind: 'image', role: 'reference_image', handle: null, name: 'Reference image 2' },
        ],
        workflowSettings: { model: 'nano-banana-2' },
        restoreIssues: [],
      });
      const slotBoxes = (tree: renderer.ReactTestRenderer, id: string) => tree.root.findAll((node) => (
        String(node.type) === 'pressable' && node.props.testID === `remix-input-slot-${id}`
      ));
      const sentRun = () => authState.api.startGeneration.mock.calls[0][0] as { prompt: string; inputs: Array<Record<string, unknown>> };
      const openImageRemix = async () => {
        // A catalog whose model publishes its slots, as production's does: what the run sends is read from them.
        catalogState.catalog = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14)]);
        authState.api.getRemixSourceBundle.mockResolvedValue(imageSlotsSource());
        return open(<MediaCreationScreen initialTool="image" remixSource={slotsRemix} />);
      };

      it('draws an empty box for each picture the creator kept, holds Generate on its mention, and fills it with the remixer’s own', async () => {
        authState.api.startGeneration.mockResolvedValue(started('pred-slots'));
        const tree = await openImageRemix();

        // Each box is titled as the prompt names it, or else by its name, and says what it takes.
        const rail = tree.root.findByProps({ testID: 'image-reference-rail' });
        expect(collectText(rail.findByProps({ testID: 'remix-input-slot-slot-1' }))).toEqual(['@product', 'Add your image']);
        expect(collectText(rail.findByProps({ testID: 'remix-input-slot-slot-2' }))).toEqual(['Reference image 2', 'Add your image']);
        expect(text(tree)).toContain('The creator kept 2 inputs to themselves. Add your own in the empty boxes.');
        // No restore failed, so nothing offers to retry one.
        expect(hasLabel(tree.root, 'Retry restore')).toBe(false);
        expect(blocker(tree)).toBe('Add your own for @product in its box, or take @product out of the prompt.');
        expect(text(tree)).not.toContain('Unknown element mention');
        expect(findPressableByLabelPrefix(tree.root, 'Generate').props.disabled).toBe(true);

        vi.mocked(pickMedia).mockResolvedValue(pickedImage('IMG_2201.png') as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('IMG_2201.png'));
        await renderer.act(async () => { await labelled(tree.root, 'Add your image for @product').props.onPress(); });
        await settle();

        expect(pickMedia).toHaveBeenCalledWith('image');
        expect(slotBoxes(tree, 'slot-1')).toHaveLength(0);
        // Named for its slot, so the prompt's mention finds it.
        expect(hasLabel(tree.root, 'Open details for product')).toBe(true);
        expect(text(tree)).toContain('The creator kept 1 input to themselves. Add your own in the empty box.');
        expect(text(tree)).not.toContain('Add your own for @product');

        await pressGenerate(tree);
        expect(sentRun().prompt).toBe('Place @product on a marble counter');
        expect(sentRun().inputs).toEqual([
          expect.objectContaining({ slot: 'imageReferences', handle: '@product', url: 'https://cdn.example.com/IMG_2201.png' }),
        ]);
        // Neither the run nor any price asked for it carries a slot.
        const asked = JSON.stringify([sentRun(), ...authState.api.quoteGenerationModel.mock.calls.map(([body]) => body)]);
        expect(asked).not.toMatch(/slot-\d|Reference image 2|inputSlots/);
      });

      it('keeps the boxes still to fill with the session, and draws them again on a resume without reading the source', async () => {
        const first = await openImageRemix();
        vi.mocked(pickMedia).mockResolvedValue(pickedImage('bottle.png') as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('bottle.png'));
        await renderer.act(async () => { await labelled(first.root, 'Add your image for @product').props.onPress(); });
        await settle();

        const saved = JSON.parse(memory.get(sessionKey) ?? 'null');
        expect(saved).toMatchObject({ remixRestored: true });
        expect(saved.image.inputSlots).toEqual([{ id: 'slot-2', kind: 'image', role: 'reference_image', handle: null, name: 'Reference image 2' }]);
        // The fill is the remixer's, so a restore read again keeps it.
        expect(saved.remixEditedKeys.image).toEqual(expect.arrayContaining(['references', 'inputSlots']));
        first.unmount();

        authState.api.getRemixSourceBundle.mockClear();
        const resumed = await open(<MediaCreationScreen initialTool="image" remixSource={slotsRemix} />);
        expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
        expect(slotBoxes(resumed, 'slot-1')).toHaveLength(0);
        expect(slotBoxes(resumed, 'slot-2')).toHaveLength(1);
        expect(hasLabel(resumed.root, 'Open details for product')).toBe(true);
        expect(text(resumed)).toContain('The creator kept 1 input to themselves. Add your own in the empty box.');
      });

      it('draws a Kling 3.0 remix’s kept frame on its own box and its clip on the rail, and sends the clip under the handle its prompt names', async () => {
        catalogState.catalog = parityCatalog([parityKlingVideo()]);
        authState.api.getRemixSourceBundle.mockResolvedValue({
          generation: { id: 'gen-slots', title: 'Dance', prompt: 'Open on the door, then @dance spins', category: 'video', model: 'kling-3.0-video' },
          result: null,
          inputs: { video: { referenceMode: 'frames', startFrame: null, endFrame: null, elements: [], referenceVideos: [], referenceAudios: [] } },
          inputSlots: [
            { id: 'slot-1', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' },
            { id: 'slot-2', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
          ],
          workflowSettings: { model: 'kling-3.0-video', referenceMode: 'frames', duration: 5 },
          restoreIssues: [],
        });
        authState.api.startGeneration.mockResolvedValue(started('pred-dance'));
        const tree = await open(<MediaCreationScreen initialTool="video" remixSource={slotsRemix} />);

        expect(collectText(tree.root.findByProps({ testID: 'video-start-frame-slot' }))).toEqual(['Start frame', 'Add your image']);
        const rail = tree.root.findByProps({ testID: 'video-reusable-reference-rail' });
        expect(collectText(rail.findByProps({ testID: 'remix-input-slot-slot-2' }))).toEqual(['@dance', 'Add your video']);
        expect(text(tree)).toContain('The creator kept 2 inputs to themselves. Add your own in the empty boxes.');
        expect(blocker(tree)).toBe('Add your own for @dance in its box, or take @dance out of the prompt.');

        vi.mocked(pickMedia).mockResolvedValueOnce({ uri: 'file:///move.mp4', fileName: 'move.mp4', mimeType: 'video/mp4', fileSize: 4096, duration: 4000 } as never);
        vi.mocked(uploadPickedMedia).mockResolvedValueOnce(uploaded('move.mp4', { mimeType: 'video/mp4', kind: 'video', durationSeconds: 4 }));
        await renderer.act(async () => { await labelled(tree.root, 'Add your video for @dance').props.onPress(); });
        await settle();
        expect(pickMedia).toHaveBeenLastCalledWith('video');
        expect(slotBoxes(tree, 'slot-2')).toHaveLength(0);
        expect(hasLabel(tree.root, 'Open details for dance')).toBe(true);

        // The frame's own box takes the frame the creator kept.
        vi.mocked(pickMedia).mockResolvedValueOnce(pickedImage('door.png') as never);
        vi.mocked(uploadPickedMedia).mockResolvedValueOnce(uploaded('door.png'));
        await renderer.act(async () => { await labelled(tree.root, 'Add start frame').props.onPress(); });
        await settle();
        expect(pickMedia).toHaveBeenLastCalledWith('image');
        expect(text(tree)).not.toContain('The creator kept');

        await pressGenerate(tree);
        expect(sentRun().prompt).toBe('Open on the door, then @dance spins');
        expect(sentRun().inputs).toEqual([
          expect.objectContaining({ slot: 'startFrame', url: 'https://cdn.example.com/door.png' }),
          expect.objectContaining({ slot: 'videoElements', handle: '@dance', url: 'https://cdn.example.com/move.mp4', durationSeconds: 4 }),
        ]);
      });

      it('draws a kept subject among the subjects, and makes the pictures picked for it the subject its prompt names', async () => {
        catalogState.catalog = parityCatalog([parityKlingO3()]);
        authState.api.getRemixSourceBundle.mockResolvedValue({
          generation: { id: 'gen-slots', title: 'Maya', prompt: '@maya walks into the rain', category: 'video', model: 'kling-o3' },
          result: null,
          inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [], referenceVideos: [], referenceAudios: [] } },
          inputSlots: [{ id: 'slot-1', kind: 'image', role: 'subject', handle: '@maya', name: 'Subject 1' }],
          workflowSettings: { model: 'kling-o3' },
          restoreIssues: [],
        });
        const tree = await open(<MediaCreationScreen initialTool="video" remixSource={slotsRemix} />);
        const group = tree.root.findByProps({ testID: 'video-subjects-group' });
        expect(collectText(group.findByProps({ testID: 'remix-input-slot-slot-1' }))).toEqual(['@maya', 'Add your pictures']);

        vi.mocked(pickMediaList).mockResolvedValue([pickedImage('maya-front.png'), pickedImage('maya-side.png')] as never);
        vi.mocked(uploadPickedMedia).mockImplementation(async (uri) => uploaded(uri.replace('file:///', '')));
        await renderer.act(async () => { await labelled(tree.root, 'Add your pictures for @maya').props.onPress(); });
        await settle();
        expect(pickMediaList).toHaveBeenCalledWith('image', { allowsMultipleSelection: true });
        expect(slotBoxes(tree, 'slot-1')).toHaveLength(0);
        expect(hasLabel(tree.root, 'Open details for maya, @maya')).toBe(true);
        expect(text(tree)).not.toContain('Add your own for @maya');
      });

      it('draws a motion remix’s kept character and clip on their own boxes, and fills the character', async () => {
        authState.api.getRemixSourceBundle.mockResolvedValue({
          generation: { id: 'gen-slots', title: 'Moves', prompt: '', category: 'video', model: 'kling-3.0' },
          result: null,
          inputs: {},
          inputSlots: [
            { id: 'slot-1', kind: 'image', role: 'character_image', handle: null, name: 'Character image' },
            { id: 'slot-2', kind: 'video', role: 'motion_reference_video', handle: null, name: 'Motion video' },
          ],
          workflowSettings: { model: 'kling-3.0' },
          restoreIssues: [],
        });
        const tree = await open(<MediaCreationScreen initialTool="motion" remixSource={slotsRemix} />);
        expect(collectText(tree.root.findByProps({ testID: 'motion-character-slot' }))).toEqual(['Character image', 'Add your image']);
        expect(collectText(tree.root.findByProps({ testID: 'motion-video-slot' }))).toEqual(['Motion video', 'Add your video']);
        expect(text(tree)).toContain('The creator kept 2 inputs to themselves. Add your own in the empty boxes.');

        vi.mocked(pickMedia).mockResolvedValue(pickedImage('me.png') as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('me.png'));
        await renderer.act(async () => { await labelled(tree.root, 'Add character image').props.onPress(); });
        await settle();
        expect(pickMedia).toHaveBeenCalledWith('image');
        expect(hasLabel(tree.root, 'Open details for Character image')).toBe(true);
        expect(text(tree)).toContain('The creator kept 1 input to themselves. Add your own in the empty box.');
      });

      // Three edges of 2026-11-03: Enhance could rewrite a box's @handle out of the prompt; a model with
      // no place for a box hid it and read its mention as an unknown one; and the boxes' notice could not
      // be put away while a box nobody mentions stayed empty.
      it('has Enhance keep an empty box’s handle, polishing around the sentence that names it', async () => {
        authState.api.enhancePrompt.mockResolvedValue({ enhancedPrompt: 'Place @product on a marble counter, glossy reflections.', remainingCredits: 900 });
        const tree = await openImageRemix();

        await renderer.act(async () => { await labelled(tree.root, 'Polish · Fast · 2 credits').props.onPress(); });

        expect(authState.api.enhancePrompt).toHaveBeenCalledWith(expect.objectContaining({
          prompt: 'Place @product on a marble counter',
          context: expect.objectContaining({
            referenceImageCount: 0,
            // Named as its fill will be (`remixSlotFillNaming`), as on the web.
            elementReferences: [{ handle: '@product', displayName: 'product' }],
            elementEnhancementMode: 'append-only',
          }),
        }), expect.objectContaining({ onBalance: expect.any(Function) }));
        expect(JSON.stringify(authState.api.enhancePrompt.mock.calls[0][0])).not.toMatch(/slot-\d|Reference image 2|inputSlots/);
        expect(tree.root.findByProps({ accessibilityLabel: 'Generation prompt' }).props.value).toBe('Place @product on a marble counter, glossy reflections.');
        expect(slotBoxes(tree, 'slot-1')).toHaveLength(1);
      });

      it('says a box the chosen model has no place for waits for a switch back, where it is drawn again beside what was filled', async () => {
        const full = parityCatalog([parityImageModel('nano-banana-2', 'Nano Banana 2.0', 14), parityImageModel('prompt-only', 'Prompt Only', 0)]);
        catalogState.catalog = full;
        catalogState.summaries = full.models;
        authState.api.getRemixSourceBundle.mockResolvedValue(imageSlotsSource());
        const tree = await open(<MediaCreationScreen initialTool="image" remixSource={slotsRemix} />);
        const pickModel = async (displayName: string) => {
          renderer.act(() => { findPressableByLabelPrefix(tree.root, 'Selected model').props.onPress(); });
          await renderer.act(async () => { findPressableByLabelPrefix(tree.root, `${displayName}.`).props.onPress(); });
          await settle();
        };

        await pickModel('Prompt Only');

        expect(slotBoxes(tree, 'slot-1')).toHaveLength(0);
        expect(blocker(tree)).toBe('Prompt Only has no place for @product. Switch back, or take @product out of the prompt.');
        expect(text(tree)).not.toContain('Unknown element mention');
        // No box is drawn here, so the notice of them is not either.
        expect(text(tree)).not.toContain('The creator kept');
        expect(findPressableByLabelPrefix(tree.root, 'Generate').props.disabled).toBe(true);

        await pickModel('Nano Banana 2.0');

        expect(slotBoxes(tree, 'slot-1')).toHaveLength(1);
        expect(slotBoxes(tree, 'slot-2')).toHaveLength(1);
        expect(blocker(tree)).toBe('Add your own for @product in its box, or take @product out of the prompt.');
        expect(text(tree)).toContain('The creator kept 2 inputs to themselves. Add your own in the empty boxes.');

        // A box filled before a switch is the remixer's picture after it: it waits for a model that
        // takes it, and is back on the rail beside the box still empty.
        vi.mocked(pickMedia).mockResolvedValue(pickedImage('backdrop.png') as never);
        vi.mocked(uploadPickedMedia).mockResolvedValue(uploaded('backdrop.png'));
        await renderer.act(async () => { await labelled(tree.root, 'Add your image for Reference image 2').props.onPress(); });
        await settle();
        expect(hasLabel(tree.root, 'Open details for Reference image 2')).toBe(true);
        await pickModel('Prompt Only');
        expect(slotBoxes(tree, 'slot-1')).toHaveLength(0);
        expect(collectText(tree.root.findByProps({ testID: 'standby-references' }))).toContain('Not sent with this run');
        await pickModel('Nano Banana 2.0');
        expect(slotBoxes(tree, 'slot-1')).toHaveLength(1);
        expect(slotBoxes(tree, 'slot-2')).toHaveLength(0);
        expect(hasLabel(tree.root, 'Open details for Reference image 2')).toBe(true);
        expect(text(tree)).toContain('The creator kept 1 input to themselves. Add your own in the empty box.');
      });

      it('puts the boxes’ notice away for the rest of the remix, a resume included, and keeps the boxes', async () => {
        const tree = await openImageRemix();
        expect(text(tree)).toContain('The creator kept 2 inputs to themselves. Add your own in the empty boxes.');

        await renderer.act(async () => { labelled(tree.root, 'Dismiss Remix source').props.onPress(); });
        await settle();

        expect(text(tree)).not.toContain('The creator kept');
        expect(slotBoxes(tree, 'slot-1')).toHaveLength(1);
        expect(slotBoxes(tree, 'slot-2')).toHaveLength(1);
        // The mention still holds the run, in its own words.
        expect(blocker(tree)).toBe('Add your own for @product in its box, or take @product out of the prompt.');
        expect(JSON.parse(memory.get(sessionKey) ?? 'null').image.inputSlotsNoticeDismissed).toBe(true);
        tree.unmount();

        authState.api.getRemixSourceBundle.mockClear();
        const resumed = await open(<MediaCreationScreen initialTool="image" remixSource={slotsRemix} />);
        expect(authState.api.getRemixSourceBundle).not.toHaveBeenCalled();
        expect(slotBoxes(resumed, 'slot-1')).toHaveLength(1);
        expect(text(resumed)).not.toContain('The creator kept');
      });
    });

    describe('sign-in from the creator', () => {
      beforeEach(() => {
        authState.user = null;
        authState.identityUserId = null;
      });

      /** The return sign-in was sent off with. */
      const pushedReturnTo = () => {
        expect(routerState.push).toHaveBeenCalledTimes(1);
        const [{ pathname, params }] = routerState.push.mock.calls[0] as [{ pathname: string; params: { returnTo: string } }];
        expect(pathname).toBe('/join');
        return params.returnTo;
      };
      /** The creator's params once sign-in has gone back to `returnTo`, read as expo-router reads them. */
      const paramsAfterReturn = (returnTo: string) => parseQueryParams(returnTo, { name: 'create/[tool]' });

      // Sign-in goes back by giving the creator these params in place of its own (`router.dismissTo`),
      // so the screen comes back with everything it was opened with, the source row's words too.
      it('returns to this creator with its remix, its row and its prompt', async () => {
        const prompt = 'A dancer & a drum #2 + 100% real \\ one\nline two';
        const tree = await open(
          <MediaCreationScreen
            initialTool="video"
            initialPrompt={prompt}
            guided
            remixSource={{ generationId: 'gen-9', postId: 'post-9', title: 'Night run & co', creatorLabel: '@ana', thumbnailUrl: 'https://cdn.example.com/t.jpg?x=1&y=2' }}
          />,
        );
        await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });

        const returnTo = pushedReturnTo();
        expect(returnTo.split('?')[0]).toBe('/create/video');
        // The sign-in screen goes back to it as it is: its guard leaves it whole.
        expect(normalizeAuthReturnTo(returnTo)).toBe(returnTo);
        expect(paramsAfterReturn(returnTo)).toEqual({
          remix: 'gen-9',
          remixPost: 'post-9',
          sourceTitle: 'Night run & co',
          sourceCreator: '@ana',
          sourceThumbnail: 'https://cdn.example.com/t.jpg?x=1&y=2',
          prompt,
          guided: '1',
        });
      });

      // A creation never posted has no post for the row to read again: its words are all the row has.
      it('returns a remix with no post to its row', async () => {
        const tree = await open(
          <MediaCreationScreen initialTool="video" remixSource={{ generationId: 'gen-9', title: 'Night run', creatorLabel: '@ana' }} />,
        );
        await typePrompt(tree, 'A night run');
        await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });

        expect(paramsAfterReturn(pushedReturnTo())).toEqual({ remix: 'gen-9', sourceTitle: 'Night run', sourceCreator: '@ana' });
      });

      it('returns to the Create tab on the tool it was opened on', async () => {
        const tree = await open(<MediaCreationScreen initialTool="image" insideTab />);
        renderer.act(() => { labelled(tree.root, 'Video').props.onPress(); });
        await typePrompt(tree, 'A dancer turns');
        await renderer.act(async () => { await labelled(tree.root, 'Enhance · Fast · 2 credits').props.onPress(); });

        expect(routerState.push).toHaveBeenCalledWith({ pathname: '/join', params: { returnTo: '/(tabs)/creator?tool=image' } });
      });
    });
  });

});
