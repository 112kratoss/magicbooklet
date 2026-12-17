/**
 * How a Made With tool is drawn beside its name: the tile both clients put in
 * the composer's tool picker and on a feed card's "made with" line, so a
 * person can tell Midjourney from Runway at a glance, and a post made
 * elsewhere carries its platform's mark into the feed (owner, 2026-12-17:
 * "even other platform will have a motivation to post into our app").
 *
 * Shared with the web by relative import, so nothing here may import React
 * Native, Expo or Node. Each client draws the result with its own primitives:
 * the app's own tool as the app icon, any other as a rounded tile of the
 * brand's colour with its monogram, or its bundled mark where one is bundled.
 *
 * The colours are the brands' own or close to them, chosen to tell the tiles
 * apart; they are data about other companies, not theme colours, and stay the
 * same in light and dark. A tool the catalog does not know (one a creator
 * typed) still gets a tile: its initials on a colour picked from its name, the
 * same colour every time.
 */

export type SourceToolBrand =
  | {
    kind: 'app';
    /** The catalog slug this brand answers for. */
    slug: string;
  }
  | {
    kind: 'monogram';
    /** The catalog slug this brand answers for, or the typed name's slug. */
    slug: string;
    /** One or two characters, drawn in `ink` on `fill`. */
    letters: string;
    fill: string;
    ink: string;
  };

type BrandEntry = { letters: string; fill: string; ink?: string; aliases?: string[] };

const APP_SLUG = 'magicbooklet';
const APP_NAMES = new Set(['magicbooklet', 'emptybooklet']);

const DARK_INK = '#111111';
const LIGHT_INK = '#FFFFFF';

/**
 * Every tool in the live catalog on 2026-12-17 (63, `GET /api/source-tools`),
 * and the platforms the research of that day found missing from it
 * (`docs/research/made-with-platforms-2026-12-17.md`). Keyed by catalog slug;
 * `aliases` are other names people store for the same tool.
 */
