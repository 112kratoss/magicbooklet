import {
  ADMIN_WINDOWS,
  ADMIN_WINDOW_LABELS,
  adminWindowSince,
  pickParam,
  presentParams,
  textParam,
} from '@/lib/admin-filter-params';
import {
  ADMIN_POST_KINDS,
  ADMIN_POST_ORIGINS,
  ADMIN_POST_SORTS,
  ADMIN_POST_STATES,
  type AdminPostFilters,
} from '@/lib/admin-posts-service';

import type { FilterSelect } from '../FilterBar';

export type PostFilterParams = Partial<Record<'q' | 'state' | 'kind' | 'origin' | 'when' | 'sort', string>>;

/** The Posts list's address, read once for the query, the bar and the pager. */
export function readPostFilters(params: PostFilterParams): {
  filters: AdminPostFilters;
  selects: FilterSelect[];
  search: string;
  /** For the pager's links. */
  present: Record<string, string>;
} {
  const search = textParam(params.q);
  const state = pickParam(params.state, ADMIN_POST_STATES);
  const kind = pickParam(params.kind, ADMIN_POST_KINDS);
  const origin = pickParam(params.origin, ADMIN_POST_ORIGINS);
  const when = pickParam(params.when, ADMIN_WINDOWS);
  const sort = pickParam(params.sort, ADMIN_POST_SORTS);

  return {
    filters: { term: search, state, kind, origin, since: adminWindowSince(when), sort },
    search,
    present: presentParams({ q: search, state, kind, origin, when, sort }),
    selects: [
      {
        name: 'state',
        label: 'State',
        value: state ?? '',
        options: [
          { value: '', label: 'Any' },
          { value: 'public', label: 'Public' },
          { value: 'unlisted', label: 'Link only' },
          { value: 'private', label: 'Private' },
          { value: 'reported', label: 'Reported' },
          { value: 'hidden', label: 'Hidden by moderation' },
          { value: 'archived', label: 'Archived by its creator' },
        ],
      },
      {
        name: 'kind',
        label: 'Type',
        value: kind ?? '',
        options: [
          { value: '', label: 'Any' },
          { value: 'image', label: 'Image' },
          { value: 'video', label: 'Video' },
          { value: 'text', label: 'Text' },
        ],
      },
      {
        name: 'origin',
        label: 'Made',
        value: origin ?? '',
        options: [
          { value: '', label: 'Anywhere' },
          { value: 'here', label: 'In Magic Booklet' },
          { value: 'elsewhere', label: 'Elsewhere' },
        ],
      },
      {
        name: 'when',
        label: 'Posted',
        value: when ?? '',
        options: [
          { value: '', label: 'Any time' },
          ...ADMIN_WINDOWS.map((value) => ({ value, label: ADMIN_WINDOW_LABELS[value] })),
        ],
      },
      {
        name: 'sort',
        label: 'Sort by',
        value: sort && sort !== 'newest' ? sort : '',
        options: [
          { value: '', label: 'Newest' },
          { value: 'views', label: 'Most views' },
          { value: 'saves', label: 'Most saves' },
          { value: 'comments', label: 'Most comments' },
          { value: 'reports', label: 'Most reports' },
        ],
      },
    ],
  };
}
