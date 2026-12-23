import { describe, expect, it } from 'vitest';

import { postTogetherEditorReturnPath, readPostTogetherCreateOutcome } from '@/lib/post-together-submit';

import {
  multiCreationCreateFields,
  multiCreationUpdateBody,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * What the composer of a post of several creations sends and how it reads the answer (max review
 * of PR 1156). Both composers send the same fields, so the rule is the shared policy's.
 */

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

describe('what a create and an edit send', () => {
  it('sends the ids in order, the title, who sees it and the mature mark', () => {
    expect(multiCreationCreateFields({ generationIds: [B, A], title: '  Two models ', story: '  ', visibility: 'unlisted', isNsfw: false }))
      .toEqual({ generationIds: JSON.stringify([B, A]), title: 'Two models', visibility: 'unlisted', isNsfw: 'false', postFormat: 'media' });
  });

  // The Story went out as the description: 1,000 characters on the server under a field that
  // takes 2,000, and not what Home, the reel and the feed draw under a post.
  it('sends the Story as the post’s text, with the format a post with text has', () => {
    const fields = multiCreationCreateFields({ generationIds: [A, B], title: 'Two', story: ' How they were made. ', visibility: 'public', isNsfw: true });
    expect(fields.body).toBe('How they were made.');
    expect(fields.description).toBeUndefined();
    expect(fields.postFormat).toBe('mixed');
    expect(fields.isNsfw).toBe('true');
  });

  it('sends an edit the words, the mark and who sees it alone, so the media and the recipe stay', () => {
    expect(multiCreationUpdateBody({ title: ' New ', story: ' ', visibility: 'private', isNsfw: false }))
      .toEqual({ title: 'New', body: null, description: null, visibility: 'private', isNsfw: false });
    expect(multiCreationUpdateBody({ title: 't', story: ' The story ', visibility: 'public', isNsfw: true }))
      .toEqual({ title: 't', body: 'The story', description: null, visibility: 'public', isNsfw: true });
  });
});

describe('how the web composer reads the create’s answer', () => {
  it('goes to the post it made, or to Studio’s posts for one with no page', () => {
    expect(readPostTogetherCreateOutcome(200, { success: true, postId: 'p1', showcasePath: '/showcase/p1' }))
      .toEqual({ kind: 'made', path: '/showcase/p1', notice: null });
    expect(readPostTogetherCreateOutcome(200, { success: true, postId: 'p1', showcasePath: null }))
      .toEqual({ kind: 'made', path: '/creations?view=posts', notice: null });
  });

  it('takes a publish the server ended as a private draft as the post, made, and says so', () => {
    expect(readPostTogetherCreateOutcome(409, { code: 'POST_SAVED_AS_DRAFT', postId: 'p1', error: 'It is private and could not be made public.' }))
      .toEqual({ kind: 'made', path: '/creations?view=posts', notice: 'Saved as a draft. It is private and could not be made public.' });
  });

  it('keeps the key while an earlier try is still running, throttled or failed on the server', () => {
    expect(readPostTogetherCreateOutcome(409, { code: 'POST_CREATE_IN_PROGRESS', error: 'Still publishing.' }))
      .toMatchObject({ kind: 'refused', dropKey: false, message: 'Still publishing.' });
    expect(readPostTogetherCreateOutcome(429, { error: 'Slow down.' })).toMatchObject({ kind: 'refused', dropKey: false });
    expect(readPostTogetherCreateOutcome(500, {})).toMatchObject({ kind: 'refused', dropKey: false, message: 'Could not publish this post. Try again.' });
  });

  it('drops a key the server can no longer use, and one whose try wrote nothing', () => {
    expect(readPostTogetherCreateOutcome(409, { code: 'IDEMPOTENCY_KEY_CONFLICT', error: 'Conflict.' })).toMatchObject({ kind: 'refused', dropKey: true });
    expect(readPostTogetherCreateOutcome(400, { error: 'Refused.', code: 'CREATION_ITEM_NEEDS_PAID_RECIPE' }))
      .toMatchObject({ kind: 'refused', dropKey: true, message: 'Refused.', needsIdentity: false });
  });

  it('knows the refusal a name and a handle answer, which the composer asks for in place', () => {
    expect(readPostTogetherCreateOutcome(400, { error: 'Add a name and handle.', field: 'profile', actionHref: '/profile', actionLabel: 'Edit profile' }))
      .toMatchObject({ kind: 'refused', needsIdentity: true });
  });
});

// Finding 13: the editor always went back to the post's page, which is not served for a private
// or an archived post, its owner included, so Save, Back and Cancel all landed on not-found.
describe('where the editor of such a post goes back to', () => {
  const post = { id: 'p1', visibility: 'public', archivedAt: null };

  it('goes back to the page of a post that has one', () => {
    expect(postTogetherEditorReturnPath(post, null)).toBe('/showcase/p1');
    expect(postTogetherEditorReturnPath({ ...post, visibility: 'unlisted' }, null)).toBe('/showcase/p1');
  });

  it('goes back to Studio’s posts for a private or an archived post', () => {
    expect(postTogetherEditorReturnPath({ ...post, visibility: 'private' }, null)).toBe('/creations?view=posts');
    expect(postTogetherEditorReturnPath({ ...post, archivedAt: '2026-12-22T10:00:00Z' }, null)).toBe('/creations?view=posts');
  });

  it('goes back where it was opened from when the address says, and nowhere off the site', () => {
    expect(postTogetherEditorReturnPath(post, '/creations?view=posts&filter=private')).toBe('/creations?view=posts&filter=private');
    expect(postTogetherEditorReturnPath(post, 'https://elsewhere.example/steal')).toBe('/showcase/p1');
    expect(postTogetherEditorReturnPath(post, '//elsewhere.example')).toBe('/showcase/p1');
  });
});
