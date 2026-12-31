'use client';

import { Check, Copy } from 'lucide-react';
import type { FocusEvent } from 'react';

import { IconButton, Text } from '@/components/DesignSystem';

import { useCopy } from './use-copy';

/**
 * A command, URL or config file the setup page asks a creator to paste somewhere, with a copy
 * button. The text stays selectable, so a browser without the async clipboard (an insecure
 * origin, a denied permission) still lets the person copy it by hand, and the failure says so.
 *
 * `label` names what is copied and whose it is ("the Claude Code command"): the button, its
 * confirmation and the scroller all say it, so no two of them read the same.
 */
export default function CopyableCode({ code, label }: { code: string; label: string }) {
  const { state, copy, clear } = useCopy(code);

  // Selecting the text by hand moves the focus to the scroller, inside the block, which keeps the
  // message; moving on to anything else clears it.
  function clearFailureOnLeave(event: FocusEvent<HTMLDivElement>) {
    if (state === 'failed' && !event.currentTarget.contains(event.relatedTarget as Node | null)) clear();
  }

  return (
    <div onBlur={clearFailureOnLeave}>
      <div className="flex items-start gap-2 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-inset)] py-1 pl-4 pr-1">
        {/* A value wraps at the box's edge, at a space where it has one and anywhere in a URL or an
            ID, so it reads whole at every width: a phone cut nearly every value mid-character
            ("https://magicbooklet.c") and left the rest to a sideways scroll, and a laptop cut the two
            long commands (2026-11-17). The breaks are the box's, not the value's, so Copy and a
            selection by hand take it as it is. A browser without `overflow-wrap: anywhere` scrolls a
            long value instead, which the keyboard can reach and scroll too. */}
        <pre
          tabIndex={0}
          role="region"
          aria-label={label}
          className="ui-focus-ring min-w-0 flex-1 overflow-x-auto whitespace-pre-wrap rounded-lg py-3 [overflow-wrap:anywhere]"
        >
          <Text as="code" variant="code">{code}</Text>
        </pre>
        <IconButton
          label={state === 'copied' ? `Copied ${label}` : `Copy ${label}`}
          icon={state === 'copied' ? Check : Copy}
          onClick={copy}
          className="shrink-0"
        />
      </div>
      <p role="status" aria-live="polite" className={state === 'failed' ? 'mt-2' : 'sr-only'}>
        {state === 'failed' ? (
          <Text as="span" variant="caption">Copying is blocked here. Select the text and copy it yourself.</Text>
        ) : state === 'copied' ? `Copied ${label} to your clipboard.` : ''}
      </p>
    </div>
  );
}
