import fs from 'node:fs';
import path from 'node:path';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { AdminNoticeHost, useAdminNotice } from '@/app/admin/AdminNotice';
import { PostReportActions } from '@/app/admin/(console)/moderation/ModerationActions';

function Say({ text, ...rest }: { text: string; link?: { href: string; label: string }; about?: string }) {
  const say = useAdminNotice();
  return <button type="button" onClick={() => say({ text, ...rest })}>{text}</button>;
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

  it('lets another action on the same post take an unfinished one’s place', () => {
    render(
      <AdminNoticeHost>
        <Say text="STILL ON SHOW: 1 other post." about="post-1" />
        <Say text="STILL ON SHOW: 2 other posts." about="post-2" />
        <Say text="Post taken down." about="post-1" />
      </AdminNoticeHost>,
    );
    press('STILL ON SHOW: 1 other post.');
    press('STILL ON SHOW: 2 other posts.');
    press('Post taken down.');

    expect(shown()).toEqual(['STILL ON SHOW: 2 other posts.', 'Post taken down.']);
  });

  // Dismissing the report about a post hidden a moment ago leaves the posts that show the same creation up.
  it.each([
    ['is not settled by dismissing a report about the same post', 'Dismiss', { status: 'dismissed' }, 2],
    ['is not settled by dismissing one whose post was taken down already', 'Dismiss', {
      status: 'already_resolved', resolutionAction: 'take_down',
    }, 2],
    ['is settled by taking the same post down again, which looks again', 'Take down', {
      status: 'already_resolved', resolutionAction: 'take_down', mediaRevocationVerified: true,
    }, 1],
  ])('%s', async (_name, button, answer, left) => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => answer })));
    render(
      <AdminNoticeHost>
        <Say text="STILL ON SHOW: 2 other posts." link={{ href: '/admin/posts?q=post-1', label: 'See the post' }} about="post-1" />
        <PostReportActions reportId="report-1" postId="post-1" />
      </AdminNoticeHost>,
    );
    press('STILL ON SHOW: 2 other posts.');
    fireEvent.change(screen.getByLabelText('Resolution note (required)'), { target: { value: 'Checked.' } });
    press(button);

    await screen.findByText(/Report dismissed|already been resolved/);
    expect(shown()).toHaveLength(left);
    if (left === 2) expect(shown()[0]).toBe('STILL ON SHOW: 2 other posts. See the post');
  });

  // Kept, the last answer read as this one's while this one was still on its way.
  it('takes a finished one away as the next action begins', () => {
    render(<AdminNoticeHost><Say text="Report dismissed." /><Begin /></AdminNoticeHost>);
    press('Report dismissed.');
    expect(shown()).toHaveLength(1);
    press('Begin another');
    expect(shown()).toEqual([]);
  });

  // "Report dismissed." stood in the corner while someone was being suspended, as if it answered that.
  it('is taken away by every form of the console that sends an action', () => {
    const root = path.resolve(process.cwd(), 'src/app/admin/(console)');
    const senders = (fs.readdirSync(root, { recursive: true }) as string[])
      .filter((file) => file.endsWith('.tsx'))
      .filter((file) => /method: 'POST'/.test(fs.readFileSync(path.join(root, file), 'utf8')))
      // Opening a picture decides nothing, and a chat sends "read" and "typing" by itself.
      .filter((file) => !['MediaThumb.tsx', 'support/AdminSupportThread.tsx'].includes(file.split(path.sep).join('/')));

    expect(senders.length).toBeGreaterThanOrEqual(10);
    for (const file of senders) expect(fs.readFileSync(path.join(root, file), 'utf8'), file).toContain('say(null)');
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
