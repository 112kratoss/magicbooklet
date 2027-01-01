import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FeedbackViewport from '@/components/FeedbackViewport';
import type { ConfirmationRequest } from '@/components/feedback-state';
import { holdForLeaveGuard, useLeaveGuard } from '@/lib/use-leave-guard';

const routerMocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => routerMocks,
}));

const QUESTION: ConfirmationRequest = {
  title: 'Leave this draft?',
  message: 'Your draft will be lost.',
  confirmLabel: 'Leave',
  cancelLabel: 'Stay',
  tone: 'danger',
};

/** A page with one field: unsaved while it holds text. */
function DraftPage({
  guardBack,
  historyKey = 'draftLeaveGuard',
  onLeave,
  question = QUESTION,
}: {
  guardBack?: boolean;
  historyKey?: string;
  onLeave?: (to: string | null, asked: ConfirmationRequest) => void;
  question?: ConfirmationRequest;
}) {
  const [draft, setDraft] = useState('');
  const { leave } = useLeaveGuard({ isDirty: draft !== '', question, historyKey, guardBack, onLeave });
  return (
    <>
      <input aria-label="Draft" value={draft} onChange={(event) => setDraft(event.target.value)} />
      <button type="button" onClick={() => leave(() => routerMocks.replace('/drafts/saved'))}>
        Save and go
      </button>
    </>
  );
}

const typeDraft = (value: string) => fireEvent.change(screen.getByLabelText('Draft'), { target: { value } });

// A traversal of the browser's own: popstate follows with the state of the
// entry reached (jsdom answers later). Next's own popstate reloads the page on
// an entry whose state is neither empty nor Next's (`__NA`), so none may be reached.
const traverse = (delta: number) => act(async () => {
  const reached = new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(`No popstate after history.go(${delta})`)), 2000);
    window.addEventListener('popstate', () => {
      window.clearTimeout(timer);
      resolve();
    }, { once: true });
  });
  History.prototype.go.call(window.history, delta);
  await reached;
  const state = window.history.state as Record<string, unknown> | null;
  expect(state === null || state.__NA === true, 'an entry Next would reload the page on').toBe(true);
});
const pressBack = () => traverse(-1);
// Back onto the page's entry: the guard goes Forward onto its own entry again
// while its question is up. A Leave waits for it: jsdom picks the entry a
// traversal goes to in one task and moves in a later one, so a Leave pressed in
// between lost a Back, the page never went, and the test waited out its 5 s
// (main, 2026-10-28; archive/leave-guard-forward-race-2026-11-01).
const guardEntryAgain = () => waitFor(() => expect(window.history.state).toHaveProperty('draftLeaveGuard'));

const pageLinks: HTMLAnchorElement[] = [];
/** A plain link elsewhere in the document, as the app shell's are, naming its tab as theirs do. */
const addLink = (href: string, tab?: string) => {
  const link = document.createElement('a');
  link.href = href;
  link.textContent = 'Elsewhere';
  if (tab) link.dataset.appNavTab = tab;
  document.body.append(link);
  pageLinks.push(link);
  return link;
};

/** Clicks `link` and says whether the click reached it: the guard did not hold it. */
const pressLink = (link: HTMLAnchorElement) => {
  let reached = false;
  const onClick = (event: MouseEvent) => {
    reached = !event.defaultPrevented;
    // jsdom would try to navigate this document.
    event.preventDefault();
  };
  link.addEventListener('click', onClick);
  fireEvent.click(link);
  // A click the guard held never reached it: off before the next press.
  link.removeEventListener('click', onClick);
  return reached;
};

