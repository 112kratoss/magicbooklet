import { describe, expect, it, vi } from 'vitest';

// The real copy maker fetches the picture; no test here may reach the network.
vi.mock('@/lib/moderation-image-copy', () => ({ moderationImageCopy: vi.fn(async () => null) }));

import {
  MAX_MODERATED_IMAGES,
  MODERATED_CHARACTERS_PER_REQUEST,
  MODERATED_TEXTS_PER_REQUEST,
  MODERATION_IMAGE_REQUEST_CONCURRENCY,
  MODERATION_IMAGE_RETRY_DELAY_MS,
  OPENAI_MODERATION_ENDPOINT,
  OPENAI_MODERATION_MODEL,
  PICTURE_CHECKS_BUDGET_MS,
  PICTURE_MODERATION_TIMEOUT_MS,
  collectProviderImageUrls,
  moderateGenerationContent,
  moderationImageCopyBudgetMs,
  providerBodyHasMediaInputs,
} from '@/lib/generation-content-moderation';

type ModerationCategories = Partial<Record<'sexual' | 'sexual/minors' | 'violence', boolean>>;
type FetchImpl = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function answer(results: ModerationCategories[]): Response {
  return new Response(JSON.stringify({ results: results.map((categories) => ({ categories })) }), { status: 200 });
}

function requestBody(fetchImpl: ReturnType<typeof vi.fn<FetchImpl>>, call: number) {
  const init = fetchImpl.mock.calls[call][1] ?? {};
  return JSON.parse(String(init?.body)) as { model: string; input: unknown };
}

const clean: ModerationCategories = { sexual: false, 'sexual/minors': false, violence: false };

describe('collectProviderImageUrls', () => {
  it('collects pictures under image and frame keys and by extension, at any depth', () => {
    expect(collectProviderImageUrls({
      model: 'bytedance/seedance-2-mini',
      callBackUrl: 'https://example.supabase.co/functions/v1/kie-webhook?generation=1',
      input: {
        prompt: 'Make it move',
        first_frame_url: 'https://cdn.example.com/signed/abc',
        image_urls: ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.webp?token=1'],
        element_input_urls: [['https://cdn.example.com/element.jpg']],
        style: { reference: 'https://cdn.example.com/style.jpeg' },
      },
    })).toEqual([
      'https://cdn.example.com/signed/abc',
      'https://cdn.example.com/a.png',
      'https://cdn.example.com/b.webp?token=1',
      'https://cdn.example.com/element.jpg',
      'https://cdn.example.com/style.jpeg',
    ]);
  });

  it('never collects video, audio or formats OpenAI cannot read', () => {
    expect(collectProviderImageUrls({
      input: {
        video_urls: ['https://cdn.example.com/clip.png'],
        reference_audio_urls: ['https://cdn.example.com/track.jpg'],
        input_urls: ['https://cdn.example.com/clip.mp4', 'https://cdn.example.com/photo.heic'],
        image_url: 'not a url',
        mask_url: 'https://cdn.example.com/mask.png',
      },
    })).toEqual([]);
  });
});

