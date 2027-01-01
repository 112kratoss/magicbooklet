'use client';

import clsx from 'clsx';
import { Plug } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';

import { Kicker, Text, choiceKeyTarget } from '@/components/DesignSystem';

import { MCP_CLIENT_TABS } from './mcp-clients';
import { chooseClient, useChosenClient } from './use-chosen-client';

/**
 * The top of the setup page: a tab for each app, the headline that names the chosen one, and its
 * panel. Every panel is in the page from the start, drawn by the server, so changing tabs loads
 * nothing and only the tabs and the copy buttons are script.
 *
 * From 1024px the tabs are one line and stay under the top bar while the setup and the prompts
 * scroll by, since the prompt cards follow the chosen app too. Narrower than that the five share
 * the width with the icon over the name, so none is off the screen, and scroll away with the page.
 * A tab's focus ring is drawn inside it: the row touches the top bar, which would cover the top of
 * the usual ring.
 */
export default function ClientTabs({ tabs, children }: {
  /** Each app's tile and setup, by its anchor. */
  tabs: Readonly<Record<string, { mark: ReactNode; panel: ReactNode }>>;
  /** What follows the setup and changes with the app: the prompt cards. */
  children: ReactNode;
}) {
  const chosen = useChosenClient();

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = choiceKeyTarget(event, index, MCP_CLIENT_TABS.length, { vertical: false });
    if (next === null) return;
    event.preventDefault();
    chooseClient(MCP_CLIENT_TABS[next]);
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div>
      <div className="z-20 border-b border-[var(--ui-border-subtle)] bg-[var(--ui-bg-page)] top-[var(--app-shell-topbar-height)] lg:sticky">
        <div className="studio-shell">
          <div role="tablist" aria-label="Your app" className="mx-auto grid max-w-6xl grid-cols-5 lg:flex">
            {MCP_CLIENT_TABS.map((client, index) => {
              const selected = client === chosen;
              return (
                <button
                  key={client.anchor}
                  type="button"
                  role="tab"
                  id={`tab-${client.anchor}`}
                  aria-selected={selected}
                  aria-controls={`setup-${client.anchor}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => chooseClient(client)}
                  onKeyDown={(event) => onKeyDown(event, index)}
                  className={clsx(
                    'group relative flex min-w-0 flex-col items-center gap-2 rounded-lg px-1 py-3 text-center text-xs font-bold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ui-focus)] sm:text-sm lg:flex-row lg:px-5',
                    selected
                      ? 'text-[var(--ui-text-primary)]'
                      : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]',
                  )}
                >
                  <span className={clsx('transition-opacity duration-150', !selected && 'opacity-60 group-hover:opacity-100')}>
                    {tabs[client.anchor].mark}
                  </span>
                  {client.name}
                  <span
                    aria-hidden
                    className={clsx(
                      'absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-[var(--ui-primary)] transition-opacity duration-150',
                      !selected && 'opacity-0',
                    )}
                  />
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="studio-shell pt-10 sm:pt-14">
        <div className="mx-auto max-w-6xl space-y-12">
          <div className="space-y-8">
            <header className="max-w-4xl space-y-4">
              <Kicker icon={Plug}>MCP server</Kicker>
              <Text as="h1" variant="display">
                Create images and videos inside{' '}
                <span className="whitespace-nowrap text-[var(--ui-primary)]">{chosen.name}</span>
              </Text>
              <Text className="max-w-2xl text-lg leading-8">
                Connect Magic Booklet once, then ask in your own words. {chosen.name} tells you the price, makes it with
                your credits, and posts it when you say so.
              </Text>
            </header>
            {MCP_CLIENT_TABS.map((client) => (
              <div
                key={client.anchor}
                role="tabpanel"
                id={`setup-${client.anchor}`}
                aria-labelledby={`tab-${client.anchor}`}
                hidden={client !== chosen}
              >
                {tabs[client.anchor].panel}
              </div>
            ))}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
