import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import {
  applyNewPostToCaches,
  describeKeptDraftOpened,
  describeNewPostSaved,
  invalidateEditedPostCaches,
  invalidatePostCaches,
  publishCreationDraft,
  startCreationDraft,
  validateDraftForPublish,
} from '../lib/creation-publish';
import {
  buildCreationMadeWithRow,
  buildPublishGenerationPostPayload,
  getCreationPostTitleSuggestion,
  getDefaultPostComposerDraft,
  validatePostComposerDraft,
  willAttachGenerationReferences,
  withCreationRecipeDefaults,
  type PostComposerDraft,
} from '../lib/post-new-view-model';
import { profileQueryKey } from '../lib/profile-stats';
import type { GenerationListItem, OwnerPostsResponse, ProfileResponse } from '../lib/types';

/**
 * What a creation's post starts as, how it is sent and what its publish moves in the caches, lifted
 * out of the composer (`app/post/new.tsx`) so the creator's publish card (W5 of the large-screen
 * plan) holds the same draft and sends it the same way. One publish path: the composer calls these.
 */

function generation(overrides: Partial<GenerationListItem> = {}): GenerationListItem {
  return {
    id: 'gen-1',
    output_url: 'https://cdn.example.com/output.png',
    preview_url: 'https://cdn.example.com/output.preview.webp',
    status: 'succeeded',
    created_at: '2026-01-01T00:00:00.000Z',
    completed_at: '2026-01-01T00:01:00.000Z',
    model: 'seedream',
    category: 'image',
    title: 'Image result',
    description: 'A polished image',
    prompt: 'Make a glossy product photo',
    ...overrides,
  };
}

function opened(overrides: Partial<PostComposerDraft> = {}): PostComposerDraft {
  return { ...getDefaultPostComposerDraft(), ...overrides };
}

describe('where a new post of a creation starts', () => {
  it('is the creation, as media, made with Magic Booklet and its model, with the recipe it starts on', () => {
    const creation = generation();
    const draft = startCreationDraft(opened(), creation);
    const withRecipe = withCreationRecipeDefaults(opened(), creation);

    expect(draft).toEqual({
      ...withRecipe,
      mode: 'creation',
      proofMode: 'media',
      selectedGenerationId: 'gen-1',
      title: getCreationPostTitleSuggestion(creation, withRecipe.resource.accessMode).title,
      contentText: '',
      sourceTool: 'Magic Booklet',
      sourceToolSlug: 'magicbooklet',
      madeWithRows: [buildCreationMadeWithRow('seedream')],
      category: 'image',
    });
    // A free recipe holding the exact prompt (owner, 2026-11-03).
    expect(draft.resource.accessMode).toBe('free');
    expect(draft.resource.cards.map((card) => card.type)).toEqual(['prompt']);
  });

  it('files clips, motion and ads under video, and everything else under image', () => {
    for (const category of ['video', 'motion', 'ugc-ad'] as const) {
      expect(startCreationDraft(opened(), generation({ category })).category).toBe('video');
    }
    expect(startCreationDraft(opened(), generation({ category: 'image' })).category).toBe('image');
  });

  it('keeps a title already typed, and drops text written for a text post', () => {
    const draft = startCreationDraft(opened({ title: 'Mine', contentText: 'A thought' }), generation());
    expect(draft.title).toBe('Mine');
    expect(draft.contentText).toBe('');
  });

  it('leaves a draft that already holds this creation exactly as it is', () => {
    const held = opened({ mode: 'creation', selectedGenerationId: 'gen-1', title: 'Kept' });
    expect(startCreationDraft(held, generation())).toBe(held);
  });

  it('leaves the recipe of a saved post alone when an edit opens on its creation', () => {
    const saved = opened();
    const draft = startCreationDraft(saved, generation(), { keepsRecipe: true });
    expect(draft.resource).toBe(saved.resource);
    expect(draft.creationPackage).toBe(saved.creationPackage);
    expect(draft.selectedGenerationId).toBe('gen-1');
    // Its title is suggested for the recipe the post has, here none.
    expect(draft.title).toBe(getCreationPostTitleSuggestion(generation(), 'none').title);
  });
});

