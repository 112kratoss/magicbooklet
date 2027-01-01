import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { applyCatalogModelDefaults } from '@/lib/generation-model-draft';
import type { GenerationModelCatalog, GenerationModelQuoteBatch, GenerationModelQuoteRequest } from '@/lib/generation-model-catalog';
import { createDefaultCreationDraft, type VideoCreationDraft } from '@/lib/media-creation-view-model';
import type { ModelListPrices } from '@/lib/model-list-prices';
import { forgetQuotedCosts } from '@/lib/quote-memo';
import { useModelListPrices, type ModelListPricing } from '@/lib/use-model-list-prices';
import { createPublishedDefaultsCatalog } from './fixtures/generation-model-catalog';

const catalog = createPublishedDefaultsCatalog();
const model = (id: string) => catalog.models.find((entry) => entry.id === id)!;
/** Three video models: the one in use, and two to price. */
const LIST = ['seedance-2-mini', 'seedance-2', 'kling-3.0-video'];

const draft = () => applyCatalogModelDefaults({ ...createDefaultCreationDraft('video'), resolution: '480p' }, model('seedance-2-mini'), catalog.revision) as VideoCreationDraft;
const cost = (request: GenerationModelQuoteRequest) => (request.modelId === 'seedance-2' ? 60 : 30) + Number(request.settings.duration);

const quoteGenerationModels = vi.fn<ModelListPricing['api']['quoteGenerationModels']>();
const loadDetails = vi.fn<ModelListPricing['loadDetails']>();
const api = { quoteGenerationModels };

const pricing = (extra: Partial<ModelListPricing> = {}): ModelListPricing => ({
  api, catalog, draft: draft(), loadDetails, quote: { status: 'ready', cost: 19, attempt: 0 }, inputsMissing: false, held: false, ...extra,
});

type Props = Parameters<typeof useModelListPrices>[0];

let tree: renderer.ReactTestRenderer | null = null;
let latest: ModelListPrices | null = null;
/** What each render was given, in order, so a case can look at the first one of an opening. */
let renders: Array<ModelListPrices | null> = [];
function Probe(props: Props) {
  latest = useModelListPrices(props);
  renders.push(latest);
  return null;
}
const AT_REST: Props = { visible: true, settled: true, modelIds: LIST, selectedId: 'seedance-2-mini', pricing: pricing() };
const show = async (props: Partial<Props> = {}) => {
  await renderer.act(async () => {
    const element = <Probe {...AT_REST} pricing={pricing()} {...props} />;
    if (tree) tree.update(element);
    else tree = renderer.create(element);
  });
};
const asked = () => quoteGenerationModels.mock.calls.map(([requests]) => requests.map((request) => request.modelId));

beforeEach(() => {
  forgetQuotedCosts();
  renders = [];
  loadDetails.mockReset().mockImplementation(async () => catalog);
  quoteGenerationModels.mockReset().mockImplementation(async (requests): Promise<GenerationModelQuoteBatch> => ({
    quotes: requests.map((request) => ({
      ok: true as const,
      quote: { modelId: request.modelId, catalogRevision: String(request.catalogRevision), normalizedSettings: {}, costCredits: cost(request) },
    })),
  }));
});
afterEach(async () => {
  await renderer.act(async () => tree?.unmount());
  tree = null;
});

