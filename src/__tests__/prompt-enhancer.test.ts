import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  applyPromptEnhancementSafeguards,
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  buildPromptStrategyGuidance,
  buildWorkflowPromptFieldGuidance,
  callPromptEnhancer,
  getPromptEnhancementCost,
  PROMPT_ENHANCER_CALLER_MARGIN_MS,
  PROMPT_ENHANCER_DEFAULT_DEADLINE_MS,
  PROMPT_ENHANCER_HEDGE_AFTER_MS,
  PROMPT_ENHANCER_MAX_DEADLINE_MS,
  PROMPT_ENHANCER_WAIT_HEADER,
  resolvePromptEnhancementAgent,
  resolvePromptEnhancerDeadlineMs,
  resolvePromptScenario,
} from '@/lib/prompt-enhancer';
import { inspectPromptQuality } from '@/lib/prompt-quality';
import { PROMPT_ENHANCER_FIXTURES } from '@/__tests__/fixtures/prompt-enhancer-fixtures';
import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../../ugc-mobile/lib/model-catalog/protocol';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('prompt enhancement price', () => {
  it('debits the one price both apps print on their Enhance buttons', () => {
    expect(getPromptEnhancementCost()).toBe(PROMPT_ENHANCEMENT_COST_CREDITS);
    expect(PROMPT_ENHANCEMENT_COST_CREDITS).toBe(2);
  });
});

