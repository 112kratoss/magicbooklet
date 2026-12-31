import { afterEach, describe, expect, it, vi } from 'vitest';

import { bringFile, nextPlace, placeBrought, type Brought } from '@/lib/video-edit-bring';
import { VIDEO_EDIT_LIMITS, cardSource, createVideoEditDoc, stockSource, validateVideoEditDoc } from '@/lib/video-edit-doc';
import { createEditFiles } from '@/lib/video-edit-files';
import { setSound } from '@/lib/video-edit-ops';
import type { EditPlayer } from '@/lib/video-edit-player';
import * as sources from '@/lib/video-edit-sources';
import { createEditStudio } from '@/lib/video-edit-studio';

import { creationId, editOf } from './video-edit-test-support';

const clip = (n: number, width = 720, height = 1280, seconds = 5): Brought => ({ media: 'clip', source: { kind: 'creation', id: creationId(n) }, name: `clip ${n}`, seconds, width, height });
const card: Brought = { media: 'picture', source: cardSource('#1a1a1a'), name: 'Dark grey', seconds: 0, width: 16, height: 16 };
const whoosh: Brought = { media: 'sound', source: stockSource('whoosh'), name: 'Whoosh', seconds: 0.6, width: 0, height: 0 };

const roomOf = (doc = createVideoEditDoc('New'), time = 0) => {
  const studio = createEditStudio(doc);
  const seek = vi.fn();
  return { studio, seek, player: { getState: () => ({ time }), seek } as unknown as EditPlayer };
};

describe('bringing something into an edit', () => {
  it('gives a new film the shape of its first clip, and never that of a plain colour', () => {
    const tall = roomOf();
    placeBrought(tall, { for: 'row', index: 0 }, [clip(1), clip(2, 1280, 720)]);
    expect(tall.studio.getState().doc).toMatchObject({ aspect: '9:16', shots: [{ long: 5 }, { long: 5 }] });
    const blank = roomOf();
    placeBrought(blank, { for: 'row', index: 0 }, [card]);
    expect(blank.studio.getState().doc.aspect).toBe(createVideoEditDoc('New').aspect);
    const titled = roomOf();
    placeBrought(titled, { for: 'row', index: 0 }, [card, clip(1)]);
    expect(titled.studio.getState().doc.aspect).toBe('9:16');
    expect(validateVideoEditDoc(titled.studio.getState().doc)).toEqual([]);
  });

  it('keeps the shape of a film that has one', () => {
    const { studio, player, seek } = roomOf(editOf(5));
    const { aspect } = studio.getState().doc;
    expect(placeBrought({ studio, player }, { for: 'row', index: 1 }, [clip(2)])).toBe(true);
    expect(studio.getState().doc.aspect).toBe(aspect);
    // What came in is chosen, and looked at.
    expect(studio.getState().selection).toEqual({ kind: 'shot', id: studio.getState().doc.shots[1].id });
    expect(seek).toHaveBeenCalledWith(5);
  });

  it('goes after the shot that is chosen, and to the end while none is', () => {
    const { studio } = roomOf(editOf(5, 5, 5));
    const { shots } = studio.getState().doc;
    expect(nextPlace(studio)).toBe(3);
    studio.select({ kind: 'shot', id: shots[0].id });
    expect(nextPlace(studio)).toBe(1);
    studio.select({ kind: 'own-sound', id: shots[1].id });
    expect(nextPlace(studio)).toBe(2);
    // Between two shots is a place of its own, named by the shot after it.
    studio.select({ kind: 'join', id: shots[1].id });
    expect(nextPlace(studio)).toBe(1);
  });

  it('keeps clips in the order they were brought, a few at a time', () => {
    const { studio, player } = roomOf();
    placeBrought({ studio, player }, { for: 'row', index: nextPlace(studio) }, [clip(1), clip(2)]);
    // The first that came in is the one chosen. The next still go after both.
    placeBrought({ studio, player }, { for: 'row', index: nextPlace(studio) }, [clip(3), clip(4)]);
    const order = () => studio.getState().doc.shots.map(({ source }) => (source.kind === 'creation' ? source.id : ''));
    expect(order()).toEqual([1, 2, 3, 4].map(creationId));
    // One of them chosen by hand is a place somebody means.
    studio.select({ kind: 'shot', id: studio.getState().doc.shots[1].id });
    placeBrought({ studio, player }, { for: 'row', index: nextPlace(studio) }, [clip(5)]);
    expect(order()).toEqual([1, 2, 5, 3, 4].map(creationId));
  });

  it('puts one of the editor’s own sounds where the film stands, on the shot there', () => {
    const { studio, player } = roomOf(editOf(5, 5), 6);
    placeBrought({ studio, player }, { for: 'sound', time: 6 }, [whoosh]);
    const { doc } = studio.getState();
    expect(doc.sounds).toMatchObject([{ role: 'effect', source: { kind: 'stock', id: 'stock-whoosh' }, shotId: doc.shots[1].id, at: 1 }]);
    expect(validateVideoEditDoc(doc)).toEqual([]);
  });

  it('puts a sound in the place of another as what that one was, and one of the editor’s own as a noise', () => {
    const { studio, player } = roomOf(editOf(5, 5), 0);
    placeBrought({ studio, player }, { for: 'sound', time: 6 }, [whoosh]);
    const [{ id }] = studio.getState().doc.sounds;
    studio.change((doc) => setSound(doc, id, { role: 'voice', volume: 0.7 }));
    const recording: Brought = { media: 'sound', source: { kind: 'creation', id: creationId(9) }, name: 'My voice', seconds: 40, width: 0, height: 0 };
    expect(placeBrought({ studio, player }, { for: 'sound', time: 0, insteadOf: id }, [recording])).toBe(true);
    const { doc } = studio.getState();
    expect(doc.sounds).toMatchObject([{ id, role: 'voice', name: 'My voice', volume: 0.7, shotId: doc.shots[1].id, at: 1 }]);
    placeBrought({ studio, player }, { for: 'sound', time: 0, insteadOf: id }, [whoosh]);
    expect(studio.getState().doc.sounds).toMatchObject([{ id, role: 'effect', source: { id: 'stock-whoosh' }, volume: 0.7 }]);
    expect(validateVideoEditDoc(studio.getState().doc)).toEqual([]);
  });

  it('is shown beside the film where it is only to be compared with, and changes nothing in it', () => {
    const { studio, player, seek } = roomOf(editOf(5));
    const show = vi.fn();
    expect(placeBrought({ studio, player }, { for: 'compare', show }, [whoosh])).toBe(false);
    expect(placeBrought({ studio, player }, { for: 'compare', show }, [clip(7)])).toBe(true);
    expect(show.mock.calls).toEqual([[clip(7)]]);
    expect(studio.getState()).toMatchObject({ canUndo: false, doc: { shots: [{ long: 5 }] } });
    expect(seek).not.toHaveBeenCalled();
  });

  it('lends a file that is only looked at, and keeps nothing of it', async () => {
    // This test's browser has no store, as a private window may have none.
    const files = createEditFiles('me', 60);
    const file = new File(['a picture'], 'The look I like.png', { type: 'image/png' });
    const source = await files.lend(file);
    expect(source).toMatchObject({ kind: 'file', name: 'The look I like.png', type: 'image/png', bytes: 9 });
    expect(await files.read(source)).toBe(file);
    await expect(files.keep(file)).rejects.toThrow();
    await expect(files.lend(new File(['x'], 'notes.txt', { type: 'text/plain' }))).rejects.toThrow();
  });

  it('is one step, or none at all where not everything fits', () => {
    const { studio, player } = roomOf(editOf(VIDEO_EDIT_LIMITS.lengthS - 8));
    expect(placeBrought({ studio, player }, { for: 'row', index: 1 }, [clip(2), clip(3)])).toBe(false);
    expect(studio.getState()).toMatchObject({ canUndo: false, refused: { why: 'too_long' } });
    placeBrought({ studio, player }, { for: 'row', index: 1 }, [clip(2)]);
    studio.undo();
    expect(studio.getState().doc.shots).toHaveLength(1);
  });
});

