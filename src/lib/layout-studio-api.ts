// The studio's calls to the layout routes (`/api/layouts`, `/api/layouts/[id]`), from the browser.
// Each goes through the fetch it is given, which carries the session (layout-session-fetch.ts). An
// answer is read without throwing and turned into what the save coordinator acts on: stored, a
// newer copy exists, or not stored and why.
import { createLayoutAssistantClient, type LayoutAssistantSend } from './layout-assistant-client';
import type { LayoutDoc } from './layout-doc-limits';
import { layoutUtf8Bytes, type LayoutExportFailure, type LayoutExportRequestNotice } from './layout-projects';
import type { LayoutFetch } from './layout-session-fetch';
import { readJsonResponse } from './read-json-response';

export type LayoutSaveAnswer =
  /**
   * Stored. `replayed`: the server had this request already and wrote nothing. For a save that is
   * the same as stored. For a create it is not: the layout is answered as it is stored now, which
   * is what the first create carried (or a later save), so what is open is still owed a save.
   */
  | { ok: true; id: string; docVersion: number; replayed: boolean }
  /** The server holds a newer version than the one this save was made from. */
  | { ok: false; reason: 'conflict'; docVersion: number }
  /**
   * `missing`: the layout is gone. `refused`: the server turned this request down, and `code` says
   * which rule did. `failed`: nothing is known, the session has ended, or the server asked for
   * fewer requests; the same request may go through later.
   */
  | { ok: false; reason: 'missing' | 'refused' | 'failed'; code: string | null; message: string };

export type LayoutLoadAnswer =
  /** `features`: what the document uses, by name (layout-features.ts), where the server named them. */
  | { ok: true; id: string; title: string; docVersion: number; doc: LayoutDoc; features?: readonly string[] }
  | { ok: false; reason: 'missing' | 'failed' };

/** Where the layout is on the server and who took it there. */
export type LayoutVersionAnswer =
  | {
      ok: true;
      docVersion: number;
      changedBy: 'user' | 'assistant' | 'agent';
      /** When it was changed last, by the server's clock, where the answer said. */
      changedAt?: number;
      /** A clip of this version that an agent asked for and no studio is making. */
      exportRequest?: LayoutExportRequestNotice;
      /** Whether an agent can act for the account; only when it was asked, and only when it could be read. */
      agentConnected?: boolean;
    }
  /** `signedOut`: the session has ended, and no later try of the page's own is answered better. */
  | { ok: false; reason: 'missing' | 'signedOut' | 'failed' };

export interface LayoutSendOptions {
  /** True for a save sent as the page is left: the browser finishes it after the page is gone. */
  leaving?: boolean;
}

export interface LayoutCreateOptions extends LayoutSendOptions {
  /**
   * One UUID for one new layout, sent on every try at creating it: the server answers a repeat
   * with the layout the first try made, and makes no second one.
   */
  idempotencyKey?: string;
}

/** What the server is told of a clip made from a layout: `POST /api/layouts/[id]/exports`. */
export interface LayoutExportReport {
  docVersion: number;
  sceneId: string;
  shotId: string;
  durationS: number;
  fps: number;
  aspect: string;
  width: number;
  height: number;
  frameCount: number;
  clipPath: string;
  clipContentType: 'video/mp4';
  clipBytes: number;
  firstFramePath: string | null;
  lastFramePath: string | null;
}

export type LayoutExportAnswer =
  /** Recorded now, or already on record for this layout (a repeat answers the record it has). */
  | { ok: true; exportId: string }
  /**
   * `unsaved`: the clip is of a version of the layout the server never stored. `clipInUse`: the
   * staged clip is already the export of another layout, and a clip has one record.
   */
  | { ok: false; reason: 'unsaved' | 'clipInUse' | 'refused' | 'failed'; message: string };

/** Whether a clip is already on record: `exportId` is null when it is not. Not ok when that could not be read. */
export type LayoutExportLookup = { ok: true; exportId: string | null } | { ok: false };

