import {
  isModelCatalogId,
  parseModelCatalogCurrent,
  parseModelCatalogPage,
  type ModelCatalogCurrent,
  type ModelCatalogKind,
  type ModelCatalogPlatform,
  type ModelCatalogSummary,
  type ModelCatalogDetails,
} from './protocol';

export type CatalogTransport = (
  path: string,
  etag?: string,
) => Promise<{ body: unknown; etag: string | null; notModified: boolean }>;
export type CatalogPersistence = {
  getItem(key: string): string | null | Promise<string | null>;
  setItem(key: string, value: string): void | Promise<void>;
};
export type CatalogDescriptorIdentity = { id: string; kind: ModelCatalogKind };
export type CatalogSessionState<T> = {
  current: ModelCatalogCurrent | null;
  summaries: ModelCatalogSummary[];
  details: T[];
  missingIds: string[];
  nextCursors: Partial<Record<ModelCatalogKind | 'all', string | null>>;
  error: Error | null;
  loading: boolean;
  loadingDetails: boolean;
};
export type CatalogCurrentCheck = {
  /** The server's current revision, or null when it could not be read. */
  revision: string | null;
  /** Requested models that revision does not list. */
  missingIds: string[];
  /** The revision was read and each requested model's details are loaded. */
  ready: boolean;
  error: Error | null;
};
const STORAGE_KEY = 'model-catalog:transport-v1';
/**
 * The descriptors are kept as the client's parser returned them, and a cached model is not
 * fetched again for its revision. A parser that drops a key it does not know keeps that key out
 * of the stored copy too, so an update that teaches the parser a key raises this, and entries
 * stored under another value are fetched again: an app that read Kling 3.0's
 * `minDurationSeconds` before its parser kept it would otherwise go on without it until the
 * catalog's next revision. 3: each model's `maker` (2026-12-25).
 */
export const DESCRIPTOR_CACHE_VERSION = 3;
const BASE = '/api/model-catalog/v1';
const CACHE_LIMIT = 100;

