import { ChevronDown, Clock, Coins } from 'lucide-react';

import { Pill, SectionHeader, Surface, Text } from '@/components/DesignSystem';
import { JsonLd } from '@/components/JsonLd';
import {
  MCP_PAGE_PATH,
  MCP_PROTECTED_RESOURCE_METADATA_URL,
  MCP_SERVER_URL,
  isPendingClientId,
  type McpClientIds,
} from '@/lib/mcp-client-directory';
import { buildBreadcrumbSchema, buildFaqSchema } from '@/lib/seo';

import { PROMPT_ENHANCEMENT_COST_CREDITS } from '../../../ugc-mobile/lib/model-catalog/protocol';
import ClientMark from './ClientMark';
import ClientTabs from './ClientTabs';
import CopyableCode from './CopyableCode';
import ExampleChat from './ExampleChat';
import PromptCards from './PromptCards';
import { clientSetup, type SetupMore } from './client-setups';
import { MCP_CLIENT_TABS, type McpClientTab } from './mcp-clients';
import { CONTROLS, Code, HighlightGrid, StepList, type Highlight } from './setup-parts';

const ENHANCEMENT_COST = `${PROMPT_ENHANCEMENT_COST_CREDITS} credit${PROMPT_ENHANCEMENT_COST_CREDITS === 1 ? '' : 's'}`;

const PRICE_FIRST: Highlight = {
  icon: Coins,
  title: 'The price comes first',
  body: 'Pricing a run is free, and your agent gets the price before it makes anything. The run is never charged more than that, and one that fails gives its credits back by itself.',
};

/** The questions, as plain strings: the same array draws them and the FAQ structured data. */
const FAQS = [
  {
    question: 'Does connecting an agent cost anything?',
    answer: `Connecting is free, and so is pricing a run. Credits are spent only when your agent starts a run, at the price it showed you, or enhances a prompt, a fixed ${ENHANCEMENT_COST} a call.`,
  },
  {
    question: 'Can an agent spend more than it quoted?',
    answer: 'No. A run is never charged above the price your agent confirmed: if the price changes before the run starts, nothing is charged and the agent has to quote again. Agents cannot buy credits.',
  },
  {
    question: 'Can it post something I made elsewhere?',
    // What every app can do comes first; a file on the computer needs an app that runs commands there.
    answer: 'Yes. Give it the link of a picture or a video from another tool, and it posts it under your name, saying what made it. Claude Code, Codex and Cursor can also send a file from your computer.',
  },
  {
    question: 'Can I sell a prompt or a skill this way?',
    answer: 'Yes. Your agent can attach a prompt, a guide or a whole skill to a post, free or at a price you approve. It never chooses a price for you.',
  },
  {
    question: 'How do I disconnect an app?',
    answer: 'Open Connected apps on your profile and disconnect it, and its next call is refused. Signing out everywhere ends every app’s access at once.',
  },
  {
    question: 'Which accounts can connect?',
    answer: 'Any Magic Booklet account. A guest session is asked to sign in or create an account first, because the agent works with that account’s credits and posts.',
  },
];

function MoreSetup({ more }: { more: SetupMore }) {
  return (
    <details className="group border-t border-[var(--ui-border-subtle)]">
      <summary className="ui-focus-ring -mx-2 flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-2 transition-colors duration-150 hover:bg-[var(--ui-surface-2)] [&::-webkit-details-marker]:hidden">
        <Text as="span" variant="label">{more.title}</Text>
        <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-150 group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-4 pb-5 pt-1">
        {more.text ? <Text variant="bodySm">{more.text}</Text> : null}
        {more.steps ? <StepList steps={more.steps} /> : null}
      </div>
    </details>
  );
}

