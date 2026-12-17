import { buildMediaSource } from '../lib/media-source';
import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const videoState = vi.hoisted(() => ({
  player: {
    addListener: vi.fn(() => ({ remove: vi.fn() })),
    play: vi.fn(),
    pause: vi.fn(),
    release: vi.fn(),
    loop: false,
    muted: false,
    volume: 1,
    showNowPlayingNotification: true,
    staysActiveInBackground: true,
    bufferOptions: undefined as { preferredForwardBufferDuration?: number } | undefined,
    status: undefined as string | undefined,
    playing: false,
  },
  createVideoPlayer: vi.fn(),
}));

vi.mock('@/lib/use-media-source', () => ({
  useMediaSource: (url: string) => ({ source: buildMediaSource(url, 'https://magicbooklet.com', 'test-session'), requestKey: authRevision.current }),
}));

vi.mock('expo-video', () => ({
  createVideoPlayer: (source: unknown) => {
    videoState.createVideoPlayer(source);
    // Each call stands for a new native player, and this one object plays them all:
    // it forgets the failure of the attempt before, as a new player has none.
    resetVideoPlayerFailures();
    return videoState.player;
  },
  VideoView: (props: Record<string, unknown>) => React.createElement('video-view', props),
}));

// Counts mounts, not renders: the poster must survive activation flips, and a
// remount is exactly what replays the 120ms transition that reads as flicker.
const imageState = vi.hoisted(() => ({ mounts: 0 }));
const authRevision = vi.hoisted(() => ({ current: '' }));
const focusState = vi.hoisted(() => ({ focused: true }));
const appState = vi.hoisted(() => ({
  currentState: 'active' as string,
  listeners: [] as Array<(state: string) => void>,
}));
const platform = vi.hoisted(() => ({ OS: 'ios' as string }));
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => focusState.focused }));

vi.mock('@/components/recoverable-video-preview', () => ({
  RecoverableVideoPreview: (props: Record<string, unknown>) => React.createElement('video-preview', props),
}));

vi.mock('expo-image', () => ({
  Image: Object.assign(
    (props: Record<string, unknown>) => {
      React.useEffect(() => {
        imageState.mounts += 1;
      }, []);
      return React.createElement('image', props);
    },
    { prefetch: vi.fn(async () => true) }
  ),
}));

vi.mock('expo-blur', () => ({
  BlurView: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) =>
    React.createElement('blur-view', props, children),
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) =>
    React.createElement('linear-gradient', props, children),
}));

vi.mock('lucide-react-native', () => ({
  ImageOff: (props: Record<string, unknown>) => React.createElement('image-off', props),
  Play: (props: Record<string, unknown>) => React.createElement('play-icon', props),
  RotateCcw: (props: Record<string, unknown>) => React.createElement('rotate-icon', props),
}));

vi.mock('react-native', () => ({
  Platform: platform,
  AppState: {
    get currentState() {
      return appState.currentState;
    },
    addEventListener: (_type: string, listener: (state: string) => void) => {
      appState.listeners.push(listener);
      return {
        remove: () => {
          appState.listeners = appState.listeners.filter((entry) => entry !== listener);
        },
      };
    },
  },
  Pressable: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) =>
    React.createElement('pressable', props, children),
  ActivityIndicator: (props: Record<string, unknown>) => React.createElement('activity-indicator', props),
  Text: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) => React.createElement('text', props, children),
  View: ({ children, ...props }: Record<string, unknown> & { children?: React.ReactNode }) =>
    React.createElement('view', props, children),
}));

import { FeedVideoPreview } from '../components/feed-video-preview';
import { MediaLoadingSketch } from '../components/media-sketch';
import { mediaColors } from '../lib/theme';
import { MEDIA_DISPLAY_DEADLINE_MS } from '../lib/media-recovery';
import { clearPlaybackMetricsForTests, readPlaybackMetrics } from '../lib/playback-metrics';
import { VIDEO_FAILURE_EVENT_WAIT_MS } from '../lib/video-load-failure-watch';
import { AUTOMATIC_VIDEO_RETRY_DELAYS_MS } from '../lib/video-load-recovery';
import { markVideoPlayerFailed, resetVideoPlayerFailures } from '../lib/video-player-failures';
import { MediaZoomTileKeyContext, MediaZoomVideoOfferContext, type MediaZoomVideoOffer } from '../lib/media-zoom-video-offer';
import {
  adoptVideoPlayer,
  endVideoReturn,
  handBackVideoPlayer,
  isVideoReturnPending,
  lendVideoPlayer,
  lenderUnmounting,
  ownViewerVideoPlayer,
  reclaimVideoPlayer,
  resetVideoPlayerLoans,
  returnVideoPlayer,
  tileAcceptsVideoReturn,
  whenReturnedVideoDrawn,
} from '../lib/video-player-loans';

