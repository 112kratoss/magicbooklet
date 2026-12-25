import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GenerationModelCatalog, GenerationModelQuoteBatch, GenerationModelQuoteRequest } from '@/lib/generation-model-catalog';
import { createDefaultCreationDraft, type CreationDraft } from '@/lib/media-creation-view-model';
import {
  createModelListPricer,
  modelInUsePrice,
  modelListAskings,
  modelListRun,
  modelRowAccessibilityLabel,
  type ModelListPrices,
} from '@/lib/model-list-prices';
import { forgetQuotedCosts, recallQuotedCost } from '@/lib/quote-memo';
import { createPublishedDefaultsCatalog } from './fixtures/generation-model-catalog';

const published = createPublishedDefaultsCatalog();
const publishedModel = (id: string) => published.models.find((model) => model.id === id)!;
/** As many picture models as a case needs, each its own id. */
const pictureModels = (count: number) => Array.from({ length: count }, (_, index) => ({ ...publishedModel('nano-banana-2'), id: `picture-${index + 1}` }));
const catalogOf = (models: GenerationModelCatalog['models']): GenerationModelCatalog => ({ ...published, models });

const imageDraft = createDefaultCreationDraft('image');
const videoDraft = createDefaultCreationDraft('video');

type Quote = (requests: GenerationModelQuoteRequest[], signal: AbortSignal) => Promise<GenerationModelQuoteBatch>;
/** The server's answer: each run at a price of its own, in its place. */
const priced = (cost: (request: GenerationModelQuoteRequest) => number = () => 8): Quote => async (requests) => ({
  quotes: requests.map((request) => ({
    ok: true as const,
    quote: { modelId: request.modelId, catalogRevision: String(request.catalogRevision), normalizedSettings: {}, costCredits: cost(request) },
  })),
});

