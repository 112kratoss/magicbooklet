import { describe, expect, it } from 'vitest';

import {
  ANIME_STUDIO_MAX_RESENDS,
  MOST_DRAWING_BREAKS,
  nextAnimeStudioAction,
  rewriteAfterRefusal,
  sortGenerationFailure,
  sortStartFailure,
  statusAfterWrite,
  type AnimeStudioRunState,
} from '@/lib/anime-studio-run-machine';
import { GENERATION_PICTURE_UNCHECKED_MESSAGE, GENERATION_PROMPT_BLOCKED_MESSAGE } from '@/lib/generation-public-failure';
import { describeProviderFailure, providerRefusalKind } from '@/lib/provider-failure-messages';

// The provider's own words, as Kie's task records gave them on 2026-12-21 (Phase 0).
const KLING_REFUSAL = 'The input or output was flagged as sensitive. Please try again with different inputs.';
const GPT_IMAGE_REFUSAL = 'Sorry, but the image we created may violate OpenAI\'s content policies.';
// What a generation row stores for either: the safety-filter rule's own words.
const STORED_REFUSAL = describeProviderFailure(KLING_REFUSAL);
const STORED_REAL_PERSON = describeProviderFailure('The request failed because the input image \'content[0]\' may contain real person.');

function state(overrides: Partial<AnimeStudioRunState> = {}): AnimeStudioRunState {
  return {
    status: 'filming',
    givenFrame: false,
    drawsFrame: true,
    frame: { generationId: 'frame-1', status: 'succeeded', errorMessage: null },
    video: null,
    rewritesUsed: 0,
    resendsUsed: 0,
    pendingRewrite: null,
    ...overrides,
  };
}

describe('providerRefusalKind', () => {
  it('reads Kling\'s and GPT Image 2\'s refusals, raw and as stored, as the content filter', () => {
    expect(providerRefusalKind(KLING_REFUSAL)).toBe('content_filter');
    expect(providerRefusalKind(GPT_IMAGE_REFUSAL)).toBe('content_filter');
    expect(providerRefusalKind(STORED_REFUSAL)).toBe('content_filter');
  });

  it('reads a likeness refusal as a real person, and anything else as no refusal', () => {
    expect(providerRefusalKind(STORED_REAL_PERSON)).toBe('real_person');
    expect(providerRefusalKind('InputImageSensitiveContentDetected.PolicyViolation')).toBe('real_person');
    expect(providerRefusalKind('Internal server error')).toBeNull();
    expect(providerRefusalKind('')).toBeNull();
  });
});

describe('sortGenerationFailure', () => {
  it('sorts refusals, the prompt gate, glitches and the rest', () => {
    expect(sortGenerationFailure(STORED_REFUSAL)).toBe('content_filter');
    expect(sortGenerationFailure(STORED_REAL_PERSON)).toBe('real_person');
    expect(sortGenerationFailure(GENERATION_PROMPT_BLOCKED_MESSAGE)).toBe('prompt_gate');
    expect(sortGenerationFailure('Request timed out')).toBe('glitch');
    expect(sortGenerationFailure('The provider did not finish this creation in 24 hours.')).toBe('glitch');
    expect(sortGenerationFailure('Image dimensions are too small')).toBe('final');
    expect(sortGenerationFailure(null)).toBe('final');
  });

  // The characters are what the person asked for: a rewrite keeps them, so the
  // scene would be paid for again to be refused again. It ends the run, as it
  // did when no rule knew the words.
  it('ends the run on a copyright refusal, raw or as stored, at the film and at the start', () => {
    const raw = 'The input or output may be related to copyright restrictions. Please replace the material and try again.';
    for (const words of [raw, describeProviderFailure(raw)]) {
      expect(providerRefusalKind(words)).toBe('copyright');
      expect(sortGenerationFailure(words)).toBe('final');
      expect(sortStartFailure('provider_rejected', words)).toBe('final');
    }
  });

  it('rewrites on Kling\'s other wording of the same content refusal', () => {
    expect(sortGenerationFailure('Generation failed because the content includes sensitive information.')).toBe('content_filter');
  });
});

