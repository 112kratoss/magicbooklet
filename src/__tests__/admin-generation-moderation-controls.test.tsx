import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock }),
}));

import {
  describeCreationOutcome,
  GenerationModerationControls,
} from '@/app/admin/(console)/users/[userId]/GenerationModerationControls';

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

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved={false} />);
    confirm('Remove', 'Reason for removing', 'Confirm removal');

    expect(await screen.findByRole('status')).toHaveTextContent('Creation removed. 2 posts that held it were hidden.');
    expect(screen.getByRole('link', { name: 'Hidden posts' })).toHaveAttribute('href', '/admin/content?posts=hidden');
    expect(sent(fetchMock)).toMatchObject({ generationId: GENERATION_ID, action: 'remove', idempotencyKey: FIRST_KEY });
    expect(refreshMock).toHaveBeenCalledOnce();
  });

  it('keeps the form and its key when the posts could not all be hidden, so the next press finishes that removal', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(answer(false, { error: 'The creation is removed, but 1 of the 3 posts that hold it could not be hidden. Confirm again to finish.' }))
      .mockResolvedValueOnce(answer(true, { status: 'already_applied', action: 'remove', hiddenPostIds: ['c'] }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved={false} />);
    confirm('Remove', 'Reason for removing', 'Confirm removal');
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm again to finish.');
    expect(refreshMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Confirm removal' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Creation removed. 1 post that held it was hidden.');
    expect(sent(fetchMock, 0).idempotencyKey).toBe(FIRST_KEY);
    expect(sent(fetchMock, 1).idempotencyKey).toBe(FIRST_KEY);
  });

  it('offers a removed row the hides again, sent as the removal itself', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(true, { status: 'already_applied', action: 'remove', hiddenPostIds: ['a'] }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved />);
    expect(screen.getByRole('button', { name: 'Restore' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide its posts' }));
    fireEvent.change(screen.getByLabelText('Reason for hiding its posts'), { target: { value: 'Depicts a real person.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Hide its posts' }));

    expect(await screen.findByRole('status')).toHaveTextContent('1 post that held it was hidden.');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(sent(fetchMock)).toMatchObject({ action: 'remove', reason: 'Depicts a real person.' });
  });

  it('says which posts a restore brought back and which it could not', async () => {
    const fetchMock = vi.fn().mockResolvedValue(answer(true, {
      status: 'applied', action: 'restore', restoredPostIds: ['a', 'b'], postsStillHiddenIds: ['c'],
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(<GenerationModerationControls generationId={GENERATION_ID} isRemoved />);
    confirm('Restore', 'Reason for restoring', 'Confirm restore');

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Creation restored. 2 posts hidden with it are back. 1 post could not be brought back and is still hidden: look at it.',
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
});
