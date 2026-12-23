import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { postgrestSelect } from './fixtures/postgrest-select';

const nextCacheState = vi.hoisted(() => ({
  invocations: [] as unknown[][],
  definitions: [] as Array<{
    keyParts: string[];
    options: { revalidate?: number; tags?: string[] } | undefined;
  }>,
}));

// The remix gate's paid-terms rule, which the read of one link-only post asks; its own
// cases are `remix-access.test.ts` and the post page's (`public-post-moderation-boundary`).
const remixAccessMocks = vi.hoisted(() => ({ isLinkOnlyPostRemixClosed: vi.fn() }));
vi.mock('@/lib/remix-access', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/remix-access')>()),
  isLinkOnlyPostRemixClosed: remixAccessMocks.isLinkOnlyPostRemixClosed,
}));

vi.mock('next/cache', () => ({
  unstable_cache: (
    fn: (...args: unknown[]) => unknown,
    keyParts: string[],
    options?: { revalidate?: number; tags?: string[] },
  ) => {
    nextCacheState.definitions.push({ keyParts, options });
    return async (...args: unknown[]) => {
      nextCacheState.invocations.push(args);
      return fn(...args);
    };
  },
}));

type ProfileRow = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
};

type PostRow = {
  id: string;
  output_url: string | null;
  showcase_asset_path: string | null;
  prompt: string | null;
  title: string | null;
  body: string | null;
  category: 'image' | 'video' | 'motion' | 'ugc-ad' | 'text';
  post_format: 'text' | 'media' | 'mixed';
  save_count: number | null;
  remix_count: number | null;
  created_at: string;
  user_id: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  source_kind: 'magicbooklet' | 'emptybooklet' | 'ugc_copy' | 'external' | 'manual';
  source_tool: string | null;
  source_tool_slug?: string | null;
  review_status?: string | null;
  generation_id: string | null;
  archived_at?: string | null;
  description?: string | null;
  creation_mode?: 'motion' | null;
  is_nsfw?: boolean;
  /** The post's own "Allow remixes" (20261105152921); left out, it allows them. */
  remixes_allowed?: boolean | null;
};

type GenerationModelRow = {
  id: string;
  model: string;
  output_url?: string | null;
  showcase_asset_path?: string | null;
  category?: string | null;
  prompt?: string | null;
  title?: string | null;
  preview_url?: string | null;
  preview_width?: number | null;
  preview_height?: number | null;
  thumbnail_url?: string | null;
  save_count?: number | null;
  remix_count?: number | null;
  created_at?: string;
  user_id?: string | null;
  is_public?: boolean | null;
  status?: string | null;
  workflow_settings?: Record<string, unknown> | null;
  template_run_id?: string | null;
  template_run_step_id?: string | null;
};

type GenerationInputMediaRow = {
  id: string;
  generation_id: string;
  user_id: string;
  media_type: 'image' | 'video' | 'audio';
  role: string;
  label: string | null;
  storage_path: string;
  source_generation_id: string | null;
  sort_order: number | null;
  metadata: Record<string, unknown> | null;
};

type ResourceBundleRow = {
  id: string;
  post_id: string;
  title: string;
  access_mode: 'free' | 'paid';
  price_usd_cents: number;
  preview_text: string;
  prompt_text?: string | null;
  notes_markdown?: string | null;
  workflow_share_url?: string | null;
  workflow_snapshot?: unknown;
  attachments?: unknown;
  resource_sections?: unknown;
  resource_items?: unknown;
  allow_remix: boolean;
  sales_count?: number;
  free_unlock_count?: number;
  status: 'published' | 'draft';
};

type PostSaveRow = {
  user_id: string;
  post_id: string;
};

type PostResourceBundlePurchaseRow = {
  bundle_id: string;
  buyer_user_id: string;
};

type UserBlockRow = {
  blocker_user_id: string;
  blocked_user_id: string;
};

type PostMediaRow = {
  id: string;
  post_id: string;
  storage_path: string | null;
  external_url: string | null;
  media_kind: 'image' | 'video';
  content_type: string | null;
  original_name: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  sort_order: number;
  preview_storage_path?: string | null;
  project_role?: 'final_cut' | 'shot' | null;
  shot_title?: string | null;
  generation_id?: string | null;
};

let profilesState: ProfileRow[] = [];
let postsState: PostRow[] = [];
let postMediaState: PostMediaRow[] = [];
let generationModelsState: GenerationModelRow[] = [];
let generationInputMediaState: GenerationInputMediaRow[] = [];
let resourceBundlesState: ResourceBundleRow[] = [];
let postSavesState: PostSaveRow[] = [];
let postResourceBundlePurchasesState: PostResourceBundlePurchaseRow[] = [];
let userBlocksState: UserBlockRow[] = [];
let postsSchemaMissingState = false;
let lastPurchaseBundleIds: unknown[] | null = null;
// Holds the creator profile read open while set, to see what else has started.
let profilesGate: Promise<void> | null = null;
let tableAccesses: string[] = [];
let rpcAccesses: string[] = [];
// Every select of the generations table, as sent.
let generationSelects: string[] = [];
// The NSFW posts a viewer has revealed (`has_nsfw_reveal`).
let nsfwRevealsState: Array<{ postId: string; viewerId: string }> = [];
// Every direct read of the recipe table: its columns, posts and filters.
let bundleTableReads: Array<{ columns: string; postIds: unknown[]; filters: Record<string, unknown> }> = [];
// Forces the fake to answer the top-sales RPC as missing, so the legacy
// scan fallback for un-migrated databases stays covered.
let topSalesRpcMissingState = false;
// Every explicit `.range()` read of posts, with the predicates it carried.
let postsRangeReads: Array<{
  start: number;
  end: number;
  filters: Record<string, unknown>;
  notEqual: Record<string, unknown>;
}> = [];
// While set, the fake answers what the real For you ranking reads and writes:
// the active algorithm (v1 retrieval), the candidate rows its RPC returns, no
// experiment, no session to reuse and no hides or reports; and the session
// write waits on `writeGate`.
let rankedFeedState: {
  candidatePostIds: string[];
  writeGate: Promise<void>;
  onWriteStarted: () => void;
  writes: Array<Record<string, unknown>>;
} | null = null;
// While set, every read and RPC of the fake, as `<table or function> start`
// when it is sent and `<table or function> end` when it is answered.
let queryTimeline: string[] | null = null;

const RANKED_FEED_TABLES = new Set([
  'feed_experiments',
  'feed_algorithm_versions',
  'feed_sessions',
  'feed_user_post_feedback',
  'feed_user_creator_feedback',
  'post_reports',
]);

/**
 * Records when each query of a fake client is sent and answered: a builder is
 * sent by the call that returns a promise (`maybeSingle`, `range`, a fake's
 * async `in` or `order`) or by being awaited (`then`).
 */
function recordQueries<T extends object>(client: T, timeline: string[]): T {
  const settle = <R>(label: string, pending: PromiseLike<R>) => {
    timeline.push(`${label} start`);
    return Promise.resolve(pending).then((result) => {
      timeline.push(`${label} end`);
      return result;
    });
  };
  const wrapBuilder = (label: string, builder: object): object => {
    const proxy: object = new Proxy(builder, {
      get(target, property, receiver) {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') return value;
        if (property === 'then') {
          return (resolve?: (result: unknown) => unknown, reject?: (reason: unknown) => unknown) => settle(
            label,
            new Promise((sent, failed) => { value.call(target, sent, failed); }),
          ).then(resolve, reject);
        }
        return (...args: unknown[]) => {
          const result: unknown = value.apply(target, args);
          if (result === target) return proxy;
          if (result instanceof Promise) return settle(label, result);
          return result && typeof result === 'object' ? wrapBuilder(label, result) : result;
        };
      },
    });
    return proxy;
  };
  return new Proxy(client, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property === 'from' && typeof value === 'function') {
        return (table: string) => wrapBuilder(table, value.call(target, table));
      }
      if (property === 'rpc' && typeof value === 'function') {
        return (name: string, args?: Record<string, unknown>) => settle(name, value.call(target, name, args));
      }
      return value;
    },
  });
}

// What the database fills in for a column a fixture row leaves out.
const POSTS_COLUMN_DEFAULTS: Record<string, unknown> = { review_status: 'visible', is_nsfw: false };

function createPostRow(overrides: Partial<PostRow> & { id: string; created_at: string }): PostRow {
  return {
    output_url: `generated_images/user-1/${overrides.id}.jpg`,
    showcase_asset_path: null,
    prompt: 'A creator style hero shot.',
    title: `Post ${overrides.id}`,
    body: '',
    category: 'image',
    post_format: 'media',
    save_count: 0,
    remix_count: 0,
    user_id: 'user-1',
    visibility: 'public',
    source_kind: 'external',
    source_tool: 'Runway',
    source_tool_slug: 'runway',
    generation_id: null,
    ...overrides,
  };
}

/**
 * A recipe as the read of what its unlock adds from the creation's saved
 * inputs (B3) nests it: its post, the post's generation and that generation's
 * inputs.
 */
function creationInputSource(bundle: ResourceBundleRow) {
  const post = postsState.find((row) => row.id === bundle.post_id) ?? null;
  const generation = post?.generation_id
    ? generationModelsState.find((row) => row.id === post.generation_id) ?? null
    : null;
  return {
    post_id: bundle.post_id,
    owner_user_id: post?.user_id ?? null,
    attachments: bundle.attachments ?? [],
    resource_items: bundle.resource_items ?? [],
    post: post
      ? {
          id: post.id,
          user_id: post.user_id,
          generation_id: post.generation_id,
          category: post.category,
          visibility: post.visibility,
          archived_at: post.archived_at ?? null,
          review_status: post.review_status ?? POSTS_COLUMN_DEFAULTS.review_status,
          source_kind: post.source_kind,
          generation: generation
            ? {
                id: generation.id,
                user_id: generation.user_id ?? null,
                is_public: generation.is_public ?? null,
                category: generation.category ?? null,
                workflow_settings: generation.workflow_settings ?? null,
                inputs: generationInputMediaState.filter((input) => input.generation_id === generation.id),
              }
            : null,
        }
      : null,
  };
}

function compareValues(left: string | number | null | undefined, right: string | number | null | undefined) {
  if (left === right) {
    return 0;
  }

  if (left == null) {
    return -1;
  }

  if (right == null) {
    return 1;
  }

  return left > right ? 1 : -1;
}