describe('sortStartFailure', () => {
  it('maps each public start failure to what the run does about it', () => {
    expect(sortStartFailure('prompt_blocked', GENERATION_PROMPT_BLOCKED_MESSAGE)).toBe('prompt_gate');
    expect(sortStartFailure('provider_rejected', STORED_REFUSAL)).toBe('content_filter');
    expect(sortStartFailure('provider_rejected', 'Unsupported aspect ratio')).toBe('final');
    expect(sortStartFailure('provider_busy', null)).toBe('busy');
    expect(sortStartFailure('provider_unavailable', null)).toBe('busy');
    expect(sortStartFailure('submission_pending', null)).toBe('pending');
    expect(sortStartFailure('insufficient_credits', null)).toBe('credits');
    expect(sortStartFailure('cost_changed', null)).toBe('price');
    expect(sortStartFailure('invalid_input_media', null)).toBe('final');
    expect(sortStartFailure('invalid_input_media', GENERATION_PICTURE_UNCHECKED_MESSAGE)).toBe('unchecked');
  });
});

describe('nextAnimeStudioAction', () => {
  it('writes, starts, waits and advances along the happy path', () => {
    expect(nextAnimeStudioAction(state({ status: 'writing', frame: null }))).toEqual({ type: 'write' });
    expect(nextAnimeStudioAction(state({ status: 'drawing', frame: null }))).toEqual({ type: 'start', step: 'frame' });
    expect(nextAnimeStudioAction(state({ status: 'drawing', frame: { generationId: 'f', status: 'processing', errorMessage: null } })))
      .toEqual({ type: 'wait', step: 'frame' });
    expect(nextAnimeStudioAction(state({ status: 'drawing' }))).toEqual({ type: 'advance', to: 'filming' });
    expect(nextAnimeStudioAction(state())).toEqual({ type: 'start', step: 'video' });
    expect(nextAnimeStudioAction(state({ video: { generationId: 'v', status: 'processing', errorMessage: null } })))
      .toEqual({ type: 'wait', step: 'video' });
    expect(nextAnimeStudioAction(state({ video: { generationId: 'v', status: 'succeeded', errorMessage: null } })))
      .toEqual({ type: 'succeed', generationId: 'v' });
  });

  it('does nothing for a run that has ended or waits on credits', () => {
    for (const status of ['succeeded', 'failed', 'needs_credits'] as const) {
      expect(nextAnimeStudioAction(state({ status }))).toEqual({ type: 'none' });
    }
  });

  it('rewrites after a refused film, keeping the run\'s frame on the first rewrite', () => {
    expect(nextAnimeStudioAction(state({ video: { generationId: 'v', status: 'failed', errorMessage: STORED_REFUSAL } })))
      .toEqual({ type: 'rewrite', rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false } });
  });

  it('films without the frame on the second rewrite of a film, and never draws a second one (PR 1135 review)', () => {
    // A frame that was made stays charged: drawing another would charge above the price shown.
    expect(nextAnimeStudioAction(state({
      rewritesUsed: 1,
      video: { generationId: 'v', status: 'failed', errorMessage: STORED_REFUSAL },
    }))).toEqual({ type: 'rewrite', rewrite: { level: 2, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, filmWithoutFrame: true } });
    expect(nextAnimeStudioAction(state({
      video: { generationId: 'v', status: 'failed', errorMessage: STORED_REFUSAL },
    }))).toEqual({ type: 'rewrite', rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false } });
  });

  it('never redraws a frame the person gave, and never draws one for a run filmed without', () => {
    const given = state({ givenFrame: true, drawsFrame: false, rewritesUsed: 1, video: { generationId: 'v', status: 'failed', errorMessage: STORED_REFUSAL } });
    expect(nextAnimeStudioAction(given)).toMatchObject({ type: 'rewrite', rewrite: { level: 2, redrawFrame: false, filmWithoutFrame: true } });
    const frameless = state({ drawsFrame: false, frame: null, rewritesUsed: 1, video: { generationId: 'v', status: 'failed', errorMessage: STORED_REFUSAL } });
    expect(nextAnimeStudioAction(frameless)).toEqual({ type: 'rewrite', rewrite: { level: 2, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false } });
  });

  it('rewrites and redraws after a refused frame', () => {
    expect(nextAnimeStudioAction(state({
      status: 'drawing',
      frame: { generationId: 'f', status: 'failed', errorMessage: describeProviderFailure(GPT_IMAGE_REFUSAL) },
    }))).toEqual({ type: 'rewrite', rewrite: { level: 1, refusedStep: 'frame', refusal: 'content_filter', redrawFrame: true } });
  });

  it('rewrites a real-person refusal too: the rewrite gives original faces, it never disguises a likeness', () => {
    expect(nextAnimeStudioAction(state({ video: { generationId: 'v', status: 'failed', errorMessage: STORED_REAL_PERSON } })))
      .toMatchObject({ type: 'rewrite', rewrite: { refusal: 'real_person' } });
  });

  it('stops after two rewrites', () => {
    expect(nextAnimeStudioAction(state({ rewritesUsed: 2, video: { generationId: 'v', status: 'failed', errorMessage: STORED_REFUSAL } })))
      .toEqual({ type: 'fail', reason: 'refused' });
  });

  it('sends a glitched try again up to the cap, then stops', () => {
    const glitched = { generationId: 'v', status: 'failed' as const, errorMessage: 'Gateway timeout' };
    expect(nextAnimeStudioAction(state({ video: glitched }))).toEqual({ type: 'resend', step: 'video' });
    expect(nextAnimeStudioAction(state({ video: glitched, resendsUsed: ANIME_STUDIO_MAX_RESENDS })))
      .toEqual({ type: 'fail', reason: 'provider' });
  });

  it('sends a film that was made and then refused once more as it is, and only then writes it again', () => {
    // Of seven films refused and sent again word for word, four passed (2026-12-26).
    const judged = { generationId: 'v', status: 'failed' as const, errorMessage: STORED_REFUSAL, tookMs: 390_000 };
    expect(nextAnimeStudioAction(state({ video: judged }))).toEqual({ type: 'resend', step: 'video', refused: true });
    expect(nextAnimeStudioAction(state({ video: judged, filmRefusals: 1 })))
      .toEqual({ type: 'rewrite', rewrite: { level: 1, refusedStep: 'video', refusal: 'content_filter', redrawFrame: false, filmJudged: true } });
    // One written again before, for its words or its frame, was never judged as a film: it is sent again too.
    for (const rewritesUsed of [1, 2]) expect(nextAnimeStudioAction(state({ video: judged, rewritesUsed }))).toEqual({ type: 'resend', step: 'video', refused: true });
    expect(nextAnimeStudioAction(state({ video: judged, rewritesUsed: 1, filmRefusals: 1 }))).toMatchObject({ type: 'rewrite', rewrite: { level: 2, filmJudged: true } });
    expect(nextAnimeStudioAction(state({ video: judged, rewritesUsed: 2, filmRefusals: 1 }))).toEqual({ type: 'fail', reason: 'refused' });
    // Its count is not the glitches' one.
    expect(nextAnimeStudioAction(state({ video: judged, resendsUsed: ANIME_STUDIO_MAX_RESENDS }))).toMatchObject({ type: 'resend' });
  });

  it('never sends again what was refused unmade, looks like a real person, or began with a photo of one', () => {
    const refusedAfter = (tookMs?: number, errorMessage = STORED_REFUSAL) => ({ generationId: 'v', status: 'failed' as const, errorMessage, ...(tookMs === undefined ? {} : { tookMs }) });
    for (const video of [refusedAfter(24_000), refusedAfter(), refusedAfter(390_000, STORED_REAL_PERSON)]) {
      const action = nextAnimeStudioAction(state({ video }));
      expect(action.type).toBe('rewrite');
      expect(action).not.toHaveProperty('rewrite.filmJudged');
    }
    expect(nextAnimeStudioAction(state({ video: refusedAfter(390_000), photographed: true }))).toEqual({ type: 'fail', reason: 'refused' });
  });

  it('stops on a failure it does not know', () => {
    expect(nextAnimeStudioAction(state({ video: { generationId: 'v', status: 'failed', errorMessage: 'Unsupported input' } })))
      .toEqual({ type: 'fail', reason: 'provider' });
  });
});

