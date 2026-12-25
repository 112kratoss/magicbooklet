import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { hasRoomToStage, stageServerBytes, type TryAgain } from '@/lib/agent-input-upload';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { LayoutClipStopped, makeLayoutClip, type MadeLayoutClip } from '@/lib/layout-clip-make';
import { updateLayoutExportRequest } from '@/lib/layout-export-request-service';
import { recordLayoutExport } from '@/lib/layout-export-service';
import { isLayoutRowId, readLayoutProject } from '@/lib/layout-project-service';
import { LAYOUT_EXPORT_REQUEST_LIMITS, type LayoutExportFailure } from '@/lib/layout-projects';
import { LAYOUT_SERVER_CLIP_LIMITS, areLayoutServerClipsDisabled } from '@/lib/layout-server-clip';

/**
 * Draws the clip of one request, the one this was woken for, and hands it over as an open studio
 * does: the request is claimed with a token made here, the claim is said again while the drawing
 * goes on, the files go where the creator's own exports go, and the request is finished with the
 * clip's record. It looks for no other request, so a call that names none does nothing.
 *
 * Never a half clip, and never silence: a drawing stopped at its time, or at a frame too heavy for
 * this server, ends the request there and then, with a word that says which shot is for a studio.
 */
export type LayoutClipDrawOutcome =
  | { outcome: 'drawn'; exportId: string; frames: number; bytes: number }
  /**
   * `busy`: this process is drawing another clip, and the request is left as it was for the next
   * wake. `lost`: the claim passed to somebody else, or the request ended, while it was drawn.
   */
  | { outcome: 'off' | 'busy' | 'not_found' | 'not_open' | 'layout_changed' | 'taken' | LayoutClipStopped['why'] }
  | { outcome: 'failed'; failure: LayoutExportFailure };

type RequestRow = { id: string; project_id: string; user_id: string; doc_version: number; shot_id: string; status: string };

type StoredClip = { ok: true; exportId: string } | { ok: false; failure: 'store_failed' | 'no_room'; error: unknown };

/** The pauses before a call that failed is made again: 15 seconds in all, well inside a claim's two minutes. */
const AGAIN_MS = [1_000, 4_000, 10_000] as const;
/** Where the route itself ends (its `maxDuration`), and any drawing with it. */
export const LAYOUT_DRAWING_ENDS_MS = 300_000;
/** Nothing is begun again past here. */
const LAST_TRY_MS = LAYOUT_DRAWING_ENDS_MS - 30_000;
/** A claim that could not be said again is said once more after this long, with the drawing going on. */
const RENEW_AGAIN_MS = 5_000;

/** A call that failed says nothing of the request. A refusal does. */
const isFault = (answer: { ok: boolean; status?: number }): boolean => !answer.ok && (answer.status ?? 500) >= 500;

/** The clip and its stills where the studio's go, and their record. */
export async function storeLayoutClip(
  serviceClient: SupabaseClient,
  row: Pick<RequestRow, 'project_id' | 'user_id' | 'doc_version' | 'shot_id'>,
  { plan, sceneId, clip, firstFrame, lastFrame }: MadeLayoutClip,
  again?: TryAgain,
): Promise<StoredClip> {
  const stage = (bytes: Buffer, kind: 'video' | 'image', contentType: string, fileName: string) =>
    stageServerBytes({ admin: serviceClient, userId: row.user_id, bytes, kind, contentType, fileName, again });
  const stagedClip = await stage(clip, 'video', 'video/mp4', 'layout.mp4');
  if (!stagedClip.ok) {
    return { ok: false, failure: stagedClip.code === 'UPLOAD_BYTES_LIMIT' ? 'no_room' : 'store_failed', error: `${stagedClip.code}: ${stagedClip.message}` };
  }
  // A record may hold no still: one that cannot be stored costs the still, never the clip.
  const still = async (bytes: Buffer, fileName: string): Promise<string | null> => {
    const staged = await stage(bytes, 'image', 'image/png', fileName);
    if (staged.ok) return staged.descriptor.storagePath;
    logBackendWarning('layout_clip_still_not_stored', { fileName, code: staged.code });
    return null;
  };
  const input = {
    docVersion: row.doc_version,
    sceneId,
    shotId: row.shot_id,
    durationS: plan.durationS,
    fps: plan.fps,
    aspect: plan.aspect,
    width: plan.width,
    height: plan.height,
    frameCount: plan.frameCount,
    clipPath: stagedClip.descriptor.storagePath,
    clipContentType: 'video/mp4',
    clipBytes: clip.length,
    firstFramePath: await still(firstFrame, 'layout-first.png'),
    lastFramePath: await still(lastFrame, 'layout-last.png'),
  };
  // A record that was made and whose answer was lost is answered again as the same one.
  const record = () => recordLayoutExport({ serviceClient, userId: row.user_id, projectId: row.project_id, input });
  const recorded = await (again ? again(record, isFault) : record());
  return recorded.ok ? { ok: true, exportId: recorded.body.export.id } : { ok: false, failure: 'store_failed', error: recorded.body };
}

type DrawInput = {
  serviceClient: SupabaseClient;
  requestId: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
  hasRoom?: typeof hasRoomToStage;
  makeClip?: typeof makeLayoutClip;
  store?: typeof storeLayoutClip;
};

