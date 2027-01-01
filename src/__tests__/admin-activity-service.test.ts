import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { collectAdminActivity } from '@/lib/admin-activity-service';

/** The equality filters each table was read with, as "table.column=value". */
const filters: string[] = [];
/** The tables read, in order. */
const tables: string[] = [];

function client(rows: Record<string, Array<Record<string, unknown>>>) {
  filters.length = 0;
  tables.length = 0;
  return {
    from(table: string) {
      tables.push(table);
      const all = rows[table] ?? [];
      const result = { data: all, error: null };
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      Object.assign(builder, {
        select: chain,
        not: chain,
        gte: (column: string, value: unknown) => {
          filters.push(`${table}.${column}>=${String(value)}`);
          return builder;
        },
        range: (from: number, to: number) => Promise.resolve({
          data: all.slice(from, to + 1), error: null, count: all.length, status: 200,
        }),
        eq: (column: string, value: unknown) => {
          filters.push(`${table}.${column}=${String(value)}`);
          return builder;
        },
        order: chain,
        limit: () => Promise.resolve(result),
      });
      return builder;
    },
  } as unknown as SupabaseClient;
}

const SOURCES = {
  admin_credit_adjustments: [{
    id: 'c1', user_id: 'u1', reviewer_id: 'r1',
    credits_delta: 0, promotional_credits_delta: 500,
    reason: 'Goodwill.', created_at: '2026-08-18T10:00:00.000Z',
  }],
  admin_user_sanctions: [{
    id: 's1', user_id: 'u2', reviewer_id: 'r1', action: 'suspend',
    reason: 'Spam ring.', suspended_until: '2026-08-25T00:00:00.000Z',
    created_at: '2026-08-18T12:00:00.000Z',
  }],
  post_reports: [{
    id: 'p1', post_id: 'post-abc', reviewed_by: 'r1',
    reviewed_at: '2026-08-18T11:00:00.000Z',
    resolution_action: 'take_down', resolution_note: 'Policy 2.1.',
  }],
  admin_post_moderation_actions: [{
    id: 'pa1', post_id: 'post-direct', reviewer_id: 'r1', action: 'hide',
    reason: 'Pending legal review.', created_at: '2026-08-18T11:30:00.000Z',
  }],
  moderation_reports: [{
    id: 'm1', reported_user_id: 'u2', reviewed_by: 'r1',
    reviewed_at: '2026-08-18T09:00:00.000Z', status: 'dismissed', resolution_note: null,
  }],
  creator_payout_requests: [{
    id: 'y1', user_id: 'u1', resolved_by: 'r1',
    resolved_at: '2026-08-18T08:00:00.000Z', status: 'paid',
    resolution_note: 'NEFT.', amount_token_subunits: 1200000,
  }],
  referral_review_events: [{
    id: 'rr1', attribution_id: 'a77r1b00-0000-4000-8000-000000000001', referral_code_id: null,
    action: 'block', reviewer_id: 'r1', reason: 'Two accounts, one person.',
    created_at: '2026-08-18T07:00:00.000Z',
  }, {
    id: 'rr2', attribution_id: null, referral_code_id: 'c0de0000-0000-4000-8000-000000000002',
    action: 'disable_code', reviewer_id: 'r1', reason: 'Repeated self-invites.',
    created_at: '2026-08-18T06:00:00.000Z',
  }],
  admin_media_views: [{
    id: 'v1', reviewer_id: 'r1', subject_type: 'generation', subject_id: 'abcdef12-0000-4000-8000-000000000001',
    owner_user_id: 'u2', created_at: '2026-08-18T13:00:00.000Z',
  }, {
    id: 'v2', reviewer_id: 'r1', subject_type: 'post', subject_id: 'fedcba21-0000-4000-8000-000000000002',
    owner_user_id: null, created_at: '2026-08-10T13:00:00.000Z',
  }],
};

