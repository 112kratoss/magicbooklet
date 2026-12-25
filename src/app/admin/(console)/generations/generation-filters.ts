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

/**
 * How "none was recorded" travels in the address, of a reason or of a model,
 * where an empty value means no filter. No group's reason can be this: every
 * number in one is written `[n]`.
 */
export const NOT_RECORDED = '0';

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
  // Not trimmed, and cut by letters as the database cuts it: a reason is matched whole.
  // It is dropped with the status it belongs to: a run that did not fail has recorded none either.
  const reason = status === 'failed' ? [...(firstParam(params.reason) ?? '')].slice(0, FAILURE_REASON_LENGTH).join('') : '';

  return {
    filters: {
      term: search,
      status,
      medium,
      reach,
      model: model === NOT_RECORDED ? null : model || undefined,
      since: adminWindowSince(when),
      reason: reason === NOT_RECORDED ? '' : reason || undefined,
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
          ...(model && !models.some((entry) => (entry.model ?? NOT_RECORDED) === model)
            ? [{ value: model, label: `${model === NOT_RECORDED ? 'Not recorded' : model} (0)` }]
            : []),
          ...models.map((entry) => ({
            value: entry.model ?? NOT_RECORDED,
            label: `${entry.model ?? 'Not recorded'} (${entry.total.toLocaleString()})`,
          })),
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
