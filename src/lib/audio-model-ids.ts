/**
 * The audio models, by the ids the app gives them and the ids their provider does. A module of its
 * own so that a page asking only whether a model makes sound (a share: `supportsPublicCreationSharing`
 * in share.ts, which every post page loads) does not load the browser's model tables with the
 * answer; `client-generation-models.ts` re-exports `isAudioModel` for everything else.
 */
const AUDIO_MODEL_IDS = [
  'text-to-speech-turbo-2-5',
  'text-to-speech-multilingual-v2',
  'text-to-dialogue-v3',
  'text-to-speech-v4',
  'sound-effect-v2',
  'suno-sounds',
] as const;

const AUDIO_PROVIDER_MODEL_IDS = [
  'elevenlabs/text-to-speech-turbo-2-5',
  'elevenlabs/text-to-speech-multilingual-v2',
  'elevenlabs/text-to-dialogue-v3',
  'elevenlabs/text-to-speech-v4',
  'elevenlabs/sound-effect-v2',
  'ai-music-api/sounds',
] as const;

/** What the video editor makes its voices and sounds with, and nothing else does (video-edit-sound-start-service.ts). */
const EDIT_SOUND_MODEL_IDS = ['text-to-speech-v4', 'elevenlabs/text-to-speech-v4', 'suno-sounds', 'ai-music-api/sounds'] as const satisfies ReadonlyArray<
  (typeof AUDIO_MODEL_IDS)[number] | (typeof AUDIO_PROVIDER_MODEL_IDS)[number]
>;

export function isEditSoundModel(modelId: string | null | undefined): boolean {
  return (EDIT_SOUND_MODEL_IDS as readonly unknown[]).includes(modelId);
}

export function isAudioModel(modelId: string): boolean {
  return (AUDIO_MODEL_IDS as readonly string[]).includes(modelId)
    || (AUDIO_PROVIDER_MODEL_IDS as readonly string[]).includes(modelId);
}
