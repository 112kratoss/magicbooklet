import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), say: vi.fn(), fetch: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/admin/AdminNotice', () => ({ useAdminNotice: () => mocks.say }));

import { ReferralReviewActions } from '@/app/admin/(console)/referrals/ReferralReviewActions';

const REASON = 'Same person, two accounts.';
const offered = () => screen.getAllByRole('button').map((button) => button.textContent);

function open(rewardState: 'eligible' | 'blocked', blockedByGuard: boolean) {
  render(
    <ReferralReviewActions attributionId="a1" rewardState={rewardState} blockedByGuard={blockedByGuard} inviterCode={null} />,
  );
  fireEvent.change(screen.getByLabelText('Decision reason'), { target: { value: REASON } });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fetch.mockResolvedValue(Response.json({ success: true, status: 'updated' }));
  vi.stubGlobal('fetch', mocks.fetch);
});

afterEach(() => vi.unstubAllGlobals());

describe('deciding a referral', () => {
  // With only Unblock to press, a block the operator agrees with waited on the Overview for good.
  it('offers to keep the guard’s block as well as to lift it', async () => {
    open('blocked', true);
    expect(offered()).toEqual(['Keep blocked', 'Unblock rewards']);

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep blocked' })); });

    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({ action: 'block', attributionId: 'a1', reason: REASON });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('offers one way out of a block an operator made, and one into it', () => {
    open('blocked', false);
    expect(offered()).toEqual(['Unblock rewards']);
  });

  it('blocks a referral that pays', () => {
    open('eligible', false);
    expect(offered()).toEqual(['Block rewards']);
  });
});
