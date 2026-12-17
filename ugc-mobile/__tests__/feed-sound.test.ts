import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  feedClipCarriesSound,
  useFeedSoundMuted,
  isFeedSoundMuted,
  resetFeedSoundForTests,
  setFeedSoundMuted,
  toggleFeedSoundMuted,
} from '../lib/feed-sound';
import type { ShowcaseMediaItem } from '../lib/types';

function video(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'm1',
    url: 'https://cdn.example.com/clip.mp4',
    mediaKind: 'video',
    feedStreamUrl: 'https://cdn.example.com/clip.720p.mp4',
    teaserUrl: 'https://cdn.example.com/clip.teaser.mp4',
    ...overrides,
  } as ShowcaseMediaItem;
}

describe('Home feed sound (owner, 2026-12-17)', () => {
  afterEach(() => resetFeedSoundForTests());

  it('opens muted, and one choice holds for every clip after it', () => {
    expect(isFeedSoundMuted()).toBe(true);
    toggleFeedSoundMuted();
    expect(isFeedSoundMuted()).toBe(false);
    toggleFeedSoundMuted();
    expect(isFeedSoundMuted()).toBe(true);
  });

  it('tells its readers of a change, and only of a change', () => {
    const listener = vi.fn();
    function Reader() {
      listener(useFeedSoundMuted());
      return null;
    }
    renderer.act(() => {
      renderer.create(React.createElement(Reader));
    });
    expect(listener).toHaveBeenLastCalledWith(true);
    renderer.act(() => setFeedSoundMuted(false));
    expect(listener).toHaveBeenLastCalledWith(false);
    const calls = listener.mock.calls.length;
    renderer.act(() => setFeedSoundMuted(false));
    expect(listener).toHaveBeenCalledTimes(calls);
  });

  it('offers sound for a lone clip streamed as itself', () => {
    expect(feedClipCarriesSound([video()])).toBe(true);
    // A short clip the server streams whole, with no teaser cut.
    expect(feedClipCarriesSound([video({ teaserUrl: null })])).toBe(true);
  });

  it('offers none for a teaser, which is cut without its audio, nor for a poster-only clip', () => {
    expect(feedClipCarriesSound([video({ feedStreamUrl: 'https://cdn.example.com/clip.teaser.mp4' })])).toBe(false);
    expect(feedClipCarriesSound([video({
      feedStreamUrl: undefined,
      preview: { feedStreamUrl: 'https://cdn.example.com/t.mp4', teaserUrl: 'https://cdn.example.com/t.mp4' },
    } as Partial<ShowcaseMediaItem>)])).toBe(false);
    expect(feedClipCarriesSound([video({ feedStreamUrl: null })])).toBe(false);
  });

  it('offers none for a picture, a carousel or a clip that is gone', () => {
    expect(feedClipCarriesSound([video({ mediaKind: 'image' })])).toBe(false);
    expect(feedClipCarriesSound([video(), video({ id: 'm2' })])).toBe(false);
    expect(feedClipCarriesSound([video({ sourceUnavailableAt: '2026-12-01T00:00:00Z' })])).toBe(false);
    expect(feedClipCarriesSound([])).toBe(false);
  });
});
