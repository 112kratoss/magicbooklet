import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import { AdminNoticeHost } from '@/app/admin/AdminNotice';
import {
  describeCreationOutcome,
  GenerationModerationControls,
} from '@/app/admin/(console)/generations/GenerationModerationControls';

const GENERATION_ID = '11111111-0000-4000-8000-000000000001';
const FIRST_KEY = '22222222-0000-4000-8000-000000000002';
const NEXT_KEY = '33333333-0000-4000-8000-000000000003';

/**
 * Third review of PR 1156, findings 2 and 4. A removal hides the posts that hold the creation and
 * a restore brings them back. The form threw both answers away, and a row that already read as
 * removed had no way to send the removal again when its hides had not all landed.
 */
describe('GenerationModerationControls', () => {
  beforeEach(() => {
    refreshMock.mockReset();
    vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValueOnce(FIRST_KEY).mockReturnValue(NEXT_KEY);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const answer = (ok: boolean, body: Record<string, unknown>) => ({ ok, json: async () => body });
  const sent = (fetchMock: ReturnType<typeof vi.fn>, call = 0) => JSON.parse(String(fetchMock.mock.calls[call][1]?.body));

  function confirm(step: string, fieldLabel: string, confirmLabel: string) {
    fireEvent.click(screen.getByRole('button', { name: step }));
    fireEvent.change(screen.getByLabelText(fieldLabel), { target: { value: 'Depicts a real person.' } });
    fireEvent.click(screen.getByRole('button', { name: confirmLabel }));
  }

  it('says how many posts a removal hid, and where they are', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(true, { status: 'applied', action: 'remove', hiddenPostIds: ['a', 'b'] }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved={false} />, { wrapper: AdminNoticeHost });
    confirm('Remove', 'Reason for removing', 'Confirm removal');

    expect(await screen.findByRole('status')).toHaveTextContent('Creation removed. 2 posts that held it were hidden.');
    expect(screen.getByRole('link', { name: 'Hidden posts' })).toHaveAttribute('href', '/admin/posts?state=hidden');
    expect(sent(fetchMock)).toMatchObject({ generationId: GENERATION_ID, action: 'remove', idempotencyKey: FIRST_KEY });
    expect(refreshMock).toHaveBeenCalledOnce();
  });

  it('leads to the creation itself when it leaves no hidden post to look at', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(true, { status: 'applied', action: 'remove', hiddenPostIds: [] })));

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved={false} />, { wrapper: AdminNoticeHost });
    confirm('Remove', 'Reason for removing', 'Confirm removal');

    expect(await screen.findByRole('link', { name: 'See the generation' })).toHaveAttribute('href', `/admin/generations?q=${GENERATION_ID}`);
  });

  it('keeps the form and its key when the posts could not all be hidden, so the next press finishes that removal', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ...answer(false, { error: 'The creation is removed, but 1 post that holds it could not be hidden. Press the button again to finish.' }), status: 500 })
      .mockResolvedValueOnce(answer(true, { status: 'already_applied', action: 'remove', hiddenPostIds: ['c'] }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved={false} />, { wrapper: AdminNoticeHost });
    confirm('Remove', 'Reason for removing', 'Confirm removal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Press the button again to finish.');
    expect(refreshMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Creation removed. 1 post that held it was hidden.');
    expect(sent(fetchMock, 0).idempotencyKey).toBe(FIRST_KEY);
    expect(sent(fetchMock, 1).idempotencyKey).toBe(FIRST_KEY);
  });

  // Fourth review, finding 1: the form carried a failed removal's key over to the restore the
  // row offered next, and the database answers a key it has seen with what the key first did.
  it('never sends one step’s key with another step, and takes a new key after a refusal', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ...answer(false, { error: 'Its posts could not be gone over.' }), status: 500 })
      .mockResolvedValueOnce({ ...answer(false, { error: 'A reason of 3 to 1000 characters is required.' }), status: 400 })
      .mockResolvedValueOnce(answer(true, { status: 'applied', action: 'restore' }));
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(globalThis.crypto.randomUUID).mockReset();
    const keys = ['44444444-0000-4000-8000-000000000004', '55555555-0000-4000-8000-000000000005', '66666666-0000-4000-8000-000000000006'] as const;
    vi.mocked(globalThis.crypto.randomUUID).mockReturnValueOnce(FIRST_KEY).mockReturnValueOnce(keys[0]).mockReturnValueOnce(keys[1]).mockReturnValue(keys[2]);

    const { rerender } = render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved={false} />, { wrapper: AdminNoticeHost });
    confirm('Remove', 'Reason for removing', 'Confirm removal');
    await screen.findByRole('alert');
    // The removal stood; another row's action refreshes the page and this row now offers Restore.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    rerender(<GenerationModerationControls generationId={GENERATION_ID} isRemoved />);
    confirm('Restore', 'Reason for restoring', 'Confirm restore');
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm restore' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

    expect(sent(fetchMock, 0)).toMatchObject({ action: 'remove', idempotencyKey: FIRST_KEY });
    expect(sent(fetchMock, 1)).toMatchObject({ action: 'restore', idempotencyKey: keys[0] });
    expect(sent(fetchMock, 2)).toMatchObject({ action: 'restore', idempotencyKey: keys[1] });
  });

  it('offers a removed row the hides again, as an action of its own that removes nothing', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(true, { status: 'applied', action: null, hiddenPostIds: ['a'] }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved />, { wrapper: AdminNoticeHost });
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide its posts' }));
    fireEvent.change(screen.getByLabelText('Reason for hiding its posts'), { target: { value: 'Depicts a real person.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hide its posts' }));

    expect(await screen.findByRole('status')).toHaveTextContent('1 post that held it was hidden.');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent(fetchMock)).toMatchObject({ action: 'hide_posts', reason: 'Depicts a real person.' });
  });

  it('says which posts a restore brought back and which are still hidden', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(true, {
      status: 'applied', action: 'restore', restoredPostIds: ['a', 'b'], postsStillHiddenIds: ['c'],
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved />, { wrapper: AdminNoticeHost });
    confirm('Restore', 'Reason for restoring', 'Confirm restore');

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Creation restored. 2 posts hidden with it are back. 1 post that holds it is still hidden: look at it.',
    );
    expect(sent(fetchMock)).toMatchObject({ action: 'restore' });
  });
});

describe('describeCreationOutcome', () => {
  it('says so when a removal, or its hides sent again, found no post left on show', () => {
    expect(describeCreationOutcome('remove', {})).toEqual({ text: 'Creation removed. No post that holds it is left on show.', pointsToHiddenPosts: false });
    expect(describeCreationOutcome('hide_posts', {})).toEqual({ text: 'No post that holds it is left on show.', pointsToHiddenPosts: false });
  });

  it('says a restore plainly when no post was hidden with the creation', () => {
    expect(describeCreationOutcome('restore', {})).toEqual({ text: 'Creation restored.', pointsToHiddenPosts: false });
    expect(describeCreationOutcome('restore', { restoredPostIds: ['a'] })).toEqual({
      text: 'Creation restored. 1 post hidden with it is back.', pointsToHiddenPosts: false,
    });
  });

  it('says so when a restore stands and its posts could not be gone over', () => {
    expect(describeCreationOutcome('restore', { postsUnchecked: true })).toEqual({
      text: 'Creation restored. Its posts could not be gone over: some may still be hidden.', pointsToHiddenPosts: true,
    });
  });
});
