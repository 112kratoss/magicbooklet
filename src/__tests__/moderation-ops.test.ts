import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import {
  getCanonicalOwnedModerationMediaPath,
  listAgentPublishedPostsForModeration,
  listOpenModerationReports,
  normalizeShowcaseMediaPath,
  revokePostPublicMedia,
  resolvePostReport,
  resolveSubjectReport,
} from '@/lib/moderation-ops';
import { createStoredRows } from '@/__tests__/fixtures/stored-rows';

const REPORT_ID = '10000000-0000-4000-8000-000000000001';
const POST_ID = '20000000-0000-4000-8000-000000000002';
const REVIEWER_ID = '30000000-0000-4000-8000-000000000003';
const COMMENT_ID = '40000000-0000-4000-8000-000000000004';
const TEMPLATE_ID = '90000000-0000-4000-8000-000000000009';
const TEMPLATE_CREATOR_ID = 'a0000000-0000-4000-8000-00000000000a';

function queryResult(data: unknown, error: unknown = null) {
  const result = Promise.resolve({ data, error });
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    order: vi.fn(() => query),
    lte: vi.fn(() => query),
    limit: vi.fn(() => query),
    range: vi.fn(() => query),
    update: vi.fn(() => query),
    maybeSingle: vi.fn(() => query),
    then: result.then.bind(result),
  };
  return query;
}

