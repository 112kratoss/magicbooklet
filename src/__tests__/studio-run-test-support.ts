import type { SupabaseClient } from '@supabase/supabase-js';

export type StudioRow = Record<string, unknown>;

/** The PostgREST calls the studio's engine makes, over its runs and the generations they start, in memory. */
export function fakeStudioDatabase() {
  const tables: Record<'anime_studio_runs' | 'generations' | 'studio_template_switches', StudioRow[]> = {
    anime_studio_runs: [], generations: [], studio_template_switches: [],
  };

  class Query {
    private filters: Array<(row: StudioRow) => boolean> = [];
    private patch: StudioRow | null = null;
    private inserted: StudioRow | null = null;
    private sortBy: string | null = null;
    private cap = Infinity;

    constructor(private readonly rows: StudioRow[]) {}

    select() { return this; }
    update(patch: StudioRow) { this.patch = patch; return this; }
    insert(row: StudioRow) { this.inserted = row; return this; }
    eq(column: string, value: unknown) {
      const [field, key] = column.split('->>');
      return this.where((row) => (key ? (row[field] as StudioRow | null | undefined)?.[key] : row[field]) === value);
    }
    in(column: string, values: unknown[]) { return this.where((row) => values.includes(row[column])); }
    lte(column: string, value: string) { return this.where((row) => String(row[column]) <= value); }
    gte(column: string, value: string) { return this.where((row) => String(row[column]) >= value); }
    /** The one `not` the engine writes: a column that holds something. */
    not(column: string) { return this.where((row) => row[column] !== null && row[column] !== undefined); }
    /** The one `or` the engine writes: a run nobody holds, or whose lease is stale. */
    or(expression: string) {
      const staleBefore = /locked_at\.lt\.(.+)$/.exec(expression)?.[1] ?? '';
      return this.where((row) => row.locked_at === null || String(row.locked_at) < staleBefore);
    }
    order(column: string) { this.sortBy = column; return this; }
    limit(count: number) { this.cap = count; return this; }
    single() { return this.maybeSingle(); }
    async maybeSingle() { const { data, error } = this.run(); return { data: data[0] ?? null, error }; }
    then<T>(resolve: (value: { data: StudioRow[]; error: unknown }) => T) { return Promise.resolve(this.run()).then(resolve); }

    private where(filter: (row: StudioRow) => boolean) { this.filters.push(filter); return this; }

    private run(): { data: StudioRow[]; error: unknown } {
      if (this.inserted) {
        const { user_id, idempotency_key } = this.inserted;
        if (this.rows.some((row) => row.user_id === user_id && row.idempotency_key === idempotency_key)) return { data: [], error: { code: '23505' } };
        const now = new Date().toISOString();
        this.rows.push({
          id: `00000000-0000-4000-8000-${String(this.rows.length + 1).padStart(12, '0')}`,
          resume_status: null, scene: null, draws_frame: null, frame_generation_id: null, video_generation_id: null,
          write_try: 0, frame_try: 0, video_try: 0, rewrites_used: 0, resends_used: 0, pending_rewrite: null,
          changes: {}, writer_charge: null, failure_reason: null, busy_since: null, next_attempt_at: now,
          locked_at: null, locked_by: null, created_at: now, updated_at: now, finished_at: null,
          ...this.inserted,
        });
        return { data: this.rows.slice(-1), error: null };
      }
      let matched = this.rows.filter((row) => this.filters.every((filter) => filter(row)));
      const { sortBy } = this;
      if (sortBy) matched = matched.toSorted((a, b) => String(a[sortBy]).localeCompare(String(b[sortBy])));
      matched = matched.slice(0, this.cap);
      if (this.patch) for (const row of matched) Object.assign(row, this.patch);
      return { data: matched.map((row) => ({ ...row })), error: null };
    }
  }

  const client = { from: (table: keyof typeof tables) => new Query(tables[table]) } as unknown as SupabaseClient;
  return { client, tables };
}