const BRANDS: Record<string, BrandEntry> = {
  'adobe-firefly': { letters: 'Ff', fill: '#EB1000', aliases: ['Firefly'] },
  midjourney: { letters: 'Mj', fill: '#0D0D0F', aliases: ['MJ', 'Niji'] },
  runway: { letters: 'R', fill: '#1A1A1A', aliases: ['Runway ML', 'RunwayML'] },
  'google-gemini-flow': { letters: 'G', fill: '#1A73E8', aliases: ['Gemini', 'Google Flow', 'Google Gemini', 'Whisk'] },
  'openai-chatgpt': { letters: 'C', fill: '#10A37F', aliases: ['ChatGPT', 'openai', 'GPT Image', 'DALL-E', 'DALL·E'] },
  kling: { letters: 'K', fill: '#0FB892', aliases: ['Kling', 'Kling AI', 'Kuaishou'] },
  higgsfield: { letters: 'H', fill: '#D2FF1F', aliases: ['Higgsfield AI'] },
  freepik: { letters: 'F', fill: '#0F66D6', aliases: ['Magnific', 'Freepik AI'] },
  'leonardo-ai': { letters: 'L', fill: '#7C3AED', aliases: ['Leonardo', 'Leonardo AI'] },
  'black-forest-labs': { letters: 'BF', fill: '#1F1F1F', aliases: ['FLUX', 'BFL', 'Flux'] },
  'stability-ai': { letters: 'S', fill: '#8B3DFF', aliases: ['Stability', 'Stable Diffusion', 'DreamStudio'] },
  ideogram: { letters: 'I', fill: '#2B2B2B', aliases: ['Ideogram AI'] },
  recraft: { letters: 'Rc', fill: '#FF5A1F', aliases: ['Recraft AI'] },
  krea: { letters: 'K', fill: '#3A3A3A', aliases: ['Krea AI'] },
  'luma-dream-machine': { letters: 'Lu', fill: '#5B5BD6', aliases: ['Luma', 'Luma AI', 'Dream Machine', 'Luma Ray'] },
  pika: { letters: 'P', fill: '#F25AA8', aliases: ['Pika Labs', 'Pika Art'] },
  capcut: { letters: 'Cc', fill: '#111111', aliases: ['Cap Cut'] },
  canva: { letters: 'Ca', fill: '#7D2AE8', aliases: ['Canva AI'] },
  'adobe-photoshop': { letters: 'Ps', fill: '#001E36', ink: '#31A8FF', aliases: ['Photoshop'] },
  'adobe-premiere-pro': { letters: 'Pr', fill: '#00005B', ink: '#9999FF', aliases: ['Premiere Pro', 'Premiere'] },
  'adobe-after-effects': { letters: 'Ae', fill: '#00005B', ink: '#9999FF', aliases: ['After Effects', 'AE'] },
  'davinci-resolve': { letters: 'Dr', fill: '#233A51', aliases: ['Resolve', 'DaVinci'] },
  'final-cut-pro': { letters: 'Fc', fill: '#5A2FC2', aliases: ['FCP', 'Final Cut'] },
  figma: { letters: 'Fi', fill: '#F24E1E', aliases: ['Figma AI'] },
  blender: { letters: 'B', fill: '#E87D0D', aliases: ['Blender 3D'] },
  comfyui: { letters: 'Cu', fill: '#F0FF41', aliases: ['Comfy UI', 'Comfy'] },
  heygen: { letters: 'Hg', fill: '#7559FF', aliases: ['Hey Gen'] },
  elevenlabs: { letters: '11', fill: '#000000', aliases: ['11Labs', 'Eleven Labs'] },
  'minimax-hailuo': { letters: 'Ha', fill: '#E73562', aliases: ['Hailuo', 'MiniMax', 'Hailuo AI'] },
  seedance: { letters: 'Sd', fill: '#3363E8', aliases: ['Seedance'] },
  superkling: { letters: 'SK', fill: '#0B8F72' },
  dreamina: { letters: 'D', fill: '#325AB4', aliases: ['Dreamina AI', 'ByteDance', 'Seedream', 'Jimeng'] },
  'wan-ai': { letters: 'W', fill: '#615CED', aliases: ['Wan', 'Tongyi Wanxiang', 'Alibaba Wan'] },
  vidu: { letters: 'V', fill: '#17B8A6', aliases: ['Vidu AI', 'Shengshu'] },
  pixverse: { letters: 'Px', fill: '#5B3DF5', aliases: ['PixVerse AI', 'Pix Verse'] },
  'ltx-studio': { letters: 'LT', fill: '#2D2D2D', aliases: ['LTX', 'Lightricks', 'LTX Video'] },
  'xai-grok': { letters: 'X', fill: '#000000', aliases: ['Grok', 'Grok Imagine', 'xAI'] },
  'adobe-lightroom': { letters: 'Lr', fill: '#001E36', ink: '#31A8FF', aliases: ['Lightroom'] },
  'adobe-illustrator': { letters: 'Ai', fill: '#330000', ink: '#FF9A00', aliases: ['Illustrator'] },
  'adobe-express': { letters: 'Ex', fill: '#EB1000', aliases: ['Adobe Express'] },
  'adobe-audition': { letters: 'Au', fill: '#00221F', ink: '#00E4BB', aliases: ['Audition'] },
  'cinema-4d': { letters: '4D', fill: '#011A6A', aliases: ['C4D'] },
  zbrush: { letters: 'Z', fill: '#C8362E' },
  'unreal-engine': { letters: 'U', fill: '#0E1128', aliases: ['UE5', 'Unreal'] },
  procreate: { letters: 'Pc', fill: '#222222' },
  'procreate-dreams': { letters: 'Pd', fill: '#3B2A7A' },
  affinity: { letters: 'Af', fill: '#0A1F44', aliases: ['Affinity Photo', 'Affinity Designer'] },
  descript: { letters: 'De', fill: '#0D6EFD' },
  veed: { letters: 'Ve', fill: '#B6F09C' },
  invideo: { letters: 'iv', fill: '#2A5BF6', aliases: ['InVideo AI'] },
  synthesia: { letters: 'Sy', fill: '#4353FF' },
  'd-id': { letters: 'iD', fill: '#6B3FD6', aliases: ['DID'] },
  suno: { letters: 'Su', fill: '#1E1E1E' },
  udio: { letters: 'Ud', fill: '#C8338F' },
  automatic1111: { letters: 'A1', fill: '#F97316', aliases: ['A1111', 'Stable Diffusion WebUI'] },
  invokeai: { letters: 'In', fill: '#E3A03C', aliases: ['Invoke'] },
  replicate: { letters: 'Re', fill: '#262626' },
  fal: { letters: 'fa', fill: '#5F3BE6', aliases: ['fal ai'] },
  'kie-ai': { letters: 'Ki', fill: '#0F766E', aliases: ['Kie'] },
  'hugging-face': { letters: 'HF', fill: '#FFD21E', aliases: ['HuggingFace'] },
  sora: { letters: 'So', fill: '#1B1B1B', aliases: ['openai sora'] },
  veo: { letters: 'Vo', fill: '#4285F4', aliases: ['Google Veo'] },
  // Found missing on 2026-12-17; a tile ready before their catalog rows.
  hedra: { letters: 'He', fill: '#9B5CFF', aliases: ['Hedra AI'] },
  moonvalley: { letters: 'Mv', fill: '#16244A', aliases: ['Marey'] },
  'meta-ai': { letters: 'M', fill: '#0866FF', aliases: ['Meta', 'Meta Vibes'] },
  openart: { letters: 'OA', fill: '#202020', aliases: ['OpenArt AI'] },
  'qwen-image': { letters: 'Q', fill: '#615CED', aliases: ['Qwen'] },
};

