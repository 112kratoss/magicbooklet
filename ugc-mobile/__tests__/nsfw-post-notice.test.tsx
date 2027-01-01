// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  appState: { currentState: 'active' },
  appStateListeners: [] as Array<(state: string) => void>,
  revealNsfwPost: vi.fn(),
  user: { id: 'viewer-1' },
}));

vi.mock('react-native', () => ({
  AppState: {
    get currentState() { return mocks.appState.currentState; },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      mocks.appStateListeners.push(listener);
      return { remove: () => undefined };
    },
  },
  Linking: { openURL: vi.fn() },
  Platform: { OS: 'ios' },
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  Pill: (props: MockProps) => React.createElement('pill', props),
  PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
}));
vi.mock('@/components/showcase-media-preview', () => ({
  ShowcaseMediaPreview: (props: MockProps) => React.createElement('media-preview', props),
}));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ api: { revealNsfwPost: mocks.revealNsfwPost }, user: mocks.user }),
}));
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://magicbooklet.test' } }));

import { NsfwPostNotice } from '@/components/nsfw-post-notice';
import { useNsfwReveal } from '@/lib/use-nsfw-reveal';

type PageProps = { postId?: string; onOpenRecipe?: () => void; onOpenShots?: () => void };

/**
 * The page and the notice in its thread. The list that holds the notice is built again as the
 * comments appear and go, as React Native does it when the list gains or loses its pull to refresh.
 */
function Page({ postId = 'post-1', ...actions }: PageProps) {
  const reveal = useNsfwReveal(postId);
  const commentsHidden = reveal.item === null;
  return <NsfwPostNotice key={String(commentsHidden)} postId={postId} width={360} reveal={reveal} {...actions} />;
}

function renderPage(props: PageProps = {}) {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => { tree = renderer.create(<Page {...props} />); });
  return tree;
}

const texts = (tree: renderer.ReactTestRenderer) => (
  tree.root.findAll((node) => String(node.type) === 'text').map((node) => node.props.children as unknown)
);

const labels = (tree: renderer.ReactTestRenderer) => (
  tree.root.findAll((node) => /-button$/.test(String(node.type))).map((node) => node.props.label as string)
);

function press(tree: renderer.ReactTestRenderer, label: string) {
  const found = tree.root.findAll((node) => /-button$/.test(String(node.type)) && node.props.label === label)[0];
  if (!found) throw new Error(`No button "${label}"`);
  return renderer.act(async () => { await (found.props.onPress as () => unknown)(); });
}

const original = (extra: Record<string, unknown> = {}) => ({
  id: 'post-1', title: 'The original', body: 'What the creator wrote.', mediaItems: [], nsfwRevealed: true, ...extra,
});

function expectCovered(tree: renderer.ReactTestRenderer) {
  expect(texts(tree)).toContain('Mature content');
  expect(texts(tree)).not.toContain('The original');
  expect(labels(tree)).toContain('Reveal post');
}

