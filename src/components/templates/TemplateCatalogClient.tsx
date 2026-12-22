'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, LayoutTemplate, Plus, Search, Sparkles } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import {
  Button,
  Kicker,
  StatusCallout,
  Surface,
  Text,
} from '@/components/DesignSystem';
import { useAddressParam, writeAddressParam } from '@/lib/address-param';
import { keepListPages, readReturnPages, useKeptListForgets, withLaterPages } from '@/lib/list-return';
import { TEMPLATE_INPUT_FILTERS, TEMPLATE_INPUT_MARK, type TemplateInputFilter } from '@/lib/address-first-paint';
import { useFirstPaintMark } from '@/lib/use-first-paint-mark';
import { useFieldValueBeforeHydration } from '@/lib/use-field-value-before-hydration';
import { usePlaceOnReturn } from '@/lib/use-place-on-return';
import { useLoadMoreOnScroll } from '@/lib/use-load-more-on-scroll';

import { listTemplatePage, listTemplates } from './api';
import { STUDIO_TEMPLATE_CARDS } from './studio-template-cards';
import { PresetCard, TemplateCard, TemplatePageShell } from './TemplatePrimitives';
import type { MediaTemplate } from './types';
import type { PresetSummary } from '../../../ugc-mobile/lib/preset-policy/preset-policy';
import { useTemplatePosterRecovery } from './useTemplatePosterRecovery';

type InputFilter = 'all' | TemplateInputFilter;

/** The address's name for the input filter: `?input=image`; All formats goes unsaid. */
const INPUT_FILTER_PARAM = 'input';

function parseInputFilter(value: string | null): InputFilter {
  return TEMPLATE_INPUT_FILTERS.find((filter) => filter === value) ?? 'all';
}

