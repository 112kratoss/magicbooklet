// Define React Native development global
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// expo 58's own entry no longer loads under vitest (its lazy-require setup reads __DEV__, and its
// winter runtime imports a file without its extension); the composer reaches it only for
// `requireOptionalNativeModule`, through the media helpers.
vi.mock('expo', () => ({ requireOptionalNativeModule: () => null, reloadAppAsync: vi.fn() }));
import type { SourceToolOption } from '../lib/types';

type MockProps = { children?: React.ReactNode; style?: unknown; visible?: boolean } & Record<string, unknown>;

function resolvePressableStyle(style: unknown) {
  return typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
}

const routerState = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), canGoBack: vi.fn(() => false) }));
const navigationState = vi.hoisted(() => ({ dispatchSync: vi.fn(), setOptions: vi.fn() }));
// What the screen last told the navigator about leaving: whether Back is stopped, and its question.
const preventRemoveState = vi.hoisted(() => ({
  calls: [] as Array<{ prevent: boolean; ask: (event: { data: { action: unknown } }) => void }>,
}));
const alertState = vi.hoisted(() => ({ alert: vi.fn() }));
const storageState = vi.hoisted(() => ({ values: new Map<string, string>() }));
const paramsState = vi.hoisted(() => ({ params: {} as { generationId?: string; postId?: string; focus?: string; shareAfterPublish?: string; from?: string } }));
const shareState = vi.hoisted(() => ({
  share: vi.fn(async () => ({ action: 'sharedAction' })),
  sharedAction: 'sharedAction',
  dismissedAction: 'dismissedAction',
}));
const authState = vi.hoisted(() => ({
  user: { id: 'user-123', email: 'creator@example.com', user_metadata: {} as Record<string, unknown> },
  isLoading: false,
  refreshProfile: vi.fn(async () => undefined),
  api: {
    getProfile: vi.fn(),
    updateProfile: vi.fn(),
    // The name-and-handle card checks the handle as it is typed.
    validateProfile: vi.fn(async (_body: { username?: string | null; displayName?: string | null }) => ({ ok: true })),
    listGenerations: vi.fn(),
    getGenerationDetails: vi.fn(),
    listSourceTools: vi.fn(),
    getOwnerPost: vi.fn(),
    publishGeneration: vi.fn(),
    createPost: vi.fn(),
    updatePost: vi.fn(),
    signPostResourceFileUpload: vi.fn(),
    finalizePostResourceFileUpload: vi.fn(),
    shareShowcasePost: vi.fn(async () => ({ success: true })),
  },
}));
const sourceToolsState = vi.hoisted(() => ({
  tools: [{
    slug: 'runway',
    label: 'Runway',
    models: [{ slug: 'gen-4', label: 'Gen-4' }],
    supportedMediaKinds: ['image', 'video'],
  }] as SourceToolOption[],
}));
const postEditState = vi.hoisted(() => ({ post: null as Record<string, unknown> | null }));
// The signed-in account's profile as the shared `['profile', id]` query reads it; null is unread.
const profileState = vi.hoisted(() => ({ profile: null as Record<string, unknown> | null }));
// The files still on the device, by uri; anything else reads as gone.
const deviceFileState = vi.hoisted(() => ({ uris: new Set<string>() }));
// The creation the composer is opened on, when a case needs one other than `generationItem`.
const generationState = vi.hoisted(() => ({ item: null as Record<string, unknown> | null, pending: false, failed: false }));
const mutationState = vi.hoisted(() => ({
  mutate: vi.fn(),
  isPending: false,
  options: null as null | {
    mutationFn?: (visibility?: 'public' | 'unlisted' | 'private') => Promise<unknown>;
    onMutate?: (visibility?: 'public' | 'unlisted' | 'private') => { submittedDraft?: unknown } | void;
    onSuccess?: (
      response: { postId?: string | null },
      visibility?: 'public' | 'unlisted' | 'private',
      context?: { submittedDraft?: unknown } | void
    ) => void;
    onError?: (error: unknown, visibility?: 'public' | 'unlisted' | 'private', context?: unknown) => void;
  },
}));
const queryClientState = vi.hoisted(() => ({
  invalidateQueries: vi.fn(),
  setQueryData: vi.fn(),
  // The feed lanes a saved edit is taken to: none cached here.
  getQueriesData: vi.fn((): Array<[readonly unknown[], unknown]> => []),
  getQueryState: vi.fn(() => undefined),
}));
const queryOptionsState = vi.hoisted(() => ({ options: [] as Array<{ queryKey: string[]; enabled?: boolean; gcTime?: number }> }));
const keyboardState = vi.hoisted(() => ({ dismiss: vi.fn() }));
const scrollContentState = vi.hoisted(() => ({ content: { name: 'scroll content' } }));
// Android's back key, as the screen's own surfaces claim it.
const backHandlerState = vi.hoisted(() => ({ listeners: new Set<() => boolean>() }));
// Timed animations end at once unless a case holds them, to look at a sheet
// while it is still leaving; `finishAnimations` then delivers their ends.
const animatedState = vi.hoisted(() => ({
  hold: false,
  pending: [] as Array<(result: { finished: boolean }) => void>,
}));

function finishAnimations() {
  for (const done of animatedState.pending.splice(0)) done({ finished: true });
}

const generationItem = {
  id: 'gen-1',
  output_url: 'https://cdn.example.com/output.png',
  preview_url: 'https://cdn.example.com/output.preview.webp',
  status: 'succeeded',
  created_at: '2026-01-01T00:00:00.000Z',
  completed_at: '2026-01-01T00:01:00.000Z',
  model: 'seedream',
  category: 'image',
  title: 'Hero product image',
  description: 'A polished output',
  prompt: 'Exact glossy product prompt',
  // Offered to the recipe: the server copies it (`recipeCopyable`).
  input_media: [{ id: 'input-1', url: 'https://cdn.example.com/reference.jpg', kind: 'image', recipeCopyable: true }],
  linked_post_id: null,
};

// The community-rules gate has its own tests (content-policy-gate.test.tsx);
// here it passes straight through to the screen under test.
vi.mock('@/components/content-policy-gate', () => ({
  ContentPolicyGate: ({ children }: { children: unknown }) => children,
}));

vi.mock('expo-router', () => ({
  Redirect: (props: MockProps) => React.createElement('redirect', props),
  Stack: { Screen: (props: MockProps) => React.createElement('stack-screen', props) },
  router: routerState,
  useLocalSearchParams: () => paramsState.params,
}));

vi.mock('@/lib/navigation-hooks', async () => {
  const { createContext } = await import('react');
  return {
    useNavigation: () => navigationState,
    usePreventRemove: (prevent: boolean, ask: (event: { data: { action: unknown } }) => void) => {
      preventRemoveState.calls.push({ prevent, ask });
    },
    // The media row locks the navigator's swipe-back while a card is held, and
    // reads the navigator off this context so a card rendered outside one is
    // inert rather than throwing.
    NavigationContext: createContext(navigationState),
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageState.values.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storageState.values.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      storageState.values.delete(key);
    }),
  },
}));

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => queryClientState,
  useMutation: (options: typeof mutationState.options) => {
    mutationState.options = options;
    return mutationState;
  },
  useQuery: (options: { queryKey: string[]; enabled?: boolean; gcTime?: number }) => {
    queryOptionsState.options.push(options);
    if (options.queryKey[0] === 'post-new-generations') {
      if (generationState.failed) {
        return { data: undefined, error: new Error('Network request failed'), isLoading: false, isSuccess: false, isError: true };
      }
      return generationState.pending
        ? { data: undefined, error: null, isLoading: true, isSuccess: false, isError: false }
        : { data: { generations: [generationState.item ?? generationItem] }, error: null, isLoading: false, isSuccess: true };
    }
    if (options.queryKey[0] === 'post-edit') {
      return postEditState.post
        ? { data: { post: postEditState.post }, error: null, isLoading: false, isSuccess: true }
        : { data: null, error: null, isLoading: false, isSuccess: false };
    }
    if (options.queryKey[0] === 'post-source-tools') {
      return { data: { tools: sourceToolsState.tools }, error: null, isLoading: false, isSuccess: true };
    }
    if (options.queryKey[0] === 'profile') {
      return { data: profileState.profile, error: null, isLoading: false, isSuccess: Boolean(profileState.profile) };
    }
    return { data: null, error: null, isLoading: false, isSuccess: false };
  },
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { setAccessibilityFocus: vi.fn() },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Alert: alertState,
  Animated: {
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
    Value: class {
      constructor(public value: number) {}

      setValue(next: number) {
        this.value = next;
      }

      // The composer's toggles and chips stop a value before they move it (`lib/motion`).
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
  findNodeHandle: vi.fn(() => 1),
  Keyboard: keyboardState,
  KeyboardAvoidingView: ({ children, ...props }: MockProps) => React.createElement('keyboard-avoiding-view', props, children),
  Modal: ({ children, visible, ...props }: MockProps) => visible ? React.createElement('modal', props, children) : null,
  Platform: { OS: 'ios', select: (obj: Record<string, unknown>) => obj.ios || obj.default },
  Share: shareState,
  Pressable: React.forwardRef((_props: MockProps, ref) => {
    const { children, style, ...props } = _props;
    return React.createElement('pressable', { ...props, ref, style: resolvePressableStyle(style) }, children);
  }),
  PanResponder: { create: (handlers: Record<string, unknown>) => ({ panHandlers: handlers }) },
  ScrollView: ({ children, innerViewRef, ...props }: MockProps) => {
    // The scroll content, which a refused field is measured against.
    React.useImperativeHandle(innerViewRef as React.Ref<unknown>, () => scrollContentState.content);
    return React.createElement('scrollview', props, children);
  },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: React.forwardRef((props: MockProps, ref) => (
    followingTextInput.on ? React.createElement(FollowingTextInput, props) : React.createElement('textinput', { ...props, ref })
  )),
  View: React.forwardRef((_props: MockProps, ref) => {
    const { children, ...props } = _props;
    return React.createElement('view', { ...props, ref }, children);
  }),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
}));

vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) }));
vi.mock('expo-image', () => ({ Image: (props: MockProps) => React.createElement('image', props) }));
vi.mock('expo-linear-gradient', () => ({ LinearGradient: ({ children, ...props }: MockProps) => React.createElement('linear-gradient', props, children) }));
vi.mock('@/components/media-preview', () => ({ StableMediaImage: (props: MockProps) => React.createElement('stable-media-image', props) }));
// The composer media lightbox pulls in expo-video, whose native module cannot
// resolve under vitest.
vi.mock('expo-video', () => ({
  useVideoPlayer: () => ({ id: 'player' }),
  VideoView: (props: MockProps) => React.createElement('video-view', props),
}));
vi.mock('expo-haptics', () => ({
  impactAsync: vi.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(name, props);
  return {
    ArrowLeft: icon('arrow-left-icon'),
    BookOpen: icon('book-open-icon'),
    ChevronLeft: icon('chevron-left-icon'),
    CircleMinus: icon('circle-minus-icon'),
    Ellipsis: icon('ellipsis-icon'),
    ExternalLink: icon('external-link-icon'),
    FolderOpen: icon('folder-open-icon'),
    Images: icon('images-icon'),
    Repeat2: icon('repeat-icon'),
    ScrollText: icon('scroll-text-icon'),
    Shapes: icon('shapes-icon'),
    SlidersHorizontal: icon('sliders-icon'),
    Workflow: icon('workflow-icon'),
    Share: icon('share-icon'),
    Share2: icon('share2-icon'),
    Check: icon('check-icon'),
    ChevronDown: icon('chevron-down-icon'),
    ChevronRight: icon('chevron-right-icon'),
    FileText: icon('file-text-icon'),
    Globe2: icon('globe-icon'),
    ImageIcon: icon('image-icon'),
    Link2: icon('link-icon'),
    Lock: icon('lock-icon'),
    Music: icon('music-icon'),
    Package: icon('package-icon'),
    Pencil: icon('pencil-icon'),
    Play: icon('play-icon'),
    Plus: icon('plus-icon'),
    Sparkles: icon('sparkles-icon'),
    Trash2: icon('trash-icon'),
    Upload: icon('upload-icon'),
    X: icon('x-icon'),
  };
});

// The real @/lib/media imports the expo pickers, whose native core does not
// resolve under vitest — stub them so importOriginal below can load the module.
vi.mock('expo-document-picker', () => ({ getDocumentAsync: vi.fn() }));
vi.mock('expo-image-picker', () => ({ launchImageLibraryAsync: vi.fn() }));
vi.mock('@/lib/media', async (importOriginal) => ({
  // Pure helpers (duration limits, ms→s conversion) stay real; only the
  // picker/upload side effects are stubbed.
  ...(await importOriginal<typeof import('../lib/media')>()),
  pickMedia: vi.fn(),
  pickMediaList: vi.fn(),
  pickResourceDocument: vi.fn(),
  pickResourcePhotos: vi.fn(),
  uploadPickedMedia: vi.fn(),
  uploadResourceDocument: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => authState }));
// The module's real imports reach expo-crypto, which reads __DEV__ as it loads.
const welcomeCreditsState = vi.hoisted(() => ({ invalidate: vi.fn(async () => undefined) }));
vi.mock('@/lib/use-onboarding-destination', () => ({ invalidateWelcomeCredits: welcomeCreditsState.invalidate }));
vi.mock('expo-file-system', () => ({
  File: class {
    constructor(readonly uri: string) {}

    get exists() {
      return deviceFileState.uris.has(this.uri);
    }
  },
}));

import NewPostScreen from '../app/post/new';
import { OverlayHost } from '../components/overlay-host';
import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { postCreateKeyAfterFailure } from '@/lib/post-create-key';
import { saveMayHaveConsumedUploads } from '@/lib/post-composer-media-recovery';
import { startCreationCardDraft } from '@/lib/creation-publish-card';
import type { GenerationListItem } from '../lib/types';
import { ApiError } from '../lib/api-client';
import { pickMediaList, pickResourceDocument, pickResourcePhotos, uploadPickedMedia, uploadResourceDocument } from '@/lib/media';
import {
  buildPostResourceBundleInput,
  getDefaultPostComposerDraft,
  type PostComposerDraft,
  type PostComposerMediaItem,
} from '../lib/post-new-view-model';
import { RECIPE_TITLE_TOO_SHORT_HINT } from '../lib/post-publish-policy/post-publish-policy';
import { PAID_RECIPE_RESALE_LINE, REMIX_RECIPE_MUST_BE_PAID } from '../lib/creation-recipe/creation-recipe';
import { FollowingTextInput, followingTextInput } from './mocks/following-text-input';

function collectText(root: renderer.ReactTestInstance) {
  return root
    .findAll((node) => String(node.type) === 'text' && typeof node.props.children === 'string')
    .map((node) => node.props.children as string);
}

function findPressableByText(root: renderer.ReactTestInstance, text: string) {
  const textInstances = root.findAllByProps({ children: text });
  for (const textInstance of textInstances) {
    let current: renderer.ReactTestInstance | null = textInstance;
    while (current && String(current.type) !== 'pressable') current = current.parent;
    if (current) return current;
  }
  throw new Error(`No pressable containing text "${text}" was found`);
}

function findPressableByAccessibilityLabel(root: renderer.ReactTestInstance, label: string) {
  const pressable = root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label)[0];
  if (!pressable) throw new Error(`No pressable with accessibility label "${label}" was found`);
  return pressable;
}

function findTextInputByPlaceholder(root: renderer.ReactTestInstance, placeholder: string) {
  const input = root.findAll((node) => String(node.type) === 'textinput' && node.props.placeholder === placeholder)[0];
  if (!input) throw new Error(`No text input with placeholder "${placeholder}" was found`);
  return input;
}

function findTextInputByAccessibilityLabel(root: renderer.ReactTestInstance, label: string) {
  const input = root.findAll((node) => String(node.type) === 'textinput' && node.props.accessibilityLabel === label)[0];
  if (!input) throw new Error(`No text input with accessibility label "${label}" was found`);
  return input;
}

