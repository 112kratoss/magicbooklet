import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog, quoteGenerationModel } from '@/lib/generation-model-catalog';
import type { RemixSourceBundle } from '@/lib/remix-source';
import { FILM_BEGINS_ON, FILM_LAST_PICTURE, filmKept, filmReferencesSent, filmWordsOf, filmWordsTold, type FilmReference } from '@/lib/video-edit-film-references';
import { aspectOfSides, filmModels, filmNamesUnsent, filmReferencesOf, filmRoom, filmRun, qualityKept, qualityOf, type FilmAsk } from '@/lib/video-edit-filming';
import { catalogRunQuoteInput } from '../../ugc-mobile/lib/model-catalog/protocol';
import { suggestCreationPostTitle } from '../../ugc-mobile/lib/post-publish-policy/post-publish-policy';

const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const model = (id: string, kind: 'take' | 'next' = 'take') => filmModels(catalog.models, kind).find((one) => one.id === id)!;
const picture = (n: number, handle = `@one_${n}`): FilmReference => ({ id: `el-${n}`, name: `One ${n}`, handle, url: `https://media.example.supabase.co/${n}.png`, storagePath: `generation_inputs/user-1/${n}.png`, sourceGenerationId: null });
const ask = (over: Partial<FilmAsk> = {}): FilmAsk => ({ kind: 'take', model: model('happywan'), revision: catalog.revision, words: ' @one_1 turns. ', seconds: 5, quality: '720P', aspect: '16:9', fromPicture: false, references: [picture(1), picture(2)], ...over });
const roomOf = (id: string) => filmRoom(ask({ model: model(id), quality: model(id).quality }))!;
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
    expect(filmKept(bundle({ referenceMode: 'frames', elements: [], startFrame: { kind: 'image', url: 'https://media.example.supabase.co/start.png' } }))).toMatchObject({ references: [], lost: 0 });
    const elements = bundle().inputs.video!.elements.map((element, at) => (at === 0 ? { ...element, url: null } : element));
    expect(filmKept(bundle({ elements }))).toMatchObject({ references: [picture(2)], lost: 1 });
    expect(filmKept({ ...bundle(), inputs: {} })).toMatchObject({ references: [], others: 0, lost: 0 });
  });

  it('is its pictures as well where a clip or a sound went with them, which the site calls a run from frames', () => {
    const kept = filmKept(bundle({ referenceMode: 'frames', referenceVideos: [{ kind: 'video', url: 'x' }] }, { referenceMode: 'references' }));
    expect(kept.references).toEqual([picture(1), picture(2)]);
    expect(kept.others).toBe(1);
  });

  it('counts a picture that was never kept, for a clip filmed with pictures alone', () => {
    const issue = { restoreIssues: ['input-media-not-kept:image'] };
    expect(filmKept({ ...bundle(), ...issue }).lost).toBe(1);
    expect(filmKept({ ...bundle({ referenceMode: 'frames', elements: [] }, { referenceMode: 'references' }), ...issue }).lost).toBe(1);
    expect(filmKept({ ...bundle({ referenceMode: 'frames', elements: [] }, { referenceMode: 'frames' }), ...issue }).lost).toBe(0);
  });

  it('keeps what each picture was prepared as, and the picture it began on beside them', () => {
    const images = [{ assetId: 'asset-one', status: 'active' }, { assetId: 'asset-two', status: 'processing' }];
    const kept = filmKept(bundle({ startFrame: { kind: 'image', url: 'https://media.example.supabase.co/start.png', storagePath: 'generation_inputs/user-1/start.png' } }, { seedanceAssets: { images } }));
    expect(kept.references.map(({ assetId }) => assetId)).toEqual(['asset-one', undefined]);
    expect(kept.start).toEqual({ url: 'https://media.example.supabase.co/start.png', storagePath: 'generation_inputs/user-1/start.png', sourceGenerationId: null });
  });
});