function CatalogSkeleton() {
  return (
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-label="Loading templates">
      {Array.from({ length: 8 }, (_, index) => (
        <div key={index} className="ui-card overflow-hidden rounded-3xl">
          <div className="aspect-[4/5] animate-pulse bg-white/[0.05]" />
          <div className="space-y-3 p-5">
            <div className="h-3 w-24 animate-pulse rounded-full bg-white/[0.07]" />
            <div className="h-6 w-3/4 animate-pulse rounded-full bg-white/[0.08]" />
            <div className="h-4 w-full animate-pulse rounded-full bg-white/[0.05]" />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Load more, with a failed attempt's message above a button that then says
 * Try again. Under the grid and under "No matching templates" alike: the
 * second place showed neither, so a failure there looked like nothing.
 * `listEnd`: the grid's end, where the next page is asked for by itself as the
 * reader scrolls near it; under "No matching templates" only a press asks.
 */
function LoadMoreTemplates({
  className,
  error,
  isLoading,
  onLoadMore,
  listEnd,
}: {
  className: string;
  error: string | null;
  isLoading: boolean;
  onLoadMore: () => void;
  listEnd?: (node: Element | null) => void;
}) {
  return (
    <div ref={listEnd} className={`${className} flex flex-col items-center gap-3`}>
      {error ? <div role="alert"><Text variant="bodySm">{error}</Text></div> : null}
      <Button variant="secondary" onClick={onLoadMore} disabled={isLoading}>
        {isLoading ? 'Loading…' : error ? 'Try again' : 'Load more templates'}
      </Button>
    </div>
  );
}

/** The public catalog as drawn, every page loaded, for Back or Forward to it to draw again. */
type TemplatePages = { templates: MediaTemplate[]; nextCursor: string | null };

// The same for every reader: the public list carries nothing of the viewer's.
const TEMPLATES_LIST_KEY = 'templates:public';
const templateIdOf = (template: MediaTemplate) => template.id;

export default function TemplateCatalogClient({
  mode = 'public',
  initialTemplates,
  initialNextCursor = null,
  templatesLive = false,
  presets = [],
}: {
  mode?: 'public' | 'owner';
  initialTemplates?: MediaTemplate[];
  initialNextCursor?: string | null;
  /**
   * Whether the public catalog lists a template (`loadTemplatesLive`, read by the owner's
   * page): the owner's "Browse templates" is drawn only then, as it opened "No templates are
   * live yet" (review of #840). The public catalog shows what it lists itself.
   */
  templatesLive?: boolean;
  /**
   * The one-tap templates live on the web (`loadLivePresets`), drawn above the community formats
   * (docs/plans/one-tap-templates-plan-2026-11-30.md, section 8). The owner's list has none.
   */
  presets?: PresetSummary[];
}) {
  const { session, isLoading: isAuthLoading } = useAuth();
  const hasInitialPublicTemplates = mode === 'public' && initialTemplates !== undefined;
  // Back or Forward to the catalog draws every template it had loaded (owner, 2026-12-14: Back came
  // to the first 48, the place cut short; `list-return.ts`): the server's first page, then those
  // loaded after it. Never at the first load, which hydrates the server's markup.
  const [opening] = useState<TemplatePages | null>(() => {
    const first = hasInitialPublicTemplates ? { templates: initialTemplates, nextCursor: initialNextCursor } : null;
    const kept = mode === 'public' ? readReturnPages<TemplatePages>(TEMPLATES_LIST_KEY, null) : null;
    if (!kept) return first;
    if (!first) return kept;
    const shown = withLaterPages(kept.templates, first.templates, templateIdOf, first.nextCursor !== null);
    return shown.length > first.templates.length ? { templates: shown, nextCursor: kept.nextCursor } : first;
  });
  const [templates, setTemplates] = useState<MediaTemplate[]>(opening?.templates ?? []);
  const templatesRef = useRef(templates);
  const [isLoading, setIsLoading] = useState(opening === null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // The server's HTML draws the search field, and a filter typed before the page's script ran
  // never reached the page: the catalog's arrival wrote the empty filter over it (2026-11-05;
  // tests/e2e/templates-typed-before-script.spec.ts).
  const queryRef = useRef<HTMLInputElement>(null);
  useFieldValueBeforeHydration(queryRef, { drawn: '', onValue: setQuery });
  // The filter is the address's, so a refresh and Back from a template keep it. The catalog is
  // drawn ahead of time for everyone, with All formats, and reads the address once it is live.
  const inputFilter = parseInputFilter(useAddressParam(INPUT_FILTER_PARAM));
  // The filter the address named was drawn from the first paint by the stylesheet; the catalog
  // takes it over once it draws that filter (src/lib/address-first-paint.ts).
  useFirstPaintMark(TEMPLATE_INPUT_MARK, inputFilter === 'all' ? null : inputFilter);
  const chooseInputFilter = (value: InputFilter) => {
    writeAddressParam(INPUT_FILTER_PARAM, value === 'all' ? null : value);
  };
  const [nextCursor, setNextCursor] = useState(opening?.nextCursor ?? null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // Apart from the first-load error, which replaces the grid.
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const posterRecovery = useTemplatePosterRecovery(setTemplates, session?.access_token);
  // Only the owner's list waits for and carries the session. The public read
  // took both too, so a signed-in visitor's catalog was fetched again once the
  // session arrived.
  const ownerToken = mode === 'owner' ? session?.access_token : undefined;
  const isWaitingForOwnerSession = mode === 'owner' && isAuthLoading;

  useEffect(() => {
    if (hasInitialPublicTemplates || isWaitingForOwnerSession) return;

    let active = true;
    // The public fallback reads a page, cursor included: a catalog the server
    // could not render stopped at its first 48 with no Load more.
    const load: Promise<{ templates: MediaTemplate[]; nextCursor: string | null }> = mode === 'owner'
      ? listTemplates({ token: ownerToken, mine: true })
        .then((owned) => ({ templates: owned, nextCursor: null }))
      : listTemplatePage();
    void load
      .then((page) => {
        if (!active) return;
        // The first page read again under the pages Back drew keeps them after it.
        const shown = withLaterPages(templatesRef.current, page.templates, templateIdOf, page.nextCursor !== null);
        setTemplates(shown);
        if (shown.length === page.templates.length) setNextCursor(page.nextCursor);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load templates.');
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [hasInitialPublicTemplates, isWaitingForOwnerSession, mode, ownerToken]);

  // A list on screen keeps its pages again when kept lists are forgotten (`list-return.ts`).
  const keptListForgets = useKeptListForgets();
  useEffect(() => {
    templatesRef.current = templates;
    if (mode !== 'public' || isLoading || error) return;
    keepListPages<TemplatePages>(TEMPLATES_LIST_KEY, null, { templates, nextCursor });
  }, [error, isLoading, keptListForgets, mode, nextCursor, templates]);
  usePlaceOnReturn(!isLoading);

  const filteredTemplates = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return templates.filter((template) => {
      const matchesQuery = !normalizedQuery || [
        template.name,
        template.description,
        template.category,
        template.creator?.displayName,
        template.creator?.username,
      ].some((value) => value?.toLowerCase().includes(normalizedQuery));
      const matchesInputs = inputFilter === 'all'
        || template.inputSlots.some((slot) => slot.kind === inputFilter);
      return matchesQuery && matchesInputs;
    });
  }, [inputFilter, query, templates]);

  const isOwnerMode = mode === 'owner';

  async function loadMore() {
    if (!nextCursor || isLoadingMore) return;
    setIsLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await listTemplatePage({ cursor: nextCursor, limit: 48 });
      setTemplates((current) => {
        const byId = new Map(current.map((template) => [template.id, template]));
        for (const template of page.templates) byId.set(template.id, template);
        return [...byId.values()];
      });
      setNextCursor(page.nextCursor);
    } catch (reason) {
      setLoadMoreError(reason instanceof Error ? reason.message : 'Could not load more templates.');
    } finally {
      setIsLoadingMore(false);
    }
  }

  // The catalog's next page comes by itself as the reader scrolls near the grid's end (owner,
  // 2026-12-14); the button stays for a failed page and for keyboard users.
  const gridEnd = useLoadMoreOnScroll({
    list: 'templates',
    hasMore: !isOwnerMode && nextCursor !== null,
    loading: isLoadingMore,
    failed: loadMoreError !== null,
    held: isLoading,
    onLoadMore: () => void loadMore(),
    cursor: nextCursor,
  });

  const shownPresets = isOwnerMode ? [] : presets;
  const hasPresets = shownPresets.length > 0;
  // With templates to offer, an empty list of community formats is left out rather than said.
  const showFormats = !hasPresets || isLoading || Boolean(error) || templates.length > 0;

  return (
    <TemplatePageShell>
      <Surface as="section" variant="panel" padding="none" className="ui-enter overflow-hidden p-6 sm:p-8">
        <div className="relative z-10 flex flex-col gap-7 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-3xl">
            <Kicker icon={isOwnerMode ? LayoutTemplate : Sparkles}>
              {isOwnerMode ? 'Creator studio' : hasPresets ? 'Templates' : 'Community formats'}
            </Kicker>
            <Text as="h1" variant="pageTitle" className="mt-4">
              {isOwnerMode ? 'Your workflow templates' : hasPresets ? 'Make it yours in one tap' : 'Make the format your own'}
            </Text>
            <Text variant="body" className="mt-4 max-w-2xl">
              {isOwnerMode
                ? 'Build and publish reusable image or video workflows from the shared canvas.'
                : hasPresets
                  ? 'Pick a template, add your photo or clip, see the price, and get the result.'
                  : 'Choose a proven workflow, add its required media, and review each step before your final result.'}
            </Text>
          </div>
          <div className="flex flex-wrap gap-3">
            {isOwnerMode ? (
              templatesLive ? <Button href="/templates" variant="secondary" icon={ArrowRight}>Browse templates</Button> : null
            ) : session?.user ? (
              <Button href="/templates/mine" variant="secondary" icon={LayoutTemplate}>My templates</Button>
            ) : null}
            <Button href="/templates/new" variant="primary" icon={Plus}>Create template</Button>
          </div>
        </div>
        <div className="pointer-events-none absolute right-[-7rem] top-[-8rem] h-72 w-72 rounded-full bg-rose-500/10 blur-[90px]" />
      </Surface>

      {!isOwnerMode ? (
        <section aria-labelledby="one-tap-templates" className="mt-8">
          <Text as="h2" variant="sectionTitle" id="one-tap-templates">One-tap templates</Text>
          <div className="ui-stagger mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {/* Anime Studio (anime-studio-plan-2026-12-21.md) and the templates its engine makes. */}
            {STUDIO_TEMPLATE_CARDS.map(({ template, Card }) => <Card key={template} />)}
            {shownPresets.map((preset) => (
              <PresetCard key={preset.slug} preset={preset} />
            ))}
          </div>
        </section>
      ) : null}

      {showFormats && hasPresets ? (
        <Text as="h2" variant="sectionTitle" className="mt-12">Community formats</Text>
      ) : null}
      {posterRecovery.hasFailedPreviews ? (
        <div className="mt-5 flex items-center gap-3" role="status">
          <Text variant="bodySm">Some previews could not load. You can still open a template.</Text>
          <Button variant="secondary" disabled={posterRecovery.isReloading} onClick={() => void posterRecovery.reloadPreviews()}>
            {posterRecovery.isReloading ? 'Reloading previews…' : 'Reload previews'}
          </Button>
        </div>
      ) : null}
      {showFormats ? (<>
      <div className="mt-8 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <label className="relative block w-full lg:max-w-md">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden />
          <span className="sr-only">Search templates</span>
          <input
            ref={queryRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={isOwnerMode ? 'Search your templates' : 'Search transformations and formats'}
            className="ui-focus-ring min-h-12 w-full rounded-full border border-white/10 bg-white/[0.04] py-3 pl-11 pr-4 text-sm text-white placeholder:text-zinc-500 focus:border-white/25"
          />
        </label>
        <div className="flex gap-2 overflow-x-auto pb-1 hide-scrollbar" aria-label="Filter by required media">
          {([
            ['all', 'All formats'],
            ['image', 'Uses images'],
            ['video', 'Uses video'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => chooseInputFilter(value)}
              aria-pressed={inputFilter === value}
              data-template-input-chip={value}
              className={`ui-focus-ring min-h-11 shrink-0 rounded-full border px-4 text-sm font-bold transition ${
                inputFilter === value
                  ? 'border-rose-300/25 bg-rose-400/12 text-rose-100'
                  : 'border-white/10 bg-white/[0.03] text-zinc-300 hover:bg-white/[0.07]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-7">
        {isLoading ? <CatalogSkeleton /> : null}
        {!isLoading && error ? (
          <div className="flex flex-col items-start gap-4">
            <StatusCallout tone="danger" title="Templates are unavailable" body={error} />
            <Button variant="secondary" onClick={() => window.location.reload()}>Try again</Button>
          </div>
        ) : null}
        {!isLoading && !error && filteredTemplates.length > 0 ? (
          <>
            <div className="ui-stagger grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {filteredTemplates.map((template) => (
                <TemplateCard key={template.id} template={template} mode={mode} previewAttempt={posterRecovery.attempts[template.id] ?? 0} onPreviewError={posterRecovery.onPreviewError} />
              ))}
            </div>
            {!isOwnerMode && nextCursor ? (
              <LoadMoreTemplates
                className="mt-8"
                error={loadMoreError}
                isLoading={isLoadingMore}
                onLoadMore={() => void loadMore()}
                listEnd={gridEnd}
              />
            ) : null}
          </>
        ) : null}
        {!isLoading && !error && filteredTemplates.length === 0 ? (
          <Surface variant="soft" padding="lg" className="py-14 text-center">
            <LayoutTemplate className="mx-auto h-10 w-10 text-zinc-500" aria-hidden />
            <Text as="h2" variant="cardTitle" className="mt-4">
              {templates.length === 0
                ? isOwnerMode ? 'Create your first template' : 'No templates are live yet'
                : 'No matching templates'}
            </Text>
            <Text variant="bodySm" className="mx-auto mt-2 max-w-md">
              {templates.length === 0
                ? isOwnerMode
                  ? 'Open the workflow canvas, define the public inputs and output, test it, then publish.'
                  : 'Creators have not published a template yet. Check back soon.'
                : nextCursor
                  ? 'Search and filters look at the templates loaded so far. Load more to search the rest.'
                  : 'Try another search or media filter.'}
            </Text>
            {!isOwnerMode && templates.length > 0 && nextCursor ? (
              <LoadMoreTemplates
                className="mt-6"
                error={loadMoreError}
                isLoading={isLoadingMore}
                onLoadMore={() => void loadMore()}
              />
            ) : null}
            {isOwnerMode && templates.length === 0 ? (
              <Button href="/templates/new" variant="primary" icon={Plus} className="mt-6">
                Create template
              </Button>
            ) : null}
          </Surface>
        ) : null}
      </div>
      </>) : null}
    </TemplatePageShell>
  );
}
