/**
 * A reference video used as the layout of a run (2026-12-20): a plain grey 3D blocking of the
 * shot, whose camera path, framing, positions and timing the model is asked to keep while the
 * look comes from the prompt and the reference pictures.
 *
 * What is here: which models take a layout and the grammar each names its clips by, the role
 * lines a creator's prompt opens with, how those lines are told apart from the creator's own
 * words, the run length a clip's length gives, and every word the creator reads about it.
 *
 * The lines are ordinary prompt text. The app owns them only while they are exactly what it
 * wrote: `readLayoutBlock` finds such a block at the top of a prompt, and nothing here changes
 * a prompt whose opening the creator has edited.
 *
 * The role itself is never sent: the server sees a first reference video and a prompt.
 *
 * Shared with the web by relative import: keep it free of React Native, Expo and Node
 * imports. The folder keeps its own self-contained tsconfig.json.
 */

/**
 * How a model's prompt names its first reference video, as its prompt-enhancer playbook writes
 * attachments (`src/lib/prompt-enhancer-playbooks.ts`).
 */
export type LayoutGrammar =
  /** "Video 1": the Seedance family and MAGI-2 name files by kind and place in the upload order. */
  | 'numbered'
  /** "Video1": Wan 3.0 and HappyWan read positional names with no space. */
  | 'joined'
  /** "video 1": Wan 2.7 addresses assets positionally in lower case. */
  | 'lowercase'
  /** One "controls" sentence per asset: MiniMax H3. */
  | 'controls'
  /** By role, with no number: Gemini Omni takes one clip and refers to attachments by role. */
  | 'role';

/**
 * Every model whose video creator has a plain reference-clip slot, with its grammar. Kling 3.0
 * Cinematic is not here: its clips are named video elements, a slot of their own.
 * `src/__tests__/layout-reference.test.ts` fails for a clip model that is missing.
 */
export const LAYOUT_GRAMMAR_BY_MODEL: Readonly<Record<string, LayoutGrammar>> = {
  'seedance-2': 'numbered',
  'seedance-2-fast': 'numbered',
  'seedance-2-mini': 'numbered',
  'seedance-2-5': 'numbered',
  // Seedance 2.5's request and prompt guide field for field (2026-12-22). Seedance 2.5 Flash
  // takes no clip, so it has no entry.
  'seedance-2-6': 'numbered',
  // Seedance 2.6's request with fewer references; it takes clips where 2.5 Flash is offered none.
  'seedance-2-6-flash': 'numbered',
  'wan-3.0': 'joined',
  'wan-3.0-prime': 'joined',
  'happywan': 'joined',
  'wan-2.7': 'lowercase',
  'minimax-h3': 'controls',
  'gemini-omni-video': 'role',
  'gemini-omni-1.1-flash': 'role',
  // Each kind numbered on its own, "Video 1" and "Image 1", as Runware's guide to the model writes
  // them (docs/model-api-references/magi-2.md).
  'magi-2': 'numbered',
};

/**
 * The models whose own documentation says a run follows a layout clip. A list here and not a
 * catalog field: it is a claim about published guidance, updated by hand from real results.
 * Seedance 2.6 is not on it (2026-12-22): its reference documents the clip field and says
 * nothing about following a blocking clip, so it gets the softer line until a source says more.
 */
export const LAYOUT_DOCUMENTED_MODEL_IDS: readonly string[] = ['seedance-2-5'];

const LAYOUT_GRAMMARS: readonly LayoutGrammar[] = ['numbered', 'joined', 'lowercase', 'controls', 'role'];

const WHAT_TO_LEAVE = 'Take no colour, material or lighting from';

const roleLines = (whatItIs: string, whatToKeep: string): Readonly<Record<LayoutGrammar, string>> => ({
  numbered: `Video 1 is the layout reference: ${whatItIs}. Follow its ${whatToKeep}. ${WHAT_TO_LEAVE} it.`,
  joined: `Video1 is the layout reference: ${whatItIs}. Follow its ${whatToKeep}. ${WHAT_TO_LEAVE} it.`,
  lowercase: `Use video 1 as the layout reference: ${whatItIs}. Follow its ${whatToKeep}. ${WHAT_TO_LEAVE} it.`,
  controls: `Video 1 controls the ${whatToKeep} only. It is ${whatItIs}: take no colour, material or lighting from Video 1.`,
  role: `The reference video is the layout: ${whatItIs}. Keep its ${whatToKeep}. ${WHAT_TO_LEAVE} it.`,
});