describe('FeedVideoPreview', () => {
  beforeEach(() => {
    authRevision.current = '';
    focusState.focused = true;
    videoState.player.addListener.mockClear();
    videoState.player.play.mockClear();
    videoState.player.pause.mockClear();
    videoState.player.release.mockClear();
    videoState.createVideoPlayer.mockClear();
    videoState.player.loop = false;
    videoState.player.muted = false;
    videoState.player.volume = 1;
    videoState.player.showNowPlayingNotification = true;
    videoState.player.staysActiveInBackground = true;
    videoState.player.bufferOptions = undefined;
    videoState.player.status = undefined;
    videoState.player.playing = false;
    imageState.mounts = 0;
    appState.currentState = 'active';
    appState.listeners = [];
    platform.OS = 'ios';
  });
  // A loan left by a failed assertion would make every later unmount skip its release.
  afterEach(() => {
    resetVideoPlayerLoans();
    resetVideoPlayerFailures();
  });

  function findRetry(tree: renderer.ReactTestRenderer) {
    return tree.root.findAll((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === 'Video couldn’t load. Retry'
    ));
  }

  /** A status change, sent to every listener the player still has, as the real player sends it. */
  function emitStatus(event: { status: string; error?: { message: string } }) {
    const mock = videoState.player.addListener.mock as unknown as {
      calls: Array<[string, (event: unknown) => void]>;
      results: Array<{ value: { remove: ReturnType<typeof vi.fn> } }>;
    };
    renderer.act(() => {
      mock.calls.forEach(([name, listener], index) => {
        if (name === 'statusChange' && mock.results[index].value.remove.mock.calls.length === 0) listener(event);
      });
    });
  }

  /**
   * Fails the attempt on show and each attempt the tile then makes by itself
   * (lib/video-load-recovery.ts), until it gives up. A player whose status is
   * 'error' as the tile subscribes has failed already, and its failure is told
   * once the wait for an event that never comes here is over.
   */
  function failUntilTheTileGivesUp() {
    const failLatest = () => {
      if (videoState.player.status === 'error') {
        renderer.act(() => {
          vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS);
        });
      } else {
        emitStatus({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });
      }
    };
    failLatest();
    for (const delay of AUTOMATIC_VIDEO_RETRY_DELAYS_MS) {
      renderer.act(() => {
        vi.advanceTimersByTime(delay);
      });
      failLatest();
    }
  }

  function setAppState(state: string) {
    appState.currentState = state;
    renderer.act(() => {
      appState.listeners.forEach((listener) => listener(state));
    });
  }

  const posterProps = {
    url: 'https://cdn.example.com/video.mp4',
    // The decided feed stream, passed explicitly: `url` alone never plays.
    streamUrl: 'https://cdn.example.com/video.feed.abc.mp4',
    previewUrl: 'https://cdn.example.com/video-poster.jpg',
    height: 260,
    radius: 8,
    accent: '#d946ef',
    videoBackdrop: 'none' as const,
  };

  /** A tile inside a zoom source, offering its playing player to the reel it opens. */
  function mountLendingTile(audible = false): { tree: renderer.ReactTestRenderer; offer: MediaZoomVideoOffer } {
    let offer: MediaZoomVideoOffer | null = null;
    const offerVideo = (next: MediaZoomVideoOffer) => {
      offer = next;
      return () => undefined;
    };
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(
        <MediaZoomVideoOfferContext.Provider value={offerVideo}>
          <FeedVideoPreview {...posterProps} lendableStreamUrl={posterProps.streamUrl} active audible={audible} />
        </MediaZoomVideoOfferContext.Provider>,
      );
    });
    expect(offer).not.toBeNull();
    return { tree, offer: offer! };
  }

  function posterOpacity(tree: renderer.ReactTestRenderer) {
    const [poster] = tree.root.findAll((node) => String(node.type) === 'image');
    const style = [poster.props.style].flat(2) as Array<Record<string, unknown> | undefined>;
    return style.reduce<number | undefined>(
      (found, entry) => (entry && 'opacity' in entry ? (entry.opacity as number) : found),
      undefined
    );
  }

  it('authenticates a private stream and restores its poster when credentials renew', () => {
    let tree: renderer.ReactTestRenderer;
    const props = { url: 'https://magicbooklet.com/api/media?path=video.mp4',
      streamUrl: 'https://magicbooklet.com/api/media?path=video.mp4',
      previewUrl: 'https://cdn.example.com/poster.webp', active: true, height: 300, radius: 10, accent: '#fff' };
    renderer.act(() => { tree = renderer.create(<FeedVideoPreview {...props} />); });
    expect(videoState.createVideoPlayer).toHaveBeenCalledWith({ uri: props.streamUrl,
      useCaching: true, headers: { Authorization: 'Bearer test-session' } });
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    authRevision.current = 'renewed';
    renderer.act(() => tree.update(<FeedVideoPreview {...props} />));
    const poster = tree!.root.findAllByType('image').find(node => node.props.onError);
    expect(poster?.props.style).toEqual(expect.arrayContaining([expect.objectContaining({ opacity: 1 })]));
    renderer.act(() => tree.unmount());
  });

  it('pauses before releasing the video player after native detach', () => {
    vi.useFakeTimers();
    let tree: { unmount: () => void } | undefined;

    renderer.act(() => {
      tree = renderer.create(
        <FeedVideoPreview
          url="https://cdn.example.com/video.mp4"
          streamUrl="https://cdn.example.com/video.feed.abc.mp4"
          active
          height={260}
          radius={8}
          accent="#d946ef"
        />
      );
    });

    expect(videoState.player.play).toHaveBeenCalledTimes(1);
    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(videoState.player.pause).not.toHaveBeenCalled();

    const videoViews = (tree as renderer.ReactTestRenderer).root.findAll((node) => String(node.type) === 'video-view');
    expect(videoViews.some((node) => node.props.contentFit === 'contain')).toBe(true);

    renderer.act(() => {
      tree!.unmount();
    });

    expect(videoState.player.pause).toHaveBeenCalledTimes(1);
    expect(videoState.player.release).not.toHaveBeenCalled();
    renderer.act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(videoState.player.release).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('renders a poster without creating a player while inactive', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(
        <FeedVideoPreview
          url="https://cdn.example.com/video.mp4"
          previewUrl="https://cdn.example.com/video-poster.jpg"
          active={false}
          height={260}
          radius={8}
          accent="#d946ef"
        />
      );
    });

    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    expect(tree!.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
    const images = tree!.root.findAll((node) => String(node.type) === 'image');
    expect(images).toHaveLength(1);
    expect(images[0].props.contentFit).toBe('cover');
  });

  it('never streams the raw source: active without a decided stream stays a poster', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(
        <FeedVideoPreview
          url="https://cdn.example.com/huge-source.mp4"
          streamUrl={null}
          previewUrl="https://cdn.example.com/video-poster.jpg"
          active
          height={260}
          radius={8}
          accent="#d946ef"
        />
      );
    });

    // The old `renditionUrl || url` fallback would have streamed the source
    // here — the exact egress amplifier the feed-stream policy removes.
    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    expect(tree!.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
    const images = tree!.root.findAll((node) => String(node.type) === 'image');
    expect(images).toHaveLength(1);
  });

  it('does not mount a video player while an inactive poster is unavailable', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(
        <FeedVideoPreview
          url="https://cdn.example.com/video-without-poster.mp4"
          previewUrl={null}
          active={false}
          height={260}
          radius={8}
          accent="#d946ef"
        />
      );
    });

    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    expect(videoState.player.play).not.toHaveBeenCalled();
    const videoViews = tree!.root.findAll((node) => String(node.type) === 'video-view');
    expect(videoViews).toHaveLength(0);
    expect(tree!.root.findAll((node) => String(node.type) === 'play-icon')).toHaveLength(1);
  });

  // The accent line is part of the tile's own look. A tile UIKit's zoom draws
  // above a closing reel goes without it (lib/media-zoom-tile-shape.ts).
  it('draws its thin accent outline unless told the tile is shaped from outside', () => {
    const outline = (outlined: boolean | undefined) => {
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} outlined={outlined} />);
      });
      const [root] = tree!.root.findAll((node) => String(node.type) === 'view');
      const width = (root.props.style as { borderWidth: number }).borderWidth;
      renderer.act(() => tree!.unmount());
      return width;
    };

    expect(outline(undefined)).toBe(1);
    expect(outline(true)).toBe(1);
    expect(outline(false)).toBe(0);
  });

  it('supports the clean cover presentation used by the Showcase feed', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(
        <FeedVideoPreview
          url="https://cdn.example.com/landscape-video.mp4"
          streamUrl="https://cdn.example.com/landscape-video.feed.abc.mp4"
          previewUrl="https://cdn.example.com/landscape-poster.jpg"
          active
          height={104}
          radius={8}
          accent="#fb7185"
          videoBackdrop="none"
          videoContentFit="cover"
        />
      );
    });

    const [video] = tree!.root.findAll((node) => String(node.type) === 'video-view');
    expect(video.props.contentFit).toBe('cover');
    const images = tree!.root.findAll((node) => String(node.type) === 'image');
    expect(images).toHaveLength(1);
    expect(images[0].props.contentFit).toBe('cover');
    expect(images[0].props.blurRadius).toBeUndefined();
  });

  it('caps how far ahead a feed preview buffers', () => {
    renderer.act(() => {
      renderer.create(<FeedVideoPreview {...posterProps} active />);
    });

    // Without this the player takes ExoPlayer's 20s Android default, so one
    // glance at a long clip whose rendition failed downloads 20s of source.
    expect(videoState.player.bufferOptions).toEqual({ preferredForwardBufferDuration: 8 });
    expect(videoState.player.muted).toBe(true);
  });

  // Home's speaker (lib/feed-sound.ts, owner 2026-12-17).
  it('is heard only while it plays with Home\'s sound on, and a prepared tile stays silent', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active audible />);
    });
    expect(videoState.player.muted).toBe(false);
    expect(videoState.player.volume).toBe(1);

    renderer.act(() => tree.update(<FeedVideoPreview {...posterProps} active audible={false} />));
    expect(videoState.player.muted).toBe(true);
    expect(videoState.player.volume).toBe(0);

    // Held paused for the next card: never heard, whatever the choice.
    renderer.act(() => tree.update(<FeedVideoPreview {...posterProps} active={false} prepared audible />));
    expect(videoState.player.muted).toBe(true);
    expect(videoState.player.volume).toBe(0);
    renderer.act(() => tree.unmount());
  });

  it('leaves the sound of a player out on loan to the reel, and takes Home\'s choice again when it comes back', () => {
    const { tree, offer } = mountLendingTile(true);
    expect(videoState.player.muted).toBe(false);
    lendVideoPlayer(offer.player, offer.reattach);
    // The reel says what it plays: the tile's own choice changing meanwhile touches nothing.
    videoState.player.muted = false;
    renderer.act(() => {
      tree.update(
        <MediaZoomVideoOfferContext.Provider value={() => () => undefined}>
          <FeedVideoPreview {...posterProps} lendableStreamUrl={posterProps.streamUrl} active audible={false} />
        </MediaZoomVideoOfferContext.Provider>,
      );
    });
    expect(videoState.player.muted).toBe(false);
    renderer.act(() => {
      tree.update(
        <MediaZoomVideoOfferContext.Provider value={() => () => undefined}>
          <FeedVideoPreview {...posterProps} lendableStreamUrl={posterProps.streamUrl} active audible />
        </MediaZoomVideoOfferContext.Provider>,
      );
    });
    // Back from the reel, which leaves every player silent: Home's sound is on, so it is heard again.
    renderer.act(() => returnVideoPlayer(offer.player));
    expect(videoState.player.muted).toBe(false);
    expect(videoState.player.volume).toBe(1);
    renderer.act(() => tree.unmount());
  });

  it('keeps the poster mounted across activation handoffs', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} />);
    });
    expect(imageState.mounts).toBe(1);

    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active />);
    });
    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active={false} />);
    });
    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active />);
    });

    // Two activations started playback twice — `play` runs once per player
    // lifecycle, without recreating the poster beneath it.
    expect(videoState.player.play).toHaveBeenCalledTimes(2);
    // ...but the poster underneath never remounted, so it never re-faded.
    expect(imageState.mounts).toBe(1);
  });

  it('pauses on tab blur without changing the feed activation and resumes on return', () => {
    let tree: renderer.ReactTestRenderer;
    renderer.act(() => { tree = renderer.create(<FeedVideoPreview {...posterProps} active />); });
    focusState.focused = false;
    renderer.act(() => { tree.update(<FeedVideoPreview {...posterProps} active />); });
    expect(videoState.player.pause).toHaveBeenCalledTimes(1);
    expect(tree!.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
    focusState.focused = true;
    renderer.act(() => { tree.update(<FeedVideoPreview {...posterProps} active />); });
    expect(videoState.player.play).toHaveBeenCalledTimes(2);
    expect(imageState.mounts).toBe(1);
    renderer.act(() => tree.unmount());
  });

  it('pauses the player before unmounting it on deactivation', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    expect(tree!.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(1);

    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active={false} />);
    });

    expect(videoState.player.pause).toHaveBeenCalledTimes(1);
    expect(tree!.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
  });

  it('hides the poster once the first frame lands and restores it on deactivation', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    expect(posterOpacity(tree!)).toBe(1);

    const [video] = tree!.root.findAll((node) => String(node.type) === 'video-view');
    renderer.act(() => {
      video.props.onFirstFrameRender();
    });
    expect(posterOpacity(tree!)).toBe(0);
    expect(tree!.root.findAll((node) => String(node.type) === 'activity-indicator')).toHaveLength(0);

    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active={false} />);
    });
    expect(posterOpacity(tree!)).toBe(1);
  });

  it('falls back to the poster when playback reports an error', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });

    const [video] = tree!.root.findAll((node) => String(node.type) === 'video-view');
    renderer.act(() => {
      video.props.onFirstFrameRender();
    });
    expect(posterOpacity(tree!)).toBe(0);

    emitStatus({ status: 'error' });

    expect(posterOpacity(tree!)).toBe(1);
    // The spinner is for "still loading", not "failed" — an error must not spin.
    expect(tree!.root.findAll((node) => String(node.type) === 'activity-indicator')).toHaveLength(0);
    renderer.act(() => tree!.unmount());
  });

  it('catches a failure reported before the tile subscribed, and retries only its own player', () => {
    vi.useFakeTimers();
    try {
      videoState.player.status = 'error';
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      // Given a moment to say why it failed, then tried again by itself, twice.
      expect(findRetry(tree)).toHaveLength(0);
      failUntilTheTileGivesUp();
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(3);

      // The failed attempt is released; the poster stays with a way to try again.
      expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
      expect(tree.root.findAll((node) => String(node.type) === 'activity-indicator')).toHaveLength(0);
      expect(findRetry(tree)).toHaveLength(1);

      videoState.player.status = 'idle';
      renderer.act(() => findRetry(tree)[0].props.onPress());

      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(4);
      expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(1);
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  // "Video couldn’t load" showed on iPhones for clips that played on Retry:
  // one answer over expo-video's 5-second request limit failed the cached
  // load (2026-12-04, reproduced on the simulator through a proxy).
  it('tries a failed load again by itself, around the iPhone\'s cache, before it offers Retry', () => {
    vi.useFakeTimers();
    try {
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      expect(videoState.createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ useCaching: true }));

      emitStatus({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });
      // The poster covers the failed player while the next attempt is on its way.
      expect(posterOpacity(tree)).toBe(1);
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => {
        vi.advanceTimersByTime(499);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      renderer.act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(2);
      expect(videoState.createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ useCaching: false }));

      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
      expect(posterOpacity(tree)).toBe(0);
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('offers Retry once its own attempts have failed too, and Retry starts a fresh round, still around the cache', () => {
    vi.useFakeTimers();
    try {
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      failUntilTheTileGivesUp();
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(3);
      expect(findRetry(tree)).toHaveLength(1);
      expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);

      renderer.act(() => findRetry(tree)[0].props.onPress());
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(4);
      expect(videoState.createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ useCaching: false }));
      emitStatus({ status: 'error' });
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(5);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the cache on Android, whose player has no such request limit', () => {
    platform.OS = 'android';
    vi.useFakeTimers();
    try {
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      emitStatus({ status: 'error', error: { message: 'Source error' } });
      renderer.act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(2);
      expect(videoState.createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ useCaching: true }));
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts a fresh round for the next post a recycled tile shows', () => {
    vi.useFakeTimers();
    try {
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      failUntilTheTileGivesUp();
      expect(findRetry(tree)).toHaveLength(1);

      renderer.act(() => {
        tree.update(
          <FeedVideoPreview
            {...posterProps}
            url="https://cdn.example.com/next.mp4"
            streamUrl="https://cdn.example.com/next.feed.def.mp4"
            active
          />,
        );
      });
      expect(findRetry(tree)).toHaveLength(0);
      expect(videoState.createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ useCaching: true }));
      emitStatus({ status: 'error' });
      // Its first failure is tried again by itself, as any clip's is.
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(videoState.createVideoPlayer).toHaveBeenLastCalledWith(expect.objectContaining({ useCaching: false }));
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the pencil of a slow start going while it tries again by itself', () => {
    vi.useFakeTimers();
    try {
      let tree!: renderer.ReactTestRenderer;
      const sketches = () => tree.root.findAllByType(MediaLoadingSketch);
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      renderer.act(() => tree.root.findAll((node) => String(node.type) === 'image')[0].props.onDisplay());
      renderer.act(() => {
        vi.advanceTimersByTime(1_000);
      });
      expect(sketches()).toHaveLength(1);

      emitStatus({ status: 'error' });
      expect(sketches()).toHaveLength(1);
      renderer.act(() => {
        vi.advanceTimersByTime(500);
      });
      // The next attempt is under way: the wait goes on, with no pause of its own.
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(2);
      expect(sketches()).toHaveLength(1);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops waiting for a first frame at the deadline and releases the player', () => {
    vi.useFakeTimers();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(1);

    renderer.act(() => {
      vi.advanceTimersByTime(MEDIA_DISPLAY_DEADLINE_MS);
    });

    expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
    expect(posterOpacity(tree)).toBe(1);
    expect(findRetry(tree)).toHaveLength(1);
    renderer.act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(videoState.player.release).toHaveBeenCalledTimes(1);

    renderer.act(() => findRetry(tree)[0].props.onPress());
    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(2);
    renderer.act(() => tree.unmount());
    vi.useRealTimers();
  });

  it('does not count time in the background against the first frame', () => {
    vi.useFakeTimers();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });

    setAppState('background');
    renderer.act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(findRetry(tree)).toHaveLength(0);

    setAppState('active');
    renderer.act(() => {
      vi.advanceTimersByTime(MEDIA_DISPLAY_DEADLINE_MS);
    });
    expect(findRetry(tree)).toHaveLength(1);

    renderer.act(() => tree.unmount());
    vi.useRealTimers();
  });

  // Both platforms pause a playing clip as the app leaves (expo-video's
  // VideoManager.onAppBackgrounded) and start none again when it returns: on
  // the owner's iPhone the shelf clip on top of Home sat on one frame after
  // every return to the app (2026-10-27).
  it('asks its player to play again when the app comes back while it still holds the slot', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    const plays = videoState.player.play.mock.calls.length;

    setAppState('background');
    expect(videoState.player.play).toHaveBeenCalledTimes(plays);
    setAppState('active');
    expect(videoState.player.play).toHaveBeenCalledTimes(plays + 1);
    renderer.act(() => tree.unmount());
  });

  it('leaves alone a tile that lost the slot while the app was away', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    setAppState('background');
    renderer.act(() => tree.update(<FeedVideoPreview {...posterProps} active={false} prepared />));
    const plays = videoState.player.play.mock.calls.length;
    setAppState('active');
    expect(videoState.player.play).toHaveBeenCalledTimes(plays);
    renderer.act(() => tree.unmount());
  });

  it('starts a tile given the slot while the app is away when it comes back, not behind the launcher', () => {
    setAppState('background');
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    expect(videoState.player.play).not.toHaveBeenCalled();
    setAppState('active');
    expect(videoState.player.play).toHaveBeenCalledTimes(1);
    renderer.act(() => tree.unmount());
  });

  it('withdraws a start still waiting for motion when the app leaves: time away is not start-up time', () => {
    clearPlaybackMetricsForTests();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    setAppState('background');
    setAppState('active');
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    expect(readPlaybackMetrics().buckets.reduce((sum, bucket) => sum + bucket.starts, 0)).toBe(0);
    renderer.act(() => tree.unmount());
    clearPlaybackMetricsForTests();
  });

  it('asks nothing of a player that already plays, as after iOS\'s inactive', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    const plays = videoState.player.play.mock.calls.length;
    videoState.player.playing = true;
    setAppState('inactive');
    expect(videoState.player.pause).not.toHaveBeenCalled();
    setAppState('active');
    expect(videoState.player.play).toHaveBeenCalledTimes(plays);
    renderer.act(() => tree.unmount());
  });

  // Android pauses the player of every view as the activity pauses (expo-video's
  // PictureInPictureManager.onAppBackgrounded), but JS hears that only once its
  // thread is free. Home pressed while Home was still electing the shelf tile:
  // the election's play() reached the player after that pause, and the clip ran
  // muted behind the launcher once its data came (Pixel 9a emulator, 2026-10-27).
  it('takes back on Android a start sent as the app was leaving, and plays again when it comes back', () => {
    platform.OS = 'android';
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    // The election's play(), sent before JS heard the app go: the clip plays behind the launcher.
    expect(videoState.player.play).toHaveBeenCalledTimes(1);
    expect(videoState.player.pause).not.toHaveBeenCalled();
    videoState.player.playing = true;

    setAppState('background');
    expect(videoState.player.pause).toHaveBeenCalledTimes(1);
    // The leave's own pause, not a new player's teardown.
    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);

    // Back before that pause has reached the player, which still says it plays.
    setAppState('active');
    expect(videoState.player.play).toHaveBeenCalledTimes(2);
    renderer.act(() => tree.unmount());
  });

  it('leaves a player out on loan to the reel alone as the app leaves, on Android', () => {
    platform.OS = 'android';
    const { tree, offer } = mountLendingTile();
    // Its own, the tile pauses it on the way out.
    setAppState('background');
    setAppState('active');
    expect(videoState.player.pause).toHaveBeenCalledTimes(1);

    lendVideoPlayer(offer.player, offer.reattach);
    setAppState('background');
    expect(videoState.player.pause).toHaveBeenCalledTimes(1);
    renderer.act(() => tree.unmount());
  });

  it('leaves a player out on loan to the reel, and plays it once the loan ends with the tile still holding the slot', () => {
    const { tree, offer: lent } = mountLendingTile();
    lendVideoPlayer(lent.player, lent.reattach);
    const plays = videoState.player.play.mock.calls.length;
    // The reader leaves mid-flight and comes back: the reel decides while it has the player.
    setAppState('background');
    setAppState('active');
    expect(videoState.player.play).toHaveBeenCalledTimes(plays);
    // The flight turns round and the player comes back to the tile, paused by the trip.
    renderer.act(() => returnVideoPlayer(lent.player));
    expect(videoState.player.play).toHaveBeenCalledTimes(plays + 1);
    renderer.act(() => tree.unmount());
  });

  it('offers no retry on a tile that is not playing', () => {
    videoState.player.status = 'error';
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} />);
    });

    expect(findRetry(tree)).toHaveLength(0);
    renderer.act(() => tree.unmount());
  });

  it('prepares a paused player that draws its first frame before activation', () => {
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared />);
    });

    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(videoState.player.play).not.toHaveBeenCalled();
    // Waiting, it buffers as far ahead as a playing tile, so starting it later
    // changes nothing about it but whether it plays.
    expect(videoState.player.bufferOptions).toEqual({ preferredForwardBufferDuration: 8 });
    expect(posterOpacity(tree!)).toBe(1);

    renderer.act(() => {
      tree!.root.findByType('video-view' as never).props.onFirstFrameRender();
    });
    // The paused first frame takes over from the poster, which is that frame.
    expect(posterOpacity(tree!)).toBe(0);
    expect(tree!.root.findAll((node) => String(node.type) === 'activity-indicator')).toHaveLength(0);
  });

  it('activates a prepared tile by resuming its player, and keeps it when playback moves on', () => {
    vi.useFakeTimers();
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared />);
    });
    renderer.act(() => {
      tree!.root.findByType('video-view' as never).props.onFirstFrameRender();
    });

    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active />);
    });
    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(videoState.player.play).toHaveBeenCalledTimes(1);
    expect(videoState.player.bufferOptions).toEqual({ preferredForwardBufferDuration: 8 });
    expect(posterOpacity(tree!)).toBe(0);

    // Playback moves to the next card; this one stays prepared, paused on its frame.
    videoState.player.pause.mockClear();
    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active={false} prepared />);
    });
    renderer.act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(videoState.player.pause).toHaveBeenCalledTimes(1);
    expect(videoState.player.release).not.toHaveBeenCalled();
    expect(posterOpacity(tree!)).toBe(0);

    // Scrolling back resumes that same player instead of loading a new one.
    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active />);
    });
    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(videoState.player.play).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('sets the buffer target once and leaves it alone through every handoff', () => {
    // On iOS a buffer change is a synchronous media-server call that the main
    // thread can end up waiting on; changing it at each handoff froze scrolling
    // for 40–80ms (see FEED_PREVIEW_FORWARD_BUFFER_SECONDS).
    const writes: unknown[] = [];
    let stored = videoState.player.bufferOptions;
    Object.defineProperty(videoState.player, 'bufferOptions', {
      configurable: true,
      get: () => stored,
      set: (value) => {
        writes.push(value);
        stored = value;
      },
    });
    vi.useFakeTimers();
    try {
      let tree: renderer.ReactTestRenderer | undefined;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared />);
      });
      renderer.act(() => {
        tree!.root.findByType('video-view' as never).props.onFirstFrameRender();
      });
      for (const active of [true, false, true, false]) {
        renderer.act(() => {
          tree!.update(<FeedVideoPreview {...posterProps} active={active} prepared={!active} />);
        });
      }

      expect(videoState.player.play).toHaveBeenCalledTimes(2);
      expect(writes).toEqual([{ preferredForwardBufferDuration: 8 }]);
    } finally {
      vi.useRealTimers();
      Object.defineProperty(videoState.player, 'bufferOptions', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: stored,
      });
    }
  });

  it('releases a prepared player that leaves the window, and a new one redraws before the poster lifts', () => {
    vi.useFakeTimers();
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared />);
    });
    renderer.act(() => {
      tree!.root.findByType('video-view' as never).props.onFirstFrameRender();
    });
    expect(posterOpacity(tree!)).toBe(0);

    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active={false} />);
    });
    expect(tree!.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);
    expect(posterOpacity(tree!)).toBe(1);
    renderer.act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(videoState.player.release).toHaveBeenCalledTimes(1);

    // The same stream again: the released player's frame must not lift the
    // poster over a new player that has not drawn anything yet.
    renderer.act(() => {
      tree!.update(<FeedVideoPreview {...posterProps} active={false} prepared />);
    });
    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(2);
    expect(posterOpacity(tree!)).toBe(1);
    vi.useRealTimers();
  });

  it('does not dim an activating tile, and draws the pencil only for a slow start', () => {
    vi.useFakeTimers();
    let tree: renderer.ReactTestRenderer | undefined;
    const spinners = () => tree!.root.findAll((node) => String(node.type) === 'activity-indicator');
    const sketches = () => tree!.root.findAllByType(MediaLoadingSketch);

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
    });
    // The poster is on screen: what is left to wait for is the clip.
    renderer.act(() => tree!.root.findAll((node) => String(node.type) === 'image')[0].props.onDisplay());
    // A normal start is the poster and then motion, with nothing flashed between.
    expect(sketches()).toHaveLength(0);
    expect(posterOpacity(tree!)).toBe(1);

    renderer.act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(sketches()).toHaveLength(0);
    renderer.act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(sketches()).toHaveLength(1);
    expect(spinners()).toHaveLength(0);

    renderer.act(() => {
      tree!.root.findByType('video-view' as never).props.onFirstFrameRender();
    });
    expect(sketches()).toHaveLength(0);
    vi.useRealTimers();
  });

  it('keeps the small spinner for a slow start where the tile turns the pencil off', () => {
    vi.useFakeTimers();
    let tree: renderer.ReactTestRenderer | undefined;
    const spinners = () => tree!.root.findAll((node) => String(node.type) === 'activity-indicator');

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active loadingSketch={false} />);
    });
    renderer.act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(spinners()).toHaveLength(1);
    expect(tree!.root.findAllByType(MediaLoadingSketch)).toHaveLength(0);
    vi.useRealTimers();
  });

  it('never shows the slow-start spinner on a prepared tile that is not playing', () => {
    vi.useFakeTimers();
    let tree: renderer.ReactTestRenderer | undefined;

    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared />);
    });
    renderer.act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(tree!.root.findAll((node) => String(node.type) === 'activity-indicator')).toHaveLength(0);
    vi.useRealTimers();
  });

  it('reports a drawn player as ready and withdraws it on unmount', () => {
    const onReadyChange = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared onReadyChange={onReadyChange} />);
    });
    // Mounted paused without a frame: starting it would still be a load.
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    expect(onReadyChange).toHaveBeenLastCalledWith(true);
    onReadyChange.mockClear();
    renderer.act(() => tree.unmount());
    expect(onReadyChange).toHaveBeenCalledTimes(1);
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
  });

  it('withdraws readiness when playback fails after the first frame', () => {
    const onReadyChange = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...posterProps} active onReadyChange={onReadyChange} />);
    });
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    expect(onReadyChange).toHaveBeenLastCalledWith(true);
    emitStatus({ status: 'error' });
    expect(onReadyChange).toHaveBeenLastCalledWith(false);
    // Tried again by itself before Retry is offered.
    expect(findRetry(tree)).toHaveLength(0);
    renderer.act(() => tree.unmount());
  });

  it('tells its owner when an attempt fails, by an error or at the deadline, and offers no Retry where told not to', () => {
    vi.useFakeTimers();
    try {
      const onPlaybackFailed = vi.fn();
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active retryable={false} onPlaybackFailed={onPlaybackFailed} />);
      });
      expect(onPlaybackFailed).not.toHaveBeenCalled();
      renderer.act(() => {
        vi.advanceTimersByTime(MEDIA_DISPLAY_DEADLINE_MS);
      });
      expect(onPlaybackFailed).toHaveBeenCalledOnce();
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => tree.unmount());

      videoState.player.status = 'error';
      const onEarlyError = vi.fn();
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active retryable={false} onPlaybackFailed={onEarlyError} />);
      });
      // Not while the tile still tries again by itself: the slot stays with it.
      renderer.act(() => {
        vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS);
      });
      expect(onEarlyError).not.toHaveBeenCalled();
      // Each attempt it makes by itself fails the same way.
      for (const delay of AUTOMATIC_VIDEO_RETRY_DELAYS_MS) {
        renderer.act(() => {
          vi.advanceTimersByTime(delay);
        });
        renderer.act(() => {
          vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS);
        });
      }
      expect(onEarlyError).toHaveBeenCalledOnce();
      expect(findRetry(tree)).toHaveLength(0);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('files its starts in the fleet metrics under the surface it is given, and none when told to leave them out', () => {
    for (const [metricsSurface, starts] of [['feed', 1], [null, 0]] as const) {
      clearPlaybackMetricsForTests();
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active metricsSurface={metricsSurface} />);
      });
      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
      expect(readPlaybackMetrics().buckets.reduce((sum, bucket) => sum + bucket.starts, 0)).toBe(starts);
      renderer.act(() => tree.unmount());
    }
    clearPlaybackMetricsForTests();
  });

  it('times a start an attempt of its own recovered from the first ask, and files the failure by its cause', () => {
    vi.useFakeTimers();
    try {
      clearPlaybackMetricsForTests();
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      renderer.act(() => {
        vi.advanceTimersByTime(4_900);
      });
      emitStatus({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });
      renderer.act(() => {
        vi.advanceTimersByTime(500 + 1_000);
      });
      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());

      const [bucket] = readPlaybackMetrics().buckets;
      expect(bucket).toEqual(expect.objectContaining({ surface: 'feed', kind: 'cold', starts: 1, startTotalMs: 6_400 }));
      expect(bucket.failures).toEqual({ timeout: 1, network: 0, response: 0, deadline: 0, other: 0, recovered: 1, shown: 0 });
      renderer.act(() => tree.unmount());
    } finally {
      clearPlaybackMetricsForTests();
      vi.useRealTimers();
    }
  });

  it('files a load stopped at the deadline as shown at once, with no attempt of its own after it', () => {
    vi.useFakeTimers();
    try {
      clearPlaybackMetricsForTests();
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active />);
      });
      renderer.act(() => {
        vi.advanceTimersByTime(MEDIA_DISPLAY_DEADLINE_MS);
      });
      expect(findRetry(tree)).toHaveLength(1);
      const [bucket] = readPlaybackMetrics().buckets;
      expect(bucket.starts).toBe(0);
      expect(bucket.failures).toEqual(expect.objectContaining({ deadline: 1, shown: 1, recovered: 0 }));
      renderer.act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    } finally {
      clearPlaybackMetricsForTests();
      vi.useRealTimers();
    }
  });

  // Review findings, 2026-12-04: a tile waiting to try again still lent its
  // dead player to the reel; a tile let go of mid-retry told its owner it had
  // given up; a give-up was filed as shown though nobody could see it; and a
  // failure while the player was on loan was told by the tile and the reel.
  it('lends the reel no player that failed while its next attempt is on its way', () => {
    vi.useFakeTimers();
    try {
      const { tree, offer } = mountLendingTile();
      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
      expect(offer.hasFrame()).toBe(true);

      emitStatus({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });
      // The poster is back over it, and that is what a tap now flies.
      expect(posterOpacity(tree)).toBe(1);
      expect(offer.hasFrame()).toBe(false);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves a failure on loan to the reel, and tells one that comes back failed as it comes back', () => {
    vi.useFakeTimers();
    try {
      clearPlaybackMetricsForTests();
      const { tree, offer } = mountLendingTile();
      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
      lendVideoPlayer(offer.player, offer.reattach);
      const failures = () => readPlaybackMetrics().buckets
        .reduce((sum, bucket) => sum + bucket.failures.timeout + bucket.failures.other, 0);

      emitStatus({ status: 'error', error: { message: 'Failed to load the player item: The request timed out.' } });
      expect(failures()).toBe(0);

      // The flight turns round: the reel never took it, so the tile tells it, and tries again.
      const created = videoState.createVideoPlayer.mock.calls.length;
      renderer.act(() => returnVideoPlayer(offer.player));
      const warm = readPlaybackMetrics().buckets.find((bucket) => bucket.kind === 'warm');
      expect(warm?.failures).toEqual(expect.objectContaining({ timeout: 1, shown: 0 }));
      renderer.act(() => {
        vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(created + 1);
      renderer.act(() => tree.unmount());
    } finally {
      clearPlaybackMetricsForTests();
      vi.useRealTimers();
    }
  });

  it('does not tell its owner of a failure it was let go of while trying again', () => {
    vi.useFakeTimers();
    try {
      const onPlaybackFailed = vi.fn();
      const shelfCard = (active: boolean) => (
        <FeedVideoPreview {...posterProps} active={active} retryable={false} onPlaybackFailed={onPlaybackFailed} />
      );
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(shelfCard(true));
      });
      emitStatus({ status: 'error', error: { message: 'Failed to load the player item: The network connection was lost.' } });
      // The shelf moves on before the next attempt starts.
      renderer.act(() => tree.update(shelfCard(false)));
      renderer.act(() => {
        vi.advanceTimersByTime(60_000);
      });

      expect(onPlaybackFailed).not.toHaveBeenCalled();
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('files a give-up as shown once its tile plays, not while it is only prepared', () => {
    vi.useFakeTimers();
    try {
      clearPlaybackMetricsForTests();
      const shown = () => readPlaybackMetrics().buckets.reduce((sum, bucket) => sum + bucket.failures.shown, 0);
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active={false} prepared />);
      });
      failUntilTheTileGivesUp();
      expect(shown()).toBe(0);

      // Its turn comes: the reader sees the poster and Retry.
      renderer.act(() => tree.update(<FeedVideoPreview {...posterProps} active prepared />));
      expect(findRetry(tree)).toHaveLength(1);
      expect(shown()).toBe(1);
      // Once per give-up.
      renderer.act(() => tree.update(<FeedVideoPreview {...posterProps} active={false} prepared />));
      renderer.act(() => tree.update(<FeedVideoPreview {...posterProps} active prepared />));
      expect(shown()).toBe(1);
      renderer.act(() => tree.unmount());
    } finally {
      clearPlaybackMetricsForTests();
      vi.useRealTimers();
    }
  });

  it('files nothing for a tile told to leave the metrics out, failures included', () => {
    vi.useFakeTimers();
    try {
      clearPlaybackMetricsForTests();
      let tree!: renderer.ReactTestRenderer;
      renderer.act(() => {
        tree = renderer.create(<FeedVideoPreview {...posterProps} active metricsSurface={null} />);
      });
      failUntilTheTileGivesUp();
      expect(readPlaybackMetrics().buckets).toHaveLength(0);
      renderer.act(() => tree.unmount());
    } finally {
      clearPlaybackMetricsForTests();
      vi.useRealTimers();
    }
  });

});