describe('moderateGenerationContent', () => {
  it('asks nothing when no key is configured', async () => {
    const fetchImpl = vi.fn<FetchImpl>();
    await expect(moderateGenerationContent(
      { prompts: ['a woman in a tiny bikini bending over'], imageUrls: ['https://cdn.example.com/a.png'] },
      { apiKey: '', fetchImpl },
    )).resolves.toEqual({ outcome: 'unchecked', reason: 'not_configured', textUnchecked: true, checkedImages: 0, uncheckedImages: 1 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends the prompts in one request and each picture in its own, to the omni model', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async () => answer([clean, clean]));
    await expect(moderateGenerationContent(
      { prompts: ['shot one', null, '  ', 'shot two'], imageUrls: ['https://cdn.example.com/a.png', 'https://cdn.example.com/a.png'] },
      { apiKey: 'sk-test', fetchImpl },
    )).resolves.toEqual({ outcome: 'allowed' });

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toBe(OPENAI_MODERATION_ENDPOINT);
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer sk-test' });
    expect(requestBody(fetchImpl, 0)).toEqual({ model: OPENAI_MODERATION_MODEL, input: ['shot one', 'shot two'] });
    expect(requestBody(fetchImpl, 1)).toEqual({
      model: OPENAI_MODERATION_MODEL,
      input: [{ type: 'image_url', image_url: { url: 'https://cdn.example.com/a.png' } }],
    });
  });

  it('refuses a prompt OpenAI flags as sexual, and as sexual/minors first', async () => {
    const sexual = vi.fn<FetchImpl>(async () => answer([clean, { ...clean, sexual: true }]));
    await expect(moderateGenerationContent({ prompts: ['ok', 'a girl in a tiny bikini bending over'], imageUrls: [] }, { apiKey: 'sk', fetchImpl: sexual }))
      .resolves.toEqual({ outcome: 'refused', category: 'sexual', input: 'text' });

    const minors = vi.fn<FetchImpl>(async () => answer([{ sexual: true, 'sexual/minors': true }]));
    await expect(moderateGenerationContent({ prompts: ['…'], imageUrls: [] }, { apiKey: 'sk', fetchImpl: minors }))
      .resolves.toEqual({ outcome: 'refused', category: 'sexual/minors', input: 'text' });
  });

  // The loop stopped at the first text rated sexual: with fifty prompts in one check, a later one
  // rated sexual about a minor was covered as mature and shown instead of refused.
  it('finds what is rated about a minor in a later text, whatever an earlier one is rated', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async () => answer([{ sexual: true }, clean, { sexual: true, 'sexual/minors': true }]));
    await expect(moderateGenerationContent({ prompts: ['one', 'two', 'three'], imageUrls: [] }, { apiKey: 'key', fetchImpl }))
      .resolves.toEqual({ outcome: 'refused', category: 'sexual/minors', input: 'text' });
  });

  describe('more text than one request answers in time', () => {
    const inputs = (fetchImpl: ReturnType<typeof vi.fn<FetchImpl>>) => (
      fetchImpl.mock.calls.map((_, call) => requestBody(fetchImpl, call).input as string[])
    );

    it('goes in several requests, each within bounds, and none of it is left out', async () => {
      const fetchImpl = vi.fn<FetchImpl>(async (_url, init) => (
        answer((JSON.parse(String(init?.body)) as { input: string[] }).input.map(() => clean))
      ));
      const long = Array.from({ length: 29 }, (_, index) => `${index}`.padEnd(5_400, '.'));
      const titles = Array.from({ length: 50 }, (_, index) => `Shot ${index}`);
      const tooLong = 'x'.repeat(MODERATED_CHARACTERS_PER_REQUEST + 1);
      await expect(moderateGenerationContent({ prompts: [...long, tooLong, ...titles], imageUrls: [] }, { apiKey: 'key', fetchImpl }))
        .resolves.toEqual({ outcome: 'allowed' });
      expect(inputs(fetchImpl).flat()).toEqual([...long, tooLong, ...titles]);
      for (const texts of inputs(fetchImpl)) {
        expect(texts.length).toBeLessThanOrEqual(MODERATED_TEXTS_PER_REQUEST);
        if (texts.length > 1) expect(texts.join('').length).toBeLessThanOrEqual(MODERATED_CHARACTERS_PER_REQUEST);
      }
    });

    it('is unchecked when one of the requests fails, and refused when another one refuses', async () => {
      const prompts = Array.from({ length: MODERATED_TEXTS_PER_REQUEST * 2 }, (_, index) => `text ${index}`);
      const second = (categories: ModerationCategories) => vi.fn<FetchImpl>(async (_url, init) => {
        const { input } = JSON.parse(String(init?.body)) as { input: string[] };
        return input.includes('text 0') ? new Response('{}', { status: 429 }) : answer(input.map(() => categories));
      });
      await expect(moderateGenerationContent({ prompts, imageUrls: [] }, { apiKey: 'key', fetchImpl: second(clean) }))
        .resolves.toMatchObject({ outcome: 'unchecked', textUnchecked: true, reason: 'OpenAI moderation answered 429' });
      await expect(moderateGenerationContent({ prompts, imageUrls: [] }, { apiKey: 'key', fetchImpl: second({ sexual: true }) }))
        .resolves.toEqual({ outcome: 'refused', category: 'sexual', input: 'text' });
    });
  });

  it('refuses a picture OpenAI flags as sexual', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async (_url, init) => (
      String(init?.body).includes('nude.png') ? answer([{ sexual: true }]) : answer([clean])
    ));
    await expect(moderateGenerationContent(
      { prompts: ['Make it move'], imageUrls: ['https://cdn.example.com/beach.png', 'https://cdn.example.com/nude.png'] },
      { apiKey: 'sk', fetchImpl },
    )).resolves.toEqual({ outcome: 'refused', category: 'sexual', input: 'image' });
  });

  it('only refuses sexual content: violence is the content rating’s business', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async () => answer([{ ...clean, violence: true }]));
    await expect(moderateGenerationContent({ prompts: ['a sword fight'], imageUrls: [] }, { apiKey: 'sk', fetchImpl }))
      .resolves.toEqual({ outcome: 'allowed' });
  });

  it('lets the request through unchecked when OpenAI fails, times out or cannot read a picture', async () => {
    const failing = vi.fn<FetchImpl>(async () => new Response('{"error":{}}', { status: 500 }));
    await expect(moderateGenerationContent({ prompts: ['x'], imageUrls: [] }, { apiKey: 'sk', fetchImpl: failing }))
      .resolves.toMatchObject({ outcome: 'unchecked', reason: 'OpenAI moderation answered 500' });

    const hanging = vi.fn<FetchImpl>((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    await expect(moderateGenerationContent({ prompts: ['x'], imageUrls: [] }, { apiKey: 'sk', fetchImpl: hanging, timeoutMs: 5 }))
      .resolves.toMatchObject({ outcome: 'unchecked', reason: 'aborted' });

    const pictureFails = vi.fn<FetchImpl>(async (_url, init) => (
      String(init?.body).includes('image_url') ? new Response('{}', { status: 400 }) : answer([clean])
    ));
    await expect(moderateGenerationContent({ prompts: ['x'], imageUrls: ['https://cdn.example.com/a.png'] }, { apiKey: 'sk', fetchImpl: pictureFails }))
      .resolves.toEqual({ outcome: 'unchecked', reason: 'picture check failed', textUnchecked: false, checkedImages: 0, uncheckedImages: 1 });
  });

  it('a refusal outranks a part that could not be checked', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async (_url, init) => (
      String(init?.body).includes('image_url') ? new Response('{}', { status: 400 }) : answer([{ sexual: true }])
    ));
    await expect(moderateGenerationContent({ prompts: ['x'], imageUrls: ['https://cdn.example.com/a.png'] }, { apiKey: 'sk', fetchImpl }))
      .resolves.toEqual({ outcome: 'refused', category: 'sexual', input: 'text' });
  });

  // 2026-12-12: OpenAI answered "Failed to download image." for 7.5-9.7 MB PNG inputs
  // (a creator's own 2K creations), and the start was refused as a picture it could not check.
  it('sends a picture as the small copy made of it, and by its URL when none could be made', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async (_url, init) => (
      String(init?.body).includes('https://') ? new Response('{"error":{"message":"Failed to download image."}}', { status: 400 }) : answer([clean])
    ));
    const imageCopy = vi.fn(async (url: string) => (url.endsWith('big.png') ? ['data:image/jpeg;base64,c21hbGw='] : null));
    await expect(moderateGenerationContent(
      { prompts: [], imageUrls: ['https://storage.example.com/big.png'] },
      { apiKey: 'sk', fetchImpl, imageCopy },
    )).resolves.toEqual({ outcome: 'allowed' });
    expect(imageCopy).toHaveBeenCalledWith('https://storage.example.com/big.png', expect.any(AbortSignal));
    expect(requestBody(fetchImpl, 0)).toEqual({
      model: OPENAI_MODERATION_MODEL,
      input: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,c21hbGw=' } }],
    });

    await expect(moderateGenerationContent(
      { prompts: [], imageUrls: ['https://storage.example.com/other.png'] },
      { apiKey: 'sk', fetchImpl, imageCopy },
    )).resolves.toMatchObject({ outcome: 'unchecked', reason: 'picture check failed' });
    expect(requestBody(fetchImpl, 1)).toEqual({
      model: OPENAI_MODERATION_MODEL,
      input: [{ type: 'image_url', image_url: { url: 'https://storage.example.com/other.png' } }],
    });
  });

  it('asks about every copy of a picture, and refuses on the copy that shows what transparency hid', async () => {
    const fetchImpl = vi.fn<FetchImpl>(async (_url, init) => (
      String(init?.body).includes('aGlkZGVu') ? answer([{ sexual: true }]) : answer([clean])
    ));
    const imageCopy = vi.fn(async () => ['data:image/jpeg;base64,b24td2hpdGU=', 'data:image/jpeg;base64,aGlkZGVu']);
    await expect(moderateGenerationContent(
      { prompts: [], imageUrls: ['https://storage.example.com/cutout.png'] },
      { apiKey: 'sk', fetchImpl, imageCopy },
    )).resolves.toEqual({ outcome: 'refused', category: 'sexual', input: 'image' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);

    // A copy OpenAI cannot answer about leaves the picture unchecked.
    const oneFails = vi.fn<FetchImpl>(async (_url, init) => (
      String(init?.body).includes('aGlkZGVu') ? new Response('{}', { status: 500 }) : answer([clean])
    ));
    await expect(moderateGenerationContent(
      { prompts: [], imageUrls: ['https://storage.example.com/cutout.png'] },
      { apiKey: 'sk', fetchImpl: oneFails, imageCopy, retryDelayMs: 0 },
    )).resolves.toEqual({ outcome: 'unchecked', reason: 'picture check failed', textUnchecked: false, checkedImages: 0, uncheckedImages: 1 });
  });

  it('gives every copy of a start one deadline, not one each', async () => {
    const deadlines: AbortSignal[] = [];
    const imageCopy = vi.fn(async (_url: string, deadline: AbortSignal) => {
      deadlines.push(deadline);
      return null;
    });
    const imageUrls = Array.from({ length: 6 }, (_, index) => `https://storage.example.com/${index}.png`);
    await moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl: vi.fn<FetchImpl>(async () => answer([clean])), imageCopy });
    expect(deadlines).toHaveLength(6);
    expect(new Set(deadlines).size).toBe(1);
    expect(deadlines[0].aborted).toBe(false);
  });

  it('gives a start with many pictures longer for its copies, and none less than six seconds', () => {
    // Fifty 10 MB PNGs took 8 seconds on one fast core: at a flat six the last went by URL.
    expect(moderationImageCopyBudgetMs(1)).toBe(6_000);
    expect(moderationImageCopyBudgetMs(15)).toBe(6_000);
    expect(moderationImageCopyBudgetMs(30)).toBe(12_000);
    expect(moderationImageCopyBudgetMs(MAX_MODERATED_IMAGES)).toBe(20_000);
  });

  it("checks every one of HappyWan's fifty pictures", async () => {
    const fetchImpl = vi.fn<FetchImpl>(async () => answer([clean]));
    const imageUrls = Array.from({ length: 50 }, (_, index) => `https://cdn.example.com/${index}.png`);
    await expect(moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl }))
      .resolves.toEqual({ outcome: 'allowed' });
    expect(fetchImpl).toHaveBeenCalledTimes(50);
  });

  // 2026-12-28: fifty sent together took up to 4.6 seconds against a timeout of 4, which refused the start.
  it('asks about at most ten pictures at once', async () => {
    let running = 0;
    let most = 0;
    const fetchImpl = vi.fn<FetchImpl>(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 2));
      running -= 1;
      return answer([clean]);
    });
    const imageUrls = Array.from({ length: 50 }, (_, index) => `https://cdn.example.com/${index}.png`);
    await expect(moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl, imageCopy: async () => null }))
      .resolves.toEqual({ outcome: 'allowed' });
    expect(fetchImpl).toHaveBeenCalledTimes(50);
    expect(most).toBe(10);
  });

  it('asks once more about a picture that was not answered, and not about one OpenAI cannot read', async () => {
    const imageUrls = Array.from({ length: 5 }, (_, index) => `https://cdn.example.com/${index}.png`);
    const check = (first: () => Promise<Response>) => {
      let failed = false;
      const fetchImpl = vi.fn<FetchImpl>(async (_url, init) => {
        if (failed || !String(init?.body).includes('/3.png')) return answer([clean]);
        failed = true;
        return first();
      });
      return { fetchImpl, verdict: moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl, imageCopy: async () => null, retryDelayMs: 0 }) };
    };
    for (const first of [async () => new Response('{}', { status: 429 }), async () => { throw new Error('aborted'); }]) {
      const { fetchImpl, verdict } = check(first);
      await expect(verdict).resolves.toEqual({ outcome: 'allowed' });
      expect(fetchImpl).toHaveBeenCalledTimes(6);
    }
    const unreadable = check(async () => new Response('{}', { status: 400 }));
    await expect(unreadable.verdict).resolves.toMatchObject({ outcome: 'unchecked', uncheckedImages: 1 });
    expect(unreadable.fetchImpl).toHaveBeenCalledTimes(5);
  });

  it('waits longer for a picture than for the prompts, which are let through unanswered', async () => {
    vi.useFakeTimers();
    try {
      // Answers after six seconds, unless the request is given up on first.
      const slow = vi.fn<FetchImpl>((_url, init) => new Promise<Response>((resolve, reject) => {
        const timer = setTimeout(() => resolve(answer([clean])), 6_000);
        init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); });
      }));
      const deps = { apiKey: 'sk', fetchImpl: slow, imageCopy: async () => null };
      const picture = moderateGenerationContent({ prompts: [], imageUrls: ['https://cdn.example.com/a.png'] }, deps);
      const prompt = moderateGenerationContent({ prompts: ['x'], imageUrls: [] }, deps);
      await vi.advanceTimersByTimeAsync(7_000);
      await expect(picture).resolves.toEqual({ outcome: 'allowed' });
      await expect(prompt).resolves.toMatchObject({ outcome: 'unchecked', textUnchecked: true });
      expect(slow).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  // The review of #1224: a retry behind the other pictures had fifty wait 70 seconds for an OpenAI that was down.
  describe('when OpenAI is down or slow', () => {
    const imageUrls = Array.from({ length: 50 }, (_, index) => `https://cdn.example.com/${index}.png`);
    // Two copies each, as for pictures with transparency: a hundred requests.
    const imageCopy = async (url: string) => [`data:image/jpeg;base64,${url}#1`, `data:image/jpeg;base64,${url}#2`];
    const answeringAfter = (ms: number) => vi.fn<FetchImpl>((_url, init) => new Promise<Response>((resolve, reject) => {
      const timer = Number.isFinite(ms) ? setTimeout(() => resolve(answer([clean])), ms) : undefined;
      init?.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); });
    }));
    const timed = async (fetchImpl: FetchImpl) => {
      vi.useFakeTimers();
      try {
        const began = Date.now();
        let took = -1;
        const verdict = moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl, imageCopy })
          .then((result) => { took = Date.now() - began; return result; });
        await vi.advanceTimersByTimeAsync(300_000);
        return { verdict: await verdict, took };
      } finally {
        vi.useRealTimers();
      }
    };

    it('refuses once the first pictures have gone unanswered twice, asking about no others', async () => {
      const fetchImpl = answeringAfter(Infinity);
      const { verdict, took } = await timed(fetchImpl);
      expect(verdict).toEqual({ outcome: 'unchecked', reason: 'picture check failed', textUnchecked: false, checkedImages: 0, uncheckedImages: 50 });
      expect(took).toBe(2 * PICTURE_MODERATION_TIMEOUT_MS + MODERATION_IMAGE_RETRY_DELAY_MS);
      expect(fetchImpl).toHaveBeenCalledTimes(2 * MODERATION_IMAGE_REQUEST_CONCURRENCY);
    });

    it('refuses at the end of the time all the pictures have, however each is answered', async () => {
      const { verdict, took } = await timed(answeringAfter(9_000));
      expect(verdict).toMatchObject({ outcome: 'unchecked', reason: 'picture check failed' });
      expect(took).toBeLessThanOrEqual(PICTURE_CHECKS_BUDGET_MS + MODERATION_IMAGE_RETRY_DELAY_MS);
    });

    it('allows a hundred answered in two seconds each', async () => {
      const { verdict, took } = await timed(answeringAfter(2_000));
      expect(verdict).toEqual({ outcome: 'allowed' });
      expect(took).toBe(20_000);
    });
  });

  it('makes at most four copies at once', async () => {
    let running = 0;
    let most = 0;
    const imageCopy = vi.fn(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return ['data:image/jpeg;base64,eA=='];
    });
    const imageUrls = Array.from({ length: 10 }, (_, index) => `https://storage.example.com/${index}.png`);
    await expect(moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl: vi.fn<FetchImpl>(async () => answer([clean])), imageCopy }))
      .resolves.toEqual({ outcome: 'allowed' });
    expect(imageCopy).toHaveBeenCalledTimes(10);
    expect(most).toBe(4);
  });

  it(`checks at most ${MAX_MODERATED_IMAGES} pictures and says the rest went unchecked`, async () => {
    const fetchImpl = vi.fn<FetchImpl>(async () => answer([clean]));
    const imageUrls = Array.from({ length: MAX_MODERATED_IMAGES + 2 }, (_, index) => `https://cdn.example.com/${index}.png`);
    await expect(moderateGenerationContent({ prompts: [], imageUrls }, { apiKey: 'sk', fetchImpl }))
      .resolves.toEqual({ outcome: 'unchecked', reason: 'too many pictures', textUnchecked: false, checkedImages: MAX_MODERATED_IMAGES, uncheckedImages: 2 });
    expect(fetchImpl).toHaveBeenCalledTimes(MAX_MODERATED_IMAGES);
  });
});

