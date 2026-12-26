import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';

type MockProps = { children?: React.ReactNode; label?: string } & Record<string, unknown>;

const { remixPress, sendAccessibilityEvent, navState, authState, bundleContentProps, generationSetupState, mutationOptions, queryOptions, queryState, mutationState, router, showActionSheet } = vi.hoisted(() => ({
  // The Remix of a post made elsewhere: what a press asks for, and where it leaves to.
  remixPress: { press: vi.fn(), ask: vi.fn(), open: vi.fn(), inView: null as { id: string; media: unknown } | null },
  authState: {
    user: { id: 'viewer-1' } as { id: string } | null,
    api: { getMarketplaceResourceDetail: vi.fn(), resolvePostResourceFileUrl: vi.fn() },
    credits: 2000 as number | null,
    updateCredits: vi.fn(),
  },
  bundleContentProps: vi.fn(),
  // What `usePostGenerationSetup` answers, and what it was asked for each render.
  generationSetupState: {
    current: { entries: [] as Array<{ label: string; value: string }>, pending: false },
    calls: [] as Array<{ itemId: string; active: boolean }>,
  },
  mutationOptions: { current: null as {
    onSuccess?: (result: unknown, variables: unknown) => Promise<void>;
    onError?: (error: unknown, variables: unknown) => void;
  } | null },
  queryOptions: { current: null as { queryKey?: unknown[]; enabled?: boolean; queryFn?: () => unknown } | null },
  queryState: { current: { data: undefined as unknown, isError: false, error: null as unknown, refetch: vi.fn() } },
  mutationState: { mutate: vi.fn(), isPending: false, error: null as unknown },
  router: { push: vi.fn() },
  sendAccessibilityEvent: vi.fn(),
  // Whether the page's screen is the one in front.
  navState: { focused: true },
  showActionSheet: vi.fn(),
}));

vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }));
vi.mock('react-native', () => ({
  AccessibilityInfo: { sendAccessibilityEvent },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Linking: { openURL: vi.fn() },
  Platform: { OS: 'ios' },
  Pressable: ({ children, style: _style, ...props }: MockProps) => React.createElement('pressable', props, children),
  // The content of the native one is a view of its own, which `innerViewRef` is.
  ScrollView: ({ children, innerViewRef, ...props }: MockProps) => React.createElement(
    'scroll-view', props, React.createElement('scroll-content', { ref: innerViewRef } as object, children),
  ),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(`${name}-icon`, props);
  return {
    ArrowLeft: icon('arrowleft'),
    X: icon('x'),
    ChevronLeft: icon('chevron-left'),
    Copy: icon('copy'),
    Crown: icon('crown'),
    ExternalLink: icon('external-link'),
    Eye: icon('eye'),
    FileText: icon('file'),
    Lock: icon('lock'),
    MessageCircle: icon('message'),
    MoreVertical: icon('more'),
    Repeat2: icon('repeat'),
    // Both share dialects: ShareGlyph picks one per platform.
    Share: icon('share'),
    Share2: icon('share'),
  };
});

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }));
vi.mock('expo-haptics', () => ({ selectionAsync: vi.fn() }));
vi.mock('expo-router', () => ({ router }));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey?: unknown[] }) => {
    queryOptions.current = options;
    return queryState.current;
  },
  useMutation: (options: {
    onSuccess?: (result: unknown, variables: unknown) => Promise<void>;
    onError?: (error: unknown, variables: unknown) => void;
  }) => {
    mutationOptions.current = options;
    return mutationState;
  },
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueriesData: vi.fn() }),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => authState,
}));

vi.mock('@/lib/action-sheet', () => ({ showActionSheet }));

vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => navState.focused }));

vi.mock('@/lib/use-platform-remix-press', () => ({
  askToLeaveForRemix: remixPress.ask,
  openRemixLink: remixPress.open,
  usePlatformRemixPress: (inView: { id: string; media: unknown } | null) => {
    remixPress.inView = inView;
    return remixPress.press;
  },
}));

vi.mock('@/lib/use-post-generation-setup', () => ({
  usePostGenerationSetup: (item: { id: string }, active: boolean) => {
    generationSetupState.calls.push({ itemId: item.id, active });
    return generationSetupState.current;
  },
}));

vi.mock('@/components/generation-references', () => ({
  GenerationOutputs: (props: MockProps) => React.createElement('generation-outputs', props),
  GenerationReferences: (props: MockProps) => React.createElement('generation-references', props),
}));

vi.mock('@/components/save-heart', () => ({
  SaveHeart: (props: MockProps) => React.createElement('save-heart', props),
}));

vi.mock('@/components/ui', async (importOriginal) => {
  // The real controls (`SegmentedControl` and the buttons): what the screen draws is what is pressed.
  const actual = await importOriginal<typeof import('@/components/ui')>();
  return {
    ...actual,
    CreatorAvatar: (props: MockProps) => React.createElement('avatar', props),
    Pill: ({ label, ...props }: MockProps) => React.createElement('text', props, label),
  };
});

vi.mock('@/components/project-shots', () => ({
  ProjectShots: (props: MockProps) => React.createElement('project-shots', props),
}));

vi.mock('@/components/post-resource-bundle-content', () => ({
  PostResourceBundleContent: (props: unknown) => {
    bundleContentProps(props);
    return null;
  },
  ResourceAction: ({ label, ...props }: MockProps) => React.createElement('pressable', { accessibilityLabel: label, ...props }, label),
  ResourceRevisionSwitch: ({ selected, onSelect }: { selected: string; onSelect: (revision: string) => void }) => React.createElement(
    'view',
    {},
    ['latest', 'purchased'].map((revision) => React.createElement('pressable', {
      key: revision,
      accessibilityLabel: `Show ${revision} recipe version`,
      accessibilityState: { selected: selected === revision },
      onPress: () => onSelect(revision),
    })),
  ),
}));

import { leadToRemixLink, REMIX_LINK_LEAD_MS, runRemixLinkPress } from '@/lib/remix-link-state';
import { PostDetailsPage } from '@/components/post-details-page';
import { CREATOR_PROFILE_PRESS_DELAY_MS, setCreatorProfilePreparer } from '@/lib/creator-profile-opening';
import { postViewCountLabels } from '@/lib/view-count/view-count';
import { formatUnlockDate } from '@/lib/unlock-library-view-model';

function showcaseItem(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return {
    id: 'post-1',
    source: 'showcase-feed',
    sourceType: 'showcase',
    title: 'Minnal Murali',
    displayText: 'Minnal Murali',
    mediaItems: [],
    creatorLabel: '@batman',
    creatorUsername: 'batman',
    createdAt: '2026-08-23T09:00:00.000Z',
    saveCount: 0,
    commentCount: 2,
    canComment: true,
    canSave: true,
    canShare: true,
    isSaved: false,
    showcasePostId: 'post-1',
    ownerPostId: null,
    availableActions: ['save', 'comment', 'share', 'recreate', 'view-details'],
    details: {
      title: 'Minnal Murali',
      prompt: '',
      body: '',
      categoryLabel: 'Image',
      sourceLabel: 'Showcase',
      creatorLabel: '@batman',
      creatorAvatar: null,
      saveCount: 0,
      remixCount: 0,
      unlock: {
        resourceId: 'asset-1',
        postId: 'post-1',
        title: 'Minnal Murali',
        accessMode: 'free',
        priceLabel: 'Free',
        previewText: null,
        resourceKinds: ['prompt', 'notes', 'remix'],
        allowRemix: true,
      },
    },
    ...overrides,
  } as unknown as ImmersivePreviewItem;
}

function render(element: React.ReactElement) {
  let tree: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    tree = renderer.create(element);
  });
  return tree!;
}

function textValues(tree: renderer.ReactTestRenderer) {
  return tree.root.findAll((node) => String(node.type) === 'text')
    .flatMap((node) => typeof node.props.children === 'string' ? [node.props.children] : []);
}

