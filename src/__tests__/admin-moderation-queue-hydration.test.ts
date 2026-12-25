import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ reports: vi.fn(), generations: vi.fn(), posts: vi.fn(), people: vi.fn() }));

vi.mock('@/lib/showcase-feed-cache', () => ({}));
vi.mock('@/lib/moderation-ops', () => ({ listOpenModerationReports: mocks.reports }));
vi.mock('@/lib/admin-generations-service', () => ({ loadAdminGenerations: mocks.generations }));
vi.mock('@/lib/admin-posts-service', () => ({ loadAdminPosts: mocks.posts }));
vi.mock('@/lib/admin-people', () => ({ loadAdminPeople: mocks.people }));

import { collectAdminModerationQueue } from '@/lib/admin-moderation-service';

const client = {} as SupabaseClient;
const subject = (fields: Record<string, unknown>) => ({
  createdAt: '2026-12-20T00:00:00.000Z', generationId: null, reportedUserId: null, comment: null, template: null, ...fields,
});

// A report holds an id and the reporter's words. The queue reads the thing itself beside it.
describe('what the moderation queue reads beside its reports', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.generations.mockResolvedValue(new Map());
    mocks.posts.mockResolvedValue(new Map());
    mocks.people.mockResolvedValue(new Map());
  });

  it('reads each reported generation and post once, and names everyone they belong to', async () => {
    const generations = new Map([['g1', { id: 'g1', userId: 'maker' }]]);
    const posts = new Map([['p1', { id: 'p1', title: null, titleCovered: true }]]);
    const people = new Map([['maker', { displayName: 'Mira' }]]);
    mocks.generations.mockResolvedValue(generations);
    mocks.posts.mockResolvedValue(posts);
    mocks.people.mockResolvedValue(people);
    mocks.reports.mockResolvedValue({
      postReports: [
        { createdAt: '2026-12-22T00:00:00.000Z', post: { id: 'p1', userId: 'poster' } },
        { createdAt: '2026-12-21T00:00:00.000Z', post: { id: 'p1', userId: 'poster' } },
        // The post went between the two reads.
        { createdAt: '2026-12-23T00:00:00.000Z', post: null },
      ],
      subjectReports: [
        subject({ generationId: 'g1' }), subject({ generationId: 'g1', createdAt: '2026-12-19T00:00:00.000Z' }), subject({ generationId: 'deleted' }),
        subject({ reportedUserId: 'reported' }), subject({ comment: { authorUserId: 'commenter' } }), subject({ template: { creatorUserId: 'designer' } }),
      ],
    });

    const queue = await collectAdminModerationQueue(client);

    expect(mocks.generations).toHaveBeenCalledWith(client, ['g1', 'deleted']);
    expect(mocks.posts).toHaveBeenCalledWith(client, ['p1']);
    expect(mocks.people.mock.calls[0][1].filter(Boolean).sort()).toEqual(['commenter', 'designer', 'maker', 'poster', 'poster', 'reported']);
    expect(queue).toMatchObject({ openCount: 9, oldestOpenAt: '2026-12-19T00:00:00.000Z', generations, posts, people });
  });

  it('is empty, not broken, with no report open', async () => {
    mocks.reports.mockResolvedValue({ postReports: [], subjectReports: [] });

    expect(await collectAdminModerationQueue(client)).toMatchObject({ openCount: 0, oldestOpenAt: null });
    expect(mocks.generations).toHaveBeenCalledWith(client, []);
  });
});
