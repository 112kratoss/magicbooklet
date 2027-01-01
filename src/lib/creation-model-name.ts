import { EDITED_FILM_MODEL, EDITED_FILM_NAME } from '@/lib/edited-film';
import { getPostModelDisplayName } from '@/lib/post-model-labels';

/**
 * Ids a creation is stored under that the browser's model tables do not hold: the audio models, by
 * the app's id and their provider's, and the provider ids video and motion runs kept until May 2026
 * (`generation-model-attribution.ts`). `creation-model-name.test.ts` holds each to `models.ts`.
 * The last is no model: a film cut in the video editor (`edited-film.ts`).
 */
const OTHER_STORED_MODEL_NAMES: ReadonlyMap<string, string> = new Map([
  ['text-to-speech-turbo-2-5', 'ElevenLabs TTS Turbo 2.5'],
  ['elevenlabs/text-to-speech-turbo-2-5', 'ElevenLabs TTS Turbo 2.5'],
  ['text-to-speech-multilingual-v2', 'ElevenLabs TTS Multilingual V2'],
  ['elevenlabs/text-to-speech-multilingual-v2', 'ElevenLabs TTS Multilingual V2'],
  ['text-to-dialogue-v3', 'ElevenLabs Text-to-Dialogue V3'],
  ['elevenlabs/text-to-dialogue-v3', 'ElevenLabs Text-to-Dialogue V3'],
  ['text-to-speech-v4', 'ElevenLabs v4'],
  ['elevenlabs/text-to-speech-v4', 'ElevenLabs v4'],
  ['sound-effect-v2', 'ElevenLabs Sound Effect V2'],
  ['elevenlabs/sound-effect-v2', 'ElevenLabs Sound Effect V2'],
  ['suno-sounds', 'Suno Sounds'],
  ['ai-music-api/sounds', 'Suno Sounds'],
  ['kling-2.6/motion-control', 'Kling 2.6'],
  ['kling-3.0/video', 'Kling 3.0 Cinematic'],
  ['bytedance/seedance-2', 'Seedance 2'],
  [EDITED_FILM_MODEL, EDITED_FILM_NAME],
]);

/**
 * The name Studio and Home give a creation's model, from the id it is stored under. Null where there
 * is none, as for a template's result (`template-workflow`): they leave the model out then.
 */
export function getCreationModelName(model: string | null | undefined): string | null {
  if (!model) return null;
  return getPostModelDisplayName(model) ?? OTHER_STORED_MODEL_NAMES.get(model) ?? null;
}
