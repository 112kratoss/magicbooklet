import { describe, expect, it } from 'vitest';

import { museVideoProviderPrompt } from '@/lib/muse-video-prompt';

// docs/model-api-references/muse-video-2-0.md: Muse reads its pictures as @Image1, @Image2 … in
// the order of reference_images, case-sensitively.
describe('museVideoProviderPrompt', () => {
  it('names each picture by its place in the order the pictures are sent', () => {
    expect(museVideoProviderPrompt('@chef plates @dish, then @chef bows.', ['@chef', '@dish']))
      .toBe('@Image1 plates @Image2, then @Image1 bows.');
    expect(museVideoProviderPrompt('@dish first, @chef second.', ['@chef', '@dish']))
      .toBe('@Image2 first, @Image1 second.');
  });

  it('counts past nine without one name swallowing another', () => {
    const handles = Array.from({ length: 10 }, (_, index) => `@p${index + 1}`);
    expect(museVideoProviderPrompt('@p1 meets @p10.', handles)).toBe('@Image1 meets @Image10.');
  });

  it('leaves the rest of the prompt alone', () => {
    // A longer handle, an email-like word and a picture with no handle keep their text.
    expect(museVideoProviderPrompt('@chefs greet @chef at chef@example.com.', ['@chef', null]))
      .toBe('@chefs greet @Image1 at chef@example.com.');
    // The creator's own @Image2 is already Meta's grammar and passes through.
    expect(museVideoProviderPrompt('The clip opens exactly on @Image2.', [null, null]))
      .toBe('The clip opens exactly on @Image2.');
    expect(museVideoProviderPrompt('A quiet harbour at dawn.', [])).toBe('A quiet harbour at dawn.');
  });
});