describe('FeedVideoPreview backdrop', () => {
  const props = {
    url: 'https://cdn.example.com/video.mp4',
    streamUrl: 'https://cdn.example.com/video.feed.abc.mp4',
    previewUrl: 'https://cdn.example.com/video-poster.jpg',
    previewThumbhash: 'thumbhash-value',
    active: true,
    height: 260,
    radius: 8,
    accent: '#d946ef',
  };

  function flatStyle(style: unknown): Record<string, unknown> {
    if (Array.isArray(style)) return Object.assign({}, ...style.map(flatStyle));
    return style && typeof style === 'object' ? (style as Record<string, unknown>) : {};
  }

  /** The plain black layer a playing contained video sits on. */
  function blackGrounds(tree: renderer.ReactTestRenderer) {
    return tree.root.findAll((node) => {
      if (String(node.type) !== 'view' || node.props.pointerEvents !== 'none') return false;
      const style = flatStyle(node.props.style);
      return style.position === 'absolute' && style.backgroundColor === mediaColors.mediaGround;
    });
  }

  it('sits a playing contained video on plain black, with no second copy of the poster', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...props} />);
    });

    const images = tree!.root.findAll((node) => String(node.type) === 'image');
    // Only the sharp poster: nothing drawn from the thumbhash or blurred behind it.
    expect(images).toHaveLength(1);
    expect(images[0].props.source).toMatchObject({ uri: 'https://cdn.example.com/video-poster.jpg' });
    expect(images.some((node) => node.props.blurRadius !== undefined)).toBe(false);
    expect(blackGrounds(tree!)).toHaveLength(1);
    renderer.act(() => tree!.unmount());
  });

  it('draws nothing behind a video set to videoBackdrop none', () => {
    let tree: renderer.ReactTestRenderer | undefined;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...props} videoBackdrop="none" videoContentFit="cover" />);
    });

    expect(blackGrounds(tree!)).toHaveLength(0);
    renderer.act(() => tree!.unmount());
  });
});

