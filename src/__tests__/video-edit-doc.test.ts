import { describe, expect, it } from 'vitest';

import {
  VIDEO_EDIT_LIMITS,
  cardInk,
  cardSource,
  createVideoEditDoc,
  isVideoEditItemId,
  newVideoEditItemId,
  plainVideoEditName,
  plainVideoEditText,
  sourceKey,
  stockSource,
  summarizeVideoEditDoc,
  validateVideoEditDoc,
  videoEditSeenSources,
  videoEditSeconds,
  videoEditTextBytes,
  type VideoEditDoc,
} from '@/lib/video-edit-doc';
import { addLayer, addSound, addTake, addText, duplicateShot, setJoin } from '@/lib/video-edit-ops';

import { clip, creationId, editOf, made, ownFile, picture } from './video-edit-test-support';

const full = (): VideoEditDoc => {
  let doc = editOf(5, 6, 4);
  doc = made(addText(doc, 1, 'The king wakes'));
  doc = made(addLayer(doc, 6, picture(9)));
  doc = made(addSound(doc, 0, { role: 'music', source: { kind: 'file', id: creationId(20), name: 'theme.mp3', type: 'audio/mpeg', bytes: 4000 }, name: 'theme.mp3', seconds: 90 }));
  return doc;
};
const pathsOf = (value: unknown): string[] => validateVideoEditDoc(value).map((issue) => issue.path);
const without = (doc: VideoEditDoc, change: (copy: Record<string, never>) => void): unknown => {
  const copy = structuredClone(doc) as unknown as Record<string, never>;
  change(copy);
  return copy;
};

