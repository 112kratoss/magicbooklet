import { useEffect, useRef } from 'react';

import type { LayoutStudioAssistant } from './layout-studio-assistant';

/**
 * Starts the studio's assistant for as long as the studio is mounted, and tells the app's own
 * count of the balance what a message left of it.
 *
 * The assistant is started once for a studio, whatever is rendered meanwhile. The balance callback
 * is the app's, and its provider makes a new one on every render of its own (a return to the tab,
 * a token refresh, the balance itself changing), so it is kept in a ref and is no reason to start
 * again: stopping the assistant lets go of its hold on the layout and of a change still waiting to
 * be shown, in the middle of a message that goes on running and is charged.
 */
export function useLayoutAssistantStart(assistant: Pick<LayoutStudioAssistant, 'start'>, tellBalance: (remainingCredits: number) => void): void {
  const tell = useRef(tellBalance);
  useEffect(() => {
    tell.current = tellBalance;
  });
  useEffect(() => assistant.start({ balance: (remainingCredits) => tell.current(remainingCredits) }), [assistant]);
}
