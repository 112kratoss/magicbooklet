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

  it('puts a space after a named picture that ends the prompt', () => {
    expect(pixverseV7ProviderPrompt('A dish is plated, then the camera finds @chef', ['chef']))
      .toBe('A dish is plated, then the camera finds @chef ');
  });

  it('changes nothing else', () => {
    // Already spaced, not a picture of the run, part of a longer word or an address.
    expect(pixverseV7ProviderPrompt('@chef walks in. Then @chef bows.', ['chef'])).toBe('@chef walks in. Then @chef bows.');
    expect(pixverseV7ProviderPrompt('@cook, and @chefs.', ['chef'])).toBe('@cook, and @chefs.');
    expect(pixverseV7ProviderPrompt('@chefA, mail chef@example.com.', ['chef'])).toBe('@chefA, mail chef@example.com.');
    expect(pixverseV7ProviderPrompt('@chef, @dish.', [])).toBe('@chef, @dish.');
  });
});
