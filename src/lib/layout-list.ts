// The list of a creator's layouts on /create-layout: what the server's answer holds, what a row
// says, what a new name may be, and which of the page's two faces an address asks for. Pure: no
// React, no fetch, and no import of the studio's engine: the list is drawn before the studio's code
// is fetched, so the one rule it shares with the engine (a name) is written here and held equal to
// the engine's by layout-list.test.ts.

export interface LayoutListItem {
  id: string;
  title: string;
  docVersion: number;
  scenes: number;
  shots: number;
  subjects: number;
  updatedAt: string;
}

export interface LayoutListPage {
  layouts: LayoutListItem[];
  /** How many layouts one account keeps. */
  limit: number;
}

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0);

function readItem(value: unknown): LayoutListItem | null {
  if (typeof value !== 'object' || value === null) return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== 'string' || row.id === '' || typeof row.docVersion !== 'number') return null;
  const summary = (typeof row.summary === 'object' && row.summary !== null ? row.summary : {}) as Record<string, unknown>;
  return {
    id: row.id,
    title: typeof row.title === 'string' ? row.title : '',
    docVersion: row.docVersion,
    scenes: count(summary.scenes),
    shots: count(summary.shots),
    subjects: count(summary.subjects),
    updatedAt: typeof row.updatedAt === 'string' ? row.updatedAt : '',
  };
}

/** `GET /api/layouts`, read without trusting it: a row that is not a layout is left out. */
export function readLayoutListPage(body: unknown): LayoutListPage | null {
  if (typeof body !== 'object' || body === null) return null;
  const { layouts, limit } = body as { layouts?: unknown; limit?: unknown };
  if (!Array.isArray(layouts)) return null;
  const rows = layouts.map(readItem).filter((row): row is LayoutListItem => row !== null);
  return { layouts: rows, limit: count(limit) };
}

/** Whether the account has room for one more. A limit of 0 is a limit nobody stated. */
export const layoutListIsFull = (page: LayoutListPage): boolean => page.limit > 0 && page.layouts.length >= page.limit;

export type LayoutAge =
  | { unit: 'now' }
  | { unit: 'minutes' | 'hours' | 'days'; n: number }
  /** Older than a week: said as a date. */
  | { unit: 'date'; at: Date }
  | { unit: 'unknown' };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How long ago a layout was last changed, in the largest unit that fits. */
export function layoutAge(updatedAt: string, now: number): LayoutAge {
  const at = Date.parse(updatedAt);
  if (!Number.isFinite(at)) return { unit: 'unknown' };
  // A clock a little ahead of the server's is "now", not a time to come.
  const elapsed = Math.max(0, now - at);
  if (elapsed < MINUTE) return { unit: 'now' };
  if (elapsed < HOUR) return { unit: 'minutes', n: Math.floor(elapsed / MINUTE) };
  if (elapsed < DAY) return { unit: 'hours', n: Math.floor(elapsed / HOUR) };
  if (elapsed < 7 * DAY) return { unit: 'days', n: Math.floor(elapsed / DAY) };
  return { unit: 'date', at: new Date(at) };
}

/** `LAYOUT_LIMITS.nameLength` and `isLayoutPlainText` of layout-doc-limits.ts, restated. */
export const LAYOUT_TITLE_MAX_LENGTH = 60;
const CONTROL_OR_MARKUP = /[\u0000-\u001f\u007f<>]/;

export type LayoutTitleCheck =
  | { ok: true; title: string }
  | { ok: false; why: 'empty' | 'tooLong' | 'notPlain' };

/**
 * A name typed for a layout, as the server will take it: trimmed, 1 to 60 characters, plain text.
 * The server is the authority (`checkTitle` in layout-project-service.ts); this says the same thing
 * before the request is sent.
 */
export function checkLayoutTitle(typed: string): LayoutTitleCheck {
  const title = typed.trim();
  if (title === '') return { ok: false, why: 'empty' };
  if (title.length > LAYOUT_TITLE_MAX_LENGTH) return { ok: false, why: 'tooLong' };
  if (CONTROL_OR_MARKUP.test(title)) return { ok: false, why: 'notPlain' };
  return { ok: true, title };
}

/** The list after a rename the server took: the row renamed, at its new version, first. */
export function withLayoutRenamed(
  page: LayoutListPage,
  renamed: { id: string; title: string; docVersion: number; updatedAt: string },
): LayoutListPage {
  const row = page.layouts.find((layout) => layout.id === renamed.id);
  if (!row) return page;
  const others = page.layouts.filter((layout) => layout.id !== renamed.id);
  // The server lists the layout changed last first, and a rename is a change.
  return { ...page, layouts: [{ ...row, ...renamed }, ...others] };
}

export function withoutLayout(page: LayoutListPage, id: string): LayoutListPage {
  return { ...page, layouts: page.layouts.filter((layout) => layout.id !== id) };
}

/* ------------------------------------ the page's two faces ------------------------------------ */

export const LAYOUT_STUDIO_PATH = '/create-layout';

/** What a new layout starts as. */
export type LayoutStart = 'blank' | 'sample';

/** What the studio is asked to open. */
export type LayoutStudioOpen = { kind: 'layout'; id: string } | { kind: 'new'; from: LayoutStart };

/**
 * What an address of the page asks for: `?id=` a stored layout, `?new=blank|sample` a new one, and
 * neither the list of the creator's layouts (null). An id wins over `new`, since the studio puts
 * the id in the address the moment a new layout is first stored.
 */
export function readLayoutStudioOpen(params: { get(name: string): string | null }): LayoutStudioOpen | null {
  const id = params.get('id');
  if (id) return { kind: 'layout', id };
  const start = params.get('new');
  if (start === 'blank' || start === 'sample') return { kind: 'new', from: start };
  return null;
}

export function layoutStudioAddress(open: LayoutStudioOpen | null): string {
  if (!open) return LAYOUT_STUDIO_PATH;
  return open.kind === 'layout'
    ? `${LAYOUT_STUDIO_PATH}?id=${encodeURIComponent(open.id)}`
    : `${LAYOUT_STUDIO_PATH}?new=${open.from}`;
}
