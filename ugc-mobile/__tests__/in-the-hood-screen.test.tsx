import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = Record<string, unknown> & { children?: React.ReactNode };

/** What In the Hood's own box does; the run around it is `studio-template-screen.test.tsx`'s. */
const api = vi.hoisted(() => ({ quoteAnimeStudio: vi.fn(), listAnimeStudioRuns: vi.fn(), startAnimeStudioRun: vi.fn() }));
const media = vi.hoisted(() => ({ pickMedia: vi.fn(), uploadPickedMedia: vi.fn() }));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  ActivityIndicator: () => null,
  Keyboard: { dismiss: vi.fn() },
  Platform: { OS: 'ios', select: (choices: Record<string, unknown>) => choices.ios ?? choices.default },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  TextInput: (props: MockProps) => React.createElement('text-input', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('expo-image', () => ({ Image: (props: MockProps) => React.createElement('image', props) }));
vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('lucide-react-native', () => Object.fromEntries(
  ['ArrowRight', 'ChevronDown', 'ChevronUp', 'Clapperboard', 'ImagePlus', 'RefreshCw', 'Sparkles', 'X'].map((name) => [name, () => null]),
));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@/lib/shown-studio-templates', () => ({ useShownStudioTemplates: () => null, isStudioTemplateShown: () => true }));
vi.mock('@/components/keyboard-aware', () => ({
  KeyboardAvoidingArea: ({ children }: MockProps) => React.createElement('keyboard-area', null, children),
  KeyboardInsetScrollView: ({ children }: MockProps) => React.createElement('scroll', null, children),
}));
vi.mock('@/components/media-preview', () => ({ MediaPreview: () => null }));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  Card: ({ children, ...props }: MockProps) => React.createElement('card', props, children),
  CheckRow: (props: MockProps) => React.createElement('check-row', props),
  Pill: () => null,
  PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
  StatusBlock: (props: MockProps) => React.createElement('status-block', props),
}));
vi.mock('@/lib/accessibility-announcement', () => ({ announceQueued: vi.fn() }));
vi.mock('@/lib/action-sheet', () => ({ showActionSheet: vi.fn() }));
vi.mock('@/lib/active-generations', () => ({ invalidateActiveGenerations: vi.fn() }));
vi.mock('@/lib/ai-data-consent', () => ({ withAiDataConsent: async (action: () => void) => action() }));
vi.mock('@/lib/api-client', () => ({ ApiError: class ApiError extends Error {} }));
vi.mock('@/lib/auth', () => {
  const state = { api, user: { id: 'user-1' }, identityUserId: 'user-1', credits: 500, refreshProfile: async () => undefined, updateCredits: () => undefined };
  return { useAuth: () => state };
});
vi.mock('@/lib/haptics', () => ({ haptic: { light: vi.fn(), select: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/media', () => media);
vi.mock('@/lib/post-create-key', () => ({ createPostCreateKey: () => 'key-1' }));
vi.mock('@/lib/pricing', () => ({ formatCreditAmount: (value: number) => String(value) }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSidePadding: (base: number) => ({ paddingHorizontal: base }) }));
vi.mock('@/lib/use-readable-column', () => ({ useReadableColumn: () => ({ width: 640, inset: 0 }) }));

import { InTheHoodScreen } from '../components/in-the-hood-screen';
import { IN_THE_HOOD_PLACEHOLDER } from '../lib/in-the-hood-policy/in-the-hood-policy';
import { PRESET_CONSENT_LINE } from '../lib/preset-policy/preset-policy';

const RUN = { id: 'run-1', template: 'in-the-hood', aspectRatio: '9:16', status: 'writing', stageLabel: 'Writing the scene', idea: '', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100 };

describe('In the Hood in the app', () => {
  let tree: renderer.ReactTestRenderer;
  const hosts = (type: string) => tree.root.findAll((node) => String(node.type) === type);
  const press = (action: () => unknown) => renderer.act(async () => { await action(); });
  const make = () => hosts('primary-button')[0].props as { label: string; disabled?: boolean; onPress: () => void };
  const says = (words: string) => hosts('text').some((node) => node.props.children === words);
  const addPicture = () => press(() => hosts('secondary-button').find((node) => node.props.label === 'Picture')!.props.onPress());

  beforeEach(async () => {
    vi.clearAllMocks();
    api.quoteAnimeStudio.mockResolvedValue({ quote: { total: 100 } });
    api.listAnimeStudioRuns.mockResolvedValue({ runs: [] });
    api.startAnimeStudioRun.mockResolvedValue({ run: RUN });
    media.pickMedia.mockResolvedValue({ uri: 'file:///me.jpg', mimeType: 'image/jpeg', fileName: 'me.jpg', fileSize: 10 });
    media.uploadPickedMedia.mockResolvedValue({ signedUrl: 'https://cdn.test/me.jpg', storagePath: 'user-1/me.jpg' });
    await renderer.act(async () => { tree = renderer.create(<InTheHoodScreen />); });
  });

  it('is one box for a name, a button for a picture and the settings chip', () => {
    expect(hosts('text-input')).toHaveLength(1);
    expect(hosts('text-input')[0].props).toMatchObject({ accessibilityLabel: 'Character', placeholder: IN_THE_HOOD_PLACEHOLDER });
    expect(hosts('secondary-button').map((node) => node.props.label)).toEqual(['Picture', '10 s · 480p']);
    expect(make()).toMatchObject({ label: 'Make it · 100 credits', disabled: true });
  });

  it('makes one from a name alone', async () => {
    await press(() => hosts('text-input')[0].props.onChangeText(' a jackal   god '));
    await press(() => make().onPress());
    const [body, key, template] = api.startAnimeStudioRun.mock.calls[0];
    expect([key, template]).toEqual(['key-1', 'in-the-hood']);
    expect(body).toMatchObject({ idea: 'a jackal god' });
    expect(body).not.toHaveProperty('pictures');
  });

  it('makes one from a picture alone, and says whose photo may be used', async () => {
    expect(says(PRESET_CONSENT_LINE)).toBe(false);
    await addPicture();
    expect(says(PRESET_CONSENT_LINE)).toBe(true);
    expect(hosts('image')[0].props.source).toEqual({ uri: 'file:///me.jpg' });
    expect(make().disabled).toBe(false);
    await press(() => make().onPress());
    expect(api.startAnimeStudioRun.mock.calls[0][0]).toMatchObject({ idea: '', pictures: [{ url: 'https://cdn.test/me.jpg', storagePath: 'user-1/me.jpg' }] });
  });

  it('is back to asking once the picture is taken out', async () => {
    await addPicture();
    await press(() => hosts('pressable').find((node) => node.props.accessibilityLabel === 'Remove the picture')!.props.onPress());
    expect(hosts('image')).toHaveLength(0);
    expect(make().disabled).toBe(true);
  });
});
