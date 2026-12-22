import type { ReactElement, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Whether an agent is connected is read on the server as the studio's page opens, and only then.

const mocks = vi.hoisted(() => ({ auth: vi.fn(), grant: vi.fn(), serviceClient: { admin: true }, logged: vi.fn() }));
vi.mock('@/lib/supabase-server', () => ({ getServerAuthState: mocks.auth }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => mocks.serviceClient }));
vi.mock('@/lib/agent-oauth-store', () => ({ hasUsableFullAgentGrant: mocks.grant }));
vi.mock('@/lib/backend-logger', () => ({ logBackendError: mocks.logged }));
vi.mock('@/components/RouteAuthBoundary', () => ({ RequireAuth: ({ children }: { children: ReactNode }) => children }));
vi.mock('@/app/create-layout/LayoutStudioEntry', () => ({ default: () => null }));

import CreateLayoutPage from '@/app/create-layout/page';

const told = async (search: Record<string, string>) => {
  const page = (await CreateLayoutPage({ searchParams: Promise.resolve(search) })) as ReactElement<{ children: ReactElement<{ agentConnected: boolean }> }>;
  return page.props.children.props.agentConnected;
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.mockResolvedValue({ session: { user: { id: 'user-1', is_anonymous: false } } });
  mocks.grant.mockResolvedValue(true);
});

describe('the studio page and a connected agent', () => {
  it.each([{ id: 'layout-7' }, { new: 'blank' }] as Record<string, string>[])('tells the studio opened by %o', async (search) => {
    expect(await told(search)).toBe(true);
    expect(mocks.grant.mock.calls).toEqual([[mocks.serviceClient, 'user-1']]);
    mocks.grant.mockResolvedValue(false);
    expect(await told(search)).toBe(false);
  });

  it('reads nothing for the list, or for a visitor', async () => {
    expect(await told({})).toBe(false);
    mocks.auth.mockResolvedValue({ session: null });
    expect(await told({ id: 'layout-7' })).toBe(false);
    expect(mocks.grant).not.toHaveBeenCalled();
  });

  it('opens the studio all the same when the grant cannot be read', async () => {
    mocks.grant.mockRejectedValue(new Error('down'));
    expect(await told({ id: 'layout-7' })).toBe(false);
    expect(mocks.logged).toHaveBeenCalledTimes(1);
  });

  it('does not keep the creator waiting for a read that hangs', async () => {
    vi.useFakeTimers();
    try {
      mocks.grant.mockReturnValue(new Promise(() => {}));
      const opened = told({ id: 'layout-7' });
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await opened).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
