'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Image as ImageIcon, Loader2, LockKeyhole, Play, X } from 'lucide-react';

import { ModelTile } from '@/app/showcase/CreationRail';
import { useAuth } from '@/components/AuthProvider';
import { pushToast } from '@/components/feedback-state';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import PublicIdentityFields from '@/components/PublicIdentityFields';
import { forgetCreationsWorkspaceCache } from '@/lib/creations-workspace-cache';
import type { CreationPostDraftItem } from '@/lib/multi-creation-post-draft';
import { TITLE_MAX_LENGTH } from '@/lib/post-limits';
import { readPostTogetherCreateOutcome } from '@/lib/post-together-submit';
import {
  claimPublicIdentity,
  getInitialPublicIdentity,
  isPublicIdentityReady,
  validatePublicIdentity,
  type PublicIdentityDraft,
  type PublicIdentityErrors,
  type PublicIdentityProfile,
} from '@/lib/public-identity';
import { readJsonResponse } from '@/lib/read-json-response';
import { TYPED_INPUT_PROPS } from '@/lib/typed-before-hydration';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';

import {
  creationItemLabel,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_WORDS,
  multiCreationCreateFields,
  multiCreationUpdateBody,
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
  /** The post's text, or the caption of a post made before the Story was sent as text. */
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
};

type PublishFailure = { message: string; actionHref?: string; actionLabel?: string };

/** The Story's length, the post composer's own (`BODY_MAX_LENGTH` on the server). */
const STORY_MAX_LENGTH = 2000;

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
  const { session, user } = useAuth();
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
  // A public post needs a claimed handle and a display name, and a new account has neither. They
  // are asked for here, beside the button, and saved as part of publishing, as the post composer
  // does: the server's link to the profile left this composer and did not come back (finding 12).
  const [profile, setProfile] = useState<PublicIdentityProfile | null>(initialPublicIdentity);
  const [profileRefused, setProfileRefused] = useState(false);
  const [identityEdits, setIdentityEdits] = useState<PublicIdentityDraft | null>(null);
  const [identityErrors, setIdentityErrors] = useState<PublicIdentityErrors>({});
  const identity = identityEdits ?? getInitialPublicIdentity(profile, user);
  const needsPublicIdentity = visibility === 'public'
    && (profileRefused || (profile !== null && !isPublicIdentityReady(profile)));
  const [failure, setFailure] = useState<PublishFailure | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  // One key per composed post, kept across retries: a publish whose answer was lost is answered
  // by the post it made, never made twice (`createPost.idempotency`).
  const idempotencyKey = useRef<string | null>(null);
  // The server draws both fields, so what a creator types before the page's script has run is
  // handed over as their edit, as the post composer hands its title and note over.
  const titleRef = useRef<HTMLInputElement | null>(null);
  const storyRef = useRef<HTMLTextAreaElement | null>(null);
  useTypedBeforeHydration(titleRef, {
    drawn: title,
    enabled: true,
    onTyped: (value) => {
      setTitle(value);
      setTitleIsSuggestion(false);
    },
  });
  useTypedBeforeHydration(storyRef, { drawn: story, enabled: true, onTyped: (value) => setStory(value.slice(0, STORY_MAX_LENGTH)) });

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
  const canPublish = !publishing && !done && !titleTooShort && items.length >= MULTI_CREATION_MIN_ITEMS;

  const publish = async () => {
    if (!canPublish) return;
    if (!session?.access_token) {
      router.push(`/login?returnUrl=${encodeURIComponent('/creations')}`);
      return;
    }
    setFailure(null);
    if (needsPublicIdentity) {
      const problems = validatePublicIdentity(identity, profile?.username);
      if (problems.displayName || problems.username) {
        setIdentityErrors(problems);
        setFailure({ message: 'Add your name and handle to publish publicly.' });
        return;
      }
    }
    setPublishing(true);
    const accessToken = session.access_token;
    try {
      if (needsPublicIdentity) {
        const saved = await claimPublicIdentity(identity, accessToken);
        if (!saved.ok) {
          setIdentityErrors(saved.errors);
          setFailure({ message: saved.message });
          return;
        }
        setProfile({ username: saved.profile.username, displayName: saved.profile.displayName });
        setProfileRefused(false);
        setIdentityErrors({});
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
          if (data.field === 'profile') setProfileRefused(true);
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
          setProfileRefused(true);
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
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="post-together-story" className="text-sm font-semibold text-[var(--ui-text-primary)]">
              Story <span className="font-normal text-[var(--ui-text-faint)]">(optional)</span>
            </label>
            <span className="text-xs tabular-nums text-[var(--ui-text-faint)]">{story.length}/{STORY_MAX_LENGTH}</span>
          </div>
          <textarea
            id="post-together-story"
            ref={storyRef}
            value={story}
            rows={3}
            maxLength={STORY_MAX_LENGTH}
            placeholder="Share the idea, process, or story behind it…"
            onChange={(event) => setStory(event.target.value.slice(0, STORY_MAX_LENGTH))}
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

        {/* The post composer's own switch and words. A creation marked mature on its own post marks
            this one whatever is sent, so the box says so and takes no change. */}
        <label
          className={`mt-4 flex min-h-11 items-start gap-3 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] p-3 text-sm text-[var(--ui-text-secondary)] ${matureLocked ? '' : 'cursor-pointer'}`}
        >
          <input
            type="checkbox"
            checked={isNsfw || matureLocked}
            disabled={matureLocked || publishing}
            onChange={(event) => setIsNsfw(event.target.checked)}
            className="mt-1"
          />
          <span>
            <span className="block font-semibold text-[var(--ui-text-primary)]">Mark as NSFW / mature</span>
            <span className="mt-1 block text-[var(--ui-text-muted)]">
              {matureLocked
                ? MULTI_CREATION_WORDS.matureFromCreation
                : 'Cover this post’s media and text until viewers choose to reveal it. Community rules still apply.'}
            </span>
          </span>
        </label>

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

        {needsPublicIdentity ? (
          <div className="mt-4">
            <PublicIdentityFields
              idPrefix="post-together-identity"
              value={identity}
              errors={identityErrors}
              disabled={publishing || done}
              accessToken={session?.access_token}
              savedUsername={profile?.username}
              onChange={(next) => {
                setIdentityEdits(next);
                setIdentityErrors({});
              }}
            />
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
            {publishing || done ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
            {editing
              ? publishing || done ? 'Saving…' : MULTI_CREATION_WORDS.saveChanges
              : publishing || done ? 'Posting…' : MULTI_CREATION_WORDS.postTogether}
          </button>
          <Link href={returnTo} className="ui-button ui-button-ghost ui-focus-ring">
            {MULTI_CREATION_WORDS.cancel}
          </Link>
        </div>
      </div>
    </div>
  );
}
