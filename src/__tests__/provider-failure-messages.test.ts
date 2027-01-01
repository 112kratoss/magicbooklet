import { describe, expect, it } from 'vitest';

import {
  describeKnownProviderRefusal,
  describeProviderFailure,
  isRetryableProviderFailure,
  providerRefusalKind,
  readProviderFailureReason,
  UNKNOWN_PROVIDER_FAILURE,
} from '@/lib/provider-failure-messages';

describe('describeProviderFailure', () => {
  // Both strings are verbatim Kie responses observed on 2026-09-02: five
  // Seedance generations were rejected at input moderation, and the two models
  // reported the identical cause in formats sharing no common substring.
  const SEEDANCE_2_REJECTION =
    "The request failed because the input image 'content[0]' may contain real person.";
  const SEEDANCE_2_5_REJECTION = 'InputImageSensitiveContentDetected.PolicyViolation';

  it('rewrites the prose likeness rejection into something a creator can act on', () => {
    const described = describeProviderFailure(SEEDANCE_2_REJECTION);

    expect(described).not.toBe(SEEDANCE_2_REJECTION);
    expect(described).toContain('reference image');
    expect(described).toContain('real person');
    // The provider's own framing leaks implementation detail the creator has no
    // way to act on.
    expect(described).not.toContain('content[0]');
  });

  it('rewrites the dotted machine code to the same guidance', () => {
    // The two models disagree on format but not on cause, so a creator hitting
    // either must be told the same thing.
    expect(describeProviderFailure(SEEDANCE_2_5_REJECTION)).toBe(
      describeProviderFailure(SEEDANCE_2_REJECTION),
    );
    expect(describeProviderFailure(SEEDANCE_2_5_REJECTION)).not.toContain('PolicyViolation');
  });

  it('matches the rejection regardless of case or surrounding text', () => {
    expect(describeProviderFailure('inputimagesensitivecontentdetected.policyviolation')).toBe(
      describeProviderFailure(SEEDANCE_2_5_REJECTION),
    );
    expect(
      describeProviderFailure('Task failed: the input image may contain a real person, aborting.'),
    ).toBe(describeProviderFailure(SEEDANCE_2_REJECTION));
  });

  it('passes an unrecognised provider message through untouched', () => {
    // A new provider message must reach the operator verbatim rather than be
    // flattened into a wrong explanation.
    expect(describeProviderFailure('Upstream model capacity exceeded.')).toBe(
      'Upstream model capacity exceeded.',
    );
  });

  it('falls back to a generic display message for a blank reason', () => {
    expect(describeProviderFailure(null)).toBe(UNKNOWN_PROVIDER_FAILURE);
    expect(describeProviderFailure(undefined)).toBe(UNKNOWN_PROVIDER_FAILURE);
    expect(describeProviderFailure('   ')).toBe(UNKNOWN_PROVIDER_FAILURE);
  });

  it('trims surrounding whitespace off a passed-through message', () => {
    expect(describeProviderFailure('  Upstream timeout.  ')).toBe('Upstream timeout.');
  });
});

