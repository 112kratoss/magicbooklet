import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS } from '@/lib/models';
import { MOTION_CLIP_NAME, mediaTooShortMessage } from '../../ugc-mobile/lib/model-catalog/protocol';
import {
  promptLimitViolation,
  providerPromptMaxLength,
  startPromptMaxLength,
  type ProviderPromptRun,
} from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

/**
 * What Kie refuses in a run's prompt and reference media, for each app model, as its
 * model pages documented them on 2026-10-20 (docs.kie.ai/market/…, read for the model
 * check-up recorded in archive/model-checkup-2026-10-20; the prompt limits read again on
 * 2026-12-13). Kie answers a createTask it refuses with an error inside HTTP 200, after
 * the start has held the run's credits, so the run fails and is refunded. The start
 * services ask these first, before any hold.
 *
 * The prompt rules live in ugc-mobile/lib/model-catalog/provider-prompt-limits.ts, which
 * both creators read too, so a creator meets a model's limit while typing: this module
 * holds the starts to them, naming each model as the creators do. A start first holds the
 * prompt as written to `startPromptMaxLength`: the shared GENERATION_PROMPT_MAX_LENGTH, or
 * GENERATION_PROMPT_CEILING for a model whose provider takes more, whose rule then holds
 * the prompt as sent to its own figure.
 */
export { providerPromptMaxLength, startPromptMaxLength };
export type { ProviderPromptRun };

function hasRule<T>(rules: Readonly<Record<string, T>>, modelId: string): boolean {
  return Object.hasOwn(rules, modelId);
}

/** The name the creators show for a model, so a refusal says which model it is. */
function modelDisplayName(modelId: string): string {
  for (const models of [IMAGE_MODELS, VIDEO_MODELS, MOTION_MODELS] as const) {
    if (Object.hasOwn(models, modelId)) {
      return (models as Record<string, { displayName: string }>)[modelId].displayName;
    }
  }
  return modelId;
}

/**
 * Why the provider would refuse the prompts a run sends it, in words for the creator
 * that name the model and the limit, or null when it would take them.
 */
export function providerPromptViolation(modelId: string, run: ProviderPromptRun): string | null {
  return promptLimitViolation(modelId, modelDisplayName(modelId), run);
}

/**
 * The shortest reference media each model's provider takes, in seconds, by what the
 * file is to the run: a reference clip or track, a Kling 3.0 named video element, or
 * a motion-control performance.
 */
export type ReferenceMediaRole = 'video' | 'audio' | 'element' | 'motion';

const REFERENCE_MEDIA_MIN_SECONDS: Readonly<Record<string, Partial<Record<ReferenceMediaRole, number>>>> = {
  // bytedance/seedance-2, -fast, -mini: "Single video duration [2, 15] s" (:217), audio the same (:248).
  'seedance-2': { video: 2, audio: 2 },
  'seedance-2-fast': { video: 2, audio: 2 },
  'seedance-2-mini': { video: 2, audio: 2 },
  // bytedance/seedance-2-5: video "[2, 30] seconds" (:238), audio the same (:259).
  'seedance-2-5': { video: 2, audio: 2 },
  // bytedance/seedance-2-6: video "[2, 30] seconds" (:226), audio the same (:247);
  // bytedance/seedance-2-5-flash: video (:238) and audio (:262) the same.
  'seedance-2-6': { video: 2, audio: 2 },
  'seedance-2-5-flash': { video: 2, audio: 2 },
  // bytedance/seedance-2-6-flash: video "[2, 30] seconds" (:226), audio the same (:249).
  'seedance-2-6-flash': { video: 2, audio: 2 },
  // magi-2/reference-to-video: each clip and each track "2–30 seconds long" (:132, :146).
  'magi-2': { video: 2, audio: 2 },
  // minimax-h3/reference-to-video: each clip and track "2 to 15 seconds" (:134, :153).
  'minimax-h3': { video: 2, audio: 2 },
  // wan/2-7-r2v: reference_voice "Duration: 1 to 10 seconds" (:166).
  'wan-2.7': { audio: 1 },
  // wan/3-0-video and -prime: each reference clip "must be 1–15 seconds", each audio track
  // 1–15 s (docs/model-api-references/wan-3-0.md:26-28).
  'wan-3.0': { video: 1, audio: 1 },
  'wan-3.0-prime': { video: 1, audio: 1 },
  // happywan/video and -prime: each reference clip "2–45 seconds" (happywan/video:196-202), each
  // track the same (:212-216; docs/model-api-references/happywan.md).
  'happywan': { video: 2, audio: 2 },
  'happywan-prime': { video: 2, audio: 2 },
  // kling-3.0/video: a video element's "duration must be at least 3 seconds" (:179-180, :229).
  'kling-3.0-video': { element: 3 },
  // kling-2.6/motion-control and kling-3.0/motion-control: "Between 3-30 seconds per video"
  // (motion-control:51, :188; motion-control-v3:45).
  'kling-2.6': { motion: 3 },
  'kling-3.0': { motion: 3 },
};