describe('providerBodyHasMediaInputs', () => {
  it('finds a picture, a clip, a track, a Seedance asset or a Grok task reference', () => {
    expect(providerBodyHasMediaInputs({ input: { prompt: 'x', image_urls: ['https://cdn.example.com/a.png'] } })).toBe(true);
    expect(providerBodyHasMediaInputs({ input: { prompt: 'x', video_urls: ['https://cdn.example.com/clip.mp4'] } })).toBe(true);
    expect(providerBodyHasMediaInputs({ input: { prompt: 'x', reference_audio_urls: ['https://cdn.example.com/t.mp3'] } })).toBe(true);
    expect(providerBodyHasMediaInputs({ input: { prompt: 'x', reference_image_urls: ['asset://abc123'] } })).toBe(true);
    expect(providerBodyHasMediaInputs({ input: { prompt: 'x', asset_ids: ['abc123'] } })).toBe(true);
    expect(providerBodyHasMediaInputs({ input: { prompt: 'x', task_id: 'kie-task-1', index: 0 } })).toBe(true);
  });

  it('is false for text and settings alone, and never counts our own callback', () => {
    expect(providerBodyHasMediaInputs({
      model: 'bytedance/seedream',
      callBackUrl: 'https://example.supabase.co/functions/v1/kie-webhook?generation=1',
      input: { prompt: 'a lighthouse with https://brand.example in the corner', aspect_ratio: '1:1', nsfw_checker: true },
    })).toBe(false);
  });
});

describe('moderateGenerationContent, minors only', () => {
  it('asks about the prompts alone and refuses only sexual content about minors', async () => {
    const adult = vi.fn<FetchImpl>(async () => answer([{ sexual: true, 'sexual/minors': false }]));
    await expect(moderateGenerationContent(
      { prompts: ['an adult couple in bed'], imageUrls: ['https://cdn.example.com/a.png'], mode: 'minors_only' },
      { apiKey: 'sk', fetchImpl: adult },
    )).resolves.toEqual({ outcome: 'allowed' });
    expect(adult).toHaveBeenCalledTimes(1);

    const minors = vi.fn<FetchImpl>(async () => answer([{ sexual: true, 'sexual/minors': true }]));
    await expect(moderateGenerationContent({ prompts: ['…'], imageUrls: [], mode: 'minors_only' }, { apiKey: 'sk', fetchImpl: minors }))
      .resolves.toEqual({ outcome: 'refused', category: 'sexual/minors', input: 'text' });
  });
});