/**
 * Colours for a tool the catalog does not know, picked by its name. Each keeps
 * 4.5:1 with the ink `inkFor` gives it (`source-tool-brand.test.ts`).
 */
export const FALLBACK_TILE_FILLS = ['#3E63DD', '#8E4EC6', '#0D9488', '#B83A0B', '#C2255C', '#2F9E44', '#6741D9', '#1971C2'] as const;

/** Case, spaces, dots and punctuation ignored: "Leonardo.Ai" reads as "leonardoai". */
export function normalizeToolName(value: string | null | undefined): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

// Aliases are match keys, compared after `normalizeToolName` (case and
// punctuation dropped). A company that is also an AI provider is written in
// lower case, as the key it becomes: `backend-boundary.test.ts` keeps the
// providers' own names out of the app's source. A common word on its own
// ("Flow", "Ray", "Express", "Vibes") is no alias: a creator's own tool of
// that name would take another company's tile.
const BY_NAME = new Map<string, string>();
for (const [slug, entry] of Object.entries(BRANDS)) {
  BY_NAME.set(normalizeToolName(slug), slug);
  for (const alias of entry.aliases ?? []) {
    const key = normalizeToolName(alias);
    if (!BY_NAME.has(key)) BY_NAME.set(key, slug);
  }
}

/** sRGB relative luminance of `#RRGGBB`, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** The contrast the letters keep on their tile, as body text needs (HIG, 4.5:1). */
export const MIN_TILE_CONTRAST = 4.5;

/** WCAG contrast ratio of two `#RRGGBB` colours. */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * White letters wherever they keep 4.5:1, as most brands' own tiles have
 * them; near-black on the light fills (Higgsfield's lime, Hugging Face's
 * yellow) where white would not.
 */
export function inkFor(fill: string): string {
  return contrastRatio(LIGHT_INK, fill) >= MIN_TILE_CONTRAST ? LIGHT_INK : DARK_INK;
}

/** Up to two letters from a typed name: "Dream Lab" → "DL", "Sketchy" → "S". */
function initials(label: string): string {
  const words = label.trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  return (words[0].charAt(0) + words[1].charAt(0)).toUpperCase();
}

function fallbackFill(key: string): string {
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  return FALLBACK_TILE_FILLS[hash % FALLBACK_TILE_FILLS.length];
}

/** The catalog slug a stored tool answers to, by its slug first and then its name; null for a tool nobody listed. */
export function knownSourceToolSlug(tool: { slug?: string | null; label?: string | null }): string | null {
  if (isAppTool(tool)) return APP_SLUG;
  for (const candidate of [tool.slug, tool.label]) {
    const slug = BY_NAME.get(normalizeToolName(candidate));
    if (slug) return slug;
  }
  return null;
}

function isAppTool(tool: { slug?: string | null; label?: string | null }): boolean {
  return APP_NAMES.has(normalizeToolName(tool.slug)) || APP_NAMES.has(normalizeToolName(tool.label));
}

/** How to draw the tile beside a Made With tool's name. */
export function sourceToolBrand(tool: { slug?: string | null; label?: string | null }): SourceToolBrand {
  if (isAppTool(tool)) return { kind: 'app', slug: APP_SLUG };
  const slug = knownSourceToolSlug(tool);
  if (slug) {
    const entry = BRANDS[slug];
    return { kind: 'monogram', slug, letters: entry.letters, fill: entry.fill, ink: entry.ink ?? inkFor(entry.fill) };
  }
  const name = (tool.label ?? tool.slug ?? '').trim();
  const key = normalizeToolName(name) || 'unknown';
  const fill = fallbackFill(key);
  return { kind: 'monogram', slug: tool.slug?.trim() || key, letters: initials(name), fill, ink: inkFor(fill) };
}

/** The catalog slugs that have a brand entry: for the catalog-coverage test. */
export function brandedSourceToolSlugs(): string[] {
  return [APP_SLUG, ...Object.keys(BRANDS)];
}

/** A post's tool as the feed API sends it: the structured list, else the single legacy pair. */
export type MadeWithSource = {
  sourceTools?: Array<{ toolLabel: string; toolSlug: string | null; modelLabel?: string | null }> | null;
  sourceTool?: string | null;
  sourceToolSlug?: string | null;
};

