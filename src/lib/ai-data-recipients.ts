import type {
  ImageModelId,
  MotionModelId,
  SoundEffectModelId,
  VideoModelId,
  VoiceoverModelId,
} from '@/lib/models';

/**
 * Who receives a person's prompts and media when they create.
 *
 * Every request goes to Kie.ai, which runs the models, and on to the company
 * that made the model chosen. App Review requires the app to name them before
 * it sends anything, and the privacy policy to name them too (guidelines
 * 5.1.1(i) and 5.1.2(i); 0.1.6 was rejected without it). The policy reads the
 * list below (`src/app/privacy/page.tsx`), and the mobile app names the makers
 * in its own words (`ugc-mobile/lib/ai-data-consent.ts`).
 *
 * `AI_MODEL_MAKER_BY_MODEL_ID` must cover every model in `src/lib/models.ts`,
 * which the typecheck enforces: registering a model without its maker fails
 * the build. `src/__tests__/ai-data-recipients.test.ts` then checks that the
 * policy and the app name every maker.
 */

export type AiModelMaker =
  | 'Google'
  | 'OpenAI'
  | 'ByteDance'
  | 'Kuaishou'
  | 'Alibaba'
  | 'MiniMax'
  | 'xAI'
  | 'Ideogram'
  | 'Black Forest Labs'
  | 'PixVerse'
  | 'ShengShu'
  | 'Lightricks'
  | 'Meta'
  | 'Sand AI'
  | 'ElevenLabs'
  | 'Suno'
  | 'Anthropic';

type CatalogModelId = MotionModelId | ImageModelId | VideoModelId | VoiceoverModelId | SoundEffectModelId;

export const AI_MODEL_MAKER_BY_MODEL_ID = {
  // Motion transfer
  'kling-2.6': 'Kuaishou',
  'kling-3.0': 'Kuaishou',
  // Images
  'nano-banana-2-lite': 'Google',
  'nano-banana-2': 'Google',
  'nano-banana-pro': 'Google',
  'imagen-4-fast': 'Google',
  'imagen-4': 'Google',
  'imagen-4-ultra': 'Google',
  'gpt-image-2': 'OpenAI',
  'gpt-image-2.5-flare': 'OpenAI',
  'gpt-image-2.5-sunburst': 'OpenAI',
  'seedream-5-pro': 'ByteDance',
  'seedream-5-lite': 'ByteDance',
  'seedream-5-flash': 'ByteDance',
  'wan-2.7-image': 'Alibaba',
  'wan-2.7-image-pro': 'Alibaba',
  'qwen3': 'Alibaba',
  'qwen3-pro': 'Alibaba',
  'qwen-image-2.1': 'Alibaba',
  'z-image': 'Alibaba',
  'ideogram-v3': 'Ideogram',
  'ideogram-character': 'Ideogram',
  'ideogram-4.6-dev': 'Ideogram',
  'flux-2-pro': 'Black Forest Labs',
  'grok-imagine-image': 'xAI',
  'grok-imagine-image-2': 'xAI',
  'nano-banana-2.1': 'Google',
  'flux-3-klein': 'Black Forest Labs',
  'seedream-5.5': 'ByteDance',
  'gpt-image-2.6': 'OpenAI',
  'minimax-h3-image': 'MiniMax',
  'nano-banana-3': 'Google',
  'kling-4.0-image': 'Kuaishou',
  'muse-image-2.0': 'Meta',
  // Video
  'kling-3.0-video': 'Kuaishou',
  'kling-3.0-turbo': 'Kuaishou',
  'kling-o3': 'Kuaishou',
  'seedance-1.5-pro': 'ByteDance',
  'seedance-2': 'ByteDance',
  'seedance-2-fast': 'ByteDance',
  'seedance-2-mini': 'ByteDance',
  'seedance-2-5': 'ByteDance',
  'seedance-2-6': 'ByteDance',
  'seedance-2-5-flash': 'ByteDance',
  'seedance-2-6-flash': 'ByteDance',
  'wan-2.7': 'Alibaba',
  // Alibaba's ATH unit, revealed as the maker in April 2026.
  'happyhorse-1.1': 'Alibaba',
  'veo-3.1': 'Google',
  'gemini-omni-video': 'Google',
  'hailuo-2.3': 'MiniMax',
  'minimax-h3': 'MiniMax',
  'grok-imagine-video': 'xAI',
  'gemini-omni-1.1-flash': 'Google',
  'wan-3.0': 'Alibaba',
  'wan-3.0-prime': 'Alibaba',
  'grok-imagine-video-1.5': 'xAI',
  'pixverse-v6': 'PixVerse',
  'pixverse-v6-max': 'PixVerse',
  'pixverse-v7': 'PixVerse',
  'kling-4.0': 'Kuaishou',
  'kling-4.0-flash': 'Kuaishou',
  'gemini-omni-1.2-flash': 'Google',
  // ShengShu Technology makes Vidu.
  'vidu-q4': 'ShengShu',
  // HappyWan is Alibaba's (docs/model-api-references/happywan.md).
  'happywan': 'Alibaba',
  'happywan-prime': 'Alibaba',
  // Lightricks makes LTX (docs/model-api-references/ltx-2-5.md).
  'ltx-2.5-fast': 'Lightricks',
  'ltx-2.5-pro': 'Lightricks',
  // Kuaishou makes Kling, as for Kling 4.0 above (docs/model-api-references/kling-4-0.md).
  'kling-4.5-preview': 'Kuaishou',
  // Meta makes Muse (docs/model-api-references/muse-video-2-0.md).
  'muse-video-2.0': 'Meta',
  // Sand AI makes MAGI (docs/model-api-references/magi-2.md).
  'magi-2': 'Sand AI',
  // Voice and sound effects, on the web only: its workflows and its video editor
  'text-to-speech-turbo-2-5': 'ElevenLabs',
  'text-to-speech-multilingual-v2': 'ElevenLabs',
  'text-to-dialogue-v3': 'ElevenLabs',
  'text-to-speech-v4': 'ElevenLabs',
  'sound-effect-v2': 'ElevenLabs',
  // Kie's price table names Suno as the maker (docs/model-api-references/suno-sounds.md).
  'suno-sounds': 'Suno',
} as const satisfies Record<CatalogModelId, AiModelMaker>;

