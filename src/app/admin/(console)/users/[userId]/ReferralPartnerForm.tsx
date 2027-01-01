'use client';

import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { BadgePercent } from 'lucide-react';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';
import { readJsonResponse } from '@/lib/read-json-response';
import { useTypedBeforeHydration } from '@/lib/use-typed-before-hydration';

import { useAdminNotice } from '../../../AdminNotice';

const INPUT_CLASSES = 'ui-focus-ring w-full rounded-xl border border-[var(--ui-border-default)] '
  + 'bg-[var(--ui-surface-inset)] px-3 py-2.5 text-sm text-[var(--ui-text-primary)] '
  + 'placeholder:text-[var(--ui-text-faint)]';

/**
 * Makes an account a creator partner, or ends it. The partner rate itself is
 * the server's (`CREATOR_PARTNER_INVITER_REWARD_BPS`): the form sends only
 * yes or no, so the console cannot send a mistyped rate.
 */
export function ReferralPartnerForm({
  userId,
  partnerPercent,
  creatorPartnerPercent,
  programPercent,
}: {
  userId: string;
  /** The partner rate in force, or null while the account earns the program's. */
  partnerPercent: number | null;
  /** The rate making this account a partner gives it. */
  creatorPartnerPercent: number;
  /** The program's rate, or null when it could not be read. */
  programPercent: number | null;
}) {
  const router = useRouter();
  const say = useAdminNotice();
  const fieldId = useId();
  const [reason, setReason] = useState('');
  // The page is drawn on the server; a reason typed before its script ran
  // never reached this state and left the button disabled (as in UserSanctionForm).
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  useTypedBeforeHydration(reasonRef, { drawn: '', enabled: true, onTyped: setReason });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const isPartner = partnerPercent !== null;
  const canSubmit = reason.trim().length >= 3 && !pending;
  const standardRate = programPercent === null ? 'the standard rate' : `the standard ${programPercent}%`;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;

    setPending(true);
    setError(null);
    say(null);
    setResult(null);

    try {
      const response = await fetch('/api/admin/users/referral-partner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, partner: !isPartner, reason }),
      });
      const payload = await readJsonResponse<{ status?: string; error?: string }>(response);

      if (!response.ok) {
        setError(typeof payload.error === 'string' ? payload.error : 'The decision could not be saved.');
        return;
      }

      setResult(
        payload.status === 'unchanged'
          ? 'Already recorded — nothing changed.'
          : isPartner
            ? `Partnership ended. Friends' top-ups from now on earn ${standardRate}.`
            : `Creator partner. Friends' top-ups from now on earn ${creatorPartnerPercent}%.`,
      );
      setReason('');
      router.refresh();
    } catch {
      setError('The decision could not be saved. Check your connection and try again.');
    } finally {
      setPending(false);
    }
  }

  return (
    <Surface variant="card" padding="md">
      <div className="flex items-center gap-2">
        <BadgePercent
          className={clsx('h-5 w-5', isPartner ? 'text-[#5ee9a4]' : 'text-[var(--ui-text-faint)]')}
          aria-hidden
        />
        <Text as="h2" variant="label">Creator partner</Text>
      </div>

      <Text variant="bodySm" className="mt-2">
        {isPartner
          ? `Creator partner — earns ${partnerPercent}% of every top-up their invited friends make.`
          : `Earns ${standardRate} of every top-up their invited friends make.`}
      </Text>
      <Text variant="caption" className="mt-2 block">
        Applies to top-ups paid from the moment it is saved; rewards already paid keep their rate.
        Invited friends still get the standard first-top-up bonus. Their Invite &amp; Earn screen shows
        the new rate.
      </Text>

      <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-3">
        <div>
          <label htmlFor={`${fieldId}-reason`}>
            <Text as="span" variant="caption" className="uppercase tracking-[0.08em]">
              Reason (recorded in the partner log)
            </Text>
          </label>
          <textarea
            ref={reasonRef}
            id={`${fieldId}-reason`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            required
            minLength={3}
            maxLength={1000}
            placeholder={isPartner
              ? 'Why the partnership ends'
              : 'Who they are and why they get the partner rate'}
            className={clsx(INPUT_CLASSES, 'mt-1.5')}
          />
        </div>

        {/* Plain <p> so the live-region role lands on the element itself, as in the other forms. */}
        {error ? (
          <p role="alert" className="text-sm font-semibold text-[var(--ui-accent-danger)]">{error}</p>
        ) : null}
        {result ? (
          <p role="status" className="text-sm font-semibold text-[#5ee9a4]">{result}</p>
        ) : null}

        <button
          type="submit"
          disabled={!canSubmit}
          className={clsx(
            'ui-button ui-focus-ring self-start disabled:opacity-50',
            isPartner ? 'ui-button-secondary' : 'ui-button-primary',
          )}
        >
          {pending
            ? 'Saving…'
            : isPartner
              ? 'End creator partner'
              : `Make creator partner (${creatorPartnerPercent}%)`}
        </button>
      </form>
    </Surface>
  );
}
