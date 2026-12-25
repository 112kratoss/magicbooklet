(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const state = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  platform: { OS: 'ios' },
  user: { id: 'creator-1' } as { id: string } | null,
  api: {
    getPostCreationDraft: vi.fn(),
    getOwnerPost: vi.fn(),
    createPost: vi.fn(),
    saveProject: vi.fn(),
    shareShowcasePost: vi.fn(async () => null),
  },
  router: { back: vi.fn(), push: vi.fn(), replace: vi.fn(), canGoBack: vi.fn(() => true) },
  navigation: { dispatchSync: vi.fn(), prevent: false, onPrevent: null as null | ((event: { data: { action: unknown } }) => void) },
  confirm: vi.fn(),
  message: vi.fn(),
  identity: vi.fn(),
  share: vi.fn(),
  invalidated: vi.fn(async () => undefined),
  invalidatedEdit: vi.fn(async () => undefined),
  lanes: vi.fn(async () => undefined),
  isFocused: true,
  pickMediaList: vi.fn(),
  uploadPickedMedia: vi.fn(),
}));

vi.mock('expo-router', () => ({
  router: state.router,
  Redirect: (props: MockProps) => React.createElement('redirect', props),
  Stack: { Screen: (props: MockProps) => React.createElement('stack-screen', props) },
  useLocalSearchParams: () => state.params,
}));
vi.mock('@/lib/navigation-hooks', () => ({
  useIsFocused: () => state.isFocused,
  useNavigation: () => state.navigation,
  usePreventRemove: (prevent: boolean, callback: (event: { data: { action: unknown } }) => void) => {
    state.navigation.prevent = prevent;
    state.navigation.onPrevent = callback;
  },
}));
vi.mock('react-native', () => ({
  ActivityIndicator: 'spinner',
  Keyboard: { dismiss: vi.fn() },
  Platform: state.platform,
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Share: { share: state.share, sharedAction: 'sharedAction' },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: (props: MockProps) => React.createElement('text-input', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 3 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }) }));
vi.mock('@/components/ui', () => {
  const host = (tag: string) => ({ children, ...props }: MockProps) => React.createElement(tag, props, children);
  return {
    AppText: host('app-text'),
    ChoiceChip: host('choice-chip'),
    IconButton: host('icon-button'),
    PrimaryButton: host('primary-button'),
    Screen: host('screen'),
    SecondaryButton: host('secondary-button'),
    SectionTitle: host('section-title'),
    StatusBlock: host('status-block'),
    ToggleRow: host('toggle-row'),
  };
});
vi.mock('@/components/keyboard-aware', () => ({
  KeyboardAvoidingArea: ({ children }: MockProps) => React.createElement('area', null, children),
  KeyboardInsetScrollView: ({ children }: MockProps) => React.createElement('scroll', null, children),
}));
vi.mock('@/components/side-inset-area', () => ({ SideInsetArea: ({ children }: MockProps) => React.createElement('sides', null, children) }));
vi.mock('@/components/project-shot-list', () => ({
  ProjectShotList: (props: MockProps) => React.createElement('shot-list', props),
  useShotListPage: () => ({ scrollProps: {} }),
}));
vi.mock('@/components/project-shot-picker', () => ({ ProjectShotPicker: (props: MockProps) => React.createElement('shot-picker', props) }));
vi.mock('@/components/project-final-cut', () => ({ ProjectFinalCut: (props: MockProps) => React.createElement('final-cut', props) }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: state.api, user: state.user }) }));
vi.mock('@/lib/dialog', () => ({ showConfirmDialog: state.confirm, showMessageDialog: state.message }));
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://example.test' } }));
vi.mock('@/lib/creation-publish', () => ({ invalidatePostCaches: state.invalidated, invalidateEditedPostCaches: state.invalidatedEdit, MATURE_POST_LABEL: 'Mature', MATURE_POST_DETAIL: 'Covered' }));
vi.mock('@/lib/showcase-feed-lane-refresh', () => ({ applyEditedPostToShowcaseFeedLanes: state.lanes }));
vi.mock('@/lib/use-readable-column', () => ({ useReadableColumn: () => ({ width: 390, inset: 0 }) }));
vi.mock('@/lib/media', () => ({
  assetDurationSeconds: (ms: number) => ms / 1000,
  getPostMediaPickRefusal: () => null,
  pickMediaList: state.pickMediaList,
  uploadPickedMedia: state.uploadPickedMedia,
}));

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import ProjectScreen from '@/app/post/project';
import { ApiError } from '@/lib/api-client';
import { clearPostTogetherSelection, usePostTogetherSelection, type PostTogetherSelection } from '@/lib/post-together-selection';
import type { FinalCutHandle } from '@/lib/use-final-cut';
import { registerPublicIdentityPresenter } from '@/lib/public-identity-prompt';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

