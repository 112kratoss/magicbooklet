(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

const routerPush = vi.hoisted(() => vi.fn());
const session = vi.hoisted(() => ({
  user: null as { id: string } | null,
  isGuest: false,
  identityUserId: null as string | null,
  credits: null as number | null,
  api: { listGenerations: vi.fn() },
}));
const catalog = vi.hoisted(() => ({
  status: 'ready' as 'loading' | 'ready' | 'unavailable',
  summaries: [] as unknown[],
  retry: vi.fn(),
}));
// What the rail hands Profile's revalidation gate (`useProfileMediaRevalidation`).
type Revalidation = { enabled: boolean; scope: string; hasData: boolean; isFetching: boolean; isStale: boolean; refresh: () => Promise<unknown> };
const shell = vi.hoisted(() => ({ welcomeCredits: 25 as number | null, activeCount: 0, revalidation: null as Revalidation | null }));

vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
    ...props,
    style: typeof style === 'function' ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false }) : style,
  }, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scrollview', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('expo-router', () => ({ router: { push: routerPush } }));
vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement('icon', { ...props, name });
  return {
    AudioLines: icon('AudioLines'),
    ChevronRight: icon('ChevronRight'),
    ImageIcon: icon('ImageIcon'),
    Play: icon('Play'),
    Rocket: icon('Rocket'),
    Type: icon('Type'),
  };
});
vi.mock('@/components/media-preview', () => ({
  StableMediaImage: (props: MockProps) => React.createElement('stable-image', props),
}));
vi.mock('@/components/skeleton', () => ({
  SkeletonBone: (props: MockProps) => React.createElement('skeleton-bone', props),
}));
vi.mock('@/components/ui', () => ({
  AppText: ({ children, heading, ...props }: MockProps) => React.createElement('text', { ...props, accessibilityRole: heading ? 'header' : props.accessibilityRole }, children),
  Card: ({ children, ...props }: MockProps) => React.createElement('card', props, children),
  PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
}));
vi.mock('@/lib/theme-context', async () => {
  const { themes } = await import('../lib/theme');
  return { useAppTheme: () => themes.dark };
});
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => true }));
vi.mock('@/lib/auth', () => ({ useAuth: () => session }));
vi.mock('@/lib/welcome-offer', () => ({ useWelcomeOfferCredits: () => shell.welcomeCredits }));
vi.mock('@/lib/use-active-generations', () => ({ useActiveGenerationCount: () => shell.activeCount }));
vi.mock('@/lib/use-profile-media-revalidation', () => ({
  useProfileMediaRevalidation: (args: Revalidation) => {
    shell.revalidation = args;
  },
}));
vi.mock('@/lib/home-rail-models', () => ({ useHomeRailModels: () => catalog }));

import { HOME_CONTEXT_RAIL_LABEL, HomeContextRail } from '../components/home-context-rail';
import { MIN_HIT_TARGET_PT } from '../lib/hit-target';
import { themes } from '../lib/theme';
import { immersiveViewerHref, profileMediaFeedHref } from '../lib/immersive-preview-view-model';
import { JOIN_ROUTE } from '../lib/join-navigation';
import type { ModelCatalogSummary } from '../lib/model-catalog/protocol';
import { HOME_CONTEXT_RAIL_WIDTH } from '../lib/readable-column';
import type { GenerationListItem } from '../lib/types';

// Five and a half minutes before the library's page is read: "5 min ago" on its rows.
const STARTED_AT = new Date(Date.now() - 5.5 * 60_000).toISOString();

function run(id: string, overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return { id, output_url: null, status: 'processing', created_at: STARTED_AT, model: 'kling-3.0-video', category: 'video', ...overrides };
}

function made(id: string, overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return run(id, {
    status: 'succeeded',
    category: 'image',
    model: 'nano-banana-pro',
    title: `Title ${id}`,
    output_url: `https://example.test/${id}.png`,
    preview_url: `https://example.test/${id}-poster.webp`,
    completed_at: '2026-12-03T10:02:00Z',
    ...overrides,
  });
}