/** Dispatches `beforeunload` as the browser does, and says whether the page asked to stay. */
const unloadIsHeld = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe('useLeaveGuard', () => {
  beforeEach(() => {
    routerMocks.push.mockReset();
    routerMocks.replace.mockReset();
    // An address before the page's, so a Back that leaves has somewhere to land.
    window.history.pushState(null, '', '/drafts');
    window.history.pushState(null, '', '/drafts/new');
    // Next's patched history methods copy its own fields in from the entry on
    // top when an object is written without them.
    for (const method of ['pushState', 'replaceState'] as const) {
      const write = History.prototype[method];
      window.history[method] = function (data: unknown, unused: string, url?: string | URL | null) {
        const current = window.history.state as Record<string, unknown> | null;
        const withNextFields = data && typeof data === 'object' && !('__NA' in data)
          ? { ...data, ...(current?.__NA ? { __NA: current.__NA } : {}) }
          : data;
        write.call(this, withNextFields, unused, url);
      };
    }
  });

  afterEach(() => {
    pageLinks.splice(0).forEach((link) => link.remove());
    vi.restoreAllMocks();
    Reflect.deleteProperty(window.history, 'pushState');
    Reflect.deleteProperty(window.history, 'replaceState');
  });

  it('puts nothing up while the page is clean', () => {
    const pushState = vi.spyOn(window.history, 'pushState');
    const navigate = vi.fn();
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    expect(pressLink(addLink('/showcase'))).toBe(true);
    expect(holdForLeaveGuard(navigate)).toBe(false);
    expect(unloadIsHeld()).toBe(false);
    expect(pushState).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('marks the page entry and puts its own entry over it, under the key it is given, once the page is dirty', () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const pushState = vi.spyOn(window.history, 'pushState');
    render(<DraftPage />);

    typeDraft('A first line');

    const page = replaceState.mock.calls[0][0] as Record<string, unknown>;
    const guard = pushState.mock.calls[0][0] as Record<string, unknown>;
    expect(page).toMatchObject({ __NA: true, draftLeaveGuardPage: expect.any(String) });
    expect(guard).toEqual({ draftLeaveGuard: page.draftLeaveGuardPage });
    expect(pushState.mock.calls[0][2]).toBe(window.location.href);
    expect(window.location.pathname).toBe('/drafts/new');
    expect(unloadIsHeld()).toBe(true);
  });

  it('asks its question before Back leaves, and runs onLeave only for a leave', async () => {
    const onLeave = vi.fn();
    const back = vi.spyOn(window.history, 'back');
    render(
      <>
        <DraftPage onLeave={onLeave} />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');

    await pressBack();
    const question = await screen.findByRole('alertdialog', { name: 'Leave this draft?' });
    expect(question).toHaveAccessibleDescription('Your draft will be lost.');
    // Forward onto its guard entry again while the question is up.
    await guardEntryAgain();
    fireEvent.click(within(question).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

    expect(onLeave).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Draft')).toHaveValue('A first line');

    await pressBack();
    await guardEntryAgain();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));

    // Off the guard entry, then the Back that was asked for.
    await waitFor(() => expect(window.location.pathname).toBe('/drafts'));
    expect(back).toHaveBeenCalledTimes(2);
    expect(onLeave).toHaveBeenCalledTimes(1);
    // Back names no address.
    expect(onLeave).toHaveBeenCalledWith(null, QUESTION);
  });

  // Seen in Layout Studio (2026-12-24): a new layout first stored while the guard is up has its
  // address written on the entry on top, the guard's, and the page's entry under it keeps the old
  // one. Asked while Back stood on that entry, the question was put away by the Forward onto the
  // guard's: a question goes when history leaves the address it was asked at.
  it('asks on its own entry, so a page whose address was rewritten under its guard is still asked', async () => {
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    act(() => window.history.replaceState(window.history.state, '', '/drafts/42'));

    await pressBack();
    expect(window.location.pathname).toBe('/drafts/new');
    await guardEntryAgain();
    expect(window.location.pathname).toBe('/drafts/42');
    const question = await screen.findByRole('alertdialog', { name: 'Leave this draft?' });
    // And it stays up: nothing puts it away once the Forward has landed.
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    });
    expect(question).toBeInTheDocument();
    fireEvent.click(within(question).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(screen.getByLabelText('Draft')).toHaveValue('A first line');

    // A second Back asks again, and a Leave goes: off the guard's entry, then off the page's.
    await pressBack();
    await guardEntryAgain();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(window.location.pathname).toBe('/drafts'));
  });

  // The review of that fix (2026-12-24): while the question waited for the Forward, any next
  // popstate was taken for it, also one that was not the guard's entry, and the page was not
  // asked again whether it still had anything to lose.
  it('asks nothing over an entry that is not its own: a second Back that lands before its Forward is no question', async () => {
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    await pressBack();
    // Another Back reaches the page before the Forward does: an entry with no mark of the guard's.
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await guardEntryAgain();
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 50));
    });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('asks nothing once the page has nothing to lose: a save that lands before the Forward lets the Back go on', async () => {
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    await pressBack();
    // The draft is saved, or emptied, while the Forward is on its way.
    typeDraft('');
    await waitFor(() => expect(window.location.pathname).toBe('/drafts'));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('goes up again when the page\'s own entry is reached with nothing holding the guard', async () => {
    // Check of the gap fixes (R11). Two quick Backs: the first is answered with a Forward, the
    // second lands on the entry before the page, and that Forward then lands on the page's own
    // entry. Nothing held the guard by then, the handler returned, and a page with unsaved work
    // had no question left for the next Back. jsdom aims two Backs of one task at the same
    // entry, so the same arrival is made here by a jump two back and one forward.
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    await guardEntryAgain();
    await traverse(-2);
    await traverse(1);
    // On the page's entry, its draft still here: the guard is over it again, and asks nothing
    // for an arrival.
    await guardEntryAgain();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    // And it asks at the next Back, as it did before.
    await pressBack();
    expect(await screen.findByRole('alertdialog', { name: 'Leave this draft?' })).toBeInTheDocument();
    await guardEntryAgain();
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Stay' }));
    expect(screen.getByLabelText('Draft')).toHaveValue('A first line');
  });

  it('asks before a link leaves, then steps off its entry before the router follows the link', async () => {
    const onLeave = vi.fn();
    const back = vi.spyOn(window.history, 'back');
    render(
      <>
        <DraftPage onLeave={onLeave} />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });

    fireEvent(addLink('/showcase?tab=new'), click);

    expect(click.defaultPrevented).toBe(true);
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Leave this draft?' })).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(routerMocks.push).toHaveBeenCalledWith('/showcase?tab=new'));
    expect(back.mock.invocationCallOrder[0]).toBeLessThan(routerMocks.push.mock.invocationCallOrder[0]);
    expect(onLeave).toHaveBeenCalledTimes(1);
    // The page is told where the leave goes, where the guard knows: a link's own address.
    expect(onLeave).toHaveBeenCalledWith('/showcase?tab=new', QUESTION);
  });

  // The layout's "Skip to content" (`#main-content`) is the first link a
  // keyboard reaches; a fragment of this page leaves nothing behind.
  it('lets a link to a place on this page through without asking', () => {
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });

    fireEvent(addLink('/drafts/new#main-content'), click);

    expect(click.defaultPrevented).toBe(false);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(routerMocks.push).not.toHaveBeenCalled();
  });

  // The app shell's tab that is open, pressed again, returns the page to its
  // top and goes nowhere (AppShellClient): a first profile opened from the
  // composer keeps its `?next=` and its edits.
  it("lets the shell's open tab through whatever the page's query, and asks for any other link there", async () => {
    window.history.pushState(null, '', '/profile?next=%2Fpost%2Fnew');
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');

    expect(pressLink(addLink('/profile', 'profile'))).toBe(true);
    await act(async () => {});
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    // The same address from anything but the tab is a leave: it drops `?next=`.
    expect(pressLink(addLink('/profile'))).toBe(false);
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Leave this draft?' })).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());

    // So is a tab that is not the one open.
    expect(pressLink(addLink('/showcase', 'showcase'))).toBe(false);
    await screen.findByRole('alertdialog', { name: 'Leave this draft?' });
  });

  it('asks with the words of its latest render', async () => {
    const view = render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    view.rerender(
      <>
        <DraftPage question={{ ...QUESTION, title: 'Leave this post?' }} />
        <FeedbackViewport />
      </>
    );

    fireEvent.click(addLink('/showcase'));

    expect(await screen.findByRole('alertdialog', { name: 'Leave this post?' })).toBeInTheDocument();
  });

  // The video editor has two: its film is gone with the page, and its changes are not saved. A save can
  // fail while the first is open, and only whoever read the second knows of it.
  it('tells the page which question was answered, where its own changed while that one was open', async () => {
    const onLeave = vi.fn();
    const page = (question?: ConfirmationRequest) => (
      <>
        <DraftPage onLeave={onLeave} question={question} />
        <FeedbackViewport />
      </>
    );
    const view = render(page());
    typeDraft('A first line');
    fireEvent.click(addLink('/showcase'));
    const open = await screen.findByRole('alertdialog', { name: 'Leave this draft?' });
    view.rerender(page({ ...QUESTION, title: 'Leave this post?' }));
    fireEvent.click(within(open).getByRole('button', { name: 'Leave' }));

    await waitFor(() => expect(onLeave).toHaveBeenCalledWith('/showcase', QUESTION));
    expect(onLeave).toHaveBeenCalledTimes(1);
  });

  it("steps off its entry, unmarked, before the page's own way out, and asks nothing", async () => {
    const back = vi.spyOn(window.history, 'back');
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    const replaceState = vi.spyOn(window.history, 'replaceState');

    fireEvent.click(screen.getByRole('button', { name: 'Save and go' }));

    // The entry it steps off keeps no mark for a later page to adopt.
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState.mock.calls[0][0]).not.toHaveProperty('draftLeaveGuard');
    expect(back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(routerMocks.replace).toHaveBeenCalledWith('/drafts/saved'));
    expect(back.mock.invocationCallOrder[0]).toBeLessThan(routerMocks.replace.mock.invocationCallOrder[0]);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  // On a page that was the document's first load, the guard's popstate
  // listener is added before Next's router adds its own: React runs a child's
  // effects before its parent's. The router's listener restores the page for
  // the guard's Back, and the last navigation or restore asked for wins: a way
  // out started in the guard's listener was dropped for that restore, and the
  // page stayed (archive/leave-guard-first-page-2026-11-03).
  it("starts the page's own way out only once every listener of its Back has run", async () => {
    render(<DraftPage />);
    typeDraft('A first line');
    // Next's router, its listener added after the guard's.
    const restore = vi.fn();
    window.addEventListener('popstate', restore);

    fireEvent.click(screen.getByRole('button', { name: 'Save and go' }));

    await waitFor(() => expect(routerMocks.replace).toHaveBeenCalledWith('/drafts/saved'));
    window.removeEventListener('popstate', restore);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restore.mock.invocationCallOrder[0]).toBeLessThan(routerMocks.replace.mock.invocationCallOrder[0]);
  });

  // The same order for a Back that was asked about and answered Leave: the
  // guard steps off its entry with one Back, and finishes the Back asked for
  // with another only once every listener of the first has run.
  it('finishes a Back answered Leave only once every listener of its own Back has run', async () => {
    const back = vi.spyOn(window.history, 'back');
    render(
      <>
        <DraftPage />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');

    await pressBack();
    await guardEntryAgain();
    // Next's router, its listener added after the guard's.
    const restore = vi.fn();
    window.addEventListener('popstate', restore);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));

    await waitFor(() => expect(window.location.pathname).toBe('/drafts'));
    window.removeEventListener('popstate', restore);
    // Off the guard entry, then the Back that was asked for, after the router saw the first.
    expect(back).toHaveBeenCalledTimes(2);
    expect(restore.mock.invocationCallOrder[0]).toBeLessThan(back.mock.invocationCallOrder[1]);
  });

  it('writes nothing into history with guardBack off, and still asks before a link', async () => {
    const replaceState = vi.spyOn(window.history, 'replaceState');
    const pushState = vi.spyOn(window.history, 'pushState');
    const back = vi.spyOn(window.history, 'back');
    render(
      <>
        <DraftPage guardBack={false} />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');

    expect(replaceState).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();

    fireEvent.click(addLink('/showcase'));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));

    await waitFor(() => expect(routerMocks.push).toHaveBeenCalledWith('/showcase'));
    expect(back).not.toHaveBeenCalled();
  });

  it("holds the shell's other ways out for its question, and lets the one chosen come through", async () => {
    const back = vi.spyOn(window.history, 'back');
    const onLeave = vi.fn();
    const page = render(
      <>
        <DraftPage onLeave={onLeave} />
        <FeedbackViewport />
      </>
    );
    typeDraft('A first line');
    const heldAgain: boolean[] = [];
    const search = vi.fn(() => {
      // The form submitted again: the way out the person chose.
      heldAgain.push(holdForLeaveGuard(search));
    });
    const holdSearch = () => {
      let held = false;
      act(() => {
        held = holdForLeaveGuard(search);
      });
      return held;
    };

    expect(holdSearch()).toBe(true);
    fireEvent.click(within(await screen.findByRole('alertdialog', { name: 'Leave this draft?' })).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(search).not.toHaveBeenCalled();

    expect(holdSearch()).toBe(true);
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Leave' }));

    await waitFor(() => expect(search).toHaveBeenCalledTimes(1));
    expect(back.mock.invocationCallOrder[0]).toBeLessThan(search.mock.invocationCallOrder[0]);
    expect(heldAgain).toEqual([false]);
    expect(onLeave).toHaveBeenCalledTimes(1);

    page.unmount();
    expect(holdForLeaveGuard(search)).toBe(false);
  });

  // The key is how a page knows its own entries: a reload or a Back lands it
  // on its guard entry, which it adopts, and only its own.
  it('takes only an entry marked with its own key for its guard entry', () => {
    window.history.replaceState({ __NA: true, otherLeaveGuard: 'another-page' }, '', window.location.href);
    const pushState = vi.spyOn(window.history, 'pushState');
    const other = render(<DraftPage />);
    typeDraft('A first line');
    expect(pushState).toHaveBeenCalledTimes(1);
    other.unmount();

    window.history.replaceState({ __NA: true, draftLeaveGuard: 'an-earlier-visit' }, '', window.location.href);
    pushState.mockClear();
    render(<DraftPage />);
    typeDraft('A first line');
    expect(pushState).not.toHaveBeenCalled();
  });
});
