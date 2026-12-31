import Link from 'next/link';
import type { ReactNode } from 'react';
import { KeyRound, ShieldCheck, Unplug } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';

import CopyableCode from './CopyableCode';

/**
 * What the setup page (`/mcp`) and the posting connector's page (`/developers/mcp/posting`) both
 * draw: numbered steps with something to copy, a grid of short cards, and how the account stays
 * the creator's own.
 */

export type Highlight = { icon: LucideIcon; title: string; body: ReactNode };

/** How the account stays the creator's own, the same on both pages. */
export const CONTROLS: Highlight[] = [
  {
    icon: ShieldCheck,
    title: 'You approve each app',
    body: 'An app connects only after you allow it on a Magic Booklet page that names it and lists what it may do. A guest session is asked to sign in first.',
  },
  {
    icon: Unplug,
    title: 'Disconnect any time',
    body: (
      <>
        {/* No prefetch: a public page does not fetch a signed-in route's payload on sight. */}
        <Link
          className="ui-focus-ring rounded-lg font-semibold text-[var(--ui-primary)] underline-offset-4 hover:underline"
          href="/profile/edit"
          prefetch={false}
        >
          Connected apps
        </Link>{' '}
        on your profile lists every app you allowed. Disconnect one there and its next call is refused; signing out
        everywhere ends them all.
      </>
    ),
  },
  {
    icon: KeyRound,
    title: 'A one-hour sign-in',
    body: 'An app holds a sign-in that lasts an hour and renews only while it stays connected. It never sees your password, and your account’s limits apply to it as they do to you.',
  },
];

export function Code({ children }: { children: ReactNode }) {
  // A value with no space in it (`plugin:magicbooklet:magicbooklet`) wraps inside a sentence
  // rather than widen the page: at 320px it stood 19px past the screen. Its colour sits on an
  // element of its own: on Text it loses to the variant's, whichever comes later in the sheet.
  return (
    <Text as="code" variant="code" className="[overflow-wrap:anywhere]">
      <span className="text-[var(--ui-text-primary)]">{children}</span>
    </Text>
  );
}

export type SetupStep = {
  text: ReactNode;
  /** Where the step happens, when a link can open it. */
  action?: ReactNode;
  code?: { value: string; label: string };
};

export function StepList({ steps }: { steps: SetupStep[] }) {
  // A step that stands alone is not counted: a lone "1" promises a "2".
  const numbered = steps.length > 1;

  return (
    <ol className="space-y-5">
      {steps.map((step, index) => (
        <li key={index} className="space-y-3">
          <div className="flex gap-4">
            {numbered ? (
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--ui-surface-3)]"
                aria-hidden
              >
                <Text as="span" variant="label">{index + 1}</Text>
              </span>
            ) : null}
            <div className="min-w-0 flex-1 space-y-3 pt-1">
              <Text variant="body">{step.text}</Text>
              {step.action}
            </div>
          </div>
          {step.code ? (
            // Under the text, or on a phone under the number, for a line that holds most of a command.
            <div className="flex gap-4">
              {numbered ? <span className="hidden w-8 shrink-0 sm:block" aria-hidden /> : null}
              <div className="min-w-0 flex-1">
                <CopyableCode code={step.code.value} label={step.code.label} />
              </div>
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/** Three cards sit in a row of three and four two by two, so none is left alone on a line. */
export function HighlightGrid({ items }: { items: Highlight[] }) {
  return (
    <div className={items.length === 4 ? 'grid gap-4 md:grid-cols-2' : 'grid gap-4 md:grid-cols-3'}>
      {items.map(({ icon: Icon, title, body }) => (
        <Surface as="article" key={title} variant="card" padding="lg">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]">
            <Icon className="h-5 w-5" aria-hidden />
          </span>
          <Text as="h3" variant="cardTitle" className="mt-4">{title}</Text>
          <Text variant="bodySm" className="mt-2">{body}</Text>
        </Surface>
      ))}
    </div>
  );
}
