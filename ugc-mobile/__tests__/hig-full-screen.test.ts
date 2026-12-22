import { readFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (key: string) => Promise.resolve(storage.get(key) ?? null),
    setItem: (key: string, value: string) => {
      storage.set(key, value);
      return Promise.resolve();
    },
  },
}));

import { isDestructiveViewerAction } from '../lib/viewer-actions';
import { hasImmersiveAudibleMedia } from '../lib/immersive-preview-view-model';
import type { ImmersivePreviewItem } from '../lib/immersive-preview-view-model';
import {
  hydrateViewerAudioMuted,
  isViewerAudioMuted,
  resetViewerAudioMutedForTests,
  setViewerAudioMuted,
  subscribeViewerAudioMuted,
  toggleViewerAudioMuted,
} from '../lib/viewer-audio';
import {
  VIEWER_TOP_CONTROL_SIZE,
  VIEWER_TOP_SCRIM_GLYPH_BAND,
  scrimAlphaAt,
  viewerTopBadgeTop,
  viewerTopControlTop,
  viewerTopScrim,
} from '../lib/viewer-chrome';
import { contrastRatio, MIN_BODY_CONTRAST } from '../lib/color-contrast';
import { compactReelChromeLayout } from '../lib/reel-chrome-layout';
import { appTheme, themes } from '../lib/theme';

/**
 * S6's rules, in the form a suite can hold. Sources: Going full screen, Playing
 * video, Playing audio, Page controls, Status bars, Gestures — plus Action
 * sheets on what the destructive style is for.
 */

const mobileRoot = path.resolve(__dirname, '..');
const read = (name: string) => readFileSync(path.join(mobileRoot, name), 'utf8');

const viewer = read('app/viewer.tsx');
const topControl = read('components/viewer-top-control.tsx');
/** A slide's rail, caption and counter, which the reel and the zoom into it both draw. */
const chrome = read('components/reel-chrome.tsx');

