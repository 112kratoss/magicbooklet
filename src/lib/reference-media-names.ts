import { isValidElementHandle } from '@/lib/image-elements';

/**
 * What each video model calls its reference clips and tracks in a prompt.
 *
 * A creator names a clip or a track with an @handle, as they name a picture. No provider knows
 * that handle: each reads its files by kind and place, or by role, in words of its own. So the
 * start writes the model's own name where the prompt mentions the handle, as it does for the
 * pictures of Kling 4.0 (kling-4-prompt.ts) and Muse (muse-prompt.ts).
 *
 * Each name is as the model's prompt-enhancer playbook writes attachments
 * (`src/lib/prompt-enhancer-playbooks.ts`). Sources: happywan.md and wan-3-0.md (Image1 / Video1 /
 * Audio1), Kie's wan/2-7-r2v page ("video 1"), MiniMax's own H3 reference guide (Video N and
 * Audio N, each kind numbered on its own), and the playbooks for Seedance and MAGI-2.
 */
type ReferenceGrammar =
  /** "Video 1": the Seedance family, MAGI-2 and MiniMax H3 name files by kind and place in the upload order. */
  | 'numbered'
  /** "Video1": Wan 3.0 and HappyWan read positional names with no space. */
  | 'joined'
  /** "video 1": Wan 2.7 addresses assets positionally in lower case. */
  | 'lowercase'
  /** By role, with no number: Gemini Omni takes one clip and refers to attachments by role. */
  | 'role';

/**
 * Every model that takes reference clips or tracks, with its grammar. Kling 3.0 Cinematic is not
 * here: its clips are named video elements. `reference-media-names.test.ts` fails for a model that
 * is missing.
 */
const REFERENCE_GRAMMAR_BY_MODEL: Readonly<Record<string, ReferenceGrammar>> = {
  'seedance-2': 'numbered',
  'seedance-2-fast': 'numbered',
  'seedance-2-mini': 'numbered',
  'seedance-2-5': 'numbered',
  // Takes tracks and no clip.
  'seedance-2-5-flash': 'numbered',
  // Seedance 2.5's request and prompt guide field for field (2026-12-22).
  'seedance-2-6': 'numbered',
  // Seedance 2.6's request with fewer references.
  'seedance-2-6-flash': 'numbered',
  'wan-3.0': 'joined',
  'wan-3.0-prime': 'joined',
  'happywan': 'joined',
  // Takes tracks and no clip.
  'happywan-prime': 'joined',
  'wan-2.7': 'lowercase',
  'minimax-h3': 'numbered',
  'gemini-omni-video': 'role',
  'gemini-omni-1.1-flash': 'role',
  // Each kind numbered on its own, "Video 1" and "Image 1", as Runware's guide to the model writes
  // them (docs/model-api-references/magi-2.md).
  'magi-2': 'numbered',
};

/**
 * The name `modelId` reads its reference clip or track by, `place` counted from 1 among the files
 * of that kind; null for a model that is sent none. Kling 3.0 is one: its clips are named elements,
 * which it reads by their own @names.
 */
export function referenceMediaName(modelId: string, kind: 'video' | 'audio', place: number): string | null {
  const grammar = Object.hasOwn(REFERENCE_GRAMMAR_BY_MODEL, modelId) ? REFERENCE_GRAMMAR_BY_MODEL[modelId] : null;
  switch (grammar) {
    case 'numbered':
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
