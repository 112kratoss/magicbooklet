import React, { useCallback, useState } from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = Record<string, unknown> & { children?: React.ReactNode };

/**
 * A template other than Anime Studio on the parts both share (`lib/use-studio-run.ts`,
 * `components/studio-template-screen.tsx`). What starting and following a scene does for every
 * template is held by `anime-studio-screen.test.tsx`; here is what a template of its own changes.
 */
const auth = vi.hoisted(() => ({
  state: {
    api: null as unknown,
    user: { id: 'user-1' } as { id: string } | null,
    identityUserId: 'user-1',
    credits: 500 as number | null,
    refreshProfile: vi.fn(async () => undefined),
    updateCredits: vi.fn(),
  },
}));
const routes = vi.hoisted(() => ({ push: vi.fn() }));
/** What the console's switches say: null for no answer to go by. */
const shown = vi.hoisted(() => ({ templates: null as string[] | null | undefined }));
const media = vi.hoisted(() => ({ pickMedia: vi.fn(), uploadPickedMedia: vi.fn() }));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Keyboard: { dismiss: vi.fn() },
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  TextInput: (props: MockProps) => React.createElement('text-input', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('expo-image', () => ({ Image: (props: MockProps) => React.createElement('image', props) }));
vi.mock('expo-router', () => ({ router: routes }));
vi.mock('lucide-react-native', () => Object.fromEntries(
  ['ArrowRight', 'ChevronDown', 'ChevronUp', 'Clapperboard', 'RefreshCw', 'Sparkles', 'X'].map((name) => [name, () => null]),
));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@/lib/shown-studio-templates', () => ({
  useShownStudioTemplates: () => shown.templates,
  isStudioTemplateShown: (list: string[] | null | undefined, template: string) => list === null || Boolean(list?.includes(template)),
}));
vi.mock('@/components/keyboard-aware', () => ({
  KeyboardAvoidingArea: ({ children }: MockProps) => React.createElement('keyboard-area', null, children),
  KeyboardInsetScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll', props, children),
}));
vi.mock('@/components/media-preview', () => ({ MediaPreview: (props: MockProps) => React.createElement('media-preview', props) }));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  Card: ({ children, ...props }: MockProps) => React.createElement('card', props, children),
  CheckRow: (props: MockProps) => React.createElement('check-row', props),
  Pill: (props: MockProps) => React.createElement('pill', props),
  PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
  StatusBlock: (props: MockProps) => React.createElement('status-block', props),
}));
vi.mock('@/lib/accessibility-announcement', () => ({ announceQueued: vi.fn() }));
vi.mock('@/lib/action-sheet', () => ({ showActionSheet: vi.fn() }));
vi.mock('@/lib/active-generations', () => ({ invalidateActiveGenerations: vi.fn() }));
vi.mock('@/lib/ai-data-consent', () => ({ withAiDataConsent: async (action: () => void) => action() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth.state }));
vi.mock('@/lib/haptics', () => ({ haptic: { light: vi.fn(), select: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/media', () => media);
vi.mock('@/lib/post-create-key', () => ({ createPostCreateKey: () => 'key-1' }));
vi.mock('@/lib/pricing', () => ({ formatCreditAmount: (value: number) => String(value) }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSidePadding: (base: number) => ({ paddingHorizontal: base }) }));
vi.mock('@/lib/use-readable-column', () => ({ useReadableColumn: () => ({ width: 640, inset: 0 }) }));

import { AccessibilityInfo } from 'react-native';

import { StudioBox, StudioPicture, StudioTemplateScreen } from '../components/studio-template-screen';
import { showActionSheet } from '../lib/action-sheet';
import { ANIME_STUDIO_POLL_MS } from '../lib/anime-studio-policy/anime-studio-policy';
import { createApiClient } from '../lib/api-client';
import { pickPicture, useStudioRun, type PickedPicture } from '../lib/use-studio-run';

/** Takes a picture, words, or both, and draws its scenes tall. */
function PortraitsScreen() {
  const [words, setWords] = useState('');
  const [picture, setPicture] = useState<PickedPicture | null>(null);
  const clearBox = useCallback(() => {
    setWords('');
    setPicture(null);
  }, []);
  const studio = useStudioRun({
    template: 'portraits',
    name: 'Portraits',
    quote: { pictureCount: picture ? 1 : 0 },
    words,
    ready: picture !== null || words.trim().length > 0,
    pictures: picture ? [picture] : [],
    given: (pictures) => ({ idea: words, pictures }),
    clearBox,
  });
  return (
    <StudioTemplateScreen name="Portraits" tagline="A face in, a portrait out." returnTo="/templates/portraits" studio={studio}>
      <StudioBox label="Who" placeholder="A sailor" words={words} onChangeWords={setWords} studio={studio}>
        {picture
          ? <StudioPicture uri={picture.uri} removeLabel="Remove the picture" locked={studio.locked} onRemove={() => setPicture(null)} />
          : React.createElement('add-picture', { onPress: async () => { const picked = await pickPicture(); if (picked) setPicture(picked); } })}
      </StudioBox>
    </StudioTemplateScreen>
  );
}

const RUN = {
  id: 'run-1', template: 'portraits', aspectRatio: '9:16', status: 'filming', idea: '', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100,
};
type Sent = { method: string; url: string; body: unknown };

describe('a template on the studio screen', () => {
  let requests: Sent[];
  let answers: Record<string, { status?: number; body: unknown }>;
  const settle = () => renderer.act(async () => { await vi.advanceTimersByTimeAsync(0); });
  async function open() {
    let tree!: renderer.ReactTestRenderer;
    await renderer.act(async () => { tree = renderer.create(<PortraitsScreen />); });
    await settle();
    return tree;
  }
  const hosts = (tree: renderer.ReactTestRenderer, type: string) => tree.root.findAll((node) => String(node.type) === type);
  const press = async (action: () => unknown) => {
    await renderer.act(async () => { await action(); });
    await settle();
  };
  const paths = () => requests.map(({ method, url }) => `${method} ${new URL(url).pathname}${new URL(url).search}`);
  const sent = (method: string, path: string) => requests.filter((request) => request.method === method && new URL(request.url).pathname === path).at(-1)?.body;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    requests = [];
    shown.templates = null;
    answers = {
      'POST /api/anime-studio/quote': { body: { quote: { total: 100 } } },
      'GET /api/anime-studio/runs': { body: { runs: [] } },
      'POST /api/anime-studio/runs': { body: { run: RUN } },
    };
    // The real client, so the address each call goes to is what is held here.
    const api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token',
      fetcher: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const url = String(input);
        const method = init.method ?? 'GET';
        requests.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
        const answer = answers[`${method} ${new URL(url).pathname}`] ?? { body: {} };
        return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200, headers: { 'Content-Type': 'application/json' } });
      }) as unknown as typeof fetch,
    });
    Object.assign(auth.state, { api, user: { id: 'user-1' }, identityUserId: 'user-1', credits: 500 });
    media.pickMedia.mockResolvedValue({ uri: 'file:///face.jpg', mimeType: 'image/jpeg', fileName: 'face.jpg', fileSize: 10 });
    media.uploadPickedMedia.mockResolvedValue({ signedUrl: 'https://cdn.test/face.jpg', storagePath: 'user-1/face.jpg' });
  });
  afterEach(() => vi.useRealTimers());

  it('names the template in every request it makes, and prices what was given', async () => {
    const tree = await open();
    expect(sent('POST', '/api/anime-studio/quote')).toEqual({ settings: { durationSeconds: 10, quality: '480p' }, pictureCount: 0 });
    await press(hosts(tree, 'add-picture')[0].props.onPress);
    expect(sent('POST', '/api/anime-studio/quote')).toMatchObject({ pictureCount: 1 });

    // A picture alone is enough here, and goes as a picture to draw from and not as a frame.
    await press(hosts(tree, 'primary-button')[0].props.onPress);
    expect(sent('POST', '/api/anime-studio/runs')).toMatchObject({ idea: '', pictures: [{ url: 'https://cdn.test/face.jpg', storagePath: 'user-1/face.jpg' }] });
    expect(sent('POST', '/api/anime-studio/runs')).not.toHaveProperty('startFrame');

    answers['GET /api/anime-studio/runs/run-1'] = { body: { run: { ...RUN, status: 'needs_credits' } } };
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    // Its scene started, so the box it came from is empty again.
    expect(hosts(tree, 'image')).toHaveLength(0);
    answers['POST /api/anime-studio/runs/run-1/resume'] = { body: { run: RUN } };
    await press(hosts(tree, 'secondary-button').find((node) => node.props.label === 'Continue')!.props.onPress);

    expect(paths()).toContain('POST /api/anime-studio/runs/run-1/resume?template=portraits');
    expect(paths()).toContain('GET /api/anime-studio/runs/run-1?template=portraits');
    for (const path of paths()) expect(path).toMatch(/\?template=portraits$/);
  });

  it('draws a tall scene whole, and calls one with no words and no title by the template\'s name', async () => {
    answers['GET /api/anime-studio/runs'] = { body: { runs: [{ ...RUN, frame: { generationId: 'g', url: 'https://cdn.test/frame.png' } }] } };
    const tree = await open();
    expect(hosts(tree, 'media-preview')[0].props).toMatchObject({ kind: 'image', height: 420, letterbox: true });
    expect(hosts(tree, 'text').some((node) => node.props.children === 'Portraits')).toBe(true);
  });

  it('takes words of any length and counts them near the limit, where the phone would cut a paste in silence', async () => {
    const tree = await open();
    const field = () => hosts(tree, 'text-input')[0];
    const said = () => hosts(tree, 'text').map((node) => node.props.children);
    expect(field().props).not.toHaveProperty('maxLength');
    await press(() => field().props.onChangeText('x'.repeat(19_850)));
    expect(said()).toContain('19,850 of 20,000 characters');
    await press(() => field().props.onChangeText('x'.repeat(20_500)));
    expect(field().props.value).toHaveLength(20_500);
    expect(said()).toContain('Your text is 500 characters too long.');
    // Said, and held to: it cannot be made until it fits.
    expect(hosts(tree, 'primary-button')[0].props.disabled).toBe(true);
    await press(() => field().props.onChangeText('x'.repeat(20_000)));
    expect(hosts(tree, 'primary-button')[0].props.disabled).toBe(false);
  });

  it('tells VoiceOver how a scene ended, which adds no message of its own', async () => {
    const at = new Date().toISOString();
    const making = { ...RUN, createdAt: at, stageLabel: 'Filming', updates: [{ at, text: 'Filming it.' }] };
    answers['GET /api/anime-studio/runs'] = { body: { runs: [making] } };
    const tree = await open();
    answers['GET /api/anime-studio/runs/run-1'] = { body: { run: { ...making, status: 'failed', stageLabel: 'It could not be made', failureMessage: 'It stopped. Try again.' } } };
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls.map(([words]) => words)).toEqual(['It could not be made']);
    expect(hosts(tree, 'text').find((node) => node.props.children === 'It could not be made')!.props.accessibilityLiveRegion).toBe('polite');
  });

  it('makes a 480p clip final from the card it was made on, at the price the sheet names', async () => {
    const clip = (createdAt: string) => ({
      ...RUN, status: 'succeeded', video: { generationId: 'g', url: 'https://cdn.test/clip.mp4', preview: { model: 'kling-4.5-preview', createdAt } },
    });
    const finished = async (createdAt: string) => {
      answers['GET /api/anime-studio/runs'] = { body: { runs: [RUN] } };
      const tree = await open();
      answers['GET /api/anime-studio/runs/run-1'] = { body: { run: clip(createdAt) } };
      await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
      return { tree, button: () => hosts(tree, 'secondary-button').find((node) => node.props.label === 'Make final in 1080p') };
    };
    // Past the model's fourteen days there is nothing left to finish.
    expect((await finished(new Date(Date.now() - 15 * 86_400_000).toISOString())).button()).toBeUndefined();

    answers['GET /api/generations/g/finish'] = { body: {
      generationId: 'g', state: 'open', closesAt: new Date(Date.now() + 86_400_000).toISOString(), options: [{ resolution: '1080p', label: '1080p', costCredits: 442 }],
    } };
    answers['POST /api/generations/g/finish'] = { body: { success: true, generationId: 'final', remainingCredits: 58 } };
    const { button } = await finished(new Date().toISOString());
    // What it waits for is on it.
    let waiting = {};
    await renderer.act(async () => { void button()!.props.onPress(); });
    renderer.act(() => { waiting = { ...button()!.props }; });
    expect(waiting).toMatchObject({ loadingLabel: expect.stringMatching(/^(Getting the price|Starting)…$/) });
    await settle();
    const { actions } = vi.mocked(showActionSheet).mock.calls[0][0];
    expect(actions.map(({ label }) => label)).toEqual([expect.stringContaining('442')]);
    await press(actions[0].onPress as () => unknown);
    expect(sent('POST', '/api/generations/g/finish')).toEqual({ resolution: '1080p', expectedCostCredits: 442 });
    expect(auth.state.updateCredits).toHaveBeenCalledWith(58);
  });

  it('tells what is being done as it happens, with the time since the start, and folds it away once there is a clip', async () => {
    const createdAt = new Date(Date.now() - 62_000).toISOString();
    const update = (seconds: number, text: string) => ({ at: new Date(Date.parse(createdAt) + seconds * 1000).toISOString(), text });
    const updates = [update(0, 'Got your idea.'), update(61, 'Drawing the first frame.')];
    answers['GET /api/anime-studio/runs'] = { body: { runs: [{ ...RUN, createdAt, updates }] } };
    const tree = await open();
    const lines = () => hosts(tree, 'text').map((node) => node.props.children);
    expect(lines()).toEqual(expect.arrayContaining(['0:00', 'Got your idea.', '1:01', 'Drawing the first frame.', '1:02']));
    // It counts on by itself, and only the latest message is read out as it changes.
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(lines()).toContain('1:03');
    expect(hosts(tree, 'text').filter((node) => node.props.accessibilityLiveRegion === 'polite').map((node) => node.props.children)).toContain('Drawing the first frame.');
    expect(hosts(tree, 'text').find((node) => node.props.children === 'Got your idea.')!.props.accessibilityLiveRegion).toBe('none');

    const run = { ...RUN, createdAt, status: 'succeeded', updates: [...updates, update(70, 'Your clip is ready.')], video: { generationId: 'g', url: 'https://cdn.test/clip.mp4' } };
    answers['GET /api/anime-studio/runs/run-1'] = { body: { run } };
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(lines()).not.toContain('Got your idea.');
    await press(hosts(tree, 'pressable').find((node) => node.props.accessibilityLabel === 'How it was made')!.props.onPress);
    expect(lines()).toContain('Got your idea.');
  });

  it('shows each picture and clip with the step that made it, what it charged, and more for whoever opens it', async () => {
    const at = new Date().toISOString();
    const clip = (id: string) => ({ at, text: `Clip ${id} is ready.`, credits: 40, media: { kind: 'video', generationId: id, url: `https://cdn.test/${id}.mp4` } });
    const updates = [
      { at, text: 'The script is ready.', credits: 2, details: [{ label: 'What they say', text: 'A: くらえ！ (Take this!)' }] },
      { at, text: 'The first frame is ready.', credits: 10, media: { kind: 'image', generationId: 'f', url: 'https://cdn.test/f.png' } },
      clip('one'), clip('two'),
    ];
    const run = { ...RUN, createdAt: at, quotedCredits: 189, frame: { generationId: 'f', url: 'https://cdn.test/f.png' }, updates };
    answers['GET /api/anime-studio/runs'] = { body: { runs: [run] } };
    const tree = await open();
    const lines = () => hosts(tree, 'text').map((node) => node.props.children);
    const media = () => hosts(tree, 'media-preview').map(({ props }) => [props.kind, props.url]);
    // Each once: the frame is not drawn on the card as well.
    expect(media()).toEqual([['image', 'https://cdn.test/f.png'], ['video', 'https://cdn.test/one.mp4'], ['video', 'https://cdn.test/two.mp4']]);
    expect(lines()).toEqual(expect.arrayContaining(['2 credits', '10 credits', '92 of 189 credits used so far']));

    const script = () => hosts(tree, 'pressable').find((node) => node.props.accessibilityLabel === 'The script is ready. 2 credits')!;
    expect(lines()).not.toContain('A: くらえ！ (Take this!)');
    await press(script().props.onPress);
    expect(script().props.accessibilityState).toEqual({ expanded: true });
    expect(lines()).toContain('A: くらえ！ (Take this!)');

    // Finished, the clip is the card's own; its steps keep the rest.
    answers['GET /api/anime-studio/runs/run-1'] = { body: { run: { ...run, status: 'succeeded', video: { generationId: 'two', url: 'https://cdn.test/two.mp4' } } } };
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(media()).toEqual([['video', 'https://cdn.test/two.mp4']]);
    await press(hosts(tree, 'pressable').find((node) => node.props.accessibilityLabel === 'How it was made, 92 credits used')!.props.onPress);
    expect(media()).toEqual([['video', 'https://cdn.test/two.mp4'], ['image', 'https://cdn.test/f.png'], ['video', 'https://cdn.test/one.mp4']]);
  });

  it('says why a scene could not be made in the title, and what to do about it under it', async () => {
    answers['GET /api/anime-studio/runs'] = { body: { runs: [RUN] } };
    const tree = await open();
    answers['GET /api/anime-studio/runs/run-1'] = { body: { run: { ...RUN, status: 'failed', failureMessage: 'There is nobody in this picture. Try another one. Nothing was charged.' } } };
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(hosts(tree, 'status-block').map(({ props }) => props))
      .toEqual([{ tone: 'danger', title: 'There is nobody in this picture', body: 'Try another one. Nothing was charged.' }]);
  });

  it('offers nothing to make once switched off, and follows a scene started before that (owner, 2026-12-31)', async () => {
    const titles = (tree: renderer.ReactTestRenderer) => hosts(tree, 'status-block').map(({ props }) => props.title);
    shown.templates = ['anime-studio'];
    let tree = await open();
    expect(titles(tree)).toEqual(['Portraits is not available right now']);
    expect(hosts(tree, 'text-input')).toHaveLength(0);
    expect(hosts(tree, 'primary-button')).toHaveLength(0);

    answers['GET /api/anime-studio/runs'] = { body: { runs: [{ ...RUN, stageLabel: 'Filming' }] } };
    tree = await open();
    expect(hosts(tree, 'text').some((node) => node.props.children === 'Filming')).toBe(true);

    // On, or not known yet: the box is there.
    answers['GET /api/anime-studio/runs'] = { body: { runs: [] } };
    for (const templates of [['portraits'], undefined]) {
      shown.templates = templates;
      expect(hosts(await open(), 'text-input')).toHaveLength(1);
    }
  });

  it('keeps the box while a start whose answer was lost can be tried again, switched off or not', async () => {
    answers['POST /api/anime-studio/runs'] = { status: 500, body: {} };
    const tree = await open();
    await press(() => hosts(tree, 'text-input')[0].props.onChangeText('a sailor'));
    await press(hosts(tree, 'primary-button')[0].props.onPress);
    shown.templates = [];
    await renderer.act(async () => { tree.update(<PortraitsScreen />); });
    expect(hosts(tree, 'primary-button')[0].props.label).toContain('Try again');
  });

  it('says it is the template that is paused, and brings a person who signs in back to it', async () => {
    answers['POST /api/anime-studio/quote'] = { status: 503, body: { code: 'ANIME_STUDIO_DISABLED', error: 'Portraits is paused for now.' } };
    const tree = await open();
    expect(hosts(tree, 'text').some((node) => node.props.children === 'Portraits is paused for now.')).toBe(true);

    auth.state.user = null;
    await renderer.act(async () => { tree.update(<PortraitsScreen />); });
    await press(hosts(tree, 'primary-button')[0].props.onPress);
    expect(routes.push).toHaveBeenCalledWith({ pathname: '/auth', params: { returnTo: '/templates/portraits' } });
  });
});