describe('how long the enhancer waits for Kie', () => {
  /** An answer of the first writer, Terra, in Kie's Responses envelope. */
  const answer = (text: string, extra: Record<string, unknown> = {}) => new Response(
    JSON.stringify({
      status: 'completed',
      output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
      ...extra,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );

  /** An ask Kie never answers: it ends only when its signal is aborted. */
  const hangUntilAborted = (init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
  });

  let deadlines: AbortController[];
  let timeoutSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // The clock the deadline is read from and the hedge timer move only when a test moves them.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    // These hold the first writer's own second ask. The second writer, which is asked after a
    // failure where it is on, has its own file (prompt-enhancer-fallback-writer.test.ts).
    vi.stubEnv('PROMPT_ENHANCER_FALLBACK_DISABLED', '1');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Each send's deadline is a signal the test ends by hand.
    deadlines = [];
    timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const deadline = new AbortController();
      deadlines.push(deadline);
      return deadline.signal;
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('bounds a send by its caller’s deadline and lets it go when the deadline passes', async () => {
    let requestInit: RequestInit | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init;
      return answer('Enhanced product prompt');
    }));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 25_000 })).resolves.toEqual({
      enhancedPrompt: 'Enhanced product prompt',
    });
    expect(timeoutSpy).toHaveBeenCalledWith(25_000);
    expect(requestInit?.signal?.aborted).toBe(false);
    deadlines[0].abort();
    expect(requestInit?.signal?.aborted).toBe(true);
  });

  it('asks Kie again when it has not answered in 12 s, keeps the first answer and lets the stuck ask go', async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init!.signal!);
      return signals.length === 1 ? hangUntilAborted(init) : answer('Answered on the second ask');
    });
    vi.stubGlobal('fetch', fetchMock);

    const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
    await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS - 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered on the second ask' });
    expect(PROMPT_ENHANCER_HEDGE_AFTER_MS).toBe(12_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // The second ask gets what is left of the same deadline, not a new one.
    expect(timeoutSpy.mock.calls).toEqual([[45_000], [33_000]]);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  // 501 is Kie's own "Generation Failed"; 524 is Cloudflare's timeout in front of Kie.
  it.each([500, 501, 503, 524])('asks again at once when Kie answers %i', async (status) => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('internal error, please try again later', { status }))
      .mockResolvedValueOnce(answer('Answered on the second ask'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 })).resolves.toEqual({
      enhancedPrompt: 'Answered on the second ask',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks again at once when Kie wraps a server error in a 200', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ code: 500, msg: 'internal error' }), { status: 200 }))
      .mockResolvedValueOnce(answer('Answered on the second ask'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 })).resolves.toEqual({
      enhancedPrompt: 'Answered on the second ask',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    { what: 'an empty balance', response: () => new Response('insufficient balance', { status: 402 }), error: 'Kie API returned 402' },
    { what: 'a rate limit, which a second ask would meet again', response: () => new Response('rate limited', { status: 429 }), error: 'Kie API returned 429' },
    { what: 'a field it rejects', response: () => new Response('bad field', { status: 422 }), error: 'Kie API returned 422' },
    {
      what: 'an answer with no text and no code',
      response: () => answer(''),
      error: 'Invalid response from Kie API: no completed answer from Terra',
    },
    {
      what: 'an answer cut short',
      response: () => answer('{"sceneGoal":"half', { status: 'incomplete' }),
      error: 'Invalid response from Kie API: no completed answer from Terra',
    },
  ])('does not ask again after $what, however long is left', async ({ response, error }) => {
    const fetchMock = vi.fn(async () => response());
    vi.stubGlobal('fetch', fetchMock);

    const failure = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toThrow(error);
    await vi.advanceTimersByTimeAsync(45_000);
    await failure;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks at most twice, and reports what the first ask met', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('first failure', { status: 503 }))
      .mockResolvedValueOnce(new Response('second failure', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toThrow('Kie API returned 503: first failure');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends nothing more once too little of the deadline is left to be answered', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('internal error', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 1_500 }))
      .rejects.toThrow('Kie API returned 500: internal error');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up at the deadline when neither ask is answered, naming the whole wait', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => hangUntilAborted(init));
    vi.stubGlobal('fetch', fetchMock);

    const failure = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 25_000 }))
      .rejects.toMatchObject({
        name: 'ExternalServiceTimeoutError',
        message: 'KIE prompt enhancer request timed out after 25000ms.',
      });
    await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(25_000 - PROMPT_ENHANCER_HEDGE_AFTER_MS);
    for (const deadline of deadlines) {
      deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    }

    await failure;
    expect(timeoutSpy.mock.calls).toEqual([[25_000], [13_000]]);
  });

  it('falls back to an unconstrained answer when Kie rejects the schema, within the same deadline', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      return bodies.length === 1
        ? new Response('text.format is not supported', { status: 400 })
        : answer('Answered without the schema');
    });
    vi.stubGlobal('fetch', fetchMock);

    const enhanced = callPromptEnhancer('system prompt', 'user prompt', {
      deadlineMs: 45_000,
      responseSchema: { type: 'object' },
    });

    await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered without the schema' });
    expect(bodies[0]).toHaveProperty('text');
    expect(bodies[1]).not.toHaveProperty('text');
    expect(timeoutSpy.mock.calls).toEqual([[45_000], [45_000]]);
  });

  it('reports the rejection itself when too little is left to fall back', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('text.format is not supported', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(callPromptEnhancer('system prompt', 'user prompt', {
      deadlineMs: 1_500,
      responseSchema: { type: 'object' },
    })).rejects.toThrow('Kie API returned 400: text.format is not supported');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the deadline each caller gets', () => {
  const headers = (entries: Record<string, string>) => new Headers(entries);

  it('holds a caller that states no wait to the 30 s every app gives a request', () => {
    expect(PROMPT_ENHANCER_DEFAULT_DEADLINE_MS).toBe(30_000 - PROMPT_ENHANCER_CALLER_MARGIN_MS);
    expect(resolvePromptEnhancerDeadlineMs(headers({}))).toBe(PROMPT_ENHANCER_DEFAULT_DEADLINE_MS);
    expect(resolvePromptEnhancerDeadlineMs(headers({ 'x-magicbooklet-client': 'mobile' })))
      .toBe(PROMPT_ENHANCER_DEFAULT_DEADLINE_MS);
  });

  it('never waits longer than the caller states, nor longer than the budget', () => {
    expect(resolvePromptEnhancerDeadlineMs(headers({ [PROMPT_ENHANCER_WAIT_HEADER]: '20000' })))
      .toBe(20_000 - PROMPT_ENHANCER_CALLER_MARGIN_MS);
    expect(resolvePromptEnhancerDeadlineMs(headers({ [PROMPT_ENHANCER_WAIT_HEADER]: '600000' })))
      .toBe(PROMPT_ENHANCER_MAX_DEADLINE_MS);
  });

  // An iPhone may stop waiting at 60 s whatever the app's timer says, and the budget's clock
  // starts only once admission, sign-in and the body are done (review of #1123, 2026-12-20).
  it('keeps the whole budget under the 60 s an iPhone may wait, with 7 s for the rest of the request', () => {
    expect(PROMPT_ENHANCER_MAX_DEADLINE_MS).toBe(53_000);
    expect(PROMPT_ENHANCER_MAX_DEADLINE_MS + 7_000).toBeLessThanOrEqual(60_000);
  });

  // 2026-12-20, 01:20 IST: Terra alone took 46 s to rewrite a 5,000-character Kling 4.5 Preview
  // brief for a 20 s clip while Kie's Gemini answered code 500, and the 45 s budget refunded it.
  it('gives the app and the web, which state 70 s, room for Terra\'s 46 s on a long brief', () => {
    expect(resolvePromptEnhancerDeadlineMs(headers({ [PROMPT_ENHANCER_WAIT_HEADER]: '70000' })))
      .toBeGreaterThan(46_000);
  });

  it('reads a wait that is not a whole positive number of ms as no wait at all', () => {
    // AbortSignal.timeout throws on a fractional delay.
    for (const stated of ['', 'soon', '-5', '0', '20000.5', 'Infinity', '1e400']) {
      expect(resolvePromptEnhancerDeadlineMs(headers({ [PROMPT_ENHANCER_WAIT_HEADER]: stated })))
        .toBe(PROMPT_ENHANCER_DEFAULT_DEADLINE_MS);
    }
  });

  it('gives the app, which states the wait the contract pins, the whole budget with time to spare', () => {
    const { clientWait } = mobileApiContract.endpoints.enhancePrompt;
    expect(clientWait.header).toBe(PROMPT_ENHANCER_WAIT_HEADER);
    expect(resolvePromptEnhancerDeadlineMs(headers({
      'x-magicbooklet-client': 'mobile',
      [clientWait.header]: String(clientWait.timeoutMs),
    }))).toBe(PROMPT_ENHANCER_MAX_DEADLINE_MS);
    expect(PROMPT_ENHANCER_MAX_DEADLINE_MS + PROMPT_ENHANCER_CALLER_MARGIN_MS).toBeLessThanOrEqual(clientWait.timeoutMs);
  });
});

