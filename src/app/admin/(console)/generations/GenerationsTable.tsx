import { Text } from '@/components/DesignSystem';
import type { AdminGenerationMedium, AdminGenerationRow } from '@/lib/admin-generations-service';
import type { AdminPerson } from '@/lib/admin-people';

import { DataTable, DateCell, PersonLink, StatusBadge, Td } from '../AdminUi';
import { MediaThumb } from '../MediaThumb';
import { GenerationModerationControls } from './GenerationModerationControls';

export const MEDIUM_LABELS: Record<AdminGenerationMedium, string> = {
  image: 'Image',
  video: 'Video',
  motion: 'Motion',
  audio: 'Audio',
};

const RUNNING = new Set(['pending', 'waiting', 'processing']);

/** Generations as rows, on the Generations page and on a person's own. */
export function GenerationsTable({
  generations,
  people,
}: {
  generations: AdminGenerationRow[];
  /** Who made each; left out where every row is the same person's. */
  people?: Map<string, AdminPerson>;
}) {
  return (
    <DataTable columns={['', 'Created', 'Type', 'Model', 'Status', 'Credits', 'Prompt or error', ...(people ? ['By'] : []), 'Moderation']}>
      {generations.map((generation) => {
        const person = generation.userId ? people?.get(generation.userId) : undefined;
        const medium = generation.medium ? MEDIUM_LABELS[generation.medium] : null;
        return (
          <tr key={generation.id} className="hover:bg-[var(--ui-surface-2)]">
            <Td>
              <MediaThumb
                subject="generation"
                id={generation.id}
                thumb={generation.thumb}
                label={`${medium ?? 'Generation'} from ${generation.model ?? 'an unknown model'}`}
              />
            </Td>
            <Td><DateCell value={generation.createdAt} /></Td>
            <Td>{medium ?? '—'}</Td>
            <Td>{generation.model ?? '—'}</Td>
            <Td>
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={RUNNING.has(generation.status) ? 'running' : generation.status} tone={RUNNING.has(generation.status) ? 'warning' : undefined} />
                {generation.removedAt ? <StatusBadge status="removed" tone="danger" />
                  : generation.archivedAt ? <StatusBadge status="archived" tone="neutral" /> : null}
              </div>
            </Td>
            <Td>
              {generation.cost?.toLocaleString() ?? '—'}
              {generation.refunded ? <Text as="span" variant="caption" className="block">Refunded</Text> : null}
            </Td>
            <Td>
              <div className="min-w-[180px] max-w-[360px] break-words">
                {generation.errorMessage && generation.status === 'failed' ? (
                  <span className="line-clamp-4" title={generation.errorMessage}>{generation.errorMessage}</span>
                ) : generation.prompt ? (
                  <span className="line-clamp-2" title={generation.prompt}>{generation.prompt}</span>
                ) : (
                  <Text as="span" variant="caption">{generation.onShow ? 'No prompt' : 'Private. Open it to read the prompt.'}</Text>
                )}
              </div>
            </Td>
            {people ? <Td><PersonLink userId={generation.userId} person={person} /></Td> : null}
            <Td>
              <GenerationModerationControls generationId={generation.id} isRemoved={Boolean(generation.removedAt)} />
            </Td>
          </tr>
        );
      })}
    </DataTable>
  );
}