describe('useModelListPrices', () => {
  it('asks for nothing until the sheet is at rest, then for every row but the model in use, which says Generate\'s price', async () => {
    await show({ settled: false });
    expect(loadDetails).not.toHaveBeenCalled();
    expect(asked()).toEqual([]);
    expect(latest).toEqual({ 'seedance-2-mini': { status: 'ready', cost: 19, settings: '480P · 5s' } });

    await show();
    expect(loadDetails).toHaveBeenCalledWith(['seedance-2', 'kling-3.0-video'], { quiet: true });
    expect(asked()).toEqual([['seedance-2', 'kling-3.0-video']]);
    expect(latest).toEqual({
      'seedance-2-mini': { status: 'ready', cost: 19, settings: '480P · 5s' },
      'seedance-2': { status: 'ready', cost: 65, settings: '480P · 5s' },
      'kling-3.0-video': { status: 'ready', cost: 35, settings: '720P · 5s' },
    });
  });

  it('asks for nothing again while the sheet stays open, or when it is opened again with nothing changed', async () => {
    await show();
    const prices = latest;
    // The catalog gained details: the page hands its draft on again, unchanged, in an object of its own.
    await show({ pricing: pricing({ catalog: { ...catalog } }) });
    expect(latest).toEqual(prices);

    await show({ visible: false, settled: false });
    renders = [];
    await show({ settled: false });
    // From its first frame, not once it is at rest.
    expect(renders[0]).toEqual(prices);
    await show();
    expect(asked()).toHaveLength(1);
    expect(loadDetails).toHaveBeenCalledTimes(1);
  });

  it('prices again when the draft changes, and drops the answer to the one before', async () => {
    let answer: (value: GenerationModelQuoteBatch) => void = () => undefined;
    quoteGenerationModels.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    await show();
    const signal = quoteGenerationModels.mock.calls[0][1]!;

    await show({ pricing: pricing({ draft: { ...draft(), duration: 10 } }) });
    expect(signal.aborted).toBe(true);
    expect(latest?.['seedance-2']).toEqual({ status: 'ready', cost: 70, settings: '480P · 10s' });

    const refused = { ok: false as const, code: 'INVALID_MODEL_SETTINGS', error: '' };
    await renderer.act(async () => answer({ quotes: [refused, refused] }));
    expect(latest?.['seedance-2']).toEqual({ status: 'ready', cost: 70, settings: '480P · 10s' });
  });

  it('never says the last draft\'s prices for a new one, not for a frame', async () => {
    await show();
    expect(latest?.['seedance-2']).toEqual({ status: 'ready', cost: 65, settings: '480P · 5s' });
    renders = [];
    await show({ pricing: pricing({ draft: { ...draft(), duration: 10 } }) });
    expect(renders[0]).toEqual({});
    expect(renders.map((prices) => prices?.['seedance-2']).filter((price) => price?.status === 'ready' && price.cost === 65)).toEqual([]);
  });

  it.each([
    ['a new revision', () => ({ catalog: { ...catalog, revision: 'next-release' } as GenerationModelCatalog })],
    ['a refusal at the price shown', () => ({ quote: { status: 'pending' as const, cost: null, attempt: 1 } })],
  ])('prices again after %s', async (_name, change) => {
    await show();
    forgetQuotedCosts();
    loadDetails.mockImplementation(async () => ({ ...catalog, ...(change() as { catalog?: GenerationModelCatalog }).catalog }));
    await show({ pricing: pricing(change()) });
    expect(asked()).toHaveLength(2);
    expect(quoteGenerationModels.mock.calls[1][0]).toHaveLength(2);
  });

  it('asks only for the rows a fold or a search brings', async () => {
    await show({ modelIds: LIST.slice(0, 2) });
    expect(asked()).toEqual([['seedance-2']]);
    await show();
    expect(asked()).toEqual([['seedance-2'], ['kling-3.0-video']]);
    // A search that narrows the list, and letting it go again, bring nothing new.
    await show({ modelIds: ['kling-3.0-video'] });
    await show();
    expect(asked()).toHaveLength(2);
  });

  it('says nothing for a request that failed, and asks again only at the next opening', async () => {
    quoteGenerationModels.mockRejectedValueOnce(new Error('offline'));
    await show();
    expect(latest?.['seedance-2']).toEqual({ status: 'failed' });
    await show({ modelIds: LIST.slice(0, 2) });
    await show();
    expect(asked()).toHaveLength(1);

    await show({ visible: false, settled: false });
    await show();
    expect(asked()).toEqual([['seedance-2', 'kling-3.0-video'], ['seedance-2', 'kling-3.0-video']]);
    expect(latest?.['seedance-2']).toMatchObject({ status: 'ready' });
  });

  it('asks no more once the sheet leaves, and its rows go on saying what they said through a pick', async () => {
    await show();
    const prices = latest;
    // The pick has changed the draft and its price is on its way, with the sheet still sliding out.
    const picked = applyCatalogModelDefaults({ ...draft(), model: 'seedance-2' }, model('seedance-2'), catalog.revision);
    await show({ visible: false, settled: false, selectedId: 'seedance-2', pricing: pricing({ draft: picked, quote: { status: 'pending', cost: null, attempt: 0 } }) });
    expect(latest).toEqual(prices);
    expect(asked()).toHaveLength(1);
  });

  it('keeps no price of an earlier opening in a sheet that leaves before its own are in', async () => {
    await show();
    await show({ visible: false, settled: false });
    const changed = () => pricing({ draft: { ...draft(), duration: 10 } });
    await show({ settled: false, pricing: changed() });
    await show({ visible: false, settled: false, pricing: changed() });
    expect(latest).toEqual({ 'seedance-2-mini': { status: 'ready', cost: 19, settings: '480P · 10s' } });
  });

  it('gives up a request on its way when the sheet closes', async () => {
    quoteGenerationModels.mockImplementationOnce(() => new Promise(() => undefined));
    await show();
    await show({ visible: false, settled: false });
    expect(quoteGenerationModels.mock.calls[0][1]!.aborted).toBe(true);
  });

  it('waits while Generate\'s own price waits for the catalog or a remix', async () => {
    await show({ pricing: pricing({ held: true, quote: { status: 'idle', cost: null, attempt: 0 } }) });
    expect(asked()).toEqual([]);
    expect(latest).toEqual({ 'seedance-2-mini': { status: 'pending' } });
    await show();
    expect(asked()).toHaveLength(1);
  });

  it('has no price for any row, and asks for none, while the run lacks its inputs', async () => {
    const motion = createDefaultCreationDraft('motion');
    await show({
      modelIds: ['kling-2.6', 'kling-3.0'],
      selectedId: 'kling-2.6',
      pricing: pricing({ draft: { ...motion, model: 'kling-2.6' }, inputsMissing: true, quote: { status: 'idle', cost: null, attempt: 0 } }),
    });
    expect(latest).toBeNull();
    expect(asked()).toEqual([]);
    expect(loadDetails).not.toHaveBeenCalled();
  });
});
