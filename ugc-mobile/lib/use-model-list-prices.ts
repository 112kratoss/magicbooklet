import { useEffect, useMemo, useRef, useState } from 'react';

import type { MagicbookletApiClient } from '@/lib/api-client';
import { creatorRunShortSummary } from '@/lib/creator-parameter-summary';
import { getCatalogModel, type GenerationModelCatalog } from '@/lib/generation-model-catalog';
import type { CreationDraft } from '@/lib/media-creation-view-model';
import { createModelListPricer, modelInUsePrice, type ModelListPricer, type ModelListPrices } from '@/lib/model-list-prices';

/** What the page prices its own run with, which its model list prices every other model's with. */
export interface ModelListPricing {
  api: Pick<MagicbookletApiClient, 'quoteGenerationModels'>;
  catalog: GenerationModelCatalog | null;
  draft: CreationDraft;
  loadDetails: (ids: string[], options: { quiet: boolean }) => Promise<GenerationModelCatalog>;
  /** Generate's price, and how many times it has been asked again: after a refusal no earlier price stands. */
  quote: Parameters<typeof modelInUsePrice>[0] & { attempt: number };
  /** Generate has no price to ask for yet: motion before its clip and picture. */
  inputsMissing: boolean;
  /** Generate's price waits: the catalog's revision is being read, or a remix's source is on its way. */
  held: boolean;
}

/** The prices in hand, and the runs they are for: this draft, at this revision, on each model. */
interface KnownPrices {
  runs: string | null;
  prices: ModelListPrices;
}

const NONE: ModelListPrices = {};

function withPrices(known: KnownPrices, runs: string, prices: ModelListPrices): KnownPrices {
  return { runs, prices: known.runs === runs ? { ...known.prices, ...prices } : prices };
}

/**
 * The prices of the model list's rows (`lib/model-list-prices.ts`), asked for once the sheet is at
 * rest, so that opening it does not stutter, and only for the rows it draws. They are kept: opened
 * again on the same draft and catalog, the list asks for nothing. Null while no row has one to say.
 */
export function useModelListPrices({ visible, settled, modelIds, selectedId, pricing }: {
  visible: boolean;
  settled: boolean;
  /** The models drawn, in the list's order. */
  modelIds: string[];
  /** The model in use. */
  selectedId: string;
  pricing: ModelListPricing;
}): ModelListPrices | null {
  const { api, catalog, draft, loadDetails, inputsMissing, held } = pricing;
  const { status, cost, attempt } = pricing.quote;
  // By content: the page makes its drafts again, unchanged, each time the catalog gains details.
  const runs = useMemo(
    () => visible && catalog ? JSON.stringify([attempt, catalog.revision, draft]) : null,
    [attempt, catalog, draft, visible],
  );
  const [known, setKnown] = useState<KnownPrices>({ runs: null, prices: NONE });

  const modelInUse = catalog ? getCatalogModel(catalog, selectedId) : null;
  const settings = modelInUse ? creatorRunShortSummary(draft, modelInUse) : '';
  // Kept with the others' and only while the sheet is open: a pick changes the draft as the sheet
  // leaves, and its rows go on saying what they said.
  useEffect(() => {
    if (runs === null) return;
    setKnown((current) => withPrices(current, runs, { [selectedId]: modelInUsePrice({ status, cost }, settings) }));
  }, [cost, runs, selectedId, settings, status]);

  const asking = settled && !held && !inputsMissing ? runs : null;
  const pricer = useRef<ModelListPricer | null>(null);
  useEffect(() => {
    if (asking === null) return;
    const started = createModelListPricer({
      draft,
      loadDetails: (ids) => loadDetails(ids, { quiet: true }),
      quote: (requests, signal) => api.quoteGenerationModels(requests, signal),
      onPrices: (prices) => setKnown((current) => withPrices(current, asking, prices)),
    });
    pricer.current = started;
    return () => {
      started.stop();
      pricer.current = null;
    };
    // `asking` holds the draft, by content.
  }, [api, asking, loadDetails]);

  const drawn = modelIds.join(',');
  useEffect(() => {
    if (asking === null) return;
    const prices = known.runs === asking ? known.prices : NONE;
    pricer.current?.ask(
      modelIds.filter((id) => id !== selectedId && (!prices[id] || prices[id].status === 'failed')),
      (id) => Boolean(catalog && getCatalogModel(catalog, id)),
    );
    // Asked for as rows are drawn, not as prices land: a price that failed waits for the next opening.
  }, [api, asking, drawn, loadDetails, selectedId]);

  if (inputsMissing) return null;
  return runs === null || known.runs === runs ? known.prices : NONE;
}