beforeEach(() => {
  mocks.appState.currentState = 'active';
  mocks.appStateListeners.length = 0;
  mocks.user = { id: 'viewer-1' };
  mocks.revealNsfwPost.mockReset();
  mocks.revealNsfwPost.mockResolvedValue({ success: true, item: original() });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a covered post', () => {
  it('shows its original though the list around it is built again, until Hide', async () => {
    const tree = renderPage();
    expectCovered(tree);

    await press(tree, 'Reveal post');
    expect(texts(tree)).toEqual(expect.arrayContaining(['The original', 'What the creator wrote.']));

    await press(tree, 'Hide this post');
    expectCovered(tree);
  });

  it('is covered again after ten minutes', async () => {
    vi.useFakeTimers();
    const tree = renderPage();
    await press(tree, 'Reveal post');

    renderer.act(() => { vi.advanceTimersByTime(10 * 60 * 1000 - 1); });
    expect(texts(tree)).toContain('The original');
    renderer.act(() => { vi.advanceTimersByTime(1); });
    expectCovered(tree);
  });

  it('is covered when the app leaves the foreground, and stays so when the answer comes after', async () => {
    const tree = renderPage();
    await press(tree, 'Reveal post');
    renderer.act(() => { for (const listener of mocks.appStateListeners) listener('inactive'); });
    expectCovered(tree);

    mocks.appState.currentState = 'background';
    await press(tree, 'Reveal post');
    expectCovered(tree);
  });

  it('is shown to the account that asked for it, and for the post it asked for', async () => {
    const tree = renderPage();
    await press(tree, 'Reveal post');
    mocks.user = { id: 'viewer-2' };
    renderer.act(() => { tree.update(<Page />); });
    expectCovered(tree);
    // Nor does it come back with the first account: it is asked for again.
    mocks.user = { id: 'viewer-1' };
    renderer.act(() => { tree.update(<Page />); });
    expectCovered(tree);

    // An answer that comes after the page has gone on to another post is not drawn on that one.
    let answer!: (value: unknown) => void;
    mocks.revealNsfwPost.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    renderer.act(() => {
      void (tree.root.findAll((node) => node.props.label === 'Reveal post')[0]!.props.onPress as () => void)();
    });
    renderer.act(() => { tree.update(<Page postId="post-2" />); });
    await renderer.act(async () => { answer({ success: true, item: original() }); });
    expectCovered(tree);
  });

  it('says why it could not be shown, until it is asked for again', async () => {
    mocks.revealNsfwPost.mockRejectedValueOnce(new Error('Enable mature content on the website first.'));
    const tree = renderPage();
    await press(tree, 'Reveal post');
    expectCovered(tree);
    expect(texts(tree)).toContain('Enable mature content on the website first.');

    await press(tree, 'Reveal post');
    expect(texts(tree)).toContain('The original');
    expect(texts(tree)).not.toContain('Enable mature content on the website first.');
  });

  it('fills the column it is given with the revealed media', async () => {
    mocks.revealNsfwPost.mockResolvedValue({
      success: true, item: original({ mediaItems: [{ id: 'm1', url: 'https://cdn.test/a.jpg', mediaKind: 'image' }] }),
    });
    const tree = renderPage();
    await press(tree, 'Reveal post');

    expect(tree.root.findAll((node) => String(node.type) === 'media-preview')[0]?.props.width).toBe(360);
  });
});

describe('what a revealed post opens', () => {
  // D4 (2026-10-27): after a reveal the recipe is reachable.
  it('is its recipe, where it has one', async () => {
    const asset = { id: 'asset-7', postId: 'post-1', title: 'Kit', accessMode: 'paid', priceUsdCents: 900, previewText: '', allowRemix: false };
    mocks.revealNsfwPost.mockResolvedValue({ success: true, item: original({ asset }) });
    const onOpenRecipe = vi.fn();
    const tree = renderPage({ onOpenRecipe });
    expect(labels(tree)).not.toContain('View recipe');

    await press(tree, 'Reveal post');
    await press(tree, 'View recipe');
    expect(onOpenRecipe).toHaveBeenCalledTimes(1);
  });

  it("is a project's shots", async () => {
    const cover = { id: 'm1', url: 'https://cdn.test/cut.mp4', mediaKind: 'video', project: { shotCount: 3, hasFinalCut: true } };
    mocks.revealNsfwPost.mockResolvedValue({ success: true, item: original({ mediaItems: [cover], asset: { id: 'asset-7' } }) });
    const onOpenShots = vi.fn();
    const tree = renderPage({ onOpenShots, onOpenRecipe: vi.fn() });
    await press(tree, 'Reveal post');
    // The one main button, with the recipe under it.
    expect(tree.root.findAll((node) => String(node.type) === 'primary-button').map((node) => node.props.label)).toEqual(['See the shots']);
    expect(labels(tree)).toEqual(['See the shots', 'View recipe', 'Hide this post']);
    await press(tree, 'See the shots');
    expect(onOpenShots).toHaveBeenCalledTimes(1);
  });

  it('is nothing more for a post with neither', async () => {
    const tree = renderPage({ onOpenRecipe: vi.fn(), onOpenShots: vi.fn() });
    await press(tree, 'Reveal post');
    expect(labels(tree)).toEqual(['Hide this post']);
  });
});
