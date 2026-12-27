import type { SupabaseClient } from '@supabase/supabase-js';

import { soundEffectStartCost, voiceoverStartCost } from '@/lib/audio-generation-billing';
import { MEDIA_GENERATION_RATE_LIMIT, enforceBackendRateLimit } from '@/lib/backend-rate-limit';
import { isQueuedRunHandle } from '@/lib/generation-run-handle';
import { generationCostChangedError, startSoundEffectGeneration, startVoiceoverGeneration } from '@/lib/generation-services';
import {
  getGenerationStartIdempotencyKey,
  getGenerationStartLockOwner,
  hashGenerationStartRequest,
  withGenerationStartIdempotency,
} from '@/lib/generation-start-idempotency';
import { getVoiceoverCostRange, type SoundEffectModelId, type VoiceoverModelId } from '@/lib/models';
import {
  postPaidStartForRoute,
  type UnifiedGenerationRouteInput,
  type UnifiedGenerationRouteResult,
} from '@/lib/unified-generation-route-service';
import { UnifiedGenerationRequestError } from '@/lib/unified-generation-start-service';
import { EDIT_VOICES, editSoundWordsLimit, type EditSoundAsk, type EditSoundPrices } from '@/lib/video-edit-made-sounds';

/**
 * A voice or a sound an edit has made: what one costs, and its start (`/api/edits/sounds`).
 *
 * The starts are the ones the workflow canvas's audio steps use, and they charge by the same tables
 * (audio-generation-billing.ts). A person waits on this one, so it is answered as the creators' own
 * starts are: the same sign-in, limit, key, queue and refusals (unified-generation-route-service.ts).
 * What is made is a creation like any other, in the creator's library, and is paid back if it fails.
 */

const VOICE_MODEL: VoiceoverModelId = 'text-to-speech-v4';
const EFFECT_MODEL: SoundEffectModelId = 'suno-sounds';

/** What Kie's page for the voices starts them on. */
const VOICE_SETTINGS = { stability: 0.5, similarityBoost: 0.75 } as const;

/** What a start charges, by the same two functions the starts themselves charge by. */
const costOf = ({ kind, words }: EditSoundAsk): number => (
  kind === 'voice' ? voiceoverStartCost(VOICE_MODEL, { text: words }) : soundEffectStartCost(EFFECT_MODEL)
);

/** Every price the editor may show, read once: a line's price changes as it is written, and is not asked for at each letter. */
export function editSoundPrices(): EditSoundPrices {
  const most = editSoundWordsLimit('voice');
  const voice: EditSoundPrices['voice'] = [];
  for (let characters = 1; characters <= most;) {
    const { costCredits, maxCharacters } = getVoiceoverCostRange(VOICE_MODEL, characters);
    voice.push({ characters: Math.min(most, maxCharacters), costCredits });
    characters = maxCharacters + 1;
  }
  return { voice, effect: soundEffectStartCost(EFFECT_MODEL) };
}

function refuse(field: string, message: string): never {
  throw new UnifiedGenerationRequestError(message, 422, { [field]: message });
}

function readEditSoundStart(body: Record<string, unknown>): { ask: EditSoundAsk; expectedCostCredits: number } {
  const { kind, voice, expectedCostCredits } = body;
  if (kind !== 'voice' && kind !== 'effect') refuse('kind', 'Choose a voice or a sound.');
  const words = typeof body.words === 'string' ? body.words.trim() : '';
  const most = editSoundWordsLimit(kind);
  if (words === '') refuse('words', kind === 'voice' ? 'Write what the voice says.' : 'Say what the sound is.');
  if (words.length > most) refuse('words', `Keep it under ${most.toLocaleString('en-US')} characters.`);
  if (typeof expectedCostCredits !== 'number' || !Number.isInteger(expectedCostCredits) || expectedCostCredits < 1) {
    refuse('expectedCostCredits', 'The price that was shown is missing.');
  }
  if (kind === 'effect') return { ask: { kind, words }, expectedCostCredits };
  const speaker = EDIT_VOICES.find(({ name }) => name === voice);
  if (!speaker) refuse('voice', 'Choose who speaks.');
  return { ask: { kind, words, voice: speaker.name }, expectedCostCredits };
}

export async function startEditSoundForRoute({
  request,
  body,
  userId,
  callerIsGuest = false,
  supabase,
  adminSupabase,
  startVoice = startVoiceoverGeneration,
  startEffect = startSoundEffectGeneration,
}: {
  request: Request;
  body: Record<string, unknown>;
  userId: string;
  callerIsGuest?: boolean;
  supabase: SupabaseClient;
  adminSupabase: SupabaseClient;
  startVoice?: typeof startVoiceoverGeneration;
  startEffect?: typeof startSoundEffectGeneration;
}): Promise<Record<string, unknown>> {
  // Said here as well as at the proxy (route-identity-policy.ts), as every route of an edit does.
  if (callerIsGuest) throw new UnifiedGenerationRequestError('Create an account to use this feature.', 403);
  const { ask, expectedCostCredits } = readEditSoundStart(body);

  const result = await withGenerationStartIdempotency({
    client: adminSupabase,
    userId,
    idempotencyKey: getGenerationStartIdempotencyKey(request, body),
    // What is made, and not the price that was shown: a press sent again after the price moved is
    // answered with the sound it may have started, never with a second one.
    requestHash: hashGenerationStartRequest({ editSound: ask }),
    owner: getGenerationStartLockOwner(request),
    admit: () => enforceBackendRateLimit(adminSupabase, { ...MEDIA_GENERATION_RATE_LIMIT, key: userId }),
    start: (clientRequestKeyHash) => {
      // Never charged above the price shown: a higher one sends the person to look again.
      if (costOf(ask) > expectedCostCredits) throw generationCostChangedError();
      const from = { supabase, creditSupabase: adminSupabase, userId, clientRequestKeyHash };
      if (ask.kind === 'effect') return startEffect({ ...from, model: EFFECT_MODEL, prompt: ask.words });
      const voice = EDIT_VOICES.find(({ name }) => name === ask.voice)?.id;
      return startVoice({ ...from, ...VOICE_SETTINGS, model: VOICE_MODEL, text: ask.words, voice });
    },
  });

  const queued = isQueuedRunHandle(result);
  return {
    success: true,
    predictionId: result.predictionId,
    generationId: result.generationId ?? null,
    status: queued ? 'waiting' : 'processing',
    ...(queued ? { queued: true } : {}),
    remainingCredits: result.remainingCredits,
    cost: result.cost,
    ...(result.idempotentReplay ? { idempotentReplay: true } : {}),
  };
}

export function postEditSoundForRoute(input: UnifiedGenerationRouteInput): Promise<UnifiedGenerationRouteResult> {
  return postPaidStartForRoute(input, {
    start: startEditSoundForRoute,
    logEvent: 'video_edit_sound_start_failed',
    fallbackMessage: 'The sound could not be started.',
  });
}
