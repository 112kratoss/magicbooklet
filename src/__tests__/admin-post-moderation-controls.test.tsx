import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { AdminNoticeHost } from '@/app/admin/AdminNotice';
import { PostModerationControls } from '@/app/admin/(console)/posts/PostModerationControls';

const POST_ID = '11111111-0000-4000-8000-000000000001';
const SUBMISSION_ID = '22222222-0000-4000-8000-000000000002';
const NEXT_SUBMISSION_ID = '33333333-0000-4000-8000-000000000003';

describe('PostModerationControls', () => {
  beforeEach(() => {
    refreshMock.mockReset();
    vi.spyOn(globalThis.crypto, 'randomUUID')
      .mockReturnValueOnce(SUBMISSION_ID)
      .mockReturnValue(NEXT_SUBMISSION_ID);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reuses the submission key after an HTTP error so partial take-downs can resume safely', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Storage revocation failed.' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          status: 'already_applied',
          action: 'take_down',
          mediaRevocationVerified: true,
        }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<PostModerationControls postId={POST_ID} reviewStatus="visible" />, { wrapper: AdminNoticeHost });
    fireEvent.click(screen.getByRole('button', { name: 'Take down' }));
    fireEvent.change(screen.getByLabelText('Reason (required)'), {
      target: { value: 'Confirmed policy violation.' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Permanently take down' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Storage revocation failed.');

    fireEvent.click(screen.getByRole('button', { name: 'Permanently take down' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    const firstBody = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    const retryBody = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(firstBody.idempotencyKey).toBe(SUBMISSION_ID);
    expect(retryBody.idempotencyKey).toBe(SUBMISSION_ID);
    expect(refreshMock).toHaveBeenCalledOnce();
  });

  // Third review of PR 1156, finding 4: the answer named the other posts that show the same
  // creation and the form never read it.
  it('says how many other posts still show the same creation after a hide', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'applied', action: 'hide', postsShowingSameCreations: ['a', 'b'] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PostModerationControls postId={POST_ID} reviewStatus="visible" />, { wrapper: AdminNoticeHost });
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    fireEvent.change(screen.getByLabelText('Reason (required)'), { target: { value: 'Looks wrong.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm hide' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/STILL ON SHOW: 2 other posts of this creator show the same creation/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the post' })).toHaveAttribute('href', `/admin/posts?q=${POST_ID}`);
  });

  // A creation's own post hidden by hand has to be able to come back before its removed creation
  // can; the operator is told what that leaves on show.
  it('says so when a restored post’s creation is still removed', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ status: 'applied', action: 'restore', postReviewStatus: 'visible', ownCreationRemoved: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PostModerationControls postId={POST_ID} reviewStatus="hidden" />, { wrapper: AdminNoticeHost });
    fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
    fireEvent.change(screen.getByLabelText('Reason (required)'), { target: { value: 'Hidden by mistake.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }));

    expect(await screen.findByText(/ACTION STILL REQUIRED: this post's creation is still removed by moderation/)).toBeInTheDocument();
  });
});