describe('rewriteAfterRefusal', () => {
  it('returns null once the run has used its rewrites', () => {
    expect(rewriteAfterRefusal({ rewritesUsed: 2, givenFrame: false, drawsFrame: true }, 'video', 'content_filter')).toBeNull();
  });
});

describe('statusAfterWrite', () => {
  it('draws after a first write only when the writer asked for a frame and the person gave none', () => {
    expect(statusAfterWrite({ givenFrame: false, pendingRewrite: null, frame: null }, true)).toBe('drawing');
    expect(statusAfterWrite({ givenFrame: false, pendingRewrite: null, frame: null }, false)).toBe('filming');
    expect(statusAfterWrite({ givenFrame: true, pendingRewrite: null, frame: null }, true)).toBe('filming');
  });

  it('follows the rewrite on whether the frame is drawn again', () => {
    const rewrite = { level: 1 as const, refusedStep: 'video' as const, refusal: 'content_filter' as const, redrawFrame: false };
    expect(statusAfterWrite({ givenFrame: false, pendingRewrite: rewrite, frame: null }, true)).toBe('filming');
    expect(statusAfterWrite({ givenFrame: false, pendingRewrite: { ...rewrite, redrawFrame: true }, frame: null }, false)).toBe('drawing');
  });
});

describe('a run whose person turned the editing off', () => {
  const refused = (tookMs: number) => ({ generationId: 'film-1', status: 'failed' as const, errorMessage: STORED_REFUSAL, tookMs });

  it('ends at its first refusal, whatever refused it, with nothing edited and nothing sent again', () => {
    const ended = { type: 'fail', reason: 'refused' };
    for (const tookMs of [10_000, 600_000]) {
      expect(nextAnimeStudioAction(state({ video: refused(tookMs) })).type).not.toBe('fail');
      expect(nextAnimeStudioAction(state({ editIfRefused: false, video: refused(tookMs) }))).toEqual(ended);
    }
    expect(nextAnimeStudioAction(state({ status: 'drawing', editIfRefused: false, frame: refused(10_000) }))).toEqual(ended);
    for (const refusal of ['prompt_gate', 'content_filter', 'real_person'] as const) {
      expect(rewriteAfterRefusal(state({ editIfRefused: false }), 'video', refusal)).toBeNull();
    }
    // Words our own check refused would be told another way by the writer.
    expect(nextAnimeStudioAction(state({ status: 'writing', editIfRefused: false, ideaRefused: true }))).toEqual(ended);
    expect(nextAnimeStudioAction(state({ status: 'writing', editIfRefused: false, ideaRefused: false }))).toEqual({ type: 'write' });
    expect(nextAnimeStudioAction(state({ status: 'writing', ideaRefused: true }))).toEqual({ type: 'write' });
  });

  it('is still sent again when the service only lost it, which is no refusal', () => {
    expect(nextAnimeStudioAction(state({ editIfRefused: false, video: { generationId: 'film-1', status: 'failed', errorMessage: 'Request timed out' } }))).toEqual({ type: 'resend', step: 'video' });
  });
});