/** `taken`: another open studio has it. `over`: done, failed, past its time, or not there. */
export type LayoutExportClaimAnswer = { ok: true; askedBy: string | null } | { ok: false; reason: 'taken' | 'over' | 'failed' };

/** How a request ended: the export's record, or why there is none. */
export type LayoutExportRequestEnd = { exportId: string } | { failure: LayoutExportFailure };

/** A claim holds the layout still while it is asked: past this it is given up, and asked again later. */
const CLAIM_TIMEOUT_MS = 8_000;
/** A save or a create of the largest layout over a slow line, with room: past it nothing is coming. */
const SAVE_TIMEOUT_MS = 60_000;

export interface LayoutStudioApi {
  create(input: { title: string; doc: LayoutDoc }, options?: LayoutCreateOptions): Promise<LayoutSaveAnswer>;
  save(id: string, input: { docVersion: number; doc: LayoutDoc }, options?: LayoutSendOptions): Promise<LayoutSaveAnswer>;
  load(id: string): Promise<LayoutLoadAnswer>;
  /** Where the layout is, without its document. `agent` asks as well whether an agent can still change it. */
  version(id: string, options?: { agent?: boolean }): Promise<LayoutVersionAnswer>;
  recordExport(id: string, report: LayoutExportReport): Promise<LayoutExportAnswer>;
  /**
   * The record of the clip stored at `clipPath`, if the layout has one. A record has no key of
   * its own, so a try whose answer was lost asks this before it records the clip again.
   */
  findExport(id: string, clipPath: string): Promise<LayoutExportLookup>;
  /**
   * A message to the layout's assistant (`POST /api/layouts/[id]/assistant`, layout-assistant-client.ts).
   * It is here, and sent by this object's one way of asking, so whatever these requests carry
   * (the session's sign-in) it carries too: the studio has no second way to reach its routes.
   */
  assistant: LayoutAssistantSend;
  /** Takes a clip an agent asked for, or with the same token says this studio is still at it. */
  claimExportRequest(id: string, requestId: string, claimToken: string): Promise<LayoutExportClaimAnswer>;
  /** `over`: the request is not this studio's to finish any more, so trying again changes nothing. */
  finishExportRequest(id: string, requestId: string, claimToken: string, end: LayoutExportRequestEnd): Promise<'finished' | 'over' | 'failed'>;
}

/**
 * A request that outlives its page (`keepalive`) may carry 64 KiB at most, all such requests of the
 * page together, counted in bytes.
 */
export const LAYOUT_LEAVING_SAVE_BYTES = 60_000;

/** Whether a save's body is small enough for the browser to finish after the page is gone. */
export function layoutSaveOutlivesPage(payload: unknown): boolean {
  const body = JSON.stringify(payload) ?? '';
  // A character is at least one byte, so a text longer than the budget is over it without counting.
  return body.length <= LAYOUT_LEAVING_SAVE_BYTES && layoutUtf8Bytes(body) <= LAYOUT_LEAVING_SAVE_BYTES;
}

interface SavedBody {
  layout?: { id?: unknown; title?: unknown; docVersion?: unknown; doc?: unknown; features?: unknown };
  replayed?: unknown;
  error?: unknown;
  code?: unknown;
  docVersion?: unknown;
}

const exportRequestUrl = (id: string, requestId: string): string =>
  `/api/layouts/${encodeURIComponent(id)}/export-requests/${encodeURIComponent(requestId)}`;

/** A request as the version's answer carries it, or null for anything else. */
function exportRequestIn(value: unknown): LayoutExportRequestNotice | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, docVersion, sceneId, shotId } = value as Record<string, unknown>;
  if (typeof id !== 'string' || typeof docVersion !== 'number' || typeof sceneId !== 'string' || typeof shotId !== 'string') return null;
  return { id, docVersion, sceneId, shotId };
}

