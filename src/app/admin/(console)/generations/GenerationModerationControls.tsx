'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { EyeOff, ShieldBan, Undo2 } from 'lucide-react';
import clsx from 'clsx';

import { useAdminNotice } from '../../AdminNotice';
import { ROW_BUTTON } from '../AdminUi';

/**
 * What the form sends: a removal, a restore, or `hide_posts`, which goes over the posts of a
 * creation that already stands removed and records no removal.
 */
type Step = 'remove' | 'restore' | 'hide_posts';

type Outcome = {
  hiddenPostIds?: string[];
  restoredPostIds?: unknown;
  postsStillHiddenIds?: unknown;
  postsUnchecked?: unknown;
};

const countOf = (value: unknown) => (Array.isArray(value) ? value.length : 0);
const posts = (count: number) => `${count} post${count === 1 ? '' : 's'}`;

/**
 * What the action did to the posts that hold the creation, in a line (third review of PR 1156,
 * finding 4). A removal hides every one of them and a restore brings those back; the form used to
 * throw that answer away, so the operator was told nothing of the posts that went down, nor of
 * one that stayed down after the creation came back.
 */
export function describeCreationOutcome(step: Step, payload: Outcome): { text: string; pointsToHiddenPosts: boolean } {
  if (step === 'restore') {
    const back = countOf(payload.restoredPostIds);
    const stillHidden = countOf(payload.postsStillHiddenIds);
    const parts = ['Creation restored.'];
    if (back > 0) parts.push(`${posts(back)} hidden with it ${back === 1 ? 'is' : 'are'} back.`);
    if (stillHidden > 0) {
      parts.push(`${posts(stillHidden)} that hold${stillHidden === 1 ? 's' : ''} it ${stillHidden === 1 ? 'is' : 'are'} still hidden: look at ${stillHidden === 1 ? 'it' : 'each'}.`);
    }
    if (payload.postsUnchecked === true) parts.push('Its posts could not be gone over: some may still be hidden.');
    return { text: parts.join(' '), pointsToHiddenPosts: stillHidden > 0 || payload.postsUnchecked === true };
  }
  const hidden = countOf(payload.hiddenPostIds);
  const lead = step === 'remove' ? 'Creation removed. ' : '';
  return hidden > 0
    ? { text: `${lead}${posts(hidden)} that held it ${hidden === 1 ? 'was' : 'were'} hidden.`, pointsToHiddenPosts: true }
    : { text: `${lead}No post that holds it is left on show.`, pointsToHiddenPosts: false };
}

const STEPS: Record<Step, { label: string; confirmLabel: string; placeholder: string; fieldLabel: string }> = {
  remove: {
    label: 'Remove',
    confirmLabel: 'Confirm removal',
    placeholder: 'Policy section and evidence',
    fieldLabel: 'Reason for removing',
  },
  restore: {
    label: 'Restore',
    confirmLabel: 'Confirm restore',
    placeholder: 'Why this is being restored',
    fieldLabel: 'Reason for restoring',
  },
  hide_posts: {
    label: 'Hide its posts',
    confirmLabel: 'Hide its posts',
    placeholder: 'Policy section and evidence',
    fieldLabel: 'Reason for hiding its posts',
  },
};

/**
 * Per-generation remove/restore, shown inline in a row of the creations table.
 *
 * A rationale is required before either button enables, matching every other
 * moderation surface: the audit row is the only durable explanation, and a
 * removal with no reason cannot answer an appeal.
 *
 * A removal also hides every post that holds the creation. A removed row offers that half again
 * ("Hide its posts"): for a removal whose hides did not all land, which a reload left with no
 * way to send again, and for a creation removed before a removal hid posts at all. It is its own
 * action, so pressed on a row that is stale it never removes a creation that was restored since.
 */