describe('the pictures a template draws before its film', () => {
  const drawing = (frame: AnimeStudioRunState['frame'], over: Partial<AnimeStudioRunState> = {}) => nextAnimeStudioAction(state({ status: 'drawing', drawsFrame: false, drawingsLeft: 2, frame, ...over }));
  const failed = (errorMessage: string | null) => ({ generationId: 'picture-1', status: 'failed' as const, errorMessage });

  it('are drawn one after another, each kept, and the film begins after the last', () => {
    expect(drawing(null)).toEqual({ type: 'start', step: 'frame' });
    expect(drawing({ generationId: 'picture-1', status: 'processing', errorMessage: null })).toEqual({ type: 'wait', step: 'frame' });
    expect(drawing({ generationId: 'picture-1', status: 'succeeded', errorMessage: null })).toEqual({ type: 'keepDrawing' });
    expect(drawing(null, { drawingsLeft: 0 })).toEqual({ type: 'advance', to: 'filming' });
  });

  it('are asked for again or left out when refused, whatever the tick box says, and never cost the film a rewrite', () => {
    for (const refusal of [STORED_REFUSAL, STORED_REAL_PERSON, GENERATION_PROMPT_BLOCKED_MESSAGE]) {
      for (const editIfRefused of [true, false]) expect(drawing(failed(refusal), { editIfRefused, rewritesUsed: 2 })).toEqual({ type: 'drawingFailed', refusedBy: refusal === GENERATION_PROMPT_BLOCKED_MESSAGE ? 'check' : 'model' });
    }
    // A copyright refusal ends a film, whose characters are what the person asked for. A picture of ours is done without.
    expect(drawing(failed('This content may violate our copyright policy.'), { drawingsMade: 3 })).toMatchObject({ type: 'drawingFailed' });
  });

  it('end the run where it is not filmed without the one that is refused, once its tries are used', () => {
    // The main character's sheet, with the tick box off (owner, 2027-01-02: "retry 3 times then stop").
    for (const refusal of [STORED_REFUSAL, STORED_REAL_PERSON, GENERATION_PROMPT_BLOCKED_MESSAGE]) {
      for (const drawingTriesLeft of [4, 3, 2]) expect(drawing(failed(refusal), { drawingTriesLeft })).toMatchObject({ type: 'drawingFailed' });
      expect(drawing(failed(refusal), { drawingTriesLeft: 1 })).toEqual({ type: 'fail', reason: 'refused' });
    }
    expect(drawing(failed('Request timed out'), { drawingTriesLeft: 1 })).toEqual({ type: 'drawingFailed' });
  });

  it('are sent again when one breaks, whatever the run has sent again, and never end a run that has one of them', () => {
    for (const broke of ['Request timed out', 'Image generation failed', null]) {
      expect(drawing(failed(broke), { resendsUsed: ANIME_STUDIO_MAX_RESENDS })).toEqual({ type: 'drawingFailed' });
      // The service left it out (`drawingSettled`): the others are made and paid for.
      expect(drawing(failed(broke), { drawingBreaks: MOST_DRAWING_BREAKS - 1, drawingsMade: 7 })).toEqual({ type: 'drawingFailed' });
      // With not one made, the image service is down, and a film without any of them is not what was asked for.
      expect(drawing(failed(broke), { drawingBreaks: MOST_DRAWING_BREAKS - 1, drawingsMade: 0 })).toEqual({ type: 'fail', reason: 'provider' });
    }
  });

  it('are never made again, nor is the film, once the person has deleted what was under way', () => {
    const gone = { generationId: 'picture-1', status: 'failed' as const, errorMessage: null, isDeleted: true as const };
    expect(drawing(gone, { drawingsMade: 2 })).toEqual({ type: 'deleted', step: 'frame' });
    expect(nextAnimeStudioAction(state({ status: 'drawing', frame: gone }))).toEqual({ type: 'deleted', step: 'frame' });
    expect(nextAnimeStudioAction(state({ status: 'filming', video: gone }))).toEqual({ type: 'deleted', step: 'video' });
  });
});