export type MadeWithBadge = {
  /** What the tile is drawn for. */
  tool: { slug: string | null; label: string };
  /** The line beside the tile: a model for the app's own creations, the platform (and its model) for any other. */
  text: string;
  /** Spoken in place of the tile and the line. */
  accessibilityLabel: string;
  /** Whether the post was made in this app. */
  app: boolean;
};

const APP_DISPLAY_LABEL = 'Magic Booklet';

/**
 * The company behind a model the app runs, by the start of its catalog id or
 * its name once `normalizeToolName` has dropped case and punctuation
 * ("kling-4.5-preview" and "Kling 4.5 Preview" both read "kling45preview").
 * The first prefix that matches wins, so a longer one goes before a shorter.
 */
const MODEL_MAKERS: ReadonlyArray<readonly [prefix: string, slug: string]> = [
  ['kling', 'kling'],
  ['nanobanana', 'google-gemini-flow'],
  ['imagen', 'google-gemini-flow'],
  ['gemini', 'google-gemini-flow'],
  ['veo', 'veo'],
  ['gptimage', 'openai-chatgpt'],
  ['dalle', 'openai-chatgpt'],
  ['sora', 'sora'],
  ['seedance', 'seedance'],
  ['seedream', 'dreamina'],
  ['wan', 'wan-ai'],
  ['qwen', 'qwen-image'],
  ['ideogram', 'ideogram'],
  ['flux', 'black-forest-labs'],
  ['grok', 'xai-grok'],
  ['hailuo', 'minimax-hailuo'],
  ['minimax', 'minimax-hailuo'],
  ['pixverse', 'pixverse'],
  ['vidu', 'vidu'],
  ['ltx', 'ltx-studio'],
  ['midjourney', 'midjourney'],
  ['niji', 'midjourney'],
  ['pika', 'pika'],
];

/**
 * The brand tile of the company that made a model, for a creation made here
 * (owner, 2026-12-17: "can we give like the full branding also with the
 * model?"). Null for a model whose maker the table does not know: the card
 * then keeps the app's own icon.
 */
export function modelMakerSlug(model: string | null | undefined): string | null {
  const key = normalizeToolName(model);
  if (!key) return null;
  for (const [prefix, slug] of MODEL_MAKERS) {
    if (key.startsWith(prefix)) return slug;
  }
  return null;
}

/**
 * The "made with" line a feed card draws in its header, in place of the old
 * "Video · Kling 2.5" (owner, 2026-12-17: the media kind is plain from the
 * media itself). A post made here names its model beside the tile of the
 * company that made the model (Kling's for "Kling 4.5 Preview"), or the app's
 * icon where that company is not known; one made elsewhere names its
 * platform, and its model where it gave one, beside that platform's tile.
 * Null where the post names neither.
 *
 * `appModelLabel` is the app creation's model as the client's catalog names
 * it, null for a model it does not know, so a slug is never shown.
 * `appModelId` is its catalog id, read for the maker's tile only.
 */
export function madeWithBadge(
  source: MadeWithSource,
  appModelLabel: string | null,
  appModelId: string | null = null,
): MadeWithBadge | null {
  // A creation made here may list the tools it went through afterwards too:
  // the app's own row speaks for it wherever it stands in the list.
  const tools = (source.sourceTools ?? []).filter((tool) => tool.toolLabel?.trim());
  const listed = tools.find((tool) => isAppTool({ slug: tool.toolSlug, label: tool.toolLabel })) ?? tools[0];
  const toolLabel = listed?.toolLabel.trim() ?? source.sourceTool?.trim() ?? '';
  const toolSlug = listed ? listed.toolSlug : source.sourceToolSlug ?? null;
  const app = isAppTool({ slug: toolSlug, label: toolLabel }) || (!toolLabel && !toolSlug && Boolean(appModelLabel));

  if (app) {
    const model = appModelLabel ?? listed?.modelLabel?.trim() ?? null;
    if (!model) return null;
    const maker = modelMakerSlug(appModelId) ?? modelMakerSlug(model);
    return {
      tool: maker ? { slug: maker, label: model } : { slug: APP_SLUG, label: APP_DISPLAY_LABEL },
      text: model,
      accessibilityLabel: `Made with ${model} in ${APP_DISPLAY_LABEL}`,
      app: true,
    };
  }

  if (!toolLabel) return null;
  const model = listed?.modelLabel?.trim() || null;
  return {
    tool: { slug: toolSlug, label: toolLabel },
    text: model ? `${toolLabel} · ${model}` : toolLabel,
    accessibilityLabel: model ? `Made with ${toolLabel}, ${model}` : `Made with ${toolLabel}`,
    app: false,
  };
}