export function GenerationModerationControls({
  generationId,
  isRemoved,
}: {
  generationId: string;
  isRemoved: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step | null>(null);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const say = useAdminNotice();
  // Kept across a failed try of the same step: a removal commits before its posts are hidden, so
  // the same key makes the next press finish that removal instead of recording another. Never
  // carried to another step: the database answers a key it has seen with what the key first did,
  // so a restore sent with a removal's key would be answered as a removal already made.
  const [submission, setSubmission] = useState<{ key: string; step: Step | null }>(() => ({ key: crypto.randomUUID(), step: null }));

  const offered: Step[] = isRemoved ? ['restore', 'hide_posts'] : ['remove'];

  // The open form is wider than the button it replaces, past the edge of a narrow window's table.
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (step) formRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [step]);

  function choose(next: Step) {
    setStep(next);
    setError(null);
    setSubmission(submission.step === null || submission.step === next
      ? { key: submission.key, step: next }
      : { key: crypto.randomUUID(), step: next });
  }

  async function submit() {
    if (!step || reason.trim().length < 3 || pending) return;
    setPending(true);
    setError(null);
    say(null);

    try {
      const response = await fetch('/api/admin/moderation/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationId, action: step, reason, idempotencyKey: submission.key }),
      });
      const payload = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(typeof payload?.error === 'string' ? payload.error : 'Action failed.');
        // A refusal recorded nothing under this key, and may be about the key itself.
        if (response.status === 400) setSubmission({ key: crypto.randomUUID(), step });
        return;
      }

      const { text, pointsToHiddenPosts } = describeCreationOutcome(step, payload as Outcome);
      say({
        text,
        link: pointsToHiddenPosts
          ? { href: '/admin/posts?state=hidden', label: 'Hidden posts' }
          : { href: `/admin/generations?q=${generationId}`, label: 'See the generation' },
        about: generationId,
        dealtWith: step === 'restore' ? [generationId] : (payload as Outcome).hiddenPostIds,
      });
      setReason('');
      setStep(null);
      setSubmission({ key: crypto.randomUUID(), step: null });
      router.refresh();
    } catch {
      setError('Action failed. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  if (!step) {
    return (
      <div className="flex gap-1.5">
        {offered.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => choose(option)}
            className={clsx(
              ROW_BUTTON,
              option === 'remove' ? 'bg-[rgba(255,124,139,0.14)] text-[var(--ui-accent-danger)]' : 'ui-button-secondary',
            )}
          >
            {option === 'remove' ? <ShieldBan className="h-3.5 w-3.5" aria-hidden /> : null}
            {option === 'restore' ? <Undo2 className="h-3.5 w-3.5" aria-hidden /> : null}
            {option === 'hide_posts' ? <EyeOff className="h-3.5 w-3.5" aria-hidden /> : null}
            {STEPS[option].label}
          </button>
        ))}
      </div>
    );
  }

  const config = STEPS[step];

  return (
    <div ref={formRef} className="flex min-w-[220px] flex-col gap-1.5">
      <textarea
        autoFocus
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        rows={2}
        maxLength={1000}
        aria-label={config.fieldLabel}
        placeholder={config.placeholder}
        className="ui-focus-ring w-full rounded-lg border border-[var(--ui-border-default)] bg-[var(--ui-surface-inset)] px-2 py-1.5 text-xs text-[var(--ui-text-primary)] placeholder:text-[var(--ui-text-faint)]"
      />
      {error ? (
        <p role="alert" className="text-xs font-semibold text-[var(--ui-accent-danger)]">{error}</p>
      ) : null}
      <div className="flex gap-1.5">
        <button
          type="button"
          onClick={submit}
          disabled={reason.trim().length < 3 || pending}
          className={clsx(
            ROW_BUTTON,
            'disabled:opacity-50',
            step === 'restore' ? 'ui-button-primary' : 'bg-[rgba(255,124,139,0.14)] text-[var(--ui-accent-danger)]',
          )}
        >
          {pending ? 'Working…' : config.confirmLabel}
        </button>
        <button
          type="button"
          onClick={() => { setStep(null); setError(null); }}
          className={clsx(ROW_BUTTON, 'ui-button-ghost')}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