function pressable(tree: renderer.ReactTestRenderer, label: string) {
  return tree.root.findAll((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label)[0];
}

function page(props: Partial<React.ComponentProps<typeof PostDetailsPage>> = {}) {
  return (
    <PostDetailsPage
      active
      bottomInset={0}
      height={800}
      item={showcaseItem()}
      onRecreate={vi.fn()}
      onSave={vi.fn()}
      onShare={vi.fn()}
      saveLoading={false}
      topInset={0}
      width={400}
      {...props}
    />
  );
}

describe('PostDetailsPage', () => {
  // The reel builds a neighbour's page a part at a time while it rests (lib/reel-slide-build.ts).
  it('draws its parts top to bottom: the facts, then the actions with the prompt, then the recipe', () => {
    const item = showcaseItem({ sourceType: 'generation', generationId: 'owner-generation',
      details: { ...showcaseItem().details!, unlock: null, prompt: 'A lighthouse in a violet storm' } });
    const tree = render(page({ item, parts: 1 }));
    expect(textValues(tree)).toContain(item.details!.title);
    expect(textValues(tree)).not.toContain('Share');
    expect(textValues(tree)).not.toContain('Prompt');
    expect(tree.root.findAllByType('generation-references' as never)).toHaveLength(0);

    renderer.act(() => tree.update(page({ item, parts: 2 })));
    expect(textValues(tree)).toContain('Share');
    expect(textValues(tree)).toContain('Prompt');
    expect(tree.root.findAllByType('generation-references' as never)).toHaveLength(0);

    renderer.act(() => tree.update(page({ item, parts: 3 })));
    expect(tree.root.findAllByType('generation-references' as never)).toHaveLength(1);
  });

  it('draws the whole page for every host that does not ask for parts', () => {
    const item = showcaseItem({ sourceType: 'generation', generationId: 'owner-generation',
      details: { ...showcaseItem().details!, unlock: null } });
    const tree = render(page({ item }));
    expect(textValues(tree)).toContain('Share');
    expect(tree.root.findAllByType('generation-references' as never)).toHaveLength(1);
  });

  it('loads owner references only on the active creation details slide', () => {
    const item = showcaseItem({ sourceType: 'generation', generationId: 'owner-generation',
      details: { ...showcaseItem().details!, unlock: null } });
    const tree = render(page({ item }));
    expect(tree.root.findByType('generation-references' as never).props.generationId).toBe('owner-generation');
    renderer.act(() => tree.update(page({ item, active: false })));
    expect(tree.root.findAllByType('generation-references' as never)).toHaveLength(0);
    renderer.act(() => tree.update(page({ item: showcaseItem({ generationId: 'someone-elses-generation' }) })));
    expect(tree.root.findAllByType('generation-references' as never)).toHaveLength(0);
  });
  // The library sends a run's first file only; the details slide lists them all (audit 01-2).
  it('lists the outputs of a run that made several under its facts, on the active slide only', () => {
    const creation = (outputCount: number | null) => showcaseItem({
      sourceType: 'generation',
      generationId: 'owner-generation',
      details: {
        ...showcaseItem().details!,
        unlock: null,
        generationInfo: { model: 'Nano Banana 2', createdAt: '', duration: null, cost: 8, outputCount, inputMedia: null },
      },
    });
    const tree = render(page({ item: creation(3) }));
    expect(tree.root.findByType('generation-outputs' as never).props).toMatchObject({ generationId: 'owner-generation', count: 3 });
    const values = textValues(tree);
    expect(values.slice(values.indexOf('Outputs'), values.indexOf('Outputs') + 2)).toEqual(['Outputs', '3']);
    const order = tree.root.findAll((node) => ['generation-outputs', 'generation-references'].includes(String(node.type)))
      .map((node) => String(node.type));
    expect(order).toEqual(['generation-outputs', 'generation-references']);

    renderer.act(() => tree.update(page({ item: creation(3), active: false })));
    expect(tree.root.findAllByType('generation-outputs' as never)).toHaveLength(0);
    renderer.act(() => tree.update(page({ item: creation(null) })));
    expect(tree.root.findAllByType('generation-outputs' as never)).toHaveLength(0);
    expect(textValues(tree)).not.toContain('Outputs');
  });

  beforeEach(() => {
    bundleContentProps.mockClear();
    generationSetupState.current = { entries: [], pending: false };
    generationSetupState.calls.length = 0;
    queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn() };
    authState.user = { id: 'viewer-1' };
    authState.credits = 2000;
    authState.updateCredits.mockClear();
    mutationState.mutate.mockClear();
    mutationOptions.current = null;
    router.push.mockClear();
    showActionSheet.mockClear();
  });

  // Owner, 2026-11-03: a creation's settings are a standard detail, on a quiet
  // line under Made with, for everyone and before any unlock.
  describe("the creation's settings", () => {
    const madeWithPost = () => showcaseItem({ generationId: 'gen-1', details: { ...showcaseItem().details!, model: 'nano-banana-2' } });

    function setupLine(tree: renderer.ReactTestRenderer) {
      return tree.root.findAll((node) => String(node.type) === 'text'
        && typeof node.props.accessibilityLabel === 'string'
        && node.props.accessibilityLabel.startsWith('Generation settings:'))[0];
    }

    it('draws them under Made with, in the web post page\'s words, each value named for VoiceOver', () => {
      generationSetupState.current = {
        entries: [
          { label: 'Aspect ratio', value: '9:16' },
          { label: 'Resolution', value: '1K' },
          { label: 'Output format', value: 'JPG' },
        ],
        pending: false,
      };
      const tree = render(page({ item: madeWithPost() }));

      const line = setupLine(tree);
      expect(line.props.children).toBe('9:16 · 1K · JPG');
      expect(line.props.accessibilityLabel)
        .toBe('Generation settings: Aspect ratio: 9:16, Resolution: 1K, Output format: JPG');
      const values = textValues(tree);
      const madeWith = values.findIndex((value) => value.includes('Made with Nano Banana 2.0'));
      expect(madeWith).toBeGreaterThan(-1);
      expect(values.indexOf('9:16 · 1K · JPG')).toBe(madeWith + 1);
      // The theme's colour and the body text it sits under, never a size of its own.
      expect(line.props.style).toMatchObject({ fontSize: 14 });
      expect(generationSetupState.calls.at(-1)).toEqual({ itemId: 'post-1', active: true });
    });

    it('holds the line\'s place while the post\'s read brings them, hidden from VoiceOver', () => {
      generationSetupState.current = { entries: [], pending: true };
      const tree = render(page({ item: madeWithPost() }));

      expect(setupLine(tree)).toBeUndefined();
      const held = tree.root.findAll((node) => String(node.type) === 'text' && node.props.children === ' ');
      expect(held).toHaveLength(1);
      expect(held[0].props).toMatchObject({ accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' });
    });

    it('draws nothing for a post with none', () => {
      const tree = render(page({ item: madeWithPost() }));
      expect(setupLine(tree)).toBeUndefined();
      expect(tree.root.findAll((node) => String(node.type) === 'text' && node.props.children === ' ')).toHaveLength(0);
    });
  });

  // This page is where the app keeps a post's views. The reel's rail gave them
  // up to stop taking half the screen, as the web's phone rail already had, so
  // nothing else in the app shows them over a full-screen post.
  describe("the post's views", () => {
    const counted = (count: number | null) => showcaseItem({
      viewLabels: count === null ? null : postViewCountLabels({ viewCount: count, visibility: 'public' }),
    });

    function viewCount(tree: renderer.ReactTestRenderer) {
      return tree.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'post-view-count')[0];
    }

    it('ends the Made with line, with the whole number spoken', () => {
      const tree = render(page({ item: counted(1234) }));

      const count = viewCount(tree);
      expect(count.props).toMatchObject({ accessible: true, accessibilityRole: 'text', accessibilityLabel: '1,234 views' });
      expect(count.findAll((node) => String(node.type) === 'eye-icon')).toHaveLength(1);
      expect(count.findAll((node) => String(node.type) === 'text').map((node) => node.props.children)).toEqual(['1.2K']);
      // Information, never a button: no press, and no button around it.
      expect(count.props.onPress).toBeUndefined();
      expect(tree.root.findAll((node) => String(node.type) === 'pressable')
        .some((button) => button.findAll((node) => node === count).length > 0)).toBe(false);
    });

    it('draws nothing where there are no views to show', () => {
      expect(viewCount(render(page({ item: counted(null) })))).toBeUndefined();
      expect(viewCount(render(page({ item: counted(0) })))).toBeUndefined();
    });

    // The count used to be `PostViewCount`, whose 44pt box is sized for a row
    // of buttons: it took the line from 21pt to 44pt, and only on a post that
    // had views, so the lines under it sat differently post to post in one reel
    // (review of #968). `PostViewCountLine` carries no height of its own.
    it('leaves the line its own height, with no box of its own', () => {
      const count = viewCount(render(page({ item: counted(1234) })));
      const style = Array.isArray(count.props.style)
        ? Object.assign({}, ...count.props.style.filter(Boolean))
        : count.props.style;
      expect(style.minHeight).toBeUndefined();
      expect(style.height).toBeUndefined();
      expect(style.paddingHorizontal).toBeUndefined();
      expect(style.paddingVertical).toBeUndefined();
      // Its place in the line is all the caller sets.
      expect(style.marginLeft).toBe('auto');
    });

    // Both sides of the row's condition: the meta line and the count come and
    // go with the post, so each may be there without the other.
    it('draws the count on a post whose line has no other facts', () => {
      const tree = render(page({
        item: showcaseItem({
          viewLabels: postViewCountLabels({ viewCount: 7, visibility: 'public' }),
          details: { ...showcaseItem().details!, categoryLabel: '', sourceLabel: '' },
        }),
      }));
      expect(viewCount(tree)).toBeDefined();
    });

    it('draws the line with no count on a post that has views to hide', () => {
      const tree = render(page({ item: counted(null) }));
      expect(viewCount(tree)).toBeUndefined();
      expect(textValues(tree).some((value) => value.includes('Image'))).toBe(true);
    });
  });

  it('shows no unlock button and no locked copy while the bundle is still loading', () => {
    const tree = render(page());

    const values = textValues(tree);
    expect(values).toContain('Recipe');
    expect(values).toContain('Free');
    expect(values).toContain('Prompt');
    expect(pressable(tree, 'Get free recipe')).toBeUndefined();
    expect(bundleContentProps).not.toHaveBeenCalled();
    expect(tree.root.findAll((node) => String(node.type) === 'activity-indicator')).toHaveLength(1);
  });

  it('sells a locked free bundle as Free, never as a zero amount', () => {
    queryState.current = {
      data: { bundle: { viewerCanAccess: false, priceQuote: { formatted: '₹0' }, resources: null, lockedPreview: null } },
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
    const tree = render(page());

    const values = textValues(tree);
    expect(values).toContain('Free');
    expect(values).not.toContain('₹0');
    expect(pressable(tree, 'Get free recipe')).toBeDefined();
    expect(bundleContentProps).toHaveBeenCalledWith(expect.objectContaining({ resources: null }));
  });

  it('drops the sales pitch after unlock and keeps remix access as a flag, not a card', () => {
    queryState.current = {
      data: {
        bundle: {
          viewerCanAccess: true,
          priceQuote: { formatted: '₹0' },
          lockedPreview: null,
          resources: {
            promptText: null,
            notesMarkdown: null,
            workflowShareUrl: null,
            workflowSnapshot: null,
            attachments: [],
            allowRemix: false,
            items: [
              { id: 'prompt', type: 'prompt', title: 'Prompt', role: 'primary', sectionId: null, description: null, textContent: 'A hero in red', externalUrl: null, storagePath: null, contentType: null, sizeBytes: null, workflowSnapshot: null, sortOrder: 0, isPrimary: true, remixUse: 'none' },
              { id: 'remix', type: 'remix_access', title: 'Remix access', role: 'primary', sectionId: null, description: null, textContent: null, externalUrl: null, storagePath: null, contentType: null, sizeBytes: null, workflowSnapshot: null, sortOrder: 1, isPrimary: false, remixUse: 'none' },
            ],
          },
        },
      },
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
    const tree = render(page());

    const values = textValues(tree);
    expect(values).toContain('Recipe');
    expect(values).toContain('Unlocked');
    expect(values).toContain('Remix included');
    expect(values).not.toContain('₹0');
    expect(values).not.toContain('Free');
    expect(values).not.toContain('The prompt, files and notes behind this result.');
    expect(pressable(tree, 'Get free recipe')).toBeUndefined();

    const resources = bundleContentProps.mock.calls.at(-1)?.[0].resources;
    expect(resources.items.map((item: { type: string }) => item.type)).toEqual(['prompt']);
    expect(resources.allowRemix).toBe(false);
  });

  it('names the primary action after the source and leads with the creator', () => {
    const onRecreate = vi.fn();
    const onCreatorOpen = vi.fn();
    const onComments = vi.fn();
    const tree = render(page({ onRecreate, onCreatorOpen, onComments }));

    expect(pressable(tree, 'Remix')).toBeDefined();
    expect(pressable(tree, 'Recreate')).toBeUndefined();
    // The Comments button carries the count, so the line under the title leaves it out (A5, 2026-10-21),
    // and a screen reader hears it from the button.
    expect(textValues(tree)).toContain('Image');
    expect(textValues(tree).filter((value) => value.includes('comment'))).toEqual([]);
    expect(pressable(tree, 'Comments').props.accessibilityValue).toEqual({ text: '2 comments' });

    renderer.act(() => {
      pressable(tree, 'Remix').props.onPress();
      pressable(tree, 'Open @batman profile').props.onPress();
      pressable(tree, 'Comments').props.onPress();
    });
    expect(onRecreate).toHaveBeenCalledWith(expect.objectContaining({ id: 'post-1' }));
    expect(onCreatorOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'post-1' }));
    expect(onComments).toHaveBeenCalledTimes(1);
  });

  // Review of #679: the creator's page is read once the finger has rested on
  // their name, never for a scroll of the page that starts there.
  it("reads the creator's page once the finger has rested on their name, before the press opens it", () => {
    const prepared: string[] = [];
    const removePreparer = setCreatorProfilePreparer((username) => prepared.push(username));
    const onCreatorOpen = vi.fn();
    const tree = render(page({ onCreatorOpen }));
    const creator = pressable(tree, 'Open @batman profile');

    expect(creator.props.unstable_pressDelay).toBe(CREATOR_PROFILE_PRESS_DELAY_MS);
    renderer.act(() => creator.props.onPressIn());
    expect(prepared).toEqual(['batman']);
    expect(onCreatorOpen).not.toHaveBeenCalled();

    removePreparer();
  });

  it('gives a post without comments an empty value, never none: Android keeps a value set back to undefined', () => {
    const tree = render(page({ onComments: vi.fn(), item: showcaseItem({ commentCount: 0 }) }));

    expect(pressable(tree, 'Comments').props.accessibilityValue).toEqual({ text: '' });
  });

  it.each([
    ['no way to open the comments', {}],
    ['a post that takes no comments', { onComments: vi.fn(), item: showcaseItem({ canComment: false }) }],
  ])('keeps the comment count on the line under the title where there is no Comments button: %s', (_case, props) => {
    const tree = render(page(props));

    expect(pressable(tree, 'Comments')).toBeUndefined();
    expect(textValues(tree)).toContain('Image · 2 comments');
  });

  // A post shared by link takes no saves: every other surface leaves Save out, and so does the page,
  // rather than draw a dimmed button that answers nothing.
  it('draws no Save on a post that takes none, and leaves Share live', () => {
    const tree = render(page({ onComments: vi.fn(), item: showcaseItem({ canSave: false, canComment: false }) }));

    expect(pressable(tree, 'Save')).toBeUndefined();
    expect(pressable(tree, 'Saved')).toBeUndefined();
    expect(tree.root.findAllByType('save-heart' as never)).toHaveLength(0);
    expect(pressable(tree, 'Share')).toBeDefined();
    expect(pressable(tree, 'Share').props.disabled).toBeFalsy();
  });

  it('keeps Saved on a post saved before it went link-only, so the save can be taken back', () => {
    const onSave = vi.fn();
    const item = showcaseItem({ canSave: true, isSaved: true, canComment: false });
    const tree = render(page({ onSave, item }));

    renderer.act(() => pressable(tree, 'Saved').props.onPress());
    expect(onSave).toHaveBeenCalledWith(item);
  });

  it('has no page-level primary for a locked paid post', () => {
    const tree = render(page({
      item: showcaseItem({ availableActions: ['save', 'comment', 'share', 'unlock-remix', 'view-details'] }),
    }));

    expect(pressable(tree, 'Remix')).toBeUndefined();
    expect(pressable(tree, 'Recreate')).toBeUndefined();
  });

  it('carries its own header whose back returns to the media', () => {
    const onBack = vi.fn();
    const onActionsOpen = vi.fn();
    const tree = render(page({ onBack, onActionsOpen }));

    expect(textValues(tree)).toContain('Details');
    renderer.act(() => {
      pressable(tree, 'Back to media').props.onPress();
      pressable(tree, 'More options').props.onPress();
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onActionsOpen).toHaveBeenCalledTimes(1);
  });

  it('calls the way back "Back to post" on a text post and hides the title the host printed', () => {
    const tree = render(page({
      hostRendersPostText: true,
      onBack: vi.fn(),
      item: showcaseItem({ previewKind: 'text', details: { ...showcaseItem().details!, unlock: null } }),
    }));

    expect(pressable(tree, 'Back to post')).toBeDefined();
    expect(textValues(tree)).not.toContain('Minnal Murali');
    expect(textValues(tree)).not.toContain('Recipe');
  });
});

describe("unlocking the creator's resources", () => {
  const lockedBundle = (priceUsdCents: number) => ({
    data: { bundle: { viewerCanAccess: false, priceUsdCents, resources: null, lockedPreview: null } },
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  const paidItem = () => {
    const details = showcaseItem().details!;
    return showcaseItem({
      details: { ...details, unlock: { ...details.unlock!, accessMode: 'paid', priceLabel: '900 credits' } },
    });
  };

  beforeEach(() => {
    authState.user = { id: 'viewer-1' };
    authState.credits = 2000;
    authState.updateCredits.mockClear();
    mutationState.mutate.mockClear();
    mutationOptions.current = null;
    router.push.mockClear();
    showActionSheet.mockClear();
  });

  it('asks before a paid unlock spends credits, and spends only on the confirmed action', () => {
    queryState.current = lockedBundle(900);
    const tree = render(page({ item: paidItem() }));

    renderer.act(() => { pressable(tree, 'Unlock for 900 credits').props.onPress(); });
    expect(mutationState.mutate).not.toHaveBeenCalled();
    expect(showActionSheet).toHaveBeenCalledTimes(1);

    // The marketplace's own words for the same spend.
    const request = showActionSheet.mock.calls[0]?.[0] as {
      title: string;
      message: string;
      actions: Array<{ label: string; onPress: () => void }>;
    };
    expect(request.title).toBe('Unlock this recipe?');
    expect(request.message).toBe('900 credits will come off your balance.');
    expect(request.actions.map((action) => action.label)).toEqual(['Unlock for 900 credits']);

    request.actions[0]!.onPress();
    expect(mutationState.mutate).toHaveBeenCalledTimes(1);
  });

  it('takes a free bundle in one tap', () => {
    queryState.current = lockedBundle(0);
    const tree = render(page());

    renderer.act(() => { pressable(tree, 'Get free recipe').props.onPress(); });
    expect(showActionSheet).not.toHaveBeenCalled();
    expect(mutationState.mutate).toHaveBeenCalledTimes(1);
  });

  it('applies the balance a credit unlock leaves, and leaves it alone when none comes back', async () => {
    queryState.current = lockedBundle(900);
    render(page({ item: paidItem() }));

    const target = { postId: 'post-1', resourceId: 'asset-1', accessMode: 'paid', priceUsdCents: 900 };
    await mutationOptions.current?.onSuccess?.({ success: true, entitlement: 'post_resource_unlock', credits: 1100 }, target);
    expect(authState.updateCredits).toHaveBeenCalledWith(1100);

    authState.updateCredits.mockClear();
    await mutationOptions.current?.onSuccess?.({ success: true, alreadyProcessed: false }, target);
    expect(authState.updateCredits).not.toHaveBeenCalled();
  });

  it('sends a signed-out reader to sign in and back to the post', () => {
    authState.user = null;
    queryState.current = lockedBundle(900);
    const tree = render(page({ item: paidItem(), authReturnTo: '/post/post-1' }));

    renderer.act(() => { pressable(tree, 'Sign in to unlock').props.onPress(); });
    expect(router.push).toHaveBeenCalledWith({ pathname: '/auth', params: { returnTo: '/post/post-1' } });
    expect(showActionSheet).not.toHaveBeenCalled();
    expect(mutationState.mutate).not.toHaveBeenCalled();
  });

  it('keeps the plain sign-in for a host that names no way back', () => {
    authState.user = null;
    queryState.current = lockedBundle(900);
    const tree = render(page({ item: paidItem() }));

    renderer.act(() => { pressable(tree, 'Sign in to unlock').props.onPress(); });
    expect(router.push).toHaveBeenCalledWith('/auth');
  });

  it('holds the spend and offers credits when the known balance is short', () => {
    authState.credits = 100;
    queryState.current = lockedBundle(900);
    const tree = render(page({ item: paidItem() }));

    expect(pressable(tree, 'Unlock for 900 credits').props.disabled).toBe(true);
    expect(textValues(tree)).toContain('You need 800 more credits.');
    renderer.act(() => { pressable(tree, 'Unlock for 900 credits').props.onPress(); });
    expect(showActionSheet).not.toHaveBeenCalled();

    renderer.act(() => { pressable(tree, 'Get credits').props.onPress(); });
    expect(router.push).toHaveBeenCalledWith('/pricing');
  });

  it('offers no credits while the balance covers the price', () => {
    queryState.current = lockedBundle(900);
    const tree = render(page({ item: paidItem() }));

    expect(pressable(tree, 'Unlock for 900 credits').props.disabled).toBe(false);
    expect(pressable(tree, 'Get credits')).toBeUndefined();
  });
});

describe('the bundle read', () => {
  beforeEach(() => {
    authState.user = { id: 'viewer-1' };
    queryOptions.current = null;
    queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn() };
  });

  it("is keyed by the viewer, so another account never sees this one's unlock", () => {
    render(page());
    expect(queryOptions.current?.queryKey).toEqual(['post-resource-bundle', 'post-1', 'asset-1', 'viewer-1']);

    authState.user = null;
    render(page());
    expect(queryOptions.current?.queryKey).toEqual(['post-resource-bundle', 'post-1', 'asset-1', null]);
  });
});

describe('the locked card', () => {
  const updatedAt = '2026-10-03T10:00:00.000Z';
  const lockedPaid = (overrides: Record<string, unknown> = {}) => ({
    data: {
      bundle: {
        viewerCanAccess: false,
        accessMode: 'paid',
        priceUsdCents: 900,
        salesCount: 12,
        summary: 'Three looks from one prompt.',
        previewText: 'A teaser',
        resources: null,
        lockedPreview: { updatedAt, sectionCount: 1, itemCounts: { prompt: 1, reference_image: 3 } },
        ...overrides,
      },
    },
    isError: false,
    error: null,
    refetch: vi.fn(),
  });

  beforeEach(() => {
    authState.user = { id: 'viewer-1' };
    authState.credits = 2000;
  });

  it("sells the recipe the way the web does: its record, what it includes and the creator's summary", () => {
    queryState.current = lockedPaid();
    const details = showcaseItem().details!;
    const tree = render(page({
      item: showcaseItem({ details: { ...details, unlock: { ...details.unlock!, accessMode: 'paid', priceLabel: '900 credits' } } }),
    }));

    const values = textValues(tree);
    expect(values).toContain(`12 sold · Updated ${formatUnlockDate(updatedAt)}`);
    // What a buyer gets, in plain words: no "sections" (audit B-F16).
    expect(values).toContain('Includes 1 prompt, 3 reference images');
    expect(values).toContain('Three looks from one prompt.');
    expect(values).not.toContain('A teaser');
  });

  // Recipe reading review B3 (2026-10-29): the server counts a creation's saved
  // inputs into the teaser of a recipe whose creator shares them, where it
  // said "1 prompt" and the unlock then gave a prompt and four references.
  it("counts the creation's references the recipe comes with, after its prompt", () => {
    queryState.current = lockedPaid({
      allowRemix: true,
      resourceKinds: ['prompt', 'files', 'remix'],
      lockedPreview: { updatedAt, itemCounts: { prompt: 1, reference_image: 3, reference_video: 1 } },
    });
    const tree = render(page());

    const values = textValues(tree);
    expect(values).toContain('Includes 1 prompt, 3 reference images, 1 reference video');
    expect(values).toEqual(expect.arrayContaining(['Prompt', 'Files', 'Remix included']));
  });

  // A free unlock stopped counting as a sale (decision 6, 2026-10-17): a free
  // recipe's "opened" reads its free unlocks, not the sales it made while paid.
  it('counts a free recipe as opened, and falls back to the preview text without a summary', () => {
    queryState.current = lockedPaid({ accessMode: 'free', priceUsdCents: 0, summary: '  ', salesCount: 1, freeUnlockCount: 4 });
    const tree = render(page());

    const values = textValues(tree);
    expect(values).toContain(`4 opened · Updated ${formatUnlockDate(updatedAt)}`);
    expect(values).toContain('A teaser');
  });
});

describe('the unlocked card', () => {
  const resources = (text: string) => ({
    promptText: null,
    notesMarkdown: null,
    workflowShareUrl: null,
    workflowSnapshot: null,
    attachments: [],
    allowRemix: false,
    items: [
      { id: `prompt-${text}`, type: 'prompt', title: 'Prompt', role: 'primary', sectionId: null, description: null, textContent: text, externalUrl: null, storagePath: null, contentType: null, sizeBytes: null, workflowSnapshot: null, sortOrder: 0, isPrimary: true, remixUse: 'none' },
    ],
  });
  const unlocked = (overrides: Record<string, unknown> = {}) => ({
    data: { bundle: { viewerCanAccess: true, viewerIsOwner: false, lockedPreview: null, resources: resources('Latest prompt'), ...overrides } },
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  const lastContent = () => bundleContentProps.mock.calls.at(-1)?.[0] as {
    mediaItems: unknown[];
    resolveFileUrl: (storagePath: string) => Promise<string>;
    resources: { items: Array<{ textContent: string }> };
  };

  beforeEach(() => {
    bundleContentProps.mockClear();
    authState.user = { id: 'viewer-1' };
    authState.api.resolvePostResourceFileUrl.mockReset();
  });

  // The reel mounts a slide's Details page beside its playing clip.
  it("lets the references read their clips' stills only while the page is the one on screen", () => {
    queryState.current = unlocked();
    const tree = render(page({ active: false }));
    expect((bundleContentProps.mock.calls.at(-1)?.[0] as { readStills?: boolean }).readStills).toBe(false);

    renderer.act(() => tree.update(page({ active: true })));
    expect((bundleContentProps.mock.calls.at(-1)?.[0] as { readStills?: boolean }).readStills).toBe(true);
  });

  it("calls the creator's own recipe owner access, not an unlock", () => {
    queryState.current = unlocked({ viewerIsOwner: true });
    const tree = render(page());

    expect(textValues(tree)).toContain('Owner access');
    expect(textValues(tree)).not.toContain('Unlocked');
  });

  it('offers the version the buyer unlocked once the creator has edited it', () => {
    const purchasedMedia = [{ id: 'proof-1', mediaKey: 'proof-key', url: 'https://cdn.test/proof.jpg', mediaKind: 'image', sortOrder: 0 }];
    queryState.current = unlocked({
      purchasedRevision: {
        revisionNumber: 2,
        purchasedAt: '2026-09-01T00:00:00.000Z',
        title: 'Kit',
        summary: '',
        previewText: '',
        accessMode: 'paid',
        priceUsdCents: 500,
        resources: resources('Purchased prompt'),
        mediaItems: purchasedMedia,
      },
    });
    const tree = render(page());

    expect(textValues(tree)).toContain('The creator has updated this recipe since you bought it. You can read either version.');
    expect(lastContent().resources.items[0]?.textContent).toBe('Latest prompt');

    renderer.act(() => { pressable(tree, 'Show purchased recipe version').props.onPress(); });
    expect(lastContent().resources.items[0]?.textContent).toBe('Purchased prompt');
    expect(lastContent().mediaItems).toBe(purchasedMedia);
    expect(pressable(tree, 'Show purchased recipe version').props.accessibilityState).toEqual({ selected: true });

    renderer.act(() => { pressable(tree, 'Show latest recipe version').props.onPress(); });
    expect(lastContent().resources.items[0]?.textContent).toBe('Latest prompt');
  });

  it('shows no version switch while the bundle is the one the buyer unlocked', () => {
    queryState.current = unlocked();
    const tree = render(page());

    expect(pressable(tree, 'Show purchased recipe version')).toBeUndefined();
  });

  it("signs the bundle's files to open in place, through the batched signing", async () => {
    authState.api.resolvePostResourceFileUrl.mockResolvedValue('https://storage.test/signed');
    queryState.current = unlocked();
    render(page());

    await expect(lastContent().resolveFileUrl('refs/look.jpg')).resolves.toBe('https://storage.test/signed');
    expect(authState.api.resolvePostResourceFileUrl).toHaveBeenCalledWith('post-1', 'refs/look.jpg', { disposition: 'inline' });
  });
});

describe('a recipe opened from search', () => {
  const lockedFree = () => ({
    data: { bundle: { viewerCanAccess: false, accessMode: 'free', priceUsdCents: 0, resources: null, lockedPreview: null } },
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  // A prompt and a story, so both sections draw; no kinds, so the card prints
  // no "Prompt" of its own.
  const recipePost = () => {
    const details = showcaseItem().details!;
    return showcaseItem({
      details: { ...details, prompt: 'A hero in red', body: 'Shot at dusk.', unlock: { ...details.unlock!, resourceKinds: [] } },
    });
  };

  /** Every node of the page in the order it is drawn, which is the order it is read. */
  function drawOrder(tree: renderer.ReactTestRenderer) {
    const nodes: renderer.ReactTestInstance[] = [];
    const visit = (node: renderer.ReactTestInstance) => {
      nodes.push(node);
      for (const child of node.children) if (typeof child !== 'string') visit(child);
    };
    visit(tree.root);
    return nodes;
  }

  function heading(tree: renderer.ReactTestRenderer, title: string) {
    return tree.root.findAll((node) => String(node.type) === 'text' && node.props.children === title)[0];
  }

  function placeOf(tree: renderer.ReactTestRenderer, node: renderer.ReactTestInstance | undefined) {
    expect(node).toBeDefined();
    return drawOrder(tree).indexOf(node!);
  }

  beforeEach(() => {
    authState.user = { id: 'viewer-1' };
    queryState.current = lockedFree();
  });

  it("leads with the creator's resources, under the post's name and before its actions and sections", () => {
    const tree = render(page({ item: recipePost(), initialSection: 'resources', onCreatorOpen: vi.fn() }));

    const unlock = placeOf(tree, pressable(tree, 'Get free recipe'));
    expect(placeOf(tree, heading(tree, 'Minnal Murali'))).toBeLessThan(unlock);
    expect(placeOf(tree, pressable(tree, 'Open @batman profile'))).toBeLessThan(unlock);
    expect(unlock).toBeLessThan(placeOf(tree, pressable(tree, 'Remix')));
    expect(unlock).toBeLessThan(placeOf(tree, pressable(tree, 'Save')));
    expect(unlock).toBeLessThan(placeOf(tree, heading(tree, 'Prompt')));
    expect(unlock).toBeLessThan(placeOf(tree, heading(tree, 'Story')));
    // Moved, not drawn twice.
    expect(textValues(tree).filter((value) => value === 'Recipe')).toHaveLength(1);
  });

  it('keeps the card where the page closes for every other way in', () => {
    for (const initialSection of [undefined, 'story', 'prompt'] as const) {
      const tree = render(page({ item: recipePost(), initialSection, onCreatorOpen: vi.fn() }));

      const unlock = placeOf(tree, pressable(tree, 'Get free recipe'));
      expect(placeOf(tree, pressable(tree, 'Save'))).toBeLessThan(unlock);
      expect(placeOf(tree, heading(tree, 'Prompt'))).toBeLessThan(unlock);
      expect(placeOf(tree, heading(tree, 'Story'))).toBeLessThan(unlock);
      expect(textValues(tree).filter((value) => value === 'Recipe')).toHaveLength(1);
      renderer.act(() => tree.unmount());
    }
  });

  it('leads with the unlocked card too, once the reader owns the recipe', () => {
    queryState.current = {
      data: {
        bundle: {
          viewerCanAccess: true,
          viewerIsOwner: false,
          lockedPreview: null,
          resources: { promptText: null, notesMarkdown: 'Grade notes', workflowShareUrl: null, workflowSnapshot: null, attachments: [], allowRemix: false, items: [] },
        },
      },
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
    const tree = render(page({ item: recipePost(), initialSection: 'resources' }));

    const card = placeOf(tree, heading(tree, 'Recipe'));
    expect(card).toBeLessThan(placeOf(tree, pressable(tree, 'Save')));
    expect(card).toBeLessThan(placeOf(tree, heading(tree, 'Prompt')));
    expect(textValues(tree)).toContain('Unlocked');
  });
});

describe('the recipe after the audit (2026-10-27)', () => {
  const lockedPaid = (overrides: Record<string, unknown> = {}) => ({
    data: { bundle: { viewerCanAccess: false, accessMode: 'paid', priceUsdCents: 900, resources: null, lockedPreview: null, ...overrides } },
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  // A paid recipe that sells the post's Remix: the page has no primary of its own.
  const paidRemixItem = () => {
    const details = showcaseItem().details!;
    return showcaseItem({
      availableActions: ['save', 'comment', 'share', 'unlock-remix', 'view-details'],
      details: { ...details, unlock: { ...details.unlock!, accessMode: 'paid', priceLabel: '900 credits' } },
    });
  };

  beforeEach(() => {
    authState.user = { id: 'viewer-1' };
    authState.credits = 2000;
    mutationState.mutate.mockClear();
    mutationOptions.current = null;
    showActionSheet.mockClear();
    bundleContentProps.mockClear();
    authState.api.getMarketplaceResourceDetail.mockReset();
  });

  // B-F3 / S1: Remix comes with a creation post's recipe, and the locked card said nothing of it.
  it('names the Remix a locked recipe comes with, once, in place of a bare Remix kind', () => {
    queryState.current = lockedPaid({ allowRemix: true });
    const tree = render(page({ item: paidRemixItem() }));

    const values = textValues(tree);
    expect(values).toContain('Remix included');
    expect(values).not.toContain('Remix');
    expect(values).toEqual(expect.arrayContaining(['Prompt', 'Notes']));
  });

  it('promises no Remix on a post that has none, whatever a legacy recipe stored', () => {
    // An upload has no creation to remix; a recipe on it can still carry an old `allow_remix`.
    const details = showcaseItem().details!;
    const upload = showcaseItem({
      generationId: null,
      availableActions: ['save', 'comment', 'share', 'view-details'],
      details: { ...details, unlock: { ...details.unlock!, accessMode: 'paid', priceLabel: '900 credits', allowRemix: true } },
    });
    queryState.current = lockedPaid({ allowRemix: true });
    expect(textValues(render(page({ item: upload })))).not.toContain('Remix included');

    queryState.current = {
      data: {
        bundle: {
          viewerCanAccess: true,
          viewerIsOwner: false,
          lockedPreview: null,
          resources: { promptText: 'A prompt', notesMarkdown: null, workflowShareUrl: null, workflowSnapshot: null, attachments: [], allowRemix: true, items: [] },
        },
      },
      isError: false,
      error: null,
      refetch: vi.fn(),
    };
    const unlocked = render(page({ item: upload }));
    expect(textValues(unlocked)).toContain('Unlocked');
    expect(textValues(unlocked)).not.toContain('Remix included');
  });

  it('reads the Remix from the listing while the recipe itself is still loading', () => {
    queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn() };
    const tree = render(page({ item: paidRemixItem() }));

    expect(textValues(tree)).toContain('Remix included');
  });

  it('says nothing of Remix for a recipe that does not include it', () => {
    const details = showcaseItem().details!;
    queryState.current = lockedPaid({ allowRemix: false });
    const tree = render(page({
      item: showcaseItem({
        availableActions: ['save', 'comment', 'share', 'view-details'],
        details: { ...details, unlock: { ...details.unlock!, accessMode: 'paid', priceLabel: '900 credits', allowRemix: false, resourceKinds: ['prompt'] } },
      }),
    }));

    expect(textValues(tree)).not.toContain('Remix included');
  });

  it('shows the price the server answered with, once it says the price moved, and asks again', () => {
    queryState.current = lockedPaid();
    const tree = render(page({ item: paidRemixItem() }));
    expect(pressable(tree, 'Unlock for 900 credits')).toBeDefined();

    const refusal = Object.assign(new Error('The price changed to 1200 credits.'), {
      status: 409,
      code: 'RESOURCE_PRICE_CHANGED',
      details: { success: false, code: 'RESOURCE_PRICE_CHANGED', error: 'The price changed to 1200 credits.', priceCredits: 1200 },
    });
    renderer.act(() => {
      mutationOptions.current?.onError?.(refusal, { postId: 'post-1', resourceId: 'asset-1', accessMode: 'paid', priceUsdCents: 900 });
    });

    expect(pressable(tree, 'Unlock for 1,200 credits')).toBeDefined();
    expect(textValues(tree)).toContain('1,200 credits');
    expect(showActionSheet).toHaveBeenCalledTimes(1);
    expect((showActionSheet.mock.calls[0]?.[0] as { message: string }).message)
      .toBe('The price changed to 1,200 credits. 1,200 credits will come off your balance.');
  });
});

// B-F7: the Details card needed the feed's listing, which carries published
// recipes only, so a buyer lost the recipe on its post once the creator
// unlisted or retired it. The post's own recipe read still answers buyers.
describe('a recipe the viewer has that no listing carries any more', () => {
  const kept = (overrides: Record<string, unknown> = {}) => ({
    data: {
      bundle: {
        id: 'asset-9',
        postId: 'post-1',
        title: 'Retired kit',
        accessMode: 'paid',
        priceUsdCents: 900,
        allowRemix: false,
        resourceKinds: ['prompt'],
        viewerCanAccess: true,
        viewerIsOwner: false,
        lockedPreview: null,
        resources: {
          promptText: null, notesMarkdown: null, workflowShareUrl: null, workflowSnapshot: null, attachments: [], allowRemix: false,
          items: [{ id: 'p', type: 'prompt', title: 'Prompt', role: 'primary', sectionId: null, description: null, textContent: 'A kept prompt', externalUrl: null, storagePath: null, contentType: null, sizeBytes: null, workflowSnapshot: null, sortOrder: 0, isPrimary: true, remixUse: 'none' }],
        },
        ...overrides,
      },
    },
    isError: false,
    error: null,
    refetch: vi.fn(),
  });
  const unlisted = (overrides: Partial<ImmersivePreviewItem> = {}) => showcaseItem({
    creatorId: 'creator-1',
    details: { ...showcaseItem().details!, unlock: null },
    ...overrides,
  });

  beforeEach(() => {
    authState.user = { id: 'viewer-1' };
    queryOptions.current = null;
    bundleContentProps.mockClear();
    authState.api.getMarketplaceResourceDetail.mockReset();
  });

  it("asks the post for its recipe, and draws the buyer's unlocked card", async () => {
    queryState.current = kept();
    const tree = render(page({ item: unlisted() }));

    expect(queryOptions.current?.enabled).toBe(true);
    expect(queryOptions.current?.queryKey).toEqual(['post-resource-bundle', 'post-1', null, 'viewer-1']);
    authState.api.getMarketplaceResourceDetail.mockResolvedValue({ success: true, bundle: {} });
    await queryOptions.current?.queryFn?.();
    expect(authState.api.getMarketplaceResourceDetail).toHaveBeenCalledWith(null, { postId: 'post-1' });

    const values = textValues(tree);
    expect(values).toEqual(expect.arrayContaining(['Recipe', 'Unlocked']));
    expect(bundleContentProps.mock.calls.at(-1)?.[0].resources.items[0].textContent).toBe('A kept prompt');
    expect(pressable(tree, 'Get free recipe')).toBeUndefined();
  });

  it('draws nothing when the post has no recipe this viewer may read', () => {
    queryState.current = kept({ viewerCanAccess: false });
    const tree = render(page({ item: unlisted() }));
    expect(textValues(tree)).not.toContain('Recipe');

    queryState.current = { data: undefined, isError: true, error: Object.assign(new Error('Resource bundle not found.'), { status: 404 }), refetch: vi.fn() };
    const missing = render(page({ item: unlisted() }));
    expect(textValues(missing)).not.toContain('Recipe');
    expect(textValues(missing)).not.toContain('Could not load this recipe.');
  });

  it('asks nothing for a guest, the post\'s own creator, or a page out of view', () => {
    queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn() };
    authState.user = null;
    render(page({ item: unlisted() }));
    expect(queryOptions.current?.enabled).toBe(false);

    authState.user = { id: 'creator-1' };
    render(page({ item: unlisted() }));
    expect(queryOptions.current?.enabled).toBe(false);

    authState.user = { id: 'viewer-1' };
    render(page({ item: unlisted(), active: false }));
    expect(queryOptions.current?.enabled).toBe(false);
  });

  it('keeps reading the listing when there is one', () => {
    queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn() };
    render(page());
    expect(queryOptions.current?.queryKey).toEqual(['post-resource-bundle', 'post-1', 'asset-1', 'viewer-1']);
    expect(queryOptions.current?.enabled).toBe(true);
  });
});


// W8, and the review of #1032 (finding 3): the page's `sideInsets` were held by nothing.
describe("the details page and the window's side insets", () => {
  type Styled = { props: { style?: Record<string, unknown>; contentContainerStyle?: Record<string, unknown> } };
  const rowsOf = (tree: renderer.ReactTestRenderer) => {
    const rows = tree.root.findAll((node) => {
      const style = (node as unknown as Styled).props.contentContainerStyle;
      return style?.paddingTop === 8 && style?.paddingBottom === 36;
    });
    expect(rows.length).toBeGreaterThan(0);
    return (rows[0] as unknown as Styled).props.contentContainerStyle;
  };
  const headerOf = (tree: renderer.ReactTestRenderer) => {
    const headers = tree.root.findAll((node) => {
      const style = (node as unknown as Styled).props.style;
      return String(node.type) === 'view' && style?.flexDirection === 'row' && style?.paddingTop === 4 && style?.paddingBottom === 6;
    });
    expect(headers).toHaveLength(1);
    return (headers[0] as unknown as Styled).props.style;
  };

  it('keeps its header and its rows clear of the insets it is given, and as before without them', () => {
    const upright = render(page({ onBack: vi.fn() }));
    expect(rowsOf(upright)).toMatchObject({ paddingLeft: 22, paddingRight: 22 });
    expect(headerOf(upright)).toMatchObject({ paddingLeft: 12, paddingRight: 12 });

    const duo = render(page({ onBack: vi.fn(), sideInsets: { left: 0, right: 84 } }));
    expect(rowsOf(duo)).toMatchObject({ paddingLeft: 22, paddingRight: 106 });
    expect(headerOf(duo)).toMatchObject({ paddingLeft: 12, paddingRight: 96 });

    const cutout = render(page({ onBack: vi.fn(), sideInsets: { left: 48, right: 0 } }));
    expect(rowsOf(cutout)).toMatchObject({ paddingLeft: 70, paddingRight: 22 });
    expect(headerOf(cutout)).toMatchObject({ paddingLeft: 60, paddingRight: 12 });
  });
});

describe('the Remix of a post made on another platform', () => {
  const PREVIEW = { itemPreviews: [{ type: 'remix_link', scope: { kind: 'all' } }], itemCounts: { remix_link: 1 } };
  const made = (listing: Record<string, unknown> = {}, overrides: Partial<ImmersivePreviewItem> = {}) => showcaseItem({
    generationId: null,
    madeElsewhere: true,
    platformRemix: { accessMode: 'free', priceLabel: 'Free', viewerHasIt: false, preview: PREVIEW.itemPreviews, remixLinkCount: 1, ...listing },
    availableActions: ['save', 'comment', 'share', 'platform-remix', 'view-details'],
    ...overrides,
  } as unknown as Partial<ImmersivePreviewItem>);
  const recipe = (url: string, overrides: Record<string, unknown> = {}) => ({
    data: {
      bundle: {
        id: 'bundle-1', status: 'published', title: 'Kit', accessMode: 'free', priceUsdCents: 0, viewerCanAccess: true,
        viewerIsOwner: false, resourceKinds: ['link'], lockedPreview: PREVIEW,
        resources: { sections: [], items: [{ id: 'l', type: 'remix_link', title: 'Remix link', externalUrl: url, scope: { kind: 'all' }, sortOrder: 0 }] },
        ...overrides,
      },
    },
    isError: false, error: null, refetch: vi.fn(),
  });
  const press = (tree: renderer.ReactTestRenderer, label: string) => renderer.act(() => { pressable(tree, label).props.onPress(); });
  const contentKeyProps = () => bundleContentProps.mock.calls.at(-1)![0] as { linkRow: { url: string } | null; resources: { items: unknown[] } };

  beforeEach(() => {
    remixPress.press.mockReset().mockResolvedValue(null);
    remixPress.ask.mockReset();
    remixPress.open.mockReset();
    sendAccessibilityEvent.mockClear();
    navState.focused = true;
    showActionSheet.mockClear();
    mutationState.mutate.mockClear();
    router.push.mockClear();
    authState.user = { id: 'viewer-1' };
    queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn() };
  });

  it('names a platform it knows, says it is outside, and one press opens it', () => {
    queryState.current = recipe('https://higgsfield.ai/share/x');
    const tree = render(page({ item: made({ viewerHasIt: true }) }));
    expect(textValues(tree)).toContain('Remix on Higgsfield');
    press(tree, 'Remix on Higgsfield, at higgsfield.ai, outside Magic Booklet');
    expect(remixPress.open).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://higgsfield.ai/share/x' }));
    expect(remixPress.ask).not.toHaveBeenCalled();
  });

  it('asks first for any other site, which the button cannot be sure to show whole', () => {
    queryState.current = recipe('https://remix.example.com/x');
    const tree = render(page({ item: made({ viewerHasIt: true }) }));
    expect(textValues(tree)).toContain('Remix link');
    // The words drawn come first: a voice command that says them finds the button.
    press(tree, 'Remix link of Minnal Murali, to remix it on another site');
    expect(remixPress.ask).toHaveBeenCalledWith(expect.objectContaining({ host: 'remix.example.com' }));
    expect(remixPress.open).not.toHaveBeenCalled();
  });

  it('takes a free recipe with the press, for the picture the reader came from', () => {
    const picture = { id: 'two', mediaKey: 'two' } as never;
    const item = made();
    const tree = render(page({ item, mediaInView: picture }));
    press(tree, 'Remix link · Free. Gets the free recipe of Minnal Murali, which holds a link to remix it on another site');
    expect(remixPress.press).toHaveBeenCalledWith({ item, media: picture });
    // Once the recipe is read, the press starts from the copy the button was drawn from.
    queryState.current = recipe('', { viewerCanAccess: false, resources: null });
    press(render(page({ item, mediaInView: picture })), 'Remix link · Free. Gets the free recipe of Minnal Murali, which holds a link to remix it on another site');
    expect(remixPress.press.mock.calls.at(-1)![0].bundle).toMatchObject({ id: 'bundle-1' });
    expect(remixPress.inView).toEqual({ id: 'post-1', media: picture });
  });

  it('asks before a paid recipe is bought, and never buys with the press', () => {
    const item = made({ accessMode: 'paid', priceLabel: '900 credits' });
    queryState.current = recipe('', { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, resources: null });
    const paid = { ...item, details: { ...item.details!, unlock: { ...item.details!.unlock!, accessMode: 'paid', priceLabel: '900 credits' } } } as ImmersivePreviewItem;
    const tree = render(page({ item: paid }));
    press(tree, 'Remix link · 900 credits. Goes to the recipe of Minnal Murali, which holds a link to remix it on another site');
    expect(showActionSheet).toHaveBeenCalledWith(expect.objectContaining({ title: 'Unlock this recipe?' }));
    expect(remixPress.press).not.toHaveBeenCalled();
    expect(mutationState.mutate).not.toHaveBeenCalled();
  });

  it('sends a signed-out reader to sign in, and back', async () => {
    authState.user = null;
    remixPress.press.mockResolvedValue({ kind: 'sign-in' });
    const tree = render(page({ item: made(), authReturnTo: '/viewer?initialId=post-1' }));
    await renderer.act(async () => {
      press(tree, 'Remix link · Free. Gets the free recipe of Minnal Murali, which holds a link to remix it on another site');
    });
    expect(router.push).toHaveBeenCalledWith({ pathname: '/auth', params: { returnTo: '/viewer?initialId=post-1' } });
  });

  // Review of #1209: a purchase asked about with no price is charged whatever it costs now.
  const PAID = 'Remix link · 900 credits. Goes to the recipe of Minnal Murali, which holds a link to remix it on another site';
  const paid = () => {
    const item = made({ accessMode: 'paid', priceLabel: '900 credits' }, { resource: { resourceId: 'bundle-1', priceUsdCents: 900 } } as never);
    const details = item.details!;
    return { ...item, details: { ...details, unlock: { ...details.unlock!, resourceId: 'bundle-1', accessMode: 'paid', priceLabel: '900 credits' } } } as ImmersivePreviewItem;
  };
  const remixButton = (tree: renderer.ReactTestRenderer, label: string) => pressable(tree, label).props;

  it('asks nothing about a paid recipe it has yet to read, and reads again one it could not', () => {
    const refetch = vi.fn();
    queryState.current = { data: undefined, isError: false, error: null, refetch, isFetching: true } as never;
    const reading = render(page({ item: paid() }));
    expect(remixButton(reading, PAID)).toMatchObject({ disabled: true, accessibilityState: { busy: true } });

    queryState.current = { data: undefined, isError: true, error: new Error('Network request failed'), refetch, isFetching: false } as never;
    const failed = render(page({ item: paid() }));
    press(failed, PAID);
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(showActionSheet).not.toHaveBeenCalled();
    expect(mutationState.mutate).not.toHaveBeenCalled();
  });

  it('goes to the card of a paid recipe as it asks', () => {
    vi.useFakeTimers();
    try {
      queryState.current = recipe('', { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, resources: null });
      const scrollTo = vi.fn();
      const measureLayout = (_content: unknown, done: (x: number, y: number) => void) => done(0, 900);
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(page({ item: paid() }), { createNodeMock: () => ({ scrollTo, measureLayout }) });
      });
      press(tree, PAID);
      renderer.act(() => { vi.advanceTimersByTime(60); });
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(showActionSheet).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('buys at the price it asked about', () => {
    queryState.current = recipe('', { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, resources: null });
    const tree = render(page({ item: paid() }));
    press(tree, PAID);
    const sheet = showActionSheet.mock.calls.at(-1)![0] as { actions: Array<{ onPress?: () => void }> };
    renderer.act(() => { sheet.actions[0].onPress?.(); });
    expect(mutationState.mutate).toHaveBeenCalledWith(expect.objectContaining({ accessMode: 'paid', priceUsdCents: 900 }));
  });

  it('sells the recipe as it reads now, where its creator has changed the price since the list', () => {
    queryState.current = recipe('', { viewerCanAccess: false, resources: null });
    expect(pressable(render(page({ item: paid() })), 'Get free recipe')).toBeDefined();
    queryState.current = recipe('', { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, resources: null });
    const priced = render(page({ item: made() }));
    expect(textValues(priced)).toContain('Remix link · 900 credits');
    expect(textValues(priced)).not.toContain('Get free recipe');
  });

  it('shows no button where the page has no recipe for it to lead to', () => {
    const item = made();
    const tree = render(page({ item: { ...item, details: { ...item.details!, unlock: null } } as ImmersivePreviewItem }));
    expect(textValues(tree).filter((text) => text.startsWith('Remix link'))).toEqual([]);
  });

  it('waits with the reel\'s button beside it, whichever was pressed', async () => {
    let answer!: () => void;
    const tree = render(page({ item: made() }));
    let out!: Promise<unknown>;
    await renderer.act(async () => { out = runRemixLinkPress('post-1', () => new Promise<void>((resolve) => { answer = resolve; })); });
    expect(remixButton(tree, 'Getting the recipe…')).toMatchObject({ disabled: true });
    await renderer.act(async () => { answer(); await out; });
    expect(pressable(tree, 'Remix link · Free. Gets the free recipe of Minnal Murali, which holds a link to remix it on another site').props.disabled).not.toBe(true);
  });

  it('scrolls to a link the reel led here for, once its row is drawn, and then takes a screen reader to it', () => {
    vi.useFakeTimers();
    try {
      const url = 'https://kling.ai-app.example.com/x';
      queryState.current = { data: undefined, isError: false, error: null, refetch: vi.fn(), isFetching: true } as never;
      const scrollTo = vi.fn();
      // A post of its own: the pages of the cases above are still mounted, and would answer for theirs.
      const item = made({ viewerHasIt: true }, { id: 'post-led-to' });
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(page({ item }), { createNodeMock: () => ({ scrollTo, measureLayout: vi.fn() }) });
      });
      renderer.act(() => { leadToRemixLink('post-led-to'); });
      renderer.act(() => { vi.advanceTimersByTime(1000); });
      // Nothing to lead to until the recipe is read.
      expect(scrollTo).not.toHaveBeenCalled();

      queryState.current = recipe(url);
      renderer.act(() => { tree.update(page({ item: { ...item } })); });
      const row = contentKeyProps().linkRow as unknown as { url: string; ref: { current: unknown }; addressRef: { current: unknown } };
      expect(row.url).toBe(url);
      const address = {};
      row.ref.current = { measureLayout: (_content: unknown, done: (x: number, y: number) => void) => done(0, 640) };
      row.addressRef.current = address;
      expect(scrollTo).not.toHaveBeenCalled();
      renderer.act(() => { vi.advanceTimersByTime(60); });
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ y: expect.any(Number) }));
      expect(scrollTo.mock.calls[0][0].y).toBeGreaterThan(560);
      expect(sendAccessibilityEvent).not.toHaveBeenCalled();
      renderer.act(() => { vi.advanceTimersByTime(400); });
      expect(sendAccessibilityEvent).toHaveBeenCalledWith(address, 'focus');

      // Answered: the page opened again starts at its top.
      scrollTo.mockClear();
      renderer.act(() => { tree.unmount(); });
      renderer.act(() => {
        tree = renderer.create(page({ item }), { createNodeMock: () => ({ scrollTo, measureLayout: vi.fn() }) });
        vi.advanceTimersByTime(1000);
      });
      expect(scrollTo).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // Second review of #1209.
  describe('asked for the link from outside the page', () => {
    const NAMED = 'https://higgsfield.ai/share/x';
    const asked = (id: string, props: Partial<React.ComponentProps<typeof PostDetailsPage>> = {}) => {
      const item = made({ viewerHasIt: true }, { id });
      const tree = render(page({ item, ...props }));
      renderer.act(() => { leadToRemixLink(id); });
      return { tree, again: (next: Partial<React.ComponentProps<typeof PostDetailsPage>>) => renderer.act(() => { tree.update(page({ item, ...next })); }) };
    };

    it('leads to the link itself where the site is one the button names too', () => {
      queryState.current = recipe(NAMED);
      const { tree } = asked('post-named');
      expect(contentKeyProps().linkRow).toMatchObject({ url: NAMED });
      renderer.act(() => { tree.unmount(); });
    });

    it('answers from the page in front alone, once it is open and has drawn its recipe', () => {
      queryState.current = recipe(NAMED);
      navState.focused = false;
      const { tree, again } = asked('post-covered');
      expect(contentKeyProps().linkRow).toBeNull();
      navState.focused = true;
      again({ active: false });
      expect(contentKeyProps().linkRow).toBeNull();
      again({});
      expect(contentKeyProps().linkRow).toMatchObject({ url: NAMED });
      renderer.act(() => { tree.unmount(); });
    });

    it('scrolls once the recipe is drawn, where the page was still being built when it was asked', () => {
      vi.useFakeTimers();
      try {
        queryState.current = recipe(NAMED);
        const scrollTo = vi.fn();
        const measureLayout = (_content: unknown, done: (x: number, y: number) => void) => done(0, 640);
        const item = made({ viewerHasIt: true }, { id: 'post-building' });
        let tree!: renderer.ReactTestRenderer;
        renderer.act(() => { tree = renderer.create(page({ item, parts: 2 }), { createNodeMock: () => ({ scrollTo, measureLayout }) }); });
        renderer.act(() => { leadToRemixLink('post-building'); });
        renderer.act(() => { vi.advanceTimersByTime(1000); });
        expect(scrollTo).not.toHaveBeenCalled();
        renderer.act(() => { tree.update(page({ item, parts: 3 })); });
        renderer.act(() => { vi.advanceTimersByTime(1000); });
        expect(scrollTo).toHaveBeenCalledTimes(1);
        renderer.act(() => { tree.unmount(); });
      } finally {
        vi.useRealTimers();
      }
    });

    it('is not led there by an asking from half a minute ago', () => {
      vi.useFakeTimers();
      try {
        queryState.current = recipe(NAMED);
        const { tree, again } = asked('post-later', { active: false });
        renderer.act(() => { vi.advanceTimersByTime(REMIX_LINK_LEAD_MS); });
        again({});
        expect(contentKeyProps().linkRow).toBeNull();
        renderer.act(() => { tree.unmount(); });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it('leads to a link it will not name, in the version that holds it', () => {
    const url = 'https://kling.ai-app.example.com/x';
    const taken = recipe(url).data.bundle.resources;
    queryState.current = recipe(url, {
      resources: { sections: [], items: [{ id: 'p', type: 'prompt', title: 'Prompt', textContent: 'A rider', scope: { kind: 'all' }, sortOrder: 0 }] },
      purchasedRevision: { revisionNumber: 1, resources: taken, mediaItems: [] },
    });
    const tree = render(page({ item: made({ viewerHasIt: true }) }));
    expect(contentKeyProps().linkRow).toBeNull();
    press(tree, 'Go to remix link');
    expect(contentKeyProps().linkRow).toMatchObject({ url });
    expect(pressable(tree, 'Show purchased recipe version').props.accessibilityState).toEqual({ selected: true });
    expect(remixPress.open).not.toHaveBeenCalled();
  });

  it('leaves every other post its own Remix', () => {
    const tree = render(page({ item: showcaseItem() }));
    expect(textValues(tree).filter((text) => text.startsWith('Remix link'))).toEqual([]);
  });
});
