import {
  buildGenerationModelCatalog,
  type GenerationModelCatalog,
  type GenerationModelDescriptor,
  type GenerationModelKind,
} from './generation-model-catalog';
import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS } from './models';
import { MORE_MODELS_FROM, OLDER_MODELS_FROM } from '../../ugc-mobile/lib/model-list-sections/model-list-sections';

/**
 * The model lists as people see them (owner, 2026-12-25): which models are recommended, which
 * ones a newer model replaced, the one word beside a name and the line under it. Edit the lists
 * here and ship them as a catalog release (docs/generation-model-catalog-operations.md, "The
 * model lists"): every installed app and the website follow the published order, words and lines.
 *
 * The rules, held by src/__tests__/model-list-order.test.ts:
 * - Every offered model is in its tool's lists once, and the tool's default model comes first.
 * - `recommended` is the owner's picks in the owner's order. `more` and `older` are newest first,
 *   by the models' order in `src/lib/models.ts`, whatever order they are written in here.
 * - "New" is on four models at most, over all tools: What's new shows four. An app without the
 *   update that reads this order takes the highest place as the newest model, so with a fifth it
 *   would leave out the newest.
 * - Price, balance and usage never decide the order.
 *
 * These lie over the code catalog where it is published or served, never inside
 * `buildGenerationModelCatalog`: the older releases' tests compare their entries with that build.
 */

type ListedModel = {
  id: string;
  /** The word beside the name: what to pick it for, or New. */
  word?: string;
  /** One short line under the name. */
  line: string;
};

type ModelList = {
  recommended: readonly ListedModel[];
  more: readonly ListedModel[];
  /** Each older version, and the model that is its newer one. */
  older: ReadonlyArray<readonly [id: string, newerId: string]>;
};

export const MODEL_LISTS: Record<GenerationModelKind, ModelList> = {
  video: {
    recommended: [
      { id: 'seedance-2-mini', word: 'Start here', line: 'Quick clips at a low price' },
      { id: 'kling-4.5-preview', word: 'Anime', line: 'Sound built in, up to 45 s' },
      { id: 'happywan', word: 'Live action', line: 'Long takes, up to 45 s' },
      { id: 'seedance-2-5', word: 'Live action', line: 'Up to 30 s and 4K' },
      { id: 'gemini-omni-1.2-flash', word: 'With sound', line: '3 to 15 s, up to 4K' },
      { id: 'pixverse-v7', word: 'Up to 60 s', line: 'Longest clips, up to 2K' },
    ],
    more: [
      { id: 'magi-2', word: 'New', line: '1080p, 4 to 30 s' },
      { id: 'seedance-2-6-flash', word: 'New', line: 'Faster, lower-cost 2.6' },
      { id: 'seedance-2-5-flash', line: 'Faster, lower-cost 2.5' },
      { id: 'seedance-2-6', line: 'Top Seedance, up to 4K' },
      { id: 'muse-video-2.0', line: 'Sound built in, up to 30 s' },
      { id: 'ltx-2.5-pro', line: 'Finer detail, sound and dialogue' },
      { id: 'ltx-2.5-fast', line: 'Sound and dialogue, up to 20 s' },
      { id: 'happywan-prime', line: 'Higher-quality HappyWan, up to 4K' },
      { id: 'kling-4.0-flash', line: 'Faster, lower-cost Kling 4.0' },
      { id: 'vidu-q4', line: 'Up to 15 reference pictures, up to 4K' },
      { id: 'kling-4.0', line: 'Sound built in, up to 30 s and 4K' },
      { id: 'grok-imagine-video-1.5', line: 'Short clips, 1 to 15 s' },
      { id: 'wan-3.0-prime', line: 'Faster Wan 3.0, up to 30 s' },
      { id: 'wan-3.0', line: 'Frames or references, up to 30 s' },
      { id: 'minimax-h3', line: 'Frames or references, up to 2K' },
      { id: 'kling-o3', line: 'Named subjects, several shots, up to 4K' },
      { id: 'veo-3.1', line: '8 s clips with sound, up to 4K' },
      { id: 'gemini-omni-video', line: 'Prepared voices and characters, up to 4K' },
      { id: 'happyhorse-1.1', line: 'Up to 9 reference pictures, up to 1080p' },
    ],
    older: [
      ['pixverse-v6-max', 'pixverse-v7'],
      ['pixverse-v6', 'pixverse-v7'],
      ['gemini-omni-1.1-flash', 'gemini-omni-1.2-flash'],
      ['grok-imagine-video', 'grok-imagine-video-1.5'],
      ['hailuo-2.3', 'minimax-h3'],
      ['wan-2.7', 'wan-3.0'],
      ['seedance-2-fast', 'seedance-2-5-flash'],
      ['seedance-2', 'seedance-2-5'],
      ['kling-3.0-turbo', 'kling-4.0-flash'],
      ['kling-3.0-video', 'kling-4.5-preview'],
    ],
  },
  image: {
    recommended: [
      { id: 'nano-banana-2', word: 'Start here', line: 'Good at most things, up to 4K' },
      { id: 'nano-banana-3', line: 'Edits up to 14 pictures, up to 4K' },
      { id: 'gpt-image-2.6', line: 'Edits up to 16 pictures' },
      { id: 'seedream-5.5', line: 'Real textures and small text' },
      { id: 'kling-4.0-image', line: 'Stills at 2K or 4K' },
      { id: 'ideogram-4.6-dev', word: 'New', line: 'Lettering and design' },
    ],
    more: [
      { id: 'muse-image-2.0', word: 'New', line: 'Low cost, edits up to 10 pictures' },
      { id: 'minimax-h3-image', line: 'Low cost, up to 4K' },
      { id: 'flux-3-klein', line: 'Fast and low cost, up to 4K' },
      { id: 'nano-banana-2.1', line: 'Edits up to 10 pictures, up to 4K' },
      { id: 'qwen-image-2.1', line: 'Low cost, up to 2K' },
      { id: 'gpt-image-2.5-sunburst', line: 'Polished images and edits, up to 4K' },
      { id: 'ideogram-character', line: 'Keeps one character the same' },
      { id: 'qwen3-pro', line: 'Higher-quality Qwen 3.0, up to 2K' },
      { id: 'qwen3', line: 'Edits up to 3 pictures, up to 2K' },
      { id: 'grok-imagine-image-2', line: 'Follows your prompt closely' },
      { id: 'z-image', line: 'Low-cost photoreal drafts' },
      { id: 'flux-2-pro', line: 'Photoreal product shots, up to 2K' },
      { id: 'wan-2.7-image-pro', line: 'Finer Wan images, up to 4K' },
      { id: 'wan-2.7-image', line: 'Edits up to 9 pictures, up to 2K' },
      { id: 'seedream-5-pro', line: 'Portraits, products and lettering' },
      { id: 'nano-banana-pro', line: 'Fine detail, edits up to 8 pictures' },
    ],
    older: [
      ['seedream-5-flash', 'seedream-5.5'],
      ['gpt-image-2.5-flare', 'gpt-image-2.6'],
      ['grok-imagine-image', 'grok-imagine-image-2'],
      ['ideogram-v3', 'ideogram-4.6-dev'],
      ['seedream-5-lite', 'seedream-5.5'],
      ['gpt-image-2', 'gpt-image-2.6'],
      ['nano-banana-2-lite', 'nano-banana-3'],
    ],
  },
  // Two models, so one part with no headings.
  motion: {
    recommended: [
      { id: 'kling-2.6', word: 'Start here', line: 'Smooth character animation' },
      { id: 'kling-3.0', line: 'Finer detail, closer to the movement' },
    ],
    more: [],
    older: [],
  },
};