describe('whether a draft can be sent', () => {
  it('says what the composer’s own checks say, the creation’s saved inputs counted where a publish copies them', () => {
    const creation = generation();
    const ready = startCreationDraft(opened(), creation);
    expect(validateDraftForPublish(ready, creation)).toEqual(validatePostComposerDraft(ready, {
      includesCreationReferences: willAttachGenerationReferences(creation, ready),
    }));
    expect(validateDraftForPublish(ready, creation).valid).toBe(true);

    const untitled = { ...ready, title: '' };
    const refusal = validateDraftForPublish(untitled, creation);
    expect(refusal.valid).toBe(false);
    expect(refusal).toEqual(validatePostComposerDraft(untitled, {
      includesCreationReferences: willAttachGenerationReferences(creation, untitled),
    }));
  });

  it('holds a creation’s post until its creation is read, but not an edit, whose post has it', () => {
    const ready = startCreationDraft(opened(), generation());
    expect(validateDraftForPublish(ready, null)).toEqual({
      valid: false,
      message: 'Choose a finished creation before publishing.',
    });
    expect(validateDraftForPublish(ready, null, true).valid).toBe(validatePostComposerDraft(ready).valid);
  });
});

describe('publishing a creation', () => {
  it('sends the composer’s own payload to the creation route, and answers what the server said', async () => {
    const creation = generation();
    const draft = startCreationDraft(opened({ visibility: 'private' }), creation);
    const answer = { success: true, postId: 'post-1', visibility: 'private' };
    const publishGeneration = vi.fn().mockResolvedValue(answer);

    await expect(publishCreationDraft({ publishGeneration }, creation, draft)).resolves.toBe(answer);
    expect(publishGeneration).toHaveBeenCalledTimes(1);
    expect(publishGeneration).toHaveBeenCalledWith(buildPublishGenerationPostPayload(creation, draft));
  });

  it('lets a refusal through as the server worded it', async () => {
    const refusal = new Error('Add a display name before you post publicly.');
    const publishGeneration = vi.fn().mockRejectedValue(refusal);
    await expect(publishCreationDraft({ publishGeneration }, generation(), opened())).rejects.toBe(refusal);
  });
});

describe('what a new post moves in the caches', () => {
  function clientWithProfile(posts: number) {
    const queryClient = new QueryClient();
    queryClient.setQueryData(profileQueryKey('user-1'), { stats: { posts } } as unknown as ProfileResponse);
    return queryClient;
  }

  it('counts the post on the profile header at once and has Your Sales read again', () => {
    const queryClient = clientWithProfile(4);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const draft = startCreationDraft(opened(), generation());

    applyNewPostToCaches(queryClient, 'user-1', 'post-1', draft);

    expect(queryClient.getQueryData<ProfileResponse>(profileQueryKey('user-1'))?.stats?.posts).toBe(5);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['seller-dashboard-posts', 'user-1'] });
    // A creation's post is drawn from the server's row: no stand-in is put in the posts list.
    expect(queryClient.getQueryData(['profile-owner-posts', 'user-1'])).toBeUndefined();
  });

  it('puts a stand-in for a post that is not a creation’s at the top of the profile’s posts', () => {
    const queryClient = clientWithProfile(0);
    const draft = opened({ mode: 'text', proofMode: 'text', category: 'text', title: 'A note', contentText: 'Words' });

    applyNewPostToCaches(queryClient, 'user-1', 'post-9', draft);

    const posts = queryClient.getQueryData<InfiniteData<OwnerPostsResponse>>(['profile-owner-posts', 'user-1']);
    expect(posts?.pages[0]?.posts.map((post) => post.id)).toEqual(['post-9']);
  });

  it('reads the profile’s lists, the creations and Home’s shelf again, the long lists from their first page', async () => {
    const queryClient = new QueryClient();
    const pages = (count: number) => ({
      pages: Array.from({ length: count }, (_, index) => ({ page: index })),
      pageParams: Array.from({ length: count }, (_, index) => index),
    });
    queryClient.setQueryData(['profile-generations', 'user-1'], pages(3));
    queryClient.setQueryData(['profile-owner-posts', 'user-1'], pages(2));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    await invalidatePostCaches(queryClient, 'user-1');

    expect(queryClient.getQueryData<InfiniteData<unknown>>(['profile-generations', 'user-1'])?.pages).toHaveLength(1);
    expect(queryClient.getQueryData<InfiniteData<unknown>>(['profile-owner-posts', 'user-1'])?.pages).toHaveLength(1);
    const keys = invalidate.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    for (const key of [
      ['post-new-generations', 'user-1'],
      ['profile-generations', 'user-1'],
      ['profile-owner-posts', 'user-1'],
      profileQueryKey('user-1'),
      ['generations', 'user-1'],
      ['home-shelf'],
    ]) {
      expect(keys).toContain(JSON.stringify(key));
    }
    // Only the Recent timeline of the feed is read again, never a ranked lane.
    expect(invalidate.mock.calls.some(([filters]) => typeof filters?.predicate === 'function')).toBe(true);
  });
});

