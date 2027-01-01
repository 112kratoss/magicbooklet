import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import { FILM_MODEL_FIRST, filmModels, filmPictureDoc, filmRun, filmSkip, nearestLength, takeNote, type FilmAsk } from '@/lib/video-edit-filming';
import { createEditFilming, type FilmingDeps } from '@/lib/video-edit-filming-run';
import { VIDEO_EDIT_LIMITS, validateVideoEditDoc, type VideoEditDoc } from '@/lib/video-edit-doc';
import { readEditCreation } from '@/lib/video-edit-library';
import { addFilmedShot, addText, chooseTake, removeShots, setJoin, setShot, settleSource, trimShot, turnShot } from '@/lib/video-edit-ops';
import type { EditSources, EditSourceState } from '@/lib/video-edit-sources';
import type { StartAnswer } from '@/lib/video-edit-starts';
import { createEditStudio } from '@/lib/video-edit-studio';
import { catalogRunQuoteInput } from '../../ugc-mobile/lib/model-catalog/protocol';

import { creationId, editOf, made } from './video-edit-test-support';

const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const ask = (over: Partial<FilmAsk> = {}): FilmAsk => ({
  kind: 'gap', model: filmModels(catalog.models, 'gap').find(({ id }) => id === FILM_MODEL_FIRST)!, revision: catalog.revision, words: ' They leap. ', seconds: 6, quality: '480p', aspect: '16:9', fromPicture: true, ...over,
});

describe('the models that can film a missing shot', () => {
  it('are read from the site’s own list: a start picture for any, an end picture too for a gap', () => {
    const next = filmModels(catalog.models, 'next');
    const gap = filmModels(catalog.models, 'gap');
    expect(next.length).toBeGreaterThan(gap.length);
    expect(gap.every(({ takesEnd }) => takesEnd)).toBe(true);
    expect(next.map(({ id }) => id)).toContain('ltx-2.5-fast');
    expect(gap.map(({ id }) => id)).not.toContain('ltx-2.5-fast');
    expect(gap.map(({ id }) => id)).toContain(FILM_MODEL_FIRST);
  });

  it('offer lengths they film and no draft quality', () => {
    for (const model of filmModels(catalog.models, 'next')) {
      expect(model.lengths.length, model.id).toBeGreaterThan(0);
      expect(model.lengths[model.lengths.length - 1]).toBeLessThanOrEqual(60);
      expect(model.qualities.map(({ value }) => value)).not.toContain('preview');
      expect(model.lengths).toContain(nearestLength(model, 5));
    }
  });
});

describe('a long shot, filmed again', () => {
  const takenOf = (part: { in: number; out: number; long: number }): VideoEditDoc => {
    const doc = editOf(part.long);
    return { ...doc, shots: [{ ...doc.shots[0], ...part, id: 'cut', takes: [...doc.shots[0].takes, creationId(9)] }] };
  };
  const happywan = filmModels(catalog.models, 'take').find(({ id }) => id === 'happywan')!;
  const costOf = (seconds: number) => {
    const run = filmRun(ask({ kind: 'take', model: happywan, seconds, quality: happywan.quality }), null, null);
    return (quoteGenerationModel(catalogRunQuoteInput({ ...run, inputs: run.inputs ?? [] }) as never, catalog as never) as { costCredits: number }).costCredits;
  };

  it('is as long as it was, at the price of all of it', () => {
    expect(nearestLength(happywan, 28.04)).toBe(28);
    expect(filmRun(ask({ kind: 'take', model: happywan, seconds: 28.04 }), null, null).settings).toMatchObject({ duration: 28 });
    expect(costOf(28.04)).toBe(costOf(1) / nearestLength(happywan, 1) * 28);
  });

  it('may be as long as its model films, whatever the model', () => {
    for (const model of filmModels(catalog.models, 'take')) {
      const control = model.descriptor.controls.find(({ key }) => key === 'duration');
      if (control?.type === 'integer') expect(model.lengths[model.lengths.length - 1], model.id).toBe(control.max);
    }
  });

  it('says so where it will be shorter than the shot, and only there', () => {
    const whole = (long: number) => ({ in: 0, out: long, long });
    expect(takeNote(whole(28.04), 15)).toBe('shorter');
    expect(takeNote(whole(28.04), 28)).toBeNull();
    expect(takeNote(whole(5.5), 5)).toBeNull();
    expect(takeNote(whole(5), 10)).toBeNull();
    // The first picture is left out of a clip that was filmed on from another: it is used whole all the same.
    expect(takeNote({ in: 0.042, out: 4.958, long: 5.04 }, 5)).toBeNull();
  });

  it('is held against what the shot uses of its clip, which is what a take must reach', () => {
    const cut = { in: 0, out: 5, long: 36 };
    expect(takeNote(cut, 15)).toBeNull();
    expect(takeNote({ in: 20, out: 25, long: 36 }, 15)).toBe('shorter');
    expect(made(chooseTake(takenOf(cut), 'cut', creationId(9), 15)).shots[0]).toMatchObject({ in: 0, out: 5 });
  });

  it('says that all of a clip is filmed, and paid for, where the shot uses only some of it', () => {
    expect(takeNote({ in: 0, out: 5, long: 28.04 }, 28)).toBe('whole');
    expect(takeNote({ in: 10, out: 28.04, long: 28.04 }, 28)).toBe('whole');
    // Told a shorter length that still reaches it: not all of the clip then.
    expect(takeNote({ in: 0, out: 5, long: 28.04 }, 10)).toBeNull();
    // The still beginning trimmed off a clip is not worth a word.
    expect(takeNote({ in: 0.8, out: 5, long: 5 }, 5)).toBeNull();
  });
});

