import { describe, expect, it } from 'vitest';

import { kling45ReferencePrompt, kling4ProviderPrompt, kling4UndeclaredMentionRefusal } from '@/lib/kling-4-prompt';

/**
 * Kling 4.0 rejects a request whose prompt has an @ naming no material it declares
 * (docs/model-api-references/kling-4-0.md): pictures are `@image_N` by place. A run without
 * pictures declares nothing a prompt could name (the start refuses `@first_frame` earlier, as
 * an unknown element).
 */
describe('the prompt Kling 4.0 is sent', () => {
  const tenPictures = ['@chef', null, null, null, null, null, null, null, null, '@dish'];

  it('names each picture by its place, and leaves a picture with no handle unnamed', () => {
    expect(kling4ProviderPrompt('@chef hands @dish over, then @chef bows.', tenPictures)).toEqual({
      prompt: '@image_1 hands @image_10 over, then @image_1 bows.',
      undeclaredMentions: [],
    });
  });

  it('reads @image_10 as the tenth picture, not the first one run on', () => {
    expect(kling4ProviderPrompt('@image_10 and @image_1, then @image_1.', tenPictures).undeclaredMentions).toEqual([]);
    expect(kling4ProviderPrompt('@image_11 waves.', tenPictures).undeclaredMentions).toEqual(['@image_11']);
    expect(kling4ProviderPrompt('@image_1x waves.', tenPictures).undeclaredMentions).toEqual(['@image_1x']);
  });

  it('declares nothing for a run without pictures, frames or text', () => {
    expect(kling4ProviderPrompt('From @first_frame the camera rises.', []).undeclaredMentions).toEqual(['@first_frame']);
    expect(kling4ProviderPrompt('@image_1 waves.', []).undeclaredMentions).toEqual(['@image_1']);
  });

  it('reports every other @ once, as written, spelled as Kie spells its names', () => {
    expect(kling4ProviderPrompt('Meet @Chef @ noon; mail chef@example.com, @Chef again.', []).undeclaredMentions)
      .toEqual(['@Chef', '@', '@example.com']);
    expect(kling4ProviderPrompt('@Image_1 waves.', tenPictures).undeclaredMentions).toEqual(['@Image_1']);
    expect(kling4ProviderPrompt('A plain prompt with no mentions.', [])).toEqual({
      prompt: 'A plain prompt with no mentions.',
      undeclaredMentions: [],
    });
  });

  it('says how to fix a refused prompt, by whether the run has pictures to name', () => {
    expect(kling4UndeclaredMentionRefusal(['@Chef', '@'], 2)).toBe(
      'Kling 4.0 reads every @ as a mention of an attached picture. Mention a reference by its @name, or take the @ out of @Chef, "@".',
    );
    expect(kling4UndeclaredMentionRefusal(['@Chef'], 0)).toBe(
      'Kling 4.0 reads every @ as a mention of an attached reference picture, and this run has none. Take the @ out of @Chef.',
    );
  });
});

// docs/model-api-references/kling-4-5-preview.md, "Reference pictures": a draft's prompt must name every
// picture, "even if there is only one"; any other run may leave some out.
describe('the prompt Kling 4.5 is sent with reference pictures', () => {
  it('names pictures by place and leaves any other @ alone', () => {
    expect(kling45ReferencePrompt('@hero meets @rival at gym@9.', ['@hero', '@rival'], { draft: false }))
      .toBe('@image_1 meets @image_2 at gym@9.');
  });

  it('names what a draft leaves out in one line at its end, and only then', () => {
    expect(kling45ReferencePrompt('@hero runs.', ['@hero', '@rival', null], { draft: true }))
      .toBe('@image_1 runs.\n\nReference pictures: @image_2, @image_3.');
    expect(kling45ReferencePrompt('A quiet street.', [null], { draft: true }))
      .toBe('A quiet street.\n\nReference picture: @image_1.');
    expect(kling45ReferencePrompt('@hero meets @rival.', ['@hero', '@rival'], { draft: true })).toBe('@image_1 meets @image_2.');
    expect(kling45ReferencePrompt('@hero runs.', ['@hero', '@rival'], { draft: false })).toBe('@image_1 runs.');
  });
});
