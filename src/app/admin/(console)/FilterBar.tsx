'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useTransition } from 'react';
import { Loader2, Search } from 'lucide-react';

export type FilterSelect = {
  name: string;
  label: string;
  /** The value in the address now; '' for none. */
  value: string;
  /** The first is what the list shows with nothing chosen, its value ''. */
  options: Array<{ value: string; label: string }>;
};

type FilterBarProps = {
  action: string;
  search?: { name: string; value: string; placeholder: string; label: string };
  selects: FilterSelect[];
  /** Parameters the bar does not offer but the address always keeps (a tab). */
  keep?: Record<string, string>;
  /** Filters set from elsewhere on the page: kept as others change, dropped by Clear. */
  carry?: Record<string, string>;
};

const FIELD_CLASS = 'ui-focus-ring rounded-xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] text-sm text-[var(--ui-text-primary)]';

function addressFrom(action: string, form: HTMLFormElement): string {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value === 'string' && value.trim()) params.set(name, value.trim());
  }
  const query = params.toString();
  return query ? `${action}?${query}` : action;
}

/**
 * The filters above a console list. Every filter lives in the address, so a
 * filtered list can be bookmarked, and Back undoes the last choice. A choice
 * applies as it is made; the plain GET form underneath works before the page's
 * script has run.
 */
function FilterBarForm({ action, search, selects, keep = {}, carry = {} }: FilterBarProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, startTransition] = useTransition();
  const hasFilter = Boolean(search?.value) || Object.keys(carry).length > 0 || selects.some((select) => select.value);
  const clearQuery = new URLSearchParams(keep).toString();

  function apply(form: HTMLFormElement) {
    startTransition(() => router.push(addressFrom(action, form)));
  }

  // A choice made in the server's HTML before the script ran reached no handler:
  // the select shows it while the list still ignores it.
  const chosen = useRef(selects.map((select) => [select.name, select.value] as const));
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const early = chosen.current.some(([name, value]) => {
      const field = form.elements.namedItem(name);
      return field instanceof HTMLSelectElement && field.value !== value;
    });
    if (early) startTransition(() => router.push(addressFrom(action, form)));
  }, [action, router]);

  return (
    <form
      ref={formRef}
      method="get"
      action={action}
      role="search"
      aria-busy={pending}
      className="mb-5 flex flex-wrap items-end gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        apply(event.currentTarget);
      }}
    >
      {Object.entries({ ...carry, ...keep }).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      {search ? (
        <div className="relative w-full min-w-[240px] flex-1 basis-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ui-text-faint)]"
            aria-hidden
          />
          <input
            type="search"
            name={search.name}
            defaultValue={search.value}
            placeholder={search.placeholder}
            aria-label={search.label}
            autoComplete="off"
            className={`${FIELD_CLASS} h-10 w-full pl-9 pr-3 placeholder:text-[var(--ui-text-faint)]`}
          />
        </div>
      ) : null}

      {selects.map((select) => (
        <label key={select.name} className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-[var(--ui-text-muted)]">{select.label}</span>
          <select
            name={select.name}
            defaultValue={select.value}
            onChange={(event) => { if (event.currentTarget.form) apply(event.currentTarget.form); }}
            className={`${FIELD_CLASS} h-10 max-w-[220px] px-2.5 ${select.value ? 'border-[var(--ui-primary)]' : ''}`}
          >
            {select.options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      ))}

      <button type="submit" className="ui-button ui-button-secondary ui-focus-ring">
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {search ? 'Search' : 'Apply'}
      </button>
      {hasFilter ? (
        <Link
          href={clearQuery ? `${action}?${clearQuery}` : action}
          className="ui-button ui-button-ghost ui-focus-ring"
        >
          Clear filters
        </Link>
      ) : null}
    </form>
  );
}

/** Drawn afresh for each address: the fields are uncontrolled, and Back has to put their old values back. */
export function FilterBar(props: FilterBarProps) {
  return (
    <FilterBarForm
      key={JSON.stringify([props.search?.value, props.selects.map((select) => select.value), props.keep, props.carry])}
      {...props}
    />
  );
}