describe('FeedVideoPreview taking back the player of a reel closing into it', () => {
  const TILE = 'home-surface\u0000post-1';
  const stream = 'https://cdn.example.com/video.feed.abc.mp4';
  const props = {
    url: 'https://cdn.example.com/video.mp4',
    streamUrl: stream,
    lendableStreamUrl: stream,
    previewUrl: 'https://cdn.example.com/video-poster.jpg',
    height: 260,
    radius: 8,
    accent: '#d946ef',
    videoBackdrop: 'none' as const,
  };
  type TileProps = Partial<React.ComponentProps<typeof FeedVideoPreview>>;

  /** The tile's first player, lent to the reel and adopted by it: what a close hands back. */
  function reelPlayer() {
    const player = {
      addListener: vi.fn(() => ({ remove: vi.fn() })),
      play: vi.fn(),
      pause: vi.fn(),
      release: vi.fn(),
      loop: false,
      muted: false,
      volume: 1,
      timeUpdateEventInterval: 0.25,
      showNowPlayingNotification: false,
      staysActiveInBackground: false,
      bufferOptions: undefined as { preferredForwardBufferDuration?: number } | undefined,
      status: 'readyToPlay',
    };
    const asPlayer = player as unknown as Parameters<typeof lendVideoPlayer>[0];
    lendVideoPlayer(asPlayer, vi.fn());
    lenderUnmounting(asPlayer);
    adoptVideoPlayer(asPlayer);
    return { player, asPlayer };
  }

  function tile(extra: TileProps = {}) {
    return (
      <MediaZoomTileKeyContext.Provider value={TILE}>
        <FeedVideoPreview {...props} active {...extra} />
      </MediaZoomTileKeyContext.Provider>
    );
  }

  function renderTile(extra: TileProps = {}) {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(tile(extra));
    });
    return tree;
  }

  function posterOpacity(tree: renderer.ReactTestRenderer) {
    const [poster] = tree.root.findAll((node) => String(node.type) === 'image');
    const style = [poster.props.style].flat(2) as Array<Record<string, unknown> | undefined>;
    return style.reduce<number | undefined>(
      (found, entry) => (entry && 'opacity' in entry ? (entry.opacity as number) : found),
      undefined
    );
  }

  beforeEach(() => {
    focusState.focused = true;
    videoState.createVideoPlayer.mockClear();
    appState.currentState = 'active';
    appState.listeners = [];
  });

  afterEach(() => {
    resetVideoPlayerLoans();
    resetVideoPlayerFailures();
  });

  it('says it would take one back while it would hold a player of that stream', () => {
    focusState.focused = false;
    const tree = renderTile();
    expect(tileAcceptsVideoReturn(TILE, stream)).toBe(true);

    renderer.act(() => tree.update(tile({ active: false })));
    expect(tileAcceptsVideoReturn(TILE, stream)).toBe(false);
    renderer.act(() => tree.update(tile({ active: false, prepared: true })));
    expect(tileAcceptsVideoReturn(TILE, stream)).toBe(true);
    renderer.act(() => tree.unmount());
    expect(tileAcceptsVideoReturn(TILE, stream)).toBe(false);
  });

  it('carries on with the handed-back player under the closing reel: no new player and no poster', () => {
    // Under the reel the tile's screen has no focus, so it holds no player.
    focusState.focused = false;
    const tree = renderTile();
    expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);

    const { player, asPlayer } = reelPlayer();
    const drawn = vi.fn();
    renderer.act(() => {
      handBackVideoPlayer(asPlayer, TILE, stream);
      whenReturnedVideoDrawn(asPlayer, drawn);
    });

    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    const [video] = tree.root.findAll((node) => String(node.type) === 'video-view');
    expect(video.props.player).toBe(player);
    // Its clip is under way: the poster, the clip's first frame, stays down.
    expect(posterOpacity(tree)).toBe(0);
    // A silent, looping feed preview again. Whether it plays is still the
    // reel's say while the reel is up: a dismissal begun with a gesture hands
    // the player over as the gesture begins, and may yet be let go of.
    expect(player).toMatchObject({ muted: true, volume: 0, loop: true, timeUpdateEventInterval: 0 });
    // Its buffer is left as it is: on iOS a new target is applied to the item
    // playing, which stalled the main thread for 40–80 ms on the iPhone 16e
    // (lib/media-performance.ts), here at the end of the close (max review of
    // PR 1057, finding 13).
    expect(player.bufferOptions).toBeUndefined();
    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();

    // The closing reel lets go once the tile's own view has drawn it.
    expect(drawn).not.toHaveBeenCalled();
    renderer.act(() => video.props.onFirstFrameRender());
    expect(drawn).toHaveBeenCalledTimes(1);

    // The reel pops: the screen has focus again and keeps the very same
    // player, which is now the tile's to play.
    focusState.focused = true;
    renderer.act(() => {
      endVideoReturn(asPlayer);
    });
    renderer.act(() => tree.update(tile()));
    expect(isVideoReturnPending(TILE, stream)).toBe(false);
    const [after] = tree.root.findAll((node) => String(node.type) === 'video-view');
    expect(after.props.player).toBe(player);
    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    expect(player.play).toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
  });

  it('keeps its poster over a handed-back player that failed on its way, and tries again with its own', () => {
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const { player, asPlayer } = reelPlayer();
      player.status = 'error';
      renderer.act(() => {
        handBackVideoPlayer(asPlayer, TILE, stream);
      });
      const [video] = tree.root.findAll((node) => String(node.type) === 'video-view');
      expect(video.props.player).toBe(player);
      expect(posterOpacity(tree)).toBe(1);

      renderer.act(() => {
        vi.advanceTimersByTime(VIDEO_FAILURE_EVENT_WAIT_MS);
      });
      renderer.act(() => {
        vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  // A failed player's status does not stay `error` on iOS: a reel's player the
  // load deadline emptied reads `readyToPlay`, and taken back as healthy it
  // lifted the poster off a surface that never draws (re-review of PR 1038).
  it('keeps its poster over a handed-back player marked failed, whatever its status reads, and tries again with its own', () => {
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const { player, asPlayer } = reelPlayer();
      markVideoPlayerFailed(asPlayer, 'timeout');
      expect(player.status).toBe('readyToPlay');
      renderer.act(() => {
        handBackVideoPlayer(asPlayer, TILE, stream);
      });
      expect(posterOpacity(tree)).toBe(1);

      renderer.act(() => {
        vi.advanceTimersByTime(AUTOMATIC_VIDEO_RETRY_DELAYS_MS[0]);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('pauses a handed-back player in a tile that is only preparing, once the reel has gone', () => {
    focusState.focused = false;
    const tree = renderTile({ active: false, prepared: true });
    const { player, asPlayer } = reelPlayer();
    renderer.act(() => {
      handBackVideoPlayer(asPlayer, TILE, stream);
    });

    // Under the reel it carries on as the reel left it.
    expect(player.pause).not.toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();

    const [video] = tree.root.findAll((node) => String(node.type) === 'video-view');
    renderer.act(() => video.props.onFirstFrameRender());
    focusState.focused = true;
    renderer.act(() => {
      endVideoReturn(asPlayer);
    });
    renderer.act(() => tree.update(tile({ active: false, prepared: true })));
    expect(player.pause).toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
  });

  it('leaves a tile that does not lend this stream to build its own player', () => {
    const tree = renderTile({ lendableStreamUrl: null });
    const { asPlayer } = reelPlayer();
    renderer.act(() => {
      handBackVideoPlayer(asPlayer, TILE, stream);
    });

    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
    const [video] = tree.root.findAll((node) => String(node.type) === 'video-view');
    expect(video.props.player).toBe(videoState.player);
  });
});

// A clip over thirty seconds plays an eight-second teaser in a feed, another
// file than the reel's, so its tile lends nothing. It still takes the reel's
// own player back (owner, 2026-12-09: "this particular video is restarting
// itself"), and the whole clip carries on in the tile from the reel's frame.
describe('FeedVideoPreview on a long clip, taking the whole clip back from the reel', () => {
  const TILE = 'home-surface\u0000post-9';
  const teaser = 'https://cdn.example.com/video.teaser.abc.mp4';
  const whole = 'https://cdn.example.com/video.feed.abc.mp4';
  const props = {
    url: 'https://cdn.example.com/video.mp4',
    streamUrl: teaser,
    lendableStreamUrl: null,
    returnStreamUrl: whole,
    previewUrl: 'https://cdn.example.com/video-poster.jpg',
    height: 260,
    radius: 8,
    accent: '#d946ef',
    videoBackdrop: 'none' as const,
  };
  type TileProps = Partial<React.ComponentProps<typeof FeedVideoPreview>>;

  /** A player the reel built on the whole clip, some way into it: what its close hands back. */
  function reelOwnPlayer(currentTime = 12) {
    const listeners = new Map<string, () => void>();
    const player = {
      addListener: vi.fn((name: string, listener: () => void) => {
        listeners.set(name, listener);
        return { remove: vi.fn(() => { if (listeners.get(name) === listener) listeners.delete(name); }) };
      }),
      play: vi.fn(),
      pause: vi.fn(),
      release: vi.fn(),
      loop: true,
      muted: false,
      volume: 1,
      timeUpdateEventInterval: 0.25,
      showNowPlayingNotification: false,
      staysActiveInBackground: false,
      bufferOptions: undefined as { preferredForwardBufferDuration?: number } | undefined,
      status: 'readyToPlay',
      currentTime,
    };
    const asPlayer = player as unknown as Parameters<typeof lendVideoPlayer>[0];
    ownViewerVideoPlayer(asPlayer);
    return { player, asPlayer, listeners };
  }

  let offered: MediaZoomVideoOffer | null = null;
  const offerVideo = (next: MediaZoomVideoOffer) => {
    offered = next;
    return () => {
      if (offered === next) offered = null;
    };
  };

  function tile(extra: TileProps = {}) {
    return (
      <MediaZoomVideoOfferContext.Provider value={offerVideo}>
        <MediaZoomTileKeyContext.Provider value={TILE}>
          <FeedVideoPreview {...props} active {...extra} />
        </MediaZoomTileKeyContext.Provider>
      </MediaZoomVideoOfferContext.Provider>
    );
  }

  function renderTile(extra: TileProps = {}) {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(tile(extra));
    });
    return tree;
  }

  function posterOpacity(tree: renderer.ReactTestRenderer) {
    const [poster] = tree.root.findAll((node) => String(node.type) === 'image');
    const style = [poster.props.style].flat(2) as Array<Record<string, unknown> | undefined>;
    return style.reduce<number | undefined>(
      (found, entry) => (entry && 'opacity' in entry ? (entry.opacity as number) : found),
      undefined
    );
  }

  /** The reel closes into the tile and goes: the tile holds the reel's player, on its own screen again. */
  function closeInto(tree: renderer.ReactTestRenderer, currentTime = 12) {
    const reel = reelOwnPlayer(currentTime);
    renderer.act(() => {
      handBackVideoPlayer(reel.asPlayer, TILE, whole);
    });
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    focusState.focused = true;
    renderer.act(() => {
      endVideoReturn(reel.asPlayer);
    });
    renderer.act(() => tree.update(tile()));
    return reel;
  }

  beforeEach(() => {
    focusState.focused = true;
    offered = null;
    videoState.createVideoPlayer.mockClear();
    videoState.player.play.mockClear();
    videoState.player.pause.mockClear();
    videoState.player.release.mockClear();
    appState.currentState = 'active';
    appState.listeners = [];
  });

  afterEach(() => {
    resetVideoPlayerLoans();
    resetVideoPlayerFailures();
  });

  it('says it would take the reel\'s file back while it would hold a player, and its teaser never', () => {
    focusState.focused = false;
    const tree = renderTile();
    expect(tileAcceptsVideoReturn(TILE, whole)).toBe(true);
    expect(tileAcceptsVideoReturn(TILE, teaser)).toBe(false);

    renderer.act(() => tree.update(tile({ active: false })));
    expect(tileAcceptsVideoReturn(TILE, whole)).toBe(false);
    renderer.act(() => tree.update(tile({ active: false, prepared: true })));
    expect(tileAcceptsVideoReturn(TILE, whole)).toBe(true);
    renderer.act(() => tree.unmount());
    expect(tileAcceptsVideoReturn(TILE, whole)).toBe(false);
  });

  it('offers its teaser to no reel: the reel plays another file', () => {
    const tree = renderTile();
    renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
    expect(offered).toBeNull();
    renderer.act(() => tree.unmount());
  });

  it('carries on with the reel\'s player on the whole clip: no new player, no poster, and it is the reel\'s to open again', () => {
    // Under the reel the tile's screen has no focus, and its teaser's player is gone.
    focusState.focused = false;
    const tree = renderTile();
    expect(tree.root.findAll((node) => String(node.type) === 'video-view')).toHaveLength(0);

    const { player, asPlayer } = reelOwnPlayer();
    const drawn = vi.fn();
    renderer.act(() => {
      handBackVideoPlayer(asPlayer, TILE, whole);
      whenReturnedVideoDrawn(asPlayer, drawn);
    });

    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    const [video] = tree.root.findAll((node) => String(node.type) === 'video-view');
    expect(video.props.player).toBe(player);
    expect(posterOpacity(tree)).toBe(0);
    expect(player).toMatchObject({ muted: true, volume: 0, timeUpdateEventInterval: 0 });
    expect(player.play).not.toHaveBeenCalled();
    expect(player.pause).not.toHaveBeenCalled();

    renderer.act(() => video.props.onFirstFrameRender());
    expect(drawn).toHaveBeenCalledTimes(1);

    focusState.focused = true;
    renderer.act(() => {
      endVideoReturn(asPlayer);
    });
    renderer.act(() => tree.update(tile()));
    expect(isVideoReturnPending(TILE, whole)).toBe(false);
    expect(tree.root.findByType('video-view' as never).props.player).toBe(player);
    expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
    expect(player.play).toHaveBeenCalled();
    expect(player.release).not.toHaveBeenCalled();
    // Tapped again, the tile lends this player under the reel's file, and the
    // reel carries on with it as it does with a short clip's.
    expect(offered).toMatchObject({ player, url: whole });
    expect(offered!.hasFrame()).toBe(true);
    renderer.act(() => tree.unmount());
  });

  it('goes back to its teaser when the whole clip ends: a long file never loops in a feed', () => {
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const { player, listeners } = closeInto(tree);
      expect(videoState.createVideoPlayer).not.toHaveBeenCalled();

      renderer.act(() => listeners.get('playToEnd')!());

      // The reel's player is let go as any tile's is, and the teaser's is built.
      expect(player.pause).toHaveBeenCalled();
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      expect(videoState.createVideoPlayer.mock.calls[0][0]).toMatchObject({ uri: teaser });
      expect(tree.root.findByType('video-view' as never).props.player).toBe(videoState.player);
      // The poster, the clip's first frame, until the teaser has drawn.
      expect(posterOpacity(tree)).toBe(1);
      expect(offered).toBeNull();
      renderer.act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(player.release).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not end the carry when the clip ends during the hand-back, where the reel may still take it back', () => {
    // Review of PR 1057, F4: an interactive close held under the finger while
    // the clip played to its end. The tile dropped the reel's player, the
    // finger let go back into the reel, and the reel was given a released one.
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const reel = reelOwnPlayer(37);
      renderer.act(() => {
        handBackVideoPlayer(reel.asPlayer, TILE, whole);
      });
      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
      expect(tree.root.findByType('video-view' as never).props.player).toBe(reel.player);

      // The clip reaches its end while the close is still under the finger.
      renderer.act(() => reel.listeners.get('playToEnd')?.());
      renderer.act(() => {
        vi.advanceTimersByTime(500);
      });

      expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
      expect(tree.root.findByType('video-view' as never).props.player).toBe(reel.player);
      expect(reel.player.release).not.toHaveBeenCalled();

      // Let go back into the reel: it takes its player back alive.
      let reclaimed = false;
      renderer.act(() => {
        reclaimed = reclaimVideoPlayer(reel.asPlayer);
      });
      renderer.act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(reclaimed).toBe(true);
      expect(reel.player.release).not.toHaveBeenCalled();
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes back to its teaser after thirty seconds of the whole clip', () => {
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const { player } = closeInto(tree, 12);

      player.currentTime = 41.5;
      renderer.act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(tree.root.findByType('video-view' as never).props.player).toBe(player);
      expect(videoState.createVideoPlayer).not.toHaveBeenCalled();

      player.currentTime = 42.2;
      renderer.act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      expect(tree.root.findByType('video-view' as never).props.player).toBe(videoState.player);
      expect(player.pause).toHaveBeenCalled();
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  // Opened again inside its thirty seconds and closed again: the tile's layer
  // went with its screen's focus, so the second hand-back is a new layer's, and
  // counts from the frame the second reel left.
  it('gives a clip a second reel hands back thirty seconds of its own', () => {
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const { player, asPlayer } = closeInto(tree, 12);
      const lent = offered!;

      renderer.act(() => {
        expect(lendVideoPlayer(asPlayer, lent.reattach)).toBe(true);
        expect(adoptVideoPlayer(asPlayer)).toBe(true);
      });
      focusState.focused = false;
      renderer.act(() => tree.update(tile()));
      expect(player.release).not.toHaveBeenCalled();

      player.currentTime = 50;
      renderer.act(() => {
        handBackVideoPlayer(asPlayer, TILE, whole);
      });
      renderer.act(() => tree.root.findByType('video-view' as never).props.onFirstFrameRender());
      focusState.focused = true;
      renderer.act(() => {
        endVideoReturn(asPlayer);
      });
      renderer.act(() => tree.update(tile()));
      expect(tree.root.findByType('video-view' as never).props.player).toBe(player);

      player.currentTime = 55;
      renderer.act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(tree.root.findByType('video-view' as never).props.player).toBe(player);
      expect(videoState.createVideoPlayer).not.toHaveBeenCalled();

      player.currentTime = 80.5;
      renderer.act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
      expect(videoState.createVideoPlayer.mock.calls[0][0]).toMatchObject({ uri: teaser });
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });

  it('counts nothing against a clip it holds paused, only prepared', () => {
    vi.useFakeTimers();
    try {
      focusState.focused = false;
      const tree = renderTile();
      const { player } = closeInto(tree, 12);
      renderer.act(() => tree.update(tile({ active: false, prepared: true })));
      player.currentTime = 80;
      renderer.act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(tree.root.findByType('video-view' as never).props.player).toBe(player);
      expect(videoState.createVideoPlayer).not.toHaveBeenCalled();
      renderer.act(() => tree.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});

// Feed ranking v4, §4: Home reports how far its inline clips play. A tile asked
// for its time samples it only while it plays, at the reel's interval.
describe('FeedVideoPreview playback time', () => {
  const props = {
    url: 'https://cdn.example.com/video.mp4',
    streamUrl: 'https://cdn.example.com/video.feed.abc.mp4',
    previewUrl: 'https://cdn.example.com/video-poster.jpg',
    height: 260,
    radius: 8,
    accent: '#d946ef',
  };
  type MockPlayer = typeof videoState.player & { timeUpdateEventInterval?: number; duration?: number };
  const player = () => videoState.player as MockPlayer;

  function timeListeners() {
    return (videoState.player.addListener.mock.calls as unknown as Array<[string, (event: { currentTime: number }) => void]>)
      .filter(([event]) => event === 'timeUpdate')
      .map(([, listener]) => listener);
  }

  beforeEach(() => {
    focusState.focused = true;
    videoState.player.addListener.mockClear();
    videoState.createVideoPlayer.mockClear();
    delete player().timeUpdateEventInterval;
    delete player().duration;
    appState.currentState = 'active';
    appState.listeners = [];
  });

  afterEach(() => {
    resetVideoPlayerLoans();
    resetVideoPlayerFailures();
  });

  it('samples its time while it plays, and stops when it no longer does', () => {
    const onPlaybackTime = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...props} active onPlaybackTime={onPlaybackTime} />);
    });

    expect(player().timeUpdateEventInterval).toBe(0.25);
    const [listener] = timeListeners();
    expect(listener).toBeDefined();
    player().duration = 12;
    listener({ currentTime: 3 });
    expect(onPlaybackTime).toHaveBeenCalledWith(3, 12);

    // Prepared, not playing: the player keeps its frame and goes quiet.
    const events = videoState.player.addListener.mock.calls as unknown as Array<[string]>;
    const removals = videoState.player.addListener.mock.results
      .filter((_result, index) => events[index][0] === 'timeUpdate')
      .map((result) => (result.value as { remove: ReturnType<typeof vi.fn> }).remove);
    renderer.act(() => tree.update(<FeedVideoPreview {...props} active={false} prepared onPlaybackTime={onPlaybackTime} />));
    expect(removals[0]).toHaveBeenCalledTimes(1);
    expect(player().timeUpdateEventInterval).toBe(0);
    renderer.act(() => tree.unmount());
  });

  it('reports no time where no one asked for it', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...props} active />);
    });

    expect(timeListeners()).toHaveLength(0);
    expect(player().timeUpdateEventInterval).toBeUndefined();
    renderer.act(() => tree.unmount());
  });

  it('samples nothing while only prepared', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...props} active={false} prepared onPlaybackTime={vi.fn()} />);
    });

    expect(videoState.createVideoPlayer).toHaveBeenCalledTimes(1);
    expect(timeListeners()).toHaveLength(0);
    renderer.act(() => tree.unmount());
  });

  it('leaves the time to the reel its player went to', () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => {
      tree = renderer.create(<FeedVideoPreview {...props} active onPlaybackTime={vi.fn()} />);
    });
    // Lent to the reel a tap opened, which reads the time itself.
    lendVideoPlayer(videoState.player as unknown as Parameters<typeof lendVideoPlayer>[0], vi.fn());
    player().timeUpdateEventInterval = 0.25;

    renderer.act(() => tree.update(<FeedVideoPreview {...props} active={false} onPlaybackTime={vi.fn()} />));
    expect(player().timeUpdateEventInterval).toBe(0.25);
    renderer.act(() => tree.unmount());
  });
});
