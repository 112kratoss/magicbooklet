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
 * The clips a remix is answered with, as they come back, its run's layout marked among them. The
 * run kept no role, so it is read off the prompt it was sent with: one that still opens with
 * the app's own untouched lines was sent with its first clip as the layout. Each clip has its
 * `place` in the run, counted from 0 and null where the run does not say, and no `seed` where it
 * has no link to come back by. The mark goes on the clip in the run's first place and on no
 * other: an answer can leave clips out, and the one that moves up is not the blocking (2026-12-20
 * review, 2026-12-22 re-review).
 */
export function remixOriginalClips<Seed extends object>(
  clips: readonly { place: number | null; seed: Seed | null }[],
  prompt: string,
): Array<Seed & { role?: 'layout' | null }> {
  const sentWithLayout = readLayoutBlock(prompt) !== null;
  return clips.flatMap(({ place, seed }) => {
    if (!seed) return [];
    return [place === 0 && sentWithLayout ? { ...seed, role: 'layout' as const } : seed];
  });
}

/**
 * A remix form's clips and the prompt it takes from its original, once the original's clips
 * are in (`restoredClips`: `remixOriginalClips`, less the ones the form has no place for, so
 * the layout is among them only if it came back) beside the ones the creator added while it
 * loaded. The layout is the original's only on a form that takes the original's prompt, which
 * names it, and a clip the creator marked meanwhile is the layout instead; either way it
 * stands first. The prompt then opens with the lines for the form's model, as after a model
 * switch. With no layout among the clips, lines the app wrote come off the prompt: no clip of
 * the run is the blocking they describe. Lines the creator edited stay, always.
 */
export function remixLayoutOutcome<Clip extends LayoutRoleClip>(input: {
  /** The prompt the original run was sent with. */
  prompt: string;
  restoredClips: readonly Clip[];
  ownClips: readonly Clip[];
  /** The form shows the original's prompt, not words the creator typed while it loaded. */
  formTakesPrompt: boolean;
  /** The form's model, and whether its run carries reference clips. */
  modelId: string;
  carriesClips: boolean;
}): { clips: Clip[]; prompt: string } {
  const ownLayout = layoutClipOf(input.ownClips);
  const restored = ownLayout || !input.formTakesPrompt ? withoutLayoutClip(input.restoredClips) : [...input.restoredClips];
  const together = [...restored, ...input.ownClips];
  const layout = layoutClipOf(together);
  if (!layout) return { clips: together, prompt: withoutLayoutBlock(input.prompt) };
  return {
    clips: withLayoutClip(together, layout.id),
    prompt: layoutPromptOnModel(input.prompt, { hasLayoutClip: true, modelId: input.modelId, carriesClips: input.carriesClips }),
  };
}

/**
 * Whether the run's length is still the one the layout clip gave. The page says what the clip
 * last gave (`said`: null as its length where the creator has set their own). Where it does not,
 * as after a draft or a remix brought the marked clip back, the length follows the clip if it is
 * the one the clip gives on the model the form is on (2026-12-22 re-review).
 */
export function layoutLengthFollowed(input: {
  said: { clipId: string; duration: number | null } | null;
  clip: LayoutRoleClip;
  duration: number;
  /** The lengths the model the form is on offers a single shot. */
  lengths: readonly number[];
}): boolean {
  const given = input.said?.clipId === input.clip.id
    ? input.said.duration
    : layoutRunDuration(input.clip.durationSeconds, input.lengths)?.duration ?? null;
  return given === input.duration;
}

/**
 * The run's length after a model switch with a layout clip marked, and the line under the
 * clips, or null where the length is the form's own again and nothing is said. While the
 * length still follows the clip (`followed`: nobody set another since the mark), a model whose
 * run carries the clip and names it (`carried`) gets the clip's length fitted to the lengths
 * it offers, with its own line. A model that leaves the clip out keeps the form's length, and
 * the length goes on following the clip for the way back. A length the creator set by hand is
 * theirs on every model.
 */
export function layoutLengthOnSwitch(input: {
  followed: boolean;
  carried: boolean;
  clipSeconds: number | null | undefined;
  /** The lengths the model switched to offers a single shot, and its name. */
  lengths: readonly number[];
  modelName: string;
  /** The length the form's own fit gives on that model. */
  formDuration: number;
  /** The line the length had before the switch. */
  note: string;
}): { duration: number; note: string } | null {
  if (!input.followed) return null;
  if (!input.carried) return { duration: input.formDuration, note: input.note };
  const outcome = layoutLengthOutcome({ clipSeconds: input.clipSeconds, lengths: input.lengths, modelName: input.modelName });
  return { duration: outcome.duration ?? input.formDuration, note: outcome.note };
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
  input: {
    hasLayoutClip: boolean;
    modelId: string;
    carriesClips: boolean;
    /** Whether the clip is a film's, with cuts in it. Left out, untouched lines keep what they say. */
    film?: boolean;
  },
): string {
  if (!input.hasLayoutClip) return prompt;
  const grammar = input.carriesClips ? layoutGrammarForModel(input.modelId) : null;
  return grammar ? withLayoutBlock(prompt, grammar, input.film) : withoutLayoutBlock(prompt);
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
