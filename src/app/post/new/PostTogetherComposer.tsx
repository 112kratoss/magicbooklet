'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, Play, X } from 'lucide-react';

import { ModelTile } from '@/app/showcase/CreationRail';
import { useAuth } from '@/components/AuthProvider';
import { pushToast } from '@/components/feedback-state';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { forgetCreationsWorkspaceCache } from '@/lib/creations-workspace-cache';
import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import { TITLE_MAX_LENGTH } from '@/lib/post-limits';
import { readPostTogetherCreateOutcome } from '@/lib/post-together-submit';
import type { PublicIdentityProfile } from '@/lib/public-identity';
import { readJsonResponse } from '@/lib/read-json-response';

import {
  creationItemLabel,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_WORDS,
  multiCreationCreateFields,
  multiCreationUpdateBody,
  suggestMultiCreationTitle,
} from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import type { PostVisibilityChoice } from '../../../../ugc-mobile/lib/post-publish-policy/post-visibility';

import {
  FreeRecipeLine,
  MatureField,
  PublishFailureNote,
  STORY_MAX_LENGTH,
  StoryField,
  TitleField,
  titleIsTooShort,
  usePublishIdentity,
  VisibilityField,
  type PublishFailure,
} from './composer-parts';

/**
 * The composer of a multi-creation post (owner, 2026-12-22): the creations chosen in Studio as a
 * strip of cards, in the order they will show, then the post's words and who can see it. A card
 * is dragged to a new place, or moved a step with its arrows; ✕ takes one out while two remain.
 *
 * Everything the post is made of comes from the creations on the server (its media, its Made
 * with, its recipe), so this sends their ids and the words, nothing else. The server's checks are
 * the authority: a refusal is shown in its own words.
 *
 * It is the post's editor too (`editing`): a post keeps its creations and their order, so the
 * strip is shown as it stands, and a save sends the words and who can see it. The recipe stays
 * as it was published; the server refuses any other change to such a post.
 */

/** The post being edited, when the composer is an editor. */
export type PostTogetherEditing = {
  postId: string;
  /** The post's text, or the caption of a post made before the Story was sent as text. */
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
};

function move<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  const [item] = next.splice(from, 1);
  if (item === undefined) return next;
  next.splice(to, 0, item);
  return next;
}