export function createLayoutStudioApi(fetchImpl: LayoutFetch): LayoutStudioApi {
  const send = async (
    url: string,
    method: 'POST' | 'PATCH',
    payload: unknown,
    options?: LayoutCreateOptions,
  ): Promise<LayoutSaveAnswer> => {
    const body = JSON.stringify(payload);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(options?.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
        },
        body,
        // A deadline, as the questions have: a save that never settled (a machine that slept, a
        // socket that died without an error) held every later save behind it, with no "Save
        // again" to press. Given up, it is a save that got no answer, which is tried again.
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
        // Every save small enough is one the browser finishes after the page: a creator who closes
        // the tab while a save flies has still saved. A larger one is an ordinary request, and the
        // page asks before it is left with such a save not yet landed (the save coordinator).
        keepalive: layoutSaveOutlivesPage(payload),
      });
    } catch {
      return { ok: false, reason: 'failed', code: null, message: '' };
    }
    const answer = await readJsonResponse<SavedBody>(response);
    if (response.ok) {
      const id = answer.layout?.id;
      const docVersion = answer.layout?.docVersion;
      if (typeof id === 'string' && typeof docVersion === 'number') return { ok: true, id, docVersion, replayed: answer.replayed === true };
      return { ok: false, reason: 'failed', code: null, message: '' };
    }
    const message = typeof answer.error === 'string' ? answer.error : '';
    const code = typeof answer.code === 'string' ? answer.code : null;
    if (response.status === 409 && code === 'LAYOUT_VERSION_CONFLICT') {
      return { ok: false, reason: 'conflict', docVersion: typeof answer.docVersion === 'number' ? answer.docVersion : 0 };
    }
    if (response.status === 404) return { ok: false, reason: 'missing', code, message };
    // A session that ended, or too many requests, is no judgement of the layout: it is the same
    // request, later.
    const unjudged = response.status === 401 || response.status === 429;
    if (response.status >= 400 && response.status < 500 && !unjudged) return { ok: false, reason: 'refused', code, message };
    return { ok: false, reason: 'failed', code, message };
  };

  return {
    assistant: createLayoutAssistantClient(fetchImpl),
    create: (input, options) => send('/api/layouts', 'POST', input, options),
    save: (id, input, options) => send(`/api/layouts/${encodeURIComponent(id)}`, 'PATCH', input, options),
    async recordExport(id, report) {
      let response: Response;
      try {
        response = await fetchImpl(`/api/layouts/${encodeURIComponent(id)}/exports`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(report),
        });
      } catch {
        return { ok: false, reason: 'failed', message: '' };
      }
      const answer = await readJsonResponse<{ export?: { id?: unknown }; error?: unknown; code?: unknown }>(response);
      if (response.ok && typeof answer.export?.id === 'string') return { ok: true, exportId: answer.export.id };
      const message = typeof answer.error === 'string' ? answer.error : '';
      if (answer.code === 'LAYOUT_EXPORT_VERSION_UNKNOWN') return { ok: false, reason: 'unsaved', message };
      if (answer.code === 'LAYOUT_EXPORT_CLIP_IN_USE') return { ok: false, reason: 'clipInUse', message };
      if (response.status >= 400 && response.status < 500) return { ok: false, reason: 'refused', message };
      return { ok: false, reason: 'failed', message };
    },
    async findExport(id, clipPath) {
      try {
        const response = await fetchImpl(`/api/layouts/${encodeURIComponent(id)}/exports`, { method: 'GET' });
        const answer = await readJsonResponse<{ exports?: unknown }>(response);
        if (!response.ok || !Array.isArray(answer.exports)) return { ok: false };
        const found = (answer.exports as { id?: unknown; clipPath?: unknown }[]).find(
          (record) => typeof record?.id === 'string' && record.clipPath === clipPath,
        );
        return { ok: true, exportId: typeof found?.id === 'string' ? found.id : null };
      } catch {
        return { ok: false };
      }
    },
    async claimExportRequest(id, requestId, claimToken) {
      try {
        const response = await fetchImpl(exportRequestUrl(id, requestId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'claim', claimToken }),
          signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
        });
        const answer = await readJsonResponse<{ askedBy?: unknown; code?: unknown }>(response);
        if (response.ok) return { ok: true, askedBy: typeof answer.askedBy === 'string' && answer.askedBy.trim() ? answer.askedBy : null };
        if (answer.code === 'LAYOUT_EXPORT_REQUEST_TAKEN') return { ok: false, reason: 'taken' };
        return { ok: false, reason: response.status === 404 || response.status === 409 ? 'over' : 'failed' };
      } catch {
        return { ok: false, reason: 'failed' };
      }
    },
    async finishExportRequest(id, requestId, claimToken, end) {
      try {
        const response = await fetchImpl(exportRequestUrl(id, requestId), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'finish', claimToken, ...end }),
          // Said as the studio is left, too: the browser sends it after the page is gone.
          keepalive: true,
        });
        if (response.ok) return 'finished';
        return response.status >= 400 && response.status < 500 && response.status !== 429 ? 'over' : 'failed';
      } catch {
        return 'failed';
      }
    },
    async version(id, options) {
      let response: Response;
      try {
        // A deadline, as the claim has: the follower asks one question at a time, so one that
        // never settled (a sleeping machine, a changed network) would end its following for good.
        response = await fetchImpl(`/api/layouts/${encodeURIComponent(id)}?view=version${options?.agent ? '&agent=1' : ''}`, {
          method: 'GET',
          signal: AbortSignal.timeout(CLAIM_TIMEOUT_MS),
        });
      } catch {
        return { ok: false, reason: 'failed' };
      }
      const answer = await readJsonResponse<{
        layout?: { docVersion?: unknown; changedBy?: unknown; changedAt?: unknown };
        exportRequest?: unknown;
        agentConnected?: unknown;
      }>(response);
      if (response.status === 401) return { ok: false, reason: 'signedOut' };
      if (!response.ok) return { ok: false, reason: response.status === 404 || response.status === 400 ? 'missing' : 'failed' };
      const docVersion = answer.layout?.docVersion;
      const changedBy = answer.layout?.changedBy;
      if (typeof docVersion !== 'number' || (changedBy !== 'user' && changedBy !== 'assistant' && changedBy !== 'agent')) {
        return { ok: false, reason: 'failed' };
      }
      const changedAt = typeof answer.layout?.changedAt === 'string' ? Date.parse(answer.layout.changedAt) : NaN;
      const exportRequest = exportRequestIn(answer.exportRequest);
      return {
        ok: true,
        docVersion,
        changedBy,
        ...(Number.isFinite(changedAt) ? { changedAt } : {}),
        ...(exportRequest ? { exportRequest } : {}),
        ...(typeof answer.agentConnected === 'boolean' ? { agentConnected: answer.agentConnected } : {}),
      };
    },
    async load(id) {
      let response: Response;
      try {
        response = await fetchImpl(`/api/layouts/${encodeURIComponent(id)}`, { method: 'GET', signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) });
      } catch {
        return { ok: false, reason: 'failed' };
      }
      const answer = await readJsonResponse<SavedBody>(response);
      if (!response.ok) return { ok: false, reason: response.status === 404 || response.status === 400 ? 'missing' : 'failed' };
      const layout = answer.layout;
      if (!layout || typeof layout.id !== 'string' || typeof layout.docVersion !== 'number' || !layout.doc || typeof layout.doc !== 'object') {
        return { ok: false, reason: 'failed' };
      }
      return {
        ok: true,
        id: layout.id,
        title: typeof layout.title === 'string' ? layout.title : '',
        docVersion: layout.docVersion,
        doc: layout.doc as LayoutDoc,
        ...(Array.isArray(layout.features) ? { features: layout.features.filter((name): name is string => typeof name === 'string') } : {}),
      };
    },
  };
}
