import { describe, expect, it } from 'vitest';

import { buildVoiceoverProviderInput, dialogueStability, voiceoverLanguageCode } from '@/lib/voiceover-provider-input';

/**
 * What a voiceover run sends Kie, held to Kie's own pages for the three models
 * (docs/model-api-references/elevenlabs/). Two fields went out as Kie does not take them:
 *
 * - Text-to-Dialogue v3 takes a stability of 0, 0.5 or 1. The app's default is 0.4, and the
 *   workflow node's field steps by 0.1, so most runs sent a value outside the three.
 * - Multilingual v2 takes no language code: "Currently only Turbo v2.5 and Flash v2.5 support
 *   language enforcement. For other models, an error will be returned if language code is
 *   provided." The app sent "en" on every run.
 */

const SPEECH = {
  text: 'Narrate this quickly.',
  voice: 'Rachel',
  languageCode: 'en',
  stability: 0.4,
  similarityBoost: 0.8,
  style: 0,
  speed: 1,
  timestamps: false,
  dialogueTurns: [],
};

const TURNS = [
  { text: 'Did you see the launch?', voice: 'Adam' },
  { text: 'I did. It went well.', voice: 'Rachel' },
];

describe('the stability a dialogue run sends', () => {
  it.each([
    [0, 0],
    [0.1, 0],
    [0.24, 0],
    [0.25, 0.5],
    [0.4, 0.5],
    [0.5, 0.5],
    [0.74, 0.5],
    [0.75, 1],
    [0.9, 1],
    [1, 1],
    // Out of range or not a number: Kie's own default.
    [-1, 0],
    [2, 1],
    [Number.NaN, 0.5],
  ])('%s is sent as %s, the nearest of the three Kie takes', (asked, sent) => {
    expect(dialogueStability(asked)).toBe(sent);
  });
});

describe('a Text-to-Dialogue v3 run', () => {
  it('sends its turns and one of the three stabilities', () => {
    expect(buildVoiceoverProviderInput('text-to-dialogue-v3', { ...SPEECH, dialogueTurns: TURNS })).toEqual({
      dialogue: TURNS,
      stability: 0.5,
      language_code: 'en',
    });
  });

  it('leaves the language to Kie when none is given', () => {
    const input = buildVoiceoverProviderInput('text-to-dialogue-v3', { ...SPEECH, languageCode: '  ', dialogueTurns: TURNS });

    expect(input).not.toHaveProperty('language_code');
  });
});

describe('a Multilingual v2 run', () => {
  it('sends no language code, which Kie refuses for this model', () => {
    const input = buildVoiceoverProviderInput('text-to-speech-multilingual-v2', SPEECH);

    expect(input).not.toHaveProperty('language_code');
    expect(input).toEqual({
      text: 'Narrate this quickly.',
      voice: 'Rachel',
      stability: 0.4,
      similarity_boost: 0.8,
      style: 0,
      speed: 1,
      timestamps: false,
    });
  });
});

describe('a Turbo 2.5 run', () => {
  it('sends the language code and the stability as set', () => {
    expect(buildVoiceoverProviderInput('text-to-speech-turbo-2-5', SPEECH)).toEqual({
      text: 'Narrate this quickly.',
      voice: 'Rachel',
      stability: 0.4,
      similarity_boost: 0.8,
      style: 0,
      speed: 1,
      timestamps: false,
      language_code: 'en',
    });
  });

  it('falls back to Rachel for a blank voice and sends no blank language', () => {
    const input = buildVoiceoverProviderInput('text-to-speech-turbo-2-5', { ...SPEECH, voice: ' ', languageCode: '' });

    expect(input.voice).toBe('Rachel');
    expect(input).not.toHaveProperty('language_code');
  });
});

describe('numbers a creator typed past what Kie takes', () => {
  it.each(['text-to-speech-turbo-2-5', 'text-to-speech-multilingual-v2'] as const)('%s is sent them at the range\'s edge', (model) => {
    const high = buildVoiceoverProviderInput(model, { ...SPEECH, stability: 5, similarityBoost: 3, style: 2, speed: 2 });
    const low = buildVoiceoverProviderInput(model, { ...SPEECH, stability: -1, similarityBoost: -0.2, style: -3, speed: 0.5 });

    expect(high).toMatchObject({ stability: 1, similarity_boost: 1, style: 1, speed: 1.2 });
    expect(low).toMatchObject({ stability: 0, similarity_boost: 0, style: 0, speed: 0.7 });
  });

  it('a value that is no number becomes Kie\'s default', () => {
    const input = buildVoiceoverProviderInput('text-to-speech-turbo-2-5', {
      ...SPEECH, stability: Number.NaN, similarityBoost: Number.NaN, style: Number.NaN, speed: Number.NaN,
    });

    expect(input).toMatchObject({ stability: 0.5, similarity_boost: 0.75, style: 0, speed: 1 });
  });

  it('values inside the range go as typed', () => {
    expect(buildVoiceoverProviderInput('text-to-speech-turbo-2-5', { ...SPEECH, stability: 0.33, speed: 1.15 }))
      .toMatchObject({ stability: 0.33, speed: 1.15 });
  });
});

describe('the language code a creator typed', () => {
  it.each([
    ['text-to-dialogue-v3', 'en', 'en'],
    ['text-to-dialogue-v3', ' EN ', 'en'],
    ['text-to-dialogue-v3', 'en-US', 'en'],
    ['text-to-dialogue-v3', 'pt_BR', 'pt'],
    ['text-to-dialogue-v3', 'fil', 'fil'],
    // Another code for a language the page lists: sent as the page lists it.
    ['text-to-dialogue-v3', 'tl', 'fil'],
    ['text-to-dialogue-v3', 'nb-NO', 'no'],
    ['text-to-dialogue-v3', 'iw', 'he'],
    ['text-to-dialogue-v3', 'cmn', 'zh'],
    // Not on the dialogue page's list: left to Kie's detection.
    ['text-to-dialogue-v3', 'xx', ''],
    ['text-to-dialogue-v3', 'english', ''],
    ['text-to-speech-turbo-2-5', 'EN-gb', 'en'],
    ['text-to-speech-turbo-2-5', 'hi', 'hi'],
    ['text-to-speech-turbo-2-5', 'english', ''],
    ['text-to-speech-turbo-2-5', '', ''],
    ['text-to-speech-multilingual-v2', 'en', ''],
  ] as const)('%s, "%s" is sent as "%s"', (model, typed, sent) => {
    expect(voiceoverLanguageCode(model, typed)).toBe(sent);
  });

  it('a code the model would not take is left out of the request', () => {
    const input = buildVoiceoverProviderInput('text-to-dialogue-v3', { ...SPEECH, languageCode: 'xx', dialogueTurns: TURNS });

    expect(input).not.toHaveProperty('language_code');
  });
});


// docs/model-api-references/elevenlabs/text-to-speech-v4.md: `additionalProperties: false`, so a field of
// the older voices would be refused, and no language code, which the page says to leave out.
describe('an ElevenLabs v4 run', () => {
  it('is sent its words, its voice and two numbers, and nothing else', () => {
    expect(buildVoiceoverProviderInput('text-to-speech-v4', { ...SPEECH, voice: 'EXAVITQu4vr4xnSDxMaL', style: 1, timestamps: true })).toEqual({
      text: 'Narrate this quickly.', voice: 'EXAVITQu4vr4xnSDxMaL', stability: 0.4, similarity_boost: 0.8,
    });
    expect(voiceoverLanguageCode('text-to-speech-v4', 'hi')).toBe('');
  });
});
