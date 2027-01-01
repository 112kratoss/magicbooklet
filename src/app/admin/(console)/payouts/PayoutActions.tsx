'use client';

import { readJsonResponse } from '@/lib/read-json-response';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { BadgeCheck, Ban } from 'lucide-react';

import { Text } from '@/components/DesignSystem';
import { useFieldValueBeforeHydration } from '@/lib/use-field-value-before-hydration';

import { useAdminNotice } from '../../AdminNotice';

type PayoutAction = 'mark_paid' | 'reject';

const INPUT_CLASSES = 'ui-focus-ring w-full rounded-xl border border-[var(--ui-border-default)] '
  + 'bg-[var(--ui-surface-inset)] px-3 py-2 text-sm text-[var(--ui-text-primary)] '
  + 'placeholder:text-[var(--ui-text-faint)]';

export function PayoutActions({ requestId, amountUsd }: { requestId: string; amountUsd: string }) {
  const router = useRouter();
  const say = useAdminNotice();
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  // The queue is drawn on the server, and what was typed before the page's script ran never
  // reached this state: "Mark paid" sent no reference while the box showed the UTR (2026-11-06).
  const referenceRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  useFieldValueBeforeHydration(referenceRef, { drawn: '', onValue: setReference });
  useFieldValueBeforeHydration(noteRef, { drawn: '', onValue: setNote });
  const [pending, setPending] = useState<PayoutAction | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = async (action: PayoutAction) => {
    setPending(action);
    setError(null);
    say(null);

    try {
      const response = await fetch('/api/admin/payouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId,
          action,
          note: note.trim() || null,
          externalReference: reference.trim() || null,
        }),
      });
      const data = await readJsonResponse(response);

      if (!response.ok) {
        setError(typeof data?.error === 'string' ? data.error : 'Failed to settle the payout.');
        return;
      }

      router.refresh();
    } catch {
      setError('Failed to settle the payout.');
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="mt-3 space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          ref={referenceRef}
          type="text"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
          placeholder="Bank reference / UTR"
          className={INPUT_CLASSES}
          aria-label="Payout reference"
        />
        <input
          ref={noteRef}
          type="text"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder="Note (required to reject)"
          className={INPUT_CLASSES}
          aria-label="Payout note"
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending !== null}
          onClick={() => submit('mark_paid')}
          className="ui-button ui-button-primary ui-focus-ring"
        >
          <BadgeCheck className="h-3.5 w-3.5" />
          {pending === 'mark_paid' ? 'Marking...' : `Mark ${amountUsd} paid`}
        </button>
        <button
          type="button"
          disabled={pending !== null || !note.trim()}
          onClick={() => submit('reject')}
          className="ui-button ui-button-secondary ui-focus-ring"
        >
          <Ban className="h-3.5 w-3.5" />
          {pending === 'reject' ? 'Rejecting...' : 'Reject'}
        </button>
      </div>

      {error ? <Text as="p" variant="caption" className="text-[var(--ui-danger)]">{error}</Text> : null}
    </div>
  );
}