describe('a model\'s own safety refusal', () => {
  // Verbatim failure reasons stored on production generations, 2026-09-17 to
  // 2026-11-30. Each passed through untouched: GPT Image 2's named OpenAI and spoke
  // as "we" for the model's maker, and Flux's blamed a "website".
  const GPT_IMAGE_2_REFUSAL = "Sorry, but the image we created may violate OpenAI's content policies.";
  const FLUX_2_PRO_REFUSAL = 'your prompt was flagged by website as violating content policies.';
  const NANO_BANANA_2_REFUSAL = 'The input or output was flagged as sensitive. Please try again with different inputs.';
  // OpenAI's documented refusal for its image API, not yet seen through Kie.
  const OPENAI_API_REFUSAL = 'Your request was rejected as a result of our safety system.';
  const REFUSALS = [GPT_IMAGE_2_REFUSAL, FLUX_2_PRO_REFUSAL, NANO_BANANA_2_REFUSAL, OPENAI_API_REFUSAL];

  it('rewrites every shape into one message in Magic Booklet\'s own words', () => {
    const described = describeProviderFailure(GPT_IMAGE_2_REFUSAL);

    expect(described).toContain('safety check');
    expect(described).toContain('Change your prompt');
    for (const refusal of REFUSALS) {
      expect(describeProviderFailure(refusal)).toBe(described);
    }
  });

  it('names no provider and no one else\'s policy', () => {
    for (const refusal of REFUSALS) {
      const described = describeProviderFailure(refusal);
      expect(described).not.toMatch(/openai|google|website|content polic/i);
    }
  });

  it('leaves the credits to the creator pages, which already say they are back', () => {
    expect(describeProviderFailure(GPT_IMAGE_2_REFUSAL)).not.toMatch(/credit/i);
  });

  it('matches regardless of case, apostrophe or surrounding text', () => {
    const described = describeProviderFailure(GPT_IMAGE_2_REFUSAL);
    expect(describeProviderFailure('Task failed: the image may violate OpenAI’s content policy')).toBe(described);
    expect(describeProviderFailure('FLAGGED AS SENSITIVE')).toBe(described);
  });

  it('is stored rewritten, so no creator page ever shows the provider\'s words', () => {
    expect(readProviderFailureReason({ failMsg: GPT_IMAGE_2_REFUSAL })).toBe(
      describeProviderFailure(GPT_IMAGE_2_REFUSAL),
    );
  });

  it('is not offered as the same run again, in the provider\'s words or the stored rewrite', () => {
    for (const refusal of REFUSALS) {
      expect(isRetryableProviderFailure(refusal)).toBe(false);
    }
    expect(isRetryableProviderFailure(describeProviderFailure(GPT_IMAGE_2_REFUSAL))).toBe(false);
  });

  it('keeps the likeness refusal, which says more, ahead of it', () => {
    expect(describeProviderFailure('InputImageSensitiveContentDetected.PolicyViolation')).toContain('real person');
  });
});

describe('a refusal worded another way', () => {
  // The providers' own words, none of them known until 2026-12-30: a creator
  // read them as they came and was offered the same run again.
  it.each([
    ['Kling 4.5 Preview', 'Generation failed because the content includes sensitive information.'],
    ['Seedance 2 Mini, the prompt', "The request failed because the input text 'content[1]' may contain sensitive information."],
    ['Seedance 2 Mini, the clip', 'The request failed because the output video may contain sensitive information.'],
    ['Seedream 5.5', 'The request failed because the output image may contain sensitive information.'],
    ['Kling 2.6', 'The uploaded content contains material that violates our guidelines. Please adjust it and try again. If you have any questions, please contact customer support.'],
    ['Nano Banana 2', 'Google declined to generate an image for this request. Please adjust the prompt and try again.'],
  ])('reads %s\'s as the model\'s own content check', (_model, words) => {
    expect(providerRefusalKind(words)).toBe('content_filter');
    expect(describeProviderFailure(words)).toBe(describeProviderFailure('flagged as sensitive'));
    expect(isRetryableProviderFailure(words)).toBe(false);
  });

  const COPYRIGHT = [
    ['Seedance 2 Mini', 'The request failed because the output video may be related to copyright restrictions.'],
    ['Kling 4.5 Preview', 'The input or output may be related to copyright restrictions. Please replace the material and try again.'],
    ['HappyWan', 'The input or output may involve intellectual property infringement and was rejected. Please adjust the prompt or input media and try again.'],
  ] as const;

  it.each(COPYRIGHT)('says %s\'s copyright refusal in our words, and points to another model', (_model, words) => {
    const described = describeProviderFailure(words);

    expect(providerRefusalKind(words)).toBe('copyright');
    expect(described).toBe(describeProviderFailure(COPYRIGHT[0][1]));
    expect(described).toMatch(/copyrighted character/);
    expect(described).toMatch(/different model/);
    expect(described).not.toMatch(/credit|request failed/i);
    // Models differ far more than tries do, so another model is offered first.
    expect(isRetryableProviderFailure(words)).toBe(false);
    expect(isRetryableProviderFailure(described)).toBe(false);
    expect(providerRefusalKind(described)).toBe('copyright');
  });

  it.each([
    'Internal Error',
    'Internal Error, Please try again later.',
    'Image fetch failed. Check access settings or use our File Upload API instead.',
    'The upstream API service timed out and no results were returned, please try again.',
    'A reference image has an unsupported aspect ratio. Use an image between 2:5 and 5:2.',
  ])('leaves a failure that is no refusal alone: %s', (words) => {
    expect(providerRefusalKind(words)).toBeNull();
    expect(describeProviderFailure(words)).toBe(words);
    expect(isRetryableProviderFailure(words)).toBe(true);
  });
});

