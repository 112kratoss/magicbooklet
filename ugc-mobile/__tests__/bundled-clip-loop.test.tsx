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
  keepScreenOnWhilePlaying: true,
  play: vi.fn(),
  pause: vi.fn(),
}));
const made = vi.hoisted(() => ({ sources: [] as unknown[] }));
const seen = vi.hoisted(() => ({ focused: true, inView: true, reducedMotion: false as boolean | null, previews: true }));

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
vi.mock('@/lib/autoplay-preference', () => ({ useAutoplayPreviewsEnabled: () => seen.previews }));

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
    Object.assign(seen, { focused: true, inView: true, reducedMotion: false, previews: true });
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
    // It loops for as long as the screen is open: decoration never keeps a phone awake.
    expect(player.keepScreenOnWhilePlaying).toBe(false);
    // Drawn over the frame, taking no touch from the card it sits in.
    expect(tree.root.findAll((node) => ['image', 'video-view'].includes(String(node.type))).map((node) => String(node.type))).toEqual(['image', 'video-view']);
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

  it.each([
    ['Reduce Motion is on', { reducedMotion: true }],
    ['the phone has not said whether Reduce Motion is on', { reducedMotion: null }],
    ['Autoplay previews is Never', { previews: false }],
  ])('keeps to the first frame, with no player, while %s', (_when, answer) => {
    Object.assign(seen, answer);
    const tree = mount();
    expect(hosts(tree, 'image')).toHaveLength(1);
    expect(hosts(tree, 'video-view')).toHaveLength(0);
    expect(made.sources).toHaveLength(0);
  });

  it.each([{ reducedMotion: true }, { previews: false }])('gives its player up for the frame when %o is set while it plays', (answer) => {
    const tree = mount();
    expect(hosts(tree, 'video-view')).toHaveLength(1);
    Object.assign(seen, answer);
    renderer.act(() => { tree.update(element()); });
    expect(hosts(tree, 'video-view')).toHaveLength(0);
    expect(hosts(tree, 'image')).toHaveLength(1);
  });
});

describe('a studio template\'s preview', () => {
  const root = path.resolve(__dirname, '..');

  it.each(['anime-studio', 'in-the-hood'])('is light enough to ship with the app, and carries no sound: %s', (template) => {
    const clip = path.join(root, `assets/video/${template}-loop.mp4`);
    expect(statSync(clip).size).toBeLessThan(400_000);
    // An MP4's sound track names its handler `soun`.
    expect(readFileSync(clip).includes(Buffer.from('soun'))).toBe(false);
  });
});