/**
 * The clip this process is drawing. A drawing is one thread's work: two at once would each take twice as
 * long, and both be stopped. One past the route's end is over: it waits on a call that is never answered.
 */
let drawing: { began: number } | null = null;

export async function drawRequestedLayoutClip(input: DrawInput): Promise<LayoutClipDrawOutcome> {
  if (areLayoutServerClipsDisabled(input.env ?? process.env)) return { outcome: 'off' };
  if (!isLayoutRowId(input.requestId)) return { outcome: 'not_found' };
  const began = (input.now ?? Date.now)();
  if (drawing && began - drawing.began < LAYOUT_DRAWING_ENDS_MS) return { outcome: 'busy' };
  const mine = { began };
  drawing = mine;
  try {
    return await drawOne(input);
  } finally {
    if (drawing === mine) drawing = null;
  }
}

async function drawOne({
  serviceClient,
  requestId,
  now = Date.now,
  pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  hasRoom = hasRoomToStage,
  makeClip = makeLayoutClip,
  store = storeLayoutClip,
}: DrawInput): Promise<LayoutClipDrawOutcome> {
  const began = now();
  const read = await serviceClient
    .from('layout_export_requests')
    .select('id, project_id, user_id, doc_version, shot_id, status')
    .eq('id', requestId)
    .maybeSingle();
  if (read.error) throw read.error;
  const row = read.data as RequestRow | null;
  if (!row) return { outcome: 'not_found' };
  if (row.status !== 'pending') return { outcome: 'not_open' };

  const project = await readLayoutProject({ supabase: serviceClient, userId: row.user_id, projectId: row.project_id });
  if (!project.ok) {
    if (isFault(project)) throw new Error('The layout could not be read.');
    return { outcome: 'not_found' };
  }
  // The clip is of the version that was asked for. Whoever looks at the request next settles it.
  if (project.body.layout.docVersion !== row.doc_version) return { outcome: 'layout_changed' };

  const again: TryAgain = async (ask, failed) => {
    for (let tries = 0; ; tries++) {
      const answer = await ask();
      const wait = AGAIN_MS[tries];
      if (!failed(answer) || wait === undefined || now() - began + wait > LAST_TRY_MS) return answer;
      await pause(wait);
    }
  };
  const claimToken = randomUUID();
  const say = (input: Record<string, unknown>) =>
    updateLayoutExportRequest({ serviceClient, userId: row.user_id, projectId: row.project_id, requestId, input: { ...input, claimToken } });
  const end = async (failure: LayoutExportFailure): Promise<void> => {
    const ended = await again(() => say({ action: 'finish', failure }), isFault);
    if (!ended.ok) logBackendError('layout_clip_failure_not_said', { requestId, failure });
  };

  const claimed = await again(() => say({ action: 'claim' }), isFault);
  // Not taken by anybody: it is left open, and the next wake finds it.
  if (isFault(claimed)) throw new Error('The request could not be claimed.');
  if (!claimed.ok) return { outcome: 'taken' };
  let said = now();

  // Asked before the drawing, which is minutes, and not after it.
  if (!(await hasRoom(serviceClient, row.user_id))) {
    await end('no_room');
    return { outcome: 'failed', failure: 'no_room' };
  }

  const mayGoOn = async (): Promise<'yes' | LayoutClipStopped['why']> => {
    if (now() - began >= LAYOUT_SERVER_CLIP_LIMITS.stopMs) return 'out_of_time';
    if (now() - said >= LAYOUT_EXPORT_REQUEST_LIMITS.renewSeconds * 1000) {
      const renewed = await say({ action: 'claim' });
      if (!renewed.ok && !isFault(renewed)) return 'lost';
      said = renewed.ok ? now() : said + RENEW_AGAIN_MS;
    }
    return 'yes';
  };

  let made: MadeLayoutClip;
  try {
    made = await makeClip({ doc: project.body.layout.doc, shotId: row.shot_id, mayGoOn });
  } catch (error) {
    if (error instanceof LayoutClipStopped) {
      if (error.why !== 'lost') await end('too_long');
      return { outcome: error.why };
    }
    logBackendError('layout_clip_drawing_failed', { error, requestId });
    await end('export_failed');
    return { outcome: 'failed', failure: 'export_failed' };
  }

  // A fresh hold for the storing of it, which asks nobody. Where that cannot be said, the clip is
  // stored all the same: whether it is still wanted is the database's to say, when it is handed over.
  const kept = await again(() => say({ action: 'claim' }), isFault);
  if (!kept.ok && !isFault(kept)) return { outcome: 'lost' };
  let stored: StoredClip;
  try {
    stored = await store(serviceClient, row, made, again);
  } catch (error) {
    stored = { ok: false, failure: 'store_failed', error };
  }
  if (!stored.ok) {
    logBackendError('layout_clip_not_stored', { error: stored.error, requestId });
    await end(stored.failure);
    return { outcome: 'failed', failure: stored.failure };
  }
  const { exportId } = stored;
  const finished = await again(() => say({ action: 'finish', exportId }), isFault);
  if (!finished.ok) return { outcome: 'lost' };
  return { outcome: 'drawn', exportId, frames: made.plan.frameCount, bytes: made.clip.length };
}
