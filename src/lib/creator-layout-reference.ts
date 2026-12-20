import {
  LAYOUT_REFERENCE_WORDS,
  layoutDurationNote,
  layoutGrammarForModel,
  layoutRunDuration,
  readLayoutBlock,
  withLayoutBlock,
  withoutLayoutBlock,
} from '../../ugc-mobile/lib/layout-reference/layout-reference';

/**
 * What the web video creator does with a reference video marked as the run's layout
 * (2026-12-20): which clip holds the mark and where it stands, what the mark, its removal and a
 * model switch do to the prompt, and the run length the clip gives. The words and the rule
 * that tells the app's lines from the creator's are the shared module's
 * (`ugc-mobile/lib/layout-reference`); the page holds the state and draws it.
 *
 * The mark is the page's and the browser's saved clip's alone. The server is sent the clip
 * first and the prompt as the box holds it, and keeps no role.
 */

/** A reference clip as far as the layout role reads it. */
export type LayoutRoleClip = {
  id: string;
  /** Marked as the layout: at most one clip, and then the first. */
  role?: 'layout' | null;
  durationSeconds?: number | null;
};

/** The clip marked as the layout, if one is. */
export function layoutClipOf<Clip extends LayoutRoleClip>(clips: readonly Clip[]): Clip | null {
  return clips.find((clip) => clip.role === 'layout') ?? null;
}

/**
 * The clips with this one marked as the layout and first, where a model reads "Video 1"; any
 * other mark is taken off, and the rest keep their order. An id the list does not hold
 * changes nothing.
 */
export function withLayoutClip<Clip extends LayoutRoleClip>(clips: readonly Clip[], clipId: string): Clip[] {
  const marked = clips.find((clip) => clip.id === clipId);
  if (!marked) return [...clips];
  return [
    { ...marked, role: 'layout' as const },
    ...clips.filter((clip) => clip.id !== clipId).map((clip) => (clip.role ? { ...clip, role: null } : clip)),
  ];
}

/** The clips with no layout among them, each where it stands. */
export function withoutLayoutClip<Clip extends LayoutRoleClip>(clips: readonly Clip[]): Clip[] {
  return clips.map((clip) => (clip.role ? { ...clip, role: null } : clip));
}

/**
 * A remix's clips with its original's layout marked again. The run kept no role, so it is read
 * off the prompt it was sent with: one that still opens with the app's own untouched lines was
 * sent with its first clip as the layout. A prompt whose lines the creator edited marks nothing.
 */
export function withRestoredLayoutClip<Clip extends LayoutRoleClip>(clips: readonly Clip[], prompt: string): Clip[] {
  const [first] = clips;
  if (!first || layoutClipOf(clips) || !readLayoutBlock(prompt)) return [...clips];
  return withLayoutClip(clips, first.id);
}

/**
 * The prompt for a form on this model. With a layout clip the run carries, the model's lines
 * stand on top (rewritten from another model's, put back after a model that took no clip);
 * with a layout clip the run leaves out, lines the app wrote come off, since the run has no
 * first clip to name. A form with no layout clip keeps its prompt as it is, as do lines the
 * creator edited, always.
 */
export function layoutPromptOnModel(
  prompt: string,
  input: { hasLayoutClip: boolean; modelId: string; carriesClips: boolean },
): string {
  if (!input.hasLayoutClip) return prompt;
  const grammar = input.carriesClips ? layoutGrammarForModel(input.modelId) : null;
  return grammar ? withLayoutBlock(prompt, grammar) : withoutLayoutBlock(prompt);
}

/**
 * The run length a marked clip gives and the line that says so, or the line that says the
 * length was left alone because the clip's is unknown.
 */
export function layoutLengthOutcome(input: {
  clipSeconds: number | null | undefined;
  /** The lengths the model offers a single shot. */
  lengths: readonly number[];
  modelName: string;
}): { duration: number | null; note: string } {
  const fitted = layoutRunDuration(input.clipSeconds, input.lengths);
  if (!fitted) return { duration: null, note: LAYOUT_REFERENCE_WORDS.lengthUnread };
  return {
    duration: fitted.duration,
    note: layoutDurationNote({
      clipSeconds: input.clipSeconds as number,
      duration: fitted.duration,
      fit: fitted.fit,
      modelName: input.modelName,
    }),
  };
}