describe('moderation operations', () => {
  it('canonicalizes showcase paths and binds them to the reported post or generation', () => {
    const generationId = '80000000-0000-4000-8000-000000000008';
    expect(normalizeShowcaseMediaPath(
      `showcase_media/posts/${POST_ID}/0/proof.webp`,
    )).toBe(`posts/${POST_ID}/0/proof.webp`);
    expect(normalizeShowcaseMediaPath(
      `https://project.supabase.co/storage/v1/object/public/showcase_media/posts/${POST_ID}/0/proof.webp`,
    )).toBe(`posts/${POST_ID}/0/proof.webp`);
    expect(getCanonicalOwnedModerationMediaPath(
      `showcase/${generationId}/output.webp`,
      POST_ID,
      generationId,
    )).toBe(`showcase/${generationId}/output.webp`);
    // A creation marked NSFW keeps its copy in the private bucket.
    expect(getCanonicalOwnedModerationMediaPath(
      `private-posts/${generationId}/output.webp`,
      POST_ID,
      generationId,
    )).toBe(`private-posts/${generationId}/output.webp`);

    for (const storagePath of [
      'posts/another-post/private.webp',
      'private-posts/80000000-0000-4000-8000-000000000009/another-generation.webp',
      'posts/20000000-0000-4000-8000-000000000002/../another-post/private.webp',
      `posts/${POST_ID}/%252fanother-post/private.webp`,
      `posts/${POST_ID}/%255canother-post/private.webp`,
      `https://project.supabase.co/storage/v1/object/public/showcase_media/posts/${POST_ID}/../another-post/private.webp`,
    ]) {
      expect(getCanonicalOwnedModerationMediaPath(storagePath, POST_ID, generationId)).toBeNull();
    }
  });

  it('lists oldest open post and subject reports with reported-post context', async () => {
    const postReports = queryResult([{
      id: REPORT_ID,
      post_id: POST_ID,
      bundle_id: null,
      reporter_user_id: '40000000-0000-4000-8000-000000000004',
      reason: 'unsafe_content',
      details: 'Unsafe upload',
      status: 'open',
      created_at: '2026-07-21T01:00:00.000Z',
      updated_at: '2026-07-21T01:00:00.000Z',
    }]);
    const subjectReports = queryResult([{
      id: '50000000-0000-4000-8000-000000000005',
      reporter_user_id: '40000000-0000-4000-8000-000000000004',
      target_type: 'user',
      reported_user_id: '60000000-0000-4000-8000-000000000006',
      generation_id: null,
      reason: 'harassment',
      details: null,
      source_surface: 'creator-profile',
      status: 'reviewing',
      created_at: '2026-07-21T02:00:00.000Z',
      updated_at: '2026-07-21T02:30:00.000Z',
      reviewed_at: '2026-07-21T02:30:00.000Z',
      reviewed_by: REVIEWER_ID,
    }]);
    const posts = queryResult([{
      id: POST_ID,
      user_id: '70000000-0000-4000-8000-000000000007',
      title: 'Reported post',
      visibility: 'public',
      review_status: 'flagged',
      report_count: 1,
      created_at: '2026-07-20T01:00:00.000Z',
    }]);
    const from = vi.fn((table: string) => {
      if (table === 'post_reports') return postReports;
      if (table === 'moderation_reports') return subjectReports;
      if (table === 'posts') return posts;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const snapshot = await listOpenModerationReports({ from } as unknown as SupabaseClient, { limit: 25 });

    expect(postReports.eq).toHaveBeenCalledWith('status', 'open');
    expect(postReports.limit).toHaveBeenCalledWith(25);
    expect(subjectReports.in).toHaveBeenCalledWith('status', ['open', 'reviewing']);
    expect(posts.in).toHaveBeenCalledWith('id', [POST_ID]);
    expect(snapshot.postReports[0]).toMatchObject({
      id: REPORT_ID,
      postId: POST_ID,
      reason: 'unsafe_content',
      post: {
        id: POST_ID,
        reviewStatus: 'flagged',
        reportCount: 1,
      },
    });
    expect(snapshot.subjectReports[0]).toMatchObject({
      targetType: 'user',
      status: 'reviewing',
      reviewedBy: REVIEWER_ID,
    });
  });

  it('uses the service-role RPC for an atomic, auditable post takedown', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        status: 'taken_down',
        report_id: REPORT_ID,
        post_id: POST_ID,
        report_status: 'reviewed',
        post_review_status: 'hidden',
        resolved_report_count: 2,
        reviewed_at: '2026-07-21T03:00:00.000Z',
        reviewed_by: REVIEWER_ID,
      },
      error: null,
    }));
    const post = queryResult({
      id: POST_ID,
      user_id: '70000000-0000-4000-8000-000000000007',
      generation_id: '80000000-0000-4000-8000-000000000008',
      showcase_asset_path: `showcase/80000000-0000-4000-8000-000000000008/output.webp`,
      output_url: 'https://provider.example/original-output',
    });
    const postMedia = queryResult([{
      storage_path: `posts/${POST_ID}/0/proof.webp`,
      preview_storage_path: `posts/${POST_ID}/0/proof.preview.webp`,
      rendition_storage_path: `posts/${POST_ID}/0/proof.feed.mp4`,
      external_url: null,
    }]);
    const from = vi.fn((table: string) => {
      if (table === 'posts') return post;
      if (table === 'post_media') return postMedia;
      if (table === 'generations') return queryResult({
        id: '80000000-0000-4000-8000-000000000008',
        user_id: '70000000-0000-4000-8000-000000000007',
      });
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });
    const remove = vi.fn(async () => ({ data: [], error: null }));
    const exists = vi.fn(async () => ({ data: false, error: { status: 404 } }));
    const storageFrom = vi.fn(() => ({ remove, exists }));

    const result = await resolvePostReport({
      rpc,
      from,
      storage: { from: storageFrom },
    } as unknown as SupabaseClient, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Confirmed policy violation.',
    });

    expect(rpc).toHaveBeenCalledWith('resolve_post_report_for_ops', {
      p_report_id: REPORT_ID,
      p_reviewer_id: REVIEWER_ID,
      p_action: 'take_down',
      p_resolution_note: 'Confirmed policy violation.',
    });
    expect(result).toMatchObject({
      status: 'taken_down',
      postId: POST_ID,
      postReviewStatus: 'hidden',
      resolvedReportCount: 2,
      reviewedBy: REVIEWER_ID,
      revokedMediaCount: 4,
      mediaRevocationVerified: true,
      externalMediaRevocationRequired: true,
    });
    // The feed rendition is its own public object: a takedown that skips it
    // leaves the exact URL the feed was serving alive.
    expect(remove).toHaveBeenCalledWith([
      'showcase/80000000-0000-4000-8000-000000000008/output.webp',
      `posts/${POST_ID}/0/proof.webp`,
      `posts/${POST_ID}/0/proof.preview.webp`,
      `posts/${POST_ID}/0/proof.feed.mp4`,
    ]);
    expect(exists).toHaveBeenCalledTimes(4);
  });

  it('hydrates reported comments with enough context for an operator decision', async () => {
    const postReports = queryResult([]);
    const subjectReports = queryResult([{
      id: REPORT_ID,
      reporter_user_id: '50000000-0000-4000-8000-000000000005',
      target_type: 'comment',
      reported_user_id: null,
      generation_id: null,
      comment_id: COMMENT_ID,
      reason: 'harassment',
      details: 'Targeted abuse',
      source_surface: 'comments',
      status: 'open',
      created_at: '2026-07-21T02:00:00.000Z',
      updated_at: '2026-07-21T02:00:00.000Z',
      reviewed_at: null,
      reviewed_by: null,
    }]);
    const comments = queryResult([{
      id: COMMENT_ID,
      post_id: POST_ID,
      parent_comment_id: null,
      user_id: '60000000-0000-4000-8000-000000000006',
      body: 'Reported body',
      status: 'active',
      post: { visibility: 'public', review_status: 'flagged' },
    }]);
    const from = vi.fn((table: string) => {
      if (table === 'post_reports') return postReports;
      if (table === 'moderation_reports') return subjectReports;
      if (table === 'post_comments') return comments;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const snapshot = await listOpenModerationReports({ from } as unknown as SupabaseClient);

    expect(comments.in).toHaveBeenCalledWith('id', [COMMENT_ID]);
    expect(snapshot.subjectReports[0]).toMatchObject({
      targetType: 'comment',
      commentId: COMMENT_ID,
      comment: {
        id: COMMENT_ID,
        postId: POST_ID,
        body: 'Reported body',
        status: 'active',
        // Never edited: the edit history is not read at all.
        editedAt: null,
        earlierVersions: 0,
        // The post's state, so the queue links it only when it has a public page.
        postVisibility: 'public',
        postReviewStatus: 'flagged',
      },
    });
    expect(comments.select).toHaveBeenCalledWith(expect.stringContaining('post:posts!post_comments_post_id_fkey(visibility, review_status)'));
  });

  it('says a reported comment was edited, and how many earlier wordings are kept', async () => {
    const subjectReports = queryResult([{
      id: REPORT_ID,
      reporter_user_id: '50000000-0000-4000-8000-000000000005',
      target_type: 'comment',
      reported_user_id: null,
      generation_id: null,
      comment_id: COMMENT_ID,
      reason: 'harassment',
      details: 'Targeted abuse',
      source_surface: 'comments',
      status: 'open',
      created_at: '2026-07-21T02:00:00.000Z',
      updated_at: '2026-07-21T02:00:00.000Z',
      reviewed_at: null,
      reviewed_by: null,
    }]);
    // Reported, then reworded twice into something harmless.
    const comments = queryResult([{
      id: COMMENT_ID,
      post_id: POST_ID,
      parent_comment_id: null,
      user_id: '60000000-0000-4000-8000-000000000006',
      body: 'Nice work!',
      status: 'active',
      edited_at: '2026-11-13T12:00:00.000Z',
    }]);
    const edits = queryResult([{ comment_id: COMMENT_ID }, { comment_id: COMMENT_ID }]);
    const from = vi.fn((table: string) => {
      if (table === 'post_reports') return queryResult([]);
      if (table === 'moderation_reports') return subjectReports;
      if (table === 'post_comments') return comments;
      if (table === 'post_comment_edits') return edits;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const snapshot = await listOpenModerationReports({ from } as unknown as SupabaseClient);

    expect(comments.select).toHaveBeenCalledWith(expect.stringContaining('edited_at'));
    expect(edits.in).toHaveBeenCalledWith('comment_id', [COMMENT_ID]);
    expect(snapshot.subjectReports[0]?.comment).toMatchObject({
      body: 'Nice work!',
      editedAt: '2026-11-13T12:00:00.000Z',
      earlierVersions: 2,
    });
  });

  it('hydrates reported templates with their words, page and state for an operator decision', async () => {
    const postReports = queryResult([]);
    const subjectReports = queryResult([{
      id: REPORT_ID,
      reporter_user_id: '50000000-0000-4000-8000-000000000005',
      target_type: 'template',
      reported_user_id: null,
      generation_id: null,
      comment_id: null,
      template_id: TEMPLATE_ID,
      reason: 'stolen_content',
      details: null,
      source_surface: 'template-detail',
      status: 'open',
      created_at: '2026-10-15T02:00:00.000Z',
      updated_at: '2026-10-15T02:00:00.000Z',
      reviewed_at: null,
      reviewed_by: null,
    }]);
    const templates = queryResult([{
      id: TEMPLATE_ID,
      name: 'Neon portrait',
      slug: 'neon-portrait',
      description: 'Turns a selfie into a neon poster.',
      status: 'active',
      creator_user_id: TEMPLATE_CREATOR_ID,
    }]);
    const from = vi.fn((table: string) => {
      if (table === 'post_reports') return postReports;
      if (table === 'moderation_reports') return subjectReports;
      if (table === 'templates') return templates;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const snapshot = await listOpenModerationReports({ from } as unknown as SupabaseClient);

    expect(subjectReports.select).toHaveBeenCalledWith(expect.stringContaining('template_id'));
    expect(templates.in).toHaveBeenCalledWith('id', [TEMPLATE_ID]);
    expect(snapshot.subjectReports[0]).toMatchObject({
      targetType: 'template',
      templateId: TEMPLATE_ID,
      comment: null,
      template: {
        id: TEMPLATE_ID,
        name: 'Neon portrait',
        slug: 'neon-portrait',
        description: 'Turns a selfie into a neon poster.',
        status: 'active',
        creatorUserId: TEMPLATE_CREATOR_ID,
      },
    });
  });

  // Third review of PR 1156, finding 4: a report is the usual way a post comes down, and only a
  // hide made without one named the other posts that show the same creations.
  it('names the other posts on show with the same creation after a report’s take-down', async () => {
    const creationId = '80000000-0000-4000-8000-000000000008';
    const otherPostId = 'b0000000-0000-4000-8000-00000000000b';
    const rpc = vi.fn(async () => ({
      data: { status: 'taken_down', report_id: REPORT_ID, post_id: POST_ID, report_status: 'reviewed', post_review_status: 'hidden' },
      error: null,
    }));
    const shown = { visibility: 'public', archived_at: null, review_status: 'visible' };
    // Answered by what each read asks for: the revocation reads the post and its media whole,
    // the list reads the post's creation, the posts that hold it, and how each of those stands.
    const from = vi.fn((table: string) => ({
      select: (columns: string) => {
        if (table === 'posts' && columns === 'generation_id') return queryResult({ generation_id: creationId });
        if (table === 'posts' && columns === 'id, visibility, archived_at, review_status') {
          return queryResult([{ id: POST_ID, ...shown, review_status: 'hidden' }, { id: otherPostId, ...shown }]);
        }
        if (table === 'posts') {
          return queryResult({ id: POST_ID, user_id: '70000000-0000-4000-8000-000000000007', generation_id: creationId, showcase_asset_path: null, output_url: null });
        }
        if (table === 'post_media' && columns === 'post_id') return queryResult([{ post_id: otherPostId }]);
        if (table === 'post_media') return queryResult([]);
        if (table === 'generations') return queryResult({ id: creationId, user_id: '70000000-0000-4000-8000-000000000007' });
        if (table === 'post_media_public_copy_queue') return queryResult([]);
        throw new Error(`Unexpected table ${table}`);
      },
    }));
    const storageFrom = vi.fn(() => ({
      remove: vi.fn(async () => ({ data: [], error: null })),
      exists: vi.fn(async () => ({ data: false, error: { status: 404 } })),
    }));

    const result = await resolvePostReport({ rpc, from, storage: { from: storageFrom } } as unknown as SupabaseClient, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Confirmed policy violation.',
    });

    expect(result.status).toBe('taken_down');
    expect(result.postsShowingSameCreations).toEqual([otherPostId]);
  });

  it('fails closed when Storage still exposes a taken-down post object', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        status: 'taken_down',
        report_id: REPORT_ID,
        post_id: POST_ID,
        report_status: 'reviewed',
        post_review_status: 'hidden',
        reviewed_at: '2026-07-21T03:00:00.000Z',
        reviewed_by: REVIEWER_ID,
      },
      error: null,
    }));
    const from = vi.fn((table: string) => table === 'posts'
      ? queryResult({
          id: POST_ID,
          user_id: '70000000-0000-4000-8000-000000000007',
          generation_id: null,
          showcase_asset_path: `posts/${POST_ID}/0/proof.webp`,
          output_url: null,
        })
      : queryResult([]));
    const remove = vi.fn(async () => ({ data: [], error: null }));
    const exists = vi.fn(async () => ({ data: true, error: null }));

    await expect(resolvePostReport({
      rpc,
      from,
      storage: { from: vi.fn(() => ({ remove, exists })) },
    } as unknown as SupabaseClient, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
    })).rejects.toThrow('still exists after Storage revocation');
  });

  it('does not authorize a foreign generation prefix from a post reference alone', async () => {
    const foreignGenerationId = '80000000-0000-4000-8000-000000000009';
    const from = vi.fn((table: string) => {
      if (table === 'posts') return queryResult({
        id: POST_ID,
        user_id: '70000000-0000-4000-8000-000000000007',
        generation_id: foreignGenerationId,
        showcase_asset_path: `showcase/${foreignGenerationId}/private.webp`,
        output_url: null,
      });
      if (table === 'post_media') return queryResult([]);
      // Someone else's creation, and no link from its owner to the post's.
      if (table === 'generations') return queryResult({
        id: foreignGenerationId,
        user_id: '70000000-0000-4000-8000-000000000009',
      });
      if (table === 'profiles') return queryResult(null);
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });
    const remove = vi.fn();

    await expect(revokePostPublicMedia({
      from,
      storage: { from: vi.fn(() => ({ remove, exists: vi.fn() })) },
    } as unknown as SupabaseClient, POST_ID)).rejects.toThrow(
      'outside the reported post scope',
    );
    expect(remove).not.toHaveBeenCalled();
  });

  describe('a creation post', () => {
    const OWNER_ID = '70000000-0000-4000-8000-000000000007';
    const GUEST_ID = '70000000-0000-4000-8000-00000000000b';
    const GENERATION_ID = '80000000-0000-4000-8000-00000000000a';
    const SHOWCASE_PATH = `showcase/${GENERATION_ID}/output.abc123.webp`;

    // As publish writes it: the public copy in `showcase_asset_path`, and the
    // creation's private original, in the folder of whoever made it, as
    // `output_url`.
    function takenDownClient({
      generationOwnerId = OWNER_ID,
      showcasePath = SHOWCASE_PATH,
      outputUrl = `generated_images/${generationOwnerId}/generated_abc.png`,
      profiles = [],
      profilesError = false,
    }: {
      generationOwnerId?: string;
      showcasePath?: string;
      outputUrl?: string;
      profiles?: Array<Record<string, unknown>>;
      profilesError?: boolean;
    } = {}) {
      const stored = createStoredRows({
        posts: [{
          id: POST_ID,
          user_id: OWNER_ID,
          generation_id: GENERATION_ID,
          deleted_generation_id: null,
          showcase_asset_path: showcasePath,
          output_url: outputUrl,
        }],
        post_media: [],
        generations: [{ id: GENERATION_ID, user_id: generationOwnerId }],
        profiles,
        post_media_public_copy_queue: [],
      });
      const remove = vi.fn(async () => ({ data: [], error: null }));
      const exists = vi.fn(async () => ({ data: false, error: { status: 404 } }));
      const client = {
        from: (table: string) => (table === 'profiles' && profilesError
          ? queryResult(null, { message: 'profiles unavailable' })
          : stored.client.from(table)),
        storage: { from: vi.fn(() => ({ remove, exists })) },
      } as unknown as SupabaseClient;
      return { client, remove };
    }

    it('revokes its public copy and leaves its private original where it is', async () => {
      const { client, remove } = takenDownClient();

      await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({
        revokedMediaCount: 1,
        mediaRevocationVerified: true,
      });
      expect(remove).toHaveBeenCalledWith([SHOWCASE_PATH]);
    });

    it('revokes the private-bucket copy of a creation marked NSFW', async () => {
      const privateCopy = `private-posts/${GENERATION_ID}/output.abc123.webp`;
      const { client, remove } = takenDownClient({ showcasePath: privateCopy });

      await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({ revokedMediaCount: 1 });
      expect(remove).toHaveBeenCalledWith([privateCopy]);
    });

    it('still refuses an output that is not in the folder of whoever made the creation', async () => {
      const { client, remove } = takenDownClient({
        outputUrl: 'generated_images/70000000-0000-4000-8000-000000000009/generated_abc.png',
      });

      await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow('outside the reported post scope');
      expect(remove).not.toHaveBeenCalled();
    });

    // Publish files a creation made as a guest under the account the guest was
    // linked to; the generation keeps the guest's id.
    describe('made as a guest', () => {
      it('revokes its public copy', async () => {
        const { client, remove } = takenDownClient({
          generationOwnerId: GUEST_ID,
          profiles: [{ id: GUEST_ID, merged_into_user_id: OWNER_ID }],
        });

        await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({
          revokedMediaCount: 1,
          mediaRevocationVerified: true,
        });
        expect(remove).toHaveBeenCalledWith([SHOWCASE_PATH]);
      });

      it('still refuses the copy of a guest linked to another account', async () => {
        const { client, remove } = takenDownClient({
          generationOwnerId: GUEST_ID,
          profiles: [{ id: GUEST_ID, merged_into_user_id: '70000000-0000-4000-8000-00000000000c' }],
        });

        await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow('outside the reported post scope');
        expect(remove).not.toHaveBeenCalled();
      });

      it('fails as a read failure, not a scope refusal, when the link cannot be read', async () => {
        const { client, remove } = takenDownClient({ generationOwnerId: GUEST_ID, profilesError: true });

        await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow(
          'Failed to verify taken-down generation ownership: profiles unavailable',
        );
        expect(remove).not.toHaveBeenCalled();
      });
    });

    // `posts.generation_id` is ON DELETE SET NULL, and deleting a creation
    // that has a post keeps its copy for that post: the post records the
    // creation in `deleted_generation_id`, which only the database writes.
    describe('whose creation was deleted', () => {
      const PREVIEW_PATH = `showcase/${GENERATION_ID}/output.abc123.preview.0f1e2d.webp`;

      function mediaRow(postId: string, storagePath: string, previewPath: string | null = null) {
        return {
          post_id: postId,
          storage_path: storagePath,
          preview_storage_path: previewPath,
          rendition_storage_path: null,
          teaser_storage_path: null,
          display_storage_path: null,
          thumb_storage_path: null,
          external_url: null,
        };
      }

      function orphanedClient({
        showcasePath = SHOWCASE_PATH,
        outputUrl = `generated_images/${OWNER_ID}/generated_abc.png`,
        deletedGenerationId = GENERATION_ID,
        postMedia = [mediaRow(POST_ID, SHOWCASE_PATH, PREVIEW_PATH)],
        profiles = [],
        profilesError = false,
      }: {
        showcasePath?: string | null;
        outputUrl?: string;
        deletedGenerationId?: string | null;
        postMedia?: Array<Record<string, unknown>>;
        profiles?: Array<Record<string, unknown>>;
        profilesError?: boolean;
      } = {}) {
        const stored = createStoredRows({
          posts: [{
            id: POST_ID,
            user_id: OWNER_ID,
            generation_id: null,
            deleted_generation_id: deletedGenerationId,
            showcase_asset_path: showcasePath,
            output_url: outputUrl,
          }],
          post_media: postMedia,
          profiles,
          post_media_public_copy_queue: [],
        });
        const remove = vi.fn(async () => ({ data: [], error: null }));
        const exists = vi.fn(async () => ({ data: false, error: { status: 404 } }));
        const client = {
          from: (table: string) => (table === 'profiles' && profilesError
            ? queryResult(null, { message: 'profiles unavailable' })
            : stored.client.from(table)),
          storage: { from: vi.fn(() => ({ remove, exists })) },
        } as unknown as SupabaseClient;
        return { client, remove, reads: stored.reads };
      }

      it('revokes its public copy and the media made from it, from the folder it recorded', async () => {
        const { client, remove, reads } = orphanedClient();

        await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({
          revokedMediaCount: 2,
          mediaRevocationVerified: true,
        });
        expect(remove).toHaveBeenCalledWith([SHOWCASE_PATH, PREVIEW_PATH]);
        // The record is the proof: no creation or account is asked (the queue
        // read settles the post's public media copies, post-media-public-copies.ts).
        expect(reads.map((read) => read.table)).toEqual(['posts', 'post_media', 'post_media_public_copy_queue']);
      });

      it('revokes the copy of one made as a guest', async () => {
        const { client, remove } = orphanedClient({
          outputUrl: `generated_images/${GUEST_ID}/generated_abc.png`,
          profiles: [{ id: GUEST_ID, merged_into_user_id: OWNER_ID }],
        });

        await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({ revokedMediaCount: 2 });
        expect(remove).toHaveBeenCalledWith([SHOWCASE_PATH, PREVIEW_PATH]);
      });

      it('revokes the private-bucket copy of one marked NSFW', async () => {
        const privateCopy = `private-posts/${GENERATION_ID}/output.abc123.webp`;
        const { client, remove } = orphanedClient({ showcasePath: privateCopy, postMedia: [] });

        await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({ revokedMediaCount: 1 });
        expect(remove).toHaveBeenCalledWith([privateCopy]);
      });

      it('still refuses a creation folder the post did not record', async () => {
        const { client, remove } = orphanedClient({ deletedGenerationId: null });

        await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow('outside the reported post scope');
        expect(remove).not.toHaveBeenCalled();
      });

      it("still refuses media in another creation's folder", async () => {
        const { client, remove } = orphanedClient({
          postMedia: [
            mediaRow(POST_ID, SHOWCASE_PATH, PREVIEW_PATH),
            mediaRow(POST_ID, 'showcase/80000000-0000-4000-8000-00000000000e/second.webp'),
          ],
        });

        await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow('outside the reported post scope');
        expect(remove).not.toHaveBeenCalled();
      });

      it('still refuses an original outside the folders of the account and its guests', async () => {
        const { client, remove } = orphanedClient({
          outputUrl: 'generated_images/70000000-0000-4000-8000-000000000009/generated_abc.png',
          profiles: [{ id: '70000000-0000-4000-8000-000000000009', merged_into_user_id: null }],
        });

        await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow('outside the reported post scope');
        expect(remove).not.toHaveBeenCalled();
      });

      // Made private first, the post dropped its copy and the media rows naming
      // it; only the private original was left to name anything. A post
      // unlinked before the record existed has none, and still completes.
      it.each([
        ['with', GENERATION_ID],
        ['without', null],
      ])('takes down one made private before its creation was deleted, %s the record', async (_case, deletedGenerationId) => {
        const { client, remove } = orphanedClient({ showcasePath: null, postMedia: [], deletedGenerationId });

        await expect(revokePostPublicMedia(client, POST_ID)).resolves.toMatchObject({
          revokedMediaCount: 0,
          mediaRevocationVerified: true,
        });
        expect(remove).not.toHaveBeenCalled();
      });

      it('fails as a read failure, not a scope refusal, when the link cannot be read', async () => {
        const { client, remove } = orphanedClient({
          outputUrl: `generated_images/${GUEST_ID}/generated_abc.png`,
          profilesError: true,
        });

        await expect(revokePostPublicMedia(client, POST_ID)).rejects.toThrow(
          'Failed to verify taken-down generation ownership: profiles unavailable',
        );
        expect(remove).not.toHaveBeenCalled();
      });
    });
  });

  it('rejects malformed identifiers before touching the privileged client', async () => {
    const rpc = vi.fn();

    await expect(resolvePostReport({ rpc } as unknown as SupabaseClient, {
      reportId: 'not-a-uuid',
      reviewerId: REVIEWER_ID,
      action: 'dismiss',
    })).rejects.toThrow('Report id must be a UUID.');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses a subject decision that would leave no rationale', async () => {
    // A status change alone cannot answer an appeal, so the resolver rejects
    // an empty rationale before it reaches the database.
    const rpc = vi.fn();

    for (const note of ['', '   ', 'ab', 'x'.repeat(1001)]) {
      await expect(resolveSubjectReport({ rpc } as unknown as SupabaseClient, {
        reportId: REPORT_ID,
        reviewerId: REVIEWER_ID,
        action: 'resolve',
        resolutionNote: note,
      })).rejects.toThrow(/resolution note/i);
    }

    expect(rpc).not.toHaveBeenCalled();
  });

  it('uses the atomic subject resolver and reports comment enforcement details', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        status: 'resolved',
        report_id: REPORT_ID,
        target_type: 'comment',
        comment_id: COMMENT_ID,
        comment_status: 'removed_by_moderation',
        comment_removed: true,
        resolved_report_count: 2,
        reviewed_at: '2026-07-21T04:00:00.000Z',
        reviewed_by: REVIEWER_ID,
      },
      error: null,
    }));

    const result = await resolveSubjectReport({ rpc } as unknown as SupabaseClient, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'resolve',
      resolutionNote: '  Confirmed policy 4.2 violation.  ',
    });

    expect(rpc).toHaveBeenCalledWith('resolve_subject_report_for_ops', {
      p_report_id: REPORT_ID,
      p_reviewer_id: REVIEWER_ID,
      p_action: 'resolve',
      p_resolution_note: 'Confirmed policy 4.2 violation.',
    });
    expect(result).toEqual({
      status: 'resolved',
      reportId: REPORT_ID,
      targetType: 'comment',
      commentId: COMMENT_ID,
      commentStatus: 'removed_by_moderation',
      commentRemoved: true,
      templateId: null,
      templateStatus: null,
      templateDisabled: false,
      templateModerationDisabledAt: null,
      resolvedReportCount: 2,
      reviewedAt: '2026-07-21T04:00:00.000Z',
      reviewedBy: REVIEWER_ID,
    });
  });

  it('reports a template take-down from the same atomic resolver', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        status: 'resolved',
        report_id: REPORT_ID,
        target_type: 'template',
        comment_id: null,
        comment_status: null,
        comment_removed: false,
        template_id: TEMPLATE_ID,
        template_status: 'disabled',
        template_disabled: true,
        template_moderation_disabled_at: '2026-10-15T04:00:00+00:00',
        resolved_report_count: 3,
        reviewed_at: '2026-10-15T04:00:00.000Z',
        reviewed_by: REVIEWER_ID,
      },
      error: null,
    }));

    const result = await resolveSubjectReport({ rpc } as unknown as SupabaseClient, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'resolve',
      resolutionNote: 'Stolen demo media under policy 3.1.',
    });

    expect(rpc).toHaveBeenCalledWith('resolve_subject_report_for_ops', {
      p_report_id: REPORT_ID,
      p_reviewer_id: REVIEWER_ID,
      p_action: 'resolve',
      p_resolution_note: 'Stolen demo media under policy 3.1.',
    });
    expect(result).toEqual({
      status: 'resolved',
      reportId: REPORT_ID,
      targetType: 'template',
      commentId: null,
      commentStatus: null,
      commentRemoved: false,
      templateId: TEMPLATE_ID,
      templateStatus: 'disabled',
      templateDisabled: true,
      templateModerationDisabledAt: '2026-10-15T04:00:00+00:00',
      resolvedReportCount: 3,
      reviewedAt: '2026-10-15T04:00:00.000Z',
      reviewedBy: REVIEWER_ID,
    });
  });

  it('reports the hold on a template its creator had already disabled', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        status: 'resolved',
        report_id: REPORT_ID,
        target_type: 'template',
        template_id: TEMPLATE_ID,
        template_status: 'disabled',
        template_disabled: false,
        template_moderation_disabled_at: '2026-10-15T05:00:00+00:00',
        resolved_report_count: 1,
        reviewed_at: '2026-10-15T05:00:00.000Z',
        reviewed_by: REVIEWER_ID,
      },
      error: null,
    }));

    const result = await resolveSubjectReport({ rpc } as unknown as SupabaseClient, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'resolve',
      resolutionNote: 'Unsafe demo media under policy 2.4.',
    });

    // The decision did not disable it, yet it is held: the console can say both.
    expect(result).toMatchObject({
      targetType: 'template',
      templateDisabled: false,
      templateModerationDisabledAt: '2026-10-15T05:00:00+00:00',
    });
  });
});

