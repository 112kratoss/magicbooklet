import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import type { RemixSourceBundle } from '@/lib/remix-source';
import { FILM_LAST_PICTURE, filmKept, filmReferencesSent, type FilmReference } from '@/lib/video-edit-film-references';
import { filmModels, filmRun, qualityKept, type FilmAsk } from '@/lib/video-edit-filming';
import { catalogRunQuoteInput } from '../../ugc-mobile/lib/model-catalog/protocol';

const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const model = (id: string, kind: 'take' | 'next' = 'take') => filmModels(catalog.models, kind).find((one) => one.id === id)!;
const picture = (n: number, handle = `@one_${n}`): FilmReference => ({ id: `el-${n}`, name: `One ${n}`, handle, url: `https://media.example.supabase.co/${n}.png`, storagePath: `generation_inputs/user-1/${n}.png`, sourceGenerationId: null });
const ask = (over: Partial<FilmAsk> = {}): FilmAsk => ({ kind: 'take', model: model('happywan'), revision: catalog.revision, words: ' @one_1 turns. ', seconds: 5, quality: '720P', aspect: '16:9', fromPicture: false, references: [picture(1), picture(2)], ...over });
const last = { url: 'https://media.example.supabase.co/last.png', storagePath: 'uploads/user-1/last.png' };

const bundle = (over: Partial<NonNullable<RemixSourceBundle['inputs']['video']>> = {}, workflowSettings: Record<string, unknown> = {}): RemixSourceBundle => ({
  generation: { id: 'g', title: '', prompt: '@one_1 turns.', category: 'video', model: 'happywan' },
  result: null,
  inputs: {
    video: {
      referenceMode: 'elements', startFrame: null, endFrame: null,
      elements: [1, 2].map((n) => ({ id: `el-${n}`, displayName: `One ${n}`, handle: `@one_${n}`, url: `https://media.example.supabase.co/${n}.png`, storagePath: `generation_inputs/user-1/${n}.png` })),
      ...over,
    },
  },
  workflowSettings,
  restoreIssues: [],
});

describe('what a clip was filmed with', () => {
  it('is its pictures by name, how it was filmed, and what is not sent from here', () => {
    const kept = filmKept(bundle({ referenceVideos: [{ kind: 'video', url: 'x' }] }, { aspectRatio: '9:16', sound: false, elements: [{ id: 'el-1' }], multiPrompts: null }));
    expect(kept).toMatchObject({ model: 'happywan', others: 1, lost: 0, settings: { aspectRatio: '9:16', sound: false } });
    expect(kept.references).toEqual([picture(1), picture(2)]);
    expect(Object.keys(kept.settings)).toEqual(['aspectRatio', 'sound']);
  });

  it('is nothing for a clip that began on a picture, and says how many pictures are gone', () => {
    expect(filmKept(bundle({ referenceMode: 'frames' })).references).toEqual([]);
    const elements = bundle().inputs.video!.elements.map((element, at) => (at === 0 ? { ...element, url: null } : element));
    expect(filmKept(bundle({ elements }))).toMatchObject({ references: [picture(2)], lost: 1 });
    expect(filmKept({ ...bundle(), inputs: {} })).toMatchObject({ references: [], others: 0, lost: 0 });
  });
});

describe('filming with them', () => {
  it('asks for a take as the clip was asked for, but for what the form was changed to', () => {
    const run = filmRun(ask({ settings: { aspectRatio: '9:16', sound: false, resolution: '1080p', duration: 12, gone: 'x' } }), null, null);
    expect(run.settings).toMatchObject({ referenceMode: 'elements', aspectRatio: '9:16', sound: false, resolution: '720P', duration: 5 });
    expect(run.settings).not.toHaveProperty('gone');
    expect(run.prompt).toBe('@one_1 turns.');
    expect(run.inputs).toEqual([1, 2].map((n) => ({ slot: 'imageReferences', kind: 'image', label: `One ${n}`, handle: `@one_${n}`, elementId: `el-${n}`, url: picture(n).url, storagePath: picture(n).storagePath, sourceGenerationId: null })));
    // One model's 1080p is another's 1080P: what is sent is as the model has it.
    expect(qualityKept(model('happywan'), { resolution: '1080p' })).toBe('1080P');
    expect(qualityKept(model('happywan'), { resolution: '240p' })).toBe(model('happywan').quality);
    // A choice its model has no more is as it is for anybody.
    expect(filmRun(ask({ settings: { aspectRatio: '7:3' } }), null, null).settings.aspectRatio).toBe('16:9');
  });

  it('goes on from the last picture by its name, and says that the clip begins on it', () => {
    const run = filmRun(ask({ kind: 'next', model: model('happywan', 'next'), fromPicture: true }), last, null);
    expect(run.inputs?.[0]).toEqual({ slot: 'imageReferences', kind: 'image', label: 'Last picture', handle: FILM_LAST_PICTURE, ...last });
    expect(run.inputs).toHaveLength(3);
    expect(run.prompt).toMatch(/^The clip begins exactly on @last_picture:.+\n\n@one_1 turns\.$/u);
    // The price is asked without words, and nothing is put before them.
    expect(filmRun(ask({ kind: 'next', model: model('happywan', 'next'), fromPicture: true, words: '' }), null, null).prompt).toBe('');
  });

  it('keeps it as the first picture where the model takes that beside them', () => {
    const run = filmRun(ask({ kind: 'next', model: model('wan-2.7', 'next'), fromPicture: true }), last, null);
    expect(run.inputs?.map(({ slot }) => slot)).toEqual(['startFrame', 'imageReferences', 'imageReferences']);
    expect(run.prompt).toBe('@one_1 turns.');
  });

  it('sends as many as the model takes, and never the last picture of the shot before that one', () => {
    const many = [picture(0, FILM_LAST_PICTURE), ...Array.from({ length: 60 }, (_, at) => picture(at + 1))];
    const { references: room } = model('happywan');
    expect(filmReferencesSent(room!, 'take', many)).toHaveLength(50);
    expect(filmReferencesSent(room!, 'take', many)[0].handle).toBe(FILM_LAST_PICTURE);
    const going = filmReferencesSent(room!, 'next', many);
    expect(going).toHaveLength(49);
    expect(going.map(({ handle }) => handle)).not.toContain(FILM_LAST_PICTURE);
    expect(filmReferencesSent(model('wan-2.7').references!, 'next', many)).toHaveLength(5);
  });

  it('fills a gap from its two pictures alone', () => {
    const gap = filmModels(catalog.models, 'gap').find(({ id }) => id === 'happywan')!;
    const run = filmRun(ask({ kind: 'gap', model: gap, fromPicture: true }), last, last);
    expect(run.inputs?.map(({ slot }) => slot)).toEqual(['startFrame', 'endFrame']);
    expect(run.settings.referenceMode).toBe('frames');
  });

  it('costs what a take from its first picture costs, so the price beside New take holds', () => {
    const priceOf = (over: Partial<FilmAsk>) => {
      const run = filmRun(ask(over), null, null);
      return (quoteGenerationModel(catalogRunQuoteInput({ ...run, inputs: run.inputs ?? [] }) as never, catalog as never) as { costCredits: number }).costCredits;
    };
    const differ = filmModels(catalog.models, 'take').filter((one) => one.references).flatMap((one) => (
      priceOf({ model: one, quality: one.quality }) === priceOf({ model: one, quality: one.quality, references: [], fromPicture: true }) ? [] : [one.id]
    ));
    expect(differ).toEqual([]);
  });
});