function SetupPanel({ client, clientId, eager }: { client: McpClientTab; clientId: string; eager: boolean }) {
  if (isPendingClientId(clientId)) {
    return (
      <Surface variant="panel" padding="lg">
        {/* The test hooks sit on this wrapper: Surface passes on no data attribute. */}
        <div className="space-y-4" data-client={client.surface} data-client-state="pending">
          <Pill icon={Clock}>Coming soon</Pill>
          <Text className="max-w-2xl">
            Magic Booklet is being registered as an app with {client.name}. Its setup appears here as soon as it can sign
            in.
          </Text>
        </div>
      </Surface>
    );
  }

  const setup = clientSetup(client.surface, clientId);
  return (
    <div className="flex flex-col gap-5 xl:flex-row" data-client={client.surface} data-client-state="available">
      {/* The padding is inside the card: on the card itself it would make this half the wider one. */}
      <Surface variant="panel" padding="none" className="min-w-0 flex-1">
        <div className="space-y-6 p-5 sm:p-7">
          <Text as="h2" variant="cardTitle">Set up {client.name}</Text>
          <StepList steps={setup.steps} />
          {setup.more.length > 0 ? (
            <div className="border-b border-[var(--ui-border-subtle)]">
              {setup.more.map((more) => <MoreSetup key={more.title} more={more} />)}
            </div>
          ) : null}
          {setup.note ? <Text variant="bodySm">{setup.note}</Text> : null}
        </div>
      </Surface>
      <ExampleChat client={client} eager={eager} />
    </div>
  );
}

/**
 * The public setup page of the MCP server (`/mcp`): a tab for each app with three steps and an
 * example of asking, prompts to send, what stays in the creator's hands, and the server's facts. A
 * tab whose client id is still a placeholder says it is coming, with no command that could not
 * sign in. The client ids come in as a prop so a test can draw both states.
 */
export default function McpGuide({ clientIds }: { clientIds: McpClientIds }) {
  const tabs = Object.fromEntries(MCP_CLIENT_TABS.map((client, index) => [client.anchor, {
    mark: <ClientMark surface={client.surface} />,
    panel: <SetupPanel client={client} clientId={clientIds[client.surface]} eager={index === 0} />,
  }]));

  return (
    <div className="ui-page">
      <JsonLd
        data={[
          buildBreadcrumbSchema([
            { name: 'Home', path: '/' },
            { name: 'MCP server', path: MCP_PAGE_PATH },
          ]),
          buildFaqSchema(FAQS),
        ]}
      />

      <ClientTabs tabs={tabs}>
        <PromptCards />
      </ClientTabs>

      <div className="studio-shell pb-16 pt-12 sm:pb-24">
        <div className="mx-auto max-w-6xl space-y-12">
          <section className="space-y-6">
            <SectionHeader title="You stay in control" />
            <HighlightGrid items={[PRICE_FIRST, ...CONTROLS]} />
          </section>

          <section className="space-y-6">
            <SectionHeader title="Common questions" />
            <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
              {FAQS.map((faq) => (
                <div key={faq.question} className="border-t border-[var(--ui-border-subtle)] pt-5">
                  <Text as="h3" variant="cardTitle">{faq.question}</Text>
                  <Text variant="bodySm" className="mt-2">{faq.answer}</Text>
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-6">
            <SectionHeader
              title="For developers"
              description="The server’s address, how it signs in and how it answers."
            />
            <div className="max-w-3xl space-y-5">
              <CopyableCode code={MCP_SERVER_URL} label="the server URL" />
              <ul className="space-y-3">
                <li><Text>Streamable HTTP, stateless, answering in JSON.</Text></li>
                <li>
                  <Text>
                    OAuth 2.1 with PKCE through Magic Booklet’s sign-in, with one registered client per app and no
                    dynamic registration. The protected-resource metadata is at{' '}
                    <Code>{MCP_PROTECTED_RESOURCE_METADATA_URL}</Code>.
                  </Text>
                </li>
                <li>
                  <Text>
                    A tool answers in text and structured content; a refusal carries a code such as{' '}
                    <Code>COST_CHANGED</Code> or <Code>INSUFFICIENT_CREDITS</Code> with what to do next.
                  </Text>
                </li>
              </ul>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