describe('describeKnownProviderRefusal', () => {
  // The lookup a start refused at submission reads (getPublicGenerationStartFailure):
  // a rule's words for a refusal it knows, and nothing for any other text, so the
  // start's own classification goes on.
  it('gives the rule\'s words for a refusal a rule knows', () => {
    const veoRefusal = 'Your prompt was flagged by Website as violating content policies.';
    expect(describeKnownProviderRefusal(veoRefusal)).toBe(describeProviderFailure(veoRefusal));
    expect(describeKnownProviderRefusal('InputImageSensitiveContentDetected.PolicyViolation')).toContain('real person');
  });

  it('knows a rule\'s own words, which a refusal is stored in and a step reads again', () => {
    for (const raw of ['Your prompt was flagged by Website as violating content policies.', 'InputImageSensitiveContentDetected.PolicyViolation']) {
      const words = describeProviderFailure(raw);
      expect(describeKnownProviderRefusal(words)).toBe(words);
      expect(describeKnownProviderRefusal(`  ${words}  `)).toBe(words);
    }
  });

  it.each([
    ['unknown text', 'Upstream model capacity exceeded.'],
    ['blank text', '   '],
    ['null', null],
    ['undefined', undefined],
  ])('gives nothing for %s, where describeProviderFailure passes it through or falls back', (_name, raw) => {
    expect(describeKnownProviderRefusal(raw)).toBeNull();
  });
});

describe('readProviderFailureReason', () => {
  // The reason to *store*: the provider's own words, rewritten for creators, or
  // null when the task carries none. A placeholder is not a reason, and because
  // `settle_generation_failed` keeps a stored reason only against a blank one, a
  // stored placeholder would also be able to erase a real reason.
  const SEEDANCE_2_5_REJECTION = 'InputImageSensitiveContentDetected.PolicyViolation';

  it('reads the market failMsg and the Veo errorMessage', () => {
    expect(readProviderFailureReason({ failMsg: 'Upstream timeout.' })).toBe('Upstream timeout.');
    expect(readProviderFailureReason({ errorMessage: 'Upstream timeout.' })).toBe('Upstream timeout.');
  });

  it('prefers failMsg when a task carries both fields', () => {
    expect(readProviderFailureReason({ failMsg: 'Market reason.', errorMessage: 'Veo reason.' })).toBe(
      'Market reason.',
    );
  });

  it('rewrites a recognised rejection exactly as describeProviderFailure does', () => {
    expect(readProviderFailureReason({ failMsg: SEEDANCE_2_5_REJECTION })).toBe(
      describeProviderFailure(SEEDANCE_2_5_REJECTION),
    );
  });

  it('returns null rather than a placeholder when the task carries no reason', () => {
    for (const task of [null, undefined, 'failed', {}, { failMsg: '   ' }, { failMsg: null, errorMessage: '' }]) {
      expect(readProviderFailureReason(task)).toBeNull();
    }
  });

  it('never reads the response envelope', () => {
    // A code-200 Kie body carries `msg: "success"` at the top level. Only the
    // task object's own fields explain a failure.
    expect(readProviderFailureReason({ code: 200, msg: 'success' })).toBeNull();
  });
});

describe('isRetryableProviderFailure', () => {
  // A creator page shows Try again only where the same run can get past the failure.
  it('knows the likeness refusal meets the same run again, in the provider\'s words or the stored rewrite', () => {
    const rejection = "The request failed because the input image 'content[0]' may contain real person.";
    expect(isRetryableProviderFailure(rejection)).toBe(false);
    expect(isRetryableProviderFailure('InputImageSensitiveContentDetected.PolicyViolation')).toBe(false);
    expect(isRetryableProviderFailure(describeProviderFailure(rejection))).toBe(false);
  });

  it('leaves every other failure open to a retry', () => {
    for (const message of [UNKNOWN_PROVIDER_FAILURE, 'Upstream timeout', '', null, undefined]) {
      expect(isRetryableProviderFailure(message)).toBe(true);
    }
  });
});
