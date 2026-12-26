import { describe, expect, it } from 'vitest';

import {
  VIDEO_EDIT_LIMITS,
  createVideoEditDoc,
  isVideoEditItemId,
  newVideoEditItemId,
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
    const long = editOf(100);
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
    let doc = editOf(...Array.from({ length: VIDEO_EDIT_LIMITS.shots }, () => 3));
    for (let index = 0; index < 60; index++) doc = made(addText(doc, index, 'Words that are about as long as a caption is'));
    expect(videoEditTextBytes(JSON.stringify(doc))).toBeLessThan(VIDEO_EDIT_LIMITS.docBytes / 2);
    expect(videoEditTextBytes('aé漢😀')).toBe(10);
  });

  it('takes a clip and a sound of the creator’s own by name', () => {
    const doc = made(addLayer(editOf(5), 0, ownFile(4, 'image/png', 3)));
    expect(validateVideoEditDoc(doc)).toEqual([]);
    expect(pathsOf({ ...doc, layers: [{ ...doc.layers[0], source: { ...doc.layers[0].source, type: 'text/html' } }] })).toContain('layers[0].source.type');
    void clip;
  });
});