function summary(id: string, kind: ModelCatalogSummary['kind'], sortOrder: number, badge: string | null = null): ModelCatalogSummary {
  return { id, kind, displayName: `Model ${id}`, description: `${id} description`, badge, recommended: false, sortOrder };
}

const MODELS = [summary('img', 'image', 0), summary('vid-new', 'video', 3, 'New'), summary('mot', 'motion', 1)];

let client: QueryClient;
const drawn = vi.fn();
const listsRuns = vi.fn();

const railElement = () => (
  <QueryClientProvider client={client}>
    <HomeContextRail topInset={24} bottomPadding={120} onDrawnChange={drawn} onListsRunsChange={listsRuns} />
  </QueryClientProvider>
);

async function renderRail() {
  let tree!: renderer.ReactTestRenderer;
  await renderer.act(async () => {
    tree = renderer.create(railElement());
  });
  // The library's first page answers.
  await renderer.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return tree;
}

// Home renders the rail again (the mocked hooks are read anew), and what that
// starts answers.
async function rerenderRail(tree: renderer.ReactTestRenderer) {
  await renderer.act(async () => {
    tree.update(railElement());
  });
  await renderer.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const byType = (tree: renderer.ReactTestRenderer, type: string) => tree.root.findAll((node) => String(node.type) === type);
const headings = (tree: renderer.ReactTestRenderer) => byType(tree, 'text')
  .filter((node) => node.props.accessibilityRole === 'header')
  .map((node) => node.props.children);
const spokenHeadings = (tree: renderer.ReactTestRenderer) => byType(tree, 'text')
  .filter((node) => node.props.accessibilityRole === 'header')
  .map((node) => node.props.accessibilityLabel);
const pressables = (tree: renderer.ReactTestRenderer) => byType(tree, 'pressable');
const pressable = (tree: renderer.ReactTestRenderer, label: string) => {
  const found = pressables(tree).find((node) => node.props.accessibilityLabel === label);
  if (!found) throw new Error(`No control labelled “${label}”: ${pressables(tree).map((node) => node.props.accessibilityLabel).join(' | ')}`);
  return found;
};

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  routerPush.mockReset();
  drawn.mockReset();
  listsRuns.mockReset();
  catalog.retry.mockReset();
  catalog.status = 'ready';
  catalog.summaries = MODELS;
  shell.welcomeCredits = 25;
  shell.activeCount = 0;
  shell.revalidation = null;
  session.user = null;
  session.isGuest = false;
  session.identityUserId = null;
  session.credits = null;
  session.api.listGenerations.mockReset();
});

