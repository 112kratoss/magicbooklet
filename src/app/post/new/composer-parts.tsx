'use client';

import Link from 'next/link';
import { useRef, useState, type ReactNode } from 'react';
import { LockKeyhole } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import PublicIdentityFields from '@/components/PublicIdentityFields';
import { TITLE_MAX_LENGTH } from '@/lib/post-limits';
import {
  claimPublicIdentity,
  getInitialPublicIdentity,
  isPublicIdentityReady,
  validatePublicIdentity,
  type PublicIdentityDraft,
  type PublicIdentityErrors,
  type PublicIdentityProfile,
} from '@/lib/public-identity';
import { TYPED_INPUT_PROPS } from '@/lib/typed-before-hydration';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';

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
 * What the composer of a post of several creations (owner, 2026-12-22) and the project editor
 * (owner, 2026-12-23) share: the post's words, who can see it, the mature mark, the recipe's line,
 * what went wrong, and the name and handle a public post needs. Both send a free recipe made from
 * the creations, so both hold a title to the length a recipe's needs.
 */

/** The Story's length, the post composer's own (`BODY_MAX_LENGTH` on the server). */
export const STORY_MAX_LENGTH = 2000;

const FIELD = 'mt-2 w-full rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-4 py-3 text-sm text-[var(--ui-text-primary)] outline-none transition focus:border-[var(--ui-focus)] disabled:opacity-60';

export function titleIsTooShort(title: string): boolean {
  return countTitleCharacters(title) < RECIPE_TITLE_MIN_LENGTH;
}

// The server draws both fields, so what a creator types before the page's script has run is handed
// over as their edit, as the post composer hands its title and note over.
export function TitleField({ id, value, onChange, disabled, hint = '', emptyHint = RECIPE_TITLE_TOO_SHORT_HINT, placeholder }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** While what it holds is being saved: a change made then would be lost without a word. */
  disabled: boolean;
  /** Said under the field once the title is long enough. */
  hint?: string;
  /** Said under a field nobody has written in, where the page does not already say one is needed. */
  emptyHint?: string;
  placeholder?: string;
}) {
  const length = countTitleCharacters(value);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useTypedBeforeHydration(inputRef, { drawn: value, enabled: true, onTyped: onChange });
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold text-[var(--ui-text-primary)]">Title</label>
        <span className={`text-xs tabular-nums ${length > TITLE_MAX_LENGTH ? 'text-rose-300' : 'text-[var(--ui-text-faint)]'}`}>
          {length}/{TITLE_MAX_LENGTH}
        </span>
      </div>
      <input
        id={id}
        ref={inputRef}
        {...TYPED_INPUT_PROPS}
        value={value}
        maxLength={TITLE_MAX_LENGTH}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby={`${id}-hint`}
        className={FIELD}
      />
      <p id={`${id}-hint`} className="mt-1.5 text-xs text-[var(--ui-text-muted)]">
        {(length === 0 ? emptyHint : titleIsTooShort(value) ? RECIPE_TITLE_TOO_SHORT_HINT : hint) || ' '}
      </p>
    </div>
  );
}

export function StoryField({ id, value, onChange, disabled, placeholder }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  placeholder: string;
}) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const write = (story: string) => onChange(story.slice(0, STORY_MAX_LENGTH));
  useTypedBeforeHydration(inputRef, { drawn: value, enabled: true, onTyped: write });
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold text-[var(--ui-text-primary)]">
          Story <span className="font-normal text-[var(--ui-text-faint)]">(optional)</span>
        </label>
        <span className="text-xs tabular-nums text-[var(--ui-text-faint)]">{value.length}/{STORY_MAX_LENGTH}</span>
      </div>
      <textarea
        id={id}
        ref={inputRef}
        value={value}
        rows={3}
        maxLength={STORY_MAX_LENGTH}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(event) => write(event.target.value)}
        className={`${FIELD} resize-y leading-6`}
      />
    </div>
  );
}