const LAYOUT_ROLE_LINES = roleLines('a plain grey 3D blocking of this shot', 'camera path, framing, positions and timing');
/** The same of a clip with cuts in it: the shots of a layout cut into one film. */
const LAYOUT_FILM_ROLE_LINES = roleLines('a plain grey 3D blocking of this film, cut from shot to shot', 'cuts, camera paths, framing, positions and timing');

/** The grammar a model's layout lines are written in, or null for a model that takes no clip. */
export function layoutGrammarForModel(modelId: string): LayoutGrammar | null {
  return Object.prototype.hasOwnProperty.call(LAYOUT_GRAMMAR_BY_MODEL, modelId) ? LAYOUT_GRAMMAR_BY_MODEL[modelId] : null;
}

/** Whether a reference video can be marked as the layout on this model. */
export function modelTakesLayout(modelId: string): boolean {
  return layoutGrammarForModel(modelId) !== null;
}

/** Whether the model's own documentation says it follows a layout clip. */
export function modelFollowsLayout(modelId: string): boolean {
  return LAYOUT_DOCUMENTED_MODEL_IDS.includes(modelId);
}

/** The role lines in one grammar: one paragraph, of a clip of one shot or, with `film`, of one with cuts in it. */
export function layoutRoleLines(grammar: LayoutGrammar, film = false): string {
  return (film ? LAYOUT_FILM_ROLE_LINES : LAYOUT_ROLE_LINES)[grammar];
}

/** What stands between the role lines and the creator's words. */
const BLOCK_GAP = '\n\n';

/**
 * The untouched layout block a prompt opens with, and the creator's words after it. Null when
 * the prompt opens with anything else: no lines, or lines the creator has changed.
 */
export function readLayoutBlock(prompt: string): { grammar: LayoutGrammar; film?: true; body: string } | null {
  const opening = prompt.trimStart();
  for (const grammar of LAYOUT_GRAMMARS) {
    for (const film of [false, true]) {
      const lines = layoutRoleLines(grammar, film);
      if (opening.startsWith(lines)) return { grammar, ...(film ? { film } : {}), body: opening.slice(lines.length).trimStart() };
    }
  }
  return null;
}

/**
 * Whether the prompt's first paragraph already tells the model which clip is the layout in the
 * creator's own words: a sentence that names the first clip and calls it a layout, or a grey 3D
 * blocking as MiniMax H3's lines do. Lines the creator edited read so, and are never doubled by
 * a fresh block on top.
 */
export function promptNamesLayoutClip(prompt: string): boolean {
  const [firstParagraph = ''] = prompt.trimStart().split(/\n\s*\n/);
  return firstParagraph.split(/(?<=[.!?])\s+/).some((sentence) => (
    /\blayout\b|\bgrey 3D blocking\b/i.test(sentence) && /\bvideo ?1\b|\breference video\b/i.test(sentence)
  ));
}

function blockOver(grammar: LayoutGrammar, film: boolean, body: string): string {
  // With nothing after them the lines still end their paragraph, so what is typed next is the
  // creator's own and the block above it stays the app's.
  return `${layoutRoleLines(grammar, film)}${BLOCK_GAP}${body}`;
}

/**
 * The prompt with the model's layout lines on top. An untouched block is rewritten in this
 * grammar; a prompt with none gets one; a prompt whose opening already names the layout clip
 * in the creator's words is returned as it is. `film` says whether the clip is a film's; left
 * out, an untouched block keeps what it says and a fresh one is of a shot.
 */
export function withLayoutBlock(prompt: string, grammar: LayoutGrammar, film?: boolean): string {
  const block = readLayoutBlock(prompt);
  const ofFilm = film ?? block?.film ?? false;
  if (block) return block.grammar === grammar && (block.film ?? false) === ofFilm ? prompt : blockOver(grammar, ofFilm, block.body);
  if (promptNamesLayoutClip(prompt)) return prompt;
  return blockOver(grammar, ofFilm, prompt.trimStart());
}

/** The prompt without an untouched layout block. Any other prompt is returned as it is. */
export function withoutLayoutBlock(prompt: string): string {
  const block = readLayoutBlock(prompt);
  return block ? block.body : prompt;
}

/**
 * The prompt as a rewrite of the creator's words should see it and give it back: an untouched
 * block is kept out of what is rewritten (`body`) and put back on top of the answer (`restore`).
 * With no such block both are the prompt and the answer themselves.
 */
export function layoutBlockAside(prompt: string): { body: string; restore: (rewritten: string) => string } {
  const block = readLayoutBlock(prompt);
  if (!block) return { body: prompt, restore: (rewritten) => rewritten };
  return { body: block.body, restore: (rewritten) => blockOver(block.grammar, block.film ?? false, rewritten.trimStart()) };
}

