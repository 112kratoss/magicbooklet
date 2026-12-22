import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutList from '@/app/create-layout/LayoutList';
import LayoutStudioEntry from '@/app/create-layout/LayoutStudioEntry';
import { pushToast } from '@/components/feedback-state';
import type { LayoutListItem } from '@/lib/layout-list';
import { trackLayoutSave } from '@/lib/layout-saves-pending';
import type { LayoutDeleteAnswer, LayoutListAnswer, LayoutListApi, LayoutRenameAnswer } from '@/lib/layout-list-client';

// The list of a creator's layouts: what /create-layout shows when its address names no layout.

vi.mock('@/components/feedback-state', async (original) => ({
  ...(await original<typeof import('@/components/feedback-state')>()),
  pushToast: vi.fn(),
}));

let search = '';
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search) }));
// The studio itself is not this file's subject: its stand-in says what it was asked to open as it
// was made (the real one reads that once too), which mount of the stand-in it is, and can report a
// new layout as stored.
const studios = vi.hoisted(() => ({ made: 0, stored: null as null | ((id: string) => void) }));
vi.mock('next/dynamic', async () => {
  const { useState } = await import('react');
  return {
    default: () =>
      function Studio({ open, onStored }: { open: unknown; onStored?: (id: string) => void }) {
        const [made] = useState(() => ({ n: ++studios.made, open }));
        studios.stored = onStored ?? null;
        return (
          <div data-testid="studio" data-mount={made.n}>
            {JSON.stringify(made.open)}
          </div>
        );
      },
  };
});

const NOW = Date.parse('2026-12-20T12:00:00.000Z');

const layout = (id: string, title: string, more: Partial<LayoutListItem> = {}): LayoutListItem => ({
  id,
  title,
  docVersion: 3,
  scenes: 1,
  shots: 1,
  subjects: 2,
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...more,
});

