import { describe, expect, it } from 'vitest';

import { museImageMentionRefusal, museImageProviderPrompt, museProviderPrompt } from '@/lib/muse-prompt';

// docs/model-api-references/muse-video-2-0.md: Muse reads its pictures as @Image1, @Image2 … in
// the order of reference_images, case-sensitively.
describe('museProviderPrompt', () => {
  it('names each picture by its place in the order the pictures are sent', () => {
    expect(museProviderPrompt('@chef plates @dish, then @chef bows.', ['@chef', '@dish']))
      .toBe('@Image1 plates @Image2, then @Image1 bows.');
    expect(museProviderPrompt('@dish first, @chef second.', ['@chef', '@dish']))
      .toBe('@Image2 first, @Image1 second.');
  });

  it('counts past nine without one name swallowing another', () => {
    const handles = Array.from({ length: 10 }, (_, index) => `@p${index + 1}`);
    expect(museProviderPrompt('@p1 meets @p10.', handles)).toBe('@Image1 meets @Image10.');
  });

  it('leaves the rest of the prompt alone', () => {
    // A longer handle, an email-like word and a picture with no handle keep their text.
    expect(museProviderPrompt('@chefs greet @chef at chef@example.com.', ['@chef', null]))
      .toBe('@chefs greet @Image1 at chef@example.com.');
    // The creator's own @Image2 is already Meta's grammar and passes through.
    expect(museProviderPrompt('The clip opens exactly on @Image2.', [null, null]))
      .toBe('The clip opens exactly on @Image2.');
    expect(museProviderPrompt('A quiet harbour at dawn.', [])).toBe('A quiet harbour at dawn.');
  });
});

// docs/model-api-references/muse-image-2-0.md: every @ImageN must have a picture behind it, and each
// time one is written counts toward the ten pictures a request may hold.
describe('museImageProviderPrompt', () => {
  const pictures = (count: number) => Array.from({ length: count }, (_, index) => `@p${index + 1}`);

  it('names pictures by place and lets a name repeat while the count allows it', () => {
    expect(museImageProviderPrompt('@p1 beside @p2, lit like @p2.', pictures(2)))
      .toEqual({ prompt: '@Image1 beside @Image2, lit like @Image2.', undeclaredMentions: [] });
  });

  it('writes a repeated name without its @ once repeats would pass ten', () => {
    expect(museImageProviderPrompt('@p1 beside @p10, @p1 lit like @p10.', pictures(10)))
      .toEqual({ prompt: '@Image1 beside @Image10, Image1 lit like Image10.', undeclaredMentions: [] });
    // Nine pictures and one repeat make ten, which is allowed; two repeats do not.
    expect(museImageProviderPrompt('@p1 and @p1.', pictures(9)).prompt).toBe('@Image1 and @Image1.');
    expect(museImageProviderPrompt('@p1, @p1 and @p1.', pictures(9)).prompt).toBe('@Image1, Image1 and Image1.');
  });

  it('reports a name with no picture behind it, once, and says so in plain words', () => {
    expect(museImageProviderPrompt('@Image1, @Image3, @Image3 and @Image0.', [null]).undeclaredMentions)
      .toEqual(['@Image3', '@Image0']);
    expect(museImageProviderPrompt('A mug like @Image1.', []).undeclaredMentions).toEqual(['@Image1']);
    expect(museImageMentionRefusal(['@Image3'], 1))
      .toBe('Muse Image 2.0 reads @Image3 as an attached picture, and this run has one. Mention a picture by its @name, or attach it.');
    expect(museImageMentionRefusal(['@Image1', '@Image2'], 0)).toContain('@Image1, @Image2 as an attached picture, and this run has none.');
  });
});
