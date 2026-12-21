import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const player = vi.hoisted(() => ({
  loop: false,
  muted: false,
  volume: 1,
  showNowPlayingNotification: true,
  staysActiveInBackground: true,
  audioMixingMode: 'doNotMix',
  play: vi.fn(),
  pause: vi.fn(),
}));
const made = vi.hoisted(() => ({ sources: [] as unknown[] }));
const seen = vi.hoisted(() => ({ focused: true, inView: true, reducedMotion: false as boolean | null }));

vi.mock('expo-video', () => ({
  useVideoPlayer: (source: unknown, setup: (instance: typeof player) => void) => {
    if (made.sources.length === 0) setup(player);
    made.sources.push(source);
    return player;
  },
  VideoView: (props: Record<string, unknown>) => React.createElement('video-view', props),
}));
vi.mock('expo-image', () => ({ Image: (props: Record<string, unknown>) => React.createElement('image', props) }));
vi.mock('react-native', () => ({
  StyleSheet: { absoluteFill: { position: 'absolute' }, create: (styles: unknown) => styles },
  View: (props: Record<string, unknown>) => React.createElement('view', props, props.children as React.ReactNode),
}));
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => seen.focused }));
vi.mock('@/lib/app-foreground', () => ({ useWindowInView: () => seen.inView }));
vi.mock('@/lib/motion', () => ({ useReducedMotionAnswer: () => seen.reducedMotion }));

import { BundledClipLoop } from '../components/bundled-clip-loop';

const CLIP = 11;
const FIRST_FRAME = 7;
const element = () => <BundledClipLoop clip={CLIP} firstFrame={FIRST_FRAME} />;
const hosts = (tree: renderer.ReactTestRenderer, type: string) => tree.root.findAll((node) => String(node.type) === type);

function mount() {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => { tree = renderer.create(element()); });
  return tree;
}

describe('a clip shipped with the app, playing by itself', () => {
  beforeEach(() => {
    made.sources = [];
    Object.assign(seen, { focused: true, inView: true, reducedMotion: false });
    vi.clearAllMocks();
  });
  afterEach(() => vi.clearAllMocks());

  it('starts by itself, silent and looping, over its first frame', () => {
    const tree = mount();
    expect(made.sources[0]).toBe(CLIP);
    expect(player).toMatchObject({
      loop: true, muted: true, volume: 0, audioMixingMode: 'auto', showNowPlayingNotification: false, staysActiveInBackground: false,
    });
    expect(player.play).toHaveBeenCalledTimes(1);
    expect(hosts(tree, 'image')[0].props).toMatchObject({ source: FIRST_FRAME, contentFit: 'cover' });
    // Drawn over the frame, taking no touch from the card it sits in.
    expect(hosts(tree, 'video-view')[0].props).toMatchObject({ contentFit: 'cover', pointerEvents: 'none', nativeControls: false });
  });

  it.each(['focused', 'inView'] as const)('stops while it is not %s, and goes on after', (what) => {
    const tree = mount();
    seen[what] = false;
    renderer.act(() => { tree.update(element()); });
    expect(player.pause).toHaveBeenCalledTimes(1);
    seen[what] = true;
    renderer.act(() => { tree.update(element()); });
    expect(player.play).toHaveBeenCalledTimes(2);
  });

  it.each([true, null])('keeps to the first frame, with no player, while Reduce Motion reads %s', (answer) => {
    seen.reducedMotion = answer;
    const tree = mount();
    expect(hosts(tree, 'image')).toHaveLength(1);
    expect(hosts(tree, 'video-view')).toHaveLength(0);
    expect(made.sources).toHaveLength(0);
  });
});

describe('the Anime Studio preview', () => {
  const root = path.resolve(__dirname, '..');

  it('is light enough to ship with the app, and carries no sound', () => {
    const clip = path.join(root, 'assets/video/anime-studio-loop.mp4');
    expect(statSync(clip).size).toBeLessThan(400_000);
    // An MP4's sound track names its handler `soun`.
    expect(readFileSync(clip).includes(Buffer.from('soun'))).toBe(false);
  });
});