describe('an edit document', () => {
  it('is accepted empty, and with something of every kind', () => {
    expect(validateVideoEditDoc(createVideoEditDoc())).toEqual([]);
    expect(validateVideoEditDoc(full())).toEqual([]);
  });

  it('holds no field it does not know, so nothing travels in it unread', () => {
    const doc = full() as unknown as { shots: Array<Record<string, unknown>>; [key: string]: unknown };
    doc.link = 'https://example.com/a.mp4';
    doc.shots[1].storagePath = 'generations/x.mp4';
    (doc.shots[0].source as Record<string, unknown>).url = 'https://example.com/b.mp4';
    expect(pathsOf(doc)).toEqual(['link', 'shots[0].source.url', 'shots[1].storagePath']);
  });

  it('names a creation by its id and a file by what it is called, never by where it is', () => {
    expect(pathsOf(without(full(), (copy) => { (copy.shots as never[])[0]['source' as never] = { kind: 'creation', id: '../../secret' } as never; }))).toContain('shots[0].source.id');
    expect(pathsOf(without(full(), (copy) => { (copy.shots as never[])[0]['source' as never] = { kind: 'link', id: creationId(1) } as never; }))).toContain('shots[0].source.kind');
    const text = JSON.stringify(full());
    expect(text).not.toMatch(/https?:|\/storage\/|uploads\//u);
  });

  it('refuses what is not a document at all', () => {
    for (const value of [null, undefined, 4, 'doc', [], {}]) expect(validateVideoEditDoc(value).length).toBeGreaterThan(0);
    expect(validateVideoEditDoc({ ...createVideoEditDoc(), v: 2 })).toEqual([{ path: 'v', message: 'must be one of 1' }]);
  });

  it('refuses a part outside its source, a picture with a start, and one thing twice', () => {
    const doc = full();
    expect(pathsOf({ ...doc, shots: [{ ...doc.shots[0], out: 9 }, ...doc.shots.slice(1)] })).toContain('shots[0].out');
    expect(pathsOf({ ...doc, layers: [{ ...doc.layers[0], in: 1 }] })).toContain('layers[0].in');
    expect(pathsOf({ ...doc, shots: [doc.shots[0], doc.shots[0], doc.shots[1], doc.shots[2]] })).toContain('shots[1].id');
    expect(pathsOf({ ...doc, texts: [{ ...doc.texts[0], shotId: 'snowhere' }] })).toContain('texts[0].shotId');
    expect(pathsOf({ ...doc, shots: [{ ...doc.shots[0], takes: [creationId(7)] }, ...doc.shots.slice(1)] })).toContain('shots[0].takes');
  });

  it('refuses a number that is not one, and a film over its length', () => {
    const doc = full();
    expect(pathsOf({ ...doc, shots: [{ ...doc.shots[0], speed: Number.NaN }, ...doc.shots.slice(1)] })).toContain('shots[0].speed');
    const long = editOf(VIDEO_EDIT_LIMITS.lengthS / 2 + 10);
    const other = { ...long.shots[0], id: 'sother', source: { kind: 'creation' as const, id: creationId(2) }, takes: [creationId(2)] };
    expect(pathsOf({ ...long, shots: [long.shots[0], other] })).toContain('shots');
  });

  it('keeps words plain: a line break is one, a control character is not', () => {
    const doc = full();
    const words = (value: string) => pathsOf({ ...doc, texts: [{ ...doc.texts[0], words: value }] });
    expect(words('Two\nlines')).toEqual([]);
    expect(words('a\u0007b')).toEqual(['texts[0].words']);
    expect(words('   ')).toEqual(['texts[0].words']);
    expect(pathsOf({ ...doc, name: 'Two\nlines' })).toEqual(['name']);
  });

  it('says how long the film is with its joins, and which clip stands for it', () => {
    let doc = editOf(5, 6);
    expect(videoEditSeconds(doc)).toBe(11);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'fade', seconds: 1 }));
    expect(videoEditSeconds(doc)).toBe(10);
    doc = made(setJoin(doc, doc.shots[1].id, { kind: 'black', seconds: 1 }));
    expect(videoEditSeconds(doc)).toBe(11);
    expect(summarizeVideoEditDoc(doc)).toEqual({ shots: 2, seconds: 11, cover: creationId(1) });
    expect(summarizeVideoEditDoc(createVideoEditDoc())).toEqual({ shots: 0, seconds: 0, cover: null });
  });

  it('lists what is seen in the film once each, in the order it comes: no sound, no take put by and no file', () => {
    const film = full();
    const doc = made(duplicateShot(made(addTake(film, film.shots[1].id, creationId(30))), film.shots[0].id));
    expect(videoEditSeenSources(doc).map(({ id }) => id)).toEqual([creationId(1), creationId(2), creationId(3), creationId(9)]);
    expect(videoEditSeenSources(editOf())).toEqual([]);
  });

  it('gives ids that differ and stand by its own rule', () => {
    const ids = Array.from({ length: 400 }, () => newVideoEditItemId('s', 1_798_000_000_000, () => 0.5));
    expect(new Set(ids).size).toBe(400);
    expect(ids.every(isVideoEditItemId)).toBe(true);
    expect(isVideoEditItemId('S1')).toBe(false);
  });

  it('is far under its size with every place taken', () => {
    let doc = editOf(...Array.from({ length: VIDEO_EDIT_LIMITS.shots }, () => 1));
    for (let index = 0; index < 60; index++) doc = made(addText(doc, index, 'Words that are about as long as a caption is'));
    expect(videoEditTextBytes(JSON.stringify(doc))).toBeLessThan(VIDEO_EDIT_LIMITS.docBytes / 2);
    expect(videoEditTextBytes('aé漢😀')).toBe(10);
  });

  it('takes an edit from before there was any of what may be left out', () => {
    const old = full();
    for (const field of ['ramp', 'levels', 'of', 'lead', 'places', 'pitch']) expect(Object.keys(old.shots[0])).not.toContain(field);
    expect(Object.keys(old)).not.toContain('finish');
    expect(validateVideoEditDoc(JSON.parse(JSON.stringify(old)))).toEqual([]);
  });

  it('checks what may be left out as closely as what may not', () => {
    const doc = full();
    const shot = (change: object) => pathsOf({ ...doc, shots: [{ ...doc.shots[0], ...change }, ...doc.shots.slice(1)] });
    expect(shot({ ramp: 'dip', drawn: 12, pitch: -3, effect: 'hall', lead: -0.2, levels: [{ at: 0, volume: 1 }, { at: 2, volume: 0.2 }] })).toEqual([]);
    expect(shot({ ramp: 'fast' })).toEqual(['shots[0].ramp']);
    expect(shot({ drawn: 10 })).toEqual(['shots[0].drawn']);
    expect(shot({ pitch: 1.5 })).toEqual(['shots[0].pitch']);
    expect(shot({ levels: [{ at: 2, volume: 1 }, { at: 1, volume: 1 }] })).toEqual(['shots[0].levels']);
    expect(shot({ levels: [] })).toEqual(['shots[0].levels']);
    expect(shot({ places: [{ at: 0, zoom: 9, x: 0, y: 0 }] })).toEqual(['shots[0].places[0].zoom']);
    expect(shot({ of: 2 })).toEqual(['shots[0].of']);
    expect(shot({ rampFrom: 0.6, rampTo: 0.4, ramp: 'dip' })).toEqual(['shots[0].rampTo']);
    expect(shot({ look: { ...doc.shots[0].look, swap: { from: '#0000ff', to: 'red', reach: 30 } } })).toEqual(['shots[0].look.swap.to']);
    expect(pathsOf({ ...doc, layers: [{ ...doc.layers[0], crop: { left: 0.6, top: 0, right: 0.6, bottom: 0 } }] })).toEqual(['layers[0].crop']);
    expect(pathsOf({ ...doc, sounds: [{ ...doc.sounds[0], at: -1 }] })).toEqual(['sounds[0].at']);
    expect(pathsOf({ ...doc, sounds: [{ ...doc.sounds[0], shotId: 'snowhere' }] })).toEqual(['sounds[0].shotId']);
    expect(pathsOf({ ...doc, finish: { grain: 120, edges: 0, faded: 0, bars: false } })).toEqual(['finish.grain']);
    expect(pathsOf({ ...doc, rate: 25 })).toEqual(['rate']);
  });

  it('takes a plain colour as a shot and a sound of its own making as a sound, and neither where it does not belong', () => {
    const doc = full();
    const card = { ...doc.shots[0], id: 'scard', media: 'picture', source: cardSource('#1A1A1A'), in: 0, out: 2, long: 0, takes: [] };
    expect(pathsOf({ ...doc, shots: [card, ...doc.shots] })).toEqual([]);
    expect(cardInk(cardSource('#1A1A1A'))).toBe('#1a1a1a');
    expect(pathsOf({ ...doc, shots: [{ ...card, media: 'clip', out: 2, long: 2 }, ...doc.shots] })).toEqual(['shots[0].media']);
    expect(pathsOf({ ...doc, shots: [{ ...card, source: { kind: 'card', id: 'card-red' } }, ...doc.shots] })).toEqual(['shots[0].source.id']);
    expect(pathsOf({ ...doc, sounds: [{ ...doc.sounds[0], source: stockSource('whoosh') }] })).toEqual([]);
    expect(pathsOf({ ...doc, sounds: [{ ...doc.sounds[0], source: { kind: 'stock', id: 'stock-kazoo' } }] })).toEqual(['sounds[0].source.id']);
    expect(pathsOf({ ...doc, layers: [{ ...doc.layers[0], source: cardSource('#ffffff') }] })).toEqual(['layers[0].source.kind']);
  });

  it('keeps what is read out of a clip apart from what is read out of it turned round', () => {
    expect(sourceKey({ id: 'a' })).toBe('a');
    expect(sourceKey({ id: 'a', back: true })).not.toBe('a');
  });

  it('refuses half of a character, which the database would refuse at every save', () => {
    const doc = made(addText(editOf(5), 1, 'Run 🎬'));
    expect(validateVideoEditDoc(doc)).toEqual([]);
    const half = '🎬'.slice(0, 1);
    expect(pathsOf({ ...doc, texts: [{ ...doc.texts[0], words: `Run ${half}` }] })).toEqual(['texts[0].words']);
    expect(pathsOf({ ...doc, name: half })).toEqual(['name']);
  });

  it('is given words it can hold wherever they come from: cut between two characters, and with no control character', () => {
    for (const most of [59, 60, 61]) {
      const cut = plainVideoEditText(`${'a'.repeat(59)}🎬🎬`, most);
      expect(cut.isWellFormed(), String(most)).toBe(true);
      expect(cut.length).toBeLessThanOrEqual(most);
    }
    expect(plainVideoEditText('One\ttwo\u0007\r\nthree\u2028four', 99, true)).toBe('One two \nthree\nfour');
    expect(plainVideoEditText('One\ttwo\nthree', 99)).toBe('One two three');
    expect(plainVideoEditText(`Ends in ${'🎬'.slice(0, 1)}`, 99)).toBe('Ends in ');
    expect(plainVideoEditName('  King of Anime \n', 60)).toBe('King of Anime');
    expect(plainVideoEditName('\u0000\t ', 60)).toBe('');
  });

  it('takes a clip and a sound of the creator’s own by name', () => {
    const doc = made(addLayer(editOf(5), 0, ownFile(4, 'image/png', 3)));
    expect(validateVideoEditDoc(doc)).toEqual([]);
    expect(pathsOf({ ...doc, layers: [{ ...doc.layers[0], source: { ...doc.layers[0].source, type: 'text/html' } }] })).toContain('layers[0].source.type');
    void clip;
  });
});
