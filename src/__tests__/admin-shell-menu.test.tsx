import type { ComponentPropsWithRef } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const address = vi.hoisted(() => ({ pathname: '/admin' }));

vi.mock('next/navigation', () => ({ usePathname: () => address.pathname, useRouter: () => ({}) }));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithRef<'a'>) => <a {...props} /> }));
vi.mock('@/app/admin/AdminSearch', () => ({ AdminSearch: () => null }));

import { AdminShell } from '@/app/admin/AdminShell';

const PHONE = 390;
const LINK = 120;

/** A phone's strip: thirteen links side by side, of which it shows three. jsdom lays nothing out. */
function layOutStrip() {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.tagName === 'NAV') return new DOMRect(0, 0, PHONE, 60);
    const place = [...this.parentElement!.children].indexOf(this);
    return new DOMRect(place * LINK - this.parentElement!.scrollLeft, 0, LINK, 40);
  });
}

const strip = () => screen.getByRole('navigation', { name: 'Admin sections' });
const shell = (pathname: string) => {
  address.pathname = pathname;
  return <AdminShell username="operator">page</AdminShell>;
};

afterEach(() => vi.restoreAllMocks());

describe('the console’s menu on a phone', () => {
  it('shows the section that is open, wherever it is in the strip', () => {
    layOutStrip();
    render(shell('/admin/system'));

    const open = screen.getByRole('link', { current: 'page' });
    expect(open).toHaveTextContent('System');
    const { left, right } = open.getBoundingClientRect();
    expect([left, right]).toEqual([(PHONE - LINK) / 2, (PHONE + LINK) / 2]);
  });

  it('follows a card that opens another section, and stays still for one already in sight', () => {
    layOutStrip();
    const { rerender } = render(shell('/admin'));
    expect(strip().scrollLeft).toBe(0);

    rerender(shell('/admin/moderation'));
    expect(strip().scrollLeft).toBe(0);

    rerender(shell('/admin/payouts'));
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('Payouts');
    expect(strip().scrollLeft).toBeGreaterThan(0);
  });
});
