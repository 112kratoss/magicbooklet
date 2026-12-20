/**
 * A stored layout, as the browser and the server both speak of it (plan decision 7): the limits
 * the server holds a layout to, what `/api/layouts` answers, and the codes of its refusals.
 *
 * It runs on both sides, like the other layout modules: the studio shows a limit before the server
 * refuses it, and reads an answer with the server's own types. No Node, DOM or server import.
 */

import {
  LAYOUT_ASPECT_IDS,
  LAYOUT_FPS,
  LAYOUT_KIT_IDS,
  LAYOUT_LIMITS,
  isLayoutId,
  type LayoutDoc,
} from './layout-doc-limits';

export const LAYOUT_STORAGE_LIMITS = {
  /** Layouts one account may hold. */
  projectsPerAccount: 50,
  /** A document as compact JSON, in UTF-8 bytes. The heaviest scene the engine makes is under half of it. */
  docBytes: 4_000_000,
  /** A request body: a document and the little that travels with it. */
  requestBytes: 4_300_000,
  /** Revisions kept for a layout, and the bytes of documents they may hold together, counted from the newest. */
  revisionsKept: 50,
  revisionBytesKept: 32_000_000,
  /**
   * The creator's saves share a revision for this long, counted from the revision's first save.
   * The studio autosaves after every gesture, so without it the history would hold a few minutes;
   * with it 50 revisions are four hours of steady work. An assistant's or an agent's change is
   * always a revision of its own.
   */
  revisionCoalesceSeconds: 300,
  /** Exports kept for a layout. */
  exportsKept: 20,
  /** A staged upload's storage path. */
  storagePathLength: 1024,
  /** An exported clip. */
  clipBytes: 262_144_000,
  /** A clip's frame, either side. */
  frameSizeMin: 16,
  frameSizeMax: 4096,
} as const;

export const LAYOUT_EXPORT_CLIP_TYPES = ['video/mp4', 'video/webm'] as const;
export type LayoutExportClipType = (typeof LAYOUT_EXPORT_CLIP_TYPES)[number];

/** Who made a change to a layout. A browser's save is always `user`: the server sets it, never the request. */
export type LayoutRevisionActor = 'user' | 'assistant' | 'agent';
/** `create`: the layout as it was made. `save`: a change. `restore`: an older revision put back. */
export type LayoutRevisionKind = 'create' | 'save' | 'restore';

export interface LayoutDocSummary {
  scenes: number;
  shots: number;
  /** Everything placed in the scenes but their environment kits. */
  subjects: number;
}

export interface LayoutProjectListItem {
  id: string;
  title: string;
  docVersion: number;
  summary: LayoutDocSummary;
  createdAt: string;
  updatedAt: string;
}

export interface LayoutProject extends LayoutProjectListItem {
  doc: LayoutDoc;
}

/** A row of a layout's history. The document itself is read only by a restore. */
export interface LayoutRevisionEntry {
  id: string;
  actor: LayoutRevisionActor;
  kind: LayoutRevisionKind;
  title: string;
  /** The layout's version once this revision's latest save was written. */
  docVersion: number;
  /** 1, or more where the creator's saves were joined into this revision. */
  saveCount: number;
  summary: LayoutDocSummary;
  createdAt: string;
  updatedAt: string;
}

export interface LayoutExportRecord {
  id: string;
  projectId: string;
  /** The layout's version the clip was rendered from. */
  docVersion: number;
  sceneId: string;
  shotId: string;
  durationS: number;
  fps: number;
  aspect: string;
  width: number;
  height: number;
  frameCount: number;
  /** Staged uploads of the owner's, bucket first: `uploads/<user id>/…`. They expire as uploads do. */
  clipPath: string;
  clipContentType: LayoutExportClipType;
  clipBytes: number;
  firstFramePath: string | null;
  lastFramePath: string | null;
  createdAt: string;
  /**
   * False once the clip's staged upload is gone: reclaimed unused, or cleared after a run took its
   * copy. The record stays, and says which shot of which version to export again.
   */
  clipAvailable: boolean;
}

/** What a client sends to record an export. */
export interface LayoutExportInput {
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
  clipContentType: LayoutExportClipType;
  clipBytes: number;
  firstFramePath?: string | null;
  lastFramePath?: string | null;
}

