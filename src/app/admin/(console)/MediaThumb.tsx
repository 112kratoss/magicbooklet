'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { AudioLines, EyeOff, FileText, Image as ImageIcon, Loader2, Play, X } from 'lucide-react';
import clsx from 'clsx';

import { Text } from '@/components/DesignSystem';
import type { AdminMediaSubject, AdminOpenedMedia, AdminThumb } from '@/lib/admin-media-service';
import type { AdminPerson } from '@/lib/admin-people';
import { readJsonResponse } from '@/lib/read-json-response';

type Opened = AdminOpenedMedia & { owner: AdminPerson | null };

const KIND_ICONS = { image: ImageIcon, video: Play, audio: AudioLines } as const;

function OpenedMedia({ opened, label }: { opened: Opened; label: string }) {
  return (
    <>
      {opened.media.length === 0 ? (
        <Text variant="bodySm" className="rounded-xl border border-dashed border-[var(--ui-border-subtle)] px-4 py-8 text-center">
          There is no file to show. It failed, was deleted, or was taken down.
        </Text>
      ) : (
        <div className="flex flex-col gap-3">
          {opened.media.map((item, index) => (
            <div key={item.url} className="flex justify-center rounded-xl bg-black/40">
              {item.kind === 'image' ? (
                // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed address
                <img src={item.url} alt={`${label}, item ${index + 1}`} className="max-h-[62vh] max-w-full rounded-xl object-contain" />
              ) : item.kind === 'video' ? (
                <video src={item.url} poster={item.poster ?? undefined} controls playsInline preload="metadata" className="max-h-[62vh] max-w-full rounded-xl" />
              ) : (
                <audio src={item.url} controls className="m-4 w-full" />
              )}
            </div>
          ))}
        </div>
      )}

      {opened.title ? <Text as="p" variant="label" className="mt-4">{opened.title}</Text> : null}
      {opened.text ? (
        <div className="mt-3">
          <Text as="span" variant="caption">{opened.subject === 'generation' ? 'Prompt' : 'Text'}</Text>
          <p className="mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--ui-surface-inset)] px-3 py-2 text-sm text-[var(--ui-text-secondary)]">
            {opened.text}
          </p>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--ui-text-muted)]">
        {opened.ownerUserId ? (
          <span>
            By{' '}
            <Link href={`/admin/users/${opened.ownerUserId}`} className="text-[var(--ui-text-primary)] underline">
              {opened.owner?.displayName || (opened.owner?.username ? `@${opened.owner.username}` : 'No name set')}
            </Link>
          </span>
        ) : null}
        {opened.model ? <span>{opened.model}</span> : null}
        <span className="break-all font-mono text-xs">{opened.id}</span>
      </div>
      {opened.recorded ? (
        <Text variant="caption" className="mt-3 block">
          This is private. Opening it was recorded in Operator activity.
        </Text>
      ) : null}
    </>
  );
}

/**
 * A creation's or post's picture in a console list, and the way to open it.
 *
 * A private one is drawn as its stored blur under a closed eye: the page holds
 * neither its address nor its prompt. Pressing it asks the server, which records
 * the look first. Closing drops what was opened from the page again.
 */
export function MediaThumb({
  subject,
  id,
  thumb,
  label,
  size = 'sm',
}: {
  subject: AdminMediaSubject;
  id: string;
  thumb: AdminThumb;
  /** Names it for a screen reader: "Generation by Mira". */
  label: string;
  size?: 'sm' | 'lg';
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isOpen) return undefined;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open && typeof dialog.showModal === 'function') dialog.showModal();
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch('/api/admin/media/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subject, id }),
          signal: controller.signal,
        });
        const body = await readJsonResponse<Opened & { error?: string }>(response);
        if (controller.signal.aborted) return;
        if (response.ok && Array.isArray(body.media)) setOpened(body);
        else setError(body.error ?? 'Could not open it. Try again.');
      } catch {
        if (!controller.signal.aborted) setError('Could not open it. Check your connection and try again.');
      }
    })();
    return () => controller.abort();
  }, [isOpen, attempt, subject, id]);

  function close() {
    setIsOpen(false);
    setOpened(null);
    setError(null);
  }

  const box = size === 'lg' ? 'h-40 w-40 rounded-2xl' : 'h-14 w-14 rounded-xl';
  const Icon = thumb.kind ? KIND_ICONS[thumb.kind] : FileText;

  if (thumb.state === 'none') {
    return (
      <span className={clsx('flex shrink-0 items-center justify-center border border-dashed border-[var(--ui-border-subtle)] text-[var(--ui-text-faint)]', box)}>
        <Icon className="h-4 w-4" aria-hidden />
        <span className="sr-only">No picture</span>
      </span>
    );
  }

  const covered = thumb.state === 'covered';
  const picture = thumb.url ?? thumb.blur;

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={covered ? `Open ${label}. It is private, and opening it is recorded` : `Open ${label}`}
        title={covered ? 'Private. Opening it is recorded.' : 'Open'}
        className={clsx('ui-focus-ring relative block shrink-0 overflow-hidden border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)]', box)}
      >
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element -- a short-lived signed address, or a data URL
          <img src={picture} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : null}
        {covered ? (
          <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white">
            <EyeOff className={size === 'lg' ? 'h-6 w-6' : 'h-4 w-4'} aria-hidden />
          </span>
        ) : thumb.kind !== 'image' || !picture ? (
          <span className="absolute inset-0 flex items-center justify-center text-white drop-shadow">
            <Icon className={size === 'lg' ? 'h-6 w-6' : 'h-4 w-4'} aria-hidden />
          </span>
        ) : null}
      </button>

      {isOpen ? (
        <dialog
          ref={dialogRef}
          aria-label={label}
          onClose={close}
          onClick={(event) => { if (event.target === event.currentTarget) close(); }}
          className="m-auto w-[min(760px,calc(100vw-32px))] rounded-2xl border border-[var(--ui-border-default)] bg-[var(--ui-bg-app)] p-0 text-left text-[var(--ui-text-primary)] backdrop:bg-black/70"
        >
          <div className="p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <Text as="h2" variant="cardTitle">{label}</Text>
              <button type="button" onClick={close} className="ui-button ui-button-ghost ui-focus-ring">
                <X className="h-4 w-4" aria-hidden />
                Close
              </button>
            </div>
            {error ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 py-6">
                <Text variant="bodySm">{error}</Text>
                <button
                  type="button"
                  className="ui-button ui-button-secondary ui-focus-ring"
                  onClick={() => { setError(null); setAttempt((current) => current + 1); }}
                >
                  Try again
                </button>
              </div>
            ) : opened ? (
              <OpenedMedia opened={opened} label={label} />
            ) : (
              <div role="status" className="flex items-center justify-center gap-2 py-16 text-sm text-[var(--ui-text-muted)]">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                Opening…
              </div>
            )}
          </div>
        </dialog>
      ) : null}
    </>
  );
}