function apiWith(layouts: LayoutListItem[], limit = 50) {
  const list = vi.fn(async (): Promise<LayoutListAnswer> => ({ ok: true, page: { layouts, limit } }));
  const rename = vi.fn(
    async (_id: string, input: { docVersion: number; title: string }): Promise<LayoutRenameAnswer> => ({
      ok: true,
      title: input.title,
      docVersion: input.docVersion + 1,
      updatedAt: '2026-12-20T12:00:00.000Z',
    }),
  );
  const remove = vi.fn<(id: string) => Promise<LayoutDeleteAnswer>>(async () => ({ ok: true }));
  const api: LayoutListApi = { list, rename, remove };
  return { api, list, rename, remove };
}

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-layout-row]')];
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-layout-row="${id}"]`)!;

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(NOW);
  vi.mocked(pushToast).mockClear();
  search = '';
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the list of layouts', () => {
  it('draws its frame before the list has been read, with nothing to type into', () => {
    const { api } = apiWith([]);
    api.list = () => new Promise(() => {});
    render(<LayoutList api={api} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Your layouts' })).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Loading your layouts' })).toBeTruthy();
    // What the server's HTML holds too: no field a visitor could type into before the script runs.
    expect(document.querySelector('input, textarea, select')).toBeNull();
  });

  it('lists each layout with what is in it and when it was changed, as a link that opens it', async () => {
    const { api } = apiWith([
      layout('a', 'Rooftop chase'),
      layout('b', 'Kitchen two-shot', { subjects: 1, shots: 3, updatedAt: '2026-12-01T10:00:00.000Z' }),
    ]);
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(2));

    const first = within(rowOf('a')).getByRole('link');
    expect(first.getAttribute('href')).toBe('/create-layout?id=a');
    expect(first.textContent).toBe('Rooftop chase2 subjects · 1 shot · Edited 2 hours ago');
    const second = within(rowOf('b')).getByRole('link');
    expect(second.textContent).toMatch(/^Kitchen two-shot1 subject · 3 shots · Edited .*2026/);
    expect(document.querySelector('[data-layout-count]')!.textContent).toBe('2 of 50');

    // A new layout, blank or from the sample: links the studio opens from.
    const fresh = screen.getByRole('group', { name: 'New layout' });
    expect(within(fresh).getByRole('link', { name: 'Blank layout' }).getAttribute('href')).toBe('/create-layout?new=blank');
    expect(within(fresh).getByRole('link', { name: 'Start from the sample' }).getAttribute('href')).toBe('/create-layout?new=sample');
  });

  it('offers the sample first to a creator with no layouts', async () => {
    const { api } = apiWith([]);
    render(<LayoutList api={api} />);
    expect(await screen.findByRole('heading', { name: 'No layouts yet' })).toBeTruthy();
    const fresh = screen.getAllByRole('group', { name: 'New layout' });
    // One place to start from, not two.
    expect(fresh).toHaveLength(1);
    expect(within(fresh[0]).getAllByRole('link').map((link) => link.textContent)).toEqual(['Start from the sample', 'Blank layout']);
    expect(rows()).toHaveLength(0);
  });

  it('says the account is full and offers no new layout', async () => {
    const { api } = apiWith([layout('a', 'One'), layout('b', 'Two')], 2);
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(document.querySelector('[data-layout-full]')!.textContent).toBe('You have 2 layouts, the most one account keeps. Delete one to start another.');
    expect(screen.queryByRole('group', { name: 'New layout' })).toBeNull();
  });

  it('says the list did not load, and reads it again on Try again', async () => {
    const { api, list } = apiWith([layout('a', 'One')]);
    list.mockResolvedValueOnce({ ok: false });
    render(<LayoutList api={api} />);
    expect(await screen.findByRole('heading', { name: 'Your layouts did not load' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(list).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('heading', { name: 'Your layouts did not load' })).toBeNull();
  });
});

describe('the list beside a studio that was just left, and beside another tab', () => {
  it('reads after the save the studio sent as it was left, so the list holds what was just made', async () => {
    const { api, list } = apiWith([layout('a', 'One')]);
    let land!: () => void;
    trackLayoutSave(new Promise<void>((resolve) => (land = resolve)));
    render(<LayoutList api={api} />);
    // The frame is drawn at once; the read waits for the save.
    expect(document.querySelector('[data-layout-list="loading"]')).toBeTruthy();
    await act(async () => {});
    expect(list).not.toHaveBeenCalled();
    await act(async () => land());
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('reads again, in place, when the page is looked at again after a while', async () => {
    const { api, list } = apiWith([layout('a', 'One')]);
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    // Another tab made a layout meanwhile.
    list.mockResolvedValueOnce({ ok: true, page: { layouts: [layout('b', 'Two'), layout('a', 'One')], limit: 50 } });
    // Looked at again a moment later: not read again for that.
    fireEvent(document, new Event('visibilitychange'));
    expect(list).toHaveBeenCalledTimes(1);
    vi.mocked(Date.now).mockReturnValue(NOW + 60_000);
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(rows().map((row) => row.dataset.layoutRow)).toEqual(['b', 'a']));
    // In place: the rows were never taken away for the placeholder.
    expect(list).toHaveBeenCalledTimes(2);

    // A read that fails then leaves what is shown.
    list.mockResolvedValueOnce({ ok: false });
    vi.mocked(Date.now).mockReturnValue(NOW + 120_000);
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(3));
    expect(rows()).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: 'Your layouts did not load' })).toBeNull();
  });
});

describe('renaming a layout from the list', () => {
  async function open(layouts = [layout('a', 'One'), layout('b', 'Two')]) {
    const made = apiWith(layouts);
    render(<LayoutList api={made.api} />);
    await waitFor(() => expect(rows()).toHaveLength(layouts.length));
    return made;
  }
  const field = () => screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement;

  it('opens a field holding the name, saves the new one, and moves the row first', async () => {
    const { rename } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Rename Two' }));
    expect(field().value).toBe('Two');
    expect(document.activeElement).toBe(field());
    expect(field().maxLength).toBe(60);
    // The row is the field while it is open: no link to press by mistake.
    expect(within(rowOf('b')).queryByRole('link')).toBeNull();

    fireEvent.change(field(), { target: { value: '  Finale  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull());
    expect(rename).toHaveBeenCalledWith('b', { docVersion: 3, title: 'Finale' });
    expect(rows().map((row) => row.dataset.layoutRow)).toEqual(['b', 'a']);
    expect(within(rowOf('b')).getByRole('link').textContent).toMatch(/^Finale.*Edited just now$/);
    expect(pushToast).toHaveBeenCalledWith({ tone: 'success', message: 'Renamed to Finale' });
    // The focus goes back to the button that opened the field.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename Finale' })));

    // A second rename is sent at the version the first one left.
    fireEvent.click(screen.getByRole('button', { name: 'Rename Finale' }));
    fireEvent.change(field(), { target: { value: 'Coda' } });
    fireEvent.submit(field().closest('form')!);
    await waitFor(() => expect(rename).toHaveBeenLastCalledWith('b', { docVersion: 4, title: 'Coda' }));
  });

  it('says what is wrong with a name before anything is sent', async () => {
    const { rename } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.change(field(), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('Give the layout a name.');
    expect(field().getAttribute('aria-invalid')).toBe('true');
    expect(field().getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);

    fireEvent.change(field(), { target: { value: '<One>' } });
    // Typing takes the complaint away until the next Save.
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert').textContent).toBe('A name is plain text, without < or >.');
    expect(rename).not.toHaveBeenCalled();
  });

  it('closes without a request on Cancel, on Escape, and on a name that has not changed', async () => {
    const { rename } = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.change(field(), { target: { value: 'Other' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(within(rowOf('a')).getByRole('link').textContent).toMatch(/^One/);

    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(rename).not.toHaveBeenCalled();
    expect(pushToast).not.toHaveBeenCalled();
  });

  it('keeps the field open with what was typed when the name was not saved', async () => {
    const { rename } = await open();
    rename.mockResolvedValueOnce({ ok: false, reason: 'failed', message: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.change(field(), { target: { value: 'Uno' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The name was not saved. Try again.');
    expect(field().value).toBe('Uno');

    // A name the server turned down is said in the list's words, not the sentence the route
    // writes for whoever calls it.
    rename.mockResolvedValueOnce({ ok: false, reason: 'refused', code: 'LAYOUT_REQUEST_INVALID', message: 'title must be 1 to 60 characters of plain text.' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('That name was not accepted. Use plain text, 60 characters at most.'));
    // Anything else it refuses is not about the name, and trying again would not help.
    rename.mockResolvedValueOnce({ ok: false, reason: 'refused', code: 'LAYOUT_INVALID', message: 'The document is not a valid layout.' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('This layout could not be renamed.'));
    expect(field().value).toBe('Uno');
  });

  it('keeps each row its own field: a second rename leaves the first as it was typed', async () => {
    const { rename } = await open();
    let answerFirst!: (answer: LayoutRenameAnswer) => void;
    rename.mockImplementationOnce(() => new Promise<LayoutRenameAnswer>((resolve) => (answerFirst = resolve)));
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.change(field(), { target: { value: 'Uno' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    // The first is on its way; the second row's field opens beside it.
    fireEvent.click(screen.getByRole('button', { name: 'Rename Two' }));
    const fields = () => screen.getAllByRole('textbox', { name: 'Name' }) as HTMLInputElement[];
    expect(fields().map((input) => input.value)).toEqual(['Uno', 'Two']);
    fireEvent.change(fields()[1], { target: { value: 'Dos, half typed' } });

    // The first answer closes the first field and nothing else.
    await act(async () => answerFirst({ ok: true, title: 'Uno', docVersion: 4, updatedAt: '2026-12-20T12:00:00.000Z' }));
    expect(fields().map((input) => input.value)).toEqual(['Dos, half typed']);
    expect(within(rowOf('a')).getByRole('link').textContent).toMatch(/^Uno/);
    // And it does not take the focus from the field still being typed in.
    await act(async () => {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    });
    expect(document.activeElement).not.toBe(screen.getByRole('button', { name: 'Rename Uno' }));
  });

  it('leaves Escape to an input method that is composing the name', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.change(field(), { target: { value: 'にほん' } });
    // Escape closes the candidates, not the field.
    fireEvent.keyDown(field(), { key: 'Escape', isComposing: true });
    expect(field().value).toBe('にほん');
    fireEvent.keyDown(field(), { key: 'Escape', keyCode: 229 });
    expect(field().value).toBe('にほん');
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
  });

  it('takes a layout that is gone out of the list', async () => {
    const { rename } = await open();
    rename.mockResolvedValueOnce({ ok: false, reason: 'missing', message: '' });
    fireEvent.click(screen.getByRole('button', { name: 'Rename One' }));
    fireEvent.change(field(), { target: { value: 'Uno' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(rows().map((row) => row.dataset.layoutRow)).toEqual(['b']));
    expect(pushToast).toHaveBeenCalledWith({ tone: 'error', message: 'This layout is no longer here.' });
  });
});

describe('deleting a layout from the list', () => {
  it('asks first, in words that say what is lost, and deletes nothing on Keep it', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { api, remove } = apiWith([layout('a', 'One'), layout('b', 'Two')]);
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Two' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    // With nothing drawing the app's dialog, the question falls back to the browser's own.
    expect(confirm.mock.calls[0][0]).toBe(
      'Delete “Two”?\n\nThe layout and its saved versions are deleted. This can’t be undone. Clips you have downloaded are yours to keep.',
    );
    expect(remove).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(2);
  });

  it('deletes on a yes, takes the row away, says so, and puts the focus on the heading', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { api, remove } = apiWith([layout('a', 'One'), layout('b', 'Two')]);
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Two' }));
    await waitFor(() => expect(rows().map((row) => row.dataset.layoutRow)).toEqual(['a']));
    expect(remove).toHaveBeenCalledWith('b');
    expect(pushToast).toHaveBeenCalledWith({ tone: 'success', message: 'Deleted Two' });
    expect(document.querySelector('[data-layout-count]')!.textContent).toBe('1 of 50');
    expect(document.activeElement?.textContent).toBe('Your layouts');
  });

  it('keeps the row when the delete failed, and says so', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { api, remove } = apiWith([layout('a', 'One')]);
    remove.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Delete One' }));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith({ tone: 'error', message: 'The layout was not deleted. Try again.' }));
    expect(rows()).toHaveLength(1);
    expect(rowOf('a').getAttribute('aria-busy')).toBeNull();
    // The dialog gave the focus back to a button that was then disabled: it is given back again.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete One' })));
  });

  it('keeps each row busy until its own delete is answered', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { api, remove } = apiWith([layout('a', 'One'), layout('b', 'Two')]);
    const answers: Array<(answer: LayoutDeleteAnswer) => void> = [];
    remove.mockImplementation(() => new Promise<LayoutDeleteAnswer>((resolve) => answers.push(resolve)));
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Delete One' }));
    await waitFor(() => expect(answers).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Delete Two' }));
    await waitFor(() => expect(answers).toHaveLength(2));
    expect(rows().map((row) => row.getAttribute('aria-busy'))).toEqual(['true', 'true']);
    // The first is answered: the second is still out, and still cannot be pressed again.
    await act(async () => answers[0]({ ok: true }));
    expect(rows().map((row) => row.dataset.layoutRow)).toEqual(['b']);
    expect(rowOf('b').getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: 'Delete Two' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => answers[1]({ ok: false, reason: 'failed' }));
    expect(rowOf('b').getAttribute('aria-busy')).toBeNull();
  });

  it('shows the empty page once the last layout is deleted', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { api } = apiWith([layout('a', 'One')]);
    render(<LayoutList api={api} />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Delete One' }));
    expect(await screen.findByRole('heading', { name: 'No layouts yet' })).toBeTruthy();
  });
});

describe("the page's two faces", () => {
  const fetchLayouts = () => vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ layouts: [], limit: 50 }), { status: 200 }));

  it('is the list at an address that names no layout', async () => {
    const fetched = fetchLayouts();
    render(<LayoutStudioEntry />);
    expect(screen.getByRole('heading', { level: 1, name: 'Your layouts' })).toBeTruthy();
    expect(screen.queryByTestId('studio')).toBeNull();
    await waitFor(() => expect(fetched).toHaveBeenCalledWith('/api/layouts', expect.objectContaining({ method: 'GET' })));
  });

  it('is the studio, told what to open, at an address that names a layout or asks for a new one', () => {
    const fetched = fetchLayouts();
    for (const [address, open] of [
      ['id=layout-7', { kind: 'layout', id: 'layout-7' }],
      ['new=blank', { kind: 'new', from: 'blank' }],
      ['new=sample', { kind: 'new', from: 'sample' }],
    ] as const) {
      search = address;
      render(<LayoutStudioEntry />);
      expect(JSON.parse(screen.getByTestId('studio').textContent!)).toEqual(open);
      expect(screen.queryByRole('heading', { name: 'Your layouts' })).toBeNull();
      cleanup();
    }
    // The studio's face reads no list.
    expect(fetched).not.toHaveBeenCalled();
  });

  it('opens another studio when the address goes from one layout straight to another', () => {
    // Back held down and an entry two back chosen: the page stays mounted and the list is never drawn.
    search = 'id=layout-b';
    const { rerender } = render(<LayoutStudioEntry />);
    const first = screen.getByTestId('studio').dataset.mount;
    expect(JSON.parse(screen.getByTestId('studio').textContent!)).toEqual({ kind: 'layout', id: 'layout-b' });
    search = 'id=layout-a';
    rerender(<LayoutStudioEntry />);
    // A studio made for layout a, not layout b's under a's address.
    expect(screen.getByTestId('studio').dataset.mount).not.toBe(first);
    expect(JSON.parse(screen.getByTestId('studio').textContent!)).toEqual({ kind: 'layout', id: 'layout-a' });
    // And from a layout to a new one.
    const second = screen.getByTestId('studio').dataset.mount;
    search = 'new=blank';
    rerender(<LayoutStudioEntry />);
    expect(screen.getByTestId('studio').dataset.mount).not.toBe(second);
    expect(JSON.parse(screen.getByTestId('studio').textContent!)).toEqual({ kind: 'new', from: 'blank' });
  });

  it('keeps its studio when a new layout is first stored and the address comes to name it', () => {
    search = 'new=blank';
    const { rerender } = render(<LayoutStudioEntry />);
    const mount = screen.getByTestId('studio').dataset.mount;
    // The studio says its layout is stored, then the address changes under it.
    act(() => studios.stored!('layout-new'));
    expect(screen.getByTestId('studio').dataset.mount).toBe(mount);
    search = 'id=layout-new';
    rerender(<LayoutStudioEntry />);
    expect(screen.getByTestId('studio').dataset.mount).toBe(mount);
    // The same studio, still holding what it was made with: its undo history, its view.
    expect(JSON.parse(screen.getByTestId('studio').textContent!)).toEqual({ kind: 'new', from: 'blank' });
    // Another new layout's address, met in history with no list between, is another studio.
    search = 'new=blank';
    rerender(<LayoutStudioEntry />);
    expect(screen.getByTestId('studio').dataset.mount).not.toBe(mount);
  });
});