const creation = (generationId: string) => ({ generationId, model: 'kling-4.5', modelLabel: 'Kling 4.5' });
const item = (generationId: string, over: Record<string, unknown> = {}) => ({
  generationId, mediaKind: 'video', previewUrl: `https://cdn.example/${generationId}.webp`, width: 1920, height: 1080, creation: creation(generationId), ...over,
});
const row = (id: string, generationId: string, shotTitle?: string) => ({
  id, mediaKind: 'video', url: `https://cdn.example/${id}.mp4`, previewUrl: null, width: 1920, height: 1080, durationSeconds: 8,
  projectRole: 'shot', creation: creation(generationId), ...(shotTitle ? { shotTitle } : {}),
});
/** A saved project: a cut over two shots. */
const saved = (over: Record<string, unknown> = {}) => ({
  id: POST,
  rawTitle: 'King of Anime',
  title: 'King of Anime',
  body: 'How it was made',
  visibility: 'private',
  isNsfw: false,
  generationId: null,
  mediaItems: [{ id: 'cut', mediaKind: 'video', url: 'https://cdn.example/cut.mp4', previewUrl: null, durationSeconds: 177, projectRole: 'final_cut', project: { shotCount: 2, hasFinalCut: true } }],
  projectShots: [row('m1', A, 'The arrival'), row('m2', B)],
  ...over,
});

let tree: renderer.ReactTestRenderer;
let client: QueryClient;
/** Lets the reads, the saves and their follow-ups settle. */
const settle = () => act(async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); });

const screen = () => <QueryClientProvider client={client}><ProjectScreen /></QueryClientProvider>;
async function open(params: Record<string, string>) {
  state.params = params;
  act(() => { tree = renderer.create(screen()); });
  await settle();
}
/** The editor's screen goes: its creator left it. */
const goAway = () => act(() => { tree.update(<QueryClientProvider client={client}><></></QueryClientProvider>); });
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const one = (type: string) => all(type)[0]!;
const press = async (type: string, label: string) => {
  const button = all(type).find((node) => node.props.label === label);
  if (!button) throw new Error(`No ${type} "${label}"; there are ${all(type).map((node) => node.props.label).join(', ')}`);
  act(() => { (button.props.onPress as () => void)(); });
  await settle();
};
const save = () => one('primary-button').props as { label: string; disabled: boolean; loading: boolean; onPress: () => void };
const pressSave = async () => { act(() => save().onPress()); await settle(); };
const write = (label: string, text: string) => act(() => {
  (all('text-input').find((node) => String(node.props.accessibilityLabel).startsWith(label))!.props.onChangeText as (text: string) => void)(text);
});
type List = { shots: { key: string; title: string }[]; reveal: string | null; onMove: (key: string, to: number) => void; onTitle: (key: string, title: string) => void; onRemove: (key: string) => void };
const list = () => one('shot-list').props as unknown as List;
const shots = () => (all('shot-list').length > 0 ? list().shots.map(({ key, title }) => (title ? `${key}:${title}` : key)) : []);
const standing = () => tree.root.findAll((node) => String(node.type) === 'app-text' && node.props.testID === 'project-standing')[0]!.props.children as string;
const undoBar = () => tree.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'undo-bar')[0];
/** What is chosen in the library, which the editor is opened from. */
let library: PostTogetherSelection;
let shelf: renderer.ReactTestRenderer;
function Library() { library = usePostTogetherSelection(); return null; }
const choose = (...ids: string[]) => { for (const id of ids) act(() => library.toggle(id)); };
const failure = () => all('status-block')[0]?.props as { title: string; body: string } | undefined;
const sentForm = (call = 0) => Object.fromEntries((state.api.createPost.mock.calls[call]![0] as FormData).entries()) as Record<string, string>;
const cut = () => one('final-cut').props.finalCut as unknown as FinalCutHandle;
const picker = () => one('shot-picker').props as unknown as { visible: boolean; onAdd: (ids: string[]) => Promise<string | null>; onClose: () => void };
const add = async (ids: string[]) => {
  let refused: string | null = null;
  await act(async () => { refused = await picker().onAdd(ids); });
  return refused;
};

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  state.user = { id: 'creator-1' };
  state.platform.OS = 'ios';
  state.isFocused = true;
  act(() => { shelf = renderer.create(<Library />); });
  state.router.canGoBack.mockReturnValue(true);
  state.confirm.mockResolvedValue(true);
  state.api.getPostCreationDraft.mockImplementation(async (ids: string[]) => ({ success: true, items: ids.map((id) => item(id)), suggestedTitle: '' }));
  state.api.getOwnerPost.mockResolvedValue({ success: true, post: saved() });
  state.api.createPost.mockResolvedValue({ success: true, postId: POST, visibility: 'public' });
  state.api.saveProject.mockResolvedValue({ success: true, postId: POST, visibility: 'private' });
});
afterEach(() => { act(() => { tree.unmount(); clearPostTogetherSelection(); shelf.unmount(); }); client.clear(); });

