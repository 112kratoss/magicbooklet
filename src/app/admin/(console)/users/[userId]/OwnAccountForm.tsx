'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { UserRoundCheck } from 'lucide-react';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';
import { readJsonResponse } from '@/lib/read-json-response';

import { useAdminNotice } from '../../../AdminNotice';

const WORDS = {
  official: 'This is the official account. Insights always leaves it out.',
  marked: 'Marked as ours: Insights leaves it out, with everything made on it.',
  unmarked: 'Is this one of our own accounts? Insights leaves it out, with everything made on it, '
    + 'so test runs do not count as people’s.',
} as const;

/**
 * Marks an account as one of our own, or takes the mark off. It changes only
 * what the console counts, so it asks for no reason.
 */
export function OwnAccountForm({
  userId,
  standing,
}: {
  userId: string;
  /** `official` is ours without a mark, so it has none to take off. */
  standing: keyof typeof WORDS;
}) {
  const router = useRouter();
  const say = useAdminNotice();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const pending = saving || refreshing;

  async function save() {
    setSaving(true);
    setError(null);
    say(null);

    try {
      const response = await fetch('/api/admin/users/own', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, own: standing === 'unmarked' }),
      });
      const payload = await readJsonResponse<{ error?: string }>(response);

      if (!response.ok) {
        setError(typeof payload.error === 'string' ? payload.error : 'That could not be saved. Try again.');
        return;
      }
      // The button waits for the page to say the new state: it then does the
      // opposite, and a second press would undo the first.
      startRefresh(() => router.refresh());
    } catch {
      setError('That could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Surface variant="card" padding="md">
      <div className="flex items-center gap-2">
        <UserRoundCheck
          className={clsx('h-5 w-5', standing === 'unmarked' ? 'text-[var(--ui-text-faint)]' : 'text-[#5ee9a4]')}
          aria-hidden
        />
        <Text as="h2" variant="label">Our own account</Text>
      </div>

      <Text variant="bodySm" className="mt-2">{WORDS[standing]}</Text>

      {/* Plain <p> so the live-region role lands on the element itself, as in the other forms. */}
      {error ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-[var(--ui-accent-danger)]">{error}</p>
      ) : null}

      {standing === 'official' ? null : (
        <button
          type="button"
          onClick={() => void save()}
          disabled={pending}
          className="ui-button ui-button-secondary ui-focus-ring mt-4 disabled:opacity-50"
        >
          {pending ? 'Saving…' : standing === 'marked' ? 'Take the mark off' : 'Mark as ours'}
        </button>
      )}
    </Surface>
  );
}