/**
 * Makers the apps ask about on their own, at a person's first run on one of their models: they
 * joined after everyone was last asked about the whole list. **A maker new to the apps is added
 * here, and needs no app update**: the apps read each model's maker from the server
 * (`aiMakerForApps`), put the question in its name, and send that name with the run, without
 * which the run is refused (`app-model-maker-consent.ts`).
 *
 * A creator's workflow template does not tell the app its models, so the app cannot ask about
 * them, and runs none that holds one of these makers' models (`template-run-service.ts`).
 */
export const MAKERS_THE_APPS_ASK_ABOUT_ALONE: ReadonlySet<AiModelMaker> = new Set<AiModelMaker>(['Meta', 'Sand AI']);

/**
 * "Enhance prompt" rewrites the prompt with OpenAI's GPT (`PROMPT_ENHANCER_PROVIDER_MODEL`), and
 * with Google's Gemini when GPT fails on Kie's side (`PROMPT_ENHANCER_FALLBACK_MODEL`).
 */
export const PROMPT_ENHANCER_MAKERS: ReadonlyArray<AiModelMaker> = ['OpenAI', 'Google'];

/**
 * An Advanced Enhance is written by the model the creator picks beside Enhance
 * (`ugc-mobile/lib/enhance-writers/`): OpenAI's GPT-6.3 Astra, Google's Gemini 4 Argon or
 * Anthropic's Claude Opus 5.5, and by Fast's writers when it cannot answer.
 */
export const ADVANCED_ENHANCER_MAKERS: ReadonlyArray<AiModelMaker> = ['OpenAI', 'Google', 'Anthropic'];

/** The policy's list: each maker once, with the model families people will recognise. */
export const AI_MODEL_MAKERS: ReadonlyArray<{ maker: AiModelMaker; models: string }> = [
  { maker: 'Google', models: 'Veo, Gemini Omni Video, Nano Banana and Imagen, and Gemini for Enhance prompt when GPT can’t answer or when you choose it' },
  { maker: 'OpenAI', models: 'GPT Image, and GPT for Enhance prompt' },
  { maker: 'ByteDance', models: 'Seedance and Seedream' },
  { maker: 'Kuaishou', models: 'Kling' },
  { maker: 'Alibaba', models: 'Wan, HappyWan, Qwen Image, Z-Image and HappyHorse' },
  { maker: 'MiniMax', models: 'Hailuo and MiniMax H3' },
  { maker: 'xAI', models: 'Grok Imagine' },
  { maker: 'Ideogram', models: 'Ideogram' },
  { maker: 'Black Forest Labs', models: 'FLUX' },
  { maker: 'PixVerse', models: 'PixVerse' },
  { maker: 'ShengShu', models: 'Vidu' },
  { maker: 'Lightricks', models: 'LTX' },
  { maker: 'Meta', models: 'Muse Video' },
  { maker: 'Sand AI', models: 'MAGI-2' },
  { maker: 'ElevenLabs', models: 'voice and sound effects in web workflows, and voices in the video editor' },
  { maker: 'Suno', models: 'sound effects in the video editor' },
  { maker: 'Anthropic', models: 'Claude, for the Anime Studio and Manga to anime templates, and for Enhance prompt when you choose it' },
];