/**
 * What a file is to a run, as the start holds it to its provider's shortest: any track is
 * reference audio, a clip of a motion run is its performance, a clip in Kling 3.0's
 * `videoElements` slot is a named element, and any other clip a reference clip. The catalog
 * start judges each input by it, and the release CLI holds a published minimum to the role's.
 */
export function referenceMediaRole(
  runKind: 'image' | 'video' | 'motion',
  slotKey: string,
  mediaKind: 'video' | 'audio',
): ReferenceMediaRole {
  if (mediaKind === 'audio') return 'audio';
  if (runKind === 'motion') return 'motion';
  return slotKey === 'videoElements' ? 'element' : 'video';
}

/**
 * The shortest file the model's provider takes in that role, in seconds, or undefined where it
 * states none. The catalog publishes it on the slot the role travels in (`minDurationSeconds`),
 * so both creators hold a run to the minimum this module refuses it by.
 */
export function referenceMediaMinSeconds(modelId: string, role: ReferenceMediaRole): number | undefined {
  return hasRule(REFERENCE_MEDIA_MIN_SECONDS, modelId) ? REFERENCE_MEDIA_MIN_SECONDS[modelId][role] : undefined;
}

/**
 * What a refusal calls the files of a role, as the slot they travel in is labelled (the creators
 * build the same words from the slot's label: `catalogInputTooShort`): "Reference videos",
 * "Reference audio", "Video elements", and a motion run's one "Reference video".
 */
const REFERENCE_MEDIA_NOUNS: Readonly<Record<ReferenceMediaRole, { group: string; one: string }>> = {
  video: { group: 'reference videos', one: 'Reference video' },
  audio: { group: 'reference audio', one: 'Reference audio' },
  element: { group: 'video elements', one: 'Video element' },
  motion: { group: 'reference video', one: MOTION_CLIP_NAME },
};

/**
 * The shortest file the start takes in a catalog slot, as it judges the file by what it is to the
 * run (`referenceMediaRole`), or undefined where it holds none. The catalog publishes it on the slot
 * (`minDurationSeconds`), and the release CLI holds a published one to it.
 */
export function referenceMediaSlotMinSeconds(
  modelId: string,
  runKind: 'image' | 'video' | 'motion',
  slotKey: string,
  mediaKind: 'video' | 'audio',
): number | undefined {
  return referenceMediaMinSeconds(modelId, referenceMediaRole(runKind, slotKey, mediaKind));
}

/**
 * What the start calls a catalog slot's files when it refuses one as too short ("reference videos"):
 * the creators say it from the slot's label, lowercased (`catalogInputTooShort`), so a slot that
 * publishes a minimum must be labelled in these words, as the release CLI holds it.
 */
export function referenceMediaSlotNoun(
  runKind: 'image' | 'video' | 'motion',
  slotKey: string,
  mediaKind: 'video' | 'audio',
): string {
  return REFERENCE_MEDIA_NOUNS[referenceMediaRole(runKind, slotKey, mediaKind)].group;
}

export type ReferenceMediaLength = {
  role: ReferenceMediaRole;
  /** Its length in seconds. A missing or non-positive length is one nobody knows, and is not judged. */
  durationSeconds?: number | null;
  /**
   * False when the length is the whole seconds a run is priced at, not the file's own
   * measure: the refusal then names the minimum only.
   */
  exact?: boolean;
  /** What the creator calls it. */
  label?: string | null;
};

/**
 * Why the provider would refuse a run's reference media for being too short, in words
 * for the creator, or null when every length it knows is long enough. The words are
 * `mediaTooShortMessage`'s, which both creators say before Generate too.
 */
