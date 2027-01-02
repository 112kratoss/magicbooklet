import { describe, expect, it } from 'vitest';

import { buildMangaLinesPrompt, isLetteredElsewhere, mangaCryIn, mangaLanguageRule, mangaLinesRequest, mangaSpokenRule } from '@/lib/manga-languages';
import { mangaSpeechSeconds } from '@/lib/manga-page-reading';
import {
  MANGA_DEFAULT_LANGUAGE,
  MANGA_LANGUAGES,
  mangaLanguageName,
  readMangaLanguage,
} from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

describe('the languages a Manga to anime film is spoken in', () => {
  it('opens on Japanese, and has no language for a client that names none or one nobody offers', () => {
    expect(mangaLanguageName(MANGA_DEFAULT_LANGUAGE)).toBe('Japanese');
    for (const { id } of MANGA_LANGUAGES) expect(readMangaLanguage(id)).toBe(id);
    for (const value of [undefined, null, '', 'tlh', 7]) expect(readMangaLanguage(value)).toBeNull();
  });

  it('tells the reader the person\'s choice over the lettering and the note, and the lettering where nothing was chosen', () => {
    expect(mangaLanguageRule('ko')).toContain('language: "Korean". The person chose it. Every line of the film is said in it, whatever language the pages are lettered in and whatever the note asks for.');
    expect(mangaLanguageRule(null)).toContain('the lettering\'s, or another when the note asks for one');
  });

  it('has a line translated for what it means and how its speaker talks, in the length its language has room for', () => {
    expect(mangaSpokenRule('ja')).toMatch(/said as the Japanese version of the series would have it: what it means, in the way this person talks .*never word for word/);
    expect(mangaSpokenRule('ja')).toContain('in kana and never in kanji');
    expect(mangaSpokenRule('ja')).toContain('about twenty kana');
    expect(mangaSpokenRule('de')).toContain('(seven words)');
    expect(mangaSpokenRule('de')).not.toContain('kana');
    expect(mangaSpokenRule('fr')).toContain('Never with the word "bras"');
    expect(mangaSpokenRule(null)).toContain('translated only when it is lettered in another');
  });

  it('letters a cry in every language there is to choose, each in letters of its own', () => {
    for (const { id, name } of MANGA_LANGUAGES) expect([name, isLetteredElsewhere(mangaCryIn(name), id)]).toEqual([name, false]);
    // A reading of an app from before the choice names its language itself.
    expect(mangaCryIn('Chinese')).toBe(mangaCryIn('Mandarin Chinese'));
    expect(mangaCryIn('Polish')).toBe('Hah!');
  });

  it('knows a line that was left in another language by its letters', () => {
    expect(isLetteredElsewhere('Get up!', 'ja')).toBe(true);
    expect(isLetteredElsewhere('TVを消せ！', 'ja')).toBe(false);
    expect(isLetteredElsewhere('消せ！', 'zh')).toBe(true);
    expect(isLetteredElsewhere('快走！', 'zh')).toBe(false);
    expect(isLetteredElsewhere('逃げろ', 'fr')).toBe(true);
    expect(isLetteredElsewhere('...!?', 'hi')).toBe(false);
  });

  it('asks for those lines alone, numbered, by what their balloons say', () => {
    expect(buildMangaLinesPrompt('ja')).toContain('bSpoken what the actor says: the line in Japanese and its own script.');
    expect(mangaLinesRequest([
      { kind: 'speech', speaker: 'THE COURIER', words: 'TAKE THE "LONG" ROAD!', spoken: 'Take the long road!' },
      { kind: 'narration', speaker: '', words: '', spoken: 'Night fell.' },
    ])).toBe('1. THE COURIER, speech: "TAKE THE \'LONG\' ROAD!"\n2. A voice, narration: "Night fell."');
  });

  it('times a line by how its language is said', () => {
    // A kanji is two kana to say; alone, it is a Chinese syllable.
    expect(mangaSpeechSeconds('遅かったな')).toBeCloseTo(6 / 6.5 + 0.3);
    expect(mangaSpeechSeconds('你来得太晚了')).toBeCloseTo(6 / 4.5 + 0.3);
    // One long word is not said in a third of a second.
    expect(mangaSpeechSeconds('Selbstverständlich!')).toBeCloseTo(2 / 3 + 0.3);
    expect(mangaSpeechSeconds('¿Quién te crees que eres?')).toBeCloseTo(5 / 3 + 0.3);
    expect(mangaSpeechSeconds('तुम देर से आए हो')).toBeCloseTo(5 / 2.6 + 0.3);
  });
});
