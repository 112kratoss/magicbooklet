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
  /** What is typed travels as `q`, the one typed field an address may hold (form-submit-method.test.ts). */
  search?: { value: string; placeholder: string; label: string };
  selects: FilterSelect[];
  /** Parameters the bar does not offer but the address always keeps (a tab). */
  keep?: Record<string, string>;
  /** Filters set from elsewhere on the page: kept as others change, dropped by Clear. */
  carry?: Record<string, string>;
};

const FIELD_CLASS = 'ui-focus-ring rounded-xl border bg-[var(--ui-surface-inset)] text-base text-[var(--ui-text-primary)] sm:text-sm';

function addressFrom(action: string, form: HTMLFormElement): string {
  const params = new URLSearchParams();
  for (const [name, value] of new FormData(form)) {
    if (typeof value !== 'string' || !value.trim()) continue;
    // Only what was typed is trimmed. A failure reason is matched as it was
    // stored, spaces included.
    params.set(name, name === 'q' ? value.trim() : value);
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
export function FilterBar({ action, search, selects, keep = {}, carry = {} }: FilterBarProps) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const drawnBefore = useRef(false);
  /** Letters typed since the last search was sent: the next answer must not write over them. */
  const typing = useRef(false);
  const [pending, startTransition] = useTransition();
  const hasFilter = Boolean(search?.value) || Object.keys(carry).length > 0 || selects.some((select) => select.value);
  const clearQuery = new URLSearchParams(keep).toString();

  /** The box is emptied here: with no search in the address before or after, nothing else would. */
  function clear() {
    typing.current = false;
    const field = formRef.current?.elements.namedItem('q');
    if (field instanceof HTMLInputElement) field.value = '';
  }

  function apply(form: HTMLFormElement) {
    typing.current = false;
    startTransition(() => router.push(addressFrom(action, form)));
  }

  const applied = JSON.stringify([
    ...selects.map((select) => [select.name, select.value]),
    ...(search ? [['q', search.value]] : []),
  ]);
  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    const values = JSON.parse(applied) as Array<[string, string]>;

    if (!drawnBefore.current) {
      drawnBefore.current = true;
      // A choice made in the server's HTML before this script ran reached no
      // handler: the select shows it while the list still ignores it.
      const chosenEarly = values.some(([name, value]) => {
        const field = form.elements.namedItem(name);
        return field instanceof HTMLSelectElement && field.value !== value;
      });
      if (chosenEarly) startTransition(() => router.push(addressFrom(action, form)));
      return;
    }

    // The address changed: a choice applied, Back, Clear. The fields are set
    // rather than drawn afresh, which would take the focus off the one in use.
    for (const [name, value] of values) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLSelectElement) field.value = value;
      else if (field instanceof HTMLInputElement && !typing.current) field.value = value;
    }
  }, [action, applied, router]);

  return (
    <form
      ref={formRef}
      method="get"
      action={action}
      role="search"
      aria-busy={pending}
      className="mb-5 grid grid-cols-2 items-end gap-2.5 sm:flex sm:flex-wrap"
      onSubmit={(event) => {
        event.preventDefault();
        apply(event.currentTarget);
      }}
    >
      {Object.entries({ ...carry, ...keep }).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      {search ? (
        <div className="relative col-span-2 sm:min-w-[280px] sm:flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--ui-text-faint)]"
            aria-hidden
          />
          <input
            type="search"
            name="q"
            defaultValue={search.value}
            onInput={() => { typing.current = true; }}
            placeholder={search.placeholder}
            aria-label={search.label}
            autoComplete="off"
            className={`${FIELD_CLASS} h-10 w-full border-[var(--ui-border-default)] pl-9 pr-3 placeholder:text-[var(--ui-text-faint)]`}
          />
        </div>
      ) : null}

      {selects.map((select) => (
        <label key={select.name} className="flex min-w-0 flex-col gap-1">
          <span className="text-xs font-semibold text-[var(--ui-text-muted)]">{select.label}</span>
          <select
            name={select.name}
            defaultValue={select.value}
            onChange={(event) => { if (event.currentTarget.form) apply(event.currentTarget.form); }}
            className={`${FIELD_CLASS} h-10 w-full max-w-[220px] px-2.5 sm:w-auto ${select.value ? 'border-[var(--ui-primary)]' : 'border-[var(--ui-border-default)]'}`}
          >
            {select.options.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
      ))}

      <button type="submit" className="ui-button ui-button-secondary ui-focus-ring min-h-10! py-1!">
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        {search ? 'Search' : 'Apply'}
      </button>
      {hasFilter ? (
        <Link
          href={clearQuery ? `${action}?${clearQuery}` : action}
          onClick={clear}
          className="ui-button ui-button-ghost ui-focus-ring min-h-10! py-1!"
        >
          Clear filters
        </Link>
      ) : null}
    </form>
  );
}
