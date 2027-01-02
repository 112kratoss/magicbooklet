import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createMobileNotificationHistory, withMobileNotificationHistory } from '@/__tests__/fixtures/mobile-notification-history';
import { notifyGenerationStatus, notifyStudioRunStopped } from '@/lib/mobile-notifications';

vi.hoisted(() => {
  vi.stubEnv('KIE_AI_API_KEY', 'test-key');
});

type Run = Record<string, unknown>;
const DRAWS = { quote: { drawings: { sheet: 12 } }, frame_generation_id: null, started_generation_id: null, drawings: null };

/** What the notifier sends of one creation while its owner has these runs; null for a table that cannot be read. */
async function sent(generation: { id: string; category: string }, runs: Run[] | null, status: 'succeeded' | 'failed' = 'succeeded') {
  const history = createMobileNotificationHistory();
  const asked: unknown[][] = [];
  const client = {
    from(table: string) {
      const query = {
        select: () => query,
        eq: (...given: unknown[]) => { asked.push([table, ...given]); return query; },
        order: () => query,
        single: async () => ({ data: null, error: { message: 'no row' } }),
        limit: async () => (runs ? { data: runs, error: null } : { data: null, error: { message: 'down' } }),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  await notifyGenerationStatus(withMobileNotificationHistory(client, history), { user_id: 'user-1', template_run_id: null, model: 'nano-banana-2', ...generation }, status);
  return { titles: history.sent.map(({ title }) => title), asked };
}

describe('the pictures a studio run draws for its film', () => {
  it.each([
    ['under way', { ...DRAWS, frame_generation_id: 'picture' }, 'succeeded'],
    ['under way, its link cleared', { ...DRAWS, started_generation_id: 'picture' }, 'succeeded'],
    ['made, with the next begun', { ...DRAWS, frame_generation_id: 'next', drawings: [{ handle: '@sheet_1', generationId: 'picture' }] }, 'succeeded'],
    ['lost, and asked for again', { ...DRAWS, frame_generation_id: 'next', drawings: [{ handle: '@sheet_1', generationId: null, breaks: 1, lost: ['picture'] }] }, 'failed'],
  ] as const)('say nothing of their own: one %s', async (_how, run, status) => {
    const { titles, asked } = await sent({ id: 'picture', category: 'image' }, [{ ...DRAWS }, run], status);
    expect(titles).toEqual([]);
    expect(asked[0]).toEqual(['anime_studio_runs', 'user_id', 'user-1']);
  });

  it('leave every other creation announced: the film, a picture of the person\'s, and the one frame of another template', async () => {
    expect((await sent({ id: 'film', category: 'video' }, [{ ...DRAWS, video_generation_id: 'film' }])).titles).toHaveLength(1);
    expect((await sent({ id: 'mine', category: 'image' }, [{ ...DRAWS, frame_generation_id: 'picture' }])).titles).toHaveLength(1);
    expect((await sent({ id: 'frame', category: 'image' }, [{ ...DRAWS, quote: { frame: 10 }, frame_generation_id: 'frame' }])).titles).toHaveLength(1);
    // Better an alert too many than none of a creation somebody waits for.
    expect((await sent({ id: 'mine', category: 'image' }, null)).titles).toHaveLength(1);
  });
});

it('tells the person once that a run ended before its film, and why', async () => {
  const history = createMobileNotificationHistory();
  const client = withMobileNotificationHistory({} as SupabaseClient, history);
  await notifyStudioRunStopped(client, { runId: 'run-1', userId: 'user-1', name: 'Manga to anime', why: 'The service could not draw it.' });
  expect(history.sent).toEqual([expect.objectContaining({ title: 'Manga to anime stopped', body: 'The service could not draw it.' })]);
  // One that waits for credits is not over, and may still say later that it is.
  await notifyStudioRunStopped(client, { runId: 'run-2', userId: 'user-1', name: 'Manga to anime', why: 'Top up to continue.', waitingSince: '2027-01-02T00:00:00.000Z' });
  expect(history.sent.at(-1)).toMatchObject({ title: 'Manga to anime is waiting', body: 'Top up to continue.' });
  await notifyStudioRunStopped(client, { runId: 'run-2', userId: 'user-1', name: 'Manga to anime', why: 'The service could not draw it.' });
  expect(history.sent).toHaveLength(3);
  // And each time it waits again, which is another alert than the first.
  await notifyStudioRunStopped(client, { runId: 'run-2', userId: 'user-1', name: 'Manga to anime', why: 'Top up to continue.', waitingSince: '2027-01-02T01:00:00.000Z' });
  expect(new Set(history.sent.map((alert) => (alert as { dedupe_key: string }).dedupe_key)).size).toBe(4);
});
