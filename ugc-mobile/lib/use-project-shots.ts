import { useQuery, type QueryClient } from '@tanstack/react-query';

import { ApiError, type MagicbookletApiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import {
  buildImmersiveOwnerPostItems,
  buildImmersiveShowcaseItems,
  type ImmersivePreviewItem,
} from '@/lib/immersive-preview-view-model';
import { IncompleteAnswerError, retryUnlessRefused } from '@/lib/one-time-post-read';
import { projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import type { ShowcaseMediaItem } from '@/lib/types';

/**
 * A project with its shots (owner, 2026-12-23). Every list sends a project's cover alone, so its
 * shots are read by id where they are shown: on its Details page, and full screen
 * (`app/post/shots/[id].tsx`).
 */

/** Every cached project of a post, whoever reads it: what a save and an unlock refresh. */
export function projectQueryKeys(postId: string) {
  return ['project', postId] as const;
}

/**
 * A project as one viewer reads it. Of its creator's own reads the one that also answers for a
 * private or archived one has a key apart. It is not the post's own key: the feeds seed that with
 * the card they opened, which holds the cover alone.
 */
export function projectQueryKey(postId: string, viewerId: string | null | undefined, own: boolean) {
  return [...projectQueryKeys(postId), viewerId ?? 'guest', own ? 'own' : 'shown'] as const;
}

/** The project of a post, read by its id. */
export async function readProject(
  api: Pick<MagicbookletApiClient, 'getOwnerPost' | 'getShowcasePost'>,
  postId: string,
  { own, viewerId, owner }: {
    own: boolean;
    viewerId: string | null;
    /** Who the creator is, for their own read, which does not say. */
    owner: { creatorLabel: string; creatorAvatar?: string | null; creatorId?: string | null };
  },
): Promise<ImmersivePreviewItem> {
  const item = own
    ? buildImmersiveOwnerPostItems('profile-posts', [(await api.getOwnerPost(postId)).post], owner)[0]
    : buildImmersiveShowcaseItems('showcase-feed', [(await api.getShowcasePost(postId)).item], viewerId)[0];
  if (!item?.projectShots?.length) throw new IncompleteAnswerError('This project came back without its shots.');
  return item;
}

/**
 * Whether a read says its project is no longer this reader's to see: covered as mature, made private,
 * taken down or deleted. A copy read before that is not shown then, though the query keeps it. Over a
 * dropped connection it is.
 */
export function isProjectWithdrawn(error: unknown): boolean {
  return error instanceof IncompleteAnswerError || (error instanceof ApiError && error.status === 404);
}

export interface ProjectShotsRead {
  /** In play order; empty until they are here. */
  shots: ShowcaseMediaItem[];
  /** The project as that read answered it, or null until then. */
  project: ImmersivePreviewItem | null;
  failed: boolean;
  /** Failed because it is no longer to be seen, where another try would answer the same. */
  withdrawn: boolean;
  retrying: boolean;
  retry: () => void;
}

/**
 * The shots of the project an item is, read once `active`. An item that came with them (a link's
 * post, a mature one its reader uncovered) needs no read: a covered project's by-id read answers
 * none, so what uncovered it is all there is.
 */
export function useProjectShots(item: ImmersivePreviewItem | null, active: boolean): ProjectShotsRead {
  const { api, user } = useAuth();
  const isProject = Boolean(item && projectOfMedia(item.mediaItems));
  const brought = item?.projectShots;
  const postId = item?.showcasePostId ?? null;
  const own = item?.sourceType === 'owner-post';
  const query = useQuery({
    queryKey: projectQueryKey(postId ?? '', user?.id, own),
    queryFn: () => readProject(api, postId!, {
      own,
      viewerId: user?.id ?? null,
      owner: { creatorLabel: item!.creatorLabel, creatorAvatar: item!.creatorAvatar, creatorId: item!.creatorId ?? null },
    }),
    enabled: active && isProject && Boolean(postId) && !brought,
    staleTime: 1000 * 60,
    retry: retryUnlessRefused,
  });
  const withdrawn = isProjectWithdrawn(query.error);
  const project = isProject ? (brought ? item : withdrawn ? null : query.data ?? null) : null;
  return {
    shots: project?.projectShots ?? [],
    project,
    failed: isProject && !project && query.isError,
    withdrawn: isProject && !project && withdrawn,
    retrying: query.isFetching,
    retry: () => void query.refetch(),
  };
}

/**
 * Keeps a project whose shots came with its item where the full-screen shot reads it, so opening
 * one asks the server nothing. It takes the place of an older copy, whose shots are not the ones
 * pressed. Never a mature one: what its reader uncovered stays out of the query cache
 * (`useNsfwReveal`), and goes over by hand (`lib/project-shot-viewer.ts`).
 */
export function seedProject(queryClient: Pick<QueryClient, 'getQueryData' | 'setQueryData'>, item: ImmersivePreviewItem, viewerId: string | null | undefined) {
  if (!item.projectShots?.length || !item.showcasePostId || item.isNsfw) return;
  const queryKey = projectQueryKey(item.showcasePostId, viewerId, item.sourceType === 'owner-post');
  // Read there itself, it is that copy: written again, it would count as just read.
  if (queryClient.getQueryData(queryKey) !== item) queryClient.setQueryData(queryKey, item);
}