function createServiceClientMock() {
  const client = {
    async rpc(name: string, args?: Record<string, unknown>) {
      rpcAccesses.push(name);
      if (rankedFeedState && name === 'get_ranked_feed_candidates') {
        return {
          data: rankedFeedState.candidatePostIds.map((postId, index) => ({
            post_id: postId,
            interest_match: 1 - index / 10,
            freshness: 0.5,
            candidate_source: 'interest',
          })),
          error: null,
        };
      }
      if (rankedFeedState && name === 'persist_ranked_feed_session') {
        const state = rankedFeedState;
        state.writes.push(args ?? {});
        state.onWriteStarted();
        await state.writeGate;
        const offset = Number(args?.p_offset);
        const limit = Number(args?.p_limit);
        const items = (args?.p_items ?? []) as unknown[];
        return {
          data: {
            session_id: 'session-ranked',
            deliveries: items.slice(offset, offset + limit).map((_, index) => ({
              id: `delivery-${offset + index}`,
              position: offset + index,
            })),
          },
          error: null,
        };
      }
      if (name === 'has_nsfw_reveal') {
        return {
          data: nsfwRevealsState.some((reveal) => reveal.postId === args?.p_post_id && reveal.viewerId === args?.p_viewer_id),
          error: null,
        };
      }
      if (name === 'list_showcase_top_sales_post_ids' && !topSalesRpcMissingState) {
        // Sales order with the migration's exact tie-breaks, honoring the
        // unlock filter the way the SQL predicates do.
        const unlock = String(args?.p_unlock_filter ?? 'all');
        const publishedByPost = new Map(
          resourceBundlesState
            .filter((bundle) => bundle.status === 'published')
            .map((bundle) => [bundle.post_id, bundle]),
        );
        const ordered = [...postsState]
          .filter((post) => {
            const bundle = publishedByPost.get(post.id);
            if (unlock === 'all') return true;
            if (unlock === 'with-unlock') return Boolean(bundle);
            return bundle?.access_mode === unlock;
          })
          .sort((left, right) => (
            ((publishedByPost.get(right.id)?.sales_count ?? 0) - (publishedByPost.get(left.id)?.sales_count ?? 0))
            || String(right.created_at).localeCompare(String(left.created_at))
            || right.id.localeCompare(left.id)
          ));
        const offset = Number(args?.p_offset ?? 0);
        const limit = Number(args?.p_limit ?? 25);
        return {
          data: ordered.slice(offset, offset + limit).map((post) => ({ post_id: post.id })),
          error: null,
        };
      }
      if (name === 'get_public_post_resource_bundle_summaries') {
        return {
          data: resourceBundlesState.map((row) => (
            row.status === 'published'
              ? row
              : {
                  id: null,
                  post_id: row.post_id,
                  title: null,
                  access_mode: null,
                  price_usd_cents: null,
                  preview_text: null,
                  prompt_text: null,
                  notes_markdown: null,
                  workflow_share_url: null,
                  workflow_snapshot: null,
                  attachments: null,
                  allow_remix: null,
                  resource_sections: null,
                  resource_items: null,
                  sales_count: null,
                  free_unlock_count: null,
                  status: row.status,
                }
          )),
          error: null,
        };
      }
      return {
        data: null,
        error: {
          code: 'PGRST202',
          message: `Could not find the function public.${name} in the schema cache`,
        },
      };
    },
    storage: {
      from: vi.fn(() => ({
        getPublicUrl: vi.fn((filePath: string) => ({
          data: { publicUrl: `https://cdn.example.com/${filePath}` },
        })),
        createSignedUrl: vi.fn(async (filePath: string) => ({
          data: { signedUrl: `https://signed.example.com/${filePath}` },
          error: null,
        })),
      })),
    },
    from(table: string) {
      tableAccesses.push(table);
      if (rankedFeedState && RANKED_FEED_TABLES.has(table)) {
        const answer = {
          data: table === 'feed_algorithm_versions'
            ? {
                id: 'algorithm-1',
                algorithm_key: 'for-you-rules',
                version: 1,
                weights: {},
                retrieval_config: { candidate_limit: 300, session_item_limit: 60 },
                diversity_config: {},
              }
            : table === 'feed_experiments' || table === 'feed_sessions' ? null : [],
          error: null,
        };
        const query: Record<string, unknown> = {
          maybeSingle: async () => answer,
          then: (resolve: (value: typeof answer) => unknown, reject: (reason: unknown) => unknown) => (
            Promise.resolve(answer).then(resolve, reject)
          ),
        };
        for (const method of ['select', 'eq', 'neq', 'in', 'is', 'or', 'gt', 'gte', 'contains', 'order', 'limit']) {
          query[method] = () => query;
        }
        return query;
      }
      if (table === 'posts') {
        const filters: Record<string, unknown> = {};
        const notEqual: Record<string, unknown> = {};
        const sorts: Array<{ column: keyof PostRow; ascending: boolean }> = [];
        let textFilter = false;
        let selectedColumns: string[] | null = null;
        const missingPostsError = {
          code: 'PGRST205',
          message: "Could not find the table 'public.posts'",
        };
        const columnValue = (row: PostRow, column: string) => (
          (row as Record<string, unknown>)[column] ?? POSTS_COLUMN_DEFAULTS[column]
        );

        const read = async (start: number, end: number) => {
          if (postsSchemaMissingState) {
            return { data: null, error: missingPostsError };
          }

          const rows = [...postsState]
            .filter((row) =>
              Object.entries(filters).every(([key, value]) =>
                key === 'archived_at' && value === null
                  ? ((row as Record<string, unknown>)[key] ?? null) === null
                  : Array.isArray(value)
                    ? value.includes(columnValue(row, key))
                    : columnValue(row, key) === value
              )
            )
            .filter((row) => Object.entries(notEqual).every(([key, value]) => columnValue(row, key) !== value))
            .filter((row) => !textFilter || row.category === 'text' || row.post_format === 'mixed')
            .sort((left, right) => {
              for (const sort of sorts) {
                const comparison = compareValues(
                  left[sort.column] as string | number | null | undefined,
                  right[sort.column] as string | number | null | undefined,
                );
                if (comparison !== 0) {
                  return sort.ascending ? comparison : -comparison;
                }
              }

              return 0;
            })
            .slice(start, end + 1);

          return { data: rows, error: null };
        };

        const query = {
          select(columns?: string) {
            selectedColumns = typeof columns === 'string'
              ? columns.split(',').map((column) => column.trim())
              : null;
            return query;
          },
          // A single-row read answers with the columns it asked for, as
          // PostgREST does, so a column the read leaves out is missing here too.
          async maybeSingle() {
            const { data, error } = await read(0, 0);
            const row = data?.[0] ?? null;
            if (error || !row || !selectedColumns) return { data: row, error };
            return {
              data: Object.fromEntries(selectedColumns.map((column) => [
                column,
                (row as Record<string, unknown>)[column] ?? null,
              ])),
              error: null,
            };
          },
          eq(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          neq(column: string, value: unknown) {
            notEqual[column] = value;
            return query;
          },
          in(column: string, values: unknown[]) {
            filters[column] = values;
            return query;
          },
          is(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          order(column: string, options: { ascending: boolean }) {
            sorts.push({ column: column as keyof PostRow, ascending: options.ascending });
            return query;
          },
          or(expression: string) {
            textFilter = expression === 'category.eq.text,post_format.eq.mixed';
            return query;
          },
          async range(start: number, end: number) {
            postsRangeReads.push({ start, end, filters: { ...filters }, notEqual: { ...notEqual } });
            return read(start, end);
          },
          then(
            resolve: (value: { data: PostRow[] | null; error: unknown }) => unknown,
            reject: (reason: unknown) => unknown,
          ) {
            return read(0, Number.MAX_SAFE_INTEGER).then(resolve, reject);
          },
        };

        return query;
      }

      if (table === 'profiles') {
        return {
          select() {
            return {
              async in(_column: string, values: unknown[]) {
                if (profilesGate) await profilesGate;
                return {
                  data: profilesState.filter((profile) => values.includes(profile.id)),
                  error: null,
                };
              },
            };
          },
        };
      }

      if (table === 'post_media') {
        // Its filters hold as Postgres's do: a list asks for a post's first rows, a project read by id for them all.
        let rows = [...postMediaState];
        const value = (row: PostMediaRow, column: string) => (row as Record<string, unknown>)[column] ?? null;
        const keep = (matches: (row: PostMediaRow) => boolean) => {
          rows = rows.filter(matches);
          return query;
        };
        const query = {
          select: () => query,
          in: (column: string, values: unknown[]) => keep((row) => values.includes(value(row, column))),
          eq: (column: string, wanted: unknown) => keep((row) => value(row, column) === wanted),
          lt: (column: string, limit: number) => keep((row) => Number(value(row, column)) < limit),
          not: (column: string) => keep((row) => value(row, column) !== null),
          order: async () => ({ data: rows.sort((left, right) => left.sort_order - right.sort_order), error: null }),
          then: <T>(resolve: (answer: { data: PostMediaRow[]; error: null }) => T) => Promise.resolve({ data: rows, error: null }).then(resolve),
        };

        return query;
      }

      if (table === 'generations') {
        const filters: Record<string, unknown> = {};
        const sorts: Array<{ column: keyof GenerationModelRow; ascending: boolean }> = [];
        // A read answers with the columns and JSON paths it asked for, as PostgREST
        // does, so a column the select leaves out is missing here too.
        let selected: string | null = null;

        const run = () => {
          const rows = [...generationModelsState]
            .filter((row) =>
              Object.entries(filters).every(([key, value]) => {
                const rowValue = (row as Record<string, unknown>)[key];
                return Array.isArray(value)
                  ? value.includes(rowValue)
                  : (rowValue ?? null) === value;
              })
            )
            .sort((left, right) => {
              for (const sort of sorts) {
                const comparison = compareValues(left[sort.column] as string | number | null | undefined, right[sort.column] as string | number | null | undefined);
                if (comparison !== 0) {
                  return sort.ascending ? comparison : -comparison;
                }
              }

              return 0;
            });

          const columns = selected;
          return {
            data: columns
              ? rows.map((row) => postgrestSelect(row as Record<string, unknown>, columns) as GenerationModelRow)
              : rows,
            error: null,
          };
        };

        const query = {
          select(columns?: string) {
            if (typeof columns === 'string') generationSelects.push(columns);
            selected = typeof columns === 'string' && columns.trim() !== '*' ? columns : null;
            return query;
          },
          in(column: string, values: unknown[]) {
            filters[column] = values;
            return query;
          },
          eq(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          is(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          order(column: string, options: { ascending: boolean }) {
            sorts.push({ column: column as keyof GenerationModelRow, ascending: options.ascending });
            return query;
          },
          async range(start: number, end: number) {
            const rows = run().data.slice(start, end + 1);
            return { data: rows, error: null };
          },
          async maybeSingle() {
            return { data: run().data[0] ?? null, error: null };
          },
          then(resolve: (value: { data: GenerationModelRow[]; error: null }) => void) {
            resolve(run());
          },
        };

        return query;
      }

      if (table === 'generation_input_media') {
        let generationIds: unknown[] = [];

        const query = {
          select() {
            return query;
          },
          in(column: string, values: unknown[]) {
            if (column === 'generation_id') {
              generationIds = values;
            }
            return query;
          },
          async order() {
            return {
              data: generationInputMediaState
                .filter((row) => generationIds.includes(row.generation_id))
                .sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0)),
              error: null,
            };
          },
        };

        return query;
      }

      if (table === 'post_resource_bundles' || table === 'marketplace_assets') {
        const read = { columns: '', postIds: [] as unknown[], filters: {} as Record<string, unknown> };
        if (table === 'post_resource_bundles') {
          bundleTableReads.push(read);
        }

        const query = {
          select(columns?: string) {
            read.columns = columns ?? '';
            return query;
          },
          in(column: string, values: unknown[]) {
            if (column === 'post_id') {
              read.postIds = values;
            }
            return query;
          },
          eq(column: string, value: unknown) {
            read.filters[column] = value;
            return query;
          },
          abortSignal() {
            return query;
          },
          then(resolve: (value: { data: unknown[]; error: null }) => void) {
            const rows = resourceBundlesState.filter(
              (row) => read.postIds.includes(row.post_id)
                && (!('status' in read.filters) || row.status === read.filters.status)
                && (!('allow_remix' in read.filters) || row.allow_remix === read.filters.allow_remix)
            );
            resolve({
              data: read.columns.includes('generation:generations') ? rows.map(creationInputSource) : rows,
              error: null,
            });
          },
        };

        return query;
      }

      if (table === 'post_saves') {
        let userId: unknown = null;
        let postIds: unknown[] = [];

        const query = {
          select() {
            return query;
          },
          eq(column: string, value: unknown) {
            if (column === 'user_id') {
              userId = value;
            }
            return query;
          },
          async in(column: string, values: unknown[]) {
            if (column === 'post_id') {
              postIds = values;
            }

            return {
              data: postSavesState.filter(
                (row) => row.user_id === userId && postIds.includes(row.post_id)
              ),
              error: null,
            };
          },
        };

        return query;
      }

      if (table === 'post_resource_bundle_purchases') {
        let buyerUserId: unknown = null;
        let bundleIds: unknown[] = [];

        const query = {
          select() {
            return query;
          },
          eq(column: string, value: unknown) {
            if (column === 'buyer_user_id') {
              buyerUserId = value;
            }
            return query;
          },
          async in(column: string, values: unknown[]) {
            if (column === 'bundle_id') {
              bundleIds = values;
              lastPurchaseBundleIds = values;
            }

            return {
              data: postResourceBundlePurchasesState.filter(
                (row) => row.buyer_user_id === buyerUserId && bundleIds.includes(row.bundle_id)
              ),
              error: null,
            };
          },
        };

        return query;
      }

      if (table === 'user_blocks') {
        const filters: Record<string, unknown> = {};
        const inFilters: Record<string, unknown[]> = {};
        const query = {
          select() {
            return query;
          },
          eq(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          in(column: string, values: unknown[]) {
            inFilters[column] = values;
            return query;
          },
          then(resolve: (value: { data: UserBlockRow[]; error: null }) => void) {
            resolve({
              data: userBlocksState.filter((row) => (
                Object.entries(filters).every(([column, value]) => row[column as keyof UserBlockRow] === value)
                && Object.entries(inFilters).every(([column, values]) => values.includes(row[column as keyof UserBlockRow]))
              )),
              error: null,
            });
          },
        };
        return query;
      }

      throw new Error(`Unexpected table access: ${table}`);
    },
  };
  return queryTimeline ? recordQueries(client, queryTimeline) : client;
}

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => createServiceClientMock(),
  resolveOwnedStoredMediaUrl: vi.fn(async (_client, outputUrl: string, ownerId: string) => (
    outputUrl.split('/')[1] === ownerId
      ? `https://proxy.example.com/${outputUrl}`
      : null
  )),
  resolveStoredMediaUrl: vi.fn(async (_client, outputUrl: string) => `https://proxy.example.com/${outputUrl}`),
}));

