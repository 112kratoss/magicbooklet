import {
  ADMIN_CONTACT_FILTERS,
  CONTACT_PAGE_SIZE,
  type AdminContactFilter,
} from '@/lib/admin-contact-service';
import { pickParam, presentParams } from '@/lib/admin-filter-params';

import { parseOffset } from '../AdminUi';

/** What the Support page shows of the contact form's messages: which of them, and from where. */
type ContactView = { filter: AdminContactFilter; offset: number };

export function readContactView(params: { queue?: string; contact?: string }): ContactView {
  return {
    filter: pickParam(params.queue, ADMIN_CONTACT_FILTERS) ?? 'open',
    offset: parseOffset(params.contact, CONTACT_PAGE_SIZE),
  };
}

/** The view as the address says it. The first page of the open messages is the default, and says nothing. */
export function contactParams({ filter, offset }: ContactView): Record<string, string> {
  return presentParams({
    queue: filter === 'open' ? undefined : filter,
    contact: offset > 0 ? String(offset) : undefined,
  });
}

/** A link to the view that lands on the messages, which are far down the page. */
export function contactHref(view: ContactView, otherParams: Record<string, string> = {}): string {
  const query = new URLSearchParams({ ...otherParams, ...contactParams(view) }).toString();
  return `/admin/support${query ? `?${query}` : ''}#contact`;
}
