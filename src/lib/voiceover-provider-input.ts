import type { VoiceoverModelId } from '@/lib/models';

/**
 * The `input` a voiceover run sends Kie, by model, held to Kie's pages for each
 * (docs/model-api-references/elevenlabs/): the fields each page lists, its numbers within the
 * page's ranges, and a language code only where and as the page takes one. The start
 * (`startVoiceoverGeneration`) builds its request here and nowhere else.
 */

export interface VoiceoverProviderSettings {
  text: string;
  voice: string;
  languageCode: string;
  stability: number;
  similarityBoost: number;
  style: number;
  speed: number;
  timestamps: boolean;
  dialogueTurns: ReadonlyArray<{ text: string; voice: string }>;
}

/**
 * Kie's dialogue endpoint takes a stability of 0, 0.5 or 1 and no other
 * (text-to-dialogue-v3.md, "Allowed Values"). The app's default is 0.4 and the workflow node's
 * field moves by tenths, so the value asked for is sent as the nearest of the three.
 */
export function dialogueStability(asked: number): 0 | 0.5 | 1 {
  if (!Number.isFinite(asked)) return 0.5;
  if (asked < 0.25) return 0;
  return asked < 0.75 ? 0.5 : 1;
}

/** A number held to the range Kie's page gives for it; one that is no number becomes Kie's default. */
function within(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** The language codes the dialogue page lists as allowed (text-to-dialogue-v3.md). */
const DIALOGUE_LANGUAGE_CODES: ReadonlySet<string> = new Set([
  'af', 'ar', 'hy', 'as', 'az', 'be', 'bn', 'bs', 'bg', 'ca', 'ceb', 'ny', 'hr', 'cs', 'da', 'nl', 'en', 'et',
  'fil', 'fi', 'fr', 'gl', 'ka', 'de', 'el', 'gu', 'ha', 'he', 'hi', 'hu', 'is', 'id', 'ga', 'it', 'ja', 'jv',
  'kn', 'kk', 'ky', 'ko', 'lv', 'ln', 'lt', 'lb', 'mk', 'ms', 'ml', 'zh', 'mr', 'ne', 'no', 'ps', 'fa', 'pl',
  'pt', 'pa', 'ro', 'ru', 'sr', 'sd', 'sk', 'sl', 'so', 'es', 'sw', 'sv', 'ta', 'te', 'th', 'tr', 'uk', 'ur',
  'vi', 'cy',
]);

/** Codes a creator may well type for a language the dialogue page lists under another. */
const DIALOGUE_CODE_ALIASES: Readonly<Record<string, string>> = {
  tl: 'fil', // Tagalog
  nb: 'no', // Norwegian Bokmål
  nn: 'no', // Norwegian Nynorsk
  iw: 'he', // Hebrew, its former code
  cmn: 'zh', // Mandarin
};

/**
 * The language code a run sends, from what the creator typed in a free-text field: lowercase,
 * the language alone ("en-US" is "en"), and none where the model would not take it. Sent none,
 * Kie detects the language from the text.
 */
export function voiceoverLanguageCode(model: VoiceoverModelId, typed: string): string {
  if (!voiceoverTakesLanguageCode(model)) return '';
  const code = typed.trim().toLowerCase().split(/[-_]/)[0];
  if (model === 'text-to-dialogue-v3') {
    const listed = DIALOGUE_CODE_ALIASES[code] ?? code;
    return DIALOGUE_LANGUAGE_CODES.has(listed) ? listed : '';
  }
  // ISO 639-1 is two letters; a few languages have only a three-letter code.
  return /^[a-z]{2,3}$/.test(code) ? code : '';
}

/**
 * Whether a model is sent a language code. Multilingual v2 is not: Kie's page for it says only
 * Turbo v2.5 and Flash v2.5 enforce a language and that "for other models, an error will be
 * returned if language code is provided". It reads the language from the text. So does v4, whose
 * page says to leave the code out for that.
 */
export function voiceoverTakesLanguageCode(model: VoiceoverModelId): boolean {
  return model !== 'text-to-speech-multilingual-v2' && model !== 'text-to-speech-v4';
}

export function buildVoiceoverProviderInput(
  model: VoiceoverModelId,
  settings: VoiceoverProviderSettings,
): Record<string, unknown> {
  const languageCode = voiceoverLanguageCode(model, settings.languageCode);
  const language = languageCode ? { language_code: languageCode } : {};

  if (model === 'text-to-dialogue-v3') {
    return {
      dialogue: settings.dialogueTurns,
      stability: dialogueStability(settings.stability),
      ...language,
    };
  }

  // Its page takes no field it does not list, so nothing of the older voices' travels
  // (docs/model-api-references/elevenlabs/text-to-speech-v4.md).
  if (model === 'text-to-speech-v4') {
    return {
      text: settings.text,
      voice: settings.voice.trim() || 'Sarah',
      stability: within(settings.stability, 0, 1, 0.5),
      similarity_boost: within(settings.similarityBoost, 0, 1, 0.75),
    };
  }

  // The ranges of both speech pages: stability, similarity_boost and style 0 to 1, speed 0.7 to
  // 1.2. The workflow node's fields allow more (its speed runs to 2) and take any typed number.
  return {
    text: settings.text,
    voice: settings.voice.trim() || 'Rachel',
    stability: within(settings.stability, 0, 1, 0.5),
    similarity_boost: within(settings.similarityBoost, 0, 1, 0.75),
    style: within(settings.style, 0, 1, 0),
    speed: within(settings.speed, 0.7, 1.2, 1),
    timestamps: settings.timestamps,
    ...language,
  };
}
