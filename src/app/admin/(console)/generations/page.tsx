import Link from 'next/link';

import { Text } from '@/components/DesignSystem';
import { requireAdminIdentity } from '@/lib/admin-auth';
import { ADMIN_WINDOW_LABELS, pickParam, presentParams } from '@/lib/admin-filter-params';
import {
  listAdminFailureGroups,
  listAdminGenerations,
  listAdminModelCounts,
  type AdminFailureGroup,
  type AdminModelCount,
} from '@/lib/admin-generations-service';
import { loadAdminPeople } from '@/lib/admin-people';
import { createServiceClient } from '@/lib/server-helpers';

import { DataTable, EmptyState, PageHeader, Pagination, Td, formatRelative, parseOffset } from '../AdminUi';
import { FilterBar } from '../FilterBar';
import { ADMIN_WHOSE, whoseSelect, type AdminWhose } from '../whose-filter';
import { GenerationsTable } from './GenerationsTable';
import { NOT_RECORDED, readGenerationFilters, type GenerationFilterParams } from './generation-filters';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 40;

function reasonText(reason: string): string {
  return reason.trim() ? reason.replace(/\[(?:n|id)\]/g, '…') : 'No reason was recorded';
}

/** Why runs failed, most common first, each opening its runs. */
function FailureGroups({
  groups,
  totalGroups,
  models,
  when,
  whose,
}: {
  groups: AdminFailureGroup[];
  totalGroups: number;
  models: AdminModelCount[];
  when?: string;
  whose?: AdminWhose;
}) {
  const runs = new Map(models.map((entry) => [entry.model, entry]));
  return (
    <section className="mb-8">
      <Text as="h2" variant="cardTitle" className="mb-3">Why they failed</Text>
      <DataTable columns={['Reason', 'Model', 'Failed', 'Share of the model’s runs', 'People', 'Latest']}>
        {groups.map((group) => {
          const run = runs.get(group.model);
          const query = new URLSearchParams(presentParams({
            status: 'failed',
            model: group.model ?? NOT_RECORDED,
            when,
            whose,
            reason: group.reason || NOT_RECORDED,
          }));
          return (
            <tr key={`${group.model}-${group.reason}`} className="hover:bg-[var(--ui-surface-2)]">
              <Td className="min-w-[220px]">
                <Link href={`/admin/generations?${query}`} className="line-clamp-3 max-w-xl break-words text-[var(--ui-text-primary)] underline">
                  {reasonText(group.reason)}
                </Link>
              </Td>
              <Td>{group.model ?? '—'}</Td>
              <Td>{group.failed.toLocaleString()}</Td>
              <Td>{run && run.total > 0 ? `${Math.round((group.failed / run.total) * 100)}% of ${run.total.toLocaleString()}` : '—'}</Td>
              <Td>{group.people.toLocaleString()}</Td>
              <Td className="whitespace-nowrap">{formatRelative(group.lastFailedAt)}</Td>
            </tr>
          );
        })}
      </DataTable>
      {totalGroups > groups.length ? (
        <Text variant="caption" className="mt-2 block">
          The {groups.length} most common of {totalGroups.toLocaleString()} reasons.
        </Text>
      ) : null}
    </section>
  );
}

export default async function AdminGenerationsPage({
  searchParams,
}: {
  searchParams: Promise<GenerationFilterParams & { whose?: string; offset?: string }>;
}) {
  await requireAdminIdentity();
  const params = await searchParams;
  const { filters, selects, search, when, present } = readGenerationFilters(params);
  const whose = pickParam(params.whose, ADMIN_WHOSE);
  const withoutOwn = whose === 'others';
  const client = createServiceClient();
  // The reasons open with the failures, and step aside once one is picked or
  // the list is narrowed by something they are not counted by.
  const showsReasons = filters.status === 'failed' && filters.reason === undefined
    && !search && !filters.medium && filters.model === undefined && !filters.reach;

  const [list, models, failures] = await Promise.all([
    listAdminGenerations(client, {
      ...filters,
      withoutOwn,
      limit: PAGE_SIZE,
      offset: parseOffset(params.offset, PAGE_SIZE),
    }),
    listAdminModelCounts(client, filters.since, undefined, withoutOwn),
    showsReasons ? listAdminFailureGroups(client, { since: filters.since, withoutOwn }) : null,
  ]);
  const people = await loadAdminPeople(client, list.generations.map((generation) => generation.userId));

  return (
    <>
      <PageHeader
        title="Generations"
        description="Every image, video and motion run. Private ones stay covered until you press them, and each one you open is recorded."
      />
      <FilterBar
        action="/admin/generations"
        search={{ value: search, placeholder: 'Model, error, public prompt, ID', label: 'Search generations' }}
        selects={[whoseSelect(whose), ...selects(models)]}
        carry={present.reason ? { reason: present.reason } : undefined}
      />

      {filters.reason !== undefined ? (
        <Text variant="bodySm" className="mb-4">
          Failed with: <span className="text-[var(--ui-text-primary)]">{reasonText(filters.reason)}</span>
        </Text>
      ) : null}

      {failures && failures.groups.length > 0 ? (
        <FailureGroups groups={failures.groups} totalGroups={failures.totalGroups} models={models} when={when} whose={whose} />
      ) : null}

      {list.generations.length === 0
        ? <EmptyState message={`No generations match these filters${when ? ` in the ${ADMIN_WINDOW_LABELS[when].toLowerCase()}` : ''}.`} />
        : <GenerationsTable generations={list.generations} people={people} />}
      <Pagination
        basePath="/admin/generations"
        offset={list.offset}
        pageSize={PAGE_SIZE}
        total={list.total}
        otherParams={presentParams({ ...present, whose })}
        noun="generations"
      />
    </>
  );
}
