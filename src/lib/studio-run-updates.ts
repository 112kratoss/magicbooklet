/**
 * What a template's run tells the person while it is made (owner, 2026-12-27: "logs like messages",
 * "not just for this but for all templates"). Every step the engine saves says what it did, and a writer
 * that takes minutes says how far it is. The words are the server's, so that new ones need no new app.
 *
 * They tell the person what is being done, never what the models were told: the brief stays ours.
 */

import type { AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import type { StudioUpdate } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/** The table holds the same number (`anime_studio_runs_updates_check`). */
export const STUDIO_UPDATES_KEPT = 60;
/** A part of a write that is begun again says again what it is doing: once is enough. */
const SAID_LATELY = 4;

/** A message before it has its time. */
type StudioStep = Omit<StudioUpdate, 'at'>;

/**
 * The list with one more message. A writer's own words, told as a plain text, are left out when they were
 * said just before; a step of the run is always told, since it happened again.
 */
export function withStudioUpdate(updates: readonly StudioUpdate[], said: string | StudioStep, nowMs: number): readonly StudioUpdate[] {
  const step = typeof said === 'string' ? { text: said } : said;
  if (typeof said === 'string' && updates.slice(-SAID_LATELY).some((update) => update.text === step.text)) return updates;
  return [...updates, { at: new Date(nowMs).toISOString(), ...step }].slice(-STUDIO_UPDATES_KEPT);
}

/** What a script tells of itself: its story in plain words, and what is said in it. */
export type StudioScriptTold = Readonly<{
  story: string;
  lines: ReadonlyArray<Readonly<{ speaker: string; words: string; /** The same in English, where it is said in another language. */ meaning?: string }>>;
  /** What the person gave that is said in it and the clip has no time for. */
  unsaid?: StudioScriptTold['lines'];
}>;

/** A picture or a clip a run made, and what it took. */
export type StudioMade = Readonly<{ generationId: string; credits: number; model: string | null; took: string | null }>;

/** The drawing a step is about: the one under way, or the next to be asked for (`StudioRecipe.drawings`). */
export type StudioDrawingTold = Readonly<{
  told: string;
  /** It was asked for before. */
  isAskedAgain: boolean;
  /** Its own shape, where it is not the film's. */
  aspectRatio?: string;
  /** How its try ended without it in this step: refused by the model or by our own check, or broken. */
  failed?: Readonly<{ by: 'model' | 'check' | 'break'; isLeftOut: boolean }>;
}>;

type StepRow = Pick<AnimeStudioRunRow, 'status' | 'write_try' | 'busy_since' | 'pending_rewrite' | 'duration_seconds'>
  & Partial<Pick<AnimeStudioRunRow, 'frame_try' | 'video_try' | 'unchecked_since'>>;

/** What a step says as it is saved, in order: nothing of one that changes nothing the person would know. */
export function studioSteps(
  row: StepRow,
  patch: Partial<AnimeStudioRunRow>,
  /** `drawing` is null once a template's drawings are all settled, and not given by a template that draws none. */
  made: Readonly<{ script?: StudioScriptTold; frame?: StudioMade; film?: StudioMade; drawing?: StudioDrawingTold | null }> = {},
): StudioStep[] {
  switch (patch.status) {
    case 'succeeded': return [withMade('Your clip is ready.', 'video', made.film)];
    // Why it ended is said on its own, in the template's words.
    case 'failed': return [];
    case 'needs_credits': return [{ text: 'Waiting for credits. Everything made so far is kept.' }];
    default:
  }
  if (patch.pending_rewrite) {
    const { refusal, refusedStep } = patch.pending_rewrite;
    const who = refusal === 'prompt_gate' ? 'Our own check' : `The ${refusedStep === 'frame' ? 'image' : 'video'} model`;
    return [{ text: `${who} turned this one down. We are changing the words and trying again.` }];
  }
  const said: StudioStep[] = [];
  if (patch.scene?.asTyped) {
    const changed = patch.scene.asTyped.changes.map(({ from, to }) => `“${from}” is now ${to ? `“${to}”` : 'left out'}`);
    said.push(row.pending_rewrite
      ? changed.length
        ? { text: 'We changed only the words that had to go.', details: [{ label: 'What changed', text: changed.join('\n') }] }
        : { text: 'No word of it had to go. We are sending it again as you wrote it.' }
      : { text: 'Your prompt is complete, so it goes to the video model exactly as you wrote it.' });
  } else if (patch.scene && !patch.scene.unfinished) {
    const details = scriptDetails(made.script);
    said.push({
      text: row.pending_rewrite ? 'The new words are ready.' : `The script is ready: “${patch.scene.title}”.`,
      ...(patch.writer_charge?.cost ? { credits: patch.writer_charge.cost } : {}),
      ...(details.length ? { details } : {}),
    });
  } else if (made.drawing && patch.drawings) {
    said.push(drawingStep(made.drawing, made.frame));
  } else if (patch.video_generation_id === null || patch.frame_generation_id === null) {
    // Sent again as it was: only one the service lost counts against the run's resends.
    const kind = patch.frame_generation_id === null ? 'image' : 'video';
    said.push({
      text: patch.resends_used === undefined
        ? `The ${kind} model turned this one down. We are sending it again as it is.`
        : `The ${kind} service lost this one. We are sending it again.`,
    });
  }
  if (patch.write_try !== undefined && patch.write_try > row.write_try) said.push({ text: 'The writer did not finish. We are asking again.' });
  if (row.status === 'drawing' && patch.status === 'filming' && made.drawing === undefined) said.push(withMade('The first frame is ready.', 'image', made.frame));
  if (patch.frame_generation_id && made.drawing) said.push({ text: made.drawing.isAskedAgain ? `Asking for ${made.drawing.told} again.` : `Drawing ${made.drawing.told}.` });
  else if (patch.frame_generation_id) said.push({ text: (row.frame_try ?? 0) > 1 ? 'Asking for the first frame again.' : 'Drawing the first frame.' });
  if (patch.video_generation_id) said.push({ text: (row.video_try ?? 0) > 1 ? 'Asking for the film again.' : `Filming all ${row.duration_seconds} seconds. This usually takes a few minutes.` });
  if (patch.busy_since && !row.busy_since) said.push({ text: 'The studio is busy. We are waiting for our turn.' });
  if (patch.unchecked_since && !row.unchecked_since) said.push({ text: 'Our check of the picture did not go through. We are trying it again.' });
  return said;
}

const WHAT_FAILED = { model: 'The image model turned down', check: 'Our own check turned down', break: 'The image service lost' } as const;

/** A drawing that is made, with the picture itself, or that was turned down or lost. */
function drawingStep({ told, aspectRatio, failed }: StudioDrawingTold, made: StudioMade | undefined): StudioStep {
  if (failed) return { text: `${WHAT_FAILED[failed.by]} ${told}${failed.isLeftOut ? ' again. We are going on without it.' : '. We are asking once more.'}` };
  if (!made) return { text: `${told[0].toUpperCase()}${told.slice(1)} is ready.` };
  const step = withMade(`${told[0].toUpperCase()}${told.slice(1)} is ready.`, 'image', made);
  return aspectRatio && step.media ? { ...step, media: { ...step.media, aspectRatio } } : step;
}

function withMade(text: string, kind: 'image' | 'video', made: StudioMade | undefined): StudioStep {
  if (!made) return { text };
  const details = [
    ...(made.model ? [{ label: 'Made with', text: made.model }] : []),
    ...(made.took ? [{ label: 'Took', text: made.took }] : []),
  ];
  return {
    text,
    ...(made.credits > 0 ? { credits: made.credits } : {}),
    ...(details.length ? { details } : {}),
    media: { kind, generationId: made.generationId, url: null },
  };
}

/** The story, and every line with what it means: the person hears it in a language they may not speak. */
function scriptDetails(script: StudioScriptTold | undefined): Array<{ label: string; text: string }> {
  if (!script) return [];
  const told = (all: StudioScriptTold['lines']) => all.map(({ speaker, words, meaning }) => (
    `${speaker}: ${words}${meaning && meaning.toLowerCase() !== words.toLowerCase() ? ` (${meaning})` : ''}`
  ));
  const [lines, unsaid] = [told(script.lines), told(script.unsaid ?? [])];
  return [
    ...(script.story.trim() ? [{ label: 'The story', text: script.story.trim() }] : []),
    ...(lines.length ? [{ label: 'What they say', text: lines.join('\n') }] : []),
    ...(unsaid.length ? [{ label: 'Not said, for time', text: unsaid.join('\n') }] : []),
  ];
}

/** What each part of a script says once the writer has got past it, by the field that comes after it. */
const SCRIPT_MILESTONES: ReadonlyArray<readonly [field: string, words: (soFar: string) => string]> = [
  ['step2Cast', () => 'The story is worked out.'],
  ['step3Look', () => 'The characters are set.'],
  ['step4Script', () => 'Planning the shots, one by one.'],
  ['step5Sound', shotsPlanned],
];

function shotsPlanned(soFar: string): string {
  const shots = soFar.slice(soFar.indexOf('"step4Script"'));
  const count = (pattern: RegExp) => (shots.match(pattern) ?? []).length;
  const [planned, lines] = [count(/"seconds"\s*:/g), count(/"words"\s*:\s*"[^"\s]/g)];
  return `${planned} ${planned === 1 ? 'shot' : 'shots'} planned${lines ? `, with ${lines} spoken ${lines === 1 ? 'line' : 'lines'}` : ''}.`;
}

/** Tells how far a script is from what has come of it so far (`DIRECTOR_SCHEMA`), each thing once. */
export function scriptProgress(tell: (words: string) => void): (soFar: string) => void {
  let next = 0;
  return (soFar) => {
    for (; next < SCRIPT_MILESTONES.length && soFar.includes(`"${SCRIPT_MILESTONES[next][0]}"`); next += 1) tell(SCRIPT_MILESTONES[next][1](soFar));
  };
}
