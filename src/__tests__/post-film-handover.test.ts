import { afterEach, describe, expect, it, vi } from 'vitest';

import { handOverFilm, takeHandedFilm } from '@/lib/post-film-handover';

// The film the video editor made, on its way to the page that posts it.
describe('a film taken to the post page', () => {
  const film = { file: new File(['film'], 'Rooftop.mp4', { type: 'video/mp4' }), title: 'Rooftop' };
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is taken once, and is there for both mounts of React’s own check', () => {
    vi.useFakeTimers();
    expect(takeHandedFilm()).toBeNull();
    handOverFilm(film);
    expect(takeHandedFilm()).toBe(film);
    expect(takeHandedFilm()).toBe(film);
    vi.runAllTimers();
    expect(takeHandedFilm()).toBeNull();
  });

  it('gives way to a newer one, which taking the older does not let go of', () => {
    vi.useFakeTimers();
    const newer = { ...film, title: 'Rooftop, again' };
    handOverFilm(film);
    takeHandedFilm();
    handOverFilm(newer);
    vi.runAllTimers();
    expect(takeHandedFilm()).toBe(newer);
    vi.runAllTimers();
  });
});
