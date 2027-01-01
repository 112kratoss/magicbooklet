import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
type ConversationList = { conversations: never[]; total: number; offset: number };

const NO_CONVERSATIONS: ConversationList = { conversations: [], total: 0, offset: 0 };

const { store } = vi.hoisted(() => ({
  store: {
    operator: async () => ({ username: 'admin' }),
    /** How many times the database was asked for. */
    clients: 0,
    /** The contact form's messages, newest first. */
    messages: [] as Row[],
    /** What a head count answers instead of counting. */
    countAnswer: null as { count: null; error: unknown } | null,
    waiting: {} as ConversationList,
    resolved: {} as ConversationList,
    openReports: async () => 0,
    chatsWaiting: async () => 0,
  },
}));

/** The table as PostgREST reads it: filtered, counted, then cut to the page, and 416 for one that starts past the end. */
function contactMessages() {
  let rows = store.messages;
  let head = false;
  let page = [0, Infinity];
  const builder = {
    select: (_columns: string, options: { head?: boolean }) => { head = Boolean(options.head); return builder; },
    order: () => builder,
    is: (column: string, value: null) => { rows = rows.filter((row) => row[column] === value); return builder; },
    not: (column: string, _operator: string, value: null) => { rows = rows.filter((row) => row[column] !== value); return builder; },
    range: (from: number, to: number) => { page = [from, to]; return builder; },
    then: (resolve: (answer: unknown) => unknown) => {
      if (head) return resolve(store.countAnswer ?? { data: null, error: null, count: rows.length, status: 200 });
      if (page[0] > rows.length) return resolve({ data: null, error: { message: '' }, count: null, status: 416 });
      return resolve({ data: rows.slice(page[0], page[1] + 1), error: null, count: rows.length, status: 200 });
    },
  };
  return builder;
}

vi.mock('@/lib/admin-auth', () => ({
  requireAdminIdentity: () => store.operator(),
  authenticateAdminPage: async () => ({ authenticated: true, identity: { username: 'admin' } }),
}));
vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => { store.clients += 1; return { from: contactMessages }; },
}));
vi.mock('@/lib/admin-support-service', () => ({
  listSupportConversationsAwaitingReply: async () => store.waiting,
  listAnsweredOpenSupportConversations: async () => NO_CONVERSATIONS,
  listResolvedSupportConversations: async () => store.resolved,
  countSupportConversationsAwaitingReply: () => store.chatsWaiting(),
}));
vi.mock('@/lib/admin-moderation-service', () => ({ countOpenModerationReports: () => store.openReports() }));
vi.mock('@/app/admin/AdminShell', () => ({
  AdminShell: ({ badges, children }: { badges: { moderation: number; support: number }; children: ReactNode }) => (
    <div>
      <p>Moderation {badges.moderation}, Support {badges.support}</p>
      {children}
    </div>
  ),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), redirect: vi.fn() }));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));

import AdminConsoleLayout from '@/app/admin/(console)/layout';
import AdminSupportPage from '@/app/admin/(console)/support/page';

function enquiry(number: number, overrides: Row = {}): Row {
  return {
    id: `c${number}`,
    name: 'Asha Rao',
    email: 'asha@example.com',
    subject: `Question ${number}`,
    message: `The words of question ${number}.`,
    created_at: '2026-12-20T10:00:00.000Z',
    handled_at: null,
    handled_by: null,
    handled_note: null,
    ...overrides,
  };
}

const handled = { handled_at: '2026-12-21T06:30:00.000Z', handled_note: 'Credits returned' };

const page = (params: Record<string, string> = {}) => AdminSupportPage({ searchParams: Promise.resolve(params) });
const queue = () => within(document.getElementById('contact')!);
const cardOf = (subject: string) => queue().getByText(subject).closest('details')!;
const hrefOf = (name: string, inside = queue()) => inside.getByRole('link', { name }).getAttribute('href');

