import { isRetiredGenerationModel, type GenerationModelKind } from '@/lib/generation-model-catalog';
import {
  IMAGE_MODELS,
  MOTION_MODELS,
  VIDEO_MODELS,
  type ImageModelId,
  type MotionModelId,
  type VideoModelId,
} from '@/lib/models';

/**
 * Reads which model a workflow request names, in the assistant's answer or the person's own words.
 * Every model on offer is read by its whole name or id, the longest first, so "Seedance 2 Mini"
 * is never Seedance 2, a far dearer model.
 */

type ModelIdOf = { video: VideoModelId; image: ImageModelId; motion: MotionModelId };
type NamedModel = { kind: GenerationModelKind; id: string; displayName: string };

/** What people call a model besides its own name, written as `plainWords` leaves it. */
const NICKNAMES: ReadonlyArray<readonly [name: string, kind: GenerationModelKind, id: string]> = [
  ['kling 3', 'video', 'kling-3.0-video'],
  ['kling 3 video', 'video', 'kling-3.0-video'],
  ['grok video', 'video', 'grok-imagine-video'],
  ['xai video', 'video', 'grok-imagine-video'],
  ['gpt image', 'image', 'gpt-image-2'],
  ['grok', 'image', 'grok-imagine-image'],
  ['grok imagine image', 'image', 'grok-imagine-image'],
  ['xai image', 'image', 'grok-imagine-image'],
  // Versions that several models share: the current one, and of two current ones the cheaper.
  ['gpt image 2.5', 'image', 'gpt-image-2.5-sunburst'],
  ['seedream 5', 'image', 'seedream-5-pro'],
  ['ltx 2.5', 'video', 'ltx-2.5-fast'],
];

/** Models a workflow can be built on: a retired one is offered nowhere and never read. */
const OFFERED: readonly NamedModel[] = ([['video', VIDEO_MODELS], ['image', IMAGE_MODELS], ['motion', MOTION_MODELS]] as const)
  .flatMap(([kind, models]) => (
    (Object.values(models) as Array<{ id: string; displayName: string }>).map(({ id, displayName }) => ({ kind, id, displayName }))
  ))
  .filter(({ id }) => !isRetiredGenerationModel(id));

/** Lower case, one space between words, and 2 for 2.0: "Seedance-2.0 (Mini)", "seedance-2-0-mini" and "seedance 2 mini" are one name. */
function plainWords(value: string): string {
  return value
    .toLowerCase()
    .replace(/\bchat[\s_-]?gpt\b/g, 'gpt')
    .replace(/\bversion\b/g, ' ')
    .replace(/[([](\w+)[)\]]/g, ' $1 ')
    .replace(/(?<=[a-z][_-]\d)[_-]0(?!\d)/g, '')
    .replace(/[_/\s-]+/g, ' ')
    .replace(/([a-z])\.(?=\d)/g, '$1 ')
    .replace(/(\d)\.0(?!\d|\.\d)/g, '$1')
    .trim();
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** An id as it is written, joined by dashes, dots or underscores: "seedance-2-5" is Seedance 2.5, and "Seedance 2 5" is not. The longest first. */
const IDS = [...OFFERED]
  .sort((left, right) => right.id.length - left.id.length)
  .map(({ id, displayName }) => ({
    displayName,
    pattern: new RegExp(`(?<![a-z0-9._-])${id.split(/[.-]/).join('[._-]')}(?![a-z0-9_-]|\\.\\d)`, 'g'),
  }));

/**
 * A name without its last word, where that leaves a version only this model has: "Kling 4.5" is
 * Kling 4.5 Preview, and "PixVerse V6" is a model of its own, not PixVerse V6 Max.
 */
const SHORT_NAMES = OFFERED.flatMap(({ kind, id, displayName }) => {
  const short = plainWords(displayName).split(' ').slice(0, -1).join(' ');
  const shared = OFFERED.some((other) => other.id !== id && `${plainWords(other.displayName)} `.startsWith(`${short} `));
  return /\d/.test(short) && !shared ? [[short, kind, id] as const] : [];
});

/** A name with its spaces optional ("nanobanana pro"), and not the start of a longer number ("Seedance 2" in "Seedance 2.5"). */
const NAMES = [
  ...OFFERED.map(({ kind, id, displayName }) => [plainWords(displayName), kind, id] as const),
  ...SHORT_NAMES,
  ...NICKNAMES,
].map(([name, kind, id]) => ({
  kind,
  id,
  length: name.length,
  pattern: new RegExp(`(?<![a-z0-9])${name.split(' ').map(literal).join('\\s?')}(?![a-z0-9]|\\.\\d)`, 'g'),
}));

/**
 * The model of `kind` that `value` names, the longest name when it holds several, or null when it
 * names none on offer. A longer name of another tool is taken out first: "Wan 2.7 Image" names no
 * video model.
 */
export function readNamedWorkflowModel<K extends GenerationModelKind>(value: unknown, kind: K): ModelIdOf[K] | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  let rest = plainWords(IDS.reduce((text, { pattern, displayName }) => text.replace(pattern, displayName), value.toLowerCase()));
  const longestFirst = [...NAMES].sort((left, right) => (
    right.length - left.length || Number(right.kind === kind) - Number(left.kind === kind)
  ));
  for (const name of longestFirst) {
    const without = rest.replace(name.pattern, ' | ');
    if (without === rest) continue;
    if (name.kind === kind) return name.id as ModelIdOf[K];
    rest = without;
  }
  return null;
}

/** Every model of `kind` on offer, as the assistant is told of them: "seedance-2-mini (Seedance 2 Mini), …". */
export function offeredWorkflowModels(kind: GenerationModelKind): string {
  return OFFERED.filter((model) => model.kind === kind).map(({ id, displayName }) => `${id} (${displayName})`).join(', ');
}