/** A pricer over a catalog, with what it asked for and what it reported. */
function pricerOver(models: GenerationModelCatalog['models'], { draft = imageDraft, quote = priced(), loadDetails }: {
  draft?: CreationDraft;
  quote?: Quote;
  loadDetails?: (ids: string[]) => Promise<GenerationModelCatalog>;
} = {}) {
  const loading = vi.fn(loadDetails ?? (async (_ids: string[]) => catalogOf(models)));
  const quoting = vi.fn(quote);
  const reported: ModelListPrices[] = [];
  const pricer = createModelListPricer({ draft, loadDetails: loading, quote: quoting, onPrices: (prices) => reported.push(prices) });
  return {
    pricer, loading, quoting, reported,
    asked: () => quoting.mock.calls.map(([requests]) => requests.map((request) => request.modelId)),
    prices: () => Object.assign({}, ...reported) as ModelListPrices,
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const none = () => false;
const all = () => true;

beforeEach(() => forgetQuotedCosts());

describe('the run a row prices', () => {
  it('is the draft moved onto the model, its settings fitted to it, at the catalog\'s revision', () => {
    const draft = { ...videoDraft, model: 'seedance-2', resolution: '1080p', duration: 12 };
    const run = modelListRun(draft, publishedModel('seedance-2-mini'), published.revision);

    // Seedance 2 Mini has no 1080p: the row prices what the pick would leave, and says so.
    expect(run.request).toMatchObject({ kind: 'video', modelId: 'seedance-2-mini', catalogRevision: published.revision, settings: { duration: 12 } });
    expect(run.request.settings.resolution).not.toBe('1080p');
    expect(run.settings).toBe(`${String(run.request.settings.resolution).toUpperCase()} · 12s`);
    expect(run.key).toBe(JSON.stringify(run.request));
    // The draft on screen is untouched until the pick.
    expect(draft).toMatchObject({ model: 'seedance-2', resolution: '1080p' });
  });

  it('is the same run whatever the prompt says', () => {
    const model = publishedModel('nano-banana-2');
    expect(modelListRun({ ...imageDraft, prompt: 'A bottle on linen' }, model, 'rev').key).toBe(modelListRun(imageDraft, model, 'rev').key);
  });
});

describe('the requests a list goes out in', () => {
  const ids = (count: number, from = 1) => Array.from({ length: count }, (_, index) => `m${index + from}`);

  it('is one for a list whose details are in, and another past the most runs the server prices at once', () => {
    expect(modelListAskings(ids(35), all)).toEqual([ids(35)]);
    expect(modelListAskings(ids(50), all).map((asking) => asking.length)).toEqual([48, 2]);
    expect(modelListAskings([], all)).toEqual([]);
  });

  it('ends at the sixteen models whose details still load, so the top rows are priced first', () => {
    expect(modelListAskings(ids(35), none)).toEqual([ids(16), ids(16, 17), ids(3, 33)]);
  });

  it('takes the models whose details are in along with them, in the list\'s order', () => {
    const loaded = new Set(['m1', 'm2', 'm20']);
    const askings = modelListAskings(ids(24), (id) => loaded.has(id));
    expect(askings.flat()).toEqual(ids(24));
    expect(askings.map((asking) => asking.length)).toEqual([18, 6]);
  });
});

describe('createModelListPricer', () => {
  it('prices the rows a request at a time, each once, and keeps the prices for Generate', async () => {
    const models = pictureModels(20);
    const { pricer, loading, quoting, asked, reported, prices } = pricerOver(models, { quote: priced((request) => Number(request.modelId.split('-')[1])) });
    let answer: () => void = () => undefined;
    quoting.mockImplementationOnce(async (requests, signal) => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return priced((request) => Number(request.modelId.split('-')[1]))(requests, signal);
    });

    pricer.ask(models.map((model) => model.id), none);
    await settle();
    // The second sixteen wait: neither their details nor their prices are asked for yet.
    expect(loading.mock.calls.map(([ids]) => ids.length)).toEqual([16]);
    expect(reported).toEqual([]);

    answer();
    await settle();
    expect(asked()).toEqual([models.slice(0, 16).map((model) => model.id), models.slice(16).map((model) => model.id)]);
    expect(prices()['picture-1']).toEqual({ status: 'ready', cost: 1, settings: '1K' });
    expect(prices()['picture-20']).toEqual({ status: 'ready', cost: 20, settings: '1K' });
    // Generate looks a pick's run up by its request (`lib/quote-memo.ts`).
    expect(recallQuotedCost(modelListRun(imageDraft, models[19], published.revision).key)).toBe(20);

    pricer.ask(models.map((model) => model.id), all);
    await settle();
    expect(quoting).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing it was quoted minutes ago', async () => {
    const models = pictureModels(3);
    const first = pricerOver(models);
    first.pricer.ask(['picture-1', 'picture-2'], all);
    await settle();

    const second = pricerOver(models);
    second.pricer.ask(models.map((model) => model.id), all);
    await settle();
    expect(second.asked()).toEqual([['picture-3']]);
    expect(second.prices()['picture-1']).toEqual({ status: 'ready', cost: 8, settings: '1K' });
  });

  it('says nothing for a run the server refuses or a model the catalog dropped, and tells a refusal for now from it', async () => {
    const models = pictureModels(3);
    const refusal = (code: string) => ({ ok: false as const, status: 422, code, error: 'Not this run.', fieldErrors: {} });
    const { pricer, prices } = pricerOver(models, {
      quote: async (requests, signal) => {
        const { quotes: [last] } = await priced()(requests.slice(-1), signal);
        return { quotes: [refusal('INVALID_MODEL_SETTINGS'), refusal('CATALOG_UNAVAILABLE'), last] };
      },
    });
    pricer.ask(['picture-1', 'gone', 'picture-2', 'picture-3'], all);
    await settle();

    expect(prices()).toEqual({
      'picture-1': { status: 'unpriced' },
      gone: { status: 'unpriced' },
      'picture-2': { status: 'failed' },
      'picture-3': { status: 'ready', cost: 8, settings: '1K' },
    });
  });

  it('leaves only its own rows unpriced when one request of a list fails', async () => {
    const models = pictureModels(40);
    const loadDetails = vi.fn(async (_ids: string[]) => catalogOf(models)).mockRejectedValueOnce(new Error('A bad gateway'));
    const { pricer, prices } = pricerOver(models, { loadDetails });
    pricer.ask(models.map((model) => model.id), none);
    await settle();
    expect(loadDetails).toHaveBeenCalledTimes(3);
    expect(prices()['picture-16']).toEqual({ status: 'failed' });
    expect(prices()['picture-17']).toEqual({ status: 'ready', cost: 8, settings: '1K' });
    expect(prices()['picture-40']).toEqual({ status: 'ready', cost: 8, settings: '1K' });
  });

  it('gives up on the rest of a list once two requests in a row fail, and still answers a later one', async () => {
    const models = pictureModels(60);
    const offline = new Error('offline');
    const loadDetails = vi.fn(async (_ids: string[]) => catalogOf(models)).mockRejectedValueOnce(offline).mockRejectedValueOnce(offline);
    const { pricer, quoting, prices } = pricerOver(models, { loadDetails });
    pricer.ask(models.slice(0, 50).map((model) => model.id), none);
    await settle();
    expect(loadDetails).toHaveBeenCalledTimes(2);
    expect(quoting).not.toHaveBeenCalled();
    expect(Object.values(prices())).toHaveLength(50);
    expect(Object.values(prices()).every((price) => price.status === 'failed')).toBe(true);

    // The older versions, their fold opened a moment later.
    pricer.ask(models.slice(50).map((model) => model.id), none);
    await settle();
    expect(prices()['picture-51']).toEqual({ status: 'ready', cost: 8, settings: '1K' });
  });

  it('takes no price from an answer that does not match the runs sent', async () => {
    const models = pictureModels(2);
    const { pricer, prices } = pricerOver(models, { quote: async (requests, signal) => priced()(requests.slice(1), signal) });
    pricer.ask(['picture-1', 'picture-2'], all);
    await settle();
    expect(prices()).toEqual({ 'picture-1': { status: 'failed' }, 'picture-2': { status: 'failed' } });
    // Nor keeps one for Generate: the price that came would stand under the wrong run.
    expect(recallQuotedCost(modelListRun(imageDraft, models[0], published.revision).key)).toBeNull();
  });

  it('drops what is on its way when it is stopped', async () => {
    const models = pictureModels(20);
    let answer: () => void = () => undefined;
    const { pricer, loading, quoting, reported } = pricerOver(models, {
      quote: async (requests, signal) => {
        await new Promise<void>((resolve) => { answer = resolve; });
        return priced()(requests, signal);
      },
    });
    pricer.ask(models.map((model) => model.id), none);
    await settle();
    pricer.stop();
    expect(quoting.mock.calls[0][1].aborted).toBe(true);
    answer();
    await settle();
    expect(reported).toEqual([]);
    expect(loading).toHaveBeenCalledTimes(1);
  });

  it('sends no request once stopped while the details load', async () => {
    const models = pictureModels(1);
    let load: () => void = () => undefined;
    const { pricer, quoting, reported } = pricerOver(models, {
      loadDetails: async () => {
        await new Promise<void>((resolve) => { load = resolve; });
        return catalogOf(models);
      },
    });
    pricer.ask(['picture-1'], none);
    await settle();
    pricer.stop();
    load();
    await settle();
    expect(quoting).not.toHaveBeenCalled();
    expect(reported).toEqual([]);
  });
});

describe('what a row says', () => {
  it('gives the model in use Generate\'s own price, or nothing where Generate has none', () => {
    expect(modelInUsePrice({ status: 'ready', cost: 19 }, '480P · 5s')).toEqual({ status: 'ready', cost: 19, settings: '480P · 5s' });
    expect(modelInUsePrice({ status: 'pending', cost: null }, '480P · 5s')).toEqual({ status: 'pending' });
    expect(modelInUsePrice({ status: 'idle', cost: null }, '480P · 5s')).toEqual({ status: 'pending' });
    expect(modelInUsePrice({ status: 'error', cost: null }, '480P · 5s')).toEqual({ status: 'failed' });
  });

  it('reads the name, the word, the line, and the price with its settings to a screen reader', () => {
    const model = { displayName: 'Seedance 2 Mini', badge: 'Start here', description: 'Quick clips at a low price' };
    expect(modelRowAccessibilityLabel(model, { status: 'ready', cost: 19, settings: '480P · 5s' }))
      .toBe('Seedance 2 Mini. Start here. Quick clips at a low price. 19 credits, 480P · 5s.');
    expect(modelRowAccessibilityLabel(model, { status: 'pending' })).toBe('Seedance 2 Mini. Start here. Quick clips at a low price.');
    expect(modelRowAccessibilityLabel({ ...model, badge: null, description: '' }, null)).toBe('Seedance 2 Mini.');
  });
});
