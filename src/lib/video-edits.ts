/**
 * A stored edit, as the browser and the server both speak of it: what `/api/edits` answers and the
 * codes of its refusals. No Node, DOM or server import.
 */
import type { VideoEditDoc, VideoEditSummary } from './video-edit-doc';

export interface VideoEditListItem {
  id: string;
  title: string;
  docVersion: number;
  summary: VideoEditSummary;
  createdAt: string;
  updatedAt: string;
}

export interface StoredVideoEdit extends VideoEditListItem {
  doc: VideoEditDoc;
}

export const VIDEO_EDIT_API_ERROR_CODES = [
  'EDIT_REQUEST_INVALID',
  'EDIT_NOT_FOUND',
  'EDIT_INVALID',
  'EDIT_TOO_LARGE',
  'EDIT_LIMIT_REACHED',
  'EDIT_VERSION_CONFLICT',
  'EDIT_STORAGE_FAILED',
] as const;
export type VideoEditApiErrorCode = (typeof VIDEO_EDIT_API_ERROR_CODES)[number];
