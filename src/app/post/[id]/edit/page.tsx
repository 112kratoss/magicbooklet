import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';

import { resolvePlaybackUrl } from '@/lib/media-descriptor';
import { getOwnerPostDetail } from '@/lib/owner-posts';
import { createNoIndexMetadata } from '@/lib/seo';
import { getServerAuthState, getServerPublicIdentity } from '@/lib/supabase-server';
import { AuthProvider } from '@/components/AuthProvider';
import { composerHeading } from '@/app/post/new/composer-heading';
import type { EditablePostDraft } from '@/app/post/new/post-editor-types';
import NewPostClient from '@/app/post/new/NewPostClient';
import PostTogetherComposer from '@/app/post/new/PostTogetherComposer';
import ProjectComposer from '@/app/post/new/ProjectComposer';
import { savedShot } from '@/app/post/new/project-shot-drafts';
import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import { postHasCreationItems } from '@/lib/post-creation-items';
import { postTogetherEditorReturnPath } from '@/lib/post-together-submit';
import { createServiceClient } from '@/lib/server-helpers';
import { MULTI_CREATION_WORDS, multiCreationStory } from '../../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { readPostVisibilityChoice } from '../../../../../ugc-mobile/lib/post-publish-policy/post-visibility';

type EditPostPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstValue(value: string | string[] | undefined): string | null {
  return (Array.isArray(value) ? value[0] : value) ?? null;
}

/**
 * The tab says what the composer's heading says for the way it was opened ("Update post",
 * or adding or pricing the post's recipe); it named nothing and read "Magic Booklet". The
 * address alone decides it, so the post is not read for it.
 */
export async function generateMetadata({ searchParams }: EditPostPageProps): Promise<Metadata> {
  const query = await searchParams;
  return createNoIndexMetadata(
    composerHeading({
      editing: true,
      project: firstValue(query.project) === '1',
      recipe: firstValue(query.recipe),
      from: firstValue(query.from),
      focus: firstValue(query.focus),
    }),
    'Edit your Magic Booklet post: its words, media, visibility and recipe.'
  );
}

function toEditablePostDraft(post: NonNullable<Awaited<ReturnType<typeof getOwnerPostDetail>>>): EditablePostDraft {
  return {
    id: post.id,
    isNsfw: post.isNsfw,
    generationId: post.generationId,
    title: post.title,
    rawTitle: post.rawTitle,
    description: post.description,
    prompt: post.prompt,
    body: post.body,
    visibility: post.visibility,
    category: post.category,
    postFormat: post.postFormat,
    sourceKind: post.sourceKind,
    sourceTool: post.sourceTool,
    sourceToolSlug: post.sourceToolSlug,
    sourceTools: post.sourceTools ?? null,
    mediaUrl: post.mediaUrl,
    mediaKind: post.mediaKind,
    mediaItems: post.mediaItems,
    archivedAt: post.archivedAt,
    resourceBundle: post.resourceBundleInput,
    hasPaidOrders: post.hasPaidOrders,
    resourceBundleBuyerCount: post.resourceBundleBuyerCount ?? 0,
    resourceBundleEverUnlocked: post.resourceBundleEverUnlocked === true,
    remixesAllowed: post.remixesAllowed,
    remixRecipeMode: post.remixRecipeMode,
  };
}

/**
 * A multi-creation post's media as its editor's strip draws it (owner, 2026-12-22): each place
 * with its picture and the creation it holds. A place whose creation was deleted keeps its
 * picture or clip and is named as that.
 */
function toCreationStripItems(post: NonNullable<Awaited<ReturnType<typeof getOwnerPostDetail>>>): CreationPostDraftItem[] {
  return post.mediaItems.map((item) => ({
    generationId: item.creation?.generationId ?? item.id,
    mediaKind: item.mediaKind === 'video' ? 'video' : 'image',
    previewUrl: item.previewUrl ?? (item.mediaKind === 'image' ? item.displayUrl ?? item.url : null),
    width: item.width ?? null,
    height: item.height ?? null,
    creation: item.creation ?? {
      generationId: item.id,
      model: '',
      modelLabel: MULTI_CREATION_WORDS.removedCreation,
    },
  }));
}

