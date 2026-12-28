import { isValidElementHandle } from '@/lib/image-elements';
import { layoutGrammarForModel, type LayoutGrammar } from '../../ugc-mobile/lib/layout-reference/layout-reference';

/**
 * What each video model calls its reference clips and tracks in a prompt.
 *
 * A creator names a clip or a track with an @handle, as they name a picture. No provider knows
 * that handle: each reads its files by kind and place, or by role, in words of its own. So the
 * start writes the model's own name where the prompt mentions the handle, as it does for the
 * pictures of Kling 4.0 (kling-4-prompt.ts) and Muse (muse-prompt.ts).
 *
 * A clip's name is written in the grammar its layout lines use (`LAYOUT_GRAMMAR_BY_MODEL`), so a
 * model has one way of naming "Video 1". Sources: happywan.md and wan-3-0.md (Image1 / Video1 /
 * Audio1), Kie's wan/2-7-r2v page ("video 1"), MiniMax's own H3 reference guide (Video N and
 * Audio N, each kind numbered on its own), and the playbooks for Seedance and MAGI-2.
 */

/** Models that take reference tracks and no clip, which the layout list, one of clip models, leaves out. */
const TRACK_ONLY_GRAMMAR: Readonly<Record<string, LayoutGrammar>> = {
  'happywan-prime': 'joined',
  'seedance-2-5-flash': 'numbered',
};

/**
 * The name `modelId` reads its reference clip or track by, `place` counted from 1 among the files
 * of that kind; null for a model that is sent none. Kling 3.0 is one: its clips are named elements,
 * which it reads by their own @names.
 */
export function referenceMediaName(modelId: string, kind: 'video' | 'audio', place: number): string | null {
  const grammar = layoutGrammarForModel(modelId) ?? TRACK_ONLY_GRAMMAR[modelId] ?? null;
  switch (grammar) {
    case 'numbered':
    case 'controls':
      return `${kind === 'video' ? 'Video' : 'Audio'} ${place}`;
    case 'joined':
      return `${kind === 'video' ? 'Video' : 'Audio'}${place}`;
    case 'lowercase':
      // Wan 2.7's one track is no "audio 1": it is `reference_voice`, the voice its subject speaks in.
      return kind === 'video' ? `video ${place}` : 'the reference voice';
    case 'role':
      return kind === 'video' ? 'the reference video' : 'the reference audio';
    default:
      return null;
  }
}

/**
 * The words to write for each clip's and track's @handle in a prompt sent to `modelId`.
 *
 * `clips` and `tracks` are the handles in the order the provider is sent the files, a file without
 * one keeping its place, so a name always counts the files the model counts. `taken` are the
 * handles something else of the run answers to (its pictures): a mention of one means that, and a
 * handle two files share means the first.
 */
export function referenceMediaPromptNames(
  modelId: string,
  references: {
    clips: readonly (string | null | undefined)[];
    tracks: readonly (string | null | undefined)[];
    taken?: Iterable<string>;
  },
): Map<string, string> {
  const taken = new Set(references.taken ?? []);
  const names = new Map<string, string>();
  const add = (kind: 'video' | 'audio') => (handle: string | null | undefined, index: number) => {
    if (!handle || !isValidElementHandle(handle) || taken.has(handle) || names.has(handle)) return;
    const name = referenceMediaName(modelId, kind, index + 1);
    if (name) names.set(handle, name);
  };
  references.clips.forEach(add('video'));
  references.tracks.forEach(add('audio'));
  return names;
}
