import {
  ADMIN_WINDOWS,
  ADMIN_WINDOW_LABELS,
  adminWindowSince,
  firstParam,
  pickParam,
  presentParams,
  textParam,
  type AdminWindow,
} from '@/lib/admin-filter-params';
import {
  ADMIN_GENERATION_MEDIUMS,
  ADMIN_GENERATION_REACHES,
  ADMIN_GENERATION_STATUSES,
  FAILURE_REASON_LENGTH,
  type AdminGenerationFilters,
  type AdminModelCount,
} from '@/lib/admin-generations-service';

import type { FilterSelect } from '../FilterBar';

export type GenerationFilterParams = Partial<Record<'q' | 'status' | 'type' | 'model' | 'reach' | 'when' | 'reason', string>>;

/** How "no reason was recorded" travels in the address, where an empty value means no filter. */
export const NO_REASON = 'none';

/** The Generations list's address, read once for the query, the bar and the pager. */
export function readGenerationFilters(params: GenerationFilterParams): {
  filters: AdminGenerationFilters;
  search: string;
  when: AdminWindow | undefined;
  /** For the pager's links. */
  present: Record<string, string>;
  selects: (models: AdminModelCount[]) => FilterSelect[];
} {
  const search = textParam(params.q);
  const status = pickParam(params.status, ADMIN_GENERATION_STATUSES);
  const medium = pickParam(params.type, ADMIN_GENERATION_MEDIUMS);
  const reach = pickParam(params.reach, ADMIN_GENERATION_REACHES);
  const when = pickParam(params.when, ADMIN_WINDOWS);
  const model = textParam(params.model, 120);
  // Not trimmed: a reason is matched as it was stored.
  const reason = (firstParam(params.reason) ?? '').slice(0, FAILURE_REASON_LENGTH);

  return {
    filters: {
      term: search,
      status,
      medium,
      reach,
      model: model || undefined,
      since: adminWindowSince(when),
      reason: reason === NO_REASON ? '' : reason || undefined,
    },
    search,
    when,
    present: presentParams({ q: search, status, type: medium, model, reach, when, reason }),
    selects: (models) => [
      {
        name: 'status',
        label: 'Status',
        value: status ?? '',
        options: [
          { value: '', label: 'Any' },
          { value: 'succeeded', label: 'Succeeded' },
          { value: 'failed', label: 'Failed' },
          { value: 'running', label: 'Running' },
        ],
      },
      {
        name: 'type',
        label: 'Type',
        value: medium ?? '',
        options: [
          { value: '', label: 'Any' },
          { value: 'image', label: 'Image' },
          { value: 'video', label: 'Video' },
          { value: 'motion', label: 'Motion' },
          { value: 'audio', label: 'Audio' },
        ],
      },
      {
        name: 'model',
        label: 'Model',
        value: model,
        options: [
          { value: '', label: 'Any' },
          // One picked before stays a choice though it has not run in this window.
          ...(model && !models.some((entry) => entry.model === model) ? [{ value: model, label: `${model} (0)` }] : []),
          ...models.map((entry) => ({ value: entry.model, label: `${entry.model} (${entry.total.toLocaleString()})` })),
        ],
      },
      {
        name: 'reach',
        label: 'Shared',
        value: reach ?? '',
        options: [
          { value: '', label: 'Any' },
          { value: 'public', label: 'Public' },
          { value: 'private', label: 'Private' },
          { value: 'removed', label: 'Removed by moderation' },
        ],
      },
      {
        name: 'when',
        label: 'Created',
        value: when ?? '',
        options: [
          { value: '', label: 'Any time' },
          ...ADMIN_WINDOWS.map((value) => ({ value, label: ADMIN_WINDOW_LABELS[value] })),
        ],
      },
    ],
  };
}
