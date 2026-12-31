'use client';

import { ArrowUpRight, Check, Copy } from 'lucide-react';

import { Button, Text } from '@/components/DesignSystem';

import { useChosenClient } from './use-chosen-client';
import { useCopy } from './use-copy';

/**
 * A prompt card's buttons: copy the prompt, and, for an app that opens in a browser, a new chat
 * there with it typed in. `title` is the card's, so a list of buttons tells them apart.
 */
export default function PromptActions({ prompt, title }: { prompt: string; title: string }) {
  const client = useChosenClient();
  const { state, copy } = useCopy(prompt);

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {client.promptUrl ? (
          <a
            className="ui-button ui-button-secondary ui-focus-ring"
            href={client.promptUrl(prompt)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Try in {client.name}
            <span className="sr-only">: {title} (opens a new tab)</span>
            <ArrowUpRight className="h-4 w-4" aria-hidden />
          </a>
        ) : null}
        <Button
          variant={client.promptUrl ? 'ghost' : 'secondary'}
          icon={state === 'copied' ? Check : Copy}
          iconPosition="start"
          onClick={copy}
        >
          {state === 'copied' ? 'Copied' : 'Copy prompt'}
          <span className="sr-only">: {title}</span>
        </Button>
      </div>
      <p role="status" aria-live="polite" className={state === 'failed' ? 'mt-2' : 'sr-only'}>
        {state === 'failed' ? (
          <Text as="span" variant="caption">Copying is blocked here. Select the prompt and copy it yourself.</Text>
        ) : state === 'copied' ? `Copied the prompt “${title}” to your clipboard.` : ''}
      </p>
    </div>
  );
}
