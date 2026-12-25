import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentPropsWithoutRef } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ push: (href: string) => push(href) }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('next/link', () => ({
  default: ({ onClick, ...props }: ComponentPropsWithoutRef<'a'>) => (
    <a {...props} onClick={(event) => { event.preventDefault(); onClick?.(event); }} />
  ),
}));

import { FilterBar } from '@/app/admin/(console)/FilterBar';

type Values = { q?: string; status?: string; type?: string };

function bar({ q = '', status = '', type = '' }: Values = {}, extra: Partial<Parameters<typeof FilterBar>[0]> = {}) {
  return (
    <FilterBar
      action="/admin/generations"
      search={{ value: q, placeholder: 'Search', label: 'Search generations' }}
      selects={[
        { name: 'status', label: 'Status', value: status, options: [{ value: '', label: 'Any' }, { value: 'failed', label: 'Failed' }, { value: 'running', label: 'Running' }] },
        { name: 'type', label: 'Type', value: type, options: [{ value: '', label: 'Any' }, { value: 'video', label: 'Video' }] },
      ]}
      {...extra}
    />
  );
}

const status = () => screen.getByLabelText<HTMLSelectElement>('Status');
const type = () => screen.getByLabelText<HTMLSelectElement>('Type');
const field = () => screen.getByLabelText<HTMLInputElement>('Search generations');

beforeEach(() => push.mockReset());
afterEach(cleanup);

describe('the console’s filter bar', () => {
  it('applies a choice as it is made, with what else is set and typed', () => {
    render(bar({ type: 'video' }));
    fireEvent.input(field(), { target: { value: ' kling & co ' } });
    fireEvent.change(status(), { target: { value: 'failed' } });

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/generations?q=kling+%26+co&status=failed&type=video');
  });

  it('leaves an unset filter out of the address', () => {
    render(bar({ status: 'failed' }));
    fireEvent.change(status(), { target: { value: '' } });

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/generations');
  });

  it('searches on Enter', () => {
    render(bar());
    fireEvent.input(field(), { target: { value: 'timeout' } });
    fireEvent.submit(field().form!);

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/generations?q=timeout');
  });

  it('keeps the tab always, and a filter set elsewhere until Clear', () => {
    render(bar({}, { action: '/admin/users/u1', keep: { tab: 'generations' }, carry: { reason: 'Task [id] failed' } }));

    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/admin/users/u1?tab=generations');
    fireEvent.change(type(), { target: { value: 'video' } });
    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/users/u1?reason=Task+%5Bid%5D+failed&tab=generations&type=video');
  });

  // A reason is cut at 200 characters, which can fall on a space, and is matched as it was stored:
  // trimmed, it was one letter short of a cut one and listed nothing.
  it('sends a failure reason on as it is, spaces included', () => {
    render(bar({}, { carry: { reason: 'The provider said no. ' } }));
    fireEvent.change(type(), { target: { value: 'video' } });

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/generations?reason=The+provider+said+no.+&type=video');
  });

  it('offers Clear only when there is something to clear', () => {
    const { rerender } = render(bar());
    expect(screen.queryByRole('link', { name: 'Clear filters' })).toBeNull();
    rerender(bar({ q: 'timeout' }));
    expect(screen.getByRole('link', { name: 'Clear filters' })).toBeInTheDocument();
  });

  it('shows what the address says after Back, without taking the focus away', () => {
    const { rerender } = render(bar());
    status().focus();
    fireEvent.change(status(), { target: { value: 'failed' } });
    rerender(bar({ status: 'failed' }));
    expect(status()).toHaveFocus();
    expect(status()).toHaveValue('failed');

    rerender(bar());
    expect(status()).toHaveValue('');
    expect(status()).toHaveFocus();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('does not write over letters typed while an answer was on its way', () => {
    const { rerender } = render(bar());
    fireEvent.input(field(), { target: { value: 'time' } });
    fireEvent.submit(field().form!);
    fireEvent.input(field(), { target: { value: 'timeout' } });
    rerender(bar({ q: 'time' }));
    expect(field()).toHaveValue('timeout');

    // Sent and answered, the field follows the address again.
    fireEvent.submit(field().form!);
    rerender(bar({ q: 'timeout' }));
    rerender(bar());
    expect(field()).toHaveValue('');
  });

  it('empties the field on Clear, letters not yet sent included', () => {
    const { rerender } = render(bar({ status: 'failed' }));
    fireEvent.input(field(), { target: { value: 'half a wo' } });
    fireEvent.click(screen.getByRole('link', { name: 'Clear filters' }));
    expect(field()).toHaveValue('');
    rerender(bar());
    expect(field()).toHaveValue('');

    // Nothing was typed since, so an address with a search in it shows again.
    rerender(bar({ q: 'x' }));
    expect(field()).toHaveValue('x');
  });

  // The address holds no search before or after, so nothing else would empty the box.
  it('empties the field on Clear when only a reason was set', () => {
    const { rerender } = render(bar({}, { carry: { reason: 'Task [id] failed' } }));
    fireEvent.input(field(), { target: { value: 'half a wo' } });
    fireEvent.click(screen.getByRole('link', { name: 'Clear filters' }));
    rerender(bar());

    expect(field()).toHaveValue('');
  });

  it('applies a choice made before its script ran', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    host.innerHTML = renderToString(bar({ type: 'video' }));
    host.querySelector<HTMLSelectElement>('select[name="status"]')!.value = 'failed';

    const root = await act(async () => hydrateRoot(host, bar({ type: 'video' })));

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/generations?status=failed&type=video');
    act(() => root.unmount());
    host.remove();
  });

  it('works as a plain form before its script runs', () => {
    const html = renderToString(bar({ q: 'cats', status: 'failed' }, { keep: { tab: 'generations' } }));

    expect(html).toMatch(/^<form [^>]*action="\/admin\/generations" method="get">/);
    expect(html).toContain('<input type="hidden" name="tab" value="generations"/>');
    expect(html).toContain('<option value="failed" selected="">Failed</option>');
  });
});