describe('S6 — the status bar over full-bleed media', () => {
  // Status bars: "Obscure content under the status bar ... Be sure to keep the
  // status bar readable." The reel is the only full-bleed screen in the app and
  // the strip behind the clock is a blurred cover crop of the media itself.
  it('draws the same top scrim the scrolling screens draw', () => {
    expect(viewer).toContain("from '@/components/top-scrim'");
    // `over="media"` is the point: the app variant is half-faded by the rows the
    // clock is drawn on, which protects nothing when the content is a photo.
    expect(viewer).toContain('<TopScrim topInset={topInset} over="media" />');
    const scrim = read('components/top-scrim.tsx');
    expect(scrim).toContain('viewerTopScrim(topInset)');
  });

  // The rule the scrim exists for, rather than the shape it happens to have:
  // over a pure-white photo, the status bar's white glyphs clear body-text
  // contrast wherever they are drawn. Blended in 8-bit sRGB, as the renderer does.
  const shadeOverWhite = (alpha: number) => {
    const ground = themes.dark.colors.background;
    const channel = (offset: number) => {
      const value = Number.parseInt(ground.slice(offset, offset + 2), 16);
      return Math.round(alpha * value + (1 - alpha) * 255).toString(16).padStart(2, '0');
    };
    return `#${channel(1)}${channel(3)}${channel(5)}`;
  };
  const insets = [20, 24, 34, 44, 55, 59, 62, 72];

  it.each(insets)('keeps the status bar readable on a white photo at inset %i', (inset) => {
    const { stops } = viewerTopScrim(inset);
    for (let y = 0; y <= inset * VIEWER_TOP_SCRIM_GLYPH_BAND; y += 1) {
      expect(contrastRatio('#ffffff', shadeOverWhite(scrimAlphaAt(stops, y)))).toBeGreaterThanOrEqual(MIN_BODY_CONTRAST);
    }
  });

  // Where the system has no glass, Back and the sound control are bare white
  // glyphs on this shade (lib/viewer-top-control-surface.ts). What a glyph is
  // read against is its own halo, black at the generator's opacity, lying on
  // the shaded picture: over a pure-white photo that has to clear body-text
  // contrast at every row a control covers. (The shade alone does not: under
  // the control row it has faded to 1.4:1 against white.)
  it.each(insets)('keeps a bare Back and sound glyph readable on a white photo at inset %i', (inset) => {
    const halo = Number(read('scripts/generate-reel-icons.mjs').match(/<g opacity="([\d.]+)">\$\{group\('#000000'/)![1]);
    const haloOver = (ground: string) => `#${[1, 3, 5]
      .map((offset) => Math.round((1 - halo) * Number.parseInt(ground.slice(offset, offset + 2), 16)).toString(16).padStart(2, '0'))
      .join('')}`;
    const { stops } = viewerTopScrim(inset);
    const top = viewerTopControlTop(inset);
    for (let y = top; y <= top + VIEWER_TOP_CONTROL_SIZE; y += 1) {
      expect(contrastRatio('#ffffff', haloOver(shadeOverWhite(scrimAlphaAt(stops, y))))).toBeGreaterThanOrEqual(MIN_BODY_CONTRAST);
    }
    // And the halo is what they are drawn in: the same wrapper the rail's glyphs take.
    expect(viewer).toContain('<IconShadow><BackGlyph size={appTheme.icon.feature} color="#ffffff" /></IconShadow>');
    expect(read('components/zoom-post-chrome.tsx')).toContain('<IconShadow><BackGlyph size={appTheme.icon.feature} color="#ffffff" /></IconShadow>');
  });

  // Measured on a Pixel 9a, the old shade was a solid bar, a 54px straight
  // ramp and a kink: its steepest step lost 0.045 of opacity a point. An eased
  // fade that reaches past the control row stays under half of that everywhere.
  it.each(insets)('reaches behind the control row and fades without an edge at inset %i', (inset) => {
    const { height, stops } = viewerTopScrim(inset);
    expect(height).toBeGreaterThanOrEqual(viewerTopControlTop(inset) + VIEWER_TOP_CONTROL_SIZE);
    expect(scrimAlphaAt(stops, height)).toBe(0);
    for (let y = 0; y < height; y += 1) {
      expect(scrimAlphaAt(stops, y) - scrimAlphaAt(stops, y + 1)).toBeLessThanOrEqual(0.02);
    }
  });

  it('keeps the scrim between the reel and the sheets it must not band', () => {
    const scrim = viewer.indexOf('<TopScrim topInset={topInset} over="media" />');
    const list = viewer.indexOf('<FlatList');
    const firstSheet = viewer.indexOf('<ViewerActionSheet');
    expect(list).toBeGreaterThan(-1);
    expect(scrim).toBeGreaterThan(list);
    expect(scrim).toBeLessThan(firstSheet);
  });
});

describe('S6 — the viewer top strip is laid out from the safe area', () => {
  // Layout: essential content sits inside the safe area. The counter used to be
  // pinned at a flat `top: 68` and the refresh spinner at `topInset + 24`, so
  // the two were drawn over each other on every inset above 34pt.
  it.each([0, 20, 24, 34, 44, 59, 62])('never overlaps its two rows at inset %i', (inset) => {
    const controlBottom = viewerTopControlTop(inset) + VIEWER_TOP_CONTROL_SIZE;
    expect(viewerTopControlTop(inset)).toBeGreaterThanOrEqual(inset);
    expect(viewerTopBadgeTop(inset)).toBeGreaterThan(controlBottom);
  });

  it('places every top-strip element through the shared geometry', () => {
    for (const source of [viewer, chrome]) {
      expect(source).not.toContain('top: 68');
      expect(source).not.toContain('top: topInset + 24');
      expect(source).not.toContain('top: topInset + 10');
    }
    // Back and sound on the reel, and the same two on its loading shell, which
    // draws the post's chrome while a first load runs (`ViewerShell`): Back
    // drawn by each, the sound control by one component both draw.
    expect(viewer.match(/<ViewerTopControl\b/g)?.length).toBe(3);
    expect(viewer.match(/<SoundTopControl\b/g)?.length).toBe(2);
    expect(topControl).toContain('top: viewerTopControlTop(topInset)');
    expect(topControl).toContain('width: VIEWER_TOP_CONTROL_SIZE');
    expect(topControl).toContain('height: VIEWER_TOP_CONTROL_SIZE');
    // The spinner, in the reel; the counter, in the slide chrome.
    expect(viewer.match(/viewerTopBadgeTop\(topInset\)/g)?.length).toBe(1);
    expect(chrome.match(/viewerTopBadgeTop\(topInset\)/g)?.length).toBe(1);
  });

  it('puts the spinner and the counter on opposite edges of the badge row', () => {
    const spinner = viewer.slice(viewer.indexOf('sourceQuery.isFetching && activeItem'));
    expect(spinner).toContain('left: 30');
    const counter = chrome.slice(chrome.indexOf('Media count indicator'), chrome.indexOf('Right rail'));
    // 18pt in from the trailing edge on a phone; from the media's frame on a
    // wider window (lib/reel-chrome-layout.ts).
    expect(counter).toContain('right: layout.counterRight');
    expect(compactReelChromeLayout(34).counterRight).toBe(18);
  });
});

describe('S6 — the failed-video card sits on the centre line', () => {
  // Layout: "Align elements to make them easier to scan." The loading spinner
  // and the paused badge are centred on the screen, and the card that replaces
  // them when a video cannot load belongs on the same line. With insets of 32
  // and 80 it sat 24pt to the left of it.
  it('insets the card equally from both edges', () => {
    const start = viewer.indexOf('{failureShown ? (');
    expect(start).toBeGreaterThan(-1);
    // The card's own words after it, not a comment's mention of them above.
    const card = viewer.slice(start, viewer.indexOf('Video couldn’t load', start));
    const inset = (side: 'left' | 'right') => card.match(new RegExp(`\\b${side}: (\\d+)`))?.[1];
    expect(inset('right')).toBeDefined();
    expect(inset('left')).toBe(inset('right'));
  });
});

describe('S6 — the reel can be silenced without leaving it', () => {
  beforeEach(() => {
    storage.clear();
    resetViewerAudioMutedForTests();
  });

  // Going full screen: "Continue to provide access to essential features and
  // controls so people can complete their task without exiting full-screen mode."
  it('renders a labelled mute control on any slide that can make a sound', () => {
    expect(viewer).toContain("label={audioMuted ? 'Unmute video' : 'Mute video'}");
    expect(topControl).toContain('accessibilityLabel={label}');
    // For the post on the page that has the screen (lib/reel-chrome-page.ts).
    expect(viewer).toContain('return hasImmersiveAudibleMedia(items[page]) ? <SoundTopControl topInset={topInset} /> : null;');
    expect(viewer).toContain('toggleViewerAudioMuted()');
  });

  it('offers the control before the reader swipes onto the video page', () => {
    const item = (overrides: Partial<ImmersivePreviewItem>) => overrides as ImmersivePreviewItem;
    expect(hasImmersiveAudibleMedia(item({ mediaKind: 'video', mediaUrl: 'https://x/a.mp4' }))).toBe(true);
    expect(hasImmersiveAudibleMedia(item({
      mediaKind: 'image',
      mediaItems: [
        { id: 'a', mediaKind: 'image', url: 'https://x/a.jpg' },
        { id: 'b', mediaKind: 'video', url: 'https://x/b.mp4' },
      ],
    } as Partial<ImmersivePreviewItem>))).toBe(true);
    expect(hasImmersiveAudibleMedia(item({ mediaKind: 'image', mediaItems: [] }))).toBe(false);
    expect(hasImmersiveAudibleMedia(undefined)).toBe(false);
  });

  it('answers every slide from one store rather than per-player state', () => {
    const seen: boolean[] = [];
    const unsubscribe = subscribeViewerAudioMuted(() => seen.push(isViewerAudioMuted()));
    toggleViewerAudioMuted();
    toggleViewerAudioMuted();
    setViewerAudioMuted(false);
    unsubscribe();
    toggleViewerAudioMuted();
    expect(seen).toEqual([true, false]);
  });

  it('carries the choice into the next visit', async () => {
    setViewerAudioMuted(true);
    resetViewerAudioMutedForTests();
    expect(isViewerAudioMuted()).toBe(false);
    await hydrateViewerAudioMuted();
    expect(isViewerAudioMuted()).toBe(true);
  });

  it('honours the mute preference and always silences prepared neighbours', () => {
    expect(viewer).toContain('instance.muted = !active || isViewerAudioMuted();');
    // And silences a reel that has started to leave (viewer-leaving-silence.test.ts).
    expect(viewer).toContain('player.muted = !active || audioMuted || leaving;');
    expect(viewer).not.toContain('instance.muted = false;');
  });
});

describe('S6 — no player holds the audio session while it is silent', () => {
  // Playing audio: "don't make people stop listening to music from another app
  // if you don't need to." expo-video's iOS default is `doNotMix`, which takes
  // the session the moment any player plays; Android's default is already
  // `auto`. Declaring it makes both platforms behave the same way.
  const playerFiles = [
    'app/viewer.tsx',
    'lib/use-viewer-video-player.ts',
    'components/feed-video-preview.tsx',
    'components/recoverable-video-preview.tsx',
    // An audio creation's player. It makes sound only after a tap, and gives
    // the session back when it stops, like the reel's own.
    'lib/audio-creation-native-player.ts',
    // A clip's still for a reference card. Its player is never played, and is
    // let go once the still is read.
    'lib/video-frame.ts',
    // The launch sting: a silent clip played once over the splash, so music
    // already playing as the app opens carries on.
    'components/launch-splash.tsx',
    // A clip shipped with the app, looping in silence on a card (the Anime
    // Studio template's preview).
    'components/bundled-clip-loop.tsx',
    // A picked track's length. Its player is muted, never played, and let go
    // once the length is read.
    'lib/media-file-length.ts',
  ];

  it.each(playerFiles)('%s declares a mixing mode for every player it creates', (name) => {
    const source = read(name);
    const created = source.match(/use VideoPlayer|useVideoPlayer\(|(?<!function )useViewerVideoPlayer\(|createVideoPlayer\(/g)?.length ?? 0;
    const declared = source.match(/audioMixingMode = 'auto'/g)?.length ?? 0;
    expect(created).toBeGreaterThan(0);
    expect(declared).toBe(created);
  });

  it('has no player anywhere else that could take it silently', () => {
    const roots = ['app', 'components', 'lib'];
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of require('node:fs').readdirSync(path.join(mobileRoot, dir))) {
        const relative = `${dir}/${entry}`;
        if (require('node:fs').statSync(path.join(mobileRoot, relative)).isDirectory()) {
          walk(relative);
          continue;
        }
        if (!/\.tsx?$/.test(entry)) continue;
        const source = read(relative);
        if (!/useVideoPlayer\(|(?<!function )useViewerVideoPlayer\(|createVideoPlayer\(/.test(source)) continue;
        if (!playerFiles.includes(relative)) offenders.push(relative);
      }
    };
    roots.forEach(walk);
    expect(offenders).toEqual([]);
  });
});

describe('S6 — one play badge, and one meaning for the destructive style', () => {
  // Icons: one consistent size, level of detail and stroke thickness across the
  // set. The reel drew this badge four times at three treatments.
  it('draws the not-playing badge from a single component', () => {
    expect(viewer.match(/<ViewerPlayBadge \/>/g)?.length).toBe(2);
    expect(viewer.match(/<Play size=/g)?.length).toBe(1);
    expect(viewer).toContain('size={appTheme.icon.hero}');
  });

  // Action sheets: "Use the destructive style for buttons that perform
  // destructive actions."
  it('reserves the destructive style for what it destroys', () => {
    expect(isDestructiveViewerAction('unsave')).toBe(false);
    expect(isDestructiveViewerAction('save')).toBe(false);
    for (const action of ['archive', 'delete-post', 'block-user', 'report-content']) {
      expect(isDestructiveViewerAction(action)).toBe(true);
    }
  });
});

describe('S6 — the counter answers the finger', () => {
  // Gestures: "Handle gestures as responsively as possible ... provide feedback
  // that helps them predict its results." The settled index may only move once
  // a page lands, because it also gates video and hardware back.
  it('reads the dragged page, not the settled one', () => {
    const counter = chrome.slice(chrome.indexOf('Media count indicator'), chrome.indexOf('Right rail'));
    expect(counter).toContain('Math.min(pageIndex + 1, mediaCount)');
    // The reel hands the chrome the page under the finger.
    expect(viewer).toContain('pageIndex={draggedPageIndex}');
    expect(viewer).not.toContain('pageIndex={currentHorizontalIndex}');
  });

  it('tracks the drag without moving what the reel believes', () => {
    expect(viewer).toContain('scrollEventThrottle={16}');
    expect(viewer).toContain('setDraggedPageIndex(Math.max(0, Math.min(pages.length - 1, page)));');
    const settled = viewer.slice(viewer.indexOf('const updateCurrentHorizontalIndex'));
    expect(settled.slice(0, 300)).toContain('setDraggedPageIndex(pageIndex);');
  });
});
