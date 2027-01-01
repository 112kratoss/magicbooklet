import { describe, expect, it } from 'vitest';

import { compilePromptWithElements, replacePromptHandles } from '@/lib/image-elements';
import { kling4ProviderPrompt } from '@/lib/kling-4-prompt';
import { museImageProviderPrompt } from '@/lib/muse-prompt';
import { referenceMediaPromptNames } from '@/lib/reference-media-names';
import { wholeSavedPrompt } from '@/lib/whole-saved-prompt';

const HERO = [{ id: 'el-1', displayName: 'Hero', handle: '@hero', storagePath: null }];
/** As Postgres' `left(prompt, 5000)` cut it: by character. */
const cut = (prompt: string) => [...prompt].slice(0, 5000).join('');
const long = (ending: string, filler = 'She walks on through the rain. ') => `${filler.repeat(200)}${ending}`;
const read = (prompt: string | null, compiledPrompt?: unknown, model = 'happywan') =>
  wholeSavedPrompt({ prompt, model, workflowSettings: compiledPrompt === undefined ? {} : { compiledPrompt } });

describe('wholeSavedPrompt', () => {
  it('reads the rest of a cut prompt from the one the run was sent', () => {
    const prompt = long('@hero stops at the door.');
    expect(read(cut(prompt), prompt)).toBe(prompt);
    const withLegend = compilePromptWithElements(prompt, HERO, 'video');
    expect(withLegend).not.toBe(prompt);
    expect(read(cut(prompt), withLegend)).toBe(prompt);
  });

  it('counts characters as the database did, so an emoji does not hide a cut', () => {
    const prompt = long('The end.', 'She walks on 🌧️ through the rain. ');
    expect(cut(prompt).length).toBeGreaterThan(5000);
    expect(read(cut(prompt), prompt)).toBe(prompt);
  });

  it('leaves a prompt that was never cut alone', () => {
    const prompt = 'She walks in.';
    expect(read(prompt, `${prompt} And more.`)).toBe(prompt);
    const whole = long('The end.');
    expect(read(whole, `${whole} And more.`)).toBe(whole);
    expect(read(null, whole)).toBe('');
  });

  it('keeps the saved prompt where the run kept no other, or one cut or worded otherwise', () => {
    const saved = cut(long('The end.'));
    expect(read(saved)).toBe(saved);
    expect(read(saved, 42)).toBe(saved);
    expect(read(saved, saved)).toBe(saved);
    expect(read(saved, compilePromptWithElements(`${saved.slice(0, 4990)}@hero`, HERO, 'video'))).toBe(saved);
    expect(read(saved, `Another prompt. ${long('The end.', 'He runs. '.repeat(4))}`)).toBe(saved);
  });

  it('hands back no name a picture was only sent under', () => {
    const prompt = long('@hero stops at the door.');
    const sent = kling4ProviderPrompt(prompt, ['@hero']).prompt;
    expect(sent).toContain('@image_1 stops');
    expect(read(cut(prompt), sent, 'kling-4.0-image')).toBe(cut(prompt));
    const muse = museImageProviderPrompt(prompt, ['@hero']).prompt;
    expect(muse).toContain('@Image1 stops');
    expect(read(cut(prompt), muse, 'muse-image-2.0')).toBe(cut(prompt));
    // With no picture named past the cut, there is nothing to misname.
    const plain = long('The door closes.');
    expect(read(cut(plain), plain, 'kling-4.0-image')).toBe(plain);
  });

  it('hands back no such name where the cut fell inside it', () => {
    // The cut left "@", or "@i", of @hero, which is also how the name it was sent under starts.
    for (const [handle, kept] of [['@hero', 1], ['@image_hero', 2], ['@image_hero', 7]] as const) {
      const prompt = `${'x'.repeat(4999 - kept)} ${handle} stops at the door.`;
      const sent = kling4ProviderPrompt(prompt, [handle]).prompt;
      expect(cut(prompt).endsWith(handle.slice(0, kept))).toBe(true);
      expect(sent.startsWith(cut(prompt))).toBe(true);
      expect(read(cut(prompt), sent, 'kling-4.0-image')).toBe(cut(prompt));
    }
  });

  it('hands back the prompt as typed where a clip was sent under its model’s own word', () => {
    // As long as the cut to the character, so nothing but its words says it was saved whole.
    const prompt = `Redraw @street_dance as anime. ${'x'.repeat(4969)}`;
    expect([...prompt]).toHaveLength(5000);
    const names = referenceMediaPromptNames('happywan', { clips: ['@street_dance'], tracks: [] });
    const sent = replacePromptHandles(prompt, names);
    expect(sent.startsWith('Redraw Video1 as anime.')).toBe(true);
    expect(read(prompt, sent)).toBe(prompt);
    expect(read(prompt, compilePromptWithElements(sent, HERO, 'video'))).toBe(prompt);
  });

  it('leaves out a legend an older run saved in the prompt itself', () => {
    const prompt = long('@hero stops at the door.');
    const sent = compilePromptWithElements(prompt, HERO, 'image');
    expect(cut(sent).startsWith('Reference elements:')).toBe(true);
    expect(read(cut(sent), sent, 'nano-banana-2')).toBe(prompt);
  });
});
