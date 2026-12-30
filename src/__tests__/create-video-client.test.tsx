import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import CreateVideoClient from '@/app/create-video/CreateVideoClient';
import { CreatorTemplatesTile } from '@/components/CreatorColumn';
import FeedbackViewport from '@/components/FeedbackViewport';
import { resetFeedbackState } from '@/components/feedback-state';
import { clearGenerationsOnPage, subscribeToGenerationOnPage } from '@/lib/generation-status-client';
import { creatorOpeningFromCatalog, type CreatorOpening, type CreatorOpeningLink } from '@/lib/creator-opening';
import type { CreatorStartPost } from '@/lib/creator-start-posts';
import { VISITOR_DRAFT_OWNER } from '@/lib/creator-visitor-draft';
import { VIDEO_MODELS } from '@/lib/client-generation-models';
import { buildGenerationModelCatalog, type GenerationModelQuoteInput } from '@/lib/generation-model-catalog';
import type { PersistedImageElementRecord, PersistedMediaRecord, PersistedSubjectRecord } from '@/lib/persisted-media';
import { outsideAct } from './fixtures/outside-act';
import { catalogBeforeReferenceHandles } from './fixtures/reference-handles-2026-12-28';
// For "references saved on another model": the registry the page reads, the server's
// catalog and its quote function, and what hands the one to the other in the browser.
import * as clientModels from '@/lib/client-generation-models';
import * as serverCatalog from '@/lib/generation-model-catalog';
import * as catalogClient from '@/lib/generation-model-client';
import type { EnhancerContext } from '@/lib/prompt-enhancer';
import type { RemixResolvedSubject, RemixSourceBundle } from '@/lib/remix-source';
import type { GenerationPaywallPrefill } from '@/lib/generation-paywall';
import { inspectPromptQuality } from '@/lib/prompt-quality';
import { describeProviderFailure } from '@/lib/provider-failure-messages';
// What the start refuses a clip that is too short with, which the page says before Generate.
import { referenceMediaLengthViolation } from '@/lib/provider-input-limits';
import { supabase } from '@/lib/supabase';
import { TemporaryMediaReadUrlError } from '@/lib/temporary-media-upload';
// What the server quotes when it starts a run: for "the price of the run the page sends".
import { buildUnifiedGenerationQuoteInput, parseUnifiedGenerationRequest } from '@/lib/unified-generation-start-service';
import { layoutRoleLines, withLayoutBlock } from '../../ugc-mobile/lib/layout-reference/layout-reference';
import { quoteStandIn } from './fixtures/web-quote-stand-in';
import { priceListStandIn, pricedBy } from './fixtures/quote-prices-stand-in';
import { chooseSetting as chooseAspectRatio, costShown, generateButton, openSettings, queryGenerateButton } from './fixtures/creator-column-bar';
import { advancePastTheHour, expectOpensObject, movePageClock, previewLink, signedStorageLink, storageOpens, storedObjectOf } from './fixtures/signed-storage-links';

// One router for every render: a new object per render restarts effects that read it.
const routerMock = vi.hoisted(() => ({ push: vi.fn() }));
const mockPush = routerMock.push;
const mockUpdateCredits = vi.fn();
const loadCreatorDraftMock = vi.hoisted(() => vi.fn(async (_tool: string, _userId: string): Promise<unknown> => {
  void _tool;
  void _userId;
  return null;
}));
const saveCreatorDraftMock = vi.hoisted(() => vi.fn(async (_tool: string, _userId: string, _draft: unknown): Promise<void> => {
  void _tool;
  void _userId;
  void _draft;
}));
// Whose draft the page keeps, where a test moves it as `useCreatorDraftOwner` would: a sign-up's
// hand-over finishing, another account. Null leaves the hook's own answer.
const draftOwnerOverride = vi.hoisted(() => ({ current: null as { owner: string | null; carriedDraft: boolean; keepsVisitorForm: boolean } | null }));
const purgeLegacyPersistedMediaMock = vi.hoisted(() => vi.fn(async () => undefined));
const setPersistedFileMock = vi.hoisted(() => vi.fn(async (_key: string, _file: File): Promise<void> => {
  void _key;
  void _file;
}));
const getPersistedValueMock = vi.hoisted(() => vi.fn(async (_key: string): Promise<unknown> => {
  void _key;
  return null;
}));
const refreshTemporaryMediaUrlMock = vi.hoisted(() => vi.fn(async (storagePath: string) => `https://signed.example.com/refreshed/${storagePath}`));
// The page's duration reader, as the browser would answer it: a clip is 4.2 seconds long and a track 6.5.
const readDurationMock = vi.hoisted(() => vi.fn(async (source: File | string): Promise<number> => (
  typeof source !== 'string' && source.type.startsWith('audio/') ? 6.5 : 4.2
)));
// Whether a deploy newer than the page is known, and what the page asked the watcher.
const deployState = vi.hoisted(() => ({ newBuildAvailable: false, enabled: [] as boolean[] }));
const generationCatalogRefetchMock = vi.hoisted(() => vi.fn());
const modelCatalogState = vi.hoisted(() => ({
  missingIds: [] as string[],
  error: null as Error | null,
  summaries: [] as Array<{ id: string; kind: string; displayName: string; description: string; badge?: string | null; recommended?: boolean; sortOrder?: number; about?: string }>,
  // Catalog entries a test adds to the hook's five, as the server publishes them.
  extraModels: [] as Array<Record<string, unknown>>,
  // The catalog's default video model, which a page with no draft opens on.
  videoDefault: 'kling-3.0-video',
  revision: 'test-catalog-rev',
  // The hook's own models whose details have not arrived.
  withoutModels: [] as string[],
  // Details ready only once every selected model's have arrived, as the real hook says.
  honestDetails: false,
  // The network has not yet confirmed the revision: the catalog is the browser's stored copy.
  checkingRevision: false,
  // No catalog yet, as on the first paint: the server's HTML and the render that hydrates it.
  withoutCatalog: false,
}));
// What the result's player was last given; it still plays as it does on the page.
const resultVideoPropsMock = vi.hoisted(() => vi.fn());
const temporaryUploadMock = vi.hoisted(() => vi.fn());
// What each Enhance button on the page was last given: its prompt, and what the enhancer is told about the run.
const enhanceButtonPropsMock = vi.hoisted(() => vi.fn((_props: { prompt: string; context?: EnhancerContext }) => {
  void _props;
}));
// The newest callbacks of the Enhance button drawn last, which a button keeping them in a ref answers through.
const mountedEnhanceButton = vi.hoisted(() => ({ current: null as { current: unknown } | null }));
const getPersistedImageElementRecordsMock = vi.hoisted(() => vi.fn(
  async (_key: string): Promise<PersistedImageElementRecord[]> => {
    void _key;
    return [];
  }
));
const setPersistedImageElementRecordsMock = vi.hoisted(() => vi.fn(
  async (_key: string, _elements: PersistedImageElementRecord[]): Promise<void> => {
    void _key;
    void _elements;
  }
));
const getPersistedMediaRecordsMock = vi.hoisted(() => vi.fn(
  async (_key: string): Promise<PersistedMediaRecord[]> => {
    void _key;
    return [];
  }
));
const setPersistedMediaRecordsMock = vi.hoisted(() => vi.fn(
  async (_key: string, _records: PersistedMediaRecord[]): Promise<void> => {
    void _key;
    void _records;
  }
));
const removePersistedMediaMock = vi.hoisted(() => vi.fn(async (_key: string): Promise<void> => {
  void _key;
}));
const getPersistedFileMock = vi.hoisted(() => vi.fn(async (_key: string): Promise<File | null> => {
  void _key;
  return null;
}));
const getPersistedSubjectRecordsMock = vi.hoisted(() => vi.fn(
  async (_key: string): Promise<PersistedSubjectRecord[]> => {
    void _key;
    return [];
  }
));
const setPersistedSubjectRecordsMock = vi.hoisted(() => vi.fn(
  async (_key: string, _subjects: PersistedSubjectRecord[]): Promise<void> => {
    void _key;
    void _subjects;
  }
));
const setPersistedValueMock = vi.hoisted(() => vi.fn(async (_key: string, _value: unknown): Promise<void> => {
  void _key;
  void _value;
}));
const uploadMock = vi.fn(async () => ({ error: null }));
const createSignedUrlMock = vi.fn(async () => ({
  data: { signedUrl: 'https://signed.example.com/uploads/user-1/kling-ref.mp4' },
  error: null,
}));
// next/image needs the Next runtime; a start post's poster is not under test here.
vi.mock('@/components/OptimizedPreviewImage', () => ({
  OptimizedPreviewImage: ({ previewSrc }: { previewSrc: string }) => <span data-testid="poster" data-src={previewSrc} />,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMock,
}));

// The creators' price lists answer from the stand-in: nothing is priced unless a test says so.
// The module's pure helpers stay its own.
vi.mock('@/lib/use-quote-prices', async (importOriginal) => {
  const { quotePricesHookStandIn } = await import('./fixtures/quote-prices-stand-in');
  return { ...await importOriginal<typeof import('@/lib/use-quote-prices')>(), useQuotePrices: quotePricesHookStandIn };
});

vi.mock('@/lib/persisted-creator-draft', () => ({
  loadCreatorDraft: loadCreatorDraftMock,
  saveCreatorDraft: saveCreatorDraftMock,
}));

vi.mock('@/lib/use-creator-draft-owner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/use-creator-draft-owner')>();
  return {
    ...actual,
    useCreatorDraftOwner: (...args: Parameters<typeof actual.useCreatorDraftOwner>) => {
      const answer = actual.useCreatorDraftOwner(...args);
      return draftOwnerOverride.current ?? answer;
    },
  };
});

vi.mock('@/lib/video-metadata-probe', () => ({
  readVideoDurationSeconds: readDurationMock,
}));

vi.mock('@/lib/use-deployment-refresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-deployment-refresh')>()),
  useDeploymentRefresh: (enabled: boolean) => {
    deployState.enabled.push(enabled);
    return { newBuildAvailable: deployState.newBuildAvailable };
  },
}));

// Signed in as user-1 with 10,000 credits, unless a test signs out to use the page as a
// visitor or sets a balance of its own.
const authState = vi.hoisted(() => ({ signedIn: true, signedOut: false, credits: 10_000, token: 'test-token', userId: 'user-1' }));
// The session the browser's auth client holds, which it has before the page does when another
// account signs in from another tab.
const authClient = vi.hoisted(() => ({
  session: { access_token: 'test-token', user: { id: 'user-1' } } as { access_token: string; user: { id: string } } | null,
}));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    credits: authState.signedIn ? authState.credits : null,
    isLoading: false,
    session: authState.signedIn
      ? {
        access_token: authState.token,
        user: { id: authState.userId },
      }
      : null,
    // Whether a sign-out made in this browser ended the session (AuthProvider's `signedOut`).
    signedOut: !authState.signedIn && authState.signedOut,
    updateCredits: mockUpdateCredits,
  }),
}));

vi.mock('@/components/EnhancePromptButton', async () => {
  const { useLayoutEffect, useRef } = await import('react');
  return {
    default: function EnhanceButtonStandIn(props: { prompt: string; context?: EnhancerContext }) {
      const newest = useRef(props);
      useLayoutEffect(() => {
        newest.current = props;
        mountedEnhanceButton.current = newest;
      });
      enhanceButtonPropsMock(props);
      return null;
    },
  };
});

vi.mock('@/components/GenerationResultVideo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/GenerationResultVideo')>();
  const { createElement } = await import('react');
  return {
    default: (props: Parameters<typeof actual.default>[0]) => {
      resultVideoPropsMock(props);
      return createElement(actual.default, props);
    },
  };
});

vi.mock('@/components/PublicShareButton', () => ({
  default: () => null,
}));

vi.mock('@/lib/persisted-media', () => ({
  PERSISTED_MEDIA_KEYS: {
    createVideoStartImage: 'create-video:start-image',
    createVideoEndImage: 'create-video:end-image',
    createVideoElements: 'create-video:elements',
    createVideoReferenceVideos: 'create-video:reference-videos',
    createVideoReferenceAudios: 'create-video:reference-audios',
    createVideoKlingVideoElements: 'create-video:kling-video-elements',
    createVideoKlingSubjects: 'create-video:kling-subjects',
    createVideoSeedanceAssets: 'create-video:seedance-assets',
  },
  getPersistedFile: getPersistedFileMock,
  getPersistedImageElementRecords: getPersistedImageElementRecordsMock,
  getPersistedMediaRecords: getPersistedMediaRecordsMock,
  // Hydration loads every persisted slot in one Promise.all, so a missing mock
  // here rejects the whole load and silently disables ALL draft restoration.
  getPersistedSubjectRecords: getPersistedSubjectRecordsMock,
  getPersistedValue: getPersistedValueMock,
  // The keys of persisted-media.ts: every key is saved under its account.
  scopedPersistedMediaKey: (key: string, userId: string) => `${key}:${userId}`,
  purgeLegacyPersistedMedia: purgeLegacyPersistedMediaMock,
  removePersistedMedia: removePersistedMediaMock,
  setPersistedFile: setPersistedFileMock,
  setPersistedImageElementRecords: setPersistedImageElementRecordsMock,
  setPersistedMediaRecords: setPersistedMediaRecordsMock,
  setPersistedSubjectRecords: setPersistedSubjectRecordsMock,
  setPersistedValue: setPersistedValueMock,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({
        data: {
          session: authClient.session,
        },
      })),
      getUser: vi.fn(async () => ({
        data: {
          user: { id: 'user-1' },
        },
      })),
    },
    // Production refuses the browser a run's prompt, cost and model (42501): the page asks the API.
    from: vi.fn((table: string) => {
      throw new Error(`The page read ${table} from the browser.`);
    }),
    storage: {
      from: vi.fn(() => ({
        upload: uploadMock,
        createSignedUrl: createSignedUrlMock,
      })),
    },
  },
}));

vi.mock('@/lib/temporary-media-upload', async () => {
  const actual = await vi.importActual<typeof import('@/lib/temporary-media-upload')>('@/lib/temporary-media-upload');
  return {
    ...actual,
    uploadMediaToTemporaryStorage: temporaryUploadMock,
    refreshTemporaryMediaUrl: refreshTemporaryMediaUrlMock,
  };
});

vi.mock('@/lib/generation-model-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/generation-model-client')>('@/lib/generation-model-client');
  const { quoteHookStandIn } = await import('./fixtures/web-quote-stand-in');
  return {
    ...actual,
    useWebGenerationModelCatalog: (options: { selectedIds?: string[] } = {}) => {
      const catalog = {
        revision: modelCatalogState.revision,
        schemaVersion: 1,
        defaults: { image: 'nano-banana-2', video: modelCatalogState.videoDefault, motion: 'kling-3.0' },
        models: [
          {
            id: 'kling-3.0-video',
            kind: 'video',
            displayName: 'Kling 3.0 Cinematic',
            description: 'Test video model',
            controls: [],
            capabilities: {},
            inputs: {},
          },
          {
            id: 'kling-o3',
            kind: 'video',
            displayName: 'Kling O3',
            description: 'Test omni video model',
            controls: [],
            capabilities: {},
            inputs: {},
          },
          {
            id: 'seedance-1.5-pro',
            kind: 'video',
            displayName: 'Seedance 1.5 Pro',
            description: 'Test element-capable video model',
            controls: [],
            capabilities: {},
            inputs: {},
          },
          {
            id: 'seedance-2-5',
            kind: 'video',
            displayName: 'Seedance 2.5',
            description: 'Test multimodal video model',
            controls: [],
            capabilities: {},
            inputs: {},
          },
          {
            id: 'wan-2.7',
            kind: 'video',
            displayName: 'Wan 2.7',
            description: 'Test frame-and-reference combining model',
            controls: [],
            capabilities: {},
            inputs: {},
          },
          ...modelCatalogState.extraModels,
        ].filter((model, index, all) => !modelCatalogState.withoutModels.includes(String(model.id))
          // A test's own entry stands in for the hook's of the same id.
          && all.map((other) => other.id).lastIndexOf(model.id) === index),
      };
      if (modelCatalogState.withoutCatalog) {
        return {
          summaries: [], missingIds: [], isLoadingModels: false, detailsReady: false, catalog: null, error: modelCatalogState.error,
          isLoading: true, isCheckingRevision: false, revision: null, refetch: generationCatalogRefetchMock,
        };
      }
      return {
        summaries: modelCatalogState.summaries, missingIds: modelCatalogState.missingIds, isLoadingModels: false,
        detailsReady: !modelCatalogState.honestDetails
          || (options.selectedIds ?? []).every((id) => catalog.models.some((model) => model.id === id)),
        catalog,
        error: modelCatalogState.error,
        isLoading: false,
        isCheckingRevision: modelCatalogState.checkingRevision,
        revision: modelCatalogState.revision,
        refetch: generationCatalogRefetchMock,
      };
    },
    // Unless a test says otherwise, 12 credits, ready, and the price of the very request the page asked.
    useWebGenerationModelQuote: quoteHookStandIn(actual.WebCatalogRequestError),
  };
});

/**
 * Has the page read the catalog as it was published before release reference-handles-20261228, until the
 * test ends: no model's plain clips or tracks take a name there, which is also what a rollback leaves.
 */
function readCatalogBeforeReferenceHandles() {
  const registry = clientModels.VIDEO_MODELS as unknown as Record<string, Record<string, unknown>>;
  const builtInTable = { ...registry };
  const catalog = catalogBeforeReferenceHandles(serverCatalog.buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }));
  catalogClient.applyGenerationModelCatalogToRegistries(catalog, { image: {}, video: registry, motion: {} });
  onTestFinished(() => {
    for (const id of Object.keys(registry)) delete registry[id];
    Object.assign(registry, builtInTable);
  });
}

const videoModelSummaries = [
  { id: 'kling-3.0-video', kind: 'video', displayName: 'Kling 3.0 Cinematic', description: 'Test video model' },
  { id: 'seedance-1.5-pro', kind: 'video', displayName: 'Seedance 1.5 Pro', description: 'Test element-capable video model' },
];

/** The inputs' switch (the artboard Inputs): picks a side, as a creator presses it. */
/** Remove asks first, as the app's: the yes in the page's own question. */
async function confirmRemoval() {
  const dialog = await screen.findByRole('alertdialog', { name: /^Remove / });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
}

async function chooseInputs(side: 'Frames' | 'References') {
  fireEvent.click(await screen.findByRole('radio', { name: side }));
}

function chooseModel(container: HTMLElement, displayName: string) {
  const picker = container.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');
  expect(picker).not.toBeNull();
  fireEvent.click(picker!);
  fireEvent.click(screen.getByRole('option', { name: new RegExp(displayName) }));
}

/** The "@" panel under a shot prompt, or null while it is shut. */
function shotMentionPanel(shot = 1) {
  // The "@" menu stands right after the shot's prompt box, drawn over what follows it.
  const beside = screen.getByPlaceholderText(`Describe shot ${shot}...`).nextElementSibling;
  return beside?.hasAttribute('data-mention-menu') ? beside as HTMLElement : null;
}

/** The main prompt's "@" menu, drawn in the prompt's card, or null while it is shut. */
function promptMentionMenu() {
  return document.getElementById('create-video-prompt')?.parentElement?.querySelector<HTMLElement>(':scope > [data-mention-menu]') ?? null;
}

/** What that menu says and offers: its title and count, each @handle to pick, and its line when it has none. */
function shotMentionPanelState(shot = 1) {
  const panel = shotMentionPanel(shot);
  if (!panel) {
    return null;
  }

  const [title, count, empty] = Array.from(panel.querySelectorAll('p')).map((line) => line.textContent?.trim() ?? '');
  return {
    title,
    count,
    offers: Array.from(panel.querySelectorAll('[role="option"]')).map((option) => (
      Array.from(option.querySelectorAll('span')).map((span) => span.textContent ?? '').find((text) => text.startsWith('@')) ?? ''
    )),
    empty: empty ?? null,
  };
}

/**
 * The run panel's line when Generate refuses a prompt for a mention, as one
 * sentence. A handle in it stands in a box of its own, so the sentence is the
 * text of the whole line and not of one node.
 */
async function unknownMentionLine() {
  return (await screen.findByText(/^Unknown element mention/)).textContent;
}

/** A shelf post as the page is handed it: a Kling 3.0 run the page prices at 42 (the shelf's quote said 40). */
function startPost(id: string): CreatorStartPost {
  return {
    kind: 'creation',
    id,
    title: 'Kung fu cats',
    tool: 'video',
    posterUrl: `https://cdn.example/${id}.webp`,
    posterThumbhash: null,
    clipUrl: null,
    modelName: 'Kling 3.0 Cinematic',
    price: { kind: 'credits', credits: 40 },
    fitsWelcomeCredits: false,
    badge: null,
    creator: { id: 'creator-1', username: 'fluffy', name: 'Fluffy' },
    makeHref: `/create-video?remix=gen-${id}&remixPost=${id}`,
    remix: { cost: 42 },
    modelId: 'kling-3.0-video',
  };
}

/** How a run's upload goes: for the account signed in (user-1), and stopped if the creator goes. */
const pressedForUser1 = expect.objectContaining({ userId: 'user-1', signal: expect.any(AbortSignal) });

/** What the server answers a start it accepted. */
function startedRunBody(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    predictionId: 'pred-1',
    generationId: 'gen-run-1',
    status: 'processing',
    remainingCredits: 900,
    cost: 12,
    catalogRevision: 'test-catalog-rev',
    modelId: 'kling-3.0-video',
    ...overrides,
  };
}

/**
 * The page's own answers when a test says nothing else: a start is accepted and its
 * run has finished by the first status check.
 */
async function defaultResponse(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (String(input).includes('/api/generations') && init?.method === 'POST') {
    return { ok: true, status: 200, json: async () => startedRunBody() } as Response;
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({
      status: 'succeeded',
      output: 'https://example.com/result.mp4',
      timing: null,
    }),
  } as Response;
}


/** Generate, found by the price its name keeps while its face says why it waits (the column's bar). */
/** The shot mode is a radio group, as the app's segmented control is. */
function chooseMultiShot() {
  fireEvent.click(screen.getByRole('radio', { name: 'Multi-shot' }));
}

describe('CreateVideoClient Kling video elements', () => {
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    authState.signedIn = true;
    authState.signedOut = false;
    authState.credits = 10_000;
    authState.token = 'test-token';
    authState.userId = 'user-1';
    authClient.session = { access_token: 'test-token', user: { id: 'user-1' } };
    priceListStandIn.reset();
    // A start kept from another test would be replayed when the page opens.
    window.sessionStorage.clear();
    deployState.newBuildAvailable = false;
    deployState.enabled = [];
    loadCreatorDraftMock.mockReset();
    loadCreatorDraftMock.mockResolvedValue(null);
    saveCreatorDraftMock.mockClear();
    draftOwnerOverride.current = null;
    purgeLegacyPersistedMediaMock.mockClear();
    setPersistedFileMock.mockClear();
    getPersistedValueMock.mockReset();
    getPersistedValueMock.mockResolvedValue(null);
    refreshTemporaryMediaUrlMock.mockReset();
    refreshTemporaryMediaUrlMock.mockImplementation(async (storagePath: string) => `https://signed.example.com/refreshed/${storagePath}`);
    readDurationMock.mockReset();
    mockPush.mockClear();
    mockUpdateCredits.mockClear();
    generationCatalogRefetchMock.mockClear();
    quoteStandIn.reset(12);
    enhanceButtonPropsMock.mockClear();
    modelCatalogState.missingIds = [];
    modelCatalogState.error = null;
    modelCatalogState.summaries = [];
    modelCatalogState.extraModels = [];
    modelCatalogState.videoDefault = 'kling-3.0-video';
    modelCatalogState.revision = 'test-catalog-rev';
    modelCatalogState.withoutModels = [];
    modelCatalogState.honestDetails = false;
    modelCatalogState.checkingRevision = false;
    modelCatalogState.withoutCatalog = false;
    resultVideoPropsMock.mockClear();
    temporaryUploadMock.mockReset();
    temporaryUploadMock.mockImplementation(async (file: File) => ({
      signedUrl: `https://signed.example.com/uploads/user-1/${file.name}`,
      storagePath: `uploads/user-1/${file.name}`,
    }));
    uploadMock.mockClear();
    createSignedUrlMock.mockClear();
    getPersistedImageElementRecordsMock.mockReset();
    getPersistedImageElementRecordsMock.mockResolvedValue([]);
    getPersistedFileMock.mockReset();
    getPersistedFileMock.mockResolvedValue(null);
    removePersistedMediaMock.mockClear();
    setPersistedImageElementRecordsMock.mockClear();
    getPersistedMediaRecordsMock.mockReset();
    getPersistedMediaRecordsMock.mockResolvedValue([]);
    setPersistedMediaRecordsMock.mockClear();
    getPersistedSubjectRecordsMock.mockReset();
    getPersistedSubjectRecordsMock.mockResolvedValue([]);
    setPersistedSubjectRecordsMock.mockClear();
    setPersistedValueMock.mockClear();

    let objectUrlSequence = 0;
    URL.createObjectURL = vi.fn((value: Blob) => {
      objectUrlSequence += 1;
      const label = value instanceof File ? value.name : 'media';
      return `blob:${label}:${objectUrlSequence}`;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn() as typeof URL.revokeObjectURL;

    fetchMock = vi.fn(defaultResponse);
    vi.stubGlobal('fetch', fetchMock);
    // The app's questions are drawn by the root layout's viewport (the inputs' switch asks one).
    render(<FeedbackViewport />);
  });

  afterEach(() => {
    resetFeedbackState();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  /** The run the page posted to start a generation, or undefined when it posted none. */
  function postedRun() {
    const call = fetchMock.mock.calls.find(([input, init]) => (
      String(input).includes('/api/generations') && init?.method === 'POST'
    ));
    return call ? JSON.parse(String(call[1]?.body)) : undefined;
  }

  /** The page's look, as it opens, for a run of its own already at work. */
  function activeRunReads() {
    return fetchMock.mock.calls.filter(([input]) => String(input).startsWith('/api/generations/active'));
  }

  /** Answers the page's remix request with this bundle, and every other request as the page's own answers do. */
  /**
   * The remix source answers `bundle`: after `hold` settles, refusing `refusedToken` (401) as one expired, and
   * the first reads with `failures` in turn (a status and body, or an Error the fetch throws: the network).
   * `bundle` may be a function: each read then answers it as it is then (links signed as it answers).
   */
  function stubRemix(bundle: RemixSourceBundle | (() => RemixSourceBundle), { hold = null, refusedToken = null, failures = [] }: {
    hold?: Promise<unknown> | null;
    refusedToken?: string | null;
    failures?: Array<{ status: number; body: unknown } | Error>;
  } = {}) {
    const failedReads = [...failures];
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes('/api/remix-source')) return defaultResponse(input, init);
      if (hold) await hold;
      const failure = failedReads.shift();
      if (failure instanceof Error) throw failure;
      if (failure) return { ok: false, status: failure.status, json: async () => failure.body } as Response;
      const answer = typeof bundle === 'function' ? bundle() : bundle;
      return (init?.headers as Record<string, string> | undefined)?.Authorization === `Bearer ${refusedToken}`
        ? { ok: false, status: 401, json: async () => ({ error: 'Unauthorized' }) } as Response
        : { ok: true, status: 200, json: async () => answer } as Response;
    });
  }

  function remixReads() {
    return fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/remix-source'));
  }

  /** What the Enhance button of one shot was last given. */
  function shotEnhanceButton(shotIndex: number) {
    return enhanceButtonPropsMock.mock.calls
      .map(([props]) => props)
      .filter((props) => props.context?.shotIndex === shotIndex)
      .at(-1);
  }

  it('puts the Templates tile beside Enhance', async () => {
    const lastLeading = () => (enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { leading?: React.ReactNode } | undefined)?.leading;
    render(<CreateVideoClient prefill={{}} />);
    await waitFor(() => expect(enhanceButtonPropsMock).toHaveBeenCalled());
    expect((lastLeading() as React.ReactElement | undefined)?.type).toBe(CreatorTemplatesTile);
  });

  // The server keeps a motion run out of the video creator's (creator-active-run-service).
  it('asks the API for a video run at work as it opens, with the session\'s token', async () => {
    render(<CreateVideoClient prefill={{}} />);

    await waitFor(() => expect(activeRunReads()).toEqual([
      ['/api/generations/active?tool=video', { headers: { Authorization: 'Bearer test-token' }, signal: expect.any(AbortSignal) }],
    ]));
  });

  it('sends remixPost to the remix-source request so unlocked bundle media can restore', async () => {
    render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([input]) => String(input).includes('/api/remix-source'))
      ).toBe(true);
    });

    const remixCall = fetchMock.mock.calls.find(([input]) =>
      String(input).includes('/api/remix-source')
    );
    const url = new URL(String(remixCall![0]), 'https://magicbooklet.test');
    expect(url.searchParams.get('id')).toBe('gen-1');
    // Without postId the server cannot reach loadGenerationRecipeRemixInputMediaByPostId,
    // so a viewer who unlocked the bundle silently gets no restored media.
    expect(url.searchParams.get('postId')).toBe('post-1');
  });

  it("shows the remix's original in its notice, opening it in the page's own preview", async () => {
    const bundle: RemixSourceBundle = {
      generation: { id: 'gen-1', title: 'Rooftop', prompt: 'A dancer on a rooftop at dusk', category: 'video', model: 'seedance-2-5' },
      result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
      inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [] } },
      workflowSettings: { model: 'seedance-2-5' },
      restoreIssues: [],
    };
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => ({
      ok: true,
      json: async () => (String(input).includes('/api/remix-source')
        ? bundle
        : { status: 'succeeded', output: 'https://example.com/result.mp4', timing: null }),
    } as Response));

    render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

    const original = await screen.findByRole('button', { name: 'View original' });
    expect(original.querySelector('video')).toHaveAttribute('src', 'https://example.com/result.mp4#t=0.1');
    fireEvent.click(original);
    expect(await screen.findByRole('heading', { name: 'Original Creation' })).toBeInTheDocument();
  });

  it('restores a remix reference clip and track with their lengths, so the quote can price them', async () => {
    // Seedance 2 prices a run by the length of its reference clip, and the quote refuses a
    // clip that arrives without one ("Reference videos requires duration metadata for every
    // asset"). The source generation keeps each length; the restore used to drop it.
    const bundle: RemixSourceBundle = {
      generation: { id: 'gen-1', title: 'Trending', prompt: 'Swap the dancer for the reference', category: 'video', model: 'seedance-2-5' },
      result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [],
          referenceVideos: [{
            kind: 'video',
            label: 'Video reference 1',
            storagePath: 'generation_inputs/owner-1/gen-1/00-reference_video.mp4',
            sourceGenerationId: 'gen-1',
            url: 'https://signed.example.com/generation_inputs/owner-1/gen-1/00-reference_video.mp4',
            durationSeconds: 12.16,
          }],
          referenceAudios: [{
            kind: 'audio',
            label: 'Audio reference 1',
            storagePath: 'generation_inputs/owner-1/gen-1/01-reference_audio.mp3',
            sourceGenerationId: 'gen-1',
            url: 'https://signed.example.com/generation_inputs/owner-1/gen-1/01-reference_audio.mp3',
            durationSeconds: 7.5,
          }],
        },
      },
      workflowSettings: { model: 'seedance-2-5' },
      restoreIssues: [],
    };
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => ({
      ok: true,
      json: async () => (String(input).includes('/api/remix-source')
        ? bundle
        : { status: 'succeeded', output: 'https://example.com/result.mp4', timing: null }),
    } as Response));

    render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

    await waitFor(() => {
      const request = quoteStandIn.lastRequest();
      expect(request?.modelId).toBe('seedance-2-5');
      expect(request?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [12.16] });
      expect(request?.inputMetadata?.slots?.audioReferences).toEqual({ count: 1, durationsSeconds: [7.5] });
      expect(request?.inputMetadata?.referenceVideoDurationsSeconds).toEqual([12.16]);
    });
  });

  it('keeps active video element URLs alive when a frame changes', async () => {
    const view = render(<CreateVideoClient prefill={{}} />);
    const videoFile = new File(['video-bytes'], 'active-reference.mp4', { type: 'video/mp4' });
    const videoInput = view.container.querySelector(
      'input[accept="video/mp4,video/quicktime,.mp4,.mov"]'
    ) as HTMLInputElement | null;

    expect(videoInput).not.toBeNull();
    fireEvent.change(videoInput!, { target: { files: [videoFile] } });
    await waitFor(() => {
      expect(screen.getAllByText('@video_element_1').length).toBeGreaterThan(0);
    });
    const activeReferenceUrl = vi.mocked(URL.createObjectURL).mock.results[0]?.value;
    expect(activeReferenceUrl).toBe('blob:active-reference.mp4:1');

    const frameInputs = view.container.querySelectorAll<HTMLInputElement>('input[accept="image/*"]');
    expect(frameInputs.length).toBeGreaterThan(0);
    const startFrame = new File(['image-bytes'], 'start-frame.png', { type: 'image/png' });
    fireEvent.change(frameInputs[0], { target: { files: [startFrame] } });

    await waitFor(() => {
      expect(URL.createObjectURL).toHaveBeenCalledWith(startFrame);
    });
    expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(activeReferenceUrl);

    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(activeReferenceUrl);
  });

  it('persists image elements on upload and removal without prompt-rerender rewrites', async () => {
    const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
    await chooseInputs('References');

    const file = new File(['image-bytes'], 'video-element.png', { type: 'image/png' });
    const input = await waitFor(() => {
      const found = view.container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"][multiple]');
      expect(found).not.toBeNull();
      return found;
    });
    fireEvent.change(input!, { target: { files: [file] } });

    await waitFor(() => {
      expect(setPersistedImageElementRecordsMock).toHaveBeenCalledTimes(1);
    });
    expect(setPersistedImageElementRecordsMock.mock.calls[0]?.[1]).toEqual([
      expect.objectContaining({ displayName: 'Element 1', file }),
    ]);

    fireEvent.change(screen.getByPlaceholderText(/describe the seedance 1\.5 pro scene/i), {
      target: { value: 'A product rotates in a bright studio' },
    });
    expect(setPersistedImageElementRecordsMock).toHaveBeenCalledTimes(1);

    await screen.findByAltText('Element 1');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Element 1' }));
    await confirmRemoval();

    await waitFor(() => {
      expect(setPersistedImageElementRecordsMock).toHaveBeenCalledTimes(2);
    });
    expect(setPersistedImageElementRecordsMock.mock.calls[1]?.[1]).toEqual([]);
  });

  it('preserves saved video references and explains a decreased model capacity', async () => {
    getPersistedImageElementRecordsMock.mockResolvedValueOnce(
      Array.from({ length: 3 }, (_, index) => ({
        id: `saved-element-${index + 1}`,
        displayName: `Saved element ${index + 1}`,
        file: new File([`image-${index + 1}`], `saved-element-${index + 1}.png`, { type: 'image/png' }),
      }))
    );

    render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);

    expect(await screen.findByText(/Your references are preserved/)).toBeInTheDocument();
    expect(screen.getByAltText('Saved element 3')).toBeInTheDocument();
    expect(setPersistedImageElementRecordsMock).not.toHaveBeenCalled();
  });

  it('clears the capacity explanation once the extra reference is removed', async () => {
    getPersistedImageElementRecordsMock.mockResolvedValueOnce(
      Array.from({ length: 3 }, (_, index) => ({
        id: `saved-element-${index + 1}`,
        displayName: `Saved element ${index + 1}`,
        file: new File([`image-${index + 1}`], `saved-element-${index + 1}.png`, { type: 'image/png' }),
      }))
    );

    render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
    expect(await screen.findByText(/Your references are preserved/)).toBeInTheDocument();

    expect(screen.getByAltText('Saved element 3')).toBeInTheDocument();
    // The one past the limit says it is kept, not sent: the third, and only it.
    const notSent = screen.getAllByText(/^Not sent: .+ takes 2$/);
    expect(notSent).toHaveLength(1);
    expect(notSent[0]?.closest('li')).toContainElement(screen.getByAltText('Saved element 3'));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Saved element 3' }));
    await confirmRemoval();

    await waitFor(() => {
      expect(screen.queryByAltText('Saved element 3')).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.queryByText(/Your references are preserved/)).not.toBeInTheDocument();
    });
  });

  it('titles a model notice as model settings, not as a remix', async () => {
    modelCatalogState.missingIds = ['kling-3.0-video'];

    render(<CreateVideoClient prefill={{}} />);

    expect(await screen.findByText(/This model is no longer available/)).toBeInTheDocument();
    expect(screen.queryByText('Remixing Community Creation')).not.toBeInTheDocument();
    expect(screen.getByText('Model settings')).toBeInTheDocument();
  });

  it('clears the missing-model notice once another model is chosen', async () => {
    modelCatalogState.missingIds = ['kling-3.0-video'];
    modelCatalogState.summaries = videoModelSummaries;
    const view = render(<CreateVideoClient prefill={{}} />);
    expect(await screen.findByText(/This model is no longer available/)).toBeInTheDocument();

    chooseModel(view.container, 'Seedance 1.5 Pro');

    await waitFor(() => {
      expect(screen.queryByText(/This model is no longer available/)).not.toBeInTheDocument();
    });
  });

  it('clears the load-error notice once the model list loads again', async () => {
    modelCatalogState.error = new Error('Could not load models.');
    const view = render(<CreateVideoClient prefill={{}} />);
    expect(await screen.findByText('Could not load models.')).toBeInTheDocument();

    modelCatalogState.error = null;
    view.rerender(<CreateVideoClient prefill={{}} />);

    await waitFor(() => {
      expect(screen.queryByText('Could not load models.')).not.toBeInTheDocument();
    });
  });

  it('lets the creator dismiss a settings-reset notice', async () => {
    // Veo 3.1 has no "std" mode, so opening it resets Kling's default.
    render(<CreateVideoClient prefill={{ model: 'veo-3.1' }} />);
    expect(await screen.findByText(/Unsupported choices were reset/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss model notice' }));

    await waitFor(() => {
      expect(screen.queryByText(/Unsupported choices were reset/)).not.toBeInTheDocument();
    });
  });

  it('clears a settings-reset notice when the creator picks another model', async () => {
    modelCatalogState.summaries = videoModelSummaries;
    const view = render(<CreateVideoClient prefill={{ model: 'veo-3.1' }} />);
    expect(await screen.findByText(/Unsupported choices were reset/)).toBeInTheDocument();

    chooseModel(view.container, 'Seedance 1.5 Pro');

    await waitFor(() => {
      expect(screen.queryByText(/Unsupported choices were reset/)).not.toBeInTheDocument();
    });
  });

  it('keeps the Kling video elements panel visible in single-shot and multi-shot modes', async () => {
    render(<CreateVideoClient prefill={{}} />);

    expect(await screen.findByText('Kling video elements')).toBeInTheDocument();

    chooseMultiShot();

    expect(screen.getByText('Kling video elements')).toBeInTheDocument();
  });

  it('restores persisted named subjects on load', async () => {
    getPersistedSubjectRecordsMock.mockResolvedValueOnce([{
      id: 'subject-1',
      displayName: 'Hero creator',
      images: [
        { id: 'image-1', file: new File(['front'], 'front.png', { type: 'image/png' }) },
        { id: 'image-2', file: new File(['side'], 'side.png', { type: 'image/png' }) },
      ],
    }]);

    render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);

    expect(await screen.findByDisplayValue('Hero creator')).toBeInTheDocument();
    expect(screen.getByText('2/4 images')).toBeInTheDocument();
    // This subject was saved before handles were kept, so its handle is built from its name.
    expect(screen.getAllByText('@hero_creator').length).toBeGreaterThan(0);
    // Loading writes nothing back: the record gets its handle when the creator next changes a subject.
    expect(setPersistedSubjectRecordsMock).not.toHaveBeenCalled();
  });

  it('shows the named-subjects editor only for Kling O3 and enforces the image range', async () => {
    render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);

    expect(await screen.findByText('Named subjects')).toBeInTheDocument();

    fireEvent.click(screen.getByText('Add subject'));
    expect(screen.getByPlaceholderText('Subject name')).toHaveValue('Subject 1');
    // One subject with zero images is below the 2-image floor.
    expect(screen.getByText(/add at least 2/i)).toBeInTheDocument();
    // The handle chip is derived from the display name for @mentions.
    expect(screen.getAllByText('@subject_1').length).toBeGreaterThan(0);
  });

  it('opens Seedance 2.5 on frames and offers every reference slot under References', async () => {
    // The reported bug behind the old layout: the model publishes video and audio reference
    // slots the page never rendered. They are one press away now, behind the switch.
    render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);

    expect(await screen.findByRole('radio', { name: 'Frames' })).toBeChecked();
    expect(screen.getByRole('radiogroup', { name: 'Start from frames or references' })).toBeInTheDocument();
    // Each frame's file field says which frame it adds.
    expect(screen.getByLabelText('Add a start image')).toHaveAttribute('id', 'video-start-frame-input');
    expect(screen.getByLabelText('Add an end image')).toHaveAttribute('id', 'video-end-frame-input');
    expect(screen.getByRole('heading', { name: /^Start image/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /^End image/ })).toBeInTheDocument();
    expect(screen.getByText('Optional. Set a first and last image, or switch to References to bring in people and products by name.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Reference videos' })).toBeNull();
    // The locked card and its notes are gone.
    expect(screen.queryByText(/cannot combine|takes either frames or references/i)).toBeNull();

    await chooseInputs('References');

    expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
    // A box for each kind it takes, each with its count.
    expect(screen.getByRole('button', { name: 'Add images, 0 of 30' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Add video, 0 of \d+$/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Add audio, 0 of \d+$/ })).toBeInTheDocument();
    expect(screen.getByText('Type @ in the prompt, or tap a handle, to use a reference.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Start image/ })).toBeNull();
  });

  it('shows the references of a draft that holds a frame too, and says the run leaves the frame out', async () => {
    // A draft from before the switch can hold both. The run sends the references, so the card
    // shows them and names the frame it leaves out, with a way to take it off.
    const startFrame = new File(['frame-bytes'], 'start.png', { type: 'image/png' });
    getPersistedFileMock.mockImplementation(async (key: string) => (
      key === 'create-video:start-image:user-1' ? startFrame : null
    ));
    getPersistedImageElementRecordsMock.mockResolvedValue([
      { id: 'element-1', displayName: 'Hero', handle: '@Hero', file: new File(['ref'], 'hero.png', { type: 'image/png' }), source: 'upload' },
    ] as never);

    render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);

    expect(await screen.findByText('Your start image is kept for Frames. This run uses your references and leaves it out.')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();

    const remove = screen.getByRole('button', { name: 'Remove the start image' });
    remove.focus();
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByText(/is kept for Frames/)).toBeNull());
    expect(removePersistedMediaMock).toHaveBeenCalledWith('create-video:start-image:user-1');
    // The notice went with the focus in it: the focus goes to the switch, on the side shown.
    await waitFor(() => expect(screen.getByRole('radio', { name: 'References' })).toHaveFocus());
  });

  it('keeps Wan 2.7’s start image under References, beside its references', async () => {
    // wan/2-7-r2v takes `first_frame` beside `reference_image` and `reference_video`.
    const view = render(<CreateVideoClient prefill={{ model: 'wan-2.7' }} />);
    fireEvent.change(await waitFor(() => view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!), {
      target: { files: [new File(['frame-bytes'], 'start.png', { type: 'image/png' })] },
    });
    await screen.findByAltText('Start image');

    // Nothing to clear: the start image stays, and no question is asked.
    await chooseInputs('References');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
    expect(screen.getByAltText('Start image')).toBeInTheDocument();
    expect(screen.getByText('Wan 2.7 can start from it, with your references.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^End image/ })).toBeNull();
  });

  /**
   * The inputs as one choice, frames or references (the artboard Inputs, PR 4 of the creator
   * redesign; the owner's answers of 2026-10-29): a switch that would clear something asks
   * first, and its yes brings along what the other side can take; "@" is offered only while
   * References is on; a remix's references can be replaced in place.
   */
  describe('the inputs, frames or references', () => {
    const picture = (name: string) => new File([name], `${name}.png`, { type: 'image/png' });
    const promptField = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);

    async function attachFrame(container: HTMLElement, frame: 'start' | 'end', file: File) {
      const field = await waitFor(() => {
        const found = container.querySelector<HTMLInputElement>(`#video-${frame}-frame-input`);
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.change(field, { target: { files: [file] } });
      await screen.findByAltText(frame === 'start' ? 'Start image' : 'End image');
    }
    const attachStart = (container: HTMLElement, file: File) => attachFrame(container, 'start', file);

    async function attachPictures(container: HTMLElement, files: File[]) {
      const field = await waitFor(() => {
        const found = container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"][multiple]');
        expect(found).not.toBeNull();
        return found!;
      });
      fireEvent.change(field, { target: { files } });
      await waitFor(() => expect(screen.getAllByPlaceholderText('Rename element')).toHaveLength(files.length));
    }

    /** The question a switch asks; the page beneath it is inert, so its radios are read hidden. */
    async function question(name: string) {
      return screen.findByRole('alertdialog', { name });
    }

    it('asks before a switch to references clears the start image, and Keep frames keeps it', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await attachStart(view.container, new File(['frame'], 'start.jpg', { type: 'image/jpeg' }));

      await chooseInputs('References');

      const dialog = await question('Switch to references?');
      expect(dialog).toHaveAccessibleDescription('Seedance 2.5 takes frames or references, not both. Your start image can come with you as a reference.');
      // The safe answer takes the focus, so Enter never clears by accident.
      await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Keep frames' })).toHaveFocus());
      // Nothing is lost on this yes, so it is the plain primary action.
      expect(within(dialog).getByRole('button', { name: 'Move start.jpg to references' })).toHaveClass('ui-button-primary');
      // Until it is answered the switch stays on frames.
      expect(screen.getByRole('radio', { name: 'Frames', hidden: true })).toBeChecked();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Keep frames' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked();
      expect(screen.getByAltText('Start image')).toBeInTheDocument();
      // The focus goes back to the switch, on the side shown.
      await waitFor(() => expect(screen.getByRole('radio', { name: 'Frames' })).toHaveFocus());
    });

    // The page reads its saved files as it opens, and a browser slow to open their store answers after
    // the first pick: with the picture saved before it, or, since the pick is saved at once, with the
    // pick itself. Either took the pick's place, and the new preview's address took down the question
    // asked about it (`creator-inputs.spec.ts` on CI, 2026-12-22).
    describe('while the saved files are still being read', () => {
      type Frame = 'start' | 'end';
      const frameName = { start: 'Start image', end: 'End image' };

      /** Holds the read of a saved frame; the answer is given by calling what it returns. */
      function holdSavedFrame(frame: Frame) {
        let answer: (file: File) => void = () => undefined;
        const read = new Promise<File>((resolve) => { answer = resolve; });
        getPersistedFileMock.mockImplementation((key: string) => (
          key === `create-video:${frame}-image:user-1` ? read : Promise.resolve(null)
        ));
        return (file: File) => act(async () => {
          answer(file);
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }

      it.each<[Frame, string, string]>([
        ['start', 'the picture saved before it', 'earlier'],
        ['start', 'the pick itself, saved by then', 'start'],
        ['end', 'the picture saved before it', 'earlier'],
        ['end', 'the pick itself, saved by then', 'end'],
      ])('keeps the %s image picked, and its question up, when they bring %s', async (frame, _, saved) => {
        const answerSavedFrame = holdSavedFrame(frame);
        const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        await attachFrame(view.container, frame, picture(frame));
        const preview = screen.getByAltText(frameName[frame]).getAttribute('src');
        await chooseInputs('References');
        const dialog = await question('Switch to references?');

        await answerSavedFrame(picture(saved));

        expect(dialog).toBeInTheDocument();
        expect(screen.getByAltText(frameName[frame])).toHaveAttribute('src', preview);
        expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(preview);
      });

      it.each<[Frame]>([['start'], ['end']])('leaves the %s image off when it was picked and taken off meanwhile', async (frame) => {
        const answerSavedFrame = holdSavedFrame(frame);
        const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        await attachFrame(view.container, frame, picture(frame));
        fireEvent.click(screen.getByRole('button', { name: `Remove ${frameName[frame]}` }));
        await waitFor(() => expect(screen.queryByAltText(frameName[frame])).toBeNull());

        await answerSavedFrame(picture('earlier'));

        expect(screen.queryByAltText(frameName[frame])).toBeNull();
      });

      it.each<[Frame, Frame]>([['start', 'end'], ['end', 'start']])('still brings back the %s image when only the %s image was picked', async (saved, picked) => {
        const answerSavedFrame = holdSavedFrame(saved);
        const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        await attachFrame(view.container, picked, picture(picked));

        await answerSavedFrame(picture('earlier'));

        expect(screen.getByAltText(frameName[saved]).getAttribute('src')).toMatch(/^blob:earlier\.png:/);
        expect(screen.getByAltText(frameName[picked]).getAttribute('src')).toMatch(new RegExp(`^blob:${picked}\\.png:`));
      });

      // A reference picked then is added to the saved ones, where a frame takes the saved one's place.
      // Each kind is one list in the store: the pick's write replaced the saved list there, and the
      // saved list, read back, replaced the pick on the page (2026-12-22).
      describe('and references are picked', () => {
        type SavedReferences = {
          pictures?: PersistedImageElementRecord[];
          clips?: PersistedMediaRecord[];
          tracks?: PersistedMediaRecord[];
          klingClips?: PersistedMediaRecord[];
          subjects?: PersistedSubjectRecord[];
          assets?: unknown;
        };

        /** Holds the read of the saved references; what it brings is given by calling what this returns. */
        function holdSavedReferences() {
          let saved: SavedReferences | Error = {};
          let tell: () => void = () => undefined;
          const answered = new Promise<void>((resolve) => { tell = resolve; });
          const bring = async <T,>(of: (lists: SavedReferences) => T) => {
            await answered;
            if (saved instanceof Error) throw saved;
            return of(saved);
          };
          getPersistedImageElementRecordsMock.mockImplementation(() => bring((lists) => lists.pictures ?? []));
          getPersistedMediaRecordsMock.mockImplementation((key: string) => bring((lists) => ({
            'reference-videos': lists.clips, 'reference-audios': lists.tracks, 'kling-video-elements': lists.klingClips,
          }[key.split(':')[1]] ?? [])));
          getPersistedSubjectRecordsMock.mockImplementation(() => bring((lists) => lists.subjects ?? []));
          getPersistedValueMock.mockImplementation(() => bring((lists) => lists.assets ?? null));
          return (lists: SavedReferences | Error) => act(async () => {
            saved = lists;
            tell();
            await new Promise((resolve) => setTimeout(resolve, 0));
          });
        }

        const field = (container: HTMLElement, selector: string) => waitFor(() => {
          const found = container.querySelector<HTMLInputElement>(selector);
          expect(found).not.toBeNull();
          return found!;
        });
        /** Picks one file under References, and waits for its card. */
        const pickReference = (accept: string, file: File, card: string) => async (container: HTMLElement) => {
          await chooseInputs('References');
          fireEvent.change(await field(container, `input[type="file"][accept="${accept}"][multiple]`), { target: { files: [file] } });
          await screen.findByRole('button', { name: `Remove ${card}` });
        };
        /** Every reference card's name, in the order of the page. */
        const shown = () => screen.queryAllByRole('button', { name: /^Remove (?!subject image)/ })
          .map((button) => button.getAttribute('aria-label')?.replace('Remove ', ''));
        const namesOf = (records: ReadonlyArray<{ displayName: string }>) => records.map((record) => record.displayName);
        const handleOf = (name: string) => `@${name.toLowerCase().replaceAll(' ', '_')}`;
        const savedPictures = (...names: string[]): SavedReferences => ({
          pictures: names.map((name) => ({ id: `saved-${name}`, displayName: name, handle: handleOf(name), file: picture(name) })),
        });
        const savedMedia = (type: string) => (...names: string[]): PersistedMediaRecord[] => names.map((name) => ({
          id: `saved-${name}`, displayName: name, durationSeconds: 5, file: new File([name], name, { type }),
        }));
        const savedClips = savedMedia('video/mp4');
        const savedTracks = savedMedia('audio/mpeg');
        const writtenMedia = (list: string) => setPersistedMediaRecordsMock.mock.calls
          .filter(([key]) => key === `create-video:${list}:user-1`)
          .map(([, records]) => namesOf(records));

        const KLING_CLIPS_FIELD = 'input[type="file"][accept="video/mp4,video/quicktime,.mp4,.mov"][multiple]';
        const KINDS = {
          picture: {
            model: 'seedance-2-5', name: 'Element 1',
            pick: pickReference('image/*', picture('picked'), 'Element 1'),
            saved: savedPictures,
            written: () => setPersistedImageElementRecordsMock.mock.calls.map(([, records]) => namesOf(records)),
            capped: { model: 'seedance-1.5-pro', limit: 2, says: '2 reference images' },
          },
          clip: {
            model: 'seedance-2-5', name: 'Video reference 1',
            pick: pickReference('video/*', new File(['picked'], 'picked.mp4', { type: 'video/mp4' }), 'Video reference 1'),
            saved: (...names: string[]): SavedReferences => ({ clips: savedClips(...names) }),
            written: () => writtenMedia('reference-videos'),
            capped: { model: 'minimax-h3', limit: 3, says: '3 reference videos' },
          },
          track: {
            model: 'seedance-2-5', name: 'Audio reference 1',
            pick: pickReference('audio/*', new File(['picked'], 'picked.mp3', { type: 'audio/mpeg' }), 'Audio reference 1'),
            saved: (...names: string[]): SavedReferences => ({ tracks: savedTracks(...names) }),
            written: () => writtenMedia('reference-audios'),
            capped: { model: 'minimax-h3', limit: 3, says: '3 reference audio files' },
          },
          'Kling 3.0 clip': {
            model: 'kling-3.0-video', name: 'Video element 1',
            pick: async (container: HTMLElement) => {
              fireEvent.change(await field(container, KLING_CLIPS_FIELD), { target: { files: [new File(['picked'], 'picked.mp4', { type: 'video/mp4' })] } });
              await screen.findByRole('button', { name: 'Remove Video element 1' });
            },
            saved: (...names: string[]): SavedReferences => ({ klingClips: savedClips(...names).map((clip) => ({ ...clip, handle: handleOf(clip.displayName) })) }),
            written: () => writtenMedia('kling-video-elements'),
            capped: { model: 'kling-3.0-video', limit: 3, says: '3 video elements' },
          },
          'named subject': {
            model: 'kling-o3', name: 'Subject 1',
            pick: async (container: HTMLElement) => {
              fireEvent.click(await screen.findByText('Add subject'));
              await screen.findByPlaceholderText('Subject name');
              // The pictures' own field, in the Inputs card above, comes first on the page.
              const fields = container.querySelectorAll<HTMLInputElement>('input[type="file"][accept="image/*"][multiple]');
              fireEvent.change(fields[fields.length - 1], { target: { files: [picture('front'), picture('side')] } });
              await screen.findByText('2/4 images');
            },
            saved: (...names: string[]): SavedReferences => ({
              subjects: names.map((name) => ({
                id: `saved-${name}`, displayName: name, handle: handleOf(name),
                images: ['front', 'side'].map((side) => ({ id: `${name}-${side}`, file: picture(`${name}-${side}`) })),
              })),
            }),
            written: () => setPersistedSubjectRecordsMock.mock.calls.map(([, records]) => namesOf(records)),
            capped: { model: 'kling-o3', limit: 3, says: '3 named subjects' },
          },
        } as const;
        const EACH_KIND = Object.keys(KINDS) as Array<keyof typeof KINDS>;

        it.each(EACH_KIND)('keeps the saved ones and the %s picked meanwhile, and saves both', async (name) => {
          const kind = KINDS[name];
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: kind.model }} />);
          await kind.pick(view.container);
          // Nothing is written over the saved ones before they have been read.
          expect(kind.written()).toEqual([]);

          await answerSaved(kind.saved('Harbour', 'Pier'));

          expect(shown()).toEqual(['Harbour', 'Pier', kind.name]);
          expect(kind.written()).toEqual([['Harbour', 'Pier', kind.name]]);
        });

        it.each(EACH_KIND)('leaves the last saved one past what the model takes, not the %s just picked, and says so', async (name) => {
          const { capped, ...kind } = KINDS[name];
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: capped.model }} />);
          await kind.pick(view.container);
          const saved = ['Harbour', 'Pier', 'Quay'].slice(0, capped.limit);

          await answerSaved(kind.saved(...saved));

          expect(shown()).toEqual([...saved.slice(0, -1), kind.name, saved.at(-1)]);
          expect(screen.getByText(`This model supports ${capped.says}. Your references are preserved; remove extras or choose another model.`)).toBeInTheDocument();
          fireEvent.click(screen.getByRole('button', { name: `Remove ${saved.at(-1)}` }));
          await confirmRemoval();
          await waitFor(() => expect(screen.queryByText(/^This model supports /)).toBeNull());
        });

        it.each(EACH_KIND)('brings the saved ones back at once, and writes nothing, when no %s was picked', async (name) => {
          const kind = KINDS[name];
          // The draft's text is waited for only where something was.
          loadCreatorDraftMock.mockReturnValue(new Promise(() => undefined));
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: kind.model }} />);
          await field(view.container, 'input[type="file"]');

          await answerSaved(kind.saved('Harbour', 'Pier'));

          expect(shown()).toEqual(['Harbour', 'Pier']);
          expect(kind.written()).toEqual([]);
          expect(setPersistedValueMock).not.toHaveBeenCalled();
        });

        // A visit with no model in its link opens on one of the page's own, and the draft's comes with its text,
        // which the store gives after the files.
        it('goes by the limit of the model the saved draft brings, though its text comes after the files', async () => {
          let bringDraft: (draft: unknown) => void = () => undefined;
          loadCreatorDraftMock.mockReturnValue(new Promise((resolve) => { bringDraft = resolve; }));
          const answerSaved = holdSavedReferences();
          const opening = creatorOpeningFromCatalog(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }), 'video', {})!;
          const view = render(<CreateVideoClient prefill={{}} opening={{ ...opening, costCredits: null }} />);
          await KINDS.picture.pick(view.container);

          await answerSaved(savedPictures('Harbour', 'Pier'));
          await act(async () => bringDraft({ modelId: 'seedance-1.5-pro', prompt: 'A pier at dusk' }));

          await waitFor(() => expect(shown()).toEqual(['Harbour', 'Element 1', 'Pier']));
          expect(screen.getByText(/^This model supports 2 reference images\./)).toBeInTheDocument();
          expect(KINDS.picture.written()).toEqual([['Harbour', 'Element 1', 'Pier']]);
        });

        it('marks the saved picture past the limit as the one not sent', async () => {
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
          await KINDS.picture.pick(view.container);

          await answerSaved(savedPictures('Harbour', 'Pier'));

          const notSent = screen.getAllByText(/^Not sent: .+ takes 2$/);
          expect(notSent).toHaveLength(1);
          expect(notSent[0].closest('li')).toContainElement(screen.getByAltText('Pier'));
        });

        it.each([
          ['the saved one, which the saved words name', null, ['@element_1', '@element_1_2']],
          ['the one picked, which the words typed meanwhile name', '@element_1 crosses the bridge', ['@element_1_2', '@element_1']],
        ])('leaves a handle both would hold to %s', async (_, typed, handles) => {
          loadCreatorDraftMock.mockResolvedValue({ prompt: '@element_1 walks the pier', modelId: 'seedance-2-5' });
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          if (typed) fireEvent.change(promptField(), { target: { value: typed } });
          await KINDS.picture.pick(view.container);

          await answerSaved({ pictures: [{ id: 'saved', displayName: 'Element 1', handle: '@element_1', file: picture('saved') }] });

          await waitFor(() => expect(promptField()).toHaveValue(typed ?? '@element_1 walks the pier'));
          expect(setPersistedImageElementRecordsMock.mock.calls.at(-1)?.[1].map((record) => [record.file.name, record.handle])).toEqual([
            ['saved.png', handles[0]],
            ['picked.png', handles[1]],
          ]);
        });

        it.each([
          ['the saved one, which the saved words name', null, ['@video_element_1', '@video_element_1_2']],
          ['the one picked, which the words typed meanwhile name', '@video_element_1 crosses the bridge', ['@video_element_1_2', '@video_element_1']],
        ])('leaves a Kling 3.0 clip’s handle both would hold to %s', async (_, typed, handles) => {
          loadCreatorDraftMock.mockResolvedValue({ prompt: '@video_element_1 walks the pier', modelId: 'kling-3.0-video' });
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'kling-3.0-video' }} />);
          if (typed) fireEvent.change(promptField(), { target: { value: typed } });
          await KINDS['Kling 3.0 clip'].pick(view.container);

          await answerSaved(KINDS['Kling 3.0 clip'].saved('Video element 1'));

          await waitFor(() => expect(promptField()).toHaveValue(typed ?? '@video_element_1 walks the pier'));
          expect(setPersistedMediaRecordsMock.mock.calls.at(-1)?.[1].map((record) => [record.id === 'saved-Video element 1', record.handle])).toEqual([
            [true, handles[0]],
            [false, handles[1]],
          ]);
        });

        // Saved shots take the place of ones typed before they were read, and come after the files.
        it('leaves a Kling 3.0 clip’s handle to the saved one when the saved shots name it, though a shot typed meanwhile did too', async () => {
          let bringDraft: (draft: unknown) => void = () => undefined;
          loadCreatorDraftMock.mockReturnValue(new Promise((resolve) => { bringDraft = resolve; }));
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'kling-3.0-video' }} />);
          await KINDS['Kling 3.0 clip'].pick(view.container);
          chooseMultiShot();
          fireEvent.change(screen.getByPlaceholderText('Describe shot 1...'), { target: { value: '@video_element_1 crosses the bridge' } });

          await answerSaved(KINDS['Kling 3.0 clip'].saved('Video element 1'));
          await act(async () => bringDraft({
            modelId: 'kling-3.0-video', prompt: '', isMultiShot: true, shots: [{ prompt: '@video_element_1 walks the pier', duration: 5 }],
          }));

          await waitFor(() => expect(screen.getByPlaceholderText('Describe shot 1...')).toHaveValue('@video_element_1 walks the pier'));
          await waitFor(() => expect(setPersistedMediaRecordsMock.mock.calls.at(-1)?.[1].map((record) => [record.id === 'saved-Video element 1', record.handle])).toEqual([
            [true, '@video_element_1'],
            [false, '@video_element_1_2'],
          ]));
        });

        it('leaves a subject’s handle to the one picked when a shot typed meanwhile names it', async () => {
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
          await KINDS['named subject'].pick(view.container);
          chooseMultiShot();
          fireEvent.change(screen.getByPlaceholderText('Describe shot 1...'), { target: { value: '@subject_1 crosses the bridge' } });

          await answerSaved(KINDS['named subject'].saved('Subject 1'));

          expect(setPersistedSubjectRecordsMock.mock.calls.at(-1)?.[1].map((record) => [record.id === 'saved-Subject 1', record.handle])).toEqual([
            [true, '@subject_1_2'],
            [false, '@subject_1'],
          ]);
        });

        // The saved references and the picks can share a handle across kinds, and only the kinds the store
        // held were named again: a saved picture and a picked clip both answered to "@dance" (2026-12-28 review).
        it.each([
          ['the saved picture, which the saved words name', null, ['@dance', '@dance_2']],
          ['the clip picked, which the words typed meanwhile name', 'She moves like @dance across the bridge', ['@dance_2', '@dance']],
        ])('leaves a handle a saved picture and a picked clip would both hold to %s', async (_, typed, [pictures, clips]) => {
          loadCreatorDraftMock.mockResolvedValue({ prompt: '@dance walks the pier', modelId: 'seedance-2-5' });
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          if (typed) fireEvent.change(promptField(), { target: { value: typed } });
          await KINDS.clip.pick(view.container);
          const nameField = screen.getByPlaceholderText('Rename clip');
          fireEvent.change(nameField, { target: { value: 'Dance' } });
          fireEvent.keyDown(nameField, { key: 'Enter' });
          await screen.findByRole('button', { name: 'Insert @dance' });

          await answerSaved({ pictures: [{ id: 'saved', displayName: 'Dance', handle: '@dance', file: picture('saved') }] });

          await waitFor(() => expect(promptField()).toHaveValue(typed ?? '@dance walks the pier'));
          const inserts = (kind: 'images' | 'videos') => within(screen.getByRole('list', { name: `Reference ${kind}` }))
            .getAllByRole('button', { name: /^Insert @/ }).map((button) => button.getAttribute('aria-label'));
          expect(inserts('images')).toEqual([`Insert ${pictures}`]);
          expect(inserts('videos')).toEqual([`Insert ${clips}`]);
          // Kept as they now read, so the next visit has them so too.
          await waitFor(() => expect(setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:reference-videos:user-1').at(-1)?.[1].map((record) => record.handle)).toEqual([clips]));
          expect(setPersistedImageElementRecordsMock.mock.calls.at(-1)?.[1].map((record) => record.handle) ?? ['@dance']).toEqual([pictures]);
        });

        it('keeps a clip marked as the layout first and the only one, with its lines in the prompt', async () => {
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await KINDS.clip.pick(view.container);
          fireEvent.click(await screen.findByRole('button', { name: 'Use as layout: Video reference 1' }));
          await screen.findByRole('button', { name: 'Unmark layout: Video reference 1' });
          const lines = (promptField() as HTMLTextAreaElement).value;
          expect(lines).not.toBe('');

          await answerSaved({ clips: savedClips('Harbour', 'Pier').map((clip, index) => (index === 0 ? { ...clip, role: 'layout' as const } : clip)) });

          expect(shown()).toEqual(['Video reference 1', 'Harbour', 'Pier']);
          expect(screen.getAllByRole('button', { name: /^Unmark layout/ })).toHaveLength(1);
          expect(promptField()).toHaveValue(lines);
          expect(setPersistedMediaRecordsMock.mock.calls.at(-1)?.[1].map((record) => record.role ?? null)).toEqual(['layout', null, null]);
        });

        it.each([
          ['clip', 'input[type="file"][accept="video/*"][multiple]'],
          ['Kling 3.0 clip', KLING_CLIPS_FIELD],
        ] as const)('puts a %s whose length was still being read before the saved one that no longer fits', async (name, clips) => {
          const kind = KINDS[name];
          let measure: (seconds: number) => void = () => undefined;
          readDurationMock.mockImplementationOnce(() => new Promise<number>((resolve) => { measure = resolve; }));
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: kind.capped.model }} />);
          if (name === 'clip') await chooseInputs('References');
          fireEvent.change(await field(view.container, clips), {
            target: { files: [new File(['picked'], 'picked.mp4', { type: 'video/mp4' })] },
          });

          await answerSaved(kind.saved('Harbour', 'Pier', 'Quay'));
          await act(async () => measure(4));

          await waitFor(() => expect(shown()).toEqual(['Harbour', 'Pier', kind.name, 'Quay']));
          await waitFor(() => expect(kind.written().at(-1)).toEqual(['Harbour', 'Pier', kind.name, 'Quay']));
        });

        it('keeps a start image moved to the references, and takes its saved copy off only once they are written', async () => {
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await attachStart(view.container, picture('start'));
          await chooseInputs('References');
          fireEvent.click(within(await question('Switch to references?')).getByRole('button', { name: 'Move start.png to references' }));
          await screen.findByAltText('Element 1');
          expect(removePersistedMediaMock).not.toHaveBeenCalled();

          await answerSaved(savedPictures('Harbour'));

          expect(shown()).toEqual(['Harbour', 'Element 1']);
          await waitFor(() => expect(removePersistedMediaMock).toHaveBeenCalledWith('create-video:start-image:user-1'));
          expect(KINDS.picture.written()).toEqual([['Harbour', 'Element 1']]);
          expect(setPersistedImageElementRecordsMock.mock.invocationCallOrder[0])
            .toBeLessThan(removePersistedMediaMock.mock.invocationCallOrder[0]);
        });

        // The store pairs a prepared asset with its file by place alone.
        it.each([
          ['its own kind', { pictures: savedPictures('Harbour', 'Pier').pictures }, { images: ['asset-1', 'asset-2', null], videos: [] }],
          ['another kind', { clips: savedClips('Harbour', 'Pier') }, { images: [null], videos: ['asset-1', 'asset-2'] }],
        ])('keeps each saved file its own prepared asset when a picture is picked beside %s', async (_, saved, kept) => {
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await KINDS.picture.pick(view.container);
          const assets = (assetType: 'Image' | 'Video') => ['asset-1', 'asset-2'].map((assetId) => ({
            assetId, assetType, status: 'active', sourceUrl: null, error: null, lastCheckedAt: null,
          }));

          await answerSaved({
            ...saved,
            assets: { images: 'pictures' in saved ? assets('Image') : [], videos: 'clips' in saved ? assets('Video') : [], audios: [] },
          });
          await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

          const written = setPersistedValueMock.mock.calls.map(([key, value]) => {
            expect(key).toBe('create-video:seedance-assets:user-1');
            const { images, videos } = value as Record<'images' | 'videos', Array<{ assetId: string | null }>>;
            return { images: images.map((asset) => asset.assetId), videos: videos.map((asset) => asset.assetId) };
          });
          expect(written.length).toBeGreaterThan(0);
          written.forEach((assetsWritten) => expect(assetsWritten).toEqual(kept));
        });

        it.each(EACH_KIND)('brings the saved ones back alone when the %s was taken off meanwhile', async (name) => {
          const kind = KINDS[name];
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: kind.model }} />);
          await kind.pick(view.container);
          fireEvent.click(screen.getByRole('button', { name: `Remove ${kind.name}` }));
          await confirmRemoval();
          await waitFor(() => expect(shown()).toEqual([]));

          await answerSaved(kind.saved('Harbour', 'Pier'));

          expect(shown()).toEqual(['Harbour', 'Pier']);
          kind.written().forEach((names) => expect(names).toEqual(['Harbour', 'Pier']));
        });

        it('leaves a question asked about the pick up when nothing was saved', async () => {
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await KINDS.picture.pick(view.container);
          fireEvent.click(screen.getByRole('button', { name: 'Remove Element 1' }));
          const dialog = await screen.findByRole('alertdialog', { name: /^Remove / });

          await answerSaved({});

          expect(dialog).toBeInTheDocument();
          expect(KINDS.picture.written()).toEqual([['Element 1']]);
        });

        it('saves the pick alone when the saved ones cannot be read', async () => {
          const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await KINDS.picture.pick(view.container);

          await answerSaved(new Error('no store'));

          expect(shown()).toEqual(['Element 1']);
          expect(KINDS.picture.written()).toEqual([['Element 1']]);
          logged.mockRestore();
        });

        it.each(['before they are read', 'with only the draft’s text still on its way'])('saves both for the next visit when the page is left %s', async (moment) => {
          const answered = moment !== 'before they are read';
          if (answered) loadCreatorDraftMock.mockReturnValue(new Promise(() => undefined));
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await KINDS.picture.pick(view.container);
          if (answered) await answerSaved(savedPictures('Harbour'));
          expect(KINDS.picture.written()).toEqual([]);
          vi.mocked(URL.createObjectURL).mockClear();

          view.unmount();
          if (!answered) await answerSaved(savedPictures('Harbour'));

          await waitFor(() => expect(KINDS.picture.written()).toEqual([['Harbour', 'Element 1']]));
          // A page that is gone draws nothing, so it makes no preview nobody would revoke.
          expect(URL.createObjectURL).not.toHaveBeenCalled();
        });

        const own = (owner: string | null, keepsVisitorForm = false) => { draftOwnerOverride.current = { owner, carriedDraft: false, keepsVisitorForm }; };

        it('saves a form kept through the sign-up as it stands, with nothing older of the account’s in it', async () => {
          own('user-1', true);
          const answerSaved = holdSavedReferences();
          const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
          await KINDS.picture.pick(view.container);

          await answerSaved(savedPictures('Harbour'));

          expect(shown()).toEqual(['Element 1']);
          expect(KINDS.picture.written()).toEqual([['Element 1']]);
        });

        it('writes nothing once another account’s form has taken the page', async () => {
          own('user-1');
          const answerSaved = holdSavedReferences();
          const page = () => <CreateVideoClient prefill={{ model: 'seedance-2-5' }} />;
          const view = render(page());
          await KINDS.picture.pick(view.container);
          own('user-2');
          view.rerender(page());

          await answerSaved(savedPictures('Harbour'));

          expect(shown()).toEqual(['Harbour']);
          expect(KINDS.picture.written()).toEqual([]);
        });

        it.each(EACH_KIND)('waits for a session that lapsed meanwhile to come back, and then keeps the %s and the saved ones, once', async (name) => {
          const kind = KINDS[name];
          own('user-1');
          const answerSaved = holdSavedReferences();
          const page = () => <CreateVideoClient prefill={{ model: kind.model }} />;
          const view = render(page());
          await kind.pick(view.container);
          own(null);
          view.rerender(page());
          await answerSaved(kind.saved('Harbour'));
          expect(shown()).toEqual([kind.name]);
          expect(kind.written()).toEqual([]);

          own('user-1');
          view.rerender(page());

          await waitFor(() => expect(shown()).toEqual(['Harbour', kind.name]));
          expect(kind.written()).toEqual([['Harbour', kind.name]]);
          // The prepared assets of the kinds that have them are saved in the lists' new order.
          const assets = setPersistedValueMock.mock.calls.map(([, value]) => Object.values(value as Record<string, unknown[]>).flat().length);
          if (name === 'picture' || name === 'clip' || name === 'track') expect(assets.at(-1)).toBe(2);
        });

        it.each(EACH_KIND)('brings back neither twice nor again a %s the page held before a lapse', async (name) => {
          const kind = KINDS[name];
          own('user-1');
          await holdSavedReferences()(kind.saved('Harbour', 'Pier'));
          const page = () => <CreateVideoClient prefill={{ model: kind.model }} />;
          const view = render(page());
          await waitFor(() => expect(shown()).toEqual(['Harbour', 'Pier']));
          own(null);
          view.rerender(page());
          fireEvent.click(screen.getByRole('button', { name: 'Remove Harbour' }));
          await confirmRemoval();
          await waitFor(() => expect(shown()).toEqual(['Pier']));

          own('user-1');
          view.rerender(page());

          await waitFor(() => expect(kind.written()).toEqual([['Pier']]));
          expect(shown()).toEqual(['Pier']);
        });

        it.each<[string, () => Promise<void> | void, string[]]>([
          ['a new name', () => {
            fireEvent.change(screen.getByPlaceholderText('Rename element'), { target: { value: 'Quay' } });
            fireEvent.blur(screen.getByPlaceholderText('Rename element'));
          }, ['Quay']],
          ['the last one taken off', async () => {
            fireEvent.click(screen.getByRole('button', { name: 'Remove Harbour' }));
            await confirmRemoval();
          }, []],
        ])('saves what a lapse left unsaved once the session is back: %s', async (_, change, left) => {
          own('user-1');
          await holdSavedReferences()(savedPictures('Harbour'));
          const page = () => <CreateVideoClient prefill={{ model: 'seedance-2-5' }} />;
          const view = render(page());
          await waitFor(() => expect(shown()).toEqual(['Harbour']));
          own(null);
          view.rerender(page());
          await change();
          await waitFor(() => expect(shown()).toEqual(left));

          own('user-1');
          view.rerender(page());

          await waitFor(() => expect(KINDS.picture.written()).toEqual([left]));
          expect(shown()).toEqual(left);
        });
      });
    });

    it('keeps frames on Escape, as on Keep frames', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await attachStart(view.container, picture('start'));
      await chooseInputs('References');
      await question('Switch to references?');

      fireEvent.keyDown(window, { key: 'Escape' });

      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
      expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked();
      expect(screen.getByAltText('Start image')).toBeInTheDocument();
    });

    it('brings the start image along as a reference, which the run sends as a picture', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      const start = new File(['frame'], 'start.jpg', { type: 'image/jpeg' });
      await attachStart(view.container, start);

      await chooseInputs('References');
      fireEvent.click(within(await question('Switch to references?')).getByRole('button', { name: 'Move start.jpg to references' }));

      await waitFor(() => expect(screen.getByRole('radio', { name: 'References' })).toBeChecked());
      expect(screen.getAllByPlaceholderText('Rename element')).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Insert @element_1' })).toBeInTheDocument();
      // The same picture, under a preview of its own: the frame's went with the frame.
      const referencePreview = screen.getByAltText('Element 1').getAttribute('src');
      expect(referencePreview).toMatch(/^blob:start\.jpg:/);
      expect(URL.revokeObjectURL).not.toHaveBeenCalledWith(referencePreview);
      expect(view.container.querySelector('#video-start-frame-input')).toBeNull();
      await waitFor(() => expect(removePersistedMediaMock).toHaveBeenCalledWith('create-video:start-image:user-1'));
      await waitFor(() => expect(screen.getByRole('radio', { name: 'References' })).toHaveFocus());

      fireEvent.change(promptField(), { target: { value: '@element_1 walks along the harbour at dusk, slow push in.' } });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());
      expect(postedRun().settings.referenceMode).toBe('elements');
      expect(postedRun().inputs.map((input: { slot: string }) => input.slot)).toEqual(['imageReferences']);
      expect(temporaryUploadMock).toHaveBeenCalledWith(start, pressedForUser1);
    });

    // The app's Reference details, and its Remove: asked first, and the handle leaves the prompt (owner, 2026-11-08).
    it('opens a picture with its details, and a Remove there takes its handle out of the prompt', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await chooseInputs('References');
      await attachPictures(view.container, [picture('hero')]);
      fireEvent.change(promptField(), { target: { value: '@element_1 walks through the rain' } });

      fireEvent.click(screen.getByRole('button', { name: 'Preview Element 1' }));
      const details = await screen.findByRole('dialog', { name: 'Reference details' });
      expect(within(details).getByRole('textbox', { name: 'Reference name' })).toHaveValue('Element 1');
      expect(within(details).getByRole('button', { name: 'Insert @element_1' })).toBeInTheDocument();
      expect(within(details).getByRole('button', { name: 'Replace media, keeps @element_1' })).toBeInTheDocument();

      // Kept, the details come back and the prompt is as it was.
      fireEvent.click(within(details).getByRole('button', { name: 'Remove reference' }));
      const asked = await screen.findByRole('alertdialog', { name: 'Remove Element 1?' });
      expect(asked).toHaveAccessibleDescription('Element 1 and @element_1 will be removed from this draft.');
      fireEvent.click(within(asked).getByRole('button', { name: 'Cancel' }));
      expect(await screen.findByRole('dialog', { name: 'Reference details' })).toBeInTheDocument();
      expect(promptField()).toHaveValue('@element_1 walks through the rain');

      fireEvent.click(within(screen.getByRole('dialog', { name: 'Reference details' })).getByRole('button', { name: 'Remove reference' }));
      await confirmRemoval();
      await waitFor(() => expect(screen.queryByAltText('Element 1')).not.toBeInTheDocument());
      expect(screen.queryByRole('dialog', { name: 'Reference details' })).toBeNull();
      expect(promptField()).toHaveValue('walks through the rain');
      // Said over the bar, and to a screen reader by the page's status line, which is always there.
      expect(await screen.findAllByText('Element 1 and @element_1 were removed from this draft.')).toHaveLength(2);
    });

    it('asks the mirror question going back to frames, and brings the first pictures along as the start and end images', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await chooseInputs('References');
      const [hero, prop, extra] = [picture('hero'), picture('prop'), picture('extra')];
      await attachPictures(view.container, [hero, prop, extra]);

      await chooseInputs('Frames');
      const dialog = await question('Switch to frames?');
      expect(dialog).toHaveAccessibleDescription(
        'Seedance 2.5 takes frames or references, not both. @element_1 and @element_2 can come with you as the start and end images. The other reference is cleared.',
      );
      expect(within(dialog).getByRole('button', { name: 'Keep references' })).toBeInTheDocument();
      // A yes that clears a reference cannot be taken back: the danger action, as the guide has it.
      expect(within(dialog).getByRole('button', { name: 'Move both to frames' })).toHaveClass('ui-button-danger');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move both to frames' }));

      await waitFor(() => expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked());
      expect(screen.getByAltText('Start image').getAttribute('src')).toMatch(/^blob:hero\.png:/);
      expect(screen.getByAltText('End image').getAttribute('src')).toMatch(/^blob:prop\.png:/);
      expect(screen.queryAllByPlaceholderText('Rename element')).toHaveLength(0);
      await waitFor(() => expect(setPersistedFileMock).toHaveBeenCalledWith('create-video:start-image:user-1', hero));
      expect(setPersistedFileMock).toHaveBeenCalledWith('create-video:end-image:user-1', prop);
      await waitFor(() => expect(setPersistedImageElementRecordsMock.mock.calls.at(-1)?.[1]).toEqual([]));

      fireEvent.change(promptField(), { target: { value: 'A paper boat drifting across a sunlit pond, gentle ripples, slow push-in.' } });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());
      expect(postedRun().settings.referenceMode).toBe('frames');
      expect(postedRun().inputs.map((input: { slot: string }) => input.slot)).toEqual(['startFrame', 'endFrame']);
    });

    it('clears the clips and tracks going back to frames, and switches without a question when nothing is held', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await chooseInputs('References');
      fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="video/*"]')!, {
        target: { files: [new File(['video'], 'walk.mp4', { type: 'video/mp4' })] },
      });
      expect(await screen.findByDisplayValue('Video reference 1')).toBeInTheDocument();

      await chooseInputs('Frames');
      const dialog = await question('Switch to frames?');
      expect(dialog).toHaveAccessibleDescription('MiniMax H3 takes frames or references, not both. Your reference is cleared.');
      fireEvent.click(within(dialog).getByRole('button', { name: 'Switch to frames' }));

      await waitFor(() => expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked());
      // Back with nothing held: no question.
      await chooseInputs('References');
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
      expect(screen.queryByDisplayValue('Video reference 1')).toBeNull();
    });

    it('stays on references when the last reference of a draft saved before the switch is taken off', async () => {
      // Such a draft holds references and no side picked: the references hold the card to their
      // side, and that becomes the side picked, so taking the last one off leaves it there.
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Hero', file: new File(['image'], 'hero.png', { type: 'image/png' }) },
      ]);
      render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await screen.findByPlaceholderText('Rename element');
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();

      fireEvent.click(screen.getByRole('button', { name: 'Remove Hero' }));
      await confirmRemoval();

      await waitFor(() => expect(screen.queryByPlaceholderText('Rename element')).toBeNull());
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
      expect(screen.getByText('Type @ in the prompt, or tap a handle, to use a reference.')).toBeInTheDocument();
    });

    it('shows the Seedance assets card with the references only', async () => {
      render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await screen.findByRole('radio', { name: 'Frames' });
      expect(screen.queryByRole('heading', { name: 'Seedance Assets' })).toBeNull();

      await chooseInputs('References');
      expect(screen.getByRole('heading', { name: 'Seedance Assets' })).toBeInTheDocument();
    });

    it('offers "@" in the prompt only while References is on', async () => {
      render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await screen.findByRole('radio', { name: 'Frames' });

      fireEvent.change(promptField(), { target: { value: 'A scene with @' } });
      expect(promptMentionMenu()).toBeNull();

      await chooseInputs('References');
      fireEvent.change(promptField(), { target: { value: 'A scene with @h' } });
      await waitFor(() => expect(promptMentionMenu()).not.toBeNull());
      expect(promptMentionMenu()).toHaveTextContent('No references match “@h”.');
    });

    it('saves the side picked with the draft, and opens on it again', async () => {
      const first = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await chooseInputs('References');
      await waitFor(() => expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2]).toMatchObject({ inputSide: 'references' }));
      const saved = saveCreatorDraftMock.mock.calls.at(-1)?.[2];
      first.unmount();

      loadCreatorDraftMock.mockResolvedValue(saved);
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(screen.getByRole('radio', { name: 'References' })).toBeChecked());
    });

    it('follows the side the references hold when the saved words come back after them', async () => {
      // A draft saved on a model that left its references on standby says Frames. On a model
      // that takes them, the references hold the card, and the side picked follows them, so
      // taking the last one off leaves the card where it is.
      let answerDraft: ((draft: unknown) => void) | null = null;
      loadCreatorDraftMock.mockImplementation(() => new Promise((resolve) => { answerDraft = resolve; }));
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Hero', file: picture('hero') },
      ]);
      render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await screen.findByPlaceholderText('Rename element');
      await waitFor(() => expect(answerDraft).not.toBeNull());
      await act(async () => answerDraft!({ inputSide: 'frames' }));

      fireEvent.click(screen.getByRole('button', { name: 'Remove Hero' }));
      await confirmRemoval();
      await waitFor(() => expect(screen.queryByPlaceholderText('Rename element')).toBeNull());
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
    });

    it('writes the prompt’s mentions of the pictures that go as their names, so the run still starts', async () => {
      // Every picture leaves the references, as a frame or cleared, and the server refuses a
      // prompt that mentions a reference the run does not send: Generate stopped on them.
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await chooseInputs('References');
      await attachPictures(view.container, [picture('hero'), picture('prop'), picture('extra')]);
      fireEvent.change(promptField(), { target: { value: '@element_1 walks past @element_3 along the harbour at dusk, slow push in.' } });

      await chooseInputs('Frames');
      const dialog = await question('Switch to frames?');
      expect(dialog).toHaveAccessibleDescription(/ In your prompt, @element_1 and @element_3 become “Element 1” and “Element 3”\.$/);
      setPersistedMediaRecordsMock.mockClear();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move both to frames' }));

      const named = 'Element 1 walks past Element 3 along the harbour at dusk, slow push in.';
      await waitFor(() => expect(promptField()).toHaveValue(named));
      await waitFor(() => expect(setPersistedImageElementRecordsMock.mock.calls.at(-1)?.[1]).toEqual([]));
      // Only the lists that changed are written: this run carried no clip or track.
      expect(setPersistedMediaRecordsMock).not.toHaveBeenCalled();
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());
      expect(postedRun().prompt).toBe(named);
      expect(postedRun().inputs.map((input: { slot: string }) => input.slot)).toEqual(['startFrame', 'endFrame']);
    });

    it('writes as names the mentions a rename put in the prompt while the question was up', async () => {
      // A rename takes its new handle at once and rewrites the prompt when its write is done.
      // Done while the question was up, it put "@hero" in the prompt, which the question's plan,
      // made before it, did not know: the move left a mention of a reference the run lacks.
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await chooseInputs('References');
      await attachPictures(view.container, [picture('hero'), picture('prop')]);
      fireEvent.change(promptField(), { target: { value: '@element_1 walks past @element_2 at dusk, slow push in.' } });
      let finishRename: (() => void) | null = null;
      setPersistedImageElementRecordsMock.mockImplementationOnce(() => new Promise<void>((resolve) => { finishRename = resolve; }));
      const name = screen.getAllByPlaceholderText('Rename element')[0];
      fireEvent.change(name, { target: { value: 'Hero' } });
      fireEvent.keyDown(name, { key: 'Enter' });
      await waitFor(() => expect(finishRename).not.toBeNull());

      await chooseInputs('Frames');
      const dialog = await question('Switch to frames?');
      await act(async () => finishRename!());
      await waitFor(() => expect(promptField()).toHaveValue('@hero walks past @element_2 at dusk, slow push in.'));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Move both to frames' }));

      await waitFor(() => expect(promptField()).toHaveValue('Hero walks past Element 2 at dusk, slow push in.'));
    });

    it('writes a switch back only once the switch before it is written', async () => {
      // A move writes the new copy before it takes the old one off. A switch back answered
      // before the first move's writes were done wrote the start image first, and the first
      // move's removal then took it off: after a reload the draft held neither picture nor frame.
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      const start = new File(['frame'], 'start.jpg', { type: 'image/jpeg' });
      await attachStart(view.container, start);
      let finishFirstWrite: (() => void) | null = null;
      setPersistedImageElementRecordsMock.mockImplementationOnce(() => new Promise<void>((resolve) => { finishFirstWrite = resolve; }));
      setPersistedFileMock.mockClear();
      removePersistedMediaMock.mockClear();

      await chooseInputs('References');
      fireEvent.click(within(await question('Switch to references?')).getByRole('button', { name: 'Move start.jpg to references' }));
      await waitFor(() => expect(finishFirstWrite).not.toBeNull());
      await chooseInputs('Frames');
      fireEvent.click(within(await question('Switch to frames?')).getByRole('button', { name: 'Move @element_1 to frames' }));
      await waitFor(() => expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked());
      await act(async () => finishFirstWrite!());

      const START_KEY = 'create-video:start-image:user-1';
      await waitFor(() => expect(setPersistedFileMock).toHaveBeenCalledWith(START_KEY, start));
      const order = (mock: typeof setPersistedFileMock | typeof removePersistedMediaMock) => mock.mock.calls
        .map(([key], index) => (key === START_KEY ? mock.mock.invocationCallOrder[index] : 0));
      // The last word on the start image's saved copy is the switch back's write.
      expect(Math.max(...order(setPersistedFileMock))).toBeGreaterThan(Math.max(...order(removePersistedMediaMock)));
    });

    it('writes a moved start image as a reference before it takes the frame’s saved copy off', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await attachStart(view.container, new File(['frame'], 'start.jpg', { type: 'image/jpeg' }));
      setPersistedImageElementRecordsMock.mockClear();
      removePersistedMediaMock.mockClear();

      await chooseInputs('References');
      fireEvent.click(within(await question('Switch to references?')).getByRole('button', { name: 'Move start.jpg to references' }));

      await waitFor(() => expect(removePersistedMediaMock).toHaveBeenCalledWith('create-video:start-image:user-1'));
      expect(setPersistedImageElementRecordsMock).toHaveBeenCalled();
      expect(setPersistedImageElementRecordsMock.mock.invocationCallOrder[0])
        .toBeLessThan(removePersistedMediaMock.mock.invocationCallOrder[0]);
    });

    it('keeps the frame’s saved copy when the moved picture cannot be written, and says why in the console', async () => {
      const failure = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await attachStart(view.container, new File(['frame'], 'start.jpg', { type: 'image/jpeg' }));
      removePersistedMediaMock.mockClear();
      setPersistedImageElementRecordsMock.mockRejectedValueOnce(new Error('The quota has been exceeded.'));

      await chooseInputs('References');
      fireEvent.click(within(await question('Switch to references?')).getByRole('button', { name: 'Move start.jpg to references' }));

      await waitFor(() => expect(failure).toHaveBeenCalledWith('Failed to save the inputs moved to references:', expect.any(Error)));
      expect(removePersistedMediaMock).not.toHaveBeenCalled();
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
    });

    it('draws the page for a model the built-in tables do not know', async () => {
      // A link can name any model. Reading the switch off the tables threw for one they lack,
      // before the catalog arrived, and the page drew nothing.
      render(<CreateVideoClient prefill={{ model: 'not-a-model' }} />);
      expect(await screen.findByRole('group', { name: 'Inputs' })).toBeInTheDocument();
    });

    describe('a remix’s inputs, and Replace on its references', () => {
      const KEPT = 'generation_inputs/owner-1/gen-1';
      const LEAD = {
        id: 'remix-00', displayName: 'Hero shot', handle: '@lead',
        url: `https://signed.example.com/${KEPT}/00-reference_image.png`, storagePath: `${KEPT}/00-reference_image.png`, sourceGenerationId: 'gen-1',
      };
      const PROP = {
        id: 'remix-01', displayName: 'Umbrella', handle: '@prop',
        url: `https://signed.example.com/${KEPT}/01-reference_image.png`, storagePath: `${KEPT}/01-reference_image.png`, sourceGenerationId: 'gen-1',
      };
      const CLIP = {
        kind: 'video' as const, label: 'Camera move', storagePath: `${KEPT}/02-reference_video.mp4`, sourceGenerationId: 'gen-1',
        url: `https://signed.example.com/${KEPT}/02-reference_video.mp4`, durationSeconds: 4.5,
      };
      function remixOf(model: string, video: Partial<NonNullable<RemixSourceBundle['inputs']['video']>> = {}): RemixSourceBundle {
        return {
          generation: { id: 'gen-1', title: 'Harbour', prompt: '@lead walks past @prop at dusk', category: 'video', model },
          result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
          inputs: {
            video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [LEAD, PROP], referenceVideos: [], referenceAudios: [], ...video },
          },
          workflowSettings: { model, referenceMode: 'elements' },
          restoreIssues: [],
        };
      }

      it('replaces a picture in place: its @handle stays, and the run uploads the new photo instead of sending the original’s', async () => {
        stubRemix(remixOf('seedance-1.5-pro'));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByText('Replace the photos to make it yours. Each keeps its @handle, so the prompt still works.')).toBeInTheDocument();
        const replace = screen.getByRole('button', { name: 'Replace @lead with your own photo' });
        const mine = new File(['mine'], 'me.png', { type: 'image/png' });
        fireEvent.change(replace.parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [mine] } });

        await waitFor(() => expect(screen.getByAltText('Hero shot').getAttribute('src')).toMatch(/^blob:me\.png:/));
        // Still @lead, still replaceable.
        expect(screen.getByRole('button', { name: 'Insert @lead' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Replace @lead with your own photo' })).toBeInTheDocument();

        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(temporaryUploadMock).toHaveBeenCalledWith(mine, pressedForUser1);
        const sent = postedRun().inputs as Array<Record<string, unknown>>;
        expect(sent[0]).toMatchObject({ slot: 'imageReferences', handle: '@lead', label: 'Hero shot', url: 'https://signed.example.com/uploads/user-1/me.png' });
        expect(String(sent[0].storagePath)).not.toContain(KEPT);
        expect(sent[1]).toMatchObject({ slot: 'imageReferences', handle: '@prop', url: PROP.url, storagePath: PROP.storagePath });
      });

      it('replaces a clip in place, with the new clip’s length', async () => {
        stubRemix(remixOf('minimax-h3', { referenceVideos: [CLIP] }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        const replace = await screen.findByRole('button', { name: 'Replace Camera move with your own clip' });
        const mine = new File(['video'], 'mine.mp4', { type: 'video/mp4' });
        fireEvent.change(replace.parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [mine] } });

        expect(await screen.findByText('4.2s clip')).toBeInTheDocument();
        // Its name and its @handle stay, so a prompt that mentions it still reads.
        expect(screen.getByDisplayValue('Camera move')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Insert @camera_move' })).toBeInTheDocument();
        await waitFor(() => expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [4.2] }));

        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(temporaryUploadMock).toHaveBeenCalledWith(mine, pressedForUser1);
        expect((postedRun().inputs as Array<Record<string, unknown>>).find((input) => input.slot === 'videoReferences'))
          .toMatchObject({ url: 'https://signed.example.com/uploads/user-1/mine.mp4', label: 'Camera move', handle: '@camera_move', durationSeconds: 4.2 });
      });

      // As the app's: every reference has Replace, the creator's own too (owner, 2026-11-08).
      it('offers Replace on the creator’s own references too', async () => {
        const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
        await chooseInputs('References');
        await attachPictures(view.container, [picture('own')]);
        expect(screen.getAllByRole('button', { name: /^Replace @/ })).toHaveLength(1);
      });

      // The first answer put the original's pictures over one the creator added while it loaded. Theirs
      // stays now, and the original's fill the room the model has left beside it.
      it('keeps a picture added while it loads, and brings back as many of the original’s as the model has room for', async () => {
        modelCatalogState.summaries = [{ id: 'seedance-1.5-pro', kind: 'video', displayName: 'Seedance 1.5 Pro', description: 'Test element-capable video model' }];
        let release: () => void = () => undefined;
        stubRemix(remixOf('seedance-1.5-pro'), { hold: new Promise<void>((resolve) => { release = resolve; }) });
        const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        chooseModel(view.container, 'Seedance 1.5 Pro');
        await chooseInputs('References');
        await attachPictures(view.container, [picture('own')]);
        await act(async () => release());

        // Seedance 1.5 Pro takes two: the original's first beside the creator's one.
        expect(await screen.findByText(/Seedance 1\.5 Pro takes up to 2 reference images, so with the 1 you added, 1 of this run's 2 came back\./)).toBeInTheDocument();
        expect(screen.getByAltText('Hero shot')).toBeInTheDocument();
        expect(screen.getByAltText('Element 1')).toBeInTheDocument();
        expect(screen.queryByAltText('Umbrella')).toBeNull();
      });

      // 2026-11-06 review: words the creator typed while it loaded stay, and so their own picture keeps
      // the handle those words name. A default-named original took it, and the creator's words then
      // pointed at the original's picture.
      it('keeps the handle the creator’s words name on their own picture, beside a default-named original', async () => {
        modelCatalogState.summaries = [{ id: 'seedance-1.5-pro', kind: 'video', displayName: 'Seedance 1.5 Pro', description: 'Test element-capable video model' }];
        const original = { ...LEAD, displayName: 'Element 1', handle: '@element_1' };
        let release: () => void = () => undefined;
        const bundle = remixOf('seedance-1.5-pro', { elements: [original] });
        stubRemix({ ...bundle, generation: { ...bundle.generation, prompt: '@element_1 walks the harbour at dusk' } }, { hold: new Promise<void>((resolve) => { release = resolve; }) });
        const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        chooseModel(view.container, 'Seedance 1.5 Pro');
        await chooseInputs('References');
        await attachPictures(view.container, [picture('own')]);
        fireEvent.change(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/), { target: { value: '@element_1 rows across the harbour at noon' } });
        await act(async () => release());

        await waitFor(() => expect(screen.getAllByAltText('Element 1')).toHaveLength(2));
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedRun().prompt).toBe('@element_1 rows across the harbour at noon');
        const sent = postedRun().inputs as Array<Record<string, unknown>>;
        expect(sent.find((input) => input.handle === '@element_1')).toMatchObject({ url: 'https://signed.example.com/uploads/user-1/own.png' });
        expect(sent.find((input) => input.storagePath === original.storagePath)?.handle).not.toBe('@element_1');
      });

      it('keeps the handle the creator’s words name on their own clip, beside a default-named original', async () => {
        modelCatalogState.summaries = [{ id: 'minimax-h3', kind: 'video', displayName: 'MiniMax H3', description: 'Test clip-capable video model' }];
        const original = { ...CLIP, label: 'Video reference 1', handle: '@video_reference_1' };
        let release: () => void = () => undefined;
        const bundle = remixOf('minimax-h3', { elements: [], referenceVideos: [original] });
        stubRemix({ ...bundle, generation: { ...bundle.generation, prompt: 'Follow @video_reference_1 along the harbour' } }, { hold: new Promise<void>((resolve) => { release = resolve; }) });
        const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        chooseModel(view.container, 'MiniMax H3');
        await chooseInputs('References');
        fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="video/*"]')!, {
          target: { files: [new File(['own'], 'own.mp4', { type: 'video/mp4' })] },
        });
        expect(await screen.findByDisplayValue('Video reference 1')).toBeInTheDocument();
        const words = 'Row like @video_reference_1 across the harbour at noon';
        fireEvent.change(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/), { target: { value: words } });
        await act(async () => release());

        await waitFor(() => expect(screen.getAllByDisplayValue('Video reference 1')).toHaveLength(2));
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedRun().prompt).toBe(words);
        const sent = postedRun().inputs as Array<Record<string, unknown>>;
        expect(sent.find((input) => input.handle === '@video_reference_1')).toMatchObject({ url: 'https://signed.example.com/uploads/user-1/own.mp4' });
        const kept = sent.find((input) => input.storagePath === original.storagePath);
        expect(kept?.handle).toMatch(/^@/);
        expect(kept?.handle).not.toBe('@video_reference_1');
      });

      // One prompt names pictures, clips and tracks from one set, so the side whose words the page shows
      // keeps its handles whatever kind the other side's holder is (2026-12-28 review): settled a kind at a
      // time, the original's picture took "@dance" from the clip the creator's words meant.
      describe('where the original’s reference and one of another kind the creator added share a handle', () => {
        const DANCING_PICTURE = { ...LEAD, displayName: 'Dance', handle: '@dance' };
        const DANCING_CLIP = { ...CLIP, label: 'Dance', handle: '@dance' };
        const promptField = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);
        const FIELDS = {
          picture: ['input[type="file"][accept="image/*"][multiple]', 'Rename element', 'own.png', 'image/png'],
          clip: ['input[type="file"][accept="video/*"]', 'Rename clip', 'own.mp4', 'video/mp4'],
          track: ['input[type="file"][accept="audio/*"]', 'Rename track', 'own.mp3', 'audio/mpeg'],
        } as const;

        /** The remix, opened on MiniMax H3 with the creator's own file added and named Dance before it is answered. */
        async function remixBesideOwn(
          video: Partial<NonNullable<RemixSourceBundle['inputs']['video']>>,
          { own, words }: { own: keyof typeof FIELDS; words?: string },
        ) {
          modelCatalogState.summaries = [{ id: 'minimax-h3', kind: 'video', displayName: 'MiniMax H3', description: 'Test clip-capable video model' }];
          let release: () => void = () => undefined;
          const bundle = remixOf('minimax-h3', { elements: [], ...video });
          stubRemix({ ...bundle, generation: { ...bundle.generation, prompt: 'Follow @dance along the harbour' } }, { hold: new Promise<void>((resolve) => { release = resolve; }) });
          const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          await waitFor(() => expect(remixReads()).toHaveLength(1));

          chooseModel(view.container, 'MiniMax H3');
          await chooseInputs('References');
          const [field, renameField, name, type] = FIELDS[own];
          fireEvent.change(view.container.querySelector<HTMLInputElement>(field)!, { target: { files: [new File(['own'], name, { type })] } });
          const nameField = await screen.findByPlaceholderText(renameField);
          fireEvent.change(nameField, { target: { value: 'Dance' } });
          fireEvent.keyDown(nameField, { key: 'Enter' });
          await screen.findByRole('button', { name: 'Insert @dance' });
          if (words) fireEvent.change(promptField(), { target: { value: words } });
          await act(async () => release());
          await waitFor(() => expect(screen.getAllByRole('button', { name: /^Insert @/ }).length).toBeGreaterThan(1));

          fireEvent.click(generateButton());
          await waitFor(() => expect(postedRun()).toBeDefined());
          const sent = postedRun().inputs as Array<Record<string, unknown>>;
          return {
            prompt: postedRun().prompt,
            handles: sent.map((input) => input.handle),
            named: sent.filter((input) => input.handle === '@dance').map((input) => input.url),
          };
        }
        const OWN = (name: string) => `https://signed.example.com/uploads/user-1/${name}`;

        it('keeps it on the creator’s clip while their words stay, and names the original’s picture past it', async () => {
          const words = 'She moves like @dance across the harbour';
          const run = await remixBesideOwn({ elements: [DANCING_PICTURE] }, { own: 'clip', words });
          expect(run).toEqual({ prompt: words, handles: ['@dance_2', '@dance'], named: [OWN('own.mp4')] });
        });

        it('keeps it on the original’s clip where its words come back, and names the creator’s picture past it', async () => {
          const run = await remixBesideOwn({ referenceVideos: [DANCING_CLIP] }, { own: 'picture' });
          expect(run).toEqual({ prompt: 'Follow @dance along the harbour', handles: ['@dance_2', '@dance'], named: [CLIP.url] });
        });

        it('keeps it on the original’s clip beside the creator’s track, which is read after it', async () => {
          const run = await remixBesideOwn({ referenceVideos: [DANCING_CLIP] }, { own: 'track' });
          expect(run).toEqual({ prompt: 'Follow @dance along the harbour', handles: ['@dance', '@dance_2'], named: [CLIP.url] });
        });
      });

      const START = {
        kind: 'image' as const, label: 'Start frame', storagePath: `${KEPT}/00-start_frame.png`, sourceGenerationId: 'gen-1',
        url: `https://signed.example.com/${KEPT}/00-start_frame.png`,
      };
      const END = {
        kind: 'image' as const, label: 'End frame', storagePath: `${KEPT}/01-end_frame.png`, sourceGenerationId: 'gen-1',
        url: `https://signed.example.com/${KEPT}/01-end_frame.png`,
      };

      it('brings a Seedance 2-family frames run back as frames, and runs it as one', async () => {
        // The family kept a references run's pictures as frames before it took frames
        // (2026-04-04), and the restore turned every frame of the family into a reference: a
        // frames run came back on References and ran as a references run.
        const bundle = remixOf('seedance-2-mini', { referenceMode: 'frames', startFrame: START, endFrame: END, elements: [] });
        stubRemix({
          ...bundle,
          generation: { ...bundle.generation, prompt: 'A paper boat drifts across a sunlit pond, slow push in.' },
          workflowSettings: { model: 'seedance-2-mini', referenceMode: 'frames' },
        });
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        await waitFor(() => expect(screen.getByAltText('Start image')).toHaveAttribute('src', START.url));
        expect(screen.getByAltText('End image')).toHaveAttribute('src', END.url);
        expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked();
        expect(screen.queryAllByPlaceholderText('Rename element')).toHaveLength(0);

        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedRun().settings.referenceMode).toBe('frames');
        expect((postedRun().inputs as Array<Record<string, unknown>>).map((input) => [input.slot, input.storagePath]))
          .toEqual([['startFrame', START.storagePath], ['endFrame', END.storagePath]]);
      });

      // 2026-11-06 review: a start image the creator added while a references original loaded was kept,
      // but the original's references took the side and left it out of the run. A frame added by hand
      // is their pick of side, as picking Frames is: it holds the Frames side, and the original's
      // references, which would take the side from it, stay out, as the notice says.
      it('keeps a start image added while a references original loads, on Frames, and leaves the original’s references out', async () => {
        modelCatalogState.summaries = [{ id: 'seedance-2-mini', kind: 'video', displayName: 'Seedance 2 Mini', description: 'Test frames-or-references video model' }];
        let release: () => void = () => undefined;
        const bundle = remixOf('seedance-2-mini');
        stubRemix({ ...bundle, workflowSettings: { model: 'seedance-2-mini', referenceMode: 'elements' } }, { hold: new Promise<void>((resolve) => { release = resolve; }) });
        const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        chooseModel(view.container, 'Seedance 2 Mini');
        const startField = await waitFor(() => {
          const found = view.container.querySelector<HTMLInputElement>('#video-start-frame-input');
          expect(found).not.toBeNull();
          return found!;
        });
        fireEvent.change(startField, { target: { files: [new File(['frame'], 'start.jpg', { type: 'image/jpeg' })] } });
        await screen.findByAltText('Start image');
        // Words of their own, which name none of the original's references.
        fireEvent.change(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/), { target: { value: 'A paper boat drifts across a sunlit pond.' } });
        await act(async () => release());

        expect(await screen.findByText(/Some source media could not be restored automatically/)).toBeInTheDocument();
        expect(screen.getByAltText('Start image').getAttribute('src')).toMatch(/^blob:start\.jpg:/);
        expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked();
        expect(screen.queryByAltText('Hero shot')).toBeNull();

        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedRun().prompt).toBe('A paper boat drifts across a sunlit pond.');
        expect(postedRun().settings.referenceMode).toBe('frames');
        expect((postedRun().inputs as Array<Record<string, unknown>>).map((input) => [input.slot, input.url]))
          .toEqual([['startFrame', 'https://signed.example.com/uploads/user-1/start.jpg']]);
      });

      it('leaves out the frames of a run that brought its pictures back as references', async () => {
        // A references run can hold frames beside its pictures (a draft from before the switch,
        // an old run whose prepared assets come back as pictures): its frames stay out, as they
        // did before, rather than coming back under "kept for Frames".
        stubRemix(remixOf('seedance-2-mini', { referenceMode: 'elements', startFrame: START }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByAltText('Hero shot')).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
        expect(screen.queryByText(/is kept for Frames/)).toBeNull();
        expect(screen.queryByAltText('Start image')).toBeNull();
      });

      it('still brings the frames of a run recorded as references back as its references', async () => {
        stubRemix(remixOf('seedance-2-mini', { referenceMode: 'elements', startFrame: START, endFrame: null, elements: [] }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByAltText('Image reference 1')).toHaveAttribute('src', START.url);
        expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
        expect(screen.queryByAltText('Start image')).toBeNull();
      });

      it('takes the later of two picks for one clip, whichever is measured last', async () => {
        // A Replace measures the new clip before it lands. A clip picked again meanwhile landed
        // first, and then the earlier pick, measured late, took its place.
        stubRemix(remixOf('minimax-h3', { referenceVideos: [CLIP] }));
        const measure = readDurationMock.getMockImplementation()!;
        let finishFirst: ((seconds: number) => void) | null = null;
        readDurationMock.mockImplementation((source: File | string) => {
          if (typeof source !== 'string' && source.name === 'first.mp4') return new Promise<number>((resolve) => { finishFirst = resolve; });
          if (typeof source !== 'string' && source.name === 'second.mp4') return Promise.resolve(3.1);
          return measure(source);
        });
        try {
          render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          const field = async () => (await screen.findByRole('button', { name: 'Replace Camera move with your own clip' }))
            .parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!;
          const first = new File(['first'], 'first.mp4', { type: 'video/mp4' });
          const second = new File(['second'], 'second.mp4', { type: 'video/mp4' });

          fireEvent.change(await field(), { target: { files: [first] } });
          await waitFor(() => expect(finishFirst).not.toBeNull());
          fireEvent.change(await field(), { target: { files: [second] } });
          expect(await screen.findByText('3.1s clip')).toBeInTheDocument();

          await act(async () => finishFirst!(9.9));
          expect(screen.queryByText('9.9s clip')).toBeNull();
          expect(screen.getByText('3.1s clip')).toBeInTheDocument();

          fireEvent.click(generateButton());
          await waitFor(() => expect(postedRun()).toBeDefined());
          // By name: two files compare equal as objects.
          const uploaded = temporaryUploadMock.mock.calls.map(([file]) => (file as File).name);
          expect(uploaded).toContain(second.name);
          expect(uploaded).not.toContain(first.name);
        } finally {
          readDurationMock.mockImplementation(measure);
        }
      });

      /**
       * A Seedance asset step (Prepare asset, Refresh) answers after the creator's own file took
       * the reference's place: Replace keeps the card's id, and the original's asset landed on
       * the new file, which the run then sent as that asset.
       */
      describe('a Seedance asset step that ends after a Replace', () => {
        // As [kind, case]: a `%s` names the kind in the test's name as it is (a `$kind` quotes it).
        const REPLACED = [
          ['picture', {
            row: 0, replace: 'Replace @lead with your own photo',
            file: () => new File(['mine'], 'me.png', { type: 'image/png' }),
            landed: () => waitFor(() => expect(screen.getByAltText('Hero shot').getAttribute('src')).toMatch(/^blob:me\.png:/)),
          }],
          ['clip', {
            row: 2, replace: 'Replace Camera move with your own clip',
            file: () => new File(['video'], 'mine.mp4', { type: 'video/mp4' }),
            landed: () => screen.findByText('4.2s clip'),
          }],
        ] as const;

        /** Answers the remix with this bundle, and holds each Seedance asset request until the test answers it. */
        function holdAssetRequests(bundle: RemixSourceBundle) {
          const answers: Array<(assetId: string) => void> = [];
          fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.includes('/api/remix-source')) return { ok: true, status: 200, json: async () => bundle } as Response;
            if (url.includes('/api/seedance-assets')) {
              return new Promise<Response>((resolve) => {
                answers.push((assetId) => resolve({
                  ok: true, status: 200, json: async () => ({ success: true, assetId, status: 'active' }),
                } as Response));
              });
            }
            return defaultResponse(input, init);
          });
          return answers;
        }

        async function replaceWithOwn(replaced: (typeof REPLACED)[number][1]) {
          const button = screen.getByRole('button', { name: replaced.replace });
          fireEvent.change(button.parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [replaced.file()] } });
          await replaced.landed();
        }

        /** The step is over once no button in the card waits on it. */
        async function stepOver(card: HTMLElement) {
          await waitFor(() => within(card).getAllByRole('button').forEach((button) => expect(button).toBeEnabled()));
        }

        it.each(REPLACED)('leaves a %s’s prepared asset off the file that replaced it', async (_kind, replaced) => {
          const answers = holdAssetRequests(remixOf('seedance-2-mini', { referenceVideos: [CLIP] }));
          render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          const card = await screen.findByRole('group', { name: 'Seedance Assets' });

          fireEvent.click(within(card).getAllByRole('button', { name: 'Prepare asset' })[replaced.row]);
          await waitFor(() => expect(answers).toHaveLength(1));
          await replaceWithOwn(replaced);
          await act(async () => answers[0]('asset-original'));

          await stepOver(card);
          expect(card).not.toHaveTextContent('asset-original');
        });

        it.each(REPLACED)('leaves a %s’s refreshed asset off the file that replaced it', async (_kind, replaced) => {
          const answers = holdAssetRequests(remixOf('seedance-2-mini', { referenceVideos: [CLIP] }));
          render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          const card = await screen.findByRole('group', { name: 'Seedance Assets' });
          fireEvent.click(within(card).getAllByRole('button', { name: 'Prepare asset' })[replaced.row]);
          await waitFor(() => expect(answers).toHaveLength(1));
          await act(async () => answers[0]('asset-1'));
          await waitFor(() => expect(card).toHaveTextContent('Asset ID: asset-1'));

          fireEvent.click(within(card).getByRole('button', { name: 'Refresh' }));
          await waitFor(() => expect(answers).toHaveLength(2));
          await replaceWithOwn(replaced);
          await act(async () => answers[1]('asset-2'));

          await stepOver(card);
          expect(card).not.toHaveTextContent('asset-2');
        });

        it('keeps an upload that ends after a Replace off the file that replaced it', async () => {
          // Prepare uploads a picture of the creator's own first. Replaced again while it
          // uploaded, the first file's upload landed on the second, and the run, which reuses a
          // card's upload, sent the first file in the second's place.
          const bundle = remixOf('seedance-2-mini');
          fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            if (url.includes('/api/remix-source')) return { ok: true, status: 200, json: async () => bundle } as Response;
            if (url.includes('/api/seedance-assets')) {
              return { ok: true, status: 200, json: async () => ({ success: true, assetId: 'asset-first', status: 'active' }) } as Response;
            }
            return defaultResponse(input, init);
          });
          const upload = temporaryUploadMock.getMockImplementation()!;
          let finishUpload: (() => void) | null = null;
          temporaryUploadMock.mockImplementation(async (file: File) => {
            if (file.name === 'first.png') await new Promise<void>((resolve) => { finishUpload = resolve; });
            return upload(file);
          });
          render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          const card = await screen.findByRole('group', { name: 'Seedance Assets' });
          async function replaceLead(name: string) {
            const field = screen.getByRole('button', { name: 'Replace @lead with your own photo' })
              .parentElement!.querySelector<HTMLInputElement>('input[type="file"]')!;
            fireEvent.change(field, { target: { files: [new File([name], name, { type: 'image/png' })] } });
            await waitFor(() => expect(screen.getByAltText('Hero shot').getAttribute('src')).toMatch(new RegExp(`^blob:${name.replace('.', '\\.')}:`)));
          }

          await replaceLead('first.png');
          fireEvent.click(within(card).getAllByRole('button', { name: 'Prepare asset' })[0]);
          await waitFor(() => expect(finishUpload).not.toBeNull());
          await replaceLead('second.png');
          await act(async () => finishUpload!());

          await stepOver(card);
          expect(card).not.toHaveTextContent('asset-first');
          fireEvent.click(generateButton());
          await waitFor(() => expect(postedRun()).toBeDefined());
          expect((postedRun().inputs as Array<Record<string, unknown>>).find((input) => input.handle === '@lead'))
            .toMatchObject({ url: 'https://signed.example.com/uploads/user-1/second.png' });
        });
      });
    });
  });

  /**
   * The clip and track panel is drawn for the models that take a reference clip or
   * a track, and the run sends what the panel holds. The page kept its own list of
   * those models, and MiniMax H3 was not on it (2026-10-04): the model takes three
   * clips and three tracks, its catalog entry says so and the server sends them,
   * and a creator had no place to attach one. A clip saved on another model was
   * counted by the quote and left out of the run.
   *
   * This file's catalog hook hands the page no descriptor, so the page reads its
   * built-in table here, as it does before the catalog has loaded.
   */
  describe('reference clips and tracks', () => {
    const clipInput = 'input[type="file"][accept="video/*"]';
    const trackInput = 'input[type="file"][accept="audio/*"]';
    const runPrompt = 'A dancer crosses a bright studio in the rhythm of the reference clip, slow push in.';

    /** The references side, where the model has a switch (Gemini Omni video shows it alone). */
    async function openReferences() {
      await screen.findByRole('group', { name: 'Inputs' });
      const references = screen.queryByRole('radio', { name: 'References' });
      if (references) fireEvent.click(references);
    }

    /** What the run sent of one kind: its clips, or its tracks. */
    function postedInputs(slot: 'videoReferences' | 'audioReferences') {
      return (postedRun()?.inputs ?? []).filter((input: { slot: string }) => input.slot === slot);
    }

    async function generate(modelName: string) {
      fireEvent.change(screen.getByPlaceholderText(`Describe the ${modelName} scene in rich cinematic detail...`), {
        target: { value: runPrompt },
      });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());
    }

    it('gives MiniMax H3 a box for a clip and a box for a track', async () => {
      render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await openReferences();

      // Three of each, which is what the model takes, each box saying what its kind is for.
      const clips = await screen.findByRole('button', { name: 'Add video, 0 of 3' });
      const tracks = screen.getByRole('button', { name: 'Add audio, 0 of 3' });
      expect(clips).toBeEnabled();
      expect(clips).toHaveAccessibleDescription('Short clips for motion and framing, used by @handle');
      expect(tracks).toBeEnabled();
      expect(tracks).toHaveAccessibleDescription('Clips for beat, voice or dialogue timing, used by @handle');
    });

    it('sends the clip and the track attached on MiniMax H3, and tells the quote about both', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await openReferences();
      await screen.findByLabelText('Add video');
      const clip = new File(['video-bytes'], 'walk.mp4', { type: 'video/mp4' });
      const track = new File(['audio-bytes'], 'voice.mp3', { type: 'audio/mpeg' });

      fireEvent.change(view.container.querySelector<HTMLInputElement>(clipInput)!, { target: { files: [clip] } });
      expect(await screen.findByDisplayValue('Video reference 1')).toBeInTheDocument();
      expect(screen.getByText('4.2s clip')).toBeInTheDocument();
      fireEvent.change(view.container.querySelector<HTMLInputElement>(trackInput)!, { target: { files: [track] } });
      expect(await screen.findByDisplayValue('Audio reference 1')).toBeInTheDocument();
      // A track's card says how long it is. Only the Seedance 2 family prepares assets.
      expect(screen.getByText('6.5s track')).toBeInTheDocument();
      expect(screen.queryByText('Uses URL fallback until prepared')).toBeNull();

      // The quote prices a MiniMax H3 run by the seconds of its clips, so it is told each length.
      await waitFor(() => {
        const request = quoteStandIn.lastRequest();
        expect(request?.modelId).toBe('minimax-h3');
        expect(request?.settings?.referenceMode).toBe('elements');
        expect(request?.inputCounts).toMatchObject({ videos: 1, audios: 1 });
        expect(request?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [4.2] });
        expect(request?.inputMetadata?.slots?.audioReferences).toEqual({ count: 1, durationsSeconds: [6.5] });
      });

      await generate('MiniMax H3');

      expect(temporaryUploadMock).toHaveBeenCalledWith(clip, pressedForUser1);
      expect(temporaryUploadMock).toHaveBeenCalledWith(track, pressedForUser1);
      expect(postedRun().modelId).toBe('minimax-h3');
      expect(postedRun().settings.referenceMode).toBe('elements');
      expect(postedInputs('videoReferences')).toEqual([expect.objectContaining({
        kind: 'video',
        url: 'https://signed.example.com/uploads/user-1/walk.mp4',
        label: 'Video reference 1',
        handle: '@video_reference_1',
        durationSeconds: 4.2,
      })]);
      expect(postedInputs('audioReferences')).toEqual([expect.objectContaining({
        kind: 'audio',
        url: 'https://signed.example.com/uploads/user-1/voice.mp3',
        label: 'Audio reference 1',
        handle: '@audio_reference_1',
      })]);
    });

    it('shows MiniMax H3 a clip saved on another model, and sends it', async () => {
      // A saved clip stays with the draft when the model changes. The quote counted it
      // on MiniMax H3 while the page had no card to show it or take it off.
      const savedClip = new File(['video-bytes'], 'camera-move.mp4', { type: 'video/mp4' });
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
        key === 'create-video:reference-videos:user-1'
          ? [{ id: 'saved-clip', displayName: 'Camera move', durationSeconds: 5, file: savedClip }]
          : []
      ));
      render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);

      expect(await screen.findByDisplayValue('Camera move')).toBeInTheDocument();
      expect(screen.getByText('5.0s clip')).toBeInTheDocument();
      await waitFor(() => {
        expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences)
          .toEqual({ count: 1, durationsSeconds: [5] });
      });

      await generate('MiniMax H3');

      expect(postedInputs('videoReferences')).toEqual([expect.objectContaining({
        url: 'https://signed.example.com/uploads/user-1/camera-move.mp4',
        label: 'Camera move',
        durationSeconds: 5,
      })]);
    });

    // Until 2026-10-31 the page's reader skipped every .mov on Chrome, so drafts saved then hold
    // clips without a length, and a model that needs every clip's length could not price the run.
    it('reads a saved clip that came back without a length, and keeps the length', async () => {
      const lengthKnown = new File(['video-bytes'], 'camera-move.mp4', { type: 'video/mp4' });
      const lengthUnread = new File(['video-bytes'], 'harbour.mov', { type: 'video/quicktime' });
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
        key === 'create-video:reference-videos:user-1'
          ? [
            { id: 'saved-clip', displayName: 'Camera move', durationSeconds: 5, file: lengthKnown },
            { id: 'unread-clip', displayName: 'Harbour', durationSeconds: null, file: lengthUnread },
          ]
          : []
      ));
      render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);

      expect(await screen.findByText('4.2s clip')).toBeInTheDocument();
      expect(screen.getByText('5.0s clip')).toBeInTheDocument();
      // A clip saved with its length is not read again.
      expect(readDurationMock).toHaveBeenCalledTimes(1);
      expect(readDurationMock.mock.calls[0][0]).toBe(lengthUnread);
      await waitFor(() => {
        expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences)
          .toEqual({ count: 2, durationsSeconds: [5, 4.2] });
      });
      expect(setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:reference-videos:user-1').at(-1)?.[1])
        .toEqual([
          expect.objectContaining({ id: 'saved-clip', durationSeconds: 5 }),
          expect.objectContaining({ id: 'unread-clip', durationSeconds: 4.2 }),
        ]);
    });

    it('leaves out a saved clip taken off while its length is read', async () => {
      const lengthUnread = new File(['video-bytes'], 'harbour.mov', { type: 'video/quicktime' });
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
        key === 'create-video:reference-videos:user-1'
          ? [{ id: 'unread-clip', displayName: 'Harbour', durationSeconds: null, file: lengthUnread }]
          : []
      ));
      let answer: (seconds: number) => void = () => undefined;
      readDurationMock.mockImplementationOnce(() => new Promise<number>((resolve) => { answer = resolve; }));
      render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      expect(await screen.findByText('Duration unavailable')).toBeInTheDocument();
      await waitFor(() => expect(readDurationMock.mock.calls.at(-1)?.[0]).toBe(lengthUnread));

      fireEvent.click(screen.getByRole('button', { name: 'Remove Harbour' }));
      await confirmRemoval();
      await waitFor(() => expect(screen.queryByDisplayValue('Harbour')).toBeNull());
      setPersistedMediaRecordsMock.mockClear();
      await act(async () => {
        answer(4.2);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(screen.queryByDisplayValue('Harbour')).toBeNull();
      expect(setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:reference-videos:user-1')).toEqual([]);
    });

    /**
     * A clip and a track are named and mentioned as a picture is (owner, 2026-12-28: "Build for all").
     * Until then only Kling 3.0's clips were: a prompt that named any other clip was refused as an
     * unknown mention, under a line that said to type "@" to use a reference.
     */
    describe('mentioned by their @handles', () => {
      const picturesInput = 'input[type="file"][accept="image/*"][multiple]';
      const promptBox = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/) as HTMLTextAreaElement;
      const file = (name: string, type: string) => new File([name], name, { type });

      /** The handles on one kind's tiles, in their order: each is the button that inserts it. */
      function handlesOf(kind: 'images' | 'videos' | 'audio') {
        return screen.queryAllByRole('list', { name: `Reference ${kind}` })
          .flatMap((list) => within(list).queryAllByRole('button', { name: /^Insert @/ }))
          .map((button) => button.getAttribute('aria-label')!.replace('Insert ', ''));
      }

      async function attach(container: HTMLElement, kinds: { picture?: boolean; clip?: boolean; track?: boolean }) {
        if (kinds.picture) {
          fireEvent.change(container.querySelector<HTMLInputElement>(picturesInput)!, { target: { files: [file('hero.png', 'image/png')] } });
          await waitFor(() => expect(handlesOf('images')).toHaveLength(1));
        }
        if (kinds.clip) {
          fireEvent.change(container.querySelector<HTMLInputElement>(clipInput)!, { target: { files: [file('walk.mp4', 'video/mp4')] } });
          await waitFor(() => expect(handlesOf('videos')).toHaveLength(1));
        }
        if (kinds.track) {
          fireEvent.change(container.querySelector<HTMLInputElement>(trackInput)!, { target: { files: [file('voice.mp3', 'audio/mpeg')] } });
          await waitFor(() => expect(handlesOf('audio')).toHaveLength(1));
        }
      }

      function rename(placeholder: string, name: string) {
        const field = screen.getByPlaceholderText(placeholder);
        fireEvent.change(field, { target: { value: name } });
        fireEvent.keyDown(field, { key: 'Enter' });
      }

      const lastEnhanceReferences = () => (
        (enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { context?: EnhancerContext } | undefined)?.context?.elementReferences
      );

      it('puts a clip’s and a track’s handle in the prompt, and sends each with its file', async () => {
        const view = render(<CreateVideoClient prefill={{ model: 'happywan' }} />);
        await openReferences();
        await attach(view.container, { clip: true, track: true });
        expect(handlesOf('videos')).toEqual(['@video_reference_1']);
        expect(handlesOf('audio')).toEqual(['@audio_reference_1']);

        fireEvent.change(promptBox(), { target: { value: 'Redraw as 2D anime' } });
        fireEvent.click(screen.getByRole('button', { name: 'Insert @video_reference_1' }));
        fireEvent.click(screen.getByRole('button', { name: 'Insert @audio_reference_1' }));
        expect(promptBox().value).toContain('@video_reference_1');
        expect(promptBox().value).toContain('@audio_reference_1');
        expect(screen.queryByText(/Unknown element mention/)).toBeNull();
        expect(screen.queryByText(/On standby here/)).toBeNull();

        const words = 'Redraw @video_reference_1 as 2D anime, cut to the beat of @audio_reference_1.';
        fireEvent.change(promptBox(), { target: { value: words } });
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        // The handles go as they are written: the start is what turns each into the model's own word.
        expect(postedRun().prompt).toBe(words);
        expect(postedInputs('videoReferences')).toEqual([expect.objectContaining({ handle: '@video_reference_1' })]);
        expect(postedInputs('audioReferences')).toEqual([expect.objectContaining({ handle: '@audio_reference_1' })]);
      });

      it('offers the run’s pictures, clips and tracks in the "@" menu, each drawn as what it is', async () => {
        const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
        await openReferences();
        await attach(view.container, { picture: true, clip: true, track: true });

        fireEvent.change(promptBox(), { target: { value: 'She dances like @' } });
        await waitFor(() => expect(promptMentionMenu()).not.toBeNull());
        const options = within(promptMentionMenu()!).getAllByRole('option');
        expect(options.map((option) => option.getAttribute('aria-label'))).toEqual([
          'Insert @element_1, Element 1',
          'Insert @video_reference_1, Video reference 1',
          'Insert @audio_reference_1, Audio reference 1',
        ]);
        // A picture is shown, a clip by its first moment, and a track, with nothing to see, as a note.
        expect(options.map((option) => [Boolean(option.querySelector('img')), Boolean(option.querySelector('video')), Boolean(option.querySelector('svg.lucide-music-2, svg.lucide-music2'))]))
          .toEqual([[true, false, false], [false, true, false], [false, false, true]]);

        fireEvent.click(options[1]);
        expect(promptBox()).toHaveValue('She dances like @video_reference_1');
      });

      it.each([
        ['clip', { clip: true }, 'Rename clip', '@video_reference_1', 'create-video:reference-videos:user-1'],
        ['track', { track: true }, 'Rename track', '@audio_reference_1', 'create-video:reference-audios:user-1'],
      ] as const)('gives a renamed %s the handle of its new name, and the prompt and the saved draft follow', async (_kind, attached, placeholder, first, savedUnder) => {
        const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
        await openReferences();
        await attach(view.container, attached);
        fireEvent.change(promptBox(), { target: { value: `Follow ${first}, then ${first} again.` } });

        rename(placeholder, 'Harbour dance');

        expect(await screen.findByRole('button', { name: 'Insert @harbour_dance' })).toBeInTheDocument();
        expect(promptBox()).toHaveValue('Follow @harbour_dance, then @harbour_dance again.');
        expect(screen.queryByText(/Unknown element mention/)).toBeNull();
        await waitFor(() => expect(setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === savedUnder).at(-1)?.[1])
          .toEqual([expect.objectContaining({ displayName: 'Harbour dance', handle: '@harbour_dance' })]));
      });

      it('gives no two references of a run one handle, whichever kind they are', async () => {
        const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
        await openReferences();
        await attach(view.container, { picture: true, clip: true, track: true });

        rename('Rename element', 'Hero');
        await waitFor(() => expect(handlesOf('images')).toEqual(['@hero']));
        rename('Rename clip', 'Hero');
        await waitFor(() => expect(handlesOf('videos')).toEqual(['@hero_2']));
        rename('Rename track', 'Hero');
        await waitFor(() => expect(handlesOf('audio')).toEqual(['@hero_3']));

        // A picture named after a clip steps past the clip's, too.
        rename('Rename clip', 'Harbour');
        await waitFor(() => expect(handlesOf('videos')).toEqual(['@harbour']));
        rename('Rename element', 'Harbour');
        await waitFor(() => expect(handlesOf('images')).toEqual(['@harbour_2']));
      });

      it('brings a saved clip back under its handle, and names one saved before clips had any', async () => {
        getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
          key === 'create-video:reference-videos:user-1'
            ? [
              { id: 'named', displayName: 'Camera move', handle: '@dance', durationSeconds: 5, file: file('named.mp4', 'video/mp4') },
              { id: 'unnamed', displayName: 'Harbour walk', durationSeconds: 5, file: file('unnamed.mp4', 'video/mp4') },
            ]
            : []
        ));
        render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);

        await waitFor(() => expect(handlesOf('videos')).toEqual(['@dance', '@harbour_walk']));
      });

      it('writes a clip’s mention as its name when the run goes back to frames', async () => {
        const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
        await openReferences();
        await attach(view.container, { clip: true });
        fireEvent.change(promptBox(), { target: { value: 'She dances like @video_reference_1 at dusk.' } });

        await chooseInputs('Frames');
        const dialog = await screen.findByRole('alertdialog', { name: 'Switch to frames?' });
        expect(dialog).toHaveAccessibleDescription(
          'MiniMax H3 takes frames or references, not both. Your reference is cleared. In your prompt, @video_reference_1 becomes “Video reference 1”.',
        );
        fireEvent.click(within(dialog).getByRole('button', { name: 'Switch to frames' }));

        await waitFor(() => expect(promptBox()).toHaveValue('She dances like Video reference 1 at dusk.'));
        expect(screen.queryByText(/Unknown element mention/)).toBeNull();
      });

      it('says a clip the prompt names is on standby on a model that takes none', async () => {
        getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
          key === 'create-video:reference-videos:user-1'
            ? [{ id: 'saved', displayName: 'Dance', handle: '@dance', durationSeconds: 5, file: file('dance.mp4', 'video/mp4') }]
            : []
        ));
        render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
        await screen.findByText('Saved references are on standby');
        fireEvent.change(promptBox(), { target: { value: 'She moves like @dance at dusk.' } });

        expect(screen.getByText(/On standby here:/)).toHaveTextContent('On standby here: @dance');
        fireEvent.click(generateButton());
        // The handle stands in a box of its own inside the line.
        expect((await screen.findByText(/^Kling O3 cannot use/)).textContent)
          .toBe('Kling O3 cannot use @dance. Remove it from the prompt, or pick a model that takes reusable references.');
        expect(postedRun()).toBeUndefined();
      });

      it('tells the enhancer which names are a clip’s and a track’s', async () => {
        const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
        await openReferences();
        await attach(view.container, { picture: true, clip: true, track: true });

        await waitFor(() => expect(lastEnhanceReferences()).toEqual([
          { handle: '@element_1', displayName: 'Element 1' },
          { handle: '@video_reference_1', displayName: 'Video reference 1', kind: 'video' },
          { handle: '@audio_reference_1', displayName: 'Audio reference 1', kind: 'audio' },
        ]));
      });

      // The catalog's word, not the page's: until the release is out, and after a rollback of it, the
      // server's own copy of the slot says a clip takes no name, so the page offers none.
      it('names no clip or track while the published catalog says they take none', async () => {
        readCatalogBeforeReferenceHandles();
        const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
        await openReferences();
        fireEvent.change(view.container.querySelector<HTMLInputElement>(clipInput)!, { target: { files: [file('walk.mp4', 'video/mp4')] } });
        expect(await screen.findByText('Video reference 1')).toBeInTheDocument();
        fireEvent.change(view.container.querySelector<HTMLInputElement>(trackInput)!, { target: { files: [file('voice.mp3', 'audio/mpeg')] } });
        expect(await screen.findByText('Audio reference 1')).toBeInTheDocument();

        expect(handlesOf('videos')).toEqual([]);
        expect(handlesOf('audio')).toEqual([]);
        expect(screen.queryByPlaceholderText('Rename clip')).toBeNull();
        expect(lastEnhanceReferences() ?? []).toEqual([]);
        // The clip is in the run, so a mention of it is not "on standby": nothing answers to it.
        fireEvent.change(promptBox(), { target: { value: 'She dances like @video_reference_1 at dusk.' } });
        expect(screen.getByText(/Unknown element mention:/)).toHaveTextContent('Unknown element mention: @video_reference_1');

        fireEvent.change(promptBox(), { target: { value: runPrompt } });
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        for (const input of [...postedInputs('videoReferences'), ...postedInputs('audioReferences')]) expect(input).not.toHaveProperty('handle');
        expect(postedInputs('videoReferences')).toHaveLength(1);
        expect(postedInputs('audioReferences')).toHaveLength(1);
      });
    });

    it('keeps the note about prepared assets on a Seedance 2.5 track', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await openReferences();
      await screen.findByLabelText('Add audio');

      fireEvent.change(view.container.querySelector<HTMLInputElement>(trackInput)!, {
        target: { files: [new File(['audio-bytes'], 'voice.mp3', { type: 'audio/mpeg' })] },
      });

      expect(await screen.findByText('Uses URL fallback until prepared')).toBeInTheDocument();
      expect(screen.queryByText('6.5s track')).toBeNull();
    });

    /**
     * What each model's catalog entry takes, read from the slots the server
     * publishes. Kling 3.0's clips are named video elements, a slot of their own
     * with a panel of their own, so they are not counted here.
     */
    // Models offered nowhere too, so a retired one is read off its own entry, not its absence.
    const publishedCatalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2, includeUnavailable: true });
    function publishedLimit(modelId: string, slotKey: 'videoReferences' | 'audioReferences') {
      const entry = publishedCatalog.models.find((model) => model.id === modelId);
      return (entry?.inputModes ?? [])
        .flatMap((mode) => mode.slots)
        .find((slot) => slot.key === slotKey)?.max ?? 0;
    }

    it.each(Object.values(VIDEO_MODELS).map((model) => [model.displayName, model.id] as const))(
      '%s: has a place for a clip and for a track exactly where its catalog entry takes one',
      async (displayName, modelId) => {
        const takesClips = publishedLimit(modelId, 'videoReferences') > 0;
        const takesTracks = publishedLimit(modelId, 'audioReferences') > 0;
        const view = render(<CreateVideoClient prefill={{ model: modelId }} />);
        await screen.findByPlaceholderText(`Describe the ${displayName} scene in rich cinematic detail...`);
        await openReferences();

        // The references box has a file field for each kind it adds.
        expect(Boolean(screen.queryByLabelText('Add video'))).toBe(takesClips);
        expect(Boolean(view.container.querySelector(clipInput))).toBe(takesClips);
        expect(Boolean(screen.queryByLabelText('Add audio'))).toBe(takesTracks);
        expect(Boolean(view.container.querySelector(trackInput))).toBe(takesTracks);
      }
    );

    it('checks that table against models of every kind', () => {
      // A table that held no model with a clip, or none without, would prove nothing.
      const ids = Object.keys(VIDEO_MODELS);
      expect(ids.filter((id) => publishedLimit(id, 'audioReferences') > 0)).toContain('minimax-h3');
      expect(ids.filter((id) => publishedLimit(id, 'videoReferences') > 0 && publishedLimit(id, 'audioReferences') === 0))
        .toEqual(['gemini-omni-video', 'gemini-omni-1.1-flash']);
      expect(ids.filter((id) => publishedLimit(id, 'videoReferences') === 0)).toEqual(expect.arrayContaining([
        'kling-3.0-video',
        'kling-o3',
        'seedance-1.5-pro',
      ]));
    });
  });

  it('submits uploaded Kling video elements with handles', async () => {
    const view = render(<CreateVideoClient prefill={{}} />);
    const file = new File(['video-bytes'], 'motion-ref.mp4', { type: 'video/mp4' });
    const input = view.container.querySelector('input[accept="video/mp4,video/quicktime,.mp4,.mov"]') as HTMLInputElement | null;

    expect(input).not.toBeNull();
    fireEvent.change(input!, {
      target: { files: [file] },
    });

    await waitFor(() => {
      expect(screen.getAllByText('@video_element_1').length).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByPlaceholderText(/describe the kling 3\.0 cinematic scene/i), {
      target: {
        value: 'A dancer follows @video_element_1 with the same timing in a bright studio, cinematic smooth camera movement.',
      },
    });
    fireEvent.click(generateButton());

    // The session is read before anything is uploaded, so a lapsed one uploads nothing.
    await waitFor(() => expect(temporaryUploadMock).toHaveBeenCalledWith(file, pressedForUser1));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/generations',
        expect.objectContaining({ method: 'POST' })
      );
    });

    const postCall = fetchMock.mock.calls.find(([input, init]) => (
      String(input).includes('/api/generations') && init?.method === 'POST'
    ));
    const body = JSON.parse(String(postCall?.[1]?.body));
    const videoElements = body.inputs.filter((input: { slot: string }) => input.slot === 'videoElements');
    expect(videoElements).toHaveLength(1);
    expect(videoElements[0]).toMatchObject({
      handle: '@video_element_1',
      label: 'Video element 1',
    });
    expect(videoElements[0].url).toMatch(/^uploads\/user-1\/.+\.mp4$/);
    expect(videoElements[0].storagePath).toBe(videoElements[0].url);
  });

  /**
   * An element's @handle follows its name, on both of this page's reference cards.
   * A renamed Kling clip kept its old handle (2026-10-02), so the prompt and the
   * shots went on naming "@video_element_1" until the next page load gave the clip
   * the handle of its new name. A renamed image reference did take its new handle,
   * but that card built every handle from the names each time, which moved the
   * handle of a second reference with the same name and dropped a remix's.
   */
  describe('reference handles', () => {
    const KLING_RENAME = 'Rename video element';
    const IMAGE_RENAME = 'Rename element';
    const klingVideoInput = 'input[accept="video/mp4,video/quicktime,.mp4,.mov"]';
    const imageElementInput = 'input[type="file"][accept="image/*"][multiple]';

    function renameCard(container: HTMLElement, placeholder: string, index: number, nextName: string) {
      const field = container.querySelectorAll<HTMLInputElement>(`input[placeholder="${placeholder}"]`)[index];
      fireEvent.change(field, { target: { value: nextName } });
      fireEvent.keyDown(field, { key: 'Enter' });
    }

    /**
     * Types a name into a card's field and presses Escape, as a creator who thinks
     * better of a rename does. The field holds the focus, as it does on the page:
     * Escape leaves the field, and jsdom tells only the focused element that it
     * was left.
     */
    async function typeNameThenEscape(container: HTMLElement, placeholder: string, index: number, typedName: string) {
      const field = container.querySelectorAll<HTMLInputElement>(`input[placeholder="${placeholder}"]`)[index];
      act(() => field.focus());
      fireEvent.change(field, { target: { value: typedName } });
      expect(field).toHaveFocus();
      expect(field).toHaveValue(typedName);

      fireEvent.keyDown(field, { key: 'Escape' });
      // A rename saves the card and then rewrites the prompt. Give one the time to do both.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return field;
    }

    /** The @handle each card of one kind shows, in card order. */
    function cardHandles(container: HTMLElement, placeholder: string) {
      return Array.from(container.querySelectorAll<HTMLInputElement>(`input[placeholder="${placeholder}"]`)).map((field) => {
        // The card body is the name field's nearest ancestor that holds the Insert button (the
        // handle itself on a picture's card).
        let card = field.parentElement;
        while (card && !Array.from(card.querySelectorAll('button')).some((button) => /^Insert @/.test(button.getAttribute('aria-label') ?? ''))) {
          card = card.parentElement;
        }
        return Array.from(card?.querySelectorAll('span') ?? [])
          .find((span) => /^@\w+$/.test(span.textContent ?? ''))?.textContent ?? null;
      });
    }

    function promptBox() {
      return screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);
    }

    function addKlingClip(container: HTMLElement, name: string) {
      const input = container.querySelector<HTMLInputElement>(klingVideoInput);
      expect(input).not.toBeNull();
      fireEvent.change(input!, { target: { files: [new File(['video-bytes'], name, { type: 'video/mp4' })] } });
    }

    it('gives a renamed Kling clip the handle of its new name, and the prompt follows', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      fireEvent.change(promptBox(), { target: { value: 'A dancer follows @video_element_1, then @video_element_1 again.' } });

      renameCard(view.container, KLING_RENAME, 0, 'Red jacket');

      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@red_jacket']));
      expect(promptBox()).toHaveValue('A dancer follows @red_jacket, then @red_jacket again.');
      // Nothing on the page still offers the old handle, and the prompt has no stale mention.
      expect(screen.queryByText('@video_element_1')).not.toBeInTheDocument();
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it('rewrites the prompt with a renamed Kling clip’s handle before the clip’s write is done', async () => {
      // The rename takes its new handle at once. A Generate pressed while the clip's write ran (its
      // press blurs the name field) read the new handle beside the old prompt, and refused
      // "Unknown element mention: @video_element_1".
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));
      fireEvent.change(promptBox(), { target: { value: 'A dancer follows @video_element_1.' } });
      let finishWrite: (() => void) | null = null;
      setPersistedMediaRecordsMock.mockImplementationOnce(() => new Promise<void>((resolve) => { finishWrite = resolve; }));

      renameCard(view.container, KLING_RENAME, 0, 'Red jacket');

      await waitFor(() => expect(finishWrite).not.toBeNull());
      expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@red_jacket']);
      expect(promptBox()).toHaveValue('A dancer follows @red_jacket.');
      await act(async () => finishWrite!());
    });

    it('rewrites the mention in every shot prompt when a Kling clip is renamed', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      chooseMultiShot();
      fireEvent.change(await screen.findByPlaceholderText('Describe shot 1...'), {
        target: { value: 'Open on @video_element_1 in the rain' },
      });

      renameCard(view.container, KLING_RENAME, 0, 'Red jacket');

      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@red_jacket']));
      expect(screen.getByPlaceholderText('Describe shot 1...')).toHaveValue('Open on @red_jacket in the rain');
    });

    // What a Kling 3.0 shot prompt does with its clips' handles: it offers them at "@",
    // reads the shots for them before a run, and tells Enhance about them. A Kling O3
    // shot prompt does the same with its subjects (see "Kling O3 subject handles").
    it('offers a Kling clip under a shot prompt at "@", and inserts the handle picked', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      chooseMultiShot();
      const shot = await screen.findByPlaceholderText('Describe shot 1...');
      expect(shotMentionPanelState()).toBeNull();

      // The clip is called "Video element 1", so this is how a creator starts to look for it.
      fireEvent.change(shot, { target: { value: 'Open on @V' } });

      expect(shotMentionPanelState()).toEqual({
        title: 'Video elements',
        count: '1 video element',
        offers: ['@video_element_1'],
        empty: null,
      });

      fireEvent.click(shotMentionPanel()!.querySelector('button')!);

      expect(shot).toHaveValue('Open on @video_element_1');
      expect(shotMentionPanelState()).toBeNull();
    });

    it('counts each mention of a Kling clip in a shot as the 37 characters Kie counts', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));
      chooseMultiShot();
      const shot = await screen.findByPlaceholderText('Describe shot 1...');
      const generate = () => generateButton();

      // 479 characters as typed; 500 as Kie counts the 16-character handle's one mention.
      const atLimit = `${'a'.repeat(500 - 37 - 1)} @video_element_1`;
      fireEvent.change(shot, { target: { value: atLimit } });
      expect(screen.getByText('500 / 500')).toHaveAttribute('data-state', 'near');
      expect(generate()).toBeEnabled();

      fireEvent.change(shot, { target: { value: `a${atLimit}` } });
      expect(screen.getByText('501 / 500')).toHaveAttribute('data-state', 'over');
      expect(screen.getByText('Shot 1: Kling 3.0 Cinematic shot prompts support up to 500 characters, counting each video element mention as 37.')).toBeInTheDocument();
      expect(generate()).toBeDisabled();
    });

    it('stops a multi-shot run at a mention no Kling clip has, before the clip is uploaded', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      chooseMultiShot();
      // One letter short.
      fireEvent.change(await screen.findByPlaceholderText('Describe shot 1...'), {
        target: { value: 'Open on @video_elemnt_1 in the rain, slow push in.' },
      });
      fireEvent.click(generateButton());

      expect(await unknownMentionLine()).toBe('Unknown element mention: @video_elemnt_1');
      expect(temporaryUploadMock).not.toHaveBeenCalled();
      expect(postedRun()).toBeUndefined();
    });

    it('sends a multi-shot run whose shot mentions its Kling clip', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      chooseMultiShot();
      fireEvent.change(await screen.findByPlaceholderText('Describe shot 1...'), {
        target: { value: 'Open on @video_element_1 in the rain, slow push in.' },
      });
      fireEvent.click(generateButton());

      await waitFor(() => expect(postedRun()).toBeDefined());
      const run = postedRun();
      expect(run.settings).toMatchObject({ isMultiShot: true });
      expect(run.shots).toEqual([{ prompt: 'Open on @video_element_1 in the rain, slow push in.', duration: 5 }]);
      expect(
        run.inputs
          .filter((input: { slot: string }) => input.slot === 'videoElements')
          .map((input: { handle: string }) => input.handle)
      ).toEqual(['@video_element_1']);
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it("tells a shot's Enhance button about the Kling clips", async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      chooseMultiShot();
      await screen.findByPlaceholderText('Describe shot 1...');

      expect(shotEnhanceButton(0)?.context?.elementReferences).toEqual([
        { handle: '@video_element_1', displayName: 'Video element 1' },
      ]);
    });

    it('accepts the new handle typed by hand straight after a Kling clip is renamed', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toHaveLength(1));

      renameCard(view.container, KLING_RENAME, 0, 'Red jacket');
      await waitFor(() => expect(screen.getByDisplayValue('Red jacket')).toBeInTheDocument());
      fireEvent.change(promptBox(), { target: { value: 'A dancer follows @red_jacket across the stage' } });

      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@red_jacket']);
    });

    // Escape in a name field renamed the card to what had been typed (2026-10-03).
    it('puts the old name back when Escape is pressed in a Kling clip name field', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));
      fireEvent.change(promptBox(), { target: { value: 'A dancer follows @video_element_1 across the stage' } });

      const field = await typeNameThenEscape(view.container, KLING_RENAME, 0, 'Red jacket');

      // Escape left the field, and nothing took the name that was typed.
      expect(field).not.toHaveFocus();
      expect(field).toHaveValue('Video element 1');
      expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']);
      expect(promptBox()).toHaveValue('A dancer follows @video_element_1 across the stage');
      const savedNames = setPersistedMediaRecordsMock.mock.calls
        .filter(([key]) => key === 'create-video:kling-video-elements:user-1')
        .flatMap(([, records]) => records.map((record) => record.displayName));
      expect(savedNames).not.toContain('Red jacket');
    });

    // A named clip's details: its name, Insert, Replace (it keeps the handle) and Remove, which
    // takes the handle out of the prompt too (owner, 2026-11-08).
    it('opens a Kling clip with its details, and a Remove there takes its handle out of the prompt', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));
      fireEvent.change(promptBox(), { target: { value: 'A dancer follows @video_element_1 across the stage' } });
      // Replace: another clip under the same name and handle.
      const replace = screen.getByRole('button', { name: 'Replace @video_element_1 with another clip' });
      const fresh = new File(['other-bytes'], 'other.mp4', { type: 'video/mp4' });
      setPersistedMediaRecordsMock.mockClear();
      fireEvent.change(replace.nextElementSibling as HTMLInputElement, { target: { files: [fresh] } });
      await waitFor(() => expect(setPersistedMediaRecordsMock.mock.calls.some(([key]) => key === 'create-video:kling-video-elements:user-1')).toBe(true));
      const replaced = setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:kling-video-elements:user-1').at(-1)?.[1];
      expect(replaced).toEqual([expect.objectContaining({ displayName: 'Video element 1', handle: '@video_element_1', file: fresh })]);

      fireEvent.click(screen.getByRole('button', { name: 'Preview Video element 1' }));
      const details = await screen.findByRole('dialog', { name: 'Reference details' });
      expect(within(details).getByRole('textbox', { name: 'Reference name' })).toHaveValue('Video element 1');
      expect(within(details).getByRole('button', { name: 'Insert @video_element_1' })).toBeInTheDocument();
      expect(within(details).getByRole('button', { name: 'Replace media, keeps @video_element_1' })).toBeInTheDocument();

      fireEvent.click(within(details).getByRole('button', { name: 'Remove reference' }));
      const asked = await screen.findByRole('alertdialog', { name: 'Remove Video element 1?' });
      expect(asked).toHaveAccessibleDescription('Video element 1 and @video_element_1 will be removed from this draft.');
      await confirmRemoval();
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual([]));
      expect(promptBox()).toHaveValue('A dancer follows across the stage');
    });

    // Two quick Replaces on one clip: the later pick stands, however long the first takes to measure (review of #732).
    it('keeps the later of two quick Replaces on a Kling clip', async () => {
      let finishSlow: (seconds: number) => void = () => undefined;
      readDurationMock.mockImplementation((source: File | string) => (
        typeof source !== 'string' && source.name === 'slow.mp4'
          ? new Promise<number>((resolve) => { finishSlow = resolve; })
          : Promise.resolve(5)
      ));
      const view = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(view.container, 'clip.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1']));

      const picker = screen.getByRole('button', { name: 'Replace @video_element_1 with another clip' }).nextElementSibling as HTMLInputElement;
      const slow = new File(['slow'], 'slow.mp4', { type: 'video/mp4' });
      const quick = new File(['quick'], 'quick.mp4', { type: 'video/mp4' });
      setPersistedMediaRecordsMock.mockClear();
      fireEvent.change(picker, { target: { files: [slow] } });
      fireEvent.change(picker, { target: { files: [quick] } });
      const saved = () => setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:kling-video-elements:user-1');
      await waitFor(() => expect(saved().at(-1)?.[1]).toEqual([expect.objectContaining({ file: quick })]));

      const savesBefore = saved().length;
      await act(async () => {
        finishSlow(9);
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      // The slow pick, measured last, writes nothing over the later one.
      expect(saved()).toHaveLength(savesBefore);
      expect(saved().at(-1)?.[1]).toEqual([expect.objectContaining({ file: quick, handle: '@video_element_1' })]);
      expect(screen.getByRole('button', { name: 'Preview Video element 1' }).querySelector('video')?.getAttribute('src')).toContain('quick.mp4');
    });

    it('shows the same Kling clip handles after a reload as before it', async () => {
      const first = render(<CreateVideoClient prefill={{}} />);
      addKlingClip(first.container, 'first.mp4');
      await waitFor(() => expect(cardHandles(first.container, KLING_RENAME)).toHaveLength(1));
      addKlingClip(first.container, 'second.mp4');
      await waitFor(() => expect(cardHandles(first.container, KLING_RENAME)).toEqual(['@video_element_1', '@video_element_2']));

      // Two clips with one name: the second takes a numbered handle.
      renameCard(first.container, KLING_RENAME, 0, 'Dancer');
      await waitFor(() => expect(cardHandles(first.container, KLING_RENAME)).toEqual(['@dancer', '@video_element_2']));
      renameCard(first.container, KLING_RENAME, 1, 'Dancer');
      await waitFor(() => expect(cardHandles(first.container, KLING_RENAME)).toEqual(['@dancer', '@dancer_2']));
      // Renaming the first frees "@dancer". The second keeps the handle the prompt uses for it.
      renameCard(first.container, KLING_RENAME, 0, 'Red jacket');
      await waitFor(() => expect(cardHandles(first.container, KLING_RENAME)).toEqual(['@red_jacket', '@dancer_2']));

      // The reload: the page goes away, and the next one starts from what was saved.
      const saved = setPersistedMediaRecordsMock.mock.calls
        .filter(([key]) => key === 'create-video:kling-video-elements:user-1')
        .at(-1)?.[1] ?? [];
      expect(saved).toHaveLength(2);
      first.unmount();
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
        key === 'create-video:kling-video-elements:user-1' ? saved : []
      ));

      const second = render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(cardHandles(second.container, KLING_RENAME)).toEqual(['@red_jacket', '@dancer_2']));
    });

    it('keeps a restored Kling clip handle until its own clip is renamed', async () => {
      // The handles the original prompt was written with. Neither is the handle its
      // clip's name would give ("@opening_shot", "@closing_shot").
      stubRemix({
        generation: { id: 'gen-1', title: 'Harbour', prompt: '@lead crosses to @rival at dusk', category: 'video', model: 'kling-3.0-video' },
        result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
        inputs: {
          video: {
            referenceMode: 'elements',
            startFrame: null,
            endFrame: null,
            elements: [],
            referenceVideos: ['00', '01'].map((index) => ({
              kind: 'video' as const,
              storagePath: `generation_inputs/owner-1/gen-1/${index}-kling_video_element.mp4`,
              sourceGenerationId: 'gen-1',
              url: `https://signed.example.com/generation_inputs/owner-1/gen-1/${index}-kling_video_element.mp4`,
            })),
            referenceAudios: [],
          },
        },
        workflowSettings: {
          model: 'kling-3.0-video',
          klingVideoElements: [
            { id: 'remix-1', displayName: 'Opening shot', handle: '@lead' },
            { id: 'remix-2', displayName: 'Closing shot', handle: '@rival' },
          ],
        },
        restoreIssues: [],
      });

      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@lead', '@rival']));
      expect(promptBox()).toHaveValue('@lead crosses to @rival at dusk');

      // Renaming the other clip, and adding one, leave "@lead" alone.
      renameCard(view.container, KLING_RENAME, 1, 'Villain');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@lead', '@villain']));
      addKlingClip(view.container, 'third.mp4');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@lead', '@villain', '@video_element_3']));
      expect(promptBox()).toHaveValue('@lead crosses to @villain at dusk');

      renameCard(view.container, KLING_RENAME, 0, 'Captain');
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@captain', '@villain', '@video_element_3']));
      expect(promptBox()).toHaveValue('@captain crosses to @villain at dusk');
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    /**
     * A remix of someone else's Kling 3.0 run: it is given no settings naming its clips,
     * only the clips, each with the handle the prompt mentions it by where the run kept one.
     */
    const klingClipsRemix = (
      prompt: string,
      clips: Array<{ label: string; handle?: string }>,
      workflowSettings: Record<string, unknown> = {},
    ): RemixSourceBundle => ({
      generation: { id: 'gen-1', title: 'Harbour', prompt, category: 'video', model: 'kling-3.0-video' },
      result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [],
          referenceVideos: clips.map(({ label, handle }, index) => ({
            kind: 'video' as const,
            label,
            ...(handle ? { handle } : {}),
            storagePath: `generation_inputs/owner-1/gen-1/0${index}-reference_video.mp4`,
            sourceGenerationId: null,
            url: `https://signed.example.com/generation_inputs/owner-1/gen-1/0${index}-reference_video.mp4`,
          })),
          referenceAudios: [],
        },
      },
      workflowSettings: { model: 'kling-3.0-video', ...workflowSettings },
      restoreIssues: [],
    });
    const unhandedClips = (label: string, count: number) => Array.from({ length: count }, () => ({ label }));

    // The app names every clip "Reference Video", and the first was taken away before the
    // run, so neither handle is the one a clip's name and place would give.
    it('restores a Kling clip under the handle its remix bundle hands with it', async () => {
      stubRemix(klingClipsRemix('@reference_video_2 walks in, @reference_video_3 waves', [
        { label: 'Reference Video', handle: '@reference_video_2' },
        { label: 'Reference Video', handle: '@reference_video_3' },
      ]));

      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@reference_video_2', '@reference_video_3']));
      expect(promptBox()).toHaveValue('@reference_video_2 walks in, @reference_video_3 waves');
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    // A run kept before clips had handles hands them back with none, while its words still
    // name the handles its clips had. Rebuilt from name and place, they come back as the
    // source named them, unless the source lost a clip first.
    it('rebuilds a Kling clip handed without a handle from its name and place when that answers every mention', async () => {
      stubRemix(klingClipsRemix('@video_element_1 hands the cup to @video_element_2', [
        { label: 'Video element 1' },
        { label: 'Video element 2' },
      ]));

      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@video_element_1', '@video_element_2']));
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    // The same remix as the handed one above, from before handles were kept: rebuilt from
    // name and place, the second clip took "@reference_video_2", the first clip's mention,
    // without a word.
    it('names Kling clips handed without a handle past every mentioned handle when the rebuild leaves one unanswered', async () => {
      stubRemix(klingClipsRemix('@reference_video_2 walks in, @reference_video_3 waves', unhandedClips('Reference Video', 2)));

      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@reference_video', '@reference_video_4']));
      expect(promptBox()).toHaveValue('@reference_video_2 walks in, @reference_video_3 waves');
      // Held on the mentions no clip answers, for the creator to point them at the right clips.
      const notice = screen.getByText(/Unknown element mentions/);
      expect(notice.textContent).toContain('@reference_video_2');
      expect(notice.textContent).toContain('@reference_video_3');
    });

    it('reads the restored shots for the handles a Kling clip handed without one must not take', async () => {
      stubRemix(klingClipsRemix('', unhandedClips('Reference Video', 2), {
        isMultiShot: true,
        multiPrompts: [
          { id: 'shot-1', prompt: '@reference_video_2 walks in.', duration: 3 },
          { id: 'shot-2', prompt: '@reference_video_3 waves.', duration: 2 },
        ],
      }));

      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@reference_video', '@reference_video_4']));
    });

    it('gives a renamed image reference the handle of its new name, and the prompt follows', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Saved product', file: new File(['image'], 'saved.png', { type: 'image/png' }) },
      ]);
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@saved_product']));

      fireEvent.change(promptBox(), { target: { value: 'A slow orbit around @saved_product on a plinth' } });

      renameCard(view.container, IMAGE_RENAME, 0, 'Red jacket');

      await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@red_jacket']));
      expect(promptBox()).toHaveValue('A slow orbit around @red_jacket on a plinth');
      expect(screen.queryByText('@saved_product')).not.toBeInTheDocument();
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it('puts the old name back when Escape is pressed in an image reference name field', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Saved product', file: new File(['image'], 'saved.png', { type: 'image/png' }) },
      ]);
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@saved_product']));
      fireEvent.change(promptBox(), { target: { value: 'A slow orbit around @saved_product on a plinth' } });

      const field = await typeNameThenEscape(view.container, IMAGE_RENAME, 0, 'Dancer');

      // Escape left the field, and nothing took the name that was typed.
      expect(field).not.toHaveFocus();
      expect(field).toHaveValue('Saved product');
      expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@saved_product']);
      expect(promptBox()).toHaveValue('A slow orbit around @saved_product on a plinth');
      const savedNames = setPersistedImageElementRecordsMock.mock.calls
        .flatMap(([, records]) => records.map((record) => record.displayName));
      expect(savedNames).not.toContain('Dancer');
    });

    it('shows the same image reference handles after a reload as before it', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Dancer', file: new File(['one'], 'one.png', { type: 'image/png' }) },
      ]);
      const first = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await waitFor(() => expect(cardHandles(first.container, IMAGE_RENAME)).toEqual(['@dancer']));
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();

      // A second reference with the same name takes a numbered handle.
      const input = first.container.querySelector<HTMLInputElement>(imageElementInput);
      fireEvent.change(input!, { target: { files: [new File(['two'], 'two.png', { type: 'image/png' })] } });
      await waitFor(() => expect(cardHandles(first.container, IMAGE_RENAME)).toHaveLength(2));
      renameCard(first.container, IMAGE_RENAME, 1, 'Dancer');
      await waitFor(() => expect(cardHandles(first.container, IMAGE_RENAME)).toEqual(['@dancer', '@dancer_2']));
      // Renaming the first frees "@dancer". The second keeps the handle the prompt uses for it.
      renameCard(first.container, IMAGE_RENAME, 0, 'Red jacket');
      await waitFor(() => expect(cardHandles(first.container, IMAGE_RENAME)).toEqual(['@red_jacket', '@dancer_2']));

      const saved = setPersistedImageElementRecordsMock.mock.calls.at(-1)?.[1] ?? [];
      expect(saved).toHaveLength(2);
      first.unmount();
      getPersistedImageElementRecordsMock.mockResolvedValue(saved);

      const second = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await waitFor(() => expect(cardHandles(second.container, IMAGE_RENAME)).toEqual(['@red_jacket', '@dancer_2']));
    });

    it('keeps a restored image reference handle until its own reference is renamed', async () => {
      stubRemix({
        generation: { id: 'gen-1', title: 'Harbour', prompt: '@lead walks past @prop at dusk', category: 'video', model: 'seedance-2-5' },
        result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
        inputs: {
          video: {
            referenceMode: 'elements',
            startFrame: null,
            endFrame: null,
            elements: [
              { id: 'remix-1', displayName: 'Hero shot', handle: '@lead', url: 'https://signed.example.com/lead.png', storagePath: 'generation_inputs/owner-1/gen-1/00.png', sourceGenerationId: 'gen-1' },
              { id: 'remix-2', displayName: 'Umbrella', handle: '@prop', url: 'https://signed.example.com/prop.png', storagePath: 'generation_inputs/owner-1/gen-1/01.png', sourceGenerationId: 'gen-1' },
            ],
            referenceVideos: [],
            referenceAudios: [],
          },
        },
        workflowSettings: { model: 'seedance-2-5' },
        restoreIssues: [],
      });

      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
      expect(promptBox()).toHaveValue('@lead walks past @prop at dusk');
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();

      renameCard(view.container, IMAGE_RENAME, 1, 'Red umbrella');
      await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@red_umbrella']));
      expect(promptBox()).toHaveValue('@lead walks past @red_umbrella at dusk');

      renameCard(view.container, IMAGE_RENAME, 0, 'Captain');
      await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@captain', '@red_umbrella']));
      expect(promptBox()).toHaveValue('@captain walks past @red_umbrella at dusk');
    });

    /**
     * A remix brings a run's references back on every model that takes them. Only
     * the Seedance 2 family got them back (2026-10-04). On each other model the
     * restore dropped the run's image references, and its clips and tracks with
     * them, so the prompt came back with its mentions and no card, and the line
     * under it read "Unknown element mentions: @lead, @prop".
     */
    describe('restored by a remix', () => {
      const KEPT = 'generation_inputs/owner-1/gen-1';
      type KeptInputs = NonNullable<RemixSourceBundle['inputs']['video']>;

      const keptImage = (place: string, displayName: string, handle: string): KeptInputs['elements'][number] => ({
        id: `remix-${place}`,
        displayName,
        handle,
        url: `https://signed.example.com/${KEPT}/${place}-reference_image.png`,
        storagePath: `${KEPT}/${place}-reference_image.png`,
        sourceGenerationId: 'gen-1',
      });
      const keptMedia = <Kind extends 'image' | 'video' | 'audio'>(kind: Kind, file: string, label: string, durationSeconds?: number) => ({
        kind,
        label,
        storagePath: `${KEPT}/${file}`,
        sourceGenerationId: 'gen-1',
        url: `https://signed.example.com/${KEPT}/${file}`,
        ...(durationSeconds === undefined ? {} : { durationSeconds }),
      });
      // Neither handle is the one its reference's name would give ("@hero_shot",
      // "@umbrella"): the prompt was written with these.
      const LEAD = keptImage('00', 'Hero shot', '@lead');
      const PROP = keptImage('01', 'Umbrella', '@prop');
      const PROMPT = '@lead walks past @prop at dusk';
      const CLIP = keptMedia('video', '02-reference_video.mp4', 'Camera move', 4.5);
      const TRACK = keptMedia('audio', '03-reference_audio.mp3', 'Voice line', 6);

      /** What the server answers for a run that used references. */
      function referenceRun(model: string, overrides: {
        prompt?: string;
        settings?: Record<string, unknown>;
        video?: Partial<KeptInputs>;
      } = {}): RemixSourceBundle {
        return {
          generation: { id: 'gen-1', title: 'Harbour', prompt: overrides.prompt ?? PROMPT, category: 'video', model },
          result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
          inputs: {
            video: {
              referenceMode: 'elements',
              startFrame: null,
              endFrame: null,
              elements: [LEAD, PROP],
              referenceVideos: [],
              referenceAudios: [],
              ...overrides.video,
            },
          },
          workflowSettings: { model, referenceMode: 'elements', ...overrides.settings },
          restoreIssues: [],
        };
      }

      function renderRemix(bundle: RemixSourceBundle) {
        stubRemix(bundle);
        return render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      }

      /** The name on each image reference card, in card order. */
      function cardNames(container: HTMLElement) {
        return Array.from(container.querySelectorAll<HTMLInputElement>(`input[placeholder="${IMAGE_RENAME}"]`))
          .map((field) => field.value);
      }

      /** What the page last asked a price for. */
      function quotedRun() {
        return quoteStandIn.lastRequest();
      }

      /** The inputs of the run the page posted, as [slot, url, label] with a handle where the input has one. */
      function postedInputs() {
        return (postedRun().inputs as Array<{ slot: string; url: string; label: string; handle?: string }>)
          .map((input) => [input.slot, input.url, input.label, ...(input.handle ? [input.handle] : [])]);
      }

      it.each([
        ['Seedance 1.5 Pro', 'seedance-1.5-pro', {}],
        ['Wan 2.7', 'wan-2.7', {}],
        ['Kling O3', 'kling-o3', {}],
        ['MiniMax H3', 'minimax-h3', {}],
        ['HappyHorse 1.1', 'happyhorse-1.1', {}],
        ['Gemini Omni', 'gemini-omni-video', {}],
        ['Veo 3.1 Lite', 'veo-3.1', { mode: 'veo3_lite' }],
        // Tiers Kie retired on 2026-12-09: the remix opens on Lite, which takes the pictures.
        ['Veo 3.1 Fast', 'veo-3.1', { mode: 'veo3_fast' }],
        ['Veo 3.1 Quality', 'veo-3.1', { mode: 'veo3' }],
        ['Grok Imagine Video', 'grok-imagine-video', { mode: 'normal' }],
        ['Grok Imagine Video 1.5', 'grok-imagine-video-1.5', {}],
      ])('brings the image references of a %s run back under the handles its prompt mentions', async (_name, model, settings) => {
        const view = renderRemix(referenceRun(model, { settings }));

        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
        expect(cardNames(view.container)).toEqual(['Hero shot', 'Umbrella']);
        expect(screen.getByAltText('Hero shot')).toHaveAttribute('src', LEAD.url);
        expect(screen.getByAltText('Umbrella')).toHaveAttribute('src', PROP.url);
        expect(promptBox()).toHaveValue(PROMPT);
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it('says so when the remix opens on another tier than the original\'s, and only then', async () => {
        const retired = renderRemix(referenceRun('veo-3.1', { settings: { mode: 'veo3_fast' } }));
        await waitFor(() => expect(cardHandles(retired.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
        expect(screen.getByText(/Model settings changed\. Unsupported choices were reset/)).toBeInTheDocument();
        retired.unmount();

        const offered = renderRemix(referenceRun('veo-3.1', { settings: { mode: 'veo3_lite' } }));
        await waitFor(() => expect(cardHandles(offered.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
        expect(screen.queryByText(/Model settings changed/)).not.toBeInTheDocument();
      });

      it('brings the one image reference of a Grok Imagine run back', async () => {
        const prompt = '@lead walks along the harbour at dusk';
        const view = renderRemix(referenceRun('grok-imagine-video', {
          prompt,
          settings: { mode: 'normal' },
          video: { elements: [LEAD] },
        }));

        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead']));
        expect(screen.getByAltText('Hero shot')).toHaveAttribute('src', LEAD.url);
        expect(promptBox()).toHaveValue(prompt);
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it('sends a restored reference as the file the run kept, under its handle, and uploads nothing', async () => {
        const view = renderRemix(referenceRun('seedance-1.5-pro'));
        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));

        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        const run = postedRun();
        expect(run.modelId).toBe('seedance-1.5-pro');
        expect(run.prompt).toBe(PROMPT);
        expect(run.sourceGenerationId).toBe('gen-1');
        expect(run.settings.referenceMode).toBe('elements');
        expect(run.inputs).toEqual([LEAD, PROP].map((reference) => expect.objectContaining({
          slot: 'imageReferences',
          kind: 'image',
          url: reference.url,
          label: reference.displayName,
          handle: reference.handle,
          storagePath: reference.storagePath,
          sourceGenerationId: 'gen-1',
        })));
        expect(temporaryUploadMock).not.toHaveBeenCalled();
      });

      it('brings a Wan 2.7 run back with its first frame beside its references', async () => {
        const firstFrame = keptMedia('image', '02-start_frame.png', 'Start frame');
        const view = renderRemix(referenceRun('wan-2.7', { video: { startFrame: firstFrame } }));

        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
        // Wan 2.7 is the one model that takes a first frame together with references: its
        // references side keeps the start image, and nothing is left out.
        expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
        expect(screen.getByAltText('Start image')).toHaveAttribute('src', firstFrame.url);
        expect(screen.getByText('Wan 2.7 can start from it, with your references.')).toBeInTheDocument();
        expect(screen.queryByText(/is kept for Frames/)).not.toBeInTheDocument();

        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedInputs()).toEqual([
          ['imageReferences', LEAD.url, 'Hero shot', '@lead'],
          ['imageReferences', PROP.url, 'Umbrella', '@prop'],
          ['startFrame', firstFrame.url, 'Start frame'],
        ]);
      });

      it.each([
        ['Wan 2.7', 'wan-2.7'],
        ['MiniMax H3', 'minimax-h3'],
      ])('brings the reference clip and the track of a %s run back with their lengths', async (_name, model) => {
        const view = renderRemix(referenceRun(model, { video: { referenceVideos: [CLIP], referenceAudios: [TRACK] } }));

        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
        expect(screen.getByDisplayValue('Camera move')).toBeInTheDocument();
        expect(screen.getByText('4.5s clip')).toBeInTheDocument();
        expect(screen.getByDisplayValue('Voice line')).toBeInTheDocument();
        // The quote prices and caps a run by its clips and tracks, so it is told of them.
        await waitFor(() => {
          expect(quotedRun()?.modelId).toBe(model);
          expect(quotedRun()?.inputCounts).toMatchObject({ images: 2, videos: 1, audios: 1 });
          expect(quotedRun()?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [4.5] });
          expect(quotedRun()?.inputMetadata?.slots?.audioReferences).toEqual({ count: 1, durationsSeconds: [6] });
        });

        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedInputs()).toEqual([
          ['imageReferences', LEAD.url, 'Hero shot', '@lead'],
          ['imageReferences', PROP.url, 'Umbrella', '@prop'],
          ['videoReferences', CLIP.url, 'Camera move', '@camera_move'],
          ['audioReferences', TRACK.url, 'Voice line', '@voice_line'],
        ]);
        expect(temporaryUploadMock).not.toHaveBeenCalled();
      });

      it('brings a clip and a track back under the handles the prompt mentions, not those of their names', async () => {
        const prompt = '@lead dances like @dance to @song';
        renderRemix(referenceRun('happywan', {
          prompt,
          video: { referenceVideos: [{ ...CLIP, handle: '@dance' }], referenceAudios: [{ ...TRACK, handle: '@song' }] },
        }));

        expect(await screen.findByRole('button', { name: 'Insert @dance' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Insert @song' })).toBeInTheDocument();
        expect(promptBox()).toHaveValue(prompt);
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();

        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedInputs().slice(2)).toEqual([
          ['videoReferences', CLIP.url, 'Camera move', '@dance'],
          ['audioReferences', TRACK.url, 'Voice line', '@song'],
        ]);
      });

      it('brings the reference clip of a Gemini Omni run back', async () => {
        // A run with a clip and no image reference, so this reads the clip alone.
        const prompt = 'Follow the camera move of the clip through the harbour.';
        renderRemix(referenceRun('gemini-omni-video', { prompt, video: { elements: [], referenceVideos: [CLIP] } }));

        await waitFor(() => expect(screen.getByDisplayValue('Camera move')).toBeInTheDocument());
        expect(screen.getByText('4.5s clip')).toBeInTheDocument();
        expect(promptBox()).toHaveValue(prompt);
        await waitFor(() => {
          expect(quotedRun()?.modelId).toBe('gemini-omni-video');
          expect(quotedRun()?.inputCounts).toMatchObject({ images: 0, videos: 1 });
          expect(quotedRun()?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [4.5] });
        });

        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedInputs()).toEqual([['videoReferences', CLIP.url, 'Camera move', '@camera_move']]);
      });

      it('brings the clips of a Kling 3.0 run back as its video elements, and as nothing else', async () => {
        // The bundle hands a Kling clip over as a reference clip, and Kling 3.0 has no
        // slot for one: its clips are its video elements. Restored as a reference
        // clip too, it would wait on the standby card beside its own element.
        const view = renderRemix(referenceRun('kling-3.0-video', {
          prompt: '@dancer crosses the stage at dusk',
          settings: { klingVideoElements: [{ id: 'remix-1', displayName: 'Dancer', handle: '@dancer' }] },
          video: { elements: [], referenceVideos: [CLIP] },
        }));

        await waitFor(() => expect(cardHandles(view.container, KLING_RENAME)).toEqual(['@dancer']));
        expect(screen.queryByText('Saved references are on standby')).not.toBeInTheDocument();
        expect(screen.queryByText(/stays? saved/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it('brings back no more image references than the model takes, and says which mention is left without one', async () => {
        // A run holds no more than its model took, so this is a run whose model takes fewer
        // since, as a release can lower a cap: Veo 3.1 takes three image references.
        const view = renderRemix(referenceRun('veo-3.1', {
          settings: { mode: 'veo3_lite' },
          video: { elements: [LEAD, keptImage('02', 'Quay', '@quay'), keptImage('03', 'Lamp', '@lamp'), PROP] },
        }));

        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@quay', '@lamp']));
        expect(screen.queryByAltText('Umbrella')).not.toBeInTheDocument();
        expect(await unknownMentionLine()).toBe('Unknown element mention: @prop');
      });

      // The Seedance branch adds its own notice for a clip it cannot bring back. It used to
      // add it only when no notice stood yet, so a cap notice before it hid it (2026-10-20).
      it('tells a Seedance remix both that the cap left references out and that a clip did not come back', async () => {
        const six = Array.from({ length: 6 }, (_, index) => keptImage(`0${index}`, `Shot ${index + 1}`, `@shot_${index + 1}`));
        renderRemix(referenceRun('seedance-2', {
          prompt: 'The harbour at dusk',
          // An older run kept a prepared clip by its asset id alone, with no link to measure.
          settings: { referenceVideoUrls: ['prepared-clip-asset'] },
          video: { elements: six },
        }));

        expect(await screen.findByText(
          /Seedance 2 takes up to 5 reference images, so 5 of this run's 6 came back\. Some source media could not be restored automatically/,
        )).toBeInTheDocument();
      });

      // A run's saved Seedance assets follow its references, a lost one included. The remix
      // paired them by place among the references that came back, so after a lost one each
      // reference went out with the one before it's prepared asset, and Kie got that
      // picture in its place (2026-10-20).
      it('sends each restored Seedance reference with its own prepared asset after a lost one', async () => {
        const lost = { ...keptImage('09', 'Lost shot', '@lost'), url: null, storagePath: null };
        const prepared = (assetId: string) => ({
          assetId,
          assetType: 'Image' as const,
          status: 'active' as const,
          sourceUrl: null,
          error: null,
          lastCheckedAt: null,
        });
        const view = renderRemix(referenceRun('seedance-2', {
          settings: { seedanceAssets: { images: [prepared('asset-lost'), prepared('asset-lead'), prepared('asset-prop')], videos: [], audios: [] } },
          video: { elements: [lost, LEAD, PROP] },
        }));

        await waitFor(() => expect(cardHandles(view.container, IMAGE_RENAME)).toEqual(['@lead', '@prop']));
        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        expect((postedRun().inputs as Array<{ slot: string; url: string; assetId?: string | null }>)
          .filter((input) => input.slot === 'imageReferences')
          .map((input) => [input.url, input.assetId])).toEqual([
          [LEAD.url, 'asset-lead'],
          [PROP.url, 'asset-prop'],
        ]);
      });

      // The provider is sent a prepared clip by its asset's id, never by the link beside it, so a clip
      // paired with another's asset goes out as that other clip.
      describe('of a Seedance run with prepared clips', () => {
        const prepared = (assetId: string | null) => ({
          assetId, assetType: 'Video' as const, status: assetId ? 'active' as const : 'idle' as const, sourceUrl: null, error: null, lastCheckedAt: null,
        });
        const clip = (name: string, runPlace?: number) => ({ ...keptMedia('video', `${name}.mp4`, name, 5), ...(runPlace === undefined ? {} : { runPlace }) });
        /** The clips the run goes out with, each with the asset it is sent as, once the remix is on the form. */
        async function sentClips(answer: { clips: ReturnType<typeof clip>[]; assets: ReturnType<typeof prepared>[]; owner: boolean }) {
          stubRemix({
            ...referenceRun('seedance-2-5', {
              prompt: 'Two dancers cross the stage.',
              settings: { seedanceAssets: { images: [], videos: answer.assets, audios: [] } },
              video: { elements: [], referenceVideos: answer.clips },
            }),
            // The kept rows go to the run's owner alone.
            ...(answer.owner ? { inputMedia: [] } : {}),
          });
          render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          await screen.findByRole('button', { name: `Use as layout: ${answer.clips[0].label}` });
          fireEvent.click(generateButton());
          await waitFor(() => expect(postedRun()).toBeDefined());
          return (postedRun().inputs as Array<{ slot: string; label: string; url: string; assetId?: string | null }>)
            .filter((input) => input.slot === 'videoReferences')
            .map((input) => [input.label, input.url.endsWith(`/${input.label}.mp4`), input.assetId]);
        }

        it('sends each clip of the owner’s run as its own asset when an earlier clip was never kept', async () => {
          // The owner's settings hold the run's whole list: the lost first clip's asset is still in it.
          expect(await sentClips({
            owner: true, clips: [clip('second', 1), clip('third', 2)], assets: [prepared('asset-first'), prepared('asset-second'), prepared('asset-third')],
          })).toEqual([['second', true, 'asset-second'], ['third', true, 'asset-third']]);
        });

        it('reads anyone else’s list by the clips they were handed, which it was cut to', async () => {
          expect(await sentClips({
            owner: false, clips: [clip('second', 1), clip('third', 2)], assets: [prepared('asset-second'), prepared('asset-third')],
          })).toEqual([['second', true, 'asset-second'], ['third', true, 'asset-third']]);
        });

        it.each([['the owner’s', true], ['anyone else’s', false]])('sends %s run with every clip kept as it was sent', async (_whose, owner) => {
          expect(await sentClips({
            owner, clips: [clip('first', 0), clip('second', 1), clip('third', 2)], assets: [prepared('asset-first'), prepared(null), prepared('asset-third')],
          })).toEqual([['first', true, 'asset-first'], ['second', true, null], ['third', true, 'asset-third']]);
        });

        it('sends a clip of the owner’s whose place the run does not say by its own link, never as another clip’s asset', async () => {
          // A finished preview that lost its first clip: the answer has the second alone, and the list has both.
          expect(await sentClips({
            owner: true, clips: [clip('second')], assets: [prepared('asset-first'), prepared('asset-second')],
          })).toEqual([['second', true, null]]);
        });

        it('sends anyone else’s clip as its own asset where the run does not say its place, their list being in the answer’s order', async () => {
          expect(await sentClips({
            owner: false, clips: [clip('first'), clip('second')], assets: [prepared('asset-first'), prepared('asset-second')],
          })).toEqual([['first', true, 'asset-first'], ['second', true, 'asset-second']]);
        });
      });

      // The layout role (owner, 2026-12-20). Its rules have unit tests of their own
      // (`creator-layout-reference.test.ts`, `use-remix-source-read.test.tsx`): these hold the page to them.
      describe('of a layout run, or with a clip marked as the layout', () => {
        const WORDS = 'A courier runs through a night market, handheld.';
        const LINES = layoutRoleLines('numbered');

        // The answer leaves out a clip that was never kept, so a run's second clip can come first in it.
        it.each([
          ['Seedance 2.5', 'seedance-2-5', 'numbered'],
          ['Wan 2.7', 'wan-2.7', 'lowercase'],
        ] as const)('marks a %s run’s first clip by its place in the run, and no other clip', async (_name, model, grammar) => {
          const prompt = withLayoutBlock(WORDS, grammar);
          const run = (runPlace: number) => referenceRun(model, { prompt, video: { elements: [], referenceVideos: [{ ...CLIP, runPlace }] } });

          const second = renderRemix(run(1));
          expect(await screen.findByRole('button', { name: 'Use as layout: Camera move' })).toBeInTheDocument();
          expect(promptBox()).toHaveValue(WORDS);
          second.unmount();

          renderRemix(run(0));
          expect(await screen.findByRole('button', { name: 'Unmark layout: Camera move' })).toBeInTheDocument();
          expect(promptBox()).toHaveValue(prompt);
        });

        /** A form whose remix has not answered, on a model the creator picked, their own clip marked as its layout. */
        async function markWhileItLoads() {
          modelCatalogState.summaries = [{ id: 'seedance-2-5', kind: 'video', displayName: 'Seedance 2.5', description: 'Test multimodal video model' }];
          let release: () => void = () => undefined;
          stubRemix(
            referenceRun('seedance-2-5', { prompt: WORDS, video: { elements: [], referenceVideos: [{ ...CLIP, runPlace: 0 }] } }),
            { hold: new Promise<void>((resolve) => { release = resolve; }) },
          );
          const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
          await waitFor(() => expect(remixReads()).toHaveLength(1));
          chooseModel(view.container, 'Seedance 2.5');
          await chooseInputs('References');
          fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="video/*"]')!, {
            target: { files: [new File(['video'], 'blocking.mp4', { type: 'video/mp4' })] },
          });
          fireEvent.click(await screen.findByRole('button', { name: 'Use as layout: Video reference 1' }));
          await waitFor(() => expect(promptBox()).toHaveValue(`${LINES}\n\n`));
          return {
            /** The remix answers, and its own clip joins the creator's. */
            answer: async () => {
              await act(async () => release());
              expect(await screen.findByRole('button', { name: 'Use as layout: Camera move' })).toBeInTheDocument();
              expect(screen.getByRole('button', { name: 'Unmark layout: Video reference 1' })).toBeInTheDocument();
            },
          };
        }

        it('brings the original’s words in under the lines of a clip marked while it loads', async () => {
          const { answer } = await markWhileItLoads();
          await answer();
          expect(promptBox()).toHaveValue(`${LINES}\n\n${WORDS}`);
        });

        it.each([
          ['over the lines', `${LINES}\n\nA rooftop chase at dawn.`],
          ['in place of the lines, which stay deleted', 'A rooftop chase at dawn.'],
        ])('leaves the creator’s own words as they typed them, %s', async (_case, typed) => {
          const { answer } = await markWhileItLoads();
          fireEvent.change(promptBox(), { target: { value: typed } });
          await answer();
          expect(promptBox()).toHaveValue(typed);
        });
      });

      it('restores no image reference into a multi-shot run, where the page shows no reference card and sends none', async () => {
        const shots = [
          { id: 'shot-1', prompt: 'Open on the harbour in the rain, slow push in.', duration: 5 },
          { id: 'shot-2', prompt: 'Cut closer as the lamps come on.', duration: 5 },
        ];
        // Kling O3 is the one multi-shot model the reference table does not switch
        // off, and that is for its named subjects.
        renderRemix(referenceRun('kling-o3', {
          prompt: shots[0].prompt,
          settings: { isMultiShot: true, multiPrompts: shots },
        }));

        await waitFor(() => expect(screen.getByPlaceholderText('Describe shot 2...')).toHaveValue(shots[1].prompt));
        await waitFor(() => expect(quotedRun()?.modelId).toBe('kling-o3'));
        expect(quotedRun()?.settings?.isMultiShot).toBe(true);
        // One restored there would be held where the page has no card for it, and
        // the page would say so.
        expect(screen.queryByText('Reusable references are paused in multi-shot')).not.toBeInTheDocument();
      });

      it('brings a run that used frames back with its frames, and no reference card', async () => {
        const startFrame = keptMedia('image', '00-start_frame.png', 'Start frame');
        const endFrame = keptMedia('image', '01-end_frame.png', 'End frame');
        const prompt = 'A lighthouse at dusk, slow push in.';
        const view = renderRemix(referenceRun('seedance-1.5-pro', {
          prompt,
          settings: { referenceMode: 'frames' },
          video: { referenceMode: 'frames', startFrame, endFrame, elements: [] },
        }));

        await waitFor(() => expect(screen.getByAltText('Start image')).toHaveAttribute('src', startFrame.url));
        expect(screen.getByAltText('End image')).toHaveAttribute('src', endFrame.url);
        expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked();
        expect(cardHandles(view.container, IMAGE_RENAME)).toEqual([]);
        expect(promptBox()).toHaveValue(prompt);
      });
    });
  });

  /**
   * A Kling O3 subject's @handle is written in lower case, as every other handle
   * is. It kept the capitals of the subject's name ("@Hero_creator", 2026-10-03),
   * and the code that reads handles out of a prompt reads lower case only. Typed
   * the way the card showed it, the handle was not read, and the "@" panel shut at
   * its first capital. Typed in lower case it was refused as an unknown element,
   * although that is the spelling the server gives the provider.
   *
   * The handle is also kept with its subject, as an element's is on the other two
   * cards. It was built from the subjects' names each time the cards were drawn
   * (2026-10-03): a renamed subject left its old mention in the prompt and the
   * shots, and renaming or removing the first of two subjects with one name gave
   * its handle to the second, so a mention named another subject.
   */
  describe('Kling O3 subject handles', () => {
    function subjectFields(container: HTMLElement) {
      return Array.from(container.querySelectorAll<HTMLInputElement>('input[placeholder="Subject name"]'));
    }

    /** A subject's card: its name field's nearest ancestor that holds the image picker. */
    function subjectCard(field: HTMLInputElement) {
      let card = field.parentElement;
      while (card && !card.querySelector('input[type="file"]')) {
        card = card.parentElement;
      }
      return card;
    }

    /** The @handle each subject card shows, in card order. */
    function subjectHandles(container: HTMLElement) {
      return subjectFields(container).map((field) => (
        Array.from(subjectCard(field)?.querySelectorAll('span') ?? [])
          .find((span) => /^@\w+$/.test(span.textContent ?? ''))?.textContent ?? null
      ));
    }

    function promptBox() {
      return screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);
    }

    /** Types a name into a subject's name field and commits it with Enter. */
    function nameSubject(container: HTMLElement, index: number, name: string) {
      const field = subjectFields(container)[index];
      fireEvent.change(field, { target: { value: name } });
      fireEvent.keyDown(field, { key: 'Enter' });
    }

    async function renderWithSubjects(...names: string[]) {
      const view = render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
      await screen.findByText('Named subjects');
      for (const [index, name] of names.entries()) {
        fireEvent.click(screen.getByText('Add subject'));
        nameSubject(view.container, index, name);
        await waitFor(() => expect(subjectFields(view.container)[index]).toHaveValue(name));
      }
      return view;
    }

    /** Gives a subject its images. A subject is saved only once it has some. */
    async function attachImages(container: HTMLElement, index: number, names: string[]) {
      const card = subjectCard(subjectFields(container)[index]);
      const picker = card?.querySelector<HTMLInputElement>('input[type="file"]');
      expect(picker).not.toBeNull();
      fireEvent.change(picker!, {
        target: { files: names.map((name) => new File([name], name, { type: 'image/png' })) },
      });
      await waitFor(() => expect(card).toHaveTextContent(`${names.length}/4 images`));
    }

    it('says the named subjects replace frames and references for the run', async () => {
      // A subjects run sends neither side, so the inputs' line no longer invites a start image.
      await renderWithSubjects('Hero creator');
      expect(screen.getByText('Named subjects replace frames and references for this run.')).toBeInTheDocument();
    });

    it('writes the handle in lower case, on the card and where the prompt offers it', async () => {
      const view = await renderWithSubjects('Hero creator');

      expect(subjectHandles(view.container)).toEqual(['@hero_creator']);
      // Nothing on the page offers the handle in another spelling.
      expect(screen.queryByText('@Hero_creator')).not.toBeInTheDocument();
    });

    it('accepts the handle typed by hand', async () => {
      await renderWithSubjects('Hero creator');

      fireEvent.change(promptBox(), { target: { value: 'A scene with @hero_creator walking' } });

      expect(promptBox()).toHaveValue('A scene with @hero_creator walking');
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it('puts a subject\'s handle in the prompt from the Insert beside it', async () => {
      await renderWithSubjects('Hero creator');
      fireEvent.change(promptBox(), { target: { value: 'A scene with' } });

      fireEvent.click(screen.getByRole('button', { name: 'Insert @hero_creator' }));

      expect((promptBox() as HTMLTextAreaElement).value).toContain('@hero_creator');
    });

    it('keeps the "@" panel open at a capital letter, and inserts the handle from it', async () => {
      await renderWithSubjects('Hero creator');

      // The name is "Hero creator", so this is how a creator starts to look for it.
      fireEvent.change(promptBox(), { target: { value: 'A scene with @H' } });

      await waitFor(() => expect(promptMentionMenu()).not.toBeNull());
      fireEvent.click(within(promptMentionMenu()!).getByRole('option', { name: /^Insert @hero_creator,/ }));

      // What was typed is replaced by the handle as it is written.
      expect(promptBox()).toHaveValue('A scene with @hero_creator');
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it('numbers the later of two subjects whose names differ only by a capital', async () => {
      const view = await renderWithSubjects('Hero', 'hero');

      // The server reads both names as one handle, so the page must tell them apart itself.
      expect(subjectHandles(view.container)).toEqual(['@hero', '@hero_2']);
    });

    it('gives a renamed subject the handle of its new name, and the prompt follows', async () => {
      const view = await renderWithSubjects('Hero');
      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@hero']));

      fireEvent.change(promptBox(), { target: { value: '@hero walks in, then @hero waves.' } });

      nameSubject(view.container, 0, 'Villain');

      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@villain']));
      await waitFor(() => expect(promptBox()).toHaveValue('@villain walks in, then @villain waves.'));
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it('rewrites the mention in every shot prompt when a subject is renamed', async () => {
      const view = await renderWithSubjects('Hero');
      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@hero']));

      chooseMultiShot();
      fireEvent.change(await screen.findByPlaceholderText('Describe shot 1...'), {
        target: { value: 'Open on @hero in the rain' },
      });

      nameSubject(view.container, 0, 'Villain');

      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@villain']));
      await waitFor(() => expect(screen.getByPlaceholderText('Describe shot 1...')).toHaveValue('Open on @villain in the rain'));
    });

    it('leaves the second of two subjects with one name its handle when the first is renamed', async () => {
      const view = await renderWithSubjects('Hero', 'Hero');
      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@hero', '@hero_2']));

      fireEvent.change(promptBox(), { target: { value: '@hero hands the cup to @hero_2' } });

      nameSubject(view.container, 0, 'Villain');

      // Renaming the first frees "@hero". The second keeps the handle the prompt uses for it.
      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@villain', '@hero_2']));
      await waitFor(() => expect(promptBox()).toHaveValue('@villain hands the cup to @hero_2'));
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    // A subject's Remove asks, as every reference's does, and its handle leaves the prompt (review of #732).
    it('asks before removing a subject, and takes its handle out of the prompt', async () => {
      const view = await renderWithSubjects('Hero');
      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@hero']));
      fireEvent.change(promptBox(), { target: { value: '@hero walks on alone' } });

      fireEvent.click(screen.getByRole('button', { name: 'Remove Hero' }));
      const asked = await screen.findByRole('alertdialog', { name: 'Remove Hero?' });
      expect(asked).toHaveAccessibleDescription('Hero and @hero will be removed from this draft.');
      await confirmRemoval();

      await waitFor(() => expect(subjectFields(view.container)).toHaveLength(0));
      expect(promptBox()).toHaveValue('walks on alone');
    });

    it('leaves the second of two subjects with one name its handle when the first is removed', async () => {
      const view = await renderWithSubjects('Hero', 'Hero');
      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@hero', '@hero_2']));

      fireEvent.change(promptBox(), { target: { value: '@hero_2 walks on alone' } });

      fireEvent.click(screen.getAllByRole('button', { name: 'Remove Hero' })[0]);
      await confirmRemoval();

      await waitFor(() => expect(subjectFields(view.container)).toHaveLength(1));
      // The subject that is left is the one the prompt mentions.
      expect(subjectHandles(view.container)).toEqual(['@hero_2']);
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
    });

    it('sends the subject that is left under the handle the prompt mentions it by', async () => {
      const view = await renderWithSubjects('Hero', 'Hero');
      await attachImages(view.container, 1, ['second-front.png', 'second-side.png']);

      const prompt = '@hero_2 walks on alone through the bright studio, slow push in on the face.';
      fireEvent.change(promptBox(), { target: { value: prompt } });
      fireEvent.click(screen.getAllByRole('button', { name: 'Remove Hero' })[0]);
      await confirmRemoval();
      await waitFor(() => expect(subjectFields(view.container)).toHaveLength(1));

      fireEvent.click(generateButton());

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/generations',
          expect.objectContaining({ method: 'POST' })
        );
      });

      const postCall = fetchMock.mock.calls.find(([input, init]) => (
        String(input).includes('/api/generations') && init?.method === 'POST'
      ));
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.prompt).toBe(prompt);
      const subjectImages = body.inputs.filter((input: { slot: string }) => input.slot === 'subjectImages');
      expect(subjectImages.map((input: { handle: string; url: string }) => [input.handle, input.url])).toEqual([
        ['@hero_2', 'uploads/user-1/second-front.png'],
        ['@hero_2', 'uploads/user-1/second-side.png'],
      ]);
    });

    it('renames a subject when its name field is left or Enter is pressed, not while the name is typed', async () => {
      const view = await renderWithSubjects('Hero');
      fireEvent.change(promptBox(), { target: { value: 'A scene with @hero walking' } });
      const field = subjectFields(view.container)[0];

      // Half typed, the field reads "Vil". To the prompt the subject is still "@hero".
      fireEvent.change(field, { target: { value: 'Vil' } });
      expect(field).toHaveValue('Vil');
      expect(subjectHandles(view.container)).toEqual(['@hero']);
      expect(promptBox()).toHaveValue('A scene with @hero walking');
      expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();

      fireEvent.change(field, { target: { value: '  Villain ' } });
      fireEvent.blur(field);

      await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@villain']));
      expect(field).toHaveValue('Villain');
      expect(promptBox()).toHaveValue('A scene with @villain walking');
    });

    it('reads the mention being typed from the prompt as it stands, a frame after a rename rewrote it', async () => {
      const view = await renderWithSubjects('Hero');
      fireEvent.change(promptBox(), { target: { value: 'A scene with @hero' } });

      // The rename rewrites the prompt, and the page reads the mention at the caret
      // again once it has drawn that. The prompt is typed into before it gets there.
      nameSubject(view.container, 0, 'Villain');
      expect(promptBox()).toHaveValue('A scene with @villain');
      fireEvent.change(promptBox(), { target: { value: 'A scene with @villain and @V' } });
      await new Promise((resolve) => setTimeout(resolve, 60));

      // The menu is still at what was typed last, not at the prompt the rename left:
      // the pick takes the place of "@V", and the first @villain is named in the prompt.
      const suggestion = within(promptMentionMenu()!).getByRole('option', { name: /^Insert @villain,/ });
      expect(suggestion).toHaveAccessibleName('Insert @villain, Villain, already in the prompt');

      fireEvent.click(suggestion);

      expect(promptBox()).toHaveValue('A scene with @villain and @villain');
    });

    it('puts the old name back on Escape, and leaves the handle and the prompt alone', async () => {
      const view = await renderWithSubjects('Hero');
      fireEvent.change(promptBox(), { target: { value: 'A scene with @hero walking' } });
      const field = subjectFields(view.container)[0];

      // Escape takes the focus off the field, which must not take the typed name
      // with it. Only a field that has the focus can lose it.
      field.focus();
      fireEvent.change(field, { target: { value: 'Villain' } });
      fireEvent.keyDown(field, { key: 'Escape' });

      await waitFor(() => expect(field).toHaveValue('Hero'));
      expect(field).not.toHaveFocus();
      expect(subjectHandles(view.container)).toEqual(['@hero']);
      expect(promptBox()).toHaveValue('A scene with @hero walking');
    });

    it('keeps the name of a subject whose name field is left empty', async () => {
      const view = await renderWithSubjects('Hero');
      const field = subjectFields(view.container)[0];

      fireEvent.change(field, { target: { value: '   ' } });
      fireEvent.blur(field);

      await waitFor(() => expect(field).toHaveValue('Hero'));
      expect(subjectHandles(view.container)).toEqual(['@hero']);
    });

    it('calls a subject by its place when its name has nothing a handle can hold', async () => {
      const view = await renderWithSubjects('Hero', 'नायक');

      expect(subjectHandles(view.container)).toEqual(['@hero', '@subject_2']);
    });

    it('saves the handle with the subject, and shows the same handles after a reload', async () => {
      const first = await renderWithSubjects('Hero', 'Hero');
      await attachImages(first.container, 0, ['first-front.png', 'first-side.png']);
      await attachImages(first.container, 1, ['second-front.png', 'second-side.png']);

      // Renaming the first frees "@hero". The second keeps the handle the prompt uses for it.
      nameSubject(first.container, 0, 'Villain');
      await waitFor(() => expect(subjectHandles(first.container)).toEqual(['@villain', '@hero_2']));

      // The reload: the page goes away, and the next one starts from what was saved.
      const saved = setPersistedSubjectRecordsMock.mock.calls.at(-1)?.[1] ?? [];
      expect(saved.map((subject) => [subject.displayName, subject.handle])).toEqual([
        ['Villain', '@villain'],
        ['Hero', '@hero_2'],
      ]);
      first.unmount();
      getPersistedSubjectRecordsMock.mockResolvedValue(saved);

      const second = render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
      // Built from the names again, the second would come back as "@hero".
      await waitFor(() => expect(subjectHandles(second.container)).toEqual(['@villain', '@hero_2']));
    });

    it('sends each subject image under the handle the prompt mentions', async () => {
      const view = await renderWithSubjects('Hero creator');
      const picker = subjectCard(subjectFields(view.container)[0])?.querySelector<HTMLInputElement>('input[type="file"]');
      expect(picker).not.toBeNull();
      fireEvent.change(picker!, {
        target: {
          files: [
            new File(['front'], 'hero-front.png', { type: 'image/png' }),
            new File(['side'], 'hero-side.png', { type: 'image/png' }),
          ],
        },
      });
      await screen.findByText('2/4 images');

      const prompt = '@hero_creator lifts the serum and smiles at the camera in a bright studio, slow push in.';
      fireEvent.change(promptBox(), { target: { value: prompt } });
      fireEvent.click(generateButton());

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/generations',
          expect.objectContaining({ method: 'POST' })
        );
      });

      const postCall = fetchMock.mock.calls.find(([input, init]) => (
        String(input).includes('/api/generations') && init?.method === 'POST'
      ));
      const body = JSON.parse(String(postCall?.[1]?.body));
      expect(body.prompt).toBe(prompt);
      expect(body.settings.referenceMode).toBe('subjects');
      const subjectImages = body.inputs.filter((input: { slot: string }) => input.slot === 'subjectImages');
      expect(subjectImages.map((input: { handle: string; label: string }) => [input.handle, input.label])).toEqual([
        ['@hero_creator', 'Hero creator'],
        ['@hero_creator', 'Hero creator'],
      ]);
    });

    /**
     * A shot prompt takes a subject's handle the way the single prompt does. The
     * subject card says "mention its @handle in the prompt or shot prompts", but
     * in multi-shot mode nothing offered the handle: the "@" panel under a shot
     * opened for Kling 3.0's video elements only, and the row of handles to click
     * belongs to the single prompt's card. A mistyped handle went unnoticed too.
     * The page read shot prompts for unknown mentions on Kling 3.0 only, so a Kling
     * O3 run uploaded every subject image before the server refused it. And the
     * Enhance button of a shot was not told the subjects, so the enhancer had no
     * handle to keep (2026-10-03).
     */
    describe('in a shot prompt', () => {
      async function renderShotsWithSubjects(...names: string[]) {
        const view = await renderWithSubjects(...names);
        chooseMultiShot();
        await screen.findByPlaceholderText('Describe shot 1...');
        return view;
      }

      function shotBox(shot = 1) {
        return screen.getByPlaceholderText(`Describe shot ${shot}...`);
      }

      /** Gives the first subject the two images a run needs. */
      async function attachSubjectImages(container: HTMLElement) {
        const picker = subjectCard(subjectFields(container)[0])?.querySelector<HTMLInputElement>('input[type="file"]');
        expect(picker).not.toBeNull();
        fireEvent.change(picker!, {
          target: {
            files: [
              new File(['front'], 'hero-front.png', { type: 'image/png' }),
              new File(['side'], 'hero-side.png', { type: 'image/png' }),
            ],
          },
        });
        await screen.findByText('2/4 images');
      }

      it('offers the subjects under a shot prompt at "@", and finds one by its name', async () => {
        await renderShotsWithSubjects('Hero creator', 'Serum bottle');
        expect(shotMentionPanelState()).toBeNull();

        fireEvent.change(shotBox(), { target: { value: 'Open on @' } });

        expect(shotMentionPanelState()).toEqual({
          title: 'Subjects',
          count: '2 subjects',
          offers: ['@hero_creator', '@serum_bottle'],
          empty: null,
        });

        // The name is "Hero creator", so this is how a creator starts to look for it.
        fireEvent.change(shotBox(), { target: { value: 'Open on @H' } });

        expect(shotMentionPanelState()?.offers).toEqual(['@hero_creator']);
      });

      it('inserts the handle picked in place of what was typed', async () => {
        await renderShotsWithSubjects('Hero creator');

        fireEvent.change(shotBox(), { target: { value: 'Open on @H' } });
        expect(shotMentionPanelState()?.offers).toEqual(['@hero_creator']);

        fireEvent.click(shotMentionPanel()!.querySelector('button')!);

        expect(shotBox()).toHaveValue('Open on @hero_creator');
        expect(shotMentionPanelState()).toBeNull();
      });

      it('says so when no subject matches what was typed', async () => {
        await renderShotsWithSubjects('Hero creator');

        fireEvent.change(shotBox(), { target: { value: 'Open on @z' } });

        expect(shotMentionPanelState()).toEqual({
          title: 'Subjects',
          count: '0 subjects',
          offers: [],
          empty: 'No subjects match “@z”.',
        });
      });

      it('stops a run at a mention no subject has, before any subject image is uploaded', async () => {
        const view = await renderShotsWithSubjects('Hero creator');
        await attachSubjectImages(view.container);

        fireEvent.change(shotBox(), { target: { value: 'Open on @hero_creator in the rain, slow push in.' } });
        fireEvent.click(screen.getByText('Add New Shot'));
        // One letter short, in the second shot.
        fireEvent.change(await screen.findByPlaceholderText('Describe shot 2...'), {
          target: { value: 'Cut closer while @hero_creatr turns to the camera.' },
        });
        fireEvent.click(generateButton());

        // The words the server refuses the run with, said before anything is sent.
        expect(await unknownMentionLine()).toBe('Unknown element mention: @hero_creatr');
        expect(temporaryUploadMock).not.toHaveBeenCalled();
        expect(postedRun()).toBeUndefined();
      });

      it('sends a run whose shots mention its subjects', async () => {
        const view = await renderShotsWithSubjects('Hero creator');
        await attachSubjectImages(view.container);

        fireEvent.change(shotBox(), { target: { value: 'Open on @hero_creator in the rain, slow push in.' } });
        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        const run = postedRun();
        expect(run.settings).toMatchObject({ isMultiShot: true, referenceMode: 'subjects' });
        expect(run.shots).toEqual([{ prompt: 'Open on @hero_creator in the rain, slow push in.', duration: 5 }]);
        expect(
          run.inputs
            .filter((input: { slot: string }) => input.slot === 'subjectImages')
            .map((input: { handle: string }) => input.handle)
        ).toEqual(['@hero_creator', '@hero_creator']);
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it("tells a shot's Enhance button about the subjects, so the enhancer keeps their handles", async () => {
        await renderShotsWithSubjects('Hero creator');

        fireEvent.change(shotBox(), { target: { value: 'Open on @hero_creator in the rain' } });

        expect(shotEnhanceButton(0)?.prompt).toBe('Open on @hero_creator in the rain');
        expect(shotEnhanceButton(0)?.context?.elementReferences).toEqual([
          { handle: '@hero_creator', displayName: 'Hero creator' },
        ]);
      });
    });

    /**
     * A remix of a run that used named subjects brings the subjects back. A run
     * kept nothing of its subjects, so its remix restored the prompt with its
     * mentions and no subject card, and the line under the prompt read "Unknown
     * element mention: @hero" until the creator built a subject of that name
     * again (2026-10-03).
     *
     * A subject comes back under the handle the prompt was written with, which is
     * not always the handle its name would give, and with the pictures the run
     * kept of it.
     */
    describe('restored by a remix', () => {
      const KEPT = 'generation_inputs/owner-1/gen-1';
      const keptImage = (file: string, label: string): RemixResolvedSubject['images'][number] => ({
        kind: 'image',
        label,
        storagePath: `${KEPT}/${file}`,
        sourceGenerationId: null,
        url: `https://signed.example.com/${KEPT}/${file}`,
      });
      // Neither handle is the one its subject's name would give ("@hero_creator",
      // "@serum_bottle"): the creator renamed nothing, the prompt was written this way.
      const SUBJECTS: RemixResolvedSubject[] = [
        {
          handle: '@lead',
          displayName: 'Hero creator',
          images: ['00', '01', '02'].map((place) => keptImage(`${place}-subject_image.png`, 'Hero creator')),
        },
        {
          handle: '@bottle',
          displayName: 'Serum bottle',
          images: ['03', '04'].map((place) => keptImage(`${place}-subject_image.png`, 'Serum bottle')),
        },
      ];
      const PROMPT = '@lead lifts @bottle and smiles at the camera in a bright studio, slow push in.';

      function subjectRun(overrides: {
        prompt?: string;
        subjects?: RemixResolvedSubject[];
        workflowSettings?: Record<string, unknown>;
        restoreIssues?: string[];
      } = {}): RemixSourceBundle {
        return {
          generation: { id: 'gen-1', title: 'Serum launch', prompt: overrides.prompt ?? PROMPT, category: 'video', model: 'kling-o3' },
          result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
          inputs: {
            video: {
              referenceMode: 'elements',
              startFrame: null,
              endFrame: null,
              elements: [],
              referenceVideos: [],
              referenceAudios: [],
              subjects: overrides.subjects ?? SUBJECTS,
            },
          },
          workflowSettings: { model: 'kling-o3', referenceMode: 'elements', ...overrides.workflowSettings },
          restoreIssues: overrides.restoreIssues ?? [],
        };
      }

      /** The pictures on each subject card, in card order. */
      function subjectPictures(container: HTMLElement) {
        return subjectFields(container).map((field) => (
          Array.from(subjectCard(field)?.querySelectorAll('img') ?? []).map((picture) => picture.getAttribute('src'))
        ));
      }

      function renderRemix(bundle: RemixSourceBundle) {
        stubRemix(bundle);
        return render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      }

      it('brings each subject back with its name, its pictures and the handle the prompt mentions', async () => {
        const view = renderRemix(subjectRun());

        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@bottle']));
        expect(subjectFields(view.container).map((field) => field.value)).toEqual(['Hero creator', 'Serum bottle']);
        expect(subjectPictures(view.container)).toEqual([
          ['00', '01', '02'].map((place) => `https://signed.example.com/${KEPT}/${place}-subject_image.png`),
          ['03', '04'].map((place) => `https://signed.example.com/${KEPT}/${place}-subject_image.png`),
        ]);
        expect(subjectCard(subjectFields(view.container)[0])).toHaveTextContent('3/4 images');
        expect(subjectCard(subjectFields(view.container)[1])).toHaveTextContent('2/4 images');
        expect(promptBox()).toHaveValue(PROMPT);
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it('sends a restored picture as the file the run kept, and uploads nothing', async () => {
        const view = renderRemix(subjectRun());
        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@bottle']));

        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        const run = postedRun();
        expect(run.modelId).toBe('kling-o3');
        expect(run.prompt).toBe(PROMPT);
        expect(run.sourceGenerationId).toBe('gen-1');
        expect(run.settings.referenceMode).toBe('subjects');
        // The server reads who may use a kept file from its path, so the path is what is sent.
        expect(
          run.inputs
            .filter((input: { slot: string }) => input.slot === 'subjectImages')
            .map((input: { handle: string; label: string; url: string; storagePath: string }) => (
              [input.handle, input.label, input.url, input.storagePath]
            ))
        ).toEqual([
          ['@lead', 'Hero creator', `${KEPT}/00-subject_image.png`, `${KEPT}/00-subject_image.png`],
          ['@lead', 'Hero creator', `${KEPT}/01-subject_image.png`, `${KEPT}/01-subject_image.png`],
          ['@lead', 'Hero creator', `${KEPT}/02-subject_image.png`, `${KEPT}/02-subject_image.png`],
          ['@bottle', 'Serum bottle', `${KEPT}/03-subject_image.png`, `${KEPT}/03-subject_image.png`],
          ['@bottle', 'Serum bottle', `${KEPT}/04-subject_image.png`, `${KEPT}/04-subject_image.png`],
        ]);
        expect(temporaryUploadMock).not.toHaveBeenCalled();
      });

      it('keeps a restored handle until its own subject is renamed', async () => {
        const view = renderRemix(subjectRun());
        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@bottle']));

        // Renaming the other subject, and adding one, leave "@lead" alone.
        nameSubject(view.container, 1, 'Glass vial');
        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@glass_vial']));
        fireEvent.click(screen.getByText('Add subject'));
        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@glass_vial', '@subject_3']));
        expect(promptBox()).toHaveValue('@lead lifts @glass_vial and smiles at the camera in a bright studio, slow push in.');

        nameSubject(view.container, 0, 'Captain');
        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@captain', '@glass_vial', '@subject_3']));
        expect(promptBox()).toHaveValue('@captain lifts @glass_vial and smiles at the camera in a bright studio, slow push in.');
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it('brings the subjects of a multi-shot run back for its shots to mention', async () => {
        const shots = [
          { id: 'shot-1', prompt: 'Open on @lead in the rain, slow push in.', duration: 5 },
          { id: 'shot-2', prompt: 'Cut closer while @lead lifts @bottle to the light.', duration: 5 },
        ];
        const view = renderRemix(subjectRun({
          // A multi-shot run is saved under the prompt of its first shot.
          prompt: shots[0].prompt,
          workflowSettings: { isMultiShot: true, multiPrompts: shots },
        }));

        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@bottle']));
        expect(screen.getByPlaceholderText('Describe shot 2...')).toHaveValue(shots[1].prompt);

        fireEvent.click(generateButton());

        await waitFor(() => expect(postedRun()).toBeDefined());
        const run = postedRun();
        expect(run.shots).toEqual(shots.map(({ prompt, duration }) => ({ prompt, duration })));
        expect(
          run.inputs
            .filter((input: { slot: string }) => input.slot === 'subjectImages')
            .map((input: { handle: string }) => input.handle)
        ).toEqual(['@lead', '@lead', '@lead', '@bottle', '@bottle']);
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      it('brings a subject back without a picture the server could not hand over, and says some media is missing', async () => {
        const [lead, bottle] = SUBJECTS;
        const view = renderRemix(subjectRun({
          subjects: [
            lead,
            { ...bottle, images: [bottle.images[0], { ...bottle.images[1], url: null }] },
          ],
          restoreIssues: ['video-subject:Serum bottle'],
        }));

        // The card and its handle are there, so the prompt's mention still names a subject.
        await waitFor(() => expect(subjectHandles(view.container)).toEqual(['@lead', '@bottle']));
        expect(subjectPictures(view.container)[1]).toEqual([`https://signed.example.com/${KEPT}/03-subject_image.png`]);
        expect(subjectCard(subjectFields(view.container)[1])).toHaveTextContent('1/4 images — add at least 2');
        expect(screen.getByText(/Some source media could not be restored automatically/)).toBeInTheDocument();
        expect(screen.queryByText(/Unknown element mention/)).not.toBeInTheDocument();
      });

      // A run made before subjects were kept, or one whose creator shared no
      // inputs: the bundle has the prompt and no subject. The line under the
      // prompt says which mention has nothing behind it, as it does for any
      // other reference a remix could not bring back.
      it('brings back no subject from a run that kept none, and names the mentions left without one', async () => {
        const view = renderRemix(subjectRun({ subjects: [] }));

        await waitFor(() => expect(promptBox()).toHaveValue(PROMPT));
        expect(await unknownMentionLine()).toBe('Unknown element mentions: @lead, @bottle');
        expect(subjectFields(view.container)).toHaveLength(0);
      });
    });
  });

  /**
   * A prompt that mentions a saved reference the selected model cannot take.
   *
   * A reference saved on one model stays in the browser, so a prompt on Kling 3.0
   * can still mention it. The row under the prompt answered "Switch to Reusable
   * references to use @hero", which named a mode switch the page lost when the
   * shape of a run became a reading of what is attached (#95). That line was
   * removed (2026-10-03): it showed only while the page had no catalog entry for
   * the model, where Generate is disabled.
   *
   * With saved references left out of the run, such a prompt reaches Generate on
   * a model that has its catalog entry too, and the model's reason alone ("...
   * not available for this model yet") did not say that one word of the prompt
   * was what stopped the run. The row names the mention now, and so does the
   * refusal (2026-10-04).
   *
   * This file's catalog hook hands the page no descriptor, so the page reads its
   * built-in table here. "references saved on another model" below has the same
   * on the catalog's entries.
   */
  describe('a saved reference the model cannot take', () => {
    const prompt = 'A harbour at dusk where @hero walks home';

    function promptBox() {
      return screen.getByPlaceholderText(/^Describe the Kling 3\.0 Cinematic scene/);
    }

    async function renderWithSavedReferenceMentioned() {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Hero', file: new File(['image'], 'hero.png', { type: 'image/png' }) },
      ]);
      const view = render(<CreateVideoClient prefill={{}} />);
      // The saved reference is read back, and Kling 3.0 cannot take it.
      await screen.findByText('Saved references are on standby');
      fireEvent.change(promptBox(), { target: { value: prompt } });
      return view;
    }

    it('says why on the standby card, and names the mention in the row under the prompt', async () => {
      await renderWithSavedReferenceMentioned();

      expect(screen.getByText(/Reusable image references are not available for Kling yet\./)).toBeInTheDocument();
      // The handle is one the page knows, so it is not an unknown mention.
      const row = promptBox().nextElementSibling;
      expect(Array.from(row?.children ?? []).map((part) => part.textContent)).toEqual([
        `${prompt.length} / 2,500`,
        'On standby here: @hero',
      ]);
    });

    it('leaves that row to an unknown mention while the prompt has one', async () => {
      // One line at a time, in the order Generate refuses a prompt.
      await renderWithSavedReferenceMentioned();
      const withUnknown = `${prompt} past @ghost`;
      fireEvent.change(promptBox(), { target: { value: withUnknown } });

      const row = promptBox().nextElementSibling;
      expect(Array.from(row?.children ?? []).map((part) => part.textContent)).toEqual([
        `${withUnknown.length} / 2,500`,
        'Unknown element mention: @ghost',
      ]);
    });

    it('says nothing in that row while the prompt mentions no saved reference', async () => {
      await renderWithSavedReferenceMentioned();
      fireEvent.change(promptBox(), { target: { value: 'A harbour at dusk' } });

      const row = promptBox().nextElementSibling;
      expect(row?.textContent).toBe('17 / 2,500');
      expect(row?.children).toHaveLength(1);
    });

    it('refuses the run and names the mention', async () => {
      const view = await renderWithSavedReferenceMentioned();

      fireEvent.click(generateButton());

      expect(view.container.querySelector('p.text-red-400')?.textContent)
        .toBe('Kling 3.0 Cinematic cannot use @hero. Remove it from the prompt, or pick a model that takes reusable references.');
      expect(temporaryUploadMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalledWith('/api/generations', expect.objectContaining({ method: 'POST' }));
    });
  });

  /**
   * What a creator with no draft opens on: the catalog's default video model at that
   * model's own defaults. Since 2026-10-28 that is Seedance 2 Mini at 480p for 5 s without
   * sound, 19 credits, inside a new account's 25 welcome credits. The page draws Kling 3.0
   * until the catalog has loaded, and none of Kling's form may carry over: at the 720p the
   * page starts with, the run would be 41 credits.
   */
  describe('the catalog default', () => {
    const publishedCatalog = serverCatalog.buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });

    it('opens on Gemini Omni 1.2 Flash at 360p for 5 s, 20 credits', async () => {
      expect(publishedCatalog.defaults.video).toBe('gemini-omni-1.2-flash');
      modelCatalogState.videoDefault = 'gemini-omni-1.2-flash';
      modelCatalogState.extraModels = publishedCatalog.models
        .filter((model) => model.id === 'gemini-omni-1.2-flash') as unknown as Array<Record<string, unknown>>;
      render(<CreateVideoClient prefill={{}} />);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('gemini-omni-1.2-flash'));
      const request = quoteStandIn.lastRequest()!;
      expect(request.settings).toMatchObject({ aspectRatio: '16:9', resolution: '360p', duration: 5 });
      expect(screen.getByRole('button', { name: /^Generation settings: / }))
        .toHaveAccessibleName('Generation settings: 360P · 16:9 · 5s');
      // The server's own price for the request the page asks.
      expect(serverCatalog.quoteGenerationModel({ ...request, catalogRevision: undefined }).costCredits).toBe(20);
    });

    // The tests below are about how the page takes a default, whichever it is: they publish Seedance 2 Mini as theirs.

    /** Seedance 2 Mini as published, with its control defaults replaced where named. */
    function miniWithDefaults(defaults: Record<string, string | number | boolean>) {
      const mini = publishedCatalog.models.find((model) => model.id === 'seedance-2-mini')!;
      return {
        ...mini,
        controls: mini.controls.map((control) => (control.key in defaults ? { ...control, defaultValue: defaults[control.key] } : control)),
      } as unknown as Record<string, unknown>;
    }

    // Owner, 2026-12-21: "we have to show the same model list also". A returning creator's draft
    // brings back the model they were on once the page is open, and "Start from a post" follows it,
    // once, from the posts of the model the page opened on to the draft's (PR 1137's review).
    it('puts the posts of the model a saved draft brings back first, once the draft is read back', async () => {
      modelCatalogState.extraModels = [miniWithDefaults({})];
      let answerDraft: ((draft: unknown) => void) | null = null;
      loadCreatorDraftMock.mockImplementation(() => new Promise((resolve) => { answerDraft = resolve; }));
      const posts = Promise.resolve([startPost('cats'), { ...startPost('boats'), modelId: 'seedance-2-mini' }]);
      await act(async () => {
        render(<CreateVideoClient prefill={{}} startPosts={posts} />);
      });
      // The canvas's posts and the column's strip of them, each in its order.
      const shown = () => screen.getAllByRole('region', { name: 'Start from a post' }).map((place) => within(place)
        .getAllByRole('link')
        .flatMap((link) => {
          const href = link.getAttribute('href') ?? '';
          return href.startsWith('/showcase/') ? [href.slice('/showcase/'.length)] : [];
        }));

      // Opened on Kling 3.0: its post first.
      await waitFor(() => expect(shown()).toEqual([['cats', 'boats'], ['cats', 'boats']]));
      await waitFor(() => expect(answerDraft).not.toBeNull());
      await act(async () => answerDraft!({
        prompt: 'A harbour at dusk',
        modelId: 'seedance-2-mini',
        mode: '',
        aspectRatio: '16:9',
        sound: false,
        resolution: '480p',
        duration: 5,
      }));

      await waitFor(() => expect(shown()).toEqual([['boats', 'cats'], ['boats', 'cats']]));
    });

    it('opens on the default\'s published settings when its details arrive before the stand-in\'s', async () => {
      // A browser that has Mini's details but not Kling 3.0's: nothing clears the page's
      // own 720p before Mini is chosen, and the run would be 41 credits.
      modelCatalogState.honestDetails = true;
      modelCatalogState.withoutModels = ['kling-3.0-video'];
      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.extraModels = [miniWithDefaults({ aspectRatio: '9:16', duration: 6, sound: true })];
      render(<CreateVideoClient prefill={{}} />);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
      await waitFor(() => expect(quoteStandIn.lastRequest()!.settings)
        .toMatchObject({ aspectRatio: '9:16', resolution: '480p', duration: 6, sound: true }));
      expect(screen.getByRole('button', { name: /^Generation settings: / }))
        .toHaveAccessibleName('Generation settings: 480P · 9:16 · 6s · Sound on');
    });

    it('keeps a ratio and a length the link asked for, even the stand-in\'s own', async () => {
      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.extraModels = [miniWithDefaults({ aspectRatio: '9:16', duration: 6 })];
      render(<CreateVideoClient prefill={{ aspectRatio: '16:9', duration: '5' }} />);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(quoteStandIn.lastRequest()!.settings).toMatchObject({ aspectRatio: '16:9', resolution: '480p', duration: 5 });
    });

    it('waits for the default\'s details rather than settling on the stand-in', async () => {
      modelCatalogState.videoDefault = 'seedance-2-mini';
      const view = render(<CreateVideoClient prefill={{}} />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      modelCatalogState.extraModels = [miniWithDefaults({})];
      view.rerender(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(quoteStandIn.lastRequest()).toMatchObject({
        modelId: 'seedance-2-mini',
        settings: { resolution: '480p', duration: 5 },
      }));
    });

    it('saves a link\'s model only once the first pick has given it its own settings', async () => {
      modelCatalogState.checkingRevision = true;
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-mini' }} />);
      await waitFor(() => expect(saveCreatorDraftMock).toHaveBeenCalled());
      expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2]).toMatchObject({ modelId: '' });

      modelCatalogState.extraModels = [miniWithDefaults({})];
      modelCatalogState.checkingRevision = false;
      view.rerender(<CreateVideoClient prefill={{ model: 'seedance-2-mini' }} />);
      await waitFor(() => expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2])
        .toMatchObject({ modelId: 'seedance-2-mini', resolution: '480p', duration: 5 }));
    });

    it('takes the default of the revision the network confirms, not of the browser\'s stored copy', async () => {
      // The browser's copy of the catalog is from before Mini was the default.
      modelCatalogState.revision = 'kept-in-the-browser';
      modelCatalogState.checkingRevision = true;
      modelCatalogState.extraModels = [miniWithDefaults({})];
      const view = render(<CreateVideoClient prefill={{}} />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      // The network brings the published revision a moment later.
      modelCatalogState.revision = 'mini-default-video-20261028';
      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.checkingRevision = false;
      view.rerender(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
      await waitFor(() => expect(quoteStandIn.lastRequest()!.settings)
        .toMatchObject({ aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false }));
    });

    it('keeps the creator\'s settings when a later revision arrives', async () => {
      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.extraModels = [miniWithDefaults({})];
      const view = render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ resolution: '480p' }));
      chooseAspectRatio('9:16');
      await waitFor(() => expect(quoteStandIn.lastRequest()!.settings).toMatchObject({ aspectRatio: '9:16' }));

      // A stale quote or the model menu refreshes the catalog.
      modelCatalogState.revision = 'a-later-release';
      view.rerender(<CreateVideoClient prefill={{}} />);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(quoteStandIn.lastRequest()).toMatchObject({ modelId: 'seedance-2-mini', settings: { aspectRatio: '9:16', resolution: '480p' } });
    });

    it('opens a link that names Seedance 2 Mini on its published settings, not the page\'s 720p', async () => {
      // The model page prices Mini at its defaults, 19 credits, and links here.
      modelCatalogState.extraModels = [miniWithDefaults({})];
      render(<CreateVideoClient prefill={{ model: 'seedance-2-mini' }} />);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ resolution: '480p', duration: 5 }));
      expect(serverCatalog.quoteGenerationModel({ ...quoteStandIn.lastRequest()!, catalogRevision: undefined }).costCredits).toBe(19);
    });

    it('never saves the stand-in model with the draft', async () => {
      // The visit ends before the catalog has picked a model: the next one takes the default.
      modelCatalogState.checkingRevision = true;
      const view = render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(saveCreatorDraftMock).toHaveBeenCalled());
      expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2]).toMatchObject({ modelId: '' });

      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.extraModels = [miniWithDefaults({})];
      modelCatalogState.checkingRevision = false;
      view.rerender(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2]).toMatchObject({ modelId: 'seedance-2-mini' }));
    });

    /** The network confirms the revision, whose default is Seedance 2 Mini with these defaults. */
    function confirmMiniDefault(view: ReturnType<typeof render>, defaults: Record<string, string | number | boolean> = {}) {
      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.extraModels = [miniWithDefaults(defaults)];
      modelCatalogState.checkingRevision = false;
      view.rerender(<CreateVideoClient prefill={{}} />);
    }

    it('keeps a model the creator picks while the page waits for the revision', async () => {
      modelCatalogState.checkingRevision = true;
      modelCatalogState.summaries = videoModelSummaries;
      const view = render(<CreateVideoClient prefill={{}} />);
      chooseModel(view.container, 'Seedance 1.5 Pro');
      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-1.5-pro'));

      confirmMiniDefault(view);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-1.5-pro');
    });

    it('keeps a setting the creator changes while the page waits, and takes the default\'s for the rest', async () => {
      modelCatalogState.checkingRevision = true;
      const view = render(<CreateVideoClient prefill={{}} />);
      chooseAspectRatio('9:16');
      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ aspectRatio: '9:16' }));

      confirmMiniDefault(view, { aspectRatio: '21:9', duration: 6 });
      await waitFor(() => expect(quoteStandIn.lastRequest()).toMatchObject({
        modelId: 'seedance-2-mini',
        settings: { aspectRatio: '9:16', resolution: '480p', duration: 6, sound: false },
      }));
    });

    it('keeps a saved draft\'s settings when a link names its model, as after the page\'s own reload', async () => {
      loadCreatorDraftMock.mockResolvedValue({
        prompt: 'A harbour at dusk',
        modelId: 'seedance-2-mini',
        mode: '',
        aspectRatio: '9:16',
        sound: true,
        resolution: '720p',
        duration: 10,
      });
      modelCatalogState.extraModels = [miniWithDefaults({})];
      render(<CreateVideoClient prefill={{ model: 'seedance-2-mini' }} />);

      // Read back first, then settled: the page's first pick must not put Mini's defaults over it.
      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ aspectRatio: '9:16' }));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(quoteStandIn.lastRequest()).toMatchObject({
        modelId: 'seedance-2-mini',
        settings: { aspectRatio: '9:16', resolution: '720p', duration: 10, sound: true },
      });
    });

    /**
     * What the page saved, until 2026-10-28, for a creator who opened it and changed nothing: the
     * form as it opened, on Kling 3.0. Restored as the creator's own, it kept every such account on
     * Kling 3.0, 70 credits, after Seedance 2 Mini became the default.
     */
    const untouchedKlingDraft = {
      prompt: '',
      modelId: 'kling-3.0-video',
      mode: 'std',
      aspectRatio: '16:9',
      sound: false,
      resolution: '720p',
      fixedLens: false,
      isMultiShot: false,
      shots: [{ id: '1', prompt: '', duration: 5 }],
      duration: 5,
      additionalSettings: { modelId: 'kling-3.0-video', values: {} },
    };

    /** Kling 3.0 as published, in place of the page's test entry, and Seedance 2 Mini the default. */
    function publishKlingBesideMini() {
      modelCatalogState.videoDefault = 'seedance-2-mini';
      modelCatalogState.extraModels = [
        publishedCatalog.models.find((model) => model.id === 'kling-3.0-video') as unknown as Record<string, unknown>,
        miniWithDefaults({}),
      ];
    }

    /** Past the draft's read, the first pick and the save after it. */
    async function settle() {
      for (let tick = 0; tick < 3; tick += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
    }

    it('opens a draft saved untouched on Kling 3.0 on the default, at the default\'s published settings', async () => {
      loadCreatorDraftMock.mockResolvedValue(untouchedKlingDraft);
      publishKlingBesideMini();
      render(<CreateVideoClient prefill={{}} />);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
      await waitFor(() => expect(quoteStandIn.lastRequest()!.settings)
        .toMatchObject({ aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false }));
      expect(screen.getByRole('button', { name: /^Generation settings: / }))
        .toHaveAccessibleName('Generation settings: 480P · 16:9 · 5s · Sound off');
      await waitFor(() => expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2])
        .toMatchObject({ modelId: 'seedance-2-mini', resolution: '480p', duration: 5, sound: false }));
      expect(screen.queryByText(/no longer available/)).toBeNull();
    });

    it('keeps the model of a saved draft that holds words, a saved file or a setting of the creator\'s', async () => {
      const startFrame = new File(['frame'], 'start.png', { type: 'image/png' });
      const cases: Array<[string, Record<string, unknown>, boolean, 'seedance-2-mini' | 'kling-3.0-video']> = [
        // As saved, the draft moves: each change below is what keeps it.
        ['nothing', {}, false, 'seedance-2-mini'],
        ['a prompt', { prompt: 'A harbour at dusk' }, false, 'kling-3.0-video'],
        ['a shot\'s words', { shots: [{ id: '1', prompt: 'Gulls lift off', duration: 5 }] }, false, 'kling-3.0-video'],
        ['a saved start frame', {}, true, 'kling-3.0-video'],
        ['another ratio', { aspectRatio: '9:16' }, false, 'kling-3.0-video'],
        ['another quality', { mode: 'pro' }, false, 'kling-3.0-video'],
        ['sound', { sound: true }, false, 'kling-3.0-video'],
        ['another length', { duration: 10 }, false, 'kling-3.0-video'],
        // Chosen when the model offered it: a release that drops a value does not make it the default.
        ['a ratio Kling 3.0 no longer offers', { aspectRatio: '4:3' }, false, 'kling-3.0-video'],
      ];
      for (const [change, saved, savedFrame, model] of cases) {
        quoteStandIn.reset(12);
        loadCreatorDraftMock.mockResolvedValue({ ...untouchedKlingDraft, ...saved });
        getPersistedFileMock.mockImplementation(async (key: string) => (
          savedFrame && key === 'create-video:start-image:user-1' ? startFrame : null
        ));
        publishKlingBesideMini();
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBeTruthy());
        await settle();

        expect(quoteStandIn.lastRequest()?.modelId, change).toBe(model);
        view.unmount();
      }
    });

    it('keeps the saved model for words or a setting the creator puts in while the page waits', async () => {
      const promptBox = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);
      const edits: Array<[string, (() => void) | null, 'seedance-2-mini' | 'kling-3.0-video']> = [
        // Nothing done while the page waits for the revision: the draft moves.
        ['nothing', null, 'seedance-2-mini'],
        ['words', () => fireEvent.change(promptBox(), { target: { value: 'A harbour at dusk' } }), 'kling-3.0-video'],
        ['another ratio', () => chooseAspectRatio('9:16'), 'kling-3.0-video'],
      ];
      for (const [edit, makeEdit, model] of edits) {
        quoteStandIn.reset(12);
        loadCreatorDraftMock.mockResolvedValue(untouchedKlingDraft);
        publishKlingBesideMini();
        modelCatalogState.checkingRevision = true;
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('kling-3.0-video'));
        if (makeEdit) {
          makeEdit();
          await settle();
        }

        modelCatalogState.checkingRevision = false;
        view.rerender(<CreateVideoClient prefill={{}} />);
        await settle();
        expect(quoteStandIn.lastRequest()?.modelId, edit).toBe(model);
        view.unmount();
      }
    });

    it('keeps the saved model while the browser cannot say what files it saved, and moves once it can', async () => {
      for (const [store, model] of [['unreadable', 'kling-3.0-video'], ['readable', 'seedance-2-mini']] as const) {
        quoteStandIn.reset(12);
        loadCreatorDraftMock.mockResolvedValue(untouchedKlingDraft);
        if (store === 'unreadable') getPersistedMediaRecordsMock.mockRejectedValue(new Error('Connection to Indexed Database server lost'));
        else getPersistedMediaRecordsMock.mockResolvedValue([]);
        publishKlingBesideMini();
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBeTruthy());
        await settle();

        expect(quoteStandIn.lastRequest()?.modelId, store).toBe(model);
        view.unmount();
      }
    });

    it('reads a saved draft\'s settings only once its model\'s details are in', async () => {
      loadCreatorDraftMock.mockResolvedValue(untouchedKlingDraft);
      publishKlingBesideMini();
      modelCatalogState.withoutModels = ['kling-3.0-video'];
      const view = render(<CreateVideoClient prefill={{}} />);
      await settle();
      expect(quoteStandIn.requests.some((request) => request?.modelId === 'seedance-2-mini')).toBe(false);

      modelCatalogState.withoutModels = [];
      view.rerender(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
    });

    it('moves an untouched saved draft to the default under a link\'s own prompt, keeping the words', async () => {
      // A Recreate of a post with no source to restore: the words are the post's, not the creator's.
      loadCreatorDraftMock.mockResolvedValue(untouchedKlingDraft);
      publishKlingBesideMini();
      render(<CreateVideoClient prefill={{ prompt: 'A lighthouse in a storm' }} />);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
      expect(quoteStandIn.lastRequest()!.settings).toMatchObject({ aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false });
      expect(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/)).toHaveValue('A lighthouse in a storm');
    });

    /**
     * The server's opening (`loadCreatorOpening`): the published catalog's run for this address, which
     * the page draws from its first paint (2026-10-29). Until then the page drew Kling 3.0's stand-in,
     * and Seedance 2 Mini took over only once the catalog came back from the network.
     */
    describe('the server\'s opening', () => {
      function openingFor(link: CreatorOpeningLink = {}, costCredits: number | null = 19): CreatorOpening {
        const defaults = { ...publishedCatalog.defaults, video: 'seedance-2-mini' };
        const opening = creatorOpeningFromCatalog({ ...publishedCatalog, defaults, revision: modelCatalogState.revision }, 'video', link)!;
        return { ...opening, costCredits };
      }
      const modelChipName = () => document.querySelector('button[aria-haspopup="listbox"]')?.textContent?.trim();
      const barNote = () => document.querySelector('[data-creator-bar-note]');
      /** Every model the chip names from here on, in order. */
      function watchChip(container: HTMLElement) {
        const names = [modelChipName()];
        const observer = new MutationObserver(() => {
          const name = modelChipName();
          if (name !== names.at(-1)) names.push(name);
        });
        observer.observe(container, { childList: true, subtree: true, characterData: true });
        return { names, stop: () => observer.disconnect() };
      }

      /** The page as its server renders it: what a browser paints before any script runs. */
      function serverRendered(element: React.ReactElement) {
        const html = document.createElement('div');
        html.innerHTML = renderToString(element);
        return {
          chip: html.querySelector('button[aria-haspopup="listbox"]')?.textContent?.trim(),
          settings: html.querySelector('[data-testid="creator-settings-summary"]')?.textContent,
          note: html.querySelector('[data-creator-bar-note]')?.textContent,
        };
      }

      /** Generate as the server draws it for an account: its face, its name, whether it is held, and busy. */
      function serverRenderedGenerate(element: React.ReactElement) {
        const html = document.createElement('div');
        html.innerHTML = renderToString(element);
        const button = html.querySelector<HTMLButtonElement>('[data-creator-bar] button[aria-label^="Generate · "]');
        return { face: button?.textContent, name: button?.getAttribute('aria-label'), held: button?.disabled, busy: button?.getAttribute('aria-busy') };
      }
      const CHECKING = 'Generate · 19 credits · Checking the price';

      // The web sweep of 2026-11-17: Generate read "Loading settings…" until the catalog came, then
      // "Calculating..." until the page's own quote came back, at the price under the bar all along.
      it('names the server\'s price on Generate from the first paint, held and busy until the page\'s own price is in', async () => {
        modelCatalogState.withoutCatalog = true;
        const opening = openingFor();
        expect(serverRenderedGenerate(<CreateVideoClient prefill={{}} opening={opening} />))
          .toEqual({ face: 'Generate · 19 credits', name: CHECKING, held: true, busy: 'true' });
        const view = render(<CreateVideoClient prefill={{}} opening={opening} />);
        fireEvent.change(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/), { target: { value: 'A paper boat drifting across a sunlit pond.' } });
        expect(generateButton()).toHaveTextContent(/^Generate · 19 credits$/);
        expect(generateButton()).toHaveAccessibleName(CHECKING);
        expect(generateButton()).toBeDisabled();

        // The catalog comes back at the server's revision and the page asks its own price: the same words.
        quoteStandIn.reset(19);
        quoteStandIn.answers = ['pending'];
        modelCatalogState.withoutCatalog = false;
        modelCatalogState.videoDefault = 'seedance-2-mini';
        modelCatalogState.extraModels = [miniWithDefaults({})];
        view.rerender(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
        expect(generateButton()).toHaveTextContent(/^Generate · 19 credits$/);
        expect(generateButton()).toHaveAccessibleName(CHECKING);
        expect(generateButton()).toBeDisabled();

        // Its own price in, Generate goes at it, busy no more.
        quoteStandIn.answers = [19];
        view.rerender(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(generateButton()).toBeEnabled());
        expect(generateButton()).toHaveTextContent(/^Generate · 19 credits$/);
        expect(generateButton()).toHaveAccessibleName('Generate · 19 credits');
        expect(generateButton()).not.toHaveAttribute('aria-busy');
      });

      // PR #859's review: the server's price stood in again whenever a later quote of a run like the
      // opening's was on its way: here a refreshed session's token, which is part of the quote's key.
      it('names only its own prices once its first is in: a refreshed token\'s quote is on its way, never the server\'s', async () => {
        quoteStandIn.reset(21);
        modelCatalogState.videoDefault = 'seedance-2-mini';
        modelCatalogState.extraModels = [miniWithDefaults({})];
        const opening = openingFor();
        const view = render(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(costShown()).toBe('21 credits'));

        quoteStandIn.answers = ['pending'];
        authState.token = 'refreshed-token';
        view.rerender(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(costShown()).toBe('Calculating...'));
        expect(generateButton()).not.toHaveAttribute('aria-busy');
        expect(barNote()).not.toHaveTextContent('Leaves 9981');
      });

      it('draws the default people get today, inside the welcome credits', () => {
        authState.signedIn = false;
        modelCatalogState.withoutCatalog = true;
        const opening = { ...creatorOpeningFromCatalog({ ...publishedCatalog, revision: modelCatalogState.revision }, 'video')!, costCredits: 20 };
        expect(serverRendered(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} opening={opening} />)).toEqual({
          chip: 'Gemini Omni 1.2 Flash',
          settings: '360P · 16:9 · 5s',
          note: 'New accounts get 25 free creditsThis run 20 · leaves 5',
        });
      });

      it('draws the default, its settings and its price before the catalog is in', () => {
        authState.signedIn = false;
        modelCatalogState.withoutCatalog = true;
        expect(serverRendered(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} opening={openingFor()} />)).toEqual({
          chip: 'Seedance 2 Mini',
          settings: '480P · 16:9 · 5s · Sound off',
          note: 'New accounts get 25 free creditsThis run 19 · leaves 6',
        });
        render(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} opening={openingFor()} />);

        expect(modelChipName()).toBe('Seedance 2 Mini');
        expect(screen.getByRole('button', { name: /^Generation settings: / }))
          .toHaveAccessibleName('Generation settings: 480P · 16:9 · 5s · Sound off');
        expect(barNote()).toHaveTextContent('New accounts get 25 free creditsThis run 19 · leaves 6');
        // Its own price waits for its catalog; Generate is not priced by the server's.
        expect(quoteStandIn.requests.every((request) => request === null)).toBe(true);
      });

      it('changes nothing at its first pick, and gives way to the page\'s own price', async () => {
        modelCatalogState.withoutCatalog = true;
        const opening = openingFor();
        const view = render(<CreateVideoClient prefill={{}} opening={opening} />);
        const chip = watchChip(view.container);
        expect(barNote()).toHaveTextContent('Balance 10000Leaves 9981');

        // The catalog comes back at the server's revision, and the page asks its own price.
        quoteStandIn.reset(19);
        quoteStandIn.answers = ['pending'];
        modelCatalogState.withoutCatalog = false;
        modelCatalogState.videoDefault = 'seedance-2-mini';
        modelCatalogState.extraModels = [miniWithDefaults({})];
        view.rerender(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()).toMatchObject({
          modelId: 'seedance-2-mini',
          settings: { aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false },
        }));
        expect(barNote()).toHaveTextContent('Balance 10000Leaves 9981');

        quoteStandIn.answers = [21];
        view.rerender(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(barNote()).toHaveTextContent('Balance 10000Leaves 9979'));
        expect(chip.names).toEqual(['Seedance 2 Mini']);
        chip.stop();
      });

      it('drops the server\'s price for a run it did not price, or a revision the network says is not its own', async () => {
        modelCatalogState.withoutCatalog = true;
        modelCatalogState.summaries = videoModelSummaries;
        const view = render(<CreateVideoClient prefill={{}} opening={openingFor()} />);
        expect(barNote()).toHaveTextContent('Leaves 9981');
        chooseAspectRatio('9:16');
        expect(barNote()).not.toHaveTextContent('Leaves');
        view.unmount();

        quoteStandIn.reset(19);
        quoteStandIn.answers = ['pending'];
        modelCatalogState.withoutCatalog = false;
        modelCatalogState.videoDefault = 'seedance-2-mini';
        modelCatalogState.extraModels = [miniWithDefaults({})];
        const view2 = render(<CreateVideoClient prefill={{}} opening={{ ...openingFor(), revision: 'an-earlier-release' }} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
        expect(barNote()).not.toHaveTextContent('Leaves');
        view2.unmount();

        // A catalog that will not load: the page cannot price the run, so no price stands for it.
        modelCatalogState.withoutCatalog = true;
        modelCatalogState.error = new Error('Could not load model settings.');
        render(<CreateVideoClient prefill={{}} opening={openingFor()} />);
        expect(barNote()).not.toHaveTextContent('Leaves');
      });

      it('opens a draft saved before the first pick on the default\'s published settings, keeping what the creator changed', async () => {
        // What the page saved for a visit that ended before its first pick: the form as drawn, and no
        // model. Until 2026-10-29 the page drew the stand-in, Kling 3.0's, and kept no record of it.
        const savedBeforeAnyPick = {
          prompt: '', modelId: '', mode: 'std', aspectRatio: '16:9', sound: false, resolution: '720p',
          fixedLens: false, isMultiShot: false, shots: [{ id: '1', prompt: '', duration: 5 }], duration: 5,
        };
        for (const [change, saved, settings] of [
          ['as drawn', {}, { aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false }],
          ['the creator\'s ratio', { aspectRatio: '9:16' }, { aspectRatio: '9:16', resolution: '480p', duration: 5 }],
          // Saved by this page on a link's Kling 3.0 at 9:16, then a plain visit.
          ['drawn for a link', {
            aspectRatio: '9:16',
            drawn: { mode: 'std', aspectRatio: '9:16', sound: false, resolution: '720p', fixedLens: false, isMultiShot: false, duration: 5 },
          }, { aspectRatio: '16:9', resolution: '480p', duration: 5 }],
        ] as const) {
          quoteStandIn.reset(12);
          loadCreatorDraftMock.mockResolvedValue({ ...savedBeforeAnyPick, ...saved });
          modelCatalogState.videoDefault = 'seedance-2-mini';
          modelCatalogState.extraModels = [miniWithDefaults({})];
          const view = render(<CreateVideoClient prefill={{}} opening={openingFor()} />);
          await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini'));
          await settle();

          expect(quoteStandIn.lastRequest()!.settings, change).toMatchObject(settings);
          view.unmount();
        }
      });

      it('restores no emptied choice from a draft saved before the first pick', async () => {
        // Saved on Seedance 2 Mini, which offers no quality mode: the page's settings check emptied it.
        loadCreatorDraftMock.mockResolvedValue({
          prompt: '', modelId: '', mode: '', aspectRatio: '16:9', sound: false, resolution: '480p',
          fixedLens: false, isMultiShot: false, shots: [{ id: '1', prompt: '', duration: 5 }], duration: 5,
          drawn: { mode: 'std', aspectRatio: '16:9', sound: false, resolution: '480p', fixedLens: false, isMultiShot: false, duration: 5 },
        });
        // The next visit is a link to Kling 3.0, which does offer one.
        publishKlingBesideMini();
        const prefill = { model: 'kling-3.0-video' };
        render(<CreateVideoClient prefill={prefill} opening={openingFor(prefill, 70)} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('kling-3.0-video'));
        await settle();

        expect(quoteStandIn.lastRequest()!.settings).toMatchObject({ mode: 'std' });
        expect(screen.queryByText(/Model settings changed/)).toBeNull();
      });

      it('saves what it drew with a draft that has no model yet', async () => {
        modelCatalogState.checkingRevision = true;
        render(<CreateVideoClient prefill={{}} opening={openingFor()} />);
        await waitFor(() => expect(saveCreatorDraftMock).toHaveBeenCalled());
        expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2]).toMatchObject({
          modelId: '',
          drawn: { resolution: '480p', aspectRatio: '16:9', duration: 5, sound: false },
        });
      });

      it('draws a length a model offers as a choice, as the link asked for it', () => {
        // Gemini Omni Video publishes its lengths as a choice of strings ("4", "8").
        const opening = openingFor({ model: 'gemini-omni-video', duration: '8' }, null);
        expect(opening.settings.duration).toBe('8');
        modelCatalogState.withoutCatalog = true;
        expect(serverRendered(<CreateVideoClient prefill={{ model: 'gemini-omni-video', duration: '8' }} opening={opening} />))
          .toMatchObject({ chip: 'Gemini Omni Video', settings: expect.stringContaining('8s') });
      });

      it('takes a later release\'s defaults over the opening\'s, for every setting still as drawn', async () => {
        modelCatalogState.withoutCatalog = true;
        const opening = { ...openingFor(), revision: 'the-release-the-server-read' };
        const view = render(<CreateVideoClient prefill={{}} opening={opening} />);

        // The network confirms a later release, whose Mini opens on 720p, 21:9 and 6 s.
        modelCatalogState.withoutCatalog = false;
        modelCatalogState.videoDefault = 'seedance-2-mini';
        modelCatalogState.extraModels = [miniWithDefaults({ resolution: '720p', aspectRatio: '21:9', duration: 6 })];
        view.rerender(<CreateVideoClient prefill={{}} opening={opening} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()).toMatchObject({
          modelId: 'seedance-2-mini',
          settings: { resolution: '720p', aspectRatio: '21:9', duration: 6 },
        }));
      });

      it('opens a link\'s model at the link\'s ratio from its first paint, and keeps it', async () => {
        modelCatalogState.withoutCatalog = true;
        const opening = openingFor({ model: 'wan-2.7', aspectRatio: '9:16' }, null);
        const prefill = { model: 'wan-2.7', aspectRatio: '9:16' };
        expect(serverRendered(<CreateVideoClient prefill={prefill} opening={opening} />))
          .toMatchObject({ chip: 'Wan 2.7', settings: '720P · 9:16 · 5s' });
        const view = render(<CreateVideoClient prefill={prefill} opening={opening} />);
        const chip = watchChip(view.container);

        // The catalog comes back with Seedance 2 Mini the default: the link's model stays.
        modelCatalogState.withoutCatalog = false;
        modelCatalogState.videoDefault = 'seedance-2-mini';
        modelCatalogState.extraModels = [miniWithDefaults({})];
        view.rerender(<CreateVideoClient prefill={prefill} opening={opening} />);
        await waitFor(() => expect(quoteStandIn.lastRequest()).toMatchObject({
          modelId: 'wan-2.7',
          settings: { aspectRatio: '9:16', resolution: '720p', duration: 5 },
        }));
        await settle();
        expect(chip.names).toEqual(['Wan 2.7']);
        chip.stop();
      });

      it('still moves an untouched saved draft to the default, and keeps one the creator set', async () => {
        for (const [change, saved, model] of [
          ['nothing', {}, 'seedance-2-mini'],
          ['another ratio', { aspectRatio: '9:16' }, 'kling-3.0-video'],
          ['words', { prompt: 'A harbour at dusk' }, 'kling-3.0-video'],
        ] as const) {
          quoteStandIn.reset(12);
          saveCreatorDraftMock.mockClear();
          loadCreatorDraftMock.mockResolvedValue({ ...untouchedKlingDraft, ...saved });
          publishKlingBesideMini();
          const view = render(<CreateVideoClient prefill={{}} opening={openingFor()} />);
          await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBeTruthy());
          await settle();

          expect(quoteStandIn.lastRequest()?.modelId, change).toBe(model);
          if (model === 'seedance-2-mini') {
            expect(quoteStandIn.lastRequest()!.settings, change)
              .toMatchObject({ aspectRatio: '16:9', resolution: '480p', duration: 5, sound: false });
            await waitFor(() => expect(saveCreatorDraftMock.mock.calls.at(-1)?.[2]).toMatchObject({ modelId: 'seedance-2-mini', resolution: '480p' }));
          } else {
            // The draft's own run is not the one the server priced.
            expect(barNote(), change).toHaveTextContent('Leaves 9988');
          }
          view.unmount();
        }
      });
    });
  });

  /**
   * References saved in the browser on one model, and a model that cannot take them.
   *
   * The browser keeps a creator's references when the model changes, so a draft can
   * hold an image, a clip or a track that the selected model has no slot for. The
   * page counted all of them (2026-10-03). Two images saved on Seedance 2 made Kling
   * 3.0 and Hailuo 2.3 references runs: the price quote refused them, Generate stayed
   * off, and the page had no card to remove the images by, while its own card said
   * they were on standby. A saved clip did the same to every model that takes none.
   *
   * Here the page reads the catalog entries the server publishes, as it does in the
   * browser once the catalog has loaded. The rest of this file leaves it on its
   * built-in table, where a saved image never made Kling 3.0 a references run, which
   * is how this went unseen. The server's own quote function prices what the page asks.
   */
  describe('references saved on another model', () => {
    type VideoModelId = Parameters<typeof serverCatalog.getVideoInputLimits>[0];
    const publishedCatalog = serverCatalog.buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
    const videoModelIds = publishedCatalog.models
      .filter((model) => model.kind === 'video')
      .map((model) => model.id as VideoModelId);
    const registry = clientModels.VIDEO_MODELS as unknown as Record<string, Record<string, unknown>>;
    let builtInTable: Record<string, Record<string, unknown>>;

    beforeEach(() => {
      builtInTable = { ...registry };
      catalogClient.applyGenerationModelCatalogToRegistries(publishedCatalog, { image: {}, video: registry, motion: {} });
    });

    afterEach(() => {
      for (const id of Object.keys(registry)) delete registry[id];
      Object.assign(registry, builtInTable);
    });

    const picture = (name: string) => new File(['image'], `${name}.png`, { type: 'image/png' });

    /** What the browser holds when the page opens. */
    function saveInTheBrowser(saved: { images?: number; clip?: boolean; clips?: number; clipSeconds?: number; track?: boolean; trackSeconds?: number; klingClip?: boolean; klingClipSeconds?: number; startFrame?: boolean }) {
      getPersistedImageElementRecordsMock.mockResolvedValue(Array.from({ length: saved.images ?? 0 }, (_, index) => ({
        id: `saved-image-${index + 1}`,
        displayName: `Saved image ${index + 1}`,
        file: picture(`saved-image-${index + 1}`),
      })));
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => {
        if (key === 'create-video:reference-videos:user-1' && (saved.clip || saved.clips)) {
          return Array.from({ length: saved.clips ?? 1 }, (_, index) => ({
            id: `saved-clip-${index + 1}`,
            displayName: index === 0 ? 'Saved clip' : `Saved clip ${index + 1}`,
            file: new File(['clip'], `saved-clip-${index + 1}.mp4`, { type: 'video/mp4' }),
            durationSeconds: saved.clipSeconds ?? 4,
          }));
        }
        if (key === 'create-video:reference-audios:user-1' && saved.track) {
          return [{ id: 'saved-track', displayName: 'Saved track', file: new File(['track'], 'saved-track.mp3', { type: 'audio/mpeg' }), durationSeconds: saved.trackSeconds ?? 6 }];
        }
        if (key === 'create-video:kling-video-elements:user-1' && saved.klingClip) {
          return [{ id: 'saved-kling-clip', displayName: 'Saved Kling clip', handle: '@saved_kling_clip', file: new File(['clip'], 'saved-kling-clip.mp4', { type: 'video/mp4' }), durationSeconds: saved.klingClipSeconds ?? 4 }];
        }
        return [];
      });
      if (saved.startFrame) {
        getPersistedFileMock.mockImplementation(async (key: string) => (
          key === 'create-video:start-image:user-1' ? picture('start') : null
        ));
      }
    }

    /**
     * Waits until the page has read the saved draft back and drawn itself with it. A
     * reference on standby leaves no mark on the page, so there is nothing to look for:
     * the reads resolve together, and one turn of the event loop later the page has
     * taken them in one render.
     */
    async function restored() {
      await waitFor(() => expect(getPersistedMediaRecordsMock).toHaveBeenCalledTimes(3));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }

    /** What the page last asked the price quote for. */
    function lastQuoteRequest() {
      const request = quoteStandIn.lastRequest();
      expect(request).toBeTruthy();
      return request as GenerationModelQuoteInput & {
        settings: Record<string, unknown>;
        inputCounts: { images: number; videos: number; audios: number };
        inputMetadata: { slots: Record<string, { count: number }> };
      };
    }

    /** How many inputs a quote request says go in a slot: a run sends nothing for an empty slot. */
    function slotCount(request: GenerationModelQuoteInput, slot: string) {
      return request.inputMetadata?.slots?.[slot]?.count ?? 0;
    }

    /** The server's answer to that request: null when it gives a price, or why it refuses. */
    function refusedByTheServer(request: GenerationModelQuoteInput) {
      try {
        // This file's catalog hook has a revision of its own; the question is the rules.
        serverCatalog.quoteGenerationModel({ ...request, catalogRevision: undefined });
        return null;
      } catch (error) {
        if (!(error instanceof serverCatalog.CatalogError)) throw error;
        return error.fieldErrors;
      }
    }

    /** What the empty canvas asks for: frames or references, as the run will use them. */
    function canvasAsksFor() {
      return screen.getByText(/^(Write (a prompt|each shot)|Add a start frame)/).textContent;
    }
    const ASKS_FOR_FRAMES = 'Write a prompt, add frames if you like, then Generate.';
    const ASKS_FOR_REFERENCES = 'Write a prompt, add references if you like, then Generate.';
    // Hailuo 2.3 has no run without its start frame.
    const ASKS_FOR_START_FRAME = 'Add a start frame and write a prompt, then Generate.';
    const ASKS_FOR_PROMPT = 'Write a prompt, then Generate.';

    /** Whether the inputs show the frames side, with the start image's field there to take a file. */
    function showsFrames(container: HTMLElement) {
      const field = container.querySelector<HTMLInputElement>('#video-start-frame-input');
      return Boolean(field && !field.disabled) && (screen.queryByRole('radio', { name: 'Frames' }) as HTMLInputElement | null)?.checked !== false;
    }

    function runInputs(slot: string) {
      return (postedRun()?.inputs ?? []).filter((input: { slot: string }) => input.slot === slot);
    }

    /** The references the standby card offers to take off, by name. */
    function standbyChips() {
      return Array.from(screen.queryByRole('list', { name: 'References on standby' })?.querySelectorAll('li') ?? [])
        .map((chip) => chip.textContent);
    }

    /** What the standby card says under its title, or null where the page shows no such card. */
    function standbyCard() {
      const title = screen.queryByText('Saved references are on standby');
      return title
        ? Array.from(title.parentElement?.querySelectorAll('p') ?? []).slice(1).map((line) => line.textContent)
        : null;
    }

    it.each(videoModelIds)('%s: asks the quote for what the model takes of a saved image, clip, track and Kling clip', async (modelId) => {
      // One of each kind the browser keeps, so within what any model takes of a kind it
      // has a slot for. Hailuo 2.3 animates a start image and has no run without one.
      saveInTheBrowser({ images: 1, clip: true, track: true, klingClip: true, startFrame: modelId === 'hailuo-2.3' });
      render(<CreateVideoClient prefill={{ model: modelId }} />);
      await restored();

      const request = lastQuoteRequest();
      const limits = serverCatalog.getVideoInputLimits(modelId);
      // Kling 3.0's clips are its named video elements, a slot of their own.
      const takesClips = limits.videos > 0 && modelId !== 'kling-3.0-video';
      const carried = {
        imageReferences: limits.images > 0 ? 1 : 0,
        videoReferences: takesClips ? 1 : 0,
        audioReferences: limits.audios > 0 ? 1 : 0,
        videoElements: modelId === 'kling-3.0-video' ? 1 : 0,
      };

      expect({
        imageReferences: slotCount(request, 'imageReferences'),
        videoReferences: slotCount(request, 'videoReferences'),
        audioReferences: slotCount(request, 'audioReferences'),
        videoElements: slotCount(request, 'videoElements'),
      }).toEqual(carried);
      expect(request.inputCounts.videos).toBe(carried.videoReferences + carried.videoElements);
      expect(request.inputCounts.audios).toBe(carried.audioReferences);
      const carriesAReference = carried.imageReferences + carried.videoReferences + carried.audioReferences > 0;
      expect(request.settings.referenceMode).toBe(carriesAReference || !limits.startFrame ? 'elements' : 'frames');
      // And the server gives that request a price.
      expect(refusedByTheServer(request)).toBeNull();
    });

    it('checks that against models of every kind', () => {
      // A list with no model that takes nothing, or none that takes everything, would
      // let the test above pass without proving anything.
      const takes = (modelId: VideoModelId) => {
        const limits = serverCatalog.getVideoInputLimits(modelId);
        return `${limits.images > 0 ? 'images' : '-'} ${limits.videos > 0 && modelId !== 'kling-3.0-video' ? 'clips' : '-'} ${limits.audios > 0 ? 'tracks' : '-'}`;
      };

      expect(videoModelIds.filter((modelId) => takes(modelId) === '- - -').sort()).toEqual([
        'hailuo-2.3', 'kling-3.0-turbo', 'kling-3.0-video', 'ltx-2.5-fast', 'ltx-2.5-pro',
        'pixverse-v6-max',
      ]);
      expect(videoModelIds.filter((modelId) => takes(modelId) === 'images - -').length).toBeGreaterThan(2);
      expect(videoModelIds.filter((modelId) => takes(modelId) === 'images clips -')).toEqual(['gemini-omni-video', 'gemini-omni-1.1-flash']);
      expect(videoModelIds.filter((modelId) => takes(modelId) === 'images clips tracks').length).toBeGreaterThan(2);
    });

    it('makes a frames run on Kling 3.0 while two saved images are on standby, and says so', async () => {
      saveInTheBrowser({ images: 2, startFrame: true });
      const view = render(<CreateVideoClient prefill={{}} />);
      await screen.findByText('Saved references are on standby');
      await restored();

      // The request is the one the page makes with nothing saved: a frame, no reference.
      const request = lastQuoteRequest();
      expect(request.settings.referenceMode).toBe('frames');
      expect(request.inputCounts).toMatchObject({ images: 1, videos: 0, audios: 0 });
      expect(slotCount(request, 'imageReferences')).toBe(0);
      expect(slotCount(request, 'startFrame')).toBe(1);
      expect(refusedByTheServer(request)).toBeNull();

      // The canvas asks for what the standby card says the run takes: frames, not references.
      expect(canvasAsksFor()).toBe(ASKS_FOR_FRAMES);
      expect(slotCount(request, 'videoElements')).toBe(0);
      // Nothing by the prompt speaks of references the run does not use.
      expect(screen.queryByText(/Upload reference images below/)).toBeNull();
      const enhance = enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { helperText?: string; context?: EnhancerContext } | undefined;
      expect(enhance?.helperText).toBeUndefined();
      expect(enhance?.context).toMatchObject({ referenceImageCount: 0, hasStartImage: true });
      expect(view.container.querySelectorAll('input[placeholder="Rename element"]')).toHaveLength(0);

      // The run sends the frame and neither of the saved images.
      fireEvent.change(screen.getByPlaceholderText(/^Describe the Kling 3\.0 Cinematic scene/), {
        target: { value: 'A harbour at dusk, a slow push in over the water as the lamps come on along the quay.' },
      });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());

      expect(postedRun().settings.referenceMode).toBe('frames');
      expect(runInputs('startFrame')).toHaveLength(1);
      expect(runInputs('imageReferences')).toHaveLength(0);
      expect(temporaryUploadMock).toHaveBeenCalledTimes(1);
      expect(temporaryUploadMock.mock.calls[0][0]).toMatchObject({ name: 'start.png' });
    });

    /**
     * Kie's kling-3.0/video refuses a video element shorter than 3 seconds. The server's start
     * refused such a run before any hold, but only once Generate was pressed. The descriptor
     * publishes the slot's shortest clip (`minDurationSeconds`, release
     * kling-element-min-duration-20261030), and the page holds the run with the start's words.
     */
    describe('a Kling 3.0 clip shorter than its slot takes', () => {
      const SHORT_CLIP = 'Kling 3.0 Cinematic video elements must be at least 3 seconds long. Saved Kling clip runs 2.1 seconds.';

      function writePrompt() {
        fireEvent.change(screen.getByPlaceholderText(/^Describe the Kling 3\.0 Cinematic scene/), {
          target: { value: '@saved_kling_clip turns towards the harbour as the lamps come on along the quay.' },
        });
      }

      it('says so beside Generate and sends nothing, in the start’s own words', async () => {
        saveInTheBrowser({ klingClip: true, klingClipSeconds: 2.16 });
        render(<CreateVideoClient prefill={{}} />);
        await restored();
        writePrompt();

        expect(await screen.findByText(SHORT_CLIP)).toBeInTheDocument();
        // The clip's card gives its length as the line does, rounded down (2.16 s never reads as 2.2),
        // and says it is under the minimum.
        expect(screen.getByText('2.1s clip, under the 3s minimum')).toBeInTheDocument();
        // The run's price is still shown; the run waits on the clip.
        await waitFor(() => expect(costShown()).toMatch(/credits$/));
        expect(generateButton()).toBeDisabled();
        fireEvent.click(generateButton());
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(postedRun()).toBeUndefined();
        expect(temporaryUploadMock).not.toHaveBeenCalled();

        // What the start answers for the same clip.
        expect(referenceMediaLengthViolation('kling-3.0-video', [
          { role: 'element', durationSeconds: 2.16, label: 'Saved Kling clip' },
        ])).toBe(SHORT_CLIP);
      });

      it('keeps saying why Generate is off while a pick’s notice is up', async () => {
        // A pick's notice stays until the next pick or a Generate press, and the press is off.
        saveInTheBrowser({ klingClip: true, klingClipSeconds: 2.16 });
        const view = render(<CreateVideoClient prefill={{}} />);
        await restored();
        writePrompt();
        expect(await screen.findByText(SHORT_CLIP)).toBeInTheDocument();

        const klingInput = view.container.querySelector<HTMLInputElement>('input[accept="video/mp4,video/quicktime,.mp4,.mov"]')!;
        fireEvent.change(klingInput, { target: { files: [new File(['webm'], 'take.webm', { type: 'video/webm' })] } });

        expect(await screen.findByText('take.webm can’t be used: Kling video elements are MP4 or MOV files up to 50 MB.')).toBeInTheDocument();
        expect(screen.getByText(SHORT_CLIP)).toBeInTheDocument();
        expect(generateButton()).toBeDisabled();
      });

      it('holds a saved clip that came back without a length, once it is read', async () => {
        // A .mov saved before 2026-10-31 has none: the reader skipped every .mov on Chrome.
        getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
          key === 'create-video:kling-video-elements:user-1'
            ? [{ id: 'saved-kling-clip', displayName: 'Saved Kling clip', handle: '@saved_kling_clip', file: new File(['clip'], 'saved-kling-clip.mov', { type: 'video/quicktime' }), durationSeconds: null }]
            : []
        ));
        readDurationMock.mockResolvedValueOnce(2.16);
        render(<CreateVideoClient prefill={{}} />);
        await restored();
        writePrompt();

        expect(await screen.findByText(SHORT_CLIP)).toBeInTheDocument();
        expect(screen.getByText('2.1s clip, under the 3s minimum')).toBeInTheDocument();
        expect(generateButton()).toBeDisabled();
      });

      it('runs a clip of 3 seconds', async () => {
        saveInTheBrowser({ klingClip: true, klingClipSeconds: 3 });
        render(<CreateVideoClient prefill={{}} />);
        await restored();
        writePrompt();

        await waitFor(() => expect(generateButton()).not.toBeDisabled());
        expect(screen.queryByText(/must be at least 3 seconds long/)).toBeNull();
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(runInputs('videoElements')).toEqual([expect.objectContaining({ handle: '@saved_kling_clip' })]);
      });

      it('leaves the clip alone on a model that sends none, and runs without it', async () => {
        saveInTheBrowser({ klingClip: true, klingClipSeconds: 2.16 });
        render(<CreateVideoClient prefill={{ model: 'seedance-2-mini' }} />);
        await restored();
        fireEvent.change(screen.getByPlaceholderText(/^Describe the /), {
          target: { value: 'A harbour at dusk, a slow push in over the water as the lamps come on along the quay.' },
        });

        await waitFor(() => expect(generateButton()).not.toBeDisabled());
        expect(screen.queryByText(/must be at least 3 seconds long/)).toBeNull();
        // The clip waits on standby for Kling 3.0: the run goes, and sends no part of it.
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedRun().modelId).toBe('seedance-2-mini');
        expect(runInputs('videoElements')).toEqual([]);
        expect(postedRun().inputs.filter((input: { kind: string }) => input.kind === 'video')).toEqual([]);
      });
    });

    /**
     * Kie refuses a Seedance 2 clip or track under 2 seconds, which the start refused before any
     * hold but only once Generate was pressed. The descriptor publishes each slot's shortest
     * (`minDurationSeconds`), and the page holds the run with the start's words. A card gives a
     * length to the nearest tenth, so a clip over a cap never reads as within it; the card of a
     * held clip or track says it is under the minimum, with the length the line gives.
     */
    describe('a Seedance 2 clip or track shorter than its slot takes', () => {
      function writePrompt() {
        fireEvent.change(screen.getByPlaceholderText(/^Describe the /), {
          target: { value: 'A dancer crosses a bright studio in the rhythm of the reference clip, slow push in, soft daylight.' },
        });
      }

      it('says so beside Generate, marks the clip’s card and sends nothing, in the start’s own words', async () => {
        const SHORT_CLIP = 'Seedance 2 reference videos must be at least 2 seconds long. Saved clip runs 1.8 seconds.';
        saveInTheBrowser({ clip: true, clipSeconds: 1.86 });
        render(<CreateVideoClient prefill={{ model: 'seedance-2' }} />);
        await restored();
        writePrompt();

        expect(await screen.findByText(SHORT_CLIP)).toBeInTheDocument();
        // Rounded down as the line rounds, where the nearest tenth would read 1.9s.
        expect(screen.getByText('1.8s clip, under the 2s minimum')).toBeInTheDocument();
        await waitFor(() => expect(costShown()).toMatch(/credits$/));
        expect(generateButton()).toBeDisabled();
        fireEvent.click(generateButton());
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(postedRun()).toBeUndefined();
        expect(temporaryUploadMock).not.toHaveBeenCalled();

        expect(referenceMediaLengthViolation('seedance-2', [
          { role: 'video', durationSeconds: 1.86, label: 'Saved clip' },
        ])).toBe(SHORT_CLIP);
      });

      it('holds a short track the same way', async () => {
        const SHORT_TRACK = 'Seedance 2 reference audio must be at least 2 seconds long. Saved track runs 1.5 seconds.';
        saveInTheBrowser({ clip: true, track: true, trackSeconds: 1.5 });
        render(<CreateVideoClient prefill={{ model: 'seedance-2' }} />);
        await restored();
        writePrompt();

        expect(await screen.findByText(SHORT_TRACK)).toBeInTheDocument();
        expect(screen.getByText('1.5s track, under the 2s minimum')).toBeInTheDocument();
        // The note takes the place of the track's asset status, which matters again once a long enough
        // track replaces it.
        expect(screen.queryByText(/^(Prepared asset available|Uses URL fallback until prepared)$/)).toBeNull();
        // The clip beside it is long enough, and its card keeps its own length.
        expect(screen.getByText('4.0s clip')).toBeInTheDocument();
        expect(generateButton()).toBeDisabled();
        expect(referenceMediaLengthViolation('seedance-2', [
          { role: 'audio', durationSeconds: 1.5, label: 'Saved track' },
        ])).toBe(SHORT_TRACK);
      });

      it('reads a clip over the cap as over it', async () => {
        // Seedance 2 takes clips of up to 15 seconds: to the nearest tenth, 15.04 s would read as 15.0.
        saveInTheBrowser({ clip: true, clipSeconds: 15.04 });
        render(<CreateVideoClient prefill={{ model: 'seedance-2' }} />);
        await restored();

        expect(screen.getByText('15.1s clip')).toBeInTheDocument();
        expect(screen.queryByText(/under the 2s minimum/)).toBeNull();
      });

      it('reads a clip just under the minimum as the start would refuse it, without holding it', async () => {
        // Inside the slack the page lets through to the start (it measures to the hundredth): 1.97 s reads
        // 1.9, as the start's refusal would give it, not 2.0. It is not held, so it carries no mark.
        saveInTheBrowser({ clip: true, clipSeconds: 1.97 });
        render(<CreateVideoClient prefill={{ model: 'seedance-2' }} />);
        await restored();

        expect(screen.getByText('1.9s clip')).toBeInTheDocument();
        expect(screen.queryByText(/under the 2s minimum/)).toBeNull();
        expect(screen.queryByText(/must be at least 2 seconds long/)).toBeNull();
      });
    });

    it('asks for the start frame Hailuo 2.3 cannot run without, until one is added', async () => {
      saveInTheBrowser({});
      const view = render(<CreateVideoClient prefill={{ model: 'hailuo-2.3' }} />);
      await restored();

      expect(canvasAsksFor()).toBe(ASKS_FOR_START_FRAME);
      fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, {
        target: { files: [picture('start')] },
      });
      await waitFor(() => expect(canvasAsksFor()).toBe(ASKS_FOR_PROMPT));
    });

    it.each([
      { side: 'Frames', asks: 'Add a start frame and write a prompt, then Generate.' },
      { side: 'References', asks: 'Add a reference picture and write a prompt, then Generate.' },
    ] as const)('stops a Vidu Q4 run on $side with no picture before anything is sent', async ({ side, asks }) => {
      // Vidu Q4 has no text-only run: a start frame or a reference picture (review of #705).
      saveInTheBrowser({});
      render(<CreateVideoClient prefill={{ model: 'vidu-q4' }} />);
      await restored();
      await chooseInputs(side);
      expect(await screen.findByText(asks)).toBeInTheDocument();

      fireEvent.change(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/), {
        target: { value: 'A chef plates a dish under warm kitchen light.' },
      });
      fireEvent.click(generateButton());

      expect(await screen.findByText('Vidu Q4 needs a start frame or a reference picture.')).toBeInTheDocument();
      expect(postedRun()).toBeUndefined();
    });

    it.each(['kling-3.0-turbo', 'hailuo-2.3'] as const)('makes a frames run on %s while two saved images are on standby', async (modelId) => {
      saveInTheBrowser({ images: 2, startFrame: true });
      render(<CreateVideoClient prefill={{ model: modelId }} />);
      await screen.findByText('Saved references are on standby');
      await restored();

      const request = lastQuoteRequest();
      expect(request.settings.referenceMode).toBe('frames');
      expect(request.inputCounts).toMatchObject({ images: 1, videos: 0, audios: 0 });
      expect(refusedByTheServer(request)).toBeNull();
      // Hailuo's start frame is already there, so the canvas asks only for the prompt.
      expect(canvasAsksFor()).toBe(modelId === 'hailuo-2.3' ? ASKS_FOR_PROMPT : ASKS_FOR_FRAMES);
      expect(slotCount(request, 'startFrame')).toBe(1);
    });

    it.each([
      // Kie's grok-imagine-video-1-5-preview takes a last_frame_url (2026-10-29); the switch
      // kept its own list of models without an end frame and cleared this one's.
      ['Grok Imagine Video 1.5', 'grok-imagine-video-1.5', 1],
      // grok-imagine/image-to-video takes no end frame.
      ['Grok Imagine Video', 'grok-imagine-video', 0],
    ] as const)('switching to %s keeps the end image exactly when the model takes one', async (displayName, modelId, endFrames) => {
      saveInTheBrowser({});
      getPersistedFileMock.mockImplementation(async (key: string) => (
        key === 'create-video:start-image:user-1' ? picture('start')
          : key === 'create-video:end-image:user-1' ? picture('end')
            : null
      ));
      modelCatalogState.summaries = [
        { id: 'seedance-2-5', kind: 'video', displayName: 'Seedance 2.5', description: 'Test multimodal video model' },
        { id: modelId, kind: 'video', displayName, description: 'Test Grok video model' },
      ];
      modelCatalogState.extraModels = publishedCatalog.models
        .filter((model) => model.id === modelId) as unknown as Array<Record<string, unknown>>;
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      await restored();
      await waitFor(() => expect(slotCount(lastQuoteRequest(), 'endFrame')).toBe(1));

      chooseModel(view.container, `^${displayName}`);

      await waitFor(() => expect(lastQuoteRequest().modelId).toBe(modelId));
      expect(slotCount(lastQuoteRequest(), 'startFrame')).toBe(1);
      expect(slotCount(lastQuoteRequest(), 'endFrame')).toBe(endFrames);
    });

    it('leaves the frames of Seedance 1.5 Pro free while a saved clip and track are on standby', async () => {
      // The model takes two images and no clip. The saved clip greyed the frames out
      // under "Clear your references", on a page with no card for a clip.
      saveInTheBrowser({ clip: true, track: true });
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await screen.findByRole('radio', { name: 'Frames' });
      await restored();

      expect(showsFrames(view.container)).toBe(true);
      expect(canvasAsksFor()).toBe(ASKS_FOR_FRAMES);
      expect(slotCount(lastQuoteRequest(), 'startFrame')).toBe(0);
      expect(lastQuoteRequest().settings.referenceMode).toBe('frames');

      // A frame attached now holds the inputs to frames, as on a draft that holds no clip.
      fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, {
        target: { files: [picture('start')] },
      });
      await waitFor(() => expect(slotCount(lastQuoteRequest(), 'startFrame')).toBe(1));
      // Switching to references would clear it, so the switch asks first.
      await chooseInputs('References');
      expect(await screen.findByRole('alertdialog', { name: 'Switch to references?' })).toBeInTheDocument();
    });

    it('counts the image and not the clip in a references run on Kling O3', async () => {
      // Kling O3 takes pictures and no clip or track, frames or references (Seedance 1.5 Pro
      // was this model until Kie retired it).
      saveInTheBrowser({ images: 1, clip: true, track: true });
      const view = render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
      await screen.findByPlaceholderText('Rename element');
      await restored();

      expect(canvasAsksFor()).toBe(ASKS_FOR_REFERENCES);
      // The reference holds the inputs to references, so no frame can be added beside it.
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
      expect(view.container.querySelector('#video-start-frame-input')).toBeNull();
      const request = lastQuoteRequest();
      expect(slotCount(request, 'imageReferences')).toBe(1);
      expect(request.inputCounts).toMatchObject({ images: 1, videos: 0, audios: 0 });
      expect(refusedByTheServer(request)).toBeNull();
    });

    it('sends the image and the clip on Gemini Omni, and leaves a saved track out', async () => {
      // Gemini Omni takes images and one clip, and no track. Its page has no card for a
      // track, and Generate answered "supports up to 0 reference audio files per run".
      saveInTheBrowser({ images: 1, clip: true, track: true });
      render(<CreateVideoClient prefill={{ model: 'gemini-omni-video' }} />);
      await screen.findByPlaceholderText('Rename element');
      await restored();

      expect(screen.getByDisplayValue('Saved clip')).toBeInTheDocument();
      // The track is offered only on the standby card, where it can be taken off.
      expect(standbyChips()).toEqual(['Saved track']);
      expect(screen.queryByRole('heading', { name: 'Reference audio' })).toBeNull();
      expect(screen.queryByLabelText('Add audio')).toBeNull();
      expect(slotCount(lastQuoteRequest(), 'imageReferences') + slotCount(lastQuoteRequest(), 'videoReferences')).toBe(2);
      expect(refusedByTheServer(lastQuoteRequest())).toBeNull();

      fireEvent.change(screen.getByPlaceholderText(/^Describe the Gemini Omni Video scene/), {
        target: { value: 'A dancer crosses a bright studio in the rhythm of the reference clip, slow push in, soft daylight.' },
      });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());

      expect(runInputs('imageReferences')).toHaveLength(1);
      expect(runInputs('videoReferences')).toHaveLength(1);
      expect(runInputs('audioReferences')).toHaveLength(0);
    });

    it('keeps Kling O3 a frames run in multi-shot, where the page says saved images are paused', async () => {
      saveInTheBrowser({ images: 1, startFrame: true });
      const view = render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
      await screen.findByPlaceholderText('Rename element');
      await restored();
      // Single-shot first: the image is in the run, and the saved frame is the odd one out.
      expect(lastQuoteRequest().settings.referenceMode).toBe('elements');

      chooseMultiShot();
      await screen.findByText('Reusable references are paused in multi-shot');

      const request = lastQuoteRequest();
      expect(request.settings.referenceMode).toBe('frames');
      expect(request.inputCounts).toMatchObject({ images: 1, videos: 0, audios: 0 });
      expect(slotCount(request, 'imageReferences')).toBe(0);
      expect(refusedByTheServer(request)).toBeNull();
      // Multi-shot sends no reference, so the inputs show the frames alone, with no switch.
      expect(view.container.querySelector('#video-start-frame-input')).not.toBeNull();
      expect(screen.queryByRole('radio', { name: 'References' })).toBeNull();

      fireEvent.change(screen.getByPlaceholderText('Describe shot 1...'), {
        target: { value: 'A lighthouse keeper climbs the stairs with a lamp, the camera rising with him, warm light on stone.' },
      });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());

      expect(postedRun().settings.referenceMode).toBe('frames');
      expect(runInputs('startFrame')).toHaveLength(1);
      expect(runInputs('imageReferences')).toHaveLength(0);
    });

    it('runs the named subjects of Kling O3 while a saved clip is on standby', async () => {
      // Kling O3 takes no clip. The saved one made the run a references run, which named
      // subjects replace, so Generate asked the creator to remove what the page did not show.
      saveInTheBrowser({ clip: true });
      getPersistedSubjectRecordsMock.mockResolvedValue([{
        id: 'subject-1',
        displayName: 'Hero creator',
        images: [
          { id: 'image-1', file: picture('front') },
          { id: 'image-2', file: picture('side') },
        ],
      }]);
      render(<CreateVideoClient prefill={{ model: 'kling-o3' }} />);
      await screen.findByDisplayValue('Hero creator');
      await restored();

      const request = lastQuoteRequest();
      expect(request.settings.referenceMode).toBe('subjects');
      expect(request.inputCounts).toMatchObject({ images: 2, videos: 0, audios: 0 });
      expect(slotCount(request, 'videoReferences')).toBe(0);

      fireEvent.change(screen.getByPlaceholderText(/^Describe the Kling O3 scene/), {
        target: { value: '@hero_creator lifts the serum and smiles at the camera in a bright studio, slow push in.' },
      });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());

      expect(postedRun().settings.referenceMode).toBe('subjects');
      expect(runInputs('subjectImages')).toHaveLength(2);
      expect(runInputs('videoReferences')).toHaveLength(0);
      expect(postedRun().expectedCostCredits).toBe(12);
    });

    it('names every saved image the prompt mentions, under the prompt and when Generate refuses it', async () => {
      // With images left out of the run, a prompt that mentions one reaches Generate on a
      // model that takes none. The model's reason alone did not say which word stopped it.
      saveInTheBrowser({ images: 2, startFrame: true });
      const view = render(<CreateVideoClient prefill={{}} />);
      await screen.findByText('Saved references are on standby');
      await restored();

      const promptBox = screen.getByPlaceholderText(/^Describe the Kling 3\.0 Cinematic scene/);
      const prompt = 'A harbour at dusk where @saved_image_1 meets @saved_image_2 by the water, slow push in.';
      fireEvent.change(promptBox, { target: { value: prompt } });

      expect(Array.from(promptBox.nextElementSibling?.children ?? []).map((part) => part.textContent)).toEqual([
        `${prompt.length} / 2,500`,
        'On standby here: @saved_image_1, @saved_image_2',
      ]);

      fireEvent.click(generateButton());

      expect(view.container.querySelector('p.text-red-400')?.textContent)
        .toBe('Kling 3.0 Cinematic cannot use @saved_image_1, @saved_image_2. Remove them from the prompt, or pick a model that takes reusable references.');
      expect(temporaryUploadMock).not.toHaveBeenCalled();
      expect(postedRun()).toBeUndefined();
    });

    it('says on the standby card that a saved clip and track are not used', async () => {
      // The card spoke for images only, so a clip saved on another model was left out of
      // a run without a word.
      saveInTheBrowser({ clip: true, track: true });
      render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await screen.findByText('Saved references are on standby');
      await restored();

      expect(standbyCard()).toEqual([
        'Your saved clip and track stay saved. Seedance 1.5 Pro takes no reference clip or track, so this run does not use them.',
      ]);
    });

    it.each([
      {
        saved: { clips: 2 },
        model: 'kling-o3',
        says: 'Your saved clips stay saved. Kling O3 takes no reference clip, so this run does not use them.',
      },
      {
        saved: { clip: true, track: true },
        model: 'gemini-omni-video',
        says: 'Your saved track stays saved. Gemini Omni Video takes no reference track, so this run does not use it.',
      },
      {
        saved: { clip: true },
        model: 'hailuo-2.3',
        says: 'Your saved clip stays saved. Hailuo 2.3 takes no reference clip, so this run does not use it.',
      },
    ] as const)('says it of what $model does not take', async ({ saved, model, says }) => {
      saveInTheBrowser(saved);
      render(<CreateVideoClient prefill={{ model }} />);
      await screen.findByText('Saved references are on standby');
      await restored();

      expect(standbyCard()).toEqual([says]);
    });

    it('speaks for saved images and a saved clip on one card', async () => {
      saveInTheBrowser({ images: 2, clip: true });
      render(<CreateVideoClient prefill={{}} />);
      await screen.findByText('Saved references are on standby');
      await restored();

      expect(standbyCard()).toEqual([
        'Your 2 saved image references remain available. Reusable references are not available for this model yet. Use start / end frames for this run, or choose a supported single-shot mode to use reusable references.',
        'Your saved clip stays saved. Kling 3.0 Cinematic takes no reference clip, so this run does not use it.',
      ]);
      expect(screen.getAllByText('Saved references are on standby')).toHaveLength(1);
    });

    it('shows no standby card on a model that takes what is saved', async () => {
      saveInTheBrowser({ images: 1, clip: true, track: true });
      render(<CreateVideoClient prefill={{ model: 'wan-2.7' }} />);
      await screen.findByPlaceholderText('Rename element');
      await restored();

      expect(screen.getByDisplayValue('Saved clip')).toBeInTheDocument();
      expect(standbyCard()).toBeNull();
    });

    /**
     * Veo 3.1 has one variant, Lite: Kie retired Fast and Quality on 2026-12-09 (release
     * veo-lite-only-20261214). Lite takes reference pictures (Kie's REFERENCE_2_VIDEO), so a saved
     * picture no longer waits on a variant that takes none, as it did on Quality.
     */
    describe('a saved picture on Veo 3.1, which has one variant', () => {
      it('goes with the run on Lite, and no other variant is offered', async () => {
        saveInTheBrowser({ images: 1 });
        render(<CreateVideoClient prefill={{ model: 'veo-3.1' }} />);
        await restored();

        await waitFor(() => expect(slotCount(lastQuoteRequest(), 'imageReferences')).toBe(1));
        expect(lastQuoteRequest().settings).toMatchObject({ mode: 'veo3_lite', referenceMode: 'elements' });
        expect(refusedByTheServer(lastQuoteRequest())).toBeNull();
        expect(standbyCard()).toBeNull();

        openSettings();
        expect(screen.queryByRole('radio', { name: /^Fast/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('radio', { name: /^Quality/ })).not.toBeInTheDocument();
      });

      it('is priced as the page\'s own run, past the three pictures Lite takes too', async () => {
        // Four pictures are one more than Lite takes: the page sends the run it holds, and the
        // server refuses it until one goes, rather than pricing a run of three nobody sent.
        saveInTheBrowser({ images: 4 });
        render(<CreateVideoClient prefill={{ model: 'veo-3.1' }} />);
        await restored();

        await waitFor(() => expect(slotCount(lastQuoteRequest(), 'imageReferences')).toBe(4));
        expect(lastQuoteRequest().settings).toMatchObject({ mode: 'veo3_lite', referenceMode: 'elements' });
        expect(refusedByTheServer(lastQuoteRequest())).toMatchObject({
          imageReferences: 'Reference images supports up to 3.',
        });
      });
    });

    /**
     * The price is the server's own quote of the run the page sends. The server quotes a
     * run again from the inputs it posts when it starts it, every input counted by its
     * kind, and charges or refuses that quote. The page counted inputs by the part each
     * plays, so Wan 2.7's start frame, sent beside five references, was left out of an
     * 80-credit quote and the start refused the run for its sixth image (2026-10-18).
     */
    describe('the price of the run the page sends', () => {
      const runPrompt = 'A dancer crosses a bright studio in the rhythm of the references, slow push in, soft daylight.';

      /** The page's last quote request, less the catalog revision this file's hook makes up. */
      function shownQuote() {
        const { catalogRevision: _revision, ...quote } = lastQuoteRequest();
        void _revision;
        return quote;
      }

      /** What the server quotes when it starts the run the page posted, less the revision. */
      function startQuote() {
        const { catalogRevision: _revision, ...quote } = buildUnifiedGenerationQuoteInput(parseUnifiedGenerationRequest(postedRun()));
        void _revision;
        return quote;
      }

      async function generate() {
        fireEvent.change(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/), {
          target: { value: runPrompt },
        });
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
      }

      it("counts Wan 2.7's start frame beside five reference images as the run's sixth image", async () => {
        saveInTheBrowser({ images: 5, startFrame: true });
        render(<CreateVideoClient prefill={{ model: 'wan-2.7' }} />);
        await screen.findAllByPlaceholderText('Rename element');
        await restored();

        const shown = shownQuote();
        expect(shown.inputCounts).toMatchObject({ images: 6, videos: 0, audios: 0 });
        expect(shown.inputMetadata?.slots).toMatchObject({ imageReferences: { count: 5 }, startFrame: { count: 1 } });

        await generate();

        expect(runInputs('imageReferences')).toHaveLength(5);
        expect(runInputs('startFrame')).toHaveLength(1);
        // The request the page priced is the one the start prices, so the price on the
        // button, or the refusal under it, is the start's own answer.
        expect(shown).toEqual(startQuote());
        // And the run carries it: its own quote input is the request that was priced.
        expect(postedRun().expectedCostCredits).toBe(12);
      });

      it("counts Wan 2.7's start frame beside five reference clips as an image of the run", async () => {
        saveInTheBrowser({ clips: 5, startFrame: true });
        render(<CreateVideoClient prefill={{ model: 'wan-2.7' }} />);
        await screen.findByDisplayValue('Saved clip 5');
        await restored();

        const shown = shownQuote();
        expect(shown.inputCounts).toMatchObject({ images: 1, videos: 5, audios: 0 });
        expect(shown.inputMetadata?.slots).toMatchObject({
          videoReferences: { count: 5, durationsSeconds: [4, 4, 4, 4, 4] },
          startFrame: { count: 1 },
        });

        await generate();

        expect(runInputs('videoReferences')).toHaveLength(5);
        expect(runInputs('startFrame')).toHaveLength(1);
        expect(shown).toEqual(startQuote());
        expect(postedRun().expectedCostCredits).toBe(12);
      });

      it.each(videoModelIds)('%s: prices exactly the run it sends of a saved image, clip, track, Kling clip and start frame', async (modelId) => {
        saveInTheBrowser({ images: 1, clip: true, track: true, klingClip: true, startFrame: true });
        render(<CreateVideoClient prefill={{ model: modelId }} />);
        await restored();

        const shown = shownQuote();
        // A frame the run leaves out is no part of its price either. Counted, a saved frame
        // had the quote refuse the references run of a model that takes frames or
        // references, and any run of Gemini Omni, which takes no frame, while the start
        // took those runs.
        expect(refusedByTheServer(lastQuoteRequest())).toBeNull();
        await generate();

        expect(shown).toEqual(startQuote());
        // The run's own quote input is the request that was priced, so the price goes with it.
        expect(postedRun().expectedCostCredits).toBe(12);
      });
    });

    it('leaves the frames of another model free after a character id was added on Gemini Omni', async () => {
      // The id stays in the page when the model changes, and only Gemini Omni shows it.
      modelCatalogState.summaries = videoModelSummaries;
      const view = render(<CreateVideoClient prefill={{ model: 'gemini-omni-video' }} />);
      const field = await screen.findByLabelText('Gemini Omni character ID');
      fireEvent.change(field, { target: { value: 'character-0001' } });
      fireEvent.keyDown(field, { key: 'Enter' });
      expect(await screen.findByText('character-0001')).toBeInTheDocument();

      chooseModel(view.container, 'Seedance 1.5 Pro');
      await screen.findByRole('radio', { name: 'Frames' });

      expect(screen.queryByText('character-0001')).toBeNull();
      expect(showsFrames(view.container)).toBe(true);
      expect(lastQuoteRequest().settings.referenceMode).toBe('frames');
    });
  });

  /**
   * What the page does around a start. A start keeps one key until an answer says
   * whether it started (each press used to mint a new one, so a lost answer was paid
   * for twice); a status check rides out a blip; a newer deploy is watched for while
   * the page is idle; the prompt and settings outlive a reload; a file is uploaded once
   * for many presses; and each refusal leads to what the creator can do about it.
   */
  describe('the start, the run and the draft', () => {
    const PROMPT = 'A harbour at dusk, a slow push in over the water as the lamps come on along the quay.';
    const clipInput = 'input[type="file"][accept="video/*"]';

    function promptBox() {
      return screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);
    }

    /** The price Generate names, or why it waits ("Calculating...", "Unavailable"). */
    /** Every start the page sent, as its key and its body. */
    function postedStarts(): Array<{ key: string | null; body: { inputs: Array<Record<string, unknown>>; settings: Record<string, unknown>; shots: unknown[]; expectedCostCredits?: unknown } }> {
      return fetchMock.mock.calls
        .filter(([input, init]) => String(input).includes('/api/generations') && init?.method === 'POST')
        .map(([, init]) => ({
          key: new Headers(init?.headers).get('Idempotency-Key'),
          body: JSON.parse(String(init?.body)),
        }));
    }

    function statusChecks() {
      return fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/generate-video?id='));
    }

    /** Each start the page sends takes the next answer; anything else gets the page's own. */
    function answerStarts(...answers: Array<() => Promise<Response>>) {
      const queue = [...answers];
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generations') && init?.method === 'POST' && queue.length > 0
          ? queue.shift()!()
          : defaultResponse(input, init)
      ));
    }

    const refusal = (status: number, body: Record<string, unknown>) => async () => (
      { ok: false, status, json: async () => body } as Response
    );

    /** The `credits_updated` events that ask for the balance to be read again (they carry no balance). */
    function watchBalanceRereads() {
      const rereads: Event[] = [];
      const listener = (event: Event) => {
        if (!(event instanceof CustomEvent && event.detail)) rereads.push(event);
      };
      window.addEventListener('credits_updated', listener);
      return { rereads, stop: () => window.removeEventListener('credits_updated', listener) };
    }

    async function attachClip(container: HTMLElement, file: File) {
      fireEvent.change(container.querySelector<HTMLInputElement>(clipInput)!, { target: { files: [file] } });
      expect(await screen.findByDisplayValue('Video reference 1')).toBeInTheDocument();
    }

    /** The saved draft's read, held until the test answers it. */
    function holdDraftRead() {
      let answer: ((draft: unknown) => void) | null = null;
      loadCreatorDraftMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
      return async (draft: unknown) => {
        await waitFor(() => expect(answer).not.toBeNull());
        await act(async () => answer!(draft));
      };
    }

    it('keeps a prompt typed while the saved draft is read over the draft’s, as one typed before the page’s script ran', async () => {
      // The page takes in what was typed before its script ran as it mounts (useTypedBeforeHydration),
      // while this read is out: the box's newest words are the visitor's, not the draft's.
      for (const [typed, expected] of [[PROMPT, PROMPT], [null, 'An older prompt']] as const) {
        const answerDraft = holdDraftRead();
        const view = render(<CreateVideoClient prefill={{}} />);
        if (typed) fireEvent.change(promptBox(), { target: { value: typed } });
        await answerDraft({ prompt: 'An older prompt' });

        expect(promptBox(), typed ? 'typed' : 'untouched').toHaveValue(expected);
        view.unmount();
      }
    });

    it('stays on the single prompt it kept when the saved draft was multi-shot, with the shots kept behind it', async () => {
      const multiShotDraft = {
        prompt: '',
        modelId: 'kling-3.0-video',
        isMultiShot: true,
        shots: [{ id: '1', prompt: 'A lamp lights on the quay', duration: 5 }],
      };
      for (const typed of [PROMPT, null]) {
        const answerDraft = holdDraftRead();
        const view = render(<CreateVideoClient prefill={{}} />);
        if (typed) fireEvent.change(promptBox(), { target: { value: typed } });
        await answerDraft(multiShotDraft);

        const multiShot = screen.getByRole('radio', { name: 'Multi-shot' });
        if (typed) {
          expect(multiShot).toHaveAttribute('aria-checked', 'false');
          expect(promptBox()).toHaveValue(PROMPT);
          fireEvent.click(multiShot);
          expect(screen.getByRole('textbox', { name: 'Shot 1 prompt' })).toHaveValue('A lamp lights on the quay');
        } else {
          // Nothing typed: the draft's form comes back whole, multi-shot included.
          expect(multiShot).toHaveAttribute('aria-checked', 'true');
          expect(screen.getByRole('textbox', { name: 'Shot 1 prompt' })).toHaveValue('A lamp lights on the quay');
        }
        view.unmount();
      }
    });

    // The prompt box's rule when a draft is read back after the page opened (owner, 2026-11-01).
    describe('read back after the page opened', () => {
      // keepsVisitorForm: the sign-in hand-over led here and its move gave up or failed.
      function ownDraftAs(owner: string | null, carriedDraft = false, keepsVisitorForm = false) {
        draftOwnerOverride.current = { owner, carriedDraft, keepsVisitorForm };
      }
      const draftsSavedFor = (owner: string) => saveCreatorDraftMock.mock.calls
        .filter(([, savedFor]) => savedFor === owner)
        .map(([, , draft]) => draft as { prompt: string; shots: Array<{ prompt: string }> });

      it('brings the prompt carried from sign-up back over words typed while it was on its way, once', async () => {
        const carried = 'A corgi astronaut on the moon, cinematic';
        const page = () => <CreateVideoClient prefill={{}} handoverNonce="nonce-1" />;
        // The visitor's draft, moved to the account by the hand-over.
        loadCreatorDraftMock.mockResolvedValue({ prompt: carried });
        ownDraftAs(null);
        const view = render(page());
        fireEvent.change(promptBox(), { target: { value: 'A corgi astr' } });
        expect(loadCreatorDraftMock).not.toHaveBeenCalled();

        ownDraftAs('user-1', true);
        view.rerender(page());
        await waitFor(() => expect(promptBox()).toHaveValue(carried));

        // A session that lapses and comes back reads the account's draft again: that is the
        // creator's own save now, and the newer words stay.
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        ownDraftAs(null);
        view.rerender(page());
        ownDraftAs('user-1', true);
        view.rerender(page());
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledTimes(2));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(promptBox()).toHaveValue(PROMPT);
      });

      it('never keeps one account’s words for another, the shots’ included, nor saves them under it', async () => {
        loadCreatorDraftMock.mockImplementation(async (_tool: string, owner: string) => draftsSavedFor(owner).at(-1) ?? null);
        ownDraftAs('user-1');
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1'));
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(screen.getByRole('radio', { name: 'Multi-shot' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Shot 1 prompt' }), { target: { value: 'A lamp lights on the quay' } });
        await waitFor(() => expect(draftsSavedFor('user-1').at(-1)?.shots[0]?.prompt).toBe('A lamp lights on the quay'), { timeout: 2_000 });

        // Another account signs in on this page from another tab; it has no draft, so it has the
        // page's own form: one shot, no words.
        ownDraftAs('user-2');
        view.rerender(<CreateVideoClient prefill={{}} />);
        expect(screen.getByRole('radio', { name: 'Multi-shot' })).toHaveAttribute('aria-checked', 'false');
        expect(promptBox()).toHaveValue('');
        await waitFor(() => expect(draftsSavedFor('user-2').length).toBeGreaterThan(0), { timeout: 2_000 });
        expect(draftsSavedFor('user-2').every((draft) => draft.prompt === '' && draft.shots.every((shot) => shot.prompt === ''))).toBe(true);

        // Back to the first account: its own words come back.
        ownDraftAs('user-1');
        view.rerender(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(screen.getByRole('textbox', { name: 'Shot 1 prompt' })).toHaveValue('A lamp lights on the quay'));
        fireEvent.click(screen.getByRole('radio', { name: 'Single shot' }));
        expect(promptBox()).toHaveValue(PROMPT);
      });

      it('brings a carried multi-shot draft back whole over words typed on the way back', async () => {
        const page = () => <CreateVideoClient prefill={{}} handoverNonce="nonce-1" />;
        // A multi-shot draft keeps its words in its shots.
        loadCreatorDraftMock.mockResolvedValue({
          prompt: '',
          modelId: 'kling-3.0-video',
          isMultiShot: true,
          shots: [{ id: '1', prompt: 'A lamp lights on the quay', duration: 5 }],
        });
        ownDraftAs(null);
        const view = render(page());
        fireEvent.change(promptBox(), { target: { value: 'A lamp lig' } });

        ownDraftAs('user-1', true);
        view.rerender(page());
        await waitFor(() => expect(screen.getByRole('radio', { name: 'Multi-shot' })).toHaveAttribute('aria-checked', 'true'));
        expect(screen.getByRole('textbox', { name: 'Shot 1 prompt' })).toHaveValue('A lamp lights on the quay');
      });

      it('goes back to the link’s prompt, not to nothing, when another account signs in', async () => {
        const link = { prompt: 'A lighthouse in a storm, the beam sweeping the rain' };
        ownDraftAs('user-1');
        const view = render(<CreateVideoClient prefill={link} />);
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1'));
        fireEvent.change(promptBox(), { target: { value: `${link.prompt}, seen from the deck` } });

        ownDraftAs('user-2');
        view.rerender(<CreateVideoClient prefill={link} />);
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(promptBox()).toHaveValue(link.prompt);
      });

      it('takes the next account’s saved prompt though its read answers before the reset is drawn', async () => {
        loadCreatorDraftMock.mockImplementation(async (_tool: string, owner: string) => (owner === 'user-2' ? { prompt: 'Ben’s glasshouse at dawn' } : null));
        ownDraftAs('user-1');
        await outsideAct(async (draw) => {
          draw(<CreateVideoClient prefill={{}} />);
          await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1'));
          fireEvent.change(promptBox(), { target: { value: PROMPT } });

          ownDraftAs('user-2');
          draw(<CreateVideoClient prefill={{}} />);
          await waitFor(() => expect(promptBox()).toHaveValue('Ben’s glasshouse at dawn'));
        });
      });

      it('drops an Enhance answer that comes back after another account signed in, and the notes one left', async () => {
        type EnhanceAnswer = { onEnhanced: (text: string, result?: unknown) => void; account?: string | null };
        // An answer comes back through what the page gave the button when it was pressed, or, from a button
        // keeping its newest callbacks in a ref, through those of the button that was pressed.
        const lastEnhanceButton = () => enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as unknown as EnhanceAnswer;
        const mountedButton = () => mountedEnhanceButton.current as { current: EnhanceAnswer };
        const note = { warnings: [{ code: 'camera-move', severity: 'info', message: 'Name the camera move.' }] };
        const settle = () => act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        ownDraftAs('user-1');
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1'));
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        // One Enhance came back for Asha with a note; another is on its way.
        act(() => lastEnhanceButton().onEnhanced(`${PROMPT} Golden hour.`, note));
        expect(screen.getByText('Name the camera move.')).toBeInTheDocument();
        const pressedForAsha = lastEnhanceButton();
        const buttonAshaPressed = mountedButton();
        // Her press goes out under her session only.
        expect(pressedForAsha.account).toBe('user-1');

        ownDraftAs('user-2');
        view.rerender(<CreateVideoClient prefill={{}} />);
        await settle();
        // The balance an answer brings after its button went is the button's to have read again (enhance-prompt-button.test.tsx).
        act(() => {
          pressedForAsha.onEnhanced(`${PROMPT} Golden hour, 35mm.`, note);
          buttonAshaPressed.current.onEnhanced(`${PROMPT} Golden hour, 35mm.`, note);
        });
        expect(promptBox()).toHaveValue('');
        expect(screen.queryByText('Name the camera move.')).toBeNull();

        // A shot's Enhance, pressed for Ben, as Cleo signs in.
        fireEvent.click(screen.getByRole('radio', { name: 'Multi-shot' }));
        fireEvent.change(screen.getByRole('textbox', { name: 'Shot 1 prompt' }), { target: { value: 'A lamp lights on the quay' } });
        const shotPressedForBen = lastEnhanceButton();
        const shotButtonBenPressed = mountedButton();
        expect(shotPressedForBen.account).toBe('user-2');
        ownDraftAs('user-3');
        view.rerender(<CreateVideoClient prefill={{}} />);
        await settle();
        act(() => {
          shotPressedForBen.onEnhanced('A lamp lights on the quay, one by one.', note);
          shotButtonBenPressed.current.onEnhanced('A lamp lights on the quay, one by one.', note);
        });
        // Cleo has the page's own form: one shot, and none of Ben's words.
        expect(screen.getByRole('radio', { name: 'Multi-shot' })).toHaveAttribute('aria-checked', 'false');
        expect(screen.queryByDisplayValue(/A lamp lights on the quay/)).toBeNull();
        expect(screen.queryByText('Name the camera move.')).toBeNull();

        // One pressed for the account on the page lands.
        fireEvent.click(screen.getByRole('radio', { name: 'Single shot' }));
        expect(lastEnhanceButton().account).toBe('user-3');
        act(() => lastEnhanceButton().onEnhanced('Cleo’s glasshouse at dawn'));
        expect(promptBox()).toHaveValue('Cleo’s glasshouse at dawn');
      });

      // The pictures and clips follow the same rule: one owner's are never shown to another, nor
      // sent or saved under them. Only the sheet's hand-over moves a visitor's into an account.
      type KeptMedia = {
        start?: File;
        end?: File;
        pictures?: PersistedImageElementRecord[];
        clips?: PersistedMediaRecord[];
        tracks?: PersistedMediaRecord[];
        klingClips?: PersistedMediaRecord[];
      };
      /** What the browser keeps for each owner. */
      function keepMedia(byOwner: Record<string, KeptMedia>) {
        const keptFor = (key: string) => byOwner[key.slice(key.lastIndexOf(':') + 1)] ?? {};
        getPersistedFileMock.mockImplementation(async (key: string) => (
          (key.startsWith('create-video:start-image:') ? keptFor(key).start : key.startsWith('create-video:end-image:') ? keptFor(key).end : null) ?? null
        ));
        getPersistedImageElementRecordsMock.mockImplementation(async (key: string) => keptFor(key).pictures ?? []);
        getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
          (key.startsWith('create-video:reference-videos:') ? keptFor(key).clips
            : key.startsWith('create-video:reference-audios:') ? keptFor(key).tracks
              : keptFor(key).klingClips) ?? []
        ));
      }
      async function readMediaOf(owner: string) {
        await waitFor(() => expect(getPersistedFileMock).toHaveBeenCalledWith(`create-video:start-image:${owner}`));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      const image = (name: string) => new File([name], `${name}.png`, { type: 'image/png' });
      const shownFile = (alt: string) => screen.queryByAltText(alt)?.getAttribute('src')?.match(/^blob:(.+):\d+$/)?.[1] ?? null;

      it('never keeps one account’s frames for another, nor sends or saves them under it', async () => {
        keepMedia({ 'user-1': { start: image('harbour'), end: image('quay') } });
        ownDraftAs('user-1');
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(shownFile('Start image')).toBe('harbour.png'));
        expect(shownFile('End image')).toBe('quay.png');
        // A file of hers the page refused, by its name.
        fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, {
          target: { files: [new File(['notes'], 'asha-notes.txt', { type: 'text/plain' })] },
        });
        expect(await screen.findByText(/asha-notes\.txt/)).toBeInTheDocument();

        // Asha signs out in another tab and Ben, who has nothing saved, signs in.
        ownDraftAs(null);
        view.rerender(<CreateVideoClient prefill={{}} />);
        ownDraftAs('user-2');
        view.rerender(<CreateVideoClient prefill={{}} />);
        await readMediaOf('user-2');
        expect(shownFile('Start image')).toBeNull();
        expect(shownFile('End image')).toBeNull();
        expect(screen.queryByText(/asha-notes\.txt/)).toBeNull();

        // Ben's start image is saved under him, and his run sends only that.
        fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, {
          target: { files: [image('lighthouse')] },
        });
        await waitFor(() => expect(setPersistedFileMock).toHaveBeenCalledWith('create-video:start-image:user-2', expect.objectContaining({ name: 'lighthouse.png' })));
        // His press goes out under his own session.
        authClient.session = { access_token: 'token-user-2', user: { id: 'user-2' } };
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());
        await waitFor(() => expect(postedRun()).toBeDefined());
        expect(postedRun().inputs.map((input: { url: string }) => input.url.split('/').at(-1))).toEqual(['lighthouse.png']);

        // Back to Asha: her frames, and not Ben's.
        ownDraftAs('user-1');
        view.rerender(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(shownFile('Start image')).toBe('harbour.png'));
        expect(shownFile('End image')).toBe('quay.png');
        expect(setPersistedFileMock.mock.calls.map(([key, file]) => `${key} ${file.name}`))
          .toEqual(['create-video:start-image:user-2 lighthouse.png']);
      });

      it('never keeps one account’s pictures, clips or tracks for another, nor saves them under it', async () => {
        keepMedia({
          'user-1': {
            pictures: [{ id: 'asha-picture', displayName: 'Asha’s lantern', file: image('lantern') }],
            clips: [{ id: 'asha-clip', displayName: 'Asha’s tide', durationSeconds: 5, file: new File(['tide'], 'tide.mp4', { type: 'video/mp4' }) }],
            tracks: [{ id: 'asha-track', displayName: 'Asha’s hum', durationSeconds: 6, file: new File(['hum'], 'hum.mp3', { type: 'audio/mpeg' }) }],
          },
        });
        // Each is named on its card and in the prepared assets' list, and the picture in its name field.
        const ashasShown = () => ['Asha’s lantern', 'Asha’s tide', 'Asha’s hum'].filter((name) => (
          screen.queryAllByText(name).length > 0 || screen.queryAllByDisplayValue(name).length > 0
        ));
        const page = () => <CreateVideoClient prefill={{ model: 'seedance-2-5' }} />;
        ownDraftAs('user-1');
        const view = render(page());
        await waitFor(() => expect(ashasShown()).toEqual(['Asha’s lantern', 'Asha’s tide', 'Asha’s hum']));

        // Ben signs in from another tab; he has nothing saved.
        ownDraftAs('user-2');
        view.rerender(page());
        await readMediaOf('user-2');
        expect(ashasShown()).toEqual([]);

        // A picture Ben adds is saved alone under him. His form opens on the frames, as the page does.
        await chooseInputs('References');
        fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"][multiple]')!, {
          target: { files: [image('lighthouse')] },
        });
        await waitFor(() => expect(setPersistedImageElementRecordsMock).toHaveBeenCalledWith('create-video:elements:user-2', expect.any(Array)));
        view.unmount();
        const savedUnder = (owner: string) => [
          ...setPersistedImageElementRecordsMock.mock.calls,
          ...setPersistedMediaRecordsMock.mock.calls,
        ].filter(([key]) => key.endsWith(`:${owner}`)).flatMap(([, records]) => records.map((record) => record.file.name));
        expect(savedUnder('user-2')).toEqual(['lighthouse.png']);
      });

      it('never keeps the Omni IDs one account pasted for another', async () => {
        const page = () => <CreateVideoClient prefill={{ model: 'gemini-omni-video' }} />;
        ownDraftAs('user-1');
        const view = render(page());
        const voiceField = await screen.findByRole('textbox', { name: 'Gemini Omni audio ID' });
        fireEvent.change(voiceField, { target: { value: 'asha-voice-01' } });
        fireEvent.keyDown(voiceField, { key: 'Enter' });
        fireEvent.change(screen.getByRole('textbox', { name: 'Gemini Omni character ID' }), { target: { value: 'asha-char' } });
        expect(screen.getByText('asha-voice-01')).toBeInTheDocument();

        // Ben signs in from another tab.
        ownDraftAs('user-2');
        view.rerender(page());
        await readMediaOf('user-2');
        expect(screen.queryByText('asha-voice-01')).toBeNull();
        expect(screen.getByRole('textbox', { name: 'Gemini Omni character ID' })).toHaveValue('');
      });

      it('leaves a visitor’s clips behind when an account signs in without the creator’s hand-over', async () => {
        keepMedia({
          visitor: { klingClips: [{ id: 'koi-clip', displayName: 'Koi pond', handle: '@koi_pond', durationSeconds: 4, file: new File(['koi'], 'koi.mp4', { type: 'video/mp4' }) }] },
        });
        ownDraftAs('visitor');
        const view = render(<CreateVideoClient prefill={{}} />);
        expect(await screen.findByDisplayValue('Koi pond')).toBeInTheDocument();

        // Signed in from another tab: the account, which has nothing saved, opens on nothing.
        ownDraftAs('user-1');
        view.rerender(<CreateVideoClient prefill={{}} />);
        await readMediaOf('user-1');
        expect(screen.queryByDisplayValue('Koi pond')).toBeNull();
      });

      it('keeps the frames the sign-in hand-over carried', async () => {
        // The page opened before its session came, on the visitor's start image.
        keepMedia({ visitor: { start: image('corgi') } });
        ownDraftAs('visitor');
        const view = render(<CreateVideoClient prefill={{}} handoverNonce="nonce-1" />);
        await waitFor(() => expect(shownFile('Start image')).toBe('corgi.png'));

        // The hand-over moves it to the account the visitor signed up with.
        ownDraftAs(null);
        view.rerender(<CreateVideoClient prefill={{}} handoverNonce="nonce-1" />);
        keepMedia({ 'user-1': { start: image('corgi') } });
        ownDraftAs('user-1', true);
        view.rerender(<CreateVideoClient prefill={{}} handoverNonce="nonce-1" />);
        await readMediaOf('user-1');
        expect(shownFile('Start image')).toBe('corgi.png');
      });

      it('keeps the visitor’s frames and words when the sign-in hand-over gives up', async () => {
        const page = () => <CreateVideoClient prefill={{}} handoverNonce="nonce-1" />;
        // The page opened before its session came, on the visitor's start image and words. The
        // account the visitor signs up with has an older start image and clip of its own saved.
        keepMedia({
          visitor: { start: image('corgi') },
          'user-1': {
            start: image('mountain'),
            clips: [{ id: 'old-clip', displayName: 'Old ridge', durationSeconds: 5, file: new File(['ridge'], 'ridge.mp4', { type: 'video/mp4' }) }],
          },
        });
        ownDraftAs('visitor');
        const view = render(page());
        await waitFor(() => expect(shownFile('Start image')).toBe('corgi.png'));
        fireEvent.change(promptBox(), { target: { value: PROMPT } });

        // The move to that account does not answer in time, so the page goes on with the account.
        ownDraftAs(null);
        view.rerender(page());
        ownDraftAs('user-1', false, true);
        view.rerender(page());
        await readMediaOf('user-1');
        // The form stays as the visitor left it, with nothing older of the account's over it.
        expect(shownFile('Start image')).toBe('corgi.png');
        expect(screen.queryAllByText('Old ridge')).toEqual([]);
        expect(promptBox()).toHaveValue(PROMPT);
      });

      it('drops a clip whose length is still being read when the owner changes, and saves nothing under either', async () => {
        keepMedia({
          'user-1': { clips: [{ id: 'asha-clip', displayName: 'Asha’s tide', durationSeconds: 5, file: new File(['tide'], 'tide.mp4', { type: 'video/mp4' }) }] },
        });
        const page = () => <CreateVideoClient prefill={{ model: 'seedance-2-5' }} />;
        ownDraftAs('user-1');
        const view = render(page());
        await waitFor(() => expect(screen.queryAllByText('Asha’s tide').length).toBeGreaterThan(0));
        // Asha picks a clip whose length is slow to read.
        let readLength: (seconds: number) => void = () => undefined;
        readDurationMock.mockImplementation((source: File | string) => (
          typeof source !== 'string' && source.name === 'wave.mp4'
            ? new Promise<number>((resolve) => { readLength = resolve; })
            : Promise.resolve(4.2)
        ));
        fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="video/*"]')!, {
          target: { files: [new File(['wave'], 'wave.mp4', { type: 'video/mp4' })] },
        });
        await waitFor(() => expect(readDurationMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'wave.mp4' })));

        // Ben, who has nothing saved, signs in from another tab before it is read.
        ownDraftAs('user-2');
        view.rerender(page());
        await readMediaOf('user-2');
        const clipWrites = setPersistedMediaRecordsMock.mock.calls.length;
        await act(async () => readLength(4));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        // The clip went with Asha's form: it is not on Ben's, and nothing replaced her saved clips.
        expect(screen.queryAllByText('Video reference 2')).toEqual([]);
        expect(screen.queryAllByDisplayValue('Video reference 2')).toEqual([]);
        expect(setPersistedMediaRecordsMock.mock.calls.slice(clipWrites).map(([key]) => key)).toEqual([]);
      });

      it('saves a clip whose length is still being read when the page is only left', async () => {
        keepMedia({
          'user-1': { clips: [{ id: 'asha-clip', displayName: 'Asha’s tide', durationSeconds: 5, file: new File(['tide'], 'tide.mp4', { type: 'video/mp4' }) }] },
        });
        ownDraftAs('user-1');
        const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        await waitFor(() => expect(screen.queryAllByText('Asha’s tide').length).toBeGreaterThan(0));
        let readLength: (seconds: number) => void = () => undefined;
        readDurationMock.mockImplementation((source: File | string) => (
          typeof source !== 'string' && source.name === 'wave.mp4'
            ? new Promise<number>((resolve) => { readLength = resolve; })
            : Promise.resolve(4.2)
        ));
        fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="video/*"]')!, {
          target: { files: [new File(['wave'], 'wave.mp4', { type: 'video/mp4' })] },
        });
        await waitFor(() => expect(readDurationMock).toHaveBeenCalledWith(expect.objectContaining({ name: 'wave.mp4' })));

        // Asha goes to another page before it is read: the clip is still hers, saved for her next visit.
        view.unmount();
        await act(async () => readLength(4));
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        expect(setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:reference-videos:user-1').at(-1)?.[1])
          .toEqual([
            expect.objectContaining({ id: 'asha-clip' }),
            expect.objectContaining({ displayName: 'Video reference 2', durationSeconds: 4 }),
          ]);
      });

      it('keeps the earlier owner’s named subjects off the form, and their saved ones as they were, when a run’s upload ends after the owner changed', async () => {
        getPersistedSubjectRecordsMock.mockImplementation(async (key: string) => (key.endsWith(':user-1') ? [{
          id: 'asha-subject',
          displayName: 'Asha in red',
          images: [
            { id: 'asha-front', file: image('asha-front') },
            { id: 'asha-side', file: image('asha-side') },
          ],
        }] : []));
        const page = () => <CreateVideoClient prefill={{ model: 'kling-o3' }} />;
        ownDraftAs('user-1');
        const view = render(page());
        expect(await screen.findByDisplayValue('Asha in red')).toBeInTheDocument();
        await readMediaOf('user-1');
        // Asha's run uploads her subject's pictures.
        let finishUpload: () => void = () => undefined;
        temporaryUploadMock.mockImplementationOnce((file: File) => new Promise((resolve) => {
          finishUpload = () => resolve({
            signedUrl: `https://signed.example.com/uploads/user-1/${file.name}`,
            storagePath: `uploads/user-1/${file.name}`,
          });
        }));
        fireEvent.change(screen.getByPlaceholderText(/^Describe the Kling O3 scene/), {
          target: { value: '@asha_in_red twirls in a bright studio, slow push in, soft daylight.' },
        });
        fireEvent.click(generateButton());
        await waitFor(() => expect(temporaryUploadMock).toHaveBeenCalled());

        // Ben, who has no subjects, signs in from another tab meanwhile.
        ownDraftAs('user-2');
        view.rerender(page());
        await readMediaOf('user-2');
        expect(screen.queryByDisplayValue('Asha in red')).toBeNull();
        const subjectWrites = setPersistedSubjectRecordsMock.mock.calls.length;
        await act(async () => finishUpload());
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        // The press went with Asha's form: her second picture is not uploaded, and nothing of hers is kept.
        expect(temporaryUploadMock).toHaveBeenCalledTimes(1);
        expect(screen.queryByDisplayValue('Asha in red')).toBeNull();
        expect(setPersistedSubjectRecordsMock.mock.calls.slice(subjectWrites).map(([key]) => key)).toEqual([]);
      });
    });

    // The run follows the form: when another account takes the page (from another tab, or after a
    // sign-out), the earlier account's unanswered start, a press of theirs still under way, their
    // result and their remix's inputs go with their form, and nothing is sent under the next.
    describe('when another account takes the page', () => {
      const page = () => <CreateVideoClient prefill={{}} />;
      const START_UNCONFIRMED = 'We couldn’t confirm your generation started. Check again — that can’t start a second run.';
      const BENS_PROMPT = 'A glasshouse at dawn, a slow dolly through the ferns as the mist lifts off the panes.';
      const sessionOf = (userId: string) => ({ access_token: `token-${userId}`, user: { id: userId } });
      /** Another account signs in from another tab: the browser's auth client has its session, then the page. */
      function signInAs(userId: string, redraw?: () => void) {
        authClientSignsInAs(userId);
        authState.userId = userId;
        authState.token = `token-${userId}`;
        draftOwnerOverride.current = { owner: userId, carriedDraft: false, keepsVisitorForm: false };
        redraw?.();
      }
      /** The browser's auth client holds another account's session while the page still checks it. */
      function authClientSignsInAs(userId: string) {
        authClient.session = sessionOf(userId);
      }
      /** The session ends with no mark of a sign-out (a lapse): a page that opened signed in keeps its form, owned by no one. */
      function signOutHere(redraw: () => void) {
        authClient.session = null;
        authState.signedIn = false;
        draftOwnerOverride.current = { owner: null, carriedDraft: false, keepsVisitorForm: false };
        redraw();
      }
      const keepAshasStartImage = () => getPersistedFileMock.mockImplementation(async (key: string) => (
        key === 'create-video:start-image:user-1' ? new File(['harbour'], 'harbour.png', { type: 'image/png' }) : null
      ));
      const authorizationOf = (init: RequestInit | undefined) => new Headers(init?.headers).get('Authorization');
      const startsSent = () => fetchMock.mock.calls.filter(([input, init]) => String(input).includes('/api/generations') && init?.method === 'POST');
      async function settle() {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      async function pressForAsha() {
        signInAs('user-1');
        const view = render(page());
        await settle();
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());
        return view;
      }

      // Each creator is drawn for one owner and stops what it started as it goes: development's
      // Strict Mode mounts it twice, and the second mount's presses go on.
      it('still sends a press on a page that development’s Strict Mode mounts twice', async () => {
        render(<StrictMode><CreateVideoClient prefill={{}} /></StrictMode>);
        await settle();
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());
        expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
        expect(postedStarts()).toHaveLength(1);
        expect(mockUpdateCredits).toHaveBeenCalledWith(900);
      });

      it('drops the earlier account’s unanswered start, and the next account’s press sends its own run', async () => {
        answerStarts(async () => {
          throw new TypeError('Failed to fetch');
        });
        const view = await pressForAsha();
        expect(await screen.findByText(START_UNCONFIRMED)).toBeInTheDocument();

        signInAs('user-2', () => view.rerender(page()));
        await settle();
        expect(screen.queryByText(START_UNCONFIRMED)).toBeNull();
        expect(screen.queryByRole('button', { name: 'Check again' })).toBeNull();

        fireEvent.change(promptBox(), { target: { value: BENS_PROMPT } });
        fireEvent.click(generateButton());
        expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
        const [ashas, bens] = postedStarts();
        expect(bens.body).toMatchObject({ prompt: BENS_PROMPT });
        expect(bens.key).not.toBe(ashas.key);
        expect(authorizationOf(startsSent()[1][1])).toBe('Bearer token-user-2');
      });

      it('checks no start again under a session another account has taken, while the page still checks it', async () => {
        answerStarts(async () => {
          throw new TypeError('Failed to fetch');
        });
        await pressForAsha();
        expect(await screen.findByText(START_UNCONFIRMED)).toBeInTheDocument();

        authClientSignsInAs('user-2');
        fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
        await settle();

        expect(postedStarts()).toHaveLength(1);
        // Still Asha's, to check under her session.
        expect(screen.getByRole('button', { name: 'Check again' })).toBeInTheDocument();
      });

      it.each([
        ['once the page knows', true],
        ['while the page still checks the session', false],
      ])('sends nothing for a press still uploading when another account signs in, %s', async (_when, pageKnows) => {
        getPersistedFileMock.mockImplementation(async (key: string) => (
          key === 'create-video:start-image:user-1' ? new File(['harbour'], 'harbour.png', { type: 'image/png' }) : null
        ));
        let finishUpload: () => void = () => undefined;
        temporaryUploadMock.mockImplementationOnce((file: File) => new Promise((resolve) => {
          finishUpload = () => resolve({ signedUrl: `https://signed.example.com/uploads/user-1/${file.name}`, storagePath: `uploads/user-1/${file.name}` });
        }));
        signInAs('user-1');
        const view = render(page());
        await waitFor(() => expect(screen.getByAltText('Start image')).toBeInTheDocument());
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());
        await waitFor(() => expect(temporaryUploadMock).toHaveBeenCalled());

        if (pageKnows) signInAs('user-2', () => view.rerender(page()));
        else authClientSignsInAs('user-2');
        await settle();
        await act(async () => finishUpload());
        await settle();

        expect(startsSent()).toEqual([]);
        expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
        expect(mockUpdateCredits).not.toHaveBeenCalled();
        // Uploaded for Asha alone: under another account's session the upload refuses to go.
        expect(temporaryUploadMock).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'harbour.png' }),
          expect.objectContaining({ userId: 'user-1' }),
        );
      });

      it('uploads and sends nothing for a press made after another account took the session, before the page heard', async () => {
        getPersistedFileMock.mockImplementation(async (key: string) => (
          key === 'create-video:start-image:user-1' ? new File(['harbour'], 'harbour.png', { type: 'image/png' }) : null
        ));
        signInAs('user-1');
        render(page());
        await waitFor(() => expect(screen.getByAltText('Start image')).toBeInTheDocument());
        fireEvent.change(promptBox(), { target: { value: PROMPT } });

        authClientSignsInAs('user-2');
        fireEvent.click(generateButton());
        await settle();

        expect(temporaryUploadMock).not.toHaveBeenCalled();
        expect(startsSent()).toEqual([]);
      });

      it('uploads and sends nothing for a press on a page signed out in another tab, once another account took the session', async () => {
        keepAshasStartImage();
        signInAs('user-1');
        const view = render(page());
        await waitFor(() => expect(screen.getByAltText('Start image')).toBeInTheDocument());
        fireEvent.change(promptBox(), { target: { value: PROMPT } });

        // Asha's session ends with no mark of a sign-out (a lapse): the page keeps her form, owned by no one. Ben then signs in
        // there, and the browser has his session before the page does.
        signOutHere(() => view.rerender(page()));
        authClientSignsInAs('user-2');
        fireEvent.click(generateButton());
        await settle();

        expect(temporaryUploadMock).not.toHaveBeenCalled();
        expect(startsSent()).toEqual([]);
      });

      it('forgets a start refused after the page was left, so the next visit does not send it again', async () => {
        let answer: (response: Response) => void = () => undefined;
        answerStarts(() => new Promise<Response>((resolve) => { answer = resolve; }));
        const view = await pressForAsha();
        await waitFor(() => expect(startsSent()).toHaveLength(1));

        view.unmount();
        await act(async () => answer({
          ok: false,
          status: 402,
          json: async () => ({ code: 'insufficient_credits', error: 'Insufficient credits. This action costs 12 credits.' }),
        } as Response));

        expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
      });

      it('still sends a press whose page was left while its frame went up, under its own account', async () => {
        keepAshasStartImage();
        let finishUpload: () => void = () => undefined;
        temporaryUploadMock.mockImplementationOnce((file: File) => new Promise((resolve) => {
          finishUpload = () => resolve({ signedUrl: `https://signed.example.com/uploads/user-1/${file.name}`, storagePath: `uploads/user-1/${file.name}` });
        }));
        signInAs('user-1');
        const view = render(page());
        await waitFor(() => expect(screen.getByAltText('Start image')).toBeInTheDocument());
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());
        await waitFor(() => expect(temporaryUploadMock).toHaveBeenCalled());

        view.unmount();
        await act(async () => finishUpload());

        await waitFor(() => expect(startsSent()).toHaveLength(1));
        expect(authorizationOf(startsSent()[0][1])).toBe('Bearer token-user-1');
      });

      it('prepares no Seedance asset under a session another account has taken, while the page still checks it', async () => {
        getPersistedImageElementRecordsMock.mockImplementation(async (key: string) => (key.endsWith(':user-1')
          ? [{ id: 'asha-picture', displayName: 'Asha’s lantern', file: new File(['lantern'], 'lantern.png', { type: 'image/png' }) }]
          : []));
        signInAs('user-1');
        render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        const [prepare] = await screen.findAllByRole('button', { name: 'Prepare asset' });

        authClientSignsInAs('user-2');
        fireEvent.click(prepare);
        await settle();

        expect(temporaryUploadMock).not.toHaveBeenCalled();
        expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/seedance-assets'))).toEqual([]);
      });

      it('greets only the account the page came back from sign-up with', async () => {
        const welcomePage = () => <CreateVideoClient prefill={{}} welcome={{ referral: null }} />;
        const welcomeReads = () => fetchMock.mock.calls
          .filter(([input]) => String(input) === '/api/credits/welcome')
          .map(([, init]) => authorizationOf(init));
        signInAs('user-1');
        const view = render(welcomePage());
        await waitFor(() => expect(welcomeReads()).toContain('Bearer token-user-1'));

        signInAs('user-2', () => view.rerender(welcomePage()));
        await settle();

        expect(welcomeReads()).not.toContain('Bearer token-user-2');
        expect(screen.queryByText(/You’re signed in|You’re in:/)).toBeNull();
      });

      it('greets the account back from sign-up when the page first drew the visitor’s form', async () => {
        const welcomePage = () => <CreateVideoClient prefill={{}} welcome={{ referral: null }} handoverNonce="nonce-1" />;
        const welcomeReads = () => fetchMock.mock.calls
          .filter(([input]) => String(input) === '/api/credits/welcome')
          .map(([, init]) => authorizationOf(init));
        // The server read no session on the way back from sign-up, so the page opened as the visitor's.
        authClient.session = null;
        authState.signedIn = false;
        draftOwnerOverride.current = { owner: VISITOR_DRAFT_OWNER, carriedDraft: false, keepsVisitorForm: false };
        const view = render(welcomePage());
        await settle();

        // The browser then has the account's session, and the visitor's draft moves to it.
        authState.signedIn = true;
        authClientSignsInAs('user-1');
        draftOwnerOverride.current = { owner: null, carriedDraft: false, keepsVisitorForm: false };
        view.rerender(welcomePage());
        await settle();
        signInAs('user-1');
        draftOwnerOverride.current = { owner: 'user-1', carriedDraft: true, keepsVisitorForm: false };
        view.rerender(welcomePage());

        await waitFor(() => expect(welcomeReads()).toContain('Bearer token-user-1'));
      });

      it('shows the next account none of the posts the page was drawn with for the earlier one', async () => {
        // One stream of posts for the page, as the server hands it.
        const posts = Promise.resolve([startPost('cats')]);
        const postsPage = () => <CreateVideoClient prefill={{}} startPosts={posts} />;
        signInAs('user-1');
        let view!: ReturnType<typeof render>;
        await act(async () => {
          view = render(postsPage());
        });
        await waitFor(() => expect(screen.getAllByRole('link', { name: /^Remix “Kung fu cats”/ }).length).toBeGreaterThan(0));

        // Read for Asha, shown to her: Ben's blocks and hides never filtered them.
        signInAs('user-2', () => view.rerender(postsPage()));
        await settle();

        expect(screen.queryAllByRole('link', { name: /^Remix “Kung fu cats”/ })).toEqual([]);
      });

      it('sends none of the earlier account’s frames up for an Enhance under a session another account has taken', async () => {
        keepAshasStartImage();
        signInAs('user-1');
        render(page());
        await waitFor(() => expect(screen.getByAltText('Start image')).toBeInTheDocument());

        authClientSignsInAs('user-2');
        const enhance = enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { prepareContext?: () => Promise<unknown> };
        await act(async () => {
          await enhance.prepareContext?.().catch(() => undefined);
        });

        expect(temporaryUploadMock).not.toHaveBeenCalled();
      });

      it('says nothing of a Seedance refresh refused under a session another account has taken', async () => {
        getPersistedImageElementRecordsMock.mockImplementation(async (key: string) => (key.endsWith(':user-1')
          ? [{ id: 'asha-picture', displayName: 'Asha’s lantern', file: new File(['lantern'], 'lantern.png', { type: 'image/png' }) }]
          : []));
        fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
          String(input).startsWith('/api/seedance-assets')
            ? { ok: true, status: 200, json: async () => ({ success: true, assetId: 'asset-lantern', status: 'active' }) } as Response
            : defaultResponse(input, init)
        ));
        signInAs('user-1');
        render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        const card = await screen.findByRole('group', { name: 'Seedance Assets' });
        fireEvent.click(within(card).getAllByRole('button', { name: 'Prepare asset' })[0]);
        await waitFor(() => expect(card).toHaveTextContent('Asset ID: asset-lantern'));

        authClientSignsInAs('user-2');
        fireEvent.click(within(card).getByRole('button', { name: 'Refresh' }));
        await settle();

        expect(screen.queryByText('Upload cancelled.')).toBeNull();
        expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/seedance-assets?assetId='))).toEqual([]);
      });

      it('names the form’s account to a Prepare’s upload while the browser holds no session', async () => {
        getPersistedImageElementRecordsMock.mockImplementation(async (key: string) => (key.endsWith(':user-1')
          ? [{ id: 'asha-picture', displayName: 'Asha’s lantern', file: new File(['lantern'], 'lantern.png', { type: 'image/png' }) }]
          : []));
        signInAs('user-1');
        const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
        const [prepare] = await screen.findAllByRole('button', { name: 'Prepare asset' });

        // Asha's session lapses; the page keeps her form, and her Prepare names her to its
        // upload, which then goes up under no other account's session that lands meanwhile.
        signOutHere(() => view.rerender(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />));
        fireEvent.click(prepare);
        await settle();

        expect(temporaryUploadMock).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'lantern.png' }),
          expect.objectContaining({ userId: 'user-1' }),
        );
      });

      it('takes the earlier account’s result, its caption and its Post form off the canvas', async () => {
        fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
          String(input).startsWith('/api/generations?') && !String(input).includes('detail=')
            ? { ok: true, status: 200, json: async () => ({ generations: [{ id: 'gen-run-1', title: 'Harbour at dusk', paywallPrefill: null }] }) } as Response
            : defaultResponse(input, init)
        ));
        const view = await pressForAsha();
        expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
        expect(screen.getByText(PROMPT, { selector: 'p' })).toBeInTheDocument();
        expect(await screen.findByRole('form', { name: 'Post it to the feed' })).toBeInTheDocument();

        signInAs('user-2', () => view.rerender(page()));
        await settle();

        expect(screen.queryByRole('link', { name: 'Download video' })).toBeNull();
        expect(screen.queryByText(PROMPT, { selector: 'p' })).toBeNull();
        expect(screen.queryByRole('form', { name: 'Post it to the feed' })).toBeNull();
      });

      it('takes the earlier account’s failed run off the canvas', async () => {
        fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
          String(input).includes('/api/generate-video?id=')
            ? { ok: true, status: 200, json: async () => ({ status: 'failed', error: 'The provider could not render Asha’s harbour.' }) } as Response
            : defaultResponse(input, init)
        ));
        const view = await pressForAsha();
        expect(await screen.findByRole('alert')).toHaveTextContent('The provider could not render Asha’s harbour.');

        signInAs('user-2', () => view.rerender(page()));
        await settle();

        expect(screen.queryByText(/could not render Asha’s harbour/)).toBeNull();
        expect(screen.queryByRole('heading', { name: 'It didn’t finish' })).toBeNull();
      });

      it('takes the server’s refusal of the earlier account’s start off the page', async () => {
        answerStarts(refusal(402, { code: 'insufficient_credits', error: 'Insufficient credits. This action costs 12 credits.' }));
        const view = await pressForAsha();
        expect(await screen.findByText('Insufficient credits. This action costs 12 credits.')).toBeInTheDocument();

        signInAs('user-2', () => view.rerender(page()));
        await settle();

        expect(screen.queryByText('Insufficient credits. This action costs 12 credits.')).toBeNull();
        expect(screen.queryByRole('button', { name: /Top Up Credits/ })).toBeNull();
      });

      it('drops the earlier account’s remix inputs and its own, and reads the remix again for the next', async () => {
        const remixPage = () => <CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />;
        const ashasRemix: RemixSourceBundle = {
          generation: { id: 'gen-1', title: 'Tide', prompt: 'The dancer follows the tide', category: 'video', model: 'seedance-2-5' },
          result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
          inputs: {
            video: {
              referenceMode: 'elements',
              startFrame: null,
              endFrame: null,
              elements: [],
              referenceVideos: [{
                kind: 'video',
                label: 'Video reference 1',
                storagePath: 'generation_inputs/user-1/gen-1/00-reference_video.mp4',
                sourceGenerationId: 'gen-1',
                url: 'https://signed.example.com/generation_inputs/user-1/gen-1/00-reference_video.mp4',
                durationSeconds: 6,
              }],
            },
          },
          workflowSettings: { model: 'seedance-2-5' },
          restoreIssues: [],
        };
        // A remix gives a run's own inputs to the account that made it; another reads the post alone.
        const bensRemix: RemixSourceBundle = {
          ...ashasRemix,
          inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [] } },
        };
        fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
          String(input).includes('/api/remix-source')
            ? { ok: true, status: 200, json: async () => (authorizationOf(init) === 'Bearer token-user-1' ? ashasRemix : bensRemix) } as Response
            : defaultResponse(input, init)
        ));
        signInAs('user-1');
        const view = render(remixPage());
        expect((await screen.findAllByText('Video reference 1')).length).toBeGreaterThan(0);
        fireEvent.change(view.container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"][multiple]')!, {
          target: { files: [new File(['selfie'], 'selfie.png', { type: 'image/png' })] },
        });
        await waitFor(() => expect(screen.queryAllByDisplayValue('Element 1').length).toBeGreaterThan(0));

        signInAs('user-2', () => view.rerender(remixPage()));
        await waitFor(() => expect(remixReads()
          .map(([, init]) => authorizationOf(init))).toEqual(['Bearer token-user-1', 'Bearer token-user-2']));
        await settle();

        expect(screen.queryAllByText('Video reference 1')).toEqual([]);
        expect(screen.queryAllByDisplayValue('Video reference 1')).toEqual([]);
        expect(screen.queryAllByDisplayValue('Element 1')).toEqual([]);
        expect(screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/)).toHaveValue('The dancer follows the tide');
      });
    });

    it('keeps the key of a start that got no answer, and Check again sends that key and body once more', async () => {
      answerStarts(async () => {
        throw new TypeError('Failed to fetch');
      });
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      expect(await screen.findByText('We couldn’t confirm your generation started. Check again — that can’t start a second run.')).toBeInTheDocument();
      const [first] = postedStarts();
      expect(first.body.expectedCostCredits).toBe(12);
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toMatchObject({ idempotencyKey: first.key, body: { prompt: PROMPT, expectedCostCredits: 12 } });
      // Nothing on the page can start a second run while this one is unanswered.
      expect(queryGenerateButton()).toBeNull();

      // The price moves meanwhile. Checking again is the same attempt, so it goes with the
      // price it was sent with: another body under the same key is refused as a reused key.
      quoteStandIn.answers = [15];
      fireEvent.change(promptBox(), { target: { value: `${PROMPT} The water stays calm.` } });
      expect(screen.getByRole('button', { name: 'Start a new run · 15 credits' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Check again' }));

      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      const starts = postedStarts();
      expect(starts).toHaveLength(2);
      expect(starts[1].key).toBe(first.key);
      expect(starts[1].body).toEqual(first.body);
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
      expect(screen.queryByText(/couldn’t confirm/)).toBeNull();
    });

    it('stops watching for a newer build while a start is out, so no reload can cut it off', async () => {
      let answer: (response: Response) => void = () => undefined;
      answerStarts(() => new Promise<Response>((resolve) => {
        answer = resolve;
      }));
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(deployState.enabled.at(-1)).toBe(true));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      await waitFor(() => expect(postedStarts()).toHaveLength(1));
      await waitFor(() => expect(deployState.enabled.at(-1)).toBe(false));

      answer({ ok: true, status: 200, json: async () => startedRunBody() } as Response);
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      await waitFor(() => expect(deployState.enabled.at(-1)).toBe(true));
    });

    it('lets the creator give up on an unanswered start and start a new run under a new key', async () => {
      answerStarts(refusal(504, {}));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      await screen.findByRole('button', { name: 'Check again' });

      // Priced on its button: the unanswered start may yet have started.
      fireEvent.click(screen.getByRole('button', { name: 'Start a new run · 12 credits' }));

      await waitFor(() => expect(postedStarts()).toHaveLength(2));
      expect(postedStarts()[1].key).not.toBe(postedStarts()[0].key);
      expect(postedStarts()[1].body.expectedCostCredits).toBe(12);
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
    });

    it('drops the key of a refused start, and puts the cursor back in the prompt the server refused', async () => {
      answerStarts(refusal(422, { code: 'INVALID_GENERATION_REQUEST', error: 'Shot 1 is too long.' }));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      expect(await screen.findByText('Shot 1 is too long.')).toBeInTheDocument();
      expect(promptBox()).toHaveFocus();
      expect(screen.queryByText(/couldn’t confirm/)).toBeNull();
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();

      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(2));
      expect(postedStarts()[1].key).not.toBe(postedStarts()[0].key);
    });

    it('puts the cursor back in the prompt when the server blocks it', async () => {
      answerStarts(refusal(422, { code: 'prompt_blocked', error: 'This prompt can’t be used. Edit it and try again.' }));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      expect(await screen.findByText('This prompt can’t be used. Edit it and try again.')).toBeInTheDocument();
      expect(promptBox()).toHaveFocus();
    });

    // The body is sent as it was saved, whatever the price shows now: with the price it was
    // sent with, or with none from a page before prices were sent.
    it.each([
      ['with no price', {}],
      ['with the price it was sent with', { expectedCostCredits: 9 }],
    ])('replays a start this tab never heard back from when the page opens, %s, before looking for a running one', async (_case, price) => {
      const body = {
        kind: 'video',
        modelId: 'kling-3.0-video',
        catalogRevision: 'test-catalog-rev',
        prompt: PROMPT,
        shots: [],
        settings: { duration: 5 },
        inputs: [],
        ...price,
      };
      catalogClient.savePendingWebStart({
        version: 1,
        tool: 'video',
        idempotencyKey: 'video:kept-key',
        body,
        catalogRevision: 'test-catalog-rev',
        createdAt: new Date().toISOString(),
        userId: 'user-1',
      });

      render(<CreateVideoClient prefill={{}} />);

      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      expect(postedStarts()).toEqual([{ key: 'video:kept-key', body: { schemaVersion: 3, ...body } }]);
      expect(activeRunReads()).toHaveLength(0);
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
    });

    it('does not replay a start another account left in this tab', async () => {
      catalogClient.savePendingWebStart({
        version: 1,
        tool: 'video',
        idempotencyKey: 'video:their-key',
        body: { kind: 'video', modelId: 'kling-3.0-video', catalogRevision: 'test-catalog-rev', prompt: PROMPT, settings: {} },
        catalogRevision: 'test-catalog-rev',
        createdAt: new Date().toISOString(),
        userId: 'user-2',
      });

      render(<CreateVideoClient prefill={{}} />);

      await waitFor(() => expect(activeRunReads()).toHaveLength(1));
      expect(postedStarts()).toEqual([]);
    });

    it('hands a run whose status checks keep failing to the background view, after trying again', async () => {
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generate-video?id=')
          ? { ok: false, status: 500, json: async () => ({ error: 'Failed to fetch generation status' }) } as Response
          : defaultResponse(input, init)
      ));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      const getSession = vi.mocked(supabase.auth.getSession);
      await waitFor(() => expect(activeRunReads()).toHaveLength(1));

      vi.useFakeTimers();
      try {
        fireEvent.click(generateButton());
        await act(async () => {
          await vi.advanceTimersByTimeAsync(0);
        });
        const sessionReadsAtStart = getSession.mock.calls.length;
        await act(async () => {
          await vi.advanceTimersByTimeAsync(20_000);
        });

        expect(statusChecks()).toHaveLength(4);
        // The token is read again for every check: a run can outlive the one it started with.
        expect(getSession.mock.calls.length - sessionReadsAtStart).toBeGreaterThanOrEqual(3);
        expect(screen.queryByText('Failed to fetch generation status')).toBeNull();
        expect(screen.getAllByText('Video still processing').length).toBeGreaterThan(0);
      } finally {
        vi.useRealTimers();
      }
    });

    it('rides out one failed status check and shows the result', async () => {
      let checks = 0;
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/api/generate-video?id=')) {
          checks += 1;
          if (checks === 1) return { ok: false, status: 503, json: async () => ({}) } as Response;
        }
        return defaultResponse(input, init);
      });
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      await waitFor(() => expect(activeRunReads()).toHaveLength(1));

      vi.useFakeTimers();
      try {
        fireEvent.click(generateButton());
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2_500);
        });
        expect(checks).toBe(2);
        expect(screen.getByRole('link', { name: 'Download video' })).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });

    // The artboard Failed (owner, 2026-10-28): the canvas names the cause, says the credits
    // are back, offers the same run again, and takes the focus as the run ends.
    it('says on the canvas why a run failed and that its credits came back, and reads the balance again', async () => {
      const balance = watchBalanceRereads();
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generate-video?id=')
          ? { ok: true, status: 200, json: async () => ({ status: 'failed', error: 'The provider could not render this prompt.' }) } as Response
          : defaultResponse(input, init)
      ));
      try {
        render(<CreateVideoClient prefill={{}} />);
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('The provider could not render this prompt.');
        expect(alert).toHaveTextContent('Your 12 credits are back.');
        const canvas = screen.getByRole('region', { name: 'Result' });
        const heading = within(canvas).getByRole('heading', { name: 'It didn’t finish' });
        expect(heading).toHaveFocus();
        // The run's line names no credits: they came back.
        expect(within(canvas).getByTestId('creator-canvas-chip').textContent).not.toMatch(/credit/);
        expect(within(canvas).getByRole('button', { name: /^Try again · / })).toBeEnabled();
        // Said once, on the canvas: not again over the bar.
        expect(screen.getAllByText(/could not render this prompt/)).toHaveLength(1);
        expect(balance.rereads.length).toBeGreaterThan(0);
      } finally {
        balance.stop();
      }
    });

    it('runs the same form again from the failed canvas, and puts the prompt in reach to change it', async () => {
      let starts = 0;
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/api/generate-video?id=')) {
          return { ok: true, status: 200, json: async () => ({ status: 'failed', error: 'Unknown error' }) } as Response;
        }
        if (String(input).includes('/api/generations') && init?.method === 'POST') starts += 1;
        return defaultResponse(input, init);
      });
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const canvas = screen.getByRole('region', { name: 'Result' });
      expect(await within(canvas).findByRole('alert')).toHaveTextContent('The model’s service stopped before your video was done.');
      const startsBefore = starts;
      fireEvent.click(within(canvas).getByRole('button', { name: /^Try again/ }));
      await waitFor(() => expect(starts).toBeGreaterThan(startsBefore));
      expect(await within(canvas).findByRole('alert')).toBeInTheDocument();

      fireEvent.click(within(canvas).getByRole('button', { name: 'Change the prompt' }));
      expect(within(canvas).queryByRole('alert')).not.toBeInTheDocument();
      expect(promptBox()).toHaveFocus();
    });

    // Under the column on a phone the canvas can be out of view: the bar says the run failed.
    it('says in the bar that a run failed, and See why takes a creator at the next prompt to the canvas', async () => {
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generate-video?id=')
          ? { ok: true, status: 200, json: async () => ({ status: 'failed', error: 'The provider could not render this prompt.' }) } as Response
          : defaultResponse(input, init)
      ));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      promptBox().focus();

      const line = await screen.findByText(/^Your run didn’t finish\. Your 12 credits are back\./);
      expect(promptBox()).toHaveFocus();
      const seeWhy = within(line).getByRole('button', { name: 'See why' });
      // A press focuses the button first, as a browser does.
      seeWhy.focus();
      fireEvent.click(seeWhy);
      expect(within(screen.getByRole('region', { name: 'Result' })).getByRole('heading', { name: 'It didn’t finish' })).toHaveFocus();
    });

    // Back over the prompt after a run, the strip pushed the field the creator went to.
    it('keeps the strip of posts off the column once a run was made this visit', async () => {
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generate-video?id=')
          ? { ok: true, status: 200, json: async () => ({ status: 'failed', error: 'Unknown error' }) } as Response
          : defaultResponse(input, init)
      ));
      await act(async () => {
        render(<CreateVideoClient prefill={{}} startPosts={Promise.resolve([startPost('cats')])} />);
      });
      // The canvas's posts, and the column's strip of them.
      await waitFor(() => expect(screen.getAllByRole('link', { name: /^Remix “Kung fu cats”/ })).toHaveLength(2));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const canvas = screen.getByRole('region', { name: 'Result' });
      await within(canvas).findByRole('alert');
      fireEvent.click(within(canvas).getByRole('button', { name: 'Change the prompt' }));

      // Empty again: its posts beside the column, none over the prompt.
      expect(within(canvas).getAllByRole('link', { name: /^Remix “Kung fu cats”/ })).toHaveLength(1);
      expect(screen.getAllByRole('link', { name: /^Remix “Kung fu cats”/ })).toHaveLength(1);
    });

    // A likeness refusal meets the same run again: another model is the way on.
    it('offers another model where the same run cannot get past its failure', async () => {
      const refusal = describeProviderFailure('InputImageSensitiveContentDetected.PolicyViolation');
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generate-video?id=')
          ? { ok: true, status: 200, json: async () => ({ status: 'failed', error: refusal }) } as Response
          : defaultResponse(input, init)
      ));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const canvas = screen.getByRole('region', { name: 'Result' });
      expect(await within(canvas).findByRole('alert')).toHaveTextContent('looks like a photo of a real person');
      expect(within(canvas).queryByRole('button', { name: /^Try again/ })).not.toBeInTheDocument();
      fireEvent.click(within(canvas).getByRole('button', { name: 'Pick another model' }));
      expect(await screen.findByLabelText('Search video models')).toBeInTheDocument();
    });

    // Before its start answers, a run is still the page's: leaving would lose it, and it holds nothing yet.
    it('says the page can be left, and what the run holds, only once its start answered', async () => {
      let answerStart: ((response: Response) => void) | null = null;
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).includes('/api/generations') && init?.method === 'POST') {
          return new Promise<Response>((resolve) => { answerStart = resolve; });
        }
        if (String(input).includes('/api/generate-video?id=')) return new Promise<Response>(() => {});
        return defaultResponse(input, init);
      });
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const canvas = screen.getByRole('region', { name: 'Result' });
      expect(await within(canvas).findByRole('heading', { name: 'Making your video' })).toBeInTheDocument();
      await waitFor(() => expect(answerStart).not.toBeNull());
      expect(within(canvas).queryByText(/You can leave this page/)).not.toBeInTheDocument();
      expect(within(canvas).queryByText(/held for this run/)).not.toBeInTheDocument();

      await act(async () => {
        answerStart!({ ok: true, status: 200, json: async () => startedRunBody() } as Response);
      });
      expect(await within(canvas).findByText(/You can leave this page/)).toBeInTheDocument();
      expect(within(canvas).getByText('12 credits are held for this run. If it fails, they come back.')).toBeInTheDocument();
    });

    it('names a run picked up on load by its own model, with what it holds', async () => {
      const run = { id: 'gen-old', predictionId: 'pred-old', status: 'processing', createdAt: new Date().toISOString(), cost: 19, prompt: 'An earlier run', model: 'kling-3.0-video', duration: 5 };
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/generations/active?tool=video') return { ok: true, status: 200, json: async () => ({ run }) } as Response;
        return String(input).includes('/api/generate-video?id=') ? new Promise<Response>(() => {}) : defaultResponse(input, init);
      });
      render(<CreateVideoClient prefill={{}} />);

      const canvas = screen.getByRole('region', { name: 'Result' });
      await waitFor(() => expect(within(canvas).getByTestId('creator-canvas-chip')).toHaveTextContent(`${VIDEO_MODELS['kling-3.0-video'].displayName} · 19 credits`));
      expect(within(canvas).getByTestId('creator-canvas-chip').textContent).toBe(`${VIDEO_MODELS['kling-3.0-video'].displayName} · 19 credits`);
      expect(within(canvas).getByText('19 credits are held for this run. If it fails, they come back.')).toBeInTheDocument();
      expect(statusChecks()[0]?.[0]).toBe('/api/generate-video?id=pred-old');
    });

    // Development mounts the page twice (Strict Mode), and each mount looks. A second follower
    // aborted the first one's poll, whose ending then set the page idle under the live run.
    it('follows a run picked up on load once, though the page mounts twice', async () => {
      const run = { id: 'gen-old', predictionId: 'pred-old', status: 'processing', createdAt: new Date().toISOString(), cost: 19, prompt: 'An earlier run', model: 'kling-3.0-video', duration: 5 };
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/generations/active?tool=video') return { ok: true, status: 200, json: async () => ({ run }) } as Response;
        if (String(input).includes('/api/generate-video?id=')) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })));
          });
        }
        return defaultResponse(input, init);
      });
      render(<StrictMode><CreateVideoClient prefill={{}} /></StrictMode>);

      const canvas = screen.getByRole('region', { name: 'Result' });
      expect(await within(canvas).findByText('19 credits are held for this run. If it fails, they come back.')).toBeInTheDocument();
      await waitFor(() => expect(activeRunReads()).toHaveLength(2));
      // Both looks answered and every step after them ran.
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(statusChecks()).toHaveLength(1);
      expect(within(canvas).getByText('19 credits are held for this run. If it fails, they come back.')).toBeInTheDocument();
    });

    it('keeps the creator\'s own press, refusal and all, when the look answers after it', async () => {
      const run = { id: 'gen-old', predictionId: 'pred-old', status: 'processing', createdAt: new Date().toISOString(), cost: 19, prompt: 'An earlier run', model: 'kling-3.0-video', duration: 5 };
      const refused = refusal(402, { code: 'insufficient_credits', error: 'Insufficient credits. This action costs 12 credits.' });
      let answerLook: (response: Response) => void = () => undefined;
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/generations/active?tool=video') return new Promise<Response>((resolve) => { answerLook = resolve; });
        if (String(input).includes('/api/generations') && init?.method === 'POST') return refused();
        return defaultResponse(input, init);
      });
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(activeRunReads()).toHaveLength(1));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      expect(await screen.findByText('Insufficient credits. This action costs 12 credits.')).toBeInTheDocument();

      await act(async () => {
        answerLook({ ok: true, status: 200, json: async () => ({ run }) } as Response);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(screen.getByText('Insufficient credits. This action costs 12 credits.')).toBeInTheDocument();
      expect(statusChecks()).toHaveLength(0);
    });

    // The page's unmount aborts only a poll that exists: a look still out then would start
    // one nothing stops.
    it('drops a look that answers after the page has gone', async () => {
      const run = { id: 'gen-old', predictionId: 'pred-old', status: 'processing', createdAt: new Date().toISOString(), cost: 19, prompt: 'An earlier run', model: 'kling-3.0-video', duration: 5 };
      let answerLook: (response: Response) => void = () => undefined;
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input) === '/api/generations/active?tool=video'
          ? new Promise<Response>((resolve) => { answerLook = resolve; })
          : defaultResponse(input, init)
      ));
      const view = render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(activeRunReads()).toHaveLength(1));

      view.unmount();
      await act(async () => {
        answerLook({ ok: true, status: 200, json: async () => ({ run }) } as Response);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(statusChecks()).toHaveLength(0);
    });

    // The artboard Generating (owner, 2026-10-28): the run's line with what it holds, that
    // the page can be left and an alert says when it is done, and posts to watch meanwhile.
    it('says what a run at work holds and that an alert comes when it is done, with posts to watch', async () => {
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/generate-video?id=')
          ? new Promise<Response>(() => {})
          : defaultResponse(input, init)
      ));
      // In act, so the posts the page was handed are read before the run starts.
      await act(async () => {
        render(<CreateVideoClient prefill={{}} startPosts={Promise.resolve([startPost('cats')])} />);
      });
      // The canvas's posts, and the column's strip of them (each drawn at its own widths).
      await waitFor(() => expect(screen.getAllByRole('link', { name: /^Remix “Kung fu cats”/ })).toHaveLength(2));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const canvas = screen.getByRole('region', { name: 'Result' });
      expect(await within(canvas).findByRole('heading', { name: 'Making your video' })).toBeInTheDocument();
      await waitFor(() => expect(within(canvas).getByTestId('creator-canvas-chip')).toHaveTextContent(/ · 12 credits$/));
      expect(within(canvas).getByText('12 credits are held for this run. If it fails, they come back.')).toBeInTheDocument();
      expect(within(canvas).getByText(/you’ll get an alert when it’s ready/)).toBeInTheDocument();
      expect(within(canvas).getByRole('region', { name: 'While you wait' })).toBeInTheDocument();
      // The column's strip is for an empty canvas.
      expect(screen.queryByRole('region', { name: 'Start from a post' })).not.toBeInTheDocument();
    });

    // The build notes: focus moves to "Done" when a run ends.
    it('says Done with the run\'s line and gives the result the focus when the run ends', async () => {
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const canvas = screen.getByRole('region', { name: 'Result' });
      const heading = await within(canvas).findByRole('heading', { name: 'Done' });
      await waitFor(() => expect(heading).toHaveFocus());
      expect(within(canvas).getByTestId('creator-canvas-chip')).toHaveTextContent(/ · 12 credits$/);
      // The prompt the run was sent with stays with its clip.
      expect(within(canvas).getByText(PROMPT)).toBeInTheDocument();
    });

    // The shell's run toast would only say again what the canvas says, over Publish (2026-10-30):
    // the page follows the run it shows, and says how it ended once the canvas shows that.
    it('tells the shell\'s run toasts it follows its run, then how it ended once the canvas shows it', async () => {
      clearGenerationsOnPage();
      const heard = vi.fn();
      const unsubscribe = subscribeToGenerationOnPage(heard);
      try {
        let answerStatus: ((response: Response) => void) | null = null;
        fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
          if (String(input).includes('/api/generate-video?id=')) {
            return new Promise<Response>((resolve) => { answerStatus = resolve; });
          }
          return defaultResponse(input, init);
        });
        render(<CreateVideoClient prefill={{}} />);
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());

        const canvas = screen.getByRole('region', { name: 'Result' });
        expect(await within(canvas).findByRole('heading', { name: 'Making your video' })).toBeInTheDocument();
        await waitFor(() => expect(heard).toHaveBeenCalledWith({ id: 'gen-run-1', state: 'following' }));
        expect(heard).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(answerStatus).not.toBeNull());

        await act(async () => {
          answerStatus!({ ok: true, status: 200, json: async () => ({ status: 'failed', error: 'Unknown error' }) } as Response);
        });
        expect(await within(canvas).findByRole('heading', { name: 'It didn’t finish' })).toBeInTheDocument();
        await waitFor(() => expect(heard).toHaveBeenCalledWith({ id: 'gen-run-1', state: 'failed' }));
        expect(heard).toHaveBeenCalledTimes(2);
      } finally {
        unsubscribe();
        clearGenerationsOnPage();
      }
    });

    it('leaves the focus with a creator already typing the next prompt when the run ends', async () => {
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      promptBox().focus();

      const canvas = screen.getByRole('region', { name: 'Result' });
      await within(canvas).findByRole('heading', { name: 'Done' });
      expect(promptBox()).toHaveFocus();
    });

    // Owner, 2026-11-01: a remix opens on its original's model whatever the balance, so a
    // card the balance is short of still says that run's price.
    it('prices each start post\'s remix on the post\'s own model, whatever the balance', async () => {
      authState.credits = 25;
      await act(async () => {
        render(<CreateVideoClient prefill={{}} startPosts={Promise.resolve([startPost('cats')])} />);
      });
      const remixes = await screen.findAllByRole('link', { name: 'Remix “Kung fu cats” by @fluffy, 42 credits' });
      expect(remixes).toHaveLength(2);
      for (const remix of remixes) expect(remix).toHaveTextContent('Remix · 42');
    });

    it('offers a top-up when the server says the credits are short, and reads the balance again', async () => {
      const balance = watchBalanceRereads();
      answerStarts(refusal(402, { code: 'insufficient_credits', error: 'Insufficient credits. This action costs 12 credits.' }));
      try {
        render(<CreateVideoClient prefill={{}} />);
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());

        expect(await screen.findByText('Insufficient credits. This action costs 12 credits.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
        expect(queryGenerateButton()).toBeNull();
        expect(balance.rereads.length).toBeGreaterThan(0);
        expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
      } finally {
        balance.stop();
      }
    });

    it('watches for a newer build while idle, and at the press saves the draft and reloads instead of sending', async () => {
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(deployState.enabled.at(-1)).toBe(true));
      await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalled());

      deployState.newBuildAvailable = true;
      // The change draws the page again, which reads the new answer.
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      // jsdom does not navigate: it reports each navigation it was asked for, a reload
      // included, as not implemented.
      const { virtualConsole } = (globalThis as unknown as {
        jsdom: { virtualConsole: { on: (event: string, listener: (error: Error) => void) => void; off: (event: string, listener: (error: Error) => void) => void } };
      }).jsdom;
      const navigations: string[] = [];
      const onJsdomError = (jsdomError: Error) => {
        if (/navigation/i.test(jsdomError.message)) navigations.push(jsdomError.message);
      };
      virtualConsole.on('jsdomError', onJsdomError);
      try {
        fireEvent.click(generateButton());

        // Saved at the press, ahead of the half-second wait of an ordinary save.
        await waitFor(
          () => expect(saveCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1', expect.objectContaining({ prompt: PROMPT })),
          { timeout: 300 },
        );
        await waitFor(() => expect(navigations).toHaveLength(1));
        expect(postedStarts()).toEqual([]);
        expect(temporaryUploadMock).not.toHaveBeenCalled();
      } finally {
        virtualConsole.off('jsdomError', onJsdomError);
      }
    });

    it('sends a lapsed session to sign in on this page’s own link, with the draft saved under the account', async () => {
      window.history.replaceState({}, '', '/create-video?model=seedance-1.5-pro&prompt=harbour');
      try {
        render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
        await waitFor(() => expect(activeRunReads()).toHaveLength(1));
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalled());
        vi.mocked(supabase.auth.getSession).mockResolvedValueOnce({ data: { session: null }, error: null } as never);
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());

        // Not the visitor's sheet: its hand-over would move the visitor slot over this
        // account's draft.
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
          `/login?returnUrl=${encodeURIComponent('/create-video?model=seedance-1.5-pro&prompt=harbour')}`,
        ));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(saveCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1', expect.objectContaining({ prompt: PROMPT }));
        expect(postedStarts()).toEqual([]);
      } finally {
        window.history.replaceState({}, '', '/');
      }
    });

    // The sign-in page replaced the creators' sign-up sheet (owner, 2026-11-09).
    it('lets a signed-out visitor set up a run, and sends Generate to the sign-in page with the draft saved and marked for them', async () => {
      authState.signedIn = false;
      window.history.replaceState({}, '', '/create-video?prompt=boat&model=seedance-1.5-pro');
      try {
        const view = render(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} />);
        // The visitor's own draft is read back, as an account's is.
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'visitor'));

        expect(screen.getByText('Try it before you sign up')).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Studio/ })).not.toBeInTheDocument();
        expect(view.container.querySelector('[data-creator-bar-note]')).toHaveTextContent('New accounts get 25 free credits');

        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(screen.getByRole('button', { name: 'Sign up to generate' }));
        // A second press while the page leaves makes no second trip, and no second mark.
        fireEvent.click(screen.getByRole('button', { name: 'Sign up to generate' }));

        // Back to this creator with the hand-over's nonce, and without the link's own settings,
        // which the saved draft carries.
        await waitFor(() => expect(mockPush).toHaveBeenCalledWith(
          expect.stringMatching(/^\/login\?returnUrl=%2Fcreate-video%3Fhandover%3D[A-Za-z0-9-]{8,64}$/),
        ));
        expect(mockPush).toHaveBeenCalledTimes(1);
        const nonce = new URL(decodeURIComponent(String(mockPush.mock.calls[0][0]).split('returnUrl=')[1]), 'https://magicbooklet.com').searchParams.get('handover');
        expect(JSON.parse(window.localStorage.getItem('magicbooklet:creator-draft-handover') ?? 'null')).toMatchObject({ tool: 'video', nonce });
        // Saved before the page leaves.
        const saved = saveCreatorDraftMock.mock.calls.findIndex(([tool, owner, draft]) => tool === 'video' && owner === 'visitor' && (draft as { prompt?: string } | undefined)?.prompt === PROMPT);
        expect(saved).toBeGreaterThanOrEqual(0);
        expect(saveCreatorDraftMock.mock.invocationCallOrder[saved]).toBeLessThan(mockPush.mock.invocationCallOrder[0]);
        expect(postedStarts()).toEqual([]);
        expect(temporaryUploadMock).not.toHaveBeenCalled();
      } finally {
        window.history.replaceState({}, '', '/');
        window.localStorage.removeItem('magicbooklet:creator-draft-handover');
      }
    });

    it('never saves an account’s form into the browser’s visitor slot once its session ends on the page', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const view = render(<CreateVideoClient prefill={{}} />);
        await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1'));
        fireEvent.change(promptBox(), { target: { value: PROMPT } });

        // The session lapses, or ends with no mark of a sign-out: the page stays open.
        authState.signedIn = false;
        view.rerender(<CreateVideoClient prefill={{}} />);
        // Not a visitor's page: no sheet that would promise a form nothing saves any more.
        expect(screen.queryByRole('button', { name: 'Sign up to generate' })).not.toBeInTheDocument();
        fireEvent.change(promptBox(), { target: { value: `${PROMPT} Edited after signing out.` } });
        await act(async () => {
          vi.advanceTimersByTime(2000);
        });
        view.unmount();

        expect(saveCreatorDraftMock.mock.calls.some(([, owner]) => owner === 'visitor')).toBe(false);
        expect(loadCreatorDraftMock).not.toHaveBeenCalledWith('video', 'visitor');
      } finally {
        vi.useRealTimers();
      }
    });

    // Owner, 2026-11-01, "Yes, clear it": a sign-out made in this browser clears the page, and the
    // page is the visitor's after it.
    it('clears the page when its account signs out in this browser, and leaves it the visitor’s', async () => {
      const view = render(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} />);
      await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1'));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });

      authState.signedIn = false;
      authState.signedOut = true;
      view.rerender(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} />);

      await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'visitor'));
      expect(promptBox()).toHaveValue('');
      expect(screen.getByRole('button', { name: 'Sign up to generate' })).toBeInTheDocument();
      expect(view.container.querySelector('[data-creator-bar-note]')).toHaveTextContent('New accounts get 25 free credits');
      expect(JSON.stringify(saveCreatorDraftMock.mock.calls.filter(([, owner]) => owner === 'visitor'))).not.toContain(PROMPT);
    });

    it('checks a visitor’s form as Generate does before asking for an account', async () => {
      authState.signedIn = false;
      render(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} />);
      await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'visitor'));

      fireEvent.click(screen.getByRole('button', { name: 'Sign up to generate' }));

      expect(await screen.findByText('Please enter a prompt')).toBeInTheDocument();
      expect(mockPush).not.toHaveBeenCalled();
    });

    it('asks a visitor for an account at Enhance, which spends credits', async () => {
      authState.signedIn = false;
      render(<CreateVideoClient prefill={{}} visitorWelcomeCredits={25} />);
      await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalledWith('video', 'visitor'));

      const props = enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { onRequireAccount?: () => void };
      expect(props.onRequireAccount).toBeInstanceOf(Function);
      act(() => props.onRequireAccount?.());

      await waitFor(() => expect(mockPush).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?returnUrl=%2F.*handover%3D[A-Za-z0-9-]{8,64}$/)));
      window.localStorage.removeItem('magicbooklet:creator-draft-handover');
    });

    it('greets an account back from the sign-up it opened here', async () => {
      render(<CreateVideoClient prefill={{}} welcome={{ referral: null }} />);
      // The card asks the welcome credits route for this account's status.
      await waitFor(() => expect(fetchMock.mock.calls.some(([input]) => String(input) === '/api/credits/welcome')).toBe(true));
      // A signed-in Generate keeps its own face and price.
      expect(screen.queryByRole('button', { name: 'Sign up to generate' })).not.toBeInTheDocument();
      expect(enhanceButtonPropsMock.mock.calls.at(-1)?.[0]).toMatchObject({ onRequireAccount: undefined });
    });

    it('saves the prompt and settings for the account, and brings them back before the catalog picks a model', async () => {
      const first = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      chooseAspectRatio('9:16');
      await waitFor(() => expect(saveCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1', expect.objectContaining({
        prompt: PROMPT,
        modelId: 'seedance-1.5-pro',
        aspectRatio: '9:16',
      })));
      const saved = saveCreatorDraftMock.mock.calls.at(-1)?.[2];
      first.unmount();

      // The next visit, on a link that names no model: the catalog's default is Kling 3.0.
      loadCreatorDraftMock.mockResolvedValue(saved);
      render(<CreateVideoClient prefill={{}} />);

      await waitFor(() => expect(promptBox()).toHaveValue(PROMPT));
      expect(screen.getByPlaceholderText('Describe the Seedance 1.5 Pro scene in rich cinematic detail...')).toBeInTheDocument();
      await waitFor(() => expect(quoteStandIn.lastRequest()).toMatchObject({
        modelId: 'seedance-1.5-pro',
        settings: { aspectRatio: '9:16' },
      }));
    });

    it('lets a link’s own prompt win over the saved one, and keeps the rest of the draft', async () => {
      loadCreatorDraftMock.mockResolvedValue({
        prompt: 'The saved prompt',
        modelId: 'seedance-1.5-pro',
        aspectRatio: '9:16',
        isMultiShot: false,
        shots: [{ id: '1', prompt: '', duration: 5 }],
        duration: 5,
      });
      render(<CreateVideoClient prefill={{ prompt: 'The prompt of the link' }} />);

      await waitFor(() => expect(screen.getByPlaceholderText('Describe the Seedance 1.5 Pro scene in rich cinematic detail...')).toHaveValue('The prompt of the link'));
      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ aspectRatio: '9:16' }));
    });

    it('keeps no draft of a remix, which restores its source', async () => {
      stubRemix({
        generation: { id: 'gen-1', title: 'Harbour', prompt: PROMPT, category: 'video', model: 'kling-3.0-video' },
        result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
        inputs: {},
        workflowSettings: { model: 'kling-3.0-video' },
        restoreIssues: [],
      } as RemixSourceBundle);
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(promptBox()).toHaveValue(PROMPT));
      fireEvent.change(promptBox(), { target: { value: `${PROMPT} Again.` } });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 600));
      });
      view.unmount();

      expect(loadCreatorDraftMock).not.toHaveBeenCalled();
      expect(saveCreatorDraftMock).not.toHaveBeenCalled();
    });

    it('reads and writes staged files under the account, and drops the unscoped ones once', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(getPersistedFileMock).toHaveBeenCalledWith('create-video:start-image:user-1'));
      expect(getPersistedImageElementRecordsMock).toHaveBeenCalledWith('create-video:elements:user-1');
      expect(getPersistedValueMock).toHaveBeenCalledWith('create-video:seedance-assets:user-1');
      expect(getPersistedFileMock).not.toHaveBeenCalledWith('create-video:start-image');
      expect(purgeLegacyPersistedMediaMock).toHaveBeenCalledTimes(1);

      const frame = new File(['image'], 'start.png', { type: 'image/png' });
      fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, { target: { files: [frame] } });
      await waitFor(() => expect(setPersistedFileMock).toHaveBeenCalledWith('create-video:start-image:user-1', frame));
    });

    it('uploads a clip once for two presses, and sends its staged copy the second time', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await chooseInputs('References');
      await screen.findByLabelText('Add video');
      await attachClip(view.container, new File(['video-bytes'], 'walk.mp4', { type: 'video/mp4' }));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });

      fireEvent.click(generateButton());
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(2));

      expect(temporaryUploadMock).toHaveBeenCalledTimes(1);
      expect(refreshTemporaryMediaUrlMock).toHaveBeenCalledWith('uploads/user-1/walk.mp4', pressedForUser1);
      const clipOf = (index: number) => postedStarts()[index].body.inputs.find((input) => input.slot === 'videoReferences');
      expect(clipOf(0)).toMatchObject({ url: 'https://signed.example.com/uploads/user-1/walk.mp4', storagePath: 'uploads/user-1/walk.mp4' });
      expect(clipOf(1)).toMatchObject({ url: 'https://signed.example.com/refreshed/uploads/user-1/walk.mp4', storagePath: 'uploads/user-1/walk.mp4' });
    });

    it('keeps the references that went up when another failed, and sends only that one on the next press', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue(['hero', 'villain'].map((name) => (
        { id: `${name}-1`, displayName: name, file: new File(['image'], `${name}.png`, { type: 'image/png' }) }
      )));
      const upload = temporaryUploadMock.getMockImplementation()!;
      let refused = false;
      temporaryUploadMock.mockImplementation(async (file: File, ...rest: unknown[]) => {
        if (file.name === 'villain.png' && !refused) {
          refused = true;
          throw new Error('Too many upload bytes are already reserved.');
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
        return upload(file, ...rest);
      });
      render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await chooseInputs('References');
      fireEvent.change(promptBox(), { target: { value: '@hero meets @villain on the harbour wall at dusk, slow push in.' } });
      await waitFor(() => expect(generateButton()).toBeEnabled());

      fireEvent.click(generateButton());
      expect(await screen.findByText(/Too many upload bytes/)).toBeInTheDocument();
      expect(postedStarts()).toHaveLength(0);
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(1));

      expect(temporaryUploadMock.mock.calls.map(([file]) => (file as File).name).sort()).toEqual(['hero.png', 'villain.png', 'villain.png']);
      expect(refreshTemporaryMediaUrlMock).toHaveBeenCalledWith('uploads/user-1/hero.png', pressedForUser1);
      expect(postedStarts()[0].body.inputs.filter((input) => input.slot === 'imageReferences').map((input) => input.storagePath))
        .toEqual(['uploads/user-1/hero.png', 'uploads/user-1/villain.png']);
    });

    it('uploads a frame once for two presses', async () => {
      const view = render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, {
        target: { files: [new File(['image'], 'start.png', { type: 'image/png' })] },
      });
      await waitFor(() => expect(setPersistedFileMock).toHaveBeenCalled());
      fireEvent.change(promptBox(), { target: { value: PROMPT } });

      fireEvent.click(generateButton());
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(2));

      expect(temporaryUploadMock).toHaveBeenCalledTimes(1);
      const frameOf = (index: number) => postedStarts()[index].body.inputs.find((input) => input.slot === 'startFrame');
      expect(frameOf(1)).toMatchObject({ url: 'https://signed.example.com/refreshed/uploads/user-1/start.png', storagePath: 'uploads/user-1/start.png' });
    });

    it('sends the copy a Seedance preparation uploaded, instead of uploading the image again', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'hero-1', displayName: 'Hero', file: new File(['image'], 'hero.png', { type: 'image/png' }) },
      ]);
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => (
        String(input).includes('/api/seedance-assets')
          ? { ok: true, status: 200, json: async () => ({ success: true, assetId: 'asset-hero', status: 'processing' }) } as Response
          : defaultResponse(input, init)
      ));
      render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      fireEvent.click(await screen.findByRole('button', { name: /Prepare asset/ }));
      await waitFor(() => expect(screen.getByText('Asset ID: asset-hero')).toBeInTheDocument());
      expect(temporaryUploadMock).toHaveBeenCalledTimes(1);

      fireEvent.change(promptBox(), { target: { value: '@hero walks along the harbour at dusk, slow push in.' } });
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(1));

      expect(temporaryUploadMock).toHaveBeenCalledTimes(1);
      expect(refreshTemporaryMediaUrlMock).toHaveBeenCalledWith('uploads/user-1/hero.png', pressedForUser1);
      expect(postedStarts()[0].body.inputs.find((input) => input.slot === 'imageReferences')).toMatchObject({
        url: 'https://signed.example.com/refreshed/uploads/user-1/hero.png',
        storagePath: 'uploads/user-1/hero.png',
        assetId: null,
      });
    });

    it('uploads a clip again when its staged copy is gone', async () => {
      refreshTemporaryMediaUrlMock.mockRejectedValue(new TemporaryMediaReadUrlError('That upload is no longer available.', 404, 'MEDIA_OBJECT_NOT_FOUND'));
      const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await chooseInputs('References');
      await screen.findByLabelText('Add video');
      await attachClip(view.container, new File(['video-bytes'], 'walk.mp4', { type: 'video/mp4' }));
      fireEvent.change(promptBox(), { target: { value: PROMPT } });

      fireEvent.click(generateButton());
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(2));

      expect(refreshTemporaryMediaUrlMock).toHaveBeenCalledTimes(1);
      expect(temporaryUploadMock).toHaveBeenCalledTimes(2);
    });

    it('names a picked file the upload step would refuse, and leaves it out', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await chooseInputs('References');
      await screen.findByLabelText('Add video');
      const huge = new File(['video-bytes'], 'huge.mp4', { type: 'video/mp4' });
      Object.defineProperty(huge, 'size', { value: 300 * 1024 * 1024 });

      fireEvent.change(view.container.querySelector<HTMLInputElement>(clipInput)!, {
        target: { files: [new File(['x'], 'scene.mkv', { type: 'video/x-matroska' }), huge] },
      });

      expect(await screen.findByText(
        'scene.mkv can’t be used: add an MP4, MOV, WebM or M4V video. huge.mp4 is over the 250 MB limit for a video.',
      )).toBeInTheDocument();
      expect(screen.queryByDisplayValue('Video reference 1')).toBeNull();
      expect(setPersistedMediaRecordsMock).not.toHaveBeenCalled();
    });

    it('says how many picks it added when the model takes fewer', async () => {
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      await chooseInputs('References');
      const input = await waitFor(() => {
        const found = view.container.querySelector<HTMLInputElement>('input[type="file"][accept="image/*"][multiple]');
        expect(found).not.toBeNull();
        return found!;
      });

      fireEvent.change(input, {
        target: { files: ['one', 'two', 'three'].map((name) => new File(['image'], `${name}.png`, { type: 'image/png' })) },
      });

      expect(await screen.findByText('Added 2 of 3: this model takes up to 2 image references.')).toBeInTheDocument();
      expect(screen.getAllByPlaceholderText('Rename element')).toHaveLength(2);
    });

    it('sends a prepared Seedance asset by its id beside the file’s own link, and only once it is active', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'hero-1', displayName: 'Hero', file: new File(['image'], 'hero.png', { type: 'image/png' }) },
      ]);
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
        key === 'create-video:reference-videos:user-1'
          ? [{ id: 'clip-1', displayName: 'Dance clip', durationSeconds: 4, file: new File(['clip'], 'dance.mp4', { type: 'video/mp4' }) }]
          : []
      ));
      const asset = (assetId: string, status: 'active' | 'processing') => ({
        assetId,
        assetType: null,
        status,
        sourceUrl: null,
        error: null,
        lastCheckedAt: null,
      });
      getPersistedValueMock.mockImplementation(async (key: string) => (
        key === 'create-video:seedance-assets:user-1'
          ? { images: [asset('asset-hero', 'processing')], videos: [asset('asset-clip', 'active')] }
          : null
      ));
      render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      expect((await screen.findAllByText('Dance clip')).length).toBeGreaterThan(0);
      fireEvent.change(promptBox(), { target: { value: '@hero dances like the reference clip in a bright studio, slow push in.' } });

      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(1));

      const inputs = postedStarts()[0].body.inputs;
      // The link is what the server measures; the id is what the provider is given.
      expect(inputs.find((input) => input.slot === 'videoReferences')).toMatchObject({
        url: 'https://signed.example.com/uploads/user-1/dance.mp4',
        assetId: 'asset-clip',
      });
      // A preparation still processing would fail at the provider after the hold.
      expect(inputs.find((input) => input.slot === 'imageReferences')).toMatchObject({
        url: 'https://signed.example.com/uploads/user-1/hero.png',
        assetId: null,
      });
    });

    it('keeps a remixed Seedance clip’s link and its prepared id, and sends both', async () => {
      const link = 'https://signed.example.com/generation_inputs/owner-1/gen-1/00-reference_video.mp4';
      stubRemix({
        generation: { id: 'gen-1', title: 'Dance', prompt: 'Swap the dancer for the reference', category: 'video', model: 'seedance-2-5' },
        result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
        inputs: {
          video: {
            referenceMode: 'elements',
            startFrame: null,
            endFrame: null,
            elements: [],
            referenceVideos: [{
              kind: 'video',
              label: 'Video reference 1',
              storagePath: 'generation_inputs/owner-1/gen-1/00-reference_video.mp4',
              sourceGenerationId: 'gen-1',
              url: link,
              durationSeconds: 6,
            }],
            referenceAudios: [],
          },
        },
        workflowSettings: {
          model: 'seedance-2-5',
          seedanceAssets: { videos: [{ assetId: 'asset-clip-9', assetType: 'Video', status: 'active', sourceUrl: null, error: null, lastCheckedAt: null }] },
        },
        restoreIssues: [],
      });
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await waitFor(() => expect(promptBox()).toHaveValue('Swap the dancer for the reference'));
      expect((await screen.findAllByText('Video reference 1')).length).toBeGreaterThan(0);

      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(1));

      expect(postedStarts()[0].body.inputs.find((input) => input.slot === 'videoReferences')).toMatchObject({
        url: link,
        assetId: 'asset-clip-9',
        durationSeconds: 6,
      });
      expect(temporaryUploadMock).not.toHaveBeenCalled();
    });

    it.each([
      ['older run’s', undefined, '@video_reference_1'],
      // Whose files were never copied, so the settings are all that say how its prompt names them.
      ['run’s with its handles in its settings, a', ['@dance', '@lost'], '@dance'],
    ])('restores an %s prepared clip by the link it was prepared from, not by its id', async (_whose, referenceVideoHandles, handle) => {
      const link = 'https://signed.example.com/uploads/owner-1/dance.mp4';
      stubRemix({
        generation: { id: 'gen-1', title: 'Dance', prompt: 'Swap the dancer for the reference', category: 'video', model: 'seedance-2-5' },
        result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
        inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [], referenceVideos: [], referenceAudios: [] } },
        workflowSettings: {
          model: 'seedance-2-5',
          referenceVideoUrls: ['asset-clip-9', 'asset-without-link'],
          ...(referenceVideoHandles ? { referenceVideoHandles } : {}),
          seedanceAssets: {
            videos: [
              { assetId: 'asset-clip-9', assetType: 'Video', status: 'active', sourceUrl: link, error: null, lastCheckedAt: null },
              { assetId: 'asset-without-link', assetType: 'Video', status: 'active', sourceUrl: null, error: null, lastCheckedAt: null },
            ],
          },
        },
        restoreIssues: [],
      });
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      expect(await screen.findByText(/Some source media could not be restored automatically/)).toBeInTheDocument();

      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(1));

      const clips = postedStarts()[0].body.inputs.filter((input) => input.slot === 'videoReferences');
      expect(clips).toEqual([expect.objectContaining({ url: link, assetId: 'asset-clip-9', handle })]);
    });

    // The start charges its own price up to the one the creator was shown, and refuses a
    // run it prices above it (`cost_changed`) before any credits are held.
    it('sends the price it shows with the run, as the most the start may charge', async () => {
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      expect(costShown()).toBe('12 credits');

      fireEvent.click(generateButton());

      await waitFor(() => expect(postedStarts()).toHaveLength(1));
      expect(postedStarts()[0].body.expectedCostCredits).toBe(12);
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
    });

    it.each([
      ['answers another request than the run’s', { forAnotherRequest: true }],
      ['is not a whole number of credits', { answers: [12.5] }],
    ])('sends the run without a price when the quote %s', async (_case, answer) => {
      Object.assign(quoteStandIn, answer);
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });

      fireEvent.click(generateButton());

      // The run goes, and the start charges its own price, as it did before a price was sent.
      await waitFor(() => expect(postedStarts()).toHaveLength(1));
      expect(postedStarts()[0].body).not.toHaveProperty('expectedCostCredits');
    });

    it('sends nothing while the price is not ready, and the run with its price once it is', async () => {
      quoteStandIn.answers = ['pending'];
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      expect(costShown()).toBe('Calculating...');

      fireEvent.click(generateButton());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(generateButton()).toBeDisabled();
      expect(postedStarts()).toHaveLength(0);

      quoteStandIn.answers = [12];
      fireEvent.change(promptBox(), { target: { value: `${PROMPT} The water stays calm.` } });
      expect(costShown()).toBe('12 credits');
      fireEvent.click(generateButton());

      await waitFor(() => expect(postedStarts()).toHaveLength(1));
      expect(postedStarts()[0].body.expectedCostCredits).toBe(12);
    });

    it('asks for the price again when the server says it changed, and sends the next run at the new price under a new key', async () => {
      quoteStandIn.answers = [12, 15];
      answerStarts(refusal(409, {
        code: 'cost_changed',
        error: 'The price of this run changed. Check the updated cost and generate again.',
      }));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      expect(quoteStandIn.lastAttempt()).toBe(0);
      expect(costShown()).toBe('12 credits');
      fireEvent.click(generateButton());

      expect(await screen.findByText('The price of this run changed. Check the updated cost and generate again.')).toBeInTheDocument();
      expect(quoteStandIn.lastAttempt()).toBe(1);
      expect(costShown()).toBe('15 credits');
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();

      fireEvent.click(generateButton());

      await waitFor(() => expect(postedStarts()).toHaveLength(2));
      const [refused, next] = postedStarts();
      expect(refused.body.expectedCostCredits).toBe(12);
      expect(next.body.expectedCostCredits).toBe(15);
      expect(next.key).not.toBe(refused.key);
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
    });

    it('keeps Retry quote in reach when the price cannot be read again after it changed', async () => {
      quoteStandIn.answers = [12, 'error', 15];
      answerStarts(refusal(409, {
        code: 'cost_changed',
        error: 'The price of this run changed. Check the updated cost and generate again.',
      }));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      expect(await screen.findByText('The price of this run changed. Check the updated cost and generate again.')).toBeInTheDocument();
      expect(costShown()).toBe('Unavailable');
      expect(generateButton()).toBeDisabled();

      // Generate waits for a price, and asking again is the only way to one.
      fireEvent.click(screen.getByRole('button', { name: 'Retry quote' }));

      expect(costShown()).toBe('15 credits');
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(2));
      expect(postedStarts()[1].body.expectedCostCredits).toBe(15);
    });

    // A run that goes is forgotten as a refusal: a later quote back at the refused price
    // (a rollback) held Generate and said the page was out of date, though the start would
    // take it.
    it('forgets a refusal once that run goes, after the page was found out of date and the price then moved', async () => {
      answerStarts(refusal(409, {
        code: 'cost_changed',
        error: 'The price of this run changed. Check the updated cost and generate again.',
      }));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      expect(await screen.findByRole('alert')).toHaveTextContent('This page is out of date');

      // The price moves (a deploy that fixed this run's quote, say), and the run goes at it.
      quoteStandIn.answers = [12, 15];
      fireEvent.change(promptBox(), { target: { value: `${PROMPT} The water stays calm.` } });
      expect(costShown()).toBe('15 credits');
      expect(screen.queryByText(/This page is out of date/)).toBeNull();
      fireEvent.click(generateButton());
      expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
      expect(postedStarts().map((start) => start.body.expectedCostCredits)).toEqual([12, 15]);

      // The old price back (a rollback): the run went, so the page holds nothing.
      quoteStandIn.answers = [12, 12];
      fireEvent.change(promptBox(), { target: { value: `${PROMPT} The water stays still.` } });
      expect(costShown()).toBe('12 credits');
      expect(screen.queryByText(/This page is out of date/)).toBeNull();
      expect(generateButton()).toBeEnabled();
    });

    it('says the page is out of date and holds Generate for a reload when asking again leaves the run at the refused price', async () => {
      // A page sends from its own build until it hears of a newer one, and a page served
      // stale never does. When that build prices a run apart from the start, asking again
      // gave the same price, and each press was refused the same way until a reload.
      const costChanged = refusal(409, {
        code: 'cost_changed',
        error: 'The price of this run changed. Check the updated cost and generate again.',
      });
      answerStarts(costChanged, costChanged, costChanged);
      document.documentElement.dataset.buildId = 'build-7';
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(loadCreatorDraftMock).toHaveBeenCalled());
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const notice = await screen.findByRole('alert');
      expect(notice).toHaveTextContent('This page is out of date, so it cannot show what this run costs.');
      expect(notice).toHaveTextContent('Your draft is kept.');
      // Asked again once, and the start's refusal stood: the same run at the same price.
      expect(quoteStandIn.lastAttempt()).toBe(1);
      expect(costShown()).toBe('12 credits');
      expect(generateButton()).toBeDisabled();
      fireEvent.click(generateButton());
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(postedStarts()).toHaveLength(1);

      // jsdom does not navigate: it reports the reload it was asked for as not implemented.
      const { virtualConsole } = (globalThis as unknown as {
        jsdom: { virtualConsole: { on: (event: string, listener: (error: Error) => void) => void; off: (event: string, listener: (error: Error) => void) => void } };
      }).jsdom;
      const navigations: string[] = [];
      const onJsdomError = (jsdomError: Error) => {
        if (/navigation/i.test(jsdomError.message)) navigations.push(jsdomError.message);
      };
      virtualConsole.on('jsdomError', onJsdomError);
      try {
        fireEvent.click(screen.getByRole('button', { name: 'Reload page' }));
        await waitFor(() => expect(navigations).toHaveLength(1));
        expect(saveCreatorDraftMock).toHaveBeenCalledWith('video', 'user-1', expect.objectContaining({ prompt: PROMPT }));
        // The build it left, so the page that loads next can tell if the same one came back.
        expect(window.sessionStorage.getItem('magicbooklet:deployment-refresh:reloaded-from-build-id')).toBe('build-7');
      } finally {
        virtualConsole.off('jsdomError', onJsdomError);
        delete document.documentElement.dataset.buildId;
      }
    });

    it('promises a saved draft only where one is kept', async () => {
      modelCatalogState.missingIds = ['kling-3.0-video'];
      const page = render(<CreateVideoClient prefill={{}} />);
      expect(await screen.findByText('This model is no longer available. Your draft is saved; choose another model.')).toBeInTheDocument();
      page.unmount();

      stubRemix({
        generation: { id: 'gen-1', title: 'Harbour', prompt: PROMPT, category: 'video', model: 'kling-3.0-video' },
        result: { mediaType: 'video', url: 'https://example.com/result.mp4' },
        inputs: {},
        workflowSettings: { model: 'kling-3.0-video' },
        restoreIssues: [],
      } as RemixSourceBundle);
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      expect(await screen.findByText('This model is no longer available. Choose another model; your settings stay on this page.')).toBeInTheDocument();
    });

    it('takes the lengths the server measured, so the price is asked again, and says to check it', async () => {
      answerStarts(refusal(409, {
        code: 'REFERENCE_DURATION_CHANGED',
        error: 'Your reference media runs longer than the length this price was based on. Check the updated cost, then generate again.',
        costCredits: 30,
        quotedCostCredits: 12,
        inputs: [{ index: 0, slot: 'videoReferences', durationSeconds: 7.9 }],
      }));
      const view = render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);
      await chooseInputs('References');
      await screen.findByLabelText('Add video');
      await attachClip(view.container, new File(['video-bytes'], 'walk.mp4', { type: 'video/mp4' }));
      expect(screen.getByText('4.2s clip')).toBeInTheDocument();
      fireEvent.change(promptBox(), { target: { value: PROMPT } });

      fireEvent.click(generateButton());

      expect(await screen.findByText(/Check the updated cost, then generate again\./)).toBeInTheDocument();
      expect(screen.getByText('7.9s clip')).toBeInTheDocument();
      await waitFor(() => expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences)
        .toEqual({ count: 1, durationsSeconds: [7.9] }));
      expect(catalogClient.loadPendingWebStart('video', 'user-1')).toBeNull();
      // The measured length is kept with the clip for the next visit.
      expect(setPersistedMediaRecordsMock.mock.calls.filter(([key]) => key === 'create-video:reference-videos:user-1').at(-1)?.[1])
        .toEqual([expect.objectContaining({ durationSeconds: 7.9 })]);
    });

    // The boxes keep the route's shared 10,000, so a paste or a model switch never cuts a
    // word; Kling 3.0's own limits (2,500 for the prompt, 500 for each shot) are what the
    // counters read and what holds Generate.
    it('holds the prompt and each shot to the model’s own limits, keeping every word', async () => {
      render(<CreateVideoClient prefill={{}} />);
      const counter = () => promptBox().nextElementSibling?.firstElementChild;
      // The box keeps the ceiling, the most any model takes; the model's own figure is the counter's.
      expect(promptBox()).toHaveAttribute('maxlength', '20480');

      fireEvent.change(promptBox(), { target: { value: 'x'.repeat(2400) } });
      expect(counter()?.textContent).toBe('2,400 / 2,500');
      expect(counter()).toHaveAttribute('data-state', 'near');
      expect(generateButton()).toBeEnabled();

      fireEvent.change(promptBox(), { target: { value: 'x'.repeat(3000) } });
      expect(promptBox()).toHaveValue('x'.repeat(3000));
      expect(counter()?.textContent).toBe('3,000 / 2,500');
      expect(counter()).toHaveAttribute('data-state', 'over');
      expect(promptBox()).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText('Kling 3.0 Cinematic prompts support up to 2,500 characters.')).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();
      fireEvent.click(generateButton());
      expect(postedStarts()).toHaveLength(0);

      // A multi-shot Kling 3.0 run sends its shots and no prompt of its own: the shots are held.
      chooseMultiShot();
      const shot = await screen.findByPlaceholderText('Describe shot 1...');
      expect(shot).toHaveAttribute('maxlength', '20480');
      expect(screen.queryByText(/prompts support up to/)).not.toBeInTheDocument();
      fireEvent.change(shot, { target: { value: 'y'.repeat(501) } });
      expect(shot).toHaveValue('y'.repeat(501));
      expect(screen.getByText('501 / 500')).toHaveAttribute('data-state', 'over');
      expect(shot).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText('Shot 1: Kling 3.0 Cinematic shot prompts support up to 500 characters.')).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();

      fireEvent.change(shot, { target: { value: 'y'.repeat(500) } });
      expect(shot).not.toHaveAttribute('aria-invalid');
      expect(screen.getByText('500 / 500')).toHaveAttribute('data-state', 'near');
      expect(screen.queryByText(/shot prompts support up to/)).not.toBeInTheDocument();
      expect(postedStarts()).toHaveLength(0);
    });

    it('keeps the prompt when the creator switches to a model with a lower limit, and marks it over there', async () => {
      modelCatalogState.summaries = [
        { id: 'seedance-2-5', kind: 'video', displayName: 'Seedance 2.5', description: 'Test multimodal video model' },
        { id: 'kling-3.0-video', kind: 'video', displayName: 'Kling 3.0 Cinematic', description: 'Test video model' },
        { id: 'wan-2.7', kind: 'video', displayName: 'Wan 2.7', description: 'Test frame-and-reference combining model' },
      ];
      const view = render(<CreateVideoClient prefill={{ model: 'seedance-2-5' }} />);
      const counter = () => promptBox().nextElementSibling?.firstElementChild;
      const prompt = 'x'.repeat(4000);
      fireEvent.change(promptBox(), { target: { value: prompt } });
      // Seedance 2.5 takes 20,480, the most of any model the app runs.
      expect(counter()?.textContent).toBe('4,000 / 20,480');

      chooseModel(view.container, 'Kling 3.0 Cinematic');
      await waitFor(() => expect(counter()?.textContent).toBe('4,000 / 2,500'));
      expect(promptBox()).toHaveValue(prompt);
      expect(counter()).toHaveAttribute('data-state', 'over');
      expect(screen.getByText('Kling 3.0 Cinematic prompts support up to 2,500 characters.')).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();

      chooseModel(view.container, 'Wan 2.7');
      await waitFor(() => expect(counter()?.textContent).toBe('4,000 / 5,000'));
      expect(promptBox()).toHaveValue(prompt);
      expect(counter()).toHaveAttribute('data-state', 'within');
      expect(screen.queryByText(/prompts support up to/)).not.toBeInTheDocument();
      expect(generateButton()).toBeEnabled();
    });

    it('prices a multi-shot run by its shots, and stops adding shots at the model’s length and shot limits', async () => {
      render(<CreateVideoClient prefill={{}} />);
      chooseMultiShot();
      const addShot = await screen.findByRole('button', { name: /Add New Shot/ });
      const setShotLength = (shot: number, seconds: number) => fireEvent.change(screen.getAllByRole('slider')[shot], { target: { value: String(seconds) } });

      fireEvent.click(addShot);
      expect(await screen.findByText('2 of 5 shots · 10s in total, up to 15s')).toBeInTheDocument();
      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ isMultiShot: true, duration: 10 }));

      // Kling 3.0 runs at most 15 seconds.
      fireEvent.click(addShot);
      expect(await screen.findByText('3 of 5 shots · 15s in total, up to 15s')).toBeInTheDocument();
      expect(addShot).toBeDisabled();

      // Shorter shots leave room for more, up to five.
      [0, 1, 2].forEach((shot) => setShotLength(shot, 1));
      expect(addShot).toBeEnabled();
      fireEvent.click(addShot);
      setShotLength(3, 1);
      fireEvent.click(addShot);
      expect(await screen.findByText('5 of 5 shots · 9s in total, up to 15s')).toBeInTheDocument();
      expect(addShot).toBeDisabled();

      for (let shot = 1; shot <= 5; shot += 1) {
        fireEvent.change(screen.getByPlaceholderText(`Describe shot ${shot}...`), { target: { value: `Shot ${shot}: the camera holds on the water as the light fades.` } });
      }
      fireEvent.click(generateButton());
      await waitFor(() => expect(postedStarts()).toHaveLength(1));
      const run = postedStarts()[0].body;
      expect(run.settings).toMatchObject({ isMultiShot: true, duration: 9 });
      expect(run.expectedCostCredits).toBe(12);
      expect((run.shots as Array<{ duration: number }>).map((shot) => shot.duration)).toEqual([1, 1, 1, 1, 5]);
    });

    it.each([
      ['Kling 3.0 Cinematic', 'kling-3.0-video'],
      ['Kling O3', 'kling-o3'],
    ] as const)('lets %s add as many shots as the prompt check accepts, and no more', async (_name, modelId) => {
      render(<CreateVideoClient prefill={{ model: modelId }} />);
      chooseMultiShot();
      const addShot = await screen.findByRole('button', { name: /Add New Shot/ });
      // One-second shots, so the length cap is never what stops the next one.
      let shots = 1;
      fireEvent.change(screen.getAllByRole('slider')[0], { target: { value: '1' } });
      while (!(addShot as HTMLButtonElement).disabled && shots < 20) {
        fireEvent.click(addShot);
        shots += 1;
        fireEvent.change(screen.getAllByRole('slider')[shots - 1], { target: { value: '1' } });
      }

      const blocks = (shotCount: number) => inspectPromptQuality({
        medium: 'video',
        selectedModel: modelId,
        prompt: 'The camera holds on the water as the light fades.',
        context: { isMultiShot: true, shotCount },
      }).warnings.some((warning) => warning.severity === 'blocking');
      expect(blocks(shots)).toBe(false);
      expect(blocks(shots + 1)).toBe(true);
    });

    it('lets a saved image the model cannot take be removed from the standby card', async () => {
      getPersistedImageElementRecordsMock.mockResolvedValue([
        { id: 'saved-1', displayName: 'Hero', file: new File(['image'], 'hero.png', { type: 'image/png' }) },
        { id: 'saved-2', displayName: 'Scarf', file: new File(['image'], 'scarf.png', { type: 'image/png' }) },
      ]);
      render(<CreateVideoClient prefill={{}} />);
      await screen.findByText('Saved references are on standby');

      fireEvent.click(screen.getByRole('button', { name: 'Remove Hero' }));
      await confirmRemoval();

      await waitFor(() => expect(setPersistedImageElementRecordsMock).toHaveBeenLastCalledWith(
        'create-video:elements:user-1',
        [expect.objectContaining({ id: 'saved-2' })],
      ));
      expect(screen.queryByRole('button', { name: 'Remove Hero' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Remove Scarf' })).toBeInTheDocument();
    });

    it('lets a saved track the model cannot take be removed from the standby card', async () => {
      getPersistedMediaRecordsMock.mockImplementation(async (key: string) => (
        key === 'create-video:reference-audios:user-1'
          ? [{ id: 'track-1', displayName: 'Voice line', durationSeconds: 6, file: new File(['audio'], 'voice.mp3', { type: 'audio/mpeg' }) }]
          : []
      ));
      render(<CreateVideoClient prefill={{ model: 'gemini-omni-video' }} />);
      await screen.findByText('Saved references are on standby');

      fireEvent.click(screen.getByRole('button', { name: 'Remove Voice line' }));
      await confirmRemoval();

      await waitFor(() => expect(setPersistedMediaRecordsMock).toHaveBeenLastCalledWith('create-video:reference-audios:user-1', []));
      await waitFor(() => expect(screen.queryByText('Saved references are on standby')).toBeNull());
    });

    // Publishing on the canvas (PR 3b, the artboard Result): the form starts from the
    // creation's own title and its recipe, read once the run is done.
    it('starts the canvas’s publish form from the creation’s own title and recipe', async () => {
      const recipe: GenerationPaywallPrefill = {
        resourceKinds: ['prompt'],
        promptText: PROMPT,
        allowRemix: false,
      };
      fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        // The library entry, read in full; the result player reads a summary of its own.
        if (url.startsWith('/api/generations?') && !url.includes('detail=')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ generations: [{ id: 'gen-run-1', title: 'Harbour at dusk', paywallPrefill: recipe }] }),
          } as Response;
        }
        return defaultResponse(input, init);
      });
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());

      const form = await screen.findByRole('form', { name: 'Post it to the feed' });
      await waitFor(() => expect(within(form).getByRole('textbox', { name: 'Title' })).toHaveValue('Harbour at dusk'));
      // On by default where the creation has a recipe to share (owner, 2026-10-28).
      // A creation's post always carries its recipe, free, with remixes allowed (owner, 2026-11-05).
      expect(within(form).getByRole('heading', { name: 'Free recipe' })).toBeInTheDocument();
      expect(within(form).getByRole('switch', { name: 'Allow remixes' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.queryByRole('button', { name: /Publish & share/ })).toBeNull();
    });

    // The video creator on the app's column (2026-10-26): the run's settings fold into
    // one chip on the bar, read back as the app reads them.
    it('reads the run\'s settings back on the bar\'s chip, and follows a change made in them', async () => {
      render(<CreateVideoClient prefill={{ model: 'seedance-1.5-pro' }} />);
      const chip = await screen.findByRole('button', { name: /^Generation settings: / });
      expect(chip).toHaveAccessibleName(/^Generation settings: (\d{3,4}P · )?\d+:\d+ · \d+s · Sound (on|off)$/);

      chooseAspectRatio('9:16');

      expect(screen.getByRole('button', { name: /^Generation settings: / })).toHaveAccessibleName(/ · 9:16 · \d+s · Sound (on|off)$/);
    });

    it('keeps the prompt the run was sent with under its clip while the next one is written', async () => {
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      await screen.findByRole('link', { name: 'Download video' });

      fireEvent.change(promptBox(), { target: { value: 'A forest at dawn, mist between the trees, a slow crane up.' } });

      const canvas = screen.getByRole('region', { name: 'Result' });
      expect(within(canvas).getByText(PROMPT)).toBeInTheDocument();
      expect(within(canvas).queryByText(/A forest at dawn/)).toBeNull();
    });

    it('plays the finished clip once: beside the column it never leaves the window to be paused', async () => {
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(promptBox(), { target: { value: PROMPT } });
      fireEvent.click(generateButton());
      await screen.findByRole('link', { name: 'Download video' });

      expect(resultVideoPropsMock.mock.calls.at(-1)?.[0]).toMatchObject({ loop: false });
    });

    it('draws a model the catalog has listed but not described yet, which has no ratio', async () => {
      // Until its details load, a model is drawn from its summary, with no ratios to offer.
      const registry = VIDEO_MODELS as unknown as Record<string, Record<string, unknown>>;
      const described = registry['kling-3.0-video'];
      registry['kling-3.0-video'] = { ...described, aspectRatios: [] };
      try {
        render(<CreateVideoClient prefill={{}} />);
        const chip = await screen.findByRole('button', { name: /^Generation settings: / });
        expect(chip.getAttribute('aria-label')).not.toContain('undefined');
        expect(Number(screen.getByTestId('creator-canvas-frame').style.getPropertyValue('--creator-frame-ratio'))).toBe(1);
      } finally {
        registry['kling-3.0-video'] = described;
      }
    });

    it('names the mode control as the model\'s catalog entry does', async () => {
      const published = serverCatalog.buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
      modelCatalogState.extraModels = published.models
        .filter((model) => model.id === 'grok-imagine-video') as unknown as Array<Record<string, unknown>>;
      render(<CreateVideoClient prefill={{ model: 'grok-imagine-video' }} />);

      fireEvent.click(await screen.findByRole('button', { name: /^Generation settings/ }));

      expect(screen.getByRole('radiogroup', { name: 'Grok mode' })).toBeInTheDocument();
    });

    it('says in the column, not only in the settings, that a model always makes sound', async () => {
      render(<CreateVideoClient prefill={{ model: 'minimax-h3' }} />);

      expect(await screen.findByText(/This model always generates audio/)).toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Generation settings' })).toBeNull();
    });

    it('says it of Kling 3 Turbo, whose clips Kie always returns with an audio track', async () => {
      render(<CreateVideoClient prefill={{ model: 'kling-3.0-turbo' }} />);

      expect(await screen.findByText(/This model always generates audio/)).toBeInTheDocument();
    });

    it('offers single shot and multi-shot as a radio group, as the app\'s segmented control', async () => {
      render(<CreateVideoClient prefill={{}} />);
      const single = await screen.findByRole('radio', { name: 'Single shot' });
      expect(single).toHaveAttribute('aria-checked', 'true');
      expect(promptBox()).toBeInTheDocument();

      chooseMultiShot();

      expect(screen.getByRole('radio', { name: 'Multi-shot' })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByPlaceholderText('Describe shot 1...')).toBeInTheDocument();
      expect(screen.queryByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/)).toBeNull();
    });

    describe('the result canvas', () => {
      const originalScrollIntoView = Element.prototype.scrollIntoView;
      let scrollIntoView: ReturnType<typeof vi.fn>;
      let rects: { mockRestore: () => void } | null = null;

      /** Draws the canvas `top` pixels down the window: 1500 under the column, 88 beside it. */
      function placeCanvas(top: number) {
        rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
          const y = this.getAttribute('aria-label') === 'Result' ? top : 0;
          return { top: y, bottom: y, left: 0, right: 0, width: 0, height: 0, x: 0, y, toJSON: () => ({}) } as DOMRect;
        });
      }

      beforeEach(() => {
        scrollIntoView = vi.fn();
        Element.prototype.scrollIntoView = scrollIntoView as unknown as Element['scrollIntoView'];
      });

      afterEach(() => {
        Element.prototype.scrollIntoView = originalScrollIntoView;
        rects?.mockRestore();
        rects = null;
      });

      it('is brought into view under the column once the run it started is under way', async () => {
        placeCanvas(1500);
        render(<CreateVideoClient prefill={{}} />);
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());

        await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
        expect(scrollIntoView.mock.contexts[0]).toHaveAttribute('aria-label', 'Result');
      });

      it('stays put when the start is refused, so the reason in the bar stays in view', async () => {
        placeCanvas(1500);
        answerStarts(refusal(422, { code: 'INVALID_GENERATION_REQUEST', error: 'Shot 1 is too long.' }));
        render(<CreateVideoClient prefill={{}} />);
        fireEvent.change(promptBox(), { target: { value: PROMPT } });
        fireEvent.click(generateButton());

        expect(await screen.findByText('Shot 1 is too long.')).toBeInTheDocument();
        expect(scrollIntoView).not.toHaveBeenCalled();
      });

      it('stays put when an unanswered start is checked again on load, so the page opens at its top', async () => {
        placeCanvas(1500);
        catalogClient.savePendingWebStart({
          version: 1,
          tool: 'video',
          idempotencyKey: 'video:kept-key',
          body: { kind: 'video', modelId: 'kling-3.0-video', catalogRevision: 'test-catalog-rev', prompt: PROMPT, shots: [], settings: { duration: 5 }, inputs: [] },
          catalogRevision: 'test-catalog-rev',
          createdAt: new Date().toISOString(),
          userId: 'user-1',
        });
        render(<CreateVideoClient prefill={{}} />);

        expect(await screen.findByRole('link', { name: 'Download video' })).toBeInTheDocument();
        expect(scrollIntoView).not.toHaveBeenCalled();
        // Nor does its end take the focus: the creator did not start it from this page.
        expect(screen.getByRole('heading', { name: 'Done' })).not.toHaveFocus();
      });
    });

    it('marks the Studio link with a gallery icon, not a download one', async () => {
      render(<CreateVideoClient prefill={{}} />);

      for (const link of [screen.getByRole('link', { name: /^Studio/ })]) {
        const icon = link.querySelector('svg')?.getAttribute('class') ?? '';
        expect(icon).toContain('lucide-images');
        expect(icon).not.toContain('lucide-download');
      }
    });
  });

  // PR 2 of the creator redesign (owner, 2026-10-28): every model and every option priced, and the
  // balance read under the bar; a short balance is sold credits on the page (owner, 2026-11-02),
  // never offered a picture instead. Prices come from the price lists' stand-in.
  describe('prices and affordability', () => {
    // Placed as the catalog places them: two recommended, one more, and an older version.
    const MINI = { id: 'seedance-2-mini', kind: 'video', displayName: 'Seedance 2 Mini', description: 'Quick clips at a low price', badge: 'Start here', recommended: true, sortOrder: 0 };
    const summaries = [
      MINI,
      { id: 'seedance-2-5', kind: 'video', displayName: 'Seedance 2.5', description: 'Up to 30 s and 4K', badge: 'Live action', recommended: true, sortOrder: 3, about: 'ByteDance video with 30-second output' },
      { id: 'seedance-1.5-pro', kind: 'video', displayName: 'Seedance 1.5 Pro', description: 'Resolution, duration and audio controls', badge: null, recommended: false, sortOrder: 10_100 },
      { id: 'kling-3.0-video', kind: 'video', displayName: 'Kling 3.0 Cinematic', description: 'Newer version: Kling 4.0', badge: null, recommended: false, sortOrder: 20_100 },
    ];
    // Production's prices for these runs (release mini-default-video-20261028).
    const MINI_PER_LENGTH: Record<number, number> = { 4: 16, 5: 19, 6: 23, 7: 27, 8: 31, 9: 35, 10: 38, 11: 42, 12: 46, 13: 50, 14: 54, 15: 57 };
    function videoPrice(request: GenerationModelQuoteInput): number {
      const duration = Number(request.settings?.duration);
      if (request.modelId === 'seedance-2-mini') return request.settings?.resolution === '720p' ? 41 : MINI_PER_LENGTH[duration];
      if (request.modelId === 'seedance-1.5-pro') return 7;
      if (request.modelId === 'seedance-2-5') return 28 * duration;
      return 14 * duration;
    }

    beforeEach(() => {
      modelCatalogState.summaries = summaries;
      modelCatalogState.extraModels = [{ ...MINI, controls: [], capabilities: {}, inputs: {} }];
      modelCatalogState.videoDefault = 'seedance-2-mini';
      quoteStandIn.priceFor = videoPrice;
      priceListStandIn.price = pricedBy(videoPrice);
    });

    function openModelList() {
      fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!);
    }

    function rowNames(group: HTMLElement) {
      return within(group).getAllByRole('option').map((option) => option.querySelector('span span')?.textContent?.trim());
    }

    it('prices each model at this run\'s settings, in the catalog\'s places whatever the balance', async () => {
      authState.credits = 22;
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(costShown()).toBe('19 credits'));

      openModelList();

      const recommended = screen.getByRole('group', { name: 'Recommended' });
      expect(rowNames(recommended)).toEqual(['Seedance 2 Mini Start here', 'Seedance 2.5 Live action']);
      expect(within(recommended).getByRole('option', { name: /Seedance 2 Mini/ })).toHaveTextContent('19 credits480P · 5s');
      expect(within(recommended).getByRole('option', { name: /Seedance 2\.5/ })).toHaveTextContent('140 credits480P · 5s');
      const more = screen.getByRole('group', { name: 'More models, newest first' });
      expect(rowNames(more)).toEqual(['Seedance 1.5 Pro']);
      expect(within(more).getByRole('option', { name: /Seedance 1\.5 Pro/ })).toHaveTextContent('7 credits480P · 4s');
      fireEvent.click(screen.getByRole('button', { name: 'Older versions (1)' }));
      expect(within(screen.getByRole('listbox', { name: 'Older versions' })).getByRole('option', { name: /Kling 3\.0 Cinematic/ })).toHaveTextContent('70 credits');
      // Each run is this one moved to its model: Seedance 1.5 Pro makes 4, 8 or 12 seconds.
      expect(priceListStandIn.askedRuns().find((run) => run.modelId === 'seedance-1.5-pro')?.settings)
        .toMatchObject({ duration: 4, resolution: '480p', aspectRatio: '16:9' });
    });

    it('finds a model by the word beside its name, and an older version with no fold to open', async () => {
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(costShown()).toBe('19 credits'));
      openModelList();
      const list = screen.getByRole('listbox', { name: 'Video models' });
      const search = screen.getByRole('searchbox', { name: 'Search video models' });

      fireEvent.change(search, { target: { value: 'live action' } });
      expect(rowNames(list)).toEqual(['Seedance 2.5 Live action']);
      // By what the server says each model is, which its short line leaves out.
      fireEvent.change(search, { target: { value: 'bytedance video' } });
      expect(rowNames(list)).toEqual(['Seedance 2.5 Live action']);

      fireEvent.change(search, { target: { value: 'kling 3' } });
      expect(rowNames(list)).toEqual(['Kling 3.0 Cinematic']);
      expect(screen.queryByRole('button', { name: /^Older versions/ })).toBeNull();
    });

    it('opens a picked model on this run\'s settings where it offers them', async () => {
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(costShown()).toBe('19 credits'));
      chooseAspectRatio('9:16');

      chooseModel(document.body, 'Seedance 1.5 Pro');

      // It opened on its first ratio (1:1) and its first length before.
      await waitFor(() => expect(screen.getByRole('button', { name: /^Generation settings: / }))
        .toHaveAccessibleName('Generation settings: 480P · 9:16 · 4s · Sound off'));
    });

    it('prices every option of the settings, past the balance too, and says what the run leaves', async () => {
      authState.credits = 22;
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(costShown()).toBe('19 credits'));

      fireEvent.click(screen.getByRole('button', { name: /^Generation settings/ }));

      const settings = screen.getByRole('dialog', { name: 'Generation settings' });
      expect(within(settings).getByRole('radio', { name: '4s, 16 credits' })).toBeInTheDocument();
      expect(within(settings).getByRole('radio', { name: '5s, 19 credits' })).toBeChecked();
      expect(within(settings).getByRole('radio', { name: '6s, 23 credits, 1 more than your balance' })).toHaveTextContent(/^6s23$/);
      expect(within(settings).getByRole('radio', { name: '720p, 41 credits, 19 more than your balance' })).toBeInTheDocument();
      expect(within(settings).getByRole('radiogroup', { name: 'Aspect ratio' }).parentElement).toHaveTextContent('Same price for each');
      expect(within(settings).getByRole('switch', { name: /Generated sound/ })).toHaveTextContent('No extra cost on Seedance 2 Mini');
      expect(settings).not.toHaveTextContent('“+');
      expect(settings).toHaveTextContent('This run 19 credits · leaves 3');

      // Past the balance, an option is still chosen, and Top up stands in Generate's place.
      fireEvent.click(within(settings).getByRole('radio', { name: /^6s/ }));
      await waitFor(() => expect(screen.getByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument());
      expect(settings).toHaveTextContent('This run 23 credits · 1 more than your balance');
    });

    it('reads a visitor\'s option prices against the free credits, aloud too', async () => {
      authState.signedIn = false;
      render(<CreateVideoClient prefill={{}} visitorWelcomeCredits={22} />);
      fireEvent.click(await screen.findByRole('button', { name: /^Generation settings: / }));

      const settings = screen.getByRole('dialog', { name: 'Generation settings' });
      expect(await within(settings).findByRole('radio', { name: '6s, 23 credits, 1 more than the free credits' })).toHaveTextContent(/^6s23$/);
      expect(settings).not.toHaveTextContent('“+');
    });

    it('reads the balance under the bar, and what the run leaves of it', async () => {
      authState.credits = 22;
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(costShown()).toBe('19 credits'));

      const note = document.querySelector('[data-creator-bar-note]');
      expect(note).toHaveTextContent('Balance 22');
      expect(note).toHaveTextContent('Leaves 3');
    });

    // Owner, 2026-11-02: a balance short of every video is a short balance like any other, sold
    // credits on the page. The image first (2026-10-28) sent the sale away.
    it('offers a top-up, never an image, when the balance is short of every video, and sells the packs on the page', async () => {
      authState.credits = 3;
      priceListStandIn.price = pricedBy((request) => (
        request.kind === 'image' ? (request.modelId === 'z-image' ? 1 : 8) : videoPrice(request)
      ));
      render(<CreateVideoClient prefill={{}} />);
      fireEvent.change(await screen.findByLabelText('Prompt'), { target: { value: 'A paper boat on a sunlit pond' } });

      const topUp = await screen.findByRole('button', { name: /Top Up Credits/ });
      expect(queryGenerateButton()).toBeNull();
      expect(screen.queryByRole('link', { name: /Make an image instead/ })).toBeNull();
      expect(screen.queryByText(/enough for images/)).toBeNull();
      expect(document.querySelector('[data-creator-bar-status]')).toHaveTextContent('This run costs 19 credits but you only have 3.');
      expect(document.querySelector('[data-creator-bar-note]')).toHaveTextContent('Balance 3');
      // Nothing is priced to find a cheaper run: no image, and no other video model.
      await act(async () => {});
      expect(priceListStandIn.askedRuns().filter((run) => run.kind === 'image')).toEqual([]);
      expect(priceListStandIn.askedRuns().filter((run) => run.kind === 'video' && run.modelId !== 'seedance-2-mini')).toEqual([]);

      fireEvent.click(topUp);
      // The packs load the first time they are asked for.
      const sheet = await screen.findByRole('dialog', { name: 'Top up credits' });
      expect(sheet).toHaveTextContent('This run costs 19 credits and you have 3.');
      expect(within(sheet).getByRole('button', { name: 'Buy 500 credits for ₹415, covers this run' })).toBeInTheDocument();
    });

    // A settings press asks for the run's price again (a debounce and a round trip): the bar
    // holds Top up meanwhile, rather than swapping its action and layout and back.
    it('keeps Top up in place while a changed setting is being priced', async () => {
      authState.credits = 3;
      priceListStandIn.price = pricedBy((request) => videoPrice(request));
      render(<CreateVideoClient prefill={{}} />);
      expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Generation settings: / }));
      const ratios = within(screen.getByRole('radiogroup', { name: /^Aspect ratio/ })).getAllByRole('radio');
      const other = ratios.find((radio) => radio.getAttribute('aria-checked') === 'false')!;
      const otherRatio = other.textContent;
      quoteStandIn.priceFor = (request) => (request.settings?.aspectRatio === otherRatio ? 'pending' : videoPrice(request));
      fireEvent.click(other);

      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings?.aspectRatio).toBe(otherRatio));
      expect(screen.getByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
      expect(queryGenerateButton()).toBeNull();
    });

    // A slider shows only its own length's price, the total alone.
    it('prices a slider by its own length alone', async () => {
      authState.credits = 25;
      render(<CreateVideoClient prefill={{}} />);
      await waitFor(() => expect(costShown()).toBe('19 credits'));
      openModelList();
      fireEvent.click(screen.getByRole('option', { name: /Seedance 2\.5/ }));
      // Past the 25, Top up stands in Generate's place: the run is read off its quote request.
      await waitFor(() => expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-5'));

      fireEvent.click(screen.getByRole('button', { name: /^Generation settings: / }));
      const settings = screen.getByRole('dialog', { name: 'Generation settings' });
      // Seedance 2.5 makes 4 to 30 s: a slider, at 5 s for 140. Its 4 s (112) is priced but not shown.
      await waitFor(() => expect(settings).toHaveTextContent('5s · 140 credits'));
      expect(settings).not.toHaveTextContent('112');
      expect(settings).not.toHaveTextContent('+115');
    });

    it('keeps Generate\'s place for a top-up while some video still fits the balance', async () => {
      authState.credits = 10;
      priceListStandIn.price = pricedBy((request) => (request.kind === 'image' ? 1 : videoPrice(request)));
      render(<CreateVideoClient prefill={{}} />);

      expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Make an image instead/ })).toBeNull();
    });

    // Owner, 2026-11-01: a remix stays on its original's model and settings whatever the
    // balance, since another model would not make what the creator came to remake. A balance
    // short of it is told so, with Top up in Generate's place.
    describe('a remix', () => {
      function remixOf(settings: Record<string, unknown>): RemixSourceBundle {
        return {
          generation: { id: 'gen-1', title: 'intense', prompt: 'Two figures face off in a dim hall.', category: 'video', model: 'seedance-2-5' },
          result: { mediaType: 'video', url: 'https://example.com/intense.mp4' },
          inputs: { video: { referenceMode: 'frames', startFrame: null, endFrame: null, elements: [], referenceVideos: [], referenceAudios: [] } },
          workflowSettings: { model: 'seedance-2-5', aspectRatio: '9:16', resolution: '480p', sound: false, ...settings },
          restoreIssues: [],
        } as unknown as RemixSourceBundle;
      }
      const remixPromptBox = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);

      it('stays on the original\'s model and settings when the balance is short of it, and offers a top-up', async () => {
        authState.credits = 22;
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
        const status = document.querySelector('[data-creator-bar-status]');
        expect(status).toHaveTextContent('Not enough credits');
        expect(status).toHaveTextContent('This run costs 140 credits but you only have 22.');
        expect(quoteStandIn.lastRequest()).toMatchObject({ modelId: 'seedance-2-5', settings: expect.objectContaining({ duration: 5 }) });
        expect(screen.getByRole('button', { name: /^Generation settings: / })).toHaveAccessibleName('Generation settings: 480P · 9:16 · 5s · Sound off');
        expect(queryGenerateButton()).toBeNull();
        expect(screen.queryByText(/Fitted to your/)).toBeNull();
        expect(screen.queryByRole('button', { name: /^Switch back to/ })).toBeNull();
        // Nothing is weighed against it: no other video model is priced, and no image model either,
        // since a short balance is offered credits alone, here and under Posted (owner, 2026-11-02).
        expect(priceListStandIn.askedRuns()).toEqual([]);

        // A remix keeps no draft: the pricing page the packs offer is told the remix, and offers it back.
        fireEvent.click(screen.getByRole('button', { name: /Top Up Credits/ }));
        const sheet = await screen.findByRole('dialog', { name: 'Top up credits' });
        expect(within(sheet).getByRole('link', { name: 'See every pack' }))
          .toHaveAttribute('href', `/pricing?returnTo=${encodeURIComponent('/create-video?remix=gen-1&remixPost=post-1')}`);
      });

      // A settings press prices the run again (a debounce and a round trip): Top up keeps its place meanwhile.
      it('keeps Top up in place while a changed setting is being priced', async () => {
        authState.credits = 22;
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /^Generation settings: / }));
        const settings = screen.getByRole('dialog', { name: 'Generation settings' });
        expect(await within(settings).findAllByRole('radio', { name: /more than your balance$/ })).not.toHaveLength(0);
        const ratios = within(screen.getByRole('radiogroup', { name: /^Aspect ratio/ })).getAllByRole('radio');
        const other = ratios.find((radio) => radio.getAttribute('aria-checked') === 'false')!;
        const otherRatio = other.textContent;
        quoteStandIn.priceFor = (request) => (request.settings?.aspectRatio === otherRatio ? 'pending' : videoPrice(request));
        fireEvent.click(other);

        await waitFor(() => expect(quoteStandIn.lastRequest()?.settings?.aspectRatio).toBe(otherRatio));
        expect(screen.getByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
        expect(document.querySelector('[data-creator-bar-status]')).toHaveTextContent('This run costs 140 credits but you only have 22.');
        expect(queryGenerateButton()).toBeNull();
      });

      // Seedance 2.5 at 10 s is 280: past the 22, as every model's 10 s is but Seedance 1.5 Pro's 8 s.
      it('keeps the original\'s length too', async () => {
        authState.credits = 22;
        stubRemix(remixOf({ duration: 10 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
        // Every price the page could ask for answers at once here: a page that weighed other runs has done so.
        await act(async () => {});
        expect(document.querySelector('[data-creator-bar-status]')).toHaveTextContent('This run costs 280 credits but you only have 22.');
        expect(quoteStandIn.lastRequest()).toMatchObject({ modelId: 'seedance-2-5', settings: expect.objectContaining({ duration: 10 }) });
        expect(priceListStandIn.askedRuns().filter((run) => run.kind === 'video')).toEqual([]);
      });

      it('offers a top-up, never an image, when the balance is short of every video', async () => {
        authState.credits = 3;
        priceListStandIn.price = pricedBy((request) => (request.kind === 'image' ? 1 : videoPrice(request)));
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
        await act(async () => {});
        expect(screen.queryByRole('link', { name: /Make an image instead/ })).toBeNull();
        expect(screen.queryByText(/enough for images/)).toBeNull();
        expect(document.querySelector('[data-creator-bar-note]')).toHaveTextContent('Balance 3');
        expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-5');

        // The creator opens the list: every model is priced, and the page learns that the balance
        // is short of every video. On a remix that still offers the top-up alone.
        openModelList();
        await waitFor(() => expect(screen.getAllByTestId('model-row-price').map((price) => price.textContent))
          .toEqual(['19 credits', '140 credits', '7 credits']));
        await act(async () => {});
        expect(screen.getByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Make an image instead/ })).toBeNull();
        expect(screen.queryByText(/enough for images/)).toBeNull();
      });

      // Owner, 2026-11-02: a remix's own clip can be one of its references, as the image and motion
      // creators offer their originals; it is kept by its link and measured for the quote.
      it('adds the original clip as a reference where the model takes clips', async () => {
        authState.credits = 500;
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        fireEvent.click(await screen.findByRole('button', { name: 'Use as reference' }));

        const clips = await screen.findByRole('list', { name: 'Reference videos' });
        expect(within(clips).getByDisplayValue('Original result · intense')).toBeInTheDocument();
        expect(within(clips).getByText('4.2s clip')).toBeInTheDocument();
        expect(readDurationMock).toHaveBeenCalledWith('https://example.com/intense.mp4');
        expect(screen.getByRole('button', { name: 'Using original result' })).toBeDisabled();
        await waitFor(() => expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [4.2] }));
      });

      // A post that has measured its clip hands the length over with it: nothing is read.
      it("takes the original clip's length from its post, without reading the clip", async () => {
        authState.credits = 500;
        const remix = remixOf({ duration: 5 });
        stubRemix({ ...remix, result: { mediaType: 'video', url: 'https://example.com/intense.mp4', durationSeconds: 5.5 } });
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        fireEvent.click(await screen.findByRole('button', { name: 'Use as reference' }));

        const clips = await screen.findByRole('list', { name: 'Reference videos' });
        expect(within(clips).getByText('5.5s clip')).toBeInTheDocument();
        expect(readDurationMock).not.toHaveBeenCalledWith('https://example.com/intense.mp4');
        await waitFor(() => expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [5.5] }));
      });

      // The clip's length is read before it is added: a second press made meanwhile adds nothing more.
      it('adds the original clip once when its button is pressed twice while the clip is read', async () => {
        authState.credits = 500;
        const pendingLengths: Array<(seconds: number) => void> = [];
        readDurationMock.mockImplementation(() => new Promise<number>((resolve) => { pendingLengths.push(resolve); }));
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        const use = await screen.findByRole('button', { name: 'Use as reference' });
        fireEvent.click(use);
        fireEvent.click(use);
        await waitFor(() => expect(pendingLengths).toHaveLength(2));
        await act(async () => { pendingLengths.forEach((release) => release(4.2)); });

        const clips = await screen.findByRole('list', { name: 'Reference videos' });
        expect(within(clips).getAllByDisplayValue('Original result · intense')).toHaveLength(1);
      });

      it('offers no original clip on a model that takes no clips', async () => {
        authState.credits = 500;
        stubRemix({ ...remixOf({ duration: 5 }), workflowSettings: { model: 'kling-3.0-video', aspectRatio: '9:16', duration: 5 } } as RemixSourceBundle);
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        await act(async () => {});
        expect(screen.queryByRole('button', { name: 'Use as reference' })).toBeNull();
      });

      // Another model is the creator's own choice: the list is priced as for any run once it is opened.
      it('moves to a model the creator picks from the list', async () => {
        authState.credits = 22;
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        expect(await screen.findByRole('button', { name: /Top Up Credits/ })).toBeInTheDocument();

        openModelList();
        fireEvent.click(screen.getByRole('option', { name: /Seedance 2 Mini/ }));

        await waitFor(() => expect(costShown()).toBe('19 credits'));
        expect(screen.getByRole('button', { name: /^Generation settings: / })).toHaveAccessibleName('Generation settings: 480P · 9:16 · 5s · Sound off');
      });

      // Supabase renews the session token about hourly, and a session back from a lapse comes with a new
      // one. Neither is another reader: the remix is not read again over the creator's prompt and model.
      it('keeps the creator’s prompt and model through a renewed token and a lapse’s return', async () => {
        authState.credits = 22;
        stubRemix(remixOf({ duration: 5 }));
        const page = () => <CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />;
        const view = render(page());
        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        fireEvent.change(remixPromptBox(), { target: { value: 'A duel on a rooftop at night' } });
        openModelList();
        fireEvent.click(screen.getByRole('option', { name: /Seedance 2 Mini/ }));
        await waitFor(() => expect(costShown()).toBe('19 credits'));

        authState.token = 'renewed-token';
        view.rerender(page());
        await act(async () => {});
        authState.signedIn = false;
        view.rerender(page());
        await act(async () => {});
        authState.signedIn = true;
        authState.token = 'token-after-lapse';
        view.rerender(page());
        await act(async () => {});

        expect(remixPromptBox()).toHaveValue('A duel on a rooftop at night');
        expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini');
        expect(remixReads()).toHaveLength(1);
      });

      // A token renewed while the remix is still on its way is not another reader either.
      it('is read once though the session token is renewed while it loads, keeping words typed meanwhile', async () => {
        let release: () => void = () => undefined;
        stubRemix(remixOf({ duration: 5 }), { hold: new Promise<void>((resolve) => { release = resolve; }) });
        const page = () => <CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />;
        const view = render(page());
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        fireEvent.change(remixPromptBox(), { target: { value: 'A duel on a rooftop at night' } });
        authState.token = 'renewed-token';
        view.rerender(page());
        await act(async () => {});
        await act(async () => release());

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(remixPromptBox()).toHaveValue('A duel on a rooftop at night');
        expect(remixReads()).toHaveLength(1);
      });

      // Development's Strict Mode mounts the form twice over its one read.
      it('fills the form from its one read in development’s Strict Mode', async () => {
        stubRemix(remixOf({ duration: 5 }));
        render(<StrictMode><CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} /></StrictMode>);

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(remixPromptBox()).toHaveValue('Two figures face off in a dim hall.');
        expect(remixReads()).toHaveLength(1);
      });

      // Back can draw the page again from Next's cache with the session it was first drawn with, expired
      // since; the one read would be refused. The browser's own session, renewed as it nears its end, is
      // the account's too.
      it('reads it with the browser’s own session when the page’s has expired', async () => {
        authState.token = 'expired-token';
        authClient.session = { access_token: 'fresh-token', user: { id: 'user-1' } };
        stubRemix(remixOf({ duration: 5 }), { refusedToken: 'expired-token' });
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(remixPromptBox()).toHaveValue('Two figures face off in a dim hall.');
        expect(remixReads().map(([, init]) => new Headers(init?.headers).get('Authorization'))).toEqual(['Bearer fresh-token']);
      });

      // A read that fails is final for its form (#664) until the creator asks again: Try again on the
      // failure notice reads under the form's account.
      it('offers Try again after a read that failed, which reads the remix again and fills the form', async () => {
        authState.credits = 500;
        stubRemix(remixOf({ duration: 5 }), { failures: [{ status: 500, body: { error: 'Internal error' } }] });
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(remixPromptBox()).toHaveValue('Two figures face off in a dim hall.');
        await waitFor(() => expect(costShown()).toBe('140 credits'));
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
        expect(remixReads().map(([, init]) => new Headers(init?.headers).get('Authorization'))).toEqual(['Bearer test-token', 'Bearer test-token']);
      });

      // The first answer put the original's model and frames over a model picked and a frame added while
      // it loaded. A model picked by hand stays, on the original's settings where it offers them (as a
      // pick after the restore would), and so does the frame.
      it('keeps a model picked and a start image added while it loads, on the original’s settings', async () => {
        authState.credits = 22;
        let release: () => void = () => undefined;
        stubRemix(remixOf({ duration: 5 }), { hold: new Promise<void>((resolve) => { release = resolve; }) });
        const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        openModelList();
        fireEvent.click(screen.getByRole('option', { name: /Seedance 2 Mini/ }));
        const startField = await waitFor(() => {
          const found = view.container.querySelector<HTMLInputElement>('#video-start-frame-input');
          expect(found).not.toBeNull();
          return found!;
        });
        fireEvent.change(startField, { target: { files: [new File(['frame'], 'start.jpg', { type: 'image/jpeg' })] } });
        await screen.findByAltText('Start image');
        await act(async () => release());

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(screen.getByAltText('Start image').getAttribute('src')).toMatch(/^blob:start\.jpg:/);
        await waitFor(() => expect(costShown()).toBe('19 credits'));
        expect(quoteStandIn.lastRequest()?.modelId).toBe('seedance-2-mini');
        expect(screen.getByRole('button', { name: /^Generation settings: / })).toHaveAccessibleName('Generation settings: 480P · 9:16 · 5s · Sound off');
        expect(remixPromptBox()).toHaveValue('Two figures face off in a dim hall.');
      });

      // 2026-11-06 review: a multi-shot original on a form the creator set to one shot while it loaded
      // left the prompt empty: its shots went to the shot cards the form no longer shows, and its words
      // nowhere. The words follow the form's shot mode, as a pick after the answer would.
      it('fills the prompt with the original’s words where the creator set one shot while a multi-shot original loads', async () => {
        const shots = [
          { id: 'shot-1', prompt: 'Two figures face off in a dim hall.', duration: 5 },
          { id: 'shot-2', prompt: 'They circle once, then strike.', duration: 5 },
        ];
        const original = remixOf({ model: 'kling-3.0-video', isMultiShot: true, multiPrompts: shots });
        let release: () => void = () => undefined;
        stubRemix(
          // A multi-shot run is saved under the prompt of its first shot.
          { ...original, generation: { ...original.generation, model: 'kling-3.0-video', prompt: shots[0].prompt } },
          { hold: new Promise<void>((resolve) => { release = resolve; }) },
        );
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await waitFor(() => expect(remixReads()).toHaveLength(1));

        fireEvent.click(screen.getByRole('radio', { name: 'Multi-shot' }));
        fireEvent.click(screen.getByRole('radio', { name: 'Single shot' }));
        await act(async () => release());

        expect(await screen.findByText('Settings pre-filled from "intense".')).toBeInTheDocument();
        expect(screen.getByRole('radio', { name: 'Single shot' })).toHaveAttribute('aria-checked', 'true');
        expect(remixPromptBox()).toHaveValue(shots[0].prompt);
      });

      it('opens on its original while the balance covers it', async () => {
        stubRemix(remixOf({ duration: 5 }));
        render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

        expect(await screen.findByText(/Settings pre-filled from "intense"/)).toBeInTheDocument();
        await waitFor(() => expect(costShown()).toBe('140 credits'));
        expect(screen.queryByRole('button', { name: /Top Up Credits/ })).toBeNull();
      });
    });
  });
  /**
   * A remix not given the creator's inputs (owner, 2026-11-03): an empty box for each, in its place
   * (a frame's slot, its kind's references, Kling 3.0's video elements, the named subjects), named as
   * the prompt names it. The remixer fills it with their own and the prompt works unchanged; until
   * then a mention of it says so, and Generate refuses it. A box is never priced, sent or saved.
   */
  describe('a remix not given the creator’s inputs', () => {
    const KEPT_BACK = 'Settings pre-filled from "Kept back".';
    // The boxes' own notice, apart from the remix's (2026-11-03), so it can be put away.
    const keptBoxes = (count: number) => (count === 1
      ? 'The creator kept 1 input to themselves. Add your own in the empty box.'
      : `The creator kept ${count} inputs to themselves. Add your own in the empty boxes.`);
    const promptField = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);
    const clip = (name: string) => new File([name], `${name}.mp4`, { type: 'video/mp4' });
    const photo = (name: string) => new File([name], `${name}.png`, { type: 'image/png' });

    function slotRemix(model: string, prompt: string, inputSlots: RemixSourceBundle['inputSlots'], settings: Record<string, unknown> = {}): RemixSourceBundle {
      return {
        generation: { id: 'gen-1', title: 'Kept back', prompt, category: 'video', model },
        result: { mediaType: 'video', url: null },
        // Anyone the creator gave nothing is given no inputs at all, only the boxes for them.
        inputs: {},
        inputSlots,
        workflowSettings: { model, ...settings },
        restoreIssues: [],
      };
    }

    function fillBox(container: HTMLElement, slotId: string, files: File[]) {
      const field = container.querySelector<HTMLInputElement>(`input[data-remix-slot="${slotId}"]`);
      expect(field).not.toBeNull();
      fireEvent.change(field!, { target: { files } });
    }

    /** Each line asking for the remixer's own in a box, as one sentence: under the prompt, then beside Generate. */
    function slotMessageLines() {
      return screen.queryAllByText(/^Add your own for/).map((line) => line.textContent);
    }

    const quotedSlots = () => quoteStandIn.lastRequest()?.inputMetadata?.slots ?? {};

    it('opens a frames run on Frames, a box in each frame it was not given', async () => {
      stubRemix(slotRemix('seedance-2-5', 'A paper boat drifts across a sunlit pond.', [
        { id: 'slot-1', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' },
        { id: 'slot-2', kind: 'image', role: 'end_frame', handle: null, name: 'End frame' },
      ], { referenceMode: 'frames' }));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      expect(await screen.findByText(keptBoxes(2))).toBeInTheDocument();
      expect(screen.getByText(KEPT_BACK)).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Frames' })).toBeChecked();
      const startBox = view.container.querySelector('label[for="video-start-frame-input"]');
      const endBox = view.container.querySelector('label[for="video-end-frame-input"]');
      expect(startBox).toHaveTextContent('Start frameAdd your image');
      expect(endBox).toHaveTextContent('End frameAdd your image');
      await waitFor(() => expect(quotedSlots()).toEqual({}));

      // The frame's own field fills its box, which goes; the other waits.
      fireEvent.change(view.container.querySelector<HTMLInputElement>('#video-start-frame-input')!, { target: { files: [photo('mine')] } });

      expect(await screen.findByAltText('Start image')).toBeInTheDocument();
      expect(view.container.querySelector('label[for="video-end-frame-input"]')).toHaveTextContent('End frameAdd your image');
      expect(screen.getByText(keptBoxes(1))).toBeInTheDocument();
      await waitFor(() => expect(quotedSlots()).toEqual({ startFrame: { count: 1 } }));

      // Taken off again, the frame's slot is the page's own empty one: the box went with its fill.
      fireEvent.click(screen.getByRole('button', { name: 'Remove Start image' }));
      await waitFor(() => expect(screen.queryByAltText('Start image')).toBeNull());
      expect(view.container.querySelector('label[for="video-start-frame-input"]')).toHaveTextContent('Add');
      expect(view.container.querySelector('label[for="video-start-frame-input"]')).not.toHaveTextContent('Start frame');
    });

    it('opens a references run on References, each box among its kind’s, and the start image’s where the model keeps it', async () => {
      // Wan 2.7 keeps its start image beside its references.
      stubRemix(slotRemix('wan-2.7', '@product spins on a turntable.', [
        { id: 'slot-1', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' },
        { id: 'slot-2', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
        { id: 'slot-3', kind: 'video', role: 'reference_video', handle: null, name: 'Reference video 1' },
        { id: 'slot-4', kind: 'audio', role: 'reference_audio', handle: null, name: 'Reference audio 1' },
      ], { referenceMode: 'elements' }));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      expect(await screen.findByText(keptBoxes(4))).toBeInTheDocument();
      expect(screen.getByText(KEPT_BACK)).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'References' })).toBeChecked();
      expect(within(screen.getByRole('list', { name: 'Reference images' })).getByRole('button', { name: 'Add your image for @product' })).toBeInTheDocument();
      expect(within(screen.getByRole('list', { name: 'Reference videos' })).getByRole('button', { name: 'Add your video for Reference video 1' })).toBeInTheDocument();
      expect(within(screen.getByRole('list', { name: 'Reference audio' })).getByRole('button', { name: 'Add your audio for Reference audio 1' })).toBeInTheDocument();
      expect(view.container.querySelector('label[for="video-start-frame-input"]')).toHaveTextContent('Start frameAdd your image');

      // The prompt's mention of an empty box asks for the remixer's own, in place of an unknown mention,
      // and holds the run, said beside Generate in the same words.
      const message = 'Add your own for @product in its box, or take @product out of the prompt.';
      expect(slotMessageLines()).toEqual([message, message]);
      expect(view.container.querySelector('p.text-red-400')?.textContent).toBe(message);
      expect(screen.queryByText(/Unknown element mention/)).toBeNull();
      expect(generateButton()).toBeDisabled();
      // Nothing of a box is priced.
      await waitFor(() => expect(quotedSlots()).toEqual({}));

      fillBox(view.container, 'slot-2', [photo('mine')]);
      expect(await screen.findByRole('button', { name: 'Insert @product' })).toBeInTheDocument();
      // Named for the handle its box goes by, as the app names it (`remixSlotFillNaming`).
      expect(screen.getByDisplayValue('product')).toBeInTheDocument();
      expect(slotMessageLines()).toEqual([]);
      fillBox(view.container, 'slot-3', [clip('mine')]);
      expect(await screen.findByText('4.2s clip')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Add your (image|video) for / })).toBeNull();
      expect(screen.getByText(keptBoxes(2))).toBeInTheDocument();
      await waitFor(() => expect(quotedSlots()).toEqual({ imageReferences: { count: 1 }, videoReferences: { count: 1, durationsSeconds: [4.2] } }));

      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());
      const sent = postedRun().inputs as Array<Record<string, unknown>>;
      expect(sent.map((input) => [input.slot, input.label, input.handle ?? null])).toEqual([
        ['imageReferences', 'product', '@product'],
        ['videoReferences', 'Reference video 1', '@reference_video_1'],
      ]);
      // A remix saves nothing, a box or what fills it.
      expect(setPersistedImageElementRecordsMock).not.toHaveBeenCalled();
      expect(setPersistedMediaRecordsMock).not.toHaveBeenCalled();
    });

    it('keeps the unknown-mention words for a handle no box answers', async () => {
      stubRemix(slotRemix('seedance-2-5', '@product meets @ghost.', [
        { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
      ], { referenceMode: 'elements' }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      expect(await unknownMentionLine()).toBe('Unknown element mention: @ghost');
      const message = 'Add your own for @product in its box, or take @product out of the prompt.';
      expect(slotMessageLines()).toEqual([message, message]);
      expect(generateButton()).toBeDisabled();

      // Taken out of the prompt, a mention holds nothing back, and its box still waits.
      fireEvent.change(promptField(), { target: { value: 'A bottle meets the tide.' } });
      expect(slotMessageLines()).toEqual([]);
      expect(screen.queryByText(/Unknown element mention/)).toBeNull();
      expect(generateButton()).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Add your image for @product' })).toBeInTheDocument();
    });

    it('waits under References while Frames shows, its mention then read as any unknown one', async () => {
      stubRemix(slotRemix('seedance-2-5', '@product spins.', [
        { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
      ], { referenceMode: 'elements' }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await screen.findByRole('button', { name: 'Add your image for @product' });

      await chooseInputs('Frames');

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Add your image for @product' })).toBeNull());
      expect(screen.getByText(KEPT_BACK)).toBeInTheDocument();
      expect(await unknownMentionLine()).toBe('Unknown element mention: @product');
      await chooseInputs('References');
      expect(await screen.findByRole('button', { name: 'Add your image for @product' })).toBeInTheDocument();
    });

    it('draws a subject it was not given as an empty subject under its handle, and the remixer’s pictures make it theirs', async () => {
      stubRemix(slotRemix('kling-o3', '@maya walks through the rain.', [
        { id: 'slot-1', kind: 'image', role: 'subject', handle: '@maya', name: 'Subject 1' },
      ]));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      const box = await screen.findByRole('button', { name: 'Add your pictures for @maya' });
      expect(box).toHaveTextContent('@mayaAdd your pictures');
      expect(screen.getByText(keptBoxes(1))).toBeInTheDocument();
      const message = 'Add your own for @maya in its box, or take @maya out of the prompt.';
      expect(slotMessageLines()).toEqual([message, message]);
      expect(generateButton()).toBeDisabled();
      // An empty box is no subject: the run is not a subjects run until it is filled.
      await waitFor(() => expect(quoteStandIn.lastRequest()?.settings).toMatchObject({ referenceMode: 'frames' }));

      fillBox(view.container, 'slot-1', [photo('front'), photo('side')]);

      expect(await screen.findByText('2/4 images')).toBeInTheDocument();
      expect(screen.getByDisplayValue('maya')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Insert @maya' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add your pictures for @maya' })).toBeNull();
      expect(slotMessageLines()).toEqual([]);
      expect(screen.getByText(KEPT_BACK)).toBeInTheDocument();
      await waitFor(() => expect(quotedSlots()).toEqual({ subjectImages: { count: 2 } }));
    });

    it('holds a run whose shot mentions an empty box, in the same words', async () => {
      stubRemix(slotRemix('kling-o3', '', [
        { id: 'slot-1', kind: 'image', role: 'subject', handle: '@maya', name: 'Subject 1' },
      ], { isMultiShot: true, multiPrompts: [{ id: '1', prompt: '@maya walks through the rain.', duration: 5 }] }));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await screen.findByRole('button', { name: 'Add your pictures for @maya' });
      expect(screen.getByPlaceholderText('Describe shot 1...')).toHaveValue('@maya walks through the rain.');

      expect(view.container.querySelector('p.text-red-400')?.textContent)
        .toBe('Add your own for @maya in its box, or take @maya out of the prompt.');
      expect(generateButton()).toBeDisabled();
      fireEvent.click(generateButton());
      expect(postedRun()).toBeUndefined();

      fillBox(view.container, 'slot-1', [photo('front'), photo('side')]);
      expect(await screen.findByText('2/4 images')).toBeInTheDocument();
      expect(view.container.querySelector('p.text-red-400')).toBeNull();
      expect(generateButton()).toBeEnabled();
    });

    it('draws a Kling 3.0 clip it was not given among the video elements, and the remixer’s clip takes its handle', async () => {
      stubRemix(slotRemix('kling-3.0-video', '@dance on the rooftop at dusk.', [
        { id: 'slot-1', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
      ]));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      const box = await screen.findByRole('button', { name: 'Add your video for @dance' });
      expect(box.closest('[role="group"]')).toHaveAccessibleName('Kling video elements');
      const message = 'Add your own for @dance in its box, or take @dance out of the prompt.';
      expect(slotMessageLines()).toEqual([message, message]);

      // Kling's own limits hold: a clip it cannot take leaves the box.
      fillBox(view.container, 'slot-1', [new File(['webm'], 'loop.webm', { type: 'video/webm' })]);
      expect(await screen.findByText('loop.webm can’t be used: Kling video elements are MP4 or MOV files up to 50 MB.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add your video for @dance' })).toBeInTheDocument();

      fillBox(view.container, 'slot-1', [clip('mine')]);

      expect(await screen.findByRole('button', { name: 'Insert @dance' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add your video for @dance' })).toBeNull();
      expect(slotMessageLines()).toEqual([]);
      await waitFor(() => expect(quotedSlots()).toEqual({ videoElements: { count: 1 } }));
    });

    it('draws a box for a clip and a track the prompt names, and the remixer’s own take their handles', async () => {
      stubRemix(slotRemix('seedance-2-5', '@dance on the rooftop to @song.', [
        { id: 'slot-1', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
        { id: 'slot-2', kind: 'audio', role: 'reference_audio', handle: '@song', name: 'Reference audio 1' },
      ], { referenceMode: 'elements' }));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      expect(await screen.findByRole('button', { name: 'Add your video for @dance' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add your audio for @song' })).toBeInTheDocument();
      expect(slotMessageLines()[0]).toBe('Add your own for @dance and @song in their boxes, or take them out of the prompt.');
      expect(generateButton()).toBeDisabled();

      fillBox(view.container, 'slot-1', [clip('mine')]);
      fillBox(view.container, 'slot-2', [new File(['song'], 'song.mp3', { type: 'audio/mpeg' })]);

      expect(await screen.findByRole('button', { name: 'Insert @dance' })).toBeInTheDocument();
      expect(await screen.findByRole('button', { name: 'Insert @song' })).toBeInTheDocument();
      expect(slotMessageLines()).toEqual([]);
      expect(screen.queryByText(/Unknown element mention/)).toBeNull();

      fireEvent.click(generateButton());
      await waitFor(() => expect(postedRun()).toBeDefined());
      expect((postedRun().inputs as Array<Record<string, unknown>>).map((input) => [input.slot, input.handle])).toEqual([
        ['videoReferences', '@dance'],
        ['audioReferences', '@song'],
      ]);
    });

    // Seedance 2's clips took no handle until release reference-handles-20261228: a box for "@dance"
    // there held the run for a mention its fill could never answer (2026-11-03 review). It has no place
    // there while the published catalog says so, as the app reads it.
    it('has no place for a clip the prompt names on a model whose clips take no handle', async () => {
      readCatalogBeforeReferenceHandles();
      stubRemix(slotRemix('seedance-2-5', '@dance on the rooftop at dusk.', [
        { id: 'slot-1', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
        { id: 'slot-2', kind: 'video', role: 'reference_video', handle: null, name: 'Reference video 2' },
      ], { referenceMode: 'elements' }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);

      expect(await screen.findByRole('button', { name: 'Add your video for Reference video 2' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add your video for @dance' })).toBeNull();
      // Under the prompt, then beside Generate, which it holds. The handle is drawn apart from the words.
      const lines = screen.queryAllByText(/has no place for/).map((line) => line.textContent);
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/has no place for @dance\. Switch back, or take @dance out of the prompt\.$/);
      expect(lines[1]).toBe(lines[0]);
      expect(screen.queryByText(/Unknown element mention/)).toBeNull();
      expect(screen.getByText(keptBoxes(1))).toBeInTheDocument();
      expect(generateButton()).toBeDisabled();
    });

    // A model with no place for a box's kind hid it, and its mention read as an unknown one, as if the
    // remix had never had it (2026-11-03). It says so now, and the box waits for a switch back.
    it('says a box has no place on a model that takes none of its kind, and draws it again on a switch back', async () => {
      modelCatalogState.summaries = [
        { id: 'wan-2.7', kind: 'video', displayName: 'Wan 2.7', description: 'Test frame-and-reference combining model' },
        { id: 'kling-3.0-video', kind: 'video', displayName: 'Kling 3.0 Cinematic', description: 'Test video model' },
      ];
      stubRemix(slotRemix('wan-2.7', '@product spins on a turntable.', [
        { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
      ], { referenceMode: 'elements' }));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await screen.findByRole('button', { name: 'Add your image for @product' });

      // Kling 3.0 takes no reference picture, on either side.
      chooseModel(view.container, 'Kling 3.0 Cinematic');

      await waitFor(() => expect(screen.queryByRole('button', { name: 'Add your image for @product' })).toBeNull());
      const noPlace = 'Kling 3.0 Cinematic has no place for @product. Switch back, or take @product out of the prompt.';
      // Under the prompt, then beside Generate, which it holds.
      expect(screen.queryAllByText(/has no place for/).map((line) => line.textContent)).toEqual([noPlace, noPlace]);
      expect(screen.queryByText(/Unknown element mention/)).toBeNull();
      await waitFor(() => expect(screen.queryByText(/^The creator kept/)).toBeNull());
      expect(generateButton()).toBeDisabled();

      chooseModel(view.container, 'Wan 2.7');

      expect(await screen.findByRole('button', { name: 'Add your image for @product' })).toBeInTheDocument();
      const message = 'Add your own for @product in its box, or take @product out of the prompt.';
      expect(slotMessageLines()).toEqual([message, message]);
      expect(screen.queryByText(/has no place for/)).toBeNull();
      expect(screen.getByText(keptBoxes(1))).toBeInTheDocument();
    });

    // An Enhance could rewrite a box's @handle out of the prompt and leave the box with nothing to
    // answer (2026-11-03): the enhancer keeps a handle only where it is told of it.
    it('has the prompt’s Enhance and a shot’s keep an empty box’s handle', async () => {
      stubRemix(slotRemix('wan-2.7', '@product spins on a turntable.', [
        { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
        { id: 'slot-2', kind: 'video', role: 'reference_video', handle: null, name: 'Reference video 1' },
      ], { referenceMode: 'elements' }));
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await screen.findByRole('button', { name: 'Add your image for @product' });
      const promptEnhance = () => enhanceButtonPropsMock.mock.calls
        .map(([props]) => props)
        .filter((props) => props.context?.shotIndex === undefined)
        .at(-1);

      await waitFor(() => expect(promptEnhance()?.context?.elementReferences).toEqual([{ handle: '@product', displayName: 'product' }]));
      expect(promptEnhance()?.context?.referenceImageCount).toBe(0);
      expect(JSON.stringify(promptEnhance()?.context)).not.toMatch(/slot-\d|Reference video 1/);

      // Filled, the handle is the remixer's picture's, which the run sends.
      fillBox(view.container, 'slot-1', [photo('mine')]);
      await screen.findByRole('button', { name: 'Insert @product' });
      await waitFor(() => expect(promptEnhance()?.context?.elementReferences).toEqual([{ handle: '@product', displayName: 'product' }]));
      expect(promptEnhance()?.context?.referenceImageCount).toBe(1);
    });

    // Told only the handle, Enhance took a clip's box for a picture's: a dropped "@dance" came back as
    // an order to preserve the clip, and one named by its number too was sent as "Video1 (Video1)".
    it.each([
      ['HappyWan reads by its number', 'happywan', { kind: 'video' }],
      ['Kling 3.0 reads by its name', 'kling-3.0-video', {}],
    ])('tells Enhance what an empty box is for a clip %s', async (_how, model, kind) => {
      stubRemix(slotRemix(model, 'She moves like @dance.', [
        { id: 'slot-1', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
      ], { referenceMode: 'elements' }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await screen.findByRole('button', { name: 'Add your video for @dance' });
      await waitFor(() => expect(
        (enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { context?: EnhancerContext } | undefined)?.context?.elementReferences
      ).toEqual([{ handle: '@dance', displayName: 'dance', ...kind }]));
    });

    it('sends the reference pictures up for an Enhance on a model that looks at them, and none on another', async () => {
      const enhanceContext = async (model: string) => {
        stubRemix(slotRemix(model, '@product spins on a turntable.', [
          { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' },
        ], { referenceMode: 'elements' }));
        const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
        await screen.findByRole('button', { name: 'Add your image for @product' });
        fillBox(view.container, 'slot-1', [photo('mine')]);
        await screen.findByRole('button', { name: 'Insert @product' });
        const enhance = enhanceButtonPropsMock.mock.calls.at(-1)?.[0] as { prepareContext?: () => Promise<{ elementReferences?: unknown }> };
        let context: { elementReferences?: unknown } | undefined;
        await act(async () => { context = await enhance.prepareContext?.(); });
        view.unmount();
        return context?.elementReferences;
      };

      expect(await enhanceContext('kling-4.5-preview')).toEqual([
        { handle: '@product', displayName: 'product', imageUrl: expect.stringMatching(/^https:\/\//) },
      ]);
      temporaryUploadMock.mockClear();
      expect(await enhanceContext('wan-2.7')).toEqual([{ handle: '@product', displayName: 'product' }]);
      expect(temporaryUploadMock).not.toHaveBeenCalled();
    });

    it('has a shot’s Enhance keep the handle of a subject’s empty box', async () => {
      stubRemix(slotRemix('kling-o3', '', [
        { id: 'slot-1', kind: 'image', role: 'subject', handle: '@maya', name: 'Subject 1' },
      ], { isMultiShot: true, multiPrompts: [{ id: '1', prompt: '@maya walks through the rain.', duration: 5 }] }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      await screen.findByRole('button', { name: 'Add your pictures for @maya' });

      const shotEnhance = () => enhanceButtonPropsMock.mock.calls
        .map(([props]) => props)
        .filter((props) => props.context?.shotIndex === 0)
        .at(-1);
      await waitFor(() => expect(shotEnhance()?.context?.elementReferences).toEqual([{ handle: '@maya', displayName: 'maya' }]));
    });

    // The notice stayed for as long as a box was empty, a box nobody mentions included (2026-11-03).
    it('puts the boxes’ notice away for the rest of the remix, and keeps the boxes', async () => {
      stubRemix(slotRemix('wan-2.7', 'A turntable spins under soft light.', [
        { id: 'slot-1', kind: 'image', role: 'reference_image', handle: null, name: 'Reference image 1' },
        { id: 'slot-2', kind: 'video', role: 'reference_video', handle: null, name: 'Reference video 1' },
      ], { referenceMode: 'elements' }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1', remixPostId: 'post-1' }} />);
      expect(await screen.findByText(keptBoxes(2))).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Dismiss remix source notice' }));

      await waitFor(() => expect(screen.queryByText(/^The creator kept/)).toBeNull());
      expect(screen.getByText(KEPT_BACK)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add your image for Reference image 1' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add your video for Reference video 1' })).toBeInTheDocument();
      // Nothing mentions either box, so nothing holds the run.
      expect(generateButton()).toBeEnabled();
    });
  });

  /**
   * A remix hands its media out by storage links signed for an hour, and a form reads its remix
   * once, so a page kept open past the hour holds links storage no longer opens. Each use of one
   * reaches the file by a link that opens; the creator's edits stay as they are.
   */
  describe('a remix kept open past its links’ hour', () => {
    const RESULT = 'generated_videos/user-1/intense.mp4';
    const CLIP = 'generation_inputs/user-1/gen-1/00-reference_video.mp4';
    /** An unposted Seedance 2.5 run of the creator's own, as the remix source answers a read of it: by links signed as it answers. */
    function ownRunRemix({ referenceClip = false } = {}): RemixSourceBundle {
      return {
        generation: { id: 'gen-1', title: 'intense', prompt: 'Two figures face off in a dim hall.', category: 'video', model: 'seedance-2-5' },
        result: { mediaType: 'video', url: signedStorageLink(RESULT) },
        inputs: {
          video: {
            referenceMode: referenceClip ? 'elements' : 'frames',
            startFrame: null,
            endFrame: null,
            elements: [],
            referenceVideos: referenceClip
              ? [{ kind: 'video', label: 'Video reference 1', url: signedStorageLink(CLIP), storagePath: CLIP, sourceGenerationId: null, durationSeconds: 4.2 }]
              : [],
            referenceAudios: [],
          },
        },
        workflowSettings: { model: 'seedance-2-5', aspectRatio: '9:16', resolution: '480p', sound: false, duration: 5 },
        restoreIssues: [],
      } as unknown as RemixSourceBundle;
    }
    const promptBox = () => screen.getByPlaceholderText(/^Describe the .+ scene in rich cinematic detail/);

    beforeEach(() => {
      authState.credits = 500;
      // The browser reads a clip's length only by a link storage still opens.
      readDurationMock.mockImplementation(async (source: File | string) => (
        typeof source === 'string' && !storageOpens(source) ? null : 4.2
      ) as number);
    });

    it('measures the original’s clip by a link that opens when “Use as reference” is pressed past the hour, keeping the creator’s edits', async () => {
      movePageClock();
      stubRemix(() => ownRunRemix());
      render(<CreateVideoClient prefill={{ remixId: 'gen-1' }} />);
      const use = await screen.findByRole('button', { name: 'Use as reference' });
      fireEvent.change(promptBox(), { target: { value: 'Two figures circle, then strike.' } });

      advancePastTheHour();
      fireEvent.click(use);

      const clips = await screen.findByRole('list', { name: 'Reference videos' });
      expect(within(clips).getByDisplayValue('Original result · intense')).toBeInTheDocument();
      // On main the clip was measured by the link the remix opened with, which storage refuses by
      // now: its card said "Duration unavailable" and the price was asked without its length.
      expect(within(clips).queryByText('Duration unavailable')).toBeNull();
      expect(within(clips).getByText('4.2s clip')).toBeInTheDocument();
      // The stand-in reads a length only by a link storage opens, so the length shown says it opened.
      const read = readDurationMock.mock.calls.at(-1)?.[0] as string;
      expect(storedObjectOf(read)).toBe(RESULT);
      expect(screen.getByRole('button', { name: 'Using original result' })).toBeDisabled();
      await waitFor(() => expect(quoteStandIn.lastRequest()?.inputMetadata?.slots?.videoReferences).toEqual({ count: 1, durationsSeconds: [4.2] }));
      // The remix read again for the link puts nothing of the original back over the form.
      expect(promptBox()).toHaveValue('Two figures circle, then strike.');
    });

    // As the image creator's press: the clip limit is asked again once the link is in, of the model
    // the form is on by then. It asked the model the press was made on, so the clip went on to a
    // model the creator chose meanwhile that takes none.
    it('adds no clip to a model chosen while the link was being read that takes none', async () => {
      movePageClock();
      modelCatalogState.summaries = [
        { id: 'seedance-2-5', kind: 'video', displayName: 'Seedance 2.5', description: 'Test multimodal video model' },
        { id: 'kling-3.0-video', kind: 'video', displayName: 'Kling 3.0 Cinematic', description: 'Test video model' },
      ];
      stubRemix(() => ownRunRemix());
      const view = render(<CreateVideoClient prefill={{ remixId: 'gen-1' }} />);
      const use = await screen.findByRole('button', { name: 'Use as reference' });
      // The read for a fresh link is held until the model has changed.
      let answerRead: () => void = () => undefined;
      stubRemix(() => ownRunRemix(), { hold: new Promise<void>((resolve) => { answerRead = resolve; }) });
      const remixReads = () => fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/remix-source'));
      const readsBefore = remixReads().length;

      advancePastTheHour();
      fireEvent.click(use);
      await waitFor(() => expect(remixReads()).toHaveLength(readsBefore + 1));
      // Kling 3.0 takes its clips as named video elements, none as reference clips.
      chooseModel(view.container, '^Kling 3.0 Cinematic');
      answerRead();

      // The clip's length is read by the renewed link, then the press asks the limit again.
      await waitFor(() => expect(readDurationMock).toHaveBeenCalledWith(expect.stringContaining('/generated_videos/user-1/intense.mp4')));
      await act(async () => {});
      expect(screen.queryByText('Original result · intense')).toBeNull();
      expect(screen.queryByDisplayValue('Original result · intense')).toBeNull();
    });

    // The read for a fresh link is the form's account's: the page's session where the browser holds
    // another account's (a sign-in in another tab), which the remix source refuses here.
    it('reads the remix for a fresh link as the form’s account, not the other account the browser holds', async () => {
      movePageClock();
      authClient.session = { access_token: 'token-user-2', user: { id: 'user-2' } };
      stubRemix(() => ownRunRemix(), { refusedToken: 'token-user-2' });
      render(<CreateVideoClient prefill={{ remixId: 'gen-1' }} />);
      const use = await screen.findByRole('button', { name: 'Use as reference' });

      advancePastTheHour();
      fireEvent.click(use);

      const clips = await screen.findByRole('list', { name: 'Reference videos' });
      expect(within(clips).getByText('4.2s clip')).toBeInTheDocument();
      const reads = fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/remix-source'));
      expect(reads.map(([, init]) => new Headers(init?.headers).get('Authorization'))).toEqual(['Bearer test-token', 'Bearer test-token']);
    });

    it('plays the original past the hour by a link that opens', async () => {
      movePageClock();
      stubRemix(() => ownRunRemix());
      render(<CreateVideoClient prefill={{ remixId: 'gen-1' }} />);
      const original = await screen.findByRole('button', { name: 'View original' });

      advancePastTheHour();
      fireEvent.click(original);

      const shown = await previewLink('Original Creation');
      expectOpensObject(shown, RESULT);
    });

    it('plays a restored reference clip past the hour by a link that opens', async () => {
      movePageClock();
      stubRemix(() => ownRunRemix({ referenceClip: true }));
      render(<CreateVideoClient prefill={{ remixId: 'gen-1' }} />);
      const clips = await screen.findByRole('list', { name: 'Reference videos' });

      advancePastTheHour();
      fireEvent.click(within(clips).getByRole('button', { name: 'Preview Video reference 1' }));

      // Its details are a picture's: the name, Insert of its handle, Replace and Remove.
      const details = await screen.findByRole('dialog', { name: 'Reference details' });
      expect(within(details).getByRole('textbox')).toHaveValue('Video reference 1');
      expect(within(details).getByRole('button', { name: 'Insert @video_reference_1' })).toBeInTheDocument();
      expect(within(details).getByRole('button', { name: 'Replace media, keeps @video_reference_1' })).toBeInTheDocument();
      expect(within(details).getByRole('button', { name: 'Remove reference' })).toBeInTheDocument();
      const shown = await previewLink('Reference details');
      expectOpensObject(shown, CLIP);
    });
  });
});
