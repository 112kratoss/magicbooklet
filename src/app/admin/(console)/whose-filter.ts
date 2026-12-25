import type { FilterSelect } from './FilterBar';

/** Left out, a list is everyone's. `others` leaves out our own accounts (`admin_is_own`). */
export const ADMIN_WHOSE = ['others'] as const;
export type AdminWhose = (typeof ADMIN_WHOSE)[number];

/** On the lists of everyone's work; a person's own page has no use for it. */
export function whoseSelect(value: AdminWhose | undefined): FilterSelect {
  return {
    name: 'whose',
    label: 'Whose',
    value: value ?? '',
    options: [
      { value: '', label: 'Everyone’s' },
      { value: 'others', label: 'Without our own' },
    ],
  };
}
