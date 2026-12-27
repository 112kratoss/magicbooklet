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