describe('a prepared picture', () => {
  const images = [{ assetId: 'asset-one', status: 'active' }, { assetId: 'asset-two', status: 'active' }];

  it('is never another person’s: with one picture missing, none goes as what it was prepared as', () => {
    const [, second] = bundle().inputs.video!.elements;
    const kept = filmKept({ ...bundle({ elements: [second] }, { seedanceAssets: { images } }), restoreIssues: ['input-media-not-kept:image'] });
    expect(kept.references).toEqual([picture(2)]);
    expect(filmKept(bundle({ elements: [second] }, { seedanceAssets: { images } })).references).toEqual([picture(2)]);
    // One that is there and cannot be signed still has its place.
    const elements = bundle().inputs.video!.elements.map((element, at) => (at === 0 ? { ...element, url: null } : element));
    expect(filmKept(bundle({ elements }, { seedanceAssets: { images } })).references).toEqual([{ ...picture(2), assetId: 'asset-two' }]);
  });
});

describe('the picture a clip began on', () => {
  it('is said to be gone where it cannot be had, or may not have been kept', () => {
    expect(filmKept(bundle())).toMatchObject({ byPictures: true, start: null, startLost: false });
    expect(filmKept({ ...bundle({ startFrame: { kind: 'image', url: null } }), restoreIssues: ['video-start-frame'] })).toMatchObject({ start: null, startLost: 'surely' });
    expect(filmKept({ ...bundle({ referenceMode: 'frames', elements: [] }, { referenceMode: 'frames' }), restoreIssues: ['input-media-not-kept:image'] })).toMatchObject({ byPictures: false, lost: 0, startLost: 'maybe' });
  });
});

describe('what the editor says after somebody’s words', () => {
  it('never names the clip, however short the words are', () => {
    const title = (words: string) => suggestCreationPostTitle({ prompt: filmWordsTold(words), model: 'happywan', category: 'video', promptPrivate: false }).title;
    expect(title('He lands.')).toBe('He lands');
    expect(title('Jump.')).toBe('Jump');
    expect(title('He lands on the roof and runs.')).toBe('He lands on the roof and runs');
  });
});