async function renderScreen(options: {
  createNodeMock?: (element: React.ReactElement) => unknown;
  within?: (screen: React.ReactElement) => React.ReactElement;
} = {}) {
  const { within = (screen) => screen } = options;
  let tree: renderer.ReactTestRenderer | undefined;
  await renderer.act(async () => {
    tree = renderer.create(within(<NewPostScreen />), options.createNodeMock ? { createNodeMock: options.createNodeMock } : undefined);
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  mountedTrees.push(tree!);
  return tree!;
}

const mountedTrees: renderer.ReactTestRenderer[] = [];

async function uploadManualMedia(assets = [
  { uri: 'file:///cover.png', fileName: 'cover.png', mimeType: 'image/png', fileSize: 1024, width: 1024, height: 1024 },
]) {
  vi.mocked(pickMediaList).mockResolvedValueOnce(assets);
  vi.mocked(uploadPickedMedia).mockImplementation(async (uri, options) => ({
    signedUrl: uri,
    storagePath: `uploads/${options?.fileName ?? 'media.png'}`,
    mimeType: options?.mimeType ?? 'image/png',
    fileName: options?.fileName ?? 'media.png',
    kind: options?.kind === 'video' ? 'video' : 'image',
    durationSeconds: null,
    sizeBytes: options?.sizeBytes ?? null,
  }));
}

async function choosePreparedMedia(tree: renderer.ReactTestRenderer) {
  await renderer.act(async () => {
    findPressableByText(tree.root, 'Add media').props.onPress();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('mobile external post composer', () => {
  afterEach(() => {
    renderer.act(() => {
      for (const tree of mountedTrees.splice(0)) {
        tree.unmount();
      }
    });
  });
  it('uses the same full-screen push presentation as the media creator', () => {
    const layoutSource = readFileSync('app/_layout.tsx', 'utf8');
    const postRoute = layoutSource.match(/<Stack\.Screen\s+name="post\/new"[\s\S]*?\/>/)?.[0] ?? '';

    expect(postRoute).toContain("presentation: 'card'");
    expect(postRoute).toContain("animation: reducedMotion ? 'none' : 'simple_push'");
    expect(postRoute).not.toContain("presentation: 'modal'");
    expect(postRoute).not.toContain('slide_from_bottom');
  });

  it('disables the native back gesture only while unsaved changes are present', async () => {
    // On iOS 26 the back swipe pops the screen natively before the
    // usePreventRemove veto runs (react-navigation#13072), landing the leave
    // sheet on the previous screen. The gesture must be off while dirty; the
    // header Close button remains the way out.
    const tree = await renderScreen();
    const gestureEnabled = () => (
      tree.root.findAll((node) => String(node.type) === 'stack-screen')[0]
        .props.options as { gestureEnabled: boolean }
    ).gestureEnabled;

    expect(gestureEnabled()).toBe(true);

    renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Neon skyline study'));

    expect(gestureEnabled()).toBe(false);
  });

  beforeEach(() => {
    followingTextInput.reset();
    paramsState.params = { generationId: 'gen-1' };
    preventRemoveState.calls.length = 0;
    routerState.push.mockClear();
    routerState.replace.mockClear();
    routerState.back.mockClear();
    routerState.canGoBack.mockReset();
    routerState.canGoBack.mockReturnValue(false);
    generationState.item = null;
    generationState.pending = false;
    generationState.failed = false;
    profileState.profile = null;
    authState.user.user_metadata = {};
    authState.refreshProfile.mockClear();
    welcomeCreditsState.invalidate.mockClear();
    // Publish public reads the profile again before saving a name and handle.
    authState.api.getProfile.mockReset();
    authState.api.getProfile.mockImplementation(async () => profileState.profile);
    authState.api.updateProfile.mockReset();
    authState.api.createPost.mockReset();
    authState.api.updatePost.mockReset();
    authState.api.getOwnerPost.mockReset();
    deviceFileState.uris.clear();
    queryClientState.invalidateQueries.mockClear();
    queryClientState.setQueryData.mockClear();
    mutationState.mutate.mockClear();
    mutationState.options = null;
    mutationState.isPending = false;
    queryOptionsState.options = [];
    navigationState.dispatchSync.mockClear();
    alertState.alert.mockClear();
    storageState.values.clear();
    postEditState.post = null;
    vi.mocked(pickMediaList).mockReset();
    vi.mocked(pickMediaList).mockResolvedValue([]);
    vi.mocked(pickResourceDocument).mockReset();
    vi.mocked(pickResourceDocument).mockResolvedValue(null);
    vi.mocked(pickResourcePhotos).mockReset();
    vi.mocked(pickResourcePhotos).mockResolvedValue([]);
    vi.mocked(uploadPickedMedia).mockReset();
    vi.mocked(uploadResourceDocument).mockReset();
    sourceToolsState.tools = [{ slug: 'runway', label: 'Runway', models: [{ slug: 'gen-4', label: 'Gen-4' }], supportedMediaKinds: ['image', 'video'] }];
    authState.api.listSourceTools.mockResolvedValue({ tools: sourceToolsState.tools });
    shareState.share.mockReset();
    shareState.share.mockResolvedValue({ action: 'sharedAction' });
    authState.api.shareShowcasePost.mockClear();
    keyboardState.dismiss.mockClear();
    backHandlerState.listeners.clear();
    animatedState.hold = false;
    animatedState.pending.length = 0;
  });

  it('opens on a compact details step with one dominant next action', async () => {
    const tree = await renderScreen();
    const text = collectText(tree.root);
    expect(text).toContain('Create post');
    expect(text).toContain('Step 1 of 2 · post details');
    expect(text).toContain('Media');
    expect(text).toContain('Hero product image');
    expect(text).toContain('Title');
    expect(findPressableByAccessibilityLabel(tree.root, 'Made with')).toBeTruthy();
    expect(text).toContain('Story');
    // The forward button only moves to step 2; "Review & publish" is step 2's
    // title, and on this button it read as if the tap would publish.
    expect(text).toContain('Next');
    expect(findPressableByAccessibilityLabel(tree.root, 'Next')).toBeTruthy();
    expect(text).not.toContain('Review & publish');
    expect(text).not.toContain('Recipe');
    expect(text).not.toContain('Publish');
  });

  it('moves to the optional recipe step without losing generation details', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    const text = collectText(tree.root);
    expect(text).toContain('Review & publish');
    // A creation's new post always carries its recipe (owner, 2026-11-05).
    expect(text).toContain('Step 2 of 2 · recipe');
    expect(text).toContain('Ready to publish');
    expect(text).toContain('Recipe');
    expect(text).toContain('Free recipe');
    expect(text).toContain('Reward useful work');
    expect(text).toContain('Paid recipe');
    expect(text).toContain('Set a credit price');
    // A creation's post starts on a free recipe with its exact prompt (owner, 2026-11-03).
    expect(findPressableByText(tree.root, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
    expect(text).not.toContain('No recipe');
    expect(text).not.toContain('Optional');
    expect(text).toContain('Exact generation prompt');
    expect(text).toContain('Publish public');
    expect(text).not.toContain('What is this creation about?');
  });

  // Product decision 1 (2026-10-17): the recipe noun is "Recipe", everywhere.
  // An app creator who tapped "Add a recipe" landed on a step about resources.
  it('says recipe, never resources, anywhere on step 2', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    const words = () => [
      ...collectText(tree.root),
      ...tree.root.findAll((node) => typeof node.props?.accessibilityLabel === 'string').map((node) => node.props.accessibilityLabel as string),
      ...tree.root.findAll((node) => typeof node.props?.accessibilityHint === 'string').map((node) => node.props.accessibilityHint as string),
    ].join('\n');

    expect(words()).not.toMatch(/resources/i);
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    expect(words()).not.toMatch(/resources/i);
    expect(collectText(tree.root)).toContain('Free recipe');
    renderer.act(() => findPressableByText(tree.root, 'Paid recipe').props.onPress());
    expect(words()).not.toMatch(/resources/i);
    expect(collectText(tree.root)).toContain('Paid recipe · 10 credits');
  });

  it('uses header back to return to details and preserve state', async () => {
    const tree = await renderScreen();
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'Share the idea, process, or story behind it…').props.onChangeText('A concise story'));
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Back to post details').props.onPress());
    expect(findTextInputByPlaceholder(tree.root, 'Share the idea, process, or story behind it…').props.value).toBe('A concise story');
  });

  it('opens directly on resources when focus=resources is requested', async () => {
    paramsState.params = { generationId: 'gen-1', focus: 'resources' };
    const tree = await renderScreen();
    // A creation's post always carries its recipe (owner, 2026-11-05): not "optional".
    expect(collectText(tree.root)).toContain('Step 2 of 2 · recipe');
  });

  // The list's summary leaves a creation's saved inputs out, so a composer
  // that read it never had any to show or offer (2026-11-03).
  it('reads its creation in full, saved inputs included', async () => {
    authState.api.getGenerationDetails.mockResolvedValueOnce(generationItem);
    await renderScreen();
    const options = queryOptionsState.options.find((candidate) => candidate.queryKey[0] === 'post-new-generations') as
      { queryFn?: () => Promise<unknown> } | undefined;
    await expect(options?.queryFn?.()).resolves.toEqual({ generations: [generationItem] });
    expect(authState.api.getGenerationDetails).toHaveBeenCalledWith('gen-1');
    expect(authState.api.listGenerations).not.toHaveBeenCalled();
  });

  it('waits for the creator to request media instead of opening an unstable system picker during navigation', async () => {
    paramsState.params = {};
    await renderScreen();
    expect(pickMediaList).not.toHaveBeenCalled();
    expect(queryOptionsState.options.find((options) => options.queryKey[0] === 'post-new-generations')?.enabled).toBe(false);
  });

  it('holds a media post at post details until it is given a title', async () => {
    // Titles are required everywhere now, matching the server and the web
    // composer. Media alone is no longer enough to move on.
    paramsState.params = {};
    await uploadManualMedia();
    const tree = await renderScreen();
    await choosePreparedMedia(tree);
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    expect(collectText(tree.root)).toContain('Add a title for your post.');
    expect(collectText(tree.root)).not.toContain('Recipe');

    renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Neon skyline study'));
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    expect(collectText(tree.root)).toContain('Recipe');
  });

  it('shows all required field errors inline in visual order', async () => {
    paramsState.params = {};
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    const text = collectText(tree.root);
    expect(text).toContain('Add at least one image or video to continue.');
    // Titles are optional now, so an empty one must not block or warn.
    expect(text).not.toContain('Add a title before continuing.');
    expect(text).toContain('Step 1 of 2 · post details');
  });

  it('creates a text post without requesting media', async () => {
    paramsState.params = {};
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
    const labeledTextInputs = tree.root
      .findAll((node) => String(node.type) === 'textinput' && ['Title, required', 'Post text, required'].includes(node.props.accessibilityLabel))
      .map((node) => node.props.accessibilityLabel);
    expect(labeledTextInputs).toEqual(['Title, required', 'Post text, required']);
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'Share a prompt, idea, breakdown, or useful note…').props.onChangeText('A useful text breakdown'));
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Prompt teardown'));
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    const text = collectText(tree.root);
    expect(text).toContain('Step 2 of 2 · recipe optional');
    expect(text).toContain('Prompt teardown');
    expect(text).not.toContain('Add at least one image or video to continue.');
  });

  it('opens optional Made with controls and retains searchable custom entries', async () => {
    paramsState.params = {};
    const tree = await renderScreen();
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Made with').props.onPress());
    const toolInput = findTextInputByPlaceholder(tree.root, 'Choose or search tool');
    renderer.act(() => toolInput.props.onChangeText('Pika Labs'));
    expect(collectText(tree.root)).toContain('Create "Pika Labs"');
  });

  it('builds a free prompt resource in a focused editor sheet', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    expect(collectText(tree.root)).toContain('Prompt or script');
    renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
    expect(findTextInputByAccessibilityLabel(tree.root, 'Note shown after unlock, optional').props.placeholder).toBe('How to use it, what to change');
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'This content is revealed only after unlock').props.onChangeText('Exact reusable prompt'));
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());
    const text = collectText(tree.root);
    // Next to the creation's own exact prompt, which its recipe starts with, and its references,
    // which it takes by default (owner, 2026-11-05).
    expect(text).toContain('2 items and creation references');
    expect(text).toContain('Prompt or script');
    expect(findTextInputByPlaceholder(tree.root, 'Tell people what they will receive').props.value).toBe('Includes 2 prompts and reference media.');
  });

  it('shows resource-link validation in the editor before Save', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'More types').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'External link').props.onPress());
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'https://').props.onChangeText('example.com/resource'));

    expect(collectText(tree.root)).toContain('Add a valid http:// or https:// link.');
    expect(findPressableByAccessibilityLabel(tree.root, 'Save item').props.disabled).toBe(true);
  });

  // One Recipe preview (recipe audit S6): what makes it too thin for a public
  // listing is said under it, where it is written.
  it('shows the listing guidance under the Recipe preview', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'This content is revealed only after unlock').props.onChangeText('Exact reusable prompt'));
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());
    renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required').props.onChangeText('test'));

    const previewInput = findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required');
    let previewField = previewInput.parent;
    while (previewField && !collectText(previewField).includes('Recipe preview')) previewField = previewField.parent;
    expect(previewField).toBeTruthy();
    expect(collectText(previewField!)).toContain('Write a recipe preview of at least 18 characters that says what people get.');
    expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(true);

    renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required').props.onChangeText(''));
    expect(collectText(tree.root)).toContain('Add a recipe preview.');
  });

  // The multipart route this used to call is retired and answers 410, so the
  // whole flow has to go through the signed direct upload instead.
  it('attaches a source file through the signed upload path', async () => {
    vi.mocked(pickResourceDocument).mockResolvedValue({
      uri: 'file:///tmp/project.zip',
      name: 'project.zip',
      mimeType: 'application/zip',
      size: 4096,
    } as never);
    vi.mocked(uploadResourceDocument).mockResolvedValue({
      label: 'project.zip',
      kind: 'file',
      storagePath: 'user-123/uuid-project.zip',
      contentType: 'application/zip',
      sizeBytes: 4096,
    } as never);

    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'More types').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Source assets').props.onPress());
    await renderer.act(async () => {
      findPressableByText(tree.root, 'Files').props.onPress();
    });

    expect(pickResourceDocument).toHaveBeenCalledWith('resource');
    expect(uploadResourceDocument).toHaveBeenCalledWith('file:///tmp/project.zip', expect.objectContaining({
      fileName: 'project.zip',
      mediaOnly: false,
      mimeType: 'application/zip',
      sizeBytes: 4096,
    }));
    expect(collectText(tree.root)).toContain('project.zip');

    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());
    expect(collectText(tree.root)).toContain('2 items and creation references');
  });

  it('keeps resource upload progress and recovery inside the editor sheet', async () => {
    vi.mocked(pickResourceDocument).mockResolvedValue({
      uri: 'file:///tmp/project.zip',
      name: 'project.zip',
      mimeType: 'application/zip',
      size: 10_000,
    } as never);
    vi.mocked(uploadResourceDocument).mockImplementation((_uri, options) => new Promise((resolve, reject) => {
      options.onProgress?.({ bytesSent: 4_000, totalBytes: 10_000, fraction: 0.4 });
      options.signal?.addEventListener('abort', () => {
        const error = new Error('Upload cancelled.');
        error.name = 'UploadCancelledError';
        reject(error);
      }, { once: true });
      // Keep the promise pending until the in-sheet Cancel action aborts it.
      void resolve;
    }));

    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'More types').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Source assets').props.onPress());
    await renderer.act(async () => {
      findPressableByText(tree.root, 'Files').props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(collectText(tree.root)).toContain('Uploading file · 40%');
    expect(collectText(tree.root)).toContain('4 KB of 10 KB');
    expect(findPressableByAccessibilityLabel(tree.root, 'Save item').props.disabled).toBe(true);

    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Close item editor').props.onPress());
    expect(alertState.alert).toHaveBeenLastCalledWith(
      'File upload in progress',
      expect.stringContaining('Keep this item editor open'),
      expect.any(Array),
      // `showConfirmDialog`'s fallback settles its promise on an Android
      // dismissal too, so the answer never strands the caller — see `lib/dialog`.
      expect.any(Object),
    );
    const closeButtons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
    await renderer.act(async () => {
      closeButtons.find((button) => button.text === 'Cancel upload')?.onPress?.();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(collectText(tree.root)).toContain('Could not add file');
    expect(collectText(tree.root)).toContain('Upload cancelled. You can retry the selected file.');
    expect(findPressableByAccessibilityLabel(tree.root, 'Retry file upload')).toBeTruthy();
    expect(collectText(tree.root)).not.toContain('project.zip');

    vi.mocked(uploadResourceDocument).mockResolvedValueOnce({
      label: 'project.zip',
      kind: 'file',
      storagePath: 'user-123/retried-project.zip',
      contentType: 'application/zip',
      sizeBytes: 10_000,
    } as never);
    await renderer.act(async () => {
      findPressableByAccessibilityLabel(tree.root, 'Retry file upload').props.onPress();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(pickResourceDocument).toHaveBeenCalledTimes(1);
    expect(collectText(tree.root)).toContain('project.zip');
    expect(collectText(tree.root)).not.toContain('Could not add file');
  });

  it('uses the media-only upload contract for reference cards', async () => {
    vi.mocked(pickResourceDocument).mockResolvedValue({
      uri: 'file:///tmp/reference.png',
      name: 'reference.png',
      mimeType: 'image/png',
      size: 2048,
    } as never);
    vi.mocked(uploadResourceDocument).mockResolvedValue({
      label: 'reference.png',
      kind: 'file',
      storagePath: 'user-123/reference.png',
      contentType: 'image/png',
      sizeBytes: 2048,
    } as never);

    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Reference media').props.onPress());
    await renderer.act(async () => {
      findPressableByText(tree.root, 'Files').props.onPress();
    });

    expect(pickResourceDocument).toHaveBeenCalledWith('reference_media');
    expect(uploadResourceDocument).toHaveBeenCalledWith('file:///tmp/reference.png', expect.objectContaining({
      mediaOnly: true,
    }));
    expect(collectText(tree.root)).toContain('reference.png');
  });

  it('keeps resource edits isolated until Save and confirms dirty discard', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'This content is revealed only after unlock').props.onChangeText('Unsaved prompt'));

    // The resource editor has to give way to the keyboard on both platforms.
    // It used to rely on KeyboardAvoidingView, which was configured for iOS
    // only and so did nothing on Android once edge-to-edge stopped the window
    // resizing; KeyboardAvoidingArea shrinks the surface on either platform.
    const keyboardContainer = tree.root.findAll((node) => node.props?.testID === 'resource-editor-keyboard-area')[0];
    expect(keyboardContainer).toBeTruthy();
    // Inside the editor's own area: the page's scroll view carries the prop too, and comes first.
    const keyboardScroll = keyboardContainer.findAll((node) => String(node.type) === 'scrollview' && node.props.automaticallyAdjustKeyboardInsets)[0];
    expect(keyboardScroll).toBeTruthy();
    const pageArea = tree.root.findAll((node) => node.props?.testID === 'composer-keyboard-area')[0];
    expect(pageArea.findAll((node) => String(node.type) === 'scrollview' && node.props.automaticallyAdjustKeyboardInsets)).not.toHaveLength(0);

    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Close item editor').props.onPress());
    expect(alertState.alert).toHaveBeenCalledWith(
      'Discard item changes?',
      'This item has unsaved changes.',
      expect.any(Array),
      expect.any(Object),
    );
    const buttons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
    // The discard runs when the confirmation resolves, a microtask after the
    // press, so the tick has to be flushed before the card list is read back.
    await renderer.act(async () => {
      buttons.find((button) => button.text === 'Discard')?.onPress?.();
      await Promise.resolve();
    });
    // Only the creation's exact prompt, which the recipe started with, and its references.
    expect(collectText(tree.root)).toContain('1 item and creation references');
    expect(collectText(tree.root)).not.toContain('2 items and creation references');
  });

  describe('the resource sheet', () => {
    /** The Resources step with "Add a resource" open on its list of kinds. */
    async function openResourceKinds(options?: Parameters<typeof renderScreen>[0]) {
      const tree = await renderScreen(options);
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
      // Nothing has been asked of the keyboard or the back key by the page alone.
      expect(keyboardState.dismiss).not.toHaveBeenCalled();
      expect(backHandlerState.listeners.size).toBe(0);
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      return tree;
    }

    /** The same sheet a step on: the editor of a new prompt resource. */
    async function openPromptEditor(options?: Parameters<typeof renderScreen>[0]) {
      const tree = await openResourceKinds(options);
      renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
      return tree;
    }

    function ancestors(node: renderer.ReactTestInstance) {
      const found: renderer.ReactTestInstance[] = [];
      for (let current = node.parent; current; current = current.parent) found.push(current);
      return found;
    }

    function flatStyle(style: unknown): Record<string, unknown> {
      if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle));
      return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
    }

    const contentField = (tree: renderer.ReactTestRenderer) => findTextInputByPlaceholder(tree.root, 'This content is revealed only after unlock');
    const closeButton = (tree: renderer.ReactTestRenderer) => findPressableByAccessibilityLabel(tree.root, 'Close item editor');
    /** The editor's own scroll view: the nearest one above its fields. (With no overlay host in a test, the sheet draws in place.) */
    const editorBody = (tree: renderer.ReactTestRenderer) => ancestors(contentField(tree)).find((node) => String(node.type) === 'scrollview')!;
    const keyboardArea = (tree: renderer.ReactTestRenderer) => ancestors(closeButton(tree)).find((node) => node.props.testID === 'resource-editor-keyboard-area')!;
    /** The panel: the view whose first layout the sheet's slide waits for. */
    const panel = (tree: renderer.ReactTestRenderer) => ancestors(closeButton(tree)).find((node) => typeof node.props.onLayout === 'function')!;

    it('draws in the app’s own window, in an area that gives way to the keyboard and ends under the status bar', async () => {
      const tree = await openPromptEditor();
      const above = ancestors(contentField(tree));

      // A Modal is a window of its own on Android, where the keyboard tracker
      // reads nothing: the area lifted late and short on an event alone.
      expect(above.some((node) => String(node.type) === 'modal')).toBe(false);
      expect(above).toContain(keyboardArea(tree));

      // Both halves of the keyboard pairing, for the fields.
      const body = editorBody(tree);
      expect(body.props).toEqual(expect.objectContaining({
        automaticallyAdjustKeyboardInsets: true,
        keyboardShouldPersistTaps: 'handled',
      }));

      // The panel was lifted whole, 760pt of it on a tall phone, and its title,
      // its Close button and its first field left the top of the screen. It
      // gives up height instead: it may shrink, and the area it shrinks within
      // stops under the status bar (24 in this double) with a strip to spare.
      expect(flatStyle(panel(tree).props.style)).toEqual(expect.objectContaining({ flexShrink: 1, maxHeight: 844 * 0.9 }));
      expect(flatStyle(keyboardArea(tree).props.style)).toEqual(expect.objectContaining({ justifyContent: 'flex-end', paddingTop: 32 }));

      // What must stay where it can be pressed stays out of what scrolls.
      expect(ancestors(closeButton(tree))).not.toContain(body);
      expect(ancestors(findPressableByAccessibilityLabel(tree.root, 'Save item'))).not.toContain(body);
    });

    it('never sets a field back to what it held before a key, drawn by the overlay host as in the app', async () => {
      followingTextInput.on = true;
      const tree = await openPromptEditor({ within: (screen) => <OverlayHost>{screen}</OverlayHost> });
      // The page behind it filled its own title from the creation.
      followingTextInput.setTo.length = 0;
      for (const label of ['Item title, required', 'Note shown after unlock, optional', 'Prompt or script, required']) {
        renderer.act(() => findTextInputByAccessibilityLabel(tree.root, label).props.onChangeText('Neon'));
        expect(findTextInputByAccessibilityLabel(tree.root, label).props.value).toBe('Neon');
      }
      expect(followingTextInput.setTo).toEqual([]);
    });

    it('takes the keyboard from the page as it opens, and puts its own away as it closes', async () => {
      const tree = await openResourceKinds();
      // Opening over a field of the page: a Modal's window took the keyboard
      // by taking the focus, and an overlay takes nothing.
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(1);

      // The step from the kinds to the editor is the same opening.
      renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(1);

      renderer.act(() => closeButton(tree).props.onPress());
      expect(collectText(tree.root)).not.toContain('Contents stay protected until unlock.');
      expect(keyboardState.dismiss).toHaveBeenCalledTimes(2);
    });

    it('closes an untouched editor on Android’s back key, and asks first about one with changes', async () => {
      const tree = await openPromptEditor();
      expect(backHandlerState.listeners.size).toBe(1);

      renderer.act(() => contentField(tree).props.onChangeText('Unsaved prompt'));
      let claimed: boolean | undefined;
      renderer.act(() => {
        claimed = [...backHandlerState.listeners][0]();
      });
      // The key is the sheet's, and it asks what the Close button asks.
      expect(claimed).toBe(true);
      expect(alertState.alert).toHaveBeenLastCalledWith('Discard item changes?', 'This item has unsaved changes.', expect.any(Array), expect.any(Object));
      expect(contentField(tree).props.value).toBe('Unsaved prompt');
      expect(backHandlerState.listeners.size).toBe(1);

      const buttons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
      await renderer.act(async () => {
        buttons.find((button) => button.text === 'Discard')?.onPress?.();
        await Promise.resolve();
      });
      expect(collectText(tree.root)).not.toContain('Contents stay protected until unlock.');
      // Closed, it gives the key back to the page.
      expect(backHandlerState.listeners.size).toBe(0);
    });

    it('leaves showing the resource it was editing, and takes no press while it does', async () => {
      const tree = await openPromptEditor();
      const surface = () => ancestors(closeButton(tree)).find((node) => node.props.pointerEvents !== undefined);
      expect(surface()?.props.pointerEvents).toBe('auto');
      renderer.act(() => contentField(tree).props.onChangeText('Exact reusable prompt'));

      animatedState.hold = true;
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());
      // Saved: the composer has the card and has dropped the editor's copy
      // and its step. The panel is still on its way out with its fields, or
      // it would fall to the height of its title under its own exit.
      expect(collectText(tree.root)).toContain('2 items and creation references');
      expect(collectText(tree.root)).toContain('Contents stay protected until unlock.');
      expect(contentField(tree).props.value).toBe('Exact reusable prompt');
      expect(findPressableByAccessibilityLabel(tree.root, 'Save item')).toBeTruthy();
      expect(surface()?.props.pointerEvents).toBe('none');

      renderer.act(() => finishAnimations());
      expect(collectText(tree.root)).not.toContain('Contents stay protected until unlock.');
      expect(tree.root.findAll((node) => String(node.type) === 'textinput' && node.props.placeholder === 'This content is revealed only after unlock')).toHaveLength(0);
    });

    it('takes a pull from its title as from its grabber, and leaves a touch-down on its body to the scroll view', async () => {
      type Handler = (...args: unknown[]) => boolean;
      const tree = await openPromptEditor();
      const touch = { nativeEvent: { target: 57 }, stopPropagation: () => undefined };
      // This suite's PanResponder double hands a responder's config back as its
      // handlers, so each view shows which responder it carries.
      const carriesResponder = (node: renderer.ReactTestInstance) => typeof node.props.onStartShouldSetPanResponder === 'function';

      // The title row: taken as it lands, as the grabber's strip is, with no
      // question about where the body is scrolled to. The panel's own drag
      // waits for the body to be at its top: a pull from the title did
      // nothing once the fields had scrolled.
      const titleRow = ancestors(closeButton(tree)).find(carriesResponder)!;
      const titleStart = titleRow.props.onStartShouldSetPanResponder as Handler;
      expect(titleStart(touch, { dy: 0, dx: 0 })).toBe(true);
      expect(titleRow.props.onMoveShouldSetPanResponderCapture).toBeUndefined();

      // The panel: in its own window nothing above it takes an unowned touch,
      // so it waits for the pull. Held from its start, the touch is intercepted
      // from the scroll view inside on Android, and a slow drag that began on
      // a label scrolled nothing.
      const sheetPanel = ancestors(titleRow).find((node) => carriesResponder(node) && node.props.onStartShouldSetPanResponder !== titleStart)!;
      expect(typeof sheetPanel.props.onLayout).toBe('function');
      expect((sheetPanel.props.onStartShouldSetPanResponder as Handler)(touch, { dy: 0, dx: 0 })).toBe(false);
      expect((sheetPanel.props.onMoveShouldSetPanResponder as Handler)(touch, { dy: 12, dx: 0 })).toBe(true);
    });
  });

  it('keeps a legacy title private until the creator explicitly edits it', async () => {
    paramsState.params = { postId: 'post-legacy-resource' };
    postEditState.post = {
      id: 'post-legacy-resource',
      title: 'Legacy resource post',
      description: 'Existing description',
      body: 'Existing story',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/legacy.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: {
        accessMode: 'free',
        summary: 'A compact public summary for the existing package.',
        previewText: 'Includes the reusable prompt and guidance.',
        resources: {
          items: [{
            id: 'legacy-prompt',
            type: 'prompt',
            title: 'Private client launch prompt',
            textContent: 'Protected prompt',
            sortOrder: 0,
          }],
        },
      },
      hasPaidOrders: false,
    };

    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    // One Recipe preview, starting from the summary listings showed first (recipe audit S6).
    expect(findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required').props.value)
      .toBe('A compact public summary for the existing package.');
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Edit Private client launch prompt').props.onPress());
    expect(collectText(tree.root)).toContain('This older title stays private. Editing it shows the new title to everyone before unlocking.');
    // Only the Recipe preview's line: the title it keeps private says nothing of everyone.
    expect(collectText(tree.root).filter((line) => line === 'Everyone sees this before unlocking.')).toHaveLength(1);

    renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Item title, required').props.onChangeText('Reusable launch prompt'));
    expect(collectText(tree.root)).not.toContain('This older title stays private. Editing it shows the new title to everyone before unlocking.');
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());

    const contextHolder: {
      value?: {
        submittedDraft?: {
          resource: {
            cards: Array<{ publicTitleIntent?: string }>;
            summary: string;
            previewText: string;
          };
        };
      };
    } = {};
    renderer.act(() => {
      contextHolder.value = mutationState.options?.onMutate?.('public') as typeof contextHolder.value;
    });
    expect(contextHolder.value?.submittedDraft?.resource.cards[0]?.publicTitleIntent).toBe('explicit');
    expect(contextHolder.value?.submittedDraft?.resource).toMatchObject({
      summary: '',
      previewText: 'A compact public summary for the existing package.',
    });
  });

  it('does not resurrect legacy protected fields after the last hydrated card is removed', async () => {
    paramsState.params = { postId: 'post-remove-last-resource' };
    postEditState.post = {
      id: 'post-remove-last-resource',
      title: 'Legacy resource deletion',
      description: 'Existing description',
      body: 'Existing story',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/legacy.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: {
        accessMode: 'free',
        summary: 'A useful public summary for the legacy resource.',
        previewText: 'Includes a reusable prompt and practical guidance.',
        resources: {
          promptText: 'Old protected prompt that must stay deleted',
          items: [{
            id: 'legacy-delete-prompt',
            type: 'prompt',
            title: 'Private prompt to remove',
            textContent: 'Old protected prompt that must stay deleted',
            sortOrder: 0,
          }],
        },
      },
      hasPaidOrders: false,
    };

    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Remove Private prompt to remove').props.onPress());

    const context = mutationState.options?.onMutate?.('public') as {
      submittedDraft?: PostComposerDraft;
    } | void;
    // Taking the last item leaves the recipe on (removing it is "No recipe",
    // asked about on save); either way the legacy prompt must not come back.
    expect(context?.submittedDraft?.resource).toMatchObject({
      cardAuthoringMode: 'cards',
      accessMode: 'free',
      cards: [],
      promptText: 'Old protected prompt that must stay deleted',
    });
    expect(buildPostResourceBundleInput(context!.submittedDraft!.resource)).toBeNull();
  });

  it('keeps files visible when a hydrated legacy card is primarily text', async () => {
    paramsState.params = { postId: 'post-mixed-resource' };
    postEditState.post = {
      id: 'post-mixed-resource',
      title: 'Mixed legacy resource post',
      description: 'Existing description',
      body: 'Existing story',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/legacy.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: {
        accessMode: 'free',
        previewText: 'Includes a reusable prompt and its supporting archive.',
        resources: {
          sections: [{
            id: 'mixed-card',
            title: 'Mixed resource kit',
            publicTitle: 'Mixed resource kit',
            kind: 'global',
            sortOrder: 0,
          }],
          items: [{
            id: 'mixed-prompt',
            type: 'prompt',
            title: 'Prompt',
            textContent: 'Protected prompt',
            sectionId: 'mixed-card',
            sortOrder: 0,
          }, {
            id: 'mixed-file',
            type: 'source_file',
            title: 'archive.zip',
            storagePath: 'user-123/archive.zip',
            contentType: 'application/zip',
            sectionId: 'mixed-card',
            sortOrder: 1,
          }],
        },
      },
      hasPaidOrders: false,
    };

    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Edit Mixed resource kit').props.onPress());

    expect(collectText(tree.root)).toContain('archive.zip');
    expect(findPressableByAccessibilityLabel(tree.root, 'Remove archive.zip')).toBeTruthy();
  });

  it('uses semantic accessibility names instead of placeholders', async () => {
    paramsState.params = {};
    const tree = await renderScreen();
    expect(findTextInputByAccessibilityLabel(tree.root, 'Title, required')).toBeTruthy();
    expect(findTextInputByAccessibilityLabel(tree.root, 'Story, optional')).toBeTruthy();
    renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
    expect(findTextInputByAccessibilityLabel(tree.root, 'Post text, required')).toBeTruthy();
    renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Title, required').props.onChangeText('Accessible resource post'));
    renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Post text, required').props.onChangeText('A useful public text post with enough detail.'));
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    expect(findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required')).toBeTruthy();
  });

  // In credits, as buyers in the app pay, and what the seller earns in money
  // (recipe audit A-F4, A-F5); never a cash price beside a recipe (App Review 0.1.6).
  it('supports a paid credit price and says what it earns', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Paid recipe').props.onPress());
    const price = findTextInputByPlaceholder(tree.root, '10');
    renderer.act(() => price.props.onChangeText('50'));
    const text = collectText(tree.root);
    expect(text).toContain('Buyers pay 50 credits · You earn ~$0.43 (85%) · Payouts from $100');
    expect(text.join(' ')).not.toMatch(/\$0\.50|tokens/);
  });

  it('shows per-output scope only when multiple proof media exist', async () => {
    paramsState.params = {};
    await uploadManualMedia([
      { uri: 'file:///one.png', fileName: 'one.png', mimeType: 'image/png', fileSize: 100, width: 100, height: 100 },
      { uri: 'file:///two.png', fileName: 'two.png', mimeType: 'image/png', fileSize: 100, width: 100, height: 100 },
    ]);
    const tree = await renderScreen();
    await choosePreparedMedia(tree);
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Two studies'));
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
    expect(collectText(tree.root)).toContain('Applies to');
    expect(collectText(tree.root)).toContain('All outputs');
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Apply to output 2').props.onPress());
    expect(findPressableByAccessibilityLabel(tree.root, 'Apply to output 2').props.accessibilityState.selected).toBe(true);
  });

  it('publishes without forcing a resource package', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Publish public').props.onPress());
    expect(mutationState.mutate).toHaveBeenCalledWith('public');
  });

  it('changes visibility from a compact sheet', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Visibility: Public').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Private').props.onPress());
    expect(findPressableByAccessibilityLabel(tree.root, 'Visibility: Private')).toBeTruthy();
  });

  // A post is public, shared by link or private (owner, 2026-12-02), in the
  // words the web's menu says.
  it('offers Public, Anyone with the link and Private', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Visibility: Public').props.onPress());

    const text = collectText(tree.root);
    expect(text).toContain('In Explore and the feed.');
    expect(text).toContain('Anyone with the link');
    expect(text).toContain('Not in Explore or the feed. People with the link can view and remix it.');
    expect(text).toContain('Only you.');
    expect(text).not.toContain('Unlisted');
  });

  it('shares a new post by link once that is chosen', async () => {
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Visibility: Public').props.onPress());
    renderer.act(() => findPressableByText(tree.root, 'Anyone with the link').props.onPress());

    expect(findPressableByAccessibilityLabel(tree.root, 'Visibility: Link only')).toBeTruthy();
    expect(findPressableByAccessibilityLabel(tree.root, 'Share by link')).toBeTruthy();
  });

  it('opens a post shared by link as one', async () => {
    paramsState.params = { postId: 'post-unlisted' };
    postEditState.post = {
      id: 'post-unlisted',
      title: 'Link-only post',
      description: null,
      body: 'Existing story',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'unlisted',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/unlisted.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: null,
      hasPaidOrders: false,
    };
    const tree = await renderScreen();
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

    expect(findPressableByAccessibilityLabel(tree.root, 'Visibility: Link only')).toBeTruthy();
    expect(collectText(tree.root)).not.toContain('Unlisted');
  });

  // An edited post's media with no original name is named by its id, which the card showed: a UUID, or
  // "<post id>:cover" for a post older than its media rows (review of the redundant-UI leftovers).
  it('names an edited post’s media by kind where it has no file name', async () => {
    paramsState.params = { postId: 'post-legacy' };
    postEditState.post = {
      id: 'post-legacy',
      title: 'Legacy post',
      description: null,
      body: 'Existing story',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/legacy.png',
      mediaKind: 'image',
      mediaItems: [
        { id: 'post-legacy:cover', mediaKey: 'cover', url: 'https://cdn.example.com/legacy.png', previewUrl: null, originalName: null, contentType: 'image/png', mediaKind: 'image' },
        { id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301', mediaKey: 'row-2', url: 'https://cdn.example.com/clip.mp4', previewUrl: null, originalName: null, contentType: 'video/mp4', mediaKind: 'video' },
        { id: 'row-3', mediaKey: 'row-3', url: 'https://cdn.example.com/street.png', previewUrl: null, originalName: 'Street.png', contentType: 'image/png', mediaKind: 'image' },
      ],
      resourceBundleInput: null,
      hasPaidOrders: false,
    };
    const tree = await renderScreen();

    const cardLines = (label: string) => collectText(tree.root.findAll((node) => (
      node.props.accessibilityLabel === label && typeof node.props.accessibilityValue?.text === 'string'
    ))[0]);
    expect(cardLines('Cover')).toEqual(['Cover', 'Image']);
    expect(cardLines('Media 2')).toEqual(['Media 2', 'Video']);
    expect(cardLines('Media 3')).toEqual(['Media 3', 'Street.png']);
  });

  it('restores a draft saved as shared by link as one', async () => {
    paramsState.params = {};
    storageState.values.set('magicbooklet.post.drafts.v1', JSON.stringify({
      'user-123:new': {
        draft: {
          ...getDefaultPostComposerDraft(),
          mode: 'text',
          title: 'Saved before the update',
          contentText: 'A note kept on this device.',
          visibility: 'unlisted',
        },
        step: 'details',
        updatedAt: new Date().toISOString(),
      },
    }));
    const tree = await renderScreen();
    expect(collectText(tree.root)).toContain('Draft restored');
    renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

    expect(findPressableByAccessibilityLabel(tree.root, 'Visibility: Link only')).toBeTruthy();
    expect(findPressableByAccessibilityLabel(tree.root, 'Share by link')).toBeTruthy();
  });

  it('routes a successful post back to the profile Posts tab', async () => {
    paramsState.params = {};
    await renderScreen();
    renderer.act(() => mutationState.options?.onSuccess?.({ postId: 'post-123' }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // `published` is what earns the notifications offer on the profile.
    expect(routerState.replace).toHaveBeenCalledWith({ pathname: '/(tabs)/profile', params: { tab: 'posts', postId: 'post-123', published: '1' } });
  });

  // An edit refreshed Your Sales and a new post did not, so a listing made in
  // the composer was missing from it.
  it('refreshes Your Sales after a new post', async () => {
    paramsState.params = {};
    await renderScreen();
    queryClientState.invalidateQueries.mockClear();
    renderer.act(() => mutationState.options?.onSuccess?.({ postId: 'post-123' }));
    // The composer leaves on the next tick; waiting keeps that out of the next test.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(queryClientState.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['seller-dashboard-posts', 'user-123'] });
  });

  describe('after saving an edit', () => {
    const editedPost = {
      id: 'post-edit-1',
      title: 'Existing post',
      description: null,
      body: 'Existing story',
      postFormat: 'mixed',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/existing.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: null,
      hasPaidOrders: false,
    };

    async function saveEdit(canGoBack: boolean) {
      paramsState.params = { postId: 'post-edit-1' };
      postEditState.post = editedPost;
      routerState.canGoBack.mockReturnValue(canGoBack);
      await renderScreen();
      renderer.act(() => mutationState.options?.onSuccess?.({ postId: 'post-edit-1' }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    // Opened from the viewer, the post page or the seller dashboard, an edit
    // used to land on the profile like a new post, offer included.
    it('returns to the screen that opened the editor, refreshed', async () => {
      await saveEdit(true);

      expect(routerState.back).toHaveBeenCalledTimes(1);
      expect(routerState.replace).not.toHaveBeenCalled();
      expect(queryClientState.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['immersive-preview-source'] });
      expect(queryClientState.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['showcase-post', 'post-edit-1'] });
      expect(queryClientState.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['owner-text-post', 'post-edit-1'] });
      expect(queryClientState.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['seller-dashboard-posts', 'user-123'] });
      // The post page's recipe is kept for a minute, and showed the price and
      // cards from before the save on the way back.
      expect(queryClientState.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['post-resource-bundle', 'post-edit-1'] });
      // Reopening the editor from there must not prefill from the copy loaded
      // before the save.
      expect(queryOptionsState.options.find((options) => options.queryKey[0] === 'post-edit')?.gcTime).toBe(0);
    });

    it('lands on the profile without the publish offer when nothing is behind it', async () => {
      await saveEdit(false);

      expect(routerState.back).not.toHaveBeenCalled();
      expect(routerState.replace).toHaveBeenCalledWith({ pathname: '/(tabs)/profile', params: { tab: 'posts', postId: 'post-edit-1' } });
    });
  });

  // The web editor shows a post's Explore description apart from its body;
  // reading it into the Story turned a media post mixed on its first save here.
  it('loads the Story from the body alone and carries a web description through unchanged', async () => {
    paramsState.params = { postId: 'post-web' };
    postEditState.post = {
      id: 'post-web',
      title: 'Web post',
      description: 'Explore copy from the web',
      body: '',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/web.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: null,
      hasPaidOrders: false,
    };

    const tree = await renderScreen();
    expect(findTextInputByAccessibilityLabel(tree.root, 'Story, optional').props.value).toBe('');

    let context: { submittedDraft?: PostComposerDraft } | void = undefined;
    renderer.act(() => {
      context = mutationState.options?.onMutate?.('public') as typeof context;
    });
    expect((context as { submittedDraft?: PostComposerDraft } | undefined)?.submittedDraft).toMatchObject({
      caption: '',
      description: 'Explore copy from the web',
    });
  });

  describe('title prefill from a creation', () => {
    // Typing a title was the step people stopped at. The prompt may suggest it
    // unless a paid recipe sells it; a free recipe hands it to anyone with one
    // tap, so it keeps the prompt's title (owner, 2026-10-29). The view model's
    // suite covers the swap a paid recipe makes.
    it('starts from a title suggested by the prompt, says so, and keeps it with a free recipe', async () => {
      generationState.item = { ...generationItem, title: null };
      const tree = await renderScreen();
      expect(findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.value).toBe('Exact glossy product prompt');
      expect(collectText(tree.root)).toContain('Suggested from your prompt. Edit it if you like.');

      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
      let context: { submittedDraft?: PostComposerDraft } | void = undefined;
      renderer.act(() => {
        context = mutationState.options?.onMutate?.('public') as typeof context;
      });
      expect((context as { submittedDraft?: PostComposerDraft } | undefined)?.submittedDraft?.title).toBe('Exact glossy product prompt');
    });

    it('keeps a typed title when a recipe is turned on', async () => {
      generationState.item = { ...generationItem, title: null };
      const tree = await renderScreen();
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Glossy hero shot'));
      expect(collectText(tree.root)).not.toContain('Suggested from your prompt. Edit it if you like.');

      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());
      let context: { submittedDraft?: PostComposerDraft } | void = undefined;
      renderer.act(() => {
        context = mutationState.options?.onMutate?.('public') as typeof context;
      });
      expect((context as { submittedDraft?: PostComposerDraft } | undefined)?.submittedDraft?.title).toBe('Glossy hero shot');
    });

    it('takes the template title when the creation has none', async () => {
      generationState.item = {
        ...generationItem,
        title: null,
        origin: 'template',
        template: { runId: 'run-1', templateId: 'template-1', templateTitle: 'Ghost rider' },
      };
      const tree = await renderScreen();
      expect(findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.value).toBe('Ghost rider');
    });

    it('takes the creation’s own title first', async () => {
      const tree = await renderScreen();
      expect(findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.value).toBe('Hero product image');
    });

    // An edit's title is the post's own, even when it reads as the suggestion would.
    it('calls nothing a suggestion on an edit', async () => {
      generationState.item = { ...generationItem, title: null };
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = {
        id: 'post-from-creation',
        title: 'Exact glossy product prompt',
        description: null,
        body: '',
        postFormat: 'media',
        generationId: 'gen-1',
        category: 'image',
        visibility: 'public',
        sourceTool: 'Magic Booklet',
        sourceToolSlug: 'magicbooklet',
        mediaUrl: 'https://cdn.example.com/output.png',
        mediaKind: 'image',
        mediaItems: [],
        resourceBundleInput: null,
        hasPaidOrders: false,
      };
      const tree = await renderScreen();
      expect(findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.value).toBe('Exact glossy product prompt');
      expect(collectText(tree.root)).not.toContain('Suggested from your prompt. Edit it if you like.');
    });
  });

  // A creation's Made with is locked to the row publishing stores: the app,
  // then the creation's model by the name its post shows, or none for a
  // template result, whose model is its author's (`template-workflow`). It
  // printed the raw id while publishing, and the catalog's lowercase name of
  // the app on an edit.
  describe('a creation’s locked Made with', () => {
    const madeWithSummary = (tree: renderer.ReactTestRenderer) => (
      collectText(findPressableByAccessibilityLabel(tree.root, 'Made with')).at(-1)
    );

    it('names the creation’s model as its post does', async () => {
      generationState.item = { ...generationItem, model: 'nano-banana-pro' };
      const tree = await renderScreen();
      expect(madeWithSummary(tree)).toBe('Magic Booklet · Nano Banana Pro');
      // The creation's card above it names the model the same way.
      expect(collectText(tree.root)).toContain('Created in Magic Booklet with Nano Banana Pro.');
    });

    it('names no model for a template result', async () => {
      generationState.item = { ...generationItem, model: 'template-workflow' };
      const tree = await renderScreen();
      expect(madeWithSummary(tree)).toBe('Magic Booklet');
      expect(collectText(tree.root)).toContain('Created in Magic Booklet.');
      expect(collectText(tree.root).join('\n')).not.toContain('template-workflow');
    });

    it('names a newer model the app’s first tables left out', async () => {
      generationState.item = { ...generationItem, model: 'pixverse-v6' };
      const tree = await renderScreen();
      expect(madeWithSummary(tree)).toBe('Magic Booklet · PixVerse V6');
    });

    // The creator's publish card (two-pane windows) hands its draft to the composer through
    // "More options": the composer opens on it, and it is the card's typing either way out.
    describe('a draft handed over from the creator’s publish card', () => {
      const DRAFTS_KEY = 'magicbooklet.post.drafts.v1';
      const kept = () => JSON.parse(storageState.values.get(DRAFTS_KEY) ?? '{}')['user-123:generation:gen-1'] as
        { draft: { title: string }; step: string } | undefined;
      const stopsBack = () => preventRemoveState.calls.at(-1)?.prevent;
      const pause = (ms: number) => renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
      const openHandedOver = async () => {
        paramsState.params = { generationId: 'gen-1', from: 'creator-card' };
        storageState.values.set(DRAFTS_KEY, JSON.stringify({
          'user-123:generation:gen-1': {
            draft: { ...startCreationCardDraft(generationItem as unknown as GenerationListItem), title: 'Typed on the card' },
            step: 'details',
            updatedAt: new Date().toISOString(),
          },
        }));
        const tree = await renderScreen();
        await pause(0);
        return tree;
      };
      const title = (tree: renderer.ReactTestRenderer) => findTextInputByPlaceholder(tree.root, 'What is this creation about?');

      it('opens on it with nothing to leave behind: Back asks no question and the draft stays kept', async () => {
        const tree = await openHandedOver();

        expect(title(tree).props.value).toBe('Typed on the card');
        expect(collectText(tree.root)).not.toContain('Draft restored');
        expect(stopsBack()).toBe(false);
        // Past the composer's own save, a moment after it opened.
        await pause(700);
        expect(stopsBack()).toBe(false);
        expect(kept()?.draft.title).toBe('Typed on the card');
      });

      it('asks before leaving a change made here, and Discard keeps what was typed on the card', async () => {
        const tree = await openHandedOver();
        renderer.act(() => title(tree).props.onChangeText('Changed in the composer'));
        expect(stopsBack()).toBe(true);
        await pause(700);
        expect(kept()?.draft.title).toBe('Changed in the composer');

        alertState.alert.mockClear();
        navigationState.dispatchSync.mockClear();
        // The shared guard (`lib/leave-guard.ts`) asks once the router's events for the action are in.
        await renderer.act(async () => {
          preventRemoveState.calls.at(-1)!.ask({ data: { action: { type: 'GO_BACK' } } });
          await pause(0);
        });
        expect(alertState.alert).toHaveBeenLastCalledWith('Leave this post?', undefined, expect.any(Array));
        const buttons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === 'Discard changes')?.onPress?.();
          await new Promise((resolve) => setTimeout(resolve, 10));
        });

        expect(navigationState.dispatchSync).toHaveBeenCalledWith(expect.objectContaining({ type: 'GO_BACK' }));
        expect(kept()?.draft.title).toBe('Typed on the card');
        // Nothing the composer still had waiting writes its change back.
        await pause(700);
        expect(kept()?.draft.title).toBe('Typed on the card');
      });

      it('keeps a change made here when the leave sheet is answered Save draft', async () => {
        const tree = await openHandedOver();
        renderer.act(() => title(tree).props.onChangeText('Changed in the composer'));

        alertState.alert.mockClear();
        // The shared guard (`lib/leave-guard.ts`) asks once the router's events for the action are in.
        await renderer.act(async () => {
          preventRemoveState.calls.at(-1)!.ask({ data: { action: { type: 'GO_BACK' } } });
          await pause(0);
        });
        const buttons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === 'Save draft')?.onPress?.();
          await new Promise((resolve) => setTimeout(resolve, 10));
        });
        expect(kept()?.draft.title).toBe('Changed in the composer');
      });
    });

    it('takes the creation’s row over the one a draft kept by an older build holds', async () => {
      generationState.item = { ...generationItem, model: 'nano-banana-pro' };
      storageState.values.set('magicbooklet.post.drafts.v1', JSON.stringify({
        'user-123:generation:gen-1': {
          draft: {
            ...getDefaultPostComposerDraft(),
            mode: 'creation',
            selectedGenerationId: 'gen-1',
            title: 'Kept before the update',
            madeWithRows: [{
              id: 'mw-generation',
              toolLabel: 'Magic Booklet',
              toolSlug: 'magicbooklet',
              modelLabel: 'nano-banana-pro',
              modelSlug: 'nano-banana-pro',
              createTool: false,
              createModel: false,
            }],
          },
          step: 'details',
          updatedAt: new Date().toISOString(),
        },
      }));
      const tree = await renderScreen();
      expect(collectText(tree.root)).toContain('Draft restored');
      expect(findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.value).toBe('Kept before the update');
      expect(madeWithSummary(tree)).toBe('Magic Booklet · Nano Banana Pro');
    });

    it('reads the same on an edit of the published post', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = {
        id: 'post-from-creation',
        title: 'Hero product image',
        description: null,
        body: '',
        postFormat: 'media',
        generationId: 'gen-1',
        category: 'image',
        visibility: 'public',
        sourceTool: 'magicbooklet',
        sourceToolSlug: 'magicbooklet',
        // As the owner read gives it: the catalog names the app in lower case.
        sourceTools: [{ toolLabel: 'magicbooklet', toolSlug: 'magicbooklet', modelLabel: 'Nano Banana Pro', modelSlug: 'nano-banana-pro' }],
        mediaUrl: 'https://cdn.example.com/output.png',
        mediaKind: 'image',
        mediaItems: [],
        resourceBundleInput: null,
        hasPaidOrders: false,
      };
      const tree = await renderScreen();
      expect(madeWithSummary(tree)).toBe('Magic Booklet · Nano Banana Pro');
    });
  });

  // The category used to follow only the first media added; a reorder kept it,
  // and the create route refused the mismatch with a message about a control
  // this app does not have.
  it('files a new post under its cover after a video is moved first', async () => {
    paramsState.params = {};
    await uploadManualMedia([
      { uri: 'file:///still.png', fileName: 'still.png', mimeType: 'image/png', fileSize: 1024, width: 1024, height: 1024 },
      { uri: 'file:///clip.mp4', fileName: 'clip.mp4', mimeType: 'video/mp4', type: 'video', fileSize: 4096, duration: 8000, width: 1080, height: 1920 },
    ] as never);
    const tree = await renderScreen();
    await choosePreparedMedia(tree);

    // A card is named by its label and placed by its value.
    const videoCard = tree.root.findAll((node) => node.props.accessibilityLabel === 'Media 2' && node.props.accessibilityValue?.text === '2 of 2')[0];
    renderer.act(() => videoCard.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    expect(tree.root.findAll((node) => String(node.type) === 'text' && node.props.children === 'clip.mp4')).toHaveLength(1);
    expect(tree.root.findAll((node) => node.props.accessibilityLabel === 'Cover' && node.props.accessibilityValue?.text === '1 of 2').length).toBeGreaterThan(0);
    renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Mixed gallery'));

    authState.api.createPost.mockResolvedValueOnce({ postId: 'post-mixed' });
    await renderer.act(async () => {
      await mutationState.options?.mutationFn?.('public');
    });

    const formData = authState.api.createPost.mock.calls.at(-1)?.[0] as unknown as FormData;
    expect(formData.get('category')).toBe('video');
    expect(JSON.parse(String(formData.get('mediaItems'))).map((item: { originalName: string }) => item.originalName))
      .toEqual(['clip.mp4', 'still.png']);
  });

  // Android's system photo picker hands a picture over under its media id, and a card's second line read
  // "1000333161.jpg" (redundant-UI audit, 2026-10-21). The file's name still goes to the server as it was.
  it('names a card by its kind where its file name says nothing', async () => {
    paramsState.params = {};
    await uploadManualMedia([
      { uri: 'file:///1000333161.jpg', fileName: '1000333161.jpg', mimeType: 'image/jpeg', fileSize: 1024, width: 1024, height: 1024 },
      { uri: 'file:///1000333162.mp4', fileName: '1000333162.mp4', mimeType: 'video/mp4', type: 'video', fileSize: 4096, duration: 8000, width: 1080, height: 1920 },
      { uri: 'file:///still.png', fileName: 'still.png', mimeType: 'image/png', fileSize: 1024, width: 1024, height: 1024 },
    ] as never);
    const tree = await renderScreen();
    await choosePreparedMedia(tree);

    const cardLines = (label: string) => collectText(tree.root.findAll((node) => (
      node.props.accessibilityLabel === label && typeof node.props.accessibilityValue?.text === 'string'
    ))[0]);
    expect(cardLines('Cover')).toEqual(['Cover', 'Image']);
    expect(cardLines('Media 2')).toEqual(['Media 2', 'Video']);
    expect(cardLines('Media 3')).toEqual(['Media 3', 'still.png']);

    renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Picker names'));
    authState.api.createPost.mockResolvedValueOnce({ postId: 'post-picker-names' });
    await renderer.act(async () => {
      await mutationState.options?.mutationFn?.('public');
    });
    const formData = authState.api.createPost.mock.calls.at(-1)?.[0] as unknown as FormData;
    expect(JSON.parse(String(formData.get('mediaItems'))).map((item: { originalName: string }) => item.originalName))
      .toEqual(['1000333161.jpg', '1000333162.mp4', 'still.png']);
  });

  describe('media the post cannot take', () => {
    const MB = 1024 * 1024;

    it('refuses an oversized video before uploading any of it', async () => {
      paramsState.params = {};
      await uploadManualMedia([
        { uri: 'file:///long.mp4', fileName: 'long.mp4', mimeType: 'video/mp4', type: 'video', fileSize: 300 * MB, duration: 60_000, width: 1080, height: 1920 },
        { uri: 'file:///still.png', fileName: 'still.png', mimeType: 'image/png', fileSize: 1024, width: 1024, height: 1024 },
      ] as never);
      const tree = await renderScreen();
      await choosePreparedMedia(tree);

      expect(vi.mocked(uploadPickedMedia).mock.calls.map(([uri]) => uri)).toEqual(['file:///still.png']);
      const text = collectText(tree.root);
      expect(text).toContain('Video too large');
      expect(text).toContain('Videos must be 250 MB or smaller.');
      expect(text).toContain('still.png');
    });

    function pickWithOneFailure() {
      vi.mocked(pickMediaList).mockResolvedValueOnce([
        { uri: 'file:///still.png', fileName: 'still.png', mimeType: 'image/png', fileSize: 1024, width: 1024, height: 1024 },
        { uri: 'file:///broken.png', fileName: 'broken.png', mimeType: 'image/png', fileSize: 2048, width: 1024, height: 1024 },
      ] as never);
      vi.mocked(uploadPickedMedia).mockImplementation(async (uri, options) => {
        if (uri === 'file:///broken.png') throw new Error('The connection was lost.');
        return {
          signedUrl: uri,
          storagePath: `uploads/${options?.fileName ?? 'media.png'}`,
          mimeType: 'image/png',
          fileName: options?.fileName ?? 'media.png',
          kind: 'image',
          durationSeconds: null,
          sizeBytes: options?.sizeBytes ?? null,
        };
      });
    }

    // Publish stayed off while a failed upload waited for a retry, and some
    // failures never pass on a retry: the only escape was the picker.
    it('offers Remove failed beside Retry, which lets Publish go', async () => {
      paramsState.params = {};
      pickWithOneFailure();
      const tree = await renderScreen();
      await choosePreparedMedia(tree);
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Kept still'));
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(findPressableByAccessibilityLabel(tree.root, 'Retry 1 media upload')).toBeTruthy();
      expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(true);

      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Remove failed').props.onPress());

      expect(tree.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Retry 1 media upload')).toHaveLength(0);
      expect(tree.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Remove failed')).toHaveLength(0);
      expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(false);
      // What did upload is still the post's.
      const context = mutationState.options?.onMutate?.('public') as { submittedDraft?: PostComposerDraft } | void;
      expect(context?.submittedDraft?.mediaItems.map((item) => item.name)).toEqual(['still.png']);
    });

    it('clears the failure notice along with the failed media', async () => {
      paramsState.params = {};
      pickWithOneFailure();
      const tree = await renderScreen();
      await choosePreparedMedia(tree);
      expect(collectText(tree.root)).toContain('1 media upload failed');

      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Remove failed').props.onPress());
      expect(collectText(tree.root)).not.toContain('1 media upload failed');
    });
  });

  it('caps a made-with tool or model name at the server’s 80 characters', async () => {
    paramsState.params = {};
    const tree = await renderScreen();
    renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Made with').props.onPress());
    expect(findTextInputByPlaceholder(tree.root, 'Choose or search tool').props.maxLength).toBe(80);
    expect(findTextInputByPlaceholder(tree.root, 'Any model').props.maxLength).toBe(80);
  });

  describe('publish then share', () => {
    // Reached by tapping Share on something not yet public. Publishing is the
    // real action and the share sheet follows it, so a shared link always points
    // at a post that exists rather than at a raw storage file or nothing at all.
    async function publishWithShareIntent(response: Record<string, unknown>) {
      paramsState.params = { shareAfterPublish: '1' };
      await renderScreen();
      renderer.act(() => mutationState.options?.onSuccess?.(response as { postId?: string | null }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    it('opens the share sheet, records the share, then navigates', async () => {
      await publishWithShareIntent({ postId: 'post-123', visibility: 'public' });

      // iOS: the post's link alone, once.
      expect(shareState.share).toHaveBeenCalledWith({
        url: 'https://magicbooklet.com/showcase/post-123?s=my-creations',
      });
      expect(authState.api.shareShowcasePost).toHaveBeenCalledWith('post-123', { sourceSurface: 'my-creations' });
      expect(routerState.replace).toHaveBeenCalledWith({
        pathname: '/(tabs)/profile',
        params: { tab: 'posts', postId: 'post-123', published: '1' },
      });
    });

    it('skips the share when the post did not end up public', async () => {
      await publishWithShareIntent({ postId: 'post-124', visibility: 'private' });

      expect(shareState.share).not.toHaveBeenCalled();
      expect(routerState.replace).toHaveBeenCalled();
    });

    // Saved as "Anyone with the link" from the composer Share opened: the link is what Share was
    // for, so the sheet opens on it. Its visits are counted on public posts only, so none is sent.
    it('shares the link of a post saved as link only, and records no share visit', async () => {
      await publishWithShareIntent({ postId: 'post-127', visibility: 'unlisted' });

      expect(shareState.share).toHaveBeenCalledWith({
        url: 'https://magicbooklet.com/showcase/post-127?s=my-creations',
      });
      expect(authState.api.shareShowcasePost).not.toHaveBeenCalled();
      expect(routerState.replace).toHaveBeenCalled();
    });

    it('records nothing when the viewer dismisses the sheet, but still navigates', async () => {
      shareState.share.mockResolvedValueOnce({ action: 'dismissedAction' });
      await publishWithShareIntent({ postId: 'post-125', visibility: 'public' });

      expect(authState.api.shareShowcasePost).not.toHaveBeenCalled();
      expect(routerState.replace).toHaveBeenCalled();
    });

    it('still navigates when the share sheet cannot open', async () => {
      // Publishing already succeeded; a share failure must never strand the
      // creator on the composer as though the post had not gone out.
      shareState.share.mockRejectedValueOnce(new Error('no share sheet'));
      await publishWithShareIntent({ postId: 'post-126', visibility: 'public' });

      expect(routerState.replace).toHaveBeenCalledWith({
        pathname: '/(tabs)/profile',
        params: { tab: 'posts', postId: 'post-126', published: '1' },
      });
    });

    // Share on a post that is not public yet opens it in the editor; once it is
    // public and shared, the person is put back where they tapped Share.
    it('returns to the screen it was opened from after making a post public and sharing it', async () => {
      paramsState.params = { postId: 'post-private', shareAfterPublish: '1' };
      postEditState.post = {
        id: 'post-private',
        title: 'Private post',
        description: null,
        body: '',
        postFormat: 'media',
        generationId: null,
        category: 'image',
        visibility: 'private',
        sourceTool: 'Manual',
        sourceToolSlug: 'manual',
        mediaUrl: 'https://cdn.example.com/private.png',
        mediaKind: 'image',
        mediaItems: [],
        resourceBundleInput: null,
        hasPaidOrders: false,
      };
      routerState.canGoBack.mockReturnValue(true);
      await renderScreen();
      renderer.act(() => mutationState.options?.onSuccess?.({ postId: 'post-private', visibility: 'public' } as { postId?: string | null }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(shareState.share).toHaveBeenCalledWith(expect.objectContaining({
        url: 'https://magicbooklet.com/showcase/post-private?s=my-creations',
      }));
      expect(routerState.back).toHaveBeenCalledTimes(1);
      expect(routerState.replace).not.toHaveBeenCalled();
    });

    it('does not share when the composer was not opened with a share intent', async () => {
      paramsState.params = {};
      await renderScreen();
      renderer.act(() => mutationState.options?.onSuccess?.({ postId: 'post-127', visibility: 'public' } as { postId?: string | null }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(shareState.share).not.toHaveBeenCalled();
    });
  });

  // A new account has the placeholder handle and no name, which the server
  // refuses a public post for once the media is up. Step 2 asks for both,
  // filled in from the sign-in, and Publish public saves them first.
  describe('a name and handle on step 2 of a public post', () => {
    const placeholderProfile = { id: 'user-123', username: 'creator-a1b2c3d4', displayName: null };
    const publishPublic = (tree: renderer.ReactTestRenderer) => findPressableByAccessibilityLabel(tree.root, 'Publish public');
    // The server's answer to a handle claimed since it was checked.
    const takenAtSave = () => new ApiError('That username is already taken.', 409, {
      error: 'That username is already taken.',
      fieldErrors: { username: 'That username is already taken.' },
    });
    // The line drawing a text, with what a screen reader is told about it.
    const lineSaying = (tree: renderer.ReactTestRenderer, text: string) => tree.root
      .find((node) => String(node.type) === 'text' && node.props.children === text).props;
    // The scroll view, and where each of the card's fields sits in the scroll
    // content, by test id: what `measureLayout` answers.
    const stepTwoNodes = (scrollTo: ReturnType<typeof vi.fn>, fieldTops: Record<string, number> = {}) => (element: React.ReactElement) => {
      if (element.type === 'scrollview') return { scrollTo };
      const testID = (element.props as { testID?: unknown }).testID;
      if (typeof testID !== 'string' || !(testID in fieldTops)) return null;
      return {
        measureLayout: (relativeTo: unknown, onSuccess: (x: number, y: number, width: number, height: number) => void) => {
          onSuccess(0, relativeTo === scrollContentState.content ? fieldTops[testID] : Number.NaN, 354, 96);
        },
      };
    };

    it('starts from the sign-in, waits for both, then saves them before publishing', async () => {
      profileState.profile = placeholderProfile;
      authState.user.user_metadata = { full_name: 'Maya K' };
      const order: string[] = [];
      authState.api.updateProfile.mockImplementation(async (body: Record<string, unknown>) => {
        order.push('profile');
        return { ...placeholderProfile, ...body };
      });
      mutationState.mutate.mockImplementation(() => order.push('publish'));
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('Your name and handle');
      expect(findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.value).toBe('Maya K');
      expect(findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.value).toBe('maya-k');
      expect(publishPublic(tree).props.disabled).toBe(false);

      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText(''));
      expect(collectText(tree.root)).toContain('Add your name and handle to publish publicly.');
      expect(collectText(tree.root)).toContain('Add a display name for your public profile.');
      expect(publishPublic(tree).props.disabled).toBe(true);

      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText('Maya K'));
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('@Maya.K'));
      expect(findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.value).toBe('mayak');
      await renderer.act(async () => {
        publishPublic(tree).props.onPress();
      });

      expect(authState.api.updateProfile).toHaveBeenCalledWith({ username: 'mayak', displayName: 'Maya K' });
      expect(mutationState.mutate).toHaveBeenCalledWith('public');
      expect(order).toEqual(['profile', 'publish']);
      // Merged into the shared profile entry, whose stats the save's answer lacks.
      const [key, update] = queryClientState.setQueryData.mock.calls.at(-1) as [unknown, (cached: unknown) => unknown];
      expect(key).toEqual(['profile', 'user-123']);
      expect(update({ ...placeholderProfile, stats: { posts: 3 } }))
        .toEqual({ ...placeholderProfile, username: 'mayak', displayName: 'Maya K', stats: { posts: 3 } });
      // As Edit profile does: the welcome card and the account's profile are read again.
      expect(welcomeCreditsState.invalidate).toHaveBeenCalledWith(queryClientState);
      expect(authState.refreshProfile).toHaveBeenCalledTimes(1);
    });

    // A profile finished elsewhere since the screen read it keeps its own name and handle.
    it('saves nothing over a profile finished meanwhile, and publishes', async () => {
      profileState.profile = placeholderProfile;
      const finished = { ...placeholderProfile, username: 'maya', displayName: 'Maya' };
      authState.api.getProfile.mockResolvedValue(finished);
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      await renderer.act(async () => {
        publishPublic(tree).props.onPress();
      });

      expect(authState.api.updateProfile).not.toHaveBeenCalled();
      expect(mutationState.mutate).toHaveBeenCalledWith('public');
      const [, update] = queryClientState.setQueryData.mock.calls.at(-1) as [unknown, (cached: unknown) => unknown];
      expect(update(placeholderProfile)).toEqual(finished);
    });

    it('says a taken handle under the handle alone, brings the field into view and publishes nothing', async () => {
      profileState.profile = placeholderProfile;
      authState.api.updateProfile.mockRejectedValue(takenAtSave());
      const scrollTo = vi.fn();
      const tree = await renderScreen({
        createNodeMock: stepTwoNodes(scrollTo, { 'public-identity-display-name': 190, 'public-identity-username': 286 }),
      });
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText('Maya K'));
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya'));
      scrollTo.mockClear();
      await renderer.act(async () => {
        publishPublic(tree).props.onPress();
      });

      const text = collectText(tree.root);
      expect(text).not.toContain('Your name and handle were not saved');
      expect(text.filter((line) => line === 'That username is already taken.')).toHaveLength(1);
      // No banner announces it now: the handle's own line does, a polite live
      // region whose hint the verdict replaces, as Edit profile's line is.
      expect(lineSaying(tree, 'That username is already taken.'))
        .toMatchObject({ accessibilityRole: 'alert', accessibilityLiveRegion: 'polite' });
      expect(mutationState.mutate).not.toHaveBeenCalled();
      // Publish is in the footer and the creator may be at a price far down
      // step 2, or typing with the keyboard up: the handle's top comes to where
      // the page's first block rests, its verdict under it.
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 278, animated: true });
    });

    it('says a refused display name under that field alone, and brings it into view', async () => {
      profileState.profile = placeholderProfile;
      authState.api.updateProfile.mockRejectedValue(new ApiError('Please fix the highlighted fields.', 400, {
        error: 'Please fix the highlighted fields.',
        fieldErrors: { displayName: 'Display name must be 60 characters or fewer.' },
      }));
      const scrollTo = vi.fn();
      const tree = await renderScreen({
        createNodeMock: stepTwoNodes(scrollTo, { 'public-identity-display-name': 190, 'public-identity-username': 286 }),
      });
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText('Maya K'));
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya-k'));
      await renderer.act(async () => {
        publishPublic(tree).props.onPress();
      });

      const text = collectText(tree.root);
      expect(text).not.toContain('Your name and handle were not saved');
      expect(text.filter((line) => line === 'Display name must be 60 characters or fewer.')).toHaveLength(1);
      expect(lineSaying(tree, 'Display name must be 60 characters or fewer.'))
        .toMatchObject({ accessibilityRole: 'alert', accessibilityLiveRegion: 'polite' });
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 182, animated: true });

      // Typing in the field takes the verdict away with it.
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText('Maya'));
      expect(collectText(tree.root)).not.toContain('Display name must be 60 characters or fewer.');
    });

    // What no field can hold stays in the banner, at the top of step 2.
    it('says a save that failed offline in the banner and brings the banner into view', async () => {
      profileState.profile = placeholderProfile;
      authState.api.updateProfile.mockRejectedValue(
        new ApiError('Network request failed. Please check your connection and try again.', 0, { url: 'https://api.example/profile' }),
      );
      const scrollTo = vi.fn();
      const tree = await renderScreen({
        createNodeMock: stepTwoNodes(scrollTo, { 'public-identity-display-name': 190, 'public-identity-username': 286 }),
      });
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText('Maya K'));
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya-k'));
      await renderer.act(async () => {
        publishPublic(tree).props.onPress();
      });

      const text = collectText(tree.root);
      expect(text).toContain('Your name and handle were not saved');
      expect(text).toContain('Your name and handle could not be saved. Check your connection and try again.');
      expect(mutationState.mutate).not.toHaveBeenCalled();
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true });
    });

    // The banner above the card repeated the save's verdict on the handle and
    // kept it: once the creator typed another handle, which the card's live
    // check called available, the banner still said the old one was taken.
    it('says nothing is taken once the refused handle is changed to one the check calls available', async () => {
      profileState.profile = placeholderProfile;
      authState.user.user_metadata = { full_name: 'Maya K' };
      authState.api.validateProfile.mockImplementation(async () => ({ ok: true }));
      authState.api.updateProfile.mockRejectedValue(takenAtSave());
      const tree = await renderScreen({
        createNodeMock: stepTwoNodes(vi.fn(), { 'public-identity-display-name': 190, 'public-identity-username': 286 }),
      });
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      // From the first keystroke, so no check of a handle typed here outlives the case.
      vi.useFakeTimers();
      try {
        renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya'));
        await renderer.act(async () => {
          publishPublic(tree).props.onPress();
        });
        expect(collectText(tree.root)).toContain('That username is already taken.');

        renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya-k2'));
        await renderer.act(async () => {
          vi.advanceTimersByTime(400);
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(authState.api.validateProfile).toHaveBeenLastCalledWith({ username: 'maya-k2', displayName: 'Maya K' });
        const text = collectText(tree.root);
        expect(text).toContain('This handle is available.');
        expect(text).not.toContain('That username is already taken.');
        expect(text).not.toContain('Your name and handle were not saved');
      } finally {
        vi.useRealTimers();
      }
    });

    // Back to step 1 stays open while the save is out, and step 1 draws no
    // card: a field's verdict that lands there has only the banner to hold it.
    it('says a refusal that lands after going back to step 1 in the banner, and on the field once back', async () => {
      profileState.profile = placeholderProfile;
      let refuseSave: (error: unknown) => void = () => undefined;
      authState.api.updateProfile.mockImplementation(() => new Promise((_resolve, reject) => {
        refuseSave = reject;
      }));
      const scrollTo = vi.fn();
      const tree = await renderScreen({
        createNodeMock: stepTwoNodes(scrollTo, { 'public-identity-display-name': 190, 'public-identity-username': 286 }),
      });
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Display name, required').props.onChangeText('Maya K'));
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya'));
      await renderer.act(async () => {
        publishPublic(tree).props.onPress();
      });
      expect(authState.api.updateProfile).toHaveBeenCalledTimes(1);
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Back to post details').props.onPress());
      scrollTo.mockClear();
      await renderer.act(async () => {
        refuseSave(takenAtSave());
      });

      let text = collectText(tree.root);
      expect(text).toContain('Your name and handle were not saved');
      expect(text).toContain('That username is already taken.');
      expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: true });
      expect(mutationState.mutate).not.toHaveBeenCalled();

      // Next clears the banner as it always has; the card says the verdict.
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      text = collectText(tree.root);
      expect(text).not.toContain('Your name and handle were not saved');
      expect(text.filter((line) => line === 'That username is already taken.')).toHaveLength(1);
    });

    // As Edit profile and onboarding check it: a taken handle shows beside the
    // field while it is typed, not only after Publish.
    it('checks the handle as it is typed and says when it is taken', async () => {
      profileState.profile = placeholderProfile;
      authState.user.user_metadata = { full_name: 'Maya K' };
      authState.api.validateProfile.mockImplementation(async (body: { username?: string | null }) => {
        if (body.username === 'maya') {
          throw new ApiError('That username is already taken.', 409, {
            error: 'That username is already taken.',
            fieldErrors: { username: 'That username is already taken.' },
          });
        }
        return { ok: true };
      });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      vi.useFakeTimers();
      try {
        renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('maya'));
        expect(collectText(tree.root)).toContain('Checking availability…');
        await renderer.act(async () => {
          vi.advanceTimersByTime(400);
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(authState.api.validateProfile).toHaveBeenLastCalledWith({ username: 'maya', displayName: 'Maya K' });
        expect(collectText(tree.root)).toContain('That username is already taken.');
        expect(mutationState.mutate).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('refuses a reserved handle as it is typed, with no request', async () => {
      profileState.profile = placeholderProfile;
      authState.user.user_metadata = { full_name: 'Maya K' };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      vi.useFakeTimers();
      try {
        renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Handle, required').props.onChangeText('support'));
        expect(collectText(tree.root)).toContain('That handle is reserved.');
        await renderer.act(async () => {
          vi.advanceTimersByTime(400);
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(collectText(tree.root)).toContain('That handle is reserved.');
        expect(authState.api.validateProfile).not.toHaveBeenCalledWith(expect.objectContaining({ username: 'support' }));
      } finally {
        vi.useRealTimers();
      }
    });

    it('asks nothing of a profile that can already publish, or of a private post', async () => {
      profileState.profile = { id: 'user-123', username: 'maya-k', displayName: 'Maya K' };
      let tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      expect(collectText(tree.root)).not.toContain('Your name and handle');
      tree.unmount();

      profileState.profile = placeholderProfile;
      tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      expect(collectText(tree.root)).toContain('Your name and handle');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Visibility: Public').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Private').props.onPress());
      expect(collectText(tree.root)).not.toContain('Your name and handle');
      await renderer.act(async () => {
        findPressableByAccessibilityLabel(tree.root, 'Save private').props.onPress();
      });
      expect(authState.api.updateProfile).not.toHaveBeenCalled();
      expect(mutationState.mutate).toHaveBeenCalledWith('private');
    });
  });

  // Every public post needs a claimed handle and a display name. The server says
  // so with `field: 'profile'` on all three routes, and the banner had no way on:
  // Close, Save draft, find Edit profile, come back.
  describe('a refusal for an incomplete profile', () => {
    const PROFILE_MESSAGE = 'Complete your profile before publishing publicly: choose a custom handle and add your display name.';
    const profileRefusal = () => new ApiError(PROFILE_MESSAGE, 400, {
      error: PROFILE_MESSAGE,
      field: 'profile',
      actionHref: '/profile',
      actionLabel: 'Complete profile and return',
    });
    const completeProfileButtons = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Complete profile'
    ));

    it('offers Complete profile, which opens profile editing over the composer', async () => {
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => mutationState.options?.onError?.(profileRefusal(), 'public'));

      expect(collectText(tree.root)).toContain('Could not publish');
      expect(collectText(tree.root)).toContain(PROFILE_MESSAGE);
      renderer.act(() => completeProfileButtons(tree)[0].props.onPress());
      // Pushed over the composer, which stays where it is: saving the profile
      // comes back to the post as it was left.
      expect(routerState.push).toHaveBeenCalledWith('/edit-profile');
      expect(routerState.replace).not.toHaveBeenCalled();
      expect(navigationState.dispatchSync).not.toHaveBeenCalled();
    });

    it('offers it when an edit is refused for the same reason', async () => {
      paramsState.params = { postId: 'post-going-public' };
      postEditState.post = {
        id: 'post-going-public',
        title: 'Neon skyline study',
        description: null,
        body: '',
        postFormat: 'media',
        generationId: null,
        category: 'image',
        visibility: 'private',
        sourceTool: null,
        sourceToolSlug: null,
        mediaUrl: 'https://cdn.example.com/neon.png',
        mediaKind: 'image',
        mediaItems: [],
        resourceBundleInput: null,
        hasPaidOrders: false,
      };
      const tree = await renderScreen();
      renderer.act(() => mutationState.options?.onError?.(profileRefusal(), 'public'));

      expect(collectText(tree.root)).toContain('Could not save');
      expect(completeProfileButtons(tree)).toHaveLength(1);
    });

    it('offers nothing for a refusal of another kind', async () => {
      const tree = await renderScreen();
      renderer.act(() => mutationState.options?.onError?.(new ApiError('Add a title for your post.', 400, {
        error: 'Add a title for your post.',
        field: 'title',
      }), 'public'));

      expect(collectText(tree.root)).toContain('Add a title for your post.');
      expect(completeProfileButtons(tree)).toHaveLength(0);
    });
  });

  // The server refuses a public post with a placeholder title, or a text post
  // without enough useful text (contracts/public-post-quality-v1.json), and the
  // summary said "Ready to publish" for it.
  describe('the public-post rule on step 2', () => {
    it('says what to fix and keeps Publish public off, while Save private still goes', async () => {
      paramsState.params = {};
      await uploadManualMedia();
      const tree = await renderScreen();
      await choosePreparedMedia(tree);
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Demo video'));
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      let text = collectText(tree.root);
      expect(text).toContain('Needs attention');
      expect(text).toContain('Replace the placeholder title with something specific to this post.');
      expect(text).not.toContain('Ready to publish');
      expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(true);

      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Visibility: Public').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Private').props.onPress());
      text = collectText(tree.root);
      expect(text).toContain('Ready to publish');
      expect(findPressableByAccessibilityLabel(tree.root, 'Save private').props.disabled).toBe(false);
    });

    it('asks a public text post for useful text', async () => {
      paramsState.params = {};
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Prompt teardown'));
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'Share a prompt, idea, breakdown, or useful note…').props.onChangeText('Too short body'));
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('Add useful text so viewers can understand the post before publishing.');
      expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(true);
    });
  });

  // The server moves each staged upload into the post before it checks the Made
  // with catalog, so that refusal comes after the move, and so can a server
  // error or an answer that never arrived. A retry that sent the same paths was
  // refused every time ("That upload was already consumed").
  describe('a publish that may have used the uploads', () => {
    async function failFirstPublish(error: unknown) {
      paramsState.params = {};
      await uploadManualMedia();
      const tree = await renderScreen();
      await choosePreparedMedia(tree);
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Neon skyline study'));
      authState.api.createPost.mockRejectedValueOnce(error);
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public').catch(() => undefined);
      });
      return tree;
    }

    const sentStoragePaths = () => {
      const formData = authState.api.createPost.mock.calls.at(-1)?.[0] as unknown as FormData;
      return (JSON.parse(String(formData.get('mediaItems'))) as Array<{ storagePath?: string }>).map((item) => item.storagePath);
    };

    async function publishAgain() {
      authState.api.createPost.mockResolvedValueOnce({ postId: 'post-retried' });
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
    }

    // Audit 2026-11-27, finding 4: the retry goes under the first attempt's key, so the server
    // answers the post that attempt made instead of making a second; a new post gets a new key.
    it('sends the retry under the same Idempotency-Key, and a new post under a new one', async () => {
      const tree = await failFirstPublish(new ApiError('Network request failed.', 0, { cause: 'Network request failed' }));
      await publishAgain();
      const keys = authState.api.createPost.mock.calls.map((call) => (call as unknown[])[1]);
      expect(keys).toHaveLength(2);
      expect(keys[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(keys[1]).toBe(keys[0]);
      renderer.act(() => tree.unmount());

      await failFirstPublish(new ApiError('Failed to publish post.', 500, { error: 'Failed to publish post.' }));
      expect((authState.api.createPost.mock.calls.at(-1) as unknown[])[1]).not.toBe(keys[0]);
    });

    it.each([
      ['no answer came back', new ApiError('Network request failed. Please check your connection and try again.', 0, {
        url: 'https://magicbooklet.com/api/posts',
        cause: 'Network request failed',
      })],
      ['the deadline ran out after it was sent', new ApiError('Network request failed. Please check your connection and try again.', 0, {
        url: 'https://magicbooklet.com/api/posts',
        cause: 'Request timed out after 310000ms',
        timedOut: true,
      })],
      ['a server error', new ApiError('Failed to publish post.', 500, { error: 'Failed to publish post.' })],
      ['the Made with refusal', new ApiError('Choose a tool from the list or create one.', 400, {
        error: 'Choose a tool from the list or create one.',
        field: 'sourceTools',
      })],
    ])('uploads the files again from the device after %s', async (_label, error) => {
      await failFirstPublish(error);
      expect(sentStoragePaths()).toEqual(['uploads/cover.png']);

      vi.mocked(uploadPickedMedia).mockClear();
      vi.mocked(uploadPickedMedia).mockImplementation(async (_uri, options) => ({
        signedUrl: 'https://storage.example.com/signed',
        storagePath: 'uploads/cover-again.png',
        mimeType: options?.mimeType ?? 'image/png',
        fileName: options?.fileName ?? 'cover.png',
        kind: 'image',
        durationSeconds: null,
        sizeBytes: null,
      }));
      await publishAgain();

      expect(uploadPickedMedia).toHaveBeenCalledTimes(1);
      expect(uploadPickedMedia).toHaveBeenCalledWith('file:///cover.png', expect.objectContaining({
        fileName: 'cover.png',
        mimeType: 'image/png',
        kind: 'image',
      }));
      expect(sentStoragePaths()).toEqual(['uploads/cover-again.png']);
      // A new post has no rows to read back.
      expect(authState.api.getOwnerPost).not.toHaveBeenCalled();
    });

    // Review of the Idempotency-Key fix: after 409 POST_SAVED_AS_DRAFT the post exists as a private
    // draft. The publish is finished as a draft: no second create (a fresh key would make another
    // post), no second upload, the server's words, and the composer leaves for the draft.
    it('finishes a publish answered POST_SAVED_AS_DRAFT as a draft: no second create, the server\'s words', async () => {
      const contract = (await import('../../contracts/mobile-api-v1.json')).default.endpoints.createPost.idempotency.errors.savedAsDraft;
      const refusal = new ApiError(contract.response.error, contract.status, contract.response, undefined, contract.response.code);
      await failFirstPublish(refusal);
      expect(saveMayHaveConsumedUploads(refusal)).toBe(false);
      expect(authState.api.createPost).toHaveBeenCalledTimes(1);

      vi.mocked(uploadPickedMedia).mockClear();
      let answer: unknown;
      await renderer.act(async () => {
        answer = await mutationState.options?.mutationFn?.('public');
      });
      expect(authState.api.createPost).toHaveBeenCalledTimes(1);
      expect(uploadPickedMedia).not.toHaveBeenCalled();
      expect(answer).toMatchObject({ postId: contract.response.postId, visibility: 'private', savedAsDraft: true, message: contract.response.error });

      renderer.act(() => mutationState.options?.onSuccess?.(answer as { postId?: string | null }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(routerState.replace).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ postId: contract.response.postId }) }));
    });

    it('sends the same uploads again after a refusal decided before they were used', async () => {
      await failFirstPublish(new ApiError('Add a title for your post.', 400, { error: 'Add a title for your post.', field: 'title' }));
      vi.mocked(uploadPickedMedia).mockClear();
      await publishAgain();

      expect(uploadPickedMedia).not.toHaveBeenCalled();
      expect(sentStoragePaths()).toEqual(['uploads/cover.png']);
    });
  });

  // An edit save that sends media deletes and re-inserts every media row of the
  // post (`replace_post_media`), so every id changes, and it can go through and
  // still fail: the Made with refusal comes after the write, a server error can,
  // and the 30 s deadline can run out while the server finishes a large video.
  // The retry sent the old ids and was refused on every press ("An existing media
  // item no longer belongs to this post."), and the draft kept on the device took
  // them into every reopening.
  describe('an edit that may have saved before it failed', () => {
    const mediaRow = (id: string, mediaKey: string, name: string) => ({
      id,
      mediaKey,
      url: `https://cdn.example.com/${name}`,
      previewUrl: null,
      originalName: name,
      contentType: 'image/png',
      mediaKind: 'image',
    });
    const gallery = {
      id: 'post-gallery',
      title: 'Neon skyline study',
      description: null,
      body: 'Frames from one evening',
      postFormat: 'mixed',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: null,
      sourceToolSlug: null,
      sourceTools: [],
      mediaUrl: 'https://cdn.example.com/first.png',
      mediaKind: 'image',
      mediaItems: [mediaRow('row-1', 'media-first', 'first.png')],
      resourceBundleInput: null,
      hasPaidOrders: false,
    };
    const saved = { success: true, postId: 'post-gallery', visibility: 'public' };
    // The post once a save of the cover and the new picture went through: every row re-inserted.
    const savedGallery = (newKey: string) => ({
      success: true,
      post: { ...gallery, mediaItems: [mediaRow('row-9', 'media-first', 'first.png'), mediaRow('row-10', newKey, 'cover.png')] },
    });
    const noAnswer = () => new ApiError('Network request failed. Please check your connection and try again.', 0, {
      url: 'https://magicbooklet.com/api/posts/post-gallery',
      cause: 'Network request failed',
    });

    const sentMedia = () => (
      authState.api.updatePost.mock.calls.at(-1)?.[1] as { mediaItems?: Array<Record<string, unknown>> } | undefined
    )?.mediaItems;
    const mediaCardLabels = (tree: renderer.ReactTestRenderer) => tree.root
      .findAll((node) => String(node.type) === 'view' && typeof node.props.accessibilityValue?.text === 'string')
      .map((node) => node.props.accessibilityLabel as string);

    /** Presses Save; the error it stopped with, or null. */
    async function save() {
      let failure: unknown = null;
      await renderer.act(async () => {
        failure = await mutationState.options?.mutationFn?.('public').then(() => null, (error: unknown) => error);
      });
      return failure;
    }

    async function waitUntil(check: () => boolean) {
      for (let attempt = 0; attempt < 20 && !check(); attempt += 1) {
        await renderer.act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      }
      expect(check()).toBe(true);
    }

    async function failFirstSave(error: unknown) {
      paramsState.params = { postId: 'post-gallery' };
      postEditState.post = gallery;
      await uploadManualMedia();
      const tree = await renderScreen();
      await choosePreparedMedia(tree);
      authState.api.updatePost.mockRejectedValueOnce(error);
      expect(await save()).toBe(error);
      const [kept, added] = sentMedia() ?? [];
      expect(kept).toEqual({ existingId: 'row-1', mediaKey: 'media-first' });
      expect(added).toMatchObject({ storagePath: 'uploads/cover.png' });
      vi.mocked(uploadPickedMedia).mockClear();
      return { tree, newKey: String(added.mediaKey) };
    }

    it.each([
      ['the Made with refusal that follows the write', new ApiError('Choose a tool from the list or create one.', 400, {
        error: 'Choose a tool from the list or create one.',
        field: 'sourceTools',
      })],
      ['a server error', new ApiError('Failed to update post.', 500, { error: 'Failed to update post.' })],
      ['the deadline running out while the server finished', new ApiError('Network request failed. Please check your connection and try again.', 0, {
        url: 'https://magicbooklet.com/api/posts/post-gallery',
        cause: 'Request timed out after 30000ms',
        timedOut: true,
      })],
    ])('saves again under the rows the post holds now after %s', async (_label, error) => {
      const { newKey } = await failFirstSave(error);
      authState.api.getOwnerPost.mockResolvedValueOnce(savedGallery(newKey));
      authState.api.updatePost.mockResolvedValueOnce(saved);

      expect(await save()).toBeNull();

      expect(authState.api.getOwnerPost).toHaveBeenCalledWith('post-gallery');
      expect(sentMedia()).toEqual([
        { existingId: 'row-9', mediaKey: 'media-first' },
        { existingId: 'row-10', mediaKey: newKey },
      ]);
      // The post already holds the new picture, so nothing goes up again.
      expect(uploadPickedMedia).not.toHaveBeenCalled();
    });

    // Past the client's deadline the server can still be finishing: a retry read
    // the rows from before that save went through, and was refused once it had.
    it('reads the rows again on the press after a retry refused for ids the post no longer has', async () => {
      const { newKey } = await failFirstSave(new ApiError('Network request failed. Please check your connection and try again.', 0, {
        url: 'https://magicbooklet.com/api/posts/post-gallery',
        cause: 'Request timed out after 30000ms',
        timedOut: true,
      }));
      // Not saved yet as far as the read can tell, so the picture goes up again from the phone.
      deviceFileState.uris.add('file:///cover.png');
      authState.api.getOwnerPost.mockResolvedValueOnce({ success: true, post: gallery });
      authState.api.updatePost.mockRejectedValueOnce(new ApiError('An existing media item no longer belongs to this post.', 400, {
        error: 'An existing media item no longer belongs to this post.',
      }));
      expect(await save()).toBeInstanceOf(ApiError);

      authState.api.getOwnerPost.mockResolvedValueOnce(savedGallery(newKey));
      authState.api.updatePost.mockResolvedValueOnce(saved);
      expect(await save()).toBeNull();

      expect(authState.api.getOwnerPost).toHaveBeenCalledTimes(2);
      expect(sentMedia()).toEqual([
        { existingId: 'row-9', mediaKey: 'media-first' },
        { existingId: 'row-10', mediaKey: newKey },
      ]);
    });

    // The server marks a refusal for ids the post's rows no longer have (an edit
    // from the web re-inserted them): nothing was written, so the new picture's
    // upload stands, and the next save names the rows the post holds now.
    it('reads the rows back after a refusal that says its media ids are stale, and keeps the upload', async () => {
      await failFirstSave(new ApiError('An existing media item no longer belongs to this post.', 400, {
        error: 'An existing media item no longer belongs to this post.',
        field: 'mediaItems',
      }));
      authState.api.getOwnerPost.mockResolvedValueOnce({
        success: true,
        post: { ...gallery, mediaItems: [mediaRow('row-9', 'media-first', 'first.png')] },
      });
      authState.api.updatePost.mockResolvedValueOnce(saved);

      expect(await save()).toBeNull();

      expect(authState.api.getOwnerPost).toHaveBeenCalledWith('post-gallery');
      expect(sentMedia()).toEqual([
        { existingId: 'row-9', mediaKey: 'media-first' },
        expect.objectContaining({ storagePath: 'uploads/cover.png' }),
      ]);
      expect(uploadPickedMedia).not.toHaveBeenCalled();
    });

    it('reads nothing back after a refusal decided before anything was written', async () => {
      const { newKey } = await failFirstSave(new ApiError('Add a title for your post.', 400, {
        error: 'Add a title for your post.',
        field: 'title',
      }));
      authState.api.updatePost.mockResolvedValueOnce(saved);

      expect(await save()).toBeNull();

      expect(authState.api.getOwnerPost).not.toHaveBeenCalled();
      expect(sentMedia()).toEqual([
        { existingId: 'row-1', mediaKey: 'media-first' },
        expect.objectContaining({ mediaKey: newKey, storagePath: 'uploads/cover.png' }),
      ]);
    });

    it('stops the save, keeping the draft, when the post cannot be read back, and reads again on the next press', async () => {
      const { tree, newKey } = await failFirstSave(new ApiError('Failed to update post.', 500, { error: 'Failed to update post.' }));
      authState.api.getOwnerPost.mockRejectedValueOnce(noAnswer());

      const failure = await save();

      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe("Could not check this post's media before saving. Try again.");
      // Neither the ids that may be stale nor an upload went anywhere.
      expect(authState.api.updatePost).toHaveBeenCalledTimes(1);
      expect(uploadPickedMedia).not.toHaveBeenCalled();
      renderer.act(() => mutationState.options?.onError?.(failure, 'public'));
      expect(collectText(tree.root)).toContain('Could not save');
      expect(collectText(tree.root)).toContain("Could not check this post's media before saving. Try again.");
      expect(mediaCardLabels(tree)).toEqual(['Cover', 'Media 2']);

      authState.api.getOwnerPost.mockResolvedValueOnce(savedGallery(newKey));
      authState.api.updatePost.mockResolvedValueOnce(saved);
      expect(await save()).toBeNull();

      expect(authState.api.getOwnerPost).toHaveBeenCalledTimes(2);
      expect(sentMedia()).toEqual([
        { existingId: 'row-9', mediaKey: 'media-first' },
        { existingId: 'row-10', mediaKey: newKey },
      ]);
    });

    describe('in a draft kept on the device', () => {
      // As the edit prefill loads an item the post holds.
      const loadedItem = (id: string, mediaKey: string, name: string): PostComposerMediaItem => ({
        id,
        mediaKey,
        uri: `https://cdn.example.com/${name}`,
        previewUrl: `https://cdn.example.com/${name}`,
        name,
        type: 'image/png',
        mediaKind: 'image',
        existingId: id,
      });
      // Added on this phone; its upload was forgotten after a save that may have used it.
      const addedItem = (mediaKey: string, name: string): PostComposerMediaItem => ({
        id: mediaKey,
        mediaKey,
        uri: `file:///${name}`,
        previewUrl: `file:///${name}`,
        name,
        type: 'image/png',
        mediaKind: 'image',
        storagePath: null,
      });

      function keepDraft(mediaItems: PostComposerMediaItem[]) {
        storageState.values.set('magicbooklet.post.drafts.v1', JSON.stringify({
          'user-123:edit:post-gallery': {
            draft: {
              ...getDefaultPostComposerDraft(),
              mode: 'upload',
              proofMode: 'media',
              title: 'Neon skyline study',
              caption: 'Frames from one evening',
              category: 'image',
              mediaItems,
            },
            step: 'details',
            updatedAt: new Date().toISOString(),
          },
        }));
      }

      it('names its media by the rows the post holds now', async () => {
        // Kept after a save that went through and then failed, with the ids from before it.
        keepDraft([loadedItem('row-1', 'media-first', 'first.png'), addedItem('media-added', 'added.png')]);
        paramsState.params = { postId: 'post-gallery' };
        postEditState.post = { ...gallery, mediaItems: [mediaRow('row-9', 'media-first', 'first.png'), mediaRow('row-10', 'media-added', 'added.png')] };
        authState.api.updatePost.mockResolvedValueOnce(saved);
        const tree = await renderScreen();
        await waitUntil(() => collectText(tree.root).includes('Draft restored'));

        expect(await save()).toBeNull();

        expect(sentMedia()).toEqual([
          { existingId: 'row-9', mediaKey: 'media-first' },
          { existingId: 'row-10', mediaKey: 'media-added' },
        ]);
        expect(uploadPickedMedia).not.toHaveBeenCalled();
        // The post the editor loaded is what the draft is checked against.
        expect(authState.api.getOwnerPost).not.toHaveBeenCalled();
      });

      it('drops what the post no longer holds unless it can go again from the device', async () => {
        deviceFileState.uris.add('file:///later.png');
        keepDraft([
          loadedItem('row-1', 'media-first', 'first.png'),
          // Removed from the post on the web since this draft was kept.
          loadedItem('row-2', 'media-removed', 'removed.png'),
          addedItem('media-later', 'later.png'),
        ]);
        paramsState.params = { postId: 'post-gallery' };
        postEditState.post = gallery;
        vi.mocked(uploadPickedMedia).mockImplementation(async (_uri, options) => ({
          signedUrl: 'https://storage.example.com/signed',
          storagePath: 'uploads/later-again.png',
          mimeType: options?.mimeType ?? 'image/png',
          fileName: options?.fileName ?? 'later.png',
          kind: 'image',
          durationSeconds: null,
          sizeBytes: null,
        }));
        authState.api.updatePost.mockResolvedValueOnce(saved);
        const tree = await renderScreen();
        await waitUntil(() => collectText(tree.root).includes('Some media could not be restored'));

        expect(collectText(tree.root)).toContain('removed.png could not be restored and was removed. Add it again before publishing.');
        expect(mediaCardLabels(tree)).toEqual(['Cover', 'Media 2']);
        expect(await save()).toBeNull();

        expect(uploadPickedMedia).toHaveBeenCalledTimes(1);
        expect(uploadPickedMedia).toHaveBeenCalledWith('file:///later.png', expect.objectContaining({ fileName: 'later.png' }));
        expect(sentMedia()).toEqual([
          { existingId: 'row-1', mediaKey: 'media-first' },
          expect.objectContaining({ mediaKey: 'media-later', storagePath: 'uploads/later-again.png' }),
        ]);
      });
    });
  });

  // "Made with Manual" showed under posts nobody attributed: the composer stamped
  // its own placeholder as the tool. The web sends none.
  describe('a post nobody attributed', () => {
    const sourceFields = (formData: FormData) => [formData.get('sourceTool'), formData.get('sourceToolSlug'), formData.get('sourceTools')];

    it('sends no tool for a text post', async () => {
      paramsState.params = {};
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Prompt teardown'));
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'Share a prompt, idea, breakdown, or useful note…').props.onChangeText('A useful text breakdown'));
      authState.api.createPost.mockResolvedValueOnce({ postId: 'post-text' });
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });

      expect(sourceFields(authState.api.createPost.mock.calls.at(-1)?.[0] as unknown as FormData)).toEqual([null, null, null]);
    });

    it('sends no tool for a media post, after a turn as a text post too', async () => {
      paramsState.params = {};
      await uploadManualMedia();
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Media post').props.onPress());
      await choosePreparedMedia(tree);
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'What is this creation about?').props.onChangeText('Neon skyline study'));
      authState.api.createPost.mockResolvedValueOnce({ postId: 'post-media' });
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });

      expect(sourceFields(authState.api.createPost.mock.calls.at(-1)?.[0] as unknown as FormData)).toEqual([null, null, null]);
    });

    it('leaves an edited post that had no tool without one', async () => {
      paramsState.params = { postId: 'post-web-media' };
      postEditState.post = {
        id: 'post-web-media',
        title: 'Web media post',
        description: null,
        body: 'Made on the web',
        postFormat: 'mixed',
        generationId: null,
        category: 'image',
        visibility: 'public',
        sourceTool: null,
        sourceToolSlug: null,
        sourceTools: [],
        mediaUrl: 'https://cdn.example.com/web-media.png',
        mediaKind: 'image',
        mediaItems: [],
        resourceBundleInput: null,
        hasPaidOrders: false,
      };
      authState.api.updatePost.mockResolvedValueOnce({ success: true, postId: 'post-web-media', visibility: 'public' });
      const tree = await renderScreen();

      expect(collectText(tree.root)).toContain('Add tool and model');
      expect(collectText(tree.root)).not.toContain('Manual');
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
      const payload = authState.api.updatePost.mock.calls.at(-1)?.[1] as Record<string, unknown>;
      expect(payload).toMatchObject({ title: 'Web media post', body: 'Made on the web' });
      for (const key of ['sourceTool', 'sourceToolSlug', 'sourceTools']) {
        expect(payload).not.toHaveProperty(key);
      }
    });
  });

  describe('From this creation', () => {
    const toggle = (tree: renderer.ReactTestRenderer, label: string) => tree.root.findAll((node) => (
      node.props?.label === label && typeof node.props.onValueChange === 'function'
    ))[0];
    const pressables = (tree: renderer.ReactTestRenderer, label: string) => tree.root.findAll((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === label
    ));
    const gestureEnabled = (tree: renderer.ReactTestRenderer) => (
      tree.root.findAll((node) => String(node.type) === 'stack-screen')[0].props.options as { gestureEnabled: boolean }
    ).gestureEnabled;

    const creationPost = (resourceBundleInput: unknown) => ({
      id: 'post-from-creation',
      title: 'Hero product image',
      description: null,
      // A compose submission stores no prompt on the post: the exact prompt
      // comes from the creation's own read (#677's review).
      prompt: null,
      body: '',
      postFormat: 'media',
      generationId: 'gen-1',
      category: 'image',
      visibility: 'public',
      sourceTool: 'Magic Booklet',
      sourceToolSlug: 'magicbooklet',
      mediaUrl: 'https://cdn.example.com/output.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput,
      hasPaidOrders: false,
    });

    // Owner, 2026-11-03: a creation's new post starts on a free recipe, its
    // exact prompt is always in it, and its saved inputs are shown and stay
    // the creator's choice.
    it('starts a new post on a free recipe with the exact prompt locked in, and shows the saved inputs', async () => {
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      const text = collectText(tree.root);

      expect(findPressableByText(tree.root, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      expect(text).toContain('Exact generation prompt');
      expect(text).toContain('From this creation · 27 characters');
      expect(text.some((line) => line.startsWith('Exact prompt included.'))).toBe(true);
      // Its references go with it by default (owner, 2026-11-05).
      expect(findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required').props.value).toBe('Includes the prompt and reference media.');
      // No switch for it, and its item can be neither removed nor rewritten.
      expect(toggle(tree, 'Include exact prompt')).toBeUndefined();
      expect(pressables(tree, 'Remove Exact generation prompt')).toHaveLength(0);
      expect(pressables(tree, 'Edit Exact generation prompt')).toHaveLength(0);

      expect(text).toContain('1 saved input');
      expect(tree.root.findAll((node) => String(node.type) === 'view' && node.props.accessibilityLabel === 'Reference image')).toHaveLength(1);
      // In by default, the creator's own uploads included, each removable (owner, 2026-11-05).
      expect(toggle(tree, 'Include creation references').props.value).toBe(true);
      expect(pressables(tree, 'Remove Reference image from the recipe')).toHaveLength(1);
      expect(text).toContain('Anyone who gets this recipe gets these files.');
      // Where the post starts: nothing for the leave guard to keep.
      expect(gestureEnabled(tree)).toBe(true);
    });

    // Remix plan, phase 2 (owner, 2026-11-05): a creation's post always carries its recipe, so No
    // recipe is no choice; the creator can take a file out and turn remixes off, and the publish
    // hears both.
    it('offers no No recipe for a new creation post, and sends the files removed and "Allow remixes"', async () => {
      generationState.item = {
        ...generationItem,
        input_media: [
          { id: 'input-1', url: 'https://cdn.example.com/reference.jpg', kind: 'image', recipeCopyable: true },
          { id: 'input-2', url: 'https://cdn.example.com/face.jpg', kind: 'image', recipeCopyable: true },
        ],
      };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(() => findPressableByText(tree.root, 'No recipe')).toThrow();
      expect(findPressableByText(tree.root, 'Paid recipe').props.accessibilityState).toEqual({ checked: false, selected: false });
      expect(toggle(tree, 'Allow remixes').props.value).toBe(true);
      renderer.act(() => findPressableByText(tree.root, 'Paid recipe').props.onPress());
      expect(collectText(tree.root)).toContain('Anyone who unlocks it can remix it and sell their version at their own price.');
      renderer.act(() => findPressableByText(tree.root, 'Free recipe').props.onPress());

      const removeButtons = tree.root.findAll((node) => (
        String(node.type) === 'pressable' && /^Remove .* from the recipe$/.test(String(node.props.accessibilityLabel ?? ''))
      ));
      expect(removeButtons).toHaveLength(2);
      renderer.act(() => removeButtons[1].props.onPress());
      expect(collectText(tree.root)).toContain('Put the removed file back');
      expect(collectText(tree.root)).toContain('Remix comes with this recipe: people who unlock it can remix your post.');
      renderer.act(() => toggle(tree, 'Allow remixes').props.onValueChange(false));
      // Switched off, the recipe promises no Remix.
      expect(collectText(tree.root)).not.toContain('Remix comes with this recipe: people who unlock it can remix your post.');

      authState.api.publishGeneration.mockResolvedValueOnce({ success: true, postId: 'post-new-creation', visibility: 'public' });
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
      const payload = authState.api.publishGeneration.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(payload).toMatchObject({
        generationId: 'gen-1',
        includeGenerationReferences: true,
        leaveOutGenerationReferenceIds: ['input-2'],
        allowRemixes: false,
        resourceBundle: { accessMode: 'free' },
      });
    });

    // A remix pays its original in full (owner, 2026-11-05): its post is held to the terms its run
    // remixed under, and the cards say why.
    it('locks a remix of a paid recipe to Paid at the starting price, with the reason', async () => {
      generationState.item = { ...generationItem, remix_recipe_mode: 'paid' };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(findPressableByText(tree.root, 'Paid recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      expect(findPressableByText(tree.root, 'Free recipe').props.accessibilityState).toEqual({ checked: false, selected: false, disabled: true });
      expect(collectText(tree.root)).toContain(REMIX_RECIPE_MUST_BE_PAID);

      authState.api.publishGeneration.mockResolvedValueOnce({ success: true, postId: 'post-paid-remix', visibility: 'public' });
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
      const payload = authState.api.publishGeneration.mock.calls.at(-1)?.[0] as { resourceBundle: Record<string, unknown> };
      expect(payload.resourceBundle).toMatchObject({ accessMode: 'paid', priceUsdCents: 10 });
    });

    it('keeps the recipe on Free with the prompt when the creation has no saved inputs', async () => {
      generationState.item = { ...generationItem, input_media: [] };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('1 item');
      expect(collectText(tree.root)).not.toContain('1 saved input');
      expect(toggle(tree, 'Include creation references')).toBeUndefined();
    });

    // The save copies the inputs too now (owner, 2026-11-03), so an edit offers
    // them. A prompt card made on the web under its kind's title holds the
    // exact prompt, but is the creator's card: it stays theirs to edit (#677's review).
    // Since #711's review an edit opens with the inputs its recipe holds no copy
    // of taken out, so a file removed before is not offered back unasked.
    it('offers the references on an edit once put back, and keeps a prompt card made on the web editable', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({
        accessMode: 'free',
        previewText: 'Includes the exact reusable prompt.',
        resources: {
          // As the web composer saves it: titled by its kind, found by its text.
          items: [{ id: 'web-prompt', type: 'prompt', title: 'Prompt or script', textContent: 'Exact glossy product prompt', sortOrder: 0 }],
        },
      });
      authState.api.updatePost.mockResolvedValueOnce({ success: true, postId: 'post-from-creation', visibility: 'public' });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('1 item');
      expect(collectText(tree.root).some((line) => line.startsWith('Exact prompt included.'))).toBe(true);
      expect(pressables(tree, 'Remove Prompt or script')).toHaveLength(1);
      expect(collectText(tree.root)).toContain('No saved inputs go with this recipe.');
      expect(toggle(tree, 'Include creation references')).toBeUndefined();
      // Where the edit starts: nothing unsaved.
      expect(gestureEnabled(tree)).toBe(true);

      renderer.act(() => findPressableByText(tree.root, 'Put the removed file back').props.onPress());
      expect(toggle(tree, 'Include creation references').props.value).toBe(true);
      expect(collectText(tree.root)).toContain('1 item and creation references');
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
      const payload = authState.api.updatePost.mock.calls.at(-1)?.[1] as Record<string, unknown>;
      expect(payload).toMatchObject({ includeGenerationReferences: true, resourceBundle: { accessMode: 'free' } });
    });

    // A recipe saved before the rule, as the web editor finds it: the prompt is
    // added where the edit starts, so it is no unsaved change.
    it('adds the exact prompt to an edited creation recipe that has none, as no unsaved change', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({
        accessMode: 'free',
        previewText: 'A lighting guide for glossy product shots.',
        resources: {
          items: [{ id: 'guide', type: 'note', title: 'Lighting guide', textContent: 'Key light at 45 degrees.', sortOrder: 0 }],
        },
      });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      const text = collectText(tree.root);
      expect(text).toContain('2 items');
      expect(text).toContain('Exact generation prompt');
      expect(text).toContain('Lighting guide');
      expect(pressables(tree, 'Remove Exact generation prompt')).toHaveLength(0);
      expect(pressables(tree, 'Remove Lighting guide')).toHaveLength(1);
      expect(gestureEnabled(tree)).toBe(true);
    });

    // #677's re-reviews (decided there): a recipe people have, or had, is
    // never given the exact prompt by either composer or the server. It opens
    // as sold, clean, and its seller adds a prompt item as any other.
    it('opens a recipe people have as sold, with no exact prompt added and nothing unsaved', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = {
        ...creationPost({
          accessMode: 'free',
          previewText: 'A lighting guide for glossy product shots.',
          resources: {
            items: [{ id: 'guide', type: 'note', title: 'Lighting guide', textContent: 'Key light at 45 degrees.', sortOrder: 0 }],
          },
        }),
        resourceBundleBuyerCount: 2,
        resourceBundleEverUnlocked: true,
      };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('Lighting guide');
      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
      expect(gestureEnabled(tree)).toBe(true);
    });

    it('adds no exact prompt when a retired recipe people had is chosen again', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = {
        ...creationPost({ accessMode: 'none' }),
        resourceBundleBuyerCount: 0,
        resourceBundleEverUnlocked: true,
      };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      const free = tree.root.findAll((node) => (
        String(node.type) === 'pressable' && node.props.accessibilityRole === 'radio' && collectText(node)[0] === 'Free recipe'
      ))[0];
      renderer.act(() => free.props.onPress());

      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
      expect(collectText(tree.root)).toContain('Add your first item');
    });

    // #677's re-reviews: the composer put the exact prompt of a creation an
    // operator removed or its creator archived into the recipe, which the
    // server then stored as sent. It neither adds nor keeps that card.
    it('starts a new post of a creation off public view on No recipe, with no exact prompt', async () => {
      generationState.item = { ...generationItem, archived_at: '2026-11-02T00:00:00.000Z' };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      const choice = (label: string) => tree.root.findAll((node) => (
        String(node.type) === 'pressable' && node.props.accessibilityRole === 'radio' && collectText(node)[0] === label
      ))[0];

      expect(choice('No recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      renderer.act(() => choice('Free recipe').props.onPress());
      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
    });

    it('takes the stored locked card out of an edit of a removed creation’s post, and counts nothing as unsaved', async () => {
      generationState.item = {
        ...generationItem,
        moderation_removed_at: '2026-11-02T00:00:00.000Z',
        archived_at: '2026-11-02T00:00:00.000Z',
      };
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({
        accessMode: 'free',
        previewText: 'A lighting guide for glossy product shots.',
        resources: {
          items: [
            { id: 'creation-prompt', type: 'prompt', title: 'Exact generation prompt', textContent: 'Exact glossy product prompt', sortOrder: 0 },
            { id: 'guide', type: 'note', title: 'Lighting guide', textContent: 'Key light at 45 degrees.', sortOrder: 1 },
          ],
        },
      });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('Lighting guide');
      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
      expect(gestureEnabled(tree)).toBe(true);
    });

    // #677's re-review: a creation read that failed as the edit opened, and
    // came back later, added the card after the edit's starting point, so an
    // edit nobody had touched read as unsaved. The web folds it into its saved
    // state; here the starting point is taken again while nothing was touched.
    it('takes a late exact prompt as where an untouched edit starts, and not once the creator has changed something', async () => {
      const recipe = {
        accessMode: 'free',
        previewText: 'A lighting guide for glossy product shots.',
        resources: {
          items: [{ id: 'guide', type: 'note', title: 'Lighting guide', textContent: 'Key light at 45 degrees.', sortOrder: 0 }],
        },
      };
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost(recipe);
      generationState.failed = true;
      const untouched = await renderScreen();
      expect(collectText(untouched.root)).not.toContain('Exact generation prompt');
      expect(gestureEnabled(untouched)).toBe(true);

      generationState.failed = false;
      await renderer.act(async () => {
        untouched.update(<NewPostScreen />);
        await Promise.resolve();
      });
      renderer.act(() => findPressableByText(untouched.root, 'Next').props.onPress());
      expect(collectText(untouched.root)).toContain('Exact generation prompt');
      expect(gestureEnabled(untouched)).toBe(true);
      renderer.act(() => untouched.unmount());
      mountedTrees.splice(mountedTrees.indexOf(untouched), 1);

      // Changed before the read came back: the card is part of what they save.
      storageState.values.clear();
      generationState.failed = true;
      const touched = await renderScreen();
      renderer.act(() => findTextInputByAccessibilityLabel(touched.root, 'Title, required').props.onChangeText('Hero product image, lit'));
      generationState.failed = false;
      await renderer.act(async () => {
        touched.update(<NewPostScreen />);
        await Promise.resolve();
      });
      expect(gestureEnabled(touched)).toBe(false);
    });

    it('says the inputs are in when the recipe already holds their copies', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({
        accessMode: 'free',
        previewText: 'Includes the prompt and reference media.',
        resources: {
          items: [
            { id: 'web-prompt', type: 'prompt', title: 'Exact generation prompt', textContent: 'Exact glossy product prompt', sortOrder: 0 },
            {
              id: 'reference-input-1',
              type: 'reference_media',
              title: 'Reference 1',
              storagePath: 'user-1/generation-references/gen-1/reference-input-1.jpg',
              contentType: 'image/jpeg',
              sortOrder: 1,
            },
          ],
        },
      });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('Saved inputs included in this recipe. They are listed with the items below.');
      expect(toggle(tree, 'Include creation references')).toBeUndefined();
      expect(collectText(tree.root)).toContain('2 items');
    });

    // #677's review: the edit took its prompt from the post row, which a
    // compose submission leaves empty, so it never added one. It waits for the
    // creation's own read, behind "Loading your post".
    it('waits for the creation’s read before it opens an edit', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({ accessMode: 'free', previewText: 'A lighting guide.', resources: { items: [] } });
      generationState.pending = true;
      const tree = await renderScreen();

      expect(collectText(tree.root)).toContain('Loading your post');
      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
    });

    // #677's review: the caption keyed on the creation, not the recipe, and a
    // recipe whose own prompt was removed never got the exact one back.
    it('says the exact prompt is in only while it is, and puts it back in place of the creator’s own, until Undo', async () => {
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({
        accessMode: 'free',
        previewText: 'My own prompt and a lighting guide.',
        resources: {
          items: [
            { id: 'own', type: 'prompt', title: 'My prompt', textContent: 'My own wording', sortOrder: 0 },
            { id: 'guide', type: 'note', title: 'Lighting guide', textContent: 'Key light at 45 degrees.', sortOrder: 1 },
          ],
        },
      });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      const captioned = () => collectText(tree.root).some((line) => line.startsWith('Exact prompt included.'));

      // A recipe with a prompt of its own keeps it alone, and does not hold the exact one.
      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
      expect(captioned()).toBe(false);

      await renderer.act(async () => {
        findPressableByAccessibilityLabel(tree.root, 'Remove My prompt').props.onPress();
        await Promise.resolve();
      });
      expect(collectText(tree.root)).toContain('Exact generation prompt');
      expect(pressables(tree, 'Remove Exact generation prompt')).toHaveLength(0);
      expect(captioned()).toBe(true);

      await renderer.act(async () => {
        findPressableByAccessibilityLabel(tree.root, 'Undo removing My prompt').props.onPress();
        await Promise.resolve();
      });
      expect(collectText(tree.root)).toContain('My prompt');
      expect(collectText(tree.root)).not.toContain('Exact generation prompt');
    });

    // #677's review: an edit with no item of its own and the inputs switched
    // on sent No recipe, and the save deleted the recipe without a question.
    it('saves a recipe of the inputs alone from an edit as a recipe, asking nothing', async () => {
      generationState.item = { ...generationItem, prompt: null };
      paramsState.params = { postId: 'post-from-creation' };
      postEditState.post = creationPost({ accessMode: 'free', previewText: 'The product reference behind this still.', resources: { items: [] } });
      authState.api.updatePost.mockResolvedValueOnce({ success: true, postId: 'post-from-creation', visibility: 'public' });
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      // Not in the recipe, the input opens taken out (#711's review); put back, the save asks for it.
      renderer.act(() => findPressableByText(tree.root, 'Put the removed file back').props.onPress());
      expect(collectText(tree.root)).toContain('Creation references');

      await renderer.act(async () => {
        findPressableByAccessibilityLabel(tree.root, 'Save changes').props.onPress();
        await Promise.resolve();
      });
      expect(alertState.alert).not.toHaveBeenCalled();
      expect(mutationState.mutate).toHaveBeenCalledWith('public');
      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
      expect(authState.api.updatePost.mock.calls.at(-1)?.[1]).toMatchObject({
        includeGenerationReferences: true,
        resourceBundle: { accessMode: 'free', resources: { items: [] } },
      });
    });

    // #677's review: the strip promised inputs the server does not copy.
    it('shows and offers only the saved inputs the server copies, and an audio input as audio', async () => {
      generationState.item = {
        ...generationItem,
        input_media: [
          { id: 'input-1', url: 'https://cdn.example.com/reference.jpg', kind: 'image', recipeCopyable: true },
          { id: 'input-2', url: 'https://cdn.example.com/voice.mp3', mediaType: 'audio', role: 'reference_audio', recipeCopyable: true },
          { id: 'input-3', url: 'https://cdn.example.com/theirs.jpg', kind: 'image', recipeCopyable: false },
          { id: 'input-4', url: 'https://cdn.example.com/legacy.jpg', kind: 'image' },
        ],
      };
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(collectText(tree.root)).toContain('2 saved inputs');
      const tiles = tree.root.findAll((node) => String(node.type) === 'view' && typeof node.props.accessibilityLabel === 'string'
        && ['Reference image', 'Reference audio'].includes(node.props.accessibilityLabel));
      expect(tiles.map((node) => node.props.accessibilityLabel)).toEqual(['Reference image', 'Reference audio']);
      expect(tiles[1].findAll((node) => String(node.type) === 'music-icon')).toHaveLength(1);
    });

    // #677's review: the client never learned what the copy did.
    it('says which saved inputs a save could not copy into the recipe', async () => {
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => mutationState.options?.onSuccess?.({
        postId: 'post-123',
        recipeItemsAdded: [],
        referencesNotCopied: 1,
      } as { postId?: string | null }));

      expect(alertState.alert).toHaveBeenCalledWith(
        'Posted',
        '1 saved input could not be copied into the recipe. Include it again and save to try once more.',
      );
    });

    // The review of #711 (phase 2).
    describe('the files taken out, the switch and where a recipe starts', () => {
      const removeButtons = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => (
        String(node.type) === 'pressable' && /^Remove .* from the recipe$/.test(String(node.props.accessibilityLabel ?? ''))
      ));
      const choice = (tree: renderer.ReactTestRenderer, label: string) => tree.root.findAll((node) => (
        String(node.type) === 'pressable' && node.props.accessibilityRole === 'radio' && collectText(node)[0] === label
      ))[0];
      const twoInputs = [
        { id: 'input-1', url: 'https://cdn.example.com/reference.jpg', kind: 'image', label: 'Product', recipeCopyable: true },
        { id: 'input-2', url: 'https://cdn.example.com/face.jpg', kind: 'image', label: 'My face', recipeCopyable: true },
      ];
      const copyOfInput1 = {
        id: 'reference-input-1',
        type: 'reference_media',
        title: 'Product copy',
        storagePath: 'user-1/generation-references/gen-1/00-reference-input-1.jpg',
        contentType: 'image/jpeg',
        sortOrder: 1,
      };

      // Finding 4: taking out an input left the copy an earlier save made of it in the recipe.
      it('takes the copy of a removed input out of the recipe with it', async () => {
        generationState.item = { ...generationItem, input_media: twoInputs };
        paramsState.params = { postId: 'post-from-creation' };
        postEditState.post = creationPost({
          accessMode: 'free',
          previewText: 'Includes the prompt and reference media.',
          resources: {
            items: [
              { id: 'web-prompt', type: 'prompt', title: 'Exact generation prompt', textContent: 'Exact glossy product prompt', sortOrder: 0 },
              copyOfInput1,
            ],
          },
        });
        authState.api.updatePost.mockResolvedValueOnce({ success: true, postId: 'post-from-creation', visibility: 'public' });
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

        // My face has no copy, so it opens taken out; put back, the switch goes on.
        renderer.act(() => findPressableByText(tree.root, 'Put the removed file back').props.onPress());
        expect(collectText(tree.root)).toContain('Product copy');
        renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Remove Product from the recipe').props.onPress());
        expect(collectText(tree.root)).not.toContain('Product copy');

        await renderer.act(async () => {
          await mutationState.options?.mutationFn?.('public');
        });
        const payload = authState.api.updatePost.mock.calls.at(-1)?.[1] as Record<string, unknown>;
        expect(payload).toMatchObject({ includeGenerationReferences: true, leaveOutGenerationReferenceIds: ['input-1'], allowRemixes: true });
        expect(JSON.stringify(payload.resourceBundle)).not.toContain(copyOfInput1.storagePath);
      });

      // Finding 5: a creation with no prompt and every input removed could not be posted at all.
      it('falls back to No recipe once every input of a prompt-less creation is out, and takes the recipe back with them', async () => {
        generationState.item = { ...generationItem, prompt: null };
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
        expect(choice(tree, 'No recipe')).toBeUndefined();

        renderer.act(() => removeButtons(tree)[0].props.onPress());
        expect(choice(tree, 'No recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
        expect(toggle(tree, 'Allow remixes')).toBeUndefined();
        expect(collectText(tree.root)).toContain('Every saved input is out of the recipe, so this post goes out without one.');

        authState.api.publishGeneration.mockResolvedValueOnce({ success: true, postId: 'post-bare', visibility: 'public' });
        await renderer.act(async () => {
          await mutationState.options?.mutationFn?.('public');
        });
        const payload = authState.api.publishGeneration.mock.calls.at(-1)?.[0] as Record<string, unknown>;
        expect(payload).toMatchObject({ resourceBundle: { accessMode: 'none' } });
        expect(payload).not.toHaveProperty('allowRemixes');
        expect(payload).not.toHaveProperty('leaveOutGenerationReferenceIds');
        expect(payload).not.toHaveProperty('includeGenerationReferences');

        // The way back stays, and brings the recipe back with it.
        renderer.act(() => findPressableByText(tree.root, 'Put the removed file back').props.onPress());
        expect(choice(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
        expect(choice(tree, 'No recipe')).toBeUndefined();
        expect(toggle(tree, 'Allow remixes').props.value).toBe(true);
      });

      // Finding 8: a removal made while the publish was on its way was drawn and never sent.
      it('holds the files, the switches and the cards still while a publish is on its way', async () => {
        generationState.item = { ...generationItem, input_media: twoInputs };
        mutationState.isPending = true;
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

        for (const button of removeButtons(tree)) {
          expect(button.props.disabled).toBe(true);
          expect(button.props.accessibilityState).toEqual({ disabled: true });
        }
        renderer.act(() => removeButtons(tree)[1].props.onPress());
        expect(removeButtons(tree)).toHaveLength(2);
        renderer.act(() => toggle(tree, 'Include creation references').props.onValueChange(false));
        expect(toggle(tree, 'Include creation references').props.value).toBe(true);
        renderer.act(() => toggle(tree, 'Allow remixes').props.onValueChange(false));
        expect(toggle(tree, 'Allow remixes').props.value).toBe(true);
        expect(choice(tree, 'Paid recipe').props.accessibilityState).toEqual({ checked: false, selected: false, disabled: true });
      });

      // Cut by the review's cap: the remove button hung off the tile's corner, past its parent's edge,
      // where Android delivers no touch: its target was about 26pt.
      it('keeps each remove button’s whole 44pt target inside its tile', async () => {
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
        const button = removeButtons(tree)[0];
        const style = button.props.style as Record<string, unknown>;
        // The tile the button sits in: the nearest view that declares a size.
        let wrapper = button.parent;
        while (wrapper && !(String(wrapper.type) === 'view' && typeof (wrapper.props.style as { width?: unknown } | undefined)?.width === 'number')) {
          wrapper = wrapper.parent;
        }
        const tile = wrapper!.props.style as { width: number; height: number };

        expect(button.props.hitSlop).toBeUndefined();
        expect(style).toMatchObject({ position: 'absolute', top: 0, right: 0, width: 44, height: 44 });
        expect((style.width as number) <= tile.width && (style.height as number) <= tile.height).toBe(true);
      });

      // Finding 12: the paid recipe told its seller buyers could remix and resell a post that allows no remix.
      it('promises no resale of a remix once remixes are off', async () => {
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
        renderer.act(() => choice(tree, 'Paid recipe').props.onPress());
        expect(collectText(tree.root)).toContain(PAID_RECIPE_RESALE_LINE);

        renderer.act(() => toggle(tree, 'Allow remixes').props.onValueChange(false));
        expect(collectText(tree.root)).not.toContain(PAID_RECIPE_RESALE_LINE);
      });

      // Owner, 2026-11-06 ("Start Paid, can switch").
      it('starts a creation from the creator’s own paid post on Paid at its price, unlocked', async () => {
        generationState.item = { ...generationItem, own_source_post_bundle: { accessMode: 'paid', status: 'published', priceUsdCents: 120 } };
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

        expect(choice(tree, 'Paid recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
        expect(choice(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: false, selected: false });
        expect(findTextInputByAccessibilityLabel(tree.root, 'Price in credits, required').props.value).toBe('120');
        expect(collectText(tree.root)).not.toContain(REMIX_RECIPE_MUST_BE_PAID);
        renderer.act(() => choice(tree, 'Free recipe').props.onPress());
        expect(choice(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      });

      // Cut by the review's cap: the lock left No recipe selectable, which the server refuses on a
      // public post of a paid remix; "Post without recipe" is no way on there either.
      it('takes neither Free nor No recipe on an edit of a remix of a paid recipe', async () => {
        generationState.item = { ...generationItem, remix_recipe_mode: 'paid' };
        paramsState.params = { postId: 'post-from-creation' };
        postEditState.post = {
          ...creationPost({ accessMode: 'paid', priceUsdCents: 50, previewText: 'The exact prompt behind this still.', resources: { items: [] } }),
          title: 'Ox',
          remixRecipeMode: 'paid',
        };
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

        expect(choice(tree, 'Paid recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
        expect(choice(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: false, selected: false, disabled: true });
        expect(choice(tree, 'No recipe').props.accessibilityState).toEqual({ checked: false, selected: false, disabled: true });
        expect(tree.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Post without recipe')).toHaveLength(0);
      });

      // Finding 14: a draft an older build kept has no "Allow remixes", which read as on, and an edit
      // always sends it; and a new post's draft on No recipe was refused once its card was gone.
      it('takes an older edit draft’s missing switch from its post, so a save keeps remixes off', async () => {
        paramsState.params = { postId: 'post-from-creation' };
        postEditState.post = {
          ...creationPost({ accessMode: 'free', previewText: 'The exact prompt behind this still.', resources: { items: [] } }),
          remixesAllowed: false,
        };
        storageState.values.set('magicbooklet.post.drafts.v1', JSON.stringify({
          'user-123:edit:post-from-creation': {
            draft: {
              ...getDefaultPostComposerDraft(),
              mode: 'creation',
              proofMode: 'media',
              selectedGenerationId: 'gen-1',
              title: 'Hero product image, kept',
              visibility: 'public',
              resource: { ...getDefaultPostComposerDraft().resource, accessMode: 'free', previewText: 'The exact prompt behind this still.' },
              // As a build from before phase 2 kept it.
              creationPackage: { attachGenerationReferences: false },
            },
            step: 'resources',
            updatedAt: new Date().toISOString(),
          },
        }));
        authState.api.updatePost.mockResolvedValueOnce({ success: true, postId: 'post-from-creation', visibility: 'public' });
        const tree = await renderScreen();
        expect(collectText(tree.root)).toContain('Draft restored');
        expect(toggle(tree, 'Allow remixes').props.value).toBe(false);

        await renderer.act(async () => {
          await mutationState.options?.mutationFn?.('public');
        });
        expect(authState.api.updatePost.mock.calls.at(-1)?.[1]).toMatchObject({ allowRemixes: false });
      });

      it('moves an older new-post draft on No recipe to Free for a creation that carries one', async () => {
        storageState.values.set('magicbooklet.post.drafts.v1', JSON.stringify({
          'user-123:generation:gen-1': {
            draft: {
              ...getDefaultPostComposerDraft(),
              mode: 'creation',
              proofMode: 'media',
              selectedGenerationId: 'gen-1',
              title: 'Hero product image, kept',
              visibility: 'public',
              creationPackage: { attachGenerationReferences: false },
            },
            step: 'resources',
            updatedAt: new Date().toISOString(),
          },
        }));
        const tree = await renderScreen();
        expect(collectText(tree.root)).toContain('Draft restored');

        expect(choice(tree, 'No recipe')).toBeUndefined();
        expect(choice(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
        expect(collectText(tree.root)).toContain('Exact generation prompt');
        expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(false);
      });
    });
  });

  // Share on something not yet public opens its editor; saved still private,
  // the share was dropped without a word.
  describe('opened from Share on a private post', () => {
    const privatePost = {
      id: 'post-private-share',
      title: 'Private post',
      description: null,
      body: '',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'private',
      sourceTool: null,
      sourceToolSlug: null,
      mediaUrl: 'https://cdn.example.com/private.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: null,
      hasPaidOrders: false,
    };

    it('starts on Public', async () => {
      paramsState.params = { postId: 'post-private-share', shareAfterPublish: '1' };
      postEditState.post = privatePost;
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(findPressableByAccessibilityLabel(tree.root, 'Visibility: Public')).toBeTruthy();
    });

    it('keeps Private when the editor was opened to edit', async () => {
      paramsState.params = { postId: 'post-private-share' };
      postEditState.post = privatePost;
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());

      expect(findPressableByAccessibilityLabel(tree.root, 'Visibility: Private')).toBeTruthy();
    });
  });

  // A guest can generate and press Post to feed. Sent to sign-in with no way
  // back, they finished on Home, without the creation they were posting.
  describe('signed out', () => {
    const signedInUser = authState.user;
    const auth = authState as { user: typeof signedInUser | null };

    afterEach(() => {
      auth.user = signedInUser;
    });

    const redirects = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => String(node.type) === 'redirect');

    it('sends sign-in back to the composer, on the same creation and intent', async () => {
      auth.user = null;
      paramsState.params = { generationId: 'gen-1', shareAfterPublish: '1' };
      const tree = await renderScreen();

      expect(redirects(tree)).toHaveLength(1);
      expect(redirects(tree)[0].props.href).toEqual({
        pathname: '/auth',
        params: { returnTo: '/post/new?generationId=gen-1&shareAfterPublish=1' },
      });
    });

    it('keeps an edit and the step it was opened on', async () => {
      auth.user = null;
      paramsState.params = { postId: 'post-9', focus: 'resources' };
      const tree = await renderScreen();

      expect(redirects(tree)[0].props.href).toEqual({
        pathname: '/auth',
        params: { returnTo: '/post/new?postId=post-9&focus=resources' },
      });
    });

    it('does not redirect a signed-in creator', async () => {
      const tree = await renderScreen();
      expect(redirects(tree)).toHaveLength(0);
    });
  });

  // The server publishes any succeeded run with output. A creation whose poster
  // job failed plays fine, and used to end here on "Could not load this creation".
  describe('a creation whose preview failed', () => {
    const posterFailedVideo = {
      ...generationItem,
      category: 'video',
      output_url: 'https://cdn.example.com/output.mp4',
      preview_url: null,
      previewUrl: null,
      media: { gridReady: false, status: 'failed' },
    };

    it('opens on its details, drawing a plate rather than the clip', async () => {
      generationState.item = posterFailedVideo;
      const tree = await renderScreen();
      const text = collectText(tree.root);

      expect(text).not.toContain('Could not load this creation');
      expect(text).toContain('Hero product image');
      expect(text).toContain('Creation ready');
    });

    it('never hands the clip to a picture on the review step', async () => {
      generationState.item = posterFailedVideo;
      paramsState.params = { generationId: 'gen-1', focus: 'resources' };
      const tree = await renderScreen();

      expect(collectText(tree.root)).toContain('Step 2 of 2 · recipe');
      const pictureUrls = tree.root
        .findAll((node) => String(node.type) === 'stable-media-image')
        .map((node) => node.props.url);
      expect(pictureUrls).not.toContain('https://cdn.example.com/output.mp4');
    });

    it('still draws a picture creation from its output when it has no preview', async () => {
      generationState.item = { ...generationItem, preview_url: null, previewUrl: null, media: { gridReady: false, status: 'failed' } };
      paramsState.params = { generationId: 'gen-1', focus: 'resources' };
      const tree = await renderScreen();

      const pictureUrls = tree.root
        .findAll((node) => String(node.type) === 'stable-media-image')
        .map((node) => node.props.url);
      expect(pictureUrls).toContain('https://cdn.example.com/output.png');
    });
  });

  // The recipe audit of 2026-10-27 (archive/recipe-audit-2026-10-27): one clear
  // recipe form, in the recipe glossary's words.
  describe('the recipe form', () => {
    const recipeWords = (tree: renderer.ReactTestRenderer) => [
      ...collectText(tree.root),
      ...tree.root.findAll((node) => typeof node.props?.accessibilityLabel === 'string').map((node) => node.props.accessibilityLabel as string),
      ...tree.root.findAll((node) => typeof node.props?.accessibilityHint === 'string').map((node) => node.props.accessibilityHint as string),
    ].join('\n');

    function radios(tree: renderer.ReactTestRenderer) {
      const group = tree.root.findAll((node) => String(node.type) === 'view' && node.props.accessibilityRole === 'radiogroup')[0];
      if (!group) throw new Error('No recipe radio group was found');
      return group.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityRole === 'radio');
    }

    function radio(tree: renderer.ReactTestRenderer, label: string) {
      const found = radios(tree).find((node) => collectText(node)[0] === label);
      if (!found) throw new Error(`No recipe choice "${label}" was found`);
      return found;
    }

    async function stepTwo() {
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      return tree;
    }

    async function stepTwoWith(choice: 'Free recipe' | 'Paid recipe') {
      const tree = await stepTwo();
      renderer.act(() => radio(tree, choice).props.onPress());
      return tree;
    }

    function addTextItem(tree: renderer.ReactTestRenderer, kind: string, text: string) {
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      renderer.act(() => findPressableByText(tree.root, kind).props.onPress());
      renderer.act(() => findTextInputByPlaceholder(tree.root, 'This content is revealed only after unlock').props.onChangeText(text));
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());
    }

    const previewField = (tree: renderer.ReactTestRenderer) => findTextInputByAccessibilityLabel(tree.root, 'Recipe preview, required');

    const recipePost = (overrides: Record<string, unknown> = {}) => ({
      id: 'post-with-recipe',
      title: 'Neon portrait study',
      description: null,
      body: 'Existing story',
      postFormat: 'media',
      generationId: null,
      category: 'image',
      visibility: 'public',
      sourceTool: 'Manual',
      sourceToolSlug: 'manual',
      mediaUrl: 'https://cdn.example.com/neon.png',
      mediaKind: 'image',
      mediaItems: [],
      resourceBundleInput: {
        accessMode: 'free',
        previewText: 'Includes the exact prompt and a guide.',
        resources: {
          items: [
            { id: 'item-prompt', type: 'prompt', title: 'Exact prompt', textContent: 'Protected prompt', sortOrder: 0 },
            { id: 'item-guide', type: 'note', title: 'Lighting guide', textContent: 'Protected guide', sortOrder: 1 },
          ],
        },
      },
      hasPaidOrders: false,
      resourceBundleBuyerCount: 0,
      ...overrides,
    });

    // Owner, 2026-11-05: a creation's new post always carries its recipe, so it offers Free and Paid
    // alone; No recipe stays for a creation with nothing to share (and uploads, text posts, edits).
    it('offers a creation’s new post Free and Paid as one radio group of equal cards, and no No recipe', async () => {
      const tree = await stepTwo();

      expect(radios(tree).map((node) => collectText(node))).toEqual([
        ['Free recipe', 'Reward useful work'],
        ['Paid recipe', 'Set a credit price'],
      ]);
      // A creation's post starts on Free (owner, 2026-11-03).
      expect(radios(tree).map((node) => node.props.accessibilityState)).toEqual([
        { checked: true, selected: true },
        { checked: false, selected: false },
      ]);
      expect(new Set(radios(tree).map((node) => (node.props.style as { minHeight?: number }).minHeight)).size).toBe(1);

      renderer.act(() => radio(tree, 'Paid recipe').props.onPress());
      expect(radio(tree, 'Paid recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      expect(radio(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: false, selected: false });
    });

    it('offers No recipe for a creation with nothing to share', async () => {
      generationState.item = { ...generationItem, prompt: null, input_media: [] };
      const tree = await stepTwo();
      expect(radios(tree).map((node) => collectText(node)[0])).toEqual(['Free recipe', 'Paid recipe', 'No recipe']);
      expect(radio(tree, 'No recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
    });

    it('puts the price right under the choice, in credits, with what it earns and what buyers see', async () => {
      const tree = await stepTwoWith('Paid recipe');
      const price = () => findTextInputByAccessibilityLabel(tree.root, 'Price in credits, required');
      // Owner, 2026-11-05: a paid recipe starts at 10 credits.
      expect(price().props.placeholder).toBe('10');
      expect(price().props.value).toBe('10');

      const text = collectText(tree.root);
      expect(text).toContain('Buyers pay 10 credits · You earn ~$0.09 (85%) · Payouts from $100');
      expect(text).toContain('Before buying, people see your recipe preview and item titles — never what\'s inside.');
      expect(text).toContain('Paid recipe · 10 credits');
      expect(text.indexOf('Price in credits')).toBeGreaterThan(text.indexOf('Set a credit price'));
      expect(text.indexOf('Price in credits')).toBeLessThan(text.indexOf('What people receive'));

      renderer.act(() => price().props.onChangeText('50'));
      expect(collectText(tree.root)).toContain('Buyers pay 50 credits · You earn ~$0.43 (85%) · Payouts from $100');
      expect(collectText(tree.root)).not.toContain('Paid recipes start at 10 credits, in steps of 10.');
      renderer.act(() => price().props.onChangeText('15'));
      expect(collectText(tree.root)).toContain('Paid recipes start at 10 credits, in steps of 10.');

      expect(recipeWords(tree)).not.toMatch(/token/i);
    });

    it('asks for one Recipe preview, suggested from the items until the creator writes it', async () => {
      // A creation with no prompt and no saved input, whose recipe starts with no items.
      generationState.item = { ...generationItem, prompt: null, input_media: [] };
      const tree = await stepTwoWith('Free recipe');
      const text = collectText(tree.root);
      expect(text).toContain('Recipe preview');
      expect(text).toContain('Everyone sees this before unlocking.');
      expect(recipeWords(tree)).not.toMatch(/public summary|package preview/i);
      expect(previewField(tree).props.value).toBe('');

      addTextItem(tree, 'Prompt or script', 'Exact reusable prompt');
      expect(previewField(tree).props.value).toBe('Includes the prompt.');
      expect(collectText(tree.root)).not.toContain('Use suggested preview');

      addTextItem(tree, 'Guide or notes', 'Light from the left.');
      expect(previewField(tree).props.value).toBe('Includes the prompt and a written guide.');

      renderer.act(() => previewField(tree).props.onChangeText('My exact neon portrait prompt, with notes.'));
      addTextItem(tree, 'Model settings', 'Seed 42');
      expect(previewField(tree).props.value).toBe('My exact neon portrait prompt, with notes.');
    });

    it('shows four kinds of item, then More types for the other five, each with its own icon', async () => {
      const tree = await stepTwoWith('Free recipe');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      const primary = ['Prompt or script', 'Reference media', 'Model settings', 'Guide or notes'];
      const more = ['Workflow or project', 'Source assets', 'External link', 'Remix link', 'Other'];

      let text = collectText(tree.root);
      expect(text).toContain('Add an item');
      for (const label of primary) expect(text).toContain(label);
      for (const label of more) expect(text).not.toContain(label);
      expect(findPressableByAccessibilityLabel(tree.root, 'More types').props.accessibilityState).toEqual({ expanded: false });

      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'More types').props.onPress());
      text = collectText(tree.root);
      for (const label of [...primary, ...more]) expect(text).toContain(label);
      expect(findPressableByAccessibilityLabel(tree.root, 'More types').props.accessibilityState).toEqual({ expanded: true });

      const icons = [...primary, ...more].map((label) => findPressableByText(tree.root, label)
        .findAll((node) => /-icon$/.test(String(node.type)) && !/^chevron-/.test(String(node.type)))
        .map((node) => String(node.type))[0]);
      expect(icons.every(Boolean)).toBe(true);
      expect(new Set(icons).size).toBe(9);
    });

    it('names the item editor’s fields in item words, and says what is public', async () => {
      const tree = await stepTwoWith('Free recipe');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());

      const text = collectText(tree.root);
      expect(text).toContain('Item title');
      expect(text).toContain('Everyone sees this before unlocking.');
      expect(text).toContain('Note shown after unlock');
      expect(findTextInputByAccessibilityLabel(tree.root, 'Item title, required')).toBeTruthy();
      expect(findTextInputByAccessibilityLabel(tree.root, 'Note shown after unlock, optional')).toBeTruthy();
      expect(findPressableByAccessibilityLabel(tree.root, 'Save item')).toBeTruthy();
      expect(recipeWords(tree)).not.toMatch(/resource/i);
    });

    it('holds an item’s errors until its field is touched, with a plain hint by Save meanwhile', async () => {
      const tree = await stepTwoWith('Free recipe');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Prompt or script').props.onPress());
      const alerts = () => tree.root.findAll((node) => String(node.type) === 'text' && node.props.accessibilityRole === 'alert');

      expect(collectText(tree.root)).not.toContain('Add the content, link, or file for this item.');
      expect(collectText(tree.root)).toContain('Add the prompt to save this item.');
      expect(alerts()).toHaveLength(0);
      expect(findPressableByAccessibilityLabel(tree.root, 'Save item').props.disabled).toBe(true);

      const content = () => findTextInputByPlaceholder(tree.root, 'This content is revealed only after unlock');
      renderer.act(() => content().props.onChangeText('Exact prompt'));
      renderer.act(() => content().props.onChangeText(''));
      expect(alerts().map((node) => node.props.children)).toEqual(['Add the content, link, or file for this item.']);
      expect(collectText(tree.root)).not.toContain('Add the prompt to save this item.');
    });

    it('takes photos from the library for reference media, beside Files, and says the size limit first', async () => {
      vi.mocked(pickResourcePhotos).mockResolvedValue([
        { uri: 'file:///picked/a.jpg', name: 'a.jpg', mimeType: 'image/jpeg', size: 2048 },
        { uri: 'file:///picked/b.mov', name: 'b.mov', mimeType: 'video/quicktime', size: 4096 },
      ]);
      vi.mocked(uploadResourceDocument).mockImplementation(async (_uri, options) => ({
        label: options.fileName ?? 'file',
        kind: 'file',
        storagePath: `user-123/${options.fileName}`,
        contentType: options.mimeType ?? null,
        sizeBytes: options.sizeBytes ?? null,
      }) as never);

      const tree = await stepTwoWith('Free recipe');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Reference media').props.onPress());
      expect(collectText(tree.root)).toContain('Up to 50 MB each');
      expect(findPressableByText(tree.root, 'Files')).toBeTruthy();

      await renderer.act(async () => {
        findPressableByText(tree.root, 'Photo library').props.onPress();
        for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
      });

      expect(pickResourcePhotos).toHaveBeenCalledTimes(1);
      expect(pickResourceDocument).not.toHaveBeenCalled();
      expect(uploadResourceDocument).toHaveBeenCalledTimes(2);
      expect(uploadResourceDocument).toHaveBeenNthCalledWith(1, 'file:///picked/a.jpg', expect.objectContaining({
        fileName: 'a.jpg', mimeType: 'image/jpeg', sizeBytes: 2048, mediaOnly: true,
      }));
      expect(uploadResourceDocument).toHaveBeenNthCalledWith(2, 'file:///picked/b.mov', expect.objectContaining({
        fileName: 'b.mov', mimeType: 'video/quicktime', sizeBytes: 4096, mediaOnly: true,
      }));
      expect(collectText(tree.root)).toEqual(expect.arrayContaining(['a.jpg', 'b.mov']));
      expect(findPressableByAccessibilityLabel(tree.root, 'Save item').props.disabled).toBe(false);
    });

    it('offers the photo library to source assets too, and keeps Files for documents', async () => {
      const tree = await stepTwoWith('Free recipe');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'More types').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Source assets').props.onPress());

      expect(findPressableByText(tree.root, 'Photo library')).toBeTruthy();
      await renderer.act(async () => {
        findPressableByText(tree.root, 'Files').props.onPress();
      });
      expect(pickResourceDocument).toHaveBeenCalledWith('resource');
    });

    it('leaves a photo over 50 MB out, says so, and adds the rest', async () => {
      vi.mocked(pickResourcePhotos).mockResolvedValue([
        { uri: 'file:///picked/huge.mov', name: 'huge.mov', mimeType: 'video/quicktime', size: 60 * 1024 * 1024 },
        { uri: 'file:///picked/a.jpg', name: 'a.jpg', mimeType: 'image/jpeg', size: 2048 },
      ]);
      vi.mocked(uploadResourceDocument).mockResolvedValue({
        label: 'a.jpg', kind: 'file', storagePath: 'user-123/a.jpg', contentType: 'image/jpeg', sizeBytes: 2048,
      } as never);

      const tree = await stepTwoWith('Free recipe');
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Add item').props.onPress());
      renderer.act(() => findPressableByText(tree.root, 'Reference media').props.onPress());
      await renderer.act(async () => {
        findPressableByText(tree.root, 'Photo library').props.onPress();
        for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
      });

      expect(uploadResourceDocument).toHaveBeenCalledTimes(1);
      expect(uploadResourceDocument).toHaveBeenCalledWith('file:///picked/a.jpg', expect.anything());
      expect(collectText(tree.root)).toContain('a.jpg');
      expect(collectText(tree.root)).toContain('A file over 50 MB was not added.');
    });

    it('has no remix switch, and says Remix comes with a creation’s recipe', async () => {
      const tree = await stepTwoWith('Free recipe');
      expect(recipeWords(tree)).not.toMatch(/allow direct remix/i);
      expect(collectText(tree.root)).toContain('Remix comes with this recipe: people who unlock it can remix your post.');
    });

    it('says nothing of Remix on a post that is not a creation', async () => {
      paramsState.params = {};
      const tree = await renderScreen();
      renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Title, required').props.onChangeText('Prompt teardown'));
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Post text, required').props.onChangeText('A useful text breakdown of the prompt.'));
      renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
      renderer.act(() => radio(tree, 'Free recipe').props.onPress());

      expect(recipeWords(tree)).not.toMatch(/remix comes with/i);
      expect(recipeWords(tree)).not.toMatch(/allow direct remix/i);
    });

    it('says Finish the recipe with what is missing, and no list of kinds', async () => {
      generationState.item = { ...generationItem, prompt: null, input_media: [] };
      const tree = await stepTwoWith('Free recipe');
      const text = collectText(tree.root);
      expect(text).toContain('Finish the recipe');
      expect(text).toContain('Add at least one item.');
      expect(text).toContain('Add your first item');
    });

    it('counts the creation’s references as what the recipe holds, in a row of their own', async () => {
      // With no prompt item in the way, the references alone make the recipe.
      generationState.item = { ...generationItem, prompt: null };
      const tree = await stepTwoWith('Free recipe');
      const toggle = tree.root.findAll((node) => node.props?.label === 'Include creation references' && typeof node.props.onValueChange === 'function')[0];
      renderer.act(() => toggle.props.onValueChange(true));

      const text = collectText(tree.root);
      expect(text).toContain('Creation references');
      expect(text).toContain('Reference media · 1 file');
      expect(previewField(tree).props.value).toBe('Includes reference media.');
      expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(false);
    });

    it('opens an edit’s recipe on its summary, as its one preview, and saves no summary', async () => {
      paramsState.params = { postId: 'post-with-recipe' };
      postEditState.post = recipePost({
        resourceBundleInput: {
          ...recipePost().resourceBundleInput,
          summary: 'Neon portrait prompt with a lighting guide',
        },
      });
      const tree = await stepTwo();
      expect(previewField(tree).props.value).toBe('Neon portrait prompt with a lighting guide');

      const context = mutationState.options?.onMutate?.('public') as { submittedDraft?: PostComposerDraft } | void;
      expect(context?.submittedDraft?.resource).toMatchObject({
        summary: '',
        previewText: 'Neon portrait prompt with a lighting guide',
      });
    });

    describe('removing a recipe from an edit', () => {
      async function chooseNoRecipeAndSave(buyerCount = 0) {
        paramsState.params = { postId: 'post-with-recipe' };
        postEditState.post = recipePost({ resourceBundleBuyerCount: buyerCount });
        const tree = await stepTwo();
        renderer.act(() => radio(tree, 'No recipe').props.onPress());
        await renderer.act(async () => {
          findPressableByAccessibilityLabel(tree.root, 'Save changes').props.onPress();
          await Promise.resolve();
        });
        return tree;
      }

      async function answer(label: string) {
        const buttons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === label)?.onPress?.();
          await Promise.resolve();
          await Promise.resolve();
        });
      }

      it('asks first, and Keep recipe keeps it chosen without saving', async () => {
        const tree = await chooseNoRecipeAndSave();
        expect(alertState.alert).toHaveBeenLastCalledWith(
          'Remove this recipe?',
          'Its 2 items and files will be deleted.',
          expect.any(Array),
          expect.any(Object),
        );
        expect((alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; style?: string }>).map((button) => [button.text, button.style]))
          .toEqual([['Keep recipe', 'cancel'], ['Remove recipe', 'destructive']]);

        await answer('Keep recipe');
        expect(mutationState.mutate).not.toHaveBeenCalled();
        expect(radio(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      });

      it('saves once Remove recipe is pressed', async () => {
        await chooseNoRecipeAndSave();
        await answer('Remove recipe');
        expect(mutationState.mutate).toHaveBeenCalledWith('public');
      });

      it('says that the people who have it keep their copy', async () => {
        await chooseNoRecipeAndSave(3);
        expect(alertState.alert).toHaveBeenLastCalledWith(
          'Remove this recipe?',
          'Its 2 items and files will be deleted. The 3 people who have it keep their copy; it comes off sale.',
          expect.any(Array),
          expect.any(Object),
        );
      });

      it('asks nothing when the recipe stays', async () => {
        paramsState.params = { postId: 'post-with-recipe' };
        postEditState.post = recipePost();
        const tree = await stepTwo();
        await renderer.act(async () => {
          findPressableByAccessibilityLabel(tree.root, 'Save changes').props.onPress();
          await Promise.resolve();
        });
        expect(alertState.alert).not.toHaveBeenCalled();
        expect(mutationState.mutate).toHaveBeenCalledWith('public');
      });
    });

    // Owner, 2026-11-03: the listing rule's title minimum stays. It is said
    // under the title, in step 2's summary in place of "Ready to publish", and
    // "Post without recipe" sends the post with No recipe in one press; an
    // edit that takes off the recipe the post has asks first, as its save does.
    describe('a title shorter than a recipe needs', () => {
      // Under the 3 characters a recipe's title needs (owner, 2026-11-05: 3, no longer 6).
      const SHORT = 'Ox';
      const titleInput = (tree: renderer.ReactTestRenderer) => findTextInputByAccessibilityLabel(tree.root, 'Title, required');
      const postWithoutRecipeButtons = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => (
        String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Post without recipe'
      ));
      async function postWithoutRecipe(tree: renderer.ReactTestRenderer) {
        await renderer.act(async () => {
          postWithoutRecipeButtons(tree)[0].props.onPress();
          await Promise.resolve();
          await Promise.resolve();
        });
      }
      async function answer(label: string) {
        const buttons = alertState.alert.mock.calls.at(-1)?.[2] as Array<{ text: string; onPress?: () => void }>;
        await renderer.act(async () => {
          buttons.find((button) => button.text === label)?.onPress?.();
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });
      }
      const sentWithoutRecipe = expect.objectContaining({
        title: SHORT,
        visibility: 'public',
        resource: expect.objectContaining({ accessMode: 'none' }),
      });

      it('says the minimum under the title while the recipe is free or paid', async () => {
        const tree = await renderScreen();
        expect(collectText(tree.root)).not.toContain(RECIPE_TITLE_TOO_SHORT_HINT);

        renderer.act(() => titleInput(tree).props.onChangeText(SHORT));
        expect(collectText(tree.root)).toContain(RECIPE_TITLE_TOO_SHORT_HINT);
        renderer.act(() => titleInput(tree).props.onChangeText('Cat at dusk'));
        expect(collectText(tree.root)).not.toContain(RECIPE_TITLE_TOO_SHORT_HINT);
      });

      // Owner, 2026-11-05: a creation's new post always carries its recipe, so the title is the way on.
      it('holds Publish and says why in the summary, with no way on without the recipe', async () => {
        generationState.item = { ...generationItem, title: SHORT };
        const tree = await stepTwo();
        const text = collectText(tree.root);
        expect(text).toContain('Needs attention');
        expect(text).toContain(RECIPE_TITLE_TOO_SHORT_HINT);
        expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(true);
        expect(postWithoutRecipeButtons(tree)).toHaveLength(0);
        expect(mutationState.mutate).not.toHaveBeenCalled();
      });

      // The one press (owner, 2026-11-03), still a new upload's and text post's way on: the recipe
      // goes to No recipe and the post goes at once, asking nothing (#711's review: the case above
      // had lost its assertions to an expectation that always held).
      async function shortTextPostWithFreeRecipe() {
        paramsState.params = {};
        const tree = await renderScreen();
        renderer.act(() => findPressableByText(tree.root, 'Text post').props.onPress());
        renderer.act(() => titleInput(tree).props.onChangeText(SHORT));
        renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Post text, required').props.onChangeText('A useful text breakdown of the prompt.'));
        renderer.act(() => findPressableByText(tree.root, 'Next').props.onPress());
        renderer.act(() => radio(tree, 'Free recipe').props.onPress());
        return tree;
      }

      it('sends a new text post at once with No recipe, asking nothing', async () => {
        const tree = await shortTextPostWithFreeRecipe();
        expect(findPressableByAccessibilityLabel(tree.root, 'Publish public').props.disabled).toBe(true);
        expect(postWithoutRecipeButtons(tree)).toHaveLength(1);

        await postWithoutRecipe(tree);
        expect(alertState.alert).not.toHaveBeenCalled();
        expect(mutationState.mutate).toHaveBeenCalledTimes(1);
        expect(mutationState.mutate).toHaveBeenCalledWith(sentWithoutRecipe);
        // The cards read what was sent.
        expect(radio(tree, 'No recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
        expect(radio(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: false, selected: false });
      });

      it('offers it beside the server’s refusal of the title on a text post, and sends the post at once', async () => {
        const refusal = mobileApiContract.endpoints.publishGeneration.errors.recipeTitleTooShort;
        const tree = await shortTextPostWithFreeRecipe();
        renderer.act(() => mutationState.options?.onError?.(
          new ApiError(refusal.response.error, refusal.status, refusal.response, undefined, refusal.response.code),
          'public',
        ));
        expect(collectText(tree.root)).toContain(refusal.response.error);
        // Beside the refusal and beside the summary's hint.
        expect(postWithoutRecipeButtons(tree)).toHaveLength(2);

        await postWithoutRecipe(tree);
        expect(mutationState.mutate).toHaveBeenCalledTimes(1);
        expect(mutationState.mutate).toHaveBeenCalledWith(sentWithoutRecipe);
      });

      it('answers the server’s refusal of that rule by the title alone', async () => {
        const refusal = mobileApiContract.endpoints.publishGeneration.errors.recipeTitleTooShort;
        const tree = await stepTwo();
        expect(postWithoutRecipeButtons(tree)).toHaveLength(0);
        renderer.act(() => mutationState.options?.onError?.(
          new ApiError(refusal.response.error, refusal.status, refusal.response, undefined, refusal.response.code),
          'public',
        ));

        expect(collectText(tree.root)).toContain('Could not publish');
        expect(collectText(tree.root)).toContain(refusal.response.error);
        expect(postWithoutRecipeButtons(tree)).toHaveLength(0);
      });

      it('asks before an edit takes off a recipe people have, and saves without it only when told', async () => {
        paramsState.params = { postId: 'post-with-recipe' };
        postEditState.post = recipePost({ title: SHORT, resourceBundleBuyerCount: 3 });
        const tree = await stepTwo();
        expect(findPressableByAccessibilityLabel(tree.root, 'Save changes').props.disabled).toBe(true);

        await postWithoutRecipe(tree);
        expect(alertState.alert).toHaveBeenLastCalledWith(
          'Remove this recipe?',
          'Its 2 items and files will be deleted. The 3 people who have it keep their copy; it comes off sale.',
          expect.any(Array),
          expect.any(Object),
        );
        await answer('Keep recipe');
        expect(mutationState.mutate).not.toHaveBeenCalled();
        expect(radio(tree, 'Free recipe').props.accessibilityState).toEqual({ checked: true, selected: true });

        await postWithoutRecipe(tree);
        await answer('Remove recipe');
        // Asked once for that press: the save it sends does not ask again.
        expect(alertState.alert).toHaveBeenCalledTimes(2);
        expect(mutationState.mutate).toHaveBeenCalledTimes(1);
        expect(mutationState.mutate).toHaveBeenCalledWith(sentWithoutRecipe);
      });
    });

    it('edits a recipe people have bought like any other, and says they keep their version', async () => {
      paramsState.params = { postId: 'post-with-recipe' };
      postEditState.post = recipePost({
        resourceBundleInput: { ...recipePost().resourceBundleInput, accessMode: 'paid', priceUsdCents: 900 },
        hasPaidOrders: true,
        resourceBundleBuyerCount: 3,
      });
      authState.api.updatePost.mockResolvedValue({ success: true, postId: 'post-with-recipe', visibility: 'public' });
      const tree = await stepTwo();
      const text = collectText(tree.root);

      expect(recipeWords(tree)).not.toMatch(/protected|cannot be changed/i);
      expect(text).toContain('3 people have this recipe. They keep the version they got and see your changes.');
      expect(text.indexOf('3 people have this recipe. They keep the version they got and see your changes.'))
        .toBeLessThan(text.indexOf('Exact prompt'));
      expect(radio(tree, 'Paid recipe').props.accessibilityState).toEqual({ checked: true, selected: true });
      expect(findTextInputByAccessibilityLabel(tree.root, 'Price in credits, required').props.value).toBe('900');

      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Edit Exact prompt').props.onPress());
      renderer.act(() => findTextInputByAccessibilityLabel(tree.root, 'Item title, required').props.onChangeText('Exact neon prompt'));
      renderer.act(() => findPressableByAccessibilityLabel(tree.root, 'Save item').props.onPress());
      expect(collectText(tree.root)).toContain('Exact neon prompt');

      await renderer.act(async () => {
        await mutationState.options?.mutationFn?.('public');
      });
      const payload = authState.api.updatePost.mock.calls.at(-1)?.[1] as { resourceBundle?: { accessMode: string; priceUsdCents: number } };
      expect(payload.resourceBundle).toMatchObject({ accessMode: 'paid', priceUsdCents: 900 });
    });
  });
});