describe('making a project', () => {
  it('opens on the chosen creations in their order, asked for as a project’s', async () => {
    await open({ generationIds: `${B},${A}` });
    expect(state.api.getPostCreationDraft).toHaveBeenCalledWith([B, A], { project: true });
    expect(one('stack-screen').props.options).toEqual({ title: 'New Project', gestureEnabled: true });
    expect(shots()).toEqual([B, A]);
    expect(standing()).toBe('Give it a title');
    expect(save()).toMatchObject({ label: 'Publish project', disabled: true });
  });

  it('opens empty without any, and refuses a link it cannot take', async () => {
    await open({});
    expect(state.api.getPostCreationDraft).not.toHaveBeenCalled();
    expect(standing()).toBe('Add at least one shot');
    act(() => tree.unmount());
    await open({ generationIds: 'not-an-id' });
    expect(failure()!.title).toBe('These creations can’t go in one project');
    expect(all('shot-list')).toHaveLength(0);
  });

  it('sends the whole project under one key, and goes to it', async () => {
    choose(A, B);
    await open({ generationIds: `${A},${B}` });
    write('Title', 'King of Anime');
    write('Story', '  How it was made ');
    act(() => list().onTitle(A, 'The arrival'));
    act(() => list().onMove(A, 1));
    await press('choice-chip', 'Private');
    expect(standing()).toBe('2 shots · Private');
    expect(save().label).toBe('Save project');

    await pressSave();
    expect(sentForm()).toMatchObject({
      project: 'true',
      generationIds: JSON.stringify([B, A]),
      shotTitles: JSON.stringify([null, 'The arrival']),
      title: 'King of Anime',
      body: 'How it was made',
      visibility: 'private',
      isNsfw: 'false',
    });
    expect(state.api.createPost.mock.calls[0]![1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(library).toMatchObject({ active: false, ids: [] });
    expect(state.router.replace).toHaveBeenCalledWith({ pathname: '/(tabs)/profile', params: { tab: 'posts', postId: POST, published: '1' } });
  });

  it('keeps the key for a retry of an answer that never came, and takes a new one after a refusal', async () => {
    state.api.createPost
      .mockRejectedValueOnce(new ApiError('Could not reach the server.', 0))
      .mockRejectedValueOnce(new ApiError('Shot titles are limited to 80 characters.', 400, { code: 'PROJECT_SHOT_TITLE' }, undefined, 'PROJECT_SHOT_TITLE'));
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    await pressSave();
    expect(failure()).toMatchObject({ title: 'Could not publish this project', body: 'Could not reach the server.' });
    expect(save().loading).toBe(false);
    await pressSave();
    await pressSave();
    const keys = state.api.createPost.mock.calls.map((call) => call[1]);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
    expect(failure()).toBeUndefined();
  });

  it('says a project the server kept as a draft is one, and one it covered', async () => {
    state.api.createPost.mockRejectedValueOnce(new ApiError('It was saved privately.', 409, { postId: POST }, undefined, 'POST_SAVED_AS_DRAFT'));
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    await pressSave();
    expect(state.message).toHaveBeenCalledWith({ title: 'Saved as a draft', message: 'It was saved privately.' });
    expect(state.router.replace).toHaveBeenCalledWith({ pathname: '/(tabs)/profile', params: { tab: 'posts', postId: POST } });

    act(() => tree.unmount());
    state.message.mockClear();
    state.api.createPost.mockResolvedValueOnce({ success: true, postId: POST, visibility: 'public', isNsfw: true });
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    await pressSave();
    expect(state.message).toHaveBeenCalledWith({ title: 'Marked as mature', message: 'Saved, and covered as mature because of what is in it.' });
  });

  it('asks for the name and handle a public one needs, then sends it again', async () => {
    const refusal = new ApiError('Choose a handle first.', 400, { field: 'profile' });
    state.api.createPost.mockRejectedValueOnce(refusal);
    const unregister = registerPublicIdentityPresenter((done) => done({ status: 'saved', profile: {} as never }));
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    await pressSave();
    unregister();
    expect(state.api.createPost).toHaveBeenCalledTimes(2);
    expect(state.router.replace).toHaveBeenCalledOnce();

    act(() => tree.unmount());
    state.api.createPost.mockReset().mockRejectedValue(refusal);
    const putAway = registerPublicIdentityPresenter((done) => done({ status: 'cancelled' }));
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    await pressSave();
    putAway();
    // Nothing went wrong: the project is as it was, to send again.
    expect(state.api.createPost).toHaveBeenCalledOnce();
    expect(failure()).toBeUndefined();
    expect(save()).toMatchObject({ disabled: false, loading: false });
  });
});

describe('the shots', () => {
  it('adds more, says which could not go in, and takes the add back in one press', async () => {
    await open({ generationIds: A });
    state.api.getPostCreationDraft.mockResolvedValueOnce({
      success: true, items: [item(B)], suggestedTitle: '',
      leftOut: [{ generationId: C, name: 'Street', code: 'CREATION_ITEM_NEEDS_PAID_RECIPE', error: 'One of these sells its recipe.' }],
    });
    await press('secondary-button', 'Add shots');
    expect(one('shot-picker').props).toMatchObject({ visible: true, room: 49, inProject: new Set([A]) });
    expect(await add([B, C])).toBeNull();

    expect(one('shot-picker').props.visible).toBe(false);
    expect(shots()).toEqual([A, B]);
    expect(list().reveal).toBe(B);
    const notice = tree.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'project-left-out')[0]!;
    expect(JSON.stringify(notice.findAll((node) => String(node.type) === 'app-text').map((node) => node.props.children)))
      .toContain('“Street”: its recipe is sold, and a project’s recipe is free.');

    const undo = undoBar()!.findAll((node) => String(node.type) === 'pressable');
    expect(undo[0]!.props.accessibilityLabel).toBe('Undo: 1 shot added');
    act(() => { (undo[0]!.props.onPress as () => void)(); });
    expect(shots()).toEqual([A]);
    expect(undoBar()).toBeUndefined();
  });

  it('says where they were chosen that none could go in, or that they could not be read', async () => {
    await open({ generationIds: A });
    state.api.getPostCreationDraft.mockResolvedValueOnce({ success: true, items: [], suggestedTitle: '', leftOut: [{ generationId: C, name: null, code: 'CREATION_ITEM_NOT_AVAILABLE', error: '' }] });
    expect(await add([C])).toBe('One creation: it is archived or no longer available.');
    state.api.getPostCreationDraft.mockRejectedValueOnce(new ApiError('Could not reach the server.', 0));
    expect(await add([B])).toBe('Could not reach the server.');
    expect(shots()).toEqual([A]);
  });

  // Review of #1169, finding 5: the shots landed after Close, or were lost with a save pressed meanwhile.
  it('lets go of an add whose sheet was closed, and leaves the sheet opened since alone', async () => {
    await open({ generationIds: A });
    await press('secondary-button', 'Add shots');
    let arrive: (draft: unknown) => void = () => undefined;
    state.api.getPostCreationDraft.mockImplementationOnce(() => new Promise((resolve) => { arrive = resolve; }));
    let late: Promise<string | null> = Promise.resolve('');
    act(() => { late = picker().onAdd([B]); });
    act(() => picker().onClose());
    expect(picker().visible).toBe(false);
    await press('secondary-button', 'Add shots');
    await act(async () => { arrive({ success: true, items: [item(B)], suggestedTitle: '' }); });
    await settle();
    expect(await late).toBeNull();
    expect(shots()).toEqual([A]);
    expect(undoBar()).toBeUndefined();
    expect(picker().visible).toBe(true);

    expect(await add([B])).toBeNull();
    expect(shots()).toEqual([A, B]);
    expect(picker().visible).toBe(false);
  });

  // Finding 22: a letter in one title drew all fifty rows again.
  it('hands its list the same callbacks while a title is typed', async () => {
    await open({ generationIds: `${A},${B}` });
    const { onMove, onTitle, onRemove } = list();
    act(() => onTitle(B, 'The fall'));
    expect(list()).toMatchObject({ onMove, onTitle, onRemove });
    // And they speak of the list as it is by then.
    act(() => onRemove(B));
    expect(undoBar()!.findAll((node) => String(node.type) === 'pressable')[0]!.props.accessibilityLabel).toBe('Undo: Removed The fall');
  });

  it('puts a removed shot back in its place, with what was typed since elsewhere', async () => {
    await open({ generationIds: `${A},${B},${C}` });
    act(() => list().onTitle(B, 'The fall'));
    act(() => list().onRemove(B));
    expect(shots()).toEqual([A, C]);
    act(() => list().onTitle(C, 'The end'));
    const undo = undoBar()!.findAll((node) => String(node.type) === 'pressable')[0]!;
    expect(undo.props.accessibilityLabel).toBe('Undo: Removed The fall');
    act(() => { (undo.props.onPress as () => void)(); });
    expect(shots()).toEqual([A, `${B}:The fall`, `${C}:The end`]);
  });

  it('turns the order round, and back', async () => {
    await open({ generationIds: `${A},${B},${C}` });
    await press('icon-button', 'Reverse the order');
    expect(shots()).toEqual([C, B, A]);
    act(() => { (undoBar()!.findAll((node) => String(node.type) === 'pressable')[0]!.props.onPress as () => void)(); });
    expect(shots()).toEqual([A, B, C]);
  });

  it('is mature while it holds a creation that is, whatever its creator says', async () => {
    state.api.getPostCreationDraft.mockResolvedValueOnce({ success: true, items: [item(A), item(B, { isNsfw: true })], suggestedTitle: '' });
    await open({ generationIds: `${A},${B}` });
    write('Title', 'King of Anime');
    expect(one('toggle-row').props).toMatchObject({ value: true, disabled: true });
    act(() => list().onRemove(B));
    expect(one('toggle-row').props).toMatchObject({ value: false, disabled: false });
    act(() => { (undoBar()!.findAll((node) => String(node.type) === 'pressable')[0]!.props.onPress as () => void)(); });
    await pressSave();
    expect(sentForm().isNsfw).toBe('true');
  });
});

describe('the final cut', () => {
  const file = { uri: 'file:///cut.mp4', type: 'video', fileName: 'cut.mp4', mimeType: 'video/mp4', duration: 177_000, fileSize: 1000 };

  it('goes up as it is chosen, and the save waits for it', async () => {
    let done: (value: unknown) => void = () => undefined;
    let report: (progress: { bytesSent: number; totalBytes: number }) => void = () => undefined;
    state.pickMediaList.mockResolvedValue([file]);
    state.uploadPickedMedia.mockImplementation((_uri: string, options: { onProgress: typeof report }) => {
      report = options.onProgress;
      return new Promise((resolve) => { done = resolve; });
    });
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    act(() => cut().pick());
    expect(standing()).toBe('Uploading the final cut · 0%');
    await settle();
    act(() => report({ bytesSent: 430, totalBytes: 1000 }));
    expect(standing()).toBe('Uploading the final cut · 43%');
    expect(save().disabled).toBe(true);

    await act(async () => { done({ storagePath: 'staged/cut.mp4', fileName: 'cut.mp4', mimeType: 'video/mp4' }); });
    await settle();
    expect(standing()).toBe('1 shot · Public');
    await pressSave();
    expect(JSON.parse(sentForm().finalCut!)).toEqual({ storagePath: 'staged/cut.mp4', originalName: 'cut.mp4', contentType: 'video/mp4', durationSeconds: 177 });
  });

  // Finding 10: up to 250 MB went up for an editor nobody was in.
  it('is asked about from the moment one is chosen, and stays down if the editor is left before the phone hands it over', async () => {
    let handOver: (files: unknown[]) => void = () => undefined;
    state.pickMediaList.mockImplementation(() => new Promise((resolve) => { handOver = resolve; }));
    await open({ generationIds: A });
    expect(state.navigation.prevent).toBe(false);
    act(() => cut().pick());
    expect(state.navigation.prevent).toBe(true);
    goAway();
    await act(async () => { handOver([file]); });
    await settle();
    expect(state.uploadPickedMedia).not.toHaveBeenCalled();
  });

  it('is offered to go up again when it did not, or when the server cannot use it', async () => {
    state.pickMediaList.mockResolvedValue([file]);
    state.uploadPickedMedia.mockRejectedValueOnce(new Error('The connection was lost.')).mockResolvedValue({ storagePath: 'staged/cut.mp4', fileName: 'cut.mp4', mimeType: 'video/mp4' });
    await open({ generationIds: A });
    write('Title', 'King of Anime');
    act(() => cut().pick());
    await settle();
    expect(cut().cut).toMatchObject({ status: 'failed', message: 'The connection was lost.' });
    expect(standing()).toBe('The final cut did not upload');
    act(() => cut().retry());
    await settle();
    expect(cut().cut).toMatchObject({ status: 'staged' });

    state.api.createPost.mockRejectedValueOnce(new ApiError('Upload the final cut again.', 400, { field: 'finalCut' }, undefined, 'PROJECT_FINAL_CUT'));
    await pressSave();
    expect(cut().cut).toMatchObject({ status: 'failed', message: 'Upload the final cut again.' });
    expect(failure()!.body).toBe('Upload the final cut again.');
  });
});

describe('changing a project', () => {
  it('opens on it, and sends it whole on what it was opened on', async () => {
    await open({ postId: POST });
    expect(one('stack-screen').props.options).toEqual({ title: 'Edit Project', gestureEnabled: true });
    expect(shots()).toEqual(['m1:The arrival', 'm2']);
    // Nothing changed yet: there is nothing to save.
    expect(save()).toMatchObject({ label: 'Save changes', disabled: true });

    act(() => list().onMove('m2', 0));
    await add([C]);
    await press('choice-chip', 'Public');
    expect(save().label).toBe('Publish project');
    await pressSave();
    expect(state.api.saveProject).toHaveBeenCalledWith(POST, {
      base: [{ mediaId: 'cut', title: null }, { mediaId: 'm1', title: 'The arrival' }, { mediaId: 'm2', title: null }],
      shots: [{ mediaId: 'm2', title: null }, { mediaId: 'm1', title: 'The arrival' }, { generationId: C, title: null }],
      finalCut: { mediaId: 'cut' },
      title: 'King of Anime',
      body: 'How it was made',
      visibility: 'public',
      isNsfw: false,
    });
    expect(state.lanes).toHaveBeenCalledWith(client, state.api, POST, 'public');
    expect(state.invalidatedEdit).toHaveBeenCalledWith(client, 'creator-1', POST);
    expect(state.router.back).toHaveBeenCalledOnce();
    expect(state.router.replace).not.toHaveBeenCalled();
  });

  it('gives one taken out and added again its row and title back', async () => {
    await open({ postId: POST });
    act(() => list().onRemove('m1'));
    await add([A]);
    expect(shots()).toEqual(['m2', 'm1:The arrival']);
  });

  it('takes the final cut off, and lets it be kept after all', async () => {
    await open({ postId: POST });
    act(() => cut().remove());
    expect(cut().cut).toBeNull();
    expect(save().disabled).toBe(false);
    act(() => cut().restore());
    expect(save().disabled).toBe(true);
    act(() => cut().remove());
    await pressSave();
    expect(state.api.saveProject.mock.calls[0]![1]).toMatchObject({ finalCut: null });
  });

  it('names the shot a save was refused for, and reloads a project changed elsewhere', async () => {
    state.api.saveProject
      .mockRejectedValueOnce(new ApiError('One of these is archived.', 400, { generationId: C }, undefined, 'CREATION_ITEM_NOT_AVAILABLE'))
      .mockRejectedValueOnce(new ApiError('This project was changed somewhere else. Reload it to go on from there.', 409, {}, undefined, 'PROJECT_CHANGED'));
    await open({ postId: POST });
    await add([C]);
    await pressSave();
    expect(failure()).toMatchObject({ title: 'Could not save this project', body: 'Shot 3: it is archived or no longer available.' });
    expect(all('secondary-button').map((node) => node.props.label)).not.toContain('Reload');

    await pressSave();
    state.api.getOwnerPost.mockResolvedValue({ success: true, post: saved({ projectShots: [row('m1', A, 'The arrival')] }) });
    await press('secondary-button', 'Reload');
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Reload this project?', destructive: true }));
    expect(shots()).toEqual(['m1:The arrival']);
    expect(failure()).toBeUndefined();
  });

  // Finding 21: they had agreed to lose their changes, and nothing happened.
  it('says when a reload did not come through, with the changes still there', async () => {
    state.api.saveProject.mockRejectedValue(new ApiError('This project was changed somewhere else.', 409, {}, undefined, 'PROJECT_CHANGED'));
    await open({ postId: POST });
    act(() => list().onRemove('m1'));
    await pressSave();
    state.api.getOwnerPost.mockRejectedValueOnce(new ApiError('Down', 500));
    await press('secondary-button', 'Reload');
    expect(failure()).toMatchObject({ title: 'Could not reload this project', body: 'Check your connection, then try again.' });
    expect(shots()).toEqual(['m2']);
    // Nor does a session that ends now take them: the read failed, and the editor is open all the same.
    state.user = null;
    act(() => { tree.update(screen()); });
    expect(shots()).toEqual(['m2']);
    state.user = { id: 'creator-1' };
    act(() => { tree.update(screen()); });
    expect(all('secondary-button').find((node) => node.props.label === 'Reload')!.props.loading).toBe(false);
    await press('secondary-button', 'Reload');
    expect(shots()).toEqual(['m1:The arrival', 'm2']);
    expect(failure()).toBeUndefined();
  });

  it('opens on Public from Share, and shares the link once saved', async () => {
    state.share.mockResolvedValue({ action: 'sharedAction' });
    await open({ postId: POST, shareAfterPublish: '1' });
    expect(save()).toMatchObject({ label: 'Publish project', disabled: false });
    await pressSave();
    expect(JSON.stringify(state.share.mock.calls[0])).toContain(`/showcase/${POST}`);
    expect(state.api.shareShowcasePost).toHaveBeenCalledWith(POST, { sourceSurface: 'my-creations' });
    expect(state.router.back).toHaveBeenCalledOnce();
  });

  it('hands any other post to its own editor, and offers to try a failed read again', async () => {
    state.api.getOwnerPost.mockResolvedValueOnce({ success: true, post: saved({ mediaItems: [{ id: 'x', mediaKind: 'image', url: 'u' }], projectShots: undefined }) });
    await open({ postId: POST });
    expect(one('redirect').props.href).toBe(`/post/new?postId=${POST}`);
    act(() => tree.unmount());
    client.clear();
    state.api.getOwnerPost.mockRejectedValueOnce(new ApiError('Down', 500));
    await open({ postId: POST });
    expect(failure()!.title).toBe('Could not load this project');
    await press('secondary-button', 'Retry');
    expect(shots()).toEqual(['m1:The arrival', 'm2']);
  });
});

describe('leaving the editor', () => {
  const leave = async () => {
    act(() => { state.navigation.onPrevent!({ data: { action: { type: 'GO_BACK' } } }); });
    await settle();
  };

  it('asks only where there is something to lose', async () => {
    await open({ generationIds: A });
    // The creations chosen are still chosen in the library.
    expect(state.navigation.prevent).toBe(false);
    write('Title', 'King of Anime');
    expect(state.navigation.prevent).toBe(true);
    expect(one('stack-screen').props.options).toMatchObject({ gestureEnabled: false });
    state.confirm.mockResolvedValueOnce(false);
    await leave();
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Leave this project?', confirmLabel: 'Leave', destructive: true }));
    expect(state.navigation.dispatchSync).not.toHaveBeenCalled();
    await leave();
    expect(state.navigation.dispatchSync).toHaveBeenCalledOnce();
  });

  it('says a save goes on without it, and tells of one that then fails', async () => {
    let refuse: (error: Error) => void = () => undefined;
    state.api.saveProject.mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
    await open({ postId: POST });
    write('Title', 'King of Anime, part 1');
    await pressSave();
    expect(save().loading).toBe(true);
    await leave();
    expect(state.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Leave while it saves?' }));
    goAway();
    await act(async () => { refuse(new ApiError('The connection was lost.', 0)); });
    await settle();
    expect(state.message).toHaveBeenCalledWith({ title: 'Your project was not saved', message: 'The connection was lost.' });
    expect(state.router.back).not.toHaveBeenCalled();
  });

  it('tells a creator who left where the save ended otherwise than they asked, and nothing else', async () => {
    const leaveWith = async (answer: object) => {
      let done: (answer: unknown) => void = () => undefined;
      state.api.saveProject.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
      await open({ postId: POST });
      write('Title', 'King of Anime, part 1');
      await pressSave();
      await leave();
      goAway();
      await act(async () => { done({ success: true, postId: POST, visibility: 'public', ...answer }); });
      await settle();
    };
    await leaveWith({ savedAsDraft: true, message: 'It was saved privately.' });
    expect(state.message).toHaveBeenLastCalledWith({ title: 'Saved as a draft', message: 'It was saved privately.' });
    await leaveWith({ isNsfw: true });
    expect(state.message).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Marked as mature' }));
    await leaveWith({});
    expect(state.message).toHaveBeenCalledTimes(2);
    expect(state.router.back).not.toHaveBeenCalled();
  });

  it('waits for the answer to that question before it goes by itself', async () => {
    let done: (answer: unknown) => void = () => undefined;
    let answer: (leaves: boolean) => void = () => undefined;
    state.api.saveProject.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    state.confirm.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await open({ postId: POST });
    write('Title', 'King of Anime, part 1');
    await pressSave();
    await leave();
    await act(async () => { done({ success: true, postId: POST, visibility: 'private' }); });
    await settle();
    expect(state.router.back).not.toHaveBeenCalled();
    await act(async () => { answer(false); });
    await settle();
    expect(state.router.back).toHaveBeenCalledOnce();
  });

  /** Back pressed while a save is out: the question stays up until `answer`, the save out until `lands` or `fails`. */
  const askWhileSaving = async (params: Record<string, string>) => {
    let end = { done: (_answer: unknown) => undefined as void, fail: (_error: Error) => undefined as void };
    let reply: (leaves: boolean) => void = () => undefined;
    (params.postId ? state.api.saveProject : state.api.createPost)
      .mockImplementation(() => new Promise((resolve, reject) => { end = { done: resolve, fail: reject }; }));
    state.confirm.mockImplementation(() => new Promise((resolve) => { reply = resolve; }));
    await open(params);
    write('Title', 'King of Anime, part 1');
    await pressSave();
    await leave();
    const then = async (run: () => void) => { await act(async () => run()); await settle(); };
    return {
      lands: () => then(() => end.done({ success: true, postId: POST, visibility: 'private' })),
      fails: (error: Error = new ApiError('The connection was lost.', 0)) => then(() => end.fail(error)),
      answer: (leaves: boolean) => then(() => reply(leaves)),
    };
  };

  // Finding 1: the failure was written on the page behind the question, and Leave took the page and the changes with it.
  it('tells of a save that failed behind the question once it is answered, wherever they are then', async () => {
    const left = await askWhileSaving({ postId: POST });
    await left.fails();
    expect(failure()).toBeUndefined();
    await left.answer(true);
    expect(state.navigation.dispatchSync).toHaveBeenCalledOnce();
    expect(state.message).toHaveBeenCalledWith({ title: 'Your project was not saved', message: 'The connection was lost.' });
    act(() => tree.unmount());
    state.message.mockClear();

    const stayed = await askWhileSaving({ postId: POST });
    await stayed.fails();
    await stayed.answer(false);
    expect(failure()).toMatchObject({ title: 'Could not save this project', body: 'The connection was lost.' });
    expect(save()).toMatchObject({ loading: false, disabled: false });
    expect(state.message).not.toHaveBeenCalled();
  });

  it('tells of one that needed a name and a handle they did not give after leaving', async () => {
    const putAway = registerPublicIdentityPresenter((done) => done({ status: 'cancelled' }));
    const left = await askWhileSaving({ generationIds: A });
    await left.answer(true);
    goAway();
    await left.fails(new ApiError('Choose a handle first.', 400, { field: 'profile' }));
    putAway();
    expect(state.message).toHaveBeenCalledWith({ title: 'Your project was not saved', message: 'A project everyone can see needs your name and handle.' });
  });

  // Finding 4: the editor went back by itself as well, over the Leave they had pressed.
  it('goes once when they choose Leave on a save that has landed', async () => {
    const editing = await askWhileSaving({ postId: POST });
    await editing.lands();
    await editing.answer(true);
    expect(state.navigation.dispatchSync).toHaveBeenCalledOnce();
    expect(state.router.back).not.toHaveBeenCalled();
    act(() => tree.unmount());

    const making = await askWhileSaving({ generationIds: A });
    await making.lands();
    await making.answer(true);
    expect(state.navigation.dispatchSync).toHaveBeenCalledTimes(2);
    expect(state.router.replace).not.toHaveBeenCalled();
  });

  // Second look, finding 1: the choice went as Leave was pressed, and a save that then failed left neither it nor the project.
  it('leaves the library its choice until the project made of it is saved', async () => {
    choose(B, A);
    const failed = await askWhileSaving({ generationIds: `${B},${A}` });
    await failed.answer(true);
    goAway();
    await failed.fails();
    expect(state.message).toHaveBeenCalledWith(expect.objectContaining({ title: 'Your project was not saved' }));
    expect(library.ids).toEqual([B, A]);
    act(() => tree.unmount());

    // One that lands once they have left ends it: chosen still, it would make a second.
    const late = await askWhileSaving({ generationIds: `${B},${A}` });
    await late.answer(true);
    goAway();
    await late.lands();
    expect(library).toMatchObject({ active: false, ids: [] });
  });

  // Finding 8, and its other half: a project made from New Post ended a choice it had nothing to do with.
  it('never ends a choice the project was not made of', async () => {
    choose(A);
    const making = await askWhileSaving({ generationIds: A });
    await making.answer(true);
    goAway();
    choose(B);
    await making.lands();
    expect(library.ids).toEqual([A, B]);
    act(() => tree.unmount());

    state.api.createPost.mockResolvedValue({ success: true, postId: POST, visibility: 'public' });
    await open({ generationIds: C });
    write('Title', 'King of Anime');
    await pressSave();
    expect(state.router.replace).toHaveBeenCalledOnce();
    expect(library.ids).toEqual([A, B]);
  });

  // Second look, finding 3: a session that ends moves the app on, which asks again in the first question's place.
  it('waits for a question asked since as well, before it says how the save ended', async () => {
    const saving = await askWhileSaving({ postId: POST });
    await saving.fails();
    let answerAgain: (leaves: boolean) => void = () => undefined;
    state.confirm.mockImplementation(() => new Promise((resolve) => { answerAgain = resolve; }));
    await leave();
    // The dialog answers the question it replaced.
    await saving.answer(false);
    expect(failure()).toBeUndefined();
    await act(async () => answerAgain(true));
    await settle();
    expect(state.message).toHaveBeenCalledWith({ title: 'Your project was not saved', message: 'The connection was lost.' });
  });
});

// Second look, finding 4: a page opened over the editor, from a notification, was turned into Profile, or closed.
describe('a save that lands under another screen', () => {
  const show = async (isFocused: boolean) => {
    state.isFocused = isFocused;
    act(() => { tree.update(screen()); });
    await settle();
  };
  const saveUnder = async (params: Record<string, string>) => {
    let land: (answer: unknown) => void = () => undefined;
    (params.postId ? state.api.saveProject : state.api.createPost).mockImplementation(() => new Promise((resolve) => { land = resolve; }));
    await open(params);
    write('Title', 'King of Anime, part 1');
    await pressSave();
    await show(false);
    await act(async () => { land({ success: true, postId: POST, visibility: 'public' }); });
    await settle();
  };

  it('goes to the new project once the editor is in front again', async () => {
    await saveUnder({ generationIds: A });
    expect(state.router.replace).not.toHaveBeenCalled();
    // Saved: there is nothing left to press, or to lose.
    expect(save()).toMatchObject({ disabled: true, loading: true });
    expect(state.navigation.prevent).toBe(false);
    await show(true);
    expect(state.router.replace).toHaveBeenCalledWith({ pathname: '/(tabs)/profile', params: { tab: 'posts', postId: POST, published: '1' } });
    await show(false);
    await show(true);
    expect(state.router.replace).toHaveBeenCalledOnce();
  });

  it('shares an edited one, and closes the editor, from the editor', async () => {
    state.share.mockResolvedValue({ action: 'sharedAction' });
    await saveUnder({ postId: POST, shareAfterPublish: '1' });
    expect(state.share).not.toHaveBeenCalled();
    expect(state.router.back).not.toHaveBeenCalled();
    await show(true);
    expect(state.share).toHaveBeenCalledOnce();
    expect(state.router.back).toHaveBeenCalledOnce();
  });
});

// Finding 24: everything typed went with the session.
describe('a session that ends under the editor', () => {
  it('leaves the work where it is, to sign in again over and save', async () => {
    await open({ postId: POST, shareAfterPublish: '1' });
    write('Title', 'King of Anime, part 1');
    state.user = null;
    act(() => { tree.update(screen()); });
    expect(shots()).toEqual(['m1:The arrival', 'm2']);
    expect(standing()).toBe('You were signed out');
    expect(save()).toMatchObject({ label: 'Sign in', disabled: false, loading: false });
    // Nothing that needs the account is offered meanwhile.
    expect(all('secondary-button').find((node) => node.props.label === 'Add shots')!.props.disabled).toBe(true);
    await pressSave();
    expect(state.api.saveProject).not.toHaveBeenCalled();
    // The whole address: going back to a screen gives it the parameters asked for, and this one is built by them.
    expect(state.router.push).toHaveBeenCalledWith({ pathname: '/auth', params: { returnTo: `/post/project?postId=${POST}&shareAfterPublish=1` } });

    state.user = { id: 'creator-1' };
    act(() => { tree.update(screen()); });
    await settle();
    expect(state.api.getOwnerPost).toHaveBeenCalledOnce();
    await pressSave();
    expect(state.api.saveProject.mock.calls[0]![1]).toMatchObject({ title: 'King of Anime, part 1' });
  });

  // Seen on the emulator: "Could not save this project. Unauthorized", the server's word for it.
  it('says a save refused for it in the app’s words', async () => {
    state.api.saveProject.mockRejectedValueOnce(new ApiError('Unauthorized', 401));
    await open({ postId: POST });
    write('Title', 'King of Anime, part 1');
    await pressSave();
    expect(failure()).toMatchObject({ title: 'Could not save this project', body: 'Your session ended before it was saved.' });
  });

  it('shows another account nothing of it', async () => {
    await open({ generationIds: `${B},${A}` });
    write('Title', 'King of Anime');
    state.user = null;
    act(() => { tree.update(screen()); });
    await pressSave();
    expect(state.router.push).toHaveBeenCalledWith({ pathname: '/auth', params: { returnTo: `/post/project?generationIds=${B},${A}` } });
    state.user = { id: 'creator-2' };
    act(() => { tree.update(screen()); });
    await settle();
    expect(all('text-input').map((node) => node.props.value)).toEqual(['', '']);
  });

  it('asks for an account where none was signed in', async () => {
    state.user = null;
    await open({ postId: POST });
    expect(all('shot-list')).toHaveLength(0);
    expect(one('section-title').props.title).toBe('Sign in to make a project.');
    expect(state.api.getOwnerPost).not.toHaveBeenCalled();
  });
});
