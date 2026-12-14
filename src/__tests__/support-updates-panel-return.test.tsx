import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SupportUpdatesPanel from '@/app/support/SupportUpdatesPanel';
import { keepListPages } from '@/lib/list-return';

import { SUPPORT_HUB_WORDS, type SupportUpdate } from '../../ugc-mobile/lib/support-hub-policy/support-hub-policy';

const client = vi.hoisted(() => ({ fetchSupportUpdatesPage: vi.fn() }));
vi.mock('@/app/support/support-hub-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/support/support-hub-client')>()),
  fetchSupportUpdatesPage: client.fetchSupportUpdatesPage,
}));

const update = (id: string, title: string): SupportUpdate => ({
  id,
  kind: 'announcement',
  title,
  body: `${title} body`,
  createdAt: '2026-12-01T10:00:00.000Z',
  commentCount: 0,
  commentsLocked: false,
  reactions: {},
  myReaction: null,
});

afterEach(() => {
  client.fetchSupportUpdatesPage.mockReset();
  window.history.replaceState(null, '', '/');
});

// Back or Forward to Help & Support's Updates draws every update it had loaded, and reads the first
// page again behind them (owner, 2026-12-14; `list-return.ts`).
describe("Help & Support's Updates drawn again by Back", () => {
  // Review of #1075: a first page read again that failed put the error card in place of the
  // updates Back had drawn; Unlocked recipes keep theirs.
  it('keeps the updates when the first page read behind them fails', async () => {
    window.history.replaceState(null, '', '/support?tab=updates');
    keepListPages('support:updates', null, {
      status: 'ready',
      updates: [update('update-1', 'Newest update'), update('update-2', 'Older update')],
      nextCursor: 'cursor-2',
      latestAt: '2026-12-01T10:00:00.000Z',
      readAt: Date.now(),
    });
    let fail!: (reason: unknown) => void;
    client.fetchSupportUpdatesPage.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

    render(<SupportUpdatesPanel active accessToken={null} canReact={false} />);
    expect(screen.getByText('Older update')).toBeInTheDocument();

    await act(async () => { fail(new Error('offline')); });

    expect(screen.getByText('Newest update')).toBeInTheDocument();
    expect(screen.getByText('Older update')).toBeInTheDocument();
    expect(screen.queryByText(SUPPORT_HUB_WORDS.updatesLoadFailed)).not.toBeInTheDocument();
  });

  it('still shows the error card when the first visit fails, with nothing kept', async () => {
    window.history.replaceState(null, '', '/support?tab=updates');
    client.fetchSupportUpdatesPage.mockRejectedValue(new Error('offline'));

    render(<SupportUpdatesPanel active accessToken={null} canReact={false} />);

    expect(await screen.findByText(SUPPORT_HUB_WORDS.updatesLoadFailed)).toBeInTheDocument();
  });
});
