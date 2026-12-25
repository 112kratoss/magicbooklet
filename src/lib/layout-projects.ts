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
  /**
   * A document as the database holds it (`layoutDocBytes`: the bytes of its jsonb text, a little
   * over its compact JSON). The heaviest scene the engine stages, thirty dancers through sixty
   * seconds, is 1.2 MB of it, so a layout may hold two such scenes; a layout of thirty people with
   * five marks each is 27 KB.
   */
  docBytes: 2_500_000,
  /**
   * A request body: a document and the little that travels with it. A compact body is no larger
   * than its document stored, so one over this holds no document under the cap.
   */
  requestBytes: 2_600_000,
  /** Revisions kept for a layout, and the bytes of documents they may hold together, counted from the newest. */
  revisionsKept: 50,
  revisionBytesKept: 32_000_000,
  /**
   * The documents of an account's layouts and of their histories, together, in the same bytes.
   * Fifty ordinary layouts with every revision kept are 70 MB of it, and one layout at the cap
   * with a full history is a third. Over it an account loses its oldest revisions, across its
   * layouts, but of each layout never the newest, nor the newest the creator made. A write is
   * refused (`LAYOUT_STORAGE_FULL`) only when the documents with those would not fit: twenty
   * layouts at the cap do, or thirteen where somebody else than the creator changed each last.
   */
  accountBytes: 100_000_000,
  /**
   * The creator's saves share a revision for this long, counted from the revision's first save.
   * The studio autosaves after every gesture, so without it the history would hold a few minutes;
   * with it 50 revisions are four hours of steady work.
   */
  revisionCoalesceSeconds: 300,
  /**
   * The same for one agent's edits, which come a few a minute: joined to each other, and not to
   * another agent's where the audit shows one at work (mcp-layout-tools.ts). It slows an agent to
   * a revision a minute. The creator's newest own revision is kept however many follow it (the
   * pruning's rule, 20261222082658); their older ones are not, and an agent that edits for fifty
   * minutes leaves only that one. The assistant's change is always a revision of its own.
   */
  agentCoalesceSeconds: 60,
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

/**
 * Clips an agent asks for (`layout_export_requests`), which this server or an open studio draws. The times are the
 * migration's own (`layout-export-requests-migration.test.ts` holds them together).
 */
export const LAYOUT_EXPORT_REQUEST_LIMITS = {
  /** Requests an account's agents may make in a UTC day, all together. */
  perDay: 20,
  /** Requests kept for an account. No fewer than a day's: what is pruned is not counted. */
  kept: 50,
  /** How long a request waits for a studio to take it. */
  openSeconds: 600,
  /** How long a studio holds one without saying it is still at it, and how often it says so. */
  leaseSeconds: 120,
  renewSeconds: 45,
} as const;

/**
 * Why there is no clip, in the words whoever was to draw it may send. `stopped`: the person stopped it.
 * `editor_gone`: the studio was left with the clip half made; the database says the same of one it
 * stops hearing from. `layout_changed`: the creator changed the layout before it was drawn; the
 * database says so of a request no studio had taken. `editor_busy`: they never let go of what they
 * were doing in it. And two that are this server's: `too_long`, more than it draws in one clip, and
 * `no_room`, nowhere to store it.
 */
export const LAYOUT_EXPORT_FAILURES = [
  'stopped', 'unsupported', 'export_failed', 'store_failed', 'editor_gone', 'layout_changed', 'editor_busy', 'too_long', 'no_room',
] as const;
export type LayoutExportFailure = (typeof LAYOUT_EXPORT_FAILURES)[number];

export type LayoutExportRequestStatus = 'pending' | 'claimed' | 'done' | 'failed' | 'expired';

/** What a studio needs of a request to draw it: which shot, of which version. */
export interface LayoutExportRequestNotice {
  id: string;
  docVersion: number;
  sceneId: string;
  shotId: string;
}

