import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { stageServerBytes } from '@/lib/agent-input-upload';
import { logBackendError } from '@/lib/backend-logger';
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
 * Never a half clip. One stopped at its time, or at a frame too heavy for this server, is left
 * without a word: its hold lapses in two minutes and a studio can take the request while it is open.
 * One that failed is finished as failed, and the agent is told.
 */
export type LayoutClipDrawOutcome =
  | { outcome: 'drawn'; exportId: string; frames: number; bytes: number }
  /** `lost`: the claim passed to somebody else, or the request ended, while it was drawn. */
  | { outcome: 'off' | 'not_found' | 'not_open' | 'layout_changed' | 'taken' | LayoutClipStopped['why'] }
  | { outcome: 'failed'; failure: LayoutExportFailure };

type RequestRow = { id: string; project_id: string; user_id: string; doc_version: number; shot_id: string; status: string };

type StoredClip = { ok: true; exportId: string } | { ok: false; error: unknown };

/** The clip and its stills where the studio's go, and their record. */
async function storeClip(serviceClient: SupabaseClient, row: RequestRow, { plan, sceneId, clip, firstFrame, lastFrame }: MadeLayoutClip): Promise<StoredClip> {
  const paths: string[] = [];
  for (const [bytes, kind, contentType, fileName] of [
    [clip, 'video', 'video/mp4', 'layout.mp4'],
    [firstFrame, 'image', 'image/png', 'layout-first.png'],
    [lastFrame, 'image', 'image/png', 'layout-last.png'],
  ] as const) {
    const staged = await stageServerBytes({ admin: serviceClient, userId: row.user_id, bytes, kind, contentType, fileName });
    if (!staged.ok) return { ok: false, error: `${staged.code}: ${staged.message}` };
    paths.push(staged.descriptor.storagePath);
  }
  const recorded = await recordLayoutExport({
    serviceClient,
    userId: row.user_id,
    projectId: row.project_id,
    input: {
      docVersion: row.doc_version,
      sceneId,
      shotId: row.shot_id,
      durationS: plan.durationS,
      fps: plan.fps,
      aspect: plan.aspect,
      width: plan.width,
      height: plan.height,
      frameCount: plan.frameCount,
      clipPath: paths[0],
      clipContentType: 'video/mp4',
      clipBytes: clip.length,
      firstFramePath: paths[1],
      lastFramePath: paths[2],
    },
  });
  return recorded.ok ? { ok: true, exportId: recorded.body.export.id } : { ok: false, error: recorded.body };
}

export async function drawRequestedLayoutClip({
  serviceClient,
  requestId,
  env = process.env,
  now = Date.now,
  makeClip = makeLayoutClip,
  store = storeClip,
}: {
  serviceClient: SupabaseClient;
  requestId: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  makeClip?: typeof makeLayoutClip;
  store?: typeof storeClip;
}): Promise<LayoutClipDrawOutcome> {
  const began = now();
  if (areLayoutServerClipsDisabled(env)) return { outcome: 'off' };
  if (!isLayoutRowId(requestId)) return { outcome: 'not_found' };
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
  if (!project.ok) return { outcome: 'not_found' };
  // The clip is of the version that was asked for. Whoever looks at the request next settles it.
  if (project.body.layout.docVersion !== row.doc_version) return { outcome: 'layout_changed' };

  const claimToken = randomUUID();
  const say = (input: Record<string, unknown>) =>
    updateLayoutExportRequest({ serviceClient, userId: row.user_id, projectId: row.project_id, requestId, input: { ...input, claimToken } });
  const finish = async (failure: LayoutExportFailure): Promise<LayoutClipDrawOutcome> => {
    const finished = await say({ action: 'finish', failure });
    if (!finished.ok) logBackendError('layout_clip_failure_not_said', { requestId, failure });
    return { outcome: 'failed', failure };
  };

  const claimed = await say({ action: 'claim' });
  if (!claimed.ok) return { outcome: 'taken' };
  let held = now();
  const mayGoOn = async (): Promise<'yes' | LayoutClipStopped['why']> => {
    if (now() - began >= LAYOUT_SERVER_CLIP_LIMITS.stopMs) return 'out_of_time';
    if (now() - held >= LAYOUT_EXPORT_REQUEST_LIMITS.renewSeconds * 1000) {
      if (!(await say({ action: 'claim' })).ok) return 'lost';
      held = now();
    }
    return 'yes';
  };

  let made: MadeLayoutClip;
  try {
    made = await makeClip({ doc: project.body.layout.doc, shotId: row.shot_id, mayGoOn });
  } catch (error) {
    if (error instanceof LayoutClipStopped) return { outcome: error.why };
    logBackendError('layout_clip_drawing_failed', { error, requestId });
    return finish('export_failed');
  }

  // A fresh hold for the storing of it, which asks nobody.
  if (!(await say({ action: 'claim' })).ok) return { outcome: 'lost' };
  let stored: StoredClip;
  try {
    stored = await store(serviceClient, row, made);
  } catch (error) {
    stored = { ok: false, error };
  }
  if (!stored.ok) {
    logBackendError('layout_clip_not_stored', { error: stored.error, requestId });
    return finish('store_failed');
  }
  const finished = await say({ action: 'finish', exportId: stored.exportId });
  if (!finished.ok) return { outcome: 'lost' };
  return { outcome: 'drawn', exportId: stored.exportId, frames: made.plan.frameCount, bytes: made.clip.length };
}
