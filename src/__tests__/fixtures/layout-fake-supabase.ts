import type { SupabaseClient } from '@supabase/supabase-js';

/** One read or delete the code under test made, as it would reach PostgREST. */
export type FakeTableCall = {
  table: string;
  operation: 'select' | 'delete';
  columns?: string;
  filters: Array<[string, unknown]>;
  order?: [string, unknown];
  limit?: number;
  single: boolean;
};
export type FakeRpcCall = { name: string; args: Record<string, unknown> };
type Answer = { data?: unknown; error?: unknown };

/**
 * A Supabase client that answers what a test tells it to and records what it was asked. A table's
 * answer is its rows; `maybeSingle` gives the first or null, as PostgREST does.
 */
export function fakeLayoutSupabase(
  answers: {
    tables?: Record<string, (call: FakeTableCall) => Answer>;
    rpc?: Record<string, (args: Record<string, unknown>) => Answer>;
  } = {},
) {
  const tableCalls: FakeTableCall[] = [];
  const rpcCalls: FakeRpcCall[] = [];

  const settle = (call: FakeTableCall) => {
    const answer = answers.tables?.[call.table]?.(call) ?? { data: [] };
    const rows = Array.isArray(answer.data) ? answer.data : answer.data == null ? [] : [answer.data];
    return { data: call.single ? (rows[0] ?? null) : rows, error: answer.error ?? null };
  };

  const client = {
    from(table: string) {
      const call: FakeTableCall = { table, operation: 'select', filters: [], single: false };
      tableCalls.push(call);
      const query = {
        select(columns: string) {
          call.columns = columns;
          return query;
        },
        delete() {
          call.operation = 'delete';
          return query;
        },
        eq(column: string, value: unknown) {
          call.filters.push([column, value]);
          return query;
        },
        in(column: string, values: unknown[]) {
          call.filters.push([column, values]);
          return query;
        },
        neq(column: string, value: unknown) {
          call.filters.push([`${column} is not`, value]);
          return query;
        },
        gte(column: string, value: unknown) {
          call.filters.push([`${column} from`, value]);
          return query;
        },
        gt(column: string, value: unknown) {
          call.filters.push([`${column} after`, value]);
          return query;
        },
        order(column: string, options: unknown) {
          call.order = [column, options];
          return query;
        },
        limit(value: number) {
          call.limit = value;
          return query;
        },
        maybeSingle() {
          call.single = true;
          return Promise.resolve(settle(call));
        },
        then<T>(resolve: (value: ReturnType<typeof settle>) => T) {
          return Promise.resolve(settle(call)).then(resolve);
        },
      };
      return query;
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      const answer = answers.rpc?.[name]?.(args) ?? { data: null };
      return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
    },
  };

  return { client: client as unknown as SupabaseClient, tableCalls, rpcCalls };
}

export const LAYOUT_TEST_USER = '1a100000-0000-4000-8000-000000000001';
export const LAYOUT_TEST_PROJECT = '2b200000-0000-4000-8000-000000000002';
export const LAYOUT_TEST_REVISION = '3c300000-0000-4000-8000-000000000003';
