/**
 * The voices and the sounds an edit can have made: who can speak, and what may be asked for. Read by the
 * page that offers them and by the route that starts them (video-edit-sound-start-service.ts), so neither
 * offers what the other refuses. Runs in the browser and on the server.
 *
 * The voices are the ones Kie lists for ElevenLabs v4 (docs/model-api-references/elevenlabs/text-to-speech-v4.md),
 * named by their ids, which is how their samples are kept too. What each sounds like is in video-edit-words.ts.
 */

export const EDIT_VOICES = [
  { name: 'Sarah', id: 'EXAVITQu4vr4xnSDxMaL' },
  { name: 'George', id: 'JBFqnCBsd6RMkjVDRZzb' },
  { name: 'Jessica', id: 'cgSgspJ2msm6clMCkdW9' },
  { name: 'Brian', id: 'nPczCjzI2devNBz1zQrb' },
  { name: 'Lily', id: 'pFZP5JQG7iQjIQuC4Bku' },
  { name: 'Harry', id: 'SOYHLrjzK2X1ezoPC6cr' },
  { name: 'Alice', id: 'Xb7hH8MSUJpSbSDYk0k2' },
  { name: 'Daniel', id: 'onwK4e9ZLuTAKqWW03F9' },
  { name: 'Laura', id: 'FGY2WhTYpPnrIDTdsKH5' },
  { name: 'Adam', id: 'pNInz6obpgDQGcFmaJgB' },
  { name: 'Matilda', id: 'XrExE9yKIg1WjnnlVkGX' },
  { name: 'Callum', id: 'N2lVS1w4EtoT3dr4eOWO' },
  { name: 'River', id: 'SAz9YHcvj6GT2YYXdXww' },
  { name: 'Bill', id: 'pqHfZKP75CvOlQylNhV4' },
  { name: 'Charlie', id: 'IKne3meq5aSn9XLyUdCD' },
  { name: 'Liam', id: 'TX3LPaxmHKxFdv7VOQHJ' },
  { name: 'Will', id: 'bIHbv24MWmeRgasZH58o' },
  { name: 'Chris', id: 'iP95p4xoKVk53GoZ742B' },
  { name: 'Eric', id: 'cjVigY5qzO86Huf0OWal' },
  { name: 'Roger', id: 'CwhRBWXzGAHq8TQ4Fs17' },
] as const;
export type EditVoice = (typeof EDIT_VOICES)[number];
export type EditVoiceName = EditVoice['name'];

/** A line spoken by a voice, as its maker recorded it. Free, and played from where Kie keeps them. */
export const EDIT_VOICE_SAMPLES_ORIGIN = 'https://static.aiquickdraw.com';
export const editVoiceSample = (voice: EditVoice): string => `${EDIT_VOICE_SAMPLES_ORIGIN}/elevenlabs/voice/${voice.id}.mp3`;

export const EDIT_MADE_SOUND_LIMITS = {
  /** Characters a voice speaks at once: about five minutes of it. */
  voiceWords: 5000,
  /** What Suno reads of a description (docs/model-api-references/suno-sounds.md). */
  effectWords: 500,
} as const;

/** What an edit asks to have made. */
export type EditSoundAsk =
  | { kind: 'voice'; words: string; voice: EditVoiceName }
  | { kind: 'effect'; words: string };

export const editSoundWordsLimit = (kind: EditSoundAsk['kind']): number => (
  kind === 'voice' ? EDIT_MADE_SOUND_LIMITS.voiceWords : EDIT_MADE_SOUND_LIMITS.effectWords
);

/** What the sounds cost, as the server says it: the editor holds no price of its own. */
export interface EditSoundPrices {
  /** What a voice costs by how many characters it speaks. Each price holds up to and with `characters`, the shortest first. */
  voice: Array<{ characters: number; costCredits: number }>;
  effect: number;
}

/** What these words cost. Nothing written yet costs what the shortest line does. */
export function editSoundCost(prices: EditSoundPrices, { kind, words }: Pick<EditSoundAsk, 'kind' | 'words'>): number | null {
  if (kind === 'effect') return prices.effect;
  const { length } = words.trim();
  return prices.voice.find(({ characters }) => length <= characters)?.costCredits ?? null;
}

/** What a sound is called on the row: its words, without how they are said. */
export function editSoundName({ words }: Pick<EditSoundAsk, 'words'>): string {
  const line = (text: string) => text.replace(/\s+/gu, ' ').trim();
  return line(words.replace(/\[[^\]]*\]/gu, ' ')) || line(words);
}

/** Characters a voice speaks in a second, at an easy pace. */
const SPOKEN_A_SECOND = 15;
/** Letters that are a whole syllable, or two: a third as many are spoken in a second. */
const LONG_LETTERS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const spokenLength = (words: string): number => words.length + 2 * (words.match(LONG_LETTERS)?.length ?? 0);
/** What a sound is given room for until it says how long it is. */
const EFFECT_ROOM_S = 4;

/** Seconds a sound stands at until it is here and says its own length. */
export const editSoundRoom = (ask: Pick<EditSoundAsk, 'kind' | 'words'>): number => (
  ask.kind === 'voice' ? Math.max(1, Math.round((spokenLength(editSoundName(ask)) / SPOKEN_A_SECOND) * 10) / 10) : EFFECT_ROOM_S
);
