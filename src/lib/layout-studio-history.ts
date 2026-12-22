// Undo and redo for Layout Studio, as whole operation batches. Pure.
//
// An entry is one committed batch: the document before it and the document after it. Documents are
// never changed in place, so entries hold references and neighbouring entries share them: a history
// of a hundred edits is a hundred and one documents, most of whose weight is shared with nothing
// but each other. Undo hands back `before`; redo hands back `after`.
import type { LayoutDoc } from './layout-doc-limits';

/** Which shot of a layout is open. */
export interface LayoutPlace {
  sceneId: string | null;
  shotId: string | null;
}

/** What a studio shows of a layout beside its document. */
export interface LayoutOpened extends LayoutPlace {
  title: string;
}

export interface LayoutHistoryEntry {
  /** What the batch did, as a creator would say it: "Moved AMARA". */
  label: string;
  before: LayoutDoc;
  after: LayoutDoc;
  /**
   * Set where the step may have changed more than the document: one an agent made can take the
   * open shot away or give the layout another title. No edit made in the studio does either.
   */
  opened?: { before: LayoutOpened; after: LayoutOpened };
}

/** The place asked for, where a document has it: else the same scene's first shot, else the first scene's. */
export function layoutPlaceIn(doc: LayoutDoc, place: LayoutPlace): LayoutPlace {
  const scene = doc.scenes.find((candidate) => candidate.id === place.sceneId) ?? doc.scenes[0];
  const shot = scene?.shots.find((candidate) => candidate.id === place.shotId) ?? scene?.shots[0];
  return { sceneId: scene?.id ?? null, shotId: shot?.id ?? null };
}

export interface LayoutHistory {
  past: readonly LayoutHistoryEntry[];
  future: readonly LayoutHistoryEntry[];
}

export const LAYOUT_HISTORY_LIMIT = 100;

export const EMPTY_LAYOUT_HISTORY: LayoutHistory = { past: [], future: [] };

/** A new batch: it joins the past, the oldest entry falls off past the limit, and redo is gone. */
export function recordLayoutEdit(history: LayoutHistory, entry: LayoutHistoryEntry): LayoutHistory {
  return { past: [...history.past, entry].slice(-LAYOUT_HISTORY_LIMIT), future: [] };
}

/**
 * The newest entry, replaced: a control dragged through many values is one edit, from the document
 * before the first value to the document after the last.
 */
export function amendLayoutEdit(history: LayoutHistory, after: LayoutDoc, label: string): LayoutHistory {
  const last = history.past[history.past.length - 1];
  if (!last) return history;
  return { past: [...history.past.slice(0, -1), { ...last, after, label }], future: [] };
}

export function undoLayoutEdit(history: LayoutHistory): { history: LayoutHistory; entry: LayoutHistoryEntry } | null {
  const entry = history.past[history.past.length - 1];
  if (!entry) return null;
  return { history: { past: history.past.slice(0, -1), future: [entry, ...history.future] }, entry };
}

export function redoLayoutEdit(history: LayoutHistory): { history: LayoutHistory; entry: LayoutHistoryEntry } | null {
  const entry = history.future[0];
  if (!entry) return null;
  return { history: { past: [...history.past, entry], future: history.future.slice(1) }, entry };
}
