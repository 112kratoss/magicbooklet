import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';
import type { AdminPerson } from '@/lib/admin-people';

export type AdminStatusTone = 'ok' | 'warning' | 'danger' | 'neutral';

/**
 * A button inside a table row. The full-size one makes every row as tall as its
 * buttons; a finger still gets 44 px. Important, because `.ui-button` sits
 * outside the utilities layer and would win otherwise.
 */
export const ROW_BUTTON = 'ui-button ui-focus-ring min-h-8! whitespace-nowrap px-3! py-1! text-[12px]! pointer-coarse:min-h-11!';

const TONE_CLASSES: Record<AdminStatusTone, string> = {
  ok: 'text-[#5ee9a4] bg-[rgba(94,233,164,0.12)]',
  warning: 'text-[#ffc46b] bg-[rgba(255,196,107,0.12)]',
  danger: 'text-[var(--ui-accent-danger)] bg-[rgba(255,124,139,0.12)]',
  neutral: 'text-[var(--ui-text-muted)] bg-[var(--ui-surface-2)]',
};

/**
 * Maps the many status vocabularies in the database (`ok`/`degraded`,
 * `success`/`failed`, `open`/`resolved`, …) onto one visual scale, so a glance
 * down a column means the same thing regardless of which table it came from.
 */
export function statusTone(status: string): AdminStatusTone {
  const normalized = status.toLowerCase();
  if (['ok', 'success', 'succeeded', 'paid', 'completed', 'active', 'resolved', 'dismissed', 'public'].includes(normalized)) {
    return 'ok';
  }
  if (['warning', 'pending', 'processing', 'created', 'reviewing', 'starting', 'shadow', 'skipped'].includes(normalized)) {
    return 'warning';
  }
  if (['degraded', 'failed', 'error', 'open', 'cancelled', 'canceled', 'refunded', 'revoked', 'hidden', 'taken_down'].includes(normalized)) {
    return 'danger';
  }
  return 'neutral';
}

/**
 * A payment row's status as an operator should read it. A Razorpay order is
 * `created` when checkout opened and stays so when the buyer never paid, so
 * "created" read like a purchase that went through. `revoked` is what an app
 * purchase becomes once its store refunds it.
 */
export function paymentStatusLabel(status: string): string {
  const labels: Record<string, string> = { created: 'not paid', revoked: 'refunded' };
  return labels[status.toLowerCase()] ?? status;
}