export default function PostTogetherComposer({
  initialItems,
  initialTitle,
  returnTo,
  editing,
  initialMature = false,
  initialPublicIdentity = null,
}: {
  initialItems: CreationPostDraftItem[];
  /** The title suggested from the models, in order; the post's own when editing. */
  initialTitle: string;
  /** Where Back goes: the Studio view the creator came from, or the post when editing. */
  returnTo: string;
  editing?: PostTogetherEditing;
  /** One of the creations is marked mature on its own post: this post is, whatever is sent. */
  initialMature?: boolean;
  /** The account's name and handle as the page read them; null where it could not. */
  initialPublicIdentity?: PublicIdentityProfile | null;
}) {
  const router = useRouter();
  const { session } = useAuth();
  const [items, setItems] = useState(initialItems);
  const [title, setTitle] = useState(initialTitle.slice(0, TITLE_MAX_LENGTH));
  // The title follows the order while it is still the suggestion; words the creator wrote stay.
  const [titleIsSuggestion, setTitleIsSuggestion] = useState(!editing);
  const [story, setStory] = useState((editing?.story ?? '').slice(0, STORY_MAX_LENGTH));
  const [visibility, setVisibility] = useState<PostVisibilityChoice>(editing?.visibility ?? 'public');
  const matureLocked = !editing && initialMature;
  const [isNsfw, setIsNsfw] = useState(editing ? editing.isNsfw : initialMature);
  const [publishing, setPublishing] = useState(false);
  // The post is made, or the edit saved, and the page is on its way to it. The next page is a
  // cold render, and a button free again while it loads made a second post on a second press
  // (max review of PR 1156, finding 8; the post composer holds its own the same way).
  const [done, setDone] = useState(false);
  const busy = publishing || done;
  const publishIdentity = usePublishIdentity({
    idPrefix: 'post-together-identity',
    initial: initialPublicIdentity,
    visibility,
    disabled: busy,
  });
  const [failure, setFailure] = useState<PublishFailure | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  // One key per composed post, kept across retries: a publish whose answer was lost is answered
  // by the post it made, never made twice (`createPost.idempotency`).
  const idempotencyKey = useRef<string | null>(null);

  const reorder = (next: CreationPostDraftItem[]) => {
    setItems(next);
    if (titleIsSuggestion) {
      setTitle(suggestMultiCreationTitle(next.map((item) => item.creation.modelLabel)).slice(0, TITLE_MAX_LENGTH));
    }
  };
  const moveItem = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    reorder(move(items, from, to));
  };
  const removeItem = (generationId: string) => {
    if (items.length <= MULTI_CREATION_MIN_ITEMS) return;
    reorder(items.filter((item) => item.generationId !== generationId));
  };

  const canPublish = !busy && !titleIsTooShort(title) && items.length >= MULTI_CREATION_MIN_ITEMS;

  const publish = async () => {
    if (!canPublish) return;
    if (!session?.access_token) {
      router.push(`/login?returnUrl=${encodeURIComponent('/creations')}`);
      return;
    }
    setFailure(null);
    setPublishing(true);
    const accessToken = session.access_token;
    try {
      const unnamed = await publishIdentity.settle(accessToken);
      if (unnamed) {
        setFailure({ message: unnamed });
        return;
      }
      const mature = isNsfw || matureLocked;
      if (editing) {
        const response = await fetch(`/api/posts/${editing.postId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${accessToken}`,
          },
          // The words, the mature mark and who sees it, nothing else: a missing key keeps what
          // is stored, so the media and the recipe stay as published.
          body: JSON.stringify(multiCreationUpdateBody({ title, story, visibility, isNsfw: mature })),
        });
        const data = await readJsonResponse<{ success?: boolean; error?: string; field?: string }>(response);
        if (!response.ok || !data.success) {
          if (data.field === 'profile') publishIdentity.ask();
          setFailure({
            message: typeof data.error === 'string' && data.error ? data.error : 'Could not save this post. Try again.',
          });
          return;
        }
        setDone(true);
        // Studio's kept pages hold the post as it was.
        forgetCreationsWorkspaceCache(session.user?.id);
        // A post no longer shown has no page to go back to: Studio's posts hold it.
        router.replace(visibility === 'private' && returnTo.startsWith('/showcase/') ? '/creations?view=posts' : returnTo);
        router.refresh();
        return;
      }
      idempotencyKey.current ??= crypto.randomUUID();
      const formData = new FormData();
      const fields = multiCreationCreateFields({
        generationIds: items.map((item) => item.generationId),
        title,
        story,
        visibility,
        isNsfw: mature,
      });
      for (const [name, value] of Object.entries(fields)) formData.set(name, value);
      const response = await fetch('/api/posts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Idempotency-Key': idempotencyKey.current,
        },
        body: formData,
      });
      const outcome = readPostTogetherCreateOutcome(response.status, await readJsonResponse<Record<string, unknown>>(response));
      if (outcome.kind === 'refused') {
        // A key the server can no longer use, or one whose try wrote nothing, ends here: the next
        // press is a new post. One still running, throttled or failed on the server is kept, so a
        // retry answers the same post.
        if (outcome.dropKey) idempotencyKey.current = null;
        if (outcome.needsIdentity) {
          // Asked for in place, below; the server's link to the profile is not offered.
          publishIdentity.ask();
          setFailure({ message: outcome.message });
          return;
        }
        setFailure({
          message: outcome.message,
          ...(outcome.actionHref ? { actionHref: outcome.actionHref } : {}),
          ...(outcome.actionLabel ? { actionLabel: outcome.actionLabel } : {}),
        });
        return;
      }
      // The post made is this composer's post: a new set of creations is a new post.
      idempotencyKey.current = null;
      setDone(true);
      forgetCreationsWorkspaceCache(session.user?.id);
      if (outcome.notice) pushToast({ tone: 'info', message: outcome.notice });
      router.replace(outcome.path);
    } catch {
      setFailure({ message: 'Could not reach the server. Check your connection and try again.' });
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div className="ui-page ui-page-ambient px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto w-full max-w-3xl">
        <Link
          href={returnTo}
          className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full pr-3 text-sm font-semibold text-[var(--ui-text-muted)] transition hover:text-[var(--ui-text-primary)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {editing && returnTo.startsWith('/showcase/') ? 'Back to post' : 'Back to Studio'}
        </Link>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight text-[var(--ui-text-primary)] sm:text-3xl">
          {editing ? MULTI_CREATION_WORDS.editHeading : MULTI_CREATION_WORDS.postTogether}
        </h1>

        <section aria-labelledby="post-together-creations" className="mt-6">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="post-together-creations" className="text-sm font-semibold text-[var(--ui-text-primary)]">
              {MULTI_CREATION_WORDS.composerHeading}
            </h2>
            <p className="text-xs text-[var(--ui-text-muted)]">
              {editing ? MULTI_CREATION_WORDS.editOrderHint : MULTI_CREATION_WORDS.composerOrderHint}
            </p>
          </div>
          <ol data-testid="post-together-strip" className="mt-3 flex gap-3 overflow-x-auto pb-2">
            {items.map((item, index) => {
              const label = creationItemLabel(item.creation);
              return (
                <li
                  key={item.generationId}
                  draggable={!editing}
                  onDragStart={(event) => {
                    setDraggedId(item.generationId);
                    event.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(event) => {
                    if (!draggedId || draggedId === item.generationId) return;
                    event.preventDefault();
                    const from = items.findIndex((candidate) => candidate.generationId === draggedId);
                    if (from >= 0) moveItem(from, index);
                  }}
                  onDragEnd={() => setDraggedId(null)}
                  aria-label={`${index + 1}. ${label.spoken}`}
                  className={`ui-enter flex w-40 shrink-0 flex-col overflow-hidden rounded-2xl border bg-[var(--ui-surface-1)] transition duration-150 ${
                    editing ? '' : 'cursor-grab active:cursor-grabbing'
                  } ${
                    draggedId === item.generationId
                      ? 'border-[var(--ui-primary)] opacity-60'
                      : 'border-[var(--ui-border-subtle)]'
                  }`}
                >
                  <div className="relative aspect-[4/5] bg-[var(--ui-surface-inset)] text-[var(--ui-text-muted)]">
                    {item.previewUrl ? (
                      <OptimizedPreviewImage previewSrc={item.previewUrl} alt="" sizes="160px" className="object-cover" />
                    ) : (
                      <span className="flex h-full w-full items-center justify-center">
                        {item.mediaKind === 'video'
                          ? <Play className="h-6 w-6 fill-current" aria-hidden="true" />
                          : <ImageIcon className="h-6 w-6" aria-hidden="true" />}
                      </span>
                    )}
                    <span
                      aria-hidden="true"
                      className="absolute left-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--ui-primary)] text-xs font-bold tabular-nums text-[var(--ui-primary-on)]"
                    >
                      {index + 1}
                    </span>
                    {!editing && items.length > MULTI_CREATION_MIN_ITEMS ? (
                      <button
                        type="button"
                        onClick={() => removeItem(item.generationId)}
                        aria-label={`Take ${label.name} out of this post`}
                        className="ui-focus-ring absolute right-1 top-1 inline-flex h-11 w-11 items-center justify-center rounded-full text-white"
                      >
                        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/65 backdrop-blur-md">
                          <X className="h-4 w-4" aria-hidden="true" />
                        </span>
                      </button>
                    ) : null}
                  </div>
                  <div className="flex flex-1 flex-col gap-1 p-2.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <ModelTile label={label.name} size={20} />
                      <span className="truncate text-sm font-semibold text-[var(--ui-text-primary)]">{label.name}</span>
                    </div>
                    <p className="min-h-8 text-[11px] leading-4 tabular-nums text-[var(--ui-text-muted)]">{label.detail}</p>
                    {editing ? null : (
                      <div className="mt-auto flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => moveItem(index, index - 1)}
                          disabled={index === 0}
                          aria-label={`Move ${label.name} earlier`}
                          className="ui-focus-ring inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-3)] disabled:opacity-30"
                        >
                          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => moveItem(index, index + 1)}
                          disabled={index === items.length - 1}
                          aria-label={`Move ${label.name} later`}
                          className="ui-focus-ring inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-3)] disabled:opacity-30"
                        >
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <div className="mt-6">
          <TitleField
            id="post-together-title"
            value={title}
            disabled={busy}
            hint={titleIsSuggestion ? 'Suggested from the models. Make it yours.' : ''}
            onChange={(value) => {
              setTitle(value);
              setTitleIsSuggestion(false);
            }}
          />
        </div>
        <div className="mt-4">
          <StoryField
            id="post-together-story"
            value={story}
            disabled={busy}
            placeholder="Share the idea, process, or story behind it…"
            onChange={setStory}
          />
        </div>
        <div className="mt-4">
          <VisibilityField name="post-together-visibility" value={visibility} disabled={busy} onChange={setVisibility} />
        </div>
        <div className="mt-4">
          <MatureField
            checked={isNsfw}
            lockedBecause={matureLocked ? MULTI_CREATION_WORDS.matureFromCreation : null}
            disabled={busy}
            onChange={setIsNsfw}
          />
        </div>
        <div className="mt-4">
          <FreeRecipeLine>{MULTI_CREATION_WORDS.recipeLine}</FreeRecipeLine>
        </div>
        {failure ? <div className="mt-4"><PublishFailureNote failure={failure} /></div> : null}
        {publishIdentity.fields ? <div className="mt-4">{publishIdentity.fields}</div> : null}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void publish()}
            disabled={!canPublish}
            data-testid="post-together-publish"
            className="ui-button ui-button-primary ui-focus-ring font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {editing
              ? busy ? 'Saving…' : MULTI_CREATION_WORDS.saveChanges
              : busy ? 'Posting…' : MULTI_CREATION_WORDS.postTogether}
          </button>
          <Link href={returnTo} className="ui-button ui-button-ghost ui-focus-ring">
            {MULTI_CREATION_WORDS.cancel}
          </Link>
        </div>
      </div>
    </div>
  );
}
