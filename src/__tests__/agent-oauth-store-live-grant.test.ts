import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import { hasUsableFullAgentGrant } from '@/lib/agent-oauth-store';

const USER = '11111111-1111-4111-8111-111111111111';

function grants(answer: { data?: unknown; error?: unknown }) {
  const asked: unknown[][] = [];
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null }).then(resolve),
  };
  for (const step of ['select', 'eq', 'is', 'or', 'limit']) {
    query[step] = (...args: unknown[]) => {
      asked.push([step, ...args]);
      return query;
    };
  }
  return { asked, admin: { from: (table: string) => (asked.push(['from', table]), query) } as unknown as SupabaseClient };
}

describe('whether an agent can act for an account on the full server', () => {
  it('is a grant for that server, not revoked, given or used within a refresh token’s ninety days', async () => {
    const { admin, asked } = grants({ data: [{ id: 'g' }] });
    expect(await hasUsableFullAgentGrant(admin, USER, Date.UTC(2026, 11, 22))).toBe(true);
    expect(asked).toEqual([
      ['from', 'agent_oauth_grants'],
      ['select', 'id'],
      ['eq', 'user_id', USER],
      ['eq', 'surface', 'full'],
      ['is', 'revoked_at', null],
      ['or', 'last_used_at.gte.2026-09-23T00:00:00.000Z,created_at.gte.2026-09-23T00:00:00.000Z'],
      ['limit', 1],
    ]);
  });

  it('is no when there is none, and throws when it cannot be read', async () => {
    expect(await hasUsableFullAgentGrant(grants({ data: [] }).admin, USER)).toBe(false);
    await expect(hasUsableFullAgentGrant(grants({ error: { message: 'down' } }).admin, USER)).rejects.toEqual({ message: 'down' });
  });
});