/** A new email to someone. An address may hold what a link reads as its own: ?, & or %. */
export function mailtoHref(address: string, subject?: string): string {
  const to = encodeURIComponent(address).replace('%40', '@');
  return `mailto:${to}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
}

/**
 * A post's public page. Posts live at `/showcase/<id>`; `/post/<id>` is only
 * the editor's folder and answers 404. A private post, or one moderation hid,
 * has no public page, so the link 404s for those too.
 */
export function adminPostHref(postId: string): string {
  return `/showcase/${encodeURIComponent(postId)}`;
}

/**
 * The post's public page, or null when not everyone can open it. The page
 * answers 404 for a private post, one moderation hid, and one flagged for
 * review (restored while reports were still open). It would answer for a
 * link-only post, but the console opens that one as it opens a private one:
 * from its picture, recorded. Unknown fields are not held against a post.
 */
export function adminPublicPostHref(post: {
  id: string;
  visibility?: string | null;
  reviewStatus?: string | null;
  archivedAt?: string | null;
}): string | null {
  if (post.archivedAt || (post.reviewStatus && post.reviewStatus !== 'visible')) return null;
  if (post.visibility && post.visibility !== 'public') return null;
  return adminPostHref(post.id);
}

/** Said in place of a link to a post not everyone can open. */
export const NO_PUBLIC_POST_PAGE = 'Not on show: private, link only, hidden by moderation or awaiting review.';

export function StatusBadge({ status, tone }: { status: string; tone?: AdminStatusTone }) {
  const words = status.replace(/_/g, ' ');

  return (
    <span
      className={clsx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold',
        TONE_CLASSES[tone ?? statusTone(status)],
      )}
    >
      {words ? words[0].toUpperCase() + words.slice(1) : '—'}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <Text as="h1" variant="sectionTitle">{title}</Text>
        {description ? <Text variant="bodySm" className="mt-1.5">{description}</Text> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'neutral',
  href,
}: {
  label: string;
  value: string | number;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: AdminStatusTone;
  /** Where the rows behind the figure are listed. */
  href?: string;
}) {
  const card = (
    <Surface variant="card" padding="md" interactive={Boolean(href)} className={href ? 'h-full' : undefined}>
      <div className="flex items-center justify-between gap-3">
        <Text as="span" variant="caption" className="uppercase tracking-[0.1em]">{label}</Text>
        {Icon ? <Icon className="h-4 w-4 text-[var(--ui-text-faint)]" aria-hidden /> : null}
      </div>
      <p className={clsx(
        'mt-2 text-3xl font-extrabold leading-9 tracking-tight',
        tone === 'danger' ? 'text-[var(--ui-accent-danger)]' : 'text-[var(--ui-text-primary)]',
      )}>
        {typeof value === 'number' ? value.toLocaleString() : value}
      </p>
      {hint ? <Text variant="caption" className="mt-1">{hint}</Text> : null}
    </Surface>
  );
  return href ? <Link href={href} className="ui-focus-ring block rounded-2xl">{card}</Link> : card;
}

/** One view of a page out of a few (a period, a queue), as a row of links. */
export function ChoiceLinks({
  label,
  choices,
}: {
  /** What is being chosen, for a screen reader. */
  label: string;
  choices: Array<{ href: string; label: string; current: boolean }>;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-1.5">
      {choices.map((choice) => (
        <Link
          key={choice.href}
          href={choice.href}
          aria-current={choice.current ? 'true' : undefined}
          className={clsx('ui-button ui-focus-ring', choice.current ? 'ui-button-primary' : 'ui-button-secondary')}
        >
          {choice.label}
        </Link>
      ))}
    </nav>
  );
}

/** A person by name, linking to their page. The name comes from `loadAdminPeople`; without one the id stands in. */
export function PersonLink({
  userId,
  person,
}: {
  userId: string | null | undefined;
  person?: AdminPerson | null;
}) {
  if (!userId) return <span>—</span>;
  const name = person?.displayName || (person?.username ? `@${person.username}` : null);
  return (
    <Link
      href={`/admin/users/${userId}`}
      title={person?.username ? `@${person.username}` : userId}
      className={clsx('underline', name ? 'text-[var(--ui-text-primary)]' : 'font-mono text-xs')}
    >
      {name ?? shortId(userId)}
    </Link>
  );
}

export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--ui-border-subtle)] px-5 py-10 text-center">
      <Text variant="bodySm">{message}</Text>
    </div>
  );
}

export function DataTable({
  columns,
  children,
}: {
  /** Headings; an empty one is a column that needs none (a picture). */
  columns: string[];
  children: ReactNode;
}) {
  return (
    // Wide operational tables scroll inside their own container so the page body
    // never scrolls horizontally on narrow screens.
    <div className="overflow-x-auto rounded-2xl border border-[var(--ui-border-subtle)]">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <thead>
          <tr className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)]">
            {columns.map((column, index) => (
              <th
                key={column || `untitled-${index}`}
                scope="col"
                className="whitespace-nowrap px-3 py-3 text-xs font-bold uppercase tracking-[0.05em] text-[var(--ui-text-faint)]"
              >
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Td({
  children,
  mono = false,
  truncateWidth,
  className,
}: {
  children: ReactNode;
  mono?: boolean;
  /**
   * Clips long free-text values (post titles, provider error strings) to this
   * pixel width. The clipping wrapper has to be a block element: `truncate` on
   * an inline child such as a link does not clip, and a table cell grows to fit
   * its content, so an unbounded value pushes every later column out of the row.
   */
  truncateWidth?: number;
  className?: string;
}) {
  return (
    <td
      className={clsx(
        'border-b border-[var(--ui-border-subtle)] px-3 py-3 align-middle text-sm text-[var(--ui-text-secondary)]',
        mono && 'font-mono text-[12px] text-[var(--ui-text-muted)]',
        className,
      )}
    >
      {truncateWidth ? (
        <div className="truncate" style={{ maxWidth: `${truncateWidth}px` }} title={typeof children === 'string' ? children : undefined}>
          {children}
        </div>
      ) : children}
    </td>
  );
}

/**
 * Reads an `offset` query parameter.
 *
 * A hostile or fat-fingered value must not become a negative or fractional
 * range: PostgREST would either error or silently return a different window
 * than the control claims to be showing, so anything unparseable falls back to
 * the first page.
 */
export function parseOffset(value: string | undefined, pageSize: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return 0;
  // Snap to a page boundary so "showing 12-36 of 400" can never be rendered.
  return Math.floor(parsed / pageSize) * pageSize;
}

/**
 * Every admin list was previously capped at a fixed limit and rendered without
 * any sign that rows had been dropped, so an operator looking past the cap saw
 * a partial answer that looked complete. This states the window explicitly and
 * only offers a direction that actually has rows.
 */
export function Pagination({
  basePath,
  offset,
  pageSize,
  total,
  offsetParam = 'offset',
  otherParams = {},
  hash = '',
  noun = 'rows',
}: {
  basePath: string;
  offset: number;
  pageSize: number;
  total: number;
  offsetParam?: string;
  otherParams?: Record<string, string>;
  /** The part of the page the list is in ("#contact"), or a press lands at the top. */
  hash?: string;
  /** Plural; a total of exactly one drops its final "s" ("1 user", not "1 users"). */
  noun?: string;
}) {
  const countNoun = total === 1 ? noun.replace(/s$/, '') : noun;
  // `offset` is always a window the query actually returned: each service
  // falls back to the first page when asked for one past the end, so this can
  // never render an impossible range like "showing 1001-7 of 7".
  const firstShown = total === 0 ? 0 : offset + 1;
  const lastShown = Math.min(offset + pageSize, total);
  const hasPrevious = offset > 0;
  const hasNext = offset + pageSize < total;

  function hrefForOffset(nextOffset: number): string {
    const query = new URLSearchParams(otherParams);
    if (nextOffset > 0) {
      query.set(offsetParam, String(nextOffset));
    } else {
      query.delete(offsetParam);
    }
    const queryString = query.toString();
    return `${basePath}${queryString ? `?${queryString}` : ''}${hash}`;
  }

  // A single page needs no controls, but the count still reassures the operator
  // that nothing was truncated.
  if (!hasPrevious && !hasNext) {
    return total > 0 ? (
      <Text variant="caption" className="mt-3 block">
        {total.toLocaleString()} {countNoun}
      </Text>
    ) : null;
  }

  return (
    <nav
      aria-label={`${noun} pagination`}
      className="mt-3 flex flex-wrap items-center justify-between gap-3"
    >
      <Text variant="caption">
        Showing {firstShown.toLocaleString()}–{lastShown.toLocaleString()} of {total.toLocaleString()} {countNoun}
      </Text>
      <div className="flex items-center gap-2">
        {hasPrevious ? (
          <Link href={hrefForOffset(offset - pageSize)} className="ui-button ui-button-secondary ui-focus-ring">
            <ChevronLeft className="h-4 w-4" aria-hidden />
            Previous
          </Link>
        ) : (
          <span className="ui-button ui-button-secondary pointer-events-none opacity-40" aria-disabled>
            <ChevronLeft className="h-4 w-4" aria-hidden />
            Previous
          </span>
        )}
        {hasNext ? (
          <Link href={hrefForOffset(offset + pageSize)} className="ui-button ui-button-secondary ui-focus-ring">
            Next
            <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : (
          <span className="ui-button ui-button-secondary pointer-events-none opacity-40" aria-disabled>
            Next
            <ChevronRight className="h-4 w-4" aria-hidden />
          </span>
        )}
      </div>
    </nav>
  );
}

const TIME_ZONE = 'Asia/Kolkata';
const DATE_TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: TIME_ZONE });
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: TIME_ZONE });
const TIME_FORMAT = new Intl.DateTimeFormat('en-GB', { timeStyle: 'short', timeZone: TIME_ZONE });

/**
 * Always India time, where the operator is (owner, 2026-12-25), whatever zone
 * the server or the browser is in. Server logs and the database stay in UTC,
 * five and a half hours behind.
 */
export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return `${DATE_TIME_FORMAT.format(parsed)} IST`;
}

/** A moment in a table: the date over the time, half as wide as `formatTimestamp`'s one line. */
export function DateCell({ value, note }: { value: string | null | undefined; /** In place of the time. */ note?: string }) {
  const parsed = value ? new Date(value) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) return <span>—</span>;
  return (
    <time dateTime={parsed.toISOString()} title={formatTimestamp(value)} className="block whitespace-nowrap">
      {DATE_FORMAT.format(parsed)}
      <Text as="span" variant="caption" className="block">{note ?? `${TIME_FORMAT.format(parsed)} IST`}</Text>
    </time>
  );
}

export function formatRelative(value: string | null | undefined, now = new Date()): string {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';

  const minutes = Math.round((now.getTime() - parsed.getTime()) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/** How long something takes or has waited, in its largest useful unit: "45 s", "12 min", "5 h", "7 days". */
export function formatSpan(seconds: number): string {
  if (seconds < 90) return `${Math.round(seconds)} s`;
  const minutes = seconds / 60;
  if (minutes < 90) return `${Math.round(minutes)} min`;
  const hours = minutes / 60;
  return hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} days`;
}

export function formatSubunits(subunits: number | null | undefined, currency = 'INR'): string {
  if (subunits === null || subunits === undefined) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(subunits / 100);
}

/**
 * What an order brought in. An app purchase whose store price is not on file
 * says that it shows ours, which is in rupees whatever the buyer paid in.
 */
export function OrderAmount({ order }: {
  order: { amountSubunits: number | null; currency: string; atListPrice?: boolean };
}) {
  return (
    <>
      {formatSubunits(order.amountSubunits, order.currency)}
      {order.atListPrice ? <Text as="span" variant="caption" className="block">our list price</Text> : null}
    </>
  );
}

const COUNTRY_NAMES = new Intl.DisplayNames('en', { type: 'region' });

export function countryName(code: string | null | undefined): string {
  return code ? COUNTRY_NAMES.of(code) ?? code : '—';
}

export function shortId(value: string | null | undefined): string {
  if (!value) return '—';
  return value.length <= 12 ? value : `${value.slice(0, 8)}…`;
}