export function VisibilityField({ name, value, onChange, disabled, stacked = false }: {
  /** The radio group's name, one to a page. */
  name: string;
  value: PostVisibilityChoice;
  onChange: (value: PostVisibilityChoice) => void;
  disabled: boolean;
  /** One under the other at every width, for a column too narrow for three beside each other. */
  stacked?: boolean;
}) {
  return (
    <fieldset disabled={disabled} className="disabled:opacity-60">
      <legend className="text-sm font-semibold text-[var(--ui-text-primary)]">Who can see it</legend>
      <div className={`mt-2 grid gap-2 ${stacked ? '' : 'sm:grid-cols-3'}`}>
        {POST_VISIBILITY_CHOICES.map((choice) => {
          const words = POST_VISIBILITY_WORDS[choice];
          const selected = value === choice;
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
                name={name}
                value={choice}
                checked={selected}
                onChange={() => onChange(choice)}
                className="sr-only"
              />
              <span className="text-sm font-semibold text-[var(--ui-text-primary)]">{words.label}</span>
              <span className="text-xs leading-5 text-[var(--ui-text-muted)]">{words.hint}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/**
 * The post composer's own switch and words. A creation marked mature on its own post marks the
 * post it is put in whatever is sent, so then the box says so and takes no change.
 */
export function MatureField({ checked, lockedBecause, disabled, onChange }: {
  checked: boolean;
  /** Why the mark is set and stays; null while it is the creator's to set. */
  lockedBecause: string | null;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      className={`flex min-h-11 items-start gap-3 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] p-3 text-sm text-[var(--ui-text-secondary)] ${lockedBecause ? '' : 'cursor-pointer'}`}
    >
      <input
        type="checkbox"
        checked={checked || lockedBecause !== null}
        disabled={lockedBecause !== null || disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1"
      />
      <span>
        <span className="block font-semibold text-[var(--ui-text-primary)]">Mark as NSFW / mature</span>
        <span className="mt-1 block text-[var(--ui-text-muted)]">
          {lockedBecause ?? 'Cover this post’s media and text until viewers choose to reveal it. Community rules still apply.'}
        </span>
      </span>
    </label>
  );
}

export function FreeRecipeLine({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] p-3 text-sm text-[var(--ui-text-secondary)]">
      <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ui-accent-commerce)]" aria-hidden="true" />
      <span>
        <span className="font-semibold text-[var(--ui-text-primary)]">Free recipe. </span>
        {children}
      </span>
    </p>
  );
}

export type PublishFailure = {
  message: string;
  actionHref?: string;
  actionLabel?: string;
  /** Opened beside this page, which holds work that is not saved: the leave question is not asked for it. */
  newTab?: boolean;
};

/** Signing in on this page would drop what is on it: the session comes back to it from another tab. */
export const SESSION_ENDED: PublishFailure = {
  message: 'Your session has ended. Sign in again in a new tab, then come back here and save.',
  actionHref: '/login',
  actionLabel: 'Sign in',
  newTab: true,
};

export function PublishFailureNote({ failure, children }: { failure: PublishFailure; children?: ReactNode }) {
  return (
    <div role="alert" className="rounded-2xl border border-rose-500/20 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
      {failure.message}
      {failure.actionHref ? (
        <>
          {' '}
          <Link
            href={failure.actionHref}
            {...(failure.newTab ? { target: '_blank', rel: 'noopener' } : {})}
            className="ui-focus-ring rounded-lg font-semibold underline"
          >
            {failure.actionLabel ?? 'Fix it'}
          </Link>
        </>
      ) : null}
      {children}
    </div>
  );
}

/**
 * The name and handle a public post needs, which a new account has not chosen yet. They are asked
 * for beside the button and saved as part of publishing, as the post composer does: the server's
 * link to the profile left the composer and did not come back (max review of PR 1156, finding 12).
 */
export function usePublishIdentity({ idPrefix, initial, visibility, disabled }: {
  idPrefix: string;
  /** The account's name and handle as the page read them; null where it could not. */
  initial: PublicIdentityProfile | null;
  visibility: PostVisibilityChoice;
  disabled: boolean;
}): {
  /** The fields, while the post is to be public and the account has no name or handle. */
  fields: ReactNode;
  /** The server refused a public post for the profile: ask, whatever the page read. */
  ask: () => void;
  /** Saves what was filled in, where it is asked for. Answers what stops the publish, or null. */
  settle: (accessToken: string) => Promise<string | null>;
} {
  const { session, user } = useAuth();
  const [profile, setProfile] = useState<PublicIdentityProfile | null>(initial);
  const [refused, setRefused] = useState(false);
  const [edits, setEdits] = useState<PublicIdentityDraft | null>(null);
  const [errors, setErrors] = useState<PublicIdentityErrors>({});
  const identity = edits ?? getInitialPublicIdentity(profile, user);
  const asked = visibility === 'public' && (refused || (profile !== null && !isPublicIdentityReady(profile)));

  const settle = async (accessToken: string): Promise<string | null> => {
    if (!asked) return null;
    const problems = validatePublicIdentity(identity, profile?.username);
    if (problems.displayName || problems.username) {
      setErrors(problems);
      return 'Add your name and handle to publish publicly.';
    }
    const saved = await claimPublicIdentity(identity, accessToken);
    if (!saved.ok) {
      setErrors(saved.errors);
      return saved.message;
    }
    setProfile({ username: saved.profile.username, displayName: saved.profile.displayName });
    setRefused(false);
    setErrors({});
    return null;
  };

  return {
    ask: () => setRefused(true),
    settle,
    fields: asked ? (
      <PublicIdentityFields
        idPrefix={idPrefix}
        value={identity}
        errors={errors}
        disabled={disabled}
        accessToken={session?.access_token}
        savedUsername={profile?.username}
        onChange={(next) => {
          setEdits(next);
          setErrors({});
        }}
      />
    ) : null,
  };
}
