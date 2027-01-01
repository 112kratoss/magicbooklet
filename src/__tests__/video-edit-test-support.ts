import { createVideoEditDoc, type VideoEditDoc } from '@/lib/video-edit-doc';
import { addShots, type NewVisual, type VideoEditChange } from '@/lib/video-edit-ops';

/** A creation id that reads as its number, for tests. */
export const creationId = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const clip = (n: number, seconds = 5): NewVisual => ({ media: 'clip', source: { kind: 'creation', id: creationId(n) }, seconds });
export const picture = (n: number, seconds = 4): NewVisual => ({ media: 'picture', source: { kind: 'creation', id: creationId(n) }, seconds });
export const ownFile = (n: number, type = 'video/mp4', seconds = 5): NewVisual => ({
  media: type.startsWith('image/') ? 'picture' : 'clip',
  source: { kind: 'file', id: creationId(n), name: `file ${n}`, type, bytes: 1000 + n },
  seconds,
});

/** The document a change made; a refusal fails the test. */
export function made(change: VideoEditChange): VideoEditDoc {
  if (!change.ok) throw new Error(`refused: ${change.why}`);
  return change.doc;
}

/** An edit of clips of these lengths, numbered from 1. */
export const editOf = (...seconds: number[]): VideoEditDoc => made(addShots(createVideoEditDoc('Rooftop chase'), seconds.map((length, index) => clip(index + 1, length))));

/** An edit as it comes back from the database: other objects, with their keys in an order of jsonb's own. */
export function fromDatabase(doc: VideoEditDoc): VideoEditDoc {
  const ordered = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(ordered);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([key, held]) => [key, ordered(held)]));
  };
  return ordered(JSON.parse(JSON.stringify(doc))) as VideoEditDoc;
}