describe('collectAdminActivity', () => {
  it('merges every action type into one newest-first feed', async () => {
    const feed = await collectAdminActivity(client(SOURCES));

    expect(feed.total).toBe(8);
    expect(feed.entries.map((entry) => entry.kind)).toEqual([
      'user-sanction',
      'post-moderation',
      'post-moderation',
      'credit-adjustment',
      'subject-moderation',
      'payout',
      'referral-review',
      'referral-review',
    ]);
  });

  // The abuse guard writes its own blocks to the same trail. A feed of what
  // operators did must not list what nobody did.
  it('lists an operator’s referral decisions, and reads none of the guard’s', async () => {
    const feed = await collectAdminActivity(client(SOURCES));

    expect(filters).toEqual(['referral_review_events.source=operator']);
    expect(feed.entries.find((entry) => entry.id === 'referral-review-rr1')).toMatchObject({
      kind: 'referral-review',
      action: 'blocked a referral',
      reviewerId: 'r1',
      summary: 'Referral a77r1b00…',
      rationale: 'Two accounts, one person.',
      at: '2026-08-18T07:00:00.000Z',
    });
    expect(feed.entries.find((entry) => entry.id === 'referral-review-rr2')).toMatchObject({
      action: 'switched an invite link off',
      summary: 'Invite link c0de0000…',
    });
  });

  it('includes proactive post actions that have no report row', async () => {
    const feed = await collectAdminActivity(client(SOURCES));
    const action = feed.entries.find((entry) => entry.id === 'post-action-pa1');

    expect(action).toMatchObject({
      kind: 'post-moderation',
      action: 'hid a post',
      reviewerId: 'r1',
      rationale: 'Pending legal review.',
    });
  });

  it('times each entry by when the operator acted, not when the record was created', async () => {
    const feed = await collectAdminActivity(client(SOURCES));

    // The payout row was requested long before it was resolved; the feed uses
    // resolved_at, which is when a human made a decision.
    const payout = feed.entries.find((entry) => entry.kind === 'payout');
    expect(payout?.at).toBe('2026-08-18T08:00:00.000Z');
    const postDecision = feed.entries.find((entry) => entry.id === 'post-report-p1');
    expect(postDecision?.at).toBe('2026-08-18T11:00:00.000Z');
  });

  it('keeps a suspension expiry raw so the page can format it', async () => {
    const feed = await collectAdminActivity(client(SOURCES));
    const sanction = feed.entries.find((entry) => entry.kind === 'user-sanction');

    expect(sanction?.summary).toBe('Sign-in blocked until');
    expect(sanction?.summaryUntil).toBe('2026-08-25T00:00:00.000Z');
    // A reinstatement has nothing to expire.
    expect(feed.entries.find((entry) => entry.kind === 'payout')?.summaryUntil).toBeNull();
  });

  it('carries the rationale, and marks its absence rather than dropping the row', async () => {
    const feed = await collectAdminActivity(client(SOURCES));

    expect(feed.entries.find((entry) => entry.kind === 'credit-adjustment')?.rationale).toBe('Goodwill.');
    const noNote = feed.entries.find((entry) => entry.kind === 'subject-moderation');
    expect(noNote).toBeDefined();
    expect(noNote?.rationale).toBeNull();
  });

  it('describes a balance change by its direction and column', async () => {
    const feed = await collectAdminActivity(client(SOURCES));

    expect(feed.entries.find((entry) => entry.kind === 'credit-adjustment')?.summary)
      .toBe('+500 promotional');
  });

  it('pages the merged list and falls back to page one past the end', async () => {
    const page = await collectAdminActivity(client(SOURCES), { pageSize: 2, offset: 2 });
    expect(page.entries).toHaveLength(2);
    expect(page.offset).toBe(2);

    const beyond = await collectAdminActivity(client(SOURCES), { pageSize: 2, offset: 500 });
    expect(beyond.offset).toBe(0);
    expect(beyond.entries).toHaveLength(2);
  });

  it('reports nothing truncated when every source is under its cap', async () => {
    const feed = await collectAdminActivity(client(SOURCES));
    expect(feed.truncated).toBe(false);
  });

  /** A silently capped audit log reads as "this is everything" when it is not. */
  it('flags truncation when a source fills its fetch cap', async () => {
    const many = Array.from({ length: 250 }, (_, index) => ({
      id: `c${index}`, user_id: 'u1', reviewer_id: 'r1',
      credits_delta: 1, promotional_credits_delta: 0,
      reason: 'bulk', created_at: '2026-08-18T10:00:00.000Z',
    }));

    const feed = await collectAdminActivity(client({ ...SOURCES, admin_credit_adjustments: many }));

    expect(feed.truncated).toBe(true);
  });

  it('lists one type of action on its own', async () => {
    const feed = await collectAdminActivity(client(SOURCES), { kind: 'post-moderation' });

    expect(feed.entries.map((entry) => entry.id)).toEqual(['post-action-pa1', 'post-report-p1']);
    expect(feed.total).toBe(2);
  });

  it('lists what was done since a moment', async () => {
    const feed = await collectAdminActivity(client(SOURCES), { since: '2026-08-18T10:30:00.000Z' });

    expect(feed.entries.map((entry) => entry.id)).toEqual(['sanction-s1', 'post-action-pa1', 'post-report-p1']);
  });

  // The console promises that opening something private is recorded, so the
  // record has to be readable; among the decisions it would bury them.
  it('keeps private media opened out of the decisions, and lists it when asked', async () => {
    const decisions = await collectAdminActivity(client(SOURCES));
    expect(decisions.entries.some((entry) => entry.kind === 'media-view')).toBe(false);
    expect(tables).not.toContain('admin_media_views');

    const looks = await collectAdminActivity(client(SOURCES), { kind: 'media-view' });
    expect(looks.entries).toMatchObject([
      { action: 'opened a private generation', summary: 'Generation abcdef12…', subjectUserId: 'u2', reviewerId: 'r1' },
      { action: 'opened a private post', summary: 'Post fedcba21…', subjectUserId: null },
    ]);
  });

  // Looks are the one record an evening of reviewing fills past any cap, so all of it has to be reachable.
  it('pages every private item opened, past the newest 250', async () => {
    const looks = Array.from({ length: 620 }, (_, index) => ({
      id: `v${index}`, reviewer_id: 'r1', subject_type: 'generation', subject_id: `abcdef12-${index}`,
      owner_user_id: 'u2', created_at: '2026-08-18T13:00:00.000Z',
    }));
    const read = (options: { offset?: number; since?: string }) => (
      collectAdminActivity(client({ ...SOURCES, admin_media_views: looks }), { kind: 'media-view', pageSize: 50, ...options })
    );

    const last = await read({ offset: 600 });
    expect(last).toMatchObject({ total: 620, offset: 600, pageSize: 50, truncated: false });
    expect(last.entries.map((entry) => entry.id)).toEqual(looks.slice(600).map((look) => `media-view-${look.id}`));

    // An address past the end lands on the first page, as every list of the console does.
    expect((await read({ offset: 5000 })).offset).toBe(0);
    await read({ since: '2026-08-18T00:00:00.000Z' });
    expect(filters).toEqual(['admin_media_views.created_at>=2026-08-18T00:00:00.000Z']);
  });

  it('flags a capped source only where what it left out would be listed', async () => {
    const many = Array.from({ length: 250 }, (_, index) => ({
      id: `c${index}`, user_id: 'u1', reviewer_id: 'r1',
      credits_delta: 1, promotional_credits_delta: 0, reason: 'bulk',
      created_at: new Date(Date.UTC(2026, 7, 18, 10) - index * 60 * 60_000).toISOString(),
    }));
    const sources = { ...SOURCES, admin_credit_adjustments: many };

    // Every row read is inside the month, so there may be more behind the cap.
    expect((await collectAdminActivity(client(sources), { since: '2026-08-01T00:00:00.000Z' })).truncated).toBe(true);
    // The oldest row read is older than the window: the window is complete.
    expect((await collectAdminActivity(client(sources), { since: '2026-08-17T00:00:00.000Z' })).truncated).toBe(false);
    // Another type's list is not short of anything.
    expect((await collectAdminActivity(client(sources), { kind: 'payout' })).truncated).toBe(false);
  });

  it('surfaces a query failure instead of reporting a partial log as complete', async () => {
    const failing = {
      from: () => {
        const builder: Record<string, unknown> = {};
        const chain = () => builder;
        Object.assign(builder, {
          select: chain, not: chain, eq: chain, order: chain,
          limit: () => Promise.resolve({ data: null, error: new Error('permission denied') }),
          range: () => Promise.resolve({ data: null, error: new Error('permission denied'), count: null, status: 403 }),
        });
        return builder;
      },
    } as unknown as SupabaseClient;

    await expect(collectAdminActivity(failing)).rejects.toThrow(/permission denied/);
    await expect(collectAdminActivity(failing, { kind: 'media-view' })).rejects.toThrow(/permission denied/);
  });
});