describe('prompt enhancer strategy', () => {
  it.each(PROMPT_ENHANCER_FIXTURES)('resolves scenario for $name', (fixture) => {
    expect(resolvePromptScenario(fixture.medium, fixture.selectedModel, fixture.context)).toBe(
      fixture.expectedScenario
    );
  });

  it.each(PROMPT_ENHANCER_FIXTURES)('builds scenario-aware guidance for $name', (fixture) => {
    const guidance = buildPromptStrategyGuidance({
      medium: fixture.medium,
      selectedModel: fixture.selectedModel,
      context: fixture.context,
      includeExamples: true,
    });

    for (const expected of fixture.expectedIncludes) {
      expect(guidance).toContain(expected);
    }

    for (const excluded of fixture.expectedExcludes ?? []) {
      expect(guidance).not.toContain(excluded);
    }
  });

  it('says which @names are a clip’s and a track’s, and that each stands in place of the file’s number', () => {
    const named = [
      { handle: '@mira', displayName: 'Mira' },
      { handle: '@dance', displayName: 'Dance', kind: 'video' as const },
      { handle: '@song', displayName: 'Song', kind: 'audio' as const },
    ];
    const told = buildEnhancerSystemPrompt('video', 'happywan', { duration: 5, elementReferences: named }, '@mira does @dance to @song');
    expect(told).toContain('- Named reference elements: @mira (Mira), @dance (Dance, a reference clip), @song (Song, a reference track)');
    expect(told).toContain('write the @handle in place of its number ("Video 1", "Audio 1"), never both');

    // A run of pictures alone reads as it did.
    const pictures = buildEnhancerSystemPrompt('video', 'happywan', { duration: 5, elementReferences: named.slice(0, 1) }, '@mira dances');
    expect(pictures).toContain('- Named reference elements: @mira (Mira)\n');
    expect(pictures).not.toContain('in place of its number');
  });

  // The start writes the model's own name for a clip or a track where its @handle stands, so a rewrite that
  // named one both ways was sent "Video1 (Video1)", and the sentence a dropped @handle was given back in,
  // written for a picture's subject, asked for a clip to be preserved as it is (2026-12-28 review).
  describe('a clip’s and a track’s @handle after the rewrite', () => {
    const DANCE = { handle: '@dance', displayName: 'Dance', kind: 'video' as const };
    const WALK = { handle: '@walk', displayName: 'Walk', kind: 'video' as const };
    const SONG = { handle: '@song', displayName: 'Song', kind: 'audio' as const };
    const MIRA = { handle: '@mira', displayName: 'Mira' };
    const safeguarded = (original: string, rewritten: string, elementReferences = [MIRA, DANCE, WALK, SONG], model = 'happywan') => (
      applyPromptEnhancementSafeguardsWithMetadata(original, rewritten, { elementReferences }, model).enhancedPrompt
    );

    it.each([
      ['its number, with the handle in brackets', 'She moves as in Video1 (@dance), slow push in.', 'She moves as in @dance, slow push in.'],
      ['the handle, with its number in brackets', 'She moves as in @dance (Video 1), slow push in.', 'She moves as in @dance, slow push in.'],
      ['both, one after the other', 'Video1 @dance gives the steps. Video1, @dance, is loose. Video1: @dance leads.', '@dance gives the steps. @dance is loose. @dance leads.'],
      ['one as the other', 'Video1 is @dance: take only the steps.', '@dance: take only the steps.'],
      ['its number at a line’s end and the handle on the next', 'Steps: Video1\n@dance leads.', 'Steps: @dance\n@dance leads.'],
      ['its number alone', 'She moves as in Video1. Keep the pace of video 1’s last beat.', 'She moves as in @dance. Keep the pace of @dance’s last beat.'],
    ])('is the one name of a clip the writer called by %s', (_, rewritten, expected) => {
      expect(safeguarded('She moves like @dance', rewritten)).toBe(expected);
    });

    it('goes by each file’s place among its own kind, and leaves what the creator did not name as it was written', () => {
      expect(safeguarded('@mira moves like @walk to @song', '@mira moves as in Video2, not Video1, to Audio1; Video21 is no clip of hers.'))
        .toBe('@mira moves as in @walk, not Video1, to @song; Video21 is no clip of hers.');
      expect(safeguarded('She moves like Video1', 'She moves as in Video1.')).toBe('She moves as in Video1.');
      // A shape is no clip's number: the creator was shown "a square @dance:1".
      expect(safeguarded('She moves like @dance', 'A square video 1:1 where she moves as in Video1: slow, then fast.'))
        .toBe('A square video 1:1 where she moves as in @dance: slow, then fast.');
    });

    it('follows the words each model reads its files by', () => {
      expect(safeguarded('Redraw @dance as anime', 'Redraw the reference video as anime. Keep everything else the same.', [DANCE], 'gemini-omni-video'))
        .toBe('Redraw @dance as anime. Keep everything else the same.');
      expect(safeguarded('She speaks as @song does', 'She speaks in the reference voice.', [SONG], 'wan-2.7')).toBe('She speaks in @song.');
      expect(safeguarded('She moves like @dance', 'Video 1 (@dance) controls body movement and timing only.', [DANCE], 'minimax-h3'))
        .toBe('@dance controls body movement and timing only.');
    });

    it('is given back in words that ask for no more than the reference, where the rewrite dropped it', () => {
      expect(safeguarded('She moves like @dance to @song', 'She spins across the quay.')).toBe('She spins across the quay. Refer to @dance and @song.');
      // A picture's stays with the picture's own words.
      expect(safeguarded('@mira moves like @dance', 'She spins across the quay.'))
        .toBe('She spins across the quay. Preserve the named reference elements @mira exactly as referenced. Refer to @dance.');
    });

    it('says once that a name was restored, and nothing where the rewrite kept it', () => {
      const codes = (rewritten: string) => applyPromptEnhancementSafeguardsWithMetadata('She moves like @dance', rewritten, { elementReferences: [DANCE] }, 'happywan')
        .appliedSafeguards.map(({ code }) => code);
      expect(codes('She moves as in Video1.')).toEqual(['restored_named_handles']);
      expect(codes('She moves like @dance.')).toEqual([]);
    });
  });

  it('tells a writer whose model reads files by place to leave an @handle alone', () => {
    for (const model of ['happywan', 'wan-3.0']) {
      const told = buildEnhancerSystemPrompt('video', model, { duration: 5, elementReferences: [{ handle: '@dance', displayName: 'Dance', kind: 'video' }] }, 'She moves like @dance');
      expect(told).toContain('one the creator named with an @handle goes by the @handle alone');
      expect(told).not.toContain('are the only handle the model reads');
    }
  });

  it('asks for a mention of an attached picture, and not of a clip or a track, which its number names', () => {
    const codes = (elementReferences: Array<{ handle: string; displayName: string; kind?: 'video' | 'audio' }>, prompt: string) => (
      inspectPromptQuality({ medium: 'video', selectedModel: 'happywan', prompt, context: { duration: 5, elementReferences } })
        .warnings.map((warning) => warning.code)
    );
    const clip = { handle: '@dance', displayName: 'Dance', kind: 'video' as const };
    const picture = { handle: '@mira', displayName: 'Mira' };

    expect(codes([clip], 'She moves as in Video1, slow push in.')).not.toContain('references_not_mentioned');
    expect(codes([picture], 'She walks the quay, slow push in.')).toContain('references_not_mentioned');
    // The clip's mention does not stand in for the picture's.
    expect(codes([picture, clip], 'She moves like @dance, slow push in.')).toContain('references_not_mentioned');
    expect(codes([picture, clip], '@mira moves like @dance, slow push in.')).not.toContain('references_not_mentioned');
  });

  it('only adds text rendering guidance when the image prompt asks for text', () => {
    const withText = buildEnhancerSystemPrompt(
      'image',
      'nano-banana-2',
      { aspectRatio: '1:1' },
      'Create a poster and the text reads SALE'
    );
    const withoutText = buildEnhancerSystemPrompt(
      'image',
      'nano-banana-2',
      { aspectRatio: '1:1' },
      'Create a founder portrait in the studio'
    );

    expect(withText).toContain('Text rendering guidance:');
    expect(withoutText).not.toContain('Text rendering guidance:');
    expect(withText).toContain('ImagePromptSpec schema');
  });

  it('only includes Google Search grounding guidance when it is enabled', () => {
    const grounded = buildPromptStrategyGuidance({
      medium: 'image',
      selectedModel: 'nano-banana-2',
      context: { googleSearch: true },
    });
    const notGrounded = buildPromptStrategyGuidance({
      medium: 'image',
      selectedModel: 'nano-banana-2',
      context: { googleSearch: false },
    });

    expect(grounded).toContain('Google Search grounding is enabled');
    expect(notGrounded).not.toContain('Google Search grounding is enabled');
  });

  it('routes video enhancement through model-specific agents', () => {
    expect(resolvePromptEnhancementAgent('kling-3.0-video').id).toBe('kling-video-director');
    expect(resolvePromptEnhancementAgent('kling-3.0/video').id).toBe('kling-video-director');
    expect(resolvePromptEnhancementAgent('seedance-2').id).toBe('seedance-2-reference-director');
    expect(resolvePromptEnhancementAgent('veo-3.1').id).toBe('veo-31-director');

    const guidance = buildEnhancerSystemPrompt(
      'video',
      'veo-3.1',
      { duration: 8, hasStartImage: true, hasEndImage: true },
      'Turn the product box into the final hero setup'
    );

    expect(guidance).toContain('Enhancement agent: Veo 3.1 director (veo-31-director)');
    expect(guidance).toContain('For first/last frames, describe the transition mechanics');
  });

  it('flags risky video prompts before expensive generation', () => {
    const inspection = inspectPromptQuality({
      medium: 'video',
      selectedModel: 'veo-3.1',
      prompt: 'Cool cinematic video then it opens then it explodes and says "buy now"',
      context: { duration: 8, sound: true },
    });

    expect(inspection.qualityScore).toBeLessThan(100);
    expect(inspection.warnings.map((warning) => warning.code)).toEqual(
      expect.arrayContaining([
        'too_many_events_for_duration',
        'missing_camera_intent',
        'veo_quoted_dialogue',
      ])
    );
  });

  it('builds structured image artifacts for Nano Banana 2 with concise readable-text output', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'image',
      'nano-banana-2',
      JSON.stringify({
        subject: 'a founder holding a serum bottle',
        setting: 'a bright daylight studio',
        composition: 'centered portrait composition',
        cameraFraming: 'eye-level medium shot',
        lighting: 'soft diffused window light',
        materialDetail: 'natural skin texture and crisp glass reflections',
        readableText: {
          exactText: 'SALE',
          placement: 'on the poster header',
          treatment: 'clean sans-serif lettering',
        },
        finish: 'polished commercial finish',
      }),
      { aspectRatio: '9:16' },
      'Founder poster with SALE text'
    );

    expect(artifacts.plannerMode).toBe('structured-image');
    expect(artifacts.compiledPrompt).toContain('a founder holding a serum bottle');
    expect(artifacts.compiledPrompt).toContain('Include readable text "SALE"');
    expect(artifacts.compiledPrompt).toContain('polished commercial finish');
  });

  it('builds richer image artifacts for Nano Banana Pro with reference anchors', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'image',
      'nano-banana-pro',
      JSON.stringify({
        subject: 'a premium skincare product hero still',
        setting: 'on a marble vanity in a warm editorial bathroom',
        composition: 'clean poster-style layout with strong negative space',
        cameraFraming: 'three-quarter product framing',
        lighting: 'soft golden-hour light',
        materialDetail: 'tactile packaging detail and crisp glass highlights',
        referenceAnchors: ['the attached creator identity', 'the exact product packaging'],
        readableText: {
          exactText: 'Build Your Routine',
          placement: 'as the top headline',
          treatment: 'high-contrast premium sans-serif typography',
        },
        constraints: ['the branding legible', 'the product label unobstructed'],
        finish: 'high-fidelity commercial polish',
      }),
      { referenceImageCount: 2 },
      'Premium skincare poster'
    );

    expect(artifacts.compiledPrompt).toContain('premium skincare product hero still');
    expect(artifacts.compiledPrompt).toContain('Preserve the attached creator identity and the exact product packaging');
    expect(artifacts.compiledPrompt).toContain('Include readable text "Build Your Routine"');
    expect(artifacts.compiledPrompt).toContain('Keep the branding legible and the product label unobstructed');
  });

  it('builds structured image artifacts for GPT Image 2', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'image',
      'gpt-image-2',
      JSON.stringify({
        subject: 'a ChatGPT-style product campaign still',
        setting: 'on a warm amber studio set',
        composition: 'clean ad composition with strong headline space',
        cameraFraming: 'three-quarter product framing',
        lighting: 'warm directional key light',
        materialDetail: 'crisp packaging texture and realistic reflections',
        referenceAnchors: ['the exact product shape'],
        readableText: {
          exactText: 'Glow Faster',
          placement: 'top-left headline area',
          treatment: 'bold editorial sans-serif',
        },
        finish: 'premium commercial polish',
      }),
      { referenceImageCount: 1 },
      'ChatGPT image product ad'
    );

    expect(artifacts.playbookId).toBe('gpt-image-2');
    expect(artifacts.plannerMode).toBe('structured-image');
    // gpt-image-2 compiles to the official labeled-sections brief.
    expect(artifacts.compiledPrompt).toContain('Scene: on a warm amber studio set.');
    expect(artifacts.compiledPrompt).toContain('Subject: a ChatGPT-style product campaign still');
    expect(artifacts.compiledPrompt).toContain('Preserve: the exact product shape.');
    expect(artifacts.compiledPrompt).toContain('Text: Include readable text "Glow Faster"');
    // OpenAI's order is scene, subject, details, constraints: no "Use case:" section, and with no
    // stated purpose no filler ("Use case: polished creative image." closed every brief).
    expect(artifacts.compiledPrompt).not.toContain('Use case');
    expect(artifacts.compiledPrompt).not.toContain('Intended for');
    expect(artifacts.compiledPrompt).toContain('Constraints: no watermark.');
  });

  it('says a GPT Image brief’s stated purpose in its Scene line', () => {
    const plan = JSON.stringify({ subject: 'a serum bottle on wet stone', setting: 'a mossy riverbank at dawn' });
    const withPurpose = buildPromptEnhancementArtifacts('image', 'gpt-image-2', plan, { creativeIntent: 'ugc-ad' }, 'serum on a riverbank');
    expect(withPurpose.compiledPrompt).toContain('Scene: a mossy riverbank at dawn. Intended for a creator-style social ad.');
    expect(withPurpose.compiledPrompt).not.toContain('Use case');

    const noScene = buildPromptEnhancementArtifacts('image', 'gpt-image-2', JSON.stringify({ subject: 'a serum bottle' }), { creativeIntent: 'product-video' }, 'serum');
    expect(noScene.compiledPrompt.split('\n')[0]).toBe('Scene: Intended for a product marketing visual.');
  });

  it('compiles Veo prompts without quoted dialogue and keeps one scene per clip', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'veo-3.1',
      JSON.stringify({
        sceneGoal: 'show the creator discovering the product benefit',
        subjectAction: 'a creator lifts the serum and smiles to camera',
        environment: 'inside a bright modern bathroom',
        cameraMovement: 'gentle push-in',
        ambience: 'clean natural daylight',
        pacing: 'one focused 8-second beat',
        durationBudget: '8-second clip',
        dialogue: 'Creator says: "Glow in one swipe."',
      }),
      { duration: 8 },
      'Creator reveals the serum benefit'
    );

    expect(artifacts.compiledPrompt).toContain('a creator lifts the serum and smiles to camera');
    expect(artifacts.compiledPrompt).toContain('Creator says: Glow in one swipe.');
    expect(artifacts.compiledPrompt).not.toContain('"Glow in one swipe."');
  });

  it('compiles Seedance prompts with fixed-lens and audio cues only when enabled', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'seedance-1.5-pro',
      JSON.stringify({
        sceneGoal: 'bartender greeting guests',
        subjectAction: 'a bartender leans forward to welcome the group',
        environment: 'inside a lively Portuguese tavern',
        cameraMovement: 'medium shot with subtle drift',
        ambience: 'warm evening atmosphere',
        audioCue: 'clinking glasses and soft crowd chatter',
        pacing: 'relaxed but responsive pacing',
        durationBudget: '8-second clip',
      }),
      { duration: 8, sound: true, fixedLens: true },
      'Bartender greets guests'
    );

    expect(artifacts.compiledPrompt).toContain('static locked camera');
    expect(artifacts.compiledPrompt).toContain('Audio cues: clinking glasses and soft crowd chatter.');
  });

  it('compiles Seedance 2 prompts using the matching playbook', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'seedance-2',
      JSON.stringify({
        sceneGoal: 'creator demo in a kitchen',
        subjectAction: 'a creator lifts the frother and demonstrates it to camera',
        environment: 'inside a bright modern kitchen',
        cameraMovement: 'steady medium shot',
        continuityAnchors: ['the same creator', 'the same countertop'],
        ambience: 'warm daylight',
        audioCue: 'gentle appliance hum and light room tone',
        pacing: 'clear and paced',
        durationBudget: '12-second clip',
      }),
      { duration: 12, sound: true, hasReferenceVideo: true },
      'Creator kitchen demo'
    );

    expect(artifacts.plannerMode).toBe('structured-video');
    expect(artifacts.compiledPrompt).toContain('steady medium shot');
    expect(artifacts.compiledPrompt).toContain('Audio cues: gentle appliance hum and light room tone.');
    expect(artifacts.compiledPrompt).toContain('Preserve the same creator and the same countertop');
  });

  it('compiles Kling multi-shot prompts into the current shot when shot index is known', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'kling-3.0/video',
      JSON.stringify({
        sceneGoal: 'premium unboxing sequence',
        subjectAction: 'hands reveal a premium device',
        environment: 'on a moody premium tabletop',
        cameraMovement: 'slow cinematic push-in',
        continuityAnchors: ['the same matte black box', 'the same pair of hands'],
        ambience: 'controlled studio atmosphere',
        pacing: 'measured premium pacing',
        durationBudget: '4-second shot',
        shots: [
          {
            index: 1,
            title: 'Box arrival',
            startState: 'the unopened box lands on the table',
            actionBeat: 'hands square the product to camera',
            endState: 'the lid is ready to lift',
            camera: 'low-angle dolly-in',
          },
          {
            index: 2,
            title: 'Product reveal',
            startState: 'the lid lifts away',
            actionBeat: 'the device is revealed on velvet',
            endState: 'hands pause for a hero hold',
            camera: 'slow overhead glide',
            transition: 'keep the same premium tabletop lighting',
          },
        ],
      }),
      { isMultiShot: true, shotIndex: 1, shotCount: 2, duration: 4 },
      'Two-shot premium unboxing'
    );

    // The chosen shot by what it films; its title is the planner's label and is no longer written.
    expect(artifacts.compiledPrompt).toContain('the device is revealed on velvet');
    expect(artifacts.compiledPrompt).not.toContain('Product reveal');
    expect(artifacts.compiledPrompt).toContain('slow overhead glide');
    expect(artifacts.compiledPrompt).not.toContain('Shot 1:');
  });

  it('emits ordered shot prompts only when multi-shot mode requests a full sequence', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'video',
      'kling-3.0/video',
      JSON.stringify({
        sceneGoal: 'premium unboxing sequence',
        subjectAction: 'hands reveal a premium device',
        environment: 'on a moody premium tabletop',
        cameraMovement: 'slow cinematic push-in',
        shots: [
          {
            index: 1,
            title: 'Box arrival',
            startState: 'the unopened box lands on the table',
            actionBeat: 'hands square the product to camera',
            endState: 'the lid is ready to lift',
            camera: 'low-angle dolly-in',
          },
          {
            index: 2,
            title: 'Product reveal',
            startState: 'the lid lifts away',
            actionBeat: 'the device is revealed on velvet',
            endState: 'hands pause for a hero hold',
            camera: 'slow overhead glide',
          },
        ],
      }),
      { isMultiShot: true, shotCount: 2 },
      'Two-shot premium unboxing'
    );

    expect(artifacts.compiledPrompt).toContain('Shot 1:');
    expect(artifacts.compiledPrompt).toContain('Shot 2:');
  });

  it('falls back to raw enhancer text when structured output is malformed', () => {
    const artifacts = buildPromptEnhancementArtifacts(
      'image',
      'nano-banana-2',
      'A concise founder portrait in a bright studio with crisp product visibility.',
      { aspectRatio: '1:1' },
      'Founder portrait'
    );

    expect(artifacts.compiledPrompt).toBe('A concise founder portrait in a bright studio with crisp product visibility.');
  });

  it('preserves missing named handles in standard safeguard mode', () => {
    const safeguarded = applyPromptEnhancementSafeguards(
      'Place @serum on a marble vanity',
      'A premium product still on a marble vanity.',
      {
        elementReferences: [{ handle: '@serum', displayName: 'Serum bottle' }],
      }
    );

    expect(safeguarded).toContain('@serum');
    expect(safeguarded).toContain('Preserve the named reference elements @serum exactly as referenced.');
  });

  it('reverts append-only element prompts when the enhanced prompt breaks the locked opening', () => {
    const safeguarded = applyPromptEnhancementSafeguards(
      'Use @serum in a bright studio',
      'A premium product shot in a bright studio with crisp highlights.',
      {
        elementEnhancementMode: 'append-only',
        elementReferences: [{ handle: '@serum', displayName: 'Serum bottle' }],
      }
    );

    expect(safeguarded).toBe('Use @serum in a bright studio');
  });

  it('builds workflow field guidance that changes by model and objective', () => {
    const guidance = buildWorkflowPromptFieldGuidance({
      fieldName: 'videoPrompt',
      modelSelector: 'primaryModel',
      medium: 'video',
      scenario: 'video.image_to_video_start_frame',
      modelIds: ['kling-3.0-video', 'seedance-1.5-pro', 'seedance-2', 'seedance-2-fast', 'veo-3.1'],
      context: { creativeIntent: 'ugc-ad' },
      additionalRules: ['These prompts should remain reference-friendly.'],
    });

    expect(guidance).toContain('videoPrompt guidance:');
    expect(guidance).toContain('These prompts should remain reference-friendly.');
    expect(guidance).toContain('If primaryModel is kling-3.0-video');
    expect(guidance).toContain('If primaryModel is seedance-1.5-pro');
    expect(guidance).toContain('If primaryModel is seedance-2');
    expect(guidance).toContain('If primaryModel is seedance-2-fast');
    expect(guidance).toContain('If primaryModel is veo-3.1');
    expect(guidance).toContain('creator-led commercial realism');
    expect(guidance).toContain('one scene with explicit subject, action, context, camera, and ambience');
  });
});

