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
  ['ArrowRight', 'ChevronDown', 'Clapperboard', 'RefreshCw', 'Sparkles', 'X'].map((name) => [name, () => null]),
));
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
vi.mock('@/lib/accessibility-announcement', () => ({ announceQueued: vi.fn() }));
vi.mock('@/lib/action-sheet', () => ({ showActionSheet: vi.fn() }));
vi.mock('@/lib/active-generations', () => ({ invalidateActiveGenerations: vi.fn() }));
vi.mock('@/lib/ai-data-consent', () => ({ withAiDataConsent: async (action: () => void) => action() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth.state }));
vi.mock('@/lib/haptics', () => ({ haptic: { light: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/media', () => media);
vi.mock('@/lib/post-create-key', () => ({ createPostCreateKey: () => 'key-1' }));
vi.mock('@/lib/pricing', () => ({ formatCreditAmount: (value: number) => String(value) }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSidePadding: (base: number) => ({ paddingHorizontal: base }) }));
vi.mock('@/lib/use-readable-column', () => ({ useReadableColumn: () => ({ width: 640, inset: 0 }) }));

import { StudioBox, StudioPicture, StudioTemplateScreen } from '../components/studio-template-screen';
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

  it('says why a scene could not be made in the title, and what to do about it under it', async () => {
    answers['GET /api/anime-studio/runs'] = { body: { runs: [RUN] } };
    const tree = await open();
    answers['GET /api/anime-studio/runs/run-1'] = { body: { run: { ...RUN, status: 'failed', failureMessage: 'There is nobody in this picture. Try another one. Nothing was charged.' } } };
    await renderer.act(async () => { await vi.advanceTimersByTimeAsync(ANIME_STUDIO_POLL_MS); });
    expect(hosts(tree, 'status-block').map(({ props }) => props))
      .toEqual([{ tone: 'danger', title: 'There is nobody in this picture', body: 'Try another one. Nothing was charged.' }]);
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
