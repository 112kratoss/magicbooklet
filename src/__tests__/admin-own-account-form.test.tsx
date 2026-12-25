import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Suspense, use, useEffect, useState, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), fetch: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { OwnAccountForm } from '@/app/admin/(console)/users/[userId]/OwnAccountForm';

const USER_ID = '20000000-0000-4000-8000-000000000001';
type Standing = ComponentProps<typeof OwnAccountForm>['standing'];

const answer = (body: unknown, status = 200) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
const sent = () => mocks.fetch.mock.calls.map(([url, init]) => [url, init.method, JSON.parse(init.body)]);

describe('marking an account as one of ours', () => {
  beforeEach(() => {
    mocks.refresh.mockReset();
    mocks.fetch.mockReset();
    mocks.fetch.mockImplementation(async () => answer({}));
    vi.stubGlobal('fetch', mocks.fetch);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each([
    ['unmarked', 'Mark as ours', true, /^Is this one of our own accounts\?/],
    ['marked', 'Take the mark off', false, /^Marked as ours: Insights leaves it out/],
  ] as const)('%s: says what that means, and "%s" sends it', async (standing, button, own, words) => {
    render(<OwnAccountForm userId={USER_ID} standing={standing} />);
    expect(screen.getByText(words)).toBeInTheDocument();

    await press(button);

    expect(sent()).toEqual([['/api/admin/users/own', 'POST', { userId: USER_ID, own }]]);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  it('offers nothing on the official account, which is always ours', () => {
    render(<OwnAccountForm userId={USER_ID} standing="official" />);

    expect(screen.getByText('This is the official account. Insights always leaves it out.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['the server’s own reason', async () => answer({ error: 'User not found.' }, 404), 'User not found.'],
    ['its own words for a page the platform answered with', async () => answer('<html>502</html>', 502), 'That could not be saved. Try again.'],
    ['that the connection failed', async () => { throw new TypeError('Failed to fetch'); }, 'That could not be saved. Check your connection and try again.'],
  ])('says %s when it was not saved, and can be pressed again', async (_name, fails, words) => {
    mocks.fetch.mockImplementationOnce(fails);
    render(<OwnAccountForm userId={USER_ID} standing="unmarked" />);

    await press('Mark as ours');
    expect(screen.getByRole('alert')).toHaveTextContent(words);
    expect(mocks.refresh).not.toHaveBeenCalled();

    await press('Mark as ours');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
  });

  // The button does the opposite once the page has the new state, so an impatient second press would undo the first.
  it('stays busy until the page says the new state', async () => {
    let arrive: (standing: Standing) => void = () => undefined;
    const refreshed = new Promise<Standing>((resolve) => { arrive = resolve; });

    function Page({ first }: { first: Promise<Standing> }) {
      const [standing, setStanding] = useState(first);
      useEffect(() => { mocks.refresh.mockImplementation(() => setStanding(refreshed)); }, []);
      return <OwnAccountForm userId={USER_ID} standing={use(standing)} />;
    }
    const first = Promise.resolve<Standing>('unmarked');
    await act(async () => { render(<Suspense><Page first={first} /></Suspense>); });

    await press('Mark as ours');
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();

    await act(async () => { arrive('marked'); });
    expect(screen.getByRole('button', { name: 'Take the mark off' })).toBeEnabled();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });
});
