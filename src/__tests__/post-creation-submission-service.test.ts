import { describe, expect, it } from 'vitest';

import { preparePostCreationSubmission } from '@/lib/post-creation-submission-service';
import { TITLE_MAX_LENGTH } from '@/lib/posts-server';
import type { SourceToolOption } from '@/lib/source-tools';

const sourceToolCatalog: SourceToolOption[] = [
  { slug: 'magicbooklet', label: 'magicbooklet', models: [], supportedMediaKinds: ['image', 'video'] },
  { slug: 'capcut', label: 'CapCut', models: [], supportedMediaKinds: ['image', 'video'] },
];

describe('preparePostCreationSubmission', () => {
  // A post of several creations (`creationPost`): its media, Made with and recipe are the
  // creations', and so are two things the publish reads beside the form (max review of PR 1156,
  // finding 1): each creation's prompt, for the content check, and the mature mark of a creation
  // whose own post carries it. No test reached this branch before.
  describe('a post of several creations', () => {
    const item = (index: number) => ({
      source: 'creation' as const,
      mediaKey: `media-${index}`,
      generationId: `gen-${index}`,
      bucket: 'generations',
      filePath: `user-1/gen-${index}.png`,
      originalName: `gen-${index}.png`,
      contentType: 'image/png',
      width: 1024,
      height: 1024,
      posterPath: null,
    });
    const creationPost = (overrides: Record<string, unknown> = {}) => ({
      items: [item(1), item(2)],
      sourceTools: [{ toolLabel: 'Magic Booklet', toolSlug: 'magicbooklet', models: ['Kling 4.0'] }],
      resourceBundle: {
        accessMode: 'free' as const,
        summary: null,
        previewText: 'The recipe holds each creation’s exact prompt.',
        priceUsdCents: null,
        resources: { items: [], allowRemix: true },
      },
      moderationTexts: ['the first prompt', 'the second prompt'],
      isNsfw: false,
      ...overrides,
    });
    const form = (fields: Record<string, string> = {}) => {
      const formData = new FormData();
      formData.set('title', 'Two takes');
      formData.set('visibility', 'public');
      formData.set('postFormat', 'media');
      for (const [name, value] of Object.entries(fields)) formData.set(name, value);
      return formData;
    };
    const prepare = (formData: FormData, post = creationPost()) => preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
      creationPost: post as never,
    });

    it('is its creations’ media, Made with and recipe, with their prompts for the content check', async () => {
      const result = await prepare(form({ sourceTool: 'CapCut' }));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.submission.submittedMediaItems.map((media) => media.mediaKey)).toEqual(['media-1', 'media-2']);
      expect(result.submission.sourceKind).toBe('magicbooklet');
      expect(result.submission.sourceTools).toEqual(creationPost().sourceTools);
      expect(result.submission.moderationTexts).toEqual(['the first prompt', 'the second prompt']);
      expect(result.submission.postFormat).toBe('media');
      expect(result.submission.isNsfw).toBe(false);
    });

    it('is mature where its creator says so, and where a creation’s own post is, whatever the form says', async () => {
      const byCreator = await prepare(form({ isNsfw: 'true' }));
      expect(byCreator.ok && byCreator.submission.isNsfw).toBe(true);
      const byCreation = await prepare(form({ isNsfw: 'false' }), creationPost({ isNsfw: true }));
      expect(byCreation.ok && byCreation.submission.isNsfw).toBe(true);
    });

    it('holds a project’s shots past a gallery’s five, behind its final cut, which is the cover', async () => {
      const items = Array.from({ length: 12 }, (_, index) => item(index + 1));
      const shotTitles = items.map((_, index) => (index === 3 ? 'The arrival' : null));
      const finalCut = { source: 'uploaded', mediaKey: 'final-cut', filePath: 'user-1/cut.mp4', originalName: 'cut.mp4', contentType: 'video/mp4' };
      const result = await prepare(form(), creationPost({ items, project: { shotTitles, finalCut } }));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.submission.submittedMediaItems.map((media) => media.mediaKey)).toEqual(['final-cut', ...items.map((shot) => shot.mediaKey)]);
      expect(result.submission.project).toEqual([
        { projectRole: 'final_cut', shotTitle: null },
        ...shotTitles.map((shotTitle) => ({ projectRole: 'shot', shotTitle })),
      ]);
      expect(result.submission.category).toBe('video');
      // A title is drawn on the page, so the content check reads it with the prompts.
      expect(result.submission.moderationTexts).toEqual(['the first prompt', 'the second prompt', 'The arrival']);

      const withoutCut = await prepare(form(), creationPost({ items, project: { shotTitles, finalCut: null } }));
      expect(withoutCut.ok && withoutCut.submission.category).toBe('image');
      expect(withoutCut.ok && withoutCut.submission.project).toHaveLength(12);
      // Twelve are too many for any other post.
      expect(await prepare(form(), creationPost({ items }))).toMatchObject({ ok: false, status: 400 });
    });

    it('takes the Story as the post’s text, and is then a post with text', async () => {
      const result = await prepare(form({ body: 'How these two were made.', postFormat: 'mixed' }));
      expect(result.ok && result.submission.body).toBe('How these two were made.');
      expect(result.ok && result.submission.postFormat).toBe('mixed');
      // Never a text post, whatever the form asks for.
      const asText = await prepare(form({ body: 'How these two were made.', postFormat: 'text' }));
      expect(asText.ok && asText.submission.postFormat).toBe('media');
    });
  });

  it('normalizes mixed posts from uploaded storage references', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'mixed');
    formData.set('body', 'Keep the product benefit visible before the hook resolves.');
    formData.set('category', 'video');
    formData.set('visibility', 'public');
    formData.set('sourceTool', 'CapCut');
    formData.set('mediaStoragePath', 'uploads/user-1/tmp-proof.mp4');
    formData.set('mediaOriginalName', 'proof.mp4');
    formData.set('mediaContentType', 'video/mp4');

    const result = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });

    expect(result).toMatchObject({
      ok: true,
      submission: {
        body: 'Keep the product benefit visible before the hook resolves.',
        postFormat: 'mixed',
        category: 'video',
        visibility: 'public',
        // The author's own title, not one derived from the body: every new post
        // is named explicitly now.
        title: 'Studio lighting reference',
        sourceKind: 'external',
        mediaMimeType: 'video/mp4',
        hasSubmittedMedia: true,
        sourceTools: [
          {
            toolLabel: 'CapCut',
            toolSlug: 'capcut',
          },
        ],
      },
    });
    if (result.ok) {
      expect(result.submission.submittedMediaItems).toEqual([
        {
          source: 'uploaded',
          mediaKey: 'media-1',
          filePath: 'user-1/tmp-proof.mp4',
          temporaryStoragePath: 'user-1/tmp-proof.mp4',
          originalName: 'proof.mp4',
          contentType: 'video/mp4',
        },
      ]);
    }
  });

  it('rejects media metadata outside the authenticated user upload prefix', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'media');
    formData.set('mediaItems', JSON.stringify([
      {
        storagePath: 'uploads/other-user/proof.png',
        originalName: 'proof.png',
        contentType: 'image/png',
      },
    ]));

    const result = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: {
        error: 'Uploaded media must belong to the authenticated user.',
      },
    });
  });

  it('carries a reported video duration through, discarding malformed reports', async () => {
    const buildFormData = (durationSeconds: unknown) => {
      const formData = new FormData();
      formData.set('title', 'Studio lighting reference');
      formData.set('postFormat', 'media');
      formData.set('category', 'video');
      formData.set('mediaItems', JSON.stringify([{
        storagePath: 'uploads/user-1/clip.mp4',
        originalName: 'clip.mp4',
        contentType: 'video/mp4',
        durationSeconds,
      }]));
      return formData;
    };

    const reported = await preparePostCreationSubmission({
      formData: buildFormData(42.5),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(reported).toMatchObject({
      ok: true,
      submission: { submittedMediaItems: [{ durationSeconds: 42.5 }] },
    });

    for (const malformed of ['90', -3, Number.NaN]) {
      const result = await preparePostCreationSubmission({
        formData: buildFormData(malformed),
        userId: 'user-1',
        sourceToolCatalog,
      });
      // Malformed reports read as absent, never as an error: the value is
      // advisory and the rendition sweep probes the real file later.
      expect(result).toMatchObject({
        ok: true,
        submission: { submittedMediaItems: [{ durationSeconds: null }] },
      });
    }
  });

  it('rejects a video whose reported duration is over the ceiling, but never an image', async () => {
    const buildFormData = (contentType: string, name: string) => {
      const formData = new FormData();
      formData.set('title', 'Studio lighting reference');
      formData.set('postFormat', 'media');
      formData.set('category', contentType.startsWith('video/') ? 'video' : 'image');
      formData.set('mediaItems', JSON.stringify([{
        storagePath: `uploads/user-1/${name}`,
        originalName: name,
        contentType,
        durationSeconds: 601,
      }]));
      return formData;
    };

    const rejected = await preparePostCreationSubmission({
      formData: buildFormData('video/mp4', 'clip.mp4'),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(rejected).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Videos must be 10 minutes or shorter.' },
    });

    // A bogus duration on an image is ignored — only videos are gated.
    const image = await preparePostCreationSubmission({
      formData: buildFormData('image/png', 'proof.png'),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(image).toMatchObject({ ok: true });
  });

  it('preserves submitted media keys and validates resource scopes against them', async () => {
    const buildFormData = (scopeKey: string) => {
      const formData = new FormData();
      formData.set('title', 'Studio lighting reference');
      formData.set('postFormat', 'media');
      formData.set('category', 'image');
      formData.set('mediaItems', JSON.stringify([{
        mediaKey: 'proof-a',
        storagePath: 'uploads/user-1/proof.png',
        originalName: 'proof.png',
        contentType: 'image/png',
      }]));
      formData.set('resourceBundle', JSON.stringify({
        accessMode: 'free',
        resources: {
          items: [{
            id: 'prompt-a',
            scope: { kind: 'media', mediaKeys: [scopeKey] },
            type: 'prompt',
            title: 'Proof prompt',
            textContent: 'Describe this proof output.',
          }],
        },
      }));
      return formData;
    };

    const accepted = await preparePostCreationSubmission({
      formData: buildFormData('proof-a'),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(accepted).toMatchObject({
      ok: true,
      submission: { submittedMediaItems: [{ mediaKey: 'proof-a' }] },
    });

    const rejected = await preparePostCreationSubmission({
      formData: buildFormData('proof-b'),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(rejected).toMatchObject({
      ok: false,
      status: 400,
      body: { error: expect.stringMatching(/not part of this post/i) },
    });
  });

  it('rejects titles longer than the shared limit and accepts one exactly at it', async () => {
    function buildFormData(title: string) {
      const formData = new FormData();
      formData.set('postFormat', 'text');
      formData.set('body', 'A text post that carries its own title.');
      formData.set('visibility', 'public');
      formData.set('title', title);
      return formData;
    }

    const rejected = await preparePostCreationSubmission({
      formData: buildFormData('a'.repeat(TITLE_MAX_LENGTH + 1)),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(rejected).toMatchObject({
      ok: false,
      status: 400,
      body: { error: `Titles are limited to ${TITLE_MAX_LENGTH} characters.` },
    });

    const accepted = await preparePostCreationSubmission({
      formData: buildFormData('a'.repeat(TITLE_MAX_LENGTH)),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(accepted).toMatchObject({
      ok: true,
      submission: { title: 'a'.repeat(TITLE_MAX_LENGTH) },
    });
  });

  // The quick-publish dialog caps the caption it sends as the description at
  // 1,000; the create route held it to nothing.
  it('rejects a description longer than the limit and accepts one exactly at it', async () => {
    function buildFormData(description: string) {
      const formData = new FormData();
      formData.set('postFormat', 'text');
      formData.set('title', 'Lighting notes');
      formData.set('body', 'Key light at forty-five degrees, fill at half.');
      formData.set('visibility', 'public');
      formData.set('description', description);
      return formData;
    }

    const rejected = await preparePostCreationSubmission({
      formData: buildFormData('d'.repeat(1001)),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(rejected).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Descriptions are limited to 1000 characters.', field: 'description' },
    });

    const accepted = await preparePostCreationSubmission({
      formData: buildFormData('d'.repeat(1000)),
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(accepted).toMatchObject({ ok: true, submission: { description: 'd'.repeat(1000) } });
  });

  describe('recipe copy length', () => {
    function buildFormData({
      summary = 'A reusable lighting setup for portraits.',
      previewText = 'Includes the prompt and the light plan.',
      cardDescription = 'The prompt behind the portrait.',
    }: { summary?: string; previewText?: string; cardDescription?: string }) {
      const formData = new FormData();
      formData.set('postFormat', 'text');
      formData.set('title', 'Lighting notes');
      formData.set('body', 'Key light at forty-five degrees, fill at half.');
      formData.set('visibility', 'public');
      formData.set('resourceBundle', JSON.stringify({
        accessMode: 'free',
        summary,
        previewText,
        resources: {
          promptText: null,
          notesMarkdown: null,
          attachments: [],
          allowRemix: false,
          sections: [{
            id: 'card-1',
            title: 'Portrait prompt',
            publicTitle: 'Portrait prompt',
            kind: 'global',
            description: cardDescription,
            sortOrder: 0,
            resourceType: 'prompt',
          }],
          items: [{
            id: 'card-1-item-1',
            type: 'prompt',
            role: 'primary',
            sectionId: 'card-1',
            title: 'Portrait prompt',
            textContent: 'Soft key light from the left, warm rim light behind.',
            sortOrder: 0,
            remixUse: 'none',
          }],
        },
      }));
      return formData;
    }

    // Both composers cap these; a client that does not must not get past them.
    it.each([
      ['public summary', { summary: 's'.repeat(181) }, 'resourceSummary', 'Public summaries are limited to 180 characters.'],
      ['package preview', { previewText: 'p'.repeat(181) }, 'resourcePreview', 'Package previews are limited to 180 characters.'],
      ["card's unlocked description", { cardDescription: 'u'.repeat(121) }, 'resourceCards', 'Unlocked descriptions are limited to 120 characters.'],
    ] as const)('rejects a recipe whose %s is longer than the composers allow', async (_label, copy, field, error) => {
      const result = await preparePostCreationSubmission({
        formData: buildFormData(copy),
        userId: 'user-1',
        sourceToolCatalog,
      });

      expect(result).toEqual({ ok: false, status: 400, body: { error, field } });
    });

    it('accepts recipe copy exactly at those limits', async () => {
      const result = await preparePostCreationSubmission({
        formData: buildFormData({
          summary: 's'.repeat(180),
          previewText: 'p'.repeat(180),
          cardDescription: 'u'.repeat(120),
        }),
        userId: 'user-1',
        sourceToolCatalog,
      });

      expect(result).toMatchObject({ ok: true });
    });
  });

  // Text posts used to be handed a title derived from their body, so an author
  // could publish one without ever naming it. Every format is named explicitly
  // now, and the body is no longer a fallback for any of them.
  it.each(['text', 'media', 'mixed'])('rejects a %s post submitted without a title', async (postFormat) => {
    const formData = new FormData();
    formData.set('postFormat', postFormat);
    formData.set('body', 'A body long enough to have been a usable derived title.');
    formData.set('visibility', 'public');
    if (postFormat !== 'text') {
      formData.set('category', 'image');
      formData.set('mediaStoragePath', 'uploads/user-1/proof.png');
      formData.set('mediaOriginalName', 'proof.png');
      formData.set('mediaContentType', 'image/png');
    }

    const result = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      body: { error: 'Add a title for your post.', field: 'title' },
    });
  });

  // "Anyone with the link" (owner, 2026-12-02, undoing product decision 12 of
  // 2026-10-17): a post asked for as unlisted is created unlisted.
  it('creates a post asked for as unlisted as a link-only one', async () => {
    const formData = new FormData();
    formData.set('postFormat', 'text');
    formData.set('title', 'Lighting notes');
    formData.set('body', 'Key light at forty-five degrees, fill at half.');
    formData.set('visibility', 'unlisted');

    const result = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });

    expect(result).toMatchObject({ ok: true, submission: { visibility: 'unlisted' } });
  });

  it('rejects a title that is only whitespace', async () => {
    const formData = new FormData();
    formData.set('postFormat', 'text');
    formData.set('title', '   \n  ');
    formData.set('body', 'A text post whose author typed only spaces into the title.');
    formData.set('visibility', 'public');

    const result = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      body: { error: 'Add a title for your post.', field: 'title' },
    });
  });
});
