'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, LockKeyhole, Play, X } from 'lucide-react';

import { ModelTile } from '@/app/showcase/CreationRail';
import { useAuth } from '@/components/AuthProvider';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import { TITLE_MAX_LENGTH } from '@/lib/post-limits';
import { readJsonResponse } from '@/lib/read-json-response';
import { TYPED_INPUT_PROPS } from '@/lib/typed-before-hydration';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';

import {
  creationItemLabel,
  MULTI_CREATION_FORM_FIELD,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_WORDS,
  suggestMultiCreationTitle,
} from '../../../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  countTitleCharacters,
  RECIPE_TITLE_MIN_LENGTH,
  RECIPE_TITLE_TOO_SHORT_HINT,
} from '../../../../ugc-mobile/lib/post-publish-policy/post-publish-policy';
import {
  POST_VISIBILITY_CHOICES,
  POST_VISIBILITY_WORDS,
  type PostVisibilityChoice,
} from '../../../../ugc-mobile/lib/post-publish-policy/post-visibility';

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
  description: string;
  visibility: PostVisibilityChoice;
};

type PublishFailure = { message: string; actionHref?: string; actionLabel?: string };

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
}: {
  initialItems: CreationPostDraftItem[];
  /** The title suggested from the models, in order; the post's own when editing. */
  initialTitle: string;
  /** Where Back goes: the Studio view the creator came from, or the post when editing. */
  returnTo: string;
  editing?: PostTogetherEditing;
}) {
  const router = useRouter();
  const { session } = useAuth();
  const [items, setItems] = useState(initialItems);
  const [title, setTitle] = useState(initialTitle.slice(0, TITLE_MAX_LENGTH));
  // The title follows the order while it is still the suggestion; words the creator wrote stay.
  const [titleIsSuggestion, setTitleIsSuggestion] = useState(!editing);
  const [description, setDescription] = useState(editing?.description ?? '');
  const [visibility, setVisibility] = useState<PostVisibilityChoice>(editing?.visibility ?? 'public');
  const [publishing, setPublishing] = useState(false);
  const [failure, setFailure] = useState<PublishFailure | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  // One key per composed post, kept across retries: a publish whose answer was lost is answered
  // by the post it made, never made twice (`createPost.idempotency`).
  const idempotencyKey = useRef<string | null>(null);
  // The server draws both fields, so what a creator types before the page's script has run is
  // handed over as their edit, as the post composer hands its title and note over.
  const titleRef = useRef<HTMLInputElement | null>(null);
  const descriptionRef = useRef<HTMLTextAreaElement | null>(null);
  useTypedBeforeHydration(titleRef, {
    drawn: title,
    enabled: true,
    onTyped: (value) => {
      setTitle(value);
      setTitleIsSuggestion(false);
    },
  });
  useTypedBeforeHydration(descriptionRef, { drawn: description, enabled: true, onTyped: setDescription });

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

  const titleLength = countTitleCharacters(title);
  const titleTooShort = titleLength < RECIPE_TITLE_MIN_LENGTH;
  const canPublish = !publishing && !titleTooShort && items.length >= MULTI_CREATION_MIN_ITEMS;

  const publish = async () => {
    if (!canPublish) return;
    if (!session?.access_token) {
      router.push(`/login?returnUrl=${encodeURIComponent('/creations')}`);
      return;
    }
    setFailure(null);
    setPublishing(true);
    if (editing) {
      try {
        const response = await fetch(`/api/posts/${editing.postId}`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          // The words and who sees it, nothing else: a missing key keeps what is stored, so the
          // media and the recipe stay as published.
          body: JSON.stringify({ title: title.trim(), description: description.trim() || null, visibility }),
        });
        const data = await readJsonResponse<{ success?: boolean; error?: string }>(response);
        if (!response.ok || !data.success) {
          setFailure({
            message: typeof data.error === 'string' && data.error ? data.error : 'Could not save this post. Try again.',
          });
          return;
        }
        router.push(returnTo);
        router.refresh();
      } catch {
        setFailure({ message: 'Could not reach the server. Check your connection and try again.' });
      } finally {
        setPublishing(false);
      }
      return;
    }
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const formData = new FormData();
      formData.set(MULTI_CREATION_FORM_FIELD, JSON.stringify(items.map((item) => item.generationId)));
      formData.set('title', title.trim());
      if (description.trim()) formData.set('description', description.trim());
      formData.set('visibility', visibility);
      formData.set('postFormat', 'media');
      const response = await fetch('/api/posts', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Idempotency-Key': idempotencyKey.current,
        },
        body: formData,
      });
      const data = await readJsonResponse<{
        success?: boolean;
        postId?: string;
        showcasePath?: string | null;
        ownerPath?: string;
        error?: string;
        actionHref?: string;
        actionLabel?: string;
      }>(response);
      if (!response.ok || !data.success) {
        setFailure({
          message: typeof data.error === 'string' && data.error ? data.error : 'Could not publish this post. Try again.',
          ...(typeof data.actionHref === 'string' ? { actionHref: data.actionHref } : {}),
          ...(typeof data.actionLabel === 'string' ? { actionLabel: data.actionLabel } : {}),
        });
        return;
      }
      // The post made is this composer's post: a new set of creations is a new post.
      idempotencyKey.current = null;
      router.push(data.showcasePath ?? '/creations?view=posts');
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
          {editing ? 'Back to post' : 'Back to Studio'}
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
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="post-together-title" className="text-sm font-semibold text-[var(--ui-text-primary)]">Title</label>
            <span className={`text-xs tabular-nums ${titleLength > TITLE_MAX_LENGTH ? 'text-rose-300' : 'text-[var(--ui-text-faint)]'}`}>
              {titleLength}/{TITLE_MAX_LENGTH}
            </span>
          </div>
          <input
            id="post-together-title"
            ref={titleRef}
            {...TYPED_INPUT_PROPS}
            value={title}
            maxLength={TITLE_MAX_LENGTH}
            onChange={(event) => {
              setTitle(event.target.value);
              setTitleIsSuggestion(false);
            }}
            aria-describedby="post-together-title-hint"
            className="mt-2 w-full rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-4 py-3 text-sm text-[var(--ui-text-primary)] outline-none transition focus:border-[var(--ui-focus)]"
          />
          <p id="post-together-title-hint" className="mt-1.5 text-xs text-[var(--ui-text-muted)]">
            {titleTooShort ? RECIPE_TITLE_TOO_SHORT_HINT : titleIsSuggestion ? 'Suggested from the models. Make it yours.' : ' '}
          </p>
        </div>

        <div className="mt-4">
          <label htmlFor="post-together-description" className="text-sm font-semibold text-[var(--ui-text-primary)]">
            Caption <span className="font-normal text-[var(--ui-text-faint)]">(optional)</span>
          </label>
          <textarea
            id="post-together-description"
            ref={descriptionRef}
            value={description}
            rows={3}
            onChange={(event) => setDescription(event.target.value)}
            className="mt-2 w-full resize-y rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-4 py-3 text-sm leading-6 text-[var(--ui-text-primary)] outline-none transition focus:border-[var(--ui-focus)]"
          />
        </div>

        <fieldset className="mt-4">
          <legend className="text-sm font-semibold text-[var(--ui-text-primary)]">Who can see it</legend>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {POST_VISIBILITY_CHOICES.map((choice) => {
              const words = POST_VISIBILITY_WORDS[choice];
              const selected = visibility === choice;
              return (
                <label
                  key={choice}
                  className={`flex cursor-pointer flex-col gap-1 rounded-2xl border p-3 transition-colors duration-150 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--ui-focus)]/55 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-[var(--ui-bg-app)] ${
                    selected
                      ? 'border-[var(--ui-primary)] bg-[var(--ui-primary)]/10'
                      : 'border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] hover:border-[var(--ui-border-strong)]'
                  }`}
                >
                  <input
                    type="radio"
                    name="post-together-visibility"
                    value={choice}
                    checked={selected}
                    onChange={() => setVisibility(choice)}
                    className="sr-only"
                  />
                  <span className="text-sm font-semibold text-[var(--ui-text-primary)]">{words.label}</span>
                  <span className="text-xs leading-5 text-[var(--ui-text-muted)]">{words.hint}</span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <p className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] p-3 text-sm text-[var(--ui-text-secondary)]">
          <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ui-accent-commerce)]" aria-hidden="true" />
          <span>
            <span className="font-semibold text-[var(--ui-text-primary)]">Free recipe. </span>
            {MULTI_CREATION_WORDS.recipeLine}
          </span>
        </p>

        {failure ? (
          <div role="alert" className="mt-4 rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
            {failure.message}
            {failure.actionHref ? (
              <>
                {' '}
                <Link href={failure.actionHref} className="ui-focus-ring rounded-lg font-semibold underline">
                  {failure.actionLabel ?? 'Fix it'}
                </Link>
              </>
            ) : null}
          </div>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => void publish()}
            disabled={!canPublish}
            data-testid="post-together-publish"
            className="ui-button ui-button-primary ui-focus-ring font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {publishing ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {editing
              ? publishing ? 'Saving…' : MULTI_CREATION_WORDS.saveChanges
              : publishing ? 'Posting…' : MULTI_CREATION_WORDS.postTogether}
          </button>
          <Link href={returnTo} className="ui-button ui-button-ghost ui-focus-ring">
            {MULTI_CREATION_WORDS.cancel}
          </Link>
        </div>
      </div>
    </div>
  );
}
