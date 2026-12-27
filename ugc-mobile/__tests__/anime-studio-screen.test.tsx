import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = Record<string, unknown> & { children?: React.ReactNode };

const api = vi.hoisted(() => ({
  quoteAnimeStudio: vi.fn(),
  listAnimeStudioRuns: vi.fn(),
  startAnimeStudioRun: vi.fn(),
  getAnimeStudioRun: vi.fn(),
  resumeAnimeStudioRun: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  state: {
    api: null as unknown,
    user: { id: 'user-1' } as { id: string } | null,
    identityUserId: 'user-1',
    credits: 500 as number | null,
    refreshProfile: vi.fn(async () => undefined),
    updateCredits: vi.fn((credits: number | null) => { auth.state.credits = credits; }),
  },
}));
const runs = vi.hoisted(() => ({ invalidateActiveGenerations: vi.fn() }));
const routes = vi.hoisted(() => ({ push: vi.fn() }));
const sheets = vi.hoisted(() => ({ showActionSheet: vi.fn() }));
const said = vi.hoisted(() => ({ announceQueued: vi.fn() }));
const media = vi.hoisted(() => ({ pickMedia: vi.fn(), uploadPickedMedia: vi.fn() }));
const keys = vi.hoisted(() => ({ made: 0 }));
const keyboard = vi.hoisted(() => ({ dismiss: vi.fn() }));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Keyboard: keyboard,
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  TextInput: (props: MockProps) => React.createElement('text-input', props),
  StyleSheet: { flatten: (style: unknown) => Object.assign({}, ...[style].flat(Infinity)) },
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('expo-image', () => ({ Image: (props: MockProps) => React.createElement('image', props) }));
vi.mock('expo-router', () => ({ router: routes }));
vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(name, props);
  return {
    ArrowRight: icon('arrow-right'),
    ChevronDown: icon('chevron-down'),
    Clapperboard: icon('clapperboard'),
    ImagePlus: icon('image-plus'),
    Plus: icon('plus'),
    RefreshCw: icon('refresh-cw'),
    Sparkles: icon('sparkles'),
    Square: icon('square'),
    SquareCheck: icon('square-check'),
    X: icon('x'),
  };
});
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@/components/keyboard-aware', () => ({
  KeyboardAvoidingArea: ({ children }: MockProps) => React.createElement('keyboard-area', null, children),
  KeyboardInsetScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll', props, children),
}));
vi.mock('@/components/media-preview', () => ({ MediaPreview: (props: MockProps) => React.createElement('media-preview', props) }));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  Card: ({ children, ...props }: MockProps) => React.createElement('card', props, children),
  Pill: (props: MockProps) => React.createElement('pill', props),
  PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
  StatusBlock: (props: MockProps) => React.createElement('status-block', props),
}));
vi.mock('@/lib/accessibility-announcement', () => said);
vi.mock('@/lib/action-sheet', () => sheets);
vi.mock('@/lib/active-generations', () => runs);
vi.mock('@/lib/ai-data-consent', () => ({ withAiDataConsent: async (action: () => void) => action() }));
vi.mock('@/lib/api-client', () => ({
  ApiError: class ApiError extends Error {
    constructor(message: string, public status: number, public details?: unknown, public requestId?: string, public code?: string) {
      super(message);
    }
  },
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth.state }));
vi.mock('@/lib/haptics', () => ({ haptic: { light: vi.fn(), select: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/media', () => media);
vi.mock('@/lib/post-create-key', () => ({ createPostCreateKey: () => `key-${++keys.made}` }));
vi.mock('@/lib/pricing', () => ({ formatCreditAmount: (value: number) => value.toLocaleString('en-US') }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSidePadding: (base: number) => ({ paddingHorizontal: base }) }));
vi.mock('@/lib/use-readable-column', () => ({ useReadableColumn: () => ({ width: 640, inset: 120 }) }));

import { StyleSheet } from 'react-native';

import { AnimeStudioScreen } from '../components/anime-studio-screen';
import {
  ANIME_STUDIO_IDEA_PLACEHOLDER,
  ANIME_STUDIO_NAME,
  ANIME_STUDIO_POLL_MS,
  ANIME_STUDIO_TAGLINE,
  EDIT_IF_REFUSED_LABEL,
} from '../lib/anime-studio-policy/anime-studio-policy';
import { ApiError } from '../lib/api-client';

const NO_ANSWER = 'No answer came back. Press Try again: the same scene is never started twice.';
const PAUSED = 'Anime Studio is paused for now.';

/** A refusal for credits as the server sends it, with the balance it counted (contracts/mobile-api-v1.json). */
const refusedForCredits = (counted: { remainingCredits?: number }) => new ApiError(
  'This scene costs 100 credits and you have less.', 402, { costCredits: 100, ...counted }, undefined, 'INSUFFICIENT_CREDITS',
);
/** The key each start was sent under. */
const sentKeys = () => api.startAnimeStudioRun.mock.calls.map((call) => call[1]);

function runAnswer(overrides: Record<string, unknown> = {}) {
  return {
    id: 'run-1',
    status: 'writing',
    stageLabel: 'Writing the scene',
    idea: 'a ronin vs a mecha',
    settings: { durationSeconds: 10, quality: '480p' },
    quotedCredits: 100,
    ...overrides,
  };
}

const settle = () => renderer.act(async () => { await vi.advanceTimersByTimeAsync(0); });

async function open() {
  let tree!: renderer.ReactTestRenderer;
  await renderer.act(async () => { tree = renderer.create(<AnimeStudioScreen />); });
  await settle();
  return tree;
}

const hosts = (tree: renderer.ReactTestRenderer, type: string) => tree.root.findAll((node) => String(node.type) === type);
const field = (tree: renderer.ReactTestRenderer) => hosts(tree, 'text-input')[0];
/** The screen's one coral button, whatever it says. */
function button(tree: renderer.ReactTestRenderer) {
  const buttons = hosts(tree, 'primary-button');
  expect(buttons).toHaveLength(1);
  return buttons[0].props as MockProps & { label: string; disabled?: boolean; loading?: boolean; onPress: () => void };
}
const secondary = (tree: renderer.ReactTestRenderer, label: string) => hosts(tree, 'secondary-button').find((node) => node.props.label === label);
/** What a screen reader calls it: the pictures' own buttons have no words drawn on them. */
const named = (tree: renderer.ReactTestRenderer, label: string) => hosts(tree, 'pressable').find((node) => node.props.accessibilityLabel === label);
const words = (tree: renderer.ReactTestRenderer) => hosts(tree, 'text').map((node) => node.props.children).filter((value) => typeof value === 'string');
const errors = (tree: renderer.ReactTestRenderer) => hosts(tree, 'status-block').filter((node) => node.props.tone === 'danger').map((node) => node.props.title);

/** The screen drawn again, as a change in who is signed in or what they hold draws it. */
async function redraw(tree: renderer.ReactTestRenderer) {
  await renderer.act(async () => { tree.update(<AnimeStudioScreen />); });
  await settle();
}
async function type(tree: renderer.ReactTestRenderer, idea: string) {
  await renderer.act(async () => { field(tree).props.onChangeText(idea); });
}
async function press(action: () => void) {
  await renderer.act(async () => { action(); });
  await settle();
}
/** The chip's menu as the test runner's fallback opens it: a sheet with the menu's own rows. */
async function pick(tree: renderer.ReactTestRenderer, chip: string, row: string) {
  await press(secondary(tree, chip)!.props.onPress);
  const request = sheets.showActionSheet.mock.calls.at(-1)![0] as { actions: { label: string; onPress: () => void }[] };
  await press(request.actions.find((action) => action.label === row)!.onPress);
}

describe('Anime Studio', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    keys.made = 0;
    Object.assign(auth.state, { api, user: { id: 'user-1' }, identityUserId: 'user-1', credits: 500 });
    api.quoteAnimeStudio.mockResolvedValue({ quote: { total: 100 } });
    api.listAnimeStudioRuns.mockResolvedValue({ runs: [] });
    api.startAnimeStudioRun.mockResolvedValue({ run: runAnswer() });
    api.getAnimeStudioRun.mockResolvedValue({ run: runAnswer() });
  });
  afterEach(() => vi.useRealTimers());

  it('is one box, one tick box and one button, and leaves its name to the header (owner, 2026-12-22)', async () => {
    const tree = await open();
    expect(words(tree)).toEqual([ANIME_STUDIO_TAGLINE, EDIT_IF_REFUSED_LABEL]);
    expect(words(tree)).not.toContain(ANIME_STUDIO_NAME);
    expect(field(tree).props).toMatchObject({ accessibilityLabel: 'Your idea', placeholder: ANIME_STUDIO_IDEA_PLACEHOLDER });
    expect(hosts(tree, 'secondary-button').map((node) => node.props.label)).toEqual(['Start frame', '10 s · 480p']);
    expect(button(tree)).toMatchObject({ label: 'Make it · 100 credits', disabled: true });
    // On a tablet it all stays in the readable column (docs/design/design-mobile.md).
    expect(hosts(tree, 'scroll')[0].props.contentContainerStyle).toMatchObject({ paddingHorizontal: 16 + 120 });
  });

  it('can be made once there is an idea and a price', async () => {
    let answer!: (value: unknown) => void;
    api.quoteAnimeStudio.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    expect(button(tree)).toMatchObject({ label: 'Make it', disabled: true });
    await press(() => answer({ quote: { total: 100 } }));
    expect(button(tree)).toMatchObject({ label: 'Make it · 100 credits', disabled: false });
    await type(tree, '   ');
    expect(button(tree).disabled).toBe(true);
  });

  it('picks the length and the quality from the chip, and prices the pick', async () => {
    const tree = await open();
    api.quoteAnimeStudio.mockResolvedValue({ quote: { total: 144 } });
    await pick(tree, '10 s · 480p', '15 seconds');
    expect(api.quoteAnimeStudio).toHaveBeenLastCalledWith({ settings: { durationSeconds: 15, quality: '480p' }, hasStartFrame: false }, expect.anything());
    expect(button(tree).label).toBe('Make it · 144 credits');
    expect(secondary(tree, '15 s · 480p')!.props.accessibilityLabel).toBe('Length and quality, 15 seconds, 480p');
    await pick(tree, '15 s · 480p', '1080p');
    expect(secondary(tree, '15 s · 1080p')).toBeTruthy();
  });

  it('asks for no new price when the value in use is picked again', async () => {
    const tree = await open();
    const asked = api.quoteAnimeStudio.mock.calls.length;
    await pick(tree, '10 s · 480p', '10 seconds');
    await pick(tree, '10 s · 480p', '480p');
    expect(api.quoteAnimeStudio).toHaveBeenCalledTimes(asked);
  });

  it('shows a picked start frame in the place of its button, and takes it out again', async () => {
    media.pickMedia.mockResolvedValue({ uri: 'file:///frame.jpg', mimeType: 'image/jpeg', fileName: 'frame.jpg', fileSize: 10 });
    const tree = await open();
    await press(secondary(tree, 'Start frame')!.props.onPress);
    expect(secondary(tree, 'Start frame')).toBeUndefined();
    expect(hosts(tree, 'image')[0].props.source).toEqual({ uri: 'file:///frame.jpg' });
    expect(api.quoteAnimeStudio).toHaveBeenLastCalledWith(expect.objectContaining({ hasStartFrame: true }), expect.anything());
    const remove = named(tree, 'Remove the start frame')!;
    expect(remove.props.style).toMatchObject({ width: 44, height: 44 });
    await press(remove.props.onPress);
    expect(hosts(tree, 'image')).toHaveLength(0);
    expect(secondary(tree, 'Start frame')).toBeTruthy();
  });

  /** Picks a picture for the frame whose button is pressed. */
  async function pickFrame(add: () => void, uri: string) {
    media.pickMedia.mockResolvedValueOnce({ uri });
    await press(add);
  }
  const addEnd = (tree: renderer.ReactTestRenderer) => named(tree, 'Add an end frame');
  const pictures = (tree: renderer.ReactTestRenderer) => hosts(tree, 'image').map((node) => (node.props.source as { uri: string }).uri);

  it('offers an end frame once there is a start frame, and films from one to the other (owner, 2026-12-22)', async () => {
    media.uploadPickedMedia.mockImplementation(async (uri: string) => ({ signedUrl: `https://cdn.test/${uri}`, storagePath: `user-1/${uri}` }));
    const tree = await open();
    expect(addEnd(tree)).toBeUndefined();
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    // Its place is the size of the picture that takes it, so nothing in the box moves.
    const place = StyleSheet.flatten(addEnd(tree)!.props.style({ pressed: false }));
    await pickFrame(addEnd(tree)!.props.onPress, 'end.jpg');
    expect(pictures(tree)).toEqual(['start.jpg', 'end.jpg']);
    expect(addEnd(tree)).toBeUndefined();
    const frame = named(tree, 'Remove the end frame')!.parent!.parent!.props.style;
    expect([frame.width, frame.height]).toEqual([place.width, place.height]);

    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(api.startAnimeStudioRun).toHaveBeenCalledWith(expect.objectContaining({
      startFrame: { url: 'https://cdn.test/start.jpg', storagePath: 'user-1/start.jpg' },
      endFrame: { url: 'https://cdn.test/end.jpg', storagePath: 'user-1/end.jpg' },
    }), 'key-1');

    // The next scene starts with neither.
    api.getAnimeStudioRun.mockResolvedValue({ run: runAnswer({ status: 'succeeded', stageLabel: 'Ready' }) });
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'next.jpg');
    expect(pictures(tree)).toEqual(['next.jpg']);
  });

  it('holds the end frame back without a start frame, and sends each picture up once', async () => {
    media.uploadPickedMedia.mockImplementation(async (uri: string) => ({ signedUrl: `https://cdn.test/${uri}`, storagePath: `user-1/${uri}` }));
    const uploaded = () => media.uploadPickedMedia.mock.calls.map((call) => call[0]);
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await pickFrame(addEnd(tree)!.props.onPress, 'end.jpg');
    await press(named(tree, 'Remove the start frame')!.props.onPress);
    expect(pictures(tree)).toEqual([]);
    expect(addEnd(tree)).toBeUndefined();

    // Another start frame in its place: the end frame is where it was.
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'other.jpg');
    expect(pictures(tree)).toEqual(['other.jpg', 'end.jpg']);
    api.startAnimeStudioRun.mockRejectedValueOnce(new ApiError('Network request failed', 0));
    await press(button(tree).onPress);
    expect(uploaded()).toEqual(['other.jpg', 'end.jpg']);
    // While that start's answer is unknown, what it was made from stays as it is.
    expect(named(tree, 'Remove the end frame')!.props.disabled).toBe(true);
    await press(button(tree).onPress);
    expect(uploaded()).toEqual(['other.jpg', 'end.jpg']);
    expect(api.startAnimeStudioRun.mock.calls.map((call) => call[0].endFrame.storagePath)).toEqual(['user-1/end.jpg', 'user-1/end.jpg']);
  });

  it('sends no end frame that is out of sight', async () => {
    media.uploadPickedMedia.mockImplementation(async (uri: string) => ({ signedUrl: `https://cdn.test/${uri}`, storagePath: `user-1/${uri}` }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await pickFrame(addEnd(tree)!.props.onPress, 'end.jpg');
    await press(named(tree, 'Remove the start frame')!.props.onPress);
    await press(button(tree).onPress);
    expect(media.uploadPickedMedia).not.toHaveBeenCalled();
    expect(api.startAnimeStudioRun.mock.calls[0][0]).not.toHaveProperty('endFrame');
  });

  it('puts the scene in the place of its box while it is made, and brings the box back after', async () => {
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(keyboard.dismiss).toHaveBeenCalled();
    expect(api.startAnimeStudioRun).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: 'key-1',
      idea: 'a ronin vs a mecha',
      settings: { durationSeconds: 10, quality: '480p' },
      expectedCostCredits: 100,
    }), 'key-1');
    expect(field(tree)).toBeUndefined();
    expect(hosts(tree, 'primary-button')).toHaveLength(0);
    expect(words(tree)).toEqual(['a ronin vs a mecha', 'Writing the scene']);
    // The button pressed has gone, so what took its place is said.
    expect(said.announceQueued).toHaveBeenCalledWith('Writing the scene');
    // The scene took its credits: the balance and the running ring are read again.
    expect(auth.state.refreshProfile).toHaveBeenCalledTimes(1);
    expect(runs.invalidateActiveGenerations).toHaveBeenCalledTimes(1);

    api.getAnimeStudioRun.mockResolvedValue({ run: runAnswer({ status: 'succeeded', stageLabel: 'Ready', video: { generationId: 'gen-1', url: 'https://cdn.test/clip.mp4' } }) });
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(hosts(tree, 'media-preview')[0].props).toMatchObject({ kind: 'video', url: 'https://cdn.test/clip.mp4' });
    expect(field(tree).props.value).toBe('');
    expect(button(tree).label).toBe('Make it · 100 credits');
  });

  it('keeps what was typed while a scene picked up from before stands in its place', async () => {
    let answer!: (value: unknown) => void;
    api.listAnimeStudioRuns.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const tree = await open();
    await type(tree, 'the next one');
    await press(() => answer({ runs: [runAnswer({ status: 'filming', stageLabel: 'Filming' })] }));
    expect(field(tree)).toBeUndefined();
    api.getAnimeStudioRun.mockResolvedValue({ run: runAnswer({ status: 'failed', failureMessage: 'The model refused every version.' }) });
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(errors(tree)).toEqual(['The model refused every version.']);
    expect(field(tree).props.value).toBe('the next one');
  });

  it('sells credits in the place of Make it when the balance is short (owner, 2026-11-02)', async () => {
    auth.state.credits = 40;
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    expect(button(tree).label).toBe('Get credits');
    expect(words(tree)).toContain('This scene costs 100 credits, and your balance is 40.');
    await press(button(tree).onPress);
    expect(routes.push).toHaveBeenCalledWith('/(tabs)/pricing');
  });

  it('sells credits after a start refused for them, for as long as the balance is short and no longer', async () => {
    // The phone reads 500, and a scene started elsewhere has left 50: the server's count is the balance.
    api.startAnimeStudioRun.mockRejectedValueOnce(refusedForCredits({ remainingCredits: 50 }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(auth.state.updateCredits).toHaveBeenCalledWith(50);
    expect(button(tree).label).toBe('Get credits');
    expect(words(tree)).toContain('This scene costs 100 credits, and your balance is 50.');
    expect(field(tree).props).toMatchObject({ value: 'a ronin vs a mecha', editable: true });

    // The other scene failed and gave its credits back, so the balance is the one it was refused at.
    auth.state.credits = 500;
    await redraw(tree);
    expect(button(tree)).toMatchObject({ label: 'Make it · 100 credits', disabled: false });
    expect(words(tree)).toEqual([ANIME_STUDIO_TAGLINE, EDIT_IF_REFUSED_LABEL]);
  });

  it('says why, and reads the balance again, when a refusal for credits carries no count', async () => {
    api.startAnimeStudioRun.mockRejectedValueOnce(refusedForCredits({}));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(errors(tree)).toEqual(['You need more credits for this scene. Nothing was charged.']);
    expect(auth.state.refreshProfile).toHaveBeenCalledTimes(1);
    expect(button(tree)).toMatchObject({ label: 'Make it · 100 credits', disabled: false });
  });

  it('asks for the price again in the place of Make it, and says why', async () => {
    api.quoteAnimeStudio.mockRejectedValueOnce(new ApiError('Server error', 500));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    expect(button(tree).label).toBe('Get the price again');
    expect(words(tree)).toContain('The price could not be worked out.');
    await press(button(tree).onPress);
    expect(button(tree)).toMatchObject({ label: 'Make it · 100 credits', disabled: false });
    expect(words(tree)).not.toContain('The price could not be worked out.');
  });

  it('edits a refused scene unless the person takes the tick off (owner, 2026-12-27)', async () => {
    const tree = await open();
    const box = () => hosts(tree, 'pressable').find((node) => node.props.accessibilityRole === 'checkbox')!;
    expect(box().props).toMatchObject({ accessibilityLabel: EDIT_IF_REFUSED_LABEL, accessibilityState: { checked: true, disabled: false } });
    expect(hosts(tree, 'square-check')).toHaveLength(1);
    // Nothing on the screen says a second try is free, which read as costing no credits at all.
    expect(words(tree).join(' ')).not.toMatch(/free|one price/i);

    await press(box().props.onPress);
    expect(box().props.accessibilityState.checked).toBe(false);
    expect(hosts(tree, 'square')).toHaveLength(1);
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(api.startAnimeStudioRun.mock.calls[0][0]).toMatchObject({ editIfRefused: false });
  });

  it('says it is paused', async () => {
    api.quoteAnimeStudio.mockRejectedValue(new ApiError('Paused', 503, undefined, undefined, 'ANIME_STUDIO_DISABLED'));
    const tree = await open();
    expect(words(tree)).toContain(PAUSED);
  });

  it.each([
    ['no answer', () => Promise.reject(new ApiError('Network request failed', 0))],
    ['a fault on the way back', () => Promise.reject(new ApiError('Bad gateway', 502))],
    ['an answer it cannot read', () => Promise.resolve({})],
  ])('holds everything after %s, and sends the same scene again under the same key', async (_what, lost) => {
    api.startAnimeStudioRun.mockImplementationOnce(lost);
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(errors(tree)).toEqual([NO_ANSWER]);
    expect(field(tree).props.editable).toBe(false);
    expect(hosts(tree, 'secondary-button').map((node) => node.props.disabled)).toEqual([true, true]);
    expect(button(tree)).toMatchObject({ label: 'Try again · 100 credits', disabled: false });
    await press(button(tree).onPress);
    expect(sentKeys()).toEqual(['key-1', 'key-1']);
    expect(field(tree)).toBeUndefined();
  });

  // These are answered before the server looks at the key, so they say nothing of the start whose
  // answer was lost: a new key after one could film, and charge, the scene twice.
  it.each([
    ['paused', new ApiError('Paused', 503, undefined, undefined, 'ANIME_STUDIO_DISABLED'), PAUSED],
    ['signed out', new ApiError('Sign in to use Anime Studio.', 401, undefined, undefined, 'UNAUTHORIZED'), 'Sign in to use Anime Studio.'],
    ['a server behind the app', new ApiError('Please retry shortly.', 409, undefined, undefined, 'MOBILE_SERVER_UPDATE_REQUIRED'), 'Please retry shortly.'],
  ])('keeps a lost start under its key when the next answer is %s', async (_what, refusal, shown) => {
    api.startAnimeStudioRun
      .mockRejectedValueOnce(new ApiError('Network request failed', 0))
      .mockRejectedValueOnce(refusal);
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    await press(button(tree).onPress);
    expect(errors(tree)).toEqual([shown]);
    expect(field(tree).props.editable).toBe(false);
    await press(button(tree).onPress);
    expect(sentKeys()).toEqual(['key-1', 'key-1', 'key-1']);
  });

  it('says what became of a start while a scene from before is being made', async () => {
    let list!: (value: unknown) => void;
    api.listAnimeStudioRuns.mockReturnValueOnce(new Promise((resolve) => { list = resolve; }));
    let fail!: (error: unknown) => void;
    api.startAnimeStudioRun.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    const tree = await open();
    await type(tree, 'the next one');
    await press(button(tree).onPress);
    await press(() => list({ runs: [runAnswer({ id: 'run-0', status: 'filming', stageLabel: 'Filming' })] }));
    expect(words(tree)).toContain('Filming');
    expect(button(tree)).toMatchObject({ loading: true, loadingLabel: 'Starting…' });
    await press(() => fail(new ApiError('Network request failed', 0)));
    expect(errors(tree)).toEqual([NO_ANSWER]);
    expect(field(tree).props.value).toBe('the next one');
  });

  it.each([
    ['a refusal goes with its box', new ApiError('This scene now costs 120 credits, not 100.', 409, { costCredits: 120 }, undefined, 'cost_changed'), 'This scene now costs 120 credits, not 100.', false],
    ['a start whose answer was lost keeps its box', new ApiError('Network request failed', 0), NO_ANSWER, true],
  ])('continues a scene that waited on credits in the place of the box: %s', async (_what, failure, said, keepsBox) => {
    api.listAnimeStudioRuns.mockResolvedValue({ runs: [runAnswer({ id: 'run-0', status: 'needs_credits', stageLabel: 'Waiting for credits' })] });
    api.startAnimeStudioRun.mockRejectedValueOnce(failure);
    api.resumeAnimeStudioRun.mockResolvedValue({ run: runAnswer({ id: 'run-0', status: 'filming', stageLabel: 'Filming' }) });
    const tree = await open();
    await type(tree, 'the next one');
    await press(hosts(tree, 'primary-button').find((node) => String(node.props.label).startsWith('Make it'))!.props.onPress);
    expect(errors(tree)).toEqual([said]);
    await press(secondary(tree, 'Continue')!.props.onPress);
    expect(words(tree)).toContain('Filming');
    expect(errors(tree)).toEqual(keepsBox ? [said] : []);
    expect(hosts(tree, 'text-input')).toHaveLength(keepsBox ? 1 : 0);
  });

  it('leaves nothing of the last account behind when another signs in', async () => {
    media.uploadPickedMedia.mockImplementation(async (uri: string) => ({ signedUrl: `https://cdn.test/${uri}`, storagePath: `${auth.state.user!.id}/${uri}` }));
    api.startAnimeStudioRun.mockRejectedValueOnce(new ApiError('Network request failed', 0));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await press(button(tree).onPress);
    expect(field(tree).props.editable).toBe(false);
    auth.state.user = { id: 'user-2' };
    await redraw(tree);
    expect(errors(tree)).toEqual([]);
    expect(field(tree).props).toMatchObject({ value: '', editable: true });
    expect(pictures(tree)).toEqual([]);
    // The same picture picked again goes up as this account's own.
    await type(tree, 'a witch vs a dragon');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await press(button(tree).onPress);
    expect(api.startAnimeStudioRun.mock.calls.map((call) => call[0].startFrame.storagePath)).toEqual(['user-1/start.jpg', 'user-2/start.jpg']);
    expect(sentKeys()).toEqual(['key-1', 'key-2']);
    expect(words(tree)).toContain('Writing the scene');
    auth.state.user = { id: 'user-3' };
    await redraw(tree);
    expect(words(tree)).not.toContain('Writing the scene');
  });

  it('starts nothing for another account that signs in while the pictures go up (PR 1141 review)', async () => {
    let uploaded!: (value: unknown) => void;
    media.uploadPickedMedia.mockReturnValueOnce(new Promise((resolve) => { uploaded = resolve; }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await press(button(tree).onPress);
    auth.state.user = { id: 'user-2' };
    await redraw(tree);
    await press(() => uploaded({ signedUrl: 'https://cdn.test/start.jpg', storagePath: 'user-1/start.jpg' }));
    expect(api.startAnimeStudioRun).not.toHaveBeenCalled();
    expect(button(tree)).toMatchObject({ label: 'Make it · 100 credits', loading: false });
  });

  it.each([
    ['started', () => Promise.resolve({ run: runAnswer() })],
    ['got no answer', () => Promise.reject(new ApiError('Network request failed', 0))],
  ])('shows another account nothing of a scene that %s after it signed in (PR 1141 review)', async (_what, outcome) => {
    let answered!: (value: unknown) => void;
    api.startAnimeStudioRun.mockReturnValueOnce(new Promise((resolve) => { answered = resolve; }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    auth.state.user = { id: 'user-2' };
    await redraw(tree);
    await press(() => answered(outcome()));
    expect(words(tree)).not.toContain('Writing the scene');
    expect(errors(tree)).toEqual([]);
    expect(field(tree).props).toMatchObject({ value: '', editable: true });
  });

  it('leaves the box usable for the same person signing back in while a start is on its way (PR 1141 review)', async () => {
    let failed!: (error: unknown) => void;
    api.startAnimeStudioRun.mockReturnValueOnce(new Promise((_resolve, reject) => { failed = reject; }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    for (const user of [null, { id: 'user-1' }]) {
      auth.state.user = user;
      await redraw(tree);
    }
    await press(() => failed(new ApiError('Network request failed', 0)));
    expect(errors(tree)).toEqual([]);
    expect(field(tree).props).toMatchObject({ value: '', editable: true });
  });

  it('keeps no upload, and no word of one that failed, for the account that signs in meanwhile (PR 1141 review)', async () => {
    const asked: Array<{ done: (value: unknown) => void; failed: (error: unknown) => void }> = [];
    media.uploadPickedMedia.mockImplementation(() => new Promise((done, failed) => { asked.push({ done, failed }); }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await pickFrame(addEnd(tree)!.props.onPress, 'end.jpg');
    await press(button(tree).onPress);
    auth.state.user = { id: 'user-2' };
    await redraw(tree);
    await press(() => asked[0].done({ signedUrl: 'https://cdn.test/start.jpg', storagePath: 'user-1/start.jpg' }));
    await press(() => asked[1].failed(new Error('The upload stopped.')));
    expect(errors(tree)).toEqual([]);
    // The same picture picked by the new account goes up again, as its own.
    await type(tree, 'a witch vs a dragon');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await press(button(tree).onPress);
    expect(media.uploadPickedMedia.mock.calls.map((call) => call[0])).toEqual(['start.jpg', 'end.jpg', 'start.jpg']);
  });

  it.each([
    ['continued', () => Promise.resolve({ run: runAnswer({ status: 'filming', stageLabel: 'Filming it' }) })],
    ['could not continue', () => Promise.reject(new ApiError('Anime Studio could not answer just now.', 500))],
  ])('shows another account nothing of a scene that %s after it signed in (PR 1141 review)', async (_what, outcome) => {
    // Each of the two has a scene of their own that waits for credits.
    for (const id of ['run-1', 'run-2']) {
      api.listAnimeStudioRuns.mockResolvedValueOnce({ runs: [runAnswer({ id, status: 'needs_credits', stageLabel: 'Waiting for credits' })] });
    }
    let answered!: (value: unknown) => void;
    api.resumeAnimeStudioRun.mockReturnValueOnce(new Promise((resolve) => { answered = resolve; }));
    const tree = await open();
    await press(secondary(tree, 'Continue')!.props.onPress);
    auth.state.user = { id: 'user-2' };
    await redraw(tree);
    await press(() => answered(outcome()));
    expect(words(tree)).toContain('Waiting for credits');
    expect(words(tree)).not.toContain('Filming it');
    expect(errors(tree)).toEqual([]);
  });

  it('opens another account\'s own waiting scene without what the last one was told (PR 1141 review)', async () => {
    for (const id of ['run-1', 'run-2']) {
      api.listAnimeStudioRuns.mockResolvedValueOnce({ runs: [runAnswer({ id, status: 'needs_credits', stageLabel: 'Waiting for credits' })] });
    }
    api.resumeAnimeStudioRun.mockRejectedValueOnce(new ApiError('Anime Studio could not answer just now.', 500));
    const tree = await open();
    await press(secondary(tree, 'Continue')!.props.onPress);
    expect(errors(tree)).toEqual(['Your scene could not continue just now. Try again in a moment.']);
    auth.state.user = { id: 'user-2' };
    await redraw(tree);
    expect(words(tree)).toContain('Waiting for credits');
    expect(errors(tree)).toEqual([]);
  });

  it('keeps an idea typed before signing in', async () => {
    auth.state.user = null;
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    auth.state.user = { id: 'user-1' };
    await redraw(tree);
    expect(field(tree).props.value).toBe('a ronin vs a mecha');
  });

  it('starts nothing when a picture could not be uploaded, and keeps both for the next press (PR 1141 review)', async () => {
    const stored = async (uri: string) => ({ signedUrl: `https://cdn.test/${uri}`, storagePath: `user-1/${uri}` });
    media.uploadPickedMedia.mockImplementation(async (uri: string) => {
      if (uri === 'end.jpg') throw new Error('The upload stopped.');
      return stored(uri);
    });
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await pickFrame(secondary(tree, 'Start frame')!.props.onPress, 'start.jpg');
    await pickFrame(addEnd(tree)!.props.onPress, 'end.jpg');
    await press(button(tree).onPress);
    expect(api.startAnimeStudioRun).not.toHaveBeenCalled();
    expect(errors(tree)).toEqual(['The upload stopped.']);
    expect(pictures(tree)).toEqual(['start.jpg', 'end.jpg']);
    media.uploadPickedMedia.mockImplementation(stored);
    await press(button(tree).onPress);
    expect(api.startAnimeStudioRun.mock.calls[0][0]).toMatchObject({
      startFrame: { storagePath: 'user-1/start.jpg' }, endFrame: { storagePath: 'user-1/end.jpg' },
    });
  });

  it('says what it is doing while a start is on its way, and holds the box', async () => {
    media.pickMedia.mockResolvedValue({ uri: 'file:///frame.jpg' });
    let uploaded!: (value: unknown) => void;
    media.uploadPickedMedia.mockReturnValueOnce(new Promise((resolve) => { uploaded = resolve; }));
    let started!: (value: unknown) => void;
    api.startAnimeStudioRun.mockReturnValueOnce(new Promise((resolve) => { started = resolve; }));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(secondary(tree, 'Start frame')!.props.onPress);
    await press(button(tree).onPress);
    expect(button(tree)).toMatchObject({ loading: true, loadingLabel: 'Uploading…' });
    expect(field(tree).props.editable).toBe(false);
    expect(named(tree, 'Remove the start frame')!.props.disabled).toBe(true);
    expect(addEnd(tree)!.props.disabled).toBe(true);
    await press(() => uploaded({ signedUrl: 'https://cdn.test/frame.jpg', storagePath: 'user-1/frame.jpg' }));
    expect(button(tree)).toMatchObject({ loading: true, loadingLabel: 'Starting…' });
    await press(() => started({ run: runAnswer() }));
    expect(api.startAnimeStudioRun).toHaveBeenCalledWith(expect.objectContaining({
      startFrame: { url: 'https://cdn.test/frame.jpg', storagePath: 'user-1/frame.jpg' },
    }), 'key-1');
    expect(field(tree)).toBeUndefined();
  });

  it('shows a changed price on the button, with what happened under it', async () => {
    api.startAnimeStudioRun.mockRejectedValueOnce(new ApiError('This scene now costs 120 credits.', 409, { costCredits: 120 }, undefined, 'cost_changed'));
    const tree = await open();
    await type(tree, 'a ronin vs a mecha');
    await press(button(tree).onPress);
    expect(button(tree)).toMatchObject({ label: 'Make it · 120 credits', disabled: false });
    expect(errors(tree)).toEqual(['This scene now costs 120 credits.']);
  });

  it('asks a signed-out person to sign in, and asks for no price', async () => {
    auth.state.user = null;
    auth.state.credits = null;
    const tree = await open();
    expect(api.quoteAnimeStudio).not.toHaveBeenCalled();
    expect(button(tree).label).toBe('Sign in to make it');
    await press(button(tree).onPress);
    expect(routes.push).toHaveBeenCalledWith({ pathname: '/auth', params: { returnTo: '/templates/anime-studio' } });
  });
});
