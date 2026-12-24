import React from 'react';
import renderer from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = Record<string, unknown> & { children?: React.ReactNode };

/**
 * A one-tap template never says its model, so the server names the company the app must ask about
 * (`aiMaker`), and refuses a run that does not name it back. These cases go the whole way, through the
 * real screen, API client and consent module: a reader that dropped the name on the way left every start
 * of such a template refused, with each part's own test passing (review of #1187, 2026-12-25).
 */
const auth = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));
const storage = vi.hoisted(() => new Map<string, string>());
const dialog = vi.hoisted(() => ({ showConfirmDialog: vi.fn() }));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.get(key) ?? null,
    setItem: async (key: string, value: string) => { storage.set(key, value); },
    removeItem: async (key: string) => { storage.delete(key); },
  },
}));
vi.mock('react-native', () => ({
  ActivityIndicator: () => null,
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  ScrollView: ({ children }: MockProps) => React.createElement('scroll', null, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('lucide-react-native', () => Object.fromEntries(
  ['ArrowRight', 'Image', 'RefreshCw', 'ShieldCheck', 'Trash2', 'Upload', 'Video', 'X'].map((name) => [name, () => null]),
));
vi.mock('@/components/media-preview', () => ({ MediaPreview: () => null }));
vi.mock('@/components/side-inset-area', () => ({
  SideInsetArea: ({ children }: MockProps) => React.createElement('area', null, children),
}));
vi.mock('@/components/ui', () => Object.fromEntries(
  ['AppText', 'Card', 'Kicker', 'Pill', 'PrimaryButton', 'SecondaryButton', 'StatusBlock'].map((name) => [
    name, ({ children, ...props }: MockProps) => React.createElement(name.toLowerCase(), props, children),
  ]),
));
vi.mock('@/lib/active-generations', () => ({ invalidateActiveGenerations: vi.fn() }));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth.state }));
vi.mock('@/lib/dialog', () => dialog);
vi.mock('@/lib/haptics', () => ({ haptic: { light: vi.fn(), select: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/media', () => ({
  assetDurationSeconds: (milliseconds: number) => milliseconds / 1000,
  pickMedia: async (kind: string) => ({
    uri: `file:///${kind}`, type: kind, mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg', fileName: kind, fileSize: 9,
    duration: kind === 'video' ? 8000 : null,
  }),
  uploadPickedMedia: async () => ({ signedUrl: 'https://cdn.test/file', storagePath: 'user-1/file' }),
}));
vi.mock('@/lib/media-templates', () => ({ mediaTemplateDetailQuery: () => ({ queryKey: ['template'], queryFn: async () => null }) }));
vi.mock('@/lib/pricing', () => ({ formatCreditAmount: String }));
vi.mock('@/lib/theme-context', () => ({ useAppTheme: () => ({ colors: {} }) }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSidePadding: () => ({}) }));

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { PresetOrTemplateScreen } from '../components/preset-screen';
import { AI_DATA_CONSENT_STORAGE_KEY, resetAiDataConsentForTests } from '../lib/ai-data-consent';
import { createApiClient } from '../lib/api-client';

const { getPreset } = mobileApiContract.endpoints;
const asked = getPreset.responseVariants.makerAskedAbout.preset;
const STARTED = {
  success: true, predictionId: 'task-1', generationId: 'generation-1', statusPath: '/api/generate-video', cost: 168, status: 'processing',
  preset: { slug: asked.slug, version: asked.version },
};

describe('a one-tap template on a company the app must ask about', () => {
  let tree: renderer.ReactTestRenderer;
  let starts: Array<{ headers: Headers; body: string }>;
  let loseFirstAnswer: boolean;

  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const settle = async () => {
    for (let turn = 0; turn < 6; turn += 1) {
      await renderer.act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
    }
  };
  const press = async (node: renderer.ReactTestInstance) => {
    await renderer.act(async () => { node.props.onPress(); });
    await settle();
  };
  const mainButton = () => tree.root.findAll((node) => String(node.type) === 'primarybutton')[0];
  const maker = (start: { headers: Headers }) => start.headers.get('x-magicbooklet-ai-maker');

  /** Opens the template and fills its boxes, up to a pressable Generate. */
  const openFilled = async (preset: object) => {
    auth.state.api = createApiClient({
      baseUrl: 'https://magicbooklet.test',
      getAccessToken: async () => 'token-1',
      clientInfo: { appVersion: '0.2.3', apiVersion: 1, catalogSchemaVersion: 3 },
      fetcher: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const { pathname } = new URL(String(input));
        if (pathname.endsWith('/runs')) {
          starts.push({ headers: new Headers(init.headers), body: String(init.body) });
          if (loseFirstAnswer && starts.length === 1) throw new Error('The connection was lost.');
          return json(STARTED);
        }
        if (pathname.startsWith('/api/presets/')) return json({ preset });
        return json({ id: 'task-1', status: 'succeeded', output: 'https://cdn.test/result.mp4' });
      }) as typeof fetch,
    });
    await renderer.act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={new QueryClient()}>
          <PresetOrTemplateScreen slug={asked.slug} version={null} renderTemplate={() => null as never} />
        </QueryClientProvider>,
      );
    });
    await settle();
    for (const { label } of asked.boxes) {
      await press(tree.root.findAll((node) => (
        typeof node.type === 'string' && typeof node.props.onPress === 'function'
        && [node.props.accessibilityLabel, node.props.label].some((words) => String(words).includes(label))
      ))[0]);
    }
    expect(mainButton().props.disabled).toBe(false);
  };

  beforeEach(() => {
    resetAiDataConsentForTests();
    storage.clear();
    // Allowed sharing before any company was asked about on its own.
    storage.set(AI_DATA_CONSENT_STORAGE_KEY, JSON.stringify({ version: 4, grantedAt: '2026-12-20T00:00:00.000Z' }));
    dialog.showConfirmDialog.mockReset().mockResolvedValue(true);
    auth.state = { user: { id: 'user-1' }, identityUserId: 'user-1', credits: 900 };
    starts = [];
    loseFirstAnswer = false;
  });

  it('asks about it by name, names it on the run, and does both the same way at Check again', async () => {
    loseFirstAnswer = true;
    await openFilled(asked);
    await press(mainButton());
    expect(dialog.showConfirmDialog.mock.calls.map(([question]) => question.title)).toEqual(['Share your prompts and media with Future Labs?']);
    expect(JSON.parse(storage.get(AI_DATA_CONSENT_STORAGE_KEY)!)).toMatchObject({ version: 4, also: ['Future Labs'] });

    expect(mainButton().props.label).toBe('Check again');
    await press(mainButton());
    expect(starts.map(maker)).toEqual(['Future%20Labs', 'Future%20Labs']);
    expect(starts[1].headers.get('Idempotency-Key')).toBe(starts[0].headers.get('Idempotency-Key'));
    expect(starts[1].body).toBe(starts[0].body);
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
  });

  it('sends nothing on Don’t Allow', async () => {
    dialog.showConfirmDialog.mockResolvedValue(false);
    await openFilled(asked);
    await press(mainButton());
    expect(dialog.showConfirmDialog).toHaveBeenCalledTimes(1);
    expect(starts).toEqual([]);
  });

  it('asks nothing and names nobody when the server names no company', async () => {
    await openFilled(getPreset.response.preset);
    await press(mainButton());
    expect(dialog.showConfirmDialog).not.toHaveBeenCalled();
    expect(starts.map(maker)).toEqual([null]);
  });
});
