import { describe, expect, it, vi } from 'vitest';

import {
  isPublicIdentityRefusal,
  PostLifecycleRequestError,
  requestPostArchive,
  requestPostDelete,
  requestPostRestore,
  requestPostVisibilityChange,
} from '@/lib/post-lifecycle-client';
import { keepListPages, readReturnPages } from '@/lib/list-return';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('post lifecycle client', () => {
  // Every post goes through the post route, the same door the mobile app
  // uses; the route itself moves a creation's media between its public and
  // private copies. Splitting by post kind is what let the two clients
  // disagree.
  it('sends a generation-backed visibility change through the post route', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      success: true,
      visibility: 'unlisted',
      ownerPath: '/post/post-1/edit',
      showcasePath: '/showcase/post-1',
      resourceBundleStatus: 'draft',
    }));

    const result = await requestPostVisibilityChange({
      post: { id: 'post-1', generationId: 'gen-1' },
      visibility: 'unlisted',
      accessToken: 'token',
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledWith('/api/posts/post-1', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
      body: JSON.stringify({ visibility: 'unlisted' }),
    });
    expect(result).toEqual({
      visibility: 'unlisted',
      ownerPath: '/post/post-1/edit',
      showcasePath: '/showcase/post-1',
      resourceBundleStatus: 'draft',
    });
  });

  it('sends an uploaded post visibility change through the post route', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: true, visibility: 'public' }));

    const result = await requestPostVisibilityChange({
      post: { id: 'post-2', generationId: null },
      visibility: 'public',
      accessToken: 'token',
      fetchImpl,
    });

    expect(fetchImpl).toHaveBeenCalledWith('/api/posts/post-2', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token' },
      body: JSON.stringify({ visibility: 'public' }),
    });
    expect(result).toEqual({
      visibility: 'public',
      ownerPath: null,
      showcasePath: null,
      resourceBundleStatus: null,
    });
  });

  it('surfaces the server message and status when a change is refused', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(
      { success: false, error: 'Complete your profile before publishing publicly.', code: 'PROFILE_INCOMPLETE' },
      400,
    ));

    await expect(requestPostVisibilityChange({
      post: { id: 'post-2', generationId: null },
      visibility: 'public',
      accessToken: 'token',
      fetchImpl,
    })).rejects.toMatchObject({
      name: 'PostLifecycleRequestError',
      message: 'Complete your profile before publishing publicly.',
      status: 400,
      code: 'PROFILE_INCOMPLETE',
    });
  });

  // The refusal for the name and handle carries the field the server named,
  // which is how an owner surface tells it from every other refusal and asks
  // for the two fields instead of reporting it.
  it('keeps the field a refusal names, and tells the one for the name and handle', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({
      error: 'Complete your profile before publishing publicly: choose a custom handle and add your display name.',
      field: 'profile',
      actionHref: '/profile',
      actionLabel: 'Complete profile and return',
    }, 400));

    const refusal = await requestPostVisibilityChange({
      post: { id: 'post-2', generationId: null },
      visibility: 'public',
      accessToken: 'token',
      fetchImpl,
    }).catch((error: unknown) => error);

    expect(refusal).toMatchObject({ name: 'PostLifecycleRequestError', status: 400, field: 'profile' });
    expect(isPublicIdentityRefusal(refusal)).toBe(true);
    expect(isPublicIdentityRefusal(new PostLifecycleRequestError('Add a title.', { status: 400, field: 'title' }))).toBe(false);
    expect(isPublicIdentityRefusal(new PostLifecycleRequestError('Failed.', { status: 400 }))).toBe(false);
    expect(isPublicIdentityRefusal(new Error('profile'))).toBe(false);
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    const fetchImpl = vi.fn(async () => new Response('Bad Gateway', { status: 502 }));

    await expect(requestPostArchive({ postId: 'post-1', accessToken: 'token', fetchImpl }))
      .rejects.toEqual(new PostLifecycleRequestError('Failed to archive post.', { status: 502 }));
  });

  it('posts archive and restore without a body', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: true }));

    await requestPostArchive({ postId: 'post-1', accessToken: 'token', fetchImpl });
    await requestPostRestore({ postId: 'post-1', accessToken: 'token', fetchImpl });

    expect(fetchImpl).toHaveBeenNthCalledWith(1, '/api/posts/post-1/archive', {
      method: 'POST',
      headers: { Authorization: 'Bearer token' },
    });
    expect(fetchImpl).toHaveBeenNthCalledWith(2, '/api/posts/post-1/restore', {
      method: 'POST',
      headers: { Authorization: 'Bearer token' },
    });
  });

  it('reports a sold post as needing a forced delete instead of throwing', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(
      { error: 'This post has paid recipe purchases.', requiresForceDelete: true },
      409,
    ));

    await expect(requestPostDelete({ postId: 'post-1', accessToken: 'token', fetchImpl }))
      .resolves.toEqual({ deleted: false, requiresForceDelete: true });
    expect(fetchImpl).toHaveBeenCalledWith('/api/posts/post-1', expect.objectContaining({
      method: 'DELETE',
      body: JSON.stringify({ force: false }),
    }));
  });

  it('passes force through and reports a tombstoned delete', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ success: true, deleted: true, tombstoned: true }));

    await expect(requestPostDelete({ postId: 'post-1', accessToken: 'token', force: true, fetchImpl }))
      .resolves.toEqual({ deleted: true, tombstoned: true });
    expect(fetchImpl).toHaveBeenCalledWith('/api/posts/post-1', expect.objectContaining({
      body: JSON.stringify({ force: true }),
    }));
  });

  // Review of #1075: a list Back drew again kept every page after its first as it was, so a post
  // deleted (or archived, restored, made private) on another page came back with it, and Load more
  // went on from an offset the change had moved. Search's kept pages were already forgotten here.
  describe('forgets what lists kept for Back, and Studio\'s copy of its library', () => {
    const STUDIO_COPY = 'magicbooklet:creations-cache:v1:user-1';
    const keep = () => {
      keepListPages('probe:posts', 'user-1', { items: ['post-1', 'post-2'], nextOffset: 48 });
      window.sessionStorage.setItem(STUDIO_COPY, JSON.stringify({ fetchedAt: Date.now(), posts: [] }));
    };
    /** Back to the list now: what it would draw from what was kept. */
    const keptOnReturn = () => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      return readReturnPages('probe:posts', 'user-1');
    };

    it('once a post is deleted', async () => {
      keep();
      const fetchImpl = vi.fn(async () => jsonResponse({ success: true, deleted: true }));

      await requestPostDelete({ postId: 'post-1', accessToken: 'token', fetchImpl });

      expect(keptOnReturn()).toBeNull();
      expect(window.sessionStorage.getItem(STUDIO_COPY)).toBeNull();
    });

    it('once a post is archived or made private', async () => {
      keep();
      await requestPostArchive({ postId: 'post-1', accessToken: 'token', fetchImpl: vi.fn(async () => jsonResponse({ success: true })) });
      expect(keptOnReturn()).toBeNull();
      expect(window.sessionStorage.getItem(STUDIO_COPY)).toBeNull();

      keep();
      await requestPostVisibilityChange({
        post: { id: 'post-2', generationId: null },
        visibility: 'private',
        accessToken: 'token',
        fetchImpl: vi.fn(async () => jsonResponse({ success: true, visibility: 'private' })),
      });
      expect(keptOnReturn()).toBeNull();
    });

    it('but not for a delete the server refused or held for force', async () => {
      keep();
      const held = vi.fn(async () => jsonResponse({ error: 'Paid purchases.', requiresForceDelete: true }, 409));
      await requestPostDelete({ postId: 'post-1', accessToken: 'token', fetchImpl: held });
      const refused = vi.fn(async () => jsonResponse({ error: 'No.' }, 500));
      await expect(requestPostDelete({ postId: 'post-1', accessToken: 'token', fetchImpl: refused })).rejects.toThrow('No.');

      expect(keptOnReturn()).toEqual({ items: ['post-1', 'post-2'], nextOffset: 48 });
      expect(window.sessionStorage.getItem(STUDIO_COPY)).not.toBeNull();
    });
  });
});
