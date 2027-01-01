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

/** An edit as it once was: put by while it was worked on, or by name. */
export interface VideoEditVersion {
  id: string;
  /** What its creator called it. Null: it was kept by itself. */
  title: string | null;
  summary: VideoEditSummary;
  /** When the edit was last changed before this was put by. */
  asOf: string;
}

/** A film saved to Studio: the creation it became. */
export interface SavedVideoEditFilm {
  id: string;
  /** The name its edit had, null while that is still the one it was given. */
  title: string | null;
}

export const VIDEO_EDIT_API_ERROR_CODES = [
  'EDIT_REQUEST_INVALID',
  'EDIT_NOT_FOUND',
  'EDIT_INVALID',
  'EDIT_TOO_LARGE',
  'EDIT_LIMIT_REACHED',
  'EDIT_VERSION_LIMIT_REACHED',
  'EDIT_VERSION_CONFLICT',
  'EDIT_FILM_REFUSED',
  'EDIT_FILM_BEING_SAVED',
  'EDIT_STORAGE_FAILED',
] as const;
export type VideoEditApiErrorCode = (typeof VIDEO_EDIT_API_ERROR_CODES)[number];
