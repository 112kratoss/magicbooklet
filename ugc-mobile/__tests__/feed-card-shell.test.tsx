import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

import { FeedCardAction, FeedCardShell } from '../components/feed-card-shell';
import { themes } from '../lib/theme';
import {
  CREATOR_PROFILE_PRESS_DELAY_MS,
  creatorProfilePress,
  setCreatorProfilePreparer,
  type CreatorProfilePress,
} from '../lib/creator-profile-opening';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

function resolvePressableStyle(style: unknown) {
  return typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
}

vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
    ...props,
    style: resolvePressableStyle(style),
  }, children),
  StyleSheet: { hairlineWidth: 0.5, absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('lucide-react-native', () => ({
  MoreVertical: (props: MockProps) => React.createElement('icon', props),
}));

vi.mock('@/components/source-tool-logo', () => ({
  SourceToolLogo: (props: MockProps) => React.createElement('source-tool-logo', props),
}));

vi.mock('@/components/ui', () => ({
  CreatorAvatar: (props: MockProps) => React.createElement('creator-avatar', props),
}));

const haptics = vi.hoisted(() => ({
  select: vi.fn(),
  light: vi.fn(),
  soft: vi.fn(),
  medium: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@/lib/haptics', () => ({ haptic: haptics }));

vi.mock('@/lib/motion', () => ({
  MotionView: ({ children, ...props }: MockProps) => React.createElement('motion-view', props, children),
  usePressMotion: () => ({ animatedStyle: {}, onPressIn: () => {}, onPressOut: () => {} }),
}));

type Instance = renderer.ReactTestInstance;

function textOf(node: Instance): string {
  return node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');
}

async function renderShell(props: {
  categoryLabel?: string;
  modelLabel?: string | null;
  madeWith?: import('../lib/source-tool-brand/source-tool-brand').MadeWithBadge | null;
  creatorPress?: CreatorProfilePress | null;
  media?: React.ReactNode;
  body?: React.ReactNode;
  readMore?: React.ReactNode;
  creditLine?: React.ReactNode | null;
  mediaOverlay?: React.ReactNode;
  onOpen?: () => void;
}) {
  let tree: renderer.ReactTestRenderer | null = null;
  await act(async () => {
    tree = renderer.create(
      <FeedCardShell
        actions={null}
        creatorAvatar={null}
        creatorLabel="@ana"
        creatorName="Ana"
        creatorPress={creatorProfilePress('ana', () => {})}
        onMorePress={() => {}}
        moreAccessibilityLabel="More options for A launch frame"
        openAccessibilityLabel="Open A launch frame"
        timeLabel="2h"
        title="A launch frame"
        {...props}
      />,
    );
  });
  return tree!;
}

function isHost(node: Instance, type: string) {
  return node.type === type;
}

/** The nearest host element of a type above a node: the mocks wrap each host in a component. */
function hostAbove(node: Instance, type: string) {
  let current = node.parent;
  while (current && current.type !== type) current = current.parent;
  if (!current) throw new Error(`No ${type} above the node`);
  return current;
}

/** The text nodes of the card's top row that read as the post's kind. */
function metadataLines(tree: renderer.ReactTestRenderer, kind: string) {
  return tree.root.findAll((node) => isHost(node, 'text') && textOf(node).startsWith(kind));
}

describe('FeedCardShell media overlay', () => {
  it("draws Home's speaker beside the open button, never inside it, and keeps the media in place as it comes and goes", async () => {
    const media = React.createElement('view', { testID: 'clip' });
    const speaker = React.createElement('pressable', { accessibilityLabel: 'Turn sound on' });
    const tree = await renderShell({ categoryLabel: 'Video', media, mediaOverlay: speaker, onOpen: () => {} });

    // The open button the media sits in (another, behind the card's controls, takes the empty space).
    const open = tree.root.find((node) => (
      isHost(node, 'pressable')
      && node.props.accessibilityLabel === 'Open A launch frame'
      && node.findAll((inner) => inner.props.testID === 'clip').length > 0
    ));
    const overlay = tree.root.find((node) => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Turn sound on');
    // VoiceOver reads a button's inside as the button: the speaker has to be its own stop.
    expect(open.findAll((node) => node === overlay)).toHaveLength(0);
    expect(hostAbove(overlay, 'view')).toBe(hostAbove(open, 'view'));

    const clip = tree.root.find((node) => node.props.testID === 'clip' && isHost(node, 'view'));
    await act(async () => {
      tree.update(
        <FeedCardShell
          actions={null}
          categoryLabel="Video"
          creatorAvatar={null}
          creatorLabel="@ana"
          creatorName="Ana"
          creatorPress={creatorProfilePress('ana', () => {})}
          media={media}
          mediaOverlay={null}
          onMorePress={() => {}}
          onOpen={() => {}}
          moreAccessibilityLabel="More options for A launch frame"
          openAccessibilityLabel="Open A launch frame"
          timeLabel="2h"
          title="A launch frame"
        />,
      );
    });
    // The same instance: a clip playing in it is not mounted over again.
    expect(tree.root.find((node) => node.props.testID === 'clip' && isHost(node, 'view'))).toBe(clip);
    expect(tree.root.findAll((node) => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Turn sound on')).toHaveLength(0);

    await act(async () => tree.unmount());
  });
});

describe('FeedCardShell metadata line', () => {
  it("draws Home's made-with badge in place of the kind: the platform's tile, then its name over the model", async () => {
    const tree = await renderShell({
      madeWith: {
        tool: { slug: 'midjourney', label: 'Midjourney' },
        platform: 'Midjourney',
        model: 'V8.1',
        accessibilityLabel: 'Made with Midjourney, V8.1',
        app: false,
      },
    });

    const logo = tree.root.find((node) => isHost(node, 'source-tool-logo'));
    // The creator avatar's size, on the other side of the row.
    expect(logo.props).toMatchObject({ slug: 'midjourney', label: 'Midjourney', size: 22 });
    const badge = hostAbove(logo, 'view');
    // One stop for VoiceOver and TalkBack, which say what the tile and the line show.
    expect(badge.props).toMatchObject({ accessible: true, accessibilityLabel: 'Made with Midjourney, V8.1' });
    expect(badge.props.style).toMatchObject({ flexShrink: 1, maxWidth: '50%' });
    // Two lines, each ending on its own, that stay inside the 32-point creator row.
    const [platform] = metadataLines(tree, 'Midjourney');
    const [model] = metadataLines(tree, 'V8.1');
    expect(textOf(platform)).toBe('Midjourney');
    expect(textOf(model)).toBe('V8.1');
    for (const line of [platform, model]) {
      expect(line.props.numberOfLines).toBe(1);
      expect(line.props.style.lineHeight * 2).toBeLessThanOrEqual(32);
    }
    expect(metadataLines(tree, 'Video')).toHaveLength(0);
    expect(metadataLines(tree, 'Image')).toHaveLength(0);

    await act(async () => tree.unmount());
  });

  it('draws the platform alone, on one line, where the post names no model', async () => {
    const tree = await renderShell({
      madeWith: {
        tool: { slug: 'magicbooklet', label: 'Magic Booklet' },
        platform: 'Magic Booklet',
        model: null,
        accessibilityLabel: 'Made with Magic Booklet',
        app: true,
      },
    });

    const badge = hostAbove(tree.root.find((node) => isHost(node, 'source-tool-logo')), 'view');
    expect(badge.findAll((node) => isHost(node, 'text')).map(textOf)).toEqual(['Magic Booklet']);

    await act(async () => tree.unmount());
  });

  it('draws nothing there when Home has no badge for the post, never the kind', async () => {
    const tree = await renderShell({ categoryLabel: 'Image', madeWith: null });

    expect(tree.root.findAll((node) => isHost(node, 'source-tool-logo'))).toHaveLength(0);
    expect(metadataLines(tree, 'Image')).toHaveLength(0);

    await act(async () => tree.unmount());
  });

  it('names the model after the category, on one line', async () => {
    const tree = await renderShell({ categoryLabel: 'Video', modelLabel: 'Kling 2.5' });

    const lines = metadataLines(tree, 'Video');
    expect(lines.map(textOf)).toEqual(['Video · Kling 2.5']);
    expect(lines[0].props.numberOfLines).toBe(1);

    await act(async () => tree.unmount());
  });

  it.each([undefined, null, ''])('reads the category alone when the post names no model (%s)', async (modelLabel) => {
    const tree = await renderShell({ categoryLabel: 'Image', modelLabel });

    expect(metadataLines(tree, 'Image').map(textOf)).toEqual(['Image']);

    await act(async () => tree.unmount());
  });

  it('keeps a long model line to half the row, so it cannot crowd the byline out', async () => {
    const tree = await renderShell({ categoryLabel: 'Video', modelLabel: 'Grok Imagine Video 1.5' });

    // The byline takes what the row has left (`flex: 1` sizes it from zero),
    // so a line with no limit of its own would leave it nothing.
    const [line] = metadataLines(tree, 'Video');
    expect(line.props.numberOfLines).toBe(1);
    expect(hostAbove(line, 'view').props.style).toMatchObject({ flexShrink: 1, maxWidth: '50%' });
    const byline = tree.root.find((node) => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Open @ana');
    expect(byline.props.style).toMatchObject({ flex: 1 });

    await act(async () => tree.unmount());
  });
});

describe('FeedCardShell open', () => {
  // Owner, 2026-11-27: "having haptic on opening the media ... is not needed".
  // The card's press and the zoom that follows are the feedback; on the S24
  // every open had buzzed for 110 ms (device feel audit, 2026-11-27).
  it('opens the post from every part of the card without a haptic', async () => {
    Object.values(haptics).forEach((play) => play.mockClear());
    const onOpen = vi.fn();
    const tree = await renderShell({
      categoryLabel: 'Image',
      media: React.createElement('view', { testID: 'media' }),
      body: React.createElement('text', { testID: 'body' }, 'A caption'),
      onOpen,
    });
    // The card's own target, the empty space behind its controls, and the
    // heading and caption around a picture: each opens the post.
    const opens = tree.root.findAll((node) => isHost(node, 'pressable') && (
      node.props.accessibilityLabel === 'Open A launch frame' || node.props.accessible === false
    ));
    expect(opens).toHaveLength(4);

    for (const target of opens) await act(async () => (target.props.onPress as () => void)());

    expect(onOpen).toHaveBeenCalledTimes(4);
    for (const play of Object.values(haptics)) expect(play).not.toHaveBeenCalled();

    await act(async () => tree.unmount());
  });
});

describe('FeedCardShell byline', () => {
  // The creator's page is read once the finger has rested on the byline, and
  // opened only by the press itself (`creatorProfilePress`).
  it('presses as a creator opener: the page read after the wait, opened by the press', async () => {
    const prepared: string[] = [];
    const removePreparer = setCreatorProfilePreparer((username) => prepared.push(username));
    const open = vi.fn();
    const tree = await renderShell({ categoryLabel: 'Image', creatorPress: creatorProfilePress('ana', open) });
    const byline = tree.root.find((node) => isHost(node, 'pressable') && node.props.accessibilityLabel === 'Open @ana');

    expect(byline.props.unstable_pressDelay).toBe(CREATOR_PROFILE_PRESS_DELAY_MS);
    await act(async () => (byline.props.onPressIn as () => void)());
    expect(prepared).toEqual(['ana']);
    expect(open).not.toHaveBeenCalled();

    await act(async () => (byline.props.onPress as () => void)());
    expect(open).toHaveBeenCalledTimes(1);

    removePreparer();
    await act(async () => tree.unmount());
  });

  it('is plain text, pressing nothing, for a card that opens no creator page', async () => {
    const tree = await renderShell({ categoryLabel: 'Image', creatorPress: null });
    const byline = tree.root.find((node) => isHost(node, 'pressable') && node.props.accessibilityLabel === '@ana · 2h');

    expect(byline.props.disabled).toBe(true);
    expect(byline.props.accessibilityRole).toBeUndefined();
    expect(byline.props.onPressIn).toBeUndefined();
    expect(byline.props.onPress).toBeUndefined();

    await act(async () => tree.unmount());
  });
});

// A remix's credit (owner, 2026-11-05) under a card's title: a media card holds it in its heading;
// a written card's heading holds its text, so the credit follows the text and its Read more. A card
// that is no remix gets no line, and no space held for one.
describe('FeedCardShell remix credit', () => {
  const host = (type: string, testID: string, text?: string) => React.createElement(type, { testID }, text);
  const credit = host('text', 'credit', 'Remix of “Sunset beach” by @cora');
  const order = (tree: renderer.ReactTestRenderer) => tree.root
    .findAll((node) => isHost(node, 'text') && ['body', 'read-more', 'credit'].includes(String(node.props.testID)))
    .map((node) => String(node.props.testID));

  it('follows a written post\'s text and its Read more', async () => {
    const tree = await renderShell({
      categoryLabel: 'Note',
      body: host('text', 'body', 'A long note'),
      readMore: host('text', 'read-more', 'Read more'),
      creditLine: credit,
    });

    expect(order(tree)).toEqual(['body', 'read-more', 'credit']);

    await act(async () => tree.unmount());
  });

  it('leaves no space on a written post that is no remix', async () => {
    const withCredit = await renderShell({ categoryLabel: 'Note', body: host('text', 'body', 'A long note'), creditLine: credit });
    const without = await renderShell({ categoryLabel: 'Note', body: host('text', 'body', 'A long note'), creditLine: null });
    const views = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => isHost(node, 'view')).length;

    expect(views(withCredit) - views(without)).toBe(1);
    expect(without.root.findAll((node) => node.props.testID === 'credit')).toHaveLength(0);

    await act(async () => { withCredit.unmount(); without.unmount(); });
  });

  it('sits under a media post\'s title, inside its heading', async () => {
    const tree = await renderShell({
      categoryLabel: 'Image',
      media: host('view', 'media'),
      body: host('text', 'body', 'A caption'),
      creditLine: credit,
    });

    expect(order(tree)).toEqual(['credit', 'body']);

    await act(async () => tree.unmount());
  });
});

// Foldables and tablets plan, W4: beside the feed, the comment control of the
// post whose thread is open says so, to the eye and to a screen reader, and is
// where focus comes back to when the thread closes.
describe('FeedCardAction as a toggle', () => {
  const colors = themes.dark.colors;
  function renderAction(props: Partial<React.ComponentProps<typeof FeedCardAction>> = {}) {
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <FeedCardAction accessibilityLabel="Comments on Neon koi" icon={null} label="3" onPress={() => {}} {...props} />,
        { createNodeMock: (element) => ({ host: String(element.type) }) },
      );
    });
    const control = tree.root.find((node) => String(node.type) === 'pressable');
    const label = tree.root.find((node) => String(node.type) === 'text');
    return { tree, control, label };
  }

  it('draws as it always did where it is no toggle', () => {
    const { control, label } = renderAction();
    expect(control.props.accessibilityState).toEqual({ disabled: false, busy: false });
    expect(control.props.style.borderColor).toBe(colors.border);
    expect(control.props.style).not.toHaveProperty('backgroundColor');
    expect(label.props.style.color).toBe(colors.faint);
  });

  it("marks the open thread's control: selected to a screen reader, coral on the selected tint", () => {
    const { control, label } = renderAction({ selected: true });
    expect(control.props.accessibilityState).toEqual({ disabled: false, busy: false, selected: true });
    expect(control.props.style.borderColor).toBe(colors.primary);
    expect(control.props.style.backgroundColor).toBe(colors.selected);
    expect(label.props.style.color).toBe(colors.primary);

    const closed = renderAction({ selected: false });
    expect(closed.control.props.accessibilityState).toEqual({ disabled: false, busy: false, selected: false });
    expect(closed.control.props.style.borderColor).toBe(colors.border);
    expect(closed.control.props.style).not.toHaveProperty('backgroundColor');
  });

  it('hands its control to the ref it is given, where focus comes back to', () => {
    const controlRef = vi.fn();
    renderAction({ controlRef });
    expect(controlRef).toHaveBeenLastCalledWith({ host: 'pressable' });
  });
});
