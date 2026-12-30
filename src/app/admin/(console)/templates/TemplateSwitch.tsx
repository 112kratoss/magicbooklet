'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import clsx from 'clsx';

import { readJsonResponse } from '@/lib/read-json-response';

import { useAdminNotice } from '../../AdminNotice';

/** One template's switch. It is undone by the same press, so it asks for no reason and no confirmation. */
export function TemplateSwitch({ template, name, isOn }: { template: string; name: string; isOn: boolean }) {
  const router = useRouter();
  const say = useAdminNotice();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // It waits for the page to say the new state: a second press before that would send the first again.
  const pending = saving || refreshing;
  const next = !isOn;

  async function change() {
    setSaving(true);
    setError(null);
    say(null);
    try {
      const response = await fetch('/api/admin/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ template, isOn: next }),
      });
      const payload = await readJsonResponse<{ error?: string }>(response);
      if (!response.ok) {
        setError(payload.error || 'That could not be saved. Try again.');
        return;
      }
      say({ text: next ? `${name} is on again.` : `${name} is off.` });
      startRefresh(() => router.refresh());
    } catch {
      setError('That could not be saved. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex shrink-0 flex-col items-end">
      <button
        type="button"
        role="switch"
        aria-checked={isOn}
        aria-label={name}
        aria-busy={pending}
        disabled={pending}
        onClick={() => void change()}
        className="ui-focus-ring flex min-h-11 shrink-0 items-center rounded-full disabled:opacity-50"
      >
        <span
          aria-hidden
          className={clsx(
            'flex h-6 w-11 shrink-0 items-center rounded-full p-1 transition-colors',
            isOn ? 'bg-[var(--ui-primary)]' : 'bg-[var(--ui-border-strong)]',
          )}
        >
          <span className={clsx('h-4 w-4 rounded-full bg-white shadow-md transition-transform', isOn ? 'translate-x-5' : 'translate-x-0')} />
        </span>
      </button>
      {error ? <p role="alert" className="text-sm font-semibold text-[var(--ui-accent-danger)]">{error}</p> : null}
    </div>
  );
}
