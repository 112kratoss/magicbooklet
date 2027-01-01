import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = Record<string, unknown> & { children?: React.ReactNode };

/** What Manga to anime's own box does; the run around it is `studio-template-screen.test.tsx`'s. */
const api = vi.hoisted(() => ({ quoteAnimeStudio: vi.fn(), listAnimeStudioRuns: vi.fn(), startAnimeStudioRun: vi.fn() }));
const media = vi.hoisted(() => ({ pickMediaList: vi.fn(), uploadPickedMedia: vi.fn() }));
const sheets = vi.hoisted(() => ({ showActionSheet: vi.fn() }));
const auth = vi.hoisted(() => ({ state: {} as Record<string, unknown> }));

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
vi.mock('../assets/images/manga-look-anime.jpg', () => ({ default: {} }));
vi.mock('../assets/images/manga-look-film-3d.jpg', () => ({ default: {} }));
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
vi.mock('@/lib/action-sheet', () => sheets);
vi.mock('@/lib/active-generations', () => ({ invalidateActiveGenerations: vi.fn() }));
vi.mock('@/lib/ai-data-consent', () => ({ withAiDataConsent: async (action: () => void) => action() }));
vi.mock('@/lib/api-client', () => ({ ApiError: class ApiError extends Error {} }));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth.state }));
vi.mock('@/lib/haptics', () => ({ haptic: { light: vi.fn(), select: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/media', () => media);
vi.mock('@/lib/post-create-key', () => ({ createPostCreateKey: () => 'key-1' }));
vi.mock('@/lib/pricing', () => ({ formatCreditAmount: (value: number) => String(value) }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSidePadding: (base: number) => ({ paddingHorizontal: base }) }));
vi.mock('@/lib/use-readable-column', () => ({ useReadableColumn: () => ({ width: 640, inset: 0 }) }));

import { MangaToAnimeScreen } from '../components/manga-to-anime-screen';
import { MANGA_LANGUAGES, MANGA_NOTE_PLACEHOLDER, MANGA_PAGES_HINT } from '../lib/manga-to-anime-policy/manga-to-anime-policy';

const RUN = { id: 'run-1', template: 'manga-to-anime', aspectRatio: '3:4', status: 'writing', stageLabel: 'Reading your pages', idea: '', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100 };
const asset = (fileName: string) => ({ uri: `file:///${fileName}`, mimeType: 'image/png', fileName, fileSize: 10 });
type SheetAction = { label: string; onPress?: () => void };

describe('Manga to anime in the app', () => {
  let tree: renderer.ReactTestRenderer;
  const hosts = (type: string) => tree.root.findAll((node) => String(node.type) === type);
  const press = (action: () => unknown) => renderer.act(async () => { await action(); });
  const make = () => hosts('primary-button')[0].props as { label: string; disabled?: boolean; onPress: () => void };
  const says = (words: string) => hosts('text').some((node) => node.props.children === words);
  /** The pages' own pictures: the looks' ship with the app and have no address. */
  const shown = () => hosts('image').flatMap((node) => { const { uri } = node.props.source as { uri?: string }; return uri ? [uri] : []; });
  const addPages = async (...names: string[]) => {
    media.pickMediaList.mockResolvedValueOnce(names.map(asset));
    await press(() => hosts('secondary-button').find((node) => node.props.label === 'Pages')!.props.onPress());
  };
  const pressable = (label: string) => hosts('pressable').find((node) => node.props.accessibilityLabel === label)!;
  const menuOf = async (label: string) => {
    await press(() => pressable(label).props.onPress());
    return (sheets.showActionSheet.mock.calls.at(-1)![0] as { actions: SheetAction[] }).actions;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    auth.state = { api, user: { id: 'user-1' }, identityUserId: 'user-1', credits: 500, refreshProfile: async () => undefined, updateCredits: () => undefined };
    api.quoteAnimeStudio.mockResolvedValue({ quote: { total: 100 } });
    api.listAnimeStudioRuns.mockResolvedValue({ runs: [] });
    api.startAnimeStudioRun.mockResolvedValue({ run: RUN });
    media.uploadPickedMedia.mockImplementation(async (_uri: string, { fileName }: { fileName: string }) => ({ signedUrl: `https://cdn.test/${fileName}`, storagePath: `user-1/${fileName}` }));
    await renderer.act(async () => { tree = renderer.create(<MangaToAnimeScreen />); });
  });

  it('is one box: an optional note, a button for pages and the settings chip', () => {
    expect(hosts('text-input')).toHaveLength(1);
    expect(hosts('text-input')[0].props).toMatchObject({ accessibilityLabel: 'Note', placeholder: MANGA_NOTE_PLACEHOLDER });
    expect(hosts('secondary-button').map((node) => node.props.label)).toEqual(['Pages', '10 s · 480p', 'Japanese']);
    expect(says(MANGA_PAGES_HINT)).toBe(true);
    expect(make()).toMatchObject({ label: 'Make it · 100 credits', disabled: true });
  });

  it('picks several pages at once, in the order their names count up, and makes one from them', async () => {
    await addPages('page-10.png', 'page-2.png');
    expect(media.pickMediaList).toHaveBeenCalledWith('image', { allowsMultipleSelection: true });
    expect(shown()).toEqual(['file:///page-2.png', 'file:///page-10.png']);
    expect(says(MANGA_PAGES_HINT)).toBe(true);
    await press(() => hosts('text-input')[0].props.onChangeText(' End on the slash. '));
    await press(() => make().onPress());
    const [body, key, template] = api.startAnimeStudioRun.mock.calls[0];
    expect([key, template]).toEqual(['key-1', 'manga-to-anime']);
    expect(body).toMatchObject({
      idea: 'End on the slash.',
      pictures: [{ url: 'https://cdn.test/page-2.png', storagePath: 'user-1/page-2.png' }, { url: 'https://cdn.test/page-10.png', storagePath: 'user-1/page-10.png' }],
    });
  });

  it('opens on the 3D film, and makes the scene in the look that is picked', async () => {
    const looks = () => hosts('pressable').filter((node) => node.props.accessibilityRole === 'radio').map(({ props }) => [props.accessibilityLabel, (props.accessibilityState as { checked: boolean }).checked]);
    expect(looks()).toEqual([['3D film', true], ['Anime', false]]);
    await press(() => pressable('Anime').props.onPress());
    expect(looks()).toEqual([['3D film', false], ['Anime', true]]);
    await addPages('1.png');
    await press(() => make().onPress());
    expect(api.startAnimeStudioRun.mock.calls[0][0]).toMatchObject({ look: 'anime' });
  });

  it('opens on Japanese, and has the scene spoken in the language picked from its menu', async () => {
    const chip = (label: string) => hosts('secondary-button').find((node) => node.props.accessibilityLabel === `Spoken language, ${label}`)!;
    await press(() => chip('Japanese').props.onPress());
    const { title, actions } = sheets.showActionSheet.mock.calls.at(-1)![0] as { title: string; actions: SheetAction[] };
    expect(title).toBe('Spoken language');
    expect(actions.map(({ label }) => label.replace(/^✓ /, ''))).toEqual(MANGA_LANGUAGES.map(({ name }) => name));
    await press(() => actions.find(({ label }) => label === 'Korean')!.onPress!());
    expect(chip('Korean').props.label).toBe('Korean');
    await addPages('1.png');
    await press(() => make().onPress());
    expect(api.startAnimeStudioRun.mock.calls[0][0]).toMatchObject({ language: 'ko' });
  });

  it('keeps four pages, says which were left out, and stops offering more', async () => {
    await addPages('1.png', '2.png', '3.png', '4.png', '5.png');
    expect(shown()).toHaveLength(4);
    expect(says('A clip takes 4 pages. The last one was left out.')).toBe(true);
    expect(hosts('secondary-button').map((node) => node.props.label)).toEqual(['10 s · 480p', 'Japanese']);
  });

  // Each page holds 250 MB of the account's 1 GB until it has landed, whatever its own size.
  it('sends two pages at a time, and the next press sends only the one that failed', async () => {
    let going = 0;
    let most = 0;
    const land = media.uploadPickedMedia.getMockImplementation()!;
    let broken = true;
    media.uploadPickedMedia.mockImplementation(async (uri: string, options: { fileName: string }) => {
      going += 1;
      most = Math.max(most, going);
      await Promise.resolve();
      going -= 1;
      if (broken && options.fileName === '2.png') throw new Error('The connection was lost.');
      return land(uri, options);
    });
    await addPages('1.png', '2.png', '3.png', '4.png');
    await press(() => make().onPress());
    expect(most).toBe(2);
    expect(api.startAnimeStudioRun).not.toHaveBeenCalled();
    expect(JSON.stringify(hosts('status-block').map((node) => node.props))).toContain('The connection was lost.');

    broken = false;
    await press(() => make().onPress());
    expect(media.uploadPickedMedia.mock.calls.map(([uri]) => uri)).toEqual(['1.png', '2.png', '3.png', '4.png', '2.png'].map((name) => `file:///${name}`));
    expect((api.startAnimeStudioRun.mock.calls[0][0] as { pictures: Array<{ storagePath: string }> }).pictures.map(({ storagePath }) => storagePath))
      .toEqual(['user-1/1.png', 'user-1/2.png', 'user-1/3.png', 'user-1/4.png']);
  });

  it('starts no page still waiting once another account has signed in, and leaves that one a free box', async () => {
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => { arrive = resolve; });
    const land = media.uploadPickedMedia.getMockImplementation()!;
    media.uploadPickedMedia.mockImplementation(async (uri: string, options: { fileName: string }) => {
      await arrived;
      return land(uri, options);
    });
    await addPages('1.png', '2.png', '3.png', '4.png');
    await press(() => { void make().onPress(); });
    expect(media.uploadPickedMedia).toHaveBeenCalledTimes(2);

    auth.state = { ...auth.state, user: { id: 'user-2' }, identityUserId: 'user-2' };
    await renderer.act(async () => { tree.update(<MangaToAnimeScreen />); });
    const free = make().label;
    await press(() => { arrive(); });

    expect(media.uploadPickedMedia).toHaveBeenCalledTimes(2);
    expect(make().label).toBe(free);
    expect(hosts('secondary-button').find((node) => node.props.label === 'Pages')!.props.disabled).not.toBe(true);
    expect(api.startAnimeStudioRun).not.toHaveBeenCalled();
  });

  it('moves a page from its menu, and takes one out', async () => {
    await addPages('a.png', 'b.png', 'c.png');
    expect((await menuOf('Page 1')).map(({ label }) => label)).toEqual(['Move later', 'Remove']);
    const third = await menuOf('Page 3');
    expect(third.map(({ label }) => label)).toEqual(['Move earlier', 'Remove']);
    await press(() => third[0].onPress!());
    expect(shown()).toEqual(['file:///a.png', 'file:///c.png', 'file:///b.png']);
    await press(() => pressable('Remove page 1').props.onPress());
    expect(shown()).toEqual(['file:///c.png', 'file:///b.png']);
  });
});