describe('showcase feed', () => {
  beforeEach(() => {
    vi.resetModules();
    profilesState = [
      {
        id: 'user-1',
        username: 'creator-name',
        display_name: 'Creator Name',
        avatar_url: 'https://example.com/avatar.jpg',
      },
    ];
    postsState = [
      {
        id: 'post-1',
        output_url: 'generated_images/user-1/example.jpg',
        showcase_asset_path: null,
        prompt: 'A creator style hero shot.',
        title: 'Hero Shot',
        body: '',
        category: 'image',
        post_format: 'media',
        save_count: 8,
        remix_count: 3,
        created_at: '2026-03-19T10:00:00.000Z',
        user_id: 'user-1',
        visibility: 'public',
        source_kind: 'magicbooklet',
        source_tool: null,
        generation_id: 'gen-1',
      },
    ];
    postMediaState = [];
    generationModelsState = [
      {
        id: 'gen-1',
        model: 'nano-banana-2',
      },
    ];
    generationInputMediaState = [];
    resourceBundlesState = [
      {
        id: 'asset-1',
        post_id: 'post-1',
        title: 'Hero workflow',
        access_mode: 'paid',
        price_usd_cents: 1900,
        preview_text: 'Unlock the exact prompt stack.',
        allow_remix: true,
        status: 'published',
      },
    ];
    postSavesState = [];
    postResourceBundlePurchasesState = [];
    userBlocksState = [];
    postsSchemaMissingState = false;
    lastPurchaseBundleIds = null;
    profilesGate = null;
    tableAccesses = [];
    rpcAccesses = [];
    generationSelects = [];
    nsfwRevealsState = [];
    bundleTableReads = [];
    topSalesRpcMissingState = false;
    postsRangeReads = [];
    rankedFeedState = null;
    queryTimeline = null;
    nextCacheState.invocations = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tags and versions both shared feed cache definitions', async () => {
    await import('@/lib/showcase-feed');
    const { SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG } = await import('@/lib/showcase-feed-cache');
    const { MARKETPLACE_RESOURCE_LIST_CACHE_TAG } = await import('@/lib/marketplace-resource-list-cache');

    expect(nextCacheState.definitions).toEqual(expect.arrayContaining([
      // A slot, not a shared page: one viewer's first page ranked ahead,
      // claimed once by its random token within two minutes. No feed tag: a
      // take-down in between is caught by the visibility stage the page goes
      // through again when it is served (`servePreparedSession`).
      {
        keyParts: ['showcase-feed-read-ahead-v1'],
        options: { revalidate: 120 },
      },
    ]));
    expect(nextCacheState.definitions.filter((definition) => (
      definition.keyParts[0] !== 'showcase-feed-read-ahead-v1'
    ))).toEqual([
      {
        // v4: the key gained a `tool` argument when F5b widened caching to
        // tool-filtered first pages. Bumping the version keeps entries written
        // under the old four-argument key from being read back against the new
        // five-argument one.
        keyParts: ['marketplace-resource-list-base-v5'],
        options: {
          revalidate: 60,
          // SHOWCASE_FEED_CACHE_TAG stays: the moderation take-down path
          // invalidates only the feed tag, so it is what keeps taken-down
          // content out of the marketplace listing.
          tags: [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, SHOWCASE_FEED_CACHE_TAG],
        },
      },
      {
        // Usage audit (2026-11-04): no sort lane decays with time and every
        // content change drops the tag, so the timer bounds only the counts.
        keyParts: ['showcase-feed-base-v3'],
        options: { revalidate: 1800, tags: [SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG] },
      },
      {
        // One turn of the identity-less ranking's ten-minute shared seed.
        keyParts: ['showcase-for-you-bootstrap-v3'],
        options: { revalidate: 600, tags: [SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG] },
      },
    ]);
  });

  it('includes creator usernames and asset summaries on feed items', async () => {
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe('post-1');
    expect(page.items[0].creator.username).toBe('creator-name');
    expect(page.items[0].creator.name).toBe('Creator Name');
    expect(page.items[0].sourceKind).toBe('magicbooklet');
    expect(page.items[0].generationId).toBe('gen-1');
    expect(page.items[0].mediaUrl).toBe('https://proxy.example.com/generated_images/user-1/example.jpg');
    expect(page.items[0].postFormat).toBe('media');
    expect(page.items[0].prompt).toBe('');
    expect(page.items[0].canRemix).toBe(false);
    expect(page.items[0].asset).toEqual({
      id: 'asset-1',
      postId: 'post-1',
      title: 'Hero workflow',
      accessMode: 'paid',
      priceUsdCents: 1900,
      priceQuote: {
        currency: 'USD',
        amountSubunits: 1900,
        formatted: '$19.00',
        note: null,
      },
      previewText: 'Unlock the exact prompt stack.',
      allowRemix: true,
      resourceKinds: ['remix'],
      itemCounts: {
        remix_access: 1,
      },
      lockedPreview: expect.objectContaining({
        resourceKinds: ['remix'],
        itemCounts: {
          remix_access: 1,
        },
        hasRemix: true,
        itemPreviews: [
          expect.objectContaining({
            type: 'remix_access',
            title: 'Remix access',
            remixUse: 'direct_remix',
          }),
        ],
      }),
    });
    expect(nextCacheState.invocations).toHaveLength(1);
  });

  it('removes generated setup copy accidentally stored on a paid public post', async () => {
    postsState[0] = {
      ...postsState[0],
      body: 'Saved generation setup\nModel: GPT Image 2\nInputs: 2 saved references',
      prompt: 'SECRET_LEGACY_POST_PROMPT',
    };

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].body).toBe('');
    expect(page.items[0].prompt).toBe('');
    expect(JSON.stringify(page)).not.toContain('SECRET_LEGACY_POST_PROMPT');
    expect(JSON.stringify(page)).not.toContain('Saved generation setup');
  });

  it('keeps the post owner id when a public creator profile is missing', async () => {
    profilesState = [];
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].creator.id).toBe('user-1');
  });

  it('bypasses the feed base cache when requested for personalized refreshes', async () => {
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
      viewerUserId: 'user-1',
      bypassCache: true,
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0].id).toBe('post-1');
    expect(nextCacheState.invocations).toHaveLength(0);
  });

  it('hydrates posts shared by ranked and recent fallback pools only once per personalized request', async () => {
    postsState = [
      createPostRow({ id: 'post-1', created_at: '2026-03-20T10:00:00.000Z' }),
      createPostRow({ id: 'post-2', created_at: '2026-03-19T10:00:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [];
    const personalization = await import('@/lib/showcase-feed-personalization');
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      const ranked = await options.hydratePostIds(['post-1', 'post-2']);
      const fallback = await options.fallbackItems(2);
      return {
        items: fallback.length > 0 ? fallback : ranked,
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: {
          hasMore: false,
          nextOffset: null,
          nextCursor: null,
          limit: 2,
          offset: 0,
        },
      };
    });
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'for-you',
      offset: 0,
      limit: 2,
      anonymousKeyHash: 'a'.repeat(64),
      bypassCache: true,
    });

    expect(page.items.map((item) => item.id)).toEqual(['post-1', 'post-2']);
    // Two feed reads plus one batched current NSFW-label projection.
    expect(tableAccesses.filter((table) => table === 'posts')).toHaveLength(3);
    expect(tableAccesses.filter((table) => table === 'profiles')).toHaveLength(1);
    expect(tableAccesses.filter((table) => table === 'post_media')).toHaveLength(1);
    expect(rpcAccesses.filter((name) => name === 'get_public_post_resource_bundle_summaries')).toHaveLength(1);
    expect(tableAccesses).not.toContain('post_resource_bundles');
    expect(tableAccesses.filter((table) => table === 'post_source_tools')).toHaveLength(1);
  });

  it('returns ordered media items while keeping the first item as the legacy cover', async () => {
    postMediaState = [
      {
        id: 'media-1',
        post_id: 'post-1',
        storage_path: 'posts/post-1/cover.png',
        external_url: null,
        media_kind: 'image',
        content_type: 'image/png',
        original_name: 'cover.png',
        width: 1080,
        height: 1350,
        duration_seconds: null,
        sort_order: 0,
      },
      {
        id: 'media-2',
        post_id: 'post-1',
        storage_path: 'posts/post-1/clip.mp4',
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'clip.mp4',
        width: 1080,
        height: 1920,
        duration_seconds: 8,
        sort_order: 1,
      },
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].mediaUrl).toBe('https://cdn.example.com/posts/post-1/cover.png');
    expect(page.items[0].mediaKind).toBe('image');
    expect(page.items[0].mediaItems).toEqual([
      expect.objectContaining({
        id: 'media-1',
        url: 'https://cdn.example.com/posts/post-1/cover.png',
        mediaKind: 'image',
        contentType: 'image/png',
        originalName: 'cover.png',
        sortOrder: 0,
      }),
      expect.objectContaining({
        id: 'media-2',
        url: 'https://cdn.example.com/posts/post-1/clip.mp4',
        mediaKind: 'video',
        contentType: 'video/mp4',
        originalName: 'clip.mp4',
        sortOrder: 1,
      }),
    ]);
  });

  it('uses generation preview urls for generation-backed legacy post media items', async () => {
    postsState = [
      createPostRow({
        id: 'generated-video-post',
        created_at: '2026-03-20T11:00:00.000Z',
        output_url: 'generated_videos/user-1/generated-video.mp4',
        category: 'video',
        generation_id: 'gen-video',
      }),
    ];
    postMediaState = [];
    generationModelsState = [{
      id: 'gen-video',
      model: 'kling-3.0-video',
      preview_url: 'generated_videos/user-1/generated-video.preview.webp',
      preview_width: 720,
      preview_height: 1280,
      category: 'video',
      user_id: 'user-1',
    }];
    resourceBundlesState = [];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].mediaItems?.[0]).toMatchObject({
      mediaKind: 'video',
      previewUrl: 'https://proxy.example.com/generated_videos/user-1/generated-video.preview.webp',
      previewStatus: 'ready',
      gridReady: true,
      // On the cover itself too: the web carousel reads only these, and the
      // app reads them before the descriptor's.
      width: 720,
      height: 1280,
      preview: {
        previewUrl: 'https://proxy.example.com/generated_videos/user-1/generated-video.preview.webp',
        status: 'ready',
        gridReady: true,
        // The shape travels with the URL. Without it the masonry grid lays this
        // card out at a guessed height and resizes it once the client has
        // measured the image — under the reader, which Collections forbids.
        width: 720,
        height: 1280,
      },
    });
  });

  it('sends no shape rather than a broken one when the generation has no recorded size', async () => {
    postsState = [
      createPostRow({
        id: 'unmeasured-post',
        created_at: '2026-03-20T11:00:00.000Z',
        output_url: 'generated_images/user-1/unmeasured.png',
        category: 'image',
        generation_id: 'gen-unmeasured',
      }),
    ];
    postMediaState = [];
    generationModelsState = [{
      id: 'gen-unmeasured',
      model: 'seedream-4',
      preview_url: 'generated_images/user-1/unmeasured.preview.webp',
      // A zero is not a flatter picture, it is a broken one, and dividing a
      // column width by it would produce an infinite card.
      preview_width: 0,
      preview_height: 512,
      category: 'image',
      user_id: 'user-1',
    }];
    resourceBundlesState = [];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].mediaItems?.[0]).toMatchObject({
      preview: {
        previewUrl: 'https://proxy.example.com/generated_images/user-1/unmeasured.preview.webp',
        width: null,
        height: null,
      },
    });
    expect(page.items[0].mediaItems?.[0]).toMatchObject({ width: null, height: null });
  });

  it('sizes a creation\'s cover row from its generation until the row has a poster of its own', async () => {
    const creationPost = (id: string, createdAt: string) => createPostRow({
      id,
      created_at: createdAt,
      output_url: `generated_videos/user-1/${id}.mp4`,
      showcase_asset_path: `showcase/gen-${id}/${id}.mp4`,
      category: 'video',
      generation_id: `gen-${id}`,
    });
    const coverRow = (id: string, overrides: Partial<PostMediaRow> = {}): PostMediaRow => ({
      id: `media-${id}`,
      post_id: id,
      storage_path: `showcase/gen-${id}/${id}.mp4`,
      external_url: null,
      media_kind: 'video',
      content_type: 'video/mp4',
      original_name: `${id}.mp4`,
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 0,
      ...overrides,
    });
    postsState = [
      creationPost('fresh', '2026-03-20T12:00:00.000Z'),
      creationPost('measured', '2026-03-20T11:00:00.000Z'),
      creationPost('postered', '2026-03-20T10:00:00.000Z'),
    ];
    postMediaState = [
      // Published moments ago: the sweeps have built neither its poster nor its size.
      coverRow('fresh'),
      // A size of the row's own always wins.
      coverRow('measured', { width: 1080, height: 1920 }),
      // Its own poster is built, so it no longer shows the generation's.
      coverRow('postered', { preview_storage_path: 'showcase/gen-postered/postered.preview.abc.webp' }),
    ];
    generationModelsState = ['fresh', 'measured', 'postered'].map((id) => ({
      id: `gen-${id}`,
      model: 'kling-3.0-video',
      preview_url: `generated_videos/user-1/${id}.preview.webp`,
      preview_width: 720,
      preview_height: 1280,
      category: 'video',
      user_id: 'user-1',
    }));
    resourceBundlesState = [];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });
    const covers = new Map(page.items.map((item) => [item.id, item.mediaItems?.[0]]));

    expect(covers.get('fresh')).toMatchObject({
      id: 'media-fresh',
      width: 720,
      height: 1280,
      preview: { width: 720, height: 1280 },
    });
    expect(covers.get('measured')).toMatchObject({ id: 'media-measured', width: 1080, height: 1920 });
    expect(covers.get('postered')).toMatchObject({ id: 'media-postered', width: null, height: null });
  });

  it('includes mixed image and video posts in any matching media filter', async () => {
    postsState = [
      createPostRow({
        id: 'mixed-post',
        created_at: '2026-03-20T10:00:00.000Z',
        showcase_asset_path: 'posts/mixed-post/cover.png',
        output_url: null,
        category: 'image',
      }),
    ];
    postMediaState = [
      {
        id: 'media-cover',
        post_id: 'mixed-post',
        storage_path: 'posts/mixed-post/cover.png',
        external_url: null,
        media_kind: 'image',
        content_type: 'image/png',
        original_name: 'cover.png',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      },
      {
        id: 'media-video',
        post_id: 'mixed-post',
        storage_path: 'posts/mixed-post/clip.mp4',
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'clip.mp4',
        width: null,
        height: null,
        duration_seconds: 6,
        sort_order: 1,
      },
    ];
    resourceBundlesState = [];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const imagePage = await getShowcaseFeedPage({
      category: 'image',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });
    const videoPage = await getShowcaseFeedPage({
      category: 'video',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(imagePage.items.map((item) => item.id)).toEqual(['mixed-post']);
    expect(videoPage.items.map((item) => item.id)).toEqual(['mixed-post']);
  });

  it('does not add a recipe summary for generated posts without a saved bundle', async () => {
    resourceBundlesState = [];
    generationModelsState = [{
      id: 'gen-1',
      model: 'nano-banana-2',
      category: 'image',
      prompt: 'SECRET_GENERATION_PROMPT',
      workflow_settings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
      },
    }];
    generationInputMediaState = [{
      id: 'input-1',
      generation_id: 'gen-1',
      user_id: 'user-1',
      media_type: 'image',
      role: 'reference_image',
      label: 'Image input',
      storage_path: 'generation_inputs/user-1/gen-1/00-reference-image.png',
      source_generation_id: null,
      sort_order: 0,
      metadata: {},
    }];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });
    const asset = page.items[0].asset;
    const serializedAsset = JSON.stringify(asset);

    expect(asset).toBeNull();
    expect(serializedAsset).not.toContain('SECRET_GENERATION_PROMPT');
    expect(serializedAsset).not.toContain('generation_inputs/user-1');
  });

  it('uses one bundle query while drafts suppress automatic recipe summaries', async () => {
    resourceBundlesState = [{
      id: 'draft-asset-1',
      post_id: 'post-1',
      title: 'Unpublished workflow',
      access_mode: 'paid',
      price_usd_cents: 1900,
      preview_text: 'This draft must stay private.',
      allow_remix: true,
      status: 'draft',
    }];
    generationModelsState = [{
      id: 'gen-1',
      model: 'nano-banana-2',
      category: 'image',
      prompt: 'A prompt that would otherwise produce a public recipe.',
      workflow_settings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
      },
    }];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].asset).toBeNull();
    expect(rpcAccesses.filter((name) => name === 'get_public_post_resource_bundle_summaries')).toHaveLength(1);
    // A page with no published recipe asks nothing about what an unlock adds
    // from a creation's inputs (B3).
    expect(tableAccesses).not.toContain('post_resource_bundles');
    expect(tableAccesses).not.toContain('generation_input_media');
  });

  it('keeps legacy workflow reference counts private without a saved recipe', async () => {
    resourceBundlesState = [];
    generationModelsState = [{
      id: 'gen-1',
      model: 'nano-banana-2',
      category: 'image',
      prompt: 'SECRET_LEGACY_PROMPT',
      workflow_settings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
        elements: [{
          id: 'element-1',
          displayName: 'Image input',
          handle: '@alisa',
          storagePath: 'generation_inputs/user-1/gen-1/legacy-reference.png',
        }],
      },
    }];
    generationInputMediaState = [];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });
    const asset = page.items[0].asset;
    const serializedAsset = JSON.stringify(asset);

    expect(asset).toBeNull();
    expect(serializedAsset).not.toContain('SECRET_LEGACY_PROMPT');
    expect(serializedAsset).not.toContain('generation_inputs/user-1');
  });

  it('does not expose raw paid unlock resources on public feed asset summaries', async () => {
    resourceBundlesState[0] = {
      ...resourceBundlesState[0],
      prompt_text: 'SECRET_FEED_PROMPT',
      notes_markdown: 'SECRET_FEED_NOTES',
      workflow_share_url: 'https://secret.example/workflow',
      workflow_snapshot: { nodes: [{ id: 'secret-node' }] },
      attachments: [
        {
          label: 'Secret source file',
          kind: 'file',
          storagePath: 'user-1/private/source.png',
          contentType: 'image/png',
          sizeBytes: 2048,
        },
      ],
      resource_sections: [
        {
          id: 'setup',
          title: 'Setup',
          kind: 'workflow_step',
          description: 'Safe section description.',
        },
      ],
      resource_items: [
        {
          type: 'prompt',
          title: 'Prompt',
          textContent: 'SECRET_TYPED_PROMPT',
          sectionId: 'setup',
        },
        {
          type: 'workflow',
          title: 'Workflow',
          externalUrl: 'https://secret.example/typed-workflow',
          workflowSnapshot: { nodes: [{ id: 'typed-secret-node' }] },
          remixUse: 'import_source',
        },
        {
          type: 'reference_image',
          title: 'Reference image',
          storagePath: 'user-1/private/reference.png',
          contentType: 'image/png',
          remixUse: 'reference_only',
        },
        {
          type: 'note',
          title: 'Notes',
          textContent: 'SECRET_TYPED_NOTES',
        },
      ],
      allow_remix: false,
    };

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });
    const asset = page.items[0].asset as unknown as Record<string, unknown>;
    const serializedAsset = JSON.stringify(asset);

    expect(asset).not.toHaveProperty('resourceItems');
    expect(asset).not.toHaveProperty('resourceSections');
    expect(asset.lockedPreview).toEqual(expect.objectContaining({
      hasPrompt: true,
      hasNotes: true,
      hasWorkflow: true,
      hasRemix: false,
      resourceKinds: ['prompt', 'workflow', 'files', 'notes'],
      itemCounts: {
        prompt: 1,
        workflow: 1,
        reference_image: 1,
        note: 1,
      },
    }));
    expect(serializedAsset).not.toContain('SECRET_FEED_PROMPT');
    expect(serializedAsset).not.toContain('SECRET_FEED_NOTES');
    expect(serializedAsset).not.toContain('SECRET_TYPED_PROMPT');
    expect(serializedAsset).not.toContain('SECRET_TYPED_NOTES');
    expect(serializedAsset).not.toContain('https://secret.example');
    expect(serializedAsset).not.toContain('user-1/private');
    expect(serializedAsset).not.toContain('secret-node');
    expect(serializedAsset).not.toContain('typed-secret-node');
  });

  it('normalizes legacy app-created source rows to magicbooklet', async () => {
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    for (const sourceKind of ['emptybooklet', 'ugc_copy'] as const) {
      postsState[0].source_kind = sourceKind;

      const page = await getShowcaseFeedPage({
        category: 'all',
        sort: 'recent',
        offset: 0,
        limit: 12,
      });

      expect(page.items[0].sourceKind).toBe('magicbooklet');
    }
  });

  it('restores remix access for the bundle owner in personalized feed results', async () => {
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
      viewerUserId: 'user-1',
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0].canRemix).toBe(true);
  });

  it('restores remix access for purchasers of remix-enabled bundles', async () => {
    postResourceBundlePurchasesState = [
      {
        bundle_id: 'asset-1',
        buyer_user_id: 'buyer-1',
      },
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
      viewerUserId: 'buyer-1',
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0].canRemix).toBe(true);
  });

  it('does not send recipe purchase lookups when a post has no saved recipe', async () => {
    resourceBundlesState = [];
    generationModelsState = [{
      id: 'gen-1',
      model: 'nano-banana-2',
      category: 'image',
      prompt: 'SECRET_LEGACY_PROMPT',
      workflow_settings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
        elements: [{
          id: 'element-1',
          displayName: 'Image input',
          handle: '@alisa',
          storagePath: 'generation_inputs/user-1/gen-1/legacy-reference.png',
        }],
      },
    }];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
      viewerUserId: 'viewer-1',
    });

    expect(page.items[0].asset).toBeNull();
    expect(lastPurchaseBundleIds ?? []).toEqual([]);
  });

  // A template's recipe and model are its author's: Studio shows the result's
  // model as `template-workflow`, and every feed card said the real one.
  it("names a template result's model as Studio does and offers no Remix, on every read of its post", async () => {
    resourceBundlesState = [];
    postsState = [
      createPostRow({
        id: 'post-template',
        created_at: '2026-03-20T10:00:00.000Z',
        generation_id: 'gen-template',
        source_kind: 'magicbooklet',
        source_tool: null,
        source_tool_slug: null,
      }),
      createPostRow({
        id: 'post-ordinary',
        created_at: '2026-03-19T10:00:00.000Z',
        generation_id: 'gen-ordinary',
        source_kind: 'magicbooklet',
        source_tool: null,
        source_tool_slug: null,
      }),
    ];
    // Both stored settings a line could be built from: only the template check keeps the template's out.
    generationModelsState = [
      {
        id: 'gen-template',
        model: 'nano-banana-pro',
        category: 'image',
        template_run_id: 'run-1',
        template_run_step_id: 'step-1',
        workflow_settings: { model: 'nano-banana-pro', aspectRatio: '9:16', resolution: '2K', outputFormat: 'png' },
      },
      {
        id: 'gen-ordinary',
        model: 'nano-banana-2',
        category: 'image',
        template_run_id: null,
        template_run_step_id: null,
        workflow_settings: { model: 'nano-banana-2', aspectRatio: '4:5', resolution: '1K', outputFormat: 'jpg' },
      },
    ];
    const templateResult = {
      model: 'template-workflow',
      canRemix: false,
      remixCapability: 'none',
      remixTarget: null,
      // Its settings are the template author's too: its card shows none.
      generationSetup: [],
    };
    const ordinary = {
      model: 'nano-banana-2',
      canRemix: true,
      remixCapability: 'public',
      remixTarget: 'image',
      generationSetup: [
        { label: 'Aspect ratio', value: '4:5' },
        { label: 'Resolution', value: '1K' },
        { label: 'Output format', value: 'JPG' },
      ],
    };

    const { getShowcaseFeedItemById, getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const query = { category: 'all', sort: 'recent', offset: 0, limit: 12 } as const;
    // Signed out, then signed in, which works Remix out again for the viewer.
    for (const viewerUserId of [null, 'viewer-1']) {
      const page = await getShowcaseFeedPage({ ...query, viewerUserId });
      expect(page.items.map((item) => item.id)).toEqual(['post-template', 'post-ordinary']);
      expect(page.items[0]).toMatchObject(templateResult);
      expect(page.items[1]).toMatchObject(ordinary);
      expect(JSON.stringify(page.items)).not.toContain('nano-banana-pro');
    }

    // The read the app's post page and reel make, which the shared contract pins.
    const item = await getShowcaseFeedItemById({ postId: 'post-template', viewerUserId: 'viewer-1' });
    expect(item).toMatchObject(templateResult);
    expect(JSON.stringify(item)).not.toContain('nano-banana-pro');
    const pinned = mobileApiContract.endpoints.getShowcasePost.responseVariants.templateResult.item;
    expect(templateResult).toEqual({
      model: pinned.model,
      canRemix: pinned.canRemix,
      remixCapability: pinned.remixCapability,
      remixTarget: pinned.remixTarget,
      generationSetup: pinned.generationSetup,
    });
    expect(JSON.stringify(item?.generationSetup)).not.toMatch(/9:16|2K|PNG/);
  });

  it('keeps remix access disabled for unrelated viewers of remix-enabled bundles', async () => {
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
      viewerUserId: 'viewer-2',
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0].canRemix).toBe(false);
  });

  it('filters creator posts when either side has blocked the other', async () => {
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    for (const block of [
      { blocker_user_id: 'viewer-1', blocked_user_id: 'user-1' },
      { blocker_user_id: 'user-1', blocked_user_id: 'viewer-1' },
    ]) {
      userBlocksState = [block];
      const page = await getShowcaseFeedPage({
        category: 'all',
        sort: 'recent',
        offset: 0,
        limit: 12,
        viewerUserId: 'viewer-1',
        bypassCache: true,
      });
      expect(page.items).toEqual([]);
    }
  });

  it('fills media-only pages before paginating, retaining mixed posts', async () => {
    const sort = 'recent';
    postsState = [
      ...Array.from({ length: 55 }, (_, index) => createPostRow({
        id: `note-${index}`, created_at: '2026-03-21T10:00:00.000Z',
        category: 'text', post_format: 'text', output_url: null,
      })),
      createPostRow({ id: 'mixed-video', created_at: '2026-03-20T10:00:00.000Z', category: 'video', post_format: 'mixed', output_url: 'generated_videos/user-1/example.mp4' }),
      createPostRow({ id: 'image', created_at: '2026-03-19T10:00:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [];
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const first = await getShowcaseFeedPage({ category: 'media', sort, offset: 0, limit: 1, bypassCache: true });
    expect(first.items.map((item) => item.id)).toEqual(['mixed-video']);
    expect(first.pageInfo.hasMore).toBe(true);
    const second = await getShowcaseFeedPage({ category: 'media', sort, offset: 1, limit: 1, bypassCache: true });
    expect(second.items.map((item) => item.id)).toEqual(['image']);
    expect(second.pageInfo.hasMore).toBe(false);
    const unfiltered = await getShowcaseFeedPage({ category: 'all', sort: 'recent', offset: 0, limit: 1, bypassCache: true });
    expect(unfiltered.items[0].postFormat).toBe('text');
  });

  it('reads a media sort lane page in one ranged query and answers with the page the scan built', async () => {
    // Newest first: every fifth post a note, plus a taken-down, a flagged and
    // an NSFW post, none of which a media lane shows. 29 posts are left.
    postsState = Array.from({ length: 40 }, (_, index) => {
      const id = `post-${String(index).padStart(2, '0')}`;
      const created_at = new Date(Date.UTC(2026, 2, 20, 10) - index * 60_000).toISOString();
      const counts = { save_count: index % 7, remix_count: index % 4 };
      if (index % 5 === 0) {
        return createPostRow({ id, created_at, ...counts, category: 'text', post_format: 'text', output_url: null, body: 'A note.' });
      }
      if (index === 7) return createPostRow({ id, created_at, ...counts, review_status: 'hidden' });
      if (index === 13) return createPostRow({ id, created_at, ...counts, review_status: 'flagged' });
      if (index === 21) return createPostRow({ id, created_at, ...counts, is_nsfw: true });
      return createPostRow({ id, created_at, ...counts });
    });
    generationModelsState = [];
    resourceBundlesState = [];
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const mediaRead = (offset: number) => ({
      start: offset,
      end: offset + 12,
      filters: { visibility: 'public', archived_at: null, review_status: 'visible', is_nsfw: false },
      notEqual: { post_format: 'text' },
    });

    // sort=recent&category=media&offset=12: one ranged read, no scan from the top.
    const second = await getShowcaseFeedPage({ category: 'media', sort: 'recent', offset: 12, limit: 12, bypassCache: true });
    expect(postsRangeReads).toEqual([mediaRead(12)]);
    expect(second.items.map((item) => item.id)).toEqual([
      'post-18', 'post-19', 'post-22', 'post-23', 'post-24', 'post-26',
      'post-27', 'post-28', 'post-29', 'post-31', 'post-32', 'post-33',
    ]);
    expect(second.pageInfo).toEqual({ hasMore: true, nextOffset: 24, limit: 12, offset: 12 });

    // Every post has the same tool, so the lane filtered by it holds the same
    // posts and is still served by the filtered scan: each sort lane's pages
    // must match it.
    for (const sort of ['recent', 'top-saves', 'top-remixes'] as const) {
      for (const offset of [0, 12, 24]) {
        postsRangeReads = [];
        const page = await getShowcaseFeedPage({ category: 'media', sort, offset, limit: 12, bypassCache: true });
        expect(postsRangeReads).toEqual([mediaRead(offset)]);

        postsRangeReads = [];
        const scanned = await getShowcaseFeedPage({ category: 'media', sort, offset, limit: 12, tool: 'runway', bypassCache: true });
        expect(postsRangeReads[0]).toMatchObject({ start: 0, end: 47, notEqual: {} });

        expect(page.items.map((item) => item.id)).toEqual(scanned.items.map((item) => item.id));
        expect(page.pageInfo).toEqual(scanned.pageInfo);
        expect(page.items).toHaveLength(offset === 24 ? 5 : 12);
      }
    }
  });

  // A pull to refresh came back with the same posts: the first page was served
  // from the session ranked moments before. `fresh` must reach the ranking.
  it.each([
    ['a For you first page', { offset: 0 }, true],
    ['a later page', { offset: 12 }, false],
    ['a cursor page', { offset: 0, cursor: 'eyJzIjoiYSIsInAiOjEyfQ' }, false],
  ])('hands a refresh on to the ranking only for %s', async (_case, page, expected) => {
    postsState = [];
    generationModelsState = [];
    resourceBundlesState = [];
    const asked: Array<boolean | undefined> = [];
    const personalization = await import('@/lib/showcase-feed-personalization');
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      asked.push(options.fresh);
      return {
        items: [],
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
      };
    });
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    await getShowcaseFeedPage({
      category: 'all',
      sort: 'for-you',
      limit: 12,
      viewerUserId: 'viewer-1',
      bypassCache: true,
      fresh: true,
      ...page,
    });

    expect(asked).toHaveLength(1);
    expect(Boolean(asked[0])).toBe(expected);
  });

  it.each([
    ['all', {}, true],
    ['text', {}, true],
    ['all with a tool', { tool: 'Some Tool' }, true],
    ['media', {}, false],
    ['image', {}, false],
    ['video', {}, false],
    ['all with an unlock filter', { unlock: 'with-unlock' }, false],
    ['all with a resource filter', { resource: 'prompt' }, false],
  ] as const)('lets the ranking start the top-up early only where it is one read: %s', async (lane, extra, expected) => {
    postsState = [];
    generationModelsState = [];
    resourceBundlesState = [];
    const asked: Array<boolean | undefined> = [];
    const personalization = await import('@/lib/showcase-feed-personalization');
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      asked.push(options.fallbackIsOneRead);
      return {
        items: [],
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
      };
    });
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    await getShowcaseFeedPage({
      category: lane.split(' ')[0] as 'all' | 'text' | 'media' | 'image' | 'video',
      sort: 'for-you',
      offset: 0,
      limit: 12,
      viewerUserId: 'viewer-1',
      bypassCache: true,
      ...extra,
    });

    expect(asked).toEqual([expected]);
  });

  // Home's Notes chip waited 1.9-3.4 s for an empty page (device sweep,
  // 2026-11-03): the ranked pool is retrieved for every category, and each
  // batch of media posts was hydrated in full before the text filter dropped it.
  it('hydrates none of the ranked candidates a text or tool lane would drop by their post row', async () => {
    postsState = [
      createPostRow({ id: 'image-1', created_at: '2026-03-21T10:00:00.000Z' }),
      createPostRow({ id: 'image-2', created_at: '2026-03-20T10:00:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [];
    let hydrated: string[] | null = null;
    const personalization = await import('@/lib/showcase-feed-personalization');
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      hydrated = (await options.hydratePostIds(['image-1', 'image-2'])).map((item) => item.id);
      return {
        items: [],
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
      };
    });
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    await getShowcaseFeedPage({
      category: 'text',
      sort: 'for-you',
      offset: 0,
      limit: 12,
      viewerUserId: 'viewer-1',
      bypassCache: true,
    });

    expect(hydrated).toEqual([]);
    expect(tableAccesses).not.toContain('profiles');
    expect(tableAccesses).not.toContain('post_media');
    expect(tableAccesses).not.toContain('post_source_tools');
  });

  it('still hydrates and keeps, in ranked order, the candidates a text or tool lane matches', async () => {
    postsState = [
      createPostRow({ id: 'note', created_at: '2026-03-22T10:00:00.000Z', category: 'text', post_format: 'text', output_url: null, body: 'A note.' }),
      createPostRow({ id: 'mixed', created_at: '2026-03-21T10:00:00.000Z', post_format: 'mixed', body: 'A caption.' }),
      createPostRow({ id: 'image', created_at: '2026-03-20T10:00:00.000Z' }),
      createPostRow({ id: 'kling-image', created_at: '2026-03-19T10:00:00.000Z', source_tool: 'Kling', source_tool_slug: 'kling' }),
      createPostRow({ id: 'kling-legacy', created_at: '2026-03-18T10:00:00.000Z', source_tool: 'Kling', source_tool_slug: null }),
    ];
    generationModelsState = [];
    resourceBundlesState = [];
    const hydratedByLane: Record<string, string[]> = {};
    const personalization = await import('@/lib/showcase-feed-personalization');
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      const lane = `${options.filters.category}:${options.filters.toolSlug ?? 'all'}`;
      hydratedByLane[lane] = (await options.hydratePostIds(['image', 'mixed', 'kling-legacy', 'note', 'kling-image']))
        .map((item) => item.id);
      return {
        items: [],
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
      };
    });
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    await getShowcaseFeedPage({ category: 'text', sort: 'for-you', offset: 0, limit: 12, viewerUserId: 'viewer-1', bypassCache: true });
    await getShowcaseFeedPage({ category: 'all', sort: 'for-you', offset: 0, limit: 12, viewerUserId: 'viewer-1', tool: 'kling', bypassCache: true });

    expect(hydratedByLane['text:all']).toEqual(['mixed', 'note']);
    // A post stored before its tool had a slug matches by its tool's name, as its card does.
    expect(hydratedByLane['all:kling']).toEqual(['kling-legacy', 'kling-image']);
  });

  it("hands Explore's read-ahead ranking to the read that shows it, once, and to no later page", async () => {
    const personalization = await import('@/lib/showcase-feed-personalization');
    const ranking = {
      format: 1 as const,
      preparedAt: Date.now(),
      viewerUserId: 'viewer-1',
      anonymousKeyHash: null,
      filters: { category: 'media' as const, toolSlug: null, unlockFilter: 'all' as const, resourceFilter: 'all' as const },
      algorithmId: 'algorithm-v4',
      algorithmVersion: 'for-you-rules-v4',
      candidateRpc: 'v4' as const,
      visibilityThresholds: { recommendationMaxPostNegativeRisk: 1, recommendationMaxCreatorNegativeRate: 1 },
      experimentAssignmentId: null,
      experimentId: null,
      experimentVariantId: null,
      randomSeed: 7,
      ranked: [],
    };
    const prepareSpy = vi.spyOn(personalization, 'prepareRankedShowcaseFeedSession').mockResolvedValue(ranking);
    const handed: unknown[] = [];
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      handed.push(options.prepared ?? null);
      // Served from the held ranking, as the personalized page does.
      if (options.prepared) options.onPreparedServed?.();
      return {
        items: [],
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 12, offset: 0 },
      };
    });
    const { getShowcaseFeedPage, prepareShowcaseFeedReadAhead } = await import('@/lib/showcase-feed');

    const readAhead = await prepareShowcaseFeedReadAhead({ category: 'media', viewerUserId: 'viewer-1' });
    expect(prepareSpy).toHaveBeenCalledWith(expect.objectContaining({
      filters: ranking.filters,
      viewerUserId: 'viewer-1',
    }));
    const claims: boolean[] = [];
    const read = (offset: number) => getShowcaseFeedPage({
      category: 'media',
      sort: 'for-you',
      offset,
      limit: 12,
      viewerUserId: 'viewer-1',
      bypassCache: true,
      readAheadToken: readAhead?.token,
      onReadAheadClaim: (claimed) => claims.push(claimed),
    });
    await read(12);
    await read(0);
    await read(0);

    expect(handed).toEqual([null, ranking, null]);
    // The later page never looks its token up; the second first page finds it spent.
    expect(claims).toEqual([true, false]);
  });

  it('keeps filling For you\'s recent pool by the scan', async () => {
    // The ranked lane is not a sort lane: its pool reads what it always read.
    postsState = [
      createPostRow({ id: 'note', created_at: '2026-03-21T10:00:00.000Z', category: 'text', post_format: 'text', output_url: null }),
      createPostRow({ id: 'image', created_at: '2026-03-20T10:00:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [];
    let pool: string[] = [];
    const personalization = await import('@/lib/showcase-feed-personalization');
    vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
      pool = (await options.fallbackItems(2)).map((item) => item.id);
      return {
        items: [],
        feedSessionId: null,
        algorithmVersion: 'test-v1',
        pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 2, offset: 0 },
      };
    });
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

    await getShowcaseFeedPage({
      category: 'media',
      sort: 'for-you',
      offset: 0,
      limit: 2,
      anonymousKeyHash: 'a'.repeat(64),
      bypassCache: true,
    });

    expect(pool).toEqual(['image']);
    expect(postsRangeReads).toEqual([{
      start: 0,
      end: 47,
      filters: { visibility: 'public', archived_at: null },
      notEqual: {},
    }]);
  });

  it('returns mixed posts when filtering by text', async () => {
    postsState = [
      {
        id: 'post-text',
        output_url: null,
        showcase_asset_path: null,
        prompt: null,
        title: 'Three hooks that keep working',
        body: 'Open with tension.\nKeep the first line short.',
        category: 'text',
        post_format: 'text',
        save_count: 5,
        remix_count: 0,
        created_at: '2026-03-20T10:00:00.000Z',
        user_id: 'user-1',
        visibility: 'public',
        source_kind: 'manual',
        source_tool: null,
        generation_id: null,
      },
      {
        id: 'post-mixed',
        output_url: 'generated_videos/user-1/example.mp4',
        showcase_asset_path: null,
        prompt: 'Keep cuts fast.',
        title: 'Winning cutdown',
        body: 'This structure pulled watch time up.',
        category: 'video',
        post_format: 'mixed',
        save_count: 4,
        remix_count: 1,
        created_at: '2026-03-19T10:00:00.000Z',
        user_id: 'user-1',
        visibility: 'public',
        source_kind: 'external',
        source_tool: 'Runway',
        generation_id: null,
      },
    ];
    generationModelsState = [];
    resourceBundlesState = [];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'text',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items.map((item) => item.id)).toEqual(['post-text', 'post-mixed']);
    expect(page.items[0].postFormat).toBe('text');
    expect(page.items[0].mediaUrl).toBeNull();
    expect(page.items[0].canRemix).toBe(false);
    expect(page.items[1].postFormat).toBe('mixed');
    expect(page.items[1].mediaKind).toBe('video');
  });

  it('continues scanning until unlock filters find matching posts', async () => {
    postsState = [
      ...Array.from({ length: 55 }, (_, index) => createPostRow({
        id: `plain-${index}`,
        created_at: `2026-03-20T10:${String(55 - index).padStart(2, '0')}:00.000Z`,
      })),
      createPostRow({
        id: 'older-paid',
        created_at: '2026-03-19T10:00:00.000Z',
      }),
    ];
    generationModelsState = [];
    resourceBundlesState = [
      {
        id: 'bundle-paid',
        post_id: 'older-paid',
        title: 'Older paid workflow',
        access_mode: 'paid',
        price_usd_cents: 900,
        preview_text: 'The full process.',
        allow_remix: false,
        sales_count: 4,
        status: 'published',
      },
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 1,
      unlock: 'paid',
    });

    expect(page.items.map((item) => item.id)).toEqual(['older-paid']);
    expect(page.pageInfo.hasMore).toBe(false);
  });

  it('answers the remix filter with what you can remix: an open remix, or a recipe that sells one', async () => {
    postsState = [
      // A creation with no recipe and its remix open: the app badges it "Remixable".
      createPostRow({ id: 'open-remix', created_at: '2026-03-20T10:04:00.000Z', generation_id: 'gen-open', source_kind: 'magicbooklet' }),
      // A recipe that keeps remix behind its unlock: found through its kinds, as before.
      createPostRow({ id: 'locked-remix', created_at: '2026-03-20T10:03:00.000Z', generation_id: 'gen-locked', source_kind: 'magicbooklet' }),
      // Nothing to remix: a recipe of a prompt alone, and an imported post.
      createPostRow({ id: 'prompt-recipe', created_at: '2026-03-20T10:02:00.000Z' }),
      createPostRow({ id: 'imported', created_at: '2026-03-20T10:01:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [
      {
        id: 'bundle-locked-remix',
        post_id: 'locked-remix',
        title: 'Remix kit',
        access_mode: 'paid',
        price_usd_cents: 900,
        preview_text: 'Start from this creation.',
        allow_remix: true,
        status: 'published',
      },
      {
        id: 'bundle-prompt',
        post_id: 'prompt-recipe',
        title: 'The prompt',
        access_mode: 'paid',
        price_usd_cents: 900,
        preview_text: 'The exact prompt.',
        prompt_text: 'The exact prompt.',
        allow_remix: false,
        status: 'published',
      },
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'media',
      sort: 'recent',
      offset: 0,
      limit: 12,
      resource: 'remix',
      bypassCache: true,
    });

    expect(page.items.map((item) => [item.id, item.canRemix, Boolean(item.asset)])).toEqual([
      ['open-remix', true, false],
      ['locked-remix', false, true],
    ]);
  });

  // The review of phase 2, finding 3: a post whose creator turned "Allow remixes" off still sold Remix
  // on its card (the chips, the reel's line), and the Remix filter listed it, while the remix was
  // refused. Its recipe still sells, with no Remix in it, whatever a Remix link among its items says.
  it('sells no Remix with the recipe of a post whose creator turned remixes off, and leaves it out of the Remix filter', async () => {
    const promptItem = { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'The exact prompt.' };
    postsState = [
      createPostRow({ id: 'closed-creation', created_at: '2026-03-20T10:04:00.000Z', generation_id: 'gen-closed', source_kind: 'magicbooklet', remixes_allowed: false }),
      createPostRow({ id: 'closed-link', created_at: '2026-03-20T10:03:00.000Z', remixes_allowed: false }),
      createPostRow({ id: 'open-creation', created_at: '2026-03-20T10:02:00.000Z', generation_id: 'gen-open', source_kind: 'magicbooklet' }),
    ];
    generationModelsState = [];
    const recipe = (postId: string, overrides: Partial<ResourceBundleRow>): ResourceBundleRow => ({
      id: `bundle-${postId}`,
      post_id: postId,
      title: 'Remix kit',
      access_mode: 'paid',
      price_usd_cents: 900,
      preview_text: 'Start from this creation.',
      resource_items: [promptItem],
      // As the summaries report a published creation recipe: its Remix comes with it.
      allow_remix: true,
      status: 'published',
      ...overrides,
    });
    resourceBundlesState = [
      recipe('closed-creation', {}),
      // Remix from a Remix link among its items, not from a creation.
      recipe('closed-link', {
        allow_remix: false,
        resource_items: [promptItem, { id: 'link-1', type: 'remix_link', title: 'Remix link', externalUrl: 'https://example.com/remix' }],
      }),
      recipe('open-creation', {}),
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({ category: 'media', sort: 'recent', offset: 0, limit: 12, bypassCache: true });
    const items = new Map(page.items.map((item) => [item.id, item]));

    for (const id of ['closed-creation', 'closed-link']) {
      const item = items.get(id);
      expect(item?.asset, id).toMatchObject({ allowRemix: false, resourceKinds: ['prompt'] });
      expect(item?.asset?.lockedPreview, id).toMatchObject({ resourceKinds: ['prompt'], hasRemix: false });
      expect(item, id).toMatchObject({ canRemix: false, remixCapability: 'none' });
    }
    // The link is still in the recipe; its Remix is not.
    expect(items.get('closed-link')?.asset?.itemCounts).toEqual({ prompt: 1, remix_link: 1 });
    expect(items.get('open-creation')?.asset).toMatchObject({ allowRemix: true, resourceKinds: ['prompt', 'remix'] });

    const remixable = await getShowcaseFeedPage({
      category: 'media',
      sort: 'recent',
      offset: 0,
      limit: 12,
      resource: 'remix',
      bypassCache: true,
    });
    expect(remixable.items.map((item) => item.id)).toEqual(['open-creation']);
  });

  // Owner, 2026-11-17 ("Yes, hide it"): a post with no creation (a picture made elsewhere) sold a
  // Remix with its recipe wherever its stored switch was on or a Remix access item was among its
  // items, its reference picture locked a Remix behind the recipe, and the Remix filter listed it;
  // the remix route refuses every such post. Its recipe still sells, with no Remix in it.
  it('sells no Remix with the recipe of a post with no creation, offers none, and leaves it out of the Remix filter', async () => {
    const promptItem = { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'The exact prompt.' };
    const referenceItem = {
      id: 'reference-1',
      type: 'reference_image',
      title: 'Reference picture',
      storagePath: 'user-1/reference.png',
      contentType: 'image/png',
    };
    postsState = [
      createPostRow({ id: 'upload-switch-on', created_at: '2026-03-20T10:04:00.000Z' }),
      createPostRow({ id: 'upload-access', created_at: '2026-03-20T10:03:00.000Z' }),
      createPostRow({ id: 'upload-reference', created_at: '2026-03-20T10:02:00.000Z' }),
      createPostRow({ id: 'open-creation', created_at: '2026-03-20T10:01:00.000Z', generation_id: 'gen-open', source_kind: 'magicbooklet' }),
    ];
    generationModelsState = [];
    const recipe = (postId: string, overrides: Partial<ResourceBundleRow>): ResourceBundleRow => ({
      id: `bundle-${postId}`,
      post_id: postId,
      title: 'Reference kit',
      access_mode: 'free',
      price_usd_cents: 0,
      preview_text: 'The prompt and the reference behind it.',
      resource_items: [promptItem],
      allow_remix: false,
      status: 'published',
      ...overrides,
    });
    resourceBundlesState = [
      recipe('upload-switch-on', { allow_remix: true }),
      recipe('upload-access', { resource_items: [promptItem, { id: 'access-1', type: 'remix_access', title: 'Remix access' }] }),
      recipe('upload-reference', { resource_items: [promptItem, referenceItem] }),
      recipe('open-creation', { allow_remix: true }),
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({ category: 'media', sort: 'recent', offset: 0, limit: 12, bypassCache: true });
    const items = new Map(page.items.map((item) => [item.id, item]));

    for (const id of ['upload-switch-on', 'upload-access', 'upload-reference']) {
      const item = items.get(id);
      expect(item?.asset, id).toMatchObject({ allowRemix: false });
      expect(item?.asset?.resourceKinds, id).not.toContain('remix');
      expect(item?.asset?.lockedPreview, id).toMatchObject({ hasRemix: false });
      expect(item?.asset?.itemCounts, id).not.toHaveProperty('remix_access');
      expect(item, id).toMatchObject({ canRemix: false, remixCapability: 'unsupported', remixTarget: null });
    }
    expect(items.get('open-creation')?.asset).toMatchObject({ allowRemix: true, resourceKinds: ['prompt', 'remix'] });

    const remixable = await getShowcaseFeedPage({
      category: 'media',
      sort: 'recent',
      offset: 0,
      limit: 12,
      resource: 'remix',
      bypassCache: true,
    });
    expect(remixable.items.map((item) => item.id)).toEqual(['open-creation']);
  });

  it('sorts top sales across all candidate posts before slicing', async () => {
    postsState = [
      ...Array.from({ length: 55 }, (_, index) => createPostRow({
        id: `low-sale-${index}`,
        created_at: `2026-03-20T10:${String(55 - index).padStart(2, '0')}:00.000Z`,
      })),
      createPostRow({
        id: 'older-best-seller',
        created_at: '2026-03-19T10:00:00.000Z',
      }),
    ];
    generationModelsState = [];
    resourceBundlesState = [
      ...postsState
        .filter((post) => post.id.startsWith('low-sale-'))
        .map((post) => ({
          id: `bundle-${post.id}`,
          post_id: post.id,
          title: `Bundle ${post.id}`,
          access_mode: 'paid' as const,
          price_usd_cents: 900,
          preview_text: 'A smaller seller.',
          allow_remix: false,
          sales_count: 1,
          status: 'published' as const,
        })),
      {
        id: 'bundle-best',
        post_id: 'older-best-seller',
        title: 'Best seller',
        access_mode: 'paid',
        price_usd_cents: 1900,
        preview_text: 'The winning workflow.',
        allow_remix: false,
        sales_count: 42,
        status: 'published',
      },
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'top-sales',
      offset: 0,
      limit: 1,
    });

    expect(page.items.map((item) => item.id)).toEqual(['older-best-seller']);
    expect(page.items[0].asset?.salesCount).toBe(42);
  });

  // Decision 6 (2026-10-17): best selling stays on paid sales, and a free
  // recipe's opens reach the card as freeUnlockCount without lifting it.
  it('orders top sales by paid sales and carries free unlocks to the card apart', async () => {
    postsState = [
      createPostRow({ id: 'free-favourite', created_at: '2026-03-20T10:00:00.000Z' }),
      createPostRow({ id: 'paid-seller', created_at: '2026-03-19T10:00:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [
      {
        id: 'bundle-free-favourite',
        post_id: 'free-favourite',
        title: 'Free favourite',
        access_mode: 'free',
        price_usd_cents: 0,
        preview_text: 'Opened often.',
        allow_remix: false,
        sales_count: 0,
        free_unlock_count: 99,
        status: 'published',
      },
      {
        id: 'bundle-paid-seller',
        post_id: 'paid-seller',
        title: 'Paid seller',
        access_mode: 'paid',
        price_usd_cents: 900,
        preview_text: 'Sold a few.',
        allow_remix: false,
        sales_count: 3,
        free_unlock_count: 0,
        status: 'published',
      },
    ];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({ category: 'all', sort: 'top-sales', offset: 0, limit: 2 });

    expect(page.items.map((item) => [item.id, item.asset?.salesCount, item.asset?.freeUnlockCount])).toEqual([
      ['paid-seller', 3, undefined],
      ['free-favourite', undefined, 99],
    ]);
  });

  function seedTopSalesResourceFixture() {
    postsState = [
      ...Array.from({ length: 3 }, (_, index) => createPostRow({
        id: `low-sale-${index}`,
        created_at: `2026-03-20T10:${String(55 - index).padStart(2, '0')}:00.000Z`,
      })),
      createPostRow({ id: 'older-best-seller', created_at: '2026-03-19T10:00:00.000Z' }),
    ];
    generationModelsState = [];
    resourceBundlesState = [
      ...postsState
        .filter((post) => post.id.startsWith('low-sale-'))
        .map((post) => ({
          id: `bundle-${post.id}`,
          post_id: post.id,
          title: `Bundle ${post.id}`,
          access_mode: 'paid' as const,
          price_usd_cents: 900,
          preview_text: 'A smaller seller.',
          notes_markdown: 'Setup notes for the shot.',
          allow_remix: false,
          sales_count: 1,
          status: 'published' as const,
        })),
      {
        id: 'bundle-best',
        post_id: 'older-best-seller',
        title: 'Best seller',
        access_mode: 'paid' as const,
        price_usd_cents: 1900,
        preview_text: 'The winning workflow.',
        prompt_text: 'The winning prompt.',
        allow_remix: false,
        sales_count: 42,
        status: 'published' as const,
      },
    ];
  }

  it('excludes text-only top sellers before taking a media page', async () => {
    seedTopSalesResourceFixture();
    postsState = postsState.map((post) => post.id === 'older-best-seller'
      ? { ...post, category: 'text', post_format: 'text', output_url: null }
      : post);
    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({ category: 'media', sort: 'top-sales', offset: 0, limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.items.every((item) => item.id.startsWith('low-sale-'))).toBe(true);
    expect(page.pageInfo.hasMore).toBe(true);
  });

  it('filters top-sales by resource kind on top of the RPC order, not via the catalog scan', async () => {
    // Resource kinds are derived in JS, so this half of the filter cannot ride
    // the RPC — but the RPC's global sales order means filtering preserves
    // order and stops at a page, instead of fetching and sorting everything.
    seedTopSalesResourceFixture();

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'top-sales',
      offset: 0,
      limit: 2,
      resource: 'notes',
    });

    // The rank-1 best seller only has a prompt, so it must drop out while the
    // order of the remaining sellers is preserved.
    expect(page.items.map((item) => item.id)).toEqual(['low-sale-0', 'low-sale-1']);
    expect(page.pageInfo.hasMore).toBe(true);
    expect(rpcAccesses.filter((name) => name === 'list_showcase_top_sales_post_ids').length)
      .toBeGreaterThan(0);
  });

  it('pushes the unlock filter into the top-sales RPC', async () => {
    seedTopSalesResourceFixture();
    resourceBundlesState = resourceBundlesState.map((bundle) => (
      bundle.post_id === 'low-sale-1'
        ? { ...bundle, access_mode: 'free' as const, price_usd_cents: 0 }
        : bundle
    ));

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'top-sales',
      offset: 0,
      limit: 2,
      unlock: 'free',
    });

    // Only the free bundle survives, despite two higher-or-equal sellers.
    expect(page.items.map((item) => item.id)).toEqual(['low-sale-1']);
    expect(page.pageInfo.hasMore).toBe(false);
  });

  it('still serves filtered top-sales through the legacy scan when the RPC is missing', async () => {
    // Databases that have not applied the migration keep working; only the
    // cost profile differs.
    topSalesRpcMissingState = true;
    seedTopSalesResourceFixture();

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'top-sales',
      offset: 0,
      limit: 2,
      resource: 'notes',
    });

    expect(page.items.map((item) => item.id)).toEqual(['low-sale-0', 'low-sale-1']);
    expect(page.pageInfo.hasMore).toBe(true);
  });

  it('returns legacy generation video preview urls in fallback feed items', async () => {
    postsSchemaMissingState = true;
    resourceBundlesState = [];
    generationModelsState = [{
      id: 'legacy-video',
      model: 'kling-3.0-video',
      output_url: 'generated_videos/user-1/legacy-video.mp4',
      showcase_asset_path: null,
      preview_url: 'generated_videos/user-1/legacy-video.preview.webp',
      category: 'video',
      prompt: 'A public video generation.',
      title: 'Legacy Video',
      save_count: 2,
      remix_count: 1,
      created_at: '2026-03-18T10:00:00.000Z',
      user_id: 'user-1',
      is_public: true,
      status: 'succeeded',
    }];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items).toHaveLength(1);
    expect(page.items[0].mediaUrl).toBe('https://proxy.example.com/generated_videos/user-1/legacy-video.mp4');
    expect(page.items[0].mediaItems?.[0]).toMatchObject({
      mediaKind: 'video',
      previewUrl: 'https://proxy.example.com/generated_videos/user-1/legacy-video.preview.webp',
    });
  });

  it('keeps the generation owner id in legacy fallback rows without a profile', async () => {
    postsSchemaMissingState = true;
    profilesState = [];
    resourceBundlesState = [];
    generationModelsState = [{
      id: 'legacy-image',
      model: 'nano-banana-2',
      output_url: 'generated_images/user-2/legacy-image.jpg',
      category: 'image',
      prompt: 'A public image generation.',
      title: 'Legacy Image',
      created_at: '2026-03-18T10:00:00.000Z',
      user_id: 'user-2',
      is_public: true,
      status: 'succeeded',
    }];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    expect(page.items[0].creator.id).toBe('user-2');
  });

  it('sizes a legacy fallback cover from the generation\'s recorded preview', async () => {
    postsSchemaMissingState = true;
    resourceBundlesState = [];
    generationModelsState = [{
      id: 'legacy-portrait',
      model: 'kling-3.0-video',
      output_url: 'generated_videos/user-1/legacy-portrait.mp4',
      showcase_asset_path: null,
      preview_url: 'generated_videos/user-1/legacy-portrait.preview.webp',
      preview_width: 720,
      preview_height: 1280,
      category: 'video',
      prompt: 'A public video generation.',
      title: 'Legacy Portrait',
      save_count: 0,
      remix_count: 0,
      created_at: '2026-03-18T10:00:00.000Z',
      user_id: 'user-1',
      is_public: true,
      status: 'succeeded',
    }];

    const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');
    const page = await getShowcaseFeedPage({
      category: 'all',
      sort: 'recent',
      offset: 0,
      limit: 12,
    });

    // The fake answers only the selected columns, so this pins the select too.
    expect(page.items[0].mediaItems?.[0]).toMatchObject({ width: 720, height: 1280 });
  });

  describe('the post read by id', () => {
    /**
     * A post shared by link ("Anyone with the link", owner 2026-12-02) offers the app its
     * Remix as a public one does, except where the gate would refuse whoever pressed it.
     */
    describe('of a post shared by link', () => {
      const linkOnlyPost = () => createPostRow({
        id: 'post-link',
        created_at: '2026-03-20T10:00:00.000Z',
        visibility: 'unlisted',
        source_kind: 'magicbooklet',
        source_tool: null,
        source_tool_slug: null,
        generation_id: 'gen-1',
      });

      beforeEach(() => {
        postsState = [linkOnlyPost()];
        resourceBundlesState = [];
        generationModelsState = [{ id: 'gen-1', model: 'nano-banana-2', category: 'image', workflow_settings: {} }];
        remixAccessMocks.isLinkOnlyPostRemixClosed.mockReset().mockResolvedValue(false);
      });

      it('offers its Remix to whoever holds the link', async () => {
        const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
        const item = await getShowcaseFeedItemById({ postId: 'post-link', viewerUserId: 'viewer-1' });
        expect(item).toMatchObject({ visibility: 'unlisted', canRemix: true, remixCapability: 'public', remixTarget: 'image' });
        // As the contract pins it for the app (review finding 15).
        const { visibility, canRemix, remixCapability, remixTarget } = mobileApiContract.endpoints.getShowcasePost.responseVariants.sharedByLink.item;
        expect(item).toMatchObject({ visibility, canRemix, remixCapability, remixTarget });
        expect(remixAccessMocks.isLinkOnlyPostRemixClosed).toHaveBeenCalledWith(expect.anything(), {
          postId: 'post-link',
          generationId: 'gen-1',
          isNsfw: false,
        });
      });

      it('offers none where paid terms close it, as the gate would answer', async () => {
        remixAccessMocks.isLinkOnlyPostRemixClosed.mockResolvedValue(true);
        const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
        for (const viewerUserId of ['viewer-1', null]) {
          const item = await getShowcaseFeedItemById({ postId: 'post-link', viewerUserId });
          expect(item).toMatchObject({ canRemix: false, remixCapability: 'none', remixTarget: null });
        }
      });

      it('keeps its creator’s own Remix, and asks nothing for them', async () => {
        remixAccessMocks.isLinkOnlyPostRemixClosed.mockResolvedValue(true);
        const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
        const item = await getShowcaseFeedItemById({ postId: 'post-link', viewerUserId: 'user-1' });
        expect(item).toMatchObject({ canRemix: true, remixCapability: 'public' });
        expect(remixAccessMocks.isLinkOnlyPostRemixClosed).not.toHaveBeenCalled();
      });

      it('asks nothing of a public post', async () => {
        postsState = [{ ...linkOnlyPost(), visibility: 'public' }];
        const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
        await getShowcaseFeedItemById({ postId: 'post-link', viewerUserId: 'viewer-1' });
        expect(remixAccessMocks.isLinkOnlyPostRemixClosed).not.toHaveBeenCalled();
      });
    });

    it('carries the caption and the creation mode, which the app reads from it', async () => {
      postsState = [createPostRow({
        id: 'post-motion',
        created_at: '2026-03-20T10:00:00.000Z',
        category: 'video',
        creation_mode: 'motion',
        description: '  A caption written in the web composer.  ',
        body: '',
      })];
      resourceBundlesState = [];

      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      const item = await getShowcaseFeedItemById({ postId: 'post-motion' });

      expect(item).toMatchObject({
        id: 'post-motion',
        description: 'A caption written in the web composer.',
        creationMode: 'motion',
      });
    });

    it('answers every field the shared contract pins for it', async () => {
      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      const item = await getShowcaseFeedItemById({ postId: 'post-1', viewerUserId: 'viewer-1' });

      const pinned = Object.keys(mobileApiContract.endpoints.getShowcasePost.response.item);
      expect(pinned).toEqual(expect.arrayContaining(['description', 'creationMode', 'generationSetup']));
      expect(Object.keys(item ?? {})).toEqual(expect.arrayContaining(pinned));
    });

    // Owner's decision, 2026-11-03: a creation's settings are a standard detail
    // of its post. Every card carries them from the read that hydrates it, the
    // read by id included, which reads its creation once.
    it("carries the creation's settings on every card, from the read that hydrates it", async () => {
      generationModelsState = [{
        id: 'gen-1',
        model: 'nano-banana-2',
        category: 'image',
        workflow_settings: {
          model: 'nano-banana-2',
          aspectRatio: '16:9',
          resolution: '1K',
          outputFormat: 'jpg',
          googleSearch: false,
          compiledPrompt: 'The prompt the paid recipe sells',
        },
      }];

      const { getShowcaseFeedItemById, getShowcaseFeedPage } = await import('@/lib/showcase-feed');
      const item = await getShowcaseFeedItemById({ postId: 'post-1' });

      // What the contract pins, model and inputs left out; the paid recipe stays locked.
      expect(item?.generationSetup).toEqual(mobileApiContract.endpoints.getShowcasePost.response.item.generationSetup);
      expect(item?.asset).toMatchObject({ accessMode: 'paid' });
      expect(item?.prompt).toBe('');
      expect(JSON.stringify(item)).not.toContain('The prompt the paid recipe sells');
      // One read of the creation, which selected the settings' paths and not the record.
      const settingsReads = generationSelects.filter((select) => select.includes('workflow_settings'));
      expect(settingsReads).toHaveLength(1);
      expect(settingsReads[0]).not.toMatch(/workflow_settings(?!->)/);

      const page = await getShowcaseFeedPage({ category: 'all', sort: 'recent', offset: 0, limit: 12 });
      expect(page.items[0]?.id).toBe('post-1');
      expect(page.items[0]?.generationSetup).toEqual(mobileApiContract.endpoints.getShowcaseFeed.response.items[0].generationSetup);
    });

    // An NSFW post's settings describe what its cover hides: a viewer who revealed it gets them
    // with the rest, as the reveal route's item (iOS's in-app reveal) and its detail (the web's).
    it('carries the settings of an NSFW post its viewer revealed, and none under the cover', async () => {
      postsState = [createPostRow({ id: 'post-nsfw', created_at: '2026-03-20T10:00:00.000Z', generation_id: 'gen-1', is_nsfw: true })];
      generationModelsState = [{
        id: 'gen-1',
        model: 'nano-banana-2',
        category: 'image',
        workflow_settings: { model: 'nano-banana-2', aspectRatio: '9:16', resolution: '2K', outputFormat: 'png' },
      }];
      resourceBundlesState = [];
      nsfwRevealsState = [{ postId: 'post-nsfw', viewerId: 'viewer-1' }];

      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      const revealed = await getShowcaseFeedItemById({ postId: 'post-nsfw', viewerUserId: 'viewer-1', revealNsfw: true });
      expect(revealed).toMatchObject({
        isNsfw: true,
        nsfwRevealed: true,
        generationSetup: [
          { label: 'Aspect ratio', value: '9:16' },
          { label: 'Resolution', value: '2K' },
          { label: 'Output format', value: 'PNG' },
        ],
      });

      // Another viewer, or the same one without asking to reveal it, gets the cover.
      for (const options of [{ viewerUserId: 'viewer-2', revealNsfw: true }, { viewerUserId: 'viewer-1' }]) {
        const covered = await getShowcaseFeedItemById({ postId: 'post-nsfw', ...options });
        expect(covered).toMatchObject({ isNsfw: true, nsfwRevealed: false, generationSetup: [] });
        expect(JSON.stringify(covered)).not.toContain('9:16');
      }
    });

    // The app reads a project's shots here (owner 2026-12-23): its lists hold the cover alone.
    describe('of a project', () => {
      const media = (sortOrder: number, over: Partial<PostMediaRow>): PostMediaRow => ({
        id: `row-${sortOrder}`, post_id: 'post-project', storage_path: null, external_url: `https://cdn.example/${sortOrder}.mp4`,
        media_kind: 'video', content_type: 'video/mp4', original_name: `${sortOrder}.mp4`, width: 1920, height: 1080,
        duration_seconds: 8, sort_order: sortOrder, project_role: 'shot', shot_title: null, generation_id: null, ...over,
      });
      const project = (over: Partial<PostRow> = {}) => {
        postsState = [createPostRow({ id: 'post-project', created_at: '2026-03-20T10:00:00.000Z', category: 'video', generation_id: null, output_url: null, ...over })];
        postMediaState = [
          media(0, { project_role: 'final_cut' }),
          media(1, { shot_title: 'The arrival', generation_id: 'gen-1' }),
          ...Array.from({ length: 6 }, (_, index) => media(index + 2, { generation_id: 'gen-1' })),
        ];
        generationModelsState = [{ id: 'gen-1', model: 'nano-banana-2', category: 'image', user_id: 'user-1' }];
        resourceBundlesState = [];
      };

      it('brings its cover and every shot in order, each with its title and creation', async () => {
        project();
        const { getShowcaseFeedItemById, getShowcaseFeedPage } = await import('@/lib/showcase-feed');
        const item = await getShowcaseFeedItemById({ postId: 'post-project', viewerUserId: 'viewer-1' });
        expect(item?.mediaItems?.map((entry) => entry.id)).toEqual(['row-0']);
        expect(item?.mediaItems?.[0]?.project).toEqual({ shotCount: 7, hasFinalCut: true });
        expect(item?.projectShots?.map((entry) => entry.id)).toEqual(['row-1', 'row-2', 'row-3', 'row-4', 'row-5', 'row-6', 'row-7']);
        expect(item?.projectShots?.[0]).toMatchObject({ projectRole: 'shot', shotTitle: 'The arrival', creation: { generationId: 'gen-1' } });

        const page = await getShowcaseFeedPage({ category: 'all', sort: 'recent', offset: 0, limit: 12 });
        expect(page.items[0]?.mediaItems?.map((entry) => entry.id)).toEqual(['row-0']);
        expect(page.items[0]).not.toHaveProperty('projectShots');
      });

      it('brings none under a mature cover, and all of them to a viewer who revealed it', async () => {
        project({ is_nsfw: true });
        nsfwRevealsState = [{ postId: 'post-project', viewerId: 'viewer-1' }];
        const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
        for (const options of [{ viewerUserId: 'viewer-2', revealNsfw: true }, { viewerUserId: 'viewer-1' }]) {
          const covered = await getShowcaseFeedItemById({ postId: 'post-project', ...options });
          expect(covered?.projectShots).toBeUndefined();
          expect(JSON.stringify(covered)).not.toContain('cdn.example');
        }
        const revealed = await getShowcaseFeedItemById({ postId: 'post-project', viewerUserId: 'viewer-1', revealNsfw: true });
        expect(revealed?.projectShots).toHaveLength(7);
      });
    });

    it("shows none for a post with no creation, and none under an NSFW cover", async () => {
      postsState = [
        createPostRow({ id: 'post-upload', created_at: '2026-03-20T10:00:00.000Z', generation_id: null }),
        createPostRow({ id: 'post-nsfw', created_at: '2026-03-20T10:00:00.000Z', generation_id: 'gen-1', is_nsfw: true }),
      ];
      generationModelsState = [{
        id: 'gen-1',
        model: 'nano-banana-2',
        category: 'image',
        workflow_settings: { aspectRatio: '9:16', resolution: '1K' },
      }];
      resourceBundlesState = [];

      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      await expect(getShowcaseFeedItemById({ postId: 'post-upload' })).resolves.toMatchObject({ generationSetup: [] });
      const covered = await getShowcaseFeedItemById({ postId: 'post-nsfw' });
      expect(covered).toMatchObject({ isNsfw: true, nsfwRevealed: false, generationSetup: [] });
      expect(JSON.stringify(covered)).not.toContain('9:16');
    });

    it('holds the caption to the paid-recipe rule the body and prompt follow', async () => {
      postsState = [createPostRow({
        id: 'post-1',
        created_at: '2026-03-20T10:00:00.000Z',
        generation_id: 'gen-1',
        description: 'Saved generation setup\nModel: GPT Image 2',
      })];

      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      const item = await getShowcaseFeedItemById({ postId: 'post-1' });

      expect(item?.asset?.accessMode).toBe('paid');
      expect(item?.description).toBe('');
    });

    it('keeps an NSFW post\'s caption behind its cover', async () => {
      postsState = [createPostRow({
        id: 'post-nsfw',
        created_at: '2026-03-20T10:00:00.000Z',
        description: 'A caption only a reveal may show.',
        is_nsfw: true,
      })];
      resourceBundlesState = [];

      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      const { NSFW_DESCRIPTION } = await import('@/lib/nsfw-content');
      const item = await getShowcaseFeedItemById({ postId: 'post-nsfw' });

      expect(item).toMatchObject({ isNsfw: true, nsfwRevealed: false, description: NSFW_DESCRIPTION });
      expect(JSON.stringify(item)).not.toContain('A caption only a reveal may show.');
    });

    it('asks for the NSFW flags alongside the other hydration reads, not after them', async () => {
      let openProfiles = () => {};
      profilesGate = new Promise<void>((resolve) => { openProfiles = resolve; });

      const { getShowcaseFeedItemById } = await import('@/lib/showcase-feed');
      const pending = getShowcaseFeedItemById({ postId: 'post-1' });
      await new Promise((resolve) => setTimeout(resolve, 0));

      // The row read, then the NSFW read, while the creator read is still open.
      expect(tableAccesses.filter((table) => table === 'posts')).toHaveLength(2);
      openProfiles();
      await expect(pending).resolves.toMatchObject({ id: 'post-1', isNsfw: false });
    });
  });

  // Recipe reading review B3: a card teases what its recipe's unlock gives,
  // the creation's inputs its creator shares included. Review of 2026-10-29:
  // counted once, for the page a response serves, and never deciding which
  // posts a filter keeps, which a best-effort read would make shift between
  // pages.
  describe('recipe teasers that count what the unlock adds from the creation’s inputs', () => {
    const storedPrompt = [{ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'The prompt behind it.' }];
    const inputReads = () => bundleTableReads.filter((read) => read.columns.includes('generation:generations'));

    // A creation post whose published recipe stores a prompt (and `storedItems`
    // when given), and whose creator shares the creation's two pictures.
    function addCreationRecipe(index: number, storedItems: unknown[] = storedPrompt) {
      const id = `post-${String(index).padStart(2, '0')}`;
      const generationId = `gen-${String(index).padStart(2, '0')}`;
      postsState.push(createPostRow({
        id,
        created_at: new Date(Date.UTC(2026, 2, 20) - index * 60_000).toISOString(),
        generation_id: generationId,
        source_kind: 'magicbooklet',
      }));
      generationModelsState.push({
        id: generationId,
        model: 'nano-banana-2',
        user_id: 'user-1',
        is_public: true,
        category: 'image',
        workflow_settings: { model: 'nano-banana-2' },
      });
      for (const [sortOrder, name] of ['image-1', 'image-2'].entries()) {
        generationInputMediaState.push({
          id: `${generationId}-${name}`,
          generation_id: generationId,
          user_id: 'user-1',
          media_type: 'image',
          role: 'reference_image',
          label: `Private name of ${name}`,
          storage_path: `generation_inputs/user-1/${generationId}/${name}.png`,
          source_generation_id: null,
          sort_order: sortOrder,
          metadata: {},
        });
      }
      resourceBundlesState.push({
        id: `bundle-${id}`,
        post_id: id,
        title: 'Launch hook recipe',
        access_mode: 'free',
        price_usd_cents: 0,
        preview_text: 'The prompt behind it.',
        allow_remix: true,
        resource_items: storedItems,
        status: 'published',
      });
      return id;
    }

    beforeEach(() => {
      postsState = [];
      generationModelsState = [];
      generationInputMediaState = [];
      resourceBundlesState = [];
    });

    it('counts the page a filtered scan serves in one read, once the page is cut', async () => {
      // 60 creation posts, 48 to a scanned batch: five recipes in the first
      // batch and ten in the second, so the page of 12 takes two batches.
      for (let index = 0; index < 60; index += 1) {
        if (index < 5 || index >= 50) {
          addCreationRecipe(index);
        } else {
          postsState.push(createPostRow({
            id: `post-${String(index).padStart(2, '0')}`,
            created_at: new Date(Date.UTC(2026, 2, 20) - index * 60_000).toISOString(),
            generation_id: `gen-${String(index).padStart(2, '0')}`,
            source_kind: 'magicbooklet',
          }));
        }
      }
      const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

      const page = await getShowcaseFeedPage({
        category: 'all',
        sort: 'recent',
        offset: 0,
        limit: 12,
        resource: 'prompt',
      });

      expect(page.items.map((item) => item.id)).toEqual([
        'post-00', 'post-01', 'post-02', 'post-03', 'post-04',
        'post-50', 'post-51', 'post-52', 'post-53', 'post-54', 'post-55', 'post-56',
      ]);
      for (const item of page.items) {
        expect(item.asset?.lockedPreview?.itemCounts).toEqual({ prompt: 1, reference_image: 2 });
        expect(item.asset?.resourceKinds).toEqual(['prompt', 'files', 'remix']);
      }
      // Two batches hydrated, one read, for the twelve served.
      expect(inputReads()).toHaveLength(1);
      expect(inputReads()[0]?.postIds).toEqual(page.items.map((item) => item.id));
      expect(inputReads()[0]?.filters).toEqual({ allow_remix: true, status: 'published' });
      // How many, never which.
      expect(JSON.stringify(page)).not.toContain('Private name');
      expect(JSON.stringify(page)).not.toContain('generation_inputs');
    });

    it('keeps a recipe under Files only for a file it stores, as the marketplace’s Files filter does', async () => {
      const storesAFile = addCreationRecipe(0, [
        ...storedPrompt,
        { id: 'lut-1', type: 'reference_image', title: 'Colour LUT', storagePath: 'user-1/resources/lut.png', contentType: 'image/png' },
      ]);
      addCreationRecipe(1);
      addCreationRecipe(2);
      const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

      const files = await getShowcaseFeedPage({ category: 'all', sort: 'recent', offset: 0, limit: 12, resource: 'files' });
      const all = await getShowcaseFeedPage({ category: 'all', sort: 'recent', offset: 0, limit: 12 });

      expect(files.items.map((item) => item.id)).toEqual([storesAFile]);
      // The cards themselves still name what the unlock adds.
      expect(all.items.map((item) => [item.id, item.asset?.resourceKinds])).toEqual([
        ['post-00', ['prompt', 'files', 'remix']],
        ['post-01', ['prompt', 'files', 'remix']],
        ['post-02', ['prompt', 'files', 'remix']],
      ]);
      expect(all.items[1]?.asset?.itemCounts).toEqual({ prompt: 1, reference_image: 2 });
    });

    it('counts a For you page once, whether the ranked pool or the fallback brought a post', async () => {
      addCreationRecipe(0);
      addCreationRecipe(1);
      const personalization = await import('@/lib/showcase-feed-personalization');
      vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
        const ranked = await options.hydratePostIds(['post-00']);
        const fallback = await options.fallbackItems(2);
        return {
          items: [...ranked, ...fallback.filter((item) => !ranked.some((rankedItem) => rankedItem.id === item.id))],
          feedSessionId: null,
          algorithmVersion: 'test-v1',
          pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 2, offset: 0 },
        };
      });
      const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

      const page = await getShowcaseFeedPage({
        category: 'all',
        sort: 'for-you',
        offset: 0,
        limit: 2,
        anonymousKeyHash: 'a'.repeat(64),
        bypassCache: true,
      });

      expect(page.items.map((item) => [item.id, item.asset?.itemCounts])).toEqual([
        ['post-00', { prompt: 1, reference_image: 2 }],
        ['post-01', { prompt: 1, reference_image: 2 }],
      ]);
      expect(inputReads()).toHaveLength(1);
    });

    it('counts the post read by id, and the posts search and the home shelf read by id', async () => {
      addCreationRecipe(0);
      addCreationRecipe(1);
      const { getShowcaseFeedItemById, getShowcaseFeedItemsByPostIds } = await import('@/lib/showcase-feed');

      const item = await getShowcaseFeedItemById({ postId: 'post-00' });
      const items = await getShowcaseFeedItemsByPostIds({ postIds: ['post-01', 'post-00'] });

      expect(item?.asset?.itemCounts).toEqual({ prompt: 1, reference_image: 2 });
      expect(items.map((listed) => [listed.id, listed.asset?.itemCounts])).toEqual([
        ['post-01', { prompt: 1, reference_image: 2 }],
        ['post-00', { prompt: 1, reference_image: 2 }],
      ]);
      expect(inputReads()).toHaveLength(2);
    });
  });

  // Speed loop, 2026-11-19: a For you page ranked afresh waited for its session
  // write (`persist_ranked_feed_session`, 218 ms cold in production) before it
  // read anything more about the posts on it, then read its recipes' counts,
  // and only then the viewer's blocks, saves and purchases. The write adds
  // each post's delivery and nothing else, so those reads run beside it.
  describe('a For you page ranked afresh', () => {
    beforeEach(() => {
      profilesState = ['user-1', 'user-2', 'user-3'].map((id) => ({
        id,
        username: id,
        display_name: null,
        avatar_url: null,
      }));
      postsState = ['a', 'b', 'c'].map((name, index) => createPostRow({
        id: `post-${name}`,
        created_at: new Date(Date.UTC(2026, 2, 20) - index * 60_000).toISOString(),
        user_id: `user-${index + 1}`,
        output_url: `generated_images/user-${index + 1}/${name}.jpg`,
        ...(name === 'a' ? { generation_id: 'gen-a', source_kind: 'magicbooklet' as const } : {}),
      }));
      generationModelsState = [{
        id: 'gen-a',
        model: 'nano-banana-2',
        user_id: 'user-1',
        is_public: true,
        category: 'image',
        workflow_settings: { model: 'nano-banana-2' },
      }];
      generationInputMediaState = [{
        id: 'gen-a-input',
        generation_id: 'gen-a',
        user_id: 'user-1',
        media_type: 'image',
        role: 'reference_image',
        label: null,
        storage_path: 'generation_inputs/user-1/gen-a/input.png',
        source_generation_id: null,
        sort_order: 0,
        metadata: {},
      }];
      resourceBundlesState = [
        {
          id: 'bundle-a',
          post_id: 'post-a',
          title: 'Launch hook recipe',
          access_mode: 'free',
          price_usd_cents: 0,
          preview_text: 'The prompt behind it.',
          allow_remix: true,
          resource_items: [{ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'The prompt behind it.' }],
          status: 'published',
        },
        {
          id: 'bundle-b',
          post_id: 'post-b',
          title: 'Colour grade',
          access_mode: 'paid',
          price_usd_cents: 900,
          preview_text: 'The grade behind it.',
          allow_remix: false,
          status: 'published',
        },
      ];
      postSavesState = [{ user_id: 'viewer-1', post_id: 'post-b' }];
      postResourceBundlePurchasesState = [{ bundle_id: 'bundle-b', buyer_user_id: 'viewer-1' }];
    });

    /** Ranks post-a, post-b and post-c, holding the session write open until released. */
    function rankWithTheWriteHeld() {
      let release!: () => void;
      let markStarted!: () => void;
      const started = new Promise<void>((resolve) => { markStarted = resolve; });
      rankedFeedState = {
        candidatePostIds: ['post-a', 'post-b', 'post-c'],
        writeGate: new Promise<void>((resolve) => { release = resolve; }),
        onWriteStarted: () => markStarted(),
        writes: [],
      };
      return { started, release: () => release() };
    }

    it("reads its recipes' counts and the viewer's state on its posts while the session is written", async () => {
      const write = rankWithTheWriteHeld();
      const timeline: string[] = [];
      queryTimeline = timeline;
      const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

      const pending = getShowcaseFeedPage({
        category: 'all',
        sort: 'for-you',
        offset: 0,
        limit: 2,
        viewerUserId: 'viewer-1',
        bypassCache: true,
      });
      await write.started;
      // Whatever does not wait on the write is under way within a few turns.
      for (let turn = 0; turn < 10; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      const sentWhileWriting = [...timeline];
      write.release();
      const page = await pending;

      const sequence = `\n${timeline.join('\n')}`;
      const sends = (entries: string[], label: string) => entries.filter((entry) => entry === `${label} start`).length;
      // The visibility stage's two block reads went before the ranking; the
      // page's own two, its saves, its purchases and its recipes' inputs went
      // while the session was being written, and nothing waited for the write.
      expect(sends(sentWhileWriting, 'user_blocks'), sequence).toBe(4);
      expect(sends(sentWhileWriting, 'post_saves'), sequence).toBe(1);
      expect(sends(sentWhileWriting, 'post_resource_bundle_purchases'), sequence).toBe(1);
      expect(sends(sentWhileWriting, 'post_resource_bundles'), sequence).toBe(1);
      const afterTheWrite = timeline.slice(timeline.indexOf('persist_ranked_feed_session end') + 1);
      expect(afterTheWrite.filter((entry) => entry.endsWith(' start')), sequence).toEqual([]);

      // The same one write, and the page it always made.
      expect(rankedFeedState?.writes).toHaveLength(1);
      expect(rankedFeedState?.writes[0]).toMatchObject({ p_offset: 0, p_limit: 2 });
      expect((rankedFeedState?.writes[0]?.p_items as Array<{ post_id: string }>).map((entry) => entry.post_id))
        .toEqual(['post-a', 'post-b', 'post-c']);
      expect(page.feedSessionId).toBe('session-ranked');
      expect(page.pageInfo).toMatchObject({ hasMore: true, nextOffset: 2, limit: 2, offset: 0 });
      expect(page.pageInfo.nextCursor).toEqual(expect.any(String));
      expect(page.items.map((item) => [item.id, item.recommendation?.deliveryId, item.recommendation?.position]))
        .toEqual([['post-a', 'delivery-0', 0], ['post-b', 'delivery-1', 1]]);
      expect(page.items.map((item) => [item.id, item.isSaved, item.asset?.viewerHasUnlocked])).toEqual([
        ['post-a', false, false],
        ['post-b', true, true],
      ]);
      expect(page.items[0]?.asset?.itemCounts).toEqual({ prompt: 1, reference_image: 1 });
    });

    it('never lets a read started for other posts stand in for the page’s own', async () => {
      postsState = [
        createPostRow({ id: 'post-blocked', created_at: '2026-03-21T10:00:00.000Z', user_id: 'user-blocked', output_url: 'generated_images/user-blocked/x.jpg' }),
        createPostRow({ id: 'post-y', created_at: '2026-03-20T10:00:00.000Z' }),
      ];
      resourceBundlesState = [];
      userBlocksState = [{ blocker_user_id: 'viewer-1', blocked_user_id: 'user-blocked' }];
      const personalization = await import('@/lib/showcase-feed-personalization');
      vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
        // The viewer's state is begun for a page without the blocked creator…
        options.onRankedPageItems?.(await options.hydratePostIds(['post-y']));
        // …and the page served holds their post.
        const items = await options.hydratePostIds(['post-blocked', 'post-y']);
        return {
          items,
          feedSessionId: null,
          algorithmVersion: 'test-v1',
          pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 2, offset: 0 },
        };
      });
      const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

      const page = await getShowcaseFeedPage({
        category: 'all',
        sort: 'for-you',
        offset: 0,
        limit: 2,
        viewerUserId: 'viewer-1',
        bypassCache: true,
      });

      expect(page.items.map((item) => item.id)).toEqual(['post-y']);
    });

    it('never reuses a read begun for the same posts under other creators', async () => {
      postsState = [
        createPostRow({ id: 'post-blocked', created_at: '2026-03-21T10:00:00.000Z', user_id: 'user-blocked', output_url: 'generated_images/user-blocked/x.jpg' }),
        createPostRow({ id: 'post-y', created_at: '2026-03-20T10:00:00.000Z' }),
      ];
      resourceBundlesState = [];
      userBlocksState = [{ blocker_user_id: 'viewer-1', blocked_user_id: 'user-blocked' }];
      const personalization = await import('@/lib/showcase-feed-personalization');
      vi.spyOn(personalization, 'getPersonalizedShowcaseFeedPage').mockImplementation(async (options) => {
        const items = await options.hydratePostIds(['post-blocked', 'post-y']);
        // The viewer's state is begun for the same posts, in the same order,
        // with another creator on the first (a page re-hydrated after the
        // hand-over would look like this)…
        options.onRankedPageItems?.(items.map((item) => (
          item.id === 'post-blocked' ? { ...item, creator: { ...item.creator, id: 'someone-else' } } : item
        )));
        // …and the page served holds the blocked creator's post.
        return {
          items,
          feedSessionId: null,
          algorithmVersion: 'test-v1',
          pageInfo: { hasMore: false, nextOffset: null, nextCursor: null, limit: 2, offset: 0 },
        };
      });
      const { getShowcaseFeedPage } = await import('@/lib/showcase-feed');

      const page = await getShowcaseFeedPage({
        category: 'all',
        sort: 'for-you',
        offset: 0,
        limit: 2,
        viewerUserId: 'viewer-1',
        bypassCache: true,
      });

      expect(page.items.map((item) => item.id)).toEqual(['post-y']);
    });
  });
});