describe('what is asked for', () => {
  it('starts on one picture and ends on the other', () => {
    const run = filmRun(ask(), { url: 'https://a/1.png', storagePath: 'uploads/u/1.png' }, { url: 'https://a/2.png', storagePath: 'uploads/u/2.png' });
    expect(run).toMatchObject({
      kind: 'video', modelId: FILM_MODEL_FIRST, prompt: 'They leap.', shots: [],
      settings: { duration: 6, aspectRatio: '16:9', resolution: '480p', referenceMode: 'frames' },
      inputs: [{ slot: 'startFrame', kind: 'image', url: 'https://a/1.png' }, { slot: 'endFrame', kind: 'image', url: 'https://a/2.png' }],
    });
    expect(filmRun(ask({ kind: 'next' }), null, null).inputs).toEqual([{ slot: 'startFrame', kind: 'image', label: 'Start frame' }]);
  });

  it('goes without a picture only where that was asked, on a model that can', () => {
    expect(filmRun(ask({ kind: 'take', fromPicture: false }), null, null).inputs).toEqual([]);
    expect(filmModels(catalog.models, 'take').find(({ id }) => id === FILM_MODEL_FIRST)?.needsNoPicture).toBe(true);
  });

  it('is priced before its pictures are uploaded at what it costs after, and every model can price it', () => {
    for (const kind of ['next', 'gap', 'take'] as const) {
      for (const model of filmModels(catalog.models, kind)) {
        for (const aspect of ['16:9', '9:16', '1:1', '4:5'] as const) {
          const given = { url: 'https://a/1.png', storagePath: 'uploads/u/1.png' };
          const asked = ask({ kind, model, aspect, quality: model.quality });
          const before = catalogRunQuoteInput({ ...filmRun(asked, null, null), inputs: filmRun(asked, null, null).inputs ?? [] });
          const after = catalogRunQuoteInput({ ...filmRun(asked, given, given), inputs: filmRun(asked, given, given).inputs ?? [] });
          expect(before).toEqual(after);
          const quote = quoteGenerationModel(before as never, catalog as never) as { costCredits: number };
          expect(quote.costCredits, `${model.id} ${kind} ${aspect}`).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe('a shot that is being filmed', () => {
  it('leaves out the pictures it shares with the shots beside it', () => {
    const film = editOf(5, 6);
    const doc = made(addFilmedShot(film, film.shots[0].id, creationId(50), 5, filmSkip('gap')));
    expect(doc.shots[1]).toMatchObject({ in: 0.042, out: 4.958, long: 5 });
    expect(validateVideoEditDoc(doc)).toEqual([]);
    expect(settleSource(doc, creationId(50), 5.04).shots[1]).toMatchObject({ in: 0.042, out: 4.958, long: 5.04 });
  });
});

describe('the picture a new shot starts from', () => {
  const film = editOf(5, 6);
  const id = film.shots[0].id;
  const styled = made(trimShot(made(setShot(film, id, { frame: { zoom: 2 }, look: { warmth: 40 }, speed: 2 })), id, { in: 1, out: 4 }));

  it('is the film as it is seen, for what comes next', () => {
    const doc = filmPictureDoc({ ...styled, aspect: '9:16' }, id, 'next', { width: 1280, height: 720 });
    expect(doc.aspect).toBe('9:16');
    expect(doc.shots).toHaveLength(1);
    expect(doc.shots[0]).toMatchObject({ in: 1, out: 4, speed: 2, frame: { zoom: 2 }, look: { warmth: 40 } });
  });

  it('is the clip’s own, whole and in its own shape, for another take: it goes where the crop and colour are already', () => {
    const doc = filmPictureDoc({ ...styled, aspect: '9:16' }, id, 'take', { width: 1280, height: 720 });
    expect(doc.aspect).toBe('16:9');
    expect(doc.shots[0]).toMatchObject({ in: 0, out: 5, speed: 1, frame: { zoom: 1 }, look: { warmth: 0 } });
    expect(validateVideoEditDoc(doc)).toEqual([]);
  });

  it('has nothing on it that lies over the whole film: it will lie over the new shot too', () => {
    const doc = filmPictureDoc({ ...styled, finish: { grain: 60, edges: 0, faded: 0, bars: true } }, id, 'next', { width: 1280, height: 720 });
    expect(doc.finish).toBeUndefined();
    expect(validateVideoEditDoc(doc)).toEqual([]);
  });

  it('has no lines or dust drawn on it, which would be in what is filmed for good, and stands still', () => {
    const drawn = made(setShot(styled, id, { air: { kind: 'rush', much: 60 }, frame: { shake: 'through' } }));
    for (const kind of ['next', 'take'] as const) {
      const [shot] = filmPictureDoc(drawn, id, kind, { width: 1280, height: 720 }).shots;
      expect(shot).not.toHaveProperty('air');
      expect(shot.frame).not.toHaveProperty('shake');
    }
  });

  it('is the clip’s real beginning for another take of one that is played backwards', () => {
    const turned = made(turnShot(styled, id));
    expect(turned.shots[0].source.back).toBe(true);
    const doc = filmPictureDoc(turned, id, 'take', { width: 1280, height: 720 });
    expect(doc.shots[0]).toMatchObject({ source: { kind: 'creation', id: creationId(1) }, in: 0, out: 5 });
    expect(doc.shots[0].source.back).toBeUndefined();
    expect(filmPictureDoc(turned, id, 'next', { width: 1280, height: 720 }).shots[0].source.back).toBe(true);
  });
});

describe('filming a shot', () => {
  const ready: EditSourceState = { state: 'ready', file: new Blob(['x']), url: 'blob:x', poster: null, name: '', seconds: 5, width: 1280, height: 720 };
  const room = (doc: VideoEditDoc, answers: StartAnswer[], over: Partial<FilmingDeps> = {}) => {
    const studio = createEditStudio(doc);
    const send = vi.fn(async () => answers.shift()!);
    const started = vi.fn();
    let keys = 0;
    const upload = vi.fn(async (file: File) => ({ url: `https://a/${file.name}`, storagePath: `uploads/${file.name}` }));
    const picture = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
    const filming = createEditFilming({ studio, sources: { settled: async () => ready } as unknown as EditSources, picture, upload, send, started, newKey: () => `key-${++keys}`, ...over });
    return { studio, filming, send, started, upload, picture };
  };
  const plain = <Run,>(run: Run): Run => run;
  const yes = (n: number): StartAnswer => ({ ok: true, creationId: creationId(n) });

  it('puts the missing shot between the two, chosen, while it is still being made', async () => {
    const doc = editOf(5, 6);
    const { studio, filming, send, started, upload, picture } = room(doc, [yes(50)]);
    const place = { kind: 'gap' as const, shotId: doc.shots[0].id, nextId: doc.shots[1].id };
    await expect(filming.film(place, ask(), plain)).resolves.toBe(true);
    const now = studio.getState();
    expect(now.doc.shots.map(({ source }) => source.id)).toEqual([creationId(1), creationId(50), creationId(2)]);
    expect(now.selection).toEqual({ kind: 'shot', id: now.doc.shots[1].id });
    expect(picture.mock.calls.map((call) => (call as unknown[])[1])).toEqual(['last', 'first']);
    expect(upload.mock.calls.map(([file]) => file.name)).toEqual(['start.png', 'end.png']);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ inputs: [expect.objectContaining({ slot: 'startFrame', url: 'https://a/start.png' }), expect.objectContaining({ slot: 'endFrame', url: 'https://a/end.png' })] }), 'key-1');
    // Told which shot it is, so the film can stand on it.
    expect(started).toHaveBeenCalledExactlyOnceWith('placed', now.doc.shots[1].id);
    expect(filming.getState()).toMatchObject({ starting: null, trouble: null });
  });

  it('leaves alone whoever went on meanwhile: another thing chosen, or a field being written in', async () => {
    const doc = made(addText(editOf(5, 6), 1, 'Here'));
    const place = { kind: 'next' as const, shotId: doc.shots[1].id, nextId: null };
    const elsewhere = room(doc, [yes(60)]);
    const sent = elsewhere.filming.film(place, ask({ kind: 'next' }), plain);
    elsewhere.studio.select({ kind: 'text', id: doc.texts[0].id });
    await expect(sent).resolves.toBe(true);
    expect(elsewhere.studio.getState().doc.shots).toHaveLength(3);
    expect(elsewhere.studio.getState().selection).toEqual({ kind: 'text', id: doc.texts[0].id });
    expect(elsewhere.started).toHaveBeenCalledExactlyOnceWith('placed', null);

    const writing = room(doc, [yes(61)], { isWriting: () => true });
    writing.studio.select({ kind: 'shot', id: doc.shots[1].id });
    await writing.filming.film(place, ask({ kind: 'next' }), plain);
    expect(writing.studio.getState().selection).toEqual({ kind: 'shot', id: doc.shots[1].id });
    expect(writing.started).toHaveBeenCalledExactlyOnceWith('placed', null);
  });

  it('starts from the picture of the clip as it is known by then: one that has only just come may be shorter', async () => {
    const doc = editOf(5);
    let here: (state: EditSourceState) => void = () => {};
    const { studio, filming, picture } = room(doc, [yes(62)], { sources: { settled: () => new Promise((resolve) => (here = resolve)) } as unknown as EditSources });
    const sent = filming.film({ kind: 'next', shotId: doc.shots[0].id, nextId: null }, ask({ kind: 'next' }), plain);
    studio.correct((now) => settleSource(now, creationId(1), 4.2));
    here(ready);
    await sent;
    expect((picture.mock.calls[0] as unknown as [VideoEditDoc])[0].shots[0].out).toBe(4.2);
  });

  it('starts from no clip that this browser cannot show: its picture would be black', async () => {
    const doc = editOf(5);
    const { filming, send } = room(doc, [yes(63)], { sources: { settled: async () => ({ ...ready, width: 0, height: 0 }) } as unknown as EditSources });
    await expect(filming.film({ kind: 'next', shotId: doc.shots[0].id, nextId: null }, ask({ kind: 'next' }), plain)).resolves.toBe(false);
    expect(filming.getState().trouble).toMatchObject({ why: 'picture' });
    expect(send).not.toHaveBeenCalled();
  });

  it('keeps a new take beside the one in use until somebody chooses', async () => {
    const doc = editOf(5);
    const { studio, filming } = room(doc, [yes(51)]);
    await filming.film({ kind: 'take', shotId: doc.shots[0].id, nextId: null }, ask({ kind: 'take', fromPicture: false }), plain);
    expect(studio.getState().doc.shots[0]).toMatchObject({ source: { id: creationId(1) }, takes: [creationId(1), creationId(51)] });
    expect(filming.getState().fresh.get(doc.shots[0].id)).toBe(creationId(51));
    filming.decided(doc.shots[0].id);
    expect(filming.getState().fresh.size).toBe(0);
  });

  it('sends nothing that would not fit, or without its picture', async () => {
    const long = editOf(VIDEO_EDIT_LIMITS.lengthS - 80, 78);
    const full = room(long, []);
    await expect(full.filming.film({ kind: 'next', shotId: long.shots[1].id, nextId: null }, ask({ kind: 'next' }), plain)).resolves.toBe(false);
    expect(full.filming.getState().trouble).toMatchObject({ why: 'room', refusal: 'too_long' });
    expect(full.upload).not.toHaveBeenCalled();
    const doc = editOf(5);
    for (const over of [{ picture: async () => null }, { upload: async () => { throw new Error('offline'); } }]) {
      const blind = room(doc, [], over);
      await expect(blind.filming.film({ kind: 'next', shotId: doc.shots[0].id, nextId: null }, ask({ kind: 'next' }), plain)).resolves.toBe(false);
      expect(blind.filming.getState().trouble).toMatchObject({ why: 'picture' });
      expect(blind.send).not.toHaveBeenCalled();
    }
  });

  it('sends one at a time, and one with no answer again under its own key', async () => {
    const doc = editOf(5);
    const place = { kind: 'next' as const, shotId: doc.shots[0].id, nextId: null };
    const { studio, filming, send } = room(doc, [{ ok: false, why: 'unsure', message: '' }, yes(52)]);
    const first = filming.film(place, ask({ kind: 'next' }), plain);
    await expect(filming.film(place, ask({ kind: 'next' }), plain)).resolves.toBe(false);
    await expect(first).resolves.toBe(false);
    expect(filming.getState().trouble).toMatchObject({ why: 'unsure' });
    await expect(filming.again()).resolves.toBe(true);
    expect(send.mock.calls.map((call) => (call as unknown[])[1])).toEqual(['key-1', 'key-1']);
    expect(studio.getState().doc.shots).toHaveLength(2);
    await expect(filming.again()).resolves.toBe(false);
  });

  it('sends nothing else until a start with no answer is answered, or a paid shot would be forgotten', async () => {
    const doc = editOf(5, 6);
    const gap = { kind: 'gap' as const, shotId: doc.shots[0].id, nextId: doc.shots[1].id };
    const next = { kind: 'next' as const, shotId: doc.shots[1].id, nextId: null };
    const { studio, filming, send } = room(doc, [{ ok: false, why: 'unsure', message: '' }, yes(56), yes(57)]);
    await filming.film(gap, ask(), plain);
    await expect(filming.film(next, ask({ kind: 'next' }), plain)).resolves.toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(filming.getState().trouble).toMatchObject({ why: 'unsure', place: gap });
    await filming.again();
    expect(studio.getState().doc.shots.map(({ source }) => source.id)).toEqual([creationId(1), creationId(56), creationId(2)]);
    await expect(filming.film(next, ask({ kind: 'next' }), plain)).resolves.toBe(true);
    expect(studio.getState().doc.shots.map(({ source }) => source.id)).toEqual([creationId(1), creationId(56), creationId(2), creationId(57)]);
  });

  it('says when nothing is on its way any more, for a page that is left meanwhile', async () => {
    const doc = editOf(5);
    let answer: (sent: StartAnswer) => void = () => {};
    const { studio, filming } = room(doc, [], { send: () => new Promise((resolve) => (answer = resolve)) });
    await expect(filming.settled()).resolves.toBeUndefined();
    void filming.film({ kind: 'next', shotId: doc.shots[0].id, nextId: null }, ask({ kind: 'next' }), plain);
    let over = false;
    const waited = filming.settled().then(() => (over = true));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(over).toBe(false);
    answer(yes(58));
    await waited;
    expect(studio.getState().doc.shots).toHaveLength(2);
  });

  it('films one that failed again in its own place, with what hangs from it and how it comes in', async () => {
    const film = editOf(5, 6);
    let doc = made(addFilmedShot(film, film.shots[0].id, creationId(50), 6, filmSkip('gap')));
    const [before, failed, after] = doc.shots;
    doc = made(setJoin(doc, failed.id, { kind: 'fade', seconds: 0.5 }));
    doc = made(addText(doc, 5.5, 'Then it broke'));
    expect(doc.texts[0].shotId).toBe(failed.id);
    const { studio, filming } = room(doc, [yes(54)]);
    const place = { kind: 'gap' as const, shotId: before.id, nextId: after.id, insteadOf: failed.id };
    await expect(filming.film(place, ask({ seconds: 5 }), plain)).resolves.toBe(true);
    const now = studio.getState().doc;
    expect(now.shots.map(({ id }) => id)).toEqual([before.id, failed.id, after.id]);
    expect(now.shots[1]).toMatchObject({ source: { id: creationId(54) }, takes: [creationId(54)], long: 5, in: 0.042, out: 4.958, join: { kind: 'fade' } });
    expect(now.texts[0].shotId).toBe(failed.id);
    expect(validateVideoEditDoc(now)).toEqual([]);
    // One undo step takes it back.
    studio.undo();
    expect(studio.getState().doc.shots[1].source.id).toBe(creationId(50));
  });

  it('puts it after the shot it followed where the failed one was taken out meanwhile', async () => {
    const film = editOf(5, 6);
    const doc = made(addFilmedShot(film, film.shots[0].id, creationId(50), 6, filmSkip('gap')));
    const [before, failed, after] = doc.shots;
    const { studio, filming } = room(doc, [yes(55)]);
    const running = filming.film({ kind: 'gap', shotId: before.id, nextId: after.id, insteadOf: failed.id }, ask(), plain);
    studio.change((now) => removeShots(now, [failed.id]));
    await expect(running).resolves.toBe(true);
    expect(studio.getState().doc.shots.map(({ source }) => source.id)).toEqual([creationId(1), creationId(55), creationId(2)]);
  });

  it('says why the site refused, and puts a paid shot at the end where its place is gone', async () => {
    const doc = editOf(5, 6);
    const place = { kind: 'next' as const, shotId: doc.shots[0].id, nextId: null };
    const { studio, filming } = room(doc, [{ ok: false, why: 'credits', message: 'Not enough credits.' }, yes(53)]);
    await filming.film(place, ask({ kind: 'next' }), plain);
    expect(filming.getState().trouble).toMatchObject({ why: 'credits', message: 'Not enough credits.', place });
    const running = filming.film(place, ask({ kind: 'next' }), plain);
    studio.change((now) => removeShots(now, [doc.shots[0].id]));
    await expect(running).resolves.toBe(true);
    expect(studio.getState().doc.shots.map(({ source }) => source.id)).toEqual([creationId(2), creationId(53)]);
  });
});

describe('the words a shot is asked for with', () => {
  it('may be as long as a prompt box takes, as the prompt of the clip a new take opens on may be', () => {
    const form = readFileSync('src/app/create-edit/EditFilm.tsx', 'utf8');
    expect([...form.matchAll(/maxLength=\{([^}]+)\}/g)].map(([, limit]) => limit)).toEqual(['GENERATION_PROMPT_CEILING - (namesLast ? FILM_BEGINS_ON.length + 2 : 0)']);
  });
});

describe('a creation as an edit sees it', () => {
  const row = (over: Record<string, unknown>) => readEditCreation({ id: creationId(1), category: 'video', status: 'succeeded', output_url: 'https://a/1.mp4', preview_url: 'https://a/1.jpg', title: null, prompt: 'A cat\n runs', model: 'kling-4.5-preview', ...over });

  it('is ready with a file, and is said to be made, failed or gone otherwise', () => {
    expect(row({})).toEqual({ id: creationId(1), kind: 'clip', name: 'A cat runs', state: 'ready', url: 'https://a/1.mp4', copy: null, poster: 'https://a/1.jpg', prompt: 'A cat\n runs', model: 'kling-4.5-preview' });
    expect(row({ status: 'processing', output_url: null })).toMatchObject({ state: 'filming', url: null });
    expect(row({ status: 'waiting', output_url: null })).toMatchObject({ state: 'filming' });
    expect(row({ status: 'failed', output_url: null })).toMatchObject({ state: 'failed' });
    expect(row({ moderation_removed_at: '2026-12-01' })).toMatchObject({ state: 'gone', url: null, poster: null });
    expect(row({ source_unavailable_at: '2026-12-01' })).toMatchObject({ state: 'gone' });
  });

  it('is asked for again with its whole prompt, where the library has more of it than was saved', () => {
    expect(row({ prompt: 'A cat runs and', whole_prompt: 'A cat runs and jumps.' })).toMatchObject({ prompt: 'A cat runs and jumps.' });
  });

  it('has the smaller copy of a clip that every browser plays, where the library names one', () => {
    const media = { renditionUrl: '/api/media?copy=1' };
    expect(row({ media })).toMatchObject({ copy: '/api/media?copy=1' });
    expect(row({ media, status: 'processing', output_url: null })).toMatchObject({ copy: null });
    expect(row({ media, category: 'audio' })).toMatchObject({ copy: null });
  });

  it('is named without cutting a character in two', () => {
    const name = row({ title: `${'a'.repeat(79)}🎬 and more` })?.name ?? '';
    expect(name).toBe('a'.repeat(79));
    expect(name.isWellFormed()).toBe(true);
  });

  it('knows a picture and a sound, and nothing of another kind', () => {
    expect(row({ category: 'image', preview_url: null })).toMatchObject({ kind: 'picture', poster: 'https://a/1.mp4' });
    expect(row({ category: 'audio' })).toMatchObject({ kind: 'sound' });
    expect(row({ category: null })).toBeNull();
    expect(readEditCreation({ category: 'video' })).toBeNull();
  });
});