describe('a file from the creator’s computer', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  const film = new File(['film'], 'Holiday.mov', { type: 'video/quicktime' });
  /** Opened in a browser that finds this in it. */
  const bring = (facts: { seconds: number; width: number; height: number } | null, over: Parameters<typeof bringFile>[2] = {}, file = film) => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} }));
    vi.spyOn(sources, 'readMediaFacts').mockImplementation(async () => {
      if (!facts) throw new Error('not opened');
      return facts;
    });
    return bringFile(file, async (kept) => ({ kind: 'file', id: creationId(5), name: kept.name, type: 'video/mp4', bytes: kept.size }), { hasPictures: async () => true, ...over });
  };

  it('comes in as the clip it is', async () => {
    await expect(bring({ seconds: 6, width: 1920, height: 1080 })).resolves.toMatchObject({ media: 'clip', seconds: 6, width: 1920 });
  });

  it('is refused in its own words where this browser hears it and cannot show it: it would be black, or taken for a sound', async () => {
    await expect(bring({ seconds: 6, width: 0, height: 0 })).resolves.toEqual({ name: 'Holiday.mov', why: 'shown' });
  });

  it('is a sound where only its sound is wanted, and where it has no pictures at all', async () => {
    await expect(bring({ seconds: 6, width: 0, height: 0 }, { forSound: true })).resolves.toMatchObject({ media: 'sound', seconds: 6 });
    await expect(bring({ seconds: 6, width: 0, height: 0 }, { hasPictures: async () => false })).resolves.toMatchObject({ media: 'sound' });
    // Whatever cannot even be looked into is no reason to turn away what is heard.
    await expect(bring({ seconds: 6, width: 0, height: 0 }, { hasPictures: async () => { throw new Error('unreadable'); } })).resolves.toMatchObject({ media: 'sound' });
  });

  it('is not opened, or is nothing an edit has a use for', async () => {
    await expect(bring(null)).resolves.toEqual({ name: 'Holiday.mov', why: 'open' });
    await expect(bring(null, {}, new File(['x'], 'notes.txt', { type: 'text/plain' }))).resolves.toEqual({ name: 'notes.txt', why: 'kind' });
  });
});
