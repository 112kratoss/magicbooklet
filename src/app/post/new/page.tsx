import type { Metadata } from 'next';

import { RequireAuth } from '@/components/RouteAuthBoundary';
import {
  CREATION_POST_DRAFT_COUNT_ERROR,
  loadCreationPostDraft,
  readDraftGenerationIds,
  type CreationPostDraft,
} from '@/lib/multi-creation-post-draft';
import { getSafeInternalReturnPath } from '@/lib/share';
import { createServiceClient } from '@/lib/server-helpers';
import { createNoIndexMetadata } from '@/lib/seo';
import { getServerAuthState, getServerPublicIdentity } from '@/lib/supabase-server';

import { composerHeading } from './composer-heading';
import NewPostClient from './NewPostClient';
import PostTogetherComposer from './PostTogetherComposer';

/** The tab says what the page's heading says; it named nothing and read "Magic Booklet". */
export const metadata: Metadata = createNoIndexMetadata(
  composerHeading({ editing: false }),
  'Share a creation, media made elsewhere or a text post with the Magic Booklet community.'
);

type NewPostPageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

const RETURN_PARAM_KEYS = ['generationId', 'generationIds', 'publishIntent', 'resourceMode', 'focus', 'from', 'returnTo', 'shareAfterPublish'] as const;

function getFirstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function buildNewPostReturnPath(
  searchParams: Record<string, string | string[] | undefined>
): string {
  const returnParams = new URLSearchParams();
  for (const key of RETURN_PARAM_KEYS) {
    const value = getFirstValue(searchParams[key]);
    if (value) {
      returnParams.set(key, value);
    }
  }

  return returnParams.size > 0
    ? `/post/new?${returnParams.toString()}`
    : '/post/new';
}

export default async function NewPostPage({ searchParams }: NewPostPageProps) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const returnTo = buildNewPostReturnPath(resolvedSearchParams);
  // The same cached read RequireAuth makes: the handle and name it holds say
  // whether the composer must ask for them before a public post.
  const auth = await getServerAuthState();

  // Several creations chosen in Studio (`?generationIds=a,b,c`): the composer of a post that
  // holds them together (owner, 2026-12-22). Its creations are read here, for the signed-in
  // creator, through the publish's own checks, so it opens only on what the publish will take.
  const generationIds = readDraftGenerationIds(getFirstValue(resolvedSearchParams.generationIds));
  if (generationIds) {
    const studioPath = getSafeInternalReturnPath(getFirstValue(resolvedSearchParams.returnTo), '/creations');
    const userId = auth.session?.user.id ?? null;
    const draft: CreationPostDraft | null = generationIds === 'invalid'
      ? { ok: false, error: CREATION_POST_DRAFT_COUNT_ERROR, status: 400 }
      : userId
        ? await loadCreationPostDraft({ adminSupabase: createServiceClient(), ownerUserId: userId, generationIds })
        : null;
    return (
      <RequireAuth returnTo={returnTo}>
        {draft?.ok ? (
          <PostTogetherComposer
            initialItems={draft.items}
            initialTitle={draft.suggestedTitle}
            returnTo={studioPath}
            initialMature={draft.isNsfw}
            initialPublicIdentity={getServerPublicIdentity(auth)}
          />
        ) : draft ? (
          <div className="ui-page ui-page-ambient px-4 py-8 sm:px-6 sm:py-12">
            <section className="ui-surface mx-auto max-w-xl p-6 text-center sm:p-8">
              <h1 className="text-xl font-semibold text-[var(--ui-text-primary)]">These creations can’t be posted together</h1>
              <p role="alert" className="mx-auto mt-2 max-w-md text-balance text-sm text-[var(--ui-text-muted)]">{draft.error}</p>
              <a href={studioPath} className="ui-button ui-button-primary ui-focus-ring mt-6">Back to Studio</a>
            </section>
          </div>
        ) : null}
      </RequireAuth>
    );
  }

  return (
    <RequireAuth returnTo={returnTo}>
      <NewPostClient initialPublicIdentity={getServerPublicIdentity(auth)} />
    </RequireAuth>
  );
}
