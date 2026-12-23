import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import type { ShowcaseMediaItem } from '@/lib/showcase';

import type { ProjectDraftShot } from '../../../../ugc-mobile/lib/post-project-policy/project-draft';

/** A creation as the server's draft reads it (`loadCreationPostDraft`), as a shot not saved yet. */
export function draftShot(item: CreationPostDraftItem): ProjectDraftShot {
  return {
    key: item.generationId,
    mediaId: null,
    generationId: item.generationId,
    title: '',
    mediaKind: item.mediaKind,
    previewUrl: item.previewUrl,
    width: item.width,
    height: item.height,
    creation: item.creation,
    isMature: item.isNsfw === true,
  };
}

/** A shot the project has, as its owner's read answers it (`projectShots`). */
export function savedShot(item: ShowcaseMediaItem): ProjectDraftShot {
  return {
    key: item.id,
    mediaId: item.id,
    generationId: item.creation?.generationId ?? null,
    title: item.shotTitle ?? '',
    mediaKind: item.mediaKind,
    previewUrl: item.previewUrl ?? (item.mediaKind === 'image' ? item.displayUrl ?? item.url : null),
    width: item.width ?? null,
    height: item.height ?? null,
    creation: item.creation ?? null,
    ...(item.creationDeleted ? { isDeleted: true } : {}),
  };
}