// The project's editor kept two of these to itself and missed the rest: after every saved edit the
// recipe still named the old shots (review of #1169, finding 3).
describe('what a saved edit moves in the caches', () => {
  it('has every screen it returns to read the post again: its page, its recipe, its shots and Your Sales', async () => {
    const queryClient = new QueryClient();
    const mine = [
      ['immersive-preview-source', 'profile-posts'], ['showcase-post', 'post-1', 'user-1'], ['owner-text-post', 'post-1', 'user-1'],
      ['seller-dashboard-posts', 'user-1'], ['post-resource-bundle', 'post-1', 'recipe-1', 'user-1'], ['project', 'post-1', 'user-1', 'own'],
    ];
    const others = [['post-resource-bundle', 'post-2', 'recipe-2', 'user-1'], ['project', 'post-2', 'user-1', 'own']];
    for (const queryKey of [...mine, ...others]) queryClient.setQueryData(queryKey, {});
    await invalidateEditedPostCaches(queryClient, 'user-1', 'post-1');
    const isStale = (queryKey: string[]) => queryClient.getQueryState(queryKey)?.isInvalidated;
    expect(mine.filter((queryKey) => !isStale(queryKey))).toEqual([]);
    expect(others.filter(isStale)).toEqual([]);
  });

  it('is asked of one place by the three composers', () => {
    for (const file of ['app/post/new.tsx', 'app/post/together.tsx', 'components/project-composer.tsx']) {
      const composer = readFileSync(join(__dirname, '..', file), 'utf8');
      expect(composer, file).toContain('invalidateEditedPostCaches(queryClient, user?.id');
      expect(composer, file).not.toContain("invalidateQueries({ queryKey: ['showcase-post'");
    }
  });
});

describe('what the composer says as it opens on a kept draft', () => {
  it('says the unfinished post was recovered, and names media that could not be', () => {
    expect(describeKeptDraftOpened(null, { handedOver: false })).toEqual({
      tone: 'neutral',
      title: 'Draft restored',
      body: 'Your unfinished post was recovered on this device.',
    });
    expect(describeKeptDraftOpened('One photo is gone.', { handedOver: false })).toEqual({
      tone: 'danger',
      title: 'Some media could not be restored',
      body: 'One photo is gone.',
    });
  });

  it('says nothing of a draft handed over from the creator’s card, but still names lost media', () => {
    expect(describeKeptDraftOpened(null, { handedOver: true })).toBeNull();
    expect(describeKeptDraftOpened('One photo is gone.', { handedOver: true })?.title)
      .toBe('Some media could not be restored');
  });
});

// The composer and the creator's publish card say the same thing once a post is made. A recipe on
// a post shared by link is on offer from the link (decision D5, 2026-12-04); on a private post it
// waits as a draft.
describe('what is said once a new post is made', () => {
  const saved = (visibility: PostComposerDraft['visibility'], accessMode: PostComposerDraft['resource']['accessMode']) => {
    const draft = getDefaultPostComposerDraft();
    return describeNewPostSaved({ visibility, resource: { ...draft.resource, accessMode } });
  };

  it('says a public post is live, with or without a recipe', () => {
    expect(saved('public', 'none')).toBe('Your post is now live in your profile.');
    expect(saved('public', 'paid')).toBe('Your post is now live in your profile.');
  });

  it('says a post shared by link can be opened from the link, and its recipe unlocked from it', () => {
    expect(saved('unlisted', 'none')).toBe('Your post is saved. Anyone with the link can open it.');
    for (const accessMode of ['free', 'paid'] as const) {
      expect(saved('unlisted', accessMode)).toBe('Your post is saved. Anyone with the link can open it and unlock its recipe.');
    }
  });

  it('says a private post is saved, and that its recipe waits', () => {
    expect(saved('private', 'none')).toBe('Your post is saved to your profile.');
    for (const accessMode of ['free', 'paid'] as const) {
      expect(saved('private', accessMode)).toBe('Your post is saved. Its recipe stays a draft until the post is public or shared by link.');
    }
  });
});

describe('one publish path', () => {
  const composer = readFileSync(join(__dirname, '..', 'app', 'post', 'new.tsx'), 'utf8');

  it('has the composer start, send and settle a creation’s post through the lifted functions', () => {
    expect(composer).toContain('startCreationDraft(');
    expect(composer).toContain('publishCreationDraft(');
    expect(composer).toContain('applyNewPostToCaches(');
    expect(composer).toContain('invalidatePostCaches(');
    expect(composer).toContain('validateDraftForPublish(');
    expect(composer).not.toContain('validatePostComposerDraft(');
    // No second copy of the call or of the cache work left behind in the screen.
    expect(composer).not.toContain('api.publishGeneration(');
    expect(composer).not.toContain('async function invalidatePostCaches');
    expect(composer).not.toContain('adjustProfileStats(');
  });
});