export default async function EditPostPage({ params, searchParams }: EditPostPageProps) {
  const { id } = await params;
  const resolvedSearchParams = await searchParams;
  const auth = await getServerAuthState();
  const returnUrlSearchParams = new URLSearchParams();

  for (const [key, value] of Object.entries(resolvedSearchParams)) {
    if (typeof value === 'string' && value) {
      returnUrlSearchParams.set(key, value);
    }
  }

  const returnUrl = returnUrlSearchParams.size > 0
    ? `/post/${id}/edit?${returnUrlSearchParams.toString()}`
    : `/post/${id}/edit`;

  if (!auth.session?.user) {
    redirect(`/login?returnUrl=${encodeURIComponent(returnUrl)}`);
  }

  const headerStore = await headers();
  const post = await getOwnerPostDetail(id, auth.session.user.id, {
    countryCode: headerStore.get('x-vercel-ip-country'),
  });

  if (!post) {
    notFound();
  }

  // A project has an editor of its own: its shots and final cut change too (owner, 2026-12-23).
  if (post.projectShots) {
    const cover = post.mediaItems[0];
    const finalCut = cover?.projectRole === 'final_cut' ? cover : null;
    return (
      <AuthProvider
        initialSession={auth.session}
        initialCredits={auth.credits}
        hasResolvedInitialState
      >
        <ProjectComposer
          initialShots={post.projectShots.map(savedShot)}
          returnTo={postTogetherEditorReturnPath(post, firstValue(resolvedSearchParams.returnTo))}
          initialPublicIdentity={getServerPublicIdentity(auth)}
          editing={{
            postId: post.id,
            title: post.rawTitle ?? post.title ?? '',
            story: multiCreationStory(post),
            visibility: readPostVisibilityChoice(post.visibility),
            isNsfw: post.isNsfw === true,
            finalCut: finalCut ? {
              mediaId: finalCut.id,
              view: {
                mediaKind: finalCut.mediaKind,
                url: resolvePlaybackUrl(finalCut),
                posterUrl: finalCut.previewUrl,
                name: finalCut.originalName,
                durationSeconds: finalCut.durationSeconds,
              },
            } : null,
            base: [
              ...(finalCut ? [{ mediaId: finalCut.id, title: null }] : []),
              ...post.projectShots.map((shot) => ({ mediaId: shot.id, title: shot.shotTitle ?? null })),
            ],
          }}
        />
      </AuthProvider>
    );
  }

  // A post of several creations (its media rows name them; the post links none itself) has an
  // editor of its own: its words and who sees it. The post composer would offer it uploads and a
  // priced recipe, which the save refuses for such a post.
  // Its items name their creations only while those are shown (an archived one reads as plain
  // media), so a post whose creations were all archived is asked about by its rows: the save
  // refuses it the post composer's media and recipe changes all the same.
  const holdsCreations = !post.generationId && (
    post.mediaItems.some((item) => item.creation)
    || (post.mediaItems.length >= 2 && await postHasCreationItems(createServiceClient(), post.id).catch(() => false))
  );
  if (holdsCreations) {
    return (
      <AuthProvider
        initialSession={auth.session}
        initialCredits={auth.credits}
        hasResolvedInitialState
      >
        <PostTogetherComposer
          initialItems={toCreationStripItems(post)}
          initialTitle={post.rawTitle ?? post.title ?? ''}
          // The post's page is not served for a private or an archived post, so those go back to
          // Studio's posts; the place the editor was opened from wins where the address names it.
          returnTo={postTogetherEditorReturnPath(post, firstValue(resolvedSearchParams.returnTo))}
          initialPublicIdentity={getServerPublicIdentity(auth)}
          editing={{
            postId: post.id,
            story: multiCreationStory(post),
            visibility: readPostVisibilityChoice(post.visibility),
            isNsfw: post.isNsfw === true,
          }}
        />
      </AuthProvider>
    );
  }

  return (
    <AuthProvider
      initialSession={auth.session}
      initialCredits={auth.credits}
      hasResolvedInitialState
    >
      <NewPostClient initialPost={toEditablePostDraft(post)} initialPublicIdentity={getServerPublicIdentity(auth)} />
    </AuthProvider>
  );
}