describe("Home's context rail, signed in", () => {
  beforeEach(() => {
    session.user = { id: 'user-1' };
    session.identityUserId = 'user-1';
    session.credits = 120;
    session.api.listGenerations.mockResolvedValue({
      generations: [run('running-1'), made('made-1'), run('queued-1', { status: 'pending' }), made('made-2', { category: 'video', preview_url: null, output_url: 'https://example.test/clip.mp4' })],
      nextCursor: null,
    });
  });

  it('lists the running runs, the newest creations and the models, in that order, named where the rail is entered', async () => {
    const tree = await renderRail();

    const region = tree.root.find((node) => node.props.testID === 'home-context-rail');
    // The status bar's tap is the feed's.
    expect(region.props.scrollsToTop).toBe(false);
    // The page's own colour behind the cards: on Android the gesture handler's
    // walk passes a view with no handler and no background to what lies under
    // it, so a drag from the rail's blank space pulled the feed's refresh
    // (#1025's review, finding 2; reproduced on the emulator).
    expect(region.props.style).toMatchObject({ flex: 1, backgroundColor: themes.dark.colors.background });
    expect(headings(tree)).toEqual(['Your creations', 'What’s new']);
    // Neither reader speaks a scroll view's label (React Native gives `region`
    // no trait on iOS, and the view is no element), so the rail's name is said
    // with its first heading, the first thing a reader meets in it (#1025's
    // review, finding 7). The scroll view keeps none, or TalkBack would stop on
    // it as well.
    expect(region.props.accessibilityLabel).toBeUndefined();
    expect(region.props.role).toBeUndefined();
    expect(spokenHeadings(tree)).toEqual([`${HOME_CONTEXT_RAIL_LABEL}, Your creations`, undefined]);
    expect(pressables(tree).map((node) => node.props.accessibilityLabel)).toEqual([
      'See all',
      'Video, rendering, started 5 min ago',
      'Video, queued 5 min ago',
      'Image, Title made-1',
      'Video, Title made-2',
      'Model vid-new, Video, New',
    ]);
    // A creation draws its poster, never its source; one without a poster draws a plate.
    expect(byType(tree, 'stable-image').map((node) => node.props.url)).toEqual(['https://example.test/made-1-poster.webp']);
    expect(drawn).toHaveBeenLastCalledWith(true);
    // Its running rows say what the shelf's renders line said, so Home drops the line.
    expect(listsRuns).toHaveBeenLastCalledWith(true);
  });

  it("reads Profile's library under Profile's key, so neither asks twice", async () => {
    await renderRail();

    expect(session.api.listGenerations).toHaveBeenCalledTimes(1);
    expect(session.api.listGenerations).toHaveBeenCalledWith(true, { cursor: undefined, limit: 24 });
    expect(client.getQueryData(['profile-generations', 'user-1'])).toBeDefined();
  });

  it("reads the library's head again when a run ends, so the finished creation takes the running row's place", async () => {
    shell.activeCount = 2;
    const tree = await renderRail();
    expect(session.api.listGenerations).toHaveBeenCalledTimes(1);

    // Both runs finish: the count Home and the tab bar read drops.
    session.api.listGenerations.mockResolvedValue({ generations: [made('running-1', { title: 'Finished' }), made('made-1')], nextCursor: null });
    shell.activeCount = 0;
    await rerenderRail(tree);

    // Profile's head read (`refreshProfileLibraryHead`), merged under Profile's key.
    expect(session.api.listGenerations).toHaveBeenCalledTimes(2);
    expect(session.api.listGenerations).toHaveBeenLastCalledWith(true, { limit: 24 });
    const labels = pressables(tree).map((node) => node.props.accessibilityLabel);
    expect(labels).toContain('Image, Finished');
    expect(labels).not.toContain('Video, rendering, started 5 min ago');
    expect(labels).not.toContain('Video, queued 5 min ago');
    expect(listsRuns).toHaveBeenLastCalledWith(false);

    // A render of Home that leaves the count where it was reads nothing.
    await rerenderRail(tree);
    expect(session.api.listGenerations).toHaveBeenCalledTimes(2);
  });

  it("hands Profile's revalidation gate the library's state and a head read under Profile's key", async () => {
    await renderRail();

    expect(shell.revalidation).toMatchObject({ enabled: true, scope: 'Creations', hasData: true, isFetching: false });
    session.api.listGenerations.mockResolvedValue({ generations: [made('made-new'), made('made-1')], nextCursor: null });
    await renderer.act(async () => {
      await shell.revalidation?.refresh();
    });

    expect(session.api.listGenerations).toHaveBeenCalledTimes(2);
    expect(session.api.listGenerations).toHaveBeenLastCalledWith(true, { limit: 24 });
    const cached = client.getQueryData<{ pages: { generations: { id: string }[] }[] }>(['profile-generations', 'user-1']);
    expect(cached?.pages[0].generations.map((item) => item.id)).toEqual(['made-new', 'made-1']);
  });

  it('opens what each row opens elsewhere', async () => {
    const tree = await renderRail();

    renderer.act(() => {
      pressable(tree, 'Video, rendering, started 5 min ago').props.onPress();
      pressable(tree, 'Image, Title made-1').props.onPress();
      pressable(tree, 'Model vid-new, Video, New').props.onPress();
      pressable(tree, 'See all').props.onPress();
    });

    expect(routerPush.mock.calls.map(([href]) => href)).toEqual([
      immersiveViewerHref({ source: 'profile-creations', initialId: 'running-1' }),
      profileMediaFeedHref({ source: 'profile-creations', initialId: 'made-1' }),
      '/create/video?model=vid-new',
      { pathname: '/profile', params: { tab: 'Creations' } },
    ]);
  });

  it('gives every control a 44pt hit region and fits its tiles to the rail', async () => {
    const tree = await renderRail();

    // The region that answers a tap is the control's own laid-out box. Slop is not
    // counted: on Android it reaches no further than the parent's bounds, and a
    // touch outside the parent is dropped before its children are asked (#1025's
    // review, finding 3). A control that stretches takes its row's height.
    type Box = { minHeight?: number; height?: number; alignSelf?: string; marginVertical?: number; flexDirection?: string };
    const hostParent = (node: renderer.ReactTestInstance) => {
      let parent = node.parent;
      while (parent && typeof parent.type !== 'string') parent = parent.parent;
      return parent;
    };
    for (const node of pressables(tree)) {
      const style = node.props.style as Box;
      const row = hostParent(node)?.props.style as Box | undefined;
      const height = style.minHeight ?? style.height ?? (style.alignSelf === 'stretch' ? row?.minHeight : undefined) ?? 0;
      expect(height, node.props.accessibilityLabel as string).toBeGreaterThanOrEqual(MIN_HIT_TARGET_PT);
    }
    // Every block's title sits at its card's top, as the sign-up card's does: the
    // row is 44pt tall for See all and gives the room back in its margins, so it
    // takes the title's line in the card.
    const headingRows = byType(tree, 'view').filter((node) => node.findAll((child) => child.props.heading === true && child.props.variant === 'cardTitle').length === 1
      && (node.props.style as Box | undefined)?.flexDirection === 'row');
    expect(headingRows.length).toBeGreaterThan(0);
    for (const row of headingRows) {
      const style = row.props.style as Box;
      expect(style.minHeight).toBe(MIN_HIT_TARGET_PT);
      expect((style.minHeight ?? 0) + 2 * (style.marginVertical ?? 0)).toBe(24);
    }
    // See all is laid out to the row's height, not lifted to it by slop.
    const seeAll = pressable(tree, 'See all');
    expect((seeAll.props.style as Box).alignSelf).toBe('stretch');
    expect(seeAll.props.hitSlop).toBeUndefined();
    const tiles = pressables(tree).filter((node) => (node.props.style as { width?: number }).width);
    const rowWidth = tiles.slice(0, 3).reduce((sum, node) => sum + (node.props.style as { width: number }).width, 0) + 2 * 8;
    expect(rowWidth).toBeLessThanOrEqual(HOME_CONTEXT_RAIL_WIDTH - 2 - 32);
  });

  it('waits on bones, offers a retry when the library fails, and reads again on it', async () => {
    let fail = true;
    session.api.listGenerations.mockImplementation(async () => {
      if (fail) throw new Error('offline');
      return { generations: [made('made-1')], nextCursor: null };
    });
    catalog.status = 'loading';
    catalog.summaries = [];

    const tree = await renderRail();
    expect(byType(tree, 'secondary-button').map((node) => node.props.label)).toEqual(['Try again']);
    // A library that could not load lists no runs, so the shelf keeps its renders line.
    expect(listsRuns).toHaveBeenLastCalledWith(false);
    expect(listsRuns).not.toHaveBeenCalledWith(true);
    expect(byType(tree, 'view').filter((node) => node.props.accessibilityLabel === 'Loading models')).toHaveLength(1);

    fail = false;
    await renderer.act(async () => {
      (byType(tree, 'secondary-button')[0].props.onPress as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(pressables(tree).map((node) => node.props.accessibilityLabel)).toContain('Image, Title made-1');
  });

  it('offers the catalog a retry when it never came', async () => {
    catalog.status = 'unavailable';
    catalog.summaries = [];
    const tree = await renderRail();

    const retry = byType(tree, 'secondary-button').find((node) => node.props.label === 'Try again');
    renderer.act(() => {
      (retry?.props.onPress as () => void)();
    });
    expect(catalog.retry).toHaveBeenCalledTimes(1);
  });

  it('draws nothing and says so when no block has anything to say', async () => {
    session.api.listGenerations.mockResolvedValue({ generations: [run('failed', { status: 'failed' })], nextCursor: null });
    catalog.summaries = [];

    const tree = await renderRail();

    expect(tree.toJSON()).toBeNull();
    expect(drawn).toHaveBeenLastCalledWith(false);
  });
});

describe("Home's context rail, signed out", () => {
  it('asks the visitor to sign up with the welcome promise, then lists the models, and reads no library', async () => {
    const tree = await renderRail();

    expect(headings(tree)).toEqual(['Join free and get 25 credits', 'What’s new']);
    expect(spokenHeadings(tree)).toEqual([`${HOME_CONTEXT_RAIL_LABEL}, Join free and get 25 credits`, undefined]);
    const signIn = byType(tree, 'primary-button')[0];
    expect(signIn.props.label).toBe('Sign in');
    expect(signIn.props.accessibilityLabel).toBe('Sign in for 25 free credits');
    renderer.act(() => {
      (signIn.props.onPress as () => void)();
    });
    expect(routerPush).toHaveBeenCalledWith(expect.objectContaining({ pathname: JOIN_ROUTE }));
    expect(session.api.listGenerations).not.toHaveBeenCalled();
    // No library, so Profile's gate is told there is nothing to keep fresh.
    expect(shell.revalidation).toMatchObject({ enabled: false, hasData: false });
  });

  it('promises the amount the server gives (owner, 2026-12-27)', async () => {
    shell.welcomeCredits = 60;
    const tree = await renderRail();

    expect(headings(tree)[0]).toBe('Join free and get 60 credits');
    expect(byType(tree, 'primary-button')[0].props.accessibilityLabel).toBe('Sign in for 60 free credits');
  });

  it('makes no promise once an account has signed in on this phone, or while the program gives none', async () => {
    shell.welcomeCredits = null;
    const tree = await renderRail();

    expect(headings(tree)[0]).toBe('Sign in to create');
    expect(byType(tree, 'primary-button')[0].props.accessibilityLabel).toBe('Sign in');
  });

  it("shows a guest its own creations under the ask, as Profile lists them", async () => {
    session.isGuest = true;
    session.identityUserId = 'guest-1';
    session.api.listGenerations.mockResolvedValue({ generations: [made('guest-made')], nextCursor: null });

    const tree = await renderRail();

    expect(headings(tree)).toEqual(['Join free and get 25 credits', 'Your creations', 'What’s new']);
    expect(client.getQueryData(['profile-generations', 'guest-1'])).toBeDefined();
  });

  it('leaves the ask to the balance of a guest who holds credits', async () => {
    session.isGuest = true;
    session.identityUserId = 'guest-1';
    session.credits = 40;
    session.api.listGenerations.mockResolvedValue({ generations: [], nextCursor: null });

    const tree = await renderRail();

    expect(headings(tree)).toEqual(['What’s new']);
    expect(spokenHeadings(tree)).toEqual([`${HOME_CONTEXT_RAIL_LABEL}, What’s new`]);
  });
});
