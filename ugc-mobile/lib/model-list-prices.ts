import { creatorRunShortSummary } from '@/lib/creator-parameter-summary';
import { formatCreditCost } from '@/lib/generation-action-label';
import {
  getCatalogModel,
  type GenerationModelCatalog,
  type GenerationModelDescriptor,
  type GenerationModelQuoteBatch,
  type GenerationModelQuoteBatchEntry,
  type GenerationModelQuoteRequest,
} from '@/lib/generation-model-catalog';
import { applyCatalogModelDefaults, buildCatalogQuoteRequest } from '@/lib/generation-model-draft';
import type { CreationDraft } from '@/lib/media-creation-view-model';
import { GENERATION_MODEL_QUOTE_BATCH_MAX, type ModelCatalogSummary } from '@/lib/model-catalog/protocol';
import { recallQuotedCost, rememberQuotedCost } from '@/lib/quote-memo';

/**
 * The price on each row of the app's model list: the price of the run the creator would have after
 * picking that model, which is what Generate shows next. `useModelListPrices` runs it for the sheet.
 */

/** What the right side of a model's row says. */
export type ModelListPrice =
  /** Not in yet: a placeholder keeps its room. */
  | { status: 'pending' }
  /** The run's price, and the settings it is for. */
  | { status: 'ready'; cost: number; settings: string }
  /** This run has no price on the model (a start frame it needs, say): the row says nothing. */
  | { status: 'unpriced' }
  /** It could not be asked, offline or refused for now: the row says nothing, and the next opening asks again. */
  | { status: 'failed' };

/** By model; a model not in it is still to be priced. */
export type ModelListPrices = Record<string, ModelListPrice>;

/** The run a pick of `model` makes of this draft (`pickModel` in media-creation-screen.tsx), as the page then asks its price. */
export function modelListRun(draft: CreationDraft, model: GenerationModelDescriptor, revision: string) {
  const picked = applyCatalogModelDefaults({ ...draft, model: model.id } as CreationDraft, model, revision);
  const request = buildCatalogQuoteRequest(picked, model, revision);
  return { request, key: JSON.stringify(request), settings: creatorRunShortSummary(picked, model) };
}

/** The model in use says Generate's own price, for the settings on screen. */
export function modelInUsePrice(
  quote: { status: 'idle' | 'pending' | 'ready' | 'error'; cost: number | null },
  settings: string,
): ModelListPrice {
  if (quote.status === 'ready' && quote.cost !== null) return { status: 'ready', cost: quote.cost, settings };
  return { status: quote.status === 'error' ? 'failed' : 'pending' };
}

/** A row as a screen reader says it: the name, the word, the line, then the price with its settings. */
export function modelRowAccessibilityLabel(
  model: Pick<ModelCatalogSummary, 'displayName' | 'badge' | 'description'>,
  price: ModelListPrice | null,
): string {
  const said = price?.status === 'ready' ? `${formatCreditCost(price.cost)}, ${price.settings}` : null;
  return `${[model.displayName, model.badge, model.description, said].filter(Boolean).join('. ')}.`;
}

/** The models whose details one asking loads: two of the catalog's batches of eight, which it reads side by side. */
const DETAILS_PER_ASKING = 16;

/**
 * The models to price, cut into the requests that go out one after another, in the list's order, so
 * the top rows' prices come first. With every model's details in, a whole list is one request.
 */
export function modelListAskings(ids: readonly string[], isLoaded: (id: string) => boolean): string[][] {
  const askings: string[][] = [];
  let toLoad = 0;
  for (const id of ids) {
    const loads = !isLoaded(id);
    const open = askings.at(-1);
    if (!open || open.length >= GENERATION_MODEL_QUOTE_BATCH_MAX || (loads && toLoad >= DETAILS_PER_ASKING)) {
      askings.push([id]);
      toLoad = loads ? 1 : 0;
    } else {
      open.push(id);
      if (loads) toLoad += 1;
    }
  }
  return askings;
}

/** Refusals that are about the catalog at that moment, not about the run. */
const REFUSED_FOR_NOW = new Set(['CATALOG_CHANGED', 'CATALOG_UNAVAILABLE']);

function answeredPrice(answer: GenerationModelQuoteBatchEntry, settings: string): ModelListPrice {
  if (answer.ok) return { status: 'ready', cost: answer.quote.costCredits, settings };
  return { status: REFUSED_FOR_NOW.has(answer.code) ? 'failed' : 'unpriced' };
}

export interface ModelListPricer {
  /** Prices these models in this order, after any asked for before them; none is asked for twice. */
  ask(ids: readonly string[], isLoaded: (id: string) => boolean): void;
  /** Drops what is still on its way: nothing is reported after it. */
  stop(): void;
}

/** Prices a list's rows for one draft at one revision, a request at a time. */
export function createModelListPricer({ draft, loadDetails, quote, onPrices }: {
  draft: CreationDraft;
  /** Resolves once these models' details are in, or known to be missing; rejects when they could not be read. */
  loadDetails: (ids: string[]) => Promise<GenerationModelCatalog>;
  quote: (requests: GenerationModelQuoteRequest[], signal: AbortSignal) => Promise<GenerationModelQuoteBatch>;
  onPrices: (prices: ModelListPrices) => void;
}): ModelListPricer {
  const controller = new AbortController();
  const asked = new Set<string>();
  let last = Promise.resolve();

  const priceModels = async (ids: string[]): Promise<ModelListPrices> => {
    const catalog = await loadDetails(ids);
    const prices: ModelListPrices = {};
    const runs: Array<ReturnType<typeof modelListRun> & { id: string }> = [];
    for (const id of ids) {
      const model = getCatalogModel(catalog, id);
      const run = model ? modelListRun(draft, model, catalog.revision) : null;
      const recalled = run ? recallQuotedCost(run.key) : null;
      if (!run) prices[id] = { status: 'unpriced' };
      else if (recalled !== null) prices[id] = { status: 'ready', cost: recalled, settings: run.settings };
      else runs.push({ id, ...run });
    }
    if (runs.length === 0 || controller.signal.aborted) return prices;
    const { quotes } = await quote(runs.map((run) => run.request), controller.signal);
    // An answer belongs to a run by its place alone.
    if (quotes.length !== runs.length) throw new Error('The prices do not match the models asked for.');
    runs.forEach((run, index) => {
      const answer = quotes[index];
      // Generate finds the price here after the pick, so both say the same without asking again.
      if (answer.ok) rememberQuotedCost(run.key, answer.quote.costCredits);
      prices[run.id] = answeredPrice(answer, run.settings);
    });
    return prices;
  };

  const priceInTurn = async (askings: string[][]) => {
    let failedBefore = false;
    for (const [index, ids] of askings.entries()) {
      if (controller.signal.aborted) return;
      try {
        const prices = await priceModels(ids);
        failedBefore = false;
        if (!controller.signal.aborted) onPrices(prices);
      } catch {
        // One request can fail by itself. Two in a row are the connection or a limit, and the rest would each wait out the same failure.
        const unanswered = failedBefore ? askings.slice(index).flat() : ids;
        if (!controller.signal.aborted) onPrices(Object.fromEntries(unanswered.map((id) => [id, { status: 'failed' as const }])));
        if (failedBefore) return;
        failedBefore = true;
      }
    }
  };

  return {
    ask(ids, isLoaded) {
      const wanted = ids.filter((id) => !asked.has(id));
      wanted.forEach((id) => asked.add(id));
      last = last.then(() => priceInTurn(modelListAskings(wanted, isLoaded)));
    },
    stop() {
      controller.abort();
    },
  };
}
