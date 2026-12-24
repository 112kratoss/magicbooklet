import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { AdminNoticeHost, useAdminNotice } from '@/app/admin/AdminNotice';
import { PostReportActions } from '@/app/admin/(console)/moderation/ModerationActions';

function Say({ text, link }: { text: string; link?: { href: string; label: string } }) {
  const say = useAdminNotice();
  return <button type="button" onClick={() => say({ text, link })}>{text}</button>;
}

describe('the console’s corner notice', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  // A decided report leaves the queue at once, and its answer used to leave with it: the operator
  // was never shown that a copy at the provider still had to be revoked by hand.
  it('keeps what a decision still asks for after its report has left the queue', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => ({ status: 'taken_down', externalMediaRevocationRequired: true }),
    })));
    const { rerender } = render(<AdminNoticeHost><PostReportActions reportId="report-1" /></AdminNoticeHost>);
    fireEvent.change(screen.getByLabelText('Resolution note (required)'), { target: { value: 'Policy 3.1.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take down' }));
    await screen.findByRole('status');

    rerender(<AdminNoticeHost><p>No open post reports.</p></AdminNoticeHost>);

    expect(screen.getByRole('status')).toHaveTextContent(/Post taken down.*ACTION STILL REQUIRED/);
  });

  it('is replaced by the next action’s, and goes when it is closed', () => {
    render(
      <AdminNoticeHost>
        <Say text="First" />
        <Say text="Second" link={{ href: '/admin/posts?state=hidden', label: 'Hidden posts' }} />
      </AdminNoticeHost>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'First' }));
    fireEvent.click(screen.getByRole('button', { name: 'Second' }));

    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Second Hidden posts');
    expect(screen.getByRole('link', { name: 'Hidden posts' })).toHaveAttribute('href', '/admin/posts?state=hidden');

    fireEvent.click(screen.getByRole('button', { name: 'Close this notice' }));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
