import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { AdminNoticeHost, useAdminNotice } from '@/app/admin/AdminNotice';
import { PostReportActions } from '@/app/admin/(console)/moderation/ModerationActions';

function Say({ text, link }: { text: string; link?: { href: string; label: string } }) {
  const say = useAdminNotice();
  return <button type="button" onClick={() => say({ text, link })}>{text}</button>;
}

/** Another action, still waiting for its answer. */
function Begin() {
  const say = useAdminNotice();
  return <button type="button" onClick={() => say(null)}>Begin another</button>;
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const shown = () => screen.queryAllByRole('status').map((notice) => notice.textContent);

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
    const { rerender } = render(<AdminNoticeHost><PostReportActions reportId="report-1" postId="post-1" /></AdminNoticeHost>);
    fireEvent.change(screen.getByLabelText('Resolution note (required)'), { target: { value: 'Policy 3.1.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Take down' }));
    await screen.findByRole('status');

    rerender(<AdminNoticeHost><p>No open post reports.</p></AdminNoticeHost>);

    expect(screen.getByRole('status')).toHaveTextContent(/Post taken down.*ACTION STILL REQUIRED/);
    expect(screen.getByRole('link', { name: 'See the post' })).toHaveAttribute('href', '/admin/posts?q=post-1');
  });

  // The next decision's "Report dismissed" used to write over it: the one line that says the case is open.
  it('keeps an unfinished one while other actions come and go, until it is closed', () => {
    render(
      <AdminNoticeHost>
        <Say text="ACTION STILL REQUIRED: revoke it." link={{ href: '/admin/posts?q=a', label: 'See the post' }} />
        <Say text="STILL ON SHOW: 2 other posts." link={{ href: '/admin/posts?q=b', label: 'See the post' }} />
        <Say text="Dismissed." link={{ href: '/admin/posts?q=c', label: 'See the post' }} />
        <Begin />
      </AdminNoticeHost>,
    );
    press('ACTION STILL REQUIRED: revoke it.');
    press('STILL ON SHOW: 2 other posts.');
    press('Dismissed.');
    expect(shown()).toEqual([
      'ACTION STILL REQUIRED: revoke it. See the post', 'STILL ON SHOW: 2 other posts. See the post', 'Dismissed. See the post',
    ]);

    press('Begin another');
    expect(shown()).toHaveLength(2);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close this notice' })[0]);
    expect(shown()).toEqual(['STILL ON SHOW: 2 other posts. See the post']);
  });

  it('lets a later answer about the same thing take an unfinished one’s place', () => {
    const link = { href: '/admin/posts?q=a', label: 'See the post' };
    render(
      <AdminNoticeHost>
        <Say text="STILL ON SHOW: 1 other post." link={link} />
        <Say text="Post taken down." link={link} />
      </AdminNoticeHost>,
    );
    press('STILL ON SHOW: 1 other post.');
    press('Post taken down.');

    expect(shown()).toEqual(['Post taken down. See the post']);
  });

  // Kept, the last answer read as this one's while this one was still on its way.
  it('takes a finished one away as the next action begins', () => {
    render(<AdminNoticeHost><Say text="Report dismissed." /><Begin /></AdminNoticeHost>);
    press('Report dismissed.');
    expect(shown()).toHaveLength(1);
    press('Begin another');
    expect(shown()).toEqual([]);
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