/**
 * The safeguards read a prompt's mentions with a pattern of their own,
 * /@[\p{L}\p{N}_-]+/gu, and not the one the server reads a prompt with
 * (extractPromptHandles in src/lib/image-elements.ts). Theirs ran a handle on
 * through a hyphen and through the letters of any script, took the end of an
 * address for a mention, and counted a handle once for each time it was written.
 * So "@product-style" and "@productを" did not mention "@product" to them, though
 * they do to a generation, and "studio@product.example" did (2026-10-03).
 */
describe('the mentions the enhancement safeguards read', () => {
  const product = { elementReferences: [{ handle: '@product', displayName: 'Product' }] };
  const lockedProduct = { ...product, elementEnhancementMode: 'append-only' as const };
  const restoring = (enhanced: string, handles: string) =>
    `${enhanced} Preserve the named reference elements ${handles} exactly as referenced.`;
  const codes = (result: { appliedSafeguards: Array<{ code: string }> }) =>
    result.appliedSafeguards.map((safeguard) => safeguard.code);

  it('restores a handle the enhancement dropped, where the prompt joined a word to it with a hyphen', () => {
    const enhanced = 'A premium still with stylised lighting on a marble vanity.';

    expect(applyPromptEnhancementSafeguards('Show @product-style lighting on a marble vanity', enhanced, product))
      .toBe(restoring(enhanced, '@product'));
  });

  it('restores a handle the enhancement dropped, where another script follows it without a space', () => {
    // Japanese sets the particle straight after the word: "put @product on the marble vanity".
    const enhanced = '大理石の洗面台に置かれた上質な商品写真。';

    expect(applyPromptEnhancementSafeguards('@productを大理石の洗面台に置く', enhanced, product))
      .toBe(restoring(enhanced, '@product'));
  });

  it.each([
    'A @product-inspired still on a marble vanity.',
    '机の上の@productを柔らかい光で撮る。',
  ])('adds nothing where the enhanced prompt kept the handle and joined a word to it: %s', (enhanced) => {
    expect(applyPromptEnhancementSafeguardsWithMetadata('Place @product on a marble vanity', enhanced, product))
      .toEqual({ enhancedPrompt: enhanced, appliedSafeguards: [] });
  });

  it('reads no mention in an address, so it writes none the author did not', () => {
    const enhanced = 'A clean studio poster with booking details.';

    expect(applyPromptEnhancementSafeguardsWithMetadata(
      'A studio poster, mail studio@product.example for bookings',
      enhanced,
      product
    )).toEqual({ enhancedPrompt: enhanced, appliedSafeguards: [] });
  });

  it('names a restored handle once, however often the prompt mentioned it', () => {
    const enhanced = 'A premium still on a marble vanity, lit from the left.';

    expect(applyPromptEnhancementSafeguards(
      'Place @product on a marble vanity, then light @product from the left',
      enhanced,
      product
    )).toBe(restoring(enhanced, '@product'));
  });

  describe('in a prompt whose named elements are locked', () => {
    it('reverts for the handle that was removed, where the prompt joined a word to it', () => {
      const result = applyPromptEnhancementSafeguardsWithMetadata(
        'Show @product-style lighting',
        'A premium still with stylised lighting.',
        lockedProduct
      );

      expect(result.enhancedPrompt).toBe('Show @product-style lighting');
      expect(codes(result)).toEqual(['append_only_handle_preserved']);
    });

    it('reverts a prompt that holds an address for its changed opening, not for a handle it never held', () => {
      const result = applyPromptEnhancementSafeguardsWithMetadata(
        'Poster, mail studio@product.example',
        'A clean studio poster with booking details.',
        lockedProduct
      );

      expect(result.enhancedPrompt).toBe('Poster, mail studio@product.example');
      expect(codes(result)).toEqual(['append_only_opening_preserved']);
    });

    it('keeps what was added where the added words run on from the handle', () => {
      // The opening is intact and a generation still reads "@product" here.
      const enhanced = 'Soft daylight on @product-centred framing with a crisp finish.';

      expect(applyPromptEnhancementSafeguardsWithMetadata('Soft daylight on @product', enhanced, lockedProduct))
        .toEqual({ enhancedPrompt: enhanced, appliedSafeguards: [] });
    });
  });
});