/** How a run's length follows from a layout clip's. */
export type LayoutDurationFit =
  /** The clip's own length is one the model offers. */
  | 'exact'
  /** The nearest length the model offers. */
  | 'rounded'
  /** The clip is shorter than the model's shortest run. */
  | 'shortest'
  /** The clip is longer than the model's longest run. */
  | 'longest';

/** Lengths within this of each other read as the same length. */
const SAME_LENGTH_SECONDS = 0.05;

/**
 * The run length a layout clip gives: the nearest of the lengths the model offers, the shorter
 * of two equally near. Null when the clip's length is unknown or the model offers none.
 */
export function layoutRunDuration(
  clipSeconds: number | null | undefined,
  allowed: readonly number[],
): { duration: number; fit: LayoutDurationFit } | null {
  if (clipSeconds == null || !Number.isFinite(clipSeconds) || clipSeconds <= 0) return null;
  const lengths = [...allowed].filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (lengths.length === 0) return null;
  const shortest = lengths[0];
  const longest = lengths[lengths.length - 1];
  const nearest = lengths.reduce((best, value) => (
    Math.abs(value - clipSeconds) < Math.abs(best - clipSeconds) ? value : best
  ));
  const gap = Math.abs(nearest - clipSeconds);
  if (gap < SAME_LENGTH_SECONDS) return { duration: nearest, fit: 'exact' };
  // Within half a second of an end it is a rounding; further out, the end itself is the reason.
  if (clipSeconds < shortest - 0.5) return { duration: shortest, fit: 'shortest' };
  if (clipSeconds > longest + 0.5) return { duration: longest, fit: 'longest' };
  return { duration: nearest, fit: 'rounded' };
}

/** A clip's length as the notes say it: "12.4s". */
function clipSecondsWords(seconds: number): string {
  return `${seconds.toFixed(1)}s`;
}

export const LAYOUT_REFERENCE_WORDS = {
  /** The chip on a reference video's tile. */
  mark: 'Use as layout',
  /** The chip on the marked tile. */
  unmark: 'Unmark layout',
  /** The pill on the marked tile's frame. */
  badge: 'Layout',
  /**
   * The chips' names for a screen reader, which hears no tile around them. Each opens with the
   * chip's own words, so a name spoken to a voice control is the one on screen.
   */
  markLabel: (clipName: string) => `Use as layout: ${clipName}`,
  unmarkLabel: (clipName: string) => `Unmark layout: ${clipName}`,
  /** Under the Enhance button while an untouched block is in the prompt. */
  enhanceHint: 'The layout lines stay as written. Enhance rewrites the rest.',
  /** The duration was left alone because the clip's length is unknown. */
  lengthUnread: 'The clip’s length could not be read, so the duration is unchanged.',
  helpButton: 'What is a layout clip?',
  helpBody:
    'A layout clip is a rough 3D blocking of your shot: grey stand-ins for the people, props and set, filmed with the camera move you want. '
    + 'The model keeps its camera, positions and timing, and takes the look from your prompt and reference images.',
  /** What makes a clip read as a layout and not as the look. */
  helpPoints: [
    'Plain and grey: no textures or colours.',
    'Evenly lit.',
    'No text or overlays.',
    'One continuous shot.',
    'As long as you want the result to be.',
  ],
} as const;

/**
 * What the creator is promised of a layout on this model: the plain promise for a model
 * documented to follow one, a softer line naming such a model for every other.
 */
export function layoutModelLine(model: { id: string; name: string }, documentedModelName: string): string {
  return modelFollowsLayout(model.id)
    ? `${model.name} follows a layout clip: its camera, positions and timing.`
    : `${model.name} may follow a layout only loosely. ${documentedModelName} is the model documented to follow one.`;
}

/** The line that says what the mark did to the run's length. */
export function layoutDurationNote(input: {
  clipSeconds: number;
  duration: number;
  fit: LayoutDurationFit;
  modelName: string;
}): string {
  const set = `Duration set to ${input.duration}s`;
  switch (input.fit) {
    case 'exact':
      return `${set}, the clip’s length.`;
    case 'rounded':
      return `${set}, the nearest to the clip’s ${clipSecondsWords(input.clipSeconds)}.`;
    case 'shortest':
      return `${set}: the clip is ${clipSecondsWords(input.clipSeconds)} and ${input.modelName}’s shortest run is ${input.duration}s.`;
    case 'longest':
      return `${set}: the clip is ${clipSecondsWords(input.clipSeconds)} and ${input.modelName}’s longest run is ${input.duration}s.`;
  }
}
