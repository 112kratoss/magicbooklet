import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { isFeedSoundMuted, setFeedSoundMuted, useFeedSoundMuted } from '@/components/inline-video/feed-sound';

describe('the feed’s sound choice', () => {
  afterEach(() => {
    setFeedSoundMuted(true);
  });

  it('starts muted, as a page does when it opens', () => {
    expect(isFeedSoundMuted()).toBe(true);
    const { result } = renderHook(() => useFeedSoundMuted());
    expect(result.current).toBe(true);
  });

  it('is one choice: every reader hears a change, and only a real one', () => {
    let renders = 0;
    const first = renderHook(() => {
      renders += 1;
      return useFeedSoundMuted();
    });
    const second = renderHook(() => useFeedSoundMuted());
    const rendersBefore = renders;

    act(() => setFeedSoundMuted(false));
    expect(first.result.current).toBe(false);
    expect(second.result.current).toBe(false);
    expect(renders).toBe(rendersBefore + 1);

    // Saying the same again changes nothing, so nothing draws again.
    act(() => setFeedSoundMuted(false));
    expect(renders).toBe(rendersBefore + 1);

    act(() => setFeedSoundMuted(true));
    expect(first.result.current).toBe(true);
    expect(second.result.current).toBe(true);
  });

  it('leaves out a reader that draws no player: it reads muted and is not drawn again on a change', () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useFeedSoundMuted(false);
    });
    const rendersBefore = renders;
    act(() => setFeedSoundMuted(false));
    expect(result.current).toBe(true);
    expect(renders).toBe(rendersBefore);
  });
});