type Listing = { part: 'recommended' | 'more' | 'older'; index: number; list: ModelList; word: string | null; line: string };

const NAMES: ReadonlyMap<string, string> = new Map(
  [IMAGE_MODELS, VIDEO_MODELS, MOTION_MODELS]
    .flatMap((models) => Object.values(models) as Array<{ id: string; displayName: string }>)
    .map(({ id, displayName }) => [id, displayName]),
);

const LISTINGS: ReadonlyMap<string, Listing> = new Map(Object.values(MODEL_LISTS).flatMap((list) => [
  ...(['recommended', 'more'] as const).flatMap((part) => (
    list[part].map(({ id, word, line }, index): [string, Listing] => [id, { part, index, list, word: word ?? null, line }])
  )),
  ...list.older.map(([id, newerId], index): [string, Listing] => (
    [id, { part: 'older', index, list, word: null, line: `Newer version: ${NAMES.get(newerId) ?? newerId}` }]
  )),
]));

/**
 * A model's published place. A pick counts up from 0. The rest count down from the top of their
 * part's numbers by launch, so the newest comes first, and a launch, or a model that becomes an
 * older version, moves no other model's number: the release carries only the models it changes.
 */
function placeOf({ part, index }: Listing, launchOrder: number): number {
  if (part === 'recommended') return index * 10;
  return (part === 'more' ? MORE_MODELS_FROM : OLDER_MODELS_FROM) + 9_990 - launchOrder;
}

function listed(model: GenerationModelDescriptor): GenerationModelDescriptor {
  const listing = LISTINGS.get(model.id);
  // One no platform offers: a release carries it, and no list shows it.
  if (!listing) return model;
  return {
    ...model,
    description: listing.line,
    badge: listing.word,
    // Where the list is one part, only the tool's default is marked recommended.
    recommended: listing.part === 'recommended' && (listing.index === 0 || listing.list.more.length > 0),
    // The code catalog numbers a model by its launch: its place among its tool's models in models.ts.
    sortOrder: placeOf(listing, model.sortOrder),
  };
}

/** The code catalog as people see it listed: each model with its place, word and line, in that order. */
export function buildListedGenerationModelCatalog(
  options: Parameters<typeof buildGenerationModelCatalog>[0],
): GenerationModelCatalog {
  const catalog = buildGenerationModelCatalog(options);
  return {
    ...catalog,
    models: catalog.models.map(listed)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.displayName.localeCompare(b.displayName)),
  };
}