beforeEach(() => {
  store.operator = async () => ({ username: 'admin' });
  store.clients = 0;
  store.messages = [];
  store.countAnswer = null;
  store.waiting = NO_CONVERSATIONS;
  store.resolved = NO_CONVERSATIONS;
  store.openReports = async () => 0;
  store.chatsWaiting = async () => 0;
});

describe('the contact form’s messages on the Support page', () => {
  it('keeps each enquiry behind its summary, whole, with a reply addressed to whoever wrote it', async () => {
    store.messages = [enquiry(1, {
      subject: 'Refund for a failed video',
      message: 'My generation failed twice and the credits were not returned.\nOrder #4821.',
    })];
    render(await page());

    const card = cardOf('Refund for a failed video');
    expect(card.open).toBe(false);
    expect(card.querySelector('summary')).toHaveTextContent('Asha Rao');
    expect(card.textContent).toContain('My generation failed twice and the credits were not returned.\nOrder #4821.');
    expect(within(card).getByText(/asha@example\.com · 20 Dec 2026/)).toBeInTheDocument();
    expect(hrefOf('Reply', within(card))).toBe('mailto:asha@example.com?subject=Re%3A%20Refund%20for%20a%20failed%20video');
    expect(within(card).getByRole('button', { name: 'Mark handled' })).toBeInTheDocument();
  });

  // Anyone can write to us, so the address is theirs to choose: a copy to someone else is not.
  it('addresses the reply to the sender and nobody else, whatever the address holds', async () => {
    store.messages = [enquiry(1, { email: 'asha@example.com?bcc=other@example.com&body=x' })];
    render(await page());

    expect(new URL(hrefOf('Reply')!).search).toBe('?subject=Re%3A%20Question%201');
  });

  it('opens on what nobody has handled, and leaves the rest a press away', async () => {
    store.messages = [enquiry(3), enquiry(2, handled), enquiry(1)];
    const { rerender } = render(await page());
    expect(queue().getAllByText(/^Question \d$/).map((subject) => subject.textContent)).toEqual(['Question 3', 'Question 1']);
    expect(queue().getByRole('link', { current: true })).toHaveTextContent('Open');

    rerender(await page({ queue: 'handled' }));
    expect(queue().getAllByText(/^Question \d$/).map((subject) => subject.textContent)).toEqual(['Question 2']);
    expect(cardOf('Question 2')).toHaveTextContent('Handled 21 Dec 2026, 12:00 IST — Credits returned');
    expect(within(cardOf('Question 2')).getByRole('button', { name: 'Reopen' })).toBeInTheDocument();

    rerender(await page({ queue: 'all' }));
    expect(queue().getAllByText(/^Question \d$/)).toHaveLength(3);
    expect(queue().getByText('3 messages')).toBeInTheDocument();

    // An address written by hand is no error, and no filter either.
    rerender(await page({ queue: 'nonsense' }));
    expect(queue().getAllByText(/^Question \d$/)).toHaveLength(2);
  });

  it('counts the open ones on its card whichever are listed, and the card opens those', async () => {
    store.messages = [enquiry(3), enquiry(2, handled), enquiry(1)];
    render(await page({ queue: 'handled' }));

    const card = screen.getByText('Contact form').closest('a')!;
    expect(card).toHaveTextContent('Contact form2Not handled yet');
    expect(card).toHaveAttribute('href', '/admin/support#contact');
  });

  it('says that the queue is clear, or that a filter has nothing', async () => {
    const { rerender } = render(await page());
    expect(queue().getByText('No open enquiries — the queue is clear.')).toBeInTheDocument();

    rerender(await page({ queue: 'handled' }));
    expect(queue().getByText('No contact messages match this filter.')).toBeInTheDocument();
  });

  it('keeps the conversations’ pages in its links, which land on the queue, and theirs keep its view', async () => {
    store.waiting = { ...NO_CONVERSATIONS, total: 120, offset: 50 };
    store.resolved = { ...NO_CONVERSATIONS, total: 60, offset: 25 };
    store.messages = Array.from({ length: 60 }, (_, index) => enquiry(60 - index, handled));
    render(await page({ waiting: '50', resolved: '25', queue: 'handled', contact: '25' }));

    expect(queue().getByText('Showing 26–50 of 60 messages')).toBeInTheDocument();
    expect(hrefOf('Previous')).toBe('/admin/support?waiting=50&resolved=25&queue=handled#contact');
    expect(hrefOf('Next')).toBe('/admin/support?waiting=50&resolved=25&queue=handled&contact=50#contact');
    // Another queue starts from its own first page.
    expect(hrefOf('Open')).toBe('/admin/support?waiting=50&resolved=25#contact');
    expect(hrefOf('All')).toBe('/admin/support?waiting=50&resolved=25&queue=all#contact');

    const waitingPager = within(screen.getByRole('navigation', { name: 'conversations waiting on us pagination' }));
    expect(hrefOf('Previous', waitingPager)).toBe('/admin/support?resolved=25&queue=handled&contact=25');
    const resolvedPager = within(screen.getByRole('navigation', { name: 'resolved conversations pagination' }));
    expect(hrefOf('Next', resolvedPager)).toBe('/admin/support?waiting=50&queue=handled&contact=25&resolved=50');
  });

  it('says the page it shows, not the one asked for, when the queue has shrunk since', async () => {
    store.messages = Array.from({ length: 30 }, (_, index) => enquiry(30 - index));
    render(await page({ contact: '75' }));

    expect(queue().getByText('Showing 1–25 of 30 messages')).toBeInTheDocument();
    expect(queue().queryByRole('link', { name: 'Previous' })).toBeNull();
    expect(hrefOf('Next')).toBe('/admin/support?contact=25#contact');
  });

  // AdminSupportInboxRefresh reads the page again every 15 seconds while it is open.
  it('leaves an enquiry open, with the note being typed in it, when the page is read again and another has come in', async () => {
    store.messages = [enquiry(2), enquiry(1)];
    const { rerender } = render(await page());
    const card = cardOf('Question 1');
    fireEvent.click(card.querySelector('summary')!);
    const note = within(card).getByPlaceholderText('What was done (optional)');
    fireEvent.change(note, { target: { value: 'Returned the credits for both runs' } });

    store.messages = [enquiry(3), ...store.messages];
    rerender(await page());

    expect(cardOf('Question 3').open).toBe(false);
    expect(cardOf('Question 1')).toBe(card);
    expect(card.open).toBe(true);
    expect(within(card).getByPlaceholderText('What was done (optional)')).toBe(note);
    expect(note).toHaveValue('Returned the credits for both runs');
  });

  it('reads nobody’s message for a visitor who is not the operator', async () => {
    store.operator = async () => { throw new Error('not signed in'); };
    await expect(page({ queue: 'all' })).rejects.toThrow('not signed in');
    expect(store.clients).toBe(0);
  });

  it.each([
    { what: 'an error', answer: { count: null, error: { message: 'permission denied' } } },
    { what: 'no count, as a missing table answers', answer: { count: null, error: null } },
  ])('is an error page and not a clear queue when the count comes back as $what', async ({ answer }) => {
    store.countAnswer = answer;
    await expect(page()).rejects.toBeTruthy();
  });
});

describe('the number beside Support in the menu', () => {
  const badges = async () => {
    render(await AdminConsoleLayout({ children: null }));
    return screen.getByText(/^Moderation/).textContent;
  };

  it('counts the chats waiting on us and the contact messages nobody has handled', async () => {
    store.chatsWaiting = async () => 4;
    store.messages = [enquiry(3), enquiry(2, handled), enquiry(1)];
    expect(await badges()).toBe('Moderation 0, Support 6');
  });

  it('keeps the count that came when the other one failed', async () => {
    store.chatsWaiting = async () => 4;
    store.countAnswer = { count: null, error: { message: 'permission denied' } };
    expect(await badges()).toBe('Moderation 0, Support 4');
  });

  it('keeps the contact messages when the chats could not be counted', async () => {
    store.chatsWaiting = async () => { throw new Error('unavailable'); };
    store.messages = [enquiry(1)];
    expect(await badges()).toBe('Moderation 0, Support 1');
  });
});
