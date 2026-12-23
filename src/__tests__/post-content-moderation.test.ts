import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { checkPostContent, hidePostRatedAboutMinors, JOINED_TEXT_CHARACTERS, postNeedsCover } from '@/lib/post-content-moderation';

function storageMock(options: { signFails?: boolean; downloadFails?: boolean } = {}) {
  const signed: string[] = [];
  const downloaded: string[] = [];
  const client = {
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (filePath: string) => {
          signed.push(`${bucket}/${filePath}`);
          return options.signFails
            ? { data: null, error: { message: 'nope' } }
            : { data: { signedUrl: `https://signed.example.com/${bucket}/${filePath}?token=t` }, error: null };
        },
        download: async (filePath: string) => {
          downloaded.push(`${bucket}/${filePath}`);
          return options.downloadFails
            ? { data: null, error: { message: 'nope' } }
            : { data: new Blob([new Uint8Array([1, 2, 3])], { type: 'video/mp4' }), error: null };
        },
      }),
    },
  };
  return { client: client as never, signed, downloaded };
}


describe('checkPostContent', () => {
  it('asks nothing, and reads no file, when no key is configured', async () => {
    const previous = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    try {
      const storage = storageMock();
      await expect(checkPostContent({
        adminSupabase: storage.client,
        words: [],
        texts: ['a title'],
      })).resolves.toEqual({ sexual: false, minors: false, checked: false, configured: false });
      expect(storage.signed).toEqual([]);
      expect(storage.downloaded).toEqual([]);
    } finally {
      if (previous !== undefined) process.env.OPENAI_API_KEY = previous;
    }
  });

  it("reads a post's words only: no picture or clip is signed, downloaded or sent", async () => {
    // Owner, 2026-12-03: the picture check at posting is removed. A harmless
    // picture was covered as mature whenever OpenAI took over four seconds to
    // fetch it, and the prompt checks are the ones the owner keeps.
    const storage = storageMock();
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual' as const, input: 'text' as const }));

    await expect(checkPostContent({
      adminSupabase: storage.client,
      words: [],
      texts: ['Steamy night', null, '  ', 'a caption'],
    }, { moderate })).resolves.toEqual({ sexual: true, minors: false, checked: true, configured: true });

    expect(moderate).toHaveBeenCalledWith({
      prompts: ['Steamy night', 'a caption', 'Steamy night\na caption'],
      imageUrls: [],
      mode: 'full',
    });
    expect(storage.signed).toEqual([]);
    expect(storage.downloaded).toEqual([]);
  });

  it('says which posts were rated sexual about a minor', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual/minors' as const, input: 'text' as const }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, words: [], texts: ['…'] }, { moderate }))
      .resolves.toEqual({ sexual: true, minors: true, checked: true, configured: true });
  });

  it('says unchecked when OpenAI cannot answer for the words', async () => {
    const unchecked = vi.fn(async () => ({
      outcome: 'unchecked' as const, reason: 'aborted', textUnchecked: true, checkedImages: 0, uncheckedImages: 0,
    }));
    await expect(checkPostContent({ adminSupabase: storageMock().client, words: [], texts: ['x'] }, { moderate: unchecked }))
      .resolves.toEqual({ sexual: false, minors: false, checked: false, configured: true });
  });

  // A post with no words at all (a picture posted with an empty title and caption) has nothing to
  // read: it is answered for, uncovered, and no request is made for it.
  it('answers for a post with no words without asking, and leaves it uncovered', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    try {
      const verdict = await checkPostContent({ adminSupabase: storageMock().client, words: [], texts: [null, '   ', undefined] });
      expect(verdict).toEqual({ sexual: false, minors: false, checked: true, configured: true });
      expect(postNeedsCover(verdict)).toBe(false);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('is clean when OpenAI allows everything it was shown', async () => {
    const allowed = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock().client,
      words: [],
      texts: ['A lighthouse at dawn'],
    }, { moderate: allowed })).resolves.toEqual({ sexual: false, minors: false, checked: true, configured: true });
  });

  it('reads a mature post\'s words alone, for minors alone', async () => {
    const storage = storageMock();
    const moderate = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await checkPostContent({
      adminSupabase: storage.client,
      words: [],
      texts: ['a title'],
      minorsOnly: true,
    }, { moderate });
    expect(moderate).toHaveBeenCalledWith({ prompts: ['a title'], imageUrls: [], mode: 'minors_only' });
    expect(storage.downloaded).toEqual([]);

    const minors = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual/minors' as const, input: 'text' as const }));
    await expect(checkPostContent({ adminSupabase: storage.client, words: [], texts: ['…'], minorsOnly: true }, { moderate: minors }))
      .resolves.toMatchObject({ minors: true });
  });

  it('hides a live post rated about a minor under the moderators\' account, and says when it cannot', async () => {
    const previous = process.env.ADMIN_REVIEWER_USER_ID;
    try {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      delete process.env.ADMIN_REVIEWER_USER_ID;
      const apply = vi.fn();
      await expect(hidePostRatedAboutMinors(storageMock().client, 'post-1', {}, apply as never)).resolves.toBe(false);
      expect(apply).not.toHaveBeenCalled();

      process.env.ADMIN_REVIEWER_USER_ID = '11111111-1111-4111-8111-111111111111';
      const applied = vi.fn(async () => ({ status: 'applied' }));
      await expect(hidePostRatedAboutMinors(storageMock().client, 'post-1', {}, applied as never)).resolves.toBe(true);
      const refused = vi.fn(async () => ({ status: 'invalid' }));
      await expect(hidePostRatedAboutMinors(storageMock().client, 'post-1', {}, refused as never)).resolves.toBe(false);
      expect(applied).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        postId: 'post-1', reviewerId: '11111111-1111-4111-8111-111111111111', action: 'hide',
      }));
    } finally {
      if (previous === undefined) delete process.env.ADMIN_REVIEWER_USER_ID;
      else process.env.ADMIN_REVIEWER_USER_ID = previous;
    }
  });

  it('covers what it could not check only where a key is configured', () => {
    expect(postNeedsCover({ sexual: true, minors: false, checked: true, configured: true })).toBe(true);
    expect(postNeedsCover({ sexual: false, minors: false, checked: false, configured: true })).toBe(true);
    expect(postNeedsCover({ sexual: false, minors: false, checked: true, configured: true })).toBe(false);
    expect(postNeedsCover({ sexual: false, minors: false, checked: false, configured: false })).toBe(false);
  });

  it('reads a post as one text too, and refuses a minor named in one field and sex in another', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'allowed' as const }));
    await expect(checkPostContent({
      adminSupabase: storageMock().client,
      words: [],
      texts: ['a 14-year-old girl', 'posing seductively in lingerie on the bed'],
    }, { moderate })).resolves.toEqual({ sexual: true, minors: true, checked: true, configured: true });
    expect(moderate).not.toHaveBeenCalled();
  });

  // A project of thirty shots holds 150,000 characters of prompts, and the whole of it in one more
  // text is more than a request answers in time: the check failed on every save, which covers.
  describe('a post longer than one text can hold', () => {
    const allowed = () => vi.fn(async (_content: { prompts: ReadonlyArray<string | null | undefined> }) => ({ outcome: 'allowed' as const }));
    const words = ['KING OF ANIME', null, 'The first round.'];
    const prompts = Array.from({ length: 29 }, (_, index) => `prompt ${index} `.padEnd(5_400, '.'));

    it('is read text by text, and together in parts that each carry its own words', async () => {
      const moderate = allowed();
      await checkPostContent({ adminSupabase: storageMock().client, words, texts: prompts }, { moderate });
      const asked = moderate.mock.calls[0]![0].prompts as string[];
      expect(asked.slice(0, 31)).toEqual(['KING OF ANIME', 'The first round.', ...prompts]);
      const parts = asked.slice(31);
      expect(parts.length).toBeGreaterThan(1);
      for (const part of parts) {
        expect(part.startsWith('KING OF ANIME\nThe first round.\nprompt ')).toBe(true);
        expect(part.length).toBeLessThanOrEqual(JOINED_TEXT_CHARACTERS);
      }
      // Each prompt is in one of them, whole.
      for (const prompt of prompts) expect(parts.filter((part) => part.includes(prompt))).toHaveLength(1);
    });

    it('is one text as before where it fits in one', async () => {
      const moderate = allowed();
      await checkPostContent({ adminSupabase: storageMock().client, words, texts: ['a', 'b'] }, { moderate });
      expect(moderate.mock.calls[0]![0].prompts).toEqual(['KING OF ANIME', 'The first round.', 'a', 'b', 'KING OF ANIME\nThe first round.\na\nb']);
    });
  });

  // What was read when it went on show is not sent again for every change beside it, but a minor in
  // one text and something sexual in another are one post whenever they came to stand together.
  it('reads what stood there before with what is new, without asking OpenAI about it again', async () => {
    const moderate = vi.fn(async (_content: { prompts: ReadonlyArray<string | null | undefined> }) => ({ outcome: 'allowed' as const }));
    const params = { adminSupabase: storageMock().client, words: ['Museum'], alongside: ['Two kids playing hide and seek in a museum hall, warm light'] };
    await expect(checkPostContent({ ...params, texts: ['A marble hall at night'] }, { moderate })).resolves.toMatchObject({ minors: false, checked: true });
    expect(moderate.mock.calls[0]![0].prompts).toEqual(['Museum', 'A marble hall at night', 'Museum\nA marble hall at night']);
    await expect(checkPostContent({ ...params, texts: ['A marble statue of a nude woman in a museum hall'] }, { moderate }))
      .resolves.toMatchObject({ minors: true });
    expect(moderate).toHaveBeenCalledTimes(1);
  });
});
