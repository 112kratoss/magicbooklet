import type { VoiceoverModelId } from '@/lib/models';

/**
 * The `input` a voiceover run sends Kie, by model, held to Kie's pages for each
 * (docs/model-api-references/elevenlabs/). The start (`startVoiceoverGeneration`) builds its
 * request here and nowhere else.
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

/**
 * Whether a model takes a language code. Multilingual v2 does not: Kie's page for it says only
 * Turbo v2.5 and Flash v2.5 enforce a language and that "for other models, an error will be
 * returned if language code is provided". It reads the language from the text.
 */
export function voiceoverTakesLanguageCode(model: VoiceoverModelId): boolean {
  return model !== 'text-to-speech-multilingual-v2';
}

export function buildVoiceoverProviderInput(
  model: VoiceoverModelId,
  settings: VoiceoverProviderSettings,
): Record<string, unknown> {
  const languageCode = voiceoverTakesLanguageCode(model) ? settings.languageCode.trim() : '';
  const language = languageCode ? { language_code: languageCode } : {};

  if (model === 'text-to-dialogue-v3') {
    return {
      dialogue: settings.dialogueTurns,
      stability: dialogueStability(settings.stability),
      ...language,
    };
  }

  return {
    text: settings.text,
    voice: settings.voice.trim() || 'Rachel',
    stability: settings.stability,
    similarity_boost: settings.similarityBoost,
    style: settings.style,
    speed: settings.speed,
    timestamps: settings.timestamps,
    ...language,
  };
}