/** Each session owns one visible revision. Historical cache entries cannot become current by accident. */
export class ModelCatalogSession<T extends CatalogDescriptorIdentity> {
  private state: CatalogSessionState<T> = {
    current: null,
    summaries: [],
    details: [],
    missingIds: [],
    nextCursors: {},
    error: null,
    loading: false,
    loadingDetails: false,
  };
  private listeners = new Set<() => void>();
  private pending = new Map<string, Promise<void>>();
  private pendingIds = new Map<string, Promise<void>>();
  private cached = new Map<string, { revision: string; descriptor: T }>();
  private pinned = new Set<string>();
  private etag: string | null = null;
  private initialized = false;
  private refreshError: Error | null = null;
  private activeDetailReads = 0;
  private detailWaiters: Array<() => void> = [];
  private pendingDetailGroups = 0;
  private saveQueue: Promise<void> = Promise.resolve();
  private writePending = false;
  constructor(
    private transport: CatalogTransport,
    private parseDescriptor: (value: unknown) => T,
    private storage?: CatalogPersistence,
    private platform: ModelCatalogPlatform = 'web',
  ) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private update(patch: Partial<CatalogSessionState<T>>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  private run(key: string, action: () => Promise<void>): Promise<void> {
    const existing = this.pending.get(key);
    if (existing) return existing;
    const promise = action().finally(() => {
      if (this.pending.get(key) === promise) this.pending.delete(key);
    });
    this.pending.set(key, promise);
    return promise;
  }
  private query(entries: Record<string, string>) {
    return new URLSearchParams({ platform: this.platform, ...entries });
  }
  async initialize() {
    return this.run('initialize', async () => {
      if (this.initialized) return;
      this.initialized = true;
      try {
        const raw = await this.storage?.getItem(STORAGE_KEY);
        if (raw) {
          const value = JSON.parse(raw);
          const current = parseModelCatalogCurrent(value.current);
          if (value.descriptorVersion === DESCRIPTOR_CACHE_VERSION && Array.isArray(value.entries))
            for (const entry of value.entries.slice(-CACHE_LIMIT)) {
              if (typeof entry.revision !== 'string') continue;
              try {
                const descriptor = this.parseDescriptor(entry.descriptor);
                this.cached.set(`${entry.revision}:${descriptor.id}`, {
                  revision: entry.revision,
                  descriptor,
                });
              } catch {
                /* Discard a corrupt entry independently. */
              }
            }
          const summaries = value.page
            ? parseModelCatalogPage(value.page, current.revision).models
            : [];
          this.etag = typeof value.etag === 'string' ? value.etag : null;
          this.update({
            current,
            summaries,
            details: [...this.cached.values()]
              .filter((e) => e.revision === current.revision)
              .map((e) => e.descriptor),
          });
          // Restored entries are already on disk; prune in memory without
          // rewriting the same blob before any network result arrives.
          this.prune(current);
        }
      } catch {
        /* Storage is optional; network loading still proceeds. */
      }
      await this.refresh();
    });
  }
  refresh = async () =>
    this.run('current', async () => {
      let failure: Error | null = null;
      this.update({ loading: true, error: null });
      try {
        const result = await this.transport(
          `${BASE}/current?${this.query({})}`,
          this.etag ?? undefined,
        );
        if (result.notModified && this.state.current) return;
        const current = parseModelCatalogCurrent(result.body);
        this.etag = result.etag;
        if (current.revision !== this.state.current?.revision)
          this.update({
            current,
            summaries: [],
            nextCursors: {},
            missingIds: [],
            details: [...this.cached.values()]
              .filter((e) => e.revision === current.revision)
              .map((e) => e.descriptor),
          });
        else this.update({ current });
        this.persist();
      } catch (error) {
        failure =
          error instanceof Error
            ? error
            : new Error('Could not refresh models.');
        this.update({ error: failure });
      } finally {
        // Recorded when the read ends, never reset when one begins: a caller
        // that waited for this read must find its outcome here.
        this.refreshError = failure;
        this.update({ loading: false });
      }
    });
  pin(ids: string[]) {
    this.pinned = new Set(ids);
  }
  loadPage = async (kind: ModelCatalogKind | null = null) => {
    const current = this.state.current;
    if (!current) return;
    const key = kind ?? 'all';
    const cursor = this.state.nextCursors[key];
    if (cursor === null) return;
    return this.run(
      `page:${current.revision}:${key}:${cursor ?? ''}`,
      async () => {
        try {
          const params = this.query({
            revision: current.revision,
            limit: '32',
          });
          if (kind) params.set('kind', kind);
          if (cursor) params.set('cursor', cursor);
          const response = await this.transport(`${BASE}/models?${params}`);
          const page = parseModelCatalogPage(response.body, current.revision);
          if (this.state.current?.revision !== current.revision) return;
          const summaries = new Map(this.state.summaries.map((m) => [m.id, m]));
          page.models.forEach((m) => summaries.set(m.id, m));
          this.update({
            summaries: [...summaries.values()].sort(
              (a, b) =>
                a.sortOrder - b.sortOrder ||
                (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
            ),
            nextCursors: { ...this.state.nextCursors, [key]: page.nextCursor },
            error: null,
          });
          this.persist();
        } catch (error) {
          if (this.state.current?.revision === current.revision)
            this.update({
              error:
                error instanceof Error
                  ? error
                  : new Error('Could not load models.'),
            });
        }
      },
    );
  };
  /**
   * `quiet` is for details nothing on screen waits for (a list's prices): it neither sets the
   * session's error when a batch fails nor clears one that stands for another read.
   */
  ensureDetails = async (requested: string[], { quiet = false }: { quiet?: boolean } = {}) => {
    const revision = this.state.current?.revision;
    if (!revision) return;
    const wanted = [...new Set(requested.filter(Boolean))];
    // An ID the server would reject with 400 must not poison the batch that
    // carries the default and the other selections: it is simply missing.
    const invalid = wanted.filter((id) => !isModelCatalogId(id));
    if (invalid.some((id) => !this.state.missingIds.includes(id)))
      this.update({
        missingIds: [...new Set([...this.state.missingIds, ...invalid])],
      });
    const waiting = wanted
      .map((id) => this.pendingIds.get(`${revision}:${id}`))
      .filter((value): value is Promise<void> => Boolean(value));
    const ids = wanted
      .filter(
        (id) =>
          isModelCatalogId(id) &&
          !this.cached.has(`${revision}:${id}`) &&
          !this.state.details.some((model) => model.id === id) &&
          !this.state.missingIds.includes(id) &&
          !this.pendingIds.has(`${revision}:${id}`),
      )
      .sort();
    if (!ids.length) {
      await Promise.all(waiting);
      return;
    }
    const loading = this.run(
      `details:${revision}:${ids.join(',')}`,
      async () => {
        this.pendingDetailGroups++;
        this.update({ loadingDetails: true });
        const batches: string[][] = [];
        for (let i = 0; i < ids.length; i += 8)
          batches.push(ids.slice(i, i + 8));
        const worker = async () => {
          while (batches.length) {
            const batch = batches.shift()!;
            try {
              const params = this.query({
                revision,
                ids: batch.join(','),
              });
              if (this.activeDetailReads >= 2)
                await new Promise<void>((resolve) =>
                  this.detailWaiters.push(resolve),
                );
              else this.activeDetailReads++;
              let response: Awaited<ReturnType<CatalogTransport>>;
              try {
                response = await this.transport(`${BASE}/details?${params}`);
              } finally {
                const next = this.detailWaiters.shift();
                if (next) next();
                else this.activeDetailReads--;
              }
              const body = response.body as ModelCatalogDetails;
              if (
                !body ||
                body.transportVersion !== 1 ||
                body.descriptorSchemaVersion !== 3 ||
                body.revision !== revision ||
                !Array.isArray(body.models) ||
                !Array.isArray(body.missingIds)
              )
                throw new Error('Invalid model details.');
              const details = body.models.map(this.parseDescriptor);
              const returnedIds = [
                ...details.map((m) => m.id),
                ...body.missingIds,
              ];
              if (
                returnedIds.length !== batch.length ||
                new Set(returnedIds).size !== batch.length ||
                returnedIds.some((id) => !batch.includes(id))
              )
                throw new Error('Incomplete model details.');
              details.forEach((descriptor) =>
                this.cached.set(`${revision}:${descriptor.id}`, {
                  revision,
                  descriptor,
                }),
              );
              if (this.state.current?.revision !== revision) {
                this.persist();
                continue;
              }
              const visible = new Map(this.state.details.map((m) => [m.id, m]));
              details.forEach((m) => visible.set(m.id, m));
              this.update({
                details: [...visible.values()],
                missingIds: [
                  ...new Set([...this.state.missingIds, ...body.missingIds]),
                ],
                ...(quiet ? null : { error: null }),
              });
              this.persist();
            } catch (error) {
              if (!quiet && this.state.current?.revision === revision)
                this.update({
                  error:
                    error instanceof Error
                      ? error
                      : new Error('Could not load model settings.'),
                });
            }
          }
        };
        try {
          await Promise.all([worker(), worker()]);
        } finally {
          this.pendingDetailGroups--;
          this.update({ loadingDetails: this.pendingDetailGroups > 0 });
        }
      },
    );
    ids.forEach((id) => this.pendingIds.set(`${revision}:${id}`, loading));
    try {
      await Promise.all([...waiting, loading]);
    } finally {
      ids.forEach((id) => {
        if (this.pendingIds.get(`${revision}:${id}`) === loading)
          this.pendingIds.delete(`${revision}:${id}`);
      });
    }
  };
  retry = async () => {
    this.update({ missingIds: [], error: null });
    await this.refresh();
  };
  /**
   * Re-reads the current revision, then loads these models' details for it.
   * For a caller about to commit to the revision: a workflow run stores the
   * one it is started with, and the server prices a step at the active
   * revision only. The session otherwise reads the revision on entry and when
   * a picker opens, so a screen left open across a release still holds the
   * one before it.
   */
  ensureCurrent = async (requested: string[]): Promise<CatalogCurrentCheck> => {
    await this.refresh();
    const failure = this.refreshError;
    if (failure)
      return { revision: null, missingIds: [], ready: false, error: failure };
    const ids = [...new Set(requested.filter(Boolean))];
    await this.ensureDetails(ids);
    const { current, details, missingIds, error } = this.state;
    const ready =
      Boolean(current) &&
      ids.every((id) => details.some((model) => model.id === id));
    return {
      revision: current?.revision ?? null,
      missingIds: missingIds.filter((id) => ids.includes(id)),
      ready,
      error: ready ? null : error,
    };
  };
  /** Keeps the current revision plus the most recent other one, and at most CACHE_LIMIT descriptors. */
  private prune(current: ModelCatalogCurrent) {
    const revisions = [
      current.revision,
      ...[...new Set([...this.cached.values()].map((e) => e.revision))]
        .reverse()
        .filter((r) => r !== current.revision),
    ].slice(0, 2);
    for (const [key, entry] of this.cached)
      if (!revisions.includes(entry.revision)) this.cached.delete(key);
    for (const [key, entry] of this.cached) {
      if (this.cached.size <= CACHE_LIMIT) break;
      if (
        !(
          entry.revision === current.revision &&
          this.pinned.has(entry.descriptor.id)
        )
      )
        this.cached.delete(key);
    }
    // Open workflows may reference more than the persistence cap. Keep their
    // live descriptors, while disk and the reusable cache remain bounded.
    while (this.cached.size > CACHE_LIMIT)
      this.cached.delete(this.cached.keys().next().value!);
    const retained = this.state.details.filter(
      (descriptor) =>
        this.cached.has(`${current.revision}:${descriptor.id}`) ||
        this.pinned.has(descriptor.id),
    );
    if (retained.length !== this.state.details.length)
      this.update({ details: retained });
  }
  /**
   * Prunes now, but serializes and writes once per tick: a burst of pages and
   * detail batches must not rewrite the whole descriptor blob for each event.
   */
  private persist() {
    const current = this.state.current;
    if (!current) return;
    this.prune(current);
    if (this.writePending) return;
    this.writePending = true;
    void Promise.resolve().then(() => {
      this.writePending = false;
      this.flush();
    });
  }
  private flush() {
    const current = this.state.current;
    if (!current) return;
    const entries = [...this.cached.values()].slice(-CACHE_LIMIT);
    const value = JSON.stringify({
      current,
      etag: this.etag,
      descriptorVersion: DESCRIPTOR_CACHE_VERSION,
      entries,
      page: {
        transportVersion: 1,
        revision: current.revision,
        models: this.state.summaries.slice(0, 50),
        nextCursor: null,
      },
    });
    this.saveQueue = this.saveQueue
      .then(async () => {
        await this.storage?.setItem(STORAGE_KEY, value);
      })
      .catch(() => {});
  }
}