export function referenceMediaLengthViolation(
  modelId: string,
  media: readonly ReferenceMediaLength[],
): string | null {
  if (!hasRule(REFERENCE_MEDIA_MIN_SECONDS, modelId)) return null;
  const minimums = REFERENCE_MEDIA_MIN_SECONDS[modelId];
  const placeByRole = new Map<ReferenceMediaRole, number>();
  for (const item of media) {
    const place = (placeByRole.get(item.role) ?? 0) + 1;
    placeByRole.set(item.role, place);
    const minimum = minimums[item.role];
    const length = item.durationSeconds;
    if (minimum === undefined || typeof length !== 'number' || !Number.isFinite(length) || length <= 0) continue;
    if (length >= minimum) continue;

    const nouns = REFERENCE_MEDIA_NOUNS[item.role];
    const what = `${modelDisplayName(modelId)} ${nouns.group}`;
    if (item.exact === false) return mediaTooShortMessage(what, minimum);
    const label = item.label?.trim()
      || (item.role === 'motion' ? nouns.one : `${nouns.one} ${place}`);
    return mediaTooShortMessage(what, minimum, { label, durationSeconds: length });
  }
  return null;
}

/**
 * The track formats each model's provider takes, by the extension of the link's path, which is
 * all Kie reads of a track before taking it: a wan/3-0-video createTask refused any `.m4a` link
 * with "File type not supported", one with a `?token=` query and one nobody could fetch
 * included, and took a `.wav` (zero-cost probe, 2026-11-02, recorded in
 * archive/ios-audio-mime-aliases-2026-11-02). The rest is Kie's pages as read on 2026-11-02:
 * "wav, mp3" for Seedance 2, 2 Fast, 2 Mini and Wan 3.0 (that record's docs-2026-11-02/), MiniMax
 * H3's "WAV, MP3" and Wan 2.7's `reference_voice` "wav, mp3"
 * (archive/convert-refused-tracks-2026-11-02/evidence/), and Seedance 2.5's "wav, mp3, aac, ogg".
 * They replace the older capture's list for Seedance 2 (docs/model-api-references/bytedance/,
 * which named audio/mp4 too). A model with no entry sends no track.
 */
const REFERENCE_TRACK_FORMATS: Readonly<Record<string, readonly string[]>> = {
  'seedance-2': ['wav', 'mp3'],
  'seedance-2-fast': ['wav', 'mp3'],
  'seedance-2-mini': ['wav', 'mp3'],
  'seedance-2-5': ['wav', 'mp3', 'aac', 'ogg'],
  // bytedance/seedance-2-6 "Format: wav, mp3, aac, ogg" (:243); -2-5-flash "Format: wav, mp3"
  // (:258), read 2026-12-21.
  'seedance-2-6': ['wav', 'mp3', 'aac', 'ogg'],
  'seedance-2-5-flash': ['wav', 'mp3'],
  // bytedance/seedance-2-6-flash "Format: wav, mp3, aac, ogg" (:245), read 2026-12-24.
  'seedance-2-6-flash': ['wav', 'mp3', 'aac', 'ogg'],
  // magi-2/reference-to-video: "MP3 / WAV" (:145), read 2026-12-24.
  'magi-2': ['wav', 'mp3'],
  'minimax-h3': ['wav', 'mp3'],
  // wan/2-7-r2v's one `reference_voice`.
  'wan-2.7': ['wav', 'mp3'],
  'wan-3.0': ['wav', 'mp3'],
  'wan-3.0-prime': ['wav', 'mp3'],
  // happywan/video: reference_audio_urls "MP3 / WAV" (:212).
  'happywan': ['wav', 'mp3'],
  'happywan-prime': ['wav', 'mp3'],
};

/** The extensions of the tracks the model's provider takes, or undefined where it sends none. */
export function providerReferenceTrackFormats(modelId: string): readonly string[] | undefined {
  return hasRule(REFERENCE_TRACK_FORMATS, modelId) ? REFERENCE_TRACK_FORMATS[modelId] : undefined;
}

/**
 * The extension of a track link's path, as written ('' when it has none), or null when the
 * track is no link the provider fetches: a prepared provider asset goes by its id.
 */
export function referenceTrackLinkExtension(link: string): string | null {
  let pathname: string;
  try {
    const url = new URL(link);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    pathname = url.pathname;
  } catch {
    return null;
  }
  const fileName = pathname.slice(pathname.lastIndexOf('/') + 1);
  const dot = fileName.lastIndexOf('.');
  return dot < 0 ? '' : fileName.slice(dot + 1);
}
