import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handOverFilm, takeHandedFilm } from '@/lib/post-film-handover';

// The film the video editor made, on its way to the page that posts it.
describe('a film taken to the post page', () => {
  const film = { file: new File(['film'], 'Rooftop.mp4', { type: 'video/mp4' }), title: 'Rooftop' };
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('is taken once, and is there for both mounts of React’s own check', () => {
    const name = handOverFilm(film, 'ana');
    expect(takeHandedFilm(name, 'ana')).toBe(film);
    expect(takeHandedFilm(name, 'ana')).toBe(film);
    vi.advanceTimersByTime(1);
    expect(takeHandedFilm(name, 'ana')).toBe('lost');
  });

  it('is for the page it was sent to, and not for the next post its creator writes', () => {
    const name = handOverFilm(film, 'ana');
    expect(takeHandedFilm(null, 'ana')).toBeNull();
    expect(takeHandedFilm(undefined, 'ana')).toBeNull();
    expect(takeHandedFilm('another', 'ana')).toBe('lost');
    expect(takeHandedFilm(name, 'ana')).toBe(film);
  });

  it('is nobody else’s who signs in meanwhile', () => {
    const name = handOverFilm(film, 'ana');
    expect(takeHandedFilm(name, 'ben')).toBe('lost');
    // It did not go with the asking.
    vi.advanceTimersByTime(1);
    expect(takeHandedFilm(name, 'ana')).toBe(film);
  });

  it('does not wait for ever', () => {
    const name = handOverFilm(film, 'ana');
    vi.advanceTimersByTime(4 * 60_000);
    expect(takeHandedFilm(name, 'ana')).toBe(film);
    const later = handOverFilm(film, 'ana');
    vi.advanceTimersByTime(6 * 60_000);
    expect(takeHandedFilm(later, 'ana')).toBe('lost');
  });

  it('gives way to a newer one, which taking the older does not let go of', () => {
    const newer = { ...film, title: 'Rooftop, again' };
    takeHandedFilm(handOverFilm(film, 'ana'), 'ana');
    vi.setSystemTime(Date.now() + 5);
    const name = handOverFilm(newer, 'ana');
    vi.advanceTimersByTime(1);
    expect(takeHandedFilm(name, 'ana')).toBe(newer);
  });
});
