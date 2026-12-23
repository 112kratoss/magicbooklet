import { useQuery } from '@tanstack/react-query';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { leaveProjectComposer, ProjectComposer } from '@/components/project-composer';
import { AppText, PrimaryButton, Screen, SecondaryButton, SectionTitle, StatusBlock } from '@/components/ui';
import { ApiError } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { PROJECT_REFUSALS, projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { draftShot, projectBase, savedFinalCut, savedShot } from '@/lib/post-project-policy/project-draft';
import { postTogetherDraftState, postTogetherStory, postTogetherVisibility, readProjectIds } from '@/lib/post-together-composer';
import { getShowcasePlaybackUrl } from '@/lib/showcase-media';

/**
 * Making a project and changing one (owner, 2026-12-23). `?generationIds=a,b,c` starts one on the
 * creations chosen in the library, in that order; without them it starts empty and its shots are
 * chosen in it; `?postId=` opens the project a post is.
 */
export default function ProjectScreen() {
  const params = useLocalSearchParams<{ generationIds?: string; postId?: string; shareAfterPublish?: string }>();
  const { api, user } = useAuth();
  const postId = typeof params.postId === 'string' && params.postId ? params.postId : null;
  const chosen = postId ? [] : readProjectIds(params.generationIds);
  // The editor is built anew on the project as it is read again.
  const [reads, setReads] = useState(0);

  const draftQuery = useQuery({
    queryKey: ['project-draft', user?.id, chosen?.join(',')],
    enabled: Boolean(user && chosen?.length),
    queryFn: () => api.getPostCreationDraft(chosen!, { project: true }),
    // Read as the editor opens, from the creations as they are now: nothing kept past it, and not
    // asked again while it is open.
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
  });
  const postQuery = useQuery({
    queryKey: ['project-edit', user?.id, postId],
    enabled: Boolean(user && postId),
    queryFn: () => api.getOwnerPost(postId!),
    // A saved edit returns to the screen that opened it; a kept copy would reopen on old shots.
    gcTime: 0,
    staleTime: Infinity,
  });

  if (!user) {
    return (
      <Screen>
        <SectionTitle title="Sign in to make a project." body="A project is made by an account, so it can be yours to edit and take down." />
        <PrimaryButton
          label="Sign in"
          accent="primary"
          onPress={() => router.push({ pathname: '/auth', params: { returnTo: '/(tabs)/profile?tab=creations' } } as never)}
        />
      </Screen>
    );
  }

  if (postId) {
    const post = postQuery.data?.post ?? null;
    if (post && !projectOfMedia(post.mediaItems)) return <Redirect href={`/post/new?postId=${encodeURIComponent(postId)}` as never} />;
    if (!post?.projectShots?.length) {
      return (
        <Screen>
          <Stack.Screen options={{ title: 'Edit Project' }} />
          {postQuery.isError || postQuery.isSuccess ? (
            <>
              <StatusBlock tone="danger" title="Could not load this project" body="Nothing has been changed. Check your connection, then try again." />
              <SecondaryButton label={postQuery.isFetching ? 'Loading…' : 'Retry'} disabled={postQuery.isFetching} onPress={() => void postQuery.refetch()} />
            </>
          ) : (
            <AppText variant="bodySm" color="muted">Loading your project…</AppText>
          )}
        </Screen>
      );
    }
    const cut = savedFinalCut(post.mediaItems);
    return (
      <ProjectComposer
        key={`${post.id}:${reads}`}
        initialShots={post.projectShots.map(savedShot)}
        editing={{
          postId: post.id,
          title: post.rawTitle ?? post.title ?? '',
          story: postTogetherStory(post),
          visibility: postTogetherVisibility(post.visibility),
          isNsfw: post.isNsfw === true,
          finalCut: cut ? {
            mediaId: cut.id,
            view: {
              mediaKind: cut.mediaKind,
              url: getShowcasePlaybackUrl(cut),
              posterUrl: cut.mediaKind === 'video' ? cut.previewUrl ?? null : null,
              name: null,
              durationSeconds: cut.durationSeconds ?? null,
            },
          } : null,
          base: projectBase(cut, post.projectShots),
          shareAfterSave: params.shareAfterPublish === '1',
        }}
        onReload={() => void postQuery.refetch().then((read) => { if (read.isSuccess) setReads((count) => count + 1); })}
      />
    );
  }

  // What was read stays: a later read that fails never takes the editor away.
  const draftState = chosen?.length ? postTogetherDraftState({
    hasData: Boolean(draftQuery.data),
    isError: draftQuery.isError,
    errorStatus: draftQuery.error instanceof ApiError ? draftQuery.error.status : null,
  }) : chosen ? 'ready' : 'refused';

  if (draftState === 'refused' || draftState === 'failed') {
    const refusal = draftState === 'failed' ? null
      : draftQuery.error instanceof Error ? draftQuery.error.message : PROJECT_REFUSALS.PROJECT_SHOTS_COUNT;
    return (
      <Screen>
        <Stack.Screen options={{ title: 'New Project' }} />
        <StatusBlock
          tone={refusal ? 'neutral' : 'danger'}
          title={refusal ? 'These creations can’t go in one project' : 'Could not read these creations'}
          body={refusal ?? 'Check your connection, then try again.'}
        />
        {refusal ? null : (
          <SecondaryButton label={draftQuery.isFetching ? 'Loading…' : 'Retry'} disabled={draftQuery.isFetching} onPress={() => void draftQuery.refetch()} />
        )}
        <SecondaryButton label="Back to creations" onPress={() => leaveProjectComposer(false)} />
      </Screen>
    );
  }

  if (draftState === 'loading') {
    return (
      <Screen>
        <Stack.Screen options={{ title: 'New Project' }} />
        <AppText variant="bodySm" color="muted">Reading your creations…</AppText>
      </Screen>
    );
  }

  return (
    <ProjectComposer
      key={chosen!.join(',')}
      initialShots={(draftQuery.data?.items ?? []).map(draftShot)}
      initialLeftOut={draftQuery.data?.leftOut}
      editing={null}
    />
  );
}