describe('filming with them', () => {
  it('asks for a take as the clip was asked for, but for what the form was changed to', () => {
    const run = filmRun(ask({ aspect: '9:16', settings: { aspectRatio: '9:16', sound: false, resolution: '1080p', duration: 12, gone: 'x' } }), null, null);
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
    // After the words, never before them: a clip is named by the first words of its prompt.
    expect(run.prompt).toBe(`@one_1 turns.\n\n${FILM_BEGINS_ON}`);
    expect(filmWordsOf(run.prompt!)).toEqual({ words: '@one_1 turns.', toldLast: true });
    expect(filmWordsOf('@one_1 turns.')).toEqual({ words: '@one_1 turns.', toldLast: false });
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
    const room = roomOf('happywan');
    expect(filmReferencesSent(room, 'take', many)).toHaveLength(50);
    expect(filmReferencesSent(room, 'take', many)[0].handle).toBe(FILM_LAST_PICTURE);
    const going = filmReferencesSent(room, 'next', many);
    expect(going).toHaveLength(49);
    expect(going.map(({ handle }) => handle)).not.toContain(FILM_LAST_PICTURE);
    expect(filmReferencesSent(roomOf('wan-2.7'), 'next', many)).toHaveLength(5);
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
    const differ = filmModels(catalog.models, 'take').filter((one) => filmRoom(ask({ model: one, quality: one.quality }))).flatMap((one) => (
      priceOf({ model: one, quality: one.quality }) === priceOf({ model: one, quality: one.quality, references: [], fromPicture: true }) ? [] : [one.id]
    ));
    expect(differ).toEqual([]);
  });

  it('films a clip that was gone on from another on the same last picture again', () => {
    const references = [picture(0, FILM_LAST_PICTURE), picture(1)];
    const run = filmRun(ask({ references }), null, null);
    expect(run.prompt).toBe(`@one_1 turns.\n\n${FILM_BEGINS_ON}`);
    expect(run.inputs?.map((input) => 'handle' in input && input.handle)).toEqual([FILM_LAST_PICTURE, '@one_1']);
    // Left out, or filmed from the clip's first picture, nothing in the words names it.
    expect(filmRun(ask({ references: [picture(1)] }), null, null).prompt).toBe('@one_1 turns.');
    expect(filmRun(ask({ references: [], fromPicture: true }), last, null).prompt).toBe('@one_1 turns.');
  });

  it('begins a take on the picture its clip began on, where the model keeps one beside the others', () => {
    const start = { url: 'https://media.example.supabase.co/start.png', storagePath: 'generation_inputs/user-1/start.png', sourceGenerationId: null };
    const wan = { model: model('wan-2.7'), quality: model('wan-2.7').quality, start };
    expect(filmRun(ask(wan), null, null).inputs?.[0]).toEqual({ slot: 'startFrame', kind: 'image', label: 'Start frame', ...start });
    expect(filmRun(ask({ start }), null, null).inputs?.map(({ slot }) => slot)).toEqual(['imageReferences', 'imageReferences']);
    // What comes next begins on the last picture of the shot, not on the first one of its clip.
    expect(filmRun(ask({ ...wan, kind: 'next' }), last, null).inputs?.[0]).toMatchObject({ slot: 'startFrame', url: last.url });
  });

  it('stays what its clip was made from, and sends a prepared picture as what it was prepared as', () => {
    const seedance = filmModels(catalog.models, 'take').find(({ id, descriptor }) => id.startsWith('seedance-2') && filmRoom(ask({ model: { ...model('happywan'), id, descriptor } })))!;
    const references = [{ ...picture(1), assetId: 'asset-one' }, picture(2)];
    const run = filmRun(ask({ model: seedance, quality: seedance.quality, references, from: 'clip-1' }), null, null);
    expect(run.sourceGenerationId).toBe('clip-1');
    expect(run.inputs?.map((input) => 'assetId' in input && input.assetId)).toEqual(['asset-one', false]);
    // No other model knows it by that name.
    expect(filmRun(ask({ references }), null, null).inputs?.some((input) => 'assetId' in input)).toBe(false);
    expect(filmRun(ask(), null, null)).not.toHaveProperty('sourceGenerationId');
  });

  it('is in the shape the clip has: what was asked stands only where the clip came out so', () => {
    expect(filmRun(ask({ references: [], aspect: '9:16', settings: { aspectRatio: '16:9' } }), null, null).settings.aspectRatio).toBe('9:16');
    expect(aspectOfSides('9:16')).toBe('9:16');
    expect(aspectOfSides('adaptive')).toBeNull();
  });

  it('keeps the quality of a clip whose model names it by its mode, and of one chosen for another model', () => {
    const kling = model('kling-3.0-video');
    expect(qualityKept(kling, { resolution: '1080p', mode: 'pro' })).toBe('pro');
    expect(qualityOf(model('happywan'), '1080p')).toBe('1080P');
    expect(qualityOf(model('happywan'), 'pro')).toBeUndefined();
  });

  it('says which names in the words nothing goes by, as the site would refuse them', () => {
    expect(filmNamesUnsent(ask())).toEqual([]);
    expect(filmNamesUnsent(ask({ words: '@one_2 turns to @anna.' }))).toEqual(['@anna']);
    expect(filmNamesUnsent(ask({ references: [], fromPicture: true }))).toEqual(['@one_1']);
  });

  it('asks a model that takes pictures only as it is set for none of them otherwise', () => {
    const veo = model('veo-3.1');
    expect(filmReferencesOf(ask({ model: veo, quality: veo.quality }))).toHaveLength(2);
    const retired = { ...veo, descriptor: { ...veo.descriptor, inputModes: veo.descriptor.inputModes?.map((mode) => (mode.key === 'references' ? { ...mode, conditions: [{ source: 'setting' as const, key: 'mode', operator: 'in' as const, value: ['another'] }] } : mode)) } };
    expect(filmReferencesOf(ask({ model: retired, quality: veo.quality }))).toEqual([]);
  });
});
