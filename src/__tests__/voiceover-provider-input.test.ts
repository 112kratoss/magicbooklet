import { describe, expect, it } from 'vitest';

import { buildVoiceoverProviderInput, dialogueStability } from '@/lib/voiceover-provider-input';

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
