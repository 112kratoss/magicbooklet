import { describe, expect, it } from 'vitest';

import { cardSource, createVideoEditDoc, VIDEO_EDIT_PLAIN_LOOK, type VideoEditDoc } from '@/lib/video-edit-doc';
import { FILM_REFUSAL_WORDS, FILM_REFUSALS, filmRefusals } from '@/lib/video-edit-film-refusals';
import { addShots, addSound, addText, type VideoEditChange } from '@/lib/video-edit-ops';

const of = (change: VideoEditChange): VideoEditDoc => {
  if (!change.ok) throw new Error(change.why);
  return change.doc;
};
const creation = (last: number) => ({ kind: 'creation' as const, id: `00000000-0000-4000-8000-${String(last).padStart(12, '0')}` });
const film = (seconds = 5, count = 1) => of(addShots(createVideoEditDoc('Film', '16:9'), Array.from({ length: count }, () => ({ media: 'clip' as const, source: creation(1), seconds })), 0));
const HD = { side: 1080, fps: 30 } as const;
const first = (doc: VideoEditDoc, change: object): VideoEditDoc => ({ ...doc, shots: doc.shots.map((shot, index) => (index === 0 ? { ...shot, ...change } : shot)) });

describe('what of a film only its creator\'s computer can make', () => {
  it('is nothing for clips, joins, speed, cameras, weather and a finish', () => {
    const doc = first(film(5, 3), { speed: 0.5, ramp: 'dip', pitch: 3, air: { kind: 'rain', much: 50 }, join: { kind: 'whip', seconds: 0.3 } });
    expect(filmRefusals({ ...doc, finish: { grain: 30, edges: 20, faded: 10, bars: true } }, HD)).toEqual([]);
    expect(filmRefusals(of(addShots(doc, [{ media: 'picture', source: cardSource('#101010'), seconds: 2 }], 0)), HD)).toEqual([]);
  });

  it('is an edit with no shot', () => {
    expect(filmRefusals(createVideoEditDoc(), HD)).toEqual(['nothing']);
  });

  it('is words, and captions only where they are drawn', () => {
    const titled = of(addText(film(), 1, 'Hello'));
    expect(filmRefusals(titled, HD)).toEqual(['words']);
    const captioned = { ...titled, texts: titled.texts.map((text) => ({ ...text, caption: true as const })) };
    expect(filmRefusals(captioned, HD)).toEqual(['captions']);
    expect(filmRefusals(captioned, { ...HD, captions: false })).toEqual([]);
  });

  it('is colour, a voice effect, what plays backwards and a file of their own, each said once', () => {
    const doc = first(film(5, 2), { look: { ...VIDEO_EDIT_PLAIN_LOOK, warmth: 20 }, effect: 'phone', source: { ...creation(1), back: true } });
    expect(filmRefusals(doc, HD)).toEqual(['colour', 'voice_effect', 'backwards']);
    const own = of(addSound(film(), 0, { role: 'music', source: { kind: 'file', id: 'f1', name: 'mine.mp3', type: 'audio/mpeg', bytes: 10 }, name: 'Mine', seconds: 3 }));
    expect(filmRefusals(own, HD)).toEqual(['own_file']);
  });

  it('is a film too long for its size, which a smaller size makes room for', () => {
    expect(filmRefusals(film(100, 3), HD)).toEqual([]);
    expect(filmRefusals(film(100, 4), HD)).toEqual(['too_long']);
    expect(filmRefusals(film(100, 4), { side: 720, fps: 30 })).toEqual([]);
    expect(filmRefusals(film(120, 3), { side: 1080, fps: 24 })).toEqual([]);
  });

  it('is said in words for each', () => {
    expect(Object.keys(FILM_REFUSAL_WORDS)).toEqual([...FILM_REFUSALS]);
  });
});
