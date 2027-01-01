import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  type CatalogControl,
  type GenerationModelDescriptor,
  type GenerationModelKind,
} from '@/lib/generation-model-catalog';
import { selectWhatsNewModels } from '@/lib/home-dashboard';
import { withModelAbout } from '@/lib/model-about';
import { MODEL_LISTS, buildListedGenerationModelCatalog } from '@/lib/model-list-order';
import { modelListPart, modelListSections, modelSearchText } from '../../ugc-mobile/lib/model-list-sections/model-list-sections';

/**
 * The model lists people see: the order, words and lines `src/lib/model-list-order.ts` lays over
 * the code catalog, which a release publishes.
 */

const code = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const listed = buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const KINDS = ['image', 'video', 'motion'] as const satisfies readonly GenerationModelKind[];

const namesOf = (kind: GenerationModelKind) => {
  const list = MODEL_LISTS[kind];
  return [...list.recommended.map(({ id }) => id), ...list.more.map(({ id }) => id), ...list.older.map(([id]) => id)];
};
const modelsOf = (kind: GenerationModelKind) => listed.models.filter((model) => model.kind === kind);
const model = (id: string) => listed.models.find((candidate) => candidate.id === id)!;

describe('a search of the model lists', () => {
  /** Found by what each row says today: the short line, and the sentence sent with it. */
  const found = (query: string) => listed.models.filter((candidate) => modelSearchText(withModelAbout(candidate)).includes(query)).map(({ id }) => id);

  it.each(['audio', 'google', 'bytedance', 'alibaba', 'start frame', 'references', 'typography', 'edit', 'multi-shot', 'xai'])('finds by "%s" every model it found before the lines were short', (query) => {
    const before = code.models.filter(({ displayName, description }) => `${displayName} ${description}`.toLowerCase().includes(query)).map(({ id }) => id);
    expect(before.length).toBeGreaterThan(0);
    expect(found(query)).toEqual(expect.arrayContaining(before));
  });

  it('finds by the word beside a name and by the short line too', () => {
    expect(found('live action')).toEqual(['happywan', 'seedance-2-5']);
    expect(found('newer version: pixverse v7')).toEqual(['pixverse-v6-max', 'pixverse-v6']);
  });

  it('reads a row with no word and no sentence, as an earlier server sends it', () => {
    expect(modelSearchText({ displayName: 'Kling 4.0', description: 'Sound built in', badge: null })).toBe('kling 4.0 sound built in');
  });
});

describe('the model lists', () => {
  it.each(KINDS)('names every offered %s model once, and no other', (kind) => {
    expect([...namesOf(kind)].sort()).toEqual(
      code.models.filter((candidate) => candidate.kind === kind).map(({ id }) => id).sort(),
    );
  });

  it.each(KINDS)('puts the default %s model first, as the place to start', (kind) => {
    expect(modelsOf(kind)[0].id).toBe(code.defaults[kind]);
    expect(modelsOf(kind)[0]).toMatchObject({ badge: 'Start here', recommended: true, sortOrder: 0 });
  });

  it.each(KINDS)('publishes the %s picks in the order they are written, and every other part newest first', (kind) => {
    const { recommended, more, older } = MODEL_LISTS[kind];
    // The code catalog numbers a model by its launch: its place among its tool's models in models.ts.
    const launched = new Map(code.models.map(({ id, sortOrder }) => [id, sortOrder]));
    const newestFirst = (ids: string[]) => [...ids].sort((a, b) => launched.get(b)! - launched.get(a)!);
    const order = [
      ...recommended.map(({ id }) => id),
      ...newestFirst(more.map(({ id }) => id)),
      ...newestFirst(older.map(([id]) => id)),
    ];
    expect(modelsOf(kind).map(({ id }) => id)).toEqual(order);
    // Written in the order they are shown, so the file reads as the list does.
    expect(namesOf(kind)).toEqual(order);
  });

  it('gives every model a place of its own, inside its part\'s numbers', () => {
    for (const kind of KINDS) {
      const places = modelsOf(kind).map(({ sortOrder }) => sortOrder);
      expect(new Set(places).size).toBe(places.length);
      const { recommended, more, older } = MODEL_LISTS[kind];
      const part = (id: string) => modelListPart({ ...model(id), recommended: recommended.some((pick) => pick.id === id) });
      expect(new Set(recommended.map(({ id }) => part(id)))).toEqual(new Set(['recommended']));
      expect(new Set(more.map(({ id }) => part(id)))).toEqual(new Set(more.length > 0 ? ['more'] : []));
      expect(new Set(older.map(([id]) => part(id)))).toEqual(new Set(older.length > 0 ? ['older'] : []));
    }
  });

  it('splits the image and video lists in three and leaves motion whole', () => {
    const parts = (kind: GenerationModelKind) => (
      modelListSections(modelsOf(kind)).map(({ part, models }) => [part, models.map(({ id }) => id)])
    );
    for (const kind of ['image', 'video'] as const) {
      const list = MODEL_LISTS[kind];
      expect(parts(kind)).toEqual([
        ['recommended', list.recommended.map(({ id }) => id)],
        ['more', list.more.map(({ id }) => id)],
        ['older', list.older.map(([id]) => id)],
      ]);
    }
    expect(parts('motion')).toEqual([['all', ['kling-2.6', 'kling-3.0']]]);
    expect(modelsOf('motion').map(({ recommended }) => recommended)).toEqual([true, false]);
  });

  it('names a current model of the same tool as each older version\'s newer one', () => {
    for (const kind of KINDS) {
      const { recommended, more, older } = MODEL_LISTS[kind];
      const current = new Set([...recommended, ...more].map(({ id }) => id));
      for (const [id, newerId] of older) {
        expect(current.has(newerId), `${id} → ${newerId}`).toBe(true);
        expect(model(id).description).toBe(`Newer version: ${model(newerId).displayName}`);
      }
    }
  });

  // The app's selection is held to the web's by contracts/whats-new-models-v1.json.
  it('keeps New to four models, which What\'s new shows in full', () => {
    const fresh = listed.models.filter(({ badge }) => badge?.toLowerCase() === 'new').map(({ id }) => id).sort();
    expect(fresh.length).toBeGreaterThan(0);
    expect(fresh.length).toBeLessThanOrEqual(4);
    expect(selectWhatsNewModels(listed.models).map(({ id }) => id).sort()).toEqual(fresh);
  });

  it('gives each model a line that fits a phone row beside its price, and a word that fits its name', () => {
    for (const { id, badge, description } of listed.models) {
      expect(description.length, `${id}: ${description}`).toBeLessThanOrEqual(42);
      expect(description, id).not.toMatch(/[.!]$/);
      expect((badge ?? '').length, `${id}: ${badge}`).toBeLessThanOrEqual(12);
    }
  });

  it('changes nothing of a model but its place, word and line', () => {
    const rest = (descriptor: GenerationModelDescriptor) => ({
      ...descriptor, sortOrder: null, badge: null, recommended: null, description: null,
    });
    const byId = (models: GenerationModelDescriptor[]) => new Map(models.map((entry) => [entry.id, rest(entry)]));
    expect(byId(listed.models)).toEqual(byId(code.models));
    expect({ ...listed, models: null }).toEqual({ ...code, models: null });
  });

  it('leaves a model no platform offers as the code catalog has it', () => {
    const all = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2, includeUnavailable: true });
    const offered = new Set(code.models.map(({ id }) => id));
    const retired = all.models.filter(({ id }) => !offered.has(id));
    expect(retired.length).toBeGreaterThan(0);
    const after = new Map(
      buildListedGenerationModelCatalog({ platform: 'web', schemaVersion: 2, includeUnavailable: true })
        .models.map((entry) => [entry.id, entry]),
    );
    for (const entry of retired) expect(after.get(entry.id)).toEqual(entry);
  });
});