// The MCP server's publish_post records each publication in agent_tool_calls; the queue's
// agent view is built from that record, so an operator can review what agents put on the feed.
describe('the agent view of the moderation queue', () => {
  const AGENT_POST_ID = '70000000-0000-4000-8000-000000000007';
  const AGENT_USER_ID = 'a1000000-0000-4000-8000-00000000000a';

  function ledger(rows: unknown[], error: unknown = null) {
    const result = Promise.resolve({ data: rows, error });
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn(() => query),
      or: vi.fn(() => query),
      not: vi.fn(() => query),
      in: vi.fn(() => query),
      order: vi.fn(() => query),
      limit: vi.fn(() => query),
      then: result.then.bind(result),
    };
    return query;
  }

  const reportOf = (postId: string, id: string) => ({
    id,
    post_id: postId,
    bundle_id: null,
    reporter_user_id: '40000000-0000-4000-8000-000000000004',
    reason: 'spam',
    details: null,
    status: 'open',
    created_at: '2026-11-09T01:00:00.000Z',
    updated_at: '2026-11-09T01:00:00.000Z',
  });

  it('narrows the open post reports to posts agents published, and leaves subject reports out of that view', async () => {
    const calls = ledger([{ post_id: AGENT_POST_ID, user_id: AGENT_USER_ID, client_id: 'client-claude', created_at: '2026-11-09T00:00:00.000Z' }]);
    const postReports = queryResult([reportOf(AGENT_POST_ID, REPORT_ID)]);
    const subjectReports = queryResult([{ id: 'never-read' }]);
    const posts = queryResult([{ id: AGENT_POST_ID, user_id: AGENT_USER_ID, title: 'By an agent', visibility: 'public', review_status: 'visible', report_count: 1, created_at: '2026-11-09T00:00:00.000Z' }]);
    const from = vi.fn((table: string) => {
      if (table === 'agent_tool_calls') return calls;
      if (table === 'post_reports') return postReports;
      if (table === 'moderation_reports') return subjectReports;
      if (table === 'posts') return posts;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const snapshot = await listOpenModerationReports({ from } as unknown as SupabaseClient, { limit: 25, source: 'agent' });
    expect(calls.eq).toHaveBeenCalledWith('tool', 'publish_post');
    expect(calls.eq).toHaveBeenCalledWith('ok', true);
    expect(postReports.eq).toHaveBeenCalledWith('status', 'open');
    expect(postReports.in).toHaveBeenCalledWith('post_id', [AGENT_POST_ID]);
    expect(from).not.toHaveBeenCalledWith('moderation_reports');
    expect(snapshot.postReports).toEqual([expect.objectContaining({ id: REPORT_ID, postId: AGENT_POST_ID, post: expect.objectContaining({ title: 'By an agent' }) })]);
    expect(snapshot.subjectReports).toEqual([]);
  });

  it('answers an empty agent view without reading a report when agents published nothing, and passes the ledger\'s error on', async () => {
    const from = vi.fn((table: string) => {
      if (table === 'agent_tool_calls') return ledger([]);
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });
    expect(await listOpenModerationReports({ from } as unknown as SupabaseClient, { source: 'agent' })).toEqual({ postReports: [], subjectReports: [] });
    // The ledger's two reads (publications, and unchanged repeats apart), and no report read.
    expect(from.mock.calls.map(([table]) => table)).toEqual(['agent_tool_calls', 'agent_tool_calls']);

    const broken = vi.fn(() => ledger(null as never, { message: 'relation does not exist' }));
    await expect(listOpenModerationReports({ from: broken } as unknown as SupabaseClient, { source: 'agent' }))
      .rejects.toThrow('Failed to list agent-published posts: relation does not exist');
  });

  it('lists the posts agents published with each post as it stands, a deleted one with no post', async () => {
    const deletedPostId = '70000000-0000-4000-8000-000000000008';
    const calls = ledger([
      // A publish of uploads names no creation in its row; a publish of a creation names it.
      { post_id: AGENT_POST_ID, user_id: AGENT_USER_ID, client_id: 'client-claude', created_at: '2026-11-09T02:00:00.000Z', generation_id: null },
      { post_id: deletedPostId, user_id: AGENT_USER_ID, client_id: 'client-codex', created_at: '2026-11-09T01:00:00.000Z', generation_id: '80000000-0000-4000-8000-000000000009' },
    ]);
    const posts = queryResult([{ id: AGENT_POST_ID, user_id: AGENT_USER_ID, title: 'By an agent', visibility: 'private', review_status: 'visible', report_count: 0, created_at: '2026-11-09T02:00:00.000Z', post_format: 'media' }]);
    const bundles = queryResult([]);
    const from = vi.fn((table: string) => {
      if (table === 'agent_tool_calls') return calls;
      if (table === 'posts') return posts;
      if (table === 'post_resource_bundles') return bundles;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const items = await listAgentPublishedPostsForModeration({ from } as unknown as SupabaseClient, { limit: 10 });
    expect(posts.in).toHaveBeenCalledWith('id', [AGENT_POST_ID, deletedPostId]);
    expect(items).toEqual([
      {
        postId: AGENT_POST_ID,
        userId: AGENT_USER_ID,
        clientId: 'client-claude',
        publishedAt: '2026-11-09T02:00:00.000Z',
        source: 'upload',
        resource: 'none',
        post: { id: AGENT_POST_ID, userId: AGENT_USER_ID, title: 'By an agent', visibility: 'private', reviewStatus: 'visible', reportCount: 0, createdAt: '2026-11-09T02:00:00.000Z' },
      },
      // A deleted creation post is still a creation's: its audit row names it. Its resource went with it.
      { postId: deletedPostId, userId: AGENT_USER_ID, clientId: 'client-codex', publishedAt: '2026-11-09T01:00:00.000Z', source: 'creation', resource: null, post: null },
    ]);
  });

  it('says what each post was made from, a creation, uploads or text, and whether it carries a resource, free or paid, in one read for the page', async () => {
    const textPostId = '70000000-0000-4000-8000-00000000000a';
    const uploadPostId = '70000000-0000-4000-8000-00000000000b';
    const creationPostId = '70000000-0000-4000-8000-00000000000c';
    const retiredPostId = '70000000-0000-4000-8000-00000000000d';
    const gonePostId = '70000000-0000-4000-8000-00000000000e';
    const call = (postId: string, generationId: string | null, at: string) => ({ post_id: postId, user_id: AGENT_USER_ID, client_id: 'client-claude', created_at: at, generation_id: generationId });
    const calls = ledger([
      call(textPostId, null, '2026-11-10T05:00:00.000Z'),
      call(uploadPostId, null, '2026-11-10T04:00:00.000Z'),
      call(creationPostId, '80000000-0000-4000-8000-000000000009', '2026-11-10T03:00:00.000Z'),
      call(retiredPostId, null, '2026-11-10T02:00:00.000Z'),
      call(gonePostId, null, '2026-11-10T01:00:00.000Z'),
    ]);
    const postRow = (id: string, format: string) => ({ id, user_id: AGENT_USER_ID, title: 'By an agent', visibility: 'public', review_status: 'visible', report_count: 0, created_at: '2026-11-10T00:00:00.000Z', post_format: format });
    const posts = queryResult([postRow(textPostId, 'text'), postRow(uploadPostId, 'mixed'), postRow(creationPostId, 'media'), postRow(retiredPostId, 'text')]);
    const bundles = queryResult([
      { post_id: textPostId, access_mode: 'paid', retired_at: null },
      { post_id: creationPostId, access_mode: 'free', retired_at: null },
      // Removed by its creator while people held it: the row stays, the post no longer carries it.
      { post_id: retiredPostId, access_mode: 'paid', retired_at: '2026-11-10T06:00:00.000Z' },
    ]);
    const from = vi.fn((table: string) => {
      if (table === 'agent_tool_calls') return calls;
      if (table === 'posts') return posts;
      if (table === 'post_resource_bundles') return bundles;
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });

    const items = await listAgentPublishedPostsForModeration({ from } as unknown as SupabaseClient, { limit: 10 });
    expect(items.map((item) => [item.postId, item.source, item.resource])).toEqual([
      [textPostId, 'text', 'paid'],
      [uploadPostId, 'upload', 'none'],
      [creationPostId, 'creation', 'free'],
      [retiredPostId, 'text', 'none'],
      // Deleted, and its audit row names no creation: uploads or text, which only the post said.
      [gonePostId, null, null],
    ]);
    expect(posts.select).toHaveBeenCalledWith('id, user_id, title, visibility, review_status, report_count, created_at, post_format');
    // One read of the bundles for the whole page, of the posts that still exist, and of the
    // access mode alone: nothing a resource holds.
    expect(from.mock.calls.filter(([table]) => table === 'post_resource_bundles')).toHaveLength(1);
    expect(bundles.select).toHaveBeenCalledWith('post_id, access_mode, retired_at');
    expect(bundles.in).toHaveBeenCalledWith('post_id', [textPostId, uploadPostId, creationPostId, retiredPostId]);

    // No post left to ask about: the bundles are not read at all.
    const emptyFrom = vi.fn((table: string) => {
      if (table === 'agent_tool_calls') return ledger([call(gonePostId, null, '2026-11-10T01:00:00.000Z')]);
      if (table === 'posts') return queryResult([]);
      if (table === 'post_media_public_copy_queue') return queryResult([]);
      throw new Error(`Unexpected table ${table}`);
    });
    expect(await listAgentPublishedPostsForModeration({ from: emptyFrom } as unknown as SupabaseClient, { limit: 10 }))
      .toEqual([expect.objectContaining({ postId: gonePostId, source: null, resource: null, post: null })]);

    const brokenFrom = vi.fn((table: string) => {
      if (table === 'agent_tool_calls') return ledger([call(textPostId, null, '2026-11-10T05:00:00.000Z')]);
      if (table === 'posts') return queryResult([postRow(textPostId, 'text')]);
      return queryResult(null, { message: 'permission denied' });
    });
    await expect(listAgentPublishedPostsForModeration({ from: brokenFrom } as unknown as SupabaseClient, { limit: 10 }))
      .rejects.toThrow('Failed to read the resources of agent-published posts: permission denied');
  });
});
