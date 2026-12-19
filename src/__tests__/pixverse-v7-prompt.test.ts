import { describe, expect, it } from 'vitest';

import { pixverseV7ProviderPrompt } from '@/lib/pixverse-v7-prompt';

// docs/model-api-references/pixverse-v7.md: a picture is called as `@` + its ref_name, followed
// by a space.
describe('pixverseV7ProviderPrompt', () => {
  it('puts a space between a named picture and the punctuation after it', () => {
    expect(pixverseV7ProviderPrompt('Close on @chef, who lifts @dish.', ['chef', 'dish']))
      .toBe('Close on @chef , who lifts @dish .');
    expect(pixverseV7ProviderPrompt('(@chef’s hands)', ['chef'])).toBe('(@chef ’s hands)');
  });

  it('changes nothing else', () => {
    // Already spaced, at the end, not a picture of the run, part of a longer word or an address.
    expect(pixverseV7ProviderPrompt('@chef walks in. Then @chef', ['chef'])).toBe('@chef walks in. Then @chef');
    expect(pixverseV7ProviderPrompt('@cook, and @chefs.', ['chef'])).toBe('@cook, and @chefs.');
    expect(pixverseV7ProviderPrompt('@chefA, mail chef@example.com.', ['chef'])).toBe('@chefA, mail chef@example.com.');
    expect(pixverseV7ProviderPrompt('@chef, @dish.', [])).toBe('@chef, @dish.');
  });
});