export const LAYOUT_API_ERROR_CODES = [
  'LAYOUT_NOT_FOUND',
  'LAYOUT_REVISION_NOT_FOUND',
  /** The layout is at a newer version than the save named. The answer carries `docVersion`. */
  'LAYOUT_VERSION_CONFLICT',
  /** The document is not a layout. The answer carries `issues`, the validator's own. */
  'LAYOUT_INVALID',
  'LAYOUT_TOO_LARGE',
  'LAYOUT_LIMIT_REACHED',
  'LAYOUT_REQUEST_INVALID',
  'LAYOUT_EXPORT_INVALID',
  /** The export names a version the layout has not reached: save first. */
  'LAYOUT_EXPORT_VERSION_UNKNOWN',
  'LAYOUT_EXPORT_NOT_FOUND',
  /** The record is there and its clip is not. The answer carries `export`: offer to export that shot again. */
  'LAYOUT_EXPORT_CLIP_GONE',
  'RATE_LIMITED',
] as const;
export type LayoutApiErrorCode = (typeof LAYOUT_API_ERROR_CODES)[number];

export function summarizeLayoutDoc(doc: LayoutDoc): LayoutDocSummary {
  let shots = 0;
  let subjects = 0;
  for (const scene of doc.scenes) {
    shots += scene.shots.length;
    for (const entity of scene.entities) if (!LAYOUT_KIT_IDS.has(entity.assetId)) subjects++;
  }
  return { scenes: doc.scenes.length, shots, subjects };
}

/** The UTF-8 length of a text, counted without an encoder so it runs anywhere. */
export function layoutUtf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      // A surrogate pair is one character of four bytes.
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

/** A document's size as the server counts it: compact JSON, in UTF-8 bytes. */
export function layoutDocBytes(doc: unknown): number {
  return layoutUtf8Bytes(JSON.stringify(doc) ?? '');
}

const isInteger = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/**
 * An export's description, checked field by field. It says nothing of who owns the paths or of
 * the layout's version: the server checks those (layout-export-service.ts).
 */
export function readLayoutExportInput(
  value: unknown,
): { ok: true; input: LayoutExportInput } | { ok: false; field: string } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, field: 'body' };
  const body = value as Record<string, unknown>;
  const path = (candidate: unknown): candidate is string =>
    typeof candidate === 'string' && candidate.length >= 3 && candidate.length <= LAYOUT_STORAGE_LIMITS.storagePathLength;
  const optionalPath = (candidate: unknown): candidate is string | null | undefined =>
    candidate === undefined || candidate === null || path(candidate);

  if (!isInteger(body.docVersion, 1, 2 ** 31 - 1)) return { ok: false, field: 'docVersion' };
  if (!isLayoutId(body.sceneId)) return { ok: false, field: 'sceneId' };
  if (!isLayoutId(body.shotId)) return { ok: false, field: 'shotId' };
  if (
    typeof body.durationS !== 'number' ||
    !(body.durationS >= LAYOUT_LIMITS.shotDurationMinS && body.durationS <= LAYOUT_LIMITS.shotDurationMaxS)
  ) {
    return { ok: false, field: 'durationS' };
  }
  if (!(LAYOUT_FPS as readonly unknown[]).includes(body.fps)) return { ok: false, field: 'fps' };
  if (!(LAYOUT_ASPECT_IDS as readonly unknown[]).includes(body.aspect)) return { ok: false, field: 'aspect' };
  const { frameSizeMin, frameSizeMax } = LAYOUT_STORAGE_LIMITS;
  if (!isInteger(body.width, frameSizeMin, frameSizeMax)) return { ok: false, field: 'width' };
  if (!isInteger(body.height, frameSizeMin, frameSizeMax)) return { ok: false, field: 'height' };
  const mostFrames = LAYOUT_LIMITS.shotDurationMaxS * Math.max(...LAYOUT_FPS) + 1;
  if (!isInteger(body.frameCount, 1, mostFrames)) return { ok: false, field: 'frameCount' };
  if (!path(body.clipPath)) return { ok: false, field: 'clipPath' };
  if (!(LAYOUT_EXPORT_CLIP_TYPES as readonly unknown[]).includes(body.clipContentType)) {
    return { ok: false, field: 'clipContentType' };
  }
  if (!isInteger(body.clipBytes, 1, LAYOUT_STORAGE_LIMITS.clipBytes)) return { ok: false, field: 'clipBytes' };
  if (!optionalPath(body.firstFramePath)) return { ok: false, field: 'firstFramePath' };
  if (!optionalPath(body.lastFramePath)) return { ok: false, field: 'lastFramePath' };

  return {
    ok: true,
    input: {
      docVersion: body.docVersion,
      sceneId: body.sceneId,
      shotId: body.shotId,
      // Stored to the millisecond, as the table holds it.
      durationS: Math.round(body.durationS * 1000) / 1000,
      fps: body.fps as number,
      aspect: body.aspect as string,
      width: body.width,
      height: body.height,
      frameCount: body.frameCount,
      clipPath: body.clipPath,
      clipContentType: body.clipContentType as LayoutExportClipType,
      clipBytes: body.clipBytes,
      firstFramePath: body.firstFramePath ?? null,
      lastFramePath: body.lastFramePath ?? null,
    },
  };
}