/** The figures a line or word names, held to the model's own published settings. */
describe('the figures in the lines', () => {
  const control = (id: string, key: string): CatalogControl | undefined => (
    model(id).controls.find((candidate) => candidate.key === key)
  );
  const lengths = (id: string): { min: number; max: number } => {
    const duration = control(id, 'duration');
    if (duration?.type === 'integer') return { min: duration.min, max: duration.max };
    if (duration?.type !== 'choice') throw new Error(`${id} publishes no length`);
    const values = duration.options.map(({ value }) => Number(value));
    return { min: Math.min(...values), max: Math.max(...values) };
  };
  const pixels = (value: string) => (/k$/i.test(value) ? Number.parseFloat(value) * 1000 : Number.parseInt(value, 10));
  const resolutions = (id: string): number[] => {
    const resolution = control(id, 'resolution');
    if (resolution?.type !== 'choice') throw new Error(`${id} publishes no resolutions`);
    return resolution.options.map(({ value }) => pixels(value)).filter(Number.isFinite);
  };

  it.each(listed.models.map(({ id, badge, description }) => [id, `${badge ?? ''} ${description}`.trim()] as const))(
    '%s: %s',
    (id, text) => {
      const words = MODEL_LISTS[model(id).kind].older.some(([older]) => older === id) ? '' : text;
      for (const [, most] of words.matchAll(/up to (?:(\d+) s\b)/gi)) expect(Number(most), words).toBe(lengths(id).max);
      for (const [, least, most] of words.matchAll(/(\d+) to (\d+) s\b/g)) {
        expect({ min: Number(least), max: Number(most) }, words).toEqual(lengths(id));
      }
      for (const [, only] of words.matchAll(/^(\d+) s clips/g)) {
        expect({ min: Number(only), max: Number(only) }, words).toEqual(lengths(id));
      }
      const named = [...words.matchAll(/\b(\d+)(K|p)\b/g)].map(([, figure, unit]) => pixels(`${figure}${unit}`));
      if (named.length > 0) expect(Math.max(...named), words).toBe(Math.max(...resolutions(id)));
      for (const figure of named) expect(resolutions(id), words).toContain(figure);
      for (const [, most] of words.matchAll(/up to (\d+) (?:reference )?pictures/gi)) {
        expect(model(id).inputs.imageReferences?.max, words).toBe(Number(most));
      }
    },
  );

  it('reads every kind of figure at least once', () => {
    const text = listed.models.map(({ badge, description }) => `${badge ?? ''} ${description}`).join('\n');
    for (const figure of [/up to \d+ s\b/i, /\d+ to \d+ s\b/, /\d+ s clips/, /\d+K\b/, /\d+p\b/, /up to \d+ pictures/, /\d+ reference pictures/]) {
      expect(text).toMatch(figure);
    }
  });
});