export interface LayoutExportRequestRecord extends LayoutExportRequestNotice {
  projectId: string;
  status: LayoutExportRequestStatus;
  /** Set when it failed or expired: a studio's word, or `layout_changed`, `no_editor`, `editor_gone`. */
  errorCode: string | null;
  /** The clip's record, once done; null again when that record was pruned. */
  exportId: string | null;
  /** Whether anybody ever took it to draw: one who did and was not heard of again leaves it open. */
  taken: boolean;
  createdAt: string;
  expiresAt: string;
}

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
  /** The features the document uses, by name, in an answer to a page (layout-features.ts). Never stored. */
  features?: string[];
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
   * copy. The record stays, and says which shot to export again from the layout as it is now
   * (the version it names may no longer be in the history).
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
  /** The account's layouts fill their storage: delete a layout to save this one. */
  'LAYOUT_STORAGE_FULL',
  'LAYOUT_LIMIT_REACHED',
  'LAYOUT_REQUEST_INVALID',
  'LAYOUT_EXPORT_INVALID',
  /** The export names a version the layout has not reached: save first. */
  'LAYOUT_EXPORT_VERSION_UNKNOWN',
  'LAYOUT_EXPORT_NOT_FOUND',
  /** The record is there and its clip is not. The answer carries `export`: offer to export that shot again. */
  'LAYOUT_EXPORT_CLIP_GONE',
  /** The clip is already recorded as an export of another layout. A clip has one record. */
  'LAYOUT_EXPORT_CLIP_IN_USE',
  'LAYOUT_EXPORT_REQUEST_NOT_FOUND',
  /** Another open studio is drawing it, or this server is. */
  'LAYOUT_EXPORT_REQUEST_TAKEN',
  /** It is over: done, failed, or past its time. */
  'LAYOUT_EXPORT_REQUEST_SETTLED',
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

/**
 * How many characters Postgres writes a number in. It stores a JSON number exactly and prints it
 * with no exponent, so a number is as long as its digits and the zeros that place them:
 * `5e-324` is six characters of JSON and 326 of jsonb.
 */
function storedNumberLength(value: number): number {
  if (!Number.isFinite(value)) return 4; // JSON has no such number: it is written `null`.
  const text = JSON.stringify(value);
  const at = text.indexOf('e');
  if (at < 0) return text.length;
  const exponent = Number(text.slice(at + 1));
  const sign = text.startsWith('-') ? 1 : 0;
  const digits = at - sign - (text.lastIndexOf('.', at) < 0 ? 0 : 1);
  // 1.5e-7 is 0.00000015: "0.", the zeros before the digits, the digits.
  if (exponent < 0) return sign + 2 + (-exponent - 1) + digits;
  // 1.5e+21 is 1500000000000000000000: the digits, then zeros up to the decimal point.
  const whole = exponent + 1;
  return sign + (digits <= whole ? whole : digits + 1);
}

/**
 * How deep a document may nest. A layout's deepest value, a point on the way to a mark, is about
 * ten levels down; the count below follows whatever it is given, before the validator has seen
 * it, so without a limit its depth, and the server's stack, were the sender's to choose.
 */
export const LAYOUT_DOC_MAX_DEPTH = 32;

/** The document nests deeper than any layout does: it is not one. */
export class LayoutDocTooDeepError extends Error {
  constructor() {
    super(`a layout document nests at most ${LAYOUT_DOC_MAX_DEPTH} levels deep`);
  }
}

function storedBytes(value: unknown, depth = 0): number {
  if (value === null || value === undefined) return 4;
  switch (typeof value) {
    case 'number':
      return storedNumberLength(value);
    case 'boolean':
      return value ? 4 : 5;
    case 'string':
      return layoutUtf8Bytes(JSON.stringify(value));
    case 'object':
      break;
    default:
      return 4; // What JSON cannot say (a function, a symbol) it writes `null` in a list.
  }
  if (depth >= LAYOUT_DOC_MAX_DEPTH) throw new LayoutDocTooDeepError();
  let bytes = 2;
  let members = 0;
  if (Array.isArray(value)) {
    for (const item of value) {
      bytes += storedBytes(item, depth + 1);
      members++;
    }
  } else {
    for (const [key, member] of Object.entries(value as Record<string, unknown>)) {
      // JSON leaves a member out when its value is one it cannot say.
      if (member === undefined || typeof member === 'function' || typeof member === 'symbol') continue;
      bytes += layoutUtf8Bytes(JSON.stringify(key)) + 2 + storedBytes(member, depth + 1);
      members++;
    }
  }
  return bytes + (members > 1 ? 2 * (members - 1) : 0);
}

/**
 * A document's size as the database holds it: the UTF-8 bytes of its `jsonb` text
 * (`octet_length(doc::text)`, which the tables record as `doc_bytes`). That text is wider than
 * compact JSON, a space after every `:` and `,`, and a number is written with no exponent, so a
 * document of very small numbers is far larger stored than sent. The server's cap, the tables'
 * checks and the history's byte budgets all count this one measure; the migration's pgTAP file
 * holds this function to Postgres on a document of the hard cases. Throws `LayoutDocTooDeepError`
 * for a value nested deeper than a layout can be.
 */
export function layoutDocBytes(doc: unknown): number {
  return storedBytes(doc);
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
